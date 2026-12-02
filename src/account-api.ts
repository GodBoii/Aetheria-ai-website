import { backendUrl } from '../js/runtime-config.js';
import { supabase } from './auth/session';

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: object;
  signal?: AbortSignal;
}

export async function accountRequest(userId: string, path: string, options: RequestOptions): Promise<unknown> {
  if (!path.startsWith('/api/')) throw new Error('Expected an account API path.');
  const url = new URL(backendUrl + path);
  if (!url.pathname.startsWith(new URL(backendUrl).pathname.replace(/\/$/, '') + '/api/')) {
    throw new Error('Expected an account API path.');
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (data.session?.user.id !== userId) throw new Error('Your session expired. Sign in again.');

  const timeout = AbortSignal.timeout(20_000);
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${data.session.access_token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || (payload && typeof payload === 'object' && 'ok' in payload && payload.ok === false)) {
    const message = payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
      ? payload.error
      : `The server could not complete the request (HTTP ${response.status}).`;
    const code = payload && typeof payload === 'object' && 'code' in payload ? payload.code : undefined;
    throw Object.assign(new Error(message), { code: typeof code === 'string' ? code : undefined });
  }
  if (payload === null) throw new Error('The server returned an unreadable response.');
  return payload;
}
