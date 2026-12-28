import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from '../account-api';
import { deckAddress, DeckTooLarge, readDeck, type Presentation } from './presentation';
import type { DeckSession } from './presentation-viewer';
import './presentation.css';

const OpenDeck = createContext<((deck: Presentation) => void) | null>(null);

export function PresentationCard({ presentation }: { presentation: Presentation }) {
  const open = useContext(OpenDeck);
  return <button type="button" className="deck-pill" title={'Preview ' + presentation.filename}
    aria-haspopup="dialog" disabled={!open} onClick={() => open?.(presentation)}>
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="14" cy="12" r="9" fill="#db5835" />
      <path d="M14 3v9h9A9 9 0 0 0 14 3" fill="#ff9668" />
      <rect x="1" y="6" width="13" height="13" rx="2" fill="#b4361c" />
      <path d="M6 16V9h2a2 2 0 0 1 0 4H6" stroke="white" strokeWidth="1.6" />
    </svg>
    <span>{presentation.filename}</span>
  </button>;
}

type Settings = { request: ApiRequest; theme: 'light' | 'dark'; systemAccent: boolean };
type LoadState = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; message: string; url?: string };

export function PresentationProvider({ children, ...settings }: Settings & { children: ReactNode }) {
  const [deck, setDeck] = useState<Presentation>();
  return <OpenDeck.Provider value={setDeck}>
    {children}
    {deck && <DeckDialog {...settings} deck={deck} close={() => setDeck(undefined)} />}
  </OpenDeck.Provider>;
}

function download(name: string, href: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.click();
}

function save(name: string, bytes: Uint8Array) {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
  const url = URL.createObjectURL(blob);
  download(name, url);
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function DeckDialog({ deck, request, theme, systemAccent, close }: Settings & { deck: Presentation; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const session = useRef<DeckSession>({ dirty: false });
  const [expanded, expand] = useState(false);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [saving, setSaving] = useState(false);

  function dismiss() {
    if (!session.current.dirty || window.confirm('Discard unsaved presentation edits? Cancel to download your edited copy first.')) close();
  }

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    function warn(event: BeforeUnloadEvent) {
      if (session.current.dirty) event.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      element.close();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const current: DeckSession = { dirty: false };
    session.current = current;
    setState({ kind: 'loading' });
    let url = deck.url;
    async function download() {
      const fresh = () => deckAddress(deck, request, signal);
      if (!url || (retry && deck.id === undefined && deck.upload)) url = await fresh();
      try {
        return await readDeck(url, signal);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof DeckTooLarge || (deck.id === undefined && !deck.upload)) throw error;
        const renewed = await fresh();
        if (renewed === url) throw error;
        url = renewed;
        return readDeck(url, signal);
      }
    }
    async function load() {
      try {
        const [bytes, { openPresentation }] = await Promise.all([download(), import('./presentation-viewer')]);
        signal.throwIfAborted();
        await openPresentation({ container: container.current!, controls: controls.current!, bytes,
          filename: deck.filename, save, expand, signal, session: current });
        if (!signal.aborted) setState({ kind: 'ready' });
      } catch (error) {
        if (signal.aborted) return;
        controller.abort();
        const message = error instanceof DeckTooLarge ? error.message
          : url ? 'Could not preview this presentation. Try again or download it to open in PowerPoint.'
            : 'Could not find the presentation. Try again.';
        setState({ kind: 'error', message, url });
      }
    }
    void load();
    return () => controller.abort();
  }, [deck, request, retry]);

  async function exportDeck() {
    setSaving(true);
    try {
      if (state.kind === 'error' && state.url) {
        const url = deck.id === undefined && deck.upload
          ? await deckAddress(deck, request, new AbortController().signal) : state.url;
        return download(deck.filename, url);
      }
      await session.current.download?.();
    } catch {
      window.alert('Could not export your presentation. Try downloading again.');
    } finally {
      setSaving(false);
    }
  }

  return <dialog ref={dialog} className="deck-panel" data-expanded={expanded} data-theme={theme}
    data-system-accent={systemAccent} aria-label={deck.filename} onCancel={event => { event.preventDefault(); dismiss(); }}
    onKeyDown={event => event.stopPropagation()}>
    <header>
      <strong title={deck.filename}>{deck.filename}</strong>
      <div ref={controls} className="deck-actions" />
      <button type="button" title="Download PowerPoint" aria-label="Download PowerPoint"
        disabled={saving || state.kind === 'loading' || (state.kind === 'error' && !state.url)}
        onClick={() => void exportDeck()}>
        <svg viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></svg>
      </button>
      <button type="button" className="deck-expand" title={expanded ? 'Restore panel' : 'Expand presentation'}
        aria-label={expanded ? 'Restore panel' : 'Expand presentation'} onClick={() => expand(!expanded)}>
        <svg viewBox="0 0 24 24"><path d={expanded ? 'M9 3v6H3m18 6h-6v6M3 9l6-6m6 18 6-6' : 'M4 10V4h6m4 16h6v-6M4 4l6 6m4 4 6 6'} /></svg>
      </button>
      <button type="button" title="Close presentation" aria-label="Close presentation" onClick={dismiss}>
        <svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
    </header>
    {state.kind === 'loading' && <p role="status">Loading slides…</p>}
    {state.kind === 'error' && <div role="alert">{state.message} <button type="button" onClick={() => setRetry(value => value + 1)}>Try again</button></div>}
    <div className="deck-content" ref={container} />
  </dialog>;
}
