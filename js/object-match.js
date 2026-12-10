/**
 * ObjectMatch - reconhece o alvo pelo que você digitou (ou pelo nome do arquivo) e
 * acha a ficha certa: "Nebulosa da Lagoa", "lagoa", "Lagoon", "M8", "M 8", "NGC 6523"
 * e "NGC 6533" são todos o mesmo objeto.
 *
 * - lookup(texto)            → entrada do catálogo de referência (DSOCatalog/OpenNGC) ou null
 * - findExisting(texto, objs) → ficha que você JÁ tem pra esse alvo (ou null)
 * - objectFromRef(ref)       → ficha completa (nome PT, catálogo, tipo, constelação, RA/Dec…)
 * - duplicateGroups(objs)    → fichas que parecem o mesmo alvo
 * - fromFileName(nome)       → alvo pelo nome do arquivo (ex.: "Stacked_210_M 8_10.0s_…")
 */
window.ObjectMatch = (function () {
  const TYPE_MAP = {
    G: 'galaxia', GPair: 'galaxia', GGroup: 'galaxia', GTrpl: 'galaxia',
    GCl: 'aglomerado', OCl: 'aglomerado', '*Ass': 'aglomerado', '**': 'aglomerado',
    'Cl+N': 'nebulosa', PN: 'nebulosa', Neb: 'nebulosa', HII: 'nebulosa', RfN: 'nebulosa', SNR: 'nebulosa', EmN: 'nebulosa', DrkN: 'nebulosa',
  };
  // Messier que o OpenNGC não lista como objeto próprio
  const EXTRA = [
    ['M40', '**', 185.567, 58.083, 'UMa', 0.8, 8.4, 40, 0, 'Winnecke 4', ''],
    ['M73', '*Ass', 314.746, -12.633, 'Aqr', 2.8, 9.0, 73, 0, '', ''],
  ];
  // Nomes em português (o 1º é o nome da ficha; os outros também são reconhecidos).
  // Evite apelidos ambíguos ("Borboleta" serve pra M6 e NGC 6302): use o nome completo.
  const PT = {
    M1: ['Nebulosa do Caranguejo', 'Caranguejo'], M6: ['Aglomerado da Borboleta'], M7: ['Aglomerado de Ptolomeu', 'Ptolomeu'],
    M8: ['Nebulosa da Lagoa', 'Lagoa'], M11: ['Aglomerado do Pato Selvagem', 'Pato Selvagem'], M13: ['Aglomerado de Hércules', 'Grande Aglomerado de Hércules'],
    M16: ['Nebulosa da Águia', 'Águia', 'Pilares da Criação'], M17: ['Nebulosa Ômega', 'Ômega', 'Nebulosa do Cisne', 'Ferradura'],
    M20: ['Nebulosa Trífida', 'Trífida'], M22: ['Aglomerado de Sagitário'], M24: ['Nuvem Estelar de Sagitário'],
    M27: ['Nebulosa Haltere', 'Haltere', 'Dumbbell'], M31: ['Galáxia de Andrômeda', 'Andrômeda'], M33: ['Galáxia do Triângulo', 'Triângulo'],
    M42: ['Nebulosa de Órion', 'Órion', 'Grande Nebulosa de Órion'], M43: ['Nebulosa de De Mairan', 'De Mairan'],
    M44: ['Aglomerado do Presépio', 'Presépio', 'Colmeia'], M45: ['Plêiades', 'Sete Irmãs'], M51: ['Galáxia Redemoinho', 'Redemoinho', 'Rodamoinho'],
    M57: ['Nebulosa do Anel', 'Anel'], M63: ['Galáxia do Girassol', 'Girassol'], M64: ['Galáxia do Olho Negro', 'Olho Negro'],
    M76: ['Nebulosa Pequeno Haltere', 'Pequeno Haltere'], M78: ['Nebulosa M78'], M81: ['Galáxia de Bode', 'Bode'], M82: ['Galáxia do Charuto', 'Charuto'],
    M83: ['Galáxia Cata-vento do Sul', 'Cata-vento do Sul', 'Cata-vento Austral'], M87: ['Virgo A'], M97: ['Nebulosa da Coruja', 'Coruja'],
    M101: ['Galáxia do Cata-vento', 'Cata-vento'], M104: ['Galáxia Sombrero', 'Sombrero'],
    NGC7293: ['Nebulosa Hélice', 'Hélice', 'Helix', 'Hélix', 'Olho de Deus'], NGC2070: ['Nebulosa da Tarântula', 'Tarântula'],
    NGC3372: ['Nebulosa de Carina', 'Carina', 'Eta Carinae'], NGC5139: ['Ômega Centauri'], NGC104: ['47 Tucanae', '47 Tuc'],
    NGC4755: ['Caixa de Joias', 'Joia', 'Jóia'], NGC253: ['Galáxia do Escultor', 'Escultor', 'Moeda de Prata'], NGC5128: ['Centaurus A'],
    NGC2238: ['Nebulosa Roseta', 'Roseta', 'Rosette'], NGC7000: ['Nebulosa América do Norte', 'América do Norte'], IC5070: ['Nebulosa Pelicano', 'Pelicano'],
    NGC6960: ['Nebulosa do Véu', 'Véu', 'Véu Oeste', 'Vassoura da Bruxa'], NGC6992: ['Véu Leste'], IC434: ['Cabeça de Cavalo', 'Nebulosa Cabeça de Cavalo'],
    NGC2024: ['Nebulosa da Chama', 'Chama'], NGC6334: ['Nebulosa Pata de Gato', 'Pata de Gato'], NGC6357: ['Nebulosa da Lagosta', 'Lagosta', 'Guerra e Paz'],
    IC4628: ['Nebulosa do Camarão', 'Camarão'], NGC2359: ['Capacete de Thor'], IC2944: ['Nebulosa da Galinha Correndo', 'Galinha Correndo'],
    NGC3132: ['Nebulosa do Anel do Sul', 'Anel do Sul', 'Oito Explosões'], IC418: ['Nebulosa Espirógrafo', 'Espirógrafo'],
    NGC3242: ['Fantasma de Júpiter'], NGC7009: ['Nebulosa Saturno'], NGC6543: ['Nebulosa Olho de Gato', 'Olho de Gato'],
    NGC2264: ['Aglomerado Árvore de Natal', 'Árvore de Natal', 'Nebulosa do Cone'], NGC7635: ['Nebulosa da Bolha', 'Bolha'],
    IC1805: ['Nebulosa do Coração', 'Coração'], IC1848: ['Nebulosa da Alma', 'Alma'], NGC6888: ['Nebulosa Crescente', 'Crescente'],
    IC2177: ['Nebulosa da Gaivota', 'Gaivota'], NGC1977: ['Nebulosa do Homem Correndo', 'Homem Correndo'], IC2118: ['Nebulosa Cabeça de Bruxa', 'Cabeça de Bruxa'],
    NGC292: ['Pequena Nuvem de Magalhães'], 'ESO056-115': ['Grande Nuvem de Magalhães'], C99: ['Saco de Carvão'],
    NGC2392: ['Nebulosa do Esquimó', 'Esquimó'], NGC1499: ['Nebulosa Califórnia', 'Califórnia'], IC5146: ['Nebulosa do Casulo', 'Casulo'],
    NGC281: ['Nebulosa Pac-Man', 'Pac-Man'], NGC6302: ['Nebulosa da Borboleta', 'Nebulosa do Inseto'], NGC3918: ['Planetária Azul'],
    NGC3532: ['Aglomerado do Poço dos Desejos', 'Poço dos Desejos'], IC2602: ['Plêiades do Sul'], NGC4565: ['Galáxia da Agulha', 'Agulha'],
    NGC1365: ['Grande Galáxia Espiral Barrada'], NGC6188: ['Dragões de Ara'], NGC6164: ['Ovo de Dragão'], NGC2736: ['Nebulosa do Lápis', 'Lápis'],
    NGC1980: ['Nebulosa Running Man'], NGC2174: ['Nebulosa Cabeça de Macaco', 'Cabeça de Macaco'], NGC6820: [], 'Mel111': ['Aglomerado de Coma'],
  };
  const SER = { Se1: 'Ser', Se2: 'Ser' };
  const STOP = new Set(['nebulosa', 'nebula', 'neb', 'galaxia', 'galaxy', 'gal', 'aglomerado', 'cluster', 'the', 'a', 'o', 'de', 'da', 'do', 'das', 'dos', 'of', 'grande', 'great']);

  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w && !STOP.has(w)).join('');
  }
  const plainNorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');

  // ---------- índice ----------
  let entries = null; const byDesig = new Map(); const byName = new Map();
  // Mesmo nome em 2 objetos ("Helix Nebula" × "Helix Galaxy"): vence o mais conhecido
  // (nome PT cadastrado > Messier > Caldwell); empate = ambíguo, não decide sozinho.
  const nameScore = new Map();
  function addName(key, e, score) {
    if (!key || key.length < 3) return;
    const prev = byName.get(key);
    if (prev === e) return;
    const ps = nameScore.has(key) ? nameScore.get(key) : -1;
    if (score > ps) { byName.set(key, e); nameScore.set(key, score); }
    else if (score === ps) byName.set(key, null);
  }
  function build() {
    if (entries) return;
    entries = [];
    (window.DSOCatalog || []).concat(EXTRA).forEach((r) => {
      const e = { name: r[0], type: r[1], ra: r[2], dec: r[3], con: SER[r[4]] || r[4], size: r[5] || null, mag: r[6], M: r[7] || 0, C: r[8] || 0,
        common: r[9] ? r[9].split(',').map((x) => x.trim()).filter(Boolean) : [], alt: r[10] ? r[10].split(' ').filter(Boolean) : [] };
      if (e.name === 'NGC5866' && !e.M) e.M = 102; // M102: identificação mais aceita
      entries.push(e);
    });
    entries.forEach((e) => {
      const d = [e.name, ...e.alt]; if (e.M) d.push('M' + e.M); if (e.C) d.push('C' + e.C);
      d.forEach((x) => { const k = plainNorm(x); if (!byDesig.has(k)) byDesig.set(k, e); });
      if (e.M) byDesig.set('m' + e.M, e); // Messier sempre vence
    });
    entries.forEach((e) => {
      const pt = PT[e.M ? 'M' + e.M : e.name] || PT[e.name] || [];
      e.pt = pt;
      const base = (e.M ? 2 : 0) + (e.C ? 1 : 0);
      pt.forEach((n) => addName(norm(n), e, 10 + base));
      e.common.forEach((n) => addName(norm(n), e, base));
    });
  }

  /** "M 8", "Messier 8", "NGC 6523", "ngc6523", "IC 434", "C 63", "Caldwell 63" → chave de designação. */
  function desigKey(text, whole) {
    const t = String(text || '').trim();
    const re = whole
      ? /^(messier|m|ngc|ic|caldwell|c|mel|melotte|b|barnard)\s*[-_]?\s*0*(\d{1,4})$/i
      : /(?:^|[^a-z0-9])(messier|m|ngc|ic|caldwell|mel|melotte)\s*[-_]?\s*0*(\d{1,4})(?![0-9])/i;
    const m = t.match(re);
    if (!m) return null;
    let p = m[1].toLowerCase();
    if (p === 'messier') p = 'm'; else if (p === 'caldwell') p = 'c'; else if (p === 'melotte') p = 'mel'; else if (p === 'barnard') p = 'b';
    return p + m[2];
  }

  function lookup(text) {
    build();
    if (!text) return null;
    let k = desigKey(text, true);
    if (k && byDesig.has(k)) return byDesig.get(k);
    const n = norm(text);
    if (n && byName.get(n)) return byName.get(n);
    k = desigKey(text, false); // designação no meio do texto ("NGC 2237 - Rosette")
    if (k && byDesig.has(k)) return byDesig.get(k);
    return null;
  }

  const refKey = (e) => (e ? (e.M ? 'M' + e.M : e.name) : null);
  function label(e) {
    if (e.M) return 'M' + e.M;
    const m = e.name.match(/^(NGC|IC|C|Mel|B)(\d+)$/);
    return m ? `${m[1]} ${m[2]}` : e.name;
  }
  function displayName(e) { return e.pt[0] || e.common[0] || label(e); }

  /** Chave de referência de uma ficha sua (pela designação, id ou nome). Sem chute "parecido". */
  function refKeyOfObject(o) {
    if (!o || o.type === 'planeta' || o.type === 'paisagem') return null;
    const e = (o.catalog && o.catalog !== '—' && lookup(o.catalog)) || lookup(o.id) || lookup(o.commonName);
    return refKey(e);
  }

  const alive = (objects) => (objects || []).filter((o) => !o.deleted);

  /** Ficha que você já tem pra esse texto (nome digitado, designação…). */
  function findExisting(text, objects) {
    if (!text) return null;
    const list = alive(objects);
    const n = plainNorm(text); const nn = norm(text);
    const direct = list.find((o) => plainNorm(o.commonName) === n || (o.catalog && o.catalog !== '—' && plainNorm(o.catalog) === n) || plainNorm(o.id) === n || (nn && norm(o.commonName) === nn));
    if (direct) return direct;
    const key = refKey(lookup(text));
    if (!key) return null;
    const same = list.filter((o) => refKeyOfObject(o) === key);
    if (!same.length) return null;
    return same.sort((a, b) => rank(b) - rank(a))[0];
  }

  // qual ficha "vale mais" quando há duplicadas: catálogo, coordenadas, não-customizada
  function rank(o) {
    let r = 0;
    if (o.catalog && o.catalog !== '—') r += 4;
    if (o.ra && o.ra !== '—') r += 2;
    if (!o.custom) r += 1;
    return r;
  }

  function fmtRA(deg) {
    let s = Math.round((((deg % 360) + 360) % 360) / 15 * 3600); s %= 86400;
    const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60;
    return `${String(h).padStart(2, '0')}h${String(m).padStart(2, '0')}m${String(x).padStart(2, '0')}s`;
  }
  function fmtDec(deg) {
    const sign = deg < 0 ? '-' : '+'; let s = Math.round(Math.abs(deg) * 3600);
    const d = Math.floor(s / 3600); s -= d * 3600; const m = Math.floor(s / 60); const x = s - m * 60;
    return `${sign}${String(d).padStart(2, '0')}°${String(m).padStart(2, '0')}′${String(x).padStart(2, '0')}″`;
  }

  /** Ficha completa a partir da referência. */
  function objectFromRef(e) {
    const lab = label(e);
    const c = window.SkyData && window.SkyData.CONSTELLATIONS && window.SkyData.CONSTELLATIONS[e.con];
    return {
      id: lab.replace(/\s+/g, ''),
      catalog: lab,
      commonName: displayName(e),
      type: TYPE_MAP[e.type] || 'outro',
      constellation: c ? (c.la || c.n) : (e.con || '—'),
      ra: fmtRA(e.ra),
      dec: fmtDec(e.dec),
      magnitude: e.mag != null ? e.mag : null,
      sizeArcmin: e.size || null,
      source: 'openngc',
    };
  }

  /** Grupos de fichas que parecem o mesmo alvo → [{ primary, others: [...] }]. */
  function duplicateGroups(objects, photosByObject) {
    const groups = new Map();
    alive(objects).forEach((o) => {
      if (o.type === 'planeta' || o.type === 'paisagem') return;
      const key = refKeyOfObject(o) || (o.custom ? 'nome:' + norm(o.commonName) : null);
      if (!key || key === 'nome:') return;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(o);
    });
    const out = [];
    groups.forEach((list, key) => {
      if (list.length < 2) return;
      const nPh = (o) => ((photosByObject && photosByObject[o.id]) || []).length;
      const sorted = list.slice().sort((a, b) => rank(b) - rank(a) || nPh(b) - nPh(a));
      out.push({ key, primary: sorted[0], others: sorted.slice(1) });
    });
    return out;
  }

  /** Alvo pelo nome do arquivo. Seestar: "Stacked_210_M 8_10.0s_IRCUT_20231014-221501.jpg". */
  function fromFileName(name) {
    const base = String(name || '').replace(/\.[a-z0-9]+$/i, '');
    const seestar = base.match(/^(?:Stacked|Light|DSO_Stacked)_\d+_(.+?)_[\d.]+s_/i);
    if (seestar) { const e = lookup(seestar[1].replace(/_/g, ' ')); if (e) return e; }
    const k = desigKey(base.replace(/_/g, ' '), false);
    return k ? (build(), byDesig.get(k) || null) : null;
  }

  /** Sugestões enquanto digita: suas fichas primeiro, depois o catálogo. */
  function suggest(text, objects, limit) {
    build();
    const n = norm(text); const lim = limit || 6;
    if (!n || n.length < 2) return [];
    const out = []; const seen = new Set();
    alive(objects).forEach((o) => {
      if (out.length >= lim) return;
      const hay = norm(o.commonName) + ' ' + plainNorm(o.catalog) + ' ' + plainNorm(o.id);
      if (hay.includes(n)) { out.push({ kind: 'mine', object: o }); const k = refKeyOfObject(o); if (k) seen.add(k); }
    });
    const exact = lookup(text);
    const cands = exact ? [exact] : [];
    if (cands.length < lim) {
      for (const e of entries) {
        if (cands.length >= lim * 2) break;
        if (e === exact) continue;
        const names = e.pt.concat(e.common).map(norm);
        if (names.some((x) => x.startsWith(n)) || plainNorm(label(e)).startsWith(plainNorm(text))) cands.push(e);
      }
    }
    cands.forEach((e) => {
      if (out.length >= lim) return;
      const k = refKey(e); if (seen.has(k)) return; seen.add(k);
      out.push({ kind: 'ref', ref: e, label: label(e), name: displayName(e) });
    });
    return out;
  }

  // ---------- coordenadas ----------
  function sexa(v, isRA) {
    if (v == null) return null;
    const m = String(v).trim().match(/^([+-]?)(\d+)[\s:hd°]+(\d+)[\s:m′']+([\d.]+)/);
    if (!m) return null;
    const x = (+m[2] + m[3] / 60 + m[4] / 3600) * (isRA ? 15 : 1);
    return m[1] === '-' ? -x : x;
  }
  /** RA/Dec (graus) do cabeçalho FITS, ou null. */
  function fitsCoords(h) {
    if (!h) return null;
    const ra = typeof h.RA === 'number' ? h.RA : typeof h.CRVAL1 === 'number' ? h.CRVAL1 : sexa(h.OBJCTRA, true);
    const dec = typeof h.DEC === 'number' ? h.DEC : typeof h.CRVAL2 === 'number' ? h.CRVAL2 : sexa(h.OBJCTDEC, false);
    if (ra == null || dec == null || !isFinite(ra) || !isFinite(dec) || Math.abs(dec) > 90) return null;
    return { ra: ((ra % 360) + 360) % 360, dec };
  }
  function sepDeg(ra1, de1, ra2, de2) {
    const r = Math.PI / 180;
    const c = Math.sin(de1 * r) * Math.sin(de2 * r) + Math.cos(de1 * r) * Math.cos(de2 * r) * Math.cos((ra1 - ra2) * r);
    return Math.acos(Math.min(1, Math.max(-1, c))) / r;
  }
  /** Objeto do catálogo no centro da foto: o mais "fotografável" num raio de ~meio campo do S30. */
  function nearest(ra, dec, maxArcmin) {
    build();
    const lim = (maxArcmin || 40) / 60;
    let best = null; let bestScore = -Infinity;
    for (const e of entries) {
      const d = sepDeg(ra, dec, e.ra, e.dec);
      if (d > Math.max(lim, Math.min(1.5, (e.size || 0) / 120))) continue; // objetos grandes contam até a borda
      const score = (e.M ? 3 : 0) + (e.C ? 2 : 0) + (e.pt.length ? 2 : 0) + (e.common.length ? 1 : 0) - d * 4 - (e.mag != null ? e.mag / 10 : 1);
      if (score > bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  return { lookup, findExisting, objectFromRef, duplicateGroups, fromFileName, suggest, refKeyOfObject, label, displayName, norm, fitsCoords, nearest, fmtRA, fmtDec, TYPE_MAP };
})();
