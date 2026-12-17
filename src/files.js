export const pageLimit = 120;
const pdfMime = 'application/pdf';

export class ToolError extends Error {}

export function isPdfFile(file) {
  return file.type === pdfMime || /\.pdf$/i.test(file.name);
}

export function fileName(file) {
  return file.name.replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-').trim() || 'file';
}

function binaryBlob(bytes, type) {
  return new Blob([bytes], { type });
}

export async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch {
      // The HTML image decoder is also available on browsers with limited bitmap support.
    }
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    return image;
  } catch {
    throw new ToolError('wrongImage');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function imageDimensions(image) {
  return { width: image.naturalWidth ?? image.width, height: image.naturalHeight ?? image.height };
}

export function paintImage(canvas, image, settings, preview = false) {
  const { width, height, fit, x = 50, y = 50, type } = settings;
  const size = imageDimensions(image);
  const scale = preview ? Math.min(1, 520 / Math.max(width, height)) : 1;
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  if (type === 'image/jpeg') {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  const ratio = fit === 'contain'
    ? Math.min(canvas.width / size.width, canvas.height / size.height)
    : Math.max(canvas.width / size.width, canvas.height / size.height);
  const drawnWidth = size.width * ratio;
  const drawnHeight = size.height * ratio;
  const left = (canvas.width - drawnWidth) * (fit === 'contain' ? 0.5 : x / 100);
  const top = (canvas.height - drawnHeight) * (fit === 'contain' ? 0.5 : y / 100);
  context.drawImage(image, left, top, drawnWidth, drawnHeight);
}

async function encodeCanvas(canvas, type, quality) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
  if (!blob || blob.type !== type) throw new ToolError('unsupportedFormat');
  return blob;
}

export async function resizeImage(image, settings) {
  const canvas = document.createElement('canvas');
  try {
    paintImage(canvas, image, settings);
    const { type, maxKb, quality = 0.94 } = settings;
    const limit = maxKb ? maxKb * 1000 : Infinity;
    const preferred = await encodeCanvas(canvas, type, quality);
    if (preferred.size <= limit) return preferred;
    if (type === 'image/png') throw new ToolError('tooSmall');

    let low = 0.01;
    let high = quality;
    let best = await encodeCanvas(canvas, type, low);
    if (best.size > limit) throw new ToolError('tooSmall');
    for (let attempt = 0; attempt < 9; attempt++) {
      const midpoint = (low + high) / 2;
      const candidate = await encodeCanvas(canvas, type, midpoint);
      if (candidate.size <= limit) {
        low = midpoint;
        best = candidate;
      } else {
        high = midpoint;
      }
    }
    return best;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function loadLibraryPdf(file) {
  const { PDFDocument } = await import('../vendor/pdf-lib.mjs');
  try {
    const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
    countPages(pdf.getPageCount());
    return pdf;
  } catch (error) {
    if (error instanceof ToolError) throw error;
    if (/encrypt|password/i.test(error.message)) throw new ToolError('encrypted');
    throw new ToolError('wrongPdf');
  }
}

function countPages(count) {
  if (!count) throw new ToolError('wrongPdf');
  if (count > pageLimit) throw new ToolError('pageLimit');
}

let renderer;

async function loadRenderer() {
  const pdfjs = await import('../vendor/pdfjs.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.mjs', import.meta.url).href;
  return pdfjs;
}

export async function openRenderedPdf(file) {
  renderer ??= loadRenderer().catch(error => {
    renderer = undefined;
    throw error;
  });
  const pdfjs = await renderer;
  const assetUrl = name => new URL(`./pdf-assets/${name}/`, document.baseURI).href;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: assetUrl('cmaps'),
    standardFontDataUrl: assetUrl('standard_fonts'),
    wasmUrl: assetUrl('wasm'),
    iccUrl: assetUrl('iccs')
  });
  try {
    const pdf = await task.promise;
    countPages(pdf.numPages);
    return { document: pdf, close: () => task.destroy() };
  } catch (error) {
    await task.destroy().catch(() => {});
    if (error instanceof ToolError) throw error;
    if (error.name === 'PasswordException') throw new ToolError('encrypted');
    throw new ToolError('wrongPdf');
  }
}

export async function renderPdfPage(pdf, number, scale, rotation = 0) {
  const page = await pdf.getPage(number);
  const base = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
  const viewport = page.getViewport({
    scale: Math.min(scale, 4096 / Math.max(base.width, base.height)),
    rotation: base.rotation
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  try {
    await page.render({ canvas, viewport, background: '#ffffff' }).promise;
    return { canvas, width: base.width, height: base.height };
  } finally {
    page.cleanup();
  }
}

async function pageJpeg(pdf, number, scale, quality) {
  const page = await renderPdfPage(pdf, number, scale);
  try {
    return {
      blob: await encodeCanvas(page.canvas, 'image/jpeg', quality),
      width: page.width,
      height: page.height
    };
  } finally {
    page.canvas.width = page.canvas.height = 0;
  }
}

async function savePdf(pdf) {
  return binaryBlob(await pdf.save({ updateFieldAppearances: false }), pdfMime);
}

const compressionModes = { strong: [1.3, 0.56], balanced: [1.65, 0.73], high: [2.2, 0.86] };

async function rasterizePdf(pdf, scale, quality, onProgress, attempt) {
  const { PDFDocument } = await import('../vendor/pdf-lib.mjs');
  const output = await PDFDocument.create();
  for (let number = 1; number <= pdf.numPages; number++) {
    onProgress(number, pdf.numPages, attempt);
    const { blob: image, width, height } = await pageJpeg(pdf, number, scale, quality);
    const embedded = await output.embedJpg(await image.arrayBuffer());
    output.addPage([width, height]).drawImage(embedded, { x: 0, y: 0, width, height });
  }
  return savePdf(output);
}

async function compressRaster(file, mode, limit, onProgress) {
  const { document: pdf, close } = await openRenderedPdf(file);
  let [scale, quality] = compressionModes[mode];
  try {
    // Avoid reducing resolution indefinitely on a target that would make text unreadable.
    const minScale = 0.6;
    const minQuality = 0.38;
    for (let attempt = 1; attempt <= 5; attempt++) {
      const blob = await rasterizePdf(pdf, scale, quality, onProgress, attempt);
      if (blob.size <= limit) return blob;
      if (scale === minScale && quality === minQuality) break;
      const ratio = Math.sqrt(limit / blob.size);
      scale = attempt === 4 ? minScale : Math.max(minScale, scale * Math.min(0.86, ratio * 1.08));
      quality = attempt === 4 ? minQuality : Math.max(minQuality, quality - 0.10);
    }
    throw new ToolError('pdfTargetUnmet');
  } finally {
    await close();
  }
}

export async function compressPdf(file, mode, onProgress, targetKb) {
  const limit = targetKb ? targetKb * 1000 : Infinity;
  const original = { name: file.name, blob: file, originalSize: file.size, targetKb };
  if (targetKb && file.size <= limit) {
    await loadLibraryPdf(file);
    return original;
  }
  const blob = mode === 'preserve'
    ? await savePdf(await loadLibraryPdf(file))
    : await compressRaster(file, mode, limit, onProgress);
  if (blob.size > limit) throw new ToolError('pdfPreserveTargetUnmet');
  if (blob.size >= file.size) return original;
  return { ...original, name: `${fileName(file)}-compressed.pdf`, blob };
}

async function appendImagePdfPage(output, file, settings, pageSizes) {
  const margin = settings.margin * 72 / 25.4;
  const image = await decodeImage(file);
  const source = imageDimensions(image);
  const scale = Math.min(1, 2600 / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  let jpg;
  try {
    jpg = await resizeImage(image, { width, height, type: 'image/jpeg', fit: 'contain', quality: 0.94 });
  } finally {
    image.close?.();
  }
  const embedded = await output.embedJpg(await jpg.arrayBuffer());
  let dimensions;
  if (settings.pageSize === 'original') {
    const pointScale = Math.min(0.75, 1000 / Math.max(width, height));
    dimensions = [width * pointScale + margin * 2, height * pointScale + margin * 2];
  } else {
    dimensions = [...pageSizes[settings.pageSize]];
    if (settings.orientation === 'landscape' || (settings.orientation === 'auto' && width > height)) {
      dimensions.reverse();
    }
  }
  const page = output.addPage(dimensions);
  const ratio = Math.min((page.getWidth() - 2 * margin) / width, (page.getHeight() - 2 * margin) / height);
  const drawnWidth = width * ratio;
  const drawnHeight = height * ratio;
  page.drawImage(embedded, {
    x: (page.getWidth() - drawnWidth) / 2,
    y: (page.getHeight() - drawnHeight) / 2,
    width: drawnWidth,
    height: drawnHeight
  });
}

async function appendPdfPages(output, file) {
  const pdf = await loadLibraryPdf(file);
  countPages(output.getPageCount() + pdf.getPageCount());
  const pages = await output.copyPages(pdf, pdf.getPageIndices());
  pages.forEach(page => output.addPage(page));
}

export async function imagesToPdf(files, settings, onProgress) {
  const { PDFDocument, PageSizes } = await import('../vendor/pdf-lib.mjs');
  const output = await PDFDocument.create();
  for (const [index, file] of files.entries()) {
    onProgress(index + 1, files.length);
    await appendImagePdfPage(output, file, settings, PageSizes);
  }
  return { name: 'images.pdf', blob: await savePdf(output) };
}

export async function mergePdfs(files, onProgress) {
  const { PDFDocument } = await import('../vendor/pdf-lib.mjs');
  const output = await PDFDocument.create();
  for (const [index, file] of files.entries()) {
    onProgress(index + 1, files.length);
    await appendPdfPages(output, file);
  }
  return { name: 'merged.pdf', blob: await savePdf(output) };
}

export async function prepareJobDocuments(files, targetKb, onProgress, onCompress) {
  const name = 'job-documents.pdf';
  let blob;
  if (files.length === 1 && isPdfFile(files[0])) {
    await loadLibraryPdf(files[0]);
    blob = files[0];
  } else {
    const { PDFDocument, PageSizes } = await import('../vendor/pdf-lib.mjs');
    const output = await PDFDocument.create();
    const settings = { pageSize: 'A4', orientation: 'auto', margin: 8 };
    for (const [index, file] of files.entries()) {
      onProgress(index + 1, files.length);
      if (isPdfFile(file)) {
        await appendPdfPages(output, file);
      } else {
        countPages(output.getPageCount() + 1);
        await appendImagePdfPage(output, file, settings, PageSizes);
      }
    }
    blob = await savePdf(output);
  }
  if (!targetKb || blob.size <= targetKb * 1000) return { name, blob, targetKb };
  const result = await compressPdf(new File([blob], name, { type: pdfMime }), 'balanced', onCompress, targetKb);
  return { ...result, name };
}

export function parsePageRange(value, count) {
  const text = value.trim().replace(/[০-৯]/g, digit => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)));
  if (!text) return Array.from({ length: count }, (_, index) => index + 1);
  const pages = new Set();
  for (const part of text.split(',')) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/);
    if (!match) throw new ToolError('badRange');
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (start < 1 || end < start || end > count) throw new ToolError('badRange');
    for (let page = start; page <= end; page++) pages.add(page);
  }
  return [...pages];
}

export async function makeZip(files) {
  const { default: JSZip } = await import('../vendor/jszip.mjs');
  const zip = new JSZip();
  for (const file of files) zip.file(file.name, await file.blob.arrayBuffer());
  return await zip.generateAsync({ type: 'blob' });
}

export async function pdfToJpg(file, range, scale, onProgress) {
  const { document: pdf, close } = await openRenderedPdf(file);
  try {
    const pages = parsePageRange(range, pdf.numPages);
    const results = [];
    for (const [index, number] of pages.entries()) {
      onProgress(index + 1, pages.length);
      const { blob } = await pageJpeg(pdf, number, scale, 0.9);
      results.push({ name: `${fileName(file)}-page-${number}.jpg`, blob });
    }
    return results;
  } finally {
    await close();
  }
}

export async function organizePdf(file, pages, split, onProgress) {
  const { PDFDocument, degrees } = await import('../vendor/pdf-lib.mjs');
  const source = await loadLibraryPdf(file);
  const output = await PDFDocument.create();
  const setPage = (pdfPage, page) => {
    pdfPage.setRotation(degrees((pdfPage.getRotation().angle + page.rotation) % 360));
  };

  if (!split) {
    const copied = await output.copyPages(source, pages.map(page => page.number - 1));
    copied.forEach((page, index) => {
      setPage(page, pages[index]);
      output.addPage(page);
    });
    return { name: `${fileName(file)}-organized.pdf`, blob: await savePdf(output) };
  }

  const results = [];
  for (const [index, page] of pages.entries()) {
    onProgress(index + 1, pages.length);
    const pdf = await PDFDocument.create();
    const [copied] = await pdf.copyPages(source, [page.number - 1]);
    setPage(copied, page);
    pdf.addPage(copied);
    results.push({ name: `page-${String(index + 1).padStart(3, '0')}.pdf`, blob: await savePdf(pdf) });
  }
  return { name: `${fileName(file)}-split.zip`, blob: await makeZip(results) };
}
