import type { SupabaseClient } from '@supabase/supabase-js';

interface Transport {
  control(owner: string, action: string, payload: object): Promise<unknown>;
  request(owner: string, action: string, payload: object): Promise<unknown>;
  watch(owner: string, notify: (id: string, revoked: boolean, invalidated: boolean) => void): () => void;
  logout(owner: string): Promise<void>;
}
export function deviceTransport(client: SupabaseClient): Transport;
export function startDevices(owner: string, transport: Transport, kind: 'Web', version: string, onRevoked: undefined, adapter: {
  read(owner: string, path: string, signal: AbortSignal, options?: { method?: 'POST'; body?: object; binary?: boolean }): Promise<unknown>;
  apply(owner: string, key: import('./cloud-sync').Domain, value: unknown, signal: AbortSignal): Promise<void>;
}): () => void;
export function mountDevices(host: HTMLElement): () => void;
