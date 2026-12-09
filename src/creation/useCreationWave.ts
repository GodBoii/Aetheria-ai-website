import { useEffect, type RefObject } from 'react';
import { defaultStyle, duration, WaveController } from 'distortion-waves';
import type { WaveOrigin } from '../workspace/useSurfaceWave';
import { creationDesktopQuery } from './useCreationDesktop';

export function useCreationWave(target: RefObject<HTMLElement | null>, origin?: WaveOrigin, closing = false) {
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    if (!target.current || !origin || document.hidden || motion.matches) return;
    const anchor = origin;
    const desktop = matchMedia(creationDesktopQuery).matches;
    const host = document.createElement('div');
    host.className = 'surface-wave creation-wave';
    if (desktop) {
      host.dataset.desktop = '';
      host.style.left = 'max(40px, 2.5vw)';
    }
    host.setAttribute('aria-hidden', 'true');
    host.inert = true;
    const layer = document.createElement('div');
    host.append(layer);
    target.current.append(host);
    const bounds = host.getBoundingClientRect();
    if (!bounds.width || !bounds.height) {
      host.remove();
      return;
    }

    const renderer = new WaveController(host, layer);
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let frame = 0;
    function stop() {
      if (signal.aborted) return;
      lifetime.abort();
      cancelAnimationFrame(frame);
      renderer.destroy();
      host.remove();
    }
    const type = closing || matchMedia('(max-width: 720px)').matches ? 'center' : 'horizontal';
    const style = { ...defaultStyle(type), anticipation: .02, travel: .28, particleCount: 0, rimStrength: 0 };
    const start = style.anticipation / duration(style);
    const end = (style.anticipation + style.travel * (desktop ? (closing ? .22 : .70) : (closing ? .42 : .80))) / duration(style);
    const { rect, pointer } = anchor;
    const composer = desktop && closing && [...document.querySelectorAll('.home-composer')].find(element => element.getClientRects().length);
    const destination = composer ? composer.getBoundingClientRect() : null;
    const source = destination
      ? { x: destination.x + destination.width / 2 - bounds.x - .5, y: destination.y + destination.height / 2 - bounds.y - .5, w: 1, h: 1 }
      : { x: rect.x - bounds.x, y: rect.y - bounds.y, w: rect.width, h: rect.height };
    const focus = pointer && !(desktop && closing) ? { x: pointer.clientX - bounds.x, y: pointer.clientY - bounds.y } : null;
    const options = { type, palette: 'colorful', source, focus, capture: false, live: false,
      prewarm: false, resolution: .35, waveStyle: style } satisfies Parameters<WaveController['update']>[0];
    let startedAt: number | undefined;

    function draw(now: number) {
      startedAt ??= now;
      const progress = (now - startedAt) / 280;
      if (progress >= 1) return stop();
      try {
        renderer.update({ ...options, scrub: start + (end - start) * (closing ? 1 - progress : progress) });
        if (!renderer.debug.webgl) return stop();
      } catch {
        return stop();
      }
      frame = requestAnimationFrame(draw);
    }
    window.addEventListener('resize', stop, { signal });
    document.addEventListener('pointerdown', stop, { signal });
    document.addEventListener('keydown', stop, { signal });
    document.addEventListener('visibilitychange', stop, { signal });
    motion.addEventListener('change', stop, { signal });
    frame = requestAnimationFrame(draw);
    return stop;
  }, [target, origin, closing]);
}
