import { useEffect, useReducer, useRef, useState } from 'react';

export type Loaded<T> =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; value: T };

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'The request could not be completed. Try again.';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function object(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

export function list(value: unknown, field: string): unknown[] {
  const items = object(value)?.[field];
  if (!Array.isArray(items)) throw new Error('The server returned an unreadable response.');
  return items;
}

export function contentText(value: unknown): string {
  if (typeof value === 'string') return value;
  return value === null || value === undefined ? '' : JSON.stringify(value, null, 2) ?? '';
}

export function optionalText(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function httpsUrl(value: unknown) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch {
    return undefined;
  }
}

export function dateText(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') return '';
  const date = new Date(typeof value === 'number' && value < 10_000_000_000 ? value * 1000 : value);
  return Number.isFinite(date.valueOf()) ? date.toLocaleString() : '';
}

export function sizeText(bytes: unknown) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const truncated = bytes / 1024 / 1024;
  return `${truncated.toFixed(truncated >= 10 ? 0 : 1)} MB`;
}

export function useServiceData<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<Loaded<T>>({ kind: 'loading' });
  const ongoing = useRef<AbortController | null>(null);
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);

  useEffect(() => {
    const controller = new AbortController();
    ongoing.current = controller;
    setState({ kind: 'loading' });
    void load(controller.signal).then(
      value => { if (!controller.signal.aborted) setState({ kind: 'ready', value }); },
      error => { if (!controller.signal.aborted) setState({ kind: 'error', message: errorText(error) }); },
    );
    return () => controller.abort();
  }, [load, revision]);

  function replace(value: T) {
    ongoing.current?.abort();
    setState({ kind: 'ready', value });
  }
  return { state, refresh, replace };
}
