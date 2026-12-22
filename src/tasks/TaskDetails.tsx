import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { describeRepeat, describeStatus, describeTool, interrupted, type Task } from './task-data';
import { TaskIcon } from './TaskIcon';
import { TaskModal } from './TaskModal';

function taskTime(task: Task, value: string | null) {
  if (!value) return '';
  const options = { dateStyle: 'medium', timeStyle: 'short' } as const;
  const date = new Date(value);
  const timeZone = task.timezone || 'UTC';
  try {
    return `${date.toLocaleString(undefined, { ...options, timeZone })} (${timeZone})`;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return `${date.toLocaleString(undefined, { ...options, timeZone: 'UTC' })} (UTC)`;
  }
}

function scheduleText(task: Task) {
  return [taskTime(task, task.deadline), describeRepeat(task)].filter(Boolean).join(' · ');
}

function downloadOutput(task: Task) {
  if (!task.output) return;
  const filename = task.title.trim().replace(/[^\p{L}\p{M}\p{N} _-]+/gu, '').replace(/\s+/g, '-').slice(0, 100);
  const details = [`# ${task.title.replace(/\s+/g, ' ')}`, '', `Status: ${describeStatus(task)}`];
  const schedule = scheduleText(task);
  if (schedule) details.push(`Schedule: ${schedule}`);
  if (task.tools.length) details.push(`Tools: ${task.tools.map(describeTool).join(', ')}`);
  if (task.completedAt) details.push(`Completed: ${taskTime(task, task.completedAt)}`);
  details.push('', '---', '', task.output);

  const url = URL.createObjectURL(new Blob([details.join('\n')], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename || 'task-output'}.md`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TaskDetails({ task, busy, error, onClose, onEdit, onShowOutput, onToggleStatus, onDelete }: {
  task: Task;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onEdit: () => void;
  onShowOutput: () => void;
  onToggleStatus: () => void;
  onDelete: () => void;
}) {
  const rows = [
    { label: 'Status', content: <span className="task-react-status" data-status={task.status}>{describeStatus(task)}</span> },
    { label: 'Priority', content: task.priority },
    { label: 'Description', content: task.description },
    { label: 'Schedule', content: taskTime(task, task.deadline) },
    { label: 'Repeat', content: describeRepeat(task) },
    { label: 'Tools', content: task.tools.map(describeTool).join(', ') },
    { label: 'Instructions', content: task.instructions },
    { label: 'Tags', content: task.tags.join(', ') },
    { label: 'Timezone', content: task.timezone },
    { label: 'Created', content: taskTime(task, task.createdAt) },
    { label: 'Completed', content: taskTime(task, task.completedAt) },
  ];
  const running = task.status === 'in_progress';
  const locked = running || busy;
  const retry = interrupted(task);
  const untracked = running && task.metadata.scheduled_run == null;

  return (
    <TaskModal title={task.title} size="detail" busy={busy} onClose={onClose}>
      <div className="task-react-modal-body">
        <dl className="task-react-detail">
          {rows.filter(row => Boolean(row.content)).map(({ label, content }) => <div key={label}><dt>{label}</dt><dd>{content}</dd></div>)}
        </dl>
        {retry && <p role="alert">The worker stopped before confirming completion. Check for actions already taken before retrying.</p>}
        {running && <p className="task-react-muted">{untracked ? 'This run has no worker ID. Only mark it interrupted if you have confirmed it stopped. This cannot stop a live worker.' : 'This task is running.'}</p>}
        {error && <p className="task-react-form-error" role="alert">{error}</p>}
      </div>
      <footer className="task-react-modal-footer">
        <button className="task-react-button" type="button" disabled={locked} onClick={onEdit}><TaskIcon name="edit" />Edit</button>
        <button className="task-react-button" type="button" disabled={busy || (running && !untracked)} onClick={onToggleStatus}>
          <TaskIcon name={retry || task.status === 'completed' ? 'undo' : 'check'} />{untracked ? 'Mark interrupted' : retry ? 'Retry' : task.status === 'completed' ? 'Mark pending' : 'Mark complete'}
        </button>
        <button className="task-react-button task-react-danger" type="button" disabled={locked} onClick={onDelete}><TaskIcon name="trash" />Delete</button>
        {task.output && <button className="task-react-button task-react-primary" type="button" disabled={busy} onClick={onShowOutput}><TaskIcon name="file" />View AI output</button>}
      </footer>
    </TaskModal>
  );
}

export function TaskOutput({ task, onClose }: { task: Task; onClose: () => void }) {
  const schedule = scheduleText(task);
  return (
    <TaskModal title={task.title} size="output" onClose={onClose}
      actions={task.output && <button className="task-react-button" type="button" onClick={() => downloadOutput(task)}><TaskIcon name="download" />Download</button>}>
      <div className="task-react-output-meta">
        <span>{describeStatus(task)}</span>
        {schedule && <span>{schedule}</span>}
        {task.tools.map(tool => <span key={tool}>{describeTool(tool)}</span>)}
      </div>
      <div className="task-react-modal-body task-react-markdown">
        {task.output ? (
          <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
            a: ({ href, children }) => href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
            img: ({ alt, src }) => <img alt={alt ?? ''} src={src} loading="lazy" referrerPolicy="no-referrer" />,
            table: ({ children }) => <div className="task-react-table"><table>{children}</table></div>,
          }}>{task.output}</ReactMarkdown>
        ) : <p className="task-react-muted">This task has no saved output.</p>}
      </div>
    </TaskModal>
  );
}
