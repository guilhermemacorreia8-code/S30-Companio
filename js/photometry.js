/**
 * Photometry - fotometria de estrelas variáveis com o Seestar.
 *
 * Duas fontes de medida:
 *  - CSV exportado pelo modo Fotometria do app Seestar (banda "CV": sem filtro, zero do catálogo);
 *  - arquivos FITS brutos, medidos aqui no canal verde (banda "TG", a que a AAVSO aceita pra
 *    câmeras coloridas): acha as estrelas, reconhece o campo pelo catálogo Tycho-2/APASS,
 *    mede o alvo e um conjunto de estrelas de comparação (fotometria diferencial de conjunto).
 *
 * Guarda tudo em localStorage (sincroniza pelo Drive) e calcula: curva de luz, fase,
 * instante dos mínimos das eclipsantes (O−C), distância das Cefeidas, arquivo AAVSO.
 */
window.Photometry = (function () {
  const KEY = 's30-photometry';
  const D2R = Math.PI / 180;

  // kind: ecl (época = mínimo), puls/ceph/long (época = máximo), event (vigilância)
  const T = (name, auid, ra, dec, type, period, epoch, max, min, kind, why) => ({ name, auid, ra, dec, type, period, epoch, max, min, kind, why, builtin: true });
  const TARGETS = [
    T('S Ant', '000-BCZ-795', 143.0766, -28.6278, 'EW', 0.6483489, 2452627.7968, 6.27, 6.83, 'ecl', 'Duas estrelas encostadas: o brilho sobe e desce o tempo todo, com um mínimo a cada 7h47. Numa noite você pega um ciclo inteiro.'),
    T('RS Sgr', '000-BCW-978', 274.4010, -34.1073, 'EA', 2.415684, 2420586.387, 6.01, 6.97, 'ecl', 'Eclipse fundo (quase 1 magnitude) a cada 2,4 dias. Ótima pra medir o instante do mínimo (O−C).'),
    T('RZ Cen', '000-BDK-286', 195.4835, -64.6269, 'EB', 1.8759517, 2429342.942, 8.95, 9.6, 'ecl', 'Eclipsante mais fraca, ideal pro S30 (não satura). Pouco observada: seus dados valem mais.'),
    T('V Pup', '000-BCW-874', 119.5602, -49.2449, 'EB', 1.454485, 2445367.60633, 4.35, 4.92, 'ecl', 'Par de estrelas gigantes azuis se eclipsando a cada 1,45 dia. Brilhante: use 2 s pra não saturar.'),
    T('zet Phe', '000-BFC-600', 17.0962, -55.2458, 'EA', 1.669773, 2441643.689, 3.94, 4.42, 'ecl', 'Eclipse a cada 1,67 dia, visível até a olho nu. Brilhante demais pro S30 sem exposição curta.'),
    T('SX Phe', '000-BCW-822', 356.6370, -41.5819, 'SX Phe', 0.054964438, 2438636.617, 6.76, 7.53, 'puls', 'Pulsa a cada 79 minutos! Em 2 horas você tem uma curva de luz completa — perfeita pro Insta.'),
    T('AI Vel', '000-BBP-354', 123.5215, -44.5758, 'HADS', 0.11157411, null, 6.15, 6.76, 'puls', 'Pulsa a cada 2h41 com batimento entre dois ritmos: a curva muda de noite pra noite.'),
    T('U Sgr', '000-BCC-568', 277.9722, -19.1251, 'Cefeida', 6.745226, 2433146.723, 6.28, 7.15, 'ceph', 'Cefeida dentro do aglomerado M25 (foto bonita + ciência). Dá pra calcular a distância dela.'),
    T('Y Sgr', '000-BCC-110', 275.3458, -18.8600, 'Cefeida', 5.773383, 2435364.24, 5.35, 6.09, 'ceph', 'Cefeida de 5,8 dias: medindo umas 8 noites você tem o ciclo e a distância.'),
    T('W Sgr', '000-BCW-976', 271.2551, -29.5801, 'Cefeida', 7.594984, 2455838.06, 4.28, 5.10, 'ceph', 'Cefeida brilhante de 7,6 dias, alta no céu do Brasil no inverno.'),
    T('eta Aql', '000-BCT-763', 298.1182, 1.0057, 'Cefeida', 7.17679, 2436084.656, 3.49, 4.30, 'ceph', 'Uma das primeiras Cefeidas descobertas (1784). Brilhante: exposição curta.'),
    T('l Car', '000-BBQ-721', 146.3117, -62.5079, 'Cefeida', 35.561, 2447774.31, 3.32, 4.12, 'ceph', 'Cefeida gigante de 35 dias, sempre visível do Sul. Brilhante: exposição curta.'),
    T('bet Dor', '000-BCV-841', 83.4063, -62.4898, 'Cefeida', 9.842675, 2460452.84, 3.41, 4.08, 'ceph', 'Cefeida de 9,8 dias perto da Grande Nuvem de Magalhães. Brilhante: exposição curta.'),
    T('kap Pav', '000-BDB-938', 284.2377, -67.2335, 'W Vir', 9.0823, 2455860.885, 3.91, 4.78, 'ceph', 'Cefeida "de população antiga" (tipo W Virginis). Sempre visível do Sul.'),
    T('omi Cet', '000-BBD-706', 34.8366, -2.9776, 'Mira', 331.3, 2458457, 2.0, 10.1, 'long', 'Mira, a "maravilhosa": vai de visível a olho nu a mag 10 em 11 meses. Um diário de um ano.'),
    T('R Car', '000-BBQ-500', 143.0608, -62.7889, 'Mira', 307.9, 2454597, 3.9, 10.5, 'long', 'Mira austral, sempre acima do horizonte no Sul. Varia 600 vezes em brilho.'),
    T('R Hya', '000-BBT-665', 202.4282, -23.2813, 'Mira', 359, 2459110, 3.5, 10.9, 'long', 'Mira cujo período vem encolhendo há 300 anos.'),
    T('R Sct', '000-BCD-304', 281.8706, -5.7051, 'RV Tau', 144.1, 2444872, 4.2, 8.6, 'long', 'Supergigante que alterna mínimos rasos e fundos, meio caótica.'),
    T('L2 Pup', '000-BBM-731', 108.3847, -44.6397, 'Semirregular', 140.6, null, 2.6, 8.0, 'long', 'Gigante vermelha envolta em poeira, escurecendo nas últimas décadas.'),
    T('eta Car', '000-BBR-655', 161.2647, -59.6844, 'S Dor', 2022.9, 2454863, 4.0, 7.9, 'long', 'A estrela monstro do céu austral, instável, com uma erupção em 1843. Acompanhamento de anos.'),
    T('T CrB', '000-BBW-825', 239.8757, 25.9202, 'Nova recorrente', null, null, 2.0, 10.8, 'event', 'A nova "anunciada": explode a cada ~80 anos (última em 1946). Hoje ~mag 10; na explosão vai a ~2 em horas.'),
    T('RY Sgr', '000-BCG-016', 289.1365, -33.5223, 'R CrB', null, null, 5.8, 14.0, 'event', 'Some sem aviso quando forma poeira: pode cair de 6 pra 14. Flagrar uma queda é um evento.'),
  ];
  const KIND_LABEL = { ecl: 'Binárias eclipsantes', puls: 'Pulsação rápida', ceph: 'Cefeidas', long: 'Longo período', event: 'Vigilância' };

  // ---------- dados ----------

  function blank() { return { obs: [], stars: {}, deleted: [], updatedAt: '' }; }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY));
      if (d && Array.isArray(d.obs)) return Object.assign(blank(), d);
    } catch (e) { /* vazio */ }
    return blank();
  }
  function save(d) {
    d.updatedAt = new Date().toISOString();
    localStorage.setItem(KEY, JSON.stringify(d));
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function allStars() {
    const d = load();
    const list = TARGETS.slice();
    Object.values(d.stars).forEach((s) => { if (!list.some((t) => t.name === s.name)) list.push(s); });
    if (window.SkyEvents) {
      window.SkyEvents.targets(new Date()).filter((t) => t.event !== 'cometa').forEach((t) => {
        const name = t.commonName.replace(/^(Supernova|Nova|Transiente) /, '').replace(/ em .*$/, '');
        if (list.some((x) => x.name === name)) return;
        list.push({ name, auid: '', ra: t.raDeg, dec: t.decDeg, type: t.event === 'nova' ? 'Nova extragaláctica' : /^unk/i.test(t.snType) ? 'Supernova (sem classificação)' : 'Supernova ' + t.snType, period: null, epoch: null, max: t.magnitude, min: t.magnitude + 2, kind: 'event', transient: true,
          why: `${t.event === 'nova' ? 'Nova' : 'Supernova'}${t.host && t.host !== 'none' ? ' na galáxia ' + t.host : ''}, descoberta em ${t.first} por ${t.by}.${t.distTxt ? ' A luz dessa explosão saiu de lá há ~' + t.distTxt + '.' : ''} Medindo a cada 2–3 noites você desenha a curva de luz enquanto ela apaga.` });
      });
    }
    return list;
  }
  function getStar(name) { return allStars().find((s) => s.name === name) || null; }
  function addStar(s) { const d = load(); d.stars[s.name] = s; save(d); }
  function obsOf(name) { return load().obs.filter((o) => o.s === name).sort((a, b) => a.jd - b.jd); }
  function addObs(list) {
    const d = load();
    const seen = new Set(d.obs.map((o) => o.s + '|' + o.jd.toFixed(5) + '|' + o.b));
    let n = 0;
    list.forEach((o) => {
      const k = o.s + '|' + o.jd.toFixed(5) + '|' + o.b;
      if (seen.has(k)) return;
      seen.add(k); d.obs.push(Object.assign({ id: uid() }, o)); n++;
    });
    if (n) save(d);
    return n;
  }
  function removeObs(ids) {
    const set = new Set(ids); const d = load();
    d.obs = d.obs.filter((o) => !set.has(o.id));
    d.deleted = d.deleted.concat(ids).slice(-20000);
    save(d);
  }
  function markExported(ids) {
    const set = new Set(ids); const d = load();
    d.obs.forEach((o) => { if (set.has(o.id)) o.x = 1; });
    save(d);
  }

  // sincronização: une as duas listas (apagados ficam marcados pra não voltarem)
  function merge(remote) {
    if (!remote || !Array.isArray(remote.obs)) return { changed: false, needsPush: true };
    const d = load();
    const del = new Set(d.deleted.concat(remote.deleted || []));
    const byId = new Map();
    d.obs.concat(remote.obs).forEach((o) => {
      if (del.has(o.id)) return;
      const prev = byId.get(o.id);
      byId.set(o.id, prev ? Object.assign({}, prev, o, { x: prev.x || o.x }) : o);
    });
    const obs = [...byId.values()];
    const stars = Object.assign({}, remote.stars || {}, d.stars);
    const changed = obs.length !== d.obs.length || Object.keys(stars).length !== Object.keys(d.stars).length || obs.some((o) => o.x && !d.obs.find((p) => p.id === o.id && p.x));
    if (changed) {
      const nd = { obs, stars, deleted: [...del].slice(-20000), updatedAt: d.updatedAt };
      localStorage.setItem(KEY, JSON.stringify(nd));
    }
    // a nuvem precisa da versão unida? (algo daqui que lá não tem)
    const rIds = new Set(remote.obs.map((o) => o.id + (o.x ? 'x' : '')));
    const needsPush = obs.length !== remote.obs.length || obs.some((o) => !rIds.has(o.id + (o.x ? 'x' : ''))) || del.size !== (remote.deleted || []).length || Object.keys(stars).length !== Object.keys(remote.stars || {}).length;
    return { changed, needsPush };
  }
  function getData() { return load(); }
  function getUpdatedAt() { return load().updatedAt || ''; }
  function touch() { const d = load(); save(d); }

  // ---------- tempo e céu ----------

  const jdOf = (date) => date.getTime() / 864e5 + 2440587.5;
  const dateOfJd = (jd) => new Date((jd - 2440587.5) * 864e5);

  function altAz(ra, dec, lat, lon, date) {
    const d = jdOf(date) - 2451545;
    const gmst = (280.46061837 + 360.98564736629 * d) % 360;
    const ha = (gmst + lon - ra) * D2R;
    const sl = Math.sin(lat * D2R); const cl = Math.cos(lat * D2R);
    const sd = Math.sin(dec * D2R); const cd = Math.cos(dec * D2R);
    const alt = Math.asin(sl * sd + cl * cd * Math.cos(ha));
    const az = Math.atan2(-cd * Math.sin(ha), sd * cl - cd * Math.cos(ha) * sl);
    return { alt: alt / D2R, az: ((az / D2R) + 360) % 360 };
  }
  function airmass(altDeg) {
    if (altDeg <= 0) return null;
    return 1 / (Math.sin(altDeg * D2R) + 0.50572 * Math.pow(altDeg + 6.07995, -1.6364));
  }

  /** Eventos de um alvo numa janela [t0, t1] (Date): mínimos, máximos ou fase. */
  function events(star, t0, t1) {
    const out = [];
    if (!star.period || !star.epoch) return out;
    const j0 = jdOf(t0); const j1 = jdOf(t1); const P = star.period;
    if (star.kind === 'ecl') {
      const halves = star.type === 'EA' ? [0] : [0, 0.5];
      halves.forEach((h) => {
        for (let n = Math.ceil((j0 - star.epoch) / P - h); star.epoch + (n + h) * P <= j1; n++) {
          out.push({ jd: star.epoch + (n + h) * P, what: h ? 'mínimo secundário' : 'mínimo (eclipse)' });
        }
      });
    } else if (star.kind === 'puls' || star.kind === 'ceph') {
      for (let n = Math.ceil((j0 - star.epoch) / P); star.epoch + n * P <= j1 && out.length < 40; n++) out.push({ jd: star.epoch + n * P, what: 'máximo' });
    }
    return out.sort((a, b) => a.jd - b.jd);
  }
  function phaseAt(star, jd) {
    if (!star.period || !star.epoch) return null;
    const p = ((jd - star.epoch) / star.period) % 1;
    return p < 0 ? p + 1 : p;
  }

  // ---------- CSV do Seestar ----------

  function splitRow(line, delim) {
    const out = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (c === delim && !q) { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  }
  function parseSexa(v, hours) {
    const s = String(v).trim();
    if (/^[+-]?\d+(\.\d+)?$/.test(s)) return Number(s);
    const m = s.match(/([+-]?)(\d+)[:hd°\s]+(\d+)[:m'\s]+([\d.]+)/i);
    if (!m) return NaN;
    const val = Number(m[2]) + Number(m[3]) / 60 + Number(m[4]) / 3600;
    return (m[1] === '-' ? -val : val) * (hours ? 15 : 1);
  }
  function parseTime(v) {
    const s = String(v).trim();
    if (/^\d{7}(\.\d+)?$/.test(s)) return Number(s); // JD
    if (/^\d{5}(\.\d+)?$/.test(s)) return Number(s) + 2400000.5; // MJD
    let iso = s.replace(' ', 'T');
    if (!/[zZ]|[+-]\d\d:?\d\d$/.test(iso)) iso += 'Z'; // o Seestar grava em UTC
    const t = Date.parse(iso);
    return Number.isFinite(t) ? jdOf(new Date(t)) : NaN;
  }

  /** Lê o CSV do Seestar. Devolve grupos por estrela: [{name?, ra, dec, rows:[{jd,m,e}]}]. */
  function parseCsv(text) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() && !/^\s*#/.test(l));
    if (lines.length < 2) throw new Error('O arquivo está vazio.');
    const delim = [',', ';', '\t'].map((d) => [d, lines[0].split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    let hi = lines.findIndex((l) => /mag/i.test(l));
    if (hi < 0) throw new Error('Não achei a coluna de magnitude no CSV.');
    const head = splitRow(lines[hi], delim).map((h) => h.toLowerCase());
    const find = (re, not) => head.findIndex((h) => re.test(h) && !(not && not.test(h)));
    const cJd = find(/(^|[^a-z])(b?jd|hjd|julian)/);
    const cMjd = find(/mjd/);
    const cTime = find(/time|date|utc|data|hora/, /jd/);
    const cMag = find(/mag/, /err|sig|unc|cat|ref|comp|inst/);
    const cErr = find(/err|sigma|unc/);
    const cRa = find(/(^|[^a-z])ra([^a-z]|$)|right.?asc|^ar$/);
    const cDec = find(/dec/);
    const cName = find(/name|star|target|object|nome|alvo|^id$/);
    if (cMag < 0 || (cJd < 0 && cMjd < 0 && cTime < 0)) throw new Error('Não reconheci as colunas (preciso de data/hora e magnitude).');
    const groups = new Map();
    for (let i = hi + 1; i < lines.length; i++) {
      const r = splitRow(lines[i], delim);
      const m = Number(String(r[cMag]).replace(',', '.'));
      if (!Number.isFinite(m)) continue;
      let jd = cJd >= 0 ? Number(r[cJd]) : NaN;
      if (!Number.isFinite(jd) && cMjd >= 0) jd = Number(r[cMjd]) + 2400000.5;
      if (!Number.isFinite(jd) && cTime >= 0) jd = parseTime(r[cTime]);
      if (!(jd > 2400000)) continue;
      const ra = cRa >= 0 ? parseSexa(r[cRa], /:|h/i.test(r[cRa])) : NaN;
      const dec = cDec >= 0 ? parseSexa(r[cDec], false) : NaN;
      const name = cName >= 0 ? r[cName] : '';
      const key = name || (Number.isFinite(ra) ? ra.toFixed(2) + ',' + dec.toFixed(2) : '?');
      if (!groups.has(key)) groups.set(key, { name, ra, dec, rows: [] });
      const e = cErr >= 0 ? Number(String(r[cErr]).replace(',', '.')) : NaN;
      groups.get(key).rows.push({ jd, m, e: Number.isFinite(e) ? e : null });
    }
    if (!groups.size) throw new Error('Nenhuma medida válida no arquivo.');
    return [...groups.values()];
  }

  function angDist(ra1, de1, ra2, de2) {
    const a = Math.sin(de1 * D2R) * Math.sin(de2 * D2R) + Math.cos(de1 * D2R) * Math.cos(de2 * D2R) * Math.cos((ra1 - ra2) * D2R);
    return Math.acos(Math.max(-1, Math.min(1, a))) / D2R;
  }
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  /** Acha a estrela: pela lista, pelo nome ou pela posição (VSX da AAVSO). */
  async function identify(name, ra, dec) {
    const stars = allStars();
    if (name) { const s = stars.find((x) => norm(x.name) === norm(name)); if (s) return s; }
    if (Number.isFinite(ra) && Number.isFinite(dec)) {
      const s = stars.find((x) => angDist(x.ra, x.dec, ra, dec) < 0.02);
      if (s) return s;
      try { const v = await vsxNear(ra, dec); if (v) return v; } catch (e) { /* offline */ }
    }
    if (name) { try { const v = await vsxLookup(name); if (v) return v; } catch (e) { /* offline */ } }
    return null;
  }

  // ---------- VSX (catálogo de variáveis da AAVSO) ----------

  function fromVsx(o) {
    const t = String(o.VariabilityType || '');
    const kind = /^E/.test(t) ? 'ecl' : /DCEP|CW|CEP/.test(t) ? 'ceph' : /HADS|SX|DSCT|RR/.test(t) ? 'puls' : /^M|SR|RV|LB|SDOR/.test(t) ? 'long' : 'event';
    const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
    return {
      name: o.Name, auid: o.AUID || '', ra: num(o.RA2000), dec: num(o.Declination2000), type: t,
      period: num(o.Period), epoch: num(o.Epoch), max: num(o.MaxMag), min: num(o.MinMag), kind, why: '',
    };
  }
  async function vsxLookup(ident) {
    const r = await fetch('https://vsx.aavso.org/index.php?view=api.object&format=json&ident=' + encodeURIComponent(ident));
    const j = await r.json();
    return j && j.VSXObject && j.VSXObject.Name ? fromVsx(j.VSXObject) : null;
  }
  async function vsxNear(ra, dec) {
    const r = await fetch(`https://vsx.aavso.org/index.php?view=api.list&format=json&ra=${ra.toFixed(5)}&dec=${dec.toFixed(5)}&radius=0.01`);
    const j = await r.json();
    let l = j && j.VSXObjects && j.VSXObjects.VSXObject;
    if (!l) return null;
    if (!Array.isArray(l)) l = [l];
    l.sort((a, b) => angDist(ra, dec, +a.RA2000, +a.Declination2000) - angDist(ra, dec, +b.RA2000, +b.Declination2000));
    return l.length ? fromVsx(l[0]) : null;
  }

  // ---------- medida em FITS ----------

  const catCache = new Map();
  async function fetchCatalog(ra, dec, radius, faint) {
    const lim = Math.max(12.5, Math.min(15, faint || 0));
    const k = ra.toFixed(2) + ',' + dec.toFixed(2) + ',' + radius.toFixed(1) + ',' + lim;
    if (catCache.has(k)) return catCache.get(k);
    const base = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-c=' + encodeURIComponent(ra.toFixed(5) + ' ' + (dec >= 0 ? '+' : '') + dec.toFixed(5)) + '&-c.r=' + radius.toFixed(2) + '&-c.u=deg&-out.max=6000';
    const tsv = async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error('catálogo ' + r.status);
      return (await r.text()).split('\n').filter((l) => l && !/^[#\s-]/.test(l) && /^\d/.test(l)).map((l) => l.split('\t').map((x) => parseFloat(x)));
    };
    const [tyc, apass] = await Promise.all([
      tsv(base + '&-source=I/259/tyc2&-out=RAmdeg,DEmdeg,BTmag,VTmag&VTmag=%3C11.5'),
      tsv(base + '&-source=II/336/apass9&-out=RAJ2000,DEJ2000,Vmag,e_Vmag,Bmag&Vmag=%3C' + lim).catch(() => []),
    ]);
    const stars = [];
    tyc.forEach(([r, d, bt, vt]) => {
      if (!Number.isFinite(r) || !Number.isFinite(vt)) return;
      const v = Number.isFinite(bt) ? vt - 0.09 * (bt - vt) : vt;
      stars.push({ ra: r, dec: d, v, ev: vt < 9 ? 0.02 : 0.06, bv: Number.isFinite(bt) ? 0.85 * (bt - vt) : null, src: 'Tycho' });
    });
    apass.forEach(([r, d, v, ev, b]) => {
      if (!Number.isFinite(r) || !Number.isFinite(v) || v < 9.5) return; // abaixo de ~9.5 o APASS satura; vale o Tycho
      if (stars.some((s) => Math.abs(s.dec - d) < 0.002 && angDist(s.ra, s.dec, r, d) < 0.0015)) return;
      stars.push({ ra: r, dec: d, v, ev: Number.isFinite(ev) && ev > 0 ? ev : 0.05, bv: Number.isFinite(b) ? b - v : null, src: 'APASS' });
    });
    stars.sort((a, b) => a.v - b.v);
    catCache.set(k, stars);
    return stars;
  }

  function tangent(ra0, dec0, ra, dec) {
    const a = (ra - ra0) * D2R; const d = dec * D2R; const d0 = dec0 * D2R;
    const cc = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(a);
    return [Math.cos(d) * Math.sin(a) / cc / D2R * 3600, (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(a)) / cc / D2R * 3600];
  }

  /** Fundo do céu em blocos (mediana), pra achar estrelas mesmo com gradiente. */
  function backgroundMap(img, w, h, B) {
    const nx = Math.ceil(w / B); const ny = Math.ceil(h / B);
    const med = new Float32Array(nx * ny); const sig = new Float32Array(nx * ny);
    const buf = [];
    for (let by = 0; by < ny; by++) for (let bx = 0; bx < nx; bx++) {
      buf.length = 0;
      for (let y = by * B; y < Math.min(h, by * B + B); y += 2) for (let x = bx * B; x < Math.min(w, bx * B + B); x += 2) buf.push(img[y * w + x]);
      buf.sort((a, b) => a - b);
      const m = buf[buf.length >> 1];
      med[by * nx + bx] = m;
      sig[by * nx + bx] = Math.max(1e-6, (m - buf[Math.floor(buf.length * 0.16)]));
    }
    return { at: (x, y) => { const i = Math.min(ny - 1, (y / B) | 0) * nx + Math.min(nx - 1, (x / B) | 0); return [med[i], sig[i]]; } };
  }

  function detect(img, w, h, satLevel) {
    const bg = backgroundMap(img, w, h, 64);
    const dets = [];
    const M = 6;
    for (let y = M; y < h - M; y++) {
      for (let x = M; x < w - M; x++) {
        const v = img[y * w + x];
        const [b, s] = bg.at(x, y);
        if (v < b + 6 * s) continue;
        let peak = true;
        for (let dy = -2; dy <= 2 && peak; dy++) for (let dx = -2; dx <= 2; dx++) { if ((dx || dy) && img[(y + dy) * w + x + dx] > v) { peak = false; break; } }
        if (!peak) continue;
        let f = 0; let sx = 0; let sy = 0; let sxx = 0; let n = 0;
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const p = img[(y + dy) * w + x + dx] - b;
          if (p <= 0) continue;
          f += p; sx += p * dx; sy += p * dy; sxx += p * (dx * dx + dy * dy); n++;
        }
        if (n < 4 || f <= 0) continue;
        const cx = x + sx / f; const cy = y + sy / f;
        const r2 = sxx / f - (sx / f) ** 2 - (sy / f) ** 2;
        dets.push({ x: cx, y: cy, f, peak: v, sat: v >= satLevel, fwhm: 2.355 * Math.sqrt(Math.max(0.2, r2 / 2)) });
      }
    }
    dets.sort((a, b) => b.f - a.f);
    // descarta picos duplicados muito perto de uma estrela mais forte
    const keep = [];
    dets.forEach((d) => { if (!keep.some((k) => (k.x - d.x) ** 2 + (k.y - d.y) ** 2 < 25)) keep.push(d); });
    return { dets: keep, bg };
  }

  /** Reconhece o campo: semelhança (escala, rotação, espelho, deslocamento) entre catálogo e imagem. */
  function matchField(dets, cat, ra0, dec0, pxScale, w, h, prev, opts) {
    const tol = (opts && opts.tol) || 0.15; const quick = !!(opts && opts.quick);
    const cp = cat.map((s) => { const [xi, eta] = tangent(ra0, dec0, s.ra, s.dec); return { s, xi, eta }; });
    const imgTop = dets.slice(0, 14);
    const verifyDets = dets.slice(0, 80);
    const cell = 16; const grid = new Map();
    verifyDets.forEach((d, i) => { const k = ((d.x / cell) | 0) + ',' + ((d.y / cell) | 0); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
    const nearest = (x, y, tol) => {
      let best = -1; let bd = tol * tol;
      const gx = (x / cell) | 0; const gy = (y / cell) | 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        (grid.get((gx + a) + ',' + (gy + b)) || []).forEach((i) => { const d2 = (verifyDets[i].x - x) ** 2 + (verifyDets[i].y - y) ** 2; if (d2 < bd) { bd = d2; best = i; } });
      }
      return best;
    };
    const apply = (H, p) => { const xi = H.mir ? -p.xi : p.xi; return [H.a * xi - H.b * p.eta + H.tx, H.b * xi + H.a * p.eta + H.ty]; };
    const verifySet = cp.slice(0, 120);
    const quickSet = cp.slice(0, 30);
    const quickOk = (H) => { // pré-teste barato: precisa casar ao menos 4 das 30 mais brilhantes
      let n = 0;
      for (const p of quickSet) { const [x, y] = apply(H, p); if (x < -5 || y < -5 || x > w + 5 || y > h + 5) continue; if (nearest(x, y, 3) >= 0 && ++n >= 4) return true; }
      return false;
    };
    const score = (H, tol) => {
      let n = 0;
      for (const p of verifySet) {
        const [x, y] = apply(H, p);
        if (x < -5 || y < -5 || x > w + 5 || y > h + 5) continue;
        if (nearest(x, y, tol) >= 0) n++;
      }
      return n;
    };
    let best = null;
    if (prev) { const s = score(prev, 3); if (s >= 8) best = { H: prev, n: s }; }
    if (!best || best.n < 12) {
      const kExp = 1 / pxScale; // px por segundo de arco
      const catTop = cp.slice(0, 45);
      for (let i = 0; i < imgTop.length; i++) for (let j = i + 1; j < imgTop.length; j++) {
        const dx = imgTop[j].x - imgTop[i].x; const dy = imgTop[j].y - imgTop[i].y;
        const dImg = Math.hypot(dx, dy);
        if (dImg < 30) continue;
        for (let a = 0; a < catTop.length; a++) for (let b = 0; b < catTop.length; b++) {
          if (a === b) continue;
          for (const mir of [false, true]) {
            const ax = mir ? -catTop[a].xi : catTop[a].xi; const bx = mir ? -catTop[b].xi : catTop[b].xi;
            const ex = bx - ax; const ey = catTop[b].eta - catTop[a].eta;
            const dCat = Math.hypot(ex, ey);
            const k = dImg / dCat;
            if (k < kExp * (1 - tol) || k > kExp * (1 + tol)) continue;
            // z = (dx+i dy)/(ex+i ey)
            const den = ex * ex + ey * ey;
            const za = (dx * ex + dy * ey) / den; const zb = (dy * ex - dx * ey) / den;
            const H = { a: za, b: zb, mir, tx: 0, ty: 0 };
            H.tx = imgTop[i].x - (za * ax - zb * catTop[a].eta);
            H.ty = imgTop[i].y - (zb * ax + za * catTop[a].eta);
            if (quick && !quickOk(H)) continue;
            const n = score(H, 3);
            if (!best || n > best.n) best = { H, n };
          }
        }
      }
    }
    if (!best || best.n < 6) return null;
    // refina com mínimos quadrados em todos os pares casados
    let H = best.H;
    for (let it = 0; it < 3; it++) {
      const pairs = [];
      for (const p of cp) {
        const [x, y] = apply(H, p);
        if (x < 0 || y < 0 || x > w || y > h) continue;
        const i = nearest(x, y, it ? 2 : 3);
        if (i >= 0) pairs.push([H.mir ? -p.xi : p.xi, p.eta, verifyDets[i].x, verifyDets[i].y]);
      }
      if (pairs.length < 4) break;
      const n = pairs.length;
      let mx = 0; let my = 0; let mu = 0; let mv = 0;
      pairs.forEach(([x, y, u, v]) => { mx += x; my += y; mu += u; mv += v; });
      mx /= n; my /= n; mu /= n; mv /= n;
      let sxx = 0; let sa = 0; let sb = 0;
      pairs.forEach(([x, y, u, v]) => { const X = x - mx; const Y = y - my; const U = u - mu; const V = v - mv; sxx += X * X + Y * Y; sa += X * U + Y * V; sb += X * V - Y * U; });
      const a = sa / sxx; const b = sb / sxx;
      H = { a, b, mir: H.mir, tx: mu - (a * mx - b * my), ty: mv - (b * mx + a * my) };
    }
    const n = score(H, 2);
    return { H, n, project: (ra, dec) => { const [xi, eta] = tangent(ra0, dec0, ra, dec); return apply(H, { xi, eta }); }, scale: 1 / Math.hypot(H.a, H.b) };
  }

  function aperture(img, w, h, x, y, r, rin, rout, satLevel) {
    const ring = []; let sum = 0; let npx = 0; let max = 0;
    const R = Math.ceil(rout);
    const x0 = Math.round(x); const y0 = Math.round(y);
    if (x0 - R < 0 || y0 - R < 0 || x0 + R >= w || y0 + R >= h) return null;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const px = x0 + dx; const py = y0 + dy;
      const d = Math.hypot(px - x, py - y);
      const v = img[py * w + px];
      if (d <= r) { sum += v; npx++; if (v > max) max = v; } else if (d >= rin && d <= rout) ring.push(v);
    }
    if (ring.length < 20) return null;
    ring.sort((a, b) => a - b);
    // fundo: média recortada (tira estrelas que caem no anel)
    const lo = Math.floor(ring.length * 0.1); const hi = Math.ceil(ring.length * 0.7);
    let bs = 0; for (let i = lo; i < hi; i++) bs += ring[i];
    const bkg = bs / (hi - lo);
    let vs = 0; for (let i = lo; i < hi; i++) vs += (ring[i] - bkg) ** 2;
    const sky = Math.sqrt(vs / (hi - lo)) * 1.6;
    const flux = sum - bkg * npx;
    return { flux, npx, bkg, sky, sat: max >= satLevel, max };
  }

  function recenter(img, w, h, x, y, rad) {
    let f = 0; let sx = 0; let sy = 0; let mn = Infinity;
    const x0 = Math.round(x); const y0 = Math.round(y);
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) { const v = img[(y0 + dy) * w + x0 + dx]; if (v < mn) mn = v; }
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const p = img[(y0 + dy) * w + x0 + dx] - mn;
      f += p; sx += p * dx; sy += p * dy;
    }
    if (f <= 0) return [x, y];
    const nx = x0 + sx / f; const ny = y0 + sy / f;
    return Math.hypot(nx - x, ny - y) < rad ? [nx, ny] : [x, y];
  }

  function headNum(head, keys) { for (const k of keys) { const v = Number(head[k]); if (Number.isFinite(v)) return v; } return null; }

  /** Lê só o cabeçalho (posição e nome do alvo) de um FITS. */
  async function fitsInfo(file) {
    const bytes = new Uint8Array(await file.slice(0, 2880 * 6).arrayBuffer());
    const head = {};
    for (let off = 0; off + 80 <= bytes.length; off += 80) {
      let card = ''; for (let i = 0; i < 80; i++) card += String.fromCharCode(bytes[off + i]);
      const key = card.slice(0, 8).trim();
      if (key === 'END') break;
      if (card[8] !== '=') continue;
      let v = card.slice(10).trim();
      if (v.startsWith("'")) { const e = v.indexOf("'", 1); v = v.slice(1, e > 0 ? e : undefined).trim(); } else { v = v.split('/')[0].trim(); if (/^[+-]?[\d.]+(E[+-]?\d+)?$/i.test(v)) v = Number(v); }
      head[key] = v;
    }
    let ra = headNum(head, ['CRVAL1', 'RA', 'OBJCTRA']); let dec = headNum(head, ['CRVAL2', 'DEC', 'OBJCTDEC']);
    if (ra == null && typeof head.OBJCTRA === 'string') { ra = parseSexa(head.OBJCTRA, true); dec = parseSexa(head.OBJCTDEC, false); }
    return { head, ra, dec, object: head.OBJECT || '' };
  }

  /**
   * Mede a estrela num FITS. opts.prev: solução do arquivo anterior (acelera uma série).
   * Devolve {ok, jd, mag, err, nComp, kname, kmag, kcat, am, fwhm, sat, warn[], sol}.
   */
  async function measureFits(file, star, opts) {
    opts = opts || {};
    const warn = [];
    const data = await window.FitsDecode.readData(file);
    const head = data.head;
    const { w, h } = data;
    const img = data.planes.length === 3 ? data.planes[1] : data.planes[0];
    const superpix = data.planes.length === 3 && !(head.NAXIS >= 3);
    const satLevel = (data.nominalMax || 65535) * 0.92;
    if (/lp|dual|duo|ha|oiii|nb/i.test(String(head.FILTER || '')) && !/none|clear|ir.?cut|^uv/i.test(String(head.FILTER || ''))) warn.push('Filtro "' + head.FILTER + '" ligado: desligue o filtro LP pra fotometria.');

    // horário (meio da exposição, UTC)
    const exp = headNum(head, ['EXPTIME', 'EXPOSURE']) || 0;
    let jd = NaN;
    const dobs = head['DATE-OBS'] || head.DATE;
    if (dobs) jd = parseTime(dobs) + exp / 2 / 86400;
    if (!Number.isFinite(jd) && opts.fallbackDate) jd = jdOf(opts.fallbackDate);
    if (!Number.isFinite(jd)) return { ok: false, reason: 'O FITS não tem data (DATE-OBS).' };

    // escala do pixel
    let scale = null;
    const cd = headNum(head, ['CDELT2', 'CD2_2', 'CD1_1']);
    if (cd) scale = Math.abs(cd) * 3600;
    if (!scale) {
      const fl = headNum(head, ['FOCALLEN']) || 150; const pz = headNum(head, ['XPIXSZ', 'PIXSIZE1']) || 2.9;
      scale = 206.265 * pz / fl * (headNum(head, ['XBINNING']) || 1);
    }
    if (superpix && !cd) scale *= 2;

    // centro aproximado: cabeçalho, senão a própria estrela
    let ra0 = headNum(head, ['CRVAL1', 'RA']); let dec0 = headNum(head, ['CRVAL2', 'DEC']);
    if (ra0 == null && typeof head.OBJCTRA === 'string') { ra0 = parseSexa(head.OBJCTRA, true); dec0 = parseSexa(head.OBJCTDEC, false); }
    if (ra0 == null || dec0 == null || angDist(ra0, dec0, star.ra, star.dec) > 3) { ra0 = star.ra; dec0 = star.dec; }
    const halfDiag = Math.hypot(w, h) / 2 * scale / 3600;
    const radius = Math.min(2.5, halfDiag * 1.25 + angDist(ra0, dec0, star.ra, star.dec));
    const cat = await fetchCatalog(ra0, dec0, radius, (star.min != null ? star.min : 10) + 1);
    if (cat.length < 8) return { ok: false, reason: 'Catálogo com poucas estrelas aqui (sem internet?).' };

    const { dets } = detect(img, w, h, satLevel);
    if (dets.length < 8) return { ok: false, reason: 'Poucas estrelas na foto (' + dets.length + '). Nuvem ou foco?' };
    const sol = matchField(dets, cat, ra0, dec0, scale, w, h, opts.prev && opts.prev.H);
    if (!sol || sol.n < 6) return { ok: false, reason: 'Não reconheci o campo de estrelas.' };

    const unsat = dets.filter((d) => !d.sat).slice(0, 40).map((d) => d.fwhm).sort((a, b) => a - b);
    const fwhm = Math.max(1.2, unsat.length ? unsat[unsat.length >> 1] : 2.5);
    const r = Math.max(2.5, 1.7 * fwhm); const rin = r + Math.max(3, fwhm * 1.5); const rout = rin + Math.max(5, fwhm * 2.5);

    // alvo
    let [tx, ty] = sol.project(star.ra, star.dec);
    if (tx < rout || ty < rout || tx > w - rout || ty > h - rout) return { ok: false, reason: 'A estrela ficou fora da foto (ou na borda).', sol };
    [tx, ty] = recenter(img, w, h, tx, ty, Math.max(2, Math.round(fwhm)));
    const ta = aperture(img, w, h, tx, ty, r, rin, rout, satLevel);
    if (!ta || ta.flux <= 0) return { ok: false, reason: 'A estrela não aparece na foto.', sol };
    if (ta.sat) warn.push('Estrela saturada: diminua a exposição (2 s).');

    // estrelas de comparação
    const tMag = star.max != null && star.min != null ? (star.max + star.min) / 2 : 8;
    const comps = [];
    for (const s of cat) {
      if (angDist(s.ra, s.dec, star.ra, star.dec) < 0.01) continue;
      let [x, y] = sol.project(s.ra, s.dec);
      if (x < rout + 2 || y < rout + 2 || x > w - rout - 2 || y > h - rout - 2) continue;
      if (Math.abs(s.v - tMag) > 2.5) continue;
      if (s.bv != null && (s.bv < -0.1 || s.bv > 1.6)) continue; // cores extremas fogem da banda verde
      // vizinha de catálogo dentro do anel estraga a medida
      if (cat.some((o) => o !== s && o.v < s.v + 2.5 && Math.abs(o.dec - s.dec) < 0.05 && angDist(o.ra, o.dec, s.ra, s.dec) * 3600 / scale < rout)) continue;
      [x, y] = recenter(img, w, h, x, y, Math.max(2, Math.round(fwhm)));
      const a = aperture(img, w, h, x, y, r, rin, rout, satLevel);
      if (!a || a.flux <= 0 || a.sat) continue;
      const snr = a.flux / Math.sqrt(a.flux + a.npx * a.sky * a.sky);
      if (snr < 30) continue;
      comps.push({ s, a, snr, zp: s.v + 2.5 * Math.log10(a.flux) });
    }
    if (comps.length < 3) return { ok: false, reason: 'Poucas estrelas de comparação boas (' + comps.length + ').', sol };

    // estrela de checagem: a de brilho mais parecido (fica fora do conjunto)
    comps.sort((a, b) => Math.abs(a.s.v - tMag) - Math.abs(b.s.v - tMag));
    const check = comps.length >= 4 ? comps.shift() : null;
    let ens = comps.slice(0, 25);
    let zp = 0; let sd = 0;
    for (let it = 0; it < 4; it++) {
      const zs = ens.map((c) => c.zp).sort((a, b) => a - b);
      const med = zs[zs.length >> 1];
      const mad = zs.map((z) => Math.abs(z - med)).sort((a, b) => a - b)[zs.length >> 1] * 1.4826 || 0.02;
      const kept = ens.filter((c) => Math.abs(c.zp - med) < Math.max(3 * mad, 0.05));
      if (kept.length >= 3) ens = kept;
      const wts = ens.map((c) => 1 / (c.s.ev ** 2 + 1 / c.snr ** 2));
      const W = wts.reduce((a, b) => a + b, 0);
      zp = ens.reduce((a, c, i) => a + c.zp * wts[i], 0) / W;
      sd = Math.sqrt(ens.reduce((a, c) => a + (c.zp - zp) ** 2, 0) / Math.max(1, ens.length - 1));
    }
    const mag = zp - 2.5 * Math.log10(ta.flux);
    const tSnr = ta.flux / Math.sqrt(ta.flux + ta.npx * ta.sky * ta.sky);
    const err = Math.sqrt((1.0857 / tSnr) ** 2 + (sd ** 2) / ens.length);
    let kmag = null; let kcat = null; let kname = null;
    if (check) { kmag = zp - 2.5 * Math.log10(check.a.flux); kcat = check.s.v; kname = check.s.src + ' ' + check.s.ra.toFixed(4) + (check.s.dec >= 0 ? '+' : '') + check.s.dec.toFixed(4); }
    if (check && Math.abs(kmag - kcat) > 0.15) warn.push('Checagem errou ' + Math.abs(kmag - kcat).toFixed(2) + ' mag: medida duvidosa.');
    const placeLL = opts.place;
    let am = null;
    if (placeLL) am = airmass(altAz(star.ra, star.dec, placeLL.lat, placeLL.lon, dateOfJd(jd)).alt);
    return {
      ok: true, jd, mag, err: Math.max(err, 0.005), nComp: ens.length, kname, kmag, kcat, am, fwhm, sat: ta.sat, warn,
      sol: { H: sol.H }, matched: sol.n, scale: sol.scale, target: [tx, ty], exp,
    };
  }

  // ---------- análise ----------

  function nights(obs) {
    const out = []; let cur = null;
    obs.forEach((o) => { if (!cur || o.jd - cur[cur.length - 1].jd > 0.3) { cur = []; out.push(cur); } cur.push(o); });
    return out;
  }

  /** Instante do mínimo de cada noite (parábola nos pontos perto do mínimo previsto). */
  function minima(star, obs) {
    if (star.kind !== 'ecl' || !star.period || !star.epoch) return [];
    const P = star.period; const res = [];
    const half = Math.min(0.12 * P, 3 / 24);
    nights(obs).forEach((ns) => {
      const halves = star.type === 'EA' ? [0] : [0, 0.5];
      halves.forEach((h) => {
        for (let n = Math.ceil((ns[0].jd - star.epoch) / P - h - 0.2); star.epoch + (n + h) * P <= ns[ns.length - 1].jd + 0.2; n++) {
          const tp = star.epoch + (n + h) * P;
          const pts = ns.filter((o) => Math.abs(o.jd - tp) < half);
          if (pts.length < 8) continue;
          const before = pts.filter((o) => o.jd < tp).length; const after = pts.length - before;
          if (before < 3 || after < 3) continue;
          // mag = A t² + B t + C (t em dias, centrado na previsão)
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, y0 = 0, y1 = 0, y2 = 0;
          pts.forEach((o) => { const t = o.jd - tp; const y = o.m; s0++; s1 += t; s2 += t * t; s3 += t ** 3; s4 += t ** 4; y0 += y; y1 += y * t; y2 += y * t * t; });
          const M = [[s4, s3, s2], [s3, s2, s1], [s2, s1, s0]]; const V = [y2, y1, y0];
          const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
          const D = det(M); if (!D) continue;
          const col = (k) => M.map((row, i) => row.map((v, j) => (j === k ? V[i] : v)));
          const A = det(col(0)) / D; const B = det(col(1)) / D;
          if (!(A < 0)) continue; // mag maior no meio do eclipse
          const tm = -B / (2 * A);
          if (Math.abs(tm) > half) continue;
          res.push({ jd: tp + tm, oc: tm * 1440, secondary: !!h, n: pts.length });
        }
      });
    });
    return res;
  }

  /** Distância de uma Cefeida pela relação período-luminosidade (sem corrigir poeira). */
  function cepheidDistance(star, obs) {
    if (star.kind !== 'ceph' || !star.period || !star.epoch || obs.length < 6) return null;
    const bins = Array.from({ length: 10 }, () => []);
    obs.forEach((o) => bins[Math.floor(phaseAt(star, o.jd) * 10) % 10].push(o.m));
    const filled = bins.filter((b) => b.length);
    if (filled.length < 6) return { coverage: filled.length };
    const flux = filled.map((b) => b.reduce((a, m) => a + Math.pow(10, -0.4 * m), 0) / b.length);
    const mean = -2.5 * Math.log10(flux.reduce((a, b) => a + b, 0) / flux.length);
    const isW = /W Vir|CW/.test(star.type);
    const M = isW ? -1.64 * Math.log10(star.period) - 0.05 - 1.4 : -2.43 * (Math.log10(star.period) - 1) - 4.05;
    const pc = Math.pow(10, (mean - M + 5) / 5);
    return { coverage: filled.length, mean, M, pc, ly: pc * 3.2616 };
  }

  function amplitude(obs) {
    if (obs.length < 5) return null;
    const m = obs.map((o) => o.m).sort((a, b) => a - b);
    return { bright: m[Math.floor(m.length * 0.03)], faint: m[Math.ceil(m.length * 0.97) - 1] };
  }

  // ---------- AAVSO ----------

  function aavsoReport(obs, obscode) {
    const lines = [
      '#TYPE=EXTENDED', '#OBSCODE=' + (obscode || 'XXXX'), '#SOFTWARE=S30 Cosmic Companion (Seestar S30)', '#DELIM=,', '#DATE=JD', '#OBSTYPE=CCD',
      '#NAME,DATE,MAG,MERR,FILT,TRANS,MTYPE,CNAME,CMAG,KNAME,KMAG,AMASS,GROUP,CHART,NOTES',
    ];
    obs.forEach((o) => {
      const note = o.src === 'fits' ? 'Seestar S30 green channel ensemble ' + (o.nc || '?') + ' comps Tycho2/APASS9' : 'Seestar S30 app photometry ensemble Gaia';
      lines.push([
        o.s.toUpperCase(), o.jd.toFixed(5), o.m.toFixed(3), o.e != null ? o.e.toFixed(3) : 'na', o.b, 'NO', 'STD', 'ENSEMBLE', 'na',
        o.kn ? o.kn.replace(/,/g, ' ') : 'na', o.km != null ? o.km.toFixed(3) : 'na', o.am != null ? o.am.toFixed(3) : 'na', 'na', 'na', note,
      ].join(','));
    });
    return lines.join('\n') + '\n';
  }

  return {
    TARGETS, KIND_LABEL,
    allStars, getStar, addStar, obsOf, addObs, removeObs, markExported, merge, getData, getUpdatedAt, touch,
    jdOf, dateOfJd, altAz, airmass, events, phaseAt, angDist,
    parseCsv, identify, vsxLookup, fitsInfo, measureFits, fetchCatalog, detect, matchField, tangent,
    nights, minima, cepheidDistance, amplitude, aavsoReport,
  };
})();
