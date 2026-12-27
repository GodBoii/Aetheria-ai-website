import { readActivity, type ActivityEntry } from '../workspace/conversation-activity';
import { turnOutcome } from '../workspace/running-chat-data';

export interface HistorySession {
  id: string;
  title: string;
  createdAt: Date | null;
  localCoder: boolean;
  workspace: 'coder' | 'computer' | 'creation' | 'cyber' | null;
  project: string | null;
  pinned: boolean;
  archived: boolean;
  hasAttachments: boolean;
}

export interface HistoryPage {
  sessions: HistorySession[];
  nextCursor: string | null;
}

interface HistoryTurn {
  error?: string;
  retryable?: boolean;
  retryId?: string;
  retryPlan?: boolean;
  id: string;
  question: string;
  answer: string;
  activity: ActivityEntry[];
}

export interface HistoryTranscript {
  parentId?: string;
  pending?: 'RUNNING' | 'PAUSED';
  beforeTurn: number | null;
  title: string | null;
  localCoder: boolean;
  workspace: HistorySession['workspace'];
  project: HistorySession['project'];
  turns: HistoryTurn[];
}

export interface HistoryFile {
  messageId?: string;
  generated?: boolean;
  deferredId?: string;
  computerOutput?: boolean;
  id: string;
  artifactId?: string;
  mimeType?: string;
  name: string;
  links: { label: string; href: string }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function record(value: unknown) {
  return isRecord(value) ? value : undefined;
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function markdown(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : '';
}

function savedQuestion(run: Record<string, unknown>) {
  return typeof run.user_message === 'string' ? run.user_message : markdown(record(run.input)?.input_content);
}

function workspaceInfo(value: Record<string, unknown>, first?: Record<string, unknown>): Pick<HistorySession, 'workspace' | 'project' | 'localCoder'> {
  const metadata = record(value.workspace_metadata);
  const session = record(value.metadata);
  const source = record(session?.delegation) ?? record(first?.delegation);
  const kind = text(metadata?.workspace_kind);
  const agent = (text(source?.member_id) || text(value.agent_id)).toLowerCase().replaceAll(' ', '-');
  const workspace = kind === 'coder' || kind === 'computer' || kind === 'creation' ? kind
    : kind === 'cyber' || session?.workspace_mode === 'cyber' || agent === 'aetheria-cyber' || value.is_cyber === 1 || value.is_cyber === true ? 'cyber'
    : agent === 'aetheria-coder' ? 'coder' : agent === 'aetheria-computer' ? 'computer'
      : agent === 'creation-workflow' || agent === 'aetheria-creation' ? 'creation' : null;
  const localCoder = workspace === 'coder' && record(metadata?.snapshot)?.execution_target === 'local';
  return { workspace, localCoder, project: text(metadata?.project_name) || null };
}

function date(value: unknown) {
  const result = typeof value === 'number' ? new Date(value * 1000)
    : typeof value === 'string' && value.trim() ? new Date(value) : null;
  return result && Number.isFinite(result.getTime()) ? result : null;
}

function parseSession(value: unknown): HistorySession {
  const item = record(value);
  const id = text(item?.session_id);
  if (!item || !id) throw new Error('Could not read a saved conversation.');

  return {
    id,
    title: text(item.session_title) || `Session ${id.slice(0, 8)}…`,
    createdAt: date(item.created_at),
    pinned: Boolean(item.pinned_at),
    archived: Boolean(item.archived_at),
    hasAttachments: item.has_attachments === true,
    ...workspaceInfo(item),
  };
}

export function parseHistoryPage(value: unknown): HistoryPage {
  const payload = record(value);
  if (!payload || !Array.isArray(payload.sessions)
    || (payload.next_cursor !== null && typeof payload.next_cursor !== 'string')) {
    throw new Error('Could not read your conversation list.');
  }
  return { sessions: payload.sessions.map(parseSession), nextCursor: payload.next_cursor };
}

export function historyDate(value: Date | null) {
  if (!value) return '';
  const now = new Date();
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round((day(now) - day(value)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days > 1 && days < 7) return `${days} days ago`;
  return value.toLocaleDateString();
}

export function parseHistoryTranscript(value: unknown): HistoryTranscript {
  const payload = record(value);
  const runs = payload?.runs ?? record(payload?.memory)?.runs ?? [];
  if (!payload || !Array.isArray(runs)) throw new Error('Could not read this conversation.');
  const cursor = payload.before_turn;
  if (cursor != null && (typeof cursor !== 'number' || !Number.isSafeInteger(cursor) || cursor < 1)) {
    throw new Error('Could not read the earlier message position.');
  }
  const beforeTurn = cursor ?? null;
  const turns = runs.flatMap((value, position): HistoryTurn[] => {
    const run = record(value);
    if (!run || run.parent_run_id) return [];
    const question = savedQuestion(run);
    const answer = markdown(run.content) || markdown(run.assistant_response);
    const recorded = readActivity(record(run.metadata)?.activity_events);
    const activity = recorded.length ? recorded : readActivity(run.events);
    const outcome = turnOutcome(run.outcome, run.failure);
    if (!question && !answer && activity.length === 0 && !outcome.error) return [];
    return [{ id: text(run.run_id) || `turn-${(beforeTurn ?? 0) + position}`, question, answer, activity, ...outcome }];
  });
  const first = record(runs[0]);
  const source = record(record(payload.metadata)?.delegation) ?? record(first?.delegation);
  const parent = text(source?.parent_session_id);
  const status = record(first?.delegation) && text(first?.status).toUpperCase();
  return {
    title: text(payload.session_title) || null, beforeTurn, turns, ...workspaceInfo(payload, first),
    parentId: /^[\w-]{1,128}$/.test(parent) && parent !== payload.session_id ? parent : undefined,
    pending: status === 'RUNNING' || status === 'PAUSED' ? status : undefined,
  };
}

function webLink(label: string, value: unknown) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return [];
  try {
    const url = new URL(value);
    return !url.username && !url.password ? [{ label, href: url.href }] : [];
  } catch {
    return [];
  }
}

export function parseHistoryFiles(value: unknown): HistoryFile[] {
  const response = record(value);
  if (response?.error || response?.ok === false || response?.success === false) throw new Error('Unable to load conversation content.');
  const content = response?.content;
  if (!Array.isArray(content)) throw new Error('Could not read this conversation’s files.');
  return content.flatMap((value): HistoryFile[] => {
    const item = record(value);
    const type = text(item?.content_type);
    const id = text(item?.reference_id);
    if (!item || !id || !['artifact', 'execution', 'upload'].includes(type)) return [];
    const metadata = record(item.metadata);
    const name = text(metadata?.filename) || text(metadata?.file_name) || text(metadata?.command)
      || text(metadata?.file_path).split('/').at(-1)
      || (type === 'execution' ? 'Terminal output' : 'Attached file');
    const links = [
      ...webLink('Open file', item.download_url ?? item.signed_url),
      ...webLink('Standard output', item.stdout_url),
      ...webLink('Standard error', item.stderr_url),
    ];
    return [{ id: `${type}-${id}`, name, links,
      messageId: text(item.message_id), generated: metadata?.is_generated === true,
      deferredId: item.links_deferred === true ? text(item.id) : undefined,
      computerOutput: metadata?.kind === 'computer_tool_output', mimeType: text(metadata?.mime_type), ...(type === 'artifact' ? { artifactId: id } : {}) }];
  });
}

export function historyError(error: unknown, fallback: string) {
  return error instanceof Error && error.message && !(error instanceof TypeError)
    ? error.message : fallback;
}
