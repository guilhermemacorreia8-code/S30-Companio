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

  // mapa real de albedo (MoonAlbedo, de uma foto de Lua cheia); os círculos acima ficam de reserva
  let ALB = null;
  function albMap() {
    if (ALB !== null) return ALB;
    const M = window.MoonAlbedo;
    if (!M) { ALB = false; return ALB; }
    const bin = atob(M.data); const a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    ALB = Object.assign({}, M, { a });
    return ALB;
  }

  function albedo(lat, lon) {
    const M = albMap();
    if (M) {
      const fa = (lat - M.lat0) / M.step; const fb = (lon - M.lon0) / M.step;
      const a0 = Math.floor(fa); const b0 = Math.floor(fb);
      if (a0 >= 0 && b0 >= 0 && a0 + 1 < M.nLat && b0 + 1 < M.nLon) {
        const g = (aa, bb) => M.a[aa * M.nLon + bb];
        const q = [g(a0, b0), g(a0, b0 + 1), g(a0 + 1, b0), g(a0 + 1, b0 + 1)];
        if (q[0] && q[1] && q[2] && q[3]) {
          const ta = fa - a0; const tb = fb - b0;
          return ((q[0] * (1 - tb) + q[1] * tb) * (1 - ta) + (q[2] * (1 - tb) + q[3] * tb) * ta) / 230;
        }
      }
    }
    return albedoCircles(lat, lon);
  }

  function albedoCircles(lat, lon) {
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

  /** Ângulo paraláctico (q) e do eixo norte da Lua (P), em graus, pro instante e local. */
  function skyAngles(date, lat, lon) {
    const A = window.Astronomy; if (!A || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const o = new A.Observer(lat, lon, 0);
    const eq = A.Equator(A.Body.Moon, date, o, true, true);
    const H = ((A.SiderealTime(date) + lon / 15 - eq.ra) * 15) * D; const dec = eq.dec * D; const ph = lat * D;
    const q = Math.atan2(Math.sin(H), Math.tan(ph) * Math.cos(dec) - Math.sin(dec) * Math.cos(H)) / D;
    const ax = A.RotationAxis(A.Body.Moon, date); const ap = ax.ra * 15 * D; const dp = ax.dec * D; const a = eq.ra * 15 * D;
    const P = Math.atan2(Math.cos(dp) * Math.sin(ap - a), Math.sin(dp) * Math.cos(dec) - Math.cos(dp) * Math.sin(dec) * Math.cos(ap - a)) / D;
    return { q, P, base: ((q - P) % 360 + 360) % 360 };
  }

  /** Grades do modelo: albedo (depende só da libração) e direção de cada ponto (pra iluminar por colongitude). */
  function modelGrids(lat0, lon0, N) {
    const alb = new Float32Array(N * N).fill(NaN);
    const vx = new Float32Array(N * N); const vy = new Float32Array(N * N); const vz = new Float32Array(N * N); const ze = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const X = ((i + 0.5) / N) * 2 - 1; const Y = ((j + 0.5) / N) * 2 - 1;
      const ll = inverseOrtho(X, -Y, lat0, lon0);
      if (!ll) continue;
      const k = j * N + i; const v = vec(ll.lat, ll.lon);
      alb[k] = albedo(ll.lat, ll.lon); vx[k] = v[0]; vy[k] = v[1]; vz[k] = v[2];
      ze[k] = Math.sqrt(Math.max(0, 1 - X * X - Y * Y)); // cosseno do ângulo de visada
    }
    return { N, alb, vx, vy, vz, ze };
  }

  /** Iluminação do modelo pra uma colongitude (fullyLit: eclipse/cheia → tudo aceso). */
  function litGrid(m, colong, fullyLit) {
    const sun = vec(0, 90 - colong);
    const g = new Float32Array(m.N * m.N);
    for (let k = 0; k < g.length; k++) {
      if (m.alb[k] !== m.alb[k]) { g[k] = NaN; continue; }
      const mu = m.vx[k] * sun[0] + m.vy[k] * sun[1] + m.vz[k] * sun[2];
      // Lommel–Seeliger: brilho cai aos poucos até o terminador (como na Lua de verdade)
      g[k] = fullyLit ? 1 : (mu <= 0 ? 0 : Math.min(1, (2 * mu) / (mu + Math.max(0.05, m.ze[k]))));
    }
    return g;
  }

  /**
   * Nota de um encaixe: correlação do brilho (lado aceso + mares) e, à parte, correlação só
   * dos mares dentro da parte acesa — é ela que separa espelhado/não espelhado e crescente/minguante.
   */
  function score(samples, m, lit, theta, mirror) {
    const N = m.N; const c = Math.cos(theta * D); const s = Math.sin(theta * D);
    let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    let n2 = 0, ta = 0, tb = 0, taa = 0, tbb = 0, tab = 0;
    for (const [u, v, o, on] of samples) {
      let X = u * c + v * s; const Y = -u * s + v * c;
      if (mirror) X = -X;
      const i = Math.floor(((X + 1) / 2) * N); const j = Math.floor(((Y + 1) / 2) * N);
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      const k = j * N + i; const L = lit[k];
      if (L !== L) continue;
      const a = m.alb[k]; const p = a * L;
      n++; sa += o; sb += p; saa += o * o; sbb += p * p; sab += o * p;
      // mares: só onde a FOTO está acesa (não depende da fase suposta)
      if (on) { n2++; ta += o; tb += a; taa += o * o; tbb += a * a; tab += o * a; }
    }
    const corr = (k, x, y, xx, yy, xy) => {
      if (k < 30) return 0;
      const cov = xy - (x * y) / k; const va = xx - (x * x) / k; const vb = yy - (y * y) / k;
      return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0;
    };
    const cAll = n < 30 ? -1 : corr(n, sa, sb, saa, sbb, sab);
    const cMar = corr(n2, ta, tb, taa, tbb, tab);
    return { c: cAll, cm: cMar, t: cAll + 0.8 * cMar };
  }

  /** Instantes (do mais recente pra trás, até `days` dias antes de `before` + 1 dia) em que a colongitude vale `colong`. */
  function datesForColong(colong, before, days) {
    const L = window.Lunar; const t0 = before.getTime() + 86400000; const H6 = 6 * 3600000;
    const diff = (t) => L.norm180(L.state(new Date(t)).colong - colong);
    const out = [];
    let prev = diff(t0);
    for (let t = t0 - H6; t > t0 - days * 86400000; t -= H6) {
      const d = diff(t);
      // a colongitude cresce ~12°/dia: cruzamento de - pra + entre t e t+6h
      if (d <= 0 && prev > 0 && prev - d < 60) {
        let a = t; let b = t + H6;
        for (let k = 0; k < 14; k++) { const mid = (a + b) / 2; if (diff(mid) <= 0) a = mid; else b = mid; }
        out.push(new Date((a + b) / 2));
        t -= 20 * 86400000; // pula pro mês anterior
        prev = diff(t - H6 + H6);
        continue;
      }
      prev = d;
    }
    return out;
  }

  /**
   * Reconhece a Lua sozinho. Não confia cegamente na data: lê a fase (colongitude) na própria foto,
   * e se não bater com a data informada, estima a data certa e usa a libração dela.
   * st = Lunar.state(data da foto, local); eclipse = Lunar.eclipseAt(...)
   */
  async function solve(blob, st, eclipse, onStatus, opts) {
    opts = opts || {};
    const status = onStatus || (() => {});
    const tick = () => new Promise((r) => setTimeout(r, 0));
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
    await tick();
    const eclDim = !!(eclipse && eclipse.stage !== 'penumbral');
    // eclipse (até o penumbral): a sombra da Terra imita uma fase — vale a data, e o encaixe usa só os mares acesos
    const eclAny = !!eclipse;
    const dateKnown = !!opts.dateKnown || eclAny;
    // primeira passada sem supor fase (a data pode estar errada); se falhar, usa a fase da data
    let disk = detectDisk(lum, w, h, 0.05);
    if (!disk || disk.arc < 0.2) disk = detectDisk(lum, w, h, eclDim ? 0.3 : Math.max(0.05, st.illum / 100)) || disk;
    if (!disk) return { ok: false, reason: 'sem-disco' };

    // amostras dentro do disco, de uma cópia suavizada (os mares contam; crateras pequenas viram ruído)
    const bc = document.createElement('canvas'); bc.width = w; bc.height = h;
    const bg = bc.getContext('2d', { willReadFrequently: true });
    bg.filter = `blur(${Math.max(1, Math.round(disk.r / 25))}px)`; bg.drawImage(img, 0, 0, w, h);
    const bd = bg.getImageData(0, 0, w, h).data;
    const blum = new Uint8Array(w * h);
    for (let i = 0, k = 0; i < bd.length; i += 4, k++) blum[k] = Math.max(bd[i], bd[i + 1], bd[i + 2]);
    const samples = [];
    const step = Math.max(1, disk.r / 34);
    for (let y = disk.cy - disk.r; y <= disk.cy + disk.r; y += step) {
      for (let x = disk.cx - disk.r; x <= disk.cx + disk.r; x += step) {
        const u = (x - disk.cx) / disk.r; const v = (y - disk.cy) / disk.r;
        if (u * u + v * v > 0.9) continue;
        const xi = Math.round(x); const yi = Math.round(y);
        if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
        samples.push([u, v, blum[yi * w + xi]]);
      }
    }
    // fração acesa observada (pra saber se é cheia)
    const sorted = samples.map((s) => s[2]).sort((a, b) => a - b);
    const hi = sorted[Math.floor(sorted.length * 0.9)] || 1;
    // marca as amostras acesas de verdade (longe do terminador, onde a sombra engana)
    samples.forEach((s) => { s[3] = s[2] > hi * 0.4 ? 1 : 0; });
    const litFrac = samples.filter((s) => s[2] > hi * 0.25).length / Math.max(1, samples.length);
    const fullyLit = eclAny || litFrac > 0.97;
    if (fullyLit) detrend(samples);

    status('Lendo a fase e comparando com o mapa da Lua…');
    await tick();
    const N = 128;
    let model = modelGrids(st.libLat, st.libLon, N);
    const pref = opts.mirror;
    // pista física: com data e local, o giro esperado de uma foto crua do S30 (altazimutal, "cima" = zênite)
    // é o ângulo paraláctico menos o ângulo do eixo da Lua. Mais as calibrações aprendidas das fotos anteriores.
    const angDist0 = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    const priors = (opts.priors || []).filter((p) => Number.isFinite(p.theta));
    const bonus = (mirror, t) => {
      let b = pref != null && mirror === pref ? 0.02 : 0;
      for (const p of priors) if (p.mirror === mirror && t != null && angDist0(t, p.theta) < 15) b = Math.max(b, p.w * (1 - angDist0(t, p.theta) / 15));
      return b;
    };
    const val = (r) => (eclAny ? r.cm : r.t);
    // data confiável (EXIF/horário informado): a fase vem dela (só um ajuste fino); senão, lê a fase na foto
    const colongs = fullyLit ? [st.colong]
      : dateKnown ? [-10, -5, 0, 5, 10].map((d) => (st.colong + d + 360) % 360)
        : Array.from({ length: 72 }, (_, k) => k * 5).filter((c) => c < 252 || c > 288);
    const cands = [];
    for (const colong of colongs) {
      const lit = litGrid(model, colong, fullyLit);
      for (const mirror of [false, true]) {
        for (let t = 0; t < 360; t += 4) {
          const r = score(samples, model, lit, t, mirror);
          cands.push({ colong, t, mirror, c: r.c, cm: r.cm, s: val(r) + bonus(mirror, t) });
        }
      }
      if (cands.length % 2000 < 200) await tick();
    }
    cands.sort((a, b) => b.s - a.s);

    // refina os melhores candidatos distintos
    const angDist = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    // alternativas de verdade: outro espelhamento, outro giro, ou crescente × minguante
    const waxing = (c) => c < 180;
    const distinct = (a, b) => a.mirror !== b.mirror || angDist(a.t, b.t) > 20 || waxing(a.colong) !== waxing(b.colong);
    const top = [];
    for (const c of cands) { if (top.every((x) => distinct(x, c))) top.push(c); if (top.length >= 4) break; }
    const refine = (cand, m) => {
      let best = cand;
      const cs = fullyLit ? [cand.colong] : [-4, -2, 0, 2, 4].map((d) => cand.colong + d);
      for (const colong of cs) {
        const lit = litGrid(m, colong, fullyLit);
        for (let dt = -4; dt <= 4; dt += 0.5) {
          const t = (cand.t + dt + 360) % 360;
          const r = score(samples, m, lit, t, cand.mirror);
          const sc = val(r) + bonus(cand.mirror, t);
          if (sc > best.s) best = { colong: (colong + 360) % 360, t, mirror: cand.mirror, c: r.c, cm: r.cm, s: sc };
        }
      }
      return best;
    };
    const uniq = (arr) => { const out = []; arr.forEach((c) => { if (out.every((x) => distinct(x, c))) out.push(c); }); return out; };
    let ranked = uniq(top.map((c) => refine(c, model)).sort((a, b) => b.s - a.s));
    let best = ranked[0];

    // a data bate com a fase da foto?
    let when = st.date; let dateOk = true; let estDate = null;
    if (!fullyLit && !dateKnown && Math.abs(window.Lunar.norm180(best.colong - st.colong)) > 22) {
      dateOk = false;
      // mesma fase acontece todo mês; a libração (o "balanço" da Lua) muda e desloca tudo alguns graus.
      // Testa a mesma fase em cada mês do último ano e fica com a que encaixa melhor nos mares.
      status('A data não bate com a fase da foto: procurando o mês que encaixa…');
      await tick();
      const dates = datesForColong(best.colong, new Date(st.date), 400);
      let bestDate = null;
      for (const d of dates) {
        const sd = window.Lunar.state(d);
        const m2 = modelGrids(sd.libLat, sd.libLon, N);
        const cands2 = uniq(top.map((c) => refine(c, m2)).sort((a, b) => b.s - a.s));
        if (!bestDate || cands2[0].s > bestDate.ranked[0].s) bestDate = { d, model: m2, ranked: cands2 };
        await tick();
      }
      if (bestDate) {
        estDate = bestDate.d; when = estDate; model = bestDate.model;
        ranked = bestDate.ranked; best = ranked[0];
      }
    }
    const stUse = when === st.date ? st : window.Lunar.state(when);
    // onde a foto mostra superfície de verdade (nem noite lunar nem sombra de eclipse): só ali vão nomes
    const VG = 32; let vis = '';
    for (let j = 0; j < VG; j++) for (let i = 0; i < VG; i++) {
      const x = Math.round(disk.cx + ((i + 0.5) / VG * 2 - 1) * disk.r); const y = Math.round(disk.cy + ((j + 0.5) / VG * 2 - 1) * disk.r);
      vis += x >= 0 && y >= 0 && x < w && y < h && blum[y * w + x] > hi * 0.2 ? '1' : '0';
    }
    const second = ranked[1];
    const margin = second ? best.s - second.s : 1;
    const confident = (eclAny ? best.cm > 0.35 : best.c > 0.3) && margin > 0.06 && disk.arc > 0.2;
    return {
      ok: true,
      solution: {
        version: 2,
        cx: disk.cx / scale, cy: disk.cy / scale, r: disk.r / scale,
        theta: Math.round(best.t * 10) / 10, mirror: best.mirror,
        imgW: W, imgH: H,
        // geometria usada no desenho (libração da data válida + colongitude lida na foto)
        geo: { lat0: stUse.libLat, lon0: stUse.libLon, sunLat: 0, sunLon: 90 - (fullyLit ? stUse.colong : best.colong) },
        colong: Math.round((fullyLit ? stUse.colong : best.colong) * 10) / 10,
        dateOk, estDate: estDate ? estDate.toISOString() : null, forDate: new Date(st.date).toISOString(),
        score: Math.round(best.c * 100) / 100, maria: Math.round(best.cm * 100) / 100,
        margin: Math.round(margin * 100) / 100, arc: Math.round(disk.arc * 100) / 100,
        vis, confident, auto: true, solvedAt: new Date().toISOString(),
      },
    };
  }

  // ---------- 4. desenho ----------

  // só as principais (o resto poluía e ficava ilegível)
  const MAIN_FEATURES = new Set(['Copérnico', 'Tycho', 'Platão', 'Kepler', 'Aristarco', 'Clávio', 'Ptolomeu', 'Teófilo', 'Posidônio', 'Langreno', 'Petávio', 'Grimaldi', 'Gassendi', 'Proclo', 'Arquimedes', 'Schickard', 'Sinus Iridum']);
  const MAIN_MARIA = new Set(['Mar da Chuva', 'Mar da Serenidade', 'Mar da Tranquilidade', 'Mar das Crises', 'Mar da Fecundidade', 'Mar do Néctar', 'Oceano das Tempestades', 'Mar das Nuvens', 'Mar dos Humores', 'Mar do Frio']);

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
    const geo = sol.geo || geometry(st);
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
    const R = sol.r;
    // tamanho pelo disco, mas aproveitando a área preta quando a Lua ocupa pouco da foto
    const imgMin = Math.min(sol.imgW, sol.imgH);
    const fsM = Math.max(10, R * 0.068, imgMin * 0.014);   // nomes dos mares (em cima do disco)
    const fsC = Math.min(R * 0.14, Math.max(11, R * 0.09, imgMin * 0.022));   // crateras (fora do disco, com tracinho)
    const seen = (p) => {
      if (!sol.vis) return null;
      const VG = Math.round(Math.sqrt(sol.vis.length));
      const i = Math.floor(((p.px - sol.cx) / sol.r + 1) / 2 * VG); const j = Math.floor(((p.py - sol.cy) / sol.r + 1) / 2 * VG);
      if (i < 0 || j < 0 || i >= VG || j >= VG) return false;
      // vizinhança: borda de região clara conta como visível
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (sol.vis[(Math.min(VG - 1, Math.max(0, j + dj))) * VG + Math.min(VG - 1, Math.max(0, i + di))] === '1') return true;
      return false;
    };
    const litNear = (f, p) => {
      const sv = p ? seen(p) : null; if (sv !== null) return sv;
      const v = vec(f.lat, f.lon); return v[0] * sun[0] + v[1] * sun[1] + v[2] * sun[2] > -0.03;
    };
    if (layers.mares) {
      DARK.filter((m) => m.label && m.name && MAIN_MARIA.has(m.name)).forEach((m) => {
        const p = toPixel(sol, geo, m.lat, m.lon);
        if (p.z < 0.35 || !litNear(m, p)) return;
        parts.push(`<text class="mo-mare__t" x="${p.px.toFixed(1)}" y="${(p.py + fsM * 0.35).toFixed(1)}" font-size="${fsM.toFixed(1)}" text-anchor="middle">${esc(m.name)}</text>`);
      });
    }
    // crateras principais e pousos: rótulo na área preta ao lado do disco, ligado por um tracinho
    const F = window.Lunar.FEATURES;
    const items = [];
    if (layers.crateras) F.filter((f) => (f.kind === 'c' || f.kind === 'o') && MAIN_FEATURES.has(f.name)).forEach((f) => {
      const p = toPixel(sol, geo, f.lat, f.lon);
      if (p.z < 0.2 || !litNear(f, p)) return;
      items.push({ p, name: f.name, cls: 'mo-crater', ring: f.kind === 'c' ? Math.max(2.5 * u, (f.km / 2 / MOON_R_KM) * R * 0.9) : 0 });
    });
    if (layers.pousos) F.filter((f) => f.kind === 'p').forEach((f) => {
      const p = toPixel(sol, geo, f.lat, f.lon);
      if (p.z < 0.15 || !litNear(f, p)) return;
      items.push({ p, name: f.name, cls: 'mo-land', ring: 0 });
    });
    if (items.length) {
      const gap = fsC * 1.3; const W = sol.imgW; const Hh = sol.imgH;
      const tw = (t) => t.length * fsC * 0.64;
      const xR = sol.cx + R * 1.16; const xL = sol.cx - R * 1.16;
      const fitsR = (it) => xR + tw(it.name) < W - 4; const fitsL = (it) => xL - tw(it.name) > 4;
      items.forEach((it) => {
        const right = it.p.px >= sol.cx;
        it.right = right ? (fitsR(it) || !fitsL(it)) : !(fitsL(it) || !fitsR(it));
        it.y = it.p.py;
      });
      [true, false].forEach((side) => {
        const col = items.filter((it) => it.right === side).sort((a, b) => a.y - b.y);
        // espaça sem sobrepor: empurra pra baixo, depois puxa de volta pra cima se passou da borda
        for (let i = 1; i < col.length; i++) if (col[i].y < col[i - 1].y + gap) col[i].y = col[i - 1].y + gap;
        const maxY = Hh - fsC; if (col.length && col[col.length - 1].y > maxY) {
          col[col.length - 1].y = maxY;
          for (let i = col.length - 2; i >= 0; i--) if (col[i].y > col[i + 1].y - gap) col[i].y = col[i + 1].y - gap;
        }
        col.forEach((it) => { if (it.y < fsC) it.y = fsC; });
      });
      items.forEach((it) => {
        const sgn = it.right ? 1 : -1; const x = it.right ? xR : xL;
        const dy = it.y - sol.cy; const ring = R * 1.06;
        const ex = sol.cx + sgn * Math.sqrt(Math.max(0, ring * ring - dy * dy));
        const elbowX = it.right ? Math.max(ex, it.p.px + 6 * u) : Math.min(ex, it.p.px - 6 * u);
        const tx = x + sgn * fsC * 0.25;
        parts.push(`<g class="${it.cls}">` +
          (it.ring ? `<circle cx="${it.p.px.toFixed(1)}" cy="${it.p.py.toFixed(1)}" r="${it.ring.toFixed(1)}"/>` : `<circle class="mo-dot" cx="${it.p.px.toFixed(1)}" cy="${it.p.py.toFixed(1)}" r="${(2.6 * u).toFixed(1)}"/>`) +
          `<polyline class="mo-lead" points="${it.p.px.toFixed(1)},${it.p.py.toFixed(1)} ${elbowX.toFixed(1)},${it.y.toFixed(1)} ${x.toFixed(1)},${it.y.toFixed(1)}"/>` +
          `<text class="${it.cls}__t" x="${tx.toFixed(1)}" y="${(it.y + fsC * 0.35).toFixed(1)}" font-size="${fsC.toFixed(1)}" text-anchor="${it.right ? 'start' : 'end'}">${esc(it.name)}</text></g>`);
      });
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sol.imgW} ${sol.imgH}" preserveAspectRatio="xMidYMid meet">
      <style>
        .mo-grid{fill:none;stroke:rgba(150,200,255,.35);stroke-width:${(0.8 * u).toFixed(2)}}
        .mo-grid--eq{stroke:rgba(150,200,255,.6)}
        .mo-term{fill:none;stroke:#e8935a;stroke-width:${(1.4 * u).toFixed(2)};stroke-dasharray:${(5 * u).toFixed(1)} ${(4 * u).toFixed(1)}}
        .mo-mare__t{fill:#b9ddff;font-family:Georgia,serif;font-style:italic;font-weight:600;paint-order:stroke;stroke:rgba(0,0,0,.8);stroke-width:${(R * 0.012).toFixed(2)}}
        .mo-crater circle{fill:none;stroke:rgba(255,226,170,.95);stroke-width:${(R * 0.0045).toFixed(2)}}
        .mo-lead{fill:none;stroke:rgba(255,255,255,.55);stroke-width:${(R * 0.003).toFixed(2)}}
        .mo-land .mo-lead{stroke:rgba(255,140,125,.65)}
        .mo-dot{fill:#ff7a6b;stroke:#000;stroke-width:${(R * 0.002).toFixed(2)}}
        .mo-crater__t{fill:#ffe9c2;font-family:system-ui,sans-serif;font-weight:600}
        .mo-land__t{fill:#ffa99c;font-family:system-ui,sans-serif;font-weight:700}
        .mo-dim{opacity:.45}
        .mo-comp{opacity:.28;stroke:none}
      </style>
      ${parts.join('')}
    </svg>`;
  }

  /** Formações visíveis na foto (pro álbum). */
  function visibleFeatures(sol, st) {
    const geo = sol.geo || geometry(st);
    return window.Lunar.FEATURES.filter((f) => toPixel(sol, geo, f.lat, f.lon).z > 0.15).map((f) => f.name);
  }

  /** Mares visíveis com composição (pro cartão da ficha). */
  function visibleMaria(sol, st) {
    const geo = sol.geo || geometry(st);
    return DARK.filter((m) => COMP[m.name] && toPixel(sol, geo, m.lat, m.lon).z > 0.1).map((m) => ({ name: m.name, cls: COMP[m.name][0], ti: COMP[m.name][1], age: COMP[m.name][2], samples: COMP[m.name][3], color: COMP_COLOR[COMP[m.name][0]] }));
  }

  return { skyAngles, solve, buildSvg, visibleMaria, COMP_COLOR, LAYERS, getLayers, setLayer, visibleFeatures, toPixel, geometry };
})();
