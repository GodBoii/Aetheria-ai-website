import type { Turn } from './useConversation';
import { buildConversationPdfHtml } from './ConversationPdfDocument';

export type SavedAttachment = { name: string; type: string };
export type ExportTurn = Pick<Turn, 'prompt' | 'answer' | 'files'> & Partial<Pick<Turn, 'id' | 'media' | 'error'>> & {
  savedFiles?: SavedAttachment[];
};

export async function exportConversation(title: string, turns: readonly ExportTurn[], scope: 'conversation' | 'response', uploads?: SavedAttachment[]) {
  const html = await buildConversationPdfHtml(title, turns, scope, uploads);
  // Keep the print document isolated from the workspace styles and app controls.
  const frame = document.createElement('iframe');
  frame.title = 'Conversation PDF';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.sandbox.add('allow-same-origin', 'allow-modals');
  frame.style.cssText = 'position:fixed;left:-1000px;top:0;width:210mm;height:297mm;border:0;pointer-events:none';

  frame.dataset.conversationPdf = '';
  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      frame.remove();
      reject(new Error('The print preview timed out.'));
    }, 15_000);
    frame.addEventListener('load', () => {
      window.clearTimeout(timeout);
      const preview = frame.contentWindow;
      if (!preview) {
        frame.remove();
        reject(new Error('Could not load the print document.'));
        return;
      }
      preview.addEventListener('afterprint', () => frame.remove(), { once: true });
      try {
        preview.print();
        resolve();
      } catch (error) {
        frame.remove();
        reject(error);
      }
    }, { once: true });
    frame.srcdoc = html;
    document.body.append(frame);
  });
}
