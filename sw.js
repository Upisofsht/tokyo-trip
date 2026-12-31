// 有網路就拿最新版；三秒沒回應或離線時，改用上次存下來的版本。
const CACHE = 'trip-v5';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'logic.js', 'config.js', 'vendor/firebase.js', 'icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('trip-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const fresh = fetch(e.request.url, { cache: 'no-cache' }).then(async r => {
    if (r.ok) { const copy = r.clone(); await (await caches.open(CACHE)).put(e.request.url, copy); }
    return r;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith((async () => {
    const quick = await Promise.race([fresh.catch(() => null), new Promise(r => setTimeout(r, 3000, null))]);
    return quick || (await caches.match(e.request.url)) || fresh;
  })());
});
