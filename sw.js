const CACHE_VERSION = 'aetheria-react';
const SHELL_CACHE = CACHE_VERSION + '-shell';
const REACT_ASSETS = [];
const STATIC_ASSETS = ['/', '/manifest.json', '/assets/icon.png', '/assets/splash-512.png', ...REACT_ASSETS];
const staticPaths = new Set(STATIC_ASSETS);

self.addEventListener('install', event => {
    event.waitUntil(caches.open(SHELL_CACHE)
        .then(cache => cache.addAll(STATIC_ASSETS.map(url =>
            new Request(url, { cache: REACT_ASSETS.includes(url) ? 'default' : 'reload' }))))
        .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
    event.waitUntil(caches.keys().then(names => Promise.all(names
        .filter(name => name.startsWith('aetheria-') && name !== SHELL_CACHE)
        .map(name => caches.delete(name)))).then(() => self.clients.claim()));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil(self.clients.matchAll({ type: 'window' }).then(clients => {
        const app = clients.find(client => new URL(client.url).pathname === '/');
        const conversationId = event.notification.data?.conversationId;
        if (app) {
            if (conversationId) app.postMessage({ type: 'open-conversation', conversationId });
            return app.focus();
        }
        return self.clients.openWindow(conversationId ? '/?conversation=' + encodeURIComponent(conversationId) : '/');
    }));
});

self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET' || request.headers.has('Authorization')) return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    if (request.mode === 'navigate') {
        const params = url.searchParams;
        const authCallback = params.has('code') || params.has('error') || params.has('error_description') || params.has('plugin_callback');
        event.respondWith(authCallback ? fetch(request, { cache: 'no-store' }) : navigation(request));
        return;
    }

    if (!request.headers.has('Range') && (staticPaths.has(url.pathname) || url.pathname.startsWith('/assets/react/'))) {
        event.respondWith(immutableAsset(event));
    }
});

async function navigation(request) {
    try {
        return await fetch(request, { cache: 'reload' });
    } catch {
        const cache = await caches.open(SHELL_CACHE);
        return await cache.match('/') ?? Response.error();
    }
}

async function immutableAsset(event) {
    const { request } = event;
    try {
        const cached = await caches.match(request, { cacheName: SHELL_CACHE, ignoreVary: true });
        if (cached) return cached;
    } catch (error) {
        console.warn('[PWA] Asset cache unavailable', error);
        return fetch(request);
    }
    const response = await fetch(request);
    // Stream the original response while the worker persists its copy.
    if (response.status === 200) {
        const copy = response.clone();
        event.waitUntil(caches.open(SHELL_CACHE)
            .then(cache => cache.put(request, copy))
            .catch(error => console.warn('[PWA] Could not cache asset', error)));
    }
    return response;
}
