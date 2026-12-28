import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useCloudUpdate } from '../cloud-sync';
import type { ApiRequest } from '../../account-api';
import { ServiceDialog, ServiceError, ServiceHeader, ServiceIcon } from './ServiceControls';
import { contentText, dateText, errorText, list, object, optionalText, useServiceData } from './service-data';

interface MemoryRow {
  id: string;
  memory: unknown;
  input: string;
  agent: string;
  team: string;
  topics: unknown;
  updated: string;
}

type Editor = { kind: 'create' } | { kind: 'edit'; row: MemoryRow };

function parseMemories(response: unknown): MemoryRow[] {
  return list(response, 'memories').flatMap(item => {
    const row = object(item);
    if (typeof row?.memory_id !== 'string') return [];
    return [{
      id: row.memory_id, memory: row.memory,
      input: optionalText(row.input) ?? '',
      agent: optionalText(row.agent_id) ?? '',
      team: optionalText(row.team_id) ?? '',
      topics: row.topics,
      updated: dateText(row.updated_at),
    }];
  });
}

function parseText(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function topicField(topics: unknown) {
  return Array.isArray(topics) && topics.every(topic => typeof topic === 'string')
    ? topics.join(', ') : contentText(topics).replace(/\n\s*/g, ' ');
}

function parseTopics(value: string): string | object | null {
  if (!value) return null;
  const decoded = parseText(value);
  if (decoded === null || typeof decoded === 'object') return decoded;
  if (typeof decoded === 'string') return decoded.includes(',') ? decoded.split(',').map(topic => topic.trim()).filter(Boolean) : decoded;
  return value;
}

function topicNames(value: unknown) {
  if (Array.isArray(value)) return [...new Set(value.filter((entry): entry is string => typeof entry === 'string'))];
  return typeof value === 'string' ? value.split(',').map(topic => topic.trim()).filter(Boolean) : [];
}

function MemoryForm({ editor, onSave, onCancel, pending }: {
  editor: Editor;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  pending: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const row = editor.kind === 'edit' ? editor.row : undefined;
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  return <form className="service-memory-form" onSubmit={onSave}>
    <label>Memory Content <span aria-hidden="true">*</span>
      <textarea required name="memory" defaultValue={contentText(row?.memory)} ref={input} spellCheck={false} rows={4} />
      <small>Enter JSON or plain text.</small>
    </label>
    <label>Source / Context <small>(Optional)</small>
      <input name="input" defaultValue={row?.input} placeholder="How this memory was captured" />
    </label>
    <div className="service-info-grid">
      <label>Agent ID <small>(Optional)</small><input name="agent" defaultValue={row?.agent} spellCheck={false} /></label>
      <label>Team ID <small>(Optional)</small><input name="team" defaultValue={row?.team} spellCheck={false} /></label>
    </div>
    <label>Topics <small>(Optional)</small>
      <input name="topics" defaultValue={topicField(row?.topics)} placeholder="preferences, profile, work" />
      <small>Separate topics with commas.</small>
    </label>
    <div className="service-actions">
      <button className="service-button service-primary" type="submit" disabled={pending}>{pending ? 'Saving…' : row ? 'Save Changes' : 'Add Memory'}</button>
      <button className="service-button" type="button" onClick={onCancel} disabled={pending}>Cancel</button>
    </div>
  </form>;
}

function MemoryCard({ row, pending, onEdit, onDelete }: {
  row: MemoryRow;
  pending: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const text = contentText(row.memory) || 'Memory';
  const topics = topicNames(row.topics);
  return <article className="service-card service-memory">
    <div className="service-memory-row">
      <button type="button" className="service-memory-summary" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)}>
        <ServiceIcon name="chevron" /><span>{text.length > 80 ? `${text.slice(0, 80)}…` : text}</span>
      </button>
      {row.updated && <span className="service-meta">{row.updated}</span>}
      <div className="service-actions">
        <button type="button" className="service-button service-icon-button" title="Edit memory" aria-label="Edit memory" onClick={onEdit} disabled={pending}><ServiceIcon name="edit" /></button>
        <button type="button" className="service-button service-icon-button service-danger" title="Delete memory" aria-label="Delete memory" onClick={onDelete} disabled={pending}><ServiceIcon name="trash" /></button>
      </div>
    </div>
    <div id={detailsId} className="service-memory-details" hidden={!expanded}>
      <dl className="service-info-grid">
        <div><dt>Memory ID</dt><dd>{row.id}</dd></div>
        <div><dt>Source</dt><dd>{row.input || '—'}</dd></div>
        <div><dt>Agent ID</dt><dd>{row.agent || '—'}</dd></div>
        <div><dt>Team ID</dt><dd>{row.team || '—'}</dd></div>
      </dl>
      <p className="service-meta">Memory Content</p>
      <pre className="service-text-preview">{text}</pre>
      <p className="service-meta">Topics</p>
      {topics.length ? <div className="service-tags">{topics.map(topic => <span key={topic}>{topic}</span>)}</div> :
        <p>{object(row.topics) ? contentText(row.topics) : 'No topics'}</p>}
    </div>
  </article>;
}

export function Memory({ request }: { request: ApiRequest }) {
  const load = useCallback(async (signal: AbortSignal) => parseMemories(await request('/api/memories', { signal })), [request]);
  const { state, refresh, replace } = useServiceData(load);
  useCloudUpdate('memory', value => replace(parseMemories({ ok: true, memories: value })));
  const [editor, setEditor] = useState<Editor>();
  const [remove, setRemove] = useState<MemoryRow>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const editToggle = useRef<HTMLButtonElement>(null);
  const editorId = useId();

  function closeEditor() {
    setEditor(undefined);
    editToggle.current?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending) return;
    const data = new FormData(event.currentTarget);
    const value = (key: string) => optionalText(data.get(key)) ?? '';
    const raw = String(data.get('memory') ?? '');
    if (!raw.trim()) {
      setNotice({ message: 'Memory content is required.', error: true });
      return;
    }
    const decoded = parseText(raw);
    const body = {
      ...(editor.kind === 'edit' && raw === contentText(editor.row.memory).replace(/\r\n?/g, '\n')
        ? {} : { memory: decoded === null ? raw : decoded }),
      input: value('input') || null,
      agent_id: value('agent') || null,
      team_id: value('team') || null,
      topics: editor.kind === 'edit' && data.get('topics') === topicField(editor.row.topics)
        ? editor.row.topics : parseTopics(value('topics')),
    };
    const path = editor.kind === 'edit' ? `/api/memories/${encodeURIComponent(editor.row.id)}` : '/api/memories';
    setPending(true);
    setNotice(undefined);
    try {
      const result = object(await request(path, { method: editor.kind === 'edit' ? 'PUT' : 'POST', body }));
      if (result?.ok !== true || !result.memory) throw new Error('Memory was not saved. Copy your draft before refreshing.');
      setNotice({ message: editor.kind === 'edit' ? 'Memory updated.' : 'Memory saved.' });
      closeEditor();
      refresh();
    } catch (error) {
      setNotice({ message: errorText(error), error: true });
    } finally {
      setPending(false);
    }
  }

  async function deleteMemory(row: MemoryRow) {
    setPending(true);
    setNotice(undefined);
    try {
      await request(`/api/memories/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
      if (editor?.kind === 'edit' && editor.row.id === row.id) setEditor(undefined);
      setRemove(undefined);
      setNotice({ message: 'Memory deleted.' });
      refresh();
    } catch (error) {
      setNotice({ message: errorText(error), error: true });
    } finally {
      setPending(false);
    }
  }

  return <>
    <ServiceHeader title="Memory" description="Personal memory stored in Supabase for personalized responses. Add or review what your agents remember."
      refresh={refresh} />
    <div className="service-card service-memory-editor">
      <button type="button" ref={editToggle} className="service-memory-summary" disabled={pending}
        aria-expanded={Boolean(editor)} aria-controls={editorId}
        onClick={() => { setNotice(undefined); setEditor(editor ? undefined : { kind: 'create' }); }}>
        <ServiceIcon name="plus" /><span>{editor?.kind === 'edit' ? 'Edit Memory' : 'Add Memory Manually'}</span><ServiceIcon name="chevron" />
      </button>
      <div id={editorId} hidden={!editor}>
        {editor && <MemoryForm key={editor.kind === 'edit' ? editor.row.id : 'create'} editor={editor}
          pending={pending} onSave={event => { void save(event); }} onCancel={closeEditor} />}
      </div>
    </div>
    {notice && !remove && <p className="service-notice" data-error={notice.error || undefined} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    {state.kind === 'loading' && <p className="service-empty" role="status">Loading memories…</p>}
    {state.kind === 'error' && <ServiceError message={state.message} retry={refresh} />}
    {state.kind === 'ready' && (state.value.length ? (
      <div className="service-list">{state.value.map(row => <MemoryCard key={row.id} row={row} pending={pending}
        onEdit={() => { setNotice(undefined); setEditor({ kind: 'edit', row }); }} onDelete={() => { setNotice(undefined); setRemove(row); }} />)}</div>
    ) : <p className="service-empty">No memories found. Add one manually or let the agent capture it automatically.</p>)}
    {remove && <ServiceDialog title="Delete Memory?" onClose={() => { if (!pending) setRemove(undefined); }}>
      <p>This will permanently delete the saved memory from your account.</p>
      {notice?.error && <p role="alert" className="service-notice" data-error="true">{notice.message}</p>}
      <div className="service-actions service-dialog-actions">
        <button className="service-button" type="button" disabled={pending} onClick={() => setRemove(undefined)}>Cancel</button>
        <button className="service-button service-danger" type="button" disabled={pending}
          onClick={() => { void deleteMemory(remove); }}>{pending ? 'Deleting…' : 'Delete Memory'}</button>
      </div>
    </ServiceDialog>}
  </>;
}
