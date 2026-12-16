// @ts-nocheck
// ── Verify stored rows against an Operations Report export (owner-approved 2026-12-16) ──────────
// Owner: "it is paramount to me that these numbers match." Stored store-day rows can drift from the
// report they came from -- an in-progress capture that was never re-read, a parser bug fixed after the
// file was ingested -- and nothing told anyone. This compares a freshly parsed daily-grain export to
// what is stored, store-day by store-day and field by field, BEFORE anything is written.
//
// Pure: no I/O. The panel (views/export-verify.js) parses the file with the SAME parsers the upload
// path uses and reads the stored rows with the SAME loaders, so "match" means "matches what the app
// would show", not "matches some other copy".
import { unpadLoc } from '../constants.js';

// A field matches when it is within max(ABS_TOL, REL_TOL * |export|). Percent and dollar fields are both
// held to half a cent / 0.005 pt -- the owner's workbook reads to two decimals. Service times are whole
// seconds in the export, so a sub-second difference is rounding, not drift.
export const ABS_TOL = 0.005;
export const REL_TOL = 1e-6;
const SECONDS_FIELDS = new Set(['oepe', 'park', 'kvst', 'kvsu', 'r2p']);
export const SECONDS_TOL = 0.5;

const pad2 = n => String(n).padStart(2, '0');
export function dateKey(d) {
  if (d instanceof Date) return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return String(d || '').slice(0, 10);
}
const rowKey = r => `${unpadLoc(r.loc)}|${dateKey(r.date)}`;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
// Last-year columns are not verified: the Operations Report lets each export choose its own last-year basis
// (same calendar date vs 364-day trading day), so two honest exports of the same week carry different LY numbers.
// Measured 2026-12-16: stored LY on ops_sales_daily was the export's LY shifted by exactly one day.
export const isLastYearField = f => /LY$/.test(f);

/**
 * @param {string} table  label shown in the report ('ctrl_rows' | 'ops_rows' | 'ops_sales_daily')
 * @param {Array} exportRows  rows parsed from the export (camel shape, one per loc/date)
 * @param {Array} storedRows  rows loaded from the app (same camel shape)
 * @returns {{table, compared, matched, mismatches: Array, missingInStored: Array, onlyInStored: number, fields: number}}
 *   mismatches:      [{loc, date, field, exportValue, storedValue, delta}]
 *   missingInStored: [{loc, date}] store-days the export has and the app does not
 */
export function diffExportAgainstStored(table, exportRows, storedRows) {
  const stored = new Map();
  for (const r of storedRows || []) stored.set(rowKey(r), r);
  const exportKeys = new Set();
  const mismatches = [], missingInStored = [];
  let compared = 0, matched = 0, fields = 0;
  for (const e of exportRows || []) {
    if (!e || e.loc == null || !e.date) continue;
    const k = rowKey(e);
    if (exportKeys.has(k)) continue; // a store-day listed twice in one export: first wins, same as the upload path
    exportKeys.add(k);
    const s = stored.get(k);
    if (!s) { missingInStored.push({ loc: unpadLoc(e.loc), date: dateKey(e.date) }); continue; }
    compared++;
    let clean = true;
    for (const f of Object.keys(e)) {
      if (f === 'loc' || f === 'date' || isLastYearField(f)) continue;
      const ev = e[f];
      if (!isNum(ev)) continue; // only numbers the export actually carries are verified
      fields++;
      const sv = s[f];
      const tol = SECONDS_FIELDS.has(f) ? SECONDS_TOL : Math.max(ABS_TOL, REL_TOL * Math.abs(ev));
      if (!isNum(sv) || Math.abs(sv - ev) > tol) {
        clean = false;
        mismatches.push({ loc: unpadLoc(e.loc), date: dateKey(e.date), field: f, exportValue: ev, storedValue: isNum(sv) ? sv : null, delta: isNum(sv) ? sv - ev : null });
      }
    }
    if (clean) matched++;
  }
  let onlyInStored = 0;
  for (const k of stored.keys()) if (!exportKeys.has(k)) onlyInStored++;
  return { table, compared, matched, mismatches, missingInStored, onlyInStored, fields };
}

/** The date span the export covers, so stored rows outside it are not counted as "only in stored". */
export function exportSpan(rows) {
  let lo = null, hi = null;
  for (const r of rows || []) { const d = dateKey(r.date); if (!d) continue; if (!lo || d < lo) lo = d; if (!hi || d > hi) hi = d; }
  return lo ? { from: lo, to: hi } : null;
}
export function withinSpan(rows, span) {
  if (!span) return [];
  return (rows || []).filter(r => { const d = dateKey(r.date); return d >= span.from && d <= span.to; });
}

/** Plain-words verdict for the top of the panel. */
export function verdictLine(results) {
  const bad = results.reduce((a, r) => a + new Set(r.mismatches.map(m => `${m.loc}|${m.date}`)).size, 0);
  const missing = results.reduce((a, r) => a + r.missingInStored.length, 0);
  const compared = results.reduce((a, r) => a + r.compared, 0);
  if (!compared && !missing) return 'Nothing to compare: the export had no store-days this app could match.';
  if (!bad && !missing) return `All ${compared} store-days match the export. Nothing to fix.`;
  const parts = [];
  if (bad) parts.push(`${bad} store-day${bad === 1 ? '' : 's'} differ from the export`);
  if (missing) parts.push(`${missing} store-day${missing === 1 ? ' is' : 's are'} in the export but not stored`);
  return `${parts.join(' and ')}. Applying the export makes the app match it.`;
}

/** Rows that Apply would write: every export store-day that mismatched or is missing (never the ones already matching). */
export function rowsToApply(exportRows, results) {
  const want = new Set();
  for (const r of results) {
    for (const m of r.mismatches) want.add(`${r.table}|${m.loc}|${m.date}`);
    for (const m of r.missingInStored) want.add(`${r.table}|${m.loc}|${m.date}`);
  }
  return (table) => (exportRows[table] || []).filter(e => want.has(`${table}|${unpadLoc(e.loc)}|${dateKey(e.date)}`));
}
