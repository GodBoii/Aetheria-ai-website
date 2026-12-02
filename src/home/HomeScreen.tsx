import { useRef, useState } from 'react';
import { HomeComposer } from './HomeComposer';
import { HomeIcon } from './HomeIcon';
import { HomeShortcuts } from './HomeShortcuts';
import './home.css';

export type WorkspacePanel = 'history' | 'tasks' | 'coder' | 'computer' | 'tools' | 'voice' | 'smart-voice' | 'profile';

export type HomeRequest =
  | { kind: 'prompt'; prompt: string; files: File[]; plan: boolean; ultra: boolean; memory: boolean; templateId?: string }
  | { kind: 'panel'; panel: WorkspacePanel }
  | { kind: 'session'; id: string }
  | { kind: 'task'; id: string };

export type HomeRecentItem = { id: string; title: string; meta: string };

interface HomeScreenProps {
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

function WindowControls({ theme, onToggleTheme }: Pick<HomeScreenProps, 'theme' | 'onToggleTheme'>) {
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
  displayName, avatarUrl, goals = [], start, animatedIcons = false, theme, onToggleTheme, onOpenWorkspace, recentSessions = [], recentTasks = [],
}: HomeScreenProps) {
  const [prompt, setPrompt] = useState('');
  const [templateId, setTemplateId] = useState<string>();
  const [invalidAvatar, setInvalidAvatar] = useState<string>();
  const promptInput = useRef<HTMLTextAreaElement>(null);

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
      <nav className="home-dock" aria-label="Workspace shortcuts">
        <button className="home-icon-button" type="button" aria-label="Profile" data-label="Profile" onClick={() => openPanel('profile')}>
          {avatarUrl && avatarUrl !== invalidAvatar
            ? <img src={avatarUrl} alt="" width="20" height="20" onError={() => setInvalidAvatar(avatarUrl)} />
            : <HomeIcon name="settings" />}
        </button>
        <button className="home-icon-button" type="button" aria-label="Tasks" data-label="Tasks" onClick={() => openPanel('tasks')}><HomeIcon name="tasks" /></button>
        <button className="home-icon-button" type="button" aria-label="Coder Workspace" data-label="Coder Workspace" onClick={() => openPanel('coder')}><HomeIcon name="code" /></button>
        <button className="home-icon-button" type="button" aria-label="Computer Workspace, available in the desktop app" data-label="Computer Workspace · Desktop app" aria-disabled="true"><HomeIcon name="computer" /></button>
      </nav>
      <WindowControls theme={theme} onToggleTheme={onToggleTheme} />
      <div className="home-stage">
        <header className="home-welcome">
          <h1>Hello {greeting}</h1>
          <p>What can I do for you?</p>
        </header>
        <HomeComposer prompt={prompt} setPrompt={setPrompt} promptInput={promptInput} templateId={templateId} onSelectTemplate={selectTemplate} onOpenWorkspace={onOpenWorkspace} />
        <HomeShortcuts goals={goals} start={start} templateId={templateId} onSelectTemplate={selectTemplate} onPrefill={prefillPrompt} onOpenWorkspace={onOpenWorkspace} recentSessions={recentSessions} recentTasks={recentTasks} />
      </div>
    </main>
  );
}
