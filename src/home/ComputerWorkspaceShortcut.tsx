import { useEffect, useId, useRef, useState } from 'react';
import { DistortionWave } from 'distortion-waves';
import { HomeIcon } from './HomeIcon';
import './computer-workspace-shortcut.css';

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const waveStyle = {
  anticipation: 0.08,
  travel: 0.5,
  returnSpeed: 2.5,
  amplitude: 25,
  aberration: 0.65,
  rimStrength: 0.75,
  linger: 0.1,
  rimFade: 0.24,
  hairlineLinger: 0.04,
  hairlineFade: 0.24,
  particleCount: 0,
  particleLife: 0,
};

function LocalTime({ active }: { active: boolean }) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!active) return;
    let timer: number;
    function tick() {
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(tick, 60_000 - current.getTime() % 60_000);
    }
    tick();
    return () => window.clearTimeout(timer);
  }, [active]);

  return <time dateTime={now.toISOString()} aria-label={`Local time: ${timeFormat.format(now)}`}>{timeFormat.format(now)}</time>;
}

export function ComputerWorkspaceShortcut() {
  const id = useId();
  const shortcut = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const hoverTimer = useRef<number>(undefined);
  const [state, setState] = useState<'closed' | 'preview' | 'pinned'>('closed');
  const open = state !== 'closed';

  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  useEffect(() => {
    if (!open) return;
    const listeners = new AbortController();
    const options = { signal: listeners.signal };

    document.addEventListener('pointerdown', event => {
      if (event.target instanceof Node && !shortcut.current?.contains(event.target)) setState('closed');
    }, options);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      window.clearTimeout(hoverTimer.current);
      setState('closed');
      if (shortcut.current?.contains(document.activeElement)) {
        event.preventDefault();
        trigger.current?.focus();
      }
    }, options);
    return () => listeners.abort();
  }, [open]);

  return (
    <div className="home-computer-shortcut" ref={shortcut} onPointerEnter={event => {
      if (event.pointerType === 'mouse') {
        hoverTimer.current = window.setTimeout(() => {
          setState(current => current === 'closed' ? 'preview' : current);
        }, 90);
      }
    }} onPointerLeave={() => {
      window.clearTimeout(hoverTimer.current);
      if (document.activeElement !== trigger.current && shortcut.current?.contains(document.activeElement)) return;
      setState(current => current === 'preview' ? 'closed' : current);
    }} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setState('closed');
    }}>
      <button ref={trigger} className="home-icon-button" type="button" aria-label="Computer Workspace"
        aria-expanded={open} aria-controls={id} onClick={() => {
          window.clearTimeout(hoverTimer.current);
          setState(current => current === 'pinned' ? 'closed' : 'pinned');
        }}>
        <HomeIcon name="computer" />
      </button>
      <div className="home-computer-card" id={id} data-open={open} inert={!open}>
        <DistortionWave className="home-computer-wave" type="horizontal" source={trigger}
          revealed={open} palette="colorful" waveStyle={waveStyle} resolution={1.5}
          revealedContent={
            <div className="home-computer-face">
              <div className="home-computer-heading">
                <strong>Computer Workspace</strong>
                <LocalTime active={open} />
              </div>
              <p>Control your computer with Aetheria.</p>
            </div>
          }
          overlay={
            <a className="home-computer-download" href="https://aetheriaai.online/download" target="_blank" rel="noopener noreferrer">
              <HomeIcon name="file-download" />
              Get the desktop app
              <HomeIcon name="right" />
            </a>
          }>
          <div className="home-computer-backdrop" />
        </DistortionWave>
      </div>
    </div>
  );
}
