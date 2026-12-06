// Offline copy of the TV page. Right after a power-on the TV's Wi-Fi often needs a while; without a copy the page cannot even start,
// so the greeting and the default timer wait for the network. Strategy: ask the network first (3 seconds at most), and fall back to the
// saved copy. Every answer from the network refreshes the copy, so a new version is picked up as soon as the network works.
const CACHE = 'km-tv-1';
const PRECACHE = ['./', 'index.html', 'tv.js', 'controller.js', 'fx.js', '../shared/km.js', '../shared/sha256.js', '../shared/km.css', '../vendor/fonts.css', '../vendor/qrcode.js', '../icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(PRECACHE.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const withTimeout = (p, ms) => new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('slow')), ms); p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); }); });

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  const ours = url.origin === self.location.origin, icons = url.hostname === 'unpkg.com';
  if (!ours && !icons) return; // the server connection (WebSocket / api) is never touched
  if (url.pathname.endsWith('/version.json')) return; // the update check must see the network
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = req.mode === 'navigate' ? new Request(url.origin + url.pathname) : req; // ?boot=N must not make a copy each time
    try {
      const res = await withTimeout(fetch(req), 3000);
      if (res && (res.ok || res.type === 'opaque')) cache.put(key, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      const hit = await cache.match(key, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
