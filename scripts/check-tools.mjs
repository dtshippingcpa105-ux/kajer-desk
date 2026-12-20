import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright-core';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { servePages } from './pages-test-server.mjs';

// Covers PDF to long image, signing and stamping a PDF, printing results and the scanner's
// book mode, whiteboard filter and timestamp.
const server = servePages();
let browser;

async function samplePdf(count, { rotateSecond = false } = {}) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let number = 1; number <= count; number++) {
    const page = pdf.addPage([595, 842]);
    page.drawText(`Sample page ${number}`, { x: 60, y: 760, size: 28, font });
    if (rotateSecond && number === 2) page.setRotation(degrees(90));
  }
  return Buffer.from(await pdf.save());
}

async function signaturePng(page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 120;
    const context = canvas.getContext('2d');
    context.strokeStyle = '#0b2a8a';
    context.lineWidth = 8;
    context.beginPath();
    context.moveTo(20, 90);
    context.bezierCurveTo(120, 0, 200, 140, 380, 30);
    context.stroke();
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(data, 'base64');
}

async function download(page, locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), locator.click()]);
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  return { name: file.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

try {
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/kajer-desk/`;
  browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {});
  const page = await browser.newPage({ ...devices['Pixel 7'], acceptDownloads: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.__printed = 0;
    window.print = () => { window.__printed++; };
  });
  const status = page.locator('[data-status]');

  // PDF to long image: three A4 pages stacked at 900 px.
  await page.goto(`${base}#pdf-long-image`);
  await page.locator('[data-file="main"]').setInputFiles({ name: 'three.pdf', mimeType: 'application/pdf', buffer: await samplePdf(3) });
  await page.locator('button.process').click();
  await page.locator('[data-results] a.download').waitFor();
  const long = await download(page, page.locator('[data-results] a.download'));
  assert.match(long.name, /three-long\.jpg$/);
  const size = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }));
    return [bitmap.width, bitmap.height];
  }, [...long.bytes]);
  assert.equal(size[0], 900);
  assert.equal(size[1], 3 * Math.round(900 * 842 / 595) + 2 * 2);

  // Too many pages for one canvas gives a clear error instead of a broken image.
  await page.locator('[data-action="remove"]').click();
  await page.locator('[data-file="main"]').setInputFiles({ name: 'many.pdf', mimeType: 'application/pdf', buffer: await samplePdf(60) });
  await page.locator('select[name="width"]').selectOption('1400');
  await page.locator('button.process').click();
  await page.waitForFunction(() => document.querySelector('[data-status]')?.classList.contains('error'));
  assert.match(await status.innerText(), /এত পৃষ্ঠা/);

  // Print a result: every page becomes an image in the print-only container.
  await page.locator('[data-action="remove"]').click();
  await page.locator('[data-file="main"]').setInputFiles({ name: 'two.pdf', mimeType: 'application/pdf', buffer: await samplePdf(2) });
  await page.locator('select[name="width"]').selectOption('900');
  await page.locator('button.process').click();
  await page.locator('[data-print="0"]').click();
  await page.waitForFunction(() => window.__printed === 1);
  assert.equal(await page.locator('.print-root img').count(), 1);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.equal(await page.locator('.print-root').count(), 0);
  console.log('Passed: long image size, page limit error and image printing');

  // Sign, watermark and date a PDF with one rotated page; text must stay selectable.
  await page.goto(`${base}#stamp-pdf`);
  await page.locator('[data-file="main"]').setInputFiles({ name: 'contract.pdf', mimeType: 'application/pdf', buffer: await samplePdf(3, { rotateSecond: true }) });
  await page.locator('[data-file="signature"]').setInputFiles({ name: 'sign.png', mimeType: 'image/png', buffer: await signaturePng(page) });
  await page.locator('input[name="watermarkText"]').fill('অনুলিপি');
  await page.locator('input[name="dateOn"]').check();
  await page.locator('select[name="signaturePages"]').selectOption('all');
  await page.locator('button.process').click();
  await page.locator('[data-results] a.download').waitFor();
  const signed = await download(page, page.locator('[data-results] a.download'));
  assert.match(signed.name, /contract-signed\.pdf$/);
  const output = await PDFDocument.load(signed.bytes);
  assert.equal(output.getPageCount(), 3);
  assert.equal(output.getPage(1).getRotation().angle, 90);
  const text = await page.evaluate(async bytes => {
    const pdfjs = await import('./vendor/pdfjs.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', document.baseURI).href;
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
    const content = await (await pdf.getPage(1)).getTextContent();
    const operators = await (await pdf.getPage(2)).getOperatorList();
    return { text: content.items.map(item => item.str).join(' '), images: operators.fnArray.filter(fn => fn === pdfjs.OPS.paintImageXObject).length };
  }, [...signed.bytes]);
  assert.match(text.text, /Sample page 1/);
  assert.equal(text.images, 3);

  // Nothing chosen gives a clear message.
  await page.locator('[data-file-list="signature"] [data-action="remove"]').click();
  await page.locator('input[name="watermarkOn"]').uncheck();
  await page.locator('input[name="dateOn"]').uncheck();
  await page.locator('button.process').click();
  await page.waitForFunction(() => document.querySelector('[data-status]')?.classList.contains('error'));
  assert.match(await status.innerText(), /অন্তত একটি/);
  console.log('Passed: signature, Bangla watermark and date on every page, rotated page and empty-choice error');

  // Scanner book mode: one landscape spread becomes two portrait pages, with a whiteboard filter and timestamp.
  await page.goto(`${base}#document-scanner`);
  await page.locator('[data-choice="mode"]').selectOption('book');
  assert.match(await page.locator('[data-mode-hint]').innerText(), /দুই পাতা/);
  const spread = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 1000;
    const context = canvas.getContext('2d');
    context.fillStyle = '#f4f1e8';
    context.fillRect(0, 0, 1600, 1000);
    context.fillStyle = '#222';
    context.font = '48px sans-serif';
    context.fillText('Left page', 200, 200);
    context.fillText('Right page', 1000, 200);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  await page.locator('[data-in="files"]').setInputFiles({ name: 'spread.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(spread, 'base64') });
  await page.locator('[data-choice="filter"]').waitFor({ state: 'visible' });
  await page.locator('[data-choice="filter"]').selectOption('whiteboard');
  await page.locator('[data-stamp]').check();
  await page.locator('[data-action="pdf"]').click();
  await page.locator('[data-output] a[data-download]').waitFor({ state: 'visible' });
  const book = await download(page, page.locator('[data-output] a[data-download]'));
  const bookPdf = await PDFDocument.load(book.bytes);
  assert.equal(bookPdf.getPageCount(), 2);
  for (const pdfPage of bookPdf.getPages()) {
    const { width, height } = pdfPage.getSize();
    assert.ok(height > width, 'each book page is portrait');
  }
  // Tool links only change the hash, so the page and its print counter persist.
  await page.evaluate(() => { window.__printed = 0; });
  await page.locator('[data-action="print"]').click();
  await page.waitForFunction(() => window.__printed === 1);
  assert.equal(await page.locator('.print-root img').count(), 2);
  console.log('Passed: book spread split into two pages with whiteboard filter, timestamp and printing');

  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.close();
}
