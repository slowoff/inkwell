// Now: starts from the phone, also offline. Raise V with every change: the new files are then stored together and used at the next start.
const V = 'now-1.0', FILES = ['./', 'index.html', 'now.css', 'app.js', 'core.js', 'sync.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'}))))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('now-') && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;   // buses, weather and the store go straight to the network
  // a missing file is stored again: another app on this address can have emptied the store
  e.respondWith(caches.open(V).then(async c => await c.match(e.request, {ignoreSearch: true}) || fetch(e.request).then(r => { if (r.ok) e.waitUntil(c.put(e.request, r.clone())); return r; })));
});
