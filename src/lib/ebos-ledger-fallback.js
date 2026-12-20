// @ts-nocheck
// eBOS purchases -> Purchase Ledger fallback (card req-1797520000007, reworked 2026-12-19 after review).
//
// qsr_ebos_daily (the retired QSRSoft login pull) stops at 2026-11-17. The owner's Purchase Ledger
// upload ('purchase-ledger' handler in scripts/qsrsoft-email-parse.mjs) writes fob_rows.ops_supplies:
// one month-to-date Ops Supplies total per store, stamped with the ledger window's END date, valued as
// Total Purchases + Total Transfers (owner ruling D9). eBOS was purchases only, so a ledger month and an
// eBOS month differ in definition by that store's ops-supply transfers.
//
// Rule (auto first, the ledger only fills what eBOS does not reach):
//   * every eBOS day is kept as is;
//   * for a store-month the ledger covers past eBOS's newest date, ONE residual row is added:
//     ledger month-to-date total minus that store-month's eBOS sum, covering the days after eBOS
//     (periodStart = the day after eBOS's newest date, or the 1st when eBOS has nothing that month;
//     periodEnd = the ledger end date). The row is dated periodEnd. Month totals equal the ledger;
//     any window eBOS covers keeps its real eBOS sum.
//   * a negative residual (ledger below eBOS) is never served: eBOS stays and the store-month is flagged.
// A period total cannot be split by day: fob-reference.js's _ebosSum counts a residual row only when the
// window contains its whole period, and calls a window that cuts through one incomplete (null).
//
// Which fob_rows values are ledger values: fob_rows.ops_supplies shares its (loc, date) key with the FOB
// Excel upload, which wrote that column until 2026-12-17 (e.g. store 5985, 2026-12-16). A value counts only
// when a Purchase Ledger report in pending_reports (readable by every tenant user) ends on that store and
// date. That report's filename also carries the window START, and a window that does not start on the 1st
// is skipped: the stored figure would not be month-to-date.
//
// Only Ops Supplies is mapped: it is the only eBOS category any loader or panel reads, and the only one the
// ledger handler stores.
import { unpadLoc } from '../constants.js';

const _iso = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d || '').slice(0, 10));
const _lastDayIso = (month) => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
const _nextDayIso = (iso) => { const [y, m, d] = iso.split('-').map(Number); return _iso(new Date(y, m - 1, d + 1)); };
const NEG_TOLERANCE = 0.005;

// True when the eBOS stream (newest date `reachIso`, judged stream-wide: a store can have no purchase on
// a day) reaches the month's last day.
export function ebosCoversMonth(month, reachIso) {
  return !!reachIso && String(reachIso).slice(0, 10) >= _lastDayIso(month);
}

// pending_reports rows ({filename, report_type}) -> Map `${loc}|${end}` -> { loc, start, end }.
// Filename: "<loc>_Ledger_<Month> <Year>_<start>_to_<end>.xlsx".
export function ledgerWindowsFromReports(reports) {
  const out = new Map();
  for (const p of reports || []) {
    if (p.report_type && p.report_type !== 'purchase-ledger') continue;
    const fn = String(p.filename || '');
    const locM = fn.match(/(\d{3,7})/);
    const dates = [...fn.matchAll(/(\d{4}-\d{2}-\d{2})/g)].map(m => m[1]);
    if (!locM || dates.length < 2) continue;
    const loc = unpadLoc(locM[1]), start = dates[dates.length - 2], end = dates[dates.length - 1];
    out.set(`${loc}|${end}`, { loc, start, end });
  }
  return out;
}

// fob_rows + ledger windows -> { byLocMonth: Map `${loc}|${YYYY-MM}` -> { loc, month, start, through, ops },
// skipped: [{ loc, date, reason }] }. Newest ledger end date in the month wins (month-to-date).
export function ledgerOpsByLocMonth(fobRows, windows) {
  const byLocMonth = new Map(), skipped = [];
  for (const r of fobRows || []) {
    const v = r.ops_supplies ?? r.opsSupplies;
    if (v == null || !Number.isFinite(Number(v))) continue;
    const d = _iso(r.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const loc = unpadLoc(r.loc), w = windows && windows.get(`${loc}|${d}`);
    if (!w) { if (Number(v) !== 0) skipped.push({ loc, date: d, reason: 'no Purchase Ledger report ends on this date (FOB upload value?)' }); continue; }
    if (w.start !== `${d.slice(0, 7)}-01`) { skipped.push({ loc, date: d, reason: `ledger window starts ${w.start}, not the 1st` }); continue; }
    const month = d.slice(0, 7), key = `${loc}|${month}`, cur = byLocMonth.get(key);
    if (!cur || d > cur.through) byLocMonth.set(key, { loc, month, start: w.start, through: d, ops: Number(v) });
  }
  return { byLocMonth, skipped };
}

// One store-month: eBOS sum E, ledger total L, eBOS newest date reachIso.
// -> null (eBOS covers it, or the ledger ends inside eBOS coverage), or { residual, periodStart, periodEnd } / { negative }.
function _residualFor(L, E, reachIso) {
  if (ebosCoversMonth(L.month, reachIso)) return null;
  if (reachIso && L.through <= reachIso) return null;
  const periodStart = reachIso && reachIso >= `${L.month}-01` ? _nextDayIso(reachIso) : `${L.month}-01`;
  const residual = L.ops - E;
  if (residual < -NEG_TOLERANCE) return { negative: { loc: L.loc, month: L.month, ledger: L.ops, ebos: E } };
  return { residual: Math.max(0, residual), periodStart, periodEnd: L.through };
}

// Daily shape (loadEbosDaily). `ebosRows` are {loc (unpadded), date (Date), opsPurchases}; `mkDate` turns
// 'YYYY-MM-DD' into the same Date shape. Returns the rows; flags ride on the array (non-enumerable
// `__ledgerFlags`). Every row carries `ebosPullDate` (its own date on an eBOS row, eBOS's newest date on a
// residual row): Stream Health reads it, so the retired pull keeps its own last date.
export function mergeEbosDailyWithLedger(ebosRows, ledger, mkDate) {
  let reach = null, reachDate = null;
  const eSum = new Map();
  for (const r of ebosRows || []) {
    const d = _iso(r.date);
    if (!reach || d > reach) { reach = d; reachDate = r.date; }
    const k = `${unpadLoc(r.loc)}|${d.slice(0, 7)}`;
    eSum.set(k, (eSum.get(k) || 0) + (Number(r.opsPurchases) || 0));
  }
  const out = (ebosRows || []).map(r => ({ ...r, source: 'ebos', ebosPullDate: r.date }));
  const negative = [];
  for (const [k, L] of (ledger?.byLocMonth || new Map())) {
    const res = _residualFor(L, eSum.get(k) || 0, reach);
    if (!res) continue;
    if (res.negative) { negative.push(res.negative); continue; }
    out.push({ loc: L.loc, date: mkDate(res.periodEnd), opsPurchases: res.residual, source: 'ledger', ledgerTotal: L.ops,
      periodStart: mkDate(res.periodStart), periodEnd: mkDate(res.periodEnd), ebosPullDate: reachDate });
  }
  out.sort((a, b) => a.date - b.date);
  Object.defineProperty(out, '__ledgerFlags', { value: { negative, skipped: ledger?.skipped || [], ebosReach: reach }, enumerable: false });
  return out;
}

// Monthly shape (loadEbosMonthlyByStore): { [loc]: $ } plus a non-enumerable `__meta`
// ({ ledgerLocs, through, ebosReach, negative, skipped }) so Object.keys/length are unchanged for callers.
export function mergeEbosMonthWithLedger(ebosByLoc, ledger, month, reachIso) {
  const out = { ...(ebosByLoc || {}) };
  const ledgerLocs = [], negative = []; let through = null;
  for (const L of (ledger?.byLocMonth || new Map()).values()) {
    if (L.month !== month) continue;
    const E = out[L.loc] || 0;
    const res = _residualFor(L, E, reachIso);
    if (!res) continue;
    if (res.negative) { negative.push(res.negative); continue; }
    out[L.loc] = E + res.residual; ledgerLocs.push(L.loc);
    if (!through || L.through > through) through = L.through;
  }
  Object.defineProperty(out, '__meta', { value: { ledgerLocs, through, ebosReach: reachIso || null, negative,
    skipped: (ledger?.skipped || []).filter(s => s.date.slice(0, 7) === month) }, enumerable: false });
  return out;
}

// One line for screens that show a ledger-backed month: say the ledger part is a total, not daily detail.
export function ledgerNote(meta) {
  if (!meta || !meta.ledgerLocs || !meta.ledgerLocs.length) return null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const t = meta.through ? `${MON[Number(meta.through.slice(5, 7)) - 1]} ${Number(meta.through.slice(8, 10))}` : null;
  return `Op supplies after the automatic eBOS pull stopped (Nov 17) come from the Purchase Ledger${t ? ' through ' + t : ''}: one total for those days, no daily detail.`;
}
