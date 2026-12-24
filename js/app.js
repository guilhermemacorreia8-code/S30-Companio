/**
 * App - bootstrap e roteamento (hash-based, sem framework).
 * #/            -> catálogo
 * #/object/{id} -> detalhe + comparação
 */
window.App = (function () {
  let allObjects = [];
  let photosByObject = {}; // objectId -> [photo] (com objectUrl já criado)
  let activeTypeFilter = null;
  let searchTerm = '';
  let lastAtlasRanked = null; // fica em memória até um novo import, não se perde ao fechar o painel
  let atlasTopIds = new Set();

  async function init() {
    try {
      await window.Catalog.seedIfEmpty();
      try { if (await window.Catalog.fixSeed()) setTimeout(kickSync, 4000); } catch (e) { /* segue */ }
      try { if (await window.Catalog.fillMissing()) setTimeout(kickSync, 4000); } catch (e) { /* segue */ }
      await window.DB.dedupePhotos();
      await refreshData();
      wireGlobalEvents();
      wireLocationButton();
      initAuth();
      route();
      // local padrão = GPS do aparelho: atualiza a posição ao abrir e ao voltar pro app
      window.Locations.onGpsChange(() => {
        renderSidebarStats();
        if (window.Locations.isGpsActive() && /^#\/(plan|viewpoints|sun|moon|object\/)/.test(location.hash)) route();
      });
      if (window.Locations.isGpsActive()) window.Locations.refreshGps(10);
      if (window.SkyEvents) window.SkyEvents.refresh().then((changed) => { if (changed && /^#\/(plan|photometry)/.test(location.hash)) routeView(); });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && window.Locations.isGpsActive()) window.Locations.refreshGps(15);
      });
      window.addEventListener('hashchange', () => {
        route();
        // no celular o menu fica em cima do conteúdo: leva a tela até o que abriu
        if (window.matchMedia('(max-width: 640px)').matches) {
          const main = document.querySelector('.main-area');
          if (main) main.scrollIntoView({ block: 'start' });
        }
      });
    } catch (err) {
      console.error('[S30 Cosmic Companion] Falha na inicialização:', err);
      renderFatalError(err);
    }
  }




  function renderSidebarStats() {
    const el = document.getElementById('sidebar-stats');
    if (!el) return;

    const allPhotos = Object.values(photosByObject).flat();
    const objectsWithPhotos = Object.keys(photosByObject).filter((id) => photosByObject[id].length > 0).length;
    const totalExposureSeconds = allPhotos.reduce((acc, p) => acc + (p.exposureSeconds || 0), 0);

    el.innerHTML = `
      <div class="sidebar-stat"><span class="sidebar-stat__label">Objetos fotografados</span><span class="sidebar-stat__value">${objectsWithPhotos}</span></div>
      <div class="sidebar-stat"><span class="sidebar-stat__label">Sessões registradas</span><span class="sidebar-stat__value">${allPhotos.length}</span></div>
      <div class="sidebar-stat"><span class="sidebar-stat__label">Integração total</span><span class="sidebar-stat__value">${window.UI.formatExposure(totalExposureSeconds)}</span></div>
    `;

    const locEl = document.getElementById('sidebar-location');
    if (locEl) {
      locEl.innerHTML = window.UI.renderLocationWidget(window.Locations.getActive(), { gps: window.Locations.isGpsActive(), error: window.Locations.getGpsError() });
    }
  }

  function wireLocationButton() {
    document.querySelector('.sidebar').addEventListener('click', (e) => {
      if (e.target.closest('#btn-manage-locations')) openLocationManager();
    });
  }

  function syncReady() {
    return !!(window.Sync && window.Sync.isConfigured() && window.Sync.isLoggedIn() && navigator.onLine !== false);
  }

  // Sync automático: ao abrir, ao voltar pro app (aba/celular), ao voltar a internet
  // e a cada 2 min com o app aberto. Assim uma foto enviada no celular aparece no PC sozinha.
  const AUTO_SYNC_MIN_GAP_MS = 60 * 1000;
  const AUTO_SYNC_PERIOD_MS = 2 * 60 * 1000;
  let lastAutoSyncAt = 0;
  let reconnectArmed = false;

  function initAuth() {
    renderAuthWidget();
    if (!window.Sync || !window.Sync.isConfigured()) return;
    window.Sync.onAuthChange((account, event) => {
      renderAuthWidget();
      if (!account) return;
      if (event === 'SIGNED_IN') lastAutoSyncAt = 0;
      autoSync();
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoSync(); });
    window.addEventListener('online', () => autoSync());
    setInterval(() => { if (document.visibilityState === 'visible') autoSync(true); }, AUTO_SYNC_PERIOD_MS);
  }

  function autoSync(periodic) {
    if (!window.Sync || !window.Sync.isConnected()) return;
    if (navigator.onLine === false) {
      updateSyncStatus('Offline — sincroniza quando voltar a internet');
      return;
    }
    if (!window.Sync.isLoggedIn()) {
      // o acesso do Google dura ~1h; renovar exige um toque (o navegador só abre o popup num gesto)
      armTapToReconnect();
      return;
    }
    const gap = periodic ? AUTO_SYNC_PERIOD_MS - 5000 : AUTO_SYNC_MIN_GAP_MS;
    if (Date.now() - lastAutoSyncAt < gap) return;
    lastAutoSyncAt = Date.now();
    triggerSync({ interactive: false });
  }

  /** No próximo toque em qualquer lugar do app, renova o acesso ao Drive e sincroniza. */
  function armTapToReconnect() {
    updateSyncStatus('Toque em qualquer lugar pra reconectar ao Drive');
    if (reconnectArmed) return;
    reconnectArmed = true;
    const handler = (e) => {
      if (e.target.closest('#btn-signout, #btn-sync, #btn-signin')) return; // esses botões já cuidam disso
      document.removeEventListener('click', handler, true);
      reconnectArmed = false;
      if (!window.Sync.isConnected() || window.Sync.isLoggedIn()) return;
      lastAutoSyncAt = Date.now();
      triggerSync({ interactive: true });
    };
    document.addEventListener('click', handler, true);
  }

  /** Envia uma foto em segundo plano, se conectado. Se falhar, vai no próximo sync. */
  function pushPhotoInBackground(photoId) {
    if (!syncReady()) return;
    window.Sync.uploadPhoto(photoId).catch((e) => console.warn('[Sync] envio adiado:', e));
  }

  const GOOGLE_ICON = '<svg width="14" height="14" viewBox="0 0 48 48" style="vertical-align:middle;margin-right:6px"><path fill="#4285F4" d="M43.6 20H24v8h11.3C33.6 33 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.7 1.1 7.8 2.9L37 9.7C33.4 6.5 28.9 4.5 24 4.5 12.7 4.5 3.5 13.7 3.5 25S12.7 45.5 24 45.5c11 0 20.5-8 20.5-20.5 0-1.4-.1-2.7-.4-4z"/><path fill="#34A853" d="M6.3 15.7l6.6 4.8C14.5 17 19 14 24 14c3 0 5.7 1.1 7.8 2.9L37 9.7C33.4 6.5 28.9 4.5 24 4.5c-7.7 0-14.3 4.6-17.7 11.2z"/><path fill="#FBBC05" d="M24 45.5c4.8 0 9.2-1.6 12.6-4.3l-5.8-4.9C28.9 37.9 26.6 38.5 24 38.5c-5.2 0-9.6-3.5-11.2-8.2l-6.5 5C9.6 41 16.3 45.5 24 45.5z"/><path fill="#EA4335" d="M43.6 20H24v8h11.3c-.8 2.3-2.3 4.3-4.3 5.8l5.8 4.9C40.3 35.3 44 30.7 44 25c0-1.4-.1-2.7-.4-4z"/></svg>';

  function renderAuthWidget() {
    const el = document.getElementById('sidebar-auth');
    if (!el) return;
    if (!window.Sync || !window.Sync.isConfigured()) {
      el.innerHTML = `<div class="auth-widget"><div class="auth-widget__status">Sincronização com Google Drive não configurada — dados só neste dispositivo. Use o Backup.</div></div>`;
      return;
    }
    const account = window.Sync.currentUser();
    if (account) {
      el.innerHTML = `
        <div class="auth-widget auth-widget--in">
          <div class="auth-widget__info">
            <span class="auth-widget__name">${escapeHtmlApp(account.name || account.email)}</span>
            <span class="auth-widget__status">Google Drive · ${escapeHtmlApp(account.email)}</span>
            <div id="sync-status" class="auth-widget__status">—</div>
          </div>
          <div class="auth-widget__btns">
            <button class="btn-secondary auth-btn" id="btn-sync">⬆⬇ Sincronizar</button>
            <button class="btn-secondary auth-btn" id="btn-signout">Desconectar</button>
          </div>
        </div>`;
      document.getElementById('btn-signout').addEventListener('click', () => {
        if (confirm('Desconectar o Google Drive neste dispositivo? Suas fotos continuam aqui e no Drive.')) window.Sync.signOut();
      });
      // chamada direta no clique: se o token venceu, o popup do Google precisa nascer de um gesto do usuário
      document.getElementById('btn-sync').addEventListener('click', () => triggerSync({ interactive: true }));
    } else {
      el.innerHTML = `<button class="btn-secondary auth-btn" id="btn-signin" style="width:100%;">${GOOGLE_ICON} Conectar Google Drive</button>`;
      document.getElementById('btn-signin').addEventListener('click', (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        window.Sync.signIn()
          .catch((err) => alert(err.message))
          .finally(() => { btn.disabled = false; });
      });
    }
  }

  function updateSyncStatus(msg) {
    const el = document.getElementById('sync-status');
    if (el) el.textContent = msg;
  }

  let syncInProgress = false;

  /**
   * @param {{interactive: boolean}} opts interactive=true só quando vem de um clique
   *        (pode abrir o popup do Google pra renovar o acesso).
   */
  async function triggerSync(opts) {
    if (syncInProgress) return;
    syncInProgress = true;
    const tokenPromise = window.Sync.ensureToken({ interactive: !!(opts && opts.interactive) }); // síncrono no clique
    updateSyncStatus('Conectando...');
    try {
      await tokenPromise;
      const result = await window.Sync.syncAll((msg) => updateSyncStatus(msg));
      if (result && result.skipped) {
        updateSyncStatus('Conecte o Google Drive pra sincronizar.');
        return;
      }
      if (result.changed || (opts && opts.interactive)) {
        await refreshData();
        route();
      }
      const time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      updateSyncStatus(`Sincronizado às ${time} ✓`);
    } catch (e) {
      updateSyncStatus(e.message);
    } finally {
      syncInProgress = false;
    }
  }

  function escapeHtmlApp(str) {
    return String(str||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  }

  function openLocationManager() {
    window.UI.openLocationManager({
      locations: window.Locations.getAll(),
      activeId: window.Locations.getActiveId(),
      gps: window.Locations.gpsLocation(),
      gpsError: window.Locations.getGpsError(),
      onSetActive: (id) => {
        window.Locations.setActive(id);
        if (id === window.Locations.GPS_ID) window.Locations.refreshGps(0);
        window.UI.closeModal();
        renderSidebarStats();
        if (location.hash === '#/plan' || location.hash === '#/viewpoints') route();
      },
      onUpdate: (id, fields) => {
        window.Locations.update(id, fields);
        if (location.hash.startsWith('#/object/') || location.hash === '#/plan') route();
      },
      onAdd: ({ name, lat, lon, bortle }) => {
        const newId = window.Locations.add({ name, lat, lon, bortle });
        if (location.hash === '#/plan' || location.hash === '#/viewpoints') route();
        window.UI.closeModal();
        openLocationManager();
      },
      onRemove: (id) => {
        window.Locations.remove(id);
        window.UI.closeModal();
        openLocationManager();
      },
    });
  }

  function renderFatalError(err) {
    const isStorageIssue = ['INDEXEDDB_UNAVAILABLE', 'INDEXEDDB_TIMEOUT'].includes(err.message);
    const isFileProtocol = location.protocol === 'file:';

    document.getElementById('app-root').innerHTML = `
      <div class="fatal-error">
        <div class="fatal-error__title">Não consegui iniciar o armazenamento local</div>
        <p>${isStorageIssue
          ? 'O navegador bloqueou o IndexedDB' + (isFileProtocol ? ' — isso é comum ao abrir o arquivo direto (<code>file://</code>).' : '.')
          : `Erro inesperado: <code>${escapeHtmlLite(err && err.message ? err.message : String(err))}</code>`}
        </p>
        ${isFileProtocol ? `
          <p><strong>Solução:</strong> sirva a pasta por um servidor local em vez de abrir o HTML direto:</p>
          <pre>cd pasta-do-projeto
python3 -m http.server 8000</pre>
          <p>Depois acesse <code>http://localhost:8000</code> no navegador.</p>
        ` : `
          <p>Abre o console do navegador (F12 ou Cmd+Option+J) e confere o erro completo.</p>
        `}
      </div>`;
  }

  function escapeHtmlLite(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[c]);
  }

  async function refreshData() {
    const [objects, photos] = await Promise.all([window.DB.getAllObjects(), window.DB.getAllPhotos()]);
    allObjects = objects.sort((a, b) => a.commonName.localeCompare(b.commonName));

    // revoga URLs antigas antes de recriar (evita leak de memória)
    Object.values(photosByObject).flat().forEach((p) => {
      if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
      if (p.objectUrl) URL.revokeObjectURL(p.objectUrl);
    });

    photosByObject = {};
    photos
      .sort((a, b) => new Date(a.captureDate) - new Date(b.captureDate))
      .forEach((p) => {
        // grid/timeline usa só a miniatura leve; a foto em resolução plena
        // (objectUrl) é criada sob demanda ao abrir o lightbox, não aqui —
        // evita manter na memória o blob inteiro de toda foto o tempo todo.
        const thumb = p.thumbBlob instanceof Blob ? p.thumbBlob : null;
        const full = p.blob instanceof Blob ? p.blob : null;
        p.thumbUrl = thumb ? URL.createObjectURL(thumb) : (full ? URL.createObjectURL(full) : null);
        p.objectUrl = null;
        if (!photosByObject[p.objectId]) photosByObject[p.objectId] = [];
        photosByObject[p.objectId].push(p);
      });
    // fichas excluídas/juntadas somem — mas nunca uma que ainda tenha fotos (rede de segurança do sync)
    allObjects = allObjects.filter((o) => !o.deleted || (photosByObject[o.id] || []).length);

    if (window.MilkyWay) {
      const landscapeIds = new Set(allObjects.filter((o) => o.type === 'paisagem').map((o) => o.id));
      window.MilkyWay.setPhotos(photos.filter((p) => landscapeIds.has(p.objectId) && !p.isDetail));
    }
    if (window.MoonView) {
      window.MoonView.setPhotos(photos.filter((p) => p.objectId === 'LUA' && !p.isDetail));
    }
    if (window.SunView) {
      window.SunView.setPhotos(photos.filter((p) => p.objectId === 'SOL' && !p.isDetail));
    }
    renderSidebarStats();
  }

  const SUN_ROUTE = /^#\/sol\/(\d+)$/;

  /** Uma página com erro não derruba o app: mostra o aviso só nela. */
  /** Destaca no menu a seção da página aberta (fichas contam como a seção delas). */
  function highlightMenu(hash) {
    let id = null;
    if (hash === '#/plan' || hash === '#/viewpoints') id = 'btn-view-plan';
    else if (hash === '#/coverage') id = 'btn-view-coverage';
    else if (hash === '#/dashboard') id = 'btn-view-dashboard';
    else if (hash === '#/studio' || hash === '#/studio/lua') id = 'btn-view-studio';
    else if (/^#\/photometry/.test(hash)) id = 'btn-view-photometry';
    else if (hash === '#/iss') id = 'btn-view-iss';
    else if (/^#\/insta/.test(hash)) id = 'btn-view-insta';
    else if (hash === '#/landscapes' || /^#\/mw\//.test(hash)) id = 'btn-view-landscapes';
    else if (hash === '#/moon' || /^#\/lua\//.test(hash) || hash === '#/object/LUA') id = 'btn-view-moon';
    else if (hash === '#/sun' || /^#\/sol\//.test(hash) || hash === '#/object/SOL') id = 'btn-view-sun';
    else if (hash === '#/deep') id = 'btn-view-deep';
    else {
      const m = hash.match(/^#\/object\/(.+)$/);
      if (m) {
        const o = allObjects.find((x) => x.id === decodeURIComponent(m[1]));
        if (o && o.type === 'paisagem') id = 'btn-view-landscapes';
        else if (o && o.type !== 'planeta') id = 'btn-view-deep';
      }
    }
    document.querySelectorAll('.chip[id^="btn-view-"]').forEach((b) => {
      const on = b.id === id;
      b.classList.toggle('is-current', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  }

  function route() {
    try { highlightMenu(location.hash || '#/'); } catch (e) { /* destaque é só visual */ }
    try {
      routeView();
    } catch (err) {
      console.error('[S30 Cosmic Companion] Erro ao abrir a página:', err);
      const msg = err && err.message ? err.message : String(err);
      document.getElementById('app-root').innerHTML = `
        <div class="fatal-error">
          <div class="fatal-error__title">Não consegui abrir esta página</div>
          <p>Erro: <code>${escapeHtmlLite(msg)}</code></p>
          <p>Suas fotos estão salvas. Volte ao início e, se repetir, me mande essa mensagem.</p>
          <button class="btn-primary" onclick="location.hash='#/'">← Voltar ao início</button>
        </div>`;
    }
  }

  function routeView() {
    const hash = location.hash || '#/';
    if (hash !== '#/viewpoints' && window.ViewpointsView) window.ViewpointsView.reset();
    if (hash === '#/plan') { renderPlanView(); return; }
    if (hash === '#/viewpoints') { renderViewpointsView(); return; }
    if (hash === '#/coverage') { renderCoverageView(); return; }
    if (hash === '#/dashboard') { renderDashboardView(); return; }
    if (hash === '#/landscapes') { renderLandscapesView(); return; }
    const mw = hash.match(/^#\/mw\/(\d+)$/);
    if (mw) { renderMilkyWayPhoto(Number(mw[1])); return; }
    if (hash === '#/moon' || hash === '#/object/LUA') { if (hash !== '#/moon') history.replaceState(null, '', '#/moon'); renderMoonView(); return; }
    const mn = hash.match(/^#\/lua\/(\d+)$/);
    if (mn) { renderMoonPhoto(Number(mn[1])); return; }
    if (hash === '#/deep') { renderDeepView(); return; }
    if (hash === '#/sun' || hash === '#/object/SOL') { if (hash !== '#/sun') history.replaceState(null, '', '#/sun'); renderSunView(); return; }
    const sn = hash.match(SUN_ROUTE);
    if (sn) { renderSunPhoto(Number(sn[1])); return; }
    if (hash === '#/studio') { window.FlyStudio.render(document.getElementById('app-root')); return; }
    if (hash === '#/studio/lua') { window.MoonStudio.render(document.getElementById('app-root')); return; }
    if (/^#\/photometry(\/|$)/.test(hash)) { renderPhotometryView(); return; }
    if (hash === '#/iss') { window.IssView.render(document.getElementById('app-root')); return; }
    const cr = hash.match(/^#\/critique\/(.+)$/);
    if (cr) { window.AIView.renderCritique(document.getElementById('app-root'), { getObjects: () => allObjects, getPhotosByObject: () => photosByObject }, decodeURIComponent(cr[1])); return; }
    const an = hash.match(/^#\/annotate\/(.+)$/);
    if (an) { window.SkyAnnotate.render(document.getElementById('app-root'), { getObjects: () => allObjects, getPhotosByObject: () => photosByObject }, decodeURIComponent(an[1])); return; }
    const ig = hash.match(/^#\/insta(?:\/(.+))?$/);
    if (ig) { window.InstaView.render(document.getElementById('app-root'), { getObjects: () => allObjects, getPhotosByObject: () => photosByObject }, ig[1] ? decodeURIComponent(ig[1]) : null); return; }
    const match = hash.match(/^#\/object\/(.+)$/);
    if (match) {
      renderObjectView(decodeURIComponent(match[1]));
    } else {
      renderCatalogView();
    }
  }

  function renderPhotometryView() {
    window.PhotometryView.render(document.getElementById('app-root'), {
      onSaved: () => { if (syncReady()) triggerSync({ interactive: false }); },
    });
  }

  function renderPlanView() {
    window.PlannerView.render(document.getElementById('app-root'), {
      allObjects,
      photosByObject,
      onOpenObject: (id) => { location.hash = `#/object/${encodeURIComponent(id)}`; },
      onAddSuggestion: async (s) => {
        await window.DB.upsertObject(Object.assign({}, s, { custom: true }));
        await refreshData();
        renderPlanView();
        if (syncReady()) triggerSync({ interactive: false }); // leva o alvo novo pros outros aparelhos
      },
      onManageLocations: () => openLocationManager(),
      onViewsSaved: () => { renderSidebarStats(); if (syncReady()) triggerSync({ interactive: false }); },
      onLocationChanged: () => renderSidebarStats(),
    });
  }

  function renderViewpointsView() {
    window.ViewpointsView.render(document.getElementById('app-root'), {
      onDone: () => { location.hash = '#/plan'; },
      onManageLocations: () => openLocationManager(),
      onLocationChanged: () => renderSidebarStats(),
      onSaved: () => { if (syncReady()) triggerSync({ interactive: false }); },
    });
  }

  function renderLandscapesView() {
    window.MilkyWay.renderHome(document.getElementById('app-root'), {
      onOpenPhoto: (id) => { location.hash = '#/mw/' + id; },
      onAddPhoto: async () => {
        let obj = allObjects.find((o) => o.type === 'paisagem');
        if (!obj) {
          await window.Catalog.createCustomObject({ id: 'VIA_LACTEA', commonName: 'Via Láctea', type: 'paisagem' });
          await refreshData();
          obj = allObjects.find((o) => o.id === 'VIA_LACTEA');
        }
        triggerFilePick(obj.id);
      },
    });
  }

  function renderMilkyWayPhoto(photoId) {
    const photo = Object.values(photosByObject).flat().find((p) => p.id === photoId);
    if (!photo) { location.hash = '#/landscapes'; return; }
    window.MilkyWay.renderPhoto(document.getElementById('app-root'), photo, {
      rerender: () => renderMilkyWayPhoto(photoId),
      onOpenPhoto: (id) => { location.hash = '#/mw/' + id; },
      onPlacesChanged: () => { if (syncReady()) triggerSync({ interactive: false }); },
      onUpdate: async (fields, opts) => {
        await window.DB.updatePhoto(photoId, fields);
        pushPhotoInBackground(photoId);
        Object.assign(photo, fields);
        if (!opts || !opts.silent) { await refreshData(); renderMilkyWayPhoto(photoId); }
      },
      onEdit: () => {
        window.UI.openEditPhotoForm({
          photo,
          objectsList: allObjects,
          onSubmit: async (id, fields) => {
            await window.DB.updatePhoto(id, fields);
            pushPhotoInBackground(id);
            await refreshData();
            route();
          },
        });
      },
      onDelete: async () => {
        await window.DB.deletePhoto(photo.id);
        if (window.Sync) window.Sync.deletePhoto(photo);
        await refreshData();
        location.hash = '#/landscapes';
      },
    });
  }

  function renderDeepView() {
    window.DeepView.render(document.getElementById('app-root'), {
      objects: allObjects,
      photosByObject,
      onAddPhoto: () => triggerFilePick(null),
    });
  }

  function renderSunView() {
    window.SunView.renderHome(document.getElementById('app-root'), {
      onOpenPhoto: (id) => { location.hash = '#/sol/' + id; },
      onAddPhoto: async () => {
        if (!allObjects.find((o) => o.id === 'SOL')) {
          await window.Catalog.createCustomObject({ id: 'SOL', commonName: 'Sol', type: 'planeta' });
          await refreshData();
        }
        triggerFilePick('SOL');
      },
    });
  }

  function renderSunPhoto(photoId) {
    const photo = Object.values(photosByObject).flat().find((p) => p.id === photoId);
    if (!photo) { location.hash = '#/sun'; return; }
    window.SunView.renderPhoto(document.getElementById('app-root'), photo, {
      onUpdate: async (fields, opts) => {
        await window.DB.updatePhoto(photoId, fields);
        pushPhotoInBackground(photoId);
        Object.assign(photo, fields);
        if (!opts || !opts.silent) { await refreshData(); renderSunPhoto(photoId); }
      },
      onEdit: () => {
        window.UI.openEditPhotoForm({
          photo,
          objectsList: allObjects,
          onSubmit: async (id, fields) => {
            await window.DB.updatePhoto(id, fields);
            pushPhotoInBackground(id);
            await refreshData();
            route();
          },
        });
      },
      onDelete: async () => {
        await window.DB.deletePhoto(photo.id);
        if (window.Sync) window.Sync.deletePhoto(photo);
        await refreshData();
        location.hash = '#/sun';
      },
    });
  }

  function renderMoonView() {
    window.MoonView.renderHome(document.getElementById('app-root'), {
      onOpenPhoto: (id) => { location.hash = '#/lua/' + id; },
      onAddPhoto: () => triggerFilePick('LUA'),
    });
  }

  function renderMoonPhoto(photoId) {
    const photo = Object.values(photosByObject).flat().find((p) => p.id === photoId);
    if (!photo) { location.hash = '#/moon'; return; }
    window.MoonView.renderPhoto(document.getElementById('app-root'), photo, {
      onUpdate: async (fields, opts) => {
        await window.DB.updatePhoto(photoId, fields);
        pushPhotoInBackground(photoId);
        Object.assign(photo, fields);
        if (!opts || !opts.silent) { await refreshData(); renderMoonPhoto(photoId); }
      },
      onEdit: () => {
        window.UI.openEditPhotoForm({
          photo,
          objectsList: allObjects,
          onSubmit: async (id, fields) => {
            await window.DB.updatePhoto(id, fields);
            pushPhotoInBackground(id);
            await refreshData();
            route();
          },
        });
      },
      onDelete: async () => {
        await window.DB.deletePhoto(photo.id);
        if (window.Sync) window.Sync.deletePhoto(photo);
        await refreshData();
        location.hash = '#/moon';
      },
    });
  }

  function renderCoverageView() {
    const data = computeCoverage();
    window.UI.renderCoveragePanel(data);
    document.getElementById('btn-back').addEventListener('click', () => { location.hash = '#/'; });
    window.UI.wireCoveragePanel(data, {
      onAddTarget: async (messierId, type) => {
        await window.Catalog.resolveOrCreate({ name: messierId, type });
        await refreshData();
        renderCoverageView(); // re-renderiza no lugar, mantendo o "caça" fluindo
      },
      onOpenObject: (objectId) => { location.hash = `#/object/${encodeURIComponent(objectId)}`; },
    });
  }

  function renderDashboardView() {
    window.UI.renderYearlyDashboard(computeYearlyStats());
    document.getElementById('btn-back').addEventListener('click', () => { location.hash = '#/'; });
    if (window.AIView) window.AIView.wireDashboard(document.getElementById('app-root'), { getObjects: () => allObjects, getPhotosByObject: () => photosByObject });
  }

  function computeCoverage() {
    const messier = window.ReferenceCatalog.MESSIER;
    const objectsByNormId = new Map();
    allObjects.forEach((o) => {
      objectsByNormId.set(window.Atlas.normalizeCatalogId(o.id), o);
      objectsByNormId.set(window.Atlas.normalizeCatalogId(o.catalog), o);
    });

    const byConstellationMap = {};
    const byTypeMap = {};
    let ownedCount = 0;

    messier.forEach((m) => {
      const norm = window.Atlas.normalizeCatalogId(m.id);
      const existing = objectsByNormId.get(norm) || null;
      const hasPhoto = !!(existing && (photosByObject[existing.id] || []).length > 0);
      if (hasPhoto) ownedCount++;

      if (!byConstellationMap[m.constellation]) byConstellationMap[m.constellation] = { constellation: m.constellation, owned: 0, total: 0, targets: [] };
      byConstellationMap[m.constellation].total++;
      if (hasPhoto) byConstellationMap[m.constellation].owned++;
      byConstellationMap[m.constellation].targets.push({
        id: m.id,
        type: m.type,
        hasPhoto,
        existingObjectId: existing ? existing.id : null,
        commonName: existing ? existing.commonName : null,
      });

      if (!byTypeMap[m.type]) byTypeMap[m.type] = { type: m.type, owned: 0, total: 0 };
      byTypeMap[m.type].total++;
      if (hasPhoto) byTypeMap[m.type].owned++;
    });

    const byConstellation = Object.values(byConstellationMap)
      .map((c) => {
        const loc = window.Locations.getActive();
        const lat = loc ? loc.lat : null;
        return {
          ...c,
          pct: Math.round((c.owned / c.total) * 100),
          season: window.SkySeason.constellationSeasonStatus(c.constellation, new Date(), lat, 20),
        };
      })
      .sort((a, b) => a.pct - b.pct);
    const byType = Object.values(byTypeMap).map((t) => ({ ...t, pct: Math.round((t.owned / t.total) * 100) }));

    return { total: messier.length, ownedCount, pct: Math.round((ownedCount / messier.length) * 100), byConstellation, byType };
  }

  function computeYearlyStats() {
    const allPhotos = Object.values(photosByObject).flat();
    const firstYearByObject = {};
    allPhotos.forEach((p) => {
      const y = new Date(p.captureDate).getFullYear();
      if (!firstYearByObject[p.objectId] || y < firstYearByObject[p.objectId]) firstYearByObject[p.objectId] = y;
    });

    const yearsMap = {};
    allPhotos.forEach((p) => {
      const y = new Date(p.captureDate).getFullYear();
      if (!yearsMap[y]) yearsMap[y] = { year: y, totalExposureSeconds: 0, sessionsCount: 0, objectIds: new Set(), newObjectsCount: 0 };
      yearsMap[y].totalExposureSeconds += p.exposureSeconds || 0;
      yearsMap[y].sessionsCount++;
      yearsMap[y].objectIds.add(p.objectId);
    });

    Object.keys(firstYearByObject).forEach((objId) => {
      const y = firstYearByObject[objId];
      if (yearsMap[y]) yearsMap[y].newObjectsCount++;
    });

    return Object.values(yearsMap)
      .map((y) => ({ ...y, distinctObjectsCount: y.objectIds.size }))
      .sort((a, b) => b.year - a.year);
  }

  function renderCatalogView() {
    let filtered = allObjects;
    if (activeTypeFilter) filtered = filtered.filter((o) => o.type === activeTypeFilter);
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(
        (o) => o.commonName.toLowerCase().includes(term) || o.catalog.toLowerCase().includes(term)
      );
    }
    window.UI.renderCatalogGrid(filtered, photosByObject, atlasTopIds);

    document.querySelectorAll('.object-card').forEach((card) => {
      const open = () => { location.hash = `#/object/${encodeURIComponent(card.dataset.objectId)}`; };
      card.addEventListener('click', open);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    });
    if (!activeTypeFilter && !searchTerm) renderDuplicateBanner();
  }

  /** Aviso de fichas que parecem o mesmo alvo (ex.: "Nebulosa da Lagoa" × M8), com "Juntar" num clique. */
  const DUP_DISMISS_KEY = 's30-dup-dismissed';
  function renderDuplicateBanner() {
    if (!window.ObjectMatch) return;
    const host = document.getElementById('app-root');
    if (!host) return;
    let dismissed = [];
    try { dismissed = JSON.parse(localStorage.getItem(DUP_DISMISS_KEY) || '[]'); } catch (e) { /* ignora */ }
    const groupId = (g) => [g.primary.id].concat(g.others.map((o) => o.id)).sort().join('|');
    const groups = window.ObjectMatch.duplicateGroups(allObjects, photosByObject).filter((g) => !dismissed.includes(groupId(g)));
    if (!groups.length) return;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nm = (o) => esc((o.catalog && o.catalog !== '—' ? o.catalog + ' — ' : '') + o.commonName);
    const wrap = document.createElement('div');
    wrap.innerHTML = groups.map((g, i) => `
      <div class="dup-banner" data-i="${i}">
        <span>${g.others.map((o) => `<b>${nm(o)}</b>`).join(', ')} e <b>${nm(g.primary)}</b> parecem ser o mesmo alvo.</span>
        <button class="btn-primary" data-act="merge">Juntar em ${esc(g.primary.catalog !== '—' ? g.primary.catalog : g.primary.commonName)}</button>
        <button class="btn-secondary" data-act="dismiss">Não são</button>
      </div>`).join('');
    host.prepend(...wrap.children);
    host.querySelectorAll('.dup-banner').forEach((el) => {
      const g = groups[+el.dataset.i];
      el.querySelector('[data-act="merge"]').addEventListener('click', async () => {
        for (const o of g.others) await window.Catalog.mergeObjects(o.id, g.primary.id);
        await refreshData();
        kickSync();
        route();
      });
      el.querySelector('[data-act="dismiss"]').addEventListener('click', () => {
        dismissed.push(groupId(g));
        localStorage.setItem(DUP_DISMISS_KEY, JSON.stringify(dismissed));
        el.remove();
      });
    });
  }

  function renderObjectView(objectId) {
    const obj = allObjects.find((o) => o.id === objectId);
    if (!obj) { location.hash = '#/'; return; }
    const photos = photosByObject[objectId] || [];
    window.UI.renderObjectDetail(obj, photos, {
      onSetCover: async (photoId) => {
        await window.DB.setCoverPhoto(obj.id, photoId);
        await refreshData();
        route();
      },
      onEdit: (photo, closeLightbox) => {
        window.UI.openEditPhotoForm({
          photo,
          objectsList: allObjects,
          onSubmit: async (photoId, fields) => {
            await window.DB.updatePhoto(photoId, fields);
            pushPhotoInBackground(photoId);
            await refreshData();
            route();
          },
        });
      },
      onDelete: async (photo, closeLightbox) => {
        await window.DB.deletePhoto(photo.id);
        // enfileira a exclusão na nuvem mesmo offline/deslogado — evita a foto "voltar" no próximo sync
        if (window.Sync) window.Sync.deletePhoto(photo);
        closeLightbox();
        await refreshData();
        route();
      },
      onAddDetail: (parentPhoto, closeLightbox) => {
        closeLightbox();
        triggerDetailFilePick(parentPhoto.id);
      },
      onAnalyze: async (photo, result) => {
        await window.DB.updatePhoto(photo.id, result);
        pushPhotoInBackground(photo.id);
        await refreshData();
        route();
      },
    }, allObjects);

    document.querySelectorAll('.context-neighbor').forEach((el) => {
      el.addEventListener('click', () => { location.hash = `#/object/${encodeURIComponent(el.dataset.objectId)}`; });
    });

    document.getElementById('btn-back').addEventListener('click', () => { location.hash = '#/'; });

    const addBtn = document.getElementById('btn-add-photo-to-object');
    if (addBtn) addBtn.addEventListener('click', () => triggerFilePick(objectId));

    const logSessionBtn = document.getElementById('btn-log-session');
    if (logSessionBtn) logSessionBtn.addEventListener('click', () => openSessionFlow(objectId));

    const manageBtn = document.getElementById('btn-manage-object');
    if (manageBtn) {
      if (['LUA', 'SOL', 'VIA_LACTEA'].includes(obj.id)) manageBtn.remove();
      else manageBtn.addEventListener('click', () => openManageObjectFlow(obj));
    }

    maybeFetchWiki(obj);
  }

  function openManageObjectFlow(obj) {
    const OM = window.ObjectMatch;
    const group = OM ? OM.duplicateGroups(allObjects, photosByObject).find((g) => g.primary.id === obj.id || g.others.some((o) => o.id === obj.id)) : null;
    const suggested = group ? [group.primary].concat(group.others).filter((o) => o.id !== obj.id) : [];
    window.UI.openManageObject({
      obj,
      photoCount: (photosByObject[obj.id] || []).length,
      objectsList: allObjects,
      suggested,
      onMerge: async (intoId) => { await mergeAndSync(obj.id, intoId); location.hash = '#/object/' + encodeURIComponent(intoId); route(); },
      onDelete: async () => {
        await window.Catalog.deleteObject(obj.id);
        await refreshData();
        kickSync();
        location.hash = '#/';
        route();
      },
    });
  }

  /** Junta fichas e manda as mudanças (fotos movidas + ficha apagada) pra nuvem. */
  async function mergeAndSync(fromId, intoId) {
    await window.Catalog.mergeObjects(fromId, intoId);
    await refreshData();
    kickSync();
  }

  function kickSync() {
    if (syncReady()) triggerSync({ interactive: false }).catch(() => {});
  }

  async function maybeFetchWiki(obj) {
    if (obj.wikiExtract && window.Wiki.isAstro(obj.wikiExtract)) return; // já em cache no objeto (e é do assunto certo)
    const candidates = [obj.catalog, obj.commonName].filter((s) => s && s !== '—');
    if (!candidates.length) return;

    const result = await window.Wiki.fetchBestSummary(candidates);
    const contentEl = document.getElementById('wiki-content');
    if (!result) {
      if (contentEl) contentEl.innerHTML = '<p class="hint">Não encontramos um resumo pra esse alvo na Wikipédia.</p>';
      return;
    }
    if (contentEl) {
      contentEl.innerHTML = `<p class="wiki-text">${escapeHtmlLite(result.extract)}</p>${result.pageUrl ? `<a href="${result.pageUrl}" target="_blank" rel="noopener" class="wiki-link">Ler mais na Wikipédia →</a>` : ''}`;
    }
    // cacheia no objeto pra não buscar de novo
    // touch:false — é só cache local, não precisa reenviar o alvo pra nuvem por isso
    await window.DB.upsertObject({ ...obj, wikiExtract: result.extract, wikiUrl: result.pageUrl }, { touch: false });
    const idx = allObjects.findIndex((o) => o.id === obj.id);
    if (idx >= 0) allObjects[idx] = { ...obj, wikiExtract: result.extract, wikiUrl: result.pageUrl };
  }

  function wireGlobalEvents() {
    document.getElementById('btn-new-photo').addEventListener('click', () => triggerFilePick(null));

    document.getElementById('global-search').addEventListener('input', (e) => {
      searchTerm = e.target.value;
      if (!location.hash.startsWith('#/object')) renderCatalogView();
    });

    document.querySelectorAll('.chip[data-type]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const type = chip.dataset.type;
        activeTypeFilter = activeTypeFilter === type ? null : type;
        document.querySelectorAll('.chip[data-type]').forEach((c) => c.classList.toggle('is-active', c.dataset.type === activeTypeFilter));
        renderCatalogView();
      });
    });

    const fileInput = document.getElementById('global-dropzone-input');
    fileInput.addEventListener('change', (e) => {
      if (e.target.files.length) handleIncomingFile(e.target.files[0], fileInput.dataset.objectIdHint || null);
      e.target.value = '';
      delete fileInput.dataset.objectIdHint;
    });

    const detailInput = document.getElementById('detail-upload-input');
    detailInput.addEventListener('change', (e) => {
      const parentPhotoId = Number(detailInput.dataset.parentPhotoId);
      if (e.target.files.length) handleIncomingDetailFile(e.target.files[0], parentPhotoId);
      e.target.value = '';
      delete detailInput.dataset.parentPhotoId;
    });

    document.getElementById('btn-import-atlas').addEventListener('click', () => {
      document.getElementById('atlas-file-input').click();
    });
    document.getElementById('atlas-file-input').addEventListener('change', async (e) => {
      if (!e.target.files.length) return;
      await handleAtlasImport(e.target.files[0]);
      e.target.value = '';
    });

    document.getElementById('btn-new-object').addEventListener('click', () => openAddObjectFlow());

    document.getElementById('btn-view-atlas-suggestion').addEventListener('click', () => {
      if (lastAtlasRanked) renderAtlasPanel(lastAtlasRanked);
    });

    document.getElementById('btn-view-plan').addEventListener('click', () => { location.hash = '#/plan'; });
    document.getElementById('btn-view-coverage').addEventListener('click', () => { location.hash = '#/coverage'; });
    document.getElementById('btn-view-dashboard').addEventListener('click', () => { location.hash = '#/dashboard'; });
    document.getElementById('btn-view-landscapes').addEventListener('click', () => { location.hash = '#/landscapes'; });
    document.getElementById('btn-view-moon').addEventListener('click', () => { location.hash = '#/moon'; });
    document.getElementById('btn-view-sun').addEventListener('click', () => { location.hash = '#/sun'; });
    document.getElementById('btn-view-deep').addEventListener('click', () => { location.hash = '#/deep'; });
    document.getElementById('btn-view-studio').addEventListener('click', () => { location.hash = '#/studio'; });
    document.getElementById('btn-view-photometry').addEventListener('click', () => { location.hash = '#/photometry'; });
    document.getElementById('btn-view-iss').addEventListener('click', () => { location.hash = '#/iss'; });
    document.getElementById('btn-view-insta').addEventListener('click', () => { location.hash = '#/insta'; });

    document.getElementById('btn-backup').addEventListener('click', handleBackup);

    document.getElementById('btn-restore').addEventListener('click', () => {
      document.getElementById('restore-file-input').click();
    });
    document.getElementById('restore-file-input').addEventListener('change', async (e) => {
      if (e.target.files.length) await handleRestore(e.target.files[0]);
      e.target.value = '';
    });
  }

  async function handleBackup() {
    const data = await window.DB.exportAll();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `s30-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleRestore(file) {
    if (!confirm('Isso vai adicionar os dados do backup ao que você já tem (objetos existentes são atualizados; fotos que já existem aqui são ignoradas). Continuar?')) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const result = await window.DB.importAll(data);
      await refreshData();
      route();
      alert(`Restaurado: ${result.objectsCount} objetos, ${result.photosCount} fotos novas` +
        (result.skippedCount ? ` (${result.skippedCount} já existiam e foram ignoradas).` : '.'));
    } catch (err) {
      alert('Não consegui restaurar esse backup: ' + err.message);
    }
  }

  function openAddObjectFlow() {
    window.UI.openAddObjectForm({
      objectsList: allObjects,
      onSubmit: async (formData) => {
        const cat = formData.catalog && formData.catalog !== '—' ? formData.catalog : '';
        const name = cat && window.ObjectMatch && window.ObjectMatch.lookup(cat) ? cat : formData.commonName;
        const { object: created, how } = await window.Catalog.resolveOrCreate({ name, type: formData.type, forceNew: formData.forceNew });
        if (how === 'existing') alert(`Você já tem esse alvo: ${created.catalog !== '—' ? created.catalog + ' — ' : ''}${created.commonName}. Abrindo a ficha.`);
        await refreshData();
        location.hash = `#/object/${encodeURIComponent(created.id)}`;
        route();
      },
    });
  }

  function triggerFilePick(objectIdHint) {
    const fileInput = document.getElementById('global-dropzone-input');
    if (objectIdHint) fileInput.dataset.objectIdHint = objectIdHint;
    fileInput.click();
  }

  function triggerDetailFilePick(parentPhotoId) {
    const detailInput = document.getElementById('detail-upload-input');
    detailInput.dataset.parentPhotoId = parentPhotoId;
    detailInput.click();
  }

  async function handleIncomingDetailFile(file, parentPhotoId) {
    const parentPhoto = Object.values(photosByObject).flat().find((p) => p.id === parentPhotoId);
    if (!parentPhoto) return;

    window.UI.openDetailUploadForm({
      file,
      parentPhoto,
      onSubmit: async ({ notes }) => {
        let thumbBlob = null;
        try { thumbBlob = await window.Upload.makeThumbnail(file, 480); } catch (e) { /* segue sem thumb */ }
        const photo = {
          objectId: parentPhoto.objectId,
          blob: file,
          thumbBlob,
          fileName: file.name,
          captureDate: parentPhoto.captureDate,
          isDetail: true,
          parentPhotoId: parentPhoto.id,
          notes: notes || '',
          exposureSeconds: null,
          frames: null,
          secondsPerFrame: null,
          gain: null,
          filterUsed: null,
          dither: false,
          captureSoftware: null,
          location: null,
          exifRaw: null,
          addedAt: new Date().toISOString(),
        };
        const photoId = await window.DB.addPhoto(photo);
        pushPhotoInBackground(photoId);
        await refreshData();
        route();
      },
      onCancel: () => {},
    });
  }

  /** Arquivo FITS como foto: vira JPEG pra exibir, guarda o .fit original e preenche tudo pelo cabeçalho. */
  async function handleIncomingFits(fitsFile, objectIdHint) {
    const toast = document.createElement('div');
    toast.className = 'fits-toast';
    toast.textContent = 'Lendo o FITS…';
    document.body.appendChild(toast);
    let orig; let conv;
    try {
      orig = await window.OriginalFile.read(fitsFile);
      conv = await window.FitsDecode.toImageFile(fitsFile);
    } catch (e) {
      toast.remove();
      alert('Não consegui abrir esse FITS: ' + (e && e.message ? e.message : e));
      return;
    }
    toast.remove();
    const target = String((orig.fits && orig.fits.OBJECT) || '').toLowerCase();
    const filt = String((orig.fits && orig.fits.FILTER) || '').toLowerCase();
    let hint = objectIdHint;
    if (!hint) {
      if (/\b(sun|sol|solar)\b/.test(target) || /solar/.test(filt)) hint = 'SOL';
      else if (/\b(moon|lua|luna)\b/.test(target)) hint = 'LUA';
    }
    if (hint === 'SOL' && !allObjects.find((o) => o.id === 'SOL')) { await window.Catalog.createCustomObject({ id: 'SOL', commonName: 'Sol', type: 'planeta' }); await refreshData(); }
    return handleIncomingFile(conv.file, hint, { orig, originalBlob: fitsFile, name: fitsFile.name });
  }

  /**
   * Adivinha o alvo de um arquivo novo: cabeçalho OBJECT do FITS, nome do arquivo do Seestar
   * ("Stacked_210_M 8_10.0s_…") ou, por último, as coordenadas do FITS.
   * → { hint: id de ficha existente } | { newName: nome pra ficha nova } | {}
   */
  function guessTarget(fileName, fits) {
    const OM = window.ObjectMatch;
    if (!OM) return {};
    const objName = fits && fits.OBJECT ? String(fits.OBJECT).trim() : '';
    if (objName) { const ex = OM.findExisting(objName, allObjects); if (ex) return { hint: ex.id }; }
    let ref = (objName && OM.lookup(objName)) || OM.fromFileName(fileName);
    if (!ref) { const c = OM.fitsCoords(fits); if (c) ref = OM.nearest(c.ra, c.dec); }
    if (!ref) return {};
    const ex = OM.findExisting(OM.label(ref), allObjects);
    return ex ? { hint: ex.id } : { newName: OM.displayName(ref) };
  }

  async function handleIncomingFile(file, objectIdHint, fromFits) {
    if (!fromFits && window.FitsDecode && window.FitsDecode.isFits(file)) return handleIncomingFits(file, objectIdHint);
    const exif = fromFits ? Object.assign({}, fromFits.orig.exif) : await window.Upload.extractExif(file);
    const activeLoc = window.Locations.getActive();
    const guess = objectIdHint ? {} : guessTarget(fromFits ? fromFits.name : file.name, fromFits && fromFits.orig && fromFits.orig.fits);
    window.UI.openUploadForm({
      file,
      exif,
      objectIdHint: objectIdHint || guess.hint,
      newNameGuess: guess.newName || '',
      objectsList: allObjects,
      defaultLocation: activeLoc && !(activeLoc.isGps && !activeLoc.nearName) ? activeLoc.name : '',
      preOrig: fromFits ? fromFits.orig : null,
      onSubmit: async (formData) => {
        if (fromFits) { formData.orig = formData.orig || fromFits.orig; formData.originalBlob = fromFits.originalBlob; }
        const { photoId, objectId } = await window.Upload.savePhoto(file, exif, formData);
        if (syncReady()) {
          const obj = await window.DB.getObject(objectId);
          if (obj) window.Sync.uploadObject(obj).catch(() => {});
        }
        pushPhotoInBackground(photoId);
        await refreshData();
        const savedObj = allObjects.find((o) => o.id === objectId);
        location.hash = savedObj && savedObj.type === 'paisagem' ? '#/mw/' + photoId : objectId === 'LUA' ? '#/lua/' + photoId : objectId === 'SOL' ? '#/sol/' + photoId : `#/object/${encodeURIComponent(objectId)}`;
        route();
      },
      onCancel: () => {},
    });
  }

  function openSessionFlow(objectId) {
    const activeLoc = window.Locations.getActive();
    window.UI.openSessionForm({
      objectId,
      objectsList: allObjects,
      defaultLocation: activeLoc && !(activeLoc.isGps && !activeLoc.nearName) ? activeLoc.name : '',
      onSubmit: async (formData) => {
        const { photoId: sessionId, objectId: savedObjectId } = await window.Upload.saveSession(formData);
        pushPhotoInBackground(sessionId);
        await refreshData();
        location.hash = `#/object/${encodeURIComponent(savedObjectId)}`;
        route();
      },
    });
  }

  // ---------- Import do ATLAS ----------

  const ATLAS_SCORE_FLOOR = 70; // ignora "Tough"/score baixo — irrelevante pro S30
  const ATLAS_MAX_SUGGESTIONS = 20;

  async function handleAtlasImport(file) {
    let raw;
    try {
      const text = await file.text();
      raw = JSON.parse(text);
    } catch (err) {
      alert('Não consegui ler esse arquivo. Confere se é o JSON exportado do ATLAS.');
      return;
    }
    if (!Array.isArray(raw)) {
      alert('Formato inesperado — esperava uma lista de alvos do ATLAS.');
      return;
    }

    const targets = window.Atlas.parseExport(raw).filter((t) => t.score >= ATLAS_SCORE_FLOOR);
    localStorage.setItem('s30-atlas-last-import', JSON.stringify({
      importedAt: new Date().toISOString(),
      targets: targets.map((t) => ({
        catalogId: t.catalogId,
        score: t.score,
        label: t.label,
        bestTime: t.bestTime ? t.bestTime.toISOString() : null,
        durationHours: t.durationHours,
      })),
    }));
    const matches = window.Atlas.matchAgainstCatalog(targets, allObjects);

    const ranked = matches
      .map(({ target, matchedObject }) => {
        let accumulatedSeconds = 0;
        let priority = target.score;
        let reason = 'Alvo novo — ainda não catalogado';

        if (matchedObject) {
          const photos = photosByObject[matchedObject.id] || [];

          if (matchedObject.type === 'planeta') {
            // lucky imaging não acumula exposureSeconds — usa nº de sessões como
            // proxy de progresso; nunca zera prioridade (sempre vale repetir Lua/Sol)
            const sessionsCount = photos.length;
            const gapFactor = sessionsCount === 0 ? 1 : Math.max(0.2, 1 - sessionsCount * 0.15);
            priority = target.score * (0.4 + 0.6 * gapFactor);
            reason = sessionsCount === 0 ? 'Alvo novo (lucky imaging)' : `Repetir — ${sessionsCount} sessão(ões) já feitas`;
          } else {
            accumulatedSeconds = photos.reduce((acc, p) => acc + (p.exposureSeconds || 0), 0);
            const exposureTarget = window.Catalog.getExposureTarget(matchedObject);
            const targetMinutes = exposureTarget.targetMinutes || 60;
            const ratio = Math.min(1, (accumulatedSeconds / 60) / targetMinutes);
            const gapFactor = 1 - ratio; // 1 = não começou, 0 = meta batida
            priority = target.score * (0.4 + 0.6 * gapFactor);
            reason = photos.length === 0 ? 'Alvo novo — ainda não catalogado' : `Completar — ${Math.round(ratio * 100)}% da meta de exposição`;

            // se já tem histórico de SNR, pesa pelo retorno marginal real de continuar
            const withSnr = photos.filter((p) => p.snrProxy != null);
            if (withSnr.length >= 2) {
              const prediction = window.Analysis.predictImprovement(
                withSnr.map((p) => ({ exposureSeconds: p.exposureSeconds, snrProxy: p.snrProxy }))
              );
              if (prediction && prediction.improvementPct != null) {
                const snrFactor = Math.min(1, Math.max(0.3, prediction.improvementPct / 30));
                priority *= snrFactor;
                reason += ` · +30min deve render ~${prediction.improvementPct}% de SNR`;
              }
            }
          }
        }

        return { target, matchedObject, accumulatedSeconds, priority, reason };
      })
      .sort((a, b) => b.priority - a.priority)
      .slice(0, ATLAS_MAX_SUGGESTIONS);

    lastAtlasRanked = ranked;
    atlasTopIds = new Set(
      ranked.filter((r) => r.matchedObject).slice(0, 5).map((r) => r.matchedObject.id)
    );
    document.getElementById('btn-view-atlas-suggestion').style.display = 'block';

    renderAtlasPanel(ranked);
    route(); // reaplica a view atual pra já mostrar o destaque top5 no grid
  }

  function renderAtlasPanel(ranked) {
    const container = document.getElementById('atlas-panel-container');
    container.innerHTML = window.UI.renderAtlasSuggestions(ranked);
    window.UI.wireAtlasSuggestions(ranked, {
      onClose: () => { container.innerHTML = ''; }, // só esconde — lastAtlasRanked continua guardado
      onAddNew: async (target) => {
        const created = await window.Catalog.createCustomObject({
          id: target.catalogId,
          commonName: target.displayName,
          catalog: target.catalogIdRaw,
          type: target.type,
        });
        // guarda RA/Dec/tamanho vindos do ATLAS no objeto criado
        await window.DB.upsertObject({ ...created, ra: target.ra, dec: target.dec });
        await refreshData();
        renderCatalogView();
        alert(`${target.displayName} adicionado ao catálogo.`);
      },
    });
  }

  return { init, refreshData };
})();

document.addEventListener('DOMContentLoaded', () => {
  window.App.init();
});
