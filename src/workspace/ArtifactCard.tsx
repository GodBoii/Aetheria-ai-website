import { useEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';
import { HomeIcon } from '../home/HomeIcon';

import { AttachmentPreview } from './ComposerAttachments';

export function ArtifactCard({ file, request, theme }: { file: { id: string; name: string }; request: ApiRequest; theme: 'dark' | 'light' }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<File>();
  const controller = useRef<AbortController>(null);
  useEffect(() => () => controller.current?.abort(), []);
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
      if (mode === 'preview') {
        const response = await fetch(url.href, { credentials: 'omit', signal: pending.signal });
        if (!response.ok || !response.body) throw new Error('Artifact unavailable.');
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
      link.href = url.href;
      link.download = file.name;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    } catch { if (!pending.signal.aborted) setError('Could not open this artifact. Try again.'); }
    finally { controller.current = null; if (!pending.signal.aborted) setLoading(false); }
  }
  return <div className="conversation-artifact"><HomeIcon name="archive" /><strong>{file.name}</strong>
    <button type="button" disabled={loading} onClick={() => void open('preview')}>Preview</button>
    <button type="button" disabled={loading} onClick={() => void open('download')}>{loading ? 'Opening…' : 'Download'}</button>
    {preview && <AttachmentPreview file={preview} theme={theme} sourcePreview onClose={() => setPreview(undefined)} />}
    {error && <small role="alert">{error}</small>}</div>;
}
