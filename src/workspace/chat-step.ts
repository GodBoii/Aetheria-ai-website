import { createContext } from 'react';
import { isRecord } from '../onboarding/model';

// Only display predefined activity labels. Never put arguments, outputs or reasoning text in the sidebar.
export function chatStep(event: Record<string, unknown>, channel = event.channel) {
  const kind = String(event.step_type || event.type || event.event || channel);
  if (channel === 'browser_screenshot' || channel === 'computer_tool_result_preview') return 'looking';
  if (channel === 'sandbox-command-finished') return 'reviewing';
  if (channel === 'sandbox-command-started' || channel === 'sandbox-command-update') return 'command';
  if (['tool_start', 'ToolCallStarted', 'TeamToolCallStarted'].includes(kind)) {
    const name = String((isRecord(event.tool) && event.tool.tool_name) || event.name || event.tool_name || '').toLowerCase();
    if (/web_search|search_web|deepsearch|search_internet/.test(name)) return 'searching';
    if (/screenshot|observe_screen|screen_capture|look_at_screen/.test(name)) return 'looking';
    if (/browser|open_url|fetch_url|read_web/.test(name)) return 'browsing';
    if (/search_files|find_files|grep|list_directory/.test(name)) return 'finding';
    if (/read_file|get_file_content|view_file/.test(name)) return 'reading';
    if (/edit_file|write_file|create_file|apply_patch/.test(name)) return 'editing';
    if (/run_tests|pytest/.test(name)) return 'testing';
    if (/command|shell|terminal|execute_code/.test(name)) return 'command';
    return 'working';
  }
  if (['tool_end', 'ToolCallCompleted', 'TeamToolCallCompleted', 'worker_end', 'delegation_end'].includes(kind)) return 'reviewing';
  if (channel === 'plan-response' || channel === 'plan_response') return 'planning';
  if (channel === 'reasoning-step' || channel === 'reasoning_step' || event.reasoning_content
    || ['ReasoningStep', 'TeamReasoningStep', 'worker_start', 'delegation_start'].includes(kind)) return 'thinking';
  if (event.content && !event.is_log && !event.delegation_id && !event.worker_run_id
    && ['chat-response', 'response', 'RunContent', 'TeamRunContent'].includes(String(channel || kind))) return 'writing';
}

export type ChatStep = NonNullable<ReturnType<typeof chatStep>>;
type ReportStep = (conversationId: string, messageId: string, step: ChatStep | undefined) => void;
export const ReportChatStep = createContext<ReportStep>(() => {});

export function latestChatStep(events: unknown) {
  if (!Array.isArray(events)) return;
  let latest: ChatStep | undefined;
  let sequence = -Infinity;
  for (const event of events) {
    if (!isRecord(event)) continue;
    const step = chatStep(event);
    if (!step || (typeof event.sequence === 'number' && event.sequence < sequence)) continue;
    latest = step;
    if (typeof event.sequence === 'number') sequence = event.sequence;
  }
  return latest;
}
