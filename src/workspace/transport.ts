import { io } from 'socket.io-client';
import { backendUrl } from '../runtime-config';
import type { ApiRequest } from '../account-api';
import { supabase } from '../auth/session';
import { isRecord } from '../onboarding/model';
import { attachmentError, attachmentInfo, maxAttachments } from './attachment-files';

export interface ChatFile {
  name: string;
  type: string;
  isText: boolean;
  content?: string;
  path?: string;
}

export async function prepareMessageFiles(files: readonly File[], request: ApiRequest, signal: AbortSignal, ultra: boolean) {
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
      const attachment = { name: file.name, type, content: await file.text(), isText: true };
      (info.legacyText ? attachments : inline).push(attachment);
      signal.throwIfAborted();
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
    attachments.push({ name: file.name, type, path: upload.path, isText: false });
  }
  return { attachments, inline };
}

export function createChatConnection() {
  const socket = io(backendUrl, {
    autoConnect: false,
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    timeout: 20_000,
  });
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (session) socket.auth = { token: session.access_token };
    else socket.disconnect();
  });

  async function start() {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session) throw new Error('Sign in to use the chat.');
    socket.auth = { token: data.session.access_token };
    socket.connect();
  }

  async function send(event: 'send_message' | 'plan_request' | 'submit_user_answers', payload: object, signal?: AbortSignal) {
    if (!socket.connected) throw new Error('Waiting for the chat to reconnect. Try again in a moment.');
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session) throw new Error('Sign in to use the chat.');
    signal?.throwIfAborted();
    if (!socket.connected) throw new Error('The chat connection was interrupted. Try again.');
    const authenticated = { ...payload, accessToken: data.session.access_token, deviceType: 'web', supports_user_questions: true };
    socket.emit(event, event === 'submit_user_answers' ? authenticated : JSON.stringify(authenticated));
  }

  return {
    socket, start, send,
    dispose() {
      subscription.unsubscribe();
      socket.removeAllListeners();
      socket.disconnect();
    },
  };
}
