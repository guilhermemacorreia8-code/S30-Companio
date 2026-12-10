/**
 * Solar - o Sol num instante: distância, tamanho, orientação (P, B0, L0), rotação de Carrington,
 * altura no céu e massa de ar; e dados oficiais: regiões ativas e erupções (NOAA SWPC),
 * ciclo solar (NOAA) e imagens da sonda SDO (Helioviewer).
 */
window.Solar = (function () {
  const D = Math.PI / 180;
  const AU_KM = 149597870.7;
  const R_SUN_KM = 695700;
  const SWPC = 'https://services.swpc.noaa.gov/json/';
  const A = () => window.Astronomy;

  const norm360 = (x) => ((x % 360) + 360) % 360;
  const jd = (date) => date.getTime() / 86400000 + 2440587.5;

  /** Orientação do disco (Meeus, cap. 29): P (eixo), B0 (lat. do centro), L0 (long. de Carrington do centro). */
  function orientation(date) {
    const J = jd(date);
    const T = (J - 2451545) / 36525;
    const sp = A().SunPosition(date);
    const lam = sp.elon; // longitude eclíptica aparente
    const eps = 23.439291 - 0.0130042 * T;
    const I = 7.25;
    const K = 73.6667 + 1.3958333 * ((J - 2396758) / 36525);
    const theta = ((J - 2398220) * 360) / 25.38;
    const x = Math.atan(-Math.cos(lam * D) * Math.tan(eps * D)) / D;
    const y = Math.atan(-Math.cos((lam - K) * D) * Math.tan(I * D)) / D;
    const P = x + y;
    const B0 = Math.asin(Math.sin((lam - K) * D) * Math.sin(I * D)) / D;
    const eta = Math.atan2(-Math.sin((lam - K) * D) * Math.cos(I * D), -Math.cos((lam - K) * D)) / D;
    const L0 = norm360(eta - theta);
    const carrington = Math.floor((J - 2398167.4) / 27.2753) + 1;
    return { P, B0, L0, carrington };
  }

  function airmass(altDeg) {
    if (altDeg <= -1) return null;
    const h = Math.max(altDeg, 0);
    return 1 / (Math.sin(h * D) + 0.50572 * Math.pow(h + 6.07995, -1.6364));
  }

  function colorNote(alt) {
    if (alt == null) return null;
    if (alt < 0) return { cls: 'baixo', txt: 'O Sol estava abaixo do horizonte nesse horário: confira a hora da foto.' };
    if (alt < 8) return { cls: 'vermelho', txt: 'Sol muito baixo: a luz atravessou dezenas de vezes mais ar, que espalha o azul e o verde. Por isso fica vermelho, e a imagem treme mais.' };
    if (alt < 20) return { cls: 'laranja', txt: 'Sol baixo: bastante ar no caminho, a cor puxa pro laranja e a turbulência aumenta.' };
    if (alt < 45) return { cls: 'amarelo', txt: 'Altura média: pouco avermelhamento. A cor final vem mais do filtro solar e do processamento.' };
    return { cls: 'alto', txt: 'Sol alto: o mínimo de ar no caminho, a imagem mais nítida do dia. A cor vem do filtro solar e do processamento.' };
  }

  function state(date, obs) {
    const Ast = A();
    const vec = Ast.GeoVector(Ast.Body.Sun, date, true);
    const distKm = Math.hypot(vec.x, vec.y, vec.z) * AU_KM;
    const diamArcmin = ((2 * Math.asin(R_SUN_KM / distKm)) / D) * 60;
    const o = orientation(date);
    const out = Object.assign({ date, distKm, diamArcmin }, o);
    // periélio (~147,1 mi km, jan) / afélio (~152,1 mi km, jul)
    out.distPct = ((distKm - 147.1e6) / (152.1e6 - 147.1e6)) * 100;
    if (obs && Number.isFinite(Number(obs.lat)) && Number.isFinite(Number(obs.lon)) && obs.lat !== null && obs.lat !== '') {
      obs = Object.assign({}, obs, { lat: Number(obs.lat), lon: Number(obs.lon), elevation: Number(obs.elevation) || 0 });
      const ob = new Ast.Observer(obs.lat, obs.lon, obs.elevation || 0);
      const eq = Ast.Equator(Ast.Body.Sun, date, ob, true, true);
      const hor = Ast.Horizon(date, ob, eq.ra, eq.dec, 'normal');
      out.alt = hor.altitude;
      out.az = hor.azimuth;
      out.airmass = airmass(hor.altitude);
      // ângulo paralático: quanto o "para cima" da foto (zênite, em montagem altazimutal) gira em relação ao norte celeste
      const ha = (Ast.SiderealTime(date) * 15 + obs.lon - eq.ra * 15) * D;
      out.parallactic = Math.atan2(Math.sin(ha), Math.tan(obs.lat * D) * Math.cos(eq.dec * D) - Math.sin(eq.dec * D) * Math.cos(ha)) / D;
    }
    out.color = colorNote(out.alt);
    return out;
  }

  function nextApsides(from) {
    const Ast = A();
    let a = Ast.SearchPlanetApsis(Ast.Body.Earth, from);
    const out = [];
    for (let i = 0; i < 2; i++) { out.push({ kind: a.kind === 0 ? 'Periélio' : 'Afélio', date: a.time.date, distKm: a.dist_au * AU_KM }); a = Ast.NextPlanetApsis(Ast.Body.Earth, a); }
    return out;
  }

  // ---------- dados oficiais ----------

  async function getJson(path, cacheMin) {
    const key = 's30-swpc-' + path;
    try {
      const c = JSON.parse(localStorage.getItem(key) || 'null');
      if (c && Date.now() - c.t < (cacheMin || 60) * 60000) return c.v;
    } catch (e) { /* ignora */ }
    const r = await fetch(SWPC + path);
    if (!r.ok) throw new Error('NOAA indisponível');
    const v = await r.json();
    try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v })); } catch (e) { /* cheio: tudo bem */ }
    return v;
  }

  const utcDay = (d) => new Date(d).toISOString().slice(0, 10);

  /** Regiões ativas do dia (UTC) da foto; a NOAA guarda só ~30 dias. → {date, regions:[...]} | null */
  async function regionsFor(date) {
    const all = await getJson('solar_regions.json', 180);
    const day = utcDay(date);
    let list = all.filter((r) => r.observed_date === day);
    let used = day;
    if (!list.length) {
      // dia seguinte (relatório sai no fim do dia UTC) ou o anterior
      const next = utcDay(new Date(date).getTime() + 86400000);
      const prev = utcDay(new Date(date).getTime() - 86400000);
      list = all.filter((r) => r.observed_date === next);
      used = next;
      if (!list.length) { list = all.filter((r) => r.observed_date === prev); used = prev; }
    }
    if (!list.length) return null;
    return {
      date: used,
      regions: list.map((r) => ({
        region: r.region, lat: r.latitude, lon: r.longitude, location: r.location, carrLon: r.carrington_longitude,
        area: r.area, spotClass: r.spot_class, magClass: r.mag_class, spots: r.number_spots,
        c: r.c_xray_events || 0, m: r.m_xray_events || 0, x: r.x_xray_events || 0,
      })),
      savedAt: new Date().toISOString(),
    };
  }

  /** Dia mais recente com regiões (pra "Hoje"). */
  async function latestRegions() {
    const all = await getJson('solar_regions.json', 180);
    const day = all.map((r) => r.observed_date).sort().pop();
    return day ? regionsFor(new Date(day + 'T12:00:00Z')) : null;
  }

  async function recentFlares() {
    const f = await getJson('goes/primary/xray-flares-7-day.json', 30);
    return f.filter((x) => x.max_class).sort((a, b) => new Date(b.max_time) - new Date(a.max_time));
  }

  async function cycle() {
    const [obs, pred] = await Promise.all([
      getJson('solar-cycle/observed-solar-cycle-indices.json', 24 * 60),
      getJson('solar-cycle/predicted-solar-cycle.json', 24 * 60).catch(() => []),
    ]);
    return {
      observed: obs.filter((r) => r['time-tag'] >= '2008-01').map((r) => ({ t: r['time-tag'], ssn: r.ssn, smooth: r.smoothed_ssn > 0 ? r.smoothed_ssn : null })),
      predicted: pred.map((r) => ({ t: r['time-tag'], ssn: r.predicted_ssn })),
    };
  }

  // imagens da SDO (Helioviewer): HMI = luz visível (como o filtro branco), AIA 304 = cromosfera, AIA 171 = coroa
  const SDO = { hmi: { id: 18, name: 'Luz visível (SDO/HMI)' }, a304: { id: 13, name: 'Ultravioleta 304 Å: cromosfera' }, a171: { id: 10, name: 'Ultravioleta 171 Å: coroa' } };
  /** fieldArcsec: largura do campo em ″ (padrão ~2150″; o Sol tem ~1890–1955″ — passe o diâmetro pra recortar só o disco). */
  function sdoUrl(date, kind, size, fieldArcsec) {
    const s = size || 720;
    const scale = ((fieldArcsec || 2150) / s).toFixed(3);
    const iso = new Date(date).toISOString().replace(/\.\d+Z$/, 'Z');
    return `https://api.helioviewer.org/v2/takeScreenshot/?date=${iso}&imageScale=${scale}&layers=%5B${SDO[kind].id},1,100%5D&x0=0&y0=0&width=${s}&height=${s}&display=true&watermark=false`;
  }

  /** Interpretação da classe magnética (Mount Wilson). */
  function magText(m) {
    if (!m) return '';
    if (/D/.test(m)) return 'delta: polaridades misturadas, alto risco de erupções fortes';
    if (/G/.test(m)) return 'gama: magneticamente complexa, pode gerar erupções';
    if (/B/.test(m)) return 'beta: bipolar simples';
    if (/A/.test(m)) return 'alfa: um polo só, calma';
    return '';
  }

  return { state, orientation, nextApsides, regionsFor, latestRegions, recentFlares, cycle, sdoUrl, SDO, magText, utcDay, R_SUN_KM };
})();
