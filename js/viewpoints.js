/**
 * ViewpointsView - "Pontos de observação" de um local (rota #/viewpoints).
 *
 * Um ponto (ex.: Janela do quarto) é o pedaço de céu que se vê dali, em trechos:
 *   { azFrom, azTo, altMin, altMax }  — azimute da borda esquerda → direita
 *   (sentido horário, 0°=N, 90°=L, 180°=S, 270°=O) e altura da base ao topo.
 * Os pontos ficam dentro do local (Locations) e sincronizam junto com a lista.
 *
 * Duas formas de medir:
 *  - S30: aponta o telescópio pra cada borda e copia Alt/Az do app da Seestar.
 *  - Celular: bússola + inclinação (DeviceOrientation), com correção da bússola
 *    (declinação magnética) e calibração opcional apontando pra Lua.
 */
window.ViewpointsView = (function () {
  const DECL_KEY = 's30-compass-correction';
  const EMPTY_SEGMENT = () => ({ azFrom: 90, azTo: 180, altMin: 15, altMax: 60 });

  let draft = null;       // cópia em edição dos pontos do local
  let draftLocId = null;
  let dirty = false;

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function compassLabel(az) {
    const names = ['N', 'NNE', 'NE', 'ENE', 'L', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
    return names[Math.round((((az % 360) + 360) % 360) / 22.5) % 16];
  }

  function newId() {
    return 'vp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  // ---------- tela ----------

  function render(root, ctx) {
    stopSensor();
    const locations = window.Locations.getAll();
    let loc = window.Locations.getActive() || locations[0] || null;
    // GPS não guarda pontos: edita o local salvo mais próximo
    if (loc && loc.isGps) loc = (loc.nearId && locations.find((l) => l.id === loc.nearId)) || null;
    if (!loc) {
      root.innerHTML = `
        <div class="detail-view planner-view">
          <button class="detail-back" id="btn-back">← Voltar ao plano</button>
          <h1 class="detail-title__name">📐 Pontos de observação</h1>
          <div class="panel"><p class="panel__note">Primeiro cadastre o local (ex.: Casa) com latitude e longitude. Depois você cria os pontos dele: janela do quarto, sacada…</p>
          <button class="btn-primary" id="vp-manage">Gerenciar locais</button></div>
        </div>`;
      root.querySelector('#btn-back').addEventListener('click', () => ctx.onDone());
      root.querySelector('#vp-manage').addEventListener('click', () => ctx.onManageLocations());
      return;
    }
    if (draftLocId !== loc.id || !draft) {
      draft = JSON.parse(JSON.stringify(loc.views || []));
      draftLocId = loc.id;
      dirty = false;
    }

    root.innerHTML = `
      <div class="detail-view planner-view">
        <button class="detail-back" id="btn-back">← Voltar ao plano</button>
        <h1 class="detail-title__name" style="margin-bottom:6px;">📐 Pontos de observação</h1>
        <p class="pv-muted" style="margin:0 0 14px;">O pedaço de céu que você enxerga de cada lugar onde põe o S30. O Plano da noite filtra os alvos por ele.</p>

        <div class="pv-row" style="margin-bottom:14px;">
          <select class="search-input pv-select" id="vp-location">
            ${locations.map((l) => `<option value="${esc(l.id)}" ${l.id === loc.id ? 'selected' : ''}>📍 ${esc(l.name)}</option>`).join('')}
          </select>
        </div>

        <details class="panel vp-help" ${draft.length ? '' : 'open'}>
          <summary class="panel__title" style="cursor:pointer;margin:0;">Como medir (S30 ou celular)</summary>
          <div class="vp-help__body">
            <p><strong>Os 4 números de cada trecho</strong>, olhando pra fora da janela a partir de onde o S30 fica:</p>
            <ul>
              <li><strong>Esquerda / Direita</strong> — direção (azimute) da borda esquerda e da direita. 0° = Norte, 90° = Leste, 180° = Sul, 270° = Oeste.</li>
              <li><strong>Base</strong> — altura (graus acima do horizonte) do que tapa embaixo: prédio da frente, telhado, parapeito.</li>
              <li><strong>Topo</strong> — altura onde o céu acaba em cima: teto da sacada, parte de cima da janela. Sem nada em cima, use 90.</li>
            </ul>
            <p><strong>🔭 Pelo S30 (mais preciso):</strong> com o S30 no lugar de sempre e já alinhado, mova-o pelas setas do app da Seestar até cada borda e copie os números de <em>Az</em> (direção) e <em>Alt</em> (altura) que o app mostra.</p>
            <p><strong>📱 Pelo celular (mais rápido):</strong> toque em <em>Medir com o celular</em>, encoste o celular onde o S30 fica e aponte a câmera de trás pra cada borda. A bússola do celular erra alguns graus — dá pra calibrar apontando pra Lua.</p>
            <p>Janela em L ou com alturas diferentes? Use mais de um trecho no mesmo ponto.</p>
          </div>
        </details>

        <div id="vp-list">${draft.map((v, i) => viewCardHtml(v, i)).join('')}</div>

        <div class="pv-actions" style="margin-top:14px;">
          <button class="btn-secondary" id="vp-add">+ Novo ponto de observação</button>
          <button class="btn-primary" id="vp-save" ${dirty ? '' : 'disabled'}>Salvar</button>
        </div>
      </div>
      <div id="vp-sensor"></div>`;

    wire(root, ctx, loc);
  }

  function viewCardHtml(v, i) {
    return `
      <div class="panel vp-card" data-vi="${i}">
        <div class="vp-card__head">
          <input class="search-input vp-name" data-vi="${i}" value="${esc(v.name)}" placeholder="Nome (ex.: Janela do quarto)" />
          <button class="pv-icon" data-vp-del="${i}" title="Excluir ponto">Excluir</button>
        </div>
        ${panoramaSvg(v)}
        <div class="vp-segs">
          ${(v.segments || []).map((s, j) => segmentHtml(s, i, j, v.segments.length)).join('')}
        </div>
        <button class="btn-secondary pv-inline" data-vp-addseg="${i}">+ trecho</button>
      </div>`;
  }

  function segmentHtml(s, i, j, total) {
    const field = (key, label, hint) => `
      <label class="vp-field"><span>${label}</span>
        <input type="number" inputmode="decimal" step="1" class="search-input" data-vi="${i}" data-sj="${j}" data-key="${key}" value="${esc(s[key])}" />
        <small>${hint}</small></label>`;
    return `
      <div class="vp-seg">
        ${total > 1 ? `<div class="vp-seg__title">Trecho ${j + 1} <button class="pv-icon" data-vp-delseg="${i}:${j}" title="Excluir trecho">✕</button></div>` : ''}
        <div class="vp-seg__grid">
          ${field('azFrom', 'Esquerda (Az°)', compassLabel(Number(s.azFrom)))}
          ${field('azTo', 'Direita (Az°)', compassLabel(Number(s.azTo)))}
          ${field('altMin', 'Base (Alt°)', 'o que tapa embaixo')}
          ${field('altMax', 'Topo (Alt°)', 'onde o céu acaba')}
        </div>
        <button class="btn-secondary pv-inline vp-measure" data-vp-measure="${i}:${j}">📱 Medir com o celular</button>
      </div>`;
  }

  /** Faixa 0–360° (N L S O) × 0–90° com os trechos visíveis pintados. */
  function panoramaSvg(v) {
    const W = 360; const H = 90;
    const rects = [];
    (v.segments || []).forEach((s) => {
      const a = ((Number(s.azFrom) % 360) + 360) % 360;
      const b = ((Number(s.azTo) % 360) + 360) % 360;
      const y1 = H - Math.min(90, Math.max(0, Number(s.altMax)));
      const y2 = H - Math.min(90, Math.max(0, Number(s.altMin)));
      if (!(y2 > y1)) return;
      const parts = b >= a ? [[a, b]] : [[a, 360], [0, b]];
      parts.forEach(([x1, x2]) => rects.push(`<rect x="${x1}" y="${y1}" width="${Math.max(0.5, x2 - x1)}" height="${y2 - y1}" class="vp-pano__sky"/>`));
    });
    const ticks = [[0, 'N'], [90, 'L'], [180, 'S'], [270, 'O'], [360, 'N']];
    return `
      <svg class="vp-pano" viewBox="-6 -4 372 108" preserveAspectRatio="none" aria-label="Céu visível">
        <rect x="0" y="0" width="${W}" height="${H}" class="vp-pano__bg"/>
        ${[30, 60].map((alt) => `<line x1="0" x2="${W}" y1="${H - alt}" y2="${H - alt}" class="vp-pano__grid"/>`).join('')}
        ${rects.join('')}
        ${ticks.map(([x, t]) => `<line x1="${x}" x2="${x}" y1="0" y2="${H}" class="vp-pano__grid"/><text x="${x}" y="${H + 11}" class="vp-pano__label">${t}</text>`).join('')}
      </svg>`;
  }

  function markDirty(root) {
    dirty = true;
    const b = root.querySelector('#vp-save');
    if (b) b.disabled = false;
  }

  function wire(root, ctx, loc) {
    const rerender = () => render(root, ctx);

    root.querySelector('#btn-back').addEventListener('click', () => {
      if (dirty && !confirm('Sair sem salvar as mudanças nos pontos?')) return;
      draft = null; dirty = false;
      stopSensor();
      ctx.onDone();
    });

    root.querySelector('#vp-location').addEventListener('change', (e) => {
      if (dirty && !confirm('Trocar de local sem salvar as mudanças?')) { e.target.value = loc.id; return; }
      window.Locations.setActive(e.target.value);
      draft = null;
      if (ctx.onLocationChanged) ctx.onLocationChanged();
      rerender();
    });

    root.querySelector('#vp-add').addEventListener('click', () => {
      draft.push({ id: newId(), name: draft.length ? '' : 'Janela do quarto', segments: [EMPTY_SEGMENT()] });
      dirty = true;
      rerender();
    });

    root.querySelector('#vp-save').addEventListener('click', () => {
      const problems = validate(draft);
      if (problems.length) { alert(problems.join('\n')); return; }
      draft.forEach((v) => {
        v.name = v.name.trim();
        v.segments = v.segments.map((s) => ({
          azFrom: norm360(s.azFrom), azTo: norm360(s.azTo),
          altMin: clamp(Number(s.altMin), 0, 90), altMax: clamp(Number(s.altMax), 0, 90),
        }));
      });
      window.Locations.update(loc.id, { views: JSON.parse(JSON.stringify(draft)) });
      dirty = false;
      if (ctx.onSaved) ctx.onSaved();
      rerender();
    });

    root.querySelectorAll('.vp-name').forEach((inp) => inp.addEventListener('input', () => {
      draft[Number(inp.dataset.vi)].name = inp.value;
      markDirty(root);
    }));

    root.querySelectorAll('input[data-key]').forEach((inp) => inp.addEventListener('input', () => {
      const v = draft[Number(inp.dataset.vi)];
      v.segments[Number(inp.dataset.sj)][inp.dataset.key] = inp.value === '' ? '' : Number(inp.value);
      markDirty(root);
      refreshCard(root, Number(inp.dataset.vi));
    }));

    root.querySelectorAll('[data-vp-del]').forEach((b) => b.addEventListener('click', () => {
      const v = draft[Number(b.dataset.vpDel)];
      if (!confirm(`Excluir o ponto "${v.name || 'sem nome'}"?`)) return;
      draft.splice(Number(b.dataset.vpDel), 1);
      dirty = true;
      rerender();
    }));
    root.querySelectorAll('[data-vp-addseg]').forEach((b) => b.addEventListener('click', () => {
      const v = draft[Number(b.dataset.vpAddseg)];
      const last = v.segments[v.segments.length - 1];
      v.segments.push(last ? Object.assign({}, last, { azFrom: last.azTo, azTo: norm360(Number(last.azTo) + 45) }) : EMPTY_SEGMENT());
      dirty = true;
      rerender();
    }));
    root.querySelectorAll('[data-vp-delseg]').forEach((b) => b.addEventListener('click', () => {
      const [i, j] = b.dataset.vpDelseg.split(':').map(Number);
      draft[i].segments.splice(j, 1);
      dirty = true;
      rerender();
    }));
    root.querySelectorAll('[data-vp-measure]').forEach((b) => b.addEventListener('click', () => {
      const [i, j] = b.dataset.vpMeasure.split(':').map(Number);
      openSensor(root, loc, i, j);
    }));
  }

  /** Atualiza só o desenho e as dicas de direção do cartão, sem perder o foco do campo. */
  function refreshCard(root, i) {
    const card = root.querySelector(`.vp-card[data-vi="${i}"]`);
    if (!card) return;
    const svg = card.querySelector('.vp-pano');
    if (svg) svg.outerHTML = panoramaSvg(draft[i]);
    card.querySelectorAll('input[data-key="azFrom"], input[data-key="azTo"]').forEach((inp) => {
      const small = inp.parentElement.querySelector('small');
      if (small && inp.value !== '') small.textContent = compassLabel(Number(inp.value));
    });
  }

  function norm360(x) { return Math.round((((Number(x) % 360) + 360) % 360) * 10) / 10; }
  function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }

  function validate(views) {
    const out = [];
    views.forEach((v, i) => {
      const label = v.name && v.name.trim() ? `"${v.name.trim()}"` : `O ponto ${i + 1}`;
      if (!v.name || !v.name.trim()) out.push(`${label}: dê um nome (ex.: Janela do quarto).`);
      if (!v.segments.length) out.push(`${label}: precisa de pelo menos um trecho.`);
      v.segments.forEach((s, j) => {
        const vals = ['azFrom', 'azTo', 'altMin', 'altMax'].map((k) => s[k]);
        if (vals.some((x) => x === '' || x == null || Number.isNaN(Number(x)))) out.push(`${label}, trecho ${j + 1}: preencha os 4 números.`);
        else if (Number(s.altMax) <= Number(s.altMin)) out.push(`${label}, trecho ${j + 1}: o Topo tem que ser maior que a Base.`);
      });
    });
    return out;
  }

  // ---------- medir com o celular ----------

  let sensor = null; // { handler, eventName, readings: [], target: {i, j}, root, loc }

  function defaultCorrection(loc) {
    const saved = localStorage.getItem(DECL_KEY);
    if (saved != null && saved !== '') return Number(saved);
    // Sudeste/Sul do Brasil: a bússola aponta ~21° a oeste do Norte verdadeiro (2026)
    if (loc && loc.lat < -15 && loc.lat > -33 && loc.lon < -40 && loc.lon > -56) return -21;
    return 0;
  }

  /** Direção da câmera de trás (azimute magnético e altura) a partir do evento de orientação. */
  function cameraDirection(alphaAbs, beta, gamma) {
    const r = Math.PI / 180;
    const cA = Math.cos(alphaAbs * r); const sA = Math.sin(alphaAbs * r);
    const cB = Math.cos(beta * r); const sB = Math.sin(beta * r);
    const cG = Math.cos(gamma * r); const sG = Math.sin(gamma * r);
    // eixo -Z do aparelho no referencial Leste/Norte/Cima (W3C: R = Rz(α)·Rx(β)·Ry(γ))
    const east = -cA * sG - sA * sB * cG;
    const north = -sA * sG + cA * sB * cG;
    const up = -cB * cG;
    const alt = Math.asin(Math.max(-1, Math.min(1, up))) / r;
    let az = Math.atan2(east, north) / r;
    if (az < 0) az += 360;
    return { az, alt };
  }

  function openSensor(root, loc, i, j) {
    stopSensor();
    const host = root.querySelector('#vp-sensor');
    const correction = defaultCorrection(loc);
    host.innerHTML = `
      <div class="vp-sensor">
        <div class="vp-sensor__head">
          <strong>📱 Medindo: ${esc(draft[i].name || 'ponto')} · trecho ${j + 1}</strong>
          <button class="pv-icon" id="vps-close" title="Fechar">✕</button>
        </div>
        <p class="pv-muted">Encoste o celular onde o S30 fica e aponte a <strong>câmera de trás</strong> pra borda. Espere os números pararem e toque no botão.</p>
        <div class="vp-sensor__read">
          <div><span class="pv-stat__label">Direção</span><span id="vps-az" class="vp-sensor__big">—</span></div>
          <div><span class="pv-stat__label">Altura</span><span id="vps-alt" class="vp-sensor__big">—</span></div>
        </div>
        <div id="vps-status" class="pv-muted">Toque em "Ligar sensores" pra começar.</div>
        <div class="vp-sensor__btns">
          <button class="btn-primary" id="vps-start">Ligar sensores</button>
          <button class="btn-secondary" data-take="azFrom" disabled>⬅ Borda esquerda</button>
          <button class="btn-secondary" data-take="azTo" disabled>Borda direita ➡</button>
          <button class="btn-secondary" data-take="altMin" disabled>⬇ Base</button>
          <button class="btn-secondary" data-take="altMax" disabled>⬆ Topo</button>
        </div>
        <div class="vp-sensor__calib">
          <label>Correção da bússola <input type="number" step="0.5" id="vps-corr" class="search-input" value="${correction}" style="width:80px;display:inline-block;margin:0 6px;">°</label>
          <button class="btn-secondary pv-inline" id="vps-moon" disabled>🌙 Calibrar pela Lua</button>
          <div class="pv-muted" id="vps-moon-note"></div>
        </div>
      </div>`;

    sensor = { readings: [], target: { i, j }, root, loc, eventName: null, handler: null, absolute: false };
    host.querySelector('#vps-close').addEventListener('click', () => { stopSensor(); host.innerHTML = ''; });
    host.querySelector('#vps-corr').addEventListener('change', (e) => localStorage.setItem(DECL_KEY, e.target.value));
    host.querySelector('#vps-start').addEventListener('click', () => startSensor(host));
    host.querySelectorAll('[data-take]').forEach((b) => b.addEventListener('click', () => take(host, b.dataset.take)));
    host.querySelector('#vps-moon').addEventListener('click', () => calibrateMoon(host));
    updateMoonNote(host);
    host.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }

  async function startSensor(host) {
    const status = host.querySelector('#vps-status');
    if (typeof window.DeviceOrientationEvent === 'undefined') {
      status.textContent = 'Este aparelho não tem sensor de orientação. Use os números do S30.';
      return;
    }
    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const res = await DeviceOrientationEvent.requestPermission(); // iPhone pede permissão
        if (res !== 'granted') { status.textContent = 'Permissão dos sensores negada.'; return; }
      }
    } catch (e) {
      status.textContent = 'Não consegui ligar os sensores: ' + e.message;
      return;
    }
    const onEvent = (ev) => {
      if (!sensor) return;
      let alpha = null;
      if (typeof ev.webkitCompassHeading === 'number') { alpha = 360 - ev.webkitCompassHeading; sensor.absolute = true; }
      else if (ev.absolute || sensor.eventName === 'deviceorientationabsolute') { alpha = ev.alpha; sensor.absolute = true; }
      else alpha = ev.alpha;
      if (alpha == null || ev.beta == null || ev.gamma == null) return;
      const d = cameraDirection(alpha, ev.beta, ev.gamma);
      sensor.readings.push(d);
      if (sensor.readings.length > 12) sensor.readings.shift();
      paint(host);
    };
    const absName = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    sensor.eventName = absName;
    sensor.handler = onEvent;
    window.addEventListener(absName, onEvent);
    status.textContent = 'Lendo sensores…';
    host.querySelector('#vps-start').style.display = 'none';
    host.querySelectorAll('[data-take]').forEach((b) => { b.disabled = false; });
    setTimeout(() => {
      if (sensor && !sensor.readings.length) status.textContent = 'O navegador não mandou dados dos sensores. No PC isso é normal — use no celular, ou digite os números do S30.';
    }, 2500);
  }

  function stopSensor() {
    if (sensor && sensor.handler) window.removeEventListener(sensor.eventName, sensor.handler);
    sensor = null;
  }

  /** Média das últimas leituras (azimute pela média vetorial, pra não quebrar perto do Norte). */
  function current(host) {
    if (!sensor || !sensor.readings.length) return null;
    const r = Math.PI / 180;
    let x = 0; let y = 0; let alt = 0;
    sensor.readings.forEach((d) => { x += Math.cos(d.az * r); y += Math.sin(d.az * r); alt += d.alt; });
    let magAz = Math.atan2(y, x) / r;
    if (magAz < 0) magAz += 360;
    const corr = Number(host.querySelector('#vps-corr').value) || 0;
    return { magAz, az: (magAz + corr + 360) % 360, alt: alt / sensor.readings.length };
  }

  function paint(host) {
    const c = current(host);
    if (!c) return;
    host.querySelector('#vps-az').textContent = sensor.absolute ? `${Math.round(c.az)}° ${compassLabel(c.az)}` : '— (sem bússola)';
    host.querySelector('#vps-alt').textContent = `${Math.round(c.alt)}°`;
    const status = host.querySelector('#vps-status');
    status.textContent = sensor.absolute ? 'Pronto. Aponte e toque na borda.' : 'Este navegador não dá a bússola: só a Altura vale. Pegue a direção pelo S30.';
    host.querySelector('#vps-moon').disabled = !sensor.absolute;
  }

  function take(host, key) {
    const c = current(host);
    if (!c) return;
    if ((key === 'azFrom' || key === 'azTo') && !sensor.absolute) { alert('Sem bússola neste navegador — pegue a direção pelo S30.'); return; }
    const { i, j } = sensor.target;
    const value = key === 'azFrom' || key === 'azTo' ? Math.round(c.az) : Math.max(0, Math.round(c.alt));
    draft[i].segments[j][key] = value;
    dirty = true;
    const inp = sensor.root.querySelector(`input[data-vi="${i}"][data-sj="${j}"][data-key="${key}"]`);
    if (inp) inp.value = value;
    markDirty(sensor.root);
    refreshCard(sensor.root, i);
    const b = host.querySelector(`[data-take="${key}"]`);
    if (b) { b.textContent = b.textContent.replace(/ ✓.*$/, '') + ` ✓ ${value}°`; }
  }

  function moonNow(loc) {
    if (!window.Astronomy || !loc) return null;
    const A = window.Astronomy;
    const obs = new A.Observer(loc.lat, loc.lon, 0);
    const now = new Date();
    const eq = A.Equator('Moon', now, obs, true, true);
    return A.Horizon(now, obs, eq.ra, eq.dec, 'normal');
  }

  function updateMoonNote(host) {
    const m = moonNow(sensor && sensor.loc);
    const note = host.querySelector('#vps-moon-note');
    if (!m) { note.textContent = ''; return; }
    note.textContent = m.altitude > 5
      ? `A Lua está agora a ${Math.round(m.azimuth)}° (${compassLabel(m.azimuth)}), ${Math.round(m.altitude)}° de altura. Aponte pra ela e toque em Calibrar.`
      : 'A Lua não está no céu agora — a correção padrão (−21° no Sudeste) já resolve; dá pra conferir com o S30.';
  }

  function calibrateMoon(host) {
    const c = current(host);
    const m = moonNow(sensor.loc);
    if (!c || !m) return;
    if (m.altitude <= 5) { alert('A Lua não está no céu agora.'); return; }
    let corr = m.azimuth - c.magAz;
    corr = ((corr + 540) % 360) - 180;
    host.querySelector('#vps-corr').value = Math.round(corr * 2) / 2;
    localStorage.setItem(DECL_KEY, String(Math.round(corr * 2) / 2));
    const altErr = Math.round(c.alt - m.altitude);
    host.querySelector('#vps-moon-note').textContent = `Calibrado: correção ${Math.round(corr)}°. ${Math.abs(altErr) > 3 ? `A altura do celular está ${altErr > 0 ? '+' : ''}${altErr}° diferente da Lua — confira a Base/Topo pelo S30.` : 'Altura confere com a Lua ✓'}`;
    paint(host);
  }

  /** Chamado pelo app quando sai da tela por outro caminho (menu). */
  function reset() {
    stopSensor();
    draft = null;
    dirty = false;
  }

  return { render, reset, compassLabel, cameraDirection };
})();
