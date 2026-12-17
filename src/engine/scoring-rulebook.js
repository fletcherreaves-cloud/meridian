// @ts-nocheck
// ── Scoring rulebook — ONE answer to "what color is this number?" ─────────────────────────────
// Card req-1797474900005 (first slice, 2026-12-17). Same pattern as cash-integrity.js: a panel does
// not decide its own green/yellow/red, it asks scoreColor().
//
// The rule (matches the monthly workbook):
//   green  = at target or better
//   yellow = the miss is within the metric's cutoff ("Yellow up to" on the workbook's Settings tab)
//   red    = beyond that
//   a BLANK cutoff (null) = no yellow: green or red only
//
// Where the cutoff comes from, in this order:
//   1. `cutoffs` — the Settings-tab values from the upload (ds.scoringCutoffs). If the metric has an entry
//      there, that entry is the whole answer, a null entry meaning "blank, no yellow". The bands below
//      are never consulted for it.
//   2. `bands` — this module's own starting bands, for a metric the upload says nothing about.
//   3. nothing — green or red only.
//
// Units: values are in the app's own units (percent metrics as fractions, OEPE in seconds). Cutoffs and
// bands are the allowed miss in those same units, EXCEPT kind 'rel' which is a fraction of the target
// (Ops Supplies: percent over target dollars; Sales vs last year). normalizeCutoff() converts the
// workbook's "points" into these units.
import { tolDirectionFor, TOL_METRICS } from './tolerance-status.js';
import { weightedMean } from './weighted.js';

// ⚠️ OWNER DECISION D5 (2026-12-16) STARTING VALUES -- not final, pending Fletcher's edits. They stay code
// constants and are never written: the Colors editor (src/views/scoring-cutoffs-editor.js, behind
// canEditOfficialTargets) edits by storing a row in scoring_cutoffs for the month, and a stored row wins over
// the band. The editor shows these as the current value (source "Starting band") until a row exists.
export const RULEBOOK_STARTING_BANDS = Object.freeze({
  oepe:  Object.freeze({ kind: 'abs', v: 10 }),     // seconds
  labor: Object.freeze({ kind: 'abs', v: 0.005 }),  // 0.5 point
  fob:   Object.freeze({ kind: 'abs', v: 0.0025 }), // 0.25 point
  sales: Object.freeze({ kind: 'rel', v: 0.03 }),   // 3% of the comparison figure
  osat:  Object.freeze({ kind: 'abs', v: 0.02 }),   // 2 points (guest voice stores 0-1)
});

// Directions for metrics tolerance-status.js does not list. Everything else reuses tolDirectionFor.
const EXTRA_DIRECTION = Object.freeze({ osat: 'higher', osatB2B: 'higher', opsupply: 'lower', kvsu: 'higher', sales: 'higher', unex: 'lower' });

// The one place a color name becomes CSS, so a tile never picks its own green/amber/red.
export const SCORE_CSS = Object.freeze({ green: '#10b981', yellow: 'var(--warn)', red: 'var(--crit)' });
export const SCORE_FILL = Object.freeze({ green: 'var(--good-fill)', yellow: 'var(--warn-fill)', red: 'var(--crit-fill)' });

export function directionFor(metric) {
  return EXTRA_DIRECTION[metric] || tolDirectionFor(metric) || null;
}

// How the workbook's number turns into the allowed miss: 'pp' points -> fraction, 'rel' percent of target,
// 'abs' as written.
export function cutoffKind(metric) {
  if (metric === 'opsupply' || metric === 'sales') return 'rel';
  const m = TOL_METRICS.find(x => x.id === metric);
  if (m && m.unit === '%') return 'pp';
  if (metric === 'osat' || metric === 'osatB2B' || metric === 'kvsu' || metric === 'unex') return 'pp';
  return 'abs';
}

/** Workbook cell -> the rulebook's unit. null/blank/NaN stays null (= no yellow). */
export function normalizeCutoff(metric, raw) {
  if (raw == null || raw === '' || !Number.isFinite(+raw)) return null;
  const k = cutoffKind(metric);
  return k === 'abs' ? +raw : +raw / 100;
}

const EPS = 1e-9;

// The allowed miss for this metric, or null for "no yellow".
function allowedMiss(metric, target, cutoffs, bands) {
  let kind, v;
  if (cutoffs && Object.prototype.hasOwnProperty.call(cutoffs, metric)) {
    v = cutoffs[metric];
    kind = cutoffKind(metric);
  } else {
    const b = (bands || RULEBOOK_STARTING_BANDS)[metric];
    if (!b) return null;
    v = b.v; kind = b.kind;
  }
  if (v == null || !Number.isFinite(+v)) return null;
  return kind === 'rel' ? Math.abs(target) * +v : +v;
}

/**
 * 'green' | 'yellow' | 'red' | null (null = cannot grade: missing number or unknown direction).
 * @param {{metric:string, actual:number, target:number, direction?:'lower'|'higher', cutoffs?:object, bands?:object}} a
 */
export function scoreColor({ metric, actual, target, direction, cutoffs, bands }) {
  if (actual == null || target == null || !Number.isFinite(+actual) || !Number.isFinite(+target)) return null;
  const dir = direction || directionFor(metric);
  if (dir !== 'lower' && dir !== 'higher') return null;
  const miss = dir === 'lower' ? actual - target : target - actual;
  if (miss <= EPS) return 'green';
  const allowed = allowedMiss(metric, target, cutoffs, bands);
  if (allowed != null && miss <= allowed + EPS) return 'yellow';
  return 'red';
}

// Worst of several colors; null entries are ignored, all-null is null.
const RANK = { green: 0, yellow: 1, red: 2 };
export function worstColor(colors) {
  let w = null;
  for (const c of colors || []) if (c && (w == null || RANK[c] > RANK[w])) w = c;
  return w;
}

/** Stored rows [{metric, year, month, yellow_up_to}] -> { metric: allowedMiss|null } for the NEWEST stored month
 *  (the app grades the current period; an older month never fills a newer one's gaps). {} when none. */
export function cutoffMapFromRows(rows) {
  const rs = (rows || []).filter(r => r && r.metric && r.year && r.month);
  if (!rs.length) return {};
  const key = r => r.year * 100 + r.month;
  const top = Math.max(...rs.map(key));
  const out = {};
  for (const r of rs) if (key(r) === top) out[r.metric] = normalizeCutoff(r.metric, r.yellow_up_to);
  return out;
}

// ── Roll-up weighting, as the monthly workbooks do it ─────────────────────────────────────────
//   speed and satisfaction -> weighted by guest count
//   percents               -> weighted by sales
//   counts and sales       -> summed
//   comp roll-ups          -> comp stores only (rows with comp === true)
const GUEST_WEIGHTED = new Set(['oepe', 'park', 'kvst', 'kvsu', 'r2p', 'osat', 'osatB2B']);
const SUMMED = new Set(['sales', 'gc']);
export function rollupBasis(metric) {
  return SUMMED.has(metric) ? 'sum' : GUEST_WEIGHTED.has(metric) ? 'guests' : 'sales';
}

/** rows: [{ value, sales, guests, comp }]. Returns the patch/district figure, or null with no usable rows. */
export function rollupValue(metric, rows, { compOnly = false } = {}) {
  const use = (rows || []).filter(r => r && r.value != null && Number.isFinite(+r.value) && (!compOnly || r.comp === true));
  if (!use.length) return null;
  const basis = rollupBasis(metric);
  if (basis === 'sum') return use.reduce((a, r) => a + +r.value, 0);
  const w = basis === 'guests' ? (r => r.guests) : (r => r.sales);
  if (!use.some(r => +w(r) > 0)) return null; // never fall back to a plain mean of percents
  return weightedMean(use.filter(r => +w(r) > 0), r => +r.value, w);
}
