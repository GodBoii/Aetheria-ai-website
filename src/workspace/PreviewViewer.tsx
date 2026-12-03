import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import './preview-viewer.css';

type Point = { x: number; y: number };
const minZoom = 0.5;
const maxZoom = 4;
const step = 1.25;

function gesture(points: Map<number, Point>) {
  const [a, b] = points.values();
  if (!a) return;
  return b ? {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  } : { center: a, distance: 0 };
}

export function PreviewViewer({ title, children, toolbar, panByDefault = false, allowPan = true }: {
  title: string;
  children: ReactNode;
  toolbar?: ReactNode;
  panByDefault?: boolean;
  allowPan?: boolean;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const currentZoom = useRef(1);
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [pan, setPan] = useState(panByDefault);
  const panEnabled = pan && allowPan;
  const expandLabel = expanded ? 'Exit full screen' : 'Full screen';
  const resetLabel = `Reset zoom, currently ${Math.round(zoom * 100)}%`;

  function zoomAt(requested: number, anchor?: Point, destination = anchor) {
    const area = viewport.current;
    const layer = content.current;
    if (!area || !layer) return;
    const next = Math.min(maxZoom, Math.max(minZoom, requested));
    const rect = area.getBoundingClientRect();
    const origin = anchor ? { x: anchor.x - rect.left, y: anchor.y - rect.top }
      : { x: area.clientWidth / 2, y: area.clientHeight / 2 };
    const target = destination ? { x: destination.x - rect.left, y: destination.y - rect.top } : origin;
    const ratio = next / currentZoom.current;
    const left = (area.scrollLeft + origin.x) * ratio - target.x;
    const top = (area.scrollTop + origin.y) * ratio - target.y;
    if (next !== currentZoom.current) {
      currentZoom.current = next;
      layer.style.zoom = String(next);
      setZoom(next);
    }
    area.scrollTo({ left, top, behavior: 'instant' });
  }

  useEffect(() => {
    const area = viewport.current;
    const layer = content.current;
    if (!area || !layer) return;
    const observer = new ResizeObserver(() => { layer.style.inlineSize = `${area.clientWidth}px`; });
    observer.observe(area);
    const wheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      const directZoom = dialog.current?.hasAttribute('data-pan') && !event.shiftKey;
      if (!directZoom && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? area.clientHeight : 1);
      zoomAt(currentZoom.current * Math.exp(-delta / 240), { x: event.clientX, y: event.clientY });
    };
    area.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      area.removeEventListener('wheel', wheel);
    };
  }, []);

  function reset() {
    zoomAt(1);
    viewport.current?.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!panEnabled || event.button !== 0 || pointers.current.size >= 2) return;
    if (event.target instanceof Element && event.target.closest('a, button, input, select, textarea, video, audio')) return;
    const area = event.currentTarget;
    const rect = area.getBoundingClientRect();
    if (event.clientX - rect.left >= area.clientWidth || event.clientY - rect.top >= area.clientHeight) return;
    event.preventDefault();
    area.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    area.dataset.dragging = '';
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!panEnabled || !pointers.current.has(event.pointerId)) return;
    const previous = gesture(pointers.current);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const next = gesture(pointers.current);
    if (!previous || !next) return;
    const scale = previous.distance > 0 ? next.distance / previous.distance : 1;
    zoomAt(currentZoom.current * scale, previous.center, next.center);
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) delete event.currentTarget.dataset.dragging;
  }

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') zoomAt(currentZoom.current * step);
    else if (event.key === '-') zoomAt(currentZoom.current / step);
    else if (event.key === '0') reset();
    else return;
    event.preventDefault();
  }

  function toggleExpanded() {
    const element = dialog.current;
    if (!element) return;
    if (element.open) {
      element.close();
      return;
    }
    element.showModal();
    setExpanded(true);
    expandButton.current?.focus({ preventScroll: true });
  }

  return <dialog ref={dialog} className="preview-viewer" role={expanded ? 'dialog' : 'presentation'} aria-label={expanded ? title : undefined}
    data-pan={panEnabled || undefined}
    onKeyDown={event => { if (expanded && event.key === 'Escape') event.stopPropagation(); }}
    onCancel={event => event.stopPropagation()}
    onClose={event => {
      event.stopPropagation();
      setExpanded(false);
      expandButton.current?.focus({ preventScroll: true });
    }}>
    <div className="preview-viewer-frame">
      <div className="preview-viewer-bar">
        {toolbar}
        <div className="preview-viewer-controls" role="group" aria-label={`${title} viewing controls`}>
          <button type="button" aria-label="Zoom out" title="Zoom out" disabled={zoom <= minZoom}
            onClick={() => zoomAt(currentZoom.current / step)}><HomeIcon name="zoomOut" /></button>
          <button type="button" aria-label={resetLabel} title={resetLabel} onClick={reset}><HomeIcon name="refresh" /></button>
          <button type="button" aria-label="Zoom in" title="Zoom in" disabled={zoom >= maxZoom}
            onClick={() => zoomAt(currentZoom.current * step)}><HomeIcon name="zoomIn" /></button>
          <button type="button" aria-label="Pan" aria-pressed={panEnabled} disabled={!allowPan} aria-controls={id}
            title="Pan: drag, pinch, or scroll to zoom" onClick={() => setPan(current => !current)}><HomeIcon name="move" /></button>
          <button type="button" ref={expandButton} aria-label={expandLabel} title={expandLabel} onClick={toggleExpanded}>
            <HomeIcon name={expanded ? 'exitFullscreen' : 'fullscreen'} />
          </button>
        </div>
      </div>
      <div id={id} ref={viewport} className="preview-viewer-viewport" tabIndex={0} role="region" aria-label={`${title} viewport`}
        onKeyDown={keyboard} onPointerDown={pointerDown} onPointerMove={pointerMove}
        onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd}>
        <div ref={content} className="preview-viewer-content">{children}</div>
      </div>
    </div>
  </dialog>;
}
