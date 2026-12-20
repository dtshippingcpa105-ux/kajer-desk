import { isPdfFile, openRenderedPdf, renderPdfPage, ToolError } from './files.js';

// Printing from an iframe prints the whole page on iOS Safari and shows nothing on Android Chrome,
// so the pages are rendered as images into a container that only the print stylesheet shows.
const printScale = 2;
let active;

function cleanup() {
  if (!active) return;
  active.root.remove();
  for (const url of active.urls) URL.revokeObjectURL(url);
  document.documentElement.classList.remove('printing');
  window.removeEventListener('afterprint', cleanup);
  active = undefined;
}

function canvasJpeg(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new ToolError('printFailed')), 'image/jpeg', 0.9));
}

async function pdfPages(blob, onProgress) {
  const { document: pdf, close } = await openRenderedPdf(blob);
  const pages = [];
  try {
    for (let number = 1; number <= pdf.numPages; number++) {
      onProgress(number, pdf.numPages);
      const { canvas, width, height } = await renderPdfPage(pdf, number, printScale);
      try {
        pages.push({ blob: await canvasJpeg(canvas), landscape: width > height });
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
  } finally {
    await close();
  }
  return pages;
}

function loaded(image) {
  return image.decode ? image.decode().catch(() => {}) : new Promise(resolve => {
    image.onload = image.onerror = resolve;
  });
}

export async function printBlob(blob, onProgress = () => {}) {
  cleanup();
  const pdf = isPdfFile({ name: '', type: blob.type });
  if (!pdf && !/^image\//.test(blob.type)) throw new ToolError('printFailed');
  const pages = pdf ? await pdfPages(blob, onProgress) : [{ blob, landscape: false }];
  const root = document.createElement('div');
  root.className = 'print-root';
  root.setAttribute('aria-hidden', 'true');
  const urls = [];
  const images = pages.map(page => {
    const url = URL.createObjectURL(page.blob);
    urls.push(url);
    const image = new Image();
    image.alt = '';
    image.src = url;
    image.className = page.landscape ? 'print-page landscape' : 'print-page';
    return image;
  });
  root.append(...images);
  document.body.append(root);
  active = { root, urls };
  await Promise.all(images.map(loaded));
  document.documentElement.classList.add('printing');
  window.addEventListener('afterprint', cleanup);
  // Some mobile browsers return from print() before the dialog closes and never fire afterprint.
  setTimeout(() => window.print(), 50);
}

export function cancelPrint() {
  cleanup();
}
