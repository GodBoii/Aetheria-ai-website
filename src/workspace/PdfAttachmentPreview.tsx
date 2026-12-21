import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { HomeIcon } from '../home/HomeIcon';

GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfAttachmentPreview({ file }: { file: File }) {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [paintedPage, setPaintedPage] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let closed = false;
    let task: PDFDocumentLoadingTask | undefined;
    void file.arrayBuffer().then(buffer => {
      if (closed) return;
      task = getDocument({ data: new Uint8Array(buffer), useWasm: false, maxImageSize: 16_000_000 });
      return task.promise;
    }).then(pdf => {
      if (!closed && pdf) setDocument(pdf);
    }).catch(() => { if (!closed) setError('Could not open this PDF. It may be damaged or password-protected.'); });
    return () => {
      closed = true;
      void task?.destroy().catch(() => {});
    };
  }, [file]);

  useEffect(() => {
    const output = canvas.current;
    if (!document || !output) return;
    let closed = false;
    setError('');
    setPaintedPage(0);
    let render: RenderTask | undefined;
    void document.getPage(page).then(pdfPage => {
      if (closed) return;
      const size = pdfPage.getViewport({ scale: 1 });
      const viewport = pdfPage.getViewport({ scale: 1200 / Math.max(size.width, size.height) });
      output.width = Math.ceil(viewport.width);
      output.height = Math.ceil(viewport.height);
      render = pdfPage.render({ canvas: output, viewport });
      return render.promise;
    }).then(() => { if (!closed) setPaintedPage(page); })
      .catch(() => { if (!closed) setError('Could not render this PDF page.'); });
    return () => {
      closed = true;
      render?.cancel();
    };
  }, [document, page]);

  if (!document && error) return <p role="alert">{error}</p>;
  if (!document) return <p role="status">Opening PDF…</p>;
  return (
    <>
      {document.numPages > 1 && (
        <nav className="attachment-pdf-pages" aria-label="PDF pages">
          <button type="button" aria-label="Previous page" disabled={page === 1} onClick={() => setPage(page - 1)}><HomeIcon name="left" /></button>
          <span aria-live="polite">Page {page} of {document.numPages}</span>
          <button type="button" aria-label="Next page" disabled={page === document.numPages} onClick={() => setPage(page + 1)}><HomeIcon name="right" /></button>
        </nav>
      )}
      {error && <p role="alert">{error}</p>}
      {!error && paintedPage !== page && <p role="status">Rendering page…</p>}
      <canvas ref={canvas} key={page} hidden={paintedPage !== page} role="img" aria-label={`Page ${page} of ${file.name}`} />
    </>
  );
}
