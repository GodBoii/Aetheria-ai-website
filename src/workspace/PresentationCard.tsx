import { useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';
import { backendUrl } from '../runtime-config';
import { PreviewViewer } from './PreviewViewer';

export interface Presentation {
  id: string;
  title: string;
  summary: string;
  filename: string;
  slides: { title: string; body: string[] }[];
}

export function parsePresentation(value: unknown): Presentation | null {
  if (!isRecord(value) || typeof value.artifact_id !== 'string' || !value.artifact_id) return null;
  const slides: unknown[] = isRecord(value.inline) && Array.isArray(value.inline.slides) ? value.inline.slides : [];
  return {
    id: value.artifact_id,
    title: typeof value.title === 'string' ? value.title : 'Presentation',
    summary: typeof value.summary === 'string' ? value.summary : '',
    filename: typeof value.filename === 'string' ? value.filename : 'presentation.pptx',
    slides: slides.slice(0, 100).flatMap(slide => {
      if (!isRecord(slide)) return [];
      const title = typeof slide.title === 'string' ? slide.title : 'Slide';
      const body: unknown[] = Array.isArray(slide.bullets) ? slide.bullets : Array.isArray(slide.content) ? slide.content : [slide.subtitle];
      return [{ title, body: body.filter((line): line is string => typeof line === 'string').slice(0, 6) }];
    }),
  };
}

export function PresentationCard({ presentation, request }: { presentation: Presentation; request: ApiRequest }) {
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  async function download() {
    setLoading(true);
    setStatus('');
    try {
      const result = await request(`/api/sandbox/artifacts/${encodeURIComponent(presentation.id)}`);
      const artifact = isRecord(result) && isRecord(result.artifact) ? result.artifact : null;
      if (!artifact || typeof artifact.download_url !== 'string') throw new Error('No download is available for this presentation.');
      const url = new URL(artifact.download_url, backendUrl);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('The presentation download address is invalid.');
      const link = document.createElement('a');
      link.href = url.href;
      link.download = presentation.filename;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
      setStatus('Download opened.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not download this presentation.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="conversation-presentation" aria-label={presentation.title}>
      <header>
        <div><strong>{presentation.title}</strong>{presentation.summary && <p>{presentation.summary}</p>}</div>
        <button type="button" disabled={loading} onClick={() => void download()}>{loading ? 'Preparing…' : 'Download PowerPoint'}</button>
      </header>
      {presentation.slides.length > 0 && <PreviewViewer title={presentation.title}><ol>
        {presentation.slides.map((slide, index) => (<li key={index}><b>{slide.title}</b>
          {slide.body.length > 0 && <ul>{slide.body.map((line, lineIndex) => <li key={lineIndex}>{line}</li>)}</ul>}
        </li>))}
      </ol></PreviewViewer>}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
