# S30 Cosmic Companion

Catálogo pessoal de astrofotografia para o SeeStar S30. PWA — funciona offline depois da primeira visita (inclusive em campo, sem sinal).

## Deploy no GitHub Pages (acesso de qualquer lugar, sem servidor)

1. Crie um repositório no GitHub (pode ser privado)
2. Suba todos os arquivos deste projeto pra branch `main`
3. Vá em **Settings → Pages → Branch: main → / (root) → Save**
4. Aguarde ~1 minuto e acesse `https://seu-usuario.github.io/nome-do-repo`

## Rodar localmente

O IndexedDB não funciona abrindo o `index.html` direto (`file://`). Sirva a pasta:

```
npx http-server -p 8000 -c-1
```

e acesse `http://localhost:8000`.

## Onde ficam suas fotos?

- **Sempre** no IndexedDB do navegador de cada dispositivo (o arquivo original fica aqui).
- **Opcionalmente** no seu Google Drive, se você conectar — aí catálogo, sessões, locais e uma versão comprimida de cada foto sincronizam entre celular e computador.
- Sem conectar, nada sai do dispositivo: use **Backup (.json)** na sidebar regularmente.

## Plano da noite

Botão **🔭 Plano da noite** na barra lateral. Escolha a noite (hoje até +6 dias) e o local (salvo ou GPS):

- **A noite:** pôr do sol, janela de noite astronômica (Sol a −18°), Lua (fase, nascer/ocaso, horas de escuro sem Lua) e previsão de nuvens hora a hora (Open-Meteo, até ~16 dias), com alerta de chuva, orvalho e vento.
- **Alvos:** catálogo + sugestões do céu austral, ordenados por quanto tempo ficam acima da altitude mínima no escuro, descontando a Lua (galáxias sofrem mais; nebulosas de emissão menos, por causa do filtro duo-band). Mostra a curva de altitude e o quanto você já integrou de cada um.
- **Pontos de observação:** cada local pode ter pontos (Janela do quarto, Sacada…) com o pedaço de céu visível — direção da borda esquerda à direita e altura da base ao topo. Escolhendo o ponto, o plano mostra só o que passa por ali. Mede-se copiando Alt/Az do app da Seestar (apontando o S30 pras bordas) ou com o celular (bússola + inclinação; correção da bússola padrão −21° no Sudeste, calibrável pela Lua).
- **Roteiro:** marque ☆ nos alvos e o app monta a ordem (começa pelo que se põe primeiro) dividindo o escuro entre eles.

Cálculos com [astronomy-engine](https://github.com/cosinekitty/astronomy) (MIT), guardada pro uso offline. Horários no fuso do aparelho.

## Sincronização (Google Drive)

- Passo a passo pra configurar: [GOOGLE-DRIVE-SETUP.md](GOOGLE-DRIVE-SETUP.md). O Client ID vai em `js/config.js` (vazio = sync desligado).
- O app usa a permissão `drive.file`: só enxerga a própria pasta "S30 Cosmic Companion".
- Sync incremental (só envia o que mudou); exclusões feitas offline são aplicadas no próximo sync; apagar arquivos direto no Drive não apaga nada no app.

## Levar o catálogo de um dispositivo pra outro (sem nuvem)

1. No dispositivo original: sidebar → **Backup** → salva o `.json`
2. No novo dispositivo: sidebar → **Restaurar backup** → seleciona o `.json`

Restaurar o mesmo backup duas vezes não duplica fotos.

## Atualizar o app depois de mudanças

Basta fazer push. O service worker busca a versão nova da rede sempre que há conexão (e usa o cache só offline). Mude `CACHE_NAME` em `sw.js` apenas se alterar a lista de arquivos ou a estratégia de cache — e se criar um arquivo `.js` novo, adicione ele em `APP_SHELL` no `sw.js`.

## Calendário de eventos

`js/astro-events.js`: chuvas de meteoros e estações são geradas para qualquer ano (com a fase da Lua calculada). Eclipses, oposições e cometas ficam em `ONE_OFF` e precisam ser cadastrados por ano.
