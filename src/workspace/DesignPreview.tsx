import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import type { Source } from '../coder/coder-model';
import { designDocument, loadAssets, type Changes } from './design-document';
import { DesignInspector } from './DesignInspector';
import './design-preview.css';

interface Props {
  source: Source;
  path: string;
  html: string;
  request: ApiRequest;
  onClose: () => void;
  onSubmit: (text: string, content: string) => void;
  onSave?: (html: string) => Promise<boolean | undefined>;
  busy: boolean;
  notice?: { message: string; error?: boolean };
}

function selector(element: Element) {
  const parts = [];
  for (let node: Element | null = element; node && node.localName !== 'body'; node = node.parentElement) {
    if (node.id) { parts.unshift('#' + CSS.escape(node.id)); break; }
    const name = node.localName;
    const siblings = Array.from(node.parentElement?.children ?? []).filter(child => child.localName === name);
    parts.unshift(name + (siblings.length > 1 ? ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')' : ''));
  }
  return parts.join(' > ').slice(0, 500);
}

function label(node: Element) {
  return (node.getAttribute('aria-label') || node.textContent || node.localName).trim().replace(/\s+/g, ' ').slice(0, 70);
}

export default function DesignPreview({ source, path, html, request, onClose, onSubmit, onSave, busy, notice }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const model = useMemo(() => designDocument(html), [html]);
  const [elements, setElements] = useState(new Map<number, HTMLElement>());
  const [selected, setSelected] = useState<number[]>([]);
  const [history, setHistory] = useState<Changes[]>([new Map()]);
  const [position, setPosition] = useState(0);
  const [saved, setSaved] = useState(history[0]);
  const [version, setVersion] = useState(0);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [missing, setMissing] = useState<number>();
  const [message, setMessage] = useState('');
  const [commenting, setCommenting] = useState(false);
  const [notes, setNotes] = useState<{ key: string; text: string; ids: number[] }[]>([]);
  const [error, setError] = useState('');
  const changes = history[position];
  const dirty = changes !== saved;
  const id = selected.at(-1);
  const active = id === undefined ? undefined : elements.get(id);
  const parent = active?.parentElement?.closest('[' + model.marker + ']');
  const targets = selected.flatMap(key => elements.get(key) ?? []);
  const options = useMemo(() => Array.from(elements, ([key, node]) =>
    <option key={key} value={key}>{node.localName} · {node.id || label(node)}</option>), [elements, changes]);

  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!dirty && !message.trim() && !notes.length) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, message, notes]);

  const [doc, setDoc] = useState<Document>();
  useEffect(() => {
    if (!doc) return;
    const controller = new AbortController();
    const { signal } = controller;
    const query = '[' + model.marker + ']';
    const items = new Map<number, HTMLElement>();
    doc.querySelectorAll<HTMLElement>(query).forEach(node => items.set(Number(node.getAttribute(model.marker)), node));
    setElements(items);
    const style = doc.createElement('style');
    style.textContent = '*{animation:none!important;transition:none!important} ' + query +
      ':hover:not(:has(:hover)){outline:2px solid #8064ee!important;cursor:crosshair!important}' +
      '[data-design-active]{outline:2px solid #0b9e84!important;outline-offset:2px!important}';
    doc.head.append(style);
    doc.addEventListener('click', event => {
      event.preventDefault();
      const target = event.target;
      if (!target || !('closest' in target) || typeof target.closest !== 'function') return;
      const node = target.closest(query);
      if (!node) return;
      const key = Number(node.getAttribute(model.marker));
      setSelected(previous => {
        if (!event.shiftKey) return [key];
        return previous.includes(key) ? previous.filter(value => value !== key) : [...previous, key].slice(-20);
      });
    }, { capture: true, signal });
    doc.addEventListener('auxclick', e => e.preventDefault(), { signal });
    doc.addEventListener('submit', e => e.preventDefault(), { signal });
    void loadAssets(doc, model.asset, source, path, request, signal).then(count => {
      if (!signal.aborted) { setMissing(count); setVersion(v => v + 1); }
    });
    return () => { controller.abort(); style.remove(); };
  }, [doc, model, path, request, source]);

  useLayoutEffect(() => {
    for (const key of selected) elements.get(key)?.toggleAttribute('data-design-active', true);
    return () => { for (const key of selected) elements.get(key)?.removeAttribute('data-design-active'); };
  }, [elements, selected]);

  function choose(key: number) {
    setSelected([key]);
    elements.get(key)?.scrollIntoView({ block: 'center' });
  }
  function apply(next: Changes) {
    for (const key of new Set([...changes.keys(), ...next.keys()])) {
      if (changes.get(key) === next.get(key)) continue;
      const node = elements.get(key);
      if (!node) continue;
      const original = model.nodes[key].attrs.find(attr => attr.name === 'style')?.value;
      const style = next.get(key)?.style ?? original;
      if (style === undefined) node.removeAttribute('style');
      else node.setAttribute('style', style);
      const text = next.get(key)?.text ?? model.textNode(key)?.value;
      if (text !== undefined) node.textContent = text;
    }
  }
  function edit(patch: { style?: string; text?: string }) {
    if (id === undefined || busy) return;
    const next = new Map(changes).set(id, { ...changes.get(id), ...patch });
    apply(next);
    const steps = [...history.slice(0, position + 1), next].slice(-101);
    setHistory(steps);
    setPosition(steps.length - 1);
  }
  function step(index: number) {
    apply(history[index]);
    setPosition(index);
    setVersion(v => v + 1);
  }
  function discard(sending = false) {
    const pending = !sending && (message.trim() || notes.length);
    return !busy && ((!dirty && !pending) || window.confirm(sending
      ? 'Discard unsaved design changes and send comments to Coder?'
      : 'Close and discard unsaved edits and comments?'));
  }
  function comment() {
    const list = targets.map(node => '- ' + selector(node) + ' (' + label(node) + ')').join('\n');
    return (list ? 'Selected elements:\n' + list + '\n\n' : 'Page: ') + message.trim();
  }
  async function save(download: boolean) {
    setError('');
    try {
      const output = model.output(changes);
      if (download) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([output], { type: 'text/html;charset=utf-8' }));
        link.download = path.split('/').at(-1) || 'index.html';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        if (!onSave) setSaved(changes);
      } else if (output === model.output(saved) || await onSave?.(output)) setSaved(changes);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to export HTML.'); }
  }
  const scale = zoom / 100;
  return <dialog className="react-design" ref={dialog} aria-label="Design preview"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (discard()) onClose(); }}>
    <header>
      <strong title={path}>{path}{dirty && ' •'}</strong>
      <button disabled={!position || busy} onClick={() => step(position - 1)}>Undo</button>
      <button disabled={position === history.length - 1 || busy} onClick={() => step(position + 1)}>Redo</button>
      <button disabled={busy} onClick={() => void save(true)}>Download HTML</button>
      {onSave && <button className="design-save" disabled={!dirty || busy} onClick={() => void save(false)}>{busy ? 'Saving…' : 'Save'}</button>}
      <button disabled={busy} onClick={() => { if (discard()) onClose(); }}>Close</button>
    </header>
    <div className="design-tools">
      <select aria-label="Preview width" value={width} onChange={e => setWidth(Number(e.target.value))}>
        <option value="0">Fit</option><option value="390">Phone · 390</option>
        <option value="768">Tablet · 768</option><option value="1440">Desktop · 1440</option>
      </select>
      <button aria-label="Zoom out" disabled={zoom <= 25} onClick={() => setZoom(zoom - 25)}>−</button>
      <button aria-label="Reset zoom" onClick={() => setZoom(100)}>{zoom}%</button>
      <button aria-label="Zoom in" disabled={zoom >= 200} onClick={() => setZoom(zoom + 25)}>+</button>
      {missing === undefined ? <span>Loading…</span> : missing > 0 && <span>{missing} assets unavailable</span>}
    </div>
    <div className="design-stage">
      <iframe title="Sandboxed project preview" ref={frame} sandbox="allow-same-origin" referrerPolicy="no-referrer"
        style={{ width: width || 100 / scale + '%', height: 100 / scale + '%', zoom: scale }}
        srcDoc={model.preview} onLoad={() => setDoc(frame.current?.contentDocument ?? undefined)} />
    </div>
    <aside>
      <div className="design-tabs">
        <button aria-pressed={!commenting} onClick={() => setCommenting(false)}>Edit</button>
        <button aria-pressed={commenting} onClick={() => setCommenting(true)}>Comments{notes.length ? ' (' + notes.length + ')' : ''}</button>
      </div>
      {(error || notice?.error || (notice && !dirty)) && <p role={error || notice?.error ? 'alert' : 'status'}>{error || notice?.message}</p>}
      <div className="design-tools">
        <select aria-label="Page elements" value={id ?? ''} onChange={e => choose(Number(e.target.value))}>
          <option value="" disabled>Select an element</option>
          {options}
        </select>
        <button disabled={!parent} onClick={() => choose(Number(parent?.getAttribute(model.marker)))}>Parent</button>
      </div>
      <p aria-live="polite">{targets.length ? targets.length + ' selected · ' + targets.map(label).join(', ')
        : missing !== undefined && !elements.size ? 'No editable HTML found. This preview does not run scripts.'
        : 'Click an element to edit it. Shift-click to select several for a comment.'}</p>
      {!commenting && active && id !== undefined && <fieldset disabled={busy}>
        <DesignInspector key={id + ':' + version + ':' + width + ':' + zoom} element={active} text={changes.get(id)?.text ?? model.textNode(id)?.value}
          onText={text => edit({ text })} onStyle={(key, value) => {
            active.style.setProperty(key, value, active.style.getPropertyPriority(key));
            edit({ style: active.style.cssText });
          }} />
      </fieldset>}
      {commenting && <form onSubmit={event => {
        event.preventDefault();
        if ((!message.trim() && !notes.length) || (source.kind !== 'local' && !discard(true))) return;
        const all = notes.map(note => note.text);
        if (message.trim()) all.push(comment());
        onSubmit('Update ' + path + '.\n\n' + all.join('\n\n'), model.output(changes));
      }}>
        {targets.length > 0 && <button type="button" onClick={() => setSelected([])}>Clear selection</button>}
        <label>Describe changes<textarea rows={2} maxLength={4000} value={message} onChange={e => setMessage(e.target.value)} /></label>
        <button type="button" disabled={!message.trim()} onClick={() => {
          setNotes([...notes, { key: crypto.randomUUID(), text: comment(), ids: selected }]);
          setMessage('');
          setSelected([]);
        }}>Add comment</button>
        {source.kind === 'local' && <p>Sending attaches a copy of {path} with your edits.</p>}
        <button className="design-save" disabled={busy || (!message.trim() && !notes.length)}>Send to Coder</button>
        {notes.map((note, index) => <div className="design-note" key={note.key}>
          <button type="button" onClick={() => {
            setSelected(note.ids);
            if (note.ids.length) elements.get(note.ids[0])?.scrollIntoView({ block: 'center' });
          }}>{note.text}</button>
          <button type="button" aria-label={'Remove comment ' + (index + 1)}
            onClick={() => setNotes(notes.filter(item => item !== note))}>×</button>
        </div>)}
      </form>}
    </aside>
  </dialog>;
}
