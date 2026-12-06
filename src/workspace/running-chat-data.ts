import { isRecord } from '../onboarding/model';
import { readActivity } from './conversation-activity';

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

export function readRunningChatView(value: unknown, chat: RunningChat) {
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
    runId: typeof value.runId === 'string' ? value.runId : undefined,
    prompt: typeof value.prompt === 'string' ? value.prompt : undefined,
    answer: typeof value.content === 'string' ? value.content : undefined,
    activity: Array.isArray(value.events) ? readActivity(value.events) : undefined,
    requests: Array.isArray(value.requests) ? value.requests.filter(isRecord) : [],
    truncated: value.truncated === true,
  };
}
