/**
 * SunView - página "Sol" (hoje pela NOAA, próximas datas, suas fotos) e ficha de cada foto do Sol:
 * o Sol no instante, por que a cor muda, regiões ativas do dia, como a SDO viu, ciclo solar, card.
 */
window.SunView = (function () {
  const S = () => window.Solar;
  let photos = [];
  let heroUrl = null;
  const EARTH_MSH = 42; // disco da Terra em milionésimos do hemisfério solar

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  const nf = (v, d) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
  const fmtTime = (d) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  function fmtDate(d, withTime) {
    if (!d) return '—';
    const day = new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
    return withTime ? `${day} · ${fmtTime(d)}` : day;
  }
  const row = (k, v) => `<div class="data-row"><span class="data-row__label">${k}</span><span class="data-row__leader"></span><span class="data-row__value">${v}</span></div>`;
  const signDeg = (v) => `${v >= 0 ? '+' : '−'}${nf(Math.abs(v), 1)}°`;

  function setPhotos(list) { photos = (list || []).slice().sort((a, b) => new Date(b.captureDate) - new Date(a.captureDate)); }

  function placeFor(p) {
    const MW = window.MilkyWay;
    const pl = MW && p.placeId ? MW.placeOf(p) : null;
    if (pl) return pl;
    const all = window.Locations ? window.Locations.getAll() : [];
    const byName = p.location ? all.find((l) => l.name === p.location) : null;
    if (byName) return byName;
    const x = p.exifRaw || {};
    if (Number.isFinite(x.gpsLat) && Number.isFinite(x.gpsLon)) return { name: 'GPS da foto', lat: x.gpsLat, lon: x.gpsLon, elevation: x.gpsAlt || 0 };
    return window.Locations ? window.Locations.getActive() : null;
  }
  function timeKnown(p) { const x = p.exifRaw || {}; return !!(p.timeSet || x.localDateTime || x.dateTimeOriginal || (p.originalMeta && p.fits)); }

  // ---------- ciclo solar ----------

  function cycleSvg(cy, markDate) {
    const W = 680; const H = 190; const pl = 34; const pr = 10; const pt = 12; const pb = 24;
    const all = cy.observed.concat(cy.predicted.filter((p) => p.t > cy.observed[cy.observed.length - 1].t));
    const t2x = (t) => { const [y, m] = t.split('-').map(Number); return y + (m - 0.5) / 12; };
    const x0 = t2x(all[0].t); const x1 = t2x(all[all.length - 1].t);
    const vmax = Math.max(...cy.observed.map((r) => r.ssn), ...cy.predicted.map((r) => r.ssn || 0)) * 1.05;
    const X = (x) => pl + ((x - x0) / (x1 - x0)) * (W - pl - pr);
    const Y = (v) => pt + (1 - v / vmax) * (H - pt - pb);
    const line = (arr, key) => arr.filter((r) => r[key] != null).map((r, i) => `${i ? 'L' : 'M'}${X(t2x(r.t)).toFixed(1)},${Y(r[key]).toFixed(1)}`).join(' ');
    const bars = cy.observed.map((r) => `<rect x="${(X(t2x(r.t)) - 1.2).toFixed(1)}" y="${Y(r.ssn).toFixed(1)}" width="2.4" height="${(H - pb - Y(r.ssn)).toFixed(1)}" class="sn-cyc__bar"/>`).join('');
    const years = []; for (let y = Math.ceil(x0); y <= x1; y += 2) years.push(y);
    let mark = '';
    if (markDate) {
      const d = new Date(markDate); const mx = X(d.getUTCFullYear() + (d.getUTCMonth() + 0.5) / 12);
      if (mx >= pl && mx <= W - pr) mark = `<line x1="${mx}" x2="${mx}" y1="${pt}" y2="${H - pb}" class="sn-cyc__mark"/><text x="${mx + 4}" y="${pt + 10}" class="sn-cyc__marktxt">sua foto</text>`;
    }
    return `<svg viewBox="0 0 ${W} ${H}" class="sn-cyc" role="img" aria-label="Ciclo solar">
      ${bars}
      <path d="${line(cy.observed, 'smooth')}" class="sn-cyc__smooth"/>
      <path d="${line(cy.predicted, 'ssn')}" class="sn-cyc__pred"/>
      ${years.map((y) => `<text x="${X(y)}" y="${H - 6}" class="sn-cyc__tick" text-anchor="middle">${y}</text>`).join('')}
      ${[50, 100, 150, 200].filter((v) => v < vmax).map((v) => `<text x="${pl - 4}" y="${Y(v) + 3}" class="sn-cyc__tick" text-anchor="end">${v}</text>`).join('')}
      ${mark}
    </svg>`;
  }

  function loadCycle(box, markDate) {
    S().cycle().then((cy) => {
      const last = cy.observed[cy.observed.length - 1];
      const peak = cy.observed.filter((r) => r.t >= '2019-12').reduce((a, b) => (b.ssn > a.ssn ? b : a));
      box.innerHTML = `${cycleSvg(cy, markDate)}
        <p class="hint">Barras: número de manchas de cada mês (índice internacional). Linha: média suavizada. Tracejado: previsão da NOAA. Ciclo 25 começou em dez/2019; o mês mais alto até agora foi ${peak.t.split('-').reverse().join('/')} (${nf(peak.ssn)}). Último mês: ${nf(last.ssn)}.</p>`;
    }).catch(() => { box.innerHTML = '<p class="hint">Não consegui baixar o ciclo solar da NOAA (precisa de internet).</p>'; });
  }

  // ---------- regiões ----------

  function regionsTable(data) {
    if (!data || !data.regions.length) return '';
    return `
      <div class="sn-regions">
        ${data.regions.map((r) => `
          <div class="sn-region">
            <div class="sn-region__head"><strong>AR ${r.region}</strong><span>${esc(r.location)}</span></div>
            <div class="sn-region__row">${r.area ? `Área ${nf(r.area)} MSH · ≈ ${nf(Math.max(0.1, r.area / EARTH_MSH), r.area / EARTH_MSH < 3 ? 1 : 0)}× o disco da Terra` : 'Área pequena'}${r.spots ? ` · ${r.spots} mancha${r.spots > 1 ? 's' : ''}` : ''}</div>
            <div class="sn-region__row">Classe ${esc(r.spotClass || '—')}${r.magClass ? ` · magnética ${esc(r.magClass)}: ${esc(S().magText(r.magClass))}` : ''}</div>
            ${r.c || r.m || r.x ? `<div class="sn-region__row sn-region__fl">Erupções no dia: ${[r.x ? `${r.x} X` : '', r.m ? `${r.m} M` : '', r.c ? `${r.c} C` : ''].filter(Boolean).join(', ')}</div>` : ''}
          </div>`).join('')}
      </div>
      <p class="hint">MSH = milionésimos do hemisfério do Sol. Erupções: C (fraca) &lt; M (média) &lt; X (forte). Fonte: NOAA SWPC, dia ${data.date.split('-').reverse().join('/')} (UTC).</p>`;
  }

  // ---------- página Sol ----------

  function cardHtml(p) {
    const n = p.sunRegions && p.sunRegions.regions ? p.sunRegions.regions.length : null;
    return `
      <article class="mw-card mn-card sn-card" tabindex="0" role="button" data-photo-id="${p.id}">
        <div class="mw-card__frame mn-card__frame">${p.thumbUrl ? `<img src="${p.thumbUrl}" alt="" loading="lazy" />` : '<div class="mw-card__empty">sem imagem</div>'}</div>
        <div class="mw-card__info">
          <div class="mw-card__place">${fmtDate(p.captureDate)}</div>
          <div class="mw-card__meta">${n != null ? `${n} ${n === 1 ? 'região' : 'regiões'} ativa${n === 1 ? '' : 's'}` : 'Sol'}</div>
        </div>
      </article>`;
  }

  function renderHome(root, ctx) {
    const aps = S().nextApsides(new Date());
    const ars = new Set(); photos.forEach((p) => (p.sunRegions && p.sunRegions.regions || []).forEach((r) => ars.add(r.region)));
    root.innerHTML = `
      <div class="detail-view mw-view mn-view sn-view">
        <button class="detail-back" id="btn-back">← Voltar ao catálogo</button>
        <div class="mw-head">
          <h1 class="detail-title__name">☀️ Sol</h1>
          <button class="btn-primary" id="sn-add">+ Foto do Sol</button>
        </div>
        <div class="sn-safety">⚠ Nunca aponte o S30 (nem binóculo, câmera ou o olho) pro Sol sem o filtro solar encaixado.</div>
        ${photos.length ? `<div class="mw-stats">
          <div class="mw-stat"><span>Fotos</span><strong>${photos.length}</strong></div>
          <div class="mw-stat"><span>Regiões fotografadas</span><strong>${ars.size}</strong></div>
        </div>` : ''}
        ${window.Lucky ? window.Lucky.panelHtml('sun') : ''}
        <div class="mn-today">
          <div class="panel">
            <div class="panel__title">Hoje, pela NOAA</div>
            <div id="sn-today"><p class="hint">Carregando…</p></div>
          </div>
          <div class="panel">
            <div class="panel__title">O Sol agora (SDO)</div>
            <img class="sn-sdo-now" src="${S().sdoUrl(new Date(Date.now() - 3 * 3600000), 'hmi', 480)}" alt="Sol hoje pela sonda SDO" loading="lazy">
            <div class="data-grid" style="margin-top:10px">${aps.map((a) => row(a.kind, `${fmtDate(a.date)} · ${nf(a.distKm / 1e6, 2)} mi km`)).join('')}</div>
          </div>
        </div>
        <div class="panel">
          <div class="panel__title">Ciclo solar</div>
          <div id="sn-cycle"><p class="hint">Carregando…</p></div>
        </div>
        ${ars.size ? `<div class="panel"><div class="panel__title">Regiões ativas que você fotografou</div><div class="mn-album__grid">${[...ars].sort((a, b) => a - b).map((n) => `<span class="mn-feat mn-feat--term"><span class="mn-feat__mark">★</span>AR ${n}</span>`).join('')}</div></div>` : ''}
        ${photos.length ? `<div class="mw-grid">${photos.map(cardHtml).join('')}</div>` : '<div class="panel mw-empty"><p>Nenhuma foto do Sol ainda. Envie a primeira: o app calcula distância, inclinação do eixo e altura do Sol na hora, e busca as regiões ativas do dia na NOAA.</p></div>'}
      </div>`;
    root.querySelector('#btn-back').addEventListener('click', () => { location.hash = '#/'; });
    root.querySelector('#sn-add').addEventListener('click', ctx.onAddPhoto);
    root.querySelectorAll('.sn-card').forEach((el) => {
      const open = () => ctx.onOpenPhoto(Number(el.dataset.photoId));
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    });
    loadCycle(root.querySelector('#sn-cycle'), null);
    if (window.Lucky) window.Lucky.wire(root, 'sun');
    const today = root.querySelector('#sn-today');
    Promise.all([S().latestRegions().catch(() => null), S().recentFlares().catch(() => [])]).then(([reg, fl]) => {
      const big = fl.slice(0, 4);
      today.innerHTML = `
        ${reg ? `<div class="sn-today__big">${reg.regions.length} <span>regiões ativas numeradas</span></div>
          <div class="mn-album__grid">${reg.regions.map((r) => `<span class="mn-feat mn-feat--seen" title="${esc(S().magText(r.magClass))}">AR ${r.region} · ${esc(r.location)}${/D|G/.test(r.magClass || '') ? ' ⚡' : ''}</span>`).join('')}</div>` : '<p class="hint">Sem dados de regiões agora.</p>'}
        ${big.length ? `<div class="data-grid" style="margin-top:12px">${big.map((f) => row(`Erupção ${esc(f.max_class)}`, fmtDate(f.max_time, true))).join('')}</div>` : ''}
        <p class="hint">⚡ = região magneticamente complexa (pode soltar erupções fortes).</p>`;
    });
  }

  // ---------- ficha ----------

  /** SDO recortada no disco: luz visível justa no limbo; ultravioleta com folga pras protuberâncias. */
  function sdoCrop(when, kind, st) {
    const diam = (st && st.diamArcmin ? st.diamArcmin : 32) * 60;
    return S().sdoUrl(when, kind, 640, diam * (kind === 'hmi' ? 1.01 : 1.12));
  }

  function loadImage(src) {
    return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
  }

  /** Acha o disco solar: pixels claros bem acima do fundo → centro e raio (pela área e pela caixa). */
  function findDisc(im) {
    const W0 = im.naturalWidth; const H0 = im.naturalHeight;
    const k = Math.min(1, 900 / Math.max(W0, H0));
    const w = Math.round(W0 * k); const h = Math.round(H0 * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const L = new Float32Array(w * h);
    for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = (d[j] + d[j + 1] + d[j + 2]) / 3;
    const s = Array.from(L.filter((_, i) => i % 7 === 0)).sort((a, b) => a - b);
    const bg = s[Math.floor(s.length * 0.05)]; const top = s[Math.floor(s.length * 0.995)];
    if (top - bg < 20) return null;
    const t = bg + 0.2 * (top - bg);
    let n = 0; let sx = 0; let sy = 0; let x0 = w; let x1 = 0; let y0 = h; let y1 = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (L[y * w + x] <= t) continue;
      n++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (n < 200) return null;
    const rArea = Math.sqrt(n / Math.PI); const rBox = Math.max(x1 - x0, y1 - y0) / 2;
    const r = Math.max(rArea, Math.min(rBox, rArea * 1.15)); // manchas tiram um pouco de área; caixa limita
    let cx = sx / n; let cy = sy / n;
    if (rBox <= rArea * 1.15) { cx = (x0 + x1) / 2; cy = (y0 + y1) / 2; } // disco inteiro: centro pela caixa (manchas não puxam)
    return { cx: cx / k, cy: cy / k, r: r / k };
  }

  /**
   * Recorta o disco num quadrado redondo. mono: tira o escurecimento do limbo (divide pelo perfil
   * radial) e estica o contraste — as manchas e fáculas aparecem bem melhor.
   */
  function cropDisc(im, disc, mono) {
    const S2 = 720; const R = disc.r * 1.015;
    const c = document.createElement('canvas'); c.width = S2; c.height = S2;
    const g = c.getContext('2d', { willReadFrequently: !!mono });
    g.save(); g.beginPath(); g.arc(S2 / 2, S2 / 2, S2 / 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#000'; g.fillRect(0, 0, S2, S2);
    g.imageSmoothingQuality = 'high';
    g.drawImage(im, disc.cx - R, disc.cy - R, 2 * R, 2 * R, 0, 0, S2, S2);
    g.restore();
    if (!mono) return c;
    const id = g.getImageData(0, 0, S2, S2); const d = id.data; const c0 = S2 / 2; const rr = (S2 / 2) / 1.015;
    const NB = 90; const bins = Array.from({ length: NB }, () => []);
    const Y = new Float32Array(S2 * S2);
    for (let y = 0; y < S2; y++) for (let x = 0; x < S2; x++) {
      const i = y * S2 + x; const j = i * 4;
      Y[i] = 0.25 * d[j] + 0.55 * d[j + 1] + 0.2 * d[j + 2];
      const q = Math.hypot(x + 0.5 - c0, y + 0.5 - c0) / rr;
      if (q < 0.985 && (x + y) % 3 === 0) bins[Math.min(NB - 1, Math.floor(q * NB))].push(Y[i]);
    }
    // perfil radial pela mediana alta (as manchas não puxam pra baixo)
    const prof = bins.map((b) => { if (!b.length) return 0; b.sort((a, b2) => a - b2); return b[Math.floor(b.length * 0.6)]; });
    for (let i = 1; i < NB; i++) if (!prof[i]) prof[i] = prof[i - 1];
    for (let y = 0; y < S2; y++) for (let x = 0; x < S2; x++) {
      const i = y * S2 + x; const j = i * 4;
      const q = Math.hypot(x + 0.5 - c0, y + 0.5 - c0) / rr;
      let v = 0;
      if (q < 1) {
        const f = Math.min(NB - 1, q * NB); const a = Math.floor(f); const b = Math.min(NB - 1, a + 1);
        const base = prof[a] + (prof[b] - prof[a]) * (f - a);
        const flat = base > 1 ? Y[i] / base : 0;          // ~1 na fotosfera, < 1 nas manchas
        v = Math.max(0, Math.min(1, (flat - 0.45) / (1.12 - 0.45)));
        v = Math.pow(v, 1.15) * 255;
        if (q > 0.97) v *= Math.max(0, (1 - q) / 0.03);  // borda suave
      }
      d[j] = v; d[j + 1] = v; d[j + 2] = v;
    }
    g.putImageData(id, 0, 0);
    return c;
  }

  // ---------- regiões ativas marcadas nas imagens ----------

  /** Posição de uma região no disco (unidades de raio; norte pra cima, oeste à direita) no instante "when". */
  function regionXY(r, when, st, dataDate) {
    const D = Math.PI / 180;
    const t0 = Date.parse(dataDate + 'T00:00:00Z') + 864e5; // a NOAA dá a posição às 24h UTC do dia
    const days = (new Date(when).getTime() - t0) / 864e5;
    const lat = r.lat * D;
    const west = (-r.lon + (13.45 - 2.3 * Math.sin(lat) ** 2) * days) * D; // NOAA: longitude negativa = oeste
    const b0 = (st.B0 || 0) * D;
    const vis = Math.cos(lat) * Math.cos(b0) * Math.cos(west) + Math.sin(lat) * Math.sin(b0);
    return { x: Math.cos(lat) * Math.sin(west), y: Math.sin(lat) * Math.cos(b0) - Math.cos(lat) * Math.sin(b0) * Math.cos(west), vis };
  }

  /** Rótulos "AR 1234" sobre um disco: pts em unidades de raio (y pra cima), rPct = raio do disco em % da imagem. */
  function labelsSvg(pts, rPct) {
    const c = 50;
    return `<svg class="sn-ar" viewBox="0 0 100 100" preserveAspectRatio="none">${pts.map((p) => {
      const x = c + p.x * rPct; const y = c - p.y * rPct;
      const right = x < 62;
      return `<circle cx="${x}" cy="${y}" r="2.6" fill="none" stroke="#ffd166" stroke-width=".45"/>
        <text x="${right ? x + 3.4 : x - 3.4}" y="${y + 1.2}" text-anchor="${right ? 'start' : 'end'}" font-size="3.6" fill="#ffd166" stroke="#000" stroke-width=".55" paint-order="stroke">${p.label}</text>`;
    }).join('')}</svg>`;
  }

  /** Manchas na sua foto (recorte P&B achatado, 720 px): centroides em unidades de raio (y pra cima) e área. */
  function findSpots(cv) {
    const S2 = cv.width; const d = cv.getContext('2d').getImageData(0, 0, S2, S2).data;
    const c0 = S2 / 2; const rr = (S2 / 2) / 1.015;
    const dark = new Uint8Array(S2 * S2);
    for (let y = 0; y < S2; y++) for (let x = 0; x < S2; x++) {
      const q = Math.hypot(x + 0.5 - c0, y + 0.5 - c0) / rr;
      if (q < 0.95 && d[(y * S2 + x) * 4] < 150) dark[y * S2 + x] = 1;
    }
    const seen = new Uint8Array(S2 * S2); const spots = [];
    for (let i = 0; i < dark.length; i++) {
      if (!dark[i] || seen[i]) continue;
      const st = [i]; seen[i] = 1; let n = 0; let sx = 0; let sy = 0;
      while (st.length) {
        const k = st.pop(); const x = k % S2; const y = (k / S2) | 0; n++; sx += x; sy += y;
        for (const nb of [k - 1, k + 1, k - S2, k + S2]) if (nb >= 0 && nb < dark.length && dark[nb] && !seen[nb]) { seen[nb] = 1; st.push(nb); }
      }
      if (n >= 3) spots.push({ x: (sx / n + 0.5 - c0) / rr, y: -(sy / n + 0.5 - c0) / rr, a: n });
    }
    // junta manchas vizinhas (uma região tem várias)
    spots.sort((a, b) => b.a - a.a);
    const groups = [];
    spots.forEach((sp) => {
      const g = groups.find((q) => Math.hypot(q.x - sp.x, q.y - sp.y) < 0.13);
      if (g) { const t = g.a + sp.a; g.x = (g.x * g.a + sp.x * sp.a) / t; g.y = (g.y * g.a + sp.y * sp.a) / t; g.a = t; } else groups.push(Object.assign({}, sp));
    });
    return groups.filter((g) => g.a >= 5).slice(0, 25);
  }

  /** Acha giro (e espelho) da sua foto casando as manchas com as regiões da NOAA. */
  function fitOrientation(spots, regs) {
    const usable = regs.filter((r) => r.vis > 0.15);
    if (usable.length < 2 || !spots.length) return null;
    const D = Math.PI / 180;
    const cost = (th, mir) => {
      const c = Math.cos(th * D); const s = Math.sin(th * D);
      let tot = 0; let hit = 0;
      usable.forEach((r) => {
        const x0 = mir ? -r.x : r.x;
        const x = c * x0 - s * r.y; const y = s * x0 + c * r.y;
        let best = Infinity;
        spots.forEach((sp) => { const d = Math.hypot(sp.x - x, sp.y - y); if (d < best) best = d; });
        const w = Math.max(0.3, Math.sqrt(r.area || 30) / 10);
        tot += w * Math.min(best, 0.15) ** 2; if (best < 0.06) hit++;
      });
      return { tot, hit };
    };
    const res = [];
    for (const mir of [false, true]) for (let th = 0; th < 360; th += 1) { const r = cost(th, mir); res.push({ th, mir, tot: r.tot, hit: r.hit }); }
    res.sort((a, b) => a.tot - b.tot);
    const best = res[0];
    const rival = res.find((r) => r.mir !== best.mir || Math.min(Math.abs(r.th - best.th), 360 - Math.abs(r.th - best.th)) > 12);
    const ok = best.hit >= 2 && best.hit >= Math.ceil(usable.length * 0.6) && rival && rival.tot > best.tot * 1.8 + 0.001;
    return { th: best.th, mir: best.mir, hit: best.hit, n: usable.length, ok };
  }

  function renderPhoto(root, p, ctx) {
    if (heroUrl) { URL.revokeObjectURL(heroUrl); heroUrl = null; }
    if (p.blob instanceof Blob) heroUrl = URL.createObjectURL(p.blob);
    const img = heroUrl || p.thumbUrl;
    const when = new Date(p.captureDate);
    const place = placeFor(p);
    const st = S().state(when, place);
    const known = timeKnown(p);
    const pad = (n) => String(n).padStart(2, '0');
    const ageDays = (Date.now() - when) / 86400000;
    const x = p.exifRaw || {};
    const tech = [];
    const cam = [x.cameraMake, x.cameraModel].filter(Boolean).join(' ');
    if (cam) tech.push(['Equipamento', esc(cam)]);
    const nFr = p.frames || p.framesStacked; const spf = p.secondsPerFrame || x.exposureTimeSeconds;
    if (nFr) tech.push(['Quadros', spf ? `${nFr} × ${nf(spf, spf < 1 ? 4 : 1)} s` : String(nFr)]);
    if (p.gain != null && p.gain !== '') tech.push(['Ganho', String(p.gain)]);
    const filt = p.filter || (p.fits && p.fits.FILTER);
    if (filt) tech.push(['Filtro', esc(filt)]);
    if (p.originalMeta) tech.push(['Arquivo original', esc(p.originalMeta.fileName) + (p.originalMeta.sizeMB ? ` · ${nf(p.originalMeta.sizeMB, 1)} MB` : '')]);

    root.innerHTML = `
      <div class="detail-view mw-view mn-view sn-view sn-photo">
        <button class="detail-back" id="btn-back">← Sol</button>
        <div class="mn-hero">${img ? `<div class="mw-stage mn-stage" id="sn-stage"><img src="${img}" alt="" id="sn-hero-img"><div class="mw-stage__ov" id="sn-ov"></div></div>` : '<div class="mw-hero__empty">Sem imagem neste aparelho</div>'}</div>

        <div class="mw-title">
          <div>
            <div class="mw-title__kicker">Sol · rotação de Carrington ${st.carrington}</div>
            <h1>${fmtDate(when, known)}</h1>
            <div class="mw-title__sub">${place ? esc(place.name) : ''}</div>
          </div>
          <div class="mw-title__actions">
            ${img ? '<button class="btn-secondary" id="sn-card-btn">📱 Card 4:5</button>' : ''}
            <button class="btn-secondary" id="sn-edit">✏ Editar</button>
            <button class="btn-secondary" id="sn-delete">Excluir</button>
          </div>
        </div>

        <div class="mw-chips">
          <span class="mw-chip">📏 ${nf(st.distKm / 1e6, 2)} mi km</span>
          <span class="mw-chip">⌀ ${nf(st.diamArcmin, 1)}′</span>
          ${st.alt != null ? `<span class="mw-chip">⤴ ${nf(st.alt)}° de altura</span>` : ''}
          <span class="mw-chip" id="sn-chip-regions">☀ regiões: …</span>
        </div>

        ${!known ? `
          <div class="panel mn-time">
            <div><strong>Qual era o horário da foto?</strong> Sem a hora, a altura do Sol e a cor ficam aproximadas.</div>
            <div class="mn-time__row"><input type="time" id="sn-time" value="${pad(when.getHours())}:${pad(when.getMinutes())}"><button class="btn-primary" id="sn-time-save">Salvar horário</button></div>
          </div>` : ''}

        ${window.Lucky ? window.Lucky.panelHtml('sun') : ''}

        <div class="mw-cols">
          <div class="panel">
            <div class="panel__title">O Sol neste instante</div>
            <div class="data-grid">
              ${row('Distância', `${nf(st.distKm)} km`)}
              ${row('Na órbita', st.distPct < 25 ? 'perto do periélio (jan.)' : st.distPct > 75 ? 'perto do afélio (jul.)' : 'entre periélio e afélio')}
              ${row('Tamanho aparente', `${nf(st.diamArcmin, 1)}′`)}
              ${row('Eixo (P)', signDeg(st.P))}
              ${row('Centro do disco (B0)', `${signDeg(st.B0)} de latitude`)}
              ${row('Longitude central (L0)', `${nf(st.L0, 1)}°`)}
              ${row('Rotação de Carrington', String(st.carrington))}
              ${st.alt != null ? row('Altura / direção', `${nf(st.alt, 1)}° · ${nf(st.az)}°`) : ''}
              ${st.alt == null ? row('Altura no céu', 'informe o local da foto em ✏ Editar') : ''}
              ${st.airmass ? row('Massa de ar', `${nf(st.airmass, 1)}× a do zênite`) : ''}
            </div>
            <p class="hint">P: quanto o eixo de rotação do Sol está inclinado em relação ao norte do céu. B0: qual polo está mais virado pra nós (${st.B0 >= 0 ? 'o norte' : 'o sul'}, agora). Carrington: número da volta do Sol desde 1853 (~27 dias cada).</p>
          </div>
          <div class="mw-side">
            ${st.color ? `<div class="panel sn-color sn-color--${st.color.cls}"><div class="panel__title">Por que essa cor</div><p>${esc(st.color.txt)}</p>${st.airmass ? `<p class="hint">A luz atravessou ${nf(st.airmass, 1)}× mais ar do que com o Sol a pino.</p>` : ''}</div>` : ''}
            ${tech.length ? `<div class="panel"><div class="panel__title">Ficha técnica</div><div class="data-grid">${tech.map(([k, v]) => row(k, v)).join('')}</div></div>` : ''}
          </div>
        </div>

        <div class="panel">
          <div class="panel__title">Regiões ativas do dia</div>
          <div id="sn-regions"><p class="hint">Buscando na NOAA…</p></div>
        </div>

        <div class="panel sn-sdo">
          <div class="panel__title">Sua foto × sonda SDO (NASA), no mesmo instante</div>
          <div class="sn-cmp">
            <div class="sn-cmp__col">
              <div class="sn-cmp__head">Sua foto</div>
              <div class="mn-layers">
                <button class="mn-layer mn-layer--on" data-mine="color">Colorida</button>
                <button class="mn-layer" data-mine="mono">Preto e branco (realça manchas)</button>
              </div>
              <div class="sn-cmp__disc sn-ov-wrap" id="sn-mine">${img ? '<span class="hint">Recortando o disco…</span>' : '<span class="hint">Sem imagem neste aparelho</span>'}</div>
            </div>
            <div class="sn-cmp__col">
              <div class="sn-cmp__head">SDO (NASA)</div>
              <div class="mn-layers">
                ${Object.entries(S().SDO).map(([k, v], i) => `<button class="mn-layer ${i === 0 ? 'mn-layer--on' : ''}" data-sdo="${k}">${esc(v.name)}</button>`).join('')}
              </div>
              <div class="sn-cmp__disc sn-ov-wrap"><img id="sn-sdo-img" src="${sdoCrop(when, 'hmi', st)}" alt="Imagem da SDO no mesmo instante" loading="lazy"><div id="sn-sdo-ar"></div></div>
            </div>
          </div>
          <div class="sn-ar-row"><label><input type="checkbox" id="sn-ar-toggle" checked> Mostrar os números das regiões ativas (AR)</label><span class="hint" id="sn-ar-note"></span></div>
          <p class="hint" id="sn-sdo-note">Mesmo instante da sua foto, luz visível como a do filtro solar. Na SDO o norte do Sol fica pra cima; na sua foto ele pode estar girado ou espelhado (o S30 acompanha o céu girando a imagem).</p>
        </div>

        <div class="panel">
          <div class="panel__title">Ciclo solar</div>
          <div id="sn-cycle"><p class="hint">Carregando…</p></div>
        </div>

        ${p.notes ? `<div class="panel"><div class="panel__title">Notas</div><p class="mw-notes">${esc(p.notes)}</p></div>` : ''}
      </div>`;

    root.querySelector('#btn-back').addEventListener('click', () => { location.hash = '#/sun'; });
    if (window.Lucky) window.Lucky.wire(root, 'sun');
    root.querySelector('#sn-edit').addEventListener('click', ctx.onEdit);
    root.querySelector('#sn-delete').addEventListener('click', () => { if (confirm('Excluir esta foto do Sol?')) ctx.onDelete(); });
    const ts = root.querySelector('#sn-time-save');
    if (ts) ts.addEventListener('click', () => {
      const [h, m] = root.querySelector('#sn-time').value.split(':').map(Number);
      const d = new Date(when); d.setHours(h, m, 0, 0);
      ctx.onUpdate({ captureDate: d.toISOString(), timeSet: true, sunRegions: null });
    });
    let sdoKind = 'hmi'; let regData = null; let fit = null;
    const arOn = () => { const t = root.querySelector('#sn-ar-toggle'); return !t || t.checked; };
    function drawAr() {
      const sdoBox = root.querySelector('#sn-sdo-ar'); const note = root.querySelector('#sn-ar-note');
      if (!sdoBox) return;
      sdoBox.innerHTML = ''; const old = mineBox && mineBox.querySelector('.sn-ar'); if (old) old.remove();
      if (!regData || !regData.regions.length || !arOn()) { if (note) note.textContent = ''; return; }
      const regs = regData.regions.map((r) => Object.assign(regionXY(r, when, st, regData.date), { label: 'AR ' + r.region, area: r.area }));
      const vis = regs.filter((r) => r.vis > 0);
      sdoBox.innerHTML = labelsSvg(vis, 50 / (sdoKind === 'hmi' ? 1.01 : 1.12));
      if (fit && fit.ok && mineBox) {
        const D = Math.PI / 180; const c = Math.cos(fit.th * D); const s = Math.sin(fit.th * D);
        const pts = vis.map((r) => { const x0 = fit.mir ? -r.x : r.x; return { x: c * x0 - s * r.y, y: s * x0 + c * r.y, label: r.label }; });
        mineBox.insertAdjacentHTML('beforeend', labelsSvg(pts, 50 / 1.015));
        if (note) note.textContent = `Na sua foto, as manchas foram casadas sozinhas com as posições da NOAA (${fit.hit} de ${fit.n} regiões).`;
      } else if (note) note.textContent = fit === null ? '' : 'Na sua foto não deu pra casar as manchas com segurança (poucas manchas visíveis ou nuvem) — os números ficam só na SDO.';
    }
    const sdoNotes = { hmi: 'Mesmo instante da sua foto, luz visível como a do filtro solar. Na SDO o norte do Sol fica pra cima; na sua foto ele pode estar girado ou espelhado (o S30 acompanha o céu girando a imagem).', a304: 'Ultravioleta: a cromosfera, camada logo acima da superfície. Aparecem as protuberâncias na borda e os filamentos escuros. Invisível pro filtro branco.', a171: 'Ultravioleta extremo: a coroa a ~1 milhão de °C. Os arcos brilhantes são campos magnéticos saindo das regiões ativas.' };
    root.querySelectorAll('[data-sdo]').forEach((b) => b.addEventListener('click', () => {
      root.querySelectorAll('[data-sdo]').forEach((x) => x.classList.toggle('mn-layer--on', x === b));
      root.querySelector('#sn-sdo-img').src = sdoCrop(when, b.dataset.sdo, st);
      sdoKind = b.dataset.sdo; drawAr();
      root.querySelector('#sn-sdo-note').textContent = sdoNotes[b.dataset.sdo];
    }));
    loadCycle(root.querySelector('#sn-cycle'), when);
    const arT = root.querySelector('#sn-ar-toggle');
    if (arT) arT.addEventListener('change', drawAr);

    // sua foto recortada no disco, colorida ou em P&B realçando as manchas
    const mineBox = root.querySelector('#sn-mine');
    if (img) {
      const views = {};
      const showMine = (mode) => {
        if (!views[mode]) return;
        mineBox.innerHTML = ''; mineBox.appendChild(views[mode]); drawAr();
      };
      const tryFit = () => {
        if (!views.mono || !regData) return;
        const regs = regData.regions.map((r) => Object.assign(regionXY(r, when, st, regData.date), { area: r.area }));
        fit = fitOrientation(findSpots(views.mono), regs) || { ok: false };
        drawAr();
      };
      root.querySelector('.sn-photo').addEventListener('sn-regions', tryFit);
      loadImage(img).then((im) => {
        const disc = findDisc(im);
        if (!disc) { mineBox.innerHTML = '<span class="hint">Não achei o disco do Sol nesta foto.</span>'; return; }
        views.color = cropDisc(im, disc, false);
        views.mono = cropDisc(im, disc, true);
        showMine(root.querySelector('[data-mine].mn-layer--on').dataset.mine);
        tryFit();
      }).catch(() => { mineBox.innerHTML = '<span class="hint">Não consegui abrir a foto.</span>'; });
      root.querySelectorAll('[data-mine]').forEach((b) => b.addEventListener('click', () => {
        root.querySelectorAll('[data-mine]').forEach((x) => x.classList.toggle('mn-layer--on', x === b));
        showMine(b.dataset.mine);
      }));
    }

    // regiões: usa as guardadas; se não houver e a foto for recente, busca e guarda (a NOAA apaga depois de ~30 dias)
    const regBox = root.querySelector('#sn-regions');
    const chip = root.querySelector('#sn-chip-regions');
    const show = (data) => {
      regData = data; drawAr(); root.querySelector('.sn-photo').dispatchEvent(new Event('sn-regions'));
      chip.textContent = data && data.regions.length ? `☀ ${data.regions.length} ${data.regions.length === 1 ? 'região' : 'regiões'} ativa${data.regions.length === 1 ? '' : 's'}` : '☀ sem regiões numeradas';
      regBox.innerHTML = data && data.regions.length ? regionsTable(data) : `<p class="hint">${data ? 'Nenhuma região numerada nesse dia: Sol sem manchas.' : 'A NOAA só deixa online os últimos ~30 dias, e esta foto é mais antiga. Fotos novas ficam com os dados guardados.'}</p>`;
    };
    if (p.sunRegions && p.sunRegions.regions) show(p.sunRegions);
    else if (ageDays < 32) {
      S().regionsFor(when).then((data) => {
        show(data);
        if (data) ctx.onUpdate({ sunRegions: data }, { silent: true });
      }).catch(() => { chip.textContent = '☀ regiões: sem internet'; regBox.innerHTML = '<p class="hint">Não consegui falar com a NOAA agora (precisa de internet).</p>'; });
    } else show(null);

    const cardBtn = root.querySelector('#sn-card-btn');
    if (cardBtn) cardBtn.addEventListener('click', async () => {
      cardBtn.disabled = true; cardBtn.textContent = 'Gerando…';
      try {
        const im = root.querySelector('#sn-hero-img');
        const cv = await window.MoonMineral.composite(im, '', 0, 0, 3000);
        const n = p.sunRegions && p.sunRegions.regions ? p.sunRegions.regions.length : null;
        const facts = [`${nf(st.distKm / 1e6, 2)} mi km`, `⌀ ${nf(st.diamArcmin, 1)}′`];
        if (n) facts.unshift(`${n} ${n === 1 ? 'região' : 'regiões'} ativa${n === 1 ? '' : 's'}: ${p.sunRegions.regions.map((r) => 'AR ' + r.region).join(', ')}`);
        if (st.alt != null && st.alt > 0) facts.push(`${nf(st.alt)}° de altura`);
        const blob = await window.MoonMineral.card({
          source: cv, crop: null,
          kicker: `Sol · Carrington ${st.carrington}`,
          title: fmtDate(when, false),
          subtitle: [known ? fmtTime(when) : null, place ? place.name : null].filter(Boolean).join(' · '),
          facts,
        });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `sol-card-${when.toISOString().slice(0, 10)}.jpg`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } finally { cardBtn.disabled = false; cardBtn.textContent = '📱 Card 4:5'; }
    });
  }

  return { setPhotos, renderHome, renderPhoto };
})();
