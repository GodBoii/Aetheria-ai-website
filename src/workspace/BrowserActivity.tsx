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

function cursorReaction(action: string) {
  switch (action) {
    case 'Clicked': return 'click';
    case 'Scrolled': return 'scroll';
    case 'Typed': case 'Pressed key': return 'type';
    case 'Focused field': return 'focus';
    default: return 'page';
  }
}

function BrowserFrame({ image, number, frame, compact = false }: {
  image: string | null; number: number; frame: BrowserSnapshot; compact?: boolean;
}) {
  const [decoded, setDecoded] = useState<{ number: number; ratio?: number }>();
  const ready = decoded?.number === number;
  const failed = image === null || (ready && !decoded.ratio);
  const aspectRatio = decoded?.ratio ?? 16 / 9;
  // Scroll and navigation events have no hit target. Park the pointer clear of the expand button.
  const { x, y } = frame.cursor ?? { x: .06, y: .92 };
  return <span className="browser-frame" style={compact ? undefined : { aspectRatio }}>
    {failed ? <span role="status">This screenshot is unavailable.</span>
      : !ready && <span role="status">Loading screenshot…</span>}
    {image && !failed && <img key={number} src={image} alt={`Browser screenshot ${number}`} draggable={false}
      onLoad={({ currentTarget }) => setDecoded({ number, ratio: currentTarget.naturalWidth / currentTarget.naturalHeight })}
      onError={() => setDecoded({ number })} />}
    <span className="browser-image-bounds" aria-hidden="true"
      style={{ width: `min(100%, ${100 * aspectRatio}cqh)`, height: `min(100%, ${100 / aspectRatio}cqw)` }}>
      <span className="browser-pointer" data-left={x > .5} data-above={y > .65}
        data-parked={!frame.cursor} style={{ left: `${x * 100}%`, top: `${y * 100}%` }}>
        <span key={number} data-reaction={ready && !failed ? cursorReaction(frame.action) : undefined}>
          <span className="browser-pointer-label">✦ Aetheria{frame.action && ' · ' + frame.action}</span>
        </span>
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
