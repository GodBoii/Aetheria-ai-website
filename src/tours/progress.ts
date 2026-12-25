import type { ApiRequest } from '../account-api';
import { guides, type Tour } from './catalog';

export type Preference = 'tips' | 'announcements';
type Key = Tour | Preference;
type Status = 'active' | 'completed' | 'skipped' | 'deferred';
type Entry = { status: Status | 'on' | 'off'; step: number; version: number; updated: string; pending: boolean };
export type Progress = Partial<Record<Key, Entry>>;

// These IDs are shared with the desktop client and the authenticated onboarding API.
const ids = {
  welcome: 'welcome', tasks: 'tasks', coder: 'coder', creation: 'creation', video: 'video',
  files: 'attachments', news: 'creation-news', tips: 'tips-enabled', announcements: 'news-enabled',
} satisfies Record<Key, string>;
const keys = Object.keys(ids) as Key[];
const setting = (key: Key): key is Preference => key === 'tips' || key === 'announcements';
const version = (key: Key) => setting(key) ? 1 : guides[key].version;
const finished = (row?: Entry) => row?.status === 'completed' || row?.status === 'skipped';
const validTime = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

function parse(rows: unknown, local = false): Progress {
  const progress: Progress = {};
  if (!Array.isArray(rows)) return progress;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const key = keys.find(k => ids[k] === row.id);
    if (!key || row.version !== version(key) || !validTime(row.updated) || !Number.isInteger(row.step) || row.step < 0) continue;
    if (setting(key)) {
      if (row.step !== 0 || !['on', 'off'].includes(row.status)) continue;
    } else if (row.step >= guides[key].steps.length || !['active', 'skipped', 'completed', 'deferred'].includes(row.status)) continue;
    progress[key] = { status: row.status, version: row.version, step: row.step, updated: row.updated, pending: local && row.pending === true };
  }
  return progress;
}

export function eligible(progress: Progress, tour: Tour) {
  const row = progress[tour];
  return !row || row.status === 'active' || (row.status === 'deferred' && Date.now() - Date.parse(row.updated) >= 7 * 86400000);
}

export function tourStore(userId: string, request: ApiRequest) {
  const cacheKey = 'aetheria.tours.' + userId;
  const path = '/api/product-tours';
  let progress: Progress = {};
  try { progress = parse(JSON.parse(localStorage.getItem(cacheKey) ?? '[]'), true); }
  catch { console.warn('Tour history unavailable in this browser.'); }

  function cache() {
    try {
      const rows = keys.filter(k => progress[k]).map(k => ({ id: ids[k], ...progress[k] }));
      localStorage.setItem(cacheKey, JSON.stringify(rows));
    } catch { console.warn('Could not cache tour history.'); }
  }

  let queue = Promise.resolve();
  function sync(load = false) {
    queue = queue.then(async () => {
      if (load) {
        const result = await request(path, { timeoutMs: 5000 });
        if (!result || typeof result !== 'object' || !('tours' in result) || !Array.isArray(result.tours)) {
          throw new Error('Invalid tour history');
        }
        const remote = parse(result.tours);
        for (const key of keys) {
          const row = remote[key];
          if (row && (finished(row) || (!progress[key]?.pending && !finished(progress[key])))) {
            progress = { ...progress, [key]: row };
          }
        }
        cache();
      }
      for (const key of keys) {
        const row = progress[key];
        if (!row?.pending) continue;
        const { version, step, status } = row;
        const result = await request(path + '/' + ids[key], { method: 'PUT', body: { version, step, status }, timeoutMs: 5000 });
        if (!result || typeof result !== 'object' || !('updated' in result) || !validTime(result.updated)) {
          throw new Error('Missing tour timestamp');
        }
        if (progress[key] === row) {
          progress = { ...progress, [key]: { ...row, updated: result.updated, pending: false } };
          cache();
        }
      }
    }).catch(() => console.warn('Tour sync unavailable. Using progress from this device.'));
    return queue;
  }

  return {
    get current() { return progress; },
    refresh: () => sync(true),
    save(...[id, status, step = 0]: [Tour, Status, number?] | [Preference, 'on' | 'off']) {
      const previous = progress[id];
      // A replay should never reset a completed tour on this or another device.
      if (finished(previous) || (previous?.status === status && previous.step === step)) return;
      progress = { ...progress, [id]: { version: version(id), status, step, updated: new Date().toISOString(), pending: true } };
      cache();
      void sync();
    },
  };
}
