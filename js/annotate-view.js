/**
 * SkyAnnotate - marca os objetos numa foto de céu profundo do S30, sem servidor:
 *  1. detecta as estrelas da foto e casa com o Tycho-2/APASS (VizieR) em volta do alvo
 *     (o mesmo reconhecimento de campo da Fotometria; acha escala, giro e espelho);
 *  2. busca no VizieR todos os objetos NGC/IC do campo (NGC 2000.0) e junta com o
 *     catálogo do app (nomes em português, tamanhos do OpenNGC) e as estrelas com nome;
 *  3. desenha por cima: contorno e nome de cada objeto, estrelas, norte/leste e escala.
 *
 * Rota: #/annotate/<id da foto>. A solução fica guardada (localStorage) e o Insta
 * também pode usar pra escrever os nomes na imagem.
 */
window.SkyAnnotate = (function () {
  const D2R = Math.PI / 180;
  const STORE = 's30-annot';
  const S30_SCALE = 3.99;   // ″/px no sensor do S30 (IMX662 2,9 µm, 150 mm)
  const S30_LONG = 1920;    // lado maior da imagem nativa
  const AN = 1600;          // lado maior da imagem de análise
  const VIZ = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?';
  const PH = () => window.Photometry;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const nf = (v, d) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: d || 0, minimumFractionDigits: d || 0 });

  // ---------- guardado ----------
  function loadAll() { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } }
  function keyOf(p) { return String(p.uid || p.id); }
  function saved(p) { const s = loadAll()[keyOf(p)]; return s && s.v === 2 ? s : null; }
  function keep(p, sol) {
    const all = loadAll(); all[keyOf(p)] = sol;
    const keys = Object.keys(all); if (keys.length > 300) delete all[keys[0]];
    localStorage.setItem(STORE, JSON.stringify(all));
  }

  // ---------- coordenadas ----------
  function parseRa(s) {
    if (typeof s === 'number') return s;
    const m = /(\d+)\s*h\s*(\d+)\s*m\s*([\d.]+)?/i.exec(String(s || ''));
    return m ? (Number(m[1]) + Number(m[2]) / 60 + Number(m[3] || 0) / 3600) * 15 : null;
  }
  function parseDec(s) {
    if (typeof s === 'number') return s;
    const m = /([+\-−]?)(\d+)\s*°\s*(\d+)?\s*[′']?\s*([\d.]+)?/.exec(String(s || ''));
    if (!m) return null;
    const v = Number(m[2]) + Number(m[3] || 0) / 60 + Number(m[4] || 0) / 3600;
    return /[-−]/.test(m[1]) ? -v : v;
  }
  function sexaRa(deg) { const h = ((deg / 15) % 24 + 24) % 24; const hh = Math.floor(h); const mm = Math.floor((h - hh) * 60); const ss = Math.round(((h - hh) * 60 - mm) * 60); return `${hh}h ${String(mm).padStart(2, '0')}m ${String(ss % 60).padStart(2, '0')}s`; }
  function sexaDec(deg) { const s = deg < 0 ? '−' : '+'; const a = Math.abs(deg); const d = Math.floor(a); const m = Math.floor((a - d) * 60); const ss = Math.round(((a - d) * 60 - m) * 60); return `${s}${d}° ${String(m).padStart(2, '0')}′ ${String(ss % 60).padStart(2, '0')}″`; }

  /** Inverso do plano tangente (″ → RA/Dec). */
  function untangent(ra0, dec0, xi, eta) {
    const x = xi / 3600 * D2R; const y = eta / 3600 * D2R; const d0 = dec0 * D2R;
    const den = Math.cos(d0) - y * Math.sin(d0);
    const ra = ra0 + Math.atan2(x, den) / D2R;
    const dec = Math.atan2(Math.sin(d0) + y * Math.cos(d0), Math.hypot(x, den)) / D2R;
    return [(ra + 360) % 360, dec];
  }

  // ---------- resolver a foto ----------

  function headNum(head, keys) { if (!head) return null; for (const k of keys) { const v = Number(head[k]); if (head[k] != null && Number.isFinite(v)) return v; } return null; }

  /** Dicas: centro (alvo ou cabeçalho FITS) e escala esperada pro tamanho desta imagem. */
  function hints(p, obj, imgW, imgH) {
    const head = p.fits || null;
    let ra = headNum(head, ['CRVAL1', 'RA', 'OBJCTRA_DEG']); let dec = headNum(head, ['CRVAL2', 'DEC']);
    if (ra == null && obj) { ra = parseRa(obj.ra); dec = parseDec(obj.dec); }
    if (ra == null && obj && window.DSOCatalog) {
      const id = String(obj.catalog || obj.id || '').replace(/\s/g, '').toUpperCase();
      const hit = window.DSOCatalog.find((r) => r[0] === id || (r[7] && 'M' + r[7] === id));
      if (hit) { ra = hit[2]; dec = hit[3]; }
    }
    let native = S30_SCALE; let nativeLong = S30_LONG;
    const fl = headNum(head, ['FOCALLEN']); const pz = headNum(head, ['XPIXSZ', 'PIXSIZE1']);
    const cd = headNum(head, ['CDELT2', 'CD2_2']);
    if (cd) native = Math.abs(cd) * 3600; else if (fl && pz) native = 206.265 * pz / fl;
    const n1 = headNum(head, ['NAXIS1']); const n2 = headNum(head, ['NAXIS2']);
    if (n1 && n2) nativeLong = Math.max(n1, n2);
    return { ra, dec, scale: native * nativeLong / Math.max(imgW, imgH) };
  }

  async function analysisImage(p) {
    const blob = p.blob instanceof Blob ? p.blob : null;
    if (!blob) throw new Error('A foto não está neste aparelho.');
    const bmp = await createImageBitmap(blob);
    const W = bmp.width; const H = bmp.height; const k = Math.min(1, AN / Math.max(W, H));
    const w = Math.round(W * k); const h = Math.round(H * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const d = g.getImageData(0, 0, w, h).data; const L = new Float32Array(w * h);
    for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = 0.3 * d[j] + 0.55 * d[j + 1] + 0.15 * d[j + 2];
    return { L, w, h, W, H, k };
  }

  /**
   * Resolve a foto. onStep(texto) mostra o andamento.
   * → { v, ra0, dec0, H:{a,b,mir,tx,ty}, k, W, H, n, center:[ra,dec], scale (″/px na foto original), rot, fovW, fovH }
   */
  async function solve(p, obj, onStep) {
    const step = onStep || (() => {});
    step('Lendo a foto…');
    const im = await analysisImage(p);
    const hint = hints(p, obj, im.W, im.H);
    if (hint.ra == null) throw new Error('Não sei para onde o S30 apontou: este alvo não tem coordenadas.');
    step('Procurando as estrelas…');
    const { dets } = PH().detect(im.L, im.w, im.h, 250);
    if (dets.length < 10) throw new Error(`Achei só ${dets.length} estrelas na foto: pouco pra reconhecer o campo.`);
    // a foto pode ser recortada, reduzida ou um mosaico: tenta escalas em volta da esperada
    const base = hint.scale / im.k; // ″/px na imagem de análise
    // (recortes deixam a escala menor que a do quadro inteiro; mosaicos, maior)
    const tries = [1, 0.72, 0.52, 1.4, 0.37, 1.95, 0.27, 2.7];
    let best = null;
    for (let i = 0; i < tries.length; i++) {
      const sc = base * tries[i];
      step(`Reconhecendo o campo de estrelas… (${i + 1}/${tries.length})`);
      const half = Math.hypot(im.w, im.h) / 2 * sc / 3600;
      const radius = Math.min(3, half * 1.15 + 0.25);
      let cat;
      try { cat = await PH().fetchCatalog(hint.ra, hint.dec, radius, 12.5); } catch (e) { throw new Error('Sem acesso ao catálogo de estrelas (precisa de internet).'); }
      if (cat.length < 10) continue;
      await new Promise((r) => setTimeout(r, 0));
      const sol = PH().matchField(dets, cat, hint.ra, hint.dec, sc, im.w, im.h, null, { tol: 0.2, quick: true });
      if (sol && (!best || sol.n > best.n)) best = Object.assign({ sc }, sol);
      if (best && best.n >= 15) break;
    }
    if (!best || best.n < 8) throw new Error('Não consegui reconhecer o campo de estrelas desta foto. Pode ser muita nebulosa, nuvem, ou a foto não estar centrada no alvo.');
    const Hm = best.H;
    const toSky = (x, y) => { // pixel de análise → RA/Dec
      const u = x - Hm.tx; const v = y - Hm.ty; const den = Hm.a * Hm.a + Hm.b * Hm.b;
      let xi = (Hm.a * u + Hm.b * v) / den; const eta = (-Hm.b * u + Hm.a * v) / den;
      if (Hm.mir) xi = -xi;
      return untangent(hint.ra, hint.dec, xi, eta);
    };
    const center = toSky(im.w / 2, im.h / 2);
    const scaleOrig = best.scale * im.k; // ″/px na foto original
    // giro: direção do norte na imagem (graus, 0 = pra cima, sentido horário)
    const pN = best.project(center[0], center[1] + 0.05); const pC = best.project(center[0], center[1]);
    const rot = (Math.atan2(pN[0] - pC[0], -(pN[1] - pC[1])) / D2R + 360) % 360;
    const sol = { v: 2, ra0: hint.ra, dec0: hint.dec, H: Hm, k: im.k, W: im.W, Hh: im.H, n: best.n, center, scale: scaleOrig, rot, mirrored: !!Hm.mir, fovW: im.W * scaleOrig / 60, fovH: im.H * scaleOrig / 60, at: Date.now() };
    keep(p, sol);
    return sol;
  }

  /** Projeção RA/Dec → pixel da foto ORIGINAL. */
  function projector(sol) {
    return (ra, dec) => {
      const [xi0, eta] = PH().tangent(sol.ra0, sol.dec0, ra, dec);
      const xi = sol.H.mir ? -xi0 : xi0;
      return [(sol.H.a * xi - sol.H.b * eta + sol.H.tx) / sol.k, (sol.H.b * xi + sol.H.a * eta + sol.H.ty) / sol.k];
    };
  }

  // ---------- o que tem no campo ----------

  const TYPE_PT = { G: 'Galáxia', Gx: 'Galáxia', GGroup: 'Grupo de galáxias', GPair: 'Par de galáxias', OC: 'Aglomerado aberto', OCl: 'Aglomerado aberto', Gb: 'Aglomerado globular', GCl: 'Aglomerado globular', Nb: 'Nebulosa', Neb: 'Nebulosa', HII: 'Nebulosa de emissão', EmN: 'Nebulosa de emissão', RfN: 'Nebulosa de reflexão', Pl: 'Nebulosa planetária', PN: 'Nebulosa planetária', SNR: 'Remanescente de supernova', 'C+N': 'Aglomerado com nebulosa', 'Cl+N': 'Aglomerado com nebulosa', DrkN: 'Nebulosa escura', '*Ass': 'Associação de estrelas', Ast: 'Asterismo', '*': 'Estrela' };
  const isGalaxy = (t) => /^G/.test(t || '') && t !== 'Gb' && t !== 'GCl';

  async function ngc2000(ra, dec, radius) {
    const url = VIZ + '-source=VII/118/ngc2000&-c=' + encodeURIComponent(ra.toFixed(4) + ' ' + (dec >= 0 ? '+' : '') + dec.toFixed(4)) + '&-c.r=' + radius.toFixed(2) + '&-c.u=deg&-out=Name,RAB2000,DEB2000,Type,size,mag&-out.max=400';
    const r = await fetch(url); if (!r.ok) return [];
    const out = [];
    (await r.text()).split('\n').forEach((l) => {
      if (!l || l[0] === '#' || /^(Name|-|\s+")/.test(l)) return;
      const c = l.split('\t'); if (c.length < 4) return;
      const rm = /(\d+)\s+([\d.]+)/.exec(c[1]); const dm = /([+-])(\d+)\s+([\d.]+)/.exec(c[2]);
      if (!rm || !dm) return;
      const name = c[0].trim(); if (!name) return;
      out.push({
        id: (/^I/.test(name) ? 'IC' + name.slice(1) : 'NGC' + name).replace(/\s/g, ''),
        ra: (Number(rm[1]) + Number(rm[2]) / 60) * 15,
        dec: (dm[1] === '-' ? -1 : 1) * (Number(dm[2]) + Number(dm[3]) / 60),
        type: c[3].trim(), size: parseFloat(c[4]) || 0, mag: parseFloat(c[5]),
      });
    });
    return out;
  }

  /** Objetos (e estrelas com nome) dentro da foto. */
  async function objectsIn(sol, appObjects) {
    const proj = projector(sol);
    const inside = (x, y, m) => x > -m && y > -m && x < sol.W + m && y < sol.Hh + m;
    const radius = Math.hypot(sol.fovW, sol.fovH) / 2 / 60 * 1.05;
    const list = new Map();
    const add = (o) => {
      const [x, y] = proj(o.ra, o.dec);
      const rpx = (o.size || 0) * 60 / 2 / sol.scale;
      if (!inside(x, y, Math.max(20, rpx * 0.6))) return;
      const prev = list.get(o.id);
      list.set(o.id, Object.assign({}, prev || {}, o, { x, y, rpx }, prev && prev.label ? { label: prev.label } : {}));
    };
    let ngc = [];
    try { ngc = await ngc2000(sol.center[0], sol.center[1], radius); } catch (e) { /* segue com o catálogo do app */ }
    ngc.forEach(add);
    // OpenNGC (posições e tamanhos melhores, Messier, nomes comuns)
    (window.DSOCatalog || []).forEach((r) => {
      if (Math.abs(r[3] - sol.center[1]) > radius + 1) return;
      const o = { id: r[0], ra: r[2], dec: r[3], type: r[1], size: r[5] || 0, mag: r[6], messier: r[7] || 0, common: r[9] || '' };
      if (PH().angDist(o.ra, o.dec, sol.center[0], sol.center[1]) > radius) return;
      add(o);
    });
    // nomes em português dos alvos do app
    (appObjects || []).forEach((a) => {
      const ra = parseRa(a.ra); const dec = parseDec(a.dec); if (ra == null || dec == null) return;
      const id = String(a.catalog || '').replace(/\s/g, '').toUpperCase();
      for (const o of list.values()) {
        if (o.id.toUpperCase() === id || (o.messier && 'M' + o.messier === id)) { o.pt = a.commonName; o.mine = a.id; }
      }
    });
    const objs = [...list.values()].map((o) => {
      const code = o.messier ? 'M' + o.messier : o.id.replace(/^(NGC|IC)/, '$1 ');
      o.code = code; o.label = o.pt ? `${code} · ${o.pt}` : o.common ? `${code} · ${o.common}` : code;
      o.typePt = TYPE_PT[o.type] || (isGalaxy(o.type) ? 'Galáxia' : 'Objeto');
      return o;
    }).filter((o) => o.type !== '*' && o.type !== '-' && o.type !== 'D*' && o.type !== '***');
    // importância: Messier / alvo do app / grande / brilhante primeiro
    objs.sort((a, b) => (b.messier ? 3 : 0) + (b.pt ? 2 : 0) + Math.min(2, (b.size || 0) / 20) - ((a.messier ? 3 : 0) + (a.pt ? 2 : 0) + Math.min(2, (a.size || 0) / 20)) || (a.mag || 99) - (b.mag || 99));
    // estrelas com nome próprio
    const stars = [];
    const SD = window.SkyData;
    if (SD && SD.STARS) SD.STARS.forEach(([ra, dec, mag, hip]) => {
      if (mag > 6.5 || !SD.NAMES[hip]) return;
      if (Math.abs(dec - sol.center[1]) > radius + 0.5 || PH().angDist(ra, dec, sol.center[0], sol.center[1]) > radius) return;
      const [x, y] = proj(ra, dec); if (inside(x, y, 0)) stars.push({ name: SD.NAMES[hip], mag, x, y });
    });
    return { objs, stars };
  }

  // ---------- desenho ----------

  /** SVG no tamanho da foto original (viewBox em pixels). layers: {obj, stars, grid} */
  function svg(sol, data, layers) {
    const W = sol.W; const H = sol.Hh; const s = Math.max(W, H) / 1600; // espessura/letra proporcional
    const fs = 30 * s; const lw = 2.4 * s;
    const parts = [];
    if (layers.obj) {
      data.objs.forEach((o, i) => {
        const big = i < 6 || o.messier || o.pt;
        const r = Math.max(14 * s, o.rpx);
        const col = o.pt || o.messier ? '#ffd166' : isGalaxy(o.type) ? '#9ad0ff' : '#b8f0c0';
        parts.push(`<circle cx="${o.x.toFixed(1)}" cy="${o.y.toFixed(1)}" r="${r.toFixed(1)}" fill="none" stroke="${col}" stroke-width="${lw}" stroke-dasharray="${r > 120 * s ? `${8 * s} ${6 * s}` : 'none'}" opacity=".85"/>`);
        const lx = Math.min(W - 10 * s, Math.max(10 * s, o.x + r * 0.72 + 6 * s)); const ly = Math.min(H - 10 * s, Math.max(fs, o.y - r * 0.72 - 6 * s));
        const anchor = lx > W * 0.78 ? 'end' : 'start';
        parts.push(`<text x="${(anchor === 'end' ? o.x - r * 0.72 - 6 * s : lx).toFixed(1)}" y="${ly.toFixed(1)}" font-size="${(big ? fs : fs * 0.8).toFixed(1)}" font-weight="${big ? 700 : 500}" fill="${col}" text-anchor="${anchor}" stroke="#000" stroke-width="${(4 * s).toFixed(1)}" paint-order="stroke">${esc(big ? o.label : o.code)}</text>`);
      });
    }
    if (layers.stars) {
      data.stars.forEach((st) => {
        parts.push(`<circle cx="${st.x.toFixed(1)}" cy="${st.y.toFixed(1)}" r="${(10 * s).toFixed(1)}" fill="none" stroke="#fff" stroke-width="${(1.4 * s).toFixed(1)}" opacity=".8"/>`);
        parts.push(`<text x="${(st.x + 14 * s).toFixed(1)}" y="${(st.y + 6 * s).toFixed(1)}" font-size="${(fs * 0.85).toFixed(1)}" fill="#fff" stroke="#000" stroke-width="${(3.5 * s).toFixed(1)}" paint-order="stroke">${esc(st.name)}</text>`);
      });
    }
    if (layers.grid) {
      // bússola (N e L) e barra de escala no canto
      const proj = projector(sol);
      const cx = W - 110 * s; const cy = H - 120 * s; const len = 70 * s;
      const [x0, y0] = proj(sol.center[0], sol.center[1]);
      const [xn, yn] = proj(sol.center[0], sol.center[1] + 0.1); const [xe, ye] = proj(sol.center[0] + 0.1 / Math.cos(sol.center[1] * D2R), sol.center[1]);
      const un = [(xn - x0), (yn - y0)]; const ln = Math.hypot(...un); const ue = [(xe - x0), (ye - y0)]; const le = Math.hypot(...ue);
      const arrow = (u, l, lab) => { const x = cx + u[0] / l * len; const y = cy + u[1] / l * len; return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#fff" stroke-width="${lw}"/><text x="${(cx + u[0] / l * (len + 18 * s)).toFixed(1)}" y="${(cy + u[1] / l * (len + 18 * s) + 7 * s).toFixed(1)}" font-size="${fs}" font-weight="700" fill="#fff" text-anchor="middle" stroke="#000" stroke-width="${(3.5 * s).toFixed(1)}" paint-order="stroke">${lab}</text>`; };
      parts.push(arrow(un, ln, 'N') + arrow(ue, le, 'L'));
      const arcmin = sol.fovW > 40 ? 10 : 5; const bar = arcmin * 60 / sol.scale;
      parts.push(`<line x1="${40 * s}" y1="${H - 50 * s}" x2="${40 * s + bar}" y2="${H - 50 * s}" stroke="#fff" stroke-width="${3 * s}"/><text x="${40 * s}" y="${H - 62 * s}" font-size="${fs * 0.9}" fill="#fff" stroke="#000" stroke-width="${(3.5 * s).toFixed(1)}" paint-order="stroke">${arcmin}′</text>`);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" font-family="Space Grotesk, system-ui, sans-serif">${parts.join('')}</svg>`;
  }

  // ---------- tela ----------

  let layers = { obj: true, stars: true, grid: true };
  let token = 0; let heroUrl = null;

  function render(root, ctx, photoId) {
    const my = ++token;
    const byObj = ctx.getPhotosByObject(); let p = null; let obj = null;
    for (const o of ctx.getObjects()) { const hit = (byObj[o.id] || []).find((x) => String(x.id) === String(photoId)); if (hit) { p = hit; obj = o; break; } }
    if (!p) { location.hash = '#/'; return; }
    if (heroUrl) URL.revokeObjectURL(heroUrl);
    heroUrl = p.blob instanceof Blob ? URL.createObjectURL(p.blob) : p.thumbUrl;
    root.innerHTML = `
      <div class="detail-view an-view">
        <button class="detail-back" id="btn-back">← ${esc(obj.commonName)}</button>
        <h1 class="detail-title__name" style="margin-bottom:6px;">🏷 O que tem nesta foto</h1>
        <p class="ph-lead">O app reconhece as estrelas da foto, descobre exatamente para onde o S30 apontou e marca as galáxias, nebulosas e aglomerados do campo — inclusive os que você nem sabia que tinha pegado.</p>
        <div class="an-stage"><img src="${heroUrl}" alt="" id="an-img"><div class="an-ov" id="an-ov"></div></div>
        <div class="an-bar">
          <label><input type="checkbox" data-an="obj" ${layers.obj ? 'checked' : ''}> Objetos</label>
          <label><input type="checkbox" data-an="stars" ${layers.stars ? 'checked' : ''}> Estrelas com nome</label>
          <label><input type="checkbox" data-an="grid" ${layers.grid ? 'checked' : ''}> Norte e escala</label>
          <button class="btn-secondary pv-inline" id="an-dl" disabled>⬇ Baixar anotada</button>
          <button class="btn-secondary pv-inline" id="an-insta" disabled>📱 Levar pro Insta</button>
          <button class="btn-secondary pv-inline" id="an-redo">↺ Refazer</button>
        </div>
        <div id="an-status" class="panel"><p class="hint">Começando…</p></div>
        <div id="an-list"></div>
      </div>`;
    root.querySelector('#btn-back').addEventListener('click', () => { history.back(); });
    const status = (h) => { if (my === token) root.querySelector('#an-status').innerHTML = h; };
    let sol = saved(p); let data = null;
    const draw = () => { const ov = root.querySelector('#an-ov'); if (ov && sol && data) ov.innerHTML = svg(sol, data, layers); };
    root.querySelectorAll('[data-an]').forEach((c) => c.addEventListener('change', () => { layers[c.dataset.an] = c.checked; draw(); }));
    const showList = () => {
      const o = data.objs;
      status(`<div class="data-grid">
        <div class="data-row"><span class="data-row__label">Centro da foto</span><span class="data-row__leader"></span><span class="data-row__value">AR ${sexaRa(sol.center[0])} · Dec ${sexaDec(sol.center[1])}</span></div>
        <div class="data-row"><span class="data-row__label">Campo</span><span class="data-row__leader"></span><span class="data-row__value">${nf(sol.fovW, 0)}′ × ${nf(sol.fovH, 0)}′ (${nf(sol.fovW / 60, 2)}° × ${nf(sol.fovH / 60, 2)}°)</span></div>
        <div class="data-row"><span class="data-row__label">Escala</span><span class="data-row__leader"></span><span class="data-row__value">${nf(sol.scale, 2)}″ por pixel</span></div>
        <div class="data-row"><span class="data-row__label">Norte</span><span class="data-row__leader"></span><span class="data-row__value">${nf(sol.rot, 0)}° ${sol.rot < 10 || sol.rot > 350 ? '(pra cima)' : 'girado no sentido horário'}${sol.mirrored ? ' · imagem espelhada' : ''}</span></div>
        <div class="data-row"><span class="data-row__label">Estrelas casadas</span><span class="data-row__leader"></span><span class="data-row__value">${sol.n}</span></div>
      </div>`);
      root.querySelector('#an-list').innerHTML = o.length ? `<div class="panel"><div class="panel__title">${o.length} ${o.length === 1 ? 'objeto' : 'objetos'} no campo</div><div class="an-objs">${o.map((x) => `
        <div class="an-obj"><b>${esc(x.code)}</b>${x.pt || x.common ? ' · ' + esc(x.pt || x.common) : ''}<span class="pv-muted"> · ${esc(x.typePt)}${x.size ? ' · ' + nf(x.size, x.size < 10 ? 1 : 0) + '′' : ''}${Number.isFinite(x.mag) ? ' · mag ' + nf(x.mag, 1) : ''}</span></div>`).join('')}</div>
        <p class="hint">Fontes: NGC 2000.0 e OpenNGC (via VizieR), estrelas Tycho-2/APASS. Objetos muito fracos podem estar no campo sem aparecer na foto.</p></div>` : '<div class="panel"><p class="hint">Nenhum objeto NGC/IC catalogado neste campo além das estrelas.</p></div>';
      root.querySelector('#an-dl').disabled = false; root.querySelector('#an-insta').disabled = false;
    };
    const run = async (force) => {
      try {
        if (!sol || force) sol = await solve(p, obj, (t) => status(`<p class="hint">⏳ ${esc(t)}</p>`));
        status('<p class="hint">⏳ Buscando os objetos do campo…</p>');
        data = await objectsIn(sol, ctx.getObjects());
        if (my !== token) return;
        draw(); showList();
      } catch (e) {
        status(`<p class="hint">⚠️ ${esc(e && e.message ? e.message : e)}</p>`);
      }
    };
    root.querySelector('#an-redo').addEventListener('click', () => { root.querySelector('#an-ov').innerHTML = ''; run(true); });
    root.querySelector('#an-insta').addEventListener('click', () => { location.hash = '#/insta/' + p.id; });
    root.querySelector('#an-dl').addEventListener('click', async () => {
      const im = root.querySelector('#an-img');
      const cv = await window.MoonMineral.composite(im, svg(sol, data, layers), sol.W, sol.Hh, 4096);
      cv.toBlob((b) => {
        const url = URL.createObjectURL(b); const a = document.createElement('a');
        a.href = url; a.download = `${String(obj.catalog || obj.commonName).replace(/[^\w\-]+/g, '_')}_anotada.jpg`; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }, 'image/jpeg', 0.93);
    });
    run(false);
  }

  return { render, solve, saved, objectsIn, projector, svg, parseRa, parseDec };
})();
