/**
 * OriginalFile - lê só os METADADOS de um arquivo original (RAW da câmera,
 * TIFF, ou FITS do Seestar) pra preencher a ficha com dados reais.
 * O arquivo em si não é guardado: RAWs de 25-30 MB encheriam o aparelho e o Drive.
 *
 * read(file) → {
 *   kind: 'raw' | 'tiff' | 'fits',
 *   exif:  campos no formato do ExifParser (câmera, lente, focal, horário, GPS, pixel…),
 *   fits:  cabeçalho FITS (chave → valor), quando for FITS,
 *   form:  { dateISO, frames, secondsPerFrame, exposureSeconds, gain, filter, software, lensText },
 *   summary: [linhas legíveis do que foi lido],
 *   meta:  { fileName, kind, readAt, sizeMB }
 * }
 */
window.OriginalFile = (function () {
  const ACCEPT = '.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2,.pef,.srw,.tif,.tiff,.fit,.fits,.fts,.jpg,.jpeg';

  function isFits(name) { return /\.(fit|fits|fts)$/i.test(name || ''); }

  // ---------- FITS ----------

  function parseCardValue(raw) {
    const v = raw.trim();
    if (v.startsWith("'")) {
      const end = v.indexOf("'", 1);
      return v.slice(1, end > 0 ? end : undefined).trim();
    }
    const noComment = v.split('/')[0].trim();
    if (noComment === 'T') return true;
    if (noComment === 'F') return false;
    const n = Number(noComment);
    return noComment !== '' && !isNaN(n) ? n : noComment;
  }

  async function readFitsHeader(file) {
    const buf = await file.slice(0, 2880 * 40).arrayBuffer();
    const bytes = new Uint8Array(buf);
    let text = '';
    for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
    if (!text.startsWith('SIMPLE')) throw new Error('Não parece um arquivo FITS.');
    const head = {};
    for (let i = 0; i + 80 <= text.length; i += 80) {
      const card = text.slice(i, i + 80);
      const key = card.slice(0, 8).trim();
      if (key === 'END') break;
      if (!key || key === 'COMMENT' || key === 'HISTORY' || card[8] !== '=') continue;
      if (Object.keys(head).length < 250) head[key] = parseCardValue(card.slice(10));
    }
    return head;
  }

  function fitsDate(v) {
    if (!v || typeof v !== 'string') return null;
    const s = /Z|[+-]\d\d:?\d\d$/.test(v) ? v : v + 'Z'; // DATE-OBS é UTC
    const d = new Date(s);
    return isNaN(d) ? null : d.toISOString();
  }

  function fromFits(head, file) {
    const num = (k) => (typeof head[k] === 'number' ? head[k] : null);
    const frames = num('STACKCNT') || num('NCOMBINE') || num('NFRAMES') || null;
    const exp = num('EXPTIME') || num('EXPOSURE');
    const total = num('TOTALEXP') || num('LIVETIME');
    let spf = null; let totalSec = null;
    if (total) { totalSec = total; spf = frames ? total / frames : exp; }
    else if (frames && exp) {
      // no Seestar, EXPTIME costuma ser o tempo de cada sub; acima de 2 min tratamos como total
      if (exp <= 120) { spf = exp; totalSec = frames * exp; } else { totalSec = exp; spf = exp / frames; }
    } else if (exp) { spf = exp; totalSec = exp; }
    const dateISO = fitsDate(head['DATE-OBS']) || fitsDate(head.DATE);
    const instrument = [head.TELESCOP, head.INSTRUME].filter(Boolean).join(' · ');
    const hasWcs = head.CTYPE1 && head.CRVAL1 != null && (head.CD1_1 != null || head.CDELT1 != null);
    const summary = [];
    if (instrument) summary.push(`Equipamento: ${instrument}`);
    if (dateISO) summary.push(`Início: ${new Date(dateISO).toLocaleString('pt-BR')}`);
    if (frames && spf) summary.push(`Integração: ${frames} × ${(spf < 1 ? Number(spf.toPrecision(2)) : Math.round(spf * 10) / 10)}s = ${Math.round((totalSec || 0) / 60)} min`);
    else if (totalSec) summary.push(`Exposição: ${Math.round(totalSec / 60)} min`);
    if (head.FILTER) summary.push(`Filtro: ${head.FILTER}`);
    if (head.GAIN != null) summary.push(`Ganho: ${head.GAIN}`);
    if (head.OBJECT) summary.push(`Alvo no arquivo: ${head.OBJECT}`);
    summary.push(hasWcs ? 'Posição no céu (WCS) presente: dá pra desenhar o céu nas fotos do S30' : 'Sem calibração de posição (WCS) no arquivo');
    return {
      kind: 'fits',
      exif: {
        cameraMake: head.TELESCOP || null,
        cameraModel: head.INSTRUME || null,
        focalLength: num('FOCALLEN'),
        iso: null,
        exposureTimeSeconds: spf,
        dateTimeOriginal: dateISO,
        utcOffset: dateISO ? '+00:00' : null,
        pixelPitchUm: num('XPIXSZ'),
        imageWidth: num('NAXIS1'),
        imageHeight: num('NAXIS2'),
      },
      fits: head,
      form: {
        dateISO,
        frames: frames || (spf && totalSec ? Math.round(totalSec / spf) : null),
        secondsPerFrame: spf ? (spf < 1 ? Number(spf.toPrecision(3)) : Math.round(spf * 100) / 100) : null,
        exposureSeconds: totalSec ? Math.round(totalSec) : null,
        gain: num('GAIN'),
        filter: head.FILTER ? String(head.FILTER) : null,
        software: head.CREATOR || head.SWCREATE || head.PROGRAM || (instrument || null),
        lensText: num('FOCALLEN') ? `${num('FOCALLEN')} mm` : null,
      },
      summary,
    };
  }

  // ---------- RAW / TIFF ----------

  function fromExif(x, file) {
    const raw = !/\.(tiff?|jpe?g)$/i.test(file.name || '');
    const cam = [x.cameraMake, x.cameraModel].filter(Boolean).join(' ').replace(/^(\w+) \1/i, '$1');
    const summary = [];
    if (cam) summary.push(`Câmera: ${cam}`);
    if (x.lensModel) summary.push(`Lente: ${x.lensModel}`);
    if (x.focalLength) summary.push(`Focal: ${Math.round(x.focalLength)} mm${x.focalLength35 && x.focalLength35 !== Math.round(x.focalLength) ? ` (equiv. ${x.focalLength35} mm)` : ''}`);
    const t = x.exposureTimeSeconds;
    if (t || x.fNumber || x.iso) summary.push([t ? (t >= 1 ? `${t}s` : `1/${Math.round(1 / t)}s`) : null, x.fNumber ? `f/${x.fNumber}` : null, x.iso ? `ISO ${x.iso}` : null].filter(Boolean).join(' · '));
    if (x.localDateTime) summary.push(`Horário: ${x.localDateTime.replace('T', ' ')}${x.utcOffset ? ` (fuso ${x.utcOffset})` : ' (sem fuso gravado)'}`);
    if (Number.isFinite(x.gpsLat) && Number.isFinite(x.gpsLon)) summary.push(`GPS: ${x.gpsLat.toFixed(4)}, ${x.gpsLon.toFixed(4)}`);
    if (x.pixelPitchUm) summary.push(`Pixel do sensor: ${x.pixelPitchUm} µm`);
    if (!cam) summary.push('O arquivo não trouxe dados de câmera.');
    return {
      kind: raw ? 'raw' : 'tiff',
      exif: x,
      fits: null,
      form: {
        dateISO: x.dateTimeOriginal,
        frames: null,
        secondsPerFrame: null,
        exposureSeconds: null,
        gain: null,
        filter: null,
        software: null,
        lensText: [x.lensModel, x.focalLength ? `${Math.round(x.focalLength)}mm` : null, x.fNumber ? `f/${x.fNumber}` : null].filter(Boolean).join(' ') || null,
      },
      summary,
    };
  }

  async function read(file) {
    let out;
    if (isFits(file.name)) out = fromFits(await readFitsHeader(file), file);
    else {
      const x = await window.ExifParser.parseAny(file);
      if (!x || (!x.cameraModel && !x.dateTimeOriginal)) {
        throw new Error(/\.cr3$/i.test(file.name || '') ? 'Não consegui ler esse CR3 aqui. Tenta um CR2, DNG ou o TIFF exportado.' : 'Não encontrei dados de câmera nesse arquivo.');
      }
      out = fromExif(x, file);
    }
    // limpa campos vazios do exif pra não apagar o que já existe ao mesclar
    Object.keys(out.exif).forEach((k) => { if (out.exif[k] == null) delete out.exif[k]; });
    out.meta = { fileName: file.name, kind: out.kind, readAt: new Date().toISOString(), sizeMB: Math.round((file.size / 1048576) * 10) / 10 };
    return out;
  }

  /** Botão + input escondido; chama onRead(resultado) ou mostra o erro no elemento de status. */
  function wireButton(btn, statusEl, onRead) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ACCEPT;
    input.style.display = 'none';
    btn.after(input);
    btn.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      input.value = '';
      if (!f) return;
      statusEl.textContent = `Lendo ${f.name}…`;
      try {
        const r = await read(f);
        statusEl.innerHTML = `<strong>✓ ${r.kind === 'fits' ? 'FITS' : r.kind === 'raw' ? 'RAW' : 'Arquivo'} lido</strong> (o arquivo não foi guardado):<br>${r.summary.map((s) => s.replace(/[<>&]/g, '')).join('<br>')}`;
        onRead(r);
      } catch (e) {
        statusEl.textContent = e.message || 'Não consegui ler esse arquivo.';
      }
    });
  }

  return { read, wireButton, ACCEPT };
})();
