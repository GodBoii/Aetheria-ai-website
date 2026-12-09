import type { ReactNode } from 'react';
import { solidIcons as desktopSolidIcons } from './solid-icons';
import './home-icons.css';

const paths = {
  user: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM16 18c-.8-2-2.2-3-4-3s-3.2 1-4 3m7-8a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  plug: 'M9 2v6m6-6v6M7 8h10v3a5 5 0 0 1-10 0zm5 8v6',
  rocket: 'M4.5 16.5c-1.2 1-1.5 4-1.5 4s3-.3 4-1.5M9 15l-1-4 4-4c2.5-2.5 5.5-4 9-4 0 3.5-1.5 6.5-4 9l-4 4zm-1-4-4 2 3 2m6 1 2 4 2-4m-1-5h.01',
  archive: 'M3 4h18v4H3zm2 4v12h14V8m-10 4h6',
  copy: 'M8 8h12v12H8zM16 4H4v12',
  share: 'M12 15V3m-4 4 4-4 4 4M7 11H4v10h16V11h-3',
  download: 'M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  'file-download': 'M13 3H5v18h14V9l-6-6zm0 0v6h6m-7 2v6m-3-3 3 3 3-3',
  chip: 'M6 6h12v12H6zm4 4h4v4h-4zm0-8v4m4-4v4m-4 12v4m4-4v4M2 10h4m-4 4h4m12-4h4m-4 4h4',
  keyboard: 'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zm2 4h.01m4 0h.01m4 0h.01m4 0h.01M7 14h10',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 11v5m0-8h.01',
  headphones: 'M3 13v-1a9 9 0 0 1 18 0v1m-18 0h3v6H5a2 2 0 0 1-2-2zm18 0h-3v6h1a2 2 0 0 0 2-2z',
  refresh: 'M4 11a8 8 0 0 1 13.7-5.6L20 8m0-5v5h-5m5 5a8 8 0 0 1-13.7 5.6L4 16m0 5v-5h5',
  settings: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
  tasks: 'M4 5h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M3 17l2 2 4-4 M13 6h8m-8 6h8m-8 6h8',
  code: 'm16 18 6-6-6-6M8 6l-6 6 6 6',
  film: 'M3 10h18v10H3zM3 10l-1-5 18-3 1 5zM7 4l3 4m4-5 3 4m-7 6 5 2-5 3z',
  creation: 'm10 4 1.8 5.2L17 11l-5.2 1.8L10 18l-1.8-5.2L3 11l5.2-1.8L10 4ZM19 3v4m-2-2h4M19 15v6m-3-3h6',
  'viewer-expand': 'M14 4h6v6m0-6-6 6M10 20H4v-6m0 6 6-6',
  'viewer-restore': 'M20 4l-6 6m0-6v6h6M4 20l6-6m0 6v-6H4',
  book: 'M12 6C9 3 5 3 2 4v15c4-1 7-1 10 2 3-3 6-3 10-2V4c-3-1-7-1-10 2zm0 0v15',
  play: 'M6 3l14 9-14 9z',
  roadmap: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zm6-3v15m6-12v15',
  'brain-circuit': 'M12 5a3 3 0 0 0-5.9-.7A4 4 0 0 0 4 10a4 4 0 0 0 1 6 4 4 0 0 0 7 3 4 4 0 0 0 7-3 4 4 0 0 0 1-6 4 4 0 0 0-2.1-5.7A3 3 0 0 0 12 5v14m-5-9h2v5m8-7h-2v6m-8-4v-1m10 0V8m-2 6v1',
  computer: 'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M8 21h8m-4-4v4',
  presentation: 'M3 3h18m-1 0v13H4V3m8 13v5m0-5-5 5m5-5 5 5',
  browser: 'M5 3h14a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm-3 6h20M6 6h.01M9 6h.01',
  history: 'M3 13a9 9 0 1 0 2.64-6.36L3 9m0-5v5h5m4-2v5l3 2',
  list: 'm3 5 2 2 3-3M3 11l2 2 3-3m-5 7 2 2 3-3m3-10h10m-10 6h10m-10 6h10',
  sidebar: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm5 0v16',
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
  trash: 'M3 6h18m-15 0 1 14h10l1-14M9 6V3h6v3m-5 4v6m4-6v6',
  left: 'm15 18-6-6 6-6',
  right: 'm9 18 6-6-6-6',
  down: 'm6 9 6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  attach: 'm21 11-8.3 8.3a5 5 0 0 1-7.1-7.1l9.2-9.2a3.3 3.3 0 0 1 4.7 4.7l-9 9a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9',
  shuffle: 'M3 5h2c4 0 7 14 11 14h5m-4-4 4 4-4 4M3 19h2c1.5 0 3-2 4-4m6-8c.4-1 1-2 2-2h4m-4-4 4 4-4 4',
  chats: 'M14 10c0 3.5-3 6-6.5 6-1 0-2-.2-2.7-.5L2 17l.7-3.1A6 6 0 0 1 1 10c0-3.4 3-6 6.5-6s6.5 2.6 6.5 6zm2-2c3.7.3 6 2.8 6 5.7 0 1.3-.5 2.6-1.4 3.5L22 21l-3.6-1.7c-.9.4-1.7.6-2.7.6a7 7 0 0 1-5.4-2.4',
  runningChats: 'M19 11a2 2 0 0 1-2 2H8l-4 3V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2zM9 17h7l4 4V9',
  brain: 'M12 18V5a3 3 0 0 0-6-.1A4 4 0 0 0 3.4 10.7a4 4 0 0 0 .6 6.6A4 4 0 1 0 12 18Zm0 0a4 4 0 1 0 8-.7 4 4 0 0 0 .6-6.6A4 4 0 0 0 18 4.9a3 3 0 0 0-6 .1m0 4H9m0 6v-2l-2-2m5 5h4v-3m0-4 2-2',
  plan: 'M6 18h12a3 3 0 0 0 0-6H6a3 3 0 0 1 0-6h7m3 2V2m0 0h4l1.5 2L20 6h-4M6 21a3 3 0 1 1 0-6 3 3 0 0 1 0 6z',
  mic: 'M9 5a3 3 0 1 1 6 0v7a3 3 0 0 1-6 0zm-4 6v1a7 7 0 0 0 14 0v-1m-7 8v4m-3 0h6',
  send: 'M14.54 21.69a.5.5 0 0 0 .93-.03l6.5-19a.5.5 0 0 0-.63-.63l-19 6.5a.5.5 0 0 0-.03.94l7.93 3.18a2 2 0 0 1 1.11 1.11zm7.31-19.54L10.91 13.09',
  close: 'm6 6 12 12M18 6 6 18',
  moon: 'M20.9 13.35A9 9 0 1 1 10.65 3.1 7 7 0 0 0 20.9 13.35z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4',
  zoomIn: 'M11 8v6m-3-3h6m6 9-4.5-4.5M17 11a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  zoomOut: 'M8 11h6m6 9-4.5-4.5M17 11a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3',
  exitFullscreen: 'M3 8h3a2 2 0 0 0 2-2V3m8 0v3a2 2 0 0 0 2 2h3M3 16h3a2 2 0 0 1 2 2v3m8 0v-3a2 2 0 0 1 2-2h3',
  fullscreen: 'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  check: 'm5 12 4 4L19 6',
};

export type HomeIconName = keyof typeof paths | keyof typeof desktopSolidIcons | 'smart-voice';
const solidIcons: Partial<Record<HomeIconName, { viewBox: string; path: string }>> = desktopSolidIcons;

const animatedParts: Partial<Record<keyof typeof paths, ReactNode>> = {
  user: <>
    <circle data-icon-motion="swell" cx="12" cy="12" r="10"/>
    <circle data-icon-motion="up" cx="12" cy="10" r="3"/>
    <path data-icon-motion="press" d="M7 20.66V19a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.66"/>
  </>,
  sliders: <>
    <path d="M3 5h18M3 12h18M3 19h18"/>
    <path data-icon-motion="right" d="M8 2.5v5"/>
    <path data-icon-motion="left" data-icon-beat="1" d="M16 9.5v5"/>
    <path data-icon-motion="right" data-icon-beat="2" d="M9 16.5v5"/>
  </>,
  plug: <>
    <path data-icon-motion="draw" pathLength="1" d="M12 22v-5"/>
    <path data-icon-motion="up" d="M9 8V2"/>
    <path data-icon-motion="up" data-icon-beat="1" d="M15 8V2"/>
    <path data-icon-motion="down" d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>
  </>,
  rocket: <>
    <path data-icon-motion="flick" d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z" style={{ transformOrigin: "5px 19px" }}/>
    <g data-icon-motion="lift"><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>
    <path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/>
    <path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></g>
  </>,
  archive: <>
    <rect data-icon-motion="hinge" width="20" height="5" x="2" y="3" rx="1" style={{ transformOrigin: "3px 8px" }}/>
    <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/>
    <path data-icon-motion="draw" data-icon-beat="1" pathLength="1" d="M10 12h4"/>
  </>,
  chip: <>
    <rect width="16" height="16" x="4" y="4" rx="2"/>
    <rect data-icon-motion="pulse" width="6" height="6" x="9" y="9" rx="1"/>
    <g data-icon-motion="dim"><path d="M9 2v2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M15 20v2"/></g>
    <g data-icon-motion="dim" data-icon-beat="2"><path d="M15 2v2"/><path d="M2 15h2"/><path d="M20 9h2"/><path d="M9 20v2"/></g>
  </>,
  info: <>
    <circle data-icon-motion="swell" cx="12" cy="12" r="10"/>
    <path data-icon-motion="draw" data-icon-beat="1" pathLength="1" d="M12 16v-4"/>
    <path data-icon-motion="drop" d="M12 8h.01" style={{ transformOrigin: "12px 8px" }}/>
  </>,
  keyboard: <>
    <rect width="20" height="16" x="2" y="4" rx="2"/>
    <g data-icon-motion="press"><path d="M6 8h.01"/><path d="M12 12h.01"/><path d="M18 8h.01"/></g>
    <g data-icon-motion="press" data-icon-beat="1"><path d="M10 8h.01"/><path d="M16 12h.01"/><path d="M8 12h.01"/></g>
    <g data-icon-motion="press" data-icon-beat="2"><path d="M14 8h.01"/></g>
    <path data-icon-motion="draw" data-icon-beat="3" pathLength="1" d="M7 16h10"/>
  </>,
  refresh: <>
    <g data-icon-motion="spin"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/>
    <path d="M21 3v5h-5"/>
    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/>
    <path d="M8 16H3v5"/></g>
  </>,
  settings: <>
    <path data-icon-motion="spin" d={paths.settings} />
    <circle data-icon-motion="pulse" cx="12" cy="12" r="3" />
  </>,
  tasks: <>
    <rect data-icon-motion="pulse" className="home-icon-task-box" x="3" y="5" width="6" height="6" rx="1" />
    <path data-icon-motion="draw" pathLength="1" d="m3 17 2 2 4-4" />
    <path data-icon-motion="draw" data-icon-beat="1" pathLength="1" d="M13 6h8" />
    <path data-icon-motion="draw" data-icon-beat="2" pathLength="1" d="M13 12h8" />
    <path data-icon-motion="draw" data-icon-beat="3" pathLength="1" d="M13 18h8" />
  </>,
  code: <>
    <polyline data-icon-motion="right" points="16 18 22 12 16 6" />
    <polyline data-icon-motion="left" points="8 6 2 12 8 18" />
    <path data-icon-motion="flash" d="m14 4-4 16" />
  </>,
  computer: <>
    <rect data-icon-motion="swell" className="home-icon-monitor" width="20" height="14" x="2" y="3" rx="2" />
    <path d="M8 21h8m-4 0v-4" />
    <path data-icon-motion="sweep" d="M5 6h14" />
  </>,
  plus: <path data-icon-motion="spin" d={paths.plus} />,
  attach: <path data-icon-motion="tilt" d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />,
  shuffle: <>
    <path data-icon-motion="right" d="m18 14 4 4-4 4m0-20 4 4-4 4" />
    <path data-icon-motion="draw" pathLength="1" d="M2 18h1.97a4 4 0 0 0 3.3-1.7l5.46-8.6a4 4 0 0 1 3.3-1.7H22" />
    <path data-icon-motion="draw" data-icon-beat="2" pathLength="1" d="M2 6h1.97a4 4 0 0 1 3.6 2.2M22 18h-6.04a4 4 0 0 1-3.3-1.8l-.36-.45" />
  </>,
  mic: <>
    <rect data-icon-motion="pulse" x="9" y="2" width="6" height="13" rx="3" />
    <path data-icon-motion="swell" d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <path d="M12 19v3" />
  </>,
  brain: <path data-icon-motion="pulse" pathLength="1" d={paths.brain} />,
  plan: <path data-icon-motion="draw" pathLength="1" d={paths.plan} />,
  chats: <path data-icon-motion="swell" d={paths.chats} />,
  send: <path data-icon-motion="right" d={paths.send} />,
  sun: <>
    <circle data-icon-motion="pulse" cx="12" cy="12" r="4" />
    <path data-icon-motion="spin" d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4" />
  </>,
  moon: <>
    <path data-icon-motion="tilt" d={paths.moon} />
    <circle data-icon-motion="flash" cx="17.5" cy="4.5" r=".7" fill="currentColor" stroke="none" />
    <circle data-icon-motion="flash" data-icon-beat="2" cx="20.5" cy="8.5" r=".55" fill="currentColor" stroke="none" />
  </>,
};

export function HomeIcon({ name }: { name: HomeIconName }) {
  if (name === 'smart-voice') {
    return (
      <svg className="home-smart-voice-icon" viewBox="0 0 28 28" fill="currentColor" aria-hidden="true" focusable="false">
        <g className="home-voice-wave">
          <rect x="3.65" y="10.5" width="2.1" height="7" rx="1.05" />
          <rect x="7.95" y="7.5" width="2.1" height="13" rx="1.05" />
          <rect x="12.25" y="4.5" width="2.1" height="19" rx="1.05" />
          <rect x="16.55" y="7" width="2.1" height="14" rx="1.05" />
          <rect x="20.85" y="10" width="2.1" height="8" rx="1.05" />
        </g>
        <path className="home-voice-glint" d="M23.45 2.7c.12.93.62 1.43 1.55 1.55-.93.12-1.43.62-1.55 1.55-.12-.93-.62-1.43-1.55-1.55.93-.12 1.43-.62 1.55-1.55Z" />
      </svg>
    );
  }

  const solid = solidIcons[name];
  const outline = name === 'wrench' ? null : animatedParts[name] ?? <path d={paths[name]} />;
  return (
    <>
      {solid && <svg className={outline ? 'home-icon-solid' : undefined} data-home-icon={name} viewBox={solid.viewBox} width="18" height="18"
        fill="currentColor" aria-hidden="true" focusable="false"><path d={solid.path} /></svg>}
      {outline && (
        <svg className={solid ? 'home-icon-outline' : undefined} data-home-icon={name} viewBox="0 0 24 24" width="18" height="18"
          fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          {outline}
        </svg>
      )}
    </>
  );
}
