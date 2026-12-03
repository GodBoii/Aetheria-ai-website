import { useEffect, useState } from 'react';
import { readBrowserDevicePreferences } from './browser-device-preferences';
import { HomeIcon } from './home/HomeIcon';

export function PwaUpdate() {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    const controller = new AbortController();
    const { signal } = controller;
    void navigator.serviceWorker.register('/sw.js').then(registration => {
      if (signal.aborted || !registration) return;
      function watchWorker() {
        const worker = registration.installing;
        if (!worker) return;
        function check() {
          if (worker?.state === 'installed' && navigator.serviceWorker.controller
            && readBrowserDevicePreferences().autoCheckUpdates !== false) setAvailable(true);
        }
        worker.addEventListener('statechange', check, { signal });
        check();
      }
      registration.addEventListener('updatefound', watchWorker, { signal });
      watchWorker();
    }).catch(error => console.warn('[PWA] Registration failed:', error instanceof Error ? error.message : 'Unknown error'));
    return () => controller.abort();
  }, []);

  const message = available ? 'Update ready' : '';

  return (
    <>
      <span className="app-sr-only" role="status">{message}</span>
      {available && (
        <div className="pwa-update-banner">
          <span className="pwa-update-icon"><HomeIcon name="refresh" /></span>
          <span className="pwa-update-label" aria-hidden="true">{message}</span>
          <button type="button" onClick={() => window.location.reload()}>Reload</button>
        </div>
      )}
    </>
  );
}
