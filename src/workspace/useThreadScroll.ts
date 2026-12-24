import { useLayoutEffect, useRef } from 'react';

export function useThreadScroll(visible: boolean, startAtBottom: boolean, latestId?: string, initialOrigin?: DOMRect) {
  const scroll = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const follow = useRef(startAtBottom);
  const origin = useRef(initialOrigin);
  const sentId = useRef<string>(undefined);

  function prepareSend(bounds: DOMRect) {
    origin.current = bounds;
  }

  useLayoutEffect(() => {
    const area = scroll.current;
    const content = thread.current;
    const bubble = content?.querySelector<HTMLElement>('[data-latest-prompt]');
    const turn = bubble?.parentElement;
    const from = origin.current;
    if (!visible || !latestId || !area || !content || !bubble || !turn || (!from && latestId !== sentId.current)) return;
    origin.current = undefined;
    sentId.current = latestId;

    // Reserve the space below a short reply so even the second prompt can reach the header.
    const reserveSpace = () => {
      const style = getComputedStyle(content);
      const inset = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
        + parseFloat(getComputedStyle(area).paddingBottom) + parseFloat(getComputedStyle(turn).marginBottom);
      turn.style.minHeight = Math.max(0, area.clientHeight - inset) + 'px';
    };
    turn.style.alignContent = 'start';
    reserveSpace();
    const resize = new ResizeObserver(reserveSpace);
    resize.observe(area);
    let animation: Animation | undefined;
    if (from) {
      follow.current = true;
      area.scrollTop = area.scrollHeight;
      if (from.width && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const rect = bubble.getBoundingClientRect();
        const x = from.left + 16 - rect.left;
        const y = from.top + 10 - rect.top;
        // A tall prompt may already start above the viewport after scrolling.
        const shortLift = rect.top < area.getBoundingClientRect().top || rect.height > from.height * 2 || y < 12;
        animation = bubble.animate([
          { transform: shortLift ? 'translateY(16px)' : `translate(${x}px, ${y}px) scale(.94)`, opacity: shortLift ? 0 : .35 },
          { transform: 'none', opacity: 1 },
        ], { duration: shortLift ? 180 : 320, easing: 'cubic-bezier(.22,.8,.28,1)' });
      }
    }
    return () => {
      resize.disconnect();
      animation?.cancel();
      turn.style.removeProperty('min-height');
      turn.style.removeProperty('align-content');
    };
  }, [visible, latestId]);

  useLayoutEffect(() => {
    const area = scroll.current;
    const content = thread.current;
    if (!visible || !area || !content) return;
    let lastTop = area.scrollTop;
    const trackPosition = () => {
      // A queued scroll event can arrive after another reply extended the thread.
      // Only movement back toward earlier messages should disengage follow mode.
      const top = area.scrollTop;
      if (!follow.current || top < lastTop) {
        follow.current = area.scrollHeight - area.clientHeight - top < 95;
      }
      lastTop = top;
    };
    // Observe after layout so token bursts, images and font loads share one scroll write.
    const observer = new ResizeObserver(() => {
      if (follow.current) {
        area.scrollTop = area.scrollHeight;
        lastTop = area.scrollTop;
      }
    });
    observer.observe(content);
    observer.observe(area);
    area.addEventListener('scroll', trackPosition, { passive: true });
    return () => {
      observer.disconnect();
      area.removeEventListener('scroll', trackPosition);
    };
  }, [visible]);

  function followLatest() {
    follow.current = true;
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }
  return { scroll, thread, followLatest, prepareSend };
}
