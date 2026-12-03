import { io } from 'socket.io-client';
import { backendUrl } from '../runtime-config';
import type { ApiRequest } from '../account-api';
import { supabase } from '../auth/session';
import { isRecord } from '../onboarding/model';

export interface ChatFile {
  name: string;
  type: string;
  isText: boolean;
  content?: string;
  path?: string;
}

const textTypes: Record<string, string> = {
  js: 'application/x-javascript', jsx: 'application/x-javascript', py: 'application/x-python',
  txt: 'text/plain', html: 'text/html', htm: 'text/html', css: 'text/css',
  csv: 'text/csv', xml: 'text/xml', rtf: 'text/rtf',
};
const textExtensions = /\.(?:md|json|ts|tsx|java|cpp|c|h|cs|php|rb|go|rs|swift|kt|scala|sh|bat|ps1|ya?ml|sql)$/i;
const supportedBinary = /\.(?:pdf|docx?|xlsx?|pptx?|png|jpe?g|webp|gif|mp[34]|wav|webm|mov|ogg|m4[av])$/i;

export function isVideo(file: File) {
  return file.type.startsWith('video/') || /\.(?:mp4|webm|mov|m4v)$/i.test(file.name);
}

export async function prepareMessageFiles(files: readonly File[], request: ApiRequest, signal: AbortSignal, ultra: boolean) {
  if (files.length > 20) throw new Error('Attach up to 20 files.');
  if (ultra && files.some(isVideo)) throw new Error('Remove video attachments to use Ultra Think.');
  const attachments: ChatFile[] = [];
  const inline: ChatFile[] = [];
  for (const file of files) {
    if (file.size > 100 * 1024 * 1024) throw new Error(`${file.name} is larger than 100 MB.`);
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    const type = textTypes[extension] ?? (file.type || 'application/octet-stream');
    if (Object.hasOwn(textTypes, extension) || type.startsWith('text/') || textExtensions.test(file.name)) {
      if (file.size > 4 * 1024 * 1024) throw new Error(`${file.name} is too large to attach as text.`);
      const attachment = { name: file.name, type, content: await file.text(), isText: true };
      (Object.hasOwn(textTypes, extension) ? attachments : inline).push(attachment);
      signal.throwIfAborted();
      continue;
    }
    if (!supportedBinary.test(file.name) && !/^(?:image|audio|video)\//.test(type)) throw new Error(`Unsupported file type: ${file.name}.`);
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
