import { lazy, Suspense, useMemo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useCloudUpdate } from '../cloud-sync';
import type { ApiRequest } from '../../account-api';
import { ServiceDialog, ServiceError, ServiceHeader, ServiceIcon } from './ServiceControls';
import { dateText, errorText, list, object, optionalText, sizeText, useServiceData } from './service-data';

function FileSearch({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  const [expanded, setExpanded] = useState(Boolean(query));
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (expanded) field.current?.focus(); }, [expanded]);
  function collapse() {
    onChange('');
    setExpanded(false);
    trigger.current?.focus();
  }
  return <div className="file-search-pill" data-expanded={expanded} onBlur={event => {
    if (!query && !event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
  }}>
    <svg width="0" height="0" aria-hidden="true"><defs><filter id={id}>
      <feGaussianBlur in="SourceGraphic" stdDeviation="4" result="blur" />
      <feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -10" />
      <feComposite in="SourceGraphic" operator="atop" /></filter></defs></svg>
    <span className="file-search-shapes" aria-hidden="true" style={{ filter: 'url(#' + id + ')' }}><i /><i /></span>
    <button type="button" ref={trigger} aria-expanded={expanded} aria-label={expanded ? 'Close file search' : 'Search by file name'}
      onClick={() => expanded ? collapse() : setExpanded(true)}><ServiceIcon name="search" />{!expanded && 'Search'}</button>
    {expanded && <input ref={field} type="search" aria-label="Search by file name" placeholder="Search by file name" value={query}
      onChange={event => onChange(event.target.value)} onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); collapse(); }
      }} />}
  </div>;
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const fileTypes = { all: 'All files', document: 'Documents', image: 'Images', audio: 'Audio', video: 'Video' };
const rasterMime = /^image\/(avif|bmp|gif|jpeg|png|tiff|webp)$/;
const textMime = /^(?:text\/|application\/(?:[\w.-]+\+)?(?:json|javascript|xml)$)/;
const textExtension = /\.(?:txt|md|csv|tsv|log|json|jsonl|xml|yaml|yml|html|css|js|ts|py|sql)$/i;
const thumbnailTextLimit = 1000;

interface VaultFile {
  id: string;
  name: string;
  mime: string;
  size: string;
  updated: string;
  tags: string[];
}

function parseFiles(result: unknown) {
  const files: VaultFile[] = list(result, 'files').flatMap(item => {
    const value = object(item);
    if (typeof value?.id !== 'string' || typeof value.file_name !== 'string') return [];
    return [{
      id: value.id,
      name: value.file_name,
      mime: optionalText(value.mime_type)?.split(';', 1)[0]?.trim().toLowerCase() || 'File',
      size: sizeText(value.size_bytes),
      updated: dateText(value.updated_at ?? value.created_at),
      tags: Array.isArray(value.tags) ? value.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    }];
  });
  const storage = object(object(result)?.storage);
  return { files, used: sizeText(storage?.used_bytes), quota: sizeText(storage?.quota_bytes) || '500 MB' };
}

const documentMimes = new Set([
  'application/pdf', 'application/rtf', 'application/msword',
  'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
]);

function filePath(file: VaultFile) {
  return `/api/user-files/${encodeURIComponent(file.id)}`;
}

async function fileBlob(file: VaultFile, request: ApiRequest, signal?: AbortSignal) {
  const value = await request(`${filePath(file)}/download`, { binary: true, signal });
  if (!(value instanceof Blob)) throw new Error('The server returned an unreadable file.');
  return value;
}

type FilePreview = { kind: 'text'; text: string; truncated: boolean } | { kind: 'image' | 'video' | 'audio' | 'pdf'; blob: Blob };

async function pdfThumbnail(blob: Blob, signal: AbortSignal) {
  const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }, data] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    blob.arrayBuffer(),
  ]);
  signal.throwIfAborted();
  GlobalWorkerOptions.workerSrc = workerUrl;
  const task = getDocument({ data: new Uint8Array(data), useWasm: false, maxImageSize: 16_000_000 });
  const destroy = () => { void task.destroy().catch(() => {}); };
  signal.addEventListener('abort', destroy, { once: true });
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    signal.throwIfAborted();
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 320 / Math.max(size.width, size.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return canvas.toDataURL();
  } finally {
    signal.removeEventListener('abort', destroy);
    if (!signal.aborted) destroy();
  }
}

function VaultThumbnail({ file, request }: { file: VaultFile; request: ApiRequest }) {
  const container = useRef<HTMLDivElement>(null);
  const [thumbnail, setThumbnail] = useState<{ kind: 'image' | 'pdf' | 'text'; value: string }>();

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const image = rasterMime.test(file.mime);
    const pdf = file.mime === 'application/pdf';
    const text = textMime.test(file.mime) || textExtension.test(file.name);
    if (!image && !pdf && !text) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;

    async function load() {
      if (image) {
        const blob = await fileBlob(file, request, controller.signal);
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob.slice(0, blob.size, file.mime));
        setThumbnail({ kind: 'image', value: objectUrl });
      } else if (pdf) {
        const blob = await fileBlob(file, request, controller.signal);
        const value = await pdfThumbnail(blob, controller.signal);
        if (!controller.signal.aborted) setThumbnail({ kind: 'pdf', value });
      } else {
        const result = object(await request(`${filePath(file)}/content?max_chars=${thumbnailTextLimit}`, { signal: controller.signal }));
        const data = object(result?.file);
        const text = data?.content ?? data?.text;
        if (!controller.signal.aborted && typeof text === 'string' && text.trim()) {
          setThumbnail({ kind: 'text', value: text.slice(0, thumbnailTextLimit) });
        }
      }
    }

    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      // The file icon remains available if a thumbnail cannot be loaded.
      void load().catch(() => {});
    }, { rootMargin: '120px' });
    observer.observe(node);
    return () => {
      observer.disconnect();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, request]);

  return <div ref={container} className="service-file-thumbnail" data-kind={thumbnail?.kind} aria-hidden="true">
    {!thumbnail ? <ServiceIcon name="file" /> : thumbnail.kind === 'text' ? <pre>{thumbnail.value}</pre> :
      <img alt="" src={thumbnail.value} onError={() => setThumbnail(undefined)} />}
  </div>;
}

const PdfPreview = lazy(() => import('../../workspace/PdfAttachmentPreview'));

function PreviewMedia({ preview, name }: { preview: Exclude<FilePreview, { kind: 'text' }>; name: string }) {
  const pdf = useMemo(() => preview.kind === 'pdf' ? new File([preview.blob], name, { type: 'application/pdf' }) : null, [preview, name]);
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (preview.kind === 'pdf') return;
    const next = URL.createObjectURL(preview.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [preview.blob]);
  if (pdf) return <Suspense fallback="Opening PDF…"><PdfPreview file={pdf} /></Suspense>;
  if (!url) return null;
  if (preview.kind === 'image') return <img className="service-file-media" src={url} alt={name} />;
  if (preview.kind === 'video') return <video className="service-file-media" src={url} controls aria-label={name} />;
  if (preview.kind === 'audio') return <audio className="service-file-media" src={url} controls aria-label={name} />;
  return null;
}

function Preview({ file, request, onClose, onDownload }: {
  file: VaultFile;
  request: ApiRequest;
  onClose: () => void;
  onDownload: () => void;
}) {
  const load = useCallback(async (signal: AbortSignal): Promise<FilePreview> => {
    const downloadKind = file.mime === 'application/pdf' ? 'pdf' : file.mime.startsWith('audio/') ? 'audio' :
      file.mime.startsWith('video/') ? 'video' : rasterMime.test(file.mime) ? 'image' : null;
    if (downloadKind) {
      const blob = await fileBlob(file, request, signal);
      return { kind: downloadKind, blob: blob.slice(0, blob.size, file.mime) };
    }
    const result = object(await request(`${filePath(file)}/content?max_chars=40000`, { signal }));
    const data = object(result?.file);
    const text = data?.content ?? data?.text;
    return {
      kind: 'text', truncated: data?.truncated === true || (data?.truncated == null && typeof text === 'string' && text.length >= 40000),
      text: typeof text === 'string' && text ? text : 'Preview unavailable. Download this file to open it.',
    };
  }, [file, request]);
  const { state, refresh } = useServiceData(load);
  return <ServiceDialog title={file.name} onClose={onClose} wide>
    <p className="service-meta">{[file.size, file.mime].filter(Boolean).join(' · ')}</p>
    {state.kind === 'loading' && <p className="service-empty" role="status">Loading preview…</p>}
    {state.kind === 'error' && <ServiceError message={state.message} retry={refresh} />}
    {state.kind === 'ready' && (state.value.kind === 'text'
      ? <>
        {state.value.truncated && <p className="service-notice" role="status">This preview shows only the beginning of the file. Download it to read the rest.</p>}
        <pre className="service-text-preview">{state.value.text}</pre>
      </>
      : <PreviewMedia preview={state.value} name={file.name} />)}
    <div className="service-actions service-dialog-actions">
      <button className="service-button" type="button" onClick={onDownload}><ServiceIcon name="download" />Download</button>
    </div>
  </ServiceDialog>;
}

export function Files({ request }: { request: ApiRequest }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(200);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const [view, setView] = useState<'detailed' | 'preview'>('detailed');
  const [preview, setPreview] = useState<VaultFile>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadController = useRef<AbortController | null>(null);

  useEffect(() => {
    if (query.trim() === search) return;
    const timer = window.setTimeout(() => { setSearch(query.trim()); setLimit(200); }, 250);
    return () => clearTimeout(timer);
  }, [query, search]);

  useEffect(() => () => { uploadController.current?.abort(); }, []);

  const load = useCallback(async (signal: AbortSignal) => {
    const params = new URLSearchParams({ limit: String(Math.min(limit, 500)), search, file_type: type });
    const read = async () => parseFiles(await request('/api/user-files?' + params, { signal }));
    const page = await read();
    if (type === 'document' && !page.files.length) {
      // Older servers only recognize MIME families.
      params.set('file_type', 'all');
      params.set('limit', '500');
      const all = await read();
      const files = all.files.filter(({ mime }) => mime.startsWith('text/') || documentMimes.has(mime));
      return { ...all, files, more: false, limited: all.files.length === 500 };
    }
    const seen = new Set(page.files.map(file => file.id));
    let more = page.files.length === Number(params.get('limit'));
    for (let offset = 500; more && offset < limit; offset += 500) {
      params.set('offset', String(offset));
      const next = await read();
      const additional = next.files.filter(file => !seen.has(file.id));
      if (next.files.length && !additional.length) return { ...page, more: false, limited: true };
      for (const file of additional) seen.add(file.id);
      page.files.push(...additional);
      more = next.files.length === 500;
    }
    return { ...page, more, limited: false };
  }, [request, search, type, limit]);
  useCloudUpdate('files', async (_, signal) => {
    const page = await load(signal);
    if (!signal.aborted) replace(page);
  });
  const { state, refresh, replace } = useServiceData(load);

  async function upload(files: File[]) {
    if (!files.length || uploadController.current) return;
    const controller = new AbortController();
    uploadController.current = controller;
    setPending(true);
    const failures: string[] = [];
    let success = 0;
    try {
      for (const file of files) {
        if (file.size > MAX_UPLOAD_BYTES) {
          failures.push(`${file.name} is larger than 50 MB.`);
          continue;
        }
        setNotice({ message: `Uploading ${file.name}…` });
        const body = new FormData();
        body.append('file', file);
        try {
          await request('/api/user-files/upload', { method: 'POST', body, signal: controller.signal });
          success++;
        } catch (error) {
          if (controller.signal.aborted) return;
          failures.push(`${file.name}: ${errorText(error)}`);
        }
      }
      const uploaded = success ? `${success} ${success === 1 ? 'file uploaded.' : 'files uploaded.'}` : '';
      setNotice({ message: [uploaded, ...failures].filter(Boolean).join(' '), error: !!failures.length });
      if (success) refresh();
    } finally {
      uploadController.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  async function download(file: VaultFile) {
    try {
      const blob = await fileBlob(file, request);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      setNotice({ message: errorText(error), error: true });
      setPreview(current => current?.id === file.id ? undefined : current);
    }
  }

  async function remove(file: VaultFile) {
    if (!window.confirm(`Delete "${file.name}" from your file vault?`)) return;
    setPending(true);
    try {
      await request(filePath(file), { method: 'DELETE' });
      setNotice({ message: `${file.name} deleted.` });
      refresh();
    } catch (error) {
      setNotice({ message: errorText(error), error: true });
    } finally {
      setPending(false);
    }
  }

  return <>
    <ServiceHeader title="Files" description="Upload and manage your personal files. Aetheria AI can access these files using vault tools." />
    <p className="service-meta" role="status">{state.kind === 'ready' && state.value.used
      ? `${state.value.used} of ${state.value.quota} used · 50 MB per file` : '500 MB per account · 50 MB per file'}</p>
    <div className="service-file-controls">
      <FileSearch query={query} onChange={setQuery} />
      <div className="service-actions">
        <input type="file" hidden multiple ref={fileInput} onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          void upload(files);
        }} />
        <button type="button" className="service-button service-icon-button service-primary" data-vault-uploading={pending && !!uploadController.current || undefined} aria-label="Upload files" title="Upload files"
          disabled={pending} onClick={() => fileInput.current?.click()}><ServiceIcon name="upload" /></button>
        <button type="button" className="service-button service-icon-button" aria-label="Refresh files" title="Refresh files"
          disabled={pending} onClick={refresh}><ServiceIcon name="refresh" /></button>
        <div className="service-view-control" role="group" aria-label="File view">
          <button type="button" className="service-button service-icon-button" title="Detailed view" aria-label="Detailed view" aria-pressed={view === 'detailed'} onClick={() => setView('detailed')}><ServiceIcon name="list" /></button>
          <button type="button" className="service-button service-icon-button" title="Preview view" aria-label="Preview view" aria-pressed={view === 'preview'} onClick={() => setView('preview')}><ServiceIcon name="grid" /></button>
        </div>
      </div>
    </div>
    <label className="service-filter">File type
      <select value={type} onChange={event => { setType(event.target.value); setLimit(200); }}>
        {Object.entries(fileTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {notice && <p className="service-notice" data-error={notice.error || undefined} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    {state.kind === 'loading' && <p className="service-empty" role="status">Loading files…</p>}
    {state.kind === 'error' && <ServiceError message={state.message} retry={refresh} />}
    {state.kind === 'ready' && (state.value.files.length ? (
      <div className="service-file-list" data-view={view}>
        {state.value.files.map(file => (
          <article key={file.id} className="service-card service-file">
            <div className="service-row-main">
              {view === 'preview' ? <VaultThumbnail file={file} request={request} /> :
                <span className="service-card-icon"><ServiceIcon name="file" /></span>}
              <div>
                <h4>{file.name}</h4>
                <p className="service-meta">{[file.size, file.mime, view === 'detailed' && file.updated].filter(Boolean).join(' · ')}</p>
                {file.tags.length > 0 && <div className="service-tags">{file.tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
              </div>
            </div>
            <div className="service-actions">
              <button type="button" className="service-button service-icon-button" aria-label={`Preview ${file.name}`} title="Preview" onClick={() => setPreview(file)}><ServiceIcon name="eye" /></button>
              <button type="button" className="service-button service-icon-button" aria-label={`Download ${file.name}`} title="Download" onClick={() => { void download(file); }}><ServiceIcon name="download" /></button>
              <button type="button" className="service-button service-icon-button service-danger" aria-label={`Delete ${file.name}`} title="Delete" disabled={pending} onClick={() => { void remove(file); }}><ServiceIcon name="trash" /></button>
            </div>
          </article>
        ))}
      </div>
    ) : <p className="service-empty">{search || type !== 'all' ? 'No files match your filters.' : 'No files found.'}</p>)}
    {state.kind === 'ready' && state.value.more && <button type="button" className="service-button"
      onClick={() => setLimit(value => value < 500 ? 500 : value + 500)}>Load more files</button>}
    {state.kind === 'ready' && state.value.limited && <p role="status">The server limited this list. Search for older files by name.</p>}
    {preview && <Preview file={preview} request={request} onClose={() => setPreview(undefined)} onDownload={() => { void download(preview); }} />}
  </>;
}
