// Network first, so updates arrive; cached copy when offline.
// Change the number to make phones save a fresh copy; older copies are then deleted.
const PREFIX = 'gametracktor-', CACHE = 'gametracktor-v17';
const FILES = ['./', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
  .then(() => clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || /^\/(api|cdn-cgi)\//.test(url.pathname)) return;
  const page = url.origin + url.pathname;   // one saved copy per file, whatever follows the "?"
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(page, copy))); }
    return r;
  }).catch(() => caches.open(CACHE).then(c => c.match(page)).then(r => r || Response.error())));
});
