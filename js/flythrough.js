/**
 * FlyEngine - motor de "fly-through": voo através das estrelas a partir de duas
 * camadas alinhadas (nebulosa SEM estrelas + SÓ estrelas, ex.: saída do StarNet).
 *
 * Como funciona:
 *  1. Detecta cada estrela na camada de estrelas e recorta cada uma num "sprite"
 *     (com borda suave). O que sobra (estrelas muito fracas) vira a camada de fundo.
 *  2. Dá a cada estrela uma profundidade (as brilhantes tendem a ficar mais perto).
 *  3. A câmera avança em 3D rumo ao ponto de fuga: estrelas próximas crescem e passam
 *     pela câmera, as distantes quase não andam (paralaxe). A nebulosa aproxima devagar
 *     e tudo gira um pouco.
 *  4. Exporta MP4 (H.264) quadro a quadro com WebCodecs + mp4-muxer; sem WebCodecs,
 *     grava em tempo real com MediaRecorder.
 */
window.FlyEngine = (function () {
  const D2R = Math.PI / 180;
  const Z_RANGE = 10;   // profundidade máxima das estrelas (unidades arbitrárias)
  const Z_NEAR = 0.35;  // a estrela "passa" pela câmera e renasce lá no fundo
  const MUXER_URL = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.min.js';

  const FORMATS = {
    '9:16': { w: 1080, h: 1920, label: 'Reels 9:16' },
    '4:5': { w: 1080, h: 1350, label: 'Feed 4:5' },
    '1:1': { w: 1080, h: 1080, label: 'Quadrado' },
    '16:9': { w: 1920, h: 1080, label: 'Paisagem 16:9' },
  };

  const DEFAULTS = { starCount: 3000, starBoost: 50, starPop: 0.6, depth: 0.45, duration: 10, speed: 0.55, rotation: 10, zoom: 1.3, near: 0.55, trail: 0.3, smooth: true, vx: 0.5, vy: 0.5, format: '9:16' };

  const PRESETS = {
    suave: { label: 'Deriva suave', depth: 0.3, duration: 12, speed: 0.25, rotation: 5, zoom: 1.15, near: 0.35, trail: 0.1 },
    mergulho: { label: 'Mergulho', depth: 0.45, duration: 10, speed: 0.55, rotation: 10, zoom: 1.3, near: 0.55, trail: 0.3 },
    hiper: { label: 'Hiperespaço', depth: 0.65, duration: 8, speed: 0.95, rotation: 18, zoom: 1.45, near: 0.8, trail: 0.85 },
  };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const isSmallDevice = () => (navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 820);
  const maxWork = () => (isSmallDevice() ? 2000 : 3000);

  // ---------- leitura das imagens ----------

  async function fileToBitmap(file) {
    let blob = file;
    if (window.TiffDecode && window.TiffDecode.isTiff(file)) blob = await window.TiffDecode.toPngBlob(file);
    if (window.createImageBitmap) {
      try { return await createImageBitmap(blob); } catch (e) { /* cai pro <img> */ }
    }
    const url = URL.createObjectURL(blob);
    try {
      return await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Formato de imagem não suportado')); im.src = url; });
    } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
  }

  /** Desenha a imagem num canvas de trabalho (lado maior ≤ max) ou num tamanho exato. */
  function toCanvas(src, w, h) {
    const sw = src.naturalWidth || src.width; const sh = src.naturalHeight || src.height;
    if (!w) { const k = Math.min(1, maxWork() / Math.max(sw, sh)); w = Math.round(sw * k); h = Math.round(sh * k); }
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, w, h);
    return c;
  }

  // ---------- FITS (Siril) ----------

  /** Lê um arquivo como FITS bruto ({ fits }) ou como imagem comum (bitmap). */
  async function readLayer(file) {
    if (window.FitsDecode && window.FitsDecode.isFits(file)) return { fits: await window.FitsDecode.readData(file) };
    return fileToBitmap(file);
  }

  function stfParams(P, nominal) {
    const F = window.FitsDecode;
    const s = F.sample(P, Math.max(1, Math.floor(P.length / 200000))).map((v) => v / nominal);
    const m0 = F.pct(s, 0.5);
    let mad = F.pct(s.map((v) => Math.abs(v - m0)).sort((a, b) => a - b), 0.5) * 1.4826;
    // fundo sem ruído (raro, ex.: preto aplicado no Siril): estima a dispersão pelos quartis, senão o esticamento vai ao infinito
    if (mad < 1e-5) mad = Math.max((F.pct(s, 0.75) - F.pct(s, 0.25)) / 1.35, m0 * 0.25, 1e-4);
    const c0 = Math.max(F.pct(s, 0), m0 - 2.8 * mad);
    const x0 = clamp((m0 - c0) / Math.max(1e-9, 1 - c0), 1e-3, 0.999);
    const t = 0.22;
    return { c0, m: (x0 * (1 - t)) / (x0 - 2 * t * x0 + t) };
  }

  /**
   * Camada de estrelas LINEAR (o StarNet do Siril costuma devolver a máscara de estrelas
   * sem esticar: quase tudo entre 0 e 0,003). Usada "como está", só as ~20 mais brilhantes
   * aparecem. Detecta isso pela distribuição de brilho.
   */
  function starLayerStats(raw) {
    const F = window.FitsDecode; const nm = raw.nominalMax; const P = raw.planes; const n = P[0].length;
    const step = Math.max(1, Math.floor(n / 250000)); const s = [];
    for (let i = 0; i < n; i += step) { let v = P[0][i]; for (let k = 1; k < P.length; k++) if (P[k][i] > v) v = P[k][i]; if (v === v) s.push(v / nm); }
    s.sort((a, b) => a - b);
    const med = F.pct(s, 0.5);
    const dev = s.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
    const sigma = F.pct(dev, 0.5) * 1.4826;
    return { med, sigma, p999: F.pct(s, 0.999), linear: F.pct(s, 0.999) < 0.05 };
  }

  /**
   * Esticamento asinh das estrelas (o mesmo princípio do StarComposer/VeraLux): revela as fracas
   * sem estourar as brilhantes, e preserva a cor (mesmo fator nos 3 canais).
   * boost 0..100 (50 = automático: o 99,9º percentil vai a ~1/3 do branco).
   */
  function renderStarsAsinh(raw, st, boost) {
    const bp = st.med + 3 * st.sigma;
    const target = 0.33; const p = Math.max(1e-6, st.p999 - bp);
    let lo = 1; let hi = 1e7; // acha beta: asinh(p*beta)/asinh(beta) = target
    for (let it = 0; it < 60; it++) { const m = Math.sqrt(lo * hi); if (Math.asinh(p * m) / Math.asinh(m) < target) lo = m; else hi = m; }
    const beta = Math.sqrt(lo * hi) * Math.pow(4, ((boost == null ? 50 : boost) - 50) / 25);
    const norm = 1 / Math.asinh(beta);
    const { planes, w, h, color, flip } = raw; const nm = raw.nominalMax;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d'); const img = ctx.createImageData(w, h); const d = img.data;
    for (let y = 0; y < h; y++) {
      const sy = flip ? h - 1 - y : y;
      for (let x = 0; x < w; x++) {
        const si = sy * w + x; const o = (y * w + x) * 4;
        const r = planes[0][si] / nm - bp; const g = (color ? planes[1][si] : planes[0][si]) / nm - bp; const b = (color ? planes[2][si] : planes[0][si]) / nm - bp;
        const L = Math.max(r, g, b);
        if (!(L > 0)) { d[o] = 0; d[o + 1] = 0; d[o + 2] = 0; d[o + 3] = 255; continue; }
        const k = Math.asinh(L * beta) * norm / L;
        d[o] = clamp(r * k, 0, 1) * 255; d[o + 1] = clamp(g * k, 0, 1) * 255; d[o + 2] = clamp(b * k, 0, 1) * 255; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  }

  /**
   * Converte camadas FITS em canvas com UM esticamento em comum (definido pela nebulosa),
   * pra estrelas e nebulosa continuarem combinando. Já esticadas (o normal depois do
   * StarNet no Siril) → mostra como estão; ainda lineares → curva STF da nebulosa nas duas.
   */
  function prepareLayers(neb, stars, force, starBoost) {
    const isF = (x) => x && x.fits;
    if (!isF(neb) && !isF(stars)) return { neb, stars, note: '', fits: false };
    const F = window.FitsDecode;
    const ref = isF(neb) ? neb.fits : null;
    let stf = null;
    if (ref) {
      const lum = ref.planes[ref.color ? 1 : 0];
      const smp = F.sample(lum, Math.max(1, Math.floor(lum.length / 200000)));
      const med = F.pct(smp, 0.5) / ref.nominalMax; const top = F.pct(smp, 0.999) / ref.nominalMax;
      // linear: fundo escuro E nem a parte mais clara da nebulosa chega perto do branco
      const looksLinear = med < 0.04 && top < 0.4;
      if (force === true || (force == null && looksLinear)) stf = ref.planes.map((P) => stfParams(P, ref.nominalMax));
    }
    const toCanvasF = (raw) => F.render(raw, raw.planes.map((P, k) => {
      const nm = raw.nominalMax;
      if (!stf) return (v) => clamp(v / nm, 0, 1);
      const q = stf[Math.min(k, stf.length - 1)];
      return (v) => {
        const x = clamp((v / nm - q.c0) / Math.max(1e-9, 1 - q.c0), 0, 1);
        return x === 0 ? 0 : ((q.m - 1) * x) / ((2 * q.m - 1) * x - q.m);
      };
    }));
    // estrelas lineares ganham esticamento próprio (senão quase todas ficam invisíveis)
    const sst = isF(stars) ? starLayerStats(stars.fits) : null;
    const starsLinear = !!(sst && sst.linear);
    const starsCanvas = !isF(stars) ? stars : starsLinear ? renderStarsAsinh(stars.fits, sst, starBoost) : toCanvasF(stars.fits);
    const notes = [];
    if (isF(neb)) notes.push(stf ? 'Nebulosa esticada automaticamente.' : 'Nebulosa usada como está (já esticada).');
    if (starsLinear) notes.push('Camada de estrelas estava linear — esticada à parte (asinh) pra revelar as fracas.');
    return { neb: isF(neb) ? toCanvasF(neb.fits) : neb, stars: starsCanvas, note: notes.join(' '), fits: true, stretched: !!stf, starsLinear };
  }

  // ---------- detecção e recorte das estrelas ----------

  function radialMask(g, cx, cy, R) {
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.55, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, R, 0, 6.2832); g.fill();
  }

  const SS = 2; // estrelas guardadas em 2× a resolução: continuam nítidas quando passam perto e crescem

  function analyzeStars(starsCanvas, maxStars, pop) {
    pop = pop == null ? 0.6 : pop;
    const w = starsCanvas.width; const h = starsCanvas.height;
    const g = starsCanvas.getContext('2d', { willReadFrequently: true });
    const px = g.getImageData(0, 0, w, h).data;
    const L = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = Math.max(px[j], px[j + 1], px[j + 2]);

    // fundo: mediana e desvio robusto (MAD) de uma amostra
    const N = Math.min(40000, L.length); const sample = new Uint8Array(N);
    let seed = 12345; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < N; i++) sample[i] = L[Math.floor(rnd() * L.length)];
    sample.sort();
    const med = sample[N >> 1];
    const dev = new Uint8Array(N); for (let i = 0; i < N; i++) dev[i] = Math.abs(sample[i] - med);
    dev.sort();
    const mad = dev[N >> 1] * 1.4826;
    const thr = Math.min(250, med + Math.max(6, 5 * mad));

    // candidatos: máximos locais acima do limiar
    const cands = [];
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x; const v = L[i];
        if (v <= thr) continue;
        if (L[i - 1] > v || L[i + 1] > v || L[i - w] > v || L[i + w] > v || L[i - w - 1] > v || L[i - w + 1] > v || L[i + w - 1] > v || L[i + w + 1] > v) continue;
        cands.push(i);
      }
    }
    cands.sort((a, b) => L[b] - L[a]);

    const claimed = new Uint8Array(w * h);
    const stars = [];
    const limit = maxStars || 1800;
    const extra = []; // estrelas reais além do limite: saem do vídeo (inclusive do resíduo)
    for (let ci = 0; ci < cands.length; ci++) {
      const i = cands[ci]; if (claimed[i]) continue;
      let x = i % w; let y = (i / w) | 0;
      const peak = L[i]; const half = med + (peak - med) * 0.25;
      // raio: anda em 4 direções até cair abaixo de 25% do pico
      let rs = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        let k = 1; while (k < 60) { const xx = x + dx * k; const yy = y + dy * k; if (xx < 0 || yy < 0 || xx >= w || yy >= h || L[yy * w + xx] < half) break; k++; }
        rs += k;
      }
      const r = Math.max(0.8, rs / 4);
      // centro pelo brilho (corrige núcleos saturados "achatados")
      const win = Math.ceil(r * 1.5) + 1; let sx = 0; let sy = 0; let sw = 0;
      for (let yy = Math.max(0, y - win); yy <= Math.min(h - 1, y + win); yy++) {
        for (let xx = Math.max(0, x - win); xx <= Math.min(w - 1, x + win); xx++) {
          const v = L[yy * w + xx] - half; if (v > 0) { sx += xx * v; sy += yy * v; sw += v; }
        }
      }
      if (sw > 0) { x = sx / sw; y = sy / sw; }
      const R = clamp(Math.ceil(r * 3.2 + 2 + (peak > 245 ? r : 0)), 3, 70);
      const claimR = Math.max(2, r * 2.4);
      for (let yy = Math.max(0, Math.floor(y - claimR)); yy <= Math.min(h - 1, Math.ceil(y + claimR)); yy++) {
        for (let xx = Math.max(0, Math.floor(x - claimR)); xx <= Math.min(w - 1, Math.ceil(x + claimR)); xx++) {
          if ((xx - x) * (xx - x) + (yy - y) * (yy - y) <= claimR * claimR) claimed[yy * w + xx] = 1;
        }
      }
      // recorte do sprite: com nitidez o halo encolhe, então a margem pode ser menor (atlas menor = mais rápido)
      const Rs = pop > 0.3 ? clamp(Math.ceil(r * 2.3 + 2 + (peak > 245 ? r : 0)), 3, 56) : R;
      const star = { x, y, r, R, Rs, flux: (peak - med) * r * r };
      if (stars.length < limit) stars.push(star); else extra.push(star);
    }

    // atlas de sprites (prateleiras)
    // resolução do atlas: até 2× (nítidas quando crescem), mas cabendo em ~2048×2048 —
    // atlas grande demais sai da placa de vídeo e cada quadro fica 4× mais lento
    let area = 0; stars.forEach((s) => { area += (2 * s.Rs + 1) * (2 * s.Rs + 1); });
    const ss = clamp(Math.sqrt(2.3e6 / Math.max(1, area)), 1, SS);
    const AW = 2048; let cx = 0; let cy = 0; let rowH = 0;
    stars.forEach((s) => {
      const size = 2 * s.Rs + 1; const asz = Math.round(size * ss);
      if (cx + asz > AW) { cx = 0; cy += rowH + 1; rowH = 0; }
      s.ax = cx; s.ay = cy; s.size = size; s.asz = asz; cx += asz + 1; rowH = Math.max(rowH, asz);
    });
    const atlas = document.createElement('canvas'); atlas.width = AW; atlas.height = Math.max(1, cy + rowH + 1);
    const ag = atlas.getContext('2d', { willReadFrequently: true });
    const residual = document.createElement('canvas'); residual.width = w; residual.height = h;
    const rg = residual.getContext('2d'); rg.drawImage(starsCanvas, 0, 0);
    rg.globalCompositeOperation = 'destination-out';
    // 1) copia os recortes ampliados (2×) pro atlas de uma vez
    ag.imageSmoothingQuality = 'high';
    stars.forEach((s) => {
      ag.drawImage(starsCanvas, s.x - s.Rs, s.y - s.Rs, s.size, s.size, s.ax, s.ay, s.asz, s.asz);
      radialMask(rg, s.x, s.y, s.R);
    });
    // 2) UMA leitura do atlas: nitidez (o halo cai mais rápido, potência relativa ao pico),
    //    núcleo mais brilhante/opaco, e o recorte redondo com borda suave
    const gExp = 1 + 1.6 * pop; const gain = 1 + 2.6 * pop;
    const id = ag.getImageData(0, 0, atlas.width, atlas.height); const d = id.data; const AWd = atlas.width;
    stars.forEach((s) => {
      const asz = s.asz; const c0 = asz / 2; const Rm = asz / 2;
      let pk = 1;
      for (let yy = 0; yy < asz; yy++) for (let xx = 0; xx < asz; xx++) { const j = ((s.ay + yy) * AWd + s.ax + xx) * 4; pk = Math.max(pk, d[j], d[j + 1], d[j + 2]); }
      const pkNew = Math.min(255, pk * gain + 70 * pop);
      for (let yy = 0; yy < asz; yy++) {
        for (let xx = 0; xx < asz; xx++) {
          const j = ((s.ay + yy) * AWd + s.ax + xx) * 4;
          const rr = Math.hypot(xx + 0.5 - c0, yy + 0.5 - c0) / Rm;
          const mask = rr <= 0.55 ? 1 : rr >= 1 ? 0 : (1 - rr) / 0.45;
          if (mask <= 0) { d[j + 3] = 0; continue; }
          if (pop > 0.01) {
            const m = Math.max(d[j], d[j + 1], d[j + 2]);
            if (m) { const k = pkNew * Math.pow(m / pk, gExp) / m; d[j] = Math.min(255, d[j] * k); d[j + 1] = Math.min(255, d[j + 1] * k); d[j + 2] = Math.min(255, d[j + 2] * k); }
          }
          d[j + 3] = Math.round(255 * mask);
        }
      }
    });
    ag.putImageData(id, 0, 0);
    // o atlas lido pixel a pixel fica na memória da CPU; uma cópia "normal" fica na placa de vídeo
    // (sem isso cada quadro reenviava o atlas inteiro: ~200 ms/quadro em vez de ~10)
    const atlasGpu = document.createElement('canvas'); atlasGpu.width = atlas.width; atlasGpu.height = atlas.height;
    atlasGpu.getContext('2d').drawImage(atlas, 0, 0);
    extra.forEach((s) => radialMask(rg, s.x, s.y, s.R));

    // profundidade: ordem de brilho + um pouco de acaso
    const byFlux = stars.slice().sort((a, b) => b.flux - a.flux);
    byFlux.forEach((s, k) => { s.b = stars.length > 1 ? 1 - k / (stars.length - 1) : 1; s.j = rnd(); s.j2 = rnd(); });
    return { stars, atlas: atlasGpu, residual, threshold: thr, found: stars.length + extra.length };
  }

  // ---------- profundidade da nebulosa (2.5D) ----------

  /** Desfoque rápido (3 passadas de caixa ≈ gaussiano), separável. */
  function blur(src, w, h, r) {
    r = Math.max(1, Math.round(r));
    let a = Float32Array.from(src); let b = new Float32Array(src.length);
    const pass = (inp, out, horiz) => {
      const n = horiz ? w : h; const m = horiz ? h : w; const st = horiz ? 1 : w; const lineSt = horiz ? w : 1;
      const norm = 1 / (2 * r + 1);
      for (let l = 0; l < m; l++) {
        const base = l * lineSt; let acc = 0;
        for (let k = -r; k <= r; k++) acc += inp[base + clamp(k, 0, n - 1) * st];
        for (let i = 0; i < n; i++) {
          out[base + i * st] = acc * norm;
          acc += inp[base + Math.min(n - 1, i + r + 1) * st] - inp[base + Math.max(0, i - r) * st];
        }
      }
    };
    for (let it = 0; it < 3; it++) { pass(a, b, true); pass(b, a, false); }
    return a;
  }
  const pctOf = (arr, q) => { const step = Math.max(1, Math.floor(arr.length / 60000)); const s = []; for (let i = 0; i < arr.length; i += step) s.push(arr[i]); s.sort((x, y) => x - y); return s[Math.floor(q * (s.length - 1))]; };
  const smooth = (e0, e1, x) => { const t = clamp((x - e0) / Math.max(1e-9, e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

  /**
   * Mapa de "proximidade" (1 = perto da câmera, 0 = longe) a partir da nebulosa sem estrelas:
   * - céu vazio → fundo (longe);
   * - gás brilhante → meio; o miolo mais claro fica um pouco mais atrás que as bordas do gás;
   * - poeira escura recortada contra o gás claro → frente.
   * A poeira é medida em RELAÇÃO ao entorno (várias escalas), não pelo brilho absoluto,
   * então o céu escuro não vira "poeira".
   */
  function computeDepth(nebCanvas, opts) {
    const o = Object.assign({ invert: false }, opts || {});
    const k = Math.min(1, 1024 / Math.max(nebCanvas.width, nebCanvas.height));
    const w = Math.max(8, Math.round(nebCanvas.width * k)); const h = Math.max(8, Math.round(nebCanvas.height * k));
    const c = toCanvas(nebCanvas, w, h);
    const px = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const N = w * h; const L = new Float32Array(N);
    for (let i = 0, j = 0; i < N; i++, j += 4) L[i] = (0.3 * px[j] + 0.55 * px[j + 1] + 0.15 * px[j + 2]) / 255;
    const S = w / 1024; // escalas proporcionais ao tamanho
    const fine = blur(L, w, h, 1.5 * S + 1);
    const small = blur(L, w, h, 6 * S);
    const mid = blur(L, w, h, 18 * S);
    const big = blur(L, w, h, 70 * S);
    const sky = pctOf(big, 0.03); const top = pctOf(big, 0.998);
    const fSky = pctOf(fine, 0.03); const fTop = pctOf(fine, 0.997);
    const span = Math.max(0.02, top - sky);
    const near = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      // há nebulosa aqui? (escala grande, transição longa pra não criar "anel" na borda)
      const gas = smooth(sky + 0.05 * span, sky + 0.6 * span, big[i]);
      const bright = smooth(fSky, fTop, fine[i]);
      // poeira: mais escuro que o entorno, em duas escalas (faixas largas e filamentos finos),
      // medido contra o brilho típico do gás (denominador com piso → borda fraca não vira poeira)
      const den = Math.max(0.35 * span, mid[i] - sky);
      const lane = smooth(0.06, 0.45, (mid[i] - fine[i]) / den);
      const fil = smooth(0.05, 0.35, (small[i] - fine[i]) / Math.max(0.25 * span, small[i] - sky));
      const rift = smooth(0.08, 0.5, (big[i] - small[i]) / Math.max(0.35 * span, big[i] - sky)); // faixas largas entre os braços
      const dust = gas * Math.max(lane, 0.7 * fil, 0.85 * rift);
      let v = gas * (0.4 + 0.2 * (1 - bright));   // gás: claro = mais atrás
      v += dust * (0.92 - v);                     // poeira: vem pra frente
      near[i] = o.invert ? gas * (0.3 + 0.6 * bright) : v;
    }
    const d = blur(near, w, h, 1.5 * S + 1); // tira o ruído sem perder a forma dos braços
    // visualização: claro = perto
    const vis = document.createElement('canvas'); vis.width = w; vis.height = h;
    const vg = vis.getContext('2d'); const img = vg.createImageData(w, h);
    for (let i = 0, j = 0; i < N; i++, j += 4) { const v = clamp(d[i], 0, 1) * 255; img.data[j] = v; img.data[j + 1] = v; img.data[j + 2] = v; img.data[j + 3] = 255; }
    vg.putImageData(img, 0, 0);
    return { w, h, data: d, canvas: vis };
  }

  /**
   * Paralaxe 2.5D da nebulosa (WebGL): cada ponto se afasta do ponto de fuga conforme a
   * proximidade do mapa — a poeira da frente abre mais rápido que o gás de trás.
   * Saída num canvas do tamanho da nebulosa, desenhado no lugar dela pelo drawFrame.
   * Sem WebGL → null (a nebulosa fica plana, como antes).
   */
  function createWarp(nebCanvas, depth) {
    const cv = document.createElement('canvas'); cv.width = nebCanvas.width; cv.height = nebCanvas.height;
    const gl = cv.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
    if (!gl) return null;
    const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 uv;void main(){uv=a*0.5+0.5;gl_Position=vec4(a,0.,1.);}'));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, [
      'precision highp float;varying vec2 uv;uniform sampler2D img;uniform sampler2D dep;uniform vec2 V;uniform float A;',
      // inverte q = V + (p-V)*(1+A*n(p)) por ponto fixo (o mapa é suave, converge rápido)
      'void main(){vec2 p=uv;for(int i=0;i<5;i++){float n=texture2D(dep,p).r;p=V+(uv-V)/(1.0+A*n);}',
      'gl_FragColor=vec4(texture2D(img,clamp(p,0.0,1.0)).rgb,1.0);}',
    ].join('')));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    const tex = (unit, src) => {
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    };
    tex(0, nebCanvas); tex(1, depth.canvas);
    gl.uniform1i(gl.getUniformLocation(prog, 'img'), 0); gl.uniform1i(gl.getUniformLocation(prog, 'dep'), 1);
    const uV = gl.getUniformLocation(prog, 'V'); const uA = gl.getUniformLocation(prog, 'A');
    gl.viewport(0, 0, cv.width, cv.height);
    return {
      canvas: cv,
      /** vx, vy: ponto de fuga (0..1, y pra baixo); amount: expansão extra do que está mais perto. */
      render(vx, vy, amount) {
        gl.uniform2f(uV, vx, 1 - vy); gl.uniform1f(uA, amount);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return cv;
      },
    };
  }

  /** Monta a cena a partir das duas imagens (bitmaps ou canvases). */
  function buildScene(nebSrc, starsSrc, maxStars, pop) {
    const neb = toCanvas(nebSrc);
    const sw = starsSrc.naturalWidth || starsSrc.width; const sh = starsSrc.naturalHeight || starsSrc.height;
    const aspectDiff = Math.abs(sw / sh - neb.width / neb.height) / (neb.width / neb.height);
    const starsC = toCanvas(starsSrc, neb.width, neb.height);
    const a = analyzeStars(starsC, maxStars || (isSmallDevice() ? 1500 : 3000), pop);
    const depth = computeDepth(neb);
    let warp = null;
    try { warp = createWarp(neb, depth); } catch (e) { console.warn('[Estúdio] paralaxe indisponível:', e); }
    return { neb, depth, warp, residual: a.residual, atlas: a.atlas, stars: a.stars, found: a.found, w: neb.width, h: neb.height, aspectWarning: aspectDiff > 0.03 };
  }

  // ---------- desenho de um quadro ----------

  const ease = (t, smooth) => (smooth ? 0.5 - 0.5 * Math.cos(Math.PI * t) : t);

  /** Geometria do enquadramento (igual em todos os quadros, pra não "pular"). */
  function frameGeom(W, H, scene, p) {
    const thMax = Math.abs(p.rotation) * D2R;
    const c = Math.cos(thMax); const s = Math.sin(thMax);
    const bw = W * c + H * s; const bh = W * s + H * c;
    const cover = Math.max(bw / scene.w, bh / scene.h);
    const V = [p.vx * scene.w, p.vy * scene.h];
    const hw = bw / (2 * cover); const hh = bh / (2 * cover);
    const C = [clamp(V[0], hw, scene.w - hw), clamp(V[1], hh, scene.h - hh)];
    return { cover, V, C, reach: Math.hypot(W, H) / 2 / cover };
  }

  function starDepth(s, near) {
    // as mais brilhantes tendem a estar mais perto, mas com bastante acaso (senão todas andam iguais)
    const u = clamp(s.j * 0.65 + (1 - s.b) * 0.35, 0, 1);
    const fNear = 0.04 + 0.22 * near;   // passam rente à câmera
    const fMid = 0.18 + 0.2 * near;
    const v = s.j2 == null ? 0.5 : s.j2;
    if (u < fNear) return 0.8 + 1.7 * v;                          // 0,8–2,5: atravessam
    if (u < fNear + fMid) return 2.5 * Math.pow(2.2, v);          // 2,5–5,5: andam bem
    return 5.5 * Math.pow(Z_RANGE * 1.3 / 5.5, v);                // 5,5–13: deriva lenta ao fundo
  }

  // onde a estrela está (em pixels da imagem) e quão grande/visível, para um avanço D da câmera
  function starState(s, z0, D, V) {
    let z = z0 - D; let born = z0;
    if (z < Z_NEAR) { const n = Math.ceil((Z_NEAR - z) / Z_RANGE); z += n * Z_RANGE; born = z0 + n * Z_RANGE; }
    const k = born / z;
    let alpha = 1;
    if (born !== z0) alpha *= clamp((born - z) / 1.6, 0, 1); // renasceu lá no fundo: acende aos poucos
    alpha *= clamp((14 - k) / 7, 0, 1);                       // colada na câmera: some
    return { x: V[0] + (s.x - V[0]) * k, y: V[1] + (s.y - V[1]) * k, k, alpha, wrapped: born !== z0 };
  }

  function drawFrame(ctx, W, H, scene, p, t) {
    const e = ease(clamp(t, 0, 1), p.smooth);
    const G = frameGeom(W, H, scene, p);
    const D = e * p.speed * 6;
    const sRes = 11 / (11 - D);
    const sNeb = Math.min(1 + (p.zoom - 1) * e, sRes * 0.985);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.translate(W / 2, H / 2); ctx.rotate(p.rotation * e * D2R); ctx.scale(G.cover, G.cover); ctx.translate(-G.C[0], -G.C[1]);
    const V = G.V;

    ctx.save(); ctx.translate(V[0], V[1]); ctx.scale(sNeb, sNeb); ctx.translate(-V[0], -V[1]);
    if (p.showDepth && scene.depth) { ctx.drawImage(scene.depth.canvas, 0, 0, scene.w, scene.h); ctx.restore(); ctx.setTransform(1, 0, 0, 1, 0, 0); return; }
    // paralaxe: cresce com o voo (no começo a imagem é exatamente a sua foto)
    const amount = (p.depth || 0) * 0.22 * e;
    const nebImg = scene.warp && amount > 0.0005 ? scene.warp.render(p.vx, p.vy, amount) : scene.neb;
    ctx.drawImage(nebImg, 0, 0); ctx.restore();

    ctx.globalCompositeOperation = 'lighter';
    ctx.save(); ctx.translate(V[0], V[1]); ctx.scale(sRes, sRes); ctx.translate(-V[0], -V[1]);
    ctx.drawImage(scene.residual, 0, 0); ctx.restore();

    // rastro: posição de um instante antes
    const tPrev = clamp(t - 0.05 * p.trail, 0, 1);
    const DPrev = ease(tPrev, p.smooth) * p.speed * 6;
    const reach = G.reach;
    const atlas = scene.atlas;
    ctx.imageSmoothingQuality = 'low'; // estrelas: filtro bilinear simples (o 'high' custa caro ao reduzir o atlas 2×)
    for (let i = 0; i < scene.stars.length; i++) {
      const s = scene.stars[i];
      const z0 = starDepth(s, p.near);
      const st = starState(s, z0, D, V);
      if (st.alpha <= 0.01) continue;
      const size = s.size * Math.pow(st.k, 0.75);
      if (Math.hypot(st.x - G.C[0], st.y - G.C[1]) > reach + size) continue;
      const half = size / 2;
      let drawn = false;
      if (p.trail > 0.02 && st.k > 1.3) {
        const pr = starState(s, z0, DPrev, V);
        const dx = st.x - pr.x; const dy = st.y - pr.y; const dist = Math.hypot(dx, dy);
        if (!pr.wrapped === !st.wrapped && dist > size * 0.35) {
          const n = Math.min(14, Math.ceil(dist / (size * 0.3)));
          for (let j = 0; j <= n; j++) {
            const f = j / n;
            ctx.globalAlpha = st.alpha * (j === n ? 1 : Math.pow(f, 1.6) * 0.55);
            ctx.drawImage(atlas, s.ax, s.ay, s.asz, s.asz, pr.x + dx * f - half, pr.y + dy * f - half, size, size);
          }
          drawn = true;
        }
      }
      if (!drawn) {
        ctx.globalAlpha = st.alpha;
        ctx.drawImage(atlas, s.ax, s.ay, s.asz, s.asz, st.x - half, st.y - half, size, size);
        if (st.k > 1.6 && st.alpha > 0.2) { // chegando perto: um segundo passe (soma) deixa mais viva
          ctx.globalAlpha = st.alpha * clamp((st.k - 1.6) / 2.5, 0, 0.8);
          ctx.drawImage(atlas, s.ax, s.ay, s.asz, s.asz, st.x - half, st.y - half, size, size);
        }
      }
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Converte um toque na prévia (no início da animação) em ponto da imagem (0..1). */
  function pickVanishing(W, H, scene, p, x, y) {
    const G = frameGeom(W, H, scene, p);
    const ix = G.C[0] + (x - W / 2) / G.cover; const iy = G.C[1] + (y - H / 2) / G.cover;
    return { vx: clamp(ix / scene.w, 0.02, 0.98), vy: clamp(iy / scene.h, 0.02, 0.98) };
  }

  // ---------- exportação ----------

  let muxerLoading = null;
  function loadMuxer() {
    if (window.Mp4Muxer) return Promise.resolve();
    if (!muxerLoading) {
      muxerLoading = new Promise((res, rej) => {
        const sc = document.createElement('script'); sc.src = MUXER_URL;
        sc.onload = () => res(); sc.onerror = () => { muxerLoading = null; rej(new Error('Não consegui baixar o gerador de MP4 (precisa de internet na primeira vez).')); };
        document.head.appendChild(sc);
      });
    }
    return muxerLoading;
  }

  async function pickCodec(W, H, fps, bitrate) {
    if (!window.VideoEncoder) return null;
    for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.640032']) {
      try {
        const r = await VideoEncoder.isConfigSupported({ codec, width: W, height: H, bitrate: bitrate || 14e6, framerate: fps });
        if (r.supported) return codec;
      } catch (e) { /* tenta o próximo */ }
    }
    return null;
  }

  const nextTick = () => new Promise((r) => setTimeout(r, 0));

  /**
   * Gera o vídeo. opts: { fps, onProgress(0..1), isCancelled() }.
   * Retorna { blob, ext, mime }.
   */
  async function exportVideo(scene, p, opts) {
    const fmt = FORMATS[p.format] || FORMATS['9:16'];
    return encodeVideo(fmt.w, fmt.h, p.duration, (ctx, W, H, t) => drawFrame(ctx, W, H, scene, p, t), opts);
  }

  /** Vídeo genérico: draw(ctx, W, H, t 0..1) desenha cada quadro. → { blob, ext, mime } */
  async function encodeVideo(W, H, duration, draw, opts) {
    const fps = (opts && opts.fps) || 30;
    const frames = Math.max(2, Math.round(duration * fps));
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const onProgress = (opts && opts.onProgress) || (() => {});
    const cancelled = (opts && opts.isCancelled) || (() => false);

    const bitrate = (opts && opts.bitrate) || 14e6;
    const codec = await pickCodec(W, H, fps, bitrate);
    if (codec) {
      await loadMuxer();
      const muxer = new Mp4Muxer.Muxer({
        target: new Mp4Muxer.ArrayBufferTarget(),
        video: { codec: 'avc', width: W, height: H, frameRate: fps },
        fastStart: 'in-memory',
      });
      let failure = null;
      const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { failure = e; } });
      enc.configure({ codec, width: W, height: H, bitrate, framerate: fps });
      for (let i = 0; i < frames; i++) {
        if (failure) throw failure;
        if (cancelled()) { enc.close(); throw new Error('cancelado'); }
        draw(ctx, W, H, i / (frames - 1));
        const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        enc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
        vf.close();
        while (enc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
        if (i % 3 === 0) { onProgress(i / frames); await nextTick(); }
      }
      await enc.flush();
      if (failure) throw failure;
      enc.close();
      muxer.finalize();
      onProgress(1);
      return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), ext: 'mp4', mime: 'video/mp4' };
    }

    // plano B: grava em tempo real
    if (!window.MediaRecorder || !canvas.captureStream) throw new Error('Este navegador não consegue gerar vídeo. Tente o Chrome no computador.');
    const mime = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const stream = canvas.captureStream(fps);
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: bitrate } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const done = new Promise((r) => { rec.onstop = r; });
    draw(ctx, W, H, 0);
    rec.start(250);
    const start = performance.now(); const total = duration * 1000;
    await new Promise((resolve) => {
      function tick() {
        const el = performance.now() - start;
        if (cancelled()) { resolve(); return; }
        draw(ctx, W, H, Math.min(1, el / total));
        onProgress(Math.min(1, el / total));
        if (el >= total) { resolve(); return; }
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
    rec.stop(); await done;
    stream.getTracks().forEach((tr) => tr.stop());
    if (cancelled()) throw new Error('cancelado');
    const type = rec.mimeType || mime || 'video/webm';
    return { blob: new Blob(chunks, { type }), ext: /mp4/.test(type) ? 'mp4' : 'webm', mime: type };
  }

  // ---------- imagem de exemplo (pra testar sem ter as camadas à mão) ----------

  function demoLayers() {
    const w = 1800; const h = 1400;
    const neb = document.createElement('canvas'); neb.width = w; neb.height = h;
    const g = neb.getContext('2d');
    g.fillStyle = '#05060b'; g.fillRect(0, 0, w, h);
    let seed = 99; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    g.globalCompositeOperation = 'lighter';
    const blobs = [[0.5, 0.5, 520, '200,60,90', 0.5], [0.42, 0.44, 300, '230,120,90', 0.45], [0.6, 0.58, 380, '60,140,200', 0.35], [0.55, 0.42, 200, '255,190,140', 0.5], [0.35, 0.62, 260, '150,50,120', 0.35]];
    blobs.forEach(([x, y, r, c, a]) => {
      for (let k = 0; k < 60; k++) {
        const px = x * w + (rnd() - 0.5) * r * 1.4; const py = y * h + (rnd() - 0.5) * r * 1.1; const rr = r * (0.15 + rnd() * 0.45);
        const gr = g.createRadialGradient(px, py, 0, px, py, rr);
        gr.addColorStop(0, `rgba(${c},${a * 0.22})`); gr.addColorStop(1, `rgba(${c},0)`);
        g.fillStyle = gr; g.beginPath(); g.arc(px, py, rr, 0, 6.2832); g.fill();
      }
    });
    g.globalCompositeOperation = 'source-over';
    const stars = document.createElement('canvas'); stars.width = w; stars.height = h;
    const sg = stars.getContext('2d'); sg.fillStyle = '#000'; sg.fillRect(0, 0, w, h);
    sg.globalCompositeOperation = 'lighter';
    const tints = ['255,255,255', '200,215,255', '255,225,190', '255,200,170'];
    for (let i = 0; i < 1400; i++) {
      const x = rnd() * w; const y = rnd() * h; const m = Math.pow(rnd(), 3.2);
      const r = 0.6 + m * 3.2; const c = tints[(rnd() * tints.length) | 0];
      const gr = sg.createRadialGradient(x, y, 0, x, y, r * 2.4);
      gr.addColorStop(0, `rgba(${c},${0.55 + m * 0.45})`); gr.addColorStop(0.35, `rgba(${c},${0.25 + m * 0.4})`); gr.addColorStop(1, `rgba(${c},0)`);
      sg.fillStyle = gr; sg.beginPath(); sg.arc(x, y, r * 2.4, 0, 6.2832); sg.fill();
    }
    return { neb, stars };
  }

  return { computeDepth, FORMATS, DEFAULTS, PRESETS, fileToBitmap, readLayer, prepareLayers, buildScene, drawFrame, pickVanishing, exportVideo, encodeVideo, demoLayers };
})();

/**
 * FlyStudio - página "Estúdio de animação": carrega as duas camadas, mostra a prévia
 * ao vivo, deixa ajustar o voo e exporta o vídeo pro Instagram.
 */
window.FlyStudio = (function () {
  const E = window.FlyEngine;
  const STORE = 's30-fly-params';
  let params = Object.assign({}, E.DEFAULTS, (function () { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } })());
  let scene = null;
  let layers = { neb: null, stars: null, nebName: '', starsName: '' };

  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(params)); } catch (e) { /* sem storage */ } };
  params.showDepth = false; // visualização do mapa nunca começa ligada
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const SLIDERS = [
    { k: 'duration', label: 'Duração', min: 5, max: 20, step: 1, fmt: (v) => `${v} s`, to: (v) => v, from: (v) => v },
    { k: 'speed', label: 'Velocidade de travessia', min: 0, max: 100, step: 1, fmt: (v) => `${v}%`, to: (v) => v / 100, from: (v) => Math.round(v * 100) },
    { k: 'rotation', label: 'Rotação', min: -30, max: 30, step: 1, fmt: (v) => `${v > 0 ? '+' : ''}${v}°`, to: (v) => v, from: (v) => v },
    { k: 'depth', label: 'Profundidade da nebulosa (paralaxe)', min: 0, max: 100, step: 1, fmt: (v) => `${v}%`, to: (v) => v / 100, from: (v) => Math.round((v || 0) * 100) },
    { k: 'zoom', label: 'Aproximação da nebulosa', min: 100, max: 160, step: 1, fmt: (v) => `${v}%`, to: (v) => v / 100, from: (v) => Math.round(v * 100) },
    { k: 'near', label: 'Estrelas que passam rente à câmera', min: 0, max: 100, step: 1, fmt: (v) => `${v}%`, to: (v) => v / 100, from: (v) => Math.round(v * 100) },
    { k: 'trail', label: 'Rastro de movimento', min: 0, max: 100, step: 1, fmt: (v) => `${v}%`, to: (v) => v / 100, from: (v) => Math.round(v * 100) },
  ];

  function render(root) {
    root.innerHTML = `
      <div class="detail-view fs-view">
        <button class="detail-back" id="btn-back">← Voltar</button>
        <h1 class="detail-title__name">🎬 Estúdio de animação</h1>
        ${window.MoonStudio ? window.MoonStudio.tabsHtml('stars') : ''}
        <p class="fs-sub">Voo através das estrelas a partir da sua foto: a nebulosa sem estrelas + a camada só de estrelas (StarNet, Siril, GraXpert…). Ajuste e exporte em MP4 pro Instagram.</p>
        <div class="fs-grid">
          <div class="fs-stage">
            <div class="fs-preview" id="fs-preview">
              <canvas id="fs-canvas"></canvas>
              <div class="fs-empty" id="fs-empty">Carregue as duas camadas ao lado<br>— ou teste com a imagem de exemplo.</div>
              <div class="fs-busy" id="fs-busy" hidden>Procurando as estrelas…</div>
              <div class="fs-vp" id="fs-vp" hidden></div>
            </div>
            <div class="fs-transport">
              <button class="fs-tbtn" id="fs-play" aria-label="Pausar">❚❚</button>
              <button class="fs-tbtn" id="fs-restart" aria-label="Recomeçar">↺</button>
              <input type="range" id="fs-scrub" min="0" max="1000" value="0" aria-label="Posição na animação" />
              <span class="fs-time" id="fs-time">0,0 s</span>
            </div>
            <div class="fs-info" id="fs-info">Toque na prévia pra escolher o ponto de fuga (pra onde a câmera voa).</div>
          </div>

          <div class="fs-panel">
            <section class="fs-sec">
              <div class="fs-sec__title">1 · Camadas</div>
              <label class="fs-file" id="fs-file-neb">
                <input type="file" accept="image/*,.tif,.tiff,.fit,.fits,.fts" data-layer="neb" hidden />
                <span class="fs-file__icon">🌫️</span>
                <span class="fs-file__txt"><strong>Nebulosa sem estrelas</strong><small id="fs-name-neb">${esc(layers.nebName) || 'FITS (Siril), TIFF, PNG ou JPEG'}</small></span>
              </label>
              <label class="fs-file" id="fs-file-stars">
                <input type="file" accept="image/*,.tif,.tiff,.fit,.fits,.fts" data-layer="stars" hidden />
                <span class="fs-file__icon">✨</span>
                <span class="fs-file__txt"><strong>Só as estrelas</strong><small id="fs-name-stars">${esc(layers.starsName) || 'fundo preto, mesmo enquadramento'}</small></span>
              </label>
              <label class="fs-check" id="fs-stretch-row" hidden><input type="checkbox" id="fs-stretch" /> Esticar FITS (pra arquivos ainda lineares)</label>
              <button class="fs-link" id="fs-demo">Testar com imagem de exemplo</button>
              <div class="fs-status" id="fs-status"></div>
            </section>

            <section class="fs-sec">
              <div class="fs-sec__title">2 · Estrelas</div>
              <label class="fs-slider">
                <span class="fs-slider__head"><span>Quantidade de estrelas</span><output id="fs-out-starCount">${params.starCount.toLocaleString('pt-BR')}</output></span>
                <input type="range" min="100" max="8000" step="100" value="${params.starCount}" id="fs-starCount" />
              </label>
              <label class="fs-slider">
                <span class="fs-slider__head"><span>Nitidez e brilho das estrelas</span><output id="fs-out-starPop">${Math.round(params.starPop * 100)}%</output></span>
                <input type="range" min="0" max="100" step="1" value="${Math.round(params.starPop * 100)}" id="fs-starPop" />
              </label>
              <label class="fs-slider" id="fs-boost-row" hidden>
                <span class="fs-slider__head"><span>Realce das estrelas fracas</span><output id="fs-out-starBoost">${params.starBoost}%</output></span>
                <input type="range" min="0" max="100" step="1" value="${params.starBoost}" id="fs-starBoost" />
              </label>
              <div class="fs-hint" id="fs-stars-hint"></div>
              <label class="fs-check"><input type="checkbox" id="fs-showDepth" /> Ver mapa de profundidade da nebulosa <small>(claro = perto, escuro = longe)</small></label>
            </section>

            <section class="fs-sec">
              <div class="fs-sec__title">3 · Formato</div>
              <div class="fs-chips" id="fs-formats">
                ${Object.entries(E.FORMATS).map(([k, f]) => `<button class="mn-layer ${params.format === k ? 'mn-layer--on' : ''}" data-format="${k}">${f.label}</button>`).join('')}
              </div>
            </section>

            <section class="fs-sec">
              <div class="fs-sec__title">4 · Movimento</div>
              <div class="fs-chips" id="fs-presets">
                ${Object.entries(E.PRESETS).map(([k, pr]) => `<button class="mn-layer" data-preset="${k}">${pr.label}</button>`).join('')}
              </div>
              ${SLIDERS.map((s) => `
                <label class="fs-slider">
                  <span class="fs-slider__head"><span>${s.label}</span><output id="fs-out-${s.k}">${s.fmt(s.from(params[s.k]))}</output></span>
                  <input type="range" min="${s.min}" max="${s.max}" step="${s.step}" value="${s.from(params[s.k])}" data-k="${s.k}" />
                </label>`).join('')}
              <label class="fs-check"><input type="checkbox" id="fs-smooth" ${params.smooth ? 'checked' : ''}/> Começo e fim suaves</label>
              <button class="fs-link" id="fs-center">Ponto de fuga no centro</button>
            </section>

            <section class="fs-sec">
              <div class="fs-sec__title">5 · Vídeo</div>
              <button class="btn-primary" id="fs-export" disabled>🎬 Gerar vídeo</button>
              <div class="fs-progress" id="fs-progress" hidden><div class="fs-progress__bar" id="fs-bar"></div><span id="fs-ptxt"></span><button class="fs-link" id="fs-cancel">Cancelar</button></div>
              <div class="fs-result" id="fs-result" hidden></div>
            </section>
          </div>
        </div>
      </div>`;

    const $ = (s) => root.querySelector(s);
    const canvas = $('#fs-canvas'); const ctx = canvas.getContext('2d');
    const preview = $('#fs-preview');
    let playing = true; let t = 0; let last = performance.now(); let raf = 0;
    let exporting = false; let cancelExport = false; let resultUrl = null;

    $('#btn-back').addEventListener('click', () => { history.length > 1 ? history.back() : (location.hash = '#/'); });

    // encaixa a prévia no espaço disponível mantendo a proporção do formato
    function setAspect() {
      const f = E.FORMATS[params.format];
      const stage = root.querySelector('.fs-stage');
      const availW = stage.clientWidth || 360;
      const top = preview.getBoundingClientRect().top + window.scrollY;
      const availH = Math.max(320, window.innerWidth < 900 ? window.innerHeight * 0.72 : window.innerHeight - Math.min(top, 220) - 90);
      const k = Math.min(availW / f.w, availH / f.h);
      preview.style.width = Math.floor(f.w * k) + 'px'; preview.style.height = Math.floor(f.h * k) + 'px';
    }
    window.addEventListener('resize', function onResize() { if (!canvas.isConnected) { window.removeEventListener('resize', onResize); return; } setAspect(); showVp(); });
    function sizeCanvas() {
      const r = preview.getBoundingClientRect();
      const k = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(2, Math.round(r.width * k)); const h = Math.max(2, Math.round(r.height * k));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    }
    function showVp() {
      const vp = $('#fs-vp');
      if (!scene) { vp.hidden = true; return; }
      // posição do ponto de fuga no quadro inicial
      const f = E.FORMATS[params.format]; const W = canvas.width; const H = canvas.height;
      const thMax = Math.abs(params.rotation) * Math.PI / 180;
      const bw = W * Math.cos(thMax) + H * Math.sin(thMax); const bh = W * Math.sin(thMax) + H * Math.cos(thMax);
      const cover = Math.max(bw / scene.w, bh / scene.h);
      const hw = bw / (2 * cover); const hh = bh / (2 * cover);
      const V = [params.vx * scene.w, params.vy * scene.h];
      const C = [Math.max(hw, Math.min(scene.w - hw, V[0])), Math.max(hh, Math.min(scene.h - hh, V[1]))];
      const x = (W / 2 + (V[0] - C[0]) * cover) / W * 100; const y = (H / 2 + (V[1] - C[1]) * cover) / H * 100;
      vp.style.left = x + '%'; vp.style.top = y + '%'; vp.hidden = !(x >= 0 && x <= 100 && y >= 0 && y <= 100);
      void f;
    }

    function frame(now) {
      if (!canvas.isConnected) return; // saiu da página
      const dt = (now - last) / 1000; last = now;
      if (scene && playing && !exporting) {
        t += dt / params.duration;
        if (t > 1.12) t = 0; // segura um instante no fim e recomeça
      }
      sizeCanvas();
      if (scene) {
        E.drawFrame(ctx, canvas.width, canvas.height, scene, params, Math.min(1, t));
        $('#fs-scrub').value = String(Math.round(Math.min(1, t) * 1000));
        $('#fs-time').textContent = `${(Math.min(1, t) * params.duration).toFixed(1).replace('.', ',')} s`;
      } else {
        ctx.fillStyle = '#05070d'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      raf = requestAnimationFrame(frame);
    }

    function setStatus(html, cls) { const s = $('#fs-status'); s.innerHTML = html || ''; s.className = 'fs-status' + (cls ? ' fs-status--' + cls : ''); }

    async function rebuild() {
      if (!layers.neb || !layers.stars) {
        setStatus(layers.neb || layers.stars ? 'Falta a outra camada.' : '');
        return;
      }
      $('#fs-busy').hidden = false; $('#fs-empty').hidden = true;
      await new Promise((r) => setTimeout(r, 30)); // deixa o aviso aparecer
      try {
        const prep = E.prepareLayers(layers.neb, layers.stars, layers.stretch, params.starBoost);
        $('#fs-stretch-row').hidden = !prep.fits; $('#fs-stretch').checked = !!prep.stretched;
        $('#fs-boost-row').hidden = !prep.starsLinear;
        scene = E.buildScene(prep.neb, prep.stars, params.starCount, params.starPop);
        $('#fs-stars-hint').textContent = scene.found > scene.stars.length
          ? `Usando as ${scene.stars.length.toLocaleString('pt-BR')} mais brilhantes de ${scene.found.toLocaleString('pt-BR')} encontradas.`
          : `Todas as ${scene.found.toLocaleString('pt-BR')} estrelas encontradas estão no vídeo${prep.starsLinear ? ' — suba o realce pra revelar mais' : ''}.`;
        t = 0; playing = true; $('#fs-play').textContent = '❚❚';
        setStatus(`✓ ${scene.stars.length.toLocaleString('pt-BR')} estrelas no voo, separadas em profundidade.${prep.note ? '<br>' + prep.note : ''}${scene.aspectWarning ? '<br>⚠ As duas imagens têm proporções diferentes — confira se são do mesmo enquadramento.' : ''}`, scene.aspectWarning ? 'warn' : 'ok');
        $('#fs-export').disabled = false;
        showVp();
      } catch (err) {
        scene = null; setStatus('Não consegui preparar as camadas: ' + esc(err.message || err), 'err');
      } finally { $('#fs-busy').hidden = true; }
    }

    root.querySelectorAll('input[type=file][data-layer]').forEach((inp) => inp.addEventListener('change', async () => {
      const file = inp.files && inp.files[0]; if (!file) return;
      const which = inp.dataset.layer;
      setStatus('Lendo ' + esc(file.name) + '…');
      try {
        const bmp = await E.readLayer(file);
        layers[which] = bmp; layers[which + 'Name'] = file.name; layers.stretch = null; // detecta de novo
        $('#fs-name-' + which).textContent = file.name;
        $('#fs-file-' + which).classList.add('fs-file--ok');
        await rebuild();
      } catch (err) { setStatus('Não consegui abrir ' + esc(file.name) + ': ' + esc(err.message || err), 'err'); }
      inp.value = '';
    }));

    $('#fs-stretch').addEventListener('change', (e) => { layers.stretch = e.target.checked; rebuild(); });
    $('#fs-showDepth').addEventListener('change', (e) => { params.showDepth = e.target.checked; }); // só visualização, não salva
    [['starCount', (v) => v.toLocaleString('pt-BR'), (v) => v], ['starBoost', (v) => v + '%', (v) => v], ['starPop', (v) => v + '%', (v) => v / 100]].forEach(([k, fmt, to]) => {
      const inp = $('#fs-' + k);
      inp.addEventListener('input', () => { $('#fs-out-' + k).textContent = fmt(Number(inp.value)); });
      inp.addEventListener('change', () => { params[k] = to(Number(inp.value)); save(); rebuild(); }); // refaz ao soltar
    });

    $('#fs-demo').addEventListener('click', async () => {
      const d = E.demoLayers();
      layers = { neb: d.neb, stars: d.stars, nebName: 'exemplo (nebulosa)', starsName: 'exemplo (estrelas)' };
      $('#fs-name-neb').textContent = layers.nebName; $('#fs-name-stars').textContent = layers.starsName;
      $('#fs-file-neb').classList.add('fs-file--ok'); $('#fs-file-stars').classList.add('fs-file--ok');
      await rebuild();
    });

    root.querySelectorAll('[data-format]').forEach((b) => b.addEventListener('click', () => {
      params.format = b.dataset.format; save();
      root.querySelectorAll('[data-format]').forEach((x) => x.classList.toggle('mn-layer--on', x === b));
      setAspect(); requestAnimationFrame(showVp);
    }));

    function syncSliders() {
      SLIDERS.forEach((s) => {
        const inp = root.querySelector(`input[data-k="${s.k}"]`); inp.value = s.from(params[s.k]);
        $('#fs-out-' + s.k).textContent = s.fmt(s.from(params[s.k]));
      });
      $('#fs-smooth').checked = !!params.smooth;
    }
    root.querySelectorAll('input[data-k]').forEach((inp) => inp.addEventListener('input', () => {
      const s = SLIDERS.find((x) => x.k === inp.dataset.k);
      params[s.k] = s.to(Number(inp.value)); save();
      $('#fs-out-' + s.k).textContent = s.fmt(Number(inp.value));
      if (s.k === 'rotation') showVp();
    }));
    $('#fs-smooth').addEventListener('change', (e) => { params.smooth = e.target.checked; save(); });
    root.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
      const pr = E.PRESETS[b.dataset.preset];
      Object.keys(pr).forEach((k) => { if (k !== 'label') params[k] = pr[k]; });
      save(); syncSliders(); t = 0; playing = true; $('#fs-play').textContent = '❚❚'; showVp();
      root.querySelectorAll('[data-preset]').forEach((x) => x.classList.toggle('mn-layer--on', x === b));
    }));
    $('#fs-center').addEventListener('click', () => { params.vx = 0.5; params.vy = 0.5; save(); t = 0; showVp(); });

    preview.addEventListener('click', (e) => {
      if (!scene) return;
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left) * (canvas.width / r.width); const y = (e.clientY - r.top) * (canvas.height / r.height);
      Object.assign(params, E.pickVanishing(canvas.width, canvas.height, scene, params, x, y)); save();
      t = 0; playing = true; $('#fs-play').textContent = '❚❚'; showVp();
    });

    $('#fs-play').addEventListener('click', () => { playing = !playing; $('#fs-play').textContent = playing ? '❚❚' : '▶'; if (playing && t >= 1) t = 0; });
    $('#fs-restart').addEventListener('click', () => { t = 0; playing = true; $('#fs-play').textContent = '❚❚'; });
    $('#fs-scrub').addEventListener('input', (e) => { t = Number(e.target.value) / 1000; playing = false; $('#fs-play').textContent = '▶'; });

    $('#fs-cancel').addEventListener('click', () => { cancelExport = true; });
    $('#fs-export').addEventListener('click', async () => {
      if (!scene || exporting) return;
      exporting = true; cancelExport = false;
      const btn = $('#fs-export'); btn.disabled = true;
      $('#fs-result').hidden = true; $('#fs-progress').hidden = false;
      const bar = $('#fs-bar'); const ptxt = $('#fs-ptxt');
      const t0 = performance.now();
      try {
        const out = await E.exportVideo(scene, Object.assign({}, params, { showDepth: false }), {
          fps: 30,
          isCancelled: () => cancelExport,
          onProgress: (f) => { bar.style.width = (f * 100).toFixed(1) + '%'; ptxt.textContent = `Gerando… ${Math.round(f * 100)}%`; },
        });
        if (resultUrl) URL.revokeObjectURL(resultUrl);
        resultUrl = URL.createObjectURL(out.blob);
        const fmt = E.FORMATS[params.format];
        const name = `voo-${(layers.nebName || 'nebulosa').replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').slice(0, 40)}-${params.format.replace(':', 'x')}.${out.ext}`;
        const file = new File([out.blob], name, { type: out.mime });
        const canShare = navigator.canShare && navigator.canShare({ files: [file] });
        const res = $('#fs-result');
        res.innerHTML = `
          <video src="${resultUrl}" controls loop muted playsinline></video>
          <div class="fs-result__meta">${fmt.w}×${fmt.h} · ${params.duration}s · ${(out.blob.size / 1048576).toFixed(1).replace('.', ',')} MB · ${out.ext.toUpperCase()} · pronto em ${((performance.now() - t0) / 1000).toFixed(0)}s</div>
          ${out.ext !== 'mp4' ? '<div class="fs-status fs-status--warn">Este navegador só gerou WebM. O Instagram prefere MP4: no Chrome do computador sai em MP4.</div>' : ''}
          <div class="fs-result__actions">
            ${canShare ? '<button class="btn-primary" id="fs-share">Compartilhar…</button>' : ''}
            <a class="btn-secondary fs-dl" href="${resultUrl}" download="${esc(name)}">⬇ Baixar vídeo</a>
          </div>`;
        res.hidden = false;
        const sh = res.querySelector('#fs-share');
        if (sh) sh.addEventListener('click', () => navigator.share({ files: [file] }).catch(() => {}));
      } catch (err) {
        if (String(err && err.message) !== 'cancelado') {
          const res = $('#fs-result'); res.hidden = false;
          res.innerHTML = `<div class="fs-status fs-status--err">Não consegui gerar o vídeo: ${esc(err.message || err)}</div>`;
        }
      } finally {
        exporting = false; btn.disabled = false; $('#fs-progress').hidden = true;
      }
    });

    setAspect();
    if (layers.neb && layers.stars && !scene) rebuild();
    else if (scene) { $('#fs-empty').hidden = true; $('#fs-export').disabled = false; setStatus(`✓ ${scene.stars.length.toLocaleString('pt-BR')} estrelas prontas.`, 'ok'); requestAnimationFrame(showVp); }
    if (layers.neb) $('#fs-file-neb').classList.add('fs-file--ok');
    if (layers.stars) $('#fs-file-stars').classList.add('fs-file--ok');
    raf = requestAnimationFrame(frame);
    void raf;
  }

  return { render };
})();
