import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ApiRequest } from '../account-api';
import { errorText, useServiceData } from '../account/services/service-data';
import { CoderError, CoderIcon } from './CoderFiles';
import { checkSite, compareSite, downloadSite, prepareSite, publishSite, renderSitePreview, suggestedSlug, type DraftUpload, type SiteFile } from './coder-deployment';
import { deployedUrl, type Project, type Source } from './coder-model';

type WorkspaceSource = Exclude<Source, { kind: 'deployment' }>;
type Result = { kind: 'compare'; message: string; clean: boolean }
  | { kind: 'failed'; message: string }
  | { kind: 'published'; project: Project };

export function CoderDeployment({ source, newSiteId, name, project, request, onClose, onPublished }: {
  source: WorkspaceSource;
  newSiteId: string;
  name: string;
  project?: Project;
  request: ApiRequest;
  onClose: () => void;
  onPublished: (project: Project) => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const operation = useRef<AbortController | null>(null);
  const closingTimer = useRef<number | undefined>(undefined);
  const opener = useRef<HTMLElement | null>(null);
  const [siteName, setSiteName] = useState(project?.project_name ?? name.slice(0, 100));
  const [slug, setSlug] = useState(project?.slug ?? suggestedSlug(name));
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [uploaded, setUploaded] = useState<DraftUpload>();
  const [result, setResult] = useState<Result>();
  const [report, setReport] = useState<ReturnType<typeof checkSite>>();
  const [zipStatus, setZipStatus] = useState<{ kind: 'working' } | { kind: 'failed'; message: string }>();
  const [pending, setPending] = useState<'comparing' | 'publishing'>();
  const [folders, setFolders] = useState<string[]>([]);
  const [root, setRoot] = useState('');
  const load = useCallback((signal: AbortSignal) => prepareSite(source, request, signal, root, setFolders), [source, request, root]);
  const { state, refresh } = useServiceData(load);
  const draft = state.kind === 'ready' ? state.value : undefined;
  const files = useMemo(() => draft?.files.filter(file => !excluded.has(file.path)) ?? [], [draft, excluded]);
  const preview = useMemo(() => renderSitePreview(files), [files]);

  useEffect(() => {
    const element = dialog.current;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.showModal();
    return () => {
      window.clearTimeout(closingTimer.current);
      closingTimer.current = undefined;
      operation.current?.abort();
      element?.close();
    };
  }, []);

  function close() {
    if (operation.current || zipStatus?.kind === 'working' || closingTimer.current !== undefined) return;
    const element = dialog.current;
    function finish() {
      element?.close();
      opener.current?.focus();
      onClose();
    }
    if (!element || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return;
    }
    element.classList.replace('is-open', 'is-closing');
    const duration = Number.parseFloat(getComputedStyle(element).getPropertyValue('--modal-close-dur')) || 150;
    closingTimer.current = window.setTimeout(finish, duration);
  }

  async function run(action: 'comparing' | 'publishing', work: (signal: AbortSignal) => Promise<Result>) {
    if (operation.current || closingTimer.current !== undefined) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(action);
    setResult(undefined);
    try {
      const next = await work(controller.signal);
      if (!controller.signal.aborted) setResult(next);
    } catch (error) {
      if (!controller.signal.aborted) setResult({ kind: 'failed', message: errorText(error) });
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setPending(undefined);
    }
  }

  function compare() {
    if (!project?.deployment_id) return;
    void run('comparing', async signal => {
      const changes = await compareSite(files, project, request, signal);
      const clean = changes.added + changes.changed + changes.deleted === 0;
      return { kind: 'compare', clean, message: clean
        ? 'These files match the selected deployment.'
        : `${changes.added} new, ${changes.changed} changed, ${changes.deleted} deleted files.` };
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!files.length || !siteName.trim()) return;
    void run('publishing', async signal => {
      const live = await publishSite({
        siteId: project?.site_id ?? newSiteId, project, files, uploaded, request, signal,
        name: siteName.trim(), slug: slug.trim(), onUploaded: setUploaded,
      });
      if (!signal.aborted) onPublished(live);
      return { kind: 'published', project: live };
    });
  }

  function toggleFile(file: SiteFile) {
    setExcluded(current => {
      const next = new Set(current);
      if (!next.delete(file.path)) next.add(file.path);
      return next;
    });
    setResult(undefined);
    setReport(undefined);
  }

  async function download() {
    setZipStatus({ kind: 'working' });
    try {
      await downloadSite(files, siteName || name);
      setZipStatus(undefined);
    } catch (error) {
      setZipStatus({ kind: 'failed', message: errorText(error) });
    }
  }

  const busy = Boolean(pending) || zipStatus?.kind === 'working';
  return <dialog ref={dialog} className="coder-deployment t-modal is-open" aria-labelledby={id}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); event.stopPropagation(); }}>
    <div className="coder-deployment-content">
      <header className="coder-deployment-header">
        <div>
          <h3 id={id}>{project ? 'Deploy update' : 'Deploy website'}</h3>
          <p className="coder-status">{project?.hostname || name}</p>
        </div>
        <button type="button" className="coder-icon-button" aria-label="Close deployment" onClick={close} disabled={busy} autoFocus>
          <CoderIcon name="close" />
        </button>
      </header>
      {(folders.length > 0 || root) && result?.kind !== 'published' && <label>Site folder
        <select disabled={busy || !!uploaded || state.kind === 'loading'} value={root} onChange={event => {
          setRoot(event.target.value);
          setExcluded(new Set());
          setReport(undefined);
          setResult(undefined);
          setZipStatus(undefined);
        }}>
          <option value="">Workspace</option>
          {folders.map(folder => <option key={folder}>{folder}</option>)}
        </select>
      </label>}
      {state.kind === 'loading' && <p className="coder-deployment-status" role="status">Preparing website preview…</p>}
      {state.kind === 'error' && <div className="coder-deployment-status"><CoderError message={state.message} retry={refresh} /></div>}
      {result?.kind === 'published' ? <div className="coder-deployment-status">
        <p role="status">{result.project.version ? `Version ${result.project.version} is live.` : 'Your website is live.'}</p>
        <a className="coder-button coder-primary" href={deployedUrl(result.project)} target="_blank" rel="noopener noreferrer">
          <CoderIcon name="external" />Open live site
        </a>
      </div> : draft && <form className="coder-deployment-form" onSubmit={submit}>
        <div className="coder-deployment-preview">
          <h4>Website preview</h4>
          <iframe title="Workspace website preview" srcDoc={preview} sandbox="allow-scripts" referrerPolicy="no-referrer" />
          <p className="coder-status">The preview shows the entry page and its bundled assets. Open the live site to check page links and external services.</p>
        </div>
        <div className="coder-deployment-options">
          {!project && <div className="coder-form">
            <label>Site name<input value={siteName} onChange={event => setSiteName(event.target.value)} required maxLength={100} disabled={Boolean(pending || uploaded)} /></label>
            <label>Subdomain<input value={slug} onChange={event => setSlug(event.target.value.toLowerCase())} required
              pattern="[a-z0-9][a-z0-9\-]{1,61}[a-z0-9]" maxLength={63} autoCapitalize="none" spellCheck={false}
              title="Use 3 to 63 lowercase letters, numbers, or hyphens. Start and end with a letter or number." disabled={Boolean(pending || uploaded)} /></label>
            <p className="coder-status coder-deployment-address">{slug}.aetheriaai.website</p>
          </div>}
          <fieldset className="coder-deployment-files" disabled={busy || Boolean(uploaded)}>
            <legend>Files to publish ({files.length})</legend>
            {draft.plan.folder && <p className="coder-status">Site folder {draft.plan.folder}</p>}
            {draft.files.map(file => <label key={file.path}>
              <input type="checkbox" checked={!excluded.has(file.path)} disabled={file.path === 'index.html'} onChange={() => toggleFile(file)} />
              <span>{file.path}</span>
            </label>)}
          </fieldset>
          <div className="coder-deploy-actions">
            <button type="button" className="coder-button" onClick={() => setReport(checkSite(files))} disabled={busy}>Check site</button>
            <button type="button" className="coder-button" onClick={() => void download()} disabled={busy}>
              <CoderIcon name="download" />{zipStatus?.kind === 'working' ? 'Preparing ZIP…' : 'Download ZIP'}
            </button>
          </div>
          {zipStatus?.kind === 'failed' && <p className="coder-status" data-error role="alert">{zipStatus.message}</p>}
          {report && <section className="coder-site-report" aria-label="Site check results">
            <p role="status">{report.length ? `${report.length} ${report.length === 1 ? 'finding' : 'findings'}` : 'No issues found in the selected files.'}</p>
            {report.length > 0 && <ul>{report.map(issue => <li key={JSON.stringify([issue.path, issue.message])}>
              <strong>{issue.path}</strong> {issue.message}
            </li>)}</ul>}
          </section>}
        </div>
        <footer className="coder-deployment-footer">
          <div aria-live="polite" className="coder-status">
            {pending && <p>{pending === 'publishing' ? 'Publishing website…' : 'Comparing with deployment…'}</p>}
            {result?.kind === 'compare' && <p>{result.message}</p>}
            {result?.kind === 'failed' && <p data-error role="alert">{result.message}</p>}
            {!pending && !result && <p>Publishing makes these files public.</p>}
          </div>
          <div className="coder-deploy-actions">
            {project?.deployment_id && <button type="button" className="coder-button" onClick={compare} disabled={busy || Boolean(uploaded)}>Compare with deployment</button>}
            <button type="submit" className="coder-button coder-primary" disabled={busy || !siteName.trim() || (project?.deployment_status === 'active' && result?.kind === 'compare' && result.clean)}>
              {uploaded ? 'Retry activation' : project ? 'Publish update' : 'Publish site'}
            </button>
          </div>
        </footer>
      </form>}
    </div>
  </dialog>;
}
