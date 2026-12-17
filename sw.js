/* Offline support for Monthly Budget Planner v3.0 (zero-build ES modules + Web Share Target).
   HTML & JS/CSS use network-first so GitHub Pages updates appear quickly, falling back to cache offline.
   Icons and Google Fonts use cache-first with background revalidation. Bump V whenever CORE changes.
   Requests to Supabase (another origin) are never cached; js/vendor/supabase.js is cached on first use. */
const V = 'budget-v4.1.0';
const SHARE_CACHE = 'budget-share-inbox';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/tokens.css',
  './css/base.css',
  './css/layout.css',
  './css/views.css',
  './css/auth.css',
  './js/app.js',
  './js/constants.js',
  './js/crypto.js',
  './js/i18n.js',
  './js/locales/ru.js',
  './js/locales/fr.js',
  './js/locales/pt.js',
  './js/math.js',
  './js/csv.js',
  './js/ofx.js',
  './js/feedback.js',
  './js/ics.js',
  './js/merge.js',
  './js/voice.js',
  './js/storage.js',
  './js/receipts.js',
  './js/backup.js',
  './js/seed.js',
  './js/sync-core.js',
  './js/sync.js',
  './js/cloud-api.js',
  './js/ui/modal.js',
  './js/ui/charts.js',
  './js/ui/forms.js',
  './js/ui/forms-shared.js',
  './js/ui/forms-budget.js',
  './js/ui/forms-daily.js',
  './js/ui/forms-accounts.js',
  './js/ui/forms-settings.js',
  './js/ui/forms-cloud.js',
  './js/ui/auth.js',
  './js/ui/cloud-reports.js',
  './js/reports-core.js',
  './js/install.js',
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
      .then((ks) => Promise.all(ks.filter((k) => k !== V && k !== SHARE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const r = e.request;
  const u = new URL(r.url);

  /* Web Share Target handler: stores shared receipt file in local Cache Storage and redirects to ?shared=1 */
  if (r.method === 'POST' && u.origin === location.origin && u.searchParams.get('share') === '1') {
    e.respondWith((async () => {
      try {
        const fd = await r.formData();
        const file = fd.get('receipt');
        const text = [fd.get('title'), fd.get('text')].filter(Boolean).join(' ').trim();
        if (file && typeof file.arrayBuffer === 'function' && file.size > 0) {
          const box = await caches.open(SHARE_CACHE);
          const headers = new Headers({
            'Content-Type': file.type || 'image/jpeg',
            'X-File-Name': encodeURIComponent(file.name || 'receipt.jpg'),
          });
          await box.put('./__shared_receipt__', new Response(file, { headers }));
        }
        const qp = new URLSearchParams({ shared: '1' });
        if (text) qp.set('note', text.slice(0, 60));
        return Response.redirect(`./?${qp.toString()}`, 303);
      } catch {
        return Response.redirect('./?add=1', 303);
      }
    })());
    return;
  }

  if (r.method !== 'GET') return;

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
