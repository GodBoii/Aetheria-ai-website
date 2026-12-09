import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { parseHistoryTranscript } from '../history/history-data';
import { isRecord } from '../onboarding/model';
import { presentationTemplates } from '../home/homeData';
import { createChatConnection, prepareMessageFiles, type ChatFile } from './transport';
import { workspaceTools, type ToolSettings } from './tool-config';
import type { DeploymentProject } from '../account/services/AccountServices';
import { parsePresentation, type Presentation } from './PresentationCard';
import { readBrowserDevicePreferences } from '../browser-device-preferences';
import { createActivityStream, readActivity, type ActivityEntry } from './conversation-activity';
import { readRunningChatView, type RunningChat } from './running-chat-data';
import type { VideoNote } from '../creation/creation-data';

export interface SelectedChat { id: string; title: string }
export interface TurnRequest {
  prompt: string;
  files: File[];
  plan: boolean;
  ultra: boolean;
  memory: boolean;
  templateId?: string;
  videoNotes?: readonly VideoNote[];
}
export interface Turn {
  id: string;
  prompt: string;
  files: readonly File[];
  answer: string;
  artifacts: { id: string; name: string }[];
  activity: ActivityEntry[];
  media: ConversationMedia[];
  presentations: Presentation[];
  error?: string;
}
export type ConversationMedia = {
  src: string;
  title: string;
  kind?: 'image' | 'video';
  artifactId?: string;
};
export type RunStatus = 'ready' | 'running' | 'stopping';
type Run = {
  id: string;
  requestId?: string;
  sent: boolean;
  controller: AbortController;
  request: TurnRequest;
  config: Record<string, boolean>;
  attachments: ChatFile[];
  context: readonly SelectedChat[];
  planText: string;
  activity: ReturnType<typeof createActivityStream>;
};
type PlanReview = { run: Run; text: string };
type Question = { id: string; title: string; choices: string[]; multi: boolean };
export type AgentQuestions = { requestId: string; questions: Question[]; messageId: string };

const defaults = Object.fromEntries(workspaceTools.flatMap(([, , keys]) => keys.map(key => [key, true])));
const hasText = (value: unknown): value is string => typeof value === 'string' && Boolean(value);
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The request could not complete.';

function parseQuestions(value: Record<string, unknown>): AgentQuestions | null {
  if (!hasText(value.requestId) || !hasText(value.id) || !Array.isArray(value.questions)) return null;
  const questions = value.questions.flatMap((raw: unknown) => {
    if (!isRecord(raw) || !hasText(raw.id) || !hasText(raw.question)) return [];
    const choices: unknown[] = Array.isArray(raw.options) ? raw.options : [];
    return [{
      id: raw.id, title: raw.question, multi: raw.multiSelect === true || raw.allow_multiple === true,
      choices: choices.flatMap(choice => isRecord(choice) && hasText(choice.label) ? [choice.label] : []),
    }];
  });
  return questions.length ? { requestId: value.requestId, messageId: value.id, questions } : null;
}

export function blankTurn(id: string, prompt = '', files: readonly File[] = []): Turn {
  return { id, prompt, files, answer: '', artifacts: [], activity: [], media: [], presentations: [] };
}

function secureUrl(value: unknown) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function inlineImage(value: unknown, type: unknown) {
  if (!hasText(value) || value.length > 20_000_000) return null;
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) return value;
  const mime = typeof type === 'string' && /^image\/(?:png|jpeg|webp|gif)$/.test(type) ? type : 'image/png';
  return /^[A-Za-z0-9+/=]+$/.test(value) ? `data:${mime};base64,${value}` : null;
}

export function useConversation({ request, conversationId, restore, resume, context, tools, coder, creation = false, project, visible, enabled = true, catchupActiveOnly = false }: {
  request: ApiRequest;
  conversationId: string;
  restore: boolean;
  resume?: RunningChat;
  context: readonly SelectedChat[];
  tools: ToolSettings;
  coder: boolean;
  creation?: boolean;
  visible: boolean;
  project?: DeploymentProject;
  enabled?: boolean;
  catchupActiveOnly?: boolean;
}) {
  const [state, setState] = useState<RunStatus>('ready');
  const [activeTurnId, setActiveTurnId] = useState<string>();
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'offline'>('connecting');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [plan, setPlan] = useState<PlanReview | null>(null);
  const [questions, setQuestions] = useState<AgentQuestions | null>(null);
  const [notice, setNotice] = useState('');
  const [title, setTitle] = useState('');
  const [savedCoder, setSavedCoder] = useState(false);
  const [savedComputer, setSavedComputer] = useState(false);
  const [savedCreation, setSavedCreation] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [readRevision, setReadRevision] = useState(0);
  const [readStatus, setReadStatus] = useState<'loading' | 'ready' | 'error'>(restore ? 'loading' : 'ready');
  const wire = useRef<ReturnType<typeof createChatConnection>>(null);
  const active = useRef<Run>(null);
  const remote = useRef<{ id: string; answered?: string }>(null);
  const resumedMessageId = useRef<string>(undefined);
  const lastRequest = useRef<TurnRequest>(null);
  const stopTimer = useRef<number>(0);
  const pendingAnswers = useRef<{ id: string; dispose: (error: Error) => void }>(null);
  const answerSubmission = useRef<{ requestId: string; submissionId: string }>(null);
  const visibleRef = useRef(visible);
  const refreshRemote = useRef<() => void>(undefined);

  useEffect(() => {
    visibleRef.current = visible;
    if (visible) refreshRemote.current?.();
  }, [visible]);

  function updateTurn(id: string, update: (turn: Turn) => Turn) {
    setTurns(current => current.some(turn => turn.id === id)
      ? current.map(turn => turn.id === id ? update(turn) : turn)
      : [...current, update(blankTurn(id))]);
  }

  function finishRun(id: string) {
    if (active.current?.id !== id) return;
    active.current = null;
    window.clearTimeout(stopTimer.current);
    setQuestions(null);
    setActiveTurnId(undefined);
    setState('ready');
  }

  const restoringRunningChat = restore && Boolean(resume);
  useEffect(() => {
    if (!restore) return;
    const controller = new AbortController();
    const { signal } = controller;
    setReadStatus('loading');
    setNotice('');
    void request(`/api/sessions/${encodeURIComponent(conversationId)}/history`, { signal }).catch(error => {
      if (restoringRunningChat && isRecord(error) && error.status === 404) return { runs: [] };
      throw error;
    }).then(value => {
      if (signal.aborted) return;
      const transcript = parseHistoryTranscript(value);
      if (transcript.workspace === 'computer' && !restoringRunningChat) {
        throw new Error('Continue computer-control chats in the Aetheria desktop app.');
      }
      setSavedCoder(transcript.workspace === 'coder');
      setSavedComputer(transcript.workspace === 'computer');
      setSavedCreation(transcript.workspace === 'creation');
      setTitle(transcript.title ?? '');
      setTurns(transcript.turns.map(turn => ({
        ...blankTurn(turn.id, turn.question),
        answer: turn.answer,
        activity: turn.activity,
      })));
      setReadStatus('ready');
    }).catch(error => {
      if (!signal.aborted) {
        setNotice(errorText(error));
        setReadStatus('error');
      }
    });
    return () => controller.abort();
  }, [conversationId, restore, restoringRunningChat, request, readRevision]);

  useEffect(() => {
    if (!resume || readStatus !== 'ready' || active.current) return;
    const chat = resume;
    const selection: NonNullable<typeof remote.current> = { id: chat.messageId };
    const controller = new AbortController();
    const { signal } = controller;
    const path = `/api/conversations/${encodeURIComponent(conversationId)}/view?messageId=${encodeURIComponent(selection.id)}`;
    remote.current = selection;
    resumedMessageId.current = selection.id;
    setActiveTurnId(selection.id);
    setState('running');
    setQuestions(null);
    setTruncated(false);
    setNotice('');
    let timer: number | undefined;
    let pending = false;

    function finish() {
      remote.current = null;
      setActiveTurnId(undefined);
      setState('ready');
      setQuestions(null);
      setTruncated(false);
      window.clearTimeout(stopTimer.current);
    }

    async function refresh() {
      if (!visibleRef.current || document.hidden || pending || remote.current !== selection) return;
      window.clearTimeout(timer);
      pending = true;
      try {
        const view = readRunningChatView(await request(path, { signal }), chat);
        if (signal.aborted || remote.current !== selection) return;
        setNotice('');
        const error = view.status === 'failed' ? 'The agent could not finish this response.'
          : view.status === 'cancelled' ? 'Response stopped.'
          : view.status === 'expired' ? 'The request for input expired.' : undefined;
        setTurns(current => {
          // The saved history uses the server run ID. The live UI uses the message ID.
          const saved = current.find(turn => turn.id === view.runId);
          const previous = current.find(turn => turn.id === selection.id) ?? saved ?? blankTurn(selection.id);
          const updated = {
            ...previous, id: selection.id, prompt: view.prompt ?? previous.prompt,
            answer: view.answer ?? previous.answer, activity: view.activity ?? previous.activity, error,
          };
          const prior = current.filter(turn => turn.id !== selection.id && turn.id !== view.runId);
          return [...prior, updated];
        });
        setTruncated(view.truncated);
        if (view.status === 'running' || view.status === 'waiting_for_input') {
          const pendingQuestion = view.status === 'waiting_for_input'
            ? view.requests.map(parseQuestions).find(item => item?.messageId === selection.id && item.requestId !== selection.answered)
            : null;
          setQuestions(pendingQuestion ?? null);
        } else finish();
      } catch (error) {
        if (signal.aborted || remote.current !== selection) return;
        const status = isRecord(error) ? error.status : undefined;
        if (status === 409 || status === 404 || status === 403 || status === 401) {
          finish();
          setNotice(status === 409 ? 'This chat has a newer response. Reopen it from Running chats.' : 'This running response is no longer available.');
        } else {
          setNotice('Could not refresh the running response. Retrying…');
        }
      } finally {
        pending = false;
        if (!signal.aborted && remote.current === selection) timer = window.setTimeout(refresh, 2500);
      }
    }
    function reload() { void refresh(); }
    refreshRemote.current = reload;
    reload();
    document.addEventListener('visibilitychange', reload);
    window.addEventListener('online', reload);
    return () => {
      controller.abort();
      refreshRemote.current = undefined;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', reload);
      window.removeEventListener('online', reload);
      if (remote.current === selection) finish();
    };
  }, [conversationId, readStatus, request, resume]);

  useEffect(() => {
    if (!enabled || readStatus !== 'ready') return;
    const transport = createChatConnection();
    wire.current = transport;
    const { socket } = transport;
    const replayController = new AbortController();
    const fetchingResults = new Set<string>();
    let interruptedRun: Run | undefined;
    function connect() {
      setConnection('connected');
      const auth = socket.auth;
      socket.emit('join_conversation', { conversationId, accessToken: typeof auth === 'object' ? auth.token : undefined });
    }
    function disconnect() {
      if (active.current?.sent) interruptedRun = active.current;
      setConnection('offline');
    }
    function reply(value: unknown) {
      const run = active.current;
      if (!run || !isRecord(value) || value.id !== run.id) return;
      const { id } = run;
      const activity = run.activity.append({ ...value, channel: 'response' });
      if (!activity) return;
      const content = typeof value.content === 'string' ? value.content : '';
      updateTurn(id, turn => ({ ...turn,
        answer: value.is_log ? turn.answer : turn.answer + content,
        activity,
      }));
      if (value.done === true) {
        finishRun(id);
        const settings = readBrowserDevicePreferences();
        if ((!visibleRef.current || document.hidden) && settings.runCompleteNotifications !== false && settings.nativeNotifications !== false
          && 'Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
          void navigator.serviceWorker.getRegistration().then(registration => registration?.showNotification('Aetheria AI', {
            body: 'Your response is ready.', icon: '/assets/icon.png', tag: `aetheria-${conversationId}`,
          })).catch(() => {});
        }
      }
    }
    function activity(channel: 'agent_step' | 'reasoning_step' | 'computer_tool_result_preview', value: unknown) {
      const run = active.current;
      if (!run || !isRecord(value) || value.id !== run.id) return;
      const entries = run.activity.append({ ...value, channel });
      if (entries) updateTurn(run.id, turn => ({ ...turn, activity: entries }));
    }
    function planReply(value: unknown) {
      const run = active.current;
      if (!run?.requestId || !isRecord(value) || (value.requestId !== run.requestId && value.messageId !== run.id)) return;
      if ((value.requestId != null && value.requestId !== run.requestId) || (value.messageId != null && value.messageId !== run.id)) return;
      if (value.success === false) {
        updateTurn(run.id, turn => ({ ...turn, error: hasText(value.error) ? value.error : 'Could not create the plan.' }));
        finishRun(run.id);
        return;
      }
      const activity = run.activity.append({ ...value, channel: 'plan_response' });
      if (!activity) return;
      updateTurn(run.id, turn => ({ ...turn, activity }));
      const body = typeof value.plan === 'string' ? value.plan : typeof value.content === 'string' ? value.content : '';
      if (body) run.planText = body.startsWith(run.planText) ? body : run.planText + body;
      if (value.done === true || hasText(value.plan)) {
        if (run.planText.trim()) setPlan({ run, text: run.planText });
        else updateTurn(run.id, turn => ({ ...turn, error: 'The agent returned an empty plan.' }));
        finishRun(run.id);
      }
    }
    function status(value: unknown) {
      if (!isRecord(value) || value.conversationId !== conversationId || !hasText(value.messageId)) return;
      if (value.status === 'completed' || value.status === 'cancelled') fetchReplay(value);
      if (value.status === 'cancelled' || value.status === 'failed') {
        if (active.current?.id === value.messageId) {
          updateTurn(value.messageId, turn => ({ ...turn, error: value.status === 'cancelled' ? 'Response stopped.' : 'Please try again in a moment.' }));
          finishRun(value.messageId);
        }
      }
      if (value.status === 'failed' && interruptedRun?.id === value.messageId) interruptedRun = undefined;
    }
    function catchup(value: unknown) {
      if (!isRecord(value) || value.conversationId !== conversationId || !hasText(value.messageId)) return;
      const id = value.messageId;
      const run = active.current?.id === id ? active.current : interruptedRun?.id === id ? interruptedRun : undefined;
      if (!run && id === resumedMessageId.current) return;
      if (catchupActiveOnly && !run) return;
      const answer = typeof value.content === 'string' ? value.content : undefined;
      const activity = readActivity(value.events);
      if (answer === undefined && !activity.length) return;
      if (hasText(value.title)) setTitle(value.title);
      const stopped = value.status === 'cancelled';
      updateTurn(id, turn => ({ ...turn,
        answer: run?.requestId ? turn.answer : answer ?? turn.answer,
        activity: activity.length ? activity : turn.activity,
        error: stopped ? 'Response stopped.' : turn.error,
      }));
      if (run?.requestId && run === active.current && !stopped) {
        if (answer?.trim()) setPlan({ run, text: answer });
        else updateTurn(id, turn => ({ ...turn, error: 'The agent returned an empty plan.' }));
      }
      if (interruptedRun?.id === id) interruptedRun = undefined;
      finishRun(id);
    }
    function fetchReplay(value: unknown) {
      if (!isRecord(value) || value.conversationId !== conversationId || !hasText(value.messageId)) return;
      const id = value.messageId;
      if (interruptedRun?.id !== id || fetchingResults.has(id)) return;
      fetchingResults.add(id);
      void request(`/api/conversations/${encodeURIComponent(conversationId)}/result`, { signal: replayController.signal })
        .then(result => {
          if (!replayController.signal.aborted && interruptedRun?.id === id && isRecord(result) && result.messageId === id
            && (result.status === 'completed' || result.status === 'cancelled')) catchup(result);
        })
        .catch(() => { /* Keep the visible stream if recovery fails. A subsequent reconnect can retry. */ })
        .finally(() => fetchingResults.delete(id));
    }
    socket.on('connect', connect);
    socket.on('disconnect', disconnect);
    socket.on('connect_error', () => setConnection('offline'));
    socket.on('response', reply);
    socket.on('agent_step', (value: unknown) => activity('agent_step', value));
    socket.on('reasoning_step', (value: unknown) => activity('reasoning_step', value));
    socket.on('computer_tool_result_preview', (value: unknown) => activity('computer_tool_result_preview', value));
    socket.on('conversation_title', (value: unknown) => {
      if (isRecord(value) && value.conversationId === conversationId && hasText(value.title)) setTitle(value.title);
    });
    socket.on('sandbox-artifacts-created', (value: unknown) => {
      if (!isRecord(value) || !hasText(value.id) || !Array.isArray(value.artifacts)) return;
      const id = value.id;
      const artifacts = value.artifacts.flatMap(item => isRecord(item) && hasText(item.artifact_id) && hasText(item.file_path)
        ? [{ id: item.artifact_id, name: item.file_path.split('/').pop() || item.file_path }] : []);
      setTurns(turns => turns.map(turn => turn.id === id ? { ...turn, artifacts: [...new Map([...turn.artifacts, ...artifacts].map(file => [file.id, file])).values()] } : turn));
    });
    socket.on('plan_response', planReply);
    socket.on('run_status', status);
    socket.on('run_catchup', catchup);
    socket.on('run_completed', fetchReplay);
    socket.on('run_stopped', fetchReplay);
    socket.on('media_generated', (value: unknown) => {
      if (!isRecord(value) || value.conversationId !== conversationId) return;
      const { id, artifactId, mediaType } = value;
      const src = secureUrl(value.mediaUrl);
      if (!hasText(id) || active.current?.id !== id || !hasText(artifactId) || !src || (mediaType !== 'image' && mediaType !== 'video')) return;
      const title = mediaType === 'image' ? 'Generated Image' : 'Generated Video';
      updateTurn(id, turn => turn.media.length >= 8 || turn.media.some(item => item.artifactId === artifactId)
        ? turn : { ...turn, media: [...turn.media, { src, title, kind: mediaType, artifactId }] });
    });
    socket.on('image_generated', (value: unknown) => {
      if (!isRecord(value)) return;
      const id = value.id ?? value.messageId;
      const src = inlineImage(value.image_base64 ?? value.base64, value.mime_type);
      if (!hasText(id) || !src || active.current?.id !== id) return;
      updateTurn(id, turn => turn.media.length >= 8 || turn.media.some(item => item.src === src)
        ? turn : { ...turn, media: [...turn.media, { src, title: 'Generated Image' }] });
    });
    socket.on('presentation_generated', (value: unknown) => {
      if (!isRecord(value)) return;
      const id = value.id ?? value.messageId;
      const presentation = parsePresentation(value.metadata);
      if (!hasText(id) || !presentation || active.current?.id !== id) return;
      updateTurn(id, turn => ({ ...turn,
        presentations: [...turn.presentations.filter(item => item.id !== presentation.id), presentation],
      }));
    });
    socket.on('browser_screenshot', (value: unknown) => {
      if (!isRecord(value) || !active.current) return;
      const id = active.current.id;
      if ((value.session_id && value.session_id !== conversationId) || (value.message_id && value.message_id !== id)) return;
      const src = secureUrl(value.screenshot_url) ?? inlineImage(value.screenshot ?? value.image_base64 ?? value.imageData, value.mime_type);
      if (!src) return;
      updateTurn(id, turn => ({
        ...turn,
        media: [...turn.media.filter(item => item.title !== 'Browser preview'), { src, title: 'Browser preview' }],
      }));
    });
    socket.on('error', (value: unknown) => {
      const run = active.current;
      if (!run || !isRecord(value) || (hasText(value.id) && value.id !== run.id)) return;
      const message = hasText(value.message) ? value.message : 'The agent could not finish this request.';
      updateTurn(run.id, turn => ({ ...turn, error: message }));
      finishRun(run.id);
    });
    socket.on('user_question', (value: unknown) => {
      if (isRecord(value) && value.conversationId === conversationId) {
        const parsed = parseQuestions(value);
        if (parsed && active.current?.id === parsed.messageId) setQuestions(parsed);
      }
    });
    void transport.start().catch(error => {
      if (wire.current !== transport) return;
      setNotice(errorText(error));
      setConnection('offline');
    });
    return () => {
      replayController.abort();
      if (wire.current === transport) wire.current = null;
      active.current?.controller.abort();
      pendingAnswers.current?.dispose(new Error('The conversation closed.'));
      window.clearTimeout(stopTimer.current);
      transport.dispose();
    };
  }, [conversationId, readStatus, enabled, catchupActiveOnly, request]);

  const send = useCallback(async (input: TurnRequest, { approved, queuedId }: { approved?: Run; queuedId?: string } = {}) => {
    if (savedComputer) throw new Error('Continue computer-control chats in the Aetheria desktop app.');
    const transport = wire.current;
    if (!transport?.socket.connected) throw new Error('Waiting for the chat to reconnect. Try again in a moment.');
    if (active.current || remote.current) throw new Error('Wait for the current response to finish.');
    if (!input.prompt.trim() && !input.files.length && !context.length && !approved) return;
    const useCreation = creation || savedCreation;
    const usePlan = input.plan && !useCreation;
    const id = queuedId ?? crypto.randomUUID();
    const run: Run = {
      id,
      requestId: usePlan ? crypto.randomUUID() : undefined,
      controller: new AbortController(),
      request: input,
      sent: false,
      attachments: approved?.attachments ?? [],
      context: approved?.context ?? context,
      config: approved?.config ?? { ...defaults, ...tools, use_memory: input.memory, enable_computer_control: false },
      planText: '',
      activity: createActivityStream(),
    };
    const { signal } = run.controller;
    active.current = run;
    setState('running');
    setNotice('');
    setActiveTurnId(id);
    setTurns(current => [...current, blankTurn(id, approved ? 'Approved plan' : input.prompt, (approved?.request ?? input).files)]);
    lastRequest.current = input;
    try {
      let message = input.prompt.trim();
      if (!approved) {
        const { attachments, inline } = await prepareMessageFiles(input.files, request, signal, input.ultra);
        run.attachments = attachments;
        for (const file of inline) message += `\n\nAttached file: ${file.name}\n\`\`\`\n${file.content}\n\`\`\``;
      }
      const template = presentationTemplates.find(item => item.id === input.templateId);
      if (template) {
        message += `\n\nCreate the PowerPoint using the selected "${template.name}" template. Use template="${template.id}" with create_presentation_from_outline or create_presentation. Keep the selected template unless the user changes it. Submit the deck in one compact call.`;
      }
      const notes = useCreation ? input.videoNotes : undefined;
      if (notes?.length) {
        message += '\n\nVideo review notes (timestamp in seconds; pen coordinates normalized from top left):\n'
          + JSON.stringify(notes);
      }
      const selected = run.context.map(item => ({ session_id: item.id, title: item.title }));
      await transport.send(usePlan ? 'plan_request' : 'send_message', {
        ...(usePlan ? { requestId: run.requestId, messageId: id, selected_sessions: selected } : { id }),
        conversationId,
        message,
        config: run.config,
        context_session_ids: selected.map(item => item.session_id),
        files: run.attachments,
        thinking_mode: input.ultra ? 'ultra' : 'standard',
        is_deepsearch: false,
        ...(useCreation ? { agent_mode: 'creation', ...(notes?.length ? { displayMessage: input.prompt.trim() } : {}) }
          : (coder || savedCoder) ? { agent_mode: 'coder', coder_execution_target: 'cloud',
          workspace_context: project ? { site_id: project.site_id, deployment_id: project.deployment_id,
            hostname: project.hostname, project_name: project.project_name } : {} } : {}),
      }, signal);
      run.sent = true;
      if (approved) setPlan(null);
    } catch (error) {
      setTurns(current => current.filter(turn => turn.id !== id));
      finishRun(id);
      throw error;
    }
  }, [conversationId, context, request, tools, coder, creation, savedCoder, savedComputer, savedCreation, project]);

  async function stop() {
    const selection = remote.current;
    if (selection) {
      if (state === 'stopping') return;
      setState('stopping');
      try {
        const result = await request(`/api/conversations/${encodeURIComponent(conversationId)}/cancel`, {
          method: 'POST', body: { messageId: selection.id },
        });
        if (remote.current !== selection) return;
        if (!isRecord(result) || result.accepted !== true) throw new Error('The server could not confirm the stop request.');
        stopTimer.current = window.setTimeout(() => {
          if (remote.current !== selection) return;
          setNotice('Waiting for the agent to confirm the stop request.');
          setState('running');
        }, 7000);
      } catch (error) {
        if (remote.current !== selection) return;
        setNotice(errorText(error));
        setState('running');
      }
      return;
    }
    const run = active.current;
    if (!run || state === 'stopping') return;
    if (!run.sent) {
      run.controller.abort();
      setTurns(current => current.filter(turn => turn.id !== run.id));
      finishRun(run.id);
      return;
    }
    setState('stopping');
    try {
      await wire.current?.send('send_message', { type: 'terminate_session', conversationId, id: run.id });
      if (active.current?.id !== run.id) return;
      stopTimer.current = window.setTimeout(() => {
        if (active.current?.id !== run.id) return;
        setNotice('Waiting for the agent to confirm the stop request.');
        setState('running');
      }, 7000);
    } catch (error) {
      setNotice(errorText(error));
      setState('running');
    }
  }

  async function submitAnswers(current: AgentQuestions, answers: Record<string, { selected?: string[]; text?: string }>) {
    const transport = wire.current;
    if (!transport || pendingAnswers.current) throw new Error('The chat is waiting to reconnect.');
    const { requestId } = current;
    // A retry may follow a lost acknowledgment. Keep the same submission ID for this question.
    if (answerSubmission.current?.requestId !== requestId) {
      answerSubmission.current = { requestId, submissionId: crypto.randomUUID() };
    }
    const { submissionId } = answerSubmission.current;
    const selection = remote.current;
    await new Promise<void>((resolve, reject) => {
      const { socket } = transport;
      function done(error?: Error) {
        window.clearTimeout(timer);
        socket.off('user_question_ack', acknowledge);
        pendingAnswers.current = null;
        if (error) reject(error);
        else resolve();
      }
      function acknowledge(value: unknown) {
        if (!isRecord(value) || value.requestId !== requestId) return;
        if (value.success !== true) done(new Error(hasText(value.error) ? value.error : 'Could not submit answers.'));
        else {
          if (selection?.id === current.messageId && remote.current === selection) selection.answered = requestId;
          setQuestions(null);
          done();
        }
      }
      const timer = window.setTimeout(() => done(new Error('The agent did not confirm your answers. Retry.')), 15_000);
      pendingAnswers.current = { id: requestId, dispose: done };
      socket.on('user_question_ack', acknowledge);
      void transport.send('submit_user_answers', { requestId, submissionId, conversationId, id: current.messageId, answers })
        .catch(error => done(new Error(errorText(error))));
    });
  }

  return {
    conversationId, state, activeTurnId, connection, turns, plan, questions, notice, title, readStatus, send, stop, submitAnswers, truncated, savedCreation,
    canRetry: lastRequest.current !== null,
    dismissPlan() { setPlan(null); },
    retryRead() { setReadRevision(current => current + 1); },
    async retry() { if (lastRequest.current) await send(lastRequest.current); },
  };
}
