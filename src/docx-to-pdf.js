import { PDFDocument } from '../vendor/pdf-lib.mjs';
import { renderAsync } from '../vendor/docx-preview.mjs';
import html2canvas from '../vendor/html2canvas.mjs';
import { fileName, ToolError } from './files.js';

const maxPages = 40;
const pointsPerPixel = 72 / 96;
const bengaliFont = 'Kajer Desk Bengali';

function checkZip(buffer) {
  const bytes = new DataView(buffer);
  // Check the central directory before decompressing the DOCX on a phone.
  for (let end = bytes.byteLength - 22; end >= Math.max(0, bytes.byteLength - 65_557); end--) {
    if (bytes.getUint32(end, true) !== 0x06054b50 || end + 22 + bytes.getUint16(end + 20, true) !== bytes.byteLength) continue;
    const entries = bytes.getUint16(end + 10, true);
    let offset = bytes.getUint32(end + 16, true);
    let inflatedSize = 0;
    if (entries > 3000) throw new ToolError('wordBrowserLimit');
    for (let index = 0; index < entries; index++) {
      if (offset + 46 > end || bytes.getUint32(offset, true) !== 0x02014b50) throw new ToolError('wordInvalidDocx');
      inflatedSize += bytes.getUint32(offset + 24, true);
      if (inflatedSize > 100_000_000) throw new ToolError('wordBrowserLimit');
      offset += 46 + bytes.getUint16(offset + 28, true) + bytes.getUint16(offset + 30, true) + bytes.getUint16(offset + 32, true);
    }
    return;
  }
  throw new ToolError('wordInvalidDocx');
}

function renderFrame() {
  const frame = document.createElement('iframe');
  frame.title = 'Word document rendering';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:2400px;height:1600px;border:0;pointer-events:none';
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src 'self' data: blob:; frame-src about:">
    </head><body></body></html>`;
  return frame;
}

async function prepareLayout(frame, bytes) {
  const doc = frame.contentDocument;
  const styles = doc.createElement('div');
  const content = doc.createElement('div');
  doc.body.append(styles, content);
  try {
    await renderAsync(bytes, content, styles, {
      inWrapper: false, useBase64URL: true, renderAltChunks: false, ignoreLastRenderedPageBreak: false
    });
  } catch {
    throw new ToolError('wordInvalidDocx');
  }
  const style = doc.createElement('style');
  const fontUrl = new URL('../fonts/bengali.woff2', import.meta.url);
  style.textContent = `@font-face { font-family: '${bengaliFont}'; src: url('${fontUrl}') format('woff2'); font-weight: 100 900;
      unicode-range: U+0951-0952, U+0964-0965, U+0980-09FF, U+1CD0-1CF9, U+200C-200D, U+20B9, U+25CC, U+A8F1; }
    body { margin: 0; } section.docx { width: 210mm; min-height: 297mm; background: white; }`;
  doc.head.append(style);

  const textNodes = doc.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  const fallbackStyles = new Map();
  for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) {
    if (!/[\u0980-\u09FF]/u.test(node.data) || fallbackStyles.has(node.parentElement)) continue;
    const { fontFamily, wordSpacing } = frame.contentWindow.getComputedStyle(node.parentElement);
    const families = fontFamily.replace(/(?:^|,\s*)(?:serif|sans-serif|system-ui|monospace|cursive|fantasy)(?=,|$)/gi, '');
    fallbackStyles.set(node.parentElement, { family: `${families ? `${families}, ` : ''}'${bengaliFont}', sans-serif`, wordSpacing });
  }
  for (const [node, { family, wordSpacing }] of fallbackStyles) {
    node.style.fontFamily = family;
    // Keep Bengali words distinct when the canvas renderer paints them in separate runs.
    if (wordSpacing === 'normal') node.style.wordSpacing = '0.12em';
  }
  if (fallbackStyles.size) await doc.fonts.load(`16px '${bengaliFont}'`, 'বাংলা');
  await Promise.all(Array.from(content.querySelectorAll('img'), image => image.decode().catch(() => {})));
  await doc.fonts.ready;
  const sections = Array.from(content.querySelectorAll(':scope > section.docx'));
  if (!sections.length) throw new ToolError('wordInvalidDocx');
  return sections;
}

function pageRegions(section) {
  const style = section.ownerDocument.defaultView.getComputedStyle(section);
  const { top, width: layoutWidth, height: layoutHeight } = section.getBoundingClientRect();
  const width = Math.ceil(layoutWidth);
  const height = Math.round(parseFloat(style.minHeight));
  const total = Math.ceil(layoutHeight);
  if (!width || !height || Math.max(width, height) > 2400 || total > height * maxPages) {
    throw new ToolError('wordBrowserLimit');
  }
  if (total <= height + 1) return [{ section, width, height, start: 0, length: height, inset: 0 }];

  const topMargin = Math.round(parseFloat(style.paddingTop));
  const bottomMargin = Math.round(parseFloat(style.paddingBottom));
  if (height - topMargin - bottomMargin < 80) throw new ToolError('wordBrowserLimit');
  const breaks = Array.from(section.querySelectorAll('article > *, tr, footer'), node =>
    Math.floor(node.getBoundingClientRect().top - top)).sort((a, b) => a - b);
  const end = total - bottomMargin;
  const regions = [];
  for (let start = 0; start < end;) {
    const inset = start ? topMargin : 0;
    const limit = Math.min(end, start + height - inset - bottomMargin);
    // Prefer a paragraph or table-row boundary when there is room on this page.
    const next = limit === end ? end : breaks.findLast(point => point <= limit && point > start + 40) ?? limit;
    regions.push({ section, width, height, start, length: next - start, inset });
    if (regions.length > maxPages) throw new ToolError('wordBrowserLimit');
    start = next;
  }
  return regions;
}

async function addPage(pdf, region) {
  const { section, width, height, start, length, inset } = region;
  const canvas = await html2canvas(section, {
    width, height: length, y: start, scale: Math.min(2, 2000 / Math.max(width, length)),
    scrollX: 0, scrollY: 0, logging: false, backgroundColor: '#ffffff'
  });
  try {
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.94));
    if (!jpeg) throw new ToolError('wordBrowserError');
    const image = await pdf.embedJpg(await jpeg.arrayBuffer());
    const page = pdf.addPage([width * pointsPerPixel, height * pointsPerPixel]);
    page.drawImage(image, {
      x: 0, y: (height - inset - length) * pointsPerPixel,
      width: width * pointsPerPixel, height: length * pointsPerPixel
    });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function docxToPdf(file, onProgress, signal) {
  const bytes = await file.arrayBuffer();
  checkZip(bytes);
  signal.throwIfAborted();
  const frame = renderFrame();
  let abort;
  try {
    await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      frame.addEventListener('load', resolve, { once: true });
      signal.addEventListener('abort', abort, { once: true });
      document.body.append(frame);
    });
    signal.removeEventListener('abort', abort);
    const sections = await prepareLayout(frame, bytes);
    const regions = sections.flatMap(pageRegions);
    if (regions.length > maxPages) throw new ToolError('wordBrowserLimit');
    const pdf = await PDFDocument.create();
    for (const [index, region] of regions.entries()) {
      onProgress(index + 1, regions.length);
      await addPage(pdf, region);
    }
    signal.throwIfAborted();
    const blob = new Blob([await pdf.save()], { type: 'application/pdf' });
    return { name: `${fileName(file)}.pdf`, blob };
  } catch (error) {
    if (error instanceof ToolError || signal.aborted) throw error;
    throw new ToolError('wordBrowserError');
  } finally {
    signal.removeEventListener('abort', abort);
    frame.remove();
  }
}
