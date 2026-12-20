import { icon } from './icons.js';

export const label = (key, className = '') => `<span class="${className}" data-t="${key}"></span>`;

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

export const popularTools = ['document-scanner', 'job-photo', 'compress-pdf', 'bijoy-unicode'];
const featuredTools = ['job-photo', 'bijoy-unicode'];

const related = {
  'document-scanner': ['job-photo', 'scan-text', 'compress-pdf'],
  'compress-pdf': ['merge-pdf', 'job-photo', 'organize-pdf'],
  'image-to-pdf': ['compress-pdf', 'merge-pdf', 'resize-image'],
  'merge-pdf': ['compress-pdf', 'organize-pdf', 'image-to-pdf'],
  'pdf-to-jpg': ['resize-image', 'organize-pdf', 'image-to-pdf'],
  'resize-image': ['job-photo', 'image-to-pdf', 'compress-pdf'],
  'job-photo': ['resize-image', 'compress-pdf', 'image-to-pdf'],
  'organize-pdf': ['merge-pdf', 'compress-pdf', 'pdf-to-jpg'],
  'bijoy-unicode': ['scan-text', 'pdf-to-word', 'job-photo'],
  'word-to-pdf': ['compress-pdf', 'merge-pdf', 'pdf-to-word'],
  'pdf-to-word': ['scan-text', 'bijoy-unicode', 'compress-pdf'],
  'scan-text': ['bijoy-unicode', 'pdf-to-word', 'pdf-to-jpg'],
  'pdf-long-image': ['pdf-to-jpg', 'compress-pdf', 'organize-pdf'],
  'stamp-pdf': ['document-scanner', 'compress-pdf', 'merge-pdf']
};

export function relatedView(tool, available) {
  const ids = (related[tool.id] ?? []).filter(id => available.some(item => item.id === id));
  if (!ids.length) return '';
  return `<section class="related" aria-labelledby="related-title">
    <h2 id="related-title" data-t="relatedTitle"></h2>
    <div class="related-list">${ids.map((id, index) => {
      const item = available.find(entry => entry.id === id);
      return `<a class="related-card" href="#${id}" style="--i:${index}">
        <span class="tool-icon ${item.color}">${icon(item.icon)}</span>
        <span><strong data-t="${id}"></strong><small data-t="${id}Desc"></small></span>
        <span class="card-arrow">${icon('arrow')}</span>
      </a>`;
    }).join('')}</div>
  </section>`;
}

export function homeView(publicDemo = false, toolTotal = 0) {
  return `
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-glow" aria-hidden="true"><i></i><i></i></div>
      <div class="hero-content">
        <p class="hero-tagline reveal-up" data-t="brandTagline"></p>
        <h1 id="hero-title">${label('heroFirst', 'reveal-line')} ${label('heroSecond', 'hero-accent reveal-line')}</h1>
        <p class="reveal-up" data-t="heroDescription"></p>
        <div class="hero-actions reveal-up">
          <a class="button primary shine" href="#tools">${label('browse')} ${icon('arrow')}</a>
          <a class="button ghost" href="#document-scanner">${icon('scan')}${label('document-scanner')}</a>
        </div>
        <ul class="hero-chips" role="list">
          <li style="--i:0">${icon('check')}${label('chipFree')}</li>
          <li style="--i:1">${icon('check')}${label('chipNoSignup')}</li>
          <li style="--i:2">${icon('shield')}${label('chipNoUpload')}</li>
        </ul>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="art-stage">
          <div class="art-orbit orbit-wide"></div>
          <div class="art-orbit orbit-small"></div>
          <span class="orbit-dot"></span>
          <div class="art-brand"><picture><source media="(max-width:610px)" srcset="./assets/brand/worknest-64.png"><img src="./assets/brand/worknest-192.png" alt="" width="192" height="192"></picture></div>
          <span class="art-tool art-tool-pdf">${icon('file')}</span>
          <span class="art-tool art-tool-scan">${icon('scan')}</span>
          <span class="art-tool art-tool-text">${icon('text')}</span>
        </div>
      </div>
    </section>
    <section class="stats" data-a="brand">
      <div class="stat"><strong data-count="${toolTotal}">${toolTotal}</strong><span data-t="statTools"></span></div>
      <div class="stat"><strong data-count="0">0</strong><span data-t="statPrivate"></span></div>
      <div class="stat"><strong data-count="2">2</strong><span data-t="statLang"></span></div>
      <div class="stat stat-flow"><span class="flow-label">${icon('shield')}<span data-t="onDevice"></span></span><span class="flow-track" aria-hidden="true"><i></i></span></div>
    </section>
    <section class="library" id="tools" aria-labelledby="tools-title" tabindex="-1">
      <div class="library-heading">
        <h2 id="tools-title" data-t="library"></h2>
        <label class="search">
          ${icon('search')}
          <input type="search" id="tool-search" data-a="search" data-placeholder="search" autocomplete="off">
        </label>
      </div>
      <div class="collections">
        <a href="#favourites">${icon('star')}${label('favourites')}<span data-saved-count>০</span></a>
        <a href="#recent">${icon('history')}${label('recent')}</a>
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
      <div class="recent-note" hidden>${label('recentHint')}<button type="button" data-clear-recent data-t="clearRecent"></button></div>
      <div class="tool-grid"></div>
    </section>
    <section class="steps" aria-labelledby="steps-title" data-reveal>
      <div class="steps-head"><h2 id="steps-title" data-t="stepsTitle"></h2><p data-t="stepsLead"></p></div>
      <ol class="steps-list">
        <li style="--i:0"><span class="step-icon">${icon('upload')}</span><strong data-t="step1"></strong><p data-t="step1Desc"></p></li>
        <li style="--i:1"><span class="step-icon">${icon('crop')}</span><strong data-t="step2"></strong><p data-t="step2Desc"></p></li>
        <li style="--i:2"><span class="step-icon">${icon('download')}</span><strong data-t="step3"></strong><p data-t="step3Desc"></p></li>
      </ol>
    </section>
    <section id="privacy" class="privacy" tabindex="-1" aria-labelledby="privacy-title" data-reveal>
      <div class="privacy-icon">${icon('shield')}</div>
      <div><h2 id="privacy-title" data-t="privacyTitle"></h2><p data-t="${publicDemo ? 'demoPrivacy' : 'privacyDetail'}"></p><p data-t="scannerLocalInfo"></p></div>
    </section>`;
}

export function cardView(tool, t, index = 0, saved = false) {
  const popular = popularTools.includes(tool.id);
  const featured = featuredTools.includes(tool.id);
  return `<article class="tool-tile${featured ? ' wide' : ''}"><a class="tool-card${popular ? ' is-popular' : ''}${featured ? ' is-featured' : ''}" href="#${tool.id}" style="--i:${index}">
    <span class="card-glow" aria-hidden="true"></span>
    <span class="tool-icon ${tool.color}">${icon(tool.icon)}</span>
    ${popular ? `<span class="badge">${t('popularTool')}</span>` : ''}
    <h3>${t(tool.id)}</h3>
    <p>${t(`${tool.id}Desc`)}</p>
    <span class="card-arrow">${icon('arrow')}</span>
  </a>
    <button type="button" class="save-tool" data-save="${tool.id}" aria-label="${escapeHtml(t('saveTool', {name:t(tool.id)}))}" aria-pressed="${saved}">${icon('star')}</button>
  </article>`;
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

function settings({ id, localWord }) {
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
    'word-to-pdf': `<p class="field-note" data-t="${localWord ? 'wordToPdfHint' : 'wordBrowserHint'}"></p>`,
    'pdf-to-word': '<p class="field-note" data-t="pdfToWordHint"></p><a class="back-link" href="#scan-text" data-t="scan-text"></a>',
    'pdf-to-jpg': `<label class="field">${label('pages')}<input type="text" name="pages" placeholder="1, 3–5" aria-describedby="page-range-help"></label>
      <p id="page-range-help" class="field-note" data-t="pageRangeHint"></p>
      ${select('scale', 'jpgQuality', [[2, 'normalDpi'], [3, 'highDpi']])}`,
    'resize-image': `<div class="field-pair">${numeric('width', 'width', { value: 1200, max: 4096 })}${numeric('height', 'height', { value: 900, max: 4096 })}</div>
      ${select('format', 'format', [['jpeg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']])}
      ${numeric('maxKb', 'maxKb', { max: 40000, placeholder: 'optional' })}
      ${select('fit', 'fit', [['crop', 'cropFill'], ['contain', 'fitInside']])}`,
    'pdf-long-image': `<label class="field">${label('pages')}<input type="text" name="pages" placeholder="1, 3–5" aria-describedby="long-range-help"></label>
      <p id="long-range-help" class="field-note" data-t="pageRangeHint"></p>
      ${select('width', 'longWidth', [[900, 'longNormal'], [1400, 'longHigh']])}
      ${select('gap', 'longGap', [['line', 'longGapLine'], ['space', 'longGapSpace'], ['none', 'longGapNone']])}
      ${select('format', 'format', [['jpeg', 'JPG'], ['png', 'PNG']])}
      <p class="field-note" data-t="longHint"></p>`,
    'stamp-pdf': `<div class="stamp-group">
        <label class="scanner-choice"><input type="checkbox" name="watermarkOn" checked>${label('stampWatermarkOn')}</label>
        <label class="field">${label('stampWatermarkText')}<input type="text" name="watermarkText" maxlength="60" data-placeholder="stampWatermarkDefault"></label>
        ${select('opacity', 'stampOpacity', [['0.16', 'stampLight'], ['0.26', 'stampMedium'], ['0.4', 'stampStrong']])}
      </div>
      <div class="stamp-group">
        <label class="scanner-choice"><input type="checkbox" name="dateOn">${label('stampDateOn')}</label>
        ${select('dateCorner', 'stampDateCorner', [['topRight', 'topRight'], ['topLeft', 'topLeft'], ['bottomRight', 'bottomRight'], ['bottomLeft', 'bottomLeft']])}
      </div>
      <label class="field">${label('pages')}<input type="text" name="pages" placeholder="1, 3–5" aria-describedby="stamp-range-help"></label>
      <p id="stamp-range-help" class="field-note" data-t="stampPagesHint"></p>
      <div class="stamp-group">
        ${select('signaturePosition', 'stampSigPosition', [['bottomRight', 'bottomRight'], ['bottomLeft', 'bottomLeft'], ['bottomCenter', 'bottomCenter'], ['topRight', 'topRight']])}
        ${select('signatureSize', 'stampSigSize', [['0.22', 'stampSmall'], ['0.3', 'stampMedium'], ['0.4', 'stampLarge']])}
        ${select('signaturePages', 'stampSigPages', [['last', 'stampLastPage'], ['first', 'stampFirstPage'], ['all', 'stampAllPages']])}
      </div>`,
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
  } else if (tool.id === 'stamp-pdf') {
    area = `${upload('main', 'pdf')}
    <section class="stamp-signature" aria-labelledby="signature-title">
      ${upload('signature', 'image', false, 'stampSignature', 'stampSignatureLimits')}
      <p class="field-note" data-t="stampSigNote"></p>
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
            <ol class="mini-steps" data-a="stepsTitle">
              <li><span>${icon('upload')}</span><b data-t="step1"></b></li>
              <li><span>${icon('crop')}</span><b data-t="step2"></b></li>
              <li><span>${icon('download')}</span><b data-t="step3"></b></li>
            </ol>
            <div data-results class="results" hidden></div>
            ${['compress-pdf', 'job-photo', 'word-to-pdf', 'stamp-pdf'].includes(tool.id) ? resultPreview() : ''}
          </div>
          <aside class="settings" aria-labelledby="settings-title">
            <h2 id="settings-title" data-t="optionTitle"></h2>
            <div class="fields">${settings(tool)}</div>
            <button type="submit" class="button process">${label(`${tool.id}Process`)}${icon('arrow')}</button>
            <p class="status" data-status role="status" aria-live="polite" hidden></p>
            <div class="settings-privacy">${icon('shield')}${label(tool.localWord ? 'wordLocal' : 'onDevice')}</div>
          </aside>
        </fieldset>
      </form>
    </section>`;
}
