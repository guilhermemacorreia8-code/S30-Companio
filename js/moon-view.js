/**
 * MoonView - página "Lua" (coleção da lunação, hoje, próximos eventos)
 * e ficha de cada foto da Lua (a Lua naquele instante, eclipse, destaques, maré).
 */
window.MoonView = (function () {
  const L = () => window.Lunar;
  let photos = [];
  let heroUrl = null;
  const COAST_KEY = 's30-moon-coast';

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  const nf = (v, d) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
  function fmtDate(d, withTime) {
    if (!d) return '—';
    d = new Date(d);
    const day = d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
    return withTime ? `${day} · ${fmtTime(d)}` : day;
  }
  const fmtTime = (d) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const row = (k, v) => `<div class="data-row"><span class="data-row__label">${k}</span><span class="data-row__leader"></span><span class="data-row__value">${v}</span></div>`;

  function setPhotos(list) {
    photos = (list || []).slice().sort((a, b) => new Date(b.captureDate) - new Date(a.captureDate));
  }

  function placeFor(p) {
    const MW = window.MilkyWay;
    const pl = MW && p.placeId ? MW.placeOf(p) : null;
    if (pl) return pl;
    const all = window.Locations ? window.Locations.getAll() : [];
    const byName = p.location ? all.find((l) => l.name === p.location) : null;
    if (byName) return byName;
    const x = p.exifRaw || {};
    if (Number.isFinite(x.gpsLat) && Number.isFinite(x.gpsLon)) return { name: 'GPS da foto', lat: x.gpsLat, lon: x.gpsLon, elevation: x.gpsAlt || 0 };
    return window.Locations ? window.Locations.getActive() : null;
  }

  function timeKnown(p) {
    const x = p.exifRaw || {};
    return !!(p.timeSet || x.localDateTime || x.dateTimeOriginal || (p.originalMeta && p.fits));
  }

  // ---------- desenho da fase ----------

  /** Disco com a parte iluminada; `south` espelha (no hemisfério sul a Lua crescente é iluminada à esquerda). */
  function phaseSvg(st, size, south, eclipse) {
    const r = size / 2 - 2;
    const c = size / 2;
    const k = st.illum / 100;
    const rx = Math.abs(1 - 2 * k) * r;
    let litRight = st.waxing;
    if (south) litRight = !litRight;
    const s = litRight ? 1 : 0;
    // arco do limbo iluminado + elipse do terminador
    const sweepT = k > 0.5 ? s : 1 - s;
    const d = `M ${c} ${c - r} A ${r} ${r} 0 0 ${s} ${c} ${c + r} A ${rx} ${r} 0 0 ${sweepT} ${c} ${c - r} Z`;
    return `<svg class="mn-phase" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
      <circle cx="${c}" cy="${c}" r="${r}" fill="#1d2230"/>
      ${eclipse ? `<circle cx="${c}" cy="${c}" r="${r}" fill="${eclipse === 'total' ? '#8a3324' : '#b8826a'}"/>` : k > 0.005 ? `<path d="${d}" fill="#e9e4d6"/>` : ''}
      <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="rgba(255,255,255,.18)"/>
    </svg>`;
  }

  function librationTxt(st) {
    const parts = [];
    if (Math.abs(st.libLon) >= 1) parts.push(`${st.libLon > 0 ? 'leste' : 'oeste'} (${nf(Math.abs(st.libLon), 1)}°)`);
    if (Math.abs(st.libLat) >= 1) parts.push(`${st.libLat > 0 ? 'norte' : 'sul'} (${nf(Math.abs(st.libLat), 1)}°)`);
    return parts.length ? `borda ${parts.join(' e ')}` : 'quase nenhuma';
  }

  // ---------- página Lua ----------

  function lunationHtml(states) {
    const slots = Array.from({ length: 30 }, () => []);
    states.forEach(({ p, st }) => { slots[Math.min(29, Math.floor(st.ageDays))].push({ p, st }); });
    const filled = slots.filter((s) => s.length).length;
    return `
      <div class="panel mn-lunation">
        <div class="panel__title">Coleção da lunação <span class="mn-count">${filled} de 30 dias</span></div>
        <p class="hint">Cada quadro é um dia do ciclo de ~29,5 dias, da Lua nova à Lua nova. Fotografe as fases que faltam pra completar a coleção.</p>
        <div class="mn-slots">
          ${slots.map((list, day) => {
            const best = list[0];
            const fake = Object.assign({}, { illum: ((1 - Math.cos((2 * Math.PI * (day + 0.5)) / L().SYN)) / 2) * 100, waxing: day + 0.5 < L().SYN / 2 });
            return `<button class="mn-slot ${best ? 'mn-slot--on' : ''}" ${best ? `data-open="${best.p.id}"` : 'disabled'} title="Dia ${day}${best ? ' · ' + fmtDate(best.p.captureDate) : ''}">
              ${best && best.p.thumbUrl ? `<img src="${best.p.thumbUrl}" alt="" loading="lazy">` : phaseSvg(fake, 40, false)}
              <span>${day}</span>
            </button>`;
          }).join('')}
        </div>
      </div>`;
  }

  /** Álbum: cada formação marcada quando apareceu perto da linha dia/noite (melhor relevo) numa foto sua. */
  function albumHtml(states) {
    const feats = L().FEATURES.filter((f) => f.kind === 'c' || f.kind === 'o');
    const best = new Map(); // nome → {p, term}
    states.forEach(({ p, st }) => {
      if (p._ecl) return;
      L().highlights(st, 99).forEach((f) => { if (!best.has(f.name) || !best.get(f.name).term) best.set(f.name, { p, term: true }); });
      (p.moonFeatures || []).forEach((n) => { if (!best.has(n)) best.set(n, { p, term: false }); });
    });
    const term = feats.filter((f) => best.get(f.name) && best.get(f.name).term).length;
    const seen = feats.filter((f) => best.has(f.name)).length;
    return `
      <div class="panel mn-album">
        <div class="panel__title">Álbum de crateras <span class="mn-count">${term} de ${feats.length} com relevo</span></div>
        <p class="hint">★ = a formação estava perto da linha entre dia e noite numa foto sua, onde as sombras mostram o relevo. ● = aparece numa foto, mas com luz de frente.${seen ? '' : ' Fotografe a Lua crescente ou minguante pra começar.'}</p>
        <div class="mn-album__grid">
          ${feats.map((f) => {
            const b = best.get(f.name);
            return `<button class="mn-feat ${b ? (b.term ? 'mn-feat--term' : 'mn-feat--seen') : ''}" ${b ? `data-open="${b.p.id}"` : 'disabled'} title="${esc(f.desc)}">
              <span class="mn-feat__mark">${b ? (b.term ? '★' : '●') : '○'}</span>${esc(f.name)}
            </button>`;
          }).join('')}
        </div>
      </div>`;
  }

  function todayHtml() {
    const loc = window.Locations ? window.Locations.getActive() : null;
    const now = new Date();
    const st = L().state(now, loc);
    const up = L().upcoming(now);
    const hl = L().highlights(st, 5);
    return `
      <div class="mn-today">
        <div class="panel mn-now">
          <div class="panel__title">Agora${loc ? ` · ${esc(loc.name)}` : ''}</div>
          <div class="mn-now__body">
            ${phaseSvg(st, 96, loc && loc.lat < 0)}
            <div>
              <div class="mn-now__name">${st.phaseName}</div>
              <div class="mn-now__sub">${nf(st.illum)}% iluminada · ${nf(st.ageDays, 1)} dias</div>
              <div class="mn-now__sub">${nf(st.distKm)} km${st.alt != null ? ` · ${st.alt > 0 ? `${nf(st.alt)}° acima do horizonte` : 'abaixo do horizonte'}` : ''}</div>
            </div>
          </div>
          ${hl.length ? `<div class="mn-hl-mini"><strong>No terminador hoje:</strong> ${hl.map((f) => esc(f.name)).join(', ')}</div>` : ''}
        </div>
        <div class="panel">
          <div class="panel__title">Próximas datas</div>
          <div class="data-grid">
            ${up.quarters.map((q) => row(L().QUARTER_NAME[q.quarter], fmtDate(q.date, true))).join('')}
            ${up.supermoons.slice(0, 2).map((s) => row('Superlua', `${fmtDate(s.date)} · ${nf(s.distKm)} km`)).join('')}
            ${up.eclipses.slice(0, 2).map((e) => row(`Eclipse ${L().ECL_KIND[e.kind]}`, fmtDate(e.peak, true))).join('')}
          </div>
          <p class="hint">Eclipses: a hora é do máximo; confira se a Lua estará acima do horizonte no seu lugar.</p>
        </div>
      </div>`;
  }

  function cardHtml(p, st) {
    return `
      <article class="mw-card mn-card" tabindex="0" role="button" data-photo-id="${p.id}">
        <div class="mw-card__frame mn-card__frame">
          ${p.thumbUrl ? `<img src="${p.thumbUrl}" alt="" loading="lazy" />` : '<div class="mw-card__empty">sem imagem</div>'}
          ${p._ecl ? `<span class="mw-card__badge mn-badge--ecl">Eclipse ${p._ecl.stage}</span>` : ''}
        </div>
        <div class="mw-card__info">
          <div class="mw-card__place">${st.phaseName} · ${nf(st.illum)}%</div>
          <div class="mw-card__meta">${fmtDate(p.captureDate)} · ${nf(st.ageDays, 1)} dias</div>
        </div>
      </article>`;
  }

  function renderHome(root, ctx) {
    const states = photos.map((p) => {
      const st = L().state(new Date(p.captureDate), placeFor(p));
      p._ecl = L().eclipseAt(new Date(p.captureDate));
      return { p, st };
    });
    const ecl = states.filter((s) => s.p._ecl).length;
    root.innerHTML = `
      <div class="detail-view mw-view mn-view">
        <button class="detail-back" id="btn-back">← Voltar ao catálogo</button>
        <div class="mw-head">
          <h1 class="detail-title__name">🌙 Lua</h1>
          <button class="btn-primary" id="mn-add">+ Foto da Lua</button>
        </div>
        ${photos.length ? `<div class="mw-stats">
          <div class="mw-stat"><span>Fotos</span><strong>${photos.length}</strong></div>
          <div class="mw-stat"><span>Eclipses</span><strong>${ecl}</strong></div>
          <div class="mw-stat"><span>Dias do ciclo</span><strong>${new Set(states.map((s) => Math.floor(s.st.ageDays))).size}/30</strong></div>
        </div>` : ''}
        ${todayHtml()}
        ${window.Lucky ? window.Lucky.panelHtml('moon') : ''}
        ${lunationHtml(states)}
        ${albumHtml(states)}
        ${photos.length ? `<div class="mw-grid">${states.map(({ p, st }) => cardHtml(p, st)).join('')}</div>`
          : '<div class="panel mw-empty"><p>Nenhuma foto da Lua ainda. Envie a primeira: o app calcula a fase, a distância e a libração do instante da foto, e reconhece eclipses sozinho.</p></div>'}
      </div>`;
    root.querySelector('#btn-back').addEventListener('click', () => { location.hash = '#/'; });
    root.querySelector('#mn-add').addEventListener('click', ctx.onAddPhoto);
    if (window.Lucky) window.Lucky.wire(root, 'moon');
    root.querySelectorAll('.mn-card').forEach((el) => {
      const open = () => ctx.onOpenPhoto(Number(el.dataset.photoId));
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    });
    root.querySelectorAll('.mn-slot[data-open], .mn-feat[data-open]').forEach((el) => el.addEventListener('click', () => ctx.onOpenPhoto(Number(el.dataset.open))));
  }

  // ---------- ficha da foto ----------

  const DANJON = [
    [0, 'L0 · muito escura, quase invisível no meio da totalidade'],
    [1, 'L1 · escura, cinza ou marrom, poucos detalhes'],
    [2, 'L2 · vermelho-escuro ou ferrugem, centro bem escuro'],
    [3, 'L3 · vermelho-tijolo, borda mais clara ou amarelada'],
    [4, 'L4 · cobre ou laranja, bem brilhante, borda azulada'],
  ];

  function eclipseHtml(e, p) {
    const kindTxt = { penumbral: 'Eclipse lunar penumbral', partial: 'Eclipse lunar parcial', total: 'Eclipse lunar total' }[e.kind];
    const stageTxt = {
      penumbral: 'a Lua estava só na penumbra (escurecimento sutil)',
      parcial: 'parte da Lua estava na sombra da Terra',
      total: 'a Lua estava inteira na sombra da Terra',
    }[e.stage];
    const m = Math.round(e.minutesFromPeak);
    const c = e.contacts;
    const umbral = e.stage === 'total' || e.stage === 'parcial';
    return `
      <div class="panel mn-eclipse">
        <div class="panel__title">🔴 ${kindTxt}</div>
        <p>Na hora da foto, ${stageTxt}, ${m === 0 ? 'bem no máximo' : `${Math.abs(m)} min ${m < 0 ? 'antes' : 'depois'} do máximo`}.</p>
        <div class="data-grid">
          ${row('Entra na penumbra', fmtTime(c.p1))}
          ${c.u1 ? row('Começa o parcial', fmtTime(c.u1)) : ''}
          ${c.u2 ? row('Começa a totalidade', fmtTime(c.u2)) : ''}
          ${row('Máximo', fmtTime(e.peak))}
          ${c.u3 ? row('Fim da totalidade', fmtTime(c.u3)) : ''}
          ${c.u4 ? row('Fim do parcial', fmtTime(c.u4)) : ''}
          ${row('Sai da penumbra', fmtTime(c.p4))}
        </div>
        ${umbral ? `
          <div class="form-field" style="margin-top:12px">
            <label>Cor da Lua (escala Danjon)</label>
            <select id="mn-danjon">
              <option value="">avaliar…</option>
              ${DANJON.map(([v, t]) => `<option value="${v}" ${p.danjon === v ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
            <div class="hint">A cor depende da poeira e das nuvens na atmosfera da Terra naquela noite: cada eclipse é diferente.</div>
          </div>` : ''}
      </div>`;
  }

  function techRows(p) {
    const x = p.exifRaw || {};
    const rows = [];
    const cam = [x.cameraMake, x.cameraModel].filter(Boolean).join(' ');
    if (cam) rows.push(['Equipamento', cam]);
    if (p.frames && p.secondsPerFrame) rows.push(['Quadros', `${p.frames} × ${nf(p.secondsPerFrame, p.secondsPerFrame < 1 ? 3 : 1)} s`]);
    else if (p.frames) rows.push(['Quadros', String(p.frames)]);
    if (p.framesKeptPct) rows.push(['Aproveitados', `${p.framesKeptPct}%`]);
    if (p.gain != null && p.gain !== '') rows.push(['Ganho', String(p.gain)]);
    if (x.iso) rows.push(['ISO', String(x.iso)]);
    if (x.exposureTimeSeconds) rows.push(['Exposição', x.exposureTimeSeconds >= 1 ? `${x.exposureTimeSeconds} s` : `1/${Math.round(1 / x.exposureTimeSeconds)} s`]);
    if (p.focalLength || x.focalLength) rows.push(['Focal', esc(p.focalLength || `${x.focalLength} mm`)]);
    if (p.filter) rows.push(['Filtro', esc(p.filter)]);
    if (p.software) rows.push(['Software', esc(p.software)]);
    return rows;
  }

  function renderPhoto(root, p, ctx) {
    if (heroUrl) { URL.revokeObjectURL(heroUrl); heroUrl = null; }
    if (p.blob instanceof Blob) heroUrl = URL.createObjectURL(p.blob);
    const img = heroUrl || p.thumbUrl;
    const when = new Date(p.captureDate);
    const place = placeFor(p);
    const south = place ? place.lat < 0 : true;
    const st = L().state(when, place);
    const ecl = L().eclipseAt(when);
    const hl = L().highlights(st, 6);
    const tide = L().tideKind(st);
    const known = timeKnown(p);
    const pad = (n) => String(n).padStart(2, '0');
    const tech = techRows(p);

    root.innerHTML = `
      <div class="detail-view mw-view mn-view mn-photo">
        <button class="detail-back" id="btn-back">← Lua</button>
        <div class="mn-hero">${img ? `<div class="mw-stage mn-stage" id="mn-stage"><img src="${img}" alt="" id="mn-hero-img"><div class="mw-stage__ov" id="mn-ov"></div></div>` : '<div class="mw-hero__empty">Sem imagem neste aparelho</div>'}</div>
        ${img ? '<div class="panel mn-sky" id="mn-sky"></div><div class="panel mn-tools" id="mn-tools"></div>' : ''}

        <div class="mw-title">
          <div>
            <div class="mw-title__kicker">${ecl ? `Eclipse ${L().ECL_KIND[ecl.kind]} · ` : ''}${st.isSuper ? 'Superlua · ' : ''}Lua</div>
            <h1>${st.phaseName} · ${nf(st.illum)}%</h1>
            <div class="mw-title__sub">${fmtDate(when, known)}${place ? ' · ' + esc(place.name) : ''}</div>
          </div>
          <div class="mw-title__actions">
            ${heroUrl ? '<button class="btn-secondary" id="mn-full">⤢ Tela cheia</button>' : ''}
            <button class="btn-secondary" id="mn-edit">✏ Editar</button>
            <button class="btn-secondary" id="mn-delete">Excluir</button>
          </div>
        </div>

        <div class="mw-chips">
          <span class="mw-chip">🌒 ${nf(st.ageDays, 1)} dias de lunação</span>
          <span class="mw-chip">📏 ${nf(st.distKm)} km</span>
          <span class="mw-chip">⌀ ${nf(st.diamArcmin, 1)}′ (${st.sizeVsApogee >= 0 ? '+' : ''}${nf(st.sizeVsApogee, 1)}% vs. apogeu)</span>
          ${st.alt != null ? `<span class="mw-chip">⤴ ${nf(st.alt)}° de altura</span>` : ''}
        </div>

        ${!known ? `
          <div class="panel mn-time">
            <div><strong>Qual era o horário da foto?</strong> A imagem não trouxe a hora. Com ela, a fase, a libração e o eclipse ficam exatos.</div>
            <div class="mn-time__row"><input type="time" id="mn-time" value="${pad(when.getHours())}:${pad(when.getMinutes())}"><button class="btn-primary" id="mn-time-save">Salvar horário</button></div>
          </div>` : ''}

        ${ecl ? eclipseHtml(ecl, p) : ''}

        ${window.Lucky ? window.Lucky.panelHtml('moon') : ''}

        <div class="mw-cols">
          <div class="panel">
            <div class="panel__title">A Lua neste instante</div>
            <div class="mn-instant">
              ${phaseSvg(st, 120, south, ecl && ecl.stage !== 'penumbral' ? ecl.stage : null)}
              <div class="data-grid">
                ${row('Fase', st.phaseName)}
                ${row('Iluminada', `${nf(st.illum, 1)}%`)}
                ${row('Idade', `${nf(st.ageDays, 1)} dias`)}
                ${row('Distância', `${nf(st.distKm)} km`)}
                ${row('Tamanho aparente', `${nf(st.diamArcmin, 1)}′`)}
                ${row('Libração', librationTxt(st))}
                ${row('Colongitude', `${nf(st.colong, 1)}°`)}
                ${st.alt != null ? row('Altura / direção', `${nf(st.alt, 1)}° · ${nf(st.az)}°`) : ''}
              </div>
            </div>
            ${st.isSuper ? '<p class="mn-note">Superlua: Lua cheia perto do perigeu, até ~14% maior que no apogeu.</p>' : ''}
            ${st.isMicro ? '<p class="mn-note">Microlua: Lua cheia perto do apogeu, a menor do ano.</p>' : ''}
            <p class="hint">Libração: o "balanço" da Lua visto da Terra. Ao longo do mês ela mostra um pouco mais de cada borda, e no total dá pra ver ≈59% da superfície.</p>
          </div>

          <div class="mw-side">
            <div class="panel">
              <div class="panel__title">Destaques desta fase</div>
              ${hl.length ? `
                <p class="hint">Perto da linha entre dia e noite o Sol está baixo e as sombras longas mostram o relevo.</p>
                <ul class="mn-hl">${hl.map((f) => `<li><strong>${esc(f.name)}</strong>${f.km ? ` <em>${f.km} km</em>` : ''}<span>${esc(f.desc)}</span></li>`).join('')}</ul>`
                : `<p class="hint">${st.illum > 97 ? 'Lua cheia: o Sol bate de frente e o relevo some. Em compensação, os raios brilhantes de Tycho e Copérnico e o contraste dos mares ficam no máximo.' : 'Lua muito fina: o terminador fica perto da borda.'}</p>`}
            </div>
            ${tech.length ? `<div class="panel"><div class="panel__title">Ficha técnica</div><div class="data-grid">${tech.map(([k, v]) => row(k, v)).join('')}</div></div>` : ''}
          </div>
        </div>

        <div id="mn-comp"></div>

        <div class="panel mn-tide">
          <div class="panel__title">Maré</div>
          <div class="mn-tide__kind mn-tide__kind--${tide.cls}"><strong>${tide.name}</strong> · ${tide.txt}</div>
          <div class="mn-tide__coast">
            <label for="mn-coast">Curva da maré em</label>
            <select id="mn-coast"></select>
          </div>
          <div id="mn-tide-chart" class="mn-tide__chart"><p class="hint">Carregando maré…</p></div>
        </div>

        ${p.notes ? `<div class="panel"><div class="panel__title">Notas</div><p class="mw-notes">${esc(p.notes)}</p></div>` : ''}
      </div>`;

    root.querySelector('#btn-back').addEventListener('click', () => { location.hash = '#/moon'; });
    if (window.Lucky) window.Lucky.wire(root, 'moon');
    root.querySelector('#mn-edit').addEventListener('click', ctx.onEdit);
    root.querySelector('#mn-delete').addEventListener('click', () => { if (confirm('Excluir esta foto da Lua?')) ctx.onDelete(); });
    const full = root.querySelector('#mn-full');
    // tela cheia no quadro de fora: a foto e o desenho continuam do mesmo tamanho, centralizados
    if (full) full.addEventListener('click', () => { const box = root.querySelector('.mn-hero'); if (box.requestFullscreen) box.requestFullscreen(); else window.open(img, '_blank'); });
    if (img) wireMoon(root, p, st, ecl, ctx, img, { place, when, known });
    const dj = root.querySelector('#mn-danjon');
    if (dj) dj.addEventListener('change', () => ctx.onUpdate({ danjon: dj.value === '' ? null : Number(dj.value) }, { silent: true }));
    const ts = root.querySelector('#mn-time-save');
    if (ts) ts.addEventListener('click', () => {
      const [h, m] = root.querySelector('#mn-time').value.split(':').map(Number);
      const d = new Date(when); d.setHours(h, m, 0, 0);
      ctx.onUpdate({ captureDate: d.toISOString(), timeSet: true });
    });

    // maré
    const sel = root.querySelector('#mn-coast');
    const saved = localStorage.getItem(COAST_KEY);
    const def = (saved && L().COASTS.find((c) => c.name === saved)) || L().nearestCoast(place && place.lat, place && place.lon);
    sel.innerHTML = L().COASTS.map((c) => `<option ${c.name === def.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    const load = (coast) => {
      const box = root.querySelector('#mn-tide-chart');
      box.innerHTML = '<p class="hint">Carregando maré…</p>';
      L().tideCurve(coast, when).then((r) => { box.innerHTML = tideSvg(r.pts, when); })
        .catch(() => { box.innerHTML = '<p class="hint">Sem dados de maré pra esse ponto/data (precisa de internet).</p>'; });
    };
    sel.addEventListener('change', () => {
      const c = L().COASTS.find((x) => x.name === sel.value);
      localStorage.setItem(COAST_KEY, c.name);
      load(c);
    });
    load(def);
  }

  function tideSvg(pts, when) {
    const W = 640; const H = 170; const pl = 34; const pr = 10; const pt = 14; const pb = 34;
    const t0 = pts[0].t.getTime(); const t1 = pts[pts.length - 1].t.getTime();
    const vs = pts.map((p) => p.v);
    const vmin = Math.min(...vs); const vmax = Math.max(...vs);
    const X = (t) => pl + ((t - t0) / (t1 - t0)) * (W - pl - pr);
    const Y = (v) => pt + (1 - (v - vmin) / Math.max(0.01, vmax - vmin)) * (H - pt - pb);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t.getTime()).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
    const area = `${line} L${X(t1)},${H - pb} L${X(t0)},${H - pb} Z`;
    // preamares e baixa-mares
    const ext = [];
    for (let i = 1; i < pts.length - 1; i++) {
      if (pts[i].v >= pts[i - 1].v && pts[i].v > pts[i + 1].v) ext.push({ ...pts[i], hi: true });
      if (pts[i].v <= pts[i - 1].v && pts[i].v < pts[i + 1].v) ext.push({ ...pts[i], hi: false });
    }
    const ticks = pts.filter((p, i) => i % 3 === 0);
    // nível na hora da foto (interpolado)
    let vNow = null;
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].t >= when) { const a = pts[i - 1]; const b = pts[i]; vNow = a.v + ((when - a.t) / (b.t - a.t)) * (b.v - a.v); break; }
    }
    const xNow = X(when.getTime());
    return `<svg viewBox="0 0 ${W} ${H}" class="mn-tide__svg" role="img" aria-label="Curva de maré">
      <path d="${area}" class="mn-tide__area"/>
      <path d="${line}" class="mn-tide__line"/>
      ${ticks.map((p) => `<text x="${X(p.t.getTime())}" y="${H - 8}" class="mn-tide__tick" text-anchor="middle">${fmtTime(p.t).slice(0, 2)}h</text>`).join('')}
      ${ext.map((e) => `<text x="${X(e.t.getTime())}" y="${Y(e.v) + (e.hi ? -5 : 13)}" class="mn-tide__ext" text-anchor="middle">${e.v >= 0 ? '+' : ''}${e.v.toFixed(1)} m</text>`).join('')}
      ${vNow != null ? `<line x1="${xNow}" x2="${xNow}" y1="${pt}" y2="${H - pb}" class="mn-tide__now"/><circle cx="${xNow}" cy="${Y(vNow)}" r="4" class="mn-tide__dot"/><text x="${xNow + 6}" y="${pt + 8}" class="mn-tide__nowtxt">foto</text>` : ''}
    </svg>`;
  }

  // ---------- reconhecimento e camadas ----------

  const MIRROR_KEY = 's30-moon-mirror';
  const CAL_KEY = 's30-moon-cal'; // giros aprendidos: theta − (q − P), por espelhamento
  function calList() { try { return JSON.parse(localStorage.getItem(CAL_KEY) || '[]'); } catch (e) { return []; } }
  function priorsFor(p, meta) {
    const MS = window.MoonSolver; const pl = meta.place;
    if (!meta.known || !pl || !MS.skyAngles) return [];
    const sa = MS.skyAngles(new Date(p.captureDate), Number(pl.lat), Number(pl.lon));
    if (!sa) return [];
    const out = [{ theta: sa.base, mirror: false, w: 0.03 }]; // foto crua do S30: "cima" = zênite
    const cal = calList();
    [false, true].forEach((mirror) => {
      const offs = cal.filter((c) => c.mirror === mirror).map((c) => c.off).sort((a, b) => a - b);
      if (offs.length >= 2) {
        const med = offs[Math.floor(offs.length / 2)];
        out.push({ theta: ((mirror ? med - sa.base : med + sa.base) % 360 + 360) % 360, mirror, w: 0.03 });
      }
    });
    return out;
  }
  function learnCal(p, meta, sol) {
    const MS = window.MoonSolver; const pl = meta.place;
    if (!meta.known || !pl || !sol.confident || !sol.dateOk || !MS.skyAngles) return;
    const sa = MS.skyAngles(new Date(p.captureDate), Number(pl.lat), Number(pl.lon));
    if (!sa) return;
    const off = ((sol.mirror ? sol.theta + sa.base : sol.theta - sa.base) % 360 + 360) % 360;
    const cal = calList().filter((c) => c.id !== p.id).concat([{ id: p.id, mirror: sol.mirror, off }]).slice(-12);
    localStorage.setItem(CAL_KEY, JSON.stringify(cal));
  }
  function mirrorPref() { const v = localStorage.getItem(MIRROR_KEY); return v == null ? null : v === 'true'; }

  function wireMoon(root, p, st, ecl, ctx, imgUrl, meta) {
    const MS = window.MoonSolver;
    const panel = root.querySelector('#mn-sky');
    const ov = root.querySelector('#mn-ov');
    if (!MS || !panel) return;
    // versão 2: lê a fase na foto; refaz se a data da foto mudou desde o último reconhecimento
    let sol = p.moonSolve && p.moonSolve.version === 2 && p.moonSolve.forDate === new Date(p.captureDate).toISOString() ? Object.assign({}, p.moonSolve) : null;
    let forceShow = false;

    const svgNow = () => (sol && !panel.dataset.hidden && (sol.confident || forceShow) ? MS.buildSvg(sol, st, MS.getLayers()) : '');
    const draw = () => { ov.innerHTML = svgNow(); fillComp(); };
    const fillComp = () => {
      const box = root.querySelector('#mn-comp');
      if (!box) return;
      const list = sol ? MS.visibleMaria(sol, st) : [];
      box.innerHTML = list.length ? `
        <div class="panel mn-comp">
          <div class="panel__title">Composição dos mares nesta foto</div>
          <p class="hint">Os mares são lava solidificada (basalto). O teor de titânio muda a cor real: <span style="color:${MS.COMP_COLOR.alto}">● alto (azulado)</span> <span style="color:${MS.COMP_COLOR.medio}">● médio</span> <span style="color:${MS.COMP_COLOR.baixo}">● baixo, rico em ferro (alaranjado)</span>. Valores aproximados, de missões orbitais e amostras.</p>
          <div class="mn-comp__grid">${list.map((m) => `
            <div class="mn-comp__item">
              <div class="mn-comp__name"><span style="background:${m.color}"></span>${esc(m.name)}</div>
              <div class="mn-comp__row">Titânio: ${esc(m.ti)}</div>
              <div class="mn-comp__row">Idade: ${esc(m.age)} bilhões de anos</div>
              ${m.samples !== '—' ? `<div class="mn-comp__row">Amostras: ${esc(m.samples)}</div>` : ''}
            </div>`).join('')}</div>
          <p class="hint">Ligue a camada "Composição" acima pra ver no mapa, ou o filtro "Lua mineral" pra ver nas cores da sua própria foto.</p>
        </div>` : '';
    };
    const save = (extra) => {
      p.moonSolve = sol;
      ctx.onUpdate(Object.assign({ moonSolve: sol, moonFeatures: sol ? MS.visibleFeatures(sol, st) : null }, extra || {}), { silent: true });
    };

    const run = async () => {
      if (!(p.blob instanceof Blob)) { panel.innerHTML = '<p class="hint">A foto em resolução plena não está neste aparelho.</p>'; return; }
      panel.innerHTML = '<div class="mn-sky__status" id="mn-st">Reconhecendo a Lua…</div>';
      const stEl = panel.querySelector('#mn-st');
      try {
        const r = await MS.solve(p.blob, st, ecl, (m) => { stEl.textContent = m; }, { mirror: mirrorPref(), place: meta.place, dateKnown: meta.known, priors: priorsFor(p, meta) });
        if (!r.ok) {
          panel.innerHTML = '<p class="hint">Não achei o disco da Lua nesta foto (ela precisa estar inteira ou quase, sobre fundo escuro).</p><button class="btn-secondary" id="mn-retry">Tentar de novo</button>';
          panel.querySelector('#mn-retry').addEventListener('click', run);
          return;
        }
        sol = r.solution;
        if (sol.confident) localStorage.setItem(MIRROR_KEY, String(sol.mirror));
        learnCal(p, meta, sol);
        save();
        render();
      } catch (e) {
        panel.innerHTML = `<p class="hint">Falhou: ${esc(e.message || e)}</p>`;
      }
    };

    const render = () => {
      const L = MS.getLayers();
      panel.innerHTML = `
        <div class="mn-sky__head">
          <div class="mn-sky__status ${sol.confident ? 'mn-sky__status--ok' : 'mn-sky__status--warn'}">
            ${sol.confident ? '✓ Lua reconhecida automaticamente pelos mares e pela fase' : '⚠ Não tive certeza do encaixe nesta foto: escondi os nomes pra não te passar informação errada'}
          </div>
          <div class="mn-sky__btns">
            <button class="btn-secondary" id="mn-hide">${panel.dataset.hidden ? '👁 Mostrar' : '🙈 Esconder'}</button>
            <button class="btn-secondary" id="mn-dl">⬇ Baixar com nomes</button>
          </div>
        </div>
        <div class="mn-layers">${MS.LAYERS.map(([id, label]) => `<button class="mn-layer ${L[id] ? 'mn-layer--on' : ''}" data-layer="${id}">${label}</button>`).join('')}</div>
        ${!sol.dateOk && sol.estDate ? `
          <div class="mn-datefix">
            <div><strong>A data da foto não bate com a Lua da foto.</strong> Em ${esc(new Date(p.captureDate).toLocaleDateString('pt-BR'))} a Lua estava na fase ${esc(st.phaseName.toLowerCase())} (${nf(st.illum)}% iluminada), e a da foto é outra. Pela fase e pelo "balanço" da Lua (libração), ela parece de <strong>${esc(new Date(sol.estDate).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }))}</strong>. A mesma fase se repete todo mês, então confira. Os nomes já usam essa data.</div>
            <div class="mn-datefix__btns"><button class="btn-primary" id="mn-usedate">Usar essa data na foto</button><button class="btn-secondary" id="mn-editdate">Informar a data certa</button></div>
          </div>` : ''}
        <div class="mn-adjust__row">
          ${!sol.confident ? `<button class="btn-secondary" id="mn-force">${forceShow ? 'Esconder os nomes' : 'Mostrar os nomes mesmo assim'}</button>` : ''}
          <button class="btn-secondary" id="mn-redo">↻ Reconhecer de novo</button>
        </div>`;
      draw();
      panel.querySelectorAll('.mn-layer').forEach((b) => b.addEventListener('click', () => {
        MS.setLayer(b.dataset.layer, !MS.getLayers()[b.dataset.layer]);
        render();
      }));
      panel.querySelector('#mn-hide').addEventListener('click', () => {
        if (panel.dataset.hidden) delete panel.dataset.hidden; else panel.dataset.hidden = '1';
        render();
      });
      const fb = panel.querySelector('#mn-force');
      if (fb) fb.addEventListener('click', () => { forceShow = !forceShow; render(); });
      const ud = panel.querySelector('#mn-usedate');
      if (ud) ud.addEventListener('click', () => ctx.onUpdate({ captureDate: sol.estDate, timeSet: false }));
      const ed = panel.querySelector('#mn-editdate');
      if (ed) ed.addEventListener('click', ctx.onEdit);
      panel.querySelector('#mn-redo').addEventListener('click', () => { sol = null; run(); });
      panel.querySelector('#mn-dl').addEventListener('click', async () => {
        const btn = panel.querySelector('#mn-dl'); btn.disabled = true; btn.textContent = 'Gerando…';
        try {
          const cv = await window.MoonMineral.composite(baseNow(), svgNow(), sol.imgW, sol.imgH, 4096);
          const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.92));
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `lua-${new Date(p.captureDate).toISOString().slice(0, 10)}.jpg`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        } finally { btn.disabled = false; btn.textContent = '⬇ Baixar com nomes'; }
      });
    };

    // ---------- Lua mineral + card ----------
    const tools = root.querySelector('#mn-tools');
    const imgEl = root.querySelector('#mn-hero-img');
    const stage = root.querySelector('#mn-stage');
    let mineral = null; // canvas
    let gain = 8;
    let mineralColorful = false;
    const baseNow = () => mineral || imgEl;
    const applyMineral = () => {
      const r = window.MoonMineral.mineralize(imgEl, gain, 2400);
      if (mineral) mineral.remove();
      mineral = r.canvas; mineral.className = 'mn-mineral';
      mineralColorful = r.colorful;
      stage.insertBefore(mineral, stage.firstChild);
      imgEl.style.display = 'none';
      const note = tools.querySelector('#mn-min-note');
      note.textContent = r.colorful
        ? (ecl && ecl.stage !== 'penumbral' ? 'Durante o eclipse a cor vem da sombra da Terra, não do solo: o efeito fica estranho.' : 'Azul: basalto rico em titânio. Laranja/marrom: rico em ferro e pobre em titânio. Cores exageradas de propósito.')
        : 'Esta foto está em preto e branco (ou quase sem cor): o filtro precisa da foto colorida, como sai do S30.';
    };
    const removeMineral = () => { if (mineral) { mineral.remove(); mineral = null; } imgEl.style.display = ''; };
    const renderTools = () => {
      tools.innerHTML = `
        <div class="mn-tools__row">
          <button class="btn-secondary ${mineral ? 'mn-on' : ''}" id="mn-min">🎨 Lua mineral${mineral ? ': ligado' : ''}</button>
          ${mineral ? `<label class="mn-tools__gain">Intensidade <input type="range" id="mn-gain" min="3" max="18" step="1" value="${gain}"></label>` : ''}
          <button class="btn-secondary" id="mn-card">📱 Card 4:5 (Instagram)</button>
        </div>
        <div class="hint" id="mn-min-note">${mineral ? '' : 'O filtro realça as cores reais do solo, que existem mas são fracas demais pra ver a olho.'}</div>`;
      tools.querySelector('#mn-min').addEventListener('click', () => {
        if (mineral) { removeMineral(); renderTools(); return; }
        const b = tools.querySelector('#mn-min'); b.disabled = true; b.textContent = 'Processando…';
        setTimeout(() => { renderTools(); applyMineral(); }, 30);
      });
      const g = tools.querySelector('#mn-gain');
      if (g) g.addEventListener('change', () => { gain = Number(g.value); applyMineral(); });
      tools.querySelector('#mn-card').addEventListener('click', async () => {
        const b = tools.querySelector('#mn-card'); b.disabled = true; b.textContent = 'Gerando…';
        try {
          const MM = window.MoonMineral;
          const cv = await MM.composite(baseNow(), svgNow(), sol && sol.imgW, sol && sol.imgH, 3000);
          let crop = null;
          if (sol) {
            const k = cv.width / sol.imgW;
            const size = Math.min(cv.width, cv.height, sol.r * k * 2.7);
            crop = {
              x: Math.max(0, Math.min(cv.width - size, sol.cx * k - size / 2)),
              y: Math.max(0, Math.min(cv.height - size, sol.cy * k - size / 2)),
              size,
            };
          }
          const facts = [`${nf(st.ageDays, 1)} dias de lunação`, `${nf(st.distKm)} km`, `⌀ ${nf(st.diamArcmin, 1)}′`];
          if (p.frames) facts.push(`${p.frames} quadros`);
          if (mineral && mineralColorful) facts.push('Lua mineral');
          const blob = await MM.card({
            source: cv, crop,
            kicker: ecl ? `Eclipse lunar ${L().ECL_KIND[ecl.kind]}` : (st.isSuper ? 'Superlua' : 'Lua'),
            title: `${st.phaseName} · ${nf(st.illum)}%`,
            subtitle: [fmtDate(meta.when, meta.known), meta.place ? meta.place.name : null].filter(Boolean).join(' · '),
            facts,
            footer: 'S30 Cosmic Companion',
          });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `lua-card-${new Date(p.captureDate).toISOString().slice(0, 10)}.jpg`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        } finally { b.disabled = false; b.textContent = '📱 Card 4:5 (Instagram)'; }
      });
    };
    if (tools && imgEl) renderTools();

    if (sol) render(); else run();
  }

  return { setPhotos, getPhotos: () => photos, renderHome, renderPhoto, phaseSvg };
})();
