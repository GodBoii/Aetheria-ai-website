import { useLayoutEffect, useRef } from 'react';
import { guides, type Step, type Tour } from './catalog';
import './tour.css';

export function visibleSteps(tour: Tour, root: HTMLElement) {
  return guides[tour].steps.filter(step => targetFor(root, step));
}

function targetFor(root: HTMLElement, step: Step) {
  return Array.from(root.querySelectorAll<HTMLElement>(step.target)).find(node => {
    if (node.closest('[inert], [hidden]') || node.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false) return false;
    const rect = node.getBoundingClientRect();
    return rect.width && rect.height && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  });
}

function place(target: DOMRect, ring: HTMLElement, card: HTMLElement) {
  const width = card.offsetWidth;
  const height = Math.min(card.scrollHeight, innerHeight - 32);
  let limit = innerHeight - 32;
  const left = Math.max(3, target.left - 6);
  const top = Math.max(3, target.top - 6);
  const right = Math.min(innerWidth - 3, target.right + 6);
  const bottom = Math.min(innerHeight - 3, target.bottom + 6);
  const gap = 14;
  const maxX = innerWidth - width - 16;
  const maxY = innerHeight - height - 16;
  let x = left;
  let y = bottom + gap;
  if (left <= 6 && right + gap <= maxX && target.width < 100) {
    x = right + gap;
    y = top;
  } else if (innerWidth <= 520 && bottom + gap <= maxY) y = maxY;
  else if (y > maxY) {
    if (top - gap - height >= 16) y = top - gap - height;
    else {
      y = (top + bottom - height) / 2;
      if (right + gap <= maxX) x = right + gap;
      else if (left - gap - width >= 16) x = left - gap - width;
      else {
        const above = top > innerHeight - bottom;
        limit = Math.max(100, (above ? top : innerHeight - bottom) - gap - 16);
        y = above ? 16 : innerHeight - limit - 16;
      }
    }
  }
  Object.assign(ring.style, { left: left + 'px', top: top + 'px', width: right - left + 'px', height: bottom - top + 'px' });
  card.style.left = Math.max(16, Math.min(x, maxX)) + 'px';
  card.style.maxHeight = limit + 'px';
  card.style.top = Math.max(16, Math.min(y, innerHeight - Math.min(limit, height) - 16)) + 'px';
}

type Props = {
  tour: Tour;
  root: HTMLElement;
  steps: Step[];
  index: number;
  move: (index: number, steps: Step[]) => void;
  close: (result?: 'completed' | 'skipped' | 'deferred') => void;
};

export function Spotlight({ tour, root, steps, index, move, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const step = steps[index];
  const news = tour === 'news';
  const last = index === steps.length - 1;

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  useLayoutEffect(() => {
    primary.current?.focus({ preventScroll: true });
    card.current!.scrollTop = 0;
    let frame = 0;
    const panel = card.current!;
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(track);
    }
    function track() {
      const available = visibleSteps(tour, root);
      if (!root.isConnected || !available.length || !dialog.current?.contains(document.activeElement)) {
        close();
        return;
      }
      if (available.length !== steps.length || available.some((item, i) => item !== steps[i])) {
        const position = available.indexOf(step);
        move(position < 0 ? Math.min(index, available.length - 1) : position, available);
        return;
      }
      const target = targetFor(root, step);
      if (target) place(target.getBoundingClientRect(), ring.current!, panel);
    }
    const sizes = new ResizeObserver(schedule);
    sizes.observe(panel);
    sizes.observe(root);
    const target = targetFor(root, step);
    if (target) sizes.observe(target);
    const changes = new MutationObserver(schedule);
    changes.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['open', 'hidden', 'inert', 'data-phone-composer'] });
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);
    root.addEventListener('transitionend', schedule);
    root.addEventListener('animationend', schedule);
    track();
    return () => {
      changes.disconnect();
      sizes.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
      root.removeEventListener('transitionend', schedule);
      root.removeEventListener('animationend', schedule);
    };
  }, [step, steps, index, root, tour, close, move]);

  function advance() {
    if (last) close('completed');
    else move(index + 1, steps);
  }

  return <dialog ref={dialog} className="tour-layer" aria-label={guides[tour].title} aria-describedby="tour-copy"
    onCancel={event => { event.preventDefault(); close('skipped'); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'ArrowRight' && !last) advance();
      if (event.key === 'ArrowLeft' && index) move(index - 1, steps);
    }}>
    <div className="tour-ring" ref={ring} />
    <div className="tour-card" ref={card}>
      <div aria-live="polite" aria-atomic="true" id="tour-copy">
        <span>{news ? 'What’s new' : (index + 1) + ' / ' + steps.length}</span>
        <p>{step.copy}</p>
      </div>
      <div className="tour-actions">
        <button ref={primary} onClick={advance}>{news ? 'Show me' : last ? 'Finish' : 'Next'}</button>
        {index > 0 && <button onClick={() => move(index - 1, steps)}>Back</button>}
        {news && <button onClick={() => close('deferred')}>Maybe later</button>}
        <button onClick={() => close('skipped')}>Skip</button>
      </div>
    </div>
  </dialog>;
}
