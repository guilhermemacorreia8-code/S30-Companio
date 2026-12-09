/**
 * Configuração do app.
 *
 * googleClientId: ID do cliente OAuth (tipo "Aplicativo da Web") criado no Google Cloud,
 * com o endereço do app em "Origens JavaScript autorizadas". Passo a passo em
 * GOOGLE-DRIVE-SETUP.md. Vazio = sincronização desligada (o app funciona 100% local).
 *
 * O Client ID não é segredo (vai pro navegador de qualquer jeito); quem protege é o
 * login do Google + a lista de origens autorizadas.
 */
window.S30_CONFIG = {
  // projeto "My First Project" (nomadic-botany-466214-g5), cliente "S30 companion"
  googleClientId: '742953329764-if25t2dlqqjfqek946o8esa5qfprmmns.apps.googleusercontent.com',
};
