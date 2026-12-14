import type { ApiRequest } from '../account-api';
import type { DeploymentProject } from '../account/services/AccountServices';
import { httpsUrl, list, object, optionalText } from '../account/services/service-data';

export type Project = DeploymentProject;
export type CoderChatAction = {
  project?: Project;
  prompt?: string;
  file?: { path: string; content: string };
  conversationId?: string;
};
export type CoderAdvancedAction = {
  kind: 'design';
  path: string;
  content: string;
  project?: Project;
  conversationId?: string;
};

export const rootPath = '/home/sandboxuser/workspace';
export type Source =
  | { kind: 'cloud'; conversationId: string }
  | { kind: 'deployment'; project: Project }
  | { kind: 'local'; files: LocalFolder };

export interface FileRow {
  path: string;
  directory: boolean;
  bytes: number;
}

export interface TreeNode {
  readonly path: string;
  readonly label: string;
  readonly directory: boolean;
  readonly bytes: number;
  readonly children: Map<string, TreeNode>;
}

export interface FileContent {
  content: string;
  binary: boolean;
  truncated: boolean;
  revision?: string;
  bytes?: number;
}

export interface LocalFolder {
  name: string;
  files: Map<string, File>;
}

function cleanPath(input: string, allowRootPrefix = false) {
  const path = (allowRootPrefix && input.startsWith(rootPath + '/') ? input.slice(rootPath.length + 1) : input)
    .replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  if (!path || path.length > 900) return undefined;
  const parts = path.split('/');
  if (parts.length > 64 || parts.some(part => !part || part === '.' || part === '..' || /[\u0000-\u001f\u007f]/.test(part))) return undefined;
  return path;
}

export function makeLocalFolder(files: readonly File[]): LocalFolder | undefined {
  const folder = files[0]?.webkitRelativePath.split('/')[0];
  if (!folder) return undefined;
  const rows = new Map<string, File>();
  for (const file of files) {
    const path = file.webkitRelativePath;
    if (!path.startsWith(folder + '/')) continue;
    const relative = cleanPath(path.slice(folder.length + 1));
    if (relative) rows.set(relative, file);
  }
  return { name: folder, files: rows };
}

function rowsFromResponse(data: unknown, cloud: boolean): FileRow[] {
  return list(data, 'files').flatMap(value => {
    const row = object(value);
    if (typeof row?.path !== 'string') return [];
    const path = cleanPath(row.path, cloud);
    if (!path) return [];
    return [{
      path,
      directory: row.type === 'folder' || row.type === 'directory' || row.path.endsWith('/'),
      bytes: typeof row.size === 'number' ? row.size : 0,
    }];
  });
}

export function deploymentQuery(project: Project) {
  const query = new URLSearchParams({ site_id: project.site_id });
  if (project.deployment_id) query.set('deployment_id', project.deployment_id);
  return query;
}

export interface CloudCursor {
  sandbox?: string;
  cursor?: string;
}

export async function syncCloud(conversationId: string, request: ApiRequest, signal: AbortSignal,
  previous?: CloudCursor): Promise<CloudCursor & { files: FileRow[]; removed: string[]; delta: boolean }> {
  const cursor = previous?.sandbox ? previous.cursor : undefined;
  const data = object(await request('/api/project/workspace/tree', {
    method: 'POST', signal, body: { conversation_id: conversationId, path: rootPath, cursor },
  }));
  const sandbox = optionalText(data?.sandbox_id);
  const next = { sandbox, cursor: optionalText(data?.cursor), files: rowsFromResponse(data, true) };
  if (data?.delta !== true) return { ...next, delta: false, removed: [] };
  if (!cursor) throw new Error('The server did not return a full workspace listing.');
  if (sandbox !== previous?.sandbox || (data.removed !== undefined && !Array.isArray(data.removed))) {
    return syncCloud(conversationId, request, signal);
  }
  const removed = (data.removed ?? []).flatMap((value: unknown) => {
    const path = typeof value === 'string' && cleanPath(value, true);
    return path ? [path] : [];
  });
  return { ...next, delta: true, removed };
}

export async function loadFileRows(source: Source, request: ApiRequest, signal: AbortSignal): Promise<FileRow[]> {
  if (source.kind === 'local') return Array.from(source.files.files, ([path, file]) => ({ path, directory: false, bytes: file.size }));
  if (source.kind === 'deployment') {
    return rowsFromResponse(await request(`/api/deploy/files?${deploymentQuery(source.project)}`, { signal }), false);
  }
  return (await syncCloud(source.conversationId, request, signal)).files;
}

export async function readFile(source: Source, path: string, request: ApiRequest, signal: AbortSignal): Promise<FileContent> {
  if (source.kind === 'local') {
    const file = source.files.files.get(path);
    if (!file) throw new Error('This file is no longer in the selected folder.');
    const head = await file.slice(0, 300_000).arrayBuffer();
    let content = '';
    let binary = new Uint8Array(head).includes(0);
    if (!binary) {
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: file.size > head.byteLength });
      } catch {
        binary = true;
      }
    }
    return { content, binary, truncated: file.size > head.byteLength, bytes: file.size };
  }

  let payload: unknown;
  if (source.kind === 'deployment') {
    const query = deploymentQuery(source.project);
    query.set('path', path);
    payload = await request(`/api/deploy/file-content?${query}`, { signal });
  } else {
    payload = await request('/api/project/workspace/file-content', {
      method: 'POST', signal, body: { conversation_id: source.conversationId, path },
    });
  }
  const result = object(payload);
  if (!result || (typeof result.content !== 'string' && result.is_binary !== true)) {
    throw new Error('The browser could not read this file preview.');
  }
  return {
    content: typeof result.content === 'string' ? result.content : '',
    binary: result.is_binary === true,
    truncated: result.truncated === true,
    revision: result.editable === true ? optionalText(result.content_revision) : undefined,
    bytes: typeof result.size_bytes === 'number' ? result.size_bytes : undefined,
  };
}

export function makeTree(rows: Iterable<FileRow>) {
  const root = new Map<string, TreeNode>();
  for (const row of rows) {
    const parts = row.path.split('/');
    let current = root;
    for (let index = 0; index < parts.length; index++) {
      const label = parts[index];
      const isLeaf = index === parts.length - 1;
      let node = current.get(label);
      if (!node) {
        node = { path: parts.slice(0, index + 1).join('/'), label, directory: !isLeaf || row.directory, bytes: isLeaf ? row.bytes : 0, children: new Map() };
        current.set(label, node);
      }
      current = node.children;
    }
  }
  return root;
}

function text(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : optionalText(value) ?? '';
}

export function parseProject(value: unknown, fallbackName = 'Coder Workspace'): Project | undefined {
  const row = object(value);
  if (typeof row?.site_id !== 'string') return undefined;
  return {
    site_id: row.site_id, deployment_id: text(row.deployment_id), hostname: text(row.hostname),
    project_name: text(row.project_name) || fallbackName, slug: text(row.slug),
    deployment_status: text(row.deployment_status), r2_prefix: text(row.r2_prefix), version: text(row.version),
  };
}

export function deployedUrl(project: Project | undefined) {
  const hostname = project?.hostname;
  if (!hostname || !/^[a-z\d.-]+(?::\d+)?$/i.test(hostname)) return undefined;
  return httpsUrl(`https://${hostname}`)?.href;
}

export function conversationWorkspace(id: string) {
  return `/api/conversations/${encodeURIComponent(id)}/workspace`;
}

export function parseClone(url: string, branch: string) {
  const match = /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)\/?$/i.exec(url.trim());
  if (!match) throw new Error('Enter an HTTPS GitHub repository URL, for example https://github.com/owner/repo.');
  const name = match[2].replace(/\.git$/i, '');
  if (name === '.' || name === '..' || !name || name.startsWith('.') || name.length > 100) throw new Error('Enter a valid GitHub repository name.');
  if (new TextEncoder().encode(branch).length > 255 || (branch && !/^[a-z\d_][a-z\d_.\/-]*$/i.test(branch))) {
    throw new Error('Enter a valid Git branch name.');
  }
  return { repo_url: `https://github.com/${match[1]}/${name}`, branch };
}

export function base64(bytes: Uint8Array) {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return btoa(parts.join(''));
}

const excludedDirectories = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.cache', '.next', '.nuxt']);

export async function localTransfer(folder: LocalFolder, signal: AbortSignal) {
  const files = Array.from(folder.files.entries()).filter(([path]) =>
    !path.split('/').some(part => excludedDirectories.has(part) || part.startsWith('.aetheria-checkpoint-')));
  if (!files.length) throw new Error('This folder has no files to transfer.');
  if (files.length > 4000 || files.reduce((sum, [, file]) => sum + file.size, 0) > 40_000_000) {
    throw new Error('Cloud transfers support up to 4,000 files and 40 MB.');
  }
  const entries: { path: string; kind: 'file'; content_base64: string }[] = [];
  for (const [path, file] of files) {
    signal.throwIfAborted();
    entries.push({ path, kind: 'file', content_base64: base64(new Uint8Array(await file.arrayBuffer())) });
  }
  return entries;
}
