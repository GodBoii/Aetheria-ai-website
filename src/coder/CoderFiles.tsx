import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { errorText, object, optionalText, sizeText, useServiceData } from '../account/services/service-data';
import { loadFileRows, makeTree, readFile, type FileContent, type Source, type TreeNode } from './coder-model';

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
  laptop: 'M5 5h14v11H5zm-2 11h18v3H3z',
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

function TreeItems({ nodes, activePath, onPick }: {
  nodes: Map<string, TreeNode>;
  activePath?: string;
  onPick: (path: string) => void;
}) {
  const entries = Array.from(nodes.values()).sort((a, b) =>
    Number(b.directory) - Number(a.directory) || a.label.localeCompare(b.label, undefined, { numeric: true }));
  return <ul className="coder-tree">
    {entries.map(node => <li key={node.path}>
      {node.directory ? <details className="coder-tree-folder">
        <summary className="coder-tree-row" title={node.path}>
          <CoderIcon name="chevron" /><CoderIcon name="folder" /><span>{node.label}</span>
        </summary>
        <TreeItems nodes={node.children} activePath={activePath} onPick={onPick} />
      </details> : <button type="button" className="coder-tree-row coder-tree-file" title={node.path}
        aria-pressed={activePath === node.path} onClick={() => onPick(node.path)}>
        <CoderIcon name="file" /><span>{node.label}</span>
      </button>}
    </li>)}
  </ul>;
}

export function FileTree({ source, request, selected, onPick, revision }: {
  source: Source;
  request: ApiRequest;
  selected?: string;
  onPick: (path: string) => void;
  revision: number;
}) {
  const targetedSource = useMemo(() => ({ source, revision }), [source, revision]);
  const load = useCallback((signal: AbortSignal) => loadFileRows(targetedSource.source, request, signal), [request, targetedSource]);
  const { state, refresh } = useServiceData(load);
  const tree = useMemo(() => state.kind === 'ready' ? makeTree(state.value) : new Map<string, TreeNode>(), [state]);
  if (state.kind === 'loading') return <p className="coder-empty" role="status">Loading files…</p>;
  if (state.kind === 'error') return <CoderError message={state.message} retry={refresh} />;
  if (!tree.size) return <p className="coder-empty">{source.kind === 'cloud'
    ? 'No files yet. Ask the coder agent to inspect, create, or edit something first.'
    : 'No files found.'}</p>;
  return <TreeItems nodes={tree} activePath={selected} onPick={onPick} />;
}

interface EditorProps {
  source: Source;
  path: string;
  file: FileContent;
  request: ApiRequest;
  onDirty: (dirty: boolean) => void;
  onUseFile: (file: { path: string; content: string }) => void;
  onDesign: (file: { path: string; content: string }) => void;
}

function Editor({ source, path, file, request, onDirty, onUseFile, onDesign }: EditorProps) {
  const [savedText, setSavedText] = useState(file.content);
  const [content, setContent] = useState(file.content);
  const [revision, setRevision] = useState(file.revision);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const saveRequest = useRef<AbortController | null>(null);
  const canEdit = source.kind === 'cloud' && Boolean(revision) && !file.truncated && !file.binary;

  useEffect(() => () => saveRequest.current?.abort(), []);

  async function save() {
    if (source.kind !== 'cloud' || !revision || saveRequest.current || content === savedText) return;
    const controller = new AbortController();
    saveRequest.current = controller;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = object(await request('/api/project/workspace/save-file', { method: 'POST', signal: controller.signal, body: {
        conversation_id: source.conversationId, path, content, expected_revision: revision,
      } }));
      if (controller.signal.aborted) return;
      const nextRevision = optionalText(result?.content_revision);
      if (result?.success !== true || !nextRevision) throw new Error('The server did not confirm the file was saved.');
      setRevision(nextRevision);
      setSavedText(content);
      setNotice({ message: optionalText(result.checkpoint_error) ?? 'File saved.' });
      onDirty(false);
    } catch (error) {
      if (!controller.signal.aborted) setNotice({ message: errorText(error), error: true });
    } finally {
      saveRequest.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function download() {
    const local = source.kind === 'local' ? source.files.files.get(path) : undefined;
    const blob = local ?? new Blob([savedText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = path.split('/').at(-1) ?? 'file.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  return <>
    <div className="coder-preview-controls">
      {canEdit && (editing ? <>
        <button type="button" className="coder-button coder-primary" onClick={() => { void save(); }} disabled={busy || content === savedText}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="coder-button" disabled={busy} onClick={() => {
          if (content !== savedText && !window.confirm('Discard unsaved changes to this file?')) return;
          setContent(savedText); setEditing(false); onDirty(false);
        }}>Close editor</button>
      </> : <button type="button" className="coder-button" onClick={() => setEditing(true)}>Edit file</button>)}
      {(!file.binary || source.kind === 'local') && (!file.truncated || source.kind === 'local') && <button type="button" className="coder-button" onClick={download}>
        <CoderIcon name="download" />Download
      </button>}
      {!file.binary && !file.truncated && <button type="button" className="coder-button" onClick={() => onUseFile({ path, content: savedText })}>
        <CoderIcon name="chat" />Use in chat
      </button>}
      {!file.binary && !file.truncated && /\.html?$/i.test(path) && <button type="button" className="coder-button" onClick={() => onDesign({ path, content: savedText })}>
        <CoderIcon name="preview" />Preview and edit design
      </button>}
    </div>
    {file.truncated && <p className="coder-status">This preview was truncated.</p>}
    {notice && <p className="coder-status" data-error={notice.error || undefined} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    {file.binary ? <p className="coder-empty">Binary file · {sizeText(file.bytes)}</p> : editing ? (
      <textarea className="coder-editor" aria-label={`Edit ${path}`} value={content} disabled={busy} spellCheck={false}
        onChange={event => { setContent(event.target.value); onDirty(event.target.value !== savedText); }} />
    ) : <pre className="coder-code"><code>{savedText}</code></pre>}
  </>;
}

export function FilePreview({ source, path, request, onDirty, onUseFile, onDesign }: Omit<EditorProps, 'file'>) {
  const load = useCallback((signal: AbortSignal) => readFile(source, path, request, signal), [path, request, source]);
  const { state, refresh } = useServiceData(load);
  if (state.kind === 'loading') return <p className="coder-empty" role="status">Loading {path}…</p>;
  if (state.kind === 'error') return <CoderError message={state.message} retry={refresh} />;
  return <Editor source={source} path={path} file={state.value} request={request} onDirty={onDirty} onUseFile={onUseFile} onDesign={onDesign} />;
}
