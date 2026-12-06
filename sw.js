/* Offline support for Monthly Budget Planner v2 (zero-build ES modules).
   HTML & JS/CSS use network-first so GitHub Pages updates appear quickly, falling back to cache offline.
   Icons and Google Fonts use cache-first with background revalidation. Bump V whenever CORE changes. */
const V = 'budget-v2.2';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/tokens.css',
  './css/base.css',
  './css/layout.css',
  './css/views.css',
  './js/app.js',
  './js/constants.js',
  './js/i18n.js',
  './js/locales/ru.js',
  './js/locales/fr.js',
  './js/locales/pt.js',
  './js/math.js',
  './js/csv.js',
  './js/storage.js',
  './js/receipts.js',
  './js/backup.js',
  './js/seed.js',
  './js/ui/modal.js',
  './js/ui/charts.js',
  './js/ui/forms.js',
  './js/ui/onboarding.js',
  './js/views/home.js',
  './js/views/daily.js',
  './js/views/plan.js',
  './js/views/forecast.js',
  './js/views/insights.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './icons/icon.svg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);

  if (r.mode === 'navigate' || (u.origin === location.origin && /\.(html|js|css)$/.test(u.pathname))) {
    e.respondWith(
      fetch(r, { cache: 'no-cache' })
        .then((res) => {
          if (res.ok) {
            const c = res.clone();
            caches.open(V).then((x) => x.put(r.mode === 'navigate' ? './index.html' : r, c));
          }
          return res;
        })
        .catch(() => caches.match(r.mode === 'navigate' ? './index.html' : r, { ignoreSearch: true }))
    );
    return;
  }

  if (u.origin === location.origin || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(
      caches.match(r).then((hit) => {
        const net = fetch(r)
          .then((res) => {
            if (res.ok || res.type === 'opaque') {
              const c = res.clone();
              caches.open(V).then((x) => x.put(r, c));
            }
            return res;
          })
          .catch(() => hit);
        return hit || net;
      })
    );
  }
});
