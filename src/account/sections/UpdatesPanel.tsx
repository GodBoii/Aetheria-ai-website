import { useRef, useState } from 'react';

const releasesUrl = 'https://github.com/GodBoii/AI-OS-website/releases/latest';

type UpdateState = {
  kind: 'idle' | 'checking' | 'current' | 'unsupported' | 'error';
} | {
  kind: 'available' | 'applying';
  registration: ServiceWorkerRegistration;
};

const labels = {
  idle: ['Software updates', 'Check whether a newer version of the web app is available.'],
  checking: ['Checking for updates…', 'Contacting the release server.'],
  current: ['You’re up to date', 'You’re running the latest version of the web app.'],
  unsupported: ['Updates load with the page', 'This browser has no installed web app. Reload to get the newest version.'],
  available: ['Update available', 'Reload Aetheria to open the new version.'],
  applying: ['Preparing the update…', 'Aetheria will reload when the new version is ready.'],
  error: ['Update check failed', 'Could not confirm the update. Check your connection and try again.'],
};

function activateUpdate(registration: ServiceWorkerRegistration) {
  const worker = registration.waiting ?? registration.installing;
  if (!worker) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      worker.removeEventListener('statechange', checkState);
      reject(new Error('Update did not finish in time.'));
    }, 12_000);

    function checkState() {
      if (worker?.state === 'installed') {
        worker.postMessage({ type: 'SKIP_WAITING' });
      } else if (worker?.state === 'activated' || worker?.state === 'redundant') {
        window.clearTimeout(timeout);
        worker.removeEventListener('statechange', checkState);
        if (worker.state === 'activated') resolve();
        else reject(new Error('Update was not installed.'));
      }
    }

    worker.addEventListener('statechange', checkState);
    checkState();
  });
}

function UpdateIcon({ state }: { state: UpdateState['kind'] }) {
  const path = state === 'error'
    ? 'M12 8v4m0 4h.01M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z'
    : state === 'available'
      ? 'M12 7v10m-4-4 4 4 4-4m-4-11a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z'
      : 'm7.5 12 3 3 6-6M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z';
  return <svg className="account-update-icon" data-status={state} viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>;
}

export function UpdatesPanel({ version, active }: { version: string; active: boolean }) {
  const [status, setStatus] = useState<UpdateState>({ kind: 'idle' });
  const [checkedAt, setCheckedAt] = useState<Date>();
  const operation = useRef(false);
  const busy = status.kind === 'checking' || status.kind === 'applying';
  const [title, summary] = labels[status.kind];

  async function check() {
    if (operation.current) return;
    operation.current = true;
    setStatus({ kind: 'checking' });

    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      if (!registration?.active) {
        setStatus({ kind: 'unsupported' });
        return;
      }
      const previousWorker = registration.active;
      if (!registration.waiting && !registration.installing) await registration.update();
      const available = registration.waiting || registration.installing || registration.active !== previousWorker;
      setStatus(available ? { kind: 'available', registration } : { kind: 'current' });
    } catch {
      setStatus({ kind: 'error' });
    } finally {
      setCheckedAt(new Date());
      operation.current = false;
    }
  }

  async function applyUpdate() {
    if (operation.current || status.kind !== 'available') return;
    operation.current = true;
    const { registration } = status;
    setStatus({ kind: 'applying', registration });
    try {
      await activateUpdate(registration);
      window.location.reload();
    } catch {
      setStatus({ kind: 'error' });
    } finally {
      operation.current = false;
    }
  }

  return (
    <section aria-labelledby="account-updates-heading" hidden={!active}>
      <h3 className="account-section-heading" id="account-updates-heading">Software Updates</h3>
      <div className="account-updates">
        <div className="account-update-card" aria-live="polite">
          <UpdateIcon state={status.kind} />
          <div>
            <h4>{title}</h4>
            <p>{summary}</p>
            <dl>
              <div><dt>Current version</dt><dd>{version}</dd></div>
              <div><dt>Last checked</dt><dd>{checkedAt ? <time dateTime={checkedAt.toISOString()}>{checkedAt.toLocaleString()}</time> : 'Never'}</dd></div>
            </dl>
          </div>
        </div>
        <div className="account-update-actions">
          <button type="button" className="account-section-action" disabled={busy} onClick={() => void check()}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5m11-.1A8 8 0 0 0 6.2 6.1M4 12.1a8 8 0 0 0 13.8 5.8" /></svg>
            {status.kind === 'checking' ? 'Checking…' : 'Check for Updates'}
          </button>
          {status.kind === 'available' && (
            <button type="button" className="account-section-action account-section-primary" onClick={() => void applyUpdate()}>
              Apply update
            </button>
          )}
          {status.kind === 'unsupported' && (
            <button type="button" className="account-section-action account-section-primary" onClick={() => window.location.reload()}>
              Reload Aetheria
            </button>
          )}
        </div>
        <div className="account-update-releases">
          <a href={releasesUrl} target="_blank" rel="noopener noreferrer">Desktop releases <span aria-hidden="true">↗</span></a>
        </div>
      </div>
    </section>
  );
}
