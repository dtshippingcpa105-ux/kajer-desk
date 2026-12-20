import { showProgress } from './progress.js';
import { icon } from './icons.js';
import { escapeHtml } from './views.js';
import { mountResultPreview } from './result-preview.js';
import { takeJobSignature } from './scanner-handoff.js';
import {
  ToolError, compressPdf, dateStamp, decodeImage, fileName, imageDimensions, imagesToPdf, isPdfFile, makeZip,
  mergePdfs, openRenderedPdf, organizePdf, paintImage, pdfToJpg, pdfToLongImage, prepareJobDocuments,
  renderPdfPage, resizeImage, stampPdf
} from './files.js';

const jobSlots = {
  photo: { kind: 'image', decode: true },
  signature: { kind: 'image', decode: true },
  documents: { kind: 'document', multiple: true }
};
const stampSlots = {
  main: { kind: 'pdf' },
  signature: { kind: 'image', decode: true }
};
const byteLimit = 40_000_000;
const wrongFile = { pdf: 'wrongPdf', image: 'wrongImage', document: 'wrongDocument', word: 'wordInvalidDocx' };

function disposeCanvas(canvas) {
  if (canvas) canvas.width = canvas.height = 0;
}

function fileAccepted(file, kind) {
  if (!file.size) return false;
  if (kind === 'word') return /\.docx$/i.test(file.name);
  if (kind !== 'image' && isPdfFile(file)) return true;
  return kind !== 'pdf' && (/^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name));
}

function control(action, item, title, glyph, disabled = false) {
  const name = escapeHtml(title);
  return `<button type="button" class="icon-button" data-action="${action}" data-item="${item}" aria-label="${name}" title="${name}" ${disabled ? 'disabled' : ''}>${icon(glyph)}</button>`;
}

export function mountWorkspace(form, tool, locale) {
  const { t, number, apply } = locale;
  const fieldset = form.querySelector('fieldset');
  const status = form.querySelector('[data-status]');
  const resultsPanel = form.querySelector('[data-results]');
  const previewDetails = form.querySelector('[data-pdf-result-preview]');
  const resultPreview = previewDetails ? mountResultPreview(previewDetails, locale) : undefined;
  const processButton = form.querySelector('[type=submit]');
  const slotSpecs = tool.id === 'job-photo' ? jobSlots : tool.id === 'stamp-pdf' ? stampSlots : {
    main: { kind: tool.input, multiple: tool.multiple, decode: tool.id === 'resize-image' }
  };
  const slots = Object.keys(slotSpecs);
  const files = new Map(slots.map(slot => [slot, []]));
  const images = new Map();
  const pending = new Map();
  let pdf;
  let pages = [];
  let previewNumber;
  let visiblePage;
  let previewError = false;
  let previewSequence = 0;
  let resultFiles = [];
  let message;
  let fileSequence = 0;
  let working = false;
  let active = true;
  const cancellation = new AbortController();

  function element(name) {
    return form.elements.namedItem(name);
  }

  function value(name) {
    return element(name).value;
  }

  function integer(name, optional = false) {
    const input = element(name);
    const raw = input.value.trim().replace(/[০-৯]/g, digit => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)));
    if (optional && !raw) return null;
    const parsed = Number(raw);
    if (!/^\d+$/.test(raw) || parsed < Number(input.dataset.min) || parsed > Number(input.dataset.max)) {
      throw new ToolError(/width|height/i.test(name) ? 'invalidSize' : 'invalidNumber');
    }
    return parsed;
  }

  function sizeLabel(bytes) {
    const [amount, unit] = bytes >= 1_000_000 ? [bytes / 1_000_000, 'mb']
      : bytes >= 1000 ? [bytes / 1000, 'kb'] : [bytes, 'bytes'];
    return t('fileSize', { size: number(amount, 2), unit: t(unit) });
  }

  function report(key, error = false, detail = {}) {
    message = key ? { key, error, detail } : undefined;
    renderStatus();
  }

  function renderStatus() {
    status.hidden = !message;
    status.classList.toggle('error', Boolean(message?.error));
    status.textContent = message ? t(message.key, message.detail) : '';
  }

  function syncBusy() {
    showProgress(status, working || pending.size > 0);
    fieldset.disabled = working;
    processButton.disabled = pending.size > 0;
    form.setAttribute('aria-busy', String(working || pending.size > 0));
  }

  function clearResults() {
    for (const result of resultFiles) URL.revokeObjectURL(result.url);
    resultFiles = [];
    resultPreview?.setFile();
    renderResults();
  }

  function touchSettings() {
    clearResults();
    report();
  }

  function renderResults() {
    resultsPanel.hidden = !resultFiles.length;
    if (!resultFiles.length) {
      resultsPanel.replaceChildren();
      return;
    }
    const details = result => {
      let summary = sizeLabel(result.blob.size);
      if (result.width) summary = `${number(result.width)} × ${number(result.height)} px · ${summary}`;
      if (result.originalSize && result.blob.size < result.originalSize) {
        summary = t('savings', {
          before: sizeLabel(result.originalSize), after: sizeLabel(result.blob.size),
          percent: number((1 - result.blob.size / result.originalSize) * 100, 1)
        });
      }
      return result.targetKb ? `${summary} · ${t('meetsTarget', { size: sizeLabel(result.targetKb * 1000) })}` : summary;
    };
    resultsPanel.innerHTML = `<div class="result-title"><span>${icon('check')}</span><h2>${t('ready')}</h2></div>
      ${resultFiles.map(result => `<div class="result-row">
        <div class="result-file"><strong>${escapeHtml(result.name)}</strong><small>${details(result)}</small></div>
        <div class="result-actions">
          <a class="button download" href="${result.url}" download="${escapeHtml(result.name)}">${icon('download')}${t(result.downloadKey ?? 'download')}</a>
          ${printable(result) ? `<button type="button" class="button subtle" data-print="${resultFiles.indexOf(result)}">${icon('print')}${t('print')}</button>` : ''}
        </div>
      </div>`).join('')}`;
  }

  function printable(result) {
    return /^(application\/pdf|image\/(jpeg|png|webp))$/.test(result.blob.type) && !/\.zip$/i.test(result.name);
  }

  async function printResult(index) {
    const result = resultFiles[index];
    if (!result || working) return;
    working = true;
    syncBusy();
    try {
      const { printBlob } = await import('./print.js');
      await printBlob(result.blob, (current, total) => {
        showProgress(status, true, current, total);
        report('printPreparing', false, { current: number(current), total: number(total) });
      });
      report('ready');
    } catch (error) {
      if (active) report(error instanceof ToolError ? error.message : 'printFailed', true);
    } finally {
      working = false;
      if (active) syncBusy();
    }
  }

  function renderFiles(slot) {
    const host = form.querySelector(`[data-file-list="${slot}"]`);
    const list = files.get(slot);
    const { multiple } = slotSpecs[slot];
    host.innerHTML = `
      ${multiple && list.length > 1 ? `<p class="file-order-note">${t('reorderTip')}</p>` : ''}
      ${list.map((item, index) => {
        const name = escapeHtml(item.file.name);
        const title = action => `${t(action)} · ${item.file.name}`;
        return `<div class="file-row">
          <span class="file-icon">${icon(isPdfFile(item.file) ? 'file' : 'image')}</span>
          <div class="file-info"><strong title="${name}">${name}</strong><small>${sizeLabel(item.file.size)}</small></div>
          <div class="row-controls" data-file-actions="${slot}">
            ${multiple ? control('up', item.id, title('moveUp'), 'up', index === 0) : ''}
            ${multiple ? control('down', item.id, title('moveDown'), 'down', index === list.length - 1) : ''}
            ${control('remove', item.id, title('remove'), 'close')}
          </div>
        </div>`;
      }).join('')}`;
  }

  function renderPages() {
    const organizer = form.querySelector('[data-organizer]');
    if (!organizer) return;
    organizer.hidden = !pdf;
    const host = organizer.querySelector('[data-page-list]');
    host.innerHTML = pages.map((page, index) => {
      const pageName = t('pageNumber', { page: number(page.number) });
      const title = action => `${t(action)} · ${pageName}`;
      return `<div class="page-row ${page.number === previewNumber ? 'selected' : ''}">
        <div class="file-info"><strong>${pageName}</strong>
        ${page.rotation ? `<small>${t('rotation', { degrees: number(page.rotation) })}</small>` : ''}</div>
        <div class="row-controls" data-page-actions>
          ${control('preview', page.number, title('preview'), 'eye')}
          ${control('up', page.number, title('moveUp'), 'up', index === 0)}
          ${control('down', page.number, title('moveDown'), 'down', index === pages.length - 1)}
          ${control('rotate', page.number, title('rotate'), 'rotate')}
          ${control('remove', page.number, title('remove'), 'close')}
        </div>
      </div>`;
    }).join('');
    renderPreview();
  }

  function renderPreview() {
    const host = form.querySelector('[data-page-preview]');
    if (!host) return;
    host.hidden = !previewNumber;
    const title = t('pageNumber', { page: number(previewNumber) });
    host.replaceChildren();
    if (!previewNumber) return;
    const caption = document.createElement('p');
    caption.textContent = previewError ? t('noPreview') : visiblePage ? title : t('reading');
    host.append(caption);
    if (visiblePage) {
      visiblePage.setAttribute('role', 'img');
      visiblePage.setAttribute('aria-label', title);
      host.append(visiblePage);
    }
  }

  async function showPage(number) {
    const page = pages.find(item => item.number === number);
    const sequence = ++previewSequence;
    disposeCanvas(visiblePage);
    visiblePage = undefined;
    previewNumber = page?.number;
    previewError = false;
    renderPages();
    if (!page || !pdf) return;
    try {
      const { canvas } = await renderPdfPage(pdf.document, page.number, 0.68, page.rotation);
      if (!active || sequence !== previewSequence) {
        disposeCanvas(canvas);
        return;
      }
      visiblePage = canvas;
    } catch {
      if (!active || sequence !== previewSequence) return;
      previewError = true;
    }
    renderPreview();
  }

  function imageSettings(slot, includeLimit = false) {
    const axes = ['x', 'y'].map(axis => Number(form.querySelector(`[data-crop-slot="${slot}"][data-axis="${axis}"]`).value));
    const [x, y] = axes;
    if (slot !== 'main') return {
      width: integer(`${slot}Width`), height: integer(`${slot}Height`),
      maxKb: includeLimit ? integer(`${slot}MaxKb`) : null,
      x, y, type: 'image/jpeg', fit: 'crop'
    };
    return {
      width: integer('width'), height: integer('height'),
      maxKb: includeLimit ? integer('maxKb', true) : null,
      x, y, type: `image/${value('format')}`, fit: value('fit')
    };
  }

  function renderCrop(slot) {
    const controls = form.querySelector(`[data-crop="${slot}"]`);
    if (!controls) return;
    const image = images.get(slot);
    controls.hidden = !image;
    if (!image) return;
    try {
      const settings = imageSettings(slot);
      controls.querySelector('.range-fields').hidden = settings.fit === 'contain';
      paintImage(controls.querySelector('canvas'), image, settings, true);
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
    }
  }

  function restorePages() {
    if (!pdf) return;
    pages = Array.from({ length: pdf.document.numPages }, (_, index) => ({ number: index + 1, rotation: 0 }));
    void showPage(1);
  }

  function closePdf() {
    if (pdf) void pdf.close().catch(() => {});
    pdf = undefined;
  }

  function refresh() {
    const hint = form.querySelector('[data-mode-hint]');
    if (hint) hint.dataset.t = value('mode') === 'preserve' ? 'preserveHint' : 'rasterHint';
    if (element('pageSize')) element('orientation').disabled = value('pageSize') === 'original';
    syncSizePresets();
    apply(form);
    for (const slot of slots) renderFiles(slot);
    renderPages();
    renderStatus();
    renderResults();
    resultPreview?.refresh();
  }

  function syncSizePresets() {
    const target = element('targetKb');
    if (!target) return;
    let selected;
    try {
      selected = integer('targetKb', true);
    } catch {
      selected = null;
    }
    form.querySelectorAll('[data-target]').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.target) === selected));
    });
  }

  function withinByteLimit(slot, incoming) {
    const others = slots.filter(name => name !== slot).flatMap(name => files.get(name).map(item => item.file));
    return incoming.every(file => file.size <= byteLimit)
      && [...incoming, ...others].reduce((sum, file) => sum + file.size, 0) <= byteLimit * 2;
  }

  async function addFiles(slot, collection) {
    const incoming = Array.from(collection);
    if (!incoming.length || working) return;
    const { multiple, kind, decode } = slotSpecs[slot];
    const combined = multiple ? [...files.get(slot).map(item => item.file), ...incoming] : incoming;
    if (incoming.some(file => !fileAccepted(file, kind))) return report(wrongFile[kind], true);
    if (tool.input === 'word' && incoming.some(file => file.size > 20_000_000)) return report('wordTooLarge', true);
    if (!withinByteLimit(slot, combined)) {
      return report('tooLarge', true);
    }
    if (combined.length > (multiple ? 30 : 1)) return report('tooMany', true);
    if (!decode && tool.id !== 'organize-pdf') {
      const added = incoming.map(file => ({ file, id: ++fileSequence }));
      files.set(slot, multiple ? [...files.get(slot), ...added] : added);
      touchSettings();
      renderFiles(slot);
      return;
    }

    const file = incoming[0];
    const token = Symbol(slot);
    pending.set(slot, token);
    syncBusy();
    report('reading');
    try {
      if (tool.id === 'organize-pdf') {
        const opened = await openRenderedPdf(file);
        if (!active || pending.get(slot) !== token) {
          await opened.close();
          return;
        }
        closePdf();
        pdf = opened;
        restorePages();
      } else {
        const image = await decodeImage(file);
        if (!active || pending.get(slot) !== token) {
          image.close?.();
          return;
        }
        if (!withinByteLimit(slot, [file])) {
          image.close?.();
          throw new ToolError('tooLarge');
        }
        images.get(slot)?.close?.();
        images.set(slot, image);
        if (slot === 'main') {
          const { width, height } = imageDimensions(image);
          const scale = Math.min(1, 4096 / Math.max(width, height));
          element('width').value = Math.max(1, Math.round(width * scale));
          element('height').value = Math.max(1, Math.round(height * scale));
        }
        form.querySelectorAll(`[data-crop-slot="${slot}"]`).forEach(input => { input.value = 50; });
        renderCrop(slot);
      }
      files.set(slot, [{ file, id: ++fileSequence }]);
      touchSettings();
      renderFiles(slot);
    } catch (error) {
      if (active && pending.get(slot) === token) report(error instanceof ToolError ? error.message : 'genericError', true);
    } finally {
      if (pending.get(slot) === token) pending.delete(slot);
      if (active) syncBusy();
    }
  }

  function move(items, index, offset) {
    const destination = index + offset;
    if (destination < 0 || destination >= items.length) return;
    [items[index], items[destination]] = [items[destination], items[index]];
  }

  function editFile(slot, action, id) {
    const items = files.get(slot);
    const index = items.findIndex(item => item.id === id);
    if (index < 0) return;
    if (action === 'remove') {
      pending.delete(slot);
      items.splice(index, 1);
      images.get(slot)?.close?.();
      images.delete(slot);
      renderCrop(slot);
      if (tool.id === 'organize-pdf') {
        closePdf();
        pages = [];
        void showPage();
      }
    } else {
      move(items, index, action === 'up' ? -1 : 1);
    }
    touchSettings();
    renderFiles(slot);
    syncBusy();
  }

  function editPage(action, number) {
    const index = pages.findIndex(page => page.number === number);
    if (index < 0) return;
    if (action === 'preview') return void showPage(number);
    touchSettings();
    if (action === 'rotate') {
      pages[index].rotation = (pages[index].rotation + 90) % 360;
      return void showPage(number);
    }
    if (action === 'remove') {
      pages.splice(index, 1);
      if (number === previewNumber) return void showPage(pages[index]?.number ?? pages[index - 1]?.number);
    } else {
      move(pages, index, action === 'up' ? -1 : 1);
    }
    renderPages();
  }

  function progress(key) {
    return (current, total, attempt) => {
      if (!active) throw new DOMException('Cancelled', 'AbortError');
      showProgress(status, true, current, total);
      report(attempt > 1 ? 'compressAttempt' : key, false, {
        current: number(current), total: number(total), attempt: number(attempt ?? 1)
      });
    };
  }

  async function jobFiles() {
    const outputs = [];
    for (const slot of slots) {
      if (!images.has(slot)) continue;
      const settings = imageSettings(slot, true);
      const blob = await resizeImage(images.get(slot), settings);
      outputs.push({ name: `job-${slot}.jpg`, blob, width: settings.width, height: settings.height,
        targetKb: settings.maxKb });
    }
    const documents = files.get('documents');
    if (documents.length) {
      const targetKb = integer('documentKb', true);
      outputs.push(await prepareJobDocuments(
        documents.map(item => item.file), targetKb, progress('fileProgress'), progress('rendering')
      ));
    }
    if (!outputs.length) throw new ToolError('needFile');
    if (outputs.length > 1) {
      outputs.unshift({ name: 'job-application.zip', blob: await makeZip(outputs), downloadKey: 'downloadJobZip' });
    }
    return outputs;
  }

  async function process() {
    const selected = (files.get('main') ?? []).map(item => item.file);
    const [file] = selected;
    if (tool.id === 'job-photo') {
      return jobFiles();
    }
    if (!file) throw new ToolError('needFile');

    switch (tool.id) {
      case 'pdf-to-word': {
        const { pdfToDocx } = await import('./pdf-to-docx.js');
        return [await pdfToDocx(file, progress('rendering'))];
      }
      case 'word-to-pdf': {
        if (!tool.localWord) {
          const { docxToPdf } = await import('./docx-to-pdf.js');
          return [await docxToPdf(file, progress('rendering'), cancellation.signal)];
        }
        const response = await fetch(new URL(`./api/${tool.id}`, document.baseURI), {
          method: 'POST', body: file, signal: cancellation.signal,
          headers: { 'X-Kajer-Desk': 'word-conversion', 'Content-Type': 'application/octet-stream' }
        });
        if (!response.ok) {
          const problem = await response.json().catch(() => null);
          throw new ToolError(problem?.error ?? 'wordUnavailable');
        }
        const blob = await response.blob();
        if (!blob.size || blob.type !== 'application/pdf') {
          throw new ToolError('wordUnavailable');
        }
        return [{ name: `${fileName(file)}.pdf`, blob }];
      }
      case 'compress-pdf':
        return [await compressPdf(file, value('mode'), progress('rendering'), integer('targetKb', true))];
      case 'image-to-pdf':
        return [await imagesToPdf(selected, {
          pageSize: value('pageSize'), orientation: value('orientation'), margin: integer('margin')
        }, progress('fileProgress'))];
      case 'merge-pdf':
        if (selected.length < 2) throw new ToolError('needTwo');
        return [await mergePdfs(selected, progress('fileProgress'))];
      case 'pdf-to-jpg': {
        const outputs = await pdfToJpg(file, value('pages'), Number(value('scale')), progress('rendering'));
        if (outputs.length > 1) {
          const zip = await makeZip(outputs);
          outputs.unshift({ name: `${fileName(file)}-jpg.zip`, blob: zip, downloadKey: 'downloadZip' });
        }
        return outputs;
      }
      case 'resize-image': {
        const settings = imageSettings('main', true);
        const extension = value('format') === 'jpeg' ? 'jpg' : value('format');
        const blob = await resizeImage(images.get('main'), settings);
        return [{ name: `${fileName(file)}-${settings.width}x${settings.height}.${extension}`, blob,
          width: settings.width, height: settings.height }];
      }
      case 'pdf-long-image': {
        const type = `image/${value('format')}`;
        return [await pdfToLongImage(file, {
          range: value('pages'), width: Number(value('width')), gap: value('gap'), type
        }, progress('rendering'))];
      }
      case 'stamp-pdf': {
        const watermarkOn = element('watermarkOn').checked;
        const signature = images.get('signature');
        if (!watermarkOn && !element('dateOn').checked && !signature) throw new ToolError('stampNothing');
        const text = value('watermarkText').trim() || t('stampWatermarkDefault');
        return [await stampPdf(file, {
          range: value('pages'),
          watermark: watermarkOn ? text : '',
          opacity: Number(value('opacity')),
          date: element('dateOn').checked ? dateStamp() : '',
          dateCorner: value('dateCorner'),
          signature,
          signaturePosition: value('signaturePosition'),
          signatureSize: Number(value('signatureSize')),
          signaturePages: value('signaturePages')
        }, progress('rendering'))];
      }
      case 'organize-pdf':
        if (!pages.length) throw new ToolError('needPage');
        return [await organizePdf(file, pages, value('output') === 'split', progress('rendering'))];
    }
  }

  function setupDrop(slot) {
    const zone = form.querySelector(`[data-drop="${slot}"]`);
    let depth = 0;
    zone.addEventListener('dragenter', event => {
      event.preventDefault();
      if (working) return;
      depth++;
      zone.classList.add('dragging');
    });
    zone.addEventListener('dragover', event => event.preventDefault());
    zone.addEventListener('dragleave', () => {
      if (--depth <= 0) {
        depth = 0;
        zone.classList.remove('dragging');
      }
    });
    zone.addEventListener('drop', event => {
      event.preventDefault();
      depth = 0;
      zone.classList.remove('dragging');
      void addFiles(slot, event.dataTransfer.files);
    });
  }

  for (const slot of slots) setupDrop(slot);
  form.addEventListener('change', event => {
    const slot = event.target.dataset.file;
    if (!slot) return;
    const selected = Array.from(event.target.files);
    event.target.value = '';
    void addFiles(slot, selected);
  });
  form.addEventListener('input', event => {
    const input = event.target;
    if (input.dataset.file || working) return;
    touchSettings();
    if (input.dataset.cropSlot) renderCrop(input.dataset.cropSlot);
    else if (tool.id === 'resize-image') renderCrop('main');
    else if (/^(photo|signature)(Width|Height)$/.test(input.name)) {
      renderCrop(input.name.startsWith('photo') ? 'photo' : 'signature');
    }
    if (input.name === 'targetKb') syncSizePresets();
    if (input.name === 'mode' || input.name === 'pageSize') refresh();
  });

  form.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || working) return;
    if (button.dataset.print) return void printResult(Number(button.dataset.print));
    if (button.dataset.pick) form.querySelector(`[data-file="${button.dataset.pick}"]`).click();
    if (button.dataset.target) {
      element('targetKb').value = button.dataset.target;
      touchSettings();
      syncSizePresets();
    }
    if (button.hasAttribute('data-restore')) {
      touchSettings();
      restorePages();
    }
    if (!button.dataset.action) return;
    const { action, item } = button.dataset;
    if (button.closest('[data-page-actions]')) editPage(action, Number(item));
    else editFile(button.closest('[data-file-actions]').dataset.fileActions, action, Number(item));
    const successor = form.querySelector(`[data-action="${action}"][data-item="${item}"]:enabled`);
    if (event.detail === 0) (successor ?? form.querySelector(`[data-item="${item}"]:enabled`) ?? processButton).focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (working || pending.size) return;
    working = true;
    clearResults();
    syncBusy();
    report('processing');
    try {
      const outputs = await process();
      if (!active) return;
      resultFiles = outputs.map(output => ({ ...output, url: URL.createObjectURL(output.blob) }));
      renderResults();
      resultPreview?.setFile(outputs.find(({ name, blob }) => isPdfFile({ name, type: blob.type }))?.blob);
      const unchanged = outputs[0].originalSize === outputs[0].blob.size;
      report(unchanged ? (outputs[0].targetKb ? 'alreadyFits' : 'noSavings') : 'ready');
      if (window.innerWidth < 800) resultsPanel.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    } catch (error) {
      if (active) report(error instanceof ToolError ? error.message : 'genericError', true);
    } finally {
      working = false;
      if (active) syncBusy();
    }
  });

  if (tool.id === 'job-photo') {
    const signature = takeJobSignature();
    if (signature) queueMicrotask(() => { if (active) void addFiles('signature', [signature]); });
  }

  return {
    refresh,
    destroy() {
      active = false;
      cancellation.abort();
      pending.clear();
      previewSequence++;
      closePdf();
      disposeCanvas(visiblePage);
      for (const image of images.values()) image.close?.();
      form.querySelectorAll('canvas').forEach(disposeCanvas);
      clearResults();
    }
  };
}
