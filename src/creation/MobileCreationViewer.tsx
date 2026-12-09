import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { HomeIcon } from '../home/HomeIcon';
import { isRecord } from '../onboarding/model';
import { CreationPreview } from './CreationPreview';
import { CreationSkills } from './CreationSkills';
import { readSavedCreationVideos, type ReviewVideo, type VideoNote } from './creation-data';

type Tab = 'videos' | 'skills';
const tabs = [{ id: 'videos', label: 'Videos' }, { id: 'skills', label: 'Skills' }] as const;

export function MobileCreationViewer({ request, conversationId, videos, videoRequest, hasConversation, running,
  onStage, onClose }: {
  request: ApiRequest;
  conversationId: string;
  videos: readonly ReviewVideo[];
  videoRequest?: { id: string };
  hasConversation: boolean;
  running: boolean;
  onStage: (note: VideoNote) => void;
  onClose: () => void;
}) {
  const viewer = useRef<HTMLDialogElement>(null);
  const tabbar = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const title = useId();
  const [tab, setTab] = useState<Tab>('videos');
  const [skillsOpened, setSkillsOpened] = useState(false);
  const [saved, setSaved] = useState<ReviewVideo[]>([]);
  const [loading, setLoading] = useState(hasConversation);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useLayoutEffect(() => {
    const dialog = viewer.current;
    if (!dialog) return;
    const viewport = window.visualViewport;
    function keepInView() {
      if (!dialog || !viewport) return;
      const top = viewport.scale === 1 ? Math.max(0, viewport.offsetTop) : 0;
      const bottom = viewport.scale === 1 ? Math.max(0, document.documentElement.clientHeight - viewport.height - top) : 0;
      dialog.style.setProperty('--viewer-viewport-top', `${top}px`);
      dialog.style.setProperty('--viewer-viewport-bottom', `${bottom}px`);
    }
    dialog.showModal();
    keepInView();
    dialog.getBoundingClientRect();
    dialog.classList.add('is-open');
    viewport?.addEventListener('resize', keepInView);
    viewport?.addEventListener('scroll', keepInView);
    return () => {
      viewport?.removeEventListener('resize', keepInView);
      viewport?.removeEventListener('scroll', keepInView);
      dialog.close();
    };
  }, []);

  useEffect(() => {
    if (!hasConversation) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError('');
    void request(`/api/sessions/${encodeURIComponent(conversationId)}/content`, { signal })
      .then(readSavedCreationVideos)
      .then(result => { if (!signal.aborted) setSaved(result); })
      .catch((failure: unknown) => {
        if (!signal.aborted && !(isRecord(failure) && failure.status === 404)) {
          setError('Could not load saved videos.');
        }
      }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [conversationId, request, hasConversation, running, retry]);

  function selectTab(next: Tab) {
    setTab(next);
    if (next === 'skills') setSkillsOpened(true);
  }

  function dismiss() {
    const dialog = viewer.current;
    if (!dialog || closing.current) return;
    closing.current = true;
    dialog.classList.replace('is-open', 'is-closing');
    dialog.getBoundingClientRect();
    void Promise.allSettled(dialog.getAnimations().map(animation => animation.finished)).then(() => {
      if (!dialog.isConnected) return;
      dialog.close();
      onClose();
    });
  }

  const library = new Map(saved.map(video => [video.id, video]));
  for (const video of videos) {
    const stored = library.get(video.id);
    library.set(video.id, stored ? { ...stored, src: stored.src ?? video.src } : video);
  }
  const titles = new Map<string, number>();
  const clips = [...library.values()].map(video => {
    const count = (titles.get(video.title) ?? 0) + 1;
    titles.set(video.title, count);
    return count === 1 ? video : { ...video, title: `${video.title} (${count})` };
  });

  return <dialog ref={viewer} className="mobile-creation-viewer t-modal" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <header>
      <h2 id={title}><HomeIcon name="film" /> Creation viewer</h2>
      <button type="button" className="creation-viewer-dismiss" aria-label="Close viewer" onClick={dismiss}><HomeIcon name="close" /></button>
    </header>
    <div ref={tabbar} className="mobile-creation-tabs" role="tablist" aria-label="Creation viewer"
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'videos' : event.key === 'End' ? 'skills' : tab === 'videos' ? 'skills' : 'videos';
        selectTab(next);
        tabbar.current?.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
      }}>
      {tabs.map(({ id, label }) => <button key={id} type="button" role="tab" id={`${title}-${id}-tab`} data-tab={id}
        aria-selected={tab === id} aria-controls={`${title}-${id}`} tabIndex={tab === id ? 0 : -1} onClick={() => selectTab(id)}>
        {label}{id === 'videos' && library.size > 0 && <span aria-hidden="true">{library.size}</span>}
      </button>)}
    </div>
    <div className="mobile-creation-panel" role="tabpanel" id={title + '-videos'} aria-labelledby={title + '-videos-tab'} hidden={tab !== 'videos'}>
      {error && <div className="creation-library-error"><p role="alert">{error}</p>
        <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button>
      </div>}
      <CreationPreview request={request} conversationId={conversationId} videos={clips}
        active={tab === 'videos'} running={running} loading={loading} canStage={!running} videoRequest={videoRequest}
        onStage={note => { onStage(note); dismiss(); }} />
    </div>
    <div className="mobile-creation-panel" role="tabpanel" id={title + '-skills'} aria-labelledby={title + '-skills-tab'} hidden={tab !== 'skills'}>
      {skillsOpened && <CreationSkills request={request} conversationId={conversationId} />}
    </div>
  </dialog>;
}
