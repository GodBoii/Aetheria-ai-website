import { useLayoutEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { HomeIcon, type HomeIconName } from '../home/HomeIcon';
import type { DeviceSettings } from '../onboarding/deviceSettings';
import type { OnboardingPreferences } from '../onboarding/model';
import { Personalization } from './Personalization';
import { DevicePanels, type DevicePanel } from './DevicePanels';
import { mountDevices } from './account-devices.mjs';
import { AccountOverview } from './AccountOverview';
import { AccountServices } from './services/AccountServices';
import type { DeploymentProject } from './services/AccountServices';
import { AccountSections } from './sections/AccountSections';
import './account.css';
import './account-phone.css';

type Theme = 'light' | 'dark';
type ServicePanel = 'plugins' | 'deployments' | 'files' | 'memory';
type InformationPanel = 'capabilities' | 'about' | 'support';
type Section = 'account' | 'devices' | 'personalization' | ServicePanel | InformationPanel | DevicePanel;
type NavigationItem = readonly [Section, string, HomeIconName];

const phoneViewport = '(width < 600px), (pointer: coarse) and (orientation: landscape) and (max-width: 960px) and (max-height: 480px)';

const primary = [
  ['account', 'Account', 'user'],
  ['devices', 'Devices', 'computer'],
  ['personalization', 'Personalization', 'sliders'],
] as const satisfies readonly NavigationItem[];
const settings = [
  ['general', 'General', 'sliders'],
  ['appearance', 'Appearance', 'sun'],
  ['notifications', 'Notifications', 'chats'],
] as const satisfies readonly NavigationItem[];
const secondary = [
  ['plugins', 'Plugins', 'plug'],
  ['deployments', 'Deployments', 'rocket'],
  ['files', 'Files', 'archive'],
  ['memory', 'Memory', 'brain'],
  ['capabilities', 'Capabilities', 'chip'],
  ['browser', 'Browser', 'browser'],
  ['shortcuts', 'Keyboard Shortcuts', 'keyboard'],
  ['about', 'About', 'info'],
  ['support', 'Support', 'headphones'],
] as const satisfies readonly NavigationItem[];

interface Props {
  user: { id: string; name: string; email?: string; avatarUrl?: string | null };
  request: ApiRequest;
  theme: Theme;
  preferences: OnboardingPreferences;
  settings: DeviceSettings;
  onPreferencesSaved: (preferences: OnboardingPreferences) => void;
  onSettingsChanged: (settings: DeviceSettings) => void;
  onThemeChanged: (theme: Theme, source: HTMLSelectElement) => void;
  onSignOut: () => Promise<void>;
  onStartCoding: (project: DeploymentProject) => void;
  onClose: () => void;
}

function Devices() {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (host.current) return mountDevices(host.current);
  }, []);
  return <div ref={host} />;
}

export function AccountWindow({
  user, request, theme, preferences, settings: deviceSettings, onPreferencesSaved, onSettingsChanged,
  onThemeChanged, onSignOut, onStartCoding, onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sectionsToggle = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const content = useRef<HTMLElement>(null);
  const nextFocus = useRef<'sidebar' | 'content' | 'toggle' | null>(null);
  const [active, setActive] = useState<Section>('account');
  const [phone, setPhone] = useState(() => matchMedia(phoneViewport).matches);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  function leaveFiles() {
    return !content.current?.querySelector('[data-vault-uploading]') ||
      window.confirm('Stop the current upload and skip any remaining files?');
  }
  const [paymentActive, setPaymentActive] = useState(false);
  const browsing = phone && sectionsOpen;

  useLayoutEffect(() => {
    const media = matchMedia(phoneViewport);
    function update() {
      setPhone(media.matches);
      if (!media.matches) setSectionsOpen(false);
    }
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useLayoutEffect(() => {
    const element = dialog.current;
    const viewport = window.visualViewport;
    if (!phone || !element || !viewport) return;

    const update = () => {
      // The on-screen keyboard can shrink the visual viewport without changing dvh.
      element.style.setProperty('--account-viewport-height', viewport.scale === 1 ? `${viewport.height}px` : '');
      element.style.setProperty('--account-viewport-top', viewport.scale === 1 ? `${viewport.offsetTop}px` : '');
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      element.style.removeProperty('--account-viewport-height');
      element.style.removeProperty('--account-viewport-top');
    };
  }, [phone]);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (paymentActive) element.close();
    else if (!element.open) element.showModal();
  }, [paymentActive]);

  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [active]);

  useLayoutEffect(() => {
    const target = nextFocus.current;
    nextFocus.current = null;
    if (!phone || !target) return;
    if (target === 'sidebar') {
      const current = sidebar.current?.querySelector<HTMLButtonElement>('[aria-current="page"]');
      (current?.getClientRects().length ? current : sidebar.current)?.focus();
    } else if (target === 'content') {
      content.current?.focus({ preventScroll: true });
    } else {
      sectionsToggle.current?.focus();
    }
  }, [active, browsing, phone]);

  function toggleSections() {
    nextFocus.current = browsing ? 'toggle' : 'sidebar';
    setSectionsOpen(!browsing);
  }

  function navItem([id, title, icon]: NavigationItem) {
    return (
      <button key={id} type="button" className="account-nav-item" aria-current={active === id ? 'page' : undefined}
        aria-controls="account-section" onClick={() => {
          if (id !== active && !leaveFiles()) return;
          if (phone) {
            nextFocus.current = 'content';
            setSectionsOpen(false);
          }
          setActive(id);
        }}>
        {id === 'devices' ? (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M11 17H2V4h18v4M8 17v4m-4 0h8M15 10h7v11h-7z" />
          </svg>
        ) : <HomeIcon name={icon} />}<span>{title}</span>
        {phone && <HomeIcon name={active === id ? 'check' : 'right'} />}
      </button>
    );
  }

  const services = active === 'plugins' || active === 'deployments' || active === 'files' || active === 'memory' ? active : null;
  const information = active === 'capabilities' || active === 'about' || active === 'support' ? active : null;
  const device = active === 'general' || active === 'appearance' || active === 'notifications'
    || active === 'browser' || active === 'shortcuts' ? active : null;

  return (
    <dialog ref={dialog} className="account-window" data-phone={phone || undefined} data-theme={theme}
      data-animated-icons={deviceSettings.animatedIcons} aria-labelledby="account-window-title"
      onCancel={event => {
        event.preventDefault();
        if (event.target !== event.currentTarget || paymentActive) return;
        if (browsing) toggleSections();
        else if (leaveFiles()) onClose();
      }}
      onClick={event => { if (event.target === event.currentTarget && !paymentActive && leaveFiles()) onClose(); }}>
      <div className="account-frame">
        <header className="account-window-header">
          {phone && (
            <button ref={sectionsToggle} type="button" className="account-icon account-sections-toggle"
              aria-expanded={browsing} aria-controls="account-sections" onClick={toggleSections}>
              <HomeIcon name={browsing ? 'left' : 'sidebar'} /><span>{browsing ? 'Back' : 'Sections'}</span>
            </button>
          )}
          <h2 id="account-window-title">Account</h2>
          <button type="button" className="account-icon" aria-label="Close Account" onClick={() => { if (leaveFiles()) onClose(); }}><HomeIcon name="close" /></button>
        </header>
        <div className={phone ? 'account-layout t-page-slide' : 'account-layout'}
          data-page={phone ? (browsing ? '1' : '2') : undefined}>
          <nav ref={sidebar} id="account-sections" className={phone ? 'account-sidebar t-page' : 'account-sidebar'}
            data-page-id={phone ? '1' : undefined} aria-label="Account sections" inert={phone && !browsing}
            tabIndex={phone ? -1 : undefined}>
            {primary.map(navItem)}
            <details className="account-settings-disclosure">
              <summary className="account-nav-item"><HomeIcon name="settings" /><span>Settings</span><HomeIcon name="right" /></summary>
              <div>{settings.map(navItem)}</div>
            </details>
            {secondary.map(navItem)}
          </nav>
          <main ref={content} className={phone ? 'account-content t-page' : 'account-content'} id="account-section"
            data-page-id={phone ? '2' : undefined} data-section={active} inert={browsing}
            tabIndex={phone ? -1 : undefined}>
            {active === 'account' && <AccountOverview theme={theme} user={user} request={request} onSignOut={onSignOut} onPaymentActive={setPaymentActive} />}
            {active === 'devices' && <Devices />}
            {active === 'personalization' && (
              <Personalization preferences={preferences} request={request} onSaved={onPreferencesSaved} />
            )}
            {device && <DevicePanels section={device} settings={deviceSettings} theme={theme} onChange={onSettingsChanged} onTheme={onThemeChanged} />}
            {services && <AccountServices section={services} request={request} userId={user.id} onStartCoding={onStartCoding} />}
            <AccountSections section={information} request={request} />
          </main>
        </div>
      </div>
    </dialog>
  );
}
