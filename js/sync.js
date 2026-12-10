/**
 * Sync - sincronização opcional via Google Drive da própria conta do usuário.
 *
 * Onde fica: uma pasta "S30 Cosmic Companion" no Drive, com um arquivo por registro:
 *   object-<id>.json      alvo do catálogo
 *   photo-<uid>.json      metadados da foto/sessão (ou lápide, se apagada)
 *   img-<uid>.jpg         versão comprimida da foto (~2048px; o original fica no dispositivo)
 *   locations.json        lista de locais de observação
 * Escopo OAuth `drive.file`: o app só enxerga os arquivos que ele mesmo criou.
 *
 * Regras (mesmas da Fase 0):
 * - Identidade de foto = `uid`. Só envia o que mudou: sem driveMetaId, ou updatedAt > syncedAt.
 * - Exclusão vira LÁPIDE na nuvem (photo-<uid>.json com deleted=true) e a imagem vai pra
 *   lixeira do Drive (recuperável por 30 dias). Outros dispositivos apagam ao ver a lápide.
 * - Arquivo que sumiu do Drive por ação manual NÃO apaga nada local: a foto é reenviada.
 * - Ordem: lápides pendentes → baixar → enviar.
 *
 * Login: Google Identity Services (token de acesso de ~1h, sem senha no app). Com o token
 * válido o sync roda sozinho; vencido, o botão Sincronizar pede um novo (popup rápido).
 */
window.Sync = (function () {
  const cfg = window.S30_CONFIG || {};
  const CLIENT_ID = cfg.googleClientId || '';
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const ROOT_FOLDER_NAME = 'S30 Cosmic Companion';
  const API = 'https://www.googleapis.com/drive/v3';
  const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

  const KEY_TOKEN = 's30-drive-token';
  const KEY_ACCOUNT = 's30-drive-account';
  const KEY_FOLDER = 's30-drive-folder';
  const KEY_PENDING = 's30-drive-pending-deletes';

  let tokenClient = null;
  let authCallback = null;
  let transport = (url, opts) => fetch(url, opts); // substituível em teste

  // ---------- Estado / config ----------

  function isConfigured() { return !!CLIENT_ID; }

  function gisLoaded() {
    return !!(window.google && window.google.accounts && window.google.accounts.oauth2);
  }

  const defaultTransport = transport;
  /** Pode sincronizar agora? (configurado + biblioteca do Google carregada = online) */
  function isAvailable() { return isConfigured() && (gisLoaded() || transport !== defaultTransport); }

  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }

  function getToken() {
    const t = readJson(KEY_TOKEN);
    if (!t || !t.accessToken) return null;
    if (Date.now() > t.expiresAt - 60000) return null; // margem de 1 min
    return t.accessToken;
  }

  function currentUser() { return readJson(KEY_ACCOUNT); }
  /** Token válido agora (dá pra sincronizar sem popup). */
  function isLoggedIn() { return !!currentUser() && !!getToken(); }
  /** Conta conectada, mesmo com token vencido. */
  function isConnected() { return !!currentUser(); }

  // ---------- Login (Google Identity Services) ----------

  function ensureTokenClient() {
    if (tokenClient) return tokenClient;
    if (!gisLoaded()) throw new Error('Biblioteca de login do Google não carregou (sem internet?).');
    tokenClient = window.google.accounts.oauth2.initTokenClient({ client_id: CLIENT_ID, scope: SCOPE, callback: () => {} });
    return tokenClient;
  }

  /**
   * Pede um token. DEVE ser chamado direto de um clique (abre popup).
   * A chamada ao Google acontece de forma síncrona, antes de qualquer await.
   */
  function requestToken(prompt) {
    return new Promise((resolve, reject) => {
      let client;
      try { client = ensureTokenClient(); } catch (e) { reject(e); return; }
      client.callback = (resp) => {
        if (resp.error) { reject(new Error('Login cancelado ou negado: ' + resp.error)); return; }
        if (!window.google.accounts.oauth2.hasGrantedAllScopes(resp, SCOPE)) {
          reject(new Error('Sem permissão de acesso ao Drive. Tente de novo e marque a caixa do Google Drive.'));
          return;
        }
        localStorage.setItem(KEY_TOKEN, JSON.stringify({
          accessToken: resp.access_token,
          expiresAt: Date.now() + Number(resp.expires_in || 3600) * 1000,
        }));
        resolve(resp.access_token);
      };
      client.error_callback = (err) => reject(new Error(err && err.type === 'popup_closed' ? 'Janela de login fechada.' : 'Falha no login do Google.'));
      const account = currentUser();
      client.requestAccessToken({ prompt: prompt, login_hint: account ? account.email : undefined });
    });
  }

  async function signIn() {
    if (!isConfigured()) throw new Error('Sincronização não configurada: falta o Google Client ID em js/config.js.');
    await requestToken('consent');
    const about = await driveJson(API + '/about?fields=user(displayName,emailAddress)');
    const account = { email: about.user.emailAddress, name: about.user.displayName };
    const previous = currentUser();
    if (previous && previous.email !== account.email) await resetLinks(); // outra conta = outra nuvem
    localStorage.setItem(KEY_ACCOUNT, JSON.stringify(account));
    if (authCallback) authCallback(account, 'SIGNED_IN');
    return account;
  }

  /** Garante token válido; se `interactive`, pode abrir popup (chamar direto de um clique). */
  function ensureToken(opts) {
    const token = getToken();
    if (token) return Promise.resolve(token);
    if (!opts || !opts.interactive) return Promise.reject(new Error('Sessão do Google expirou — clique em Sincronizar.'));
    return requestToken('');
  }

  async function signOut() {
    const token = getToken();
    if (token && gisLoaded()) {
      try { window.google.accounts.oauth2.revoke(token, () => {}); } catch (e) { /* ignora */ }
    }
    localStorage.removeItem(KEY_TOKEN);
    localStorage.removeItem(KEY_ACCOUNT);
    localStorage.removeItem(KEY_FOLDER);
    if (authCallback) authCallback(null, 'SIGNED_OUT');
  }

  /** callback(account|null, event) — chamado já na inicialização com 'INITIAL_SESSION'. */
  function onAuthChange(callback) {
    authCallback = callback;
    callback(currentUser(), 'INITIAL_SESSION');
  }

  // ---------- Drive: chamadas HTTP ----------

  async function driveFetch(url, opts) {
    const token = getToken();
    if (!token) throw new Error('Sessão do Google expirou — clique em Sincronizar.');
    const headers = Object.assign({}, (opts && opts.headers) || {}, { Authorization: 'Bearer ' + token });
    const res = await transport(url, Object.assign({}, opts, { headers }));
    if (res.status === 401) {
      localStorage.removeItem(KEY_TOKEN);
      throw new Error('Sessão do Google expirou — clique em Sincronizar.');
    }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).error.message; } catch (e) { /* sem corpo */ }
      throw new Error('Google Drive respondeu ' + res.status + (detail ? ': ' + detail : ''));
    }
    return res;
  }

  async function driveJson(url, opts) {
    return (await driveFetch(url, opts)).json();
  }

  function multipartBody(metadata, blob, mime) {
    const boundary = 's30-' + Math.random().toString(36).slice(2);
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
      blob,
      `\r\n--${boundary}--`,
    ]);
    return { body, contentType: 'multipart/related; boundary=' + boundary };
  }

  async function createFile(metadata, blob, mime) {
    const { body, contentType } = multipartBody(metadata, blob, mime);
    return driveJson(UPLOAD_API + '/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'Content-Type': contentType }, body,
    });
  }

  async function updateFile(fileId, metadata, blob, mime) {
    const { body, contentType } = multipartBody(metadata, blob, mime);
    return driveJson(UPLOAD_API + '/files/' + encodeURIComponent(fileId) + '?uploadType=multipart&fields=id', {
      method: 'PATCH', headers: { 'Content-Type': contentType }, body,
    });
  }

  async function trashFile(fileId) {
    try {
      await driveFetch(API + '/files/' + encodeURIComponent(fileId), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
      });
    } catch (e) {
      if (!/ 404/.test(e.message)) throw e; // já não existe: tudo bem
    }
  }

  async function downloadFile(fileId) {
    return (await driveFetch(API + '/files/' + encodeURIComponent(fileId) + '?alt=media')).blob();
  }

  async function downloadJson(fileId) {
    return JSON.parse(await (await downloadFile(fileId)).text());
  }

  async function getRootFolderId() {
    const account = currentUser();
    const cached = readJson(KEY_FOLDER);
    if (cached && account && cached.email === account.email) return cached.id;

    const q = "mimeType='application/vnd.google-apps.folder' and appProperties has { key='s30kind' and value='root' } and trashed=false";
    const found = await driveJson(API + '/files?spaces=drive&fields=files(id)&q=' + encodeURIComponent(q));
    let id = found.files && found.files[0] && found.files[0].id;
    if (!id) {
      const created = await driveJson(API + '/files?fields=id', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: ROOT_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', appProperties: { s30kind: 'root' } }),
      });
      id = created.id;
    }
    localStorage.setItem(KEY_FOLDER, JSON.stringify({ email: account && account.email, id }));
    return id;
  }

  async function listFolder(folderId) {
    const files = [];
    let pageToken = '';
    do {
      const q = `'${folderId}' in parents and trashed=false`;
      const url = API + '/files?spaces=drive&pageSize=1000&fields=' +
        encodeURIComponent('nextPageToken,files(id,name,appProperties)') +
        '&q=' + encodeURIComponent(q) + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
      const page = await driveJson(url);
      files.push(...(page.files || []));
      pageToken = page.nextPageToken || '';
    } while (pageToken);
    return files;
  }

  // ---------- Estado local de sync ----------

  function needsPush(p) {
    if (!p.driveMetaId) return true;
    return !!(p.updatedAt && (!p.syncedAt || p.updatedAt > p.syncedAt));
  }
  function objectNeedsPush(o) {
    // alvos criados pelo usuário em versões antigas não têm updatedAt, mas precisam ir pra
    // nuvem (senão o outro dispositivo recebe fotos de um alvo que não existe lá)
    if (!o.syncedAt && o.custom) return true;
    return !!(o.updatedAt && (!o.syncedAt || o.updatedAt > o.syncedAt));
  }

  function getPending() { return readJson(KEY_PENDING) || []; }
  function setPending(list) { localStorage.setItem(KEY_PENDING, JSON.stringify(list)); }

  /** Desliga tudo da nuvem anterior (outra conta) sem apagar nada local. */
  async function resetLinks() {
    localStorage.removeItem(KEY_FOLDER);
    setPending([]);
    const photos = await window.DB.getAllPhotos();
    for (const p of photos) {
      if (p.driveMetaId || p.driveImageId || p.syncedAt) {
        await window.DB.updatePhoto(p.id, { driveMetaId: null, driveImageId: null, syncedAt: null }, { touch: false });
      }
    }
    for (const o of await window.DB.getAllObjects()) {
      if (o.syncedAt) await window.DB.upsertObject({ ...o, syncedAt: null }, { touch: false });
    }
  }

  const LOCAL_ONLY_FIELDS = ['id', 'blob', 'thumbBlob', 'originalBlob', 'objectUrl', 'thumbUrl',
    'driveMetaId', 'driveImageId', 'syncedAt',
    // legado do Supabase
    'remoteId', 'storagePath'];

  function metaOf(photo) {
    const meta = Object.assign({}, photo);
    LOCAL_ONLY_FIELDS.forEach((k) => delete meta[k]);
    return meta;
  }

  async function compressForCloud(blob) {
    if (window.Upload && window.Upload.makeCompressed) {
      try { return await window.Upload.makeCompressed(blob); } catch (e) { console.warn('[Sync] compressão falhou, envia original', e); }
    }
    return blob;
  }

  async function makeThumbSafe(blob) {
    try {
      if (window.Upload && window.Upload.makeThumbnail) return await window.Upload.makeThumbnail(blob, 480);
    } catch (e) { /* segue sem thumb */ }
    return null;
  }

  // ---------- Exclusões ----------

  /**
   * Chamado ao apagar uma foto localmente. Se ela já estava na nuvem, agenda a lápide
   * (vale mesmo offline). Nunca lança.
   */
  function deletePhoto(photo) {
    if (!photo || !photo.uid || !photo.driveMetaId) return;
    const list = getPending();
    if (!list.some((x) => x.uid === photo.uid)) {
      list.push({ uid: photo.uid, metaId: photo.driveMetaId, imageId: photo.driveImageId || null, deletedAt: new Date().toISOString() });
      setPending(list);
    }
    if (isLoggedIn()) processPendingDeletes().catch((e) => console.warn('[Sync] lápide pendente:', e));
  }

  async function processPendingDeletes() {
    const list = getPending();
    const remaining = [];
    for (const item of list) {
      try {
        const tomb = { uid: item.uid, deleted: true, updatedAt: item.deletedAt };
        await updateFile(item.metaId, { appProperties: { s30kind: 'photo', s30key: item.uid, s30updatedAt: item.deletedAt, s30deleted: '1' } },
          new Blob([JSON.stringify(tomb)], { type: 'application/json' }), 'application/json');
        if (item.imageId) await trashFile(item.imageId);
      } catch (e) {
        if (/ 404/.test(e.message)) continue; // arquivo já não existe
        remaining.push(item);
      }
    }
    setPending(remaining);
  }

  // ---------- Envio ----------

  function photoAppProps(p) {
    return { s30kind: 'photo', s30key: p.uid, s30updatedAt: p.updatedAt || '' };
  }

  /** Envia uma foto (lida fresca do DB). Retorna 'sent' | 'skipped'. */
  async function uploadPhoto(photoOrId, folderId) {
    const id = typeof photoOrId === 'object' ? photoOrId.id : photoOrId;
    const photo = await window.DB.getPhoto(id);
    if (!photo || !photo.uid) return 'skipped';
    if (!needsPush(photo)) return 'skipped';
    const folder = folderId || await getRootFolderId();
    const sentUpdatedAt = photo.updatedAt || new Date().toISOString();
    const updates = {};

    if (photo.blob instanceof Blob && !photo.driveImageId) {
      const compressed = await compressForCloud(photo.blob);
      const img = await createFile({ name: `img-${photo.uid}.jpg`, parents: [folder], appProperties: { s30kind: 'image', s30key: photo.uid } },
        compressed, compressed.type || 'image/jpeg');
      updates.driveImageId = img.id;
    }

    const meta = metaOf(photo);
    meta.updatedAt = sentUpdatedAt;
    meta.driveImageId = updates.driveImageId || photo.driveImageId || null; // pros outros dispositivos acharem a imagem
    const json = new Blob([JSON.stringify(meta)], { type: 'application/json' });
    const props = photoAppProps({ ...photo, updatedAt: sentUpdatedAt });

    if (photo.driveMetaId) {
      try {
        await updateFile(photo.driveMetaId, { appProperties: props }, json, 'application/json');
      } catch (e) {
        if (!/ 404/.test(e.message)) throw e;
        photo.driveMetaId = null; // apagado à mão no Drive: recria
      }
    }
    if (!photo.driveMetaId) {
      const created = await createFile({ name: `photo-${photo.uid}.json`, parents: [folder], appProperties: props }, json, 'application/json');
      updates.driveMetaId = created.id;
    }
    updates.syncedAt = sentUpdatedAt;
    await window.DB.updatePhoto(photo.id, updates, { touch: false });
    return 'sent';
  }

  async function uploadObject(obj, folderId, remoteFile) {
    const folder = folderId || await getRootFolderId();
    const sentUpdatedAt = obj.updatedAt || new Date().toISOString();
    const data = Object.assign({}, obj, { updatedAt: sentUpdatedAt });
    delete data.syncedAt;
    const json = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const props = { s30kind: 'object', s30key: obj.id, s30updatedAt: sentUpdatedAt };
    if (remoteFile) await updateFile(remoteFile.id, { appProperties: props }, json, 'application/json');
    else await createFile({ name: `object-${safeName(obj.id)}.json`, parents: [folder], appProperties: props }, json, 'application/json');
    const fresh = await window.DB.getObject(obj.id);
    if (fresh && fresh.updatedAt === obj.updatedAt) {
      await window.DB.upsertObject({ ...fresh, syncedAt: sentUpdatedAt }, { touch: false });
    }
  }

  function safeName(s) { return String(s).replace(/[^\w.-]+/g, '_'); }

  // ---------- Sync completo ----------

  async function syncAll(onProgress) {
    const say = (m) => onProgress && onProgress(m);
    if (!isConnected()) return { skipped: true };
    await ensureToken(); // não interativo: quem chama garante o token (clique) antes

    say('Abrindo pasta no Drive...');
    const folder = await getRootFolderId();

    say('Aplicando exclusões...');
    await processPendingDeletes();

    say('Listando arquivos...');
    const files = await listFolder(folder);
    const remoteObjects = {};
    const remotePhotos = {};
    const remoteImages = {};
    let remoteLocations = null;
    let remotePhot = null;
    files.forEach((f) => {
      const p = f.appProperties || {};
      if (p.s30kind === 'object') remoteObjects[p.s30key] = f;
      else if (p.s30kind === 'photo') remotePhotos[p.s30key] = f;
      else if (p.s30kind === 'image') remoteImages[p.s30key] = f;
      else if (p.s30kind === 'locations') remoteLocations = f;
      else if (p.s30kind === 'photometry') remotePhot = f;
    });

    let pulledChanges = 0; // qualquer coisa que veio da nuvem (pra tela saber se redesenha)

    // --- baixar alvos ---
    say('Baixando catálogo...');
    for (const key of Object.keys(remoteObjects)) {
      const f = remoteObjects[key];
      const remoteUpdated = (f.appProperties || {}).s30updatedAt || '';
      const local = await window.DB.getObject(key);
      if (local && objectNeedsPush(local)) continue; // edição local ainda não enviada vence
      if (local && local.syncedAt && remoteUpdated <= local.syncedAt) continue; // já tenho
      const data = await downloadJson(f.id);
      await window.DB.upsertObject({ ...(local || {}), ...data, syncedAt: data.updatedAt || remoteUpdated }, { touch: false });
      pulledChanges++;
    }

    // --- baixar fotos ---
    const pendingUids = new Set(getPending().map((x) => x.uid));
    const local = await window.DB.getAllPhotos();
    const byUid = {};
    local.forEach((p) => { if (p.uid) byUid[p.uid] = p; });

    const tombstoned = [];
    let added = 0;
    let n = 0;
    for (const uid of Object.keys(remotePhotos)) {
      if (pendingUids.has(uid)) continue;
      const f = remotePhotos[uid];
      const props = f.appProperties || {};
      const mine = byUid[uid];

      if (props.s30deleted === '1') {
        if (mine) tombstoned.push(mine);
        continue;
      }

      const remoteUpdated = props.s30updatedAt || '';
      if (mine) {
        const updates = {};
        if (!mine.driveMetaId) updates.driveMetaId = f.id;
        const remoteIsNewer = remoteUpdated && (!mine.updatedAt || remoteUpdated > mine.updatedAt);
        if (remoteIsNewer && !needsPush(mine)) {
          say('Atualizando sessão ' + (++n) + '...');
          const data = await downloadJson(f.id);
          Object.assign(updates, metaOf(data), { updatedAt: data.updatedAt, syncedAt: data.updatedAt });
          pulledChanges++;
        } else if (!mine.syncedAt && !mine.driveMetaId && remoteUpdated && mine.updatedAt === remoteUpdated) {
          updates.syncedAt = remoteUpdated;
        }
        const img = remoteImages[uid];
        if (img && !mine.driveImageId) updates.driveImageId = img.id;
        if (img && !(mine.blob instanceof Blob)) {
          say('Baixando foto ' + (++n) + '...');
          try {
            const blob = await downloadFile(img.id);
            updates.blob = blob;
            updates.thumbBlob = await makeThumbSafe(blob);
            updates.fromCloud = true;
            pulledChanges++;
          } catch (e) { console.warn('[Sync] falha ao baixar imagem', uid, e); }
        }
        if (Object.keys(updates).length) await window.DB.updatePhoto(mine.id, updates, { touch: false });
        continue;
      }

      // foto que só existe na nuvem
      say('Baixando foto ' + (++n) + '...');
      const data = await downloadJson(f.id);
      if (data.deleted) continue;
      let blob = null;
      let thumbBlob = null;
      const img = remoteImages[uid];
      if (img) {
        try {
          blob = await downloadFile(img.id);
          thumbBlob = await makeThumbSafe(blob);
        } catch (e) { console.warn('[Sync] falha ao baixar imagem', uid, e); }
      }
      const photo = Object.assign({}, metaOf(data), {
        blob, thumbBlob, originalBlob: null, fromCloud: !!blob,
        driveMetaId: f.id, driveImageId: img ? img.id : null,
        updatedAt: data.updatedAt || remoteUpdated || new Date().toISOString(),
      });
      photo.syncedAt = photo.updatedAt;
      await window.DB.addPhoto(photo);
      added++;
    }

    // lápides: apagadas em outro dispositivo
    let removed = 0;
    if (tombstoned.length) {
      const total = local.length;
      const massive = tombstoned.length > 5 && tombstoned.length > total / 2;
      const ok = !massive || window.confirm(
        `${tombstoned.length} foto(s) foram apagadas em outro dispositivo.\n\nOK = apagar daqui também.\nCancelar = manter aqui (serão reenviadas pra nuvem).`
      );
      for (const p of tombstoned) {
        if (ok) { await window.DB.deletePhoto(p.id); removed++; }
        else await window.DB.updatePhoto(p.id, { driveMetaId: null, driveImageId: null, syncedAt: null }, { touch: false });
      }
    }

    // fotos ligadas a arquivos que sumiram do Drive (apagados à mão): reenviar, não apagar
    for (const p of local) {
      if (p.driveMetaId && !remotePhotos[p.uid] && !pendingUids.has(p.uid)) {
        await window.DB.updatePhoto(p.id, { driveMetaId: null, driveImageId: remoteImages[p.uid] ? remoteImages[p.uid].id : null, syncedAt: null }, { touch: false });
      }
    }

    // --- locais (lista inteira; última edição vence) ---
    if (window.Locations) {
      const localUpdated = window.Locations.getUpdatedAt() || '';
      const remoteUpdated = remoteLocations ? ((remoteLocations.appProperties || {}).s30updatedAt || '') : '';
      if (remoteLocations && remoteUpdated > localUpdated) {
        say('Baixando locais...');
        const data = await downloadJson(remoteLocations.id);
        window.Locations.replaceAll(data.locations || [], remoteUpdated);
        pulledChanges++;
      } else if (localUpdated && localUpdated > remoteUpdated) {
        say('Enviando locais...');
        const json = new Blob([JSON.stringify({ locations: window.Locations.getAll(), updatedAt: localUpdated })], { type: 'application/json' });
        const props = { s30kind: 'locations', s30key: 'locations', s30updatedAt: localUpdated };
        if (remoteLocations) await updateFile(remoteLocations.id, { appProperties: props }, json, 'application/json');
        else await createFile({ name: 'locations.json', parents: [folder], appProperties: props }, json, 'application/json');
      }
    }

    // --- fotometria (une as medidas dos aparelhos; apagadas ficam marcadas) ---
    if (window.Photometry) {
      const PH_MARK = 's30-photometry-synced';
      const mark = localStorage.getItem(PH_MARK) || '';
      const remoteUpdated = remotePhot ? ((remotePhot.appProperties || {}).s30updatedAt || '') : '';
      if (remotePhot && remoteUpdated && remoteUpdated !== mark) {
        say('Baixando fotometria...');
        const r = window.Photometry.merge(await downloadJson(remotePhot.id));
        if (r.changed) pulledChanges++;
        localStorage.setItem(PH_MARK, remoteUpdated);
        if (r.needsPush) window.Photometry.touch(); // updatedAt novo: sobe a versão unida
      }
      const localUpdated = window.Photometry.getUpdatedAt();
      if (localUpdated && localUpdated > (localStorage.getItem(PH_MARK) || '')) {
        say('Enviando fotometria...');
        const json = new Blob([JSON.stringify(window.Photometry.getData())], { type: 'application/json' });
        const props = { s30kind: 'photometry', s30key: 'photometry', s30updatedAt: localUpdated };
        if (remotePhot) await updateFile(remotePhot.id, { appProperties: props }, json, 'application/json');
        else await createFile({ name: 'photometry.json', parents: [folder], appProperties: props }, json, 'application/json');
        localStorage.setItem(PH_MARK, localUpdated);
      }
    }

    // --- enviar ---
    const objects = (await window.DB.getAllObjects()).filter(objectNeedsPush);
    for (let i = 0; i < objects.length; i++) {
      say('Enviando alvo ' + (i + 1) + '/' + objects.length + '...');
      await uploadObject(objects[i], folder, remoteObjects[objects[i].id] || null);
    }
    const toSend = (await window.DB.getAllPhotos()).filter(needsPush);
    let sent = 0;
    for (let j = 0; j < toSend.length; j++) {
      say('Enviando foto ' + (j + 1) + '/' + toSend.length + '...');
      if ((await uploadPhoto(toSend[j].id, folder)) === 'sent') sent++;
    }

    return { changed: pulledChanges + added + removed > 0, pulled: { newPhotos: added, removedPhotos: removed }, pushed: { objects: objects.length, photos: sent } };
  }

  // Operações no Drive rodam em fila: um envio em segundo plano nunca corre junto com um
  // sync completo (senão os dois poderiam criar o mesmo arquivo duas vezes).
  let chain = Promise.resolve();
  function serial(fn) {
    return function () {
      const args = arguments;
      const run = chain.then(() => fn.apply(null, args));
      chain = run.catch(() => {});
      return run;
    };
  }

  return {
    isConfigured,
    isAvailable,
    isLoggedIn,
    isConnected,
    currentUser,
    signIn,
    signOut,
    ensureToken,
    onAuthChange,
    syncAll: serial(syncAll),
    uploadPhoto: serial(uploadPhoto),
    deletePhoto,
    // só pra testes automatizados (Drive simulado)
    _setTransport: (fn) => { transport = fn || defaultTransport; },
  };
})();
