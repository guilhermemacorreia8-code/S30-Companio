/**
 * AIView - as funções do app que usam o Claude (pelo seu Worker; ver js/claude-ai.js):
 *  - Crítica da foto      rota #/critique/<fotoId> (botão "🧐 Crítica" na foto ampliada)
 *  - Ficha do alvo        quadro na página do objeto
 *  - Resumo da noite      quadro no Plano da noite
 *  - Diário das noites e Retrospectiva do ano   no Dashboard anual
 *
 * O app junta os números que ele já calculou e manda pro Worker; a IA só interpreta.
 * Onde fica guardado: crítica na foto (sincroniza), ficha no objeto (sincroniza),
 * resumo/diário/retrospectiva neste aparelho (localStorage).
 */
window.AIView = (function () {
  const AI = () => window.ClaudeAI;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const TYPE_PT = { nebulosa: 'nebulosa', galaxia: 'galáxia', aglomerado: 'aglomerado de estrelas', planeta: 'planeta', paisagem: 'paisagem / Via Láctea' };

  const dateLong = (d) => { d = new Date(d); return `${d.getDate()} de ${MONTHS[d.getMonth()]} de ${d.getFullYear()}`; };
  const when = (iso) => { try { return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }); } catch (e) { return ''; } };
  const minutes = (sec) => Math.round((sec || 0) / 60);

  function local(key) { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; } }
  function keepLocal(key, k, v, max) {
    const all = local(key); all[k] = v;
    const ks = Object.keys(all); while (ks.length > (max || 40)) delete all[ks.shift()];
    localStorage.setItem(key, JSON.stringify(all));
  }

  // ---------- dados que o app já sabe ----------

  function placeHint() {
    const loc = window.Locations && window.Locations.getActive ? window.Locations.getActive() : null;
    if (!loc || loc.lat == null) return { hemisferio: 'sul' };
    return { hemisferio: loc.lat < 0 ? 'sul' : 'norte', latitudeAproximada: Math.round(loc.lat) };
  }

  function objectFacts(obj, photos) {
    const main = (photos || []).filter((p) => !p.isDetail);
    const f = {
      nome: obj.commonName, catalogo: obj.catalog, tipo: TYPE_PT[obj.type] || obj.type, constelacao: obj.constellation,
      ra: obj.ra, dec: obj.dec, magnitude: obj.magnitude, tamanhoArcmin: obj.sizeArcmin,
      campoS30Arcmin: '127 × 72',
      fotografo: placeHint(),
      sessoes: main.length,
      integracaoTotalMin: minutes(main.reduce((a, p) => a + (p.exposureSeconds || 0), 0)),
    };
    try { const t = window.Catalog.getExposureTarget(obj); if (t && t.filter) f.filtroRecomendadoPeloApp = t.filter; } catch (e) { /* sem meta */ }
    const prog = window.Integration && !['planeta', 'paisagem'].includes(obj.type) ? window.Integration.progress(obj, main) : null;
    if (prog) {
      f.metaIntegracao = {
        ceuDeCasaBortle: prog.homeBortle,
        minimoMin: prog.target.min, bomMin: prog.target.good, excelenteMin: prog.target.great,
        jaTemEquivalenteMin: prog.eqMinutes, faltaParaBomMin: prog.remainingMinutes, noitesQueFaltam: prog.nightsLeft,
        duoBandAjuda: prog.duoBand,
      };
    }
    return f;
  }

  function photoFacts(p) {
    const f = {
      data: dateLong(p.captureDate),
      integracaoMin: p.exposureSeconds ? Math.round(p.exposureSeconds / 6) / 10 : null,
      subexposicoes: p.frames || p.framesStacked || null,
      segundosPorSub: p.secondsPerFrame || null,
      filtro: p.filterUsed || p.filter || null,
      ganho: p.gain != null && p.gain !== '' ? p.gain : null,
      local: p.location || null,
      notasDoFotografo: p.notes || null,
    };
    try { const b = window.Integration.bortleForPhoto(p); f.bortleDoLocal = b.bortle; if (!b.known) f.bortleEstimado = true; } catch (e) { /* ok */ }
    try { const m = window.Moon.phaseForDate(new Date(p.captureDate)); f.lua = `${m.illumination}% iluminada (${m.phaseName})`; } catch (e) { /* ok */ }
    if (p.snrProxy != null) f.snrMedidoPeloApp = p.snrProxy + (p.analysisConfidence === 'baixa' ? ' (medida pouco confiável)' : '');
    if (p.framesKeptPercent) f.framesAproveitadosPct = p.framesKeptPercent;
    const sol = window.SkyAnnotate && window.SkyAnnotate.saved ? window.SkyAnnotate.saved(p) : null;
    if (sol) f.astrometria = { escalaArcsecPorPx: Math.round(sol.scale * 100) / 100, campoArcmin: `${Math.round(sol.fovW)} × ${Math.round(sol.fovH)}`, norteGrausHorario: Math.round(sol.rot), estrelasCasadas: sol.n };
    Object.keys(f).forEach((k) => { if (f[k] == null) delete f[k]; });
    return f;
  }

  function findPhoto(ctx, id) {
    const map = ctx.getPhotosByObject();
    for (const oid of Object.keys(map)) {
      const p = map[oid].find((x) => String(x.id) === String(id));
      if (p) return { p, obj: ctx.getObjects().find((o) => o.id === p.objectId) || null, siblings: map[oid] };
    }
    return null;
  }

  // ---------- crítica da foto ----------

  async function renderCritique(root, ctx, photoId) {
    const hit = findPhoto(ctx, photoId);
    if (!hit) { root.innerHTML = '<div class="detail-view"><button class="detail-back" id="btn-back">← Voltar</button><p class="hint">Foto não encontrada.</p></div>'; root.querySelector('#btn-back').addEventListener('click', () => history.back()); return; }
    const { p, obj, siblings } = hit;
    const name = obj ? obj.commonName : 'Foto';
    const main = siblings.filter((x) => !x.isDetail).sort((a, b) => new Date(a.captureDate) - new Date(b.captureDate));
    const prev = main.filter((x) => x.id !== p.id && new Date(x.captureDate) < new Date(p.captureDate)).pop() || null;
    const facts = photoFacts(p);
    const saved = p.aiCritique;
    root.innerHTML = `
      <div class="detail-view ai-view">
        <button class="detail-back" id="btn-back">← ${obj ? 'Voltar a ' + esc(name) : 'Voltar'}</button>
        <h1 class="detail-title__name" style="margin-bottom:4px;">🧐 Crítica da foto</h1>
        <p class="hint">${esc(name)} · ${esc(facts.data)}${prev ? ` · comparando com a sessão de ${esc(when(prev.captureDate))}` : ''}</p>
        <div class="ai-crit">
          <div class="ai-crit__img">${p.thumbUrl || p.objectUrl ? `<img src="${p.objectUrl || p.thumbUrl}" alt="${esc(name)}">` : ''}</div>
          <div class="ai-crit__side">
            <div class="panel">
              <div class="panel__title">O que o app sabe da foto</div>
              <div class="data-grid">${[
                ['Integração', facts.integracaoMin ? `${facts.integracaoMin} min${facts.subexposicoes ? ` (${facts.subexposicoes} × ${facts.segundosPorSub || '?'} s)` : ''}` : '—'],
                ['Filtro', facts.filtro || '—'], ['Local', facts.local ? `${facts.local}${facts.bortleDoLocal ? ' · Bortle ' + facts.bortleDoLocal : ''}` : '—'],
                ['Lua', facts.lua || '—'], ['SNR medido', facts.snrMedidoPeloApp || 'não analisada (🔬 Analisar)'],
              ].map(([k, v]) => `<div class="data-row"><span class="data-row__label">${k}</span><span class="data-row__leader"></span><span class="data-row__value">${esc(v)}</span></div>`).join('')}</div>
            </div>
            <div class="panel">
              <div class="panel__title">Crítica ${saved ? `<span class="pv-muted">· ${esc(when(saved.at))}</span>` : ''}</div>
              <div id="ai-crit-out">${saved ? AI().md(saved.text) : '<p class="hint">A IA olha a foto e os dados acima e diz o que ficou bom, o que dá pra melhorar e o que fazer na próxima sessão. Custa uns 2 centavos de dólar.</p>'}</div>
              ${AI().button('crit', saved ? '↺ Pedir outra crítica' : '✨ Pedir crítica')}
            </div>
          </div>
        </div>
      </div>`;
    root.querySelector('#btn-back').addEventListener('click', () => { location.hash = obj ? '#/object/' + encodeURIComponent(obj.id) : '#/'; });
    AI().wire(root, 'crit', async () => {
      const full = await window.DB.getPhoto(p.id);
      const image = await AI().imageFromBlob(full && (full.blob || full.thumbBlob), 1280);
      if (!image) throw new Error('Não consegui abrir a imagem desta foto.');
      let previousImage = null;
      if (prev) { const pf = await window.DB.getPhoto(prev.id); previousImage = await AI().imageFromBlob(pf && (pf.thumbBlob || pf.blob), 768); }
      const data = {
        alvo: obj ? objectFacts(obj, siblings) : { nome: 'desconhecido' },
        fotoAtual: facts,
        fotoAnterior: prev ? photoFacts(prev) : null,
        outrasSessoes: main.filter((x) => x.id !== p.id).slice(-8).map((x) => ({ data: dateLong(x.captureDate), integracaoMin: minutes(x.exposureSeconds), snr: x.snrProxy, local: x.location })),
      };
      const text = await AI().call('critica', data, { image, previousImage });
      const rec = { text, at: new Date().toISOString() };
      await window.DB.updatePhoto(p.id, { aiCritique: rec });
      p.aiCritique = rec;
      if (location.hash === '#/critique/' + photoId) renderCritique(root, ctx, photoId);
    });
  }

  // ---------- ficha do alvo ----------

  function sheetHtml(obj) {
    if (!obj || obj.type === 'paisagem') return '';
    const s = obj.aiSheet;
    return `<div class="panel ai-sheet" id="ai-sheet">
      <div class="panel__title">✨ Ficha do alvo ${s ? `<span class="pv-muted">· escrita pela IA em ${esc(when(s.at))}</span>` : ''}</div>
      ${s ? AI().md(s.text) : '<p class="hint">O que é, o que procurar na sua foto, como ele fica no S30 e quando fotografar — escrita pela IA a partir dos dados do app. Fica guardada no alvo.</p>'}
      ${AI().button('sheet', s ? '↺ Reescrever ficha' : '✨ Escrever ficha')}
    </div>`;
  }

  function wireSheet(root, obj, photos, onSaved) {
    if (!obj || obj.type === 'paisagem') return;
    AI().wire(root, 'sheet', async () => {
      const data = objectFacts(obj, photos);
      if (obj.wikiExtract && window.Wiki && window.Wiki.isAstro(obj.wikiExtract)) data.resumoWikipedia = String(obj.wikiExtract).slice(0, 1500);
      const text = await AI().call('ficha', data);
      obj.aiSheet = { text, at: new Date().toISOString() };
      await window.DB.upsertObject(obj);
      const el = root.querySelector('#ai-sheet');
      if (el) { el.outerHTML = sheetHtml(obj); wireSheet(root, obj, photos, onSaved); }
      if (onSaved) onSaved(obj);
    });
  }

  // ---------- resumo da noite (Plano da noite) ----------

  const BRIEF = 's30-ai-brief';
  function briefingHtml(key) {
    const s = local(BRIEF)[key];
    return `<div class="panel ai-brief" id="ai-brief">
      <div class="panel__title">✨ Resumo da noite ${s ? `<span class="pv-muted">· ${esc(new Date(s.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))}</span>` : ''}</div>
      ${s ? AI().md(s.text) : '<p class="hint">A IA lê a previsão, a Lua e a lista de alvos abaixo e diz se a noite vale a pena e em que ordem fotografar.</p>'}
      ${AI().button('brief', s ? '↺ Refazer resumo' : '✨ Resumir a noite')}
    </div>`;
  }

  /** getData() devolve os números da noite (montados pelo planner-view) ou lança erro. */
  function wireBriefing(root, key, getData) {
    AI().wire(root, 'brief', async () => {
      const data = await getData();
      const text = await AI().call('briefing', data);
      keepLocal(BRIEF, key, { text, at: new Date().toISOString() }, 20);
      const el = root.querySelector('#ai-brief');
      if (el) { el.outerHTML = briefingHtml(key); wireBriefing(root, key, getData); }
    });
  }

  // ---------- diário e retrospectiva (Dashboard anual) ----------

  const DIARY = 's30-ai-diary';
  const YEAR = 's30-ai-year';

  /** "Noite" = data local de quem começou a fotografar (fotos até o meio-dia contam pra noite anterior). */
  function nightKey(iso) { const d = new Date(new Date(iso).getTime() - 12 * 3600e3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

  function nights(ctx) {
    const objs = new Map(ctx.getObjects().map((o) => [o.id, o]));
    const byNight = {};
    Object.values(ctx.getPhotosByObject()).flat().filter((p) => !p.isDetail && p.captureDate).forEach((p) => {
      const k = nightKey(p.captureDate);
      (byNight[k] = byNight[k] || []).push(p);
    });
    return Object.keys(byNight).sort().reverse().map((k) => ({ key: k, photos: byNight[k], objs }));
  }

  function nightData(n, ctx) {
    const all = Object.values(ctx.getPhotosByObject()).flat().filter((p) => !p.isDetail);
    const [y, m, d] = n.key.split('-').map(Number);
    const out = { noite: dateLong(new Date(y, m - 1, d)), alvos: [] };
    try { const mo = window.Moon.phaseForDate(new Date(y, m - 1, d, 22)); out.lua = `${mo.illumination}% (${mo.phaseName})`; } catch (e) { /* ok */ }
    const byObj = {};
    n.photos.forEach((p) => { (byObj[p.objectId] = byObj[p.objectId] || []).push(p); });
    Object.entries(byObj).forEach(([oid, ps]) => {
      const o = n.objs.get(oid);
      const earlier = all.filter((p) => p.objectId === oid && nightKey(p.captureDate) < n.key);
      const item = { alvo: o ? `${o.commonName}${o.catalog && o.catalog !== o.commonName ? ' (' + o.catalog + ')' : ''}` : oid, tipo: o ? TYPE_PT[o.type] || o.type : '', integracaoMin: minutes(ps.reduce((a, p) => a + (p.exposureSeconds || 0), 0)), fotos: ps.length, primeiraVez: earlier.length === 0 };
      const f = photoFacts(ps[ps.length - 1]); ['filtro', 'local', 'bortleDoLocal', 'notasDoFotografo', 'snrMedidoPeloApp'].forEach((k) => { if (f[k] != null) item[k] = f[k]; });
      if (o && window.Integration && !['planeta', 'paisagem'].includes(o.type)) {
        const upTo = all.filter((p) => p.objectId === oid && nightKey(p.captureDate) <= n.key);
        const pr = window.Integration.progress(o, upTo);
        if (pr) { item.integracaoAcumuladaEquivalenteMin = pr.eqMinutes; item.metaBomMin = pr.target.good; item.bateuMetaNestaNoite = pr.eqMinutes >= pr.target.good && window.Integration.progress(o, earlier).eqMinutes < pr.target.good; }
      }
      out.alvos.push(item);
    });
    return out;
  }

  function diaryHtml(ctx) {
    const list = nights(ctx).slice(0, 8);
    if (!list.length) return '';
    const saved = local(DIARY);
    return `<div class="panel ai-diary" id="ai-diary">
      <div class="panel__title">📓 Diário das noites <span class="pv-muted">· escrito pela IA a partir das suas fotos</span></div>
      ${list.map((n) => {
        const names = [...new Set(n.photos.map((p) => (n.objs.get(p.objectId) || {}).commonName || p.objectId))];
        const s = saved[n.key];
        const [y, m, d] = n.key.split('-').map(Number);
        return `<details class="ai-night" ${s ? '' : ''}>
          <summary><b>${esc(new Date(y, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }))}</b> <span class="pv-muted">· ${esc(names.slice(0, 4).join(', '))}${names.length > 4 ? '…' : ''} · ${minutes(n.photos.reduce((a, p) => a + (p.exposureSeconds || 0), 0))} min</span>${s ? ' 📓' : ''}</summary>
          <div data-ai-diary-out="${n.key}">${s ? AI().md(s.text) : ''}</div>
          ${AI().button('diary-' + n.key, s ? '↺ Reescrever' : '✨ Escrever o diário desta noite')}
        </details>`;
      }).join('')}
    </div>`;
  }

  function yearData(year, ctx) {
    const objs = new Map(ctx.getObjects().map((o) => [o.id, o]));
    const all = Object.values(ctx.getPhotosByObject()).flat().filter((p) => !p.isDetail && p.captureDate);
    const inYear = all.filter((p) => new Date(p.captureDate).getFullYear() === year);
    const before = all.filter((p) => new Date(p.captureDate).getFullYear() < year);
    const per = {};
    inYear.forEach((p) => { const r = per[p.objectId] = per[p.objectId] || { min: 0, sessoes: 0 }; r.min += (p.exposureSeconds || 0) / 60; r.sessoes++; });
    const months = {}; const nightsSet = new Set();
    inYear.forEach((p) => { months[MONTHS[new Date(p.captureDate).getMonth()]] = 1; nightsSet.add(nightKey(p.captureDate)); });
    const perNight = {}; inYear.forEach((p) => { const k = nightKey(p.captureDate); perNight[k] = (perNight[k] || 0) + (p.exposureSeconds || 0) / 60; });
    const best = Object.entries(perNight).sort((a, b) => b[1] - a[1])[0];
    const label = (oid) => { const o = objs.get(oid); return o ? `${o.commonName}${o.catalog && o.catalog !== o.commonName ? ' (' + o.catalog + ')' : ''}` : oid; };
    const alvos = Object.entries(per).sort((a, b) => b[1].min - a[1].min).map(([oid, r]) => {
      const o = objs.get(oid); const item = { alvo: label(oid), tipo: o ? TYPE_PT[o.type] || o.type : '', integracaoMin: Math.round(r.min), sessoes: r.sessoes, novoNesteAno: !before.some((p) => p.objectId === oid) };
      if (o && window.Integration && !['planeta', 'paisagem'].includes(o.type)) { const pr = window.Integration.progress(o, all.filter((p) => p.objectId === oid)); if (pr) item.progressoMetaBomPct = Math.round(pr.pctGood * 100); }
      return item;
    });
    const owned = new Set(all.map((p) => p.objectId));
    const sugestoes = (window.Planner && window.Planner.SUGGESTIONS || []).filter((s) => !owned.has(s.id)).slice(0, 15).map((s) => `${s.commonName} (${TYPE_PT[s.type] || s.type})`);
    const out = {
      ano: year, fotografo: placeHint(),
      integracaoTotalMin: Math.round(inYear.reduce((a, p) => a + (p.exposureSeconds || 0), 0) / 60),
      noitesDeObservacao: nightsSet.size, fotos: inYear.length, alvosDistintos: alvos.length,
      mesesComFoto: Object.keys(months),
      noiteMaisLonga: best ? { data: best[0], integracaoMin: Math.round(best[1]) } : null,
      alvos: alvos.slice(0, 40),
      alvosDoCeuDoSulQueAindaNaoTem: sugestoes,
    };
    if (year === new Date().getFullYear()) out.observacao = `O ano ainda não terminou (hoje é ${dateLong(new Date())}).`;
    return out;
  }

  function yearHtml(year) {
    const s = local(YEAR)[year];
    return `<div class="ai-year" id="ai-year-${year}">
      ${s ? AI().md(s.text) : ''}
      ${AI().button('year-' + year, s ? '↺ Refazer retrospectiva' : `✨ Retrospectiva de ${year} com IA`)}
    </div>`;
  }

  function wireDashboard(root, ctx) {
    root.querySelectorAll('[data-ai-year-slot]').forEach((slot) => {
      const year = Number(slot.dataset.aiYearSlot);
      const paint = () => {
        slot.innerHTML = yearHtml(year);
        AI().wire(slot, 'year-' + year, async () => {
          const text = await AI().call('retrospectiva', yearData(year, ctx));
          keepLocal(YEAR, String(year), { text, at: new Date().toISOString() }, 20);
          paint();
        });
      };
      paint();
    });
    const dslot = root.querySelector('[data-ai-diary-slot]');
    if (!dslot) return;
    dslot.innerHTML = diaryHtml(ctx);
    nights(ctx).slice(0, 8).forEach((n) => {
      AI().wire(dslot, 'diary-' + n.key, async () => {
        const text = await AI().call('diario', nightData(n, ctx));
        keepLocal(DIARY, n.key, { text, at: new Date().toISOString() }, 120);
        const out = dslot.querySelector(`[data-ai-diary-out="${n.key}"]`);
        if (out) out.innerHTML = AI().md(text);
        const go = dslot.querySelector(`[data-ai-block="diary-${n.key}"] [data-ai-go]`);
        if (go) setTimeout(() => { go.textContent = '↺ Reescrever'; }, 0);
      });
    });
  }

  return { renderCritique, sheetHtml, wireSheet, briefingHtml, wireBriefing, wireDashboard, objectFacts, photoFacts, nightData, yearData };
})();
