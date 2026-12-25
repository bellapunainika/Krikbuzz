const SHELL = ['/', '/style.css', '/app.js', '/manifest.json'];
self.addEventListener('install', e => e.waitUntil(caches.open('v1').then(c => c.addAll(SHELL))));
// Network first, so updates show; the cache is for offline use.
self.addEventListener('fetch', e => {
  const path = new URL(e.request.url).pathname;
  if (e.request.method === 'GET' && SHELL.includes(path))
    e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open('v1').then(c => c.put(path, copy)); return r; })
      .catch(() => caches.match(path)));
});
self.addEventListener('push', e => e.waitUntil(self.registration.showNotification('Krikbuzz Live', { body: e.data.text() })));
