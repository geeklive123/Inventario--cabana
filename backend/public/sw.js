// Service worker mínimo: permite instalar la app y avisa cuando no hay red.
// Nunca guarda la API, las páginas con sesión ni las fotos: solo archivos públicos.
const CACHE = 'cabana-v1';
const OFFLINE = ['/offline.html', '/brand/pwa-192.png'];

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    event.waitUntil(caches.keys()
        .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
        .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;

    // Las páginas siempre salen de la red; sin red se muestra el aviso.
    if (request.mode === 'navigate') {
        event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
        return;
    }

    // Los archivos compilados llevan un hash en el nombre: se pueden guardar.
    if (url.pathname.startsWith('/build/assets/') || OFFLINE.includes(url.pathname)) {
        event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((response) => {
            if (response.ok) {
                const copy = response.clone();
                caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
        })));
    }
});
