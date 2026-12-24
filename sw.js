// sw.js — Service Worker do S30 Cosmic Companion
//
// Estratégia:
// - Arquivos do próprio app (HTML/JS/CSS/ícones): REDE PRIMEIRO, com limite de 4s.
//   Online você sempre recebe a versão nova (não precisa mais lembrar de mudar
//   CACHE_NAME a cada deploy); offline / sinal fraco cai no cache.
// - Bibliotecas de CDN e fontes (URLs com versão fixa): CACHE PRIMEIRO.
// - APIs (Google Drive/login, Wikipédia) e qualquer coisa que não seja GET: passam direto.
//
// Mude CACHE_NAME só se mudar esta lista/estratégia.

const CACHE_NAME = 's30-companion-v47';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './css/style.css',
  './js/config.js',
  './js/db.js',
  './js/dso-catalog.js',
  './js/object-match.js',
  './js/catalog.js',
  './js/exif.js',
  './js/tiff-decode.js',
  './js/upload.js',
  './js/atlas.js',
  './js/wiki.js',
  './js/moon.js',
  './js/sky-season.js',
  './js/reference-catalog.js',
  './js/constellation-data.js',
  './js/astro-events.js',
  './js/planner.js',
  './js/planner-view.js',
  './js/viewpoints.js',
  './js/target-sheet.js',
  './js/original-file.js',
  './js/lunar.js',
  './js/moon-albedo.js',
  './js/moon-solver.js',
  './js/moon-mineral.js',
  './js/moon-view.js',
  './js/fits-decode.js',
  './js/photometry.js',
  './js/sky-events.js',
  './js/iss-transit.js',
  './js/iss-view.js',
  './js/photometry-view.js',
  './js/deep-view.js',
  './js/deep-sky-nav.js',
  './js/flythrough.js',
  './js/moon-studio.js',
  './js/insta-view.js',
  './js/annotate-view.js',
  './js/lucky.js',
  './js/claude-ai.js',
  './js/ai-view.js',
  './js/solar.js',
  './js/sun-view.js',
  './js/sky-data.js',
  './js/sky-solver.js',
  './js/sky-overlay.js',
  './js/milkyway.js',
  './js/analysis.js',
  './js/analysis.worker.js',
  './js/ui.js',
  './js/locations.js',
  './js/calendar.js',
  './js/integration.js',
  './js/sync.js',
  './js/app.js',
];

// Mesmas URLs (com versão fixa) usadas no index.html
const CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/full.umd.js',
  'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
  'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
  'https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.min.js',
  'https://cdn.jsdelivr.net/npm/astronomy-engine@2.1.19/astronomy.browser.min.js',
  'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.min.js',
  'https://cdn.jsdelivr.net/npm/satellite.js@5.0.0/dist/satellite.min.js',
  'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap',
];

const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);
    // CDN: um item falhando não pode impedir a instalação
    await Promise.all(CDN_ASSETS.map((url) =>
      cache.add(new Request(url, { mode: 'cors' })).catch((err) => console.warn('[SW] não cacheou', url, err))
    ));
  })());
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function isCdnOrFont(url) {
  return url.hostname === 'cdn.jsdelivr.net' ||
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com';
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await Promise.race([
      // no-cache: sempre confere com o servidor (304 se não mudou), pra nunca
      // misturar index.html novo com um .js antigo do cache HTTP do GitHub Pages
      fetch(request, { cache: 'no-cache' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NETWORK_TIMEOUT_MS)),
    ]);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && (response.ok || response.type === 'opaque')) cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (e) => {
  const request = e.request;
  if (request.method !== 'GET') return;

  let url;
  try { url = new URL(request.url); } catch (err) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (url.origin === self.location.origin) {
    e.respondWith(networkFirst(request));
  } else if (isCdnOrFont(url)) {
    e.respondWith(cacheFirst(request));
  }
  // demais origens (Google Drive, login do Google, Wikipédia...) seguem direto pra rede
});
