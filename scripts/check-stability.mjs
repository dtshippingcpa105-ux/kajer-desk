import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { tools } from '../src/content.js';
import { selectSharedFiles } from '../src/share-selection.js';
import { servePages } from './pages-test-server.mjs';

const photo = size => ({ type: 'image/png', size });
const batch = selectSharedFiles([photo(40e6), photo(39e6), photo(2e6), photo(1e6), photo(40e6 + 1), photo(0), { size: 2, type: 'text/plain' }]);
assert.deepEqual(batch.files.map(file => file.size), [40e6, 39e6, 1e6]);
assert.deepEqual(batch.counts, { total: 7, invalid: 2, large: 2, limit: 0 });
const worker = await readFile(new URL('../dist-pages/sw.js', import.meta.url), 'utf8');
let version = 'first', broken = false;
const server = servePages((path, response) => {
  if (path.endsWith('/sw.js')) {
    response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
    response.end(worker.replace(/const build = .*?;/, 'const build = ' + JSON.stringify(version) + ';'));
    return true;
  }
  if (broken && path.endsWith('/vendor/opencv.mjs')) {
    response.writeHead(503).end();
    return true;
  }
});
let browser;
try {
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/kajer-desk/';
  const url = base + '#document-scanner';
  browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.platform === 'win32' ? 'msedge' : undefined });
  // Hold back OpenCV so this test cannot pass just because the machine is fast.
  const manual = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 320, height: 700 } });
  await manual.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 480;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(10);
      const timer = setInterval(() => {
        ctx.fillStyle = '#fff';
        ctx.fillRect(10, 10, 620, 460);
      }, 100);
      stream.getVideoTracks()[0].onended = () => clearInterval(timer);
      return stream;
    };
  });
  let release;
  const delay = new Promise(resolve => { release = resolve; });
  await manual.route('**/vendor/opencv.mjs', async route => { await delay; await route.abort(); });
  await manual.goto(url);
  await manual.locator('[data-lang=en]').click();
  await manual.locator('[data-action=camera]').click();
  await manual.getByText(/Loading edge detection/).waitFor();
  await manual.locator('[data-action=capture]').click();
  await manual.locator('[data-page-id]').waitFor();
  release();
  await manual.locator('[data-action=retry]').click();
  await manual.waitForFunction(() => /Keep all four|steady|captured/i.test(document.querySelector('[data-camera-message]').textContent)
    && !document.querySelector('[data-camera-message]').textContent.includes('Loading')
    && document.querySelector('[data-retry]').hidden);
  await manual.locator('[data-action=camera]').click();
  await manual.close();
  console.log('Passed: manual capture with delayed OpenCV and retry after failure');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const el = selector => page.locator(selector);
  const act = name => el('[data-action="' + name + '"]').click();
  const thumbs = el('[data-page-id]');
  await page.goto(base);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('kajer-desk-scans', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('documents', { keyPath: 'id' }).put({
          id: 'old', name: 'Legacy record', text: 'catalog test', folder: '', pages: [], updated: 1, mode: 'document'
        });
        req.result.createObjectStore('shares', { keyPath: 'id' });
      };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    });
  });
  for (const lang of ['bn', 'en']) {
    await el('[data-lang="' + lang + '"]').click();
    for (const tool of tools) {
      await page.evaluate(id => { location.hash = id; }, tool.id);
      await page.waitForFunction(title => document.title === title, await page.evaluate(async ([lang, id]) =>
        (await import('./src/content.js')).translate(lang, id) + ' · WorkNest', [lang, tool.id]));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }
  await page.goto(url);
  await page.getByText('Legacy record').waitFor();
  const migrated = await page.evaluate(async () => {
    const api = await import('./src/scanner-storage.js');
    const list = await api.getScans();
    const now = Date.now;
    try {
      await api.saveShare({ id: 'expired', files: [] });
      Date.now = () => now() + 3600001;
      await api.purgeShares();
    } finally { Date.now = now; }
    return [list[0].count, 'pages' in list[0], !!await api.getShare('expired'), !!await api.getScan('old')];
  });
  assert.deepEqual(migrated, [0, false, false, true]);
  console.log('Passed: both languages, mobile routes, library migration, share expiry and size boundaries');
  await el('[data-in="files"]').setInputFiles(['assets/brand/worknest-192.png', 'assets/brand/worknest-512.png']);
  await thumbs.nth(1).waitFor();
  await act('rotate');
  await el('[data-doc-name]').fill('Draft');
  await el('.site-header .brand').click();
  await el('[data-leave="stay"]').click();
  assert.equal(await thumbs.count(), 2);
  assert.equal(await el('[data-doc-name]').inputValue(), 'Draft');
  await el('.site-header .brand').click();
  await el('[data-leave="save"]').click();
  await el('#tool-search').waitFor();
  await page.goBack();
  await el('[data-record][data-library-action="open"]').first().click();
  await thumbs.nth(1).waitFor();
  assert.equal(await el('[data-doc-name]').inputValue(), 'Draft');
  await act('rotate');
  await page.evaluate(() => { location.hash = 'compress-pdf'; });
  await el('[data-leave="discard"]').click();
  await el('main form').waitFor();
  await page.goto(url);
  await page.evaluate(async () => {
    const blob = await (await fetch('./assets/brand/worknest-64.png')).blob();
    const files = new DataTransfer();
    for (let i = 0; i < 31; i++) files.items.add(new File([blob], i + '.png', { type: 'image/png' }));
    const form = document.createElement('form');
    const input = document.createElement('input');
    Object.assign(input, { type: 'file', multiple: true, name: 'files', files: files.files });
    Object.assign(form, { method: 'POST', enctype: 'multipart/form-data', action: './receive-scan' });
    form.append(input); document.body.append(form); form.submit();
  });
  await el('[data-share-result]').waitFor();
  assert.equal(await thumbs.count(), 30);
  assert.match(await el('[data-share-result]').textContent(), /Imported 30 of 31 files. Skipped 1/);
  await el('[data-lang=bn]').click();
  assert.match(await el('[data-share-result]').textContent(), /৩১টির মধ্যে ৩০টি/);
  await el('[data-lang=en]').click();
  page.once('dialog', dialog => dialog.accept());
  await act('clear');
  console.log('Passed: stay, save, restore, discard and 31-file share reporting');
  await act('offline');
  await page.getByText('Scanner, OCR and QR tools are ready offline.').waitFor({ timeout: 120000 });
  async function update() {
    return page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Update timeout')), 90000);
        reg.addEventListener('updatefound', () => {
          const candidate = reg.installing;
          candidate.onstatechange = () => {
            if (['activated', 'redundant'].includes(candidate.state)) {
              clearTimeout(timer);
              resolve(candidate.state);
            }
          };
        }, { once: true });
        reg.update().catch(reject);
      });
    });
  }
  version = 'broken';
  broken = true;
  assert.equal(await update(), 'redundant');
  assert.ok(await page.evaluate(async () => (await caches.keys()).some(key => key.endsWith('-first'))));
  await context.setOffline(true);
  await page.reload();
  await page.getByText('Scanner, OCR and QR tools are ready offline.').waitFor();
  await context.setOffline(false);
  version = 'fixed';
  broken = false;
  assert.equal(await update(), 'activated');
  await context.setOffline(true);
  await page.reload();
  await page.getByText('Scanner, OCR and QR tools are ready offline.').waitFor();
  await page.getByText('Draft', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(async () => (await caches.keys()).map(key => key.split('-').pop())), ['fixed']);
  assert.deepEqual(errors, []);
  console.log('Passed: interrupted upgrade retains offline pack, successful upgrade restores it and the library');
} finally {
  await browser?.close();
  server.close();
}
