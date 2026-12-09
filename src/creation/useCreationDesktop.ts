import { useSyncExternalStore } from 'react';

export const creationDesktopQuery = '(min-width: 881px)';

function subscribe(onChange: () => void) {
  const media = matchMedia(creationDesktopQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export function useCreationDesktop() {
  return useSyncExternalStore(subscribe, () => matchMedia(creationDesktopQuery).matches, () => false);
}
