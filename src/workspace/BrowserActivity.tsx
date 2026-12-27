import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import type { BrowserSnapshot } from './useConversation';
import './browser-activity.css';

function useScreenshot(src: string) {
  const [loaded, setLoaded] = useState<{ src: string; image: string | null }>();

  useEffect(() => {
    if (!src || src.startsWith('data:')) return;
    const controller = new AbortController();
    let url: string | undefined;
    async function load() {
      try {
        const response = await fetch(src, {
          cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
        });
        if (!response.ok) throw new Error('Screenshot unavailable');
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setLoaded({ src, image: url });
      } catch {
        if (!controller.signal.aborted) setLoaded({ src, image: null });
      }
    }
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setLoaded(undefined);
    };
  }, [src]);

  return src.startsWith('data:') ? src : loaded?.src === src ? loaded.image : '';
}

// Desktop preview traces from Flaticon by SeyfDesigner, Mihimihi and meaicon respectively.
const shapes = {
  arrow: 'M2 5Q2 0 7 2L25 17Q28 21 23 21H17Q14 21 12 24L8 30Q3 33 3 28Z', // 8369108
  hand: 'M8.5 21V3.5a2.3 2.3 0 0 1 4.6 0V17v-5.5a2.3 2.3 0 0 1 4.6 0V17v-4.4a2.3 2.3 0 0 1 4.6 0V17v-4a2.3 2.3 0 0 1 4.6 0v13a6 6 0 0 1-6 6h-8q-5 0-7-4L1.5 20Q0 16 4 16Q5 16 6 18Z', // 11384221
  mouse: 'M5 10a9 9 0 0 1 18 0v13a9 9 0 0 1-18 0ZM11.5 7v4a2.5 2.5 0 0 0 5 0V7a2.5 2.5 0 0 0-5 0Z', // 16333741
};

function cursorReaction(action: string) {
  switch (action) {
    case 'Clicked': case 'Clicking': case 'Selected': case 'Dropped': case 'Dragged': return 'click';
    case 'Scrolled': case 'Scrolling': return 'scroll';
    case 'Typed': case 'Pressed key': return 'type';
    case 'Focused field': return 'focus';
    default: return 'page';
  }
}

function BrowserFrame({ image, number, frame, compact = false }: {
  image: string | null; number: number; frame: BrowserSnapshot; compact?: boolean;
}) {
  const [decoded, setDecoded] = useState<{ number: number; width: number; height: number }>();
  const ready = decoded?.number === number;
  const failed = image === null || (ready && !decoded.width);
  const aspectRatio = decoded?.width ? decoded.width / decoded.height : 16 / 9;
  const pointer = useRef<HTMLSpanElement>(null);
  const [arrival, setArrival] = useState<{ frame: BrowserSnapshot; number: number; confirmed: boolean }>();
  const [drag, setDrag] = useState<BrowserSnapshot>();
  const motion = frame.motion;
  const dragging = motion?.action === 'Dragging' && drag === frame;
  const action = dragging ? 'Dropped' : motion?.action ?? frame.action;
  const scroll = action === 'Scrolled' || action === 'Scrolling';
  const direction = motion?.action === 'Scrolling' ? motion.direction : frame.direction;
  const pixel = dragging ? motion.end : motion && 'start' in motion ? motion.start : undefined;
  let target = frame.cursor;
  if (pixel) {
    target = decoded && pixel.x < decoded.width && pixel.y < decoded.height
      ? { x: pixel.x / decoded.width, y: pixel.y / decoded.height } : undefined;
  }
  const located = Boolean(target);
  const { x, y } = scroll ? { x: .95, y: .5 } : target ?? { x: .06, y: .92 };

  // Wait for actual travel, including interrupted transitions. Reduced motion settles immediately.
  useLayoutEffect(() => {
    if (!ready || failed || !pointer.current) return;
    const node = pointer.current;
    node.style.left = `${x * 100}%`;
    node.style.top = `${y * 100}%`;
    let cancelled = false;
    let timer: number | undefined;
    function settle() {
      if (cancelled) return;
      setArrival(previous => {
        // A result screenshot can confirm an action already shown at tool start.
        const started = previous?.frame.motion?.action;
        const confirmed = previous?.number === number - 1 && !motion && (
          (started === 'Clicking' && action === 'Clicked') || (started === 'Scrolling' && scroll)
        );
        return { frame, number, confirmed };
      });
      if (motion?.action === 'Dragging' && !dragging && located) {
        timer = window.setTimeout(() => {
          setArrival(undefined);
          setDrag(frame);
        }, 140);
      }
    }
    const travel = node.getAnimations();
    if (travel.length) void Promise.allSettled(travel.map(animation => animation.finished)).then(settle);
    else settle();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [frame, number, ready, failed, dragging, located, motion, action, scroll, x, y]);

  const settled = ready && arrival?.frame === frame;
  const reaction = settled ? cursorReaction(action) : undefined;
  const hand = target && (reaction === 'click' || (action === 'Dragging' && settled) || dragging);
  const icon = reaction === 'scroll' ? 'mouse' : hand ? 'hand' : 'arrow';
  const label = settled ? action : dragging ? 'Dragging' : 'Moving';
  return <span className="browser-frame" style={compact ? undefined : { aspectRatio }}>
    {failed ? <span role="status">This screenshot is unavailable.</span>
      : !ready && <span role="status">Loading screenshot…</span>}
    {image && !failed && <img key={number} src={image} alt={`Browser screenshot ${number}`} draggable={false}
      onLoad={({ currentTarget }) => setDecoded({ number, width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
      onError={() => setDecoded({ number, width: 0, height: 0 })} />}
    <span className="browser-image-bounds" aria-hidden="true"
      style={{ width: `min(100%, ${100 * aspectRatio}cqh)`, height: `min(100%, ${100 / aspectRatio}cqw)` }}>
      <span className="browser-pointer" ref={pointer} data-left={x > .5} data-above={y > .65}
        data-parked={!target}>
        {ready && !failed && <span key={label} data-reaction={reaction} data-confirmed={settled && arrival.confirmed} data-direction={scroll ? direction : undefined}>
          <svg className="browser-glyph" data-icon={icon} viewBox="0 0 28 33" stroke="black"
            strokeLinecap="round" strokeLinejoin="round" strokeWidth={icon === 'hand' ? 1.5 : 2}>
            {icon === 'mouse' && <ellipse cx="14" cy="10" rx="6" ry="8" fill="white" />}
            <path d={shapes[icon]} fill={icon === 'mouse' ? 'black' : 'white'} fillRule="evenodd" />
          </svg>
          <span className="browser-pointer-label">✦ Aetheria{label && ' · ' + label}{settled && scroll && direction && ' ' + direction}</span>
        </span>}
      </span>
    </span>
  </span>;
}

export function BrowserActivity({ frames }: { frames: readonly BrowserSnapshot[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [foldedAt, setFoldedAt] = useState<number | null>(null);
  const expanded = foldedAt === null;
  const [selected, setSelected] = useState<number | null>(null);
  const latest = frames.length - 1;
  const index = selected ?? latest;
  const current = frames[latest];
  const previewIndex = Math.min(foldedAt ?? latest, latest);
  const liveImage = useScreenshot(frames[previewIndex].src);
  const pastImage = useScreenshot(open && selected !== null ? frames[index].src : '');

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!open || !panel) return;
    panel.showModal();
    return () => panel.close();
  }, [open]);

  function step(direction: number) {
    const next = Math.max(0, index + direction);
    setSelected(next >= latest ? null : next);
  }

  function close() {
    dialog.current?.close();
    setOpen(false);
    setSelected(null);
  }

  return <div className="reasoning-tool browser-activity">
    <div className="browser-preview">
      <button type="button" className="browser-summary" aria-expanded={expanded}
        aria-label={expanded ? 'Collapse browser preview' : 'Expand browser preview'}
        aria-description={[current.host, current.action || 'Live'].filter(Boolean).join(', ')}
        onClick={() => setFoldedAt(expanded ? latest : null)}>
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="8" cy="8" r="3" />
          <path d="M8 0C7.4 6 6 7.4 0 8C6 8.6 7.4 10 8 16C8.6 10 10 8.6 16 8C10 7.4 8.6 6 8 0Z" />
        </svg>
        <strong>Browser preview</strong>
        <span dir="ltr">{current.host || 'Cloud'}</span>
        <HomeIcon name="down" />
      </button>
      <div className="browser-fold" inert={!expanded}>
        <button type="button" className="browser-trigger" aria-label="View browser activity"
          title="View browser activity" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <BrowserFrame compact image={liveImage} frame={frames[previewIndex]} number={previewIndex + 1} />
          <HomeIcon name="viewer-expand" />
        </button>
      </div>
    </div>
    {open && <dialog className="browser-viewer" ref={dialog} aria-label="Browser activity"
      onCancel={close} onClick={event => {
        if (event.target === event.currentTarget) close();
      }} onKeyDown={event => {
        if (event.key === 'ArrowLeft') step(-1);
        if (event.key === 'ArrowRight') step(1);
      }}>
      <header>
        <HomeIcon name="computer" /> Browser activity
        {frames[index].action && <small>{frames[index].action}</small>}
        <button className="home-icon-button" type="button" aria-label="Close browser activity"
          onClick={close}><HomeIcon name="close" /></button>
      </header>
      <BrowserFrame image={selected === null ? liveImage : pastImage} frame={frames[index]} number={index + 1} />
      <div className="browser-controls">
        <button className="home-icon-button" type="button" aria-label="Previous screenshot"
          disabled={index === 0} onClick={() => step(-1)}><HomeIcon name="left" /></button>
        <span aria-live="polite">{index + 1} of {frames.length}</span>
        <button className="home-icon-button" type="button" aria-label="Next screenshot"
          disabled={index === latest} onClick={() => step(1)}><HomeIcon name="right" /></button>
        {selected === null ? <span className="browser-live">Live</span>
          : <button className="home-icon-button browser-live" type="button" onClick={() => {
              setSelected(null);
              dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
            }}>Go live</button>}
      </div>
    </dialog>}
  </div>;
}
