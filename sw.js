const CACHE_VERSION = 'focus-flow-v14';
const STATIC_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icon.svg',
  './lib/jszip.min.js',
  './lib/JSZIP-LICENSE.md',
  './lib/pdfjs/pdf.min.mjs',
  './lib/pdfjs/pdf.worker.min.mjs',
  './lib/pdfjs/LICENSE',
  './js/i18n.js',
  './js/storage.js',
  './js/engine.js',
  './js/ambient.js',
  './js/tts.js',
  './js/epub-adapter.js',
  './js/pdf-adapter.js',
  './js/parser-worker.js',
  './js/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});
