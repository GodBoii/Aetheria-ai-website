import { useEffect, useRef, useState } from 'react';
import { HomeIcon } from './HomeIcon';
import { featureSlides, getShortcuts, presentationTemplates, promptStarters, shortcuts, type Shortcut } from './homeData';
import type { HomeRecentItem, HomeRequest } from './HomeScreen';

function FeatureCarousel({ hidden }: { hidden: boolean }) {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const length = featureSlides.length;
  const slide = featureSlides[index];

  useEffect(() => {
    if (hidden || hovered || focused) return;
    let timer: number | undefined;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

    function updateTimer() {
      window.clearInterval(timer);
      if (!document.hidden && !reducedMotion.matches) {
        timer = window.setInterval(() => setIndex((current) => (current + 1) % length), 5000);
      }
    }

    updateTimer();
    document.addEventListener('visibilitychange', updateTimer);
    reducedMotion.addEventListener('change', updateTimer);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', updateTimer);
      reducedMotion.removeEventListener('change', updateTimer);
    };
  }, [hidden, hovered, focused, length]);

  return (
    <section className="home-feature-carousel" aria-label="Aetheria features" hidden={hidden}
      onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)} onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}>
      <div className="home-feature-track">
        <div className="home-feature-slide" key={slide.title}>
          <div>
            <h2>{slide.title}</h2>
            <p>{slide.description}</p>
          </div>
          <div className="home-feature-image"><img src={slide.image} alt="" width="130" height="76" /></div>
        </div>
      </div>
      <div className="home-feature-controls" aria-label="Feature carousel controls">
        <button type="button" aria-label="Previous feature" onClick={() => setIndex((index + length - 1) % length)}><HomeIcon name="left" /></button>
        {featureSlides.map(({ title }, position) => (
          <button className="home-feature-dot" type="button" key={title} aria-label={`Go to slide ${position + 1}`} title={title} aria-current={position === index ? 'true' : undefined} onClick={() => setIndex(position)} />
        ))}
        <button type="button" aria-label="Next feature" onClick={() => setIndex((index + 1) % length)}><HomeIcon name="right" /></button>
      </div>
    </section>
  );
}

function PresentationTemplates({ templateId, onSelect }: { templateId: string | undefined; onSelect: (id: string | undefined) => void }) {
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

function RecentItems({ kind, items, onOpenWorkspace }: { kind: 'tasks' | 'sessions'; items: readonly HomeRecentItem[]; onOpenWorkspace: (request: HomeRequest) => void }) {
  const isTasks = kind === 'tasks';
  return (
    <div className="home-recent-content">
      {items.length ? (
        <ul className="home-recent-list">
          {items.slice(0, isTasks ? 3 : 6).map(({ id, title, meta }) => (
            <li key={id}>
              <button type="button" onClick={() => onOpenWorkspace({ kind: isTasks ? 'task' : 'session', id })}>
                <span><strong>{title}</strong><small>{meta}</small></span><HomeIcon name="right" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="home-recent-empty">
          {isTasks ? 'No recent tasks yet. Tasks will appear here once you create them.' : 'No recent conversations yet. Once you start chatting, your latest sessions will appear here automatically.'}
        </p>
      )}
      {isTasks && <button className="home-recent-action" type="button" onClick={() => onOpenWorkspace({ kind: 'panel', panel: 'tasks' })}>Open Tasks Panel</button>}
    </div>
  );
}

interface HomeShortcutsProps {
  goals: readonly string[];
  start?: string;
  templateId: string | undefined;
  onSelectTemplate: (id: string | undefined) => void;
  onPrefill: (prompt: string) => void;
  onOpenWorkspace: (request: HomeRequest) => void;
  recentSessions: readonly HomeRecentItem[];
  recentTasks: readonly HomeRecentItem[];
}

export function HomeShortcuts({ goals, start, templateId, onSelectTemplate, onPrefill, onOpenWorkspace, recentSessions, recentTasks }: HomeShortcutsProps) {
  const [selection, setSelection] = useState<Shortcut | null>(start === 'slides' ? 'templates' : null);
  const visibleShortcuts = getShortcuts(goals);
  const selected = selection && visibleShortcuts.includes(selection) ? selection : null;

  return (
    <>
      <section className="home-shortcuts" aria-label="Welcome overview">
        <div className="home-pills" aria-label="Prompt shortcuts">
          {visibleShortcuts.map((key) => (
            <button type="button" key={key} aria-label={shortcuts[key].label} aria-pressed={selected === key} onClick={() => setSelection(selected === key ? null : key)}>
              <HomeIcon name={shortcuts[key].icon} /><span>{shortcuts[key].label}</span>
            </button>
          ))}
        </div>
        {selected && (
          <div className="home-shortcut-content" key={selected}>
            {selected === 'templates' ? (
              <PresentationTemplates templateId={templateId} onSelect={onSelectTemplate} />
            ) : selected === 'sessions' || selected === 'tasks' ? (
              <RecentItems kind={selected} items={selected === 'tasks' ? recentTasks : recentSessions} onOpenWorkspace={onOpenWorkspace} />
            ) : (
              <div className="home-prompt-grid">
                {promptStarters[selected].map(({ icon, title, description, prompt }) => (
                  <button type="button" key={title} onClick={() => onPrefill(prompt)}>
                    <span className="home-prompt-icon"><HomeIcon name={icon} /></span>
                    <span><strong>{title}</strong><small>{description}</small></span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
      <FeatureCarousel hidden={selected !== null} />
    </>
  );
}
