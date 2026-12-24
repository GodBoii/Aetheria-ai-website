import { useLayoutEffect, useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import { BrowserActivity } from '../workspace/BrowserActivity';
import { attachmentError, fileKey, maxAttachments } from '../workspace/attachment-files';
import type { BrowserSnapshot, RunStatus, TurnRequest } from '../workspace/useConversation';

interface Props {
  onSend: (input: TurnRequest) => Promise<void>;
  onStop: () => void;
  inactive: boolean;
  connected: boolean;
  stage: RunStatus;
  browserFrames: readonly BrowserSnapshot[];
}

export function HistoryReply({ onSend, onStop, inactive, connected, stage, browserFrames }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const canSend = Boolean(draft.trim() || files.length);
  const canSubmit = canSend && connected && !submitting && stage === 'ready';
  const busy = submitting || stage !== 'ready';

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

  async function send() {
    if (!expanded || !canSubmit) return;
    setSubmitting(true);
    setError('');
    try {
      await onSend({ prompt: draft.trim(), files, memory: true, plan: false, ultra: false });
      setDraft('');
      setFiles([]);
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === 'AbortError')) {
        setError(failure instanceof Error ? failure.message : 'Could not send your message.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <footer className="history-reply" inert={inactive} data-has-draft={Boolean(draft || files.length) || undefined} data-update-blocked={Boolean(draft || canSend || busy) || undefined}>
      {browserFrames.length > 0 && <BrowserActivity frames={browserFrames} />}
      <form className="history-reply-pill" data-expanded={expanded} aria-label="Continue conversation"
        onSubmit={event => {
          event.preventDefault();
          void send();
        }}
        onKeyDown={event => {
          if (!expanded || busy || event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          setExpanded(false);
          requestAnimationFrame(() => trigger.current?.focus());
        }}>
        <span className="history-reply-particles" aria-hidden="true" />
        {!expanded ? (
          <button ref={trigger} className="history-reply-trigger" type="button" aria-expanded="false"
            onClick={() => setExpanded(true)}>{canSend ? 'Continue your draft' : 'Ask anything'}</button>
        ) : (
          <>
            {files.length > 0 && <ul className="history-reply-files" aria-label="Attachments">
              {files.map(file => <li key={fileKey(file)}>
                <span title={file.name}>{file.name}</span>
                <button type="button" disabled={submitting} aria-label={`Remove ${file.name}`} onClick={() => {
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
              <button className="history-reply-add" type="button" disabled={submitting} aria-label="Attach files" title="Attach files"
                onClick={() => picker.current?.click()}><HomeIcon name="plus" /></button>
              <textarea ref={editor} aria-label="Ask anything" placeholder="Ask anything" rows={1}
                enterKeyHint="send" value={draft} readOnly={submitting} onChange={event => setDraft(event.target.value)}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                  event.preventDefault();
                  if (canSubmit) event.currentTarget.form?.requestSubmit();
                }} />
              {stage === 'ready' ? (
                <button className="history-reply-send" type="submit" aria-label="Send message" title="Send message"
                  disabled={!canSubmit}><HomeIcon name="send" /></button>
              ) : (
                <button className="history-reply-send" type="button" aria-label="Stop response" title="Stop response"
                  disabled={stage === 'stopping'} onClick={onStop}>
                  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg>
                </button>
              )}
            </div>
          </>
        )}
      </form>
    </footer>
  );
}
