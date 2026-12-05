// Service worker: guarda os arquivos do app para abrir sem internet.
// Ao mudar qualquer arquivo, aumente a versão para o iPhone baixar a nova.
const CACHE = 'financas-v1.0.10';
const FILES = ['./', './index.html', './css/styles.css', './js/app.js', './js/core.js', './js/db.js', './js/sync.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  // cache: 'reload' ignora o cache HTTP do navegador (o GitHub Pages guarda arquivos por até 10 min)
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return; // Supabase passa direto
  // Rede primeiro, sempre conferindo com o servidor (no-cache); sem internet, usa o cache.
  const fresh = e.request.mode === 'navigate'
    ? fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }).then((r) => (r.redirected ? fetch(e.request) : r))
    : fetch(e.request, { cache: 'no-cache' });
  e.respondWith(fresh.then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))));
});
