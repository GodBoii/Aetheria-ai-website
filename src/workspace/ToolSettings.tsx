import { useLayoutEffect, useRef } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import { workspaceTools, type ToolKey, type ToolSettings as Settings } from './tool-config';
import './conversation.css';

export function ToolSettings({ theme, values, onToggle, onClose }: {
  theme: 'dark' | 'light';
  values: Settings;
  onToggle: (key: ToolKey, enabled: boolean) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="conversation-dialog conversation-tool-dialog" data-theme={theme} aria-label="Agent tools"
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <header><h2>Agent tools</h2><button type="button" aria-label="Close Agent tools" onClick={onClose}><HomeIcon name="close" /></button></header>
      <p>Choose which tools the agent can use. Connect your accounts in Settings.</p>
      <div className="conversation-tools">{workspaceTools.map(([key, label]) => (
        <label key={key}><span>{label}</span><input type="checkbox" checked={values[key] !== false}
          onChange={event => onToggle(key, event.target.checked)} /></label>
      ))}</div>
      <button type="button" className="conversation-tool-done" onClick={onClose}>Done</button>
    </dialog>
  );
}
