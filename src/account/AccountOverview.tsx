import { useEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { startCheckout } from '../onboarding/checkout';
import { isRecord } from '../onboarding/model';
import { HomeIcon } from '../home/HomeIcon';

type AsyncValue<T> = { kind: 'loading' } | { kind: 'ready'; data: T } | { kind: 'error'; message: string };
const counts = new Intl.NumberFormat();
const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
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
  const usedByDay = new Map<string, number>();
  const today = new Date();
  for (const row of payload.rows) {
    if (!isRecord(row) || typeof row.day_key !== 'string') continue;
    const key = row.day_key.replace(/^"|"$/g, '');
    usedByDay.set(key, (usedByDay.get(key) ?? 0) + (tokenCount(row.total_tokens) || tokenCount(row.input_tokens) + tokenCount(row.output_tokens)));
  }
  return Array.from({ length: days }, (_, index) => {
    const key = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + index + 1 - days)).toISOString().slice(0, 10);
    return { day: key, tokens: usedByDay.get(key) ?? 0 };
  });
}

function UsageChart({ request, revision }: { request: ApiRequest; revision: number }) {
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

  const peak = rows.kind === 'ready' ? Math.max(0, ...rows.data.map(day => day.tokens)) : 0;
  const total = rows.kind === 'ready' ? rows.data.reduce((sum, day) => sum + day.tokens, 0) : 0;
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
          <div className="account-bars" role="img" aria-label={`Daily usage over ${days} days, total ${counts.format(total)} tokens`}>
            {rows.data.map(({ day, tokens }) => <span key={day} title={`${day} · ${counts.format(tokens)} tokens`}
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
              <tbody>{rows.data.map(({ day, tokens }) => <tr key={day}><td>{day}</td><td>{counts.format(tokens)}</td></tr>)}</tbody>
            </table>
          </details>
        </>
      )}
    </div>
  );
}

interface Props {
  user: { name: string; email?: string; avatarUrl?: string | null };
  request: ApiRequest;
  onSignOut: () => Promise<void>;
  onPaymentActive: (active: boolean) => void;
}

export function AccountOverview({ user, request, onSignOut, onPaymentActive }: Props) {
  const [stats, setStats] = useState<AsyncValue<Record<string, unknown>>>({ kind: 'loading' });
  const [revision, setRevision] = useState(0);
  const [graph, setGraph] = useState(false);
  const [showPlans, setShowPlans] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [avatarFailed, setAvatarFailed] = useState(false);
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

  async function choosePlan(plan: 'pro' | 'elite') {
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
      refresh();
    } catch (error) {
      if (!controller.signal.aborted) setMessage(payloadError(error, 'Could not complete checkout.'));
    } finally {
      checkout.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        onPaymentActive(false);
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
  const plans: unknown[] = Array.isArray(summary?.plans) ? summary.plans : [];
  const renewal = typeof summary?.current_period_end === 'string' ? new Date(summary.current_period_end) : null;

  if (showPlans && summary) return (
    <section>
      <button type="button" className="account-button" onClick={() => setShowPlans(false)}>Back to Account</button>
      <h3 className="account-heading">Manage Plans</h3>
      <div className="account-plan-grid">
        {plans.map(plan => {
          if (!isRecord(plan) || typeof plan.name !== 'string' || !['free', 'pro', 'elite'].includes(String(plan.type))) return null;
          const key = String(plan.type);
          const active = key === summary.plan_type;
          const isPaidChange = (summary.plan_type === 'pro' || summary.plan_type === 'elite')
            && (summary.subscription_status === 'active' || summary.subscription_status === 'authenticated');
          return (
            <section key={key} className="account-settings-card">
              <h4>{plan.name}</h4>
              <p>₹{money.format(tokenCount(plan.price_inr))} / month</p>
              <p>{displayValue(plan.token_limit_label)}</p>
              <button type="button" className="account-primary" disabled={busy || active || key === 'free'
                || (summary.can_create_subscription !== true && !isPaidChange)} onClick={() => {
                if (key === 'pro' || key === 'elite') void choosePlan(key);
              }}>{active ? 'Current Plan' : key === 'free' ? 'Included' : `Choose ${plan.name}`}</button>
            </section>
          );
        })}
      </div>
      {message && <p className="account-error" role="status">{message}</p>}
    </section>
  );

  return (
    <section>
      <h3 className="account-heading">Account</h3>
      <div className="account-settings-card account-local">
        <h4>Local</h4>
        <p><strong>Qwen2.5-Omni 3B</strong><br />4-bit MNN · Offline speech-to-speech</p>
        <span>Desktop app</span>
      </div>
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
      <div className="account-settings-card account-usage">
        <div className="account-card-header">
          <h4>Usage</h4>
          <button type="button" className="account-icon" aria-label="Toggle graph view" aria-pressed={graph} onClick={() => setGraph(!graph)}>
            <HomeIcon name="chart" />
          </button>
          <button type="button" className="account-button" onClick={refresh}>Refresh</button>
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
      <div className="account-settings-card">
        <div className="account-card-header">
          <div><h4>Subscription</h4><p>Track your plan and upgrade when you need more headroom.</p></div>
          <button type="button" className="account-button" disabled={!plans.length} onClick={() => setShowPlans(true)}>Manage Plans</button>
        </div>
        {summary && (
          <div className="account-plan-summary">
            <div><small>Current plan</small><strong>{displayValue(summary.plan_name)}</strong></div>
            <span>{displayValue(summary.status_label)}</span>
            <dl className="account-stats">
              <div><dt>Limit</dt><dd>{displayValue(summary.limit_label)}</dd></div>
              <div><dt>Remaining</dt><dd>{typeof summary.remaining_tokens === 'number' ? counts.format(summary.remaining_tokens) : '—'}</dd></div>
              <div><dt>Reset / renewal</dt><dd>{renewal && Number.isFinite(renewal.getTime()) ? renewal.toLocaleString() : '—'}</dd></div>
            </dl>
            <progress aria-label="Plan usage" max={100} value={Math.min(100, tokenCount(summary.usage_percent))} />
          </div>
        )}
      </div>
    </section>
  );
}
