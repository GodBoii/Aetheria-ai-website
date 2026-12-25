import { useEffect, useRef, useState } from 'react';
import { TourSettings } from '../tours/ProductTours';
import type { ApiRequest } from '../account-api';
import { startCheckout } from '../onboarding/checkout';
import { Invoices } from './Invoices';
import { billingNotice, isRecord, parsePlans, parseSubscription, type PaidPlan } from '../onboarding/model';
import { HomeIcon } from '../home/HomeIcon';

import { PlansDialog } from './PlansDialog';

type AsyncValue<T> = { kind: 'loading' } | { kind: 'ready'; data: T } | { kind: 'error'; message: string };
const counts = new Intl.NumberFormat();
const periodChoices = [7, 14, 30, 90];

function payloadError(value: unknown, fallback: string) {
  return value instanceof Error ? value.message : fallback;
}

function tokenCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function displayValue(value: unknown) {
  return typeof value === 'string' && value ? value : '—';
}

function dayRows(payload: unknown, days: number) {
  if (!isRecord(payload) || !Array.isArray(payload.rows)) throw new Error('Daily usage is unavailable.');
  const usedByDay = new Map<string, { input: number; output: number; tokens: number }>();
  const today = new Date();
  for (const row of payload.rows) {
    if (!isRecord(row) || typeof row.day_key !== 'string') continue;
    const key = row.day_key.replace(/^"|"$/g, '');
    const day = usedByDay.get(key) ?? { tokens: 0, input: 0, output: 0 };
    const input = tokenCount(row.input_tokens);
    const output = tokenCount(row.output_tokens);
    day.input += input;
    day.output += output;
    day.tokens += tokenCount(row.total_tokens) || input + output;
    usedByDay.set(key, day);
  }
  return Array.from({ length: days }, (_, index) => {
    const key = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + index + 1 - days)).toISOString().slice(0, 10);
    return { day: key, ...(usedByDay.get(key) ?? { tokens: 0, input: 0, output: 0 }) };
  });
}

function UsageChart({ request, revision }: { request: ApiRequest; revision: number }) {
  const [metric, setMetric] = useState<'tokens' | 'input' | 'output'>('tokens');
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<AsyncValue<ReturnType<typeof dayRows>>>({ kind: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setRows({ kind: 'loading' });
    void request(`/api/usage/daily?limit=${days}`, { signal }).then(value => {
      if (!signal.aborted) setRows({ kind: 'ready', data: dayRows(value, days) });
    }).catch(error => {
      if (!signal.aborted) setRows({ kind: 'error', message: payloadError(error, 'Could not load daily usage.') });
    });
    return () => controller.abort();
  }, [request, days, revision]);

  const peak = rows.kind === 'ready' ? Math.max(0, ...rows.data.map(day => day[metric])) : 0;
  const total = rows.kind === 'ready' ? rows.data.reduce((sum, day) => sum + day[metric], 0) : 0;
  return (
    <div className="account-usage-chart">
      <div className="account-periods" role="group" aria-label="Usage period">
        {periodChoices.map(period => (
          <button type="button" key={period} aria-pressed={days === period} onClick={() => setDays(period)}>{period}D</button>
        ))}
      </div>
      {rows.kind === 'loading' && <p role="status">Loading daily usage…</p>}
      {rows.kind === 'error' && <p className="account-error" role="alert">{rows.message}</p>}
      {rows.kind === 'ready' && (
        <>
          <div className="account-periods" role="group" aria-label="Token series">
            {(['tokens', 'input', 'output'] as const).map(key => <button type="button" key={key}
              aria-pressed={key === metric} onClick={() => setMetric(key)}>
              {key === 'tokens' ? 'Total' : key === 'input' ? 'Input' : 'Output'}
            </button>)}
          </div>
          <div className="account-bars" role="img" aria-label={`Daily ${metric} usage over ${days} days, total ${counts.format(total)} tokens`}>
            {rows.data.map(({ day, [metric]: tokens }) => <span key={day} title={`${day} · ${counts.format(tokens)} tokens`}
              style={{ height: `${Math.max(1, tokens / Math.max(1, peak) * 100)}%` }} />)}
          </div>
          <dl className="account-stats">
            <div><dt>Avg Daily</dt><dd>{counts.format(Math.round(total / days))}</dd></div>
            <div><dt>Peak</dt><dd>{counts.format(peak)}</dd></div>
            <div><dt>Total</dt><dd>{counts.format(total)}</dd></div>
          </dl>
          <details>
            <summary>View daily numbers</summary>
            <table>
              <thead><tr><th scope="col">Date (UTC)</th><th scope="col">Tokens</th></tr></thead>
              <tbody>{rows.data.map(({ day, [metric]: tokens }) => <tr key={day}><td>{day}</td><td>{counts.format(tokens)}</td></tr>)}</tbody>
            </table>
          </details>
        </>
      )}
    </div>
  );
}

interface Props {
  theme: 'dark' | 'light';
  user: { name: string; email?: string; avatarUrl?: string | null };
  request: ApiRequest;
  onSignOut: () => Promise<void>;
  onPaymentActive: (active: boolean) => void;
}

export function AccountOverview({ theme, user, request, onSignOut, onPaymentActive }: Props) {
  const [stats, setStats] = useState<AsyncValue<Record<string, unknown>>>({ kind: 'loading' });
  const [revision, setRevision] = useState(0);
  const [graph, setGraph] = useState(false);
  const [showPlans, setShowPlans] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const managePlans = useRef<HTMLButtonElement>(null);
  const checkout = useRef<AbortController>(null);

  function refresh() { setRevision(previous => previous + 1); }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStats({ kind: 'loading' });
    void request('/api/subscription/status', { signal }).then(value => {
      if (signal.aborted) return;
      if (!isRecord(value) || !isRecord(value.summary)) throw new Error('Account usage is unavailable.');
      setStats({ kind: 'ready', data: value.summary });
    }).catch(error => {
      if (!signal.aborted) setStats({ kind: 'error', message: payloadError(error, 'Could not load your account usage.') });
    });
    return () => controller.abort();
  }, [request, revision]);
  useEffect(() => () => checkout.current?.abort(), []);

  async function manageBilling(action: 'cancel' | 'cleanup' | 'refresh') {
    if (checkout.current || !subscriptionId) return;
    if (action === 'cancel' && !window.confirm('Stop automatic renewal? Your plan stays available until the paid period ends.')) return;
    if (action === 'cleanup' && !window.confirm('Discard this unpaid checkout so you can choose another plan?')) return;
    const controller = new AbortController();
    const { signal } = controller;
    checkout.current = controller;
    setBusy(true);
    setMessage('');
    setInvoiceId(null);
    try {
      if (action !== 'refresh') {
        const result = await request('/api/subscription/' + action, {
          method: 'POST', body: { subscription_id: subscriptionId, cancel_at_cycle_end: action === 'cancel' }, signal,
        });
        if (action === 'cleanup' && isRecord(result) && result.cleaned === false) {
          setMessage('Checkout was not discarded. Check the updated billing status.');
        }
      }
      const result = parseSubscription(await request('/api/subscription/status?refresh=true', { signal }));
      if (!signal.aborted) setStats({ kind: 'ready', data: result.summary });
    } catch (error) {
      if (!signal.aborted) setMessage(payloadError(error, 'Refresh billing to check your subscription.'));
    } finally {
      checkout.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  async function choosePlan(plan: PaidPlan) {
    if (checkout.current) return;
    const controller = new AbortController();
    checkout.current = controller;
    setBusy(true);
    setMessage('');
    onPaymentActive(true);
    try {
      const subscription = await startCheckout({ plan, request, signal: controller.signal, user });
      if (controller.signal.aborted) return;
      if (subscription) {
        setShowPlans(false);
        setMessage('Subscription updated.');
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(payloadError(error, 'Could not complete checkout.'));
    } finally {
      checkout.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        onPaymentActive(false);
        refresh();
      }
    }
  }

  async function logout() {
    if (!window.confirm('Are you sure you want to log out?')) return;
    setBusy(true);
    try { await onSignOut(); }
    catch (error) {
      setMessage(payloadError(error, 'Could not sign out.'));
      setBusy(false);
    }
  }

  const summary = stats.kind === 'ready' ? stats.data : null;
  const lifetime = summary && isRecord(summary.lifetime_usage) ? summary.lifetime_usage : null;
  const plans = Array.isArray(summary?.plans) ? parsePlans(summary.plans) : [];
  const subscriptionId = typeof summary?.razorpay_subscription_id === 'string' ? summary.razorpay_subscription_id : null;
  const paidUntil = typeof summary?.billing_period_end === 'string' ? new Date(summary.billing_period_end) : null;
  const renewal = typeof summary?.current_period_end === 'string' ? new Date(summary.current_period_end) : null;

  return (
    <section>
      {showPlans && !busy && summary && <PlansDialog theme={theme} plans={plans} summary={summary} message={message}
        onSelect={choosePlan} onClose={() => { setShowPlans(false); managePlans.current?.focus({ preventScroll: true }); }} />}
      <h3 className="account-heading">Account</h3>
      <div className="account-identity">
        {user.avatarUrl && !avatarFailed
          ? <img src={user.avatarUrl} alt="" width="48" height="48" onError={() => setAvatarFailed(true)} />
          : <span className="account-avatar" aria-hidden="true">{user.name.trim().slice(0, 1).toUpperCase()}</span>}
        <div><strong>{user.name}</strong><small>{user.email}</small></div>
        <button type="button" className="account-icon" aria-label="Sign out" title="Sign out" disabled={busy} onClick={() => void logout()}>
          <HomeIcon name="login" />
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      <TourSettings />
      <div className="account-settings-card account-usage">
        <div className="account-card-header">
          <h4>Usage</h4>
          <button type="button" className="account-icon" aria-label="Toggle graph view" aria-pressed={graph} onClick={() => setGraph(!graph)}>
            <HomeIcon name="chart" />
          </button>
          <button type="button" className="account-button" disabled={busy} onClick={refresh}>Refresh</button>
        </div>
        {graph ? <UsageChart request={request} revision={revision} /> : (
          <div className="account-usage-totals">
            <span>Lifetime Usage</span>
            <strong>{lifetime ? counts.format(tokenCount(lifetime.total_tokens)) : '—'}</strong>
            <dl className="account-stats">
              <div><dt>Input</dt><dd>{lifetime ? counts.format(tokenCount(lifetime.input_tokens)) : '—'}</dd></div>
              <div><dt>Output</dt><dd>{lifetime ? counts.format(tokenCount(lifetime.output_tokens)) : '—'}</dd></div>
            </dl>
          </div>
        )}
        {stats.kind === 'loading' && <p role="status">Loading account usage…</p>}
        {stats.kind === 'error' && <p className="account-error" role="alert">{stats.message}</p>}
      </div>
      <div className="account-settings-card account-subscription">
        <div className="account-card-header">
          <div><h4>Subscription</h4><p>{summary ? [summary.plan_name, summary.limit_label].filter(Boolean).join(' · ') : 'Subscription details'}</p></div>
          <button type="button" className="account-button" ref={managePlans} disabled={busy || !plans.length} onClick={() => { setMessage(''); setShowPlans(true); }}>Manage Plans</button>
        </div>
        {summary && (
          <div className="account-plan-summary">
            <div><small>Current plan</small><strong>{displayValue(summary.plan_name)}</strong></div>
            <span>{displayValue(summary.status_label)}</span>
            <dl className="account-stats">
              <div><dt>Limit</dt><dd>{displayValue(summary.limit_label)}</dd></div>
              <div><dt>Remaining</dt><dd>{typeof summary.remaining_tokens === 'number' ? counts.format(summary.remaining_tokens) + ' tokens' : '—'}</dd></div>
              <div><dt>Usage resets</dt><dd>{renewal && Number.isFinite(renewal.getTime()) ? renewal.toLocaleString() : '—'}</dd></div>
              {paidUntil && Number.isFinite(paidUntil.getTime()) && <div>
                <dt>{summary.subscription_status === 'active' && !summary.cancel_at_cycle_end ? 'Renews' : 'Paid through'}</dt>
                <dd>{paidUntil.toLocaleDateString()}</dd>
              </div>}
            </dl>
            <progress aria-label="Plan usage" max={100} value={Math.min(100, tokenCount(summary.usage_percent))} />
            {isRecord(summary.usage) && typeof summary.limit_tokens === 'number' && <small className="account-usage-caption">
              {counts.format(tokenCount(summary.usage.total_tokens))} / {counts.format(summary.limit_tokens)} tokens used
            </small>}
          </div>
        )}
        {summary && subscriptionId && <div className="account-billing">
          <p role="status">{summary.billing_mode === 'test' && 'Test mode · '}{billingNotice(summary) || displayValue(summary.status_label)}</p>
          <div className="account-stats">
            <button className="account-button" disabled={busy} onClick={() => void manageBilling('refresh')}>Refresh billing</button>
            <button className="account-button" disabled={busy} aria-expanded={invoiceId === subscriptionId}
              onClick={() => setInvoiceId(invoiceId === subscriptionId ? null : subscriptionId)}>Invoices</button>
            {summary.subscription_status === 'created' && <button className="account-button" disabled={busy}
              onClick={() => void manageBilling('cleanup')}>Discard checkout</button>}
            {summary.subscription_status === 'active' && !summary.cancel_at_cycle_end && <button className="account-button" disabled={busy}
              onClick={() => void manageBilling('cancel')}>Stop renewal</button>}
          </div>
          {invoiceId === subscriptionId && <Invoices request={request} />}
        </div>}
      </div>
    </section>
  );
}
