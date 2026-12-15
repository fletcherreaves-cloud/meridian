// @ts-nocheck
// ── Cash integrity — ONE evaluator, ONE window, ONE threshold, ONE sentence builder ─────────────
// Duet "third check" card 2 (2026-12-15). Before this file, "is this store's cash short?" was
// answered by at least five different pieces of code that did not agree with each other:
//
//   1. forecast.js compute6wk → p.cashOSPct  = mean of the daily %s over settings.weeksBack*7 days
//      (42), glimpse → cash → ctrl chain          → buildBrief's CRITICAL — CASH INTEGRITY rule,
//                                                    the Needs You Today cards, the District View cards
//   2. metricRate(...,'cashOSPct') = Σ cashOSAmt ÷ Σ netSalesAmt, whose denominator leg was
//      qsr_cash_sheet only (paused since 2026-11-17) → the Cash Controls cockpit tab and the Store
//      Analytics "Cash Controls" tile: for Pauls Valley (31357) that was Nov 3-17 ONLY, including the
//      Nov 17 pause-transition partial day (-$1,272 on $3,320 of sales) = the card's -0.744%, while
//      the store's own page said -0.040% (mean of 42 daily %s)
//   3. at-a-glance.js ctrlAuto → "a('cashOSPct')" = mean of store-day %s over the toolbar range
//   4. two different targets on the same store's screens: t.tCashOSPct (-0.020% for 31357),
//      a hard-coded "<0.10%" green band, and the 0.5% CRITICAL line
//   5. all of them fed by the emailed Cash Sheet / Daily Glimpse FIRST — which are an early snapshot
//      taken before the day's bank deposit is keyed in (see metric-source.js's cashOSPct comment:
//      72/84 store-days >$100 off the owner's Operations Report exports, each miss == that day's
//      deposit), so a full day's deposit read as a full day's cash short
//
// This module is the single answer. Every consumer asks evaluateCashIntegrity(ds, loc[, opts]) and
// gets the same window, the same dollar-weighted rate (Σ cash O/S $ ÷ Σ net sales $ — never a mean of
// daily percentages), the same 0.5% line, and the same words. Nothing else should compute a
// store-level "is cash critical" verdict.
//
// Sourcing is metric-source.js's own chains (ctrlRows → opsCashRows → emailed snapshots), with each
// day's source tagged so a day that only an early emailed snapshot covers is reported as UNCONFIRMED
// rather than silently trusted: a CRITICAL needs the confirmed days to breach the line on their own.
import { metricSeriesWithSource, metricDaily } from './metric-source.js';
import { lastClosedBusinessDay, addD, businessDate } from '../utils/date.js';

// The line the owner's own scorecard has always called "immediate review" (0.5% of sales).
export const CASH_OS_CRIT_THRESHOLD = 0.005;
// Trailing window for every cash-integrity verdict. 30 days: long enough that one bad night cannot
// carry a store over the line by itself, short enough that a fixed problem stops alarming.
export const CASH_OS_WINDOW_DAYS = 30;
// Same floor the v6.132 coverage guard used: fewer real days than this is "not enough to judge".
export const CASH_OS_MIN_DAYS = 5;

// Sources that carry the settled (post-deposit) figure. Everything else is an early email snapshot.
const SETTLED_SRC = new Set(['ctrlRows', 'opsCashRows']);

const _dk = d => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);
const _d = k => new Date(k + 'T12:00:00');

/** { s, e } for the standard window ending on the last CLOSED business day (never a still-open today). */
export function cashIntegrityRange(days = CASH_OS_WINDOW_DAYS, end = lastClosedBusinessDay()) {
  return { s: addD(end, -(days - 1)), e: end };
}

const _mon = k => _d(k).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** "Nov 15–Dec 14" — the window as the owner reads it. */
export function formatCashWindow(from, to) {
  return _mon(from) + '–' + _mon(to);
}
const _pct = (v, dp = 2) => (v >= 0 ? '+' : '-') + Math.abs(v * 100).toFixed(dp) + '%';
const _usd = v => (v < 0 ? '-$' : '+$') + Math.abs(Math.round(v)).toLocaleString();

// ── What actually protects against "the report was sent before end of day" ──────────────────────
// Owner, 2026-12-15: "the cash short issue is a likely artifact of the report being sent prior to end of
// day being completed. Let's protect for that somehow." The measured artifact (memory/finding-cash-os-
// settled-vs-snapshot-2026-12-15.md) is exactly that, one level down: the emailed Cash Sheet/Glimpse is
// generated before the day's bank deposit is keyed in, and it sits on CLOSED business days. In order of
// how much each layer really does in production (review S2 — be honest about this):
//   1. SETTLED-FIRST CHAIN + CRITICAL NEEDS CONFIRMED DAYS (the real protection). cashOSAmt/cashOSPct
//      lead with the Operations Report (ctrl_rows — fed daily by the ops_report email handler, owner-
//      approved 2026-12-15 as the leading source), and a CRITICAL requires >=5 Operations-Report-
//      confirmed days that breach the line on their own. An emailed-only breach is a WATCH.
//   2. The window ends on lastClosedBusinessDay(), so the still-open day is never in a figure. (Cheap and
//      always on, but the open day's row is rarely the problem.)
//   3. A row whose `updatedAt` proves capture inside its own business day is PRELIMINARY (businessDate()
//      from utils/date.js; the 4am cutover is never re-derived here) and is dropped. This is mostly INERT
//      in production: the email-parse job runs 1pm/4pm CT, so rows for closed days are stamped after
//      close, and ctrlRows/opsCashRows are never checked for pre-close capture at all. It exists for a
//      row stamped mid-day, and a timestamp can only ever prove capture-BEFORE-close, never completeness
//      (a later re-upsert bumps it).
// DEPENDENCY: all of this assumes ctrl_rows keeps being fed. If the ops_report handler stops, days stop
// being "settled", every CRITICAL downgrades to 'unconfirmed' (a WATCH), and the card says when the
// Operations Report last confirmed a day (`settledThrough`) so the silence is visible on the card.
const SNAPSHOT_SRCS = ['glimpseRows', 'cashRows'];
function _capturedBeforeClose(ts, dk) {
  if (!ts) return false;                                    // no proof either way → treated as post-close
  const t = ts instanceof Date ? ts : new Date(ts);
  if (isNaN(t.getTime())) return false;
  return businessDate(t) <= dk;
}
function _snapshotIndex(ds, loc, range) {
  const L = String(loc), rs = _dk(range.s), re = _dk(range.e), idx = {};
  for (const src of SNAPSHOT_SRCS) {
    for (const r of (ds[src] || [])) {
      if (!r || r.loc == null || !r.date || String(r.loc) !== L) continue;
      const dk = _dk(r.date);
      if (dk < rs || dk > re || r.cashOS == null || isNaN(r.cashOS)) continue;
      (idx[dk] || (idx[dk] = {}))[src] = { amt: r.cashOS, prelim: _capturedBeforeClose(r.updatedAt, dk) };
    }
  }
  return idx;
}
/** Per-day resolved cash O/S for one store: [{dk, amt, sales, source, settled}] plus preliminary dates. */
function _resolveDays(ds, loc, range) {
  const amts = metricSeriesWithSource(ds, loc, range, 'cashOSAmt');
  const salesSrc = metricSeriesWithSource(ds, loc, range, 'cashSalesBase');
  const sales = {};
  for (const k in salesSrc) sales[k] = salesSrc[k].value;
  const snaps = _snapshotIndex(ds, loc, range);
  const days = [], prelim = [];
  for (const dk of Object.keys(amts)) {
    const sl = sales[dk];
    if (!(sl > 0)) continue;                      // a day with no sales leg can't be put on a rate
    let { value: amt, source } = amts[dk];
    const settled = SETTLED_SRC.has(source);
    if (!settled) {
      const sn = snaps[dk] || {};
      const won = sn[source];
      if (won && won.prelim) {
        const alt = SNAPSHOT_SRCS.map(x => sn[x]).find(x => x && !x.prelim);
        if (alt) { amt = alt.amt; }               // a post-close capture of the same day exists → use it
        else { prelim.push(dk); continue; }       // only pre-close captures → preliminary, excluded
      }
    }
    days.push({ dk, amt, sales: sl, source, settled });
  }
  return { days, prelim };
}

/**
 * Evaluate one store.
 * @returns {{
 *   loc:string, from:string, to:string, windowDays:number,
 *   days:number, settledDays:number, unsettledDays:number,
 *   sumAmt:number, sumSales:number, pct:number|null, settledPct:number|null,
 *   worst:{date:string, amt:number}|null, threshold:number,
 *   level:'crit'|'unconfirmed'|'unverified'|'ok'|'nodata', maskedZero:boolean
 * }}
 */
export function evaluateCashIntegrity(ds, loc, opts = {}) {
  const days = opts.days || CASH_OS_WINDOW_DAYS;
  const range = opts.range || cashIntegrityRange(days, opts.end);
  const from = _dk(range.s), to = _dk(range.e);
  const out = {
    loc: String(loc), from, to, windowDays: days,
    days: 0, settledDays: 0, unsettledDays: 0,
    sumAmt: 0, sumSales: 0, pct: null, settledPct: null,
    worst: null, threshold: CASH_OS_CRIT_THRESHOLD, level: 'nodata', maskedZero: false,
    prelimDays: 0, prelimDates: [], settledThrough: null,
    // The business day still being counted right now (never in the figure); the window ends the day before.
    inProgressDay: opts.range ? null : businessDate(opts.now || new Date()),
  };
  if (!ds) return out;
  const { days: dayRows, prelim } = _resolveDays(ds, loc, range);
  out.prelimDays = prelim.length;
  out.prelimDates = prelim.sort();
  let sAmt = 0, sSales = 0, setAmt = 0, setSales = 0;
  for (const { dk, amt, sales: sl, settled } of dayRows) {
    out.days++;
    sAmt += amt; sSales += sl;
    if (settled) { out.settledDays++; setAmt += amt; setSales += sl; if (!out.settledThrough || dk > out.settledThrough) out.settledThrough = dk; }
    else out.unsettledDays++;
    if (amt < 0 && (!out.worst || amt < out.worst.amt)) out.worst = { date: dk, amt };
  }
  out.sumAmt = sAmt; out.sumSales = sSales;
  out.pct = sSales > 0 ? sAmt / sSales : null;
  out.settledPct = setSales > 0 ? setAmt / setSales : null;

  // The v6.145 live masked-zero check, kept verbatim in spirit: a stored 0% beside a real non-zero
  // dollar figure means that day's percentage can't be trusted.
  const pctSeries = metricSeriesWithSource(ds, loc, range, 'cashOSPct');
  for (const dk of Object.keys(pctSeries)) {
    const { value, source } = pctSeries[dk];
    if (value !== 0 || source === 'derived') continue;
    const amt = metricDaily(ds, loc, _d(dk), 'cashOSAmt');
    if (amt != null && Math.abs(amt) > 1) { out.maskedZero = true; break; }
  }

  if (out.days < CASH_OS_MIN_DAYS || out.pct == null) { out.level = 'nodata'; return out; }
  const breach = Math.abs(out.pct) > out.threshold;
  if (!breach) { out.level = 'ok'; return out; }
  if (out.maskedZero) { out.level = 'unverified'; return out; }
  // A breach is only CRITICAL when the days the Operations Report has already confirmed breach the line
  // on their own (and there are enough of them to judge). If it only breaches once the early-snapshot
  // days are counted in, it is a question for the next Operations Report, not an accusation.
  const confirmedBreach = out.settledDays >= CASH_OS_MIN_DAYS && out.settledPct != null && Math.abs(out.settledPct) > out.threshold;
  out.level = confirmedBreach ? 'crit' : 'unconfirmed';
  return out;
}

/** Same math over several stores at once (district tiles): Σ$ ÷ Σ sales across every store-day. */
export function evaluateCashIntegrityDistrict(ds, locs, opts = {}) {
  const days = opts.days || CASH_OS_WINDOW_DAYS;
  const range = opts.range || cashIntegrityRange(days, opts.end);
  let amt = 0, sales = 0, n = 0, stores = 0, prelimDays = 0;
  for (const loc of locs || []) {
    const { days: dr, prelim } = _resolveDays(ds, loc, range);
    prelimDays += prelim.length;
    for (const d of dr) { amt += d.amt; sales += d.sales; n++; }
    if (dr.length) stores++;
  }
  return { from: _dk(range.s), to: _dk(range.e), amt, sales, pct: sales > 0 ? amt / sales : null, storeDays: n, stores, prelimDays };
}

/** Compatibility shim: build the same shape from a hand-built `p` (tests / callers with no `ds`). */
export function cashIntegrityFromP(p) {
  const cov = (p && p._cov && p._cov.cashOSPct) || 0;
  const pct = p ? (p.cashOSPct || 0) : 0;
  const breach = Math.abs(pct) > CASH_OS_CRIT_THRESHOLD;
  let level = 'nodata';
  if (cov >= CASH_OS_MIN_DAYS) level = !breach ? 'ok' : (p._cashOSMaskedZero ? 'unverified' : 'crit');
  return {
    loc: null, from: null, to: null, windowDays: null,
    days: cov, settledDays: cov, unsettledDays: 0,
    sumAmt: null, sumSales: null, pct, settledPct: pct, worst: null,
    threshold: CASH_OS_CRIT_THRESHOLD, level, maskedZero: !!(p && p._cashOSMaskedZero),
  };
}

/**
 * The finding's own words — store, window, figure, threshold, and what the figure is made of. Every
 * card is built from the store's own numbers so two stores never read as the same sentence.
 * Returns { t, rule, m } in buildBrief's finding vocabulary, or null when there is nothing to say.
 * m keeps the 'PREFIX — TITLE: detail' shape finding-rules.js's splitFindingText expects, but the
 * TITLE carries the figure and window so even the one-line card title differs per store.
 */
export function cashIntegrityFinding(ci, storeName) {
  if (!ci || ci.pct == null || !['crit', 'unconfirmed', 'unverified'].includes(ci.level)) return null;
  const name = storeName || ('Store ' + ci.loc);
  const hasWin = ci.from && ci.to;
  const win = hasWin ? formatCashWindow(ci.from, ci.to) : null;
  const span = ci.windowDays ? ci.windowDays + ' days' : 'the recent window';
  const limit = (ci.threshold * 100).toFixed(2) + '%';
  // The first ~110 characters are what District View's store card shows, so figure + window + limit
  // go in the title segment (before the colon), and the store's own dollars/worst day come after.
  const head = `${_pct(ci.pct)} of sales over ${span}${win ? ' (' + win + ')' : ''}, limit ${limit}`;
  const dollars = ci.sumAmt != null ? ` ${_usd(ci.sumAmt)} on $${Math.round(ci.sumSales).toLocaleString()} of sales.` : '';
  const worst = ci.worst ? ` Worst day ${_mon(ci.worst.date)}: ${_usd(ci.worst.amt)}.` : '';
  const conf = hasWin ? ` ${ci.settledDays} of ${ci.days} days confirmed by the Operations Report.` : '';
  // Plain words about what the figure leaves out: the still-open business day, and any closed day whose
  // report was captured before that day closed (the owner's "report sent before end of day" artifact).
  const open = hasWin ? ` Today's cash is still being counted; showing through ${_mon(ci.to)}.` : '';
  const pre = ci.prelimDays ? ` ${ci.prelimDays} recent day${ci.prelimDays === 1 ? '' : 's'} whose report was sent before close ${ci.prelimDays === 1 ? 'is' : 'are'} left out as preliminary.` : '';
  // If the Operations Report feed has gone quiet, say so on the card (a CRITICAL silently turning into
  // 'unconfirmed' would otherwise look like the problem went away).
  const lagDays = ci.settledThrough && ci.to ? Math.round((new Date(ci.to + 'T12:00:00') - new Date(ci.settledThrough + 'T12:00:00')) / 864e5) : null;
  const feed = !hasWin ? '' : !ci.settledThrough ? ' The Operations Report has confirmed none of these days.'
    : lagDays >= 2 ? ` Operations Report last confirmed through ${_mon(ci.settledThrough)}.` : '';
  const tail = open + pre + feed;
  if (ci.level === 'crit') {
    return {
      rule: 'cashOS', t: 'crit',
      m: `CRITICAL — CASH INTEGRITY ${head}: ${name} cash over/short is past the ${limit} line.${dollars}${worst}${conf} Immediate video audit and deposit cross-reference required.${tail}`,
    };
  }
  if (ci.level === 'unconfirmed') {
    return {
      rule: 'cashOSUnverified', t: 'watch',
      m: `WATCH — CASH O/S UNCONFIRMED ${head}: ${name} reads past the line only once early-snapshot days are counted.${dollars} Confirmed days alone read ${ci.settledPct == null ? 'n/a' : _pct(ci.settledPct)} (${ci.settledDays} of ${ci.days} days). The emailed Cash Sheet is taken before the day's deposit is keyed in, so this is not escalated until the Operations Report confirms it.${worst}${tail}`,
    };
  }
  return {
    rule: 'cashOSUnverified', t: 'watch',
    m: `WATCH — CASH O/S DATA UNVERIFIED ${head}: ${name} has at least one day with a stored 0% beside a real non-zero dollar figure — the 2026-12-15 cash_os_pct bug's signature. Not promoted to CRITICAL until that day is confirmed.${tail}`,
  };
}
