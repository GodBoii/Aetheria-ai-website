import { readActivity, type ActivityEntry } from '../workspace/conversation-activity';

export interface HistorySession {
  id: string;
  title: string;
  createdAt: Date | null;
  workspace: 'coder' | 'computer' | null;
  project: string | null;
  hasAttachments: boolean;
}

export interface HistoryPage {
  sessions: HistorySession[];
  nextCursor: string | null;
}

interface HistoryTurn {
  id: string;
  question: string;
  answer: string;
  activity: ActivityEntry[];
}

export interface HistoryTranscript {
  title: string | null;
  workspace: HistorySession['workspace'];
  project: HistorySession['project'];
  turns: HistoryTurn[];
}

export interface HistoryFile {
  id: string;
  artifactId?: string;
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
  const stored = markdown(run.user_message) || markdown(record(run.input)?.input_content);
  let question = stored;

  // The runner stores its model prompt on older runs. Only interpret headings inside a known envelope.
  if (/^(?:\*\*)?(?:ACCOUNT RESPONSE PREFERENCE:|CONTEXT FROM PREVIOUS CHATS:|SANDBOX WORKSPACE CONTEXT\r?\n)/.test(stored)) {
    const boundary = /\r?\n\r?\n(?:\*\*CURRENT QUESTION:\*\*|CURRENT QUESTION:)[ \t]*(?:\r?\n)?/.exec(stored);
    if (boundary) question = stored.slice(boundary.index + boundary[0].length);
  } else if (/^(?:Previous conversation context:|PREVIOUS CONVERSATION \(Recovered after error\):)\r?\n/.test(stored)) {
    const boundary = /\r?\n\r?\nCurrent message:[ \t]*(?:\r?\n)?/i.exec(stored);
    if (boundary) question = stored.slice(boundary.index + boundary[0].length);
  }

  if (question.startsWith('ATTACHED TEXT FILES:')) {
    const boundary = /\]\r?\n\r?\nUSER INPUT MESSAGE:\r?\n/.exec(question);
    if (boundary) {
      question = question.slice(boundary.index + boundary[0].length);
      if (question.trim() === '(No additional user input message provided.)') return '';
    }
  }
  return question;
}

function workspaceInfo(value: Record<string, unknown>): Pick<HistorySession, 'workspace' | 'project'> {
  const metadata = record(value.workspace_metadata);
  const kind = text(metadata?.workspace_kind);
  const agent = text(value.agent_id).toLowerCase();
  const workspace = kind === 'coder' || kind === 'computer' ? kind
    : agent === 'aetheria-coder' ? 'coder' : agent === 'aetheria-computer' ? 'computer' : null;
  return { workspace, project: text(metadata?.project_name) || null };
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
  const turns = runs.flatMap((value, position): HistoryTurn[] => {
    const run = record(value);
    if (!run || run.parent_run_id) return [];
    const question = savedQuestion(run);
    const answer = markdown(run.content) || markdown(run.assistant_response);
    const recorded = readActivity(record(run.metadata)?.activity_events);
    const activity = recorded.length ? recorded : readActivity(run.events);
    if (!question && !answer && activity.length === 0) return [];
    return [{ id: text(run.run_id) || `turn-${position}`, question, answer, activity }];
  });
  return { title: text(payload.session_title) || null, turns, ...workspaceInfo(payload) };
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
  const content = record(value)?.content;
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
    return [{ id: `${type}-${id}`, name, links, ...(type === 'artifact' ? { artifactId: id } : {}) }];
  });
}

export function historyError(error: unknown, fallback: string) {
  return error instanceof Error && error.message && !(error instanceof TypeError)
    ? error.message : fallback;
}
