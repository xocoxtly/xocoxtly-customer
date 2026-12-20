// Xocoxtly Pedidos — Service Worker v1
// Misma estrategia que el SW v7 del POS:
//   index.html / navegación                   → network-first (un deploy nuevo se ve al instante)
//   assets propios (logo, iconos, manifest)   → cache-first + revalidación
//   librerías de CDN (react, firebase)        → cache-first (URLs versionadas)
//   Firestore / APIs                          → sin interceptar (streams en vivo)

const VERSION      = 'v11';
const SHELL_CACHE  = 'xoc-cliente-shell-' + VERSION;
const ASSET_CACHE  = 'xoc-cliente-assets-' + VERSION;
const VENDOR_CACHE = 'xoc-cliente-vendor-' + VERSION;
const ALL_CACHES   = [SHELL_CACHE, ASSET_CACHE, VENDOR_CACHE];

const PRECACHE = ['/logo_oficial.jpeg', '/icon-192.png', '/manifest.json'];
const VENDOR_HOSTS = ['www.gstatic.com', 'unpkg.com', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const BYPASS_HOSTS = [
  'firestore.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'www.googleapis.com',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(ASSET_CACHE)
      .then(c => Promise.all(PRECACHE.map(u => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => !ALL_CACHES.includes(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) {
    fetch(request).then(res => {
      if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone());
    }).catch(() => {});
    return hit;
  }
  const res = await fetch(request);
  if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone());
  return res;
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = (await cache.match(request)) || (await cache.match('/index.html')) || (await cache.match('/'));
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (_) { return; }
  if (BYPASS_HOSTS.includes(url.hostname)) return;
  if (url.origin === self.location.origin && url.pathname === '/version.json') return;   // siempre de la red
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (req.mode === 'navigate' || (url.origin === self.location.origin && url.pathname.endsWith('.html'))) {
    e.respondWith(networkFirst(req, SHELL_CACHE));
    return;
  }
  if (VENDOR_HOSTS.includes(url.hostname)) { e.respondWith(cacheFirst(req, VENDOR_CACHE)); return; }
  if (url.origin === self.location.origin && /\.(png|jpe?g|svg|webp|ico|json|woff2?)$/i.test(url.pathname)) {
    e.respondWith(cacheFirst(req, ASSET_CACHE));
  }
});

// Al tocar una notificación de cambio de estado, abre (o enfoca) la app en ese pedido.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || self.location.origin;
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && 'focus' in c) {
          if ('navigate' in c) c.navigate(target).catch(() => {});
          return c.focus();
        }
      }
      return clients.openWindow(target);
    })
  );
});
