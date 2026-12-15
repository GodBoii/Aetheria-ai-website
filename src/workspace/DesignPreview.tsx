import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DesignSite } from './design-site';
import type { Change, Changes } from './design-document';
import { DesignInspector } from './DesignInspector';

interface Item { id: number; parent?: number; label: string; tag: string; text?: string }
interface Props {
  copy: boolean;
  site: DesignSite;
  refresh: () => void;
  navigate: (path: string) => void;
  onClose: () => void;
  onSubmit: (text: string) => void;
  onSave?: (html: string) => Promise<boolean | undefined>;
  busy: boolean;
  notice?: { message: string; error?: boolean };
}
export default function DesignPreview({ site, copy, refresh, navigate, onClose, onSubmit, onSave, busy, notice }: Props) {
  const { model, path } = site;
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const port = useRef<MessagePort | null>(null);
  const selectors = useRef(new Map<number, string>());
  const [styles, setStyles] = useState<Record<string, string>>({});
  const [elements, setElements] = useState(new Map<number, Item>());
  const [play, setPlay] = useState(false);
  const [warning, setWarning] = useState('');
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [history, setHistory] = useState<Changes[]>([new Map()]);
  const [position, setPosition] = useState(0);
  const [saved, setSaved] = useState(history[0]);
  const [version, setVersion] = useState(0);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [message, setMessage] = useState('');
  const [commenting, setCommenting] = useState(false);
  const [notes, setNotes] = useState<{ key: string; text: string; ids: number[] }[]>([]);
  const [error, setError] = useState('');
  const changes = history[position];
  const dirty = changes !== saved;
  const id = selected.at(-1);
  const active = id === undefined ? undefined : elements.get(id);
  const parent = active?.parent;
  const targets = selected.flatMap(key => elements.get(key) ?? []);
  const options = useMemo(() => Array.from(elements, ([key, node]) =>
    <option key={key} value={key}>{node.tag} · {changes.get(key)?.text ?? node.label}</option>), [elements, changes]);

  const follow = useEffectEvent((target: string) => {
    const page = site.pages.find(file => file.path === target || file.path === target + 'index.html');
    if (!page) setWarning('This link has no matching page in the project.');
    else if (page.sourcePath !== path && discard()) navigate(page.sourcePath);
  });
  useLayoutEffect(() => {
    dialog.current?.showModal();
    function connect(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null' || port.current ||
        event.data?.type !== 'design-ready' || event.data.token !== site.token || !event.ports[0]) return;
      const channel = event.ports[0];
      port.current = channel;
      channel.onmessage = ({ data }) => {
        if (data.type === 'navigate') follow(data.path);
        if (data.type === 'tree') {
          setReady(true);
          setElements(new Map(data.list.map((node: Item) => [node.id, node])));
        }
        if (data.type === 'targets') selectors.current = new Map(data.targets);
        if (data.type === 'selection') {
          setSelected(data.selected);
          setStyles(data.styles);
        }
        if (data.type === 'script-error') setWarning('A project script failed. Some content may be missing.');
      };
    }
    window.addEventListener('message', connect);
    return () => {
      window.removeEventListener('message', connect);
      port.current?.close();
      port.current = null;
    };
  }, [site]);
  useEffect(() => {
    if (!dirty && !message.trim() && !notes.length) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, message, notes]);

  function choose(...keys: number[]) {
    port.current?.postMessage({ select: keys });
  }
  function apply(next: Changes) {
    port.current?.postMessage({ edits: next });
  }
  function edit(patch: Change) {
    if (id === undefined || busy || !active) return;
    const previous = changes.get(id);
    const dynamicText = previous?.dynamicText ?? (id < 0 || active.text !== model.textNode(id)?.value);
    const next = new Map(changes).set(id, { selector: selectors.current.get(id), dynamicText, ...previous, ...patch });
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
    const list = targets.map(node => '- ' + selectors.current.get(node.id) + ' (' + node.label + ')').join('\n');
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
        if (!onSave || copy) setSaved(changes);
      } else if ((!copy && output === model.output(saved)) || await onSave?.(output)) setSaved(changes);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to export HTML.'); }
  }
  const scale = zoom / 100;
  return <dialog className="react-design" ref={dialog} aria-label="Design preview"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (discard()) onClose(); }}>
    <header>
      <strong title={path}><b>Design</b> {site.pages.length > 1
        ? <select aria-label="Website page" value={path} onChange={event => { if (discard()) navigate(event.target.value); }}>
          {site.pages.map(page => <option key={page.path} value={page.sourcePath}>{page.path}</option>)}
        </select> : path}{dirty && ' •'}</strong>
      <button disabled={busy} onClick={() => { if (discard()) refresh(); }}>Reload</button>
      <button disabled={!position || busy} onClick={() => step(position - 1)}>Undo</button>
      <button disabled={position === history.length - 1 || busy} onClick={() => step(position + 1)}>Redo</button>
      <button aria-label="Download HTML" title="Download HTML" disabled={busy} onClick={() => void save(true)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" /></svg>
      </button>
      {onSave && <button className="design-save" disabled={(!dirty && !copy) || busy} onClick={() => void save(false)}>
        {busy ? 'Saving…' : copy ? 'Save cloud copy' : 'Save'}</button>}
      <button disabled={busy} onClick={() => { if (discard()) onClose(); }}>Close</button>
    </header>
    <div className="design-tools">
      <button aria-pressed={play} disabled={!ready} onClick={() => {
        port.current?.postMessage({ mode: play ? 'edit' : 'play' });
        setPlay(!play);
      }}>{play ? 'Resume editing' : 'Interact'}</button>
      <select aria-label="Preview width" value={width} onChange={e => setWidth(Number(e.target.value))}>
        <option value="0">Fit</option><option value="390">Phone · 390</option>
        <option value="768">Tablet · 768</option><option value="1440">Desktop · 1440</option>
      </select>
      <button aria-label="Zoom out" disabled={zoom <= 25} onClick={() => setZoom(zoom - 25)}>−</button>
      <button aria-label="Reset zoom" onClick={() => setZoom(100)}>{zoom}%</button>
      <button aria-label="Zoom in" disabled={zoom >= 200} onClick={() => setZoom(zoom + 25)}>+</button>
    </div>
    <div className="design-stage">
      <iframe title="Sandboxed project preview" ref={frame} sandbox="allow-scripts" referrerPolicy="no-referrer"
        style={{ width: width || 100 / scale + '%', height: 100 / scale + '%', zoom: scale }}
        srcDoc={site.preview} />
    </div>
    <aside>
      <div className="design-summary"><span>{ready ? (copy ? 'Deployment' : 'Cloud workspace') : 'Rendering…'}</span>
        {site.count} {site.count === 1 ? 'file' : 'files'}</div>
      {site.missing.length > 0 && <p role="alert">Missing files · {site.missing.slice(0, 3).join(', ')}</p>}
      {warning && <p role="alert">{warning}</p>}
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
        <button disabled={parent === undefined} onClick={() => parent !== undefined && choose(parent)}>Parent</button>
      </div>
      <p aria-live="polite">{play ? 'Try the website. Resume editing to select elements.'
        : targets.length ? targets.length + ' selected · ' + targets.map(node => changes.get(node.id)?.text ?? node.label).join(', ')
        : ready && !elements.size ? 'Waiting for the page to render…'
        : 'Select an element on the canvas to edit it.'}</p>
      {!play && !active && !commenting && <div className="design-outline">
        <h3>Page layers</h3>
        {Array.from(elements.values()).slice(0, 100).map(item => <button key={item.id} onClick={() => choose(item.id)}>
          <code>{item.tag}</code><span>{item.label}</span>
        </button>)}
      </div>}
      {!play && !commenting && active && id !== undefined && <fieldset disabled={busy}>
        <DesignInspector key={id + ':' + version + ':' + width + ':' + zoom} styles={styles} text={changes.get(id)?.text ?? active.text}
          onText={text => edit({ text })} onStyle={(key, value) => {
            edit({ styles: { ...changes.get(id)?.styles, [key]: value } });
          }} />
      </fieldset>}
      {commenting && <form onSubmit={event => {
        event.preventDefault();
        if ((!message.trim() && !notes.length) || !discard(true)) return;
        const all = notes.map(note => note.text);
        if (message.trim()) all.push(comment());
        onSubmit('Update ' + path + '.\n\n' + all.join('\n\n'));
      }}>
        {targets.length > 0 && <button type="button" onClick={() => choose()}>Clear selection</button>}
        <label>Describe changes<textarea rows={2} maxLength={4000} value={message} onChange={e => setMessage(e.target.value)} /></label>
        <button type="button" disabled={!message.trim()} onClick={() => {
          setNotes([...notes, { key: crypto.randomUUID(), text: comment(), ids: selected }]);
          setMessage('');
          choose();
        }}>Add comment</button>
        <button className="design-save" disabled={busy || (!message.trim() && !notes.length)}>Send to Coder</button>
        {notes.map((note, index) => <div className="design-note" key={note.key}>
          <button type="button" onClick={() => {
            choose(...note.ids);
          }}>{note.text}</button>
          <button type="button" aria-label={'Remove comment ' + (index + 1)}
            onClick={() => setNotes(notes.filter(item => item !== note))}>×</button>
        </div>)}
      </form>}
    </aside>
  </dialog>;
}
