import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import { attachmentIcons } from '../home/solid-icons';
import { attachmentInfo, fileKey, readAttachmentText } from './attachment-files';
import { PreviewViewer } from './PreviewViewer';
import { OutputPreview, previewLanguage, type PreviewKind } from './OutputPreview';
import './composer-attachments.css';

const PdfAttachmentPreview = lazy(() => import('./PdfAttachmentPreview').catch(() => ({
  default: () => <p role="alert">The PDF viewer couldn’t load. You can download the file below.</p>,
})));
const OfficeAttachmentPreview = lazy(() => import('./OfficeAttachmentPreview').catch(() => ({
  default: () => <p role="alert">The document viewer couldn’t load. You can download the file below.</p>,
})));
const maxTextPreview = 256 * 1024;
function FileIcon({ file }: { file: File }) {
  const kind = attachmentInfo(file).kind;
  let icon: keyof typeof attachmentIcons = kind;
  if (kind === 'binary') {
    if (/\.docx?$/i.test(file.name)) icon = 'word';
    else if (/\.xlsx?$/i.test(file.name)) icon = 'spreadsheet';
    else if (/\.pptx?$/i.test(file.name)) icon = 'presentation';
  } else if (kind === 'text') {
    if (/\.(csv|tsv)$/i.test(file.name)) icon = 'table';
    else if (/\.(html?|js[x]?|ts[x]?|css|py|json|xml|c|h|cpp|cs|go|rs)$/i.test(file.name)) icon = 'code';
  }
  const { viewBox, path } = attachmentIcons[icon];
  return <svg viewBox={viewBox} width="18" height="18" fill="currentColor" aria-hidden="true"><path d={path} /></svg>;
}

function useFileUrl(file?: File) {
  const [source, setSource] = useState<{ file: File; url: string }>();
  useEffect(() => {
    if (!file) return;
    const { type } = attachmentInfo(file);
    const url = URL.createObjectURL(file.type === type ? file : file.slice(0, file.size, type));
    setSource({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return source?.file === file ? source?.url : undefined;
}

function AttachmentCard({ file, onPreview, onRemove }: { file: File; onPreview: () => void; onRemove?: () => void }) {
  const { kind } = attachmentInfo(file);
  const thumbnail = useFileUrl(kind === 'image' ? file : undefined);
  const [brokenThumbnail, setBrokenThumbnail] = useState(false);
  return (
    <div className="composer-attachment-card">
      <button className="composer-attachment-open" type="button" aria-label={`Preview ${file.name}`} title={file.name} onClick={onPreview}>
        {thumbnail && !brokenThumbnail
          ? <img src={thumbnail} alt="" loading="lazy" onError={() => setBrokenThumbnail(true)} />
          : <span className="composer-attachment-icon"><FileIcon file={file} /></span>}
        <span className="composer-attachment-name">{file.name}</span>
      </button>
      {onRemove && <button className="composer-attachment-remove" type="button" aria-label={`Remove ${file.name}`} onClick={onRemove}><HomeIcon name="close" /></button>}
    </div>
  );
}

function TextPreview({ file, preview }: { file: File; preview?: PreviewKind }) {
  const [result, setResult] = useState<{ text: string } | { error: string }>();
  useEffect(() => {
    let active = true;
    void readAttachmentText(file.slice(0, maxTextPreview)).then(
      text => { if (active) setResult({ text }); },
      () => { if (active) setResult({ error: 'Could not read this file.' }); },
    );
    return () => { active = false; };
  }, [file]);
  if (!result) return <p role="status">Reading file…</p>;
  if ('error' in result) return <p role="alert">{result.error}</p>;
  return (
    <>
      {result.text ? preview && file.size <= maxTextPreview
        ? <OutputPreview kind={preview} source={result.text} title={file.name} />
        : <pre>{result.text}</pre>
        : <p>This file is empty.</p>}
      {file.size > maxTextPreview && <p>Showing the first 256 KB.</p>}
    </>
  );
}

function PreviewBody({ file, url, sourcePreview }: { file: File; url?: string; sourcePreview?: boolean }) {
  const [failed, setFailed] = useState(false);
  const { kind, type } = attachmentInfo(file);
  const extension = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
  if (extension === 'docx' || extension === 'xlsx' || extension === 'pptx') {
    return <PreviewViewer title={file.name}><Suspense fallback={<p role="status">Opening document…</p>}><OfficeAttachmentPreview file={file} kind={extension} /></Suspense></PreviewViewer>;
  }
  const sourceKind = previewLanguage(extension) ?? previewLanguage(type.split('/')[1] ?? '');
  const preview = sourceKind === 'html' && !sourcePreview ? undefined : sourceKind;
  if (preview) return <TextPreview file={file} preview={preview} />;
  if (kind === 'text') return <PreviewViewer title={file.name}><TextPreview file={file} /></PreviewViewer>;
  if (kind === 'pdf') return <PreviewViewer title={file.name} panByDefault><Suspense fallback={<p role="status">Opening PDF…</p>}><PdfAttachmentPreview file={file} /></Suspense></PreviewViewer>;
  if (kind === 'binary') return <p>Download this file to open it.</p>;
  if (failed) return <p role="alert">This browser couldn’t display the file. You can download it below.</p>;
  if (!url) return <p role="status">Opening preview…</p>;
  if (kind === 'image') return <PreviewViewer title={file.name} panByDefault><img src={url} alt={file.name} onError={() => setFailed(true)} /></PreviewViewer>;
  if (kind === 'audio') return <PreviewViewer title={file.name}><audio src={url} controls onError={() => setFailed(true)} /></PreviewViewer>;
  return <PreviewViewer title={file.name}><video src={url} controls playsInline onError={() => setFailed(true)} /></PreviewViewer>;
}

export function AttachmentPreview({ file, theme, onClose, sourcePreview }: { file: File; theme: 'dark' | 'light'; onClose: () => void; sourcePreview?: boolean }) {
  const title = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const url = useFileUrl(file);
  const info = attachmentInfo(file);
  const size = file.size < 1024 ? `${file.size} B` : file.size < 1024 * 1024
    ? `${(file.size / 1024).toFixed(1)} KB` : `${(file.size / (1024 * 1024)).toFixed(1)} MB`;

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={ref} className="composer-attachment-preview" data-theme={theme} aria-labelledby={title}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="attachment-preview-frame">
        <header>
          <FileIcon file={file} />
          <div><h2 id={title}>{file.name}</h2><p>{size} · {info.type}</p></div>
          <button type="button" aria-label="Close attachment preview" onClick={onClose} autoFocus><HomeIcon name="close" /></button>
        </header>
        <div className="attachment-preview-content"><PreviewBody file={file} url={url} sourcePreview={sourcePreview} /></div>
        {url && <footer><a href={url} download={file.name}>Download</a></footer>}
      </div>
    </dialog>
  );
}

export function ComposerAttachments({ files, onRemove, theme, children }: {
  files: readonly File[];
  onRemove?: (file: File) => void;
  theme: 'dark' | 'light';
  children?: ReactNode;
}) {
  const [preview, setPreview] = useState<File>();
  if (!files.length && !children) return null;
  return (
    <>
      {children && <div className="home-composer-attachments chat-composer-attachments">{children}</div>}
      {files.length > 0 && (
        <div className="composer-attachment-strip" aria-label={onRemove ? 'Composer attachments' : 'Sent attachments'}>
          {files.map(file => <AttachmentCard key={fileKey(file)} file={file} onPreview={() => setPreview(file)} onRemove={onRemove && (() => onRemove(file))} />)}
        </div>
      )}
      {preview && files.includes(preview) && <AttachmentPreview key={fileKey(preview)} file={preview} theme={theme} onClose={() => setPreview(undefined)} />}
    </>
  );
}
