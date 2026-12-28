import { useEffect, useRef } from 'react';

export type Domain = 'chats' | 'memory' | 'files' | 'preferences';
type Listener = (value: unknown, signal: AbortSignal) => void | Promise<void>;
const listeners = new Map<Domain, Set<Listener>>();

export function useCloudUpdate(domain: Domain, listener: Listener) {
  const callback = useRef(listener);
  callback.current = listener;
  useEffect(() => {
    const set = listeners.get(domain) ?? new Set<Listener>();
    listeners.set(domain, set);
    const controller = new AbortController();
    const update: Listener = async (value, signal) => {
      try { await callback.current(value, AbortSignal.any([signal, controller.signal])); }
      catch (error) { if (!controller.signal.aborted) throw error; }
    };
    set.add(update);
    return () => { controller.abort(); set.delete(update); };
  }, [domain]);
}

export async function applyCloudUpdate(domain: Domain, value: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  await Promise.all(Array.from(listeners.get(domain) ?? [], update => update(value, signal)));
}
