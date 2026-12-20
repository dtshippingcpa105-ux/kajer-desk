import { showProgress } from './progress.js';
import { isPdfFile, ToolError } from './files.js';
import { icon } from './icons.js';
import { label, workspaceHeading } from './views.js';

export function scanView(tool) {
  return `<section class="workspace">
    ${workspaceHeading(tool)}
    <form class="scan-form" novalidate>
      <fieldset class="work-grid">
        <div class="file-area">
          <div class="dropzone scan-drop">
            <span class="drop-icon">${icon('scan')}</span>
            <input type="file" id="scan-file" data-a="scanFile" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" hidden>
            <input type="file" id="scan-camera" data-a="takePhoto" accept="image/*" capture="environment" hidden>
            <div class="scan-buttons">
              <button type="button" class="button pick" data-pick-scan data-t="scanFile"></button>
              <button type="button" class="button subtle" data-pick-camera data-t="takePhoto"></button>
            </div>
            <p class="drop-caption" data-t="drop"></p>
            <p class="file-limits" data-t="documentLimits"></p>
          </div>
          <div class="file-row scan-file-row" hidden>
            <span class="file-icon">${icon('file')}</span>
            <div class="file-info"><strong data-scan-name></strong><small data-scan-size></small></div>
            <button type="button" class="icon-button" data-remove-scan data-a="remove">${icon('close')}</button>
          </div>
          <div class="canvas-frame scan-preview" hidden><img alt="" decoding="async"></div>
          <section class="scan-results" aria-labelledby="scan-text-heading" hidden>
            <label id="scan-text-heading" for="scan-output" data-t="scannedText"></label>
            <textarea id="scan-output" rows="8" spellcheck="false"></textarea>
            <div class="scan-buttons">
              <button type="button" class="button subtle" data-copy-output="scan-output" data-t="copyText"></button>
              <button type="button" class="button subtle" data-save-output="scan-output" data-t="downloadText"></button>
              <button type="button" class="button pick" data-translate-output data-t="translateText"></button>
            </div>
            <div class="scan-translation" hidden>
              <label for="scan-translation" data-t="translatedText"></label>
              <textarea id="scan-translation" rows="7" readonly></textarea>
              <div class="scan-buttons">
                <button type="button" class="button subtle" data-copy-output="scan-translation" data-t="copyText"></button>
                <button type="button" class="button subtle" data-save-output="scan-translation" data-t="downloadText"></button>
              </div>
            </div>
            <p class="field-note" data-t="translationHint"></p>
            <p class="status" data-scan-result-status role="status" hidden></p>
          </section>
        </div>
        <aside class="settings" aria-labelledby="scan-settings">
          <h2 id="scan-settings" data-t="optionTitle"></h2>
          <div class="fields">
            <label class="field">${label('scanLanguage')}
              <select name="language">
                <option value="ben+eng" data-t="scanMixed"></option>
                <option value="ben" data-t="scanBangla"></option>
                <option value="eng" data-t="scanEnglish"></option>
              </select>
            </label>
            <div class="fields scan-pages" hidden>
              <label class="field">${label('pages')}<input type="text" name="pages" placeholder="1, 3–5" aria-describedby="scan-page-help"></label>
              <p id="scan-page-help" class="field-note" data-t="scanRangeHint"></p>
            </div>
            <p class="field-note" data-t="scanHint"></p>
          </div>
          <button type="submit" class="button process">${label('scanProcess')}${icon('arrow')}</button>
          <button type="button" class="button subtle scan-direct" data-scan-direct data-t="scanTranslate"></button>
          <p class="status" data-scan-status role="status" hidden></p>
          <div class="settings-privacy">${icon('shield')}${label('onDevice')}</div>
        </aside>
      </fieldset>
    </form>
  </section>`;
}

export function mountScan(form, { t, number, apply }) {
  const get = selector => form.querySelector(selector);
  const fieldset = get('fieldset');
  const results = get('.scan-results');
  const preview = get('.scan-preview');
  const extracted = get('#scan-output');
  const translated = get('#scan-translation');
  const abort = new AbortController();
  let file;
  let imageUrl;
  let worker;
  let translationJob;
  let sequence = 0;
  let active = true;
  let message;

  function renderMessages() {
    if (message?.detail.percent !== undefined && form.getAttribute('aria-busy') === 'true') {
      showProgress(get('[data-scan-status]'), true, message.detail.percent, 100);
    }
    const detail = message ? Object.fromEntries(Object.entries(message.detail).map(([key, value]) => [key, number(value)])) : {};
    for (const selector of ['[data-scan-status]', '[data-scan-result-status]']) {
      const node = get(selector);
      node.hidden = !message || (selector.includes('result') && results.hidden);
      node.classList.toggle('error', Boolean(message?.error));
      node.textContent = message ? t(message.key, detail) : '';
    }
    if (file) get('[data-scan-size]').textContent = file.size >= 1_000_000
      ? `${number(file.size / 1_000_000, 2)} MB` : `${number(file.size / 1000, 2)} KB`;
  }

  function refresh() {
    apply(form);
    renderMessages();
  }

  function report(key, error = false, detail = {}) {
    if (!active) return;
    message = key ? { key, error, detail } : undefined;
    renderMessages();
  }

  function clearTranslation() {
    translated.value = '';
    get('.scan-translation').hidden = true;
  }

  function clearResults() {
    extracted.value = '';
    results.hidden = true;
    clearTranslation();
  }

  function releaseImage() {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = undefined;
    preview.querySelector('img').removeAttribute('src');
    preview.hidden = true;
  }

  function selectFile(selected) {
    if (fieldset.disabled) return;
    if (selected && (!selected.size || !(isPdfFile(selected) || /^image\/(jpeg|png|webp)$/.test(selected.type)
      || /\.(jpe?g|png|webp)$/i.test(selected.name)))) return report('wrongDocument', true);
    if (selected?.size > 40_000_000) return report('tooLarge', true);
    releaseImage();
    clearResults();
    file = selected;
    get('.scan-file-row').hidden = !file;
    get('.scan-pages').hidden = !file || !isPdfFile(file);
    get('[name=pages]').value = '';
    if (file) {
      get('[data-scan-name]').textContent = file.name;
      if (!isPdfFile(file)) {
        imageUrl = URL.createObjectURL(file);
        preview.querySelector('img').src = imageUrl;
        preview.hidden = false;
      }
    }
    report();
  }

  function busy(value) {
    showProgress(get('[data-scan-status]'), value);
    fieldset.disabled = value;
    form.setAttribute('aria-busy', String(value));
  }

  function translateInWorker(text) {
    if (!worker) {
      worker = new Worker(new URL('./translate-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (data.id !== translationJob?.id) return;
        if (data.progress !== undefined) {
          report('translating', false, { percent: Math.round(data.progress * 100) });
          return;
        }
        const job = translationJob;
        translationJob = undefined;
        if (data.error) job.reject(new ToolError('translationFailed'));
        else job.resolve(data.text);
      };
      worker.onerror = () => {
        translationJob?.reject(new ToolError('translationFailed'));
        translationJob = undefined;
        worker.terminate();
        worker = undefined;
      };
    }
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      translationJob = { id, resolve, reject };
      worker.postMessage({ id, text });
    });
  }

  async function translateCurrent() {
    const text = extracted.value.trim();
    if (!text) throw new ToolError('textRequired');
    if (text.length > 8000) throw new ToolError('translationTooLong');
    clearTranslation();
    report('translationLoading');
    translated.value = await translateInWorker(text);
    if (!active) return;
    get('.scan-translation').hidden = false;
    report('translationDone');
    if (innerWidth < 800) get('.scan-translation').scrollIntoView({ block: 'start' });
  }

  async function withStatus(task, fallback) {
    if (fieldset.disabled) return;
    busy(true);
    try {
      await task();
    } catch (error) {
      if (active) report(error instanceof ToolError ? error.message : fallback, true);
    } finally {
      if (active) busy(false);
    }
  }

  function runScan(andTranslate) {
    return withStatus(async () => {
      if (!file) throw new ToolError('needFile');
      clearResults();
      report('scanLoading');
      const { recognizeText } = await import('./recognition.js');
      const language = andTranslate ? 'eng' : get('[name=language]').value;
      const output = await recognizeText(file, language, get('[name=pages]').value, (current, total, progress) => {
        report('scanProgress', false, { current, total, percent: Math.round(progress * 100) });
      }, abort.signal);
      if (!active) return;
      if (!output) throw new ToolError('scanNoText');
      extracted.value = output;
      results.hidden = false;
      if (andTranslate) {
        try { await translateCurrent(); } catch (error) {
          throw error instanceof ToolError ? error : new ToolError('translationFailed');
        }
      } else {
        report('scanComplete');
        if (innerWidth < 800) results.scrollIntoView({ block: 'start' });
      }
    }, 'scanFailed');
  }

  const drop = get('.scan-drop');
  drop.addEventListener('dragover', event => {
    event.preventDefault();
    if (!fieldset.disabled) drop.classList.add('dragging');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('dragging');
    if (event.dataTransfer.files.length > 1) return report('tooManyScan', true);
    selectFile(event.dataTransfer.files[0]);
  });

  for (const id of ['scan-file', 'scan-camera']) {
    const chooser = get(`#${id}`);
    chooser.addEventListener('change', () => {
      if (chooser.files.length) selectFile(chooser.files[0]);
      chooser.value = '';
    });
  }
  get('[data-pick-scan]').onclick = () => get('#scan-file').click();
  get('[data-pick-camera]').onclick = () => get('#scan-camera').click();
  get('[data-remove-scan]').onclick = () => selectFile();
  get('[data-scan-direct]').onclick = () => void runScan(true);
  get('[data-translate-output]').onclick = () => void withStatus(translateCurrent, 'translationFailed');
  extracted.addEventListener('input', () => { clearTranslation(); report(); });
  form.addEventListener('submit', event => { event.preventDefault(); void runScan(false); });
  form.addEventListener('click', async event => {
    const button = event.target.closest('[data-copy-output], [data-save-output]');
    if (!button) return;
    const textArea = get(`#${button.dataset.copyOutput ?? button.dataset.saveOutput}`);
    if (!textArea.value.trim()) return report('textRequired', true);
    if (button.dataset.copyOutput) {
      try {
        await navigator.clipboard.writeText(textArea.value);
        report('copySuccess');
      } catch {
        textArea.focus();
        textArea.select();
        report('selectToCopy');
      }
    } else {
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([textArea.value], { type: 'text/plain;charset=utf-8' }));
      link.href = url;
      link.download = `${textArea.id}.txt`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });

  return {
    refresh,
    destroy() {
      active = false;
      abort.abort();
      worker?.terminate();
      translationJob?.reject(new DOMException('Cancelled', 'AbortError'));
      releaseImage();
    }
  };
}
