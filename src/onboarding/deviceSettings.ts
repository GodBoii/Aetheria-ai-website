import { readBrowserDevicePreferences, saveBrowserDevicePreferences } from '../browser-device-preferences'

export const deviceDefaults = {
  nativeNotifications: true,
  autoCheckUpdates: true,
  followSystemTheme: false,
  presentationSystemAccent: false,
  animatedIcons: true,
  runCompleteNotifications: true,
}

type DeviceSetting = keyof typeof deviceDefaults
export type DeviceSettings = typeof deviceDefaults
interface DeviceOption { key: DeviceSetting; label: string; hint: string }

export const deviceOptions: DeviceOption[] = [
  { key: 'nativeNotifications', label: 'Browser notifications', hint: 'Allow Aetheria to show notifications through this browser.' },
  { key: 'runCompleteNotifications', label: 'Task completion alerts', hint: 'Show a browser notification when an agent finishes while you’re away.' },
  { key: 'autoCheckUpdates', label: 'Automatic web app updates', hint: 'Refresh the page when a new version of Aetheria is ready.' },
  { key: 'followSystemTheme', label: 'Follow system theme', hint: 'Match your device’s light or dark appearance.' },
  { key: 'animatedIcons', label: 'Animated icons', hint: 'Add motion to supported icons.' },
]

export const accountDeviceOptions: DeviceOption[] = [
  ...deviceOptions,
  { key: 'presentationSystemAccent', label: 'System accent for PowerPoint', hint: 'Use the accent color available in your browser for presentation controls.' },
]

export function getBrowserDeviceSettings(): DeviceSettings {
  const settings = { ...deviceDefaults }
  const stored = readBrowserDevicePreferences()
  for (const { key } of accountDeviceOptions) {
    const value = stored[key]
    if (typeof value === 'boolean') settings[key] = value
  }
  return settings
}

export function saveBrowserDeviceSettings(settings: DeviceSettings) {
  saveBrowserDevicePreferences(settings)
}

export function unavailableReason(option: DeviceOption): string | undefined {
  if (option.key === 'nativeNotifications') {
    if (!('Notification' in window)) return 'Notifications are unavailable in this browser.'
    if (Notification.permission === 'denied') return 'Allow notifications in your browser settings to enable this option.'
  }
  return undefined
}
