import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { HomeIcon, type HomeIconName } from '../home/HomeIcon';
import type { DeviceSettings } from '../onboarding/deviceSettings';
import type { OnboardingPreferences } from '../onboarding/model';
import { Personalization } from './Personalization';
import { DevicePanels, type DevicePanel } from './DevicePanels';
import { AccountOverview } from './AccountOverview';
import { AccountServices } from './services/AccountServices';
import type { DeploymentProject } from './services/AccountServices';
import { AccountSections } from './sections/AccountSections';
import './account.css';

type Theme = 'light' | 'dark';
type ServicePanel = 'plugins' | 'deployments' | 'files' | 'memory';
type InformationPanel = 'capabilities' | 'about' | 'support' | 'updates';
type Section = 'account' | 'personalization' | ServicePanel | InformationPanel | DevicePanel;
type NavigationItem = readonly [Section, string, HomeIconName];

const primary = [
  ['account', 'Account', 'user'],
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
  ['computer', 'Computer Use', 'computer'],
  ['browser', 'Browser', 'browser'],
  ['shortcuts', 'Keyboard Shortcuts', 'keyboard'],
  ['desktop', 'Desktop Integration', 'computer'],
  ['about', 'About', 'info'],
  ['support', 'Support', 'headphones'],
  ['updates', 'Updates', 'refresh'],
] as const satisfies readonly NavigationItem[];

interface Props {
  user: { id: string; name: string; email?: string; avatarUrl?: string | null };
  request: ApiRequest;
  theme: Theme;
  preferences: OnboardingPreferences;
  settings: DeviceSettings;
  onPreferencesSaved: (preferences: OnboardingPreferences) => void;
  onSettingsChanged: (settings: DeviceSettings) => void;
  onThemeChanged: (theme: Theme) => void;
  onSignOut: () => Promise<void>;
  onStartCoding: (project: DeploymentProject) => void;
  onClose: () => void;
}

export function AccountWindow({
  user, request, theme, preferences, settings: deviceSettings, onPreferencesSaved, onSettingsChanged,
  onThemeChanged, onSignOut, onStartCoding, onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLElement>(null);
  const [active, setActive] = useState<Section>('account');
  const [paymentActive, setPaymentActive] = useState(false);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (paymentActive) element.close();
    else if (!element.open) element.showModal();
  }, [paymentActive]);

  useEffect(() => {
    content.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [active]);

  function navItem([id, title, icon]: NavigationItem) {
    return (
      <button key={id} type="button" className="account-nav-item" aria-current={active === id ? 'page' : undefined}
        aria-controls="account-section" onClick={() => setActive(id)}>
        <HomeIcon name={icon} /><span>{title}</span>
      </button>
    );
  }

  const services = active === 'plugins' || active === 'deployments' || active === 'files' || active === 'memory' ? active : null;
  const information = active === 'capabilities' || active === 'about' || active === 'support' || active === 'updates' ? active : null;
  const device = active === 'general' || active === 'appearance' || active === 'notifications' || active === 'computer'
    || active === 'browser' || active === 'shortcuts' || active === 'desktop' ? active : null;

  return (
    <dialog ref={dialog} className="account-window" data-theme={theme} aria-labelledby="account-window-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget && !paymentActive) onClose(); }}>
      <div className="account-frame">
        <header className="account-window-header">
          <h2 id="account-window-title">Account</h2>
          <button type="button" className="account-icon" aria-label="Close Account" onClick={onClose}><HomeIcon name="close" /></button>
        </header>
        <div className="account-layout">
          <nav className="account-sidebar" aria-label="Account sections">
            {primary.map(navItem)}
            <details className="account-settings-disclosure">
              <summary className="account-nav-item"><HomeIcon name="settings" /><span>Settings</span><HomeIcon name="right" /></summary>
              <div>{settings.map(navItem)}</div>
            </details>
            {secondary.map(navItem)}
          </nav>
          <main className="account-content" id="account-section" ref={content}>
            {active === 'account' && <AccountOverview user={user} request={request} onSignOut={onSignOut} onPaymentActive={setPaymentActive} />}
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
