// Guarda o app para abrir rápido e sem internet. Rede primeiro, para as atualizações chegarem logo.
const CACHE = 'tatame-1';
const FILES = ['./', 'index.html', 'base.css', 'style.css', 'fonts.css', 'manifest.webmanifest', 'icons/icon-192.png',
  ...['app', 'audio', 'base', 'engine', 'gemini', 'live', 'meeting', 'mic-worklet', 'sync'].map((f) => `js/${f}.js`),
  ...[400, 600, 800].map((w) => `fonts/schibsted-grotesk-latin-${w}-normal.woff2`)];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => /^tatame-\d/.test(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
    return r;
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error()));
});
