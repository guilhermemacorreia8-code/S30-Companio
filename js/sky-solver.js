/**
 * SkySolver - descobre para onde a câmera apontava numa foto grande-angular
 * (Via Láctea), sem você marcar nada:
 *
 *  1. detecta os pontos de estrela da foto (fundo subtraído, picos compactos);
 *  2. compara triângulos das estrelas mais brilhantes com triângulos do
 *     catálogo (ângulos reais entre estrelas, dados pela focal da lente);
 *  3. cada triângulo compatível vira uma hipótese de orientação, que é
 *     conferida projetando o catálogo inteiro na foto e contando acertos;
 *  4. a melhor hipótese é refinada (orientação, focal e distorção da lente).
 *
 * O resultado (matriz câmera→céu J2000 + focal em px + distorção) permite
 * desenhar qualquer coisa do céu por cima da foto.
 */
window.SkySolver = (function () {
  const D2R = Math.PI / 180;
  const ANALYSIS_SIDE = 1600;

  // ---------- vetores ----------

  function radec2vec(raDeg, decDeg) {
    const a = raDeg * D2R;
    const d = decDeg * D2R;
    return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  }
  function vec2radec(v) {
    const ra = Math.atan2(v[1], v[0]) / D2R;
    return [(ra + 360) % 360, Math.asin(Math.max(-1, Math.min(1, v[2]))) / D2R];
  }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const n = Math.hypot(a[0], a[1], a[2]); return [a[0] / n, a[1] / n, a[2] / n]; };
  const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  // R (row-major 9) aplica câmera→céu
  const mul = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
  const mulT = (R, v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];

  /** Rotação ótima (Horn, quaternions) com b_i ≈ R·c_i. */
  function bestRotation(cams, skys, weights) {
    const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < cams.length; i++) {
      const w = weights ? weights[i] : 1;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += w * cams[i][r] * skys[i][c];
    }
    const [[Sxx, Sxy, Sxz], [Syx, Syy, Syz], [Szx, Szy, Szz]] = S;
    const N = [
      [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
      [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
      [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
      [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
    ];
    const q = maxEigenvector4(N);
    const [w, x, y, z] = q;
    return [
      w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y),
      2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x),
      2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z,
    ];
  }

  function maxEigenvector4(M) {
    const a = M.map((r) => r.slice());
    const V = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
    for (let sweep = 0; sweep < 30; sweep++) {
      let off = 0;
      for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] * a[p][q];
      if (off < 1e-18) break;
      for (let p = 0; p < 4; p++) {
        for (let q = p + 1; q < 4; q++) {
          if (Math.abs(a[p][q]) < 1e-15) continue;
          const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
          const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
          const c = 1 / Math.sqrt(t * t + 1);
          const s = t * c;
          for (let k = 0; k < 4; k++) {
            const akp = a[k][p]; const akq = a[k][q];
            a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
          }
          for (let k = 0; k < 4; k++) {
            const apk = a[p][k]; const aqk = a[q][k];
            a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
          }
          for (let k = 0; k < 4; k++) {
            const vkp = V[k][p]; const vkq = V[k][q];
            V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq;
          }
        }
      }
    }
    let best = 0;
    for (let i = 1; i < 4; i++) if (a[i][i] > a[best][best]) best = i;
    return [V[0][best], V[1][best], V[2][best], V[3][best]];
  }

  // ---------- modelo de câmera ----------
  // câmera: x pra direita, y pra baixo, z pra frente (lente retilínea + distorção radial k1)

  function pixelToCam(x, y, cam) {
    let u = (x - cam.cx) / cam.f;
    let v = (y - cam.cy) / cam.f;
    if (cam.k1) { // desfaz a distorção (2 iterações bastam)
      const ud = u; const vd = v;
      for (let i = 0; i < 3; i++) { const s = 1 + cam.k1 * (u * u + v * v); u = ud / s; v = vd / s; }
    }
    return norm([u, v, 1]);
  }

  function camToPixel(c, cam) {
    if (c[2] <= 0.05) return null;
    let u = c[0] / c[2];
    let v = c[1] / c[2];
    // muito fora do campo a projeção (e a correção de distorção) deixa de valer: descarta
    const r2 = u * u + v * v;
    const rMax = (Math.hypot(cam.w || 2 * cam.cx, cam.h || 2 * cam.cy) / 2 / cam.f) * 1.35;
    if (r2 > rMax * rMax) return null;
    if (cam.k1) { const s = 1 + cam.k1 * r2; if (s < 0.5) return null; u *= s; v *= s; }
    return [cam.cx + cam.f * u, cam.cy + cam.f * v];
  }

  /** céu (vetor J2000) → pixel na imagem analisada, ou null se atrás/fora. */
  function project(sol, skyVec) {
    return camToPixel(mulT(sol.R, skyVec), sol);
  }

  // ---------- detecção de estrelas ----------

  function loadImage(blobOrUrl) {
    return new Promise((resolve, reject) => {
      const url = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
      const img = new Image();
      img.onload = () => resolve({ img, url });
      img.onerror = reject;
      img.src = url;
    });
  }

  function boxBlur(src, w, h, r) {
    // média por imagem integral
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += src[y * w + x];
        I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
      }
    }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r); const y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r); const x1 = Math.min(w, x + r + 1);
        const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
        out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
      }
    }
    return out;
  }

  /**
   * Acha estrelas: retorna [{x, y, flux}] em pixels da imagem analisada,
   * ordenadas do mais brilhante pro mais fraco.
   */
  function detectStars(gray, w, h, opts) {
    const max = (opts && opts.max) || 120;
    const bg = boxBlur(gray, w, h, 10);
    const res = new Float32Array(w * h);
    for (let i = 0; i < res.length; i++) res[i] = gray[i] - bg[i];
    // ruído: desvio absoluto mediano de uma amostra
    const sample = [];
    for (let i = 0; i < res.length; i += 37) sample.push(Math.abs(res[i]));
    sample.sort((a, b) => a - b);
    const sigma = Math.max(0.6, sample[Math.floor(sample.length / 2)] * 1.4826);
    const thr = 5 * sigma;
    const found = [];
    const R = 3;
    for (let y = R + 1; y < h - R - 1; y++) {
      for (let x = R + 1; x < w - R - 1; x++) {
        const v = res[y * w + x];
        if (v < thr) continue;
        let isMax = true;
        for (let dy = -2; dy <= 2 && isMax; dy++) for (let dx = -2; dx <= 2; dx++) {
          if ((dx || dy) && res[(y + dy) * w + x + dx] > v) { isMax = false; break; }
        }
        if (!isMax) continue;
        // compacto: o anel a 4-5 px precisa ser bem mais fraco que o pico (descarta nuvens e Via Láctea)
        let ring = 0; let rn = 0;
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * 2 * Math.PI;
          const xx = Math.round(x + 5 * Math.cos(ang)); const yy = Math.round(y + 5 * Math.sin(ang));
          if (xx >= 0 && yy >= 0 && xx < w && yy < h) { ring += res[yy * w + xx]; rn++; }
        }
        if (rn && ring / rn > 0.35 * v) continue;
        // borda de silhueta (árvore, morro): em volta de uma estrela o céu tem o brilho do fundo;
        // num vão entre folhas, há pixels bem mais escuros que o fundo local
        let darkest = Infinity;
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * 2 * Math.PI;
          for (const rr of [4, 6]) {
            const xx = Math.round(x + rr * Math.cos(ang)); const yy = Math.round(y + rr * Math.sin(ang));
            if (xx >= 0 && yy >= 0 && xx < w && yy < h) darkest = Math.min(darkest, gray[yy * w + xx]);
          }
        }
        if (darkest < bg[y * w + x] - 4 * sigma && darkest < 0.6 * bg[y * w + x]) continue;
        // pixel quente isolado: nenhum vizinho acompanha
        let nb = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && res[(y + dy) * w + x + dx] > 0.25 * v) nb++;
        if (nb < 1) continue;
        // centroide e fluxo
        let sx = 0; let sy = 0; let sf = 0;
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
          const f = Math.max(0, res[(y + dy) * w + x + dx]);
          sx += f * (x + dx); sy += f * (y + dy); sf += f;
        }
        if (sf <= 0) continue;
        found.push({ x: sx / sf, y: sy / sf, flux: sf });
      }
    }
    found.sort((a, b) => b.flux - a.flux);
    // remove duplicatas muito próximas
    const out = [];
    for (const s of found) {
      if (out.every((o) => (o.x - s.x) ** 2 + (o.y - s.y) ** 2 > 36)) out.push(s);
      if (out.length >= max) break;
    }
    return out;
  }

  async function imageToGray(blob, crop) {
    const { img, url } = await loadImage(blob);
    try {
      const W = img.naturalWidth; const H = img.naturalHeight;
      const c = crop || { x: 0, y: 0, w: W, h: H };
      const scale = Math.min(1, ANALYSIS_SIDE / Math.max(c.w, c.h));
      const w = Math.round(c.w * scale); const h = Math.round(c.h * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      const gray = new Float32Array(w * h);
      for (let i = 0, j = 0; i < data.length; i += 4, j++) gray[j] = 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
      return { gray, w, h, natW: W, natH: H, scale, crop: c };
    } finally {
      if (typeof blob !== 'string') URL.revokeObjectURL(url);
    }
  }

  // ---------- catálogo indexado ----------

  let catCache = null;
  function catalog() {
    if (catCache) return catCache;
    const stars = window.SkyData.STARS.map((s) => ({ ra: s[0], dec: s[1], mag: s[2], hip: s[3], v: radec2vec(s[0], s[1]) }));
    catCache = { stars };
    return catCache;
  }

  /** Vizinhos (ângulo, índice) por estrela, só entre as `n` mais brilhantes, até maxAng. */
  function pairIndex(n, maxAng) {
    const key = n + ':' + maxAng.toFixed(3);
    const cat = catalog();
    if (cat.pairs && cat.pairs.key === key) return cat.pairs;
    const list = cat.stars.slice(0, n);
    const nbrs = list.map(() => []);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = angle(list[i].v, list[j].v);
        if (a > maxAng || a < 0.5 * D2R) continue;
        nbrs[i].push([a, j]); nbrs[j].push([a, i]);
      }
    }
    nbrs.forEach((l) => l.sort((x, y) => x[0] - y[0]));
    // todos os pares em ordem de ângulo
    const pairs = [];
    nbrs.forEach((l, i) => l.forEach(([a, j]) => { if (i < j) pairs.push([a, i, j]); }));
    pairs.sort((x, y) => x[0] - y[0]);
    cat.pairs = { key, list, nbrs, pairs };
    return cat.pairs;
  }

  function lowerBound(arr, val, get) {
    let lo = 0; let hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (get(arr[m]) < val) lo = m + 1; else hi = m; }
    return lo;
  }

  // ---------- verificação de uma hipótese ----------

  /** Grade espacial das detecções: busca de vizinho em O(1). */
  function makeGrid(dets, cell) {
    const g = new Map();
    dets.forEach((d, i) => {
      const k = Math.floor(d.x / cell) + ',' + Math.floor(d.y / cell);
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(i);
    });
    return { g, cell, dets };
  }

  /** Contagem rápida (sem casamento 1-pra-1) pra descartar hipóteses ruins cedo. */
  function quickCount(R, cam, grid, stars, tolPx) {
    let n = 0;
    const tol2 = tolPx * tolPx;
    for (const s of stars) {
      const p = camToPixel(mulT(R, s.v), cam);
      if (!p || p[0] < 0 || p[1] < 0 || p[0] > cam.w || p[1] > cam.h) continue;
      const cx = Math.floor(p[0] / grid.cell); const cy = Math.floor(p[1] / grid.cell);
      let hit = false;
      for (let dx = -1; dx <= 1 && !hit; dx++) for (let dy = -1; dy <= 1 && !hit; dy++) {
        const l = grid.g.get((cx + dx) + ',' + (cy + dy));
        if (l) for (const i of l) { const d = grid.dets[i]; if ((d.x - p[0]) ** 2 + (d.y - p[1]) ** 2 < tol2) { hit = true; break; } }
      }
      if (hit) n++;
    }
    return n;
  }

  function scoreHypothesis(R, cam, dets, verifyStars, tolPx) {
    // projeta o catálogo e conta detecções com estrela do catálogo por perto
    const proj = [];
    for (const s of verifyStars) {
      const c = mulT(R, s.v);
      const p = camToPixel(c, cam);
      if (p && p[0] >= -tolPx && p[1] >= -tolPx && p[0] <= cam.w + tolPx && p[1] <= cam.h + tolPx) proj.push([p[0], p[1], s]);
    }
    if (proj.length < 4) return { inliers: 0, matches: [] };
    const matches = [];
    const used = new Set();
    const tol2 = tolPx * tolPx;
    for (const d of dets) {
      let best = null; let bd = tol2;
      for (const p of proj) {
        const dd = (p[0] - d.x) ** 2 + (p[1] - d.y) ** 2;
        if (dd < bd && !used.has(p[2])) { bd = dd; best = p; }
      }
      if (best) { used.add(best[2]); matches.push({ det: d, star: best[2], err: Math.sqrt(bd) }); }
    }
    return { inliers: matches.length, matches, inField: proj.length };
  }

  function refine(R, cam, dets, verifyStars, tolPx) {
    let sc = scoreHypothesis(R, cam, dets, verifyStars, tolPx);
    let bestCam = Object.assign({}, cam);
    let bestR = R;
    for (let iter = 0; iter < 4; iter++) {
      if (sc.matches.length < 4) break;
      // melhora orientação com todos os acertos
      const cams = sc.matches.map((m) => pixelToCam(m.det.x, m.det.y, bestCam));
      const skys = sc.matches.map((m) => m.star.v);
      bestR = bestRotation(cams, skys);
      // ajuste fino de focal e distorção (busca em grade pequena)
      let bestErr = Infinity; let pick = bestCam;
      for (const fs of [0.97, 0.985, 1, 1.015, 1.03]) {
        for (const k1 of [bestCam.k1 - 0.04, bestCam.k1 - 0.02, bestCam.k1, bestCam.k1 + 0.02, bestCam.k1 + 0.04]) {
          const c2 = Object.assign({}, bestCam, { f: bestCam.f * fs, k1 });
          const cs = sc.matches.map((m) => pixelToCam(m.det.x, m.det.y, c2));
          const R2 = bestRotation(cs, skys);
          let err = 0;
          sc.matches.forEach((m) => { const p = camToPixel(mulT(R2, m.star.v), c2); err += p ? Math.min(tolPx * tolPx * 4, (p[0] - m.det.x) ** 2 + (p[1] - m.det.y) ** 2) : tolPx * tolPx * 4; });
          if (err < bestErr) { bestErr = err; pick = c2; bestR = R2; }
        }
      }
      bestCam = pick;
      const sc2 = scoreHypothesis(bestR, bestCam, dets, verifyStars, tolPx);
      if (sc2.inliers < sc.inliers) break;
      sc = sc2;
    }
    const rms = sc.matches.length ? Math.sqrt(sc.matches.reduce((a, m) => a + m.err * m.err, 0) / sc.matches.length) : null;
    return { R: bestR, cam: bestCam, score: sc, rms };
  }

  // ---------- busca ----------

  /**
   * Resolve a orientação. focal35 (mm equivalente) pode ser null: aí o motor
   * testa uma faixa de lentes. Retorna null se não achar com confiança.
   */
  async function solveDetections(dets, w, h, focal35, onProgress, budgetMs) {
    const deadline = Date.now() + (budgetMs || 60000);
    const late = () => Date.now() > deadline;
    const cat = catalog();
    const verifyStars = cat.stars.filter((s) => s.mag <= 4.6);
    const tolPx = Math.max(4, 0.005 * Math.max(w, h));
    // sem focal: menos triângulos e só as estrelas mais brilhantes (busca mais larga, cada passo mais barato)
    const nTri = Math.min(focal35 ? 14 : 9, dets.length);
    const triDets = dets.slice(0, nTri);
    const verifyDets = dets.slice(0, 80);
    const grid = makeGrid(verifyDets, tolPx);
    const quickStars = cat.stars.filter((s) => s.mag <= 3.6);

    // focais a testar (mm equivalentes em 35mm, lado maior = 36mm)
    let focals;
    if (focal35) focals = [focal35, focal35 * 0.94, focal35 * 1.06, focal35 * 0.88, focal35 * 1.12];
    // sem focal conhecida: lentes comuns de Via Láctea primeiro, depois o resto da faixa
    else focals = [14, 20, 24, 16, 18, 28, 12, 35, 22, 15, 26, 30, 40, 50, 13, 17, 19, 21, 32, 45, 60];
    const tol = focal35 ? 0.035 : 0.045;

    let best = null;
    for (let fi = 0; fi < focals.length; fi++) {
      const f35 = focals[fi];
      const cam = { f: (f35 / 36) * Math.max(w, h), cx: w / 2, cy: h / 2, k1: 0, w, h };
      const diag = 2 * Math.atan(Math.hypot(w, h) / 2 / cam.f);
      const idx = pairIndex(focal35 ? 400 : 160, 150 * D2R);
      const camVecs = triDets.map((d) => pixelToCam(d.x, d.y, cam));
      let tested = 0;

      for (let a = 0; a < nTri && !(best && best.strong) && !late(); a++) {
        for (let b = a + 1; b < nTri && !(best && best.strong); b++) {
          for (let c = b + 1; c < nTri && !(best && best.strong); c++) {
            const va = camVecs[a]; const vb = camVecs[b]; const vc = camVecs[c];
            const sab = angle(va, vb); const sbc = angle(vb, vc); const sca = angle(vc, va);
            if (Math.min(sab, sbc, sca) < 3 * D2R || Math.max(sab, sbc, sca) > diag) continue;
            const chir = Math.sign(dot(cross(va, vb), vc));
            // pares do catálogo com ângulo ≈ sab
            const lo = lowerBound(idx.pairs, sab * (1 - tol), (p) => p[0]);
            for (let k = lo; k < idx.pairs.length && idx.pairs[k][0] <= sab * (1 + tol); k++) {
              const [, i0, j0] = idx.pairs[k];
              for (const [i, j] of [[i0, j0], [j0, i0]]) {
                const ni = idx.nbrs[i];
                const lo2 = lowerBound(ni, sca * (1 - tol), (p) => p[0]);
                for (let m = lo2; m < ni.length && ni[m][0] <= sca * (1 + tol); m++) {
                  const kk = ni[m][1];
                  if (kk === j) continue;
                  const sJK = angle(idx.list[j].v, idx.list[kk].v);
                  if (Math.abs(sJK - sbc) > sbc * tol) continue;
                  const wa = idx.list[i].v; const wb = idx.list[j].v; const wc = idx.list[kk].v;
                  if (Math.sign(dot(cross(wa, wb), wc)) !== chir) continue;
                  tested++;
                  const R = bestRotation([va, vb, vc], [wa, wb, wc]);
                  if (quickCount(R, cam, grid, quickStars, tolPx * 1.5) < 6) continue;
                  const sc = scoreHypothesis(R, cam, verifyDets, verifyStars, tolPx);
                  if (sc.inliers >= 6 && (!best || sc.inliers > best.score.inliers)) {
                    best = { R, cam: Object.assign({}, cam), score: sc, f35 };
                    // forte o bastante pra parar cedo
                    if (sc.inliers >= 12 && sc.inliers >= 0.25 * Math.min(verifyDets.length, sc.inField)) best.strong = true;
                  }
                }
              }
            }
            if (tested > 20000) { tested = 0; await new Promise((r) => setTimeout(r, 0)); }
          }
        }
      }
      if (onProgress) onProgress((fi + 1) / focals.length, best);
      await new Promise((r) => setTimeout(r, 0));
      if ((best && best.strong) || late()) break;
    }
    if (!best) return null;
    const ref = refine(best.R, best.cam, verifyDets, verifyStars, tolPx);
    // confiança: acertos suficientes e erro baixo
    const inl = ref.score.inliers;
    // exige acertos suficientes E que as estrelas mais brilhantes da foto estejam entre eles
    const top = new Set(verifyDets.slice(0, 20));
    const topHits = ref.score.matches.filter((m) => top.has(m.det)).length;
    if (inl < 12 || topHits < 6 || (ref.rms != null && ref.rms > tolPx)) return null;
    return {
      R: ref.R, f: ref.cam.f, cx: ref.cam.cx, cy: ref.cam.cy, k1: ref.cam.k1, w, h,
      f35: (ref.cam.f / Math.max(w, h)) * 36,
      matched: inl, rms: ref.rms, detected: dets.length,
      center: vec2radec(mul(ref.R, [0, 0, 1])),
    };
  }

  /**
   * Resolve uma foto. Para panorâmicas, analisa só o miolo (onde a projeção
   * é mais parecida com uma lente comum) e marca o resultado como parcial.
   */
  async function solvePhoto(blob, opts, onStatus) {
    const status = onStatus || (() => {});
    status('Lendo a foto…');
    const probe = await loadImage(blob);
    const W = probe.img.naturalWidth; const H = probe.img.naturalHeight;
    if (typeof blob !== 'string') URL.revokeObjectURL(probe.url);
    const pano = opts.pano || W / H > 2.2 || H / W > 2.2;
    // tentativas, em ordem. Se a primeira falha, o motor tenta sozinho:
    // imagem inteira sem focal (foto recortada/redimensionada) e pedaços só de céu
    // (panorâmica montada, chão ocupando muito da foto).
    const R = (x, y, w, h) => ({ x: Math.round(x * W), y: Math.round(y * H), w: Math.round(w * W), h: Math.round(h * H) });
    const skyCrops = W >= H
      ? [R(0.3, 0, 0.4, 0.75), R(0.05, 0, 0.45, 0.75), R(0.5, 0, 0.45, 0.75), R(0.15, 0.05, 0.7, 0.6)]
      : [R(0.15, 0.1, 0.7, 0.4), R(0, 0, 1, 0.6), R(0.15, 0.3, 0.7, 0.35), R(0.1, 0, 0.8, 0.45)];
    // cada tentativa tem limite de tempo; as que mais funcionam vêm primeiro
    const attempts = [];
    if (!pano) attempts.push({ crop: null, f: opts.focal35 || null, ms: 15000 });
    attempts.push({ crop: skyCrops[0], f: null, ms: 15000 });
    if (!pano && opts.focal35) attempts.push({ crop: null, f: null, ms: 15000 });
    skyCrops.slice(1).forEach((c) => attempts.push({ crop: c, f: null, ms: 12000 }));
    const crops = attempts.map((t) => t.crop);
    let lastDetected = 0;
    for (let i = 0; i < crops.length; i++) {
      const g = await imageToGray(blob, crops[i]);
      status(i > 0 ? `Tentando de outro jeito (${i + 1}/${crops.length}): ${attempts[i].crop ? 'só um pedaço do céu' : 'sem usar a lente informada'}…` : 'Procurando estrelas…');
      await new Promise((r) => setTimeout(r, 0));
      const dets = detectStars(g.gray, g.w, g.h);
      lastDetected = Math.max(lastDetected, dets.length);
      if (dets.length < 10) continue;
      status(`${dets.length} estrelas encontradas. Comparando com o catálogo…`);
      const useF = attempts[i].f;
      const sol = await solveDetections(dets, g.w, g.h, useF, (p) => status(`Comparando com o catálogo… ${Math.round(p * 100)}%`), attempts[i].ms);
      if (!sol) continue;
      return {
        ok: true,
        solution: Object.assign(sol, {
          imgW: W, imgH: H, scale: g.scale, crop: g.crop, partial: !!crops[i], version: 1,
          solvedAt: new Date().toISOString(),
        }),
      };
    }
    return { ok: false, reason: lastDetected < 10 ? 'poucas-estrelas' : 'sem-match', detected: lastDetected };
  }

  /** Pixel na imagem ORIGINAL a partir de um vetor do céu. */
  function projectToImage(sol, skyVec) {
    const p = project(sol, skyVec);
    if (!p) return null;
    return [sol.crop.x + p[0] / sol.scale, sol.crop.y + p[1] / sol.scale];
  }

  return { radec2vec, vec2radec, detectStars, solveDetections, solvePhoto, project, projectToImage, bestRotation, camToPixel, pixelToCam, mulT, mul };
})();
