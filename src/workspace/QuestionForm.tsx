import { useState, type FormEvent } from 'react';
import type { AgentQuestions } from './useConversation';

export function QuestionForm({ value, onSubmit, onStop }: {
  value: AgentQuestions;
  onSubmit: (value: Record<string, { selected?: string[]; text?: string }>) => Promise<void>;
  onStop: () => void;
}) {
  const [state, setState] = useState<'idle' | 'sending'>('idle');
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === 'sending') return;
    const data = new FormData(event.currentTarget);
    const answers: Record<string, { selected?: string[]; text?: string }> = Object.fromEntries(value.questions.map(question => {
      const values = data.getAll(question.id).filter((item): item is string => typeof item === 'string' && Boolean(item.trim()));
      return [question.id, question.choices.length ? { selected: values } : { text: values[0]?.trim() }];
    }));
    if (Object.values(answers).some(answer => !answer.text && !answer.selected?.length)) {
      setError('Answer each question before continuing.');
      return;
    }
    setState('sending');
    setError('');
    try { await onSubmit(answers); }
    catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not submit your answers.');
      setState('idle');
    }
  }
  return (
    <form className="conversation-panel" onSubmit={event => void submit(event)}>
      <h2>{value.questions.some(question => question.approval) ? 'Permission required' : 'Aetheria has a question'}</h2>
      {value.questions.map(question => (
        <fieldset key={question.id} disabled={state === 'sending'}>
          <legend>{question.title}</legend>
          {question.approval && question.taskDetails && <details className="approval-details">
            <summary>View full task</summary>
            <div tabIndex={0} role="region" aria-label="Full task">{question.taskDetails}</div>
          </details>}
          {question.approval === 'aetheria-computer' &&
            <p>To allow this task, open this conversation in the Aetheria desktop app with the same account.</p>}
          {question.choices.length ? question.choices.map(choice =>
            question.approval === 'aetheria-computer' && choice === 'Allow once' ? null : (
            <label key={choice}><input type={question.multi ? 'checkbox' : 'radio'} name={question.id} value={choice} /> {choice}</label>
          )) : <input name={question.id} aria-label={question.title} maxLength={4000} required />}
        </fieldset>
      ))}
      {error && <p className="conversation-error" role="alert">{error}</p>}
      <div className="conversation-actions">
        <button type="button" onClick={onStop}>Stop</button>
        <button type="submit" disabled={state === 'sending'}>Submit answers</button>
      </div>
    </form>
  );
}
