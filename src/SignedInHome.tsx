import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { HomeScreen, type HomeRequest } from './home/HomeScreen';
import type { OnboardingPreferences } from './onboarding/model';
import { signOut, supabase } from './auth/session';
import type { ApiRequest } from './account-api';
import { getBrowserDeviceSettings, saveBrowserDeviceSettings, type DeviceSettings } from './onboarding/deviceSettings';
import type { DeploymentProject } from './account/services/AccountServices';
import type { CoderAdvancedAction, CoderChatAction } from './coder/coder-model';
import type { SelectedChat, TurnRequest } from './workspace/useConversation';
import type { ToolSettings as ToolValues } from './workspace/tool-config';

const AccountWindow = lazy(() => import('./account/AccountWindow').then(module => ({ default: module.AccountWindow })));
const HistoryWindow = lazy(() => import('./history/HistoryWindow').then(module => ({ default: module.HistoryWindow })));
const TasksWindow = lazy(() => import('./tasks/TasksWindow').then(module => ({ default: module.TasksWindow })));
const ConversationWindow = lazy(() => import('./workspace/ConversationWindow').then(module => ({ default: module.ConversationWindow })));
const CoderWindow = lazy(() => import('./coder/CoderWindow').then(module => ({ default: module.CoderWindow })));
const DesignPreview = lazy(() => import('./workspace/DesignPreview').then(module => ({ default: module.DesignPreview })));
const ToolSettings = lazy(() => import('./workspace/ToolSettings').then(module => ({ default: module.ToolSettings })));

interface Props {
  user: User;
  name: string;
  preferences: OnboardingPreferences;
  request: ApiRequest;
  onPreferencesSaved: (preferences: OnboardingPreferences) => void;
}

interface RecentItem {
  id: string;
  title: string;
  meta: string;
}

type Theme = 'light' | 'dark';
type Overlay = { kind: 'account' } | { kind: 'history'; sessionId?: string } | { kind: 'tasks'; taskId?: string }
  | { kind: 'coder'; project?: DeploymentProject; conversationId?: string } | { kind: 'design'; source: CoderAdvancedAction } | { kind: 'tools' };
type Conversation = {
  key: string;
  id: string;
  restore?: boolean;
  coder?: boolean;
  project?: DeploymentProject;
  prompt?: TurnRequest;
  files?: File[];
  voice?: 'dictation' | 'smart';
  selected: readonly SelectedChat[];
};
const themeKey = 'theme-preference';
const schemeQuery = '(prefers-color-scheme: light)';

function readTheme(): Theme {
  return localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark';
}

function recentItems(payload: unknown, kind: 'session' | 'task'): RecentItem[] {
  if (!Array.isArray(payload)) return [];
  const idKey = kind === 'session' ? 'session_id' : 'id';
  const titleKey = kind === 'session' ? 'session_title' : 'text';
  return payload.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const id: unknown = Reflect.get(item, idKey);
    const title: unknown = Reflect.get(item, titleKey);
    const created: unknown = Reflect.get(item, 'created_at');
    if (typeof id !== 'string' && typeof id !== 'number') return [];
    const date = new Date(typeof created === 'number' ? created * 1000 : typeof created === 'string' ? created : NaN);
    return [{
      id: String(id),
      title: typeof title === 'string' && title.trim() ? title.trim() : kind === 'session' ? 'Untitled conversation' : 'Untitled task',
      meta: Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { dateStyle: 'medium' }) : '',
    }];
  });
}

export function SignedInHome({ user, name, preferences, request, onPreferencesSaved }: Props) {
  const [device, setDevice] = useState(getBrowserDeviceSettings);
  const followSystem = device.followSystemTheme;
  const [theme, setTheme] = useState<Theme>(() => followSystem ? matchMedia(schemeQuery).matches ? 'light' : 'dark' : readTheme());
  const startsInTasks = preferences.start === 'tasks';
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [visibleChat, setVisibleChat] = useState<string | null>(null);
  const conversationVisible = visibleChat !== null;
  const [recentSessions, setRecentSessions] = useState<RecentItem[]>([]);
  const [recentTasks, setRecentTasks] = useState<RecentItem[]>([]);
  const [overlay, setOverlay] = useState<Overlay | null>(startsInTasks ? { kind: 'tasks' } : null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [tasksRevision, setTasksRevision] = useState(0);
  const [tools, setTools] = useState<ToolValues>({});
  const homeFocus = useRef<HTMLElement | null>(null);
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

  useEffect(() => {
    if (conversationVisible) return;
    const controller = new AbortController();
    const { signal } = controller;
    void request('/api/sessions?limit=6&offset=0', { signal }).then(
      result => { if (!signal.aborted) setRecentSessions(recentItems(result, 'session')); },
      () => { /* History remains available through the workspace. */ },
    );
    void supabase.from('tasks').select('id,text,created_at').eq('user_id', user.id)
      .order('created_at', { ascending: false }).limit(6).abortSignal(signal).then(
        ({ data }) => { if (!signal.aborted && data) setRecentTasks(recentItems(data, 'task')); },
        () => { /* The Tasks panel handles its own loading errors. */ },
      );
    return () => controller.abort();
  }, [request, user.id, conversationVisible, historyRevision, tasksRevision]);

  function openConversation(next: Partial<Omit<Conversation, 'key' | 'selected'>> = {}, selection: readonly SelectedChat[] = []) {
    if (!conversationVisible) homeFocus.current = overlayFocus.current;
    const existing = next.id && conversations.find(chat => chat.id === next.id);
    const key = existing ? existing.key : crypto.randomUUID();
    if (!existing || next.files?.length || next.prompt) {
      const entry = { ...next, key, id: next.id ?? crypto.randomUUID(), selected: existing ? existing.selected : selection };
      setConversations(current => existing
        ? current.map(chat => chat.key === key ? { ...chat, ...entry } : chat)
        : [...current, entry]);
    }
    setOverlay(null);
    setVisibleChat(key);
  }

  function returnHome() {
    setVisibleChat(null);
    requestAnimationFrame(() => homeFocus.current?.focus());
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
    if (request.kind === 'session') setOverlay({ kind: 'history', sessionId: request.id });
    else if (request.kind === 'task') setOverlay({ kind: 'tasks', taskId: request.id });
    else if (request.kind === 'prompt') openConversation({ prompt: request });
    else if (request.kind === 'panel' && request.panel === 'history') setOverlay({ kind: 'history' });
    else if (request.kind === 'panel' && request.panel === 'profile') setOverlay({ kind: 'account' });
    else if (request.kind === 'panel' && request.panel === 'tasks') setOverlay({ kind: 'tasks' });
    else if (request.kind === 'panel' && request.panel === 'coder') setOverlay({ kind: 'coder' });
    else if (request.kind === 'panel' && request.panel === 'tools') setOverlay({ kind: 'tools' });
    else if (request.kind === 'panel' && request.panel === 'voice') openConversation({ voice: 'dictation' });
    else if (request.kind === 'panel' && request.panel === 'smart-voice') openConversation({ voice: 'smart' });
  }

  function closeOverlay() {
    setOverlay(null);
    requestAnimationFrame(() => overlayFocus.current?.focus());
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
    <>
      <div hidden={conversationVisible} inert={overlay !== null}>
        <HomeScreen
          displayName={name}
          avatarUrl={avatarUrl}
          goals={preferences.goals}
          start={preferences.start}
          animatedIcons={device.animatedIcons}
          theme={theme}
          onToggleTheme={() => chooseTheme(theme === 'dark' ? 'light' : 'dark')}
          onOpenWorkspace={openWorkspace}
          recentSessions={recentSessions}
          recentTasks={recentTasks}
        />
      </div>
      {conversations.map(conversation => (
        <Suspense key={conversation.key} fallback={visibleChat === conversation.key
          ? <div className="app-overlay-status" role="status">Opening conversation…</div> : null}>
          <ConversationWindow visible={visibleChat === conversation.key} request={request} theme={theme} animatedIcons={device.animatedIcons} avatarUrl={avatarUrl}
            id={conversation.id} restore={conversation.restore} coder={conversation.coder} project={conversation.project}
            initialPrompt={conversation.prompt} initialVoice={conversation.voice} initialFiles={conversation.files} tools={tools}
            selected={conversation.selected} onSelect={selection => selectChats(conversation.key, selection)} onHome={returnHome}
            onOpenAccount={() => openWorkspace({ kind: 'panel', panel: 'profile' })}
            onOpenHistory={() => openWorkspace({ kind: 'panel', panel: 'history' })}
            onOpenTasks={() => openWorkspace({ kind: 'panel', panel: 'tasks' })}
            onOpenTools={() => openWorkspace({ kind: 'panel', panel: 'tools' })}
            onOpenCoder={id => {
              overlayFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
              setOverlay({ kind: 'coder', conversationId: conversation.coder ? id : undefined, project: conversation.project });
            }} />
        </Suspense>
      ))}
      {overlay && (
        <Suspense fallback={<div className="app-overlay-status" role="status">Opening workspace…</div>}>
          {overlay.kind === 'account' ? (
            <AccountWindow user={{ id: user.id, name, email: user.email, avatarUrl }} request={request}
              preferences={preferences} theme={theme} settings={device} onPreferencesSaved={onPreferencesSaved}
              onSettingsChanged={updateDevice} onThemeChanged={chooseTheme} onSignOut={signOut} onClose={closeOverlay}
              onStartCoding={project => setOverlay({ kind: 'coder', project })} />
          ) : overlay.kind === 'tasks' ? (
            <TasksWindow theme={theme} userId={user.id} initialTaskId={overlay.taskId} onClose={closeOverlay}
              onTasksChanged={() => setTasksRevision(value => value + 1)} />
          ) : overlay.kind === 'coder' ? (
            <CoderWindow request={request} theme={theme} onClose={closeOverlay} initialProject={overlay.project}
              conversationId={overlay.conversationId} onOpenChat={startCoding}
              onOpenAdvanced={source => setOverlay({ kind: 'design', source })} />
          ) : overlay.kind === 'design' ? (
            <DesignPreview source={overlay.source} theme={theme}
              onClose={() => setOverlay({ kind: 'coder', conversationId: overlay.source.conversationId, project: overlay.source.project })}
              onSubmit={prompt => startCoding({ project: overlay.source.project, conversationId: overlay.source.conversationId, prompt })} />
          ) : overlay.kind === 'tools' ? (
            <ToolSettings theme={theme} values={tools} onClose={closeOverlay}
              onToggle={(key, enabled) => setTools(previous => ({ ...previous, [key]: enabled }))} />
          ) : (
            <HistoryWindow request={request} theme={theme} initialSessionId={overlay.sessionId} onClose={closeOverlay}
              onResume={(id, coder) => openConversation({ id, coder, restore: true })}
              onUseContext={sessions => {
                if (visibleChat) {
                  selectChats(visibleChat, sessions);
                  closeOverlay();
                } else openConversation({}, sessions);
              }}
              onHistoryChanged={() => setHistoryRevision(value => value + 1)} />
          )}
        </Suspense>
      )}
    </>
  );
}
