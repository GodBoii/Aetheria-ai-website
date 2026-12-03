import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import type { ApiRequest } from '../../account-api';
import './support.css';

const imageTypes = ['image/jpeg', 'image/png', 'image/gif'];
const maxAttachments = 3;
const maxImageBytes = 5 * 1024 * 1024;
const maxDescriptionLength = 10_000;
const formatCount = new Intl.NumberFormat();

type Intent = 'problem' | 'idea';
type FeedbackState =
  | { kind: 'idle' | 'sending' | 'sent' }
  | { kind: 'error'; message: string };

interface Attachment {
  id: string;
  file: File;
}

const prompts = {
  problem: {
    choice: "Something’s not working",
    icon: 'M7 17 17 7M7 7h10v10',
    title: 'What happened?',
    titlePlaceholder: 'e.g. My project won’t open',
    descriptionPlaceholder: 'Start wherever it went sideways…',
    descriptionHint: 'What did you try, and what did you expect to happen?',
  },
  idea: {
    choice: 'I have an idea',
    icon: 'M12 5v14M5 12h14',
    title: 'What are you thinking?',
    titlePlaceholder: 'e.g. A shortcut for my daily tasks',
    descriptionPlaceholder: 'There should be a way to…',
    descriptionHint: 'What would you like to do, and how would it help?',
  },
} satisfies Record<Intent, Record<string, string>>;

function SupportIcon({ path, className }: { path: string; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true" fill="none"><path d={path} /></svg>;
}

function ImagePreview({ attachment, disabled, onRemove }: {
  attachment: Attachment;
  disabled: boolean;
  onRemove: () => void;
}) {
  const [preview, setPreview] = useState<string>();
  const { file } = attachment;

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <figure>
      {preview && <img src={preview} alt="" width={160} height={96} />}
      <figcaption title={file.name}>{file.name}</figcaption>
      <button type="button" disabled={disabled} onClick={onRemove} aria-label={`Remove ${file.name}`}>Remove</button>
    </figure>
  );
}

function feedbackText(state: FeedbackState) {
  switch (state.kind) {
    case 'idle': return '';
    case 'sending': return 'Sending your feedback…';
    case 'sent': return 'Feedback sent. Thanks for helping shape Aetheria.';
    case 'error': return state.message;
  }
}

export function SupportPanel({ request, active }: { request: ApiRequest; active: boolean }) {
  const id = useId();
  const [intent, setIntent] = useState<Intent>('problem');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [feedback, setFeedback] = useState<FeedbackState>({ kind: 'idle' });
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const saving = useRef<AbortController | null>(null);
  const busy = feedback.kind === 'sending';
  const prompt = prompts[intent];

  useEffect(() => () => saving.current?.abort(), []);

  function clearFeedback() {
    setFeedback({ kind: 'idle' });
  }

  function attach(files: FileList) {
    if (!files.length || saving.current) return;
    if (files.length + attachments.length > maxAttachments) {
      setFeedback({ kind: 'error', message: 'Attach up to three images. Remove an image before adding another.' });
      return;
    }
    const selectedFiles = Array.from(files);
    if (selectedFiles.some(file => !imageTypes.includes(file.type) || file.size === 0 || file.size > maxImageBytes)) {
      setFeedback({ kind: 'error', message: 'Choose PNG, JPG, or GIF images no larger than 5 MB each.' });
      return;
    }
    setAttachments(current => [...current, ...selectedFiles.map(file => ({ id: crypto.randomUUID(), file }))]);
    clearFeedback();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;

    const title = subject.trim();
    const message = description.trim();
    if (!title || !message) {
      setFeedback({ kind: 'error', message: 'Enter a title and message.' });
      event.currentTarget.querySelector<HTMLElement>(!title ? 'input[type="text"]' : 'textarea')?.focus();
      return;
    }

    const controller = new AbortController();
    saving.current = controller;
    setFeedback({ kind: 'sending' });
    try {
      const body = new FormData();
      body.set('subject', title);
      body.set('description', message);
      for (const { file } of attachments) body.append('images', file);
      const result = await request('/api/feedback', { method: 'POST', body, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) {
        throw new Error('Could not confirm delivery. Your draft has been kept.');
      }
      setIntent('problem');
      setSubject('');
      setDescription('');
      setAttachments([]);
      setFeedback({ kind: 'sent' });
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error && !['TimeoutError', 'AbortError', 'TypeError'].includes(error.name)
        ? error.message
        : 'Could not confirm delivery. Your draft has been kept. Check your connection before trying again.';
      setFeedback({ kind: 'error', message });
    } finally {
      saving.current = null;
    }
  }

  return (
    <section className="account-support" aria-labelledby={`${id}-heading`} hidden={!active}>
      <header className="account-support-header">
        <span>Support desk</span>
        <h3 id={`${id}-heading`}>Let's sort it out.</h3>
        <p>A snag, a question, or a what-if. Send it our way.</p>
      </header>
      <form
        aria-busy={busy}
        onSubmit={event => void submit(event)}
        onInvalid={() => setFeedback({ kind: 'error', message: 'Add a title and message before sending.' })}
        onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
        onDrop={event => event.preventDefault()}
      >
        <fieldset className="account-support-intent" disabled={busy}>
          <legend>What brings you here?</legend>
          {(['problem', 'idea'] satisfies Intent[]).map(kind => (
            <label key={kind}>
              <input type="radio" name={`${id}-intent`} value={kind} checked={intent === kind} onChange={() => { setIntent(kind); clearFeedback(); }} />
              <span>{prompts[kind].choice}<SupportIcon path={prompts[kind].icon} /></span>
            </label>
          ))}
        </fieldset>
        <div className="account-support-field">
          <label htmlFor={`${id}-subject`}>Give it a title</label>
          <input id={`${id}-subject`} type="text" value={subject} disabled={busy} required maxLength={120}
            placeholder={prompt.titlePlaceholder} aria-describedby={`${id}-status`}
            onChange={event => { setSubject(event.currentTarget.value); clearFeedback(); }} />
        </div>
        <div className="account-support-field">
          <label htmlFor={`${id}-description`}>{prompt.title}</label>
          <textarea id={`${id}-description`} value={description} rows={3} disabled={busy} required
            maxLength={maxDescriptionLength} placeholder={prompt.descriptionPlaceholder}
            aria-describedby={`${id}-prompt ${id}-status`}
            onChange={event => { setDescription(event.currentTarget.value); clearFeedback(); }} />
          <div className="account-support-meta">
            <p id={`${id}-prompt`}>{prompt.descriptionHint}</p>
            <span>{formatCount.format(description.length)} / {formatCount.format(maxDescriptionLength)}</span>
          </div>
        </div>
        <div className="account-support-field">
          <div className="account-support-attachment-heading">
            <label htmlFor={`${id}-images`}>Add a little context <small>optional</small></label>
            <span>{attachments.length} / {maxAttachments}</span>
          </div>
          <div
            className="account-support-dropzone"
            data-dragging={dragging}
            onDragOver={event => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
              setDragging(!busy);
            }}
            onDragLeave={event => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
            }}
            onDrop={event => {
              event.preventDefault();
              setDragging(false);
              attach(event.dataTransfer.files);
            }}
          >
            <input ref={fileInput} id={`${id}-images`} type="file" accept={imageTypes.join(',')} multiple disabled={busy}
              aria-describedby={`${id}-image-hint ${id}-status`}
              onChange={event => {
                if (event.currentTarget.files) attach(event.currentTarget.files);
                event.currentTarget.value = '';
              }} />
            <SupportIcon path="M8 12.5 13.5 7a3 3 0 0 1 4.25 4.25l-7 7a4.5 4.5 0 0 1-6.36-6.36L12 4.3" />
            <span aria-hidden="true"><strong>Choose images</strong> or drop them here</span>
            <small aria-hidden="true">PNG, JPG, GIF · 5 MB each</small>
          </div>
          <p className="account-support-image-hint" id={`${id}-image-hint`}>Up to 3 images. Leave out passwords and private information.</p>
          {attachments.length > 0 && (
            <div className="account-support-images" role="group" aria-label="Attached images">
              {attachments.map(attachment => (
                <ImagePreview key={attachment.id} attachment={attachment} disabled={busy} onRemove={() => {
                  setAttachments(current => current.filter(item => item.id !== attachment.id));
                  clearFeedback();
                  fileInput.current?.focus();
                }} />
              ))}
            </div>
          )}
        </div>
        <div className="account-support-status" data-state={feedback.kind}>
          {feedback.kind === 'sent' && <SupportIcon className="account-support-success" path="m5 12 4 4L19 6" />}
          <p id={`${id}-status`} role="status">{feedbackText(feedback)}</p>
        </div>
        <footer className="account-support-footer">
          <span>A little detail goes a long way.</span>
          <button type="submit" className="account-section-action account-section-primary" disabled={busy}>
            {busy ? 'Sending…' : 'Send feedback'}<SupportIcon path="m21 3-6.5 18-4-7.5L3 9.5 21 3ZM21 3 10.5 13.5" />
          </button>
        </footer>
      </form>
    </section>
  );
}
