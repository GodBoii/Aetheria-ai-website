import { Fragment, useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent } from 'react';
import type { ApiRequest } from '../account-api';
import { makeGlassReflection, makeRefractionMap } from '../refraction-map';
import { historyDate, historyError, parseHistoryPage, type HistoryPage, type HistorySession } from './history-data';
import { HistoryReader } from './HistoryReader';
import './history.css';

interface HistoryWindowProps {
  request: ApiRequest;
  theme: 'dark' | 'light';
  initialSessionId?: string;
  onClose: () => void;
  onUseContext?: (sessions: readonly { id: string; title: string }[]) => void;
  onHistoryChanged?: () => void;
}

type PageState =
  | { kind: 'loading'; page: HistoryPage | null }
  | { kind: 'error'; page: HistoryPage | null; message: string }
  | { kind: 'ready'; page: HistoryPage };

type EditAction = { kind: 'rename' | 'delete'; id: string; title: string };
const firstPage = { kind: 'loading', page: null } satisfies PageState;
const limit = 20;

const glassChannels = [
  { name: 'red', dispersion: 0.82, matrix: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0' },
  { name: 'green', dispersion: 1, matrix: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0' },
  { name: 'blue', dispersion: 1.21, matrix: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0' },
];

function createGlassMaps(width: number, height: number, radius: number, shoulder: number) {
  const refraction = makeRefractionMap(width, height, radius, shoulder);
  const reflection = makeGlassReflection(width, height, radius, shoulder);
  return refraction && reflection ? { refraction, reflection } : undefined;
}

type GlassMaps = NonNullable<ReturnType<typeof createGlassMaps>>;

function GlassFilter({ id, maps, scale }: { id: string; maps: GlassMaps; scale: number }) {
  return (
    <filter id={id} x="0" y="0" width="100%" height="100%" primitiveUnits="objectBoundingBox" colorInterpolationFilters="sRGB">
      <feImage href={maps.refraction} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="rim" />
      {glassChannels.map(({ name, dispersion, matrix }) => (
        <Fragment key={name}>
          <feDisplacementMap in="SourceGraphic" in2="rim" scale={scale * dispersion} xChannelSelector="R" yChannelSelector="G" />
          <feColorMatrix type="matrix" values={matrix} result={name} />
        </Fragment>
      ))}
      <feComposite in="red" in2="green" operator="arithmetic" k2="1" k3="1" result="redGreen" />
      <feComposite in="redGreen" in2="blue" operator="arithmetic" k2="1" k3="1" result="refracted" />
      <feImage href={maps.reflection} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="reflection" />
      <feComposite in="reflection" in2="refracted" operator="over" />
    </filter>
  );
}

function HistoryIcon({ name }: { name: 'search' | 'attachment' | 'tips' }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {name === 'search' && <path d="M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1.7 4.3 5 5" />}
      {name === 'attachment' && <path d="m21 11-8.3 8.3a5 5 0 0 1-7.1-7.1l9.2-9.2a3.3 3.3 0 0 1 4.7 4.7l-9 9a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" />}
      {name === 'tips' && <><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></>}
    </svg>
  );
}

function HistoryRow({ session, selected, onOpen, onToggle, onEdit }: {
  session: HistorySession;
  selected: boolean;
  onOpen: (id: string) => void;
  onToggle?: (id: string) => void;
  onEdit: (action: EditAction) => void;
}) {
  const menuId = useId();
  const clickDelay = useRef<number | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => () => window.clearTimeout(clickDelay.current), []);

  function open(event: MouseEvent<HTMLButtonElement>) {
    window.clearTimeout(clickDelay.current);
    if (!onToggle || event.detail === 0) {
      onOpen(session.id);
    } else if (event.detail === 1) {
      clickDelay.current = window.setTimeout(() => onOpen(session.id), 250);
    } else if (event.detail === 2) {
      onToggle(session.id);
    }
  }

  function edit(kind: EditAction['kind']) {
    menu.current?.hidePopover();
    onEdit({ kind, id: session.id, title: session.title });
  }

  return (
    <li className="history-row" data-selected={selected || undefined}>
      <button className="history-session" data-history-id={session.id} type="button" onClick={open}>
        <span className="history-session-title">
          <span>{session.title}</span>
          {session.hasAttachments && <span className="history-paperclip" title="Has attachments"><HistoryIcon name="attachment" /></span>}
        </span>
        <span className="history-session-meta">
          {session.createdAt && <time dateTime={session.createdAt.toISOString()}>{historyDate(session.createdAt)}</time>}
          {session.workspace && <span className="history-workspace-badge" data-workspace={session.workspace}>{session.workspace === 'coder' ? 'Coder' : 'Computer'}</span>}
          {session.project && <span>{session.project}</span>}
        </span>
      </button>
      <button ref={trigger} className="history-icon history-more" type="button" aria-label={`More options for ${session.title}`}
        popoverTarget={menuId} onClick={() => {
          const bounds = trigger.current?.getBoundingClientRect();
          if (!bounds || !menu.current) return;
          menu.current.style.insetInlineEnd = `${window.innerWidth - bounds.right}px`;
          menu.current.style.insetBlockStart = `${Math.max(4, Math.min(bounds.bottom + 4, window.innerHeight - 146))}px`;
        }}>⋮</button>
      <div className="history-row-menu" ref={menu} id={menuId} popover="auto" aria-label={`Actions for ${session.title}`}>
        <button type="button" onClick={() => edit('rename')}>Rename</button>
        <button type="button" onClick={() => edit('delete')}>Delete</button>
        {onToggle && <button type="button" onClick={() => {
          menu.current?.hidePopover();
          onToggle(session.id);
        }}>{selected ? 'Remove context' : 'Select for context'}</button>}
      </div>
    </li>
  );
}

function EditHistory({ action, request, onClose, onUpdated }: {
  action: EditAction;
  request: ApiRequest;
  onClose: () => void;
  onUpdated: (action: EditAction, title: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const titleId = useId();
  const renaming = action.kind === 'rename';

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    title.current?.select();
    return () => { element?.close(); abort.current?.abort(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (abort.current) return;
    const nextTitle = title.current?.value.trim() ?? '';
    if (renaming && !nextTitle) {
      setError('Enter a chat title.');
      title.current?.focus();
      return;
    }

    const controller = new AbortController();
    abort.current = controller;
    setPending(true);
    setError('');
    const path = `/api/sessions/${encodeURIComponent(action.id)}`;
    try {
      const signal = controller.signal;
      if (renaming) await request(`${path}/title`, { method: 'PUT', body: { title: nextTitle }, signal });
      else await request(path, { method: 'DELETE', signal });
      if (!signal.aborted) onUpdated(action, nextTitle);
    } catch (cause) {
      if (!controller.signal.aborted) setError(historyError(cause, renaming ? 'Could not rename this chat.' : 'Could not delete this chat.'));
    } finally {
      abort.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <dialog ref={dialog} className="history-edit" aria-labelledby={titleId} onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      if (!pending) onClose();
    }}>
      <form onSubmit={event => { void submit(event); }} aria-busy={pending}>
        <h3 id={titleId}>{renaming ? 'Rename chat' : 'Delete chat?'}</h3>
        {renaming ? (
          <>
            <label className="app-sr-only" htmlFor={`${titleId}-input`}>Chat title</label>
            <input id={`${titleId}-input`} ref={title} defaultValue={action.title} autoFocus maxLength={120} disabled={pending} />
          </>
        ) : <p>Delete “{action.title}” and its saved history? This action is permanent.</p>}
        {error && <p className="history-error" role="alert">{error}</p>}
        <div className="history-edit-actions">
          <button className="history-action" type="button" autoFocus={!renaming} disabled={pending} onClick={onClose}>Cancel</button>
          <button className="history-button" type="submit" disabled={pending} data-danger={!renaming || undefined}>
            {pending ? (renaming ? 'Saving…' : 'Deleting…') : (renaming ? 'Save' : 'Delete')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function HistoryWindow({ request, theme, onClose, onUseContext, onHistoryChanged, initialSessionId }: HistoryWindowProps) {
  const [pageState, setPageState] = useState<PageState>(firstPage);
  const [search, setSearch] = useState('');
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [reader, setReader] = useState(initialSessionId ?? null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [edit, setEdit] = useState<EditAction | null>(null);
  const [renamed, setRenamed] = useState<ReadonlyMap<string, string>>(() => new Map<string, string>());
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(() => new Set<string>());
  const dialog = useRef<HTMLDialogElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const searchFilter = `history-search-${useId()}`;
  const glassFilter = `history-glass-${useId()}`;
  const [glassMaps, setGlassMaps] = useState<{ control?: GlassMaps; pill?: GlassMaps }>();
  const isReader = Boolean(reader);
  const glassStyle: CSSProperties & Record<`--history-${string}-lens`, string | undefined> = {
    '--history-control-lens': glassMaps?.control && `url(#${glassFilter}-control)`,
    '--history-pill-lens': glassMaps?.pill && `url(#${glassFilter}-pill)`,
  };

  useEffect(() => {
    if (isReader && !glassMaps) setGlassMaps({
      control: createGlassMaps(64, 64, 32, 15),
      pill: createGlassMaps(288, 64, 32, 16),
    });
  }, [isReader, glassMaps]);
  const activeRequest = useRef<AbortController>(null);
  const lastReader = useRef<string | null>(initialSessionId ?? null);
  const page = pageState.page;

  const loadPage = useCallback(async (cursor: string | null) => {
    if (activeRequest.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    activeRequest.current = controller;
    setPageState(current => ({ kind: 'loading', page: current.page }));
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor) params.set('cursor', cursor);
    try {
      const result = parseHistoryPage(await request(`/api/sessions/page?${params}`, { signal }));
      if (signal.aborted) return;
      setPageState(current => {
        const previous = cursor ? current.page?.sessions ?? [] : [];
        const ids = new Set(previous.map(item => item.id));
        return { kind: 'ready', page: {
          sessions: [...previous, ...result.sessions.filter(item => !ids.has(item.id))],
          nextCursor: cursor === result.nextCursor ? null : result.nextCursor,
        } };
      });
    } catch (error) {
      if (!signal.aborted) setPageState(current => ({
        kind: 'error',
        page: current.page,
        message: historyError(error, 'Could not load your chats.'),
      }));
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null;
    }
  }, [request]);

  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    void loadPage(null);
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [loadPage]);

  useEffect(() => {
    if (reader) return;
    const button = lastReader.current && dialog.current?.querySelector<HTMLButtonElement>(
      `[data-history-id="${CSS.escape(lastReader.current)}"]`,
    );
    if (button) button.focus();
    else if (lastReader.current) searchTrigger.current?.focus();
  }, [reader]);

  useEffect(() => {
    if (searchExpanded && !reader) searchBox.current?.focus();
  }, [searchExpanded, reader]);

  const sessions = (page?.sessions ?? []).filter(item => !deleted.has(item.id)).map(item => {
    const title = renamed.get(item.id);
    return title ? { ...item, title } : item;
  });
  const selected = sessions.filter(item => selection.has(item.id));
  const term = search.trim().toLocaleLowerCase();
  const visibleSessions = sessions.filter(item => !term
    || item.title.toLocaleLowerCase().includes(term) || item.id.toLocaleLowerCase().includes(term)
    || item.project?.toLocaleLowerCase().includes(term));
  const activeSession = sessions.find(item => item.id === reader);

  function toggle(id: string) {
    setSelection(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function open(id: string) {
    lastReader.current = id;
    setReader(id);
  }

  function update(action: EditAction, title: string) {
    if (action.kind === 'rename') setRenamed(previous => new Map(previous).set(action.id, title));
    else {
      setDeleted(previous => new Set(previous).add(action.id));
      setSelection(previous => {
        const next = new Set(previous);
        next.delete(action.id);
        return next;
      });
      if (reader === action.id) setReader(null);
    }
    setEdit(null);
    onHistoryChanged?.();
  }

  function close(event: MouseEvent<HTMLDialogElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.target === event.currentTarget && event.clientX < rect.left) onClose();
  }

  return (
    <dialog ref={dialog} className="history-window" data-theme={theme} data-view={reader ? 'reader' : 'list'}
      style={glassStyle}
      aria-label={reader ? 'Conversation history' : 'Chats'} onClick={close}
      onCancel={event => {
        event.preventDefault();
        if (event.target !== event.currentTarget) return;
        if (reader) setReader(null);
        else onClose();
      }}>
      {reader ? <>
        <svg className="history-glass-filters" aria-hidden="true" width="0" height="0">
          <defs>
            {glassMaps?.control && <GlassFilter id={`${glassFilter}-control`} maps={glassMaps.control} scale={0.36} />}
            {glassMaps?.pill && <GlassFilter id={`${glassFilter}-pill`} maps={glassMaps.pill} scale={0.17} />}
          </defs>
        </svg>
        <HistoryReader key={reader} sessionId={reader} session={activeSession} titleOverride={renamed.get(reader)} request={request} theme={theme}
          onBack={() => setReader(null)}
          onRename={(id, title) => setEdit({ kind: 'rename', id, title })}
          onDelete={(id, title) => setEdit({ kind: 'delete', id, title })} />
      </> : (
        <>
          <header className="history-list-header">
            <div>
              <h2><button className="history-back" onClick={onClose} type="button" aria-label="Close Chats">
                <span aria-hidden="true">←</span><span>Chats</span>
              </button></h2>
              <details className="history-help">
                <summary aria-label="Help and tips"><HistoryIcon name="tips" /></summary>
                <div>
                  <p><strong>Using Chats</strong></p>
                  <p>Select a chat to view its history.</p>
                  {onUseContext && <p>Double-click a chat or choose “Select for context” to use it in a new conversation.</p>}
                </div>
              </details>
            </div>
            <div className="history-search" data-expanded={searchExpanded || undefined}>
              <svg aria-hidden="true" className="history-search-filter" width="0" height="0">
                <defs>
                  <filter id={searchFilter} x="-25%" y="-50%" width="150%" height="200%">
                    <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
                    <feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -10" result="goo" />
                    <feComposite in="SourceGraphic" in2="goo" operator="atop" />
                  </filter>
                </defs>
              </svg>
              <div className="history-search-shapes" aria-hidden="true" style={{ filter: `url(#${searchFilter})` }}><i /><i /></div>
              <button ref={searchTrigger} type="button" hidden={searchExpanded} aria-label="Search your chats" onClick={() => setSearchExpanded(true)}><HistoryIcon name="search" /><span>Search…</span></button>
              <span className="history-search-bubble" aria-hidden="true"><HistoryIcon name="search" /></span>
              <input ref={searchBox} hidden={!searchExpanded} type="search" placeholder="Search your chats..." aria-label="Search your chats"
                value={search} onChange={event => setSearch(event.target.value)} spellCheck={false}
                onBlur={() => { if (!search.trim()) setSearchExpanded(false); }}
                onKeyDown={event => {
                  if (event.key !== 'Escape') return;
                  event.preventDefault();
                  event.stopPropagation();
                  setSearch('');
                  setSearchExpanded(false);
                  requestAnimationFrame(() => searchTrigger.current?.focus());
                }} />
            </div>
          </header>
          <div className="history-list" aria-busy={pageState.kind === 'loading'} onScroll={event => {
            const node = event.currentTarget;
            if (pageState.kind === 'ready' && pageState.page.nextCursor && !term
              && node.scrollHeight - node.clientHeight - node.scrollTop < 72) void loadPage(pageState.page.nextCursor);
          }}>
            <ul>
              {visibleSessions.map(session => <HistoryRow session={session} key={session.id}
                selected={selection.has(session.id)} onOpen={open} onToggle={onUseContext && toggle} onEdit={setEdit} />)}
            </ul>
            {pageState.kind === 'loading' && <p className="history-state" role="status">{page ? 'Loading more…' : 'Loading chats…'}</p>}
            {pageState.kind === 'error' && (
              <div className="history-state" role="alert">
                <p>{pageState.message}</p>
                <button className="history-button" type="button" onClick={() => { void loadPage(page?.nextCursor ?? null); }}>Try again</button>
              </div>
            )}
            {pageState.kind === 'ready' && visibleSessions.length === 0 && (
              <p className="history-state">{term ? 'No matching chats.' : 'No sessions found.'}</p>
            )}
            {pageState.kind === 'ready' && pageState.page.nextCursor && (
              <button className="history-action history-load-more" type="button" onClick={() => { void loadPage(pageState.page.nextCursor); }}>Load more chats</button>
            )}
          </div>
          {onUseContext && selected.length > 0 && (
            <footer className="history-selection">
              <span>{selected.length} selected</span>
              <button type="button" className="history-button" onClick={() => onUseContext(selected.map(({ id, title }) => ({ id, title })))}>Use Selected</button>
              <button type="button" className="history-action" onClick={() => setSelection(new Set())}>Clear</button>
            </footer>
          )}
        </>
      )}
      {edit && <EditHistory action={edit} request={request} onClose={() => setEdit(null)} onUpdated={update} />}
    </dialog>
  );
}
