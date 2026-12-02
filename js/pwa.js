import { readBrowserDevicePreferences } from './browser-device-preferences.js';

if ('serviceWorker' in navigator) {
    const register = () => navigator.serviceWorker.register('/sw.js').then(registration => {
        if (!registration || window.parent !== window) return;
        // Updates apply on the next navigation. Let users keep unfinished work.
        registration.addEventListener('updatefound', () => {
            const worker = registration.installing;
            worker?.addEventListener('statechange', () => {
                if (worker.state !== 'installed' || !navigator.serviceWorker.controller || document.querySelector('.pwa-update-banner')
                    || readBrowserDevicePreferences().autoCheckUpdates === false) return;
                const banner = document.createElement('div');
                banner.className = 'pwa-update-banner';
                banner.setAttribute('role', 'status');
                banner.textContent = 'An update is ready. ';
                const reload = document.createElement('button');
                reload.type = 'button';
                reload.textContent = 'Reload';
                reload.addEventListener('click', () => window.location.reload());
                banner.appendChild(reload);
                document.body.appendChild(banner);
            });
        });
    }).catch(error => console.warn('[PWA] Registration failed:', error.message));
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
}
