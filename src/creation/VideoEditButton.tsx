import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ApiRequest } from '../account-api';
import { supabase } from '../auth/session';
import { HomeIcon } from '../home/HomeIcon';
import { videoDownloadUrl } from './creation-data';
import './video-dialog.css';

// Hold the review layout steady until the editor closes, including during device rotation.
export const VideoEditingContext = createContext<((editing: boolean) => void) | null>(null);

type Source = { id: string; name: string } & (
  | { kind: 'local'; file: File; conversationId: string }
  | { kind: 'upload'; url: string; conversationId?: string }
  | { kind: 'artifact' }
);

async function loadVideo(source: Source, request: ApiRequest, signal: AbortSignal): Promise<Blob> {
  if (source.kind === 'local') return source.file;
  let address: string;
  if (source.kind === 'artifact') {
    const payload = await request('/api/sandbox/artifacts/' + encodeURIComponent(source.id), { signal });
    const artifact = payload && typeof payload === 'object' && 'artifact' in payload && payload.artifact;
    if (!artifact || typeof artifact !== 'object' || !('download_url' in artifact)
      || typeof artifact.download_url !== 'string') throw Error('Video download unavailable.');
    address = artifact.download_url;
  } else address = source.url;
  async function download(url: string) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw Error('Invalid video address.');
    return fetch(parsed, { credentials: 'omit', signal });
  }
  let response = await download(address);
  if (!response.ok && source.kind === 'upload' && source.conversationId) {
    const content = await request('/api/sessions/' + encodeURIComponent(source.conversationId) + '/content', { signal });
    response = await download(videoDownloadUrl(content, source.id));
  }
  if (!response.ok) throw Error('Could not download this video. Reopen the chat to refresh its link.');
  return response.blob();
}

async function save(name: string, blob: Blob) {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(anchor.href), 60000);
  return true;
}

function EditorDialog({ source, request, back, close }: {
  source: Source; request: ApiRequest; back: string; close: () => void;
}) {
  const setEditing = useContext(VideoEditingContext);
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    if (ready) host.current?.focus({ preventScroll: true });
  }, [ready]);
  const [attempt, setAttempt] = useState(0);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    setEditing?.(true);
    return () => { element?.close(); setEditing?.(false); };
  }, [setEditing]);
  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function open(element: HTMLElement) {
      const [{ mountEditor }, blob, session] = await Promise.all([
        import('./editor/video-editor.mjs'), loadVideo(source, request, signal), supabase.auth.getSession(),
        import('./editor/video-editor.css'),
      ]);
      signal.throwIfAborted();
      const userId = session.data.session?.user.id;
      if (!userId) throw Error('Sign in again to edit this video.');
      // draftStore adds the content hash. Local attachment IDs last only until reattachment.
      const scope = JSON.stringify(source.kind === 'local' ? [userId, 'local-chat', source.conversationId] : [userId, source.kind, source.id]);
      await mountEditor(element, { blob, scope, name: source.name, signal, request, save });
      if (!signal.aborted) setReady(true);
    }
    void open(root).catch(reason => {
      if (signal.aborted) return;
      controller.abort();
      setError(reason instanceof Error ? reason.message : 'Could not open this video.');
    });
    return () => controller.abort();
  }, [source, request, attempt]);

  return createPortal(<dialog ref={dialog} className="video-edit-dialog" aria-label="Video editor"
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}>
    <header>
      <button type="button" onClick={close}>← {back}</button>
      <strong>{source.name}</strong>
    </header>
    {!ready && (error ? <div role="alert">{error}
      <button type="button" onClick={() => { setError(''); setAttempt(n => n + 1); }}>Try again</button>
    </div> : <div role="status">Preparing video…</div>)}
    <div key={attempt} ref={host} className="video-editor" hidden={!ready} aria-label="Editing workspace" />
  </dialog>, document.body);
}

export function VideoEditButton({ source, request, onOpen, back = 'Back' }: {
  source: Source; request: ApiRequest; onOpen?: () => void; back?: string;
}) {
  // Keep the selected file stable if the chat receives a new signed URL while editing.
  const [editing, setEditing] = useState<Source>();
  return <>
    <button type="button" className="video-edit-launch" aria-haspopup="dialog"
      onClick={() => { onOpen?.(); setEditing(source); }}><HomeIcon name="film" /> Edit video</button>
    {editing && <EditorDialog source={editing} request={request} back={back} close={() => setEditing(undefined)} />}
  </>;
}

export function ChatVideo({ id, title, url, conversationId, request, className = 'canvas-playback' }: {
  id?: string; title: string; url: string; conversationId: string; request: ApiRequest; className?: string;
}) {
  const player = useRef<HTMLVideoElement>(null);
  return <>
    <video ref={player} className={className} src={url} controls playsInline preload="metadata" aria-label={title} />
    {id && <VideoEditButton request={request} onOpen={() => player.current?.pause()}
      source={{ kind: 'upload', id, name: title, url, conversationId }} />}
  </>;
}
