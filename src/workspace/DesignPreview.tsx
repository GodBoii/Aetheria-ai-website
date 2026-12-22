import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DesignSite } from './design-site';
import type { Change, Changes } from './design-document';
import { DesignInspector } from './DesignInspector';
import { DesignIcon, Devices, Tool } from './DesignTools';
import { CoderIcon } from '../coder/CoderFiles';

interface Item { id: number; anchor: string; parent?: number; label: string; tag: string; text?: string; hint: string }
interface Pin { key: string; x: number; top: number; bottom: number; offset: number }

function pinPosition(pin: Pin, width: number, height: number) {
  const right = Math.max(0, width - 28);
  const x = Math.min(right, pin.x * width);
  const columns = Math.floor(Math.max(x, right - x) / 30) + 1;
  const left = x + (pin.offset % columns) * (x > right / 2 ? -30 : 30);
  const row = Math.floor(pin.offset / columns);
  const above = pin.top * height - 30;
  const below = pin.bottom * height + 4;
  const y = above >= 0 ? above - row * 30 : (below + 28 <= height ? below : 0) + row * 30;
  return { left, top: Math.max(0, Math.min(height - 28, y)) };
}
type Note = { key: string; text: string; targets: string[] };
function identity(item: Item) {
  return JSON.stringify(item.anchor ? ['id', item.anchor] : [item.tag, item.hint, item.label]);
}
const commentSessions = new Map<string, Note[]>();

interface Props {
  device: { width: number; height: number };
  setDevice: (device: { width: number; height: number }) => void;
  sessionKey: string;
  copy: boolean;
  site: DesignSite;
  refresh: () => void;
  navigate: (path: string, fragment?: string) => void;
  onClose: () => void;
  onSubmit: (text: string) => void;
  onSave?: (html: string) => Promise<boolean | undefined>;
  busy: boolean;
  notice?: { message: string; error?: boolean };
}
export default function DesignPreview({ device, setDevice, sessionKey, site, copy, refresh, navigate, onClose, onSubmit, onSave, busy, notice }: Props) {
  const { model, path } = site;
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const port = useRef<MessagePort | null>(null);
  const selectors = useRef(new Map<number, string>());
  const [styles, setStyles] = useState<Record<string, string>>({});
  const [dimensions, setDimensions] = useState('');
  const [elements, setElements] = useState(new Map<number, Item>());
  const stage = useRef<HTMLDivElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const [available, setAvailable] = useState(0);
  const [stageHeight, setStageHeight] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState('');
  const [play, setPlay] = useState(Boolean(site.fragment));
  const [warning, setWarning] = useState('');
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [history, setHistory] = useState<Changes[]>([new Map()]);
  const [position, setPosition] = useState(0);
  const [saved, setSaved] = useState(history[0]);
  const [version, setVersion] = useState(0);
  const { width, height } = device;
  const [grid, setGrid] = useState(true);
  const [fitMode, setFitMode] = useState<'canvas' | 'width' | 'actual'>('canvas');
  const settings = useRef<HTMLFormElement>(null);
  const [zoom, setZoom] = useState(100);
  const [message, setMessage] = useState('');
  const [commenting, setCommenting] = useState(false);
  const [notes, updateNotes] = useState<Note[]>(() => commentSessions.get(sessionKey) ?? []);
  function setNotes(next: Note[]) {
    updateNotes(next);
    commentSessions.delete(sessionKey);
    if (next.length) commentSessions.set(sessionKey, next);
    if (commentSessions.size > 40) commentSessions.delete(commentSessions.keys().next().value!);
  }
  const [pins, setPins] = useState<Pin[]>([]);
  const noteTargets = useMemo(() => {
    const unique = new Map<string, number | undefined>();
    for (const item of elements.values()) {
      const key = identity(item);
      unique.set(key, unique.has(key) ? undefined : item.id);
    }
    return new Map(notes.map(note => [note.key, note.targets.flatMap(key => unique.get(key) ?? [])]));
  }, [notes, elements]);
  const noteIndices = useMemo(() => new Map(notes.map((note, index) => [note.key, index])), [notes]);
  const [error, setError] = useState('');
  const changes = history[position];
  const dirty = changes !== saved;
  const id = selected.at(-1);
  const active = id === undefined ? undefined : elements.get(id);
  const parent = active?.parent;
  const hidden = play || collapsed;
  const hiddenLayers = commenting || hidden;
  const targets = selected.flatMap(key => elements.get(key) ?? []);
  const layers = useMemo(() => {
    if (active || hiddenLayers) return [];
    const query = search.trim().toLowerCase();
    const depths = new Map<number, number>();
    return Array.from(elements.values()).flatMap(item => {
      const depth = item.parent === undefined ? 0 : 1 + (depths.get(item.parent) ?? 0);
      depths.set(item.id, depth);
      const text = changes.get(item.id)?.text ?? item.text;
      const name = text || (item.tag === 'img' ? item.label : item.tag);
      if (query && !(item.tag + item.hint + ' ' + name + ' ' + item.label).toLowerCase().includes(query)) return [];
      return [{ ...item, name, depth: Math.min(5, depth) }];
    });
  }, [elements, search, active, hiddenLayers, changes]);

  useLayoutEffect(() => { inspector.current?.scrollTo(0, 0); }, [id, commenting]);
  useEffect(() => {
    if (!ready) return;
    const anchors = play ? [] : notes.flatMap(note => {
      const ids = noteTargets.get(note.key);
      return ids?.length ? [[note.key, ids.at(-1)]] : [];
    });
    port.current?.postMessage({ anchors });
    if (!anchors.length) setPins([]);
  }, [notes, noteTargets, play, ready]);

  const viewport = width || available;
  const fitWidth = viewport && available ? available / viewport : 1;
  const fit = fitMode === 'actual' ? 1 : fitMode === 'width' ? fitWidth
    : Math.min(1, fitWidth, height && stageHeight ? stageHeight / height : 1);
  function fitTo(mode: typeof fitMode) {
    setFitMode(mode);
    setZoom(100);
    stage.current?.scrollTo(0, 0);
  }
  const scale = zoom / 100 * fit;
  const focusSelection = useEffectEvent((center: number, vertical: number, w: number, h: number) => {
    const canvas = stage.current;
    if (!canvas || !available) return;
    const next = Math.max(25, Math.min(400, Math.floor(85 * Math.min(available / w, canvas.clientHeight / h) / fit)));
    setZoom(next);
    requestAnimationFrame(() => {
      canvas.scrollLeft = center * next / 100 * fit - canvas.clientWidth / 2;
      if (height) canvas.scrollTop = vertical * next / 100 * fit - canvas.clientHeight / 2;
      port.current?.postMessage({ recenter: true });
    });
  });
  const frameHistory = useEffectEvent((redo: boolean) => {
    const next = position + (redo ? 1 : -1);
    if (!busy && history[next]) step(next);
  });

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setAvailable(Math.floor(entry.contentRect.width));
      setStageHeight(entry.contentRect.height);
    });
    if (stage.current) observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  function interact(value: boolean) {
    port.current?.postMessage({ mode: value ? 'play' : 'edit' });
    setPlay(value);
  }
  function changeDevice(size: number, vertical = 0) {
    setDevice({ width: size, height: vertical });
    fitTo('canvas');
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      frame.current?.animate([{ opacity: .65, transform: 'scale(.985)' }, { opacity: 1, transform: 'scale(1)' }],
        { duration: 250, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
  }

  const follow = useEffectEvent((target: string, fragment?: string) => {
    const page = site.pages.find(file => file.path === target || file.path === target + 'index.html');
    if (!page) setWarning('This link has no matching page in the project.');
    else if (page.sourcePath === path) port.current?.postMessage({ fragment });
    else if (discard()) navigate(page.sourcePath, fragment);
  });
  useLayoutEffect(() => {
    dialog.current?.showModal();
    function connect(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null' || port.current ||
        event.data?.type !== 'design-ready' || event.data.token !== site.token || !event.ports[0]) return;
      const channel = event.ports[0];
      port.current = channel;
      channel.onmessage = ({ data }) => {
        if (data.type === 'navigate') follow(data.path, data.fragment);
        if (data.type === 'focus') focusSelection(data.center, data.vertical, data.width, data.height);
        if (data.type === 'history') frameHistory(data.redo);
        if (data.type === 'pins') setPins(data.pins);
        if (data.type === 'tree') {
          setReady(true);
          setElements(new Map(data.list.map((node: Item) => [node.id, node])));
        }
        if (data.type === 'targets') {
          selectors.current = new Map(data.targets);
          if (data.targets.length) setCollapsed(false);
        }
        if (data.type === 'selection') {
          setSelected(data.selected);
          setStyles(data.styles);
          setDimensions(data.dimensions);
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
    const delta = new Map<number, Change | undefined>();
    for (const key of new Set([...changes.keys(), ...next.keys()])) {
      if (changes.get(key) !== next.get(key)) delta.set(key, next.get(key));
    }
    port.current?.postMessage({ edits: delta });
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
    const pending = !sending && message.trim();
    return !busy && ((!dirty && !pending) || window.confirm(sending
      ? 'Discard unsaved design changes and send comments to Coder?'
      : 'Discard unsaved edits and unqueued text? Queued comments will be kept.'));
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
      } else if ((!copy && output === model.output(saved)) || await onSave?.(output)) setSaved(changes);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to export HTML.'); }
  }
  const failure = error || (notice?.error && notice.message);
  return <dialog className="react-design" ref={dialog} aria-label="Design preview" data-focus={hidden}
    onKeyDown={event => {
      if (!(event.ctrlKey || event.metaKey) || busy) return;
      const key = event.key.toLowerCase();
      if (key === 's' && onSave) {
        event.preventDefault();
        if (dirty || copy) void save(false);
      }
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (key === 'z' || key === 'y') {
        event.preventDefault();
        const next = position + (event.shiftKey || key === 'y' ? 1 : -1);
        if (history[next]) step(next);
      }
    }}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (discard()) onClose(); }}>
    <header>
      <div className="design-identity">
        <button type="button" className="design-mark" title="Canvas settings" aria-label="Canvas settings"
          onClick={() => { settings.current?.reset(); settings.current?.togglePopover(); }}><CoderIcon name="design" /></button>
        <form className="canvas-settings" ref={settings} popover="auto" aria-label="Canvas settings"
          onSubmit={event => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            changeDevice(Number(values.get('width')), Number(values.get('height')));
            settings.current?.hidePopover();
          }}>
          <strong>Viewport in pixels</strong>
          <div key={[viewport, height, stageHeight, scale].join(':')}>
            <label>Width<input name="width" required type="number" min={100} max={7680} defaultValue={viewport} /></label>
            <button type="button" aria-label="Swap width and height" onClick={event => {
              const form = event.currentTarget.form!;
              const x = form.querySelector<HTMLInputElement>('[name=width]')!;
              const y = form.querySelector<HTMLInputElement>('[name=height]')!;
              [x.value, y.value] = [y.value, x.value];
            }}>⇄</button>
            <label>Height<input name="height" required type="number" min={100} max={7680}
              defaultValue={height || Math.round(stageHeight / scale)} /></label>
          </div>
          <button type="submit">Apply size</button>
          <button type="button" aria-pressed={grid} onClick={() => setGrid(!grid)}>Dot grid</button>
          {(['canvas', 'width', 'actual'] as const).map(mode => <button key={mode} type="button"
            aria-pressed={fitMode === mode && zoom === 100} onClick={() => { fitTo(mode); settings.current?.hidePopover(); }}>
            {mode === 'canvas' ? 'Fit to canvas' : mode === 'width' ? 'Fit width' : 'Actual size (100%)'}
          </button>)}
        </form>
        <strong title={path}>Design</strong>
        {site.pages.length > 1
          ? <select aria-label="Website page" value={path} onChange={event => { if (discard()) navigate(event.target.value); }}>
            {site.pages.map(page => <option key={page.path} value={page.sourcePath}>{page.path}</option>)}
          </select> : <span className="design-path" title={path}>{path}</span>}
        {dirty && <span className="design-dirty" role="status" title="Unsaved changes">Unsaved</span>}
      </div>
      <Devices width={width} change={changeDevice} />
      <div className="design-actions">
        <Tool icon="refresh" label="Reload" disabled={busy} onClick={() => { if (discard()) refresh(); }} />
        <Tool icon="download" label="Download HTML" disabled={busy} onClick={() => void save(true)} />
        <Tool icon="panel" label={hidden ? 'Show inspector' : 'Hide inspector'} aria-pressed={!hidden}
          onClick={() => { if (play) interact(false); setCollapsed(!hidden); }} />
        {onSave && <button className="design-save" disabled={(!dirty && !copy) || busy} onClick={() => void save(false)}>
          {busy ? 'Saving…' : copy ? 'Save cloud copy' : 'Save'}</button>}
        <Tool icon="close" label="Close" disabled={busy} onClick={() => { if (discard()) onClose(); }} />
      </div>
    </header>
    <section data-grid={grid} className="design-workbench" aria-label="Website canvas">
      {failure && <div className="design-recovery" role="alert"><span>{failure}</span>
        {!error && <button onClick={() => void save(true)}><DesignIcon name="download" />Download draft</button>}
      </div>}
      <div className="design-caption"><span>{copy ? 'Deployment' : 'Cloud workspace'}</span>
        {active && !play && <span className="design-measure">{active.tag} · {dimensions}</span>}
        <span>{ready ? viewport + ' px' : 'Rendering…'}</span>
      </div>
      <div ref={stage} className="design-stage">
        <div className="design-sheet" style={{ width: viewport * scale, height: height ? height * scale : undefined }}>
          <iframe title="Sandboxed project preview" ref={frame} sandbox="allow-scripts" referrerPolicy="no-referrer"
            style={{ width: viewport, height: height || 100 / scale + '%', zoom: scale }}
            srcDoc={site.preview} />
          {!play && pins.map(pin => {
            const index = noteIndices.get(pin.key);
            if (index === undefined) return null;
            const note = notes[index];
            return <button className="design-pin" key={pin.key} title={note.text} aria-label={'View comment ' + (index + 1)}
              style={pinPosition(pin, viewport * scale, height ? height * scale : stageHeight)}
              onClick={() => {
                setCommenting(true);
                setCollapsed(false);
                choose(...noteTargets.get(note.key) ?? []);
                requestAnimationFrame(() => document.getElementById(note.key)?.focus());
              }}>{index + 1}</button>;
          })}
        </div>
      </div>
      <div className="design-dock" role="toolbar" aria-label="Canvas tools">
        <Tool icon="pointer" label="Edit" aria-pressed={!play && !commenting}
          onClick={() => { interact(false); setCollapsed(false); setCommenting(false); }} />
        <Tool icon="comment" label="Comments" aria-pressed={!play && commenting}
          onClick={() => { interact(false); setCollapsed(false); setCommenting(true); }}>
          {notes.length > 0 && <small>{notes.length}</small>}
        </Tool>
        <Tool icon="play" label={play ? 'Resume editing' : 'Interact'} aria-pressed={play} disabled={!ready}
          onClick={() => interact(!play)}><span>{play ? 'Resume editing' : 'Interact'}</span></Tool>
        <hr />
        <Tool icon="undo" label="Undo" title="Undo (Ctrl/⌘ Z)" disabled={!position || busy} onClick={() => step(position - 1)} />
        <Tool icon="redo" label="Redo" title="Redo (Ctrl/⌘ Shift Z)" disabled={position === history.length - 1 || busy} onClick={() => step(position + 1)} />
        <hr />
        <Tool icon="minus" label="Zoom out" disabled={zoom <= 25} onClick={() => setZoom(Math.max(25, zoom - 25))} />
        <button className="design-zoom" aria-label="Reset zoom" title="Fit to canvas" onClick={() => fitTo('canvas')}>{Math.round(scale * 100)}%</button>
        <Tool icon="plus" label="Zoom in" disabled={zoom >= 400} onClick={() => setZoom(Math.min(400, zoom + 25))} />
      </div>
    </section>
    <aside ref={inspector} hidden={hidden} aria-label="Design inspector">
      <div className="design-summary">
        {active && !commenting && <Tool icon="layers" label="Back to layers" onClick={() => choose()} />}
        <h2>{commenting ? 'Comments' : active ? 'Properties' : 'Layers'}</h2>
        {active && !commenting ? <Tool icon="parent" label="Parent" disabled={parent === undefined}
          onClick={() => parent !== undefined && choose(parent)}>Parent</Tool>
          : <span>{commenting ? notes.length + ' queued' : elements.size + ' elements'}</span>}
      </div>
      {site.missing.length > 0 && <p role="alert">Missing files · {site.missing.slice(0, 3).join(', ')}</p>}
      {warning && <p role="alert">{warning}</p>}
      {notice && !failure && !dirty && <p role="status">{notice.message}</p>}
      {targets.length > 0 && <div className="design-target"><code>{active?.tag}</code>
        <p aria-live="polite">{targets.length} selected · {targets.map(node => changes.get(node.id)?.text ?? node.label).join(', ')}</p>
        <Tool icon="focus" label="Zoom to selection" onClick={() => port.current?.postMessage({ focusSelection: true })} />
        <Tool icon="close" label="Clear selection" onClick={() => choose()} /></div>}
      {!active && !commenting && <div className="design-outline">
        <label className="design-search"><DesignIcon name="search" /><input type="search" placeholder="Text, tag, #id or .class"
          aria-label="Find a layer" value={search} onChange={event => setSearch(event.target.value)} /></label>
        {!layers.length && <p>{search ? 'No matching layers' : 'Waiting for the page to render…'}</p>}
        {layers.map(item => <button key={item.id} style={{ paddingLeft: 10 + item.depth * 13 }}
          title={item.tag + item.hint + ' · ' + item.label} onMouseEnter={() => port.current?.postMessage({ hover: item.id })}
          onFocus={() => port.current?.postMessage({ hover: item.id })} onBlur={() => port.current?.postMessage({ hover: null })}
          onMouseLeave={() => port.current?.postMessage({ hover: null })} onClick={() => choose(item.id)}>
          <DesignIcon name={item.tag === 'img' ? 'image' : item.text ? 'text' : 'box'} />
          <span>{item.name}</span>{(item.hint || item.name !== item.tag) && <small>{item.hint || item.tag}</small>}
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
        setNotes([]);
        onSubmit('Update ' + path + '.\n\n' + all.join('\n\n'));
      }}>
        <label>Describe changes<textarea rows={2} maxLength={4000} value={message} onChange={e => setMessage(e.target.value)} /></label>
        <button type="button" disabled={!message.trim()} onClick={() => {
          setNotes([...notes, { key: crypto.randomUUID(), text: comment(), targets: targets.map(identity) }]);
          setMessage('');
          choose();
        }}>Add comment</button>
        <button className="design-save" disabled={busy || (!message.trim() && !notes.length)}>Send to Coder</button>
        {notes.map((note, index) => <div className="design-note" key={note.key}>
          <button type="button" id={note.key} disabled={Boolean(note.targets.length && !noteTargets.get(note.key)?.length)} onClick={() => {
            choose(...noteTargets.get(note.key) ?? []);
          }}><b>{index + 1}</b>{note.text}</button>
          <button type="button" aria-label={'Remove comment ' + (index + 1)}
            onClick={() => setNotes(notes.filter(item => item !== note))}>×</button>
        </div>)}
      </form>}
    </aside>
  </dialog>;
}
