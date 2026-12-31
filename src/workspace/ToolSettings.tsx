import { createContext, useContext, useId } from 'react';
import { defaultTools, workspaceTools, type ToolKey, type ToolSettings } from './tool-config';
import { pluginGlyphs } from '../account/services/brands/glyphs';
import { HomeIcon } from '../home/HomeIcon';
import slack from '../account/services/brands/slack.svg';
import google from '../account/services/brands/google.svg';
import supabase from '../account/services/brands/supabase.svg';

export const ToolPreferences = createContext<{
  values: ToolSettings;
  toggle: (keys: ToolKey | readonly ToolKey[], enabled: boolean) => void;
} | null>(null);

function ToolIcon({ icon }: { icon: typeof workspaceTools[number][0] }) {
  const gradientId = useId();
  if (icon === 'search' || icon === 'code' || icon === 'browser') return <HomeIcon name={icon} />;
  if (icon === 'slack') return <img src={slack} alt="" />;
  if (icon === 'google' || icon === 'supabase') return <img src={icon === 'google' ? google : supabase} alt="" />;
  const glyph = pluginGlyphs.get(icon);
  if (!glyph) return null;
  return <svg viewBox={glyph.viewBox} aria-hidden="true" fill="currentColor">
    {icon === 'instagram' && <defs>
      <linearGradient id={gradientId} x1="0%" y1="100%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#ffdc80" />
        <stop offset="30%" stopColor="#fcaf45" />
        <stop offset="58%" stopColor="#e1306c" />
        <stop offset="82%" stopColor="#c13584" />
        <stop offset="100%" stopColor="#833ab4" />
      </linearGradient>
    </defs>}
    <path d={glyph.path} fill={icon === 'instagram' ? `url(#${gradientId})` : undefined} />
    {icon === 'youtube' && <path d="M232.2 337.6V175.2l142.7 81.2z" fill="white" />}
  </svg>;
}

export function ToolsSubmenu() {
  const prefs = useContext(ToolPreferences);
  if (!prefs) return null;
  return <div className="shuffle-submenu" role="group" aria-label="Plugins">
    <h3>Plugins</h3>
    {workspaceTools.map(([icon, label, keys]) => {
      const enabled = keys.every(key => prefs.values[key] ?? defaultTools.some(([name]) => name === icon));
      return <button key={icon} data-tool={icon} type="button" role="switch" aria-checked={enabled}
        onClick={() => prefs.toggle(keys, !enabled)}>
        <ToolIcon icon={icon} />
        {label}<span className="home-memory-switch" /></button>;
    })}
  </div>;
}
