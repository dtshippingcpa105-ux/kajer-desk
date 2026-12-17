import { icon } from './icons.js';

export const label = (key, className = '') => `<span class="${className}" data-t="${key}"></span>`;

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

export function homeView(publicDemo = false) {
  return `
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-content">
        <h1 id="hero-title">${label('heroFirst')} ${label('heroSecond', 'hero-accent')}</h1>
        <p data-t="heroDescription"></p>
        <div class="hero-actions">
          <a class="button primary" href="#tools">${label('browse')} ${icon('arrow')}</a>
          <span class="hero-privacy">${icon('shield')} ${label('localShort')}</span>
        </div>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="art-orbit orbit-wide"></div><div class="art-orbit orbit-small"></div>
        <span class="art-spark spark-top">✦</span><span class="art-spark spark-bottom">✧</span>
        <div class="art-back"><i></i><i></i><i></i></div>
        <div class="art-paper">
          <div class="paper-corner"></div>
          <div class="paper-icon">${icon('file')}</div>
          <span class="paper-line line-long"></span><span class="paper-line"></span><span class="paper-line line-short"></span>
          <b>PDF</b>
        </div>
        <div class="art-image">${icon('image')}</div>
        <div class="art-check">${icon('check')}</div>
      </div>
    </section>
    <section class="library" id="tools" aria-labelledby="tools-title" tabindex="-1">
      <div class="library-heading">
        <h2 id="tools-title" data-t="library"></h2>
        <label class="search">
          ${icon('search')}
          <input type="search" id="tool-search" data-a="search" data-placeholder="search" autocomplete="off">
        </label>
      </div>
      <div class="library-toolbar">
        <div class="filters" role="group" data-a="filters">
          <button type="button" data-filter="all">${icon('grid')}${label('all')}</button>
          <button type="button" data-filter="pdf">${label('pdf')}</button>
          <button type="button" data-filter="image">${label('image')}</button>
          <button type="button" data-filter="text">${label('text')}</button>
        </div>
        <p class="tool-count" aria-live="polite"></p>
      </div>
      <div class="tool-grid"></div>
    </section>
    <section id="privacy" class="privacy" tabindex="-1" aria-labelledby="privacy-title">
      <div class="privacy-icon">${icon('shield')}</div>
      <div><h2 id="privacy-title" data-t="privacyTitle"></h2><p data-t="${publicDemo ? 'demoPrivacy' : 'privacyDetail'}"></p></div>
    </section>`;
}

export function cardView(tool, t) {
  return `<a class="tool-card" href="#${tool.id}">
    <span class="tool-icon ${tool.color}">${icon(tool.icon)}</span>
    <h3>${t(tool.id)}</h3>
    <p>${t(`${tool.id}Desc`)}</p>
    <span class="card-arrow">${icon('arrow')}</span>
  </a>`;
}

function upload(slot, kind, multiple = false, title, limits) {
  const pdfTypes = '.pdf,application/pdf';
  const imageTypes = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';
  const types = { pdf: pdfTypes, image: imageTypes, document: `${pdfTypes},${imageTypes}`,
    word: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  const choose = {
    pdf: multiple ? 'selectPdfs' : 'selectPdf',
    image: multiple ? 'selectImages' : 'selectImage',
    document: 'selectDocs',
    word: 'wordFile'
  }[kind];
  const heading = title ? `<h2 id="${slot}-title" data-t="${title}"></h2>` : '';
  return `<div class="upload-block" data-slot="${slot}">
    ${heading}
    <div class="dropzone" data-drop="${slot}">
      <span class="drop-icon">${icon('upload')}</span>
      <input type="file" data-file="${slot}" data-a="${title ?? choose}" accept="${types[kind]}" ${multiple ? 'multiple' : ''} hidden>
      <button class="button pick" type="button" data-pick="${slot}">${label(choose)}</button>
      <p class="drop-caption" data-t="drop"></p>
      <p class="file-limits" data-t="${limits ?? `${kind}Limits`}"></p>
    </div>
    <div data-file-list="${slot}"></div>
  </div>`;
}

function select(name, key, options) {
  return `<label class="field">${label(key)}<select name="${name}">${options.map(([value, title]) =>
    `<option value="${value}" data-t="${title}"></option>`
  ).join('')}</select></label>`;
}

function numeric(name, key, { value = '', min = 1, max, placeholder = '', describedBy = '' }) {
  return `<label class="field">${label(key)}<input type="text" inputmode="numeric" name="${name}" value="${value}" maxlength="6" data-min="${min}" data-max="${max}" ${placeholder ? `data-placeholder="${placeholder}"` : ''} ${describedBy ? `aria-describedby="${describedBy}"` : ''}></label>`;
}

function cropControls(slot) {
  return `<div class="crop-controls" data-crop="${slot}" hidden>
    <div class="canvas-frame"><canvas data-image-preview="${slot}" width="1" height="1" role="img" data-a="cropPreview"></canvas></div>
    <div class="range-fields">
      <label>${label('cropX')}<input type="range" data-axis="x" data-crop-slot="${slot}" min="0" max="100" value="50"></label>
      <label>${label('cropY')}<input type="range" data-axis="y" data-crop-slot="${slot}" min="0" max="100" value="50"></label>
    </div>
  </div>`;
}

function jobImage(slot, width, height, limit) {
  return `<section aria-labelledby="${slot}-title">
    ${upload(slot, 'image', false, slot, `${slot}Limits`)}
    <details class="job-size">
      <summary data-t="tailorImage"></summary>
      <div class="job-size-fields">
        <div class="field-pair">
          ${numeric(`${slot}Width`, 'width', { value: width, max: 4096 })}
          ${numeric(`${slot}Height`, 'height', { value: height, max: 4096 })}
        </div>
        ${numeric(`${slot}MaxKb`, 'maxKb', { value: limit, max: 40000 })}
      </div>
    </details>
    ${cropControls(slot)}
  </section>`;
}

function settings(id) {
  const options = {
    'compress-pdf': `${select('mode', 'mode', [['balanced', 'balanced'], ['strong', 'strong'], ['high', 'high'], ['preserve', 'preserve']])}
      <p class="field-note" data-mode-hint data-t="rasterHint"></p>
      ${numeric('targetKb', 'targetSize', { max: 40000, placeholder: 'optional', describedBy: 'target-help' })}
      <div class="size-preset-list" role="group" data-a="sizePresets">
        ${[200, 500, 1000].map(size => `<button type="button" class="button subtle" data-target="${size}" aria-pressed="false" data-t="${size}kb"></button>`).join('')}
      </div>
      <p id="target-help" class="field-note" data-t="targetHint"></p>`,
    'image-to-pdf': `${select('pageSize', 'pageSize', [['A4', 'a4'], ['Letter', 'letter'], ['original', 'original']])}
      ${select('orientation', 'orientation', [['auto', 'auto'], ['portrait', 'portrait'], ['landscape', 'landscape']])}
      ${numeric('margin', 'margin', { value: 8, min: 0, max: 24 })}`,
    'merge-pdf': '<p class="field-note" data-t="mergeTip"></p>',
    'word-to-pdf': '<p class="field-note" data-t="wordToPdfHint"></p>',
    'pdf-to-word': '<p class="field-note" data-t="pdfToWordHint"></p><a class="back-link" href="#scan-text" data-t="scan-text"></a>',
    'pdf-to-jpg': `<label class="field">${label('pages')}<input type="text" name="pages" placeholder="1, 3–5" aria-describedby="page-range-help"></label>
      <p id="page-range-help" class="field-note" data-t="pageRangeHint"></p>
      ${select('scale', 'jpgQuality', [[2, 'normalDpi'], [3, 'highDpi']])}`,
    'resize-image': `<div class="field-pair">${numeric('width', 'width', { value: 1200, max: 4096 })}${numeric('height', 'height', { value: 900, max: 4096 })}</div>
      ${select('format', 'format', [['jpeg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']])}
      ${numeric('maxKb', 'maxKb', { max: 40000, placeholder: 'optional' })}
      ${select('fit', 'fit', [['crop', 'cropFill'], ['contain', 'fitInside']])}`,
    'job-photo': '<p class="field-note" data-t="jobNote"></p>',
    'organize-pdf': `${select('output', 'output', [['organized', 'organized'], ['split', 'split']])}
      <p class="field-note" data-t="organizeTip"></p>`
  };
  return options[id];
}

export function workspaceHeading(tool) {
  return `<a class="back-link" href="#tools">${icon('back')}${label('back')}</a>
    <div class="work-heading">
      <span class="tool-icon ${tool.color}">${icon(tool.icon)}</span>
      <div><h1 data-t="${tool.id}"></h1><p data-t="${tool.id}Desc"></p></div>
    </div>`;
}

function resultPreview() {
  return `<details class="result-preview" data-pdf-result-preview hidden>
    <summary data-t="previewPdf"></summary>
    <div class="preview-pagination">
      <button type="button" class="button subtle" data-preview-prev data-t="previousPage" disabled></button>
      <span data-preview-count aria-live="polite"></span>
      <button type="button" class="button subtle" data-preview-next data-t="nextPage" disabled></button>
    </div>
    <div class="page-preview" data-output-canvas>
      <p data-preview-status role="status"></p>
    </div>
  </details>`;
}

export function workspaceView(tool) {
  let area;
  if (tool.id === 'job-photo') {
    area = `<div class="job-uploads">
      ${jobImage('photo', 300, 300, 100)}
      ${jobImage('signature', 300, 80, 60)}
    </div>
    <section class="job-documents" aria-labelledby="documents-title">
      ${upload('documents', 'document', true, 'jobDocs', 'documentLimits')}
      <p class="field-note" data-t="jobDocNote"></p>
      <div class="job-documents-target">
        ${numeric('documentKb', 'targetSize', { max: 40000, placeholder: 'optional', describedBy: 'job-doc-help' })}
        <p id="job-doc-help" class="field-note" data-t="jobDocHint"></p>
      </div>
    </section>`;
  } else {
    area = upload('main', tool.input, tool.multiple);
  }
  if (tool.id === 'resize-image') area += cropControls('main');
  if (tool.id === 'organize-pdf') {
    area += `<section class="organizer" data-organizer hidden>
      <div class="organizer-heading"><h2 data-t="pages"></h2><button type="button" class="button subtle" data-restore data-t="restorePages"></button></div>
      <div class="page-preview" hidden data-page-preview></div>
      <div class="page-list" data-page-list></div>
    </section>`;
  }
  return `
    <section class="workspace">
      ${workspaceHeading(tool)}
      <form class="work-form" novalidate>
        <fieldset class="work-grid">
          <div class="file-area">
            ${area}
            <div data-results class="results" hidden></div>
            ${['compress-pdf', 'job-photo', 'word-to-pdf'].includes(tool.id) ? resultPreview() : ''}
          </div>
          <aside class="settings" aria-labelledby="settings-title">
            <h2 id="settings-title" data-t="optionTitle"></h2>
            <div class="fields">${settings(tool.id)}</div>
            <button type="submit" class="button process">${label(`${tool.id}Process`)}${icon('arrow')}</button>
            <p class="status" data-status role="status" aria-live="polite" hidden></p>
            <div class="settings-privacy">${icon('shield')}${label(tool.localWord ? 'wordLocal' : 'onDevice')}</div>
          </aside>
        </fieldset>
      </form>
    </section>`;
}
