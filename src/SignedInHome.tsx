import { useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { HomeScreen, type HomeRequest } from './home/HomeScreen';
import type { OnboardingPreferences } from './onboarding/model';
import { supabase } from './auth/session';
import type { accountRequest } from './account-api';
import { getBrowserDeviceSettings, saveBrowserDeviceSettings } from './onboarding/deviceSettings';

interface Props {
  user: User;
  name: string;
  preferences: OnboardingPreferences;
  request: (path: string, options: Parameters<typeof accountRequest>[2]) => Promise<unknown>;
}

interface RecentItem {
  id: string;
  title: string;
  meta: string;
}

type Theme = 'light' | 'dark';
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

export function SignedInHome({ user, name, preferences, request }: Props) {
  const [followSystem, setFollowSystem] = useState(() => getBrowserDeviceSettings().followSystemTheme);
  const [theme, setTheme] = useState<Theme>(() => followSystem ? matchMedia(schemeQuery).matches ? 'light' : 'dark' : readTheme());
  const startsInTasks = preferences.start === 'tasks';
  const [workspaceOpened, setWorkspaceOpened] = useState(startsInTasks);
  const [workspaceVisible, setWorkspaceVisible] = useState(startsInTasks);
  const [recentSessions, setRecentSessions] = useState<RecentItem[]>([]);
  const [recentTasks, setRecentTasks] = useState<RecentItem[]>([]);
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const pending = useRef<HomeRequest | null>(startsInTasks ? { kind: 'panel', panel: 'tasks' } : null);
  const homeFocus = useRef<HTMLElement | null>(null);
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
      }
    }
    window.addEventListener('message', onWorkspaceMessage);
    return () => window.removeEventListener('message', onWorkspaceMessage);
  }, []);

  useEffect(() => {
    const scheme = matchMedia(schemeQuery);
    const onSystemTheme = () => setTheme(scheme.matches ? 'light' : 'dark');
    const onStoredTheme = (event: StorageEvent) => {
      if (event.key === themeKey && !followSystem) setTheme(readTheme());
    };
    if (followSystem) scheme.addEventListener('change', onSystemTheme);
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
  }, [request, user.id, workspaceVisible]);

  function openWorkspace(request: HomeRequest) {
    if (document.activeElement instanceof HTMLElement) homeFocus.current = document.activeElement;
    pending.current = request;
    setWorkspaceOpened(true);
    setWorkspaceVisible(true);
  }

  useEffect(() => {
    if (!workspaceVisible) return;
    frame.current?.focus();
    dispatchRequest();
  }, [workspaceVisible]);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    if (followSystem) {
      setFollowSystem(false);
      saveBrowserDeviceSettings({ ...getBrowserDeviceSettings(), followSystemTheme: false });
    }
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
          animatedIcons={getBrowserDeviceSettings().animatedIcons}
          theme={theme}
          onToggleTheme={toggleTheme}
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
    </>
  );
}
