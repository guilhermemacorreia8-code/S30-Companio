# Configurar as funções de IA do app

Leva uns 15 minutos e é feito uma vez só. No fim você terá um **endereço do Worker** e uma **senha do app**, que vão no ajuste ⚙ de qualquer botão ✨ do app.

O que usa a IA (Claude, da Anthropic):

- **✨ Legenda com IA** no menu Insta
- **🧐 Crítica da foto**: na foto ampliada; diz o que ficou bom e o que melhorar
- **✨ Ficha do alvo**: na página de cada objeto
- **✨ Resumo da noite**: no Plano da noite
- **📓 Diário das noites** e **✨ Retrospectiva do ano**: no Dashboard anual

Por que precisa de um servidor: os textos são escritos pelo Claude (IA da Anthropic), e isso exige uma **chave de API** que é paga por uso. Essa chave não pode ficar dentro do app, porque o código do app é público no GitHub e qualquer um poderia copiá-la e gastar seu dinheiro. Então ela fica guardada num servidorzinho seu no **Cloudflare Workers** (grátis), e o app pede os textos pra ele.

O que vai pro servidor quando você toca num botão ✨: só os dados daquela função (nome do objeto, datas, exposição, nome do local que você escreveu, previsão do tempo, latitude arredondada) e, na legenda e na crítica, uma miniatura da foto. Nada sai sem você tocar no botão.

**Custo:** cada texto gasta mais ou menos 1 a 3 centavos de dólar na Anthropic (a ficha do alvo fica guardada, então é paga uma vez só). Com US$ 5 de crédito dá pra centenas de pedidos. O Cloudflare não cobra nada nesse volume.

## 1. Criar a chave da Anthropic

1. Acesse <https://platform.claude.com/> e entre (é o Claude Console, separado da assinatura do claude.ai). Se aparecer "Conectar-se à Claude API — onde seu código é executado?", escolha **Em outro lugar** (usar uma chave de API).
2. Em **Gastos e uso**, coloque crédito (o mínimo já basta) e defina um **limite de gasto mensal** baixo (por exemplo US$ 5) — assim nunca passa disso.
3. Em **Chaves** → criar chave → nome `S30 Companion` (se você já tem uma chave de outro projeto, crie esta separada: dá pra apagar uma sem afetar a outra e ver o gasto de cada) → copie a chave (começa com `sk-ant-`).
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

Teste: abra o endereço do Worker no navegador. Deve aparecer `{"ok":true,"service":"S30 IA",...}`.

## 4. Colocar no app

1. No app, toque em qualquer botão ✨ (por exemplo **✨ Escrever ficha** na página de um objeto).
2. Na primeira vez abre o ajuste: cole o **endereço do Worker** e a **senha do app** (o `APP_KEY`) → **Salvar**.
3. Pronto. A senha fica guardada só neste aparelho; no celular, faça o passo 4 de novo.

## Se der erro

| Mensagem | O que fazer |
|---|---|
| Senha do app errada | A senha no app não é igual ao segredo `APP_KEY` do Worker. |
| Origem não autorizada | Você está usando o app num endereço diferente. Adicione no Worker uma variável de texto `ALLOWED_ORIGINS` com os endereços separados por vírgula, ex.: `https://guilhermemacorreia8-code.github.io,http://localhost:8000`. |
| Falta o segredo ANTHROPIC_API_KEY | Refaça o passo 3. |
| Função desconhecida… Atualize o código do Worker | O app ganhou uma função nova: cole de novo o arquivo `worker/legenda-ia.js` no editor do Worker e clique em **Deploy** (a chave e a senha continuam lá). |
| A Anthropic recusou o pedido: … credit … | Acabou o crédito ou bateu o limite de gasto: veja **Gastos e uso** no Claude Console. |
| Não consegui falar com o Worker | Confira o endereço (precisa começar com `https://`) e a internet. |

Pra desligar tudo: apague a chave em **Chaves** no Claude Console, ou apague o Worker no Cloudflare.
