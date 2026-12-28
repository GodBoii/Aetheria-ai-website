import { useEffect, type RefObject } from 'react';
import { WaveController } from 'distortion-waves';
import { readPerformancePreference } from '../performance-preference';

type PointerLocation = { clientX: number; clientY: number };
export type WaveOrigin = { rect: DOMRect; pointer?: PointerLocation };

export function waveOrigin(element: Element | null, pointer?: PointerLocation): WaveOrigin | undefined {
  const rect = element?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return;
  const inside = pointer && pointer.clientX >= rect.left && pointer.clientX <= rect.right
    && pointer.clientY >= rect.top && pointer.clientY <= rect.bottom;
  return { rect, pointer: inside ? { clientX: pointer.clientX, clientY: pointer.clientY } : undefined };
}

export function useRunningChatsWave(ref: RefObject<HTMLElement | null>, origin?: WaveOrigin) {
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

        const decoration = getComputedStyle(target);
        const overlay = document.createElement('div');
        overlay.className = 'surface-wave';
        overlay.dataset.surfaceWave = 'running-chats';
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
          x: rect.left - bounds.left,
          y: rect.top - bounds.top,
          w: rect.width, h: rect.height,
        };
        const renderer = new WaveController(overlay, layer);
        controller = renderer;
        renderer.update({
          type: 'horizontal', palette: 'sunset',
          prewarm: false,
          live: false,
          resolution,
          waveStyle: {
            anticipation: .045, linger: .22, rimFade: .3, hairlineLinger: 0, hairlineFade: .24,
            particleLife: .36, travel: .31, amplitude: 27, aberration: .7, particleCount: 14,
          },
          onFinish: stop,
          // Composite the wave over the live UI without cloning the workspace.
          capture: false,
        });
        renderer.play({ source, focus });
        if (!renderer.debug.webgl) stop();
      });
    });
    return stop;
  }, [ref, origin]);
}
