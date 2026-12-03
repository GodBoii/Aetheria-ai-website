import { useEffect, useRef, useState, type RefObject } from 'react';
import { ChatComposer } from '../workspace/ChatComposer';
import type { ApiRequest } from '../account-api';
import { startAuthParticles } from '../auth/authParticles';
import { presentationTemplates } from './homeData';
import { HomeDock } from './HomeDock';
import { HomeIcon } from './HomeIcon';
import { HomeShortcuts } from './HomeShortcuts';
import './home.css';

export type WorkspacePanel = 'history' | 'tasks' | 'coder' | 'profile';

export type HomeRequest =
  | { kind: 'prompt'; prompt: string; files: File[]; plan: boolean; ultra: boolean; memory: boolean; templateId?: string }
  | { kind: 'panel'; panel: WorkspacePanel }
  | { kind: 'session'; id: string }
  | { kind: 'task'; id: string };

export type HomeRecentItem = { id: string; title: string; meta: string };

interface HomeScreenProps {
  request: ApiRequest;
  composerActive: boolean;
  displayName: string;
  avatarUrl?: string | null;
  goals?: readonly string[];
  start?: string;
  animatedIcons?: boolean;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenWorkspace: (request: HomeRequest) => void;
  recentSessions?: readonly HomeRecentItem[];
  recentTasks?: readonly HomeRecentItem[];
}

type WindowControlsProps = Pick<HomeScreenProps, 'theme' | 'onToggleTheme'> & {
  particleToggle: RefObject<HTMLButtonElement | null>;
};

function WindowControls({ theme, onToggleTheme, particleToggle }: WindowControlsProps) {
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [fullscreenError, setFullscreenError] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const showingActions = expanded || hovered;

  async function toggleFullscreen() {
    setFullscreenError('');
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setFullscreenError('Fullscreen is unavailable in this browser window.');
    }
  }

  return (
    <div className="home-window-controls" data-expanded={showingActions}
      onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHovered(true); }} onPointerLeave={() => setHovered(false)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false); }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !showingActions) return;
        event.stopPropagation();
        setExpanded(false);
        setHovered(false);
        trigger.current?.focus();
      }}>
      <button ref={trigger} type="button" className="home-window-chevron" aria-label="Window controls" aria-expanded={showingActions} aria-controls="home-window-actions" onClick={() => setExpanded(!expanded)}>
        <HomeIcon name="down" />
      </button>
      <div className="home-window-actions" id="home-window-actions">
        <button ref={particleToggle} type="button" className="home-particle-toggle" aria-label="Pause particle animation" hidden>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path className="home-particle-pause" d="M9 5v14m6-14v14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <path className="home-particle-play" d="m8 5 11 7-11 7z" fill="currentColor" />
          </svg>
        </button>
        <button type="button" aria-label="Toggle Theme" title={theme === 'dark' ? 'Light appearance' : 'Dark appearance'} onClick={onToggleTheme}>
          <HomeIcon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
        {document.fullscreenEnabled && (
          <button type="button" aria-label="Toggle fullscreen" title="Toggle fullscreen" onClick={() => void toggleFullscreen()}>
            <HomeIcon name="fullscreen" />
          </button>
        )}
      </div>
      {fullscreenError && <p className="home-window-status" role="status">{fullscreenError}</p>}
    </div>
  );
}

export function HomeScreen({
  request, composerActive, displayName, avatarUrl, goals = [], start, animatedIcons = false, theme, onToggleTheme, onOpenWorkspace, recentSessions = [], recentTasks = [],
}: HomeScreenProps) {
  const [prompt, setPrompt] = useState('');
  const [templateId, setTemplateId] = useState<string>();
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const space = useRef<HTMLDivElement>(null);
  const starfield = useRef<HTMLCanvasElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const particleToggle = useRef<HTMLButtonElement>(null);
  const template = presentationTemplates.find(item => item.id === templateId);

  useEffect(() => {
    if (!space.current || !starfield.current || !mark.current || !particleToggle.current) return;
    return startAuthParticles({
      layout: space.current,
      canvas: starfield.current,
      artwork: mark.current,
      toggle: particleToggle.current,
      space: true,
      compactScene: true,
      focusFallback: () => promptInput.current?.focus({ preventScroll: true }),
    });
  }, []);

  function openPanel(panel: WorkspacePanel) {
    onOpenWorkspace({ kind: 'panel', panel });
  }

  function prefillPrompt(text: string) {
    setPrompt(text);
    promptInput.current?.focus();
  }

  function selectTemplate(id: string | undefined) {
    setTemplateId(id);
    promptInput.current?.focus();
  }

  const name = displayName.trim() || 'there';
  const greeting = name.charAt(0).toUpperCase() + name.slice(1);

  return (
    <main className="aetheria-home" data-theme={theme} data-animated-icons={animatedIcons} aria-label="Aetheria home">
      <div className="home-space" ref={space} aria-hidden="true">
        <canvas className="home-starfield" ref={starfield} />
        <div className="home-particle-mark" ref={mark}><span>✦</span></div>
      </div>
      <HomeDock avatarUrl={avatarUrl} onOpen={openPanel} />
      <WindowControls theme={theme} onToggleTheme={onToggleTheme} particleToggle={particleToggle} />
      <div className="home-stage">
        <header className="home-welcome">
          <div className="home-welcome-copy">
            <h1>Hello {greeting}</h1>
            <p>What can I do for you?</p>
          </div>
        </header>
        <ChatComposer request={request} active={composerActive} surface="home" theme={theme} draft={prompt} onDraftChange={setPrompt} inputRef={promptInput}
          template={template && { name: template.name, remove: () => selectTemplate(undefined) }}
          onOpenHistory={() => openPanel('history')}
          onNewChat={() => { setPrompt(''); selectTemplate(undefined); }}
          onSend={input => {
            onOpenWorkspace({ kind: 'prompt', ...input, templateId });
            setTemplateId(undefined);
          }} />
        <HomeShortcuts goals={goals} start={start} templateId={templateId} onSelectTemplate={selectTemplate} onPrefill={prefillPrompt} onOpenWorkspace={onOpenWorkspace} recentSessions={recentSessions} recentTasks={recentTasks} />
      </div>
    </main>
  );
}
