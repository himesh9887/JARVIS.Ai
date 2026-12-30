/**
 * ZARA Service Worker v2.
 *
 * Caches only the static app shell for fast PWA installation and loading.
 * Live API calls (/api/*) and WebSocket (/ws) always go straight to network.
 */

const CACHE_NAME = 'zara-shell-v14';
const SHELL_ASSETS = [
    '/',
    '/manifest.json',
    '/src/config.js',
    '/src/main.js',
    '/src/voice.js',
    '/src/voice-guard.js',
    '/src/websocket.js',
    '/src/auth.js',
    '/src/styles/main.css',
    '/src/styles/orb.css',
    '/src/styles/chat.css',
    '/src/styles/panels.css',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
    );
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
        )
    );
    self.clients.claim();
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);

    // Never intercept API calls, WebSockets, or non-GET requests
    if (event.request.method !== 'GET' || url.pathname.startsWith('/api') || url.pathname === '/ws') {
        return;
    }

    // Network-first for HTML & JS so voice/UI fixes always take effect immediately!
    if (event.request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.js')) {
        event.respondWith(
            fetch(event.request)
                .then((res) => {
                    if (res.ok) {
                        const copy = res.clone();
                        caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
                    }
                    return res;
                })
                .catch(() => caches.match('/'))
        );
        return;
    }

    event.respondWith(
        caches.match(event.request).then((cached) => {
            const fetchPromise = fetch(event.request)
                .then((response) => {
                    if (response.ok && url.origin === self.location.origin) {
                        const clone = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
                    }
                    return response;
                })
                .catch(() => cached);
            return cached || fetchPromise;
        })
    );
});
