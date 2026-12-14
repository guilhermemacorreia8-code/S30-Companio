/**
 * InstaView - prepara uma foto pro Instagram: escolhe a foto, o formato (feed, quadrado, Reels),
 * o enquadramento (arrastar + zoom), as informações sobre a imagem, uma animação opcional
 * (vira vídeo MP4) e gera a legenda com hashtags. No fim, compartilha ou baixa.
 *
 * Rotas: #/insta (escolher a foto) e #/insta/<id da foto> (editor).
 */
window.InstaView = (function () {
  const STORE = 's30-insta';
  const FORMATS = {
    '4:5': { w: 1080, h: 1350, label: 'Feed 4:5' },
    '1:1': { w: 1080, h: 1080, label: 'Quadrado' },
    '9:16': { w: 1080, h: 1920, label: 'Reels / Story' },
  };
  const STYLES = { faixa: 'Faixa embaixo', ficha: 'Ficha técnica', canto: 'Discreto', none: 'Sem texto' };
  const ANIMS = {
    none: { label: 'Sem animação', hint: 'Sai uma foto (JPG).' },
    zoomin: { label: 'Aproximar', hint: 'A câmera chega devagar perto do alvo.' },
    zoomout: { label: 'Afastar', hint: 'Começa no detalhe e abre até a foto inteira.' },
    pan: { label: 'Passear', hint: 'Desliza pela foto, de um lado ao outro.' },
    spin: { label: 'Giro lento', hint: 'Gira um pouquinho, como o céu girando.' },
    reveal: { label: 'Revelar', hint: 'A imagem surge do escuro, como no empilhamento.' },
  };
  const INFO = { objetos: 'Objetos marcados', nome: 'Nome', catalogo: 'Catálogo e tipo', data: 'Data', exposicao: 'Exposição', local: 'Local', equip: 'Equipamento', handle: 'Seu @' };
  const TONES = { curiosa: 'Curiosa', tecnica: 'Técnica', curta: 'Curta' };
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

  const DEF = { format: '4:5', fit: 'fill', style: 'faixa', anim: 'none', dur: 8, tone: 'curiosa', tags: true, handle: '@monte.universo', info: { objetos: true, nome: true, catalogo: true, data: true, exposicao: true, local: true, equip: true, handle: true } };
  let st = load();
  let view = { zoom: 1, fx: 0.5, fy: 0.5 }; // por foto
  let src = null; let srcId = null; let caption = ''; let captionEdited = false;
  let busy = null; let playing = 0;
  let aiMsg = ''; let aiBusy = false; let aiCfgOpen = false;

  // ---------- legenda com IA (Worker do usuário no Cloudflare; ver IA-LEGENDAS-SETUP.md) ----------
  const AI_STORE = 's30-ai';
  function aiCfg() { try { return JSON.parse(localStorage.getItem(AI_STORE)) || {}; } catch (e) { return {}; } }
  function aiReady() { const c = aiCfg(); return !!(c.url && c.key); }

  function thumbDataUrl() {
    if (!src) return null;
    const k = Math.min(1, 768 / Math.max(src.width, src.height));
    const c = document.createElement('canvas'); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  }

  async function aiCaption(p, obj) {
    const c = aiCfg();
    const f = facts(p, obj);
    const wiki = obj && obj.wikiExtract && (!window.Wiki || window.Wiki.isAstro(obj.wikiExtract)) ? obj.wikiExtract : '';
    const objects = annot && annot.id === p.id && annot.data ? annot.data.objs.slice(0, 10).map((o) => o.label) : [];
    const body = {
      tone: st.tone,
      facts: { name: f.name, cat: f.cat, type: f.type, constellation: f.constellation, date: f.date, exp: f.exp, filter: f.filter, gain: p.gain, place: f.place, extra: f.extra, objects, wiki },
      image: thumbDataUrl(),
    };
    let r;
    try {
      r = await fetch(c.url.replace(/\/+$/, ''), { method: 'POST', headers: { 'content-type': 'application/json', 'x-app-key': c.key }, body: JSON.stringify(body) });
    } catch (e) { throw new Error('Não consegui falar com o Worker. Confira o endereço e a internet.'); }
    const data = await r.json().catch(() => null);
    if (!r.ok || !data || !data.caption) throw new Error((data && data.error) || ('Erro HTTP ' + r.status));
    return data.caption + (st.tags ? '\n\n' + hashtags(f, obj) : '');
  }

  function load() {
    try { const s = JSON.parse(localStorage.getItem(STORE) || '{}'); return Object.assign({}, DEF, s, { info: Object.assign({}, DEF.info, s.info || {}) }); } catch (e) { return JSON.parse(JSON.stringify(DEF)); }
  }
  function save() { localStorage.setItem(STORE, JSON.stringify(st)); }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const nf = (v, d) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: d || 0, minimumFractionDigits: d || 0 });

  // ---------- dados da foto ----------

  let CONST_PT = null;
  function constPt(name) {
    if (!name || name === '—') return '';
    if (!CONST_PT) {
      CONST_PT = {};
      const C = (window.SkyData && window.SkyData.CONSTELLATIONS) || {};
      Object.values(C).forEach((c) => { CONST_PT[c.la.toLowerCase()] = c.n; });
      CONST_PT.serpens = 'Serpente';
    }
    return CONST_PT[name.toLowerCase()] || name;
  }

  function kindOf(obj) {
    if (!obj) return 'ceu';
    if (obj.id === 'LUA') return 'lua';
    if (obj.id === 'SOL') return 'sol';
    if (obj.type === 'paisagem') return 'via';
    if (obj.type === 'planeta') return 'planeta';
    return 'ceu';
  }
  const KIND_LABEL = { ceu: 'Céu profundo', lua: 'Lua', sol: 'Sol', via: 'Via Láctea', planeta: 'Planetas' };
  const TYPE_PT = { nebulosa: 'Nebulosa', galaxia: 'Galáxia', aglomerado: 'Aglomerado', planeta: 'Planeta', paisagem: 'Via Láctea' };

  function fmtExposure(sec) {
    if (!sec) return '';
    const h = Math.floor(sec / 3600); const m = Math.round((sec % 3600) / 60);
    if (h) return `${h}h${m ? ' ' + m + 'min' : ''}`;
    if (m) return `${m} min`;
    return `${nf(sec, sec < 1 ? 3 : 0)} s`;
  }

  function facts(p, obj) {
    const when = new Date(p.captureDate);
    const kind = kindOf(obj);
    const f = { kind, name: obj ? obj.commonName : 'Céu', when };
    const cat = obj && obj.catalog && obj.catalog !== '—' && obj.catalog !== obj.commonName ? obj.catalog : '';
    const typ = kind === 'lua' || kind === 'sol' ? '' : (TYPE_PT[obj && obj.type] || '');
    const con = obj ? constPt(obj.constellation) : '';
    f.cat = cat; f.type = typ; f.constellation = con;
    f.kicker = [cat, typ, con ? 'em ' + con : ''].filter(Boolean).join(' · ');
    f.date = `${when.getDate()} de ${MONTHS[when.getMonth()]} de ${when.getFullYear()}`;
    const spf = p.secondsPerFrame || (p.exifRaw && p.exifRaw.exposureTimeSeconds);
    const nFr = p.frames || p.framesStacked;
    const total = p.exposureSeconds || (nFr && spf ? nFr * spf : 0);
    f.expShort = total ? fmtExposure(total) : '';
    f.exp = nFr && spf ? `${nFr} × ${nf(spf, spf < 1 ? 3 : 0)} s${total >= 60 ? ' = ' + fmtExposure(total) : ''}` : f.expShort;
    f.place = p.location || '';
    const filt = p.filter || (p.fits && p.fits.FILTER) || '';
    f.filter = filt;
    f.equip = 'Seestar S30' + (filt && !/^(none|sem|no)/i.test(filt) ? ' · ' + filt : '');
    if (kind === 'lua' && window.Moon) {
      const m = window.Moon.phaseForDate(when); f.moon = m;
      f.extra = `${m.illumination}% iluminada · ${m.phaseName}`;
    }
    if (kind === 'sol' && p.sunRegions && p.sunRegions.regions) {
      const r = p.sunRegions.regions;
      f.regions = r.map((x) => 'AR ' + x.region);
      f.extra = r.length ? `${r.length} ${r.length === 1 ? 'região ativa' : 'regiões ativas'}: ${f.regions.join(', ')}` : 'sem manchas numeradas';
    }
    return f;
  }

  // ---------- legenda ----------

  const tag = (s) => '#' + String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();

  function hashtags(f, obj) {
    const t = ['#astrofotografia', '#astronomia', '#seestar', '#seestars30', '#zwoseestar', '#astrophotography'];
    if (f.kind === 'ceu') t.push('#ceuprofundo', '#deepsky');
    if (f.kind === 'lua') t.push('#lua', '#moon', '#lunar');
    if (f.kind === 'sol') t.push('#sol', '#sun', '#manchassolares', '#sunspots');
    if (f.kind === 'via') t.push('#vialactea', '#milkyway', '#fotografianoturna');
    if (f.kind === 'planeta') t.push('#planetas');
    if (f.cat) t.push(tag(f.cat));
    if (f.kind === 'ceu' || f.kind === 'planeta') t.push(tag(f.name));
    if (f.type && f.kind === 'ceu') t.push(tag(f.type));
    if (f.constellation) t.push(tag(f.constellation));
    t.push('#astrofotografiabrasil', '#universo');
    return [...new Set(t)].slice(0, 20).join(' ');
  }

  function curiosity(f, obj) {
    const wiki = obj && obj.wikiExtract && (!window.Wiki || window.Wiki.isAstro(obj.wikiExtract)) ? String(obj.wikiExtract).replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim() : '';
    if (f.kind === 'lua') return `A Lua estava ${f.moon.illumination}% iluminada (${f.moon.phaseName.toLowerCase()}). ${f.moon.illumination < 95 ? 'Perto da linha entre o dia e a noite lunar, as sombras deixam as crateras em relevo.' : 'Na Lua cheia a luz bate de frente: aparecem os mares escuros e os raios claros das crateras jovens.'}`;
    if (f.kind === 'sol') return `O Sol em luz branca, fotografado com filtro solar.${f.regions && f.regions.length ? ` As manchas escuras são as regiões ${f.regions.join(', ')}, numeradas pela NOAA.` : ''} As manchas são áreas mais frias da superfície, presas por campos magnéticos — e mesmo as pequenas costumam ser maiores que a Terra.`;
    if (wiki) {
      const sent = wiki.match(/[^.!?]+[.!?]+/g) || [wiki];
      let out = '';
      for (const s of sent) { if ((out + s).length > 300 && out) break; out += s; }
      return out.trim();
    }
    if (f.kind === 'via') return 'O braço da nossa própria galáxia, visto de dentro. Cada pontinho é uma estrela, e as faixas escuras são nuvens de poeira que escondem o centro da Via Láctea.';
    if (obj && obj.type === 'nebulosa') return 'Uma nuvem de gás e poeira no espaço, acesa pelas estrelas ao redor.';
    if (obj && obj.type === 'galaxia') return 'Uma galáxia inteira, com bilhões de estrelas. A luz que chegou ao sensor saiu de lá milhões de anos atrás.';
    if (obj && obj.type === 'aglomerado') return 'Um aglomerado de estrelas que nasceram juntas e viajam juntas pela galáxia.';
    return '';
  }

  function buildCaption(p, obj) {
    const f = facts(p, obj);
    const tags = st.tags ? '\n\n' + hashtags(f, obj) : '';
    const title = f.cat ? `${f.name} (${f.cat})` : f.name;
    if (st.tone === 'curta') {
      return `${title} pelo meu Seestar S30 🔭✨${f.expShort ? ` ${f.expShort} de luz acumulada.` : ''}${tags}`;
    }
    if (st.tone === 'tecnica') {
      const L = [`🔭 ${title}`, ''];
      if (f.kicker) L.push(`🌌 ${f.kicker}`);
      L.push(`📷 Equipamento: Seestar S30 (telescópio inteligente, 30 mm de abertura, 150 mm f/5)`);
      if (f.exp) L.push(`⏱ Integração: ${f.exp}`);
      if (f.filter) L.push(`🎛 Filtro: ${f.filter}`);
      if (p.gain != null && p.gain !== '') L.push(`⚙️ Ganho: ${p.gain}`);
      if (f.extra) L.push(`${f.kind === 'lua' ? '🌙' : '☀️'} ${f.extra}`);
      if (f.place) L.push(`📍 ${f.place}`);
      L.push(`🗓 ${f.date}`);
      return L.join('\n') + tags;
    }
    const cur = curiosity(f, obj);
    const L = [`✨ ${title}`, ''];
    if (cur) L.push(cur, '');
    const line = [f.place ? `📍 ${f.place}` : '', `🗓 ${f.date}`].filter(Boolean).join(' · ');
    L.push(line);
    L.push(`🔭 Seestar S30${f.exp ? ' · ' + f.exp : ''}`);
    return L.join('\n') + tags;
  }

  // ---------- desenho ----------

  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  /** Área da imagem e transformação no instante t (0..1). */
  function layout(W, H) {
    const s = W / 1080;
    const panel = st.style === 'ficha' ? Math.round((st.format === '9:16' ? 520 : st.format === '1:1' ? 300 : 360) * s) : 0;
    return { s, x: 0, y: 0, w: W, h: H - panel, panel };
  }

  function drawImage(g, L, t, a) {
    const iw = src.width; const ih = src.height;
    const cover = Math.max(L.w / iw, L.h / ih); const contain = Math.min(L.w / iw, L.h / ih);
    const base = st.fit === 'fill' ? cover : contain;
    let k = base * view.zoom; let rot = 0; let dx = 0; let dy = 0; let alpha = 1;
    const e = ease(t);
    if (a === 'zoomin') k *= 1 + 0.22 * e;
    else if (a === 'zoomout') k *= 1.3 - 0.3 * e;
    else if (a === 'pan') { k *= 1.18; dx = (e - 0.5) * 0.14; }
    else if (a === 'spin') { rot = (e - 0.5) * 8 * Math.PI / 180; k *= 1.16; }
    else if (a === 'reveal') { alpha = Math.min(1, t / 0.55); k *= 1.06 - 0.06 * e; }
    // foco: ponto (fx,fy) da foto no centro da área; sem deixar borda vazia quando "preencher"
    let fx = view.fx + dx; let fy = view.fy + dy;
    if (st.fit === 'fill' || view.zoom > 1 || a !== 'none') {
      const hx = Math.min(0.5, L.w / (2 * iw * k)); const hy = Math.min(0.5, L.h / (2 * ih * k));
      if (st.fit === 'fill' || a !== 'none') { fx = Math.max(hx, Math.min(1 - hx, fx)); fy = Math.max(hy, Math.min(1 - hy, fy)); }
    }
    if (st.fit === 'fit') {
      // fundo: a própria foto desfocada e escurecida
      g.save(); g.beginPath(); g.rect(L.x, L.y, L.w, L.h); g.clip();
      g.filter = `blur(${Math.round(40 * L.s)}px) brightness(0.35)`;
      g.drawImage(src, L.x + L.w / 2 - iw * cover * 0.6, L.y + L.h / 2 - ih * cover * 0.6, iw * cover * 1.2, ih * cover * 1.2);
      g.filter = 'none'; g.restore();
    }
    g.save(); g.beginPath(); g.rect(L.x, L.y, L.w, L.h); g.clip();
    g.globalAlpha = alpha;
    if (a === 'reveal') g.filter = `brightness(${0.4 + 0.6 * Math.min(1, t / 0.7)}) contrast(${0.8 + 0.2 * Math.min(1, t / 0.7)})`;
    g.translate(L.x + L.w / 2, L.y + L.h / 2); g.rotate(rot); g.scale(k, k);
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, -fx * iw, -fy * ih);
    g.restore(); g.filter = 'none';
    return { k, fx, fy, rot, alpha };
  }

  /** Nomes dos objetos (da anotação do céu) por cima da foto, seguindo zoom/giro/movimento. */
  let annot = null; // { id, sol, data }
  function drawAnnot(g, L, tr, srcId0, alpha) {
    if (!annot || annot.id !== srcId0 || !st.info.objetos) return;
    const s = L.s; const iw = src.width; const ih = src.height; const kS = iw / annot.sol.W; // original → src
    const c = Math.cos(tr.rot); const sn = Math.sin(tr.rot);
    const toScreen = (x, y) => { const u = (x * kS - tr.fx * iw) * tr.k; const v = (y * kS - tr.fy * ih) * tr.k; return [L.x + L.w / 2 + c * u - sn * v, L.y + L.h / 2 + sn * u + c * v]; };
    g.save(); g.beginPath(); g.rect(L.x, L.y, L.w, L.h); g.clip(); g.globalAlpha = alpha;
    g.font = `600 ${Math.round(24 * s)}px "Space Grotesk", system-ui, sans-serif`; g.textBaseline = 'middle'; g.lineJoin = 'round';
    annot.data.objs.slice(0, 8).forEach((o, i) => {
      const [x, y] = toScreen(o.x, o.y);
      const r = Math.max(16 * s, o.rpx * kS * tr.k);
      if (x < L.x - r || y < L.y - r || x > L.x + L.w + r || y > L.y + L.h + r) return;
      const col = o.pt || o.messier ? '#ffd166' : '#b8f0c0';
      g.strokeStyle = col; g.lineWidth = 2.2 * s; g.globalAlpha = alpha * 0.85;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
      g.globalAlpha = alpha;
      const lab = i < 3 || o.pt || o.messier ? o.label : o.code;
      const tx = Math.min(L.x + L.w - 20 * s, x + r * 0.72 + 8 * s); const ty = Math.max(L.y + 24 * s, y - r * 0.72 - 6 * s);
      const right = tx > L.x + L.w * 0.7;
      g.textAlign = right ? 'right' : 'left';
      const px = right ? x - r * 0.72 - 8 * s : tx;
      g.strokeStyle = 'rgba(0,0,0,.85)'; g.lineWidth = 5 * s; g.strokeText(lab, px, ty);
      g.fillStyle = col; g.fillText(lab, px, ty);
    });
    g.restore(); g.textAlign = 'left';
  }
  function text(g, str, x, y, size, weight, color, align) {
    g.font = `${weight || 400} ${size}px "Space Grotesk", system-ui, sans-serif`;
    g.fillStyle = color; g.textAlign = align || 'left'; g.fillText(str, x, y); g.textAlign = 'left';
  }
  function fitText(g, str, maxW, size, weight) {
    let s = size;
    g.font = `${weight} ${s}px "Space Grotesk", system-ui, sans-serif`;
    while (g.measureText(str).width > maxW && s > size * 0.55) { s -= 2; g.font = `${weight} ${s}px "Space Grotesk", system-ui, sans-serif`; }
    return s;
  }

  function drawInfo(g, W, H, L, f, alpha) {
    if (st.style === 'none' && !st.info.handle) return;
    const s = L.s; const I = st.info; const pad = 64 * s;
    g.save(); g.globalAlpha = alpha; g.textBaseline = 'alphabetic';
    const l1 = [I.data ? f.date : '', I.local ? f.place : ''].filter(Boolean).join('  ·  ');
    const l2 = [I.exposicao ? f.exp : '', I.equip ? f.equip : ''].filter(Boolean).join('  ·  ');
    const handle = I.handle && st.handle ? st.handle : '';
    if (st.style === 'faixa') {
      const lines = (I.catalogo && f.kicker ? 1 : 0) + (I.nome ? 1 : 0) + (l1 ? 1 : 0) + (l2 || f.extra ? 1 : 0) + (handle ? 0.6 : 0);
      const hh = (90 + lines * 62) * s;
      const gr = g.createLinearGradient(0, H - hh * 1.35, 0, H);
      gr.addColorStop(0, 'rgba(5,7,11,0)'); gr.addColorStop(0.45, 'rgba(5,7,11,.78)'); gr.addColorStop(1, 'rgba(5,7,11,.96)');
      g.fillStyle = gr; g.fillRect(0, H - hh * 1.35, W, hh * 1.35);
      let y = H - hh + 40 * s;
      if (I.catalogo && f.kicker) { text(g, f.kicker.toUpperCase(), pad, y, 26 * s, 600, '#e8935a'); y += 64 * s; }
      if (I.nome) { const fs = fitText(g, f.name, W - pad * 2, 68 * s, 700); text(g, f.name, pad, y, fs, 700, '#f4f1ea'); y += 54 * s; }
      if (l1) { text(g, l1, pad, y, 28 * s, 400, '#b9bfcc'); y += 42 * s; }
      const l2b = [l2, f.extra && (f.kind === 'lua' || f.kind === 'sol') ? f.extra : ''].filter(Boolean).join('  ·  ');
      if (l2b) { const fs = fitText(g, l2b, W - pad * 2, 26 * s, 500); text(g, l2b, pad, y, fs, 500, '#8f97a8'); y += 40 * s; }
      if (handle) text(g, handle, W - pad, H - 34 * s, 24 * s, 600, '#5ec8d8', 'right');
    } else if (st.style === 'ficha') {
      const y0 = H - L.panel;
      g.fillStyle = '#0a0d14'; g.fillRect(0, y0, W, L.panel);
      g.fillStyle = '#e8935a'; g.fillRect(pad, y0, 90 * s, 4 * s);
      let y = y0 + 62 * s;
      if (I.catalogo && f.kicker) { text(g, f.kicker.toUpperCase(), pad, y, 24 * s, 600, '#e8935a'); y += 58 * s; }
      if (I.nome) { const fs = fitText(g, f.name, W - pad * 2, 60 * s, 700); text(g, f.name, pad, y, fs, 700, '#f4f1ea'); y += 40 * s; }
      const cells = [];
      if (I.data) cells.push(['DATA', f.date]);
      if (I.exposicao && f.exp) cells.push(['EXPOSIÇÃO', f.exp]);
      if (I.local && f.place) cells.push(['LOCAL', f.place]);
      if (I.equip) cells.push(['EQUIPAMENTO', f.equip]);
      if (f.extra) cells.push([f.kind === 'lua' ? 'LUA' : 'SOL', f.extra]);
      const colW = (W - pad * 2) / 2; const rowH = 78 * s;
      const maxRows = Math.max(1, Math.floor((H - y - 70 * s) / rowH));
      cells.slice(0, maxRows * 2).forEach((c, i) => {
        const cx = pad + (i % 2) * colW; const cy = y + 30 * s + Math.floor(i / 2) * rowH;
        text(g, c[0], cx, cy, 19 * s, 600, '#6f7789');
        const fs = fitText(g, c[1], colW - 24 * s, 27 * s, 500); text(g, c[1], cx, cy + 34 * s, fs, 500, '#d9d5cc');
      });
      if (handle) text(g, handle, W - pad, H - 30 * s, 22 * s, 600, '#5ec8d8', 'right');
    } else if (st.style === 'canto') {
      const gr = g.createLinearGradient(0, H - 260 * s, 0, H);
      gr.addColorStop(0, 'rgba(5,7,11,0)'); gr.addColorStop(1, 'rgba(5,7,11,.7)');
      g.fillStyle = gr; g.fillRect(0, H - 260 * s, W, 260 * s);
      let y = H - 50 * s;
      const sub = [I.catalogo ? f.cat : '', I.data ? f.date : '', I.exposicao ? f.expShort : ''].filter(Boolean).join(' · ');
      if (sub) { text(g, sub, 48 * s, y, 22 * s, 500, '#c9ccd4'); y -= 40 * s; }
      if (I.nome) text(g, f.name, 48 * s, y, 36 * s, 700, '#f4f1ea');
      if (handle) text(g, handle, W - 48 * s, H - 50 * s, 22 * s, 600, '#e9ecf2', 'right');
    } else if (handle) {
      g.shadowColor = 'rgba(0,0,0,.7)'; g.shadowBlur = 8 * s;
      text(g, handle, W - 44 * s, H - 44 * s, 22 * s, 600, '#e9ecf2', 'right');
    }
    g.restore();
  }

  function drawCard(g, W, H, t, f, anim) {
    const L = layout(W, H);
    g.fillStyle = '#05070b'; g.fillRect(0, 0, W, H);
    const tr = drawImage(g, L, t, anim);
    const a = anim === 'none' ? 1 : Math.max(0, Math.min(1, (t - 0.12) / 0.2));
    drawAnnot(g, L, tr, srcId, a);
    drawInfo(g, W, H, L, f, a);
  }

  // ---------- tela: escolher a foto ----------

  let filter = 'todas';
  function renderPicker(root, ctx) {
    const objs = ctx.getObjects(); const byObj = ctx.getPhotosByObject();
    const all = [];
    objs.forEach((o) => (byObj[o.id] || []).forEach((p) => { if (p.thumbUrl) all.push({ p, o, k: kindOf(o) }); }));
    all.sort((a, b) => new Date(b.p.captureDate) - new Date(a.p.captureDate));
    const kinds = ['todas', ...Object.keys(KIND_LABEL).filter((k) => all.some((x) => x.k === k))];
    const list = all.filter((x) => filter === 'todas' || x.k === filter);
    root.innerHTML = `
      <div class="detail-view ig-view">
        <button class="detail-back" id="btn-back">← Voltar ao catálogo</button>
        <h1 class="detail-title__name" style="margin-bottom:6px;">📱 Insta</h1>
        <p class="ph-lead">Escolha uma foto. Depois você define o formato, o que aparece escrito nela, se ela vira um vídeo curto animado, e o app escreve a legenda com as hashtags.</p>
        ${all.length ? `<div class="pv-filters">${kinds.map((k) => `<button class="chip ${k === filter ? 'is-active' : ''}" data-ig-kind="${k}">${k === 'todas' ? 'Todas' : KIND_LABEL[k]}</button>`).join('')}</div>` : ''}
        ${all.length ? `<div class="ig-grid">${list.map((x) => `
          <button class="ig-pick" data-ig-photo="${x.p.id}">
            <img src="${x.p.thumbUrl}" alt="" loading="lazy">
            <span class="ig-pick__name">${esc(x.o.commonName)}${x.p.isDetail ? ' · detalhe' : ''}</span>
            <span class="ig-pick__date">${new Date(x.p.captureDate).toLocaleDateString('pt-BR')}</span>
          </button>`).join('')}</div>` : '<div class="panel"><p class="panel__note">Ainda não há fotos aqui. Envie uma foto pelo catálogo e ela aparece nesta lista.</p></div>'}
      </div>`;
    root.querySelector('#btn-back').addEventListener('click', () => { location.hash = '#/'; });
    root.querySelectorAll('[data-ig-kind]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.igKind; renderPicker(root, ctx); }));
    root.querySelectorAll('[data-ig-photo]').forEach((b) => b.addEventListener('click', () => { location.hash = '#/insta/' + b.dataset.igPhoto; }));
  }

  // ---------- tela: editor ----------

  async function loadSource(p) {
    const blob = p.blob instanceof Blob ? p.blob : (p.thumbBlob instanceof Blob ? p.thumbBlob : null);
    let bmp;
    if (blob) bmp = await createImageBitmap(blob);
    else { const im = new Image(); im.src = p.thumbUrl; await im.decode(); bmp = im; }
    const w0 = bmp.width; const h0 = bmp.height; const k = Math.min(1, 2600 / Math.max(w0, h0));
    const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return c;
  }

  const seg = (name, opts, cur) => `<div class="ig-seg">${Object.entries(opts).map(([k, v]) => `<button class="chip ${String(k) === String(cur) ? 'is-active' : ''}" data-ig-${name}="${k}">${esc(typeof v === 'string' ? v : v.label)}</button>`).join('')}</div>`;

  /** Busca (ou corrige) o resumo da Wikipédia do objeto e guarda nele; depois refaz a legenda. */
  const wikiTried = new Set();
  function ensureWiki(obj, done) {
    if (!obj || !window.Wiki || wikiTried.has(obj.id)) return;
    if (obj.wikiExtract && window.Wiki.isAstro(obj.wikiExtract)) return;
    const kind = kindOf(obj); if (kind === 'lua' || kind === 'sol') return;
    wikiTried.add(obj.id);
    const names = [obj.catalog, obj.commonName].filter((s) => s && s !== '—');
    window.Wiki.fetchBestSummary(names).then((r) => {
      obj.wikiExtract = r ? r.extract : null; obj.wikiUrl = r ? r.pageUrl : null;
      if (window.DB) window.DB.upsertObject(Object.assign({}, obj), { touch: false }).catch(() => {});
      if (r) done();
    }).catch(() => {});
  }

  function renderEditor(root, ctx, p, obj) {
    const f = facts(p, obj);
    ensureWiki(obj, () => { if (!captionEdited && location.hash === '#/insta/' + p.id && st.tone === 'curiosa') renderEditor(root, ctx, p, obj); });
    if (srcId !== p.id) { view = { zoom: 1, fx: 0.5, fy: 0.5 }; captionEdited = false; }
    if (!captionEdited) caption = buildCaption(p, obj);
    const fmt = FORMATS[st.format];
    const sol = window.SkyAnnotate ? window.SkyAnnotate.saved(p) : null;
    if (sol && (!annot || annot.id !== p.id)) {
      annot = null;
      window.SkyAnnotate.objectsIn(sol, ctx.getObjects()).then((data) => { annot = { id: p.id, sol, data }; const cv0 = root.querySelector('#ig-canvas'); if (cv0 && src && srcId === p.id) drawCard(cv0.getContext('2d'), cv0.width, cv0.height, 0.999, f, 'none'); }).catch(() => {});
    }
    const canAnnot = !!sol;
    const annHint = !sol && window.SkyAnnotate && kindOf(obj) === 'ceu' ? `<p class="hint">Quer os nomes dos objetos na foto? Abra a foto no catálogo e toque em <a href="#/annotate/${p.id}">🏷 Anotar</a> primeiro.</p>` : '';
    root.innerHTML = `
      <div class="detail-view ig-view">
        <button class="detail-back" id="btn-back">← Escolher outra foto</button>
        <h1 class="detail-title__name" style="margin-bottom:6px;">📱 ${esc(f.name)}</h1>
        <div class="ig-edit">
          <div class="ig-stage">
            <div class="ig-canvas-wrap" style="aspect-ratio:${fmt.w}/${fmt.h}"><canvas id="ig-canvas" width="${fmt.w / 2}" height="${fmt.h / 2}"></canvas><div class="ig-loading" id="ig-loading">Abrindo a foto…</div></div>
            <p class="hint">Arraste a imagem pra escolher o enquadramento.${st.anim !== 'none' ? ' ▶ mostra a animação.' : ''}</p>
            <div class="ig-zoom"><span>Zoom</span><input type="range" id="ig-zoom" min="1" max="3" step="0.02" value="${view.zoom}">${st.anim !== 'none' ? '<button class="btn-secondary" id="ig-play">▶ Prévia</button>' : ''}</div>
          </div>
          <div class="ig-ctrl">
            <div class="panel">
              <div class="panel__title">Formato</div>
              ${seg('format', Object.fromEntries(Object.entries(FORMATS).map(([k, v]) => [k, v.label])), st.format)}
              ${seg('fit', { fill: 'Preencher', fit: 'Foto inteira' }, st.fit)}
            </div>
            <div class="panel">
              <div class="panel__title">Informações na foto</div>
              ${seg('style', STYLES, st.style)}
              <div class="ig-checks">${Object.entries(INFO).filter(([k]) => k !== 'objetos' || canAnnot).map(([k, v]) => `<label><input type="checkbox" data-ig-info="${k}" ${st.info[k] ? 'checked' : ''}> ${v}</label>`).join('')}</div>${annHint}
              <label class="ig-handle">Seu @ <input type="text" id="ig-handle" value="${esc(st.handle)}" placeholder="@seu.perfil"></label>
            </div>
            <div class="panel">
              <div class="panel__title">Animação</div>
              ${seg('anim', ANIMS, st.anim)}
              <p class="hint">${esc(ANIMS[st.anim].hint)}${st.anim !== 'none' ? ' Vira um vídeo MP4 sem som — no Instagram, escolha uma música na hora de postar.' : ''}</p>
              ${st.anim !== 'none' ? seg('dur', { 6: '6 s', 8: '8 s', 12: '12 s', 15: '15 s' }, st.dur) : ''}
            </div>
            <div class="panel">
              <div class="panel__title">Legenda</div>
              ${seg('tone', TONES, st.tone)}
              <label class="ig-tagsw"><input type="checkbox" id="ig-tags" ${st.tags ? 'checked' : ''}> Hashtags</label>
              <textarea id="ig-caption" rows="10">${esc(caption)}</textarea>
              <div class="ig-cap-row"><button class="btn-secondary" id="ig-ai" ${aiBusy ? 'disabled' : ''}>${aiBusy ? '✨ Escrevendo…' : '✨ Escrever com IA'}</button><button class="ig-ai-gear" id="ig-ai-gear" title="Ajustes da IA" aria-label="Ajustes da IA">⚙</button><span class="hint" id="ig-ai-status">${esc(aiMsg)}</span></div>
              <div class="ig-ai-cfg" id="ig-ai-cfg" ${aiCfgOpen ? '' : 'hidden'}>
                <p class="hint">A legenda com IA usa um servidorzinho seu no Cloudflare. Como criar: veja o arquivo IA-LEGENDAS-SETUP.md do projeto.</p>
                <label>Endereço do Worker <input type="url" id="ig-ai-url" placeholder="https://s30-legenda.seu-nome.workers.dev" value="${esc(aiCfg().url || '')}"></label>
                <label>Senha do app <input type="password" id="ig-ai-key" autocomplete="off" value="${esc(aiCfg().key || '')}"></label>
                <div class="ig-cap-row"><button class="btn-secondary" id="ig-ai-save">Salvar</button></div>
              </div>
              <div class="ig-cap-row"><button class="btn-secondary" id="ig-copy">📋 Copiar legenda</button>${captionEdited ? '<button class="btn-secondary" id="ig-regen">↺ Refazer legenda</button>' : ''}<span class="hint" id="ig-copied"></span></div>
            </div>
            <div class="panel ig-out">
              <div class="ig-out__row">
                <button class="btn-primary" id="ig-share">📤 ${st.anim === 'none' ? 'Compartilhar foto' : 'Gerar vídeo e compartilhar'}</button>
                <button class="btn-secondary" id="ig-dl">⬇ Baixar</button>
              </div>
              <div id="ig-status" class="hint"></div>
              <p class="hint">No celular, "Compartilhar" abre direto o Instagram. A legenda vai pra área de transferência: é só colar.</p>
            </div>
          </div>
        </div>
      </div>`;

    const cv = root.querySelector('#ig-canvas'); const g = cv.getContext('2d');
    const draw = (t) => { if (src && srcId === p.id) drawCard(g, cv.width, cv.height, t == null ? 0.999 : t, f, t == null ? 'none' : st.anim); };
    const redraw = () => { playing++; draw(); };
    const rerender = () => { playing++; renderEditor(root, ctx, p, obj); };
    const status = root.querySelector('#ig-status');

    root.querySelector('#btn-back').addEventListener('click', () => { playing++; location.hash = '#/insta'; });
    ['format', 'fit', 'style', 'anim', 'dur', 'tone'].forEach((k) => root.querySelectorAll(`[data-ig-${k}]`).forEach((b) => b.addEventListener('click', () => {
      const v = b.dataset['ig' + k[0].toUpperCase() + k.slice(1)];
      st[k] = k === 'dur' ? Number(v) : v; save();
      if (k === 'tone') captionEdited = false;
      rerender();
    })));
    root.querySelectorAll('[data-ig-info]').forEach((c) => c.addEventListener('change', () => { st.info[c.dataset.igInfo] = c.checked; save(); redraw(); }));
    root.querySelector('#ig-handle').addEventListener('input', (e) => { st.handle = e.target.value.trim(); save(); redraw(); });
    root.querySelector('#ig-tags').addEventListener('change', (e) => { st.tags = e.target.checked; save(); captionEdited = false; caption = buildCaption(p, obj); root.querySelector('#ig-caption').value = caption; });
    root.querySelector('#ig-caption').addEventListener('input', (e) => { caption = e.target.value; if (!captionEdited) { captionEdited = true; } });
    const regen = root.querySelector('#ig-regen');
    if (regen) regen.addEventListener('click', () => { captionEdited = false; rerender(); });
    const copyCaption = async () => {
      try { await navigator.clipboard.writeText(caption); return true; } catch (e) {
        const ta = root.querySelector('#ig-caption'); ta.select(); try { return document.execCommand('copy'); } catch (e2) { return false; }
      }
    };
    const aiStatus = root.querySelector('#ig-ai-status');
    root.querySelector('#ig-ai-gear').addEventListener('click', () => { aiCfgOpen = !aiCfgOpen; root.querySelector('#ig-ai-cfg').hidden = !aiCfgOpen; });
    root.querySelector('#ig-ai-save').addEventListener('click', () => {
      const url = root.querySelector('#ig-ai-url').value.trim(); const key = root.querySelector('#ig-ai-key').value;
      if (!/^https:\/\//.test(url) || !key) { aiStatus.textContent = 'Preencha o endereço (https://…) e a senha.'; return; }
      localStorage.setItem(AI_STORE, JSON.stringify({ url, key }));
      aiCfgOpen = false; root.querySelector('#ig-ai-cfg').hidden = true; aiStatus.textContent = 'Salvo ✓';
    });
    root.querySelector('#ig-ai').addEventListener('click', async () => {
      if (!aiReady()) { aiCfgOpen = true; root.querySelector('#ig-ai-cfg').hidden = false; aiStatus.textContent = 'Primeiro, configure o seu Worker:'; return; }
      aiBusy = true; aiMsg = ''; const btn = root.querySelector('#ig-ai'); btn.disabled = true; btn.textContent = '✨ Escrevendo…';
      try {
        const txt = await aiCaption(p, obj);
        caption = txt; captionEdited = true; aiMsg = 'Legenda escrita pela IA — confira antes de postar.';
      } catch (e) { aiMsg = e.message; }
      aiBusy = false;
      if (location.hash === '#/insta/' + p.id) rerender();
    });
    root.querySelector('#ig-copy').addEventListener('click', async () => { const ok = await copyCaption(); root.querySelector('#ig-copied').textContent = ok ? 'Copiada ✓' : 'Não consegui copiar — selecione o texto.'; });

    // zoom e arrastar
    const zoomEl = root.querySelector('#ig-zoom');
    zoomEl.addEventListener('input', () => { view.zoom = Number(zoomEl.value); redraw(); });
    let drag = null;
    cv.addEventListener('pointerdown', (e) => { if (!src) return; drag = { x: e.clientX, y: e.clientY, fx: view.fx, fy: view.fy }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const r = cv.getBoundingClientRect(); const L = layout(cv.width, cv.height);
      const base = st.fit === 'fill' ? Math.max(L.w / src.width, L.h / src.height) : Math.min(L.w / src.width, L.h / src.height);
      const k = base * view.zoom * (r.width / cv.width);
      view.fx = Math.max(0, Math.min(1, drag.fx - (e.clientX - drag.x) / (k * src.width)));
      view.fy = Math.max(0, Math.min(1, drag.fy - (e.clientY - drag.y) / (k * src.height)));
      redraw();
    });
    const end = () => {
      if (!drag) return; drag = null;
      // guarda o foco já limitado (o desenho não deixa borda vazia)
      const L = layout(cv.width, cv.height); const r = drawImage(document.createElement('canvas').getContext('2d'), L, 0.999, 'none');
      view.fx = r.fx; view.fy = r.fy;
    };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);

    const play = root.querySelector('#ig-play');
    if (play) play.addEventListener('click', () => {
      const id = ++playing; const t0 = performance.now(); const dur = st.dur * 1000;
      const step = () => { if (id !== playing) return; const t = Math.min(1, (performance.now() - t0) / dur); draw(t); if (t < 1) requestAnimationFrame(step); else setTimeout(() => { if (id === playing) draw(); }, 600); };
      requestAnimationFrame(step);
    });

    // gerar o arquivo final
    const fileName = () => `${(f.cat || f.name).replace(/[^\w\-]+/g, '_')}_${(() => { const d = new Date(p.captureDate); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })()}`;
    async function makeFile() {
      const F = FORMATS[st.format];
      const c = document.createElement('canvas'); c.width = F.w; c.height = F.h; const cg = c.getContext('2d');
      if (st.anim === 'none') {
        drawCard(cg, F.w, F.h, 0.999, f, 'none');
        const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
        return new File([blob], fileName() + '.jpg', { type: 'image/jpeg' });
      }
      if (!window.FlyEngine || !window.FlyEngine.encodeVideo) throw new Error('Gerador de vídeo indisponível.');
      let cancel = false; busy = { cancel: () => { cancel = true; } };
      const out = await window.FlyEngine.encodeVideo(F.w, F.h, st.dur, (g2, W2, H2, t) => drawCard(g2, W2, H2, t, f, st.anim), {
        fps: 30, isCancelled: () => cancel,
        onProgress: (x) => { status.textContent = `Gerando o vídeo… ${Math.round(x * 100)}%`; },
      });
      return new File([out.blob], fileName() + '.' + out.ext, { type: out.mime.split(';')[0] });
    }
    const shareBtn = root.querySelector('#ig-share'); const dlBtn = root.querySelector('#ig-dl');
    const run = async (mode) => {
      if (!src) return;
      shareBtn.disabled = true; dlBtn.disabled = true; status.textContent = st.anim === 'none' ? 'Gerando a imagem…' : 'Gerando o vídeo…';
      try {
        const file = await makeFile();
        const copied = await copyCaption();
        if (mode === 'share' && navigator.canShare && navigator.canShare({ files: [file] })) {
          status.textContent = copied ? 'Legenda copiada ✓ — escolha o Instagram e cole a legenda.' : 'Escolha o Instagram.';
          try { await navigator.share({ files: [file], text: caption }); } catch (e) { /* cancelou */ }
        } else {
          const url = URL.createObjectURL(file);
          const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          status.textContent = `${mode === 'share' ? 'Este navegador não compartilha arquivos, então baixei: ' : 'Baixado: '}${file.name} (${nf(file.size / 1e6, 1)} MB).${copied ? ' Legenda copiada ✓' : ''}`;
        }
      } catch (e) {
        status.textContent = e && e.message === 'cancelado' ? 'Cancelado.' : 'Não consegui gerar: ' + (e && e.message ? e.message : e);
      } finally { busy = null; shareBtn.disabled = false; dlBtn.disabled = false; }
    };
    shareBtn.addEventListener('click', () => run('share'));
    dlBtn.addEventListener('click', () => run('download'));

    // carrega a foto (uma vez por foto)
    const ready = () => { const l = root.querySelector('#ig-loading'); if (l) l.remove(); draw(); };
    if (src && srcId === p.id) ready();
    else {
      srcId = p.id; src = null;
      loadSource(p).then((c) => { if (srcId !== p.id) return; src = c; if (root.contains(cv)) ready(); })
        .catch(() => { const l = root.querySelector('#ig-loading'); if (l) l.textContent = 'Não consegui abrir esta foto neste aparelho.'; srcId = null; });
    }
  }

  function render(root, ctx, photoId) {
    playing++;
    if (busy) busy.cancel();
    if (photoId == null) { renderPicker(root, ctx); return; }
    const byObj = ctx.getPhotosByObject();
    let p = null; let obj = null;
    for (const o of ctx.getObjects()) { const hit = (byObj[o.id] || []).find((x) => String(x.id) === String(photoId)); if (hit) { p = hit; obj = o; break; } }
    if (!p) { location.hash = '#/insta'; return; }
    renderEditor(root, ctx, p, obj);
  }

  return { render, buildCaption, facts };
})();
