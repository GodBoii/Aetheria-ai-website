import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import { PreviewViewer } from './PreviewViewer';
import type { StructuredKind } from './StructuredPreview';
import './output-preview.css';

export type PreviewKind = 'mermaid' | 'html' | 'svg' | StructuredKind;

// The home composer needs language detection before it needs a Markdown parser.
const StructuredPreview = lazy(() => import('./StructuredPreview')
  .then(module => ({ default: module.StructuredPreview }))
  .catch(() => ({ default: () => <p role="alert">Could not load the preview. Open Code to view the source.</p> })));

export function previewLanguage(language: string): PreviewKind | undefined {
  switch (language.toLowerCase()) {
    case 'mermaid': case 'mmd': case 'vnd.mermaid': case 'x-mermaid': return 'mermaid';
    case 'html': case 'htm': case 'xhtml': case 'xhtml+xml': return 'html';
    case 'svg': case 'svg+xml': return 'svg';
    case 'markdown': case 'md': case 'x-markdown': return 'markdown';
    case 'json': case 'ld+json': return 'json';
    case 'csv': return 'csv';
    case 'tsv': case 'tab-separated-values': return 'tsv';
  }
}

const diagramLimit = 20_000;
const markupLimit = 256 * 1024;
const previewTitle: Record<PreviewKind, string> = {
  mermaid: 'Generated diagram', html: 'HTML preview', svg: 'SVG preview',
  markdown: 'Markdown preview', json: 'JSON preview', csv: 'CSV preview', tsv: 'TSV preview',
};

function diagramImage(svg: string) {
  // Parse the diagram as inert HTML to preserve the SVG and HTML namespaces, then close HTML
  // void elements such as <br> when serializing the standalone XML image.
  const template = document.createElement('template');
  template.innerHTML = svg;
  const root = template.content.firstElementChild;
  if (root?.namespaceURI !== 'http://www.w3.org/2000/svg' || root.localName !== 'svg') {
    throw new Error('The diagram renderer returned no SVG.');
  }
  return `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
}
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

export async function renderDiagramImage(id: string, source: string) {
  const mermaid = await loadMermaid();
  const { svg } = await mermaid.render(id, source.trim());
  return diagramImage(svg);
}

export function OutputImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (failedSrc === src) return <span className="output-image-error" role="status">{alt ? `${alt} could not be displayed.` : 'Image could not be displayed.'}</span>;
  return <img className={className} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedSrc(src)} />;
}

function Diagram({ source, title }: { source: string; title: string }) {
  const id = useId().replace(/[^a-z0-9_-]/gi, '');
  const placeholder = useRef<HTMLParagraphElement>(null);
  const [result, setResult] = useState<{ source: string; image?: string }>();

  useEffect(() => {
    const target = placeholder.current;
    if (!target) return;
    let current = true;
    // A restored chat can contain many diagrams well above the current reply.
    const observer = new IntersectionObserver(entries => {
      if (!current || !entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void renderDiagramImage(`aetheria-diagram-${id}`, source).then(image => {
        if (current) setResult({ source, image });
      }).catch(() => {
        if (current) setResult({ source });
      });
    }, { rootMargin: '600px 0px' });
    observer.observe(target);
    return () => { current = false; observer.disconnect(); };
  }, [id, source]);

  if (result?.source !== source) return <p ref={placeholder} role="status">Rendering diagram…</p>;
  if (!result.image) return <p role="status">Could not render this diagram. Open Code to view its source.</p>;
  return <OutputImage src={result.image} alt={title} className="output-diagram-image" />;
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
    <PreviewViewer title={title} panByDefault={kind === 'mermaid' || kind === 'svg'} allowPan={mode === 'preview'} toolbar={<div className="output-preview-switch" role="group" aria-label={`${title} display`}>
      <button type="button" aria-label="Preview" title="Preview" aria-pressed={mode === 'preview'} aria-controls={contentId}
        onClick={() => setMode('preview')}><HomeIcon name="eye" /></button>
      <button type="button" aria-label="Code" title="Code" aria-pressed={mode === 'code'} aria-controls={contentId}
        onClick={() => setMode('code')}><HomeIcon name="code" /></button>
    </div>}>
    <div id={contentId} className="output-preview-body">
      {mode === 'code' ? <pre tabIndex={0}><code className={`language-${kind}`}>{source}</code></pre>
        : tooLarge ? <p role="status">This source is too large to preview. Open Code to view it.</p>
        : kind === 'mermaid' ? <Diagram source={source} title={title} />
        : kind === 'html' ? <HtmlPreview source={source} title={title} />
        : kind === 'svg' ? <SvgImage source={source} title={title} />
        : <Suspense fallback={<p role="status">Opening preview…</p>}>
            <StructuredPreview kind={kind} source={source} title={title}
              renderDiagram={text => text.length <= diagramLimit
                ? <Diagram source={text} title="Mermaid diagram" /> : <pre>{text}</pre>} />
          </Suspense>}
    </div>
    </PreviewViewer>
  </div>;
}
