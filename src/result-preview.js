import { openRenderedPdf, renderPdfPage } from './files.js';

export function mountResultPreview(details, { t, number }) {
  const host = details.querySelector('[data-output-canvas]');
  const count = details.querySelector('[data-preview-count]');
  const status = details.querySelector('[data-preview-status]');
  const previous = details.querySelector('[data-preview-prev]');
  const next = details.querySelector('[data-preview-next]');
  let blob;
  let pdf;
  let canvas;
  let revision = 0;
  let page = 1;
  let busy = false;
  let message;

  function refresh() {
    const total = pdf?.document.numPages;
    previous.disabled = busy || !total || page === 1;
    next.disabled = busy || !total || page === total;
    count.textContent = total ? t('previewPageCount', { current: number(page), total: number(total) }) : '';
    status.hidden = !message;
    status.textContent = message ? t(message) : '';
    if (canvas) canvas.setAttribute('aria-label', t('pageNumber', { page: number(page) }));
  }

  function discardCanvas() {
    if (!canvas) return;
    canvas.remove();
    canvas.width = canvas.height = 0;
    canvas = undefined;
  }

  function setFile(file) {
    revision++;
    blob = file;
    if (pdf) void pdf.close().catch(() => {});
    pdf = undefined;
    page = 1;
    busy = false;
    message = undefined;
    discardCanvas();
    details.open = false;
    details.hidden = !file;
    refresh();
  }

  async function show(index) {
    if (busy || !blob) return;
    const token = revision;
    busy = true;
    page = index;
    message = 'reading';
    discardCanvas();
    refresh();
    try {
      if (!pdf) {
        const opened = await openRenderedPdf(blob);
        if (token !== revision) {
          await opened.close();
          return;
        }
        pdf = opened;
      }
      const result = await renderPdfPage(pdf.document, page, 1.5);
      if (token !== revision) {
        result.canvas.width = result.canvas.height = 0;
        return;
      }
      canvas = result.canvas;
      canvas.setAttribute('role', 'img');
      host.append(canvas);
      message = undefined;
    } catch {
      if (token === revision) message = 'noPreview';
    } finally {
      if (token === revision) {
        busy = false;
        refresh();
      }
    }
  }

  details.addEventListener('toggle', () => {
    if (details.open && !canvas) void show(page);
  });
  previous.addEventListener('click', () => void show(page - 1));
  next.addEventListener('click', () => void show(page + 1));

  return { setFile, refresh };
}
