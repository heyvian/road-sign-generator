import earcut from 'earcut';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import fontUrl from '@fontsource/barlow-semi-condensed/files/barlow-semi-condensed-latin-600-normal.woff?url';
import catalogue from './catalogue.json';
import manual from './manual.json';
import scaledArrows from './scaled-arrows.json';
import routeAssembly from './route-assembly.json';
import exitOnlyArtwork from './exit-only.json';
import { buildInstallation, installationMaterials, mountingProfiles, signSubstrate } from './installation.js';

export const templates = {
  a1: {
    code: 'A1', title: 'Two destinations', description: 'Route shield + two place names',
    defaults: { destination: 'Viking', secondary: 'Two Hills', route: '36', direction: '', distance: '1', unit: 'km' },
    standard: { height: 2438, shield: 457, top: 305, rows: [1219, 1676, 2133] },
    compact: { height: 1829, shield: 330, top: 216, rows: [901, 1256, 1613] },
  },
  a2: {
    code: 'A2', title: 'Directional route', description: 'Route shield + cardinal direction',
    defaults: { destination: 'Viking', route: '36', direction: 'SOUTH', distance: '1', unit: 'km' },
    standard: { height: 1829, shield: 457, top: 229, rows: [1143, 1600] },
    compact: { height: 1524, shield: 330, top: 241, rows: [926, 1283] },
  },
  a3: {
    code: 'A3', title: 'Named junction', description: 'Road name + junction distance',
    defaults: { destination: 'Glenmore Tr', distance: '500', unit: 'm' },
    standard: { height: 1219, rows: [508, 965] },
    compact: { height: 914, rows: [381, 736] },
  },
  distance: {
    code: 'IA-4', title: 'Destination distance', description: 'One to three destinations with distances',
    defaults: { distanceRows: 3, places: ['Holden', 'Viking', 'Wainwright'], distances: ['14', '47', '122'] },
  },
  diagram: {
    code: 'IF-6', title: 'Freeway diagrammatic', description: 'Split arrow + overhead exit tab',
    defaults: { destination: 'Deerfoot Trail', secondary: 'Bow Bottom Trail', tertiary: 'Anderson Road',
      route: '2', direction: 'SOUTH', distance: '0.5', unit: 'km', exit: '243', exitSide: 'right', arrow: 'split' },
  },
  exitOnly: {
    code: 'IF-1(C)', title: 'Single-lane exit only', description: 'Advance guide sign with an EXIT ONLY strip',
    defaults: { destination: 'Memorial Dr', distance: '300', unit: 'm', bandColor: 'amber', bandPercent: '29', compactUnit: true },
    standard: { width: 4500, height: 2490 },
  },
};

export const materials = {
  green: { name: 'Panel_Green', hex: '#078341' },
  white: { name: 'Reflective_White', hex: '#FFFFFF' },
  black: { name: 'Shield_Black', hex: '#000000' },
  amber: { name: 'Exit_Amber', hex: '#f4a448' },
  yellow: { name: 'Exit_Yellow', hex: '#f5eb19' },
  aluminum: { name: 'Panel_Back', hex: '#A7B0B3' },
};

const rounded = (value) => Number(value.toFixed(4));
let font;
const clearviewFonts = new Map();
export const clearviewSeries = {
  dest: '5-W',
  distanceDest: '5-W-R',
  small: '4-W',
  routes: '3-B',
};

export function installedClearview() {
  return Object.keys(clearviewSeries).filter((key) => clearviewFonts.has(key)).map((key) => clearviewSeries[key]);
}

const maxFontBytes = 5 * 1024 * 1024;

function clearviewKey(face) {
  const names = ['fullName', 'postScriptName', 'fontFamily'].map((name) => face.getEnglishName(name) || '');
  const variant = names.map((name) => name.match(/Clearview\s*Hwy[®\s_-]*([345])[-_\s]*([WB])(?:[-_\s]*(R))?$/i))
    .find(Boolean);
  const series = variant && variant.slice(1).filter(Boolean).join('-').toUpperCase();
  return Object.keys(clearviewSeries).find((key) => clearviewSeries[key] === series);
}

export async function importClearview(file) {
  if (file.size > maxFontBytes) throw new Error('Choose a font file or ZIP under 5 MB.');
  const { default: opentype } = await import('opentype.js');
  const bytes = await file.arrayBuffer();
  const isZip = /\.zip$/i.test(file.name);
  let files = [new Uint8Array(bytes)];
  if (isZip) {
    let total = 0;
    try {
      files = Object.values(unzipSync(new Uint8Array(bytes), {
        filter(entry) {
          if (!/\.(otf|ttf|woff)$/i.test(entry.name) || entry.originalSize <= 0) return false;
          total += entry.originalSize;
          if (total > maxFontBytes) throw new Error('Archive exceeds limit.');
          return true;
        },
      }));
    } catch {
      throw new Error('Choose a readable ZIP containing under 5 MB of font files.');
    }
  }
  const faces = new Map();
  for (const data of files) {
    try {
      const face = opentype.parse(data.slice().buffer);
      const key = clearviewKey(face);
      if (key) faces.set(key, face);
    } catch {
      if (!isZip) throw new Error('Choose a ClearviewHwy OTF, TTF, WOFF, or ZIP file.');
    }
  }
  if (!faces.size) throw new Error('Choose ClearviewHwy 5-W, 5-W-R, 4-W, or 3-B files, or a ZIP that contains them.');
  for (const [key, face] of faces) clearviewFonts.set(key, face);
}
export async function loadFont() {
  const [{ default: opentype }, response] = await Promise.all([import('opentype.js'), fetch(fontUrl)]);
  if (!response.ok) throw new Error('The lettering font could not be loaded.');
  font = opentype.parse(await response.arrayBuffer());
}

export function defaultsFor(template) {
  const defaults = templates[template]?.defaults;
  return { template, size: 'standard', marker: 'auto', thickness: '', substrate: '', panelWidth: '', panelHeight: '',
    ...(template === 'distance' ? { ...defaults, places: [...defaults.places], distances: [...defaults.distances] } : defaults) };
}

function transform(commands, scale = 1, tx = 0, ty = 0) {
  return commands.map(([op, ...values]) => [op, ...values.map((n, i) => n * scale + (i % 2 ? ty : tx))]);
}

function bounds(paths, axis = 0) {
  let min = Infinity;
  let max = -Infinity;
  for (const path of paths) {
    for (const [, ...points] of path) {
      for (let i = axis; i < points.length; i += 2) {
        min = Math.min(min, points[i]);
        max = Math.max(max, points[i]);
      }
    }
  }
  return Number.isFinite(min) ? [min, max] : [0, 0];
}

function fontCommands(path) {
  return path.commands.map(({ type, x, y, x1, y1, x2, y2 }) => {
    if (type === 'C') return [type, x1, y1, x2, y2, x, y];
    if (type === 'Q') return [type, x1, y1, x, y];
    if (type === 'Z') return [type];
    return [type, x, y];
  });
}

function fontSize(face, capHeight) {
  const cap = face.tables.os2?.sCapHeight || face.charToGlyph('H').getBoundingBox().y2;
  return capHeight * face.unitsPerEm / cap;
}

function textPath(lettering, value, capHeight, baseline, tracking = 0.1, series = 'dest', useClearview = true) {
  const text = String(value ?? '').normalize('NFC');
  if (!text.trim()) return [];
  const alternate = { dest: 'distanceDest', distanceDest: 'dest' }[series];
  const faceKey = clearviewFonts.has(series) ? series : alternate;
  const clearview = useClearview && clearviewFonts.get(faceKey);
  const clearviewSize = clearview && fontSize(clearview, capHeight);
  const kerning = { kerning: true };
  const size = font && fontSize(font, capHeight);
  const glyphs = manual[series === 'distanceDest' ? 'dest' : series];
  if (series === 'distanceDest') tracking *= .8;
  let offset = 0;
  let run = '';
  const paths = [];
  const flushRun = () => {
    if (!run) return;
    const outline = fontCommands(clearview.getPath(run, offset, baseline, clearviewSize, kerning));
    if (outline.length) {
      paths.push(outline);
      lettering.add(faceKey);
      if (faceKey !== series) lettering.add('alternateSpacing');
    }
    offset += clearview.getAdvanceWidth(run, clearviewSize, kerning);
    run = '';
  };
  for (const char of text) {
    if (clearview && (char === ' ' || clearview.charToGlyphIndex(char) > 0)) {
      run += char;
      continue;
    }
    flushRun();
    if (char === ' ') {
      offset += capHeight * 0.6;
      continue;
    }
    const sample = glyphs[char];
    if (sample) {
      lettering.add('pdf');
      paths.push(transform(sample.path, capHeight, offset, baseline));
      offset += (sample.width + tracking) * capHeight;
      continue;
    }
    if (!font) {
      lettering.add('missing');
      continue;
    }
    lettering.add(font.charToGlyphIndex(char) > 0 ? 'barlow' : 'missing');
    const glyph = font.charToGlyph(char);
    const left = glyph.getBoundingBox().x1 * size / font.unitsPerEm;
    const commands = fontCommands(glyph.getPath(offset - left, baseline, size));
    if (commands.length) paths.push(commands);
    offset += (glyph.getBoundingBox().x2 - glyph.getBoundingBox().x1) * size / font.unitsPerEm + tracking * capHeight;
  }
  flushRun();
  return paths;
}

function center(paths) {
  const [left, right] = bounds(paths);
  return paths.map((path) => transform(path, 1, -(left + right) / 2));
}

function roundedRectangle(x, y, width, height, radius) {
  if (!radius) return [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']];
  const r = radius;
  const d = 0.55228475 * r;
  const right = x + width;
  const bottom = y + height;
  return [
    ['M', x + r, y], ['L', right - r, y], ['C', right - r + d, y, right, y + r - d, right, y + r],
    ['L', right, bottom - r], ['C', right, bottom - r + d, right - r + d, bottom, right - r, bottom],
    ['L', x + r, bottom], ['C', x + r - d, bottom, x, bottom - r + d, x, bottom - r],
    ['L', x, y + r], ['C', x, y + r - d, x + r - d, y, x + r, y], ['Z'],
  ];
}

function routeMarker(state, height, numeralCap, lettering) {
  if (!state.route || state.marker === 'none') return { width: 0, art: [] };
  const route = state.route;
  const special = { '1': 'trans1', '3': 'crowsnest', '16': 'trans16' }[route];
  const type = state.marker === 'oval' || (state.marker === 'auto' && Number(route) >= 500) ? 'oval'
    : (state.marker === 'auto' && special) || (route.length >= 3 ? 'wide' : 'shield');
  const model = manual.markers[type] || { ratio: 1, art: [['white', catalogue.shield[0]], ['black', catalogue.shield[1]]] };
  const width = model.ratio * height;
  const art = model.art.map(([material, path]) => ({ material, path: transform(path, height) }));
  if (['trans1', 'trans16', 'crowsnest'].includes(type)) {
    lettering.add('drawing');
    return { width, art };
  }
  if (route === '36' && type === 'shield') {
    lettering.add('drawing');
    art.push(...catalogue.shield.slice(2).map((path) => ({ material: 'black', path: transform(path, height) })));
  } else {
    const oval = type === 'oval';
    const paths = center(textPath(lettering, route, numeralCap, 0, 0.1, 'routes'));
    const [left, right] = bounds(paths);
    const fit = Math.min(1, width * 0.76 / (right - left || 1));
    art.push(...paths.map((path) => ({ material: 'black',
      path: transform(path, fit, width / 2, height * (oval ? 0.74 : 0.655)) })));
  }
  return { width, art };
}

function diagramSign(state, lettering) {
  const panelHeight = Number(state.panelHeight) || 2000;
  const requested = Number(state.panelWidth);
  const width = Math.max(Math.ceil(panelHeight * 1.9), requested || Math.round(panelHeight * 3.06));
  const scale = panelHeight / 280;
  const tabHeight = state.exit ? 42 * scale : 0;
  const height = panelHeight + tabHeight;
  const border = 4 * scale;
  const radius = 19 * scale;
  const rowRatio = width / 860;
  const thickness = Math.max(0.1, Number(state.thickness) || 3);
  const paths = [];
  const panels = [[0, tabHeight, width, panelHeight]];
  const add = (parts, material = 'white') => parts.forEach((path) => paths.push({ path, material }));
  const board = (x, y, w, h, r, b) => {
    paths.push({ material: 'green', path: roundedRectangle(x, y, w, h, 0), depth: 0 });
    add([[...roundedRectangle(x, y, w, h, r),
      ...roundedRectangle(x + b, y + b, w - b * 2, h - b * 2, Math.max(0, r - b))]]);
  };
  const label = (value, x, y, cap, tracking, available, material, series = 'dest') => {
    const useSample = value === 'Deerfoot Trail' && series === 'dest'
      && !clearviewFonts.has('dest') && !clearviewFonts.has('distanceDest');
    if (useSample) lettering.add('drawing');
    const letters = center(useSample ? manual.deerfoot.map((path) => transform(path, cap * scale))
      : textPath(lettering, value, cap * scale, 0, tracking, series));
    const [left, right] = bounds(letters);
    const fit = Math.min(1, available * rowRatio / (right - left || 1));
    add(letters.map((path) => transform(path, fit, x * rowRatio, y)), material);
    return fit < 1;
  };
  board(0, tabHeight, width, panelHeight, radius, border);
  if (tabHeight) {
    const tabWidth = width * 0.175;
    const x = state.exitSide === 'left' ? 0 : width - tabWidth;
    const textOffset = x / rowRatio;
    panels.push([x, 0, tabWidth, tabHeight]);
    board(x, 0, tabWidth, tabHeight, 1 * scale, 2 * scale);
    label('EXIT', textOffset + 32, 29 * scale, 15, 0.08, 53, 'white', 'small');
    label(state.exit, textOffset + 109, 35 * scale, 30, 0.06, 76, 'white', 'small');
  }
  const y = (value) => tabHeight + value * scale;
  const s = Math.min(79 * scale, 98 * rowRatio);
  const marker = routeMarker(state, s, s * 0.44, lettering);
  for (const { path, material } of marker.art) {
    add([transform(path, 1, 82 * rowRatio - marker.width / 2, y(26))], material);
  }
  label(state.direction, 215, y(83), 24, 0.24, 155, 'white', 'small');
  const fitted = [
    label(state.destination, 194, y(154), 30, 0.20, 313),
    label(state.secondary, 670, y(96), 25, 0.15, 306),
    label(state.tertiary, 670, y(156), 25, 0.19, 285),
    label(state.distance ? `${state.distance} ${state.unit}` : '', 432, y(242), 30, 0.16, 350, 'white', 'small'),
  ].some(Boolean);
  const arrowPosition = ([op, ...values]) => [op, ...values.map((value, index) => index % 2
    ? y(value) : 431 * rowRatio + (value - 431) * Math.min(scale, rowRatio))];
  if (state.arrow === 'split') {
    const outline = [
      ['M', 418, 191], ['L', 418, 150], ['C', 418, 132, 408, 109, 392, 73],
      ['L', 382, 80], ['L', 389, 36], ['L', 425, 61], ['L', 408, 66],
      ['C', 418, 88, 427, 112, 431, 126], ['C', 436, 112, 448, 87, 456, 67],
      ['L', 437, 63], ['L', 475, 39], ['L', 488, 83], ['L', 473, 74],
      ['C', 459, 103, 445, 130, 445, 151], ['L', 445, 191], ['Z'],
    ];
    add([outline.map(arrowPosition)]);
    for (const [x1, y1, x2, y2] of [[398,72,429,150],[466,72,434,150],[426,150,426,190],[437,150,437,190]]) {
      const length = Math.hypot(x2-x1, y2-y1);
      const dx = (x2-x1) / length;
      const dy = (y2-y1) / length;
      for (let lengthStart = 2; lengthStart + 5 < length; lengthStart += 10) {
        const a = x1 + lengthStart * dx, b = y1 + lengthStart * dy;
        const c = a + dx * 6, d = b + dy * 6;
        add([[['M', a-dy,b+dx],['L', a+dy,b-dx],['L', c+dy,d-dx],['L', c-dy,d+dx],['Z']].map(arrowPosition)], 'green');
      }
    }
  } else if (state.arrow in scaledArrows.diagrams) {
    const { path, ratio } = scaledArrows.diagrams[state.arrow];
    const arrowHeight = 155 * scale;
    const arrowWidth = Math.min(arrowHeight * ratio, 153 * rowRatio);
    add([path.map(([op, ...values]) => [op, ...values.map((value, i) => i % 2
      ? y(36) + value * arrowHeight : 431 * rowRatio + (value - 0.5) * arrowWidth)])]);
  } else if (state.arrow === 'straight') {
    add([[['M', 416, 190], ['L', 416, 91], ['L', 391, 91], ['L', 431, 45], ['L', 471, 91],
      ['L', 446, 91], ['L', 446, 190], ['Z']].map(arrowPosition)]);
  }
  return { width, height, panelHeight, border, radius, paths, panels, photoDerived: true, fitted, thickness,
    widened: requested > 0 && requested < width };
}

function exitOnlySign(state, lettering) {
  const { width: nominalWidth, height: nominalHeight } = templates.exitOnly.standard;
  const width = Number(state.panelWidth) || nominalWidth;
  const height = Number(state.panelHeight) || nominalHeight;
  const scale = Math.min(height, width);
  const radius = scale * .125;
  const border = scale * .022;
  const outline = roundedRectangle(0, 0, width, height, radius);
  const bandHeight = height * Math.max(.17, Math.min(.42, (Number(state.bandPercent) || 29) / 100));
  const bandY = height - bandHeight;
  const inset = scale * .043;
  const bandBottom = height - inset;
  const bandRadius = Math.min(radius - inset, (bandBottom - bandY) * .43);
  const right = width - inset;
  const paths = [
    { material: 'green', path: outline, depth: 0 },
    { material: 'white', path: [...outline, ...roundedRectangle(border, border, width - 2 * border, height - 2 * border, radius - border)] },
    { material: state.bandColor === 'yellow' ? 'yellow' : 'amber', path: [
      ['M', inset, bandY], ['L', right, bandY], ['L', right, bandBottom - bandRadius],
      ['Q', right, bandBottom, right - bandRadius, bandBottom], ['L', inset + bandRadius, bandBottom],
      ['Q', inset, bandBottom, inset, bandBottom - bandRadius], ['Z'],
    ] },
  ];
  const addLegend = (label, cap, baseline, limit, series, position) => {
    const letters = center(textPath(lettering, label, cap, 0, series === 'small' ? .14 : .18, series));
    const [left, right] = bounds(letters);
    const naturalWidth = right - left || 1;
    const fit = Math.min(1, width * limit / naturalWidth);
    if (!position || !letters.length) {
      for (const path of letters) paths.push({ material: 'white', path: transform(path, fit, width / 2, baseline) });
      return;
    }
    const [top, bottom] = bounds(letters, 1);
    const yScale = Math.max(.68, Math.min(1.38, height * position.height / (bottom - top || 1)));
    const xCenter = width * (position.x + position.width / 2);
    const available = Math.max(width * .10, 2 * (Math.min(xCenter, width - xCenter) - inset));
    const measured = label === position.text ? width * position.width / naturalWidth : yScale;
    const xScale = Math.min(available / naturalWidth, Math.max(yScale * .78, Math.min(yScale * 1.32, measured)));
    const bottomY = Math.min(height * (position.y + position.height), bandY - scale * .045);
    for (const shape of letters) {
      const path = shape.map(([op, ...values]) => [op, ...values.map((value, i) => i % 2
        ? bottomY + (value - bottom) * yScale : xCenter + value * xScale)]);
      paths.push({ material: 'white', path });
    }
  };
  const exampleDestination = state.destination === 'Memorial Dr' && { x: .078, y: .17, width: .844, height: .17, text: state.destination };
  const exampleDistance = state.distance === '300' && state.unit === 'm' && state.compactUnit
    && { x: .35, y: .47, width: .314, height: .135, text: '300m' };
  addLegend(state.destination, bandY * .225, bandY * .475, .845, 'dest', state.destinationPosition || exampleDestination);
  addLegend(state.distance ? `${state.distance}${state.compactUnit ? '' : ' '}${state.unit}` : '',
    bandY * .184, bandY * .85, .55, 'small', state.distancePosition || exampleDistance);

  const bandFace = bandBottom - bandY;
  lettering.add('drawing');
  for (const [part, x, y, w, h] of [
    ['exit', .108, .30, .233, .56], ['arrow', .410, .105, .150, .83], ['only', .613, .287, .290, .58],
  ]) {
    for (const [fillRule, shape] of exitOnlyArtwork[part]) {
      const path = shape.map(([op, ...values]) => [op, ...values.map((value, i) =>
        i % 2 ? bandY + (y + value * h) * bandFace : (x + value * w) * width)]);
      paths.push({ material: 'black', path, fillRule });
    }
  }
  return { width, height, panelHeight: height, border, radius, paths, panels: [[0, 0, width, height, radius, outline]],
    title: 'Alberta IF-1(C) single-lane advance guide sign', drawings: ['IF-1(C)', 'IX-50(A)'] };
}

export const arrowDirections = Object.keys(scaledArrows.directions);

export function arrowVertices(direction) {
  return flatten(scaledArrows.directions[direction])[0];
}

const markerHeight = routeAssembly.markers.oval.height;
const markerWidth = routeAssembly.markers.oval.width;
const tabHeight = routeAssembly.arrows.white.up.height;
const plaqueGap = 12;

export function routeAssemblyDimensions(upper) {
  return {
    width: markerWidth * 2 + plaqueGap,
    height: markerHeight + tabHeight * 2 + plaqueGap * 2
      + (upper ? markerHeight + tabHeight + plaqueGap * 2 : 0),
  };
}

function drawRouteAssembly(state, width, height, thickness, lettering) {
  const paths = [], panels = [];
  const drawings = new Set();
  const nominal = routeAssemblyDimensions(state.upper);
  const scaleX = width / nominal.width, scaleY = height / nominal.height;
  const columnWidth = markerWidth * scaleX;
  const markerH = markerHeight * scaleY, tabH = tabHeight * scaleY, gap = plaqueGap * scaleY;

  function plaque(x, y, h, color, drawing) {
    const panel = panels.length;
    if (drawing) {
      drawings.add(drawing.code);
      const place = (path) => path.map(([op, ...values]) => [op, ...values.map((value, i) =>
        i % 2 ? y + value * h : x + value * columnWidth)]);
      const outline = place(drawing.outline);
      panels.push([x, y, columnWidth, h, 0, outline]);
      paths.push({ material: 'white', path: outline, depth: 0, panel });
      for (const [material, path] of drawing.layers) paths.push({ material, path: place(path), panel });
      return;
    }
    const radius = Math.min(h, columnWidth) * .07;
    const edge = Math.min(h, columnWidth) * .032;
    const outline = roundedRectangle(x, y, columnWidth, h, radius);
    const inner = roundedRectangle(x + edge, y + edge, columnWidth - 2 * edge, h - 2 * edge, radius - edge);
    panels.push([x, y, columnWidth, h, radius]);
    paths.push({ material: 'white', path: outline, depth: 0, panel },
      { material: color === 'green' ? 'green' : 'black', path: color === 'green' ? inner : [...outline, ...inner], panel });
  }

  function label(value, base, cap, x, maximum, series, color) {
    const matchingContrast = series === 'routes' ? color === 'black' : color === 'white';
    const outlines = center(textPath(lettering, value, cap, 0, .11, series, matchingContrast));
    const [lo, hi] = bounds(outlines);
    const fit = Math.min(1, maximum * columnWidth / (hi - lo || 1));
    paths.push(...outlines.map((path) => ({
      material: color, path: transform(path, fit, x + columnWidth / 2, base), panel: panels.length - 1,
    })));
  }

  function marker(column, x, y) {
    const { green, route } = column;
    const symbol = green ? ({ 1: 'trans1', 16: 'trans16' })[route]
      : Number(route) >= 500 ? 'oval' : route === '3' ? 'crowsnest' : route?.length === 3 ? 'wide' : 'shield';
    plaque(x, y, markerH, green ? 'green' : 'white', routeAssembly.markers[symbol]);
    if (symbol) lettering.add('drawing');
    if (!['trans1', 'trans16', 'crowsnest'].includes(symbol)) {
      const [baseline, cap] = symbol === 'oval' ? [.761, .222] : symbol === 'wide' ? [.713, .266] : [.752, .335];
      label(route, y + markerH * baseline, markerH * cap, x, .62, 'routes', green ? 'white' : 'black');
    }
  }

  function arrowTab(direction, x, y, color) {
    const drawing = routeAssembly.arrows[color][direction];
    plaque(x, y, tabH, color, drawing);
    const arrow = scaledArrows.directions[direction];
    if (!drawing && arrow) {
      const arrowW = columnWidth * .39;
      paths.push({ material: color === 'green' ? 'white' : 'black', panel: panels.length - 1, path: arrow.map(([op, ...values]) =>
        [op, ...values.map((n, i) => i % 2 ? y + tabH * (.16 + n * .68) : x + (columnWidth - arrowW) / 2 + n * arrowW)]) });
    }
  }

  const lowerY = state.upper ? markerH + tabH + gap * 2 : 0;
  if (state.upper) {
    const x = (width - columnWidth) / 2;
    marker(state.upper, x, 0);
    arrowTab(state.upper.arrow, x, markerH + gap, 'white');
  }
  for (const [index, column] of state.columns.entries()) {
    const x = index * (markerWidth + plaqueGap) * scaleX;
    const color = column.green ? 'green' : 'white';
    const directionY = lowerY + markerH + gap;
    const drawing = routeAssembly.directions[color][column.direction];
    marker(column, x, lowerY);
    plaque(x, directionY, tabH, color, drawing);
    if (drawing) lettering.add('drawing');
    else label(column.direction, directionY + tabH * .72, tabH * .44, x, .86, 'small', column.green ? 'white' : 'black');
    arrowTab(column.arrow, x, directionY + tabH + gap, color);
  }
  return { width, height, panelHeight: height, border: 0, radius: 0, paths, panels, drawings: [...drawings],
    photoDerived: true, adaptive: true, thickness };
}

function adaptiveSign(state, lettering) {
  const width = Number(state.panelWidth) || 2000;
  const height = Number(state.panelHeight) || 1000;
  if (state.columns) return drawRouteAssembly(state, width, height, Math.max(.1, Number(state.thickness) || 3), lettering);
  const border = (state.borderRatio || 0) * height;
  const radius = border ? Math.min(height * .055, width * .055) : 0;
  const background = state.background === 'white' ? 'white' : 'green';
  const foreground = background === 'white' ? 'black' : 'white';
  const paths = [{ material: background, path: roundedRectangle(0, 0, width, height, radius), depth: 0 }];
  if (border > 0) paths.push({ material: foreground, path: [
    ...roundedRectangle(0, 0, width, height, radius),
    ...roundedRectangle(border, border, width - border * 2, height - border * 2, Math.max(0, radius - border)),
  ] });
  for (const row of state.legend || []) {
    const distance = row.label?.startsWith('Distance') || /^\d+(?:[.,]\d+)?\s*(?:km|m)$/i.test(row.text);
    const cardinal = /^(NORTH|SOUTH|EAST|WEST|NORD|SUD|EST|OUEST)$/i.test(row.text.trim());
    const series = distance || cardinal ? 'small' : row.label?.startsWith('Destination') ? 'distanceDest' : 'dest';
    const letters = textPath(lettering, row.text, 100, 0, .16, series, background === 'green');
    if (!letters.length) continue;
    const points = letters.flatMap((path) => path.flatMap(([, ...values]) =>
      values.flatMap((x, i) => i % 2 ? [] : [[x, values[i + 1]]])));
    const left = Math.min(...points.map(([x]) => x));
    const top = Math.min(...points.map(([, y]) => y));
    const spanX = Math.max(...points.map(([x]) => x)) - left || 1;
    const spanY = Math.max(...points.map(([, y]) => y)) - top || 1;
    const fit = Math.min(row.width * width / spanX, row.height * height / spanY);
    const x = (row.x + (distance ? row.width : 0)) * width - (distance ? spanX * fit : 0);
    const bottom = (row.y + row.height) * height;
    for (const path of letters) {
      paths.push({ material: foreground, path: path.map(([op, ...values]) => [op, ...values.map((value, i) => i % 2
        ? bottom - (top + spanY - value) * fit
        : x + (value - left) * fit)]) });
    }
  }
  for (const arrow of state.arrows || []) {
    if (arrow.direction === 'none') continue;
    const path = scaledArrows.directions[arrow.direction].map(([op, ...values]) => [op, ...values.map((value, i) => i % 2
      ? (arrow.y + value * arrow.height) * height : (arrow.x + value * arrow.width) * width)]);
    paths.push({ material: foreground, path });
  }
  for (const shield of state.shields || []) {
    if (shield.hidden) continue;
    const x = shield.x * width, y = shield.y * height;
    const w = shield.width * width, h = shield.height * height;
    const outline = catalogue.shield[0];
    const scale = ([op, ...values]) => [op, ...values.map((value, i) => i % 2 ? y + value * h : x + value * w)];
    paths.push({ material: foreground, path: [
      ...outline.map(scale),
      ...transform(outline, .89, .055, .045).map(scale),
    ] });
    const digits = center(textPath(lettering, shield.number, h * .43, y + h * .62, .1, 'routes', background === 'white'));
    for (const path of digits) paths.push({ material: foreground, path: transform(path, 1, x + w / 2) });
  }
  for (const divider of state.dividers || []) {
    paths.push({ material: foreground, path: roundedRectangle(width * .014, divider.y * height,
      width * .972, divider.height * height, 0) });
  }
  return { width, height, panelHeight: height, panelRadius: radius, border, radius, paths, panels: [[0, 0, width, height]],
    photoDerived: true, adaptive: true, thickness: Math.max(.1, Number(state.thickness) || 3) };
}

export function makeSign(state) {
  const lettering = new Set();
  const draw = { adaptive: adaptiveSign, diagram: diagramSign, distance: distanceSign, exitOnly: exitOnlySign, source: sourceDrawing };
  const sign = (draw[state.template] || catalogueSign)(state, lettering);
  const area = sign.panels.reduce((sum, [, , w, h, radius = sign.panelRadius || 0, outline]) => {
    if (!outline) return sum + w * h - (4 - Math.PI) * radius * radius;
    const [rim] = flatten(outline);
    const doubleArea = rim?.reduce((total, [x,y], i) => {
      const [a,b] = rim[(i+1) % rim.length];
      return total + x*b - y*a;
    }, 0);
    return sum + (Math.abs(doubleArea) / 2 || w * h);
  }, 0) / 1e6;
  const construction = signSubstrate(sign, state, area);
  return { ...sign, lettering, construction, thickness: construction.thickness };
}

function distanceSign(state, lettering) {
  const count = Number(state.distanceRows);
  const compact = state.size === 'compact';
  const [height, first] = (compact ? [[610,406], [914,381], [1219,355]]
    : [[914,584], [1219,483], [1829,533]])[count - 1];
  const [cap, unitCap, rowSpacing, border, radius, margin, gap, unitGap, unitWidth] = compact
    ? [203,152,355,25,102,203,305,152,301]
    : [254,203,508,32,127,254,381,203,401];
  const rows = Array.from({ length: count }, (_, i) => {
    const baseline = first + rowSpacing * i;
    return {
      destination: textPath(lettering, state.places[i], cap, baseline, .18, 'distanceDest'),
      number: textPath(lettering, state.distances[i], cap, baseline, .1, 'small'),
      unit: textPath(lettering, state.distances[i] ? 'km' : '', unitCap, baseline, .1, 'small'),
    };
  });
  const span = (paths) => { const [left, right] = bounds(paths); return right - left; };
  const nameWidth = Math.max(...rows.map(({ destination }) => span(destination)));
  const numberWidth = Math.max(...rows.map(({ number }) => span(number)));
  const minimum = Math.ceil(margin * 2 + nameWidth + gap + numberWidth + unitGap + unitWidth);
  const width = Math.max(minimum, Number(state.panelWidth) || 0);
  const paths = [
    { material: 'green', path: roundedRectangle(0, 0, width, height, 0), depth: 0 },
    { material: 'white', path: [...roundedRectangle(0, 0, width, height, radius),
      ...roundedRectangle(border, border, width - border * 2, height - border * 2, radius - border)] },
  ];
  const add = (letters, x, right = false) => {
    const edge = bounds(letters)[Number(right)];
    paths.push(...letters.map((path) => ({ material: 'white', path: transform(path, 1, x - edge) })));
  };
  for (const { destination, number, unit } of rows) {
    add(destination, margin);
    add(number, width - margin - unitWidth - unitGap, true);
    add(unit, width - margin, true);
  }
  return { width, height, panelHeight: height, border, radius, paths, panels: [[0, 0, width, height]],
    drawings: [`IA-4(${'ABC'[count - 1]})`], title: 'Alberta IA-4 Destination Distance Sign',
    widened: Number(state.panelWidth) > 0 && Number(state.panelWidth) < width,
    thickness: Math.max(.1, Number(state.thickness) || 3) };
}

function sourceDrawing(state, lettering) {
  const { artwork, entry, variant } = state;
  const { width, height, outline, routeField } = artwork;
  const palette = { ...materials };
  const paths = [];
  const add = (hex, path, fillRule) => {
    const material = `Catalogue_${hex.slice(1).toUpperCase()}`;
    palette[material] = { name: material, hex };
    paths.push({ material, path, fillRule });
  };
  lettering.add('drawing');
  const replaceNumber = routeField && state.route !== routeField.default;
  const layers = replaceNumber ? artwork.paths.slice(0, -routeField.lastLayers) : artwork.paths;
  layers.forEach(([hex, path, fillRule]) => add(hex, path, fillRule));
  if (replaceNumber) {
    const letters = center(textPath(lettering, state.route, routeField.cap, 0, .1, 'routes'));
    const [left, right] = bounds(letters);
    const scale = Math.min(1, routeField.width / (right - left || 1));
    for (const path of letters) add('#000000', transform(path, scale, width / 2, routeField.baseline));
  }
  return {
    width, height, panelHeight: height, border: 0, radius: 0, paths, materials: palette,
    panels: outline ? [[0, 0, width, height, 0, outline]] : [],
    drawings: [variant.label], title: `${entry.id} ${entry.title}`, source: true,
    thickness: Math.max(.1, Number(state.thickness) || 3),
  };
}

function catalogueSign(state, lettering) {
  const template = templates[state.template];
  const size = template[state.size];
  const compact = state.size === 'compact';
  const exact = catalogue[compact && state.template === 'a3' ? 'a3-compact' : state.template];
  const original = template.standard;
  const cap = compact ? 203 : 254;
  const small = compact ? 152 : 203;
  const unitCap = compact ? 127 : 152;
  const border = compact ? 25 : 32;
  const radius = compact ? 102 : 127;
  const margin = compact ? 203 : 254;
  const graphics = [];
  const add = (paths, material = 'white') => paths.forEach((path) => graphics.push({ path, material }));
  const typeset = (value, height, y, spacing, series) => textPath(lettering, value, height, y, spacing, series);
  const compactSource = compact && state.template !== 'a3';
  const sample = (field, scale, oldY, newY) => {
    lettering.add('drawing');
    return center(exact[field].map((path) => transform(path, compactSource ? scale : 1, 0,
      compactSource ? newY - oldY * scale : 0)));
  };
  function destination(field, index) {
    const value = state[field]?.trim() || '';
    add(value === template.defaults[field]
      ? sample(field, cap / 254, original.rows[index], size.rows[index])
      : center(typeset(value, cap, size.rows[index], 0.23)));
  }

  const marker = size.shield ? routeMarker(state, size.shield, small, lettering) : { width: 0, art: [] };
  if (marker.width) {
    const s = size.shield;
    let shift = -marker.width / 2;
    let directionPaths = [];
    if (state.template === 'a2' && state.direction) {
      const directionY = size.top + s * 0.656;
      directionPaths = state.direction === template.defaults.direction
        ? sample('direction', small / 203, original.top + original.shield * 0.656, directionY)
        : center(typeset(state.direction, small, directionY, 0.16, 'small'));
      const [lo, hi] = bounds(directionPaths);
      const gap = Math.round(s * 0.43);
      shift = -(marker.width + gap + hi - lo) / 2;
      add(directionPaths.map((path) => transform(path, 1, shift + marker.width + gap - lo)));
    }
    for (const { path, material } of marker.art) {
      add([transform(path, 1, shift, size.top)], material);
    }
  } else if (state.template === 'a2' && state.direction) {
    add(center(typeset(state.direction, small, size.top + size.shield * 0.656, 0.16, 'small')));
  }

  destination('destination', 0);
  if (state.template === 'a1') destination('secondary', 1);

  const baseline = size.rows.at(-1);
  if (state.distance === template.defaults.distance && state.unit === template.defaults.unit) {
    add(sample('legend', small / 203, original.rows.at(-1), baseline));
  } else {
    const prefix = sample('prefix', small / 203, original.rows.at(-1), baseline);
    const number = typeset(state.distance, small, baseline, 0.14, 'small');
    const unit = state.distance ? typeset(state.unit, unitCap, baseline, 0.12, 'small') : [];
    const [, prefixEnd] = bounds(prefix);
    const [numberStart, numberEnd] = bounds(number);
    const numberShift = prefixEnd + small * 0.65 - numberStart;
    const [unitStart] = bounds(unit);
    const unitShift = numberEnd + numberShift + small * 0.62 - unitStart;
    add(center([...prefix, ...number.map((path) => transform(path, 1, numberShift)),
      ...unit.map((path) => transform(path, 1, unitShift))]));
  }

  const [left, right] = bounds(graphics.map(({ path }) => path));
  const minimum = Math.ceil(2 * (Math.max(-left, right) + margin));
  const referenceWidth = compactSource ? Math.round(exact.width * cap / 254) : exact.width;
  const requested = Number(state.panelWidth);
  const width = Math.max(minimum, requested || referenceWidth);
  const { height } = size;
  const paths = [
    { material: 'green', path: roundedRectangle(0, 0, width, height, 0), depth: 0 },
    { material: 'white', path: [...roundedRectangle(0, 0, width, height, radius),
      ...roundedRectangle(border, border, width - border * 2, height - border * 2, radius - border)] },
    ...graphics.map(({ material, path }) => ({ material, path: transform(path, 1, width / 2) })),
  ];
  return { width, height, panelHeight: height, border, radius, margin, paths, panels: [[0, 0, width, height]],
    widened: requested > 0 && requested < width,
    thickness: Math.max(0.1, Number(state.thickness) || 3) };
}

function pathData(path) {
  return path.map(([operator, ...values]) => operator + values.map(rounded).join(' ')).join(' ');
}

export function svgBody(sign, outline = false) {
  const palette = sign.materials || materials;
  return sign.paths.map(({ material, path, fillRule = 'evenodd' }) => {
    const stroke = sign.source ? Math.min(4, Math.min(sign.width, sign.height) * .006) : 4;
    const paint = outline ? `fill="none" stroke="#1d3027" stroke-width="${stroke}"` : `fill="${palette[material].hex}"`;
    return `<path d="${pathData(path)}" ${paint} fill-rule="${fillRule}"/>`;
  }).join('');
}

export function svgFile(sign, outline = false) {
  const dims = `${sign.width} ${sign.height}`;
  const title = sign.title?.replace(/[<>&]/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[char])
    || (sign.adaptive ? 'Photo-derived guide sign' : sign.photoDerived ? 'Alberta IF-6 freeway diagrammatic sign' : 'Alberta IA-101 advance junction sign');
  const sources = sign.drawings?.length ? `<desc>Alberta Traffic Sign Catalogue drawings ${sign.drawings.join(', ')}</desc>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${sign.width}mm" height="${sign.height}mm" viewBox="0 0 ${dims}"><title>${title}</title>${sources}${svgBody(sign, outline)}</svg>\n`;
}

function flatten(path) {
  const rings = [];
  let ring;
  for (const [op, ...p] of path) {
    if (op === 'M') {
      ring = [p];
      rings.push(ring);
    } else if (op === 'L') {
      ring.push(p);
    } else if (op === 'C' || op === 'Q') {
      const start = ring.at(-1);
      const polygon = [start, ...p.reduce((all, n, i) => i % 2 ? all : [...all, [n, p[i + 1]]], [])];
      const length = polygon.slice(1).reduce((sum, point, i) =>
        sum + Math.hypot(point[0] - polygon[i][0], point[1] - polygon[i][1]), 0);
      const samples = Math.max(3, Math.min(40, Math.ceil(length / 5)));
      for (let i = 1; i <= samples; i++) {
        const t = i / samples;
        const u = 1 - t;
        ring.push([0, 1].map((axis) => op === 'C'
          ? u ** 3 * start[axis] + 3 * u ** 2 * t * p[axis] + 3 * u * t ** 2 * p[axis + 2] + t ** 3 * p[axis + 4]
          : u ** 2 * start[axis] + 2 * u * t * p[axis] + t ** 2 * p[axis + 2]));
      }
    }
  }
  return rings.map((points) => points.filter(([x, y], i) =>
    !i || Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) > 0.001)
    .filter(([x, y], i, distinct) =>
      i !== distinct.length - 1 || Math.hypot(x - distinct[0][0], y - distinct[0][1]) > 0.001))
    .filter((points) => points.length >= 3);
}

function contains(ring, [x, y]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function clipToArtwork(points, width, height) {
  for (const [axis, edge, sign] of [[0, 0, 1], [0, width, -1], [1, 0, 1], [1, height, -1]]) {
    const result = [];
    for (let i = 0; i < points.length; i++) {
      const current = points[i], previous = points[(i + points.length - 1) % points.length];
      const inside = (current[axis] - edge) * sign >= 0;
      const wasInside = (previous[axis] - edge) * sign >= 0;
      if (inside !== wasInside) {
        const fraction = (edge - previous[axis]) / (current[axis] - previous[axis]);
        result.push(current.map((value, j) => j === axis ? edge : previous[j] + fraction * (value - previous[j])));
      }
      if (inside) result.push(current);
    }
    points = result;
  }
  return points;
}

export function objFiles(sign, basename, settings) {
  const installation = buildInstallation(sign, settings);
  const palette = { ...(sign.materials || materials), ...installationMaterials };
  const obj = [`# ${sign.title || (sign.adaptive ? 'Alberta photo-derived guide sign' : sign.photoDerived ? 'Alberta IF-6 sign' : 'Alberta IA-101 sign')}. Units: metres. X right, Y up, Z front.`, `mtllib ${basename}.mtl`];
  if (sign.drawings?.length) obj.push(`# Alberta Traffic Sign Catalogue drawings ${sign.drawings.join(', ')}`);
  if (installation.profile) obj.push(`# Supports: ${mountingProfiles[installation.profile].pages.map(([code]) => code).join(', ')}`);
  let nextIndex = 1;
  function positions(points) {
    const offset = nextIndex;
    for (const [x, y, z] of points) {
      obj.push(`v ${((x - sign.width / 2) / 1000).toFixed(7)} ${((sign.height / 2 - y) / 1000).toFixed(7)} ${(z / 1000).toFixed(7)}`);
      nextIndex++;
    }
    return offset;
  }
  const vertices = (points, z) => positions(points.map(([x,y]) => [x,y,z]));
  function surface(path, z, fillRule) {
    const rings = flatten(path);
    const winding = rings.map((ring) => Math.sign(ring.reduce((area, [x, y], i) => {
      const [nextX, nextY] = ring[(i + 1) % ring.length];
      return area + x * nextY - y * nextX;
    }, 0)));
    const ancestry = rings.map((points, index) => rings.flatMap((other, j) =>
      j !== index && contains(other, points[0]) ? [j] : []));
    const change = ancestry.map((parents, i) => {
      if (fillRule !== 'nonzero') return parents.length % 2 ? 'hole' : 'fill';
      const outside = parents.reduce((sum, j) => sum + winding[j], 0);
      const inside = outside + winding[i];
      return !outside && inside ? 'fill' : outside && !inside ? 'hole' : 'same';
    });
    rings.forEach((ring, index) => {
      if (change[index] !== 'fill') return;
      const holes = rings.filter((_, j) => change[j] === 'hole' && ancestry[j].includes(index)
        && !ancestry[j].some((parent) => change[parent] === 'fill' && ancestry[parent].includes(index)));
      const holeOffsets = [];
      const points = [...ring];
      for (const hole of holes) {
        holeOffsets.push(points.length);
        points.push(...hole);
      }
      const faces = earcut(points.flat(), holeOffsets);
      const outOfBounds = ([x, y]) => x < -.001 || y < -.001 || x > sign.width + .001 || y > sign.height + .001;
      const clipped = sign.source && points.some(outOfBounds);
      const offset = clipped ? 0 : vertices(points, z);
      for (let i = 0; i < faces.length; i += 3) {
        const a = faces[i], b = faces[i + 1], c = faces[i + 2];
        const [ax, ay] = points[a], [bx, by] = points[b], [cx, cy] = points[c];
        const positive = (bx - ax) * (cy - ay) < (by - ay) * (cx - ax);
        const order = positive ? [a, b, c] : [a, c, b];
        if (!clipped) {
          obj.push(`f ${order.map((index) => index + offset).join(' ')}`);
        } else {
          const triangle = clipToArtwork(order.map((index) => points[index]), sign.width, sign.height);
          if (triangle.length >= 3) {
            const first = vertices(triangle, z);
            for (let j = 1; j + 1 < triangle.length; j++) obj.push(`f ${first} ${first + j} ${first + j + 1}`);
          }
        }
      }
    });
  }
  const backing = sign.construction.name.startsWith('hdo') ? palette.plywood : palette.aluminum;
  obj.push('o Panel_Backing', `usemtl ${backing.name}`);
  for (const [index, [x, y, width, height, radius = sign.panelRadius || 0, outline]] of sign.panels.entries()) {
    const [panel] = flatten(outline || roundedRectangle(x, y, width, height, radius));
    const depth = installation.panelDepths[index] ?? 0;
    const front = vertices(panel, depth);
    const back = vertices(panel, depth - sign.thickness);
    obj.push('f ' + panel.map((_, i) => back + i).join(' '));
    for (let i = 0; i < panel.length; i++) {
      const j = (i + 1) % panel.length;
      obj.push(`f ${front + i} ${front + j} ${back + j} ${back + i}`);
    }
  }
  sign.paths.forEach(({ material, path, depth, fillRule, panel }, index) => {
    obj.push(`g Face_${index}_${material}`, `usemtl ${palette[material].name}`);
    // Separate the design layers by fractions of a millimetre to prevent z-fighting.
    const z = depth ?? (index + 1) * .025;
    surface(path, z + (installation.panelDepths[panel] ?? 0), fillRule);
  });

  for (const [i, part] of installation.parts.entries()) {
    const start = positions(part.vertices);
    obj.push(`o ${part.name}_${i + 1}`, `usemtl ${palette[part.material].name}`);
    for (const face of part.faces) obj.push(`f ${face.map((index) => index + start).join(' ')}`);
  }

  const mtl = Object.values(palette).map(({ name, hex }) => {
    const rgb = hex.slice(1).match(/../g).map((c) => (parseInt(c, 16) / 255).toFixed(6));
    return `newmtl ${name}\nKa 0.12 0.12 0.12\nKd ${rgb.join(' ')}\nKs 0.06 0.06 0.06\nNs 16\nd 1\nillum 2`;
  }).join('\n\n');
  return { obj: obj.join('\n') + '\n', mtl: mtl + '\n', palette, ground: installation.ground };
}

export function objZip(sign, basename, settings) {
  const { obj, mtl } = objFiles(sign, basename, settings);
  return zipSync({ [`${basename}.obj`]: strToU8(obj), [`${basename}.mtl`]: strToU8(mtl) });
}
