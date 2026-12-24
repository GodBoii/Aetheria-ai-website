import { createContext, useEffect, useRef, useState, type ClipboardEvent } from 'react';
import type { ApiRequest } from '../account-api';

export const OpenChat = createContext<((id: string) => void) | null>(null);
export const chatUrl = /^aios:\/\/chat\/([A-Za-z0-9_-]{1,128})$/;
export type ChatLink = { id: string; title: string };

export async function reference(request: ApiRequest, id: string, change?: { pinned: boolean } | { archived: boolean }, signal?: AbortSignal) {
  if (!chatUrl.test('aios://chat/' + id)) throw new Error('Invalid chat link.');
  const data = await request('/api/sessions/' + id + '/reference', {
    method: change ? 'PATCH' : 'GET', body: change, signal,
  });
  if (!data || typeof data !== 'object' || !('session_id' in data) || data.session_id !== id
    || !('link' in data) || data.link !== 'aios://chat/' + id
    || !('session_title' in data) || typeof data.session_title !== 'string') throw new Error('Invalid chat reference.');
  return { id, title: data.session_title || 'Untitled conversation',
    pinned: 'pinned_at' in data && Boolean(data.pinned_at), archived: 'archived_at' in data && Boolean(data.archived_at) };
}

export function useChatLinks(request: ApiRequest, setError: (error: string) => void, restored?: readonly ChatLink[]) {
  const [links, setLinks] = useState<ChatLink[]>([]);
  useEffect(() => {
    if (restored?.length) setLinks(current => [...new Map([...restored, ...current].map(item => [item.id, item])).values()]);
  }, [restored]);
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function clear() {
    pending.current?.abort();
    pending.current = null;
    setLoading(false);
    setLinks([]);
  }

  function paste(event: ClipboardEvent<HTMLTextAreaElement>, changeDraft: (value: string) => void) {
    const text = event.clipboardData.getData('text/plain');
    if (!text.includes('aios://chat/')) return;
    event.preventDefault();
    const ids = new Set<string>();
    const rest = text.replace(/(?<![\w/])aios:\/\/chat\/([\w-]{1,128})(?=$|\s|[.,;:!?)](?=\s|$))/g, (_, id: string) => {
      ids.add(id);
      return '';
    });
    if (rest.includes('aios://chat/')) return setError('Invalid chat link. Copy it again from the chat menu.');
    if (pending.current) return setError('Wait for the previous links to finish loading.');
    const fresh = [...ids].filter(id => !links.some(link => link.id === id));
    if (links.length + fresh.length > 8) return setError('Attach up to eight conversation links.');
    const input = event.currentTarget;
    if (rest.trim()) {
      input.setRangeText(rest.trim(), input.selectionStart, input.selectionEnd, 'end');
      changeDraft(input.value);
    }
    setError('');
    if (!fresh.length) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    void Promise.all(fresh.map(id => reference(request, id, undefined, controller.signal))).then(items => {
      if (!controller.signal.aborted) setLinks(current => [...current, ...items]);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Could not attach these chats. Check the links and your account.');
    }).finally(() => {
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    });
  }
  return { links, loading, paste, clear, remove: (id: string) => setLinks(items => items.filter(item => item.id !== id)) };
}
