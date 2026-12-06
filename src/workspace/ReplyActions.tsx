import { useLayoutEffect, useRef, useState } from 'react';
import { HomeIcon } from '../home/HomeIcon';
import type { ExportTurn } from './export-conversation';
import './reply-actions.css';

export function useReplyActions(title: string, turns: readonly ExportTurn[],
  loadEarlierForExport?: () => Promise<readonly ExportTurn[]>) {
  const [sharedResponse, setSharedResponse] = useState<ExportTurn>();
  const [clipboardStatus, setClipboardStatus] = useState('');
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  async function copy(answer: string) {
    setClipboardStatus('');
    setError('');
    try {
      await navigator.clipboard.writeText(answer);
      setClipboardStatus('Response copied.');
      setSharedResponse(undefined);
    } catch {
      setError('Could not copy the response.');
    }
  }

  function share(response?: ExportTurn) {
    setError('');
    setSharedResponse(response);
  }

  async function exportPdf(response?: ExportTurn) {
    if (exporting) return;
    setExporting(true);
    setError('');
    try {
      const { exportConversation } = await import('./export-conversation');
      const earlier = !response && loadEarlierForExport ? await loadEarlierForExport() : [];
      await exportConversation(title, response ? [response] : [...earlier, ...turns], response ? 'response' : 'conversation');
    } catch {
      setError(response ? 'Could not export this response.' : 'Could not export this conversation.');
    } finally {
      setExporting(false);
    }
  }

  return { sharedResponse, clipboardStatus, error, exporting, copy, share, exportPdf };
}

type Actions = ReturnType<typeof useReplyActions>;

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
