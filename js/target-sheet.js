/**
 * TargetSheet - blocos da ficha do alvo (capa, progresso, quando fotografar,
 * enquadramento). ui.js monta a página e chama estes construtores.
 */
window.TargetSheet = (function () {
  const S30_FOV = { w: 127.6, h: 71.78 }; // minutos de arco (150 mm + IMX662)
  const S30_ARCSEC_PX = 3.99;
  const SKY_CACHE = 's30-sky-previews-v1';
  const nightCache = new Map(); // "lat,lon,data" → noite calculada
  let heroUrl = null;
  let whenToken = 0;
  let framingOrientation = localStorage.getItem('s30-framing-orientation') || 'h';

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function dur(min) {
    min = Math.round(min);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
  }

  function hhmm(d) {
    return d ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
  }

  function shortDate(d) {
    return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
  }

  // ---------- capa ----------

  function pickCover(photos) {
    const withImg = photos.filter((p) => p.thumbUrl);
    return withImg.find((p) => p.isCover) || withImg[withImg.length - 1] || null;
  }

  function heroHtml(obj, mainPhotos, prog, opts) {
    if (heroUrl) { URL.revokeObjectURL(heroUrl); heroUrl = null; }
    const cover = pickCover(mainPhotos);
    let img = null;
    if (cover) {
      if (cover.blob instanceof Blob) { heroUrl = URL.createObjectURL(cover.blob); img = heroUrl; } else img = cover.thumbUrl;
    }
    const total = mainPhotos.reduce((a, p) => a + (p.exposureSeconds || 0), 0) / 60;
    const last = mainPhotos.length ? new Date(mainPhotos[mainPhotos.length - 1].captureDate) : null;
    const days = last ? Math.max(0, Math.round((Date.now() - last.getTime()) / 86400000)) : null;
    const stats = [];
    if (!opts.isPlanet && !opts.isLandscape) stats.push(['Integração', total ? dur(total) : '0 min']);
    stats.push(['Sessões', String(mainPhotos.length)]);
    stats.push(['Última', last ? (days === 0 ? 'hoje' : days === 1 ? 'ontem' : `há ${days} dias`) : '—']);
    if (prog) stats.push(['Meta', `${Math.min(999, Math.round(prog.pctGood * 100))}%`]);

    return `
      <div class="ts-hero ${img ? '' : 'ts-hero--empty'}">
        ${img ? `<div class="ts-hero__bg" style="background-image:url('${img}')"></div><img class="ts-hero__img" src="${img}" alt="${esc(obj.commonName)}">` : ''}
        <div class="ts-hero__shade"></div>
        <div class="ts-hero__content">
          <div class="ts-hero__kicker">${esc(obj.catalog && obj.catalog !== '—' ? obj.catalog + ' · ' : '')}${esc(opts.typeLabel)}${obj.constellation && obj.constellation !== '—' ? ' · ' + esc(obj.constellation) : ''}</div>
          <h1 class="ts-hero__name">${esc(obj.commonName)}</h1>
          <div class="ts-hero__stats">
            ${stats.map(([k, v]) => `<div class="ts-hero__stat"><span>${k}</span><strong>${esc(v)}</strong></div>`).join('')}
          </div>
          <div class="ts-hero__actions">
            <button class="btn-primary" id="btn-add-photo-to-object">+ Foto</button>
            <button class="btn-secondary" id="btn-log-session">+ Sessão sem foto</button>
            <button class="btn-secondary" id="btn-manage-object" title="Juntar ou excluir esta ficha">⋯ Ficha</button>
            ${opts.canPlan ? `<button class="btn-secondary" id="btn-plan-tonight">${opts.inPlanTonight ? '★ No plano de hoje' : '☆ Pôr no plano de hoje'}</button>` : ''}
          </div>
        </div>
        ${cover ? '' : ''}
      </div>`;
  }

  // ---------- progresso de integração ----------

  const LEVEL = {
    zero: { label: 'Ainda não começou', cls: 'low' },
    inicio: { label: 'Começando', cls: 'low' },
    minimo: { label: 'Mínimo atingido', cls: 'mid' },
    bom: { label: 'Bom resultado ✓', cls: 'good' },
    excelente: { label: 'Excelente ✓✓', cls: 'good' },
  };

  function progressHtml(obj, prog) {
    if (!prog) return '';
    const t = prog.target;
    const L = LEVEL[prog.level];
    const pctOf = (m) => Math.min(100, (m / t.great) * 100);
    const B = window.Integration.BORTLE_LABEL;
    const darkGood = window.Integration.targetsFor(obj, 4).good;
    const converted = prog.eqMinutes !== prog.rawMinutes;
    const where = `${prog.homeName ? esc(prog.homeName) + ' · ' : ''}Bortle ${prog.homeBortle}`;

    let next = '';
    if (prog.level === 'excelente') next = 'Meta excelente batida. Daqui pra frente o ganho é pequeno — vale mais tentar um céu mais escuro ou outro alvo.';
    else if (prog.level === 'bom') next = `Pra chegar no excelente faltam ~${dur(t.great - prog.eqMinutes)} no seu céu.`;
    else next = `Faltam ~${dur(prog.remainingMinutes)} pro bom resultado — umas <strong>${prog.nightsLeft} ${prog.nightsLeft === 1 ? 'noite' : 'noites'}</strong> de ${dur(prog.typicalSession)}.`;

    return `
      <div class="panel ts-progress">
        <div class="panel__title">Integração <span class="ts-level ts-level--${L.cls}">${L.label}</span></div>
        <div class="ts-progress__big">${dur(prog.rawMinutes)} <span>fotografadas${converted ? `, que valem <strong>${dur(prog.eqMinutes)}</strong> no céu de casa` : ` de ${dur(t.good)} pra um bom resultado`}</span></div>
        ${converted ? `<p class="ts-progress__note">Céu mais escuro rende mais por minuto: o app converte cada sessão pro céu de ${where}. A barra e a meta (bom: ${dur(t.good)}) usam esse tempo convertido.</p>` : ''}
        <div class="ts-bar">
          <div class="ts-bar__fill ts-bar__fill--${L.cls}" style="width:${pctOf(prog.eqMinutes)}%"></div>
          ${[['mín.', t.min], ['bom', t.good], ['excelente', t.great]].map(([k, m]) => `<div class="ts-bar__mark" style="left:${pctOf(m)}%"><span>${k}<br>${dur(m)}</span></div>`).join('')}
        </div>
        <p class="ts-progress__next">${next}</p>
        ${prog.series.length >= 2 ? cumulativeChart(prog) : ''}
        ${prog.byLocation.length ? `
          <div class="ts-locs">
            ${prog.byLocation.map((l) => `<span class="ts-loc">${esc(l.name)} · Bortle ${l.bortle}${l.known ? '' : '?'} · ${dur(l.minutes)}</span>`).join('')}
          </div>` : ''}
        <p class="ts-progress__foot">
          Céu de referência: <strong>${where}</strong> (${esc(B[prog.homeBortle])}).
          ${prog.duoBand ? 'Nebulosa de emissão: com o filtro duo-band do S30 a luz da cidade pesa menos.' : 'Alvo de banda larga (sem filtro): a luz da cidade pesa muito.'}
          Num céu Bortle 4, o "bom" seria ~${dur(darkGood)}.
          <em>Estimativa prática, não é cálculo de sinal/ruído.</em>
        </p>
      </div>`;
  }

  function cumulativeChart(prog) {
    const W = 320; const H = 110; const P = 6;
    const pts = prog.series;
    const t0 = pts[0].date.getTime();
    const t1 = Math.max(t0 + 86400000, pts[pts.length - 1].date.getTime());
    const maxY = Math.max(prog.target.great, pts[pts.length - 1].cum) * 1.08;
    const x = (d) => P + ((d.getTime() - t0) / (t1 - t0)) * (W - 2 * P);
    const y = (m) => H - P - (m / maxY) * (H - 2 * P);
    let d = `M${x(pts[0].date).toFixed(1)},${y(0).toFixed(1)}`;
    let prev = 0;
    pts.forEach((p) => { d += ` L${x(p.date).toFixed(1)},${y(prev).toFixed(1)} L${x(p.date).toFixed(1)},${y(p.cum).toFixed(1)}`; prev = p.cum; });
    const lines = [['bom', prog.target.good], ['excelente', prog.target.great]];
    return `
      <svg class="ts-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Integração acumulada">
        ${lines.map(([k, m]) => `<line x1="${P}" x2="${W - P}" y1="${y(m)}" y2="${y(m)}" class="ts-chart__goal"/><text x="${W - P}" y="${y(m) - 3}" class="ts-chart__label">${k}</text>`).join('')}
        <path d="${d}" class="ts-chart__line"/>
        ${pts.map((p) => `<circle cx="${x(p.date)}" cy="${y(p.cum)}" r="2.6" class="ts-chart__dot"/>`).join('')}
      </svg>
      <div class="ts-chart__axis"><span>${pts[0].date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: '2-digit' })}</span><span>${pts[pts.length - 1].date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: '2-digit' })}</span></div>`;
  }

  // ---------- quando fotografar ----------

  function whenShellHtml() {
    return `
      <div class="panel ts-when" id="ts-when">
        <div class="panel__title">Quando fotografar</div>
        <p class="pv-muted">Calculando a visibilidade…</p>
      </div>`;
  }

  function nightFor(day, place) {
    const key = place.lat.toFixed(3) + ',' + place.lon.toFixed(3) + ',' + window.Planner.dateKey(day);
    if (!nightCache.has(key)) nightCache.set(key, window.Planner.computeNight(day, place.lat, place.lon));
    return nightCache.get(key);
  }

  function currentView(place) {
    if (!place || !place.views || !place.views.length) return null;
    const id = localStorage.getItem('s30-plan-view-' + place.id);
    return place.views.find((v) => v.id === id) || null;
  }

  const pause = () => new Promise((r) => setTimeout(r, 0));

  async function fillWhen(obj, ctx) {
    const token = ++whenToken;
    const el = () => document.getElementById('ts-when');
    if (!el()) return;
    if (!window.Planner || !window.Planner.isReady() || !window.Planner.hasCoords(obj)) {
      el().innerHTML = '<div class="panel__title">Quando fotografar</div><p class="pv-muted">Sem coordenadas pra calcular a visibilidade deste alvo.</p>';
      return;
    }
    const place = window.Locations.getActive();
    if (!place) {
      el().innerHTML = '<div class="panel__title">Quando fotografar</div><p class="pv-muted">Cadastre seu local (casa, sítio) em "Gerenciar locais" pra ver quando este alvo passa no seu céu.</p>';
      return;
    }
    const view = currentView(place);
    const minAlt = Number(localStorage.getItem('s30-plan-minalt')) || 30;
    const today = new Date(); today.setHours(12, 0, 0, 0);

    // hoje + próximas 3 semanas
    const nights = [];
    for (let i = 0; i < 21; i++) {
      const day = new Date(today); day.setDate(today.getDate() + i);
      const night = nightFor(day, place);
      if (!night.error) nights.push({ day, night, e: window.Planner.evaluateTarget(obj, night, minAlt, view) });
      if (i % 3 === 2) { await pause(); if (token !== whenToken || !el()) return; }
    }
    // ano: dia 15 de cada um dos próximos 12 meses
    const months = [];
    for (let m = 0; m < 12; m++) {
      const day = new Date(today.getFullYear(), today.getMonth() + m, 15, 12);
      const night = nightFor(day, place);
      const e = night.error ? null : window.Planner.evaluateTarget(obj, night, minAlt, view);
      months.push({ day, minutes: e ? e.usableMinutesTotal : 0 });
      if (m % 3 === 2) { await pause(); if (token !== whenToken || !el()) return; }
    }
    if (token !== whenToken || !el()) return;

    const tonight = nights[0];
    const isGood = (n) => n.e && n.e.usableMinutesTotal >= 60 && (n.e.verdict === 'otimo' || n.e.verdict === 'bom');
    const goods = nights.filter(isGood).slice(0, 5);
    const from = `${esc(place.name)}${view ? ' · ' + esc(view.name) : ''}`;
    const maxMonth = Math.max(60, ...months.map((m) => m.minutes));

    let tonightText;
    const te = tonight && tonight.e;
    if (!te) tonightText = 'Sem dados pra hoje.';
    else if (te.usableMinutesTotal > 0 && te.firstUsable) {
      const end = new Date(Math.min(tonight.night.darkEnd.getTime(), te.lastUsable.getTime() + window.Planner.STEP_MIN * 60e3));
      tonightText = `<strong>Hoje:</strong> ${te.isPlanet ? 'visível' : 'no escuro'} das <strong>${hhmm(te.firstUsable)} às ${hhmm(te.isPlanet ? new Date(te.lastUsable.getTime() + 600e3) : end)}</strong> (${dur(te.usableMinutesTotal)}), máx. ${te.maxAlt}°` +
        (tonight.night.moon.illumination >= 15 && te.moonSep != null ? ` · Lua ${tonight.night.moon.illumination}% a ${te.moonSep}°` : '');
    } else if (te.verdict === 'fora') tonightText = `<strong>Hoje:</strong> sobe no céu, mas não passa por ${view ? esc(view.name) : 'este ponto'}.`;
    else tonightText = `<strong>Hoje:</strong> não fica acima de ${minAlt}° no escuro${te.maxAlt > 0 ? ` (máx. ${te.maxAlt}°)` : ''}.`;

    el().innerHTML = `
      <div class="panel__title">Quando fotografar <span class="pv-muted">${from} · mín. ${minAlt}°</span></div>
      <p class="ts-when__tonight">${tonightText}</p>
      <div class="ts-when__sub">Próximas boas noites</div>
      ${goods.length ? `<div class="ts-nights">${goods.map((n) => `
        <div class="ts-night">
          <span class="ts-night__date">${shortDate(n.day)}</span>
          <span class="ts-night__time">${hhmm(n.e.firstUsable)}–${hhmm(new Date(Math.min(n.night.darkEnd.getTime(), n.e.lastUsable.getTime() + 600e3)))}</span>
          <span class="ts-night__dur">${dur(n.e.usableMinutesTotal)}</span>
          <span class="ts-night__moon">${n.night.moon.illumination < 5 ? '🌑' : '🌙'} ${n.night.moon.illumination}%</span>
        </div>`).join('')}</div>`
        : '<p class="pv-muted">Nenhuma noite com 1h+ de janela nas próximas 3 semanas.</p>'}
      <div class="ts-when__sub">Horas por noite ao longo do ano</div>
      <div class="ts-year">
        ${months.map((m) => `
          <div class="ts-year__col" title="${m.day.toLocaleDateString('pt-BR', { month: 'long' })}: ${dur(m.minutes)} por noite">
            <div class="ts-year__bar" style="height:${Math.round((m.minutes / maxMonth) * 100)}%"></div>
            <span>${m.day.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '').slice(0, 3)}</span>
          </div>`).join('')}
      </div>
      <p class="ts-progress__foot">${view ? `Considerando só o céu visível de ${esc(view.name)}. ` : ''}Troque o local ou a janela no <a href="#/plan">Plano da noite</a>.</p>`;
    if (ctx && ctx.onReady) ctx.onReady();
  }

  // ---------- enquadramento real ----------

  function raHours(obj) { return window.Planner ? window.Planner.parseRA(obj.ra) : null; }
  function decDeg(obj) { return window.Planner ? window.Planner.parseDec(obj.dec) : null; }

  function framingVerdict(size) {
    if (!size) return { cls: 'mid', text: 'Tamanho do alvo desconhecido — confira pela imagem.' };
    const pctH = Math.round((size / S30_FOV.h) * 100);
    if (size > S30_FOV.w * 0.95) {
      const cols = Math.ceil(size / (S30_FOV.w * 0.8));
      const rows = Math.ceil(size / (S30_FOV.h * 0.8));
      return { cls: 'low', text: `Maior que o campo do S30 — pra pegar inteiro, use o modo Mosaico (~${cols}×${rows} painéis).` };
    }
    if (size > S30_FOV.h * 0.9) return { cls: 'mid', text: `Grande: cabe só no comprimento do quadro, bem justo. Um mosaico 2×1 dá folga.` };
    if (size >= 15) return { cls: 'good', text: `Bom encaixe: ocupa ~${pctH}% da altura do quadro.` };
    const px = Math.round((size * 60) / S30_ARCSEC_PX);
    return { cls: 'low', text: `Pequeno: ~${pctH}% da altura (uns ${px} px). Vai precisar de recorte (crop) na edição.` };
  }

  function framingHtml(obj, dataRows) {
    const ra = raHours(obj);
    const dec = decDeg(obj);
    const has = ra != null && dec != null;
    const v = framingVerdict(obj.sizeArcmin);
    return `
      <div class="panel ts-framing">
        <div class="panel__title">Enquadramento no S30 <span class="pv-muted">campo ${S30_FOV.w.toFixed(0)}′ × ${S30_FOV.h.toFixed(0)}′</span></div>
        <div class="ts-framing__grid">
          <div>
            ${has ? `
              <div class="ts-orient">
                <button class="chip ${framingOrientation === 'h' ? 'is-active' : ''}" data-orient="h">Horizontal</button>
                <button class="chip ${framingOrientation === 'v' ? 'is-active' : ''}" data-orient="v">Vertical</button>
              </div>
              <div class="ts-frame ts-frame--${framingOrientation}" id="ts-frame">
                <div class="ts-frame__loading">Buscando imagem do céu…</div>
                ${obj.sizeArcmin ? `<div class="ts-frame__outline" style="width:${Math.min(160, (obj.sizeArcmin / (framingOrientation === 'h' ? S30_FOV.w : S30_FOV.h)) * 100)}%"></div>` : ''}
              </div>
              <div class="ts-frame__credit">Céu real nessa posição (DSS2 · CDS/Aladin), Norte pra cima. O S30 é alt-azimutal: o quadro gira ao longo da noite.</div>`
              : '<p class="pv-muted">Sem coordenadas (RA/Dec) cadastradas pra mostrar o céu deste alvo.</p>'}
            <p class="ts-verdict ts-verdict--${v.cls}">${esc(v.text)}</p>
          </div>
          <div class="data-grid">
            ${dataRows.map(([label, value]) => `
              <div class="data-row"><span class="data-row__label">${label}</span><span class="data-row__leader"></span><span class="data-row__value">${esc(value)}</span></div>`).join('')}
          </div>
        </div>
      </div>`;
  }

  async function skyImageUrl(obj) {
    const ra = raHours(obj) * 15;
    const dec = decDeg(obj);
    const vertical = framingOrientation === 'v';
    const w = vertical ? 540 : 960;
    const h = vertical ? 960 : 540;
    const url = `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FDSS2%2Fcolor&width=${w}&height=${h}&fov=${(S30_FOV.w / 60).toFixed(4)}&projection=TAN&coordsys=icrs&ra=${ra.toFixed(4)}&dec=${dec.toFixed(4)}&format=jpg`;
    // guarda no aparelho: abre na hora da 2ª vez e funciona offline
    try {
      const cache = await caches.open(SKY_CACHE);
      let res = await cache.match(url);
      if (!res) {
        res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        await cache.put(url, res.clone());
      }
      return URL.createObjectURL(await res.blob());
    } catch (e) {
      return null;
    }
  }

  async function wireFraming(obj, dataRows) {
    document.querySelectorAll('[data-orient]').forEach((b) => b.addEventListener('click', () => {
      framingOrientation = b.dataset.orient;
      localStorage.setItem('s30-framing-orientation', framingOrientation);
      const panel = document.querySelector('.ts-framing');
      if (!panel) return;
      panel.outerHTML = framingHtml(obj, dataRows);
      wireFraming(obj, dataRows);
    }));
    const frame = document.getElementById('ts-frame');
    if (!frame) return;
    const url = await skyImageUrl(obj);
    const now = document.getElementById('ts-frame');
    if (!now) return;
    const loading = now.querySelector('.ts-frame__loading');
    if (url) {
      const img = new Image();
      img.className = 'ts-frame__img';
      img.alt = 'Céu na posição do alvo';
      img.onload = () => { if (loading) loading.remove(); };
      img.src = url;
      now.prepend(img);
    } else if (loading) {
      loading.textContent = navigator.onLine === false ? 'Sem internet — a imagem do céu aparece quando conectar.' : 'Não consegui buscar a imagem do céu agora.';
    }
  }

  return { heroHtml, progressHtml, whenShellHtml, fillWhen, framingHtml, wireFraming, dur };
})();
