import { useState, type ReactNode } from 'react';
import {
  defaultTaskDraft, isTaskRepeat, taskIntervalUnits, taskPriorities, taskRepeats, taskTools,
  type Task, type TaskDraft,
} from './task-data';
import { TaskIcon } from './TaskIcon';
import { TaskModal } from './TaskModal';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="task-react-field"><span>{label}</span>{children}</label>;
}

export function TaskEditor({ task, missing, busy, error, onClose, onSave }: {
  task?: Task;
  missing?: boolean;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onSave: (draft: TaskDraft, id: string) => void;
}) {
  const [changes, setChanges] = useState<Partial<TaskDraft>>({});
  const draft = { ...defaultTaskDraft(task), ...changes };
  const [id] = useState(() => task?.id ?? crypto.randomUUID());
  const running = task?.status === 'in_progress';
  const message = running ? 'This task is running. You can edit it when the current run completes.' : error;

  function update<Key extends keyof TaskDraft>(key: Key, value: TaskDraft[Key]) {
    setChanges(previous => ({ ...previous, [key]: value }));
  }

  return (
    <TaskModal title={task ? 'Edit Task' : 'Create Task'} size="editor" busy={busy} onClose={onClose}>
      <form className="task-react-editor" aria-busy={busy} onSubmit={event => {
        event.preventDefault();
        if (!missing && !busy && !running) onSave(draft, id);
      }}>
        <div className="task-react-modal-body">
          <fieldset disabled={busy || running}>
            <Field label="Task Name">
              <input type="text" required data-initial-focus value={draft.title} onChange={event => update('title', event.target.value)}
                placeholder="What should the AI do?" autoComplete="off" />
            </Field>
            <Field label="Description">
              <textarea value={draft.description} onChange={event => update('description', event.target.value)}
                placeholder="Additional context..." rows={2} />
            </Field>
          </fieldset>
          <fieldset disabled={busy || running}>
            <legend><TaskIcon name="clock" size={14} />Schedule &amp; Repeat</legend>
            <div className="task-react-form-row">
              <Field label="Run At">
                <input type="time" value={draft.scheduleTime} onChange={event => update('scheduleTime', event.target.value)} />
              </Field>
              <Field label="Start Date">
                <input type="date" value={draft.scheduleDate} onChange={event => update('scheduleDate', event.target.value)} />
              </Field>
            </div>
            <Field label="Repeat">
              <select aria-label="Repeat" value={draft.repeat} onChange={event => {
                if (isTaskRepeat(event.target.value)) update('repeat', event.target.value);
              }}>
                {Object.entries(taskRepeats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
            {draft.repeat === 'custom' && <div className="task-react-form-row">
              <Field label="Run every">
                <input type="number" min="1" step="1" required
                  value={draft.intervalValue} onChange={event => update('intervalValue', event.target.value)} />
              </Field>
              <Field label="Interval unit">
                <select value={draft.intervalUnit} onChange={event => {
                  const value = taskIntervalUnits.find(unit => unit === event.target.value);
                  if (value) update('intervalUnit', value);
                }}>
                  {taskIntervalUnits.map(unit => <option key={unit}>{unit}</option>)}
                </select>
              </Field>
            </div>}
          </fieldset>
          <fieldset disabled={busy || running}>
            <legend><TaskIcon name="tools" size={14} />Tools</legend>
            <div className="task-react-tool-choices">
              {taskTools.map(tool => (
                <label key={tool.id}>
                  <input type="checkbox" checked={draft.tools.includes(tool.id)} onChange={event => {
                    update('tools', event.target.checked ? [...draft.tools, tool.id] : draft.tools.filter(id => id !== tool.id));
                  }} />
                  <span><TaskIcon name={tool.icon} size={13} />{tool.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset disabled={busy || running}>
            <legend><TaskIcon name="edit" size={14} />Instructions</legend>
            <div className="task-react-field">
              <textarea aria-label="Custom Instructions" value={draft.instructions} onChange={event => update('instructions', event.target.value)}
                placeholder="E.g. 'Summarize in bullet points', 'Use formal tone'..." rows={3} />
            </div>
          </fieldset>
          <fieldset disabled={busy || running}>
            <div className="task-react-form-row">
              <Field label="Priority">
                <select value={draft.priority} onChange={event => {
                  const value = taskPriorities.find(priority => priority === event.target.value);
                  if (value) update('priority', value);
                }}>
                  {taskPriorities.map(priority => <option key={priority} value={priority}>{priority[0].toUpperCase() + priority.slice(1)}</option>)}
                </select>
              </Field>
              <Field label="Tags">
                <input type="text" value={draft.tags} onChange={event => update('tags', event.target.value)} placeholder="comma-separated" />
              </Field>
            </div>
          </fieldset>
        </div>
        {message && <p className="task-react-form-error" role="alert">{message}</p>}
        <footer className="task-react-modal-footer">
          <button className="task-react-button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="task-react-button task-react-primary" type="submit" disabled={missing || busy || running}>
            <TaskIcon name={task ? 'check' : 'plus'} size={15} />{busy ? 'Saving…' : task ? 'Save Changes' : 'Create Task'}
          </button>
        </footer>
      </form>
    </TaskModal>
  );
}
