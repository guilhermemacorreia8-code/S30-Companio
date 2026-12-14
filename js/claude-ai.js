/**
 * ClaudeAI - ponte do app com o seu Worker de IA no Cloudflare (worker/legenda-ia.js).
 * O app nunca fala direto com a Anthropic: a chave fica no Worker. Aqui ficam só o
 * endereço do Worker e a senha do app (APP_KEY), guardados neste aparelho.
 *
 * - ready()                        → true se o Worker está configurado
 * - call(task, data, extra)        → texto (lança Error com mensagem em português)
 * - imageFromBlob(blob, maxPx)     → data URL JPEG reduzida, pra mandar junto
 * - imageFromCanvas(canvas, maxPx)
 * - md(texto)                      → HTML simples (## títulos, - listas, **negrito**)
 * - configHtml(open) / wireConfig(root, onSaved) → quadrinho de ajuste reaproveitável
 * - button(id, label, busy)        → botão + engrenagem + linha de status
 */
window.ClaudeAI = (function () {
  const STORE = 's30-ai';

  function cfg() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } }
  function ready() { const c = cfg(); return !!(c.url && c.key); }
  function save(url, key) { localStorage.setItem(STORE, JSON.stringify({ url, key })); }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  async function call(task, data, extra) {
    const c = cfg();
    if (!c.url || !c.key) throw new Error('Configure o seu Worker de IA primeiro (⚙).');
    if (navigator.onLine === false) throw new Error('Sem internet agora.');
    const body = Object.assign({ task, data }, extra || {});
    let r;
    try {
      r = await fetch(c.url.replace(/\/+$/, ''), { method: 'POST', headers: { 'content-type': 'application/json', 'x-app-key': c.key }, body: JSON.stringify(body) });
    } catch (e) { throw new Error('Não consegui falar com o Worker. Confira o endereço e a internet.'); }
    const res = await r.json().catch(() => null);
    if (!r.ok || !res || !(res.text || res.caption)) throw new Error((res && res.error) || ('Erro HTTP ' + r.status));
    return res.text || res.caption;
  }

  function imageFromCanvas(src, maxPx) {
    const k = Math.min(1, (maxPx || 1024) / Math.max(src.width, src.height));
    const c = document.createElement('canvas'); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }

  async function imageFromBlob(blob, maxPx) {
    if (!(blob instanceof Blob)) return null;
    try {
      const bmp = await createImageBitmap(blob);
      const out = imageFromCanvas(bmp, maxPx);
      if (bmp.close) bmp.close();
      return out;
    } catch (e) { return null; }
  }

  /** Markdown mínimo que o Worker pede ao modelo. Escapa tudo antes. */
  function md(text) {
    const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    const out = []; let list = false;
    String(text || '').split(/\r?\n/).forEach((line) => {
      const t = line.trim();
      const li = t.match(/^[-*•]\s+(.*)$/);
      if (li) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(li[1])}</li>`); return; }
      if (list) { out.push('</ul>'); list = false; }
      const hd = t.match(/^#{1,4}\s+(.*)$/);
      if (hd) out.push(`<h4>${inline(hd[1])}</h4>`);
      else if (t) out.push(`<p>${inline(t)}</p>`);
    });
    if (list) out.push('</ul>');
    return `<div class="ai-md">${out.join('')}</div>`;
  }

  function configHtml(open) {
    const c = cfg();
    return `<div class="ai-cfg" data-ai-cfg ${open ? '' : 'hidden'}>
      <p class="hint">As funções de IA usam um servidorzinho seu no Cloudflare. Como criar: veja o arquivo IA-LEGENDAS-SETUP.md do projeto.</p>
      <label>Endereço do Worker <input type="url" data-ai-url placeholder="https://s30-legenda.seu-nome.workers.dev" value="${esc(c.url || '')}"></label>
      <label>Senha do app <input type="password" data-ai-key autocomplete="off" value="${esc(c.key || '')}"></label>
      <div class="ai-row"><button class="btn-secondary" data-ai-save>Salvar</button></div>
    </div>`;
  }

  /** Botão principal + ⚙ + status + ajuste. O id identifica o bloco na página. */
  function button(id, label, busy) {
    return `<div class="ai-block" data-ai-block="${esc(id)}">
      <div class="ai-row"><button class="btn-secondary ai-go" data-ai-go ${busy ? 'disabled' : ''}>${busy ? '✨ Escrevendo…' : esc(label)}</button><button class="ai-gear" data-ai-gear title="Ajustes da IA" aria-label="Ajustes da IA">⚙</button><span class="hint" data-ai-status></span></div>
      ${configHtml(false)}
    </div>`;
  }

  /**
   * Liga um bloco feito com button(). run() faz o trabalho e devolve uma promessa;
   * enquanto roda, o botão fica "Escrevendo…"; erro aparece no status.
   */
  function wire(root, id, run) {
    const blk = root.querySelector(`[data-ai-block="${id}"]`);
    if (!blk) return;
    const status = blk.querySelector('[data-ai-status]');
    const box = blk.querySelector('[data-ai-cfg]');
    const go = blk.querySelector('[data-ai-go]');
    const label = go.textContent;
    blk.querySelector('[data-ai-gear]').addEventListener('click', () => { box.hidden = !box.hidden; });
    blk.querySelector('[data-ai-save]').addEventListener('click', () => {
      let url = blk.querySelector('[data-ai-url]').value.trim().replace(/\/+$/, ''); if (url && !/^[a-z]+:\/\//i.test(url)) url = 'https://' + url; blk.querySelector('[data-ai-url]').value = url; const key = blk.querySelector('[data-ai-key]').value;
      if (!/^https:\/\//.test(url) || !key) { status.textContent = 'Preencha o endereço (https://…) e a senha.'; return; }
      save(url, key); box.hidden = true; status.textContent = 'Salvo ✓';
    });
    go.addEventListener('click', async () => {
      if (!ready()) { box.hidden = false; status.textContent = 'Primeiro, configure o seu Worker:'; return; }
      go.disabled = true; go.textContent = '✨ Escrevendo…'; status.textContent = '';
      try { await run(); } catch (e) { status.textContent = e.message || String(e); }
      if (go.isConnected) { go.disabled = false; go.textContent = label; }
    });
  }

  return { ready, cfg, save, call, imageFromBlob, imageFromCanvas, md, configHtml, button, wire, esc };
})();
