import { icon } from './icons.js';
import { label, workspaceHeading } from './views.js';

const button = (action, key, variant = 'subtle', glyph = '') =>
  `<button type="button" class="button ${variant}" data-action="${action}">${glyph ? icon(glyph) : ''}${label(key)}</button>`;
const select = (name, caption, values) => `<label class="field">${label(caption)}<select data-choice="${name}">${values.map(([value, key]) =>
  key ? `<option value="${value}" data-t="${key}"></option>` : `<option value="${value}">${value}</option>`).join('')}</select></label>`;

export function scannerView(tool) {
  return `<section class="workspace document-scanner">
    ${workspaceHeading(tool)}
    <div class="scanner-entry">
      ${select('mode', 'scannerMode', [['document', 'scannerDoc'], ['book', 'scannerBook'], ['id', 'scannerId'], ['signature', 'scannerSignature'], ['qr', 'scannerQr']])}
      <p class="field-note" data-mode-hint hidden></p>
    </div>
    <p class="field-note" role="status" data-share-result hidden></p>
    <p class="field-note" role="status" data-permission hidden data-t="scannerPermission"></p>
    <div class="scanner-layout">
      <div class="scanner-main">
        <section class="scanner-panel" aria-labelledby="capture-title">
          <h2 id="capture-title" data-t="scannerCapture"></h2>
          <div class="scanner-actions">
            ${button('camera', 'scannerStart', 'primary', 'scan')}
            ${button('files', 'scannerFiles', 'subtle', 'file')}
            ${button('photo', 'scannerCameraFile')}
            <input data-in="files" type="file" accept="image/*,.pdf,application/pdf" multiple data-a="scannerFiles" hidden>
            <input data-in="photo" type="file" accept="image/*" capture="environment" data-a="scannerCameraFile" hidden>
          </div>
          <div class="scanner-live" hidden>
            <div class="scanner-video">
              <video autoplay muted playsinline data-a="scannerStart"></video>
              <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"><polygon data-camera-quad/></svg>
            </div>
            <div class="scanner-actions camera-buttons">
              ${button('capture', 'scannerShot', 'pick')}
              ${button('flash', 'scannerTorch')}
              <label class="scanner-choice" data-auto><input type="checkbox" checked>${label('scannerAuto')}</label>
            </div>
            <p class="field-note" data-camera-message role="status"></p>
            <div data-retry hidden>${button('retry', 'scannerRetry')}</div>
          </div>
          <div class="scanner-barcode" hidden>
            <label class="field">${label('scannerQrResult')}<textarea rows="3" data-qr-value readonly></textarea></label>
            ${button('copy', 'scannerCopy')}
          </div>
        </section>
        <section class="scanner-panel" data-pages hidden aria-labelledby="scanner-pages-title">
          <div class="scanner-panel-head">
            <div><h2 id="scanner-pages-title" data-t="scannerPages"></h2><small data-page-count></small></div>
            <div class="scanner-actions">${button('backward', 'scannerBefore')}${button('forward', 'scannerAfter')}${button('clear', 'scannerNew')}</div>
          </div>
          <div class="scanner-strip" data-strip></div>
          <p class="field-note" data-t="scannerOrderHint"></p>
        </section>
        <section class="scanner-panel" data-edit hidden aria-labelledby="scanner-edit-title">
          <div class="scanner-panel-head">
            <h2 id="scanner-edit-title" data-t="scannerReview"></h2>
            <div class="scanner-actions">
              ${button('corners', 'scannerCorners')}
              ${button('rotate', 'scannerRotate')}
              ${button('remove', 'scannerRemove')}
            </div>
          </div>
          <div class="scanner-corner-tools" hidden>
            <p class="field-note" data-t="scannerCornerHint"></p>
            <div class="scanner-source">
              <img data-original alt="" draggable="false">
              <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"><polygon data-edit-quad/></svg>
              ${[0, 1, 2, 3].map(index => `<button type="button" class="scanner-corner" data-corner="${index}"></button>`).join('')}
              <canvas width="140" height="140" class="scanner-magnifier" aria-hidden="true" hidden></canvas>
            </div>
            <div class="scanner-actions">
              ${button('reset', 'scannerResetCorners')}
              ${button('straighten', 'scannerStraighten', 'pick')}
            </div>
          </div>
          <div data-corrected>
            ${select('filter', 'scannerFilter', [['original', 'scannerOriginal'], ['vivid', 'scannerColor'], ['bw', 'scannerBW'], ['gray', 'scannerGray'], ['shadow', 'scannerShadow'], ['whiteboard', 'scannerWhiteboard'], ['slides', 'scannerSlides']])}
            <div class="scanner-corrected-frame">
              <canvas data-preview role="img" data-a="scannerPreview"></canvas>
              <div class="scanner-highlight-draft" hidden></div>
            </div>
            <details class="scanner-markup">
              <summary data-t="scannerMark"></summary>
              <div class="scanner-actions">
                ${select('mark', 'scannerMarkType', [['', 'scannerMarkNone'], ['watermark', 'scannerWatermark'], ['note', 'scannerNote'], ['highlight', 'scannerHighlight'], ['signature', 'scannerSign']])}
                <label class="field" data-mark-input hidden>${label('scannerMarkText')}<input type="text" maxlength="100" data-mark-text></label>
                <input type="file" data-in="signature" accept="image/*" data-a="scannerLoadSig" hidden>
                ${button('signature-file', 'scannerLoadSig')}
                ${button('undo', 'scannerUndo')}
              </div>
              <p class="field-note" data-t="scannerMarkHint"></p>
            </details>
          </div>
        </section>
      </div>
      <aside class="scanner-side">
        <section class="scanner-panel" data-export aria-labelledby="scanner-export-title">
          <h2 id="scanner-export-title" data-t="scannerExport"></h2>
          <div data-pdf-options class="fields">
            ${select('paper', 'scannerSize', [['A4'], ['Letter']])}
            <label class="field">${label('scannerLimit')}<input type="text" inputmode="numeric" maxlength="6" data-kb placeholder="200"></label>
            <label class="scanner-choice"><input type="checkbox" data-searchable>${label('scannerSearchable')}</label>
            <label class="scanner-choice"><input type="checkbox" data-stamp>${label('scannerStamp')}</label>
            <div data-ocr-options hidden>
              ${select('ocr', 'scannerOcrLang', [['ben+eng', 'scanMixed'], ['ben', 'scanBangla'], ['eng', 'scanEnglish']])}
            </div>
            ${button('pdf', 'scannerPdf', 'process', 'arrow')}
          </div>
          <div data-signature-options hidden>
            ${button('extract', 'scannerSigExport', 'process')}
            ${button('send', 'scannerSendSig', 'subtle')}
          </div>
          <div class="scanner-output" data-output hidden>
            <img data-signature-result alt="" hidden>
            <div class="scanner-actions">
              <a class="button primary" data-download download>${icon('download')}${label('download')}</a>
              ${button('print', 'print', 'subtle', 'print')}
            </div>
            <small data-output-size></small>
          </div>
          <p class="status" data-scanner-status role="status" hidden></p>
        </section>
        <section class="scanner-panel" aria-labelledby="scanner-store-title">
          <h2 id="scanner-store-title" data-t="scannerLibrary"></h2>
          <div class="fields">
            <label class="field">${label('scannerName')}<input type="text" data-doc-name maxlength="100"></label>
            <label class="field">${label('scannerFolder')}<input type="text" data-doc-folder maxlength="60" list="scanner-folders"></label>
            <datalist id="scanner-folders"></datalist>
            ${button('save', 'scannerSave')}
            <label class="field">${label('scannerLibrarySearch')}<input type="search" data-doc-search></label>
            <div class="scanner-library" data-library></div>
            <p class="field-note" data-t="scannerLocalInfo"></p>
            <p class="field-note" data-storage></p>
          </div>
        </section>
        <section class="scanner-panel scanner-install">
          <div class="scanner-actions">${button('offline', 'scannerOffline')}${button('install', 'scannerInstall')}</div>
          <progress data-offline-bar hidden data-a="scannerOffline"></progress>
          <p class="field-note" role="status" data-offline-state></p>
          <p class="field-note" data-t="scannerOfflineHint"></p>
          <p class="field-note" data-t="scannerHelpLocal"></p>
        </section>
      </aside>
    </div>
    <dialog class="scan-leave" aria-labelledby="leave-title">
      <h2 id="leave-title" data-t="scannerLeave"></h2>
      <p data-t="scannerLeaveHint"></p>
      <div class="scanner-actions">
        <button type="button" class="button primary" data-leave="save" data-t="scannerLeaveSave"></button>
        <button type="button" class="button subtle" data-leave="stay" autofocus data-t="scannerStay"></button>
        <button type="button" class="button subtle" data-leave="discard" data-t="scannerDiscard"></button>
      </div>
    </dialog>
  </section>`;
}
