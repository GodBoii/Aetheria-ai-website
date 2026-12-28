import { useCloudUpdate } from '../account/cloud-sync';
import { SessionContent } from './SessionContent';
import { ChatVideo } from '../creation/VideoEditButton';
import { TurnFailure } from '../workspace/TurnFailure';
import { memo, useContext, useEffect, useRef, useState } from 'react';
import { useThreadScroll } from '../workspace/useThreadScroll';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ApiRequest } from '../account-api';
import { HomeIcon } from '../home/HomeIcon';
import { ReasoningDisclosure } from '../workspace/ReasoningDisclosure';
import { MessageMarkdown } from '../workspace/MessageMarkdown';
import { PreviewViewer } from '../workspace/PreviewViewer';
import { OutputImage } from '../workspace/OutputPreview';
import { useConversation, type SelectedChat } from '../workspace/useConversation';
import { ToolPreferences } from '../workspace/ToolSettings';
import { ComposerAttachments } from '../workspace/ComposerAttachments';
import { TurnFiles } from '../workspace/ArtifactCard';
import { PlanReviewForm } from '../workspace/PlanReviewForm';
import { QuestionForm } from '../workspace/QuestionForm';
import { PromptActions, ReplyActions, ReplyActionFeedback, useReplyActions } from '../workspace/ReplyActions';
import { ChatActions, SentLinks } from './ChatActions';
import { OpenChat } from './chat-links';
import { HistoryReply } from './HistoryReply';
import { historyError, parseHistoryFiles, parseHistoryTranscript, type HistorySession, type HistoryTranscript } from './history-data';

type LoadState<T> = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; value: T };
const noContext: readonly SelectedChat[] = [];
const defaultTools = {};

interface HistoryReaderProps {
  onChange: () => void;
  sessionId: string;
  session?: HistorySession;
  titleOverride?: string;
  request: ApiRequest;
  theme: 'dark' | 'light';
  onBack: () => void;
  onOpenCoder?: (id: string) => void;
  onOpenCreation?: (id: string) => void;
  onRename: (sessionId: string, title: string) => void;
  onDelete: (sessionId: string, title: string) => void;
}

function HistoryContent({ sessionId, request, theme, onClose }: { sessionId: string; request: ApiRequest; theme: 'dark' | 'light'; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    close.current?.focus();
  }, []);

  return (
    <aside className="history-content-sidebar" aria-label="Conversation content" onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
      <header>
        <h3>Content</h3>
        <button ref={close} className="history-icon" type="button" aria-label="Close session content" onClick={onClose}>×</button>
      </header>
      <SessionContent key={sessionId} id={sessionId} request={request} theme={theme} />
    </aside>
  );
}

const Markdown = memo(function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml
      components={{
        a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
        img: ({ alt, src }) => <img alt={alt ?? ''} src={src} loading="lazy" referrerPolicy="no-referrer" />,
        table: ({ children }) => <div className="history-table"><table>{children}</table></div>,
      }}
    >{children}</ReactMarkdown>
  );
});

export function HistoryReader({ onChange, sessionId, session, titleOverride, request, theme, onBack, onOpenCoder, onOpenCreation, onRename, onDelete }: HistoryReaderProps) {
  const [transcript, setTranscript] = useState<LoadState<HistoryTranscript>>({ kind: 'loading' });
  const [showContent, setShowContent] = useState(false);
  const [retry, setRetry] = useState(0);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierError, setEarlierError] = useState('');
  const historyRead = useRef<AbortController>(null);
  const back = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLButtonElement>(null);
  const tools = useContext(ToolPreferences)?.values ?? defaultTools;
  const details = transcript.kind === 'ready' ? transcript.value : null;
  const title = titleOverride ?? session?.title ?? details?.title ?? 'Conversation';
  const openChat = useContext(OpenChat);
  const workspace = details?.workspace ?? session?.workspace;
  const parentId = details?.parentId;
  const localCoder = details?.localCoder || session?.localCoder;
  const project = details?.project ?? session?.project;
  const openCreation = workspace === 'creation' ? onOpenCreation : undefined;
  const resume = workspace === 'coder' ? onOpenCoder : openCreation;
  const canReply = details !== null && !details.pending && !localCoder && workspace !== 'computer' && !resume;
  const run = useConversation({
    request, conversationId: sessionId, restore: false, cyber: workspace === 'cyber', coder: workspace === 'coder', creation: workspace === 'creation',
    context: noContext, tools, visible: true, enabled: canReply, catchupActiveOnly: true,
  });
  useCloudUpdate('chats', async (index, signal) => {
    if (run.activeTurnId || loadingEarlier || !Array.isArray(index)) return;
    if (!index.some(row => row.session_id === sessionId)) {
      if (!run.turns.length) onBack();
      return;
    }
    const count = Math.min(50, Math.max(16, (details?.turns.length ?? 0) + run.turns.length));
    const value = parseHistoryTranscript(await request(
      '/api/sessions/' + encodeURIComponent(sessionId) + '/history?turn_limit=' + count, { signal }));
    if (signal.aborted || !run.acceptSavedReplies(value.turns)) return;
    const earlier = details?.turns.slice(0, Math.max(0, (value.beforeTurn ?? 0) - (details.beforeTurn ?? 0))) ?? [];
    setTranscript({ kind: 'ready', value: earlier.length
      ? { ...value, beforeTurn: details?.beforeTurn ?? null, turns: [...earlier, ...value.turns] } : value });
  });
  const latestId = run.turns.at(-1)?.id;
  const { scroll, thread, followLatest, prepareSend } = useThreadScroll(transcript.kind === 'ready', false, latestId);
  async function readEarlier(before: number) {
    const signal = historyRead.current?.signal;
    if (!signal || signal.aborted) throw new Error('This conversation has closed.');
    const path = `/api/sessions/${encodeURIComponent(sessionId)}/history?turn_limit=16&before_turn=${before}`;
    const page = parseHistoryTranscript(await request(path, { signal }));
    signal.throwIfAborted();
    if (page.beforeTurn !== null && page.beforeTurn >= before) throw new Error('Earlier messages could not be loaded.');
    return page;
  }
  async function showEarlier() {
    if (!details?.beforeTurn || loadingEarlier) return;
    setLoadingEarlier(true);
    setEarlierError('');
    try {
      const page = await readEarlier(details.beforeTurn);
      setTranscript({ kind: 'ready', value: { ...details, beforeTurn: page.beforeTurn, turns: [...page.turns, ...details.turns] } });
    } catch (error) {
      if (!historyRead.current?.signal.aborted) setEarlierError(historyError(error, 'Could not load earlier messages.'));
    } finally {
      setLoadingEarlier(false);
    }
  }
  const replyActions = useReplyActions(title, [
    ...(details?.turns.map(({ id, question, answer, error }) => ({ id, prompt: question, answer, error, files: [] })) ?? []),
    ...run.turns.filter(turn => turn.id !== run.activeTurnId),
  ], async () => {
    let before = details?.beforeTurn;
    const pages: HistoryTranscript[] = [];
    while (before) {
      const page = await readEarlier(before);
      pages.push(page);
      before = page.beforeTurn;
    }
    return pages.reverse().flatMap(page => page.turns.map(({ id, question, answer, error }) => ({ id, prompt: question, answer, error, files: [] })));
  }, async (items, conversation) => {
    const image = /^```image[ \t]*\r?\n([\w-]+)\s*```[ \t]*$/gm;
    const needsImages = items.some(item => item.answer.match(image));
    if (!conversation && !needsImages) return { turns: items, uploads: [] };
    const path = '/api/sessions/' + encodeURIComponent(sessionId) + '/content';
    const files = parseHistoryFiles(await request(needsImages ? path : path + '?metadata_only=true'));
    const byMessage = new Map(items.map(item => [item.id, item]));
    const uploads = [];
    const saved = new Map<string, { name: string; type: string }[]>();
    for (const file of files) {
      if (!file.id.startsWith('upload-') || file.generated || file.computerOutput) continue;
      const attachment = { name: file.name, type: file.mimeType ?? '' };
      const turn = file.messageId && byMessage.get(file.messageId);
      if (!turn || !file.messageId) uploads.push(attachment);
      else if (!turn.files.some(local => local.name === file.name)) {
        const list = saved.get(file.messageId) ?? [];
        list.push(attachment);
        saved.set(file.messageId, list);
      }
    }
    const turns = items.map(item => {
      const media = [...item.media ?? []];
      const answer = item.answer.replace(image, (_, id: string) => {
        if (media.some(entry => entry.artifactId === id)) return '';
        const file = files.find(entry => entry.id === 'upload-' + id);
        const src = file?.links.find(link => link.label === 'Open file' && link.href.startsWith('https://'))?.href;
        if (!src) return 'Generated image unavailable.';
        media.push({ src, title: 'Generated image', kind: 'image', artifactId: id });
        return '';
      });
      return { ...item, answer, media, savedFiles: item.id ? saved.get(item.id) : undefined };
    });
    return { turns, uploads };
  });

  useEffect(() => {
    back.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    historyRead.current = controller;
    void request(`/api/sessions/${encodeURIComponent(sessionId)}/history?turn_limit=16`, { signal })
      .then(parseHistoryTranscript)
      .then(value => { if (!signal.aborted) setTranscript({ kind: 'ready', value }); })
      .catch((error: unknown) => {
        if (!signal.aborted) setTranscript({ kind: 'error', message: historyError(error, 'Could not load this conversation.') });
      });
    return () => controller.abort();
  }, [request, retry, sessionId]);

  return (
    <>
      <header className="history-reader-header" inert={showContent}>
        <h2><button ref={back} className="history-back" onClick={onBack} aria-label={`Back to chats from ${title}`} type="button">
          <span aria-hidden="true">←</span><span>{title}</span>
        </button></h2>
        {details && (
          <div className="history-reader-actions" aria-label="Conversation actions">
            <ChatActions request={request} id={sessionId} title={title} onChange={onChange} />
            <button className="history-icon" type="button" aria-label="Rename" title="Rename" onClick={() => onRename(sessionId, title)}>
              <HomeIcon name="pencil" />
            </button>
            <button className="history-icon" type="button" aria-label="Delete" title="Delete" onClick={() => onDelete(sessionId, title)}>
              <HomeIcon name="trash" />
            </button>
            <button ref={content} className="history-icon history-content-toggle" type="button" aria-label="Content" title="Content"
              aria-expanded={showContent} onClick={() => setShowContent(true)}>
              <HomeIcon name="archive" />
            </button>
          </div>
        )}
      </header>
      <div className="history-reader-body" inert={showContent} ref={scroll}>
        {transcript.kind === 'loading' && <p className="history-state" role="status">Loading conversation…</p>}
        {transcript.kind === 'error' && (
          <div className="history-state" role="alert">
            <p>{transcript.message}</p>
            <button className="history-button" type="button" onClick={() => {
              setTranscript({ kind: 'loading' });
              setRetry(value => value + 1);
            }}>Try again</button>
          </div>
        )}
        {details && (
          <div ref={thread}>
            {details.beforeTurn !== null && <button type="button" aria-disabled={loadingEarlier} onClick={() => void showEarlier()}>
              {loadingEarlier ? 'Loading earlier messages…' : 'Load earlier messages'}
            </button>}
            {earlierError && <p className="history-error" role="alert">{earlierError}</p>}
            {workspace && <p className="history-workspace">
              {workspace[0].toUpperCase() + workspace.slice(1)} Workspace
              {project ? ` · ${project}` : ''}
            </p>}
            {(details.parentId || details.pending) && <p className="history-delegation">
              {details.pending === 'PAUSED' ? 'Waiting for your reply. ' : details.pending && 'Task in progress. '}
              {openChat && parentId && parentId !== sessionId &&
                <button type="button" onClick={() => openChat(parentId)}>Open original chat</button>}
            </p>}
            {details.turns.length === 0 && run.turns.length === 0 && <p className="history-state">This session has no conversation history.</p>}
            {details.turns.map(({ id, question, answer, activity, error, retryId, retryPlan }, index) => (
              <article className="history-turn" key={id}>
                {question && <section aria-label="Your message" className="history-user-message"><Markdown>{question}</Markdown></section>}
                <PromptActions prompt={question} actions={replyActions} />
                <section aria-label="Aetheria’s response">
                  <ReasoningDisclosure entries={activity} theme={theme} request={request} />
                  {answer && <><MessageMarkdown text={answer} session={{ id: sessionId, request }} /><ReplyActions turn={{ prompt: question, answer, error, files: [] }} actions={replyActions} /></>}
                  {error && (
                    <TurnFailure message={error} className="history-error">
                      {retryId && canReply && index === details.turns.length - 1 && !run.turns.length &&
                        <button type="button" disabled={run.connection !== 'connected' || run.state !== 'ready'}
                          onClick={() => {
                            followLatest();
                            void run.send({ prompt: question, files: [], memory: false, ultra: false, plan: Boolean(retryPlan) },
                              { retryOf: retryId }).catch(error => setEarlierError(historyError(error, 'Could not retry.')));
                          }}>Retry</button>}
                    </TurnFailure>
                  )}
                </section>
              </article>
            ))}
            {run.turns.map(turn => {
              const active = run.activeTurnId === turn.id;
              return <article className="history-turn" key={turn.id}>
                <section aria-label="Your message" className="history-user-message" data-latest-prompt={turn.id === latestId || undefined}>
                  <SentLinks links={turn.links} />
                  {turn.prompt && <Markdown>{turn.prompt}</Markdown>}
                  <ComposerAttachments files={turn.files} theme={theme} />
                </section>
                <PromptActions prompt={turn.prompt} actions={replyActions} />
                <section aria-label="Aetheria’s response">
                  <ReasoningDisclosure entries={turn.activity} theme={theme} request={request} active={active}
                    browserFrames={active ? run.browserFrames : undefined}
                    status={!active ? undefined : run.state === 'stopping' ? 'Stopping response…'
                      : run.confirming ? 'Confirming delivery…' : undefined} />
                  {run.plan?.run.id === turn.id && <PlanReviewForm key={run.plan.run.id} run={run} onError={setEarlierError} />}
                  {turn.answer && <MessageMarkdown text={turn.answer} complete={!active} media={turn.media} session={{ id: sessionId, request }} />}
                  {turn.media.map(({ src, title, kind, artifactId }) => (
                    kind === 'video' ? <ChatVideo key={src} id={artifactId} title={title} url={src} conversationId={sessionId} request={request} />
                      : <PreviewViewer key={src} title={title} panByDefault><OutputImage src={src} alt={title} /></PreviewViewer>
                  ))}
                  <TurnFiles turn={turn} request={request} theme={theme} />
                  {turn.error && (
                    <TurnFailure message={turn.error} className="history-error">
                      {turn === run.turns.at(-1) && run.state === 'ready' && run.canRetry &&
                        <button type="button" onClick={() => void run.retry().catch(error => setEarlierError(historyError(error, 'Could not retry.')))}>Retry</button>}
                    </TurnFailure>
                  )}
                  {turn.answer && !active && <ReplyActions turn={turn} actions={replyActions} />}
                </section>
              </article>;
            })}
            {run.questions && <QuestionForm key={run.questions.requestId} value={run.questions}
              onSubmit={answers => run.questions ? run.submitAnswers(run.questions, answers) : Promise.resolve()}
              onStop={() => void run.stop()} />}
          </div>
        )}
      </div>
      {details && workspace === 'computer' && <p className="history-desktop-only">Open in Computer Workspace on the Aetheria desktop app</p>}
      {details && localCoder && <p className="history-desktop-only">Continue this local project in the Aetheria desktop app.</p>}
      {details && !details.pending && !localCoder && resume && <footer className="history-reply" inert={showContent}>
        <div className="history-reply-pill workspace-resume">
          <span className="history-reply-particles" aria-hidden="true" />
          <button className="history-reply-trigger" type="button" onClick={() => resume(sessionId)}>
            Open in {workspace === 'coder' ? 'Coder' : 'Creation'} Workspace
          </button>
        </div>
      </footer>}
      {canReply && <>
        {run.notice && <p className="history-reply-status history-error" role="alert">{run.notice}</p>}
        {!run.notice && run.connection !== 'connected' && <p className="history-reply-status" role="status">
          {run.connection === 'connecting' ? 'Connecting to Aetheria…' : 'Reconnecting…'}
        </p>}
        <HistoryReply request={request} inactive={showContent} connected={run.connection === 'connected'} stage={run.state}
          onStop={() => void run.stop()} onSend={(input, bounds) => {
            prepareSend(bounds);
            return run.send(input);
          }} />
      </>}
      {showContent && <HistoryContent sessionId={sessionId} request={request} theme={theme} onClose={() => {
        setShowContent(false);
        requestAnimationFrame(() => content.current?.focus());
      }} />}
      <ReplyActionFeedback actions={replyActions} />
    </>
  );
}
