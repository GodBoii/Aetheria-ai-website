import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { supabase } from '../auth/session';
import {
  describeRepeat, describeStatus, describeTime, describeTool, fetchTasks, interrupted,
  removeTask, saveTask, toggleTaskStatus, type Task, type TaskDraft,
} from './task-data';
import { TaskDetails, TaskOutput } from './TaskDetails';
import { TaskEditor } from './TaskEditor';
import { TaskIcon } from './TaskIcon';
import { TaskModal } from './TaskModal';
import './tasks.css';

interface TasksWindowProps {
  theme: 'dark' | 'light';
  userId: string;
  onClose: () => void;
  initialTaskId?: string;
  onTasksChanged?: () => void;
}

type DialogView =
  | { kind: 'none' }
  | { kind: 'create' }
  | { kind: 'detail' | 'edit' | 'output' | 'delete'; id: string };

type TasksState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'loaded'; items: Task[] };

function TaskCard({ task, busy, onOpen, onOutput, onToggle, onDelete }: {
  task: Task;
  busy: boolean;
  onOpen: () => void;
  onOutput: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const schedule = task.scheduleTime || describeTime(task.deadline);
  const repeat = describeRepeat(task);
  const complete = task.status === 'completed';
  const locked = busy || task.status === 'in_progress';
  return (
    <article className="task-react-card">
      <button className="task-react-card-main" type="button" onClick={onOpen} aria-label={`Open ${task.title}`}>
        <span className="task-react-card-header">
          <strong>{task.title}</strong>
          <span className="task-react-status" data-status={task.status}>{describeStatus(task)}</span>
        </span>
        {task.description && <span className="task-react-card-description">{task.description}</span>}
        <span className="task-react-card-meta">
          {(schedule || repeat) && <span className="task-react-schedule"><TaskIcon name="clock" size={13} />{[schedule, repeat].filter(Boolean).join(' · ')}</span>}
          <span className="task-react-priority" data-priority={task.priority}>{task.priority}</span>
        </span>
        {task.tools.length > 0 && <span className="task-react-tool-badges">
          {task.tools.slice(0, 3).map(tool => <span key={tool}>{describeTool(tool)}</span>)}
          {task.tools.length > 3 && <span>+{task.tools.length - 3}</span>}
        </span>}
      </button>
      <div className="task-react-card-actions">
        {task.output && <button type="button" className="task-react-icon" onClick={onOutput} aria-label={`View AI output for ${task.title}`} title="View AI output">
          <TaskIcon name="file" size={14} />
        </button>}
        <button type="button" className="task-react-icon" disabled={locked} onClick={interrupted(task) ? onOpen : onToggle}
          aria-label={interrupted(task) ? `Review ${task.title}` : `Mark ${task.title} ${complete ? 'pending' : 'complete'}`} title={interrupted(task) ? 'Review before retrying' : complete ? 'Mark pending' : 'Mark complete'}>
          <TaskIcon name={interrupted(task) || complete ? 'undo' : 'check'} size={14} />
        </button>
        <button type="button" className="task-react-icon task-react-danger" disabled={locked} onClick={onDelete}
          aria-label={`Delete ${task.title}`} title="Delete task">
          <TaskIcon name="trash" size={14} />
        </button>
      </div>
    </article>
  );
}

export function TasksWindow({ theme, userId, onClose, initialTaskId, onTasksChanged }: TasksWindowProps) {
  const [tasks, setTasks] = useState<TasksState>({ kind: 'loading' });
  const [view, setView] = useState<DialogView>(() => initialTaskId ? { kind: 'detail', id: initialTaskId } : { kind: 'none' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'failure' | 'notice'; text: string }>();
  const query = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const lastTask = useRef<Task | null>(null);
  const windowDialog = useRef<HTMLDialogElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);

  const refresh = useCallback(() => {
    query.current?.abort();
    const controller = new AbortController();
    query.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    void fetchTasks(userId, signal).then(
      items => { if (!controller.signal.aborted) setTasks({ kind: 'loaded', items }); },
      (error: unknown) => {
        if (!controller.signal.aborted) setTasks({ kind: 'error', message: error instanceof Error ? error.message : 'Could not load your tasks.' });
      },
    );
  }, [userId]);

  useLayoutEffect(() => {
    const node = windowDialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  useEffect(() => {
    refresh();
    const channel = supabase.channel(`tasks:${userId}:${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `user_id=eq.${userId}` }, refresh)
      .subscribe();
    return () => {
      query.current?.abort();
      mutation.current?.abort();
      void supabase.removeChannel(channel);
    };
  }, [refresh, userId]);

  function changeView(next: DialogView) {
    lastTask.current = next.kind === 'none' || next.kind === 'create'
      ? null
      : tasks.kind === 'loaded' ? tasks.items.find(item => item.id === next.id) ?? null : null;
    setMessage(undefined);
    setView(next);
  }

  function closeDialog() {
    changeView({ kind: 'none' });
  }

  function applyTask(task: Task) {
    setTasks(current => {
      if (current.kind !== 'loaded') return { kind: 'loaded', items: [task] };
      return {
        kind: 'loaded',
        items: current.items.some(item => item.id === task.id)
          ? current.items.map(item => item.id === task.id ? task : item)
          : [task, ...current.items],
      };
    });
  }

  async function mutate<Result>(action: (signal: AbortSignal) => Promise<Result>, apply: (result: Result) => void, notice: string) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setMessage(undefined);
    let result: Result;

    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
      result = await action(signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setMessage({ kind: 'failure', text: error instanceof Error ? error.message : 'Could not save this change. Try again.' });
        refresh();
      }
      return;
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }

    if (controller.signal.aborted) return;
    query.current?.abort();
    apply(result);
    setMessage({ kind: 'notice', text: notice });
    onTasksChanged?.();
    refresh();
  }

  function edit(draft: TaskDraft, id: string, previous?: Task) {
    if (previous?.status === 'in_progress') return;
    void mutate(
      signal => saveTask(userId, id, draft, signal, previous),
      task => {
        applyTask(task);
        lastTask.current = previous ? task : null;
        setView(previous ? { kind: 'detail', id: task.id } : { kind: 'none' });
      },
      previous ? 'Task updated.' : 'Task created.',
    );
  }

  function toggle(task: Task) {
    if (task.status === 'in_progress' && task.metadata.scheduled_run != null) return;
    const message = task.status === 'in_progress' ? 'Task marked interrupted.'
      : interrupted(task) ? 'Task queued for retry.'
      : task.status === 'completed' ? 'Task marked pending.' : 'Task completed.';
    void mutate(signal => toggleTaskStatus(userId, task, signal), applyTask, message);
  }

  function deleteTask(task: Task) {
    if (task.status === 'in_progress') return;
    void mutate(signal => removeTask(userId, task, signal), () => {
      closeDialog();
      setTasks(current => current.kind === 'loaded' ? { ...current, items: current.items.filter(item => item.id !== task.id) } : current);
      window.requestAnimationFrame(() => createButton.current?.focus());
    }, 'Task deleted.');
  }

  const selectedId = 'id' in view ? view.id : undefined;
  const selected = selectedId && (tasks.kind === 'loaded' ? tasks.items.find(task => task.id === selectedId) : lastTask.current);
  const deleted = selectedId && !selected && tasks.kind === 'loaded';
  const editing = selected || lastTask.current;
  const dialogError = message?.kind === 'failure' ? message.text : undefined;

  return (
    <dialog ref={windowDialog} className="task-react-window" data-theme={theme} aria-label="Tasks" onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (view.kind === 'none') onClose();
    }} onKeyDown={event => {
      if (view.kind !== 'none' || event.code !== 'KeyN' || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      changeView({ kind: 'create' });
    }}>
      <header className="task-react-page-header">
        <div>
          <span className="task-react-eyebrow">Aetheria ai automation</span>
          <h1>Tasks</h1>
          <p>Schedule focused work and let Aetheria ai handle the repetition.</p>
        </div>
        <div className="task-react-header-actions">
          <button data-tour="new-task" ref={createButton} className="task-react-button task-react-accent" type="button" aria-keyshortcuts="Alt+N"
            onClick={() => changeView({ kind: 'create' })}><TaskIcon name="plus" />New task<kbd aria-hidden="true">Alt N</kbd></button>
          <button className="task-react-icon task-react-refresh" data-tour="refresh" aria-label="Refresh tasks" title="Refresh tasks" type="button" onClick={refresh}>
            <TaskIcon name="undo" size={17} />
          </button>
          <button className="task-react-icon" aria-label="Close tasks" title="Close tasks" type="button" onClick={onClose}>
            <TaskIcon name="close" size={19} />
          </button>
        </div>
      </header>
      <div className="task-react-cards-area">
        <div className="task-react-message" role={dialogError && view.kind === 'none' ? 'alert' : 'status'}>
          {view.kind === 'none' && message?.text}
        </div>
        {tasks.kind === 'loading' && <p className="task-react-loading" role="status">Loading your tasks…</p>}
        {tasks.kind === 'error' && <div className="task-react-empty" role="alert">
          <p>{tasks.message}</p><button className="task-react-button task-react-accent" type="button" onClick={refresh}>Try again</button>
        </div>}
        {tasks.kind === 'loaded' && (tasks.items.length > 0 ? (
          <div className="task-react-grid">
            {tasks.items.map(task => (
              <TaskCard key={task.id} task={task} busy={busy}
                onOpen={() => changeView({ kind: 'detail', id: task.id })}
                onOutput={() => changeView({ kind: 'output', id: task.id })}
                onToggle={() => toggle(task)}
                onDelete={() => changeView({ kind: 'delete', id: task.id })} />
            ))}
          </div>
        ) : <div className="task-react-empty">
          <TaskIcon name="tasks" size={40} />
          <p>Put recurring work on autopilot</p>
          <span>Create a task, choose its tools, and decide when it should run.</span>
          <button className="task-react-button task-react-accent" type="button" onClick={() => changeView({ kind: 'create' })}>Create your first task</button>
        </div>)}
      </div>
      {view.kind === 'create' && <TaskEditor busy={busy} error={dialogError} onClose={closeDialog} onSave={(draft, id) => edit(draft, id)} />}
      {selected && view.kind === 'detail' &&
        <TaskDetails task={selected} busy={busy} error={dialogError} onClose={closeDialog}
          onEdit={() => changeView({ kind: 'edit', id: selected.id })}
          onToggleStatus={() => toggle(selected)}
          onDelete={() => changeView({ kind: 'delete', id: selected.id })}
          onShowOutput={() => changeView({ kind: 'output', id: selected.id })} />}
      {editing && view.kind === 'edit' &&
        <TaskEditor task={editing} missing={Boolean(deleted)} busy={busy} error={deleted ? 'This task was deleted. Copy your edits before closing.' : dialogError}
          onClose={() => deleted ? closeDialog() : changeView({ kind: 'detail', id: editing.id })}
          onSave={(draft, id) => { if (!deleted) edit(draft, id, editing); }} />}
      {selected && view.kind === 'output' && <TaskOutput task={selected} onClose={closeDialog} />}
      {selected && view.kind === 'delete' && (
        <TaskModal title="Delete task" size="confirm" busy={busy} onClose={closeDialog}>
          <div className="task-react-modal-body">
            <p className="task-react-confirm-message">Delete “{selected.title}” and its saved output?</p>
            {dialogError && <p className="task-react-form-error" role="alert">{dialogError}</p>}
          </div>
          <footer className="task-react-modal-footer">
            <button className="task-react-button" type="button" data-initial-focus disabled={busy} onClick={closeDialog}>Cancel</button>
            <button className="task-react-button task-react-danger" type="button" disabled={busy || selected.status === 'in_progress'} onClick={() => deleteTask(selected)}>
              {busy ? 'Deleting…' : 'Delete task'}
            </button>
          </footer>
        </TaskModal>
      )}
      {selectedId && !selected && !(view.kind === 'edit' && editing) && tasks.kind !== 'loading' && (
        <TaskModal title="Task unavailable" size="confirm" onClose={closeDialog}>
          <p className="task-react-modal-body" role="status">This task could not be opened. It may have been removed.</p>
        </TaskModal>
      )}
    </dialog>
  );
}
