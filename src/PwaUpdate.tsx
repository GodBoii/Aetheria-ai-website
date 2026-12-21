import { useEffect } from 'react';
import { readBrowserDevicePreferences } from './browser-device-preferences';

export function PwaUpdate() {
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

    const { serviceWorker } = navigator;
    const listener = new AbortController();
    let currentWorker = serviceWorker.controller;

    // A send may transfer a draft from Home to a hidden or queued conversation.
    const observer = new MutationObserver(reloadWhenIdle);
    listener.signal.addEventListener('abort', () => observer.disconnect());
    function reloadWhenIdle() {
      if (document.querySelector('[data-update-blocked]')) return;
      observer.disconnect();
      if (readBrowserDevicePreferences().autoCheckUpdates === false) return;
      listener.abort();
      window.location.reload();
    }

    function applyUpdate() {
      const nextWorker = serviceWorker.controller;
      if (!nextWorker || nextWorker === currentWorker) return;

      // The first worker claims the page on a fresh visit. Only a replacement needs a reload.
      const isUpdate = currentWorker !== null;
      currentWorker = nextWorker;
      if (!isUpdate || readBrowserDevicePreferences().autoCheckUpdates === false) return;

      observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['data-update-blocked'] });
      reloadWhenIdle();
    }

    serviceWorker.addEventListener('controllerchange', applyUpdate, { signal: listener.signal });
    void serviceWorker.register('/sw.js').catch(error => {
      console.warn('[PWA] Registration failed:', error instanceof Error ? error.message : 'Unknown error');
    });
    return () => listener.abort();
  }, []);

  return null;
}
