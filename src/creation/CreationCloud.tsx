import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { mountCreationPet } from '../notification-pet';

const contour =
    'M.17 .85 C-.05 .85 -.045 .34 .13 .34 Q.14 .1 .32 .15 C.4 -.06 .61 -.04 .67 .13 Q.87 .06 .89 .34 C1.06 .39 1.02 .84 .85 .83 Q.77 1 .59 .93 Q.43 1.06 .32 .92 Q.22 .96 .17 .85';

// The mask and the hairline must interpolate separately. SVG <use> instances
// don't follow the source element's Web Animations in Chromium.
function morph(bubble: HTMLButtonElement, start: DOMRect) {
    const flights = new Set<Animation>();
    function cancel() {
        for (const flight of flights) flight.cancel();
        flights.clear();
    }
    function animate(node: Element, frames: Keyframe[], duration: number, delay = 0) {
        const flight = node.animate(frames, {
            duration,
            delay,
            fill: 'both',
            easing: 'cubic-bezier(.36,0,.2,1)',
        });
        flights.add(flight);
        return flight;
    }

    const end = bubble.getBoundingClientRect();
    if (!start.width || !end.width) return;

    const w = start.width / end.width,
        h = start.height / end.height;
    const x = start.left + start.width / 2 - end.left - end.width / 2;
    const y = start.top + start.height / 2 - end.top - end.height / 2;
    const rx = 30 / start.width,
        ry = 30 / start.height;
    const box = `M0 ${1 - ry} C0 .6 0 .4 0 ${ry} Q0 0 ${rx} 0 C.3 0 .7 0 ${1 - rx} 0 Q1 0 1 ${ry} C1 .4 1 .6 1 ${1 - ry} Q1 1 ${1 - rx} 1 Q.5 1 ${rx} 1 Q0 1 0 ${1 - ry}`;
    for (const path of bubble.querySelectorAll('path')) {
        animate(
            path,
            [box, contour].map((d) => ({ d: `path("${d}")` })),
            610,
            85,
        );
    }
    for (const node of bubble.querySelectorAll('.idea, small, .thought-dots')) {
        animate(node, [{ opacity: 0 }, { opacity: 1 }], 220, 190);
    }
    bubble.querySelectorAll('b').forEach((node, i) =>
        animate(
            node,
            [
                { opacity: 0, scale: 0 },
                { opacity: 1, scale: 1.2 },
                { opacity: 1, scale: 1 },
            ],
            240,
            690 + i * 75,
        ),
    );
    const at = (u: number, v: number, sx: number, sy: number, angle = 0) => ({
        transform: `translate(${x * u}px,${y * v}px) rotate(${angle}deg) scale(${sx},${sy})`,
    });
    const motion = animate(
        bubble,
        [
            at(1, 1, w, h),
            at(0.98, 1.04, w * 0.75, h * 1.12, -3),
            at(0.68, 0.88, Math.min(1.39, w * 0.84), 0.68, 12),
            at(0.19, 0.36, 0.94, 1.09, 6),
            at(0.02, -0.055, 0.86, 1.16, -5),
            at(0, 0.02, 1.1, 0.9, 2),
            at(0, 0, 0.97, 1.04, -1),
            at(0, 0, 1, 1),
        ],
        1100,
    );
    motion.effect?.updateTiming({ easing: 'cubic-bezier(.31,.07,.28,1)' });
    motion.onfinish = cancel;
    return cancel;
}

export function CreationCloud({ prompt, caption, running, origin, mobileOpen, completed, onActivate }: {
  prompt: string;
  caption: string;
  running: boolean;
  origin?: DOMRect;
  mobileOpen?: boolean;
  completed?: boolean;
  onActivate: () => void;
}) {
  const id = useId();
  const pet = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLButtonElement>(null);
  const previous = useRef<DOMRect>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    mountCreationPet(pet.current!, controller.signal);
    return () => controller.abort();
  }, []);
  useLayoutEffect(() => {
    if (!origin || !bubble.current || previous.current === origin) return;
    previous.current = origin;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;
    const cancel = morph(bubble.current, origin);
    if (!cancel) return;
    reduced.addEventListener('change', cancel);
    return () => {
      reduced.removeEventListener('change', cancel);
      cancel();
    };
  }, [origin, Boolean(prompt)]);
  const action = running ? 'View activity' : 'Write a follow-up';
  return <div className="creation-dock">
    {prompt && <button type="button" ref={bubble} className="thought" onClick={onActivate}
      title={action} aria-label={action + ' · ' + prompt}>
      <span className="glass" style={{ clipPath: 'url(#puff-' + id + ')' }} />
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <clipPath id={'puff-' + id} clipPathUnits="objectBoundingBox"><path d={contour}/></clipPath>
          <linearGradient id={'rim-' + id} x2=".3" y2="1">
            <stop stopColor="currentColor" stopOpacity=".5"/>
            <stop offset=".45" stopColor="currentColor" stopOpacity=".14"/>
            <stop offset="1" stopColor="currentColor" stopOpacity=".24"/>
          </linearGradient>
        </defs>
        <path d={contour} fill="none" stroke={'url(#rim-' + id + ')'} vectorEffect="non-scaling-stroke"/>
      </svg>
      <span className="idea">{prompt}</span><small role="status">{caption}</small>
      <span className="thought-dots" hidden={!running} aria-hidden="true"><i/><i/><i/></span>
      <b/><b/><b/>
    </button>}
    <button type="button" className="creation-pet has-notifications" ref={pet} onClick={onActivate}
      data-mood={running ? 'connection' : completed ? 'success' : undefined} aria-expanded={mobileOpen}
      aria-label={mobileOpen ? 'Collapse conversation' : mobileOpen === false ? 'Show conversation' : running ? 'View activity' : 'Ask Aetheria'} />
  </div>;
}
