import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import { ToolsSubmenu } from './ToolSettings';

interface MobileComposerMenuProps {
  memory: boolean;
  plan: boolean;
  ultra: boolean;
  newChatDisabled: boolean;
  onToggleMemory: () => void;
  onTogglePlan?: () => void;
  onToggleUltra: () => boolean;
  onAttach: () => void;
  onOpenHistory: () => void;
  onOpenContent?: () => void;
  onNewChat: () => void;
}

export function MobileComposerMenu({
  memory, plan, ultra, newChatDisabled, onToggleMemory, onTogglePlan, onToggleUltra,
  onAttach, onOpenHistory, onOpenContent, onNewChat,
}: MobileComposerMenuProps) {
  const [panel, setPanel] = useState<'closed' | 'actions' | 'plugins'>('closed');
  const menuId = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const plugins = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previousPanel = useRef(panel);
  const open = panel !== 'closed';

  useLayoutEffect(() => {
    if (panel === 'plugins') back.current?.focus({ preventScroll: true });
    if (panel === 'actions' && previousPanel.current === 'plugins') plugins.current?.focus({ preventScroll: true });
    previousPanel.current = panel;
  }, [panel]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !anchor.current?.contains(event.target)) setPanel('closed');
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  function close() {
    trigger.current?.focus({ preventScroll: true });
    setPanel('closed');
  }

  return (
    <div ref={anchor} className="mobile-composer-menu" onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setPanel('closed');
    }} onKeyDown={event => {
      if (event.key !== 'Escape' || !open) return;
      event.stopPropagation();
      if (panel === 'plugins') setPanel('actions');
      else close();
    }}>
      <button className="mobile-composer-trigger" ref={trigger} type="button" aria-label="Compose tools"
        aria-expanded={open} aria-controls={menuId} onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          setPanel(open ? 'closed' : 'actions');
        }}>
        <HomeIcon name="plus" />
      </button>
      <div className="home-composer-tools mobile-composer-panel" id={menuId} hidden={!open} role="group" aria-label="Compose tools">
        {panel === 'actions' && <>
          <button type="button" onClick={() => { close(); onAttach(); }}><HomeIcon name="attach" /> Attach files</button>
          <button type="button" aria-label="View chat history" onClick={() => { close(); onOpenHistory(); }}><HomeIcon name="chats" /> Chats</button>
          <button type="button" ref={plugins} onClick={() => setPanel('plugins')}><HomeIcon name="plug" /> Plugins <HomeIcon name="right" /></button>
          <button type="button" role="switch" aria-checked={memory} onClick={onToggleMemory}><HomeIcon name="brain" /> Memory <span className="home-memory-switch" /></button>
          <button type="button" aria-pressed={ultra} onClick={() => { if (!onToggleUltra()) close(); }}>
            <HomeIcon name="chip" /> Ultra Think {ultra && <HomeIcon name="check" />}
          </button>
          {onTogglePlan && <button type="button" aria-pressed={plan} onClick={onTogglePlan}>
            <HomeIcon name="plan" /> Plan Mode {plan && <HomeIcon name="check" />}
          </button>}
          {onOpenContent && <button type="button" aria-label="View session content" onClick={() => { close(); onOpenContent(); }}>
            <HomeIcon name="archive" /> Session content
          </button>}
          <button type="button" aria-label="Start new conversation" disabled={newChatDisabled} onClick={() => { close(); onNewChat(); }}>
            <HomeIcon name="edit" /> New chat
          </button>
        </>}
        {panel === 'plugins' && <>
          <button type="button" ref={back} aria-label="Back to compose tools" onClick={() => setPanel('actions')}>
            <HomeIcon name="left" /> Back
          </button>
          <ToolsSubmenu />
        </>}
      </div>
    </div>
  );
}
