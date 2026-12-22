import { supabase } from '../auth/session';

export const taskTools = [
  { id: 'internet_search', label: 'Web Search', icon: 'search' },
  { id: 'browser', label: 'Browser', icon: 'browser' },
  { id: 'email', label: 'Email', icon: 'email' },
  { id: 'google_drive', label: 'Drive', icon: 'file' },
  { id: 'google_sheets', label: 'Sheets', icon: 'sheets' },
  { id: 'github', label: 'GitHub', icon: 'github' },
] as const;

export const taskPriorities = ['low', 'medium', 'high'] as const;
export const taskStatuses = ['pending', 'in_progress', 'completed', 'cancelled', 'failed'] as const;
export const taskRepeats = {
  none: "Don't repeat (run once)",
  daily: 'Every day',
  weekdays: 'Weekdays (Mon–Fri)',
  weekly: 'Every week',
  monthly: 'Every month',
  custom: 'Custom interval',
};
export const taskIntervalUnits = ['hours', 'days', 'weeks'] as const;

export type TaskPriority = typeof taskPriorities[number];
export type TaskStatus = typeof taskStatuses[number];
export type TaskRepeat = keyof typeof taskRepeats;
export type TaskIntervalUnit = typeof taskIntervalUnits[number];

export interface Task {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  deadline: string | null;
  tags: string[];
  createdAt: string | null;
  completedAt: string | null;
  output: string | null;
  metadata: Record<string, unknown>;
  scheduleTime: string;
  scheduleDate: string;
  timezone: string;
  repeat: TaskRepeat;
  interval: { value: number; unit: TaskIntervalUnit } | null;
  tools: string[];
  instructions: string;
}

export interface TaskDraft {
  title: string;
  description: string;
  priority: TaskPriority;
  tags: string;
  scheduleTime: string;
  scheduleDate: string;
  repeat: TaskRepeat;
  intervalValue: string;
  intervalUnit: TaskIntervalUnit;
  tools: string[];
  instructions: string;
}

const columns = 'id,text,description,priority,status,deadline,tags,created_at,completed_at,task_work,metadata';
const clockFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const statusLabels: Record<TaskStatus, string> = {
  pending: 'Pending',
  in_progress: 'Running',
  completed: 'Completed',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fieldString(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function fieldList(value: unknown) {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item !== ''))] : [];
}

function isoDate(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
}

function scheduleTime(value: unknown) {
  const time = fieldString(value);
  return /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.test(time) ? time.slice(0, 5) : '';
}

function scheduleDay(value: unknown) {
  const date = fieldString(value);
  return /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) ? date : '';
}

function localDate(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

function localTime(date: Date) {
  return [date.getHours(), date.getMinutes()].map(part => String(part).padStart(2, '0')).join(':');
}

export function isTaskRepeat(value: unknown): value is TaskRepeat {
  return typeof value === 'string' && Object.hasOwn(taskRepeats, value);
}

export function parseTask(value: unknown): Task | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.text !== 'string') return null;
  const metadata = isRecord(value.metadata) ? value.metadata : {};
  const priority = taskPriorities.find(option => option === value.priority) ?? 'medium';
  const status = taskStatuses.find(option => option === value.status) ?? 'pending';
  const deadline = isoDate(value.deadline);
  const schedule = deadline ? new Date(deadline) : null;
  const repeat = isTaskRepeat(metadata.repeat) ? metadata.repeat : 'none';
  const custom = isRecord(metadata.custom_interval) ? metadata.custom_interval : {};
  const intervalUnit = taskIntervalUnits.find(unit => unit === custom.unit);
  const intervalValue = custom.value;
  const interval = repeat === 'custom' && intervalUnit && typeof intervalValue === 'number' && Number.isSafeInteger(intervalValue) && intervalValue > 0
    ? { value: intervalValue, unit: intervalUnit }
    : null;
  return {
    id: value.id,
    title: value.text,
    description: fieldString(value.description),
    priority,
    status,
    deadline,
    tags: fieldList(value.tags),
    createdAt: isoDate(value.created_at),
    completedAt: isoDate(value.completed_at),
    output: typeof value.task_work === 'string' && value.task_work.trim() ? value.task_work : null,
    metadata,
    scheduleTime: scheduleTime(metadata.schedule_time) || (schedule ? localTime(schedule) : ''),
    scheduleDate: scheduleDay(metadata.schedule_date) || (schedule ? localDate(schedule) : ''),
    timezone: fieldString(metadata.user_timezone),
    repeat,
    interval,
    tools: fieldList(metadata.tools),
    instructions: fieldString(metadata.custom_instructions),
  };
}

export function describeStatus(task: Task) {
  return interrupted(task) ? 'Interrupted' : statusLabels[task.status];
}

export function describeRepeat(task: Task) {
  if (task.repeat === 'none') return '';
  if (task.interval) {
    const unit = task.interval.value === 1 ? task.interval.unit.slice(0, -1) : task.interval.unit;
    return `Every ${task.interval.value} ${unit}`;
  }
  return taskRepeats[task.repeat];
}

export function describeTime(value: string | null) {
  return value ? clockFormat.format(new Date(value)) : '';
}

export function describeTool(id: string) {
  return taskTools.find(tool => tool.id === id)?.label ?? id.replaceAll('_', ' ');
}

export function defaultTaskDraft(task?: Task): TaskDraft {
  return {
    title: task?.title ?? '',
    description: task?.description ?? '',
    priority: task?.priority ?? 'medium',
    tags: task?.tags.join(', ') ?? '',
    scheduleTime: task?.scheduleTime ?? '09:00',
    scheduleDate: task?.scheduleDate ?? '',
    repeat: task?.repeat ?? 'none',
    intervalValue: String(task?.interval?.value ?? 2),
    intervalUnit: task?.interval?.unit ?? 'days',
    tools: task?.tools ?? ['internet_search'],
    instructions: task?.instructions ?? '',
  };
}

function taskFields(draft: TaskDraft, previous?: Task) {
  const text = draft.title.trim();
  if (!text) throw new Error('Enter a task name.');
  const intervalValue = Number(draft.intervalValue);
  const scheduleChanged = !previous || draft.scheduleDate !== previous.scheduleDate ||
    draft.scheduleTime !== previous.scheduleTime;
  const repeatChanged = !previous || draft.repeat !== previous.repeat ||
    (draft.repeat === 'custom' && (intervalValue !== previous.interval?.value || draft.intervalUnit !== previous.interval?.unit));
  const schedule = scheduleChanged || repeatChanged ? taskSchedule(draft, intervalValue) : null;

  return {
    text,
    description: draft.description.trim() || null,
    priority: draft.priority,
    tags: [...new Set(draft.tags.split(',').map(tag => tag.trim()).filter(Boolean))],
    ...(scheduleChanged && schedule && { deadline: schedule.next_run_at }),
    metadata: {
      source: 'pwa',
      ...previous?.metadata,
      ...(schedule && !scheduleChanged
        ? { repeat: schedule.repeat, custom_interval: schedule.custom_interval }
        : schedule),
      tools: draft.tools,
      custom_instructions: draft.instructions.trim() || null,
    },
  };
}

function taskSchedule(draft: TaskDraft, intervalValue: number) {
  const now = new Date();
  const time = draft.scheduleTime || (draft.scheduleDate ? '00:00' : '');
  let date = draft.scheduleDate;
  const nextRunDate = time ? new Date(`${date || localDate(now)}T${time}:00`) : null;
  if (nextRunDate && !Number.isFinite(nextRunDate.getTime())) throw new Error('Enter a valid date and time.');
  if (nextRunDate && !date && nextRunDate < now) nextRunDate.setDate(nextRunDate.getDate() + 1);
  if (nextRunDate && !date) {
    if (draft.repeat === 'weekdays') {
      while (nextRunDate.getDay() === 0 || nextRunDate.getDay() === 6) nextRunDate.setDate(nextRunDate.getDate() + 1);
    }
    date = localDate(nextRunDate);
  }

  if (draft.repeat === 'custom') {
    const intervalHours = { hours: 1, days: 24, weeks: 168 }[draft.intervalUnit];
    if (!Number.isSafeInteger(intervalValue) || intervalValue < 1) throw new Error('Enter a positive whole-number interval.');
    const followingRun = Math.max(now.valueOf(), nextRunDate?.valueOf() ?? 0) + intervalValue * intervalHours * 3_600_000;
    if (followingRun > Date.parse('9999-12-31T23:59:59Z')) throw new Error('Choose a shorter repeat interval.');
  }
  return {
    repeat: draft.repeat === 'none' ? null : draft.repeat,
    custom_interval: draft.repeat === 'custom' ? { value: intervalValue, unit: draft.intervalUnit } : null,
    schedule_time: time || null,
    schedule_date: date || null,
    next_run_at: nextRunDate?.toISOString() ?? null,
    user_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    tz_offset_minutes: (nextRunDate ?? now).getTimezoneOffset(),
  };
}

export async function fetchTasks(userId: string, signal: AbortSignal) {
  const { data, error } = await supabase.from('tasks').select(columns)
    .eq('user_id', userId).order('created_at', { ascending: false })
    .abortSignal(signal);
  if (error) throw new Error('Could not load your tasks. Try again.');
  return (data ?? []).map(parseTask).filter((task): task is Task => task !== null);
}

export async function saveTask(userId: string, id: string, draft: TaskDraft, signal: AbortSignal, previous?: Task) {
  const fields = taskFields(draft, previous);
  if (previous) {
    const { data, error } = await supabase.from('tasks')
      .update(fields).eq('id', id).eq('user_id', userId).eq('status', previous.status)
      .select(columns).abortSignal(signal).maybeSingle();
    return checkedMutation(data, error, 'Could not save changes to the task.');
  }

  const { data, error } = await supabase.from('tasks').insert({
    ...fields,
    id,
    user_id: userId,
    status: 'pending',
    created_at: new Date().toISOString(),
  }).select(columns).abortSignal(signal).maybeSingle();

  // A timed-out insert may already have reached the database.
  if (error?.code === '23505') {
    const existing = await supabase.from('tasks').select(columns)
      .eq('id', id).eq('user_id', userId).abortSignal(signal).maybeSingle();
    const saved = checkedMutation(existing.data, existing.error, 'Could not confirm that the task was created.');
    const original = taskFields(defaultTaskDraft(saved));
    if (JSON.stringify(original) !== JSON.stringify(fields)) {
      throw new Error('The earlier task was created with different details. Copy your changes and edit that task.');
    }
    return saved;
  }

  return checkedMutation(data, error, 'Could not create the task.');
}

export function interrupted(task: Task) {
  return task.status === 'cancelled' && task.metadata.interrupted === true;
}

export async function toggleTaskStatus(userId: string, task: Task, signal: AbortSignal) {
  if (task.status === 'in_progress') {
    const { data, error } = await supabase.from('tasks').update({
      status: 'cancelled', metadata: { ...task.metadata, interrupted: true },
    }).eq('id', task.id).eq('user_id', userId).eq('status', 'in_progress')
      .is('metadata->>scheduled_run', null).select(columns).abortSignal(signal).maybeSingle();
    return checkedMutation(data, error, 'Could not mark the task interrupted.');
  }
  const retry = interrupted(task);
  const status = retry || task.status === 'completed' ? 'pending' : 'completed';
  const { data, error } = await supabase.from('tasks').update({
    status,
    ...(retry && { metadata: { ...task.metadata, interrupted: false } }),
    completed_at: status === 'completed' ? new Date().toISOString() : null,
  }).eq('id', task.id).eq('user_id', userId).eq('status', task.status)
    .select(columns).abortSignal(signal).maybeSingle();
  return checkedMutation(data, error, 'Could not update the task status.');
}

export async function removeTask(userId: string, task: Task, signal: AbortSignal) {
  const { data, error } = await supabase.from('tasks').delete()
    .eq('id', task.id).eq('user_id', userId).eq('status', task.status)
    .select('id').abortSignal(signal).maybeSingle();
  if (error) throw new Error('Could not delete the task. Try again.');
  if (!data) throw new Error('The task changed before it could be deleted. Reopen it and try again.');
}

function checkedMutation(data: unknown, error: unknown, fallback: string) {
  if (error) throw new Error(fallback);
  const task = parseTask(data);
  if (!task) throw new Error('The task changed. Reopen it and try again.');
  return task;
}
