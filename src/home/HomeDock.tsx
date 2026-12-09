import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { waveOrigin, type WaveOrigin } from '../workspace/useSurfaceWave';
import { ComputerWorkspaceShortcut } from './ComputerWorkspaceShortcut';
import { HomeIcon, type HomeIconName } from './HomeIcon';
import { RunningChats } from './RunningChats';
import { useCreationDesktop } from '../creation/useCreationDesktop';

const shortcuts = [
  { label: 'Profile', icon: 'settings', panel: 'profile' },
  { label: 'Tasks', icon: 'tasks', panel: 'tasks' },
  { label: 'Coder Workspace', icon: 'code', panel: 'coder' },
  { label: 'Creation Workspace', icon: 'film', panel: 'creation' },
] as const satisfies readonly { label: string; icon: HomeIconName; panel: string }[];

type DockPanel = typeof shortcuts[number]['panel'];

const magnification = 0.42;
const reach = 12;
const mobileDockQuery = '(max-width: 720px)';

function animateDock(rail: HTMLElement, tooltip: HTMLElement) {
  const buttons = Array.from(rail.querySelectorAll<HTMLButtonElement>('.home-icon-button'));
  const icons = buttons.map((button) => ({
    button, anchor: button.closest<HTMLElement>('.home-computer-shortcut, .running-chats') ?? button,
    scale: 1, velocity: 0, center: 0, width: 0, edge: 0,
  }));
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let pointer: number | null = null;
  let focused = -1;
  let highlighted = -1;
  let frame: number | undefined;
  let lastFrame = 0;
  let pitch = 42;
  let tooltipY = 0;
  let tooltipVelocity = 0;

  function wake() {
    frame ??= requestAnimationFrame(paint);
  }

  function measure() {
    if (!rail.offsetWidth) return;
    for (const icon of icons) {
      const { anchor } = icon;
      icon.center = anchor.offsetTop + anchor.offsetHeight / 2;
      icon.width = anchor.offsetWidth;
      icon.edge = anchor.offsetLeft + icon.width;
    }
    const [first, second] = icons;
    if (first && second) pitch = second.center - first.center || pitch;
    wake();
  }

  function paint(now: number) {
    frame = undefined;
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.025) : 1 / 60;
    const y = pointer ?? icons[focused]?.center;
    let index = -1;
    let nearest = 20 + pitch / 2;
    let moving = false;
    icons.forEach((icon, position) => {
      const distance = y === undefined ? Infinity : Math.abs(y - icon.center);
      if (distance < nearest) {
        nearest = distance;
        index = position;
      }
      const target = motion.matches || distance > pitch * 2 ? 1 : 1 + magnification * Math.exp(-0.5 * (distance / (pitch * 0.62)) ** 2);
      icon.velocity += ((target - icon.scale) * 210 - icon.velocity * 26) * dt;
      icon.scale += icon.velocity * dt;
      if (motion.matches || (Math.abs(icon.scale - target) < 0.001 && Math.abs(icon.velocity) < 0.01)) {
        icon.scale = target;
        icon.velocity = 0;
      } else {
        moving = true;
      }
      icon.button.style.setProperty('--dock-scale', icon.scale.toFixed(4));
      icon.button.style.setProperty('--dock-offset', `${((icon.scale - 1) * reach / magnification).toFixed(2)}px`);
    });

    const active = icons[index];
    if (index !== highlighted) {
      icons[highlighted]?.button.removeAttribute('data-dock-focused');
      if (active) {
        active.button.setAttribute('data-dock-focused', '');
        tooltip.textContent = active.button.dataset.label ?? '';
      }
      tooltip.toggleAttribute('data-visible', Boolean(active?.button.dataset.label));
      tooltipVelocity = highlighted === -1 || !active ? 0 : tooltipVelocity;
      if (highlighted === -1 && active) tooltipY = active.center;
      highlighted = index;
    }
    if (active) {
      tooltipVelocity += ((active.center - tooltipY) * 210 - tooltipVelocity * 26) * dt;
      tooltipY += tooltipVelocity * dt;
      if (motion.matches || Math.abs(active.center - tooltipY) + Math.abs(tooltipVelocity) < 0.05) {
        tooltipY = active.center;
        tooltipVelocity = 0;
      } else {
        moving = true;
      }
      const x = active.edge + 10 + (active.scale - 1) * (active.width + reach / magnification);
      tooltip.style.transform = `translate3d(${x.toFixed(2)}px, ${tooltipY.toFixed(2)}px, 0) translateY(-50%)`;
    }

    rail.toggleAttribute('data-moving', moving);
    lastFrame = moving ? now : 0;
    if (moving) wake();
  }

  function release() {
    pointer = null;
    wake();
  }

  rail.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    const card = event.target instanceof Element ? event.target.closest('.home-computer-card') : null;
    const shortcut = card ? icons.find(icon => icon.anchor.contains(card)) : undefined;
    pointer = shortcut?.center ?? event.clientY - rail.getBoundingClientRect().top;
    wake();
  }, options);
  rail.addEventListener('pointerleave', release, options);
  rail.addEventListener('pointercancel', release, options);
  rail.addEventListener('focusin', (event) => {
    focused = buttons.findIndex(button => button === event.target && button.matches(':focus-visible'));
    wake();
  }, options);
  rail.addEventListener('focusout', () => { focused = -1; wake(); }, options);
  window.addEventListener('blur', () => { focused = -1; release(); }, options);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { focused = -1; release(); }
  }, options);
  motion.addEventListener('change', wake, options);
  const observer = new ResizeObserver(measure);
  observer.observe(rail);
  measure();

  return () => {
    listeners.abort();
    observer.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
    rail.removeAttribute('data-moving');
    tooltip.removeAttribute('data-visible');
    for (const { button } of icons) {
      button.removeAttribute('data-dock-focused');
      button.style.removeProperty('--dock-scale');
      button.style.removeProperty('--dock-offset');
    }
  };
}

export function HomeDock({ avatarUrl, onOpen, visible = true, creationActive = false, inactive = false }: {
  avatarUrl?: string | null;
  onOpen: (panel: DockPanel, origin?: WaveOrigin) => void;
  visible?: boolean;
  creationActive?: boolean;
  inactive?: boolean;
}) {
  const railId = useId();
  const rail = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const restoreToggleFocus = useRef(false);
  const tooltip = useRef<HTMLSpanElement>(null);
  const [invalidAvatar, setInvalidAvatar] = useState<string>();
  const [mobile, setMobile] = useState(() => matchMedia(mobileDockQuery).matches);
  const [expanded, setExpanded] = useState(false);
  const desktopCreation = useCreationDesktop();

  useEffect(() => {
    if (rail.current && tooltip.current) return animateDock(rail.current, tooltip.current);
  }, [desktopCreation]);

  useEffect(() => {
    const media = matchMedia(mobileDockQuery);
    function updateLayout() {
      setMobile(media.matches);
      setExpanded(false);
    }
    media.addEventListener('change', updateLayout);
    return () => media.removeEventListener('change', updateLayout);
  }, []);

  useLayoutEffect(() => {
    if (expanded) {
      rail.current?.querySelector('button')?.focus({ preventScroll: true });
    } else if (restoreToggleFocus.current) {
      restoreToggleFocus.current = false;
      toggle.current?.focus({ preventScroll: true });
    }
  }, [expanded]);

  useEffect(() => {
    if (!mobile || !expanded) return;

    function dismissOnOutsidePress(event: PointerEvent) {
      if (!(event.target instanceof Node) || rail.current?.contains(event.target)) return;
      setExpanded(false);
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      restoreToggleFocus.current = true;
      setExpanded(false);
    }

    document.addEventListener('pointerdown', dismissOnOutsidePress);
    window.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOnOutsidePress);
      window.removeEventListener('keydown', dismissOnEscape);
    };
  }, [mobile, expanded]);

  function openPanel(panel: DockPanel, event: MouseEvent<HTMLButtonElement>) {
    const shortcut = event.currentTarget;
    const origin = waveOrigin(shortcut, event.detail ? event : undefined);
    if (mobile) {
      shortcut.focus({ preventScroll: true });
      setExpanded(false);
    }
    onOpen(panel, origin);
  }

  const creationShortcut = <button className="home-icon-button home-creation-shortcut" type="button"
    aria-label="Creation Workspace" data-label="Creation Workspace" aria-pressed={desktopCreation ? creationActive : undefined}
    onClick={event => openPanel('creation', event)}>
    <HomeIcon name={desktopCreation ? 'creation' : 'film'} />
  </button>;

  return (
    <>
      <button className="home-dock-toggle" ref={toggle} type="button"
        aria-label="Workspace sidebar" aria-controls={railId} aria-expanded={expanded} hidden={expanded}
        onClick={() => setExpanded(true)}>
        <HomeIcon name="sidebar" />
      </button>
      <nav className="home-dock" id={railId} ref={rail} aria-label="Workspace shortcuts"
        data-expanded={expanded} inert={inactive || (mobile && !expanded)}>
        {shortcuts.filter(shortcut => shortcut.panel !== 'creation').map(({ label, panel, icon }) => (
          <button key={icon} className="home-icon-button" type="button"
            aria-label={label} data-label={label} onClick={event => openPanel(panel, event)}>
            {panel === 'profile' && avatarUrl && avatarUrl !== invalidAvatar
              ? <img src={avatarUrl} alt="" width="22" height="22" onError={() => setInvalidAvatar(avatarUrl)} />
              : <HomeIcon name={icon} />}
          </button>
        ))}
        {!desktopCreation && creationShortcut}
        <ComputerWorkspaceShortcut />
        {desktopCreation && creationShortcut}
        <RunningChats enabled={visible && (!mobile || expanded)} onSelect={() => {
          if (mobile) setExpanded(false);
        }} />
        <span className="home-dock-tooltip" ref={tooltip} aria-hidden="true" />
      </nav>
    </>
  );
}
