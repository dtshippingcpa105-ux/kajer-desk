import { decodeImage, imageDimensions, ToolError } from './files.js';

export const fullCorners = () => [[0, 0], [1, 0], [1, 1], [0, 1]];
const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
let vision;
let retries = 0;

export function loadVision() {
  vision ??= (retries ? import('../vendor/opencv.mjs?retry=' + retries) : import('../vendor/opencv.mjs')).then(({ default: engine }) => {
    if (engine instanceof Promise) return engine.then(cv => ({ cv }));
    if (engine.Mat) return { cv: engine };
    // Older OpenCV builds expose a thenable that resolves to itself.
    return new Promise((resolve, reject) => {
      engine.onRuntimeInitialized = () => resolve({ cv: engine });
      engine.onAbort = reason => reject(new Error(String(reason)));
    });
  }).catch(error => {
    retries++;
    vision = undefined;
    throw error;
  });
  return vision;
}

export function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function scaledCanvas(source, limit) {
  const width = source.videoWidth ?? source.width;
  const height = source.videoHeight ?? source.height;
  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = canvasOf(width * scale, height * scale);
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function canvasBlob(canvas, type = 'image/jpeg', quality = 0.92) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new ToolError('unsupportedFormat'));
  }, type, quality));
}

export function validCorners(points) {
  return points.every((a, index) => {
    const b = points[(index + 1) % 4];
    const c = points[(index + 2) % 4];
    return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 0.0002;
  });
}

function findQuadrilateral(cv, mask, width, height) {
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  const polygon = new cv.Mat();
  try {
    cv.findContours(mask, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    let largest = width * height * 0.16;
    let corners;
    for (let index = 0; index < contours.size(); index++) {
      const contour = contours.get(index);
      try {
        const area = Math.abs(cv.contourArea(contour));
        if (area <= largest || area >= width * height * 0.98) continue;
        cv.approxPolyDP(contour, polygon, 0.024 * cv.arcLength(contour, true), true);
        if (polygon.rows !== 4 || !cv.isContourConvex(polygon)) continue;
        const points = Array.from({ length: 4 }, (_, i) => [
          polygon.data32S[2 * i] / width, polygon.data32S[2 * i + 1] / height
        ]);
        const center = points.reduce(([x, y], p) => [x + p[0] / 4, y + p[1] / 4], [0, 0]);
        points.sort((a, b) => Math.atan2(a[1] - center[1], a[0] - center[0]) - Math.atan2(b[1] - center[1], b[0] - center[0]));
        const first = points.indexOf(points.reduce((a, b) => a[0] + a[1] < b[0] + b[1] ? a : b));
        const ordered = [...points.slice(first), ...points.slice(0, first)];
        if (!validCorners(ordered)) continue;
        largest = area;
        corners = ordered;
      } finally {
        contour.delete();
      }
    }
    return corners;
  } finally {
    for (const resource of [contours, hierarchy, polygon]) resource.delete();
  }
}

export function detectPaper(cv, canvas) {
  const source = cv.imread(canvas);
  const gray = new cv.Mat();
  const edges = new cv.Mat();
  const kernel = cv.Mat.ones(3, 3, cv.CV_8U);
  try {
    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    cv.Canny(gray, edges, 42, 130);
    cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, kernel);
    const outline = findQuadrilateral(cv, edges, canvas.width, canvas.height);
    if (outline) return outline;
    cv.threshold(gray, edges, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
    return findQuadrilateral(cv, edges, canvas.width, canvas.height);
  } finally {
    for (const resource of [source, gray, edges, kernel]) resource.delete();
  }
}

function rectify(cv, source, corners) {
  if (!validCorners(corners)) throw new ToolError('scannerBadCorners');
  const [tl, tr, br, bl] = corners.map(([x, y]) => [x * (source.width - 1), y * (source.height - 1)]);
  const width = Math.round(Math.max(length(tl, tr), length(bl, br))) + 1;
  const height = Math.round(Math.max(length(tl, bl), length(tr, br))) + 1;
  const original = cv.imread(source);
  const output = new cv.Mat();
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, [tl, tr, br, bl].flat());
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width - 1, 0, width - 1, height - 1, 0, height - 1]);
  const transform = cv.getPerspectiveTransform(from, to);
  try {
    cv.warpPerspective(original, output, transform, new cv.Size(width, height), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    const canvas = canvasOf(width, height);
    cv.imshow(canvas, output);
    return canvas;
  } finally {
    for (const resource of [original, output, from, to, transform]) resource.delete();
  }
}

function improve(cv, canvas, filter) {
  if (filter === 'original') return;
  const source = cv.imread(canvas);
  const gray = new cv.Mat();
  const lighting = new cv.Mat();
  const normalized = new cv.Mat();
  try {
    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY);
    if (filter === 'gray') {
      cv.imshow(canvas, gray);
    } else if (filter === 'slides') {
      // A light median blur softens screen moiré before a gentle contrast lift.
      cv.medianBlur(source, normalized, 3);
      normalized.convertTo(normalized, -1, 1.12, -12);
      cv.imshow(canvas, normalized);
    } else if (filter === 'bw') {
      const block = Math.max(3, Math.floor(Math.min(canvas.width, canvas.height) / 28) | 1);
      cv.adaptiveThreshold(gray, normalized, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, block, 12);
      cv.imshow(canvas, normalized);
    } else {
      const radius = Math.max(9, Math.floor(Math.min(canvas.width, canvas.height) / 20) | 1);
      const small = new cv.Mat();
      const kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(11, 11));
      try {
        cv.resize(gray, small, new cv.Size(Math.min(280, canvas.width), Math.min(280, canvas.height)), 0, 0, cv.INTER_AREA);
        cv.morphologyEx(small, small, cv.MORPH_CLOSE, kernel);
        cv.GaussianBlur(small, small, new cv.Size(Math.min(25, radius), Math.min(25, radius)), 0);
        cv.resize(small, lighting, gray.size(), 0, 0, cv.INTER_LINEAR);
      } finally {
        small.delete();
        kernel.delete();
      }
      const pixels = source.data;
      const illumination = lighting.data;
      const grayscale = gray.data;
      const factor = { vivid: 1.23, whiteboard: 1.5 }[filter] ?? 1;
      const brightness = { vivid: 255, whiteboard: 272 }[filter] ?? 246;
      for (let p = 0; p < illumination.length; p++) {
        const base = Math.max(48, illumination[p]);
        const grayValue = grayscale[p];
        for (let channel = 0; channel < 3; channel++) {
          const color = grayValue + (pixels[p * 4 + channel] - grayValue) * factor;
          pixels[p * 4 + channel] = Math.max(0, Math.min(255, Math.round(color * brightness / base)));
        }
      }
      cv.imshow(canvas, source);
    }
  } finally {
    for (const resource of [source, gray, lighting, normalized]) resource.delete();
  }
}

export async function imageCanvas(blob, limit = 2200) {
  const input = await decodeImage(blob);
  try {
    const { width, height } = imageDimensions(input);
    const scale = Math.min(1, limit / Math.max(width, height));
    const canvas = canvasOf(width * scale, height * scale);
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(input, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    input.close?.();
  }
}

async function drawMarks(canvas, marks) {
  const context = canvas.getContext('2d');
  const { width, height } = canvas;
  for (const mark of marks) {
    const x = mark.x * width;
    const y = mark.y * height;
    if (mark.type === 'highlight') {
      context.fillStyle = '#ffe04c77';
      context.fillRect(x, y, mark.width * width, mark.height * height);
    } else if (mark.type === 'signature') {
      const bitmap = await decodeImage(mark.blob);
      try {
        const scale = Math.min((width - x) / bitmap.width, width * 0.3 / bitmap.width, (height - y) / bitmap.height);
        context.drawImage(bitmap, x, y, bitmap.width * scale, bitmap.height * scale);
      } finally {
        bitmap.close?.();
      }
    } else {
      const watermark = mark.type === 'watermark';
      const size = Math.max(12, width * (watermark ? 0.064 : 0.032));
      const font = `700 ${size}px 'Noto Sans Bengali Variable', sans-serif`;
      await document.fonts.load(font, mark.text);
      context.save();
      context.translate(x, y);
      if (watermark) context.rotate(-Math.PI / 6);
      context.font = font;
      context.textBaseline = 'top';
      context.fillStyle = watermark ? '#142d2670' : '#1345a4';
      context.fillText(mark.text, 0, 0, watermark ? width * 0.8 : Math.max(1, width - x));
      context.restore();
    }
  }
}

export async function correctedPage(page, limit = 2200) {
  const input = await imageCanvas(page.source, limit);
  let output = input;
  try {
    const needsWarp = page.corners.some((point, index) => length(point, fullCorners()[index]) > 0.001);
    if (needsWarp || page.filter !== 'original') {
      const { cv } = await loadVision();
      if (needsWarp) output = rectify(cv, input, page.corners);
      improve(cv, output, page.filter);
    }
    if (page.rotation) {
      const swap = page.rotation % 180 === 90;
      const rotated = canvasOf(swap ? output.height : output.width, swap ? output.width : output.height);
      const context = rotated.getContext('2d');
      context.translate(rotated.width / 2, rotated.height / 2);
      context.rotate(page.rotation * Math.PI / 180);
      context.drawImage(output, -output.width / 2, -output.height / 2);
      if (output !== input) output.width = output.height = 0;
      output = rotated;
    }
    await drawMarks(output, page.marks);
    return output;
  } catch (error) {
    output.width = output.height = 0;
    throw error;
  } finally {
    if (input !== output) input.width = input.height = 0;
  }
}

export async function transparentSignature(page) {
  const source = await correctedPage({ ...page, filter: 'shadow', marks: [] }, 1700);
  const { width, height } = source;
  const context = source.getContext('2d', { willReadFrequently: true });
  const image = context.getImageData(0, 0, width, height);
  const result = canvasOf(width, height);
  const output = result.getContext('2d');
  let left = width, right = 0, top = height, bottom = 0;
  for (let p = 0; p < image.data.length; p += 4) {
    const value = Math.min(image.data[p], image.data[p + 1], image.data[p + 2]);
    const alpha = Math.round(Math.min(255, Math.max(0, (225 - value) * 1.6)));
    image.data[p] = 20;
    image.data[p + 1] = 23;
    image.data[p + 2] = 26;
    image.data[p + 3] = alpha;
    if (alpha < 70) continue;
    const x = (p / 4) % width, y = Math.floor(p / 4 / width);
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  source.width = source.height = 0;
  if (right <= left || bottom <= top) throw new ToolError('scannerSigEmpty');
  const border = 8;
  result.width = right - left + 1 + 2 * border;
  result.height = bottom - top + 1 + 2 * border;
  output.putImageData(image, border - left, border - top, left, top, right - left + 1, bottom - top + 1);
  try {
    return await canvasBlob(result, 'image/png');
  } finally {
    result.width = result.height = 0;
  }
}
