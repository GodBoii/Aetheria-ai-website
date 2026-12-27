import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';

export type CreationWorkView = 'video' | 'skills';

export function CreationWorkMenu({ hasVideo, onSelect, onOpen, onNotes, onHistory, onNew }: {
  hasVideo: boolean;
  onNotes: () => void;
  onHistory: () => void;
  onNew: () => void;
  onSelect: (view: CreationWorkView) => void;
  onOpen: () => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [phase, setPhase] = useState<'closed' | 'opening' | 'open' | 'closing'>('closed');
  const open = phase === 'opening' || phase === 'open';
  const fromKeyboard = useRef(false);

  useLayoutEffect(() => {
    if (phase !== 'opening') return;
    menu.current?.getBoundingClientRect();
    setPhase('open');
  }, [phase]);

  useLayoutEffect(() => {
    if (phase === 'open' && fromKeyboard.current) menu.current?.querySelector('button')?.focus();
  }, [phase]);

  useEffect(() => {
    if (phase !== 'closing') return;
    let current = true;
    void Promise.allSettled(menu.current?.getAnimations().map(animation => animation.finished) ?? []).then(() => {
      if (current) setPhase('closed');
    });
    return () => { current = false; };
  }, [phase]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !anchor.current?.contains(event.target)) setPhase('closing');
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  function choose(action: () => void) {
    trigger.current?.focus({ preventScroll: true });
    setPhase('closed');
    action();
  }

  return <div className="creation-work" ref={anchor} onKeyDown={event => {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    setPhase('closing');
    trigger.current?.focus();
  }} onBlur={event => {
    if (open && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setPhase('closing');
  }}>
    <button ref={trigger} type="button" className="creation-work-trigger" aria-label="Work" title="Work"
      aria-expanded={open} aria-controls={id} onClick={event => {
        if (open) { setPhase('closing'); return; }
        fromKeyboard.current = event.detail === 0;
        setPhase('opening');
        onOpen();
      }}><HomeIcon name="case" /></button>
    <div ref={menu} id={id} className={`creation-work-options t-dropdown ${phase === 'open' ? 'is-open' : phase === 'closing' ? 'is-closing' : ''}`}
      hidden={phase === 'closed'} inert={!open} data-origin="top-right" role="group" aria-label="Creation work">
      {hasVideo && <button type="button" onClick={() => choose(() => onSelect('video'))}><HomeIcon name="film" /> Video Canvas</button>}
      <button type="button" onClick={() => choose(() => onSelect('skills'))}><HomeIcon name="book" /> Skills</button>
      <button type="button" onClick={() => choose(onNotes)}><HomeIcon name="edit" />Notes</button>
      <button type="button" onClick={() => choose(onHistory)}><HomeIcon name="chats" />Chats</button>
      <button type="button" onClick={() => choose(onNew)}><HomeIcon name="plus" />New chat</button>
    </div>
  </div>;
}
