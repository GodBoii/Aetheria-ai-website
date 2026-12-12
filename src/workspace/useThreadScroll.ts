import { useLayoutEffect, useRef } from 'react';

export function useThreadScroll(visible: boolean, startAtBottom: boolean) {
  const scroll = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const follow = useRef(startAtBottom);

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
  return { scroll, thread, followLatest };
}
