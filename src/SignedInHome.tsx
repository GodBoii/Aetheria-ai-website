import { ProductTours } from './tours/ProductTours';
import { Component, useEffectEvent, type ReactNode, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { User } from '@supabase/supabase-js';
import { OpenChat } from './history/chat-links';
import { HomeScreen, WindowControls, type HomeRequest } from './home/HomeScreen';
import { RunningChatsProvider } from './home/RunningChats';
import { PresentationProvider } from './workspace/PresentationCard';
import './workspace/workspace-shell.css';
import type { OnboardingPreferences } from './onboarding/model';
import { signOut } from './auth/session';
import type { ApiRequest } from './account-api';
import { mountNotificationPet, setPetTheme } from './notification-pet';
import { storageKey as deviceKey } from './browser-device-preferences';
import { getBrowserDeviceSettings, saveBrowserDeviceSettings, type DeviceSettings } from './onboarding/deviceSettings';
import type { DeploymentProject } from './account/services/AccountServices';
import type { CoderChatAction } from './coder/coder-model';
import type { SelectedChat, TurnRequest } from './workspace/useConversation';
import type { RunningChat } from './workspace/running-chat-data';
import type { ToolSettings as ToolValues } from './workspace/tool-config';
import type { WaveOrigin } from './workspace/useSurfaceWave';
import { useCreationCloseWave } from './creation/useCreationWave';
import { useCreationDesktop } from './creation/useCreationDesktop';

const loadConversation = () => import('./workspace/ConversationWindow');
const ConversationWindow = lazy(() => loadConversation().then(module => ({ default: module.ConversationWindow })));
const AccountWindow = lazy(() => import('./account/AccountWindow').then(module => ({ default: module.AccountWindow })));
const loadHistory = () => lazy(() => import('./history/HistoryWindow').then(module => ({ default: module.HistoryWindow })));

class HistoryBoundary extends Component<{ children: (window: ReturnType<typeof loadHistory>) => ReactNode; close: () => void }> {
  state = { failed: false, window: loadHistory() };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return (
      <Suspense fallback={<div className="app-overlay-status" role="status">Opening chats…</div>}>
        {this.props.children(this.state.window)}
      </Suspense>
    );
    return <dialog ref={node => { node?.showModal(); }} onCancel={this.props.close} aria-label="Chats">
      <p role="alert">Could not open Chats.</p>
      <button onClick={() => this.setState({ failed: false, window: loadHistory() })}>Retry</button>
      <button onClick={this.props.close}>Close</button>
    </dialog>;
  }
}
const TasksWindow = lazy(() => import('./tasks/TasksWindow').then(module => ({ default: module.TasksWindow })));
const CoderWindow = lazy(() => import('./coder/CoderWindow').then(module => ({ default: module.CoderWindow })));
import { ToolPreferences } from './workspace/ToolSettings';

interface Props {
  firstSetup: boolean;
  user: User;
  name: string;
  preferences: OnboardingPreferences;
  request: ApiRequest;
  onPreferencesSaved: (preferences: OnboardingPreferences) => void;
}

type Theme = 'light' | 'dark';
type Overlay = { kind: 'account' } | { kind: 'history'; id?: string; preferredWorkspace?: 'creation' | 'coder' | 'computer' } | { kind: 'tasks' }
  | { kind: 'coder'; project?: DeploymentProject; conversationId?: string };
type Conversation = {
  key: string;
  id: string;
  restore?: boolean;
  resume?: RunningChat;
  coder?: boolean;
  creation?: boolean;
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
  try { return localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark'; }
  catch { return 'dark'; }
}

export function SignedInHome({ firstSetup, user, name, preferences, request, onPreferencesSaved }: Props) {
  const [device, setDevice] = useState(getBrowserDeviceSettings);
  const followSystem = device.followSystemTheme;
  const manualTheme = useRef(readTheme());
  const [theme, setTheme] = useState<Theme>(() => followSystem ? matchMedia(schemeQuery).matches ? 'light' : 'dark' : readTheme());
  const themeTransition = useRef<{ transition: ViewTransition; next: Theme } | null>(null);
  const startsInTasks = preferences.start === 'tasks';
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [visibleChat, setVisibleChat] = useState<string | null>(null);
  const [creationOpening, setCreationOpening] = useState(false);
  const [homeDraft, setHomeDraft] = useState('');
  // Renew an expired spare only on continued typing, never on an idle timer.
  const [draftEpoch, setDraftEpoch] = useState(0);
  const draftStarted = useRef(0);
  const composing = homeDraft.length > 0 && visibleChat === null;
  const releaseSpare = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => releaseSpare.current?.(), [user.id]);
  useEffect(() => {
    if (!composing) return;
    let stopped = false;
    void import('./workspace/transport').then(({ prepareFirstChat }) => {
      if (stopped) return;
      releaseSpare.current?.();
      releaseSpare.current = prepareFirstChat(user.id);
    }).catch(() => { /* Ordinary startup still establishes its own socket. */ });
    return () => { stopped = true; };
  }, [composing, user.id, draftEpoch]);
  const [homeDraftSeed, setHomeDraftSeed] = useState<{ prompt: string }>();
  const desktop = useCreationDesktop();
  const [closingWave, setClosingWave] = useState<WaveOrigin>();
  const conversationVisible = visibleChat !== null;
  const [overlay, setOverlay] = useState<Overlay | null>(startsInTasks ? { kind: 'tasks' } : null);
  const browserKey = 'aetheria.cloudBrowser.' + user.id;
  const [tools, setTools] = useState<ToolValues>(() => {
    try { return localStorage.getItem(browserKey) === 'false' ? { enable_browser: false } : {}; }
    catch { return { enable_browser: false }; }
  });
  const homeFocus = useRef<HTMLElement | null>(null);
  const home = useRef<HTMLDivElement>(null);
  const overlayFocus = useRef<HTMLElement | null>(null);
  const waveLayer = useRef<HTMLDivElement>(null);
  const creationReturn = useRef<string | null>(null);
  const creationFocus = useRef<HTMLElement | null>(null);
  useCreationCloseWave(waveLayer, closingWave);

  useEffect(() => {
    function accountShortcut(event: KeyboardEvent) {
      if (event.key !== ',' || (!event.ctrlKey && !event.metaKey) || event.altKey || event.repeat) return;
      if (overlay && overlay.kind !== 'account') return;
      event.preventDefault();
      if (overlay) {
        const account = document.querySelector<HTMLDialogElement>('dialog.account-window[open]');
        if (account) account.requestClose();
        else closeOverlay();
      }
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
      if (event.key === deviceKey || event.key === null) setDevice(getBrowserDeviceSettings());
      if (event.key === themeKey) {
        manualTheme.current = readTheme();
        if (!followSystem) setTheme(manualTheme.current);
      }
    };
    if (followSystem) {
      onSystemTheme();
      scheme.addEventListener('change', onSystemTheme);
    } else setTheme(manualTheme.current);
    window.addEventListener('storage', onStoredTheme);
    return () => {
      scheme.removeEventListener('change', onSystemTheme);
      window.removeEventListener('storage', onStoredTheme);
    };
  }, [followSystem]);

  useEffect(() => {
    if (conversations.length || !home.current) return;
    const target = home.current;
    const prepare = () => {
      // A failed speculative fetch can be retried when the workspace opens.
      void loadConversation().catch(() => undefined);
    };
    target.addEventListener('input', prepare, { once: true });
    return () => target.removeEventListener('input', prepare);
  }, [conversations.length]);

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
    setCreationOpening(false);
    setHomeDraftSeed(undefined);
    setClosingWave(undefined);
    setVisibleChat(key);
  }

  const openNotification = useEffectEvent((id: unknown) => {
    if (typeof id === 'string' && /^[\w-]{1,128}$/.test(id)) openConversation({ id, restore: true });
  });
  useEffect(() => {
    if (device.notificationPet) return mountNotificationPet(id => openNotification(id));
  }, [device.notificationPet]);
  useEffect(() => setPetTheme(theme), [theme, device.notificationPet]);

  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.has('conversation')) {
      openNotification(url.searchParams.get('conversation'));
      url.searchParams.delete('conversation');
      history.replaceState(history.state, '', url);
    }
    function receive(event: MessageEvent) {
      if (event.data?.type === 'open-conversation') openNotification(event.data.conversationId);
    }
    navigator.serviceWorker?.addEventListener('message', receive);
    return () => navigator.serviceWorker?.removeEventListener('message', receive);
  }, []);

  function openCreation(id?: string, fresh = false) {
    if (!fresh) {
      creationReturn.current = visibleChat;
      creationFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    const previous = fresh ? undefined : conversations.filter(chat => chat.creation).at(-1);
    const conversationId = id ?? previous?.id;
    openConversation({ id: conversationId, creation: true, restore: id !== undefined });
    if (desktop && !conversationVisible && !conversationId && homeDraft) setHomeDraftSeed({ prompt: homeDraft });
    setCreationOpening(true);
  }

  function closeCreation(origin?: WaveOrigin, keepConversation?: boolean, draft?: string) {
    const fromAnotherChat = creationReturn.current !== visibleChat;
    if (!keepConversation) {
      setVisibleChat(fromAnotherChat ? creationReturn.current : null);
      if (draft !== undefined && (homeDraftSeed || !homeDraft)) setHomeDraft(draft);
    }
    setCreationOpening(false);
    setHomeDraftSeed(undefined);
    setClosingWave(origin);
    requestAnimationFrame(() => {
      const source = keepConversation ? null : creationFocus.current;
      source?.focus();
      if (!source || document.activeElement !== source) {
        const surface = document.querySelector('.conversation-workspace:not([hidden])') ?? home.current;
        const dock = surface?.querySelector<HTMLButtonElement>('[data-label="Creation Workspace"]');
        dock?.focus();
        if (document.activeElement !== dock) surface?.querySelector<HTMLButtonElement>('.home-dock-toggle')?.focus();
      }
    });
  }

  function openRunningChat(chat: RunningChat, focusTarget: HTMLButtonElement) {
    overlayFocus.current = focusTarget;
    creationReturn.current = visibleChat;
    creationFocus.current = focusTarget;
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
    const files = action.file ? [new File([action.file.content], action.file.path || 'workspace.txt', { type: 'text/plain' })] : [];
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
    else if (request.kind === 'panel' && request.panel === 'creation') openCreation();
  }

  function closeOverlay() {
    setOverlay(null);
    requestAnimationFrame(() => {
      const source = overlayFocus.current;
      source?.focus();
      if (source?.closest('.home-dock') && document.activeElement !== source) {
        const surface = document.querySelector('.conversation-workspace:not([hidden])') ?? home.current;
        surface?.querySelector<HTMLButtonElement>('.home-dock-toggle')?.focus();
      }
    });
  }

  function updateDevice(settings: DeviceSettings) {
    saveBrowserDeviceSettings(settings);
    setDevice(settings);
  }

  function chooseTheme(next: Theme, source = document.activeElement) {
    const applyTheme = () => {
      if (followSystem) updateDevice({ ...getBrowserDeviceSettings(), followSystemTheme: false });
      manualTheme.current = next;
      try { localStorage.setItem(themeKey, next); } catch { /* Keep the preference for this session. */ }
      setTheme(next);
    };

    const root = document.documentElement;
    const clearReveal = () => {
      delete root.dataset.themeTransition;
      root.style.removeProperty('--theme-reveal-x');
      root.style.removeProperty('--theme-reveal-y');
      root.style.removeProperty('--theme-reveal-radius');
    };
    themeTransition.current?.transition.skipTransition();
    themeTransition.current = null;
    if (next === theme || !document.startViewTransition || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      clearReveal();
      applyTheme();
      return;
    }

    const rect = source?.getBoundingClientRect();
    const x = rect?.width ? rect.left + rect.width / 2 : innerWidth / 2;
    const y = rect?.height ? rect.top + rect.height / 2 : innerHeight / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.style.setProperty('--theme-reveal-x', `${x}px`);
    root.style.setProperty('--theme-reveal-y', `${y}px`);
    root.style.setProperty('--theme-reveal-radius', `${radius + 1}px`);
    root.dataset.themeTransition = next;

    const transition = document.startViewTransition(() => {
      if (themeTransition.current?.transition === transition) flushSync(applyTheme);
    });
    themeTransition.current = { transition, next };
    // Resizing or switching tabs can skip the animation; the theme still applies.
    void transition.ready.catch(() => undefined);
    const finish = () => {
      if (themeTransition.current?.transition !== transition) return;
      themeTransition.current = null;
      clearReveal();
    };
    void transition.finished.then(finish, error => {
      finish();
      console.error('Could not apply theme preference', error);
    });
  }
  const toggleTheme = (source: HTMLButtonElement) => chooseTheme((themeTransition.current?.next ?? theme) === 'dark' ? 'light' : 'dark', source);

  const avatar = user.user_metadata.avatar_url ?? user.user_metadata.picture;
  const avatarUrl = typeof avatar === 'string' && /^https:\/\//i.test(avatar) ? avatar : null;

  return (
    <ToolPreferences.Provider value={{ values: tools, toggle: (key, enabled) => {
      const keys = typeof key === 'string' ? [key] : key;
      if (keys.includes('enable_browser')) {
        try { localStorage.setItem(browserKey, String(enabled)); }
        catch { window.alert('This browser could not save your choice. It applies to this session only.'); }
      }
      setTools(previous => ({ ...previous, ...Object.fromEntries(keys.map(key => [key, enabled])) }));
    } }}>
      <ProductTours userId={user.id} request={request} firstSetup={firstSetup}
        surface={overlay?.kind ?? (!conversationVisible ? 'home' : conversations.find(chat => chat.key === visibleChat)?.creation ? 'creation' : 'chat')}
        navigate={destination => {
          if (destination === 'creation') openCreation();
          else if (destination === 'tasks' || destination === 'coder') setOverlay({ kind: destination });
          else {
            closeOverlay();
            returnHome();
          }
        }}>
      <RunningChatsProvider request={request} currentId={conversations.find(chat => chat.key === visibleChat)?.id} onOpen={openRunningChat}>
      <OpenChat.Provider value={id => {
        overlayFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (conversations.some(chat => chat.id === id)) openConversation({ id });
        else setOverlay({ kind: 'history', id });
      }}>
      <PresentationProvider request={request} theme={theme} systemAccent={device.presentationSystemAccent}>
      <div ref={waveLayer} aria-hidden="true" />
      <div ref={home} hidden={conversationVisible} inert={overlay !== null}>
        <HomeScreen
          request={request}
          composerActive={!conversationVisible && overlay === null}
          displayName={name}
          avatarUrl={avatarUrl}
          start={preferences.start}
          animatedIcons={device.animatedIcons}
          theme={theme}
          onToggleTheme={toggleTheme}
          prompt={homeDraft} onDraftChange={value => {
            setHomeDraft(value);
            const now = Date.now();
            if (value && now - draftStarted.current >= 60_000) {
              draftStarted.current = now;
              setDraftEpoch(epoch => epoch + 1);
            }
          }}
          onOpenWorkspace={openWorkspace}
        />
      </div>
      <Suspense fallback={<div className="app-overlay-status" role="status" data-update-blocked>Opening conversation…</div>}>
      {conversations.map(conversation => (
        <ConversationWindow key={conversation.key} visible={visibleChat === conversation.key} composerActive={visibleChat === conversation.key && overlay === null}
          request={request} theme={theme} animatedIcons={device.animatedIcons} avatarUrl={avatarUrl}
          id={conversation.id} restore={conversation.restore} resume={conversation.resume} coder={conversation.coder} project={conversation.project}
          creation={conversation.creation} creationOpening={visibleChat === conversation.key && creationOpening}
          homeDraftSeed={visibleChat === conversation.key ? homeDraftSeed : undefined}
          onHomeDraftSent={() => { setHomeDraft(''); setHomeDraftSeed(undefined); }}
          windowControls={<WindowControls theme={theme} onToggleTheme={toggleTheme} />}
          initialPrompt={conversation.prompt} initialPromptId={conversation.promptId} composerOrigin={conversation.composerOrigin}
          initialFiles={conversation.files} tools={tools}
          selected={conversation.selected} onSelect={selection => selectChats(conversation.key, selection)} onHome={returnHome}
          onOpenAccount={() => openWorkspace({ kind: 'panel', panel: 'profile' })}
          onOpenHistory={preferredWorkspace => setOverlay({ kind: 'history', preferredWorkspace })}
          onOpenTasks={() => openWorkspace({ kind: 'panel', panel: 'tasks' })}
          onOpenCreation={() => openCreation()}
          onCloseCreation={closeCreation}
          onNewCreation={() => openCreation(undefined, true)}
          onOpenCoder={id => {
            overlayFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setOverlay({ kind: 'coder', conversationId: conversation.coder ? id : undefined, project: conversation.project });
          }} />
      ))}
      </Suspense>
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
            <CoderWindow request={request} userId={user.id} theme={theme} onClose={closeOverlay} initialProject={overlay.project}
              conversationId={overlay.conversationId} onOpenChat={startCoding} />
          ) : (
            <HistoryBoundary close={closeOverlay}>{HistoryWindow => <HistoryWindow preferredWorkspace={overlay.preferredWorkspace} initialSessionId={overlay.id} request={request} theme={theme} onClose={closeOverlay} onOpenCoder={id => openConversation({ id, coder: true, restore: true })} onOpenCreation={id => openCreation(id)}
              resumeOpenChat={id => {
                if (!conversations.some(chat => chat.id === id && chat.key !== visibleChat)) return false;
                openConversation({ id });
                return true;
              }}
              onDeleted={id => {
                const removed = conversations.find(chat => chat.id === id);
                if (removed && removed.key === visibleChat) returnHome();
                if (removed && removed.key === creationReturn.current) creationReturn.current = null;
                setConversations(current => current.filter(chat => chat.id !== id).map(chat => ({
                  ...chat, selected: chat.selected.filter(item => item.id !== id),
                })));
              }}
              onUseContext={sessions => {
                if (visibleChat) {
                  selectChats(visibleChat, sessions);
                  closeOverlay();
                } else openConversation({}, sessions);
              }} />}</HistoryBoundary>
          )}
        </Suspense>
      )}
      </PresentationProvider>
      </OpenChat.Provider>
      </RunningChatsProvider>
      </ProductTours>
    </ToolPreferences.Provider>
  );
}
