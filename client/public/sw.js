// Service worker : garde l'app en cache pour qu'elle s'ouvre même avec une connexion faible.
const CACHE = 'gbebus-v1';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Données en direct : toujours le réseau, jamais le cache
  if (url.pathname.startsWith('/api/') && url.pathname !== '/api/network') return;
  if (url.pathname.startsWith('/socket.io')) return;

  // Réseau d'abord, cache en secours (pages, fichiers de l'app, réseau de lignes, tuiles de carte)
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && (url.origin === self.location.origin || url.hostname.endsWith('tile.openstreetmap.org'))) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || (e.request.mode === 'navigate' ? caches.match('/') : undefined)))
  );
});

// Clic sur une notification : ouvre l'app
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const url = (e.action && data.actions?.[e.action]) || data.url || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    const c = list[0];
    if (!c) return self.clients.openWindow(url);
    return c.focus().then((w) => (w || c).navigate?.(url));
  }));
});
