// Runs in the opaque preview origin before any project code.
(() => {
  const { marker, assetUrls, properties, token } = JSON.parse(document.currentScript.dataset.config);
  document.currentScript.remove();
  const { port1: port, port2 } = new MessageChannel();
  parent.postMessage({ type: 'design-ready', token }, '*', [port2]);
  const send = port.postMessage.bind(port);
  const nativeFetch = window.fetch.bind(window);
  function asset(input) {
    const url = new URL(input, document.baseURI);
    return url.origin === 'https://design.invalid' ? assetUrls[url.pathname] : undefined;
  }
  window.fetch = (input, options) => {
    const local = asset(input instanceof Request ? input.url : input);
    return nativeFetch(local ?? input, options);
  };
  const image = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (image?.set) Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...image, set(value) { image.set.call(this, asset(value) ?? value); },
  });
  const ids = new WeakMap();
  const originals = new WeakMap();
  let next = -1;
  let items = new Map();
  let selected = [];
  let mode = 'edit';
  let edits = new Map();
  const highlight = document.createElement('style');
  document.head.append(highlight);
  const selector = node => {
    const parts = [];
    for (let current = node; current && current !== document.body; current = current.parentElement) {
      if (current.id && document.getElementById(current.id) === current) {
        parts.unshift('#' + CSS.escape(current.id));
        break;
      }
      const siblings = Array.from(current.parentElement.children).filter(child => child.localName === current.localName);
      parts.unshift(current.localName + (siblings.length > 1 ? ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')' : ''));
    }
    return parts.join(' > ');
  };
  function update() {
    const active = items.get(selected.at(-1));
    const styles = {};
    if (active) {
      const computed = getComputedStyle(active);
      for (const property of properties) styles[property] = computed.getPropertyValue(property);
    }
    send({ type: 'selection', selected, styles });
  }
  function refresh() {
    const list = [];
    items = new Map();
    for (const node of document.body.querySelectorAll('*')) {
      if (!(node instanceof HTMLElement) || /^(SCRIPT|STYLE|LINK|META|NOSCRIPT|TEMPLATE|TEXTAREA|TITLE|IFRAME|OBJECT|EMBED)$/.test(node.tagName)) continue;
      const original = node.getAttribute(marker);
      let id = ids.get(node) ?? (original === null ? next-- : Number(original));
      if (items.has(id)) id = next--;
      items.set(id, node);
      ids.set(node, id);
      const text = !node.childElementCount && !/^(IMG|INPUT|BR|HR|VIDEO|AUDIO|CANVAS|SOURCE)$/.test(node.tagName)
        ? node.textContent : undefined;
      const label = (node.getAttribute('aria-label') || node.getAttribute('alt') || node.textContent || node.localName).trim().replace(/\s+/g, ' ').slice(0, 70);
      list.push({ id, parent: ids.get(node.parentElement), tag: node.localName, label, text });
    }
    selected = selected.filter(id => items.has(id));
    send({ type: 'tree', list });
    update();
  }
  function select(keys, scroll) {
    for (const id of selected) items.get(id)?.removeAttribute('data-design-active');
    selected = keys;
    for (const id of selected) items.get(id)?.toggleAttribute('data-design-active', true);
    const active = items.get(selected.at(-1));
    if (scroll) active?.scrollIntoView({ block: 'center' });
    send({ type: 'targets', targets: selected.map(id => [id, selector(items.get(id))]) });
    update();
  }
  window.addEventListener('click', event => {
    if (mode === 'play') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    let node = event.target;
    // A module can insert the target between batched mutation notifications.
    if (!ids.has(node) && document.body) refresh();
    while (node && !ids.has(node)) node = node.parentElement;
    if (!node) return;
    const id = ids.get(node);
    select(!event.shiftKey ? [id] : selected.includes(id) ? selected.filter(key => key !== id) : [...selected, id].slice(-20));
  }, true);
  window.addEventListener('click', event => {
    const link = event.target.closest?.('a[href]');
    if (!link || event.defaultPrevented) return;
    event.preventDefault();
    const href = link.getAttribute('href');
    if (href.startsWith('#')) {
      document.getElementById(href.slice(1))?.scrollIntoView();
      return;
    }
    const url = new URL(href, document.baseURI);
    if (url.origin === 'https://design.invalid') send({ type: 'navigate', path: decodeURIComponent(url.pathname.slice(1)) });
  });
  function setMode(value) {
    mode = value;
    highlight.textContent = mode === 'play' ? '' :
      'body *:hover:not(:has(:hover)){outline:2px solid #9577ff!important;cursor:crosshair!important}' +
      '[data-design-active]{outline:2px solid #18ae95!important;outline-offset:2px!important}';
  }
  setMode(mode);
  port.onmessage = ({ data }) => {
    if (data.mode) {
      setMode(data.mode);
      refresh();
    }
    if (data.select) select(data.select.filter(id => items.has(id)), true);
    if (!data.edits) return;
    for (const id of new Set([...edits.keys(), ...data.edits.keys()])) {
      const node = items.get(id);
      if (!node) continue;
      if (!originals.has(node)) originals.set(node, { style: node.getAttribute('style'), text: node.textContent });
      const original = originals.get(node);
      const change = data.edits.get(id);
      if (change?.styles || edits.get(id)?.styles) {
        if (original.style === null) node.removeAttribute('style');
        else node.setAttribute('style', original.style);
        for (const [key, value] of Object.entries(change?.styles ?? {})) node.style.setProperty(key, value, node.style.getPropertyPriority(key));
      }
      if (change?.text !== undefined || edits.get(id)?.text !== undefined) {
        const text = change?.text ?? original.text;
        if (!node.childElementCount && node.textContent !== text) node.textContent = text;
      }
    }
    edits = data.edits;
    update();
  };
  addEventListener('error', event => {
    if (event.target instanceof HTMLScriptElement || event instanceof ErrorEvent) send({ type: 'script-error' });
  }, true);
  addEventListener('DOMContentLoaded', () => {
    refresh();
    let pending = false;
    new MutationObserver(() => {
      if (pending) return;
      pending = true;
      setTimeout(() => { pending = false; refresh(); }, 100);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    addEventListener('resize', update);
  });
})();
