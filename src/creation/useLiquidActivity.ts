import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

// Keep the same curve segments from the rounded pill through the spreading wave.
// Only the clip moves, so text, selection and live media never stretch.
function liquidFrames(pill: DOMRect, pane: DOMRect) {
    const w = pane.width, h = pane.height;
    const x = pill.left - pane.left + pill.width / 2;
    function shape(offset: number, width: number, height: number, radius: number, swell: number, tilt: number) {
        const left = (x - pill.width / 2) * (1 - width);
        const right = w - (w - x - pill.width / 2) * (1 - width);
        const bottom = pill.height + (h - pill.height) * height;
        const r = Math.min(radius, bottom / 2, (right - left) / 2);
        const bend = Math.min(swell, (bottom - r * 2) / 4);
        const mid = bottom / 2;
        const clipPath = `path("M ${left+r} 0 L ${right-r} 0 Q ${right} 0 ${right} ${r}
            C ${right} ${r+bend} ${right+bend} ${mid-bend} ${right} ${mid}
            C ${right-bend} ${mid+bend} ${right} ${bottom-r-bend} ${right} ${bottom-r}
            Q ${right} ${bottom+tilt} ${right-r} ${bottom+tilt}
            C ${right-r*1.5} ${bottom+tilt} ${w*.62} ${bottom+swell} ${w/2} ${bottom+swell}
            C ${w*.38} ${bottom+swell} ${left+r*1.5} ${bottom-tilt} ${left+r} ${bottom-tilt}
            Q ${left} ${bottom-tilt} ${left} ${bottom-r}
            C ${left} ${bottom-r-bend} ${left+bend} ${mid+bend} ${left} ${mid}
            C ${left-bend} ${mid-bend} ${left} ${r+bend} ${left} ${r}
            Q ${left} 0 ${left+r} 0 Z")`.replace(/\s+/g, ' ');
        return { offset, clipPath };
    }
    const wave = Math.min(w * .08, h * .08, 42);
    return [
        shape(0, 0, 0, 17, 0, 0),
        shape(.12, .16, .04, 34, wave * .4, -4),
        shape(.34, .76, .4, 78, wave, 15),
        shape(.62, .97, .92, 46, wave * .7, -9),
        shape(.8, 1, 1, 19, 0, 0),
        shape(.91, .985, .988, 30, 4, 2),
        shape(1, 1, 1, 0, 0, 0),
    ];
}

export function useLiquidActivity(enabled: boolean, pane: RefObject<HTMLDivElement | null>) {
  const [open, setOpen] = useState(false);
  const pill = useRef<HTMLButtonElement>(null);
  const motion = useRef<Animation[]>([]);
  const animateNext = useRef(false);

  function settle() {
    for (const animation of motion.current) {
      animation.onfinish = null;
      animation.cancel();
    }
    motion.current = [];
    pane.current?.removeAttribute('data-spreading');
    pill.current?.removeAttribute('data-spreading');
  }

  useLayoutEffect(() => {
    if (!enabled) {
      setOpen(false);
      return;
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    window.addEventListener('resize', settle);
    document.addEventListener('visibilitychange', settle);
    reduced.addEventListener('change', settle);
    return () => {
      settle();
      window.removeEventListener('resize', settle);
      document.removeEventListener('visibilitychange', settle);
      reduced.removeEventListener('change', settle);
    };
  }, [enabled, pane]);

  useLayoutEffect(() => {
    const panel = pane.current;
    const trigger = pill.current;
    if (!animateNext.current) return;
    animateNext.current = false;
    if (!enabled || !panel || !trigger) return;
    const pet = panel.closest('main')?.querySelector<HTMLElement>('.creation-pet');
    if (open) pet?.focus({ preventScroll: true });
    if (motion.current.length) {
      for (const animation of motion.current) animation.reverse();
      return;
    }
    const origin = trigger.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    if (!origin.width || bounds.height <= origin.height || matchMedia('(prefers-reduced-motion: reduce)').matches
      || !CSS.supports('clip-path', 'path("M0 0 L1 1 Z")')) return;
    panel.dataset.spreading = trigger.dataset.spreading = '';
    const timing: KeyframeAnimationOptions = { duration: 540, fill: 'both', easing: 'linear' };
    const animations = [
      panel.animate(liquidFrames(origin, bounds), timing),
      panel.animate([{ boxShadow: 'inset 0 0 0 1px var(--home-line)' },
        { boxShadow: 'inset 0 48px 96px color-mix(in srgb, var(--creation-accent) 19%, transparent)', offset: .32 },
        { boxShadow: 'none' }], timing),
      trigger.animate([{ opacity: 1 }, { opacity: 0, offset: .18 }, { opacity: 0 }], timing),
    ];
    if (panel.firstElementChild) animations.push(panel.firstElementChild.animate([
      { opacity: 0, transform: 'translateY(-14px)' }, { opacity: 0, offset: .19 },
      { opacity: 1, transform: 'none', offset: .74 }, { opacity: 1, transform: 'none' },
    ], timing));
    if (pet) animations.push(pet.animate([{ transform: 'none' },
      { transform: 'translateY(7px) scale(1.09,.88)', offset: .2 },
      { transform: 'translateY(-4px) scale(.95,1.06)', offset: .5 }, { transform: 'none' }], timing));
    motion.current = animations;
    animations[0].onfinish = settle;
    if (!open) for (const animation of animations) {
      animation.currentTime = 540;
      animation.reverse();
    }
  }, [enabled, open, pane]);

  return { open: enabled && open, pill, toggle() {
    animateNext.current = true;
    setOpen(current => !current);
  } };
}
