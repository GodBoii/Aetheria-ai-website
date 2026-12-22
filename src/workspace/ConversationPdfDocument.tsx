import { renderToStaticMarkup } from 'react-dom/server';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { previewLanguage, renderDiagramImage } from './OutputPreview';
import type { ExportTurn, SavedAttachment } from './export-conversation';
import styles from './conversation-pdf.css?raw';

type Attachment = { name: string; type: string; image?: string };

const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
const maxImageBytes = 20 * 1024 * 1024;
const maxImageSide = 1600;

function webUrl(value: string) {
  if (!/^https?:\/\//i.test(value)) return undefined;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url.href;
  } catch { /* Invalid URL. */ }
}

async function imagePreview(blob: Blob) {
  if (!blob.type.startsWith('image/') || blob.size > maxImageBytes) throw new Error('Invalid image preview.');
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, maxImageSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the image preview.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function previewImageUrl(source: string, signal: AbortSignal) {
  const isInlineImage = /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(source);
  if (isInlineImage && source.length > 4 * Math.ceil(maxImageBytes / 3) + 32) throw new Error('Image is too large to preview.');
  const url = isInlineImage ? source : webUrl(source);
  if (!url) throw new Error('Invalid image URL.');
  const result = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal,
  });
  if (!result.ok || Number(result.headers.get('content-length')) > maxImageBytes) {
    throw new Error('Could not load the image preview.');
  }
  return imagePreview(await result.blob());
}

async function prepareAttachments(files: readonly File[]) {
  const attachments: Attachment[] = [];
  for (const file of files) {
    const attachment: Attachment = { name: file.name, type: file.type };
    if (file.type.startsWith('image/')) {
      try { attachment.image = await imagePreview(file); }
      catch { /* Preserve the filename if no preview can be created. */ }
    }
    attachments.push(attachment);
  }
  return attachments;
}

function Attachments({ files }: { files: Attachment[] }) {
  if (!files.length) return null;
  return <aside className="pdf-attachments" aria-label="Attachments">
    <div className="attachments-label">Attachments</div>
    <ul className="turn-attachments">
      {files.map(({ name, type }, index) => <li key={index} className="attachment">
        <span className="attachment-name">{name}</span>
        {type && <span className="attachment-type">{type}</span>}
      </li>)}
    </ul>
    {files.map(({ name, type, image }, index) => type.startsWith('image/') && <figure key={index} className="attachment-preview">
      {image ? <img alt={name} src={image} loading="lazy" /> : <div className="pdf-image-placeholder">Image preview unavailable</div>}
      <figcaption>{name}</figcaption>
    </figure>)}
  </aside>;
}

const markdownComponents: Components = {
  img: ({ alt, src }) => <span className="pdf-image-placeholder" data-image-url={src ?? ''}>{alt || 'Image'}</span>,
  a: ({ href, children }) => <a href={webUrl(href ?? '') ?? (href?.startsWith('#') || href?.startsWith('mailto:') ? href : undefined)}>{children}</a>,
};

async function prepareResponseMedia(template: HTMLTemplateElement) {
  const deadline = AbortSignal.timeout(5000);
  for (const placeholder of template.content.querySelectorAll<HTMLElement>('[data-image-url]')) {
    const alt = placeholder.textContent || 'Image';
    const url = placeholder.dataset.imageUrl ?? '';
    delete placeholder.dataset.imageUrl;
    try {
      const image = document.createElement('img');
      image.alt = alt;
      image.src = await previewImageUrl(url, deadline);
      placeholder.replaceWith(image);
    } catch {
      placeholder.textContent = `Image preview unavailable (${alt})`;
      const href = webUrl(url);
      if (href) {
        const link = document.createElement('a');
        link.href = href;
        link.textContent = 'Open original';
        placeholder.append(' · ', link);
      }
    }
  }

  for (const code of template.content.querySelectorAll('pre > code[class]')) {
    const language = [...code.classList].find(name => name.startsWith('language-'))?.slice('language-'.length) ?? '';
    if (previewLanguage(language) !== 'mermaid' || !code.textContent?.trim()) continue;
    try {
      const figure = document.createElement('figure');
      figure.className = 'pdf-diagram';
      const image = document.createElement('img');
      image.alt = 'Generated diagram';
      image.src = await renderDiagramImage(`aetheria-print-${crypto.randomUUID()}`, code.textContent);
      figure.append(image);
      code.parentElement?.replaceWith(figure);
    } catch { /* Keep the diagram source if rendering fails. */ }
  }
}

export async function buildConversationPdfHtml(title: string, turns: readonly ExportTurn[], scope: 'conversation' | 'response', uploads: SavedAttachment[] = []) {
  const name = title.trim() || 'Aetheria conversation';
  const now = new Date();
  let count = 0;
  const messages = [];
  for (const turn of turns) {
    if (scope === 'conversation' && (turn.prompt || turn.files.length || turn.savedFiles?.length)) {
      const files = [...await prepareAttachments(turn.files), ...turn.savedFiles ?? []];
      messages.push(<article className="turn turn-user" aria-label="Your message" key={count++}>
        <header className="turn-header"><span className="speaker">You</span></header>
        {turn.prompt && <div className="user-body" dir="auto">{turn.prompt}</div>}
        <Attachments files={files} />
      </article>);
    }
    if (turn.answer || turn.media?.length || turn.error) {
      messages.push(<article className="turn turn-assistant" aria-label="Aetheria ai response" key={count++}>
        <header className="turn-header">
          <span className="assistant-mark" aria-hidden="true">a</span><span className="speaker">Aetheria ai</span>
          <span className="speaker-detail">Response</span>
        </header>
        <div className="assistant-rich">
          {turn.error && <p><strong>Incomplete response — {turn.error}</strong></p>}
          <Markdown remarkPlugins={[remarkGfm]} skipHtml components={markdownComponents}>{turn.answer}</Markdown>
          {turn.media?.map(({ src, title, kind }, index) => kind === 'video'
            ? <p key={index}><a href={webUrl(src)}>{title}</a></p>
            : <div key={index} className="pdf-image-placeholder" data-image-url={src}>{title}</div>)}
        </div>
        {scope === 'response' && <Attachments files={await prepareAttachments(turn.files)} />}
      </article>);
    }
  }
  if (!messages.length) throw new Error('There are no messages to print.');

  const template = document.createElement('template');
  template.innerHTML = renderToStaticMarkup(<>
    <header className="document-header">
      <div className="masthead"><span className="brand-name">aetheria ai</span>
        <span className="document-kind">{scope === 'response' ? 'Response export' : 'Conversation archive'}</span></div>
      <div className="title-block">
        <svg className="brand-logo" viewBox="0 0 180 180" aria-hidden="true">
          <circle cx="90" cy="90" r="47" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M90 10 C90 78 78 90 10 90 C78 90 90 102 90 170 C90 102 102 90 170 90 C102 90 90 78 90 10Z" fill="currentColor" />
        </svg>
        <h1 className="conversation-title" dir="auto">{name}</h1>
        <div className="conversation-meta">
          <span>Exported {new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(now)}</span>
          <span>{new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(now)}</span>
          <span>{count} {count === 1 ? 'message' : 'messages'}</span>
        </div>
      </div>
    </header>
    <main>{messages}{scope === 'conversation' && <Attachments files={uploads} />}</main>
  </>);
  await prepareResponseMedia(template);
  for (const image of template.content.querySelectorAll('img[loading="lazy"]')) image.removeAttribute('loading');

  const documentTitle = scope === 'response' ? `${name} - response` : name;
  const head = renderToStaticMarkup(<>
    <meta charSet="utf-8" />
    <meta httpEquiv="Content-Security-Policy" content={policy} />
    <title>{documentTitle}</title>
    <style>{styles}</style>
  </>);
  return `<!doctype html><html lang="en"><head>${head}</head><body>${template.innerHTML}</body></html>`;
}
