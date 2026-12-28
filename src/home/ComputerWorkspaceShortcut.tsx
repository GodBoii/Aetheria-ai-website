import { useEffect, useId, useRef, useState } from 'react';
import { ComputerWorkspaceArtwork } from './ComputerWorkspaceArtwork';
import { HomeIcon } from './HomeIcon';
import './computer-workspace-shortcut.css';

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
        <div className="home-computer-frame">
          <ComputerWorkspaceArtwork />
          <a className="home-computer-download"
            href="https://aetheriaai.online/download" target="_blank" rel="noopener noreferrer">
            <strong>Computer Workspace</strong>
            <span className="home-computer-download-label">
              <HomeIcon name="download" />
              Get app
            </span>
          </a>
        </div>
      </div>
    </div>
  );
}
