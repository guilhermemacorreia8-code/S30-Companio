/**
 * MoonSolver - reconhece a Lua numa foto, sem o usuário apontar nada:
 *  1. acha o disco (borda iluminada → círculo por RANSAC);
 *  2. calcula a face esperada naquele instante (libração + iluminação do Sol);
 *  3. gira (e espelha, se preciso) um modelo de albedo dos mares até casar com a foto.
 * Depois desenha mares, crateras, pousos, grade e terminador por cima.
 *
 * Solução: { version, cx, cy, r, theta, mirror, imgW, imgH, score, confident, auto, solvedAt }
 */
window.MoonSolver = (function () {
  const D = Math.PI / 180;
  const MOON_R_KM = 1737.4;

  // mares e manchas escuras pro modelo de albedo: [nome pt, lat, lon, diâmetro km, albedo relativo, rotular?]
  const DARK = [
    ['Mar da Chuva', 32.8, -15.6, 1146, 0.6, 1], ['Mar da Serenidade', 28.0, 17.5, 707, 0.62, 1],
    ['Mar da Tranquilidade', 8.5, 31.4, 873, 0.52, 1], ['Mar das Crises', 17.0, 59.1, 556, 0.56, 1],
    ['Mar da Fecundidade', -7.8, 51.3, 909, 0.6, 1], ['Mar do Néctar', -15.2, 35.5, 333, 0.62, 1],
    ['Oceano das Tempestades', 18.4, -57.4, 1500, 0.62, 1], ['Mar das Nuvens', -21.3, -16.6, 715, 0.68, 1],
    ['Mar dos Humores', -24.4, -38.6, 389, 0.6, 1], ['Mar do Frio', 56.0, 1.4, 500, 0.72, 1],
    ['Mar dos Vapores', 13.3, 3.6, 245, 0.66, 1], ['Mar das Ilhas', 7.5, -30.9, 513, 0.7, 1],
    ['Mar Conhecido', -10.0, -23.1, 376, 0.68, 1], ['Mar de Smyth', -1.7, 87.0, 373, 0.62, 1],
    ['Mar Marginal', 13.3, 86.1, 420, 0.66, 1], ['Mar Austral', -38.9, 93.0, 603, 0.7, 0],
    ['Mar das Ondas', 6.8, 68.4, 243, 0.66, 0], ['Mar Espumante', 1.1, 65.1, 139, 0.64, 0],
    ['Baía Central', 2.4, 1.7, 335, 0.76, 1], ['Baía das Marés', 10.9, -8.8, 290, 0.7, 1],
    ['Lago dos Sonhos', 38.0, 29.2, 384, 0.72, 1], ['Pântano da Podridão', 26.5, 0.4, 161, 0.72, 0],
    ['Baía do Orvalho', 54.0, -56.6, 202, 0.72, 0],
    // partes do Oceano das Tempestades e do Mar do Frio (formas irregulares)
    ['', 5, -52, 800, 0.62, 0], ['', -5, -42, 600, 0.64, 0], ['', 33, -48, 650, 0.62, 0], ['', 42, -62, 450, 0.64, 0],
    ['', 57, -30, 320, 0.72, 0], ['', 57, 25, 300, 0.72, 0], ['', 55, -50, 260, 0.72, 0],
    // crateras de fundo escuro
    ['', -5.2, -68.6, 172, 0.5, 0], ['', 51.6, -9.4, 101, 0.55, 0],
  ].map(([name, lat, lon, km, alb, label]) => ({ name, lat, lon, rad: (km / 2) / MOON_R_KM, alb, label }));

  // composição aproximada dos basaltos (titânio), idade em bilhões de anos e amostras trazidas
  const COMP = {
    'Mar da Tranquilidade': ['alto', 'alto', '3,6 a 3,9', 'Apollo 11'],
    'Mar da Serenidade': ['baixo', 'baixo a médio', '3,4 a 3,8', 'Apollo 17 (na borda)'],
    'Mar da Chuva': ['medio', 'médio, alto nos fluxos do oeste', '2,5 a 3,5', 'Apollo 15 (na borda)'],
    'Mar das Crises': ['baixo', 'baixo', '~3,4', 'Luna 24'],
    'Mar da Fecundidade': ['baixo', 'baixo a médio', '~3,4', 'Luna 16'],
    'Mar do Néctar': ['baixo', 'baixo', '~3,8', '—'],
    'Oceano das Tempestades': ['alto', 'alto no oeste', '1,2 a 3,5 (os mais jovens da Lua)', "Apollo 12, Chang'e 5"],
    'Mar das Nuvens': ['baixo', 'baixo', '~3,5', '—'],
    'Mar dos Humores': ['baixo', 'baixo a médio', '~3,5', '—'],
    'Mar do Frio': ['baixo', 'baixo', '~3,6', '—'],
    'Mar dos Vapores': ['medio', 'médio', '~3,5', '—'],
    'Mar das Ilhas': ['medio', 'médio', '~3,3', '—'],
    'Mar Conhecido': ['baixo', 'baixo', '~3,4', 'Apollo 14 (perto)'],
  };
  const COMP_COLOR = { alto: '#3f86ff', medio: '#a27cff', baixo: '#ff9a3d' };

  // ---------- geometria ----------

  function vec(lat, lon) {
    return [Math.cos(lat * D) * Math.cos(lon * D), Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D)];
  }

  /** Projeção ortográfica (lunar norte = cima, leste lunar = direita). → {x, y (cima +), z (visível > 0)} */
  function ortho(lat, lon, lat0, lon0) {
    const p = lat * D; const l = (lon - lon0) * D; const p0 = lat0 * D;
    return {
      x: Math.cos(p) * Math.sin(l),
      y: Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l),
      z: Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l),
    };
  }

  function inverseOrtho(x, y, lat0, lon0) {
    const rho = Math.hypot(x, y);
    if (rho > 1) return null;
    if (rho < 1e-9) return { lat: lat0, lon: lon0 };
    const c = Math.asin(rho); const p0 = lat0 * D;
    const lat = Math.asin(Math.cos(c) * Math.sin(p0) + (y * Math.sin(c) * Math.cos(p0)) / rho);
    const lon = lon0 * D + Math.atan2(x * Math.sin(c), rho * Math.cos(c) * Math.cos(p0) - y * Math.sin(c) * Math.sin(p0));
    return { lat: lat / D, lon: lon / D };
  }

  /** Pixel da imagem de um ponto (lat, lon). */
  function toPixel(sol, geo, lat, lon) {
    const o = ortho(lat, lon, geo.lat0, geo.lon0);
    let X = o.x; const Y = -o.y;
    if (sol.mirror) X = -X;
    const c = Math.cos(sol.theta * D); const s = Math.sin(sol.theta * D);
    return { px: sol.cx + sol.r * (X * c - Y * s), py: sol.cy + sol.r * (X * s + Y * c), z: o.z };
  }

  /** Geometria do instante: ponto sub-terrestre (libração) e ponto subsolar. */
  function geometry(st) {
    return { lat0: st.libLat, lon0: st.libLon, sunLat: 0, sunLon: 90 - st.colong };
  }

  function albedo(lat, lon) {
    const v = vec(lat, lon);
    let a = 1;
    for (const m of DARK) {
      const w = vec(m.lat, m.lon);
      const d = Math.acos(Math.max(-1, Math.min(1, v[0] * w[0] + v[1] * w[1] + v[2] * w[2])));
      if (d < m.rad) {
        const edge = Math.min(1, (m.rad - d) / (m.rad * 0.2));
        a = Math.min(a, 1 - (1 - m.alb) * edge);
      }
    }
    return a;
  }

  // ---------- 1. disco ----------

  function otsu(hist, total) {
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0; let wB = 0; let best = 0; let thr = 40;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB; const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) ** 2;
      if (between > best) { best = between; thr = t; }
    }
    return thr;
  }

  function fitCircle3(a, b, c) {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-6) return null;
    const a2 = a[0] ** 2 + a[1] ** 2; const b2 = b[0] ** 2 + b[1] ** 2; const c2 = c[0] ** 2 + c[1] ** 2;
    const x = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
    const y = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
    return { x, y, r: Math.hypot(a[0] - x, a[1] - y) };
  }

  function fitCircleLS(pts) {
    // Kasa: x²+y² + Dx + Ey + F = 0
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0; const n = pts.length;
    for (const [x, y] of pts) { const z = x * x + y * y; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z; }
    const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]]; const v = [-sxz, -syz, -sz];
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const d0 = det(M); if (Math.abs(d0) < 1e-9) return null;
    const col = (i) => M.map((r, k) => r.map((x, j) => (j === i ? v[k] : x)));
    const Dd = det(col(0)) / d0; const E = det(col(1)) / d0; const F = det(col(2)) / d0;
    const x = -Dd / 2; const y = -E / 2;
    return { x, y, r: Math.sqrt(Math.max(0, x * x + y * y - F)) };
  }

  function detectDisk(lum, w, h, expFill) {
    const hist = new Array(256).fill(0);
    for (let i = 0; i < lum.length; i++) hist[lum[i]]++;
    const thr = Math.max(18, otsu(hist, lum.length) * 0.8);
    const mask = new Uint8Array(w * h);
    let nMask = 0;
    for (let i = 0; i < lum.length; i++) if (lum[i] > thr) { mask[i] = 1; nMask++; }
    if (nMask < 50) return null;
    const edge = []; const inside = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (!mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) edge.push([x, y]);
      else if ((x + y * 7) % 11 === 0) inside.push([x, y]);
    }
    if (edge.length < 20) return null;
    // a borda da Lua é nítida (claro → céu escuro em 1-2 px); a linha dia/noite é um degradê.
    // Fica só com os pontos de contorno mais nítidos.
    const at = (x, y) => lum[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
    edge.forEach((p) => {
      const [x, y] = p;
      p[2] = Math.max(Math.abs(at(x + 2, y) - at(x - 2, y)), Math.abs(at(x, y + 2) - at(x, y - 2)),
        Math.abs(at(x + 2, y + 2) - at(x - 2, y - 2)), Math.abs(at(x + 2, y - 2) - at(x - 2, y + 2)));
    });
    const gs = edge.map((p) => p[2]).sort((a, b) => a - b);
    const gCut = gs[Math.floor(gs.length * 0.45)];
    const sharp = edge.filter((p) => p[2] >= gCut);
    if (sharp.length >= 20) { edge.length = 0; sharp.forEach((p) => edge.push(p)); }
    let seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const E = edge.length > 3000 ? edge.filter((_, k) => k % Math.ceil(edge.length / 3000) === 0) : edge;
    const I = inside.length > 1500 ? inside.filter((_, k) => k % Math.ceil(inside.length / 1500) === 0) : inside;
    const minR = Math.min(w, h) * 0.03; const maxR = Math.max(w, h) * 0.7;
    let best = null;
    for (let it = 0; it < 900; it++) {
      const a = E[(rnd() * E.length) | 0]; const b = E[(rnd() * E.length) | 0]; const c = E[(rnd() * E.length) | 0];
      const cir = fitCircle3(a, b, c);
      if (!cir || cir.r < minR || cir.r > maxR) continue;
      const tol = Math.max(1.5, cir.r * 0.012);
      let inl = 0;
      for (const p of E) if (Math.abs(Math.hypot(p[0] - cir.x, p[1] - cir.y) - cir.r) < tol) inl++;
      let out = 0;
      for (const p of I) if (Math.hypot(p[0] - cir.x, p[1] - cir.y) > cir.r * 1.03) out++;
      // borda coerente com um círculo, cobrindo um bom arco, e a parte clara toda dentro
      // parte clara dentro do círculo deve bater com a fase (área iluminada esperada)
      const fill = (nMask * (1 - out / Math.max(1, I.length))) / (Math.PI * cir.r * cir.r);
      const fillPen = fill < expFill * 0.45 ? (expFill * 0.45 - fill) * 60 : fill > 1.2 ? (fill - 1.2) * 30 : 0;
      const score = inl / Math.sqrt(cir.r) - (out / Math.max(1, I.length)) * 40 - fillPen;
      if (!best || score > best.score) best = { ...cir, score, inl };
    }
    if (!best) return null;
    let cir = best;
    for (let k = 0; k < 2; k++) {
      const tol = Math.max(1.5, cir.r * 0.015);
      const inl = E.filter((p) => Math.abs(Math.hypot(p[0] - cir.x, p[1] - cir.y) - cir.r) < tol);
      if (inl.length < 12) break;
      const f = fitCircleLS(inl);
      if (!f || !(f.r > minR)) break;
      cir = { ...f, inl: inl.length };
    }
    // fração do contorno coberta (arco da borda)
    const angles = new Set();
    E.forEach((p) => { if (Math.abs(Math.hypot(p[0] - cir.x, p[1] - cir.y) - cir.r) < Math.max(1.5, cir.r * 0.015)) angles.add(Math.round((Math.atan2(p[1] - cir.y, p[0] - cir.x) / D + 180) / 5)); });
    return { cx: cir.x, cy: cir.y, r: cir.r, arc: angles.size / 72 };
  }

  // ---------- 2-3. face esperada + rotação ----------

  function predictedGrid(geo, fullyLit, N) {
    const g = new Float32Array(N * N).fill(NaN);
    const sun = vec(geo.sunLat, geo.sunLon);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const X = ((i + 0.5) / N) * 2 - 1; const Y = ((j + 0.5) / N) * 2 - 1;
      const ll = inverseOrtho(X, -Y, geo.lat0, geo.lon0);
      if (!ll) continue;
      const v = vec(ll.lat, ll.lon);
      const mu = v[0] * sun[0] + v[1] * sun[1] + v[2] * sun[2];
      const lit = fullyLit ? 1 : Math.max(0, Math.min(1, mu * 8 + 0.15));
      g[j * N + i] = albedo(ll.lat, ll.lon) * lit;
    }
    return g;
  }

  function correlate(samples, grid, N, theta, mirror) {
    const c = Math.cos(theta * D); const s = Math.sin(theta * D);
    let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (const [u, v, o] of samples) {
      let X = u * c + v * s; const Y = -u * s + v * c;
      if (mirror) X = -X;
      const i = Math.floor(((X + 1) / 2) * N); const j = Math.floor(((Y + 1) / 2) * N);
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      const p = grid[j * N + i];
      if (p !== p) continue;
      n++; sa += o; sb += p; saa += o * o; sbb += p * p; sab += o * p;
    }
    if (n < 30) return -1;
    const cov = sab - (sa * sb) / n; const va = saa - (sa * sa) / n; const vb = sbb - (sb * sb) / n;
    return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : -1;
  }

  function detrend(samples) {
    // mínimos quadrados: o ≈ a + b·u + c·v + d·u² + e·v² + f·uv
    const n = 6; const A = Array.from({ length: n }, () => new Array(n).fill(0)); const y = new Array(n).fill(0);
    const basis = (u, v) => [1, u, v, u * u, v * v, u * v];
    samples.forEach(([u, v, o]) => { const b = basis(u, v); for (let i = 0; i < n; i++) { y[i] += b[i] * o; for (let j = 0; j < n; j++) A[i][j] += b[i] * b[j]; } });
    for (let i = 0; i < n; i++) { // Gauss
      let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
      [A[i], A[p]] = [A[p], A[i]]; [y[i], y[p]] = [y[p], y[i]];
      if (Math.abs(A[i][i]) < 1e-9) return;
      for (let k = i + 1; k < n; k++) { const f = A[k][i] / A[i][i]; for (let j = i; j < n; j++) A[k][j] -= f * A[i][j]; y[k] -= f * y[i]; }
    }
    const c = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * c[j]; c[i] = s / A[i][i]; }
    samples.forEach((sm) => { const b = basis(sm[0], sm[1]); let fit = 0; for (let i = 0; i < n; i++) fit += c[i] * b[i]; sm[2] = sm[2] - fit; });
  }

  async function loadImage(blob) {
    if (window.createImageBitmap) return createImageBitmap(blob);
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(blob); });
  }

  /** Reconhece a Lua. st = Lunar.state(instante); eclipse = Lunar.eclipseAt(...) */
  async function solve(blob, st, eclipse, onStatus, opts) {
    opts = opts || {};
    const status = onStatus || (() => {});
    status('Lendo a foto…');
    const img = await loadImage(blob);
    const W = img.width; const H = img.height;
    const scale = Math.min(1, 900 / Math.max(W, H));
    const w = Math.round(W * scale); const h = Math.round(H * scale);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx2 = cv.getContext('2d', { willReadFrequently: true });
    cx2.drawImage(img, 0, 0, w, h);
    const data = cx2.getImageData(0, 0, w, h).data;
    const lum = new Uint8Array(w * h);
    for (let i = 0, k = 0; i < data.length; i += 4, k++) lum[k] = Math.max(data[i], data[i + 1], data[i + 2]);

    status('Procurando o disco da Lua…');
    await new Promise((r) => setTimeout(r, 0));
    const eclDim = !!(eclipse && eclipse.stage !== 'penumbral');
    const disk = detectDisk(lum, w, h, eclDim ? 0.3 : Math.max(0.05, st.illum / 100));
    if (!disk) return { ok: false, reason: 'sem-disco' };

    status('Comparando com o mapa da Lua…');
    await new Promise((r) => setTimeout(r, 0));
    const geo = geometry(st);
    const fullyLit = eclDim || st.illum > 96;
    const N = 128;
    const grid = predictedGrid(geo, fullyLit, N);
    // amostras dentro do disco, com o brilho observado
    const samples = [];
    const step = Math.max(1, disk.r / 34);
    for (let y = disk.cy - disk.r; y <= disk.cy + disk.r; y += step) {
      for (let x = disk.cx - disk.r; x <= disk.cx + disk.r; x += step) {
        const u = (x - disk.cx) / disk.r; const v = (y - disk.cy) / disk.r;
        if (u * u + v * v > 0.9) continue;
        const xi = Math.round(x); const yi = Math.round(y);
        if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
        samples.push([u, v, lum[yi * w + xi]]);
      }
    }
    // Lua toda iluminada (cheia/eclipse): tira o degradê suave (sombra da Terra, vinheta)
    // e fica só o desenho dos mares
    if (fullyLit) detrend(samples);
    const scores = [];
    for (const mirror of (opts.mirror == null ? [false, true] : [!!opts.mirror])) {
      for (let t = 0; t < 360; t += 3) scores.push({ t, mirror, c: correlate(samples, grid, N, t, mirror) });
    }
    scores.sort((a, b) => b.c - a.c);
    let best = scores[0];
    // refina
    for (let dt = -3; dt <= 3; dt += 0.5) {
      const t = (best.t + dt + 360) % 360;
      const c = correlate(samples, grid, N, t, best.mirror);
      if (c > best.c) best = { t, mirror: best.mirror, c };
    }
    // espelhar só se for claramente melhor (câmeras e o S30 não espelham)
    if (best.mirror && opts.mirror == null) {
      const nm = scores.find((s) => !s.mirror);
      if (nm && best.c - nm.c < 0.08) {
        best = nm;
        for (let dt = -3; dt <= 3; dt += 0.5) {
          const t = (nm.t + dt + 360) % 360;
          const c = correlate(samples, grid, N, t, false);
          if (c > best.c) best = { t, mirror: false, c };
        }
      }
    }
    const angDist = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    const second = scores.find((s) => s.mirror === best.mirror && angDist(s.t, best.t) > 30);
    const margin = second ? best.c - second.c : 1;
    const confident = best.c > 0.35 && margin > 0.05 && disk.arc > 0.25;
    return {
      ok: true,
      solution: {
        version: 1,
        cx: disk.cx / scale, cy: disk.cy / scale, r: disk.r / scale,
        theta: Math.round(best.t * 10) / 10, mirror: best.mirror,
        imgW: W, imgH: H,
        score: Math.round(best.c * 100) / 100, margin: Math.round(margin * 100) / 100, arc: Math.round(disk.arc * 100) / 100,
        confident, auto: true, solvedAt: new Date().toISOString(),
      },
    };
  }

  // ---------- 4. desenho ----------

  const LAYERS = [
    ['mares', 'Mares'], ['composicao', 'Composição'], ['crateras', 'Crateras'], ['pousos', 'Pousos'], ['grade', 'Grade'], ['terminador', 'Dia/noite'],
  ];
  const DEFAULT_ON = { composicao: false, mares: true, crateras: true, pousos: true, grade: false, terminador: false };
  const LKEY = 's30-moon-layers';
  function getLayers() {
    try { return Object.assign({}, DEFAULT_ON, JSON.parse(localStorage.getItem(LKEY) || '{}')); } catch (e) { return Object.assign({}, DEFAULT_ON); }
  }
  function setLayer(id, on) { const l = getLayers(); l[id] = on; localStorage.setItem(LKEY, JSON.stringify(l)); }

  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

  function buildSvg(sol, st, layers) {
    const geo = geometry(st);
    const u = sol.r / 260;
    const fs = Math.max(9, 11 * u);
    const sun = vec(geo.sunLat, geo.sunLon);
    const lit = (lat, lon) => { const v = vec(lat, lon); return v[0] * sun[0] + v[1] * sun[1] + v[2] * sun[2] > 0; };
    const parts = [];
    const polyline = (pts, cls) => {
      let seg = []; const out = [];
      pts.forEach(([lat, lon]) => {
        const p = toPixel(sol, geo, lat, lon);
        if (p.z > 0.02) seg.push(`${p.px.toFixed(1)},${p.py.toFixed(1)}`);
        else { if (seg.length > 1) out.push(seg); seg = []; }
      });
      if (seg.length > 1) out.push(seg);
      return out.map((s) => `<polyline class="${cls}" points="${s.join(' ')}"/>`).join('');
    };
    if (layers.grade) {
      for (let lat = -60; lat <= 60; lat += 30) parts.push(polyline(Array.from({ length: 73 }, (_, i) => [lat, -180 + i * 5]), 'mo-grid' + (lat === 0 ? ' mo-grid--eq' : '')));
      for (let lon = -150; lon <= 180; lon += 30) parts.push(polyline(Array.from({ length: 37 }, (_, i) => [-90 + i * 5, lon]), 'mo-grid' + (lon === 0 ? ' mo-grid--eq' : '')));
    }
    if (layers.terminador && st.illum < 97 && st.illum > 3) {
      // grande círculo perpendicular ao Sol
      const a = Math.abs(sun[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const e1 = [sun[1] * a[2] - sun[2] * a[1], sun[2] * a[0] - sun[0] * a[2], sun[0] * a[1] - sun[1] * a[0]];
      const n1 = Math.hypot(...e1); e1[0] /= n1; e1[1] /= n1; e1[2] /= n1;
      const e2 = [sun[1] * e1[2] - sun[2] * e1[1], sun[2] * e1[0] - sun[0] * e1[2], sun[0] * e1[1] - sun[1] * e1[0]];
      const pts = Array.from({ length: 121 }, (_, i) => {
        const t = (i / 120) * 2 * Math.PI;
        const p = [0, 1, 2].map((k) => Math.cos(t) * e1[k] + Math.sin(t) * e2[k]);
        return [Math.asin(p[2]) / D, Math.atan2(p[1], p[0]) / D];
      });
      parts.push(polyline(pts, 'mo-term'));
    }
    const label = (p, text, cls, dx, anchor) => `<text class="${cls}" x="${(p.px + (dx || 0)).toFixed(1)}" y="${(p.py + fs * 0.35).toFixed(1)}" font-size="${fs.toFixed(1)}"${anchor ? ` text-anchor="${anchor}"` : ''}>${esc(text)}</text>`;
    if (layers.composicao) {
      DARK.filter((m) => COMP[m.name]).forEach((m) => {
        const c = vec(m.lat, m.lon);
        const a = Math.abs(c[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
        let e1 = [c[1] * a[2] - c[2] * a[1], c[2] * a[0] - c[0] * a[2], c[0] * a[1] - c[1] * a[0]];
        const n1 = Math.hypot(...e1); e1 = e1.map((x) => x / n1);
        const e2 = [c[1] * e1[2] - c[2] * e1[1], c[2] * e1[0] - c[0] * e1[2], c[0] * e1[1] - c[1] * e1[0]];
        const pts = [];
        for (let i = 0; i < 48; i++) {
          const t = (i / 48) * 2 * Math.PI;
          const p = [0, 1, 2].map((k) => Math.cos(m.rad) * c[k] + Math.sin(m.rad) * (Math.cos(t) * e1[k] + Math.sin(t) * e2[k]));
          const q = toPixel(sol, geo, Math.asin(p[2]) / D, Math.atan2(p[1], p[0]) / D);
          if (q.z > 0) pts.push(`${q.px.toFixed(1)},${q.py.toFixed(1)}`);
        }
        if (pts.length > 8) parts.push(`<polygon class="mo-comp" points="${pts.join(' ')}" fill="${COMP_COLOR[COMP[m.name][0]]}"/>`);
      });
    }
    if (layers.mares) {
      DARK.filter((m) => m.label && m.name).forEach((m) => {
        const p = toPixel(sol, geo, m.lat, m.lon);
        if (p.z < 0.25) return;
        parts.push(`<g class="mo-mare${lit(m.lat, m.lon) ? '' : ' mo-dim'}">${label(p, m.name, 'mo-mare__t', 0, 'middle')}</g>`);
      });
    }
    const F = window.Lunar.FEATURES;
    if (layers.crateras) {
      F.filter((f) => f.kind === 'c' || f.kind === 'o').forEach((f) => {
        const p = toPixel(sol, geo, f.lat, f.lon);
        if (p.z < 0.15) return;
        const rr = Math.max(2.5 * u, (f.km / 2 / MOON_R_KM) * sol.r * 0.9);
        const dim = lit(f.lat, f.lon) ? '' : ' mo-dim';
        parts.push(`<g class="mo-crater${dim}">${f.kind === 'c' ? `<circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="${rr.toFixed(1)}"/>` : ''}${label(p, f.name, 'mo-crater__t', f.kind === 'c' ? rr + 3 * u : 0, f.kind === 'c' ? null : 'middle')}</g>`);
      });
    }
    if (layers.pousos) {
      F.filter((f) => f.kind === 'p').forEach((f) => {
        const p = toPixel(sol, geo, f.lat, f.lon);
        if (p.z < 0.1) return;
        const s = 4 * u;
        parts.push(`<g class="mo-land"><path d="M${p.px.toFixed(1)},${(p.py - s).toFixed(1)} l${s},${(1.7 * s).toFixed(1)} h${(-2 * s).toFixed(1)} z"/>${label(p, f.name, 'mo-land__t', s + 2 * u)}</g>`);
      });
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sol.imgW} ${sol.imgH}" preserveAspectRatio="xMidYMid meet">
      <style>
        .mo-grid{fill:none;stroke:rgba(150,200,255,.35);stroke-width:${(0.8 * u).toFixed(2)}}
        .mo-grid--eq{stroke:rgba(150,200,255,.6)}
        .mo-term{fill:none;stroke:#e8935a;stroke-width:${(1.4 * u).toFixed(2)};stroke-dasharray:${(5 * u).toFixed(1)} ${(4 * u).toFixed(1)}}
        .mo-mare__t{fill:#9fd0ff;font-family:Georgia,serif;font-style:italic;paint-order:stroke;stroke:rgba(0,0,0,.75);stroke-width:${(2.4 * u).toFixed(2)}}
        .mo-crater circle{fill:none;stroke:rgba(255,226,170,.85);stroke-width:${(1 * u).toFixed(2)}}
        .mo-crater__t{fill:#ffe2aa;font-family:system-ui,sans-serif;paint-order:stroke;stroke:rgba(0,0,0,.8);stroke-width:${(2.2 * u).toFixed(2)}}
        .mo-land path{fill:#ff7a6b}
        .mo-land__t{fill:#ffb3a8;font-family:system-ui,sans-serif;font-weight:600;paint-order:stroke;stroke:rgba(0,0,0,.8);stroke-width:${(2.2 * u).toFixed(2)}}
        .mo-dim{opacity:.45}
        .mo-comp{opacity:.28;stroke:none}
      </style>
      ${parts.join('')}
    </svg>`;
  }

  /** Formações visíveis na foto (pro álbum). */
  function visibleFeatures(sol, st) {
    const geo = geometry(st);
    return window.Lunar.FEATURES.filter((f) => toPixel(sol, geo, f.lat, f.lon).z > 0.15).map((f) => f.name);
  }

  /** Mares visíveis com composição (pro cartão da ficha). */
  function visibleMaria(sol, st) {
    const geo = geometry(st);
    return DARK.filter((m) => COMP[m.name] && toPixel(sol, geo, m.lat, m.lon).z > 0.1).map((m) => ({ name: m.name, cls: COMP[m.name][0], ti: COMP[m.name][1], age: COMP[m.name][2], samples: COMP[m.name][3], color: COMP_COLOR[COMP[m.name][0]] }));
  }

  return { solve, buildSvg, visibleMaria, COMP_COLOR, LAYERS, getLayers, setLayer, visibleFeatures, toPixel, geometry };
})();
