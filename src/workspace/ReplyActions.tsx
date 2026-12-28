import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import type { ExportTurn, SavedAttachment } from './export-conversation';
import './reply-actions.css';

export function useReplyActions(title: string, turns: readonly ExportTurn[],
  loadEarlierForExport?: () => Promise<readonly ExportTurn[]>,
  prepareExport?: (items: readonly ExportTurn[], conversation: boolean) => Promise<{ turns: readonly ExportTurn[]; uploads: SavedAttachment[] }>) {
  const [sharedResponse, setSharedResponse] = useState<ExportTurn>();
  const [clipboardStatus, setClipboardStatus] = useState('');
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  // Every reply shares the same controls. Read the latest committed transcript
  // on export so streaming tokens don't invalidate all previous replies.
  const transcript = useRef({ title, turns, loadEarlierForExport, prepareExport });
  useLayoutEffect(() => {
    transcript.current = { title, turns, loadEarlierForExport, prepareExport };
  }, [title, turns, loadEarlierForExport, prepareExport]);

  const copy = useCallback(async (text: string, kind: 'prompt' | 'response' = 'response') => {
    setClipboardStatus('');
    setError('');
    try {
      await navigator.clipboard.writeText(text);
      setClipboardStatus(kind === 'prompt' ? 'Prompt copied.' : 'Response copied.');
      setSharedResponse(undefined);
      return true;
    } catch {
      setError(`Could not copy the ${kind}.`);
      return false;
    }
  }, []);

  const share = useCallback((response?: ExportTurn) => {
    setError('');
    setSharedResponse(response);
  }, []);

  const exportPdf = useCallback(async (response?: ExportTurn) => {
    if (exporting) return;
    const { title, turns, loadEarlierForExport, prepareExport } = transcript.current;
    setExporting(true);
    setError('');
    try {
      const { exportConversation } = await import('./export-conversation');
      const earlier = !response && loadEarlierForExport ? await loadEarlierForExport() : [];
      const items = response ? [response] : [...earlier, ...turns];
      const prepared = await prepareExport?.(items, !response);
      await exportConversation(title, prepared?.turns ?? items, response ? 'response' : 'conversation', prepared?.uploads);
    } catch {
      setError(response ? 'Could not export this response.' : 'Could not export this conversation.');
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  return useMemo(() => ({ sharedResponse, clipboardStatus, error, exporting, copy, share, exportPdf }),
    [sharedResponse, clipboardStatus, error, exporting, copy, share, exportPdf]);
}

type Actions = ReturnType<typeof useReplyActions>;

export function PromptActions({ prompt, actions }: { prompt: string; actions: Actions }) {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(resetTimer.current), []);

  async function copyPrompt() {
    const success = await actions.copy(prompt, 'prompt');
    window.clearTimeout(resetTimer.current);
    setCopied(success);
    if (success) resetTimer.current = window.setTimeout(() => setCopied(false), 2000);
  }

  if (!prompt.trim()) return null;
  return (
    <div className="response-actions prompt-actions">
      {copied && <span aria-hidden="true">Copied</span>}
      <button type="button" aria-label="Copy prompt" title={copied ? 'Copied' : 'Copy prompt'} onClick={copyPrompt}>
        <HomeIcon name={copied ? 'check' : 'copy'} />
      </button>
    </div>
  );
}

export function ReplyActions({ turn, actions }: { turn: ExportTurn; actions: Actions }) {
  return (
    <div className="response-actions" role="group" aria-label="Response actions">
      <button type="button" aria-label="Copy response" title="Copy response" onClick={() => void actions.copy(turn.answer)}>
        <HomeIcon name="copy" />
      </button>
      <button type="button" aria-label="Share response" title="Share response" onClick={() => actions.share(turn)}>
        <HomeIcon name="share" />
      </button>
      <button type="button" aria-label="Export conversation PDF" title="Export conversation as PDF" disabled={actions.exporting}
        onClick={() => void actions.exportPdf()}><HomeIcon name="file-download" /></button>
    </div>
  );
}

function saveResponse(answer: string, extension: 'txt' | 'md') {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([answer], { type: extension === 'md' ? 'text/markdown' : 'text/plain' }));
  link.href = url;
  link.download = `Aetheria-response.${extension}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ShareDialog({ response, actions }: { response: ExportTurn; actions: Actions }) {
  const { answer } = response;
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={ref} className="reply-share-dialog" aria-label="Share response"
      onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        actions.share();
      }}>
      <header><h2>Share response</h2><button type="button" aria-label="Close Share response" onClick={() => actions.share()}>
        <HomeIcon name="close" />
      </button></header>
      <button type="button" onClick={() => void actions.copy(answer)}>Copy to clipboard</button>
      <button type="button" onClick={() => saveResponse(answer, 'txt')}>Save as text file</button>
      <button type="button" onClick={() => saveResponse(answer, 'md')}>Save as Markdown</button>
      <button type="button" disabled={actions.exporting} onClick={() => void actions.exportPdf(response)}>Export as PDF</button>
      {actions.error && <p role="alert">{actions.error}</p>}
    </dialog>
  );
}

export function ReplyActionFeedback({ actions }: { actions: Actions }) {
  return (
    <>
      <p className="app-sr-only" role="status">{actions.clipboardStatus}</p>
      {actions.sharedResponse
        ? <ShareDialog response={actions.sharedResponse} actions={actions} />
        : actions.error && <p className="reply-action-error" role="alert">{actions.error}</p>}
    </>
  );
}
