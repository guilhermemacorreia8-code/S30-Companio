/**
 * SkyEvents - cometas e supernovas/novas do momento.
 * Um robô diário (GitHub Actions, scripts/sky-events.mjs) junta COBS + JPL Horizons + Rochester
 * num JSON no ramo "sky-data"; aqui o app baixa (guarda 6 h, funciona offline com o último).
 */
window.SkyEvents = (function () {
  const URL = 'https://raw.githubusercontent.com/guilhermemacorreia8-code/S30-Companio/sky-data/sky-events.json';
  const KEY = 's30-sky-events';
  const TTL = 6 * 3600e3;
  let data = null;
  let pending = null;

  try { data = JSON.parse(localStorage.getItem(KEY)); } catch (e) { data = null; }

  /** Atualiza da internet; resolve true se chegou algo novo. */
  function refresh(force) {
    if (pending) return pending;
    if (!force && data && Date.now() - (data.fetchedAt || 0) < TTL) return Promise.resolve(false);
    pending = fetch(URL + '?t=' + Math.floor(Date.now() / 600e3), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d || !Array.isArray(d.comets)) return false;
        const changed = !data || data.updatedAt !== d.updatedAt;
        data = Object.assign(d, { fetchedAt: Date.now() });
        try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* cheio */ }
        return changed;
      })
      .catch(() => false)
      .finally(() => { pending = null; });
    return pending;
  }

  const raTxt = (deg) => { const h = ((deg / 15) % 24 + 24) % 24; const m = (h % 1) * 60; return `${Math.floor(h)}h${String(Math.floor(m)).padStart(2, '0')}m${((m % 1) * 60).toFixed(0).padStart(2, '0')}s`; };
  const decTxt = (d) => { const a = Math.abs(d); const m = (a % 1) * 60; return `${d < 0 ? '-' : '+'}${Math.floor(a)}°${String(Math.floor(m)).padStart(2, '0')}′${((m % 1) * 60).toFixed(0).padStart(2, '0')}″`; };
  const br = (x, d) => x.toFixed(d).replace('.', ',');

  /** Posição do cometa numa data (interpola a efeméride diária). */
  function cometAt(c, date) {
    const t = date.getTime();
    const e = c.eph;
    if (!e || !e.length) return null;
    const ts = e.map((x) => Date.parse(x.d + 'T00:00:00Z'));
    if (t <= ts[0]) return e[0];
    if (t >= ts[ts.length - 1]) return t - ts[ts.length - 1] < 864e5 ? e[e.length - 1] : null;
    let i = 0; while (ts[i + 1] < t) i++;
    const f = (t - ts[i]) / (ts[i + 1] - ts[i]);
    let dra = e[i + 1].ra - e[i].ra; if (dra > 180) dra -= 360; if (dra < -180) dra += 360;
    return { ra: (e[i].ra + f * dra + 360) % 360, dec: e[i].dec + f * (e[i + 1].dec - e[i].dec), mag: e[i].mag + f * (e[i + 1].mag - e[i].mag), r: e[i].r, delta: e[i].delta };
  }

  function hint(mag, diffuse) {
    if (diffuse) return mag < 9 ? 'fácil pro S30' : mag < 11 ? 'bom pro S30: empilhe 10–20 min' : 'desafio: empilhe 30+ min com céu escuro e sem Lua';
    return mag < 12.5 ? 'aparece bem no S30 em 10 min' : mag < 14 ? 'aparece como um pontinho: empilhe 20–30 min' : 'no limite do S30: empilhe 40+ min';
  }

  /** Cometas e transientes como alvos do plano para a noite de "date". */
  function targets(date) {
    if (!data) return [];
    const mid = new Date(date.getTime());
    mid.setHours(23, 0, 0, 0);
    const out = [];
    (data.comets || []).forEach((c) => {
      const p = cometAt(c, mid);
      if (!p) return;
      const per = c.perihelion ? new Date(c.perihelion.replace(' ', 'T') + 'Z') : null;
      out.push({
        id: 'EV_C_' + c.name.replace(/[^\w]/g, ''), event: 'cometa', type: 'cometa',
        commonName: 'Cometa ' + c.fullname, catalog: '—', ra: raTxt(p.ra), dec: decTxt(p.dec), raDeg: p.ra, decDeg: p.dec,
        magnitude: Math.round(p.mag * 10) / 10,
        note: `brilho ~${br(p.mag, 1)} · a ${br(p.delta, 2)} UA da Terra (${Math.round(p.delta * 8.317)} min-luz) · ${hint(p.mag, true)}${per && Math.abs(per - Date.now()) < 300 * 864e5 ? ' · periélio ' + per.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }) : ''}`,
      });
    });
    (data.transients || []).forEach((t) => {
      const isNova = /EGN|nova/i.test(t.type);
      const unk = /^unk/i.test(t.type);
      const sn = /^\d{4}/.test(t.name) ? 'SN ' + t.name : t.name;
      const mpc = t.z ? t.z * 299792 / 70 : null; // Hubble: d = z·c/H0
      const dist = mpc ? (mpc * 3.2616 >= 1000 ? br(mpc * 3.2616 / 1000, 1) + ' bilhão de anos-luz' : Math.round(mpc * 3.2616) + ' milhões de anos-luz') : null;
      out.push({
        id: 'EV_T_' + t.name.replace(/[^\w]/g, ''), event: isNova ? 'nova' : 'supernova', type: 'supernova',
        commonName: (isNova ? 'Nova ' : unk ? 'Transiente ' : 'Supernova ') + sn + (t.host && t.host !== 'none' ? ' em ' + t.host : ''), catalog: '—',
        ra: raTxt(t.ra), dec: decTxt(t.dec), raDeg: t.ra, decDeg: t.dec, magnitude: t.mag, host: t.host, snType: t.type, z: t.z, distTxt: dist, first: t.first, by: t.by,
        note: `${isNova ? 'nova em outra galáxia' : unk ? 'explosão nova, ainda sem classificação (pode ser supernova)' : 'tipo ' + t.type} · brilho ${br(t.mag, 1)} (pico ${t.maxMag ? br(t.maxMag, 1) : '?'})${dist ? ' · a luz saiu há ~' + dist : ''} · ${hint(t.mag, false)}`,
      });
    });
    return out;
  }

  function info() { return data ? { updatedAt: data.updatedAt, comets: (data.comets || []).length, transients: (data.transients || []).length } : null; }

  return { refresh, targets, info, cometAt };
})();
