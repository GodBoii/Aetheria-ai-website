export function AnalyticsSettingsButton({ className }: { className?: string }) {
  if (document.documentElement.dataset.analyticsPreferences !== 'available') return null;

  return (
    <button
      type="button"
      className={className}
      aria-haspopup="dialog"
      aria-controls="analytics-preferences"
      onClick={() => document.dispatchEvent(new Event('aetheria:analytics-settings'))}
    >
      Analytics settings
    </button>
  );
}
