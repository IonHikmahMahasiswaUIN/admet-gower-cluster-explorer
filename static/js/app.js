/** ADMET Gower Cluster Explorer — frontend controller. */
import { apiDownload, apiGet, apiPost, apiUpload, saveFile } from './api.js';
import { DendrogramView } from './dendrogram.js';
import { buildClusterIndex, buildTree, hoverLeaf, hoverMerge } from './tree-logic.js';

const $ = (id) => document.getElementById(id);

const REF_PALETTE = [
  '#c74045', '#2961c7', '#7d57b2', '#1f8c61', '#c77d1f',
  '#218594', '#b23a8b', '#475569', '#b45309', '#0e7490',
];
const SETTINGS_KEY = 'gowerlab.settings.v1';
const DEFAULT_SETTINGS = { branchHighlightOnLoad: true, showCodes: false, reduceMotion: false };
const DEFAULT_COMPARISON_CUTOFFS = [0.10, 0.15, 0.20, 0.25];

const state = {
  methods: [],
  method: 'average',
  dataset: null,
  compounds: [],
  report: null,
  defaults: null,
  cutoff: 0.3,
  sliderMax: 0.5,
  strategy: 'distance',
  achievable: [],
  achievableIndex: 0,
  linkage: null,
  tree: null,
  analysis: null,
  clusterIndexData: null,
  analysisToken: 0,
  linkageToken: 0,
  selectedCluster: null,
  selectedAnchor: null,
  references: [],
  refColors: {},
  defaultReferences: [],
  branchHighlight: true,
  settings: { ...DEFAULT_SETTINGS },
  showCodes: false,
  search: { query: '', matches: [], index: -1 },
  selectedView: 'explorer',
  zoom: 1,
  table: { search: '', refFilter: 'all', sizeFilter: 'all', sort: { key: 'default', dir: 'desc' } },
  refsSearch: '',
  comparison: { cutoffs: [...DEFAULT_COMPARISON_CUTOFFS], data: null, loading: false, token: 0, timer: null, error: null },
  upload: { inProgress: false },
  reportContext: null,
  hover: null,
  layout: { headerHidden: false, inspectorHidden: false, comparisonHidden: true },
  focus: { active: false, view: 'controls', collapsed: false },
};

let view = null;
let analyzeTimer = null;

// ------------------------------------------------------------------ helpers
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function fmtCut(value) {
  return Number(value).toFixed(3);
}

function fmt4(value) {
  return value === null || value === undefined || Number.isNaN(Number(value)) ? '—' : Number(value).toFixed(4);
}

function filenameCutoff(value) {
  return fmtCut(value).replace(/0+$/, '').replace(/\.$/, '');
}

function hexA(hex, alpha) {
  if (!hex || hex[0] !== '#') return `rgba(100,116,139,${alpha})`;
  const clean = hex.length === 4 ? hex.slice(1).split('').map((c) => c + c).join('') : hex.slice(1, 7);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function hslToHex(h, s, l) {
  const hue2rgb = (p, q, t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  let r;
  let g;
  let b;
  if (s === 0) {
    r = l; g = l; b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  const toHex = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function toast(message, type = 'info', duration = 4200) {
  const root = $('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .2s ease';
    setTimeout(() => el.remove(), 220);
  }, type === 'error' ? Math.max(duration, 6200) : duration);
}

// ------------------------------------------------------------------- settings
function loadSettings() {
  let stored = {};
  try {
    stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
  } catch {
    stored = {};
  }
  state.settings = { ...DEFAULT_SETTINGS, ...stored };
  state.showCodes = Boolean(state.settings.showCodes);
  state.branchHighlight = state.settings.branchHighlightOnLoad !== false;
  document.body.classList.toggle('reduce-motion', Boolean(state.settings.reduceMotion));
}

function applySettingsUI() {
  $('setting-branch-default').checked = Boolean(state.settings.branchHighlightOnLoad);
  $('setting-show-codes').checked = Boolean(state.settings.showCodes);
  $('setting-reduce-motion').checked = Boolean(state.settings.reduceMotion);
}

function saveSettings() {
  state.settings = {
    branchHighlightOnLoad: $('setting-branch-default').checked,
    showCodes: $('setting-show-codes').checked,
    reduceMotion: $('setting-reduce-motion').checked,
  };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch { /* ignore */ }
  state.showCodes = Boolean(state.settings.showCodes);
  document.body.classList.toggle('reduce-motion', Boolean(state.settings.reduceMotion));
  setBranchHighlight(Boolean(state.settings.branchHighlightOnLoad));
  if (state.linkage && state.analysis) view.update(viewState());
  applySettingsUI();
  toast('Preferences saved.', 'success');
}

function resetSettings() {
  state.settings = { ...DEFAULT_SETTINGS };
  try { localStorage.removeItem(SETTINGS_KEY); } catch { /* ignore */ }
  state.showCodes = Boolean(state.settings.showCodes);
  document.body.classList.toggle('reduce-motion', Boolean(state.settings.reduceMotion));
  applySettingsUI();
  setBranchHighlight(Boolean(state.settings.branchHighlightOnLoad));
  if (state.linkage && state.analysis) view.update(viewState());
  toast('Preferences reset to defaults.', 'info');
}

// --------------------------------------------------------------------- header
function setBreadcrumb(label) {
  $('breadcrumb').innerHTML = `Workspace <span>/</span> ${esc(label)}`;
}

function updateTopbarTitle() {
  const el = $('topbar-title');
  if (state.dataset) {
    const n = state.dataset.n_compounds;
    el.textContent = `ADMET comparison · ${n} compound${n === 1 ? '' : 's'}`;
  } else {
    el.textContent = 'ADMET comparison';
  }
}

function updateStatusBadge() {
  const badge = $('status-badge');
  const text = $('status-text');
  badge.classList.remove('status-badge--green', 'status-badge--neutral', 'status-badge--amber', 'status-badge--red');
  if (state.upload.inProgress) {
    badge.classList.add('status-badge--amber');
    text.textContent = 'UPLOADING…';
    return;
  }
  if (state.dataset && state.report && state.report.valid) {
    badge.classList.add('status-badge--green');
    text.textContent = 'CSV LOADED';
    return;
  }
  badge.classList.add('status-badge--neutral');
  text.textContent = 'NO DATASET';
}

function updateDatasetCard() {
  const nameEl = $('dataset-name');
  const metaEl = $('dataset-meta');
  const banner = $('no-dataset-banner');
  if (!state.dataset) {
    nameEl.textContent = 'No dataset loaded';
    metaEl.textContent = 'Upload a Gower distance CSV to start clustering.';
    banner.classList.remove('is-hidden');
    return;
  }
  banner.classList.add('is-hidden');
  const d = state.dataset;
  const r = state.report || {};
  nameEl.textContent = d.filename;
  const range = (r.gower_min !== null && r.gower_min !== undefined)
    ? `${fmt4(r.gower_min)} – ${fmt4(r.gower_max)}` : '—';
  metaEl.textContent = `${d.n_compounds} compounds · ${d.rows} × ${d.columns} distance matrix · Gower · range ${range} · `
    + `symmetric ${r.symmetric ? 'yes' : 'no'} · ${r.missing_count ?? 0} missing · validation ${r.valid ? 'passed' : 'failed'}`;
}

// ------------------------------------------------------------------- layout
function applyLayout() {
  const explorer = state.selectedView === 'explorer';
  const headerVisible = explorer && !state.layout.headerHidden;
  const inspectorVisible = !state.layout.inspectorHidden;
  const comparisonVisible = !state.layout.comparisonHidden;
  $('header-section').classList.toggle('is-hidden', !headerVisible);
  $('header-section-show-btn').classList.toggle('is-hidden', !(explorer && state.layout.headerHidden));
  $('header-section-hide-btn').setAttribute('aria-expanded', String(headerVisible));
  $('inspector').classList.toggle('is-hidden', !inspectorVisible);
  document.querySelector('.workspace-grid').classList.toggle('inspector-hidden', !inspectorVisible);
  $('inspector-show-btn').classList.toggle('is-hidden', inspectorVisible);
  $('inspector-hide-btn').setAttribute('aria-expanded', String(inspectorVisible));
  $('comparison').classList.toggle('is-hidden', !comparisonVisible);
  $('comparison-show-bar').classList.toggle('is-hidden', comparisonVisible);
  $('comparison-hide-btn').setAttribute('aria-expanded', String(comparisonVisible));
}

function refreshDendroLayout() {
  requestAnimationFrame(() => {
    if (view && state.linkage && state.tree) {
      view.handleResize();
      view.update(viewState());
    }
  });
}

function setLayoutHidden(key, hidden) {
  state.layout[key] = Boolean(hidden);
  applyLayout();
  refreshDendroLayout();
}

// -------------------------------------------------------------------- focus
const focusMarkers = {};
const FLOWCARD_SLOTS = {
  controls: ['controls-card', 'method-caveat'],
  membership: ['membership-section'],
};

function rememberFocusNode(node, key) {
  const marker = document.createComment(`focus-slot-${key}`);
  node.parentNode.insertBefore(marker, node);
  focusMarkers[key] = marker;
}

function setFocusView(name) {
  const selected = name === 'membership' ? 'membership' : 'controls';
  state.focus.view = selected;
  $('flowcard-slot-controls').classList.toggle('is-hidden', selected !== 'controls');
  $('flowcard-slot-membership').classList.toggle('is-hidden', selected !== 'membership');
  const ctrlTab = $('flowcard-tab-controls');
  const memTab = $('flowcard-tab-membership');
  ctrlTab.classList.toggle('is-active', selected === 'controls');
  ctrlTab.setAttribute('aria-pressed', String(selected === 'controls'));
  memTab.classList.toggle('is-active', selected === 'membership');
  memTab.setAttribute('aria-pressed', String(selected === 'membership'));
  $('flowcard-sub').textContent = selected === 'controls'
    ? 'Showing: Control card'
    : 'Showing: Membership card';
}

function setFlowcardCollapsed(collapsed) {
  state.focus.collapsed = Boolean(collapsed);
  const card = $('focus-flowcard');
  card.classList.toggle('is-collapsed', state.focus.collapsed);
  const btn = $('flowcard-collapse-btn');
  btn.textContent = state.focus.collapsed ? '+' : '–';
  btn.title = state.focus.collapsed ? 'Expand panel' : 'Minimize panel';
  btn.setAttribute('aria-label', state.focus.collapsed ? 'Expand focus panel' : 'Minimize focus panel');
  btn.setAttribute('aria-expanded', String(!state.focus.collapsed));
}

function enterFocusMode() {
  if (state.focus.active) return;
  state.focus.active = true;
  hideTooltip();
  for (const key of Object.keys(FLOWCARD_SLOTS)) {
    const id = FLOWCARD_SLOTS[key][0];
    rememberFocusNode($(id), key);
  }
  // The Ward caveat sits outside the control card; move it next to the card.
  const caveat = $('method-caveat');
  if (caveat.parentNode) rememberFocusNode(caveat, 'caveat');
  $('flowcard-slot-controls').append($('controls-card'));
  if (focusMarkers.caveat) $('flowcard-slot-controls').append($('method-caveat'));
  $('flowcard-slot-membership').append($('membership-section'));

  const card = $('focus-flowcard');
  card.style.left = '';
  card.style.top = '';
  card.style.right = '';
  card.style.bottom = '';
  card.style.width = '';
  setFlowcardCollapsed(false);
  setFocusView(state.focus.view);
  card.classList.remove('is-hidden');
  document.body.classList.add('focus-mode');
  $('dendro-card').classList.add('is-focus');
  $('focus-mode-btn').classList.add('is-active');
  $('focus-mode-btn').setAttribute('aria-pressed', 'true');
  $('focus-btn-label').textContent = 'EXIT FOCUS';
  refreshDendroLayout();
  setTimeout(refreshDendroLayout, 80);
}

function exitFocusMode() {
  if (!state.focus.active) return;
  state.focus.active = false;
  hideTooltip();
  const order = ['controls', 'caveat', 'membership'];
  for (const key of order) {
    const marker = focusMarkers[key];
    if (!marker) continue;
    const node = $(FLOWCARD_SLOTS[key] ? FLOWCARD_SLOTS[key][0] : 'method-caveat');
    if (marker.parentNode && node) {
      marker.parentNode.insertBefore(node, marker);
      marker.remove();
    }
    delete focusMarkers[key];
  }
  $('focus-flowcard').classList.add('is-hidden');
  $('focus-flowcard').classList.remove('is-collapsed');
  document.body.classList.remove('focus-mode');
  $('dendro-card').classList.remove('is-focus');
  $('focus-mode-btn').classList.remove('is-active');
  $('focus-mode-btn').setAttribute('aria-pressed', 'false');
  $('focus-btn-label').textContent = 'FOCUS';
  refreshDendroLayout();
  setTimeout(refreshDendroLayout, 80);
}

function bindFlowcardDrag() {
  const handle = $('flowcard-drag-handle');
  const card = $('focus-flowcard');
  let drag = null;
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest('button')) return;
    const rect = card.getBoundingClientRect();
    drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top, pointerId: event.pointerId };
    card.style.left = `${rect.left}px`;
    card.style.top = `${rect.top}px`;
    card.style.right = 'auto';
    card.style.bottom = 'auto';
    card.style.width = `${rect.width}px`;
    card.classList.add('is-dragging');
    try { handle.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  });
  handle.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const maxX = Math.max(8, window.innerWidth - card.offsetWidth - 8);
    const maxY = Math.max(8, window.innerHeight - 64);
    const x = Math.max(8, Math.min(maxX, event.clientX - drag.dx));
    const y = Math.max(8, Math.min(maxY, event.clientY - drag.dy));
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
  });
  const endDrag = (event) => {
    if (!drag) return;
    drag = null;
    card.classList.remove('is-dragging');
    try { handle.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
  };
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
  // A rotate or resize returns the panel to its default position for the new layout.
  window.addEventListener('resize', () => {
    if (!state.focus.active || drag) return;
    card.style.left = '';
    card.style.top = '';
    card.style.right = '';
    card.style.bottom = '';
    card.style.width = '';
  });
}

// ----------------------------------------------------------------- methods UI
function renderMethodPills() {
  const root = $('method-pills');
  root.innerHTML = state.methods.map((m) => (
    `<button type="button" class="pill${m.key === state.method ? ' is-active' : ''}" data-method="${esc(m.key)}" title="${esc(m.note)}">${esc(m.label)}</button>`
  )).join('');
}

function renderMethodCaveat() {
  const el = $('method-caveat');
  const info = state.methods.find((m) => m.key === state.method)
    || (state.analysis && state.analysis.method_info);
  if (info && !info.valid_for_gower) {
    el.innerHTML = `<strong>${esc(info.label)} compatibility note:</strong> ${esc(info.note)}`;
    el.classList.remove('is-hidden');
  } else {
    el.classList.add('is-hidden');
    el.innerHTML = '';
  }
}

function updateDendrogramHeader() {
  const info = state.linkage?.method_info
    || state.methods.find((m) => m.key === state.method)
    || { label: 'Average' };
  $('dendro-subtitle').textContent = `${info.label} linkage · Gower distance · Optimal leaf ordering`;
  $('olo-badge').textContent = 'OLO ON';
}

// ---------------------------------------------------------------- view state
function searchViewState() {
  const current = state.search.index >= 0 && state.search.index < state.search.matches.length
    ? state.search.matches[state.search.index] : null;
  return { matches: new Set(state.search.matches), current };
}

function viewState() {
  return {
    analysis: state.analysis,
    clusterIndexData: state.clusterIndexData,
    cutoff: state.cutoff,
    selectedCluster: state.selectedCluster,
    references: state.references,
    refColors: state.refColors,
    search: searchViewState(),
    showCodes: state.showCodes,
  };
}

// ------------------------------------------------------------- reference utils
function assignRefColor(name) {
  if (state.refColors[name]) return state.refColors[name];
  const used = new Set(state.references.map((r) => state.refColors[r]).filter(Boolean));
  let chosen = REF_PALETTE.find((c) => !used.has(c));
  if (!chosen) {
    const idx = Object.keys(state.refColors).length;
    chosen = hslToHex((idx * 0.618034) % 1, 0.62, 0.42);
  }
  state.refColors[name] = chosen;
  return chosen;
}

function pruneRefColors() {
  const active = new Set(state.references);
  for (const key of Object.keys(state.refColors)) {
    if (!active.has(key)) delete state.refColors[key];
  }
  for (const name of state.references) assignRefColor(name);
}

function setReferences(next) {
  const existing = new Set(state.compounds);
  const clean = [];
  for (const name of next) {
    if (existing.has(name) && !clean.includes(name)) clean.push(name);
  }
  state.references = clean;
  pruneRefColors();
  syncRefsList();
  renderTableFilterOptions();
  renderComparisonChips();
  if (state.linkage && state.tree) {
    view.update(viewState());
    if (state.analysis) {
      renderInspector();
      renderTable();
    }
  }
  refreshAnalysis();
  scheduleComparison(170);
}

function toggleReference(name, checked) {
  if (checked) {
    if (!state.references.includes(name)) setReferences([...state.references, name]);
  } else {
    setReferences(state.references.filter((r) => r !== name));
  }
}

function referencesLabel(names) {
  return names.map((r) => `<span style="color:${state.refColors[r] || '#33455e'};font-weight:700">${esc(r)}</span>`).join(', ');
}

function buildRefsList() {
  const root = $('refs-list');
  if (!root) return;
  if (!state.compounds.length) {
    root.innerHTML = '<div class="refs-list-empty">No dataset loaded. Upload a CSV first.</div>';
    $('refs-picker-sub').textContent = 'Choose compounds from the active dataset.';
    return;
  }
  root.innerHTML = state.compounds.map((name) => (
    `<label class="ref-row" data-ref-row="${esc(name)}">`
    + `<input type="checkbox" data-ref-name="${esc(name)}">`
    + '<span class="ref-dot"></span>'
    + `<span class="ref-name-text">${esc(name)}</span>`
    + '<span class="ref-active-mark"></span>'
    + '</label>'
  )).join('');
  syncRefsList();
}

function syncRefsList() {
  const root = $('refs-list');
  if (!root) return;
  const query = state.refsSearch.trim().toLowerCase();
  const active = new Set(state.references);
  let shown = 0;
  const rows = root.querySelectorAll('.ref-row');
  rows.forEach((row) => {
    const name = row.getAttribute('data-ref-row');
    const match = !query || name.toLowerCase().includes(query);
    row.classList.toggle('is-hidden', !match);
    if (match) shown += 1;
    const isActive = active.has(name);
    row.classList.toggle('is-active', isActive);
    const cb = row.querySelector('input');
    if (cb) {
      cb.checked = isActive;
      cb.disabled = !state.dataset;
    }
    const dot = row.querySelector('.ref-dot');
    if (dot) dot.style.background = isActive ? (state.refColors[name] || 'transparent') : 'transparent';
    const mark = row.querySelector('.ref-active-mark');
    if (mark) mark.textContent = isActive ? 'Reference' : '';
  });
  $('refs-picker-sub').textContent = state.dataset
    ? `${state.references.length} selected · showing ${shown} of ${state.compounds.length} compounds`
    : 'Choose compounds from the active dataset.';
}

function renderReferencesActive() {
  const root = $('refs-active-list');
  const sub = $('refs-active-sub');
  if (!root) return;
  if (!state.dataset) {
    sub.textContent = '—';
    root.innerHTML = '<div class="active-ref-empty">No dataset loaded.</div>';
    return;
  }
  if (!state.references.length) {
    sub.textContent = '0 active references';
    const defs = state.defaultReferences.length ? state.defaultReferences.join(', ') : 'none found in this CSV';
    root.innerHTML = `<div class="active-ref-empty">No reference compounds selected. Tick compounds on the left, or use <strong>Use defaults</strong> to pick the default candidates present in this dataset (${esc(defs)}).</div>`;
    return;
  }
  const infoByName = new Map((state.analysis?.reference_info || []).map((i) => [i.name, i]));
  const groups = state.analysis?.reference_groups || [];
  sub.textContent = `${state.references.length} active reference${state.references.length === 1 ? '' : 's'} · cut height ${fmtCut(state.cutoff)}${state.analysis ? ' · live clusters' : ' · loading…'}`;
  root.innerHTML = state.references.map((name) => {
    const info = infoByName.get(name);
    const color = state.refColors[name] || '#c74045';
    let clusterHtml = '<span class="cell-muted">Loading cluster…</span>';
    let note = '';
    if (info) {
      const group = groups.find((g) => g.cluster === info.cluster);
      const coRefs = group ? group.references.filter((r) => r !== name) : [];
      clusterHtml = `<span class="dot" style="background:${info.ink_color}"></span><span>Cluster <strong>${info.code}</strong> · ${info.cluster_size} compound${info.cluster_size === 1 ? '' : 's'}</span>`;
      note = coRefs.length
        ? `Shares this cluster with ${referencesLabel(coRefs)}.`
        : `Only reference compound in ${info.code} at this cut height.`;
    }
    return `<div class="active-ref-card">
      <div class="active-ref-color" style="background:${color}"></div>
      <div class="active-ref-main">
        <div class="active-ref-head">
          <span class="active-ref-name">${esc(name)}</span>
          <span class="ref-chip" style="color:${color};border-color:${hexA(color, 0.35)};background:${hexA(color, 0.08)};padding:2px 8px;font-size:10px"><span class="chip-star">★</span> Reference</span>
        </div>
        <div class="active-ref-cluster">${clusterHtml}</div>
        ${note ? `<div class="active-ref-note">${note}</div>` : ''}
      </div>
      <div class="active-ref-actions">
        ${info ? `<button type="button" class="btn btn-link" data-inspect-ref-cluster="${info.cluster}">Inspect</button>` : ''}
        <button type="button" class="icon-btn" data-remove-ref="${esc(name)}" title="Remove reference" aria-label="Remove ${esc(name)}" style="color:#8a98ad;font-size:18px">×</button>
      </div>
    </div>`;
  }).join('');
}

// ------------------------------------------------------------------ cutoff UI
function buildAchievable(linkage) {
  const n = linkage.n;
  const heights = linkage.merges.map((m) => m.height).sort((a, b) => a - b);
  const entries = [{ k: n, cutoff: 0 }];
  let i = 0;
  while (i < heights.length) {
    const h = heights[i];
    let j = i;
    while (j < heights.length && heights[j] === h) j += 1;
    entries.push({ k: n - j, cutoff: h });
    i = j;
  }
  return entries.reverse(); // cluster count ascending: 1 .. n
}

function syncCutoffControls() {
  const disabled = !state.dataset;
  const input = $('cutoff-input');
  const slider = $('cutoff-slider');
  const kSlider = $('kcluster-slider');
  input.disabled = disabled;
  slider.disabled = disabled;
  kSlider.disabled = disabled;

  if (document.activeElement !== input) input.value = fmtCut(state.cutoff);
  if (state.cutoff > 0.5) {
    state.sliderMax = Math.max(0.5, Math.ceil(state.cutoff * 1000) / 1000);
  } else if (state.sliderMax > 0.5) {
    state.sliderMax = 0.5;
  }
  slider.min = '0';
  slider.max = String(state.sliderMax);
  slider.step = '0.001';
  slider.value = String(Math.min(state.cutoff, state.sliderMax));
  $('cutoff-min-label').textContent = '0.000';
  $('cutoff-max-label').textContent = fmtCut(state.sliderMax);
  $('cut-value-suffix').textContent = state.strategy === 'clusters' ? 'Gower distance (derived)' : 'Gower distance';

  if (state.strategy === 'clusters' && state.achievable.length) {
    if (state.achievableIndex < 0 || state.achievableIndex >= state.achievable.length) state.achievableIndex = 0;
    const entry = state.achievable[state.achievableIndex];
    kSlider.min = '0';
    kSlider.max = String(state.achievable.length - 1);
    kSlider.step = '1';
    kSlider.value = String(state.achievableIndex);
    $('kcluster-value').textContent = entry ? String(entry.k) : '—';
    $('kcluster-min-label').textContent = String(state.achievable[0]?.k ?? 1);
    $('kcluster-max-label').textContent = state.linkage ? String(state.linkage.n) : '—';
  } else {
    $('kcluster-value').textContent = '—';
  }
}

function renderStrategyUI() {
  document.querySelectorAll('#strategy-pills .pill').forEach((pill) => {
    pill.classList.toggle('is-active', pill.dataset.strategy === state.strategy);
  });
  $('cut-slider-block').classList.toggle('is-hidden', state.strategy !== 'distance');
  $('kcluster-block').classList.toggle('is-hidden', state.strategy !== 'clusters');
  syncCutoffControls();
}

function setStrategy(strategy) {
  if (strategy === state.strategy) return;
  if (strategy === 'clusters') {
    if (!state.linkage || !state.analysis || !state.achievable.length) {
      toast('Load a dataset before choosing a cluster target.', 'info');
      return;
    }
    const target = state.analysis.cluster_count;
    let bestIdx = 0;
    let bestDiff = Infinity;
    state.achievable.forEach((entry, idx) => {
      const diff = Math.abs(entry.k - target);
      if (diff < bestDiff) { bestDiff = diff; bestIdx = idx; }
    });
    state.strategy = 'clusters';
    state.achievableIndex = bestIdx;
    renderStrategyUI();
    const entry = state.achievable[bestIdx];
    if (entry) requestCutoff(entry.cutoff, { source: 'clusters', immediate: false });
  } else {
    state.strategy = 'distance';
    renderStrategyUI();
  }
}

function requestCutoff(rawValue, { source = 'manual', immediate = false } = {}) {
  const errEl = $('cutoff-error');
  const parsed = Number(rawValue);
  const value = round3(parsed);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    errEl.textContent = 'Cut height must be between 0 and 1.';
    return false;
  }
  errEl.textContent = '';
  if (source !== 'clusters' && state.strategy === 'clusters') {
    state.strategy = 'distance';
    renderStrategyUI();
  }
  const changed = value !== state.cutoff;
  state.cutoff = value;
  syncCutoffControls();
  if (state.linkage && state.tree) view.previewCutoff(value);
  renderComparisonChips();
  if (changed) {
    if (immediate) {
      clearTimeout(analyzeTimer);
      analyzeTimer = null;
      refreshAnalysis();
    } else {
      scheduleAnalysis(45);
    }
  }
  return true;
}

function scheduleAnalysis(delay = 45) {
  clearTimeout(analyzeTimer);
  analyzeTimer = setTimeout(() => { analyzeTimer = null; refreshAnalysis(); }, delay);
}

// ------------------------------------------------------------- analysis flow
function chooseInitialCluster(analysis) {
  const firstRef = analysis.reference_info && analysis.reference_info[0];
  if (firstRef) return firstRef.cluster;
  let best = analysis.clusters[0];
  for (const c of analysis.clusters) {
    if (!best || c.size > best.size || (c.size === best.size && c.id < best.id)) best = c;
  }
  return best ? best.id : null;
}

function applyAnalysis(res) {
  state.analysis = res;
  state.clusterIndexData = buildClusterIndex(state.tree, res.leaf_cluster);
  state.cutoff = res.cutoff;
  const ids = new Set(res.clusters.map((c) => c.id));

  let nextSelected = null;
  if (state.selectedAnchor && res.compound_cluster[state.selectedAnchor] != null) {
    nextSelected = res.compound_cluster[state.selectedAnchor];
  }
  if (nextSelected == null || !ids.has(nextSelected)) {
    nextSelected = chooseInitialCluster(res);
    const cl = res.clusters.find((c) => c.id === nextSelected);
    state.selectedAnchor = cl ? (cl.references[0] || cl.members[0] || null) : null;
  }
  state.selectedCluster = nextSelected;

  if (state.strategy === 'clusters') {
    const idx = state.achievable.findIndex((entry) => entry.k === res.cluster_count);
    if (idx >= 0) state.achievableIndex = idx;
  }

  syncCutoffControls();
  updateDendrogramHeader();
  hideTooltip();
  state.hover = null;
  view.update(viewState());
  renderInspector();
  renderTableFilterOptions();
  renderTable();
  renderReferencesActive();
  renderMethodCaveat();
  updateDatasetCard();
}

async function refreshAnalysis() {
  if (!state.dataset || !state.linkage || !state.tree) return;
  const token = ++state.analysisToken;
  const method = state.method;
  try {
    const res = await apiPost('/api/analyze', {
      method,
      cutoff: state.cutoff,
      references: state.references,
      slider_max: Math.max(0.5, state.cutoff),
    });
    if (token !== state.analysisToken || method !== state.method) return;
    applyAnalysis(res);
  } catch (err) {
    if (token === state.analysisToken) toast(err.message || 'Clustering request failed.', 'error');
  }
}

function setDendroLoading(loading) {
  const stage = $('dendro-stage');
  if (stage) stage.style.opacity = loading ? '0.45' : '';
}

async function reloadHierarchy({ resetZoom = false } = {}) {
  if (!state.dataset) return;
  const token = ++state.linkageToken;
  state.analysisToken += 1;
  setDendroLoading(true);
  try {
    const link = await apiPost('/api/linkage', { method: state.method });
    if (token !== state.linkageToken) return;
    state.linkage = link;
    state.tree = buildTree(link);
    state.achievable = buildAchievable(link);
    state.achievableIndex = Math.max(0, Math.min(state.achievableIndex, state.achievable.length - 1));
    setDendroLoading(false);
    view.load({
      linkage: link,
      tree: state.tree,
      names: state.compounds,
      cutoff: state.cutoff,
      resetZoom,
    });
    updateDendrogramHeader();
    renderMethodCaveat();
    syncCutoffControls();
    await refreshAnalysis();
    renderComparisonChips();
  } catch (err) {
    if (token === state.linkageToken) {
      toast(err.message || 'Linkage request failed.', 'error');
    }
  } finally {
    if (token === state.linkageToken) setDendroLoading(false);
  }
}

async function changeMethod(method) {
  if (!state.methods.some((m) => m.key === method)) return;
  if (!state.dataset) {
    state.method = method;
    renderMethodPills();
    renderMethodCaveat();
    return;
  }
  if (method === state.method) return;
  state.method = method;
  renderMethodPills();
  renderMethodCaveat();
  clearHoverVisualsOnly();
  await reloadHierarchy({ resetZoom: false });
  scheduleComparison(120);
}

// ------------------------------------------------------------------ adoption
function adoptDataset(dataset, report, defaults) {
  state.dataset = dataset;
  state.compounds = Array.isArray(dataset.compounds) ? dataset.compounds.slice() : [];
  state.report = report;
  state.defaults = defaults;
  state.method = defaults.method || 'average';
  state.cutoff = typeof defaults.cutoff === 'number' ? defaults.cutoff : 0.3;
  state.sliderMax = Math.max(defaults.slider_max || 0.5, state.cutoff);
  state.strategy = 'distance';
  state.achievable = [];
  state.achievableIndex = 0;
  state.linkage = null;
  state.tree = null;
  state.analysis = null;
  state.clusterIndexData = null;
  state.analysisToken += 1;
  state.linkageToken += 1;
  state.selectedCluster = null;
  state.selectedAnchor = null;
  state.hover = null;
  state.search = { query: '', matches: [], index: -1 };
  const searchInput = $('compound-search');
  if (searchInput) searchInput.value = '';
  updateSearchUI();
  state.defaultReferences = (defaults.references || []).filter((name) => state.compounds.includes(name));
  state.references = [...state.defaultReferences];
  state.refColors = {};
  for (const name of state.references) assignRefColor(name);
  state.table = { search: '', refFilter: 'all', sizeFilter: 'all', sort: state.table.sort };
  $('table-search').value = '';
  $('table-size-filter').value = 'all';
  state.refsSearch = '';
  $('refs-search').value = '';
  state.comparison.cutoffs = (defaults.comparison_cutoffs || DEFAULT_COMPARISON_CUTOFFS).slice().sort((a, b) => a - b);
  state.comparison.data = null;
  state.comparison.error = null;
  state.comparison.loading = false;
  state.comparison.token += 1;
  clearTimeout(state.comparison.timer);
  clearTimeout(analyzeTimer);
  analyzeTimer = null;
  hideTooltip();
  $('cutoff-error').textContent = '';
  $('dendro-empty').classList.add('is-hidden');
  if (view) view.clear();

  renderMethodPills();
  renderMethodCaveat();
  renderStrategyUI();
  renderComparisonChips();
  renderComparisonBody();
  updateTopbarTitle();
  updateDatasetCard();
  updateStatusBadge();
  buildRefsList();
  renderReferencesActive();
  renderActiveDataset();
}

// ------------------------------------------------------------------ inspector
function renderInspector() {
  const a = state.analysis;
  const sub = $('inspector-sub');
  const refsRoot = $('inspector-refs');
  const labelEl = $('inspector-selected-label');
  const selectedRoot = $('inspector-selected');
  const exportBtn = $('export-cluster-csv-btn');

  if (!a) {
    $('stat-clusters').textContent = '—';
    $('stat-singletons').textContent = '—';
    sub.textContent = state.dataset ? 'Waiting for clustering result…' : 'Live result at cut height —';
    refsRoot.innerHTML = state.dataset
      ? '<div class="ref-empty">Clustering result is loading…</div>'
      : '<div class="ref-empty">No dataset loaded.</div>';
    labelEl.textContent = 'SELECTED CLUSTER · —';
    selectedRoot.innerHTML = `<div class="selected-empty">${state.dataset ? 'Select a cluster from the table or dendrogram.' : 'Load a dataset to inspect clusters.'}</div>`;
    exportBtn.disabled = true;
    return;
  }

  sub.textContent = `Live result at cut height ${fmtCut(a.cutoff)} · ${a.method_info.label} linkage`;
  $('stat-clusters').textContent = String(a.cluster_count);
  $('stat-singletons').textContent = String(a.singleton_count);

  if (!state.references.length) {
    refsRoot.innerHTML = '<div class="ref-empty">No reference compounds selected.</div>'
      + '<button type="button" class="btn btn-link" data-goto="references" style="padding-left:0;margin-top:4px">+ Add reference compounds</button>';
  } else {
    const infoByName = new Map(a.reference_info.map((i) => [i.name, i]));
    const chips = state.references.map((name) => {
      const info = infoByName.get(name);
      const color = state.refColors[name] || '#c74045';
      const txt = info ? `${name} · ${info.code}` : name;
      return `<button type="button" class="ref-chip" data-select-cluster="${info ? info.cluster : ''}" title="${info ? `Select cluster ${info.code}` : ''}" style="color:${color};border-color:${hexA(color, 0.35)};background:${hexA(color, 0.09)}"><span class="chip-star">★</span>${esc(txt)}</button>`;
    }).join('');
    const groups = a.reference_groups;
    let summary = '';
    if (groups.length === 1) {
      const g = groups[0];
      if (state.references.length === 1) {
        summary = `<strong>${esc(state.references[0])}</strong> currently belongs to <strong>Cluster ${g.cluster}</strong>.`;
      } else if (g.references.length === state.references.length) {
        summary = `All ${state.references.length} references currently belong to <strong>Cluster ${g.cluster}</strong>.`;
      } else {
        summary = `${g.references.length} of ${state.references.length} references currently belong to <strong>Cluster ${g.cluster}</strong>.`;
      }
    } else if (groups.length > 1) {
      summary = `${state.references.length} references currently sit in <strong>${groups.length} clusters</strong> at cut height ${fmtCut(a.cutoff)}.`;
    }
    const groupRows = groups.map((g) => (
      `<button type="button" class="ref-group-btn" data-select-cluster="${g.cluster}" title="Select cluster ${g.code}">`
      + `<span class="dot" style="background:${g.ink_color}"></span>`
      + `<span class="ref-group-code">${g.code}</span>`
      + `<span class="ref-group-size">${g.size} compound${g.size === 1 ? '' : 's'}</span>`
      + `<span class="ref-group-names">${referencesLabel(g.references)}</span>`
      + '</button>'
    )).join('');
    refsRoot.innerHTML = `<div class="ref-chips">${chips}</div><div class="ref-summary">${summary}</div>${groups.length ? `<div class="ref-groups">${groupRows}</div>` : ''}`;
  }

  const cluster = a.clusters.find((c) => c.id === state.selectedCluster) || null;
  if (!cluster) {
    labelEl.textContent = 'SELECTED CLUSTER · —';
    selectedRoot.innerHTML = '<div class="selected-empty">Select a cluster from the table or click a compound label in the dendrogram.</div>';
    exportBtn.disabled = true;
    return;
  }
  labelEl.innerHTML = `SELECTED CLUSTER · <span style="color:${cluster.ink_color}">${cluster.code}</span>`;
  const refsHtml = cluster.references.length
    ? `<div class="selected-refs"><span class="cell-muted">Reference:</span> ${cluster.references.map((r) => `<span style="color:${state.refColors[r] || '#c74045'};font-weight:700">★ ${esc(r)}</span>`).join(', ')}</div>`
    : '';
  const memberChips = cluster.members.map((m) => {
    const isRef = cluster.references.includes(m);
    const style = isRef
      ? ` style="color:${state.refColors[m]};border-color:${hexA(state.refColors[m], 0.4)};background:${hexA(state.refColors[m], 0.08)}"`
      : '';
    return `<span class="member-chip${isRef ? ' is-ref' : ''}"${style}>${isRef ? '★ ' : ''}${esc(m)}</span>`;
  }).join('');
  selectedRoot.innerHTML = `<div class="selected-size">${cluster.size} compound${cluster.size === 1 ? '' : 's'}</div>${refsHtml}<div class="selected-members" tabindex="0" aria-label="All members of ${cluster.code}">${memberChips}</div>`;
  exportBtn.disabled = false;
  exportBtn.dataset.cluster = String(cluster.id);
}

function selectCluster(id) {
  if (!state.analysis) return;
  const cid = Number(id);
  const cluster = state.analysis.clusters.find((c) => c.id === cid);
  if (!cluster) return;
  const changed = state.selectedCluster !== cid;
  state.selectedCluster = cid;
  state.selectedAnchor = cluster.references[0] || cluster.members[0] || null;
  if (!changed) return;
  hideTooltip();
  state.hover = null;
  view.update(viewState());
  renderInspector();
  renderTable();
}

// ---------------------------------------------------------------------- table
function compareTableRows(a, b, key, dir) {
  const asc = dir === 'asc';
  switch (key) {
    case 'size': {
      if (a.size !== b.size) return asc ? a.size - b.size : b.size - a.size;
      return a.id - b.id;
    }
    case 'cluster':
      return asc ? a.id - b.id : b.id - a.id;
    case 'refs': {
      const ca = a.references.length;
      const cb = b.references.length;
      if (ca !== cb) return asc ? ca - cb : cb - ca;
      const an = a.references.join(',');
      const bn = b.references.join(',');
      return asc ? an.localeCompare(bn) : bn.localeCompare(an);
    }
    case 'status': {
      const sa = a.has_reference ? 1 : 0;
      const sb = b.has_reference ? 1 : 0;
      if (sa !== sb) return asc ? sa - sb : sb - sa;
      if (a.size !== b.size) return b.size - a.size;
      return a.id - b.id;
    }
    default: {
      if (a.has_reference !== b.has_reference) return a.has_reference ? -1 : 1;
      if (a.size !== b.size) return b.size - a.size;
      return a.id - b.id;
    }
  }
}

function defaultSortedClusters(clusters) {
  return clusters.slice().sort((a, b) => compareTableRows(a, b, 'default', 'desc'));
}

function clusterMatchesSize(cluster, bucket) {
  if (bucket === 'all') return true;
  if (bucket === '1') return cluster.size === 1;
  if (bucket === '2-5') return cluster.size >= 2 && cluster.size <= 5;
  if (bucket === '6-20') return cluster.size >= 6 && cluster.size <= 20;
  if (bucket === '21-50') return cluster.size >= 21 && cluster.size <= 50;
  if (bucket === '51+') return cluster.size >= 51;
  return true;
}

function filteredTableClusters() {
  const a = state.analysis;
  if (!a) return [];
  const query = state.table.search.trim().toLowerCase();
  const { refFilter, sizeFilter } = state.table;
  let rows = a.clusters.filter((c) => {
    if (refFilter === 'any' && !c.has_reference) return false;
    if (refFilter === 'none' && c.has_reference) return false;
    if (refFilter.startsWith('ref:')) {
      const name = refFilter.slice(4);
      if (!c.references.includes(name)) return false;
    }
    if (!clusterMatchesSize(c, sizeFilter)) return false;
    if (query) {
      const haystack = [c.code, ...c.members, ...c.references].join(' ').toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
  const { key, dir } = state.table.sort;
  rows = rows.slice().sort((x, y) => compareTableRows(x, y, key, dir));
  return rows;
}

function renderTableFilterOptions() {
  const sel = $('table-ref-filter');
  if (!sel) return;
  const current = state.table.refFilter;
  const options = [
    ['all', 'All clusters'],
    ['any', 'With any reference'],
    ['none', 'Without reference'],
    ...state.references.map((r) => [`ref:${r}`, `Contains ${r}`]),
  ];
  sel.innerHTML = options.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
  if (options.some(([value]) => value === current)) sel.value = current;
  else { sel.value = 'all'; state.table.refFilter = 'all'; }
  const sizeSel = $('table-size-filter');
  if (sizeSel) sizeSel.value = state.table.sizeFilter;
}

function renderTable() {
  const tbody = $('membership-tbody');
  const a = state.analysis;
  if (!a) {
    tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Load a dataset to see cluster membership.</td></tr>';
    $('table-count').textContent = '';
    return;
  }
  const rows = filteredTableClusters();
  tbody.innerHTML = rows.map((c) => {
    const refsHtml = c.references.length
      ? c.references.map((r) => `<span class="ref-name" style="color:${state.refColors[r] || '#c74045'}">${esc(r)}</span>`).join(', ')
      : '<span class="cell-muted">—</span>';
    const members = c.members.map((m, i) => {
      const isRef = c.references.includes(m);
      const style = isRef ? ` style="color:${state.refColors[m] || '#c74045'}"` : '';
      return `<span class="member-name${isRef ? ' is-ref' : ''}"${style}>${isRef ? '★ ' : ''}${esc(m)}</span>${i < c.members.length - 1 ? '<span class="member-sep">·</span>' : ''}`;
    }).join('');
    const status = c.has_reference
      ? '<span class="status-pill status-pill--ref">Reference match</span>'
      : '<span class="status-pill status-pill--none">No reference</span>';
    return `<tr data-cluster="${c.id}" class="${c.id === state.selectedCluster ? 'is-selected' : ''}" tabindex="0">`
      + `<td><span class="cluster-code"><span class="dot" style="background:${c.ink_color}"></span>${c.code}</span></td>`
      + `<td><strong>${c.size}</strong></td>`
      + `<td>${refsHtml}</td>`
      + `<td><div class="member-list-cell">${members}</div></td>`
      + `<td>${status}</td></tr>`;
  }).join('');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="table-empty">No clusters match the current search or filters.</td></tr>';
  }
  $('table-count').textContent = `${rows.length} of ${a.clusters.length} cluster${a.clusters.length === 1 ? '' : 's'}`;
  document.querySelectorAll('#membership-table thead th[data-sort]').forEach((th) => {
    if (th.dataset.sort === state.table.sort.key) {
      th.setAttribute('aria-sort', state.table.sort.dir === 'asc' ? 'ascending' : 'descending');
    } else {
      th.removeAttribute('aria-sort');
    }
  });
}

function toggleSort(key) {
  const sort = state.table.sort;
  if (sort.key === key) {
    if (key === 'default') return;
    sort.dir = sort.dir === 'asc' ? 'desc' : 'asc';
  } else {
    state.table.sort = { key, dir: key === 'cluster' ? 'asc' : 'desc' };
  }
  renderTable();
}

// ------------------------------------------------------------------- exports
function csvEscape(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function exportResultToast(result) {
  if (result && result.cancelled) {
    toast('Export cancelled.', 'info');
    return;
  }
  toast(`Exported ${result.filename}`, 'success');
}

async function downloadCsv(filename, rows) {
  const text = `\uFEFF${rows.map((row) => row.map(csvEscape).join(',')).join('\r\n')}\r\n`;
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  return saveFile(filename, blob);
}

async function exportTableCsv() {
  const a = state.analysis;
  if (!a) { toast('No clustering result to export.', 'error'); return; }
  const rows = [['Cluster', 'Compound count', 'Reference compounds', 'Member compounds', 'Status']];
  for (const c of defaultSortedClusters(a.clusters)) {
    rows.push([c.code, c.size, c.references.join(', '), c.members.join(' · '), c.status]);
  }
  const name = `cluster_membership_${state.method}_cut${filenameCutoff(state.cutoff)}.csv`;
  try {
    exportResultToast(await downloadCsv(name, rows));
  } catch (err) {
    toast(err.message || 'CSV export failed.', 'error');
  }
}

async function exportClusterCsv() {
  const a = state.analysis;
  if (!a) { toast('No clustering result to export.', 'error'); return; }
  const c = a.clusters.find((x) => x.id === state.selectedCluster);
  if (!c) { toast('Select a cluster first.', 'error'); return; }
  const rows = [['Compound', 'Cluster', 'Cluster size', 'Is reference', 'Co-cluster references']];
  for (const member of c.members) {
    const isRef = c.references.includes(member);
    const co = c.references.filter((r) => r !== member);
    rows.push([member, c.code, c.size, isRef ? 'Yes' : 'No', co.join(', ')]);
  }
  const name = `cluster_${c.code}_${state.method}_cut${filenameCutoff(state.cutoff)}.csv`;
  try {
    exportResultToast(await downloadCsv(name, rows));
  } catch (err) {
    toast(err.message || 'CSV export failed.', 'error');
  }
}

async function exportXlsx() {
  if (!state.analysis) { toast('No clustering result to export.', 'error'); return; }
  const btn = $('export-xlsx-btn');
  const original = btn.textContent;
  btn.disabled = true;
  btn.classList.add('export-btn-loading');
  btn.textContent = 'PREPARING…';
  try {
    const result = await apiDownload('/api/export/xlsx', {
      method: state.method,
      cutoff: state.cutoff,
      references: state.references,
      comparison_cutoffs: state.comparison.cutoffs,
    });
    exportResultToast(result);
  } catch (err) {
    toast(err.message || 'XLSX export failed.', 'error');
  } finally {
    btn.disabled = false;
    btn.classList.remove('export-btn-loading');
    btn.textContent = original;
  }
}

// ---------------------------------------------------------------- comparison
function comparisonGroupText(row) {
  if (!row.reference_groups.length) return '—';
  return row.reference_groups.map((g) => `${g.references.join(' + ')} → ${g.code} (${g.size})`).join('; ');
}

function comparisonChangePlain(row, isFirst) {
  if (isFirst) return 'Baseline';
  if (!row.changes.length) return '—';
  return row.changes.map((ch) => {
    if (ch.kind === 'merged') {
      const addTxt = ch.added.length ? `; +${ch.added.length} (${ch.added.slice(0, 12).join(', ')}${ch.added.length > 12 ? '…' : ''})` : '';
      return `${ch.references.join(' + ')} merged → ${ch.code} (${ch.size_before} → ${ch.size_after} vs union)${addTxt}`;
    }
    if (!ch.added.length && !ch.removed.length) {
      return `${ch.references.join(' + ')}: no membership change (${ch.size_after})`;
    }
    let txt = `${ch.references.join(' + ')}: ${ch.size_before} → ${ch.size_after}`;
    if (ch.added.length) txt += `; +${ch.added.length} (${ch.added.slice(0, 12).join(', ')}${ch.added.length > 12 ? '…' : ''})`;
    if (ch.removed.length) txt += `; −${ch.removed.length} (${ch.removed.slice(0, 12).join(', ')}${ch.removed.length > 12 ? '…' : ''})`;
    txt += `; Jaccard ${Number(ch.jaccard).toFixed(2)}`;
    return txt;
  }).join(' | ');
}

function renderComparisonChips() {
  const root = $('comparison-chips');
  if (!root) return;
  const cutoffs = state.comparison.cutoffs;
  if (!cutoffs.length) {
    root.innerHTML = '<span class="comparison-empty" style="padding:0">No cut heights yet.</span>';
    return;
  }
  root.innerHTML = cutoffs.map((c) => (
    `<span class="cutoff-chip${Math.abs(c - state.cutoff) < 1e-9 ? ' is-active-cutoff' : ''}">`
    + `<span>${fmtCut(c)}</span>`
    + `<button type="button" data-remove-cutoff="${c}" aria-label="Remove cut height ${fmtCut(c)}" title="Remove">×</button>`
    + '</span>'
  )).join('');
}

function previewNames(list, max = 5) {
  if (!list.length) return '';
  const shown = list.slice(0, max).map(esc).join(', ');
  return list.length > max ? `${shown} +${list.length - max} more` : shown;
}

function comparisonRowHtml(row, idx, total) {
  const placement = row.reference_groups.length
    ? row.reference_groups.map((g) => (
      `<div style="margin-bottom:2px"><span class="dot" style="background:${g.ink_color}"></span> `
      + `${g.references.map((r) => `<span style="color:${state.refColors[r] || '#33455e'};font-weight:700">${esc(r)}</span>`).join(' + ')}`
      + ` → <strong>${g.code}</strong> <span class="cell-muted">(${g.size})</span></div>`
    )).join('')
    : '<span class="cell-muted">—</span>';
  let changes;
  if (idx === 0) {
    changes = total > 1 ? '<span class="cell-muted">Baseline (first cut height)</span>' : '<span class="cell-muted">—</span>';
  } else if (!row.changes.length) {
    changes = '<span class="cell-muted">No reference compounds selected.</span>';
  } else {
    changes = row.changes.map((ch) => {
      const refs = ch.references.map((r) => `<span style="color:${state.refColors[r] || '#33455e'};font-weight:700">${esc(r)}</span>`).join(' + ');
      if (ch.kind === 'merged') {
        const addTxt = ch.added.length
          ? ` <span class="change-pos">+${ch.added.length}</span> <span class="change-names">${previewNames(ch.added)}</span>` : '';
        return `<div class="change-line"><span class="change-kind">${refs} merged → ${ch.code}</span> <span class="cell-muted">(${ch.size_before} → ${ch.size_after} vs union)</span>${addTxt}</div>`;
      }
      if (!ch.added.length && !ch.removed.length) {
        return `<div class="change-line"><span class="change-kind">${refs}:</span> <span class="change-ok">no membership change</span> <span class="cell-muted">(${ch.size_after})</span></div>`;
      }
      const addTxt = ch.added.length
        ? ` <span class="change-pos">+${ch.added.length}</span> <span class="change-names">${previewNames(ch.added)}</span>` : '';
      const remTxt = ch.removed.length
        ? ` <span class="change-neg">−${ch.removed.length}</span> <span class="change-names">${previewNames(ch.removed)}</span>` : '';
      return `<div class="change-line"><span class="change-kind">${refs}:</span> ${ch.size_before} → ${ch.size_after}${addTxt}${remTxt} <span class="cell-muted">· Jaccard ${Number(ch.jaccard).toFixed(2)}</span></div>`;
    }).join('');
  }
  return `<tr><td><strong>${fmtCut(row.cutoff)}</strong></td><td>${row.cluster_count}</td><td>${row.singleton_count}</td><td>${placement}</td><td>${changes}</td></tr>`;
}

function renderComparisonBody() {
  const root = $('comparison-body');
  if (!root) return;
  if (!state.dataset) {
    root.innerHTML = '<div class="comparison-empty">Load a dataset to compare cut heights.</div>';
    return;
  }
  if (!state.comparison.cutoffs.length) {
    root.innerHTML = '<div class="comparison-empty">Add at least one cut height to compare.</div>';
    return;
  }
  if (state.comparison.loading) {
    root.innerHTML = '<div class="comparison-loading">Computing comparison from the cached linkage hierarchy…</div>';
    return;
  }
  const data = state.comparison.data;
  if (!data) {
    root.innerHTML = `<div class="comparison-empty">${state.comparison.error ? esc(state.comparison.error) : 'Comparison has not been computed yet.'}</div>`;
    return;
  }
  let html = '';
  if (data.stability.length) {
    html += '<div class="stability-grid">';
    html += data.stability.map((s) => {
      const color = state.refColors[s.reference] || '#c74045';
      const steps = s.trajectory.map((t) => (
        `<span class="traj-step">${fmtCut(t.cutoff)} → ${t.code} (${t.size})</span>`
      )).join('<span class="traj-arrow">›</span>');
      const badges = [];
      badges.push(s.member_set_stable
        ? '<span class="stab-badge stab-badge--ok">Same cluster members at every compared cut height</span>'
        : '<span class="stab-badge stab-badge--warn">Cluster members change with cut height</span>');
      if (s.grouped_with_any_cutoff.length) {
        if (s.grouped_with_all_cutoffs.length) {
          badges.push(`<span class="stab-badge stab-badge--ok">Kept together with ${esc(s.grouped_with_all_cutoffs.join(', '))} at every cutoff</span>`);
        } else {
          const joins = [];
          for (const other of s.grouped_with_any_cutoff) {
            const first = s.trajectory.find((t) => t.grouped_with.includes(other));
            if (first) joins.push(`joins ${esc(other)} at ${fmtCut(first.cutoff)}`);
          }
          badges.push(`<span class="stab-badge stab-badge--warn">Reference grouping changes: ${joins.join('; ') || 'shares a cluster at some cutoffs'}</span>`);
        }
      } else if (data.references.length > 1) {
        badges.push('<span class="stab-badge stab-badge--neutral">Never shares a cluster with other references at these cutoffs</span>');
      }
      return `<div class="stability-card">
        <div class="stability-name"><span class="dot" style="background:${color}"></span>${esc(s.reference)}</div>
        <div class="trajectory">${steps}</div>
        <div class="stability-badges">${badges.join('')}</div>
      </div>`;
    }).join('');
    html += '</div>';
  } else {
    html += '<div class="compare-note">Select reference compounds to track their clusters, reference grouping and stability across cut heights.</div>';
  }
  html += '<div class="compare-table-wrap"><table class="data-table compare-table"><thead><tr>'
    + '<th>Cutoff</th><th>Clusters</th><th>Singletons</th><th>Reference placement</th><th>Membership changes vs previous cutoff</th>'
    + '</tr></thead><tbody>';
  data.rows.forEach((row, idx) => {
    html += comparisonRowHtml(row, idx, data.rows.length);
  });
  html += '</tbody></table></div>';
  root.innerHTML = html;
}

function scheduleComparison(delay = 130) {
  clearTimeout(state.comparison.timer);
  state.comparison.timer = setTimeout(() => { state.comparison.timer = null; loadComparison(); }, delay);
}

async function loadComparison() {
  if (!state.dataset || !state.linkage) return;
  const cutoffs = state.comparison.cutoffs.slice().sort((a, b) => a - b);
  if (!cutoffs.length) {
    state.comparison.data = null;
    state.comparison.loading = false;
    state.comparison.error = null;
    renderComparisonBody();
    return;
  }
  const token = ++state.comparison.token;
  state.comparison.loading = true;
  state.comparison.error = null;
  renderComparisonBody();
  try {
    const data = await apiPost('/api/compare', {
      method: state.method,
      cutoffs,
      references: state.references,
    });
    if (token !== state.comparison.token) return;
    state.comparison.data = data;
    state.comparison.loading = false;
    renderComparisonBody();
  } catch (err) {
    if (token !== state.comparison.token) return;
    state.comparison.loading = false;
    state.comparison.error = err.message || 'Comparison failed.';
    renderComparisonBody();
    toast(err.message || 'Comparison failed.', 'error');
  }
}

function addComparisonCutoff(raw) {
  const value = round3(Number(raw));
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    toast('Cut height must be between 0 and 1.', 'error');
    return false;
  }
  if (state.comparison.cutoffs.some((c) => Math.abs(c - value) < 1e-9)) {
    toast(`${fmtCut(value)} is already in the comparison.`, 'info');
    return false;
  }
  if (state.comparison.cutoffs.length >= 12) {
    toast('Compare at most 12 cut heights at once.', 'error');
    return false;
  }
  state.comparison.cutoffs = [...state.comparison.cutoffs, value].sort((a, b) => a - b);
  renderComparisonChips();
  loadComparison();
  return true;
}

function removeComparisonCutoff(raw) {
  const value = Number(raw);
  state.comparison.cutoffs = state.comparison.cutoffs.filter((c) => Math.abs(c - value) > 1e-9);
  renderComparisonChips();
  if (!state.comparison.cutoffs.length) {
    state.comparison.data = null;
    state.comparison.loading = false;
    renderComparisonBody();
    return;
  }
  loadComparison();
}

async function exportComparisonCsv() {
  const data = state.comparison.data;
  if (!data) { toast('Comparison data is not ready yet.', 'error'); return; }
  const rows = [['Cutoff', 'Clusters', 'Singletons', 'Largest cluster', 'Reference clusters', 'Membership changes vs previous cutoff']];
  data.rows.forEach((row, idx) => {
    rows.push([
      fmtCut(row.cutoff), row.cluster_count, row.singleton_count, row.largest_cluster_size,
      comparisonGroupText(row), comparisonChangePlain(row, idx === 0),
    ]);
  });
  rows.push([]);
  rows.push(['Reference stability across compared cutoffs']);
  rows.push(['Reference', 'Trajectory', 'Grouped with (all cutoffs)', 'Grouped with (any cutoff)', 'Same members at every cutoff']);
  for (const s of data.stability) {
    rows.push([
      s.reference,
      s.trajectory.map((t) => `${fmtCut(t.cutoff)}: ${t.code} (${t.size})`).join(' → '),
      s.grouped_with_all_cutoffs.join(', ') || '—',
      s.grouped_with_any_cutoff.join(', ') || '—',
      s.member_set_stable ? 'Yes' : 'No',
    ]);
  }
  const name = `cutoff_comparison_${state.method}.csv`;
  try {
    exportResultToast(await downloadCsv(name, rows));
  } catch (err) {
    toast(err.message || 'CSV export failed.', 'error');
  }
}

// --------------------------------------------------------------------- search
function updateSearchUI() {
  const count = state.search.matches.length;
  const idx = state.search.index;
  const active = Boolean(state.search.query);
  $('search-count').textContent = active ? (count ? `${idx + 1}/${count}` : '0 matches') : '';
  for (const id of ['search-prev', 'search-next', 'search-clear']) {
    $(id).classList.toggle('is-hidden', !active);
  }
  $('search-prev').disabled = count < 2;
  $('search-next').disabled = count < 2;
}

function updateSearch({ resetIndex = false } = {}) {
  const query = $('compound-search').value.trim();
  state.search.query = query;
  if (!query) {
    state.search.matches = [];
    state.search.index = -1;
  } else {
    const q = query.toLowerCase();
    const matches = [];
    for (let i = 0; i < state.compounds.length; i += 1) {
      if (String(state.compounds[i]).toLowerCase().includes(q)) matches.push(i);
    }
    state.search.matches = matches;
    if (resetIndex) state.search.index = 0;
    if (state.search.index >= matches.length) state.search.index = 0;
    if (!matches.length) state.search.index = -1;
  }
  updateSearchUI();
  if (state.linkage && state.tree) view.update(viewState());
  if (state.search.index >= 0) {
    view.scrollToLeaf(state.search.matches[state.search.index], { smooth: !state.settings.reduceMotion });
  }
}

function cycleSearch(delta) {
  const total = state.search.matches.length;
  if (!total) return;
  state.search.index = (state.search.index + delta + total) % total;
  updateSearchUI();
  if (state.linkage && state.tree) view.update(viewState());
  view.scrollToLeaf(state.search.matches[state.search.index], { smooth: !state.settings.reduceMotion });
}

function clearSearch() {
  $('compound-search').value = '';
  state.search = { query: '', matches: [], index: -1 };
  updateSearchUI();
  if (state.linkage && state.tree) view.update(viewState());
}

// ---------------------------------------------------------------------- hover
function showTooltipHtml(html, event) {
  const tip = $('chart-tooltip');
  tip.innerHTML = html;
  tip.classList.remove('is-hidden');
  positionTooltip(event);
}

function positionTooltip(event) {
  const tip = $('chart-tooltip');
  if (tip.classList.contains('is-hidden')) return;
  const rect = tip.getBoundingClientRect();
  let x = event.clientX + 16;
  let y = event.clientY + 16;
  if (x + rect.width > window.innerWidth - 10) x = event.clientX - rect.width - 14;
  if (y + rect.height > window.innerHeight - 10) y = event.clientY - rect.height - 14;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}

function hideTooltip() {
  const tip = $('chart-tooltip');
  if (tip) tip.classList.add('is-hidden');
}

function clearHoverVisualsOnly() {
  hideTooltip();
  if (view) view.clearHoverVisuals();
  state.hover = null;
}

function handleLeafHover(leafId, event) {
  if (!state.branchHighlight || !state.analysis || !state.tree || !state.clusterIndexData) return;
  const roles = hoverLeaf(state.tree, leafId, state.clusterIndexData);
  view.applyHoverRoles(roles);
  state.hover = { kind: 'leaf', id: leafId, roles };
  const a = state.analysis;
  const name = state.compounds[leafId];
  const c = a.clusters.find((x) => x.id === roles.clusterId);
  const isRef = state.references.includes(name);
  const refColor = state.refColors[name] || '#c74045';
  const parts = [];
  parts.push(`<div class="tt-title"><span class="dot" style="background:${c ? c.ink_color : '#94a3b8'}"></span>${esc(name)}${isRef ? ` <span class="tt-chip tt-chip--ref" style="color:${refColor}">★ Reference</span>` : ''}</div>`);
  parts.push(`<div class="tt-row"><span class="dot" style="background:${c ? c.ink_color : '#94a3b8'}"></span> Cluster <strong>${c ? c.code : '—'}</strong>${c ? ` · ${c.size} compound${c.size === 1 ? '' : 's'}` : ''}</div>`);
  if (c && c.references.length > 1) {
    parts.push(`<div class="tt-row tt-muted">Shared with: ${c.references.filter((r) => r !== name).map(esc).join(', ')}</div>`);
  }
  parts.push(`<div class="tt-row tt-muted tt-divider">${roles.primarySegments.size
    ? 'Cluster branches glow in the cluster colour. Ancestor links above the cutoff glow amber as hierarchy context.'
    : 'Singleton cluster: only this compound is highlighted. Ancestor links above the cutoff glow amber as hierarchy context.'}</div>`);
  showTooltipHtml(parts.join(''), event);
}

function handleMergeHover(nodeId, event) {
  if (!state.branchHighlight || !state.analysis || !state.tree || !state.clusterIndexData) return;
  const roles = hoverMerge(state.tree, nodeId, state.clusterIndexData);
  view.applyHoverRoles(roles);
  state.hover = { kind: 'merge', id: nodeId, roles };
  const a = state.analysis;
  const below = roles.uniformCluster !== null;
  const cluster = below ? a.clusters.find((x) => x.id === roles.uniformCluster) : null;
  const parts = [];
  parts.push(`<div class="tt-title">Merge node · height ${Number(roles.height).toFixed(4)}</div>`);
  if (below && cluster) {
    parts.push(`<div class="tt-row"><span class="tt-chip tt-chip--ok">At or below cutoff ${fmtCut(state.cutoff)}</span><span>One cluster: <strong>${cluster.code}</strong></span></div>`);
  } else {
    parts.push(`<div class="tt-row"><span class="tt-chip tt-chip--warn">Above cutoff ${fmtCut(state.cutoff)}</span><span>Spans <strong>${roles.clustersIn.length}</strong> clusters — not one cluster at this cutoff</span></div>`);
  }
  parts.push(`<div class="tt-row">Descendant compounds: <strong>${roles.descendantsCount}</strong></div>`);
  const clusterRows = roles.clustersIn.map((ci) => {
    const c = a.clusters.find((x) => x.id === ci.clusterId);
    return `<span class="tt-cluster-row"><span class="dot" style="background:${c ? c.ink_color : '#94a3b8'}"></span>${c ? c.code : `C${ci.clusterId}`} · ${ci.count}</span>`;
  }).join('');
  parts.push(`<div class="tt-row">${clusterRows}</div>`);
  const names = roles.clustersIn.flatMap((ci) => ci.leafIndices.map((i) => state.compounds[i]));
  const preview = names.slice(0, 8).map(esc).join(', ') + (names.length > 8 ? `, +${names.length - 8} more` : '');
  parts.push(`<div class="tt-row tt-divider tt-members">${preview}</div>`);
  if (!below) {
    parts.push('<div class="tt-hint">In-cutoff links glow in cluster colours; above-cutoff links glow amber and dashed.</div>');
  }
  showTooltipHtml(parts.join(''), event);
}

function handleHoverMove(event) {
  if (state.hover) positionTooltip(event);
}

function handleHoverEnd() {
  clearHoverVisualsOnly();
}

function setBranchHighlight(on) {
  state.branchHighlight = Boolean(on);
  const toggle = $('branch-highlight-toggle');
  if (toggle) toggle.checked = state.branchHighlight;
  $('dendro-stage').classList.toggle('hover-disabled', !state.branchHighlight);
  if (!state.branchHighlight) clearHoverVisualsOnly();
}

// -------------------------------------------------------------------- datasets
function renderActiveDataset() {
  const body = $('active-dataset-body');
  const badge = $('active-dataset-badge');
  if (!state.dataset) {
    badge.classList.add('is-hidden');
    body.innerHTML = '<div class="ref-empty">No dataset loaded. Upload a CSV or load the bundled sample.</div>';
    return;
  }
  badge.classList.remove('is-hidden');
  const d = state.dataset;
  const r = state.report || {};
  const range = (r.gower_min !== null && r.gower_min !== undefined) ? `${fmt4(r.gower_min)} – ${fmt4(r.gower_max)}` : '—';
  body.innerHTML = `<div class="kv-grid">
    <div><div class="kv-label">File</div><div class="kv-value">${esc(d.filename)}</div></div>
    <div><div class="kv-label">Source</div><div class="kv-value">${d.source === 'sample' ? 'Bundled sample' : 'Uploaded CSV'}</div></div>
    <div><div class="kv-label">Compounds</div><div class="kv-value">${d.n_compounds}</div></div>
    <div><div class="kv-label">Dimensions</div><div class="kv-value">${d.rows} × ${d.columns}</div></div>
    <div><div class="kv-label">Gower range</div><div class="kv-value">${range}</div></div>
    <div><div class="kv-label">Validation</div><div class="kv-value" style="color:${r.valid ? 'var(--green)' : 'var(--red)'}">${r.valid ? 'Passed' : 'Failed'}</div></div>
  </div>`;
}

function renderReport(report, context = {}) {
  const root = $('report-root');
  if (!root) return;
  if (!report) {
    root.innerHTML = '<div class="comparison-empty">No report yet. Upload a CSV file to run validation.</div>';
    return;
  }
  const { active = false, rejected = false, message = '' } = context;
  const valid = Boolean(report.valid);
  const metric = (label, valueHtml, cls = '', note = '') => (
    `<div class="metric"><div class="metric-label">${esc(label)}</div><div class="metric-value ${cls}">${valueHtml}</div>${note ? `<div class="metric-note">${esc(note)}</div>` : ''}</div>`
  );
  const yesNoClass = (v) => (v === true ? 'ok' : v === false ? 'bad' : 'neutral');
  const yesNoText = (v) => (v === true ? 'Yes' : v === false ? 'No' : '—');
  const errors = Array.isArray(report.errors) ? report.errors : [];
  const duplicateNote = report.duplicate_count
    ? (report.duplicate_names || []).slice(0, 3).join(', ')
    : '';
  const bannerNote = valid
    ? (active ? 'This file is the active dataset.' : '')
    : `${rejected && state.dataset ? `Active dataset unchanged: <strong>${esc(state.dataset.filename)}</strong>.` : 'The active dataset was not changed.'}`;
  root.innerHTML = `
    <div class="validation-banner validation-banner--${valid ? 'valid' : 'invalid'}">
      <div class="vb-icon">${valid ? '✓' : '!'}</div>
      <div>
        <div class="vb-title">${valid ? 'Validation passed — dataset ready for clustering' : 'Validation failed — clustering was not run'}</div>
        <div>${esc(report.filename || 'CSV file')}${bannerNote ? ` · ${bannerNote}` : ''}</div>
        ${!valid && errors.length ? `<ul class="validation-reasons">${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
        ${message && !valid ? `<div class="validation-note">${esc(message)}</div>` : ''}
      </div>
    </div>
    <div class="metric-grid">
      ${metric('Compounds', String(report.n_compounds ?? '—'), 'neutral', `${report.rows ?? '—'} rows × ${report.columns ?? '—'} columns`)}
      ${metric('Matrix square', yesNoText(report.square), yesNoClass(report.square))}
      ${metric('Row = column labels', yesNoText(report.labels_match), yesNoClass(report.labels_match))}
      ${metric('Duplicate names', report.duplicate_count ? String(report.duplicate_count) : 'None', report.duplicate_count ? 'bad' : 'ok', duplicateNote)}
      ${metric('Missing / non-numeric cells', String(report.missing_count ?? 0), report.missing_count ? 'bad' : 'ok')}
      ${metric('Non-finite values', String(report.nonfinite_count ?? 0), report.nonfinite_count ? 'bad' : 'ok')}
      ${metric('Symmetric', yesNoText(report.symmetric), yesNoClass(report.symmetric), report.max_asymmetry != null ? `max |M − Mᵀ| = ${Number(report.max_asymmetry).toExponential(2)}` : 'not evaluated')}
      ${metric('Diagonal zero', yesNoText(report.diagonal_zero), yesNoClass(report.diagonal_zero), report.max_diagonal != null ? `max |diag| = ${Number(report.max_diagonal).toExponential(2)}` : 'not evaluated')}
      ${metric('Gower range (off-diagonal)', report.gower_min != null ? `${fmt4(report.gower_min)} – ${fmt4(report.gower_max)}` : '—', 'neutral', report.gower_mean != null ? `mean ${fmt4(report.gower_mean)}` : '')}
      ${metric('Values within [0, 1]', yesNoText(report.range_valid), yesNoClass(report.range_valid), `tolerance ${report.tolerance ?? 1e-6}`)}
    </div>`;
}

function renderReportFromState() {
  if (state.reportContext && state.reportContext.report) {
    renderReport(state.reportContext.report, state.reportContext);
  } else if (state.report) {
    renderReport(state.report, { active: true });
  } else {
    renderReport(null);
  }
}

function showUploadStatus(text, kind = 'info') {
  const el = $('upload-status');
  el.classList.remove('is-hidden', 'upload-status--error', 'upload-status--ok');
  if (kind === 'error') el.classList.add('upload-status--error');
  if (kind === 'ok') el.classList.add('upload-status--ok');
  const icon = kind === 'info' ? '<span class="spinner"></span>' : '';
  el.innerHTML = `${icon}<span>${esc(text)}</span>`;
}

async function applyDatasetResponse(res, sourceLabel) {
  state.reportContext = { report: res.report, active: true, rejected: false, message: '' };
  adoptDataset(res.dataset, res.report, res.defaults);
  renderReport(res.report, { active: true, rejected: false });
  renderActiveDataset();
  await reloadHierarchy({ resetZoom: true });
  scheduleComparison(0);
  showUploadStatus(`${sourceLabel}: ${res.dataset.filename} · ${res.dataset.n_compounds} compounds · validation passed.`, 'ok');
  toast(`${sourceLabel}: ${res.dataset.filename} (${res.dataset.n_compounds} compounds)`, 'success');
}

async function handleFileUpload(file) {
  if (!file) return;
  const name = file.name || 'uploaded.csv';
  if (!/\.csv$/i.test(name) && file.type !== 'text/csv' && file.type !== 'application/vnd.ms-excel') {
    toast('Please choose a .csv file.', 'error');
    return;
  }
  state.upload.inProgress = true;
  updateStatusBadge();
  showUploadStatus(`Validating ${name}…`, 'info');
  try {
    const res = await apiUpload('/api/dataset/upload', file);
    await applyDatasetResponse(res, 'Uploaded dataset');
    showView('explorer');
  } catch (err) {
    const detail = err.detail;
    if (detail && detail.report) {
      state.reportContext = {
        report: detail.report,
        active: false,
        rejected: true,
        message: detail.message || '',
      };
      renderReport(detail.report, state.reportContext);
      renderActiveDataset();
      showUploadStatus(`Validation failed: ${detail.message || err.message}`, 'error');
      if (state.selectedView !== 'datasets') showView('datasets');
    } else {
      showUploadStatus(err.message || 'Upload failed.', 'error');
    }
    toast(err.message || 'Upload failed.', 'error');
  } finally {
    state.upload.inProgress = false;
    updateStatusBadge();
    $('csv-file-input').value = '';
  }
}

async function loadSampleDataset() {
  state.upload.inProgress = true;
  updateStatusBadge();
  showUploadStatus('Loading bundled sample…', 'info');
  try {
    const res = await apiPost('/api/dataset/sample', {});
    await applyDatasetResponse(res, 'Bundled sample loaded');
  } catch (err) {
    showUploadStatus(err.message || 'Could not load the bundled sample.', 'error');
    toast(err.message || 'Could not load the bundled sample.', 'error');
  } finally {
    state.upload.inProgress = false;
    updateStatusBadge();
  }
}

// -------------------------------------------------------------------- gower calc
let excelToken = null;

async function handleExcelUpload(file) {
  if (!file) return;
  const name = file.name || 'uploaded.xlsx';
  if (!/\.xlsx$/i.test(name) && !/\.xlsm$/i.test(name)) {
    toast('Please choose an .xlsx file.', 'error');
    return;
  }
  const status = $('excel-inspect-status');
  status.classList.remove('is-hidden');
  status.textContent = `Inspecting ${name}…`;
  try {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/excel/inspect', { method: 'POST', body: form, headers: { Accept: 'application/json' } });
    const data = await res.json();
    if (!res.ok) throw new Error((data && data.detail && data.detail.message) || data.detail || 'Inspect failed');
    excelToken = data.token;
    const sel = $('excel-sheet-select');
    sel.innerHTML = (data.sheets || []).map((s) => `<option value="${esc(s.nama_sheet)}">${esc(s.nama_sheet)} (${s.n_senyawa} compounds, ${s.n_variabel} vars)</option>`).join('');
    if (data.default_sheet) sel.value = data.default_sheet;
    const defSheet = (data.sheets || []).find((s) => s.nama_sheet === sel.value) || (data.sheets || [])[0];
    if (defSheet) {
      $('excel-kolom-awal').value = defSheet.kolom_awal || 'D';
      $('excel-kolom-akhir').value = defSheet.kolom_akhir || 'EM';
      $('excel-kolom-var').value = defSheet.kolom_variabel || 'B';
    }
    $('excel-inspect-form').classList.remove('is-hidden');
    status.textContent = `Inspected ${data.filename} · ${data.sheets?.length || 0} sheet(s).`;
    status.classList.add('upload-status--ok');
  } catch (err) {
    status.textContent = err.message || 'Inspect failed.';
    status.classList.add('upload-status--error');
    toast(err.message || 'Inspect failed.', 'error');
  } finally {
    $('excel-file-input').value = '';
  }
}

async function computeGowerFromExcel() {
  if (!excelToken) { toast('Upload an Excel file first.', 'error'); return; }
  const btn = $('compute-gower-btn');
  btn.disabled = true;
  btn.textContent = 'Computing…';
  try {
    const res = await apiPost('/api/excel/gower', {
      token: excelToken,
      sheet: $('excel-sheet-select').value,
      kolom_awal: $('excel-kolom-awal').value,
      kolom_akhir: $('excel-kolom-akhir').value,
      kolom_variabel: $('excel-kolom-var').value,
    });
    await applyDatasetResponse(res, 'Gower matrix computed');
    showView('explorer');
  } catch (err) {
    toast(err.message || 'Gower computation failed.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Hitung Gower';
  }
}

// ---------------------------------------------------------------------- views
function setNavActive(key) {
  document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.nav === key);
  });
}

function setVisibleView(id) {
  for (const name of ['explorer', 'datasets', 'references', 'settings']) {
    $(`view-${name}`).classList.toggle('is-hidden', name !== id);
  }
}

function showView(name) {
  if (state.focus.active) exitFocusMode();
  if (name === 'comparison') {
    state.selectedView = 'comparison';
    state.layout.comparisonHidden = false;
    applyLayout();
    setVisibleView('explorer');
    setNavActive('comparison');
    setBreadcrumb('Cutoff comparison');
    $('comparison').scrollIntoView({ behavior: state.settings.reduceMotion ? 'auto' : 'smooth', block: 'start' });
    return;
  }
  if (!['explorer', 'datasets', 'references', 'settings'].includes(name)) return;
  state.selectedView = name;
  setVisibleView(name);
  applyLayout();
  setNavActive(name);
  if (name === 'explorer') setBreadcrumb('Cluster explorer');
  if (name === 'datasets') { setBreadcrumb('Datasets'); renderActiveDataset(); renderReportFromState(); }
  if (name === 'references') { setBreadcrumb('Reference compounds'); buildRefsList(); syncRefsList(); renderReferencesActive(); }
  if (name === 'settings') { setBreadcrumb('Settings'); applySettingsUI(); }
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function showNoDatasetState() {
  state.dataset = null;
  state.compounds = [];
  state.report = null;
  state.linkage = null;
  state.tree = null;
  state.analysis = null;
  state.clusterIndexData = null;
  state.references = [];
  state.refColors = {};
  state.selectedCluster = null;
  state.selectedAnchor = null;
  state.reportContext = null;
  $('dendro-empty').classList.remove('is-hidden');
  if (view) view.clear();
  updateTopbarTitle();
  updateDatasetCard();
  updateStatusBadge();
  renderMethodPills();
  renderMethodCaveat();
  syncCutoffControls();
  renderInspector();
  renderTableFilterOptions();
  renderTable();
  buildRefsList();
  renderReferencesActive();
  renderActiveDataset();
  renderComparisonBody();
  renderComparisonChips();
  renderReport(null);
}

// ------------------------------------------------------------------- guide
function openGuide() {
  $('guide-modal').classList.remove('is-hidden');
  $('close-guide-btn').focus();
}

function closeGuide() {
  $('guide-modal').classList.add('is-hidden');
}

// ------------------------------------------------------------------- events
function bindEvents() {
  // Sidebar navigation (in-page views only; the Home link navigates to /)
  document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => showView(btn.dataset.nav));
  });

  // Generic [data-goto] buttons
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-goto]') : null;
    if (target) showView(target.getAttribute('data-goto'));
  });

  // Method pills
  $('method-pills').addEventListener('click', (event) => {
    const pill = event.target instanceof Element ? event.target.closest('[data-method]') : null;
    if (pill) changeMethod(pill.dataset.method);
  });

  // Strategy pills
  $('strategy-pills').addEventListener('click', (event) => {
    const pill = event.target instanceof Element ? event.target.closest('[data-strategy]') : null;
    if (pill) setStrategy(pill.dataset.strategy);
  });

  // Cutoff slider + manual input + cluster slider
  $('cutoff-slider').addEventListener('input', (event) => {
    requestCutoff(event.target.value, { source: 'slider', immediate: false });
  });
  $('cutoff-input').addEventListener('change', () => {
    const input = $('cutoff-input');
    const ok = requestCutoff(input.value, { source: 'manual', immediate: true });
    if (!ok) input.value = fmtCut(state.cutoff);
    else input.value = fmtCut(state.cutoff);
  });
  $('cutoff-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      $('cutoff-input').blur();
    }
  });
  $('kcluster-slider').addEventListener('input', (event) => {
    if (!state.achievable.length) return;
    state.achievableIndex = Number(event.target.value);
    const entry = state.achievable[state.achievableIndex];
    if (entry) requestCutoff(entry.cutoff, { source: 'clusters', immediate: false });
  });

  // Branch highlight toggle
  $('branch-highlight-toggle').addEventListener('change', (event) => {
    setBranchHighlight(event.target.checked);
  });

  // Card visibility (header panel, inspector, comparison)
  $('header-section-hide-btn').addEventListener('click', () => setLayoutHidden('headerHidden', true));
  $('header-section-show-btn').addEventListener('click', () => setLayoutHidden('headerHidden', false));
  $('inspector-hide-btn').addEventListener('click', () => setLayoutHidden('inspectorHidden', true));
  $('inspector-show-btn').addEventListener('click', () => setLayoutHidden('inspectorHidden', false));
  $('comparison-hide-btn').addEventListener('click', () => setLayoutHidden('comparisonHidden', true));
  $('comparison-show-btn').addEventListener('click', () => setLayoutHidden('comparisonHidden', false));

  // Focus mode + floating flowcard
  $('focus-mode-btn').addEventListener('click', () => {
    if (state.focus.active) exitFocusMode();
    else enterFocusMode();
  });
  $('focus-flowcard').addEventListener('click', (event) => {
    const tab = event.target instanceof Element ? event.target.closest('[data-flowcard-view]') : null;
    if (tab) setFocusView(tab.dataset.flowcardView);
  });
  $('flowcard-collapse-btn').addEventListener('click', () => setFlowcardCollapsed(!state.focus.collapsed));
  bindFlowcardDrag();

  // Search in dendrogram
  $('compound-search').addEventListener('input', () => updateSearch({ resetIndex: true }));
  $('compound-search').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      cycleSearch(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      clearSearch();
    }
  });
  $('search-prev').addEventListener('click', () => cycleSearch(-1));
  $('search-next').addEventListener('click', () => cycleSearch(1));
  $('search-clear').addEventListener('click', clearSearch);

  // Zoom
  $('zoom-in').addEventListener('click', () => view.zoomIn());
  $('zoom-out').addEventListener('click', () => view.zoomOut());
  $('zoom-reset').addEventListener('click', () => view.resetZoom());

  // Inspector
  $('inspector').addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const clusterBtn = event.target.closest('[data-select-cluster]');
    if (clusterBtn && clusterBtn.dataset.selectCluster !== '') {
      selectCluster(clusterBtn.dataset.selectCluster);
    }
  });
  $('export-cluster-csv-btn').addEventListener('click', exportClusterCsv);

  // Table events
  $('export-table-csv-btn').addEventListener('click', exportTableCsv);
  $('export-xlsx-btn').addEventListener('click', exportXlsx);
  $('table-search').addEventListener('input', (event) => {
    state.table.search = event.target.value;
    renderTable();
  });
  $('table-ref-filter').addEventListener('change', (event) => {
    state.table.refFilter = event.target.value;
    renderTable();
  });
  $('table-size-filter').addEventListener('change', (event) => {
    state.table.sizeFilter = event.target.value;
    renderTable();
  });
  document.querySelectorAll('#membership-table thead th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => toggleSort(th.dataset.sort));
    th.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleSort(th.dataset.sort);
      }
    });
  });
  $('membership-tbody').addEventListener('click', (event) => {
    const row = event.target instanceof Element ? event.target.closest('tr[data-cluster]') : null;
    if (row) selectCluster(row.dataset.cluster);
  });
  $('membership-tbody').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target instanceof Element ? event.target.closest('tr[data-cluster]') : null;
    if (row) {
      event.preventDefault();
      selectCluster(row.dataset.cluster);
    }
  });

  // Comparison controls
  $('comparison-chips').addEventListener('click', (event) => {
    const btn = event.target instanceof Element ? event.target.closest('[data-remove-cutoff]') : null;
    if (btn) removeComparisonCutoff(btn.dataset.removeCutoff);
  });
  $('comparison-add-btn').addEventListener('click', () => {
    const input = $('comparison-add-input');
    if (addComparisonCutoff(input.value)) input.value = '';
  });
  $('comparison-add-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      const input = $('comparison-add-input');
      if (addComparisonCutoff(input.value)) input.value = '';
    }
  });
  $('comparison-reset-btn').addEventListener('click', () => {
    const defaults = state.defaults?.comparison_cutoffs || DEFAULT_COMPARISON_CUTOFFS;
    state.comparison.cutoffs = defaults.slice().sort((a, b) => a - b);
    renderComparisonChips();
    loadComparison();
  });
  $('export-comparison-csv-btn').addEventListener('click', exportComparisonCsv);

  // References view events
  $('refs-search').addEventListener('input', (event) => {
    state.refsSearch = event.target.value;
    syncRefsList();
  });
  $('refs-list').addEventListener('change', (event) => {
    const cb = event.target instanceof HTMLInputElement && event.target.matches('input[data-ref-name]')
      ? event.target : null;
    if (cb) toggleReference(cb.getAttribute('data-ref-name'), cb.checked);
  });
  $('refs-active-list').addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const removeBtn = event.target.closest('[data-remove-ref]');
    if (removeBtn) {
      toggleReference(removeBtn.getAttribute('data-remove-ref'), false);
      return;
    }
    const inspectBtn = event.target.closest('[data-inspect-ref-cluster]');
    if (inspectBtn) {
      selectCluster(inspectBtn.getAttribute('data-inspect-ref-cluster'));
      showView('explorer');
      $('dendro-card').scrollIntoView({ behavior: state.settings.reduceMotion ? 'auto' : 'smooth', block: 'start' });
    }
  });
  $('refs-defaults-btn').addEventListener('click', () => {
    setReferences([...state.defaultReferences]);
  });

  // Datasets view events
  const dropzone = $('dropzone');
  dropzone.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('button')) return;
    if (state.dataset) {
      if (confirmLeaveUpload()) $('csv-file-input').click();
    }
  });
  dropzone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      $('csv-file-input').click();
    }
  });
  $('browse-csv-btn').addEventListener('click', () => $('csv-file-input').click());
  $('load-sample-btn').addEventListener('click', loadSampleDataset);
  $('browse-excel-btn').addEventListener('click', () => $('excel-file-input').click());
  $('excel-file-input').addEventListener('change', (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) handleExcelUpload(file);
  });
  $('compute-gower-btn').addEventListener('click', computeGowerFromExcel);
  $('csv-file-input').addEventListener('change', (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) handleFileUpload(file);
  });
  $('change-csv-btn').addEventListener('click', () => {
    showView('datasets');
    $('csv-file-input').click();
  });

  let dragDepth = 0;
  dropzone.addEventListener('dragenter', (event) => {
    event.preventDefault();
    dragDepth += 1;
    dropzone.classList.add('is-dragover');
  });
  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  dropzone.addEventListener('dragleave', (event) => {
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropzone.classList.remove('is-dragover');
  });
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    dropzone.classList.remove('is-dragover');
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) handleFileUpload(file);
  });
  window.addEventListener('dragover', (event) => {
    if (state.selectedView === 'datasets') event.preventDefault();
  });
  window.addEventListener('drop', (event) => {
    if (state.selectedView !== 'datasets') return;
    if (dropzone.contains(event.target)) return;
    event.preventDefault();
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) handleFileUpload(file);
  });

  // Settings
  $('settings-save-btn').addEventListener('click', saveSettings);
  $('settings-reset-btn').addEventListener('click', resetSettings);

  // Guide modal
  $('open-guide-btn').addEventListener('click', openGuide);
  $('close-guide-btn').addEventListener('click', closeGuide);
  $('guide-modal').addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-close-guide]')) closeGuide();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!$('guide-modal').classList.contains('is-hidden')) {
      closeGuide();
      return;
    }
    if (state.focus.active) exitFocusMode();
  });
}

function confirmLeaveUpload() {
  // The click opens the file picker directly; no navigation happens, so no prompt is needed.
  return true;
}

function observeResize() {
  let timer = null;
  const target = $('dendro-viewport');
  if (!target || typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (state.linkage && state.tree && state.analysis) {
        view.handleResize();
        view.update(viewState());
      }
    }, 150);
  });
  observer.observe(target);
}

// --------------------------------------------------------------------- init
async function init() {
  loadSettings();
  view = new DendrogramView({
    viewport: $('dendro-viewport'),
    stage: $('dendro-stage'),
    callbacks: {
      onLeafHover: handleLeafHover,
      onMergeHover: handleMergeHover,
      onHoverMove: handleHoverMove,
      onHoverEnd: handleHoverEnd,
      onLeafClick: (leafId) => {
        if (!state.analysis) return;
        const clusterId = state.clusterIndexData?.uniform?.[leafId];
        if (clusterId) selectCluster(clusterId);
      },
      onMergeClick: (nodeId) => {
        if (!state.analysis) return;
        const cid = state.clusterIndexData?.uniform?.[nodeId];
        if (cid) selectCluster(cid);
      },
      onZoomChange: (zoom) => {
        state.zoom = zoom;
        $('zoom-level').textContent = `${Math.round(zoom * 100)}%`;
      },
    },
  });
  bindEvents();
  applySettingsUI();
  setBranchHighlight(state.branchHighlight);
  updateTopbarTitle();
  updateDatasetCard();
  updateStatusBadge();
  renderStrategyUI();
  applyLayout();
  $('zoom-level').textContent = '100%';

  try {
    const st = await apiGet('/api/state');
    state.methods = st.methods || [];
    renderMethodPills();
    if (st.dataset) {
      state.reportContext = { report: st.report, active: true, rejected: false, message: '' };
      adoptDataset(st.dataset, st.report, st.defaults);
      renderReport(st.report, { active: true, rejected: false });
      renderActiveDataset();
      await reloadHierarchy({ resetZoom: true });
      scheduleComparison(0);
    } else {
      renderMethodCaveat();
      showNoDatasetState();
    }
  } catch (err) {
    toast(err.message || 'Could not load application state.', 'error');
    showNoDatasetState();
  }
  observeResize();
}

init();
