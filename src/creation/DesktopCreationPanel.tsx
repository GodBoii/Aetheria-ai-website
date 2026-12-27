import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ApiRequest } from '../account-api';
import { HomeIcon } from '../home/HomeIcon';
import { MessageMarkdown } from '../workspace/MessageMarkdown';
import { waveOrigin, type WaveOrigin } from '../workspace/useSurfaceWave';
import { readCreationSkills, type ReviewVideo, videoDownloadUrl } from './creation-data';

type Catalog = ReturnType<typeof readCreationSkills>;
export type VideoSkill = Catalog['skills'][number];
type Skill = VideoSkill;
const automatic: Skill = { id: '', name: 'Automatic', instructions: 'The video agent chooses its workflow for each request.' };
const focusable = 'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), video[controls], [tabindex="0"]';

export function DesktopCreationPanel({ request, conversationId, children, toolbar, previewOpen, activity, onHidePreview, heading, expanded, onExpand, onClose, video,
  onSkillChanged, skillRequest, selectedSkillId = '' }: {
  request: ApiRequest;
  conversationId: string;
  children: ReactNode;
  toolbar: ReactNode;
  previewOpen: boolean;
  activity: boolean;
  onHidePreview: () => void;
  heading: RefObject<HTMLHeadingElement | null>;
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  onClose: (origin?: WaveOrigin) => void;
  video?: ReviewVideo;
  onSkillChanged: (skill: Skill | undefined) => void;
  skillRequest?: { skill: Skill };
  selectedSkillId?: string;
}) {
  const title = useId();
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const resize = useRef<HTMLButtonElement>(null);
  const dropdown = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const readerHeading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const animation = useRef<Animation>(null);
  const [menu, setMenu] = useState<'closed' | 'opening' | 'open' | 'closing'>('closed');
  const [reader, setReader] = useState<Skill | 'new'>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [skillName, setSkillName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<'loading' | 'saving'>();
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const lifetime = useRef<AbortController>(null);
  const path = '/api/creation/skills/' + encodeURIComponent(conversationId);
  const menuOpen = menu === 'opening' || menu === 'open';

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setPending('loading');
    void request(path, { signal: controller.signal }).then(readCreationSkills).then(result => {
      if (!controller.signal.aborted) {
        setCatalog(result);
        onSkillChanged(result.skills.find(skill => skill.id === result.selected));
      }
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not load video skills.');
    }).finally(() => { if (!controller.signal.aborted) setPending(undefined); });
    return () => { controller.abort(); animation.current?.cancel(); };
  }, [path, request, onSkillChanged]);

  useEffect(() => {
    if (skillRequest) {
      setReader(skillRequest.skill);
      setMenu('closed');
      setError('');
    }
  }, [skillRequest]);

  useEffect(() => {
    if (activity || previewOpen) setReader(undefined);
  }, [activity, previewOpen]);

  function applyCatalog(result: Catalog) {
    setCatalog(result);
    onSkillChanged(result.skills.find(skill => skill.id === result.selected));
  }

  async function update(method: 'GET' | 'PUT' | 'POST', fields?: object) {
    if (pending) return;
    const signal = lifetime.current?.signal;
    setPending(method === 'GET' ? 'loading' : 'saving');
    setError('');
    try {
      const result = readCreationSkills(await request(path, { method, body: fields, signal }));
      if (signal?.aborted) return;
      applyCatalog(result);
      return result;
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : 'Could not load video skills.');
    } finally {
      if (!signal?.aborted) setPending(undefined);
    }
  }

  useLayoutEffect(() => {
    if (menu !== 'opening') return;
    dropdown.current?.getBoundingClientRect();
    setMenu('open');
  }, [menu]);

  useEffect(() => {
    if (menu !== 'closing') return;
    let current = true;
    void Promise.allSettled(dropdown.current?.getAnimations().map(item => item.finished) ?? []).then(() => {
      if (current) setMenu('closed');
    });
    return () => { current = false; };
  }, [menu]);

  useLayoutEffect(() => {
    if (menu === 'open' && catalog) search.current?.focus({ preventScroll: true });
  }, [catalog, menu]);

  useLayoutEffect(() => {
    if (!reader) return;
    body.current?.querySelector('video')?.pause();
    if (body.current) body.current.scrollTop = 0;
    readerHeading.current?.focus({ preventScroll: true });
  }, [reader]);

  useEffect(() => {
    if (!menuOpen) return;
    function dismiss(event: PointerEvent) {
      if (!(event.target instanceof Node) || trigger.current?.contains(event.target) || dropdown.current?.contains(event.target)) return;
      setMenu('closing');
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menuOpen]);

  function showReader(next: Skill | 'new') {
    setMenu('closing');
    setReader(next);
    setError('');
  }

  function closeReader() {
    setReader(undefined);
    trigger.current?.focus();
  }

  function toggleExpanded() {
    if (!panel.current) return;
    const element = panel.current;
    const previous = element.getBoundingClientRect();
    animation.current?.cancel();
    onExpand(!expanded);
    resize.current?.focus({ preventScroll: true });
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    requestAnimationFrame(() => {
      if (!element.isConnected) return;
      const next = element.getBoundingClientRect();
      animation.current = element.animate([
        { transform: `translate(${previous.left - next.left}px, ${previous.top - next.top}px) scale(${previous.width / next.width}, ${previous.height / next.height})` },
        { transform: 'none' },
      ], { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' });
    });
  }

  async function download() {
    if (!video || downloading) return;
    const signal = lifetime.current?.signal;
    setDownloading(true);
    setError('');
    try {
      const url = video.src ?? videoDownloadUrl(await request(`/api/sessions/${encodeURIComponent(conversationId)}/content`, { signal }), video.id);
      if (signal?.aborted) return;
      const link = document.createElement('a');
      link.href = url;
      link.download = '';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : 'Could not download the video.');
    } finally {
      if (!signal?.aborted) setDownloading(false);
    }
  }

  const showing = previewOpen || Boolean(reader) || expanded;
  const skills = [automatic, ...catalog?.skills ?? []].filter(skill => skill.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    {expanded && <div className="creation-viewer-backdrop" aria-hidden="true" onClick={toggleExpanded} />}
    <section ref={panel} className="creation-desktop-viewer" data-expanded={expanded} aria-labelledby={title}
      role={expanded ? 'dialog' : undefined} aria-modal={expanded || undefined}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          if (menuOpen) { setMenu('closing'); trigger.current?.focus(); }
          else if (reader) closeReader();
          else if (expanded) toggleExpanded();
          else if (previewOpen || activity) onHidePreview();
          else onClose(waveOrigin(heading.current));
        }
        if (expanded && event.key === 'Tab') {
          const items = [...event.currentTarget.querySelectorAll<HTMLElement>(focusable)].filter(item => item.getClientRects().length && !item.closest('[inert]'));
          const first = items[0];
          const last = items.at(-1);
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      }}>
      <header className="creation-viewer-header">
        <div className="creation-viewer-heading"><h1 ref={heading} id={title} tabIndex={-1}>Creation Workspace</h1></div>
        <div className="creation-viewer-tools">
          <div className="creation-skill-anchor">
            <button ref={trigger} type="button" data-tour="skills" aria-label="Video skills" aria-expanded={menuOpen} aria-controls={menuId}
              onClick={() => {
                if (menuOpen) { setMenu('closing'); return; }
                setQuery('');
                setError('');
                setMenu('opening');
                if (!catalog) void update('GET');
              }}>Skills</button>
            <div ref={dropdown} id={menuId} className={`creation-skill-menu t-dropdown ${menu === 'open' ? 'is-open' : menu === 'closing' ? 'is-closing' : ''}`}
              data-origin="top-left" hidden={menu === 'closed'} inert={!menuOpen}
              onBlur={event => {
                if (event.relatedTarget instanceof Node && event.relatedTarget !== trigger.current
                  && !event.currentTarget.contains(event.relatedTarget)) setMenu('closing');
              }}>
              {catalog ? <>
                <input ref={search} type="search" aria-label="Find a skill" placeholder="Find a skill…" value={query} onChange={event => setQuery(event.target.value)} />
                <div className="creation-skill-library">
                  {skills.map(skill => <button type="button" key={skill.id} onClick={() => showReader(skill)}>
                    {skill.name}{selectedSkillId === skill.id && <small>In use</small>}
                  </button>)}
                  {!skills.length && <p>No matching skills.</p>}
                </div>
                <button type="button" onClick={() => showReader('new')}>+ New skill</button>
              </> : <p role="status">{error || 'Loading skills…'}</p>}
            </div>
          </div>
          {!expanded && toolbar}
          {video && showing && <button type="button" aria-label="Download video" title="Download video" disabled={downloading} onClick={() => void download()}><HomeIcon name="download" /></button>}
          {showing && <button ref={resize} type="button" className="creation-viewer-expand" aria-pressed={expanded}
            aria-label={expanded ? 'Restore viewer size' : 'Expand viewer'} title={expanded ? 'Restore viewer size · Esc' : 'Expand viewer'}
            onClick={toggleExpanded}><HomeIcon name={expanded ? 'viewer-restore' : 'viewer-expand'} /></button>}
          {showing && !expanded && <button type="button" aria-label="Hide panel" onClick={() => {
            if (reader) closeReader();
            onHidePreview();
          }} title="Hide panel">Hide</button>}
          <button type="button" className="creation-viewer-close" aria-label="Close viewer" title="Close viewer" onClick={event => {
            onClose(waveOrigin(event.currentTarget, event.detail ? event : undefined));
          }}><HomeIcon name="close" /></button>
        </div>
      </header>
      <div className="creation-viewer-content" hidden={!showing && (!error || activity || menuOpen)} ref={body}>
        <div className="creation-desktop-preview" hidden={Boolean(reader) || !showing}>{children}</div>
        {reader && <section className="creation-skill-reader" aria-label="Video skill">
          <header>
            <button type="button" onClick={closeReader}>← Back</button>
            <h2 ref={readerHeading} tabIndex={-1}>{reader === 'new' ? 'New skill' : reader.name}</h2>
            {reader !== 'new' && <button type="button" disabled={pending === 'saving' || selectedSkillId === reader.id}
              onClick={() => void update('PUT', { selected: reader.id })}>
              {selectedSkillId === reader.id ? 'In use' : 'Use in this chat'}
            </button>}
          </header>
          {reader === 'new' ? <form onSubmit={event => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const name = String(fields.get('name')).trim();
            void update('POST', { name, instructions: fields.get('instructions'), apply: false }).then(result => {
              const saved = result?.skills.find(skill => skill.name === name);
              if (saved) {
                setSkillName('');
                setInstructions('');
                setReader(current => current === 'new' ? saved : current);
              }
            });
          }}>
            <label className="creation-field">Name<input name="name" disabled={pending === 'saving'} value={skillName} onChange={event => setSkillName(event.target.value)} maxLength={80} required /></label>
            <label className="creation-field">Instructions <small>Markdown</small><textarea name="instructions" disabled={pending === 'saving'} value={instructions} onChange={event => setInstructions(event.target.value)} maxLength={16000} rows={12} required /></label>
            <button type="submit" disabled={pending === 'saving'}>Save skill</button>
          </form> : <MessageMarkdown text={reader.instructions} />}
        </section>}
        {pending === 'saving' && <p role="status">Saving…</p>}
        {error && !menuOpen && <p role="alert">{error}</p>}
      </div>
    </section>
  </>;
}
