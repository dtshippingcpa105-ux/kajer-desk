import { decodeImage, imageDimensions, isPdfFile, openRenderedPdf, parsePageRange, renderPdfPage, ToolError } from './files.js';

const assetRoot = new URL('../vendor/ocr/', import.meta.url);
const maxPixels = 2800;
const maxScanPages = 20;

export async function openRecognitionWorker(languages, onProgress) {
  const { default: tesseract } = await import('../vendor/ocr/tesseract.mjs');
  const worker = await tesseract.createWorker(languages.split('+'), 1, {
    workerPath: new URL('worker.min.js', assetRoot).href,
    langPath: assetRoot.href,
    corePath: assetRoot.href,
    workerBlobURL: false,
    logger: message => {
      if (message.status === 'recognizing text') onProgress(message.progress);
    }
  });
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: tesseract.PSM.AUTO,
      preserve_interword_spaces: '1',
      user_defined_dpi: '300'
    });
    return worker;
  } catch (error) {
    await worker.terminate().catch(() => {});
    throw error;
  }
}

function prepareImage(image) {
  const { width, height } = imageDimensions(image);
  const longest = Math.max(width, height);
  const scale = Math.min(maxPixels / longest, Math.max(1, 1400 / longest));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function recognizeText(file, languages, range, onProgress, signal) {
  let worker;
  let source;
  let image;
  let current = 0;
  let total = 1;
  let rejectCancellation;
  const abort = () => rejectCancellation?.(new DOMException('Cancelled', 'AbortError'));
  try {
    if (isPdfFile(file)) source = await openRenderedPdf(file);
    const pages = source ? parsePageRange(range, source.document.numPages) : [1];
    if (pages.length > maxScanPages) throw new ToolError('scanPageLimit');
    total = pages.length;
    if (!source) image = await decodeImage(file);
    signal.throwIfAborted();
    worker = await openRecognitionWorker(languages, progress => onProgress(current, total, progress));
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    const cancelled = new Promise((_, reject) => { rejectCancellation = reject; });
    const results = [];
    for (const [index, page] of pages.entries()) {
      signal.throwIfAborted();
      current = index + 1;
      onProgress(current, total, 0);
      const canvas = source ? (await renderPdfPage(source.document, page, 2.6)).canvas : prepareImage(image);
      try {
        signal.throwIfAborted();
        const result = await Promise.race([cancelled, worker.recognize(canvas)]);
        results.push(result.data.text.trim());
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
    return results.filter(Boolean).join('\n\n');
  } finally {
    signal.removeEventListener('abort', abort);
    image?.close?.();
    if (worker) await worker.terminate().catch(() => {});
    if (source) await source.close().catch(() => {});
  }
}
