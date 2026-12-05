const CACHE = 'aegislet-v32';
const CORE = ['/checker.js', '/checker.css', '/compliance-rules.mjs', '/site-language.js', '/language-options.mjs', '/site-language.css', '/', '/app', '/index.html', '/landing.html', '/privacy.html', '/launch.css', '/launch.js', '/share.js', '/install-guide.css', '/install-guide.js', '/photos.js', '/photos.css', '/manifest.webmanifest', '/icon.svg', '/icon-maskable.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png'];
CORE.push('/workspace.html', '/field-book.css', '/renewal-reminders.mjs', '/renewal-calculator.mjs', '/changeover-host.js', '/workspace-sync.js', '/workspace-records.mjs', '/workspace-tools.js', '/hosting-tools.js');
CORE.push('/calendar-board.mjs', '/ical-ops-connector.mjs');
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(CORE))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => (key.startsWith('staycomply-') || key.startsWith('aegislet-')) && key !== CACHE).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const assetOrigins = ['https://cdn.tailwindcss.com', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'];
  if (event.request.method !== 'GET' || (url.origin !== self.location.origin && !assetOrigins.includes(url.origin)) || (url.origin === self.location.origin && (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/identity') || ['/changeover', '/changeover/', '/changeover.html'].includes(url.pathname)))) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok || response.type === 'opaque') {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then(cache => cache.put(event.request, copy)));
    }
    return response;
  }).catch(async () => {
    const cached = await caches.match(event.request);
    if (cached) return cached;
    if (event.request.mode === 'navigate') {
      const fallback = ['/privacy.html', '/landing.html'].includes(url.pathname) ? url.pathname : ['/', '/index.html'].includes(url.pathname) ? '/index.html' : '/workspace.html';
      return await caches.match(fallback) || Response.error();
    }
    return Response.error();
  }));
});
