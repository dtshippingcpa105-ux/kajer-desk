import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import JSZip from 'jszip';
import { makeWordFixture } from './office-fixtures.mjs';

const port = process.env.TEST_PORT ?? '4175';
const origin = `http://127.0.0.1:${port}`;
const preview = fileURLToPath(new URL('./preview.mjs', import.meta.url));
const server = spawn(process.execPath, [preview, port], { stdio: ['ignore', 'ignore', 'inherit'] });
const pngFile = (name, buffer) => ({ name, buffer, mimeType: 'image/png' });
const pdfFile = (name, buffer) => ({ name, buffer, mimeType: 'application/pdf' });
const screenshotDir = process.env.SCREENSHOT_DIR;
let browser;

async function verifyPreview() {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (server.exitCode !== null) throw new Error('Preview process stopped.');
    const response = await fetch(origin).catch(() => null);
    if (response?.ok) return;
    await delay(100);
  }
  throw new Error('Preview server did not start.');
}

async function createPng(page, width, height, ink) {
  const data = await page.evaluate(({ width, height, ink }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    const pixels = context.createImageData(width, height);
    let seed = 137;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const offset = seed % 49;
      pixels.data[i] = 204 + offset;
      pixels.data[i + 1] = 180 + (seed >>> 8) % 50;
      pixels.data[i + 2] = 194 + (seed >>> 16) % 52;
      pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    context.fillStyle = ink;
    context.fillRect(width * 0.13, height * 0.28, width * 0.68, height * 0.33);
    return canvas.toDataURL('image/png').split(',')[1];
  }, { width, height, ink });
  return Buffer.from(data, 'base64');
}

async function createPdf(dimensions, image) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const photo = image ? await document.embedPng(image) : null;
  for (const [index, dimension] of dimensions.entries()) {
    const [width, height] = dimension;
    const page = document.addPage(dimension);
    if (photo && !index) page.drawImage(photo, { x: 0, y: 0, width, height });
    page.drawText(`Fixture page ${index + 1}`, { x: 15, y: 25, size: 15, font });
  }
  return Buffer.from(await document.save());
}

async function jpegDimensions(page, bytes) {
  assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8');
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
    const result = [bitmap.width, bitmap.height];
    bitmap.close();
    return result;
  }, bytes.toString('base64'));
}

async function download(page, name) {
  const link = page.locator('a[download]').filter({ visible: true }).and(page.locator(`[download="${name}"]`));
  await link.waitFor().catch(async error => {
    const status = await page.locator('[data-status]').textContent();
    const names = await page.locator('a[download]').evaluateAll(links => links.map(link => link.download));
    throw new Error(`Expected ${name}. Status: ${status}. Downloads: ${names.join(', ')}`, { cause: error });
  });
  const [event] = await Promise.all([page.waitForEvent('download'), link.click()]);
  assert.equal(event.suggestedFilename(), name);
  return readFile(await event.path());
}

async function pageWidths(bytes) {
  const pdf = await PDFDocument.load(bytes);
  return pdf.getPages().map(page => page.getWidth());
}

try {
  await verifyPreview();
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.platform === 'win32' ? 'msedge' : undefined });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, acceptDownloads: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const browserErrors = [];
  const remoteRequests = [];
  page.on('pageerror', error => browserErrors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' || message.type() === 'warning') console.error(`Browser: ${message.text()}`);
  });
  page.on('response', response => {
    if (response.status() >= 400) console.error(`HTTP ${response.status()}: ${response.url()}`);
  });
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(`${origin}/`)) remoteRequests.push(request.url());
  });

  const route = async id => {
    await page.evaluate(id => { location.hash = id; }, id);
    await page.locator(`.workspace h1[data-t="${id}"]`).waitFor();
  };
  const upload = (sample, slot = 'main') => page.locator(`[data-file="${slot}"]`).setInputFiles(sample);
  const run = () => page.locator('button[type=submit]').click();
  await page.goto(origin);
  assert.equal(await page.locator('html').getAttribute('lang'), 'bn');
  assert.match(await page.title(), /^WorkNest · /);
  assert.equal(await page.locator('.site-header .brand').innerText(), 'WorkNest');
  await page.waitForFunction(() => [...document.querySelectorAll('.brand-mark, .art-brand img')]
    .every(image => image.complete && image.naturalWidth > 0));
  const branding = await page.evaluate(async () => {
    const manifest = await fetch(document.querySelector('link[rel=manifest]').href).then(response => response.json());
    return {
      name: manifest.short_name,
      favicon: document.querySelector('link[rel=icon]').getAttribute('href'),
      iconPurposes: manifest.icons.map(icon => icon.purpose)
    };
  });
  assert.deepEqual(branding, { name: 'WorkNest', favicon: './assets/brand/worknest-64.png', iconPurposes: ['any', 'any', 'maskable'] });
  assert.equal(await page.locator('.tool-card').count(), 12);
  await page.locator('#tool-search').fill('teletalk');
  assert.equal(await page.locator('.tool-card').count(), 1);
  await page.locator('#tool-search').clear();
  await page.locator('[data-filter=image]').click();
  assert.equal(await page.locator('.tool-card').count(), 2);
  await page.locator('[data-filter=text]').click();
  assert.equal(await page.locator('.tool-card').count(), 2);
  assert.match(await page.locator('.tool-card h3').first().innerText(), /বিজয়/);
  await page.locator('[data-filter=all]').click();
  await page.evaluate(() => document.fonts.ready);
  if (screenshotDir) {
    await mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, 'kajer-desk-desktop.png'), fullPage: true });
  }
  await page.locator('[data-lang=en]').click();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.match(await page.title(), /^WorkNest · /);
  assert.equal(await page.locator('.hero-tagline').innerText(), 'Your Everyday Workspace');
  assert.match(await page.locator('h1').innerText(), /Everyday file tasks/);
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  console.log('Passed: browsing, search, filters and persistent language switching');

  const firstImage = await createPng(page, 1000, 740, '#265337');
  const secondImage = await createPng(page, 400, 600, '#2c466d');
  const scanned = await createPdf([[360, 240], [240, 360], [280, 210]], firstImage);
  const secondPdf = await createPdf([[178, 302]]);

  await route('compress-pdf');
  await upload(pdfFile('scan.pdf', scanned));
  await run();
  const compressed = await download(page, 'scan-compressed.pdf').catch(async error => {
    const detail = await page.evaluate(async encoded => {
      const file = new File([await (await fetch(`data:application/pdf;base64,${encoded}`)).blob()], 'scan.pdf');
      const { compressPdf } = await import('/src/files.js');
      try {
        const result = await compressPdf(file, 'balanced', () => {});
        return `${result.name}: ${result.blob.size} bytes`;
      } catch (failure) {
        return failure.stack;
      }
    }, scanned.toString('base64'));
    throw new Error(`${error.message}\n${detail}`, { cause: error });
  });
  assert.ok(compressed.length < scanned.length);
  assert.deepEqual(await pageWidths(compressed), [360, 240, 280]);
  console.log('Passed: Compress PDF produces a smaller, readable PDF');

  await page.locator('[data-target="500"]').click();
  assert.equal(await page.locator('[name=targetKb]').inputValue(), '500');
  assert.equal(await page.locator('[data-target="500"]').getAttribute('aria-pressed'), 'true');
  const targetKb = Math.max(8, Math.floor(compressed.length * 0.76 / 1000));
  const banglaTarget = String(targetKb).replace(/\d/g, digit => '০১২৩৪৫৬৭৮৯'[Number(digit)]);
  await page.locator('[name=targetKb]').fill(banglaTarget);
  await run();
  const limited = await download(page, 'scan-compressed.pdf');
  assert.ok(limited.length <= targetKb * 1000);
  assert.ok(limited.length < compressed.length);
  assert.deepEqual(await pageWidths(limited), [360, 240, 280]);
  await page.locator('[data-pdf-result-preview] summary').click();
  await page.locator('[data-pdf-result-preview] canvas[aria-label="Page 1"]').waitFor();
  await page.getByRole('button', { name: 'Next page' }).click();
  await page.locator('[data-pdf-result-preview] canvas[aria-label="Page 2"]').waitFor();
  await page.locator('[name=targetKb]').fill('১');
  await run();
  await page.getByText('This limit could not be reached without reducing clarity further.', { exact: false }).waitFor();
  assert.equal(await page.locator('a[download]').count(), 0);
  await page.locator('[name=mode]').selectOption('preserve');
  await page.locator('[name=targetKb]').fill(banglaTarget);
  await run();
  await page.getByText('This limit could not be reached while keeping text selectable.', { exact: false }).waitFor();
  assert.equal(await page.locator('a[download]').count(), 0);
  await upload(pdfFile('second.pdf', secondPdf));
  await page.locator('[data-target="200"]').click();
  await run();
  assert.deepEqual(await download(page, 'second.pdf'), secondPdf);
  console.log(`Passed: custom PDF target ${targetKb} KB (result ${limited.length} bytes), presets, impossible targets and the original within limit`);

  await route('image-to-pdf');
  await upload([pngFile('landscape.png', firstImage), pngFile('portrait.png', secondImage)]);
  await page.getByRole('button', { name: 'Move later · landscape.png' }).click();
  await run();
  const imagePdf = await download(page, 'images.pdf');
  const imagePages = (await PDFDocument.load(imagePdf)).getPages();
  assert.equal(imagePages.length, 2);
  assert.ok(imagePages[0].getWidth() < imagePages[0].getHeight());
  assert.ok(imagePages[1].getWidth() > imagePages[1].getHeight());
  console.log('Passed: Image to PDF preserves the chosen order and orientation');

  await route('merge-pdf');
  await upload([pdfFile('scan.pdf', scanned), pdfFile('second.pdf', secondPdf)]);
  await page.getByRole('button', { name: 'Move earlier · second.pdf' }).click();
  await run();
  assert.deepEqual(await pageWidths(await download(page, 'merged.pdf')), [178, 360, 240, 280]);
  console.log('Passed: Merge PDF includes pages from both files in the chosen order');

  await route('pdf-to-jpg');
  await upload(pdfFile('scan.pdf', scanned));
  await page.locator('[name=pages]').fill('8');
  await run();
  await page.getByText('Enter existing pages or valid ranges', { exact: false }).waitFor();
  await page.locator('[name=pages]').fill('৩, ১');
  await run();
  const zippedJpgs = await JSZip.loadAsync(await download(page, 'scan-jpg.zip'));
  assert.deepEqual(Object.keys(zippedJpgs.files), ['scan-page-3.jpg', 'scan-page-1.jpg']);
  const jpg = await download(page, 'scan-page-3.jpg');
  assert.deepEqual(await jpegDimensions(page, jpg), [560, 420]);
  console.log('Passed: PDF to JPG validates ranges and downloads both individual JPGs and ZIP');

  await route('resize-image');
  await upload(pngFile('landscape.png', firstImage));
  await page.locator('[data-image-preview=main]').waitFor();
  await page.locator('[name=width]').fill('৩২০');
  await page.locator('[name=height]').fill('200');
  await page.locator('[name=maxKb]').fill('8');
  await run();
  const resized = await download(page, 'landscape-320x200.jpg');
  assert.ok(resized.length <= 8000);
  assert.deepEqual(await jpegDimensions(page, resized), [320, 200]);
  console.log('Passed: Image resize and compression meet pixel and KB limits');

  const mobile = { width: 390, height: 844 };
  await page.setViewportSize(mobile);
  await route('job-photo');
  await upload(pngFile('portrait.png', secondImage), 'photo');
  await upload(pngFile('landscape.png', firstImage), 'signature');
  await upload([pdfFile('scan.pdf', scanned), pngFile('certificate.png', secondImage)], 'documents');
  await page.locator('[data-image-preview=signature]').waitFor();
  await page.getByRole('button', { name: 'Move earlier · certificate.png' }).click();
  await page.locator('[name=documentKb]').fill('৭৫');
  await run();
  const photo = await download(page, 'job-photo.jpg');
  const signature = await download(page, 'job-signature.jpg');
  const jobDocument = await download(page, 'job-documents.pdf');
  const jobZip = await JSZip.loadAsync(await download(page, 'job-application.zip'));
  assert.ok(photo.length <= 100_000);
  assert.ok(signature.length <= 60_000);
  assert.ok(jobDocument.length <= 75_000);
  assert.deepEqual(await jpegDimensions(page, photo), [300, 300]);
  assert.deepEqual(await jpegDimensions(page, signature), [300, 80]);
  assert.deepEqual((await pageWidths(jobDocument)).map(Math.round), [595, 360, 240, 280]);
  assert.deepEqual(Object.keys(jobZip.files), ['job-photo.jpg', 'job-signature.jpg', 'job-documents.pdf']);
  assert.deepEqual(await jobZip.file('job-documents.pdf').async('nodebuffer'), jobDocument);
  await page.locator('[data-pdf-result-preview] summary').click();
  await page.locator('[data-pdf-result-preview] canvas[aria-label="Page 1"]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'kajer-desk-job-pack.png'), fullPage: true });
  await page.locator('.job-uploads summary').first().click();
  await page.locator('[name=photoWidth]').fill('২৪০');
  await page.locator('[name=photoHeight]').fill('320');
  await page.locator('[name=photoMaxKb]').fill('30');
  await run();
  const customPhoto = await download(page, 'job-photo.jpg');
  assert.ok(customPhoto.length <= 30_000);
  assert.deepEqual(await jpegDimensions(page, customPhoto), [240, 320]);
  console.log(`Passed: job pack, verified JPG dimensions and limits, ${jobDocument.length} byte supporting PDF in selected order, individual and ZIP downloads, and custom photo settings`);

  await route('bijoy-unicode');
  const sourceText = page.locator('#converter-input');
  const resultText = page.locator('#converter-output');
  await run();
  await page.getByText('Paste some text first.').waitFor();
  await page.getByRole('button', { name: 'Use example' }).click();
  await run();
  await page.getByText('Conversion complete.').waitFor();
  assert.equal(await resultText.inputValue(), 'আমার সোনার বাংলা');
  await page.getByRole('button', { name: 'Copy result' }).click();
  await page.getByText('Result copied.').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'আমার সোনার বাংলা');
  await sourceText.fill('GB file wU download Kiæb');
  await page.getByRole('checkbox', { name: 'Try to keep English words' }).check();
  await run();
  await page.getByText('Conversion complete.').waitFor();
  assert.equal(await resultText.inputValue(), 'এই file টি download করুন');
  await page.getByRole('checkbox', { name: 'Try to keep English words' }).uncheck();
  await page.getByRole('button', { name: 'Unicode → Bijoy' }).click();
  const unicode = 'বাংলাদেশের ক্ষুদ্র কৃষক, শ্রদ্ধা, জ্ঞান ও রাষ্ট্র।\nকর্ম, প্রার্থনা এবং ঐক্য ২০২৬।';
  const bijoy = 'evsjv‡`‡ki ÿy`ª K…lK, kª×v, Ávb I ivóª|\nKg©, cÖv_©bv Ges HK¨ 2026|';
  await sourceText.fill(unicode);
  await run();
  await page.getByText('Conversion complete.').waitFor();
  assert.equal(await resultText.inputValue(), bijoy);
  await page.getByRole('button', { name: 'Bijoy → Unicode' }).click();
  await sourceText.fill(bijoy);
  await run();
  await page.getByText('Conversion complete.').waitFor();
  assert.equal((await resultText.inputValue()).normalize('NFC'), unicode.normalize('NFC'));
  await page.locator('[data-lang=bn]').click();
  assert.equal(await resultText.inputValue(), unicode);
  await page.getByText('রূপান্তর সম্পন্ন।').waitFor();
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'kajer-desk-bijoy.png'), fullPage: true });
  await page.locator('[data-lang=en]').click();
  console.log('Passed: Bijoy to Unicode and Unicode to Bijoy, mixed-language option, Bengali conjuncts, digits, multiple lines and clipboard');

  await route('organize-pdf');
  await upload(pdfFile('scan.pdf', scanned));
  await page.locator('[data-page-preview] canvas').waitFor();
  await page.getByRole('button', { name: 'Move earlier · Page 3' }).click();
  await page.getByRole('button', { name: 'Remove · Page 1' }).click();
  await page.getByRole('button', { name: 'Rotate 90° · Page 3' }).click();
  await run();
  const changed = await PDFDocument.load(await download(page, 'scan-organized.pdf'));
  assert.deepEqual(changed.getPages().map(item => [item.getWidth(), item.getRotation().angle]), [[280, 90], [240, 0]]);
  await page.locator('[name=output]').selectOption('split');
  await run();
  const split = await JSZip.loadAsync(await download(page, 'scan-split.zip'));
  assert.deepEqual(Object.keys(split.files), ['page-001.pdf', 'page-002.pdf']);
  assert.deepEqual(await pageWidths(await split.file('page-001.pdf').async('uint8array')), [280]);
  console.log('Passed: Organize PDF previews, reorders, rotates, removes and splits pages');

  await page.setViewportSize(mobile);
  await route('word-to-pdf');
  await upload({
    name: 'bangla-office-sample.docx', buffer: await makeWordFixture(),
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
  await run();
  await page.locator('[download="bangla-office-sample.pdf"]').waitFor({ timeout: 95_000 });
  const wordPdf = await download(page, 'bangla-office-sample.pdf');
  const wordPdfText = await page.evaluate(async bytes => {
    const { openRenderedPdf } = await import('/src/files.js');
    const { document: pdf, close } = await openRenderedPdf(new Blob([new Uint8Array(bytes)]));
    try {
      const first = await pdf.getPage(1);
      const { items } = await first.getTextContent();
      return items.map(item => item.str).join(' ');
    } finally {
      await close();
    }
  }, [...wordPdf]);
  assert.match(wordPdfText, /ব\s*াংলা/);
  assert.match(wordPdfText, /Quantity/);
  assert.match(wordPdfText, /24/);
  await page.locator('[data-pdf-result-preview] summary').click();
  await page.locator('[data-pdf-result-preview] canvas').waitFor();
  console.log('Passed: mobile Word to PDF, selectable Bangla text and bordered table fixture');

  await route('pdf-to-word');
  await upload(pdfFile('bangla-office-sample.pdf', wordPdf));
  await run();
  await page.locator('[download="bangla-office-sample.docx"]').waitFor({ timeout: 95_000 });
  const wordResult = await JSZip.loadAsync(await download(page, 'bangla-office-sample.docx'));
  const wordXml = await wordResult.file('word/document.xml').async('string');
  assert.match(wordXml.replace(/<[^>]*>/g, ''), /বাংলা/);
  assert.match(wordXml, /<w:tbl>/);
  assert.match(wordXml, /w:ascii="Nirmala UI"/);
  assert.match(wordXml.replace(/<[^>]*>/g, ''), /Quantity/);
  console.log('Passed: mobile PDF to Word returns editable Bangla text and an editable Word table');

  await route('scan-text');
  await page.locator('#scan-file').setInputFiles(pdfFile('bangla-office-sample.pdf', wordPdf));
  await page.locator('[name=language]').selectOption('ben+eng');
  await run();
  const recognized = page.locator('#scan-output');
  await recognized.waitFor({ timeout: 75_000 });
  assert.match(await recognized.inputValue(), /বাংলা/);
  assert.match(await recognized.inputValue(), /Quantity/i);
  assert.match(await recognized.inputValue(), /24/);
  console.log('Passed: Bengali and English OCR recover text and cell values from the bilingual PDF table');

  const englishScan = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 980;
    canvas.height = 380;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#141414';
    ctx.font = '56px Arial';
    ctx.fillText('This is a book.', 65, 122);
    ctx.fillText('The school is open.', 65, 208);
    return canvas.toDataURL().split(',')[1];
  });
  await page.locator('#scan-camera').setInputFiles(pngFile('english-camera.png', Buffer.from(englishScan, 'base64')));
  assert.equal(await page.locator('#scan-camera').getAttribute('capture'), 'environment');
  await page.locator('[data-scan-direct]').click();
  const banglaResult = page.locator('#scan-translation');
  await banglaResult.or(page.locator('[data-scan-status].error')).waitFor({ timeout: 120_000 });
  assert.equal(await page.locator('[data-scan-status].error').count(), 0, await page.locator('[data-scan-status]').textContent());
  assert.match(await recognized.inputValue(), /This is a book\./i);
  assert.match(await banglaResult.inputValue(), /বই/);
  assert.match(await banglaResult.inputValue(), /স্কুল|বিদ্যালয়|বিদ্যালয়/);
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'kajer-desk-scan-translation.png'), fullPage: true });
  console.log('Passed: mobile camera-input OCR and local English-to-Bangla translation');

  for (const width of [320, 390]) {
    await page.setViewportSize({ ...mobile, width });
    for (const lang of ['bn', 'en']) {
      await page.locator(`[data-lang=${lang}]`).click();
      for (const id of ['document-scanner', 'compress-pdf', 'image-to-pdf', 'merge-pdf', 'pdf-to-jpg', 'resize-image', 'job-photo', 'organize-pdf', 'bijoy-unicode', 'word-to-pdf', 'pdf-to-word', 'scan-text']) {
        await route(id);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width} ${lang} ${id}`);
      }
      await page.evaluate(() => { location.hash = 'home'; });
      await page.locator('.hero h1').waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width} ${lang} home`);
    }
  }
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'kajer-desk-mobile.png'), fullPage: true });
  assert.deepEqual(browserErrors, []);
  assert.deepEqual(remoteRequests, []);
  console.log('Passed: both languages at mobile width, no browser errors and zero external HTTP requests');
} finally {
  await browser?.close();
  server.kill();
}
