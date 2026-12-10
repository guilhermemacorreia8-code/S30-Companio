/**
 * IssTransit - trânsitos da ISS (e da estação chinesa Tiangong) na frente do Sol e da Lua.
 *
 * Órbita: elementos TLE da CelesTrak propagados com satellite.js (SGP4).
 * Sol/Lua: astronomy-engine. Para cada passagem, calcula a "sombra" da estação no chão
 * (a reta Sol/Lua → estação, prolongada até a Terra): quem estiver nessa faixa vê o trânsito.
 * Devolve o ponto da faixa mais perto de você, a que horas, largura e duração.
 */
window.IssTransit = (function () {
  const SAT_JS = 'https://cdn.jsdelivr.net/npm/satellite.js@5.0.0/dist/satellite.min.js';
  const STATIONS = [
    { id: 25544, name: 'ISS', full: 'Estação Espacial Internacional' },
    { id: 48274, name: 'Tiangong', full: 'Estação espacial chinesa Tiangong' },
  ];
  const TLE_KEY = 's30-tle-';
  const TLE_TTL = 8 * 3600e3;
  const AU = 149597870.7;
  const D2R = Math.PI / 180;
  const A = 6378.137; const B = 6356.752314245; // elipsoide WGS84 (km)

  let satPromise = null;
  function ensureSat() {
    if (window.satellite) return Promise.resolve(window.satellite);
    if (satPromise) return satPromise;
    satPromise = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = SAT_JS;
      s.onload = () => res(window.satellite);
      s.onerror = () => { satPromise = null; rej(new Error('Não consegui carregar a biblioteca de órbitas (sem internet?).')); };
      document.head.appendChild(s);
    });
    return satPromise;
  }

  async function tle(id) {
    let c = null;
    try { c = JSON.parse(localStorage.getItem(TLE_KEY + id)); } catch (e) { c = null; }
    if (c && Date.now() - c.at < TLE_TTL) return c;
    try {
      const t = await (await fetch(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${id}&FORMAT=TLE`)).text();
      const l = t.trim().split(/\r?\n/).map((x) => x.trim());
      if (l.length >= 3 && l[1].startsWith('1 ') && l[2].startsWith('2 ')) {
        c = { at: Date.now(), l1: l[1], l2: l[2] };
        localStorage.setItem(TLE_KEY + id, JSON.stringify(c));
      }
    } catch (e) { /* offline: usa o guardado */ }
    if (!c) throw new Error('Sem os dados de órbita (precisa de internet na primeira vez).');
    return c;
  }
  /** Idade do TLE em dias (precisão cai com o tempo). */
  function tleAgeDays(l1, when) {
    const yy = Number(l1.slice(18, 20)); const doy = Number(l1.slice(20, 32));
    const epoch = Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (doy - 1) * 864e5;
    return (when - epoch) / 864e5;
  }

  // ---------- geometria ----------
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]);
  const unit = (a) => { const n = norm(a); return [a[0] / n, a[1] / n, a[2] / n]; };

  /** Sol ou Lua em coordenadas presas à Terra (km). */
  function bodyEcef(body, date) {
    const t = window.Astronomy.MakeTime(date);
    const v = window.Astronomy.GeoVector(body, t, true);
    const r = window.Astronomy.RotateVector(window.Astronomy.Rotation_EQJ_EQD(t), v);
    const th = window.Astronomy.SiderealTime(t) * 15 * D2R;
    const c = Math.cos(th); const s = Math.sin(th);
    return [(r.x * c + r.y * s) * AU, (-r.x * s + r.y * c) * AU, r.z * AU];
  }

  function stationEcef(sat, satrec, date) {
    const pv = sat.propagate(satrec, date);
    if (!pv || !pv.position) return null;
    const e = sat.eciToEcf(pv.position, sat.gstime(date));
    return [e.x, e.y, e.z];
  }

  /** Onde a reta (estação, afastando-se do Sol/Lua) toca o chão; h = altitude do terreno (km). */
  function groundHit(r, d, h) {
    const a = A + h; const b = B + h;
    // P = r - k d  em  (Px²+Py²)/a² + Pz²/b² = 1
    const qa = (d[0] ** 2 + d[1] ** 2) / a ** 2 + d[2] ** 2 / b ** 2;
    const qb = -2 * ((r[0] * d[0] + r[1] * d[1]) / a ** 2 + r[2] * d[2] / b ** 2);
    const qc = (r[0] ** 2 + r[1] ** 2) / a ** 2 + r[2] ** 2 / b ** 2 - 1;
    const disc = qb * qb - 4 * qa * qc;
    if (disc < 0) return null;
    const k = (-qb - Math.sqrt(disc)) / (2 * qa);
    if (k <= 0) return null;
    return { p: [r[0] - k * d[0], r[1] - k * d[1], r[2] - k * d[2]], k };
  }

  function toGeo(p) {
    const lon = Math.atan2(p[1], p[0]);
    const e2 = 1 - (B * B) / (A * A);
    const rxy = Math.hypot(p[0], p[1]);
    let lat = Math.atan2(p[2], rxy * (1 - e2));
    for (let i = 0; i < 4; i++) {
      const N = A / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
      lat = Math.atan2(p[2] + e2 * N * Math.sin(lat), rxy);
    }
    return { lat: lat / D2R, lon: lon / D2R };
  }
  function distKm(a, b) {
    const R = 6371.0;
    const dLat = (b.lat - a.lat) * D2R; const dLon = (b.lon - a.lon) * D2R;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function bearing(a, b) {
    const y = Math.sin((b.lon - a.lon) * D2R) * Math.cos(b.lat * D2R);
    const x = Math.cos(a.lat * D2R) * Math.sin(b.lat * D2R) - Math.sin(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.cos((b.lon - a.lon) * D2R);
    return ((Math.atan2(y, x) / D2R) + 360) % 360;
  }
  function offset(p, brg, km) {
    const R = 6371.0; const d = km / R; const t = brg * D2R; const la = p.lat * D2R; const lo = p.lon * D2R;
    const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(t));
    const lo2 = lo + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    return { lat: la2 / D2R, lon: lo2 / D2R };
  }

  function altOf(body, date, geo, h) {
    const t = window.Astronomy.MakeTime(date);
    const obs = new window.Astronomy.Observer(geo.lat, geo.lon, (h || 0) * 1000);
    const eq = window.Astronomy.Equator(body, t, obs, true, true);
    const hor = window.Astronomy.Horizon(t, obs, eq.ra, eq.dec, 'normal');
    return { alt: hor.altitude, az: hor.azimuth };
  }

  /**
   * Procura trânsitos perto de "place" nos próximos "days" dias.
   * Devolve [{station, body, time, best:{lat,lon}, distKm, brg, halfWidthKm, durationS, bodyAlt, bodyAz, slantKm, track:[{t,lat,lon}], moonIllum}]
   */
  async function search(place, opts) {
    opts = opts || {};
    const days = opts.days || 10; const maxKm = opts.maxKm || 100;
    const sat = await ensureSat();
    const h = Math.max(0, (place.elevation || 0) / 1000);
    const obsGd = { latitude: place.lat * D2R, longitude: place.lon * D2R, height: h };
    const me = { lat: place.lat, lon: place.lon };
    const t0 = opts.from ? opts.from.getTime() : Date.now();
    const out = [];
    for (const st of STATIONS) {
      let el;
      try { el = await tle(st.id); } catch (e) { if (st.id === 25544) throw e; continue; }
      const satrec = sat.twoline2satrec(el.l1, el.l2);
      // 1) passagens: estação acima de 8° (passo de 20 s)
      const passes = []; let cur = null;
      for (let t = t0; t < t0 + days * 864e5; t += 20e3) {
        const d = new Date(t);
        const pv = sat.propagate(satrec, d);
        if (!pv || !pv.position) continue;
        const lk = sat.ecfToLookAngles(obsGd, sat.eciToEcf(pv.position, sat.gstime(d)));
        const up = lk.elevation / D2R > 8;
        if (up) { if (!cur) { cur = [t - 20e3, t, []]; passes.push(cur); } cur[1] = t + 20e3; cur[2].push({ t, alt: lk.elevation / D2R, az: lk.azimuth / D2R }); } else cur = null;
      }
      const vec = (alt, az) => [Math.cos(alt * D2R) * Math.sin(az * D2R), Math.cos(alt * D2R) * Math.cos(az * D2R), Math.sin(alt * D2R)];
      // 2) em cada passagem, a "sombra" da estação no chão em relação ao Sol e à Lua
      for (const [a, b, look] of passes) {
        for (const body of ['Sun', 'Moon']) {
          const mid = new Date((a + b) / 2);
          const ba = altOf(body, mid, me, h);
          if (ba.alt < 5) continue;
          // filtro rápido: a faixa só chega perto se, daqui, a estação passa a poucos graus do Sol/Lua
          const bv = vec(ba.alt, ba.az);
          const minSep = Math.min(...look.map((l) => Math.acos(Math.min(1, dot(vec(l.alt, l.az), bv))) / D2R));
          if (minSep > Math.max(15, (maxKm / 300) * 57.3)) continue;
          let illum = null;
          if (body === 'Moon') { illum = window.Astronomy.Illumination('Moon', window.Astronomy.MakeTime(mid)).phase_fraction; if (illum < 0.08) continue; }
          const pts = [];
          // Sol/Lua a cada 20 s, interpolado (mudam devagar)
          const nodes = []; for (let t = a; t <= b + 20e3; t += 20e3) nodes.push(bodyEcef(body, new Date(t)));
          const bodyAt = (t) => { const x = (t - a) / 20e3; const i = Math.min(nodes.length - 2, Math.floor(x)); const f = x - i; return [0, 1, 2].map((k) => nodes[i][k] + f * (nodes[i + 1][k] - nodes[i][k])); };
          for (let t = a; t <= b; t += 1000) {
            const d = new Date(t);
            const r = stationEcef(sat, satrec, d); if (!r) continue;
            const dir = unit(sub(bodyAt(t), r));
            const g = groundHit(r, dir, h); if (!g) continue;
            const geo = toGeo(g.p);
            pts.push({ t, geo, k: g.k, r, dir });
          }
          if (pts.length < 3) continue;
          // ponto da faixa mais perto de você (no segmento entre dois segundos)
          let best = null;
          for (let i = 0; i + 1 < pts.length; i++) {
            const p0 = pts[i].geo; const p1 = pts[i + 1].geo;
            // plano local em km
            const kx = 111.32 * Math.cos(me.lat * D2R); const ky = 110.57;
            const x0 = (p0.lon - me.lon) * kx; const y0 = (p0.lat - me.lat) * ky;
            const x1 = (p1.lon - me.lon) * kx; const y1 = (p1.lat - me.lat) * ky;
            const dx = x1 - x0; const dy = y1 - y0; const L2 = dx * dx + dy * dy;
            let f = L2 ? -(x0 * dx + y0 * dy) / L2 : 0; f = Math.max(0, Math.min(1, f));
            const dd = Math.hypot(x0 + f * dx, y0 + f * dy);
            if (!best || dd < best.d) best = { d: dd, i, f };
          }
          if (!best || best.d > maxKm || (best.f === 0 && best.i === 0) || (best.f === 1 && best.i === pts.length - 2)) continue;
          const p0 = pts[best.i]; const p1 = pts[best.i + 1];
          const time = new Date(p0.t + best.f * 1000);
          const bestGeo = { lat: p0.geo.lat + best.f * (p1.geo.lat - p0.geo.lat), lon: p0.geo.lon + best.f * (p1.geo.lon - p0.geo.lon) };
          const bodyDist = norm(bodyEcef(body, time));
          const rho = Math.asin((body === 'Sun' ? 696000 : 1737.4) / bodyDist);
          const slant = p0.k + best.f * (p1.k - p0.k);
          // duração: velocidade angular da estação vista do ponto da faixa
          const ra = stationEcef(sat, satrec, time); const rb = stationEcef(sat, satrec, new Date(time.getTime() + 1000));
          const gp = groundHit(ra, unit(sub(bodyEcef(body, time), ra)), h).p;
          const w = Math.acos(Math.min(1, dot(unit(sub(ra, gp)), unit(sub(rb, gp)))));
          const bodyHere = altOf(body, time, bestGeo, h);
          out.push({
            station: st, body, time, best: bestGeo, distKm: best.d, brg: bearing(me, bestGeo),
            halfWidthKm: slant * Math.tan(rho), durationS: w > 0 ? (2 * rho) / w : null, bodyAlt: bodyHere.alt, bodyAz: bodyHere.az, slantKm: slant,
            track: pts.filter((p, i) => Math.abs(i - best.i) <= 40).map((p) => ({ t: p.t, lat: p.geo.lat, lon: p.geo.lon })),
            moonIllum: illum, sunAlt: body === 'Moon' ? altOf('Sun', time, bestGeo, h).alt : null, tleAge: tleAgeDays(el.l1, time.getTime()),
          });
        }
      }
    }
    return out.sort((x, y) => x.time - y.time);
  }

  /** Separação (graus) estação × centro do Sol/Lua vista de um lugar — pra conferir o cálculo. */
  async function separationAt(stationId, body, date, geo, hKm) {
    const sat = await ensureSat();
    const el = await tle(stationId);
    const satrec = sat.twoline2satrec(el.l1, el.l2);
    const gd = { latitude: geo.lat * D2R, longitude: geo.lon * D2R, height: hKm || 0 };
    const lk = sat.ecfToLookAngles(gd, sat.eciToEcf(sat.propagate(satrec, date).position, sat.gstime(date)));
    const b = altOf(body, date, geo, 0);
    // atenção: astronomy-engine corrige refração; a estação não — compara sem refração
    const t = window.Astronomy.MakeTime(date);
    const obs = new window.Astronomy.Observer(geo.lat, geo.lon, (hKm || 0) * 1000);
    const eq = window.Astronomy.Equator(body, t, obs, true, true);
    const hor = window.Astronomy.Horizon(t, obs, eq.ra, eq.dec);
    const v = (alt, az) => [Math.cos(alt * D2R) * Math.sin(az * D2R), Math.cos(alt * D2R) * Math.cos(az * D2R), Math.sin(alt * D2R)];
    const s = v(lk.elevation / D2R, lk.azimuth / D2R); const m = v(hor.altitude, hor.azimuth);
    return { sep: Math.acos(Math.min(1, dot(s, m))) / D2R, bodyAlt: b.alt };
  }

  return { search, separationAt, offset, distKm, bearing, STATIONS, SAT_JS };
})();
