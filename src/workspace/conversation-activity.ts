import { isRecord } from '../onboarding/model';
import { parseToolOutput, readToolPreview, type ToolPreview } from './tool-preview';

const workerStates = new Map([
  ['completed', 'Completed'], ['failed', 'Failed'], ['paused', 'Waiting for input'],
  ['cancelled', 'Stopped'], ['timed_out', 'Timed out'], ['interrupted', 'Interrupted'],
]);

export type ActivityEntry =
  | { kind: 'worker'; scope: string; owner: string; status: string; report: string; task: string }
  | { kind: 'terminal'; owner: string; scope: string; execution: string; command: string; text: string; exit?: number }
  | { kind: 'reasoning' | 'log'; owner: string; scope: string; text: string }
  | { kind: 'tool'; owner: string; scope: string; invocation: string; name: string; action?: 'click' | 'scroll' | 'navigate'; status: 'running' | 'completed' | 'failed'; preview?: ToolPreview };

function activityText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function appendActivity(entries: ActivityEntry[], event: Record<string, unknown>, channel: string, owner: string, scope: string, reasoning: string): ActivityEntry[] {
  if (channel.startsWith('sandbox-command-')) {
    const execution = activityText(event.execution_id);
    if (!execution) return entries;
    const index = entries.findIndex(entry => entry.kind === 'terminal' && entry.execution === execution && entry.scope === scope);
    const previous = entries[index];
    if (channel === 'sandbox-command-started') {
      if (previous) return entries;
      return [...entries, { kind: 'terminal', owner, scope, execution, command: activityText(event.command).slice(0, 2048), text: '' }];
    }
    if (previous?.kind !== 'terminal' || previous.exit !== undefined) return entries;
    const exit = channel === 'sandbox-command-finished' && typeof event.exit_code === 'number' ? event.exit_code : undefined;
    const streams = exit === undefined ? [activityText(event.tail)] : [activityText(event.stdout), activityText(event.stderr)];
    const parts = streams.filter(Boolean);
    const limit = Math.floor(8192 / Math.max(parts.length, 1));
    const text = parts.map(part => part.length > limit ? '[Earlier output truncated]\n' + part.slice(32 - limit) : part).join('\n');
    if (!text && exit === undefined) return entries;
    const updated = entries.slice();
    updated[index] = { ...previous, text: text || previous.text, exit };
    return updated;
  }
  const type = activityText(event.step_type) || activityText(event.type) || activityText(event.event) || channel;
  if (scope && /^(worker|delegation)_(start|end)$/.test(type)) {
    const index = entries.findIndex(entry => entry.kind === 'worker' && entry.scope === scope);
    if (index >= 0 && type.endsWith('_start')) return entries;
    const status = type === 'worker_end' ? workerStates.get(activityText(event.worker_status)) ?? 'Ended'
      : type === 'delegation_end' ? (event.success === false ? 'Failed' : 'Completed') : 'Working';
    const role = activityText(event.worker_role) || activityText(event.delegated_agent) || entries[index]?.owner || owner;
    const previous = entries[index];
    const task = activityText(event.task_description) || (previous?.kind === 'worker' ? previous.task : '');
    const report = activityText(event.worker_result) || (status === 'Failed' ? activityText(event.error) : '');
    const worker: ActivityEntry = { kind: 'worker', scope, owner: role, status, report, task };
    if (index < 0) return [...entries, worker];
    const updated = entries.slice();
    updated[index] = worker;
    return updated;
  }
  const tool = isRecord(event.tool) ? event.tool : undefined;
  let name = activityText(event.name) || activityText(tool?.tool_name) || activityText(event.tool_name);
  const started = type === 'tool_start' || /^(?:Team)?ToolCallStarted$/.test(type);
  const ended = type === 'tool_end' || /^(?:Team)?ToolCallCompleted$/.test(type);
  const call = activityText(event.tool_call_id) || activityText(tool?.tool_call_id);
  const invocation = activityText(event.invocation_id) || (call ? JSON.stringify([scope, owner, call]) : '');

  if (channel === 'computer_tool_result_preview') {
    if (!invocation) return entries;
    const preview = readToolPreview(name, undefined, event.metadata, false);
    return preview ? entries.map(entry => entry.kind === 'tool' && entry.scope === scope && entry.invocation === invocation && entry.status !== 'failed' ? { ...entry, preview } : entry) : entries;
  }

  if (name && (started || ended)) {
    let args = parseToolOutput(tool?.tool_args);
    let output = ended ? parseToolOutput(tool?.tool_output ?? tool?.result) : undefined;
    if (name === 'arsenal_execute') {
      if (!isRecord(args) || typeof args.capability !== 'string') return entries;
      const match = /^[a-z][a-z0-9_]*\.([a-z][a-z0-9_]*)$/.exec(args.capability);
      if (!match) return entries;
      name = match[1];
      args = args.arguments;
      if (isRecord(output) && typeof output.data === 'string' && Object.hasOwn(output, 'next_offset')
        && !output.error && output.ok !== false && output.success !== false && !output.metadata && !output.status) {
        output = parseToolOutput(output.data);
      }
    }
    const index = entries.findIndex(entry => entry.kind === 'tool' && (invocation
      ? entry.scope === scope && entry.invocation === invocation
      : ended && entry.status === 'running' && entry.name === name && entry.owner === owner && entry.scope === scope));
    if (started && index >= 0) return entries;
    const failed = Boolean(tool?.tool_call_error) || (isRecord(output) && (
      output.ok === false || output.success === false || Boolean(output.error)
      || ['error', 'failed', 'cancelled', 'denied'].includes(activityText(output.status))
    ));
    const previous = entries[index];
    const action = /browser|computer/i.test(name) && isRecord(args) ? activityText(args.action).toLowerCase() : '';
    const entry: ActivityEntry = {
      ...(/^(click|right_click|double_click)$/.test(action) ? { action: 'click' }
        : /^scroll(_up|_down)?$/.test(action) ? { action: 'scroll' }
        : /^(navigate|open_url|goto)$/.test(action) ? { action: 'navigate' } : {}),
      kind: 'tool', owner, scope, name, invocation,
      preview: (ended ? readToolPreview(name, output, tool?.metadata, failed, args) : undefined)
        ?? (!failed && previous?.kind === 'tool' ? previous.preview : undefined),
      status: failed ? 'failed' : ended ? 'completed' : 'running',
    };
    if (index < 0) return [...entries, entry];
    const updated = entries.slice();
    updated[index] = entry;
    return updated;
  }

  const log = ((event.is_log || (scope && /^(response|RunContent|TeamRunContent)$/.test(channel))) && activityText(event.content))
    || (channel === 'agent_step' && type === 'agent_step' && activityText(event.step)) || '';
  let updated = entries;
  for (const [kind, chunk] of [['reasoning', reasoning], ['log', log]] as const) {
    if (!chunk) continue;
    const previous = updated.at(-1);
    if (previous?.kind === kind && previous.owner === owner && previous.scope === scope) {
      updated = [...updated.slice(0, -1), { ...previous, text: previous.text + chunk }];
    } else if (kind === 'reasoning' || chunk.trim()) {
      updated = [...updated, { kind, owner, scope, text: chunk }];
    }
  }
  return updated;
}

export function createActivityStream() {
  const scopes = new Set<string>();
  const seen = new Set<string>();
  const nativeRuns = new Map<string, { streamed: boolean; step: string }>();
  const legacyResponses = new Map<string, string>();
  let legacyStep: { key: string; text: string; before: ActivityEntry[] } | undefined;
  let entries: ActivityEntry[] = [];

  function append(event: Record<string, unknown>) {
    const id = activityText(event.event_id);
    if (id && seen.has(id)) return;
    if (id) seen.add(id);

    const channel = activityText(event.channel) || activityText(event.type) || activityText(event.event);
    const owner = activityText(event.agent_name) || activityText(event.team_name) || activityText(event.delegated_agent) || 'Assistant';
    const scope = activityText(event.worker_run_id) || activityText(event.delegation_id);
    // Recovery can begin with a scoped tool or log after the start frame.
    if (scope && !scopes.has(scope) && (event.worker_role || event.delegated_agent)) {
      scopes.add(scope);
      const kind = activityText(event.step_type) || activityText(event.type) || channel;
      if (!/^(worker|delegation)_(start|end)$/.test(kind)) {
        const type = event.worker_run_id ? 'worker_start' : 'delegation_start';
        entries = appendActivity(entries, { ...event, step_type: type }, 'agent_step', owner, scope, '');
      }
    }
    const previousLegacyStep = legacyStep;
    legacyStep = undefined;
    let reasoning = '';
    if (channel === 'reasoning_step' || channel === 'reasoning-step') {
      reasoning = activityText(event.step) || activityText(event.reasoning_content) || activityText(event.content)
        || activityText(event.content_for_reasoning) || activityText(event.reasoning_step);
      if (!id && reasoning) legacyStep = { key: JSON.stringify([owner, scope]), text: reasoning, before: entries };
    } else if ((channel === 'response' || channel === 'plan_response') && event.reasoning_emitted !== true) {
      reasoning = activityText(event.reasoning_content);
      if (!id && channel === 'response' && event.reasoning_emitted === undefined && reasoning) {
        const key = JSON.stringify([owner, scope]);
        const previous = legacyResponses.get(key);
        // Older servers emit the step immediately before the original response delta. The step may have lost its prefix.
        if (previousLegacyStep?.key === key && (reasoning === previousLegacyStep.text
          || (previous && reasoning === previous + previousLegacyStep.text))) {
          entries = previousLegacyStep.before;
        }
        legacyResponses.set(key, reasoning);
      }
    } else if (/^(?:Team)?(?:RunContent|ReasoningContentDelta|ReasoningStep|RunCompleted)$/.test(channel)) {
      const step = /ReasoningStep$/.test(channel);
      const content = activityText(event.reasoning_content);
      const snapshot = step && Boolean(content);
      const text = content || (step && (activityText(event.step) || activityText(event.reasoning_step)
        || activityText(event.content_for_reasoning) || activityText(event.content))) || '';
      if (text) {
        const key = JSON.stringify([activityText(event.run_id), owner, scope]);
        const state = nativeRuns.get(key) ?? { streamed: false, step: '' };
        if (!/RunCompleted$/.test(channel) || !state.streamed) {
          reasoning = snapshot && text.startsWith(state.step) ? text.slice(state.step.length) : text;
          nativeRuns.set(key, { streamed: state.streamed || Boolean(reasoning), step: snapshot ? text : state.step });
        }
      }
    }
    entries = appendActivity(entries, event, channel, owner, scope, reasoning);
    return entries;
  }

  return { append };
}

export function readActivity(events: unknown): ActivityEntry[] {
  if (!Array.isArray(events)) return [];
  const ordered = events.filter(isRecord);
  if (ordered.every(event => typeof event.sequence === 'number' && Number.isFinite(event.sequence))) {
    ordered.sort((a, b) => Number(a.sequence) - Number(b.sequence));
  }
  const stream = createActivityStream();
  let entries: ActivityEntry[] = [];
  for (const event of ordered) {
    entries = stream.append(event) ?? entries;
  }
  return entries;
}
