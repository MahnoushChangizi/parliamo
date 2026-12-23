// Always tries the newest version first; the saved copy is only for when there is no internet.
const C = 'parliamo', CORE = ["./", "style.css", "bridge.js", "icon.svg", "manifest.webmanifest", "js/1.js", "js/2.js", "js/3.js", "js/4.js"];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !(u.origin === location.origin || /^(cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com)$/.test(u.hostname))) return;
  e.respondWith(fetch(e.request, u.origin === location.origin && e.request.mode !== 'navigate' ? { cache: 'no-cache' } : {}).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)) } return r })
    .catch(async () => await caches.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' ? await caches.match('./') : null) || Response.error()));
});
