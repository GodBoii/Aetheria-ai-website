import { version } from '../../package.json';
import { io } from 'socket.io-client';
import { backendUrl } from '../runtime-config';
import type { ApiRequest } from '../account-api';
import { supabase } from '../auth/session';
import { isRecord } from '../onboarding/model';
import { attachmentError, attachmentInfo, maxAttachments, readAttachmentText } from './attachment-files';

export class ChatRejection extends Error {
  readonly code?: string;
  readonly recoverable: boolean;
  readonly limitInfo?: Record<string, unknown>;

  constructor(receipt: Record<string, unknown>) {
    super(typeof receipt.message === 'string' ? receipt.message : 'The request was declined.');
    this.code = typeof receipt.code === 'string' ? receipt.code : undefined;
    this.recoverable = receipt.recoverable === true;
    this.limitInfo = isRecord(receipt.limit_info) ? receipt.limit_info : undefined;
  }
}

const lastHint = new WeakMap<ReturnType<typeof io>, number>();
function hint(socket: ReturnType<typeof io>) {
  const auth = socket.auth;
  if (!socket.connected || typeof auth !== 'object' || !auth.token) return;
  const now = Date.now();
  if (now - (lastHint.get(socket) ?? 0) < 60_000) return;
  lastHint.set(socket, now);
  socket.emit('prepare_chat', { token: auth.token });
}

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
  const pending = new AbortController();
  const transferSignal = AbortSignal.any([signal, pending.signal]);
  const results: { file: ChatFile; inline: boolean }[] = [];
  let next = 0;
  async function worker() {
    while (next < files.length) {
      transferSignal.throwIfAborted();
      const index = next++;
      const file = files[index];
      const info = attachmentInfo(file);
      const { type } = info;
      if (info.kind === 'text') {
        const content = await readAttachmentText(file);
        transferSignal.throwIfAborted();
        results[index] = { file: { name: file.name, type, content, isText: true }, inline: !info.legacyText };
        continue;
      }
      let attachment = uploaded.get(file);
      if (!attachment) {
        const upload = await request('/api/generate-upload-url', {
          method: 'POST', body: { fileName: file.name }, signal: transferSignal,
        });
        if (!isRecord(upload) || typeof upload.signedURL !== 'string' || typeof upload.path !== 'string') {
          throw new Error(`Could not upload ${file.name}.`);
        }
        const target = new URL(upload.signedURL, backendUrl);
        if (target.protocol !== 'https:' || target.username || target.password) throw new Error('The upload address is invalid.');
        const transferred = await fetch(target, {
          method: 'PUT', body: file, headers: { 'Content-Type': type }, credentials: 'omit',
          signal: AbortSignal.any([transferSignal, AbortSignal.timeout(120_000)]),
        });
        if (!transferred.ok) throw new Error(`Could not upload ${file.name}.`);
        transferSignal.throwIfAborted();
        attachment = { name: file.name, type, path: upload.path, isText: false };
        uploaded.set(file, attachment);
      }
      results[index] = { file: attachment, inline: false };
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(2, files.length) }, worker));
  } catch (error) {
    pending.abort();
    throw error;
  }
  const attachments = results.filter(item => !item.inline).map(item => item.file);
  const inline = results.filter(item => item.inline).map(item => item.file);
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

function newSocket() {
  return io(backendUrl, {
    autoConnect: false,
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    timeout: 20_000,
  });
}

// A spare never joins a room. One conversation takes exclusive ownership.
let spare: { socket: ReturnType<typeof io>; owner: string; release: () => void } | undefined;

export function prepareFirstChat(owner: string) {
  let disposed = false;
  const socket = newSocket();
  function release() {
    disposed = true;
    window.clearTimeout(timer);
    subscription.unsubscribe();
    if (spare?.socket === socket) spare = undefined;
  }
  function dispose() {
    if (disposed) return;
    release();
    socket.disconnect();
  }
  const timer = window.setTimeout(dispose, 60_000);
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (disposed) return;
    if (!session || session.user.id !== owner) dispose();
    else socket.auth = { token: session.access_token };
  });
  void supabase.auth.getSession().then(({ data, error }) => {
    if (disposed) return;
    if (error || data.session?.user.id !== owner || spare) return dispose();
    socket.auth = { token: data.session.access_token };
    lastHint.set(socket, Date.now());
    spare = { socket, owner, release };
    socket.connect();
  }).catch(dispose);
  return dispose;
}

export function createChatConnection(conversationId: string) {
  let disposed = false;
  const prepared = spare;
  prepared?.release();
  let owner: string | undefined = prepared?.owner;
  const socket = prepared?.socket ?? newSocket();
  chats.set(conversationId, socket);
  function join() {
    const auth = socket.auth;
    lastHint.set(socket, Date.now());
    socket.emit('join_conversation', { conversationId, accessToken: typeof auth === 'object' ? auth.token : undefined });
  }
  socket.on('connect', join);
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (disposed) return;
    if (session && (!owner || owner === session.user.id)) socket.auth = { token: session.access_token };
    else {
      owner = undefined;
      socket.disconnect();
    }
  });

  async function start() {
    if (prepared && socket.connected) {
      join();
      return true;
    }
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session) throw new Error('Sign in to use the chat.');
    if (disposed) return;
    if (prepared && prepared.owner !== data.session.user.id) throw new Error('The signed-in account changed.');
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
    const body = JSON.stringify(acknowledged ? { ...authenticated, supports_send_ack: true, supports_admission_progress: true, clientVersion: version } : authenticated);
    // Socket.IO wraps the JSON string in another JSON array on the wire.
    // A JSON body has no raw control characters. Quoting it again uses at
    // most three UTF-8 bytes per UTF-16 unit, including escaped quotes.
    const limit = 10 * 1024 * 1024 - 1024;
    if (body.length * 3 + event.length + 7 > limit && new Blob([JSON.stringify([event, body])]).size > limit) {
      throw new Error('This message is too large. Remove attachments or split it into smaller messages.');
    }
    if (!acknowledged) {
      socket.emit(event, event === 'submit_user_answers' ? authenticated : body);
      return;
    }
    onEmit?.();
    let receipt: unknown;
    try {
      receipt = await deliveryReceipt(socket, body, conversationId, payload.id);
    } catch {
      return 'uncertain';
    }
    if (disposed || owner !== data.session.user.id) throw new Error('The conversation closed.');
    if (!isRecord(receipt) || receipt.conversationId !== payload.conversationId ||
        receipt.messageId !== payload.id || typeof receipt.accepted !== 'boolean') return 'uncertain';
    if (!receipt.accepted) throw new ChatRejection(receipt);
    return receipt.replayed === true ? 'replayed' : 'accepted';
  }

  return {
    socket, start, send,
    prepare() { if (!disposed) hint(socket); },
    dispose() {
      if (chats.get(conversationId) === socket) chats.delete(conversationId);
      disposed = true;
      subscription.unsubscribe();
      socket.removeAllListeners();
      socket.disconnect();
    },
  };
}

async function deliveryReceipt(wire: ReturnType<typeof io>, encoded: string, conversationId: string, messageId: unknown) {
    // Only a matching server progress event extends the usual 15s deadline.
    let timer: number | undefined;
    let admitting = false;
    const progress = (data: unknown) => {
        if (isRecord(data) && data.conversationId === conversationId && data.messageId === messageId) admitting = true;
    };
    wire.on('chat_admitting', progress);
    try {
        const deadline = new Promise((_, reject) => {
            timer = window.setTimeout(() => {
                if (!admitting) reject(new Error('Delivery unconfirmed'));
            }, 15000);
        });
        return await Promise.race([wire.timeout(35000).emitWithAck('send_message', encoded), deadline]);
    } finally {
        clearTimeout(timer);
        wire.off?.('chat_admitting', progress);
    }
}
