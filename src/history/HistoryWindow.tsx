import { useCloudUpdate } from '../account/cloud-sync';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import type { ApiRequest } from '../account-api';
import { historyDate, historyError, parseHistoryPage, type HistoryPage, type HistorySession } from './history-data';
import { HistoryReader } from './HistoryReader';
import { ChatActions, ChatIcon } from './ChatActions';
import { Specialist } from '../workspace/Specialist';
import { OpenChat } from './chat-links';
import { HomeIcon } from '../home/HomeIcon';
import './history.css';

interface HistoryWindowProps {
  preferredWorkspace?: 'creation' | 'coder' | 'computer';
  request: ApiRequest;
  theme: 'dark' | 'light';
  initialSessionId?: string;
  resumeOpenChat?: (id: string) => boolean;
  onClose: () => void;
  onUseContext?: (sessions: readonly { id: string; title: string }[]) => void;
  onOpenCoder?: (id: string) => void;
  onOpenCreation?: (id: string) => void;
  onHistoryChanged?: () => void;
  onDeleted?: (id: string) => void;
}

type PageState =
  | { kind: 'loading'; page: HistoryPage | null }
  | { kind: 'error'; page: HistoryPage | null; message: string }
  | { kind: 'ready'; page: HistoryPage };

type EditAction = { kind: 'rename' | 'delete'; id: string; title: string };
const firstPage = { kind: 'loading', page: null } satisfies PageState;
const limit = 20;

function HistoryIcon({ name }: { name: 'search' | 'attachment' | 'tips' }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {name === 'search' && <path d="M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1.7 4.3 5 5" />}
      {name === 'attachment' && <path d="m21 11-8.3 8.3a5 5 0 0 1-7.1-7.1l9.2-9.2a3.3 3.3 0 0 1 4.7 4.7l-9 9a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" />}
      {name === 'tips' && <><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></>}
    </svg>
  );
}

function HistoryRow({ request, refresh, clickDelay, session, selected, onOpen, onToggle, onEdit }: {
  request: ApiRequest;
  refresh: () => void;
  clickDelay: { current: number | undefined };
  session: HistorySession;
  selected: boolean;
  onOpen: (id: string) => void;
  onToggle?: (id: string) => void;
  onEdit: (action: EditAction) => void;
}) {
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
    onEdit({ kind, id: session.id, title: session.title });
  }

  return (
    <li className="history-row" data-selected={selected || undefined}>
      <button className="history-session" data-history-id={session.id} type="button" onClick={open}>
        <span className="history-session-title">
          <span>{session.title}</span>
          {session.pinned && <span aria-label="Pinned" title="Pinned"><ChatIcon name="Pin" /></span>}
          {session.hasAttachments && <span className="history-paperclip" title="Has attachments"><HistoryIcon name="attachment" /></span>}
        </span>
        <span className="history-session-meta">
          {session.createdAt && <time dateTime={session.createdAt.toISOString()}>{historyDate(session.createdAt)}</time>}
          {session.workspace && <span className="history-workspace-badge" data-workspace={session.workspace}>
            <Specialist role={session.workspace} />
          </span>}
          {session.project && <span>{session.project}</span>}
        </span>
      </button>
      <ChatActions request={request} id={session.id} title={session.title} flags={session} onChange={refresh}>
        <button type="button" onClick={() => edit('rename')}><HomeIcon name="pencil" />Rename</button>
        {onToggle && <button type="button" onClick={() => onToggle(session.id)}>
          <HistoryIcon name="attachment" />{selected ? 'Remove context' : 'Select for context'}
        </button>}
        <button type="button" className="danger" onClick={() => edit('delete')}><HomeIcon name="trash" />Delete</button>
      </ChatActions>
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

function useLibrary(request: ApiRequest, view: 'recent' | 'archived', enabled: boolean, revision: number, term: string) {
  const [pageState, setPageState] = useState<PageState>(firstPage);
  const activeRequest = useRef<AbortController>(null);

  const loadPage = useCallback(async (cursor: string | null, syncing = false) => {
    if (activeRequest.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    activeRequest.current = controller;
    setPageState(current => ({ kind: 'loading', page: current.page }));
    const params = new URLSearchParams({ view, limit: String(limit) });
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
      if (syncing && !signal.aborted) throw error;
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null;
    }
  }, [request, view]);

  useCloudUpdate('chats', async () => {
    if (!enabled) return;
    activeRequest.current?.abort();
    activeRequest.current = null;
    await loadPage(null, true);
  });

  useEffect(() => {
    if (enabled) void loadPage(null);
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [loadPage, enabled, revision]);

  useEffect(() => {
    if (!term || !enabled || pageState.kind !== 'ready' || !pageState.page.nextCursor) return;
    const cursor = pageState.page.nextCursor;
    const timer = window.setTimeout(() => void loadPage(cursor), 150);
    return () => clearTimeout(timer);
  }, [term, enabled, pageState, loadPage]);

  return { pageState, loadPage };
}

export function HistoryWindow({ preferredWorkspace, request, theme, onClose, onUseContext, onOpenCoder, onOpenCreation, onHistoryChanged, onDeleted, initialSessionId, resumeOpenChat }: HistoryWindowProps) {
  const [expanded, setExpanded] = useState(false);
  const [revision, setRevision] = useState(0);

  const archiveId = useId();
  function refresh() {
    setRevision(value => value + 1);
    onHistoryChanged?.();
  }
  const [search, setSearch] = useState('');
  const [searchExpanded, setSearchExpanded] = useState(false);
  const clickDelay = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(clickDelay.current), []);
  const lastReader = useRef<string | null>(initialSessionId ?? null);
  const [reader, setReader] = useState(initialSessionId ?? null);
  const [selection, setSelection] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [edit, setEdit] = useState<EditAction | null>(null);
  const [renamed, setRenamed] = useState<ReadonlyMap<string, string>>(() => new Map<string, string>());
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(() => new Set<string>());
  const dialog = useRef<HTMLDialogElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const searchFilter = `history-search-${useId()}`;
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
    if (reader) return;
    const button = lastReader.current && dialog.current?.querySelector<HTMLButtonElement>(
      `[data-history-id="${CSS.escape(lastReader.current)}"]`,
    );
    if (button) button.focus();
    else if (lastReader.current) searchTrigger.current?.focus();
  }, [reader]);

  useEffect(() => {
    if (searchExpanded && !reader && !dialog.current?.querySelector('[data-history-id]:focus')) searchBox.current?.focus();
  }, [searchExpanded, reader]);

  const term = search.trim().normalize().toLocaleLowerCase();
  const recent = useLibrary(request, 'recent', true, revision, term);
  const archive = useLibrary(request, 'archived', expanded || Boolean(term), revision, term);
  const { pageState, loadPage } = recent;
  const sessions = [...(pageState.page?.sessions ?? []), ...(archive.pageState.page?.sessions ?? []).filter(item => item.archived)].filter(item => !deleted.has(item.id)).map(item => {
    const title = renamed.get(item.id);
    return title ? { ...item, title } : item;
  });
  const selected = Array.from(selection, ([id, title]) => ({ id, title: renamed.get(id) ?? title }));
  const visibleSessions = sessions.filter(item => !term
    || item.title.normalize().toLocaleLowerCase().includes(term) || item.id.normalize().toLocaleLowerCase().includes(term)
    || item.workspace?.includes(term)
    || item.project?.normalize().toLocaleLowerCase().includes(term));
  const activeSession = sessions.find(item => item.id === reader);

  function rows({ pageState, loadPage }: ReturnType<typeof useLibrary>, archived: boolean) {
    const page = pageState.page;
    const items = visibleSessions.filter(item => item.archived === archived);
    if (preferredWorkspace) items.sort((a, b) =>
      Number(b.workspace === preferredWorkspace) - Number(a.workspace === preferredWorkspace));
    return <>
      <ul>
        {items.map(session => <HistoryRow request={request} refresh={refresh} clickDelay={clickDelay} session={session} key={session.id}
          selected={selection.has(session.id)} onOpen={open} onToggle={onUseContext && toggle} onEdit={setEdit} />)}
      </ul>
      {pageState.kind === 'loading' && <p className="history-state" role="status">{page ? 'Loading more…' : 'Loading chats…'}</p>}
      {pageState.kind === 'error' && (
        <div className="history-state" role="alert">
          <p>{pageState.message}</p>
          <button className="history-button" type="button" onClick={() => { void loadPage(page?.nextCursor ?? null); }}>Try again</button>
        </div>
      )}
      {pageState.kind === 'ready' && !pageState.page.nextCursor && items.length === 0 && (!term || (!archived && !visibleSessions.length && archive.pageState.kind === 'ready')) && (
        <p className="history-state">{term ? 'No matching chats.' : archived ? 'No archived chats.' : 'No recent chats.'}</p>
      )}
      {pageState.kind === 'ready' && pageState.page.nextCursor && (
        <button className="history-action history-load-more" type="button" onClick={() => { void loadPage(pageState.page.nextCursor); }}>{archived ? 'Load more archived chats' : 'Load more chats'}</button>
      )}
    </>;
  }

  function toggle(id: string) {
    setSelection(previous => {
      const next = new Map(previous);
      if (next.has(id)) next.delete(id);
      else {
        const chat = sessions.find(item => item.id === id);
        if (chat) next.set(id, chat.title);
      }
      return next;
    });
  }

  function open(id: string) {
    if (reader === id) return;
    if (reader && dialog.current?.querySelector('.history-reply[data-has-draft]')
      && !window.confirm('Open this chat and discard your unsent reply?')) return;
    if (resumeOpenChat?.(id)) return;
    lastReader.current = id;
    setReader(id);
  }

  function update(action: EditAction, title: string) {
    if (action.kind === 'rename') setRenamed(previous => new Map(previous).set(action.id, title));
    else {
      onDeleted?.(action.id);
      setDeleted(previous => new Set(previous).add(action.id));
      setSelection(previous => {
        const next = new Map(previous);
        next.delete(action.id);
        return next;
      });
      if (reader === action.id) setReader(null);
    }
    setEdit(null);
    onHistoryChanged?.();
  }

  function leaveReader(closeWindow = false) {
    if (dialog.current?.querySelector('.history-reply[data-has-draft]')
      && !window.confirm('Leave this chat? Any unsent reply and attachments will be discarded.')) return;
    if (closeWindow) onClose();
    else setReader(null);
  }

  function close(event: MouseEvent<HTMLDialogElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.target === event.currentTarget && event.clientX < rect.left) leaveReader(true);
  }

  return (
    <dialog ref={dialog} className="history-window" data-theme={theme} data-view={reader ? 'reader' : 'list'}
      aria-label={reader ? 'Conversation history' : 'Chats'} onClick={close}
      onCancel={event => {
        event.preventDefault();
        if (event.target !== event.currentTarget) return;
        if (reader) leaveReader();
        else onClose();
      }}>
      {reader ? (
        <OpenChat.Provider value={open}>
          <HistoryReader onChange={refresh} key={reader} sessionId={reader} session={activeSession} titleOverride={renamed.get(reader)} request={request} theme={theme}
            onOpenCoder={onOpenCoder} onOpenCreation={onOpenCreation}
            onBack={() => leaveReader()}
            onRename={(id, title) => setEdit({ kind: 'rename', id, title })}
            onDelete={(id, title) => setEdit({ kind: 'delete', id, title })} />
        </OpenChat.Provider>
      ) : (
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
            {!term && <button type="button" className="chat-archive" aria-expanded={expanded} aria-controls={archiveId}
              onClick={() => setExpanded(value => !value)}>
              <ChatIcon name="Archive" /> Archive <ChatIcon name="Chevron" />
            </button>}
            <div className="chat-archive-panel" id={archiveId} inert={!expanded && !term}>
              <div>
                {term && visibleSessions.some(item => item.archived) && <strong>Archive</strong>}
                {rows(archive, true)}
              </div>
            </div>
            {rows(recent, false)}
          </div>
          {onUseContext && selected.length > 0 && (
            <footer className="history-selection">
              <span>{selected.length} selected</span>
              <button type="button" className="history-button" onClick={() => onUseContext(selected)}>Use Selected</button>
              <button type="button" className="history-action" onClick={() => setSelection(new Map())}>Clear</button>
            </footer>
          )}
        </>
      )}
      {edit && <EditHistory action={edit} request={request} onClose={() => setEdit(null)} onUpdated={update} />}
    </dialog>
  );
}
