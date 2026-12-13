import { useId, useLayoutEffect, useRef } from 'react';
import type { ApiRequest } from '../account-api';
import { HomeIcon } from '../home/HomeIcon';
import { CreationPreview } from './CreationPreview';
import { CreationSkills } from './CreationSkills';
import type { ReviewVideo, VideoNote } from './creation-data';
import type { CreationWorkView } from './CreationWorkMenu';

export function MobileCreationViewer({ request, conversationId, view, videos, videoRequest, running,
  onStage, onClose, onSelect }: {
  request: ApiRequest;
  conversationId: string;
  view: CreationWorkView;
  videos: readonly ReviewVideo[];
  videoRequest?: { id: string; note?: VideoNote };
  running: boolean;
  onStage: (note: VideoNote) => void;
  onClose: () => void;
  onSelect: (id: string) => void;
}) {
  const viewer = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const title = useId();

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

  const titles = new Map<string, number>();
  const clips = videos.map(video => {
    const count = (titles.get(video.title) ?? 0) + 1;
    titles.set(video.title, count);
    return count === 1 ? video : { ...video, title: `${video.title} (${count})` };
  });

  return <dialog ref={viewer} className="mobile-creation-viewer t-modal" data-view={view} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    {view === 'skills' ? <CreationSkills request={request} conversationId={conversationId} headingId={title} onClose={dismiss} /> : <>
    <header>
      <h2 id={title}><HomeIcon name="film" /> Video Canvas</h2>
      <button type="button" className="creation-viewer-dismiss" aria-label="Close viewer" onClick={dismiss}><HomeIcon name="close" /></button>
    </header>
    <div className="mobile-creation-panel">
      <CreationPreview request={request} conversationId={conversationId} videos={clips}
        active running={running} canStage={!running} videoRequest={videoRequest} onSelect={onSelect}
        onStage={note => { onStage(note); dismiss(); }} />
    </div>
    </>}
  </dialog>;
}
