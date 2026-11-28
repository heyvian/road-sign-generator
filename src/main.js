import '@fontsource-variable/manrope';
import '@fontsource/archivo-black/latin-400.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './style.css';
import { clearviewSeries, defaultsFor, importClearview, installedClearview, loadFont, makeSign, objZip, routeAssemblyDimensions, svgBody, svgFile, templates } from './sign.js';
import { installationDrawings, mountingProfiles, resolveMount } from './installation.js';

const icons = {
  book: '<path d="M4 19V5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0 0 4h13M8 7h7m-7 4h7"/>',
  grid: '<rect x="3.5" y="3.5" width="6" height="6" rx="1"/><rect x="14.5" y="3.5" width="6" height="6" rx="1"/><rect x="3.5" y="14.5" width="6" height="6" rx="1"/><rect x="14.5" y="14.5" width="6" height="6" rx="1"/>',
  camera: '<path d="M4 6h4l2-3h4l2 3h4a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><circle cx="12" cy="13" r="4"/>',
  check: '<path d="m5 12 4 4 10-10"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  external: '<path d="M13 5h6v6m0-6-9 9m7-1v6H5V7h6"/>',
  ruler: '<path d="m3 16 13-13 5 5L8 21 3 16Zm5-5 2 2m1-5 2 2m1-5 2 2"/>',
  reset: '<path d="M4 11a8 8 0 1 1 2 6m-2-6V5m0 6h6"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14m-7-7v14"/>',
  rotate: '<path d="M5 10a7 7 0 1 1 1 7m-1-7V4m0 6h6"/>',
  fit: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 3 3 4-5 6 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4m-9 4h6m-6 4h6"/>',
  type: '<path d="M4 19 10 5l6 14M6 15h8m2-5h5m-2.5 0v9"/>',
  scan: '<path d="M4 8V4h4m8 0h4v4M4 16v4h4m12-4v4h-4M3 12h18"/>',
  box: '<path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5m-9 5L3 7m9 5v10"/>',
};

function icon(name, size = 18) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

const app = document.querySelector('#app');
const revision = /^[0-9a-f]{40}$/.test(__BUILD_REVISION__) ? __BUILD_REVISION__ : '';
const buildDate = __BUILT_AT__ ? new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium' })
  .format(new Date(__BUILT_AT__)) : '';

function releaseLabel() {
  const commit = revision
    ? `<a href="https://github.com/heyvian/road-sign-generator/commit/${revision}" aria-label="View build commit ${revision.slice(0, 7)}">${revision.slice(0, 7)}</a>`
    : '';
  const built = buildDate ? `<time datetime="${__BUILT_AT__}" title="${__BUILT_AT__}">Built ${buildDate}</time>` : '';
  return `<span class="release-label">v${__APP_VERSION__}${commit ? ` · ${commit}` : ''}${built ? ` · ${built}` : ' · Development'}</span>`;
}

const format = (n) => new Intl.NumberFormat('en-CA', { maximumFractionDigits: 1 }).format(n);
const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sessions = { design: defaultsFor('a1'), photo: defaultsFor('diagram') };
const photo = { image: null, corners: [], candidates: [], candidate: 0, status: '', type: 'auto', result: null, busy: false, view: 'source', token: 0 };
let mode = 'design';
let drawing = 'color';
let zoom = 1;
let showGrid = true;
let showDimensions = true;
let presentation = 'sheet';
const modelSettings = { include: false, profile: 'auto', clearance: '', section: 'light', foundations: false };
let viewer;
let viewerHost;
let viewerFrame;
let currentSign;
let noticeTimer;

const state = () => sessions[mode];
const isDiagram = () => state().template === 'diagram';
const hasSign = () => mode === 'design' || Boolean(photo.result);
const showsSign = () => mode === 'design' || Boolean(photo.result && photo.view === 'reconstruction');
const showsModel = () => presentation === 'model' && showsSign();
const drawingCode = (key) => (['a1', 'a2', 'a3'].includes(key) ? 'IA-101-' : '') + templates[key].code;

function thumbnail(key) {
  const sign = makeSign(defaultsFor(key));
  return `<svg aria-hidden="true" viewBox="0 0 ${sign.width} ${sign.height}" preserveAspectRatio="xMidYMid meet">${svgBody(sign)}</svg>`;
}

function templateList() {
  return `<section class="sidebar panel templates-panel" aria-labelledby="templates-title">
    <div class="panel-heading"><div class="heading-icon">${icon('grid', 16)}</div><div><h2 id="templates-title">Templates</h2><p>Choose a sign layout</p></div></div>
    <div class="template-list">
      ${Object.entries(templates).map(([key, template]) => `<button class="template-card ${state().template === key ? 'selected' : ''}" data-template="${key}" aria-pressed="${state().template === key}">
        <span class="template-thumb">${thumbnail(key)}</span>
        <span class="template-text"><span class="code">${key === 'diagram' ? 'IF-6 · PHOTO STUDY' : drawingCode(key)}</span><strong>${template.title}</strong></span>
        ${state().template === key ? `<span class="template-check">${icon('check', 12)}</span>` : ''}
      </button>`).join('')}
    </div>
    <div class="browse-template"><button class="plain-button full" data-action="catalogue">${icon('book',15)} Browse all signs</button></div>
    ${state().template === 'source' ? `<p class="selected-drawing"><span>${escape(state().entry.id)}</span>${escape(state().entry.title)}</p>` : ''}
  </section>`;
}

function photoPanel() {
  const templatesWithOCR = Object.entries(templates).filter(([key]) => key !== 'distance');
  const types = options([['auto', 'Auto-detect layout'], ['adaptive', 'Follow photo layout'], ['assembly', 'Route-marker assembly'], ...templatesWithOCR.map(([key,t]) => [key, `${drawingCode(key)} · ${t.title}`])], photo.type);
  return `<section class="sidebar panel photo-panel" aria-labelledby="photo-title">
    <div class="panel-heading"><div class="heading-icon">${icon('camera', 17)}</div><div><h2 id="photo-title">Source photo</h2><p>Upload a guide sign image</p></div></div>
    <div class="photo-side">
      <label class="drop-target" id="drop-area" for="photo-file" tabindex="0">
        <span class="upload-icon">${icon(photo.image ? 'image' : 'upload', 22)}</span>
        <strong>${photo.image ? escape(photo.name) : 'Choose a photo'}</strong>
        <span>${photo.image ? 'Click to replace' : 'or drop an image here'}</span>
        <span class="mono media-spec">JPG, PNG, WEBP · 30 MB</span>
      </label>
      <input class="visually-hidden" id="photo-file" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic">
      ${photo.image && photo.candidates.length > 1 ? `<label class="field">Detected selection<span class="select"><select id="photo-panel">${options(photo.candidates.map((_, i) => {
        if (photo.exitOnly && i === 0) return ['0', 'Sign with exit strip'];
        if (photo.assembly && i === 0) return ['0', 'Whole assembly'];
        if (photo.stacked && i === 1) return ['1', 'Lower two stacks'];
        return [String(i), `Panel ${i + 1 - Number(photo.assembly) - Number(photo.stacked) - Number(photo.exitOnly)}`];
      }), String(photo.candidate))}</select>${icon('chevron', 14)}</span></label>` : ''}
      <label class="field">Template match<span class="select"><select id="photo-type">${types}</select>${icon('chevron', 14)}</span></label>
      <button class="plain-button full" data-action="example">${icon('image', 16)} Load Exit 243 example</button>
    </div>
    <div class="photo-steps"><strong>How to reconstruct</strong><ol><li>Upload the original photo.</li><li>Frame the sign or assembly you want.</li><li>Analyze and review the extracted fields.</li></ol></div>
  </section>`;
}

function options(items, current) {
  return items.map(([id, label]) => `<option value="${escape(id)}"${id === current ? ' selected' : ''}>${escape(label)}</option>`).join('');
}

function textField(label, name, props = '') {
  return `<label class="field">${label}<input data-field="${name}" type="text" value="${escape(state()[name])}" ${props}></label>`;
}

function selectField(label, name, items) {
  return `<label class="field">${label}<span class="select"><select data-field="${name}" aria-label="${escape(label)}">${options(items, state()[name] ?? '')}</select>${icon('chevron', 14)}</span></label>`;
}

function numberField(label, name, placeholder, min, max, step = 1) {
  return `<label class="field">${label}<span class="with-unit"><input data-field="${name}" type="number" aria-label="${label}" min="${min}" max="${max}" step="${step}" placeholder="${placeholder}" value="${escape(state()[name])}"><span aria-hidden="true">mm</span></span></label>`;
}

function placementFields(item, group, index) {
  return [['x','Left'], ['y','Top'], ['width','Width'], ['height','Height']].map(([key, label]) =>
    `<label class="field">${label} (%)<input type="number" min="0" max="100" step=".1"
      data-${group}="${index}" data-placement="${key}" value="${(100 * item[key]).toFixed(1)}"></label>`).join('');
}

function assemblySettings() {
  const arrowOptions = [['none','None'],['up','Up'],['down','Down'],['left','Left'],['right','Right'],['up-left','Up left'],['up-right','Up right']];
  const fields = (marker, attrs, title, direction) => `<div class="section-label">${title} marker</div>
    <label class="field">Route number<input ${attrs} data-placement="route" type="text" inputmode="numeric" maxlength="3"
      placeholder="Check route number" value="${escape(marker.route)}"></label>
    ${direction ? `<label class="field">Cardinal direction<input ${attrs} data-placement="direction" type="text" maxlength="6" value="${escape(marker.direction)}"></label>` : ''}
    <label class="field">Arrow<span class="select"><select ${attrs} data-placement="arrow">
      ${options(arrowOptions, marker.arrow)}
    </select>${icon('chevron',14)}</span></label>`;
  const { upper, columns } = state();
  return (upper ? fields(upper, 'data-upper', 'Upper', false) : '')
    + columns.map((column, index) => fields(column, `data-columns="${index}"`, index ? 'Right' : 'Left', true)).join('');
}

function adaptiveSettings() {
  const rows = state().legend || [];
  if (state().columns) return `<div class="field-row">${numberField('Assembly width', 'panelWidth', '912', 100, 18000)}
    ${numberField('Assembly height', 'panelHeight', '', 100, 10000)}</div>${assemblySettings()}`;
  return `<div class="field-row">${numberField('Panel width', 'panelWidth', '2000', 100, 18000)}
    ${numberField('Panel height', 'panelHeight', '1000', 100, 10000)}</div>
    ${selectField('Panel color', 'background', [['green','Green'],['white','White']])}
    <div class="settings-divider"></div>
    <div class="section-label">Recognized legend</div>
    ${rows.map((row, index) => `<details class="advanced">
      <summary>${escape(row.label || `Text ${index + 1}`)} · ${escape(row.text || 'Empty')}${row.confidence < 72 ? ' · check spelling' : ''} ${icon('chevron',14)}</summary>
      <label class="field">${escape(row.label || `Text ${index + 1}`)}<input data-legend="${index}" data-placement="text" type="text" value="${escape(row.text)}" maxlength="72"></label>
      <div class="field-row">${placementFields(row, 'legend', index)}</div>
    </details>`).join('')}
    ${(state().arrows || []).map((arrow, index) => `<details class="advanced">
      <summary>Arrow ${index + 1} · ${escape(arrow.direction)} ${icon('chevron',14)}</summary>
      <label class="field">Direction<span class="select"><select data-arrows="${index}" data-placement="direction">
        ${options([['up','Up'],['down','Down'],['left','Left'],['right','Right'],['up-left','Up left'],['up-right','Up right'],['none','Hide']], arrow.direction)}
      </select>${icon('chevron', 14)}</span></label>
      <div class="field-row">${placementFields(arrow, 'arrows', index)}</div>
    </details>`).join('')}
    ${(state().shields || []).map((shield, index) => `<details class="advanced">
      <summary>Route shield ${index + 1} · ${escape(shield.number || 'check number')} ${icon('chevron',14)}</summary>
      <label class="field">Route number<input data-shields="${index}" data-placement="number" type="text" inputmode="numeric" value="${escape(shield.number)}" maxlength="3"></label>
      <div class="field-row">${placementFields(shield, 'shields', index)}</div>
    </details>`).join('')}
    ${rows.length ? '' : '<p class="side-note">No lettering was read. Check the crop or add a text line below.</p>'}
    <div class="field-row">
      <button type="button" class="plain-button" data-action="add-legend">Add text line</button>
      <button type="button" class="plain-button" data-action="add-arrow">Add arrow</button>
      <button type="button" class="plain-button" data-action="add-shield">Add shield</button>
    </div>`;
}

function configPanel() {
  const key = state().template;
  const diagram = isDiagram();
  const exitOnly = key === 'exitOnly';
  const hasRoute = key !== 'a3' && !exitOnly;
  const hasDirection = key === 'a2' || diagram;
  const directions = [['', 'None'], ...['NORTH', 'SOUTH', 'EAST', 'WEST', 'NORD', 'SUD', 'EST', 'OUEST'].map((s) => [s, s[0] + s.slice(1).toLowerCase()])];
  return `<aside class="panel settings" aria-labelledby="settings-title">
    <div class="panel-heading settings-heading"><div class="heading-icon">${icon('layers', 17)}</div><h2 id="settings-title">Sign settings</h2>${hasSign() ? `<button class="icon-button reset-button" data-action="reset" title="Reset sign settings" aria-label="Reset sign settings">${icon('reset', 17)}</button>` : ''}</div>
    ${hasSign() ? `<div class="settings-content">
      <div class="section-label">Panel</div>
      ${key === 'source' ? productionSettings() : key === 'distance' ? distanceSettings() : key === 'adaptive' ? adaptiveSettings() : `${diagram || exitOnly ? `<div class="field-row">${numberField('Panel width', 'panelWidth', exitOnly ? '4500' : 'Auto', 1000, 18000)}${numberField('Panel height', 'panelHeight', exitOnly ? '2490' : '2000', 400, 5000)}</div>`
        : `${selectField('Roadway size', 'size', [['standard', 'Divided highway / interchange'], ['compact', 'All other roadways']])}${numberField('Panel width', 'panelWidth', 'Auto', 300, 18000)}`}
      <div class="settings-divider"></div>
      <div class="section-label">Sign legend</div>
      ${hasRoute ? `<div class="field-row">
          ${textField('Highway number', 'route', 'list="highways" inputmode="numeric" maxlength="3" placeholder="No shield"')}
          ${selectField('Route marker', 'marker', [['auto','Auto'],['shield','Shield · IB-2'],['oval','Oval · IB-100'],['none','None']])}
        </div>
        ${hasDirection ? selectField('Direction', 'direction', directions) : ''}
        <datalist id="highways">${[1,2,3,4,5,7,8,9,11,13,16,21,22,28,36,40,41,43,63,216,201,592].map((n) => `<option value="${n}"></option>`).join('')}</datalist>` : ''}
      ${textField(diagram ? 'Left destination' : 'Destination', 'destination', 'maxlength="46" autocomplete="off"')}
      ${key === 'a1' ? textField('Second destination', 'secondary', 'maxlength="46" autocomplete="off"') : ''}
      ${diagram ? `${textField('Right destination', 'secondary', 'maxlength="46" autocomplete="off"')}${textField('Additional right line', 'tertiary', 'maxlength="46" autocomplete="off"')}` : ''}
      <div class="field-row distance-row">${textField('Distance', 'distance', 'inputmode="decimal" maxlength="7"')}${selectField('Units', 'unit', [['km', 'km'], ['m', 'm']])}</div>
      ${exitOnly ? `<div class="settings-divider"></div><div class="section-label">Exit strip · IX-50(A)</div>
        <div class="field-row">${selectField('Strip color', 'bandColor', [['amber', 'Photo amber'], ['yellow', 'Catalogue yellow']])}
        <label class="field">Strip height (%)<input type="number" data-field="bandPercent" min="17" max="42" step="1" value="${escape(state().bandPercent)}"></label></div>` : ''}
      ${diagram ? `<div class="field-row">${textField('Exit number', 'exit', 'maxlength="4"')}${selectField('Exit tab side', 'exitSide', [['right','Right'],['left','Left']])}</div>
      ${selectField('Arrow', 'arrow', [
        ['split', 'Photo split'],
        ['official-split', 'IX-20 symmetric'],
        ['official-right', 'IX-20 right fork'],
        ['straight', 'Straight'],
        ['none', 'None'],
      ])}` : ''}`}
      ${key !== 'source' || state().artwork.outline ? `<details class="advanced"><summary>3D panel construction ${icon('chevron',14)}</summary>
        ${selectField('Substrate', 'substrate', [['','Catalogue type'],['aluminum','Flat aluminum · 2 mm'],['hdo13','HDO plywood · 12.7 mm'],['hdo19','HDO plywood · 19.05 mm'],['extruded','Extruded aluminum']])}
        ${numberField('Backing depth', 'thickness', 'From substrate', 0.1, 150, 0.05)}</details>` : ''}
    </div>` : '<p class="settings-empty">Analyze a photo or load the example to edit the sign.</p>'}
    <div class="settings-footer">
      <button type="button" class="plain-button full lettering-button" data-action="lettering">${icon('type',16)} Sign lettering ${icon('right',14)}</button>
      <p id="lettering-summary" class="lettering-summary"></p>
      ${hasSign() ? `<button class="primary full" data-action="exports">${icon('download',17)} Export sign ${icon('chevron',14)}</button>` : ''}
    </div>
  </aside>`;
}

function productionSettings() {
  const { artwork, entry, variant } = state();
  return `<p class="production-title"><strong>${escape(entry.title)}</strong><span>${escape(entry.id)} · ${format(artwork.width)} × ${format(artwork.height)} mm</span></p>
    <label class="field">Drawing variant<span class="select"><select id="source-variant" aria-label="Drawing variant">
      ${options(entry.variants.map((item) => [item.key, item.label]), variant.key)}
    </select>${icon('chevron', 14)}</span></label>
    ${artwork.routeField ? textField('Route number', 'route', 'inputmode="numeric" maxlength="3"') : ''}
    <button class="plain-button full" data-action="catalogue" data-class="${entry.class}">Choose another drawing</button>`;
}

function distanceSettings() {
  const { distanceRows, places, distances } = state();
  return `${selectField('Roadway size', 'size', [['standard', 'Divided highway ≥ 70 km/h'], ['compact', 'All other roadways']])}
    ${numberField('Panel width', 'panelWidth', 'Auto', 300, 18000)}
    <div class="settings-divider"></div>
    <div class="section-label">IA-4 legend</div>
    <label class="field">Destinations<span class="select"><select data-field="distanceRows" aria-label="Destinations">
      ${options([['1','One · Variant A'], ['2','Two · Variant B'], ['3','Three · Variant C']], String(distanceRows))}
    </select>${icon('chevron', 14)}</span></label>
    ${places.slice(0, Number(distanceRows)).map((place, i) => `<div class="field-row distance-row">
      <label class="field">Destination ${i + 1}<input data-distance-row="${i}" data-column="places" maxlength="46" value="${escape(place)}"></label>
      <label class="field">Distance (km)<input data-distance-row="${i}" data-column="distances" inputmode="numeric" maxlength="4" value="${escape(distances[i])}"></label>
    </div>`).join('')}`;
}

function stageMarkup() {
  return `<section class="panel workspace-panel" aria-labelledby="preview-title">
    <div class="toolbar">
      <div class="preview-title"><span id="preview-title">Sign preview</span><span class="live-dot" title="Live preview"></span></div>
      <div class="preview-controls">
        ${mode === 'photo' ? (photo.image || photo.result ?
          `<div class="segmented photo-switch" aria-label="Photo view">
            ${photo.image ? `<button data-action="source" aria-pressed="${photo.view === 'source'}">Source</button>` : ''}
            ${photo.result?.rectified ? `<button data-action="rectified" aria-pressed="${photo.view === 'rectified'}">Rectified</button>` : ''}
            ${photo.result ? `<button data-action="reconstruction" aria-pressed="${photo.view === 'reconstruction'}">Rebuild</button>` : ''}</div>` : '')
          : `${showsModel() ? '' : `<div class="segmented" aria-label="Preview appearance"><button data-action="color" aria-pressed="${drawing === 'color'}">Color</button><button data-action="outline" aria-pressed="${drawing === 'outline'}">Linework</button></div>`}
        <button class="icon-button grid-button ${showGrid ? 'on' : ''}" data-action="grid" aria-pressed="${showGrid}" title="Toggle canvas grid" aria-label="Toggle canvas grid">${icon('grid', 16)}</button>`}
      </div>
    </div>
    <div class="work-area ${showGrid ? 'with-grid' : ''}" id="work-area">
      <div id="artboard"></div>
    </div>
    <div class="art-controls" ${showsSign() ? '' : 'hidden'}>
      <div class="art-modes"><div class="segmented" aria-label="Preview format">
        <button data-action="sheet-view" aria-pressed="${presentation === 'sheet'}">2D</button>
        <button data-action="model-view" aria-pressed="${presentation === 'model'}">3D model</button>
      </div>
      ${showsModel() ? '' : `<button class="plain-button dimension-toggle" aria-label="Dimensions" aria-pressed="${showDimensions}" data-action="dimensions">${icon('ruler', 16)} <span>Dimensions</span></button>`}</div>
      <div class="zoom-controls">
        <button class="icon-button" data-action="zoom-out" aria-label="Zoom out">${icon('minus', 15)}</button>
        ${showsModel() ? '' : `<span id="zoom-value" class="mono">${Math.round(zoom * 100)}%</span>`}
        <button class="icon-button" data-action="zoom-in" aria-label="Zoom in">${icon('plus', 15)}</button>
        <span class="control-rule"></span>
        <button class="icon-button" data-action="fit" aria-label="Fit to canvas" title="Fit to canvas">${icon('fit', 16)}</button>
      </div>
    </div>
    ${showsModel() ? '<div id="model-options" class="model-options"></div>' : ''}
    <div class="specs" id="specs"></div>
    <div class="preview-note" id="preview-note"></div>
  </section>`;
}

function render() {
  closeViewer();
  app.innerHTML = `<header class="site-header">
    <a class="brand" href="./" aria-label="Dr. FixBoi®’s Alberta Sign Studio home">
      <img class="brand-icon" src="${import.meta.env.BASE_URL}fixboi-sign.svg" width="40" height="40" alt="">
      <span><span class="brand-wordmark">Dr. FixBoi<sup>®</sup>’s</span><span class="brand-title">Alberta Sign Studio</span></span>
    </a>
    <div class="header-links">
      <button class="reference-button" data-action="catalogue" aria-label="Sign catalogue">${icon('grid', 16)} <span>Sign catalogue</span></button>
      <button class="reference-button" data-action="references" aria-label="Reference library">${icon('book', 16)} <span>Reference library</span></button>
    </div>
  </header>
  <main class="container">
    <div class="intro"><h1>Road sign generator</h1><p>Build orthographic Alberta signs from catalogue drawings, templates or photos.</p></div>
    <nav class="modes" aria-label="Generator mode">
      <button data-mode="design" aria-current="${mode === 'design' ? 'page' : 'false'}">${icon('grid', 17)} Design mode</button>
      <button data-mode="photo" aria-current="${mode === 'photo' ? 'page' : 'false'}">${icon('camera', 17)} Photo reconstruction</button>
    </nav>
    <div class="workbench">
      ${mode === 'design' ? templateList() : photoPanel()}
      ${stageMarkup()}
      ${configPanel()}
    </div>
    <footer class="site-footer"><span>Dr. FixBoi®’s Alberta Sign Studio</span>${releaseLabel()}</footer>
  </main>
  <dialog id="dialog" aria-labelledby="dialog-title"></dialog><div id="toast" role="status"></div>`;
  updateSign();
}

function dimensions(sign) {
  const panelY = sign.height - sign.panelHeight;
  return `<div class="sign-dims" aria-hidden="true">
    <div class="measure measure-x"><span>${format(sign.width)} mm</span></div>
    <div class="measure measure-y" style="top:${panelY / sign.height * 100}%;height:${sign.panelHeight / sign.height * 100}%"><span>${format(sign.panelHeight)} mm</span></div>
  </div>`;
}

function renderArt(sign) {
  frameDrag = null;
  const area = document.querySelector('#artboard');
  const workArea = document.querySelector('#work-area');
  workArea.classList.toggle('model-stage', showsModel());
  if (showsModel()) return renderModel(area);
  closeViewer();
  if (mode === 'photo' && photo.view === 'source' && photo.image) {
    area.innerHTML = `<div class="photo-stage">
      <div class="photo-frame" id="photo-frame">
        <img src="${escape(photo.image.src)}" alt="Source photo for reconstruction" draggable="false">
        <svg class="selection-outline" viewBox="0 0 1000 1000" preserveAspectRatio="none">
          <line vector-effect="non-scaling-stroke" aria-hidden="true"/>
          <polygon data-frame-control="move" tabindex="0" aria-label="Move selection frame" aria-describedby="frame-help" vector-effect="non-scaling-stroke"/>
        </svg>
        ${Object.entries(frameHandles).map(([edge, label]) => `<button type="button" class="frame-handle ${edge === 'rotate' ? 'rotate-handle' : ''}"
          data-frame-control="${edge}" aria-label="${label}" aria-describedby="frame-help" title="${label}" ${photo.busy ? 'disabled' : ''}>${edge === 'rotate' ? icon('rotate', 15) : ''}</button>`).join('')}
      </div>
      <p id="frame-help" class="frame-help">Drag to move · Pull an edge to resize · Drag the round handle to rotate</p>
      <button class="primary analyze-button" data-action="analyze" ${photo.busy ? 'disabled' : ''}>${icon('scan',17)} ${photo.busy ? 'Analyzing…' : 'Analyze photo'}</button>
    </div>`;
    updateFrameOverlay(area.querySelector('#photo-frame'));
  } else if (mode === 'photo' && photo.view === 'rectified' && photo.result?.rectified) {
    area.innerHTML = `<div class="photo-stage rectified"><img src="${photo.result.rectified}" alt="Perspective-corrected main sign panel"></div>`;
  } else if (mode === 'photo' && !photo.result && !photo.image) {
    area.innerHTML = `<div class="empty-stage"><div>${icon('scan',30)}</div><h3>Reconstruct a sign from a photo</h3><p>Upload a photo to align the sign, read its legend and rebuild an orthographic vector.</p><button class="plain-button" data-action="example">${icon('image',16)} Load Exit 243 example</button></div>`;
  } else {
    const scale = Math.min(Math.max(50, workArea.clientWidth - 110) / sign.width,
      Math.max(50, workArea.clientHeight - 95) / sign.height) * zoom;
    area.innerHTML = `<div class="sign-art ${drawing === 'outline' ? 'outline-art' : ''}" style="width:${sign.width * scale}px;height:${sign.height * scale}px">
      <svg role="img" aria-label="${escape(sign.title || state().destination || 'Road sign')}" viewBox="0 0 ${sign.width} ${sign.height}" xmlns="http://www.w3.org/2000/svg">${svgBody(sign, drawing === 'outline')}</svg>
      ${showDimensions ? dimensions(sign) : ''}
    </div>`;
  }
}

function closeViewer() {
  cancelAnimationFrame(viewerFrame);
  viewer?.dispose();
  viewer = null;
  viewerHost = null;
}

function queueModel() {
  cancelAnimationFrame(viewerFrame);
  if (!viewer) return;
  viewerFrame = requestAnimationFrame(() => {
    try {
      viewer.setSign(currentSign, modelSettings);
      viewer.setGrid(showGrid);
    } catch {
      viewer.dispose();
      viewer = null;
      viewerHost.innerHTML = '<p role="status">The 3D model could not be displayed. OBJ export is available.</p>';
    }
  });
}

async function renderModel(area) {
  if (viewerHost) return queueModel();
  area.innerHTML = '<div class="model-host"><p role="status">Loading 3D model…</p></div>';
  const host = area.firstElementChild;
  viewerHost = host;
  try {
    const { createViewer } = await import('./viewer.js');
    if (!host.isConnected || viewerHost !== host) return;
    viewer = createViewer(host);
    queueModel();
  } catch {
    if (viewerHost !== host) return;
    host.innerHTML = '<p role="status">The 3D viewer needs WebGL. OBJ export is available.</p>';
  }
}

function supportSettings(sign) {
  if (!sign.panels.length) return '<p class="model-source">This drawing is a planar symbol.</p>';
  const key = resolveMount(sign, modelSettings.profile);
  const profile = mountingProfiles[key];
  return `<label class="model-toggle"><input type="checkbox" data-model-option="include" ${modelSettings.include ? 'checked' : ''}> Include structure and attachments</label>
    ${modelSettings.include ? `<div class="model-fields">
      <label class="field">Support type<select data-model-option="profile" aria-label="Support type">
        ${options([['auto',`Auto · ${mountingProfiles[resolveMount(sign)].title}`], ...Object.entries(mountingProfiles).map(([id, option]) => [id, option.title])], modelSettings.profile)}
      </select></label>
      ${key !== 'overhead' ? `<label class="field">Clearance below sign (mm)<input data-model-option="clearance" type="number"
        min="500" max="5000" step="1" placeholder="${key === 'steel' ? '2200' : '2000'}" value="${escape(modelSettings.clearance)}"></label>` : ''}
      ${key === 'steel' ? `<label class="field">Steel section<select data-model-option="section" aria-label="Steel section">
        ${options([['light','W150 × 14'],['heavy','W200 × 27']], modelSettings.section)}</select></label>` : ''}
    </div>
    ${key !== 'overhead' ? `<label class="model-toggle"><input type="checkbox" data-model-option="foundations" ${modelSettings.foundations ? 'checked' : ''}> Include below-grade components</label>` : ''}
    <p class="model-source">${profile.detail} ${profile.pages.map(([code, page]) =>
      `<a href="${installationDrawings}#page=${page}" target="_blank" rel="noopener">${code}</a>`).join(' · ')}</p>` : ''}`;
}

function updateModelOptions() {
  const panel = document.querySelector('#model-options');
  if (panel) panel.innerHTML = `<div class="model-orientation"><div class="segmented" aria-label="3D camera view">
    <button data-action="orbit-model">Orbit</button><button data-action="front-model">Front</button><button data-action="rear-model">Back</button>
  </div><span class="model-source">Drag to orbit · Scroll to zoom</span></div>${supportSettings(currentSign)}`;
}

function updateSign() {
  currentSign = makeSign(state());
  renderArt(currentSign);
  updateModelOptions();
  const { width, panelHeight, border, radius, photoDerived, widened, fitted } = currentSign;
  const singleArtwork = state().template === 'source';
  const metrics = singleArtwork
    ? [['WIDTH', width], ['HEIGHT', panelHeight]]
    : state().columns
    ? [['ASSEMBLY WIDTH', width], ['ASSEMBLY HEIGHT', panelHeight]]
    : [['PANEL WIDTH', width], ['PANEL HEIGHT', panelHeight], ['BORDER', border], ['CORNER RADIUS', radius]];
  document.querySelector('#specs').classList.toggle('assembly-specs', singleArtwork || Boolean(state().columns));
  document.querySelector('#specs').innerHTML = showsSign() ? metrics.map(([label, size]) =>
    `<div class="spec"><span>${label}</span><strong>${format(size)} <small>mm</small></strong></div>`).join('') : '';
  const note = mode === 'photo' && photo.status ? photo.status
    : widened ? 'Panel width increased to fit the artwork and preserve side clearance.'
    : fitted ? 'Long lettering was reduced to fit the photo-derived layout.'
    : photoDerived ? 'IF-6 photo study · panel size and spacing are estimated.'
    : singleArtwork ? 'Government of Alberta catalogue artwork · dimensions in millimetres.'
    : state().template === 'exitOnly' ? 'IF-1(C) layout with IX-50(A) vectors · proportions based on the Memorial Dr photo. Default dimensions are estimated.'
    : state().template === 'distance' ? 'IA-4 catalogue layout · dimensions in millimetres.'
    : 'IA-101 catalogue geometry · dimensions in millimetres.';
  const previewNote = document.querySelector('#preview-note');
  previewNote.hidden = !showsSign() && !photo.status;
  previewNote.innerHTML = `<span>${icon('info',14)} <span>${escape(note)}</span></span>
    ${mode === 'photo' && showsSign() && !showsModel() ? `<div class="segmented" aria-label="Rebuild appearance"><button data-action="color" aria-pressed="${drawing === 'color'}">Color</button><button data-action="outline" aria-pressed="${drawing === 'outline'}">Linework</button></div>` : ''}`;
  document.querySelector('#lettering-summary').textContent = hasSign() ? letteringSummary(currentSign) : fontStatus();
  const zoomLabel = document.querySelector('#zoom-value');
  if (zoomLabel) zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
}

function dialog(title, body) {
  const element = document.querySelector('#dialog');
  element.classList.toggle('catalogue-modal', title === 'Sign catalogue');
  element.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">${title}</h2><button class="icon-button" data-action="close-dialog" aria-label="Close">${icon('close',20)}</button></div>${body}`;
  element.showModal();
}

function fontStatus() {
  const series = installedClearview();
  return series.length ? `Loaded ClearviewHwy ${series.join(', ')}.` : 'Load ClearviewHwy to typeset editable legends.';
}

function letteringSummary({ lettering }) {
  const faces = Object.entries(clearviewSeries).filter(([role]) => lettering.has(role)).map(([, face]) => face);
  const sources = [
    lettering.has('drawing') && 'Alberta drawing outlines',
    faces.length && `ClearviewHwy ${faces.join(', ')}`,
    lettering.has('pdf') && 'PDF glyphs',
    lettering.has('barlow') && 'Barlow substitute',
  ].filter(Boolean);
  return [
    sources.length ? `${sources.join(' · ')}.` : '',
    lettering.has('pdf') || lettering.has('barlow') ? 'Substitute spacing is estimated.' : '',
    lettering.has('alternateSpacing') ? 'An alternate Clearview spacing series is in use.' : '',
    lettering.has('missing') ? 'Some characters have no available glyph.' : '',
  ].filter(Boolean).join(' ') || 'No lettering on this sign.';
}

async function loadClearviewFiles(input) {
  const files = Array.from(input.files);
  const errors = [];
  for (const file of files) {
    try {
      await importClearview(file);
    } catch (error) {
      errors.push(error.message);
    }
  }
  const status = document.querySelector('#clearview-status');
  if (status) status.textContent = [fontStatus(), ...new Set(errors)].join(' ');
  if (errors.length < files.length) {
    const diagramPreview = document.querySelector('[data-template="diagram"] .template-thumb');
    if (diagramPreview) diagramPreview.innerHTML = thumbnail('diagram');
    updateSign();
  }
  input.value = '';
}

function referenceDialog() {
  const catalogueLinks = [
    ['IA', 'Direction and distance', 'guide-signs-direction-and-distance-class-ia'],
    ['IB', 'Route markers, tabs and trailblazers', 'route-markers-and-trailblazers-class-ib'],
    ['IF', 'Freeway guide signs', 'freeway-guide-signs-class-if'],
    ['IX', 'Arrows and symbols', 'arrows-and-symbols-class-ix'],
  ];
  dialog('Reference library', `<button class="dialog-option" data-action="catalogue"><span>${icon('grid',20)}</span><div><strong>Browse the catalogue in Sign Studio</strong><small>Search drawings, variants and specifications</small></div>${icon('right',16)}</button>
    <a class="dialog-option" href="https://www.alberta.ca/traffic-sign-catalogue" target="_blank" rel="noopener"><span>${icon('book',20)}</span><div><strong>Full Alberta Traffic Sign Catalogue</strong><small>All sign classes, PDFs and scaled drawing downloads</small></div>${icon('external',16)}</a>
    <ul class="catalogue-links">${catalogueLinks.map(([code, title, slug]) => `<li><a href="https://open.alberta.ca/publications/traffic-sign-catalogue-${slug}" target="_blank" rel="noopener"><span>${code}</span> ${title} ${icon('external',14)}</a></li>`).join('')}</ul>
    <a class="dialog-option" href="https://open.alberta.ca/dataset/6cc3ee8b-8df6-4e7e-8746-e2879519f4b7/resource/fbd3f796-6baa-4050-acfd-d3263c2f73fb/download/class-ib-scaled-drawings.zip"><span>${icon('download',20)}</span><div><strong>Class IB scaled drawings</strong><small>Production PDFs and SVGs · ZIP</small></div>${icon('download',16)}</a>
    <a class="dialog-option" href="https://open.alberta.ca/publications/highway-guide-and-information-sign-manual" target="_blank" rel="noopener"><span>${icon('book',20)}</span><div><strong>Complete Highway Guide and Information Sign Manual</strong><small>See §A4.4 for route marker assemblies</small></div>${icon('external',16)}</a>
    <a class="dialog-option" href="${installationDrawings}" target="_blank" rel="noopener"><span>${icon('book',20)}</span><div><strong>Typical Signage Drawings</strong><small>Posts, bases, stiffeners and attachment details</small></div>${icon('external',16)}</a>
    <a class="dialog-option" href="${import.meta.env.BASE_URL}ia-101.pdf" target="_blank" rel="noopener"><span>${icon('file',20)}</span><div><strong>IA-101 Advance Junction Sign</strong><small>Traffic Sign Catalogue · January 2026</small></div>${icon('external',16)}</a>
    <a class="dialog-option" href="${import.meta.env.BASE_URL}alberta-guide-excerpts.pdf" target="_blank" rel="noopener"><span>${icon('file',20)}</span><div><strong>Guide manual excerpts</strong><small>Lettering, arrows, shields and IF-6 · September 2026</small></div>${icon('external',16)}</a>`);
}

function openDesign(settings) {
  mode = 'design';
  sessions.design = settings;
  zoom = 1;
  render();
}

async function openCatalogue(initialClass) {
  dialog('Sign catalogue', '<div id="catalogue-browser"><p role="status">Loading the sign catalogue…</p></div>');
  const body = document.querySelector('#catalogue-browser');
  try {
    const { showCatalogue } = await import('./catalogue-library.js');
    await showCatalogue(body, {
      templates, initialClass,
      chooseTemplate: (key) => openDesign(defaultsFor(key)),
      chooseDrawing: (entry, variant, artwork) => openDesign({
        ...defaultsFor('source'), entry, variant, artwork, route: artwork.routeField?.default || '',
      }),
    });
  } catch (error) {
    body.textContent = error.message;
  }
}

async function changeDrawingVariant(input) {
  const current = state();
  const variant = current.entry.variants.find((item) => item.key === input.value);
  input.disabled = true;
  try {
    const { loadArtwork } = await import('./catalogue-library.js');
    const artwork = await loadArtwork(current.entry, variant);
    if (state() !== current || !input.isConnected) return;
    current.variant = variant;
    current.route = artwork.routeField ? (current.artwork.routeField ? current.route : artwork.routeField.default) : '';
    current.artwork = artwork;
    render();
    document.querySelector('#source-variant').focus();
  } catch (error) {
    input.value = current.variant.key;
    input.disabled = false;
    toast(error.message);
  }
}

function letteringDialog() {
  dialog('Sign lettering', `<p class="dialog-intro">Catalogue examples use the outlines from Alberta’s drawings. Editable legends use the matching ClearviewHwy face when loaded.</p>
    <dl class="face-list">
      <dt>5-W</dt><dd>Destinations and street names</dd>
      <dt>5-W-R</dt><dd>Destinations on distance boards</dd>
      <dt>4-W</dt><dd>Directions, distances and exit numbers</dd>
      <dt>3-B</dt><dd>Dark route numerals</dd>
    </dl>
    <label class="field font-picker">Import licensed ClearviewHwy files
      <input id="clearview-file" type="file" accept=".otf,.ttf,.woff,.zip" multiple aria-describedby="clearview-status clearview-help">
    </label>
    <p id="clearview-status" class="lettering-summary" aria-live="polite">${fontStatus()}</p>
    <p id="clearview-help" class="dialog-intro">Choose OTF, TTF, WOFF or a ZIP. Fonts stay in this tab until you reload.</p>
    <a class="dialog-option" href="https://www.clearviewhwy.com/home/clearview-type-system-display/" target="_blank" rel="noopener"><span>${icon('book',20)}</span><div><strong>ClearviewHwy font licensing</strong><small>Terminal Design</small></div>${icon('external',16)}</a>`);
}

function exportsDialog() {
  if (mode === 'photo' && !photo.result) {
    toast('Analyze a photo or load the Exit 243 example before exporting.');
    return;
  }
  const description = currentSign.source && !currentSign.panels.length ? 'symbol artwork' : state().columns ? 'overall assembly' : 'main panel';
  const support = currentSign.panels.length ? mountingProfiles[resolveMount(currentSign, modelSettings.profile)].title : '';
  dialog('Export sign', `<p class="dialog-intro">${format(currentSign.width)} × ${format(currentSign.panelHeight)} mm ${description}</p>
    <p class="dialog-intro">${escape(letteringSummary(currentSign))}</p>
    ${currentSign.drawings?.length ? `<p class="dialog-intro">Catalogue drawings used · ${escape(currentSign.drawings.join(', '))}</p>` : ''}
    <button class="dialog-option" data-action="export-svg"><span>${icon('file',20)}</span><div><strong>Color SVG</strong><small>Editable, filled vector paths in millimetres</small></div>${icon('download',16)}</button>
    <button class="dialog-option" data-action="export-linework"><span>${icon('layers',20)}</span><div><strong>Linework SVG</strong><small>Orthographic outlines with no fills</small></div>${icon('download',16)}</button>
    ${support ? `<label class="model-toggle export-mount"><input id="export-include-mount" type="checkbox"
      ${modelSettings.include ? 'checked' : ''}> Include structure and attachments in OBJ</label>
      <p class="model-source">${escape(support)}</p>` : ''}
    <button class="dialog-option" data-action="export-obj"><span>${icon('box',20)}</span><div><strong>OBJ + MTL</strong><small>ZIP containing metre-scale mesh and material files</small></div>${icon('download',16)}</button>`);
}

function download(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  document.querySelector('#dialog').close();
  toast('Export downloaded.');
}

function toast(message) {
  const el = document.querySelector('#toast');
  el.textContent = message;
  el.classList.add('visible');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => el.classList.remove('visible'), 4000);
}

async function loadPhoto(file) {
  if (photo.busy) return;
  const token = ++photo.token;
  try {
    const engine = await import('./photo.js');
    const image = await engine.readPhoto(file);
    if (token !== photo.token) return URL.revokeObjectURL(image.src);
    if (photo.image) URL.revokeObjectURL(photo.image.src);
    const target = engine.findPanel(image);
    Object.assign(photo, { image, corners: target.corners.slice(), candidates: target.candidates, assembly: Boolean(target.assembly), stacked: Boolean(target.stacked), exitOnly: Boolean(target.exitOnly), candidate: 0, name: file.name, result: null, view: 'source',
      status: target.exitOnly ? 'Sign and exit strip detected. Keep both inside the frame.'
        : target.assembly ? 'Route marker assembly detected. Adjust the frame to choose the plaques.'
        : target.automatic ? 'Panel detected. Adjust the frame to select the sign.'
        : 'Frame the main sign face. Leave separate exit tabs outside the frame.' });
    if (mode === 'photo') render();
  } catch (error) {
    if (token === photo.token && mode === 'photo') toast(error.message);
  }
}

function rebuildSettings({ template, values, aspect }) {
  const base = { ...defaultsFor(template), ...values };
  const height = template === 'adaptive' ? 1000 : template === 'diagram' ? 2000 : templates[template].standard.height;
  base.panelWidth = String(Math.round(height * aspect / 10) * 10);
  if (template !== 'adaptive') return base;
  base.panelHeight = String(height);
  if (values.columns) {
    const dimensions = routeAssemblyDimensions(values.upper);
    base.panelWidth = String(dimensions.width);
    base.panelHeight = String(dimensions.height);
    base.columns = values.columns.map((column) => ({ ...column }));
    if (values.upper) base.upper = { ...values.upper };
  }
  base.legend = values.legend.map((row) => ({ ...row }));
  base.arrows = values.arrows.map((arrow) => ({ ...arrow }));
  base.shields = values.shields.map((shield) => ({ ...shield }));
  return base;
}

async function analyze() {
  if (!photo.image || photo.busy) return;
  photo.busy = true;
  updateSign();
  try {
    const engine = await import('./photo.js');
    photo.result = await engine.analyzePhoto(photo.image, photo.corners, photo.type, (status) => {
      photo.status = status;
      if (mode === 'photo') updateSign();
    });
    const { template, values, confidences } = photo.result;
    sessions.photo = rebuildSettings(photo.result);
    const review = Object.keys(confidences).filter((key) => !values[key] || confidences[key] < 72).map((key) =>
      ({ route: 'highway number', secondary: 'right/second destination', tertiary: 'additional right line', exit: 'exit number' })[key] || key);
    photo.status = template === 'adaptive'
      ? values.columns ? 'Class IB route assembly · standard-size plaques. Verify the legends and installed dimensions.'
        : 'Photo layout · compare the text and symbols with the source. Panel size is estimated.'
      : template === 'exitOnly'
      ? `IF-1(C) layout · IX-50(A) strip. ${review.length ? `Review OCR: ${review.join(', ')}. ` : ''}Panel size is estimated.`
      : review.length
      ? `Review OCR: ${review.join(', ')}. Width is estimated from the photo.`
      : 'Review the recognized legend and estimated width before exporting.';
    photo.view = 'reconstruction';
    zoom = 1;
  } catch (error) {
    photo.status = typeof error === 'string' ? error : error.message || 'Photo analysis failed.';
  } finally {
    photo.busy = false;
    if (mode === 'photo') render();
  }
}

function loadExample() {
  if (photo.busy) return;
  photo.token++;
  if (photo.image) URL.revokeObjectURL(photo.image.src);
  Object.assign(photo, { image: null, result: {}, view: 'reconstruction',
    status: 'Exit 243 · recreated from the reference photo. The panel scale is estimated.' });
  sessions.photo = defaultsFor('diagram');
  zoom = 1;
  render();
}

app.addEventListener('click', (event) => {
  const button = event.target.closest('[data-mode], [data-template], [data-action]');
  if (!button) return;
  if (button.dataset.mode) {
    mode = button.dataset.mode;
    zoom = 1;
    render();
    return;
  }
  if (button.dataset.template) {
    if (button.dataset.template !== state().template) { sessions[mode] = defaultsFor(button.dataset.template); zoom = 1; render(); }
    return;
  }
  const action = button.dataset.action;
  if (action === 'sheet-view' || action === 'model-view') {
    presentation = action === 'model-view' ? 'model' : 'sheet';
    render();
    document.querySelector(`[data-action="${action}"]`)?.focus();
    return;
  }
  if (action === 'orbit-model' || action === 'front-model' || action === 'rear-model') {
    viewer?.reset(action === 'orbit-model' ? 'model' : action.split('-')[0]);
    return;
  }
  if (action === 'references') return referenceDialog();
  if (action === 'catalogue') return openCatalogue(button.dataset.class);
  if (action === 'lettering') return letteringDialog();
  if (action === 'exports') return exportsDialog();
  if (action === 'close-dialog') return document.querySelector('#dialog').close();
  if (action === 'analyze') return analyze();
  if (action === 'example') return loadExample();
  if (action.startsWith('export-')) {
    const suffix = state().template === 'source' ? state().variant.key
      : state().template === 'adaptive' ? 'photo-sign' : state().template === 'exitOnly' ? 'IF-1-C' : drawingCode(state().template);
    const name = `alberta-${suffix}`;
    if (action === 'export-obj') return download(objZip(currentSign, name, modelSettings), name + '.zip', 'application/zip');
    const outline = action === 'export-linework';
    return download(svgFile(currentSign, outline), name + (outline ? '-linework.svg' : '.svg'), 'image/svg+xml');
  }
  if (action === 'zoom-in' || action === 'zoom-out' || action === 'fit') {
    if (showsModel()) {
      if (action === 'fit') viewer?.reset();
      else viewer?.zoom(action === 'zoom-in' ? 1.2 : 1 / 1.2);
      return;
    }
    zoom = action === 'fit' ? 1 : Math.max(0.5, Math.min(2.5, zoom + (action === 'zoom-in' ? 0.15 : -0.15)));
    return updateSign();
  }
  if (action === 'color' || action === 'outline') drawing = action;
  if (action === 'grid') {
    showGrid = !showGrid;
    if (showsModel()) {
      button.classList.toggle('on', showGrid);
      button.setAttribute('aria-pressed', String(showGrid));
      viewer?.setGrid(showGrid);
      return;
    }
  }
  if (action === 'dimensions') showDimensions = !showDimensions;
  if (['add-legend','add-arrow','add-shield'].includes(action)) {
    const text = action === 'add-legend';
    const group = text ? 'legend' : action === 'add-arrow' ? 'arrows' : 'shields';
    const item = text ? { text: '', x: .08, y: .48, width: .84, height: .085, confidence: 100 }
      : group === 'arrows' ? { direction: 'right', x: .05, y: .42, width: .12, height: .16 }
      : { number: '', x: .43, y: .13, width: .14, height: .30 };
    state()[group].push(item);
    render();
    const fields = document.querySelectorAll(`[data-${group}="${state()[group].length - 1}"]`);
    fields[0]?.closest('details')?.setAttribute('open', '');
    fields[0]?.focus();
    return;
  }
  if (action === 'reset') {
    sessions[mode] = state().template === 'source' ? { ...state(), route: state().artwork.routeField?.default || '', thickness: '', substrate: '' }
      : mode === 'photo' && ['adaptive', 'exitOnly'].includes(state().template) && photo.result.template
      ? rebuildSettings(photo.result) : defaultsFor(state().template);
    if (mode === 'photo' && photo.result?.template) photo.status = 'Reconstruction settings restored.';
  }
  if (action === 'source' || action === 'rectified' || action === 'reconstruction') photo.view = action;
  render();
});

app.addEventListener('change', (event) => {
  const input = event.target;
  if (input.id === 'export-include-mount') {
    modelSettings.include = input.checked;
    updateModelOptions();
    queueModel();
    return;
  }
  const setting = input.dataset.modelOption;
  if (setting) {
    if (setting === 'clearance' && input.value) {
      input.value = String(Math.round(Math.max(500, Math.min(5000, Number(input.value)))));
    }
    modelSettings[setting] = input.type === 'checkbox' ? input.checked : input.value;
    if (setting === 'include' || setting === 'profile') {
      updateModelOptions();
      document.querySelector(`[data-model-option="${setting}"]`)?.focus();
    }
    queueModel();
    return;
  }
  if (input.id === 'source-variant') return changeDrawingVariant(input);
  if (input.id === 'clearview-file') return loadClearviewFiles(input);
  if (input.id === 'photo-file') {
    if (input.files[0]) loadPhoto(input.files[0]);
  }
  if (input.id === 'photo-type') photo.type = input.value;
  if (input.id === 'photo-panel' && !photo.busy) {
    photo.candidate = Number(input.value);
    photo.corners = photo.candidates[photo.candidate].slice();
    photo.result = null;
    sessions.photo = defaultsFor('diagram');
    photo.view = 'source';
    photo.status = 'Adjust the frame to select the panel, then analyze it.';
    render();
  }
  if (input.matches('[data-field][type=number]') && input.value && !input.validity.valid) {
    const bounded = Math.min(Number(input.max), Math.max(Number(input.min), Number(input.value)));
    input.value = String(input.step === '1' ? Math.round(bounded) : Math.round(bounded * 10) / 10);
    state()[input.dataset.field] = input.value;
    updateSign();
  }
});

app.addEventListener('input', (event) => {
  const input = event.target;
  if (input.dataset.distanceRow !== undefined) {
    const column = input.dataset.column;
    if (column === 'distances') input.value = input.value.replace(/\D/g, '').slice(0, 4);
    state()[column][Number(input.dataset.distanceRow)] = input.value;
    return updateSign();
  }
  const field = input.dataset.field;
  const group = ['legend', 'arrows', 'shields', 'columns', 'upper'].find((name) => input.dataset[name] !== undefined);
  if (group) {
    const key = input.dataset.placement;
    if (input.type === 'number' && (!input.value || !input.validity.valid)) return;
    const item = group === 'upper' ? state().upper : state()[group][Number(input.dataset[group])];
    if (key === 'number' || key === 'route') input.value = input.value.replace(/\D/g, '').slice(0, 3);
    if (key === 'direction') input.value = input.value.toUpperCase();
    item[key] = input.type === 'number' ? Number(input.value) / 100 : input.value;
    if (input.closest('details') && ['text','direction','number'].includes(key)) {
      const summary = input.closest('details').querySelector('summary');
      summary.firstChild.textContent = group === 'legend'
        ? `${item.label || `Text ${Number(input.dataset[group]) + 1}`} · ${item.text || 'Empty'} `
        : group === 'arrows' ? `Arrow ${Number(input.dataset[group]) + 1} · ${item.direction} `
        : `Route shield ${Number(input.dataset[group]) + 1} · ${item.number || 'check number'} `;
    }
    return updateSign();
  }
  if (!field) return;
  if (input.type === 'number' && input.value && !input.validity.valid) return;
  if (field === 'route') input.value = input.value.replace(/\D/g, '').slice(0, 3);
  if (field === 'exit') input.value = input.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 4);
  if (field === 'distance') input.value = input.value.replace(/,/g,'.').replace(/[^\d.]/g,'').replace(/(\..*)\./g, '$1');
  state()[field] = input.value;
  if (field === 'distanceRows') return render();
  updateSign();
});

app.addEventListener('dragover', (event) => {
  const target = event.target.closest('#drop-area');
  if (!target) return;
  event.preventDefault();
  target.classList.add('drag-over');
});
app.addEventListener('dragleave', (event) => event.target.closest('#drop-area')?.classList.remove('drag-over'));
app.addEventListener('drop', (event) => {
  const target = event.target.closest('#drop-area');
  if (!target) return;
  event.preventDefault();
  target.classList.remove('drag-over');
  if (event.dataTransfer.files[0]) loadPhoto(event.dataTransfer.files[0]);
});

const frameHandles = {
  top: 'Resize height from top', bottom: 'Resize height from bottom',
  left: 'Resize width from left', right: 'Resize width from right', rotate: 'Rotate selection frame',
};
const midpoint = ([x, y], [a, b]) => [(x + a) / 2, (y + b) / 2];
let frameDrag;

function updateFrameOverlay(frame) {
  const [tl, tr, br, bl] = photo.corners;
  const top = midpoint(tl, tr), bottom = midpoint(bl, br);
  const out = [top[0] - bottom[0], top[1] - bottom[1]];
  const ratio = photo.image.naturalWidth / photo.image.naturalHeight;
  const offset = .085 / (Math.hypot(out[0] * ratio, out[1]) || 1);
  const rotate = top.map((value, i) => value + out[i] * offset);
  const positions = { top, bottom, left: midpoint(tl, bl), right: midpoint(tr, br), rotate };
  frame.querySelector('polygon').setAttribute('points', photo.corners.map(([x,y]) => `${x * 1000},${y * 1000}`).join(' '));
  const stem = frame.querySelector('line');
  for (const [key, value] of Object.entries({ x1: top[0], y1: top[1], x2: rotate[0], y2: rotate[1] })) {
    stem.setAttribute(key, value * 1000);
  }
  for (const [edge, [x, y]] of Object.entries(positions)) {
    const control = frame.querySelector(`[data-frame-control="${edge}"]`);
    control.style.left = `${x * 100}%`;
    control.style.top = `${y * 100}%`;
  }
}

function frameGeometry(frame) {
  const { width, height, left, top } = frame.getBoundingClientRect();
  const points = photo.corners.map(([x, y]) => [x * width, y * height]);
  const [tl, tr, br, bl] = points;
  const center = midpoint(midpoint(tl, br), midpoint(tr, bl));
  const [xa, ya] = midpoint(tl, bl), [xb, yb] = midpoint(tr, br);
  const length = Math.hypot(xb - xa, yb - ya);
  const axis = length ? [(xb - xa) / length, (yb - ya) / length] : [1, 0];
  return { width, height, left, top, points, center, axis };
}

function transformFrame(frame, model, control, dx, dy, angle = 0) {
  const { width, height, points, center: [cx, cy], axis: [ux, uy] } = model;
  let proposed;
  if (control === 'move') {
    const xs = points.map(([x]) => x), ys = points.map(([,y]) => y);
    const moveX = Math.max(-Math.min(...xs), Math.min(width - Math.max(...xs), dx));
    const moveY = Math.max(-Math.min(...ys), Math.min(height - Math.max(...ys), dy));
    proposed = points.map(([x,y]) => [x + moveX, y + moveY]);
  } else if (control === 'rotate') {
    const c = Math.cos(angle), s = Math.sin(angle);
    proposed = points.map(([x,y]) => [cx + (x-cx)*c - (y-cy)*s, cy + (x-cx)*s + (y-cy)*c]);
  } else {
    const horizontal = control === 'left' || control === 'right';
    const [ax, ay] = horizontal ? [ux, uy] : [-uy, ux];
    const sign = control === 'left' || control === 'top' ? -1 : 1;
    const project = ([x,y]) => sign * (x * ax + y * ay);
    const projections = points.map(project);
    const anchor = Math.min(...projections);
    const span = Math.max(...projections) - anchor;
    if (!span) return;
    const delta = Math.max(18 - span, sign * (dx * ax + dy * ay));
    proposed = points.map(([x,y]) => {
      const adjustment = sign * delta * (project([x,y]) - anchor) / span;
      return [x + ax * adjustment, y + ay * adjustment];
    });
  }
  if (proposed.some(([x,y]) => x < -.01 || y < -.01 || x > width + .01 || y > height + .01)) return;
  photo.corners = proposed.map(([x,y]) => [Math.max(0, Math.min(1, x/width)), Math.max(0, Math.min(1, y/height))]);
  updateFrameOverlay(frame);
}

app.addEventListener('pointerdown', (event) => {
  const control = event.target.closest('[data-frame-control]');
  if (!control || photo.busy || frameDrag || event.button !== 0) return;
  const frame = control.closest('#photo-frame');
  const geometry = frameGeometry(frame);
  if (!geometry.width || !geometry.height) return;
  frameDrag = { frame, control: control.dataset.frameControl, geometry, id: event.pointerId,
    x: event.clientX, y: event.clientY };
  control.setPointerCapture(event.pointerId);
});

app.addEventListener('pointermove', (event) => {
  if (frameDrag?.id !== event.pointerId || photo.busy) return;
  const { frame, control, geometry, x, y } = frameDrag;
  const cx = geometry.left + geometry.center[0], cy = geometry.top + geometry.center[1];
  const angle = Math.atan2(event.clientY - cy, event.clientX - cx) - Math.atan2(y - cy, x - cx);
  transformFrame(frame, geometry, control, event.clientX - x, event.clientY - y, angle);
});

app.addEventListener('lostpointercapture', (event) => {
  if (frameDrag?.id === event.pointerId) frameDrag = null;
});

app.addEventListener('keydown', (event) => {
  if (event.target.id === 'drop-area' && ['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    document.querySelector('#photo-file').click();
  }
  const control = event.target.closest('[data-frame-control]');
  const offsets = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] };
  if (!control || !offsets[event.key] || photo.busy) return;
  event.preventDefault();
  const frame = control.closest('#photo-frame');
  const [dx, dy] = offsets[event.key];
  const step = event.shiftKey ? 10 : 2;
  transformFrame(frame, frameGeometry(frame), control.dataset.frameControl, dx * step, dy * step,
    (dx || dy) * step * Math.PI / 180);
});
window.addEventListener('resize', () => { if (currentSign && !showsModel()) renderArt(currentSign); });
render();
loadFont().then(() => {
  updateSign();
  document.querySelectorAll('[data-template]').forEach((button) => {
    button.querySelector('.template-thumb').innerHTML = thumbnail(button.dataset.template);
  });
}).catch((err) => toast(err.message));
