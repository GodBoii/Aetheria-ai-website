import type { ApiRequest } from '../account-api';
import { object } from '../account/services/service-data';
import { loadFileRows, readFile, type Project, type Source } from './coder-model';

// The authenticated callback belongs to one signed-in session. No file data goes to disk.
const sessions = new WeakMap<ApiRequest, Map<string, ReturnType<typeof createCache>>>();
const budget = 24 * 1024 * 1024;

function createCache(request: ApiRequest) {
  const reads = new Map<string, Promise<unknown>>();
  let bytes = 0;
  let generation = 0;
  const cached: ApiRequest = async (url, options) => {
    if (!/^\/api\/deploy\/(files|file-content)\?/.test(url) || (options?.method ?? 'GET') !== 'GET')
      return request(url, options);
    options?.signal?.throwIfAborted();
    let task = reads.get(url);
    if (!task) {
      // A disappearing file tree must not cancel a read already shared with Design.
      const current = generation;
      task = request(url, { ...options, signal: undefined }).then(value => {
        if (generation !== current) return value;
        const result = object(value);
        const tree = url.startsWith('/api/deploy/files?');
        const valid = tree ? Array.isArray(result?.files) : typeof result?.content === 'string'
          || (result?.is_binary === true && typeof result.content_base64 === 'string');
        const size = [result?.content, result?.content_base64].reduce<number>((sum, field) =>
          sum + (typeof field === 'string' ? field.length * 2 : 0), 0);
        if (!valid || reads.size > 256 || bytes + size > budget) reads.delete(url);
        else bytes += size;
        return value;
      }, error => {
        if (generation === current) reads.delete(url);
        throw error;
      });
      reads.set(url, task);
    }
    const value = await task;
    options?.signal?.throwIfAborted();
    return value;
  };
  return {
    request: cached,
    clear() { generation++; reads.clear(); bytes = 0; },
  };
}

export function deploymentCache(request: ApiRequest, project: Project) {
  if (!project.deployment_id) return createCache(request);
  const projects = sessions.get(request) ?? new Map<string, ReturnType<typeof createCache>>();
  sessions.set(request, projects);
  const key = JSON.stringify([project.site_id, project.deployment_id, project.version]);
  const cache = projects.get(key) ?? createCache(request);
  projects.delete(key);
  projects.set(key, cache);
  if (projects.size > 3) projects.delete(projects.keys().next().value ?? '');
  return cache;
}

function priority(path: string) {
  if (/(^|\/)index\.html?$/i.test(path)) return 0;
  if (/\.(css|m?js)$/i.test(path)) return 1;
  if (/\.(json|html?|svg|woff2?)$/i.test(path)) return 2;
  return 3;
}

export async function warmDeployment(source: Extract<Source, { kind: 'deployment' }>, request: ApiRequest, signal: AbortSignal) {
  const rows = await loadFileRows(source, request, signal);
  const queue = rows.filter(row => !row.directory && row.bytes <= 2_000_000 &&
    /\.(html?|css|m?js|json|svg|woff2?|png|webp|avif|jpe?g|gif)$/i.test(row.path))
    .sort((a, b) => priority(a.path) - priority(b.path) || a.bytes - b.bytes).slice(0, 96).values();
  let remaining = 6_000_000;
  async function worker() {
    for (const row of queue) {
      if (signal.aborted || remaining <= 0) return;
      if (row.bytes > remaining) continue;
      remaining -= row.bytes;
      try {
        const file = await readFile(source, row.path, request, signal);
        remaining -= Math.max(0, (file.bytes ?? file.base64?.length ?? file.content.length) - row.bytes);
      } catch {
        // Leave failed reads uncached so an explicit open can retry and report the error.
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
}
