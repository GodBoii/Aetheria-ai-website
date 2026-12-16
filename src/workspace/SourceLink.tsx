import { useState } from 'react';
import { pluginGlyphs } from '../account/services/brands/glyphs';
import google from '../account/services/brands/google.svg';
import slack from '../account/services/brands/slack.svg';
import supabase from '../account/services/brands/supabase.svg';

const logos = new Map([['google', google], ['slack', slack], ['supabase', supabase]]);
const aliases = new Map([['youtu.be', 'youtube'], ['t.me', 'telegram'], ['linear.app', 'linear']]);

function SiteIcon({ host, search }: { host: string; search: boolean }) {
  const [failed, setFailed] = useState(false);
  const domain = host.split('.').slice(-2).join('.');
  const brand = aliases.get(domain) ?? (domain.endsWith('.com') ? domain.slice(0, -4) : '');
  const glyph = pluginGlyphs.get(brand);
  const logo = logos.get(brand);
  // Only public search results can request an icon. Never send the page path or query.
  const publicSite = /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)
    && !/\.(test|example|invalid|local|localhost|internal|home|lan|onion|arpa)$/.test(host);
  const src = logo || (search && publicSite ? 'https://icons.duckduckgo.com/ip3/' + host + '.ico' : '');
  return <span className="source-icon" aria-hidden="true" data-brand={brand}>
    {glyph ? <svg viewBox={glyph.viewBox} fill="currentColor"><path d={glyph.path} /></svg>
      : src && !failed ? <img src={src} alt="" width="16" height="16" loading="lazy" referrerPolicy="no-referrer"
        onError={() => setFailed(true)} />
      : <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.45">
          <circle cx="10" cy="10" r="8" /><ellipse cx="10" cy="10" rx="3.6" ry="8" /><path d="M2 10h16" />
        </svg>}
  </span>;
}

type Props = { url: string; title?: string; detail?: string; thumbnail?: string };

export function SourceLink({ url, title, detail, thumbnail }: Props) {
  const page = new URL(url);
  const host = page.hostname.replace(/^www\./, '');
  const path = page.pathname === '/' ? '' : page.pathname;
  const subtitle = title ? detail || host : path + page.search + page.hash;
  return <a className="source-link" href={url} title={url} aria-label={title || url}
    target="_blank" rel="noopener noreferrer">
    {thumbnail ? <img className="source-thumbnail" src={thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" />
      : <SiteIcon key={host} host={host} search={!title} />}
    <span className="source-copy"><bdi>{title || page.host}</bdi>
      {subtitle && <small dir="ltr">{subtitle}</small>}
    </span>
    <svg className="source-arrow" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"
      strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" aria-hidden="true">
      <path d="M4 12 12 4M5 4h7v7" />
    </svg>
  </a>;
}
