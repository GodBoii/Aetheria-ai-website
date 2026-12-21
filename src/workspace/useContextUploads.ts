import { useEffect, useEffectEvent, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { ApiRequest } from '../account-api';
import { contentPage, resolveContent } from '../history/session-content';
import type { HistoryFile } from '../history/history-data';
import { attachmentError, maxAttachments, maxAttachmentSize } from './attachment-files';

async function downloadUpload(item: HistoryFile, signal: AbortSignal, remaining: number) {
  const url = item.links.find(link => link.label === 'Open file')?.href;
  if (!url?.startsWith('https://')) throw new Error('Missing signed upload link');
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  if (!response.ok || !response.body) throw new Error('Upload unavailable');
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let bytes = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > remaining) {
      await reader.cancel();
      throw new Error('Context attachment size limit reached');
    }
    chunks.push(chunk.value);
  }
  return new File(chunks, item.name, { type: item.mimeType || response.headers.get('content-type') || '', lastModified: 0 });
}

export function useContextUploads(request: ApiRequest, context: readonly { id: string }[], files: File[],
  setFiles: Dispatch<SetStateAction<File[]>>, ultra: boolean) {
  const owners = useRef(new WeakMap<File, { upload: string; chats: Set<string> }>());
  const completed = useRef(new Set<string>());
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState('');
  const selection = JSON.stringify(context.map(item => item.id));
  const current = useEffectEvent(() => ({ files, ultra }));
  useEffect(() => {
    const ids: string[] = JSON.parse(selection);
    const selected = new Set(ids);
    for (const id of completed.current) if (!selected.has(id)) completed.current.delete(id);
    // The same upload can belong to multiple chats selected in separate History visits.
    const seen = new Map<string, Set<string>>();
    const retained = current().files.filter(file => {
      const owner = owners.current.get(file);
      if (!owner) return true;
      for (const id of owner.chats) if (!selected.has(id)) owner.chats.delete(id);
      if (!owner.chats.size) return false;
      seen.set(owner.upload, owner.chats);
      return true;
    });
    if (retained.length !== current().files.length) setFiles(retained);
    const pending = ids.filter(id => !completed.current.has(id));
    setNotice('');
    setRestoring(Boolean(pending.length));
    if (!pending.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function restore() {
      const restored: File[] = [];
      let remaining = maxAttachmentSize - retained.reduce((sum, file) => sum + (owners.current.has(file) ? file.size : 0), 0);
      let skipped = false;
      for (const id of pending) {
        let offset: number | undefined = 0;
        try {
          while (offset !== undefined) {
            const page = await contentPage(request, id, offset, signal);
            offset = page.next ?? undefined;
            for (const row of page.files) {
              if (signal.aborted) return;
              if (!row.id.startsWith('upload-') || row.computerOutput) continue;
              const existing = seen.get(row.id);
              if (existing) {
                existing.add(id);
                continue;
              }
              if (retained.length + restored.length >= maxAttachments || remaining <= 0) {
                skipped = true;
                offset = undefined;
                break;
              }
              try {
                const item = await resolveContent(request, id, row, signal);
                const file = await downloadUpload(item, signal, remaining);
                if (attachmentError(file, current().ultra)) { skipped = true; continue; }
                const chats = new Set([id]);
                seen.set(row.id, chats);
                remaining -= file.size;
                owners.current.set(file, { upload: row.id, chats });
                restored.push(file);
              } catch {
                if (signal.aborted) return;
                skipped = true;
              }
            }
          }
        } catch {
          if (signal.aborted) return;
          skipped = true;
        }
      }
      if (signal.aborted) return;
      for (const id of pending) completed.current.add(id);
      const latest = current();
      const accepted = restored.filter(file => !attachmentError(file, latest.ultra)).slice(0, maxAttachments - latest.files.length);
      if (accepted.length) setFiles(previous => [...previous, ...accepted].slice(0, maxAttachments));
      if (skipped || accepted.length < restored.length) setNotice('Some previous uploads were unavailable, unsupported or over the limit. Review attachments before sending.');
      setRestoring(false);
    }
    void restore();
    return () => controller.abort();
  }, [selection, request, setFiles]);
  return { restoring, notice, clearNotice: () => setNotice('') };
}
