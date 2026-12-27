import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { BorderBeam } from 'border-beam';
import { HomeIcon } from '../home/HomeIcon';
import { useMotionPaused } from '../useMotionPaused';
import { ToolsSubmenu } from './ToolSettings';
import { ComposerAttachments } from './ComposerAttachments';
import { MobileComposerMenu } from './MobileComposerMenu';
import { ComposerVoiceBeam, DictationWave, SmartVoiceRing } from './ComposerVoice';
import { useContextUploads } from './useContextUploads';
import { useComposerVoice } from './useDictation';
import { usePhoneComposer } from './usePhoneComposer';
import { attachmentError, fileKey, isVideo, maxAttachments } from './attachment-files';
import type { ApiRequest } from '../account-api';
import { useChatLinks, type ChatLink } from '../history/chat-links';
import './chat-composer.css';
import './composer-motion.css';
import './mobile-composer.css';

export interface ComposerSubmission {
  links?: readonly ChatLink[];
  prompt: string;
  files: File[];
  plan: boolean;
  ultra: boolean;
  memory: boolean;
}

interface ChatComposerProps {
  request: ApiRequest;
  active: boolean;
  surface?: 'home' | 'conversation';
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  template?: { name: string; remove: () => void };
  hasFrameNotes?: boolean;
  attachmentAddon?: ReactNode;
  draft: string;
  onDraftChange: (draft: string) => void;
  onFilesChange?: (files: readonly File[]) => void;
  onSend: (input: ComposerSubmission, bounds: DOMRect) => void | Promise<void>;
  onStop?: () => void;
  stage?: 'ready' | 'running' | 'stopping';
  context?: readonly { id: string; title: string }[];
  onRemoveContext?: (id: string) => void;
  onOpenHistory: () => void;
  onOpenContent?: () => void;
  onNewChat: () => void;
  initialPlan?: boolean;
  allowPlan?: boolean;
  creationDesktop?: boolean;
  toolsHost?: HTMLElement | null;
  placeholder?: string;
  initialUltra?: boolean;
  initialMemory?: boolean;
  failedLinks?: readonly ChatLink[];
  initialFiles?: File[];
  theme?: 'dark' | 'light';
}

export function ChatComposer({
  request, active, surface = 'conversation', inputRef, template, attachmentAddon, hasFrameNotes, draft, onDraftChange, onFilesChange, onSend, onStop,
  stage = 'ready', context = [], onRemoveContext, onOpenHistory, onOpenContent, onNewChat,
  initialPlan = false, allowPlan = true, creationDesktop, toolsHost, placeholder, initialUltra = false, initialMemory = true, failedLinks, initialFiles, theme = 'dark',
}: ChatComposerProps) {
  const [files, setFiles] = useState<File[]>(initialFiles ?? []);
  useEffect(() => { onFilesChange?.(files); }, [files, onFilesChange]);
  const incomingFiles = useRef(initialFiles);

  useEffect(() => {
    if (!initialFiles?.length || incomingFiles.current === initialFiles) return;
    incomingFiles.current = initialFiles;
    addFiles(initialFiles);
  }, [initialFiles]);
  const [planEnabled, setPlan] = useState(initialPlan);
  useEffect(() => { if (creationDesktop) setPlan(false); }, [creationDesktop]);
  const plan = allowPlan && planEnabled;
  const [ultra, setUltra] = useState(initialUltra);
  const { restoring, notice, clearNotice } = useContextUploads(request, context, files, setFiles, ultra);
  const [memory, setMemory] = useState(initialMemory);
  const [showTools, setShowTools] = useState(false);
  const [submenu, setSubmenu] = useState(false);
  const submenuTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!showTools) setSubmenu(false); }, [showTools]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [draggingFiles, setDraggingFiles] = useState(false);
  const menuId = useId();
  const form = useRef<HTMLFormElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const localInput = useRef<HTMLTextAreaElement>(null);
  const textarea = inputRef ?? localInput;
  const tools = useRef<HTMLDivElement>(null);
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  const submission = useRef<object | null>(null);
  const dragDepth = useRef(0);
  const latestDraft = useRef(draft);
  const chats = useChatLinks(request, setError, failedLinks);
  const canSend = Boolean(chats.links.length || draft.trim() || files.length || context.length || hasFrameNotes);
  const mode = ultra ? (plan ? 'plan-ultra' : 'ultra') : plan ? 'plan' : 'standard';
  const voice = useComposerVoice({
    request, active, onError: setError,
    onText: (text, mode) => {
      const next = [latestDraft.current.trimEnd(), text].filter(Boolean).join(' ');
      latestDraft.current = next;
      onDraftChange(next);
      if (mode === 'smart') textarea.current?.focus({ preventScroll: true });
    },
  });
  const voiceStatus = voice.status;
  const displayDraft = voice.interimTranscript ? [draft.trimEnd(), voice.interimTranscript].filter(Boolean).join(' ') : draft;
  const dictation = voiceStatus?.mode === 'dictation' ? voiceStatus : undefined;
  const smart = voiceStatus?.mode === 'smart' ? voiceStatus : undefined;
  const busy = stage !== 'ready' || pending;
  const newChatDisabled = pending || stage === 'stopping' || Boolean(voiceStatus);
  const phone = usePhoneComposer(form, active);
  const borderRadius = phone ? 28 : 16;
  const motionPaused = useMotionPaused();

  const receiveDrop = useRef<(files: FileList) => void>(() => {});
  useEffect(() => { receiveDrop.current = addFiles; });
  useEffect(() => {
    if (!active) return;
    function enter(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      dragDepth.current++;
      setDraggingFiles(true);
    }
    function leave(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files')) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDraggingFiles(false);
    }
    function over(event: DragEvent) {
      if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }
    }
    function drop(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDraggingFiles(false);
      if (event.dataTransfer.files.length) receiveDrop.current(event.dataTransfer.files);
    }
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      dragDepth.current = 0;
      setDraggingFiles(false);
    };
  }, [active]);

  function newChat() {
    if (surface === 'home') {
      setFiles([]);
      setPlan(false);
      setUltra(false);
      setMemory(true);
      setError('');
      chats.clear();
    }
    onNewChat();
  }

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

  function addFiles(incoming: FileList | File[]) {
    const existing = new Set(files.map(fileKey));
    const next = [...files];
    const rejected: string[] = [];
    let limitReached = false;
    for (const file of incoming) {
      const key = fileKey(file);
      if (existing.has(key)) continue;
      const reason = attachmentError(file, ultra);
      if (reason) {
        rejected.push(reason);
      } else if (next.length >= maxAttachments) {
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
    if (chats.loading || restoring || !canSend || stage !== 'ready' || voiceStatus || submission.current) return;
    if (ultra && files.some(isVideo)) {
      setError('Remove video attachments to send with Ultra Think.');
      return;
    }

    const transaction = {};
    const outgoing = { links: chats.links, prompt: draft.trim(), files, plan, ultra, memory };
    submission.current = transaction;
    setPending(true);
    setError('');
    latestDraft.current = '';
    onDraftChange('');
    try {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (phone || navigator.maxTouchPoints > 0) textarea.current?.blur();
      await onSend(outgoing, bounds);
      if (submission.current !== transaction) return;
      chats.clear();
      clearNotice();
      setFiles(current => current.filter(file => !outgoing.files.includes(file)));
      if (surface === 'home') {
        setPlan(false);
        setUltra(false);
        setMemory(true);
      }
    } catch (cause) {
      if (submission.current !== transaction) return;
      if (!latestDraft.current) onDraftChange(draft);
      setError(cause instanceof Error ? cause.message : 'Could not send the message. Try again.');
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
      return false;
    }
    setError('');
    setUltra(!ultra);
    return true;
  }

  const toolMenu = <div className="home-tools-anchor" ref={tools} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setShowTools(false);
    }} onKeyDown={event => {
      if (event.key !== 'Escape' || !showTools) return;
      event.stopPropagation();
      if (submenu) { setSubmenu(false); submenuTrigger.current?.focus(); return; }
      setShowTools(false);
      toolsTrigger.current?.focus();
    }}>
      <button ref={toolsTrigger} type="button" aria-label="Configure memory and plugins" title="Configure memory and plugins" aria-expanded={showTools} aria-controls={menuId} onClick={() => setShowTools(!showTools)}>{creationDesktop ? 'Tools' : <HomeIcon name="shuffle" />}</button>
      <div className="home-composer-tools" id={menuId} hidden={!showTools}>
        <button type="button" role="switch" aria-checked={memory} onClick={() => setMemory(!memory)}><HomeIcon name="brain" /> Memory <span className="home-memory-switch" /></button>
        <button type="button" ref={submenuTrigger} aria-expanded={submenu} onClick={() => setSubmenu(!submenu)}><HomeIcon name="wrench" /> Plugins <HomeIcon name="right" /></button>
        {showTools && submenu && <ToolsSubmenu />}
      </div>
    </div>;

  return (
    <form data-tour="prompt" ref={form} className="home-composer chat-composer" data-surface={surface} data-phone-composer={phone || undefined}
      aria-label={surface === 'home' ? 'New conversation' : 'Conversation composer'} data-theme={theme} data-mode={mode}
      data-update-blocked={Boolean(draft || canSend || busy || restoring || voiceStatus || template) || undefined}
      data-attachments={files.length > 0} data-drag-over={draggingFiles}
      data-motion-paused={!active || motionPaused || undefined}
      data-mic-phase={voiceStatus?.phase} aria-busy={pending || stage === 'stopping'} onSubmit={event => { void send(event); }}
    >
      {mode === 'standard' && (
        <BorderBeam className="composer-border-beam" aria-hidden="true" size="md" theme={theme}
          colorVariant="colorful" strength={.7} duration={5} glowSize={.8} borderRadius={borderRadius}
          active={active && !motionPaused && !voiceStatus}>{null}</BorderBeam>
      )}
      {draggingFiles && <div className="composer-drop-overlay" role="status"><HomeIcon name="attach" /><strong>Drop files to attach</strong></div>}
      <ComposerAttachments files={files} theme={theme} onRemove={file => {
        setFiles(current => current.filter(item => item !== file));
        setError('');
      }}>
        {(chats.links.length > 0 || context.length > 0 || template || attachmentAddon) && (
          <>
            {attachmentAddon}
            {template && <button type="button" aria-label={`Remove ${template.name} template`} onClick={template.remove}>
              <HomeIcon name="presentation" /><span>{template.name}</span><HomeIcon name="close" />
            </button>}
            {chats.links.map(item => (
              <div className="chat-composer-chip" key={item.id}>
                <HomeIcon name="chats" /><span title={item.title}>{item.title}</span>
                <button type="button" disabled={pending} aria-label={`Remove ${item.title} link`} onClick={() => chats.remove(item.id)}><HomeIcon name="close" /></button>
              </div>
            ))}
            {context.map(item => (
              <div className="chat-composer-chip" key={item.id}>
                <HomeIcon name="chats" /><span title={item.title}>{item.title}</span>
                {onRemoveContext && <button type="button" aria-label={`Remove ${item.title} from context`} onClick={() => onRemoveContext(item.id)}><HomeIcon name="close" /></button>}
              </div>
            ))}
          </>
        )}
      </ComposerAttachments>
      {voiceStatus && voiceStatus.phase !== 'starting' && <ComposerVoiceBeam status={voiceStatus} theme={theme} paused={motionPaused} borderRadius={borderRadius} />}
      {phone && <MobileComposerMenu memory={memory} plan={plan} ultra={ultra} newChatDisabled={newChatDisabled}
        onToggleMemory={() => setMemory(!memory)} onTogglePlan={allowPlan ? () => setPlan(!plan) : undefined} onToggleUltra={toggleUltra}
        onAttach={() => filePicker.current?.click()} onOpenHistory={onOpenHistory} onOpenContent={onOpenContent} onNewChat={newChat} />}
      <textarea ref={textarea} aria-label="Message" placeholder={placeholder ?? (phone ? 'Ask anything…' : 'Ask anything')} rows={1} spellCheck
        value={displayDraft} readOnly={Boolean(voice.interimTranscript)} onChange={event => {
        latestDraft.current = event.target.value;
        onDraftChange(event.target.value);
      }}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        onPaste={event => {
          if (!pending && !event.currentTarget.readOnly) chats.paste(event, onDraftChange);
          if (event.clipboardData.files.length) addFiles(event.clipboardData.files);
        }} />
      {chats.loading && <div role="status" className="chat-composer-error">Attaching chats…</div>}
      {(restoring || notice || error) && <div className="chat-composer-error">
        {(restoring || notice) && <div role="status">{restoring ? 'Restoring previous uploads…' : notice}</div>}
        {error && <div role="alert">{error}</div>}
      </div>}
      <p className="app-sr-only" role="status">{voiceStatus && (
        voiceStatus.phase === 'starting' ? 'Opening microphone…' : voiceStatus.phase === 'transcribing' ? 'Finishing transcription…' : 'Listening…'
      )}</p>
      <div className="home-composer-toolbar">
        <div className="home-toolbar-group" hidden={phone}>
          <button type="button" aria-label="Start new conversation" title="Start new conversation" disabled={newChatDisabled} onClick={newChat}><HomeIcon name="plus" /></button>
          <input type="file" multiple hidden ref={filePicker} onChange={({ currentTarget }) => {
            if (currentTarget.files) addFiles(currentTarget.files);
            currentTarget.value = '';
          }} />
          <button type="button" data-tour="attach" aria-label="Attach files" title="Attach files" onClick={() => filePicker.current?.click()}><HomeIcon name="attach" /></button>
          {toolsHost && creationDesktop ? createPortal(toolMenu, toolsHost) : toolMenu}
          <button type="button" aria-label="View chat history" title="View chat history" onClick={onOpenHistory}><HomeIcon name="chats" /></button>
          {onOpenContent && (
            <button type="button" aria-label="View session content" title="View session content" onClick={onOpenContent}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 18V6h6l2 2h10v10z" strokeLinejoin="round" /></svg>
            </button>
          )}
        </div>
        <div className="home-toolbar-group">
          <button type="button" className="home-mode-button home-ultra-button" aria-label="Ultra Think" aria-pressed={ultra} title="Use Ultra Think for this conversation" onClick={toggleUltra}><HomeIcon name={creationDesktop ? 'brain-circuit' : 'brain'} /><span>ULTRA THINK</span></button>
          {allowPlan && <button type="button" className="home-mode-button" aria-label="Plan Mode" aria-pressed={plan} title="Plan mode" onClick={() => setPlan(!plan)}><HomeIcon name={creationDesktop ? 'roadmap' : 'plan'} /><span>Plan</span></button>}
          <button type="button" className="composer-normal-voice" aria-pressed={dictation?.phase === 'listening'}
            aria-label={dictation?.phase === 'listening' ? 'Stop normal voice dictation' : 'Normal voice dictation'}
            title={dictation?.phase === 'listening' ? 'Stop dictation' : 'Normal voice dictation'}
            disabled={busy || Boolean(smart) || Boolean(dictation && dictation.phase !== 'listening')} onClick={() => voice.toggle('dictation')}>
            {dictation?.phase === 'listening' ? <DictationWave speaking={dictation.speaking} /> : <HomeIcon name="mic" />}
          </button>
          {stage !== 'ready' ? (
            <button type="button" className="home-send-button chat-composer-stop" aria-label={stage === 'stopping' ? 'Stopping response' : 'Stop response'}
              title={stage === 'stopping' ? 'Stopping…' : 'Stop response'} disabled={stage === 'stopping'} onClick={event => {
                // Stopping can synchronously turn this same button into a submit control.
                event.preventDefault();
                onStop?.();
              }}><span aria-hidden="true" /></button>
          ) : canSend && !smart ? (
            <button type="submit" className="home-send-button" aria-label="Send message" title="Send message" disabled={chats.loading || restoring || pending || Boolean(voiceStatus)}><HomeIcon name="send" /></button>
          ) : (
            <button type="button" className="home-send-button composer-smart-voice" aria-pressed={smart?.phase === 'listening'}
              data-voice-active={Boolean(smart && smart.phase !== 'starting')}
              aria-label={smart?.phase === 'starting' ? 'Cancel microphone request' : smart?.phase === 'listening' ? 'Stop intelligent voice input' : smart?.phase === 'transcribing' ? 'Transcribing smart voice input' : 'Start intelligent voice input'}
              title={smart?.phase === 'starting' ? 'Cancel microphone request' : smart?.phase === 'listening' ? 'Stop intelligent voice input' : 'Intelligent voice input'}
              disabled={busy || Boolean(dictation) || smart?.phase === 'transcribing'} onClick={event => {
                event.preventDefault();
                voice.toggle('smart');
              }}>
              {smart?.phase === 'starting' ? <HomeIcon name="close" /> : smart ? <SmartVoiceRing status={smart} theme={theme} /> : <HomeIcon name="smart-voice" />}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
