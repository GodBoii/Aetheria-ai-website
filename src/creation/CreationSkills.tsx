import { useEffect, useId, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { HomeIcon } from '../home/HomeIcon';
import { readCreationSkills } from './creation-data';

export function CreationSkills({ request, conversationId, onClose }: {
  request: ApiRequest;
  conversationId: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const lifetime = useRef<AbortController>(null);
  const [catalog, setCatalog] = useState<ReturnType<typeof readCreationSkills>>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const [custom, setCustom] = useState(false);
  const path = '/api/creation/skills/' + encodeURIComponent(conversationId);

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setError('');
    void request(path, { signal: controller.signal }).then(readCreationSkills).then(result => {
      if (!controller.signal.aborted) setCatalog(result);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load video skills.');
    });
    return () => controller.abort();
  }, [path, request, retry]);

  async function save(method: 'POST' | 'PUT', body: object) {
    const signal = lifetime.current?.signal;
    setSaving(true);
    setError('');
    try {
      const result = readCreationSkills(await request(path, { method, body, signal }));
      if (signal?.aborted) return;
      setCatalog(result);
      setCustom(false);
    } catch (error) {
      if (!signal?.aborted) setError(error instanceof Error ? error.message : 'Could not save the video skill.');
    } finally {
      if (!signal?.aborted) setSaving(false);
    }
  }

  const selected = catalog?.skills.find(skill => skill.id === catalog.selected);
  return <dialog ref={dialog} className="conversation-dialog creation-skills" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <header>
      <h2 id={heading}>Video skills</h2>
      <button type="button" aria-label="Close video skills" disabled={saving} onClick={onClose}><HomeIcon name="close" /></button>
    </header>
    {error && <p role="alert">{error}</p>}
    {!catalog && (error ? <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button>
      : <p role="status">Loading video skills…</p>)}
    {catalog && <>
      <label className="creation-field">Skill for this conversation
        <select value={catalog.selected} disabled={saving || custom} onChange={event => {
          void save('PUT', { selected: event.currentTarget.value });
        }}>
          <option value="">Automatic</option>
          {catalog.skills.map(skill => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
        </select>
      </label>
      {saving && <p role="status">Saving skill…</p>}
      {selected && !custom && <details><summary>View instructions</summary><pre>{selected.instructions}</pre></details>}
      {custom ? <form onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void save('POST', { name: fields.get('name'), instructions: fields.get('instructions') });
      }}>
        <label className="creation-field">Name<input name="name" required maxLength={80} /></label>
        <label className="creation-field">Instructions<textarea name="instructions" rows={5} required maxLength={16000} /></label>
        <div className="creation-actions">
          <button type="button" disabled={saving} onClick={() => setCustom(false)}>Cancel</button>
          <button type="submit" disabled={saving}>Save and apply</button>
        </div>
      </form> : <button type="button" disabled={saving} onClick={() => setCustom(true)}>New skill</button>}
    </>}
  </dialog>;
}
