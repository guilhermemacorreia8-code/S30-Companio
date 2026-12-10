/**
 * PhotometryView - telas de fotometria:
 *  #/photometry          alvos da noite, minhas estrelas, importar CSV / medir FITS, guia
 *  #/photometry/<nome>   curva de luz, análise (O−C, distância), exportar AAVSO, card pro Instagram
 */
window.PhotometryView = (function () {
  const P = () => window.Photometry;
  const OBSCODE_KEY = 's30-aavso-obscode';
  const state = { mode: null, busy: null, log: [], pendingFiles: null, guess: null, exportAll: false, exportBands: 'TG' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  const fmt = (x, d) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(d).replace('.', ','));
  const hm = (date) => date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dm = (date) => date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const dmy = (date) => date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });

  function place() {
    const a = window.Locations && window.Locations.getActive();
    if (!a) return null;
    if (a.isGps) {
      const saved = a.nearId ? window.Locations.getAll().find((l) => l.id === a.nearId) : null;
      return saved ? Object.assign({}, saved, { lat: a.lat, lon: a.lon }) : Object.assign({}, a, { gps: true });
    }
    return a;
  }
  function typeLabel(s) {
    const t = s.type || '';
    const i = infoOf(s);
    return i ? i.t.replace(/ \(.*\)$/, '') : t;
  }
  // explicações pra quem está começando: o que é, o que aparece na curva, o que medir
  const INFO = {
    EW: {
      t: 'Eclipsante de contato (tipo W UMa)',
      what: 'Duas estrelas tão próximas que se encostam e dividem uma "casca" de gás, com formato de amendoim. Elas giram uma em volta da outra em poucas horas e, vistas de lado, uma passa na frente da outra o tempo todo.',
      curve: 'A curva sobe e desce sem parar, como uma onda, com dois mínimos por volta (um levemente mais fundo que o outro). Não existe "tempo parado" entre os eclipses.',
      why: 'Medindo o instante exato dos mínimos (O−C) ao longo dos anos dá pra ver se as estrelas estão trocando gás e o período está mudando.',
    },
    EA: {
      t: 'Binária eclipsante (tipo Algol)',
      what: 'Duas estrelas separadas orbitando uma à outra. A Terra fica quase no plano da órbita, então de tempos em tempos uma passa na frente da outra e bloqueia parte da luz — um eclipse, como o da Lua, só que entre estrelas.',
      curve: 'Brilho quase constante a maior parte do tempo e, de repente, uma queda em "V" ou "U" que dura poucas horas. Às vezes há um segundo mínimo, bem raso, no meio do período.',
      why: 'O horário do mínimo é previsto com precisão de minutos. Se o seu chegar adiantado ou atrasado (O−C), pode ser a órbita mudando ou uma terceira estrela puxando o par.',
    },
    EB: {
      t: 'Binária eclipsante (tipo Beta Lyrae)',
      what: 'Duas estrelas bem próximas que se deformam pela gravidade uma da outra, ficando ovais. Além dos eclipses, a área visível das estrelas muda enquanto elas giram.',
      curve: 'Variação contínua, sem trechos parados, com um mínimo fundo (eclipse principal) e outro mais raso no meio do período.',
      why: 'Mesma ciência das eclipsantes: o instante dos mínimos (O−C) mostra mudanças na órbita e troca de matéria entre as estrelas.',
    },
    puls: {
      t: 'Pulsante rápida (Delta Scuti de grande amplitude)',
      what: 'Uma estrela só, um pouco maior e mais quente que o Sol, que "respira": incha e encolhe em ritmo regular, ficando mais e menos brilhante.',
      curve: 'Subida rápida até o máximo e descida mais lenta, repetindo a cada uma ou duas horas. Algumas têm dois ritmos misturados, e a altura dos picos muda de ciclo para ciclo.',
      why: 'Em uma única noite você registra vários ciclos completos — ótimo pra aprender e pra um card bonito. O horário dos máximos ao longo dos anos mostra a estrela evoluindo.',
    },
    ceph: {
      t: 'Cefeida',
      what: 'Uma supergigante amarela, milhares de vezes mais luminosa que o Sol, que pulsa com período de dias. Há uma regra descoberta por Henrietta Leavitt: quanto mais lento o ciclo, mais luminosa a estrela.',
      curve: 'Subida rápida até o máximo e descida lenta, em "dente de serra", repetindo com regularidade de relógio. Uma medida por noite, em várias noites, monta o ciclo inteiro.',
      why: 'Sabendo o período você descobre a luminosidade real; comparando com o brilho que você mede, sai a distância. Foi assim que Hubble mediu a distância até outras galáxias.',
    },
    cw: {
      t: 'Cefeida tipo II (W Virginis)',
      what: 'Parecida com uma Cefeida, mas é uma estrela velha e de pouca massa, de populações antigas da galáxia. Também pulsa com período de dias.',
      curve: 'Ciclo regular de subida e descida, às vezes com um "ombro" na descida.',
      why: 'Tem a sua própria regra período-luminosidade (mais fraca que a das Cefeidas clássicas), então também dá pra estimar a distância.',
    },
    M: {
      t: 'Variável tipo Mira',
      what: 'Uma gigante vermelha no fim da vida, centenas de vezes maior que o Sol, que pulsa lentamente. A cada ciclo ela forma moléculas e poeira na atmosfera que escurecem a luz visível.',
      curve: 'Uma onda enorme e lenta: sobe e desce várias magnitudes (centenas de vezes em brilho) ao longo de quase um ano. Cada máximo tem uma altura diferente.',
      why: 'Uma medida por semana já monta a curva. As Miras são das estrelas mais acompanhadas pela AAVSO, e os dados ajudam a entender como estrelas como o Sol vão morrer.',
    },
    long: {
      t: 'Gigante variável de longo período',
      what: 'Uma estrela gigante ou supergigante, inchada e instável, que pulsa de forma só meio regular, às vezes com poeira à sua volta.',
      curve: 'Variações lentas, de semanas a meses, com ciclos que não se repetem exatamente iguais.',
      why: 'Como não dá pra prever, só observação constante mostra o que ela está fazendo. Uma medida por semana basta.',
    },
    SDOR: {
      t: 'Variável luminosa azul (Eta Carinae)',
      what: 'Uma das estrelas mais massivas conhecidas (umas 100 vezes o Sol), instável, em par com outra estrela gigante. Em 1843 teve uma erupção que a fez a 2ª estrela mais brilhante do céu.',
      curve: 'Mudanças lentas ao longo de anos, com pequenos eventos a cada 5,5 anos quando as duas estrelas passam perto uma da outra.',
      why: 'É candidata a explodir como supernova (num futuro astronômico). Acompanhar o brilho dela por anos é registrar a história de um monstro.',
    },
    nova: {
      t: 'Nova recorrente',
      what: 'Uma anã branca (o núcleo morto de uma estrela) roubando gás de uma gigante vermelha vizinha. Quando acumula gás suficiente, a superfície explode numa reação nuclear — sem destruir a estrela, por isso se repete.',
      curve: 'Fica parada e fraca por décadas e, de repente, sobe milhares de vezes em brilho em poucas horas; depois apaga em dias a semanas.',
      why: 'T CrB explodiu em 1866 e 1946 e está "atrasada". Ter as suas medidas de antes e flagrar o começo da explosão é o tipo de dado que os profissionais querem.',
    },
    RCB: {
      t: 'Variável R Coronae Borealis',
      what: 'Uma supergigante rica em carbono e quase sem hidrogênio. De vez em quando ela solta uma nuvem de fuligem que tampa a estrela por meses.',
      curve: 'Brilho constante por meses ou anos e, sem aviso, uma queda enorme (de 6 pra 14 de magnitude). A volta é lenta.',
      why: 'Ninguém sabe prever as quedas: flagrar o começo de uma ajuda a entender como a poeira se forma.',
    },
  };
  INFO.sn = {
    t: 'Supernova',
    what: 'A explosão de uma estrela inteira, numa outra galáxia. Por algumas semanas ela brilha tanto quanto bilhões de sóis juntos — por isso dá pra ver uma estrela só, a milhões de anos-luz, com o S30.',
    curve: 'Sobe em poucos dias até o pico e depois apaga devagar, ao longo de semanas a meses. As do tipo Ia apagam de um jeito muito padronizado.',
    why: 'As do tipo Ia são "velas padrão": comparando o brilho do pico com o que você mede, sai a distância da galáxia. Foi com elas que se descobriu que o Universo acelera.',
  };
  INFO.egn = {
    t: 'Nova em outra galáxia',
    what: 'Uma anã branca que rouba gás de uma estrela vizinha e explode na superfície — numa galáxia vizinha, como as Nuvens de Magalhães.',
    curve: 'Sobe em horas e apaga em dias a semanas.',
    why: 'São raras de pegar ao alcance do S30. Cada medida registra a explosão apagando.',
  };
  function infoOf(s) {
    const t = String(s.type || '');
    if (/^Supernova/.test(t)) return INFO.sn;
    if (/extragal/i.test(t)) return INFO.egn;
    if (s.kind === 'ecl') return INFO[/EW/.test(t) ? 'EW' : /EB/.test(t) ? 'EB' : 'EA'];
    if (s.kind === 'ceph') return /W Vir|CW/.test(t) ? INFO.cw : INFO.ceph;
    if (s.kind === 'puls') return INFO.puls;
    if (s.kind === 'long') return /Mira|^M/.test(t) ? INFO.M : /S Dor|SDOR/.test(t) ? INFO.SDOR : INFO.long;
    if (/R CrB|RCB/.test(t)) return INFO.RCB;
    if (/nova|NR/i.test(t)) return INFO.nova;
    return null;
  }
  function infoHtml(s, open) {
    const i = infoOf(s);
    if (!i) return '';
    return `<details class="ph-info"${open ? ' open' : ''}><summary>ℹ O que é uma ${esc(i.t)}?</summary>
      <p><b>O que é:</b> ${esc(i.what)}</p><p><b>Na curva de luz:</b> ${esc(i.curve)}</p><p><b>Por que medir:</b> ${esc(i.why)}</p></details>`;
  }

  function periodTxt(p) {
    if (!p) return '';
    if (p < 1) { const h = p * 24; return Math.floor(h) + 'h' + String(Math.round((h % 1) * 60)).padStart(2, '0'); }
    return fmt(p, p < 10 ? 2 : 0) + ' dias';
  }

  // ---------- noite ----------

  const DIRS = ['Norte', 'Norte-nordeste', 'Nordeste', 'Leste-nordeste', 'Leste', 'Leste-sudeste', 'Sudeste', 'Sul-sudeste', 'Sul', 'Sul-sudoeste', 'Sudoeste', 'Oeste-sudoeste', 'Oeste', 'Oeste-noroeste', 'Noroeste', 'Norte-noroeste'];
  const dirName = (az) => DIRS[Math.round(az / 22.5) % 16];
  const STEP = 10 * 60e3;
  function raTxt(ra) { const h = ra / 15; const m = (h % 1) * 60; return `${Math.floor(h)}h ${String(Math.floor(m)).padStart(2, '0')}m ${String(Math.round((m % 1) * 60)).padStart(2, '0')}s`; }
  function decTxt(d) { const a = Math.abs(d); const m = (a % 1) * 60; return `${d < 0 ? '−' : '+'}${Math.floor(a)}° ${String(Math.floor(m)).padStart(2, '0')}′ ${String(Math.round((m % 1) * 60)).padStart(2, '0')}″`; }
  function expSec(s) { const m = s.max != null ? s.max : 8; return m < 5 ? 2 : m < 7 ? 5 : 10; }

  /** De onde dá pra ver: céu livre + os pontos (janela, sacada) do local. */
  function options(pl, minAlt) {
    const views = !pl || pl.gps ? [] : (pl.views || []);
    return views.map((v) => ({ id: v.id, name: v.name, icon: /sacada/i.test(v.name) ? '🏙' : '🏠', test: (alt, az) => alt >= minAlt && window.Planner.viewContains(v, alt, az) }))
      .concat([{ id: null, name: 'Céu livre', icon: '🌌', test: (alt) => alt >= minAlt }]);
  }

  /** Monta o roteiro de um alvo: janela de tempo, ponto de observação, direção. */
  function planFor(s, pl, night, opts) {
    const t0 = night.darkStart.getTime(); const t1 = night.darkEnd.getTime();
    const pos = (t) => P().altAz(s.ra, s.dec, pl.lat, pl.lon, new Date(t));
    const runs = (o, a, b) => { // trechos visíveis de um ponto entre a e b
      const out = []; let cur = null;
      for (let t = a; t <= b; t += STEP) {
        const p = pos(t);
        if (o.test(p.alt, p.az)) { if (!cur) { cur = [t, t]; out.push(cur); } cur[1] = t; } else cur = null;
      }
      return out;
    };
    const covered = (o, a, b) => { let n = 0; let k = 0; for (let t = a; t <= b; t += STEP) { k++; const p = pos(t); if (o.test(p.alt, p.az)) n++; } return k ? n / k : 0; };
    const best = (o) => runs(o, t0, t1).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0] || null;
    // ponto preferido: o de casa que deixa ver por mais tempo; céu livre só se nenhum de casa servir
    const ranked = opts.map((o) => ({ o, r: best(o) })).filter((x) => x.r);
    if (!ranked.length) return null;
    const home = ranked.filter((x) => x.o.id);
    const main = (home.length ? home : ranked).sort((x, y) => (y.r[1] - y.r[0]) - (x.r[1] - x.r[0]))[0];

    let start; let end; let event = null; let what;
    const ev = P().events(s, night.darkStart, night.darkEnd).map((e) => Object.assign(e, { at: P().dateOfJd(e.jd) }));
    if (s.kind === 'ecl') {
      // eclipse dentro do escuro, visível de algum ponto
      event = ev.find((e) => ranked.some((x) => covered(x.o, e.at.getTime(), e.at.getTime()) > 0)) || null;
      if (!event) return { s, none: true, next: nextEclipse(s, pl, opts) };
      const half = Math.min(s.period * 0.12 * 864e5, 75 * 60e3);
      start = Math.max(t0, event.at.getTime() - half); end = Math.min(t1, event.at.getTime() + half);
      what = 'Grave a sessão inteira: a curva tem que mostrar o brilho caindo, o fundo do eclipse e a volta.';
    } else if (s.kind === 'puls') {
      const r = main.r; const len = Math.min(r[1] - r[0], Math.max(2 * 3600e3, 2 * s.period * 864e5 + 15 * 60e3));
      let tc = r[0]; let hi = -99;
      for (let t = r[0]; t <= r[1]; t += STEP) { const a = pos(t).alt; if (a > hi) { hi = a; tc = t; } }
      start = Math.max(r[0], Math.min(tc - len / 2, r[1] - len)); end = start + len;
      const nc = Math.floor(len / (s.period * 864e5) + 0.05);
      what = nc >= 1 ? `Grave sem parar: nesse tempo cabe${nc > 1 ? 'm' : ''} ${nc} ciclo${nc > 1 ? 's' : ''} completo${nc > 1 ? 's' : ''} (um a cada ${periodTxt(s.period)}).` : `Grave sem parar: dá pra pegar parte do ciclo de ${periodTxt(s.period)}.`;
    } else {
      const r = main.r; let tc = r[0]; let hi = -99;
      for (let t = r[0]; t <= r[1]; t += STEP) { const a = pos(t).alt; if (a > hi) { hi = a; tc = t; } }
      start = Math.max(r[0], Math.min(tc - 10 * 60e3, r[1] - 20 * 60e3)); end = Math.min(r[1], start + 20 * 60e3);
      what = s.kind === 'ceph' ? 'Uns 20 minutos bastam (uma medida por noite). Repita em várias noites pra montar o ciclo.' : s.kind === 'long' ? 'Uns 20 minutos bastam. Uma medida por semana já desenha a curva.' : 'Uns 10–20 minutos: é só pra registrar o brilho de hoje e flagrar alguma mudança.';
    }
    const from = opts.map((o) => {
      const c = covered(o, start, end);
      const rr = runs(o, start, end);
      return { o, c, txt: c >= 0.95 ? 'dá a sessão toda' : c > 0 ? `só ${rr.map((x) => hm(new Date(x[0])) + '–' + hm(new Date(x[1]))).join(', ')}` : (pos((start + end) / 2).alt < 30 ? 'baixa demais' : 'fora do que se vê daí') };
    });
    const pick = from.filter((x) => x.o.id && x.c >= 0.95)[0] || from.filter((x) => x.c >= 0.95)[0] || from.slice().sort((a, b2) => b2.c - a.c)[0];
    return { s, start: new Date(start), end: new Date(end), event, what, from, pick, p0: pos(start), p1: pos(end), pm: pos((start + end) / 2), exp: expSec(s), hours: (main.r[1] - main.r[0]) / 36e5 };
  }

  function nextEclipse(s, pl, opts) {
    for (let dd = 1; dd <= 20; dd++) {
      const nn = window.Planner.computeNight(new Date(Date.now() + dd * 864e5), pl.lat, pl.lon);
      if (nn.error) continue;
      for (const e of P().events(s, nn.darkStart, nn.darkEnd)) {
        const at = P().dateOfJd(e.jd); const p = P().altAz(s.ra, s.dec, pl.lat, pl.lon, at);
        const o = opts.find((x) => x.test(p.alt, p.az));
        if (o) return { at, o };
      }
    }
    return null;
  }

  function tonight() {
    const pl = place();
    if (!pl || !window.Planner || !window.Planner.isReady()) return { pl, list: [], note: pl ? 'A biblioteca de astronomia ainda não carregou.' : 'Escolha um local no Plano da noite pra ver os horários.' };
    const night = window.Planner.computeNight(new Date(), pl.lat, pl.lon);
    if (night.error) return { pl, list: [], note: night.error };
    const minAlt = Math.max(Number(localStorage.getItem('s30-plan-minalt')) || 30, 20);
    const opts = options(pl, minAlt);
    const list = P().allStars().map((s) => planFor(s, pl, night, opts)).filter(Boolean);
    const rank = (x) => (x.none ? -100 : 0) + (x.event ? 100 : 0) + (x.s.kind === 'puls' ? 60 : 0) + (x.pick && x.pick.o.id ? 20 : 0) + (x.hours || 0);
    list.sort((a, b) => rank(b) - rank(a));
    return { pl, list, night, minAlt, opts };
  }

  function planHtml(x) {
    const s = x.s;
    if (x.none) {
      return `<div class="ph-plan ph-plan--none">Hoje não tem eclipse no escuro.${x.next ? ` Próximo dá pra ver <b>${x.next.at.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' })} às ${hm(x.next.at)}</b> ${x.next.o.id ? 'da ' + esc(x.next.o.name) : 'com céu livre'}.` : ''}</div>`;
    }
    const dur = Math.round((x.end - x.start) / 60e3);
    const durTxt = dur >= 60 ? Math.floor(dur / 60) + 'h' + (dur % 60 ? String(dur % 60).padStart(2, '0') : '') : dur + ' min';
    const rise = x.p1.alt - x.p0.alt;
    const dirTxt = dirName(x.pm.az) === dirName(x.p0.az) && dirName(x.pm.az) === dirName(x.p1.az)
      ? `<b>${dirName(x.pm.az)}</b>, ${Math.round(x.p0.alt)}° de altura${Math.abs(rise) >= 5 ? (rise > 0 ? ' → sobe até ' : ' → desce até ') + Math.round(x.p1.alt) + '°' : ''}`
      : `começa a <b>${dirName(x.p0.az)}</b> (${Math.round(x.p0.alt)}°) e vai pra <b>${dirName(x.p1.az)}</b> (${Math.round(x.p1.alt)}°)`;
    const homeAny = x.from.some((f) => f.o.id && f.c > 0); const hasHome = x.from.some((f) => f.o.id);
    const fromHtml = hasHome && !homeAny ? `<span class="ph-from is-ok is-pick">✓ 🌌 Céu livre</span><span class="ph-plan__sub">De casa não dá: fica a ${dirName(x.pm.az)}, ${Math.round(x.pm.alt)}° de altura, fora da janela e da sacada.</span>` : x.from.filter((f) => f.o.id || !x.from.some((g) => g.o.id && g.c >= 0.95)).map((f) => `<span class="ph-from ${f.c >= 0.95 ? 'is-ok' : f.c > 0 ? 'is-part' : 'is-no'} ${f === x.pick ? 'is-pick' : ''}">${f.c >= 0.95 ? '✓' : f.c > 0 ? '◐' : '✗'} ${f.o.icon} ${esc(f.o.name)} <i>${esc(f.txt)}</i></span>`).join('');
    return `
      <div class="ph-plan">
        <div class="ph-plan__row"><span class="ph-plan__k">🕘 Quando</span><span><b>${hm(x.start)} → ${hm(x.end)}</b> (${durTxt})${x.event ? ` · ${esc(x.event.what)} às <b>${hm(x.event.at)}</b>` : ''}<br><span class="ph-plan__sub">${esc(x.what)}</span></span></div>
        <div class="ph-plan__row"><span class="ph-plan__k">📍 De onde</span><span class="ph-from-list">${fromHtml}</span></div>
        <div class="ph-plan__row"><span class="ph-plan__k">🧭 Apontar</span><span>${dirTxt}</span></div>
        <div class="ph-plan__row"><span class="ph-plan__k">📱 No Seestar</span><span>
          <ol class="ph-steps">
            <li>Busque <b>${esc(s.name)}</b>. Se não achar, entre as coordenadas: AR <b>${raTxt(s.ra)}</b> · Dec <b>${decTxt(s.dec)}</b>.</li>
            <li>Modo <b>Photometry</b>, exposição <b>${x.exp} s</b>${x.exp === 2 ? ' (estrela brilhante: não deixe saturar)' : ''}, <b>filtro LP desligado</b>, salvar quadros FITS ligado.</li>
            <li>Toque na estrela no centro da tela → <b>Start Logging</b>${dur > 30 ? ' e deixe gravando até ' + hm(x.end) : ''}. No fim, exporte o CSV e importe aqui.</li>
          </ol></span></div>
        ${window.GCal ? `<div class="ph-plan__row"><span class="ph-plan__k"></span><span>${window.GCal.button({
          title: `📈 Fotometria: ${s.name}${x.event ? ' (' + x.event.what + ' ' + hm(x.event.at) + ')' : ''}`,
          start: new Date(x.start.getTime() - 15 * 60e3), end: x.end,
          location: x.pick && x.pick.o && x.pick.o.id ? x.pick.o.name : '',
          details: [`Gravar das ${hm(x.start)} às ${hm(x.end)}${x.event ? ' · ' + x.event.what + ' às ' + hm(x.event.at) : ''}.`, x.pick && x.pick.o ? 'De: ' + x.pick.o.name : '', 'Apontar: ' + dirName(x.pm.az) + ', ' + Math.round(x.pm.alt) + '° de altura.', `No Seestar: busque ${s.name} (AR ${raTxt(s.ra)} · Dec ${decTxt(s.dec)}), modo Photometry, exposição ${x.exp} s, filtro LP desligado, FITS ligado, Start Logging.`, 'Depois exporte o CSV e importe no S30 Companion.'].filter(Boolean).join('\n'),
        }, 'Lembrete na agenda')}</span></div>` : ''}
      </div>`;
  }

  // ---------- telas ----------

  function shell(inner, back) {
    return `
      <div class="detail-view ph-view">
        <button class="detail-back" id="btn-back">${back ? '← Fotometria' : '← Voltar ao catálogo'}</button>
        ${inner}
      </div>`;
  }

  function myStars() {
    const obs = P().getData().obs;
    const by = new Map();
    obs.forEach((o) => { const a = by.get(o.s) || []; a.push(o); by.set(o.s, a); });
    return [...by.entries()].map(([name, list]) => ({ name, n: list.length, last: list.reduce((a, b) => (b.jd > a.jd ? b : a)) })).sort((a, b) => b.last.jd - a.last.jd);
  }

  function busyHtml() {
    if (!state.busy && !state.log.length && !state.pendingFiles) return '';
    const stars = P().allStars().slice().sort((a, b) => a.name.localeCompare(b.name));
    return `
      <div class="panel ph-work">
        ${state.pendingFiles ? `
          <div class="panel__title">Medir ${state.pendingFiles.length} arquivo(s) FITS</div>
          <div class="ph-row">
            <label>Estrela: <select data-ph="star-pick">
              <option value="">— escolha —</option>
              ${stars.map((s) => `<option value="${esc(s.name)}" ${state.guess === s.name ? 'selected' : ''}>${esc(s.name)} · ${esc(typeLabel(s))}</option>`).join('')}
            </select></label>
            <button class="btn-primary" data-ph="measure-go">Medir</button>
            <button class="btn-secondary" data-ph="measure-cancel">Cancelar</button>
          </div>
          ${state.guess ? `<p class="panel__note">Reconheci pelo cabeçalho do arquivo: ${esc(state.guess)}.</p>` : '<p class="panel__note">Não reconheci a estrela pelo cabeçalho. Escolha na lista (ou adicione pelo nome).</p>'}` : ''}
        ${state.busy ? `<div class="ph-busy">⏳ ${esc(state.busy)}</div>` : ''}
        ${state.log.length ? `<div class="ph-log">${state.log.slice(-60).map((l) => `<div class="${l.ok ? '' : 'ph-bad'}">${l.html}</div>`).join('')}</div>
          ${state.busy ? '' : '<button class="btn-secondary pv-inline" data-ph="log-clear">Fechar</button>'}` : ''}
      </div>`;
  }

  function cardHtml(x) {
    return `
      <div class="ph-target ${x.none ? 'is-none' : ''}" data-ph-open="${esc(x.s.name)}">
        <div class="ph-target__main">
          <div class="ph-target__name">${esc(x.s.name)} <span class="pv-muted">${esc(typeLabel(x.s))} · mag ${fmt(x.s.max, 1)}–${fmt(x.s.min, 1)}</span></div>
          ${planHtml(x)}
          ${x.none ? '' : (x.s.why ? `<div class="ph-target__why">${esc(x.s.why)}</div>` : '')}
          ${x.none ? '' : infoHtml(x.s)}
        </div>
      </div>`;
  }
  function byKindHtml(items) {
    const g = {};
    items.forEach((x) => { (g[x.s.kind] = g[x.s.kind] || []).push(x); });
    return Object.keys(P().KIND_LABEL).filter((k) => g[k]).map((k) => `<div class="ph-group">${P().KIND_LABEL[k]}</div>${g[k].map(cardHtml).join('')}`).join('');
  }
  function listSections(tn) {
    if (!tn.list.length) return '';
    const live = tn.list.filter((x) => !x.none); const none = tn.list.filter((x) => x.none);
    const hasHome = (tn.opts || []).some((o) => o.id);
    const home = hasHome ? live.filter((x) => x.pick && x.pick.o.id && x.pick.c > 0) : [];
    const away = live.filter((x) => !home.includes(x));
    const noneHtml = none.length ? `<details class="ph-more"><summary>Eclipsantes sem eclipse hoje (${none.length})</summary>${none.map(cardHtml).join('')}</details>` : '';
    if (!hasHome) return byKindHtml(live) + noneHtml;
    return `
      <div class="ph-section">🏠 Dá pra fazer de casa hoje</div>
      ${home.length ? byKindHtml(home) : '<p class="panel__note">Hoje nenhum alvo da lista passa pela janela ou pela sacada no escuro (elas olham pro Norte, de 330° a 52°). Veja abaixo o que dá com céu livre.</p>'}
      ${away.length ? `<details class="ph-more" ${home.length ? '' : 'open'}><summary>🌌 Só com céu livre — fora de casa (${away.length})</summary>${byKindHtml(away)}</details>` : ''}
      ${noneHtml}`;
  }

  function render(root, ctx) {
    state.root = root; state.ctx = ctx;
    const m = (location.hash || '').match(/^#\/photometry\/(.+)$/);
    if (m) return renderStar(root, decodeURIComponent(m[1]));
    const tn = tonight();
    const mine = myStars();
    root.innerHTML = shell(`
      <h1 class="detail-title__name" style="margin-bottom:6px;">📈 Fotometria</h1>
      <p class="ph-lead">Medir o brilho de estrelas variáveis ao longo do tempo: curvas de luz pro seu acervo e pro Instagram, e dados de verdade pra AAVSO.</p>
      <div class="ph-actions">
        <label class="btn-primary ph-file">📄 Importar CSV do Seestar<input type="file" accept=".csv,.txt,text/csv" data-ph="csv" hidden></label>
        <label class="btn-primary ph-file">🔬 Medir arquivos FITS<input type="file" accept=".fit,.fits,.fts" multiple data-ph="fits" hidden></label>
        <button class="btn-secondary" data-ph="add">+ Estrela pelo nome</button>
      </div>
      ${busyHtml()}
      ${mine.length ? `
        <div class="panel">
          <div class="panel__title">Minhas estrelas</div>
          <div class="ph-mine">
            ${mine.map((x) => { const s = P().getStar(x.name); return `
              <button class="ph-card" data-ph-open="${esc(x.name)}">
                <span class="ph-card__name">${esc(x.name)}</span>
                <span class="ph-card__sub">${esc(s ? typeLabel(s) : '')}</span>
                <span class="ph-card__val">${fmt(x.last.m, 2)} mag</span>
                <span class="ph-card__sub">${x.n} medidas · ${dm(P().dateOfJd(x.last.jd))}</span>
              </button>`; }).join('')}
          </div>
        </div>` : ''}
      <div class="panel">
        <div class="panel__title">Alvos desta noite <span class="pv-muted">· acima de ${tn.minAlt || 30}°${tn.night ? ' · escuro ' + hm(tn.night.darkStart) + '–' + hm(tn.night.darkEnd) : ''}</span></div>
        ${tn.note ? `<p class="panel__note">${esc(tn.note)}</p>` : ''}
        ${!tn.note && !tn.list.length ? '<p class="panel__note">Nenhum alvo da lista fica visível hoje, nem da janela, nem da sacada, nem com céu livre.</p>' : ''}
        ${listSections(tn)}
      </div>
      <div class="panel ph-guide">
        <div class="panel__title">Como medir com o S30</div>
        <ol>
          <li><b>Desligue o filtro LP</b> (dual-band): ele corta a luz contínua das estrelas e estraga a medida.</li>
          <li><b>Não deixe a estrela saturar:</b> brilhantes (mag &lt; 5) com 2 s, médias com 5 s, fracas com 10 s.</li>
          <li><b>Nada de vidro:</b> janela aberta ou sacada. Reflexo e sujeira no vidro mudam o brilho.</li>
          <li>No app Seestar, modo <b>Photometry</b>: toque na estrela e em <i>Start Logging</i>. No fim, exporte o <b>CSV</b> e importe aqui — vira curva de luz e card pro Insta.</li>
          <li>Pra AAVSO, ligue <b>salvar cada quadro (FITS)</b> e meça os arquivos aqui: o app usa só o canal verde (banda TG) e estrelas de comparação de catálogo, como a AAVSO pede.</li>
          <li>Eclipsantes: comece ~1 h antes do mínimo e vá até ~1 h depois. Cefeidas e Miras: uma medida por noite (ou por semana) basta.</li>
        </ol>
      </div>`);
    wire(root);
  }

  // ---------- estrela ----------

  function chartSvg(star, obs, mode, W, H, theme) {
    theme = theme || {};
    const fs = theme.fs || 11;
    const padL = Math.round(14 + fs * 4.2); const padR = Math.round(fs * 2.4); const padT = 14; const padB = Math.round(fs * 3.1);
    let pts = obs.map((o) => ({ o, x: o.jd }));
    let xLabel;
    if (mode === 'phase' && star.period && star.epoch) {
      pts = pts.map((p) => ({ o: p.o, x: P().phaseAt(star, p.o.jd) }));
      pts = pts.concat(pts.filter((p) => p.x < 0.25).map((p) => ({ o: p.o, x: p.x + 1 })));
      xLabel = (x) => fmt(x, 1);
    } else if (mode === 'night') {
      const ns = P().nights(obs); const last = ns[ns.length - 1] || [];
      const ids = new Set(last.map((o) => o.id));
      pts = pts.filter((p) => ids.has(p.o.id));
      xLabel = (x) => hm(P().dateOfJd(x));
    } else xLabel = (x) => dm(P().dateOfJd(x));
    if (!pts.length) return '';
    let x0 = Math.min(...pts.map((p) => p.x)); let x1 = Math.max(...pts.map((p) => p.x));
    if (mode === 'phase') { x0 = 0; x1 = 1.25; }
    if (x1 - x0 < 1e-6) { x0 -= 0.02; x1 += 0.02; }
    const ms = pts.map((p) => p.o.m);
    let y0 = Math.min(...ms); let y1 = Math.max(...ms);
    const padY = Math.max(0.03, (y1 - y0) * 0.12); y0 -= padY; y1 += padY;
    const X = (x) => padL + (x - x0) / (x1 - x0) * (W - padL - padR);
    const Y = (m) => padT + (m - y0) / (y1 - y0) * (H - padT - padB); // magnitude maior = mais fraca = embaixo
    const grid = theme.grid || 'rgba(139,147,167,.18)'; const ink = theme.ink || '#8b93a7';
    let g = '';
    const ny = 5;
    for (let i = 0; i <= ny; i++) { const m = y0 + (y1 - y0) * i / ny; g += `<line x1="${padL}" x2="${W - padR}" y1="${Y(m)}" y2="${Y(m)}" stroke="${grid}"/><text x="${padL - 6}" y="${Y(m) + 4}" fill="${ink}" font-size="${fs}" text-anchor="end">${fmt(m, 2)}</text>`; }
    const nx = 5;
    for (let i = 0; i <= nx; i++) { const x = x0 + (x1 - x0) * i / nx; g += `<text x="${X(x)}" y="${H - padB + fs * 1.5}" fill="${ink}" font-size="${fs}" text-anchor="middle">${xLabel(x)}</text>`; }
    if (mode === 'phase') g += `<text x="${W - padR}" y="${H - 4}" fill="${ink}" font-size="${fs}" text-anchor="end">fase do ciclo</text>`;
    const col = (o) => (o.src === 'fits' ? (theme.fits || '#6ee7a0') : (theme.csv || '#5ec8d8'));
    const r = theme.r || (pts.length > 400 ? 1.8 : 3);
    const dots = pts.map((p) => {
      const e = p.o.e && p.o.e > 0.004 && pts.length < 400 ? `<line x1="${X(p.x)}" x2="${X(p.x)}" y1="${Y(p.o.m - p.o.e)}" y2="${Y(p.o.m + p.o.e)}" stroke="${col(p.o)}" stroke-opacity=".45"/>` : '';
      return e + `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.o.m).toFixed(1)}" r="${r}" fill="${col(p.o)}"${theme.glow ? ' filter="url(#glow)"' : ''}/>`;
    }).join('');
    let mins = '';
    if (mode === 'night') P().minima(star, obs).forEach((mn) => { if (mn.jd >= x0 && mn.jd <= x1) mins += `<line x1="${X(mn.jd)}" x2="${X(mn.jd)}" y1="${padT}" y2="${H - padB}" stroke="${theme.accent || '#e8935a'}" stroke-dasharray="4 4"/><text x="${X(mn.jd) + 4}" y="${padT + 12}" fill="${theme.accent || '#e8935a'}" font-size="${fs}">mínimo ${hm(P().dateOfJd(mn.jd))}</text>`; });
    return `<svg viewBox="0 0 ${W} ${H}" class="ph-chart" xmlns="http://www.w3.org/2000/svg" font-family="Space Grotesk, sans-serif">
      ${theme.glow ? '<defs><filter id="glow" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>' : ''}
      ${g}${mins}${dots}
      <text x="${fs}" y="${padT + (H - padT - padB) / 2}" fill="${ink}" font-size="${fs}" transform="rotate(-90 ${fs} ${padT + (H - padT - padB) / 2})" text-anchor="middle">magnitude (mais brilhante ↑)</text>
    </svg>`;
  }

  function defaultMode(star, obs) {
    const ns = P().nights(obs);
    if (star.period && star.epoch && (star.kind === 'ceph' || (star.kind !== 'long' && ns.length > 1))) return 'phase';
    if (ns.length && ns[ns.length - 1].length >= 10 && star.kind !== 'long') return 'night';
    return 'all';
  }

  function facts(star, obs) {
    const out = [];
    const amp = P().amplitude(obs);
    if (amp) out.push({ k: 'Variação medida', v: `${fmt(amp.bright, 2)} a ${fmt(amp.faint, 2)} mag (${fmt(amp.faint - amp.bright, 2)})` });
    const mins = P().minima(star, obs);
    mins.slice(-4).forEach((mn) => out.push({ k: (mn.secondary ? 'Mínimo secundário' : 'Mínimo') + ' ' + dm(P().dateOfJd(mn.jd)), v: `${hm(P().dateOfJd(mn.jd))} · O−C ${mn.oc >= 0 ? '+' : '−'}${fmt(Math.abs(mn.oc), 1)} min (${mn.oc >= 0 ? 'atrasado' : 'adiantado'} em relação à previsão)` }));
    const cd = P().cepheidDistance(star, obs);
    if (cd && cd.pc) out.push({ k: 'Distância (período-luminosidade)', v: `~${Math.round(cd.ly / 10) * 10} anos-luz · brilho médio ${fmt(cd.mean, 2)}, absoluto ${fmt(cd.M, 2)} (sem descontar a poeira: o valor real costuma ser menor)` });
    else if (cd) out.push({ k: 'Distância', v: `faltam fases do ciclo: ${cd.coverage}/10 cobertas. Meça em mais noites.` });
    return out;
  }

  function renderStar(root, name) {
    const star = P().getStar(name);
    const obs = P().obsOf(name);
    if (!star && !obs.length) { location.hash = '#/photometry'; return; }
    const s = star || { name, kind: 'event', type: '' };
    if (!state.mode || state.modeFor !== name) { state.mode = defaultMode(s, obs); state.modeFor = name; }
    const modes = [['night', 'Última noite'], ['all', 'Todas as noites']].concat(s.period && s.epoch ? [['phase', 'Dobrada pelo período']] : []);
    const ns = P().nights(obs).reverse();
    const notExp = obs.filter((o) => !o.x);
    const obscode = localStorage.getItem(OBSCODE_KEY) || '';
    root.innerHTML = shell(`
      <h1 class="detail-title__name" style="margin-bottom:4px;">${esc(s.name)}</h1>
      <div class="ph-sub">${esc(typeLabel(s))}${s.period ? ' · período ' + periodTxt(s.period) : ''}${s.max != null ? ' · mag ' + fmt(s.max, 2) + '–' + fmt(s.min, 2) : ''}${s.auid ? ' · AUID ' + esc(s.auid) : ''}</div>
      ${s.why ? `<p class="ph-lead">${esc(s.why)}</p>` : ''}
      ${infoHtml(s, !obs.length)}
      <div class="ph-actions">
        <label class="btn-primary ph-file">🔬 Medir FITS<input type="file" accept=".fit,.fits,.fts" multiple data-ph="fits-here" hidden></label>
        <label class="btn-secondary ph-file">📄 Importar CSV<input type="file" accept=".csv,.txt,text/csv" data-ph="csv" hidden></label>
        ${obs.length ? '<button class="btn-secondary" data-ph="insta">📸 Card pro Instagram</button>' : ''}
      </div>
      ${busyHtml()}
      ${obs.length ? `
        <div class="panel">
          <div class="pv-filters">${modes.map(([k, l]) => `<button class="chip ${state.mode === k ? 'is-active' : ''}" data-ph-mode="${k}">${l}</button>`).join('')}
            <span class="ph-legend"><i style="background:#6ee7a0"></i>FITS (verde, TG) <i style="background:#5ec8d8"></i>CSV do Seestar</span></div>
          ${chartSvg(s, obs, state.mode, 760, 320)}
          <div class="ph-facts">${facts(s, obs).map((f) => `<div><span>${esc(f.k)}</span><b>${esc(f.v)}</b></div>`).join('')}</div>
        </div>
        <div class="panel">
          <div class="panel__title">Enviar pra AAVSO</div>
          <p class="panel__note">Gera o arquivo no formato da AAVSO (Extended). Envie em aavso.org → WebObs → Upload file. Para valer como ciência, prefira as medidas de <b>FITS</b> (banda TG, com estrela de checagem); as do CSV do Seestar saem como banda CV.</p>
          <div class="ph-row">
            <label>Seu código de observador AAVSO: <input data-ph="obscode" value="${esc(obscode)}" placeholder="ex.: XYZA" maxlength="6" size="7"></label>
            <label><select data-ph="exp-bands"><option value="TG" ${state.exportBands === 'TG' ? 'selected' : ''}>Só FITS (TG)</option><option value="all" ${state.exportBands === 'all' ? 'selected' : ''}>FITS + CSV</option></select></label>
            <label><input type="checkbox" data-ph="exp-all" ${state.exportAll ? 'checked' : ''}> incluir as já exportadas</label>
            <button class="btn-primary" data-ph="export">⬇ Gerar arquivo</button>
          </div>
          <p class="panel__note">${notExp.length} medida(s) ainda não exportada(s).</p>
        </div>
        <div class="panel">
          <div class="panel__title">Noites medidas</div>
          ${ns.map((n) => { const a = n.map((o) => o.m); const srcs = [...new Set(n.map((o) => (o.src === 'fits' ? 'FITS' : 'CSV')))].join('+'); return `
            <div class="ph-night">
              <span>${dmy(P().dateOfJd(n[0].jd))} · ${hm(P().dateOfJd(n[0].jd))}–${hm(P().dateOfJd(n[n.length - 1].jd))}</span>
              <span>${n.length} medidas (${srcs}) · ${fmt(Math.min(...a), 2)}–${fmt(Math.max(...a), 2)} mag${n.some((o) => o.x) ? ' · ✓ AAVSO' : ''}</span>
              <button class="btn-secondary pv-inline" data-ph-delnight="${esc(n.map((o) => o.id).join(','))}">Apagar</button>
            </div>`; }).join('')}
        </div>` : `<div class="panel"><p class="panel__note">Ainda sem medidas desta estrela. Use "Medir FITS" ou importe o CSV do modo Fotometria do Seestar.</p></div>`}`, true);
    wire(root, s);
  }

  // ---------- ações ----------

  function rerender() { render(state.root, state.ctx); }
  function sync() { if (state.ctx && state.ctx.onSaved) state.ctx.onSaved(); }

  async function importCsv(file) {
    state.log = []; state.busy = 'Lendo ' + file.name + '…'; rerender();
    try {
      const groups = P().parseCsv(await file.text());
      const pl = place();
      let lastName = null;
      for (const g of groups) {
        let star = await P().identify(g.name, g.ra, g.dec);
        if (!star) {
          const typed = prompt(`Qual estrela é esta${g.name ? ' ("' + g.name + '")' : ''}? Digite o nome (ex.: S Ant, RS Sgr):`);
          if (!typed) continue;
          star = await P().vsxLookup(typed.trim()).catch(() => null);
          if (!star) { state.log.push({ ok: false, html: 'Não achei "' + esc(typed) + '" no catálogo de variáveis.' }); continue; }
        }
        if (!P().getStar(star.name)) P().addStar(star);
        const rows = g.rows.map((r) => {
          let am = null;
          if (pl) am = P().airmass(P().altAz(star.ra, star.dec, pl.lat, pl.lon, P().dateOfJd(r.jd)).alt);
          return { s: star.name, jd: r.jd, m: r.m, e: r.e, b: 'CV', src: 'csv', am, f: file.name };
        });
        const n = P().addObs(rows);
        lastName = star.name;
        state.log.push({ ok: true, html: `<b>${esc(star.name)}</b>: ${n} medidas novas importadas${n < rows.length ? ' (' + (rows.length - n) + ' já estavam aqui)' : ''}.` });
      }
      state.busy = null;
      sync();
      if (groups.length === 1 && lastName && !location.hash.startsWith('#/photometry/')) { location.hash = '#/photometry/' + encodeURIComponent(lastName); return; }
    } catch (e) {
      state.busy = null; state.log.push({ ok: false, html: esc(e.message || e) });
    }
    rerender();
  }

  async function prepareFits(files, starName) {
    state.log = [];
    if (starName) { runFits(files, starName); return; }
    state.pendingFiles = files; state.guess = null;
    try {
      const info = await P().fitsInfo(files[0]);
      const stars = P().allStars();
      const byName = info.object && stars.find((s) => s.name.toLowerCase().replace(/\s/g, '') === String(info.object).toLowerCase().replace(/\s/g, ''));
      if (byName) state.guess = byName.name;
      else if (info.ra != null && info.dec != null) {
        const near = stars.map((s) => ({ s, d: P().angDist(s.ra, s.dec, info.ra, info.dec) })).sort((a, b) => a.d - b.d)[0];
        if (near && near.d < 1.2) state.guess = near.s.name;
      }
    } catch (e) { /* cabeçalho ilegível: escolhe na mão */ }
    rerender();
  }

  async function runFits(files, starName) {
    const star = P().getStar(starName);
    if (!star) return;
    state.pendingFiles = null; state.log = [];
    const pl = place();
    const list = [...files].sort((a, b) => a.name.localeCompare(b.name));
    let prev = null; let saved = 0; const sess = Date.now().toString(36);
    for (let i = 0; i < list.length; i++) {
      state.busy = `Medindo ${star.name}: ${i + 1}/${list.length} — ${list[i].name}`; rerender();
      await new Promise((r) => setTimeout(r, 20));
      let r;
      try { r = await P().measureFits(list[i], star, { prev, place: pl }); } catch (e) { r = { ok: false, reason: e.message || String(e) }; }
      if (r.ok) {
        prev = r.sol;
        const n = P().addObs([{ s: star.name, jd: r.jd, m: r.mag, e: r.err, b: 'TG', src: 'fits', nc: r.nComp, kn: r.kname, km: r.kmag, kc: r.kcat, am: r.am, f: list[i].name, sess }]);
        saved += n;
        const chk = r.kmag != null ? ` · checagem ${fmt(r.kmag, 2)} (catálogo ${fmt(r.kcat, 2)})` : '';
        state.log.push({ ok: !r.warn.length, html: `${esc(list[i].name)}: <b>${fmt(r.mag, 3)} ± ${fmt(r.err, 3)}</b> · ${hm(P().dateOfJd(r.jd))} · ${r.nComp} comparações${chk}${r.warn.length ? ' · ⚠ ' + esc(r.warn.join(' ')) : ''}${n ? '' : ' (já estava salva)'}` });
      } else state.log.push({ ok: false, html: `${esc(list[i].name)}: ✗ ${esc(r.reason)}` });
    }
    state.busy = null;
    state.log.push({ ok: true, html: `<b>${saved} medida(s) salva(s) de ${list.length} arquivo(s).</b>` });
    if (saved) sync();
    if (!location.hash.startsWith('#/photometry/')) { location.hash = '#/photometry/' + encodeURIComponent(star.name); return; }
    rerender();
  }

  function exportAavso(star) {
    const code = (localStorage.getItem(OBSCODE_KEY) || '').trim().toUpperCase();
    if (!code) { alert('Coloque o seu código de observador da AAVSO (você recebe ao se cadastrar em aavso.org).'); return; }
    const obs = P().obsOf(star.name).filter((o) => (state.exportAll || !o.x) && (state.exportBands === 'all' || o.b === 'TG'));
    if (!obs.length) { alert('Nenhuma medida pra exportar com essas opções.'); return; }
    const txt = P().aavsoReport(obs, code);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }));
    a.download = `aavso_${star.name.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    P().markExported(obs.map((o) => o.id));
    sync();
    rerender();
  }

  async function instaCard(star) {
    const obs = P().obsOf(star.name);
    const W = 1080; const H = 1350;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const bg = c.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0a0f1f'); bg.addColorStop(1, '#05070d');
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    // estrelinhas de fundo
    for (let i = 0; i < 260; i++) { c.globalAlpha = Math.random() * 0.6 + 0.1; c.fillStyle = '#fff'; c.beginPath(); c.arc(Math.random() * W, Math.random() * H, Math.random() * 1.4 + 0.2, 0, 7); c.fill(); }
    c.globalAlpha = 1;
    try { await document.fonts.load('600 80px "Space Grotesk"'); } catch (e) { /* segue com a fonte padrão */ }
    c.fillStyle = '#e8eaed'; c.font = '600 88px "Space Grotesk", sans-serif'; c.fillText(star.name, 72, 150);
    c.fillStyle = '#5ec8d8'; c.font = '500 34px "Space Grotesk", sans-serif';
    c.fillText([typeLabel(star), star.period ? 'período ' + periodTxt(star.period) : ''].filter(Boolean).join(' · '), 74, 205);
    const mode = state.mode || defaultMode(star, obs);
    const svg = chartSvg(star, obs, mode, 936, 640, { grid: 'rgba(255,255,255,.10)', ink: '#9aa3b8', fs: 22, r: obs.length > 400 ? 3 : 6, glow: true, fits: '#7cf0b0', csv: '#6fd6e6', accent: '#f0a36a' });
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
    c.drawImage(img, 72, 270, 936, 640);
    const ns = P().nights(obs);
    const span = mode === 'night' && ns.length ? dmy(P().dateOfJd(ns[ns.length - 1][0].jd)) : `${dmy(P().dateOfJd(obs[0].jd))} → ${dmy(P().dateOfJd(obs[obs.length - 1].jd))}`;
    c.fillStyle = '#8b93a7'; c.font = '400 26px "Space Grotesk", sans-serif';
    c.fillText(`${mode === 'phase' ? 'curva dobrada pelo período · ' : ''}${span} · ${mode === 'night' && ns.length ? ns[ns.length - 1].length : obs.length} medidas`, 74, 950);
    let y = 1020;
    facts(star, mode === 'night' && ns.length ? ns[ns.length - 1] : obs).slice(0, 3).forEach((f) => {
      c.fillStyle = '#e8935a'; c.font = '500 26px "Space Grotesk", sans-serif'; c.fillText(f.k.toUpperCase(), 74, y);
      c.fillStyle = '#e8eaed'; c.font = '500 32px "Space Grotesk", sans-serif';
      c.fillText(f.v.split(' (')[0].split(' · brilho')[0], 74, y + 42); y += 100;
    });
    c.fillStyle = '#5a6178'; c.font = '400 24px "Space Grotesk", sans-serif';
    c.fillText('Fotometria com Seestar S30 · S30 Cosmic Companion', 74, H - 56);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `fotometria_${star.name.replace(/\s+/g, '_')}.png`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function wire(root, star) {
    const back = root.querySelector('#btn-back');
    if (back) back.addEventListener('click', () => { location.hash = star ? '#/photometry' : '#/'; });
    root.querySelectorAll('[data-ph-open]').forEach((el) => el.addEventListener('click', (ev) => {
      if (ev.target.closest('.ph-info, .gcal-btn')) return; // explicação e agenda não trocam de página
      location.hash = '#/photometry/' + encodeURIComponent(el.dataset.phOpen); }));
    const csv = root.querySelector('[data-ph="csv"]');
    if (csv) csv.addEventListener('change', () => { if (csv.files[0]) importCsv(csv.files[0]); });
    const fits = root.querySelector('[data-ph="fits"]');
    if (fits) fits.addEventListener('change', () => { if (fits.files.length) prepareFits([...fits.files]); });
    const fitsHere = root.querySelector('[data-ph="fits-here"]');
    if (fitsHere) fitsHere.addEventListener('change', () => { if (fitsHere.files.length) prepareFits([...fitsHere.files], star.name); });
    const go = root.querySelector('[data-ph="measure-go"]');
    if (go) go.addEventListener('click', () => {
      const v = root.querySelector('[data-ph="star-pick"]').value;
      if (!v) { alert('Escolha a estrela.'); return; }
      runFits(state.pendingFiles, v);
    });
    const cancel = root.querySelector('[data-ph="measure-cancel"]');
    if (cancel) cancel.addEventListener('click', () => { state.pendingFiles = null; rerender(); });
    const lc = root.querySelector('[data-ph="log-clear"]');
    if (lc) lc.addEventListener('click', () => { state.log = []; rerender(); });
    const add = root.querySelector('[data-ph="add"]');
    if (add) add.addEventListener('click', async () => {
      const n = prompt('Nome da estrela variável (como no catálogo da AAVSO, ex.: R Lep, X Sgr, V0505 Sgr):');
      if (!n || !n.trim()) return;
      const s = await P().vsxLookup(n.trim()).catch(() => null);
      if (!s) { alert('Não achei "' + n + '" no catálogo de variáveis da AAVSO (precisa de internet).'); return; }
      if (!P().getStar(s.name)) { P().addStar(s); sync(); }
      location.hash = '#/photometry/' + encodeURIComponent(s.name);
    });
    root.querySelectorAll('[data-ph-mode]').forEach((b) => b.addEventListener('click', () => { state.mode = b.dataset.phMode; rerender(); }));
    const oc = root.querySelector('[data-ph="obscode"]');
    if (oc) oc.addEventListener('change', () => localStorage.setItem(OBSCODE_KEY, oc.value.trim().toUpperCase()));
    const eb = root.querySelector('[data-ph="exp-bands"]');
    if (eb) eb.addEventListener('change', () => { state.exportBands = eb.value; });
    const ea = root.querySelector('[data-ph="exp-all"]');
    if (ea) ea.addEventListener('change', () => { state.exportAll = ea.checked; });
    const ex = root.querySelector('[data-ph="export"]');
    if (ex) ex.addEventListener('click', () => { if (oc) localStorage.setItem(OBSCODE_KEY, oc.value.trim().toUpperCase()); exportAavso(star); });
    const ig = root.querySelector('[data-ph="insta"]');
    if (ig) ig.addEventListener('click', () => instaCard(star).catch((e) => alert('Não consegui gerar o card: ' + e.message)));
    root.querySelectorAll('[data-ph-delnight]').forEach((b) => b.addEventListener('click', () => {
      const ids = b.dataset.phDelnight.split(',');
      if (!confirm(`Apagar as ${ids.length} medidas desta noite? Não dá pra desfazer.`)) return;
      P().removeObs(ids); sync(); rerender();
    }));
  }

  return { render };
})();
