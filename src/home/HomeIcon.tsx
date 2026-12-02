const paths = {
  settings: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  tasks: 'M4 5h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M3 17l2 2 4-4 M13 6h8m-8 6h8m-8 6h8',
  code: 'm16 18 6-6-6-6M8 6l-6 6 6 6',
  computer: 'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M8 21h8m-4-4v4',
  presentation: 'M3 3h18m-1 0v13H4V3m8 13v5m0-5-5 5m5-5 5 5',
  browser: 'M5 3h14a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm-3 6h20M6 6h.01M9 6h.01',
  history: 'M3 13a9 9 0 1 0 2.64-6.36L3 9m0-5v5h5m4-2v5l3 2',
  list: 'm3 5 2 2 3-3M3 11l2 2 3-3m-5 7 2 2 3-3m3-10h10m-10 6h10m-10 6h10',
  design: 'M3 5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v12a3.5 3.5 0 0 1-7 0zm7 5 4-4a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3l-9 9m6-5h3a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H6m.5-4h.01',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0zm-1.5 4.5L21 21',
  pencil: 'M4 20l1-5L16.5 3.5a2.1 2.1 0 0 1 3 3L8 18zM14 6l4 4',
  case: 'M3 7h18v13H3zM8 7V4h8v3m-4 0v13M3 12h18',
  chart: 'M3 3v18h18M7 15l4-5 4 2 5-6',
  store: 'M3 9l2-5h14l2 5a3 3 0 0 1-5 2 3 3 0 0 1-4 0 3 3 0 0 1-4 0 3 3 0 0 1-5-2zm1 3v8h16v-8m-11 8v-5h6v5',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm3 16h2',
  login: 'M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7M3 12h12m-5-5 5 5-5 5',
  sliders: 'M5 3v7m0 4v7m7-18v12m0 4v2m7-18v2m0 4v12M2 10h6m1 5h6m1-10h6',
  pie: 'M11 3a9 9 0 1 0 10 10H11zM14 2v8h8a8 8 0 0 0-8-8z',
  edit: 'M12 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h8m1 13-4 1 1-4 7-7a2 2 0 0 1 3 3z',
  left: 'm15 18-6-6 6-6',
  right: 'm9 18 6-6-6-6',
  down: 'm6 9 6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  attach: 'm21 11-8.3 8.3a5 5 0 0 1-7.1-7.1l9.2-9.2a3.3 3.3 0 0 1 4.7 4.7l-9 9a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9',
  shuffle: 'M3 5h2c4 0 7 14 11 14h5m-4-4 4 4-4 4M3 19h2c1.5 0 3-2 4-4m6-8c.4-1 1-2 2-2h4m-4-4 4 4-4 4',
  chats: 'M14 10c0 3.5-3 6-6.5 6-1 0-2-.2-2.7-.5L2 17l.7-3.1A6 6 0 0 1 1 10c0-3.4 3-6 6.5-6s6.5 2.6 6.5 6zm2-2c3.7.3 6 2.8 6 5.7 0 1.3-.5 2.6-1.4 3.5L22 21l-3.6-1.7c-.9.4-1.7.6-2.7.6a7 7 0 0 1-5.4-2.4',
  brain: 'M9 22a3 3 0 0 1-3-3 3 3 0 0 1-3-3 3 3 0 0 1 .3-5.5A3.5 3.5 0 0 1 6 5a3 3 0 0 1 6-.4v14.5a3 3 0 0 1-3 2.9zm6 0a3 3 0 0 0 3-3 3 3 0 0 0 3-3 3 3 0 0 0-.3-5.5A3.5 3.5 0 0 0 18 5a3 3 0 0 0-6-.4m-5 9v-2l2-2V8m8 7v-2l-2-2V8',
  plan: 'M6 18h12a3 3 0 0 0 0-6H6a3 3 0 0 1 0-6h7m2-3v7m0-7h6l-1.5 2L21 7h-6M6 21a3 3 0 1 1 0-6 3 3 0 0 1 0 6z',
  mic: 'M9 5a3 3 0 1 1 6 0v7a3 3 0 0 1-6 0zm-4 6v1a7 7 0 0 0 14 0v-1m-7 8v4m-3 0h6',
  send: 'm22 2-7 20-4-9-9-4zM22 2 11 13',
  close: 'm6 6 12 12M18 6 6 18',
  moon: 'M20.9 13.35A9 9 0 1 1 10.65 3.1 7 7 0 0 0 20.9 13.35z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4',
  fullscreen: 'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  check: 'm5 12 4 4L19 6',
};

export type HomeIconName = keyof typeof paths | 'smart-voice';

export function HomeIcon({ name }: { name: HomeIconName }) {
  if (name === 'smart-voice') {
    return (
      <svg className="home-smart-voice-icon" viewBox="0 0 28 28" fill="currentColor" aria-hidden="true" focusable="false">
        <rect x="3.65" y="10.5" width="2.1" height="7" rx="1.05" />
        <rect x="7.95" y="7.5" width="2.1" height="13" rx="1.05" />
        <rect x="12.25" y="4.5" width="2.1" height="19" rx="1.05" />
        <rect x="16.55" y="7" width="2.1" height="14" rx="1.05" />
        <rect x="20.85" y="10" width="2.1" height="8" rx="1.05" />
        <path d="M23.45 2.7c.12.93.62 1.43 1.55 1.55-.93.12-1.43.62-1.55 1.55-.12-.93-.62-1.43-1.55-1.55.93-.12 1.43-.62 1.55-1.55Z" />
      </svg>
    );
  }

  return (
    <svg data-home-icon={name} viewBox="0 0 24 24" width="18" height="18" fill={name === 'chats' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={paths[name]} />
    </svg>
  );
}
