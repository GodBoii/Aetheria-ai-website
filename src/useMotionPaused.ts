import { useEffect, useState } from 'react';

export function useMotionPaused(enabled = true) {
  const [paused, setPaused] = useState(() => !enabled || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (!enabled) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    function update() { setPaused(document.hidden || motion.matches); }
    update();
    motion.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      motion.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [enabled]);
  return !enabled || paused;
}
