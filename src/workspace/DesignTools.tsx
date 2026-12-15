import type { ButtonHTMLAttributes } from 'react';

const paths = {
  pointer: 'M4 3l16 9-7 1-3 7z',
  comment: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-6 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 9h8M8 13h5',
  undo: 'M4 10h10a6 6 0 0 1 0 12h-2M9 5l-5 5 5 5',
  redo: 'M20 10H10a6 6 0 0 0 0 12h2M15 5l5 5-5 5',
  play: 'M6 4l14 8-14 8z',
  close: 'M6 6l12 12M6 18L18 6',
  refresh: 'M20 4v6h-6M20 10a8 8 0 1 0 0 5',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  layers: 'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  parent: 'M18 19h-6a4 4 0 0 1-4-4V4M3 9l5-5 5 5',
  fit: 'M3 9V4h6m6 0h6v5M3 15v5h6m6 0h6v-5',
  desktop: 'M3 4h18v13H3zM8 21h8m-4 0v-4',
  tablet: 'M5 2h14v20H5zM11 19h2',
  phone: 'M7 2h10v20H7zM11 19h2',
  minus: 'M5 12h14', plus: 'M5 12h14M12 5v14',
  panel: 'M3 4h18v16H3zM15 4v16',
  check: 'M4 12l5 5L20 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6',
  text: 'M4 8V5h16v3M12 5v14m-4 0h8',
  image: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M16 8h.01',
  box: 'M4 4h16v16H4zM4 9h16M10 9v11',
  palette: 'M12 3a9 9 0 1 0 0 18c2 0 3-2 2-4s0-3 2-3h2c5 0 3-11-6-11zM7 11h.1M10 7h.1M15 8h.1',
  type: 'M2 19L8 5l6 14M4 14h8M21 19v-8m0 4a3.5 4 0 1 0 0 .1',
  border: 'M4 20V9a5 5 0 0 1 5-5h11M9 20h1m4 0h1m5 0v-1m0-4v-1m0-4V9',
  chevron: 'M6 9l6 6 6-6',
};

type IconName = keyof typeof paths;
export function DesignIcon({ name }: { name: IconName }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function Tool({ icon, label, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName; label: string;
}) {
  return <button type="button" aria-label={label} title={label} {...props}><DesignIcon name={icon} />{children}</button>;
}

const sizes = [['fit', 'Fit canvas', 0], ['desktop', 'Desktop · 1440', 1440], ['tablet', 'Tablet · 768', 768], ['phone', 'Phone · 390', 390]] as const;

export function Devices({ width, change }: { width: number; change: (width: number) => void }) {
  return <div className="design-devices" role="group" aria-label="Preview width">
    {sizes.map(([icon, label, size]) => <Tool key={icon} icon={icon} label={label}
      aria-pressed={width === size} onClick={() => change(size)} />)}
  </div>;
}
