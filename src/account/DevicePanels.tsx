import { ToolPreferences } from '../workspace/ToolSettings';
import { useContext, useEffect, useState } from 'react';
import { PerformanceCookieSetting } from '../PerformanceCookies';
import {
  accountDeviceOptions, getBrowserDeviceSettings, type DeviceSettings, unavailableReason,
} from '../onboarding/deviceSettings';

export type DevicePanel = 'general' | 'appearance' | 'notifications' | 'browser' | 'shortcuts';
type Theme = 'light' | 'dark';
type OptionKey = keyof DeviceSettings;

const groups: Record<Exclude<DevicePanel, 'browser' | 'shortcuts'>, { title: string; description: string; keys: OptionKey[] }> = {
  general: { title: 'General', description: 'Update preferences for the web app.', keys: ['autoCheckUpdates'] },
  appearance: { title: 'Appearance', description: 'How Aetheria ai looks and moves.', keys: ['animatedIcons', 'followSystemTheme', 'presentationSystemAccent'] },
  notifications: { title: 'Notifications', description: 'Control how Aetheria ai notifies you about agent activity.', keys: ['notificationPet', 'nativeNotifications', 'runCompleteNotifications'] },
};

interface Props {
  section: DevicePanel;
  settings: DeviceSettings;
  theme: Theme;
  onChange: (settings: DeviceSettings) => void;
  onTheme: (theme: Theme, source: HTMLSelectElement) => void;
}

export function DevicePanels({ section, settings, theme, onChange, onTheme }: Props) {
  const tools = useContext(ToolPreferences);
  const [permission, setPermission] = useState<NotificationPermission | null>(
    () => 'Notification' in window ? Notification.permission : null,
  );
  const [message, setMessage] = useState('');

  useEffect(() => {
    const refresh = () => setPermission('Notification' in window ? Notification.permission : null);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  async function change(key: OptionKey, value: boolean) {
    setMessage('');
    try {
      if (key === 'nativeNotifications' && value && 'Notification' in window) {
        const next = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        setPermission(next);
        value = next === 'granted';
        if (!value) setMessage('Allow notifications in your browser settings to receive alerts.');
      }
      onChange({ ...getBrowserDeviceSettings(), [key]: value });
    } catch {
      setMessage('Could not save this setting. Try again.');
    }
  }

  if (section === 'shortcuts') return (
    <section>
      <h3 className="account-heading">Keyboard Shortcuts</h3>
      <div className="account-settings-card">
        <dl className="account-shortcuts-list">
          <div><dt>Toggle Settings</dt><dd><kbd>Ctrl</kbd> + <kbd>,</kbd></dd></div>
          <div><dt>Submit message</dt><dd><kbd>Enter</kbd></dd></div>
          <div><dt>New line in a message</dt><dd><kbd>Shift</kbd> + <kbd>Enter</kbd></dd></div>
          <div><dt>Close the active window</dt><dd><kbd>Esc</kbd></dd></div>
        </dl>
      </div>
    </section>
  );

  if (section === 'browser') return (
    <section>
      <h3 className="account-heading">Browser</h3>
      <div className="account-settings-card">
        <h4>Browser Automation</h4>
        <p>Aetheria opens a browser on the server. Page previews appear in the conversation while it works.</p>
        {tools && <label className="account-setting-row">Allow cloud browser
          <input className="account-switch" type="checkbox" checked={tools.values.enable_browser !== false}
            onChange={event => tools.toggle('enable_browser', event.target.checked)} /></label>}
      </div>
    </section>
  );

  const group = groups[section];
  return (
    <section>
      <h3 className="account-heading">{group.title}</h3>
      <div className="account-settings-card">
        <h4>{group.title}</h4>
        <p>{group.description}</p>
        {section === 'appearance' && (
          <label className="account-setting-row">
            <span><strong>Theme</strong><small>Choose light or dark appearance.</small></span>
            <select aria-label="Theme" value={theme} onChange={event => onTheme(event.target.value === 'light' ? 'light' : 'dark', event.currentTarget)}>
              <option value="dark">Dark</option><option value="light">Light</option>
            </select>
          </label>
        )}
        {group.keys.map(key => {
          const option = accountDeviceOptions.find(item => item.key === key);
          if (!option) return null;
          const reason = unavailableReason(option);
          const notificationPermissionMissing = key === 'nativeNotifications' && permission !== 'granted';
          return (
            <label key={key} className="account-setting-row">
              <span><strong>{option.label}</strong><small>{reason ?? option.hint}</small></span>
              <input type="checkbox" className="account-switch" role="switch" disabled={Boolean(reason)}
                checked={!reason && !notificationPermissionMissing && settings[key]}
                onChange={event => void change(key, event.target.checked)} />
            </label>
          );
        })}
        {section === 'general' && <PerformanceCookieSetting />}
        {message && <p className="account-error" role="status">{message}</p>}
      </div>
    </section>
  );
}
