import { icon } from './icons.js';
import { label, workspaceHeading } from './views.js';

export function converterView(tool) {
  return `<section class="workspace">
    ${workspaceHeading(tool)}
    <form class="converter" data-converter>
      <div class="converter-directions" role="group" data-a="converterDirection">
        <button type="button" class="button subtle" data-direction="unicode" data-t="toUnicode"></button>
        <button type="button" class="button subtle" data-direction="bijoy" data-t="toBijoy"></button>
      </div>
      <div class="converter-panels">
        <div class="converter-panel converter-source">
          <label for="converter-input" data-source-label></label>
          <textarea id="converter-input" data-placeholder="pasteText" rows="8" spellcheck="false"></textarea>
          <button type="button" class="button subtle" data-sample data-t="useExample"></button>
        </div>
        <div class="converter-options">
          <div data-mixed-settings>
            <label class="keep-english"><input type="checkbox" id="keep-english">${label('keepEnglish')}</label>
            <p class="field-note" data-t="mixedTextHint"></p>
          </div>
          <p class="field-note" data-legacy-note data-t="legacyHint" hidden></p>
          <div class="converter-actions">
            <button type="submit" class="button process">${label('convertText')}${icon('arrow')}</button>
            <p class="status" role="status" data-converter-status hidden></p>
          </div>
        </div>
        <div class="converter-panel converter-result">
          <label for="converter-output" data-output-label></label>
          <textarea id="converter-output" rows="8" readonly spellcheck="false"></textarea>
          <button type="button" class="button subtle" data-copy disabled data-t="copyText"></button>
        </div>
      </div>
    </form>
  </section>`;
}

export function mountConverter(form, { t, apply }) {
  const input = form.querySelector('#converter-input');
  const output = form.querySelector('#converter-output');
  const keepEnglish = form.querySelector('#keep-english');
  const copy = form.querySelector('[data-copy]');
  const status = form.querySelector('[data-converter-status]');
  let direction = 'unicode';
  let revision = 0;
  let message;

  function report(key, error = false) {
    message = key;
    status.hidden = !key;
    status.classList.toggle('error', error);
    status.textContent = key ? t(key) : '';
  }

  function clearResult() {
    revision++;
    output.value = '';
    copy.disabled = true;
    report();
  }

  function refresh() {
    const toUnicode = direction === 'unicode';
    form.querySelector('[data-source-label]').dataset.t = toUnicode ? 'bijoyText' : 'unicodeText';
    form.querySelector('[data-output-label]').dataset.t = toUnicode ? 'unicodeText' : 'bijoyText';
    input.classList.toggle('legacy-text', toUnicode);
    output.classList.toggle('legacy-text', !toUnicode);
    form.querySelector('[data-mixed-settings]').hidden = !toUnicode;
    form.querySelector('[data-legacy-note]').hidden = toUnicode;
    form.querySelectorAll('[data-direction]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.direction === direction));
    });
    apply(form);
    status.textContent = message ? t(message) : '';
  }

  form.addEventListener('input', clearResult);
  form.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.direction && button.dataset.direction !== direction) {
      direction = button.dataset.direction;
      clearResult();
      refresh();
    }
    if (button.hasAttribute('data-sample')) {
      input.value = direction === 'unicode' ? 'Avgvi †mvbvi evsjv' : 'আমার সোনার বাংলা';
      clearResult();
      input.focus();
    }
    if (button !== copy || !output.value) return;
    const snapshot = revision;
    try {
      await navigator.clipboard.writeText(output.value);
      if (snapshot === revision) report('copySuccess');
    } catch {
      if (snapshot !== revision) return;
      output.focus();
      output.select();
      report('selectToCopy');
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const text = input.value;
    const snapshot = ++revision;
    if (!text.trim()) return report('textRequired', true);
    if (text.length > 200_000) return report('textTooLong', true);
    report('processing');
    try {
      const { toUnicode, toBijoy } = await import('../vendor/bijoy-unicode.mjs');
      if (snapshot !== revision) return;
      output.value = direction === 'unicode'
        ? toUnicode(text, { keepEnglish: keepEnglish.checked })
        : toBijoy(text);
      copy.disabled = !output.value;
      report('textReady');
    } catch {
      if (snapshot === revision) report('genericError', true);
    }
  });

  return { refresh, destroy: clearResult };
}
