import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from '../account-api';
import { ReportChatStep, type ChatStep } from '../workspace/chat-step';
import { readRunningChats, type RunningChat } from '../workspace/running-chat-data';
import { useSurfaceWave, waveOrigin, type WaveOrigin } from '../workspace/useSurfaceWave';
import { HomeIcon } from './HomeIcon';
import './running-chats.css';

type Discovery = {
  chats: RunningChat[];
  steps: ReadonlyMap<string, { messageId: string; step: ChatStep }>;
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
  const [steps, setSteps] = useState<Discovery['steps']>(() => new Map());
  const reportStep = useCallback((conversationId: string, messageId: string, step?: ChatStep) => {
    if (!step) return;
    setSteps(previous => {
      const last = previous.get(conversationId);
      if (last?.messageId === messageId && last.step === step) return previous;
      return new Map(previous).set(conversationId, { messageId, step });
    });
  }, []);
  const refresh = useRef<() => void>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    setChats([]);
    setSteps(new Map());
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
        const active = new Set(rows.map(row => row.conversationId));
        setSteps(previous => new Map([...previous].filter(([id]) => active.has(id))));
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
    <RunningChatsContext.Provider value={{ chats, steps, status, refresh: () => refresh.current?.(), currentId, onOpen }}>
      <ReportChatStep.Provider value={reportStep}>{children}</ReportChatStep.Provider>
    </RunningChatsContext.Provider>
  );
}

const chatStates = {
  thinking: {
    label: 'Thinking',
    path: 'M12 6a4 4 0 0 0-8 0v1a4 4 0 0 0-1 7 4 4 0 0 0 2 5 3.7 3.7 0 0 0 7-1V6a4 4 0 0 1 8 0v1a4 4 0 0 1 1 7 4 4 0 0 1-2 5 3.7 3.7 0 0 1-7-1M4 7q3 0 3 3m13-3q-3 0-3 3M5 19q-1-4 3-5m11 5q1-4-3-5',
    detail: 'M9 6v1m6 4v1m-6 5v1',
  },
  looking: {
    label: 'Looking at the screen',
    path: 'M1 12Q12-5 23 12 12 29 1 12Z',
    detail: 'M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  },
  searching: { label: 'Searching the web', path: 'M16 16l5 5', detail: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0' },
  reading: { label: 'Reading a file', path: 'M5 2h10l4 4v16H5zM9 8h6M9 12h6M9 16h4', detail: 'M3 9h18' },
  writing: { label: 'Writing a reply', path: 'M3 21h16', detail: 'M5 17l4-1L21 4l-3-3L6 13zM15 4l3 3' },
  command: { label: 'Running a command', path: 'M3 6l6 6-6 6', detail: 'M12 18h8' },
  planning: { label: 'Making a plan', path: 'M10 5h11M10 12h11M10 19h11M3 12h2M3 19h2', detail: 'M2 5l2 2 3-4' },
};
const steps = {
  ...chatStates,
  reviewing: { ...chatStates.looking, label: 'Reviewing results' },
  browsing: { ...chatStates.looking, label: 'Browsing the web' },
  finding: { ...chatStates.searching, label: 'Searching files' },
  editing: { ...chatStates.writing, label: 'Editing a file' },
  testing: { ...chatStates.command, label: 'Running tests' },
  working: { ...chatStates.thinking, label: 'Using a tool' },
};

function ChatStatus({ chat, activity }: { chat: RunningChat; activity?: { messageId: string; step: ChatStep } }) {
  const { status } = chat;
  if (status === 'waiting_for_input') {
    return (
      <small className="running-chat-waiting">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 17V5h16v12h-7l-5 4v-4zM12 8v3m0 3v.1" /></svg>
        Needs your answer
      </small>
    );
  }
  const step = activity?.messageId === chat.messageId ? activity.step : 'thinking';
  const { path, detail, label } = steps[step];
  return (
    <small className="running-chat-activity" data-status={step}>
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d={path} /><path d={detail} /></svg>
      {label}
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
              <ChatStatus chat={chat} activity={discovery.steps.get(chat.conversationId)} />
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
