import { TurnFailure } from './TurnFailure';
import { useThreadScroll } from './useThreadScroll';
import { Activity, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from '../account-api';
import { parseHistoryFiles, type HistoryFile } from '../history/history-data';
import { HomeIcon } from '../home/HomeIcon';
import { HomeDock } from '../home/HomeDock';
import { ChatComposer } from './ChatComposer';
import { BrowserActivity } from './BrowserActivity';
import { ComposerAttachments } from './ComposerAttachments';
import { blankTurn, useConversation, type SelectedChat, type TurnRequest } from './useConversation';
import { MessageMarkdown } from './MessageMarkdown';
import { PreviewViewer } from './PreviewViewer';
import { OutputImage } from './OutputPreview';
import { PresentationCard } from './PresentationCard';
import type { ToolSettings } from './tool-config';
import type { DeploymentProject } from '../account/services/AccountServices';
import { ArtifactCard } from './ArtifactCard';
import { ReasoningDisclosure } from './ReasoningDisclosure';
import { QuestionForm } from './QuestionForm';
import { PromptActions, ReplyActions, ReplyActionFeedback, useReplyActions } from './ReplyActions';
import type { RunningChat } from './running-chat-data';
import { useSurfaceWave, waveOrigin, type WaveOrigin } from './useSurfaceWave';
import { CreationPreview } from '../creation/CreationPreview';
import { MobileCreationViewer } from '../creation/MobileCreationViewer';
import { CreationWorkMenu, type CreationWorkView } from '../creation/CreationWorkMenu';
import { useCreationVideos } from '../creation/useMobileCreationVideos';
import { fileKey, isVideo } from './attachment-files';
import { readCreationSkills, savedVideoIds, videoNoteText, type ReviewVideo, type VideoNote } from '../creation/creation-data';
import type { VideoSkill } from '../creation/DesktopCreationPanel';
import { useCreationDesktop } from '../creation/useCreationDesktop';
import { useCreationWave } from '../creation/useCreationWave';
import './conversation.css';
import '../creation/creation.css';
import '../creation/creation-desktop.css';
import '../creation/creation-mobile.css';

interface Props {
  request: ApiRequest;
  theme: 'dark' | 'light';
  animatedIcons: boolean;
  avatarUrl: string | null;
  visible: boolean;
  composerActive: boolean;
  id: string;
  restore?: boolean;
  resume?: RunningChat;
  coder?: boolean;
  creation?: boolean;
  creationOpening?: { origin?: WaveOrigin };
  project?: DeploymentProject;
  initialPrompt?: TurnRequest;
  initialPromptId?: string;
  composerOrigin?: DOMRect;
  runningWave?: WaveOrigin;
  initialFiles?: File[];
  tools: ToolSettings;
  selected: readonly SelectedChat[];
  onSelect: (selection: readonly SelectedChat[]) => void;
  onOpenAccount: (origin?: WaveOrigin) => void;
  onOpenHistory: () => void;
  onOpenTasks: () => void;
  onOpenCoder: (conversationId: string, origin?: WaveOrigin) => void;
  onOpenCreation: (origin?: WaveOrigin) => void;
  onCloseCreation: (origin?: WaveOrigin, keepConversation?: boolean, homeDraft?: string) => void;
  onNewCreation: () => void;
  onHome: () => void;
  homeDraftSeed?: { prompt: string };
  onHomeDraftSent: () => void;
  windowControls?: ReactNode;
}

function SecondaryDialog({ title, children, onClose }: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="conversation-dialog" aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
      <header><h2>{title}</h2><button type="button" aria-label={`Close ${title}`} onClick={onClose}><HomeIcon name="close" /></button></header>
      {children}
    </dialog>
  );
}

function Attachments({ request, id, theme, onClose }: { request: ApiRequest; id: string; theme: 'dark' | 'light'; onClose: () => void }) {
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'ready'; files: HistoryFile[] } | { kind: 'error'; message: string }>({ kind: 'loading' });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setState({ kind: 'loading' });
    void request(`/api/sessions/${encodeURIComponent(id)}/content`, { signal }).then(result => {
      if (!signal.aborted) setState({ kind: 'ready', files: parseHistoryFiles(result) });
    }).catch(error => {
      if (!signal.aborted) setState({ kind: 'error', message: error instanceof Error ? error.message : 'Could not load conversation content.' });
    });
    return () => controller.abort();
  }, [id, request, retry]);
  return (
    <SecondaryDialog title="Conversation content" onClose={onClose}>
      {state.kind === 'loading' && <p role="status">Loading content…</p>}
      {state.kind === 'error' && <><p className="conversation-error" role="alert">{state.message}</p><button type="button" onClick={() => setRetry(retry + 1)}>Retry</button></>}
      {state.kind === 'ready' && (state.files.length ? (
        <ul className="conversation-files">{state.files.map(file => <li key={file.id}>
          {file.artifactId
            ? <ArtifactCard file={{ id: file.artifactId, name: file.name }} request={request} theme={theme} />
            : <><strong>{file.name}</strong>
              {file.links.map(link => <a key={link.href} href={link.href} target="_blank" rel="noreferrer">{link.label}</a>)}
            </>}
        </li>)}</ul>
      ) : <p>No files in this conversation.</p>)}
    </SecondaryDialog>
  );
}

export function ConversationWindow({
  request, theme, animatedIcons, avatarUrl, visible, composerActive, id, restore = false, resume, coder = false, creation: creationRequested = false,
  creationOpening, project, initialPrompt, initialFiles, initialPromptId, composerOrigin, runningWave, tools, selected, onSelect, onOpenAccount,
  onOpenHistory, onOpenTasks, onOpenCoder, onOpenCreation, onCloseCreation, onNewCreation, onHome, homeDraftSeed, onHomeDraftSent, windowControls,
}: Props) {
  const [draft, setDraft] = useState('');
  const [failedFiles, setFailedFiles] = useState<File[]>();
  const [localError, setLocalError] = useState('');
  const [showContent, setShowContent] = useState(false);
  const [mobileView, setMobileView] = useState<CreationWorkView>();
  const [draftFiles, setDraftFiles] = useState<readonly File[]>([]);
  const desktop = useCreationDesktop();
  const [desktopMode, setDesktopMode] = useState<boolean>();
  const [viewerHidden, setViewerHidden] = useState(false);
  const [viewerExpanded, setViewerExpanded] = useState(false);
  const [workspaceWave, setWorkspaceWave] = useState<WaveOrigin>();
  const [activeSkill, setActiveSkill] = useState<VideoSkill>();
  const [skillRequest, setSkillRequest] = useState<{ skill: VideoSkill }>();
  const [videoRequest, setVideoRequest] = useState<{ id: string; note?: VideoNote }>();
  const [removingSkill, setRemovingSkill] = useState(false);
  const [videoNotes, setVideoNotes] = useState<VideoNote[]>([]);
  const [selectedImage, setSelectedImage] = useState<{ src: string; title: string }>();
  const workspace = useRef<HTMLElement>(null);
  const { scroll, thread } = useThreadScroll(visible, true);
  const heading = useRef<HTMLHeadingElement>(null);
  const composerSlot = useRef<HTMLElement>(null);
  const firstMessage = useRef<HTMLDivElement>(null);
  const handled = useRef<string>(undefined);
  const [handledPromptId, setHandledPromptId] = useState<string>();
  const mode = desktop ? desktopMode ?? (creationRequested || undefined) : creationRequested || undefined;
  const run = useConversation({ request, conversationId: id, restore, resume, coder, creation: mode,
    project, context: selected, tools, visible });
  const creationMode = mode ?? run.savedCreation;
  const creation = creationMode && (!desktop || !viewerHidden);
  const desktopViewer = desktop && creation;
  const mobileCreation = !desktop && creation;
  const mobileViewer = visible && mobileCreation ? mobileView : undefined;
  const expanded = desktopViewer && viewerExpanded;
  const replyActions = useReplyActions(run.title, run.turns);

  useEffect(() => {
    if (homeDraftSeed) setDraft(homeDraftSeed.prompt);
  }, [homeDraftSeed]);

  useEffect(() => {
    if (!mobileCreation || !visible) setMobileView(undefined);
  }, [mobileCreation, visible]);

  useLayoutEffect(() => {
    if (!desktop || !creationOpening) return;
    setDesktopMode(true);
    setViewerHidden(false);
    setWorkspaceWave(undefined);
  }, [desktop, creationOpening]);

  const queuedTurn = initialPrompt && initialPromptId && handledPromptId !== initialPromptId
    ? blankTurn(initialPromptId, initialPrompt.prompt, initialPrompt.files)
    : undefined;
  const turns = queuedTurn ? [...run.turns, queuedTurn] : run.turns;
  const activeTurnId = run.activeTurnId ?? queuedTurn?.id;

  function handlePrompt(promptId: string) {
    handled.current = promptId;
    setHandledPromptId(promptId);
  }

  function restoreDraft(input: TurnRequest) {
    setDraft(current => current || input.prompt);
    if (input.files.length) setFailedFiles(input.files);
  }

  useEffect(() => {
    if (run.connection !== 'connected' || run.state !== 'ready' || !initialPrompt || !initialPromptId || handled.current === initialPromptId) return;
    handlePrompt(initialPromptId);
    void run.send(initialPrompt, { queuedId: initialPromptId }).catch(error => {
      restoreDraft(initialPrompt);
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setLocalError(error instanceof Error ? error.message : 'Could not send your message.');
      }
    });
  }, [initialPrompt, initialPromptId, run.connection, run.state, run.send]);

  useLayoutEffect(() => {
    if (!composerOrigin?.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const composer = composerSlot.current?.querySelector('.home-composer');
    const motion = { duration: 420, easing: 'cubic-bezier(.2,.75,.25,1)' };
    const animations: Animation[] = [];
    if (composer) {
      const rect = composer.getBoundingClientRect();
      if (rect.width && rect.height) {
        const x = composerOrigin.x + (composerOrigin.width - rect.width) / 2 - rect.x;
        const y = composerOrigin.y + (composerOrigin.height - rect.height) / 2 - rect.y;
        animations.push(composer.animate([
          { transform: `translate(${x}px, ${y}px) scale(${composerOrigin.width / rect.width}, ${composerOrigin.height / rect.height})` },
          { transform: 'none' },
        ], motion));
      }
    }
    const message = firstMessage.current;
    if (message) {
      const rect = message.getBoundingClientRect();
      const x = composerOrigin.left - rect.left + 16;
      const y = composerOrigin.top - rect.top + 24;
      animations.push(message.animate([{ transform: `translate(${x}px, ${y}px)`, opacity: 0.35 }, { transform: 'none', opacity: 1 }], motion));
    }
    return () => animations.forEach(animation => animation.cancel());
  }, [composerOrigin]);

  function stop() {
    if (queuedTurn && initialPrompt && handled.current !== queuedTurn.id) {
      handlePrompt(queuedTurn.id);
      restoreDraft(initialPrompt);
      return;
    }
    void run.stop();
  }

  useLayoutEffect(() => {
    if (visible && (resume || creation)) heading.current?.focus({ preventScroll: true });
  }, [visible, resume, creation]);

  useSurfaceWave(workspace, 'running-conversation', runningWave);
  useCreationWave(workspace, visible && creation ? workspaceWave ?? creationOpening?.origin : undefined);

  function goHome() {
    setShowContent(false);
    setSelectedImage(undefined);
    onHome();
  }
  const lastTurn = turns.at(-1);
  const videos = new Map<string, ReviewVideo>();
  const usePreview = creation || (desktop && (creationRequested || desktopMode !== undefined || run.savedCreation));
  if (usePreview) for (const turn of turns) {
    for (const id of savedVideoIds(turn.answer)) {
      if (!videos.has(id)) videos.set(id, { id, title: `Video ${videos.size + 1}` });
    }
    for (const media of turn.media) {
      if (media.kind === 'video' && media.artifactId) {
        const id = media.artifactId;
        videos.set(id, { id, title: videos.get(id)?.title ?? `Video ${videos.size + 1}`, src: media.src });
      }
    }
  }
  const savedVideos = useCreationVideos(request, id, visible && creation && (restore || run.turns.length > 0), run.contentRevision);
  for (const saved of savedVideos.videos) {
    const live = videos.get(saved.id);
    videos.set(saved.id, { ...saved, src: saved.src ?? live?.src });
  }
  const previewedVideos = usePreview ? new Set(videos.keys()) : undefined;
  const mobileVideos = new Map(videos);
  if (mobileCreation) {
    const savedAttachments = new Set(savedVideos.videos.filter(video => video.readOnly).map(video => video.title));
    for (const turn of turns) for (const file of turn.files) {
      if (isVideo(file) && !savedAttachments.has(file.name)) mobileVideos.set(fileKey(file), { id: fileKey(file), title: file.name, file, readOnly: true });
    }
    for (const file of draftFiles) {
      if (isVideo(file)) mobileVideos.set(fileKey(file), { id: fileKey(file), title: file.name, file, readOnly: true });
    }
  }

  function stageNote(note: VideoNote) {
    const previous = videoRequest?.note;
    setVideoNotes(current => previous && current.includes(previous)
      ? current.map(item => item === previous ? note : item) : [...current, note]);
    if (previous) setVideoRequest({ id: note.artifactId });
    setViewerExpanded(false);
  }

  function closeDesktop(origin?: WaveOrigin, disableMode = false) {
    const keepConversation = turns.length > 0 || !creationRequested;
    setWorkspaceWave(undefined);
    setViewerExpanded(false);
    setSkillRequest(undefined);
    if (keepConversation) {
      setViewerHidden(true);
      if (disableMode) setDesktopMode(false);
    }
    onCloseCreation(origin, keepConversation, keepConversation ? undefined : draft);
  }

  function openDesktop(origin?: WaveOrigin, skill?: VideoSkill) {
    setDesktopMode(true);
    setViewerHidden(false);
    setWorkspaceWave(origin);
    setSkillRequest(skill ? { skill } : undefined);
  }

  function openVideo(id: string, note?: VideoNote) {
    setVideoRequest({ id, note });
    if (desktop) openDesktop();
    else setMobileView('video');
  }

  function closeMobileWorkspace(origin?: WaveOrigin) {
    setMobileView(undefined);
    onCloseCreation(origin);
  }

  async function removeSkill() {
    if (removingSkill) return;
    setRemovingSkill(true);
    try {
      const payload = await request('/api/creation/skills/' + encodeURIComponent(id), { method: 'PUT', body: { selected: '' } });
      const catalog = readCreationSkills(payload);
      setActiveSkill(catalog.skills.find(skill => skill.id === catalog.selected));
      setSkillRequest(undefined);
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Could not remove the video skill.');
    } finally {
      setRemovingSkill(false);
    }
  }

  const dockActions = {
    profile: onOpenAccount,
    tasks: onOpenTasks,
    coder: (origin?: WaveOrigin) => onOpenCoder(run.conversationId, origin),
    creation: (origin?: WaveOrigin) => {
      if (mobileCreation) closeMobileWorkspace(origin);
      else if (!desktop || coder) onOpenCreation(origin);
      else if (creation) closeDesktop(origin, true);
      else openDesktop(origin);
    },
  };

  return (
    <main ref={workspace} className="aetheria-home conversation-workspace" data-theme={theme} data-animated-icons={animatedIcons}
      aria-label={creation ? 'Creation Workspace' : 'Aetheria conversation'} data-creation={desktopViewer || undefined}
      data-creation-desktop={desktopViewer || undefined} data-creation-mobile={mobileCreation || undefined} hidden={!visible}>
      <HomeDock avatarUrl={avatarUrl} visible={visible} inactive={expanded}
        creationActive={creationMode} onOpen={(panel, origin) => dockActions[panel](origin)} />
      {desktopViewer && <div className="creation-window-controls" inert={expanded}>{windowControls}</div>}
      {mobileCreation ? <header className="conversation-topbar">
        <h1 ref={heading} tabIndex={-1}><button type="button" className="creation-mode-pill" aria-label="Close Creation Workspace" onClick={event => {
          closeMobileWorkspace(waveOrigin(event.currentTarget, event.detail ? event : undefined));
        }}><span><HomeIcon name="creation" /> Creation Workspace <HomeIcon name="close" /></span></button></h1>
      </header> : !desktopViewer && <header className="conversation-topbar">
        <h1 ref={heading} tabIndex={-1}>{run.title || resume?.title || turns[0]?.prompt || project?.project_name || (coder ? 'Coder Workspace' : 'Conversation')}</h1>
      </header>}
      <div className="conversation-body">
      {desktopViewer && <CreationPreview request={request} conversationId={id} videos={[...videos.values()]} active={visible}
        running={run.state !== 'ready'} canStage={run.state === 'ready'} onStage={stageNote} videoRequest={videoRequest}
        onSelect={id => setVideoRequest({ id })}
        desktop={{ heading, expanded, onExpand: setViewerExpanded, onClose: closeDesktop,
          onSkillChanged: setActiveSkill, skillRequest, selectedSkillId: activeSkill?.id }} />}
      <div className="conversation-scroll" ref={scroll} inert={expanded}>
        <Activity mode={visible ? 'visible' : 'hidden'}>
        <div ref={thread} className="conversation-thread" aria-label="Messages">
          {run.readStatus === 'loading' && <p role="status">Loading conversation…</p>}
          {run.readStatus === 'error' && <button type="button" onClick={run.retryRead}>Retry loading conversation</button>}
          {turns.map(turn => (
            <section className="conversation-turn" key={turn.id}>
              {(turn.prompt || turn.files.length > 0) && <div className="conversation-user-message" ref={turn.id === initialPromptId ? firstMessage : undefined}>
                {turn.prompt && <p>{turn.prompt}</p>}
                <ComposerAttachments files={turn.files} theme={theme} />
              </div>}
              <PromptActions prompt={turn.prompt} actions={replyActions} />
              <div className="conversation-response">
                <ReasoningDisclosure entries={turn.activity} theme={theme} request={request} active={visible && turn.id === activeTurnId}
                  status={turn.id !== activeTurnId ? undefined : run.state === 'stopping' ? 'Stopping response…'
                    : run.confirming ? 'Confirming delivery…' : undefined} />
                {turn.id === activeTurnId && turn.exportStage && <div className="canvas-export" role="status">
                  {turn.exportStage.label}<progress max={4} value={turn.exportStage.step} aria-label="Video export stage" />
                </div>}
                {turn.id === activeTurnId && run.truncated && <p role="status">Showing the latest part of the running response.</p>}
                {turn.answer && <MessageMarkdown text={turn.answer} complete={turn.id !== activeTurnId}
                  media={turn.media} session={{ id, request }} previewedVideos={previewedVideos} onOpenVideo={usePreview ? openVideo : undefined} />}
                {usePreview && turn.media.filter(item => item.kind === 'video' && item.artifactId
                  && !savedVideoIds(turn.answer).includes(item.artifactId)).map(item => {
                    const id = item.artifactId;
                    return id && <button key={id} type="button" className="creation-video-reference" onClick={event => {
                      event.currentTarget.focus({ preventScroll: true });
                      openVideo(id);
                    }}>
                      <HomeIcon name="play" /> Video Canvas
                    </button>;
                  })}
                {turn.media.filter(item => !usePreview || item.kind !== 'video' || !item.artifactId).map(({ title, src, kind }, index) => (
                  <div key={`${title}-${index}`}>
                    <PreviewViewer title={title} panByDefault={kind !== 'video'}>
                      {kind === 'video' ? <video className="conversation-media" src={src} controls playsInline preload="metadata" aria-label={title} />
                        : <div className="conversation-media"><OutputImage src={src} alt={title} /></div>}
                    </PreviewViewer>
                    {kind !== 'video' && <button type="button" onClick={() => setSelectedImage({ src, title })}>Open {title.toLowerCase()}</button>}
                  </div>
                ))}
                {turn.artifacts.map(file => <ArtifactCard key={file.id} file={file} request={request} theme={theme} />)}
                {turn.presentations.map(presentation => <PresentationCard key={presentation.id} presentation={presentation} request={request} />)}
                {turn.error && (
                  <TurnFailure message={turn.error} className="conversation-error">
                    {turn === lastTurn && run.state === 'ready' && run.canRetry &&
                      <button type="button" onClick={() => void run.retry().catch(error => setLocalError(String(error)))}>Retry</button>}
                  </TurnFailure>
                )}
                {turn.answer && turn.id !== run.activeTurnId && (
                  <ReplyActions turn={turn} actions={replyActions} />
                )}
              </div>
            </section>
          ))}
          {run.questions && <QuestionForm key={run.questions.requestId} value={run.questions}
            onSubmit={answers => run.questions ? run.submitAnswers(run.questions, answers) : Promise.resolve()}
            onStop={() => void run.stop()} />}
          {run.plan && <form className="conversation-panel" key={run.plan.run.id} onSubmit={event => {
            event.preventDefault();
            const body = new FormData(event.currentTarget).get('plan');
            const plan = run.plan;
            if (!plan || typeof body !== 'string' || !body.trim()) return;
            void run.send({ ...plan.run.request, plan: false, prompt: body.trim() }, { approved: plan.run })
              .catch(error => setLocalError(error instanceof Error ? error.message : 'Could not submit the plan.'));
          }}>
            <h2>Review plan</h2>
            <textarea aria-label="Edit plan" name="plan" defaultValue={run.plan.text} rows={10} required />
            <div className="conversation-actions"><button type="button" onClick={run.dismissPlan}>Cancel</button>
              <button type="submit" disabled={run.state !== 'ready'}>Submit plan</button></div>
          </form>}
        </div>
        </Activity>
      </div>
      </div>
      <footer className="conversation-composer-slot" ref={composerSlot} inert={expanded}>
        {run.connection !== 'connected' && run.readStatus === 'ready' && <p role="status">{run.connection === 'connecting' ? 'Connecting to Aetheria…' : 'Reconnecting…'}</p>}
        {(localError || run.notice) && <p className="conversation-error" role="alert">{localError || run.notice}</p>}
        {mobileCreation && <CreationWorkMenu hasVideo={mobileVideos.size > 0} onSelect={view => {
          setMobileView(view);
        }} onOpen={() => { if (savedVideos.unavailable) savedVideos.retry(); }} />}
        {visible && run.browserFrames.length > 0 && <BrowserActivity frames={run.browserFrames} />}
        <ChatComposer request={request} active={composerActive && !expanded && !showContent && !mobileViewer && !selectedImage && replyActions.sharedResponse === undefined} theme={theme} draft={draft} onDraftChange={setDraft} stage={queuedTurn ? 'running' : run.state}
          allowPlan={!creation || desktop} creationDesktop={desktopViewer}
          onFilesChange={mobileCreation ? setDraftFiles : undefined}
          hasFrameNotes={creationMode && videoNotes.length > 0}
          attachmentAddon={creationMode && (videoNotes.length > 0 || (desktop && activeSkill)) && <>
            {videoNotes.map((note, index) => <div className="canvas-chip" key={note.artifactId + ':' + index}>
              <button type="button" title={videoNoteText(note)} onClick={() => openVideo(note.artifactId, note)}>
                <HomeIcon name="film" />Video Canvas · {note.seconds.toFixed(2)}s
              </button>
              <button type="button" aria-label="Remove frame note" onClick={() => {
                setVideoNotes(current => current.filter(item => item !== note));
                if (videoRequest?.note === note) setVideoRequest({ id: note.artifactId });
              }}>
                <HomeIcon name="close" />
              </button>
            </div>)}
            {desktop && activeSkill && <div className="creation-skill-chip">
            <button type="button" onClick={() => openDesktop(undefined, activeSkill)}><HomeIcon name="book" /><span>{activeSkill.name}</span></button>
            <button type="button" disabled={removingSkill} aria-label={`Remove ${activeSkill.name}`} onClick={() => void removeSkill()}><HomeIcon name="close" /></button>
          </div>}</>}
          initialMemory={initialPrompt?.memory} initialUltra={initialPrompt?.ultra} initialPlan={initialPrompt?.plan}
          initialFiles={failedFiles ?? initialFiles}
          context={selected} onRemoveContext={id => onSelect(selected.filter(chat => chat.id !== id))}
          onSend={async input => {
            setLocalError('');
            const notes = creationMode ? videoNotes : [];
            await run.send(notes.length ? { ...input, plan: false, prompt: input.prompt || notes.map(videoNoteText).join('\n'), videoNotes: notes } : input);
            if (notes.length) {
              setVideoNotes(current => current.filter(note => !notes.includes(note)));
              if (videoRequest?.note) setVideoRequest({ id: videoRequest.id });
            }
            if (homeDraftSeed) onHomeDraftSent();
          }}
          onStop={stop} onNewChat={creation ? onNewCreation : goHome} onOpenHistory={onOpenHistory}
          onOpenContent={desktopViewer && !turns.length ? undefined : () => setShowContent(true)} />
        <ReplyActionFeedback actions={replyActions} />
      </footer>
      {mobileViewer && <MobileCreationViewer request={request} conversationId={id} view={mobileViewer} videos={[...mobileVideos.values()]}
        videoRequest={videoRequest} running={run.state !== 'ready'} onSelect={id => setVideoRequest({ id })}
        onStage={stageNote} onClose={() => setMobileView(undefined)} />}
      {showContent && <Attachments request={request} id={run.conversationId} theme={theme} onClose={() => setShowContent(false)} />}
      {selectedImage && <SecondaryDialog title={selectedImage.title} onClose={() => setSelectedImage(undefined)}>
        <PreviewViewer title={`${selectedImage.title} preview`} panByDefault>
          <OutputImage className="conversation-image-full" src={selectedImage.src} alt={selectedImage.title} />
        </PreviewViewer>
        <a href={selectedImage.src} download="generated-image">Download image</a>
      </SecondaryDialog>}
    </main>
  );
}
