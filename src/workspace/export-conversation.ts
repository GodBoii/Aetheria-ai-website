import type { Turn } from './useConversation';

export type ExportTurn = Pick<Turn, 'prompt' | 'answer' | 'files'>;

export async function exportConversation(title: string, turns: readonly ExportTurn[]) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  let top = 18;

  function write(value: string, size: number, strong = false) {
    pdf.setFont('helvetica', strong ? 'bold' : 'normal');
    pdf.setFontSize(size);
    const lineHeight = size * .48;
    for (const line of pdf.splitTextToSize(value, width - 36)) {
      if (top + lineHeight > height - 18) {
        pdf.addPage();
        top = 18;
      }
      pdf.text(line, 18, top);
      top += lineHeight;
    }
    top += 3;
  }

  write(title || 'Aetheria conversation', 19, true);
  for (const turn of turns) {
    if (turn.prompt || turn.files.length) write('You', 11, true);
    if (turn.prompt) write(turn.prompt, 10);
    if (turn.files.length) write(`Attachments: ${turn.files.map(file => file.name).join(', ')}`, 9);
    if (turn.answer) {
      write('Aetheria', 11, true);
      write(turn.answer, 10);
    }
  }
  const filename = title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 80) || 'Aetheria-conversation';
  pdf.save(`${filename}.pdf`);
}
