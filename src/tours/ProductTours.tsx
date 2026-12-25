import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from '../account-api';
import { guides, tutorials, type Destination, type Step, type Tour } from './catalog';
import { eligible, tourStore, type Preference, type Progress } from './progress';
import { Spotlight, visibleSteps } from './Spotlight';

type Surface = 'home' | 'coder' | 'tasks' | 'creation' | 'chat' | 'account' | 'history';
type Active = { tour: Tour; steps: Step[]; index: number; root: HTMLElement };
type Controls = {
  progress: Progress;
  replay: (tour: Destination) => void;
  toggle: (key: Preference, enabled: boolean) => void;
};
const Help = createContext<Controls | null>(null);

export function TourSettings() {
  const controls = useContext(Help);
  if (!controls) return null;
  return <details className="account-settings-card tour-settings">
    <summary>Help &amp; tutorials</summary>
    <div className="tour-links">
      {tutorials.map(id => <button className="account-button" key={id} onClick={() => controls.replay(id)}>
        {guides[id].title}
      </button>)}
    </div>
    {(['tips', 'announcements'] as const).map(key => <label key={key}>
      <input type="checkbox" checked={controls.progress[key]?.status !== 'off'}
        onChange={event => controls.toggle(key, event.target.checked)} />
      {key === 'tips' ? 'Show contextual tips' : 'Show new feature announcements'}
    </label>)}
  </details>;
}

function automaticTour(surface: Surface, context: Tour | undefined, saved: Progress): Tour | undefined {
  const contextual = context ?? (surface === 'tasks' || surface === 'coder' || surface === 'creation' ? surface : undefined);
  if (contextual) return saved.tips?.status === 'off' ? undefined : contextual;
  if (surface !== 'home') return;
  if (saved.welcome?.status === 'active') return 'welcome';
  if (saved.announcements?.status !== 'off') return 'news';
}

function workspace(surface: Surface) {
  if (surface === 'tasks') return document.querySelector<HTMLElement>('.task-react-window[open]');
  if (surface === 'coder') return document.querySelector<HTMLElement>('.coder-window[open]');
  if (surface === 'home') return document.querySelector<HTMLElement>('.aetheria-home:not(.conversation-workspace)');
  return document.querySelector<HTMLElement>('.conversation-workspace:not([hidden])');
}

type Props = {
  userId: string;
  request: ApiRequest;
  firstSetup: boolean;
  surface: Surface;
  navigate: (destination: Destination) => void;
  children: ReactNode;
};

export function ProductTours({ userId, request, firstSetup, surface, navigate, children }: Props) {
  const [store] = useState(() => tourStore(userId, request));
  const [progress, setProgress] = useState(store.current);
  const [ready, setReady] = useState(false);
  const [manual, setManual] = useState<Destination>();
  const [active, setActive] = useState<Active>();
  const interacted = useRef(false);
  useEffect(() => { interacted.current = false; }, [surface]);

  useEffect(() => {
    async function refresh() {
      await store.refresh();
      setProgress(store.current);
      setReady(true);
    }
    void refresh();
    if (firstSetup) {
      store.save('welcome', 'active');
      store.save('news', 'completed');
      setProgress(store.current);
      setReady(true);
    }
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, [firstSetup, store]);

  useEffect(() => {
    if (manual && surface !== (manual === 'news' || manual === 'welcome' ? 'home' : manual)) {
      setManual(undefined);
      return;
    }
    if (surface === 'account' || surface === 'history') return;
    if (!manual && ready && store.current.tips?.status === 'off' && !automaticTour(surface, undefined, store.current)) return;
    let pending = 0;
    let presented = false;
    let lastContext: Tour | undefined;

    function inspect() {
      const video = document.querySelector<HTMLElement>('.video-edit-dialog[open]');
      const root = video ?? workspace(surface);
      if (!root) return;
      const attached = !!root.querySelector('[data-attachments="true"]');
      const context = video ? 'video' : attached ? 'files' : undefined;
      if (context !== lastContext) {
        lastContext = context;
        if (context) interacted.current = false;
        presented = false;
        clearTimeout(pending);
        pending = 0;
      }
      if (presented || pending || (!manual && (interacted.current || !ready))) return;
      const id = manual ?? automaticTour(surface, context, store.current);
      if (!id || (!manual && !eligible(store.current, id))) return;
      pending = window.setTimeout(() => {
        pending = 0;
        if (presented || !root.isConnected || (interacted.current && !manual) || document.hidden) return;
        if (document.querySelector('.performance-cookies, .tour-layer[open]')) return;
        const focusedDialog = document.activeElement?.closest('dialog[open]');
        if (video ? focusedDialog !== video : Array.from(document.querySelectorAll('dialog[open]')).some(node => node !== root)) return;
        if (!manual && !attached && root.querySelector('[data-update-blocked="true"], [aria-expanded="true"][aria-controls]:not(.home-dock-toggle)')) return;
        const steps = visibleSteps(id, root);
        if (!steps.length) return;
        const entry = store.current[id];
        const index = !manual && entry?.status === 'active' && entry.version === guides[id].version
          ? Math.min(entry.step, steps.length - 1) : 0;
        presented = true;
        store.save(id, 'active', index);
        setActive({ tour: id, steps, root, index });
      }, manual ? 350 : id === 'news' ? 1500 : 850);
    }
    function working(event: Event) {
      if (event.target instanceof Element && !event.target.closest('.performance-cookies, .tour-layer')) interacted.current = true;
    }
    const expiry = manual ? window.setTimeout(() => {
      if (!presented) setManual(undefined);
    }, 12000) : undefined;
    const observer = new MutationObserver(records => {
      // Ignore streamed text, canvas updates and other changes unrelated to workspace readiness.
      if (records.some(record => record.type === 'attributes' ||
        [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element &&
          node.matches('dialog, main, .performance-cookies, .app-overlay-status, .video-editor, .home-composer')))) inspect();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden', 'data-attachments'] });
    document.addEventListener('pointerdown', working, true);
    document.addEventListener('keydown', working, true);
    document.addEventListener('input', working, true);
    document.addEventListener('visibilitychange', inspect);
    inspect();
    return () => {
      clearTimeout(expiry);
      observer.disconnect();
      clearTimeout(pending);
      document.removeEventListener('pointerdown', working, true);
      document.removeEventListener('keydown', working, true);
      document.removeEventListener('input', working, true);
      document.removeEventListener('visibilitychange', inspect);
    };
  }, [surface, manual, ready, store]);

  function replay(id: Destination) {
    setManual(id);
    navigate(id);
  }

  return <Help.Provider value={{ progress, replay, toggle(key, enabled) {
    store.save(key, enabled ? 'on' : 'off');
    setProgress(store.current);
  } }}>
    {children}
    {active && <Spotlight {...active} move={(index, steps) => {
      store.save(active.tour, 'active', index);
      setActive({ ...active, steps, index });
    }} close={result => {
      if (result) store.save(active.tour, result, active.index);
      interacted.current = true;
      setActive(undefined);
      setManual(undefined);
      if (active.tour === 'news' && result === 'completed') replay(guides.news.destination);
    }} />}
  </Help.Provider>;
}
