import { access, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { modelFiles, modelFolder, modelName } from './translation-model.mjs';

import { tools, translate } from '../src/content.js';
import { cardView, homeView, escapeHtml } from '../src/views.js';
import { icon } from '../src/icons.js';

const root = new URL('../', import.meta.url);
const pages = process.argv.includes('--pages');
const output = pages ? 'dist-pages/' : 'dist/';
const dist = new URL(output, root);
const packages = new URL('node_modules/', root);

try {
  await Promise.all(modelFiles.map(name => access(new URL(name, modelFolder))));
} catch {
  throw new Error('Run npm run setup:models to install the English-to-Bengali model.');
}

for (const name of ['vendor', 'vendor/ocr', 'vendor/translation', 'fonts', 'pdf-assets', 'licenses']) {
  await mkdir(new URL(name, dist), { recursive: true });
}
for (const name of ['assets', 'src', 'manifest.webmanifest', 'robots.txt', 'sitemap.xml']) {
  await cp(new URL(name, root), new URL(name, dist), { recursive: true });
}
// Render the default locale at build time using the same templates as client navigation.
const bn = (key, values) => translate('bn', key, values);
const digits = new Intl.NumberFormat('bn-BD');
const home = homeView(pages, tools.length)
  .replace('<div class="tool-grid"></div>', '<div class="tool-grid">' + tools.map((tool, i) => cardView(tool, bn, i)).join('') + '</div>')
  .replace('aria-live="polite"></p>', 'aria-live="polite">' + bn('resultCount', { count: digits.format(tools.length) }) + '</p>')
  .replace(/data-count="(\d+)">\d+/g, (_, value) => 'data-count="' + value + '">' + digits.format(value));
const index = (await readFile(new URL('index.html', root), 'utf8'))
  .replace('tabindex="-1"></main>', 'tabindex="-1">' + home + '</main>')
  .replace(/data-icon="([^"]+)"><\/span>/g, (_, key) => 'data-icon="' + key + '">' + icon(key) + '</span>')
  .replace(/data-t="([^"]+)"><\//g, (_, key) => 'data-t="' + key + '">' + escapeHtml(bn(key)) + '</')
  .replace(/data-(a|placeholder)="([^"]+)"/g, (attr, type, key) =>
    attr + ' ' + (type === 'a' ? 'aria-label' : 'placeholder') + '="' + escapeHtml(bn(key)) + '"')
  .replace('data-lang="bn"', 'data-lang="bn" aria-pressed="true"')
  .replace('data-filter="all"', 'data-filter="all" aria-pressed="true"');
await writeFile(new URL('index.html', dist), pages ? index.replace('<html lang="bn">', '<html lang="bn" data-public-demo>') : index);
for (const name of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) {
  await cp(new URL(`pdfjs-dist/${name}`, packages), new URL(`pdf-assets/${name}`, dist), { recursive: true });
}

const assets = {
  'pdfjs-dist/legacy/build/pdf.min.mjs': 'vendor/pdfjs.mjs',
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs': 'vendor/pdf.worker.mjs',
  'pdf-lib/dist/pdf-lib.esm.min.js': 'vendor/pdf-lib.mjs',
  '@kovapdf/bijoy-unicode/dist/esm/index.js': 'vendor/bijoy-unicode.mjs',
  '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2': 'fonts/inter.woff2',
  '@fontsource-variable/noto-sans-bengali/files/noto-sans-bengali-bengali-wght-normal.woff2': 'fonts/bengali.woff2',
  'pdfjs-dist/LICENSE': 'licenses/pdfjs.txt',
  'pdf-lib/LICENSE.md': 'licenses/pdf-lib.md',
  'jszip/LICENSE.markdown': 'licenses/jszip.md',
  'pako/LICENSE': 'licenses/pako.txt',
  '@kovapdf/bijoy-unicode/LICENSE': 'licenses/bijoy-unicode.txt',
  '@fontsource-variable/inter/LICENSE': 'licenses/inter.txt',
  '@fontsource-variable/noto-sans-bengali/LICENSE': 'licenses/noto-sans-bengali.txt'
};
Object.assign(assets, {
  'tesseract.js/dist/tesseract.esm.min.js': 'vendor/ocr/tesseract.mjs',
  'tesseract.js/dist/worker.min.js': 'vendor/ocr/worker.min.js',
  'tesseract.js/dist/worker.min.js.LICENSE.txt': 'vendor/ocr/worker.min.js.LICENSE.txt',
  'tesseract.js/LICENSE.md': 'licenses/tesseract.txt',
  'tesseract.js-core/LICENSE': 'licenses/tesseract-core.txt',
  '@huggingface/transformers/LICENSE': 'licenses/transformers.txt',
  'onnxruntime-web/dist/ort.wasm.bundle.min.mjs': 'vendor/translation/ort.mjs',
  'onnxruntime-web/dist/ort-wasm-simd-threaded.mjs': 'vendor/translation/ort-wasm-simd-threaded.mjs',
  'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm': 'vendor/translation/ort-wasm-simd-threaded.wasm'
});
for (const language of ['ben', 'eng']) {
  assets[`@tesseract.js-data/${language}/4.0.0_best_int/${language}.traineddata.gz`] =
    `vendor/ocr/${language}.traineddata.gz`;
}
for (const variant of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) {
  const file = `tesseract-core-${variant}.wasm.js`;
  assets[`tesseract.js-core/${file}`] = `vendor/ocr/${file}`;
}
for (const [source, target] of Object.entries(assets)) {
  await cp(new URL(source, packages), new URL(target, dist));
}

// JSZip publishes a UMD bundle. Give it an isolated CommonJS target and export it as a browser module.
const jsZip = await readFile(new URL('jszip/dist/jszip.min.js', packages), 'utf8');
await writeFile(new URL('vendor/jszip.mjs', dist), `const module = { exports: {} };\nconst exports = module.exports;\n${jsZip}\nexport default module.exports;\n`);
for (const [pkg, source, target] of [
  ['@techstark/opencv-js', 'dist/opencv.js', 'opencv'],
  ['@zxing/library', 'umd/index.min.js', 'zxing']
]) {
  const bundle = await readFile(new URL(`${pkg}/${source}`, packages), 'utf8');
  await writeFile(new URL(`vendor/${target}.mjs`, dist), `const module = { exports: {} };\nconst exports = module.exports;\n${bundle}\nexport default module.exports;\n`);
  await cp(new URL(`${pkg}/LICENSE`, packages), new URL(`licenses/${target}.txt`, dist));
}
if (pages) {
  const docx = await readFile(new URL('docx-preview/dist/docx-preview.min.mjs', packages), 'utf8');
  await writeFile(new URL('vendor/docx-preview.mjs', dist), docx.replace(/(['"])jszip\1/, '"./jszip.mjs"'));
  for (const [source, target] of Object.entries({
    'html2canvas/dist/html2canvas.esm.js': 'vendor/html2canvas.mjs',
    'html2canvas/LICENSE': 'licenses/html2canvas.txt',
    'docx-preview/LICENSE': 'licenses/docx-preview.txt'
  })) {
    await cp(new URL(source, packages), new URL(target, dist));
  }
}
const transformers = await readFile(new URL('@huggingface/transformers/dist/transformers.web.min.js', packages), 'utf8');
await writeFile(new URL('vendor/translation/transformers.mjs', dist), transformers
  .replaceAll('"onnxruntime-web/webgpu"', '"./ort.mjs"')
  .replaceAll('"onnxruntime-common"', '"./ort.mjs"'));
await cp(modelFolder, new URL(`translation-models/${modelName}/`, dist), { recursive: true });
// Ship both fonts with the stylesheet so shaping runs once, without a fallback-font reflow.
const stylesheet = new URL('src/styles.css', dist);
let styles = await readFile(stylesheet, 'utf8');
for (const name of ['inter', 'bengali']) {
  const font = await readFile(new URL('fonts/' + name + '.woff2', dist));
  styles = styles.replace('../fonts/' + name + '.woff2', 'data:font/woff2;base64,' + font.toString('base64'));
}
await writeFile(stylesheet, styles);
const shell = ['./', 'manifest.webmanifest', 'fonts/inter.woff2', 'fonts/bengali.woff2',
  'assets/brand/worknest-64.png', 'assets/brand/worknest-192.png', 'assets/brand/worknest-512.png', 'assets/brand/worknest-maskable-512.png',
  ...(await readdir(new URL('src/', root))).map(name => `src/${name}`)];
const scannerAssets = ['vendor/opencv.mjs', 'vendor/zxing.mjs', 'vendor/pdf-lib.mjs', 'vendor/pdfjs.mjs', 'vendor/pdf.worker.mjs',
  ...(await readdir(new URL('vendor/ocr/', dist))).map(name => `vendor/ocr/${name}`)];
for (const directory of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) {
  const path = `pdf-assets/${directory}/`;
  scannerAssets.push(...(await readdir(new URL(path, dist))).map(name => path + name));
}
const worker = await readFile(new URL('sw.js', root), 'utf8');
const hash = createHash('sha256').update(worker).update(index).update(styles).update(pages ? 'pages' : 'preview');
for (const path of ['package-lock.json', ...shell.filter(name => name !== './' && !name.startsWith('fonts/'))]) {
  hash.update(await readFile(new URL(path, root)));
}
await writeFile(new URL('sw.js', dist), worker
  .replace("/* build id */ 'local'", JSON.stringify(hash.digest('hex').slice(0, 16)))
  .replace('/* shell assets */ []', JSON.stringify(shell))
  .replace('/* scanner assets */ []', JSON.stringify(scannerAssets)));
console.log(`Static site built in ${output}`);
