import type { useConversation } from './useConversation';

type Review = Pick<ReturnType<typeof useConversation>, 'plan' | 'send' | 'state' | 'stop' | 'dismissPlan'>;

export function PlanReviewForm({ run, onError }: { run: Review; onError: (message: string) => void }) {
  const { plan } = run;
  if (!plan) return null;
  return <form className="conversation-panel" onSubmit={event => {
    event.preventDefault();
    const text = new FormData(event.currentTarget).get('plan');
    if (typeof text !== 'string' || !text.trim()) return;
    void run.send({ ...plan.run.request, plan: false, prompt: text.trim() }, { approved: plan.run })
      .catch(error => onError(error instanceof Error ? error.message : 'Could not submit the plan.'));
  }}>
    <h2>Review plan</h2>
    <textarea aria-label="Edit plan" name="plan" defaultValue={plan.text} rows={10} disabled={run.state !== 'ready'} required />
    <div className="conversation-actions">
      <button type="button" disabled={run.state === 'stopping'} onClick={() => {
        if (run.state === 'ready') run.dismissPlan();
        else void run.stop();
      }}>{run.state === 'ready' ? 'Cancel' : 'Stop submission'}</button>
      <button type="submit" disabled={run.state !== 'ready'}>Submit plan</button>
    </div>
  </form>;
}
