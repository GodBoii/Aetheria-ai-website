import { useCloudUpdate } from '../account/cloud-sync';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { parseHistoryTranscript, type HistorySession } from '../history/history-data';
import { isRecord } from '../onboarding/model';
import { presentationTemplates } from '../home/homeData';
import { ChatRejection, createChatConnection, prepareMessageFiles, type ChatFile } from './transport';
import { defaultTools, type ToolSettings } from './tool-config';
import type { DeploymentProject } from '../account/services/AccountServices';
import { parsePresentation, type Presentation } from './presentation';
import { notifyChat } from '../notification-pet';
import { readBrowserDevicePreferences } from '../browser-device-preferences';
import { createActivityStream, readActivity, type ActivityEntry } from './conversation-activity';
import { chatStep, ReportChatStep } from './chat-step';
import { readRunningChatView, replayAnswer, turnOutcome, type RunningChat } from './running-chat-data';
import type { VideoNote } from '../creation/creation-data';
import { parseToolOutput } from './tool-preview';

export interface SelectedChat { id: string; title: string }
type PixelPoint = { x: number; y: number };
type BrowserMotion =
  | { action: 'Scrolling'; direction?: 'up' | 'down' }
  | { action: 'Clicking' | 'Hovering'; start: PixelPoint }
  | { action: 'Dragging'; start: PixelPoint; end: PixelPoint };

export interface BrowserSnapshot {
  src: string;
  host: string;
  action: string;
  cursor?: { x: number; y: number };
  direction?: 'up' | 'down';
  motion?: BrowserMotion;
}

function scrollDirection(value: unknown) {
  return value === 'up' || value === 'down' ? value : undefined;
}

function browserMotion(name: string, raw: unknown): BrowserMotion | undefined {
  if (!['scroll', 'click_coordinates', 'drag_coordinates', 'hover_coordinates'].includes(name)) return;
  const args = parseToolOutput(raw);
  if (!isRecord(args)) return;
  if (name === 'scroll') return { action: 'Scrolling', direction: scrollDirection(args.direction) };
  function point(x: unknown, y: unknown) {
    if (typeof x === 'number' && Number.isInteger(x) && x >= 0
      && typeof y === 'number' && Number.isInteger(y) && y >= 0) return { x, y };
  }
  const start = point(args.x, args.y);
  if (!start) return;
  if (name === 'drag_coordinates') {
    const end = point(args.end_x, args.end_y);
    if (end) return { action: 'Dragging', start, end };
  } else return { action: name === 'click_coordinates' ? 'Clicking' : 'Hovering', start };
}

function browserCursor(value: unknown) {
  if (!isRecord(value)) return;
  const { x, y } = value;
  if (typeof x === 'number' && x >= 0 && x < 1 && typeof y === 'number' && y >= 0 && y < 1) return { x, y };
}

const browserActions = new Map([
  ['navigate', 'Opened page'], ['get_current_view', 'Viewed page'], ['scroll', 'Scrolled'],
  ['click', 'Clicked'], ['click_by_text', 'Clicked'], ['click_coordinates', 'Clicked'],
  ['hover', 'Hovered'], ['hover_coordinates', 'Hovered'], ['drag_coordinates', 'Dragged'],
  ['select_option', 'Selected'], ['move', 'Moved'], ['drop', 'Dropped'],
  ['type_text', 'Typed'], ['press_key', 'Pressed key'], ['focus_element', 'Focused field'],
  ['go_back', 'Went back'], ['go_forward', 'Went forward'], ['refresh', 'Reloaded'],
  ['open_new_tab', 'Opened tab'], ['switch_to_tab', 'Switched tabs'],
]);

function browserHost(value: unknown) {
  if (typeof value !== 'string' || !URL.canParse(value)) return '';
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) ? url.hostname : '';
}

export interface TurnRequest {
  links?: readonly SelectedChat[];
  prompt: string;
  files: File[];
  plan: boolean;
  ultra: boolean;
  memory: boolean;
  templateId?: string;
  videoNotes?: readonly VideoNote[];
}
export interface Turn {
  links?: readonly SelectedChat[];
  exportStage?: { label: string; step: number };
  id: string;
  prompt: string;
  files: readonly File[];
  answer: string;
  artifacts: { id: string; name: string }[];
  activity: ActivityEntry[];
  media: ConversationMedia[];
  presentations: Presentation[];
  error?: string;
  retryable?: boolean;
  retryId?: string;
  retryPlan?: boolean;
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
  timingStart?: number;
  firstContent?: boolean;
  questionRevision: number;
  answered: Set<string>;
  confirming?: boolean;
  uncertain?: boolean;
  payload?: Record<string, unknown>;
  controller: AbortController;
  request: TurnRequest;
  config: Record<string, boolean>;
  inlineText?: string;
  attachments: ChatFile[];
  context: readonly SelectedChat[];
  planText: string;
  activity: ReturnType<typeof createActivityStream>;
};
type PlanReview = { run: Run; text: string };
type Question = { id: string; title: string; choices: string[]; multi: boolean; approval: string; taskDetails: string };
export type AgentQuestions = { requestId: string; questions: Question[]; messageId: string };

const defaults = Object.fromEntries(defaultTools.flatMap(([, , keys]) => keys.map(key => [key, true])));
const hasText = (value: unknown): value is string => typeof value === 'string' && Boolean(value);
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The request could not complete.';
const refreshChats = () => window.dispatchEvent(new Event('active-runs-changed'));

function parseQuestions(value: Record<string, unknown>): AgentQuestions | null {
  if (!hasText(value.requestId) || !hasText(value.id) || !Array.isArray(value.questions)) return null;
  const questions = value.questions.flatMap((raw: unknown) => {
    if (!isRecord(raw) || !hasText(raw.id) || !hasText(raw.question)) return [];
    const choices: unknown[] = Array.isArray(raw.options) ? raw.options : [];
    return [{
      id: raw.id, title: raw.question, multi: raw.multiSelect === true || raw.allow_multiple === true,
      approval: hasText(raw.approval) ? raw.approval : '',
      taskDetails: hasText(raw.taskDetails) ? raw.taskDetails : '',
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

export function useConversation({ request, conversationId, restore, resume, context, tools, coder, creation, cyber, project, visible, inlineCompletion = false, enabled = true, catchupActiveOnly = false }: {
  request: ApiRequest;
  conversationId: string;
  restore: boolean;
  resume?: RunningChat;
  context: readonly SelectedChat[];
  tools: ToolSettings;
  coder: boolean;
  creation?: boolean;
  cyber?: boolean;
  visible: boolean;
  inlineCompletion?: boolean;
  project?: DeploymentProject;
  enabled?: boolean;
  catchupActiveOnly?: boolean;
}) {
  const reportStep = useContext(ReportChatStep);
  const [state, setState] = useState<RunStatus>('ready');
  const [activeTurnId, setActiveTurnId] = useState<string>();
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'offline'>('connecting');
  const [turns, setTurns] = useState<Turn[]>([]);
  // Browser frames belong only to the visible run, never to transcript media.
  const [browserFrames, setBrowserFrames] = useState<BrowserSnapshot[]>([]);
  const [plan, setPlan] = useState<PlanReview | null>(null);
  const [questions, setQuestions] = useState<AgentQuestions | null>(null);
  const [notice, setNotice] = useState('');
  const [title, setTitle] = useState('');
  const [savedWorkspace, setSavedWorkspace] = useState<HistorySession['workspace'] | 'local-coder'>(null);
  const savedCreation = savedWorkspace === 'creation';
  const [truncated, setTruncated] = useState(false);
  const [readRevision, setReadRevision] = useState(0);
  const [readStatus, setReadStatus] = useState<'loading' | 'ready' | 'error'>(restore ? 'loading' : 'ready');
  const wire = useRef<ReturnType<typeof createChatConnection>>(null);
  const active = useRef<Run>(null);
  const remote = useRef<{ id: string; answered?: string }>(null);
  const resumedMessageId = useRef<string>(undefined);
  const lastRun = useRef<Run>(null);
  const [contentRevision, setContentRevision] = useState(0);
  const reconcile = useRef<() => void>(undefined);
  const [confirmingId, setConfirmingId] = useState<string>();
  const stopTimer = useRef<number>(0);
  const pendingAnswers = useRef<{ id: string; dispose: (error: Error) => void }>(null);
  const answerSubmission = useRef<{ requestId: string; submissionId: string }>(null);
  const visibleRef = useRef(visible);
  const inlineCompletionRef = useRef(inlineCompletion);
  useEffect(() => { inlineCompletionRef.current = inlineCompletion; }, [inlineCompletion]);
  const pending = useRef<{ id: string; text: string; activity: ActivityEntry[] } | null>(null);
  const frame = useRef<number | undefined>(undefined);

  function flushStream() {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    const batch = pending.current;
    pending.current = null;
    if (batch) applyTurn(batch.id, turn => ({
      ...turn, answer: turn.answer + batch.text, activity: batch.activity,
    }));
  }

  function queueStream(id: string, activity: ActivityEntry[], text = '') {
    if (pending.current && pending.current.id !== id) flushStream();
    const batch = pending.current ??= { id, text: '', activity };
    batch.text += text;
    batch.activity = activity;
    if (frame.current === undefined && visibleRef.current && !document.hidden) {
      frame.current = requestAnimationFrame(flushStream);
    }
  }

  useEffect(() => {
    function resumeStream() {
      if (visibleRef.current && !document.hidden) flushStream();
    }
    document.addEventListener('visibilitychange', resumeStream);
    return () => {
      document.removeEventListener('visibilitychange', resumeStream);
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      pending.current = null;
    };
  }, [conversationId]);
  const refreshRemote = useRef<() => void>(undefined);

  useEffect(() => {
    visibleRef.current = visible;
    if (!visible) setBrowserFrames([]);
    if (visible) flushStream();
    if (visible) refreshRemote.current?.();
    if (visible) reconcile.current?.();
  }, [visible]);

  function updateTurn(id: string, update: (turn: Turn) => Turn) {
    // Snapshots, errors and media events must stay ordered with the stream.
    flushStream();
    applyTurn(id, update);
  }

  function applyTurn(id: string, update: (turn: Turn) => Turn) {
    setTurns(current => {
      const index = current.findIndex(turn => turn.id === id);
      if (index < 0) return [...current, update(blankTurn(id))];
      const next = current.slice();
      next[index] = update(current[index]);
      return next;
    });
  }

  function finishRun(id: string, outcome?: 'completed' | 'failed') {
    flushStream();
    if (active.current?.id !== id) return;
    if (outcome === 'failed' && !visibleRef.current) {
      notifyChat('Aetheria couldn’t finish a response.', 'error', conversationId);
    }
    if (outcome === 'completed' && !active.current.requestId) {
      const settings = readBrowserDevicePreferences();
      const nativeAlert = settings.nativeNotifications !== false && 'Notification' in window
        && Notification.permission === 'granted' && 'serviceWorker' in navigator;
      const useNative = nativeAlert && (document.hidden || (!visibleRef.current && settings.notificationPet === false));
      if (settings.runCompleteNotifications !== false && useNative) {
        const fallback = () => notifyChat('Your response is ready.', 'success', conversationId);
        void navigator.serviceWorker.getRegistration().then(registration => {
          if (!registration) return fallback();
          return registration.showNotification('Aetheria AI', {
            body: 'Your response is ready.', data: { conversationId }, icon: '/assets/icon.png', tag: `aetheria-${conversationId}`,
          });
        }).catch(fallback);
      } else if (settings.runCompleteNotifications !== false
        && (!inlineCompletionRef.current || !visibleRef.current || document.hidden)) {
        notifyChat('Your response is ready.', 'success', visibleRef.current ? undefined : conversationId);
      }
    }
    active.current = null;
    window.dispatchEvent(new CustomEvent('account-write', { detail: ['chats', 'memory', 'files'] }));
    setBrowserFrames([]);
    setConfirmingId(undefined);
    setNotice('');
    window.clearTimeout(stopTimer.current);
    setQuestions(null);
    setActiveTurnId(undefined);
    setState('ready');
    refreshChats();
    setContentRevision(value => value + 1);
  }

  useCloudUpdate('chats', async (index, signal) => {
    if (!visible || active.current || resume || questions || plan || catchupActiveOnly || !enabled) return;
    if (!Array.isArray(index) || !index.some(row => row.session_id === conversationId)) return;
    const latest = lastRun.current;
    const value = await request('/api/sessions/' + encodeURIComponent(conversationId) + '/history', { signal });
    if (signal.aborted || active.current || latest !== lastRun.current) return;
    const transcript = parseHistoryTranscript(value);
    if (transcript.pending || transcript.localCoder || transcript.workspace === 'computer') return;
    if (transcript.turns.length < turns.length || turns.some(turn => turn.error)) return;
    setTitle(transcript.title ?? '');
    setTurns(transcript.turns.map(turn => ({
      ...blankTurn(turn.id, turn.question), answer: turn.answer, error: turn.error, activity: turn.activity,
      retryable: turn.retryable, retryId: turn.retryId, retryPlan: turn.retryPlan,
    })));
  });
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
      if (transcript.localCoder && !restoringRunningChat) throw new Error('Continue this local project in the Aetheria desktop app.');
      if (transcript.pending) throw new Error('Continue this task in the original chat.');
      setSavedWorkspace(transcript.localCoder ? 'local-coder' : transcript.workspace);
      setTitle(transcript.title ?? '');
      setTurns(transcript.turns.map(turn => ({
        ...blankTurn(turn.id, turn.question),
        answer: turn.answer,
        error: turn.error,
        retryable: turn.retryable, retryId: turn.retryId, retryPlan: turn.retryPlan,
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
    let sequence = -1;

    function finish() {
      if (remote.current !== selection) return;
      remote.current = null;
      setBrowserFrames([]);
      setActiveTurnId(undefined);
      setState('ready');
      setQuestions(null);
      setTruncated(false);
      window.clearTimeout(stopTimer.current);
      refreshChats();
      setContentRevision(value => value + 1);
    }

    async function refresh() {
      if (!visibleRef.current || document.hidden || pending || remote.current !== selection) return;
      window.clearTimeout(timer);
      pending = true;
      try {
        const view = readRunningChatView(await request(path, { signal }), chat);
        if (signal.aborted || remote.current !== selection) return;
        setNotice('');
        if (view.status === 'running' && view.sequence !== undefined && view.sequence < sequence) return;
        reportStep(conversationId, chat.messageId, view.step);
        sequence = view.sequence ?? sequence;
        setTurns(current => {
          // The saved history uses the server run ID. The live UI uses the message ID.
          const saved = current.find(turn => turn.id === view.runId);
          const previous = current.find(turn => turn.id === selection.id) ?? saved ?? blankTurn(selection.id);
          const updated = {
            ...previous, id: selection.id, prompt: view.prompt ?? previous.prompt,
            answer: view.answer ?? previous.answer, activity: view.activity ?? previous.activity,
            error: view.error, retryable: view.retryable, retryId: view.retryId, retryPlan: view.retryPlan,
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
    const transport = createChatConnection(conversationId);
    wire.current = transport;
    const { socket } = transport;
    const replayController = new AbortController();
    const fetchingResults = new Set<string>();
    let interruptedRun: Run | undefined;
    function connect() {
      setConnection('connected');
      refreshChats();
    }
    function disconnect() {
      if (active.current?.sent) interruptedRun = active.current;
      setConnection('offline');
    }
    function reply(value: unknown) {
      const run = active.current;
      if (!run || !isRecord(value) || value.id !== run.id || (value.conversationId && value.conversationId !== conversationId)) return;
      const { id } = run;
      const activity = run.activity.append({ ...value, channel: 'response' });
      if (!activity) return;
      reportStep(conversationId, run.id, chatStep(value, 'response'));
      const content = typeof value.content === 'string' ? value.content : '';
      const delegated = value.is_log || hasText(value.worker_run_id) || hasText(value.delegation_id);
      if (run.timingStart !== undefined && !run.firstContent && content && !delegated) {
        run.firstContent = true;
        console.debug('[ChatFirstContent]', id, performance.now() - run.timingStart);
      }
      queueStream(id, activity, delegated ? '' : content);
      if (!delegated && value.done === true) {
        if (value.stopped === true) {
          updateTurn(id, turn => ({ ...turn, ...turnOutcome('cancelled', undefined) }));
          finishRun(id);
          if (interruptedRun === run) fetchReplay({ conversationId, messageId: id });
          return;
        }
        if (interruptedRun === run) {
          fetchReplay({ conversationId, messageId: id });
          return;
        }
        finishRun(id, 'completed');
      }
    }
    function updateBrowserMotion(value: Record<string, unknown>) {
      if (!isRecord(value.tool)) return;
      const name = value.name ?? value.tool.tool_name;
      if (typeof name !== 'string' || !browserActions.has(name)) return;
      const type = value.step_type ?? value.type;
      if (type !== 'tool_start' && !(type === 'tool_end' && value.tool.tool_call_error)) return;
      const motion = type === 'tool_start' ? browserMotion(name, value.tool.tool_args) : undefined;
      setBrowserFrames(frames => {
        const last = frames.at(-1);
        if (!last || (!motion && !last.motion)) return frames;
        return [...frames.slice(0, -1), { ...last, motion }];
      });
    }
    function activity(channel: 'agent_step' | 'reasoning_step' | 'computer_tool_result_preview', value: unknown) {
      const run = active.current;
      if (!run || !isRecord(value) || value.id !== run.id || (value.conversationId && value.conversationId !== conversationId)) return;
      const entries = run.activity.append({ ...value, channel });
      if (entries) {
        if (channel === 'agent_step' && visibleRef.current) updateBrowserMotion(value);
        reportStep(conversationId, run.id, chatStep(value, channel));
        queueStream(run.id, entries);
      }
    }
    function planReply(value: unknown) {
      const run = active.current;
      if (!run?.requestId || !isRecord(value) || (value.conversationId && value.conversationId !== conversationId)
        || (value.requestId !== run.requestId && value.messageId !== run.id)) return;
      if ((value.requestId != null && value.requestId !== run.requestId) || (value.messageId != null && value.messageId !== run.id)) return;
      if (value.success === false) {
        updateTurn(run.id, turn => ({ ...turn, ...turnOutcome('failed', value.failure) }));
        finishRun(run.id, 'failed');
        return;
      }
      const activity = run.activity.append({ ...value, channel: 'plan_response' });
      if (!activity) return;
      reportStep(conversationId, run.id, chatStep(value, 'plan_response'));
      queueStream(run.id, activity);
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
      // A final status may arrive before the transcript can be reconciled.
      if (value.messageId === (active.current?.id ?? remote.current?.id)
        && (value.status === 'completed' || value.status === 'cancelled' || value.status === 'failed' || value.status === 'expired')) {
        setBrowserFrames([]);
      }
      if (value.status === 'completed' || value.status === 'cancelled') fetchReplay(value);
      if (value.status === 'cancelled' || value.status === 'failed' || value.status === 'expired') {
        if (active.current?.id === value.messageId) {
          updateTurn(value.messageId, turn => ({ ...turn, ...turnOutcome(value.status, value.failure) }));
          finishRun(value.messageId, value.status === 'cancelled' ? undefined : 'failed');
        }
      }
      if ((value.status === 'failed' || value.status === 'expired') && interruptedRun?.id === value.messageId) interruptedRun = undefined;
    }
    function catchup(value: unknown) {
      if (!isRecord(value) || value.conversationId !== conversationId || !hasText(value.messageId)) return;
      const id = value.messageId;
      const run = active.current?.id === id ? active.current : interruptedRun?.id === id ? interruptedRun : undefined;
      if (!run && (active.current || remote.current || id === resumedMessageId.current || restore || lastRun.current?.id !== id)) return;
      if (catchupActiveOnly && !run) return;
      const answer = replayAnswer(value.events, value.content);
      const activity = readActivity(value.events);
      if (answer === undefined && !activity.length && value.status !== 'completed' && value.status !== 'cancelled') return;
      if (hasText(value.title)) setTitle(value.title);
      const stopped = value.status === 'cancelled';
      updateTurn(id, turn => ({ ...turn,
        answer: run?.requestId ? turn.answer : answer ?? turn.answer,
        activity: activity.length ? activity : turn.activity,
        ...turnOutcome(value.status, value.failure),
      }));
      if (run?.requestId && run === active.current && !stopped && value.status === 'completed') {
        if (answer?.trim()) setPlan({ run, text: answer });
        else updateTurn(id, turn => ({ ...turn, error: 'The agent returned an empty plan.' }));
      }
      if (interruptedRun?.id === id) {
        interruptedRun = undefined;
        setNotice('');
      }
      finishRun(id, value.status === 'completed' ? 'completed' : undefined);
    }
    let refreshRetry: number | undefined;
    async function reconcileLocal() {
      const run = active.current;
      if (!run?.sent || run.confirming || fetchingResults.has(run.id) || wire.current !== transport) return;
      const { id } = run;
      fetchingResults.add(id);
      const revision = run.questionRevision;
      try {
        const path = `/api/conversations/${encodeURIComponent(conversationId)}/view?messageId=${encodeURIComponent(id)}`;
        const view = readRunningChatView(await request(path, { signal: replayController.signal, timeoutMs: 6000 }),
          { conversationId, messageId: id });
        if (active.current !== run || wire.current !== transport) return;
        run.uncertain = false;
        setNotice('');
        if (view.status === 'running' || view.status === 'waiting_for_input') {
          if (revision !== run.questionRevision) return;
          reportStep(conversationId, id, view.step);
          if (view.status === 'waiting_for_input') {
            const question = view.requests.map(parseQuestions).find(item => item?.messageId === id && !run.answered.has(item.requestId));
            if (question) setQuestions(question);
          } else setQuestions(null);
          return;
        }
        if (interruptedRun === run) interruptedRun = undefined;
        updateTurn(id, turn => ({ ...turn, answer: run.requestId ? turn.answer : view.answer || turn.answer,
          activity: view.activity?.length ? view.activity : turn.activity, error: view.error, retryable: view.retryable, retryId: view.retryId, retryPlan: view.retryPlan }));
        if (run.requestId && view.status === 'completed' && view.answer) setPlan({ run, text: view.answer });
        finishRun(id, view.status === 'cancelled' ? undefined : view.status === 'completed' ? 'completed' : 'failed');
      } catch (error) {
        if (active.current !== run || wire.current !== transport) return;
        const status = isRecord(error) ? error.status : undefined;
        if (status === 409 || status === 401 || status === 403 || status === 404 || run.uncertain) {
          const uncertain = run.uncertain && status !== 409 && status !== 401 && status !== 403;
          run.uncertain = uncertain;
          const message = uncertain ? 'Delivery unconfirmed. Retry to check the same message.'
            : status === 409 ? 'A newer response started. Reopen this chat from Running chats.'
            : 'This response is unavailable. Check conversation history.';
          updateTurn(id, turn => ({ ...turn, error: message, retryable: Boolean(uncertain) }));
          finishRun(id);
        } else {
          setNotice('Could not refresh the response. Retrying…');
          window.clearTimeout(refreshRetry);
          refreshRetry = window.setTimeout(() => {
            if (active.current === run) checkLocal();
          }, 2500);
        }
      } finally {
        fetchingResults.delete(id);
      }
    }
    function checkLocal() { void reconcileLocal(); }
    reconcile.current = checkLocal;
    document.addEventListener('visibilitychange', checkLocal);
    window.addEventListener('online', checkLocal);
    function fetchReplay(value: unknown, attempt = 0) {
      if (!isRecord(value) || value.conversationId !== conversationId || !hasText(value.messageId)) return;
      const id = value.messageId;
      if (fetchingResults.has(id) || (active.current?.id !== id && interruptedRun?.id !== id)) return;
      if (active.current && active.current.id !== id) return;
      if (interruptedRun?.id !== id) {
        checkLocal();
        return;
      }
      fetchingResults.add(id);
      void request(`/api/conversations/${encodeURIComponent(conversationId)}/result`, { signal: replayController.signal, timeoutMs: 6000 })
        .then(result => {
          if (!replayController.signal.aborted && interruptedRun?.id === id && isRecord(result) && result.messageId === id
            && (result.status === 'completed' || result.status === 'cancelled')) catchup(result);
        })
        .catch(() => {
          if (!replayController.signal.aborted && interruptedRun?.id === id) setNotice('Checking the full reply…');
        })
        .finally(() => {
          fetchingResults.delete(id);
          if (replayController.signal.aborted || interruptedRun?.id !== id) return;
          if (attempt < 3) {
            window.setTimeout(() => {
              if (!replayController.signal.aborted && interruptedRun?.id === id) fetchReplay(value, attempt + 1);
            }, 500 * 2 ** attempt);
          } else {
            interruptedRun = undefined;
            updateTurn(id, turn => ({ ...turn, error: 'Reply may be incomplete. Reopen this chat to check the saved response.' }));
            finishRun(id);
          }
        });
    }
    socket.on('connect', connect);
    socket.on('disconnect', disconnect);
    socket.on('connect_error', () => setConnection('offline'));
    socket.on('response', reply);
    socket.on('assistant_response_reset', (value: unknown) => {
      const run = active.current;
      if (!run || run.requestId || !isRecord(value) || value.id !== run.id
        || (value.conversationId && value.conversationId !== conversationId)) return;
      updateTurn(run.id, turn => turn.answer && !turn.answer.endsWith('\n\n')
        ? { ...turn, answer: turn.answer + '\n\n' } : turn);
    });
    for (const channel of ['sandbox-command-started', 'sandbox-command-update', 'sandbox-command-finished']) {
      socket.on(channel, (value: unknown) => {
        const run = active.current;
        if (!run || !isRecord(value) || value.conversationId !== conversationId || value.id !== run.id || !value.execution_id) return;
        const entries = run.activity.append({ ...value, channel });
        if (entries) {
          reportStep(conversationId, run.id, chatStep(value, channel));
          queueStream(run.id, entries);
        }
      });
    }
    socket.on('agent_step', (value: unknown) => activity('agent_step', value));
    socket.on('reasoning_step', (value: unknown) => activity('reasoning_step', value));
    socket.on('computer_tool_result_preview', (value: unknown) => activity('computer_tool_result_preview', value));
    socket.on('conversation_title', (value: unknown) => {
      if (isRecord(value) && value.conversationId === conversationId && hasText(value.title)) setTitle(value.title);
    });
    socket.on('sandbox-artifacts-created', (value: unknown) => {
      if (!isRecord(value) || !hasText(value.id) || !Array.isArray(value.artifacts)
        || (value.conversationId && value.conversationId !== conversationId)) return;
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
    socket.on('video_export_progress', (value: unknown) => {
      if (!isRecord(value) || value.conversationId !== conversationId || !hasText(value.id)) return;
      const { step, label } = value;
      if (typeof step !== 'number' || !Number.isInteger(step) || step < 0 || step > 4 || !hasText(label)) return;
      updateTurn(value.id, turn => ({ ...turn, exportStage: { label, step } }));
    });
    socket.on('media_generated', (value: unknown) => {
      if (!isRecord(value) || value.conversationId !== conversationId) return;
      const { id, artifactId, mediaType } = value;
      const src = secureUrl(value.mediaUrl);
      if (!hasText(id) || !hasText(artifactId) || !src || (mediaType !== 'image' && mediaType !== 'video')) return;
      if (mediaType === 'video') setContentRevision(current => current + 1);
      const title = mediaType === 'image' ? 'Generated Image' : 'Generated Video';
      setTurns(current => current.map(turn => {
        if (turn.id !== id) return turn;
        const existing = turn.media.find(item => item.artifactId === artifactId);
        if (existing || turn.media.length >= 8) return turn;
        return { ...turn, media: [...turn.media, { src, title, kind: mediaType, artifactId }] };
      }));
    });
    socket.on('image_generated', (value: unknown) => {
      if (!isRecord(value) || (value.conversationId && value.conversationId !== conversationId)) return;
      const id = value.id ?? value.messageId;
      const src = inlineImage(value.image_base64 ?? value.base64, value.mime_type);
      if (!hasText(id) || !src || active.current?.id !== id) return;
      updateTurn(id, turn => turn.media.length >= 8 || turn.media.some(item => item.src === src)
        ? turn : { ...turn, media: [...turn.media, { src, title: 'Generated Image' }] });
    });
    socket.on('presentation_generated', (value: unknown) => {
      if (!isRecord(value) || (value.conversationId && value.conversationId !== conversationId)) return;
      const id = value.id ?? value.messageId;
      const presentation = parsePresentation(value.metadata);
      if (!hasText(id) || !presentation || active.current?.id !== id) return;
      updateTurn(id, turn => ({ ...turn,
        presentations: [...turn.presentations.filter(item => (item.id ?? item.url) !== (presentation.id ?? presentation.url)), presentation],
      }));
    });
    socket.on('browser_screenshot', (value: unknown) => {
      const id = active.current?.id ?? remote.current?.id;
      if (!id || !isRecord(value)) return;
      if ((value.conversationId && value.conversationId !== conversationId) || (value.session_id && value.session_id !== conversationId)
        || (value.messageId && value.messageId !== id) || (value.message_id && value.message_id !== id)) return;
      if (!value.messageId && !value.message_id && !value.conversationId && !value.session_id) return;
      const src = secureUrl(value.screenshot_url) ?? inlineImage(value.screenshot ?? value.image_base64 ?? value.imageData, value.mime_type);
      if (!src) return;
      reportStep(conversationId, id, 'looking');
      if (!visibleRef.current) return;
      const host = browserHost(value.page_url);
      const action = typeof value.action === 'string' ? browserActions.get(value.action) : undefined;
      const cursor = browserCursor(value.cursor);
      setBrowserFrames(frames => {
        const last = frames.at(-1);
        const motion = last?.motion;
        const direction = scrollDirection(value.direction) ?? (action === 'Scrolled' && motion?.action === 'Scrolling'
          ? motion.direction : undefined);
        // Tool movement belongs to the live preview only. Keep the original screenshot for history.
        const history = last && motion ? [...frames.slice(0, -1), { ...last, motion: undefined }] : frames;
        return [...history, { src, host, action: action ?? '', cursor, direction }];
      });
    });
    socket.on('error', (value: unknown) => {
      const run = active.current;
      if (!run || !isRecord(value) || (value.conversationId && value.conversationId !== conversationId)
          || (value.id && value.id !== run.id) || (value.messageId && value.messageId !== run.id)) return;
      if (value.conversationId === conversationId && (value.messageId === run.id || value.id === run.id)) {
        updateTurn(run.id, turn => ({ ...turn, ...turnOutcome('failed', value.failure) }));
        finishRun(run.id, 'failed');
        return;
      }
      checkLocal();
    });
    socket.on('user_question', (value: unknown) => {
      if (isRecord(value) && value.conversationId === conversationId) {
        const parsed = parseQuestions(value);
        const run = active.current;
        if (parsed && run?.id === parsed.messageId && !run.answered.has(parsed.requestId)) {
          if (!visibleRef.current) notifyChat('Aetheria needs your answer to continue.', 'warning', conversationId);
          run.questionRevision++;
          setQuestions(parsed);
        }
      }
    });
    void transport.start().then(alreadyConnected => {
      if (alreadyConnected && wire.current === transport && socket.connected) connect();
    }).catch(error => {
      if (wire.current !== transport) return;
      setNotice(errorText(error));
      setConnection('offline');
    });
    return () => {
      replayController.abort();
      window.removeEventListener('online', checkLocal);
      document.removeEventListener('visibilitychange', checkLocal);
      window.clearTimeout(refreshRetry);
      reconcile.current = undefined;
      if (wire.current === transport) wire.current = null;
      active.current?.controller.abort();
      active.current = null;
      setBrowserFrames([]);
      pendingAnswers.current?.dispose(new Error('The conversation closed.'));
      window.clearTimeout(stopTimer.current);
      transport.dispose();
    };
  }, [conversationId, readStatus, enabled, catchupActiveOnly, request, restore]);

  useEffect(() => {
    if (!enabled || !visible || !activeTurnId || !active.current) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) reconcile.current?.();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [enabled, visible, activeTurnId]);

  const [quotaBlocked, setQuotaBlocked] = useState(false);
  const uploaded = useRef(new WeakMap<File, ChatFile>());
  const send = useCallback(async (input: TurnRequest, { approved, queuedId, retry, retryOf }: { approved?: Run; queuedId?: string; retry?: Run; retryOf?: string } = {}) => {
    const startedAt = performance.now();
    setQuotaBlocked(false);
    if (savedWorkspace === 'local-coder') throw new Error('Continue this local project in the Aetheria desktop app.');
    if (savedWorkspace === 'computer') throw new Error('Continue computer-control chats in the Aetheria desktop app.');
    const transport = wire.current;
    if (!transport?.socket.connected) throw new Error('Waiting for the chat to reconnect. Try again in a moment.');
    if (active.current || remote.current) throw new Error('Wait for the current response to finish.');
    if (!input.prompt.trim() && !input.files.length && !context.length && !input.links?.length && !approved && !retry && !retryOf) return;
    const useCreation = Boolean(input.videoNotes?.length) || (creation ?? savedCreation);
    const usePlan = input.plan;
    const id = retry?.uncertain && !retryOf ? retry.id : queuedId ?? crypto.randomUUID();
    const run: Run = {
      id,
      requestId: usePlan ? crypto.randomUUID() : undefined,
      controller: new AbortController(),
      request: input,
      sent: false,
      questionRevision: 0,
      answered: new Set(),
      attachments: retry?.attachments ?? approved?.attachments ?? [],
      context: approved?.context ?? retry?.context ?? context,
      config: approved?.config ?? { ...defaults, ...tools, use_memory: input.memory, enable_computer_control: false },
      planText: '',
      activity: createActivityStream(),
    };
    const { signal } = run.controller;
    active.current = run;
    setState('running');
    setNotice('');
    setActiveTurnId(id);
    setTurns(current => [...current.filter(turn => turn.id !== id),
      { ...blankTurn(id, approved ? 'Approved plan' : input.prompt, (approved?.request ?? input).files), links: input.links }]);
    lastRun.current = run;
    try {
      run.inlineText = approved?.inlineText ?? retry?.inlineText ?? '';
      let message = input.prompt.trim();
      if (!approved && !retry?.payload && !retryOf) {
        const { attachments, inline } = await prepareMessageFiles(input.files, request, signal, input.ultra, uploaded.current);
        run.attachments = attachments;
        for (const file of inline) run.inlineText += `\n\nAttached file: ${file.name}\n\`\`\`\n${file.content}\n\`\`\``;
      }
      message += run.inlineText;
      const template = presentationTemplates.find(item => item.id === input.templateId);
      if (template) {
        message += `\n\nCreate the PowerPoint using the selected "${template.name}" template. Use template="${template.id}" with create_presentation_from_outline or create_presentation. Keep the selected template unless the user changes it. Submit the deck in one compact call.`;
      }
      const notes = useCreation ? input.videoNotes : undefined;
      if (notes?.length) {
        message += '\n\nVideo review notes (timestamp in seconds; pen coordinates normalized from top left):\n'
          + JSON.stringify(notes);
      }
      const links = (approved?.request ?? input).links ?? [];
      const linkedIds = new Set(links.map(link => link.id));
      const selected = [...links, ...run.context.filter(item => !linkedIds.has(item.id))]
        .map(item => ({ session_id: item.id, title: item.title, ...(linkedIds.has(item.id) && { linked: true }) }));
      run.payload = retryOf ? { id, conversationId, retryOf, requestId: run.requestId }
        : retry?.payload ? { ...retry.payload, id } : {
        ...(usePlan ? { requestId: run.requestId, messageId: id, selected_sessions: selected } : { id }),
        conversationId,
        message,
        config: run.config,
        ...(links.length && { linked_session_ids: [...linkedIds] }),
        context_session_ids: selected.map(item => item.session_id),
        files: run.attachments,
        thinking_mode: input.ultra ? 'ultra' : 'standard',
        is_deepsearch: false,
        ...(useCreation ? { agent_mode: 'creation', ...(notes?.length ? { displayMessage: input.prompt.trim() } : {}) }
          : (cyber || savedWorkspace === 'cyber') ? { agent_mode: 'cyber' }
          : (coder || savedWorkspace === 'coder') ? { agent_mode: 'coder', coder_execution_target: 'cloud',
          workspace_context: project ? { site_id: project.site_id, deployment_id: project.deployment_id,
            hostname: project.hostname, project_name: project.project_name } : {} } : {}),
      };
      const result = await transport.send(usePlan && !run.payload.retryOf ? 'plan_request' : 'send_message', run.payload, signal, () => {
        if ('aiosChatTiming' in window && window.aiosChatTiming === true) {
          run.timingStart = startedAt;
          console.debug('[ChatEmit]', id, performance.now() - startedAt);
        }
        run.sent = true;
        run.confirming = true;
        setConfirmingId(id);
      });
      if (run.timingStart !== undefined) console.debug('[ChatReceipt]', id, performance.now() - startedAt, result);
      run.confirming = false;
      if (signal.aborted && !run.sent) throw signal.reason;
      if (signal.aborted || wire.current !== transport) return;
      if (approved) setPlan(null);
      if (active.current !== run) return;
      setConfirmingId(undefined);
      run.sent = true;
      refreshChats();
      run.uncertain = result === 'uncertain';
      if (!run.uncertain) uploaded.current = new WeakMap();
      if (run.uncertain || result === 'replayed') reconcile.current?.();
    } catch (error) {
      if (signal.aborted && !run.sent) throw new Error('Upload stopped. Your draft is still here.');
      if (wire.current !== transport || active.current !== run) return;
      if (error instanceof ChatRejection && error.code === 'subscription_limit_exceeded') setQuotaBlocked(true);
      if (retry?.uncertain && !retryOf) updateTurn(id, turn => ({ ...turn, error: errorText(error), retryable: false }));
      else setTurns(current => current.filter(turn => turn.id !== id));
      lastRun.current = retry ?? null;
      finishRun(id);
      throw error;
    }
  }, [conversationId, context, request, tools, coder, creation, cyber, savedWorkspace, savedCreation, project]);

  async function stop() {
    const selection = remote.current;
    const run = active.current;
    const id = selection?.id ?? run?.id;
    if (!id || state === 'stopping') return;
    if (run && !run.sent) {
      run.controller.abort();
      setTurns(current => current.filter(turn => turn.id !== id));
      finishRun(id);
      return;
    }
    const transport = wire.current;
    const current = () => wire.current === transport && (selection ? remote.current === selection : active.current === run);
    const check = () => selection ? refreshRemote.current?.() : reconcile.current?.();
    setState('stopping');
    try {
      const result = await request(`/api/conversations/${encodeURIComponent(conversationId)}/cancel`, {
        method: 'POST', body: { messageId: id },
      });
      if (!current()) return;
      check();
      if (!isRecord(result) || result.accepted !== true || (result.messageId && result.messageId !== id)) {
        throw new Error('The server could not confirm the stop request.');
      }
      window.clearTimeout(stopTimer.current);
      stopTimer.current = window.setTimeout(() => {
        if (!current()) return;
        setNotice('Waiting for the agent to confirm the stop request.');
        setState('running');
        check();
      }, 7000);
    } catch (error) {
      if (!current()) return;
      setNotice(errorText(error));
      setState('running');
      check();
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
        if (!isRecord(value) || value.requestId !== requestId || (value.conversationId && value.conversationId !== conversationId)
          || (value.id && value.id !== current.messageId) || (value.messageId && value.messageId !== current.messageId)) return;
        if (value.success !== true) done(new Error(hasText(value.error) ? value.error : 'Could not submit answers.'));
        else {
          if (selection?.id === current.messageId && remote.current === selection) selection.answered = requestId;
          const run = active.current;
          if (run?.id === current.messageId) {
            run.questionRevision++;
            run.answered.add(requestId);
          }
          setQuestions(previous => previous?.requestId === requestId ? null : previous);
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

  const latest = turns.at(-1);
  const previous = lastRun.current?.id === latest?.id ? lastRun.current : null;
  return {
    conversationId, state, activeTurnId, connection, turns, browserFrames, plan, questions, notice, title, readStatus, send, stop, submitAnswers, truncated, savedCreation,
    quotaBlocked, prepareDraft() { wire.current?.prepare(); },
    contentRevision, confirming: Boolean(confirmingId && confirmingId === activeTurnId),
    canRetry: Boolean(latest?.error && latest.retryable !== false && (previous || latest.retryId)),
    acceptSavedReplies(saved: { question: string; answer: string }[]) {
      if (active.current || turns.some(turn => turn.error)) return false;
      if (!turns.length) return true;
      let cursor = saved.length;
      for (const turn of [...turns].reverse()) {
        while (cursor && saved[cursor - 1].question !== turn.prompt) cursor--;
        if (!cursor || !saved[--cursor].answer) return false;
      }
      setTurns([]);
      return true;
    },
    dismissPlan() { setPlan(null); },
    retryRead() { setReadRevision(current => current + 1); },
    async retry() {
      if (!latest?.error || latest.retryable === false) return;
      if (previous?.uncertain && !latest.retryId) {
        await send(previous.request, { retry: previous });
        return;
      }
      const retryOf = latest.retryId ?? previous?.id;
      if (!retryOf) return;
      await send(previous?.request ?? { prompt: latest.prompt, files: [], plan: Boolean(latest.retryPlan),
        memory: false, ultra: false }, { retryOf, retry: previous ?? undefined });
    },
  };
}
