# Configurar a "Legenda com IA" do menu Insta

Leva uns 15 minutos e é feito uma vez só. No fim você terá um **endereço do Worker** e uma **senha do app**, que vão nos ajustes do menu Insta.

Por que precisa de um servidor: a legenda é escrita pelo Claude (IA da Anthropic), e isso exige uma **chave de API** que é paga por uso. Essa chave não pode ficar dentro do app, porque o código do app é público no GitHub e qualquer um poderia copiá-la e gastar seu dinheiro. Então ela fica guardada num servidorzinho seu no **Cloudflare Workers** (grátis), e o app pede a legenda pra ele.

O que vai pro servidor quando você toca em "Escrever com IA": o nome do objeto, a data, a exposição, o local que você escreveu na foto e uma miniatura da foto (768 px). Nada mais do app sai do seu aparelho.

**Custo:** cada legenda gasta mais ou menos 1 a 3 centavos de dólar na Anthropic. Com US$ 5 de crédito dá pra centenas de legendas. O Cloudflare não cobra nada nesse volume.

## 1. Criar a chave da Anthropic

1. Acesse <https://console.anthropic.com/> e crie uma conta (é separada da conta do claude.ai).
2. Em **Billing**, coloque crédito (o mínimo já basta). Aproveite e defina um **limite de gasto mensal** baixo (por exemplo US$ 5) em **Limits** — assim nunca passa disso.
3. Em **API Keys** → **Create Key** → nome `S30 legendas` → copie a chave (começa com `sk-ant-`).
   - Ela só aparece uma vez. Não mande pra ninguém e não cole no app nem no GitHub: ela vai só no Cloudflare, no passo 3.

## 2. Criar o Worker no Cloudflare

1. Acesse <https://dash.cloudflare.com/sign-up> e crie uma conta grátis.
2. No menu da esquerda: **Compute (Workers)** → **Workers & Pages** → **Create** → **Create Worker** (modelo "Hello World").
3. Nome: `s30-legenda` → **Deploy**.
4. Clique em **Edit code**. Apague tudo o que está no editor e cole o conteúdo inteiro do arquivo [`worker/legenda-ia.js`](worker/legenda-ia.js) deste projeto.
5. **Deploy** (canto superior direito).
6. Anote o endereço que aparece, algo como `https://s30-legenda.SEU-NOME.workers.dev`.

## 3. Guardar a chave e a senha no Worker

1. Volte à página do Worker → **Settings** → **Variables and Secrets** → **Add**.
2. Primeiro segredo:
   - Type: **Secret**
   - Name: `ANTHROPIC_API_KEY`
   - Value: a chave `sk-ant-…` do passo 1
3. Segundo segredo:
   - Type: **Secret**
   - Name: `APP_KEY`
   - Value: uma senha que você inventa (ex.: três palavras aleatórias juntas). Ela impede que outras pessoas usem o seu Worker.
4. **Deploy** pra salvar.

Teste: abra o endereço do Worker no navegador. Deve aparecer `{"ok":true,"service":"S30 legenda-ia"}`.

## 4. Colocar no app

1. No app, abra **📱 Insta**, escolha uma foto e, no quadro **Legenda**, toque em **✨ Escrever com IA**.
2. Na primeira vez abre o ajuste: cole o **endereço do Worker** e a **senha do app** (o `APP_KEY`) → **Salvar**.
3. Pronto. A senha fica guardada só neste aparelho; no celular, faça o passo 4 de novo.

## Se der erro

| Mensagem | O que fazer |
|---|---|
| Senha do app errada | A senha no app não é igual ao segredo `APP_KEY` do Worker. |
| Origem não autorizada | Você está usando o app num endereço diferente. Adicione no Worker uma variável de texto `ALLOWED_ORIGINS` com os endereços separados por vírgula, ex.: `https://guilhermemacorreia8-code.github.io,http://localhost:8000`. |
| Falta o segredo ANTHROPIC_API_KEY | Refaça o passo 3. |
| A Anthropic recusou o pedido: … credit … | Acabou o crédito ou bateu o limite de gasto: veja **Billing** no console da Anthropic. |
| Não consegui falar com o Worker | Confira o endereço (precisa começar com `https://`) e a internet. |

Pra desligar tudo: apague a chave em **API Keys** na Anthropic, ou apague o Worker no Cloudflare.
