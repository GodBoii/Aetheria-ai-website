import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { HomeIcon } from './HomeIcon';
import { presentationTemplates } from './homeData';
import type { HomeRequest, WorkspacePanel } from './HomeScreen';
import './composer-motion.css';

interface HomeComposerProps {
  prompt: string;
  setPrompt: (value: string) => void;
  promptInput: RefObject<HTMLTextAreaElement | null>;
  templateId: string | undefined;
  theme: 'dark' | 'light';
  onSelectTemplate: (id: string | undefined) => void;
  onOpenWorkspace: (request: HomeRequest) => void;
}

export function HomeComposer({ prompt, setPrompt, promptInput, templateId, theme, onSelectTemplate, onOpenWorkspace }: HomeComposerProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [plan, setPlan] = useState(false);
  const [ultra, setUltra] = useState(false);
  const [memory, setMemory] = useState(true);
  const [showTools, setShowTools] = useState(false);
  const filePicker = useRef<HTMLInputElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  const template = presentationTemplates.find(({ id }) => id === templateId);
  const canSend = Boolean(prompt.trim() || files.length);
  const mode = plan && ultra ? 'plan-ultra' : ultra ? 'ultra' : plan ? 'plan' : 'standard';

  useEffect(() => {
    if (!showTools) return;
    function closeOnOutside(event: PointerEvent) {
      if (event.target instanceof Node && !tools.current?.contains(event.target)) setShowTools(false);
    }
    document.addEventListener('pointerdown', closeOnOutside);
    return () => document.removeEventListener('pointerdown', closeOnOutside);
  }, [showTools]);

  function openPanel(panel: WorkspacePanel) {
    setShowTools(false);
    onOpenWorkspace({ kind: 'panel', panel });
  }

  function addFiles(incoming: FileList) {
    setFiles((current) => [...current, ...Array.from(incoming)].filter((file, index, all) => all.findIndex((item) => (
      item.name === file.name && item.size === file.size && item.lastModified === file.lastModified
    )) === index));
  }

  function clearComposer() {
    setPrompt('');
    setFiles([]);
    setPlan(false);
    setUltra(false);
    setMemory(true);
    onSelectTemplate(undefined);
  }

  function sendPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) return;
    onOpenWorkspace({ kind: 'prompt', prompt: prompt.trim(), files, plan, ultra, memory, ...(templateId ? { templateId } : {}) });
    clearComposer();
  }

  return (
    <form className="home-composer" aria-label="New conversation" data-theme={theme} data-mode={mode} onSubmit={sendPrompt}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        addFiles(event.dataTransfer.files);
      }}>
      {(template || files.length > 0) && (
        <div className="home-composer-attachments" aria-label="Composer attachments">
          {template && (
            <button type="button" aria-label={`Remove ${template.name} template`} onClick={() => onSelectTemplate(undefined)}>
              <HomeIcon name="presentation" /><span>{template.name}</span><HomeIcon name="close" />
            </button>
          )}
          {files.map((file) => (
            <button type="button" key={JSON.stringify([file.name, file.size, file.lastModified])} aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((item) => item !== file))}>
              <HomeIcon name="attach" /><span>{file.name}</span><HomeIcon name="close" />
            </button>
          ))}
        </div>
      )}
      <textarea aria-label="Message" placeholder="Ask anything" rows={1} spellCheck value={prompt} ref={promptInput} onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        onPaste={(event) => { if (event.clipboardData.files.length) addFiles(event.clipboardData.files); }} />
      <div className="home-composer-toolbar">
        <div className="home-toolbar-group">
          <button type="button" aria-label="Start new conversation" title="Start new conversation" onClick={clearComposer}><HomeIcon name="plus" /></button>
          <input type="file" multiple hidden ref={filePicker} onChange={({ currentTarget }) => {
            if (currentTarget.files) addFiles(currentTarget.files);
            currentTarget.value = '';
          }} />
          <button type="button" aria-label="Attach files" title="Attach files" onClick={() => filePicker.current?.click()}><HomeIcon name="attach" /></button>
          <div className="home-tools-anchor" ref={tools} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setShowTools(false);
          }} onKeyDown={(event) => {
            if (event.key !== 'Escape' || !showTools) return;
            event.stopPropagation();
            setShowTools(false);
            toolsTrigger.current?.focus();
          }}>
            <button type="button" aria-label="Configure memory and tools" title="Configure memory and tools" aria-expanded={showTools} aria-controls="home-composer-tools" ref={toolsTrigger} onClick={() => setShowTools(!showTools)}><HomeIcon name="shuffle" /></button>
            <div className="home-composer-tools" id="home-composer-tools" hidden={!showTools}>
              <button type="button" role="switch" aria-checked={memory} onClick={() => setMemory(!memory)}>
                <HomeIcon name="brain" /> Memory <span className="home-memory-switch" />
              </button>
              <button type="button" onClick={() => openPanel('tools')}>
                <HomeIcon name="wrench" /> Tools <HomeIcon name="right" />
              </button>
            </div>
          </div>
          <button type="button" aria-label="View chat history" title="View chat history" onClick={() => openPanel('history')}><HomeIcon name="chats" /></button>
        </div>
        <div className="home-toolbar-group">
          <button type="button" className="home-mode-button home-ultra-button" aria-label="Ultra Think" aria-pressed={ultra} title="Use Ultra Think for this conversation" onClick={() => setUltra(!ultra)}><HomeIcon name="brain" /><span>ULTRA THINK</span></button>
          <button type="button" className="home-mode-button" aria-label="Plan Mode" aria-pressed={plan} title="Plan mode" onClick={() => setPlan(!plan)}><HomeIcon name="plan" /><span>Plan</span></button>
          <button type="button" aria-label="Normal voice dictation" title="Normal voice dictation" onClick={() => openPanel('voice')}><HomeIcon name="mic" /></button>
          {canSend ? (
            <button type="submit" className="home-send-button" aria-label="Send message" title="Send message"><HomeIcon name="send" /></button>
          ) : (
            <button type="button" className="home-send-button" aria-label="Start intelligent voice input" title="Intelligent voice input" onClick={() => openPanel('smart-voice')}><HomeIcon name="smart-voice" /></button>
          )}
        </div>
      </div>
    </form>
  );
}
