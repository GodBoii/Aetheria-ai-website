import type { ApiRequest } from '../account-api';
import { parseHistoryFiles, type HistoryFile } from '../history/history-data';
import { isRecord } from '../onboarding/model';
import { backendUrl } from '../runtime-config';

export type Presentation = { filename: string } & ({ id: string; url?: string } | { id?: undefined; url: string; upload?: { conversationId: string; fileId: string } });

function address(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return;
  try {
    const url = new URL(value, backendUrl);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch { return; }
}

export function parsePresentation(value: unknown): Presentation | null {
  if (!isRecord(value)) return null;
  const filename = typeof value.filename === 'string' && value.filename ? value.filename : 'Presentation.pptx';
  const url = address(value.download_url)?.href;
  if (typeof value.artifact_id === 'string' && value.artifact_id) return { id: value.artifact_id, filename, url };
  return url ? { filename, url } : null;
}

export function uploadedPresentation(file: HistoryFile) {
  if (!file.id.startsWith('upload-') || !/\.pptx$/i.test(file.name)) return;
  return address(file.links.find(link => link.label === 'Open file')?.href)?.href;
}

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function presentationLink(href: string, label: string): Presentation | null {
  if (!/^https:\/\//i.test(href)) return null;
  const url = address(href);
  if (!url) return null;
  const tag = /^#(deck|file)=(.+)$/i.exec(url.hash);
  const taggedId = tag && uuid.test(tag[2]) ? tag[2] : undefined;
  const media = url.origin === new URL(backendUrl).origin && url.pathname.startsWith('/api/media/read/');
  const signed = /[?&]X-Amz-Signature=/i.test(url.search);
  let name = url.pathname.split('/').pop() ?? '';
  try { name = decodeURIComponent(name); } catch { /* Keep literal escapes. */ }
  if (!(taggedId && tag?.[1].toLowerCase() === 'deck')
    && !((media || signed || taggedId) && (/\.pptx$/i.test(name) || /\bPowerPoint\b|\.pptx$/i.test(label)))) return null;
  const legacy = url.pathname.match(/\/artifacts\/([^/]+)\/[^/]+$/i)?.[1];
  const filename = /\.pptx$/i.test(name) ? name : /\.pptx$/i.test(label) ? label : 'Presentation.pptx';
  return parsePresentation({ artifact_id: taggedId ?? (legacy && uuid.test(legacy) ? legacy : undefined), download_url: href, filename });
}

export async function deckAddress(deck: Presentation, request: ApiRequest, signal: AbortSignal) {
  if (deck.id) {
    const result = await request('/api/sandbox/artifacts/' + encodeURIComponent(deck.id), { signal });
    const artifact = isRecord(result) ? result.artifact : null;
    const url = isRecord(artifact) && address(artifact.download_url ?? artifact.signed_url);
    if (url) return url.href;
  }
  if (deck.id === undefined && deck.upload) {
    const { conversationId, fileId } = deck.upload;
    const content = await request('/api/sessions/' + encodeURIComponent(conversationId) + '/content', { signal });
    const file = parseHistoryFiles(content).find(item => item.id === fileId);
    const renewed = file && uploadedPresentation(file);
    if (!renewed) throw new Error('Upload unavailable');
    return renewed;
  }
  if (deck.url) return deck.url;
  throw new Error('Download unavailable');
}

export class DeckTooLarge extends Error {}

export async function readDeck(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok || !response.body) throw new Error('Deck unavailable');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 20 * 1024 * 1024) {
      await reader.cancel();
      throw new DeckTooLarge('Preview supports presentations up to 20 MB.');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
