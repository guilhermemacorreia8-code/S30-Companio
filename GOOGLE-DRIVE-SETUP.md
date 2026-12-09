# Configurar a sincronização com o Google Drive

Leva uns 10 minutos e é feito uma vez só. No fim você terá um **Client ID**, que vai no `js/config.js`.

O app usa a permissão `drive.file`: ele **só enxerga os arquivos que ele mesmo criou** (a pasta "S30 Cosmic Companion"), nunca o resto do seu Drive.

## 1. Criar o projeto no Google Cloud

1. Acesse <https://console.cloud.google.com/> com a sua conta Google.
2. No seletor de projetos (topo da tela) → **Novo projeto** → nome `S30 Companion` → **Criar**.
3. Confira que o projeto novo está selecionado no topo.

## 2. Ativar a API do Google Drive

1. Menu ☰ → **APIs e serviços** → **Biblioteca**.
2. Procure **Google Drive API** → **Ativar**.

## 3. Tela de consentimento (o que aparece quando você conecta)

1. Menu ☰ → **APIs e serviços** → **Tela de permissão OAuth** (em algumas versões aparece como **Google Auth Platform**).
2. Tipo de usuário: **Externo** → preencha nome do app (`S30 Cosmic Companion`) e seu e-mail de suporte/contato → salvar.
3. Em **Público-alvo** (ou "Usuários de teste"): **adicione o seu próprio e-mail** como usuário de teste. Deixe o app em modo **Teste** — pra uso pessoal é o suficiente.
4. Em **Acesso a dados / Escopos** (opcional): adicione `.../auth/drive.file`.

## 4. Criar o Client ID

1. **APIs e serviços** → **Credenciais** → **Criar credenciais** → **ID do cliente OAuth**.
2. Tipo de aplicativo: **Aplicativo da Web**.
3. Em **Origens JavaScript autorizadas**, adicione (só o endereço base, sem caminho no final):
   - `https://SEU-USUARIO.github.io` — o endereço do GitHub Pages
   - `http://localhost:8000` — pra testar no computador
4. **URIs de redirecionamento**: deixe vazio (não é usado).
5. **Criar** → copie o **ID do cliente** (termina com `.apps.googleusercontent.com`).

## 5. Colocar no app

Em `js/config.js`:

```js
window.S30_CONFIG = {
  googleClientId: 'COLE-AQUI.apps.googleusercontent.com',
};
```

Faça o deploy, abra o app e clique em **Conectar Google Drive** na barra lateral.

Como o app está em modo Teste, o Google mostra **"O Google não verificou este app"**: clique em **Avançado → Acessar S30 Cosmic Companion** (é o seu próprio app). Marque a caixa de acesso ao Google Drive.

## Como funciona no dia a dia

- **Sincronizar**: com o acesso válido (~1h depois de conectar) o app sincroniza sozinho ao abrir. Passado esse tempo, toque em **Sincronizar** — o Google renova o acesso num popup rápido. Se o navegador bloquear popups, libere para o site do app.
- **No Drive** fica a pasta `S30 Cosmic Companion` com um `.json` por alvo/sessão e um `.jpg` por foto (versão comprimida, lado maior 2048px). **O arquivo original fica só no dispositivo onde você importou** — no outro dispositivo, o botão Baixar entrega a versão comprimida.
- **Apagar no app** apaga nos outros dispositivos no próximo sync; a imagem vai pra lixeira do Drive (recuperável por 30 dias).
- **Mexer na pasta pelo Drive** (apagar/mover arquivos) **não apaga nada no app**: ele simplesmente reenvia o que estiver faltando. Pra apagar, apague pelo app.
- **Locais de observação** sincronizam entre dispositivos; o **local ativo** é de cada dispositivo.

## Problemas comuns

| Sintoma | Causa provável |
|---|---|
| `Erro 400: redirect_uri_mismatch` ou `origin_mismatch` | O endereço do app não está em "Origens JavaScript autorizadas" (passo 4.3). Pode levar alguns minutos pra valer depois de salvar. |
| `Erro 403: access_denied` | Seu e-mail não está como usuário de teste (passo 3.3). |
| "Sem permissão de acesso ao Drive" | Na tela do Google, a caixa do Google Drive ficou desmarcada. Conecte de novo e marque. |
| Popup não abre no iPhone com o app instalado na tela inicial | Limitação do iOS com popups em apps instalados; abra pelo Safari pra conectar/sincronizar. |
