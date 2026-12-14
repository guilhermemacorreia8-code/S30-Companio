/**
 * Integration - quanto tempo de integração um alvo pede no SEU céu, e quanto
 * você já tem, convertendo sessões feitas em céus diferentes (Bortle).
 *
 * É uma ESTIMATIVA prática, não um cálculo de SNR:
 *  - meta "bom resultado" de referência (céu Bortle 6, S30) pela magnitude e tipo;
 *  - escala pelo brilho do céu: com ruído dominado pelo fundo do céu, o tempo
 *    pra mesma qualidade cresce na proporção do brilho do céu (10^(0,4·Δmag));
 *  - nebulosas de emissão com o filtro duo-band do S30 sentem bem menos a
 *    poluição luminosa (usamos a raiz do fator).
 */
window.Integration = (function () {
  // brilho do céu típico por classe Bortle (mag/arcsec² no zênite)
  const SKY_MAG = { 1: 21.9, 2: 21.6, 3: 21.4, 4: 20.8, 5: 20.0, 6: 19.3, 7: 18.8, 8: 18.3, 9: 17.8 };
  const REF_BORTLE = 6;
  const DEFAULT_BORTLE = 9; // sem informação, assume céu de cidade grande (o caso de casa)
  const MAX_SITE_BONUS = 8; // limita quanto uma sessão em céu escuro "vale" a mais

  const BORTLE_LABEL = {
    1: 'céu escuro excelente', 2: 'céu escuro típico', 3: 'céu rural', 4: 'rural/subúrbio',
    5: 'subúrbio', 6: 'subúrbio claro', 7: 'transição para cidade', 8: 'cidade', 9: 'centro de cidade grande',
  };

  function clampBortle(b) {
    const n = Math.round(Number(b));
    return n >= 1 && n <= 9 ? n : null;
  }

  function usesDuoBand(type) {
    return type === 'nebulosa';
  }

  /** Quantas vezes mais tempo que no céu de referência (Bortle 6). */
  function skyFactor(bortle, type) {
    const b = clampBortle(bortle) || DEFAULT_BORTLE;
    const f = Math.pow(10, 0.4 * (SKY_MAG[REF_BORTLE] - SKY_MAG[b]));
    return usesDuoBand(type) ? Math.sqrt(f) : f;
  }

  /** Bortle do céu "de casa": local ativo, senão o primeiro com Bortle, senão 9. */
  function homeBortle() {
    const active = window.Locations && window.Locations.getActive();
    if (active && clampBortle(active.bortle)) return clampBortle(active.bortle);
    const any = window.Locations ? window.Locations.getAll().find((l) => clampBortle(l.bortle)) : null;
    return any ? clampBortle(any.bortle) : DEFAULT_BORTLE;
  }

  function homeName() {
    const active = window.Locations && window.Locations.getActive();
    return active ? active.name : null;
  }

  // ---- qual local salvo é o da foto ----

  /** Palavras que não identificam um lugar ("Deserto do Atacama" → só "atacama"). */
  const GENERIC = new Set(('de do da dos das e em no na o a the of el la los las san sao santa santo st ' +
    'deserto desierto cidade city parque park serra sierra praia vale valle monte mount pico morro lago lagoa ilha isla ' +
    'fazenda sitio chacara rancho campo campos estrada rodovia regiao centro casa home bairro distrito ' +
    'observatorio observatory mirante sp rj mg pr sc rs ba go mt ms es chile brasil brazil argentina').split(' '));

  function tokens(name) {
    return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !GENERIC.has(w));
  }

  function kmBetween(aLat, aLon, bLat, bLon) {
    const r = Math.PI / 180;
    const h = Math.sin((bLat - aLat) * r / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin((bLon - aLon) * r / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }

  /** Graus de um valor FITS/EXIF: número, "-23.5" ou "-23 39 58". */
  function deg(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v !== 'string' || !v.trim()) return null;
    const parts = v.trim().replace(/[°'"dms:]/g, ' ').split(/\s+/).map(Number);
    if (parts.some((x) => !Number.isFinite(x))) return null;
    const sign = /^-/.test(v.trim()) ? -1 : 1;
    return sign * (Math.abs(parts[0]) + (parts[1] || 0) / 60 + (parts[2] || 0) / 3600);
  }

  /** Posição gravada na foto (GPS do EXIF ou cabeçalho FITS), ou null. */
  function photoCoords(p) {
    const x = p.exifRaw || {};
    if (Number.isFinite(x.gpsLat) && Number.isFinite(x.gpsLon)) return { lat: x.gpsLat, lon: x.gpsLon };
    const h = p.fits || {};
    const lat = deg(h.SITELAT != null ? h.SITELAT : h['LAT-OBS'] != null ? h['LAT-OBS'] : h['OBSGEO-B']);
    const lon = deg(h.SITELONG != null ? h.SITELONG : h['LONG-OBS'] != null ? h['LONG-OBS'] : h['OBSGEO-L']);
    return lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon) ? { lat, lon } : null;
  }

  /**
   * Local salvo que corresponde à foto: 1) pela posição gravada (até 30 km);
   * 2) pelo nome igual; 3) pelo nome parecido — as palavras que identificam o lugar
   * de um nome estão todas no outro ("Deserto do Atacama" ↔ "San Pedro de Atacama").
   * Se o nome parecido servir pra mais de um local, não arrisca.
   */
  function locationForPhoto(p) {
    if (!window.Locations) return null;
    const locs = window.Locations.getAll();
    const c = photoCoords(p);
    if (c) {
      let best = null;
      locs.forEach((l) => {
        if (!Number.isFinite(l.lat) || !Number.isFinite(l.lon)) return;
        const d = kmBetween(c.lat, c.lon, l.lat, l.lon);
        if (d <= 30 && (!best || d < best.d)) best = { l, d };
      });
      if (best) return { loc: best.l, by: 'posição' };
    }
    const raw = (p.location || '').trim().toLowerCase();
    if (!raw) return null;
    const exact = locs.find((l) => l.name.trim().toLowerCase() === raw);
    if (exact) return { loc: exact, by: 'nome' };
    const tp = tokens(raw);
    if (!tp.length) return null;
    const hits = locs.filter((l) => {
      const tl = tokens(l.name);
      if (!tl.length) return false;
      const [small, big] = tp.length <= tl.length ? [tp, tl] : [tl, tp];
      return small.every((w) => big.includes(w));
    });
    return hits.length === 1 ? { loc: hits[0], by: 'nome parecido' } : null;
  }

  /** Bortle de uma sessão: o local salvo que casa com a foto; se nenhum casar, o de casa. */
  function bortleForPhoto(p) {
    if (clampBortle(p.bortle)) return { bortle: clampBortle(p.bortle), known: true };
    const m = locationForPhoto(p);
    if (m && clampBortle(m.loc.bortle)) return { bortle: clampBortle(m.loc.bortle), known: true, place: m.loc.name, by: m.by };
    return { bortle: homeBortle(), known: false };
  }

  /** Metas em minutos no céu dado: mínimo / bom / excelente. null pra planetas e paisagens. */
  function targetsFor(obj, bortle) {
    const base = window.Catalog.getReferenceMinutes(obj);
    if (base == null) return null;
    const raw = base * skyFactor(bortle, obj.type);
    const step = raw > 240 ? 30 : raw > 90 ? 15 : 5; // números redondos
    const good = Math.max(step, Math.round(raw / step) * step);
    return { min: Math.max(5, Math.round(good / 2 / 5) * 5), good, great: good * 2 };
  }

  /**
   * Progresso de um alvo: converte cada sessão pro céu de casa e compara com a meta.
   * photos = sessões principais (sem os "detalhes"), em ordem de data.
   */
  function progress(obj, photos) {
    const home = homeBortle();
    const target = targetsFor(obj, home);
    if (!target) return null;
    const homeF = skyFactor(home, obj.type);

    let raw = 0;
    let eq = 0;
    const byLoc = {};
    const series = [];
    const durations = [];
    photos.forEach((p) => {
      const min = (p.exposureSeconds || 0) / 60;
      if (!min) return;
      const site = bortleForPhoto(p);
      const ratio = Math.min(MAX_SITE_BONUS, homeF / skyFactor(site.bortle, obj.type));
      raw += min;
      eq += min * ratio;
      durations.push(min);
      const key = (p.location || 'Sem local') + '|' + site.bortle;
      byLoc[key] = byLoc[key] || { name: p.location || 'Sem local', bortle: site.bortle, known: site.known, minutes: 0, sessions: 0 };
      byLoc[key].minutes += min;
      byLoc[key].sessions += 1;
      series.push({ date: new Date(p.captureDate), cum: eq });
    });

    durations.sort((a, b) => a - b);
    const typical = durations.length ? Math.max(30, durations[Math.floor(durations.length / 2)]) : 90;
    const remaining = Math.max(0, target.good - eq);
    let level = 'inicio';
    if (eq >= target.great) level = 'excelente';
    else if (eq >= target.good) level = 'bom';
    else if (eq >= target.min) level = 'minimo';
    else if (eq <= 0) level = 'zero';

    return {
      homeBortle: home,
      homeName: homeName(),
      target,
      rawMinutes: Math.round(raw),
      eqMinutes: Math.round(eq),
      pctGood: target.good ? eq / target.good : 0,
      level,
      remainingMinutes: Math.round(remaining),
      typicalSession: Math.round(typical),
      nightsLeft: remaining > 0 ? Math.ceil(remaining / typical) : 0,
      byLocation: Object.values(byLoc).sort((a, b) => b.minutes - a.minutes),
      series,
      duoBand: usesDuoBand(obj.type),
    };
  }

  return { SKY_MAG, BORTLE_LABEL, clampBortle, skyFactor, homeBortle, bortleForPhoto, locationForPhoto, targetsFor, progress, usesDuoBand };
})();
