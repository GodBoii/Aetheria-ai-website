import { useState } from 'react';
import {
  deviceOptions, extraDeviceOptions, type DeviceSettings, unavailableReason,
} from '../onboarding/deviceSettings';

export type DevicePanel = 'general' | 'appearance' | 'notifications' | 'computer' | 'browser' | 'shortcuts' | 'desktop';
type Theme = 'light' | 'dark';
type OptionKey = keyof DeviceSettings;

const groups: Record<Exclude<DevicePanel, 'browser' | 'shortcuts'>, { title: string; description: string; keys: OptionKey[] }> = {
  general: { title: 'General', description: 'Startup and update preferences for this browser.', keys: ['launchAtStartup', 'minimizeToTray', 'autoCheckUpdates'] },
  appearance: { title: 'Appearance', description: 'How Aetheria ai looks and moves.', keys: ['animatedIcons', 'followSystemTheme', 'useSystemAccent', 'nativeWindowMaterial'] },
  notifications: { title: 'Notifications', description: 'Control how Aetheria ai notifies you about agent activity.', keys: ['runCompleteNotifications', 'nativeNotifications', 'inAppNotifications', 'computerToolNotifications', 'soundEnabled'] },
  computer: { title: 'Computer Use', description: 'The desktop app controls native windows and apps on your computer.', keys: ['pauseAgentOnLock', 'keepAwakeDuringRuns'] },
  desktop: { title: 'Desktop Integration', description: 'System window controls, activity indicators, and shortcuts.', keys: ['alwaysOnTop', 'taskbarActivity', 'quickPromptHotkey'] },
};
const options = [...deviceOptions, ...extraDeviceOptions];

interface Props {
  section: DevicePanel;
  settings: DeviceSettings;
  theme: Theme;
  onChange: (settings: DeviceSettings) => void;
  onTheme: (theme: Theme) => void;
}

export function DevicePanels({ section, settings, theme, onChange, onTheme }: Props) {
  const [permission, setPermission] = useState<NotificationPermission | null>(
    () => 'Notification' in window ? Notification.permission : null,
  );
  const [message, setMessage] = useState('');

  async function change(key: OptionKey, value: boolean) {
    setMessage('');
    try {
      if (key === 'nativeNotifications' && value && 'Notification' in window && Notification.permission !== 'granted') {
        const next = await Notification.requestPermission();
        setPermission(next);
        value = next === 'granted';
        if (!value) setMessage('Allow notifications in your browser settings to receive alerts.');
      }
      onChange({ ...settings, [key]: value });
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
        <p>The browser tool runs in the workspace. Use Tools in the composer to manage whether chat can use it.</p>
      </div>
      <div className="account-settings-card">
        <h4>Browser Sessions</h4>
        <p>Saved local browser sessions and site permissions are available in the Aetheria desktop app.</p>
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
            <select aria-label="Theme" value={theme} onChange={event => onTheme(event.target.value === 'light' ? 'light' : 'dark')}>
              <option value="dark">Dark</option><option value="light">Light</option>
            </select>
          </label>
        )}
        {group.keys.map(key => {
          const option = options.find(item => item.key === key);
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
        {message && <p className="account-error" role="status">{message}</p>}
      </div>
    </section>
  );
}
