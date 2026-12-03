import { useLayoutEffect, useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import { attachmentError, fileKey, maxAttachments } from '../workspace/attachment-files';
import type { TurnRequest } from '../workspace/useConversation';

export function HistoryReply({ onSend, inactive }: { onSend: (input: TurnRequest) => void; inactive: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const canSend = Boolean(draft.trim() || files.length);

  useLayoutEffect(() => {
    if (expanded) editor.current?.focus();
  }, [expanded]);

  function addFiles(incoming: FileList) {
    const next = new Map(files.map(file => [fileKey(file), file]));
    const errors = new Set<string>();
    for (const file of incoming) {
      const key = fileKey(file);
      if (next.has(key)) continue;
      const issue = attachmentError(file, false) ?? (next.size >= maxAttachments ? `Attach up to ${maxAttachments} files.` : undefined);
      if (issue) errors.add(issue);
      else next.set(key, file);
    }
    setFiles([...next.values()]);
    setError([...errors].join(' '));
  }

  return (
    <footer className="history-reply" inert={inactive}>
      <form className="history-reply-pill" data-expanded={expanded} aria-label="Continue conversation"
        onSubmit={event => {
          event.preventDefault();
          if (expanded && canSend) onSend({ prompt: draft.trim(), files, memory: true, plan: false, ultra: false });
        }}
        onKeyDown={event => {
          if (!expanded || event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          setExpanded(false);
          requestAnimationFrame(() => trigger.current?.focus());
        }}>
        {!expanded ? (
          <button ref={trigger} className="history-reply-trigger" type="button" aria-expanded="false"
            onClick={() => setExpanded(true)}>{canSend ? 'Continue your draft' : 'Ask anything'}</button>
        ) : (
          <>
            {files.length > 0 && <ul className="history-reply-files" aria-label="Attachments">
              {files.map(file => <li key={fileKey(file)}>
                <span title={file.name}>{file.name}</span>
                <button type="button" aria-label={`Remove ${file.name}`} onClick={() => {
                  setFiles(current => current.filter(item => item !== file));
                  setError('');
                }}><HomeIcon name="close" /></button>
              </li>)}
            </ul>}
            {error && <p role="alert">{error}</p>}
            <div className="history-reply-controls">
              <input ref={picker} type="file" multiple hidden onChange={event => {
                if (event.currentTarget.files) addFiles(event.currentTarget.files);
                event.currentTarget.value = '';
              }} />
              <button className="history-reply-add" type="button" aria-label="Attach files" title="Attach files"
                onClick={() => picker.current?.click()}><HomeIcon name="plus" /></button>
              <textarea ref={editor} aria-label="Ask anything" placeholder="Ask anything" rows={1}
                enterKeyHint="send" value={draft} onChange={event => setDraft(event.target.value)}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  if (canSend) event.currentTarget.form?.requestSubmit();
                }} />
              <button className="history-reply-send" type="submit" aria-label="Send message" title="Send message"
                disabled={!canSend}><HomeIcon name="send" /></button>
            </div>
          </>
        )}
      </form>
    </footer>
  );
}
