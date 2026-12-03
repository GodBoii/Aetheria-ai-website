import { useEffect, useRef, type PointerEvent } from 'react';
import type { Plan } from '../onboarding/model';
import { HomeIcon } from '../home/HomeIcon';
import { attachmentIcons } from '../home/solid-icons';
import { MetalFx } from 'metal-fx';
import { useMotionPaused } from '../useMotionPaused';
import './plans.css';

const details = {
  free: { badge: 'Starter', copy: 'A quiet base for account setup, trials, and lighter everyday tasks.',
    features: ['Essential AI workflows', 'Daily usage refresh'] },
  pro: { badge: 'Recommended', copy: 'Built for steady coding, research, and deeper daily work.',
    features: ['100× Core capacity', 'Monthly usage window'] },
  elite: { badge: 'Creative studio', copy: 'For high-volume automation, agent work, and native media generation.',
    features: ['10× Pro capacity', 'High-volume workflows', 'Image generation for visual assets', 'Video generation for motion drafts'] },
};
const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

interface Props {
  theme: 'dark' | 'light';
  plans: Plan[];
  summary: Record<string, unknown>;
  message: string;
  onClose: () => void;
  onSelect: (plan: 'pro' | 'elite') => Promise<void>;
}

function tiltCard(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const card = event.currentTarget;
  const bounds = card.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width;
  const y = (event.clientY - bounds.top) / bounds.height;
  card.style.setProperty('--rx', (0.5 - y) * 5 + 'deg');
  card.style.setProperty('--ry', (x - 0.5) * 5 + 'deg');
}
export function PlansDialog({ theme, plans, summary, message, onClose, onSelect }: Props) {
  const paused = useMotionPaused();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  function close() {
    dialog.current?.close();
    onClose();
  }
  const canChange = (summary.plan_type === 'pro' || summary.plan_type === 'elite')
    && (summary.subscription_status === 'active' || summary.subscription_status === 'authenticated');
  const unavailable = summary.can_create_subscription !== true && !canChange;

  return <dialog className="billing-window" ref={dialog} aria-labelledby="billing-title"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <header className="billing-header">
      <div className="billing-kicker">Plans &amp; billing</div>
      <h2 id="billing-title">Choose the workspace that fits your output.</h2>
      <p>Usage, automation, and creative generation scale together. Start light, then move up when the work gets heavier.</p>
      <button type="button" className="billing-close" aria-label="Close Manage Plans" onClick={close}><HomeIcon name="close" /></button>
    </header>
    {message && <p role="alert">{message}</p>}
    <div className="billing-grid">
      {plans.map(({ type, name, price, allowance }) => {
        const current = type === summary.plan_type;
        const { badge, copy, features } = details[type];
        let action = 'Upgrade to ' + name;
        if (current) action = summary.subscription_status === 'created' ? 'Pending confirmation' : 'Current plan';
        else if (type === 'free') action = 'Included';
        else if (unavailable) action = 'Subscription unavailable';
        else if (type === 'pro' && canChange) action = 'Move to Pro at renewal';
        return <article key={type} className="billing-card" data-tier={type} aria-label={name} onPointerMove={tiltCard}
          onPointerLeave={event => { event.currentTarget.style.removeProperty('--rx'); event.currentTarget.style.removeProperty('--ry'); }}>
          <span className="billing-badge">{type !== 'free' && <span aria-hidden="true">{type === 'pro' ? 'ϟ' : '◆'}</span>}{badge}</span>
          <h3>{name}</h3>
          <div className="billing-price"><sup>₹</sup>{money.format(price)}<small>/month</small></div>
          <p>{copy}</p>
          <ul>{features.map(feature => <li key={feature}><HomeIcon name="check" />{feature}</li>)}</ul>
          {type === 'elite' && <div className="billing-media">{(['image', 'video'] as const).map(media =>
            <span key={media}><svg aria-hidden="true" viewBox={attachmentIcons[media].viewBox} fill="currentColor"><path d={attachmentIcons[media].path} /></svg>{media}</span>)}</div>}
          <div className="billing-limit"><small>Included usage</small><strong>{allowance}</strong></div>
          {type === 'pro' && !current && !unavailable ? <MetalFx className="billing-metal" variant="button" preset="gold" theme={theme} paused={paused} strength={0.82} borderRadius={10}>
            <button type="button" onClick={() => void onSelect(type)}>{action}</button>
          </MetalFx> : <button type="button" disabled={current || type === 'free' || unavailable}
            onClick={() => { if (type !== 'free') void onSelect(type); }}>{action}</button>}
        </article>;
      })}
    </div>
    <footer><HomeIcon name="check" /> Your usage and renewal window update after secure payment verification.</footer>
  </dialog>;
}
