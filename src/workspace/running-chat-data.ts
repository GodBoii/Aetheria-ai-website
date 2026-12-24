import { isRecord } from '../onboarding/model';
import { latestChatStep } from './chat-step';
import { readActivity } from './conversation-activity';

export function turnOutcome(status: unknown, failure: unknown) {
  if (status === 'cancelled') return { error: 'Response stopped.', retryable: false };
  if (status === 'expired') return { error: 'The request for input expired.', retryable: false };
  if (status !== 'failed') return {};
  const detail = isRecord(failure) ? failure : {};
  return { error: 'Something went wrong.', retryable: true,
    retryId: typeof detail.retryId === 'string' ? detail.retryId : undefined,
    retryPlan: detail.plan === true };
}

export type RunningChat = {
  conversationId: string;
  messageId: string;
  title: string;
  status: 'running' | 'waiting_for_input';
};

export function readRunningChats(value: unknown): RunningChat[] {
  if (!isRecord(value) || !Array.isArray(value.runs)) throw new Error('Could not read running chats.');
  const chats = new Map<string, RunningChat>();
  for (const row of value.runs) {
    if (!isRecord(row) || typeof row.conversationId !== 'string' || !row.conversationId
      || typeof row.messageId !== 'string' || !row.messageId
      || (row.status !== 'running' && row.status !== 'waiting_for_input')) continue;
    if (!chats.has(row.conversationId)) chats.set(row.conversationId, {
      conversationId: row.conversationId, messageId: row.messageId, status: row.status,
      title: typeof row.title === 'string' && row.title.trim() ? row.title : 'Running chat',
    });
  }
  return [...chats.values()];
}

export function readRunningChatView(value: unknown, chat: Pick<RunningChat, 'conversationId' | 'messageId'>) {
  if (!isRecord(value) || value.conversationId !== chat.conversationId || value.messageId !== chat.messageId) {
    throw new Error('Could not read the running response.');
  }
  const status = value.status;
  if (status !== 'running' && status !== 'waiting_for_input' && status !== 'completed'
    && status !== 'cancelled' && status !== 'failed' && status !== 'expired') {
    throw new Error('Could not read the response status.');
  }
  return {
    status,
    ...turnOutcome(status, value.failure),
    sequence: typeof value.sequence === 'number' ? value.sequence : undefined,
    runId: typeof value.runId === 'string' ? value.runId : undefined,
    prompt: typeof value.prompt === 'string' ? value.prompt : undefined,
    answer: typeof value.content === 'string' ? value.content : undefined,
    step: latestChatStep(value.events),
    activity: Array.isArray(value.events) ? readActivity(value.events) : undefined,
    requests: Array.isArray(value.requests) ? value.requests.filter(isRecord) : [],
    truncated: value.truncated === true,
  };
}
