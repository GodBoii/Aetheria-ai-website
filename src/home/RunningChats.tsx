import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from '../account-api';
import { readRunningChats, type RunningChat } from '../workspace/running-chat-data';
import { useSurfaceWave, waveOrigin, type WaveOrigin } from '../workspace/useSurfaceWave';
import { HomeIcon } from './HomeIcon';
import './running-chats.css';

type Discovery = {
  chats: RunningChat[];
  status: 'loading' | 'ready' | 'error';
  refresh: () => void;
  currentId?: string;
  onOpen: (chat: RunningChat, focusTarget: HTMLButtonElement, origin?: WaveOrigin) => void;
};

const RunningChatsContext = createContext<Discovery | null>(null);

export function RunningChatsProvider({ request, currentId, onOpen, children }: {
  request: ApiRequest;
  currentId?: string;
  onOpen: Discovery['onOpen'];
  children: ReactNode;
}) {
  const [chats, setChats] = useState<RunningChat[]>([]);
  const [status, setStatus] = useState<Discovery['status']>('loading');
  const refresh = useRef<() => void>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    setChats([]);
    setStatus('loading');
    const { signal } = controller;
    let pending = false;
    let queued = false;
    let timer: number | undefined;
    async function load() {
      if (document.hidden || signal.aborted) return;
      if (pending) {
        queued = true;
        return;
      }
      window.clearTimeout(timer);
      pending = true;
      let interval = 10_000;
      try {
        const rows = readRunningChats(await request('/api/conversations/active', { signal }));
        if (signal.aborted) return;
        setChats(rows);
        setStatus('ready');
        interval = rows.length ? 4_000 : 15_000;
      } catch (error) {
        if (!signal.aborted) {
          if (error instanceof Error && 'status' in error && (error.status === 401 || error.status === 403)) setChats([]);
          setStatus('error');
        }
      } finally {
        pending = false;
        if (!signal.aborted) timer = window.setTimeout(load, queued ? 0 : interval);
        queued = false;
      }
    }
    function reload() { void load(); }
    refresh.current = reload;
    reload();
    document.addEventListener('visibilitychange', reload);
    window.addEventListener('focus', reload);
    window.addEventListener('online', reload);
    window.addEventListener('active-runs-changed', reload);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', reload);
      window.removeEventListener('focus', reload);
      window.removeEventListener('online', reload);
      window.removeEventListener('active-runs-changed', reload);
    };
  }, [request]);

  return (
    <RunningChatsContext.Provider value={{ chats, status, refresh: () => refresh.current?.(), currentId, onOpen }}>
      {children}
    </RunningChatsContext.Provider>
  );
}

function ChatStatus({ status }: Pick<RunningChat, 'status'>) {
  if (status === 'waiting_for_input') {
    return (
      <small className="running-chat-waiting">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 17V5h16v12h-7l-5 4v-4zM12 8v3m0 3v.1" /></svg>
        Needs your answer
      </small>
    );
  }
  return (
    <small>
      <span className="running-chat-activity" aria-hidden="true"><i /><i /><i /></span>
      Running
    </small>
  );
}

export function RunningChats({ enabled, onSelect }: { enabled: boolean; onSelect: () => void }) {
  const discovery = useContext(RunningChatsContext);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const leave = useRef<number>(undefined);
  const [origin, setOrigin] = useState<WaveOrigin>();
  const [mode, setMode] = useState<'closed' | 'hover' | 'pinned'>('closed');
  const open = enabled && mode !== 'closed';
  useSurfaceWave(panel, 'running-chats', open ? origin : undefined);

  useEffect(() => {
    if (!enabled) setMode('closed');
  }, [enabled]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setMode('closed');
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      trigger.current?.focus();
      setMode('closed');
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      window.clearTimeout(leave.current);
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  if (!discovery) return null;
  const { chats, status, refresh, currentId, onOpen } = discovery;
  return (
    <div className="running-chats" ref={root}
      onPointerEnter={event => { if (event.pointerType === 'mouse') window.clearTimeout(leave.current); }}
      onPointerLeave={event => {
        if (event.pointerType !== 'mouse' || mode !== 'hover') return;
        leave.current = window.setTimeout(() => {
          if (!root.current?.querySelector('.running-chats-panel :focus')) {
            setMode(current => current === 'hover' ? 'closed' : current);
          }
        }, 220);
      }}>
      <button className="home-icon-button running-chats-toggle" type="button" ref={trigger}
        aria-label="Running chats" aria-controls={panelId} aria-expanded={open}
        onPointerEnter={event => {
          if (event.pointerType !== 'mouse' || open) return;
          setOrigin(waveOrigin(event.currentTarget, event));
          setMode('hover');
          refresh();
        }}
        onClick={event => {
          setMode(mode === 'pinned' ? 'closed' : 'pinned');
          if (!open) {
            setOrigin(waveOrigin(event.currentTarget, event.detail ? event : undefined));
            refresh();
          }
        }}>
        <HomeIcon name="runningChats" />
        {chats.length > 0 && <span className="running-chats-count" aria-hidden="true">{chats.length > 99 ? '99+' : chats.length}</span>}
      </button>
      <section className="running-chats-panel" ref={panel} id={panelId} aria-label="Running chats" hidden={!open}>
        {status === 'loading' && <p role="status">Loading chats…</p>}
        {status === 'error' && <p role="status">Could not refresh running chats. {chats.length > 0 && 'Showing the last known status. '}<button type="button" onClick={refresh}>Retry</button></p>}
        {status === 'ready' && chats.length === 0 && <p role="status">No background task is running.</p>}
        {chats.length > 0 && <ul>{chats.map(chat => (
          <li key={chat.conversationId}>
            <button type="button" aria-current={currentId === chat.conversationId ? 'true' : undefined}
              onClick={event => {
                if (!trigger.current) return;
                const rowOrigin = waveOrigin(event.currentTarget, event.detail ? event : undefined);
                trigger.current.focus();
                setMode('closed');
                onOpen(chat, trigger.current, rowOrigin);
                onSelect();
              }}>
              <span>{chat.title}</span>
              <ChatStatus status={chat.status} />
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d={currentId === chat.conversationId ? 'm4 12 5 5L20 6' : 'm9 6 6 6-6 6'} />
              </svg>
            </button>
          </li>
        ))}</ul>}
      </section>
    </div>
  );
}
