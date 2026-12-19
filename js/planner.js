/**
 * Planner - "Plano da noite": o que dá pra fotografar numa noite, de um local.
 *
 * Cálculos com a biblioteca astronomy-engine (global `Astronomy`, MIT, carregada
 * do CDN e guardada pelo service worker → funciona offline depois do 1º acesso).
 * Previsão de nuvens: Open-Meteo (grátis, sem chave), cache de 1h por local.
 *
 * Horários exibidos no fuso do aparelho.
 */
window.Planner = (function () {
  const STEP_MIN = 10;
  const PLAN_KEY_PREFIX = 's30-plan-';
  const FORECAST_CACHE_KEY = 's30-forecast-cache2';
  const FORECAST_TTL_MS = 60 * 60 * 1000;

  // Planetas que o S30 fotografa bem. id do catálogo → corpo do astronomy-engine.
  const PLANET_BODIES = { LUA: 'Moon', JUPITER: 'Jupiter', SATURNO: 'Saturn', MARTE: 'Mars', VENUS: 'Venus' };

  // Alvos bons pro céu austral (e alguns clássicos) que ainda não estão no catálogo semente.
  // Coordenadas J2000; tamanho em minutos de arco (o campo do S30 é ~128′×72′).
  const SUGGESTIONS = [
    { id: 'NGC5139', catalog: 'NGC 5139', commonName: 'Omega Centauri', type: 'aglomerado', constellation: 'Centaurus', ra: '13h26m47s', dec: '-47°28′46″', magnitude: 3.7, sizeArcmin: 36 },
    { id: 'NGC104', catalog: 'NGC 104', commonName: '47 Tucanae', type: 'aglomerado', constellation: 'Tucana', ra: '00h24m05s', dec: '-72°04′52″', magnitude: 4.1, sizeArcmin: 50 },
    { id: 'NGC2070', catalog: 'NGC 2070', commonName: 'Nebulosa da Tarântula', type: 'nebulosa', constellation: 'Dorado', ra: '05h38m38s', dec: '-69°05′42″', magnitude: 8.0, sizeArcmin: 40 },
    { id: 'NGC253', catalog: 'NGC 253', commonName: 'Galáxia do Escultor', type: 'galaxia', constellation: 'Sculptor', ra: '00h47m33s', dec: '-25°17′18″', magnitude: 7.1, sizeArcmin: 27 },
    { id: 'NGC300', catalog: 'NGC 300', commonName: 'NGC 300', type: 'galaxia', constellation: 'Sculptor', ra: '00h54m53s', dec: '-37°41′04″', magnitude: 8.1, sizeArcmin: 22 },
    { id: 'NGC55', catalog: 'NGC 55', commonName: 'Galáxia do Barbante', type: 'galaxia', constellation: 'Sculptor', ra: '00h14m54s', dec: '-39°11′48″', magnitude: 7.9, sizeArcmin: 32 },
    { id: 'NGC1365', catalog: 'NGC 1365', commonName: 'Grande Espiral Barrada', type: 'galaxia', constellation: 'Fornax', ra: '03h33m36s', dec: '-36°08′25″', magnitude: 9.6, sizeArcmin: 11 },
    { id: 'NGC4945', catalog: 'NGC 4945', commonName: 'NGC 4945', type: 'galaxia', constellation: 'Centaurus', ra: '13h05m27s', dec: '-49°28′06″', magnitude: 8.4, sizeArcmin: 20 },
    { id: 'M83', catalog: 'M83', commonName: 'Cata-vento do Sul', type: 'galaxia', constellation: 'Hydra', ra: '13h37m01s', dec: '-29°51′57″', magnitude: 7.5, sizeArcmin: 13 },
    { id: 'M33', catalog: 'M33', commonName: 'Galáxia do Triângulo', type: 'galaxia', constellation: 'Triangulum', ra: '01h33m51s', dec: '+30°39′37″', magnitude: 5.7, sizeArcmin: 70 },
    { id: 'IC2944', catalog: 'IC 2944', commonName: 'Nebulosa da Galinha Correndo', type: 'nebulosa', constellation: 'Centaurus', ra: '11h38m20s', dec: '-63°22′22″', magnitude: 4.5, sizeArcmin: 75 },
    { id: 'NGC7293', catalog: 'NGC 7293', commonName: 'Nebulosa da Hélice', type: 'nebulosa', constellation: 'Aquarius', ra: '22h29m38s', dec: '-20°50′14″', magnitude: 7.6, sizeArcmin: 16 },
    { id: 'NGC6334', catalog: 'NGC 6334', commonName: 'Pata de Gato', type: 'nebulosa', constellation: 'Scorpius', ra: '17h20m50s', dec: '-35°57′00″', magnitude: null, sizeArcmin: 40 },
    { id: 'NGC6357', catalog: 'NGC 6357', commonName: 'Nebulosa da Lagosta', type: 'nebulosa', constellation: 'Scorpius', ra: '17h24m43s', dec: '-34°12′05″', magnitude: null, sizeArcmin: 50 },
    { id: 'NGC6188', catalog: 'NGC 6188', commonName: 'Dragões Lutando', type: 'nebulosa', constellation: 'Ara', ra: '16h40m05s', dec: '-48°47′00″', magnitude: null, sizeArcmin: 20 },
    { id: 'IC4628', catalog: 'IC 4628', commonName: 'Nebulosa do Camarão', type: 'nebulosa', constellation: 'Scorpius', ra: '16h57m00s', dec: '-40°20′00″', magnitude: null, sizeArcmin: 90 },
    { id: 'NGC2237', catalog: 'NGC 2237', commonName: 'Nebulosa Roseta', type: 'nebulosa', constellation: 'Monoceros', ra: '06h33m45s', dec: '+04°59′54″', magnitude: 9.0, sizeArcmin: 80 },
    { id: 'NGC2359', catalog: 'NGC 2359', commonName: 'Capacete de Thor', type: 'nebulosa', constellation: 'Canis Major', ra: '07h18m30s', dec: '-13°13′48″', magnitude: 11.5, sizeArcmin: 16 },
    { id: 'M1', catalog: 'M1', commonName: 'Nebulosa do Caranguejo', type: 'nebulosa', constellation: 'Taurus', ra: '05h34m32s', dec: '+22°00′52″', magnitude: 8.4, sizeArcmin: 6 },
    { id: 'NGC4755', catalog: 'NGC 4755', commonName: 'Caixa de Joias', type: 'aglomerado', constellation: 'Crux', ra: '12h53m42s', dec: '-60°21′48″', magnitude: 4.2, sizeArcmin: 10 },
    { id: 'NGC3532', catalog: 'NGC 3532', commonName: 'Poço dos Desejos', type: 'aglomerado', constellation: 'Carina', ra: '11h05m39s', dec: '-58°45′12″', magnitude: 3.0, sizeArcmin: 50 },
    { id: 'NGC2516', catalog: 'NGC 2516', commonName: 'NGC 2516', type: 'aglomerado', constellation: 'Carina', ra: '07h58m04s', dec: '-60°45′12″', magnitude: 3.8, sizeArcmin: 30 },
    { id: 'NGC6752', catalog: 'NGC 6752', commonName: 'NGC 6752', type: 'aglomerado', constellation: 'Pavo', ra: '19h10m52s', dec: '-59°59′05″', magnitude: 5.4, sizeArcmin: 20 },
    { id: 'M4', catalog: 'M4', commonName: 'Aglomerado M4', type: 'aglomerado', constellation: 'Scorpius', ra: '16h23m35s', dec: '-26°31′32″', magnitude: 5.6, sizeArcmin: 36 },
    { id: 'M7', catalog: 'M7', commonName: 'Aglomerado de Ptolomeu', type: 'aglomerado', constellation: 'Scorpius', ra: '17h53m51s', dec: '-34°47′34″', magnitude: 3.3, sizeArcmin: 80 },
    { id: 'M41', catalog: 'M41', commonName: 'Aglomerado M41', type: 'aglomerado', constellation: 'Canis Major', ra: '06h46m00s', dec: '-20°45′15″', magnitude: 4.5, sizeArcmin: 38 },
    { id: 'MARTE', catalog: '—', commonName: 'Marte', type: 'planeta', constellation: '—', ra: '—', dec: '—', magnitude: null, sizeArcmin: null },
    { id: 'VENUS', catalog: '—', commonName: 'Vênus', type: 'planeta', constellation: '—', ra: '—', dec: '—', magnitude: null, sizeArcmin: null },
  ];

  // Quanto a Lua atrapalha cada tipo (o S30 tem filtro duo-band, que segura bem nebulosas de emissão).
  const MOON_SENSITIVITY = { galaxia: 1, nebulosa: 0.45, aglomerado: 0.6, planeta: 0, outro: 0.8, cometa: 0.9, supernova: 0.6 };

  function isReady() {
    return typeof window.Astronomy !== 'undefined';
  }

  // ---------- coordenadas ----------

  function parseRA(str) {
    if (!str || str === '—') return null;
    const m = String(str).match(/(\d+)h\s*(\d+)m\s*([\d.]+)s/);
    return m ? Number(m[1]) + Number(m[2]) / 60 + Number(m[3]) / 3600 : null;
  }

  function parseDec(str) {
    if (!str || str === '—') return null;
    const m = String(str).match(/([+-−]?)(\d+)°\s*(\d+)′\s*([\d.]+)″/);
    if (!m) return null;
    const sign = m[1] === '-' || m[1] === '−' ? -1 : 1;
    return sign * (Number(m[2]) + Number(m[3]) / 60 + Number(m[4]) / 3600);
  }

  function hasCoords(obj) {
    return !!PLANET_BODIES[obj.id] || (parseRA(obj.ra) != null && parseDec(obj.dec) != null);
  }

  /** Distância angular (graus) entre dois pontos RA(h)/Dec(°). */
  function separation(ra1, dec1, ra2, dec2) {
    const r = Math.PI / 180;
    const a1 = ra1 * 15 * r; const a2 = ra2 * 15 * r;
    const d1 = dec1 * r; const d2 = dec2 * r;
    const c = Math.sin(d1) * Math.sin(d2) + Math.cos(d1) * Math.cos(d2) * Math.cos(a1 - a2);
    return Math.acos(Math.max(-1, Math.min(1, c))) / r;
  }

  // ---------- a noite ----------

  function dateKey(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function searchAlt(body, obs, dir, start, alt) {
    const t = window.Astronomy.SearchAltitude(body, obs, dir, start, 1.2, alt);
    return t ? t.date : null;
  }

  /**
   * Noite que começa na tarde de `day` (data local). Retorna horários do Sol,
   * janela escura, amostras a cada 10 min (com a Lua) e resumo da Lua.
   */
  function computeNight(day, lat, lon) {
    const A = window.Astronomy;
    const obs = new A.Observer(lat, lon, 0);
    const noon = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12, 0, 0);

    const sunsetT = A.SearchRiseSet('Sun', obs, -1, noon, 1.2);
    const sunset = sunsetT ? sunsetT.date : null;
    if (!sunset) return { error: 'O Sol não se põe nesta data e local.' };
    const sunriseT = A.SearchRiseSet('Sun', obs, +1, sunset, 1.2);
    const sunrise = sunriseT ? sunriseT.date : new Date(sunset.getTime() + 12 * 3600e3);

    let darkStart = searchAlt('Sun', obs, -1, sunset, -18);
    let darkEnd = darkStart ? searchAlt('Sun', obs, +1, darkStart, -18) : null;
    let darkKind = 'astronomical';
    if (!darkStart || !darkEnd || darkEnd > sunrise) {
      // latitudes altas no verão: sem noite astronômica — usa a náutica
      darkStart = searchAlt('Sun', obs, -1, sunset, -12);
      darkEnd = darkStart ? searchAlt('Sun', obs, +1, darkStart, -12) : null;
      darkKind = 'nautical';
      if (!darkStart || !darkEnd) { darkStart = sunset; darkEnd = sunrise; darkKind = 'none'; }
    }

    const samples = [];
    for (let t = sunset.getTime(); t <= sunrise.getTime(); t += STEP_MIN * 60e3) {
      const date = new Date(t);
      const moonEq = A.Equator('Moon', date, obs, true, true);
      const moonHor = A.Horizon(date, obs, moonEq.ra, moonEq.dec, 'normal');
      samples.push({
        moonAz: moonHor.azimuth,
        date,
        dark: t >= darkStart.getTime() && t <= darkEnd.getTime(),
        moonRa: moonEq.ra, moonDec: moonEq.dec, moonAlt: moonHor.altitude,
      });
    }

    const mid = new Date((darkStart.getTime() + darkEnd.getTime()) / 2);
    const illum = A.Illumination('Moon', mid);
    const phaseDeg = A.MoonPhase(mid);
    const darkSamples = samples.filter((s) => s.dark);
    const moonFreeMin = darkSamples.filter((s) => s.moonAlt < 0).length * STEP_MIN;

    const moonRiseT = A.SearchRiseSet('Moon', obs, +1, sunset, (sunrise - sunset) / 86400e3);
    const moonSetT = A.SearchRiseSet('Moon', obs, -1, sunset, (sunrise - sunset) / 86400e3);

    return {
      lat, lon, observer: obs, day,
      sunset, sunrise, darkStart, darkEnd, darkKind,
      darkMinutes: Math.round((darkEnd - darkStart) / 60e3),
      samples,
      moon: {
        illumination: Math.round(illum.phase_fraction * 100),
        waxing: phaseDeg < 180,
        phaseName: moonPhaseName(phaseDeg),
        rise: moonRiseT ? moonRiseT.date : null,
        set: moonSetT ? moonSetT.date : null,
        upAtStart: samples.length ? samples[0].moonAlt > 0 : false,
        freeDarkMinutes: moonFreeMin,
      },
    };
  }

  function moonPhaseName(deg) {
    if (deg < 22.5 || deg >= 337.5) return 'Nova';
    if (deg < 67.5) return 'Crescente';
    if (deg < 112.5) return 'Quarto Crescente';
    if (deg < 157.5) return 'Crescente Gibosa';
    if (deg < 202.5) return 'Cheia';
    if (deg < 247.5) return 'Minguante Gibosa';
    if (deg < 292.5) return 'Quarto Minguante';
    return 'Minguante';
  }

  // ---------- alvos ----------

  // ---------- pontos de observação (janela, sacada...) ----------

  /** Azimute dentro do trecho [from → to], indo no sentido horário (passa pelo Norte se precisar). */
  function azInRange(az, from, to) {
    const span = ((to - from) % 360 + 360) % 360;
    const off = ((az - from) % 360 + 360) % 360;
    return span === 0 ? true : off <= span;
  }

  /** O ponto (alt, az) aparece em algum trecho visível do ponto de observação? */
  function viewContains(view, alt, az) {
    if (!view || !view.segments || !view.segments.length) return true;
    return view.segments.some((s) => azInRange(az, Number(s.azFrom), Number(s.azTo)) &&
      alt >= Number(s.altMin) && alt <= Number(s.altMax));
  }

  /**
   * Avalia um alvo na noite: curva de altitude, horas acima do mínimo no escuro,
   * altitude máxima, distância da Lua e uma nota pra ordenar.
   */
  function evaluateTarget(obj, night, minAlt, view) {
    const A = window.Astronomy;
    const body = PLANET_BODIES[obj.id];
    let ra = parseRA(obj.ra);
    let dec = parseDec(obj.dec);
    if (body && body !== 'Moon') {
      const eq = A.Equator(body, new Date((night.darkStart.getTime() + night.darkEnd.getTime()) / 2), night.observer, true, true);
      ra = eq.ra; dec = eq.dec;
    }
    if (!body && (ra == null || dec == null)) return null;

    const azs = [];
    const alts = night.samples.map((s, i) => {
      if (body === 'Moon') { azs[i] = s.moonAz; return s.moonAlt; }
      const h = A.Horizon(s.date, night.observer, ra, dec, 'normal');
      azs[i] = h.azimuth;
      return h.altitude;
    });
    const inView = alts.map((alt, i) => viewContains(view, alt, azs[i]));
    const ok = (i) => alts[i] >= minAlt && inView[i];

    let usable = 0;
    let moonUpUsable = 0;
    let maxAlt = -90;
    let maxAt = null;
    let firstUsable = null;
    let lastUsable = null;
    night.samples.forEach((s, i) => {
      if (!s.dark) return;
      if (alts[i] > maxAlt) { maxAlt = alts[i]; maxAt = s.date; }
      if (ok(i)) {
        usable++;
        if (s.moonAlt > 0) moonUpUsable++;
        if (!firstUsable) firstUsable = s.date;
        lastUsable = s.date;
      }
    });
    // planetas e a Lua valem mesmo no crepúsculo
    let planetOk = 0;
    if (body) {
      night.samples.forEach((s, i) => {
        if (!s.dark && alts[i] > maxAlt) { maxAlt = alts[i]; maxAt = s.date; }
        if (ok(i)) {
          planetOk++;
          if (!firstUsable || s.date < firstUsable) firstUsable = s.date;
          if (!lastUsable || s.date > lastUsable) lastUsable = s.date;
        }
      });
    }
    // alto o bastante em algum momento, mas nunca dentro da janela escolhida
    const highEnough = night.samples.some((s, i) => (s.dark || body) && alts[i] >= minAlt);

    const bestIdx = night.samples.findIndex((s) => s.date === maxAt);
    const ref = night.samples[bestIdx >= 0 ? bestIdx : 0];
    const moonSep = body === 'Moon' || ra == null ? null : Math.round(separation(ra, dec, ref.moonRa, ref.moonDec));

    const usableHours = (usable * STEP_MIN) / 60;
    const moonUpFrac = usable ? moonUpUsable / usable : 0;
    const closeness = moonSep == null ? 0 : moonSep < 30 ? 1 : moonSep < 60 ? 0.6 : 0.3;
    // Lua alta clareia o céu todo; perto do alvo, pior ainda
    const moonImpact = (night.moon.illumination / 100) * moonUpFrac * (0.6 + 0.4 * closeness);
    const sens = MOON_SENSITIVITY[obj.type] != null ? MOON_SENSITIVITY[obj.type] : 0.8;
    let score = usableHours * (1 - sens * moonImpact) + Math.max(0, maxAlt) / 90 * 0.5;
    if (body) score = planetOk ? 2 + maxAlt / 90 : 0;

    let verdict;
    if (body) verdict = planetOk ? 'bom' : view && highEnough ? 'fora' : maxAlt > 0 ? 'baixo' : 'nao';
    else if (!usable) verdict = view && highEnough ? 'fora' : maxAlt > 0 ? 'baixo' : 'nao';
    else if (score >= 3) verdict = 'otimo';
    else if (score >= 1.5) verdict = 'bom';
    else verdict = 'possivel';
    // galáxia com Lua forte no céu: no máximo "possível", mesmo bem alta
    if (!body && obj.type === 'galaxia' && moonImpact > 0.5 && usable) verdict = 'possivel';

    return {
      obj, alts, azs, inView, ra, dec,
      usableMinutesTotal: body ? planetOk * STEP_MIN : usable * STEP_MIN,
      usableMinutes: usable * STEP_MIN,
      firstUsable, lastUsable,
      maxAlt: Math.round(maxAlt), maxAt,
      moonSep, moonImpact,
      score, verdict,
      isPlanet: !!body,
    };
  }

  /**
   * Roteiro: começa pelo alvo que se põe primeiro (oeste) e divide a janela escura
   * em partes iguais — cada alvo só enquanto está acima do mínimo. Sobra de tempo
   * fica com o último alvo que ainda estiver alto.
   */
  function buildSchedule(evals, night) {
    const list = evals.filter((e) => e && e.firstUsable).slice()
      .sort((a, b) => (a.lastUsable - b.lastUsable) || (a.firstUsable - b.firstUsable));
    const skipped = evals.filter((e) => e && !e.firstUsable).map((e) => ({ eval: e, start: null, end: null, minutes: 0 }));
    if (!list.length) return skipped;
    const step = STEP_MIN * 60e3;
    const winStart = Math.min(...list.map((e) => e.firstUsable.getTime()));
    const darkEnd = night.darkEnd.getTime();
    const endOf = (e) => Math.min(darkEnd, e.lastUsable.getTime() + step);
    const winEnd = Math.max(...list.map(endOf));
    const slot = (winEnd - winStart) / list.length;
    let cursor = winStart;
    const out = list.map((e) => {
      const start = Math.max(cursor, e.firstUsable.getTime());
      const end = Math.min(start + slot, endOf(e));
      if (end <= start) return { eval: e, start: null, end: null, minutes: 0 };
      cursor = end;
      return { eval: e, start, end };
    });
    // estica cada bloco até o início do próximo, se o alvo ainda estiver alto
    const placed = out.filter((x) => x.start != null);
    placed.forEach((x, i) => {
      const limit = endOf(x.eval);
      const nextStart = placed[i + 1] ? placed[i + 1].start : winEnd;
      x.end = Math.max(x.end, Math.min(limit, nextStart));
    });
    out.forEach((x) => {
      if (x.start == null) return;
      x.minutes = Math.round((x.end - x.start) / 60e3);
      x.start = new Date(x.start); x.end = new Date(x.end);
    });
    return out.concat(skipped);
  }

  // ---------- previsão do tempo ----------

  function readForecastCache() {
    try { return JSON.parse(localStorage.getItem(FORECAST_CACHE_KEY) || '{}'); } catch { return {}; }
  }

  async function fetchForecast(lat, lon) {
    const key = lat.toFixed(2) + ',' + lon.toFixed(2);
    const cache = readForecastCache();
    const hit = cache[key];
    if (hit && Date.now() - hit.at < FORECAST_TTL_MS) return hit.data;
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(3) + '&longitude=' + lon.toFixed(3) +
      '&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation_probability,relative_humidity_2m,temperature_2m,dew_point_2m,wind_speed_10m,wind_gusts_10m,wind_speed_250hPa' +
      '&forecast_days=16&timeformat=unixtime&timezone=GMT';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = (await res.json()).hourly;
      // fumaça, poeira e poluição no ar (transparência): só ~5 dias à frente
      try {
        const aq = await (await fetch('https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + lat.toFixed(3) + '&longitude=' + lon.toFixed(3) + '&hourly=aerosol_optical_depth&forecast_days=6&timeformat=unixtime&timezone=GMT')).json();
        const byT = new Map((aq.hourly.time || []).map((t, i) => [t, aq.hourly.aerosol_optical_depth[i]]));
        data.aod = data.time.map((t) => (byT.has(t) ? byT.get(t) : null));
      } catch (e) { /* sem a transparência */ }
      const fresh = {}; // guarda só esse local (o cache não cresce)
      fresh[key] = { at: Date.now(), data };
      localStorage.setItem(FORECAST_CACHE_KEY, JSON.stringify(fresh));
      return data;
    } catch (e) {
      if (hit) return Object.assign({}, hit.data, { stale: true, fetchedAt: hit.at });
      throw e;
    }
  }

  /** Recorta a previsão pras horas da noite. null se a data está fora do alcance da previsão. */
  function forecastForNight(hourly, night) {
    if (!hourly || !hourly.time) return null;
    const from = night.sunset.getTime() / 1000 - 1800;
    const to = night.sunrise.getTime() / 1000 + 1800;
    const hours = [];
    hourly.time.forEach((t, i) => {
      if (t < from || t > to) return;
      hours.push({
        date: new Date(t * 1000),
        cloud: hourly.cloud_cover[i], low: hourly.cloud_cover_low[i], mid: hourly.cloud_cover_mid[i], high: hourly.cloud_cover_high[i],
        rain: hourly.precipitation_probability[i], humidity: hourly.relative_humidity_2m[i],
        temp: hourly.temperature_2m[i], dew: hourly.dew_point_2m[i], wind: hourly.wind_speed_10m[i],
        jet: hourly.wind_speed_250hPa ? hourly.wind_speed_250hPa[i] : null, aod: hourly.aod ? hourly.aod[i] : null,
      });
      const h = hours[hours.length - 1];
      h.seeing = seeingOf(h); h.transp = transpOf(h);
    });
    if (!hours.length) return null;
    const dark = hours.filter((h) => h.date >= new Date(night.darkStart.getTime() - 1800e3) && h.date <= night.darkEnd);
    const base = dark.length ? dark : hours;
    const avg = (k) => Math.round(base.reduce((a, h) => a + (h[k] || 0), 0) / base.length);
    const cloud = avg('cloud');
    const clearHours = base.filter((h) => h.cloud < 30).length;
    const dewRisk = base.some((h) => h.temp != null && h.dew != null && h.temp - h.dew < 2.5);
    const med = (arr) => { const a = arr.filter((x) => x != null).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
    const seeing = med(base.map((h) => h.seeing)); const transp = med(base.map((h) => h.transp));
    const jet = med(base.map((h) => h.jet)); const aod = med(base.map((h) => h.aod)); const high = med(base.map((h) => h.high));
    return {
      hours, cloud, clearHours, dewRisk, seeing, transp, jet, aod, high,
      rainMax: Math.max(...base.map((h) => h.rain || 0)),
      windMax: Math.round(Math.max(...base.map((h) => h.wind || 0))),
      verdict: cloud < 20 ? 'limpo' : cloud < 50 ? 'parcial' : 'nublado',
      stale: !!hourly.stale,
    };
  }

  /**
   * Seeing (estabilidade do ar, 1–5): estimativa pelo vento da corrente de jato (~10 km de altura)
   * e pelo vento no chão. Transparência (1–5): fumaça/poeira (AOD), nuvens altas finas e umidade.
   */
  function seeingOf(h) {
    if (h.jet == null) return null;
    let s = 5 - Math.max(0, Math.min(3, (h.jet - 50) / 40)) - Math.max(0, Math.min(1.5, ((h.wind || 0) - 20) / 15));
    return Math.max(1, Math.min(5, Math.round(s)));
  }
  function transpOf(h) {
    if (h.aod == null) return null;
    let t = h.aod < 0.1 ? 5 : h.aod < 0.18 ? 4 : h.aod < 0.3 ? 3 : h.aod < 0.5 ? 2 : 1;
    if (h.high > 40) t = Math.min(t, 2); else if (h.high > 20) t = Math.min(t, 3);
    if (h.humidity > 92) t = Math.min(t, 3);
    return t;
  }

  // ---------- plano salvo (por dispositivo) ----------

  function getPlan(day) {
    try { return JSON.parse(localStorage.getItem(PLAN_KEY_PREFIX + dateKey(day)) || '[]'); } catch { return []; }
  }

  function setPlan(day, ids) {
    const key = PLAN_KEY_PREFIX + dateKey(day);
    if (ids.length) localStorage.setItem(key, JSON.stringify(ids));
    else localStorage.removeItem(key);
    // limpa planos de noites que já passaram
    const today = dateKey(new Date(Date.now() - 86400e3));
    Object.keys(localStorage).forEach((k) => {
      if (k.startsWith(PLAN_KEY_PREFIX) && k.slice(PLAN_KEY_PREFIX.length) < today) localStorage.removeItem(k);
    });
  }

  return {
    STEP_MIN, SUGGESTIONS, PLANET_BODIES,
    isReady, hasCoords, parseRA, parseDec, dateKey, azInRange, viewContains,
    computeNight, evaluateTarget, buildSchedule,
    fetchForecast, forecastForNight,
    getPlan, setPlan,
  };
})();
