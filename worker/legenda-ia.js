/**
 * S30 Cosmic Companion — servidorzinho da "Legenda com IA".
 *
 * Roda no Cloudflare Workers (plano grátis). Recebe do app os dados da foto
 * (nome do objeto, data, exposição, local…) e uma miniatura, pede ao Claude
 * uma legenda de Instagram em português e devolve o texto.
 *
 * A chave da Anthropic fica SÓ aqui, guardada como segredo do Worker —
 * nunca no app nem no GitHub. Passo a passo em IA-LEGENDAS-SETUP.md.
 *
 * Segredos/variáveis do Worker (Settings → Variables and Secrets):
 *   ANTHROPIC_API_KEY  (segredo)  chave da API da Anthropic
 *   APP_KEY            (segredo)  uma senha que você inventa; o app manda junto
 *   ALLOWED_ORIGINS    (texto, opcional) sites que podem chamar, separados por vírgula
 *
 * Foi escrito pra ser colado no editor do painel do Cloudflare, sem instalar
 * nada — por isso usa fetch direto em vez do SDK da Anthropic.
 */

const DEFAULT_ORIGINS = [
  'https://guilhermemacorreia8-code.github.io',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
];

const MODEL = 'claude-opus-5-5';

const TONES = {
  curiosa: 'Tom curioso e acolhedor, pra quem não entende de astronomia: conte uma ou duas curiosidades reais sobre o objeto (tamanho, distância, idade, o que acontece ali) de um jeito que dê vontade de saber mais. 3 a 5 frases.',
  tecnica: 'Tom técnico, pra outros astrofotógrafos: o que é o objeto em uma frase, depois os dados da captura (equipamento, integração, filtro, ganho) e um comentário curto sobre o que aparece na imagem ou sobre o processamento. Pode usar uma linha por dado, com emoji no começo.',
  curta: 'Bem curta: no máximo 2 frases, com um toque de poesia ou humor leve.',
};

const SYSTEM = `Você escreve legendas de Instagram para um astrofotógrafo amador brasileiro que fotografa com um Seestar S30 (telescópio inteligente de 30 mm de abertura, 150 mm de focal, f/5).

Regras:
- Escreva em português do Brasil, em primeira pessoa ("fotografei", "meu Seestar").
- Use só fatos de astronomia que você sabe com segurança. Quando não tiver certeza de um número, não cite o número.
- Os dados da captura vêm do app: não invente exposição, data, local, filtro ou equipamento que não estejam lá.
- Se receber a foto, pode comentar o que dá pra ver nela (cores, formato, estrelas, manchas), sem exagerar o que a imagem mostra.
- Não escreva hashtags: o app acrescenta as dele.
- Pode usar alguns emojis, sem exagero.
- Responda só com o texto da legenda, sem aspas, sem título e sem comentários antes ou depois.`;

function cors(origin, allowed) {
  const ok = allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-app-key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'content-type': 'application/json; charset=utf-8' } });
}

/** Comparação de senha sem vazar tempo. */
function sameKey(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function clip(s, n) { return String(s == null ? '' : s).slice(0, n); }

/** Monta a mensagem do usuário a partir dos dados que o app mandou. */
function userContent(body) {
  const f = body.facts || {};
  const lines = [
    `Objeto: ${clip(f.name, 120)}${f.cat ? ` (${clip(f.cat, 40)})` : ''}`,
    f.type ? `Tipo: ${clip(f.type, 60)}` : '',
    f.constellation ? `Constelação: ${clip(f.constellation, 60)}` : '',
    f.date ? `Data da foto: ${clip(f.date, 60)}` : '',
    f.exp ? `Integração: ${clip(f.exp, 80)}` : '',
    f.filter ? `Filtro: ${clip(f.filter, 60)}` : '',
    f.gain != null && f.gain !== '' ? `Ganho: ${clip(f.gain, 20)}` : '',
    f.place ? `Local: ${clip(f.place, 120)}` : '',
    f.extra ? `Observação: ${clip(f.extra, 200)}` : '',
    Array.isArray(f.objects) && f.objects.length ? `Outros objetos que aparecem na foto: ${f.objects.slice(0, 10).map((o) => clip(o, 60)).join(', ')}` : '',
    f.wiki ? `Resumo da Wikipédia (pode usar como referência):\n${clip(f.wiki, 1500)}` : '',
  ].filter(Boolean);
  const tone = TONES[body.tone] || TONES.curiosa;
  const content = [];
  const img = typeof body.image === 'string' ? body.image.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/) : null;
  if (img && img[2].length < 1_500_000) {
    content.push({ type: 'image', source: { type: 'base64', media_type: img[1], data: img[2] } });
  }
  content.push({ type: 'text', text: `Dados da foto:\n${lines.join('\n')}\n\n${tone}\n\nEscreva a legenda.` });
  return content;
}

export default {
  async fetch(request, env) {
    const allowed = (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_ORIGINS);
    const origin = request.headers.get('Origin') || '';
    const h = cors(origin, allowed);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (request.method === 'GET') return json({ ok: true, service: 'S30 legenda-ia' }, 200, h);
    if (request.method !== 'POST') return json({ error: 'Método não aceito.' }, 405, h);
    if (!allowed.includes(origin)) return json({ error: 'Origem não autorizada.' }, 403, h);
    if (!env.ANTHROPIC_API_KEY) return json({ error: 'Falta o segredo ANTHROPIC_API_KEY no Worker.' }, 500, h);
    if (!env.APP_KEY || !sameKey(request.headers.get('x-app-key') || '', env.APP_KEY)) return json({ error: 'Senha do app errada.' }, 401, h);

    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'Pedido inválido.' }, 400, h); }
    if (!body || !body.facts || !body.facts.name) return json({ error: 'Faltam os dados da foto.' }, 400, h);

    let r;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': env.ANTHROPIC_API_KEY,
          'anthropic-version': '2026-10-21',
          // se o Opus recusar por engano, a própria API tenta outro modelo
          'anthropic-beta': 'server-side-fallback-2026-07-01',
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: 4000,
          output_config: { effort: 'low' },
          fallbacks: 'default',
          system: SYSTEM,
          messages: [{ role: 'user', content: userContent(body) }],
        }),
      });
    } catch (e) {
      return json({ error: 'Não consegui falar com a Anthropic.' }, 502, h);
    }

    const data = await r.json().catch(() => null);
    if (!r.ok || !data) {
      const msg = data && data.error && data.error.message ? data.error.message : `HTTP ${r.status}`;
      const status = r.status === 429 ? 429 : 502;
      return json({ error: `A Anthropic recusou o pedido: ${msg}` }, status, h);
    }
    if (data.stop_reason === 'refusal') return json({ error: 'A IA não quis escrever essa legenda. Tente de novo ou use a legenda automática.' }, 422, h);

    const caption = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    if (!caption) return json({ error: 'A IA voltou sem texto.' }, 502, h);
    return json({ caption, model: data.model, usage: data.usage }, 200, h);
  },
};
