import type { SupabaseClient } from '@supabase/supabase-js';

interface Transport {
  request(owner: string, action: string, payload: object): Promise<unknown>;
  watch(owner: string, notify: (id: string, revoked: boolean, invalidated: boolean) => void): () => void;
  logout(owner: string): Promise<void>;
}
export function deviceTransport(client: SupabaseClient): Transport;
export function startDevices(owner: string, transport: Transport, kind: 'Web', version: string): () => void;
export function mountDevices(host: HTMLElement): () => void;
