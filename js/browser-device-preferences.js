const storageKey = 'aetheria-web-device-settings';

/** @returns {Record<string, unknown>} */
export function readBrowserDevicePreferences() {
    try {
        const stored = JSON.parse(localStorage.getItem(storageKey) || 'null');
        return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    } catch {
        return {};
    }
}

/** @param {object} settings */
export function saveBrowserDevicePreferences(settings) {
    localStorage.setItem(storageKey, JSON.stringify(settings));
}
