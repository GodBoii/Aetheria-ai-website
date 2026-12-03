import { isRecord } from '../onboarding/model';

export type ActivityEntry =
  | { kind: 'reasoning' | 'log'; owner: string; scope: string; text: string }
  | { kind: 'tool'; owner: string; scope: string; invocation: string; name: string; status: 'running' | 'completed' | 'failed'; result: string };

function activityText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function appendActivity(entries: ActivityEntry[], event: Record<string, unknown>): ActivityEntry[] {
  const channel = activityText(event.channel) || activityText(event.type) || activityText(event.event);
  const type = activityText(event.step_type) || activityText(event.type) || activityText(event.event) || channel;
  const owner = activityText(event.agent_name) || activityText(event.team_name) || activityText(event.delegated_agent) || 'Assistant';
  const scope = activityText(event.delegation_id);
  const tool = isRecord(event.tool) ? event.tool : undefined;
  const name = activityText(event.name) || activityText(tool?.tool_name) || activityText(event.tool_name);
  const started = type === 'tool_start' || /^(?:Team)?ToolCallStarted$/.test(type);
  const ended = type === 'tool_end' || /^(?:Team)?ToolCallCompleted$/.test(type);

  if (name && (started || ended)) {
    const call = activityText(event.tool_call_id) || activityText(tool?.tool_call_id);
    const invocation = activityText(event.invocation_id) || (call ? JSON.stringify([scope, owner, call]) : '');
    const index = entries.findIndex(entry => entry.kind === 'tool' && (invocation
      ? entry.invocation === invocation
      : ended && entry.status === 'running' && entry.name === name && entry.owner === owner && entry.scope === scope));
    if (started && index >= 0) return entries;
    const output = tool?.tool_output ?? tool?.result;
    const failed = Boolean(tool?.tool_call_error) || (isRecord(output) && output.ok === false);
    const result = typeof output === 'string' ? output
      : output != null ? JSON.stringify(output, null, 2) : activityText(tool?.tool_call_error);
    const entry: ActivityEntry = {
      kind: 'tool', owner, scope, name, invocation, result,
      status: failed ? 'failed' : ended ? 'completed' : 'running',
    };
    if (index < 0) return [...entries, entry];
    const updated = entries.slice();
    updated[index] = entry;
    return updated;
  }

  const step = /^(?:reasoning[_-]step|(?:Team)?ReasoningStep)$/.test(channel);
  const reasoning = (step && (activityText(event.step) || activityText(event.content)
    || activityText(event.content_for_reasoning) || activityText(event.reasoning_step)))
    || (!event.reasoning_emitted && activityText(event.reasoning_content)) || '';
  const log = ((event.is_log || (channel === 'response' && scope)) && activityText(event.content))
    || (channel === 'agent_step' && activityText(event.step)) || '';
  let updated = entries;
  for (const [kind, raw] of [['reasoning', reasoning], ['log', log]] as const) {
    if (!raw) continue;
    const chunk = kind === 'reasoning' ? raw.replace(/<\/?(?:think|reasoning)>/gi, '').replace(/\r\n?/g, '\n') : raw;
    if (!chunk) continue;
    const previous = updated.at(-1);
    if (previous?.kind === kind && previous.owner === owner && previous.scope === scope) {
      let text = previous.text + chunk;
      if (kind === 'reasoning') {
        if (chunk.startsWith(previous.text)) text = chunk;
        else if (!step && previous.text.endsWith(chunk)) continue;
      }
      updated = [...updated.slice(0, -1), { ...previous, text }];
    } else if (chunk.trim()) {
      updated = [...updated, { kind, owner, scope, text: chunk }];
    }
  }
  return updated;
}

export function readActivity(events: unknown): ActivityEntry[] {
  if (!Array.isArray(events)) return [];
  const ordered = events.filter(isRecord);
  if (ordered.every(event => typeof event.sequence === 'number' && Number.isFinite(event.sequence))) {
    ordered.sort((a, b) => Number(a.sequence) - Number(b.sequence));
  }
  const seen = new Set<string>();
  let entries: ActivityEntry[] = [];
  for (const event of ordered) {
    const id = activityText(event.event_id);
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    entries = appendActivity(entries, event);
  }
  return entries;
}
