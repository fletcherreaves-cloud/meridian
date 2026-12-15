// @ts-nocheck
// ── Inventory Variance Trace — "where did it happen" troubleshooting engine ──
// Notes 56 #1 (owner, 2026-08-06): plot every count touchpoint through the month
// against a trend line and visually narrow the window a variance occurred in.
//
// Grounding: qsr_fob is pulled several times a day and each row is a MONTH-TO-DATE
// CUMULATIVE snapshot (not a daily increment — see fobSnapshotByStore's doc). That
// means the FOB components (comp waste, raw waste, condiments, emp/mgr meals, stat
// variance, unexplained) already trace a real day-by-day curve with ZERO new data
// needed — differencing consecutive days' snapshots gives an actual "how much $
// variance showed up today" series. This is deliberately NOT a reconstructed
// theoretical-on-hand model from POS sales/waste rates — Meridian has no per-item
// theoretical-usage-per-unit-sold table to build that credibly, and a wrong
// "theoretical" curve would be worse than an honest one grounded in real snapshots.
// The FOB components ARE the reconciliation QSRSoft already computes (Begin +
// Purchases + Adjustments + Transfers − Promotions − End vs the physical count);
// this just exposes ITS trend day-by-day instead of only the MTD end-state number.
//
// Pure + unit-tested. Row shapes match loadQsrFob (src/lib/supabase.js) and
// analyzeCountCadence's sessions (src/engine/weekly-cadence.js).
//
// ── F/C/P class breakdown (owner request, 2026-11-05: Store Cockpit screenshot, "I was
// envisioning it displaying variance as it changes based on counts for all items. You could
// add lines for the different classes (F/C/P).") — measured, not assumed, against what
// qsr_fob actually carries at daily grain:
//   - Condiment has its OWN reported line (condimentsAmt) — unambiguously the Condiment side.
//   - eom-inventory.js's own FOB_CLASSES = ['food','condiment'] constant says FOB is a
//     Food+Condiment split with nothing else in it — so the other 5 components
//     (compWaste/rawWaste/empMeal/statVar/unexplained) are, collectively, the Food side.
//     QSRSoft does not further attribute THOSE 5 by item class at this grain, so this is the
//     finest split the data actually supports, not a guess at a finer one that isn't there.
//   - Paper has NO FOB-variance component at all — FOB structurally excludes it. The only
//     Paper $ this same qsr_fob row carries at daily grain is the P&L Paper Cost build-up
//     (pnl_paper_cost_* — pLPaperCostFromRow), which is a net-cost swing (purchases net of the
//     Begin+Purchases+Adjustments+Transfers-Promotions-End formula), NOT a counted-waste
//     variance like the other two classes. It is reported here because it is the only
//     daily-resolvable Paper $ signal that exists — do not mistake it for a "Paper variance"
//     this data model doesn't have.
import { pLPaperCostFromRow } from './eom-inventory.js';

const _dk = d => (typeof d === 'string') ? d.slice(0, 10)
  : (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
// qsr_fob's own loc padding convention has drifted between loaders this session (some
// strip the zero-padded NSN on return, some don't) — compare unpadded on both sides so
// this engine works regardless of which convention the caller's fobRows happens to carry.
const _unpad = l => String(l == null ? '' : l).replace(/^0+(?=\d)/, '');

export const FOB_TRACE_COMPONENTS = ['compWaste', 'rawWaste', 'condiment', 'empMeal', 'statVar', 'unexplained'];
const _COMP_FIELD = {
  compWaste: 'compWasteAmt', rawWaste: 'rawWasteAmt', condiment: 'condimentsAmt',
  empMeal: 'empMgrMealsAmt', statVar: 'statVarianceAmt', unexplained: 'unexplainedAmt',
};

// One store's qsr_fob rows for a period → a sorted daily trace of cumulative MTD
// snapshots + the day-over-day delta (how much $ each component added THAT day).
// `fobRows` may span more than the period (harmless — extra rows outside it are only
// used to seed same-month lookback, never cross-month: MTD resets at month start, so
// day 1 of any period always deltas vs $0, not against the prior month's total).
export function fobDailyTrace(fobRows, { loc, period, since = null } = {}) {
  const rows = (fobRows || []).filter(r => _unpad(r.loc) === _unpad(loc));
  // One row per day — if a day pulled more than once (multiple intraday runs), keep the LAST
  // (freshest) one for that date.
  const byDay = {};
  for (const r of rows) { const k = _dk(r.date); if (k) byDay[k] = r; }
  const days = Object.keys(byDay).sort();
  // `since` (Notes 58 #2) narrows the domain to start at the last ACTUAL PHYSICAL COUNT
  // instead of the calendar-month boundary — the owner's "loopback needs to go back to
  // the last submitted count".
  //
  // CONSTRAINT, and it is a hard one: qsr_fob rows are MONTH-TO-DATE CUMULATIVE, so the
  // snapshot resets at month start and the delta logic below refuses to difference across
  // that boundary. A `since` earlier than the period start therefore cannot be honoured —
  // the curve would show the reset as a cliff. It is clamped to the period, and callers
  // can detect that from the returned trace's first date.
  const inPeriod = d => (!period || d.slice(0, 7) === period) && (!since || d >= since);

  let prevCum = null, prevDay = null;
  const out = [];
  for (const day of days) {
    const r = byDay[day];
    // 2026-12-15 (dispatch, production data check): a "fob-contributors" manual snapshot
    // (qsrsoft-email-parse.mjs's 2026-12-01 fix — see that handler's own comment) deliberately
    // leaves prod_sales_amt NULL rather than write a wrong proxy. `+null||0` used to coerce that
    // into a real zero-sales day, so a trailing window landing entirely on contributors-only
    // rows (e.g. Dec's manual snapshots while the credential-login eBOS pull stays compliance-
    // paused) silently summed to $0 sales — not "unknown," a fabricated zero — and every
    // consumer (CountFobPulseTile's FOB%) divided by it and read as "no FOB data" even though
    // real $ cost components were right there in the same rows. `null` (not 0) now means "no
    // usable sales figure for this day," same distinction fobByMonth's 2026-12-10 fix already
    // draws at the month grain — a consumer can tell a true $0 sales day from a day this engine
    // simply has no denominator for.
    const hasSales = r.prodSalesAmt != null;
    const sales = hasSales ? +r.prodSalesAmt || 0 : null;
    const cum = {};
    for (const c of FOB_TRACE_COMPONENTS) cum[c] = +r[_COMP_FIELD[c]] || 0;
    cum.fob = FOB_TRACE_COMPONENTS.reduce((s, c) => s + cum[c], 0);
    cum.sales = sales;
    cum.fobPct = sales > 0 ? cum.fob / sales : null;
    // Paper's only daily-resolvable $ — see the file-header comment. Same MTD-cumulative
    // snapshot shape as the 6 FOB components, so it diffs the same way.
    cum.pLPaperCost = pLPaperCostFromRow(r, sales || 0).pLPaperCost || 0;

    if (!inPeriod(day)) { prevCum = cum; prevDay = day; continue; }   // lead-in row: seeds the delta only

    // A new calendar month resets the MTD snapshot to near-zero — don't diff across that
    // boundary (would read as a huge negative "delta" that's really just the reset).
    const sameMonth = prevDay && prevDay.slice(0, 7) === day.slice(0, 7);
    const delta = {};
    for (const c of [...FOB_TRACE_COMPONENTS, 'fob', 'pLPaperCost']) {
      delta[c] = (prevCum && sameMonth) ? cum[c] - prevCum[c] : cum[c];
    }
    // sales deltas separately — null propagates (no fabricated number) instead of NaN or a
    // false zero when either side of the diff has no usable sales figure.
    delta.sales = (cum.sales == null || (sameMonth && prevCum && prevCum.sales == null))
      ? null
      : (prevCum && sameMonth) ? cum.sales - prevCum.sales : cum.sales;
    out.push({ date: day, cumulative: cum, delta, daysSincePrev: prevDay ? _daysBetween(prevDay, day) : null });
    prevCum = cum; prevDay = day;
  }
  return out;
}

/**
 * The count day to anchor a variance trace on: the most recent real count that still
 * leaves a usable span of chart. Anchoring on a count taken yesterday would produce a
 * one-point chart, so this walks back until the window is at least `minSpanDays` wide.
 *
 * `sessions` is analyzeCountCadence's output ({ day, kind }); `eomDay` is the explicit
 * close-count day when one is known.
 */
export function lastCountAnchor(sessions = [], { asOf = null, eomDay = null, minSpanDays = 7 } = {}) {
  const days = [...new Set([...(sessions || []).map(s => s && s.day), eomDay].filter(Boolean))].sort();
  if (!days.length) return null;
  const end = asOf || days[days.length - 1];
  for (let i = days.length - 1; i >= 0; i--) {
    if (_daysBetween(days[i], end) >= minSpanDays) return days[i];
  }
  return days[0];
}

function _daysBetween(a, b) {
  const ta = new Date(a + 'T00:00:00').getTime(), tb = new Date(b + 'T00:00:00').getTime();
  return Math.round((tb - ta) / 86400000);
}

// Attach count-touchpoint context to a trace: which days had a real count (weekly-full,
// spot, or EOM), from analyzeCountCadence's `sessions` (weekly-cadence.js) + an optional
// explicit EOM lock/count day. Returns the trace with `touchpoint` set per matching day.
export function annotateTouchpoints(trace, { sessions = [], eomDay = null } = {}) {
  const byDay = {}; for (const s of sessions) byDay[s.day] = s.kind;   // 'weekly' | 'spot'
  return (trace || []).map(pt => ({
    ...pt,
    touchpoint: pt.date === eomDay ? 'eom' : (byDay[pt.date] || null),
  }));
}

// The single biggest day-over-day $ jump in `fob` (up OR down — a sudden IMPROVEMENT can be
// just as diagnostic as a worsening, e.g. a late count correction landing). This is the
// "look-back window" the count-cycle vision calls for: the day right before this one is
// where whatever happened, happened, bounded by the previous real count (touchpoint).
export function biggestJumpDay(trace) {
  if (!trace || !trace.length) return null;
  let best = null;
  for (const pt of trace) {
    if (pt.delta.fob == null) continue;
    if (!best || Math.abs(pt.delta.fob) > Math.abs(best.delta.fob)) best = pt;
  }
  if (!best) return null;
  // Bracket: the nearest PRIOR touchpoint (real count) before the jump day — the window to
  // focus on is (that count day, jump day].
  const idx = trace.findIndex(p => p.date === best.date);
  let windowStart = null;
  for (let i = idx - 1; i >= 0; i--) { if (trace[i].touchpoint) { windowStart = trace[i].date; break; } }
  return { date: best.date, delta: best.delta.fob, windowStart: windowStart || (trace[0] && trace[0].date) || null };
}

// ── Per-class (Food/Condiment/Paper) $ swing — see the file-header comment for exactly what
// each class is sourced from and why Paper is a different KIND of number than the other two.
export const FOB_CLASS_KEYS = ['food', 'condiment', 'paper'];

// One trace point → that day's $ swing for each class. Pure (no lookups), so a caller can
// map it over fobDailyTrace's output directly.
export function classDelta(pt) {
  const d = (pt && pt.delta) || {};
  return {
    food: (d.compWaste || 0) + (d.rawWaste || 0) + (d.empMeal || 0) + (d.statVar || 0) + (d.unexplained || 0),
    condiment: d.condiment || 0,
    paper: d.pLPaperCost || 0,
  };
}

// fobDailyTrace's output, with each point's class breakdown attached as `.cls`. The chart
// (and anything else wanting per-class series) consumes this instead of re-deriving it.
export function classTrace(trace) {
  return (trace || []).map(pt => ({ ...pt, cls: classDelta(pt) }));
}
