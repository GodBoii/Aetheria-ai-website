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

interface Activity {
  id: string;
  label: string;
  text: string;
}

interface HistoryTurn {
  id: string;
  question: string;
  answer: string;
  activity: Activity[];
}

export interface HistoryTranscript {
  title: string | null;
  workspace: HistorySession['workspace'];
  project: HistorySession['project'];
  turns: HistoryTurn[];
}

export interface HistoryFile {
  id: string;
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

function parseActivity(events: unknown): Activity[] {
  if (!Array.isArray(events)) return [];

  const reasoning = new Map<string, string>();
  const tools = new Map<string, Activity>();
  const pendingTools = new Map<string, string[]>();
  for (const event of events) {
    const row = record(event);
    if (!row) continue;
    const kind = text(row.event) || text(row.type);
    const label = text(row.agent_name) || text(row.delegated_agent) || text(row.team_name) || 'Assistant';
    const raw = typeof row.reasoning_content === 'string' ? row.reasoning_content
      : kind === 'reasoning_step' && typeof row.step === 'string' ? row.step : '';
    const chunk = raw.replace(/<\/?(?:reasoning|think)>/gi, '').replace(/\r\n?/g, '\n');
    if (chunk.trim()) {
      const previous = reasoning.get(label) ?? '';
      if (chunk.startsWith(previous)) reasoning.set(label, chunk);
      else if (!previous.endsWith(chunk)) reasoning.set(label, previous + chunk);
    }

    const tool = record(row.tool);
    const toolName = text(tool?.tool_name);
    if (toolName && /ToolCall(?:Started|Completed)$/.test(kind)) {
      const reportedId = text(tool?.tool_call_id) || text(row.tool_call_id);
      const fallbackId = `${toolName}-${tools.size}`;
      const pending = pendingTools.get(toolName) ?? [];
      const started = kind.endsWith('Started');
      const id = reportedId || (started ? fallbackId : pending.shift() ?? fallbackId);
      if (!reportedId) {
        if (started) pending.push(id);
        pendingTools.set(toolName, pending);
      }
      tools.set(id, {
        id: `tool-${id}`,
        label: toolName.replaceAll('_', ' '),
        text: typeof tool?.result === 'string' ? tool.result : '',
      });
    }
  }
  return [
    ...Array.from(reasoning, ([label, value]) => ({ id: `reasoning-${label}`, label, text: value })),
    ...tools.values(),
  ];
}

export function parseHistoryTranscript(value: unknown): HistoryTranscript {
  const payload = record(value);
  const runs = payload?.runs ?? record(payload?.memory)?.runs ?? [];
  if (!payload || !Array.isArray(runs)) throw new Error('Could not read this conversation.');
  const turns = runs.flatMap((value, position): HistoryTurn[] => {
    const run = record(value);
    if (!run || run.parent_run_id) return [];
    const raw = markdown(record(run.input)?.input_content) || markdown(run.user_message);
    const marker = 'Current message:';
    const positionOfMessage = raw.lastIndexOf(marker);
    const question = positionOfMessage < 0 ? raw : raw.slice(positionOfMessage + marker.length).trim();
    const answer = markdown(run.content) || markdown(run.assistant_response);
    const activity = parseActivity(run.events);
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
      || (type === 'execution' ? 'Terminal output' : 'Attached file');
    const links = [
      ...webLink('Open file', item.download_url ?? item.signed_url),
      ...webLink('Standard output', item.stdout_url),
      ...webLink('Standard error', item.stderr_url),
    ];
    return [{ id: `${type}-${id}`, name, links }];
  });
}

export function historyError(error: unknown, fallback: string) {
  return error instanceof Error && error.message && !(error instanceof TypeError)
    ? error.message : fallback;
}
