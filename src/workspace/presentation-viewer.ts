import { loadPresentation, getSlides, getSlideSize } from '@office-kit/pptx';
import { renderSlideToSvg } from '@office-kit/pptx-preview';
import type { EditorHandle } from '@office-kit/pptx-editor';
import editorStyles from './presentation-editor.css?raw';

export interface DeckSession {
  dirty: boolean;
  download?: () => Promise<void>;
}

interface ViewerOptions {
  container: HTMLElement;
  controls: HTMLElement;
  bytes: Uint8Array;
  filename: string;
  save: (name: string, bytes: Uint8Array) => void;
  expand: (value: boolean) => void;
  signal: AbortSignal;
  session: DeckSession;
}

// Render slide SVGs as images so file content never becomes application markup.
async function renderSlides(bytes: Uint8Array, target: HTMLElement, signal: AbortSignal) {
  const deck = await loadPresentation(bytes);
  signal.throwIfAborted();
  const slides = getSlides(deck);
  if (!slides.length) throw new Error('No slides');
  const list = document.createElement('ol');
  list.className = 'deck-slides';
  list.tabIndex = 0;
  list.setAttribute('aria-label', 'Presentation slides');
  const { width, height } = getSlideSize(deck) ?? { width: 16, height: 9 };
  const urls = new Map<HTMLImageElement, string>();
  const pending = new Set<HTMLImageElement>();
  let frame = 0;
  function paintNext() {
    frame = 0;
    if (signal.aborted) return;
    const image = pending.values().next().value;
    if (!image) return;
    pending.delete(image);
    try {
      const svg = renderSlideToSvg(deck, slides[Number(image.dataset.index)]);
      image.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      urls.set(image, image.src);
    } catch (error) {
      console.warn('Slide rendering failed', image.dataset.index, error instanceof Error ? error.name : 'Unknown');
      image.alt = 'Slide unavailable. Download to view in PowerPoint.';
    }
    if (pending.size) frame = requestAnimationFrame(paintNext);
  }
  const observer = new IntersectionObserver(entries => {
    if (signal.aborted) return;
    for (const { target: image, isIntersecting } of entries) {
      if (!(image instanceof HTMLImageElement)) continue;
      const url = urls.get(image);
      if (!isIntersecting) {
        pending.delete(image);
        if (url) {
          URL.revokeObjectURL(url);
          image.removeAttribute('src');
          urls.delete(image);
        }
        continue;
      }
      if (!url) pending.add(image);
    }
    // Start the first visible slide immediately, then yield between SVG conversions.
    if (!frame && pending.size) paintNext();
  }, { root: list, rootMargin: '50% 0px' });
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    pending.clear();
    observer.disconnect();
    urls.forEach(url => URL.revokeObjectURL(url));
  }, { once: true });
  for (const index of slides.keys()) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = 'Slide ' + (index + 1) + ' of ' + slides.length;
    const image = new Image();
    image.alt = 'Slide ' + (index + 1);
    image.style.aspectRatio = width + ' / ' + height;
    image.dataset.index = String(index);
    observer.observe(image);
    image.onerror = () => { image.alt = 'Slide unavailable. Download to view in PowerPoint.'; };
    item.append(label, image);
    list.append(item);
  }
  target.replaceChildren(list);
}

function headerButton(label: string, path: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'deck-tool';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path/></svg><span></span>';
  button.querySelector('path')!.setAttribute('d', path);
  button.querySelector('span')!.textContent = label;
  return button;
}

// The pinned editor isolates its chrome in an open shadow root.
function setupEditorChrome(host: HTMLElement, toggle: HTMLButtonElement) {
  const widget = host.querySelector('office-kit-pptx-editor');
  if (!widget?.shadowRoot) throw new Error('Editor unavailable');
  const root = widget.shadowRoot;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(editorStyles);
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];

  const focus = headerButton('Focus', 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 8h8v8H8z');
  focus.setAttribute('aria-pressed', 'false');
  focus.title = 'Hide ribbon and slide thumbnails';
  focus.onclick = () => {
    const active = widget.toggleAttribute('data-focus');
    focus.setAttribute('aria-pressed', String(active));
    focus.title = active ? 'Restore ribbon and slide thumbnails' : 'Hide ribbon and slide thumbnails';
  };
  toggle.before(focus);

  const notes = headerButton('Notes', 'M5 3h14a1 1 0 0 1 1 1v11l-6 6H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 21v-6h6M8 8h8M8 12h5');
  notes.title = 'Speaker notes and image credits';
  // The first labelled toggle is Notes in both supported editor languages.
  const nativeNotes = root.querySelector<HTMLButtonElement>('.statusbar > button.labelled[aria-pressed]');
  const controller = new AbortController();
  const { signal } = controller;
  if (nativeNotes) {
    nativeNotes.dataset.deckNotes = '';
    const isOpen = () => nativeNotes.getAttribute('aria-pressed') === 'true';
    const sync = () => notes.setAttribute('aria-expanded', String(isOpen()));
    const observer = new MutationObserver(sync);
    observer.observe(nativeNotes, { attributes: true, attributeFilter: ['aria-pressed'] });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    if (isOpen()) nativeNotes.click();
    sync();
    focus.before(notes);
    notes.onclick = () => {
      nativeNotes.click();
      queueMicrotask(() => root.querySelector<HTMLElement>('.notes-pane [role=textbox]')?.focus());
    };
    document.addEventListener('pointerdown', event => {
      if (!isOpen() || (event.target instanceof Node && notes.contains(event.target))) return;
      const pane = root.querySelector('.notes-pane');
      if (!pane || !event.composedPath().includes(pane)) nativeNotes.click();
    }, { capture: true, signal });
    toggle.closest('dialog')?.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !isOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      nativeNotes.click();
      notes.focus();
    }, { capture: true, signal });
  }
  return () => {
    controller.abort();
    focus.remove();
    notes.remove();
  };
}

export async function openPresentation({ container, controls, bytes, filename, save, expand, signal, session }: ViewerOptions) {
  signal.throwIfAborted();
  let currentPreview = new AbortController();
  signal.addEventListener('abort', () => currentPreview.abort(), { once: true });
  await renderSlides(bytes, container, currentPreview.signal);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'deck-edit';
  toggle.textContent = 'Edit';
  const loadEditor = () => import('@office-kit/pptx-editor');
  const prepareEditor = () => {
    // A failed speculative request must not disable the normal click path.
    void loadEditor().catch(() => undefined);
  };
  toggle.addEventListener('pointerdown', prepareEditor, { once: true, signal });
  toggle.addEventListener('focus', prepareEditor, { once: true, signal });
  controls.prepend(toggle);
  let editor: EditorHandle | undefined;
  let disposeChrome: (() => void) | undefined;
  let wasExpanded = false;
  let changed = false;
  const editedName = filename.replace(/\.pptx$/i, '') + ' - edited.pptx';

  session.download = async () => {
    if (editor) return editor.save();
    save(changed ? editedName : filename, bytes);
    session.dirty = false;
  };
  signal.addEventListener('abort', () => {
    disposeChrome?.();
    toggle.remove();
    editor?.destroy();
    container.replaceChildren();
  }, { once: true });

  async function edit() {
    const host = document.createElement('div');
    host.className = 'deck-editor';
    host.setAttribute('role', 'status');
    host.textContent = 'Opening editor…';
    host.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.defaultPrevented || event.altKey || !(event.ctrlKey || event.metaKey) || !/^[zy]$/i.test(event.key)) return;
      const target = event.composedPath()[0];
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, [role=textbox]'))) return;
      const action = event.shiftKey || event.key.toLowerCase() === 'y' ? 'Redo' : 'Undo';
      const root = host.querySelector('office-kit-pptx-editor')?.shadowRoot;
      const button = root?.querySelector<HTMLButtonElement>('button[aria-label="' + action + '"]');
      if (button) {
        event.preventDefault();
        button.click();
      }
    });
    wasExpanded = container.closest('[data-expanded=true]') !== null;
    expand(true);
    container.append(host);
    try {
      const { mountEditor } = await loadEditor();
      signal.throwIfAborted();
      host.removeAttribute('role');
      host.replaceChildren();
      editor = mountEditor(host, {
        source: bytes, fileName: filename, compact: true,
        onSave: async data => {
          if (signal.aborted) return false;
          save(editedName, data);
          session.dirty = false;
          return true;
        }
      });
      editor.on('change', () => {
        changed = true;
        session.dirty = true;
      });
      await editor.ready;
      signal.throwIfAborted();
      disposeChrome = setupEditorChrome(host, toggle);
      currentPreview.abort();
      container.querySelector('.deck-slides')?.remove();
      toggle.textContent = 'Preview';
    } catch (error) {
      if (!signal.aborted) {
        editor?.destroy();
        editor = undefined;
        host.remove();
        expand(wasExpanded);
      }
      throw error;
    }
  }

  async function showPreview() {
    if (!editor) return;
    const snapshot = changed ? await editor.snapshot() : bytes;
    signal.throwIfAborted();
    currentPreview = new AbortController();
    await renderSlides(snapshot, container, currentPreview.signal);
    bytes = snapshot;
    disposeChrome?.();
    disposeChrome = undefined;
    editor.destroy();
    editor = undefined;
    toggle.textContent = 'Edit';
    expand(wasExpanded);
  }

  toggle.onclick = async () => {
    toggle.disabled = true;
    try {
      if (editor) {
        const host = container.querySelector<HTMLElement>('.deck-editor');
        if (host) host.inert = true;
        try {
          await showPreview();
        } finally {
          if (host) host.inert = false;
        }
      } else await edit();
    } catch (error) {
      if (!signal.aborted) {
        console.warn('Presentation mode unavailable', error instanceof Error ? error.name : 'Unknown');
        window.alert('Could not switch views. Download this deck to open it in PowerPoint.');
      }
    } finally {
      toggle.disabled = false;
    }
  };
}
