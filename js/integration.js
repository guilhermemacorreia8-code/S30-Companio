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

  /** Bortle de uma sessão: pelo nome do local gravado na foto; se não achar, o de casa. */
  function bortleForPhoto(p) {
    if (clampBortle(p.bortle)) return { bortle: clampBortle(p.bortle), known: true };
    const name = (p.location || '').trim().toLowerCase();
    if (name && window.Locations) {
      const loc = window.Locations.getAll().find((l) => l.name.trim().toLowerCase() === name);
      if (loc && clampBortle(loc.bortle)) return { bortle: clampBortle(loc.bortle), known: true };
    }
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

  return { SKY_MAG, BORTLE_LABEL, clampBortle, skyFactor, homeBortle, bortleForPhoto, targetsFor, progress, usesDuoBand };
})();
