const CACHE = 'v3';
const SHELL = [
  '/',
  '/style.css',
  '/app.js',
  '/motion.js',
  '/vendor/gsap.min.js',
  '/vendor/confetti.browser.js',
  '/manifest.json',
  '/icon.svg',
];
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
});
// Network first, so updates show; the cache is for offline use.
self.addEventListener('fetch', e => {
  const path = new URL(e.request.url).pathname;
  if (e.request.method === 'GET' && SHELL.includes(path))
    e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(path, copy)); return r; })
      .catch(() => caches.match(path)));
});
self.addEventListener('push', e => {
  e.waitUntil(self.registration.showNotification('Krikbuzz Live', {
    body: e.data ? e.data.text() : 'Wicket!',
    icon: '/icon.svg',
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const existing = list.find(w => 'focus' in w);
    return existing ? existing.focus() : clients.openWindow('/');
  }));
});
