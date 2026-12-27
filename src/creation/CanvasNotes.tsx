import { useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';

type Note = { id: number; text: string; x: number; y: number };
const steps: Record<string, [number, number]> = {
  ArrowUp: [0, -12], ArrowDown: [0, 12], ArrowLeft: [-12, 0], ArrowRight: [12, 0],
};

function NoteCard({ note, update, remove }: {
  note: Note;
  update: (change: Partial<Note>) => void;
  remove: () => void;
}) {
  const drag = useRef<{ x: number; y: number }>(undefined);
  return <section className="scratch-note" style={{ left: `clamp(0px, ${note.x}px, 100% - var(--note-width))`, top: `clamp(0px, ${note.y}px, 100% - var(--note-height))` }}>
    <button type="button" aria-label="Move note" title="Drag or use arrow keys"
      onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId);
        const rect = event.currentTarget.parentElement!.getBoundingClientRect();
        drag.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      }}
      onPointerMove={event => {
        if (!drag.current) return;
        const board = event.currentTarget.closest('.creation-board')!.getBoundingClientRect();
        update({ x: event.clientX - board.left - drag.current.x, y: event.clientY - board.top - drag.current.y });
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}
      onKeyDown={event => {
        const step = steps[event.key];
        if (!step) return;
        event.preventDefault();
        const card = event.currentTarget.parentElement!;
        update({ x: card.offsetLeft + step[0], y: card.offsetTop + step[1] });
      }}>⠿</button>
    <button type="button" aria-label="Remove note" onClick={remove}><HomeIcon name="close" /></button>
    <textarea aria-label="Canvas note" placeholder="Jot down an idea…" value={note.text}
      onChange={event => update({ text: event.target.value })} />
  </section>;
}

// Each ConversationWindow owns its notes. They never enter the send payload.
export function useCanvasNotes(mobile = false, onOpen?: () => void) {
  const [folded, setFolded] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const next = useRef(0);
  const board = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function add(x?: number, y?: number) {
    const offset = 12 + 18 * (notes.length % 8);
    const id = ++next.current;
    setNotes(current => [...current, { id, x: x ?? offset, y: y ?? offset, text: '' }]);
    requestAnimationFrame(() => board.current?.querySelector<HTMLTextAreaElement>('section:last-child textarea')?.focus());
  }
  const hidden = mobile && folded && notes.length > 0;
  return {
    fold: () => setFolded(true),
    button: <button type="button" ref={trigger} aria-label={hidden ? 'Show canvas notes' : 'Add canvas note'} aria-pressed={mobile ? Boolean(notes.length && !hidden) : undefined} title="Add a private note for this session" onClick={() => { onOpen?.(); setFolded(false); if (!hidden) add(); }}>
      <svg fill="none" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" strokeLinecap="round">
        <path d="M12 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6"/>
        <path d="m9 15 1-4 8.2-8.2a2.1 2.1 0 0 1 3 3L13 14zM16.5 4.5l3 3"/>
      </svg>{!mobile && 'Note'}
    </button>,
    board: <div className="creation-board" hidden={hidden} ref={board} onDoubleClick={event => {
      if (event.target === event.currentTarget) add(event.nativeEvent.offsetX - 20, event.nativeEvent.offsetY - 16);
    }}>
      {notes.map(note => <NoteCard key={note.id} note={note}
        update={change => setNotes(current => current.map(item => item.id === note.id ? { ...item, ...change } : item))}
        remove={() => {
          setNotes(current => current.filter(item => item.id !== note.id));
          trigger.current?.focus();
        }} />)}
    </div>,
  };
}
