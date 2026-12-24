// VERSION and FILES are written by tools/build_sw.py. Run it after every change in public/.
const VERSION = '4d15451832a5';
const FILES = ["./", "app.js", "core.js", "data/stamps.json", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon.svg", "manifest.webmanifest", "style.css", "vendor/barlow-condensed-600.woff2", "vendor/leaflet.css", "vendor/leaflet.js"];

const SHELL = `shell-${VERSION}`;
const TILES = 'tiles';
const MAX_TILES = 1500;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL)
    .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shell-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.hostname === 'tile.openstreetmap.org') event.respondWith(tile(event));
  else if (url.origin === location.origin) event.respondWith(shell(request));
});

async function shell(request) {
  const cache = await caches.open(SHELL);
  const target = request.mode === 'navigate' ? './' : request;
  return (await cache.match(target, { ignoreSearch: true })) ?? fetch(request);
}

/**
 * Only map tiles you have looked at are kept. The OSM tile policy forbids bulk downloads,
 * so do not turn this into an "offline region" feature without another tile source.
 */
async function tile(event) {
  const cache = await caches.open(TILES);
  const cached = await cache.match(event.request);
  const network = fetch(event.request).then((response) => {
    if (response.ok) event.waitUntil(store(cache, event.request, response.clone()));
    return response;
  });
  if (!cached) return network;
  // With weak signal, do not wait long for something we already have.
  const timeout = new Promise((resolve) => setTimeout(resolve, 2000, cached));
  return Promise.race([network.catch(() => cached), timeout]);
}

async function store(cache, request, response) {
  await cache.put(request, response);
  const keys = await cache.keys();
  if (keys.length > MAX_TILES) await Promise.all(keys.slice(0, keys.length - MAX_TILES + 100).map((k) => cache.delete(k)));
}
