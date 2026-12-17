import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import JSZip from 'jszip';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./word-convert.ps1', import.meta.url));
const maxBytes = 20_000_000;
const pdfType = 'application/pdf';
let busy = false;

class RequestError extends Error {
  constructor(status, key) {
    super(key);
    this.status = status;
  }
}

async function validateDocx(bytes) {
  try {
    if (bytes.readUInt32LE(0) !== 0x04034b50) throw new Error('Invalid ZIP');
    const archive = await JSZip.loadAsync(bytes);
    const parts = Object.values(archive.files);
    const document = archive.file('word/document.xml');
    const manifest = archive.file('[Content_Types].xml');
    if (!document || !manifest || parts.length > 3000) throw new Error('Invalid Word package');
    const relationships = parts.filter(part => !part.dir && part.name.endsWith('.rels'));
    if (parts.some(part => /(?:vbaProject|activeX|embeddings)\b/i.test(part.name))) {
      throw new RequestError(422, 'wordLinkedContent');
    }
    for (const part of relationships) {
      const xml = await part.async('string');
      const tags = xml.match(/<(?:[\w.-]+:)?Relationship\b[^>]*>/gi) ?? [];
      if (/<!DOCTYPE/i.test(xml) || tags.some(tag => /TargetMode\s*=\s*["']External["']/i.test(tag)
        && !/Type\s*=\s*["'][^"']+\/hyperlink["']/i.test(tag))) {
        throw new RequestError(422, 'wordLinkedContent');
      }
    }
    const xml = await document.async('string');
    if (/<!DOCTYPE|<\w*:altChunk\b|\bDDE(?:AUTO)?\b/i.test(xml)) throw new RequestError(422, 'wordLinkedContent');
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(422, 'wordInvalidDocx');
  }
}

async function receiveBytes(request) {
  const declared = Number(request.headers['content-length']);
  if (declared > maxBytes) throw new RequestError(413, 'wordTooLarge');
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) {
      request.resume();
      throw new RequestError(413, 'wordTooLarge');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function sendError(response, status, key) {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ error: key }));
}

export async function handleWordConversion(request, response, port) {
  if (request.method !== 'POST') return sendError(response, 405, 'wordError');
  const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const host = request.headers.host;
  if (!allowedHosts.includes(host) || request.headers.origin !== `http://${host}`
    || request.headers['x-kajer-desk'] !== 'word-conversion') return sendError(response, 403, 'wordError');
  if (process.platform !== 'win32') return sendError(response, 503, 'wordUnavailable');
  if (busy) return sendError(response, 409, 'wordBusy');

  let temporaryRoot;
  let folder;
  busy = true;
  try {
    const bytes = await receiveBytes(request);
    await validateDocx(bytes);

    temporaryRoot = await realpath(tmpdir());
    folder = await mkdtemp(join(temporaryRoot, 'kajer-desk-word-'));
    const input = join(folder, 'input.docx');
    const output = join(folder, 'output.pdf');
    await writeFile(input, bytes);
    try {
      await run(process.env.KAJER_WORD_POWERSHELL ?? 'pwsh.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-File', script,
        '-InputPath', input, '-OutputPath', output
      ], { windowsHide: true, timeout: 90_000 });
    } catch (error) {
      const key = error.stdout?.trim();
      if (error.code === 'ENOENT') throw new RequestError(503, 'wordUnavailable');
      if (key === 'wordUnavailable' || key === 'wordBusy') throw new RequestError(503, key);
      throw new RequestError(422, error.killed ? 'wordTimeout' : 'wordError');
    }
    const result = await readFile(output);
    if (response.destroyed) return;
    response.writeHead(200, {
      'Content-Type': pdfType,
      'Content-Length': result.length,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    });
    response.end(result);
  } catch (error) {
    sendError(response, error.status ?? 500, error instanceof RequestError ? error.message : 'wordError');
  } finally {
    if (folder) {
      const cleanup = await realpath(folder).catch(() => null);
      if (cleanup && dirname(cleanup) === temporaryRoot && basename(cleanup).startsWith('kajer-desk-word-')) {
        await rm(cleanup, { recursive: true, force: true }).catch(() => {});
      }
    }
    busy = false;
  }
}
