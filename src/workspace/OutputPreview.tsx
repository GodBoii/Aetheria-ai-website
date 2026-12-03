import { useEffect, useId, useState } from 'react';
import './output-preview.css';

export type PreviewKind = 'mermaid' | 'html' | 'svg';

export function previewLanguage(language: string): PreviewKind | undefined {
  if (language === 'mermaid' || language === 'mmd') return 'mermaid';
  if (language === 'html' || language === 'htm') return 'html';
  if (language === 'svg') return 'svg';
}

const diagramLimit = 20_000;
const markupLimit = 256 * 1024;
const previewTitle = { mermaid: 'Generated diagram', html: 'HTML preview', svg: 'SVG preview' };
let mermaidModule: Promise<typeof import('mermaid')['default']> | undefined;

function loadMermaid() {
  mermaidModule ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', maxTextSize: diagramLimit, suppressErrorRendering: true });
    return mermaid;
  }).catch(error => {
    mermaidModule = undefined;
    throw error;
  });
  return mermaidModule;
}

export function OutputImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (failedSrc === src) return <span className="output-image-error" role="status">{alt ? `${alt} could not be displayed.` : 'Image could not be displayed.'}</span>;
  return <img className={className} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedSrc(src)} />;
}

function Diagram({ source, title }: { source: string; title: string }) {
  const id = useId().replace(/[^a-z0-9_-]/gi, '');
  const [result, setResult] = useState<{ source: string; image?: string }>();

  useEffect(() => {
    let current = true;
    void loadMermaid().then(async mermaid => {
      if (!current) return;
      const { svg } = await mermaid.render(`aetheria-diagram-${id}`, source.trim());
      if (current) setResult({ source, image: `data:image/svg+xml,${encodeURIComponent(svg)}` });
    }).catch(() => {
      if (current) setResult({ source });
    });
    return () => { current = false; };
  }, [id, source]);

  if (result?.source !== source) return <p role="status">Rendering diagram…</p>;
  if (!result.image) return <p role="status">Could not render this diagram. Open Code to view its source.</p>;
  return <OutputImage src={result.image} alt={title} />;
}

function SvgImage({ source, title }: { source: string; title: string }) {
  const [image, setImage] = useState<{ source: string; url: string }>();
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }));
    setImage({ source, url });
    return () => URL.revokeObjectURL(url);
  }, [source]);
  return image?.source === source ? <OutputImage src={image.url} alt={title} /> : <p role="status">Opening image…</p>;
}

function HtmlPreview({ source, title }: { source: string; title: string }) {
  // Inline site code runs on an opaque origin. The policy blocks network subresources and form submission.
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">${source}`;
  return <iframe title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={html} />;
}

export function OutputPreview({ kind, source, title = previewTitle[kind] }: { kind: PreviewKind; source: string; title?: string }) {
  const [mode, setMode] = useState<'preview' | 'code'>('preview');
  const contentId = useId();
  const tooLarge = source.length > (kind === 'mermaid' ? diagramLimit : markupLimit);

  return <div className="output-preview">
    <div className="output-preview-switch" role="group" aria-label={`${title} display`}>
      <button type="button" aria-pressed={mode === 'preview'} aria-controls={contentId} onClick={() => setMode('preview')}>Preview</button>
      <button type="button" aria-pressed={mode === 'code'} aria-controls={contentId} onClick={() => setMode('code')}>Code</button>
    </div>
    <div id={contentId} className="output-preview-body">
      {mode === 'code' ? <pre tabIndex={0}><code className={`language-${kind}`}>{source}</code></pre>
        : tooLarge ? <p role="status">This source is too large to preview. Open Code to view it.</p>
        : kind === 'mermaid' ? <Diagram source={source} title={title} />
        : kind === 'html' ? <HtmlPreview source={source} title={title} />
        : <SvgImage source={source} title={title} />}
    </div>
  </div>;
}
