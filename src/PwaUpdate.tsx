import { useEffect } from 'react';
import { readBrowserDevicePreferences } from './browser-device-preferences';

export function PwaUpdate() {
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

    const { serviceWorker } = navigator;
    const listener = new AbortController();
    let currentWorker = serviceWorker.controller;

    function applyUpdate() {
      const nextWorker = serviceWorker.controller;
      if (!nextWorker || nextWorker === currentWorker) return;

      // The first worker claims the page on a fresh visit. Only a replacement needs a reload.
      const isUpdate = currentWorker !== null;
      currentWorker = nextWorker;
      if (!isUpdate || readBrowserDevicePreferences().autoCheckUpdates === false) return;

      listener.abort();
      window.location.reload();
    }

    serviceWorker.addEventListener('controllerchange', applyUpdate, { signal: listener.signal });
    void serviceWorker.register('/sw.js').catch(error => {
      console.warn('[PWA] Registration failed:', error instanceof Error ? error.message : 'Unknown error');
    });
    return () => listener.abort();
  }, []);

  return null;
}
