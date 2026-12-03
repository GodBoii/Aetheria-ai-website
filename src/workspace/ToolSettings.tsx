import { createContext, useContext } from 'react';
import { workspaceTools, type ToolKey, type ToolSettings } from './tool-config';
import { pluginGlyphs } from '../account/services/brands/glyphs';
import { HomeIcon } from '../home/HomeIcon';
import google from '../account/services/brands/google.svg';
import supabase from '../account/services/brands/supabase.svg';

export const ToolPreferences = createContext<{ values: ToolSettings; toggle: (key: ToolKey, enabled: boolean) => void } | null>(null);

export function ToolsSubmenu() {
  const prefs = useContext(ToolPreferences);
  if (!prefs) return null;
  return <div className="shuffle-submenu" role="group" aria-label="Agent tools">
    <h3>Tools &amp; plugins</h3>
    {workspaceTools.map(([key, label]) => {
      const brand = key.replace(/^enable_(?:composio_)?/, '');
      const glyph = pluginGlyphs.get(brand);
      const logo = brand.startsWith('google_') ? google : brand === 'supabase' ? supabase : null;
      return <button key={key} type="button" role="switch" aria-checked={prefs.values[key] !== false}
        onClick={() => prefs.toggle(key, prefs.values[key] === false)}>
        {logo ? <img src={logo} alt="" /> : glyph ? <svg viewBox={glyph.viewBox} aria-hidden="true" fill="currentColor"><path d={glyph.path} /></svg>
          : <HomeIcon name={key === 'coding_assistant' ? 'code' : key === 'enable_browser' ? 'browser' : 'search'} />}
        {label}<span className="home-memory-switch" /></button>;
    })}
  </div>;
}
