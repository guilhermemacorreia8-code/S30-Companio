/**
 * Upload - lógica de gravação de foto no DB. Sem estado interno;
 * o app.js orquestra o fluxo (abrir form, coletar dados, chamar savePhoto).
 */
window.Upload = (function () {
  async function extractExif(file) {
    return window.ExifParser.parse(file);
  }

  /**
   * Grava a foto no DB. Se formData.isNewObject, cria o objeto no catálogo primeiro.
   * @returns {Promise<{photoId: number, objectId: string}>}
   */
  function dateInputToISO(v) {
    const [y, m, d] = v.split('-').map(Number);
    return new Date(y, m - 1, d, 12).toISOString();
  }

  // mantém o horário exato do EXIF quando o dia do formulário bate com o da foto
  // (importante pra Via Láctea: posição do céu depende da hora)
  function captureDateFor(formDate, exif) {
    const exifIso = exif && exif.dateTimeOriginal;
    if (!formDate) return exifIso || new Date().toISOString();
    if (exifIso) {
      const d = new Date(exifIso);
      const p = (n) => String(n).padStart(2, '0');
      if (`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` === formDate) return exifIso;
    }
    return dateInputToISO(formDate);
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }

  async function resizeToJpeg(blob, maxSide, quality) {
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadImage(url);
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!out) throw new Error('canvas.toBlob falhou');
      return out;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function makeThumbnail(blob, maxSide) {
    return resizeToJpeg(blob, maxSide || 480, 0.72);
  }

  // versão que vai pra nuvem: lado maior até 2048px, JPEG de alta qualidade.
  // Se o arquivo já é um JPEG pequeno o bastante, manda como está.
  const CLOUD_MAX_SIDE = 2048;
  const CLOUD_QUALITY = 0.88;
  async function makeCompressed(blob) {
    const compressed = await resizeToJpeg(blob, CLOUD_MAX_SIDE, CLOUD_QUALITY);
    if (blob.type === 'image/jpeg' && blob.size <= compressed.size) return blob;
    return compressed;
  }

  async function savePhoto(file, exif, formData) {
    let objectId = formData.objectId;

    if (formData.isNewObject) {
      // reaproveita a ficha que já existe pro mesmo alvo; se não houver, cria completa
      const { object } = await window.Catalog.resolveOrCreate({
        name: formData.newObjectName,
        type: formData.newObjectType,
        fits: formData.orig && formData.orig.fits,
        forceNew: !!formData.forceNewObject,
      });
      objectId = object.id;
    }

    // TIFF não renderiza em <img>/canvas nativamente — converte pra PNG só pra exibição/análise,
    // mas guarda o arquivo original intacto pra quando o usuário for baixar de volta.
    let displayBlob = file || null;
    let originalBlob = null;
    if (file && window.TiffDecode.isTiff(file)) {
      try {
        displayBlob = await window.TiffDecode.toPngBlob(file);
        originalBlob = file;
      } catch (e) {
        console.warn('[Upload] Falha ao decodificar TIFF, mantendo arquivo original sem preview:', e);
      }
    }

    if (formData.originalBlob) originalBlob = formData.originalBlob; // ex.: o .fit de onde saiu o JPEG

    let thumbBlob = null;
    if (displayBlob) {
      try {
        thumbBlob = await makeThumbnail(displayBlob, 480);
      } catch (e) {
        console.warn('[Upload] Falha ao gerar thumbnail:', e);
      }
    }

    // dados do arquivo original (RAW/FITS), se o usuário leu um: valem mais que o EXIF do JPEG
    const orig = formData.orig;
    const mergedExif = orig ? Object.assign({}, exif || {}, orig.exif) : (exif || null);

    const photo = {
      objectId,
      blob: displayBlob,
      thumbBlob,
      originalBlob,
      fileName: file ? file.name : null,
      captureDate: captureDateFor(formData.captureDate, mergedExif),
      exposureSeconds: formData.isLuckyImaging ? null : (formData.exposureSeconds ?? (exif && exif.exposureTimeSeconds) ?? null),
      frames: formData.frames || null,
      secondsPerFrame: formData.secondsPerFrame || null,
      isLuckyImaging: !!formData.isLuckyImaging,
      videoSeconds: formData.videoSeconds || null,
      framesKeptPercent: formData.framesKeptPercent || null,
      framesStacked: formData.framesStacked || null,
      gain: formData.gain || null,
      filterUsed: formData.filterUsed || null,
      dither: !!formData.dither,
      captureSoftware: formData.captureSoftware || null,
      // paisagem / Via Láctea (antes eram coletados no formulário mas não gravados)
      compositionType: formData.compositionType || null,
      focalLength: formData.focalLength || null,
      panelCount: formData.panelCount || null,
      location: formData.location || null,
      trip: formData.trip || null,
      notes: formData.notes || '',
      exifRaw: mergedExif,
      originalMeta: formData.orig ? formData.orig.meta : null,
      fits: formData.orig && formData.orig.fits ? formData.orig.fits : null,
      addedAt: new Date().toISOString(),
    };

    const photoId = await window.DB.addPhoto(photo);
    return { photoId, objectId };
  }

  /**
   * Registra uma sessão sem foto (só frames/segundos), pra contar na meta de integração.
   */
  async function saveSession(formData) {
    return savePhoto(null, null, formData);
  }

  function setupDropZone(el, { onFiles }) {
    ['dragenter', 'dragover'].forEach((evt) =>
      el.addEventListener(evt, (e) => {
        e.preventDefault();
        el.classList.add('is-dragover');
      })
    );
    ['dragleave', 'drop'].forEach((evt) =>
      el.addEventListener(evt, (e) => {
        e.preventDefault();
        el.classList.remove('is-dragover');
      })
    );
    el.addEventListener('drop', (e) => {
      const files = Array.from(e.dataTransfer.files).filter((f) =>
        /^image\//.test(f.type) || /\.(jpe?g|png|tiff?|fits?|fts)$/i.test(f.name)
      );
      if (files.length) onFiles(files);
    });
  }

  return { extractExif, savePhoto, saveSession, setupDropZone, makeThumbnail, makeCompressed };
})();
