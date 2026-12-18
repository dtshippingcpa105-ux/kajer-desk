import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import { makeWordFixture } from './office-fixtures.mjs';

function servePages() {
  const mime = { css: 'text/css', html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', svg: 'image/svg+xml', woff2: 'font/woff2' };
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (request.method !== 'GET' || !path.startsWith('/kajer-desk/')) return response.writeHead(404).end();
    const file = path.slice('/kajer-desk/'.length) || 'index.html';
    try {
      const bytes = await readFile(new URL(`../dist-pages/${file}`, import.meta.url));
      response.writeHead(200, { 'Content-Type': mime[file.split('.').pop()] ?? 'application/octet-stream' }).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  return server.listen(0, '127.0.0.1');
}

const publicUrl = process.argv[2];
const server = publicUrl ? undefined : servePages();
let browser;

try {
  if (server && !server.listening) await new Promise(resolve => server.once('listening', resolve));
  const url = new URL(publicUrl ?? `http://127.0.0.1:${server.address().port}/kajer-desk/`);
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.platform === 'win32' ? 'msedge' : undefined });
  const page = await browser.newPage({ ...devices['Pixel 7'], acceptDownloads: true });
  const prohibited = [];
  await page.route('**/*', route => {
    const request = route.request();
    if (request.method() === 'GET' && new URL(request.url()).origin === url.origin) return route.continue();
    prohibited.push([request.method(), request.url()]);
    return route.abort();
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const status = page.locator('[data-status]');
  const processButton = page.locator('button.process');
  const input = page.locator('[data-file="main"]');
  await page.goto(url.href);
  await page.locator('a[href="#word-to-pdf"]').click();
  await page.getByRole('heading', { name: 'Word থেকে PDF' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  await input.setInputFiles({ name: 'broken.docx', mimeType, buffer: Buffer.from('invalid') });
  await processButton.click();
  await page.getByText('একটি বৈধ DOCX ফাইল বেছে নিন।').waitFor();

  async function convert(name, options, expectedPages) {
    const buffer = await makeWordFixture(options);
    await input.setInputFiles({ name: `${name}.docx`, mimeType, buffer });
    await processButton.click();
    const link = page.locator(`a[download="${name}.pdf"]`);
    try {
      await link.waitFor({ timeout: 25_000 });
    } catch (error) {
      throw new Error(`Conversion did not finish: ${await status.textContent()}`, { cause: error });
    }
    const details = page.locator('[data-pdf-result-preview]');
    await details.locator('summary').click();
    const preview = details.locator('canvas');
    await preview.waitFor();
    const tableLines = await preview.evaluate(canvas => {
      const { width, height } = canvas;
      const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
      let lines = 0;
      for (let y = 0; y < height; y++) {
        let run = 0;
        for (let x = 0; x < width; x++) {
          run = data[(y * width + x) * 4] < 120 ? run + 1 : 0;
          if (run <= width * 0.35) continue;
          lines++;
          break;
        }
      }
      return lines;
    });
    assert.ok(tableLines >= 3, 'The preview should contain the horizontal table borders.');
    if (expectedPages > 1) {
      await details.locator('[data-preview-next]').click();
      await details.locator('canvas[aria-label="Page 2"]').waitFor();
    }
    const downloaded = page.waitForEvent('download');
    await link.click();
    const output = await downloaded;
    const bytes = await readFile(await output.path());
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(), expectedPages);
    assert.ok(pdf.getPages().every(pdfPage => Math.abs(pdfPage.getWidth() - 595) < 2 && Math.abs(pdfPage.getHeight() - 842) < 2));
    if (process.env.WORD_TEST_OUTPUT) {
      await mkdir(process.env.WORD_TEST_OUTPUT, { recursive: true });
      await output.saveAs(join(process.env.WORD_TEST_OUTPUT, `${name}.pdf`));
    }
  }

  await convert('bangla-table', { font: 'Noto Sans Bengali' }, 1);
  await page.locator('[data-lang="en"]').click();
  await page.getByRole('heading', { name: 'Word to PDF' }).waitFor();
  await convert('bangla-long-table', { font: 'Sample Unavailable Bangla Font', extraRows: 38 }, 2);
  assert.deepEqual(prohibited, []);
  assert.deepEqual(errors, []);
  console.log(`Word → PDF verified on a 393px mobile viewport at ${url.href}`);
} finally {
  await browser?.close();
  server?.close();
}
