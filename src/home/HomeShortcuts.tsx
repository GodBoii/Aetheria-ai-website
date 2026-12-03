import { useEffect, useRef, useState } from 'react';
import { HomeIcon } from './HomeIcon';
import { presentationTemplates } from './homeData';

export function PresentationTemplates({ templateId, onSelect }: { templateId: string | undefined; onSelect: (id: string | undefined) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [previewId, setPreviewId] = useState<string>();
  const [scrollPosition, setScrollPosition] = useState({ atStart: true, atEnd: false });
  const preview = presentationTemplates.find(({ id }) => id === previewId);

  function updateScrollPosition() {
    const element = row.current;
    if (!element) return;
    setScrollPosition({ atStart: element.scrollLeft <= 4, atEnd: element.scrollLeft + element.clientWidth >= element.scrollWidth - 4 });
  }

  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const observer = new ResizeObserver(updateScrollPosition);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (previewId && !dialog.current?.open) dialog.current?.showModal();
  }, [previewId]);

  function scroll(direction: -1 | 1) {
    row.current?.scrollBy({ left: direction * 280, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  return (
    <>
      <div className="home-template-scroller">
        <div className="home-template-row" ref={row} onScroll={updateScrollPosition}>
          {presentationTemplates.map((template) => (
            <article className="home-template-card" key={template.id} data-selected={template.id === templateId}>
              <button className="home-template-select" type="button" aria-pressed={template.id === templateId} onClick={() => onSelect(template.id === templateId ? undefined : template.id)}>
                <img src={template.cover} alt="" width="720" height="405" loading="lazy" />
                <span><strong>{template.name}</strong><small>{template.description}</small></span>
                {template.id === templateId && <span className="home-template-check"><HomeIcon name="check" /></span>}
              </button>
              <button type="button" className="home-template-preview" aria-label={`Preview ${template.name}`} title="Preview slide layout" onClick={() => setPreviewId(template.id)}><HomeIcon name="eye" /></button>
            </article>
          ))}
        </div>
        <button type="button" className="home-template-arrow" aria-label="Scroll left" hidden={scrollPosition.atStart} onClick={() => scroll(-1)}><HomeIcon name="left" /></button>
        <button type="button" className="home-template-arrow home-template-arrow-right" aria-label="Scroll right" hidden={scrollPosition.atEnd} onClick={() => scroll(1)}><HomeIcon name="right" /></button>
      </div>
      <p className="home-template-hint">Select a template before asking for slides, or let AI choose automatically.</p>
      <dialog className="home-template-dialog" aria-labelledby="home-template-preview-title" ref={dialog} onClose={() => setPreviewId(undefined)}
        onPointerDown={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        {preview && (
          <div className="home-template-dialog-content">
            <header>
              <div><h2 id="home-template-preview-title">{preview.name}</h2><p>{preview.description}</p></div>
              <button type="button" aria-label="Close preview" autoFocus onClick={() => dialog.current?.close()}><HomeIcon name="close" /></button>
            </header>
            <img src={preview.cover} alt={`${preview.name} example title slide`} width="720" height="405" />
            <button type="button" className="home-template-use" onClick={() => { dialog.current?.close(); onSelect(preview.id); }}>Use this template</button>
          </div>
        )}
      </dialog>
    </>
  );
}
