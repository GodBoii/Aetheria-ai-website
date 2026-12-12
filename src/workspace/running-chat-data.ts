import { isRecord } from '../onboarding/model';
import { readActivity } from './conversation-activity';

export function turnOutcome(status: unknown, failure: unknown) {
  if (status === 'cancelled') return { error: 'Response stopped.', retryable: false };
  if (status === 'expired') return { error: 'The request for input expired.', retryable: false };
  if (status !== 'failed') return {};
  const detail = isRecord(failure) ? failure : {};
  let error = 'Please try again in a moment.';
  switch (detail.code) {
    case 'provider_rate_limited':
      error = typeof detail.retryAfterSeconds === 'number' && detail.retryAfterSeconds > 0
        ? `The provider is busy. Try again in ${Math.ceil(detail.retryAfterSeconds)} seconds.`
        : 'The provider is busy. Try again shortly.';
      break;
    case 'provider_timeout': error = 'The provider timed out. Try again shortly.'; break;
    case 'worker_interrupted': error = 'The response was interrupted. Check completed actions before retrying.'; break;
    case 'import_unavailable': error = 'Video import failed. Attach the recording instead.'; break;
    case 'invalid_media_range': error = 'The edit exceeds the source duration. Adjust the timestamps.'; break;
    case 'video_input_unavailable': error = 'The provider could not process the video. Try a different input.'; break;
    case 'provider_payment_required': error = 'The provider declined this request due to a billing limit.'; break;
  }
  return { error, retryable: detail.retryable !== false };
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
    activity: Array.isArray(value.events) ? readActivity(value.events) : undefined,
    requests: Array.isArray(value.requests) ? value.requests.filter(isRecord) : [],
    truncated: value.truncated === true,
  };
}
