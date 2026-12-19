/**
 * Hosted-site port of backend/engine.py (validation, clustering payloads,
 * reference tracking, cutoff comparison).  The mathematics lives in
 * hierarchy.js and mirrors SciPy; nothing here recomputes Gower distances.
 */

import {
  LINKAGE_METHODS,
  computeOrderedLinkage,
  copheneticCorrelation,
  fclusterDistance,
  leavesList,
} from './hierarchy.js';

export const TOL = 1e-6;
export const DEFAULT_METHOD = 'average';
export const DEFAULT_CUTOFF = 0.30;
export const DEFAULT_SLIDER_MIN = 0.0;
export const DEFAULT_SLIDER_MAX = 0.5;
export const DEFAULT_SLIDER_STEP = 0.001;
export const DEFAULT_COMPARISON_CUTOFFS = [0.10, 0.15, 0.20, 0.25];
export const MAX_CUTOFF = 1.0;
export const MAX_COMPARISON_CUTOFFS = 12;

const DEFAULT_REFERENCE_CANDIDATES = [
  'IBUPROFEN', 'ASPIRIN', 'MEFENAMIC ACID', 'CELECOXIB', 'ETORICOXIB', '5IKR', '2OYU',
];

const SINGLETON_COLOR = '#8c8c8c';
const TAB20 = [
  '#1f77b4', '#aec7e8', '#ff7f0e', '#ffbb78', '#2ca02c', '#98df8a',
  '#d62728', '#ff9896', '#9467bd', '#c5b0d5', '#8c564b', '#c49c94',
  '#e377c2', '#f7b6d2', '#7f7f7f', '#c7c7c7', '#bcbd22', '#dbdb8d',
  '#17becf', '#9edae5',
];
const CLUSTER_PALETTE_ORDER = [];
for (let i = 0; i < 20; i += 2) CLUSTER_PALETTE_ORDER.push(TAB20[i]);
for (let i = 1; i < 20; i += 2) CLUSTER_PALETTE_ORDER.push(TAB20[i]);

export const METHOD_INFO = {
  single: {
    key: 'single',
    label: 'Single',
    valid_for_gower: true,
    source_in_notebook: true,
    note: 'Single linkage (nearest neighbour). Valid for any dissimilarity, including Gower.',
  },
  complete: {
    key: 'complete',
    label: 'Complete',
    valid_for_gower: true,
    source_in_notebook: true,
    note: 'Complete linkage (farthest neighbour). Valid for any dissimilarity, including Gower.',
  },
  average: {
    key: 'average',
    label: 'Average',
    valid_for_gower: true,
    source_in_notebook: true,
    note: 'UPGMA average linkage. Valid for any dissimilarity, including Gower.',
  },
  weighted: {
    key: 'weighted',
    label: 'Weighted',
    valid_for_gower: true,
    source_in_notebook: false,
    note: 'WPGMA weighted average linkage. Valid for any dissimilarity, including Gower.',
  },
  ward: {
    key: 'ward',
    label: 'Ward*',
    valid_for_gower: false,
    source_in_notebook: true,
    note: 'Ward linkage assumes squared Euclidean distances. Gower dissimilarity is not Euclidean in general, so Ward heights and memberships must be read with caution. It is provided because the source notebook computes Ward as well.',
  },
};

export function methodsList() {
  return LINKAGE_METHODS.map((key) => ({ ...METHOD_INFO[key], default: key === DEFAULT_METHOD }));
}

export class EngineError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

// ------------------------------------------------------------------ helpers

function pyRound(x) {
  const f = x - Math.floor(x);
  if (f === 0.5) {
    const fl = Math.floor(x);
    return fl % 2 === 0 ? fl : fl + 1;
  }
  return Math.round(x);
}

function pyRoundTo(x, digits) {
  const factor = 10 ** digits;
  return pyRound(x * factor) / factor;
}

function fmtG(x, precision = 4) {
  if (!Number.isFinite(x)) return String(x);
  if (x === 0) return '0';
  const exp = Math.floor(Math.log10(Math.abs(x)));
  if (exp < -4 || exp >= precision) {
    const mant = x / 10 ** exp;
    const text = mant.toFixed(precision - 1).replace(/\.?0+$/, '');
    const sign = exp < 0 ? '-' : '+';
    const abs = Math.abs(exp);
    return `${text}e${sign}${abs < 10 ? `0${abs}` : abs}`;
  }
  const decimals = Math.max(0, precision - 1 - exp);
  let text = x.toFixed(decimals);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text;
}

function pyRepr(value) {
  if (typeof value === 'string') {
    const escaped = value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    return `'${escaped}'`;
  }
  return String(value);
}

function hexToRgb(color) {
  const c = color.replace(/^#/, '');
  return [
    parseInt(c.slice(0, 2), 16) / 255.0,
    parseInt(c.slice(2, 4), 16) / 255.0,
    parseInt(c.slice(4, 6), 16) / 255.0,
  ];
}

function rgbToHex(rgb) {
  return `#${rgb.map((c) => Math.max(0, Math.min(255, pyRound(c * 255)))
    .toString(16).padStart(2, '0')).join('')}`;
}

function relativeLuminance(color) {
  const [r, g, b] = hexToRgb(color);
  const lin = [r, g, b].map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function mix(colorA, colorB, t) {
  const a = hexToRgb(colorA);
  const b = hexToRgb(colorB);
  return rgbToHex([0, 1, 2].map((i) => a[i] * (1 - t) + b[i] * t));
}

export function inkColor(color) {
  if (color.toLowerCase() === SINGLETON_COLOR) return '#6b7280';
  let out = color.toLowerCase();
  if (relativeLuminance(out) <= 0.20) return out;
  let t = 0.08;
  while (t < 0.78 && relativeLuminance(out) > 0.20) {
    out = mix(color, '#0b1220', t);
    t += 0.08;
  }
  return out;
}

function hsvToRgb(h, s, v) {
  const h6 = h * 6;
  const i = Math.floor(h6);
  const f = h6 - i;
  const p = v * (1 - s);
  const q = v * (1 - s * f);
  const t = v * (1 - s * (1 - f));
  switch (i % 6) {
    case 0: return [v, t, p];
    case 1: return [q, v, p];
    case 2: return [p, v, t];
    case 3: return [p, q, v];
    case 4: return [t, p, v];
    default: return [v, p, q];
  }
}

export function clusterPalette(clusterSizes) {
  const palette = new Map();
  let order = 0;
  const ids = Array.from(clusterSizes.keys()).sort((a, b) => a - b);
  for (const cid of ids) {
    let col;
    if (clusterSizes.get(cid) === 1) {
      col = SINGLETON_COLOR;
    } else {
      if (order < CLUSTER_PALETTE_ORDER.length) {
        col = CLUSTER_PALETTE_ORDER[order];
      } else {
        const hue = (order * 0.618034) % 1.0;
        col = rgbToHex(hsvToRgb(hue, 0.7, 0.9));
      }
      order += 1;
    }
    palette.set(cid, { color: col, ink_color: inkColor(col) });
  }
  return palette;
}

export function computeXMax(maxHeight, cutoff = 0.0, sliderMax = DEFAULT_SLIDER_MAX) {
  const x = Math.max(Number(maxHeight), Number(cutoff), Number(sliderMax)) * 1.04;
  if (x <= 1.0) return Math.ceil(x * 20 - 1e-9) / 20.0;
  return pyRoundTo(x, 4);
}

export function axisStep(xMax) {
  return xMax <= 1.01 ? 0.1 : pyRoundTo(xMax / 10.0, 2);
}

// ------------------------------------------------------------- CSV reading

function decodeCsv(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      return new TextDecoder('latin1').decode(bytes);
    }
  }
}

export function parseCsvText(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      if (row.length === 0 && field === '') {
        rows.push([]);
      } else {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = '';
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const FLOAT_RE = /^[+-]?((\d+(\.\d*)?)|(\.\d+))([eE][+-]?\d+)?$/;
const INF_RE = /^[+-]?(inf|infinity)$/i;

function pyFloat(text) {
  const s = text.trim();
  if (FLOAT_RE.test(s)) return Number(s);
  if (INF_RE.test(s)) return s.startsWith('-') ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(s)) return NaN;
  return null;
}

export function emptyReport(filename) {
  return {
    filename,
    valid: false,
    status: 'invalid',
    errors: [],
    warnings: [],
    n_compounds: 0,
    rows: 0,
    columns: 0,
    square: false,
    labels_match: false,
    missing_count: 0,
    missing_examples: [],
    nonfinite_count: 0,
    nonfinite_examples: [],
    duplicate_names: [],
    duplicate_count: 0,
    empty_name_count: 0,
    symmetric: null,
    max_asymmetry: null,
    diagonal_zero: null,
    max_diagonal: null,
    range_valid: null,
    gower_min: null,
    gower_max: null,
    gower_mean: null,
    matrix_min: null,
    matrix_max: null,
    ragged_rows: 0,
    tolerance: TOL,
  };
}

/** Validate Gower distance CSV bytes. Returns { report, validated }. */
export function validateCsvBytes(bytes, filename) {
  const report = emptyReport(filename);
  const errors = report.errors;
  if (!bytes || bytes.length === 0) {
    errors.push('The file is empty.');
    return { report, validated: null };
  }
  let text;
  try {
    text = decodeCsv(bytes);
  } catch (exc) {
    errors.push(`CSV parsing failed: ${exc}`);
    return { report, validated: null };
  }
  if (!text.trim()) {
    errors.push('The file is empty.');
    return { report, validated: null };
  }
  let rows = parseCsvText(text);
  while (rows.length && !rows[rows.length - 1].some((cell) => String(cell).trim() !== '')) rows.pop();
  if (!rows.length) {
    errors.push('The file is empty.');
    return { report, validated: null };
  }
  if (rows.length < 2) {
    errors.push('At least 2 compounds are required (header row plus data rows).');
    return { report, validated: null };
  }

  const header = rows[0];
  const dataRows = rows.slice(1);
  const nrows = dataRows.length;
  const ncols = header.length - 1;
  report.rows = nrows;
  report.columns = ncols;
  report.n_compounds = nrows;
  if (ncols < 0) {
    errors.push('Header row is missing compound column labels.');
    return { report, validated: null };
  }
  const colNames = header.slice(1).map((c) => String(c).trim());
  const rowNames = dataRows.map((r) => (r.length > 0 ? String(r[0]).trim() : ''));

  const expectedFields = ncols + 1;
  const ragged = [];
  dataRows.forEach((r, i) => { if (r.length !== expectedFields) ragged.push(i + 2); });
  report.ragged_rows = ragged.length;
  if (ragged.length) {
    errors.push(
      `Malformed CSV: ${ragged.length} row(s) do not have ${expectedFields} fields `
      + `(first at line ${ragged[0]}).`,
    );
  }

  const emptyPositions = [];
  rowNames.forEach((name, i) => { if (!name) emptyPositions.push(i + 1); });
  colNames.forEach((name, j) => { if (!name) emptyPositions.push(`column ${j + 1}`); });
  report.empty_name_count = emptyPositions.length;
  if (emptyPositions.length) {
    errors.push(`Empty compound name(s) found: ${emptyPositions.slice(0, 5).join(', ')}`);
  }

  const rowCounts = new Map();
  const colCounts = new Map();
  for (const n of rowNames) rowCounts.set(n, (rowCounts.get(n) || 0) + 1);
  for (const n of colNames) colCounts.set(n, (colCounts.get(n) || 0) + 1);
  const dupRows = Array.from(rowCounts.entries()).filter(([k, v]) => v > 1 && k !== '').map(([k]) => k).sort();
  const dupCols = Array.from(colCounts.entries()).filter(([k, v]) => v > 1 && k !== '').map(([k]) => k).sort();
  const duplicates = Array.from(new Set([...dupRows, ...dupCols])).sort();
  report.duplicate_names = duplicates;
  report.duplicate_count = duplicates.length;
  if (duplicates.length) {
    const shown = duplicates.slice(0, 10).join(', ') + (duplicates.length > 10 ? '…' : '');
    errors.push(`Duplicate compound names: ${shown}`);
  }

  const square = nrows === ncols;
  report.square = square;
  if (!square) {
    errors.push(
      `Matrix is not square: ${nrows} rows × ${ncols} columns. `
      + 'The first column must contain compound names and the first row must contain the same names.',
    );
  }

  let labelsMatch = square && rowNames.length > 0 && rowNames.every((v, i) => v === colNames[i]);
  if (square && rowNames.length === 0 && colNames.length === 0) labelsMatch = true;
  report.labels_match = labelsMatch;
  if (square && !labelsMatch) {
    let mismatch = null;
    for (let i = 0; i < Math.min(rowNames.length, colNames.length); i += 1) {
      if (rowNames[i] !== colNames[i]) {
        mismatch = i;
        break;
      }
    }
    if (mismatch !== null) {
      errors.push(
        'Row labels do not match column labels '
        + `(position ${mismatch + 1}: row '${rowNames[mismatch]}' vs column '${colNames[mismatch]}').`,
      );
    } else {
      errors.push('Row labels do not match column labels.');
    }
  }

  const values = new Float64Array(nrows * ncols).fill(NaN);
  let missingCount = 0;
  let nonfiniteCount = 0;
  const missingExamples = [];
  const nonfiniteExamples = [];
  if (!ragged.length) {
    for (let i = 0; i < nrows; i += 1) {
      const cells = dataRows[i].slice(1);
      for (let j = 0; j < ncols; j += 1) {
        const raw = j < cells.length ? cells[j] : '';
        const s = String(raw).trim();
        if (s === '') {
          missingCount += 1;
          if (missingExamples.length < 8) {
            missingExamples.push({ row: i < rowNames.length ? rowNames[i] : i + 1, column: j < colNames.length ? colNames[j] : j + 1, value: raw });
          }
          continue;
        }
        const v = pyFloat(s);
        if (v === null || Number.isNaN(v)) {
          missingCount += 1;
          if (missingExamples.length < 8) {
            missingExamples.push({ row: i < rowNames.length ? rowNames[i] : i + 1, column: j < colNames.length ? colNames[j] : j + 1, value: raw });
          }
          continue;
        }
        values[i * ncols + j] = v;
        if (!Number.isFinite(v)) {
          nonfiniteCount += 1;
          if (nonfiniteExamples.length < 8) {
            nonfiniteExamples.push({ row: i < rowNames.length ? rowNames[i] : i + 1, column: j < colNames.length ? colNames[j] : j + 1, value: raw });
          }
        }
      }
    }
  }
  report.missing_count = missingCount;
  report.missing_examples = missingExamples;
  report.nonfinite_count = nonfiniteCount;
  report.nonfinite_examples = nonfiniteExamples;

  if (missingCount) {
    const first = missingExamples[0];
    errors.push(
      `${missingCount} missing or non-numeric cell(s). `
      + `Example: row '${first.row}', column '${first.column}' = ${pyRepr(first.value)}.`,
    );
  }
  if (nonfiniteCount) errors.push(`${nonfiniteCount} non-finite value(s) (inf) found.`);
  if (nrows < 2) errors.push('At least 2 compounds are required.');

  const canCheck = square && nrows >= 1 && !ragged.length && missingCount === 0 && nonfiniteCount === 0;
  if (canCheck) {
    let maxAsym = 0;
    let maxDiag = 0;
    let matrixMin = Infinity;
    let matrixMax = -Infinity;
    let gowerMin = Infinity;
    let gowerMax = -Infinity;
    let gowerSum = 0;
    let gowerCount = 0;
    for (let i = 0; i < nrows; i += 1) {
      for (let j = 0; j < ncols; j += 1) {
        const v = values[i * ncols + j];
        if (v < matrixMin) matrixMin = v;
        if (v > matrixMax) matrixMax = v;
        const diff = Math.abs(v - values[j * ncols + i]);
        if (diff > maxAsym) maxAsym = diff;
        if (i === j && Math.abs(v) > maxDiag) maxDiag = Math.abs(v);
        if (i < j) {
          if (v < gowerMin) gowerMin = v;
          if (v > gowerMax) gowerMax = v;
          gowerSum += v;
          gowerCount += 1;
        }
      }
    }
    const symmetric = maxAsym <= TOL;
    const diagonalZero = maxDiag <= TOL;
    const rangeValid = matrixMin >= -TOL && matrixMax <= 1.0 + TOL;
    const gowerMean = gowerCount ? gowerSum / gowerCount : 0;
    Object.assign(report, {
      symmetric,
      max_asymmetry: maxAsym,
      diagonal_zero: diagonalZero,
      max_diagonal: maxDiag,
      range_valid: rangeValid,
      gower_min: gowerCount ? gowerMin : 0.0,
      gower_max: gowerCount ? gowerMax : 0.0,
      gower_mean: gowerMean,
      matrix_min: matrixMin,
      matrix_max: matrixMax,
    });
    if (!symmetric) {
      errors.push(
        `Matrix is not symmetric (max |M − Mᵀ| = ${fmtG(maxAsym, 4)} > ${fmtG(TOL, 4)}). `
        + 'The tolerance is 1e-6.',
      );
    }
    if (!diagonalZero) errors.push(`Diagonal is not zero (max |diag| = ${fmtG(maxDiag, 4)} > ${fmtG(TOL, 4)}).`);
    if (!rangeValid) {
      errors.push(`Values are outside the [0, 1] Gower range: ${fmtG(matrixMin, 6)} to ${fmtG(matrixMax, 6)}.`);
    }
  }

  const valid = errors.length === 0;
  report.valid = valid;
  report.status = valid ? 'valid' : 'invalid';
  if (!valid) return { report, validated: null };

  const n = nrows;
  const sym = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      sym[i * n + j] = i === j ? 0.0 : (values[i * ncols + j] + values[j * ncols + i]) / 2.0;
    }
  }
  const condensed = new Float64Array((n * (n - 1)) / 2);
  let k = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      condensed[k] = sym[i * n + j];
      k += 1;
    }
  }
  return { report, validated: { names: rowNames, n, sym, condensed } };
}

// ----------------------------------------------------------------- datasets

export function randomHex(length = 12) {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, length);
}

export function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function buildDataset(validated, report, filename, source) {
  const { names, n, condensed } = validated;
  return {
    id: randomHex(12),
    filename,
    source,
    names: names.slice(),
    n,
    condensed,
    report,
    loaded_at: nowIso(),
  };
}

export function datasetMeta(ds) {
  return {
    id: ds.id,
    filename: ds.filename,
    source: ds.source,
    n_compounds: ds.names.length,
    rows: ds.n,
    columns: ds.n,
    matrix_type: 'Gower distance',
    loaded_at: ds.loaded_at,
    range_min: ds.report.gower_min ?? null,
    range_max: ds.report.gower_max ?? null,
    range_mean: ds.report.gower_mean ?? null,
    missing_count: ds.report.missing_count ?? 0,
    compounds: ds.names.slice(),
  };
}

export function serializeDataset(ds) {
  return JSON.stringify({
    id: ds.id,
    filename: ds.filename,
    source: ds.source,
    names: ds.names,
    condensed: Array.from(ds.condensed),
    report: ds.report,
    loaded_at: ds.loaded_at,
  });
}

export function deserializeDataset(text) {
  const raw = JSON.parse(text);
  if (!raw || !Array.isArray(raw.names) || !Array.isArray(raw.condensed)) return null;
  const n = raw.names.length;
  return {
    id: raw.id,
    filename: raw.filename,
    source: raw.source,
    names: raw.names.map(String),
    n,
    condensed: Float64Array.from(raw.condensed),
    report: raw.report,
    loaded_at: raw.loaded_at,
    index: new Map(raw.names.map((name, i) => [String(name), i])),
  };
}

export function defaultReferences(names) {
  const lowered = new Map();
  for (const name of names) lowered.set(name.toLowerCase(), name);
  const found = [];
  for (const cand of DEFAULT_REFERENCE_CANDIDATES) {
    const actual = lowered.get(cand.toLowerCase());
    if (actual && !found.includes(actual)) found.push(actual);
  }
  return found;
}

function datasetIndex(ds) {
  if (!ds.index) ds.index = new Map(ds.names.map((name, i) => [name, i]));
  return ds.index;
}

export function normalizeReferences(ds, references) {
  if (references === null || references === undefined) return [];
  let refs = references;
  if (typeof refs === 'string') refs = [refs];
  if (!Array.isArray(refs)) throw new EngineError('References must be a list of compound names.');
  const index = datasetIndex(ds);
  const out = [];
  const unknown = [];
  const seen = new Set();
  for (const raw of refs) {
    const name = String(raw).trim();
    if (!name || seen.has(name)) continue;
    if (!index.has(name)) {
      unknown.push(name);
      continue;
    }
    seen.add(name);
    out.push(name);
  }
  if (unknown.length) {
    const shown = unknown.slice(0, 10).join(', ') + (unknown.length > 10 ? '…' : '');
    throw new EngineError(`Unknown reference compound(s): ${shown}`);
  }
  return out;
}

export function validateMethod(method) {
  if (!Object.prototype.hasOwnProperty.call(METHOD_INFO, method)) {
    throw new EngineError(`Unknown linkage method '${method}'. Available: ${LINKAGE_METHODS.join(', ')}.`);
  }
  return method;
}

export function validateCutoff(cutoff) {
  let value;
  if (typeof cutoff === 'number') value = cutoff;
  else if (typeof cutoff === 'string' && cutoff.trim() !== '') value = Number(cutoff);
  else if (typeof cutoff === 'boolean') value = cutoff ? 1 : 0;
  else throw new EngineError('Cut height must be a number.');
  if (Number.isNaN(value)) throw new EngineError('Cut height must be a number.');
  if (!Number.isFinite(value) || value < 0.0 || value > MAX_CUTOFF) {
    throw new EngineError(`Cut height must be between 0 and ${fmtG(MAX_CUTOFF, 4)}.`);
  }
  return value;
}

export function computeLinkage(ds, method) {
  validateMethod(method);
  const started = performance.now();
  const Z = computeOrderedLinkage(ds.condensed, ds.n, method);
  const elapsed = performance.now() - started;
  return { Z, elapsed };
}

export function linkagePayload(ds, Z, method, cacheHit, computeMs) {
  const n = ds.n;
  if (n < 2) throw new EngineError('At least 2 compounds are required for clustering.');
  const leafOrder = leavesList(Z, n);
  const merges = Z.map((row, i) => ({
    id: n + i,
    left: row[0],
    right: row[1],
    height: row[2],
    size: row[3],
  }));
  let maxHeight = -Infinity;
  for (const m of merges) if (m.height > maxHeight) maxHeight = m.height;
  const cophenetic = copheneticCorrelation(Z, ds.condensed, n);
  const xMax = computeXMax(maxHeight, DEFAULT_CUTOFF, DEFAULT_SLIDER_MAX);
  return {
    method,
    method_info: METHOD_INFO[method],
    n,
    root: 2 * n - 2,
    leaf_order: leafOrder,
    merges,
    max_height: maxHeight,
    cophenetic,
    x_max: xMax,
    axis_step: axisStep(xMax),
    optimal_leaf_ordering: true,
    linkage_computed: !cacheHit,
    compute_ms: pyRoundTo(Number(computeMs), 3),
  };
}

// ------------------------------------------------------------- cutting etc.

function membersByCluster(ds, labels) {
  const members = new Map();
  for (let i = 0; i < labels.length; i += 1) {
    const cid = labels[i];
    if (!members.has(cid)) members.set(cid, []);
    members.get(cid).push(ds.names[i]);
  }
  for (const list of members.values()) list.sort();
  return members;
}

function countValues(labels) {
  const counter = new Map();
  for (const x of labels) counter.set(x, (counter.get(x) || 0) + 1);
  return counter;
}

export function analyze(ds, Z, method, cutoff, references, linkageComputed = false, sliderMax = DEFAULT_SLIDER_MAX) {
  validateMethod(method);
  cutoff = validateCutoff(cutoff);
  const refs = normalizeReferences(ds, references);
  const n = ds.n;
  const labels = fclusterDistance(Z, n, cutoff);
  const sizesCounter = countValues(labels);
  const palette = clusterPalette(sizesCounter);
  const membersBy = membersByCluster(ds, labels);
  const refRank = new Map(refs.map((name, i) => [name, i]));
  const index = datasetIndex(ds);

  const clusters = [];
  const referenceGroups = [];
  const clusterIds = Array.from(membersBy.keys()).sort((a, b) => a - b);
  for (const cid of clusterIds) {
    const members = membersBy.get(cid);
    const clusterRefs = members.filter((m) => refRank.has(m)).sort((a, b) => refRank.get(a) - refRank.get(b));
    const pal = palette.get(cid);
    const item = {
      id: cid,
      code: `C${cid}`,
      size: members.length,
      is_singleton: members.length === 1,
      color: pal.color,
      ink_color: pal.ink_color,
      references: clusterRefs,
      has_reference: clusterRefs.length > 0,
      status: clusterRefs.length ? 'Reference match' : 'No reference',
      members,
    };
    clusters.push(item);
    if (clusterRefs.length) {
      referenceGroups.push({
        cluster: cid,
        code: item.code,
        size: members.length,
        references: clusterRefs,
        color: item.color,
        ink_color: item.ink_color,
        members,
      });
    }
  }

  const referenceInfo = refs.map((name) => {
    const cid = labels[index.get(name)];
    const pal = palette.get(cid);
    return {
      name,
      cluster: cid,
      code: `C${cid}`,
      cluster_size: sizesCounter.get(cid),
      color: pal.color,
      ink_color: pal.ink_color,
    };
  });

  let maxHeight = -Infinity;
  let mergesIncluded = 0;
  for (const row of Z) {
    if (row[2] > maxHeight) maxHeight = row[2];
    if (row[2] <= cutoff) mergesIncluded += 1;
  }
  const xMax = computeXMax(maxHeight, cutoff, Math.max(DEFAULT_SLIDER_MAX, Number(sliderMax) || 0));
  let singletonCount = 0;
  let largest = 0;
  for (const size of sizesCounter.values()) {
    if (size === 1) singletonCount += 1;
    if (size > largest) largest = size;
  }
  const compoundCluster = {};
  for (let i = 0; i < n; i += 1) compoundCluster[ds.names[i]] = labels[i];

  return {
    method,
    method_info: METHOD_INFO[method],
    cutoff,
    n,
    cluster_count: membersBy.size,
    singleton_count: singletonCount,
    largest_cluster_size: largest,
    clusters,
    reference_groups: referenceGroups,
    reference_info: referenceInfo,
    references: refs,
    compound_cluster: compoundCluster,
    leaf_cluster: labels,
    merges_included: mergesIncluded,
    max_height: maxHeight,
    x_max: xMax,
    axis_step: axisStep(xMax),
    optimal_leaf_ordering: true,
    linkage_computed: Boolean(linkageComputed),
  };
}

function sortedUnion(a, b) {
  return Array.from(new Set([...a, ...b])).sort();
}

function sortedIntersection(lists) {
  if (!lists.length) return [];
  let acc = new Set(lists[0]);
  for (const s of lists.slice(1)) acc = new Set(Array.from(acc).filter((x) => s.has(x)));
  return Array.from(acc).sort();
}

export function compareCutoffs(ds, Z, method, cutoffs, references, linkageComputed = false) {
  validateMethod(method);
  const refs = normalizeReferences(ds, references);
  if (cutoffs === null || cutoffs === undefined) cutoffs = [];
  if (!Array.isArray(cutoffs)) throw new EngineError('Cut heights must be a list of numbers.');
  const cleaned = [];
  for (const raw of cutoffs) {
    const value = validateCutoff(raw);
    if (!cleaned.includes(value)) cleaned.push(value);
  }
  const sortedCutoffs = cleaned.slice().sort((a, b) => a - b);
  if (!sortedCutoffs.length) throw new EngineError('Add at least one cut height to compare.');
  if (sortedCutoffs.length > MAX_COMPARISON_CUTOFFS) {
    throw new EngineError(`Compare at most ${MAX_COMPARISON_CUTOFFS} cut heights at once.`);
  }
  const n = ds.n;
  const index = datasetIndex(ds);
  const rows = [];
  const perCut = [];
  let prevMembers = null;
  let prevInfo = null;

  for (const cutoff of sortedCutoffs) {
    const labels = fclusterDistance(Z, n, cutoff);
    const sizesCounter = countValues(labels);
    const palette = clusterPalette(sizesCounter);
    const membersBy = membersByCluster(ds, labels);

    const info = {};
    for (const name of refs) {
      const cid = labels[index.get(name)];
      const pal = palette.get(cid);
      info[name] = {
        cluster: cid,
        code: `C${cid}`,
        size: sizesCounter.get(cid),
        color: pal.color,
        ink_color: pal.ink_color,
      };
    }

    const grouped = new Map();
    for (const name of refs) {
      const cid = info[name].cluster;
      if (!grouped.has(cid)) grouped.set(cid, []);
      grouped.get(cid).push(name);
    }
    const groups = Array.from(grouped.keys()).sort((a, b) => a - b).map((cid) => {
      const pal = palette.get(cid);
      return {
        cluster: cid,
        code: `C${cid}`,
        size: sizesCounter.get(cid),
        color: pal.color,
        ink_color: pal.ink_color,
        references: grouped.get(cid),
      };
    });

    const changes = [];
    if (prevMembers && prevInfo) {
      for (const group of groups) {
        const grefs = group.references;
        const cid = group.cluster;
        const currSet = new Set(membersBy.get(cid));
        const prevCids = new Set(grefs.map((r) => prevInfo[r].cluster));
        if (prevCids.size === 1) {
          const pcid = Array.from(prevCids)[0];
          const pset = new Set(prevMembers.get(pcid));
          const added = Array.from(currSet).filter((x) => !pset.has(x)).sort();
          const removed = Array.from(pset).filter((x) => !currSet.has(x)).sort();
          const unionSet = sortedUnion(Array.from(currSet), Array.from(pset));
          const inter = Array.from(currSet).filter((x) => pset.has(x));
          changes.push({
            references: grefs,
            cluster: cid,
            code: group.code,
            kind: grefs.length > 1 ? 'same_group' : 'continuing',
            size_before: pset.size,
            size_after: currSet.size,
            added,
            removed,
            jaccard: unionSet.length ? pyRoundTo(inter.length / unionSet.length, 4) : 1.0,
            previous_clusters: [pcid],
          });
        } else {
          const prevSorted = Array.from(prevCids).sort((a, b) => a - b);
          let prevUnion = new Set();
          for (const pcid of prevSorted) prevUnion = new Set([...prevUnion, ...prevMembers.get(pcid)]);
          const currUnion = sortedUnion(Array.from(currSet), Array.from(prevUnion));
          const inter = Array.from(currSet).filter((x) => prevUnion.has(x));
          changes.push({
            references: grefs,
            cluster: cid,
            code: group.code,
            kind: 'merged',
            size_before: prevUnion.size,
            size_after: currSet.size,
            added: Array.from(currSet).filter((x) => !prevUnion.has(x)).sort(),
            removed: Array.from(prevUnion).filter((x) => !currSet.has(x)).sort(),
            jaccard: currUnion.length ? pyRoundTo(inter.length / currUnion.length, 4) : 1.0,
            previous_clusters: prevSorted,
          });
        }
      }
    }

    let singletonCount = 0;
    let largest = 0;
    for (const size of sizesCounter.values()) {
      if (size === 1) singletonCount += 1;
      if (size > largest) largest = size;
    }
    rows.push({
      cutoff,
      cluster_count: sizesCounter.size,
      singleton_count: singletonCount,
      largest_cluster_size: largest,
      reference_groups: groups,
      reference_info: info,
      changes,
    });
    perCut.push({ cutoff, labels, sizes: sizesCounter, members: membersBy, palette });
    prevMembers = membersBy;
    prevInfo = info;
  }

  const stability = refs.map((name) => {
    const idx = index.get(name);
    const together = [];
    const memberSets = [];
    const trajectory = [];
    for (const entry of perCut) {
      const cid = entry.labels[idx];
      const members = entry.members.get(cid);
      const mset = new Set(members);
      memberSets.push(mset);
      const co = refs.filter((other) => other !== name && entry.labels[index.get(other)] === cid);
      together.push(new Set(co));
      const pal = entry.palette.get(cid);
      trajectory.push({
        cutoff: entry.cutoff,
        cluster: cid,
        code: `C${cid}`,
        size: mset.size,
        grouped_with: co,
        color: pal.color,
        ink_color: pal.ink_color,
      });
    }
    const groupedAll = together.length ? sortedIntersection(together) : [];
    const groupedAny = together.length ? Array.from(together.reduce((acc, s) => new Set([...acc, ...s]), new Set())).sort() : [];
    const stable = memberSets.every((s) => s.size === memberSets[0].size && Array.from(s).every((x) => memberSets[0].has(x)));
    return {
      reference: name,
      trajectory,
      grouped_with_all_cutoffs: groupedAll,
      grouped_with_any_cutoff: groupedAny,
      member_set_stable: stable,
    };
  });

  return {
    method,
    method_info: METHOD_INFO[method],
    n,
    cutoffs: sortedCutoffs,
    references: refs,
    rows,
    stability,
    optimal_leaf_ordering: true,
    linkage_computed: Boolean(linkageComputed),
  };
}

export function defaults(ds) {
  return {
    method: DEFAULT_METHOD,
    cutoff: DEFAULT_CUTOFF,
    slider_min: DEFAULT_SLIDER_MIN,
    slider_max: DEFAULT_SLIDER_MAX,
    slider_step: DEFAULT_SLIDER_STEP,
    references: ds ? defaultReferences(ds.names) : [],
    comparison_cutoffs: DEFAULT_COMPARISON_CUTOFFS.slice(),
    method_order: LINKAGE_METHODS.slice(),
  };
}
