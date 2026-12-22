import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';

export type Change = { text?: string; styles?: Record<string, string>; selector?: string; dynamicText?: boolean };
export type Changes = Map<number, Change>;
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

export function designDocument(html: string) {
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const nodes: Tree.Element[] = [];
  const resources: Tree.Element[] = [];
  const marker = 'data-editor-' + crypto.randomUUID();
  let end = html.length;
  function visit(parent: Tree.ParentNode, visible: boolean) {
    parent.childNodes = parent.childNodes.filter(child => !('tagName' in child) ||
      !['base', 'iframe', 'object', 'embed'].includes(child.tagName) &&
      !(child.tagName === 'meta' && child.attrs.some(a => a.name === 'http-equiv')));
    for (const node of parent.childNodes) {
      if (!('tagName' in node)) continue;
      if (node.tagName === 'body') end = node.sourceCodeLocation?.endTag?.startOffset ?? end;
      resources.push(node);
      if (visible && node.sourceCodeLocation?.startTag && node.namespaceURI.endsWith('/xhtml')
        && !['script', 'style', 'link', 'title', 'textarea', 'xmp', 'plaintext', 'noembed', 'noframes'].includes(node.tagName)) {
        node.attrs.push({ name: marker, value: String(nodes.push(node) - 1) });
      }
      visit(node, visible || node.tagName === 'body');
    }
  }
  visit(doc, false);
  const sourceStyles = nodes.map(node => node.attrs.find(a => a.name === 'style')?.value ?? '');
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
    const overrides = [];
    for (const [id, change] of changes) {
      const node = nodes[id];
      const loc = node?.sourceCodeLocation;
      if (!loc?.startTag || (change.dynamicText && change.text !== undefined)) {
        if (!change.selector) throw new Error('Reselect the generated element before saving.');
        overrides.push({ selector: change.selector, text: change.text, styles: loc ? undefined : change.styles });
        if (!loc?.startTag) continue;
      }
      if (change.styles) {
        const attr = loc.attrs?.style;
        const start = loc.startTag.startOffset + 1 + node.tagName.length;
        const holder = document.createElement('span');
        holder.style.cssText = sourceStyles[id];
        for (const [property, value] of Object.entries(change.styles)) {
          holder.style.setProperty(property, value, holder.style.getPropertyPriority(property));
        }
        patches.push({ start: attr?.startOffset ?? start, end: attr?.endOffset ?? start,
          value: (attr ? '' : ' ') + 'style="' + escape(holder.style.cssText) + '"' });
      }
      const text = textNode(id)?.sourceCodeLocation;
      if (text && change.text !== undefined && !change.dynamicText)
        patches.push({ start: text.startOffset, end: text.endOffset, value: escape(change.text) });
    }
    // Script-created elements have no HTML source range. Reapply only their explicit edits after rendering.
    if (overrides.length) {
      const data = JSON.stringify(overrides).replaceAll('<', '\\u003c');
      const script = `<script data-design-overrides>
(() => {
  const edits = ${data};
  const key = Symbol.for('aetheria.design.edits');
  const all = window[key] ??= new Map();
  for (const edit of edits) all.set(edit.selector, {...all.get(edit.selector), ...edit});
  if (all.observer) return;
  function apply() {
    for (const {selector, text, styles} of all.values()) {
      const node = document.querySelector(selector);
      if (!node) continue;
      if (text !== undefined && !node.childElementCount && node.textContent !== text) node.textContent = text;
      for (const [key, value] of Object.entries(styles || {})) node.style.setProperty(key, value);
    }
  }
  const observer = all.observer = new MutationObserver(apply);
  addEventListener('load', () => {
    observer.observe(document.body, {subtree: true, childList: true, characterData: true});
    apply();
  }, {once: true});
})();
</script>`;
      patches.push({ start: end, end, value: script });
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
  return { doc, marker, resources, nodes, textNode, output };
}
