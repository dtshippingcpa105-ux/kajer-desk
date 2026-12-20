import { showProgress } from './progress.js';
import { dateStamp, fileName, isPdfFile, openRenderedPdf, renderPdfPage, ToolError } from './files.js';
import { mountScannerCamera, overlayPoints, readBarcode } from './scanner-camera.js';
import { canvasBlob, correctedPage, detectPaper, fullCorners, imageCanvas, loadVision, scaledCanvas, transparentSignature, validCorners } from './scanner-image.js';
import { sendJobSignature } from './scanner-handoff.js';
import { deleteScan, deleteShare, getScan, getScans, getShare, purgeShares, saveScan } from './scanner-storage.js';
import { installAvailable, installDesk, scannerOffline } from './pwa.js';
import { escapeHtml } from './views.js';

const maximumPages = 30;
const normalizePoint = (event, element) => {
  const bounds = element.getBoundingClientRect();
  const clamp = value => Math.max(0, Math.min(1, value));
  return [clamp((event.clientX - bounds.left) / bounds.width), clamp((event.clientY - bounds.top) / bounds.height)];
};

export function mountScanner(root, { t, number, apply }) {
  const find = selector => root.querySelector(selector);
  const choice = name => find(`[data-choice="${name}"]`);
  const action = name => find(`[data-action="${name}"]`);
  const input = name => find(`[data-in="${name}"]`);
  const mode = () => choice('mode').value;
  const isQr = () => mode() === 'qr';
  const status = find('[data-scanner-status]');
  const sourceFrame = find('.scanner-source');
  const original = find('[data-original]');
  const preview = find('[data-preview]');
  const magnifier = find('.scanner-magnifier');
  const strip = find('[data-strip]');
  const cancel = new AbortController();
  const urls = new Map();
  const pages = [];
  let documents = [];
  let dirty = false, leaving, importing = false, space, shareValues, offlineKey, progress;
  const dialog = find('.scan-leave');
  const unload = event => {
    if (!dirty && !importing) return;
    event.preventDefault();
    event.returnValue = true;
  };
  window.addEventListener('beforeunload', unload, { signal: cancel.signal });

  function guard(proceed) {
    if (!dirty && !importing) return false;
    if (dialog.open) return true;
    camera.stop();
    leaving = proceed;
    dialog.showModal();
    return true;
  }

  dialog.addEventListener('click', async event => {
    const answer = event.target.dataset.leave;
    if (!answer) return;
    dialog.close();
    if (answer === 'stay') return;
    if (answer === 'save') {
      if (work || !pages.length) return report('scannerWorking');
      await operations.save();
      if (dirty) return status.scrollIntoView({ block: 'center' });
    }
    dirty = importing = false;
    leaving();
  });

  async function inspectStorage() {
    try {
      const estimate = await navigator.storage?.estimate();
      if (estimate?.quota) space = Math.max(0, Math.floor((estimate.quota - estimate.usage) / 1e6));
    } catch { /* Estimates can be unavailable in private browsing. */ }
    renderState();
  }

  function renderState() {
    find('[data-storage]').textContent = space === undefined ? '' : t('scannerSpace', { mb: number(space) });
    const bar = find('[data-offline-bar]');
    bar.hidden = !progress;
    if (progress) { bar.max = progress.total; bar.value = progress.current; }
    const localize = values => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, number(value)]));
    find('[data-offline-state]').textContent = progress ? t('scannerPack', localize(progress)) : offlineKey ? t(offlineKey) : '';
    const share = find('[data-share-result]');
    share.hidden = !shareValues;
    if (shareValues) share.textContent = t('scannerShareCount', localize(shareValues));
  }

  async function checkPack() {
    if (!('serviceWorker' in navigator)) offlineKey = 'scannerNoOffline';
    else try {
      const state = await scannerOffline();
      if (progress || cancel.signal.aborted) return;
      offlineKey = state.ready ? 'scannerOfflineReady' : state.prepared ? 'scannerRepair' : '';
    } catch { if (!offlineKey) offlineKey = 'scannerOfflineError'; }
    renderState();
  }
  let selected, editingCorners, corners, currentDocument, qrResult, signature, signatureResult, result;
  let searchableText = '';
  let work, cameraMessage, cameraActive, message, outputUrl, previewRevision = 0, draggedPage;
  let cornerGesture, highlightStart;
  const page = () => pages.find(item => item.id === selected);

  function report(key, error = false, values) {
    message = { key, error, values };
    status.hidden = !key;
    status.classList.toggle('error', error);
    const text = key ? t(key, values) : '';
    if (status.textContent !== text) status.textContent = text;
  }

  const camera = mountScannerCamera({
    video: find('video'), stage: find('.scanner-live'), polygon: find('[data-camera-quad]'),
    flash: action('flash'), auto: find('[data-auto] input'), isQr,
    onCapture: (frame, points) => run(async () => {
      if (canAdd()) await addFrame(frame, points);
    }),
    onCode: showCode,
    report(key, error) {
      find('[data-permission]').hidden = key !== 'scannerPermission';
      find('[data-retry]').hidden = key !== 'scannerManualCamera';
      if (error) return report(key, true);
      if (cameraMessage === key) return;
      cameraMessage = key;
      find('[data-camera-message]').textContent = t(key);
    },
    onState(active) {
      cameraActive = active;
      if (!active) find('[data-permission]').hidden = true;
      const caption = action('camera').querySelector('[data-t]');
      caption.dataset.t = active ? 'scannerStop' : 'scannerStart';
      caption.textContent = t(caption.dataset.t);
    }
  });

  function refresh() {
    renderState();
    for (const field of root.querySelectorAll('[data-doc-name], [data-doc-folder], [data-choice="mode"], [data-choice="filter"]')) {
      field.disabled = !!work;
    }
    find('[data-leave="save"]').disabled = !!work || !pages.length;
    if (message) report(message.key, message.error, message.values);
    if (cameraMessage) find('[data-camera-message]').textContent = t(cameraMessage);
    const hint = { qr: 'scannerQrHint', id: 'scannerIdHint', signature: 'scannerSigHint', book: 'scannerBookHint' }[mode()];
    const modeHint = find('[data-mode-hint]');
    modeHint.hidden = !hint;
    modeHint.textContent = hint ? t(hint) : '';
    action('install').hidden = !installAvailable();
    action('offline').hidden = !('serviceWorker' in navigator);
    action('capture').hidden = isQr();
    find('[data-auto]').hidden = isQr();
    find('.scanner-barcode').hidden = !isQr() || !qrResult;
    find('[data-pages]').hidden = isQr() || !pages.length;
    find('[data-edit]').hidden = isQr() || !page();
    find('[data-pdf-options]').hidden = isQr() || mode() === 'signature';
    find('[data-signature-options]').hidden = mode() !== 'signature';
    find('[data-ocr-options]').hidden = !find('[data-searchable]').checked;
    find('[data-mark-input]').hidden = !['watermark', 'note'].includes(choice('mark').value);
    find('.scanner-corrected-frame').toggleAttribute('data-marking', !!choice('mark').value);
    find('[data-kb]').placeholder = number(200);
    choice('paper').disabled = !!work || mode() === 'id';
    action('pdf').disabled = !!work || !pages.length;
    action('extract').disabled = !!work || !page();
    action('send').disabled = !!work || !signatureResult;
    action('save').disabled = !!work || !pages.length;
    action('undo').disabled = !!work || !page()?.marks.length;
    for (const name of ['files', 'photo', 'capture', 'clear', 'corners', 'rotate', 'remove', 'reset', 'straighten', 'offline', 'print']) {
      action(name).disabled = !!work;
    }
    if (result) find('[data-output-size]').textContent = `${number(result.blob.size / 1000, 1)} KB`;
    root.querySelectorAll('[data-corner]').forEach(el => el.setAttribute('aria-label', t('scannerCorner', { number: number(Number(el.dataset.corner) + 1) })));
    renderStrip();
    renderLibrary();
  }

  function clearOutput() {
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = result = signatureResult = undefined;
    find('[data-output]').hidden = true;
    find('[data-download]').removeAttribute('href');
    find('[data-signature-result]').removeAttribute('src');
  }

  function publishOutput(name, blob) {
    clearOutput();
    result = { name, blob };
    outputUrl = URL.createObjectURL(blob);
    const link = find('[data-download]');
    link.href = outputUrl;
    link.download = name;
    const image = find('[data-signature-result]');
    image.hidden = blob.type !== 'image/png';
    if (!image.hidden) image.src = outputUrl;
    find('[data-output]').hidden = false;
    if (window.innerWidth < 760) find('[data-output]').scrollIntoView({ block: 'nearest' });
  }

  function renderStrip() {
    find('[data-page-count]').textContent = t('scannerPageCount', { count: number(pages.length) });
    const index = pages.findIndex(item => item.id === selected);
    const earlier = action('backward'), later = action('forward');
    if (earlier) earlier.disabled = !!work || index <= 0;
    if (later) later.disabled = !!work || index < 0 || index === pages.length - 1;
    strip.innerHTML = pages.map((item, index) => {
      const title = escapeHtml(t('scannerPage', { page: number(index + 1) }));
      return `<div class="scanner-thumb" data-page-id="${item.id}">
        <button type="button" data-open-page="${item.id}" aria-label="${title}" aria-pressed="${selected === item.id}">
          <img alt="" src="${urls.get(item.id)}" style="transform:rotate(${item.rotation}deg)"><span>${title}</span>
        </button><button type="button" class="scanner-grip" data-drag-page="${item.id}" aria-label="${escapeHtml(t('scannerOrderHint'))}">⠿</button>
      </div>`;
    }).join('');
  }

  function restorePage(item) {
    urls.set(item.id, URL.createObjectURL(item.thumbnail));
    pages.push(item);
  }

  function selectPage(id) {
    selected = id;
    editingCorners = false;
    corners = undefined;
    choice('filter').value = page()?.filter ?? 'original';
    find('.scanner-corner-tools').hidden = true;
    find('[data-corrected]').hidden = false;
    void renderPreview();
    refresh();
  }

  async function renderPreview() {
    const token = ++previewRevision;
    const selectedPage = page();
    if (!selectedPage) {
      preview.width = preview.height = 0;
      return;
    }
    try {
      const canvas = await correctedPage(selectedPage, 950);
      try {
        if (token !== previewRevision || cancel.signal.aborted) return;
        preview.width = canvas.width;
        preview.height = canvas.height;
        preview.getContext('2d').drawImage(canvas, 0, 0);
      } finally {
        canvas.width = canvas.height = 0;
      }
    } catch (error) {
      if (token === previewRevision && !cancel.signal.aborted) report(error instanceof ToolError ? error.message : 'genericError', true);
    }
  }

  function canAdd(count = 1) {
    if (mode() === 'id' && pages.length + count > 2) throw new ToolError('scannerIdTwo');
    if (pages.length + count > maximumPages) throw new ToolError('scannerLimitPages');
    return !cancel.signal.aborted;
  }

  async function addFrame(frame, points) {
    if (!canAdd()) return;
    const thumbnail = scaledCanvas(frame, 140);
    try {
      const item = { id: crypto.randomUUID(), source: await canvasBlob(frame), thumbnail: await canvasBlob(thumbnail),
        corners: points ?? fullCorners(), filter: 'original', rotation: 0, marks: [] };
      cancel.signal.throwIfAborted();
      restorePage(item);
      dirty = true;
      clearOutput();
      searchableText = '';
      selectPage(item.id);
    } finally {
      thumbnail.width = thumbnail.height = 0;
    }
  }

  async function addFiles(files, counts) {
    if (files.reduce((sum, file) => sum + file.size, 0) > 80_000_000) throw new ToolError('scannerBatchSize');
    let failed = 0, limited = 0;
    let accepted = 0;
    let firstError;
    for (const file of files) {
      cancel.signal.throwIfAborted();
      try {
        if (!file.size || file.size > 40_000_000) throw new ToolError('scannerBadFile');
        if (isPdfFile(file) && !isQr()) {
          const source = await openRenderedPdf(file);
          try {
            if (!canAdd(source.document.numPages)) return;
            for (let number = 1; number <= source.document.numPages; number++) {
              const { canvas } = await renderPdfPage(source.document, number, 1.9);
              try { await addFrame(canvas); } finally { canvas.width = canvas.height = 0; }
            }
          } finally {
            await source.close();
          }
        } else {
          const frame = await imageCanvas(file, isQr() ? 1500 : 2200);
          try {
            if (isQr()) {
              const code = await readBarcode(frame);
              if (!code) throw new ToolError('scannerQrMiss');
              showCode(code);
            } else {
              const small = scaledCanvas(frame, 360);
              let points;
              try { points = detectPaper((await loadVision()).cv, small); } catch { /* Manual corners remain available. */ }
              finally { small.width = small.height = 0; }
              await addFrame(frame, points);
            }
          } finally {
            frame.width = frame.height = 0;
          }
        }
        accepted++;
      } catch (error) {
        if (['scannerLimitPages', 'scannerIdTwo'].includes(error.message)) limited++;
        firstError ??= error;
        failed++;
      }
    }
    if (counts) {
      shareValues = { ...counts, added: accepted, skipped: counts.total - accepted, limit: counts.limit + limited, failed: failed - limited };
      renderState();
    }
    if (failed && !accepted) throw firstError instanceof ToolError ? firstError : new ToolError('scannerBadFile');
    if (failed) report('scannerPartial', true);
  }

  function showCode(text) {
    if (qrResult === text) return;
    qrResult = text;
    find('[data-qr-value]').value = text;
    find('.scanner-barcode').hidden = false;
  }

  function renderCorners() {
    overlayPoints(find('[data-edit-quad]'), corners);
    root.querySelectorAll('[data-corner]').forEach((button, index) => {
      const [x, y] = corners[index];
      button.style.left = `${Math.max(2, Math.min(98, x * 100))}%`;
      button.style.top = `${Math.max(2, Math.min(98, y * 100))}%`;
    });
  }

  async function startCorners() {
    if (!page()) return;
    original.src = urls.get(`${page().id}:source`) ?? URL.createObjectURL(page().source);
    urls.set(`${page().id}:source`, original.src);
    // The magnifier needs decoded pixels even on the very first key press.
    await original.decode();
    cancel.signal.throwIfAborted();
    editingCorners = true;
    corners = page().corners.map(point => [...point]);
    find('[data-corrected]').hidden = true;
    find('.scanner-corner-tools').hidden = false;
    renderCorners();
  }

  function updateCorner(index, point) {
    const next = corners.map((corner, i) => i === index ? point : corner);
    if (!validCorners(next)) return;
    dirty = true;
    corners = next;
    renderCorners();
    if (!original.naturalWidth) return;
    const ctx = magnifier.getContext('2d');
    const [x, y] = point;
    const range = Math.max(24, original.naturalWidth * 0.075);
    ctx.fillStyle = '#edf3e9';
    ctx.fillRect(0, 0, 140, 140);
    ctx.drawImage(original, x * original.naturalWidth - range / 2, y * original.naturalHeight - range / 2,
      range, range, 0, 0, 140, 140);
    ctx.strokeStyle = '#15b86e';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(60, 70); ctx.lineTo(80, 70); ctx.moveTo(70, 60); ctx.lineTo(70, 80); ctx.stroke();
    magnifier.hidden = false;
  }

  function removePage(id) {
    for (const key of [id, `${id}:source`]) {
      if (urls.has(key)) URL.revokeObjectURL(urls.get(key));
      urls.delete(key);
    }
    pages.splice(pages.findIndex(item => item.id === id), 1);
  }

  function changed() {
    dirty = !!pages.length;
    if (!pages.length) currentDocument = undefined;
    clearOutput();
    searchableText = '';
    if (page()) choice('filter').value = page().filter;
    void renderPreview();
    refresh();
  }

  function reorder(id, index) {
    const from = pages.findIndex(item => item.id === id);
    if (from < 0 || index < 0 || index >= pages.length || from === index) return;
    dirty = true;
    pages.splice(index, 0, pages.splice(from, 1)[0]);
    clearOutput();
    searchableText = '';
    refresh();
  }

  function renderLibrary() {
    const search = find('[data-doc-search]').value.toLocaleLowerCase().trim();
    const escaped = value => escapeHtml(value ?? '');
    find('#scanner-folders').innerHTML = [...new Set(documents.map(item => item.folder).filter(Boolean))]
      .map(folder => `<option value="${escaped(folder)}"></option>`).join('');
    const matches = documents.filter(item => `${item.name} ${item.folder} ${item.text}`.toLocaleLowerCase().includes(search));
    find('[data-library]').innerHTML = matches.length ? matches.map(item => `<div class="scanner-record">
      <div><strong>${escaped(item.name)}</strong><small>${escaped(item.folder || t('scannerUnfiled'))} · ${escaped(t('scannerPageCount', { count: number(item.count) }))}</small></div>
      <div><button class="button subtle" type="button" data-record="${item.id}" data-library-action="open"${work ? ' disabled' : ''}>${escaped(t('scannerOpen'))}</button>
      <button class="button subtle" type="button" data-record="${item.id}" data-library-action="delete"${work ? ' disabled' : ''}>${escaped(t('scannerDelete'))}</button></div>
    </div>`).join('') : `<p class="field-note">${escaped(t('scannerNoDocuments'))}</p>`;
  }

  async function syncLibrary() {
    documents = (await getScans()).sort((a, b) => b.updated - a.updated);
    if (!cancel.signal.aborted) { renderLibrary(); void inspectStorage(); }
  }

  async function run(operation) {
    if (work || cancel.signal.aborted) return;
    work = true;
    showProgress(status, true);
    report('scannerWorking');
    refresh();
    try {
      await operation();
      if (message?.key === 'scannerWorking') report();
    } catch (error) {
      if (!cancel.signal.aborted) report(error instanceof ToolError ? error.message : 'genericError', true);
    } finally {
      work = false;
      showProgress(status, false);
      if (!cancel.signal.aborted) refresh();
    }
  }

  const operations = {
    retry: () => camera.retry(),
    camera() {
      if (cameraActive || !find('[data-permission]').hidden) camera.stop();
      else { report(); void camera.start(); }
    },
    files: () => input('files').click(), photo: () => input('photo').click(), capture: () => camera.capture(),
    'signature-file': () => input('signature').click(),
    corners: () => run(startCorners),
    reset: () => { dirty = true; corners = fullCorners(); renderCorners(); },
    straighten() {
      if (!editingCorners || !validCorners(corners)) return report('scannerBadCorners', true);
      page().corners = corners;
      selectPage(selected);
      changed();
    },
    rotate() { page().rotation = (page().rotation + 90) % 360; changed(); },
    remove() {
      const index = pages.findIndex(item => item.id === selected);
      removePage(selected);
      selectPage(pages[Math.min(index, pages.length - 1)]?.id);
      changed();
    },
    backward() { reorder(selected, pages.findIndex(item => item.id === selected) - 1); },
    forward() { reorder(selected, pages.findIndex(item => item.id === selected) + 1); },
    clear() {
      if (!confirm(t('scannerConfirmClear'))) return;
      while (pages.length) removePage(pages[0].id);
      shareValues = undefined;
      currentDocument = undefined;
      find('[data-doc-name]').value = find('[data-doc-folder]').value = '';
      selectPage();
      changed();
    },
    undo() { page().marks.pop(); changed(); },
    copy: () => run(async () => {
      try { await navigator.clipboard.writeText(qrResult); report('copySuccess'); }
      catch { const output = find('[data-qr-value]'); output.focus(); output.select(); report('selectToCopy'); }
    }),
    pdf: () => run(async () => {
      if (mode() === 'id' && pages.length !== 2) throw new ToolError('scannerIdTwo');
      const digits = find('[data-kb]').value.trim().replace(/[০-৯]/g, digit => String(digit.charCodeAt(0) - 0x09e6));
      if (digits && (!/^\d+$/.test(digits) || +digits < 1 || +digits > 40_000)) throw new ToolError('invalidNumber');
      const name = fileName({ name: `${find('[data-doc-name]').value.trim() || 'scan'}.pdf` }) + '.pdf';
      const { exportScans } = await import('./scanner-pdf.js');
      const languages = find('[data-searchable]').checked ? choice('ocr').value : '';
      const stamp = find('[data-stamp]').checked ? dateStamp() : '';
      const output = await exportScans(pages, { paper: choice('paper').value, cards: mode() === 'id', book: mode() === 'book', stamp, limit: +digits, languages, name },
        (current, total) => {
          showProgress(status, true, current, total);
          report('rendering', false, { current: number(current), total: number(total) });
        }, cancel.signal);
      cancel.signal.throwIfAborted();
      searchableText = output.text;
      publishOutput(output.name, output.blob);
      report(languages && !output.text ? 'scannerOcrNone' : 'ready');
    }),
    print: () => run(async () => {
      if (!result) return;
      const { printBlob } = await import('./print.js');
      await printBlob(result.blob, (current, total) => {
        showProgress(status, true, current, total);
        report('printPreparing', false, { current: number(current), total: number(total) });
      });
      report('ready');
    }),
    extract: () => run(async () => {
      const blob = await transparentSignature(page());
      cancel.signal.throwIfAborted();
      publishOutput('scanned-signature.png', blob);
      signature = signatureResult = blob;
      report('scannerSigReady');
    }),
    send() {
      const blob = signatureResult;
      if (blob && !guard(() => sendJobSignature(blob))) sendJobSignature(blob);
    },
    save: () => run(async () => {
      if (editingCorners && corners) operations.straighten();
      const record = { id: currentDocument ?? crypto.randomUUID(), updated: Date.now(), pages, mode: isQr() ? 'document' : mode(),
        name: find('[data-doc-name]').value.trim() || t('scannerUntitled'), folder: find('[data-doc-folder]').value.trim(), text: searchableText };
      try { await saveScan(record); await syncLibrary(); } catch { throw new ToolError('scannerStorageError'); }
      currentDocument = record.id;
      dirty = false;
      report('scannerSaved');
    }),
    offline: () => run(async () => {
      try {
        await scannerOffline(data => { progress = data; renderState(); });
        offlineKey = 'scannerOfflineReady';
      } catch (error) {
        offlineKey = error.message === 'quota' ? 'scannerQuota' : !navigator.onLine ? 'scannerReconnect' : 'scannerOfflineError';
      } finally {
        progress = undefined;
        void inspectStorage();
      }
    }),
    install: () => installDesk()
  };

  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || work) return;
    if (button.dataset.openPage) selectPage(button.dataset.openPage);
    if (button.dataset.action) void operations[button.dataset.action]?.();
    if (button.dataset.libraryAction) {
      const item = documents.find(entry => entry.id === button.dataset.record);
      if (button.dataset.libraryAction === 'delete' && confirm(t('scannerConfirmDelete'))) {
        void run(async () => {
          try { await deleteScan(item.id); await syncLibrary(); } catch { throw new ToolError('scannerStorageError'); }
          if (currentDocument === item.id) { currentDocument = undefined; dirty = !!pages.length; }
        });
      } else if (button.dataset.libraryAction === 'open' && (!pages.length || confirm(t('scannerConfirmOpen')))) {
        camera.stop();
        void run(async () => {
          const record = await getScan(item.id);
          if (!record) throw new ToolError('scannerStorageError');
          while (pages.length) removePage(pages[0].id);
          for (const entry of record.pages) restorePage(entry);
          currentDocument = record.id;
          dirty = false;
          clearOutput();
          searchableText = record.text;
          choice('mode').value = record.mode;
          find('[data-doc-name]').value = record.name;
          find('[data-doc-folder]').value = record.folder;
          selectPage(pages[0]?.id);
        });
      }
    }
  });

  root.addEventListener('input', event => {
    if (pages.length && event.target.matches('[data-doc-name], [data-doc-folder]')) dirty = true;
    if (event.target.matches('[data-doc-search]')) renderLibrary();
  });

  root.addEventListener('change', event => {
    const field = event.target;
    if (field.dataset.in) {
      shareValues = undefined;
      const files = Array.from(field.files);
      field.value = '';
      if (field.dataset.in === 'signature') {
        if (files[0]) void run(async () => {
          if (files[0].size > 40_000_000) throw new ToolError('scannerBadFile');
          signature = await transparentSignature({ source: files[0], corners: fullCorners(), rotation: 0 });
        });
      } else if (files.length) {
        importing = true;
        void run(() => addFiles(files)).finally(() => { importing = false; });
      }
      return;
    }
    const exportSetting = field.matches('[data-searchable], [data-kb], [data-choice="paper"], [data-choice="ocr"]');
    if (!field.dataset.choice && !exportSetting) return;
    if (field.dataset.choice === 'mode') {
      if (pages.length) dirty = true;
      camera.stop();
      clearOutput();
      report();
      if (mode() === 'id') choice('paper').value = 'A4';
    }
    if (field.dataset.choice === 'filter' && page()) {
      page().filter = field.value;
      changed();
    }
    if (exportSetting) clearOutput();
    refresh();
  });

  root.addEventListener('pointerdown', event => {
    if (work) return;
    const handle = event.target.closest('[data-corner]');
    if (handle && editingCorners) {
      cornerGesture = Number(handle.dataset.corner);
      handle.setPointerCapture(event.pointerId);
      updateCorner(cornerGesture, normalizePoint(event, sourceFrame));
    }
    if (event.target.dataset.dragPage) {
      draggedPage = event.target.dataset.dragPage;
      event.target.setPointerCapture(event.pointerId);
    }
    if (event.target === preview && choice('mark').value === 'highlight') {
      highlightStart = normalizePoint(event, preview);
      preview.setPointerCapture(event.pointerId);
    }
  });

  root.addEventListener('pointermove', event => {
    if (cornerGesture !== undefined) updateCorner(cornerGesture, normalizePoint(event, sourceFrame));
    if (!highlightStart) return;
    const [x, y] = normalizePoint(event, preview);
    const draft = find('.scanner-highlight-draft');
    draft.hidden = false;
    Object.assign(draft.style, { left: `${100 * Math.min(x, highlightStart[0])}%`, top: `${100 * Math.min(y, highlightStart[1])}%`,
      width: `${100 * Math.abs(x - highlightStart[0])}%`, height: `${100 * Math.abs(y - highlightStart[1])}%` });
  });

  root.addEventListener('pointerup', event => {
    cornerGesture = undefined;
    magnifier.hidden = true;
    if (draggedPage) {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-page-id]');
      if (target) reorder(draggedPage, pages.findIndex(item => item.id === target.dataset.pageId));
      draggedPage = undefined;
    }
    const type = choice('mark').value;
    if (event.target !== preview || !page() || !type || work) return;
    const [x, y] = normalizePoint(event, preview);
    const text = find('[data-mark-text]').value.trim();
    if (type === 'highlight') {
      if (!highlightStart) return;
      const [fromX, fromY] = highlightStart;
      highlightStart = undefined;
      find('.scanner-highlight-draft').hidden = true;
      if (Math.abs(x - fromX) < 0.01 || Math.abs(y - fromY) < 0.005) return;
      page().marks.push({ type, x: Math.min(x, fromX), y: Math.min(y, fromY), width: Math.abs(x - fromX), height: Math.abs(y - fromY) });
    } else if (type === 'signature') {
      if (!signature) return report('scannerNeedSig', true);
      page().marks.push({ type, x: Math.min(x, 0.94), y: Math.min(y, 0.96), blob: signature });
    } else {
      if (!text) return report('scannerNeedText', true);
      page().marks.push({ type, x, y, text });
    }
    changed();
  });

  root.addEventListener('pointercancel', () => {
    cornerGesture = highlightStart = draggedPage = undefined;
    magnifier.hidden = true;
    find('.scanner-highlight-draft').hidden = true;
  });

  root.addEventListener('keydown', event => {
    const index = event.target.dataset.corner;
    const movement = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (work || index === undefined || !movement || !corners) return;
    event.preventDefault();
    updateCorner(Number(index), corners[index].map((coordinate, axis) => Math.max(0, Math.min(1, coordinate + 0.01 * movement[axis]))));
  });

  const installReady = () => refresh();
  const background = () => { if (document.hidden) camera.stop(); };
  window.addEventListener('kajer-install', installReady);
  document.addEventListener('visibilitychange', background);
  void checkPack();
  navigator.serviceWorker?.addEventListener('controllerchange', checkPack, { signal: cancel.signal });
  void purgeShares().catch(() => {});
  void syncLibrary().catch(() => report('scannerStorageError', true));
  const url = new URL(location.href);
  const shareId = url.searchParams.get('shared');
  if (shareId) {
    importing = true;
    void run(async () => {
      try {
        const shared = await getShare(shareId);
        if (!shared) throw new ToolError('scannerShareLost');
        try { await addFiles(shared.files, shared.counts); }
        finally { await deleteShare(shareId); }
      } finally {
        importing = false;
        url.searchParams.delete('shared');
        if (!cancel.signal.aborted && location.search.includes('shared=')) history.replaceState(null, '', url.href);
      }
    });
  }
  apply(root);
  refresh();

  return { guard, refresh, destroy() {
    cancel.abort();
    camera.stop();
    window.removeEventListener('kajer-install', installReady);
    document.removeEventListener('visibilitychange', background);
    clearOutput();
    for (const url of urls.values()) URL.revokeObjectURL(url);
    preview.width = preview.height = 0;
  } };
}
