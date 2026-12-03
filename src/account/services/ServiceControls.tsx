import { useEffect, useId, useRef, type ReactNode } from 'react';

const icons = {
  refresh: 'M20 7v5h-5M4 17v-5h5M6 8a7 7 0 0 1 12-1l2 3M4 14l2 3a7 7 0 0 0 12-1',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
  download: 'M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4',
  file: 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0zm-1 4.5L20 20',
  trash: 'M4 7h16m-2 0-1 14H7L6 7m3 0V3h6v4m-5 4v6m4-6v6',
  edit: 'm4 20 4-.8L20 7l-3-3L5 16zm11-14 3 3',
  plus: 'M5 12h14m-7-7v14',
  close: 'm5 5 14 14m0-14L5 19',
  chevron: 'm9 6 6 6-6 6',
  external: 'M14 4h6v6m0-6-8 8m7 0v8H4V5h8',
  expand: 'M15 4h5v5m0-5-7 7M9 20H4v-5m0 5 7-7',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-3-14-2 16',
  browser: 'M3 4h18v16H3zM3 9h18M8 9v11',
  link: 'm10 13 4-4m-6 6-1 1a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0m2 8a3 3 0 0 0 4 0l4-4a3 3 0 0 0-4-4l-1 1',
  check: 'm5 12 4 4L19 6',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
};

export function ServiceIcon({ name }: { name: keyof typeof icons }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]} /></svg>;
}

export function ServiceHeader({ title, description, refresh }: { title: string; description: string; refresh?: () => void }) {
  return <header className="service-header">
    <h3>{title}</h3>
    <div className="service-toolbar">
      <p>{description}</p>
      {refresh && <button type="button" className="service-button" onClick={refresh}><ServiceIcon name="refresh" />Refresh</button>}
    </div>
  </header>;
}

export function ServiceError({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="service-empty" role="alert">
    <p>{message}</p>
    {retry && <button className="service-button" type="button" onClick={retry}>Retry</button>}
  </div>;
}

export function ServiceDialog({ title, children, onClose, wide = false }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  return <dialog ref={dialog} className="service-dialog" data-wide={wide || undefined} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className="service-dialog-heading">
      <h4 id={titleId}>{title}</h4>
      <button type="button" className="service-button service-icon-button" onClick={onClose} aria-label="Close"><ServiceIcon name="close" /></button>
    </div>
    {children}
  </dialog>;
}
