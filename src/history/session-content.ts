import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';
import { parseHistoryFiles, type HistoryFile } from './history-data';

function endpoint(id: string) {
  return '/api/sessions/' + encodeURIComponent(id) + '/content';
}

export async function contentPage(request: ApiRequest, id: string, offset: number, signal: AbortSignal) {
  const result = await request(endpoint(id) + '?metadata_only=true&page_limit=40&offset=' + offset, { signal });
  const next = isRecord(result) ? result.next_offset : undefined;
  if (next != null && (typeof next !== 'number' || !Number.isSafeInteger(next) || next <= offset)) {
    throw new Error('Invalid conversation content offset.');
  }
  return { files: parseHistoryFiles(result), next };
}

export async function resolveContent(request: ApiRequest, id: string, file: HistoryFile, signal: AbortSignal) {
  if (!file.deferredId || file.artifactId) return file;
  const result = await request(endpoint(id) + '?item_id=' + encodeURIComponent(file.deferredId), { signal });
  const resolved = parseHistoryFiles(result).find(row => row.id === file.id);
  if (!resolved || (!resolved.links.length && !resolved.artifactId)) throw new Error('Content is no longer available.');
  return resolved;
}
