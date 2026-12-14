import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { ThinkingOrb } from 'thinking-orbs';
import { useMotionPaused } from '../useMotionPaused';
import type { ApiRequest } from '../account-api';
import { HomeIcon } from '../home/HomeIcon';
import type { ActivityEntry } from './conversation-activity';
import type { ToolPreview } from './tool-preview';
import { ToolResultPreview } from './ToolResultPreview';
import './reasoning-disclosure.css';

interface Props {
  entries: ActivityEntry[];
  theme: 'dark' | 'light';
  request: ApiRequest;
  active?: boolean;
  status?: string;
}

function countLabel(count: number, noun: string) {
  return count ? `${count} ${noun}${count === 1 ? '' : 's'}` : '';
}

function Chevron() {
  return <span className="reasoning-chevron" aria-hidden="true" />;
}

function ToolIcon({ search }: { search: boolean }) {
  if (!search) return <span className="reasoning-tool-icon" data-tool-icon="wisdom" aria-hidden="true" />;
  return <svg className="reasoning-tool-icon" data-tool-icon="search" aria-hidden="true" width="16" height="16"
    viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" />
  </svg>;
}

function ToolDetails({ label, name, preview, request }: { label: ReactNode; name: string; preview: ToolPreview; request: ApiRequest }) {
  const [open, setOpen] = useState(false);
  return <details className="reasoning-tool" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="reasoning-tool-row">{label}<Chevron /></summary>
    {open && <div className="reasoning-text reasoning-preview" tabIndex={0} role="region" aria-label={`${name} preview`}>
      <ToolResultPreview preview={preview} request={request} />
    </div>}
  </details>;
}

function Terminal({ entry, active }: { entry: Extract<ActivityEntry, { kind: 'terminal' }>; active: boolean }) {
  const output = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const element = output.current;
    if (element && follow.current) element.scrollTop = element.scrollHeight;
  }, [entry.text]);
  return <div className="reasoning-thought">
    <div className="reasoning-thought-header">Terminal · {entry.exit === undefined ? (active ? 'Running' : 'Started') : `Exit ${entry.exit}`}</div>
    <pre className="reasoning-text" ref={output} tabIndex={0} role="region" aria-label="Terminal output"
      onScroll={({ currentTarget: node }) => { follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 8; }}>
      {`$ ${entry.command}\n${entry.text}`}
    </pre>
  </div>;
}

export const ReasoningDisclosure = memo(function ReasoningDisclosure({ entries, theme, request, active = false, status }: Props) {
  const motionPaused = useMotionPaused(active);
  const display = entries.flatMap((entry, index) => {
    if (entry.kind !== 'reasoning') return [{ entry, index }];
    const text = entry.text.replace(/<\/?(?:think|reasoning)>/gi, '').replace(/\r\n?/g, '\n');
    return text.trim() ? [{ entry: { ...entry, text }, index }] : [];
  });
  const hasEntries = display.length > 0;
  if (!hasEntries && !active) return null;
  const thoughts = display.filter(({ entry }) => entry.kind === 'reasoning').length;
  const tools = display.filter(({ entry }) => entry.kind === 'tool').length;
  const agents = new Set(display.map(({ entry }) => entry.scope || entry.owner)).size;
  const counts = [countLabel(thoughts, 'thought'), countLabel(agents, 'agent'), countLabel(tools, 'tool')].filter(Boolean);

  return (
    <details className="reasoning-disclosure">
      <summary className="reasoning-summary" aria-disabled={!hasEntries || undefined} tabIndex={hasEntries ? undefined : -1}
        onClick={hasEntries ? undefined : event => event.preventDefault()}>
        <ThinkingOrb state="solving" size={64} theme={theme} speed={0.25} paused={!active || motionPaused} aria-hidden="true" />
        <span className="reasoning-label">
          <span className="reasoning-title" data-shimmer={active && !motionPaused ? 'Reasoning' : undefined}>Reasoning</span>
          {counts.length > 0 && <small>{counts.join(' · ')}</small>}
          {status && <small role="status">{status}</small>}
        </span>
        {hasEntries && <Chevron />}
      </summary>
      <div className="reasoning-entries">
        {display.map(({ entry, index }) => {
          // Entries keep their original slot as a stream appends text or updates a tool.
          if (entry.kind === 'terminal') return <Terminal key={index} entry={entry} active={active} />;
          if (entry.kind === 'tool') {
            const status = entry.status === 'running' && !active ? 'Started' : entry.status;
            const label = <><ToolIcon search={entry.preview?.kind === 'search'} />
              <span>Used tool: <strong>{entry.name.replaceAll('_', ' ')}</strong></span>
              <small className="reasoning-tool-status">{status}</small></>;
            return entry.preview
              ? <ToolDetails key={index} label={label} name={entry.name.replaceAll('_', ' ')} preview={entry.preview} request={request} />
              : <div className="reasoning-tool-row" key={index}>{label}</div>;
          }
          return (
            <div className="reasoning-thought" key={index}>
              <div className="reasoning-thought-header">
                {entry.kind === 'reasoning' ? <><HomeIcon name="brain" /> Deep reasoning</> : entry.owner.replaceAll('_', ' ')}
              </div>
              <div className="reasoning-text" tabIndex={0} role="region" aria-label={entry.kind === 'reasoning' ? 'Deep reasoning text' : 'Agent log'}>{entry.text}</div>
            </div>
          );
        })}
      </div>
    </details>
  );
});
