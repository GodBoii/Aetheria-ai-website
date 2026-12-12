import { useSyncExternalStore } from 'react';
import {
  readPerformancePreference, savePerformancePreference, subscribeToPerformancePreference,
} from './performance-preference';
import './performance-cookies.css';

const description = 'High performance uses more CPU, memory, and GPU for smoother animations and sharper effects.';

function usePerformancePreference() {
  return useSyncExternalStore(subscribeToPerformancePreference, readPerformancePreference);
}

export function PerformanceCookiePrompt() {
  const preference = usePerformancePreference();
  if (preference) return null;

  return (
    <aside className="performance-cookies" aria-labelledby="performance-cookies-title">
      <h2 id="performance-cookies-title">Performance cookie</h2>
      <p>{description} A cookie remembers your choice in this browser.</p>
      <div className="performance-cookies-actions">
        <button type="button" onClick={() => savePerformancePreference('standard')}>Keep Standard</button>
        <button type="button" onClick={() => savePerformancePreference('high')}>High performance</button>
      </div>
    </aside>
  );
}

export function PerformanceCookieSetting() {
  const preference = usePerformancePreference();

  return (
    <label className="account-setting-row">
      <span><strong>Performance mode</strong><small id="performance-mode-description">{description} Saved in a cookie for this browser.</small></span>
      <select aria-label="Performance mode" aria-describedby="performance-mode-description" value={preference ?? 'standard'}
        onChange={event => savePerformancePreference(event.target.value === 'high' ? 'high' : 'standard')}>
        <option value="standard">Standard</option>
        <option value="high">High performance</option>
      </select>
    </label>
  );
}
