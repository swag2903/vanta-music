const SHELL = 'vanta-shell-5';
const root = self.registration.scope;
const files = [
  './', 'index.html', 'style.css?v=4', 'app.js?v=4', 'catalog.json', 'manifest.webmanifest',
  'icon.svg', 'icon-192.png', 'icon-512.png',
  'ember-city.webp', 'blue-hour.webp', 'prism-run.webp', 'afterlight.webp', 'glass.webp', 'gravity.webp', 'local.webp'
];
const paths = new Set(files.map(file => new URL(file, root).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(files)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('vanta-shell-') && key !== SHELL).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

async function networkFirst(request, fallback) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request,{cache:'no-cache'});
    if (response.ok && new URL(response.url).origin === self.location.origin) {
      await cache.put(fallback, response.clone()).catch(() => {});
      return response;
    }
    return (await cache.match(fallback)) || response;
  } catch {
    return (await cache.match(fallback)) || Response.error();
  }
}
self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    const path = new URL(request.url).pathname;
    const home = new URL('./',root);
    if (path === home.pathname || path === new URL('index.html',root).pathname) {
      event.respondWith(networkFirst(request,home.href));
    }
  } else if (paths.has(request.url)) {
    event.respondWith(networkFirst(request, request.url));
  }
});
