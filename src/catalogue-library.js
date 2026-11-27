const base = `${import.meta.env.BASE_URL}catalogue/`;
const cache = new Map();
const resultsPerPage = 24;
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function readJson(path) {
  if (!cache.has(path)) {
    cache.set(path, fetch(base + path).then((response) => {
      if (!response.ok) throw new Error('This catalogue file could not be loaded.');
      return response.json();
    }).catch((error) => {
      cache.delete(path);
      throw error;
    }));
  }
  return cache.get(path);
}

export const loadArtwork = (entry, variant) => readJson(`art/${entry.class}/${variant.key}.json`);
const dimensions = (width, height) => `${width ?? 'Variable'} × ${height ?? 'variable'} mm`;
const variantText = (variant) => `${variant.label} · ${dimensions(variant.width, variant.height)}`;
const variantKind = { face: 'Scaled production face', symbol: 'Scaled symbol', 'fixed-sheet': 'Face from specification sheet' };

function sourceLink(resource, label, page) {
  return `<a href="${escape(resource.url)}${page ? `#page=${page}` : ''}" target="_blank" rel="noopener">${escape(label || resource.name)}</a>`;
}

function queryMatches(items, query) {
  const haystack = items.join(' ').toLowerCase();
  if (query.split(/\s+/).every((word) => haystack.includes(word))) return true;
  return !query.includes(' ') && /^[a-z]{2}[- ]?\d/i.test(query)
    && haystack.replace(/[^a-z0-9]/g, '').includes(query.replace(/[^a-z0-9]/g, ''));
}

export async function showCatalogue(root, { templates, chooseTemplate, chooseDrawing, initialClass }) {
  const index = await readJson('index.json');
  if (!root.isConnected) return;
  const { resources, signs, classes, counts } = index;
  const byId = new Map(signs.map((item) => [item.id, item]));
  let filter = initialClass || '';
  let query = '';
  let kind = 'all';
  let selected = '';
  let start = 0;
  let filtered = [];
  const pageTexts = new Map();
  let searchTimer;

  root.innerHTML = `
    <p class="catalogue-intro">${counts.documents} source files across ${Object.keys(classes).length} sign classes. Published by the Government of Alberta.</p>
    <div class="catalogue-filters">
      <label class="field">Search the catalogue<input id="catalogue-search" type="search" placeholder="Try IA-4, fuel, or speed"></label>
      <label class="field">Sign class<select id="catalogue-class" aria-label="Sign class">
        <option value="">All classes</option>
        ${Object.entries(classes).map(([code, { title }]) => `<option value="${code}" ${code === filter ? 'selected' : ''}>${code.toUpperCase()} · ${escape(title)}</option>`).join('')}
      </select></label>
      <label class="field">Show<select id="catalogue-kind" aria-label="Show">
        <option value="all">All signs</option>
        <option value="generate">Available to generate</option>
        <option value="documents">Source documents</option>
      </select></label>
    </div>
    <div class="catalogue-layout">
      <section aria-label="Catalogue results">
        <p class="catalogue-count" aria-live="polite"></p>
        <div class="catalogue-results"></div>
        <nav class="catalogue-pages" aria-label="Result pages"></nav>
      </section>
      <section id="catalogue-detail" class="catalogue-detail" aria-label="Drawing details"></section>
    </div>
    <p class="catalogue-attribution">Contains information licensed under the <a href="${index.licence}" target="_blank" rel="noopener">Open Government Licence – Alberta</a>. <a href="${index.catalogue}" target="_blank" rel="noopener">Official catalogue</a></p>`;

  const resultBox = root.querySelector('.catalogue-results');
  const detail = root.querySelector('#catalogue-detail');

  function renderResults(preserveDetail = false) {
    const needle = query.trim().toLowerCase();
    const documents = kind === 'documents';
    filtered = documents
      ? Object.entries(resources).filter(([id, doc]) => (!filter || doc.class === filter)
        && queryMatches([doc.name, doc.title, classes[doc.class].title, pageTexts.get(id) || ''], needle)).map(([id]) => id)
      : signs.filter((item) => (!filter || item.class === filter)
        && (kind !== 'generate' || item.variants.length || item.templates?.length)
        && queryMatches([item.id, item.title, classes[item.class].title, ...item.sources,
          ...item.variants.map((variant) => variant.label),
          ...(item.rules || []).map((rule) => [rule.variant, dimensions(...rule.size), rule.substrate, rule.reflectivity, rule.application].join(' '))],
          needle)).map((item) => item.id);
    const prior = selected;
    if (!filtered.includes(selected)) selected = filtered[start] || '';
    const noun = documents ? 'source file' : 'sign';
    root.querySelector('.catalogue-count').textContent = `${filtered.length.toLocaleString()} ${noun}${filtered.length === 1 ? '' : 's'}`;
    resultBox.innerHTML = filtered.slice(start, start + resultsPerPage).map((id) => {
      const item = documents ? resources[id] : byId.get(id);
      const label = documents ? item.name : item.id;
      const status = documents ? (item.pages ? `${item.pages} PDF pages` : `${item.members.length} drawing files`)
        : item.templates?.length ? 'Editable layout' : item.variants.length ? `${item.variants.length} drawing variants` : 'Specification sheets';
      return `<button type="button" class="catalogue-row" data-catalogue="select" data-id="${escape(id)}" aria-pressed="${selected === id}">
        <span class="catalogue-thumb">${item.thumbnail ? `<img src="${base + item.thumbnail}" alt="" loading="lazy">` : ''}</span>
        <span><small>${escape(label)}</small><strong>${escape(item.title)}</strong><span>${escape(status)}</span></span>
      </button>`;
    }).join('');
    const pages = root.querySelector('.catalogue-pages');
    pages.innerHTML = filtered.length > resultsPerPage ? `
      <button class="plain-button" data-catalogue="previous" ${start ? '' : 'disabled'}>Previous</button>
      <span>${start + 1}–${Math.min(start + resultsPerPage, filtered.length)} of ${filtered.length}</span>
      <button class="plain-button" data-catalogue="next" ${start + resultsPerPage < filtered.length ? '' : 'disabled'}>Next</button>` : '';
    if (!preserveDetail || prior !== selected) renderDetail();
  }

  function renderDetail() {
    if (!selected) {
      detail.innerHTML = '<p>No matches. Try a sign ID or a different class.</p>';
      return;
    }
    if (kind === 'documents') {
      const doc = resources[selected];
      detail.innerHTML = `<h3>${escape(doc.title)}</h3><p>${classes[doc.class].title}</p>
        <div class="catalogue-source-links">${sourceLink(doc, doc.pages ? 'Open original PDF' : 'Download original archive')}</div>
        ${doc.pages ? `<p>${doc.pages} pages · ${doc.vectors} with vector paths · ${doc.raster} with raster artwork</p>
          <button type="button" class="plain-button" data-catalogue="text">Read indexed page text</button><div id="catalogue-text"></div>`
          : `<details><summary>${doc.members.length} files in the archive</summary><ul>${doc.members.map((name) => `<li>${escape(name)}</li>`).join('')}</ul></details>`}`;
      return;
    }
    const item = byId.get(selected);
    const sourceIds = [...new Set([...item.sources, ...(item.tables || []).map(([key]) => key)])];
    detail.innerHTML = `<span class="catalogue-code">${item.id}</span><h3>${escape(item.title)}</h3>
      ${item.thumbnail ? `<img class="catalogue-detail-art" src="${base + item.thumbnail}" alt="${escape(item.title)}">` : ''}
      ${item.templates?.length ? `<div class="catalogue-templates">${item.templates.map((key) =>
        `<button type="button" class="plain-button" data-catalogue="template" data-id="${key}">Use ${escape(templates[key].title)} ${key === 'diagram' ? 'photo study' : 'template'}</button>`).join('')}</div>` : ''}
      ${item.variants.length ? `<label class="field">Drawing variant<select id="catalogue-variant" aria-label="Drawing variant">${item.variants.map((variant) =>
        `<option value="${variant.key}">${escape(variantText(variant))}</option>`).join('')}</select></label>
        <p id="catalogue-variant-note"></p><button class="primary full" data-catalogue="use">Open in Design mode</button>`
        : !item.templates?.length ? '<p>Specification sheets are available for this sign.</p>' : ''}
      ${item.rules?.length ? `<details class="catalogue-rules"><summary>${item.rules.length} catalogue specification rows</summary>
        <div>${item.rules.map((rule) => `<p><strong>${escape(rule.variant)} · ${dimensions(...rule.size)}</strong><br>
          ${escape([rule.substrate, rule.reflectivity, rule.application].filter(Boolean).join(' · '))}<br>
          ${sourceLink(resources[rule.source], `Catalogue page ${rule.page}`, rule.page)}</p>`).join('')}</div></details>` : ''}
      <div class="catalogue-source-links">${sourceIds.map((id) => sourceLink(resources[id])).join('')}</div>
      <p id="catalogue-action-status" role="status"></p>`;
    if (item.variants.length) renderVariantNote();
  }

  function renderVariantNote() {
    const item = byId.get(selected);
    const variant = item.variants.find((record) => record.key === root.querySelector('#catalogue-variant').value);
    const note = root.querySelector('#catalogue-variant-note');
    const type = variant.editable ? 'Editable route number' : variantKind[variant.kind];
    note.innerHTML = `${type}${variant.drawing ? `<br><small>${escape(variant.drawing)}</small>` : ''}
      ${variant.blank ? `<br><small>${dimensions(...variant.blank)} blank, mounted diagonally</small>` : ''}`;
    return [item, variant];
  }

  function searchPages() {
    clearTimeout(searchTimer);
    if (kind !== 'documents' || !query.trim()) return;
    searchTimer = setTimeout(async () => {
      const openedFor = filter;
      const classesToSearch = filter ? [filter] : Object.keys(classes);
      const results = await Promise.allSettled(classesToSearch.map((cls) => readJson(`documents/${cls}.json`)));
      for (const result of results) {
        if (result.status !== 'fulfilled') continue;
        for (const [id, pages] of Object.entries(result.value)) pageTexts.set(id, pages.map((page) => page.text).join(' '));
      }
      if (root.isConnected && kind === 'documents' && openedFor === filter) {
        start = 0;
        renderResults(true);
      }
    }, 220);
  }

  root.querySelector('#catalogue-search').addEventListener('input', (event) => {
    query = event.target.value;
    start = 0;
    renderResults();
    searchPages();
  });
  root.addEventListener('change', ({ target }) => {
    if (target.id === 'catalogue-variant') return renderVariantNote();
    if (target.id === 'catalogue-class') filter = target.value;
    else if (target.id === 'catalogue-kind') kind = target.value;
    else return;
    start = 0;
    selected = '';
    renderResults();
    searchPages();
  });
  root.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-catalogue]');
    if (!button) return;
    const action = button.dataset.catalogue;
    if (action === 'select') {
      selected = button.dataset.id;
      for (const row of resultBox.children) row.setAttribute('aria-pressed', String(row === button));
      renderDetail();
      if (window.matchMedia('(max-width: 680px)').matches) detail.scrollIntoView({ block: 'nearest' });
    }
    if (action === 'previous' || action === 'next') {
      start += action === 'next' ? resultsPerPage : -resultsPerPage;
      selected = filtered[start];
      renderResults();
    }
    if (action === 'template') chooseTemplate(button.dataset.id);
    if (action === 'use') {
      const [item, variant] = renderVariantNote();
      const status = detail.querySelector('#catalogue-action-status');
      button.disabled = true;
      try {
        const artwork = await loadArtwork(item, variant);
        if (button.isConnected && root.closest('dialog')?.open) chooseDrawing(item, variant, artwork);
      } catch (error) {
        status.textContent = error.message;
        button.disabled = false;
      }
    }
    if (action === 'text') {
      const doc = resources[selected];
      const id = selected;
      const transcript = detail.querySelector('#catalogue-text');
      button.disabled = true;
      try {
        const pages = (await readJson(`documents/${doc.class}.json`))[id];
        transcript.innerHTML = pages.map(({ page, method, text }) => `<details><summary>Page ${page} · ${method === 'ocr' ? 'OCR transcript' : 'PDF text'}</summary>
          <pre>${escape(text || 'No text extracted.')}</pre>${sourceLink(doc, 'View original page', page)}</details>`).join('');
        button.remove();
        transcript.querySelector('summary')?.focus();
      } catch (error) {
        transcript.textContent = error.message;
        button.disabled = false;
      }
    }
  });
  renderResults();
  root.querySelector('#catalogue-search').focus();
}
