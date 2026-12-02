import { readBrowserDevicePreferences, saveBrowserDevicePreferences } from '../../js/browser-device-preferences.js'

export const deviceDefaults = {
  minimizeToTray: false,
  launchAtStartup: false,
  nativeNotifications: true,
  autoCheckUpdates: true,
  followSystemTheme: false,
  useSystemAccent: false,
  animatedIcons: false,
  nativeWindowMaterial: false,
  alwaysOnTop: false,
  inAppNotifications: true,
  runCompleteNotifications: true,
  computerToolNotifications: true,
  soundEnabled: false,
  taskbarActivity: true,
  keepAwakeDuringRuns: true,
  pauseAgentOnLock: true,
  quickPromptHotkey: true,
}

type DeviceSetting = keyof typeof deviceDefaults
export type DeviceSettings = typeof deviceDefaults
interface DeviceOption { key: DeviceSetting; label: string; hint: string; unavailable?: boolean }

export const deviceOptions: DeviceOption[] = [
  { key: 'minimizeToTray', label: 'Keep running in the background', hint: 'Closing the window keeps Aetheria available in the system tray.', unavailable: true },
  { key: 'launchAtStartup', label: 'Launch at startup', hint: 'Open Aetheria when you sign in to this device.', unavailable: true },
  { key: 'nativeNotifications', label: 'Desktop notifications', hint: 'Receive alerts through your operating system.' },
  { key: 'autoCheckUpdates', label: 'Check for updates automatically', hint: 'Find out when a new version is available.' },
]

export const extraDeviceOptions: DeviceOption[] = [
  { key: 'followSystemTheme', label: 'Follow system theme', hint: 'Match your device’s light or dark appearance.' },
  { key: 'useSystemAccent', label: 'Use system accent color', hint: 'Match supported controls to your device’s accent.', unavailable: true },
  { key: 'animatedIcons', label: 'Animated icons', hint: 'Add motion to supported icons.' },
  { key: 'nativeWindowMaterial', label: 'Translucent window material', hint: 'Let the desktop show through on supported systems.', unavailable: true },
  { key: 'alwaysOnTop', label: 'Keep window on top', hint: 'Keep Aetheria above other windows.', unavailable: true },
  { key: 'inAppNotifications', label: 'In-app notifications', hint: 'Show notifications while you’re using Aetheria.' },
  { key: 'runCompleteNotifications', label: 'Task completion alerts', hint: 'Get notified when an agent finishes a task.' },
  { key: 'computerToolNotifications', label: 'Computer activity alerts', hint: 'Get notified when the computer agent uses tools.', unavailable: true },
  { key: 'soundEnabled', label: 'Notification sounds', hint: 'Play a sound for in-app notifications.', unavailable: true },
  { key: 'taskbarActivity', label: 'Taskbar and Dock activity', hint: 'Show agent progress on the app icon.', unavailable: true },
  { key: 'keepAwakeDuringRuns', label: 'Keep device awake during tasks', hint: 'Keep active tasks running when your device is idle.', unavailable: true },
  { key: 'pauseAgentOnLock', label: 'Pause computer agent when locked', hint: 'Pause desktop actions until you unlock the device.', unavailable: true },
  { key: 'quickPromptHotkey', label: 'Quick Prompt shortcut', hint: 'Open a prompt with the system-wide shortcut.', unavailable: true },
]

const allDeviceOptions = [...deviceOptions, ...extraDeviceOptions]

export function getBrowserDeviceSettings(): DeviceSettings {
  const settings = { ...deviceDefaults }
  const stored = readBrowserDevicePreferences()
  for (const { key } of allDeviceOptions) {
    const value = stored[key]
    if (typeof value === 'boolean') settings[key] = value
  }
  return settings
}

export function saveBrowserDeviceSettings(settings: DeviceSettings) {
  saveBrowserDevicePreferences(settings)
}

export function unavailableReason(option: DeviceOption): string | undefined {
  if (option.unavailable) return 'Available in the Aetheria desktop app.'
  if (option.key === 'nativeNotifications') {
    if (!('Notification' in window)) return 'Desktop notifications are unavailable in this browser.'
    if (Notification.permission === 'denied') return 'Allow notifications in your browser settings to enable this option.'
  }
  return undefined
}

