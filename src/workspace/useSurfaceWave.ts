import { useEffect, type RefObject } from 'react';
import { snapshot, WaveController, type WaveOptions } from 'distortion-waves';
import { readPerformancePreference } from '../performance-preference';

const designs = {
  account: { type: 'center', palette: 'colorful', waveStyle: { travel: .45, amplitude: 36, aberration: .88, particleCount: 26 } },
  coder: { type: 'horizontal', palette: 'green', waveStyle: { travel: .36, amplitude: 35, aberration: .65, particleCount: 18 } },
  'running-chats': { type: 'horizontal', palette: 'sunset', waveStyle: { travel: .31, amplitude: 27, aberration: .7, particleCount: 14 } },
  'running-conversation': { type: 'center', palette: 'sunset', waveStyle: { travel: .37, amplitude: 27, aberration: .65, particleCount: 16 } },
} satisfies Record<string, WaveOptions>;

type Surface = keyof typeof designs;
type PointerLocation = { clientX: number; clientY: number };
export type WaveOrigin = { rect: DOMRect; pointer?: PointerLocation };

export function waveOrigin(element: Element | null, pointer?: PointerLocation): WaveOrigin | undefined {
  const rect = element?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return;
  const inside = pointer && pointer.clientX >= rect.left && pointer.clientX <= rect.right
    && pointer.clientY >= rect.top && pointer.clientY <= rect.bottom;
  return { rect, pointer: inside ? { clientX: pointer.clientX, clientY: pointer.clientY } : undefined };
}

export function useSurfaceWave(ref: RefObject<HTMLElement | null>, surface: Surface, origin?: WaveOrigin) {
  useEffect(() => {
    const target = ref.current;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    if (!target || !origin || document.hidden || motion.matches) return;

    const lifetime = new AbortController();
    const { signal } = lifetime;
    let frame: number;
    let host: HTMLDivElement | undefined;
    let controller: WaveController | undefined;
    function stop() {
      if (signal.aborted) return;
      lifetime.abort();
      cancelAnimationFrame(frame);
      controller?.destroy();
      host?.remove();
    }

    target.addEventListener('pointerdown', stop, { signal });
    target.addEventListener('keydown', stop, { signal });
    target.addEventListener('wheel', stop, { signal, passive: true });
    target.addEventListener('close', stop, { signal });
    window.addEventListener('resize', stop, { signal });
    document.addEventListener('visibilitychange', stop, { signal });
    motion.addEventListener('change', stop, { signal });

    // Paint the live destination before starting WebGL or walking its DOM.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (!target.getClientRects().length) return stop();

        const design = designs[surface];
        for (const animation of target.getAnimations()) {
          if (animation instanceof CSSAnimation && ['account-window-enter', 'coder-panel-enter'].includes(animation.animationName)) {
            animation.finish();
          }
        }
        const decoration = getComputedStyle(target);
        const overlay = document.createElement('div');
        overlay.className = 'surface-wave';
        overlay.dataset.surfaceWave = surface;
        overlay.dataset.dwSkip = '';
        overlay.setAttribute('aria-hidden', 'true');
        overlay.inert = true;
        overlay.style.borderRadius = decoration.borderRadius;
        const layer = document.createElement('div');
        overlay.append(layer);
        target.append(overlay);
        host = overlay;

        const bounds = overlay.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return stop();
        const highPerformance = readPerformancePreference() === 'high';
        const maxScale = highPerformance ? 1 : .75;
        const pixelBudget = highPerformance ? 540_000 : 320_000;
        const resolution = Math.min(maxScale, Math.sqrt(pixelBudget / (bounds.width * bounds.height)));
        const { rect, pointer } = origin;
        const focus = pointer && { x: pointer.clientX - bounds.left, y: pointer.clientY - bounds.top };
        const source = {
          x: design.type === 'center' && focus ? focus.x - rect.width / 2 : rect.left - bounds.left,
          y: design.type === 'center' && focus ? focus.y - rect.height / 2 : rect.top - bounds.top,
          w: rect.width, h: rect.height,
        };
        const renderer = new WaveController(overlay, layer);
        controller = renderer;
        renderer.update({
          ...design,
          prewarm: false,
          live: false,
          resolution,
          waveStyle: {
            anticipation: .045, linger: .22, rimFade: .3, hairlineLinger: 0, hairlineFade: .24,
            particleLife: .36, ...design.waveStyle,
          },
          onFinish: stop,
          async capture({ width, height, scale, ignore }) {
            // Let the leading edge render before the snapshot starts.
            await new Promise<void>(resolve => {
              requestAnimationFrame(() => window.setTimeout(resolve, 0));
            });
            if (signal.aborted) return document.createElement('canvas');
            const result = await snapshot(target, {
              width, height, scale, background: decoration.backgroundColor,
              skip: element => ignore(element) || element.matches('iframe, video, dialog:not([open]), .home-dock, .home-dock-toggle'),
              force: element => element === target ? {
                position: 'absolute',
                left: `${-target.clientLeft}px`,
                top: `${-target.clientTop}px`,
                right: 'auto',
                bottom: 'auto',
                width: `${target.offsetWidth}px`,
                height: `${target.offsetHeight}px`,
                'box-sizing': 'border-box',
                'min-width': '0',
                'min-height': '0',
                'max-width': 'none',
                'max-height': 'none',
                margin: '0',
                transform: 'none',
                opacity: '1',
                visibility: 'visible',
                'border-radius': '0',
                'box-shadow': 'none',
              } : undefined,
            });
            return result.canvas;
          },
        });
        renderer.play({ source, focus });
        if (!renderer.debug.webgl) stop();
      });
    });
    return stop;
  }, [ref, surface, origin]);
}
