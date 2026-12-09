/**
 * MoonMineral - "Lua mineral": realça as cores reais (bem fracas) do solo lunar.
 * Basaltos ricos em titânio puxam pro azul; os ricos em ferro e pobres em titânio, pro laranja.
 * Funciona só com foto colorida (o S30 fotografa colorido).
 *
 * Também monta o card 4:5 de exportação (reaproveitável pelas outras fichas).
 */
window.MoonMineral = (function () {
  function boxBlur(src, w, h, r) {
    const tmp = new Float32Array(src.length); const out = new Float32Array(src.length);
    const win = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      let acc = 0; const row = y * w;
      for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / win;
        acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / win;
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    return out;
  }

  /**
   * Processa a imagem (HTMLImageElement/ImageBitmap) → { canvas, colorful }.
   * gain: quanto realçar (4 = sutil, 12 = forte).
   */
  function mineralize(img, gain, maxSide) {
    const W = img.naturalWidth || img.width; const H = img.naturalHeight || img.height;
    const s = Math.min(1, (maxSide || 2400) / Math.max(W, H));
    const w = Math.round(W * s); const h = Math.round(H * s);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const im = ctx.getImageData(0, 0, w, h); const d = im.data;
    const n = w * h;
    const L = new Float32Array(n); const cr = new Float32Array(n); const cg = new Float32Array(n); const cb = new Float32Array(n);
    for (let i = 0, k = 0; k < n; i += 4, k++) {
      const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
      L[k] = l; cr[k] = d[i] - l; cg[k] = d[i + 1] - l; cb[k] = d[i + 2] - l;
    }
    // tira o tom geral (balanço de branco) usando só a Lua
    let mr = 0, mg = 0, mb = 0, cnt = 0;
    for (let k = 0; k < n; k++) if (L[k] > 35 && L[k] < 250) { mr += cr[k]; mg += cg[k]; mb += cb[k]; cnt++; }
    if (!cnt) return { canvas: cv, colorful: false };
    mr /= cnt; mg /= cnt; mb /= cnt;
    let sd = 0;
    for (let k = 0; k < n; k++) {
      cr[k] -= mr; cg[k] -= mg; cb[k] -= mb;
      if (L[k] > 35 && L[k] < 250) sd += cr[k] * cr[k] + cg[k] * cg[k] + cb[k] * cb[k];
    }
    sd = Math.sqrt(sd / cnt);
    const colorful = sd > 0.9 && Math.abs(mr) + Math.abs(mg) + Math.abs(mb) < 200;
    // suaviza a cor (o realce amplifica ruído), mantém o detalhe no brilho
    const r = Math.max(1, Math.round(Math.max(w, h) / 500));
    const br = boxBlur(boxBlur(cr, w, h, r), w, h, r);
    const bg = boxBlur(boxBlur(cg, w, h, r), w, h, r);
    const bb = boxBlur(boxBlur(cb, w, h, r), w, h, r);
    for (let i = 0, k = 0; k < n; i += 4, k++) {
      const fade = Math.min(1, L[k] / 40); // não pinta o céu
      const g = gain * fade;
      d[i] = Math.max(0, Math.min(255, L[k] + br[k] * g));
      d[i + 1] = Math.max(0, Math.min(255, L[k] + bg[k] * g));
      d[i + 2] = Math.max(0, Math.min(255, L[k] + bb[k] * g));
    }
    ctx.putImageData(im, 0, 0);
    return { canvas: cv, colorful };
  }

  // ---------- card 4:5 ----------

  async function svgToImage(svg, w, h) {
    const url = URL.createObjectURL(new Blob([svg.replace('<svg ', `<svg width="${w}" height="${h}" `)], { type: 'image/svg+xml' }));
    try {
      return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }

  /** Base (img/canvas) + desenho SVG (viewBox = pixels da foto original) num canvas. */
  async function composite(base, svg, origW, origH, maxSide) {
    const W = base.naturalWidth || base.width; const H = base.naturalHeight || base.height;
    const s = Math.min(1, (maxSide || 4096) / Math.max(W, H));
    const cv = document.createElement('canvas'); cv.width = Math.round(W * s); cv.height = Math.round(H * s);
    const ctx = cv.getContext('2d');
    ctx.drawImage(base, 0, 0, cv.width, cv.height);
    if (svg) ctx.drawImage(await svgToImage(svg, cv.width, cv.height), 0, 0, cv.width, cv.height);
    return cv;
  }

  function wrapText(ctx, text, maxW) {
    const words = text.split(' '); const lines = []; let cur = '';
    words.forEach((w) => { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; });
    if (cur) lines.push(cur);
    return lines;
  }

  /**
   * Card 1080×1350: imagem quadrada em cima (recorte {x,y,size} em pixels do canvas de origem)
   * e texto embaixo. → Blob JPEG
   */
  async function card({ source, crop, kicker, title, subtitle, facts, footer }) {
    const W = 1080; const H = 1350; const IMG = 1080;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#07090d'; ctx.fillRect(0, 0, W, H);
    const sw = source.width; const sh = source.height;
    const c = crop || { x: (sw - Math.min(sw, sh)) / 2, y: (sh - Math.min(sw, sh)) / 2, size: Math.min(sw, sh) };
    ctx.drawImage(source, c.x, c.y, c.size, c.size, 0, 0, IMG, IMG);
    const grad = ctx.createLinearGradient(0, IMG - 160, 0, IMG);
    grad.addColorStop(0, 'rgba(7,9,13,0)'); grad.addColorStop(1, 'rgba(7,9,13,1)');
    ctx.fillStyle = grad; ctx.fillRect(0, IMG - 160, W, 160);
    const pad = 64; let y = IMG + 6;
    ctx.textBaseline = 'top';
    if (kicker) { ctx.fillStyle = '#e8935a'; ctx.font = '600 24px system-ui, sans-serif'; ctx.fillText(kicker.toUpperCase(), pad, y - 40); }
    ctx.fillStyle = '#f2efe8'; ctx.font = '700 58px system-ui, sans-serif';
    ctx.fillText(title, pad, y); y += 74;
    if (subtitle) { ctx.fillStyle = '#a7adbb'; ctx.font = '400 28px system-ui, sans-serif'; ctx.fillText(subtitle, pad, y); y += 46; }
    if (facts && facts.length) {
      ctx.font = '500 26px system-ui, sans-serif'; ctx.fillStyle = '#d8d4ca';
      wrapText(ctx, facts.join('  ·  '), W - pad * 2).slice(0, 2).forEach((ln) => { ctx.fillText(ln, pad, y); y += 36; });
    }
    ctx.fillStyle = '#6f7686'; ctx.font = '500 22px system-ui, sans-serif';
    ctx.fillText(footer || 'S30 Cosmic Companion', pad, H - 54);
    return new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.93));
  }

  return { mineralize, composite, card };
})();
