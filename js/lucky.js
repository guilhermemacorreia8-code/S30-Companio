/**
 * Lucky - quanto tempo de vídeo gravar do Sol e da Lua pra um bom "lucky imaging".
 *
 * A ideia: de todos os quadros do vídeo, o empilhador (AutoStakkert, etc.) só aproveita os mais
 * nítidos. Ar ruim e vento balançando o tripé deixam menos quadros bons, então precisa gravar mais.
 *   tempo = quadros pra empilhar ÷ fração aproveitável ÷ quadros por segundo
 * A fração aproveitável cai com: altura baixa do astro (mais ar no caminho), vento forte e rajadas
 * (balançam o S30), corrente de jato forte (ar turbulento em altitude) e calor no chão (Sol ao meio-dia).
 * Dados: Open-Meteo (vento, rajadas, vento em 250 hPa, nuvens) + posição do Sol/Lua pelo Astronomy.
 * É uma estimativa prática, não uma medida.
 */
window.Lucky = (function () {
  const FPS_KEY = 's30-lucky-fps';
  const STACK = { sun: 700, moon: 900 };             // quadros empilhados pra um bom resultado
  const TIERS = [['Mínimo aceitável', 0.5], ['Bom', 1], ['Caprichado', 2]];
  const MAX_TAKE_S = 120;                            // vídeos de até 2 min (a hora e o ar mudam)
  // "como o vento está aí": [rótulo, vento km/h, rajada km/h]
  const FEEL = {
    auto: ['Pela previsão', null, null],
    calm: ['Parado', 2, 4],
    light: ['Brisa leve', 10, 16],
    mod: ['Vento moderado', 20, 30],
    strong: ['Vento forte', 32, 46],
    gusty: ['Rajadas fortes', 24, 55],
  };
  const state = { sun: { off: 0, feel: 'auto' }, moon: { off: 0, feel: 'auto' } };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pad = (n) => String(n).padStart(2, '0');
  const fps = () => { const v = Number(localStorage.getItem(FPS_KEY)); return v >= 5 && v <= 240 ? v : 30; };

  function fmtDur(sec) {
    sec = Math.max(1, Math.round(sec));
    if (sec < 90) return `${sec} s`;
    const m = Math.floor(sec / 60); const s = sec % 60;
    if (m < 60) return s && m < 10 ? `${m} min ${pad(s)} s` : `${m} min`;
    return `${Math.floor(m / 60)}h${pad(m % 60)}`;
  }

  // ---------- posição do astro ----------

  function altitudes(kind, date, place) {
    const A = window.Astronomy;
    const obs = new A.Observer(place.lat, place.lon, place.elevation || 0);
    const alt = (body) => { const eq = A.Equator(body, date, obs, true, true); return A.Horizon(date, obs, eq.ra, eq.dec, 'normal').altitude; };
    const sunAlt = alt('Sun');
    return { sunAlt, alt: kind === 'sun' ? sunAlt : alt('Moon') };
  }

  // ---------- previsão ----------

  /** Valor da previsão por hora num instante (interpola entre as duas horas vizinhas). */
  function at(hourly, ms, key) {
    const arr = hourly && hourly[key];
    if (!arr || !hourly.time) return null;
    const t = ms / 1000; const T = hourly.time;
    let i = T.findIndex((x) => x > t) - 1;
    if (i < 0) i = t >= T[T.length - 1] ? T.length - 2 : 0;
    if (i < 0 || i + 1 >= T.length) return null;
    const a = arr[i]; const b = arr[i + 1];
    if (a == null) return b == null ? null : b;
    if (b == null) return a;
    return a + (b - a) * clamp((t - T[i]) / (T[i + 1] - T[i]), 0, 1);
  }

  function weatherAt(hourly, ms) {
    const wind = at(hourly, ms, 'wind_speed_10m');
    let gust = at(hourly, ms, 'wind_gusts_10m');
    if (gust == null && wind != null) gust = wind * 1.5;
    return {
      wind, gust, jet: at(hourly, ms, 'wind_speed_250hPa'), temp: at(hourly, ms, 'temperature_2m'),
      cloud: at(hourly, ms, 'cloud_cover'), rain: at(hourly, ms, 'precipitation_probability'),
    };
  }

  // ---------- o cálculo ----------

  /**
   * in: { kind, alt, sunAlt, wind, gust, jet, temp, fps }  (km/h, °C, graus)
   * out: { Q, keep, tiers:[{name, sec, frames, takes}], factors:[{label, f, why}], verdict }
   */
  function estimate(i) {
    const factors = [];
    if (i.alt < 8) return { low: true, alt: i.alt };

    // 1) altura: mais ar no caminho (massa de ar de Kasten-Young), turbulência ~ X^0.6
    const X = 1 / (Math.sin(i.alt * Math.PI / 180) + 0.50572 * Math.pow(i.alt + 6.07995, -1.6364));
    const fAir = Math.pow(X, 0.6);
    factors.push({ label: `Altura ${Math.round(i.alt)}°`, f: fAir, why: fAir < 1.2 ? 'pouco ar no caminho' : fAir < 1.6 ? 'um pouco de ar a mais no caminho' : 'muito ar no caminho' });

    // 2) corrente de jato (vento a ~10 km): ar turbulento lá em cima
    let fJet = 1;
    if (i.jet != null) fJet = i.jet <= 60 ? 1 : i.jet <= 120 ? 1 + (i.jet - 60) / 120 : Math.min(2.5, 1.5 + (i.jet - 120) / 100);
    if (i.jet != null) factors.push({ label: `Corrente de jato ${Math.round(i.jet)} km/h`, f: fJet, why: fJet < 1.1 ? 'ar calmo em altitude' : fJet < 1.5 ? 'algum vento em altitude' : 'ar bem turbulento em altitude' });

    // 3) vento no chão e rajadas: balançam o S30 e o ar perto do tripé
    let fWind = 1;
    if (i.wind != null) {
      const w = 0.6 * i.wind + 0.4 * (i.gust != null ? i.gust : i.wind * 1.5);
      fWind = w <= 8 ? 1 : w <= 16 ? 1 + (w - 8) * 0.04 : w <= 30 ? 1.32 + (w - 16) * 0.06 : Math.min(3.5, 2.16 + (w - 30) * 0.05);
      factors.push({ label: `Vento ${Math.round(i.wind)} km/h (rajadas ${Math.round(i.gust != null ? i.gust : i.wind * 1.5)})`, f: fWind, why: fWind < 1.1 ? 'o tripé fica firme' : fWind < 1.6 ? 'balança um pouco o S30' : 'balança bastante: muitos quadros tremidos' });
    }

    // 4) calor: Sol alto esquenta o chão; Lua logo após o pôr do sol, o chão ainda solta calor
    let fHeat = 1;
    if (i.kind === 'sun') {
      fHeat = i.alt <= 25 ? 1 : i.alt <= 50 ? 1 + (i.alt - 25) / 25 * 0.15 : 1.15 + clamp((i.alt - 50) / 25, 0, 1) * 0.2;
      if (i.temp != null && i.temp > 32) fHeat *= 1.1;
      if (fHeat > 1.05) factors.push({ label: 'Calor no chão', f: fHeat, why: 'Sol alto esquenta o chão e o ar sobe tremendo' });
    } else if (i.sunAlt != null && i.sunAlt < 0 && i.sunAlt > -10) {
      fHeat = 1.15;
      factors.push({ label: 'Logo após o pôr do sol', f: fHeat, why: 'o chão ainda solta calor e o ar mexe' });
    }

    const Q = fAir * fJet * fWind * fHeat;
    const keep = clamp(0.30 / Math.pow(Q, 1.3), 0.02, 0.40);
    const rate = i.fps || 30;
    const tiers = TIERS.map(([name, mult]) => {
      const frames = Math.ceil((STACK[i.kind] * mult) / keep);
      const sec = frames / rate;
      return { name, mult, frames, sec, takes: Math.max(1, Math.ceil(sec / MAX_TAKE_S)) };
    });
    const verdict = Q < 1.6 ? ['good', 'Ar bom: dá pra gravar com tranquilidade.']
      : Q < 2.5 ? ['ok', 'Ar regular: grave um pouco mais que o normal.']
      : Q < 3.5 ? ['bad', 'Ar ruim: grave bem mais e, na hora de empilhar, fique só com os melhores quadros.']
      : ['worse', 'Ar muito ruim: se der, espere uma janela melhor (veja as horas abaixo).'];
    return { Q, keep, tiers, factors, verdict, X };
  }

  // ---------- tela ----------

  function panelHtml(kind) {
    return `<div class="panel lk-panel" id="lk-${kind}" data-lk="${kind}"><div class="panel__title">🎥 Quanto tempo gravar (lucky imaging)</div><div class="lk-body"><p class="hint">Carregando a previsão…</p></div></div>`;
  }

  function hourLabel(ms, base) {
    const d = new Date(ms); const day = d.getDate() === new Date(base).getDate() ? '' : 'amanhã ';
    return `${day}${pad(d.getHours())}h`;
  }

  async function wire(root, kind) {
    const box = root.querySelector(`#lk-${kind}`);
    if (!box) return;
    const body = box.querySelector('.lk-body');
    const place = window.Locations ? window.Locations.getActive() : null;
    if (!place || !window.Astronomy || !window.Planner) {
      body.innerHTML = `<p class="hint">${window.Locations && window.Locations.isGpsActive() ? '🛰 Esperando a posição do aparelho…' : 'Escolha um local de observação pra calcular.'}</p>`;
      return;
    }
    let hourly = null; let err = null;
    try { hourly = await window.Planner.fetchForecast(place.lat, place.lon); } catch (e) { err = e; }
    if (!document.body.contains(box)) return;
    const st = state[kind];
    const startMs = Math.floor(Date.now() / 3600e3) * 3600e3;
    const nowMs = Date.now();

    function render() {
      const ms = st.off === 0 ? nowMs : startMs + st.off * 3600e3;
      const when = new Date(ms);
      const pos = altitudes(kind, when, place);
      const w = hourly ? weatherAt(hourly, ms) : { wind: null, gust: null, jet: null, temp: null, cloud: null, rain: null };
      const f = FEEL[st.feel];
      const manual = st.feel !== 'auto';
      const wind = manual ? f[1] : w.wind; const gust = manual ? f[2] : w.gust;
      const est = estimate({ kind, alt: pos.alt, sunAlt: pos.sunAlt, wind, gust, jet: w.jet, temp: w.temp, fps: fps() });

      // horas das próximas 24 h
      const hours = [];
      for (let k = 0; k < 24; k++) {
        const hm = startMs + (k + 1) * 3600e3;
        const p2 = altitudes(kind, new Date(hm), place);
        if (p2.alt < 12) continue;
        const w2 = hourly ? weatherAt(hourly, hm) : null;
        if (!w2) continue;
        const e2 = estimate({ kind, alt: p2.alt, sunAlt: p2.sunAlt, wind: w2.wind, gust: w2.gust, jet: w2.jet, temp: w2.temp, fps: fps() });
        if (!e2.low) hours.push({ k: k + 1, ms: hm, e: e2, cloud: w2.cloud });
      }
      const best = hours.length ? hours.reduce((a, b) => (b.e.Q < a.e.Q ? b : a)) : null;

      let main;
      if (est.low) {
        main = `<p class="lk-low">${kind === 'sun' ? '☀️ O Sol' : '🌙 A Lua'} está ${pos.alt < 0 ? 'abaixo do horizonte' : 'muito perto do horizonte (' + Math.round(pos.alt) + '°)'} nesse horário. ${hours.length ? 'Escolha uma das horas abaixo.' : ''}</p>`;
      } else {
        const rec = est.tiers[1];
        main = `
          <div class="lk-big">Grave pelo menos <strong>${fmtDur(est.tiers[0].sec)}</strong> <span>(bom: ${fmtDur(rec.sec)})</span></div>
          <div class="lk-verdict lk-verdict--${est.verdict[0]}">${est.verdict[1]}</div>
          <div class="lk-tiers">${est.tiers.map((t) => `<div class="lk-tier${t.mult === 1 ? ' lk-tier--rec' : ''}"><span>${t.name}</span><strong>${fmtDur(t.sec)}</strong><em>${t.frames.toLocaleString('pt-BR')} quadros${t.takes > 1 ? ` · ${t.takes} vídeos de ~${fmtDur(t.sec / t.takes)}` : ''}</em></div>`).join('')}</div>
          <div class="lk-why">${est.factors.map((x) => `<div class="lk-f"><span class="lk-f__dot lk-f__dot--${x.f < 1.15 ? 'good' : x.f < 1.6 ? 'ok' : 'bad'}"></span><span><b>${esc(x.label)}</b> · ${esc(x.why)}</span></div>`).join('')}</div>
          <p class="hint">Só uns ${Math.round(est.keep * 100)}% dos quadros vão ser bons nessas condições; por isso é preciso gravar ${(1 / est.keep).toFixed(1).replace('.', ',')}× o que você vai empilhar (${STACK[kind] * 1} a ${STACK[kind] * 2} quadros).</p>`;
      }
      const warn = [];
      if (w.cloud != null && w.cloud >= 60) warn.push(`☁️ nuvens ${Math.round(w.cloud)}%: o ${kind === 'sun' ? 'Sol' : 'a Lua'} pode sumir no meio do vídeo`);
      if (w.rain != null && w.rain >= 40) warn.push(`🌧 chance de chuva ${Math.round(w.rain)}%`);
      if (!hourly) warn.push(`Sem a previsão do tempo${err ? ' (precisa de internet)' : ''}: usei só a altura${manual ? ' e o vento que você marcou' : ''}.`);

      body.innerHTML = `
        <div class="lk-ctl">
          <label>Quando <select data-lk-when>
            <option value="0" ${st.off === 0 ? 'selected' : ''}>Agora (${pad(new Date(nowMs).getHours())}h${pad(new Date(nowMs).getMinutes())})</option>
            ${hours.map((h) => `<option value="${h.k}" ${st.off === h.k ? 'selected' : ''}>${hourLabel(h.ms, nowMs)}</option>`).join('')}
          </select></label>
          <label>Vento aí <select data-lk-feel>${Object.keys(FEEL).map((k) => `<option value="${k}" ${st.feel === k ? 'selected' : ''}>${FEEL[k][0]}${k === 'auto' && w.wind != null ? ` (${Math.round(w.wind)} km/h)` : ''}</option>`).join('')}</select></label>
          <label>Quadros/s <input type="number" min="5" max="240" step="1" value="${fps()}" data-lk-fps></label>
        </div>
        ${main}
        ${warn.length ? `<div class="lk-warn">${warn.map(esc).join('<br>')}</div>` : ''}
        ${best ? `<div class="lk-best"><strong>Melhor hora nas próximas 24 h:</strong> ${hourLabel(best.ms, nowMs)} (${fmtDur(best.e.tiers[1].sec)} pro "bom")</div>
          <div class="lk-hours">${hours.slice(0, 24).map((h) => `<button type="button" class="lk-h lk-h--${h.e.Q < 1.6 ? 'good' : h.e.Q < 2.5 ? 'ok' : h.e.Q < 3.5 ? 'bad' : 'worse'}${h.k === st.off ? ' is-on' : ''}" data-lk-h="${h.k}" title="${esc(hourLabel(h.ms, nowMs))}: ${fmtDur(h.e.tiers[1].sec)}"><span>${pad(new Date(h.ms).getHours())}h${new Date(h.ms).getDate() !== new Date(nowMs).getDate() ? "+1" : ""}</span><b>${fmtDur(h.e.tiers[1].sec).replace(' min', '′').replace(' s', '″')}</b></button>`).join('')}</div>` : ''}
        <p class="hint">Estimativa prática, não é medida. Usa vento, rajadas e corrente de jato do Open-Meteo e a altura ${kind === 'sun' ? 'do Sol' : 'da Lua'} em ${esc(place.name)}. Considera ${fps()} quadros por segundo no vídeo (ajuste acima se o seu for diferente) e ${STACK[kind]} quadros empilhados como "bom". No S30 (30 mm, ~4″) o ar pesa menos que num telescópio grande: o que mais estraga é o vento balançando o tripé. Grave em vídeos de até 2 min e empilhe todos juntos.</p>`;

      body.querySelector('[data-lk-when]').addEventListener('change', (e) => { st.off = Number(e.target.value); render(); });
      body.querySelector('[data-lk-feel]').addEventListener('change', (e) => { st.feel = e.target.value; render(); });
      body.querySelector('[data-lk-fps]').addEventListener('change', (e) => { const v = Math.round(Number(e.target.value)); if (v >= 5 && v <= 240) localStorage.setItem(FPS_KEY, String(v)); render(); });
      body.querySelectorAll('[data-lk-h]').forEach((b) => b.addEventListener('click', () => { st.off = Number(b.dataset.lkH); render(); }));
    }
    render();
  }

  return { panelHtml, wire, estimate, FEEL };
})();
