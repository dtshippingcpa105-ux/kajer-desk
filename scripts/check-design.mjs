import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { tools } from '../src/content.js';
import { servePages } from './pages-test-server.mjs';

const server = process.argv[2] ? null : servePages();
let browser;
try {
  if (server && !server.listening) await new Promise(resolve => server.once('listening', resolve));
  const base = process.argv[2] || 'http://127.0.0.1:' + server.address().port + '/kajer-desk/';
  browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.platform === 'win32' ? 'msedge' : undefined });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light', reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const el = s => page.locator(s);
  const dock = id => el('.mobile-dock a[href="#' + id + '"]').click();
  const first = await page.goto(base);
  assert.equal(first.status(), 200);
  assert.equal(((await first.text()).match(/class="tool-tile/g) ?? []).length, 14);
  assert.deepEqual(await page.evaluate(() => performance.getEntriesByType('resource')
    .filter(e => /\/(?:vendor|translation-models)\/|\/(?:scanner|converter|workspace|scan)\.js/.test(e.name)).map(e => e.name)), []);
  await el('.theme-switch').click();
  await el('[data-save="job-photo"]').click();
  await el('[data-save="compress-pdf"]').click();
  await dock('favourites');
  await page.waitForFunction(() => document.querySelectorAll('.tool-card').length === 2);
  await page.reload();
  assert.equal(await el('html').getAttribute('data-theme'), 'dark');
  assert.equal(await el('.tool-card').count(), 2);
  await el('[data-save="job-photo"]').click();
  assert.equal(await el('.tool-card').count(), 1);
  await el('.tool-card').click();
  await el('main form').waitFor();
  await dock('recent');
  await el('[data-clear-recent]').waitFor();
  assert.equal(await el('.tool-card').getAttribute('href'), '#compress-pdf');
  await el('[data-clear-recent]').click();
  assert.equal(await el('.tool-card').count(), 0);
  await dock('tools');
  await el('[data-filter=image]').click();
  assert.equal(await el('.tool-card').count(), 2);
  await dock('tools');
  await page.waitForFunction(() => document.querySelectorAll('.tool-card').length === 14);
  console.log('Passed: static homepage, deferred tools, favourites, history, reset and persistent theme');
  for (const lang of ['bn', 'en']) {
    await el('[data-lang=' + lang + ']').click();
    for (const id of ['home', ...tools.map(t => t.id)]) {
      await page.evaluate(id => { location.hash = id; }, id);
      await page.waitForFunction(id => id === 'home' ? !!document.querySelector('.hero h1') :
        document.title.endsWith(' · WorkNest') && document.querySelector('.work-heading h1')?.textContent === document.title.split(' · ')[0]
        && document.querySelector('.work-heading h1')?.matches('[data-t="' + id + '"]'), id, { timeout: 15000 });
      for (const width of [320, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), [id, lang, width].join(' '));
      }
    }
    await el('.theme-switch').click();
  }
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('worknest-recent')).length), 6);
  assert.deepEqual(errors, []);
  console.log('Passed: 104 layout checks, both themes and languages, six-item recent history');
} finally {
  await browser?.close();
  server?.close();
}
