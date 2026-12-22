import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { errorText, sizeText, useServiceData } from '../account/services/service-data';
import { loadFileRows, makeTree, readFile, saveCloudFile, syncCloud, type CloudCursor, type FileContent, type FileRow, type Source, type TreeNode } from './coder-model';
import { OutputPreview, previewLanguage } from '../workspace/OutputPreview';
import { watchWorkspace } from '../workspace/transport';

const glyphs = {
  file: 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6',
  folder: 'M3 5h6l2 3h10v11H3z',
  folderOpen: 'M3 18V5h6l2 3h10v2M3 19l3-8h16l-3 8z',
  chevron: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  close: 'm5 5 14 14m0-14L5 19',
  exit: 'M9 4H4v16h5M9 12h12m-5-5 5 5-5 5',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6',
  cloud: 'M6 18h12a4 4 0 0 0 .84-7.9A6.4 6.4 0 0 0 6 9.6 4.2 4.2 0 0 0 6 18Z',
  design: 'M3 21 6 8l8-3 5 5-3 8-13 3Zm0 0 7-7m4-9 3-3 5 5-3 3M13 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  refresh: 'M20 7v5h-5M4 17v-5h5M6 8a7 7 0 0 1 12-1l2 3M4 14l2 3a7 7 0 0 0 12-1',
  source: 'M6 5v12m0-12a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 16a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm11-11a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 0c0 4-4 5-11 5',
  preview: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  chat: 'M20 6H4v12h3v3l5-3h8zM7 10h10M7 14h6',
  download: 'M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4',
  external: 'M14 4h6v6m0-6-8 8m7 0v8H4V5h8',
};

export function CoderIcon({ name }: { name: keyof typeof glyphs }) {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[name]} /></svg>;
}

export function CoderError({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="coder-empty" role="alert">
    <p>{message}</p>
    {retry && <button type="button" className="coder-button" onClick={retry}>Retry</button>}
  </div>;
}

function navigateTree(event: React.KeyboardEvent<HTMLUListElement>) {
  if (!(event.target instanceof HTMLElement) || event.altKey || event.ctrlKey || event.metaKey) return;
  const row = event.target.closest<HTMLElement>('.coder-tree-row');
  if (!row) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('.coder-tree-row')].filter(item => item.getClientRects().length);
  const index = rows.indexOf(row);
  const folder = row.parentElement instanceof HTMLDetailsElement ? row.parentElement : undefined;
  let target: HTMLElement | undefined | null;
  switch (event.key) {
    case 'ArrowDown': target = rows[index + 1]; break;
    case 'ArrowUp': target = rows[index - 1]; break;
    case 'Home': target = rows[0]; break;
    case 'End': target = rows.at(-1); break;
    case 'ArrowRight':
      if (folder?.open) target = folder.querySelector<HTMLElement>(':scope > ul .coder-tree-row');
      else if (folder) folder.open = true;
      break;
    case 'ArrowLeft':
      if (folder?.open) folder.open = false;
      else target = row.closest('li')?.parentElement?.closest('details')?.querySelector('summary');
      break;
    default: return;
  }
  event.preventDefault();
  target?.focus();
}

function TreeItems({ nodes, activePath, onPick, nested }: {
  nested?: boolean;
  nodes: Map<string, TreeNode>;
  activePath?: string;
  onPick: (path: string) => void;
}) {
  const entries = Array.from(nodes.values()).sort((a, b) =>
    Number(b.directory) - Number(a.directory) || a.label.localeCompare(b.label, undefined, { numeric: true }));
  return <ul className="coder-tree" onKeyDown={nested ? undefined : navigateTree}>
    {entries.map(node => <li key={node.path}>
      {node.directory ? <details className="coder-tree-folder">
        <summary className="coder-tree-row" title={node.path}>
          <CoderIcon name="chevron" /><CoderIcon name="folder" /><span>{node.label}</span>
        </summary>
        <TreeItems nested nodes={node.children} activePath={activePath} onPick={onPick} />
      </details> : <button type="button" className="coder-tree-row coder-tree-file" title={node.path}
        aria-pressed={activePath === node.path} onClick={() => onPick(node.path)}>
        <CoderIcon name="file" /><span>{node.label}</span>
      </button>}
    </li>)}
  </ul>;
}

interface TreeProps {
  source: Source;
  request: ApiRequest;
  selected?: string;
  onPick: (path: string) => void;
  revision: number;
  onFileChanged: (removed: boolean) => void;
}

function CloudTree({ conversationId, request, selected, onPick, revision, onFileChanged }: Omit<TreeProps, 'source'> & { conversationId: string }) {
  const [tree, setTree] = useState<Map<string, TreeNode>>();
  const [error, setError] = useState<string>();
  const [offline, setOffline] = useState(false);
  const [retry, setRetry] = useState(0);
  const cursor = useRef<CloudCursor>(undefined);
  const rows = useRef(new Map<string, FileRow>());
  const notify = useEffectEvent((next: Awaited<ReturnType<typeof syncCloud>>) => {
    if (selected && (!next.delta || next.removed.includes(selected) || next.files.some(row => row.path === selected))) {
      onFileChanged(!rows.current.has(selected));
    }
  });
  const sync = useRef<() => void>(undefined);
  useEffect(() => {
    let timer: number | undefined;
    const stop = watchWorkspace(conversationId, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => sync.current?.(), 160);
    }, setOffline);
    return () => { window.clearTimeout(timer); stop(); };
  }, [conversationId, retry]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let running = false;
    let queued = false;
    async function refresh() {
      if (running) { queued = true; return; }
      running = true;
      try {
        const next = await syncCloud(conversationId, request, signal, cursor.current);
        if (signal.aborted) return;
        const index = rows.current;
        let rebuild = !next.delta;
        if (!next.delta) index.clear();
        for (const path of next.removed) if (index.delete(path)) rebuild = true;
        for (const row of next.files) {
          if (index.get(row.path)?.directory !== row.directory) rebuild = true;
          index.set(row.path, row);
        }
        if (rebuild) setTree(makeTree(index.values()));
        if (cursor.current) notify(next);
        cursor.current = { sandbox: next.sandbox, cursor: next.cursor };
        setError(undefined);
      } catch (cause) {
        if (!signal.aborted) setError(errorText(cause));
      } finally {
        running = false;
        if (queued && !signal.aborted) { queued = false; void refresh(); }
      }
    }
    sync.current = refresh;
    void refresh();
    return () => { controller.abort(); sync.current = undefined; };
  }, [conversationId, request, revision, retry]);

  return <>
    {error && <CoderError message={error} retry={() => setRetry(value => value + 1)} />}
    {offline && !error && <p className="coder-status" role="status">Live updates offline. Use Refresh files to check for changes.</p>}
    {!tree && !error && <p className="coder-empty" role="status">Loading files…</p>}
    {tree && (tree.size ? <TreeItems nodes={tree} activePath={selected} onPick={onPick} />
      : <p className="coder-empty">No files yet. Ask the coder agent to inspect, create, or edit something first.</p>)}
  </>;
}

export function FileTree({ source, ...props }: TreeProps) {
  if (source.kind === 'cloud') return <CloudTree key={source.conversationId} conversationId={source.conversationId} {...props} />;
  return <StaticTree source={source} {...props} />;
}

function StaticTree({ source, request, selected, onPick, revision }: TreeProps) {
  const targetedSource = useMemo(() => ({ source, revision }), [source, revision]);
  const load = useCallback((signal: AbortSignal) => loadFileRows(targetedSource.source, request, signal), [request, targetedSource]);
  const { state, refresh } = useServiceData(load);
  const tree = useMemo(() => state.kind === 'ready' ? makeTree(state.value) : new Map<string, TreeNode>(), [state]);
  if (state.kind === 'loading') return <p className="coder-empty" role="status">Loading files…</p>;
  if (state.kind === 'error') return <CoderError message={state.message} retry={refresh} />;
  if (!tree.size) return <p className="coder-empty">No files found.</p>;
  return <TreeItems nodes={tree} activePath={selected} onPick={onPick} />;
}

function SourceCode({ text, language }: { text: string; language: string }) {
  const [result, setResult] = useState<{ text: string; html: string }>();
  useEffect(() => {
    if (!language || text.length > 256 * 1024) return;
    let active = true;
    void import('highlight.js/lib/common').then(({ default: hljs }) => {
      if (active && hljs.getLanguage(language)) {
        setResult({ text, html: hljs.highlight(text, { language, ignoreIllegals: true }).value });
      }
    }).catch(() => { if (active) setResult(undefined); });
    return () => { active = false; };
  }, [language, text]);
  return <pre className="coder-code" tabIndex={0}>{result?.text === text
    ? <code dangerouslySetInnerHTML={{ __html: result.html }} /> : <code>{text}</code>}</pre>;
}

interface EditorProps {
  source: Source;
  path: string;
  file: FileContent;
  request: ApiRequest;
  onDirty: (dirty: boolean) => void;
  onUseFile: (file: { path: string; content: string }) => void;
}

function Editor({ source, path, file, request, onDirty, onUseFile, editing, setEditing }: EditorProps & {
  editing: boolean; setEditing: (value: boolean) => void;
}) {
  const normalized = file.content.replaceAll('\r\n', '\n');
  const serialize = (value: string) => file.content.includes('\r\n') ? value.replaceAll('\n', '\r\n') : value;
  const [savedText, setSavedText] = useState(normalized);
  const [content, setContent] = useState(normalized);
  const [revision, setRevision] = useState(file.revision);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const saveRequest = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState(false);
  const extension = path.split('.').at(-1)?.toLowerCase() ?? '';
  const kind = !file.truncated && !file.binary && previewLanguage(extension);
  const language = /^(mjs|cjs|jsx)$/.test(extension) ? 'js' : extension === 'tsx' ? 'ts' : extension;
  const canEdit = source.kind === 'cloud' && Boolean(revision) && !file.truncated && !file.binary;

  useEffect(() => () => saveRequest.current?.abort(), []);

  async function save(next = content) {
    if (source.kind !== 'cloud' || !revision || saveRequest.current || next === savedText) return;
    const controller = new AbortController();
    saveRequest.current = controller;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await saveCloudFile(request, source.conversationId, path, serialize(next), revision, controller.signal);
      if (controller.signal.aborted) return;
      setRevision(result.revision);
      setSavedText(next);
      setContent(next);
      setNotice({ message: result.warning ?? 'File saved.' });
      onDirty(false);
      return true;
    } catch (error) {
      if (!controller.signal.aborted) setNotice({ message: errorText(error), error: true });
    } finally {
      saveRequest.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function download() {
    const blob = file.base64 !== undefined && content === normalized
      ? new Blob([Uint8Array.from(atob(file.base64), char => char.charCodeAt(0))])
      : new Blob([serialize(content)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = path.split('/').at(-1) ?? 'file.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }


  return <>
    <div className="coder-preview-controls">
      {kind && !editing && <button type="button" className="coder-button" aria-pressed={preview}
        onClick={() => setPreview(!preview)}>{preview ? 'View source' : 'Preview file'}</button>}
      {canEdit && (editing ? <>
        <button type="button" className="coder-button coder-primary" onClick={() => { void save(); }} disabled={busy || content === savedText}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="coder-button" disabled={busy} onClick={() => {
          if (content !== savedText && !window.confirm('Discard unsaved changes to this file?')) return;
          setContent(savedText); setEditing(false); onDirty(false);
        }}>Close editor</button>
      </> : <button type="button" className="coder-button" onClick={() => setEditing(true)}>Edit file</button>)}
      {(file.base64 !== undefined || (!file.binary && !file.truncated)) && <button type="button" className="coder-button" onClick={download}>
        <CoderIcon name="download" />{content === savedText ? 'Download' : 'Download draft'}
      </button>}
      {!file.binary && !file.truncated && <button type="button" className="coder-button" onClick={() => onUseFile({ path, content: savedText })}>
        <CoderIcon name="chat" />Use in chat
      </button>}
    </div>
    {file.truncated && <p className="coder-status">This preview was truncated.</p>}
    {notice && <p className="coder-status" data-error={notice.error || undefined} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    {file.binary ? <p className="coder-empty">Binary file · {sizeText(file.bytes)}</p> : editing ? (
      <textarea className="coder-editor" aria-label={`Edit ${path}`} value={content} disabled={busy} spellCheck={false}
        onChange={event => { setContent(event.target.value); onDirty(event.target.value !== savedText); }} />
    ) : preview && kind ? <OutputPreview kind={kind} source={savedText} title={path} />
      : <SourceCode text={savedText} language={language} />}
  </>;
}

export function FilePreview({ change, ...props }: Omit<EditorProps, 'file'> & { change?: { version: number; removed: boolean } }) {
  const [locked, setLocked] = useState<number>();
  const version = change?.version ?? 0;
  if (locked === undefined && change?.removed) return <p className="coder-empty" role="status">This file was removed from the cloud workspace.</p>;
  return <>
    {locked !== undefined && version !== locked && <p className="coder-status" role="status">
      {change?.removed ? 'File removed in Cloud.' : 'Cloud files refreshed.'} Your edits are preserved. Saving checks for conflicts.
    </p>}
    <PreviewContent key={locked ?? version} {...props} editing={locked !== undefined}
      setEditing={value => setLocked(value ? version : undefined)} />
  </>;
}

function PreviewContent(props: Omit<EditorProps, 'file'> & { editing: boolean; setEditing: (value: boolean) => void }) {
  const { source, path, request } = props;
  const load = useCallback((signal: AbortSignal) => readFile(source, path, request, signal), [path, request, source]);
  const { state, refresh } = useServiceData(load);
  if (state.kind === 'loading') return <p className="coder-empty" role="status">Loading {path}…</p>;
  if (state.kind === 'error') return <CoderError message={state.message} retry={refresh} />;
  return <Editor {...props} file={state.value} />;
}
