/**
 * ExifParser - wrapper fino sobre a lib exifr (CDN). Mesma interface pública
 * de antes (parse(file) -> {dateTimeOriginal, exposureTimeSeconds, fNumber,
 * iso, cameraMake, cameraModel}), agora com parsing muito mais robusto —
 * o parser caseiro anterior já causou bug de data por confiar demais em
 * formato exato do EXIF.
 */
window.ExifParser = (function () {
  async function parse(file) {
    if (!/^image\/(jpe?g|tiff?)$/.test(file.type) && !/\.(jpe?g|tiff?)$/i.test(file.name || '')) {
      return emptyResult(); // PNG geralmente não traz EXIF acessível assim
    }
    return parseAny(file);
  }

  /** Lê EXIF de qualquer arquivo que o exifr entenda (JPEG, TIFF e RAWs baseados em TIFF, como CR2/NEF/DNG). */
  async function parseAny(file) {
    try {
      // parse completo (ifd0 + exif + gps): lente, focal, GPS e fuso também, pras fichas de Via Láctea
      const tags = await exifr.parse(file, { gps: true, xmp: false, icc: false, iptc: false });
      if (!tags) return emptyResult();

      const year = tags.DateTimeOriginal instanceof Date ? tags.DateTimeOriginal.getFullYear() : null;
      const dateOk = year && year >= 2000 && year <= new Date().getFullYear() + 1; // descarta sentinela/corrompido

      // com fuso gravado pela câmera, o instante exato independe do fuso deste aparelho
      const off = tags.OffsetTimeOriginal || tags.OffsetTime || null;
      let exactIso = dateOk ? tags.DateTimeOriginal.toISOString() : null;
      if (dateOk && off && /^[+-]d{2}:d{2}$/.test(off)) {
        const exact = new Date(wallClock(tags.DateTimeOriginal) + off);
        if (!isNaN(exact)) exactIso = exact.toISOString();
      }
      return {
        dateTimeOriginal: exactIso,
        exposureTimeSeconds: typeof tags.ExposureTime === 'number' ? tags.ExposureTime : null,
        fNumber: typeof tags.FNumber === 'number' ? tags.FNumber : null,
        iso: tags.ISO ?? tags.ISOSpeedRatings ?? null,
        cameraMake: tags.Make || null,
        cameraModel: tags.Model || null,
        lensModel: tags.LensModel || tags.Lens || null,
        focalLength: typeof tags.FocalLength === 'number' ? tags.FocalLength : null,
        focalLength35: typeof tags.FocalLengthIn35mmFormat === 'number' ? tags.FocalLengthIn35mmFormat : null,
        imageWidth: tags.ExifImageWidth || tags.ImageWidth || null,
        imageHeight: tags.ExifImageHeight || tags.ImageHeight || null,
        // hora "de parede" da câmera (sem fuso) + fuso, se a câmera gravou
        localDateTime: dateOk ? wallClock(tags.DateTimeOriginal) : null,
        utcOffset: tags.OffsetTimeOriginal || tags.OffsetTime || null,
        gpsLat: Number.isFinite(tags.latitude) && Number.isFinite(tags.longitude) ? tags.latitude : null,
        gpsLon: Number.isFinite(tags.latitude) && Number.isFinite(tags.longitude) ? tags.longitude : null,
        gpsAlt: Number.isFinite(tags.GPSAltitude) ? Math.round(tags.GPSAltitude) : null,
        software: tags.Software || null,
        ...sensorInfo(tags),
      };
    } catch (e) {
      console.warn('[ExifParser] Falha ao ler EXIF, seguindo sem metadados:', e);
      return emptyResult();
    }
  }

  // tamanho do pixel pelo "focal plane resolution" (Canon e outras gravam): dá a NPF exata
  // e a focal equivalente quando a câmera não grava FocalLengthIn35mmFormat
  function sensorInfo(tags) {
    const res = tags.FocalPlaneXResolution;
    const unit = { 2: 25.4, 3: 10, 4: 1, inches: 25.4, cm: 10, mm: 1 }[tags.FocalPlaneResolutionUnit] || null;
    if (!res || !unit) return {};
    const pitchUm = (unit / res) * 1000;
    if (!(pitchUm > 1 && pitchUm < 15)) return {};
    const out = { pixelPitchUm: Math.round(pitchUm * 100) / 100 };
    const wpx = tags.ExifImageWidth || tags.ImageWidth;
    const hpx = tags.ExifImageHeight || tags.ImageHeight;
    if (wpx && hpx && typeof tags.FocalLength === 'number' && !tags.FocalLengthIn35mmFormat) {
      const longMm = (Math.max(wpx, hpx) * pitchUm) / 1000;
      if (longMm > 10 && longMm < 60) out.focalLength35 = Math.round((tags.FocalLength * 36) / longMm);
    }
    return out;
  }

  function wallClock(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function emptyResult() {
    return {
      dateTimeOriginal: null,
      exposureTimeSeconds: null,
      fNumber: null,
      iso: null,
      cameraMake: null,
      cameraModel: null,
    };
  }

  return { parse, parseAny };
})();
