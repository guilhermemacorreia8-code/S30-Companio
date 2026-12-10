/**
 * IssView - tela #/iss: próximos trânsitos da ISS/Tiangong na frente do Sol e da Lua,
 * com a faixa no mapa e pra onde ir.
 */
window.IssView = (function () {
  const RADIUS_KEY = 's30-iss-radius';
  const DIRS = ['Norte', 'Norte-nordeste', 'Nordeste', 'Leste-nordeste', 'Leste', 'Leste-sudeste', 'Sudeste', 'Sul-sudeste', 'Sul', 'Sul-sudoeste', 'Sudoeste', 'Oeste-sudoeste', 'Oeste', 'Oeste-noroeste', 'Noroeste', 'Norte-noroeste'];
  const dirName = (az) => DIRS[Math.round(az / 22.5) % 16];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const br = (x, d) => x.toFixed(d).replace('.', ',');
  const state = { events: null, key: null, error: null, open: {}, busy: false };
  let maps = [];

  function place() {
    const a = window.Locations && window.Locations.getActive();
    if (!a) return null;
    if (a.isGps) {
      const saved = a.nearId ? window.Locations.getAll().find((l) => l.id === a.nearId) : null;
      return { lat: a.lat, lon: a.lon, elevation: a.elevation != null ? a.elevation : saved && saved.elevation, name: saved ? saved.name : 'sua posição (GPS)' };
    }
    return a;
  }

  function ensureLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    return new Promise((res, rej) => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = window.MilkyWay.LEAFLET_CSS; document.head.appendChild(css);
      const s = document.createElement('script'); s.src = window.MilkyWay.LEAFLET_JS; s.onload = () => res(window.L); s.onerror = () => rej(new Error('mapa não carregou')); document.head.appendChild(s);
    });
  }

  function whenTxt(d) {
    return d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' }) + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function calEvent(e, inside) {
    const sun = e.body === 'Sun';
    const t = e.time.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const pt = `${e.best.lat.toFixed(5)},${e.best.lon.toFixed(5)}`;
    return {
      title: `🛰 ${e.station.name} na frente ${sun ? 'do Sol' : 'da Lua'} às ${t}`,
      start: new Date(e.time.getTime() - 15 * 60e3), end: new Date(e.time.getTime() + 5 * 60e3),
      location: inside ? '' : pt,
      details: [
        `Trânsito às ${t} (dura ${e.durationS ? br(e.durationS, 1) + ' s' : 'menos de 1 s'}).`,
        inside ? 'Passa onde você está.' : `Faixa a ${br(e.distKm, e.distKm < 10 ? 1 : 0)} km de você, para ${dirName(e.brg)}. Fique a menos de ${br(e.halfWidthKm, 1)} km da linha do meio. Ponto mais perto: ${pt}`,
        `${sun ? 'Sol' : 'Lua'} a ${Math.round(e.bodyAlt)}° de altura, para ${dirName(e.bodyAz)}.`,
        sun ? 'FILTRO SOLAR no S30 (obrigatório). Modo Sol.' : 'Modo Lua.',
        'Comece a gravar vídeo 1 minuto antes e pare 1 minuto depois.',
        'Abra o S30 Companion na véspera: a faixa é recalculada com a órbita mais nova e pode andar alguns km.',
      ].join('\n'),
    };
  }

  function cardHtml(e, i) {
    const sun = e.body === 'Sun';
    const inside = e.distKm <= e.halfWidthKm;
    const where = inside
      ? `<b>✅ Passa aí mesmo!</b> Você está dentro da faixa (${br(e.halfWidthKm * 2, 1)} km de largura). Quanto mais perto da linha do meio, mais central o trânsito.`
      : `<b>🚗 A faixa passa a ${br(e.distKm, e.distKm < 10 ? 1 : 0)} km de você, para ${dirName(e.brg)}.</b> Ela tem ${br(e.halfWidthKm * 2, 1)} km de largura: fique a menos de ${br(e.halfWidthKm, 1)} km da linha do meio.`;
    const age = e.tleAge > 2.5 ? `<div class="iss-warn">Previsão feita com ${Math.round(e.tleAge)} dias de antecedência: a faixa pode andar alguns km. Abra de novo na véspera — o app recalcula com a órbita mais nova.</div>` : '';
    const how = sun
      ? `<li><b>Filtro solar no S30</b> (obrigatório — nunca aponte pro Sol sem ele). Modo <b>Sol</b>.</li><li>Enquadre o Sol uns 5 min antes e foque nas manchas.</li><li>Comece a <b>gravar vídeo 1 minuto antes</b> (${e.time.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}) e pare 1 minuto depois. A passagem dura ${e.durationS ? br(e.durationS, 1) + ' s' : 'menos de 1 s'}: só o vídeo pega.</li><li>Acerte o relógio do celular pela internet.</li>`
      : `<li>Modo <b>Lua</b>, foco na borda e nas crateras.</li><li>Comece a <b>gravar vídeo 1 minuto antes</b> e pare 1 minuto depois. A passagem dura ${e.durationS ? br(e.durationS, 1) + ' s' : 'menos de 1 s'}.</li>${e.sunAlt != null && e.sunAlt > -3 ? '<li><b>É de dia:</b> a Lua fica clarinha no céu azul e o contraste é baixo. Ainda dá, mas o resultado é melhor nos trânsitos noturnos.</li>' : ''}<li>${e.moonIllum != null && e.moonIllum < 0.5 ? 'Lua pouco iluminada: a estação pode cruzar a parte escura e ficar invisível ali — vale mesmo assim pela parte clara.' : 'Lua bem iluminada: a silhueta da estação aparece escura na frente.'}</li>`;
    return `
      <div class="iss-card ${inside ? 'is-here' : ''}">
        <div class="iss-card__title">${sun ? '☀️' : '🌙'} ${esc(e.station.name)} na frente ${sun ? 'do Sol' : 'da Lua'}${!sun && e.moonIllum != null ? ` <span class="pv-muted">· Lua ${Math.round(e.moonIllum * 100)}% iluminada</span>` : ''}</div>
        <div class="iss-card__when">${esc(whenTxt(e.time))} · dura ${e.durationS ? br(e.durationS, 1) + ' s' : '<1 s'}</div>
        <div class="iss-card__row">${where}</div>
        <div class="iss-card__row pv-muted">${sun ? 'Sol' : 'Lua'} a ${Math.round(e.bodyAlt)}° de altura, para ${dirName(e.bodyAz)} · estação a ${Math.round(e.slantKm)} km de distância</div>
        ${age}
        <div class="iss-card__actions">
          <button class="btn-secondary pv-inline" data-iss-map="${i}">${state.open[i] ? 'Fechar mapa' : '🗺 Ver a faixa no mapa'}</button>
          <a class="btn-secondary pv-inline" href="https://www.google.com/maps/dir/?api=1&destination=${e.best.lat.toFixed(5)},${e.best.lon.toFixed(5)}" target="_blank" rel="noopener">Rota no Google Maps</a>
          ${window.GCal ? window.GCal.button(calEvent(e, inside), 'Agenda') : ''}
        </div>
        ${state.open[i] ? `<div class="iss-map" id="iss-map-${i}"></div>` : ''}
        <details class="ph-info"><summary>📱 Como fotografar</summary><ol class="ph-steps">${how}</ol></details>
      </div>`;
  }

  async function drawMap(e, i, pl) {
    const el = document.getElementById('iss-map-' + i);
    if (!el) return;
    const L = await ensureLeaflet();
    if (!el.isConnected) return;
    const map = L.map(el, { zoomControl: true });
    maps.push(map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', subdomains: 'abc' }).addTo(map);
    const tr = e.track;
    const left = []; const right = [];
    tr.forEach((p, k) => {
      const q = tr[Math.min(tr.length - 1, k + 1)]; const o = tr[Math.max(0, k - 1)];
      const b = window.IssTransit.bearing(o, q);
      left.push(window.IssTransit.offset(p, b - 90, e.halfWidthKm));
      right.push(window.IssTransit.offset(p, b + 90, e.halfWidthKm));
    });
    L.polygon(left.concat(right.reverse()).map((p) => [p.lat, p.lon]), { color: '#e8935a', weight: 1, fillOpacity: 0.25 }).addTo(map);
    L.polyline(tr.map((p) => [p.lat, p.lon]), { color: '#e8935a', weight: 2, dashArray: '6 6' }).addTo(map);
    L.circleMarker([pl.lat, pl.lon], { radius: 7, color: '#5ec8d8', fillOpacity: 0.9 }).addTo(map).bindTooltip('Você', { permanent: true, direction: 'right' });
    L.marker([e.best.lat, e.best.lon]).addTo(map).bindPopup(`Ponto da linha central mais perto de você<br>${esc(e.time.toLocaleTimeString('pt-BR'))}`);
    map.fitBounds(L.latLngBounds([[pl.lat, pl.lon], [e.best.lat, e.best.lon]]).pad(e.distKm < 3 ? 2.5 : 0.6), { maxZoom: 14 });
  }

  async function compute(pl, radius) {
    const key = pl.lat.toFixed(3) + ',' + pl.lon.toFixed(3) + ',' + radius + ',' + new Date().toISOString().slice(0, 13);
    if (state.key === key && state.events) return;
    state.busy = true; state.error = null;
    try {
      state.events = await window.IssTransit.search(pl, { days: 10, maxKm: radius });
      state.key = key; state.open = {};
    } catch (err) { state.error = err.message || String(err); state.events = null; }
    state.busy = false;
  }

  async function render(root) {
    maps.forEach((m) => { try { m.remove(); } catch (e) { /* já removido */ } }); maps = [];
    const pl = place();
    const radius = Number(localStorage.getItem(RADIUS_KEY)) || 50;
    const head = `
      <button class="detail-back" id="btn-back">← Voltar ao catálogo</button>
      <h1 class="detail-title__name" style="margin-bottom:6px;">🛰 Trânsitos da ISS</h1>
      <p class="ph-lead">Quando a Estação Espacial (ou a chinesa Tiangong) passa na frente do Sol ou da Lua, visto daqui. Dura menos de 1 segundo e só dá pra ver numa faixa de poucos km no chão — o app mostra pra onde ir.</p>`;
    if (!pl) {
      root.innerHTML = `<div class="detail-view ph-view">${head}<div class="panel"><p class="panel__note">Escolha um local ou ative o GPS no Plano da noite pra calcular.</p></div></div>`;
      wire(root, pl, radius);
      return;
    }
    const shell = (inner) => `<div class="detail-view ph-view">${head}
      <div class="pv-filters iss-radius"><span class="pv-muted">De ${esc(pl.name || 'você')} · até</span>${[10, 50, 100, 200].map((r) => `<button class="chip ${r === radius ? 'is-active' : ''}" data-iss-r="${r}">${r} km</button>`).join('')}<span class="pv-muted">· próximos 10 dias</span></div>
      ${inner}</div>`;
    if (!state.events || state.busy) {
      root.innerHTML = shell('<div class="panel"><p class="panel__note">🛰 Calculando as órbitas…</p></div>');
      wire(root, pl, radius);
      await compute(pl, radius);
      if (!root.isConnected || location.hash !== '#/iss') return;
    } else await compute(pl, radius);
    const ev = state.events || [];
    root.innerHTML = shell(state.error ? `<div class="panel"><p class="panel__note">${esc(state.error)}</p></div>` : ev.length
      ? `<div class="panel">${ev.map(cardHtml).join('')}</div>`
      : `<div class="panel"><p class="panel__note">Nenhum trânsito a menos de ${radius} km de você nos próximos 10 dias. ${radius < 200 ? 'Tente aumentar a distância — às vezes vale uma viagem curta.' : 'Eles são raros: volte daqui a alguns dias.'}</p></div>`);
    wire(root, pl, radius);
    ev.forEach((e, i) => { if (state.open[i]) drawMap(e, i, pl); });
  }

  function wire(root, pl, radius) {
    const back = root.querySelector('#btn-back');
    if (back) back.addEventListener('click', () => { location.hash = '#/'; });
    root.querySelectorAll('[data-iss-r]').forEach((b) => b.addEventListener('click', () => {
      localStorage.setItem(RADIUS_KEY, b.dataset.issR); state.events = null; render(root);
    }));
    root.querySelectorAll('[data-iss-map]').forEach((b) => b.addEventListener('click', () => {
      const i = b.dataset.issMap; state.open[i] = !state.open[i]; render(root);
    }));
  }

  return { render };
})();
