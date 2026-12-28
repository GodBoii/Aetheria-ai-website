import { backendUrl } from './runtime-config';
import { supabase } from './auth/session';

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: object;
  signal?: AbortSignal;
  binary?: boolean;
  timeoutMs?: number;
}

export type ApiRequest = (path: string, options?: RequestOptions) => Promise<unknown>;
const ticketPath = /^\/login\/(github|google|vercel|supabase|telegram)\/ticket$/;

export async function accountRequest(userId: string, path: string, options: RequestOptions = {}): Promise<unknown> {
  if (!path.startsWith('/api/') && !ticketPath.test(path)) throw new Error('Expected an account API path.');
  const url = new URL(backendUrl + path);
  const prefix = new URL(backendUrl).pathname.replace(/\/$/, '');
  if (!url.pathname.startsWith(prefix + '/api/') && !(ticketPath.test(path) && url.pathname === prefix + path)) {
    throw new Error('Expected an account API path.');
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (data.session?.user.id !== userId) throw new Error('Your session expired. Sign in again.');

  const multipart = options.body instanceof FormData;
  const defaultTimeout = multipart || options.binary ? 120_000 : 20_000;
  const timeout = AbortSignal.timeout(Math.min(120_000, Math.max(1000, options.timeoutMs ?? defaultTimeout)));
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${data.session.access_token}`,
      ...(url.pathname.endsWith('/history') && { Accept: 'application/vnd.aetheria.activity-history+json, application/json' }),
      ...(options.body && !multipart ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body instanceof FormData ? options.body : options.body ? JSON.stringify(options.body) : undefined,
  });
  if (response.ok && options.binary) return response.blob();
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || (payload && typeof payload === 'object' && 'ok' in payload && payload.ok === false)) {
    const message = payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
      ? payload.error
      : `The server could not complete the request (HTTP ${response.status}).`;
    const code = payload && typeof payload === 'object' && 'code' in payload ? payload.code : undefined;
    throw Object.assign(new Error(message), { status: response.status, code: typeof code === 'string' ? code : undefined });
  }
  if (payload === null) throw new Error('The server returned an unreadable response.');
  if (options.method && options.method !== 'GET') {
    const key = path.startsWith('/api/user-files') ? 'files' : path.startsWith('/api/memories') ? 'memory'
      : path.startsWith('/api/sessions/') ? 'chats' : path === '/api/onboarding' ? 'preferences' : null;
    if (key) window.dispatchEvent(new CustomEvent('account-write', { detail: key === 'preferences' ? [key, 'memory'] : [key] }));
  }
  return payload;
}
