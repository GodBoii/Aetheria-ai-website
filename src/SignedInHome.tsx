import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { HomeScreen, type HomeRequest } from './home/HomeScreen';
import type { OnboardingPreferences } from './onboarding/model';
import { signOut, supabase } from './auth/session';
import type { ApiRequest } from './account-api';
import { getBrowserDeviceSettings, saveBrowserDeviceSettings, type DeviceSettings } from './onboarding/deviceSettings';
import type { DeploymentProject } from './account/services/AccountServices';

const AccountWindow = lazy(() => import('./account/AccountWindow').then(module => ({ default: module.AccountWindow })));
const HistoryWindow = lazy(() => import('./history/HistoryWindow').then(module => ({ default: module.HistoryWindow })));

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
type Overlay = { kind: 'account' } | { kind: 'history'; sessionId?: string };
type WorkspaceAction = HomeRequest
  | { kind: 'resume'; id: string }
  | { kind: 'context'; sessions: readonly { id: string; title: string }[] }
  | { kind: 'deployment'; project: DeploymentProject };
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
  const [workspaceOpened, setWorkspaceOpened] = useState(startsInTasks);
  const [workspaceVisible, setWorkspaceVisible] = useState(startsInTasks);
  const [recentSessions, setRecentSessions] = useState<RecentItem[]>([]);
  const [recentTasks, setRecentTasks] = useState<RecentItem[]>([]);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const pending = useRef<WorkspaceAction | null>(startsInTasks ? { kind: 'panel', panel: 'tasks' } : null);
  const homeFocus = useRef<HTMLElement | null>(null);
  const overlayFocus = useRef<HTMLElement | null>(null);
  const currentTheme = useRef(theme);

  function dispatchRequest() {
    if (!ready.current || !pending.current || !frame.current?.contentWindow) return;
    frame.current.contentWindow.postMessage({ type: 'aetheria:open-workspace', request: pending.current }, window.location.origin);
    pending.current = null;
  }

  useEffect(() => {
    function onWorkspaceMessage(event: MessageEvent<unknown>) {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      const { data } = event;
      if (!data || typeof data !== 'object' || !('type' in data)) return;
      if (data.type === 'aetheria:workspace-ready') {
        ready.current = true;
        frame.current?.contentWindow?.postMessage({ type: 'aetheria:workspace-theme', theme: currentTheme.current }, window.location.origin);
        dispatchRequest();
      } else if (data.type === 'aetheria:go-home') {
        setWorkspaceVisible(false);
        window.requestAnimationFrame(() => homeFocus.current?.focus());
      } else if (data.type === 'aetheria:show-account' || data.type === 'aetheria:show-history') {
        overlayFocus.current = frame.current;
        setOverlay({ kind: data.type === 'aetheria:show-account' ? 'account' : 'history' });
      }
    }
    window.addEventListener('message', onWorkspaceMessage);
    return () => window.removeEventListener('message', onWorkspaceMessage);
  }, []);

  useEffect(() => {
    function accountShortcut(event: KeyboardEvent) {
      if (event.key !== ',' || (!event.ctrlKey && !event.metaKey) || event.altKey || event.repeat) return;
      if (overlay?.kind === 'history') return;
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
    currentTheme.current = theme;
    frame.current?.contentWindow?.postMessage({ type: 'aetheria:workspace-theme', theme }, window.location.origin);
  }, [theme]);

  useEffect(() => {
    if (workspaceVisible) return;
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
  }, [request, user.id, workspaceVisible, historyRevision]);

  function enterWorkspace(request: WorkspaceAction) {
    if (document.activeElement instanceof HTMLElement) homeFocus.current = document.activeElement;
    pending.current = request;
    setOverlay(null);
    if (workspaceVisible && ready.current) {
      frame.current?.focus();
      dispatchRequest();
      return;
    }
    setWorkspaceOpened(true);
    setWorkspaceVisible(true);
  }

  function openWorkspace(request: HomeRequest) {
    const source = document.activeElement;
    overlayFocus.current = source instanceof HTMLElement ? source : null;
    if (request.kind === 'session') setOverlay({ kind: 'history', sessionId: request.id });
    else if (request.kind === 'panel' && request.panel === 'history') setOverlay({ kind: 'history' });
    else if (request.kind === 'panel' && request.panel === 'profile') setOverlay({ kind: 'account' });
    else enterWorkspace(request);
  }

  function closeOverlay() {
    setOverlay(null);
    requestAnimationFrame(() => overlayFocus.current?.focus());
  }

  useEffect(() => {
    if (!workspaceVisible) return;
    frame.current?.focus();
    dispatchRequest();
  }, [workspaceVisible]);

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
      <div hidden={workspaceVisible}>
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
      {workspaceOpened && (
        <iframe
          className="app-workspace-frame"
          title="Aetheria workspace"
          src="/workspace.html"
          allow="microphone; clipboard-read; clipboard-write; fullscreen"
          hidden={!workspaceVisible}
          ref={frame}
        />
      )}
      {overlay && (
        <Suspense fallback={<div className="app-overlay-status" role="status">Opening {overlay.kind === 'account' ? 'Account' : 'Past Chats'}…</div>}>
          {overlay.kind === 'account' ? (
            <AccountWindow user={{ id: user.id, name, email: user.email, avatarUrl }} request={request}
              preferences={preferences} theme={theme} settings={device} onPreferencesSaved={onPreferencesSaved}
              onSettingsChanged={updateDevice} onThemeChanged={chooseTheme} onSignOut={signOut} onClose={closeOverlay}
              onStartCoding={project => enterWorkspace({ kind: 'deployment', project })} />
          ) : (
            <HistoryWindow request={request} theme={theme} initialSessionId={overlay.sessionId} onClose={closeOverlay}
              onResume={id => enterWorkspace({ kind: 'resume', id })}
              onUseContext={sessions => enterWorkspace({ kind: 'context', sessions })}
              onHistoryChanged={() => setHistoryRevision(value => value + 1)} />
          )}
        </Suspense>
      )}
    </>
  );
}
