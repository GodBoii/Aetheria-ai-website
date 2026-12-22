import { io } from 'socket.io-client';
import { backendUrl } from '../runtime-config';
import type { ApiRequest } from '../account-api';
import { supabase } from '../auth/session';
import { isRecord } from '../onboarding/model';
import { attachmentError, attachmentInfo, maxAttachments, readAttachmentText } from './attachment-files';

export interface ChatFile {
  name: string;
  type: string;
  isText: boolean;
  content?: string;
  path?: string;
}

export async function prepareMessageFiles(files: readonly File[], request: ApiRequest, signal: AbortSignal, ultra: boolean,
  uploaded = new WeakMap<File, ChatFile>()) {
  if (files.length > maxAttachments) throw new Error(`Attach up to ${maxAttachments} files.`);
  for (const file of files) {
    const error = attachmentError(file, ultra);
    if (error) throw new Error(error);
  }
  const attachments: ChatFile[] = [];
  const inline: ChatFile[] = [];
  for (const file of files) {
    const info = attachmentInfo(file);
    const { type } = info;
    if (info.kind === 'text') {
      const attachment = { name: file.name, type, content: await readAttachmentText(file), isText: true };
      (info.legacyText ? attachments : inline).push(attachment);
      signal.throwIfAborted();
      continue;
    }
    const existing = uploaded.get(file);
    if (existing) {
      attachments.push(existing);
      continue;
    }
    const upload = await request('/api/generate-upload-url', { method: 'POST', body: { fileName: file.name }, signal });
    if (!isRecord(upload) || typeof upload.signedURL !== 'string' || typeof upload.path !== 'string') {
      throw new Error(`Could not upload ${file.name}.`);
    }
    const target = new URL(upload.signedURL, backendUrl);
    if (target.protocol !== 'https:' || target.username || target.password) throw new Error('The upload address is invalid.');
    const transferred = await fetch(target, {
      method: 'PUT', body: file, headers: { 'Content-Type': type }, credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    });
    if (!transferred.ok) throw new Error(`Could not upload ${file.name}.`);
    const attachment = { name: file.name, type, path: upload.path, isText: false };
    uploaded.set(file, attachment);
    attachments.push(attachment);
  }
  return { attachments, inline };
}

const chats = new Map<string, ReturnType<typeof io>>();

export function watchWorkspace(conversationId: string, refresh: () => void, onOffline: (offline: boolean) => void) {
  const shared = chats.get(conversationId);
  const connection = shared ? { socket: shared } : createChatConnection(conversationId);
  const { socket } = connection;
  let disposed = false;
  function update(value: unknown) {
    if (isRecord(value) && value.conversationId === conversationId && value.filesChanged === true) refresh();
  }
  function connect() {
    onOffline(false);
    refresh();
  }
  function offline() {
    if (!disposed) onOffline(true);
  }
  socket.on('sandbox-command-update', update);
  socket.on('connect', connect);
  socket.on('connect_error', offline);
  socket.on('disconnect', offline);
  if ('start' in connection) void connection.start().catch(offline);
  return () => {
    disposed = true;
    socket.off('sandbox-command-update', update);
    socket.off('connect', connect);
    socket.off('connect_error', offline);
    socket.off('disconnect', offline);
    if ('dispose' in connection) connection.dispose();
  };
}

export function createChatConnection(conversationId: string) {
  let disposed = false;
  let owner: string | undefined;
  const socket = io(backendUrl, {
    autoConnect: false,
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    timeout: 20_000,
  });
  chats.set(conversationId, socket);
  socket.on('connect', () => {
    const auth = socket.auth;
    socket.emit('join_conversation', { conversationId, accessToken: typeof auth === 'object' ? auth.token : undefined });
  });
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (disposed) return;
    if (session && (!owner || owner === session.user.id)) socket.auth = { token: session.access_token };
    else {
      owner = undefined;
      socket.disconnect();
    }
  });

  async function start() {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session) throw new Error('Sign in to use the chat.');
    if (disposed) return;
    owner = data.session.user.id;
    socket.auth = { token: data.session.access_token };
    socket.connect();
  }

  async function send(event: 'send_message' | 'plan_request' | 'submit_user_answers',
    payload: Record<string, unknown>, signal?: AbortSignal, onEmit?: () => void) {
    if (!socket.connected) throw new Error('Waiting for the chat to reconnect. Try again in a moment.');
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (disposed || !data.session || data.session.user.id !== owner) throw new Error('Sign in to use the chat.');
    signal?.throwIfAborted();
    if (!socket.connected) throw new Error('The chat connection was interrupted. Try again.');
    const authenticated = { ...payload, accessToken: data.session.access_token, deviceType: 'web', supports_user_questions: true };
    const acknowledged = event === 'send_message' && !payload.type;
    const body = JSON.stringify(acknowledged ? { ...authenticated, supports_send_ack: true } : authenticated);
    // Socket.IO wraps the JSON string in another JSON array on the wire.
    if (new Blob([JSON.stringify([event, body])]).size > 10 * 1024 * 1024 - 1024) {
      throw new Error('This message is too large. Remove attachments or split it into smaller messages.');
    }
    if (!acknowledged) {
      socket.emit(event, event === 'submit_user_answers' ? authenticated : body);
      return;
    }
    onEmit?.();
    let receipt: unknown;
    try {
      receipt = await socket.timeout(15_000).emitWithAck(event, body);
    } catch {
      return 'uncertain';
    }
    if (disposed || owner !== data.session.user.id) throw new Error('The conversation closed.');
    if (!isRecord(receipt) || receipt.conversationId !== payload.conversationId ||
        receipt.messageId !== payload.id || typeof receipt.accepted !== 'boolean') return 'uncertain';
    if (!receipt.accepted) throw new Error(typeof receipt.message === 'string' ? receipt.message : 'The request was declined.');
    return receipt.replayed === true ? 'replayed' : 'accepted';
  }

  return {
    socket, start, send,
    dispose() {
      if (chats.get(conversationId) === socket) chats.delete(conversationId);
      disposed = true;
      subscription.unsubscribe();
      socket.removeAllListeners();
      socket.disconnect();
    },
  };
}
