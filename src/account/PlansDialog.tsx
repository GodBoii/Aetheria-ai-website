import { useEffect, useRef, type PointerEvent } from 'react';
import { billingNotice, canCheckout, type PaidPlan, type Plan } from '../onboarding/model';
import { HomeIcon } from '../home/HomeIcon';
import { attachmentIcons } from '../home/solid-icons';
import { MetalFx } from 'metal-fx';
import { useMotionPaused } from '../useMotionPaused';
import './plans.css';

const details = {
  free: { badge: 'Starter', copy: 'A quiet base for account setup, trials, and lighter everyday tasks.',
    features: ['Essential AI workflows', 'Daily usage refresh'] },
  pro: { badge: 'Recommended', copy: 'Built for steady coding, research, and deeper daily work.',
    features: ['Higher token allowance', 'Monthly usage window'] },
  elite: { badge: 'Creative studio', copy: 'For high-volume automation, agent work, and native media generation.',
    features: ['10× Pro capacity', 'High-volume workflows', 'Image generation for visual assets', 'Video generation for motion drafts'] },
  max: { badge: 'Annual', copy: 'For sustained, high-volume work throughout the year.',
    features: ['Annual billing', 'Monthly token refresh', 'High-volume workflows'] },
};
const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

interface Props {
  theme: 'dark' | 'light';
  plans: Plan[];
  summary: Record<string, unknown>;
  message: string;
  onClose: () => void;
  onSelect: (plan: PaidPlan) => Promise<void>;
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
  const notice = billingNotice(summary);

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
      <p>{summary.billing_mode === 'test' && 'Test mode · '}{notice || 'Compare prices and included usage.'}</p>
      <button type="button" className="billing-close" aria-label="Close Manage Plans" onClick={close}><HomeIcon name="close" /></button>
    </header>
    {message && <p role="alert">{message}</p>}
    <div className="billing-grid">
      {plans.map(({ type, name, price, interval, available, allowance }) => {
        const current = type === summary.plan_type;
        const { badge, copy, features } = details[type];
        const unavailable = !available || !canCheckout(summary);
        let action = 'Upgrade to ' + name;
        if (current) action = 'Current plan';
        else if (type === 'free') action = 'Included';
        else if (!available) action = 'Unavailable';
        else if (unavailable) action = summary.cancel_at_cycle_end ? 'Available after expiry' : 'Manage in Account';
        else if (summary.subscription_status === 'created') action = 'Continue with ' + name;
        return <article key={type} className="billing-card" data-tier={type} aria-label={name} onPointerMove={tiltCard}
          onPointerLeave={event => { event.currentTarget.style.removeProperty('--rx'); event.currentTarget.style.removeProperty('--ry'); }}>
          <span className="billing-badge">{type !== 'free' && <span aria-hidden="true">{type === 'pro' ? 'ϟ' : '◆'}</span>}{badge}</span>
          <h3>{name}</h3>
          <div className="billing-price"><sup>₹</sup>{money.format(price)}<small>/{interval}</small></div>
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
