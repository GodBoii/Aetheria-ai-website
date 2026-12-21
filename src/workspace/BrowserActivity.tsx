import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import './browser-activity.css';

function BrowserFrame({ src, number }: { src: string; number: number }) {
  const [image, setImage] = useState<string | null>(src.startsWith('data:') ? src : '');
  const [aspectRatio, setAspectRatio] = useState<number>();

  useEffect(() => {
    if (src.startsWith('data:')) return;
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
        setImage(url);
      } catch {
        if (!controller.signal.aborted) setImage(null);
      }
    }
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);

  return <div className="browser-frame" style={{ aspectRatio }}>
    {image === null ? <span role="status">This screenshot is unavailable.</span>
      : !aspectRatio && <span role="status">Loading screenshot…</span>}
    {image && <img src={image} alt={`Browser screenshot ${number}`} draggable={false}
      onLoad={({ currentTarget }) => setAspectRatio(currentTarget.naturalWidth / currentTarget.naturalHeight)}
      onError={() => setImage(null)} />}
  </div>;
}

export function BrowserActivity({ frames }: { frames: readonly string[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const latest = frames.length - 1;
  const index = selected ?? latest;
  const src = frames[index];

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
  }

  return <div className="browser-activity">
    <button type="button" className="home-icon-button browser-trigger" aria-label="View browser activity"
      title="View browser activity" aria-haspopup="dialog" onClick={() => { setSelected(null); setOpen(true); }}>
      <HomeIcon name="computer" />
    </button>
    {open && src && <dialog className="browser-viewer" ref={dialog} aria-label="Browser activity"
      onCancel={close} onClick={event => {
        if (event.target === event.currentTarget) close();
      }} onKeyDown={event => {
        if (event.key === 'ArrowLeft') step(-1);
        if (event.key === 'ArrowRight') step(1);
      }}>
      <header>
        <HomeIcon name="computer" /> Browser activity
        <button className="home-icon-button" type="button" aria-label="Close browser activity"
          onClick={close}><HomeIcon name="close" /></button>
      </header>
      <BrowserFrame key={index} src={src} number={index + 1} />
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
