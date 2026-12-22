import { useEffect, useRef, useState } from 'react';
import { TextLayer, getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import './pdf-preview.css';
import { HomeIcon } from '../home/HomeIcon';

GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfAttachmentPreview({ file }: { file: File }) {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [paintedPage, setPaintedPage] = useState(0);
  const layer = useRef<HTMLDivElement>(null);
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
    const container = layer.current;
    if (!document || !output || !container) return;
    container.replaceChildren();
    let text: TextLayer | undefined;
    let scale = 1;
    const resize = new ResizeObserver(() => {
      container.style.setProperty('--total-scale-factor', String(output.clientWidth / output.width * scale));
    });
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
      scale = viewport.scale * pdfPage.userUnit;
      resize.observe(output);
      text = new TextLayer({ container, viewport, textContentSource: pdfPage.streamTextContent() });
      const extraction = text.render().catch(() => {
        if (!closed) setError('Text selection is unavailable for this page.');
      });
      return Promise.all([render.promise, extraction]);
    }).then(() => { if (!closed) setPaintedPage(page); })
      .catch(() => { if (!closed) setError('Could not render this PDF page.'); });
    return () => {
      closed = true;
      resize.disconnect();
      text?.cancel();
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
      <div className="pdf-page" key={page} hidden={paintedPage !== page}>
        <canvas ref={canvas} role="img" aria-label={`Page ${page} of ${file.name}`} />
        <div ref={layer} className="pdf-text" />
      </div>
    </>
  );
}
