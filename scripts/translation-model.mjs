import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const modelName = 'udgamlabs/Paar-en-bn';
const revision = '7ead4df9382146546848c13c3c17fcc5d42a27d4';
export const modelFolder = new URL(`../models/${modelName}/`, import.meta.url);
export const modelFiles = [
  'config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json',
  'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx',
  'LICENSE', 'NOTICE'
];

async function download(name) {
  const target = fileURLToPath(new URL(name, modelFolder));
  if ((await stat(target).catch(() => null))?.size > 0) return;
  await mkdir(dirname(target), { recursive: true });
  const resource = `https://huggingface.co/${modelName}/resolve/${revision}/${name}?download=true`;
  const response = await fetch(resource, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok || !response.body) throw new Error(`Could not download ${name}: HTTP ${response.status}`);
  const staging = `${target}.${process.pid}.part`;
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(staging, { flags: 'wx' }));
    if (name.endsWith('.onnx') && (await stat(staging)).size < 100_000) {
      throw new Error(`The downloaded ${name} is incomplete.`);
    }
    await rename(staging, target);
    console.log(`Saved ${name}`);
  } finally {
    await rm(staging, { force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const downloads = await Promise.allSettled(modelFiles.map(download));
  const errors = downloads.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length) throw new AggregateError(errors, 'The translation model is incomplete.');
}
