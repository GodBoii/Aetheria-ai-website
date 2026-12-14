import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ApiRequest } from '../account-api';
import { errorText, httpsUrl, list, object, optionalText, useServiceData } from '../account/services/service-data';
import { CoderError, CoderIcon, FilePreview, FileTree } from './CoderFiles';
import { CoderDeployment } from './CoderDeployment';
import { conversationWorkspace, deployedUrl, localTransfer, makeLocalFolder, parseClone, parseProject,
  type CoderAdvancedAction, type CoderChatAction, type LocalFolder, type Project, type Source } from './coder-model';
import { useSurfaceWave, type WaveOrigin } from '../workspace/useSurfaceWave';
import './coder.css';

export type { CoderAdvancedAction, CoderChatAction } from './coder-model';

interface Props {
  request: ApiRequest;
  userId: string;
  theme: 'light' | 'dark';
  onClose: () => void;
  onOpenChat: (action: CoderChatAction) => void;
  onOpenAdvanced: (action: CoderAdvancedAction) => void;
  initialProject?: Project;
  conversationId?: string;
  openingWave?: WaveOrigin;
}

type Pane = 'files' | 'github' | 'recent' | 'deployments';
type Mode = 'cloud' | 'local';
type SourceChoice = 'workspace' | 'deployment';

function publishedProjectKey(userId: string, workspaceId: string) {
  return `aetheria:coder-publication:${userId}:${workspaceId}`;
}

function rememberedProject(userId: string, workspaceId: string | undefined, project?: Project) {
  if (!workspaceId) return project;
  try {
    const saved = parseProject(JSON.parse(localStorage.getItem(publishedProjectKey(userId, workspaceId)) ?? 'null'));
    if (saved && (!project || (project.site_id === saved.site_id && Number(saved.version) >= Number(project.version)))) return saved;
  } catch {
    // The Deployments account view remains available when browser storage is blocked.
  }
  return project;
}

function DeployedProjects({ request, onPick }: { request: ApiRequest; onPick: (project: Project) => void }) {
  const load = useCallback(async (signal: AbortSignal) => {
    const entries = list(await request('/api/deploy/projects?limit=100', { signal }), 'projects');
    return entries.flatMap(entry => {
      const row = object(entry);
      if (!row) return [];
      const versions = Array.isArray(row.deployments) && row.deployments.length ? row.deployments : [row];
      return versions.flatMap(version => {
        const project = parseProject({ ...row, ...object(version) });
        return project ? [project] : [];
      });
    });
  }, [request]);
  const { state, refresh } = useServiceData(load);
  if (state.kind === 'loading') return <p className="coder-empty" role="status">Loading deployments…</p>;
  if (state.kind === 'error') return <CoderError message={state.message} retry={refresh} />;
  if (!state.value.length) return <p className="coder-empty">No deployments found.</p>;
  return <ul className="coder-items">{state.value.map(project => (
    <li key={`${project.site_id}:${project.deployment_id}`}><button type="button" className="coder-item" onClick={() => onPick(project)}>
      <CoderIcon name="cloud" /><span><strong>{project.project_name}</strong>
      <small>{[project.version && `v${project.version}`, project.deployment_status].filter(Boolean).join(' · ')}</small></span>
      <CoderIcon name="chevron" />
    </button></li>
  ))}</ul>;
}

function RecentProjects({ request, onPick, pending }: {
  request: ApiRequest;
  onPick: (project: { name: string; conversationId: string; project?: Project }) => void;
  pending: boolean;
}) {
  const load = useCallback(async (signal: AbortSignal) => list(
    await request('/api/projects/recent?scope=cloud-workspaces&limit=20', { signal }), 'workspaces',
  ).flatMap(value => {
    const row = object(value);
    if (typeof row?.conversation_id !== 'string') return [];
    const snapshot = object(row.snapshot);
    const name = optionalText(snapshot?.project_name ?? row.project_name) ?? 'Coder Workspace';
    return [{ conversationId: row.conversation_id, name, project: parseProject(snapshot, name) }];
  }), [request]);
  const { state, refresh } = useServiceData(load);
  if (state.kind === 'loading') return <p className="coder-empty" role="status">Loading recent projects…</p>;
  if (state.kind === 'error') return <CoderError message={state.message} retry={refresh} />;
  if (!state.value.length) return <p className="coder-empty">No recent projects found.</p>;
  return <ul className="coder-items">{state.value.map(row => <li key={row.conversationId}>
    <button className="coder-item" type="button" disabled={pending} onClick={() => onPick(row)}>
      <CoderIcon name="folder" /><span>{row.name}</span><CoderIcon name="chevron" />
    </button>
  </li>)}</ul>;
}

function SourceControl({ request, conversationId, onClone, pending }: {
  request: ApiRequest;
  conversationId?: string;
  onClone: (event: FormEvent<HTMLFormElement>) => void;
  pending: boolean;
}) {
  const [section, setSection] = useState<'changes' | 'history' | 'repo'>('changes');
  const load = useCallback(async (signal: AbortSignal) => {
    if (!conversationId) return [];
    const result = await request(`${conversationWorkspace(conversationId)}/github`, { signal });
    return list(result, 'repositories').flatMap(item => {
      const repo = object(item);
      const name = optionalText(repo?.folder ?? repo?.name);
      if (!name) return [];
      return [{
        name, branch: optionalText(repo?.branch), commit: optionalText(repo?.commit),
        remote: httpsUrl(repo?.url ?? repo?.remote_url ?? repo?.repo_url),
        changes: Array.isArray(repo?.changes) ? repo.changes.flatMap(value => optionalText(value) ?? []) : [],
        history: Array.isArray(repo?.history) ? repo.history.flatMap(value => optionalText(value) ?? []) : [],
      }];
    });
  }, [conversationId, request]);
  const { state, refresh } = useServiceData(load);
  return <div className="coder-source-control">
    <header className="coder-subhead">
      <h3>Source Control</h3>
      <button type="button" className="coder-icon-button" onClick={refresh} aria-label="Refresh source control" title="Refresh source control"><CoderIcon name="refresh" /></button>
    </header>
    {state.kind === 'loading' && <p className="coder-status" role="status">Checking workspace…</p>}
    {state.kind === 'error' && <CoderError message={state.message} retry={refresh} />}
    {state.kind === 'ready' && (state.value.length ? <>
      <div className="coder-sources" role="group" aria-label="Source control sections">
        {(['changes', 'history', 'repo'] as const).map(item => <button key={item} type="button" className="coder-mode" aria-pressed={section === item}
          onClick={() => setSection(item)}>{item === 'repo' ? 'Repo' : item === 'changes' ? 'Changes' : 'History'}</button>)}
      </div>
      <ul className="coder-items">{state.value.map(repo => {
        const rows = section === 'changes' ? repo.changes : repo.history;
        return <li key={repo.name}>
          <div className="coder-item">
            <CoderIcon name="source" />
            <span><strong>{repo.name}</strong><small>{[repo.branch, repo.commit?.slice(0, 7)].filter(Boolean).join(' · ')}</small></span>
            {repo.remote && <a href={repo.remote.href} target="_blank" rel="noopener noreferrer" aria-label={`Open ${repo.name} repository`}><CoderIcon name="external" /></a>}
          </div>
          {section !== 'repo' && (rows.length > 0 ? <ul className="coder-source-list">{rows.map((row, index) => <li key={`${index}:${row}`}>{row}</li>)}</ul>
            : <p className="coder-status coder-source-list">{section === 'changes' ? 'Working tree is clean.' : 'No recent commits found.'}</p>)}
        </li>;
      })}</ul>
    </> : <p className="coder-status">No GitHub repository in this workspace.</p>)}
    <form className="coder-form" onSubmit={onClone}>
      <h4>Clone GitHub Repo</h4>
      <label>GitHub URL<input type="url" name="repository" placeholder="https://github.com/owner/repo" required disabled={pending} /></label>
      <label>Branch<input type="text" name="branch" placeholder="Default branch" disabled={pending} /></label>
      <button type="submit" className="coder-button coder-primary" disabled={pending}><CoderIcon name="source" />{pending ? 'Working…' : 'Clone'}</button>
      <p className="coder-status">Public HTTPS repositories · Cloud workspace</p>
    </form>
  </div>;
}

export function CoderWindow({ request, userId, theme, onClose, onOpenChat, onOpenAdvanced, initialProject, conversationId, openingWave }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const operation = useRef<AbortController | null>(null);
  const [workspaceId, setWorkspaceId] = useState(() => conversationId ?? crypto.randomUUID());
  const [project, setProject] = useState(() => rememberedProject(userId, conversationId, initialProject));
  const [workspaceName, setWorkspaceName] = useState<string>();
  const [mode, setMode] = useState<Mode>('cloud');
  const [pane, setPane] = useState<Pane>('files');
  const [cloudReady, setCloudReady] = useState(Boolean(conversationId));
  const [folder, setFolder] = useState<LocalFolder>();
  const [localProject, setLocalProject] = useState<Project>();
  const cloudDraftId = useMemo(() => crypto.randomUUID(), [workspaceId]);
  const localDraftId = useMemo(() => crypto.randomUUID(), [folder]);
  const [deployment, setDeployment] = useState<{
    source: Exclude<Source, { kind: 'deployment' }>;
    newSiteId: string;
    project?: Project;
    name: string;
  }>();
  const [sourceChoice, setSourceChoice] = useState<SourceChoice>(initialProject && !conversationId ? 'deployment' : 'workspace');
  const [selection, setSelectedFile] = useState<{ path: string; removed: boolean; version: number }>();
  const selectedFile = selection?.path;
  const [dirty, setDirty] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<string>();
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      operation.current?.abort();
      element?.close();
    };
  }, []);

  useSurfaceWave(dialog, 'coder', openingWave);

  const source = useMemo<Source | undefined>(() => {
    if (mode === 'local') return folder && { kind: 'local', files: folder };
    if (sourceChoice === 'deployment' && project) return { kind: 'deployment', project };
    if (cloudReady) return { kind: 'cloud', conversationId: workspaceId };
  }, [cloudReady, folder, mode, project, sourceChoice, workspaceId]);
  const publishingProject = mode === 'local' ? localProject : project;
  const href = deployedUrl(publishingProject);
  const title = mode === 'local' ? folder?.name : project?.project_name ?? workspaceName ?? (cloudReady ? 'Cloud workspace' : undefined);

  function mayLeaveFile() {
    if (dirty && !window.confirm('Discard unsaved changes to this file?')) return false;
    setDirty(false);
    return true;
  }

  function close() {
    if (deployment) return;
    if (mayLeaveFile()) onClose();
  }

  function selectMode(next: Mode) {
    if (mode === next && pane === 'files') return;
    if (!mayLeaveFile()) return;
    setMode(next);
    setPane('files');
    setSelectedFile(undefined);
    setNotice(undefined);
    if (next === 'local' && !folder) fileInput.current?.click();
  }

  function choosePane(next: Pane) {
    if (!mayLeaveFile()) return;
    if (menu.current) menu.current.open = false;
    setPane(next);
    setSelectedFile(undefined);
    setNotice(undefined);
  }

  function pickProject(next: Project) {
    setProject(next);
    setMode('cloud');
    setWorkspaceId(crypto.randomUUID());
    setCloudReady(false);
    setSourceChoice('deployment');
    setSelectedFile(undefined);
    setPane('files');
  }

  function openChat(file?: { path: string; content: string }, prompt?: string) {
    if (!mayLeaveFile()) return;
    onOpenChat({ project, file, prompt, conversationId: workspaceId });
  }

  function openDesign(file: { path: string; content: string }) {
    if (!mayLeaveFile()) return;
    onOpenAdvanced({ kind: 'design', ...file, project, conversationId: cloudReady ? workspaceId : undefined });
  }

  async function perform(label: string, run: (signal: AbortSignal) => Promise<string>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(label);
    setNotice(undefined);
    try {
      const message = await run(controller.signal);
      if (!controller.signal.aborted) setNotice({ message });
    } catch (error) {
      if (!controller.signal.aborted) setNotice({ message: errorText(error), error: true });
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setPending(undefined);
    }
  }

  function openNewProjectChat() {
    if (!mayLeaveFile()) return;
    if (menu.current) menu.current.open = false;
    const next = crypto.randomUUID();
    if (!cloudReady) {
      onOpenChat({ project, conversationId: next });
      return;
    }
    void perform('Opening a new project chat…', async signal => {
      const descriptor = object(await request(`${conversationWorkspace(workspaceId)}?metadata_only=1`, { signal }));
      const workspace = optionalText(descriptor?.workspace_id);
      if (workspace) {
        await request(`/api/workspaces/${encodeURIComponent(workspace)}/restore`, {
          method: 'POST', signal, timeoutMs: 90_000, body: { conversation_id: next },
        });
      }
      if (!signal.aborted) onOpenChat({ project, conversationId: next });
      return 'Coder chat opened.';
    });
  }

  function loadRecent(row: { name: string; conversationId: string; project?: Project }) {
    void perform('Reopening cloud workspace…', async signal => {
      const result = object(await request(`${conversationWorkspace(row.conversationId)}/open`, { method: 'POST', signal, timeoutMs: 90_000 }));
      if (result?.runtime_available !== true && result?.restored !== true) throw new Error('This workspace has no available files to restore.');
      setMode('cloud');
      setProject(rememberedProject(userId, row.conversationId, row.project));
      setWorkspaceName(row.name);
      setWorkspaceId(row.conversationId);
      setCloudReady(true);
      setSourceChoice('workspace');
      setPane('files');
      return `${row.name} opened.`;
    });
  }

  function clone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const repoUrl = optionalText(data.get('repository')) ?? '';
    const branch = optionalText(data.get('branch')) ?? '';
    void perform('Cloning repository…', async signal => {
      const body = parseClone(repoUrl, branch);
      const result = object(await request(`${conversationWorkspace(workspaceId)}/github/clone`, { method: 'POST', body, signal, timeoutMs: 90_000 }));
      if (!result || typeof result.folder !== 'string') throw new Error('The cloud workspace did not confirm the clone.');
      setMode('cloud');
      setWorkspaceName(result.folder);
      setCloudReady(true);
      setSourceChoice('workspace');
      setSelectedFile(undefined);
      setPane('files');
      setRevision(number => number + 1);
      return optionalText(result.warning) ?? `Cloned ${result.folder}${typeof result.branch === 'string' ? ` · ${result.branch}` : ''}.`;
    });
  }

  function copyToCloud() {
    if (!folder || !window.confirm(`Copy files from "${folder.name}" to a new cloud workspace? Files under .git, node_modules, and other cache folders stay local.`)) return;
    void perform('Copying working files to Cloud…', async signal => {
      const next = crypto.randomUUID();
      const entries = await localTransfer(folder, signal);
      const result = object(await request(`${conversationWorkspace(next)}/import-local`, {
        method: 'POST', signal, timeoutMs: 120_000, body: { context: { workspace_mode: 'cloud', project_name: folder.name }, entries },
      }));
      if (!result?.binding) throw new Error('The server did not confirm the cloud transfer.');
      setWorkspaceId(next);
      setProject(undefined);
      setWorkspaceName(folder.name);
      setMode('cloud');
      setCloudReady(true);
      setSourceChoice('workspace');
      setSelectedFile(undefined);
      const count = typeof result.file_count === 'number' ? result.file_count : entries.length;
      return `Cloud workspace ready (${count} ${count === 1 ? 'file' : 'files'} copied).`;
    });
  }

  function checkpoint() {
    if (!cloudReady) return;
    void perform('Saving cloud checkpoint…', async signal => {
      const result = object(await request(`${conversationWorkspace(workspaceId)}/checkpoints`, { method: 'POST', signal, timeoutMs: 90_000 }));
      const saved = object(result?.checkpoint);
      if (!saved) throw new Error('No cloud files are ready to checkpoint.');
      return typeof saved.file_count === 'number' ? `Cloud checkpoint saved (${saved.file_count} files).` : 'Cloud checkpoint saved.';
    });
  }

  function reviewDeployment(target = publishingProject) {
    if (!source || source.kind === 'deployment' || !mayLeaveFile()) return;
    setSelectedFile(undefined);
    setDeployment({
      source, project: target, name: title ?? 'Coder Workspace Site',
      newSiteId: source.kind === 'local' ? localDraftId : cloudDraftId,
    });
  }

  function published(live: Project) {
    if (deployment?.source.kind === 'local') {
      setLocalProject(live);
      if (project?.site_id !== live.site_id) return;
    }
    setProject(live);
    try {
      localStorage.setItem(publishedProjectKey(userId, workspaceId), JSON.stringify(live));
    } catch {
      setNotice({ message: 'Site published. Open it again from Account → Deployments.' });
    }
  }

  function closeProject() {
    if (!mayLeaveFile()) return;
    if (menu.current) menu.current.open = false;
    setWorkspaceId(crypto.randomUUID());
    setProject(undefined);
    setWorkspaceName(undefined);
    setCloudReady(false);
    setFolder(undefined);
    setLocalProject(undefined);
    setSelectedFile(undefined);
    setMode('cloud');
    setSourceChoice('workspace');
    setPane('files');
    setNotice(undefined);
  }

  return <dialog ref={dialog} className="coder-window" data-theme={theme} data-preview={Boolean(selectedFile && source)} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="coder-layout">
      <aside className="coder-sidebar" aria-label="Coder files sidebar">
        <div className="coder-super-header">
          <button type="button" className="coder-icon-button" aria-label="Refresh files" title="Refresh files"
            onClick={() => setRevision(value => value + 1)} disabled={Boolean(pending)}><CoderIcon name="refresh" /></button>
          <div className="coder-modes" role="group" aria-label="Workspace mode">
            <button type="button" className="coder-mode" aria-pressed={mode === 'cloud' && pane === 'files'} onClick={() => selectMode('cloud')} disabled={Boolean(pending)}><CoderIcon name="cloud" />Cloud</button>
            <button type="button" className="coder-mode" aria-pressed={mode === 'local' && pane === 'files'} onClick={() => selectMode('local')} disabled={Boolean(pending)}><CoderIcon name="laptop" />Local</button>
            <button type="button" className="coder-mode" aria-pressed={pane === 'github'} onClick={() => choosePane(pane === 'github' ? 'files' : 'github')} disabled={Boolean(pending)}><CoderIcon name="source" />GitHub</button>
          </div>
        </div>
        <header className="coder-header">
          <span className="coder-project-icon"><CoderIcon name="code" /></span>
          <div className="coder-project-identity">
            <div className="coder-project-label">
              <h2 id={titleId}>Coder Workspace</h2>
              <details className="coder-menu" ref={menu}>
                <summary className="coder-icon-button" aria-label="Project actions" title="Open or switch project"><CoderIcon name="down" /></summary>
                <div className="coder-menu-items">
                  <button type="button" disabled={Boolean(pending)} onClick={() => { if (menu.current) menu.current.open = false; if (mayLeaveFile()) fileInput.current?.click(); }}>Open folder…</button>
                  <button type="button" disabled={Boolean(pending)} onClick={() => choosePane('recent')}>Recent projects…</button>
                  <button type="button" disabled={!cloudReady || Boolean(pending)} onClick={() => { if (menu.current) menu.current.open = false; checkpoint(); }}>Save cloud checkpoint</button>
                  <button type="button" disabled={Boolean(pending)} onClick={() => choosePane('github')}>Clone repository…</button>
                  <button type="button" disabled={Boolean(pending)} onClick={() => choosePane('deployments')}>Open deployed project…</button>
                  <hr />
                  <button type="button" disabled={Boolean(pending)} onClick={openNewProjectChat}>New chat in this project</button>
                  <button type="button" disabled={Boolean(pending)} onClick={closeProject}>Close project</button>
                </div>
              </details>
            </div>
            <p>{title || 'No active project'}</p>
          </div>
          <button type="button" className="coder-icon-button" aria-label="Exit Coder Mode" title="Exit Coder Mode" onClick={close}><CoderIcon name="exit" /></button>
          <button type="button" className="coder-icon-button" aria-label="Hide project panel" title="Hide project panel" onClick={close}><CoderIcon name="close" /></button>
        </header>
        <input type="file" webkitdirectory="" multiple hidden ref={fileInput} onChange={event => {
          const next = makeLocalFolder(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = '';
          if (!next) return;
          setFolder(next); setLocalProject(undefined); setSelectedFile(undefined); setMode('local'); setPane('files');
        }} />
        {pending && <p className="coder-status coder-window-status" role="status">{pending}</p>}
        {notice && <p className="coder-status coder-window-status" data-error={notice.error || undefined} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
        {pane === 'files' && ((source && source.kind !== 'deployment') || href) && <section className="coder-publish-bar" aria-label="Website deployment">
          <div>
            <h3>Website deployment</h3>
            <p className="coder-status">{publishingProject?.hostname || 'Preview and publish static site files.'}</p>
          </div>
          <div className="coder-deploy-actions">
            {source && source.kind !== 'deployment' && <button type="button" className="coder-button coder-primary" onClick={() => reviewDeployment()} disabled={Boolean(pending)}>
              <CoderIcon name="preview" />{publishingProject ? 'Preview & deploy update' : 'Preview & deploy'}
            </button>}
            {source?.kind === 'local' && !localProject && project && <button type="button" className="coder-button"
              onClick={() => reviewDeployment(project)} disabled={Boolean(pending)}>Update {project.project_name}</button>}
            {href && <a className="coder-button" href={href} target="_blank" rel="noopener noreferrer"><CoderIcon name="external" />Open live site</a>}
          </div>
        </section>}
        <div className="coder-sidebar-body">
          {pane === 'files' && <>
            {project && mode === 'cloud' && <div className="coder-sources" aria-label="File sources" role="group">
              {(['workspace', 'deployment'] as const).map(choice => <button key={choice} type="button" className="coder-mode"
                aria-pressed={sourceChoice === choice} onClick={() => {
                  if (!mayLeaveFile()) return;
                  setSourceChoice(choice); setSelectedFile(undefined);
                }}>{choice === 'workspace' ? 'Workspace' : 'Deployment'}</button>)}
            </div>}
            {source ? <FileTree source={source} request={request} selected={selectedFile} revision={revision}
              onFileChanged={removed => setSelectedFile(last => last && last.path === selectedFile
                ? { ...last, removed, version: last.version + 1 } : last)}
              onPick={path => {
                if (path !== selectedFile && mayLeaveFile()) setSelectedFile({ path, removed: false, version: 0 });
              }} /> : <div className="coder-empty">
              <CoderIcon name="folder" /><p>{mode === 'local' ? 'Select a local folder to start.' : 'Send a Coder chat message or open a deployed project to start.'}</p>
              <button className="coder-button" type="button" onClick={mode === 'local' ? () => fileInput.current?.click() : () => choosePane('deployments')}>
                {mode === 'local' ? 'Open folder…' : 'Open deployed project…'}
              </button>
            </div>}
            {folder && mode === 'local' && <button className="coder-button coder-local-copy" type="button" onClick={copyToCloud} disabled={Boolean(pending)}>
              <CoderIcon name="cloud" />Copy working files to Cloud
            </button>}
          </>}
          {pane === 'github' && <SourceControl request={request} conversationId={cloudReady ? workspaceId : undefined} onClone={clone} pending={Boolean(pending)} />}
          {pane === 'recent' && <>
            <h3 className="coder-pane-title">Recent projects</h3>
            <RecentProjects request={request} onPick={loadRecent} pending={Boolean(pending)} />
          </>}
          {pane === 'deployments' && <>
            <h3 className="coder-pane-title">Open deployed project</h3>
            <DeployedProjects request={request} onPick={pickProject} />
          </>}
        </div>
        <footer className="coder-sidebar-footer">
          <button type="button" className="coder-button coder-primary" onClick={() => openChat()} disabled={Boolean(pending)}><CoderIcon name="chat" />Open Coder chat</button>
        </footer>
      </aside>
      {selectedFile && source && <section className="coder-preview" aria-label="File preview">
        <header className="coder-preview-head"><div><h3>{selectedFile.split('/').at(-1)}</h3><p>{selectedFile}</p></div>
          <button type="button" className="coder-icon-button" aria-label="Close file preview" title="Close file preview"
            onClick={() => { if (mayLeaveFile()) setSelectedFile(undefined); }}><CoderIcon name="close" /></button>
        </header>
        <FilePreview key={`${workspaceId}:${source.kind}:${selectedFile}`} source={source} path={selectedFile} request={request}
          change={selection}
          onDirty={setDirty} onUseFile={file => openChat(file)} onDesign={openDesign} />
      </section>}
    </div>
    {deployment && <CoderDeployment {...deployment} request={request} onClose={() => setDeployment(undefined)} onPublished={published} />}
  </dialog>;
}
