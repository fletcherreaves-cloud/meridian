// @ts-nocheck
// ── FOB snapshot history: one shared "FOB for window [s,e]" lookup ──────────────────────────
// Owner ask (2026-12-17): keep every Operations Report FOB sheet searchable by day, and when a window is reported return the snapshot
// that matches the window, or the closest one if the right report was not uploaded in time.
//
// Measured facts this module is built on (memory/finding-fob-snapshot-history-2026-12-17.md):
//  * The FOB sheet ignores the report's own date range. It is month-to-date through the day BEFORE the day it was generated, whatever
//    end date was picked. So the lookup keys on the snapshot's AS-OF (through) date, never on the range typed on the report.
//  * Each fob_rows row is one snapshot. Its `date` is the upload day (an in-progress month), the month's last day (a closed month), or
//    legacy: the 1st of the month it describes. as_of (through) date: 1st-stamped -> month end, last-day-stamped -> itself, else date-1.
//  * Stat variance only moves when an inventory count posts. Every other leg drifts by ~0.02 point a day. So a window that ends before a
//    count should read the first snapshot taken AFTER that count posted, not the report taken just before it.
//  * fob_rows also holds Purchase-Ledger-only rows (ops_supplies set, every FOB field NULL). They are not FOB snapshots and are skipped.
//
// Rule (selectFobSnapshot):
//  1. Full-month window            -> the month-close snapshot (as-of = month end).
//  2. Window ending mid-month      -> among the month's snapshots with as-of >= E, walk forward in as-of order. The first snapshot whose
//                                     stat variance DOLLARS differ from the one before it is the "count posted" snapshot -> use it.
//  3. No later snapshot shows a count -> the closest snapshot at/after E, flagged `countPosted:false` ("count not posted yet").
//  4. Nothing at/after E within MAX_OVERSHOOT_DAYS -> null (callers fall through to their own auto path, as before).

export const FOB_MAX_OVERSHOOT_DAYS = 10;   // a snapshot further past E than this describes a different period
const DAY = 86400000;

const _day = d => { const x = d instanceof Date ? d : new Date(String(d).slice(0, 10) + 'T00:00:00'); return new Date(x.getFullYear(), x.getMonth(), x.getDate()); };
export const fobIso = d => { const x = _day(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
const _normLoc = l => String(parseInt(String(l || '').replace(/\D/g, ''), 10) || '');
const _monthEnd = d => new Date(d.getFullYear(), d.getMonth() + 1, 0);
const _num = v => (v == null || v === '' || isNaN(v)) ? null : Number(v);

// A snapshot row carries FOB data. Purchase-Ledger-only rows (sales/base food/FOB/P&L food all NULL or 0) and an all-blank upload do not.
export function isBlankFobRow(r) {
  if (!r) return true;
  return !(_num(r.sales) > 0) && !['baseFoodPct', 'fobPct', 'pLFoodPct', 'pLPaperPct', 'compWaste', 'rawWaste', 'condiment', 'empMeal', 'statVar', 'unexplained', 'discCoupon'].some(k => _num(r[k]));
}

// The date a snapshot's numbers run THROUGH. A stored as_of wins; otherwise derived from how the row is dated.
export function fobAsOf(r) {
  if (r.asOfDate) return _day(r.asOfDate);
  const d = _day(r.date);
  if (d.getDate() === 1) {
    // Legacy row stamped the 1st = the month it describes, closed -- UNLESS it was saved while that month was still open (the Nov 1 rows were
    // uploaded Nov 17: half-month sales). Upload evidence inside the month means it runs through the day before that upload.
    const u = r.uploadedAt || r.updatedAt;
    if (u) { const ud = _day(u); if (!isNaN(ud) && ud >= d && ud < _monthEnd(d)) return new Date(ud.getFullYear(), ud.getMonth(), ud.getDate() - 1); }
    return _monthEnd(d);
  }
  if (d.getDate() === _monthEnd(d).getDate()) return d;         // month-end row covers its own last day
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1); // upload-day snapshot = month-to-date through yesterday
}

const _cache = new WeakMap(); // ds.fobRows array -> Map<loc, snapshot[]>
export function fobSnapshotsFor(ds, loc) {
  const rows = ds?.fobRows;
  if (!Array.isArray(rows)) return [];
  let byLoc = _cache.get(rows);
  if (!byLoc) {
    byLoc = new Map();
    for (const r of rows) {
      if (isBlankFobRow(r) || !r.date) continue;
      const d = _day(r.date); if (isNaN(d)) continue;
      const L = _normLoc(r.loc);
      const sales = _num(r.sales) || 0;
      // A row with no sales base compares on the raw percent (scale 1) so a stat change is still visible.
      const snap = { row: r, stamp: d, asOf: fobAsOf(r), statDollar: (_num(r.statVar) || 0) * (sales > 0 ? sales : 1), sales };
      (byLoc.get(L) || byLoc.set(L, []).get(L)).push(snap);
    }
    for (const list of byLoc.values()) list.sort((a, b) => (a.asOf - b.asOf) || (a.stamp - b.stamp));
    _cache.set(rows, byLoc);
  }
  return byLoc.get(_normLoc(loc)) || [];
}

// Stat variance is stored as a percent rounded to 4 places, so dollars rebuilt from it carry up to 0.00005 x sales of rounding. A change
// has to clear 1bp of sales (floor $10) to count as a posting.
export function statPosted(prev, cur) {
  const base = Math.max(prev.sales, cur.sales);
  const tol = base > 0 ? Math.max(10, 0.0001 * base) : 0.0001;
  return Math.abs(cur.statDollar - prev.statDollar) > tol;
}

// opts.countWeekday: JS weekday (0=Sun) of the store's weekly count day, used only to CONFIRM a detected posting (never to create one).
function _countDayBetween(prev, cur, weekday) {
  if (weekday == null) return null;
  for (let t = prev.asOf.getTime() - 3 * DAY; t <= cur.asOf.getTime(); t += DAY) if (new Date(t).getDay() === weekday) return true;
  return false;
}

export function selectFobSnapshot(ds, loc, range, opts) {
  const s = range?.s && _day(range.s), e = range?.e && _day(range.e);
  if (!s || !e || isNaN(s) || isNaN(e)) return null;
  if (s.getDate() !== 1 || s.getFullYear() !== e.getFullYear() || s.getMonth() !== e.getMonth()) return null;
  const inMonth = fobSnapshotsFor(ds, loc).filter(x => x.asOf.getFullYear() === s.getFullYear() && x.asOf.getMonth() === s.getMonth());
  const fullMonth = e.getDate() === _monthEnd(e).getDate();
  if (fullMonth) {
    const close = inMonth.filter(x => +x.asOf === +e);
    if (!close.length) return null;
    const best = close[close.length - 1]; // latest stamp wins a tie
    return { snapshot: best, row: best.row, asOf: best.asOf, status: 'month-close', countPosted: true, countDayConfirmed: null, gapDays: 0, note: null };
  }
  const cand = inMonth.filter(x => x.asOf >= e);
  if (!cand.length) return null;
  const first = cand[0];
  const gap = x => Math.round((x.asOf - e) / DAY);
  if (gap(first) > FOB_MAX_OVERSHOOT_DAYS) return null;
  for (let i = 1; i < cand.length; i++) {
    if (gap(cand[i]) > FOB_MAX_OVERSHOOT_DAYS) break;
    if (statPosted(cand[i - 1], cand[i])) {
      const chosen = cand[i];
      return { snapshot: chosen, row: chosen.row, asOf: chosen.asOf, status: 'post-count', countPosted: true,
        countDayConfirmed: _countDayBetween(cand[i - 1], chosen, opts?.countWeekday), gapDays: gap(chosen),
        note: null };
    }
  }
  return { snapshot: first, row: first.row, asOf: first.asOf, status: 'closest', countPosted: false, countDayConfirmed: null, gapDays: gap(first),
    note: 'count not posted yet' };
}

// One value out of the selected snapshot (null when the snapshot does not carry it).
export function fobFieldForWindow(ds, loc, field, range, opts) {
  const sel = selectFobSnapshot(ds, loc, range, opts);
  if (!sel) return null;
  const v = sel.row[field];
  return (v == null || isNaN(v)) ? null : v;
}

// Screen note for a set of stores over one window. { total, notPosted:[locs], latestAsOf } -- null when no store resolved a snapshot.
export function fobWindowSummary(ds, locs, range, opts) {
  let total = 0; const notPosted = []; let latestAsOf = null;
  for (const loc of (locs || [])) {
    const sel = selectFobSnapshot(ds, loc, range, opts);
    if (!sel) continue;
    total++;
    if (!sel.countPosted) notPosted.push(_normLoc(loc));
    if (!latestAsOf || sel.asOf > latestAsOf) latestAsOf = sel.asOf;
  }
  return total ? { total, notPosted, latestAsOf: fobIso(latestAsOf) } : null;
}
export function fobWindowNoteText(sum) {
  if (!sum || !sum.notPosted.length) return null;
  return `Food cost: the inventory count has not posted yet for ${sum.notPosted.length} of ${sum.total} stores, so their stat loss shows the closest report on file (through ${sum.latestAsOf}). It updates when the next report after the count is uploaded.`;
}
