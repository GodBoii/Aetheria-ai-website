import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { TaskIcon } from './TaskIcon';

export function TaskModal({ title, size, children, actions, onClose, busy = false }: {
  title: string;
  size?: 'editor' | 'detail' | 'output' | 'confirm';
  children: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const modal = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const node = modal.current;
    node?.showModal();
    node?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => node?.close();
  }, []);

  return (
    <dialog ref={modal} className="task-react-modal" data-size={size} aria-label={title} onCancel={event => {
      event.preventDefault();
      if (!busy) onClose();
    }} onClick={event => {
      if (event.target !== event.currentTarget || busy) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    }}>
      <header className="task-react-modal-header">
        {size === 'output' && <span className="task-react-output-icon"><TaskIcon name="file" /></span>}
        <h3>{title}</h3>
        {actions}
        <button className="task-react-icon" type="button" disabled={busy} aria-label={`Close ${size === 'output' ? 'task output' : 'task dialog'}`}
          onClick={onClose}><TaskIcon name="close" /></button>
      </header>
      {children}
    </dialog>
  );
}
