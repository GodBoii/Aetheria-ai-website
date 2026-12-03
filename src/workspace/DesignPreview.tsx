import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { CoderAdvancedAction } from '../coder/coder-model';
import { isRecord } from '../onboarding/model';
import './design-preview.css';

interface Selection { selector: string; label: string }

function previewMarkup(html: string, nonce: string) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  parsed.querySelectorAll('script, iframe, object, embed, base, meta[http-equiv]').forEach(element => element.remove());
  const policy = parsed.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' https:; img-src https: data: blob:; font-src https: data:; form-action 'none'; base-uri 'none'`;
  parsed.head.prepend(policy);
  const selectionStyle = parsed.createElement('style');
  selectionStyle.textContent = '[data-aetheria-inspected]{outline:2px solid #50cfad!important;outline-offset:3px!important}';
  parsed.head.append(selectionStyle);
  const script = parsed.createElement('script');
  script.setAttribute('nonce', nonce);
  script.textContent = `document.addEventListener('click', event => {
    if (!(event.target instanceof HTMLElement) || event.target === document.documentElement || event.target === document.body) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.target;
    const selected = target.hasAttribute('data-aetheria-inspected');
    target.toggleAttribute('data-aetheria-inspected', !selected);
    const path = [];
    for (let element = target; element && element !== document.body; element = element.parentElement) {
      if (element.id) { path.unshift('#' + CSS.escape(element.id)); break; }
      const siblings = [...(element.parentElement?.children ?? [])].filter(sibling => sibling.localName === element.localName);
      path.unshift(element.localName + (siblings.length > 1 ? ':nth-of-type(' + (siblings.indexOf(element) + 1) + ')' : ''));
    }
    const selector = path.join(' > ').slice(0, 500);
    const label = (target.getAttribute('aria-label') || target.textContent || target.localName).trim().replace(/\\s+/g, ' ').slice(0, 70);
    parent.postMessage({type:'aetheria:design-selection', nonce:${JSON.stringify(nonce)}, selector, label, selected: !selected}, '*');
  }, true);`;
  return '<!doctype html>' + parsed.documentElement.outerHTML.replace(/<\/body>\s*<\/html>$/i, () => `${script.outerHTML}</body></html>`);
}

export function DesignPreview({ source, theme, onClose, onSubmit }: {
  source: CoderAdvancedAction;
  theme: 'dark' | 'light';
  onClose: () => void;
  onSubmit: (text: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLIFrameElement>(null);
  const [nonce] = useState(() => crypto.randomUUID());
  const [selections, setSelections] = useState<Selection[]>([]);
  const html = useMemo(() => previewMarkup(source.content, nonce), [source.content, nonce]);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    function choose(event: MessageEvent<unknown>) {
      const value = event.data;
      if (event.source !== preview.current?.contentWindow || event.origin !== 'null' || !isRecord(value)
        || value.type !== 'aetheria:design-selection' || value.nonce !== nonce
        || typeof value.selector !== 'string' || typeof value.label !== 'string') return;
      const item = { selector: value.selector.slice(0, 500), label: value.label.slice(0, 70) };
      if (!item.selector) return;
      setSelections(current => {
        const remaining = current.filter(entry => entry.selector !== item.selector);
        return value.selected === true && remaining.length < 20 ? [...remaining, item] : remaining;
      });
    }
    window.addEventListener('message', choose);
    return () => window.removeEventListener('message', choose);
  }, [nonce]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = new FormData(event.currentTarget).get('change');
    if (typeof message !== 'string' || !message.trim()) return;
    const selectorText = selections.map(item => `- ${item.selector} (${item.label})`).join('\n');
    onSubmit(`Update ${source.path}.\n\n${selectorText ? `Selected elements:\n${selectorText}\n\n` : ''}${message.trim()}`);
  }

  return (
    <dialog ref={dialog} className="react-design" data-theme={theme} aria-label="Design preview"
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <header><h2>Design preview</h2><button type="button" onClick={onClose}>Close</button></header>
      <p>{source.path}</p>
      <iframe title="Sandboxed project preview" ref={preview} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={html} />
      <form onSubmit={submit}>
        <p aria-live="polite">{selections.length === 0 ? 'Select elements in the preview or describe a page-wide change.'
          : `${selections.length} selected · ${selections.map(item => item.label || item.selector).join(', ')}`}</p>
        <label>Describe changes<textarea name="change" rows={2} maxLength={4000} required /></label>
        <button type="submit">Send to Coder</button>
      </form>
    </dialog>
  );
}
