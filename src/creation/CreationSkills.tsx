import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { HomeIcon } from '../home/HomeIcon';
import { readCreationSkills } from './creation-data';
import { MessageMarkdown } from '../workspace/MessageMarkdown';

type Catalog = ReturnType<typeof readCreationSkills>;
type Skill = Catalog['skills'][number];
type View = { kind: 'list' } | { kind: 'detail'; skill: Skill } | { kind: 'new' };
const automatic: Skill = { id: '', name: 'Automatic', instructions: 'The video agent chooses its workflow for each request.' };

export function CreationSkills({ request, conversationId, headingId, onClose }: {
  request: ApiRequest;
  conversationId: string;
  headingId: string;
  onClose: () => void;
}) {
  const lifetime = useRef<AbortController>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const addSkill = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const lastSkill = useRef<string | null>(undefined);
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [skillName, setSkillName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [query, setQuery] = useState('');
  const path = '/api/creation/skills/' + encodeURIComponent(conversationId);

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

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    if (view.kind !== 'list') heading.current?.focus({ preventScroll: true });
    else if (lastSkill.current === null) addSkill.current?.focus({ preventScroll: true });
    else if (lastSkill.current !== undefined) {
      [...body.current?.querySelectorAll<HTMLButtonElement>('[data-skill-id]') ?? []]
        .find(button => button.dataset.skillId === lastSkill.current)?.focus({ preventScroll: true });
    }
  }, [view.kind]);

  async function save(method: 'POST' | 'PUT', body: object) {
    const signal = lifetime.current?.signal;
    setSaving(true);
    setError('');
    try {
      const result = readCreationSkills(await request(path, { method, body, signal }));
      if (signal?.aborted) return;
      setCatalog(result);
      return result;
    } catch (error) {
      if (!signal?.aborted) setError(error instanceof Error ? error.message : 'Could not save the video skill.');
    } finally {
      if (!signal?.aborted) setSaving(false);
    }
  }

  const selected = view.kind === 'detail' && catalog?.selected === view.skill.id;
  const items = catalog && [automatic, ...catalog.skills].filter(skill => skill.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <header className="creation-skills-header" data-skill-detail={view.kind !== 'list' || undefined}>
      {view.kind !== 'list' && <button type="button" className="creation-viewer-dismiss" aria-label="Back to skills" disabled={saving}
        onClick={() => { setError(''); setView({ kind: 'list' }); }}><HomeIcon name="left" /></button>}
      <h2 id={headingId} ref={heading} tabIndex={-1}>{view.kind === 'detail' ? view.skill.name : view.kind === 'new' ? 'New skill' : 'Skills'}</h2>
      {view.kind === 'list' && <button ref={addSkill} type="button" className="creation-viewer-dismiss creation-add-skill"
        aria-label="Add skill" title="Add skill" disabled={!catalog} onClick={() => {
          lastSkill.current = null;
          setError('');
          setView({ kind: 'new' });
        }}><HomeIcon name="plus" /></button>}
      <button type="button" className="creation-viewer-dismiss" aria-label="Close skills" onClick={onClose}><HomeIcon name="close" /></button>
    </header>
    <div ref={body} className="mobile-creation-panel creation-skills">
      {error && <p role="alert">{error}</p>}
      {!catalog && (error ? <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button>
        : <p role="status">Loading skills…</p>)}
      {view.kind === 'list' && catalog && items && <>
        {catalog.skills.length > 5 && <input className="creation-skill-search" type="search" aria-label="Find a skill"
          placeholder="Find a skill…" value={query} onChange={event => setQuery(event.target.value)} />}
        <ul className="creation-skill-list">
          {items.map(skill => <li key={skill.id}><button type="button" data-skill-id={skill.id} onClick={() => {
            lastSkill.current = skill.id;
            setView({ kind: 'detail', skill });
          }}><span>{skill.name}</span>{catalog.selected === skill.id && <small>In use</small>}<HomeIcon name="right" /></button></li>)}
        </ul>
        {!items.length && <p role="status">No matching skills.</p>}
      </>}
      {view.kind === 'detail' && <MessageMarkdown text={view.skill.instructions} />}
      {view.kind === 'new' && <form id={headingId + '-form'} onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const name = String(fields.get('name')).trim();
        void save('POST', { name, instructions: fields.get('instructions'), apply: false }).then(result => {
          const skill = result?.skills.find(item => item.name === name);
          if (skill) {
            setSkillName('');
            setInstructions('');
            setView({ kind: 'detail', skill });
          }
        });
      }}>
        <label className="creation-field">Name<input name="name" disabled={saving} value={skillName} onChange={event => setSkillName(event.target.value)} required maxLength={80} /></label>
        <label className="creation-field">Instructions<textarea name="instructions" disabled={saving} value={instructions} onChange={event => setInstructions(event.target.value)} rows={7} required maxLength={16000} /></label>
      </form>}
    </div>
    {view.kind !== 'list' && <footer className="creation-skill-footer">
      {view.kind === 'detail' ? <button type="button" disabled={saving || selected}
        onClick={() => void save('PUT', { selected: view.skill.id })}>
        {selected ? 'In use' : saving ? 'Saving…' : 'Use in this chat'}
      </button> : <button type="submit" form={headingId + '-form'} disabled={saving}>{saving ? 'Saving…' : 'Save skill'}</button>}
    </footer>}
  </>;
}
