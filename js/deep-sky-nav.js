/**
 * DeepSkyNav - "Espaço profundo" navegável: você no centro da esfera celeste.
 * Arrasta pra girar o céu, pinça/roda pra aproximar. Os alvos que você já
 * fotografou aparecem como a SUA foto no lugar real do céu (RA/Dec), com um
 * brilho proporcional à integração acumulada. Tocar numa foto voa até ela.
 *
 * Desenho em <canvas> 2D, projeção estereográfica (fica natural em campo largo).
 * Fundo: estrelas até mag 5.2, linhas das constelações e a faixa da Via Láctea
 * (dados do SkyData, os mesmos do identificador de céu).
 */
window.DeepSkyNav = (function () {
  const D2R = Math.PI / 180;
  const FOV_MIN = 6;
  const FOV_MAX = 140;
  // matriz galáctico → equatorial J2000
  const G2E = [
    [-0.0548755604, 0.4941094279, -0.8676661490],
    [-0.8734370902, -0.4448296300, -0.1980763734],
    [-0.4838350155, 0.7469822445, 0.4559837762],
  ];
  // marcos do céu austral/boreal que não estão no catálogo (só rótulo, sem toque)
  const LANDMARKS = [
    { name: 'Grande Nuvem de Magalhães', ra: 80.89, dec: -69.76, r: 5 },
    { name: 'Pequena Nuvem de Magalhães', ra: 13.16, dec: -72.80, r: 2.5 },
    { name: 'Saco de Carvão', ra: 192.5, dec: -62.5, r: 0 },
    { name: 'Ômega Centauri', ra: 201.70, dec: -47.48, r: 0 },
    { name: '47 Tucanae', ra: 6.02, dec: -72.08, r: 0 },
  ];

  // estado que sobrevive entre visitas (voltar da ficha cai no mesmo ponto do céu)
  const view = { ra: null, dec: 0, fov: 70 };
  let selectedId = null;
  let instance = null;

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  const fmtExp = (s) => (window.UI && window.UI.formatExposure ? window.UI.formatExposure(s) : `${Math.round(s / 60)} min`);
  const fmtDate = (d) => new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });

  function radec2vec(raDeg, decDeg) {
    const a = raDeg * D2R; const d = decDeg * D2R;
    return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  }
  function vec2radec(v) {
    let ra = Math.atan2(v[1], v[0]) / D2R; if (ra < 0) ra += 360;
    return [ra, Math.asin(Math.max(-1, Math.min(1, v[2]))) / D2R];
  }
  function galToVec(l, b) {
    const L = l * D2R; const B = b * D2R;
    const g = [Math.cos(B) * Math.cos(L), Math.cos(B) * Math.sin(L), Math.sin(B)];
    return [0, 1, 2].map((r) => G2E[r][0] * g[0] + G2E[r][1] * g[1] + G2E[r][2] * g[2]);
  }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  // Alvos conhecidos que o usuário pode ter criado à mão, sem coordenadas (nomes/catálogos → RA°, Dec°).
  // Foco em alvos fáceis pro S30, com peso no céu austral.
  const KNOWN = [
    [['helix', 'helice', 'ngc7293', 'caldwell63'], 337.41, -20.84],
    [['tarantula', 'ngc2070'], 84.68, -69.10],
    [['roseta', 'rosette', 'ngc2237', 'ngc2244'], 98.0, 4.95],
    [['escultor', 'sculptor', 'ngc253'], 11.89, -25.29],
    [['ngc300'], 13.72, -37.68],
    [['catavento austral', 'southern pinwheel', 'm83', 'ngc5236'], 204.25, -29.87],
    [['omega centauri', 'omegacentauri', 'ngc5139'], 201.70, -47.48],
    [['47 tucanae', '47tuc', 'ngc104'], 6.02, -72.08],
    [['joia', 'caixa de joias', 'jewel box', 'ngc4755'], 193.4, -60.33],
    [['galinha correndo', 'running chicken', 'ic2944'], 174.3, -63.0],
    [['pata de gato', 'cats paw', 'ngc6334'], 260.2, -35.95],
    [['lagosta', 'lobster', 'war and peace', 'ngc6357'], 261.4, -34.2],
    [['camarao', 'prawn', 'ic4628'], 253.5, -40.3],
    [['capacete de thor', 'thors helmet', 'ngc2359'], 109.27, -13.2],
    [['chama', 'flame', 'ngc2024'], 85.42, -1.85],
    [['caranguejo', 'crab', 'm1', 'ngc1952'], 83.63, 22.01],
    [['anel do sul', 'southern ring', 'ngc3132'], 151.76, -40.44],
    [['espirografo', 'spirograph', 'ic418'], 81.87, -12.70],
    [['fantasma de jupiter', 'ghost of jupiter', 'ngc3242'], 156.19, -18.64],
    [['nebulosa saturno', 'saturn nebula', 'ngc7009'], 316.04, -11.36],
    [['triangulo', 'triangulum', 'm33', 'ngc598'], 23.46, 30.66],
    [['grande nuvem de magalhaes', 'lmc'], 80.89, -69.76],
    [['pequena nuvem de magalhaes', 'smc', 'ngc292'], 13.16, -72.80],
    [['olho de gato', 'cats eye', 'ngc6543'], 269.64, 66.63],
    [['coruja', 'owl', 'm97'], 168.70, 55.02],
    [['charuto', 'cigar', 'm82'], 148.97, 69.68],
    [['girassol', 'sunflower', 'm63'], 198.96, 42.03],
    [['olho negro', 'black eye', 'm64'], 194.18, 21.68],
    [['coracao', 'heart', 'ic1805'], 38.2, 61.45],
    [['alma', 'soul', 'ic1848'], 42.8, 60.4],
    [['america do norte', 'north america', 'ngc7000'], 314.7, 44.3],
    [['crescente', 'crescent', 'ngc6888'], 303.0, 38.35],
    [['bolha', 'bubble', 'ngc7635'], 350.2, 61.2],
    [['gaivota', 'seagull', 'ic2177'], 106.0, -10.5],
    [['running man', 'homem correndo', 'ngc1977'], 83.85, -4.83],
    [['ngc2808'], 138.01, -64.86],
    [['ngc3603'], 168.78, -61.26],
    [['nebulosa da cabeça de bruxa', 'witch head', 'ic2118'], 76.0, -7.2],
  ];
  const normKey = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/^nebulosa (da |do |de )?|^galaxia (da |do |de )?|^aglomerado (da |do |de )?/, '').replace(/[^a-z0-9]/g, '');
  const KNOWN_MAP = new Map();
  KNOWN.forEach(([names, ra, dec]) => names.forEach((n) => KNOWN_MAP.set(normKey(n), [ra, dec])));

  /** Graus a partir de número ou de texto "22 29 38.5" / "-20 50 14" (formato OBJCTRA/OBJCTDEC). */
  function sexa(v, hours) {
    if (typeof v === 'number') return v;
    const m = String(v || '').trim().match(/^([+-−]?)(\d+)[\s:hd°]+(\d+)[\s:m′']+([\d.]+)/);
    if (!m) return null;
    const val = Number(m[2]) + Number(m[3]) / 60 + Number(m[4]) / 3600;
    return (m[1] === '-' || m[1] === '−' ? -val : val) * (hours ? 15 : 1);
  }

  /** Posição de um objeto: coordenadas cadastradas → cabeçalho FITS de alguma foto → nome conhecido. */
  function resolvePosition(o, photos) {
    const P = window.Planner;
    const raH = P ? P.parseRA(o.ra) : null;
    const dec = P ? P.parseDec(o.dec) : null;
    if (raH != null && dec != null) return { ra: raH * 15, dec, src: 'catalog' };
    for (let i = photos.length - 1; i >= 0; i--) {
      const h = photos[i].fits;
      if (!h) continue;
      let ra = typeof h.RA === 'number' ? h.RA : typeof h.CRVAL1 === 'number' ? h.CRVAL1 : sexa(h.OBJCTRA, true);
      let de = typeof h.DEC === 'number' ? h.DEC : typeof h.CRVAL2 === 'number' ? h.CRVAL2 : sexa(h.OBJCTDEC, false);
      if (ra != null && de != null && Math.abs(de) <= 90) return { ra: ((ra % 360) + 360) % 360, dec: de, src: 'fits' };
    }
    for (const s of [o.catalog, o.commonName, o.id]) {
      const hit = KNOWN_MAP.get(normKey(s));
      if (hit) return { ra: hit[0], dec: hit[1], src: 'known' };
    }
    return null;
  }

  /** Alvos navegáveis: todo objeto de céu profundo com posição, com ou sem foto. */
  function buildTargets(objects, photosByObject) {
    const placed = []; const unplaced = [];
    objects
      .filter((o) => o.type !== 'planeta' && o.type !== 'paisagem' && o.id !== 'SOL' && o.id !== 'LUA')
      .forEach((o) => {
        const ph = (photosByObject[o.id] || []).filter((p) => !p.isDetail);
        const withImg = ph.filter((p) => p.thumbUrl);
        const cover = withImg.length ? withImg[withImg.length - 1] : null;
        const secs = ph.reduce((a, p) => a + (p.exposureSeconds || 0), 0);
        const t = { o, ph, cover, secs, last: ph.length ? ph[ph.length - 1] : null, img: null };
        const pos = resolvePosition(o, ph);
        if (!pos) { if (ph.length) unplaced.push(t); return; }
        placed.push(Object.assign(t, { ra: pos.ra, dec: pos.dec, vec: radec2vec(pos.ra, pos.dec) }));
      });
    return { placed, unplaced };
  }

  function render(root, ctx) {
    if (instance) instance.destroy();
    const built = buildTargets(ctx.objects, ctx.photosByObject);
    const targets = built.placed;
    const unplaced = built.unplaced;
    const shot = targets.filter((t) => t.ph.length).sort((a, b) => new Date(b.last.captureDate) - new Date(a.last.captureDate));

    // primeira visita (ou a vista anterior foi montada antes de existir foto): começa na foto mais recente
    if (view.ra == null || (view.auto && shot.length)) {
      view.auto = !shot.length;
      const first = shot[0] || targets.find((t) => t.o.id === 'M42') || targets[0];
      if (first) { view.ra = first.ra; view.dec = first.dec; } else { view.ra = 83.8; view.dec = -5.4; }
    }

    root.innerHTML = `
      <div class="dsn" id="dsn">
        <canvas class="dsn__canvas" id="dsn-canvas" aria-label="Céu navegável com as suas fotos"></canvas>
        <div class="dsn__controls">
          <button class="dsn__btn" id="dsn-zin" title="Aproximar" aria-label="Aproximar">+</button>
          <button class="dsn__btn" id="dsn-zout" title="Afastar" aria-label="Afastar">−</button>
        </div>
        <div class="dsn__hud dsn__hud--bottom">
          ${shot.length ? `
          <button class="dsn__pill" id="dsn-prev" aria-label="Foto anterior">‹</button>
          <button class="dsn__pill dsn__pill--main" id="dsn-next">🚀 Voar pra próxima foto <span>${shot.length}</span></button>
          <button class="dsn__pill" id="dsn-next2" aria-label="Próxima foto">›</button>` : `
          <div class="dsn__hint">${unplaced.length ? 'Suas fotos ainda não têm lugar no céu — veja no botão acima.' : 'Nenhuma foto de espaço profundo ainda — os pontos são os alvos do seu catálogo.'}</div>`}
        </div>
        ${unplaced.length ? `<button class="dsn__pill dsn__unplaced" id="dsn-unplaced">📷 ${unplaced.length} sem lugar no céu</button>` : ''}
        <div class="dsn__tip" id="dsn-tip">Arraste pra explorar · pinça ou roda do mouse pra aproximar · toque numa foto</div>
        <div class="dsn__card" id="dsn-card" hidden></div>
      </div>`;

    const wrap = root.querySelector('#dsn');
    const canvas = root.querySelector('#dsn-canvas');
    const g = canvas.getContext('2d');
    const card = root.querySelector('#dsn-card');
    const tip = root.querySelector('#dsn-tip');
    let W = 0; let H = 0; let dpr = 1;
    let raf = 0; let alive = true;
    let anim = null; // voo em andamento
    let hits = []; // posições na tela no último quadro, pra toque
    let frameBasis = null;
    let cy = 0; // deslocamento vertical do centro (abre espaço pro cartão no celular)
    const t0 = performance.now();

    // fotos carregadas como Image pra desenhar no canvas
    shot.forEach((t) => {
      if (!t.cover) return;
      const im = new Image();
      im.onload = () => { t.img = im; };
      im.src = t.cover.thumbUrl;
    });

    // tint estável por estrela (sem dados de cor no catálogo, dá vida ao fundo)
    const STARS = (window.SkyData && window.SkyData.STARS || []).map((s) => {
      const h = (s[3] * 2654435761) % 1000 / 1000;
      const tint = h < 0.18 ? '170,195,255' : h < 0.3 ? '255,214,170' : h < 0.36 ? '255,180,150' : '235,240,255';
      return { v: radec2vec(s[0], s[1]), mag: s[2], tint, ph: h * 6.28 };
    });
    const CONST = Object.values((window.SkyData && window.SkyData.CONSTELLATIONS) || {}).map((c) => ({
      name: c.n, p: c.p ? radec2vec(c.p[0], c.p[1]) : null,
      lines: (c.l || []).map((seg) => seg.map((p) => radec2vec(p[0], p[1]))),
    }));
    // nuvens da Via Láctea: amostras espalhadas em latitude, com intensidade "aleatória" estável (fica com cara de nuvem, não de faixa)
    const GAL = [];
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let l = 0; l < 360; l += 2) {
      for (let k = 0; k < 3; k++) {
        const bb = (rnd() - 0.5) * 12;
        GAL.push({ v: galToVec(l + rnd() * 2, bb), l, w: 0.35 + rnd() * 1.1, s: 0.55 + rnd() * 0.7 });
      }
    }
    const LMK = LANDMARKS.map((m) => Object.assign({ v: radec2vec(m.ra, m.dec) }, m));

    function resize() {
      const r = wrap.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
      canvas.width = W * dpr; canvas.height = H * dpr;
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    }

    // ---------- projeção ----------
    function basis() {
      const f = radec2vec(view.ra, view.dec);
      let east = [-f[1], f[0], 0]; // Z × f
      const n = Math.hypot(east[0], east[1]);
      east = n < 1e-6 ? [0, 1, 0] : [east[0] / n, east[1] / n, 0];
      const north = [f[1] * east[2] - f[2] * east[1], f[2] * east[0] - f[0] * east[2], f[0] * east[1] - f[1] * east[0]];
      const scale = (Math.max(W, H) / 2) / (2 * Math.tan((view.fov * D2R) / 4));
      return { f, east, north, scale };
    }
    // céu visto de dentro: leste fica à ESQUERDA quando o norte está pra cima
    function project(b, v) {
      const z = dot(v, b.f);
      if (z < -0.6) return null;
      const k = 2 / (1 + z);
      return [W / 2 - k * dot(v, b.east) * b.scale, H / 2 + cy - k * dot(v, b.north) * b.scale, z];
    }
    // ângulo (graus) → pixels perto do centro
    const degPx = (b, deg) => deg * D2R * b.scale;
    const onScreen = (p, m) => p && p[0] > -m && p[1] > -m && p[0] < W + m && p[1] < H + m;

    // ---------- desenho ----------
    function draw(now) {
      if (anim) {
        const t = Math.min(1, (now - anim.start) / anim.dur);
        const e = easeInOut(t);
        // voo: interpola a direção na esfera e "sobe" o campo no meio do caminho (sensação de salto)
        const v = [0, 1, 2].map((i) => anim.from.v[i] + (anim.to.v[i] - anim.from.v[i]) * e);
        const nv = Math.hypot(v[0], v[1], v[2]) || 1;
        const rd = vec2radec([v[0] / nv, v[1] / nv, v[2] / nv]);
        view.ra = rd[0]; view.dec = rd[1];
        const hop = Math.sin(Math.PI * e) * anim.hop;
        view.fov = Math.min(FOV_MAX, anim.from.fov + (anim.to.fov - anim.from.fov) * e + hop);
        if (t >= 1) { const done = anim.onDone; anim = null; if (done) done(); }
      }

      const cyGoal = !card.hidden && W < 640 ? -H * 0.24 : 0;
      cy += (cyGoal - cy) * 0.12;
      const b = basis(); frameBasis = b;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bg = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
      bg.addColorStop(0, '#0b1222'); bg.addColorStop(1, '#03050a');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);

      // Via Láctea: nuvens suaves ao longo do equador galáctico, mais densas perto do centro
      g.globalCompositeOperation = 'lighter';
      const bandR = Math.max(14, degPx(b, 7));
      GAL.forEach((s) => {
        const p = project(b, s.v);
        if (!onScreen(p, bandR)) return;
        const core = Math.cos(((s.l > 180 ? s.l - 360 : s.l) * D2R) / 2); // 1 no centro galáctico, 0 no anticentro
        const a = (0.016 + 0.04 * Math.pow(Math.max(0, core), 3)) * s.w * Math.min(1, view.fov / 45);
        const r = bandR * s.s * (0.8 + 0.6 * Math.max(0, core));
        const gr = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
        gr.addColorStop(0, `rgba(190,200,255,${a})`); gr.addColorStop(1, 'rgba(190,200,255,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(p[0], p[1], r, 0, 6.2832); g.fill();
      });
      g.globalCompositeOperation = 'source-over';

      // constelações
      const showConst = view.fov > 8;
      if (showConst) {
        g.strokeStyle = 'rgba(120,150,210,0.22)'; g.lineWidth = 1;
        CONST.forEach((c) => c.lines.forEach((seg) => {
          g.beginPath(); let pen = false;
          seg.forEach((v) => {
            const p = project(b, v);
            if (!p || p[2] < -0.2) { pen = false; return; }
            if (pen) g.lineTo(p[0], p[1]); else { g.moveTo(p[0], p[1]); pen = true; }
          });
          g.stroke();
        }));
        if (view.fov < 110) {
          g.fillStyle = 'rgba(140,165,215,0.42)'; g.font = '600 10px "JetBrains Mono", monospace'; g.textAlign = 'center';
          CONST.forEach((c) => { const p = c.p && project(b, c.p); if (onScreen(p, -10) && p[2] > 0) g.fillText(c.name.toUpperCase(), p[0], p[1]); });
        }
      }

      // estrelas (cintilam de leve)
      const zoomBoost = Math.min(2.2, Math.max(0.8, 60 / view.fov));
      const tw = now / 900;
      STARS.forEach((s) => {
        const p = project(b, s.v);
        if (!onScreen(p, 4)) return;
        const r = Math.max(0.35, (5.8 - s.mag) * 0.42) * zoomBoost;
        const a = Math.min(1, 0.35 + (5.5 - s.mag) * 0.17) * (0.85 + 0.15 * Math.sin(tw + s.ph));
        g.fillStyle = `rgba(${s.tint},${a})`;
        g.beginPath(); g.arc(p[0], p[1], r, 0, 6.2832); g.fill();
      });

      // marcos (só nome)
      g.font = '11px Inter, sans-serif'; g.textAlign = 'center';
      LMK.forEach((m) => {
        const p = project(b, m.v); if (!onScreen(p, -20) || p[2] < 0) return;
        if (m.r) {
          const rr = degPx(b, m.r);
          const gr = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], rr);
          gr.addColorStop(0, 'rgba(200,210,255,0.13)'); gr.addColorStop(1, 'rgba(200,210,255,0)');
          g.fillStyle = gr; g.beginPath(); g.arc(p[0], p[1], rr, 0, 6.2832); g.fill();
        }
        g.fillStyle = 'rgba(170,185,220,0.5)'; g.fillText(m.name, p[0], p[1] + (m.r ? 4 : 14));
      });

      // alvos
      hits = [];
      const pulse = 0.5 + 0.5 * Math.sin((now - t0) / 700);
      // primeiro os não fotografados (ficam por baixo)
      targets.forEach((t) => {
        if (t.ph.length) return;
        const p = project(b, t.vec); if (!onScreen(p, 10) || p[2] < -0.2) return;
        const sel = t.o.id === selectedId;
        g.strokeStyle = sel ? 'rgba(232,147,90,0.95)' : 'rgba(150,170,210,0.45)';
        g.setLineDash([3, 3]); g.lineWidth = 1.2;
        g.beginPath(); g.arc(p[0], p[1], 7, 0, 6.2832); g.stroke(); g.setLineDash([]);
        if (view.fov < 75 || sel) {
          g.fillStyle = sel ? 'rgba(240,200,170,0.95)' : 'rgba(150,170,210,0.6)';
          g.font = '11px Inter, sans-serif'; g.textAlign = 'left';
          g.fillText(t.o.catalog && t.o.catalog !== '—' ? t.o.catalog : t.o.commonName, p[0] + 11, p[1] + 4);
        }
        hits.push({ t, x: p[0], y: p[1], r: 16 });
      });
      // depois as suas fotos, das menores pras maiores
      const shotOnScreen = [];
      shot.forEach((t) => {
        const p = project(b, t.vec); if (!onScreen(p, 200) || p[2] < -0.2) return;
        // tamanho: o tamanho real no céu, mas nunca pequeno demais pra tocar
        const ang = Math.max(0.2, (t.o.sizeArcmin || 15) / 60);
        const r = Math.min(Math.min(W, H) * 0.32, Math.max(22, degPx(b, ang) / 2 * 1.6));
        shotOnScreen.push({ t, p, r });
      });
      shotOnScreen.sort((a, c) => a.r - c.r).forEach(({ t, p, r }) => {
        const sel = t.o.id === selectedId;
        const hours = t.secs / 3600;
        const glow = r * (1.25 + Math.min(1.4, Math.log10(1 + hours * 3) * 0.9)) + pulse * 4;
        g.globalCompositeOperation = 'lighter';
        const gr = g.createRadialGradient(p[0], p[1], r * 0.7, p[0], p[1], glow);
        gr.addColorStop(0, sel ? 'rgba(232,147,90,0.55)' : 'rgba(94,200,216,0.38)');
        gr.addColorStop(1, 'rgba(94,200,216,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(p[0], p[1], glow, 0, 6.2832); g.fill();
        g.globalCompositeOperation = 'source-over';

        g.save();
        g.beginPath(); g.arc(p[0], p[1], r, 0, 6.2832); g.closePath();
        g.fillStyle = '#0a0f1a'; g.fill();
        g.clip();
        if (t.img && t.img.naturalWidth) {
          const iw = t.img.naturalWidth; const ih = t.img.naturalHeight; const s = (2 * r) / Math.min(iw, ih);
          g.drawImage(t.img, p[0] - (iw * s) / 2, p[1] - (ih * s) / 2, iw * s, ih * s);
        } else {
          g.fillStyle = 'rgba(94,200,216,0.25)'; g.fillRect(p[0] - r, p[1] - r, 2 * r, 2 * r);
        }
        g.restore();
        g.lineWidth = sel ? 2.5 : 1.5;
        g.strokeStyle = sel ? 'rgba(232,147,90,1)' : 'rgba(170,230,240,0.85)';
        g.beginPath(); g.arc(p[0], p[1], r, 0, 6.2832); g.stroke();

        g.textAlign = 'center';
        g.font = '600 12px "Space Grotesk", Inter, sans-serif';
        g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillText(t.o.commonName, p[0] + 1, p[1] + r + 17);
        g.fillStyle = sel ? '#f3c4a2' : '#e8eaed'; g.fillText(t.o.commonName, p[0], p[1] + r + 16);
        hits.push({ t, x: p[0], y: p[1], r: Math.max(r, 20) });
      });

      if (alive) raf = requestAnimationFrame(draw);
    }

    // ---------- voo ----------
    function flyTo(t, opts) {
      const fromV = radec2vec(view.ra, view.dec);
      const ang = Math.acos(Math.max(-1, Math.min(1, dot(fromV, t.vec)))) / D2R;
      const objDeg = Math.max(0.3, (t.o.sizeArcmin || 15) / 60);
      const toFov = (opts && opts.fov) || Math.max(18, Math.min(40, objDeg * 12));
      // salto alto quando a distância é grande: dá a sensação de atravessar o céu
      const hop = Math.min(80, ang * 0.55);
      anim = {
        start: performance.now(), dur: 900 + Math.min(1400, ang * 9),
        from: { v: fromV, fov: view.fov }, to: { v: t.vec, fov: toFov }, hop,
        onDone: opts && opts.onDone,
      };
      // caminho por grande círculo: se for quase o lado oposto, passa por um ponto intermediário
      if (ang > 170) {
        const mid = radec2vec((view.ra + 90) % 360, 0);
        anim.to = { v: mid, fov: view.fov }; anim.hop = 0;
        anim.onDone = () => flyTo(t, opts);
      }
    }

    function showCard(t) {
      selectedId = t.o.id;
      const cover = t.cover;
      card.innerHTML = t.ph.length ? `
        <button class="dsn__card-close" aria-label="Fechar">×</button>
        <div class="dsn__card-img">${cover ? `<img src="${cover.thumbUrl}" alt="" />` : ''}</div>
        <div class="dsn__card-body">
          <div class="dp-card__cat">${esc(t.o.catalog && t.o.catalog !== '—' ? t.o.catalog : '')}${t.o.catalog && t.o.catalog !== '—' && t.o.constellation && t.o.constellation !== '—' ? ' · ' : ''}${t.o.constellation && t.o.constellation !== '—' ? esc(t.o.constellation) : ''}</div>
          <div class="dsn__card-name">${esc(t.o.commonName)}</div>
          <div class="dsn__card-meta">${t.ph.length} foto${t.ph.length > 1 ? 's' : ''}${t.secs ? ` · ${esc(fmtExp(t.secs))} de integração` : ''}<br>última em ${fmtDate(t.last.captureDate)}</div>
          <button class="btn-primary dsn__card-open">Abrir →</button>
        </div>` : `
        <button class="dsn__card-close" aria-label="Fechar">×</button>
        <div class="dsn__card-body">
          <div class="dp-card__cat">${esc(t.o.catalog && t.o.catalog !== '—' ? t.o.catalog : '')}${t.o.catalog && t.o.catalog !== '—' && t.o.constellation && t.o.constellation !== '—' ? ' · ' : ''}${t.o.constellation && t.o.constellation !== '—' ? esc(t.o.constellation) : ''}</div>
          <div class="dsn__card-name">${esc(t.o.commonName)}</div>
          <div class="dsn__card-meta">Ainda não fotografado — um lugar pra conquistar.</div>
          <button class="btn-secondary dsn__card-open">Ver ficha →</button>
        </div>`;
      card.hidden = false;
      card.querySelector('.dsn__card-close').addEventListener('click', hideCard);
      card.querySelector('.dsn__card-open').addEventListener('click', () => ctx.onOpenObject(t.o.id));
    }
    function hideCard() { card.hidden = true; selectedId = null; }

    // fotos de alvos sem posição conhecida: não somem, ficam listadas aqui
    function showUnplaced() {
      selectedId = null;
      card.innerHTML = `
        <button class="dsn__card-close" aria-label="Fechar">×</button>
        <div class="dsn__card-body">
          <div class="dsn__card-name">Sem lugar no céu</div>
          <div class="dsn__card-meta">Esses alvos não têm coordenadas no cadastro nem no arquivo. Fotos em FITS do Seestar se posicionam sozinhas.</div>
          <div class="dsn__list">
            ${unplaced.map((t) => `
              <button class="dsn__list-item" data-open="${esc(t.o.id)}">
                ${t.cover ? `<img src="${t.cover.thumbUrl}" alt="" />` : '<span class="dsn__list-noimg"></span>'}
                <span><strong>${esc(t.o.commonName)}</strong><small>${t.ph.length} foto${t.ph.length > 1 ? 's' : ''}${t.secs ? ' · ' + esc(fmtExp(t.secs)) : ''}</small></span>
              </button>`).join('')}
          </div>
        </div>`;
      card.hidden = false;
      card.querySelector('.dsn__card-close').addEventListener('click', hideCard);
      card.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => ctx.onOpenObject(b.dataset.open)));
    }

    let cursor = -1;
    function step(dir) {
      if (!shot.length) return;
      const cur = shot.findIndex((t) => t.o.id === selectedId);
      cursor = ((cur >= 0 ? cur : cursor) + dir + shot.length) % shot.length;
      const t = shot[cursor];
      hideCard(); selectedId = t.o.id;
      flyTo(t, { onDone: () => showCard(t) });
    }

    // ---------- interação ----------
    const pointers = new Map();
    let drag = null; let pinch = null; let moved = 0;
    function hideTip() { if (tip) tip.classList.add('dsn__tip--gone'); }

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      anim = null; moved = 0;
      if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY };
      if (pointers.size === 2) {
        const [a, c] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - c.x, a.y - c.y), fov: view.fov }; drag = null;
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size >= 2) {
        const [a, c] = [...pointers.values()];
        const d = Math.hypot(a.x - c.x, a.y - c.y);
        view.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, pinch.fov * (pinch.d / Math.max(1, d))));
        moved += 10; hideTip();
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY };
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 6) hideTip();
      const b = frameBasis || basis();
      const k = 1 / (b.scale * D2R); // graus por pixel no centro
      view.ra = (view.ra + (dx * k) / Math.max(0.15, Math.cos(view.dec * D2R)) + 360) % 360;
      view.dec = Math.max(-89.5, Math.min(89.5, view.dec + dy * k));
    });
    function endPointer(e) {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 1) { const [a] = [...pointers.values()]; drag = { x: a.x, y: a.y }; return; }
      drag = null;
      if (e.type === 'pointerup' && moved < 6) {
        const r = canvas.getBoundingClientRect();
        const x = e.clientX - r.left; const y = e.clientY - r.top;
        let best = null; let bd = Infinity;
        hits.forEach((h) => { const d = Math.hypot(h.x - x, h.y - y); if (d <= h.r && d < bd) { bd = d; best = h; } });
        // fotos têm prioridade sobre pontos vazios por baixo
        const photoHit = hits.filter((h) => h.t.ph.length && Math.hypot(h.x - x, h.y - y) <= h.r).pop();
        if (photoHit) best = photoHit;
        if (best) { hideTip(); const t = best.t; selectedId = t.o.id; flyTo(t, { onDone: () => showCard(t) }); } else hideCard();
      }
    }
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault(); anim = null; hideTip();
      view.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, view.fov * Math.exp(e.deltaY * 0.0012)));
    }, { passive: false });

    const zoomBy = (f) => { anim = null; view.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, view.fov * f)); };
    root.querySelector('#dsn-zin').addEventListener('click', () => zoomBy(0.7));
    root.querySelector('#dsn-zout').addEventListener('click', () => zoomBy(1.4));
    const nx = root.querySelector('#dsn-next'); if (nx) nx.addEventListener('click', () => step(1));
    const nx2 = root.querySelector('#dsn-next2'); if (nx2) nx2.addEventListener('click', () => step(1));
    const pv = root.querySelector('#dsn-prev'); if (pv) pv.addEventListener('click', () => step(-1));
    const up = root.querySelector('#dsn-unplaced'); if (up) up.addEventListener('click', showUnplaced);

    function onKey(e) {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === '+' || e.key === '=') zoomBy(0.8);
      else if (e.key === '-') zoomBy(1.25);
      else if (e.key === 'Escape') hideCard();
    }
    window.addEventListener('keydown', onKey);
    const ro = new ResizeObserver(resize); ro.observe(wrap);
    resize();

    // se voltou da ficha de um alvo, reabre o cartão dele
    if (selectedId) { const t = targets.find((x) => x.o.id === selectedId); if (t) showCard(t); else selectedId = null; }

    raf = requestAnimationFrame(draw);
    // para quando a página troca (o app reescreve o #app-root)
    const mo = new MutationObserver(() => { if (!document.body.contains(canvas)) destroy(); });
    mo.observe(document.body, { childList: true, subtree: true });

    function destroy() {
      if (!alive) return;
      alive = false; cancelAnimationFrame(raf);
      ro.disconnect(); mo.disconnect();
      window.removeEventListener('keydown', onKey);
      if (instance && instance.destroy === destroy) instance = null;
    }
    instance = { destroy };
  }

  return { render };
})();
