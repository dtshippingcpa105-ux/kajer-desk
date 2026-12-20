import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import { servePages } from './pages-test-server.mjs';

const live = process.argv[2];
const server = live ? undefined : servePages();
const artifacts = process.env.SCANNER_TEST_OUTPUT;
let browser;

try {
  if (server && !server.listening) await new Promise(resolve => server.once('listening', resolve));
  const base = new URL(live ?? `http://127.0.0.1:${server.address().port}/kajer-desk/`);
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.platform === 'win32' ? 'msedge' : undefined });
  const context = await browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const remote = [];
  context.on('request', request => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== base.origin) remote.push(request.url()); });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 720; canvas.height = 540;
      const ctx = canvas.getContext('2d');
      const draw = () => {
        ctx.fillStyle = '#29382d'; ctx.fillRect(0, 0, 720, 540);
        ctx.fillStyle = 'white'; ctx.beginPath();
        ctx.moveTo(165, 56); ctx.lineTo(579, 83); ctx.lineTo(628, 471); ctx.lineTo(111, 484);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#333'; ctx.font = '32px sans-serif'; ctx.fillText('SCAN SAMPLE', 218, 229);
      };
      draw();
      const stream = canvas.captureStream(12);
      const track = stream.getVideoTracks()[0];
      track.getCapabilities = () => ({ torch: true });
      track.applyConstraints = async settings => { window.mockTorch = settings.advanced[0].torch; };
      const stop = track.stop.bind(track);
      const timer = setInterval(draw, 75);
      track.stop = () => { clearInterval(timer); stop(); };
      return stream;
    };
  });

  const url = new URL('#document-scanner', base);
  await page.goto(url.href);
  await page.getByRole('heading', { name: 'ডকুমেন্ট স্ক্যানার' }).waitFor();
  await page.locator('[data-lang="en"]').click();
  await page.getByRole('heading', { name: 'Document scanner' }).waitFor();
  const action = name => page.locator(`[data-action="${name}"]`);
  const choose = name => page.locator(`[data-choice="${name}"]`);
  const thumbs = page.locator('[data-page-id]');
  const status = page.locator('[data-scanner-status]');
  const input = page.locator('[data-in="files"]');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  const sourcePng = Buffer.from(await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 920; canvas.height = 670;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 920, 670);
    ctx.fillStyle = '#132219'; ctx.font = 'bold 48px sans-serif';
    ctx.fillText('KAJER DESK', 110, 172);
    ctx.fillText('SEARCHABLE SCAN', 110, 247);
    ctx.fillText('Office sample 2026', 110, 322);
    await document.fonts.load('46px "Noto Sans Bengali Variable"', 'বাংলা');
    ctx.font = '46px "Noto Sans Bengali Variable"';
    ctx.fillText('বাংলা নমুনা', 110, 415);
    return canvas.toDataURL().split(',')[1];
  }), 'base64');
  const photo = { name: 'sample.png', mimeType: 'image/png', buffer: sourcePng };

  const getDownload = async () => {
    const link = page.locator('[data-download]');
    try { await link.waitFor({ state: 'visible', timeout: 90_000 }); }
    catch (error) { throw new Error(`Download unavailable: ${await status.textContent()}; errors: ${errors.join(', ')}`, { cause: error }); }
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    if (artifacts) {
      await mkdir(artifacts, { recursive: true });
      await download.saveAs(join(artifacts, download.suggestedFilename()));
    }
    return readFile(await download.path());
  };

  await action('camera').click();
  await page.waitForFunction(() => document.querySelector('[data-camera-quad]').getAttribute('points')?.split(' ').length === 4,
    undefined, { timeout: live ? 90_000 : 20_000 });
  await action('flash').click();
  assert.equal(await page.evaluate(() => window.mockTorch), true);
  await thumbs.first().waitFor();
  await action('camera').click();
  await action('corners').click();
  const corner = page.locator('[data-corner="0"]');
  // press() alone can send a key to the previously focused button while the editor is hidden.
  await corner.waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('[data-action="straighten"]').disabled);
  await corner.focus();
  const before = await corner.evaluate(el => el.style.left);
  await corner.press('ArrowRight');
  assert.notEqual(await corner.evaluate(el => el.style.left), before, 'ArrowRight moves the first corner');
  await page.locator('.scanner-magnifier').waitFor();
  assert.ok(await page.locator('[data-original]').evaluate(image => image.complete && image.naturalWidth > 0));
  await action('straighten').click();
  const preview = page.locator('[data-preview]');
  await page.waitForFunction(() => document.querySelector('[data-preview]').width > 300);
  for (const filter of ['vivid', 'bw', 'gray', 'shadow', 'original']) {
    await choose('filter').selectOption(filter);
    await page.waitForTimeout(120);
  }
  console.log('Live frame detection, stable auto-capture, torch control, corner editing and filters passed.');

  await input.setInputFiles(photo);
  await thumbs.nth(1).waitFor();
  const firstId = await thumbs.first().getAttribute('data-page-id');
  await action('backward').click();
  assert.equal(await thumbs.nth(1).getAttribute('data-page-id'), firstId);
  await action('rotate').click();
  for (let i = 0; i < 3; i++) await action('rotate').click();
  await page.locator('.scanner-markup summary').click();
  for (const type of ['note', 'watermark']) {
    await choose('mark').selectOption(type);
    await page.locator('[data-mark-text]').fill('নমুনা');
    await preview.click({ position: { x: 100, y: type === 'note' ? 87 : 118 } });
  }
  await choose('mark').selectOption('highlight');
  const box = await preview.boundingBox();
  await page.mouse.move(box.x + 50, box.y + 60);
  await page.mouse.down(); await page.mouse.move(box.x + 155, box.y + 81); await page.mouse.up();
  await action('undo').click();
  await choose('mark').selectOption('');
  await choose('paper').selectOption('Letter');
  await page.locator('[data-kb]').fill('২০০');
  await page.locator('[data-searchable]').check();
  await page.locator('[data-doc-name]').fill('OCR test');
  await action('pdf').click();
  const output = await getDownload();
  assert.ok(output.length <= 200_000);
  const pdf = await PDFDocument.load(output);
  assert.equal(pdf.getPageCount(), 2);
  assert.deepEqual(Object.values(pdf.getPage(0).getSize()).sort(), [612, 792]);
  const text = await page.evaluate(async bytes => {
    const { openRenderedPdf } = await import('./src/files.js');
    const opened = await openRenderedPdf(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
    try { return (await (await opened.document.getPage(1)).getTextContent()).items.map(item => item.str).join(' '); }
    finally { await opened.close(); }
  }, [...output]);
  assert.match(text, /KAJER\s+DESK/i);
  assert.match(text, /বাংলা/);
  await page.locator('[data-doc-folder]').fill('Test folder');
  await action('save').click();
  await page.getByText('Document saved on this device.').waitFor();
  await page.locator('[data-doc-search]').fill('kajer');
  await page.locator('[data-library-action="open"]').waitFor();
  await page.locator('[data-kb]').fill('45');
  await page.locator('[data-doc-name]').fill('Compressed OCR');
  await action('pdf').click();
  assert.ok((await getDownload()).length <= 45_000);
  console.log('Multi-page order, Letter size, 200 KB, English and Bangla searchable text and local folder search passed.');

  await choose('mode').selectOption('id');
  await page.locator('[data-searchable]').uncheck();
  await page.locator('[data-kb]').clear();
  await page.locator('[data-doc-name]').fill('ID A4');
  await action('pdf').click();
  const idPdf = await PDFDocument.load(await getDownload());
  assert.equal(idPdf.getPageCount(), 1);
  assert.ok(Math.abs(idPdf.getPage(0).getWidth() - 595.28) < 0.03);
  await choose('mode').selectOption('signature');
  const handwriting = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 300;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 640, 300);
    ctx.strokeStyle = '#283147'; ctx.lineWidth = 9; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(90, 195); ctx.bezierCurveTo(200, -40, 283, 275, 360, 109);
    ctx.bezierCurveTo(430, -30, 394, 264, 540, 130); ctx.stroke();
    return canvas.toDataURL().split(',')[1];
  }), 'base64');
  await input.setInputFiles({ name: 'handwriting-sample.png', mimeType: 'image/png', buffer: handwriting });
  await thumbs.nth(2).waitFor();
  await action('extract').click();
  const sig = await getDownload();
  assert.equal(sig.subarray(1, 4).toString(), 'PNG');
  const alpha = await page.evaluate(async value => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${value}`)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    return [data[3], data.some((value, index) => index % 4 === 3 && value > 200)];
  }, sig.toString('base64'));
  assert.deepEqual(alpha, [0, true]);
  await action('send').click();
  await page.locator('[data-leave="discard"]').click();
  await page.getByText('scanned-signature.png', { exact: true }).waitFor();
  console.log('ID A4 export, transparent signature and job application hand-off passed.');

  await page.goto(url.href);
  const qr = Buffer.from(await page.evaluate(async () => {
    const { default: zxing } = await import('./vendor/zxing.mjs');
    const code = new zxing.QRCodeWriter().encode('Kajer Desk QR test', zxing.BarcodeFormat.QR_CODE, 320, 320, new Map());
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 320;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 320, 320); ctx.fillStyle = 'black';
    for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) if (code.get(x, y)) ctx.fillRect(x, y, 1, 1);
    return canvas.toDataURL().split(',')[1];
  }), 'base64');
  await choose('mode').selectOption('qr');
  await input.setInputFiles({ name: 'code.png', mimeType: 'image/png', buffer: qr });
  await page.waitForFunction(() => document.querySelector('[data-qr-value]').value === 'Kajer Desk QR test');
  const barcode = Buffer.from(await page.evaluate(() => {
    const digits = '5901234123457';
    const left = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
    const invert = pattern => pattern.replace(/[01]/g, bit => bit === '0' ? '1' : '0');
    const front = [...digits.slice(1, 7)].map((value, index) => 'LGGLLG'[index] === 'L'
      ? left[value] : [...invert(left[value])].reverse().join('')).join('');
    const back = [...digits.slice(7)].map(value => invert(left[value])).join('');
    const bits = `101${front}01010${back}101`;
    const canvas = document.createElement('canvas'); canvas.width = 520; canvas.height = 180;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 520, 180); ctx.fillStyle = 'black';
    [...bits].forEach((bit, index) => { if (bit === '1') ctx.fillRect(22 + 5 * index, 21, 5, 138); });
    return canvas.toDataURL().split(',')[1];
  }), 'base64');
  await input.setInputFiles({ name: 'barcode.png', mimeType: 'image/png', buffer: barcode });
  await page.waitForFunction(() => document.querySelector('[data-qr-value]').value === '5901234123457');
  await action('offline').click();
  await page.getByText('Scanner, OCR and QR tools are ready offline.', { exact: true }).waitFor({ timeout: 120_000 });
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('heading', { name: 'Document scanner' }).waitFor();
  await page.locator('[data-doc-search]').fill('Test folder');
  await page.locator('[data-library-action="open"]').click();
  await thumbs.nth(1).waitFor();
  await page.locator('[data-doc-name]').fill('offline');
  await action('pdf').click();
  assert.equal((await PDFDocument.load(await getDownload())).getPageCount(), 2);
  await action('save').click();
  await page.getByText('Document saved on this device.').waitFor();
  await page.evaluate(encoded => {
    const form = document.createElement('form');
    form.method = 'POST'; form.enctype = 'multipart/form-data'; form.action = './receive-scan';
    const input = document.createElement('input'); input.type = 'file'; input.name = 'files';
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob(encoded), value => value.charCodeAt(0))], 'shared.png', { type: 'image/png' }));
    input.files = files.files;
    form.append(input); document.body.append(form); form.submit();
  }, sourcePng.toString('base64'));
  await page.waitForURL('**/#document-scanner');
  await thumbs.first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-page-id]').length === 1);
  assert.deepEqual(remote, []);
  assert.deepEqual(errors, []);
  console.log(`QR, EAN-13, offline reload and PDF export, and offline Share Target import passed at ${url.href}`);
} finally {
  await browser?.close();
  server?.close();
}
