import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../../account-api';
import { backendUrl } from '../../runtime-config';
import { pluginGlyphs } from './brands/glyphs';
import googleLogo from './brands/google.svg';
import slackLogo from './brands/slack.svg';
import supabaseLogo from './brands/supabase.svg';
import { ServiceHeader, ServiceIcon } from './ServiceControls';
import { errorText, httpsUrl, list, object } from './service-data';

type DirectProvider = 'github' | 'google' | 'vercel' | 'supabase' | 'telegram';
type Plugin = { id: string; label: string; color: string; logo?: string } &
  ({ kind: 'direct'; id: DirectProvider } | { kind: 'composio'; toolkit: string });

const plugins: readonly Plugin[] = [
  { id: 'github', kind: 'direct', label: 'GitHub', color: '#b39af5' },
  { id: 'google', kind: 'direct', label: 'Google', color: '#82b2ff', logo: googleLogo },
  { id: 'vercel', kind: 'direct', label: 'Vercel', color: '#74b7ff' },
  { id: 'supabase', kind: 'direct', label: 'Supabase', color: '#53dba1', logo: supabaseLogo },
  { id: 'telegram', kind: 'direct', label: 'Telegram', color: '#74cafa' },
  { id: 'facebook', kind: 'composio', toolkit: 'FACEBOOK', label: 'Facebook', color: '#6da8ff' },
  { id: 'instagram', kind: 'composio', toolkit: 'INSTAGRAM', label: 'Instagram', color: '#ff83b4' },
  { id: 'youtube', kind: 'composio', toolkit: 'YOUTUBE', label: 'YouTube', color: '#ff7474' },
  { id: 'slack', kind: 'composio', toolkit: 'SLACK', label: 'Slack', color: '#f381b9', logo: slackLogo },
  { id: 'powerpoint', kind: 'composio', toolkit: 'MICROSOFT_POWERPOINT', label: 'Microsoft PowerPoint', color: '#ff9279' },
  { id: 'onedrive', kind: 'composio', toolkit: 'ONE_DRIVE', label: 'OneDrive', color: '#78b8ff' },
  { id: 'linear', kind: 'composio', toolkit: 'LINEAR', label: 'Linear', color: '#b1a9ff' },
  { id: 'discord', kind: 'composio', toolkit: 'DISCORD', label: 'Discord', color: '#a0a0ff' },
  { id: 'reddit', kind: 'composio', toolkit: 'REDDIT', label: 'Reddit', color: '#ff8756' },
  { id: 'linkedin', kind: 'composio', toolkit: 'LINKEDIN', label: 'LinkedIn', color: '#67b7ed' },
  { id: 'whatsapp', kind: 'composio', toolkit: 'WHATSAPP', label: 'WhatsApp (Composio)', color: '#38d77d' },
];

type Connection = 'connected' | 'disconnected' | 'unavailable';
type Popup = { plugin: Plugin; window: Window; expires: number; callbackNonce: string };

async function directStatus(request: ApiRequest, signal?: AbortSignal) {
  return new Set(list(await request('/api/integrations', { signal }), 'integrations'));
}

async function composioStatus(request: ApiRequest, toolkit: string, signal?: AbortSignal, refresh = false) {
  const params = new URLSearchParams({ toolkit });
  if (refresh) params.set('refresh', 'true');
  const response = object(await request(`/api/composio/status?${params}`, { signal }));
  if (typeof response?.connected !== 'boolean') return 'unavailable';
  return response.connected ? 'connected' : 'disconnected';
}

function PluginMark({ plugin }: { plugin: Plugin }) {
  const glyph = pluginGlyphs.get(plugin.id);
  return <span className="service-plugin-mark" aria-hidden="true">
    {plugin.logo ? <img src={plugin.logo} alt="" width="19" height="19" /> : glyph && (
      <svg viewBox={glyph.viewBox} width="19" height="19" fill="currentColor">
        <path d={glyph.path} />
      </svg>
    )}
  </span>;
}

export function Plugins({ request }: { request: ApiRequest }) {
  const [revision, setRevision] = useState(0);
  const [statuses, setStatuses] = useState<ReadonlyMap<string, Connection>>(new Map());
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const services = directStatus(request, signal);
    setStatuses(new Map());
    async function check(plugin: Plugin) {
      let value: Connection;
      try {
        value = plugin.kind === 'direct'
          ? (await services).has(plugin.id) ? 'connected' : 'disconnected'
          : await composioStatus(request, plugin.toolkit, signal, revision > 0);
      } catch {
        value = 'unavailable';
      }
      if (!signal.aborted) setStatuses(current => new Map(current).set(plugin.id, value));
    }
    for (const plugin of plugins) void check(plugin);
    return () => controller.abort();
  }, [request, revision]);

  const [changes, setChanges] = useState<ReadonlyMap<string, Connection>>(new Map());
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const activePopup = useRef<Popup>(null);

  const update = useCallback(async (plugin: Plugin, signal?: AbortSignal): Promise<Connection> => {
    const status = plugin.kind === 'direct'
      ? (await directStatus(request, signal)).has(plugin.id) ? 'connected' : 'disconnected'
      : await composioStatus(request, plugin.toolkit, signal, true);
    if (!signal?.aborted) setChanges(current => new Map(current).set(plugin.id, status));
    return status;
  }, [request]);

  useEffect(() => {
    const controller = new AbortController();
    const backendOrigin = new URL(backendUrl).origin;

    function finish(popup: Popup, failed = false) {
      if (activePopup.current !== popup) return;
      activePopup.current = null;
      popup.window.close();
      setPending(null);
      if (failed) {
        setNotice({ message: `Could not connect ${popup.plugin.label}.`, error: true });
        return;
      }
      void update(popup.plugin, controller.signal).then(status => {
        if (!controller.signal.aborted && status === 'connected') setNotice({ message: `${popup.plugin.label} connected.` });
      }, error => {
        if (!controller.signal.aborted) setNotice({ message: errorText(error), error: true });
      });
    }

    function receive(event: MessageEvent<unknown>) {
      const popup = activePopup.current;
      if (!popup || event.source !== popup.window || event.origin !== backendOrigin) return;
      const payload = object(event.data);
      if (payload?.type === 'oauth-callback' && payload.provider === popup.plugin.id) finish(popup, payload.success !== true);
    }

    const poll = window.setInterval(() => {
      const popup = activePopup.current;
      if (!popup) return;
      if (popup.window.closed) {
        finish(popup);
        return;
      }
      if (Date.now() > popup.expires) {
        finish(popup, true);
        return;
      }
      try {
        const url = new URL(popup.window.location.href);
        if (url.origin === location.origin && url.searchParams.get('plugin_callback') === popup.callbackNonce) finish(popup);
      } catch {
        // The OAuth provider owns the popup until it returns to Aetheria.
      }
    }, 500);
    window.addEventListener('message', receive);
    return () => {
      controller.abort();
      clearInterval(poll);
      window.removeEventListener('message', receive);
      activePopup.current?.window.close();
      activePopup.current = null;
    };
  }, [update]);

  async function connect(plugin: Plugin) {
    const popupWindow = window.open('', '_blank', 'popup,width=600,height=700');
    if (!popupWindow) {
      setNotice({ message: 'Allow popups for Aetheria to connect this account.', error: true });
      return;
    }
    if (plugin.kind === 'composio') popupWindow.opener = null;
    const popup = { plugin, window: popupWindow, callbackNonce: crypto.randomUUID(), expires: Date.now() + 300_000 };
    activePopup.current = popup;
    setPending(plugin.id);
    setNotice({ message: `Finish connecting ${plugin.label} in the new window.` });

    try {
      let destination;
      if (plugin.kind === 'direct') {
        const result = object(await request(`/login/${plugin.id}/ticket`, { method: 'POST' }));
        if (typeof result?.ticket !== 'string' || !result.ticket) throw new Error('The server did not issue a linking ticket.');
        destination = new URL(`/login/${plugin.id}`, backendUrl);
        destination.searchParams.set('ticket', result.ticket);
      } else {
        const callback = new URL('/', location.origin);
        callback.searchParams.set('plugin_callback', popup.callbackNonce);
        const result = object(await request('/api/composio/connect-url', {
          method: 'POST', body: { toolkit: plugin.toolkit, callback_url: callback.href },
        }));
        destination = httpsUrl(result?.redirect_url);
        if (!destination) throw new Error('The plugin did not return a valid connection link.');
      }
      if (activePopup.current === popup && !popupWindow.closed) popupWindow.location.replace(destination.href);
    } catch (error) {
      if (activePopup.current !== popup) return;
      popupWindow.close();
      activePopup.current = null;
      setPending(null);
      setNotice({ message: errorText(error), error: true });
    }
  }

  async function disconnect(plugin: Plugin) {
    if (!window.confirm(`Disconnect ${plugin.label}?`)) return;
    setPending(plugin.id);
    setNotice(undefined);
    try {
      if (plugin.kind === 'direct') await request('/api/integrations/disconnect', { method: 'POST', body: { service: plugin.id } });
      else await request('/api/composio/disconnect', { method: 'POST', body: { toolkit: plugin.toolkit } });
      setChanges(current => new Map(current).set(plugin.id, 'disconnected'));
      setNotice({ message: `${plugin.label} disconnected.` });
    } catch (error) {
      setNotice({ message: errorText(error), error: true });
    } finally {
      setPending(null);
    }
  }

  async function sendTelegramTest() {
    setPending('telegram-test');
    setNotice(undefined);
    try {
      await request('/api/integrations/telegram/test-message', { method: 'POST' });
      setNotice({ message: 'Telegram test message sent.' });
    } catch (error) {
      setNotice({ message: errorText(error), error: true });
    } finally {
      setPending(null);
    }
  }

  return <>
    <ServiceHeader title="Plugins" description="Connect third-party services to extend your AI-OS experience. Manage all your plugins and their permissions from this central location."
      refresh={() => { setChanges(new Map()); setRevision(value => value + 1); }} />
    {notice && <p className="service-notice" data-error={notice.error || undefined} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    <div className="service-plugins">
      {plugins.map(plugin => {
        const status = changes.get(plugin.id) ?? statuses.get(plugin.id);
        const connected = status === 'connected';
        const label = connected ? 'Disconnect' : 'Connect';
        return <div key={plugin.id} className="service-plugin">
          <div className="service-plugin-row">
            <div className="service-plugin-name" data-brand={plugin.id} style={{ color: plugin.color }}>
              <PluginMark plugin={plugin} /><span className="service-plugin-title">{plugin.label}</span>
            </div>
            <div className="service-actions">
              {plugin.id === 'telegram' && connected && <button className="service-button" type="button" disabled={pending !== null}
                onClick={() => { void sendTelegramTest(); }}>Send test message</button>}
              <button className="service-button service-plugin-button" type="button" data-connected={connected || undefined}
                aria-label={status === 'unavailable' ? `${plugin.label} status unavailable` : `${label} ${plugin.label}`}
                disabled={!status || status === 'unavailable' || pending !== null}
                onClick={() => { void (connected ? disconnect(plugin) : connect(plugin)); }}>
                <ServiceIcon name={connected ? 'check' : 'link'} />
                {pending === plugin.id ? 'Working…' : !status ? 'Checking…' : status === 'unavailable' ? 'Unavailable' : label}
              </button>
            </div>
          </div>
          {plugin.id === 'google' && <ul className="service-google" aria-label="Google services">
            <li><span data-brand="gmail" aria-hidden="true">M</span>Gmail</li>
            <li><span data-brand="drive" aria-hidden="true">▲</span>Drive</li>
            <li><span data-brand="sheets" aria-hidden="true">▦</span>Sheets</li>
          </ul>}
        </div>;
      })}
    </div>
  </>;
}
