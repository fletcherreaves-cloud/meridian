// @ts-nocheck
// ── Shared auto-first + matched-day comparison ────────────────────────────────
// ONE implementation of the "current vs last-year" logic (Notes 28 #2 consolidation).
// The same matched-day/vs-LY math had been reimplemented in ≥4 places (At-A-Glance tile,
// buildStore pipeline, Org Summary, Rankings) and each had the SAME coverage bug — so any
// panel doing a current-vs-LY comparison should call these helpers instead of rolling its own.
//
// Two ideas, both essential to a correct comparison:
//   1. AUTO-FIRST, PER DAY — the current period's daily value comes from the auto-synced DAR
//      (`qsrActSummaryRows`), else the emailed Sales Ledger (`salesLedgerRows`), else LifeLenz
//      DAR, and only THEN from the manual Operations Report (`laborRows`) / manual daily DAR
//      upload (`darManualDailyRows`) -- manual is last-resort fill for a day auto has no usable
//      value for, never an override (see autoFirstDaily's own header; reordered 2026-12-15, this
//      file used to say AUTO-FIRST while walking laborRows first). Without the fill legs, recent
//      days that only exist in a later leg are missing from "current", so the period looks short
//      and last year looks bigger.
//   2. MATCHED-DAY — a day counts on BOTH sides only when it has real data this year AND a
//      comparable last-year value, so the two sides always span the identical calendar days
//      (apples-to-apples). Prevents the uniform "-30% / -100%" artifact from partial coverage.
//
// `kind`: 'sales' (product/net sales) or 'gc' (guest counts). `range`: {s, e} Date bounds.
//
// 🔴 salesLedgerRows leg added 2026-12-02: qsrActSummaryRows (QSRSoft DAR) has been paused
// for compliance since 2026-11-16 with no backfill since (CLAUDE.md's QSRSoft Operator
// Security Notice) — every panel built on this file's `kind:'sales'` vs-LY (the 4 consumers
// named above, plus At-A-Glance's Movers strip, which read qsrActSummaryRows directly and so
// went completely blind rather than through this gap) has had NO live vs-LY leg at all since
// then. sales_ledger_daily is fed by scripts/qsrsoft-email-parse.mjs -- an EMAILED report, not
// the credential-login scraping the security notice targets -- so it was never paused, and it
// carries a real same-date LY column (`allNetSalesLY`) QSRSoft itself computes, not a derived
// approximation. No `lyGc` equivalent exists on this report, so the 'gc' kind only gains a
// current-value leg here, never an LY leg, same asymmetry the DAR leg below already has for
// 'sales' vs 'gc' (DAR's own `lyGc`/`lySales` fields are both real, but Sales Ledger has no
// guest-count LY at all).

import { ensureLazyFill } from './metric-source.js';
import { lifelenzDayComplete } from './lifelenz-dar-daily.js';

const _iso = d => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);
const _addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// ── Identity-keyed per-source indexes + result memo (2026-12-18, startup audit lever 5) ────────────────────────
// Measured: matchedVsLY ran 1.1-1.6k times per Home open (72% with INPUTS IDENTICAL to an earlier call) and every call scanned whole source arrays per
// store with a toISOString per row (~1.2M date-key calls).  Rows are indexed ONCE per source-array identity (loc -> [{k: ISO day, r}], row order kept so
// "first wins"/"last wins" semantics are unchanged), and results are memoized on the identities+lengths of the six arrays they read plus loc/range/kind.
// A changed source arrives as a NEW array (loaders spread/replace; mergeDS copies before pushing), so it misses both caches; an unchanged source keeps its
// index across ds copies.  Guard: an entry is also dropped if the array's length or first/last row changed (catches an in-place push/pop/splice).
const _locIdxPlain = new WeakMap(), _locIdxLL = new WeakMap();   // array -> { len, first, last, byLoc }
const _NO_ROWS = [];
function _byLoc(arr, ll) {
  if (!arr || typeof arr !== 'object') return {};
  const cache = ll ? _locIdxLL : _locIdxPlain, n = arr.length;
  const hit = cache.get(arr);
  if (hit && hit.len === n && hit.first === arr[0] && hit.last === arr[n - 1]) return hit.byLoc;
  const byLoc = {};
  for (const r of arr) {
    if (!r) continue;
    let loc, dRaw;
    if (ll) {
      dRaw = r.date || r.dt;
      if (!dRaw) continue;
      loc = String(r.loc).replace(/^0+/, '') || '0';
      if (!lifelenzDayComplete(r)) continue;   // a partial LifeLenz day must yield to the next leg (v6.148's 98% rule)
    } else {
      if (!r.date) continue;
      loc = String(r.loc);
      dRaw = r.date;
    }
    let k = null; try { k = _iso(dRaw); } catch { k = null; }   // an invalid date throws where the old per-call scan reached the row (see _kOf)
    (byLoc[loc] || (byLoc[loc] = [])).push({ k, r, d: dRaw });
  }
  cache.set(arr, { len: n, first: arr[0], last: arr[n - 1], byLoc });
  return byLoc;
}
const _kOf = (e) => (e.k != null ? e.k : _iso(e.d));
const _shadowKeyOfIso = (() => { const m = new Map(); return (k) => { let v = m.get(k); if (v == null) { const x = new Date(k + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 364); v = x.toISOString().slice(0, 10); if (m.size > 4000) m.clear(); m.set(k, v); } return v; }; })();

let _idSeq = 0; const _ids = new WeakMap();
const _oid = (o) => { if (!o || typeof o !== 'object') return 0; let v = _ids.get(o); if (v == null) { v = ++_idSeq; _ids.set(o, v); } return v; };
// array id + length + first/last row ids: an in-place push/pop/splice/shift changes the key, and an array returning to an earlier LENGTH with different
// rows (splice after push) cannot alias an older memo entry.
const _aid = (a) => { if (!a || typeof a !== 'object') return '0'; const n = a.length; return _oid(a) + ':' + n + ':' + _oid(a[0]) + ':' + _oid(a[n - 1]); };
const _SRC_KEYS = ['qsrActSummaryRows', 'qsrActLyRows', 'salesLedgerRows', 'lifelenzDarDailyRows', 'laborRows', 'darManualDailyRows'];
const _sig = (ds) => { let s = ''; for (const k of _SRC_KEYS) s += _aid(ds && ds[k]) + ','; return s; };
const MEMO_CAP = 1500;
const _memo = new Map();
function _memoized(key, compute) {
  if (_memo.has(key)) { const v = _memo.get(key); _memo.delete(key); _memo.set(key, v); return v; }   // refresh recency
  const v = compute();
  _memo.set(key, v);
  if (_memo.size > MEMO_CAP) _memo.delete(_memo.keys().next().value);                                  // evict oldest
  return v;
}
export function _resetVsLyCachesForTests() { _memo.clear(); }
export const _vsLyMemoSize = () => _memo.size;

// Per-(dateISO) current + last-year values for ONE loc + metric, AUTO FIRST, PER DAY.
//
// 🔴 Reordered 2026-12-15 (owner decision `dec-vsly-auto-first-2026-12-15`: "need to make it work
// with our current flow"). This file's header always said AUTO-FIRST but the code walked manual
// `laborRows` FIRST and let DAR/Sales Ledger fill only what manual left empty -- the exact
// inverse of CLAUDE.md's standing "Auto/emailed-first, freshest-wins" rule. Harmless while no
// manual upload had landed since 2026-11-30; a stale manual Operations Report would have silently
// overridden fresher auto data for every day it covered.
//
// Now one rule, applied independently for EACH (loc, date) -- never "if manual exists, use manual
// for the whole row/range" (the whole-row-override trap dispatch-223-autofirst-merge.test.js
// guards):
//   CURRENT value, first usable (> 0) of, in this order -- same order as metric-source.js's
//   `sales`/`gc` chains where they overlap:
//     1. qsrActSummaryRows   (auto DAR rollup + its compliance-pause fallback tiers, which the
//                             loader already folds in via withDarAutoFallback)
//     2. salesLedgerRows     (auto, emailed Sales Ledger -- measured 2026-12-15 to match the
//                             owner's Operations Report All Net Sales / GC exactly)
//     3. lifelenzDarDailyRows (auto, LifeLenz DAR; rows are keyed `dt`, not `date`)
//     4. laborRows           (MANUAL Operations Report upload -- last-resort fill only)
//     5. darManualDailyRows  (MANUAL daily DAR upload -- last-resort fill only)
//   LAST-YEAR value, first usable of: the DAR row's OWN same-date LY (authoritative) -> the Sales
//   Ledger's own LY column -> the 364-day-back row of the AUTO qsrActSummaryRows history ->
//   the 364-day-back row of MANUAL laborRows (last-resort fill only).
// A manual row therefore only ever fills a (loc, date) the auto streams have no usable value for.
export function autoFirstDaily(ds, loc, range, kind = 'sales') {
  // Pull the 364-day-back DAR slice (ds.qsrActLyRows, lazy, one fetch per session -- see
  // loadQsrActLyShadow) so the auto LY shadow below has something to read in the live 60-day shape.
  ensureLazyFill('qsrActLyRows');
  const rsD0 = range.s instanceof Date ? range.s : new Date(range.s);
  const reD0 = range.e instanceof Date ? range.e : new Date(range.e);
  return _memoized('A|' + _sig(ds) + '|' + String(loc) + '|' + _iso(rsD0) + '|' + _iso(reD0) + '|' + kind, () => _autoFirstDailyCompute(ds, loc, range, kind));
}
function _autoFirstDailyCompute(ds, loc, range, kind) {
  const L = String(loc);
  const curField = kind === 'gc' ? 'gc' : 'sales';
  const lyField = kind === 'gc' ? 'lyGc' : 'lySales';
  // Normalize the range bounds to ISO "YYYY-MM-DD" strings and compare row dates the same
  // way. The row `date`s are Date objects; callers (the One-Pager) pass STRING ranges, and a
  // raw `Date >= "2026-07-27"` coerces to `number >= NaN` = false, silently dropping every row
  // → matchedVsLY returned null (blank GC-vs-LY + District-Outliers vs-LY). Same Date-vs-string
  // class as the metric-source regression. Lexical compare of ISO dates is correct + tz-safe here.
  const rsD = range.s instanceof Date ? range.s : new Date(range.s);
  const reD = range.e instanceof Date ? range.e : new Date(range.e);
  const rs = _iso(rsD), re = _iso(reD);
  const lyS = _iso(_addD(rsD, -364)), lyE = _iso(_addD(reD, -364));
  const curByDate = {}, lyByDate = {};
  const fillCur = (k, v) => { if (v > 0 && curByDate[k] == null) curByDate[k] = v; };
  // Last-year candidates are collected per source, then resolved once at the end (see below).
  const ownLy = {}, ledgerLy = {}, autoShadow = {}, manualShadow = {};   // dateISO(current-year day) -> value
  const E = (arr, ll) => _byLoc(arr, ll)[ll ? (L.replace(/^0+/, '') || '0') : L] || _NO_ROWS;

  // 1. AUTO DAR (qsrActSummaryRows): current value + the row's OWN same-date last-year value, and
  //    -- for any row that falls in the LY window -- itself as the 364-day-back "shadow" LY of
  //    the day it precedes (only reachable when that much history is loaded).
  for (const e of E(ds?.qsrActSummaryRows)) {
    const r = e.r, k = _kOf(e);
    const v = kind === 'gc' ? r.gc : (r.sales || r.allNetSales);
    if (k >= rs && k <= re) {
      fillCur(k, v);
      if (r[lyField] > 0) ownLy[k] = r[lyField];
    }
    if (k >= lyS && k <= lyE && v > 0) autoShadow[_shadowKeyOfIso(k)] = v;
  }
  // ds.qsrActLyRows: the lazily loaded prior-year DAR slice (same row shape, finalized 2025 data).
  for (const e of E(ds?.qsrActLyRows)) {
    const r = e.r, k = _kOf(e);
    const v = kind === 'gc' ? r.gc : (r.sales || r.allNetSales);
    if (k >= lyS && k <= lyE && v > 0 && autoShadow[_shadowKeyOfIso(k)] == null) autoShadow[_shadowKeyOfIso(k)] = v;
  }
  // 2. AUTO Sales Ledger: fills current-day gaps the DAR has nothing for (every day since the
  //    2026-11-16 compliance pause, if the DAR tail is missing) + its own LY column when
  //    populated. No guest-count LY exists on this report ('gc' kind never gains an LY leg here).
  for (const e of E(ds?.salesLedgerRows)) {
    const r = e.r, k = _kOf(e);
    if (k >= rs && k <= re) {
      fillCur(k, kind === 'gc' ? r.gc : r.allNetSales);
      if (kind === 'sales' && r.allNetSalesLY > 0) ledgerLy[k] = r.allNetSalesLY;
    }
  }
  // 3. AUTO LifeLenz DAR daily rollup (rows carry `dt`, not `date`; `loc` may be zero-padded).
  for (const e of E(ds?.lifelenzDarDailyRows, true)) {   // index already skips partial LifeLenz days (v6.148's 98% rule) and unpads loc
    const r = e.r, k = _kOf(e);
    if (k >= rs && k <= re) fillCur(k, kind === 'gc' ? r.transactions : r.netSales);
  }
  // 4. MANUAL laborRows (last-resort fill ONLY): never overrides a day the auto legs covered.
  for (const e of E(ds?.laborRows)) {
    const r = e.r, d = _kOf(e);
    const v = r[curField];
    if (d >= rs && d <= re) fillCur(d, v);
    if (d >= lyS && d <= lyE && v > 0) { const k = _shadowKeyOfIso(d); if (manualShadow[k] == null) manualShadow[k] = v; }
  }
  // 5. MANUAL daily DAR upload (last-resort current-value fill ONLY; no LY leg of its own).
  for (const e of E(ds?.darManualDailyRows)) {
    const r = e.r, k = _kOf(e);
    if (k >= rs && k <= re) fillCur(k, kind === 'gc' ? r.gc : r.sales);
  }
  // LAST-YEAR resolution, per day: DAR's own same-date LY -> Sales Ledger LY -> auto 364-day
  // shadow -> manual 364-day shadow. One guard on the first leg: a DAR own-LY that is under
  // PARTIAL_LY_FRACTION of an independently available shadow for the same day is a partial-day
  // artifact, not a real comp -- measured 2026-12-15 against live data: across 1,004 store-days
  // where both exist, DAR's ly_product_sales / the labor_rows 364-day shadow has median 0.998,
  // p5 0.989, max 1.039, with exactly 26 outliers (25 of them the 2026-11-17 pull-paused day,
  // 1 on 2026-10-20) all <= 0.314 and nothing between 0.314 and 0.859. Left unguarded, the
  // 11-17 LY (e.g. $61K vs a true ~$256K district-wide) understates every window containing that
  // day and inflates its vs-LY by several points.
  const PARTIAL_LY_FRACTION = 0.5;
  const dayKeys = new Set([...Object.keys(ownLy), ...Object.keys(ledgerLy), ...Object.keys(autoShadow), ...Object.keys(manualShadow)]);
  for (const k of dayKeys) {
    const shadow = autoShadow[k] != null ? autoShadow[k] : manualShadow[k];
    const own = ownLy[k] != null && !(shadow > 0 && ownLy[k] < PARTIAL_LY_FRACTION * shadow) ? ownLy[k] : null;
    const v = own ?? ledgerLy[k] ?? autoShadow[k] ?? manualShadow[k];
    if (v > 0 && k >= rs && k <= re) lyByDate[k] = v;
  }
  return { curByDate, lyByDate };
}

// Matched-day comparison summed across one or more locs. → { cur, ly, pct, days, flagged }.
// `flagged`: locs (of the ones passed in) whose LY leg falls within lyQuality's minMonths of
// that store's own first real trading date -- the young-restaurant honeymoon-ramp trap. The
// aggregate cur/ly/pct/days are UNCHANGED (still every loc passed in) so this is additive,
// not a silent behavior change for existing callers -- a caller doing a district rollup
// should filter `locs` itself using `flagged` (or call lyQuality per-store first) to actually
// exclude a young store, per the standing instruction to default it OUT of rollups; this
// function only surfaces which locs need that judgment call, it doesn't make it for every
// caller automatically.
export function matchedVsLY(ds, locs, range, kind = 'sales') {
  const rsD = range.s instanceof Date ? range.s : new Date(range.s);
  const reD = range.e instanceof Date ? range.e : new Date(range.e);
  const list0 = Array.isArray(locs) ? locs : [locs];
  const r = _memoized('M|' + _sig(ds) + '|' + list0.map(String).join(',') + '|' + _iso(rsD) + '|' + _iso(reD) + '|' + kind, () => _matchedVsLYCompute(ds, locs, range, kind));
  return { ...r, flagged: r.flagged.map(f => ({ ...f })) };   // callers never share the memoized object
}
function _matchedVsLYCompute(ds, locs, range, kind) {
  const list = Array.isArray(locs) ? locs : [locs];
  let cur = 0, ly = 0, days = 0;
  const flagged = [];
  for (const loc of list) {
    const { curByDate, lyByDate } = autoFirstDaily(ds, loc, range, kind);
    for (const k in curByDate) { const l = lyByDate[k]; if (l > 0) { cur += curByDate[k]; ly += l; days++; } }
    const q = lyQuality(ds, loc, range);
    if (q.reliable === false) flagged.push({ loc, monthsOld: q.monthsOld, firstTradingDate: q.firstTradingDate });
  }
  return { cur, ly, pct: ly > 0 ? (cur - ly) / ly : null, days, flagged };
}

// Full current-period total for a loc (every day with data, auto-first) — the display figure,
// distinct from the matched-day `cur` used for the ratio.
export function autoFirstTotal(ds, loc, range, kind = 'sales') {
  const { curByDate } = autoFirstDaily(ds, loc, range, kind);
  return Object.values(curByDate).reduce((a, b) => a + b, 0);
}

// ── lyQuality — the young-restaurant trap (dispatch20 addendum, 2026-08-18) ──────────────
// A store under ~24 months old is still lapping its own grand-opening honeymoon: its vs-LY
// improves on its own every month as the ramp decays, with zero credit due to operations.
// Tishomingo (opened 2024-12-16) ranked 2nd-best of 26 stores on a traffic DiD purely from
// this artifact -- pre -10.58%, post -6.51%, BOTH deeply negative, merely lapping a less
// inflated base. Ponce de Leon (opened 2026-03-13) has no LY twin at all.
//
// `product_sales > 0` is NOT a safe anchor for "when did real trading start" -- verified
// live against qsr_daily_activity_rollup: Tishomingo's first `> 0` day is 2024-12-13 with
// $104.97 / 14 transactions, a training/soft-open day; real trading starts 2024-12-16 at
// $10,058 / 816 transactions, a 58x jump the very next available day. A 3-day gap (12-14,
// 12-15 both zero) sits between them. `MIN_REAL_TRADING_TRANSACTIONS` below is a conservative
// floor chosen with that measured 14-vs-816 gap in mind, not a formal threshold study --
// there is enormous margin on both sides of it for the one real case measured so far.
export const MIN_REAL_TRADING_TRANSACTIONS = 50;
// A candidate day only counts if the NEXT day also clears the floor -- rules out an isolated
// training-day spike (Tishomingo's 12-13) that is immediately followed by zero real activity,
// while still accepting a genuine grand-opening day (Ponce's 03-13, immediately sustained).
export function firstRealTradingDate(ds, loc, { minTransactions = MIN_REAL_TRADING_TRANSACTIONS } = {}) {
  const L = String(loc);
  const byDate = {}; // dateISO -> transactions, auto-first (qsrActSummaryRows/DAR primary --
  // it's the source with real per-day transaction counts; laborRows' gc is a fallback for
  // whatever window it covers). Uses WHATEVER history is currently loaded in `ds` -- this
  // engine makes no assumption about how far back that reaches; a store whose real opening
  // predates everything loaded simply won't get flagged (see lyQuality's null-safe caller
  // contract), which is the safe failure direction (no data => no false "unreliable" flag).
  for (const e of (_byLoc(ds?.qsrActSummaryRows)[L] || _NO_ROWS)) {
    const r = e.r, d = _kOf(e);
    const t = r.transactions != null ? r.transactions : r.gc;
    if (t != null) byDate[d] = t;
  }
  for (const e of (_byLoc(ds?.laborRows)[L] || _NO_ROWS)) {
    const r = e.r, d = _kOf(e);
    if (byDate[d] == null && r.gc != null) byDate[d] = r.gc;
  }
  const dates = Object.keys(byDate).sort();
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    if (byDate[d] < minTransactions) continue;
    const next = dates[i + 1];
    // The next AVAILABLE date must both exist and be the calendar-adjacent day (a gap here
    // means we can't confirm sustained trading from this data alone -- skip, don't guess).
    if (next && _iso(_addD(new Date(d), 1)) === next && byDate[next] >= minTransactions) return d;
  }
  return null;
}

// {reliable, monthsOld, firstTradingDate} for comparing `range`'s LY leg against a store's
// own trading history. `reliable === null` means "can't judge" (no first-trading-date data
// available in ds) -- callers should treat null as "don't flag," never as "flag as bad."
export function lyQuality(ds, loc, range, { minMonths = 24 } = {}) {
  const firstTradingDate = firstRealTradingDate(ds, loc);
  if (!firstTradingDate) return { reliable: null, monthsOld: null, firstTradingDate: null };
  const reD = range.e instanceof Date ? range.e : new Date(range.e);
  const lyE = _addD(reD, -364); // the LY leg's own end date, same offset autoFirstDaily uses
  const monthsOld = (lyE - new Date(firstTradingDate)) / (1000 * 60 * 60 * 24 * 30.44);
  return { reliable: monthsOld >= minMonths, monthsOld, firstTradingDate };
}
