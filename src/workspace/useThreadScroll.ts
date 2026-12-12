import { useLayoutEffect, useRef } from 'react';

export function useThreadScroll(visible: boolean, startAtBottom: boolean) {
  const scroll = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const follow = useRef(startAtBottom);

  useLayoutEffect(() => {
    const area = scroll.current;
    const content = thread.current;
    if (!visible || !area || !content) return;
    function trackPosition() {
      if (area) follow.current = area.scrollHeight - area.clientHeight - area.scrollTop < 95;
    }
    // Observe after layout so token bursts, images and font loads share one scroll write.
    const observer = new ResizeObserver(() => {
      if (follow.current) area.scrollTop = area.scrollHeight;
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
