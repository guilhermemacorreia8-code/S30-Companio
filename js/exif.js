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

    try {
      // parse completo (ifd0 + exif + gps): lente, focal, GPS e fuso também, pras fichas de Via Láctea
      const tags = await exifr.parse(file, { gps: true, xmp: false, icc: false, iptc: false });
      if (!tags) return emptyResult();

      const year = tags.DateTimeOriginal instanceof Date ? tags.DateTimeOriginal.getFullYear() : null;
      const dateOk = year && year >= 2000 && year <= new Date().getFullYear() + 1; // descarta sentinela/corrompido

      return {
        dateTimeOriginal: dateOk ? tags.DateTimeOriginal.toISOString() : null,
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
        gpsLat: typeof tags.latitude === 'number' ? tags.latitude : null,
        gpsLon: typeof tags.longitude === 'number' ? tags.longitude : null,
        gpsAlt: typeof tags.GPSAltitude === 'number' ? Math.round(tags.GPSAltitude) : null,
        software: tags.Software || null,
      };
    } catch (e) {
      console.warn('[ExifParser] Falha ao ler EXIF, seguindo sem metadados:', e);
      return emptyResult();
    }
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

  return { parse };
})();
