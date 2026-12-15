// Mix Lab service worker: lets the app open offline and install to the home screen.
const CACHE = 'mixlab-v1';
const CORE = ['./', 'index.html', 'js/app.js', 'js/worker.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (/spotify\.com$/.test(u.hostname)) return; // never cache Spotify calls
  const same = u.origin === location.origin;
  if (!same && !/cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com/.test(u.hostname)) return;
  // network first for the app's own files (so updates arrive), cache as fallback
  e.respondWith(fetch(e.request).then((r) => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(CACHE).then((ca) => ca.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: same }).then((m) => m || caches.match('index.html'))));
});
