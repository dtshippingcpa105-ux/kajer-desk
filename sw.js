import { selectSharedFiles } from './src/share-selection.js';
import { purgeShares, saveShare } from './src/scanner-storage.js';

const build = /* build id */ 'local';
const shell = /* shell assets */ [];
const scanner = /* scanner assets */ [];
const prefix = 'kajer-desk-' + new URL(self.registration.scope).pathname + '-';
const cacheName = prefix + build;
const root = new URL(self.registration.scope);
const absolute = path => new URL(path, root).href;

const marker = absolute('./offline-ready');
const pack = scanner.map(absolute);

async function complete(cache) {
  const keys = new Set((await cache.keys()).map(request => request.url));
  return pack.every(url => keys.has(url));
}

async function prepare(cache, reply) {
  const resources = [...shell.map(absolute), ...pack];
  const existing = new Set((await cache.keys()).map(request => request.url));
  for (let index = 0; index < resources.length; index += 5) {
    const group = resources.slice(index, index + 5);
    await Promise.all(group.map(url => existing.has(url) ? undefined : cache.add(new Request(url, { cache: 'reload' }))));
    reply?.postMessage({ current: index + group.length, total: resources.length });
  }
  if (!await complete(cache)) throw new Error('Incomplete scanner');
  await cache.put(marker, new Response('ready'));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(shell.map(path => new Request(absolute(path), { cache: 'reload' })));
    // A failed install leaves the previous worker and its offline cache active.
    for (const key of await caches.keys()) {
      if (key === cacheName || !key.startsWith(prefix)) continue;
      const old = await caches.open(key);
      if (await old.match(marker) || await complete(old)) {
        await prepare(cache);
        break;
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('message', event => {
  if (!['scanner-offline', 'scanner-check'].includes(event.data?.type) || !event.ports[0]) return;
  event.waitUntil((async () => {
    const reply = event.ports[0];
    try {
      const cache = await caches.open(cacheName);
      if (event.data.type === 'scanner-check') {
        reply.postMessage({ ready: await complete(cache), prepared: !!await cache.match(marker) });
        return;
      }
      await prepare(cache, reply);
      reply.postMessage({ ready: true });
    } catch (error) {
      reply.postMessage({ ready: false, quota: error.name === 'QuotaExceededError' });
    }
  })());
});

async function receiveShare(request) {
  const form = await request.formData();
  const batch = selectSharedFiles(form.getAll('files').filter(file => file instanceof File));
  const destination = new URL('./#document-scanner', root);
  const id = crypto.randomUUID();
  await purgeShares();
  await saveShare({ id, ...batch });
  destination.searchParams.set('shared', id);
  return Response.redirect(destination.href, 303);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return;
  if (request.method === 'POST' && url.href === absolute('receive-scan')) {
    event.respondWith(receiveShare(request).catch(() => Response.redirect(absolute('./?shared=failed#document-scanner'), 303)));
    return;
  }
  if (request.method !== 'GET' || request.headers.has('range')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(cacheName);
      return await cache.match(root.href) ?? Response.error();
    }));
    return;
  }
  if (!/\.(?:js|mjs|css|woff2|wasm|gz|png|svg|json|webmanifest|onnx|bcmap|pfb|ttf)$/i.test(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const existing = await cache.match(request);
    if (existing) return existing;
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      try { await cache.put(request, response.clone()); } catch { /* Storage may be full. */ }
    }
    return response;
  })());
});
