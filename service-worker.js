const CACHE_NAME = 'mack-control-agro-shell-v23';
const APP_SHELL = [
  './',
  './index.html',
  './accesibilidad.html',
  './acerca.html',
  './activar.html',
  './contacto.html',
  './inversionistas.html',
  './privacidad.html',
  './seguridad.html',
  './terminos.html',
  './styles.css',
  './pages.css',
  './app.js',
  './pricing.js',
  './layout-pages.js',
  './supabase-config.js',
  './manifest.webmanifest',
  './img/Favicon.png',
  './img/Favicon-192.png',
  './img/Favicon-512.png',
  './img/Logotipo_con_Slogan_sin_fondo.png',
  './img/Logotipo_Nombre_sin_fondo.png',
  './img/logo-mackserviseg.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => (
          key.startsWith('mack-control-agro-') ||
          key === 'mack-agro-shell-v1' ||
          key === 'mack-agro-shell-v2'
        ) && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});
