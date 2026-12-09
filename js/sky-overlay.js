/**
 * SkyOverlay - desenha o céu por cima de uma foto já resolvida pelo SkySolver:
 * constelações, nomes de estrelas, objetos de céu profundo, planetas/Lua,
 * horizonte com pontos cardeais e o plano/centro da Via Láctea.
 * Gera um <svg> no tamanho da imagem original (viewBox = pixels da foto).
 */
window.SkyOverlay = (function () {
  const D2R = Math.PI / 180;
  const LAYERS = [
    { id: 'const', label: 'Constelações' },
    { id: 'stars', label: 'Estrelas' },
    { id: 'dso', label: 'Nebulosas e galáxias' },
    { id: 'planets', label: 'Planetas e Lua' },
    { id: 'horizon', label: 'Horizonte' },
    { id: 'galaxy', label: 'Centro da Via Láctea' },
  ];
  const DEFAULT_ON = { const: true, stars: true, dso: true, planets: true, horizon: false, galaxy: true };

  // objetos marcantes em grande-angular (além do catálogo do app)
  const WIDE_DSO = [
    { name: 'Grande Nuvem de Magalhães', ra: 80.89, dec: -69.76, big: true },
    { name: 'Pequena Nuvem de Magalhães', ra: 13.16, dec: -72.80, big: true },
    { name: 'Saco de Carvão', ra: 192.5, dec: -62.5, big: true },
    { name: 'Nebulosa de Carina', ra: 161.27, dec: -59.87 },
    { name: 'Ômega Centauri', ra: 201.70, dec: -47.48 },
    { name: '47 Tucanae', ra: 6.02, dec: -72.08 },
    { name: 'Rho Ophiuchi', ra: 246.4, dec: -23.45 },
    { name: 'Nebulosa da Lagoa (M8)', ra: 270.90, dec: -24.38 },
    { name: 'Nuvem estelar de Sagitário (M24)', ra: 274.25, dec: -18.55 },
    { name: 'Aglomerado de Ptolomeu (M7)', ra: 268.46, dec: -34.79 },
    { name: 'Aglomerado da Borboleta (M6)', ra: 265.08, dec: -32.25 },
    { name: 'Plêiades (M45)', ra: 56.75, dec: 24.12 },
    { name: 'Galáxia de Andrômeda (M31)', ra: 10.68, dec: 41.27 },
    { name: 'Nebulosa de Órion (M42)', ra: 83.82, dec: -5.39 },
    { name: 'Joia (NGC 4755)', ra: 193.4, dec: -60.33 },
    { name: 'Nebulosa Pata de Gato / Lagosta', ra: 261.5, dec: -35.3 },
  ];
  const PLANETS = [
    ['Moon', 'Lua'], ['Mercury', 'Mercúrio'], ['Venus', 'Vênus'], ['Mars', 'Marte'],
    ['Jupiter', 'Júpiter'], ['Saturn', 'Saturno'],
  ];
  // matriz galáctico → equatorial J2000 (transposta da eq→gal)
  const G2E = [
    [-0.0548755604, 0.4941094279, -0.8676661490],
    [-0.8734370902, -0.4448296300, -0.1980763734],
    [-0.4838350155, 0.7469822445, 0.4559837762],
  ];

  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

  function getLayers() {
    try { return Object.assign({}, DEFAULT_ON, JSON.parse(localStorage.getItem('s30-sky-layers') || '{}')); } catch (e) { return Object.assign({}, DEFAULT_ON); }
  }
  function setLayer(id, on) {
    const l = getLayers(); l[id] = on;
    localStorage.setItem('s30-sky-layers', JSON.stringify(l));
  }

  /** Horário UTC da foto: usa o fuso gravado pela câmera quando existe, mais o ajuste manual. */
  function photoTime(p) {
    const x = p.exifRaw || {};
    let t;
    if (x.localDateTime && x.utcOffset && /^[+-]\d{2}:?\d{2}$/.test(x.utcOffset)) {
      const off = x.utcOffset.length === 5 ? x.utcOffset.slice(0, 3) + ':' + x.utcOffset.slice(3) : x.utcOffset;
      t = new Date(x.localDateTime + off);
    } else t = new Date(p.captureDate);
    return new Date(t.getTime() + (p.timeShiftMin || 0) * 60000);
  }

  /** alt/az (graus, az a partir do Norte pro Leste) → vetor J2000 aproximado. */
  function altAzToVec(alt, az, lstDeg, latDeg) {
    const a = alt * D2R; const A = az * D2R; const phi = latDeg * D2R;
    const sinDec = Math.sin(a) * Math.sin(phi) + Math.cos(a) * Math.cos(phi) * Math.cos(A);
    const dec = Math.asin(sinDec);
    const ha = Math.atan2(-Math.sin(A) * Math.cos(a), Math.cos(phi) * Math.sin(a) - Math.sin(phi) * Math.cos(a) * Math.cos(A));
    return window.SkySolver.radec2vec(lstDeg - ha / D2R, dec / D2R);
  }

  function galToVec(l, b) {
    const L = l * D2R; const B = b * D2R;
    const g = [Math.cos(B) * Math.cos(L), Math.cos(B) * Math.sin(L), Math.sin(B)];
    return [0, 1, 2].map((r) => G2E[r][0] * g[0] + G2E[r][1] * g[1] + G2E[r][2] * g[2]);
  }

  /**
   * Monta o SVG. ctx = { photo, place } (place com lat/lon, pra horizonte e planetas).
   */
  function buildSvg(sol, ctx, layers) {
    const S = window.SkySolver;
    const W = sol.imgW; const H = sol.imgH;
    const u = Math.max(W, H) / 800; // unidade de desenho
    const proj = (v) => S.projectToImage(sol, v);
    // região válida: imagem inteira, ou o miolo ampliado em panorâmicas
    const box = sol.partial
      ? { x0: sol.crop.x - sol.crop.w * 0.15, y0: sol.crop.y - sol.crop.h * 0.15, x1: sol.crop.x + sol.crop.w * 1.15, y1: sol.crop.y + sol.crop.h * 1.15 }
      : { x0: 0, y0: 0, x1: W, y1: H };
    const inBox = (p, m) => p && p[0] >= box.x0 - (m || 0) && p[1] >= box.y0 - (m || 0) && p[0] <= box.x1 + (m || 0) && p[1] <= box.y1 + (m || 0);
    const out = [];

    // polilinha no céu, subdividida (lente distorce), cortada fora da área
    function skyPath(vecs, steps) {
      let d = ''; let pen = false;
      for (let i = 0; i < vecs.length; i++) {
        const seg = [];
        if (i === 0) seg.push(vecs[0]);
        else {
          const a = vecs[i - 1]; const b = vecs[i];
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const v = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
            const n = Math.hypot(v[0], v[1], v[2]);
            seg.push([v[0] / n, v[1] / n, v[2] / n]);
          }
        }
        for (const v of seg) {
          const p = proj(v);
          if (inBox(p, 300 * u)) { d += `${pen ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`; pen = true; } else pen = false;
        }
      }
      return d;
    }

    const label = (p, text, cls, dx, dy, anchor) => `<text x="${(p[0] + (dx || 0)).toFixed(1)}" y="${(p[1] + (dy || 0)).toFixed(1)}" class="${cls}" text-anchor="${anchor || 'start'}">${esc(text)}</text>`;

    // --- Via Láctea: equador galáctico e centro ---
    if (layers.galaxy) {
      const pts = []; for (let l = 0; l <= 360; l += 4) pts.push(galToVec(l, 0));
      const d = skyPath(pts, 3);
      if (d) out.push(`<path d="${d}" class="so-gal"/>`);
      const gc = proj(galToVec(0, 0));
      if (inBox(gc)) out.push(`<circle cx="${gc[0]}" cy="${gc[1]}" r="${9 * u}" class="so-gc"/>${label(gc, 'Centro da Via Láctea', 'so-t so-t--gc', 13 * u, -10 * u)}`);
    }

    // --- constelações ---
    if (layers.const) {
      Object.values(window.SkyData.CONSTELLATIONS).forEach((c) => {
        if (!c.l) return;
        let any = false;
        c.l.forEach((seg) => {
          const d = skyPath(seg.map((p) => S.radec2vec(p[0], p[1])), 4);
          if (d) { out.push(`<path d="${d}" class="so-line"/>`); any = true; }
        });
        const p = proj(S.radec2vec(c.p[0], c.p[1]));
        if (any && inBox(p, -20 * u)) out.push(label(p, c.n.toUpperCase(), 'so-t so-t--const', 0, 0, 'middle'));
      });
    }

    // --- estrelas com nome ---
    if (layers.stars) {
      window.SkyData.STARS.forEach((s) => {
        const name = window.SkyData.NAMES[s[3]];
        if (!name || s[2] > 2.6) return;
        const p = proj(S.radec2vec(s[0], s[1]));
        if (!inBox(p, -5 * u)) return;
        out.push(`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${7 * u}" class="so-star"/>${label(p, name, 'so-t so-t--star', 10 * u, 4 * u)}`);
      });
    }

    // --- céu profundo ---
    if (layers.dso) {
      const seen = [];
      const add = (name, ra, dec, big) => {
        const p = proj(S.radec2vec(ra, dec));
        if (!inBox(p, -5 * u)) return;
        if (seen.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 18 * u)) return;
        seen.push(p);
        out.push(`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${(big ? 16 : 9) * u}" class="so-dso"/>${label(p, name, 'so-t so-t--dso', (big ? 19 : 12) * u, 4 * u)}`);
      };
      WIDE_DSO.forEach((o) => add(o.name, o.ra, o.dec, o.big));
      if (window.Catalog && window.Planner) {
        window.Catalog.SEED.forEach((o) => {
          if (o.type === 'planeta' || o.type === 'paisagem') return;
          if (!(o.magnitude != null && o.magnitude <= 6.5) && !(o.sizeArcmin >= 30)) return;
          const ra = window.Planner.parseRA(o.ra); const dec = window.Planner.parseDec(o.dec);
          if (ra == null || dec == null) return;
          add(o.catalog && o.catalog !== '—' ? `${o.commonName} (${o.catalog})` : o.commonName, ra * 15, dec, false);
        });
      }
    }

    const place = ctx.place;
    const when = photoTime(ctx.photo);

    // --- planetas e Lua ---
    if (layers.planets && window.Astronomy) {
      const obs = place ? new Astronomy.Observer(place.lat, place.lon, place.elevation || 0) : new Astronomy.Observer(0, 0, 0);
      PLANETS.forEach(([body, name]) => {
        try {
          const eq = Astronomy.Equator(body, when, obs, false, true);
          const p = proj(S.radec2vec(eq.ra * 15, eq.dec));
          if (!inBox(p, -5 * u)) return;
          out.push(`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${(body === 'Moon' ? 20 : 10) * u}" class="so-planet"/>${label(p, name, 'so-t so-t--planet', (body === 'Moon' ? 24 : 14) * u, 5 * u)}`);
        } catch (e) { /* corpo indisponível */ }
      });
    }

    // --- horizonte e pontos cardeais ---
    if (layers.horizon && place && window.Astronomy) {
      const lst = (Astronomy.SiderealTime(when) * 15 + place.lon + 360) % 360;
      const pts = []; for (let az = 0; az <= 360; az += 3) pts.push(altAzToVec(0, az, lst, place.lat));
      const d = skyPath(pts, 3);
      if (d) out.push(`<path d="${d}" class="so-hor"/>`);
      [['N', 0], ['NE', 45], ['L', 90], ['SE', 135], ['S', 180], ['SO', 225], ['O', 270], ['NO', 315]].forEach(([n, az]) => {
        const p = proj(altAzToVec(2.5, az, lst, place.lat));
        if (inBox(p)) out.push(label(p, n, 'so-t so-t--card', 0, 0, 'middle'));
      });
    }

    return `<svg class="sky-overlay" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" style="--u:${u}">
      <style>
        .so-line{stroke:rgba(120,200,255,.55);stroke-width:${1.6 * u};fill:none;stroke-linecap:round}
        .so-gal{stroke:rgba(255,214,150,.35);stroke-width:${1.4 * u};stroke-dasharray:${8 * u} ${8 * u};fill:none}
        .so-gc{fill:none;stroke:rgba(255,200,120,.9);stroke-width:${2 * u}}
        .so-hor{stroke:rgba(140,255,170,.7);stroke-width:${2 * u};fill:none}
        .so-star{fill:none;stroke:rgba(255,255,255,.75);stroke-width:${1.4 * u}}
        .so-dso{fill:none;stroke:rgba(255,140,200,.85);stroke-width:${1.5 * u};stroke-dasharray:${4 * u} ${3 * u}}
        .so-planet{fill:none;stroke:rgba(255,230,120,.95);stroke-width:${2 * u}}
        .so-t{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;paint-order:stroke;stroke:rgba(0,0,0,.65);stroke-width:${3 * u}px;stroke-linejoin:round}
        .so-t--const{font-size:${15 * u}px;letter-spacing:${2 * u}px;fill:rgba(150,210,255,.85);font-weight:600}
        .so-t--star{font-size:${13 * u}px;fill:rgba(255,255,255,.9)}
        .so-t--dso{font-size:${12 * u}px;fill:rgba(255,170,215,.95)}
        .so-t--planet{font-size:${14 * u}px;fill:rgba(255,232,140,1);font-weight:600}
        .so-t--gc{font-size:${13 * u}px;fill:rgba(255,210,150,1);font-weight:600}
        .so-t--card{font-size:${20 * u}px;fill:rgba(160,255,185,.95);font-weight:700}
      </style>
      ${out.join('')}
    </svg>`;
  }

  /** Nome da constelação mais perto do centro da foto. */
  function centerConstellation(sol) {
    const v = window.SkySolver.radec2vec(sol.center[0], sol.center[1]);
    let best = null; let bd = 9;
    Object.values(window.SkyData.CONSTELLATIONS).forEach((c) => {
      const w = window.SkySolver.radec2vec(c.p[0], c.p[1]);
      const d = Math.acos(Math.max(-1, Math.min(1, v[0] * w[0] + v[1] * w[1] + v[2] * w[2])));
      if (d < bd) { bd = d; best = c.n; }
    });
    return best;
  }

  /** Foto + camadas num JPEG (pra baixar/compartilhar). */
  async function renderToBlob(imgUrl, svgString, maxSide) {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = imgUrl; });
    const scale = Math.min(1, (maxSide || 4096) / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale); const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const svg = svgString.replace('<svg ', `<svg width="${w}" height="${h}" `);
    const svgUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const ov = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = svgUrl; });
      ctx.drawImage(ov, 0, 0, w, h);
    } finally { URL.revokeObjectURL(svgUrl); }
    return new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
  }

  return { LAYERS, getLayers, setLayer, buildSvg, photoTime, centerConstellation, renderToBlob };
})();
