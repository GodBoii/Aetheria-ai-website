export type PerformanceMode = 'standard' | 'high';

const cookieName = 'aetheria_performance';
const changeEvent = 'aetheria:performance-change';
let visitPreference: PerformanceMode | undefined;

export function readPerformancePreference(): PerformanceMode | null {
  if (visitPreference) return visitPreference;
  try {
    const entry = document.cookie.split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`));
    const value = entry?.slice(cookieName.length + 1);
    return value === 'standard' || value === 'high' ? value : null;
  } catch {
    return null;
  }
}

export function savePerformancePreference(mode: PerformanceMode) {
  visitPreference = undefined;
  try {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${cookieName}=${mode}; Max-Age=31536000; Path=/; SameSite=Lax${secure}`;
  } catch {
    // Restricted browsers can still apply the choice for this visit.
  }
  if (readPerformancePreference() !== mode) visitPreference = mode;
  window.dispatchEvent(new Event(changeEvent));
}

export function subscribeToPerformancePreference(listener: () => void) {
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
}
