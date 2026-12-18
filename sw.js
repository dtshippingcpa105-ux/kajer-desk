import { saveShare } from './src/scanner-storage.js';

const build = /* build id */ 'local';
const shell = /* shell assets */ [];
const scanner = /* scanner assets */ [];
const prefix = 'kajer-desk-' + new URL(self.registration.scope).pathname + '-';
const cacheName = prefix + build;
const root = new URL(self.registration.scope);
const absolute = path => new URL(path, root).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell.map(absolute))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'scanner-offline' || !event.ports[0]) return;
  event.waitUntil((async () => {
    const reply = event.ports[0];
    try {
      const cache = await caches.open(cacheName);
      const resources = [...shell, ...scanner];
      // Bounded concurrency keeps peak memory down on phones.
      for (let index = 0; index < resources.length; index += 5) {
        await Promise.all(resources.slice(index, index + 5).map(async path => {
          const url = absolute(path);
          if (!await cache.match(url)) await cache.add(url);
        }));
      }
      reply.postMessage({ ready: true });
    } catch {
      reply.postMessage({ ready: false });
    }
  })());
});

async function receiveShare(request) {
  const form = await request.formData();
  const files = form.getAll('files').filter(file => file instanceof File && file.size > 0 && file.size <= 40_000_000
    && /^(?:image\/(?:jpeg|png|webp|gif|heic|heif|avif)|application\/pdf)$|\.(?:jpe?g|png|webp|gif|heic|heif|avif|pdf)$/i.test(file.type || file.name));
  const selected = [];
  let bytes = 0;
  for (const file of files.slice(0, 30)) {
    if (bytes + file.size > 80_000_000) break;
    selected.push(file);
    bytes += file.size;
  }
  const destination = new URL('./#document-scanner', root);
  if (selected.length) {
    const id = crypto.randomUUID();
    await saveShare({ id, files: selected });
    destination.searchParams.set('shared', id);
  }
  return Response.redirect(destination.href, 303);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return;
  if (request.method === 'POST' && url.href === absolute('receive-scan')) {
    event.respondWith(receiveShare(request).catch(() => Response.redirect(absolute('./#document-scanner'), 303)));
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
