import { init, parse as importsOf } from 'es-module-lexer';
import { serialize, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import type { ApiRequest } from '../account-api';
import { base64, conversationWorkspace, loadFileRows, readFile, type Source } from '../coder/coder-model';
import { object } from '../account/services/service-data';
import { planStaticSite } from '../coder/coder-deployment';
import { designDocument } from './design-document';
import bridge from './design-frame.js?raw';
import { properties } from './DesignInspector';

const root = 'https://design.invalid/';
const data = (type: string, text: string) => 'data:' + type + ';base64,' + base64(new TextEncoder().encode(text));
const encode = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');
const policy = "default-src 'none'; script-src 'unsafe-inline' data: https:; style-src 'unsafe-inline' data: https:; img-src https: data: blob:; font-src https: data:; media-src data: blob: https:; connect-src data:; form-action 'none'; base-uri https://design.invalid";

export async function loadDesign(source: Source, request: ApiRequest, signal: AbortSignal, page?: { path: string; fragment?: string }) {
  const rows = await loadFileRows(source, request, signal);
  const build = rows.find(row => /^(dist|build|out)\/index\.html?$/i.test(row.path));
  const compiled = build && rows.some(row => /\.(tsx?|jsx|vue|svelte)$/i.test(row.path));
  const plan = planStaticSite(compiled ? rows.filter(row => row.path.startsWith(build.path.split('/')[0] + '/')) : rows, 'design');
  const pages = plan.files.filter(file => file.content_type === 'text/html' && file.path === file.sourcePath.slice(plan.folder.length));
  const current = pages.find(file => file.sourcePath === (page?.path ?? plan.entry));
  if (!current) throw new Error('The requested page is no longer available.');
  const entry = await readFile(source, current.sourcePath, request, signal);
  if (entry.truncated || entry.binary) throw new Error('The website entry is too large or is not HTML.');
  const model = designDocument(entry.content);
  const files = new Map(plan.files.map(file => [file.path, file]));
  const reads = new Map<string, ReturnType<typeof readFile>>();
  function read(path: string) {
    const task = reads.get(path) ?? readFile(source, path, request, signal);
    reads.set(path, task);
    return task;
  }
  const urls = new Map<string, string>();
  const pending = new Map<string, Promise<string>>();
  const missing = new Set<string>();
  const imports: Record<string, string> = {};
  const token = crypto.randomUUID();
  let bytes = 0;
  function resolve(ref: string, from = current?.path ?? '') {
    if (!ref || /^(?:[a-z]+:|\/\/|#)/i.test(ref)) return;
    try {
      const url = new URL(ref, new URL(from, root));
      if (url.origin === 'https://design.invalid') return decodeURIComponent(url.pathname.slice(1));
    } catch { missing.add(ref); }
  }

  async function rewriteCss(text: string, path: string, stack: string[]) {
    const refs = [...text.matchAll(/(?:url\(\s*|@import\s+)(?:"([^"]+)"|'([^']+)'|([^"'()\s]+))/gi)];
    for (const match of refs.reverse()) {
      const reference = match[1] ?? match[2] ?? match[3];
      const key = resolve(reference, path);
      if (!key) continue;
      const offset = match.index + match[0].lastIndexOf(reference);
      text = text.slice(0, offset) + await asset(key, stack) + text.slice(offset + reference.length);
    }
    return text;
  }
  async function rewriteScript(text: string, path: string, stack: string[]) {
    await init;
    const [links] = importsOf(text);
    for (const link of [...links].reverse()) {
      if (!link.n || !/^[./]/.test(link.n)) continue;
      const key = resolve(link.n, path);
      if (!key) continue;
      const specifier = new URL(key, root).href;
      if (!stack.includes(key)) imports[specifier] = await asset(key, stack);
      text = text.slice(0, link.s) + (link.d >= 0 ? JSON.stringify(specifier) : specifier) + text.slice(link.e);
    }
    for (const match of text.matchAll(/["'`]([^"'\s`]+\.(?:json|svg|png|webp|jpe?g|gif))["'`]/gi)) {
      const key = resolve(match[1]);
      if (key && files.has(key)) await asset(key, stack);
    }
    return text;
  }
  async function load(path: string, stack: string[]) {
    const file = files.get(path);
    if (!file || file.content_type === 'text/html') { missing.add(path); return 'data:,'; }
    if (pending.size >= 160) throw new Error('Design supports up to 160 linked files.');
    const result = await read(file.sourcePath);
    bytes += result.base64?.length ?? result.content.length;
    if (bytes > 32_000_000) throw new Error('The linked files exceed the Design preview size limit.');
    if (result.truncated && !result.base64) throw new Error('Incomplete asset: ' + path);
    const type = file.content_type;
    let text = result.content;
    if (result.truncated && result.base64 && !result.binary) {
      text = new TextDecoder().decode(Uint8Array.from(atob(result.base64), c => c.charCodeAt(0)));
    }
    const next = [...stack, path];
    if (type === 'text/css') text = await rewriteCss(text, path, next);
    if (type === 'text/javascript') text = await rewriteScript(text, path, next);
    const url = result.binary ? 'data:' + type + ';base64,' + result.base64 : data(type, text);
    urls.set(path, url);
    if (type === 'text/javascript') imports[new URL(path, root).href] = url;
    return url;
  }
  function asset(path: string, stack: string[] = []): Promise<string> {
    if (stack.includes(path)) return Promise.resolve('data:,');
    const task = pending.get(path) ?? load(path, stack);
    pending.set(path, task);
    return task;
  }
  const attr = (node: Tree.Element, name: string) => node.attrs.find(a => a.name === name);
  // Start independent network reads together while keeping module graph traversal ordered for cycles.
  const linked = new Set<string>();
  for (const node of model.resources) {
    if (node.tagName === 'link' && !/stylesheet|icon|preload/.test(attr(node, 'rel')?.value ?? '')) continue;
    const ref = attr(node, node.tagName === 'link' ? 'href' : 'src')?.value;
    const key = ref && resolve(ref);
    const file = key && files.get(key);
    if (file && file.content_type !== 'text/html') linked.add(file.sourcePath);
  }
  if (linked.size > 160) throw new Error('Design supports up to 160 linked files.');
  const queue = linked.values();
  await Promise.all(Array.from({ length: Math.min(5, linked.size) }, async () => {
    for (const path of queue) await read(path);
  }));
  for (const node of model.resources) {
    const tag = node.tagName;
    const child = node.childNodes[0];
    if (child && 'value' in child) {
      if (tag === 'style') child.value = await rewriteCss(child.value, current.path, []);
      if (tag === 'script' && /^(module|(?:text|application)\/javascript)?$/i.test(attr(node, 'type')?.value ?? ''))
        child.value = await rewriteScript(child.value, current.path, []);
    }
    const inline = attr(node, 'style');
    if (inline) inline.value = await rewriteCss(inline.value, current.path, []);
    const field = tag === 'link' ? 'href' : 'src';
    const url = attr(node, field);
    if (url && (tag !== 'link' || /stylesheet|icon|preload/.test(attr(node, 'rel')?.value ?? ''))) {
      const key = resolve(url.value);
      if (key) {
        if (/\.(tsx?|jsx)$/i.test(key)) throw new Error('This app needs a build. Ask Coder to build it, then open Design again.');
        url.value = await asset(key);
        node.attrs = node.attrs.filter(a => a.name !== 'integrity');
      }
    }
    const srcset = attr(node, 'srcset');
    if (srcset && !srcset.value.includes('data:')) {
      const sources = [];
      for (const part of srcset.value.split(',')) {
        const [ref, descriptor] = part.trim().split(/\s+/);
        const key = resolve(ref);
        sources.push([key ? await asset(key) : ref, descriptor].filter(Boolean).join(' '));
      }
      srcset.value = sources.join(', ');
    }
  }
  const assetUrls = Object.fromEntries([...urls].filter(([key]) => /\.(json|svg|png|webp|jpe?g|gif)$/i.test(key))
    .map(([key, value]) => [new URL(key, root).pathname, value]));
  const config = encode({ token, fragment: page?.fragment, marker: model.marker, properties, assetUrls }).replaceAll('&', '&amp;').replaceAll("'", '&#39;');
  const base = new URL(current.path.split('/').map(encodeURIComponent).join('/'), root).href;
  const prefix = `<meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><base href="${base}"><script data-config='${config}'>${bridge}</script><script type="importmap">${encode({ imports })}</script>`;
  const preview = serialize(model.doc).replace(/<head(?:\s[^>]*)?>/i, head => head + prefix);
  return { model, preview, token, pages, fragment: page?.fragment, path: current.sourcePath, revision: entry.revision, missing: [...missing], count: urls.size + 1,
    files: rows.filter(row => !row.directory) };
}

export type DesignSite = Awaited<ReturnType<typeof loadDesign>>;

export async function copyDeployment(site: DesignSite, source: Extract<Source, { kind: 'deployment' }>,
  html: string, request: ApiRequest, signal: AbortSignal) {
  const entries = [];
  let size = 0;
  const limit = 'Cloud copies support up to 4,000 files and 40 MB.';
  if (site.files.length > 4000) throw new Error(limit);
  for (let i = 0; i < site.files.length; i += 5) {
    const batch = await Promise.all(site.files.slice(i, i + 5).map(async ({ path }) => {
      const file = path === site.path ? undefined : await readFile(source, path, request, signal);
      if (file && !file.base64 && (file.truncated || file.binary)) throw new Error('Could not copy ' + path);
      const content_base64 = file?.base64 ?? base64(new TextEncoder().encode(file?.content ?? html));
      size += content_base64.length;
      if (size > 53_333_336) throw new Error(limit);
      return { path, kind: 'file', content_base64 };
    }));
    entries.push(...batch);
  }
  const id = crypto.randomUUID();
  const result = object(await request(conversationWorkspace(id) + '/import-local', {
    method: 'POST', signal, timeoutMs: 120_000,
    body: { context: { workspace_mode: 'cloud', project_name: source.project.project_name }, entries },
  }));
  if (result?.ok !== true || result.file_count !== entries.length) throw new Error('The cloud copy could not be verified.');
  return id;
}
