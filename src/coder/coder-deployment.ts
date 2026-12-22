import { initSync, parse } from 'es-module-lexer';
import type { ApiRequest } from '../account-api';
import { httpsUrl, object, optionalText } from '../account/services/service-data';
import { base64, deployedUrl, deploymentQuery, loadFileRows, parseProject, readFile, type FileRow, type Project, type Source } from './coder-model';

const siteTypes: Readonly<Record<string, string>> = {
  html: 'text/html', htm: 'text/html', css: 'text/css',
  js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml', png: 'image/png', apng: 'image/apng', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  pdf: 'application/pdf', txt: 'text/plain', xml: 'application/xml', wasm: 'application/wasm',
};

const excludedPart = /^(?:\.(?!well-known$)|(?:node_modules|venv|__pycache__|coverage|secrets?|credentials|package(?:-lock)?|tsconfig|yarn\.lock|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:$|\.))|[<>:"|?*]|[. ]$/i;
const ignoredForDetection = /(^|\/)(?:dist|build|out|docs?|examples?|tests?|__tests__|templates?)(\/|$)/i;
const sourceProject = /\.(?:[jt]sx|ts|vue|svelte|astro|py|rs|go|java|cs|rb|php)$|(?:^|\/)(?:vite\.config\.|next\.config\.|nuxt\.config\.|astro\.config\.|svelte\.config\.|angular\.json$|Dockerfile$|Cargo\.toml$|go\.mod$|Gemfile$)/i;

type EditableSource = Exclude<Source, { kind: 'deployment' }>;
export interface SitePlan {
  entry: string;
  folder: string;
  files: { sourcePath: string; path: string; content_type: string }[];
  manifests: string[];
}
export type SiteFile = { path: string; content_type: string; content_base64: string };
type DraftUpload = { deploymentId: string; version: unknown; prefix: unknown };

export function planStaticSite(rows: readonly FileRow[], purpose: 'deploy' | 'design' = 'deploy', root = ''): SitePlan {
  const paths = [...new Set(rows.filter(row => !row.directory && row.path.startsWith(root)
    && (!/(^|\/)vendor\//i.test(row.path) || /\.(css|woff2?|ttf|otf|png|jpe?g|gif|webp|svg)$/i.test(row.path))
    && !row.path.split('/').some(part => excludedPart.test(part) && part !== 'package.json'))
    .map(row => row.path))];
  const sourcePaths = paths.filter(path => !ignoredForDetection.test(path.slice(root.length)));
  if (purpose === 'deploy' && sourcePaths.some(path => sourceProject.test(path))) {
    throw new Error('This project needs a build or server. Select its exported static site folder to deploy it.');
  }
  const candidates = purpose === 'design' ? paths.filter(path => !/(^|\/)(tests?|examples?|docs?)\//i.test(path)) : sourcePaths;
  const entries = candidates.filter(path => /\.html?$/i.test(path)).sort((a, b) =>
    a.split('/').length - b.split('/').length
    || Number(!/(^|\/)index\.html?$/i.test(a)) - Number(!/(^|\/)index\.html?$/i.test(b))
    || a.localeCompare(b));
  const entry = entries[0];
  if (!entry) throw new Error('Add an HTML entry file to open this workspace as a website.');
  const folder = entry.slice(0, entry.lastIndexOf('/') + 1);
  const files = paths.flatMap(sourcePath => {
    if (!sourcePath.startsWith(folder) || sourcePath.split('/').some(part => excludedPart.test(part))) return [];
    const extension = sourcePath.split('.').at(-1)?.toLowerCase() ?? '';
    if (!Object.hasOwn(siteTypes, extension)) return [];
    return [{ sourcePath, path: sourcePath.slice(folder.length), content_type: siteTypes[extension] }];
  });
  // Keep the original page for links and add the canonical entry for the hosting router.
  if (!files.some(file => file.path === 'index.html')) {
    files.push({ sourcePath: entry, path: 'index.html', content_type: 'text/html' });
  }
  return { entry, folder, files, manifests: sourcePaths.filter(path => /(^|\/)package\.json$/i.test(path)) };
}

async function fullFile(path: string, source: Source, request: ApiRequest, signal: AbortSignal) {
  signal.throwIfAborted();
  let response;
  if (source.kind === 'cloud') {
    response = await request('/api/project/workspace/file-content', { method: 'POST', signal, body: { conversation_id: source.conversationId, path } });
  } else {
    const query = deploymentQuery(source.project);
    query.set('path', path);
    query.set('include_base64', '1');
    response = await request(`/api/deploy/file-content?${query}`, { signal });
  }
  const encoded = object(response)?.content_base64;
  if (typeof encoded !== 'string') throw new Error(`Could not read the full contents of ${path}.`);
  return encoded;
}

export async function prepareSite(source: EditableSource, request: ApiRequest, signal: AbortSignal,
  root = '', onFolders?: (folders: string[]) => void) {
  const rows = await loadFileRows(source, request, signal);
  signal.throwIfAborted();
  const folders = rows.filter(row => !row.directory && /\/index\.html?$/i.test(row.path)
    && !row.path.split('/').some(part => excludedPart.test(part)))
    .map(row => row.path.slice(0, row.path.lastIndexOf('/') + 1));
  onFolders?.([...new Set(folders)].sort());
  if (root && !folders.includes(root)) throw new Error('This build folder no longer has an index page.');
  const plan = planStaticSite(rows, 'deploy', root);
  if (plan.manifests.length > 8) throw new Error('Select a single exported static site folder.');
  for (const path of plan.manifests) {
    const file = await readFile(source, path, request, signal);
    let manifest;
    try {
      if (file.truncated || file.binary) throw new Error();
      manifest = object(JSON.parse(file.content));
      if (!manifest) throw new Error();
    } catch {
      throw new Error(`Could not verify ${path}. Check the file and try again.`);
    }
    const dependencies = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
      .flatMap(field => Object.keys(object(manifest[field]) ?? {}));
    const scripts = object(manifest.scripts);
    if (manifest.workspaces || manifest.bin || optionalText(scripts?.build)
      || ['start', 'serve', 'dev'].some(name => /(?:^|[\s;&|])(?:node|nodemon|tsx|ts-node|bun|deno)(?:\s|$)/.test(optionalText(scripts?.[name]) ?? ''))
      || dependencies.some(name => /^(?:next|nuxt|vite|webpack|parcel|react(?:-dom)?|preact|solid-js|vue|svelte|astro|gatsby|electron|express|koa|hono|fastify|@(?:angular|sveltejs|remix-run|nestjs)\/.*)$/.test(name))) {
      throw new Error('This project needs a build or server. Select its exported static site folder to deploy it.');
    }
  }
  const sizes = new Map(rows.map(row => [row.path, row.bytes]));
  if (plan.files.length > 1000 || plan.files.reduce((sum, file) => sum + (sizes.get(file.sourcePath) ?? 0), 0) > 20_000_000) {
    throw new Error('A site can contain up to 1,000 files and 20 MB.');
  }
  const files: SiteFile[] = [];
  // The hosting alias and the original entry must use the same snapshot.
  let entryContent: Promise<string> | undefined;
  function readSource(path: string) {
    if (path === plan.entry) return entryContent ??= fullFile(path, source, request, signal);
    return fullFile(path, source, request, signal);
  }
  let encodedLength = 0;
  for (let start = 0; start < plan.files.length; start += 5) {
    const batch = await Promise.all(plan.files.slice(start, start + 5).map(async ({ sourcePath, ...file }) => ({
      ...file, content_base64: await readSource(sourcePath),
    })));
    encodedLength += batch.reduce((sum, file) => sum + file.content_base64.length, 0);
    if (encodedLength > 26_666_668) throw new Error('A site can contain up to 20 MB.');
    files.push(...batch);
  }
  return { plan, files };
}

export async function compareSite(files: readonly SiteFile[], project: Project, request: ApiRequest, signal: AbortSignal) {
  const source = { kind: 'deployment', project } as const;
  const paths = new Set((await loadFileRows(source, request, signal)).filter(row => !row.directory).map(row => row.path));
  const newPaths = files.filter(file => !paths.has(file.path));
  const deleted = paths.size - (files.length - newPaths.length);
  const shared = files.filter(file => paths.has(file.path));
  let changed = 0;
  for (let start = 0; start < shared.length; start += 5) {
    const matches = await Promise.all(shared.slice(start, start + 5).map(async file =>
      file.content_base64 === await fullFile(file.path, source, request, signal)));
    changed += matches.filter(match => !match).length;
  }
  return { added: newPaths.length, changed, deleted };
}

export function suggestedSlug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 63).replace(/-+$/, '') || 'coder-site';
}

function decodeBytes(encoded: string) {
  return Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
}

const previewOrigin = 'https://workspace-preview.invalid';
function siteFileUrl(path: string) {
  return new URL(path.split('/').map(encodeURIComponent).join('/'), previewOrigin + '/');
}

async function siteZip(files: readonly SiteFile[]) {
  const { zip } = await import('fflate');
  const entries = Object.fromEntries(files.map(file => [file.path, decodeBytes(file.content_base64)]));
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    zip(entries, { level: 3 }, (error, bytes) => error ? reject(error) : resolve(new Uint8Array(bytes)));
  });
}

export async function downloadSite(files: readonly SiteFile[], name: string) {
  const url = URL.createObjectURL(new Blob([await siteZip(files)], { type: 'application/zip' }));
  const link = document.createElement('a');
  link.download = `${suggestedSlug(name)}.zip`;
  link.href = url;
  link.click();
  // Some mobile browsers open the save sheet after the click returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

// URLs can contain commas (including data URLs). Descriptors end at the next separator.
function* imageCandidates(value: string) {
  const token = /[,\s]*([^\s]+)/gy;
  let match;
  while ((match = token.exec(value))) {
    const url = match[1].replace(/,+$/, '');
    const start = token.lastIndex;
    const end = url === match[1] ? value.indexOf(',', start) : start;
    token.lastIndex = end === -1 ? value.length : end;
    if (url) yield { url, descriptor: value.slice(start, token.lastIndex).trim() };
  }
}

function rewriteImports(source: string, base: URL, resolve: (ref: string, url: URL) => void) {
  initSync();
  const [links] = parse(source);
  for (const link of [...links].reverse()) {
    if (!link.n || !/^(?:\.{1,2}\/|\/(?!\/))/.test(link.n)) continue;
    const url = new URL(link.n, base);
    resolve(link.n, url);
    const specifier = link.d >= 0 ? JSON.stringify(url.href) : url.href;
    source = source.slice(0, link.s) + specifier + source.slice(link.e);
  }
  return source;
}

export function checkSite(files: readonly SiteFile[]) {
  const byPath = new Map(files.map(file => [file.path, file]));
  const pages = new Map<string, DocumentFragment>();
  const issues = new Map<string, { path: string; message: string }>();
  const decoder = new TextDecoder();
  for (const file of files.filter(file => file.content_type === 'text/html')) {
    const template = document.createElement('template');
    template.innerHTML = decoder.decode(decodeBytes(file.content_base64));
    pages.set(file.path, template.content);
  }
  function add(path: string, message: string) {
    issues.set(JSON.stringify([path, message]), { path, message });
  }
  function checkReference(path: string, reference: string, base: URL, link = false) {
    const raw = reference.trim();
    if (!raw || (!link && raw.startsWith('#'))) return;
    try {
      const url = new URL(raw, base);
      if (url.origin !== previewOrigin) return;
      const target = decodeURIComponent(url.pathname.slice(1));
      const directory = target ? target.replace(/\/$/, '') + '/' : '';
      const candidates = link ? [target, directory + 'index.html', directory + 'index.htm'] : [target];
      const found = candidates.find(candidate => byPath.has(candidate));
      if (!found) {
        add(path, `${link ? 'Broken internal link' : 'Missing local asset'} ${raw.slice(0, 200)}`);
        return;
      }
      const fragment = decodeURIComponent(url.hash.slice(1));
      const page = link && pages.get(found);
      if (page && fragment && fragment.toLowerCase() !== 'top' && !fragment.includes(':~:text=')
        && !page.querySelector(`#${CSS.escape(fragment)}`)
        && !Array.from(page.querySelectorAll('a[name]')).some(anchor => anchor.getAttribute('name') === fragment)) {
        add(path, `Missing link anchor ${raw.slice(0, 200)}`);
      }
    } catch {
      add(path, `Invalid reference ${raw.slice(0, 200)}`);
    }
  }
  function checkCss(path: string, css: string, base: URL) {
    const references = css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(
      /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)|@import\s+(?:"([^"]*)"|'([^']*)')/gi,
    );
    for (const match of references) checkReference(path, match.slice(1).find(value => value !== undefined) ?? '', base);
  }
  for (const [path, page] of pages) {
    let base = siteFileUrl(path);
    const declaredBase = page.querySelector('base[href]')?.getAttribute('href');
    if (declaredBase) {
      try {
        base = new URL(declaredBase, base);
      } catch {
        add(path, 'Invalid base URL');
      }
    }
    if (!page.querySelector('title')?.textContent.trim()) add(path, 'Missing page title');
    if (!page.querySelector('meta[name="description" i]')?.getAttribute('content')?.trim()) add(path, 'Missing meta description');
    if (!page.querySelector('meta[name="viewport" i]')) add(path, 'Missing viewport metadata for phones');
    for (const script of page.querySelectorAll('script[type="module"]:not([src])')) {
      checkScript(path, script.textContent ?? '', base);
    }
    for (const asset of page.querySelectorAll('[src], [poster], link[rel~="stylesheet"], link[rel~="icon"], link[rel~="modulepreload"], link[rel~="manifest"]')) {
      for (const attribute of ['src', 'poster', 'href']) checkReference(path, asset.getAttribute(attribute) ?? '', base);
    }
    for (const asset of page.querySelectorAll('img[srcset], source[srcset]')) {
      for (const { url } of imageCandidates(asset.getAttribute('srcset') ?? '')) checkReference(path, url, base);
    }
    for (const anchor of page.querySelectorAll('a[href], area[href]')) checkReference(path, anchor.getAttribute('href') ?? '', base, true);
    for (const image of page.querySelectorAll('img:not([alt])')) add(path, `Image is missing alt text ${image.getAttribute('src') ?? ''}`.trim());
    for (const style of page.querySelectorAll('style, [style]')) checkCss(path, style.getAttribute('style') ?? style.textContent ?? '', base);
  }
  function checkScript(path: string, source: string, base: URL) {
    try {
      rewriteImports(source, base, ref => checkReference(path, ref, base));
    } catch {
      add(path, 'Could not verify JavaScript imports');
    }
  }
  for (const file of files.filter(file => file.content_type === 'text/javascript')) {
    checkScript(file.path, decoder.decode(decodeBytes(file.content_base64)), siteFileUrl(file.path));
  }
  for (const file of files.filter(file => file.content_type === 'text/css')) {
    checkCss(file.path, decoder.decode(decodeBytes(file.content_base64)), siteFileUrl(file.path));
  }
  return [...issues.values()];
}

export function renderSitePreview(files: readonly SiteFile[]) {
  const byPath = new Map(files.map(file => [file.path, file]));
  const entry = byPath.get('index.html');
  if (!entry) return '';
  const decoder = new TextDecoder();
  function resolve(reference: string, from: string) {
    try {
      const url = new URL(reference, siteFileUrl(from));
      return url.origin === previewOrigin ? byPath.get(decodeURIComponent(url.pathname.slice(1))) : undefined;
    } catch {
      return undefined;
    }
  }
  function rewriteCss(css: string, from: string) {
    return css.replace(/url\(\s*(?:'([^']*)'|"([^"]*)"|([^\s)]+))\s*\)/gi, (match, single, double, bare) => {
      const reference = String(single ?? double ?? bare);
      if (/^(?:data:|#)/i.test(reference)) return match;
      const asset = resolve(reference, from);
      return asset && asset.content_type !== 'text/css'
        ? `url("data:${asset.content_type};base64,${asset.content_base64}")` : 'url("")';
    });
  }
  const imports: Record<string, string> = {};
  const modules = new Map<string, string>();
  function scriptSource(source: string, path: string) {
    try {
      return rewriteImports(source, siteFileUrl(path), (_, url) => {
        const target = resolve(url.href, path);
        if (target?.content_type === 'text/javascript') imports[url.href] = moduleUrl(target);
      });
    } catch {
      return source;
    }
  }
  function moduleUrl(file: SiteFile): string {
    const cached = modules.get(file.path);
    if (cached) return cached;
    const key = siteFileUrl(file.path).href;
    modules.set(file.path, key);
    const source = scriptSource(decoder.decode(decodeBytes(file.content_base64)), file.path);
    const data = 'data:text/javascript;base64,' + base64(new TextEncoder().encode(source));
    modules.set(file.path, data);
    imports[key] = data;
    return data;
  }
  function assetUrl(reference: string, from: string) {
    if (/^(?:data:|#)/i.test(reference)) return reference;
    const asset = resolve(reference, from);
    if (!asset) return undefined;
    if (asset.content_type === 'text/javascript') return moduleUrl(asset);
    const body = asset.content_type === 'text/css'
      ? base64(new TextEncoder().encode(rewriteCss(decoder.decode(decodeBytes(asset.content_base64)), asset.path)))
      : asset.content_base64;
    return `data:${asset.content_type};base64,${body}`;
  }
  // Parse in an inert document. The iframe also has a unique origin and a restrictive CSP.
  const parsed = new DOMParser().parseFromString(decoder.decode(decodeBytes(entry.content_base64)), 'text/html');
  parsed.querySelectorAll('base, meta[http-equiv], iframe, object, embed, link:not([rel="stylesheet"], [rel="icon"])').forEach(element => element.remove());
  const policy = parsed.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";
  parsed.head.prepend(policy);
  for (const element of parsed.querySelectorAll('[src], [poster], [srcset], [href], [style], style')) {
    const srcset = element.getAttribute('srcset');
    if (srcset !== null) {
      const candidates = [];
      for (const { url, descriptor } of imageCandidates(srcset)) {
        const data = assetUrl(url, entry.path);
        if (data) candidates.push(descriptor ? data + ' ' + descriptor : data);
      }
      if (candidates.length) element.setAttribute('srcset', candidates.join(', '));
      else element.removeAttribute('srcset');
    }
    for (const attribute of ['src', 'poster', 'href']) {
      const reference = element.getAttribute(attribute);
      if (reference === null) continue;
      const navigates = attribute === 'href' && element.matches('a, area');
      const value = navigates ? (reference.startsWith('#') ? reference : undefined) : assetUrl(reference, entry.path);
      if (value) element.setAttribute(attribute, value);
      else element.removeAttribute(attribute);
    }
    const inlineStyle = element.getAttribute('style');
    if (inlineStyle) element.setAttribute('style', rewriteCss(inlineStyle, entry.path));
    if (element.localName === 'style') element.textContent = rewriteCss(element.textContent ?? '', entry.path);
  }
  for (const script of parsed.querySelectorAll('script[type="module"]:not([src])')) {
    script.textContent = scriptSource(script.textContent ?? '', entry.path);
  }
  if (Object.keys(imports).length) {
    const map = parsed.createElement('script');
    map.type = 'importmap';
    map.textContent = JSON.stringify({ imports }).replaceAll('<', '\\u003c');
    policy.after(map);
  }
  return '<!doctype html>' + parsed.documentElement.outerHTML;
}

export async function publishSite({
  siteId, project, name, slug, files, uploaded, onUploaded, request, signal,
}: {
  siteId: string; project?: Project; name: string; slug: string; files: readonly SiteFile[];
  uploaded?: DraftUpload; onUploaded: (upload: DraftUpload) => void; request: ApiRequest; signal: AbortSignal;
}): Promise<Project> {
  const body = { site_id: siteId };
  if (!uploaded) {
    if (!project) {
      await request('/api/deploy/site/init', { method: 'POST', signal, body: { ...body, project_name: name, slug } });
      await request('/api/deploy/assign-subdomain', { method: 'POST', signal, body });
    }
    const response = object(await request('/api/deploy/upload-site', {
      method: 'POST', signal, timeoutMs: 120_000, body: { ...body, files },
    }));
    const deploymentId = optionalText(response?.deployment_id);
    if (!deploymentId) throw new Error('The upload did not return a deployment ID. Check Deployments before retrying.');
    uploaded = { deploymentId, version: response?.version, prefix: response?.r2_prefix };
    onUploaded(uploaded);
  }
  const activation = object(await request('/api/deploy/activate', {
    method: 'POST', signal, timeoutMs: 120_000, body: { ...body, deployment_id: uploaded.deploymentId },
  }));
  const url = httpsUrl(activation?.url);
  const result = parseProject({
    ...body, project_name: name, slug, hostname: url?.host, deployment_id: uploaded.deploymentId,
    version: uploaded.version, r2_prefix: uploaded.prefix, deployment_status: 'active',
  });
  if (activation?.active === false || !result || !deployedUrl(result)) {
    throw new Error('The server did not confirm a live URL. Check Deployments before retrying.');
  }
  return result;
}

export type { DraftUpload };
