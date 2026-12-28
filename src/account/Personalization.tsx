import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ApiRequest } from '../account-api';
import { goals, parseSetup, responseStyles, workspaces, type OnboardingPreferences } from '../onboarding/model';

interface Props {
  preferences: OnboardingPreferences;
  request: ApiRequest;
  onSaved: (preferences: OnboardingPreferences) => void;
}

export function Personalization({ preferences, request, onSaved }: Props) {
  const [draft, setDraft] = useState(preferences);
  const previous = useRef(preferences);
  useEffect(() => {
    const saved = previous.current;
    previous.current = preferences;
    setDraft(current => current === saved ? preferences : current);
  }, [preferences]);
  const [status, setStatus] = useState<{ kind: 'idle' | 'saving' | 'saved' | 'error'; message?: string }>({ kind: 'idle' });
  const pending = useRef<AbortController>(null);
  const dirty = draft.start !== preferences.start || draft.responseStyle !== preferences.responseStyle
    || draft.goals.length !== preferences.goals.length || !draft.goals.every(goal => preferences.goals.includes(goal));

  useEffect(() => () => pending.current?.abort(), []);

  function changeDraft(changes: Partial<OnboardingPreferences>) {
    setDraft(current => ({ ...current, ...changes }));
    setStatus({ kind: 'idle' });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setStatus({ kind: 'saving' });
    try {
      const setup = parseSetup(await request('/api/onboarding', {
        method: 'POST',
        body: { action: 'preferences', preferences: draft },
        signal: controller.signal,
      }));
      if (controller.signal.aborted) return;
      setDraft(setup.preferences);
      onSaved(setup.preferences);
      setStatus({ kind: 'saved', message: 'Preferences saved.' });
    } catch (error) {
      if (!controller.signal.aborted) setStatus({ kind: 'error', message: error instanceof Error ? error.message : 'Could not save preferences.' });
    } finally {
      pending.current = null;
    }
  }

  return (
    <section aria-labelledby="account-personalization-title">
      <h3 id="account-personalization-title" className="account-heading">Personalization</h3>
      <p className="account-intro">Set your goals, startup workspace, and response style.</p>
      <form className="account-preferences" onSubmit={event => void save(event)}>
        <fieldset className="account-goals" disabled={status.kind === 'saving'}>
          <legend>Goals</legend>
          <div className="account-choice-grid">
            {goals.map(goal => (
              <label key={goal.value}>
                <span>{goal.title}</span>
                <input type="checkbox" role="switch" className="account-switch" checked={draft.goals.includes(goal.value)}
                  onChange={event => changeDraft({ goals: event.target.checked
                    ? [...draft.goals, goal.value] : draft.goals.filter(value => value !== goal.value) })} />
              </label>
            ))}
          </div>
        </fieldset>
        <label className="account-setting-row">
          <span><strong>Start in</strong><small>The workspace that opens when you launch Aetheria.</small></span>
          <select disabled={status.kind === 'saving'} value={draft.start} onChange={event => {
            const choice = workspaces.find(item => item.value === event.target.value);
            if (choice) changeDraft({ start: choice.value });
          }}>
            {workspaces.map(choice => <option key={choice.value} value={choice.value}>{choice.title}</option>)}
          </select>
        </label>
        <label className="account-setting-row">
          <span><strong>Response style</strong><small>The default tone and level of detail for new replies.</small></span>
          <select disabled={status.kind === 'saving'} value={draft.responseStyle} onChange={event => {
            const choice = responseStyles.find(item => item.value === event.target.value);
            if (choice) changeDraft({ responseStyle: choice.value });
          }}>
            {responseStyles.map(choice => <option key={choice.value} value={choice.value}>{choice.title}</option>)}
          </select>
        </label>
        <div className="account-preferences-footer">
          <span className={status.kind === 'error' ? 'account-error' : undefined} role="status">{status.message}</span>
          <button type="submit" className="account-primary" disabled={!dirty || status.kind === 'saving'}>
            {status.kind === 'saving' ? 'Saving…' : 'Save preferences'}
          </button>
        </div>
      </form>
    </section>
  );
}
