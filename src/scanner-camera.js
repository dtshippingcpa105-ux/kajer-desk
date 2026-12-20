import { canvasOf, detectPaper, loadVision, scaledCanvas } from './scanner-image.js';

let barcodeReader;
let barcodeTools;

export async function readBarcode(canvas) {
  const zxing = await (barcodeTools ??= import('../vendor/zxing.mjs').then(module => module.default));
  barcodeReader ??= new zxing.MultiFormatReader();
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const luminance = new Uint8ClampedArray(width * height);
  for (let p = 0; p < luminance.length; p++) {
    const offset = p * 4;
    luminance[p] = (pixels[offset] + 2 * pixels[offset + 1] + pixels[offset + 2]) / 4;
  }
  try {
    const input = new zxing.RGBLuminanceSource(luminance, width, height);
    return barcodeReader.decodeWithState(new zxing.BinaryBitmap(new zxing.HybridBinarizer(input))).getText();
  } catch (error) {
    if (error instanceof zxing.ReaderException || error instanceof zxing.NotFoundException) return undefined;
    throw error;
  }
}

export function overlayPoints(polygon, points) {
  polygon.setAttribute('points', points?.map(point => point.map(value => value * 1000).join(',')).join(' ') ?? '');
}

export function mountScannerCamera({ video, stage, polygon, flash, auto, isQr, onCapture, onCode, report, onState }) {
  let stream;
  let failed = false;
  let ready = false;
  let timer;
  let revision = 0;
  let quad;
  let steadySince;
  let previousSample;
  let capturedSample;
  let torch = false;
  const sample = canvasOf(16, 16);
  const sampleCtx = sample.getContext('2d', { willReadFrequently: true });

  function difference(a, b) {
    if (!a || !b) return 255;
    let total = 0;
    for (let i = 0; i < a.length; i += 4) total += Math.abs(a[i] - b[i]);
    return total / (a.length / 4);
  }

  function track() {
    return stream?.getVideoTracks()[0];
  }

  function stop() {
    revision++;
    ready = failed = false;
    clearTimeout(timer);
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    video.srcObject = null;
    flash.hidden = true;
    flash.setAttribute('aria-pressed', 'false');
    stage.hidden = true;
    overlayPoints(polygon);
    quad = previousSample = capturedSample = undefined;
    steadySince = 0;
    torch = false;
    onState(false);
  }

  async function capture() {
    if (!stream || !video.videoWidth || isQr()) return;
    capturedSample = previousSample;
    steadySince = 0;
    const frame = scaledCanvas(video, 2200);
    try {
      await onCapture(frame, quad);
    } finally {
      frame.width = frame.height = 0;
    }
  }

  async function detect(token) {
    let frame;
    try {
      if (token !== revision || !video.videoWidth) return;
      if (isQr()) {
        overlayPoints(polygon);
        frame = scaledCanvas(video, 720);
        const code = await readBarcode(frame);
        if (code && token === revision) onCode(code);
        return;
      }
      if (!ready) report('scannerVisionLoading');
      const { cv } = await loadVision();
      if (token !== revision) return;
      ready = true;
      frame = scaledCanvas(video, 360);
      const nextQuad = detectPaper(cv, frame);
      sampleCtx.drawImage(frame, 0, 0, 16, 16);
      const nextSample = sampleCtx.getImageData(0, 0, 16, 16).data;
      const motion = difference(previousSample, nextSample);
      const drift = nextQuad && quad ? Math.max(...nextQuad.map(([x, y], index) =>
        Math.hypot(x - quad[index][0], y - quad[index][1]))) : Infinity;
      quad = nextQuad;
      previousSample = nextSample;
      overlayPoints(polygon, quad);
      if (!quad || difference(capturedSample, nextSample) > 10) capturedSample = undefined;
      if (!quad || drift > 0.022 || motion > 5) steadySince = performance.now();
      if (quad && !capturedSample && auto.checked) {
        report('scannerHold');
        if (performance.now() - steadySince > 820) await capture();
      } else {
        report(capturedSample ? 'scannerNext' : 'scannerAlign');
      }
    } catch {
      if (token === revision && !isQr()) failed = true;
      if (token === revision) report(isQr() ? 'scannerQrMiss' : 'scannerManualCamera');
    } finally {
      if (frame) frame.width = frame.height = 0;
      if (token === revision && !failed) timer = setTimeout(() => void detect(token), 145);
    }
  }

  async function start() {
    stop();
    const token = revision;
    report('scannerPermission');
    if (!isQr()) void loadVision().catch(() => {});
    try {
      const opened = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false
      });
      if (token !== revision) {
        opened.getTracks().forEach(track => track.stop());
        return;
      }
      stream = opened;
      video.srcObject = opened;
      stage.hidden = false;
      await video.play();
      if (token !== revision) return;
      flash.hidden = !track()?.getCapabilities?.().torch;
      track()?.addEventListener('ended', stop, { once: true });
      onState(true);
      report(isQr() ? 'scannerQrHint' : 'scannerAlign');
      void detect(token);
    } catch {
      if (token !== revision) return;
      stop();
      report('scannerCameraDenied', true);
    }
  }

  flash.addEventListener('click', async () => {
    try {
      await track()?.applyConstraints({ advanced: [{ torch: !torch }] });
      torch = !torch;
      flash.setAttribute('aria-pressed', String(torch));
    } catch {
      flash.hidden = true;
    }
  });

  function retry() {
    if (!failed || !stream) return;
    failed = false;
    ready = false;
    void detect(revision);
  }
  return { start, stop, capture, retry };
}
