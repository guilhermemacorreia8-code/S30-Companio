/**
 * DB - camada de persistência (IndexedDB)
 * Stores: objects (catálogo), photos (blobs + metadata; "sessão" = foto sem blob)
 *
 * Cada foto tem um `uid` estável (UUID) criado no momento em que nasce. Ele é a
 * identidade da foto entre dispositivos, backups e nuvem — nunca a combinação
 * objeto+data+arquivo, que colide para sessões legítimas do mesmo dia.
 *
 * `updatedAt` muda a cada edição local; `syncedAt` guarda o `updatedAt` que já
 * foi enviado pra nuvem. Precisa enviar se não tem remoteId ou se updatedAt > syncedAt.
 */
window.DB = (function () {
  const DB_NAME = 's30-cosmic-companion';
  const DB_VERSION = 2;
  let dbInstance = null;

  function newUid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'u-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }

  function nowIso() { return new Date().toISOString(); }

  function open() {
    const attempt = new Promise((resolve, reject) => {
      if (dbInstance) return resolve(dbInstance);

      if (typeof indexedDB === 'undefined') {
        reject(new Error('INDEXEDDB_UNAVAILABLE'));
        return;
      }

      let req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(new Error('INDEXEDDB_UNAVAILABLE'));
        return;
      }

      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        const upgradeTx = e.target.transaction;

        if (!db.objectStoreNames.contains('objects')) {
          const store = db.createObjectStore('objects', { keyPath: 'id' });
          store.createIndex('catalog', 'catalog', { unique: false });
          store.createIndex('type', 'type', { unique: false });
        }

        let photos;
        if (!db.objectStoreNames.contains('photos')) {
          photos = db.createObjectStore('photos', { keyPath: 'id', autoIncrement: true });
          photos.createIndex('objectId', 'objectId', { unique: false });
          photos.createIndex('captureDate', 'captureDate', { unique: false });
        } else {
          photos = upgradeTx.objectStore('photos');
        }

        // v2: uid estável por foto. Fotos antigas ganham um uid agora.
        if (e.oldVersion < 2) {
          if (!photos.indexNames.contains('uid')) photos.createIndex('uid', 'uid', { unique: false });
          photos.openCursor().onsuccess = (ev) => {
            const cursor = ev.target.result;
            if (!cursor) return;
            const p = cursor.value;
            if (!p.uid) {
              p.uid = newUid();
              cursor.update(p);
            }
            cursor.continue();
          };
        }
      };

      req.onsuccess = (e) => {
        dbInstance = e.target.result;
        // outra aba atualizou o schema — fecha pra não bloquear
        dbInstance.onversionchange = () => { dbInstance.close(); dbInstance = null; };
        resolve(dbInstance);
      };

      req.onerror = (e) => reject(e.target.error);
    });

    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('INDEXEDDB_TIMEOUT')), 8000)
    );

    return Promise.race([attempt, timeout]);
  }

  async function tx(storeName, mode = 'readonly') {
    const db = await open();
    return db.transaction(storeName, mode).objectStore(storeName);
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  // ---------- Objects (catálogo) ----------

  /**
   * @param {object} obj
   * @param {{touch?: boolean}} opts touch=false quando o dado veio da nuvem
   *        (não marca como alterado localmente).
   */
  async function upsertObject(obj, opts) {
    const touch = !opts || opts.touch !== false;
    const toSave = touch ? { ...obj, updatedAt: nowIso() } : obj;
    const store = await tx('objects', 'readwrite');
    await reqToPromise(store.put(toSave));
    return toSave;
  }

  async function getObject(id) {
    const store = await tx('objects');
    return (await reqToPromise(store.get(id))) || null;
  }

  async function getAllObjects() {
    const store = await tx('objects');
    return (await reqToPromise(store.getAll())) || [];
  }

  // ---------- Photos ----------

  async function addPhoto(photo) {
    const toSave = { ...photo };
    if (!toSave.uid) toSave.uid = newUid();
    if (!toSave.updatedAt) toSave.updatedAt = nowIso();
    const store = await tx('photos', 'readwrite');
    return reqToPromise(store.add(toSave)); // id gerado
  }

  async function deletePhoto(id) {
    const store = await tx('photos', 'readwrite');
    await reqToPromise(store.delete(id));
  }

  async function getPhoto(id) {
    const store = await tx('photos');
    return (await reqToPromise(store.get(id))) || null;
  }

  async function getPhotosByObject(objectId) {
    const store = await tx('photos');
    const results = (await reqToPromise(store.index('objectId').getAll(objectId))) || [];
    return results.sort((a, b) => new Date(a.captureDate) - new Date(b.captureDate));
  }

  async function getAllPhotos() {
    const store = await tx('photos');
    return (await reqToPromise(store.getAll())) || [];
  }

  /**
   * Atualiza só os campos passados (preserva blobs). Lê e grava na MESMA
   * transação, sem carregar a biblioteca inteira.
   * @param {{touch?: boolean}} opts touch=false pra mudanças vindas do sync
   */
  async function updatePhoto(id, fields, opts) {
    const touch = !opts || opts.touch !== false;
    const store = await tx('photos', 'readwrite');
    return new Promise((resolve, reject) => {
      const getReq = store.get(id);
      getReq.onerror = (e) => reject(e.target.error);
      getReq.onsuccess = () => {
        const current = getReq.result;
        if (!current) { reject(new Error('Foto não encontrada: ' + id)); return; }
        const updated = { ...current, ...fields, id };
        if (touch) updated.updatedAt = nowIso();
        const putReq = store.put(updated);
        putReq.onsuccess = () => resolve(updated);
        putReq.onerror = (e) => reject(e.target.error);
      };
    });
  }

  /**
   * Marca uma foto como capa do objeto (desmarca as demais do mesmo objeto).
   */
  async function setCoverPhoto(objectId, photoId) {
    const photos = await getPhotosByObject(objectId);
    const store = await tx('photos', 'readwrite');
    const ts = nowIso();
    await Promise.all(photos.map((p) => {
      const isCover = p.id === photoId;
      if (!!p.isCover === isCover) return Promise.resolve();
      return reqToPromise(store.put({ ...p, isCover, updatedAt: ts }));
    }));
  }

  // ---------- Export / Import (backup manual) ----------

  /**
   * @param {{includeBlobs?: boolean}} opts includeBlobs=false gera um backup só
   *        de metadados (leve) — usado no backup automático na nuvem, onde as
   *        imagens já estão no Storage.
   */
  async function exportAll(opts) {
    const includeBlobs = !opts || opts.includeBlobs !== false;
    const [objects, photos] = await Promise.all([getAllObjects(), getAllPhotos()]);
    const photosSerialized = [];
    for (const p of photos) {
      const { objectUrl, thumbUrl, ...rest } = p;
      if (!includeBlobs) {
        photosSerialized.push({ ...rest, blob: null, thumbBlob: null, originalBlob: null });
        continue;
      }
      // sequencial: evita segurar base64 de todas as fotos ao mesmo tempo
      photosSerialized.push({
        ...rest,
        blob: p.blob instanceof Blob ? await blobToBase64(p.blob) : null,
        thumbBlob: p.thumbBlob instanceof Blob ? await blobToBase64(p.thumbBlob) : null,
        originalBlob: p.originalBlob instanceof Blob ? await blobToBase64(p.originalBlob) : null,
      });
    }
    return { version: DB_VERSION, exportedAt: nowIso(), includesImages: includeBlobs, objects, photos: photosSerialized };
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function base64ToBlob(base64) {
    const res = await fetch(base64);
    return res.blob();
  }

  // assinatura só é confiável quando existe nome de arquivo; sessões sem
  // arquivo (fileName null) nunca são consideradas duplicatas por assinatura.
  function fileSignature(p) {
    if (!p.fileName) return null;
    return p.objectId + '|' + p.captureDate + '|' + p.fileName;
  }

  /**
   * Restaura um backup SEM duplicar: fotos com uid já existente (ou, em backups
   * antigos sem uid, mesma assinatura de arquivo) são puladas.
   */
  async function importAll(data) {
    if (!data || !Array.isArray(data.objects) || !Array.isArray(data.photos)) {
      throw new Error('Formato de backup inválido.');
    }
    const local = await getAllPhotos();
    const knownUids = new Set(local.map((p) => p.uid).filter(Boolean));
    const knownSigs = new Set(local.map(fileSignature).filter(Boolean));

    for (const obj of data.objects) {
      await upsertObject(obj, { touch: false });
    }

    let added = 0;
    let skipped = 0;
    for (const photo of data.photos) {
      const { id, objectUrl, thumbUrl, ...rest } = photo; // id é autoIncrement, deixa o DB gerar de novo
      const sig = fileSignature(rest);
      if ((rest.uid && knownUids.has(rest.uid)) || (!rest.uid && sig && knownSigs.has(sig))) {
        skipped++;
        continue;
      }
      const blob = rest.blob ? await base64ToBlob(rest.blob) : null;
      const thumbBlob = rest.thumbBlob ? await base64ToBlob(rest.thumbBlob) : null;
      const originalBlob = rest.originalBlob ? await base64ToBlob(rest.originalBlob) : null;
      await addPhoto({ ...rest, blob, thumbBlob, originalBlob });
      if (rest.uid) knownUids.add(rest.uid);
      if (sig) knownSigs.add(sig);
      added++;
    }
    return { objectsCount: data.objects.length, photosCount: added, skippedCount: skipped };
  }

  /**
   * Remove duplicatas REAIS: mesmo uid (ex: backup restaurado duas vezes) ou,
   * só para fotos com arquivo, mesma assinatura objeto+data+arquivo E mesmo
   * tamanho de imagem. Sessões sem foto nunca são tocadas.
   * Mantém a cópia que já está ligada à nuvem; senão a mais antiga.
   */
  async function dedupePhotos() {
    const all = await getAllPhotos();
    const groups = {};
    all.forEach((p) => {
      const sig = fileSignature(p);
      let key = null;
      if (sig && p.blob instanceof Blob) key = 'sig|' + sig + '|' + p.blob.size;
      else if (p.uid) key = 'uid|' + p.uid;
      if (key) (groups[key] = groups[key] || []).push(p);
    });
    // uids repetidos também contam, mesmo quando a assinatura existe
    const byUid = {};
    all.forEach((p) => { if (p.uid) (byUid[p.uid] = byUid[p.uid] || []).push(p); });
    Object.keys(byUid).forEach((uid) => { if (byUid[uid].length > 1) groups['uid|' + uid] = byUid[uid]; });

    const removedIds = new Set();
    for (const key in groups) {
      const group = groups[key].filter((p) => !removedIds.has(p.id));
      if (group.length <= 1) continue;
      group.sort((a, b) => (b.remoteId ? 1 : 0) - (a.remoteId ? 1 : 0) || a.id - b.id);
      for (let i = 1; i < group.length; i++) {
        // não apaga uma cópia ligada a OUTRA linha da nuvem
        if (group[i].remoteId && group[0].remoteId && group[i].remoteId !== group[0].remoteId) continue;
        await deletePhoto(group[i].id);
        removedIds.add(group[i].id);
      }
    }
    return removedIds.size;
  }

  return {
    newUid,
    upsertObject,
    getObject,
    getAllObjects,
    addPhoto,
    getPhoto,
    updatePhoto,
    deletePhoto,
    dedupePhotos,
    getPhotosByObject,
    getAllPhotos,
    exportAll,
    importAll,
    setCoverPhoto,
    base64ToBlob,
    blobToBase64,
  };
})();
