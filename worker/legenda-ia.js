/**
 * S30 Cosmic Companion — servidorzinho das funções de IA.
 *
 * Roda no Cloudflare Workers (plano grátis). O app manda os dados que ele já
 * calculou (e às vezes uma miniatura da foto); o Worker pede o texto ao Claude
 * e devolve. Funções ("task"):
 *   legenda      legenda de Instagram (menu Insta)
 *   critica      o que ficou bom e o que melhorar numa foto
 *   ficha        ficha do alvo escrita pro S30
 *   briefing     resumo de como aproveitar a noite (Plano da noite)
 *   diario       entrada de diário de uma noite de fotos
 *   retrospectiva  o seu ano no céu (Dashboard anual)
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

const S30 = 'Seestar S30: telescópio inteligente da ZWO, 30 mm de abertura, 150 mm de focal (f/5), sensor Sony IMX662 (1920×1080), cerca de 4″ por pixel, campo de ~2,1° × 1,2°, montagem alt-azimutal (por isso há rotação de campo e o empilhamento corta as bordas em sessões longas), filtro duo-band embutido (Hα + OIII) e filtro UV/IR; empilha sozinho subexposições de 10 a 30 s.';

const BASE_RULES = `Regras gerais:
- Escreva em português do Brasil, direto e amigável, falando com o fotógrafo ("você").
- Use só fatos de astronomia que você sabe com segurança. Se não tiver certeza de um número (distância, tamanho, idade), não cite o número.
- Os dados da captura, do céu e da previsão vêm do app e estão corretos: use-os, não recalcule e não invente outros.
- Não escreva nada antes ou depois do texto pedido (nada de "Claro!" nem "Espero que ajude").`;

const MD_RULES = 'Formate com títulos curtos começando com "## ", listas com "- " e **negrito** só para destacar. Nada de tabelas.';

const TONES = {
  curiosa: 'Tom curioso e acolhedor, pra quem não entende de astronomia: conte uma ou duas curiosidades reais sobre o objeto (tamanho, distância, idade, o que acontece ali) de um jeito que dê vontade de saber mais. 3 a 5 frases.',
  tecnica: 'Tom técnico, pra outros astrofotógrafos: o que é o objeto em uma frase, depois os dados da captura (equipamento, integração, filtro, ganho) e um comentário curto sobre o que aparece na imagem ou sobre o processamento. Pode usar uma linha por dado, com emoji no começo.',
  curta: 'Bem curta: no máximo 2 frases, com um toque de poesia ou humor leve.',
};

const TASKS = {
  legenda: {
    effort: 'low',
    image: true,
    system: `Você escreve legendas de Instagram para um astrofotógrafo amador brasileiro. Equipamento: ${S30}

${BASE_RULES}
- Escreva em primeira pessoa ("fotografei", "meu Seestar"), como se fosse o próprio fotógrafo.
- Se receber a foto, pode comentar o que dá pra ver nela (cores, formato, estrelas, manchas), sem exagerar o que a imagem mostra.
- Não escreva hashtags: o app acrescenta as dele.
- Pode usar alguns emojis, sem exagero.
- Responda só com o texto da legenda, sem aspas e sem título.`,
    prompt: (d) => `${TONES[d.tone] || TONES.curiosa}\n\nEscreva a legenda.`,
  },
  critica: {
    effort: 'medium',
    image: true,
    system: `Você é um instrutor experiente de astrofotografia que ajuda donos do ${S30}

Você recebe a foto (uma miniatura em JPEG, então não julgue ruído fino nem artefatos de compressão), às vezes a foto anterior do mesmo alvo para comparar, e os dados que o app mediu.

${BASE_RULES}
- Seja concreto e prático: cada sugestão deve ser algo que dá pra fazer no S30 ou no processamento (no app da Seestar, no Siril, no Lightroom/Snapseed…).
- Não sugira trocar de equipamento, autoguiagem, montagem equatorial nem outros filtros que o S30 não tem.
- Diga o que você vê na imagem (estrelas redondas ou alongadas, fundo com gradiente ou cor estranha, nebulosa estourada ou apagada, bordas cortadas pela rotação de campo, enquadramento) e ligue com os dados (integração, Lua, céu do local, filtro).
- Se houver foto anterior, diga o que mudou entre as duas.
- Use as metas de integração que o app calculou para dizer quanto tempo falta.
- No máximo umas 250 palavras.
${MD_RULES} Use exatamente estas seções: "## O que ficou bom", "## O que dá pra melhorar" e "## Na próxima sessão" (com 1 a 3 ações bem objetivas).`,
    prompt: () => 'Analise a foto e escreva a crítica.',
  },
  ficha: {
    effort: 'medium',
    image: false,
    system: `Você escreve fichas de alvos para quem fotografa com o ${S30}

${BASE_RULES}
- Compare o tamanho do objeto com o campo do S30 (~127′ × 72′) para dizer se cabe, se fica pequeno ou se precisa de mosaico.
- Considere o hemisfério e a latitude aproximada do fotógrafo ao falar de época do ano e altura no céu.
- Diga se o filtro duo-band ajuda (nebulosas de emissão e remanescentes sim; galáxias, aglomerados e nebulosas de reflexão não).
- Use a meta de integração que o app calculou, não invente outra.
- No máximo umas 300 palavras.
${MD_RULES} Use exatamente estas seções: "## O que é", "## O que procurar na sua foto", "## No S30" e "## Quando fotografar".`,
    prompt: () => 'Escreva a ficha deste alvo.',
  },
  briefing: {
    effort: 'low',
    image: false,
    system: `Você ajuda um astrofotógrafo a aproveitar a noite com o ${S30}

O app já calculou a noite (horários, Lua, previsão hora a hora, seeing, transparência) e a lista de alvos que passam no céu dele, com janelas de horário e progresso de integração. Você só interpreta esses números: não recalcule posições nem horários.

${BASE_RULES}
- Comece com uma frase dizendo se a noite vale a pena e por quê.
- Depois sugira uma ordem de alvos com horários, levando em conta Lua, nuvens, transparência, o que falta integrar de cada alvo e o filtro (duo-band salva nebulosas de emissão com Lua e poluição luminosa; galáxias e aglomerados sofrem mais).
- Se houver alvos marcados no roteiro, comente o roteiro em vez de inventar outro, e sugira trocas só se fizer muito sentido.
- Avise de chuva, orvalho e vento se aparecerem nos dados.
- No máximo umas 180 palavras.
${MD_RULES}`,
    prompt: () => 'Escreva o resumo da noite.',
  },
  diario: {
    effort: 'low',
    image: false,
    system: `Você escreve o diário de observação de um astrofotógrafo amador que usa o ${S30}

${BASE_RULES}
- Escreva em primeira pessoa, como se fosse o próprio fotógrafo anotando a noite: o que fotografou, quanto tempo, como estava o céu (se houver dados), e uma observação curta sobre cada alvo.
- Se for a primeira vez de um alvo, ou se ele bateu a meta de integração, destaque isso.
- Termine com uma linha "Próxima vez:" com uma ideia prática.
- No máximo umas 160 palavras. Sem títulos; parágrafos curtos.`,
    prompt: () => 'Escreva a entrada do diário desta noite.',
  },
  retrospectiva: {
    effort: 'medium',
    image: false,
    system: `Você escreve a retrospectiva anual de um astrofotógrafo amador brasileiro que usa o ${S30}

${BASE_RULES}
- Tom de celebração, mas honesto: destaque recordes (mais integração, objeto mais fotografado, primeira vez de cada tipo), evolução e constância.
- Use só os números que vieram do app.
- Termine com 3 metas concretas para o ano seguinte, escolhidas a partir do que falta (alvos perto da meta de integração, tipos que ele quase não fotografou, objetos famosos do céu do sul que ainda não tem).
- No máximo umas 300 palavras.
${MD_RULES} Use as seções "## Seu ano no céu", "## Destaques" e "## Metas para o próximo ano".`,
    prompt: () => 'Escreva a retrospectiva do ano.',
  },
};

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

/** Imagem em data URL → bloco de imagem da API (ou null se não for uma imagem válida/pequena). */
function imageBlock(dataUrl) {
  const m = typeof dataUrl === 'string' ? dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/) : null;
  if (!m || m[2].length > 2_500_000) return null;
  return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } };
}

/**
 * Monta a mensagem: imagens (se a função aceita) + os dados do app em JSON + o pedido.
 * Os dados vão como JSON porque o app já os organiza; o modelo lê bem.
 */
function userContent(task, body) {
  const content = [];
  if (task.image) {
    const a = imageBlock(body.image);
    const b = imageBlock(body.previousImage);
    if (a) content.push({ type: 'text', text: 'Foto atual:' }, a);
    if (b) content.push({ type: 'text', text: 'Foto anterior do mesmo alvo:' }, b);
  }
  const data = JSON.stringify(body.data || {}, null, 1);
  content.push({ type: 'text', text: `Dados do app:\n${data.slice(0, 20000)}\n\n${task.prompt(body)}` });
  return content;
}

export default {
  async fetch(request, env) {
    const allowed = (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_ORIGINS);
    const origin = request.headers.get('Origin') || '';
    const h = cors(origin, allowed);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (request.method === 'GET') return json({ ok: true, service: 'S30 IA', tasks: Object.keys(TASKS) }, 200, h);
    if (request.method !== 'POST') return json({ error: 'Método não aceito.' }, 405, h);
    if (!allowed.includes(origin)) return json({ error: 'Origem não autorizada.' }, 403, h);
    if (!env.ANTHROPIC_API_KEY) return json({ error: 'Falta o segredo ANTHROPIC_API_KEY no Worker.' }, 500, h);
    if (!env.APP_KEY || !sameKey(request.headers.get('x-app-key') || '', env.APP_KEY)) return json({ error: 'Senha do app errada.' }, 401, h);

    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'Pedido inválido.' }, 400, h); }
    // compatível com o app antigo, que mandava só { tone, facts, image }
    if (body && !body.task && body.facts) body = { task: 'legenda', tone: body.tone, image: body.image, data: body.facts };
    const task = body && TASKS[body.task];
    if (!task) return json({ error: 'Função desconhecida: ' + (body && body.task) + '. Atualize o código do Worker.' }, 400, h);
    if (!body.data || typeof body.data !== 'object') return json({ error: 'Faltam os dados.' }, 400, h);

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
          max_tokens: 6000,
          output_config: { effort: task.effort },
          fallbacks: 'default',
          system: task.system,
          messages: [{ role: 'user', content: userContent(task, body) }],
        }),
      });
    } catch (e) {
      return json({ error: 'Não consegui falar com a Anthropic.' }, 502, h);
    }

    const data = await r.json().catch(() => null);
    if (!r.ok || !data) {
      const msg = data && data.error && data.error.message ? data.error.message : `HTTP ${r.status}`;
      return json({ error: `A Anthropic recusou o pedido: ${msg}` }, r.status === 429 ? 429 : 502, h);
    }
    if (data.stop_reason === 'refusal') return json({ error: 'A IA não quis responder esse pedido. Tente de novo.' }, 422, h);

    const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    if (!text) return json({ error: 'A IA voltou sem texto.' }, 502, h);
    const cut = data.stop_reason === 'max_tokens';
    return json({ text, caption: text, cut, model: data.model, usage: data.usage }, 200, h);
  },
};
