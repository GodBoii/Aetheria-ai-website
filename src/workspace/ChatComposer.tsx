import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import '../home/home.css';
import './chat-composer.css';
import '../home/composer-motion.css';

export interface ComposerSubmission {
  prompt: string;
  files: File[];
  plan: boolean;
  ultra: boolean;
  memory: boolean;
}

type VoiceMode = 'dictation' | 'smart';

interface ChatComposerProps {
  draft: string;
  onDraftChange: (draft: string) => void;
  onSend: (input: ComposerSubmission) => void | Promise<void>;
  onStop: () => void;
  stage: 'ready' | 'running' | 'stopping';
  context?: readonly { id: string; title: string }[];
  onRemoveContext?: (id: string) => void;
  onOpenHistory: () => void;
  onOpenTools: () => void;
  onOpenContent?: () => void;
  onVoice: (mode: VoiceMode) => void;
  onNewChat: () => void;
  voiceStatus?: { mode: VoiceMode; phase: 'listening' | 'transcribing' };
  initialPlan?: boolean;
  initialUltra?: boolean;
  initialMemory?: boolean;
  initialFiles?: File[];
  theme?: 'dark' | 'light';
}

const maxFiles = 20;
const maxSize = 10 * 1024 * 1024;
const maxPreviewBytes = 256 * 1024;
const videoExtension = /\.(mp4|webm|avi|mov|mkv|flv|wmv)$/i;
const plainTextExtension = /\.(txt|md|csv|json|xml|html?|css|js|jsx|ts|tsx|py|java|c|h|cpp|cs|php|rb|go|rs|swift|kt|scala|sh|bat|ps1|ya?ml|sql|log)$/i;

function isVideo(file: File) {
  return file.type.startsWith('video/') || videoExtension.test(file.name);
}

function fileKey(file: File) {
  return JSON.stringify([file.name, file.size, file.lastModified]);
}

function AttachmentPreview({ file, onClose }: { file: File; onClose: () => void }) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState<string>();
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  const inlineText = file.type.startsWith('text/') || plainTextExtension.test(file.name);

  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    let active = true;
    setUrl(url);
    if (inlineText) {
      void file.slice(0, maxPreviewBytes).text().then(
        value => { if (active) setText(value); },
        () => { if (active) setError('Could not read this file.'); },
      );
    }
    return () => {
      active = false;
      URL.revokeObjectURL(url);
    };
  }, [file, inlineText]);

  return (
    <dialog ref={dialog} className="chat-composer-preview" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <header>
        <h2 id={titleId}>{file.name}</h2>
        <button type="button" aria-label="Close attachment preview" onClick={onClose} autoFocus><HomeIcon name="close" /></button>
      </header>
      <div className="chat-composer-preview-body">
        {error ? <p role="alert">{error}</p> : !url ? <p role="status">Loading attachment…</p>
          : file.type.startsWith('image/') ? <img src={url} alt={file.name} />
          : file.type.startsWith('audio/') ? <audio src={url} controls />
          : isVideo(file) ? <video src={url} controls />
          : inlineText ? (
            text === undefined ? <p role="status">Reading attachment…</p> : (
              <>
                <pre>{text}</pre>
                {file.size > maxPreviewBytes && <p>Preview shows the first 256 KB.</p>}
              </>
            )
          ) : <p>Download to view this attachment.</p>}
      </div>
      {url && <a href={url} download={file.name}>Download</a>}
    </dialog>
  );
}

export function ChatComposer({
  draft, onDraftChange, onSend, onStop, stage, context = [], onRemoveContext,
  onOpenHistory, onOpenTools, onOpenContent, onVoice, onNewChat, voiceStatus,
  initialPlan = false, initialUltra = false, initialMemory = true, initialFiles, theme = 'dark',
}: ChatComposerProps) {
  const [files, setFiles] = useState<File[]>(initialFiles ?? []);
  const incomingFiles = useRef(initialFiles);

  useEffect(() => {
    if (!initialFiles?.length || incomingFiles.current === initialFiles) return;
    incomingFiles.current = initialFiles;
    setFiles(current => [...current, ...initialFiles].slice(0, maxFiles));
  }, [initialFiles]);
  const [plan, setPlan] = useState(initialPlan);
  const [ultra, setUltra] = useState(initialUltra);
  const [memory, setMemory] = useState(initialMemory);
  const [showTools, setShowTools] = useState(false);
  const [preview, setPreview] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const menuId = useId();
  const filePicker = useRef<HTMLInputElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  const submission = useRef<object | null>(null);
  const latestDraft = useRef(draft);
  const canSend = Boolean(draft.trim() || files.length || context.length);
  const mode = ultra ? (plan ? 'plan-ultra' : 'ultra') : plan ? 'plan' : 'standard';
  const listening = voiceStatus?.phase === 'listening';
  const transcribing = voiceStatus?.phase === 'transcribing';
  const dictating = listening && voiceStatus.mode === 'dictation';
  const smartListening = listening && voiceStatus.mode === 'smart';

  useEffect(() => {
    latestDraft.current = draft;
  }, [draft]);

  useEffect(() => () => { submission.current = null; }, []);

  useEffect(() => {
    if (!showTools) return;
    function closeOnOutside(event: PointerEvent) {
      if (event.target instanceof Node && !tools.current?.contains(event.target)) setShowTools(false);
    }
    document.addEventListener('pointerdown', closeOnOutside);
    return () => document.removeEventListener('pointerdown', closeOnOutside);
  }, [showTools]);

  function addFiles(incoming: FileList) {
    const existing = new Set(files.map(fileKey));
    const next = [...files];
    const rejected: string[] = [];
    let limitReached = false;
    for (const file of incoming) {
      const key = fileKey(file);
      if (existing.has(key)) continue;
      if (file.size > maxSize) {
        rejected.push(`${file.name} exceeds the 10 MB attachment limit.`);
      } else if (ultra && isVideo(file)) {
        rejected.push(`Remove Ultra Think to attach ${file.name}.`);
      } else if (next.length >= maxFiles) {
        limitReached = true;
      } else {
        next.push(file);
        existing.add(key);
      }
    }
    if (limitReached) rejected.push('Attach up to 20 files per message.');
    setFiles(next);
    setError(rejected.join(' '));
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || stage !== 'ready' || voiceStatus || submission.current) return;
    if (ultra && files.some(isVideo)) {
      setError('Remove video attachments to send with Ultra Think.');
      return;
    }

    const transaction = {};
    const outgoing = { prompt: draft.trim(), files, plan, ultra, memory };
    submission.current = transaction;
    setPending(true);
    setError('');
    try {
      await onSend(outgoing);
      if (submission.current !== transaction) return;
      setFiles(current => current.filter(file => !outgoing.files.includes(file)));
      if (latestDraft.current === draft) onDraftChange('');
    } catch (cause) {
      if (submission.current === transaction) setError(cause instanceof Error ? cause.message : 'Could not send the message. Try again.');
    } finally {
      if (submission.current === transaction) {
        submission.current = null;
        setPending(false);
      }
    }
  }

  function toggleUltra() {
    if (!ultra && files.some(isVideo)) {
      setError('Remove video attachments to use Ultra Think.');
      return;
    }
    setError('');
    setUltra(!ultra);
  }

  return (
    <>
      <form className="home-composer chat-composer" aria-label="Conversation composer" data-theme={theme} data-mode={mode}
        aria-busy={pending || stage === 'stopping'} onSubmit={event => { void send(event); }}
        onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
        onDrop={event => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          addFiles(event.dataTransfer.files);
        }}>
        {(context.length > 0 || files.length > 0) && (
          <div className="home-composer-attachments chat-composer-attachments" aria-label="Composer context and attachments">
            {context.map(item => (
              <div className="chat-composer-chip" key={item.id}>
                <HomeIcon name="chats" /><span title={item.title}>{item.title}</span>
                {onRemoveContext && <button type="button" aria-label={`Remove ${item.title} from context`} onClick={() => onRemoveContext(item.id)}><HomeIcon name="close" /></button>}
              </div>
            ))}
            {files.map(file => (
              <div className="chat-composer-chip" key={fileKey(file)}>
                <button className="chat-composer-chip-name" type="button" aria-label={`Preview ${file.name}`} onClick={() => setPreview(file)}><HomeIcon name="attach" /><span title={file.name}>{file.name}</span></button>
                <button type="button" aria-label={`Remove ${file.name}`} onClick={() => {
                  setFiles(current => current.filter(item => item !== file));
                  setError('');
                }}><HomeIcon name="close" /></button>
              </div>
            ))}
          </div>
        )}
        <textarea aria-label="Message" placeholder="Ask anything" rows={1} spellCheck value={draft} onChange={event => {
          latestDraft.current = event.target.value;
          onDraftChange(event.target.value);
        }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          onPaste={event => { if (event.clipboardData.files.length) addFiles(event.clipboardData.files); }} />
        {error && <p className="chat-composer-error" role="alert">{error}</p>}
        {voiceStatus && <p className="chat-composer-voice-status" role="status">{transcribing ? 'Transcribing…' : 'Listening…'}</p>}
        <div className="home-composer-toolbar">
          <div className="home-toolbar-group">
            <button type="button" aria-label="Start new conversation" title="Start new conversation" disabled={pending || stage === 'stopping'} onClick={onNewChat}><HomeIcon name="plus" /></button>
            <input type="file" multiple hidden ref={filePicker} onChange={({ currentTarget }) => {
              if (currentTarget.files) addFiles(currentTarget.files);
              currentTarget.value = '';
            }} />
            <button type="button" aria-label="Attach files" title="Attach files" onClick={() => filePicker.current?.click()}><HomeIcon name="attach" /></button>
            <div className="home-tools-anchor" ref={tools} onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) setShowTools(false);
            }} onKeyDown={event => {
              if (event.key !== 'Escape' || !showTools) return;
              event.stopPropagation();
              setShowTools(false);
              toolsTrigger.current?.focus();
            }}>
              <button ref={toolsTrigger} type="button" aria-label="Configure memory and tools" title="Configure memory and tools" aria-expanded={showTools} aria-controls={menuId} onClick={() => setShowTools(!showTools)}><HomeIcon name="shuffle" /></button>
              <div className="home-composer-tools" id={menuId} hidden={!showTools}>
                <button type="button" role="switch" aria-checked={memory} onClick={() => setMemory(!memory)}><HomeIcon name="brain" /> Memory <span className="home-memory-switch" /></button>
                <button type="button" onClick={() => {
                  setShowTools(false);
                  onOpenTools();
                }}><HomeIcon name="sliders" /> Tools <HomeIcon name="right" /></button>
              </div>
            </div>
            <button type="button" aria-label="View chat history" title="View chat history" onClick={onOpenHistory}><HomeIcon name="chats" /></button>
            {onOpenContent && (
              <button type="button" aria-label="View session content" title="View session content" onClick={onOpenContent}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 18V6h6l2 2h10v10z" strokeLinejoin="round" /></svg>
              </button>
            )}
          </div>
          <div className="home-toolbar-group">
            <button type="button" className="home-mode-button home-ultra-button" aria-label="Ultra Think" aria-pressed={ultra} title="Use Ultra Think for this conversation" onClick={toggleUltra}><HomeIcon name="brain" /><span>ULTRA THINK</span></button>
            <button type="button" className="home-mode-button" aria-label="Plan Mode" aria-pressed={plan} title="Plan mode" onClick={() => setPlan(!plan)}><HomeIcon name="plan" /><span>Plan</span></button>
            <button type="button" aria-pressed={dictating} aria-label={dictating ? 'Stop normal voice dictation' : 'Normal voice dictation'}
              title={dictating ? 'Stop dictation' : 'Normal voice dictation'} disabled={stage !== 'ready' || pending || transcribing || smartListening} onClick={() => onVoice('dictation')}><HomeIcon name="mic" /></button>
            {stage !== 'ready' ? (
              <button type="button" className="home-send-button chat-composer-stop" aria-label={stage === 'stopping' ? 'Stopping response' : 'Stop response'}
                title={stage === 'stopping' ? 'Stopping…' : 'Stop response'} disabled={stage === 'stopping'} onClick={onStop}><span aria-hidden="true" /></button>
            ) : canSend && !smartListening ? (
              <button type="submit" className="home-send-button" aria-label="Send message" title="Send message" disabled={pending || Boolean(voiceStatus)}><HomeIcon name="send" /></button>
            ) : (
              <button type="button" className="home-send-button" aria-pressed={smartListening} aria-label={smartListening ? 'Stop intelligent voice input' : 'Start intelligent voice input'}
                title={smartListening ? 'Stop intelligent voice input' : 'Intelligent voice input'} disabled={transcribing || dictating || pending} onClick={() => onVoice('smart')}><HomeIcon name="smart-voice" /></button>
            )}
          </div>
        </div>
      </form>
      {preview && (
        <div className="chat-composer-preview-theme" data-theme={theme}>
          <AttachmentPreview file={preview} onClose={() => setPreview(null)} />
        </div>
      )}
    </>
  );
}
