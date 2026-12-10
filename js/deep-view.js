/**
 * DeepView - página "Espaço profundo": todas as suas fotos de nebulosas, galáxias e aglomerados,
 * uma capa por objeto (a foto mais recente), com integração somada e filtro por tipo.
 */
window.DeepView = (function () {
  const TYPES = { nebulosa: 'Nebulosas', galaxia: 'Galáxias', aglomerado: 'Aglomerados' };
  const EXCLUDE_TYPES = new Set(['paisagem', 'planeta']);
  const EXCLUDE_IDS = new Set(['SOL', 'LUA']);
  let filter = null;
  let sort = 'recent';
  // 'sky' = navegar pelo céu (padrão), 'grid' = galeria
  let mode = (function () { try { return localStorage.getItem('s30-deep-mode') || 'sky'; } catch (e) { return 'sky'; } })();
  function setMode(m) { mode = m; try { localStorage.setItem('s30-deep-mode', m); } catch (e) { /* sem storage */ } }

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  const fmtExp = (s) => (window.UI && window.UI.formatExposure ? window.UI.formatExposure(s) : `${Math.round(s / 60)} min`);
  const fmtDate = (d) => new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });

  function entries(objects, photosByObject) {
    return objects
      .filter((o) => !EXCLUDE_TYPES.has(o.type) && !EXCLUDE_IDS.has(o.id))
      .map((o) => {
        const ph = (photosByObject[o.id] || []).filter((p) => !p.isDetail);
        if (!ph.length) return null;
        const withImg = ph.filter((p) => p.thumbUrl);
        const cover = withImg.length ? withImg[withImg.length - 1] : null; // lista vem em ordem de data
        const last = ph[ph.length - 1];
        const secs = ph.reduce((a, p) => a + (p.exposureSeconds || 0), 0);
        return { o, ph, cover, last, secs };
      })
      .filter(Boolean);
  }

  function render(root, ctx) {
    if (mode === 'sky' && window.DeepSkyNav) return renderSky(root, ctx);
    const all = entries(ctx.objects, ctx.photosByObject);
    const totalPhotos = all.reduce((a, e) => a + e.ph.length, 0);
    const totalSecs = all.reduce((a, e) => a + e.secs, 0);
    const messier = all.filter((e) => /^M\d+$/.test(e.o.catalog || e.o.id)).length;
    const counts = {};
    all.forEach((e) => { counts[e.o.type] = (counts[e.o.type] || 0) + 1; });

    let list = filter ? all.filter((e) => e.o.type === filter) : all.slice();
    if (sort === 'recent') list.sort((a, b) => new Date(b.last.captureDate) - new Date(a.last.captureDate));
    else if (sort === 'integration') list.sort((a, b) => b.secs - a.secs);
    else list.sort((a, b) => String(a.o.catalog || a.o.id).localeCompare(String(b.o.catalog || b.o.id), 'pt-BR', { numeric: true }));

    root.innerHTML = `
      <div class="detail-view mw-view dp-view">
        <button class="detail-back" id="btn-back">← Voltar ao catálogo</button>
        <div class="mw-head">
          <h1 class="detail-title__name">✨ Espaço profundo</h1>
          <div class="dp-head-actions">
            ${modeToggle()}
            <button class="btn-primary" id="dp-add">+ Foto</button>
          </div>
        </div>
        ${all.length ? `
        <div class="mw-stats">
          <div class="mw-stat"><span>Objetos</span><strong>${all.length}</strong></div>
          <div class="mw-stat"><span>Fotos</span><strong>${totalPhotos}</strong></div>
          <div class="mw-stat"><span>Integração total</span><strong>${esc(fmtExp(totalSecs))}</strong></div>
          <div class="mw-stat"><span>Messier</span><strong>${messier}<small> / 110</small></strong></div>
        </div>
        <div class="dp-bar">
          <div class="mn-layers">
            <button class="mn-layer ${!filter ? 'mn-layer--on' : ''}" data-f="">Todos (${all.length})</button>
            ${Object.entries(TYPES).filter(([k]) => counts[k]).map(([k, v]) => `<button class="mn-layer ${filter === k ? 'mn-layer--on' : ''}" data-f="${k}">${v} (${counts[k]})</button>`).join('')}
            ${Object.keys(counts).filter((k) => !TYPES[k]).map((k) => `<button class="mn-layer ${filter === k ? 'mn-layer--on' : ''}" data-f="${esc(k)}">${esc(k)} (${counts[k]})</button>`).join('')}
          </div>
          <select id="dp-sort" class="dp-sort">
            <option value="recent" ${sort === 'recent' ? 'selected' : ''}>Mais recentes</option>
            <option value="integration" ${sort === 'integration' ? 'selected' : ''}>Mais integração</option>
            <option value="catalog" ${sort === 'catalog' ? 'selected' : ''}>Catálogo (M, NGC…)</option>
          </select>
        </div>
        <div class="mw-grid">
          ${list.map((e) => `
            <article class="mw-card dp-card" tabindex="0" role="button" data-id="${esc(e.o.id)}">
              <div class="mw-card__frame">${e.cover ? `<img src="${e.cover.thumbUrl}" alt="" loading="lazy" />` : '<div class="mw-card__empty">sem imagem neste aparelho</div>'}</div>
              <div class="mw-card__info">
                <div class="dp-card__cat">${esc(e.o.catalog || e.o.id)}</div>
                <div class="mw-card__place">${esc(e.o.commonName)}</div>
                <div class="mw-card__meta">${e.ph.length} foto${e.ph.length > 1 ? 's' : ''}${e.secs ? ` · ${esc(fmtExp(e.secs))}` : ''} · ${fmtDate(e.last.captureDate)}</div>
              </div>
            </article>`).join('')}
        </div>` : `
        <div class="panel mw-empty"><p>Nenhuma foto de espaço profundo ainda. Abra um objeto do catálogo (ou use + Foto) e envie a primeira: JPEG, TIFF ou o FITS do Seestar.</p></div>`}
      </div>`;

    wireHead(root, ctx);
    root.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f || null; render(root, ctx); }));
    const so = root.querySelector('#dp-sort');
    if (so) so.addEventListener('change', () => { sort = so.value; render(root, ctx); });
    root.querySelectorAll('.dp-card').forEach((el) => {
      const open = () => { location.hash = '#/object/' + encodeURIComponent(el.dataset.id); };
      el.addEventListener('click', open);
      el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') open(); });
    });
  }

  function modeToggle() {
    return `<div class="dp-mode" role="tablist" aria-label="Modo de ver">
      <button class="dp-mode__btn ${mode === 'sky' ? 'dp-mode__btn--on' : ''}" data-mode="sky" role="tab" aria-selected="${mode === 'sky'}">🌌 Navegar</button>
      <button class="dp-mode__btn ${mode === 'grid' ? 'dp-mode__btn--on' : ''}" data-mode="grid" role="tab" aria-selected="${mode === 'grid'}">▦ Galeria</button>
    </div>`;
  }

  function wireHead(root, ctx) {
    root.querySelector('#btn-back').addEventListener('click', () => { location.hash = '#/'; });
    root.querySelector('#dp-add').addEventListener('click', ctx.onAddPhoto);
    root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.mode === mode) return;
      setMode(b.dataset.mode); render(root, ctx);
    }));
  }

  function renderSky(root, ctx) {
    root.innerHTML = `
      <div class="detail-view dp-view dp-view--sky">
        <div class="dp-sky-head">
          <button class="detail-back" id="btn-back">← Voltar</button>
          <h1 class="detail-title__name">✨ Espaço profundo</h1>
          <div class="dp-head-actions">
            ${modeToggle()}
            <button class="btn-primary" id="dp-add">+ Foto</button>
          </div>
        </div>
        <div class="dp-sky" id="dp-sky"></div>
      </div>`;
    wireHead(root, ctx);
    window.DeepSkyNav.render(root.querySelector('#dp-sky'), {
      objects: ctx.objects,
      photosByObject: ctx.photosByObject,
      onOpenObject: ctx.onOpenObject || ((id) => { location.hash = '#/object/' + encodeURIComponent(id); }),
    });
  }

  return { render };
})();
