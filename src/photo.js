import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import languageUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';

function canvas(width, height) {
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  return surface;
}

export async function readPhoto(blob) {
  if (!blob || blob.size > 30 * 1024 * 1024) throw new Error('Choose an image smaller than 30 MB.');
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return image;
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('This image could not be opened. Try a JPG, PNG, or WebP.');
  }
}

const green = (r, g, b) => g > 40 && g - r > 21 && g - b > 8 && g > 1.15 * r;

function cross(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function hullOf(points) {
  const sorted = points.sort(([x, y], [a, b]) => x - a || y - b);
  function half(sequence) {
    const halfHull = [];
    for (const point of sequence) {
      while (halfHull.length > 1 && cross(halfHull.at(-2), halfHull.at(-1), point) <= 0) halfHull.pop();
      halfHull.push(point);
    }
    return halfHull.slice(0, -1);
  }
  return [...half(sorted), ...half(sorted.reverse())];
}

function widthHeight(points) {
  const edge = (a, b) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]);
  return [(edge(0, 1) + edge(2, 3)) / 2, (edge(1, 2) + edge(3, 0)) / 2];
}

export function findPanel(image) {
  const scale = Math.min(1, 680 / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.round(image.naturalWidth * scale);
  const h = Math.round(image.naturalHeight * scale);
  const surface = canvas(w, h);
  const context = surface.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, w, h);
  const pixels = context.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) {
    mask[i] = Number(green(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]));
  }
  let best = 0;
  let boundary = [];
  const queue = new Int32Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    let end = 1;
    queue[0] = i;
    mask[i] = 0;
    const edges = [];
    for (let k = 0; k < end; k++) {
      const index = queue[k];
      const x = index % w;
      const y = (index - x) / w;
      let neighbours = 0;
      for (const adjacent of [x ? index - 1 : -1, x < w - 1 ? index + 1 : -1,
        y ? index - w : -1, y < h - 1 ? index + w : -1]) {
        if (adjacent < 0 || pixels[adjacent * 4 + 3] === 0) continue;
        if (green(pixels[adjacent * 4], pixels[adjacent * 4 + 1], pixels[adjacent * 4 + 2])) neighbours++;
        if (mask[adjacent]) {
          queue[end++] = adjacent;
          mask[adjacent] = 0;
        }
      }
      if (neighbours < 4) edges.push([x, y]);
    }
    if (end > best) {
      best = end;
      boundary = edges;
    }
  }
  const fallback = { automatic: false, corners: [[0.08, 0.2], [0.92, 0.2], [0.92, 0.8], [0.08, 0.8]] };
  if (best < Math.max(120, w * h * 0.005)) return fallback;
  const hull = hullOf(boundary);
  if (hull.length < 4) return fallback;
  const quad = hull.slice();
  while (quad.length > 4) {
    let least = Infinity;
    let index = 0;
    for (let i = 0; i < quad.length; i++) {
      const area = Math.abs(cross(quad[(i + quad.length - 1) % quad.length], quad[i], quad[(i + 1) % quad.length]));
      if (area < least) { least = area; index = i; }
    }
    quad.splice(index, 1);
  }
  const start = quad.reduce((min, p, index) => p[0] / w + p[1] / h < quad[min][0] / w + quad[min][1] / h ? index : min, 0);
  const ordered = [...quad.slice(start), ...quad.slice(0, start)];
  const [width, height] = widthHeight(ordered);
  if (width < 25 || height < 17 || best / (width * height) < 0.42) return fallback;
  const lines = ordered.map((point, index) => {
    const next = ordered[(index + 1) % 4];
    const dx = next[0] - point[0], dy = next[1] - point[1], length = Math.hypot(dx, dy);
    const x = dx / length, y = dy / length;
    const distances = boundary.map(([a, b]) => [(a - point[0]) * x + (b - point[1]) * y, (a - point[0]) * -y + (b - point[1]) * x])
      .filter(([along, perpendicular]) => along > length * 0.13 && along < length * 0.87 && Math.abs(perpendicular) < Math.max(4, length * 0.025))
      .map(([, perpendicular]) => perpendicular).sort((a, b) => a - b);
    const shift = (distances[Math.floor(distances.length * 0.35)] || 0) - 1;
    return { a: -y, b: x, c: -y * point[0] + x * point[1] + shift };
  });
  const clamp = (n) => Math.max(0, Math.min(1, n));
  const corners = lines.map((line, index) => {
    const prev = lines[(index + 3) % 4];
    const det = prev.a * line.b - line.a * prev.b;
    if (Math.abs(det) < 0.1) return [ordered[index][0] / w, ordered[index][1] / h];
    return [clamp((prev.c * line.b - line.c * prev.b) / det / w),
      clamp((prev.a * line.c - line.a * prev.c) / det / h)];
  });
  return { automatic: true, corners };
}

function solve(rows) {
  for (let col = 0; col < rows.length; col++) {
    let pivot = col;
    for (let i = col + 1; i < rows.length; i++) if (Math.abs(rows[i][col]) > Math.abs(rows[pivot][col])) pivot = i;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    const divisor = rows[col][col];
    if (Math.abs(divisor) < 1e-10) throw new Error('Set all four corners of the main panel.');
    rows[col] = rows[col].map((n) => n / divisor);
    for (let i = 0; i < rows.length; i++) {
      if (i === col) continue;
      const multiple = rows[i][col];
      rows[i] = rows[i].map((n, j) => n - rows[col][j] * multiple);
    }
  }
  return rows.map((row) => row.at(-1));
}

export function rectify(image, corners, includeTab = false) {
  const w = Math.min(2100, image.naturalWidth);
  const h = Math.round(image.naturalHeight * w / image.naturalWidth);
  const points = corners.map(([x, y]) => [x * w, y * h]);
  const [estimatedW, estimatedH] = widthHeight(points);
  if (estimatedW < 28 || estimatedH < 18 || points.some((p, i) =>
    cross(points[(i + 3) % 4], p, points[(i + 1) % 4]) <= 8)) {
    throw new Error('Align the corners clockwise around the main sign, starting at the top left.');
  }
  const [a, b, c, d, e, f, g, j] = solve([[0, 0], [1, 0], [1, 1], [0, 1]].flatMap(([u, v], i) => {
    const [x, y] = points[i];
    return [[u, v, 1, 0, 0, 0, -u * x, -v * x, x], [0, 0, 0, u, v, 1, -u * y, -v * y, y]];
  }));
  const input = canvas(w, h);
  const ctx = input.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const aspect = Math.max(0.6, Math.min(6, estimatedW / estimatedH));
  const width = Math.min(1500, Math.max(800, Math.round(estimatedW * 1.5)));
  const height = Math.round(width / aspect);
  const extra = includeTab ? Math.round(height * 0.24) : 0;
  const output = canvas(width, height + extra);
  const context = output.getContext('2d');
  const data = context.createImageData(width, height + extra);
  for (let y = 0; y < height + extra; y++) {
    const v = (y - extra) / (height - 1);
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const z = g * u + j * v + 1;
      const px = (a * u + b * v + c) / z, py = (d * u + e * v + f) / z;
      const i = (x + y * width) * 4;
      if (px < 0 || py < 0 || px >= w - 1 || py >= h - 1) {
        data.data[i + 3] = 255;
        continue;
      }
      const left = Math.floor(px), top = Math.floor(py);
      const dx = px - left, dy = py - top;
      const tl = (left + top * w) * 4;
      for (let k = 0; k < 3; k++) {
        const above = pixels[tl + k] * (1 - dx) + pixels[tl + 4 + k] * dx;
        const below = pixels[tl + w * 4 + k] * (1 - dx) + pixels[tl + (w + 1) * 4 + k] * dx;
        data.data[i + k] = above * (1 - dy) + below * dy;
      }
      data.data[i + 3] = 255;
    }
  }
  context.putImageData(data, 0, 0);
  return { output, aspect, extra, height };
}

function crop(source, [x0, y0, x1, y1], predicate) {
  const x = Math.round(x0 * source.width), y = Math.round(y0 * source.height);
  const width = Math.max(1, Math.round((x1 - x0) * source.width));
  const height = Math.max(1, Math.round((y1 - y0) * source.height));
  const pad = 14;
  const output = canvas(width + pad * 2, height + pad * 2);
  const context = output.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, output.width, output.height);
  context.drawImage(source, x, y, width, height, pad, pad, width, height);
  const pixels = context.getImageData(pad, pad, width, height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const [r, g, b] = [pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]];
    const value = predicate(r, g, b) ? 0 : 255;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
  }
  context.putImageData(pixels, pad, pad);
  return output;
}

const whiteInk = (r, g, b) => Math.min(r, g, b) > 120 && g - r < 46 && g - b < 62;
const darkInk = (r, g, b) => Math.max(r, g, b) < 105 && Math.max(r, g, b) - Math.min(r, g, b) < 52;
const clean = (value) => value.replace(/[^\p{L}\p{N} .&'’/\-]/gu, ' ').replace(/\s+/g, ' ').trim();

const layout = {
  a1: { destination: [.08,.36,.92,.55], secondary: [.08,.55,.92,.715],
    distance: [.07,.75,.93,.943], route: [.425,.165,.575,.265] },
  a2: { destination: [.08,.42,.92,.677], distance: [.07,.73,.93,.935],
    direction: [.40,.145,.93,.345], route: [.212,.163,.355,.297] },
  a3: { destination: [.055,.15,.945,.46], distance: [.05,.575,.95,.84] },
  diagram: { destination: [.027,.385,.425,.585], secondary: [.585,.195,.97,.39],
    tertiary: [.585,.398,.97,.625], route: [.067,.15,.126,.299],
    direction: [.166,.166,.405,.345], distance: [.387,.73,.62,.928] },
};

export async function analyzePhoto(image, corners, selection, progress) {
  progress('Correcting perspective…');
  const rectified = rectify(image, corners);
  const { output, aspect } = rectified;
  const { createWorker, OEM, PSM } = await import('tesseract.js');
  const response = await fetch(languageUrl);
  if (!response.ok) throw new Error('The local OCR language model could not be loaded.');
  const data = new Uint8Array(await response.arrayBuffer());
  progress('Loading local OCR…');
  const worker = await createWorker([{ code: 'eng', data }], OEM.LSTM_ONLY, {
    workerPath: workerUrl, corePath: coreUrl, workerBlobURL: false,
  });
  try {
    const read = async (source, rectangle, kind, segmentationMode = PSM.SINGLE_LINE) => {
      const route = kind === 'route';
      await worker.setParameters({ tessedit_pageseg_mode: segmentationMode, tessedit_char_whitelist: route ? '0123456789' : '' });
      const { data: result } = await worker.recognize(crop(source, rectangle, route ? darkInk : whiteInk));
      return { text: clean(result.text), confidence: result.confidence };
    };
    let template = selection;
    if (selection === 'auto') {
      const probe = await read(output, [.024,.07,.976,.94], 'probe', PSM.SPARSE_TEXT);
      if (/\bJUNCTION\b/i.test(probe.text)) {
        template = aspect > 1.97 ? 'a3' : aspect > 1.29 ? 'a2' : 'a1';
      } else {
        template = aspect > 2.78 ? 'diagram' : aspect > 1.97 ? 'a3' : aspect > 1.29 ? 'a2' : 'a1';
      }
    }
    progress('Reading sign fields…');
    const result = {};
    const confidences = {};
    for (const [field, rectangle] of Object.entries(layout[template])) {
      let recognized = await read(output, rectangle, field, field === 'route' ? PSM.SINGLE_WORD : undefined);
      if (template === 'a2' && field === 'route' && !recognized.text) {
        recognized = await read(output, [.17,.17,.405,.31], field, PSM.SINGLE_WORD);
      }
      result[field] = recognized.text;
      confidences[field] = recognized.confidence;
    }
    if (template === 'diagram') {
      const above = rectify(image, corners, true);
      const top = above.extra / above.output.height;
      const exit = await read(above.output, [.817, top * 0.15, .998, top * 0.985], 'exit');
      result.exit = exit.text.match(/(?:EXIT\s*)?(\d{1,3}[A-Z]?)\b/i)?.[1] || '';
      confidences.exit = result.exit ? exit.confidence : 0;
    }
    if ('route' in result) result.route = result.route.replace(/\D/g, '').slice(0, 3);
    if ('direction' in result) {
      result.direction = result.direction.toUpperCase().match(/\b(NORTH|SOUTH|EAST|WEST|NORD|SUD|EST|OUEST)\b/)?.[0] || '';
    }
    const distance = result.distance.replace(/,/g, '.').match(/(\d+(?:\.\s*\d+)?)\s*(km|m)\b/i);
    const number = result.distance.match(/\d+(?:\.\s*\d+)?/);
    result.distance = (distance?.[1] || number?.[0] || '').replace(/\s/g, '');
    result.unit = distance?.[2].toLowerCase() || (Number(result.distance) >= 100 ? 'm' : 'km');
    return { template, values: result, confidences, aspect, rectified: output.toDataURL('image/jpeg', 0.9) };
  } finally {
    await worker.terminate();
  }
}
