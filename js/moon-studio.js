/**
 * MoonStudio - aba "Lua" do Estúdio de animação.
 *
 * Usa a solução geométrica que o MoonSolver já guarda em cada foto (centro, raio, rotação,
 * libração, posição do Sol) pra levar uma câmera de verdade até crateras e pousos da Apollo
 * DENTRO da sua foto. Nada é inventado: cada parada cai nas coordenadas reais.
 *
 * Modos:
 *  - tour:   passeio pelas crateras/mares que você escolher (já sugere as do terminador)
 *  - apollo: os pousos da Apollo visíveis na foto, em ordem cronológica, ligados por uma linha
 *
 * Exporta MP4 pelo mesmo gerador do voo pelas estrelas (FlyEngine.encodeVideo).
 */
window.MoonStudio = (function () {
  const E = () => window.FlyEngine;
  const L = () => window.Lunar;
  const MS = () => window.MoonSolver;
  const STORE = 's30-moon-studio';
  const MOON_KM = 3474.8;

  const MODES = {
    tour: { label: '🔭 Tour de crateras', hint: 'A câmera viaja pela sua foto e para nas formações que você escolher.' },
    apollo: { label: '🚀 Roteiro Apollo', hint: 'Os pousos da Apollo que aparecem na foto, em ordem cronológica, ligados por uma linha.' },
  };

  const PACES = {
    calmo: { label: 'Calmo', intro: 2.2, travel: 2.4, hold: 3.6, outro: 2.4 },
    normal: { label: 'Normal', intro: 1.8, travel: 1.9, hold: 2.8, outro: 2 },
    rapido: { label: 'Rápido', intro: 1.3, travel: 1.4, hold: 2.1, outro: 1.5 },
  };

  // dados dos pousos (fonte: NASA) — ordem cronológica
  const APOLLO = [
    { name: 'Apollo 11', date: '20 jul 1969', crew: 'Neil Armstrong e Buzz Aldrin', fact: 'Os primeiros passos humanos na Lua', kg: 21.6 },
    { name: 'Apollo 12', date: '19 nov 1969', crew: 'Pete Conrad e Alan Bean', fact: 'Pousou a ~180 m da sonda Surveyor 3, lançada 2 anos antes', kg: 34.3 },
    { name: 'Apollo 14', date: '5 fev 1971', crew: 'Alan Shepard e Edgar Mitchell', fact: 'Shepard bateu bolas de golfe na Lua', kg: 42.3 },
    { name: 'Apollo 15', date: '30 jul 1971', crew: 'David Scott e James Irwin', fact: 'Estreia do jipe lunar (LRV)', kg: 77.3 },
    { name: 'Apollo 16', date: '21 abr 1972', crew: 'John Young e Charles Duke', fact: 'Única missão nas terras altas lunares', kg: 95.7 },
    { name: 'Apollo 17', date: '11 dez 1972', crew: 'Eugene Cernan e Harrison Schmitt', fact: 'A última vez que humanos pisaram na Lua', kg: 110.5 },
  ];

  // qualidade do arquivo: o Instagram recomprime tudo, então mandar 14 Mbps só deixa o arquivo enorme
  const QUALITY = {
    insta: { label: 'Instagram', mbps: 6 },
    leve: { label: 'Leve', mbps: 3.5 },
    max: { label: 'Máxima', mbps: 14 },
  };
  const PREFERRED = ['Tycho', 'Copérnico', 'Kepler', 'Aristarco', 'Platão', 'Clávio', 'Posidônio', 'Eratóstenes', 'Arquimedes', 'Gassendi'];
  const KIND_LABEL = { c: 'Cratera', o: 'Relevo', m: 'Mar', p: 'Pouso' };

  let prefs = Object.assign({ format: '9:16', pace: 'normal', mode: 'tour', zoom: 55, read: 100, quality: 'insta', spot: 60 }, (function () { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } })());
  const savePrefs = () => { try { localStorage.setItem(STORE, JSON.stringify(prefs)); } catch (e) { /* sem storage */ } };
  let photoId = null;
  let picks = null; // Set de nomes escolhidos no tour
  let cur = null; // { p, bmp, sol, st, avail, k, R, cx, cy }
  let adj = { g: [0, 0], s: {} }; // ajuste fino da foto atual (em px da foto original): g = desvio geral, s = pontos marcados à mão
  let lastCam = null;
  const adjKey = (id) => 's30-moon-adj-' + id;
  const loadAdj = (id) => { try { const a = JSON.parse(localStorage.getItem(adjKey(id)) || 'null'); if (a && a.g && a.s) return a; } catch (e) { /* sem storage */ } return { g: [0, 0], s: {} }; };
  const saveAdj = (id) => { try { localStorage.setItem(adjKey(id), JSON.stringify(adj)); } catch (e) { /* sem storage */ } };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  const nf1 = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmtDate = (d) => new Date(d).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).replace(/\./g, '');

  function tabsHtml(active) {
    return `<div class="fs-tabs">
      <a class="fs-tab ${active === 'stars' ? 'fs-tab--on' : ''}" href="#/studio">✨ Estrelas</a>
      <a class="fs-tab ${active === 'moon' ? 'fs-tab--on' : ''}" href="#/studio/lua">🌙 Lua</a>
      <span class="fs-tab fs-tab--soon" title="Em breve">☀️ Sol</span>
    </div>`;
  }

  // ---------- fotos utilizáveis ----------

  function usablePhotos() {
    const all = (window.MoonView && window.MoonView.getPhotos) ? window.MoonView.getPhotos() : [];
    const ok = all.filter((p) => p.blob instanceof Blob && p.moonSolve && p.moonSolve.version === 2 && p.moonSolve.confident
      && p.moonSolve.forDate === new Date(p.captureDate).toISOString());
    return { all, ok };
  }

  // ---------- geometria: formações visíveis e iluminadas na foto ----------

  function buildAvail(sol, st, k) {
    const geo = sol.geo || MS().geometry(st);
    const D = Math.PI / 180;
    const sunV = (function () { const la = geo.sunLat * D; const lo = geo.sunLon * D; return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]; })();
    const VG = sol.vis ? Math.round(Math.sqrt(sol.vis.length)) : 0;
    const seen = (px, py) => {
      if (!VG) return null;
      const i = Math.floor(((px - sol.cx) / sol.r + 1) / 2 * VG); const j = Math.floor(((py - sol.cy) / sol.r + 1) / 2 * VG);
      if (i < 0 || j < 0 || i >= VG || j >= VG) return false;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (sol.vis[Math.min(VG - 1, Math.max(0, j + dj)) * VG + Math.min(VG - 1, Math.max(0, i + di))] === '1') return true;
      return false;
    };
    const out = [];
    L().FEATURES.forEach((f) => {
      const p = MS().toPixel(sol, geo, f.lat, f.lon);
      if (p.z < 0.3) return; // perto demais do limbo: distorce
      const sv = seen(p.px, p.py);
      let lit;
      if (sv !== null) lit = sv;
      else { const la = f.lat * D; const lo = f.lon * D; lit = (Math.cos(la) * Math.cos(lo)) * sunV[0] + (Math.cos(la) * Math.sin(lo)) * sunV[1] + Math.sin(la) * sunV[2] > 0.03; }
      if (!lit) return;
      const own = adj.s[f.name];
      const ax = own ? own[0] : p.px + adj.g[0]; const ay = own ? own[1] : p.py + adj.g[1];
      out.push({ f, x: ax * k, y: ay * k, pred: [p.px, p.py] });
    });
    return out;
  }

  function orderStops(list) {
    if (list.length < 3) return list.slice();
    const left = list.slice(); const out = [];
    let c = left.reduce((a, b) => (b.y < a.y ? b : a));
    while (c) {
      out.push(c); left.splice(left.indexOf(c), 1);
      let best = null; let bd = Infinity;
      left.forEach((n) => { const d = Math.hypot(n.x - c.x, n.y - c.y); if (d < bd) { bd = d; best = n; } });
      c = best;
    }
    return out;
  }

  function defaultPicks(avail, st) {
    const names = new Set(avail.map((a) => a.f.name));
    const s = new Set();
    L().highlights(st, 8).forEach((f) => { if (names.has(f.name) && f.kind === 'c' && s.size < 6) s.add(f.name); });
    PREFERRED.forEach((n) => { if (names.has(n) && s.size < 6) s.add(n); });
    return s;
  }

  // ---------- montagem da animação ----------

  function buildTour(fk) {
    const fmt = E().FORMATS[fk || prefs.format]; const W = fmt.w; const H = fmt.h;
    const P = PACES[prefs.pace] || PACES.normal;
    const { R, cx, cy, avail, st } = cur;
    const s0 = Math.min((W * 0.92) / (2 * R), (H * 0.72) / (2 * R));
    const smax = s0 * (1.8 + 3.2 * (prefs.zoom / 100));
    const base = Math.min(W, H * 0.75);
    const YF = 0.4; // onde o alvo aparece na tela (acima do texto)
    const wide = { x: cx, y: cy + (0.5 - 0.42) * H / s0, s: s0 };

    let stops;
    if (prefs.mode === 'apollo') {
      stops = APOLLO.map((a) => avail.find((v) => v.f.name === a.name)).filter(Boolean);
    } else {
      stops = orderStops(avail.filter((a) => picks && picks.has(a.f.name)));
    }
    const total = prefs.mode === 'apollo' ? APOLLO.length : stops.length;
    stops = stops.map((a, i) => {
      const f = a.f;
      const regionKm = f.kind === 'p' ? 500 : Math.max(f.km, 150);
      const px = (regionKm / MOON_KM) * 2 * R;
      const s = clamp((base * 0.45) / px, s0 * 1.6, smax);
      return { a, f, i, s, cam: { x: a.x, y: a.y + (0.5 - YF) * H / s, s } };
    });

    const words = (c) => [c.kicker, c.title].concat(c.lines || []).join(' ').split(/\s+/).filter(Boolean).length;
    const readT = (c, k) => (1.2 + words(c) / 3.2) * (prefs.read / 100) * k + 0.8;
    const tmp = { st, mode: prefs.mode, stops };
    const segs = []; let t = 0;
    const add = (kind, dur, extra) => { segs.push(Object.assign({ kind, t0: t, t1: t + dur }, extra)); t += dur; };
    add('hold', Math.max(P.intro, readT(introCaption(tmp, false), 0.6)), { cam: wide, push: 0.04, wide: true, caption: 'intro' });
    let prev = wide;
    stops.forEach((sp) => {
      add('travel', P.travel, { from: prev, to: sp.cam, stop: sp, prevStop: sp.i ? stops[sp.i - 1] : null });
      add('hold', Math.max(P.hold, readT(stopCaption(sp, prefs.mode), 1)), { cam: sp.cam, push: 0.07, stop: sp, caption: 'stop' });
      prev = sp.cam;
    });
    if (stops.length) add('travel', P.travel, { from: prev, to: wide, stop: null, prevStop: stops[stops.length - 1], back: true });
    add('hold', Math.max(P.outro, readT(introCaption(tmp, true), 0.6)), { cam: wide, push: 0.03, wide: true, caption: 'outro' });

    return { W, H, s0, wide, stops, segs, total: t, count: total, st, mode: prefs.mode };
  }

  function camAt(seg, t) {
    const u = clamp((t - seg.t0) / (seg.t1 - seg.t0), 0, 1);
    if (seg.kind === 'hold') {
      const c = seg.cam; const e = ease(u);
      return { x: c.x, y: c.y, s: c.s * (1 + seg.push * e), u };
    }
    const a = seg.from; const b = seg.to; const e = ease(u);
    const wv = seg.tourW / Math.min(a.s, b.s);
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const dip = clamp(0.35 * dist / wv, 0, Math.log(Math.min(a.s, b.s) / seg.s0));
    const ls = Math.log(a.s) + (Math.log(b.s) - Math.log(a.s)) * e - dip * Math.sin(Math.PI * u);
    return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, s: Math.exp(ls), u, e };
  }

  // ---------- desenho ----------

  function wrap(ctx, text, maxW) {
    const words = String(text).split(/\s+/); const lines = []; let line = '';
    words.forEach((w) => {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
    });
    if (line) lines.push(line);
    return lines;
  }

  function caption(ctx, tour, alpha, c) {
    if (alpha <= 0.01) return;
    const { W, H } = tour; const u = Math.min(W, H) / 1080;
    const maxW = Math.min(W * 0.86, 1000 * u);
    const x = W * 0.07;
    const bottom = H - (H > W ? H * 0.11 : H * 0.07);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.font = `500 ${34 * u}px system-ui, sans-serif`;
    const bodyLines = (c.lines || []).flatMap((l) => wrap(ctx, l, maxW));
    const lh = 44 * u;
    const bodyH = bodyLines.length * lh;
    ctx.font = `700 ${78 * u}px Georgia, serif`;
    const titleLines = wrap(ctx, c.title, maxW);
    const th = titleLines.length * 86 * u;
    const blockH = 38 * u + th + bodyH + 20 * u;
    const top = bottom - blockH;
    // degradê atrás do texto
    const g = ctx.createLinearGradient(0, top - 140 * u, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.45, 'rgba(0,0,0,.62)'); g.addColorStop(1, 'rgba(0,0,0,.82)');
    ctx.fillStyle = g; ctx.fillRect(0, top - 140 * u, W, H - top + 140 * u);
    let y = top + 26 * u;
    ctx.font = `600 ${26 * u}px system-ui, sans-serif`; ctx.fillStyle = c.accent || '#ffb98a';
    ctx.fillText(String(c.kicker || '').toUpperCase(), x, y);
    y += 18 * u;
    ctx.font = `700 ${78 * u}px Georgia, serif`; ctx.fillStyle = '#fff';
    titleLines.forEach((l) => { y += 80 * u; ctx.fillText(l, x, y); y += 6 * u; });
    ctx.font = `500 ${34 * u}px system-ui, sans-serif`; ctx.fillStyle = 'rgba(255,255,255,.88)';
    y += 6 * u;
    bodyLines.forEach((l) => { y += lh; ctx.fillText(l, x, y); });
    ctx.restore();
  }

  function stopCaption(sp, mode) {
    const f = sp.f;
    if (mode === 'apollo') {
      const ap = APOLLO.find((a) => a.name === f.name) || {};
      const n = APOLLO.indexOf(ap) + 1;
      return { kicker: `Pouso ${n} de ${APOLLO.length} · ${ap.date || ''}`, title: f.name, lines: [ap.crew, `${ap.fact} · ${nf1(ap.kg)} kg de amostras`], accent: '#ff9b8a' };
    }
    return { kicker: `${KIND_LABEL[f.kind] || 'Formação'}${f.km ? ' · ' + Math.round(f.km).toLocaleString('pt-BR') + ' km' : ''}`, title: f.name, lines: [f.desc] };
  }

  function introCaption(tour, outro) {
    const st = tour.st; const p = cur.p;
    if (tour.mode === 'apollo') {
      if (outro) {
        const all = tour.stops.length === APOLLO.length;
        const kg = APOLLO.filter((a) => tour.stops.some((s) => s.f.name === a.name)).reduce((s, a) => s + a.kg, 0);
        return all
          ? { kicker: 'Programa Apollo · 1969–1972', title: '12 pessoas, 6 pousos', lines: ['382 kg de rocha e solo lunar trazidos para a Terra'], accent: '#ff9b8a' }
          : { kicker: 'Programa Apollo', title: `${tour.stops.length} pouso${tour.stops.length > 1 ? 's' : ''} nesta foto`, lines: [`${nf1(kg)} kg de amostras coletadas nesses locais`], accent: '#ff9b8a' };
      }
      return { kicker: `Lua · ${fmtDate(p.captureDate)}`, title: 'Onde pisamos na Lua', lines: [`${st.phaseName}, ${Math.round(st.illum)}% iluminada`], accent: '#ff9b8a' };
    }
    return { kicker: `Lua · ${fmtDate(p.captureDate)}`, title: st.phaseName, lines: [`${Math.round(st.illum)}% iluminada · ${tour.stops.length} parada${tour.stops.length === 1 ? '' : 's'} no relevo`] };
  }

  function drawFrame(ctx, tour, t) {
    const { W, H } = tour; const { bmp, k } = cur;
    t = clamp(t, 0, tour.total - 1e-6);
    const seg = tour.segs.find((s) => t >= s.t0 && t < s.t1) || tour.segs[tour.segs.length - 1];
    seg.tourW = W; seg.s0 = tour.s0;
    const cam = camAt(seg, t);
    lastCam = { x: cam.x, y: cam.y, s: cam.s };
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2 - cam.x * cam.s, H / 2 - cam.y * cam.s);
    ctx.scale(cam.s, cam.s);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0);
    const px = 1 / cam.s; // 1 pixel de tela, em coordenadas da imagem
    const wpx = Math.min(W, H) / 1080;

    // linha do roteiro Apollo + pontos
    if (tour.mode === 'apollo') {
      const last = tour.stops.length - 1;
      let reached;
      if (seg.caption === 'intro') reached = -1;
      else if (seg.caption === 'outro' || seg.back) reached = last;
      else if (seg.kind === 'travel') reached = seg.stop.i - 1;
      else reached = seg.stop.i;
      ctx.lineWidth = 3.2 * wpx * px; ctx.setLineDash([12 * wpx * px, 8 * wpx * px]); ctx.strokeStyle = 'rgba(255,170,150,.95)';
      ctx.beginPath();
      for (let i = 0; i <= reached; i++) { const a = tour.stops[i].a; if (i === 0) ctx.moveTo(a.x, a.y); else ctx.lineTo(a.x, a.y); }
      if (seg.kind === 'travel' && !seg.back && seg.prevStop) {
        const a = seg.prevStop.a; const b = seg.stop.a; const e = cam.e;
        ctx.moveTo(a.x, a.y); ctx.lineTo(a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e);
      }
      ctx.stroke(); ctx.setLineDash([]);
      tour.stops.forEach((sp, i) => {
        const show = seg.wide ? 0.55 : (i <= reached || (seg.stop && seg.stop.i === i && seg.kind === 'hold') ? 1 : 0.35);
        ctx.globalAlpha = show; ctx.fillStyle = '#ff7a6b'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.6 * wpx * px;
        ctx.beginPath(); ctx.arc(sp.a.x, sp.a.y, 6 * wpx * px, 0, 6.2832); ctx.fill(); ctx.stroke();
      });
      ctx.globalAlpha = 1;
    }

    ctx.restore();

    // destaque da formação: escurece o entorno em degradê e desenha o anel por cima
    if (seg.kind === 'hold' && seg.stop) {
      const sp = seg.stop; const f = sp.f;
      const e = ease(clamp((t - seg.t0) / 0.8, 0, 1)) * clamp((seg.t1 - t) / 0.4, 0, 1); // entra no começo, sai no fim
      const sx = (sp.a.x - cam.x) * cam.s + W / 2; const sy = (sp.a.y - cam.y) * cam.s + H / 2;
      const col = tour.mode === 'apollo' ? '255,140,120' : '255,226,150';
      const pulse = 0.5 + 0.5 * Math.sin((t - seg.t0) * 4.2);
      let rs = 0; // raio do anel na tela
      if (f.kind === 'p') rs = (26 + 8 * pulse) * wpx;
      else if (f.kind !== 'm') rs = Math.max(((f.km / 2) / MOON_KM) * 2 * cur.R * 0.9 * cam.s * 1.08, 24 * wpx);
      const strength = (prefs.spot / 100) * 0.72;
      if (strength > 0 && rs > 0) {
        const inner = rs * 2.2 + 30 * wpx; const outer = inner + Math.min(W, H) * 0.55;
        const g = ctx.createRadialGradient(sx, sy, inner, sx, sy, outer);
        g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${(strength * e).toFixed(3)})`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      }
      if (rs > 0 && e > 0.01) {
        const prog = ease(clamp((t - seg.t0) / 0.7, 0, 1));
        const a0 = -Math.PI / 2; const a1 = a0 + 6.2832 * prog;
        ctx.save(); ctx.lineCap = 'round';
        ctx.strokeStyle = `rgba(0,0,0,${(0.7 * e).toFixed(3)})`; ctx.lineWidth = 8 * wpx; // contorno escuro: separa do relevo claro
        ctx.beginPath(); ctx.arc(sx, sy, rs, a0, a1); ctx.stroke();
        ctx.shadowColor = `rgba(${col},.95)`; ctx.shadowBlur = 16 * wpx;
        ctx.strokeStyle = `rgba(${col},${e.toFixed(3)})`; ctx.lineWidth = 4 * wpx;
        ctx.beginPath(); ctx.arc(sx, sy, rs, a0, a1); ctx.stroke();
        if (f.kind === 'p') { ctx.fillStyle = `rgba(255,122,107,${e.toFixed(3)})`; ctx.beginPath(); ctx.arc(sx, sy, 7 * wpx, 0, 6.2832); ctx.fill(); }
        ctx.restore();
      }
    }

    // textos
    if (seg.caption === 'stop') {
      const a = Math.min(1, (t - seg.t0) / 0.45) * Math.min(1, (seg.t1 - t) / 0.35);
      caption(ctx, tour, clamp(a, 0, 1), stopCaption(seg.stop, tour.mode));
    } else if (seg.caption === 'intro') {
      caption(ctx, tour, Math.min(1, (seg.t1 - t) / 0.4) * Math.min(1, (t - seg.t0) / 0.3 + 0.35), introCaption(tour, false));
    } else if (seg.caption === 'outro') {
      caption(ctx, tour, Math.min(1, (t - seg.t0) / 0.5) * Math.min(1, (seg.t1 - t) / 0.4 + 0.2), introCaption(tour, true));
    }
  }

  // ---------- carregar foto ----------

  async function loadPhoto(p) {
    const bmp0 = await E().fileToBitmap(p.blob);
    let bmp = bmp0;
    const w = bmp0.naturalWidth || bmp0.width; const h = bmp0.naturalHeight || bmp0.height;
    const cap = (navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 820) ? 3000 : 5000;
    if (Math.max(w, h) > cap) { // reduz foto muito grande pra não estourar a memória
      const kk = cap / Math.max(w, h);
      const c = document.createElement('canvas'); c.width = Math.round(w * kk); c.height = Math.round(h * kk);
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp0, 0, 0, c.width, c.height);
      bmp = c;
    }
    const sol = p.moonSolve;
    const k = (bmp.naturalWidth || bmp.width) / sol.imgW;
    const st = L().state(new Date(p.captureDate), null);
    adj = loadAdj(p.id);
    const avail = buildAvail(sol, st, k);
    return { p, bmp, sol, st, avail, k, R: sol.r * k, cx: sol.cx * k, cy: sol.cy * k };
  }

  // ---------- página ----------

  function render(root) {
    const { all, ok } = usablePhotos();
    const fmts = E().FORMATS;
    root.innerHTML = `
      <div class="detail-view fs-view">
        <button class="detail-back" id="btn-back">← Voltar</button>
        <h1 class="detail-title__name">🎬 Estúdio de animação</h1>
        ${tabsHtml('moon')}
        <p class="fs-sub">Animações com as suas fotos da Lua. A câmera viaja pela própria foto até formações e pousos reais, nas coordenadas certas. Exporte em MP4 pro Instagram.</p>
        <div class="fs-grid">
          <div class="fs-stage">
            <div class="fs-preview" id="fs-preview">
              <canvas id="fs-canvas"></canvas>
              <div class="fs-empty" id="fs-empty">Escolha uma foto da Lua ao lado.</div>
              <div class="fs-busy" id="fs-busy" hidden>Carregando a foto…</div>
            </div>
            <div class="fs-transport">
              <button class="fs-tbtn" id="fs-play" aria-label="Pausar">❚❚</button>
              <button class="fs-tbtn" id="fs-restart" aria-label="Recomeçar">↺</button>
              <input type="range" id="fs-scrub" min="0" max="1000" value="0" aria-label="Posição na animação" />
              <span class="fs-time" id="fs-time">0,0 s</span>
            </div>
            <div class="fs-info" id="fs-info"></div>
          </div>
          <div class="fs-panel">
            <section class="fs-sec">
              <div class="fs-sec__title">1 · Foto</div>
              ${ok.length ? `<div class="ms-photos" id="ms-photos">
                ${ok.map((p) => `<button class="ms-photo ${p.id === photoId ? 'ms-photo--on' : ''}" data-id="${p.id}" title="${esc(fmtDate(p.captureDate))}">${p.thumbUrl ? `<img src="${p.thumbUrl}" alt="" loading="lazy">` : ''}<span>${esc(fmtDate(p.captureDate))}</span></button>`).join('')}
              </div>` : '<p class="hint">Nenhuma foto da Lua reconhecida ainda.</p>'}
              ${all.length > ok.length ? `<p class="hint">${all.length - ok.length} foto(s) da Lua ainda sem reconhecimento: abra a foto na página Lua pra o app reconhecer o disco, e ela aparece aqui.</p>` : ''}
              <div class="fs-status" id="fs-status"></div>
            </section>
            <section class="fs-sec">
              <div class="fs-sec__title">2 · Animação</div>
              <div class="fs-chips" id="ms-modes">
                ${Object.entries(MODES).map(([k, m]) => `<button class="mn-layer ${prefs.mode === k ? 'mn-layer--on' : ''}" data-mode="${k}">${m.label}</button>`).join('')}
              </div>
              <div class="fs-hint" id="ms-modehint">${MODES[prefs.mode].hint}</div>
              <div id="ms-picks"></div>
            </section>
            <section class="fs-sec" id="ms-adj-sec" hidden>
              <div class="fs-sec__title">3 · Ajuste fino</div>
              <div class="fs-hint">Se o anel não caiu em cima da formação: escolha a parada, toque na prévia no centro da cratera (ou use as setas, 1 pixel por toque). O ajuste fica salvo pra essa foto.</div>
              <div class="ms-chips" id="ms-adj-stops"></div>
              <div class="ms-nudge" id="ms-nudge">
                <button class="mn-layer" data-nudge="-1,0" aria-label="Esquerda">←</button>
                <button class="mn-layer" data-nudge="0,-1" aria-label="Cima">↑</button>
                <button class="mn-layer" data-nudge="0,1" aria-label="Baixo">↓</button>
                <button class="mn-layer" data-nudge="1,0" aria-label="Direita">→</button>
              </div>
              <label class="fs-check"><input type="checkbox" id="ms-adj-all" checked /> Aplicar o mesmo desvio às outras paradas <small>(o erro costuma ser igual na foto toda)</small></label>
              <button class="fs-link" id="ms-adj-reset">Desfazer os ajustes desta foto</button>
            </section>
            <section class="fs-sec">
              <div class="fs-sec__title">4 · Formato e ritmo</div>
              <div class="fs-chips" id="fs-formats">
                ${Object.entries(fmts).map(([k, f]) => `<button class="mn-layer ${prefs.format === k ? 'mn-layer--on' : ''}" data-format="${k}">${f.label}</button>`).join('')}
              </div>
              <div class="fs-chips" id="ms-paces">
                ${Object.entries(PACES).map(([k, pc]) => `<button class="mn-layer ${prefs.pace === k ? 'mn-layer--on' : ''}" data-pace="${k}">${pc.label}</button>`).join('')}
              </div>
              <label class="fs-slider">
                <span class="fs-slider__head"><span>Aproximação máxima</span><output id="ms-out-zoom">${prefs.zoom}%</output></span>
                <input type="range" min="0" max="100" step="1" value="${prefs.zoom}" id="ms-zoom" />
              </label>
              <label class="fs-slider">
                <span class="fs-slider__head"><span>Destaque da formação (escurece o entorno)</span><output id="ms-out-spot">${prefs.spot}%</output></span>
                <input type="range" min="0" max="100" step="5" value="${prefs.spot}" id="ms-spot" />
              </label>
              <label class="fs-slider">
                <span class="fs-slider__head"><span>Tempo de leitura dos textos</span><output id="ms-out-read">${prefs.read}%</output></span>
                <input type="range" min="50" max="250" step="10" value="${prefs.read}" id="ms-read" />
              </label>
              <div class="fs-hint">100% = leitura tranquila (cerca de 3 palavras por segundo). Aumente se ainda estiver rápido.</div>
              <div class="fs-hint">Fotos com pouca resolução ficam borradas se aproximar demais: se a foto pixelar, reduza.</div>
            </section>
            <section class="fs-sec">
              <div class="fs-sec__title">5 · Vídeo</div>
              <div class="fs-chips" id="ms-quality">
                ${Object.entries(QUALITY).map(([k, q]) => `<button class="mn-layer ${prefs.quality === k ? 'mn-layer--on' : ''}" data-quality="${k}">${q.label}</button>`).join('')}
              </div>
              <div class="fs-hint" id="ms-est"></div>
              <button class="btn-primary" id="fs-export" disabled>🎬 Gerar vídeo</button>
              <button class="btn-secondary" id="fs-pack" disabled>📲 Pacote Instagram (feed 4:5 + Reels/Stories 9:16)</button>
              <div class="fs-hint">O Instagram recomprime o arquivo, então o modo <strong>Instagram</strong> (6 Mbps) já sai pronto pra postar e bem menor que o modo Máxima.</div>
              <div class="fs-progress" id="fs-progress" hidden><div class="fs-progress__bar" id="fs-bar"></div><span id="fs-ptxt"></span><button class="fs-link" id="fs-cancel">Cancelar</button></div>
              <div class="fs-result" id="fs-result" hidden></div>
            </section>
          </div>
        </div>
      </div>`;

    const $ = (s) => root.querySelector(s);
    const canvas = $('#fs-canvas'); const ctx = canvas.getContext('2d');
    const preview = $('#fs-preview');
    let tour = null; let playing = true; let t = 0; let last = performance.now();
    let exporting = false; let cancelExport = false; let resultUrl = null;

    $('#btn-back').addEventListener('click', () => { history.length > 1 ? history.back() : (location.hash = '#/'); });
    const setStatus = (msg, cls) => { const s = $('#fs-status'); s.textContent = msg || ''; s.className = 'fs-status' + (cls ? ' fs-status--' + cls : ''); };

    function setAspect() {
      const f = fmts[prefs.format];
      const stage = root.querySelector('.fs-stage');
      const availW = stage.clientWidth || 360;
      const top = preview.getBoundingClientRect().top + window.scrollY;
      const availH = Math.max(320, window.innerWidth < 900 ? window.innerHeight * 0.72 : window.innerHeight - Math.min(top, 220) - 90);
      const kk = Math.min(availW / f.w, availH / f.h);
      preview.style.width = Math.floor(f.w * kk) + 'px'; preview.style.height = Math.floor(f.h * kk) + 'px';
    }
    window.addEventListener('resize', function onResize() { if (!canvas.isConnected) { window.removeEventListener('resize', onResize); return; } setAspect(); });
    function sizeCanvas() {
      const r = preview.getBoundingClientRect();
      const kk = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(2, Math.round(r.width * kk)); const h = Math.max(2, Math.round(r.height * kk));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    }

    function picksHtml() {
      const box = $('#ms-picks');
      if (!cur) { box.innerHTML = ''; return; }
      if (prefs.mode === 'apollo') {
        const n = APOLLO.filter((a) => cur.avail.some((v) => v.f.name === a.name)).length;
        box.innerHTML = n ? `<div class="fs-hint">${n} de ${APOLLO.length} pousos aparecem iluminados nesta foto. (A Apollo 13 não pousou.)</div>` : '<div class="fs-status fs-status--warn">Nenhum pouso da Apollo está iluminado nesta foto. Tente uma foto de Lua mais cheia.</div>';
        return;
      }
      const list = cur.avail.filter((a) => a.f.kind !== 'p').sort((a, b) => a.f.name.localeCompare(b.f.name, 'pt-BR'));
      box.innerHTML = `<div class="fs-hint">Paradas do passeio (${picks.size} escolhida${picks.size === 1 ? '' : 's'}):</div>
        <div class="ms-chips">${list.map((a) => `<button class="mn-layer ${picks.has(a.f.name) ? 'mn-layer--on' : ''}" data-pick="${esc(a.f.name)}">${esc(a.f.name)}</button>`).join('')}</div>`;
      box.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => {
        const n = b.dataset.pick; if (picks.has(n)) picks.delete(n); else picks.add(n);
        b.classList.toggle('mn-layer--on'); picksHtml(); rebuild(true);
      }));
    }

    function estimate() {
      const el = $('#ms-est'); if (!el) return;
      if (!tour) { el.textContent = ''; return; }
      const mb = (QUALITY[prefs.quality].mbps * tour.total) / 8;
      el.textContent = `Tamanho estimado: ~${Math.round(mb)} MB (${QUALITY[prefs.quality].mbps} Mbps · ${nf1(tour.total).replace(',0', '')} s)`;
    }
    root.querySelectorAll('[data-quality]').forEach((b) => b.addEventListener('click', () => {
      prefs.quality = b.dataset.quality; savePrefs();
      root.querySelectorAll('[data-quality]').forEach((x) => x.classList.toggle('mn-layer--on', x === b));
      estimate();
    }));
    function rebuild(keepT) {
      if (!cur) return;
      tour = buildTour();
      const ready = tour.stops.length > 0;
      $('#fs-export').disabled = !ready; $('#fs-pack').disabled = !ready;
      estimate();
      $('#fs-empty').hidden = true;
      $('#fs-info').textContent = ready ? `${tour.stops.length} parada${tour.stops.length === 1 ? '' : 's'} · ${nf1(tour.total).replace(',0', '')} s · ${tour.W}×${tour.H}` : (prefs.mode === 'apollo' ? '' : 'Escolha pelo menos uma formação.');
      if (!keepT) { t = 0; playing = true; $('#fs-play').textContent = '❚❚'; }
      if (t > tour.total) t = 0;
      if (adjName && ready) gotoStop(adjName);
      adjChips();
    }

    let adjName = null;
    function gotoStop(name) {
      const seg = tour && tour.segs.find((x) => x.kind === 'hold' && x.stop && x.stop.f.name === name);
      if (!seg) return;
      t = seg.t0 + Math.min(1.3, (seg.t1 - seg.t0) * 0.6); playing = false; $('#fs-play').textContent = '▶';
    }
    function adjChips() {
      const sec = $('#ms-adj-sec');
      sec.hidden = !(tour && tour.stops.length);
      if (sec.hidden) return;
      if (adjName && !tour.stops.some((x) => x.f.name === adjName)) adjName = null;
      $('#ms-adj-stops').innerHTML = tour.stops.map((x) => `<button class="mn-layer ${x.f.name === adjName ? 'mn-layer--on' : ''}" data-adj="${esc(x.f.name)}">${esc(x.f.name)}${adj.s[x.f.name] ? ' ✓' : ''}</button>`).join('');
      $('#ms-adj-stops').querySelectorAll('[data-adj]').forEach((b) => b.addEventListener('click', () => { adjName = b.dataset.adj; adjChips(); gotoStop(adjName); }));
    }
    // move a parada escolhida pra (nx, ny) em px da foto original; opcionalmente vale pras demais
    function moveStop(nx, ny) {
      const a = cur.avail.find((v) => v.f.name === adjName); if (!a) return;
      if ($('#ms-adj-all').checked) { adj.g = [nx - a.pred[0], ny - a.pred[1]]; delete adj.s[adjName]; } else adj.s[adjName] = [nx, ny];
      saveAdj(cur.p.id);
      cur.avail = buildAvail(cur.sol, cur.st, cur.k);
      rebuild(true); adjChips(); gotoStop(adjName);
    }
    preview.addEventListener('click', (e) => {
      if (!adjName || !tour || !lastCam) return;
      const r = canvas.getBoundingClientRect();
      const fx = ((e.clientX - r.left) / r.width) * tour.W; const fy = ((e.clientY - r.top) / r.height) * tour.H;
      moveStop((lastCam.x + (fx - tour.W / 2) / lastCam.s) / cur.k, (lastCam.y + (fy - tour.H / 2) / lastCam.s) / cur.k);
    });
    root.querySelectorAll('[data-nudge]').forEach((b) => b.addEventListener('click', () => {
      if (!adjName || !cur) return;
      const a = cur.avail.find((v) => v.f.name === adjName); if (!a) return;
      const [dx, dy] = b.dataset.nudge.split(',').map(Number);
      moveStop(a.x / cur.k + dx / cur.k, a.y / cur.k + dy / cur.k);
    }));
    $('#ms-adj-reset').addEventListener('click', () => {
      adj = { g: [0, 0], s: {} }; saveAdj(cur.p.id);
      cur.avail = buildAvail(cur.sol, cur.st, cur.k); rebuild(true); adjChips();
    });

    async function selectPhoto(id) {
      const p = ok.find((x) => x.id === id); if (!p) return;
      photoId = id; setStatus('', '');
      root.querySelectorAll('.ms-photo').forEach((b) => b.classList.toggle('ms-photo--on', Number(b.dataset.id) === id || b.dataset.id === String(id)));
      $('#fs-busy').hidden = false; $('#fs-export').disabled = true;
      try {
        cur = await loadPhoto(p);
        picks = defaultPicks(cur.avail, cur.st); adjName = null;
        picksHtml(); rebuild();
        setStatus(`✓ ${cur.avail.length} formações iluminadas e visíveis nesta foto.`, 'ok');
      } catch (e) {
        cur = null; tour = null;
        setStatus('Não consegui abrir a foto: ' + (e.message || e), 'err');
      } finally { $('#fs-busy').hidden = true; }
    }

    root.querySelectorAll('.ms-photo').forEach((b) => b.addEventListener('click', () => selectPhoto(Number(b.dataset.id))));
    root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
      prefs.mode = b.dataset.mode; savePrefs();
      root.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('mn-layer--on', x === b));
      $('#ms-modehint').textContent = MODES[prefs.mode].hint;
      picksHtml(); rebuild();
    }));
    root.querySelectorAll('[data-format]').forEach((b) => b.addEventListener('click', () => {
      prefs.format = b.dataset.format; savePrefs();
      root.querySelectorAll('[data-format]').forEach((x) => x.classList.toggle('mn-layer--on', x === b));
      setAspect(); rebuild(true);
    }));
    root.querySelectorAll('[data-pace]').forEach((b) => b.addEventListener('click', () => {
      prefs.pace = b.dataset.pace; savePrefs();
      root.querySelectorAll('[data-pace]').forEach((x) => x.classList.toggle('mn-layer--on', x === b));
      rebuild();
    }));
    $('#ms-read').addEventListener('input', (e) => { prefs.read = Number(e.target.value); $('#ms-out-read').textContent = prefs.read + '%'; savePrefs(); rebuild(true); });
    $('#ms-spot').addEventListener('input', (e) => { prefs.spot = Number(e.target.value); $('#ms-out-spot').textContent = prefs.spot + '%'; savePrefs(); });
    $('#ms-zoom').addEventListener('input', (e) => { prefs.zoom = Number(e.target.value); $('#ms-out-zoom').textContent = prefs.zoom + '%'; savePrefs(); rebuild(true); });

    $('#fs-play').addEventListener('click', () => { playing = !playing; $('#fs-play').textContent = playing ? '❚❚' : '▶'; if (playing && tour && t >= tour.total) t = 0; });
    $('#fs-restart').addEventListener('click', () => { t = 0; playing = true; $('#fs-play').textContent = '❚❚'; });
    $('#fs-scrub').addEventListener('input', (e) => { if (!tour) return; t = (Number(e.target.value) / 1000) * tour.total; playing = false; $('#fs-play').textContent = '▶'; });
    $('#fs-cancel').addEventListener('click', () => { cancelExport = true; });

    const outUrls = [];
    async function runExport(keys) {
      if (!cur || exporting) return;
      exporting = true; cancelExport = false;
      const btns = [$('#fs-export'), $('#fs-pack')]; btns.forEach((x) => { x.disabled = true; });
      const res = $('#fs-result'); res.hidden = true; res.innerHTML = '';
      outUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
      $('#fs-progress').hidden = false;
      const bar = $('#fs-bar'); const ptxt = $('#fs-ptxt');
      const bitrate = QUALITY[prefs.quality].mbps * 1e6;
      try {
        for (let i = 0; i < keys.length; i++) {
          const fk = keys[i]; const tr = buildTour(fk); const t0 = performance.now();
          const label = keys.length > 1 ? `Vídeo ${i + 1} de ${keys.length} (${E().FORMATS[fk].label})` : 'Gerando';
          const out = await E().encodeVideo(tr.W, tr.H, tr.total, (c, W, H, u) => { c.setTransform(1, 0, 0, 1, 0, 0); drawFrame(c, tr, u * tr.total); }, {
            fps: 30, bitrate,
            isCancelled: () => cancelExport,
            onProgress: (f) => { bar.style.width = (f * 100).toFixed(1) + '%'; ptxt.textContent = `${label}… ${Math.round(f * 100)}%`; },
          });
          const url = URL.createObjectURL(out.blob); outUrls.push(url);
          const name = `lua-${prefs.mode}-${fk.replace(':', 'x')}.${out.ext}`;
          const file = new File([out.blob], name, { type: out.mime });
          const canShare = navigator.canShare && navigator.canShare({ files: [file] });
          const box = document.createElement('div'); box.className = 'ms-out';
          box.innerHTML = `
            <div class="fs-sec__title">${esc(E().FORMATS[fk].label)}</div>
            <video src="${url}" controls loop muted playsinline></video>
            <div class="fs-result__meta">${tr.W}×${tr.H} · ${nf1(tr.total)} s · ${(out.blob.size / 1048576).toFixed(1).replace('.', ',')} MB · ${out.ext.toUpperCase()} · pronto em ${((performance.now() - t0) / 1000).toFixed(0)} s</div>
            ${out.ext !== 'mp4' ? '<div class="fs-status fs-status--warn">Este navegador só gerou WebM. O Instagram prefere MP4: no Chrome do computador sai em MP4.</div>' : ''}
            ${fk === '9:16' && tr.total > 60 ? '<div class="fs-status fs-status--warn">Passa de 60 s: no Stories pode ser cortado em partes. Baixe o "Tempo de leitura" ou use o ritmo Rápido se quiser caber.</div>' : ''}
            <div class="fs-result__actions">
              ${canShare ? '<button class="btn-primary" data-share>Compartilhar…</button>' : ''}
              <a class="btn-secondary fs-dl" href="${url}" download="${esc(name)}">⬇ Baixar vídeo</a>
            </div>`;
          const sh = box.querySelector('[data-share]');
          if (sh) sh.addEventListener('click', () => navigator.share({ files: [file] }).catch(() => {}));
          res.appendChild(box); res.hidden = false;
        }
      } catch (err) {
        if (String(err && err.message) !== 'cancelado') {
          res.hidden = false;
          const d = document.createElement('div'); d.className = 'fs-status fs-status--err';
          d.textContent = 'Não consegui gerar o vídeo: ' + (err.message || err); res.appendChild(d);
        }
      } finally { exporting = false; btns.forEach((x) => { x.disabled = !(tour && tour.stops.length); }); $('#fs-progress').hidden = true; }
    }
    $('#fs-export').addEventListener('click', () => runExport([prefs.format]));
    $('#fs-pack').addEventListener('click', () => runExport(['4:5', '9:16']));

    function frame(now) {
      if (!canvas.isConnected) return;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (tour && cur) {
        if (playing) { t += dt; if (t >= tour.total) { t = tour.total; playing = false; $('#fs-play').textContent = '▶'; } }
        sizeCanvas();
        const f = canvas.width / tour.W;
        ctx.setTransform(f, 0, 0, f, 0, 0);
        drawFrame(ctx, tour, t);
        $('#fs-scrub').value = Math.round((t / tour.total) * 1000);
        $('#fs-time').textContent = nf1(t) + ' s';
      }
      requestAnimationFrame(frame);
    }

    setAspect();
    requestAnimationFrame(frame);
    if (photoId && ok.some((p) => p.id === photoId)) selectPhoto(photoId);
    else if (ok.length) selectPhoto(ok[0].id);
  }

  return { render, tabsHtml };
})();
