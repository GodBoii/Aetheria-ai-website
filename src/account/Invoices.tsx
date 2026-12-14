import { useEffect, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function parseInvoices(value: unknown) {
  if (!isRecord(value) || !Array.isArray(value.invoices)) throw new Error('Missing invoices');
  return value.invoices.map((row: unknown) => {
    if (!isRecord(row) || typeof row.id !== 'string' || typeof row.status !== 'string'
        || typeof row.created_at !== 'number' || !Number.isSafeInteger(row.created_at)
        || row.currency !== 'INR' || typeof row.amount !== 'number' || !Number.isSafeInteger(row.amount)) {
      throw new Error('Invalid invoice');
    }
    const url = typeof row.short_url === 'string' && /^https:\/\/(?:rzp\.io|(?:[a-z0-9-]+\.)*razorpay\.com)\//i.test(row.short_url)
      ? row.short_url : null;
    return { id: row.id, date: new Date(row.created_at * 1000).toLocaleDateString(),
      amount: money.format(row.amount / 100), status: row.status, url };
  });
}

export function Invoices({ request }: { request: ApiRequest }) {
  const [rows, setRows] = useState<ReturnType<typeof parseInvoices> | 'error' | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void request('/api/subscription/invoices', { signal }).then(parseInvoices).then(invoices => {
      if (!signal.aborted) setRows(invoices);
    }).catch(() => { if (!signal.aborted) setRows('error'); });
    return () => controller.abort();
  }, [request]);

  if (rows === 'error') return <p role="alert">Could not load invoices. Reopen invoices to retry.</p>;
  if (!rows?.length) return <p role="status">{rows ? 'No invoices yet.' : 'Loading invoices…'}</p>;
  return <ul aria-label="Invoices">{rows.map(row => <li key={row.id}>
    {row.date} · {row.amount} · {row.status}{' '}
    {row.url && <a href={row.url} target="_blank" rel="noopener noreferrer">View invoice</a>}
  </li>)}</ul>;
}
