import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { HomeScreen, type HomeRequest } from './home/HomeScreen';
import { RunningChatsProvider } from './home/RunningChats';
import './workspace/workspace-shell.css';
import { ConversationWindow } from './workspace/ConversationWindow';
import type { OnboardingPreferences } from './onboarding/model';
import { signOut } from './auth/session';
import type { ApiRequest } from './account-api';
import { getBrowserDeviceSettings, saveBrowserDeviceSettings, type DeviceSettings } from './onboarding/deviceSettings';
import type { DeploymentProject } from './account/services/AccountServices';
import type { CoderAdvancedAction, CoderChatAction } from './coder/coder-model';
import type { SelectedChat, TurnRequest } from './workspace/useConversation';
import type { RunningChat } from './workspace/running-chat-data';
import type { ToolSettings as ToolValues } from './workspace/tool-config';

const AccountWindow = lazy(() => import('./account/AccountWindow').then(module => ({ default: module.AccountWindow })));
const HistoryWindow = lazy(() => import('./history/HistoryWindow').then(module => ({ default: module.HistoryWindow })));
const TasksWindow = lazy(() => import('./tasks/TasksWindow').then(module => ({ default: module.TasksWindow })));
const CoderWindow = lazy(() => import('./coder/CoderWindow').then(module => ({ default: module.CoderWindow })));
const DesignPreview = lazy(() => import('./workspace/DesignPreview').then(module => ({ default: module.DesignPreview })));
import { ToolPreferences } from './workspace/ToolSettings';

interface Props {
  user: User;
  name: string;
  preferences: OnboardingPreferences;
  request: ApiRequest;
  onPreferencesSaved: (preferences: OnboardingPreferences) => void;
}

type Theme = 'light' | 'dark';
type Overlay = { kind: 'account' } | { kind: 'history' } | { kind: 'tasks' }
  | { kind: 'coder'; project?: DeploymentProject; conversationId?: string } | { kind: 'design'; source: CoderAdvancedAction };
type Conversation = {
  key: string;
  id: string;
  restore?: boolean;
  resume?: RunningChat;
  coder?: boolean;
  project?: DeploymentProject;
  prompt?: TurnRequest;
  promptId?: string;
  composerOrigin?: DOMRect;
  files?: File[];
  selected: readonly SelectedChat[];
};
const themeKey = 'theme-preference';
const schemeQuery = '(prefers-color-scheme: light)';

function readTheme(): Theme {
  return localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark';
}

export function SignedInHome({ user, name, preferences, request, onPreferencesSaved }: Props) {
  const [device, setDevice] = useState(getBrowserDeviceSettings);
  const followSystem = device.followSystemTheme;
  const [theme, setTheme] = useState<Theme>(() => followSystem ? matchMedia(schemeQuery).matches ? 'light' : 'dark' : readTheme());
  const startsInTasks = preferences.start === 'tasks';
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [visibleChat, setVisibleChat] = useState<string | null>(null);
  const conversationVisible = visibleChat !== null;
  const [overlay, setOverlay] = useState<Overlay | null>(startsInTasks ? { kind: 'tasks' } : null);
  const [tools, setTools] = useState<ToolValues>({});
  const homeFocus = useRef<HTMLElement | null>(null);
  const home = useRef<HTMLDivElement>(null);
  const overlayFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    function accountShortcut(event: KeyboardEvent) {
      if (event.key !== ',' || (!event.ctrlKey && !event.metaKey) || event.altKey || event.repeat) return;
      if (overlay && overlay.kind !== 'account') return;
      event.preventDefault();
      if (overlay) closeOverlay();
      else {
        overlayFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setOverlay({ kind: 'account' });
      }
    }
    window.addEventListener('keydown', accountShortcut);
    return () => window.removeEventListener('keydown', accountShortcut);
  }, [overlay]);

  useEffect(() => {
    const scheme = matchMedia(schemeQuery);
    const onSystemTheme = () => setTheme(scheme.matches ? 'light' : 'dark');
    const onStoredTheme = (event: StorageEvent) => {
      if (event.key === themeKey && !followSystem) setTheme(readTheme());
    };
    if (followSystem) {
      onSystemTheme();
      scheme.addEventListener('change', onSystemTheme);
    }
    window.addEventListener('storage', onStoredTheme);
    return () => {
      scheme.removeEventListener('change', onSystemTheme);
      window.removeEventListener('storage', onStoredTheme);
    };
  }, [followSystem]);

  function openConversation(next: Partial<Omit<Conversation, 'key' | 'selected'>> = {}, selection: readonly SelectedChat[] = []) {
    if (!conversationVisible) homeFocus.current = overlayFocus.current;
    const existing = next.id && conversations.find(chat => chat.id === next.id);
    const key = existing ? existing.key : crypto.randomUUID();
    if (!existing || next.files?.length || next.prompt || (next.resume && existing.resume?.messageId !== next.resume.messageId)) {
      const entry = { ...next, key, id: next.id ?? crypto.randomUUID(), selected: existing ? existing.selected : selection,
        ...(next.prompt && { promptId: crypto.randomUUID() }) };
      setConversations(current => existing
        ? current.map(chat => chat.key === key ? { ...chat, ...entry, restore: chat.restore } : chat)
        : [...current, entry]);
    }
    setOverlay(null);
    setVisibleChat(key);
  }

  function openRunningChat(chat: RunningChat, source: HTMLButtonElement) {
    overlayFocus.current = source;
    openConversation({ id: chat.conversationId, restore: true, resume: chat });
  }

  function returnHome() {
    setVisibleChat(null);
    requestAnimationFrame(() => {
      const source = homeFocus.current;
      source?.focus();
      if (source?.closest('.home-dock') && document.activeElement !== source) {
        home.current?.querySelector<HTMLButtonElement>('.home-dock-toggle')?.focus();
      }
    });
  }

  function startCoding(action: CoderChatAction) {
    const files = action.file ? [new File([action.file.content], action.file.path.split('/').at(-1) || 'workspace.txt', { type: 'text/plain' })] : [];
    openConversation({
      id: action.conversationId,
      coder: true,
      project: action.project,
      files: action.prompt ? undefined : files,
      prompt: action.prompt ? { prompt: action.prompt, files, plan: false, ultra: false, memory: true } : undefined,
    });
  }

  function selectChats(key: string, selected: readonly SelectedChat[]) {
    setConversations(current => current.map(chat => chat.key === key ? { ...chat, selected } : chat));
  }

  function openWorkspace(request: HomeRequest) {
    const source = document.activeElement;
    overlayFocus.current = source instanceof HTMLElement ? source : null;
    if (request.kind === 'prompt') {
      const composer = home.current?.querySelector('.home-composer');
      openConversation({ prompt: request, composerOrigin: composer?.getBoundingClientRect() });
    }
    else if (request.kind === 'panel' && request.panel === 'history') setOverlay({ kind: 'history' });
    else if (request.kind === 'panel' && request.panel === 'profile') setOverlay({ kind: 'account' });
    else if (request.kind === 'panel' && request.panel === 'tasks') setOverlay({ kind: 'tasks' });
    else if (request.kind === 'panel' && request.panel === 'coder') setOverlay({ kind: 'coder' });
  }

  function closeOverlay() {
    setOverlay(null);
    requestAnimationFrame(() => {
      const source = overlayFocus.current;
      source?.focus();
      if (source?.closest('.home-dock') && document.activeElement !== source) {
        home.current?.querySelector<HTMLButtonElement>('.home-dock-toggle')?.focus();
      }
    });
  }

  function updateDevice(settings: DeviceSettings) {
    saveBrowserDeviceSettings(settings);
    setDevice(settings);
  }

  function chooseTheme(next: Theme) {
    if (followSystem) updateDevice({ ...device, followSystemTheme: false });
    localStorage.setItem(themeKey, next);
    setTheme(next);
  }

  const avatar = user.user_metadata.avatar_url ?? user.user_metadata.picture;
  const avatarUrl = typeof avatar === 'string' && /^https:\/\//i.test(avatar) ? avatar : null;

  return (
    <ToolPreferences.Provider value={{ values: tools, toggle: (key, enabled) => {
      const keys = typeof key === 'string' ? [key] : key;
      setTools(previous => ({ ...previous, ...Object.fromEntries(keys.map(key => [key, enabled])) }));
    } }}>
      <RunningChatsProvider request={request} currentId={conversations.find(chat => chat.key === visibleChat)?.id} onOpen={openRunningChat}>
      <div ref={home} hidden={conversationVisible} inert={overlay !== null}>
        <HomeScreen
          request={request}
          composerActive={!conversationVisible && overlay === null}
          displayName={name}
          avatarUrl={avatarUrl}
          start={preferences.start}
          animatedIcons={device.animatedIcons}
          theme={theme}
          onToggleTheme={() => chooseTheme(theme === 'dark' ? 'light' : 'dark')}
          onOpenWorkspace={openWorkspace}
        />
      </div>
      {conversations.map(conversation => (
        <ConversationWindow key={conversation.key} visible={visibleChat === conversation.key} composerActive={visibleChat === conversation.key && overlay === null}
          request={request} theme={theme} animatedIcons={device.animatedIcons} avatarUrl={avatarUrl}
          id={conversation.id} restore={conversation.restore} resume={conversation.resume} coder={conversation.coder} project={conversation.project}
          initialPrompt={conversation.prompt} initialPromptId={conversation.promptId} composerOrigin={conversation.composerOrigin}
          initialFiles={conversation.files} tools={tools}
          selected={conversation.selected} onSelect={selection => selectChats(conversation.key, selection)} onHome={returnHome}
          onOpenAccount={() => openWorkspace({ kind: 'panel', panel: 'profile' })}
          onOpenHistory={() => openWorkspace({ kind: 'panel', panel: 'history' })}
          onOpenTasks={() => openWorkspace({ kind: 'panel', panel: 'tasks' })}
          onOpenCoder={id => {
            overlayFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setOverlay({ kind: 'coder', conversationId: conversation.coder ? id : undefined, project: conversation.project });
          }} />
      ))}
      {overlay && (
        <Suspense fallback={<div className="app-overlay-status" role="status">Opening workspace…</div>}>
          {overlay.kind === 'account' ? (
            <AccountWindow user={{ id: user.id, name, email: user.email, avatarUrl }} request={request}
              preferences={preferences} theme={theme} settings={device} onPreferencesSaved={onPreferencesSaved}
              onSettingsChanged={updateDevice} onThemeChanged={chooseTheme} onSignOut={signOut} onClose={closeOverlay}
              onStartCoding={project => setOverlay({ kind: 'coder', project })} />
          ) : overlay.kind === 'tasks' ? (
            <TasksWindow theme={theme} userId={user.id} onClose={closeOverlay} />
          ) : overlay.kind === 'coder' ? (
            <CoderWindow request={request} theme={theme} onClose={closeOverlay} initialProject={overlay.project}
              conversationId={overlay.conversationId} onOpenChat={startCoding}
              onOpenAdvanced={source => setOverlay({ kind: 'design', source })} />
          ) : overlay.kind === 'design' ? (
            <DesignPreview source={overlay.source} theme={theme}
              onClose={() => setOverlay({ kind: 'coder', conversationId: overlay.source.conversationId, project: overlay.source.project })}
              onSubmit={prompt => startCoding({ project: overlay.source.project, conversationId: overlay.source.conversationId, prompt })} />
          ) : (
            <HistoryWindow request={request} theme={theme} onClose={closeOverlay}
              onUseContext={sessions => {
                if (visibleChat) {
                  selectChats(visibleChat, sessions);
                  closeOverlay();
                } else openConversation({}, sessions);
              }} />
          )}
        </Suspense>
      )}
      </RunningChatsProvider>
    </ToolPreferences.Provider>
  );
}
