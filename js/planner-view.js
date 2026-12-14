/**
 * PlannerView - tela "Plano da noite" (rota #/plan).
 * Toda a astronomia fica em planner.js; aqui só estado da tela e HTML.
 */
window.PlannerView = (function () {
  const TYPE_LABEL = { nebulosa: 'Nebulosa', galaxia: 'Galáxia', aglomerado: 'Aglomerado', planeta: 'Planeta', paisagem: 'Paisagem', outro: 'Outro', cometa: 'Cometa', supernova: 'Supernova' };
  const VERDICT = {
    otimo: { label: 'Ótimo', cls: 'pv-v--otimo' },
    bom: { label: 'Bom', cls: 'pv-v--bom' },
    possivel: { label: 'Possível', cls: 'pv-v--possivel' },
    baixo: { label: 'Baixo demais', cls: 'pv-v--baixo' },
    nao: { label: 'Não sobe', cls: 'pv-v--nao' },
    fora: { label: 'Fora da janela', cls: 'pv-v--nao' },
  };
  const WEATHER = {
    limpo: { label: 'Céu limpo', icon: '✨' },
    parcial: { label: 'Parcialmente nublado', icon: '⛅' },
    nublado: { label: 'Nublado', icon: '☁️' },
  };

  // estado da tela (sobrevive a re-renderizações, não a recarregar a página)
  const state = {
    dayOffset: 0,
    gps: null,          // { lat, lon } da posição atual, se o usuário pediu
    useGps: false,
    minAlt: Number(localStorage.getItem('s30-plan-minalt')) || 30,
    type: 'all',
    showLow: false,
    showSuggestions: true,
  };
  let forecastToken = 0;
  let lastForecast = null; // { key, fc } da noite mostrada

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function hhmm(d) {
    return d ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
  }

  function duration(min) {
    const h = Math.floor(min / 60);
    const m = Math.round(min % 60);
    return h ? `${h}h${m ? String(m).padStart(2, '0') : ''}` : `${m} min`;
  }

  const VIEW_KEY = 's30-plan-view-';

  // pontos medidos em casa (azimute da esquerda → direita no sentido horário; altura mínima)
  const HOME_VIEWS = [
    { id: 'vp_janela_quarto', name: 'Janela do quarto', segments: [{ azFrom: 0, azTo: 40, altMin: 30, altMax: 90 }] },
    { id: 'vp_sacada', name: 'Sacada', segments: [{ azFrom: 330, azTo: 52, altMin: 40, altMax: 90 }] },
  ];
  const segTxt = (s) => `${s.azFrom}°→${s.azTo}°, altura ≥ ${s.altMin}°`;

  /** Ponto de observação escolhido pra este local (null = céu aberto). */
  function currentView(place) {
    if (!place || place.gps || !place.views || !place.views.length) return null;
    const id = localStorage.getItem(VIEW_KEY + place.id);
    return place.views.find((v) => v.id === id) || null;
  }

  function selectedDay() {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + state.dayOffset);
    return d;
  }

  function currentPlace() {
    // padrão: GPS do aparelho (perto de um local salvo, usa o nome e o Bortle dele)
    const active = window.Locations.getActive();
    if (active && active.isGps) {
      // dentro de um local salvo: usa ele inteiro (horizonte, pontos de observação), na posição do GPS
      const saved = active.nearId ? window.Locations.getAll().find((l) => l.id === active.nearId) : null;
      if (saved) return Object.assign({}, saved, { lat: active.lat, lon: active.lon, name: saved.name + ' (GPS)' });
      return Object.assign({}, active, { gps: true, name: 'Minha posição (GPS)' });
    }
    return active || null;
  }

  /**
   * @param {HTMLElement} root
   * @param {{allObjects, photosByObject, onOpenObject, onAddSuggestion, onManageLocations}} ctx
   */
  function render(root, ctx) {
    if (!window.Planner || !window.Planner.isReady()) {
      root.innerHTML = shell(`<div class="panel"><p class="panel__note">A biblioteca de astronomia não carregou. Ela é baixada no primeiro acesso com internet e depois fica guardada pra usar offline — conecte e recarregue a página.</p></div>`);
      wireBack(root);
      return;
    }

    const place = currentPlace();
    if (!place) {
      root.innerHTML = shell(`
        ${controlsHtml(null)}
        <div class="panel">
          <div class="panel__title">De onde você vai fotografar?</div>
          <p class="panel__note">${window.Locations.isGpsActive()
            ? (window.Locations.getGpsError() ? esc(window.Locations.getGpsError()) : '🛰 Pegando a posição do aparelho… (se o navegador perguntar, permita a localização)')
            : 'O plano depende da latitude. Cadastre um local (casa, sítio…) ou use a posição do aparelho.'}</p>
          <div class="pv-actions">
            <button class="btn-primary" data-pv="gps">📍 Usar minha posição</button>
            <button class="btn-secondary" data-pv="locations">Gerenciar locais</button>
          </div>
        </div>`);
      wire(root, ctx, null, []);
      return;
    }

    const day = selectedDay();
    const night = window.Planner.computeNight(day, place.lat, place.lon);
    if (night.error) {
      root.innerHTML = shell(`${controlsHtml(place)}<div class="panel"><p class="panel__note">${esc(night.error)}</p></div>`);
      wire(root, ctx, place, []);
      return;
    }

    const catalogIds = new Set(ctx.allObjects.map((o) => o.id));
    const candidates = ctx.allObjects
      .filter((o) => o.type !== 'paisagem' && window.Planner.hasCoords(o))
      .concat(state.showSuggestions ? window.Planner.SUGGESTIONS.filter((s) => !catalogIds.has(s.id)) : []);
    const noCoords = ctx.allObjects.filter((o) => o.type !== 'paisagem' && !window.Planner.hasCoords(o));

    const view = currentView(place);
    const events = window.SkyEvents ? window.SkyEvents.targets(day) : [];
    const evEvals = events.map((o) => window.Planner.evaluateTarget(o, night, state.minAlt, view)).filter(Boolean)
      .map((e) => Object.assign(e, { inCatalog: false, progress: {} }))
      .sort((a, b) => a.obj.magnitude - b.obj.magnitude);
    const evals = candidates
      .map((o) => window.Planner.evaluateTarget(o, night, state.minAlt, view))
      .filter(Boolean)
      .map((e) => Object.assign(e, { inCatalog: catalogIds.has(e.obj.id), progress: progressOf(e.obj, ctx.photosByObject) }))
      .sort((a, b) => b.score - a.score);

    const planIds = window.Planner.getPlan(day);
    const planned = planIds.map((id) => evals.concat(evEvals).find((e) => e.obj.id === id)).filter(Boolean);
    const schedule = window.Planner.buildSchedule(planned, night);

    const typed = evals.filter((e) => state.type === 'all' || e.obj.type === state.type);
    const visible = typed.filter((e) => state.showLow || (e.verdict !== 'baixo' && e.verdict !== 'nao' && e.verdict !== 'fora'));
    const hidden = typed.length - visible.length;

    const briefKey = [day.toDateString(), place.id || place.name || '', view ? view.name : '', state.minAlt, planIds.join(',')].join('|');
    root.innerHTML = shell(`
      ${controlsHtml(place)}
      ${nightHtml(night)}
      ${window.AIView ? window.AIView.briefingHtml(briefKey) : ''}
      ${scheduleHtml(schedule, night)}
      ${eventsHtml(evEvals, night, planIds)}
      <div class="panel">
        <div class="panel__title">Alvos da noite <span class="pv-muted">· acima de ${state.minAlt}° no escuro${view ? ' · pela ' + esc(view.name) : ''}</span></div>
        <div class="pv-filters">
          ${['all', 'nebulosa', 'galaxia', 'aglomerado', 'planeta'].map((t) => `<button class="chip ${state.type === t ? 'is-active' : ''}" data-pv-type="${t}">${t === 'all' ? 'Todos' : TYPE_LABEL[t]}</button>`).join('')}
          <label class="pv-check"><input type="checkbox" data-pv="suggestions" ${state.showSuggestions ? 'checked' : ''}> Sugestões do céu austral</label>
        </div>
        <div class="pv-list">
          ${visible.map((e) => targetRowHtml(e, night, planIds.includes(e.obj.id))).join('') || '<p class="panel__note">Nenhum alvo deste tipo sobe o bastante nesta noite.</p>'}
        </div>
        ${hidden ? `<button class="btn-secondary pv-more" data-pv="showlow">${state.showLow ? 'Esconder' : 'Mostrar'} os ${hidden} que ${view ? 'não passam pela ' + esc(view.name) + ' ou ficam baixos' : 'ficam baixos ou abaixo do horizonte'}</button>` : ''}
        ${noCoords.length ? `<p class="panel__note">${noCoords.length} alvo(s) do seu catálogo sem coordenadas não entram no plano: ${noCoords.slice(0, 6).map((o) => esc(o.commonName)).join(', ')}${noCoords.length > 6 ? '…' : ''}.</p>` : ''}
      </div>
    `);

    wire(root, ctx, place, evals, day);
    loadForecast(root, place, night);
    if (window.AIView) window.AIView.wireBriefing(root, briefKey, () => briefingData(place, night, view, schedule, typed, evEvals, planIds, day));
  }

  /** Os números da noite pro resumo da IA (só o que o app já calculou). */
  async function briefingData(place, night, view, schedule, evals, evEvals, planIds, day) {
    const nk = place.lat + ',' + place.lon + '|' + (night.darkStart ? night.darkStart.getTime() : '');
    let fc = lastForecast && lastForecast.key === nk ? lastForecast.fc : null;
    if (!fc) { try { fc = window.Planner.forecastForNight(await window.Planner.fetchForecast(place.lat, place.lon), night); } catch (e) { fc = null; } }
    const m = night.moon;
    const winOf = (e) => (e.usableMinutes ? `${hhmm(e.firstUsable)}–${hhmm(new Date(Math.min(night.darkEnd.getTime(), e.lastUsable.getTime() + window.Planner.STEP_MIN * 60e3)))}` : null);
    const target = (e) => {
      const o = e.obj; const p = e.progress || {};
      const t = { nome: o.commonName, catalogo: o.catalog, tipo: TYPE_LABEL[o.type] || o.type, avaliacaoDoApp: VERDICT[e.verdict] ? VERDICT[e.verdict].label : e.verdict, janelaUtil: winOf(e), minutosUteis: e.usableMinutes || 0, alturaMaxGraus: e.maxAlt, noRoteiro: planIds.includes(o.id) };
      if (e.moonSep != null && m.illumination >= 15) { t.distanciaDaLuaGraus = e.moonSep; t.impactoDaLua0a1 = Math.round((e.moonImpact || 0) * 100) / 100; }
      if (e.inCatalog) t.progresso = p.sessions ? (p.targetMinutes ? `${p.minutes} de ${p.targetMinutes} min` : `${p.sessions} sessões`) : 'nunca fotografado';
      else if (!o.event) t.sugestaoForaDoCatalogo = true;
      if (o.event) t.evento = o.note;
      return t;
    };
    return {
      data: day.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }),
      local: { nome: place.name || 'posição atual', bortle: place.bortle || null, pontoDeObservacao: view ? view.name : null, alturaMinimaGraus: state.minAlt },
      noite: {
        porDoSol: hhmm(night.sunset), escuro: `${hhmm(night.darkStart)} → ${hhmm(night.darkEnd)}`, tipoDeEscuro: night.darkKind, minutosDeEscuro: night.darkMinutes, minutosDeEscuroSemLua: m.freeDarkMinutes,
        lua: { iluminacaoPct: m.illumination, fase: m.phaseName, nasce: m.rise ? hhmm(m.rise) : null, sePoe: m.set ? hhmm(m.set) : null, noCeuANoiteToda: !m.rise && !m.set ? !!m.upAtStart : false },
      },
      previsao: fc ? {
        resumo: WEATHER[fc.verdict] ? WEATHER[fc.verdict].label : fc.verdict, nuvensMediaPct: fc.cloud, horasDeCeuAberto: fc.clearHours,
        chuvaMaxPct: fc.rainMax, riscoDeOrvalho: !!fc.dewRisk, ventoMaxKmh: fc.windMax,
        seeing1a5: fc.seeing, transparencia1a5: fc.transp, nuvensAltasPct: fc.high, aerossois: fc.aod,
        horaAHora: fc.hours.map((h) => `${h.date.getHours()}h: nuvens ${h.cloud}% (baixas ${h.low}%, altas ${h.high}%), chuva ${h.rain}%`),
      } : 'sem previsão de tempo (sem internet ou noite distante)',
      roteiroMarcado: schedule.map((s) => ({ alvo: s.eval.obj.commonName, horario: s.start ? `${hhmm(s.start)}–${hhmm(s.end)}` : 'sem horário útil' })),
      alvos: evals.filter((e) => e.verdict !== 'nao' && e.verdict !== 'fora').slice(0, 16).map(target),
      eventosDoMomento: evEvals.slice(0, 4).map(target),
    };
  }

  function shell(inner) {
    return `
      <div class="detail-view planner-view">
        <button class="detail-back" id="btn-back">← Voltar ao catálogo</button>
        <h1 class="detail-title__name" style="margin-bottom:14px;">🔭 Plano da noite</h1>
        ${inner}
      </div>`;
  }

  function controlsHtml(place) {
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date();
      d.setDate(d.getDate() + i);
      const label = i === 0 ? 'Hoje' : i === 1 ? 'Amanhã' : d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit' });
      days.push(`<button class="chip ${state.dayOffset === i ? 'is-active' : ''}" data-pv-day="${i}">${esc(label)}</button>`);
    }
    const locations = window.Locations.getAll();
    const activeId = window.Locations.getActiveId();
    return `
      <div class="pv-controls">
        <div class="pv-days">${days.join('')}</div>
        <div class="pv-row">
          <select class="search-input pv-select" data-pv="place">
            ${locations.map((l) => `<option value="${esc(l.id)}" ${l.id === activeId ? 'selected' : ''}>📍 ${esc(l.name)}</option>`).join('')}
            ${!locations.length ? '<option value="" selected>Nenhum local salvo</option>' : ''}
            <option value="__gps" ${activeId === window.Locations.GPS_ID ? 'selected' : ''}>🛰 Minha posição agora (GPS)</option>
          </select>
          <select class="search-input pv-select pv-select--small" data-pv="minalt" title="Altitude mínima">
            ${[20, 25, 30, 40].map((a) => `<option value="${a}" ${state.minAlt === a ? 'selected' : ''}>mín. ${a}°</option>`).join('')}
          </select>
        </div>
        ${place ? viewChipsHtml(place) : ''}
        ${place && place.gps && !place.nearId ? `<div class="pv-gps-note">Posição: ${place.lat.toFixed(3)}°, ${place.lon.toFixed(3)}° <button class="btn-secondary pv-inline" data-pv="savegps">Salvar como local</button></div>` : ''}
      </div>`;
  }

  function viewChipsHtml(place) {
    const views = place.gps ? [] : (place.views || []);
    const active = currentView(place);
    const missing = HOME_VIEWS.filter((h) => !views.some((v) => v.id === h.id || v.name.trim().toLowerCase() === h.name.toLowerCase()));
    return `
      <div class="pv-days pv-views">
        <span class="pv-views__label">Fotografar de:</span>
        <button class="chip ${!active ? 'is-active' : ''}" data-pv-view="">🌌 Céu livre</button>
        ${views.map((v) => `<button class="chip ${active && active.id === v.id ? 'is-active' : ''}" data-pv-view="${esc(v.id)}" title="${esc((v.segments || []).map(segTxt).join(' + '))}">${/sacada/i.test(v.name) ? '🏙' : /janela/i.test(v.name) ? '🪟' : '🏠'} ${esc(v.name)}</button>`).join('')}
        <button class="chip" data-pv="viewpoints">${views.length ? '⚙ Pontos' : '+ Outro ponto'}</button>
      </div>
      ${active ? `<div class="pv-view-note">Só entram alvos e horários dentro de: ${esc(active.segments.map(segTxt).join(' + '))}.</div>` : ''}
      ${missing.length ? `
        <div class="pv-view-offer">
          <span>${place.gps ? 'Pra usar a janela e a sacada, este lugar precisa ser salvo como local (ex.: Casa).' : 'Criar os seus pontos de casa?'}
            ${missing.map((h) => `<strong>${esc(h.name)}</strong> (${esc(h.segments.map(segTxt).join(' + '))})`).join(' e ')}</span>
          <button class="btn-primary pv-inline" data-pv="homeviews">${place.gps ? 'Salvar como Casa e criar' : 'Criar'}</button>
        </div>` : ''}`;
  }

  function nightHtml(night) {
    const m = night.moon;
    const moonLine = m.illumination < 5
      ? 'Lua nova — céu escuro a noite toda'
      : `${m.phaseName}, ${m.illumination}% iluminada` +
        (m.rise ? ` · nasce ${hhmm(m.rise)}` : '') + (m.set ? ` · se põe ${hhmm(m.set)}` : '') +
        (!m.rise && !m.set ? (m.upAtStart ? ' · no céu a noite toda' : ' · abaixo do horizonte a noite toda') : '');
    const darkLabel = night.darkKind === 'astronomical' ? 'Noite astronômica' : night.darkKind === 'nautical' ? 'Escuro (náutico — não fica 100% escuro)' : 'Sem noite escura';
    return `
      <div class="panel pv-night">
        <div class="pv-night__grid">
          <div class="pv-stat"><span class="pv-stat__label">Pôr do sol</span><span class="pv-stat__value">${hhmm(night.sunset)}</span></div>
          <div class="pv-stat pv-stat--main"><span class="pv-stat__label">${darkLabel}</span><span class="pv-stat__value">${hhmm(night.darkStart)} → ${hhmm(night.darkEnd)}</span><span class="pv-stat__sub">${duration(night.darkMinutes)} de escuro</span></div>
          <div class="pv-stat"><span class="pv-stat__label">Nascer do sol</span><span class="pv-stat__value">${hhmm(night.sunrise)}</span></div>
          <div class="pv-stat"><span class="pv-stat__label">Escuro sem Lua</span><span class="pv-stat__value">${duration(m.freeDarkMinutes)}</span></div>
        </div>
        <div class="pv-moon">${moonIcon(m)} ${esc(moonLine)}</div>
        <div id="pv-weather" class="pv-weather"><span class="pv-muted">Buscando previsão de nuvens…</span></div>
      </div>`;
  }

  function moonIcon(m) {
    if (m.illumination < 5) return '🌑';
    if (m.illumination > 95) return '🌕';
    if (m.illumination < 40) return m.waxing ? '🌒' : '🌘';
    if (m.illumination < 60) return m.waxing ? '🌓' : '🌗';
    return m.waxing ? '🌔' : '🌖';
  }

  const QLABEL = { 1: 'péssimo', 2: 'ruim', 3: 'médio', 4: 'bom', 5: 'excelente' };
  function skyQualityHtml(fc) {
    if (fc.seeing == null && fc.transp == null) return '';
    const parts = [];
    if (fc.seeing != null) {
      const why = fc.jet != null ? (fc.jet > 120 ? `corrente de jato forte (${Math.round(fc.jet)} km/h lá em cima)` : fc.jet > 70 ? `vento moderado em altitude (${Math.round(fc.jet)} km/h)` : 'ar calmo em altitude') : '';
      const use = fc.seeing >= 4 ? 'ótimo pra detalhes na Lua, no Sol e nos planetas' : fc.seeing === 3 ? 'detalhes finos da Lua e dos planetas ficam um pouco tremidos' : 'Lua, Sol e planetas vão tremer: noite melhor pra céu profundo';
      parts.push(`<div><span class="pv-q-dot q${fc.seeing}"></span><b>Seeing ${QLABEL[fc.seeing]}</b> <span class="pv-muted">· ${why} · ${use}</span></div>`);
    }
    if (fc.transp != null) {
      const why = fc.aod != null && fc.aod >= 0.3 ? `fumaça/poeira no ar (AOD ${fc.aod.toFixed(2).replace('.', ',')})` : fc.high > 20 ? 'nuvens altas finas (cirros)' : fc.aod != null ? `ar limpo (AOD ${fc.aod.toFixed(2).replace('.', ',')})` : '';
      const use = fc.transp >= 4 ? 'céu profundo rende: nebulosas e galáxias com bom contraste' : fc.transp === 3 ? 'céu profundo ok, mas objetos fracos perdem contraste' : 'céu leitoso: prefira Lua, planetas e aglomerados brilhantes';
      parts.push(`<div><span class="pv-q-dot q${fc.transp}"></span><b>Transparência ${QLABEL[fc.transp]}</b> <span class="pv-muted">· ${why} · ${use}</span></div>`);
    } else parts.push('<div class="pv-muted">Transparência: a previsão de fumaça/poeira só alcança ~5 dias.</div>');
    return `<div class="pv-sky-q">${parts.join('')}<div class="pv-credit">Nas barrinhas: 1º ponto = seeing, 2º = transparência (verde bom → vermelho ruim). Estimativa a partir do vento em altitude e dos aerossóis do Open-Meteo. No S30 (≈4″ por pixel) o seeing quase não muda o céu profundo.</div></div>`;
  }

  function weatherHtml(fc) {
    if (!fc) return '<span class="pv-muted">Previsão de nuvens só vai até ~16 dias à frente.</span>';
    const w = WEATHER[fc.verdict];
    const cells = fc.hours.map((h) => {
      const c = h.cloud == null ? 0 : h.cloud;
      const tone = c < 20 ? 'clear' : c < 50 ? 'part' : 'cloud';
      const q = (v, what) => (v == null ? '<i class="q0"></i>' : `<i class="q${v}" title="${what}: ${QLABEL[v]}"></i>`);
      return `<div class="pv-hour pv-hour--${tone}" title="${hhmm(h.date)} · nuvens ${c}% (baixas ${h.low}%, médias ${h.mid}%, altas ${h.high}%) · chuva ${h.rain}% · umidade ${h.humidity}%${h.jet != null ? ' · jato ' + Math.round(h.jet) + ' km/h' : ''}${h.aod != null ? ' · AOD ' + h.aod.toFixed(2) : ''}">
        <span class="pv-hour__pct">${c}%</span><span class="pv-hour__q">${q(h.seeing, 'seeing')}${q(h.transp, 'transparência')}</span><span class="pv-hour__time">${h.date.getHours()}h</span></div>`;
    }).join('');
    const notes = [];
    if (fc.rainMax >= 40) notes.push(`🌧 chance de chuva até ${fc.rainMax}%`);
    if (fc.dewRisk) notes.push('💧 risco de orvalho na lente');
    if (fc.windMax >= 25) notes.push(`💨 vento até ${fc.windMax} km/h`);
    if (fc.stale) notes.push('previsão guardada (sem internet agora)');
    return `
      <div class="pv-weather__head"><strong>${w.icon} ${w.label}</strong> <span class="pv-muted">· ${fc.cloud}% de nuvens em média no escuro · ${fc.clearHours}h com céu aberto</span></div>
      <div class="pv-hours">${cells}</div>
      ${skyQualityHtml(fc)}
      ${notes.length ? `<div class="pv-weather__notes">${notes.join(' · ')}</div>` : ''}
      <div class="pv-credit">Previsão: Open-Meteo</div>`;
  }

  async function loadForecast(root, place, night) {
    const token = ++forecastToken;
    const el = () => root.querySelector('#pv-weather');
    if (navigator.onLine === false && !localStorage.getItem('s30-forecast-cache2')) {
      if (el()) el().innerHTML = '<span class="pv-muted">Sem internet — previsão de nuvens indisponível.</span>';
      return;
    }
    try {
      const hourly = await window.Planner.fetchForecast(place.lat, place.lon);
      if (token !== forecastToken || !el()) return;
      const fc = window.Planner.forecastForNight(hourly, night);
      lastForecast = { key: place.lat + ',' + place.lon + '|' + (night.darkStart ? night.darkStart.getTime() : ''), fc };
      el().innerHTML = weatherHtml(fc);
    } catch (e) {
      if (token !== forecastToken || !el()) return;
      el().innerHTML = '<span class="pv-muted">Não consegui buscar a previsão de nuvens agora.</span>';
    }
  }

  function calSession(schedule, night) {
    const timed = schedule.filter((s) => s.start);
    if (!window.GCal || !timed.length) return '';
    const start = timed.reduce((a, s) => (s.start < a ? s.start : a), timed[0].start);
    const end = timed.reduce((a, s) => (s.end > a ? s.end : a), timed[0].end);
    const names = timed.map((s) => s.eval.obj.commonName);
    const place = window.Locations && window.Locations.getActive ? window.Locations.getActive() : null;
    return window.GCal.button({
      title: `🔭 Astrofoto: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ' +' + (names.length - 3) : ''}`,
      start: new Date(start.getTime() - 20 * 60e3), end,
      location: place && place.name ? place.name : '',
      details: ['Roteiro da noite (S30 Companion):', ...timed.map((s) => `${hhmm(s.start)}–${hhmm(s.end)}  ${s.eval.obj.commonName}`), '', `Escuro astronômico: ${hhmm(night.darkStart)} → ${hhmm(night.darkEnd)}.`, 'Monte o S30 uns 20 min antes. Abra o app pra ver a previsão de nuvens e seeing.'].join('\n'),
    }, 'Agenda');
  }

  function scheduleHtml(schedule, night) {
    if (!schedule.length) {
      return `<div class="panel pv-schedule"><div class="panel__title">Roteiro da noite</div>
        <p class="panel__note">Marque ☆ nos alvos abaixo e o app monta a ordem: começa pelo que se põe primeiro e divide o tempo de escuro entre eles.</p></div>`;
    }
    const total = night.darkEnd - night.darkStart;
    const pos = (d) => Math.max(0, Math.min(100, ((d - night.darkStart) / total) * 100));
    return `
      <div class="panel pv-schedule">
        <div class="panel__title pv-sched-head">Roteiro da noite ${calSession(schedule, night)}</div>
        <div class="pv-timeline">
          ${schedule.filter((s) => s.start).map((s, i) => `<div class="pv-timeline__block pv-tl-${i % 5}" style="left:${pos(s.start)}%;width:${Math.max(1.5, pos(s.end) - pos(s.start))}%" title="${esc(s.eval.obj.commonName)} ${hhmm(s.start)}–${hhmm(s.end)}"></div>`).join('')}
        </div>
        <div class="pv-timeline__axis"><span>${hhmm(night.darkStart)}</span><span>${hhmm(night.darkEnd)}</span></div>
        <ol class="pv-steps">
          ${schedule.map((s, i) => `
            <li class="pv-step">
              <span class="pv-step__dot ${s.start ? 'pv-tl-' + (i % 5) : ''}"></span>
              <span class="pv-step__time">${s.start ? `${hhmm(s.start)} – ${hhmm(s.end)}` : 'sem horário'}</span>
              <span class="pv-step__name">${esc(s.eval.obj.commonName)}</span>
              <span class="pv-step__dur">${s.start ? duration(s.minutes) : s.eval.verdict === 'fora' ? 'não passa por este ponto' : 'não fica acima do mínimo no escuro'}</span>
              <button class="pv-icon" data-pv-plan="${esc(s.eval.obj.id)}" title="Tirar do plano">✕</button>
            </li>`).join('')}
        </ol>
      </div>`;
  }

  function sparkline(e, night) {
    const W = 150; const H = 38;
    const n = night.samples.length - 1 || 1;
    const x = (i) => (i / n) * W;
    const y = (alt) => H - (Math.max(0, alt) / 90) * H;
    const darkA = night.samples.findIndex((s) => s.dark);
    let darkB = -1;
    night.samples.forEach((s, i) => { if (s.dark) darkB = i; });
    const path = e.alts.map((a, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(a).toFixed(1)}`).join(' ');
    const moonSegs = [];
    let segStart = null;
    night.samples.forEach((s, i) => {
      const up = s.moonAlt > 0 && night.moon.illumination >= 5;
      if (up && segStart == null) segStart = i;
      if ((!up || i === n) && segStart != null) { moonSegs.push([segStart, up ? i : i - 1]); segStart = null; }
    });
    return `<svg class="pv-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      ${darkA >= 0 ? `<rect x="${x(darkA)}" y="0" width="${x(darkB) - x(darkA)}" height="${H}" class="pv-spark__dark"/>` : ''}
      <line x1="0" x2="${W}" y1="${y(state.minAlt)}" y2="${y(state.minAlt)}" class="pv-spark__min"/>
      ${moonSegs.map(([a, b]) => `<line x1="${x(a)}" x2="${x(b)}" y1="${H - 1}" y2="${H - 1}" class="pv-spark__moon"/>`).join('')}
      <path d="${path}" class="pv-spark__line ${e.inView && e.inView.some((v) => !v) ? 'pv-spark__line--dim' : ''}"/>
      ${e.inView && e.inView.some((v) => !v) ? `<path d="${visiblePath(e, x, y)}" class="pv-spark__line pv-spark__line--view"/>` : ''}
    </svg>`;
  }

  /** Só os pedaços da curva em que o alvo está dentro da janela (e acima do mínimo). */
  function visiblePath(e, x, y) {
    let d = '';
    let pen = false;
    e.alts.forEach((a, i) => {
      const ok = e.inView[i] && a >= state.minAlt;
      if (ok) { d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(a).toFixed(1)} `; pen = true; } else pen = false;
    });
    return d || 'M0,0';
  }

  function progressOf(obj, photosByObject) {
    const photos = (photosByObject[obj.id] || []).filter((p) => !p.isDetail);
    const seconds = photos.reduce((a, p) => a + (p.exposureSeconds || 0), 0);
    const target = window.Catalog.getExposureTarget(obj);
    return { sessions: photos.length, minutes: Math.round(seconds / 60), targetMinutes: target.targetMinutes };
  }

  function eventsHtml(list, night, planIds) {
    if (!list.length) return '';
    const ok = list.filter((e) => e.verdict !== 'baixo' && e.verdict !== 'nao' && e.verdict !== 'fora');
    const rest = list.filter((e) => !ok.includes(e));
    return `
      <div class="panel">
        <div class="panel__title">☄️ Novidades no céu <span class="pv-muted">· cometas e supernovas de agora, atualizados todo dia</span></div>
        ${ok.length ? ok.map((e) => targetRowHtml(e, night, planIds.includes(e.obj.id))).join('') : `<p class="panel__note">Nenhum cometa ou supernova ao alcance do S30 fica bom hoje acima de ${state.minAlt}° no seu céu.</p>`}
        ${rest.length ? `<details class="pv-ev-more"><summary>Fora de alcance hoje (${rest.length})</summary>${rest.map((e) => targetRowHtml(e, night, planIds.includes(e.obj.id))).join('')}</details>` : ''}
      </div>`;
  }

  function targetRowHtml(e, night, inPlan) {
    const v = VERDICT[e.verdict];
    const o = e.obj;
    const facts = [];
    if (e.isPlanet) facts.push(`máx. ${e.maxAlt}° às ${hhmm(e.maxAt)}`);
    else if (e.usableMinutes) facts.push(`${hhmm(e.firstUsable)}–${hhmm(new Date(Math.min(night.darkEnd.getTime(), e.lastUsable.getTime() + window.Planner.STEP_MIN * 60e3)))} · ${duration(e.usableMinutes)}`, `máx. ${e.maxAlt}°`);
    else facts.push(`máx. ${e.maxAlt}°`);
    if (e.moonSep != null && night.moon.illumination >= 15) facts.push(`Lua a ${e.moonSep}°${e.moonImpact > 0.3 ? ' ⚠' : ''}`);
    const p = e.progress;
    let progress = '';
    if (e.inCatalog && p.sessions) {
      progress = p.targetMinutes
        ? `${p.minutes}/${p.targetMinutes} min ${p.minutes >= p.targetMinutes ? '✓' : ''}`
        : `${p.sessions} ${p.sessions === 1 ? 'sessão' : 'sessões'}`;
    } else if (e.inCatalog) progress = 'nunca fotografado';
    return `
      <div class="pv-target ${inPlan ? 'is-planned' : ''}">
        <button class="pv-star" data-pv-plan="${esc(o.id)}" title="${inPlan ? 'Tirar do plano' : 'Pôr no plano'}">${inPlan ? '★' : '☆'}</button>
        <div class="pv-target__main" ${e.inCatalog ? `data-pv-open="${esc(o.id)}"` : ''}>
          <div class="pv-target__name">${esc(o.commonName)} <span class="pv-muted">${o.catalog && o.catalog !== '—' && !String(o.commonName).includes(o.catalog) ? esc(o.catalog) + ' · ' : ''}${o.id === 'LUA' || o.id === 'SOL' || o.event ? '' : TYPE_LABEL[o.type] || ''}</span></div>
          <div class="pv-target__facts">${facts.map(esc).join(' · ')}</div>
          ${o.event ? `<div class="pv-target__note">${esc(o.note)}</div>` : ''}
          ${progress ? `<div class="pv-target__progress">${esc(progress)}</div>` : ''}
        </div>
        ${sparkline(e, night)}
        <div class="pv-target__side">
          <span class="pv-v ${v.cls}">${v.label}</span>
          ${e.inCatalog || o.event ? '' : `<button class="btn-secondary pv-inline" data-pv-add="${esc(o.id)}">+ catálogo</button>`}
        </div>
      </div>`;
  }

  function wireBack(root) {
    const b = root.querySelector('#btn-back');
    if (b) b.addEventListener('click', () => { location.hash = '#/'; });
  }

  function wire(root, ctx, place, evals, day) {
    wireBack(root);
    const rerender = () => render(root, ctx);

    root.querySelectorAll('[data-pv-day]').forEach((b) => b.addEventListener('click', () => {
      state.dayOffset = Number(b.dataset.pvDay);
      rerender();
    }));
    root.querySelectorAll('[data-pv-type]').forEach((b) => b.addEventListener('click', () => {
      state.type = b.dataset.pvType;
      rerender();
    }));

    const placeSel = root.querySelector('[data-pv="place"]');
    if (placeSel) placeSel.addEventListener('change', () => {
      if (placeSel.value === '__gps') { askGps(rerender); return; }
      if (!placeSel.value) return;
      window.Locations.setActive(placeSel.value);
      if (ctx.onLocationChanged) ctx.onLocationChanged();
      rerender();
    });

    root.querySelectorAll('[data-pv-view]').forEach((b) => b.addEventListener('click', () => {
      if (!place || place.gps) return;
      if (b.dataset.pvView) localStorage.setItem(VIEW_KEY + place.id, b.dataset.pvView);
      else localStorage.removeItem(VIEW_KEY + place.id);
      rerender();
    }));
    const hv = root.querySelector('[data-pv="homeviews"]');
    if (hv) hv.addEventListener('click', () => {
      let id = place.id;
      if (place.gps) {
        const name = prompt('Nome deste local:', 'Casa');
        if (!name || !name.trim()) return;
        const here = window.Locations.gpsLocation();
        if (!here) return;
        // continua no GPS: com o local salvo a menos de 10 km, o plano passa a usar ele (e os pontos)
        window.Locations.add({ name: name.trim(), lat: here.lat, lon: here.lon });
        const saved = window.Locations.getAll().filter((l) => l.name === name.trim()).pop();
        if (!saved) return;
        id = saved.id;
      }
      const loc = window.Locations.getAll().find((l) => l.id === id);
      if (!loc) return;
      const views = (loc.views || []).slice();
      HOME_VIEWS.forEach((h) => { if (!views.some((v) => v.id === h.id || v.name.trim().toLowerCase() === h.name.toLowerCase())) views.push(JSON.parse(JSON.stringify(h))); });
      window.Locations.update(id, { views });
      if (ctx.onViewsSaved) ctx.onViewsSaved(); else if (ctx.onLocationChanged) ctx.onLocationChanged();
      rerender();
    });
    const vpBtn = root.querySelector('[data-pv="viewpoints"]');
    if (vpBtn) vpBtn.addEventListener('click', () => { location.hash = '#/viewpoints'; });

    const minAlt = root.querySelector('[data-pv="minalt"]');
    if (minAlt) minAlt.addEventListener('change', () => {
      state.minAlt = Number(minAlt.value);
      localStorage.setItem('s30-plan-minalt', String(state.minAlt));
      rerender();
    });

    const gpsBtn = root.querySelector('[data-pv="gps"]');
    if (gpsBtn) gpsBtn.addEventListener('click', () => askGps(rerender));
    const locBtn = root.querySelector('[data-pv="locations"]');
    if (locBtn) locBtn.addEventListener('click', () => ctx.onManageLocations());

    const saveGps = root.querySelector('[data-pv="savegps"]');
    if (saveGps) saveGps.addEventListener('click', () => {
      const name = prompt('Nome do local (ex.: Sítio, Casa da praia):');
      if (!name || !name.trim()) return;
      const b = prompt('Qualidade do céu aqui, de 1 (muito escuro) a 9 (centro de cidade grande):', '4');
      const here = window.Locations.gpsLocation();
      if (!here) return;
      // continua no GPS: como o local salvo fica a menos de 10 km, o GPS passa a usar o nome e o Bortle dele
      window.Locations.add({ name, lat: here.lat, lon: here.lon, bortle: window.Integration.clampBortle(b) || undefined });
      if (ctx.onLocationChanged) ctx.onLocationChanged();
      rerender();
    });

    const sug = root.querySelector('[data-pv="suggestions"]');
    if (sug) sug.addEventListener('change', () => { state.showSuggestions = sug.checked; rerender(); });
    const low = root.querySelector('[data-pv="showlow"]');
    if (low) low.addEventListener('click', () => { state.showLow = !state.showLow; rerender(); });

    root.querySelectorAll('[data-pv-plan]').forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.pvPlan;
      const ids = window.Planner.getPlan(day);
      const next = ids.includes(id) ? ids.filter((x) => x !== id) : ids.concat(id);
      window.Planner.setPlan(day, next);
      rerender();
    }));

    root.querySelectorAll('[data-pv-open]').forEach((el) => el.addEventListener('click', () => ctx.onOpenObject(el.dataset.pvOpen)));

    root.querySelectorAll('[data-pv-add]').forEach((b) => b.addEventListener('click', async () => {
      const s = window.Planner.SUGGESTIONS.find((x) => x.id === b.dataset.pvAdd);
      if (!s) return;
      b.disabled = true;
      await ctx.onAddSuggestion(s); // o app redesenha a tela com o catálogo atualizado
    }));
  }

  function askGps(rerender) {
    window.Locations.setActive(window.Locations.GPS_ID);
    window.Locations.refreshGps(0).then(() => {
      const err = window.Locations.getGpsError();
      if (err && !window.Locations.gpsLocation()) alert(err);
      rerender();
    });
  }

  return { render };
})();
