export const storageKey = 'aetheria-web-device-settings';

export function readBrowserDevicePreferences(): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) || 'null');
    return stored && typeof stored === 'object' && !Array.isArray(stored)
      ? Object.fromEntries(Object.entries(stored))
      : {};
  } catch {
    return {};
  }
}

export function saveBrowserDevicePreferences(settings: object) {
  localStorage.setItem(storageKey, JSON.stringify(settings));
}
