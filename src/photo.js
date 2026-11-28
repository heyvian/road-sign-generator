import { arrowDirections, arrowVertices, routeAssemblyDimensions } from './sign.js';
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

const green = (r, g, b) => g > 40 && g - r > Math.max(21, g * .31)
  && (g - b > 8 && g - b < (g - r) * 1.65 || b - r > 24 && g >= b * .87);
const warm = (r, g, b) => r > 122 && g > 78 && g <= r * 1.10 && r - b > 42 && g - b > 28;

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
  const imageWidth = image.naturalWidth || image.width;
  const imageHeight = image.naturalHeight || image.height;
  const scale = Math.min(1, 680 / Math.max(imageWidth, imageHeight));
  const w = Math.max(1, Math.round(imageWidth * scale));
  const h = Math.max(1, Math.round(imageHeight * scale));
  const surface = canvas(w, h);
  const context = surface.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, w, h);
  const pixels = context.getImageData(0, 0, w, h).data;
  const panels = panelCandidates(pixels, w, h, green);
  const exitOnly = exitOnlyCandidate(pixels, w, h, panels);
  if (exitOnly) return { automatic: true, corners: exitOnly, candidates: [exitOnly, ...panels.slice(0, 4)], exitOnly: true };
  const { assembly, stacked } = clusterCandidate(panels, w, h, pixels);
  const candidates = stacked ? [stacked.frame, stacked.lower, ...panels.slice(0, 5)]
    : [...(assembly ? [assembly] : []), ...panels.slice(0, 5)];
  return candidates.length ? { automatic: true, corners: candidates[0], candidates, assembly: Boolean(assembly), stacked }
    : { automatic: false, corners: [[.08, .2], [.92, .2], [.92, .8], [.08, .8]], candidates: [] };
}

function panelCandidates(pixels, w, h, ink, minimumFill = .57, allowClipped = false) {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) {
    mask[i] = Number(ink(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2], i % w / w, Math.floor(i / w) / h));
  }
  const remaining = mask.slice();
  const components = [];
  const queue = new Int32Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!remaining[i]) continue;
    let end = 1;
    queue[0] = i;
    remaining[i] = 0;
    const edges = [];
    for (let k = 0; k < end; k++) {
      const index = queue[k];
      const x = index % w;
      const y = (index - x) / w;
      let neighbours = 0;
      for (const adjacent of [x ? index - 1 : -1, x < w - 1 ? index + 1 : -1,
        y ? index - w : -1, y < h - 1 ? index + w : -1]) {
        if (adjacent < 0 || !mask[adjacent]) continue;
        neighbours++;
        if (remaining[adjacent]) {
          queue[end++] = adjacent;
          remaining[adjacent] = 0;
        }
      }
      if (neighbours < 4) edges.push([x, y]);
    }
    if (end >= Math.max(120, w * h * 0.002)) components.push({ area: end, boundary: edges });
  }
  return components.sort((a, b) => b.area - a.area).slice(0, 12)
    .map(({ area, boundary }) => panelCandidate(area, boundary, w, h, minimumFill, allowClipped)).filter(Boolean);
}

function exitOnlyCandidate(pixels, width, height, panels) {
  const size = (points) => widthHeight(points.map(([x,y]) => [x * width, y * height]));
  const strips = panelCandidates(pixels, width, height, warm, .59, true).filter((strip) => {
    const [w, h] = size(strip);
    return w >= width * .16 && w > h * 3;
  });
  if (!strips.length) return null;
  const greenPanels = panels.length ? panels : panelCandidates(pixels, width, height, green, .52, true);
  const clamp = (n) => Math.max(0, Math.min(.999, n));
  const expand = (points) => {
    const [w, h] = size(points);
    const center = [0, 1].map((axis) => points.reduce((sum, point) => sum + point[axis] / 4, 0));
    if (w > width * .92 && h > height * .87 && center.every((value) => Math.abs(value - .5) < .04)) {
      return [[0,0], [.999,0], [.999,.999], [0,.999]];
    }
    return points.map(([x, y]) => [clamp(center[0] + (x - center[0]) * 1.045), clamp(center[1] + (y - center[1]) * 1.075)]);
  };
  for (const strip of strips) {
    const [stripWidth, stripHeight] = size(strip);
    for (const panel of greenPanels) {
      const [panelWidth, panelHeight] = size(panel);
      if (stripWidth < panelWidth * .72 || stripWidth > panelWidth * 1.13
        || stripHeight < panelHeight * .14 || stripHeight > panelHeight * .68) continue;
      const aligns = ([[x,y], [sx,sy]], vertical) =>
        Math.abs(x - sx) * width < panelWidth * .15 && Math.abs(y - sy) * height < panelHeight * vertical;
      if ([[panel[2], strip[2]], [panel[3], strip[3]]].every((edge) => aligns(edge, .10))) return expand(panel);
      const joined = [panel[0], panel[1], strip[2], strip[3]];
      const aligned = [[panel[3], strip[0]], [panel[2], strip[1]]].every((edge) => aligns(edge, .16));
      if (!aligned || !joined.every((point, i) => cross(joined[(i + 3) % 4], point, joined[(i + 1) % 4]) > 0)) continue;
      return expand(joined);
    }
  }
  return null;
}

function clusterCandidate(candidates, w, h, pixels) {
  const plaques = candidates.map((corners) => {
    const top = (corners[0][1] + corners[1][1]) / 2;
    const bottom = (corners[2][1] + corners[3][1]) / 2;
    const center = corners.reduce((sum, [x]) => sum + x / 4, 0);
    const width = ((corners[1][0] - corners[0][0]) + (corners[2][0] - corners[3][0])) / 2;
    return { corners, top, bottom, center, width };
  }).sort((a, b) => b.center - a.center);
  const overlaps = (a, b) => Math.abs(a.center - b.center) < a.width * .22
    && Math.abs(a.width - b.width) < a.width * .24
    && Math.abs(a.bottom - b.top) < (b.bottom - b.top) * .23;
  const stacks = [];
  for (const upper of plaques) {
    const middle = plaques.find((item) => item.top > upper.top && overlaps(upper, item));
    if (!middle) continue;
    const lower = plaques.find((item) => item.top > middle.top && overlaps(middle, item));
    if (!lower) continue;
    if (upper.bottom - upper.top < (middle.bottom - middle.top) * 1.38) continue;
    stacks.push([upper, middle, lower]);
  }
  let assembly;
  const extendTop = (top, bottom, amount) => top.map((v, i) => v + (v - bottom[i]) * amount);
  for (const [first, middle, last] of stacks) {
    const [topLeft, topRight] = first.corners;
    const [, , bottomRight, bottomLeft] = last.corners;
    const extend = (left, right) => left.map((value, i) => 2 * value - right[i]);
    const farTop = extend(topLeft, topRight);
    const farBottom = extend(bottomLeft, bottomRight);
    const result = [extendTop(farTop, farBottom, .13), extendTop(topRight, bottomRight, .13), bottomRight, farBottom];
    const [width, height] = widthHeight(result.map(([x, y]) => [x * w, y * h]));
    if (!assembly && width / height >= .58 && width / height <= .92
      && result.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1)) assembly = result;

    const leftStack = stacks.find((stack) => [first, middle, last].every((right, i) => {
      const left = stack[i];
      const gap = right.corners[0][0] - left.corners[1][0];
      return left.center < right.center && Math.abs(gap) < right.width * .24
        && Math.abs(right.corners[0][1] - left.corners[1][1]) < (right.bottom - right.top) * .23;
    }));
    if (!leftStack) continue;
    const lowLeft = leftStack[2].corners[3];
    const lower = [extendTop(leftStack[0].corners[0], lowLeft, .11), extendTop(topRight, bottomRight, .11), bottomRight, lowLeft];
    const seam = (leftStack[0].corners[1][0] + topLeft[0]) / 2;
    const header = findUpperMarker(pixels, w, h, lower, seam);
    if (header) {
      const all = [...lower, ...header];
      const minX = Math.max(0, Math.min(...all.map(([x]) => x)) - .007);
      const maxX = Math.min(1, Math.max(...all.map(([x]) => x)) + .007);
      const minY = Math.max(0, Math.min(...all.map(([, y]) => y)) - .007);
      const maxY = Math.min(1, Math.max(...all.map(([, y]) => y)) + .007);
      const frame = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
      return { assembly: frame, stacked: { frame, lower, header } };
    }
  }
  return { assembly };
}

function findUpperMarker(pixels, w, h, lower, seam) {
  const [[x0, y0], [x1, y1]] = lower;
  const [width, height] = widthHeight(lower);
  const roof = (x) => y0 + (x - x0) * (y1 - y0) / (x1 - x0);
  const ink = (r, g, b, x, y) => Math.abs(x - seam) < width * .44 && y < roof(x) + height * .05
    && y > roof(x) - height * .85 && Math.min(r, g, b) > 160 && Math.max(r, g, b) - Math.min(r, g, b) < 38;
  const marker = panelCandidates(pixels, w, h, ink, .40).find((candidate) => {
    const [span, rise] = widthHeight(candidate);
    const [x, y] = candidate[2].map((value, i) => (value + candidate[3][i]) / 2);
    return span > width * .27 && span < width * .62 && rise > height * .33
      && Math.abs(x - seam) < width * .18 && Math.abs(y - roof(x)) < height * .12;
  });
  if (!marker) return null;
  // The arrow outline can disconnect a corner of the white plaque from its outer contour.
  // Both ends of its bottom edge should sit near the top edge of the lower marker pair.
  const [right, left] = marker.slice(2).map(([x, y]) => y - roof(x));
  if (Math.abs(right - left) > height * .035) {
    const clipped = right < left ? 2 : 3;
    const anchor = clipped === 2 ? left : right;
    const [x, y] = marker[clipped];
    const corrected = roof(x) + anchor;
    if (anchor < height * .07 && corrected > y && corrected <= 1) marker[clipped] = [x, corrected];
  }
  return marker;
}

function panelCandidate(area, boundary, w, h, minimumFill, allowClipped) {
  const hull = hullOf(boundary);
  if (hull.length < 4) return null;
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
  if (width < 25 || height < 17 || area / (width * height) < minimumFill) return null;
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
  if (!allowClipped && area > w * h * .30 && corners.filter(([x, y]) => x < .012 || x > .988 || y < .012 || y > .988).length >= 3) return null;
  return corners.every((point, i) => cross(corners[(i + 3) % 4], point, corners[(i + 1) % 4]) > 0) ? corners : null;
}

function refineSelection(image, selection) {
  function envelope(points) {
    const x = points.map(([x]) => x), y = points.map(([, y]) => y);
    return { left: Math.min(...x), top: Math.min(...y), right: Math.max(...x), bottom: Math.max(...y) };
  }
  const region = envelope(selection);
  const width = region.right - region.left, height = region.bottom - region.top;
  if (!width || !height) return selection;
  const left = Math.max(0, region.left - width * .065);
  const right = Math.min(1, region.right + width * .065);
  const top = Math.max(0, region.top - height * .065);
  const bottom = Math.min(1, region.bottom + height * .065);
  const sourceWidth = (right - left) * image.naturalWidth;
  const sourceHeight = (bottom - top) * image.naturalHeight;
  const scale = Math.min(1, 950 / Math.max(sourceWidth, sourceHeight));
  const crop = canvas(Math.max(1, Math.round(sourceWidth * scale)), Math.max(1, Math.round(sourceHeight * scale)));
  crop.getContext('2d').drawImage(image, left * image.naturalWidth, top * image.naturalHeight,
    sourceWidth, sourceHeight, 0, 0, crop.width, crop.height);

  let best = selection, bestScore = .61;
  for (const candidate of findPanel(crop).candidates) {
    const fitted = candidate.map(([x,y]) => [left + x * (right - left), top + y * (bottom - top)]);
    const box = envelope(fitted);
    if (box.right - box.left < width * .68 || box.bottom - box.top < height * .68) continue;
    const intersection = Math.max(0, Math.min(region.right, box.right) - Math.max(region.left, box.left))
      * Math.max(0, Math.min(region.bottom, box.bottom) - Math.max(region.top, box.top));
    const union = width * height + (box.right - box.left) * (box.bottom - box.top) - intersection;
    const score = intersection / union;
    if (score > bestScore) { best = fitted; bestScore = score; }
  }
  return best;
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
  const context = output.getContext('2d', { willReadFrequently: true });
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

const OCR_PADDING = 14;

function crop(source, [x0, y0, x1, y1], predicate) {
  const x = Math.round(x0 * source.width), y = Math.round(y0 * source.height);
  const width = Math.max(1, Math.round((x1 - x0) * source.width));
  const height = Math.max(1, Math.round((y1 - y0) * source.height));
  const pad = OCR_PADDING;
  const output = canvas(width + pad * 2, height + pad * 2);
  const context = output.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, output.width, output.height);
  context.drawImage(source, x, y, width, height, pad, pad, width, height);
  const pixels = context.getImageData(pad, pad, width, height);
  if (predicate === 'adaptive-light' || predicate === 'adaptive-dark') {
    const histogram = new Uint32Array(256);
    const isDark = predicate === 'adaptive-dark';
    for (let i = 0; i < pixels.data.length; i += 4) histogram[pixels.data[i]]++;
    const total = width * height;
    const sum = histogram.reduce((acc, count, value) => acc + count * value, 0);
    let best = -1, threshold = 128, accumulated = 0, lower = 0;
    for (let value = 0; value < histogram.length; value++) {
      lower += histogram[value];
      accumulated += histogram[value] * value;
      if (!lower || lower === total) continue;
      const difference = accumulated / lower - (sum - accumulated) / (total - lower);
      const variance = lower * (total - lower) * difference ** 2;
      if (variance > best) { best = variance; threshold = value; }
    }
    predicate = (red) => isDark ? red <= threshold : red > threshold;
  }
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
const clean = (value) => value.replace(/[^\p{L}\p{N} #.,&'’/\-]/gu, ' ').replace(/\s+/g, ' ').trim();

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
  let streak = 0, longest = 0;
  for (let row = 0; row < height; row++) {
    let count = 0;
    for (let col = 1; col < width - 1; col++) {
      const i = (col + row * width) * 4;
      if (!whiteInk(data[i], data[i + 1], data[i + 2])) continue;
      left = Math.min(left, col);
      right = Math.max(right, col);
      count++;
    }
    if (count > width * 0.04) {
      first = Math.min(first, row);
      last = row;
      longest = Math.max(longest, ++streak);
    } else streak = 0;
  }
  if (longest < height * .32 || last - first < height * .32 || right - left < width * .1) return { value: 'none', confidence: 0 };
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
    distance: [.07,.75,.93,.943], route: [.437,.161,.563,.266] },
  a2: { destination: [.08,.42,.92,.677], distance: [.07,.73,.93,.935],
    direction: [.40,.145,.93,.345], route: [.212,.163,.355,.297] },
  a3: { destination: [.055,.15,.945,.46], distance: [.05,.575,.95,.84] },
  diagram: { destination: [.019,.385,.441,.585], secondary: [.582,.195,.985,.39],
    tertiary: [.582,.398,.986,.625], route: [.062,.141,.132,.308],
    direction: [.166,.166,.405,.345], distance: [.387,.73,.62,.928] },
};

function inspectExitStrip(source) {
  const w = 80, h = 100;
  const sample = canvas(w, h).getContext('2d', { willReadFrequently: true });
  sample.drawImage(source, 0, 0, w, h);
  const { data } = sample.getImageData(0, 0, w, h);
  const rows = [];
  let covered = 0, bandRed = 0, bandGreen = 0;
  for (let y = 14; y < 99; y++) {
    let hits = 0, totalR = 0, totalG = 0;
    for (let x = 5; x < w - 5; x++) {
      const at = (y * w + x) * 4;
      const [r, g, b] = [data[at], data[at + 1], data[at + 2]];
      if (y < 50 && green(r,g,b)) covered++;
      if (y >= 58 && warm(r,g,b)) { hits++; totalR += r; totalG += g; }
    }
    if (hits > (w - 10) * .61) { rows.push(y); bandRed += totalR; bandGreen += totalG; }
  }
  const first = rows[0], last = rows.at(-1);
  if (covered < (w - 10) * 36 * .45 || rows.length < 12 || last < 83 || last - first > rows.length + 6) return null;
  return { top: first / h, bottom: (last + 1) / h, color: bandGreen / bandRed > .82 ? 'yellow' : 'amber' };
}

async function readExitOnly(source, band, read, psm, forced) {
  if (!band && !forced) return null;
  const { top, bottom, color } = band || { top: .71, bottom: .955, color: 'amber' };
  if (!forced) {
    const left = await read(source, [.066, top + .015, .367, bottom], 'adaptive-dark', psm.SINGLE_WORD);
    const right = await read(source, [.588, top + .015, .942, bottom], 'adaptive-dark', psm.SINGLE_WORD);
    if (!/^EXIT$/i.test(left.text) || !/^ONLY$/i.test(right.text)) return null;
  }
  const readLine = async (box, parse) => {
    const solid = await read(source, box, 'probe', psm.SINGLE_LINE, true);
    const contrast = !parse(solid.text) || solid.confidence < 78
      ? await read(source, box, 'adaptive-light', psm.SINGLE_LINE, true) : null;
    const result = contrast && parse(contrast.text) && (!parse(solid.text) || contrast.confidence > solid.confidence) ? contrast : solid;
    const rows = positionedLegend(result.blocks, source, box);
    if (!rows.length || !parse(result.text)) return result;
    const x = Math.min(...rows.map((row) => row.x));
    const y = Math.min(...rows.map((row) => row.y));
    const width = Math.max(...rows.map((row) => row.x + row.width)) - x;
    const height = Math.max(...rows.map((row) => row.y + row.height)) - y;
    return { ...result, position: { x, y, width, height } };
  };
  const hasLetters = (value) => /\p{L}{2}/u.test(value);
  const parseDistance = (value) => value.match(/^(\d+(?:[.,]\s*\d+)?)(\s*)(km|m)\b/i);
  const destination = await readLine([.045, top * .12, .955, top * .563], hasLetters);
  const distance = await readLine([.16, top * .565, .84, top * .948], parseDistance);
  const parsed = parseDistance(distance.text);
  const number = (parsed?.[1] || distance.text.match(/^\d+(?:[.,]\s*\d+)?/)?.[0] || '').replace(/\s/g, '').replace(',', '.');
  if (!forced && (!number || !hasLetters(destination.text) || destination.confidence < 48)) return null;
  const unit = parsed?.[3].toLowerCase() || 'm';
  const compactUnit = parsed ? !parsed[2] : true;
  return { values: {
    destination: hasLetters(destination.text) ? destination.text : '',
    distance: number, unit, compactUnit,
    bandColor: color, bandPercent: String(Math.max(17, Math.min(42, Math.round((1 - top) * 100)))),
    ...(destination.position ? { destinationPosition: { ...destination.position, text: destination.text } } : {}),
    ...(distance.position ? { distancePosition: { ...distance.position, text: `${number}${compactUnit ? '' : ' '}${unit}` } } : {}),
  }, confidences: { destination: destination.confidence, distance: parsed ? distance.confidence : 0 } };
}

export async function analyzePhoto(image, corners, selection, progress) {
  progress('Correcting perspective…');
  const stacked = selection === 'auto' || selection === 'assembly' ? findPanel(image).stacked : null;
  const inFrame = (point) => corners.every((start, i) => cross(start, corners[(i + 1) % corners.length], point) >= 0);
  const containsPanel = (quad) => {
    const center = [0, 1].map((axis) => quad.reduce((sum, point) => sum + point[axis] / 4, 0));
    return quad.every((point) => inFrame(point.map((value, i) => center[i] + (value - center[i]) * .75)));
  };
  const lower = stacked && containsPanel(stacked.lower) ? stacked.lower : null;
  const header = lower && containsPanel(stacked.header) ? rectify(image, stacked.header).output : null;
  const fittedCorners = lower || refineSelection(image, corners);
  const rectified = rectify(image, fittedCorners);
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
    const read = async (source, rectangle, kind, segmentationMode = PSM.SINGLE_LINE, layout = false) => {
      const route = kind === 'route' || kind === 'light-route' || kind === 'dim-route' || kind === 'number';
      await worker.setParameters({ tessedit_pageseg_mode: segmentationMode, tessedit_char_whitelist: route ? '0123456789' : '' });
      const ink = kind === 'dim-route' ? 'adaptive-light' : kind === 'number' ? 'adaptive-dark' : kind.startsWith('adaptive-') ? kind : kind === 'route' || kind === 'dark' ? darkInk : kind === 'exit'
        ? (r, g, b) => Math.min(r, g, b) > 165 && !green(r, g, b) : whiteInk;
      const { data: result } = await worker.recognize(crop(source, rectangle, ink), {}, { text: true, blocks: layout });
      return { text: clean(result.text), confidence: result.confidence, blocks: result.blocks };
    };
    if (selection === 'auto' || selection === 'exitOnly') {
      const band = inspectExitStrip(output);
      if (band || selection === 'exitOnly') progress('Reading the EXIT ONLY sign…');
      const exitOnly = await readExitOnly(output, band, read, PSM, selection === 'exitOnly');
      if (exitOnly) return { template: 'exitOnly', ...exitOnly, aspect, rectified: output.toDataURL('image/jpeg', .9) };
    }
    async function adaptive(outline = inspectPanel(output)) {
      const layoutInset = [.009, .025, .991, .975];
      const ink = outline.background === 'white' ? 'dark' : 'probe';
      const sparse = await read(output, layoutInset, ink, PSM.SPARSE_TEXT, true);
      let legend = positionedLegend(sparse.blocks, output, layoutInset);
      const adaptiveInk = outline.background === 'white' ? 'adaptive-dark' : 'adaptive-light';
      const alternate = await read(output, layoutInset, adaptiveInk, PSM.SPARSE_TEXT, true);
      const alternateLegend = positionedLegend(alternate.blocks, output, layoutInset);
      const quality = (rows) => rows.reduce((total, row) =>
        total + Math.min(30, row.text.length) * Math.max(0, row.confidence - 42), 0);
      if (quality(alternateLegend) > quality(legend)) legend = alternateLegend;
      if (quality(legend) < 100) {
        const block = await read(output, layoutInset, adaptiveInk, PSM.SINGLE_BLOCK, true);
        const blockLegend = positionedLegend(block.blocks, output, layoutInset);
        if (quality(blockLegend) > quality(legend)) legend = blockLegend;
      }
      const knownDistances = legend.filter((row) => /^\d+(?:\.\d+)?\s+km$/i.test(row.text));
      if (knownDistances.length >= 2) {
        legend = legend.map((row) => /^\d+(?:\.\d+)?\s+xm$/i.test(row.text)
          && knownDistances.some((distance) => Math.abs(distance.x + distance.width - row.x - row.width) < .08)
          ? { ...row, text: row.text.replace(/xm$/i, 'km'), confidence: Math.min(71, row.confidence) }
          : row);
      }
      const symbols = positionedSymbols(output, outline.background, legend);
      const cardinal = legend.find((row) => /^(NORTH|SOUTH|EAST|WEST)$/i.test(row.text) && row.y < .24 && row.x > .40);
      if (outline.background === 'green' && cardinal) {
        const recovered = positionedSymbols(output, 'green', legend, .7, true);
        if (!symbols.shields.length) symbols.shields.push(...recovered.shields.filter((shield) =>
          shield.x + shield.width < cardinal.x && shield.y < .18 && shield.height < .40));
        if (!symbols.arrows.some((arrow) => arrow.direction === 'down')) {
          symbols.arrows.push(...recovered.arrows.filter((arrow) => arrow.direction === 'down'
            && arrow.y > .77 && Math.abs(arrow.x + arrow.width / 2 - .5) < .20));
        }
      }
      for (const arrow of symbols.arrows) {
        const arrowOnly = /^[-–<>^TtIilv]$/;
        legend = legend.flatMap((row) => {
          const sameLine = arrow.y < row.y + row.height && arrow.y + arrow.height > row.y;
          if (!sameLine || Math.abs(row.x - arrow.x) > arrow.width * .25) return [row];
          const [first, ...remainder] = row.text.split(' ');
          const insideArrow = row.x + row.width <= arrow.x + arrow.width * 1.12
            && row.y >= arrow.y - arrow.height * .16 && row.y + row.height <= arrow.y + arrow.height * 1.16;
          if (insideArrow && arrow.score >= .89) return [];
          if (!arrowOnly.test(first)) return [row];
          if (!remainder.length) return [];
          const left = arrow.x + arrow.width;
          return [{ ...row, text: remainder.join(' '), x: left, width: Math.max(.03, row.x + row.width - left) }];
        });
      }
      for (const shield of symbols.shields) {
        const numberBox = [shield.x + .11 * shield.width, shield.y + .11 * shield.height,
          shield.x + .89 * shield.width, shield.y + .69 * shield.height];
        const number = await read(output, numberBox,
          shield.dim ? 'dim-route' : outline.background === 'white' ? 'route' : 'light-route', PSM.SINGLE_WORD);
        shield.number = number.text.replace(/\D/g, '').slice(0, 3);
        if (shield.number) {
          legend = legend.filter((row) => row.x < shield.x || row.x + row.width > shield.x + shield.width
            || row.y < shield.y || row.y + row.height > shield.y + shield.height);
        }
      }
      return { template: 'adaptive', values: { legend: distanceColumns(legend), ...outline, ...symbols }, confidences: {}, aspect,
        rectified: output.toDataURL('image/jpeg', 0.9) };
    }
    let template = selection;
    if (selection === 'auto' || selection === 'adaptive' || selection === 'assembly') {
      const assembly = selection === 'adaptive' ? null : await routeAssembly(output, aspect, read, PSM);
      if (selection === 'assembly' && !assembly) throw new Error('Frame both marker stacks, including the arrow tabs.');
      if (assembly) {
        const upper = header ? await readUpperMarker(header, read, PSM) : null;
        return { template: 'adaptive', values: { ...assembly, ...(upper ? { upper } : {}), legend: [], arrows: [], shields: [] },
          confidences: {}, aspect, rectified: (upper ? joinRectifiedAssembly(header, output) : output).toDataURL('image/jpeg', .9) };
      }
      const outline = inspectPanel(output);
      const inset = [.033, .055, .967, .945];
      const probe = await read(output, inset, outline.background === 'white' ? 'dark' : 'probe', PSM.SPARSE_TEXT, true);
      const whole = probe.text;
      const isJunction = /\bJUNCTION\b/i.test(whole)
        && /\d+(?:[.,]\d+)?\s*(?:km|m)\b/i.test(whole);
      const isDiagram = aspect > 2.35 && /\b(?:NORTH|SOUTH|EAST|WEST)\b/i.test(whole)
        && /\d+(?:[.,]\d+)?\s*(?:km|m)\b/i.test(whole)
        && ['split', 'official-split'].includes(diagramArrow(output).value)
        && (whole.match(/\d+(?:[.,]\d+)?\s*(?:km|m)\b/gi) || []).length === 1;
      if (selection === 'auto' && isJunction) template = aspect > 1.97 ? 'a3' : aspect > 1.29 ? 'a2' : 'a1';
      else if (selection === 'auto' && isDiagram) template = 'diagram';
      else {
        return await adaptive(outline);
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
      const above = rectify(image, fittedCorners, true);
      result.exit = '';
      for (const side of ['right', 'left']) {
        const bounds = exitTabBox(above, side);
        if (!bounds) continue;
        const [left, top, right, bottom] = bounds;
        const padded = [Math.max(0, left - .008), Math.max(0, top - .017),
          Math.min(1, right + .014), Math.min(above.extra / above.output.height, bottom + .008)];
        const exit = await read(above.output, padded, 'exit');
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
    if (selection === 'auto' && template === 'diagram' && (!result.direction || !result.distance || !result.route)) {
      return await adaptive();
    }
    return { template, values: result, confidences, aspect, rectified: output.toDataURL('image/jpeg', 0.9) };
  } finally {
    await worker.terminate();
  }
}

async function readUpperMarker(source, read, psm) {
  const number = await read(source, [.16, .31, .83, .65], 'number', psm.SINGLE_WORD);
  const route = number.text.replace(/\D/g, '');
  const { arrows } = positionedSymbols(trimCanvas(source, [.11, .68, .89, .96]), 'white', [], .62);
  return { route: route.length <= 3 ? route : '', arrow: arrows.sort((a, b) => b.score - a.score)[0]?.direction || 'none' };
}

function trimCanvas(source, [left, top, right, bottom]) {
  const x = Math.round(source.width * left), y = Math.round(source.height * top);
  const w = Math.round(source.width * (right - left)), h = Math.round(source.height * (bottom - top));
  const output = canvas(w, h);
  output.getContext('2d').drawImage(source, x, y, w, h, 0, 0, w, h);
  return output;
}

function joinRectifiedAssembly(upper, lower) {
  const width = lower.width;
  const nominal = routeAssemblyDimensions(true);
  const lowerHeight = Math.round(routeAssemblyDimensions(false).height / nominal.width * width);
  const upperHeight = Math.round(nominal.height / nominal.width * width) - lowerHeight;
  const preview = canvas(width, lowerHeight + upperHeight);
  const context = preview.getContext('2d');
  context.fillStyle = '#e9eee8';
  context.fillRect(0, 0, preview.width, preview.height);
  context.drawImage(upper, width / 4, 0, width / 2, upperHeight);
  context.drawImage(lower, 0, upperHeight, width, lowerHeight);
  return preview;
}

async function routeAssembly(source, aspect, read, psm) {
  if (aspect < .58 || aspect > .92) return null;
  const { width, height } = source;
  const context = source.getContext('2d');
  const pixels = context.getImageData(0, 0, width, height).data;
  const regions = [[0, .5], [.5, 1]];
  const columns = [];
  for (const [left, right] of regions) {
    let count = 0, greens = 0;
    for (let y = Math.floor(height * .55); y < height * .72; y += 3) {
      for (let x = Math.floor(width * (left + .04)); x < width * (right - .04); x += 3) {
        const i = (y * width + x) * 4;
        if (green(pixels[i], pixels[i + 1], pixels[i + 2])) greens++;
        count++;
      }
    }
    const greenPanel = greens / count > .40;
    const ink = greenPanel ? 'adaptive-light' : 'adaptive-dark';
    const readDirection = (bounds) => read(source, bounds, ink, psm.SINGLE_LINE);
    const matchDirection = (text) => text.toUpperCase().match(/\b(NORTH|SOUTH|EAST|WEST|NORD|SUD|EST|OUEST)\b/)?.[0];
    const direction = matchDirection((await readDirection([left + .025, .515, right - .025, .743])).text) ||
      matchDirection((await readDirection([left + .04, .55, right - .04, .72])).text);
    if (!direction) return null;

    const arrowCrop = trimCanvas(source, [left + .012, .752, right - .012, .984]);
    const { arrows } = positionedSymbols(arrowCrop, greenPanel ? 'green' : 'white', [], .58);
    const arrow = arrows.sort((a, b) => b.width * b.height - a.width * a.height)[0]?.direction || 'none';
    const range = greenPanel ? [left + .19, .18, right - .16, .34] : [left + .10, .21, right - .095, .425];
    const number = (await read(source, range, 'number', psm.SINGLE_WORD)).text.replace(/\D/g, '');
    const route = greenPanel && ['1','16'].includes(number) ? number
      : greenPanel ? '' : number.length <= 3 ? number : '';
    columns.push({ green: greenPanel, direction, arrow, route });
  }
  if (!columns.some((column) => column.green) || columns.every((column) => column.arrow === 'none')) return null;
  return { columns, background: 'white', borderRatio: 0 };
}

function inspectPanel(source) {
  const { width, height } = source;
  const pixels = source.getContext('2d').getImageData(0, 0, width, height).data;
  let greenCount = 0, whiteCount = 0;
  const sample = (x, y) => {
    const index = (y * width + x) * 4;
    return [pixels[index], pixels[index + 1], pixels[index + 2]];
  };
  for (let y = Math.floor(height * .15); y < height * .85; y += 6) {
    for (let x = Math.floor(width * .1); x < width * .9; x += 6) {
      const rgb = sample(x, y);
      if (green(...rgb)) greenCount++;
      if (whiteInk(...rgb)) whiteCount++;
    }
  }
  const background = whiteCount > greenCount * 1.7 ? 'white' : 'green';
  const borderInk = background === 'white' ? darkInk : whiteInk;
  const thickness = [];
  for (let k = 2; k <= 8; k++) {
    const x = Math.round(k / 10 * width);
    for (const fromBottom of [false, true]) {
      let found = 0;
      let run = 0;
      for (let i = 0; i <= height * .035; i++) {
        const y = fromBottom ? height - 1 - i : i;
        if (borderInk(...sample(x, y))) {
          run++;
          found = Math.max(found, run);
        } else run = 0;
      }
      if (found) thickness.push(found / height);
    }
  }
  thickness.sort((a, b) => a - b);
  return { background, borderRatio: thickness.length >= 4 ? Math.min(.026, thickness[Math.floor(thickness.length / 2)]) : 0 };
}

function distanceColumns(legend) {
  const lines = [];
  for (const word of legend) {
    const line = lines.find((parts) => {
      const first = parts[0];
      const overlap = Math.min(first.y + first.height, word.y + word.height) - Math.max(first.y, word.y);
      return overlap >= .55 * Math.min(first.height, word.height);
    });
    if (line) line.push(word);
    else lines.push([word]);
  }

  function combine(parts, label) {
    const x = parts[0].x;
    const y = Math.min(...parts.map((part) => part.y));
    return {
      text: parts.map((part) => part.text).join(' '),
      x, y, label,
      width: Math.max(...parts.map((part) => part.x + part.width)) - x,
      height: Math.max(...parts.map((part) => part.y + part.height)) - y,
      confidence: Math.min(...parts.map((part) => part.confidence)),
    };
  }

  const pairs = lines.map((line, index) => {
    const parts = line.sort((a, b) => a.x - b.x);
    const last = parts.at(-1);
    const distance = /^\d+(?:[.,]\d+)?\s*(?:km|m)$/i.test(last.text) ? [last]
      : /^(?:km|m)$/i.test(last.text) && /^\d+(?:[.,]\d+)?$/.test(parts.at(-2)?.text) ? parts.slice(-2) : [];
    const names = distance.length ? parts.slice(0, -distance.length) : [];
    if (!names.length || distance[0].x < .55 || names[0].x > .35
      || distance[0].x - (names.at(-1).x + names.at(-1).width) < .027) return null;
    return [combine(names, `Destination ${index + 1}`), combine(distance, `Distance ${index + 1}`)];
  });
  if (pairs.length < 2 || pairs.some((pair) => !pair)) return legend;
  const destinationLeft = pairs.map(([name]) => name.x).sort((a, b) => a - b);
  const distanceRight = pairs.map(([, distance]) => distance.x + distance.width).sort((a, b) => a - b);
  const spread = (values) => values.at(-1) - values[0];
  if (spread(destinationLeft) > .055 || spread(distanceRight) > .055) return legend;
  const left = destinationLeft[Math.floor(pairs.length / 2)];
  const right = distanceRight[Math.floor(pairs.length / 2)];
  return pairs.flatMap(([name, distance]) => [
    { ...name, x: left }, { ...distance, x: right - distance.width },
  ]);
}

function positionedLegend(blocks, source, inset) {
  const { width, height } = source;
  const left = Math.round(inset[0] * width) - OCR_PADDING;
  const top = Math.round(inset[1] * height) - OCR_PADDING;
  const output = [];
  for (const block of blocks || []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        let last;
        for (const word of line.words) {
          const text = clean(word.text.replace(/(\d),(?=\d)/g, '$1.'));
          if (!/[\p{L}\p{N}]/u.test(text)) continue;
          const { x0, y0, x1, y1 } = word.bbox;
          const gap = last ? x0 - last.right : Infinity;
          if (gap >= -2 && gap < Math.max(4, (y1 - y0) * .9)) {
            last.text += ' ' + text;
            last.top = Math.min(last.top, y0);
            last.bottom = Math.max(last.bottom, y1);
            last.right = x1;
            last.confidence = Math.min(last.confidence, word.confidence);
          } else {
            last = { text, left: x0, top: y0, right: x1, bottom: y1, confidence: word.confidence };
            output.push(last);
          }
        }
      }
    }
  }
  return output.sort((a, b) => a.top - b.top || a.left - b.left).slice(0, 32).map((row) => ({
    text: row.text, x: (row.left + left) / width, y: (row.top + top) / height,
    width: (row.right - row.left) / width, height: (row.bottom - row.top) / height,
    confidence: row.confidence,
  })).filter((row) => !(row.height < .019 && (row.x < .035 || row.x + row.width > .965)));
}

function positionedSymbols(source, background, legend, arrowThreshold = .7, dim = false) {
  const { width, height } = source;
  const context = source.getContext('2d');
  const rgba = context.getImageData(0, 0, width, height).data;
  const ink = dim ? (r, g, b) => r > 73 && g - r < 46 && b - r < 38
    : background === 'white' ? darkInk : whiteInk;
  const widthPadding = Math.round(width * .025);
  const heightPadding = Math.round(height * (dim ? .006 : .045));
  const mask = new Uint8Array(width * height);
  const dividers = [];
  let dividerStart = -1;
  for (let y = heightPadding; y < height - heightPadding; y++) {
    let rowInk = 0;
    for (let x = widthPadding; x < width - widthPadding; x++) {
      const index = y * width + x;
      if (ink(rgba[index * 4], rgba[index * 4 + 1], rgba[index * 4 + 2])) {
        mask[index] = 1;
        rowInk++;
      }
    }
    if (rowInk > width * .82) {
      if (dividerStart < 0) dividerStart = y;
      mask.fill(0, y * width, (y + 1) * width);
    } else if (dividerStart >= 0) {
      if (y - dividerStart < height * .025) dividers.push({ y: dividerStart / height, height: (y - dividerStart) / height });
      dividerStart = -1;
    }
  }
  const queue = new Int32Array(mask.length);
  const arrows = [];
  const shields = [];
  const templates = arrowDirections.map((direction) => [direction, arrowVertices(direction)]);
  for (let start = 0; start < mask.length && arrows.length < 16; start++) {
    if (!mask[start]) continue;
    let end = 1;
    queue[0] = start;
    mask[start] = 0;
    let left = width, top = height, right = 0, bottom = 0;
    for (let i = 0; i < end; i++) {
      const index = queue[i], x = index % width, y = Math.floor(index / width);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (const neighbor of [index - 1,index + 1,index - width,index + width]) {
        if (mask[neighbor]) {
          mask[neighbor] = 0;
          queue[end++] = neighbor;
        }
      }
    }
    const w = right - left + 1, h = bottom - top + 1;
    if (Math.min(w, h) < 9 || Math.max(w, h) < height * .055 || w > width * (arrowThreshold < .7 ? .94 : .45) || h > height * (arrowThreshold < .7 ? .92 : .55)) continue;
    const x = left / width, y = top / height, spanX = w / width, spanY = h / height;
    const reference = new Uint8Array(w * h);
    for (let i = 0; i < end; i++) {
      const index = queue[i];
      reference[(Math.floor(index / width) - top) * w + index % width - left] = 1;
    }
    if (shields.length < 8 && h / w > .8 && h / w < (dim ? 1.42 : 1.2) && h > height * .15
      && end < (dim ? .40 : .25) * w * h && looksLikeShield(reference, w, h, dim)) {
      shields.push({ x, y, width: spanX, height: spanY, number: '', dim });
      continue;
    }
    const overlapsText = legend.some((row) => x + spanX * .55 > row.x && x + spanX * .45 < row.x + row.width
      && y + spanY * .55 > row.y && y + spanY * .45 < row.y + row.height
      && !(Math.abs(row.x - x) <= spanX * .25 && /^[-–<>^TtIilv](?: |$)/.test(row.text)));
    let best = dim && y > .77 ? .58 : arrowThreshold;
    let direction;
    for (const [candidate, points] of templates) {
      let overlap = 0, union = 0;
      for (let sy = 0; sy < 20; sy++) {
        for (let sx = 0; sx < 20; sx++) {
          const px = (sx + .5) / 20, py = (sy + .5) / 20;
          const shapeY = dim && candidate === 'down' && y + spanY > .97 ? py * .76 : py;
          let inside = false;
          for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            const [ax, ay] = points[i], [bx, by] = points[j];
            if ((ay > shapeY) !== (by > shapeY) && px < (bx - ax) * (shapeY - ay) / (by - ay) + ax) inside = !inside;
          }
          const actual = reference[Math.floor(py * h) * w + Math.floor(px * w)];
          if (actual && inside) overlap++;
          if (actual || inside) union++;
        }
      }
      if (overlap / union > best) {
        best = overlap / union;
        direction = candidate;
      }
    }
    if (direction && (!overlapsText || best >= .89)) arrows.push({ direction, x, y, width: spanX, height: spanY, score: best });
  }
  return { arrows, shields, dividers: dividers.slice(0, 12) };
}

function looksLikeShield(pixels, width, height, dim) {
  const points = [[.015,.018],[.985,.018],[.985,.72],[.5,.98],[.015,.72]];
  const sampleRadius = Math.max(1, Math.round(Math.min(width, height) * (dim ? .078 : .049)));
  let hits = 0;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    for (let j = 1; j < 8; j++) {
      const x = Math.round((x1 + (x2 - x1) * j / 8) * (width - 1));
      const y = Math.round((y1 + (y2 - y1) * j / 8) * (height - 1));
      let present = false;
      for (let dy = -sampleRadius; dy <= sampleRadius && !present; dy++) {
        for (let dx = -sampleRadius; dx <= sampleRadius && !present; dx++) {
          if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
          present = Boolean(pixels[(y + dy) * width + x + dx]);
        }
      }
      hits += Number(present);
      total++;
    }
  }
  return hits / total >= (dim ? .79 : .89);
}
