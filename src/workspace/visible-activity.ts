import { chatStep, type ChatStep } from './chat-step';
import type { ActivityEntry } from './conversation-activity';
import type { ToolPreview } from './tool-preview';

type Command = Extract<ActivityEntry, { kind: 'terminal' }>;
type Worker = Extract<ActivityEntry, { kind: 'worker' }>;
export type ActivityRow = { key: number } & (
  | (Worker & { children: ActivityRow[]; action?: string })
  | { kind: 'commands'; commands: Command[]; scope: string; owner: string }
  | { kind: 'tool'; preview: ToolPreview; scope: string; owner: string; name: string }
  | Extract<ActivityEntry, { kind: 'reasoning' | 'log' }>
);

function merge(first: ToolPreview, next: ToolPreview): ToolPreview | undefined {
  if (first.kind === 'search' && next.kind === 'search') {
    return { kind: 'search', links: [...new Set([...first.links, ...next.links])] };
  }
  if (first.kind === 'results' && next.kind === 'results' && first.group === next.group && first.group !== 'mail-actions') {
    const rows = new Map([...first.rows, ...next.rows].map(row => [row.href || JSON.stringify([row.title, row.detail]), row]));
    return { ...first, rows: [...rows.values()].slice(0, 80) };
  }
  if (next.kind === 'summary' && next.sheetId) {
    if (first.kind === 'summary' && first.sheetId === next.sheetId) {
      return { kind: 'sheets', id: next.sheetId, previews: [first, next] };
    }
    if (first.kind === 'sheets' && first.id === next.sheetId) {
      return { ...first, previews: [...first.previews, next].slice(-10) };
    }
  }
}

export function resultLabel(name: string, preview: ToolPreview) {
  switch (preview.kind) {
    case 'search': return 'Searched the web';
    case 'results': return preview.title + (preview.rows.length > 1 ? ' · ' + preview.rows.length : '');
    case 'presentation': return name === 'revise_presentation' ? 'Revised presentation' : 'Created presentation';
    case 'sheets': return 'Spreadsheet activity · ' + preview.previews.length + ' results';
    case 'image': return preview.title;
    case 'summary': return preview.title || name.replaceAll('_', ' ');
  }
}

const actions: Partial<Record<ChatStep, string>> = {
  searching: 'Searching', looking: 'Viewing screen', browsing: 'Browsing',
  finding: 'Searching files', reading: 'Reading file', editing: 'Editing file',
  testing: 'Running tests', command: 'Running a command', reviewing: 'Analyzing',
  working: 'Working',
};

function toolAction(entry: Extract<ActivityEntry, { kind: 'tool' }>) {
  if (entry.status !== 'running') return 'Analyzing';
  const name = entry.name.toLowerCase();
  if (entry.action === 'click' || name.includes('click')) return 'Clicking';
  if (entry.action === 'scroll' || name.includes('scroll')) return 'Scrolling';
  if (entry.action === 'navigate' || /open_url|open_new_tab|visit_site|navigate|fetch_url|read_web|import_reference_video/.test(name)) return 'Visiting site';
  if (/analy[sz]e|inspect_|review_|view_source/.test(name)) return 'Analyzing';
  if (/read_source_data|read_video_skill|read_timeline|read_video_plan/.test(name)) return 'Reading file';
  if (name.includes('export_video')) return 'Exporting';
  if (/render_|preview_video|create_blender_shot|create_studio_shot/.test(name)) return 'Rendering';
  if (/compose_|patch_timeline|patch_composition|replace_scene|cut_transcript/.test(name)) return 'Composing';
  if (/generate_(image|video)|create_image/.test(name)) return 'Generating';
  if (name.includes('transcribe')) return 'Transcribing';
  if (name === 'plan_video') return 'Planning';
  if (name === 'get_current_view') return 'Viewing screen';
  const step = chatStep({ type: 'tool_start', name });
  return actions[step ?? 'working'] ?? 'Working';
}

export function visibleActivity(entries: ActivityEntry[]) {
  const rows: ActivityRow[] = [];
  const workers = new Map<string, ActivityRow[]>();
  const latest = new Map<string, string>();
  const agents = new Set<string>();
  let thoughts = 0;
  let tools = 0;
  for (const entry of entries) {
    if (!entry.scope) continue;
    if (entry.kind === 'worker') workers.set(entry.scope, []);
    if (entry.kind === 'tool') latest.set(entry.scope, toolAction(entry));
    if (entry.kind === 'terminal') latest.set(entry.scope, entry.exit === undefined ? 'Running a command' : 'Analyzing');
  }
  entries.forEach((entry, key) => {
    const { owner, scope } = entry;
    const bucket = workers.get(scope) ?? rows;
    const previous = bucket.at(-1);
    const adjacent = previous?.scope === scope && previous.owner === owner;
    if (entry.kind === 'worker') {
      rows.push({ ...entry, key, children: bucket, action: latest.get(scope) });
    } else if (entry.kind === 'tool') {
      const preview = entry.preview;
      if (!preview || entry.status === 'failed') return;
      if (adjacent && previous.kind === 'tool') {
        const combined = merge(previous.preview, preview);
        if (combined) {
          previous.preview = combined;
          return;
        }
      }
      bucket.push({ ...entry, key, preview });
      tools++;
    } else if (entry.kind === 'terminal') {
      if (adjacent && previous.kind === 'commands') previous.commands.push(entry);
      else bucket.push({ kind: 'commands', owner, scope, key, commands: [entry] });
    } else {
      const text = entry.kind === 'reasoning' ? entry.text.replace(/<\/?(?:think|reasoning)>/gi, '').replace(/\r\n?/g, '\n') : entry.text;
      if (!text.trim()) return;
      bucket.push({ ...entry, key, text });
      if (entry.kind === 'reasoning') thoughts++;
    }
    agents.add(scope || owner);
  });
  return { rows, thoughts, tools, agents: agents.size };
}
