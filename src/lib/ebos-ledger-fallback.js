// @ts-nocheck
// eBOS purchases -> Purchase Ledger fallback (card req-1797520000007, 2026-12-19).
//
// qsr_ebos_daily (the retired QSRSoft login pull) stops at 2026-11-17, and that last day is itself
// partial: the pull ran before five stores' Nov 17 invoices posted. The owner's Purchase Ledger
// upload (scripts/qsrsoft-email-parse.mjs 'purchase-ledger') writes fob_rows.ops_supplies: one
// month-to-date Ops Supplies total per store, stamped with the ledger window's END date (Total
// Purchases + Total Transfers, owner ruling D9). Measured side by side on live data for Nov 1-16:
// every store and every category matches the old eBOS pull within $0.01 (see
// memory/finding-ebos-ledger-fallback-2026-12-19.md).
//
// Rule, per store and calendar month:
//   * eBOS covers the whole month (its newest date >= the month's last day) -> eBOS daily rows, unchanged.
//   * otherwise, if the ledger has a total for that store and month -> the ledger total replaces the
//     month's eBOS rows (never added to them: the ledger total already includes those days).
//   * otherwise -> whatever eBOS has (today's behaviour).
// The ledger is a period total, not a daily series, so a ledger month is ONE row dated the ledger's
// through-date, flagged `source:'ledger'` + `periodStart`. Every row also carries `ebosPullDate`: its own date
// on an eBOS row, the eBOS stream's newest date on a ledger row. Stream Health reads that field, so it
// keeps reporting the retired eBOS pull's own last date (Nov 17), not the ledger's. Monthly views are exact; a day-level view
// cannot be built from it, and callers say so on screen.
//
// Only Ops Supplies is mapped: it is the only eBOS category any loader or panel reads
// (loadEbosDaily/loadEbosMonthlyByStore both select ops_purchases only), and the only one the
// ledger handler stores.
import { unpadLoc } from '../constants.js';

const _iso = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d || '').slice(0, 10));
const _lastDayIso = (month) => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };

// True when the eBOS stream (newest date `reachIso`, store-independent: a store can have no
// purchase on a day) reaches the month's last day.
export function ebosCoversMonth(month, reachIso) {
  return !!reachIso && String(reachIso).slice(0, 10) >= _lastDayIso(month);
}

// fob_rows -> Map `${loc}|${YYYY-MM}` -> { loc, month, through, ops }. The newest NONZERO
// ops_supplies in the month wins (the ledger is cumulative month-to-date). Zero is skipped: before
// 2026-12-17 the FOB Excel upload wrote ops_supplies=0 on every snapshot row (a template gap, see
// fob-reference.js's _GAP_PRONE_FIELDS), so a stored 0 is not evidence of a $0 ledger month.
export function ledgerOpsByLocMonth(fobRows) {
  const out = new Map();
  for (const r of fobRows || []) {
    const v = r.ops_supplies ?? r.opsSupplies;
    if (v == null || !Number.isFinite(Number(v)) || Number(v) === 0) continue;
    const d = _iso(r.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const loc = unpadLoc(r.loc), month = d.slice(0, 7), key = `${loc}|${month}`;
    const cur = out.get(key);
    if (!cur || d > cur.through) out.set(key, { loc, month, through: d, ops: Number(v) });
  }
  return out;
}

// Daily shape (loadEbosDaily). `ebosRows` are {loc (unpadded), date (Date), opsPurchases}; `mkDate`
// turns 'YYYY-MM-DD' into the same Date shape the eBOS rows carry.
export function mergeEbosDailyWithLedger(ebosRows, ledger, mkDate) {
  let reach = null, reachDate = null;
  for (const r of ebosRows || []) { const d = _iso(r.date); if (!reach || d > reach) { reach = d; reachDate = r.date; } }
  const replaced = new Set();
  for (const k of ledger.keys()) { const month = k.split('|')[1]; if (!ebosCoversMonth(month, reach)) replaced.add(k); }
  const out = [];
  for (const r of ebosRows || []) {
    if (replaced.has(`${unpadLoc(r.loc)}|${_iso(r.date).slice(0, 7)}`)) continue;
    out.push({ ...r, source: 'ebos', ebosPullDate: r.date });
  }
  for (const k of replaced) {
    const L = ledger.get(k);
    out.push({ loc: L.loc, date: mkDate(L.through), opsPurchases: L.ops, source: 'ledger', periodStart: mkDate(`${L.month}-01`), ebosPullDate: reachDate });
  }
  out.sort((a, b) => a.date - b.date);
  return out;
}

// Monthly shape (loadEbosMonthlyByStore): { [loc]: $ } plus a non-enumerable `__meta`
// ({ ledgerLocs, through, ebosReach }) so Object.keys/length on the map are unchanged for callers.
export function mergeEbosMonthWithLedger(ebosByLoc, ledger, month, reachIso) {
  const out = { ...(ebosByLoc || {}) };
  const ledgerLocs = []; let through = null;
  if (!ebosCoversMonth(month, reachIso)) {
    for (const L of ledger.values()) {
      if (L.month !== month) continue;
      out[L.loc] = L.ops; ledgerLocs.push(L.loc);
      if (!through || L.through > through) through = L.through;
    }
  }
  Object.defineProperty(out, '__meta', { value: { ledgerLocs, through, ebosReach: reachIso || null }, enumerable: false });
  return out;
}

// One line for screens that show a ledger-backed month: say it is a month total, not daily detail.
export function ledgerNote(meta) {
  if (!meta || !meta.ledgerLocs || !meta.ledgerLocs.length) return null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const t = meta.through ? `${MON[Number(meta.through.slice(5, 7)) - 1]} ${Number(meta.through.slice(8, 10))}` : null;
  return `Op supplies from the Purchase Ledger: month total${t ? ' through ' + t : ''}, no daily detail (the automatic eBOS pull stopped Nov 17).`;
}
