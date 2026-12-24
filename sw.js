// Offline cache for the app shell. The /api/ data endpoints are never cached.
const CACHE = 'et-v48';
const SHELL = ['./', 'index.html', 'css/style.css', 'js/config.js', 'js/store.js', 'js/analytics.js', 'js/parser.js', 'js/app.js', 'js/invest.js', 'js/money.js', 'js/plans.js', 'js/people.js', 'js/profile.js', 'js/lock.js', 'js/quickadd.js', 'icons/logo.png',
  'vendor/chart.umd.min.js', 'vendor/xlsx.full.min.js', 'icons/icon.svg', 'manifest.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // network first, fall back to cache
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request)));
});
