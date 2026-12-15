import { defaultTreeAdapter, parse, serialize, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import type { ApiRequest } from '../account-api';
import { readFile, type Source } from '../coder/coder-model';

export type Changes = Map<number, { text?: string; style?: string }>;
const blocked = new Set(['script', 'base', 'iframe', 'object', 'embed', 'meta', 'portal', 'template', 'noscript']);
const policy = "default-src 'none'; style-src 'unsafe-inline' https:; img-src https: data:; font-src https: data:; form-action 'none'; base-uri 'none'";
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

export function designDocument(html: string) {
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const nodes: Tree.Element[] = [];
  const marker = 'data-editor-' + crypto.randomUUID();
  const asset = marker + '-asset';
  function visit(parent: Tree.ParentNode, visible: boolean) {
    parent.childNodes = parent.childNodes.filter(child => !child.sourceCodeLocation || !('tagName' in child) || !blocked.has(child.tagName));
    for (const node of parent.childNodes) {
      if (!('tagName' in node)) continue;
      node.attrs = node.attrs.filter(({ name }) => !/^(on|autofocus$|contenteditable$|srcset$|ping$|download$)/i.test(name));
      // A relative URL in srcdoc would otherwise fetch from the editor's own origin.
      const resource = node.attrs.find(attr => (node.tagName === 'img' && attr.name === 'src')
        || (node.tagName === 'link' && attr.name === 'href'));
      if (resource && !/^(https:|data:|\/\/)/i.test(resource.value.trim())) resource.name = asset;
      if (node.tagName === 'head') {
        node.childNodes.unshift(defaultTreeAdapter.createElement('meta', node.namespaceURI, [
          { name: 'http-equiv', value: 'Content-Security-Policy' }, { name: 'content', value: policy },
        ]));
      }
      if (visible && node.sourceCodeLocation?.startTag && node.namespaceURI.endsWith('/xhtml')
        && !['style', 'link', 'title', 'textarea', 'xmp', 'plaintext', 'noembed', 'noframes'].includes(node.tagName)) {
        node.attrs.push({ name: marker, value: String(nodes.push(node) - 1) });
      }
      visit(node, visible || node.tagName === 'body');
    }
  }
  visit(doc, false);
  const preview = serialize(doc);
  function textNode(id: number) {
    const node = nodes[id];
    const [child] = node.childNodes;
    const loc = child?.sourceCodeLocation;
    if (node.childNodes.length === 1 && child && 'value' in child && loc &&
        loc.startOffset >= (node.sourceCodeLocation?.startTag?.endOffset ?? Infinity)
        && !html.slice(loc.startOffset, loc.endOffset).includes('</')) return child;
  }
  function output(changes: Changes) {
    const patches: { start: number; end: number; value: string }[] = [];
    for (const [id, change] of changes) {
      const node = nodes[id];
      const loc = node.sourceCodeLocation;
      if (!loc?.startTag) throw new Error('Cannot locate the edited tag.');
      if (change.style !== undefined) {
        const attr = loc.attrs?.style;
        const start = loc.startTag.startOffset + 1 + node.tagName.length;
        patches.push({ start: attr?.startOffset ?? start, end: attr?.endOffset ?? start,
          value: (attr ? '' : ' ') + 'style="' + escape(change.style) + '"' });
      }
      const text = textNode(id)?.sourceCodeLocation;
      if (text && change.text !== undefined) patches.push({ start: text.startOffset, end: text.endOffset, value: escape(change.text) });
    }
    let offset = 0;
    const parts = [];
    for (const patch of patches.sort((a, b) => a.start - b.start)) {
      if (patch.start < offset) throw new Error('Overlapping edits. Undo the last change and try again.');
      parts.push(html.slice(offset, patch.start), patch.value);
      offset = patch.end;
    }
    return parts.join('') + html.slice(offset);
  }
  return { preview, marker, asset, nodes, textNode, output };
}

async function readAsset(source: Source, path: string, request: ApiRequest, signal: AbortSignal) {
  const css = /\.css$/i.test(path);
  if (source.kind !== 'local' || css) {
    const file = await readFile(source, path, request, signal);
    if (file.truncated) return;
    if (css) return file.binary ? undefined : file.content;
    if (file.base64) {
      const ext = path.split('.').pop()?.toLowerCase();
      return 'data:image/' + (ext === 'svg' ? 'svg+xml' : ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + file.base64;
    }
    if (/\.svg$/i.test(path) && !file.binary) return 'data:image/svg+xml,' + encodeURIComponent(file.content);
  } else {
    const file = source.files.files.get(path);
    if (file && file.size <= 4_000_000) return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
}

export async function loadAssets(doc: Document, asset: string, source: Source, path: string, request: ApiRequest, signal: AbortSignal) {
  const targets = new Map<string, Element[]>();
  let missing = 0;
  for (const node of doc.querySelectorAll('link[rel~="stylesheet"],img')) {
    const raw = node.getAttribute(asset)?.trim();
    if (!raw || /^(?:[a-z]+:|\/\/|#)/i.test(raw)) continue;
    try {
      const url = new URL(raw, new URL(path, 'https://workspace.invalid/'));
      const key = decodeURIComponent(url.pathname.slice(1));
      if (url.hostname !== 'workspace.invalid' || /[\\\x00]|(^|\/)\.\.?($|\/)/.test(key)) continue;
      if (!(node.localName === 'img' ? /\.(png|gif|webp|jpe?g|svg|avif)$/i : /\.css$/i).test(key)) continue;
      if (!targets.has(key) && targets.size >= 48) { missing++; continue; }
      targets.set(key, [...(targets.get(key) ?? []), node]);
    } catch { missing++; }
  }
  const entries = targets.entries();
  async function load() {
    for (const [key, elements] of entries) {
      if (signal.aborted) return;
      try {
        const data = await readAsset(source, key, request, signal);
        if (signal.aborted) return;
        if (data === undefined) { missing++; continue; }
        for (const element of elements) {
          if (element.localName === 'img') element.setAttribute('src', data);
          else {
            const style = doc.createElement('style');
            style.media = element.getAttribute('media') ?? '';
            style.textContent = data;
            element.replaceWith(style);
          }
        }
      } catch { missing++; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, targets.size) }, load));
  return missing;
}
