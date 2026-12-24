import { useContext, useId, useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from '../account-api';
import { OpenChat, chatUrl, reference, type ChatLink } from './chat-links';
import './chat-actions.css';

const icons = {
  Pin: 'M15 3l6 6-2 2-2-1-4 5 .5 3.5-1.5 1.5-8-8 1.5-1.5L9 11l5-4-1-2zM8 16l-5 5',
  Unpin: 'M3 3l18 18M9 11l-3.5-.5L4 12l8 8 1.5-1.5L13 15M8 16l-5 5M11 8l3-1-1-2 2-2 6 6-2 2-2-1-1.5 2',
  Archive: 'M3 4h18v5H3zM5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4',
  Unarchive: 'M3 4h18v5H3zM5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M12 17v-5m-3 3 3-3 3 3',
  Link: 'M10 13a5 5 0 0 0 7 .1l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.1l-3 3a5 5 0 0 0 7 7l2-2',
  More: 'M5 12h.1M12 12h.1M19 12h.1',
  Chevron: 'm9 6 6 6-6 6',
};

export function ChatIcon({ name }: { name: keyof typeof icons }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"
    strokeWidth={name === 'More' ? 3.5 : 1.7} strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

export function SentLinks({ links }: { links?: readonly ChatLink[] }) {
  const open = useContext(OpenChat);
  if (!links?.length || !open) return null;
  return <div className="sent-chat-links">{links.map(link => (
    <button key={link.id} type="button" onClick={() => open(link.id)}>
      <ChatIcon name="Link" /><span>{link.title}</span>
    </button>
  ))}</div>;
}

type Flags = { pinned: boolean; archived: boolean };

export function ChatActions({ request, id, title, flags, onChange, children }: {
  request: ApiRequest;
  id: string;
  title: string;
  flags?: Flags;
  onChange?: () => void;
  children?: ReactNode;
}) {
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [saved, setSaved] = useState<Flags>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const state = flags ?? saved;
  const pin = state?.pinned ? 'Unpin' : 'Pin';
  const archive = state?.archived ? 'Unarchive' : 'Archive';

  async function update(action?: 'pin' | 'archive' | 'copy') {
    setBusy(true);
    setStatus('');
    try {
      if (action === 'copy') {
        if (!chatUrl.test('aios://chat/' + id)) throw new Error('Invalid chat link.');
        await navigator.clipboard.writeText('aios://chat/' + id);
        setStatus('Link copied');
      } else {
        const change = action === 'pin' ? { pinned: !state?.pinned }
          : action === 'archive' ? { archived: !state?.archived } : undefined;
        const result = await reference(request, id, change);
        setSaved(result);
        if (change) {
          menu.current?.hidePopover();
          onChange?.();
        }
      }
    } catch {
      setStatus(action === 'copy' ? 'Could not copy the link.' : 'Chat unavailable. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="chat-more" aria-label={`More options for ${title}`} popoverTarget={menuId}
      onClick={event => {
        const node = menu.current;
        if (!node || node.matches(':popover-open')) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const above = rect.bottom + 280 > window.innerHeight && rect.top > window.innerHeight / 2;
        node.dataset.above = String(above);
        node.style.right = Math.max(6, Math.min(innerWidth - rect.right, innerWidth - 204)) + 'px';
        node.style.top = above ? 'auto' : rect.bottom + 4 + 'px';
        node.style.bottom = above ? innerHeight - rect.top + 4 + 'px' : 'auto';
        node.style.maxHeight = (above ? rect.top : innerHeight - rect.bottom) - 12 + 'px';
        setStatus('');
        if (!flags && !busy) void update();
      }}><ChatIcon name="More" /></button>
    <div className="chat-options" ref={menu} id={menuId} popover="auto" aria-label={`Actions for ${title}`}>
      {state && <>
        <button type="button" disabled={busy} onClick={() => void update('pin')}><ChatIcon name={pin} />{pin}</button>
        <button type="button" disabled={busy} onClick={() => void update('archive')}><ChatIcon name={archive} />{archive}</button>
        <button type="button" disabled={busy} onClick={() => void update('copy')}><ChatIcon name="Link" />Copy deep link</button>
      </>}
      {children && <div className="chat-other" onClick={() => menu.current?.hidePopover()}>{children}</div>}
      <div role="status">{status || (!state && busy ? 'Loading chat…' : '')}</div>
    </div>
  </>;
}
