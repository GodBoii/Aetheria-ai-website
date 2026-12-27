import { memo, useEffect, useId, useRef, useState } from 'react';
import { Specialist, specialistRole } from './Specialist';
import { ThinkingOrb } from 'thinking-orbs';
import { useMotionPaused } from '../useMotionPaused';
import type { ApiRequest } from '../account-api';
import { HomeIcon } from '../home/HomeIcon';
import type { ActivityEntry } from './conversation-activity';
import { resultLabel, visibleActivity, type ActivityRow } from './visible-activity';
import type { ToolPreview } from './tool-preview';
import { ToolResultPreview } from './ToolResultPreview';
import { BrowserActivity } from './BrowserActivity';
import type { BrowserSnapshot } from './useConversation';
import './reasoning-disclosure.css';

interface Props {
  entries: ActivityEntry[];
  browserFrames?: readonly BrowserSnapshot[];
  theme: 'dark' | 'light';
  request: ApiRequest;
  active?: boolean;
  status?: string;
}

function countLabel(count: number, noun: string) {
  return count ? `${count} ${noun}${count === 1 ? '' : 's'}` : '';
}

function Chevron() {
  return <span className="t-acc-chevron" aria-hidden="true">
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round"><path d="M4 6L8 10L12 6" /></svg>
  </span>;
}

function ToolIcon({ preview }: { preview: ToolPreview }) {
  const group = preview.kind === 'results' ? preview.group : preview.kind === 'summary' ? preview.format || 'list' : preview.kind;
  const icon = group === 'search' ? 'search' : group === 'presentation' || group === 'slides' ? 'presentation'
    : ['terminal', 'repos', 'pulls', 'branches', 'git', 'code-search'].includes(group) ? 'code'
    : group === 'websites' || group === 'browser-tabs' ? 'browser'
    : ['media-assets', 'streams', 'editor', 'video-frames', 'revisions'].includes(group)
      || /(?:video|motion|timeline|storyboard|footage|reference|studio_shot|render_proof)/.test(group) ? 'film'
    : group === 'sheet' || group === 'sheets' ? 'chart' : group === 'image' || group === 'images' ? 'design'
    : group.startsWith('mail') ? 'send' : group === 'deployments' ? 'rocket' : group === 'projects' ? 'case'
    : group === 'written-files' ? 'pencil' : group === 'read-files' || group === 'vault' ? 'book' : 'list';
  return <span className="reasoning-tool-icon" data-tool-icon={icon} aria-hidden="true"><HomeIcon name={icon} /></span>;
}

function ToolDetails({ name, preview, request }: { name: string; preview: ToolPreview; request: ApiRequest }) {
  const id = useId();
  const [state, setState] = useState<'initial' | 'open' | 'closed'>('initial');
  const open = state === 'open';
  if (preview.kind === 'summary' && !preview.summary && !preview.lines.length && !preview.link
    && !preview.tables?.length) {
    return <div className="reasoning-tool">
      <div className="reasoning-tool-row"><ToolIcon preview={preview} /><strong>{name}</strong></div>
    </div>;
  }
  return <div className="reasoning-tool t-acc" data-open={open}>
    <button type="button" className="reasoning-tool-row t-acc-head" aria-expanded={open} aria-controls={id}
      onClick={() => setState(open ? 'closed' : 'open')}>
      <ToolIcon preview={preview} /><strong>{name}</strong>
      {preview.kind === 'search' && <small>{countLabel(preview.links.length, 'source')}</small>}
      <Chevron />
    </button>
    <div className="t-acc-panel" id={id} inert={!open} aria-hidden={!open}>
      <div className="t-acc-panel-inner">
        {state !== 'initial' && <div className="reasoning-text reasoning-preview" tabIndex={0} role="region" aria-label={`${name} preview`}>
          <ToolResultPreview preview={preview} request={request} />
        </div>}
      </div>
    </div>
  </div>;
}

function Terminal({ entry, active }: { entry: Extract<ActivityEntry, { kind: 'terminal' }>; active: boolean }) {
  const output = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const element = output.current;
    if (element && follow.current) element.scrollTop = element.scrollHeight;
  }, [entry.text]);
  return <div className="terminal-result">
    <div className="reasoning-tool-status" data-state={entry.exit === undefined ? 'Working' : entry.exit === 0 ? 'Completed' : 'Failed'}>Terminal · {entry.exit === undefined ? (active ? 'Running' : 'Started') : `Exit ${entry.exit}`}</div>
    <pre className="reasoning-text" ref={output} tabIndex={0} role="region" aria-label="Terminal output"
      onScroll={({ currentTarget: node }) => { follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 8; }}>
      {`$ ${entry.command}\n${entry.text}`}
    </pre>
  </div>;
}

function ActivityList({ rows, active, request, browserFrames }: {
  rows: ActivityRow[]; active: boolean; request: ApiRequest; browserFrames?: readonly BrowserSnapshot[];
}) {
  return <div className="reasoning-entries">
    {rows.map(entry => {
      if (entry.kind === 'worker') {
        const state = entry.status === 'Working' && !active ? 'Interrupted' : entry.status;
        const role = specialistRole(entry.owner);
        return <details className="reasoning-tool activity-worker" key={entry.scope} data-specialist={role} data-state={state}>
          <summary className="reasoning-tool-row">
            {role ? <>
              <Specialist role={role} />
              <small>{state === 'Working' && entry.action || state}</small>
              <span className="specialist-indicator" aria-hidden="true"><i /></span>
            </> : <>
              <HomeIcon name="chip" /><strong>{entry.owner.replaceAll('_', ' ')}</strong>
              <small className="reasoning-tool-status" data-state={state}>{state}</small>
            </>}
            <Chevron />
          </summary>
          {entry.task && <div className="reasoning-text">{entry.task}</div>}
          <ActivityList rows={entry.children} active={state === 'Working'} request={request} />
          {entry.report ? <div className="reasoning-text">{entry.report}</div>
            : !entry.children.length && <div className="reasoning-text">{state === 'Completed' ? 'Task completed.' : state}</div>}
        </details>;
      }
      if (entry.kind === 'commands') return <details className="reasoning-tool" key={entry.key}>
        <summary className="reasoning-tool-row"><HomeIcon name="code" /><strong>Terminal · {countLabel(entry.commands.length, 'command')}</strong><Chevron /></summary>
        {entry.commands.map(command => <Terminal key={command.execution} entry={command} active={active} />)}
      </details>;
      if (entry.kind === 'tool') {
        const name = resultLabel(entry.name, entry.preview);
        return <ToolDetails key={entry.key} name={name} preview={entry.preview} request={request} />;
      }
      return <div className="reasoning-thought" key={entry.key}>
        <div className="reasoning-thought-header">
          {entry.kind === 'reasoning' ? <><HomeIcon name="brain" /> Deep reasoning</> : entry.owner.replaceAll('_', ' ')}
        </div>
        <div className="reasoning-text" tabIndex={0} role="region" aria-label={entry.kind === 'reasoning' ? 'Deep reasoning text' : 'Agent log'}>{entry.text}</div>
      </div>;
    })}
    {!!browserFrames?.length && <BrowserActivity frames={browserFrames} />}
  </div>;
}

export const ReasoningDisclosure = memo(function ReasoningDisclosure({ entries, browserFrames, theme, request, active = false, status }: Props) {
  const [open, setOpen] = useState(false);
  const motionPaused = useMotionPaused(active);
  const { rows, thoughts, agents, tools } = visibleActivity(entries);
  const hasBrowser = active && !!browserFrames?.length;
  const hasEntries = rows.length > 0 || hasBrowser;
  if (!hasEntries && !active) return null;
  const counts = [countLabel(thoughts, 'thought'), countLabel(agents, 'agent'), countLabel(tools + Number(hasBrowser), 'tool')].filter(Boolean);

  return (
    <details className="reasoning-disclosure" data-theme={theme} onToggle={event => setOpen(event.currentTarget.open)}>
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
      <ActivityList rows={rows} active={active} request={request} browserFrames={open && hasBrowser ? browserFrames : undefined} />
    </details>
  );
});
