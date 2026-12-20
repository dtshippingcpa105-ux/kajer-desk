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

// Canvas size limits shared by Chrome, Firefox and iOS Safari.
const longImageMaxSide = 16_384;
const longImageMaxArea = 16_777_216;
const longImageMinWidth = 480;

export async function pdfToLongImage(file, { range, width, gap, type }, onProgress) {
  const { document: pdf, close } = await openRenderedPdf(file);
  let canvas;
  try {
    const numbers = parsePageRange(range, pdf.numPages);
    const ratios = [];
    const widths = [];
    for (const number of numbers) {
      const page = await pdf.getPage(number);
      const { width: pageWidth, height: pageHeight } = page.getViewport({ scale: 1 });
      ratios.push(pageHeight / pageWidth);
      widths.push(pageWidth);
      page.cleanup();
    }
    const spacing = gap === 'none' ? 0 : gap === 'line' ? 2 : 24;
    const totalAt = target => ratios.reduce((sum, ratio) => sum + Math.round(target * ratio), 0) + spacing * (ratios.length - 1);
    let target = width;
    let total = totalAt(target);
    const shrink = Math.min(1, longImageMaxSide / total, Math.sqrt(longImageMaxArea / (target * total)));
    if (shrink < 1) {
      target = Math.floor(target * shrink * 0.98);
      total = totalAt(target);
    }
    if (target < longImageMinWidth || total > longImageMaxSide || target * total > longImageMaxArea) {
      throw new ToolError('longTooTall');
    }
    canvas = document.createElement('canvas');
    canvas.width = target;
    canvas.height = total;
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = gap === 'space' ? '#e8ede6' : gap === 'line' ? '#c9d3c6' : '#ffffff';
    context.fillRect(0, 0, target, total);
    let y = 0;
    for (const [index, number] of numbers.entries()) {
      onProgress(index + 1, numbers.length);
      const height = Math.round(target * ratios[index]);
      const rendered = await renderPdfPage(pdf, number, target / widths[index]);
      try {
        context.drawImage(rendered.canvas, 0, y, target, height);
      } finally {
        rendered.canvas.width = rendered.canvas.height = 0;
      }
      y += height + spacing;
    }
    const blob = await encodeCanvas(canvas, type, 0.88);
    const extension = type === 'image/png' ? 'png' : 'jpg';
    return { name: `${fileName(file)}-long.${extension}`, blob, width: target, height: total };
  } finally {
    if (canvas) canvas.width = canvas.height = 0;
    await close();
  }
}

const stampFont = "'Noto Sans Bengali Variable', 'Inter Variable', sans-serif";

async function textPng(text, { size, weight = 700, color, angle = 0, halo = false }) {
  const font = `${weight} ${size}px ${stampFont}`;
  await document.fonts?.load(font, text).catch(() => {});
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = font;
  const metrics = probe.measureText(text);
  const textWidth = Math.ceil(metrics.width);
  const textHeight = Math.ceil(size * 1.45);
  const radians = angle * Math.PI / 180;
  const boxWidth = Math.ceil(Math.abs(textWidth * Math.cos(radians)) + Math.abs(textHeight * Math.sin(radians))) + 8;
  const boxHeight = Math.ceil(Math.abs(textWidth * Math.sin(radians)) + Math.abs(textHeight * Math.cos(radians))) + 8;
  const canvas = document.createElement('canvas');
  canvas.width = boxWidth;
  canvas.height = boxHeight;
  const context = canvas.getContext('2d');
  context.translate(boxWidth / 2, boxHeight / 2);
  context.rotate(-radians);
  context.font = font;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  if (halo) {
    context.lineJoin = 'round';
    context.lineWidth = Math.max(2, size * 0.22);
    context.strokeStyle = 'rgba(255,255,255,0.92)';
    context.strokeText(text, 0, 0);
  }
  context.fillStyle = color;
  context.fillText(text, 0, 0);
  try {
    return { bytes: await (await encodeCanvas(canvas, 'image/png')).arrayBuffer(), width: boxWidth, height: boxHeight };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function imagePng(image) {
  const { width, height } = imageDimensions(image);
  const scale = Math.min(1, 1600 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  try {
    return { bytes: await (await encodeCanvas(canvas, 'image/png')).arrayBuffer(), width: canvas.width, height: canvas.height };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// Places an upright box on the page as the reader sees it, whatever the page's /Rotate value.
function stampPlacement(page, degrees, boxWidth, boxHeight, anchor, margin) {
  const crop = page.getCropBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  const turned = angle === 90 || angle === 270;
  const viewWidth = turned ? crop.height : crop.width;
  const viewHeight = turned ? crop.width : crop.height;
  let u = (viewWidth - boxWidth) / 2;
  let v = (viewHeight - boxHeight) / 2;
  if (anchor.includes('Left')) u = margin;
  if (anchor.includes('Right')) u = viewWidth - boxWidth - margin;
  if (anchor.startsWith('bottom')) v = margin;
  if (anchor.startsWith('top')) v = viewHeight - boxHeight - margin;
  const origin = {
    0: [u, v], 90: [crop.width - v, u], 180: [crop.width - u, crop.height - v], 270: [v, crop.height - u]
  }[angle];
  return { x: crop.x + origin[0], y: crop.y + origin[1], width: boxWidth, height: boxHeight, rotate: degrees(angle), viewWidth, viewHeight };
}

export async function stampPdf(file, options, onProgress) {
  const { degrees } = await import('../vendor/pdf-lib.mjs');
  const pdf = await loadLibraryPdf(file);
  const pages = pdf.getPages();
  const textPages = new Set(parsePageRange(options.range, pages.length));
  const signaturePages = new Set(options.signature ? {
    last: [pages.length], first: [1], all: pages.map((_, index) => index + 1)
  }[options.signaturePages] : []);
  const watermark = options.watermark
    ? await textPng(options.watermark, { size: 160, color: '#1f3b2d', angle: 32 }) : undefined;
  const stamp = options.date ? await textPng(options.date, { size: 56, weight: 650, color: '#16372a', halo: true }) : undefined;
  const signature = options.signature ? await imagePng(options.signature) : undefined;
  const embedded = {
    watermark: watermark && await pdf.embedPng(watermark.bytes),
    stamp: stamp && await pdf.embedPng(stamp.bytes),
    signature: signature && await pdf.embedPng(signature.bytes)
  };
  for (const [index, page] of pages.entries()) {
    const number = index + 1;
    onProgress(number, pages.length);
    const probe = stampPlacement(page, degrees, 1, 1, 'center', 0);
    const shorter = Math.min(probe.viewWidth, probe.viewHeight);
    const margin = shorter * 0.05;
    if (watermark && textPages.has(number)) {
      const scale = Math.min(probe.viewWidth * 0.82 / watermark.width, probe.viewHeight * 0.82 / watermark.height);
      const place = stampPlacement(page, degrees, watermark.width * scale, watermark.height * scale, 'center', 0);
      page.drawImage(embedded.watermark, { ...place, opacity: options.opacity });
    }
    if (stamp && textPages.has(number)) {
      const height = Math.max(9, shorter * 0.028);
      const width = stamp.width * height / stamp.height;
      page.drawImage(embedded.stamp, stampPlacement(page, degrees, width, height, options.dateCorner, margin * 0.6));
    }
    if (signature && signaturePages.has(number)) {
      let width = probe.viewWidth * options.signatureSize;
      let height = signature.height * width / signature.width;
      const tallest = probe.viewHeight * 0.18;
      if (height > tallest) {
        width *= tallest / height;
        height = tallest;
      }
      page.drawImage(embedded.signature, stampPlacement(page, degrees, width, height, options.signaturePosition, margin));
    }
  }
  return { name: `${fileName(file)}-signed.pdf`, blob: await savePdf(pdf) };
}

export function dateStamp(date = new Date()) {
  const bangla = document.documentElement.lang === 'bn';
  const locale = bangla ? 'bn-BD' : 'en-GB';
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  return `${day.replace(',', '')}, ${time}`;
}
