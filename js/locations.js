/**
 * Locations - gerencia locais de observação (casa, Bocaina, etc.).
 * Dados pequenos (só texto + coords), usa localStorage diretamente.
 *
 * A LISTA de locais sincroniza entre dispositivos (último a editar vence, pelo
 * `updatedAt` da lista). O local ATIVO é por dispositivo — o celular pode estar
 * em Bocaina enquanto o PC fica em casa.
 */
window.Locations = (function () {
  const KEY_LIST = 's30-locations';
  const KEY_ACTIVE = 's30-location-active';
  const KEY_UPDATED = 's30-locations-updatedAt';
  const KEY_GPS = 's30-location-gps'; // última posição do aparelho (não sincroniza)
  const KEY_GPS_MIGRATED = 's30-location-gps-default';
  const GPS_ID = '__gps__';
  const NEAR_KM = 10; // perto de um local salvo: usa o nome e o Bortle dele
  let gpsError = null;
  let gpsPending = null;
  const listeners = [];

  // uma vez por aparelho: o padrão passa a ser o GPS (antes o app ativava sozinho o 1º local salvo)
  if (!localStorage.getItem(KEY_GPS_MIGRATED)) {
    localStorage.setItem(KEY_ACTIVE, GPS_ID);
    localStorage.setItem(KEY_GPS_MIGRATED, '1');
  }

  function distKm(aLat, aLon, bLat, bLon) {
    const R = 6371; const r = Math.PI / 180;
    const dLat = (bLat - aLat) * r; const dLon = (bLon - aLon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function getGpsFix() {
    try { const g = JSON.parse(localStorage.getItem(KEY_GPS) || 'null'); return g && Number.isFinite(g.lat) && Number.isFinite(g.lon) ? g : null; } catch { return null; }
  }

  /** Local "Minha posição" montado com a última posição do GPS (ou null se ainda não tem). */
  function gpsLocation() {
    const g = getGpsFix();
    if (!g) return null;
    let near = null;
    getAll().forEach((l) => {
      if (!Number.isFinite(l.lat) || !Number.isFinite(l.lon)) return;
      const d = distKm(g.lat, g.lon, l.lat, l.lon);
      if (d <= NEAR_KM && (!near || d < near.d)) near = { l, d };
    });
    const loc = { id: GPS_ID, isGps: true, name: near ? near.l.name : 'Minha posição', lat: g.lat, lon: g.lon, at: g.at, accuracy: g.acc };
    if (near) { loc.nearName = near.l.name; loc.nearId = near.l.id; if (near.l.bortle) loc.bortle = near.l.bortle; if (near.l.elevation != null) loc.elevation = near.l.elevation; }
    if (loc.elevation == null && Number.isFinite(g.alt)) loc.elevation = Math.round(g.alt);
    return loc;
  }

  /** Pede a posição ao aparelho. Resolve com o local GPS (ou null). maxAgeMin: aceita posição guardada mais nova que isso. */
  function refreshGps(maxAgeMin) {
    const g = getGpsFix();
    if (g && maxAgeMin && Date.now() - new Date(g.at) < maxAgeMin * 60000) return Promise.resolve(gpsLocation());
    if (gpsPending) return gpsPending;
    if (!navigator.geolocation) { gpsError = 'Este aparelho não informa a posição.'; return Promise.resolve(gpsLocation()); }
    gpsPending = new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition((pos) => {
        const old = getGpsFix();
        const fix = { lat: pos.coords.latitude, lon: pos.coords.longitude, alt: pos.coords.altitude, acc: pos.coords.accuracy, at: new Date().toISOString() };
        localStorage.setItem(KEY_GPS, JSON.stringify(fix));
        gpsError = null; gpsPending = null;
        const moved = !old || distKm(old.lat, old.lon, fix.lat, fix.lon) > 1;
        if (moved) listeners.forEach((fn) => { try { fn(); } catch (e) { console.warn(e); } });
        resolve(gpsLocation());
      }, (err) => {
        gpsError = err && err.code === 1 ? 'Localização bloqueada no navegador. Libere nas permissões do site ou escolha um local salvo.' : 'Não consegui pegar a posição agora.';
        gpsPending = null;
        listeners.forEach((fn) => { try { fn(); } catch (e) { console.warn(e); } });
        resolve(gpsLocation());
      }, { enableHighAccuracy: false, timeout: 20000, maximumAge: 5 * 60 * 1000 });
    });
    return gpsPending;
  }

  function onGpsChange(fn) { listeners.push(fn); }
  function isGpsActive() { return getActiveId() === GPS_ID; }
  function getGpsError() { return gpsError; }

  function getAll() {
    try { return JSON.parse(localStorage.getItem(KEY_LIST) || '[]'); } catch { return []; }
  }

  function save(locations) {
    localStorage.setItem(KEY_LIST, JSON.stringify(locations));
    localStorage.setItem(KEY_UPDATED, new Date().toISOString());
  }

  function getUpdatedAt() {
    return localStorage.getItem(KEY_UPDATED) || null;
  }

  /** Usado pelo sync: substitui a lista pela versão da nuvem, sem marcar como edição local. */
  function replaceAll(locations, updatedAt) {
    localStorage.setItem(KEY_LIST, JSON.stringify(locations || []));
    if (updatedAt) localStorage.setItem(KEY_UPDATED, updatedAt);
    const activeId = getActiveId();
    if (activeId && activeId !== GPS_ID && !(locations || []).some((l) => l.id === activeId)) clearActive();
  }

  function add({ name, lat, lon, bortle, ...extra }) {
    const locations = getAll();
    const id = 'loc_' + Date.now();
    const loc = { id, name: name.trim(), lat: parseFloat(lat), lon: parseFloat(lon) };
    if (bortle) loc.bortle = Number(bortle);
    Object.keys(extra).forEach((k) => { if (extra[k] != null && extra[k] !== '') loc[k] = extra[k]; });
    locations.push(loc);
    save(locations);
    return id;
  }

  /** Atualiza campos de um local (ex.: pontos de observação). Sincroniza como o resto da lista. */
  function update(id, fields) {
    const locations = getAll().map((l) => (l.id === id ? Object.assign({}, l, fields) : l));
    save(locations);
  }

  function remove(id) {
    const locations = getAll().filter((l) => l.id !== id);
    save(locations);
    if (getActiveId() === id) clearActive();
  }

  /** Sem escolha, o local ativo é o GPS do aparelho. */
  function getActiveId() {
    return localStorage.getItem(KEY_ACTIVE) || GPS_ID;
  }

  function setActive(id) {
    localStorage.setItem(KEY_ACTIVE, id);
  }

  function clearActive() {
    localStorage.removeItem(KEY_ACTIVE);
  }

  function getActive() {
    const id = getActiveId();
    if (id === GPS_ID) return gpsLocation();
    return getAll().find((l) => l.id === id) || gpsLocation();
  }

  return { GPS_ID, getAll, add, update, remove, getActive, getActiveId, setActive, clearActive, getUpdatedAt, replaceAll, refreshGps, gpsLocation, onGpsChange, isGpsActive, getGpsError };
})();
