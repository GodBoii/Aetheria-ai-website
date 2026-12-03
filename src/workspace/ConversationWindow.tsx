import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { ApiRequest } from '../account-api';
import { parseHistoryFiles, type HistoryFile } from '../history/history-data';
import { HomeIcon } from '../home/HomeIcon';
import { HomeDock } from '../home/HomeDock';
import { ChatComposer } from './ChatComposer';
import { ComposerAttachments } from './ComposerAttachments';
import { useConversation, type Turn, type AgentQuestions, type SelectedChat, type TurnRequest } from './useConversation';
import { MessageMarkdown } from './MessageMarkdown';
import { PresentationCard } from './PresentationCard';
import type { ToolSettings } from './tool-config';
import type { DeploymentProject } from '../account/services/AccountServices';
import { ThinkingOrb } from 'thinking-orbs';
import { ArtifactCard } from './ArtifactCard';
import './conversation.css';

interface Props {
  request: ApiRequest;
  theme: 'dark' | 'light';
  animatedIcons: boolean;
  avatarUrl: string | null;
  visible: boolean;
  composerActive: boolean;
  id: string;
  restore?: boolean;
  coder?: boolean;
  project?: DeploymentProject;
  initialPrompt?: TurnRequest;
  initialFiles?: File[];
  tools: ToolSettings;
  selected: readonly SelectedChat[];
  onSelect: (selection: readonly SelectedChat[]) => void;
  onOpenAccount: () => void;
  onOpenHistory: () => void;
  onOpenTasks: () => void;
  onOpenCoder: (conversationId: string) => void;
  onHome: () => void;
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

function Attachments({ request, id, onClose }: { request: ApiRequest; id: string; onClose: () => void }) {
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
          <strong>{file.name}</strong>
          {file.links.map(link => <a key={link.href} href={link.href} target="_blank" rel="noreferrer">{link.label}</a>)}
        </li>)}</ul>
      ) : <p>No files in this conversation.</p>)}
    </SecondaryDialog>
  );
}

function QuestionForm({ value, onSubmit, onStop }: {
  value: AgentQuestions;
  onSubmit: (value: Record<string, { selected?: string[]; text?: string }>) => Promise<void>;
  onStop: () => void;
}) {
  const [state, setState] = useState<'idle' | 'sending'>('idle');
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === 'sending') return;
    const data = new FormData(event.currentTarget);
    const answers: Record<string, { selected?: string[]; text?: string }> = Object.fromEntries(value.questions.map(question => {
      const values = data.getAll(question.id).filter((item): item is string => typeof item === 'string' && Boolean(item.trim()));
      return [question.id, question.choices.length ? { selected: values } : { text: values[0]?.trim() }];
    }));
    if (Object.values(answers).some(answer => !answer.text && !answer.selected?.length)) {
      setError('Answer each question before continuing.');
      return;
    }
    setState('sending');
    setError('');
    try { await onSubmit(answers); }
    catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not submit your answers.');
      setState('idle');
    }
  }
  return (
    <form className="conversation-panel" onSubmit={event => void submit(event)}>
      <h2>Aetheria has a question</h2>
      {value.questions.map(question => (
        <fieldset key={question.id} disabled={state === 'sending'}>
          <legend>{question.title}</legend>
          {question.choices.length ? question.choices.map(choice => (
            <label key={choice}><input type={question.multi ? 'checkbox' : 'radio'} name={question.id} value={choice} /> {choice}</label>
          )) : <input name={question.id} aria-label={question.title} maxLength={4000} required />}
        </fieldset>
      ))}
      {error && <p className="conversation-error" role="alert">{error}</p>}
      <div className="conversation-actions">
        <button type="button" onClick={onStop}>Stop</button>
        <button type="submit" disabled={state === 'sending'}>Submit answers</button>
      </div>
    </form>
  );
}

export function ConversationWindow({
  request, theme, animatedIcons, avatarUrl, visible, composerActive, id, restore = false, coder = false, project, initialPrompt, initialFiles,
  tools, selected, onSelect, onOpenAccount, onOpenHistory, onOpenTasks, onOpenCoder, onHome,
}: Props) {
  const [draft, setDraft] = useState('');
  const [failedFiles, setFailedFiles] = useState<File[]>();
  const [localError, setLocalError] = useState('');
  const [showContent, setShowContent] = useState(false);
  const [selectedImage, setSelectedImage] = useState<{ src: string; title: string }>();
  const [sharedTurn, setSharedTurn] = useState<Turn>();
  const [clipboardStatus, setClipboardStatus] = useState('');
  const [exporting, setExporting] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const sent = useRef<TurnRequest>(null);
  const run = useConversation({ request, conversationId: id, restore, coder, project, context: selected, tools, visible });

  useEffect(() => {
    if (!visible || run.connection !== 'connected' || run.state !== 'ready' || !initialPrompt || sent.current === initialPrompt) return;
    sent.current = initialPrompt;
    void run.send(initialPrompt).catch(error => {
      setDraft(current => current || initialPrompt.prompt);
      if (initialPrompt.files.length) setFailedFiles(initialPrompt.files);
      setLocalError(error instanceof Error ? error.message : 'Could not send your message.');
    });
  }, [initialPrompt, run.connection, run.state, visible]);

  useLayoutEffect(() => {
    if (follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [run.turns, run.plan, run.questions, visible]);

  function goHome() {
    setShowContent(false);
    setSelectedImage(undefined);
    onHome();
  }
  const lastTurn = run.turns.at(-1);

  async function exportPdf() {
    setExporting(true);
    try {
      const { exportConversation } = await import('./export-conversation');
      await exportConversation(run.title, run.turns);
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Could not export this conversation.');
    } finally {
      setExporting(false);
    }
  }

  const dockActions = {
    profile: onOpenAccount,
    tasks: onOpenTasks,
    coder: () => onOpenCoder(run.conversationId),
  };

  return (
    <main className="aetheria-home conversation-workspace" data-theme={theme} data-animated-icons={animatedIcons} aria-label="Aetheria conversation" hidden={!visible}>
      <HomeDock avatarUrl={avatarUrl} onOpen={panel => dockActions[panel]()} />
      <header className="conversation-topbar">
        <button type="button" onClick={goHome}><HomeIcon name="left" /> Home</button>
        <h1>{run.title || run.turns[0]?.prompt || project?.project_name || (coder ? 'Coder Workspace' : 'Conversation')}</h1>
        <div><button type="button" aria-label="Conversation content" title="Conversation content" onClick={() => setShowContent(true)}><HomeIcon name="archive" /></button>
          <button type="button" aria-label="Export conversation PDF" title="Export conversation as PDF" disabled={!run.turns.length || exporting}
            onClick={() => void exportPdf()}><HomeIcon name="presentation" /></button>
        </div>
      </header>
      <div className="conversation-scroll" ref={scroll} onScroll={event => {
        const area = event.currentTarget;
        follow.current = area.scrollHeight - area.offsetHeight - area.scrollTop < 95;
      }}>
        <div className="conversation-thread" aria-label="Messages">
          {run.readStatus === 'loading' && <p role="status">Loading conversation…</p>}
          {run.readStatus === 'error' && <button type="button" onClick={run.retryRead}>Retry loading conversation</button>}
          {run.turns.map(turn => (
            <section className="conversation-turn" key={turn.id}>
              {(turn.prompt || turn.files.length > 0) && <div className="conversation-user-message">
                {turn.prompt && <p>{turn.prompt}</p>}
                <ComposerAttachments files={turn.files} theme={theme} />
              </div>}
              <div className="conversation-response">
                {turn.reasoning && <details className="conversation-reasoning"><summary><ThinkingOrb state="solving" size={64} theme={theme} paused={turn !== lastTurn || run.state === 'ready'} />Reasoning</summary><pre>{turn.reasoning}</pre></details>}
                {turn.activity && <details className="conversation-activity"><summary>Agent activity</summary><pre>{turn.activity}</pre></details>}
                {turn.answer && <div className="conversation-markdown"><MessageMarkdown text={turn.answer} complete={turn !== lastTurn || run.state === 'ready'} /></div>}
                {turn.media.map(({ title, src }, index) => (
                  <button className="conversation-media" key={`${title}-${index}`} type="button" onClick={() => setSelectedImage({ src, title })}>
                    <img src={src} alt={title} loading="lazy" />
                    <span>Open {title.toLowerCase()}</span>
                  </button>
                ))}
                {turn.artifacts.map(file => <ArtifactCard key={file.id} file={file} request={request} theme={theme} />)}
                {turn.presentations.map(presentation => <PresentationCard key={presentation.id} presentation={presentation} request={request} />)}
                {turn.error && <p className="conversation-error" role="alert">{turn.error}</p>}
                {turn.answer && (turn !== lastTurn || run.state === 'ready') && (
                  <details className="response-actions"><summary aria-label="Response actions">•••</summary><div><button type="button" aria-label="Copy response" className="conversation-copy" onClick={() => {
                    void navigator.clipboard.writeText(turn.answer).then(() => setClipboardStatus('Response copied.'),
                      () => setClipboardStatus('Could not copy the response.'));
                  }}><HomeIcon name="archive" /> Copy</button>
                    <button type="button" onClick={() => setSharedTurn(turn)}>Share response</button></div></details>
                )}
              </div>
            </section>
          ))}
          {run.state !== 'ready' && !run.questions && !run.plan && (
            <p role="status" className="conversation-thinking"><ThinkingOrb state="working" size={20} theme={theme} />{run.state === 'stopping' ? 'Stopping response…' : 'Aetheria is working…'}</p>
          )}
          {run.questions && <QuestionForm key={run.questions.requestId} value={run.questions}
            onSubmit={answers => run.questions ? run.submitAnswers(run.questions, answers) : Promise.resolve()}
            onStop={() => void run.stop()} />}
          {run.plan && <form className="conversation-panel" key={run.plan.run.id} onSubmit={event => {
            event.preventDefault();
            const body = new FormData(event.currentTarget).get('plan');
            const plan = run.plan;
            if (!plan || typeof body !== 'string' || !body.trim()) return;
            void run.send({ ...plan.run.request, plan: false, prompt: body.trim() }, plan.run)
              .catch(error => setLocalError(error instanceof Error ? error.message : 'Could not submit the plan.'));
          }}>
            <h2>Review plan</h2>
            <textarea aria-label="Edit plan" name="plan" defaultValue={run.plan.text} rows={10} required />
            <div className="conversation-actions"><button type="button" onClick={run.dismissPlan}>Cancel</button>
              <button type="submit" disabled={run.state !== 'ready'}>Submit plan</button></div>
          </form>}
          {lastTurn?.error && run.state === 'ready' && <button type="button" onClick={() => void run.retry().catch(error => setLocalError(String(error)))}>Retry message</button>}
          <p className="app-sr-only" role="status">{clipboardStatus}</p>
        </div>
      </div>
      <footer className="conversation-composer-slot">
        {run.connection !== 'connected' && run.readStatus === 'ready' && <p role="status">{run.connection === 'connecting' ? 'Connecting to Aetheria…' : 'Chat disconnected. Reconnecting…'}</p>}
        {(localError || run.notice) && <p className="conversation-error" role="alert">{localError || run.notice}</p>}
        <ChatComposer request={request} active={composerActive && !showContent && !selectedImage && !sharedTurn} theme={theme} draft={draft} onDraftChange={setDraft} stage={run.state}
          initialMemory={initialPrompt?.memory} initialUltra={initialPrompt?.ultra} initialPlan={initialPrompt?.plan}
          initialFiles={failedFiles ?? initialFiles}
          context={selected} onRemoveContext={id => onSelect(selected.filter(chat => chat.id !== id))}
          onSend={async input => { setLocalError(''); await run.send(input); }}
          onStop={() => void run.stop()} onNewChat={goHome} onOpenHistory={onOpenHistory}
          onOpenContent={() => setShowContent(true)} />
      </footer>
      {sharedTurn && <SecondaryDialog title="Share response" onClose={() => setSharedTurn(undefined)}>
        <div className="share-response-options">
          <button type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(sharedTurn.answer); setClipboardStatus('Response copied.'); setSharedTurn(undefined); }
            catch { setClipboardStatus('Could not copy the response.'); }
          }}>Copy to clipboard</button>
          {(['txt', 'md'] as const).map(ext => <button key={ext} type="button" onClick={() => {
            const link = document.createElement('a');
            const url = URL.createObjectURL(new Blob([sharedTurn.answer], { type: ext === 'md' ? 'text/markdown' : 'text/plain' }));
            link.href = url;
            link.download = 'Aetheria-response.' + ext;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}>{ext === 'md' ? 'Save as Markdown' : 'Save as text file'}</button>)}
          <button type="button" onClick={async () => {
            try { const { exportConversation } = await import('./export-conversation'); await exportConversation(run.title, [{ ...sharedTurn, prompt: '', files: [] }]); }
            catch { setClipboardStatus('Could not export this response.'); }
          }}>Export as PDF</button>
          <p role="status">{clipboardStatus}</p>
        </div>
      </SecondaryDialog>}
      {showContent && <Attachments request={request} id={run.conversationId} onClose={() => setShowContent(false)} />}
      {selectedImage && <SecondaryDialog title={selectedImage.title} onClose={() => setSelectedImage(undefined)}>
        <img className="conversation-image-full" src={selectedImage.src} alt={selectedImage.title} />
        <a href={selectedImage.src} download={selectedImage.title === 'Browser preview' ? 'browser-preview' : 'generated-image'}>Download image</a>
      </SecondaryDialog>}
    </main>
  );
}
