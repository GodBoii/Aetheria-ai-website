import { VideoEditButton } from '../creation/VideoEditButton';
import { isVideo } from './attachment-files';
import { useEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';
import { HomeIcon } from '../home/HomeIcon';

import { AttachmentPreview } from './ComposerAttachments';
import { PresentationCard } from './PresentationCard';
import type { Turn } from './useConversation';
import type { HistoryFile } from '../history/history-data';
import { uploadedPresentation } from './presentation';

export function ContentFile({ file, request, theme, conversationId }: { conversationId: string; file: HistoryFile; request: ApiRequest; theme: 'dark' | 'light' }) {
  if (file.artifactId) return <ArtifactCard file={{ id: file.artifactId, name: file.name, mimeType: file.mimeType }} request={request} theme={theme} />;
  const video = file.id.startsWith('upload-') && isVideo({ name: file.name, type: file.mimeType ?? '' })
    && file.links.find(link => link.label === 'Open file' && link.href.startsWith('https://'));
  const url = uploadedPresentation(file);
  if (url) return <PresentationCard presentation={{ filename: file.name, url, upload: { conversationId, fileId: file.id } }} />;
  return <>
    <strong>{file.name}</strong>
    {video && <VideoEditButton request={request} source={{ kind: 'upload', id: file.id.slice(7),
      name: file.name, url: video.href, conversationId }} />}
    {file.links.length ? file.links.map(link =>
      <a key={link.label} href={link.href} target="_blank" rel="noreferrer">{link.label}</a>
    ) : <small>No preview available</small>}
  </>;
}

export function TurnFiles({ turn, request, theme }: {
  turn: Pick<Turn, 'artifacts' | 'answer' | 'presentations'>;
  request: ApiRequest;
  theme: 'light' | 'dark';
}) {
  const linked = new Set(Array.from(turn.answer.matchAll(/#(?:deck|file)=([\da-f-]{36})/gi), match => match[1]));
  const decks = turn.presentations.filter(deck => deck.id !== undefined ? !linked.has(deck.id) : !turn.answer.includes(deck.url));
  const files = turn.artifacts.filter(file => !/\.pptx$/i.test(file.name)
    || (!linked.has(file.id) && !decks.some(deck => deck.id === file.id)));
  return <>
    {files.map(file => <ArtifactCard key={file.id} file={file} request={request} theme={theme} />)}
    {decks.map(deck => <PresentationCard key={deck.id ?? deck.url} presentation={deck} />)}
  </>;
}

export function ArtifactCard({ file, request, theme }: { file: { id: string; name: string; mimeType?: string }; request: ApiRequest; theme: 'dark' | 'light' }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<File>();
  const controller = useRef<AbortController>(null);
  useEffect(() => {
    if (!controller.current) setLoading(false);
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, []);
  async function open(mode: 'preview' | 'download') {
    if (controller.current) return;
    const pending = new AbortController();
    controller.current = pending;
    setLoading(true);
    setError('');
    try {
      const payload = await request('/api/sandbox/artifacts/' + encodeURIComponent(file.id), { signal: pending.signal });
      const artifact = isRecord(payload) ? payload.artifact : null;
      if (!isRecord(artifact) || typeof artifact.download_url !== 'string') throw new Error('Download unavailable.');
      const url = new URL(artifact.download_url);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid download address.');
      const response = await fetch(url.href, { credentials: 'omit', signal: pending.signal });
      if (!response.ok || !response.body) throw new Error('Artifact unavailable.');
      if (mode === 'preview') {
        const chunks: ArrayBuffer[] = [];
        let size = 0;
        const reader = response.body.getReader();
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 20 * 1024 * 1024) {
            await reader.cancel();
            setError('Preview supports files up to 20 MB. Download this file to open it.');
            return;
          }
          chunks.push(new Uint8Array(value).buffer);
        }
        setPreview(new File(chunks, file.name, { type: response.headers.get('content-type')?.split(';')[0] }));
        return;
      }
      const link = document.createElement('a');
      const download = URL.createObjectURL(await response.blob());
      link.href = download;
      window.setTimeout(() => URL.revokeObjectURL(download), 30_000);
      link.download = file.name;
      link.rel = 'noopener noreferrer';
      link.click();
    } catch { if (!pending.signal.aborted) setError('Could not open this artifact. Try again.'); }
    finally {
      if (controller.current === pending) {
        controller.current = null;
        setLoading(false);
      }
    }
  }
  if (/\.pptx$/i.test(file.name)) return <PresentationCard presentation={{ id: file.id, filename: file.name }} />;
  return <div className="conversation-artifact"><HomeIcon name="archive" /><strong>{file.name}</strong>
    {isVideo({ name: file.name, type: file.mimeType ?? '' }) && <VideoEditButton request={request}
      source={{ kind: 'artifact', id: file.id, name: file.name }} />}
    <button type="button" disabled={loading} onClick={() => void open('preview')}>Preview</button>
    <button type="button" disabled={loading} onClick={() => void open('download')}>{loading ? 'Opening…' : 'Download'}</button>
    {preview && <AttachmentPreview file={preview} theme={theme} sourcePreview onClose={() => setPreview(undefined)} />}
    {error && <small role="alert">{error}</small>}</div>;
}
