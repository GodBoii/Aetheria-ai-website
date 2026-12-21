import { useEffect, useRef, useState } from 'react';
import { ChatComposer } from '../workspace/ChatComposer';
import { mountWorkspace } from '../workspace/client-workspace.mjs';
import { backendUrl } from '../runtime-config';
import type { ApiRequest } from '../account-api';
import { startAuthParticles } from '../auth/authParticles';
import { presentationTemplates } from './homeData';
import { HomeDock } from './HomeDock';
import type { WaveOrigin } from '../workspace/useSurfaceWave';
import { HomeIcon } from './HomeIcon';
import { PresentationTemplates } from './HomeShortcuts';
import './home.css';

export type WorkspacePanel = 'history' | 'tasks' | 'coder' | 'creation' | 'profile';

export type HomeRequest =
  | { kind: 'prompt'; prompt: string; files: File[]; plan: boolean; ultra: boolean; memory: boolean; templateId?: string }
  | { kind: 'panel'; panel: WorkspacePanel; origin?: WaveOrigin };

interface HomeScreenProps {
  userId: string;
  request: ApiRequest;
  composerActive: boolean;
  displayName: string;
  avatarUrl?: string | null;
  start?: string;
  animatedIcons?: boolean;
  theme: 'dark' | 'light';
  prompt: string;
  onDraftChange: (prompt: string) => void;
  onToggleTheme: () => void;
  onOpenWorkspace: (request: HomeRequest) => void;
}

export function WindowControls({ theme, onToggleTheme }: Pick<HomeScreenProps, 'theme' | 'onToggleTheme'>) {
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
  userId, request, composerActive, displayName, avatarUrl, start, animatedIcons = false, theme, onToggleTheme, onOpenWorkspace,
  prompt, onDraftChange: setPrompt,
}: HomeScreenProps) {
  const [templateId, setTemplateId] = useState<string>();
  const privateView = useRef<(() => void) | null>(null);
  useEffect(() => () => privateView.current?.(), [userId]);
  function openPrivate() {
    if (privateView.current) return;
    privateView.current = mountWorkspace({
      account: userId,
      origin: backendUrl,
      history: (path, signal) => request('/api' + path, { signal }),
      dark: theme === 'dark',
      closed: () => { privateView.current = null; },
      async cloud(body, signal) {
        const ready = await request('/api/private/turn', { signal });
        if (!ready || typeof ready !== 'object' || !('contract' in ready) || ready.contract !== 'private-text-v1') {
          throw new Error('Unavailable');
        }
        const result = await request('/api/private/turn', { method: 'POST', body, signal, timeoutMs: 60000 });
        if (!result || typeof result !== 'object' || !('reply' in result) || typeof result.reply !== 'string') {
          throw new Error('Private processing unavailable');
        }
        return result.reply;
      },
    });
  }
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const space = useRef<HTMLDivElement>(null);
  const starfield = useRef<HTMLCanvasElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const template = presentationTemplates.find(item => item.id === templateId);

  useEffect(() => {
    if (!space.current || !starfield.current || !mark.current) return;
    return startAuthParticles({
      layout: space.current,
      canvas: starfield.current,
      artwork: mark.current,
      space: true,
      compactScene: true,
    });
  }, []);

  function openPanel(panel: WorkspacePanel, origin?: WaveOrigin) {
    onOpenWorkspace({ kind: 'panel', panel, origin });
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
        <div className="home-particle-mark" ref={mark} />
      </div>
      <HomeDock avatarUrl={avatarUrl} onOpen={openPanel} />
      <WindowControls theme={theme} onToggleTheme={onToggleTheme} />
      <div className="home-stage">
        <header className="home-welcome">
          <div className="home-welcome-copy">
            <h1>Hello {greeting}</h1>
            <p>What can I do for you?</p>
            <button type="button" className="private-launch" onClick={openPrivate}>Private workspace</button>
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
        {start === 'slides' && (
          <section className="home-templates" aria-label="Presentation templates">
            <PresentationTemplates templateId={templateId} onSelect={selectTemplate} />
          </section>
        )}
      </div>
    </main>
  );
}
