import { ChatActions, SentLinks } from '../history/ChatActions';
import { ChatVideo, VideoEditingContext } from '../creation/VideoEditButton';
import { TurnFailure } from './TurnFailure';
import { useThreadScroll } from './useThreadScroll';
import { Activity, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from '../account-api';
import { SessionContent } from '../history/SessionContent';
import { presentationTemplates } from '../home/homeData';
import { HomeIcon } from '../home/HomeIcon';
import { HomeDock } from '../home/HomeDock';
import { ChatComposer } from './ChatComposer';
import { ComposerAttachments } from './ComposerAttachments';
import { blankTurn, useConversation, type SelectedChat, type TurnRequest } from './useConversation';
import { MessageMarkdown } from './MessageMarkdown';
import { PreviewViewer } from './PreviewViewer';
import { OutputImage } from './OutputPreview';
import type { ToolSettings } from './tool-config';
import type { DeploymentProject } from '../account/services/AccountServices';
import { TurnFiles } from './ArtifactCard';
import { ReasoningDisclosure } from './ReasoningDisclosure';
import { PlanReviewForm } from './PlanReviewForm';
import { QuestionForm } from './QuestionForm';
import { PromptActions, ReplyActions, ReplyActionFeedback, useReplyActions } from './ReplyActions';
import type { RunningChat } from './running-chat-data';
import { useSurfaceWave, waveOrigin, type WaveOrigin } from './useSurfaceWave';
import { flushSync } from 'react-dom';
import { CreationStart } from '../creation/CreationStart';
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
import '../creation/creation-canvas.css';
import '../creation/mobile-canvas.css';
import { CreationCloud } from '../creation/CreationCloud';
import { useCanvasNotes } from '../creation/CanvasNotes';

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
  onOpenHistory: (workspace?: 'creation' | 'coder' | 'computer') => void;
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
  return <SecondaryDialog title="Conversation content" onClose={onClose}>
    <SessionContent key={id} id={id} request={request} theme={theme} />
  </SecondaryDialog>;

}

export function ConversationWindow({
  request, theme, animatedIcons, avatarUrl, visible, composerActive, id, restore = false, resume, coder = false, creation: creationRequested = false,
  creationOpening, project, initialPrompt, initialFiles, initialPromptId, composerOrigin, runningWave, tools, selected, onSelect, onOpenAccount,
  onOpenHistory, onOpenTasks, onOpenCoder, onOpenCreation, onCloseCreation, onNewCreation, onHome, homeDraftSeed, onHomeDraftSent, windowControls,
}: Props) {
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState('');
  const [retryTemplateId, setRetryTemplateId] = useState<string>();
  const retryTemplate = presentationTemplates.find(item => item.id === retryTemplateId);
  const [failedLinks, setFailedLinks] = useState<TurnRequest["links"]>();
  const [failedFiles, setFailedFiles] = useState<File[]>();
  const [localError, setLocalError] = useState('');
  const [showContent, setShowContent] = useState(false);
  const [mobileView, setMobileView] = useState<CreationWorkView>();
  const [draftFiles, setDraftFiles] = useState<readonly File[]>([]);
  const responsiveDesktop = useCreationDesktop();
  const [editingLayout, setEditingLayout] = useState<boolean>();
  const desktop = editingLayout ?? responsiveDesktop;
  const holdLayout = useCallback((editing: boolean) => setEditingLayout(editing ? desktop : undefined), [desktop]);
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
  const heading = useRef<HTMLHeadingElement>(null);
  const composerSlot = useRef<HTMLElement>(null);
  const handled = useRef<string>(undefined);
  const [handledPromptId, setHandledPromptId] = useState<string>();
  const mode = desktop ? desktopMode ?? (creationRequested || undefined) : creationRequested || undefined;
  const run = useConversation({ request, conversationId: id, restore, resume, coder, creation: mode,
    project, context: selected, tools, visible, inlineCompletion: !desktop && Boolean(mode) });
  const creationMode = videoNotes.length > 0 || (mode ?? run.savedCreation);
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
  const latestId = turns.at(-1)?.id;
  const { scroll, thread, prepareSend, followLatest } = useThreadScroll(visible && !mobileCreation, true, latestId, composerOrigin);

  function handlePrompt(promptId: string) {
    handled.current = promptId;
    setHandledPromptId(promptId);
  }

  function restoreDraft(input: TurnRequest) {
    setDraft(current => current && current !== input.prompt
      ? [current, input.prompt].filter(Boolean).join('\n\n')
      : input.prompt);
    setRetryTemplateId(input.templateId);
    if (input.links?.length) setFailedLinks(input.links);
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
  const notes = useCanvasNotes();
  const [sheet, setSheet] = useState<'ideas' | 'notes' | 'prompt'>();
  const [previousTurns, setPreviousTurns] = useState(false);
  const mobileStart = mobileCreation && !lastTurn && run.readStatus === 'ready';
  useEffect(() => {
    if (!mobileCreation || !visible) setSheet(undefined);
  }, [mobileCreation, visible]);
  useLayoutEffect(() => {
    if (!mobileCreation || !visible) return;
    // A new card starts at its heading. Let the reader control scrolling as it grows.
    if (run.questions || run.plan || lastTurn?.error) followLatest();
    else scroll.current?.scrollTo(0, 0);
  }, [latestId, mobileCreation, visible, run.questions, run.plan, lastTurn?.error]);
  const [toolsHost, setToolsHost] = useState<HTMLDivElement | null>(null);
  const [drawer, setDrawer] = useState<'activity' | 'preview'>();
  const [cloudOrigin, setCloudOrigin] = useState<DOMRect>();
  const [followUp, setFollowUp] = useState(false);
  const busy = Boolean(queuedTurn) || run.state !== 'ready';
  const composing = !lastTurn || followUp || Boolean((!busy && videoNotes.length) || lastTurn.error || localError);
  const thought = !composing && lastTurn
    ? lastTurn.prompt || (mobileCreation && !lastTurn.files.length && !lastTurn.links?.length ? 'Saved creation' : 'Attached context')
    : '';
  const activity = desktopViewer && drawer === 'activity';
  const previewOpen = desktopViewer && drawer === 'preview';
  const openHistory = () => onOpenHistory(creation ? 'creation' : coder ? 'coder' : undefined);

  useEffect(() => {
    if (desktopViewer && (run.questions || run.plan || run.notice || lastTurn?.error || run.readStatus === 'error')) {
      setViewerExpanded(false);
      setDrawer('activity');
    }
  }, [desktopViewer, run.questions, run.plan, run.notice, lastTurn?.error, run.readStatus]);

  useEffect(() => {
    if (!creation || !visible) setCloudOrigin(undefined);
  }, [creation, visible]);

  function compose() {
    flushSync(() => {
      setDrawer(undefined);
      setFollowUp(true);
    });
    composerInput.current?.focus();
  }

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
  const latestVideo = [...videos.keys()].at(-1);
  useEffect(() => {
    if (desktopViewer && latestVideo && restore && !cloudOrigin) {
      setDrawer(current => current ?? 'preview');
    }
  }, [desktopViewer, latestVideo, restore, cloudOrigin]);
  const previewedVideos = usePreview ? new Set(videos.keys()) : undefined;
  const mobileVideos = new Map(videos);
  if (mobileCreation) {
    const savedUploads = savedVideos.videos.filter(video => video.readOnly && video.messageId);
    for (const turn of turns) for (const file of turn.files) {
      const match = savedUploads.findIndex(video => video.messageId === turn.id && video.title === file.name);
      if (match >= 0) { savedUploads.splice(match, 1); continue; }
      if (isVideo(file)) mobileVideos.set(fileKey(file), { id: fileKey(file), title: file.name, file, readOnly: true });
    }
    for (const file of draftFiles) {
      if (isVideo(file)) mobileVideos.set(fileKey(file), { id: fileKey(file), title: file.name, file, readOnly: true });
    }
  }

  function insertVideoPrompt(prompt: string) {
    const input = composerInput.current;
    if (!input || input.readOnly || input.disabled) return;
    flushSync(() => {
      setViewerExpanded(false);
      setDrawer(undefined);
      setFollowUp(true);
      setSheet(undefined);
      setDraft(current => current ? current + '\n' + prompt : prompt);
    });
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  const start = <CreationStart onPrompt={insertVideoPrompt} onNewChat={onNewCreation}
    state={queuedTurn || run.state !== 'ready' ? 'running'
      : run.readStatus === 'loading' || savedVideos.loading ? 'loading' : 'ready'} />;

  function stageNote(note: VideoNote) {
    setDrawer(undefined);
    setFollowUp(true);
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
    if (desktop) {
      setDrawer('preview');
      openDesktop();
    } else setMobileView('video');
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

  const actions = turns.length > 0 && <ChatActions request={request} id={id} title={run.title || resume?.title || 'current chat'} />;
  return (
    <VideoEditingContext.Provider value={holdLayout}>
    <main ref={workspace} className="aetheria-home conversation-workspace" data-theme={theme} data-animated-icons={animatedIcons}
      aria-label={creation ? 'Creation Workspace' : 'Aetheria conversation'} data-creation={desktopViewer || undefined}
      onKeyDown={event => {
        if (activity && event.key === 'Escape' && !event.defaultPrevented) {
          setDrawer(undefined);
          workspace.current?.querySelector<HTMLButtonElement>('.creation-activity')?.focus();
        }
      }}
      data-mobile-start={mobileStart || undefined} data-composing={creation && composing || undefined} data-activity={activity || undefined}
      data-creation-desktop={desktopViewer || undefined} data-creation-mobile={mobileCreation || undefined} hidden={!visible}>
      <HomeDock avatarUrl={avatarUrl} visible={visible} inactive={expanded}
        creationActive={creationMode} onOpen={(panel, origin) => dockActions[panel](origin)} />
      {desktopViewer && <div className="creation-window-controls" inert={expanded}>{windowControls}</div>}
      {mobileCreation ? <header className="conversation-topbar">
        <h1 ref={heading} tabIndex={-1}><button type="button" className="creation-mode-pill" aria-label="Close Creation Workspace" onClick={event => {
          closeMobileWorkspace(waveOrigin(event.currentTarget, event.detail ? event : undefined));
        }}><span><HomeIcon name="creation" /> Creation Workspace <HomeIcon name="close" /></span></button></h1>
        <CreationWorkMenu hasVideo={mobileVideos.size > 0} onSelect={setMobileView}
          onNotes={() => setSheet('notes')} onHistory={openHistory} onNew={onNewCreation}
          onOpen={() => { if (savedVideos.unavailable) savedVideos.retry(); }} />
      </header> : !desktopViewer && <header className="conversation-topbar">
        <div className="chat-heading">
          <h1 ref={heading} tabIndex={-1}>{run.title || resume?.title || turns[0]?.prompt || project?.project_name || (coder ? 'Coder Workspace' : 'Conversation')}</h1>
          {actions}
        </div>
      </header>}
      {creation && !expanded && <>
        {desktopViewer && notes.board}
        {visible && <CreationCloud origin={cloudOrigin} running={busy}
          prompt={thought}
          onPrompt={mobileCreation ? () => setSheet('prompt') : undefined}
          attachment={lastTurn?.files.map(file => file.name).join(', ') ?? ''}
          onActivate={busy ? mobileCreation ? followLatest : () => setDrawer('activity') : compose} />}
      </>}
      <div className="conversation-body">
      {desktopViewer && <CreationPreview request={request} conversationId={id} videos={restore && savedVideos.loading ? [] : [...videos.values()]} active={visible}
        running={run.state !== 'ready'} canStage={run.state === 'ready'} onStage={stageNote} videoRequest={videoRequest}
        onSelect={id => setVideoRequest({ id })}
        desktop={{ start, heading, expanded, activity, previewOpen, onHidePreview: () => setDrawer(undefined),
          toolbar: <>
            <button type="button" onClick={() => setShowContent(true)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18"/></svg>
              Content
            </button>
            <div className="creation-tools" ref={setToolsHost} />
            {notes.button}
            <button type="button" aria-expanded={previewOpen} onClick={() => setDrawer(previewOpen ? undefined : 'preview')}>
              {videos.size ? 'Video Canvas' : 'Ideas'}
            </button>
            <button type="button" aria-label="View chat history" title="Chats" onClick={openHistory}><HomeIcon name="chats" /></button>
            <button className="creation-activity" type="button" aria-expanded={activity}
              onClick={() => setDrawer(activity ? undefined : 'activity')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M4 6q0-2 2-2h12q2 0 2 2v10q0 2-2 2H9l-5 3ZM8 9h8M8 13h5"/></svg>Activity</button>
            {busy && <button type="button" onClick={stop} disabled={run.state === 'stopping'}>Stop</button>}
          </>, onExpand: setViewerExpanded, onClose: closeDesktop,
          onSkillChanged: setActiveSkill, skillRequest, selectedSkillId: activeSkill?.id }} />}
      <div className="conversation-scroll" ref={scroll} hidden={mobileStart || (desktopViewer && !activity)}
        inert={expanded}>
        <Activity mode={visible ? 'visible' : 'hidden'}>
        <div ref={thread} className="conversation-thread" aria-label="Messages">
          {activity && !turns.length && run.readStatus === 'ready' && <p>Sent prompts and replies will appear here.</p>}
          {activity && (localError || run.notice) && <p role="alert">{localError || run.notice}</p>}
          {creation && actions && <div className="chat-heading">{actions}</div>}
          {mobileCreation && turns.length > 1 && <button type="button" className="creation-earlier"
            aria-expanded={previousTurns} onClick={() => {
              setPreviousTurns(!previousTurns);
              if (!previousTurns) requestAnimationFrame(() => scroll.current?.scrollTo(0, 0));
            }}>{previousTurns ? 'Hide earlier turns' : 'Earlier turns'}</button>}
          {run.readStatus === 'loading' && <p role="status">Loading conversation…</p>}
          {run.readStatus === 'error' && <button type="button" onClick={run.retryRead}>Retry loading conversation</button>}
          {turns.map(turn => (
            <section className="conversation-turn" key={turn.id} hidden={mobileCreation && !previousTurns && turn !== lastTurn}>
              {(!mobileCreation || turn !== lastTurn || composing) && (turn.prompt || turn.links?.length || turn.files.length > 0) && <div className="conversation-user-message" data-latest-prompt={turn.id === latestId || undefined}>
                <SentLinks links={turn.links} />
                {turn.prompt && <p>{turn.prompt}</p>}
                <ComposerAttachments files={turn.files} theme={theme} />
              </div>}
              {(!mobileCreation || turn !== lastTurn || composing) && <PromptActions prompt={turn.prompt} actions={replyActions} />}
              <div className="conversation-response">
                <ReasoningDisclosure entries={turn.activity} theme={theme} request={request} active={visible && turn.id === activeTurnId}
                  browserFrames={visible && turn.id === run.activeTurnId ? run.browserFrames : undefined}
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
                {turn.media.filter(item => !usePreview || item.kind !== 'video' || !item.artifactId).map(({ title, src, kind, artifactId }, index) => (
                  <div key={`${title}-${index}`}>
                    <PreviewViewer title={title} panByDefault={kind !== 'video'}>
                      {kind === 'video' ? <ChatVideo className="conversation-media" id={artifactId} title={title} url={src} conversationId={id} request={request} />
                        : <div className="conversation-media"><OutputImage src={src} alt={title} /></div>}
                    </PreviewViewer>
                    {kind !== 'video' && <button type="button" onClick={() => setSelectedImage({ src, title })}>Open {title.toLowerCase()}</button>}
                  </div>
                ))}
                <TurnFiles turn={turn} request={request} theme={theme} />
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
          {run.plan && <PlanReviewForm key={run.plan.run.id} run={run} onError={setLocalError} />}
        </div>
        </Activity>
      </div>
      </div>
      <footer className="conversation-composer-slot" ref={composerSlot} inert={expanded}>
        {(desktopViewer || mobileStart) && <div className="creation-invite">What shall we <em>create?</em></div>}
        {run.connection !== 'connected' && run.readStatus === 'ready' && <p role="status">{run.connection === 'connecting' ? 'Connecting to Aetheria…' : 'Reconnecting…'}</p>}
        {!activity && (localError || run.notice) && <p className="conversation-error" role="alert">{localError || run.notice}</p>}
        {mobileCreation && <span className="app-sr-only" role="status">
          {busy ? 'Aetheria is working' : lastTurn?.answer && !lastTurn.error ? 'Response ready' : ''}
        </span>}
        {mobileCreation && !composing && <div className="mobile-creation-actions">
          <button type="button" onClick={() => setShowContent(true)}><HomeIcon name="archive" />Content</button>
          {busy ? <button type="button" onClick={stop} disabled={run.state === 'stopping'}>
            <span className="stop-mark" />{run.state === 'stopping' ? 'Stopping…' : 'Stop'}
          </button> : <button type="button" onClick={compose}><HomeIcon name="edit" />Follow up</button>}
        </div>}
        <ChatComposer request={request} toolsHost={toolsHost} active={composerActive && (!creation || (composing && !activity)) && !sheet && !expanded && !showContent && !mobileViewer && !selectedImage && replyActions.sharedResponse === undefined} theme={theme} draft={draft} onDraftChange={setDraft} stage={queuedTurn ? 'running' : run.state}
          inputRef={composerInput} placeholder={mobileCreation ? 'Describe a video…' : desktopViewer ? 'Describe a video or edit…' : undefined}
          allowPlan={!creation || desktop} creationDesktop={desktopViewer}
          onFilesChange={creation ? setDraftFiles : undefined}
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
          template={retryTemplate && { name: retryTemplate.name, remove: () => setRetryTemplateId(undefined) }}
          failedLinks={failedLinks} initialFiles={failedFiles ?? initialFiles}
          context={selected} onRemoveContext={id => onSelect(selected.filter(chat => chat.id !== id))}
          onSend={async (input, bounds) => {
            if (creation) {
              setPreviousTurns(false);
              setCloudOrigin(bounds);
              setDrawer(undefined);
              setFollowUp(false);
            } else prepareSend(bounds);
            setLocalError('');
            const notes = creationMode ? videoNotes : [];
            const submission = { ...input, templateId: retryTemplate?.id };
            try {
              await run.send(notes.length ? { ...submission, plan: false, prompt: input.prompt || notes.map(videoNoteText).join('\n'), videoNotes: notes } : submission);
            } catch (error) {
              if (creation) setFollowUp(true);
              throw error;
            }
            setRetryTemplateId(undefined);
            if (notes.length) {
              setVideoNotes(current => current.filter(note => !notes.includes(note)));
              if (videoRequest?.note) setVideoRequest({ id: videoRequest.id });
            }
            if (homeDraftSeed) onHomeDraftSent();
          }}
          onStop={stop} onNewChat={creation ? onNewCreation : goHome} onOpenHistory={openHistory}
          onOpenContent={desktopViewer ? undefined : () => setShowContent(true)} />
        {mobileStart && <div className="mobile-creation-shortcuts">
          <button type="button" onClick={() => setSheet('ideas')}><HomeIcon name="creation" />Ideas</button>
          <button type="button" onClick={() => setShowContent(true)}><HomeIcon name="archive" />Content</button>
          <button type="button" onClick={() => setSheet('notes')}><HomeIcon name="edit" />Notes</button>
        </div>}
        <ReplyActionFeedback actions={replyActions} />
      </footer>
      {mobileViewer && <MobileCreationViewer request={request} conversationId={id} view={mobileViewer} videos={[...mobileVideos.values()]}
        videoRequest={videoRequest} running={run.state !== 'ready'} onSelect={id => setVideoRequest({ id })}
        onStage={stageNote} onClose={() => setMobileView(undefined)} />}
      {mobileCreation && sheet && <SecondaryDialog title={sheet === 'ideas' ? 'Ideas' : sheet === 'notes' ? 'Notes' : 'Your prompt'}
        onClose={() => setSheet(undefined)}>
        {sheet === 'ideas' ? start : sheet === 'notes' ? <>
          {notes.button}{notes.board}
        </> : lastTurn && <>
          <p className="mobile-full-prompt">{lastTurn.prompt}</p>
          <SentLinks links={lastTurn.links} />
          <ComposerAttachments files={lastTurn.files} theme={theme} />
          <PromptActions prompt={lastTurn.prompt} actions={replyActions} />
        </>}
      </SecondaryDialog>}
      {showContent && creation && <SecondaryDialog title="Content" onClose={() => setShowContent(false)}>
        {turns.length || restore ? <SessionContent id={run.conversationId} request={request} theme={theme}
          draftFiles={draftFiles} liveTurns={turns} /> : draftFiles.length
          ? <ComposerAttachments files={draftFiles} theme={theme} />
          : <p>No files attached yet.</p>}
      </SecondaryDialog>}
      {showContent && !creation && <Attachments request={request} id={run.conversationId} theme={theme} onClose={() => setShowContent(false)} />}
      {selectedImage && <SecondaryDialog title={selectedImage.title} onClose={() => setSelectedImage(undefined)}>
        <PreviewViewer title={`${selectedImage.title} preview`} panByDefault>
          <OutputImage className="conversation-image-full" src={selectedImage.src} alt={selectedImage.title} />
        </PreviewViewer>
        <a href={selectedImage.src} download="generated-image">Download image</a>
      </SecondaryDialog>}
    </main>
    </VideoEditingContext.Provider>
  );
}
