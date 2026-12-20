import { PDFDocument, PageSizes } from '../vendor/pdf-lib.mjs';
import { compressPdf, ToolError } from './files.js';
import { canvasBlob, correctedPage } from './scanner-image.js';
import { openRecognitionWorker } from './recognition.js';

const mm = value => value * 72 / 25.4;

function placement(page, canvas, cards, index) {
  if (cards) {
    const width = mm(85.6), height = mm(53.98), gap = mm(12);
    return { x: (page.getWidth() - 2 * width - gap) / 2 + index * (width + gap),
      y: (page.getHeight() - height) / 2, width, height };
  }
  const margin = mm(6);
  const scale = Math.min((page.getWidth() - 2 * margin) / canvas.width, (page.getHeight() - 2 * margin) / canvas.height);
  const width = canvas.width * scale, height = canvas.height * scale;
  return { x: (page.getWidth() - width) / 2, y: (page.getHeight() - height) / 2, width, height };
}

async function addTextLayer(bytes, layers) {
  const output = await PDFDocument.load(bytes);
  for (const { index, rectangle, pdf } of layers) {
    const text = await PDFDocument.load(pdf);
    const page = await output.embedPage(text.getPage(0));
    output.getPage(index).drawPage(page, rectangle);
  }
  return output.save();
}

function bookHalves(canvas) {
  if (canvas.width <= canvas.height * 1.15) return [canvas];
  const half = Math.floor(canvas.width / 2);
  return [0, half].map(left => {
    const part = document.createElement('canvas');
    part.width = left ? canvas.width - half : half;
    part.height = canvas.height;
    part.getContext('2d', { alpha: false }).drawImage(canvas, left, 0, part.width, part.height, 0, 0, part.width, part.height);
    return part;
  });
}

async function drawStamp(canvas, text) {
  const size = Math.max(14, Math.round(Math.min(canvas.width, canvas.height) * 0.026));
  const font = `600 ${size}px 'Noto Sans Bengali Variable', 'Inter Variable', sans-serif`;
  await document.fonts?.load(font, text).catch(() => {});
  const context = canvas.getContext('2d');
  context.save();
  context.font = font;
  context.textAlign = 'right';
  context.textBaseline = 'bottom';
  const x = canvas.width - size, y = canvas.height - size * 0.8;
  context.lineJoin = 'round';
  context.lineWidth = Math.max(3, size * 0.25);
  context.strokeStyle = 'rgba(255,255,255,0.92)';
  context.strokeText(text, x, y);
  context.fillStyle = '#16372a';
  context.fillText(text, x, y);
  context.restore();
}

export async function exportScans(pages, { paper, cards, book, stamp, limit, languages, name }, report, signal) {
  const output = await PDFDocument.create();
  const layers = [];
  const text = [];
  let worker;
  let current = 0;
  let cancelRecognition;
  const cancel = () => {
    cancelRecognition?.(signal.reason);
    void worker?.terminate().catch(() => {});
  };
  const cancelled = new Promise((_, reject) => { cancelRecognition = reject; });
  void cancelled.catch(() => {});
  try {
    if (languages) {
      worker = await openRecognitionWorker(languages, () => report(current, pages.length));
      if (signal.aborted) {
        await worker.terminate();
        signal.throwIfAborted();
      }
      signal.addEventListener('abort', cancel, { once: true });
    }
    const cardPage = cards ? output.addPage(PageSizes.A4) : undefined;
    for (const [index, scan] of pages.entries()) {
      signal.throwIfAborted();
      current = index + 1;
      report(current, pages.length);
      const corrected = await correctedPage(scan);
      const parts = book ? bookHalves(corrected) : [corrected];
      try {
        for (const canvas of parts) {
          if (stamp) await drawStamp(canvas, stamp);
          const dimensions = [...PageSizes[paper]];
          if (canvas.width > canvas.height) dimensions.reverse();
          const page = cardPage ?? output.addPage(dimensions);
          const rectangle = placement(page, canvas, cards, index);
          const jpeg = await canvasBlob(canvas);
          const image = await output.embedJpg(await jpeg.arrayBuffer());
          page.drawImage(image, rectangle);
          if (worker) {
            const { data } = await Promise.race([cancelled, worker.recognize(canvas, { pdfTextOnly: true }, { pdf: true, text: true })]);
            if (data.pdf && data.text.trim()) {
              text.push(data.text.trim());
              layers.push({ index: cards ? 0 : output.getPageCount() - 1, rectangle, pdf: data.pdf });
            }
          }
        }
      } finally {
        for (const canvas of new Set([corrected, ...parts])) canvas.width = canvas.height = 0;
      }
    }
    signal.throwIfAborted();
    const original = await output.save();
    let bytes = layers.length ? await addTextLayer(original, layers) : original;
    if (limit && bytes.length > limit * 1000) {
      const source = new File([original], name, { type: 'application/pdf' });
      const layerSize = bytes.length - original.length;
      let imageBudget = limit - Math.max(0, Math.ceil(layerSize / 1000));
      for (let attempt = 0; attempt < 2 && imageBudget > 0 && bytes.length > limit * 1000; attempt++) {
        const result = await compressPdf(source, 'balanced', (current, total) => {
          signal.throwIfAborted();
          report(current, total);
        }, imageBudget);
        const compressed = await result.blob.arrayBuffer();
        bytes = layers.length ? await addTextLayer(compressed, layers) : new Uint8Array(compressed);
        imageBudget -= Math.max(1, Math.ceil((bytes.length - 1000 * limit) / 1000));
      }
      if (bytes.length > limit * 1000) throw new ToolError('pdfTargetUnmet');
    }
    return { name, blob: new Blob([bytes], { type: 'application/pdf' }), text: text.join('\n\n') };
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!signal.aborted) await worker?.terminate().catch(() => {});
  }
}
