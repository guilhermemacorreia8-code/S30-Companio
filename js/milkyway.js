/**
 * MilkyWay - seção Via Láctea: galeria por viagem com mapa-múndi ("Meus céus")
 * e ficha de cada foto (lugar no mapa com relevo/satélite, altitude, direção da
 * câmera e ficha técnica lida do EXIF).
 *
 * Lugares = itens da lista de Locais (sincronizam pelo Drive), com campos extras:
 *   { kind:'foto', elevation, country, region, bortle }
 * Foto de Via Láctea = foto de um objeto tipo "paisagem", com campos extras:
 *   { placeId, trip, heading }
 *
 * APIs grátis usadas: tiles OpenStreetMap / OpenTopoMap / Esri (mapa),
 * Open-Meteo Elevation (altitude), Nominatim (busca e nome do lugar).
 */
window.MilkyWay = (function () {
  const LEAFLET_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
  const LEAFLET_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
  const LAYERS = {
    relevo: { label: 'Relevo', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', maxZoom: 17, attribution: '© OpenStreetMap · © OpenTopoMap (CC-BY-SA)' },
    satelite: { label: 'Satélite', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxZoom: 18, attribution: '© Esri, Maxar, Earthstar Geographics' },
    mapa: { label: 'Mapa', url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19, attribution: '© OpenStreetMap' },
  };
  const DIRS = ['N', 'NNE', 'NE', 'ENE', 'L', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  const BORTLE_TXT = {
    1: 'céu escuro excelente', 2: 'céu escuro típico', 3: 'céu rural', 4: 'rural/subúrbio',
    5: 'subúrbio', 6: 'subúrbio claro', 7: 'transição p/ cidade', 8: 'cidade', 9: 'centro de cidade grande',
  };

  let photos = []; // fotos de Via Láctea (com .obj), atualizadas pelo app a cada refresh
  let leafletPromise = null;
  let maps = [];
  let heroUrl = null;

  // ---------- utilidades ----------

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function fmtDate(iso, withTime) {
    if (!iso) return '—';
    const d = new Date(iso);
    const day = d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
    return withTime ? `${day} · ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : day;
  }

  function kmBetween(a, b) {
    const R = 6371;
    const toR = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toR;
    const dLon = (b.lon - a.lon) * toR;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function dirLabel(deg) {
    return DIRS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
  }

  function isPano(p) {
    return p.compositionType === 'panoramica';
  }

  function compLabel(p) {
    if (p.compositionType === 'panoramica') return `Panorâmica${p.panelCount ? ` · ${p.panelCount} painéis` : ''}`;
    if (p.compositionType === 'ceu') return 'Foto única · só céu';
    return 'Foto única';
  }

  function bortleOptions(sel) {
    return [1, 2, 3, 4, 5, 6, 7, 8, 9].map((b) => `<option value="${b}" ${Number(sel) === b ? 'selected' : ''}>Bortle ${b} — ${BORTLE_TXT[b]}</option>`).join('');
  }

  // ---------- dados ----------

  function setPhotos(list) {
    photos = list.slice().sort((a, b) => new Date(b.captureDate) - new Date(a.captureDate));
  }

  function tripNames() {
    return [...new Set(photos.map((p) => p.trip).filter(Boolean))].sort();
  }

  function placeOf(p) {
    if (!p || !p.placeId) return null;
    return window.Locations.getAll().find((l) => l.id === p.placeId) || null;
  }

  function nearestPlace(lat, lon, maxKm) {
    let best = null;
    window.Locations.getAll().forEach((l) => {
      const d = kmBetween({ lat, lon }, l);
      if (d <= maxKm && (!best || d < best.d)) best = { place: l, d };
    });
    return best;
  }

  async function fetchJson(url) {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function fetchElevation(lat, lon) {
    try {
      const j = await fetchJson(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}`);
      return j.elevation && j.elevation.length ? Math.round(j.elevation[0]) : null;
    } catch (e) { return null; }
  }

  async function reverseGeocode(lat, lon) {
    try {
      const j = await fetchJson(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=12&accept-language=pt-BR&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`);
      const a = j.address || {};
      const local = a.village || a.town || a.city || a.municipality || a.county || a.state_district || a.state || '';
      return { local, region: a.state || '', country: a.country || '', countryCode: (a.country_code || '').toUpperCase() };
    } catch (e) { return null; }
  }

  async function searchPlaces(q) {
    try {
      const j = await fetchJson(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=pt-BR&q=${encodeURIComponent(q)}`);
      return j.map((r) => ({ name: r.display_name, lat: Number(r.lat), lon: Number(r.lon) }));
    } catch (e) { return []; }
  }

  // ---------- Leaflet ----------

  function ensureLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = LEAFLET_CSS;
      document.head.appendChild(css);
      const s = document.createElement('script');
      s.src = LEAFLET_JS;
      s.onload = () => resolve(window.L);
      s.onerror = () => { leafletPromise = null; reject(new Error('Leaflet não carregou')); };
      document.head.appendChild(s);
    });
    return leafletPromise;
  }

  function destroyMaps() {
    maps.forEach((m) => { try { m.remove(); } catch (e) { /* já removido */ } });
    maps = [];
  }

  function baseLayers(L) {
    const out = {};
    Object.entries(LAYERS).forEach(([k, v]) => {
      out[v.label] = L.tileLayer(v.url, { maxZoom: v.maxZoom, attribution: v.attribution, subdomains: 'abc' });
    });
    return out;
  }

  async function makeMap(el, opts) {
    const L = await ensureLeaflet();
    if (!el.isConnected) return null;
    const map = L.map(el, { zoomControl: true, attributionControl: true, worldCopyJump: true });
    const layers = baseLayers(L);
    const pref = localStorage.getItem('s30-mw-layer') || 'Relevo';
    (layers[opts.layer || pref] || layers.Relevo).addTo(map);
    L.control.layers(layers, null, { collapsed: window.innerWidth < 700, position: 'topright' }).addTo(map);
    map.on('baselayerchange', (e) => localStorage.setItem('s30-mw-layer', e.name));
    maps.push(map);
    return { L, map };
  }

  /** Cone do campo de visão da câmera, a partir do lugar, na direção `heading`. */
  function fovCone(L, place, heading, hfov, km) {
    const pts = [[place.lat, place.lon]];
    const half = Math.min(170, hfov) / 2;
    for (let a = heading - half; a <= heading + half + 0.01; a += Math.max(2, half / 8)) {
      const r = (a * Math.PI) / 180;
      const dLat = (km / 111.32) * Math.cos(r);
      const dLon = (km / (111.32 * Math.cos((place.lat * Math.PI) / 180))) * Math.sin(r);
      pts.push([place.lat + dLat, place.lon + dLon]);
    }
    return L.polygon(pts, { color: '#e8935a', weight: 1.5, fillColor: '#e8935a', fillOpacity: 0.18 });
  }

  // ---------- ficha técnica ----------

  function techInfo(p) {
    const x = p.exifRaw || {};
    const f = x.focalLength || null;
    const f35 = x.focalLength35 || null;
    const crop = f && f35 ? f35 / f : null;
    const t = x.exposureTimeSeconds || null;
    const rows = [];
    const cam = [x.cameraMake, x.cameraModel].filter(Boolean).join(' ').replace(/^(\w+) \1/i, '$1');
    if (cam) rows.push(['Câmera', cam]);
    if (x.lensModel) rows.push(['Lente', x.lensModel]);
    else if (p.focalLength) rows.push(['Lente', p.focalLength]);
    if (f) rows.push(['Focal', `${Math.round(f)} mm${f35 && f35 !== Math.round(f) ? ` (equiv. ${f35} mm)` : ''}`]);
    if (x.fNumber) rows.push(['Abertura', `f/${x.fNumber}`]);
    if (x.iso) rows.push(['ISO', String(x.iso)]);
    if (t) rows.push(['Exposição', t >= 1 ? `${t}s` : `1/${Math.round(1 / t)}s`]);
    rows.push(['Composição', compLabel(p)]);
    if (x.software) rows.push(['Editado em', x.software]);

    // rastro de estrelas: regra dos 500 (folgada) e NPF (rigorosa, depende do pixel)
    let trail = null;
    if (f && f35 && t && t >= 1) {
      const r500 = 500 / f35;
      let npf = null;
      // pixel: do sensor (arquivo original) ou estimado pelo tamanho da imagem
      const pitch = x.pixelPitchUm || (crop && x.imageWidth && x.imageWidth >= 3000 ? ((36 / crop) * 1000) / x.imageWidth : null);
      if (pitch && x.fNumber) npf = (35 * x.fNumber + 30 * pitch) / f;
      let cls = 'good';
      let txt;
      if (npf && t <= npf * 1.05) txt = 'Estrelas pontuais: dentro do limite NPF (o mais rigoroso).';
      else if (t <= r500 * 1.05) { cls = 'mid'; txt = 'Leve alongamento nas estrelas ao dar zoom (passa na regra dos 500, não na NPF).'; }
      else { cls = 'low'; txt = 'Acima dos limites: estrelas viram traço, a não ser que você tenha usado tracker ou empilhamento.'; }
      trail = { cls, txt, used: t, r500, npf };
    }
    return { rows, trail, hfov: f35 ? (2 * Math.atan(18 / f35) * 180) / Math.PI : null };
  }

  /** Relê o EXIF completo do arquivo guardado (fotos enviadas antes da leitura de lente/GPS). */
  async function maybeRereadExif(p, onUpdate) {
    const x = p.exifRaw || {};
    if ('lensModel' in x) return;
    const blob = p.originalBlob || p.blob;
    if (!(blob instanceof Blob) || !/jpe?g|tiff?/i.test(blob.type || '')) return;
    const parsed = await window.ExifParser.parse(new File([blob], p.fileName || 'foto.jpg', { type: blob.type }));
    if (!parsed || !parsed.cameraModel) {
      await onUpdate({ exifRaw: Object.assign({}, x, { lensModel: null }) }, { silent: true });
      return;
    }
    await onUpdate({ exifRaw: Object.assign({}, x, parsed) }, { silent: false });
  }

  // ---------- seletor de lugar (modal) ----------

  function openPlacePicker({ lat, lon, title, onPicked }) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay mw-picker';
    overlay.innerHTML = `
      <div class="modal mw-picker__modal">
        <h2 class="modal__title">${esc(title || 'Onde foi feita esta foto?')}</h2>
        <div class="mw-picker__search">
          <input type="text" id="mw-search" placeholder="Buscar lugar (ex: Valle de la Luna)" />
          <button class="btn-secondary" id="mw-search-btn">Buscar</button>
          <button class="btn-secondary" id="mw-gps-btn" title="Usar a localização deste aparelho">📍 GPS</button>
        </div>
        <div class="mw-picker__results" id="mw-results"></div>
        <div class="mw-picker__map" id="mw-picker-map"></div>
        <p class="hint" id="mw-picker-hint">Toque no mapa no ponto exato de onde você fotografou. Dá pra arrastar o pino.</p>
        <div class="mw-picker__near" id="mw-near"></div>
        <div class="form-field--row">
          <div class="form-field"><label>Nome do lugar</label><input type="text" id="mw-name" placeholder="ex: Valle de la Luna" /></div>
          <div class="form-field"><label>País</label><input type="text" id="mw-country" placeholder="ex: Chile" /></div>
        </div>
        <div class="form-field">
          <label>Céu (escala Bortle) — <a href="https://www.lightpollutionmap.info" target="_blank" rel="noopener">ver no mapa de poluição luminosa</a></label>
          <select id="mw-bortle">${bortleOptions(2)}</select>
        </div>
        <div class="mw-picker__elev" id="mw-elev"></div>
        <div class="modal__actions">
          <button class="btn-secondary" id="mw-cancel">Cancelar</button>
          <button class="btn-primary" id="mw-save" disabled>Salvar lugar</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const $ = (id) => overlay.querySelector('#' + id);
    let marker = null;
    let picked = null;
    let geoToken = 0;
    let mapObj = null;

    const close = () => { if (mapObj) { try { mapObj.map.remove(); } catch (e) { /* ok */ } } overlay.remove(); };
    $('mw-cancel').addEventListener('click', close);

    function showNear() {
      const near = picked ? nearestPlace(picked.lat, picked.lon, 5) : null;
      $('mw-near').innerHTML = near
        ? `<button class="btn-secondary" id="mw-use-near">Usar lugar já salvo: <strong>${esc(near.place.name)}</strong> (${near.d < 1 ? Math.round(near.d * 1000) + ' m' : near.d.toFixed(1) + ' km'})</button>`
        : '';
      const b = $('mw-use-near');
      if (b) b.addEventListener('click', () => { close(); onPicked(near.place.id); });
    }

    async function setPoint(la, lo, nameHint) {
      picked = { lat: la, lon: lo, elevation: null };
      $('mw-save').disabled = false;
      if (mapObj) {
        if (!marker) {
          marker = mapObj.L.marker([la, lo], { draggable: true }).addTo(mapObj.map);
          marker.on('dragend', () => { const ll = marker.getLatLng(); setPoint(ll.lat, ll.lng); });
        } else marker.setLatLng([la, lo]);
      }
      showNear();
      const token = ++geoToken;
      $('mw-elev').textContent = `${la.toFixed(5)}, ${lo.toFixed(5)} · buscando altitude…`;
      const [elev, geo] = await Promise.all([fetchElevation(la, lo), reverseGeocode(la, lo)]);
      if (token !== geoToken) return;
      picked.elevation = elev;
      if (geo) { picked.region = geo.region; picked.countryCode = geo.countryCode; }
      $('mw-elev').textContent = `${la.toFixed(5)}, ${lo.toFixed(5)}${elev != null ? ` · altitude ${elev.toLocaleString('pt-BR')} m` : ''}`;
      if (!$('mw-name').value || $('mw-name').dataset.auto === '1') { $('mw-name').value = nameHint || (geo && geo.local) || ''; $('mw-name').dataset.auto = '1'; }
      if (!$('mw-country').value && geo) $('mw-country').value = geo.country;
    }
    $('mw-name').addEventListener('input', () => { $('mw-name').dataset.auto = '0'; });

    makeMap($('mw-picker-map'), { layer: 'Satélite' }).then((m) => {
      if (!m) return;
      mapObj = m;
      if (lat != null && lon != null) { m.map.setView([lat, lon], 12); setPoint(lat, lon); } else m.map.setView([-22, -55], 3);
      m.map.on('click', (e) => setPoint(e.latlng.lat, e.latlng.lng));
      setTimeout(() => m.map.invalidateSize(), 120);
    }).catch(() => { $('mw-picker-map').innerHTML = '<p class="hint" style="padding:20px">Sem internet pro mapa agora.</p>'; });

    const doSearch = async () => {
      const q = $('mw-search').value.trim();
      if (!q) return;
      $('mw-results').innerHTML = '<p class="hint">Buscando…</p>';
      const res = await searchPlaces(q);
      $('mw-results').innerHTML = res.length
        ? res.map((r, i) => `<button class="mw-result" data-i="${i}">${esc(r.name)}</button>`).join('')
        : '<p class="hint">Nada encontrado — tente outro nome ou toque direto no mapa.</p>';
      overlay.querySelectorAll('.mw-result').forEach((b) => b.addEventListener('click', () => {
        const r = res[Number(b.dataset.i)];
        $('mw-results').innerHTML = '';
        if (mapObj) mapObj.map.setView([r.lat, r.lon], 13);
        setPoint(r.lat, r.lon, r.name.split(',')[0]);
      }));
    };
    $('mw-search-btn').addEventListener('click', doSearch);
    $('mw-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
    $('mw-gps-btn').addEventListener('click', () => {
      if (!navigator.geolocation) return;
      navigator.geolocation.getCurrentPosition((pos) => {
        if (mapObj) mapObj.map.setView([pos.coords.latitude, pos.coords.longitude], 14);
        setPoint(pos.coords.latitude, pos.coords.longitude);
      }, () => alert('Não consegui pegar o GPS deste aparelho.'), { enableHighAccuracy: true, timeout: 15000 });
    });

    $('mw-save').addEventListener('click', () => {
      if (!picked) return;
      const name = $('mw-name').value.trim() || 'Lugar sem nome';
      const id = window.Locations.add({
        name, lat: picked.lat, lon: picked.lon,
        bortle: Number($('mw-bortle').value),
        kind: 'foto',
        elevation: picked.elevation,
        country: $('mw-country').value.trim() || null,
        region: picked.region || null,
      });
      close();
      onPicked(id);
    });
  }

  // ---------- página inicial (galeria + mapa-múndi) ----------

  function statsHtml() {
    const placeIds = new Set(photos.map((p) => p.placeId).filter(Boolean));
    const places = window.Locations.getAll().filter((l) => placeIds.has(l.id));
    const countries = new Set(places.map((l) => (l.country || '').trim()).filter(Boolean));
    const highest = places.filter((l) => l.elevation != null).sort((a, b) => b.elevation - a.elevation)[0];
    const darkest = places.filter((l) => l.bortle).sort((a, b) => a.bortle - b.bortle)[0];
    const panos = photos.filter(isPano).length;
    const items = [
      ['Fotos', `${photos.length}`, panos ? `${panos} panorâmica${panos > 1 ? 's' : ''}` : ''],
      ['Lugares', `${places.length}`, countries.size ? `${countries.size} ${countries.size > 1 ? 'países' : 'país'}` : ''],
      ['Viagens', `${tripNames().length}`, ''],
      ['Mais alto', highest ? `${highest.elevation.toLocaleString('pt-BR')} m` : '—', highest ? highest.name : ''],
      ['Céu mais escuro', darkest ? `Bortle ${darkest.bortle}` : '—', darkest ? darkest.name : ''],
    ];
    return `<div class="mw-stats">${items.map(([k, v, s]) => `<div class="mw-stat"><span>${k}</span><strong>${esc(v)}</strong>${s ? `<em>${esc(s)}</em>` : ''}</div>`).join('')}</div>`;
  }

  function cardHtml(p) {
    const place = placeOf(p);
    return `
      <article class="mw-card" tabindex="0" role="button" data-photo-id="${p.id}">
        <div class="mw-card__frame">
          ${p.thumbUrl ? `<img src="${p.thumbUrl}" alt="" loading="lazy" />` : '<div class="mw-card__empty">sem imagem</div>'}
          <span class="mw-card__badge">${isPano(p) ? 'Panorâmica' : 'Foto única'}</span>
        </div>
        <div class="mw-card__info">
          <div class="mw-card__place">${place ? esc(place.name) : (p.location ? esc(p.location) : '<span class="mw-warn">📍 marcar lugar</span>')}</div>
          <div class="mw-card__meta">${fmtDate(p.captureDate)}${place && place.elevation != null ? ` · ${place.elevation.toLocaleString('pt-BR')} m` : ''}${place && place.bortle ? ` · B${place.bortle}` : ''}</div>
        </div>
      </article>`;
  }

  function groupsHtml() {
    const groups = new Map();
    photos.forEach((p) => {
      const key = p.trip || '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    });
    const ordered = [...groups.entries()].sort((a, b) => {
      if (!a[0]) return 1;
      if (!b[0]) return -1;
      return new Date(b[1][0].captureDate) - new Date(a[1][0].captureDate);
    });
    return ordered.map(([trip, list]) => {
      const places = new Set(list.map((p) => p.placeId).filter(Boolean));
      const dates = list.map((p) => new Date(p.captureDate)).sort((a, b) => a - b);
      const span = dates.length ? `${dates[0].toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' })}${dates[dates.length - 1].getMonth() !== dates[0].getMonth() ? ' – ' + dates[dates.length - 1].toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }) : ''}` : '';
      return `
        <section class="mw-trip">
          <div class="mw-trip__head">
            <h2>${trip ? esc(trip) : 'Sem viagem definida'}</h2>
            <span>${list.length} foto${list.length > 1 ? 's' : ''}${places.size ? ` · ${places.size} lugar${places.size > 1 ? 'es' : ''}` : ''}${span ? ' · ' + span : ''}</span>
          </div>
          <div class="mw-grid">${list.map(cardHtml).join('')}</div>
        </section>`;
    }).join('');
  }

  function renderHome(root, ctx) {
    destroyMaps();
    root.innerHTML = `
      <div class="detail-view mw-view">
        <button class="detail-back" id="btn-back">← Voltar ao catálogo</button>
        <div class="mw-head">
          <h1 class="detail-title__name">🌌 Via Láctea</h1>
          <button class="btn-primary" id="mw-add">+ Foto de Via Láctea</button>
        </div>
        ${photos.length ? statsHtml() : ''}
        ${photos.length ? `
          <div class="panel mw-world">
            <div class="panel__title">Meus céus</div>
            <div class="mw-world__map" id="mw-world-map"></div>
          </div>` : `
          <div class="panel mw-empty">
            <p>Nenhuma foto de Via Láctea ainda. Envie a primeira: o app lê câmera, lente e GPS da foto, e você marca no mapa onde foi.</p>
          </div>`}
        ${groupsHtml()}
      </div>`;

    root.querySelector('#btn-back').addEventListener('click', () => { location.hash = '#/'; });
    root.querySelector('#mw-add').addEventListener('click', ctx.onAddPhoto);
    root.querySelectorAll('.mw-card img').forEach((im) => {
      const mark = () => { if (im.naturalWidth / im.naturalHeight > 2) im.closest('.mw-card').classList.add('mw-card--pano'); };
      if (im.complete) mark(); else im.addEventListener('load', mark);
    });
    root.querySelectorAll('.mw-card').forEach((el) => {
      const open = () => ctx.onOpenPhoto(Number(el.dataset.photoId));
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    });

    const mapEl = root.querySelector('#mw-world-map');
    if (!mapEl) return;
    const byPlace = new Map();
    photos.forEach((p) => {
      const pl = placeOf(p);
      if (!pl) return;
      if (!byPlace.has(pl.id)) byPlace.set(pl.id, { place: pl, list: [] });
      byPlace.get(pl.id).list.push(p);
    });
    if (!byPlace.size) {
      mapEl.innerHTML = '<p class="hint" style="padding:20px">Marque o lugar das fotos (abra uma foto → "Marcar no mapa") e elas aparecem aqui.</p>';
      mapEl.classList.add('mw-world__map--empty');
      return;
    }
    makeMap(mapEl, { layer: 'Relevo' }).then((m) => {
      if (!m) return;
      const pts = [];
      byPlace.forEach(({ place, list }) => {
        pts.push([place.lat, place.lon]);
        const mk = m.L.circleMarker([place.lat, place.lon], { radius: 6 + Math.min(10, list.length * 1.5), color: '#e8935a', weight: 2, fillColor: '#e8935a', fillOpacity: 0.55 }).addTo(m.map);
        const latest = list[0];
        mk.bindPopup(`
          <div class="mw-pop">
            ${latest.thumbUrl ? `<img src="${latest.thumbUrl}" alt="">` : ''}
            <strong>${esc(place.name)}</strong>
            <span>${list.length} foto${list.length > 1 ? 's' : ''}${place.elevation != null ? ` · ${place.elevation.toLocaleString('pt-BR')} m` : ''}</span>
            <button class="mw-pop__btn" data-open="${latest.id}">Abrir</button>
          </div>`);
      });
      m.map.on('popupopen', (e) => {
        const b = e.popup.getElement().querySelector('[data-open]');
        if (b) b.addEventListener('click', () => ctx.onOpenPhoto(Number(b.dataset.open)));
      });
      if (pts.length === 1) m.map.setView(pts[0], 8);
      else m.map.fitBounds(pts, { padding: [40, 40], maxZoom: 9 });
    }).catch(() => { mapEl.innerHTML = '<p class="hint" style="padding:20px">Sem internet pro mapa agora.</p>'; });
  }

  // ---------- ficha da foto ----------

  function renderPhoto(root, p, ctx) {
    destroyMaps();
    if (heroUrl) { URL.revokeObjectURL(heroUrl); heroUrl = null; }
    const place = placeOf(p);
    const x = p.exifRaw || {};
    const tech = techInfo(p);
    const imgBlob = p.blob instanceof Blob ? p.blob : null;
    if (imgBlob) heroUrl = URL.createObjectURL(imgBlob);
    const img = heroUrl || p.thumbUrl;
    const samePlace = place ? photos.filter((o) => o.placeId === place.id && o.id !== p.id) : [];
    const visits = place ? new Set(photos.filter((o) => o.placeId === place.id).map((o) => o.trip || new Date(o.captureDate).toISOString().slice(0, 7))).size : 0;
    const heading = typeof p.heading === 'number' ? p.heading : null;
    const hasGps = Number.isFinite(x.gpsLat) && Number.isFinite(x.gpsLon);

    root.innerHTML = `
      <div class="detail-view mw-view mw-photo">
        <button class="detail-back" id="btn-back">← Via Láctea</button>

        <div class="mw-hero" id="mw-hero">
          ${img ? `<div class="mw-hero__scroll" id="mw-hero-scroll"><div class="mw-stage" id="mw-stage"><img src="${img}" alt="" id="mw-hero-img"><div class="mw-stage__ov" id="mw-overlay"></div></div></div>` : '<div class="mw-hero__empty">Sem imagem neste aparelho</div>'}
          <div class="mw-hero__hint">⟷ arraste para percorrer a panorâmica</div>
        </div>

        <div class="mw-sky" id="mw-sky"></div>

        <div class="mw-title">
          <div>
            <div class="mw-title__kicker">${esc(compLabel(p))}${p.trip ? ' · ' + esc(p.trip) : ''}</div>
            <h1>${place ? esc(place.name) : esc(p.location || 'Via Láctea')}</h1>
            <div class="mw-title__sub">${fmtDate(p.captureDate, true)}${place && place.country ? ' · ' + esc(place.country) : ''}</div>
          </div>
          <div class="mw-title__actions">
            ${heroUrl ? '<button class="btn-secondary" id="mw-full">⤢ Tela cheia</button>' : ''}
            <button class="btn-secondary" id="mw-edit">✏ Editar</button>
            <button class="btn-secondary" id="mw-delete">Excluir</button>
          </div>
        </div>

        <div class="mw-chips">
          ${place && place.elevation != null ? `<span class="mw-chip">⛰ ${place.elevation.toLocaleString('pt-BR')} m</span>` : ''}
          ${place && place.bortle ? `<span class="mw-chip">✦ Bortle ${place.bortle} · ${BORTLE_TXT[place.bortle]}</span>` : ''}
          ${heading != null ? `<span class="mw-chip">🧭 apontada p/ ${dirLabel(heading)} (${Math.round(heading)}°)</span>` : ''}
          ${x.lensModel || p.focalLength ? `<span class="mw-chip">📷 ${esc(x.lensModel || p.focalLength)}</span>` : ''}
        </div>

        <div class="mw-cols">
          <div class="panel mw-place">
            <div class="panel__title">Onde foi ${place ? '<button class="mw-link" id="mw-change-place">trocar lugar</button>' : ''}</div>
            ${place ? `
              <div class="mw-place__map" id="mw-place-map"></div>
              <div class="mw-heading">
                <label>Câmera apontada para</label>
                <div class="mw-heading__row">
                  <select id="mw-heading-select">
                    <option value="">não sei</option>
                    ${DIRS.map((d, i) => `<option value="${i * 22.5}" ${heading != null && dirLabel(heading) === d ? 'selected' : ''}>${d} (${i * 22.5}°)</option>`).join('')}
                  </select>
                  <input type="range" id="mw-heading-range" min="0" max="359" step="1" value="${heading != null ? Math.round(heading) : 180}" ${heading == null ? 'disabled' : ''}>
                </div>
                <p class="hint">O cone laranja mostra o que estava na frente da câmera${tech.hfov ? ` (campo de ~${Math.round(tech.hfov)}° pela lente)` : ''}. Depois, o app vai usar isso pra desenhar o céu na foto.</p>
              </div>`
            : `
              <div class="mw-noplace">
                ${hasGps
                  ? `<p>A foto tem GPS gravado: <strong>${x.gpsLat.toFixed(4)}, ${x.gpsLon.toFixed(4)}</strong>${x.gpsAlt != null ? ` · ${x.gpsAlt} m` : ''}.</p><button class="btn-primary" id="mw-set-place">📍 Confirmar lugar no mapa</button>`
                  : `<p>Marque no mapa onde esta foto foi feita: o app busca altitude, relevo e satélite do ponto, e guarda o lugar pras próximas fotos.</p><button class="btn-primary" id="mw-set-place">📍 Marcar no mapa</button>`}
              </div>`}
          </div>

          <div class="mw-side">
            ${place ? `
              <div class="panel">
                <div class="panel__title">O lugar</div>
                <div class="data-grid">
                  ${[
                    ['Altitude', place.elevation != null ? `${place.elevation.toLocaleString('pt-BR')} m` : '—'],
                    ['Coordenadas', `${place.lat.toFixed(4)}, ${place.lon.toFixed(4)}`],
                    ['Região', [place.region, place.country].filter(Boolean).join(' · ') || '—'],
                    ['Fotos aqui', String(samePlace.length + 1)],
                    ['Visitas', String(visits)],
                  ].map(([k, v]) => `<div class="data-row"><span class="data-row__label">${k}</span><span class="data-row__leader"></span><span class="data-row__value">${esc(v)}</span></div>`).join('')}
                </div>
                <div class="form-field" style="margin-top:12px">
                  <label>Céu deste lugar</label>
                  <select id="mw-place-bortle">${place.bortle ? '' : '<option value="" selected>Bortle? (escolha)</option>'}${bortleOptions(place.bortle)}</select>
                </div>
                <a class="wiki-link" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lon}">Abrir no Google Maps →</a>
              </div>` : ''}

            <div class="panel">
              <div class="panel__title">Ficha técnica</div>
              <div class="data-grid">
                ${tech.rows.map(([k, v]) => `<div class="data-row"><span class="data-row__label">${k}</span><span class="data-row__leader"></span><span class="data-row__value">${esc(v)}</span></div>`).join('')}
              </div>
              ${tech.trail ? `
                <div class="mw-trail mw-trail--${tech.trail.cls}">
                  <div>Rastro de estrelas: você usou <strong>${tech.trail.used}s</strong> · regra dos 500: ${tech.trail.r500.toFixed(0)}s${tech.trail.npf ? ` · NPF: ${tech.trail.npf.toFixed(1)}s` : ''}</div>
                  <div>${esc(tech.trail.txt)}</div>
                </div>` : ''}
              ${!x.cameraModel ? '<p class="hint">Sem dados de câmera nesta imagem (exportes de alguns editores apagam o EXIF).</p>' : ''}
              <div class="mw-orig">
                <button class="btn-secondary" id="mw-orig-btn">📎 ${p.originalMeta ? 'Ler outro arquivo original' : 'Ler dados do arquivo original (RAW/TIFF)'}</button>
                <div class="hint" id="mw-orig-status">${p.originalMeta ? `Dados de <strong>${esc(p.originalMeta.fileName)}</strong> (${p.originalMeta.kind.toUpperCase()}), lidos em ${fmtDate(p.originalMeta.readAt)}.` : 'Um RAW da sessão dá lente, horário com fuso e o pixel do sensor exatos. O arquivo não é guardado.'}</div>
              </div>
            </div>
          </div>
        </div>

        ${p.notes ? `<div class="panel"><div class="panel__title">Notas</div><p class="mw-notes">${esc(p.notes)}</p></div>` : ''}

        ${samePlace.length ? `
          <div class="panel">
            <div class="panel__title">Outras fotos em ${esc(place.name)}</div>
            <div class="mw-strip">${samePlace.map((o) => `
              <button class="mw-strip__item" data-photo-id="${o.id}">
                ${o.thumbUrl ? `<img src="${o.thumbUrl}" alt="">` : '<span>sem imagem</span>'}
                <em>${fmtDate(o.captureDate)}${o.trip ? ' · ' + esc(o.trip) : ''}</em>
              </button>`).join('')}</div>
          </div>` : ''}
      </div>`;

    const $ = (id) => root.querySelector('#' + id);
    $('btn-back').addEventListener('click', () => { location.hash = '#/landscapes'; });
    $('mw-edit').addEventListener('click', ctx.onEdit);
    $('mw-delete').addEventListener('click', () => { if (confirm('Excluir esta foto?')) ctx.onDelete(); });
    if ($('mw-full')) $('mw-full').addEventListener('click', () => window.open(heroUrl, '_blank'));
    root.querySelectorAll('.mw-strip__item').forEach((b) => b.addEventListener('click', () => ctx.onOpenPhoto(Number(b.dataset.photoId))));

    const scroller = $('mw-hero-scroll');
    const heroImg = $('mw-hero-img');
    if (scroller && heroImg) {
      // panorâmica bem larga (> 2:1) vira faixa rolável; vertical ou normal aparece inteira
      const fit = () => {
        if (heroImg.naturalWidth / heroImg.naturalHeight > 2) {
          $('mw-hero').classList.add('mw-hero--pano');
          scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
        }
      };
      if (heroImg.complete) fit(); else heroImg.addEventListener('load', fit);
    }

    const pick = () => openPlacePicker({
      lat: hasGps ? x.gpsLat : (place ? place.lat : null),
      lon: hasGps ? x.gpsLon : (place ? place.lon : null),
      onPicked: (placeId) => { ctx.onPlacesChanged(); ctx.onUpdate({ placeId }); },
    });
    if ($('mw-set-place')) $('mw-set-place').addEventListener('click', pick);
    if ($('mw-change-place')) $('mw-change-place').addEventListener('click', pick);

    if ($('mw-place-bortle')) $('mw-place-bortle').addEventListener('change', (e) => {
      if (!e.target.value) return;
      window.Locations.update(place.id, { bortle: Number(e.target.value) });
      ctx.onPlacesChanged();
      ctx.rerender();
    });

    if (place) {
      let cone = null;
      let mapRef = null;
      const drawCone = (h) => {
        if (!mapRef) return;
        if (cone) { mapRef.map.removeLayer(cone); cone = null; }
        if (h == null) return;
        cone = fovCone(mapRef.L, place, h, tech.hfov || 90, 4).addTo(mapRef.map);
      };
      makeMap($('mw-place-map'), {}).then((m) => {
        if (!m) return;
        mapRef = m;
        m.map.setView([place.lat, place.lon], 13);
        m.L.circleMarker([place.lat, place.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#e8935a', fillOpacity: 1 }).addTo(m.map);
        drawCone(heading);
      }).catch(() => { $('mw-place-map').innerHTML = '<p class="hint" style="padding:20px">Sem internet pro mapa agora.</p>'; });

      const sel = $('mw-heading-select');
      const range = $('mw-heading-range');
      let saveTimer = null;
      const save = (h) => { clearTimeout(saveTimer); saveTimer = setTimeout(() => ctx.onUpdate({ heading: h }, { silent: true }), 500); };
      sel.addEventListener('change', () => {
        if (sel.value === '') { range.disabled = true; drawCone(null); save(null); return; }
        range.disabled = false;
        range.value = sel.value;
        drawCone(Number(sel.value));
        save(Number(sel.value));
      });
      range.addEventListener('input', () => {
        const h = Number(range.value);
        sel.value = String(Math.round(h / 22.5) % 16 * 22.5);
        drawCone(h);
        save(h);
      });
    }

    // fotos com GPS: se já existe lugar salvo a até 3 km, associa sozinho
    if (!place && hasGps) {
      const near = nearestPlace(x.gpsLat, x.gpsLon, 3);
      if (near) { ctx.onUpdate({ placeId: near.place.id }); return; }
    }
    maybeRereadExif(p, ctx.onUpdate).catch(() => {});
    const ob = $('mw-orig-btn');
    if (ob && window.OriginalFile) window.OriginalFile.wireButton(ob, $('mw-orig-status'), async (r) => {
      const fields = window.UI.origFields(r, p.exifRaw, null);
      if (r.form.dateISO) fields.captureDate = r.form.dateISO;
      if (p.skySolve) fields.skySolve = null; // refaz o céu com a lente/horário exatos
      if (!p.focalLength && r.form.lensText) fields.focalLength = r.form.lensText;
      setTimeout(() => ctx.onUpdate(fields), 1800); // deixa ler o resumo antes de redesenhar
    });
    wireSky(p, place, ctx, imgBlob, img);
  }

  // ---------- céu na foto (SkySolver + SkyOverlay) ----------

  const LENSES = [12, 14, 16, 18, 20, 24, 28, 35, 50];

  function wireSky(p, place, ctx, imgBlob, imgUrl) {
    const panel = document.getElementById('mw-sky');
    const ov = document.getElementById('mw-overlay');
    if (!panel) return;
    const sol = p.skySolve && p.skySolve.version === 1 ? p.skySolve : null;
    const SO = window.SkyOverlay;

    function draw() {
      if (!ov) return;
      ov.innerHTML = sol ? SO.buildSvg(sol, { photo: p, place }, SO.getLayers()) : '';
    }

    if (!sol) {
      const x = p.exifRaw || {};
      const f35 = x.focalLength35 || null;
      panel.innerHTML = imgBlob ? `
        <div class="mw-sky__cta">
          <button class="btn-primary" id="mw-solve">✨ Identificar o céu desta foto</button>
          <select id="mw-solve-lens" title="Lente usada (35 mm equivalente)">
            <option value="">${f35 ? `Lente: ${f35} mm (da foto)` : 'Lente: descobrir sozinho'}</option>
            ${LENSES.map((l) => `<option value="${l}">${l} mm</option>`).join('')}
          </select>
          <span class="mw-sky__status" id="mw-solve-status">O app acha as estrelas e reconhece o céu sozinho (pode levar até 1 minuto). Você não precisa apontar nada.</span>
        </div>`
        : '<p class="hint">Pra identificar o céu, a foto em resolução cheia precisa estar neste aparelho.</p>';
      const btn = document.getElementById('mw-solve');
      if (btn) btn.addEventListener('click', async () => {
        const st = document.getElementById('mw-solve-status');
        const lensSel = document.getElementById('mw-solve-lens').value;
        btn.disabled = true;
        try {
          const r = await window.SkySolver.solvePhoto(p.originalBlob && !/tiff?/i.test(p.originalBlob.type || '') ? p.originalBlob : imgBlob, {
            focal35: lensSel ? Number(lensSel) : f35,
            pano: p.compositionType === 'panoramica',
          }, (msg) => { st.textContent = msg; });
          if (r.ok) {
            await ctx.onUpdate({ skySolve: r.solution });
            return;
          }
          st.innerHTML = r.reason === 'poucas-estrelas'
            ? `Achei só ${r.detected} pontos de estrela: a foto parece ter poucas estrelas visíveis (nuvem, céu claro ou muito processada).`
            : `Não consegui reconhecer o céu com segurança (${r.detected} pontos encontrados), mesmo testando outras lentes e só o pedaço do céu. Funciona melhor com a foto original exportada (sem recorte de tela) e menos processada.`;
        } catch (e) {
          console.error(e);
          st.textContent = 'Deu erro ao analisar a foto: ' + e.message;
        }
        btn.disabled = false;
      });
      return;
    }

    const layers = SO.getLayers();
    const centerC = SO.centerConstellation(sol);
    panel.innerHTML = `
      <div class="mw-sky__bar">
        <span class="mw-sky__ok">✓ Céu reconhecido: ${sol.matched} estrelas · centro em ${esc(centerC || '—')} · lente ≈ ${Math.round(sol.f35)} mm${sol.partial ? ' · panorâmica: alinhado no miolo' : ''}</span>
        <div class="mw-sky__layers">
          ${SO.LAYERS.map((l) => `<button class="chip ${layers[l.id] ? 'is-active' : ''}" data-layer="${l.id}">${l.label}</button>`).join('')}
        </div>
        <div class="mw-sky__actions">
          <button class="btn-secondary" id="mw-sky-hide">${layers.hidden ? 'Mostrar desenhos' : 'Ocultar desenhos'}</button>
          <button class="btn-secondary" id="mw-sky-dl">⬇ Baixar com desenhos</button>
          <button class="btn-secondary" id="mw-sky-redo">↺ Refazer</button>
        </div>
        ${layers.horizon && place ? `
          <div class="mw-sky__time">
            Horizonte e planetas dependem do horário: <strong>${SO.photoTime(p).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</strong>
            <button class="chip" data-shift="-60">−1h</button><button class="chip" data-shift="-15">−15min</button>
            <button class="chip" data-shift="15">+15min</button><button class="chip" data-shift="60">+1h</button>
            <span class="hint">Se a linha verde não bater com o horizonte real, ajuste (fuso da câmera).</span>
          </div>` : (layers.horizon && !place ? '<p class="hint">Marque o lugar da foto pra desenhar o horizonte.</p>' : '')}
      </div>`;
    if (!layers.hidden) draw();

    panel.querySelectorAll('[data-layer]').forEach((b) => b.addEventListener('click', () => {
      SO.setLayer(b.dataset.layer, !SO.getLayers()[b.dataset.layer]);
      wireSky(p, place, ctx, imgBlob, imgUrl);
    }));
    panel.querySelectorAll('[data-shift]').forEach((b) => b.addEventListener('click', async () => {
      p.timeShiftMin = (p.timeShiftMin || 0) + Number(b.dataset.shift);
      await ctx.onUpdate({ timeShiftMin: p.timeShiftMin }, { silent: true });
      wireSky(p, place, ctx, imgBlob, imgUrl);
    }));
    document.getElementById('mw-sky-hide').addEventListener('click', () => {
      SO.setLayer('hidden', !SO.getLayers().hidden);
      wireSky(p, place, ctx, imgBlob, imgUrl);
    });
    document.getElementById('mw-sky-redo').addEventListener('click', async () => {
      await ctx.onUpdate({ skySolve: null });
    });
    document.getElementById('mw-sky-dl').addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Gerando…';
      try {
        const out = await SO.renderToBlob(imgUrl, SO.buildSvg(sol, { photo: p, place }, SO.getLayers()), 4096);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(out);
        a.download = (place ? place.name : 'via-lactea').replace(/[^\w\-]+/g, '_') + '_anotada.jpg';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } finally { b.disabled = false; b.textContent = '⬇ Baixar com desenhos'; }
    });
  }

  return { setPhotos, tripNames, renderHome, renderPhoto, openPlacePicker, placeOf, LEAFLET_JS, LEAFLET_CSS };
})();
