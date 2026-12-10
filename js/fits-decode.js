/**
 * FitsDecode - transforma a IMAGEM de um arquivo FITS (Seestar e outros) numa foto visível.
 * - lê 8/16/32 bits inteiros e 32/64 bits de ponto flutuante (big-endian), com BZERO/BSCALE;
 * - cor: 3 planos (NAXIS3 = 3) ou Bayer (BAYERPAT) por superpixel; senão, preto e branco;
 * - esticamento automático: linear pra Sol/Lua (objeto claro), "STF" pra céu profundo;
 * - FITS guarda de baixo pra cima: vira a imagem, a não ser que ROWORDER diga TOP-DOWN.
 */
window.FitsDecode = (function () {
  function isFits(file) { return /\.(fit|fits|fts)$/i.test((file && file.name) || ''); }

  function parseHeader(bytes) {
    const head = {}; let end = -1;
    for (let off = 0; off + 80 <= bytes.length; off += 80) {
      let card = '';
      for (let i = 0; i < 80; i++) card += String.fromCharCode(bytes[off + i]);
      const key = card.slice(0, 8).trim();
      if (key === 'END') { end = off + 80; break; }
      if (!key || card[8] !== '=') continue;
      let v = card.slice(10).trim();
      if (v.startsWith("'")) { const e = v.indexOf("'", 1); v = v.slice(1, e > 0 ? e : undefined).trim(); } else {
        v = v.split('/')[0].trim();
        const n = Number(v);
        if (v !== '' && !isNaN(n)) v = n;
      }
      head[key] = v;
    }
    if (end < 0) throw new Error('Cabeçalho FITS incompleto.');
    return { head, dataStart: Math.ceil(end / 2880) * 2880 };
  }

  function readPlane(dv, start, n, bitpix, bzero, bscale) {
    const out = new Float32Array(n);
    const bytes = Math.abs(bitpix) / 8;
    for (let i = 0, p = start; i < n; i++, p += bytes) {
      let v;
      switch (bitpix) {
        case 8: v = dv.getUint8(p); break;
        case 16: v = dv.getInt16(p, false); break;
        case 32: v = dv.getInt32(p, false); break;
        case -32: v = dv.getFloat32(p, false); break;
        case -64: v = dv.getFloat64(p, false); break;
        default: throw new Error('BITPIX não suportado: ' + bitpix);
      }
      out[i] = bzero + bscale * v;
    }
    return out;
  }

  function sample(arr, step) { const s = []; for (let i = 0; i < arr.length; i += step) { const v = arr[i]; if (v === v) s.push(v); } return s.sort((a, b) => a - b); }
  const pct = (s, q) => s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];

  function debayer(mono, w, h, pat) {
    const W = Math.floor(w / 2); const H = Math.floor(h / 2);
    const R = new Float32Array(W * H); const G = new Float32Array(W * H); const B = new Float32Array(W * H);
    const p = String(pat).toUpperCase().trim();
    const pos = { R: p.indexOf('R'), B: p.indexOf('B') };
    const at = (x, y, k) => mono[(y * 2 + (k >> 1)) * w + x * 2 + (k & 1)];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; let g = 0;
      for (let k = 0; k < 4; k++) if (k !== pos.R && k !== pos.B) g += at(x, y, k);
      R[i] = at(x, y, pos.R); B[i] = at(x, y, pos.B); G[i] = g / 2;
    }
    return { planes: [R, G, B], w: W, h: H };
  }

  /**
   * Só lê os dados (sem esticar): → { planes, w, h, color, head, flip, nominalMax }.
   * nominalMax = o "branco" do formato (1 em ponto flutuante, 65535 em 16 bits…).
   */
  async function readData(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const { head, dataStart } = parseHeader(bytes);
    const bitpix = head.BITPIX; const naxis = head.NAXIS;
    let w = head.NAXIS1; let h = head.NAXIS2; const n3 = naxis >= 3 ? head.NAXIS3 : 1;
    if (!(naxis >= 2) || !w || !h) throw new Error('Este FITS não tem uma imagem 2D.');
    const dv = new DataView(buf);
    const bz = typeof head.BZERO === 'number' ? head.BZERO : 0;
    const bs = typeof head.BSCALE === 'number' ? head.BSCALE : 1;
    const plane = w * h; const pbytes = plane * Math.abs(bitpix) / 8;
    if (dataStart + pbytes * Math.min(n3, 3) > buf.byteLength) throw new Error('Arquivo FITS cortado (menor que o tamanho declarado).');
    let planes;
    if (n3 >= 3) planes = [0, 1, 2].map((k) => readPlane(dv, dataStart + k * pbytes, plane, bitpix, bz, bs));
    else {
      const mono = readPlane(dv, dataStart, plane, bitpix, bz, bs);
      if (head.BAYERPAT && /^[RGB]{4}$/i.test(String(head.BAYERPAT).trim())) { const d = debayer(mono, w, h, head.BAYERPAT); planes = d.planes; w = d.w; h = d.h; } else planes = [mono];
    }
    let nominalMax;
    if (bitpix < 0) {
      const s = sample(planes[0], Math.max(1, Math.floor((w * h) / 100000)));
      const top = pct(s, 0.9999);
      nominalMax = top <= 1.5 ? 1 : top; // Siril salva 0..1; outros programas podem não normalizar
    } else if (bitpix === 8) nominalMax = 255;
    else if (bitpix === 16) nominalMax = bz >= 32768 ? 65535 : 32767;
    else nominalMax = pct(sample(planes[0], Math.max(1, Math.floor((w * h) / 100000))), 0.9999) || 1;
    const flip = String(head.ROWORDER || '').toUpperCase().trim() !== 'TOP-DOWN';
    return { planes, w, h, color: planes.length === 3, head, flip, nominalMax };
  }

  /** Dados → canvas, com uma função 0..1 por canal (maps[k](valor bruto)). */
  function render(raw, maps) {
    const { planes, w, h, color, flip } = raw;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(w, h); const d = img.data;
    for (let y = 0; y < h; y++) {
      const sy = flip ? h - 1 - y : y;
      for (let x = 0; x < w; x++) {
        const si = sy * w + x; const o = (y * w + x) * 4;
        if (color) {
          d[o] = maps[0](planes[0][si]) * 255; d[o + 1] = maps[1](planes[1][si]) * 255; d[o + 2] = maps[2](planes[2][si]) * 255;
        } else { const v = maps[0](planes[0][si]) * 255; d[o] = v; d[o + 1] = v; d[o + 2] = v; }
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  }

  /** → { canvas, head, mode: 'claro'|'profundo', color } */
  async function decode(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const { head, dataStart } = parseHeader(bytes);
    const bitpix = head.BITPIX; const naxis = head.NAXIS;
    let w = head.NAXIS1; let h = head.NAXIS2; const n3 = naxis >= 3 ? head.NAXIS3 : 1;
    if (!(naxis >= 2) || !w || !h) throw new Error('Este FITS não tem uma imagem 2D.');
    const dv = new DataView(buf);
    const bz = typeof head.BZERO === 'number' ? head.BZERO : 0;
    const bs = typeof head.BSCALE === 'number' ? head.BSCALE : 1;
    const plane = w * h; const pbytes = plane * Math.abs(bitpix) / 8;
    if (dataStart + pbytes * Math.min(n3, 3) > buf.byteLength) throw new Error('Arquivo FITS cortado (menor que o tamanho declarado).');
    let planes;
    if (n3 >= 3) planes = [0, 1, 2].map((k) => readPlane(dv, dataStart + k * pbytes, plane, bitpix, bz, bs));
    else {
      const mono = readPlane(dv, dataStart, plane, bitpix, bz, bs);
      if (head.BAYERPAT && /^[RGB]{4}$/i.test(String(head.BAYERPAT).trim())) { const d = debayer(mono, w, h, head.BAYERPAT); planes = d.planes; w = d.w; h = d.h; } else planes = [mono];
    }
    const color = planes.length === 3;
    const step = Math.max(1, Math.floor((w * h) / 200000));
    const lumS = sample(color ? planes[1] : planes[0], step);
    const lo = pct(lumS, 0.001); const hi = pct(lumS, 0.9995); const med = pct(lumS, 0.5);
    const bright = lumS.filter((v) => v > lo + (hi - lo) * 0.5).length / lumS.length;
    const mode = bright > 0.03 ? 'claro' : 'profundo';

    // função de esticamento por canal → 0..1
    const maps = planes.map((P) => {
      if (mode === 'claro') {
        const s = color ? lumS : sample(P, step);
        const b = pct(s, 0.005); const wpt = pct(s, 0.9995);
        return (v) => Math.max(0, Math.min(1, (v - b) / Math.max(1e-9, wpt - b)));
      }
      const s = sample(P, step);
      const m0 = pct(s, 0.5);
      const mad = pct(s.map((v) => Math.abs(v - m0)).sort((a, b) => a - b), 0.5) * 1.4826;
      const top = pct(s, 0.99995);
      const c0 = Math.max(pct(s, 0), m0 - 2.8 * mad);
      const x0 = (m0 - c0) / Math.max(1e-9, top - c0);
      const t = 0.22;
      const m = (x0 * (1 - t)) / (x0 - 2 * t * x0 + t);
      return (v) => {
        const x = Math.max(0, Math.min(1, (v - c0) / Math.max(1e-9, top - c0)));
        return x === 0 ? 0 : ((m - 1) * x) / ((2 * m - 1) * x - m);
      };
    });

    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(w, h); const d = img.data;
    const flip = String(head.ROWORDER || '').toUpperCase().trim() !== 'TOP-DOWN';
    for (let y = 0; y < h; y++) {
      const sy = flip ? h - 1 - y : y;
      for (let x = 0; x < w; x++) {
        const si = sy * w + x; const o = (y * w + x) * 4;
        if (color) {
          d[o] = maps[0](planes[0][si]) * 255; d[o + 1] = maps[1](planes[1][si]) * 255; d[o + 2] = maps[2](planes[2][si]) * 255;
        } else { const v = maps[0](planes[0][si]) * 255; d[o] = v; d[o + 1] = v; d[o + 2] = v; }
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return { canvas: cv, head, mode, color, median: med };
  }

  /** FITS → File JPEG pronto pra virar foto do app. */
  async function toImageFile(file) {
    const r = await decode(file);
    const blob = await new Promise((res) => r.canvas.toBlob(res, 'image/jpeg', 0.95));
    const name = (file.name || 'imagem.fit').replace(/\.(fit|fits|fts)$/i, '.jpg');
    return { file: new File([blob], name, { type: 'image/jpeg' }), info: r };
  }

  return { isFits, decode, toImageFile, readData, render, sample, pct };
})();
