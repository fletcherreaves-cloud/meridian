// @ts-nocheck
// ── Scoring cutoffs editor: the pure half (card req-1797474900005, item 6, 2026-12-17) ──────────────
// Everything the Colors editor decides without a screen: which metrics are listed, what unit each cutoff is
// typed in, what the effective cutoff for a month is and where it came from, and how a typed value becomes
// a stored one. The screen (src/views/scoring-cutoffs-editor.js) only renders this and calls the save.
//
// Stored values are "points" exactly as the workbook shows them (0.25 = a quarter point; percent-of-target
// metrics store the percent, 3 = 3%; seconds and TPPH store the number). normalizeCutoff() in
// scoring-rulebook.js turns a stored value into the app's units when it reads, so nothing here changes how
// anything is colored. A NULL stored value is a blank = NO yellow, and a blank is never zero.
//
// Precedence is unchanged: a stored row for the metric (upload or app edit) is the whole answer, a null row
// meaning no yellow; with no row, the D5 starting band; with neither, no yellow.
import { cutoffKind, RULEBOOK_STARTING_BANDS } from './scoring-rulebook.js';
import { TOL_METRICS } from './tolerance-status.js';

// Every metric the Settings tab reader can map (src/parsers/scoring-cutoffs.js LABEL_RULES), in the order the
// workbook and the Scorecard read: speed, labor, food, then the rest.
const METRIC_ORDER = ['oepe', 'park', 'kvst', 'kvsu', 'r2p', 'tpph', 'labor', 'crewlbr', 'fob', 'fobTot', 'baseFd',
  'compW', 'rawW', 'cond', 'empMl', 'statV', 'disc', 'opsupply', 'sales', 'osat', 'osatB2B'];
const EXTRA_LABELS = { kvsu: 'KVS usage', opsupply: 'Ops Supplies', sales: 'Sales vs last year', osat: 'OSAT', osatB2B: 'OSAT B2B' };

export function metricLabel(metric) {
  if (EXTRA_LABELS[metric]) return EXTRA_LABELS[metric];
  const m = TOL_METRICS.find(x => x.id === metric);
  return m ? m.l : metric;
}

/** 'points' | 'percent of target' | 'number' -- what the typed cutoff means for this metric. */
export function unitWords(metric) {
  const k = cutoffKind(metric);
  return k === 'pp' ? 'points' : k === 'rel' ? 'percent of target' : 'number';
}

// A short suffix for a number on screen, in the workbook's own terms.
export function unitSuffix(metric) {
  const k = cutoffKind(metric);
  if (k === 'pp') return ' pt';
  if (k === 'rel') return '% of target';
  return ['oepe', 'kvst', 'r2p'].includes(metric) ? ' sec' : '';
}

export const SCORED_METRICS = Object.freeze(METRIC_ORDER.map(id => Object.freeze({ id, label: metricLabel(id), unit: unitWords(id) })));

const round6 = n => Math.round(n * 1e6) / 1e6;

/** The D5 starting band expressed in the stored ("points") unit, or null when the metric has no band. */
export function startingBandStored(metric) {
  const b = RULEBOOK_STARTING_BANDS[metric];
  if (!b) return null;
  // The band is in the app's units (labor 0.005 = a fraction); the stored cutoff is in the workbook's units (0.5
  // points). cutoffKind says which conversion applies, the same one normalizeCutoff() undoes on read. (The band's
  // own `kind` is 'abs' for labor, FOB and OSAT, so it cannot be used for this.)
  return round6(cutoffKind(metric) === 'abs' ? b.v : b.v * 100);
}

/** "0.5 pt", "10 sec", "3% of target", "5" -- a stored value for display. null -> null (caller words the blank). */
export function formatStored(metric, v) {
  if (v == null || !Number.isFinite(+v)) return null;
  return String(round6(+v)) + unitSuffix(metric);
}

export const SOURCE_LABELS = Object.freeze({ upload: 'Upload', app: 'App edit', band: 'Starting band', none: 'None set' });

/**
 * One editor row per scored metric for a month.
 * @param rows  stored scoring_cutoffs rows [{metric, year, month, yellow_up_to, source, updated_at, updated_by}]
 * @returns [{ id, label, unit, hasRow, value (stored unit or null), source:'upload'|'app'|'band'|'none', band, row }]
 */
export function editorRows(rows, year, month) {
  const mine = new Map();
  for (const r of rows || []) if (r && r.metric && +r.year === +year && +r.month === +month) mine.set(r.metric, r);
  return SCORED_METRICS.map(m => {
    const row = mine.get(m.id) || null;
    const band = startingBandStored(m.id);
    if (row) return { ...m, hasRow: true, value: row.yellow_up_to == null ? null : +row.yellow_up_to, source: row.source === 'app' ? 'app' : 'upload', band, row };
    if (band != null) return { ...m, hasRow: false, value: band, source: 'band', band, row: null };
    return { ...m, hasRow: false, value: null, source: 'none', band, row: null };
  });
}

/** Stored rows of the month that the reader could not map to a scored metric ('label:<slug>'). Read-only. */
export function unmappedRows(rows, year, month) {
  return (rows || []).filter(r => r && String(r.metric).startsWith('label:') && +r.year === +year && +r.month === +month);
}

/** The newest stored { year, month } (the one cutoffMapFromRows grades with), or null. */
export function newestMonth(rows) {
  let best = null;
  for (const r of rows || []) {
    if (!r || !r.metric || !r.year || !r.month) continue;
    const k = r.year * 100 + r.month;
    if (best == null || k > best.k) best = { k, year: +r.year, month: +r.month };
  }
  return best ? { year: best.year, month: best.month } : null;
}

/**
 * What the person typed -> { ok, value }. Blank = null = no yellow (never zero). A typed 0 is a real zero:
 * any miss at all is red.
 */
export function parseCutoffInput(metric, text) {
  const s = String(text == null ? '' : text).replace(/[%\s,]/g, '');
  if (s === '') return { ok: true, value: null };
  if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) return { ok: false, error: 'Type a number, or leave it blank for no yellow' };
  const n = parseFloat(s);
  if (!Number.isFinite(n) || n < 0) return { ok: false, error: 'A cutoff cannot be negative' };
  if (cutoffKind(metric) !== 'abs' && n > 100) return { ok: false, error: 'That is more than 100' };
  if (n > 1e6) return { ok: false, error: 'That number is too large' };
  return { ok: true, value: round6(n) };
}

/** The text an input shows for a stored value (blank for null). */
export function inputText(v) { return v == null ? '' : String(round6(+v)); }

/**
 * Pending typed text per metric -> the edits that really change something.
 * @param rowsForMonth  editorRows() output
 * @param typed         { metric: text }
 * @returns { edits:[{metric, value, from}], errors:{metric: message} }
 */
export function pendingEdits(rowsForMonth, typed) {
  const edits = [], errors = {};
  for (const r of rowsForMonth) {
    if (!typed || typed[r.id] === undefined) continue;
    const p = parseCutoffInput(r.id, typed[r.id]);
    if (!p.ok) { errors[r.id] = p.error; continue; }
    // Unchanged from what is stored (or from the band when nothing is stored) is not an edit.
    if (p.value === (r.value == null ? null : round6(r.value))) continue;
    edits.push({ metric: r.id, value: p.value, from: r.value });
  }
  return { edits, errors };
}
