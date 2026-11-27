import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';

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
    const band = Math.max(8, Math.min(width, height) * 0.17);
    const bins = Array.from({ length: 16 }, () => []);
    for (const [a, b] of boundary) {
      const along = ((a - point[0]) * x + (b - point[1]) * y) / length;
      const normal = (a - point[0]) * -y + (b - point[1]) * x;
      if (along >= 0.13 && along < 0.87 && Math.abs(normal) < band) bins[Math.floor(along * bins.length)].push(normal);
    }
    const samples = bins.flatMap((values, i) => {
      if (!values.length) return [];
      values.sort((a, b) => a - b);
      return [[(i + 0.5) * length / bins.length, values[Math.floor(values.length / 5)]]];
    });
    const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)] || 0;
    const slope = samples.length < 5 ? 0 : median(samples.flatMap(([t, n], i) =>
      samples.slice(i + 3).map(([t2, n2]) => (n2 - n) / (t2 - t))));
    const shift = median(samples.map(([t, n]) => n - slope * t)) - 1;
    const a = -y - slope * x, b = x - slope * y;
    return { a, b, c: a * point[0] + b * point[1] + shift };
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
  const scale = Math.min(1, 2100 / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.max(1, Math.round(image.naturalWidth * scale));
  const h = Math.max(1, Math.round(image.naturalHeight * scale));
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

function exitTabBox(rectified, side) {
  const { output, extra } = rectified;
  const w = output.width;
  const h = Math.floor(extra * 0.91);
  const pixels = output.getContext('2d').getImageData(0, 0, w, h).data;
  const columns = new Uint32Array(w);
  const rows = new Uint32Array(h);
  const left = side === 'left' ? 0 : Math.floor(w * 0.73);
  const right = side === 'left' ? Math.floor(w * 0.27) : w;
  for (let y = 0; y < h; y++) {
    for (let x = left; x < right; x++) {
      const pixel = (x + y * w) * 4;
      if (green(pixels[pixel], pixels[pixel + 1], pixels[pixel + 2])) {
        columns[x]++;
        rows[y]++;
      }
    }
  }
  const occupies = (counts, min) => Array.from(counts.keys()).filter((i) => counts[i] > min);
  const usedRows = occupies(rows, w * 0.045);
  const usedColumns = occupies(columns, h * 0.15);
  if (usedRows.length < h * 0.2 || usedColumns.length < w * 0.06) return null;
  return [(usedColumns[0] + 2) / w, (usedRows[0] + 1) / output.height,
    (usedColumns.at(-1) - 2) / w, (usedRows.at(-1) - 2) / output.height];
}

function diagramArrow(source) {
  const w = source.width, h = source.height;
  const x = Math.round(w * 0.42), y = Math.round(h * 0.065);
  const width = Math.round(w * 0.16), height = Math.round(h * 0.67);
  const data = source.getContext('2d').getImageData(x, y, width, height).data;
  let first = height, last = 0, left = width, right = 0;
  for (let row = 0; row < height; row++) {
    let count = 0;
    for (let col = 1; col < width - 1; col++) {
      const i = (col + row * width) * 4;
      if (!whiteInk(data[i], data[i + 1], data[i + 2])) continue;
      left = Math.min(left, col);
      right = Math.max(right, col);
      count++;
    }
    if (count > width * 0.04) { first = Math.min(first, row); last = row; }
  }
  if (last - first < height * 0.32 || right - left < width * 0.1) return { value: 'none', confidence: 0 };
  const wings = [0, 0];
  for (let row = first; row < first + (last - first) * 0.25; row++) {
    for (let col = 1; col < width - 1; col++) {
      const i = (col + row * width) * 4;
      if (whiteInk(data[i], data[i + 1], data[i + 2])) wings[Number(col >= width / 2)]++;
    }
  }
  if (Math.min(...wings) > Math.max(...wings) * 0.32) {
    return { value: (right - left) / (last - first) > 0.96 ? 'official-split' : 'split', confidence: 80 };
  }
  return { value: right - left > width * 0.4 ? 'official-right' : 'straight', confidence: 66 };
}

const layout = {
  a1: { destination: [.08,.36,.92,.55], secondary: [.08,.55,.92,.715],
    distance: [.07,.75,.93,.943], route: [.425,.165,.575,.265] },
  a2: { destination: [.08,.42,.92,.677], distance: [.07,.73,.93,.935],
    direction: [.40,.145,.93,.345], route: [.212,.163,.355,.297] },
  a3: { destination: [.055,.15,.945,.46], distance: [.05,.575,.95,.84] },
  diagram: { destination: [.019,.385,.441,.585], secondary: [.582,.195,.985,.39],
    tertiary: [.582,.398,.986,.625], route: [.062,.141,.132,.308],
    direction: [.166,.166,.405,.345], distance: [.387,.73,.62,.928] },
};

export async function analyzePhoto(image, corners, selection, progress) {
  progress('Correcting perspective…');
  const rectified = rectify(image, corners);
  const { output, aspect } = rectified;
  const { createWorker, OEM, PSM } = await import('tesseract.js');
  progress('Loading local OCR…');
  const langPath = new URL('ocr/', document.baseURI).href;
  let startupTimeout;
  let failStartup;
  const startup = new Promise((_, reject) => {
    failStartup = () => reject(new Error('The OCR engine could not start. Reload the page and try again.'));
    startupTimeout = setTimeout(failStartup, 20000);
  });
  const worker = await Promise.race([
    createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: workerUrl, corePath: coreUrl, langPath, workerBlobURL: false, errorHandler: failStartup,
    }),
    startup,
  ]).finally(() => clearTimeout(startupTimeout));
  try {
    const read = async (source, rectangle, kind, segmentationMode = PSM.SINGLE_LINE) => {
      const route = kind === 'route';
      await worker.setParameters({ tessedit_pageseg_mode: segmentationMode, tessedit_char_whitelist: route ? '0123456789' : '' });
      const ink = route ? darkInk : kind === 'exit'
        ? (r, g, b) => Math.min(r, g, b) > 165 && !green(r, g, b) : whiteInk;
      const { data: result } = await worker.recognize(crop(source, rectangle, ink));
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
      const arrow = diagramArrow(output);
      result.arrow = arrow.value;
      confidences.arrow = arrow.confidence;
      const above = rectify(image, corners, true);
      result.exit = '';
      for (const side of ['right', 'left']) {
        const bounds = exitTabBox(above, side);
        if (!bounds) continue;
        const exit = await read(above.output, bounds, 'exit');
        result.exit = exit.text.match(/(?:EXIT\s*)?(\d{1,3}[A-Z]?)\b/i)?.[1] || '';
        confidences.exit = result.exit ? exit.confidence : 0;
        if (result.exit) {
          result.exitSide = side;
          break;
        }
      }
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
