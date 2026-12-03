import { useEffect, useState } from 'react';

export function useMotionPaused() {
  const [paused, setPaused] = useState(() => document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    function update() { setPaused(document.hidden || motion.matches); }
    motion.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      motion.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return paused;
}
