// Coleta diária (GitHub Actions) de cometas e supernovas/novas visíveis pro S30.
// Fontes sem CORS (COBS, JPL Horizons, Rochester) → um JSON publicado no ramo "sky-data",
// lido pelo app em raw.githubusercontent.com.
//   node scripts/sky-events.mjs saida.json
import { writeFileSync } from 'node:fs';

const out = process.argv[2] || 'sky-events.json';
const UA = { 'User-Agent': 'S30-Companion-sky-data (GitHub Actions)' };
const COMET_MAG = 13; // o S30 pega cometas até ~12–13
const TRANSIENT_MAG = 14.5;
const DAYS = 75;

const get = async (url, tries = 3) => {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw new Error(r.status + ' ' + url);
      return await r.text();
    } catch (e) {
      if (i + 1 >= tries) throw e;
      await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
    }
  }
};
const ymd = (d) => d.toISOString().slice(0, 10);

async function comets() {
  const list = JSON.parse(await get(`https://cobs.si/api/comet_list.api?cur-mag=${COMET_MAG}`)).objects || [];
  const today = new Date();
  const stop = new Date(Date.now() + DAYS * 864e5);
  const res = [];
  for (const c of list) {
    const mag = parseFloat(c.current_mag);
    if (!Number.isFinite(mag)) continue;
    const des = c.mpc_name && /^\d+P$/.test(c.name) ? c.name : c.name; // ex.: 161P, C/2025 A6
    const q = new URLSearchParams({
      format: 'json', COMMAND: `'DES=${des};CAP;NOFRAG'`, OBJ_DATA: 'NO', MAKE_EPHEM: 'YES', EPHEM_TYPE: 'OBSERVER',
      CENTER: "'500@399'", START_TIME: `'${ymd(today)}'`, STOP_TIME: `'${ymd(stop)}'`, STEP_SIZE: "'1 d'",
      QUANTITIES: "'1,9,19,20'", ANG_FORMAT: 'DEG', CSV_FORMAT: 'YES',
    });
    let text;
    try { text = JSON.parse(await get('https://ssd.jpl.nasa.gov/api/horizons.api?' + q)).result || ''; } catch (e) { console.warn('horizons', des, e.message); continue; }
    const a = text.indexOf('$$SOE'); const b = text.indexOf('$$EOE');
    if (a < 0 || b < 0) { console.warn('sem efeméride', des); continue; }
    const eph = text.slice(a + 5, b).trim().split('\n').map((l) => l.split(',').map((x) => x.trim())).map((p) => ({
      d: new Date(p[0].replace(/^(\d{4})-(\w{3})-(\d{2}) (\d\d:\d\d)$/, '$2 $3 $1 $4 UTC')).toISOString().slice(0, 10),
      ra: +p[3], dec: +p[4], t: parseFloat(p[5]), r: +p[7], delta: +p[9],
    })).filter((e) => Number.isFinite(e.ra));
    if (!eph.length) continue;
    // brilho: o observado hoje (COBS) + a variação prevista pelo modelo da JPL
    const t0 = eph[0].t;
    eph.forEach((e) => { e.mag = Math.round((Number.isFinite(e.t) && Number.isFinite(t0) ? mag + (e.t - t0) : mag) * 10) / 10; delete e.t; e.ra = Math.round(e.ra * 1e4) / 1e4; e.dec = Math.round(e.dec * 1e4) / 1e4; e.r = Math.round(e.r * 1000) / 1000; e.delta = Math.round(e.delta * 1000) / 1000; });
    res.push({ name: c.name, fullname: c.fullname, mag, perihelion: c.perihelion_date, peakMag: parseFloat(c.peak_mag) || null, peakDate: c.peak_mag_date, eph });
    await new Promise((r) => setTimeout(r, 800));
  }
  return res.sort((x, y) => x.mag - y.mag);
}

async function transients() {
  const html = await get('https://www.rochesterastronomy.org/snimages/snactive.html');
  const strip = (s) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  const sexa = (s, h) => { const p = s.split(':').map(Number); if (p.length < 3) return NaN; const sg = s.trim().startsWith('-') ? -1 : 1; return sg * (Math.abs(p[0]) + p[1] / 60 + p[2] / 3600) * (h ? 15 : 1); };
  const rows = [...html.matchAll(/<tr><td>(.*?)<\/tr>/g)].map((m) => m[1].split(/<\/td><td>/).map(strip));
  const now = Date.now();
  return rows.map((c) => ({
    name: c[0], host: c[1], ra: Math.round(sexa(c[2], true) * 1e5) / 1e5, dec: Math.round(sexa(c[3], false) * 1e5) / 1e5,
    mag: parseFloat(c[5]), last: c[6].replace(/\//g, '-'), type: c[7], z: parseFloat(c[8]) || null, maxMag: parseFloat(c[9]) || null,
    maxDate: (c[10] || '').replace(/\//g, '-'), first: (c[11] || '').replace(/\//g, '-'), by: c[12] || '',
  })).filter((t) => Number.isFinite(t.ra) && Number.isFinite(t.mag) && t.mag <= TRANSIENT_MAG && now - Date.parse(t.last) < 30 * 864e5)
    .sort((a, b) => a.mag - b.mag).slice(0, 40);
}

const [c, t] = await Promise.all([comets().catch((e) => { console.error(e); return null; }), transients().catch((e) => { console.error(e); return null; })]);
if (!c && !t) process.exit(1);
writeFileSync(out, JSON.stringify({ updatedAt: new Date().toISOString(), comets: c || [], transients: t || [] }));
console.log(`cometas: ${(c || []).length} · transientes: ${(t || []).length}`);
