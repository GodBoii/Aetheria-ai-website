import { useCallback, useState } from 'react';
import type { ApiRequest } from '../../account-api';
import { waveOrigin, type WaveOrigin } from '../../workspace/useSurfaceWave';
import { ServiceDialog, ServiceError, ServiceHeader, ServiceIcon } from './ServiceControls';
import { httpsUrl, list, object, optionalText, sizeText, useServiceData } from './service-data';

export interface DeploymentProject {
  site_id: string;
  project_name: string;
  hostname: string;
  slug: string;
  deployment_id: string;
  deployment_status: string;
  r2_prefix: string;
  version: string;
}

interface ProjectVersions {
  id: string;
  versions: DeploymentProject[];
}

function safeValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : optionalText(value) ?? '';
}

function parseDeployments(response: unknown): ProjectVersions[] {
  const projects = new Map<string, Map<string, DeploymentProject>>();
  for (const item of list(response, 'projects')) {
    const row = object(item);
    if (!row || typeof row.site_id !== 'string') continue;
    const versions = projects.get(row.site_id) ?? new Map<string, DeploymentProject>();
    const input = Array.isArray(row.deployments) && row.deployments.length ? row.deployments : [row];
    for (const raw of input) {
      const version = object(raw);
      if (!version) continue;
      const deployment = { ...row, ...version };
      const value: DeploymentProject = {
        site_id: row.site_id,
        project_name: safeValue(row.project_name) || 'Untitled project',
        slug: safeValue(row.slug),
        deployment_id: safeValue(deployment.deployment_id),
        deployment_status: safeValue(deployment.deployment_status).toLowerCase() || 'unknown',
        hostname: safeValue(deployment.hostname ?? row.hostname),
        r2_prefix: safeValue(deployment.r2_prefix),
        version: safeValue(deployment.version),
      };
      versions.set(value.deployment_id, value);
    }
    if (versions.size) projects.set(row.site_id, versions);
  }
  return Array.from(projects, ([id, versions]) => ({
    id,
    versions: Array.from(versions.values()).sort((a, b) =>
      Number(b.deployment_status === 'active') - Number(a.deployment_status === 'active') ||
      Number(b.version || 0) - Number(a.version || 0)),
  }));
}

function siteUrl(hostname: string) {
  if (!hostname || !/^[a-z\d.-]+(?::\d+)?$/i.test(hostname)) return undefined;
  return httpsUrl(`https://${hostname}`)?.href;
}

function DeploymentInfo({ project }: { project: DeploymentProject }) {
  return <dl className="service-info-grid service-deployment-metadata">
    <div><dt>Site ID</dt><dd>{project.site_id}</dd></div>
    <div><dt>Slug</dt><dd>{project.slug || '—'}</dd></div>
    <div><dt>Version</dt><dd>{project.version ? `v${project.version}` : '—'}</dd></div>
    <div><dt>Deployment ID</dt><dd>{project.deployment_id || '—'}</dd></div>
    <div><dt>R2 Prefix</dt><dd>{project.r2_prefix || '—'}</dd></div>
  </dl>;
}

function DeployCard({ versions, onDetails, onStartCoding }: {
  versions: DeploymentProject[];
  onDetails: (deployment: DeploymentProject) => void;
  onStartCoding?: (project: DeploymentProject, origin?: WaveOrigin) => void;
}) {
  const [id, setId] = useState(versions[0]?.deployment_id);
  const project = versions.find(version => version.deployment_id === id) ?? versions[0];
  if (!project) return null;
  const href = siteUrl(project.hostname);
  return <article className="service-card service-deploy-card">
    <div className="service-deploy-head">
      <div className="service-row-main">
        <span className="service-card-icon"><ServiceIcon name="browser" /></span>
        <div>
          <h4>{project.project_name}</h4>
          {href ? <a className="service-public-link" href={href} target="_blank" rel="noopener noreferrer">{project.hostname}</a> :
            <span className="service-meta">{project.hostname}</span>}
        </div>
        <span className="service-deploy-status" data-status={project.deployment_status}>{project.deployment_status}</span>
      </div>
      <div className="service-actions">
        {versions.length > 1 ? <select aria-label={`Version for ${project.project_name}`} value={project.deployment_id}
          onChange={event => setId(event.target.value)}>
          {versions.map(version => <option key={version.deployment_id} value={version.deployment_id}>
            v{version.version || '?'}{version.deployment_status === 'active' ? ' · Active' : ''}
          </option>)}
        </select> : project.version && <span className="service-version">v{project.version}{project.deployment_status === 'active' ? ' · Active' : ''}</span>}
        {onStartCoding && <button type="button" className="service-button" title="Start Coding Workspace"
          onClick={event => onStartCoding(project, waveOrigin(event.currentTarget, event.detail ? event : undefined))}><ServiceIcon name="code" />Code</button>}
        <button type="button" className="service-button service-icon-button" aria-label={`View details for ${project.project_name}`}
          title="View details" onClick={() => onDetails(project)}><ServiceIcon name="expand" /></button>
      </div>
    </div>
    <DeploymentInfo project={project} />
  </article>;
}

function DeploymentSource({ path, query, request }: { path: string; query: URLSearchParams; request: ApiRequest }) {
  const load = useCallback(async (signal: AbortSignal) => {
    const params = new URLSearchParams(query);
    params.set('path', path);
    const file = object(await request(`/api/deploy/file-content?${params}`, { signal }));
    if (!file) throw new Error('The server returned an unreadable file.');
    return typeof file.content === 'string' ? file.content : 'This file is binary.';
  }, [path, query, request]);
  const { state, refresh } = useServiceData(load);
  if (state.kind === 'loading') return <p role="status">Loading {path}…</p>;
  if (state.kind === 'error') return <ServiceError message={state.message} retry={refresh} />;
  return <pre className="service-text-preview">{state.value}</pre>;
}

function DeploymentDetails({ project, request, onClose }: {
  project: DeploymentProject;
  request: ApiRequest;
  onClose: () => void;
}) {
  const [query] = useState(() => {
    const params = new URLSearchParams({ site_id: project.site_id });
    if (project.deployment_id) params.set('deployment_id', project.deployment_id);
    return params;
  });
  const load = useCallback(async (signal: AbortSignal) => {
    const values = list(await request(`/api/deploy/files?${query}`, { signal }), 'files');
    return values.flatMap(value => {
      const file = object(value);
      return typeof file?.path === 'string' ? [{ path: file.path, size: sizeText(file.size), folder: file.type === 'folder' || file.path.endsWith('/') }] : [];
    });
  }, [query, request]);
  const { state, refresh } = useServiceData(load);
  const [filePath, setFilePath] = useState<string>();
  const href = siteUrl(project.hostname);
  return <ServiceDialog title={project.project_name} onClose={onClose} wide>
    <p className="service-meta">{[project.slug, project.version && `v${project.version}`].filter(Boolean).join(' · ')}</p>
    <div className="service-deploy-details">
      <div>
        <section className="service-card service-info">
          <h5>Overview</h5>
          <DeploymentInfo project={project} />
          <p className="service-meta">Status <strong>{project.deployment_status}</strong></p>
        </section>
        <section className="service-card service-info">
          <h5>Files</h5>
          {state.kind === 'loading' && <p role="status">Loading files…</p>}
          {state.kind === 'error' && <ServiceError message={state.message} retry={refresh} />}
          {state.kind === 'ready' && (state.value.length ? <ul className="service-deploy-files">
            {state.value.map(file => <li key={file.path}>
              {file.folder ? <span>{file.path}</span> : <button type="button" aria-pressed={filePath === file.path} onClick={() => setFilePath(file.path)}>
                <ServiceIcon name="file" /><span>{file.path}</span><small>{file.size}</small>
              </button>}
            </li>)}
          </ul> : <p>No files found.</p>)}
        </section>
      </div>
      <div className="service-card service-info">
        <div className="service-deploy-preview-head">
          <h5>{filePath || 'Live Preview'}</h5>
          {filePath && <button type="button" className="service-button" onClick={() => setFilePath(undefined)}>Live Preview</button>}
          {href && <a className="service-public-link" href={href} target="_blank" rel="noopener noreferrer">Open site <ServiceIcon name="external" /></a>}
        </div>
        {filePath ? <DeploymentSource key={filePath} path={filePath} query={query} request={request} /> : href
          ? <iframe className="service-site-preview" src={href} title={`Live preview of ${project.project_name}`} sandbox="allow-scripts" referrerPolicy="no-referrer" />
          : <p className="service-empty">A hostname has not been assigned.</p>}
      </div>
    </div>
  </ServiceDialog>;
}

export function Deployments({ request, onStartCoding }: {
  request: ApiRequest;
  onStartCoding?: (project: DeploymentProject, origin?: WaveOrigin) => void;
}) {
  const load = useCallback(async (signal: AbortSignal) => parseDeployments(await request('/api/deploy/projects?limit=100', { signal })), [request]);
  const { state, refresh } = useServiceData(load);
  const [detail, setDetail] = useState<DeploymentProject>();

  return <>
    <ServiceHeader title="Deployments" description="All deployed projects for your account. Use this list to identify the live site and deployment metadata."
      refresh={refresh} />
    {state.kind === 'loading' && <p className="service-empty" role="status">Loading deployments…</p>}
    {state.kind === 'error' && <ServiceError message={state.message} retry={refresh} />}
    {state.kind === 'ready' && (state.value.length > 0 ? <div className="service-list">{state.value.map(({ id, versions }) => (
      <DeployCard key={id} versions={versions} onDetails={setDetail} onStartCoding={onStartCoding} />
    ))}</div> : <p className="service-empty">No deployments found. Deploy your first project to see it here.</p>)}
    {detail && <DeploymentDetails key={`${detail.site_id}:${detail.deployment_id}`} project={detail} request={request} onClose={() => setDetail(undefined)} />}
  </>;
}
