import { useEffect, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { ContentFile } from '../workspace/ArtifactCard';
import { historyError, type HistoryFile } from './history-data';
import { contentPage, resolveContent } from './session-content';
import { ComposerAttachments } from '../workspace/ComposerAttachments';
import type { Turn } from '../workspace/useConversation';
import './session-content.css';

type Props = { request: ApiRequest; id: string; theme: 'light' | 'dark' };

function ContentRow({ file, id, request, theme }: Props & { file: HistoryFile }) {
  const [resolved, setResolved] = useState<HistoryFile>();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    void resolveContent(request, id, file, signal).then(item => {
      if (!signal.aborted) setResolved(item);
    }).catch(() => {
      if (!signal.aborted) setFailed(true);
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [loading, request, id, file]);
  if (file.deferredId && !file.artifactId && !resolved) return <>
    <strong>{file.name}</strong>
    <button type="button" disabled={loading} onClick={() => setLoading(true)}>
      {loading ? 'Loading…' : failed ? 'Retry loading links' : 'Show links'}
    </button>
  </>;
  return <ContentFile file={resolved ?? file} conversationId={id} request={request} theme={theme} />;
}

export function SessionContent(props: Props & { liveTurns?: readonly Turn[]; draftFiles?: readonly File[] }) {
  const { id, request } = props;
  const [terminal, setTerminal] = useState(false);
  const [page, setPage] = useState({ offset: 0, revision: 0 });
  const [items, setItems] = useState<HistoryFile[]>([]);
  const [next, setNext] = useState<number>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError('');
    void contentPage(request, id, page.offset, signal).then(result => {
      if (signal.aborted) return;
      setItems(previous => {
        const rows = page.offset ? [...previous, ...result.files] : result.files;
        return [...new Map(rows.map(file => [file.id, file])).values()];
      });
      setNext(result.next ?? undefined);
    }).catch(reason => {
      if (!signal.aborted) setError(historyError(reason, 'Unable to load conversation content.'));
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [request, id, page]);
  const visible = items.filter(file => file.id.startsWith('execution-') === terminal);
  // Socket events and local uploads can arrive before the session index catches up.
  const pending: HistoryFile[] = [];
  const uploads = [];
  if (!terminal && props.liveTurns) {
    const known = new Set(items.map(file => file.id));
    for (const turn of props.liveTurns) {
      const files = turn.files.filter(file => !items.some(row => row.messageId === turn.id && row.name === file.name));
      if (files.length) uploads.push(<ComposerAttachments key={turn.id} files={files} theme={props.theme} />);
      for (const media of turn.media) {
        const id = 'upload-' + (media.artifactId || media.src);
        if (known.has(id) || known.has('artifact-' + media.artifactId)) continue;
        known.add(id);
        pending.push({ id, name: media.title, generated: true, links: [{ label: 'Open file', href: media.src }] });
      }
      for (const file of turn.artifacts) {
        const id = 'artifact-' + file.id;
        if (known.has(id) || known.has('upload-' + file.id)) continue;
        known.add(id);
        pending.push({ id, artifactId: file.id, name: file.name, links: [] });
      }
    }
  }
  const local = !terminal && Boolean(uploads.length || props.draftFiles?.length || pending.length);
  return <div className="session-content">
    <div className="session-filters" role="group" aria-label="Content type">
      <button type="button" aria-pressed={!terminal} onClick={() => setTerminal(false)}>Files</button>
      <button type="button" aria-pressed={terminal} onClick={() => setTerminal(true)}>Terminal</button>
      <button type="button" disabled={loading} onClick={() => {
        setItems([]);
        setNext(undefined);
        setPage({ offset: 0, revision: page.revision + 1 });
      }}>Refresh</button>
    </div>
    {!terminal && props.draftFiles?.length ? <ComposerAttachments files={props.draftFiles} theme={props.theme} /> : null}
    {uploads}
    <ul className="conversation-files">{[...pending, ...visible].map(file => <li key={file.id}>
      <ContentRow {...props} file={file} />
    </li>)}</ul>
    {loading ? <p role="status">Loading content…</p> : error ? <p role="alert">{error}{' '}
      <button type="button" onClick={() => setPage({ ...page })}>Retry</button></p> : <>
      {local ? null : !items.length && next === undefined ? <p>No files or terminal outputs in this conversation.</p>
        : !visible.length && <p>No {terminal ? 'terminal outputs' : 'files'} {next ? 'in loaded results' : 'in this conversation'}.</p>}
      {next !== undefined && <button type="button" onClick={() => setPage({ ...page, offset: next })}>Load more content</button>}
    </>}
  </div>;
}
