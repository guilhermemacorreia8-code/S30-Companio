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
    if (activeId && !(locations || []).some((l) => l.id === activeId)) clearActive();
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

  function getActiveId() {
    return localStorage.getItem(KEY_ACTIVE) || null;
  }

  function setActive(id) {
    localStorage.setItem(KEY_ACTIVE, id);
  }

  function clearActive() {
    localStorage.removeItem(KEY_ACTIVE);
  }

  function getActive() {
    const id = getActiveId();
    if (!id) return null;
    return getAll().find((l) => l.id === id) || null;
  }

  return { getAll, add, update, remove, getActive, getActiveId, setActive, clearActive, getUpdatedAt, replaceAll };
})();
