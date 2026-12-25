// Keeps a copy of the site on the device so the installed app opens offline.
// Pages load from the network first, so a new release shows up on the next visit.
const CACHE = 'panchang-v1';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'css/style.css', 'data/cities.json',
  'js/app.js', 'js/visit.js', 'js/art.js', 'js/festivals.js', 'js/panchang.js', 'js/zones.js', 'js/vendor/astronomy.js',
  'js/content/index.js', 'js/content/hindu.js', 'js/content/daily.js', 'js/content/christian.js', 'js/content/sikh.js', 'js/content/muslim.js', 'js/content/others.js', 'js/content/verses.js',
  'js/lang/index.js', 'js/lang/te.js', 'js/lang/te-festivals.js', 'js/lang/ta.js', 'js/lang/ta-festivals.js', 'js/lang/kn.js', 'js/lang/kn-festivals.js', 'js/lang/hi.js', 'js/lang/hi-festivals.js',
];
const WAIT = 4000; // ms before a slow connection falls back to the saved copy

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('panchang-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  const fresh = fetch(request).then(async (res) => {
    if (res.ok) {
      const copy = res.clone();
      const cache = await caches.open(CACHE);
      await cache.put(request, copy);
    }
    return res;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith((async () => {
    const saved = await caches.match(request, { ignoreSearch: true });
    if (!saved) return fresh;
    const slow = new Promise((resolve) => { setTimeout(() => resolve(saved), WAIT); });
    return Promise.race([fresh.then((res) => (res.ok ? res : saved)).catch(() => saved), slow]);
  })());
});
