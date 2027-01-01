// @ts-nocheck
// ── EOM Inventory / Food-Cost engine ──────────────────────────────────────────
// Pure logic for the End-Of-Month inventory close (Notes 29). Consumes the
// auto-pulled QSRSoft inventory streams (On-Hand, Variance Stat, Inventory
// Summary/Usage) and derives:
//   • count progress  — how far along a store is (the ~90-95% "believes done" signal)
//   • incomplete-count diagnosis — which items/classes still need counting
//   • variance follow-ups — items whose count most likely explains a food-cost miss
//
// Domain (owner, authoritative):
//   • EOM = last 3 calendar days of the month.
//   • Food / Condiment / Paper counted on the 3rd & 2nd days out (either day, splits ok).
//   • Non-Product counted on the last day.
//   • FOB (what we control) = Food + Condiment classes only, 24–28% of revenue.
//   • Completion is inferred from the last_counted / last_submitted date columns:
//     an item is "counted" once one of those dates falls inside the count window.
//
// All functions are pure — pass `asOf` (a Date) so tests are deterministic and
// there is no Date.now() coupling. Row shapes match src/views/fob-eom.js parsers
// and the qsr_onhand / qsr_variance_stat / qsr_inventory_summary tables.

// ── Period + window helpers ───────────────────────────────────────────────────

// 'YYYY-MM' key for the month a date belongs to.
export function periodKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function daysInPeriod(period) {
  const [y, m] = String(period).split('-').map(Number);
  return new Date(y, m, 0).getDate(); // day 0 of next month = last day of this month
}

// The count window = the last COUNT_WINDOW_DAYS calendar days of the period.
export const COUNT_WINDOW_DAYS = 3;

// Local midnight Date for day `dom` of the period.
function periodDay(period, dom) {
  const [y, m] = String(period).split('-').map(Number);
  const d = new Date(y, m - 1, dom);
  d.setHours(0, 0, 0, 0);
  return d;
}

// First day of the count window (inclusive). July (31d) → the 29th.
export function countWindowStart(period) {
  return periodDay(period, daysInPeriod(period) - (COUNT_WINDOW_DAYS - 1));
}

// The last day of the month — when Non-Product must be counted.
export function lastDayOfPeriod(period) {
  return periodDay(period, daysInPeriod(period));
}

// Non-Product is counted on the LAST day of the month (not the 2nd/3rd days out like Food/Cond/Paper).
// So it's "due today" only once asOf is on or past the period's last calendar day — before that it's
// expected-uncounted ("tmrw"). On the last day (and during the early-next-month close) it IS due today.
// (owner Notes 38: chip said "tmrw" on 07/31 — the last day — when Non-Product was actually due.)
export function nonProductDueToday(period, asOf = new Date()) {
  if (!period) return false;
  const a = asOf instanceof Date ? new Date(asOf) : new Date(asOf);
  if (isNaN(a)) return false;
  a.setHours(0, 0, 0, 0);
  const l = lastDayOfPeriod(period); l.setHours(0, 0, 0, 0);
  return a.getTime() >= l.getTime();
}

// Is `asOf` inside (or past the start of) the count window for `period`?
export function inCountWindow(period, asOf) {
  const t = asOf instanceof Date ? asOf : new Date(asOf);
  return t >= countWindowStart(period);
}

// ── Class normalisation ───────────────────────────────────────────────────────
// QSRSoft class labels vary; normalise to our four buckets.
export function normClass(cls) {
  const raw = String(cls || '').trim();
  // eBOS single-letter class codes: F=Food, C=Condiment, P=Paper, N/S/M/L=Non-Product buckets.
  if (/^[FCPNSML]$/.test(raw)) {
    return ({ F: 'food', C: 'condiment', P: 'paper' })[raw] || 'nonproduct';
  }
  const s = raw.toLowerCase();
  if (/non[-\s]?product|nonprod|non prod|supplies|operating/.test(s)) return 'nonproduct';
  if (/condiment/.test(s)) return 'condiment';
  if (/paper/.test(s)) return 'paper';
  if (/food/.test(s)) return 'food';
  return 'other';
}

// Operating supplies (gloves, cleaners, liners, towels) are not part of the EOM count (owner, 2026-12-31). Non-Product means
// what is sold or given away: Happy Meal toys and cartons, promo socks. QSRSoft's On Hand report already splits them:
// "Non Product" holds only those, "Other" holds the supplies. Matched on the label itself, never on normClass() === 'other',
// so a row with a blank or unknown class still shows up as uncounted instead of vanishing.
export function isOpsSupply(cls) {
  return /^other$|suppl|operating/i.test(String(cls || '').trim());
}

// FOB = Food + Condiment (what the owner controls at EOM).
export const FOB_CLASSES = ['food', 'condiment'];
// Classes due on the 2nd/3rd days out vs the last day.
const EARLY_CLASSES = ['food', 'condiment', 'paper'];
const LATE_CLASSES = ['nonproduct'];

// Total P&L Food Cost $/% from a single qsr_fob row — the Begin+Purchases+Adjustments+
// Transfers-Promotions-End build-up QSRSoft's own "P & L Food Cost %" column reports
// (EOM Supervisor's "Total Food Cost", 2026-08-03). A different, broader metric than FOB
// (Food Over Base) below. Exported so every consumer of a qsr_fob row (fobSnapshotByStore
// here, and FOBAnalysisPanel's per-date cloud mapping — #222) computes it from this ONE
// place — a second hand-rolled copy of this formula is how #222 happened: analytics.js
// hardcoded pLFoodPct:null for cloud rows instead of deriving it, even though every field
// this needs was already loaded.
export function pLFoodCostFromRow(r, sales) {
  const pLFoodCost = (r.pnlFoodCostBegin || 0) + (r.pnlFoodCostPurchases || 0) + (r.pnlFoodCostAdjustments || 0)
                    + (r.pnlFoodCostTransfers || 0) - (r.pnlFoodCostPromotions || 0) - (r.pnlFoodCostEnd || 0);
  return { pLFoodCost, pLFoodPct: sales ? pLFoodCost / sales : null };
}

// Same Begin+Purchases+Adjustments+Transfers-Promotions-End build-up as pLFoodCostFromRow, for
// the P&L Paper Cost % line (smart-targets.js's paperCostMonthly already uses this exact formula
// inline — extracted here as the ONE place so fobSnapshotByStore below can reuse it too, same
// precedent as pLFoodCostFromRow's own #222 extraction).
export function pLPaperCostFromRow(r, sales) {
  const pLPaperCost = (r.pnlPaperCostBegin || 0) + (r.pnlPaperCostPurchases || 0) + (r.pnlPaperCostAdjustments || 0)
                     + (r.pnlPaperCostTransfers || 0) - (r.pnlPaperCostPromotions || 0) - (r.pnlPaperCostEnd || 0);
  return { pLPaperCost, pLPaperPct: sales ? pLPaperCost / sales : null };
}

// A store is treated as "believes they're done" at this overall completion.
// FOB $/% per store for a period. qsr_fob is a DAILY table, but each daily row is a period-to-date
// SNAPSHOT (the FOB report is month-keyed — the pull queries one date but the API returns the running
// month value), NOT a daily increment. So the period figure = the LATEST snapshot per store, NEVER the
// sum of the daily rows: summing ~30 snapshots inflates $ ~30× while the ratio (FOB%) survives, which
// is why only absolute-$ consumers (the AI cross-check) ever surfaced the bug. This is the ONE correct
// aggregation — kept here, pure + unit-tested, so it can't silently regress to a sum. (owner FOB 30×.)
export function fobSnapshotByStore(fobRows, period) {
  const latest = {};
  const dkey = (d) => typeof d === 'string' ? d.slice(0, 10)
    : (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
  for (const r of (fobRows || [])) {
    const k = dkey(r.date);
    if (period && k.slice(0, 7) !== period) continue;
    const loc = String(r.loc);
    const cur = latest[loc];
    if (!cur || k > cur.key) latest[loc] = { row: r, key: k };
  }
  const acc = {};
  for (const loc of Object.keys(latest)) {
    const r = latest[loc].row;
    const comp = r.compWasteAmt || 0, raw = r.rawWasteAmt || 0, cond = r.condimentsAmt || 0;
    const emp = r.empMgrMealsAmt || 0, statv = r.statVarianceAmt || 0, unex = r.unexplainedAmt || 0;
    const discCoup = r.discountCouponsAmt || 0;
    const sales = r.prodSalesAmt || 0;
    // fobAmt: an Operations Report snapshot's own FOB total (fob-current.js); its legs are rebuilt from rounded percents.
    const fob = r.fobAmt != null ? r.fobAmt : comp + raw + cond + emp + statv + unex;
    const { pLFoodCost, pLFoodPct } = pLFoodCostFromRow(r, sales);
    const { pLPaperCost, pLPaperPct } = pLPaperCostFromRow(r, sales);
    // totalBaseFood is its own reported qsr_fob column, NOT the 6-component `fob` sum above —
    // genuinely different metrics (owner explicit, dispatch 2026-09-14, smart-targets.js's own
    // baseFoodMonthly): "Base Food %" and "Food Over Base (FOB) %" / fobPct read differently.
    const pct = v => sales ? v / sales : null;
    acc[loc] = { sales, comp, raw, cond, emp, statv, unex, fob, fobPct: pct(fob),
      pLFoodCost, pLFoodPct, pLPaperCost, pLPaperPct, asOf: latest[loc].key,
      baseFoodPct: r.totalBaseFood != null ? pct(r.totalBaseFood) : null,
      discCoupPct: pct(discCoup), compWastePct: pct(comp), rawWastePct: pct(raw),
      condimentPct: pct(cond), empFoodPct: pct(emp), statLossPct: pct(statv), unexDiffPct: pct(unex) };
  }
  return acc;
}

export const BELIEVES_DONE_PCT = 0.90;
// A class is treated as complete at this fraction.
export const CLASS_DONE_PCT = 0.98;

// The most recent count/submit date on an On-Hand row (or null). Exported (dispatch #213) so
// scripts/qsrsoft-onhand-pull.mjs's FOB-freshness check reuses this "counted or submitted,
// whichever is later" logic verbatim instead of a second copy — every other consumer of this
// semantics (computeCountProgress/diagnoseIncompleteCount below) stays on the same function.
export function countedDate(row) {
  const c = row.lastCounted ? new Date(row.lastCounted) : null;
  const s = row.lastSubmitted ? new Date(row.lastSubmitted) : null;
  if (c && s) return c > s ? c : s;
  return c || s || null;
}

// Has this item been counted inside the current window?
function isCounted(row, windowStart) {
  const d = countedDate(row);
  return !!(d && d >= windowStart);
}

// ── Is this item still on the store's newest On Hand report? (2026-12-31, owner's EOM tracking sheet vs this screen) ──
// qsr_onhand is upsert-only: an item that drops off a store's report keeps its old row all month. Counting those rows as
// "not counted yet" held every finished store at 83-93%. Every row from one report carries that report's own upload time
// (qsrsoft-email-parse.mjs / saveOnHandManual), so a row whose stamp trails the newest one for its class is off the report.
//  - Per CLASS, not per store: a report exported for one class only must not make the other classes look dropped.
//  - If most of what the newest report should carry would read as dropped, it was a partial export: drop nothing.
//  - No stamp on the row = unknown = treated as still on the report.
const REPORT_STAMP_SLACK_MS = 10 * 60 * 1000;
const stampOf = r => { const t = r && r.updatedAt ? new Date(r.updatedAt).getTime() : NaN; return Number.isFinite(t) ? t : null; };
export function droppedOffReport(onHandRows) {
  const byCls = {};
  for (const r of (onHandRows || [])) {
    const t = stampOf(r); if (t == null) continue;
    (byCls[normClass(r.cls)] || (byCls[normClass(r.cls)] = [])).push(t);
  }
  const cutoff = {}, ks = Object.keys(byCls), newest = {};
  for (const k of ks) newest[k] = Math.max(...byCls[k]);
  for (const k of ks) {
    // Judge coverage over every class this same report carried: a small class (Non-Product) can legitimately lose most of its rows.
    const mates = ks.filter(j => Math.abs(newest[j] - newest[k]) <= REPORT_STAMP_SLACK_MS);
    const stamps = mates.flatMap(j => byCls[j]), cut = newest[k] - REPORT_STAMP_SLACK_MS;
    cutoff[k] = stamps.filter(t => t < cut).length > stamps.length / 2 ? -Infinity : cut;
  }
  return r => { const t = stampOf(r); return t != null && t < cutoff[normClass(r.cls)]; };
}
const confirmedOff = r => r.active === false || isDeactivatedByDescr(r.descr || r.desc);

// ── Count progress ────────────────────────────────────────────────────────────
// Given a store's On-Hand rows for a period, how far along is the count?
// Returns overall + per-class breakdown and the "believes done" flag.
export function computeCountProgress(onHandRows, { period, asOf, acceptEarly = false } = {}) {
  const rows = Array.isArray(onHandRows) ? onHandRows : [];
  if (!period) period = rows.length ? periodKey(countedDate(rows[0]) || new Date()) : null;
  // acceptEarly (count-date exception): count anything counted THIS period as done, not just the final
  // window — so a store whose approved count was early reads complete. See project-eom-count-exceptions.
  const windowStart = period
    ? (acceptEarly && /^\d{4}-\d{2}$/.test(period) ? new Date(period + '-01T00:00:00') : countWindowStart(period))
    : new Date(0);

  const byClass = {};
  const ensure = k => (byClass[k] || (byClass[k] = { total: 0, counted: 0, pct: 0, done: false }));

  let itemsTotal = 0, itemsCounted = 0, lastActivityAt = null;
  // An uncounted item that QSRSoft deactivated, or that is no longer on the store's report, is not work the store still owes.
  const dropped = droppedOffReport(rows);
  const dayTally = {};   // YYYY-MM-DD → count of items counted that day (to find the bulk-count day)
  for (const r of rows) {
    if (isOpsSupply(r.cls)) continue;
    if (!isCounted(r, windowStart) && (dropped(r) || confirmedOff(r))) continue;
    const k = normClass(r.cls);
    const bucket = ensure(k);
    bucket.total++; itemsTotal++;
    if (isCounted(r, windowStart)) {
      bucket.counted++; itemsCounted++;
      const d = countedDate(r);
      if (d && (!lastActivityAt || d > lastActivityAt)) lastActivityAt = d;
      if (d) { const key = d.toISOString().slice(0, 10); dayTally[key] = (dayTally[key] || 0) + 1; }
    }
  }
  // The "perceived full count" date = the day the BULK of items were counted (the mode), NOT the latest
  // stray touch (owner: PDL counted 07/28 but a lone 07/31 activity made lastActivityAt read 07/31). Ties
  // break to the later day. This is the date the dashboard should attribute the count to.
  let fullCountDate = null, fullCountN = -1;
  for (const day of Object.keys(dayTally)) {
    if (dayTally[day] > fullCountN || (dayTally[day] === fullCountN && day > fullCountDate)) { fullCountN = dayTally[day]; fullCountDate = day; }
  }
  for (const k of Object.keys(byClass)) {
    const b = byClass[k];
    b.pct = b.total ? b.counted / b.total : 0;
    b.done = b.total > 0 && b.pct >= CLASS_DONE_PCT;
  }

  const pctCounted = itemsTotal ? itemsCounted / itemsTotal : 0;

  // FOB-only completion (Food + Condiment) — the classes that actually matter.
  let fobTotal = 0, fobCounted = 0;
  for (const k of FOB_CLASSES) { if (byClass[k]) { fobTotal += byClass[k].total; fobCounted += byClass[k].counted; } }
  const fobPctCounted = fobTotal ? fobCounted / fobTotal : 0;

  // On the LAST day of the month Non-Product IS due today, so it joins the due-today (early) set
  // (owner Notes 38). Before then it's "late" (tomorrow). effEarly/effLate switch on that.
  const npDue = nonProductDueToday(period, asOf || new Date());
  const effEarly = npDue ? [...EARLY_CLASSES, ...LATE_CLASSES] : EARLY_CLASSES;
  const effLate = npDue ? [] : LATE_CLASSES;
  const earlyDone = effEarly.every(k => !byClass[k] || byClass[k].done);
  const lateDone = effLate.every(k => !byClass[k] || byClass[k].done);

  // TODAY'S target (owner 2026-07-30): Food + Condiment + Paper are due to 100% by EOD; Non-Product
  // isn't counted until tomorrow — UNLESS today is the last day of the month, when it's due too. So
  // the store's real "am I done today?" number is the effective-early %. Non-Product uncounted before
  // the last day is expected; on the last day it counts against today's 100%.
  let earlyTotal = 0, earlyCounted = 0;
  for (const k of effEarly) { if (byClass[k]) { earlyTotal += byClass[k].total; earlyCounted += byClass[k].counted; } }
  const earlyPctCounted = earlyTotal ? earlyCounted / earlyTotal : (itemsTotal ? pctCounted : 0);
  let lateTotal = 0, lateCounted = 0;
  for (const k of effLate) { if (byClass[k]) { lateTotal += byClass[k].total; lateCounted += byClass[k].counted; } }
  const latePctCounted = lateTotal ? lateCounted / lateTotal : 0;

  return {
    period,
    itemsTotal,
    itemsCounted,
    pctCounted,
    fobTotal,
    fobCounted,
    fobPctCounted,
    earlyTotal, earlyCounted, earlyPctCounted,   // Food+Condiment+Paper — today's 100% target
    lateTotal, lateCounted, latePctCounted,       // Non-Product — due tomorrow (or today on the last day)
    nonProductDueToday: npDue,                     // last day of month → Non-Product due today too
    byClass,
    earlyDone,
    lateDone,
    lastActivityAt,
    fullCountDate,     // the bulk-count day (mode) — the date to attribute the count to on the dashboard
    // "Believes done": TODAY's target (Food+Condiment+Paper) high enough that the store is finished
    // for today. Non-Product isn't due until tomorrow, so it must NOT hold a store below "done"
    // (owner 2026-07-30). Falls back to all-class % only if there are no early-class items.
    believesDone: earlyTotal > 0 ? earlyPctCounted >= BELIEVES_DONE_PCT : (itemsTotal > 0 && pctCounted >= BELIEVES_DONE_PCT),
    inWindow: period ? inCountWindow(period, asOf || new Date()) : false,
  };
}

// QSRSoft's `active` boolean is unreliable for detecting a truly-deactivated item (2026-08-31
// finding, measured live): items whose OWN descr text says "(Deactivated)" show active:false OR
// active:null OR even active:true (Durant #5985, Caesar Sauce Pouch WRIN 18627-002 — literally
// "(Deactivated)" in its name, active:true) -- the boolean column and the vendor's own text
// disagree with each other. The text is the more complete signal: surveyed live, every
// "(Deactivated)" item and every "(Obsolete)" item (closed parens, no countdown) has active
// false-or-null, never a case where the text says done but active is unambiguously "still good".
// Deliberately does NOT match "(Obsolete N days left" -- that's a COUNTDOWN, meaning the item is
// still active right now and will deactivate later; those items need a normal current count, not
// verify-and-clear treatment (confirmed live: they show active:true in the large majority of cases).
const _DEACTIVATED_DESCR_RE = /\((?:Deactivated|Obsolete)\)/i;
export function isDeactivatedByDescr(descr) {
  return _DEACTIVATED_DESCR_RE.test(String(descr || ''));
}

// The "bulk count day" for a set of rows -- the single calendar date most of them share, ties
// broken toward the more recent date. Shared by diagnoseIncompleteCount's lateBulk coaching flag
// (below) and computeMissedCountItems's per-class-group anchor date (further below), so the two
// can't independently drift on what "the store's current count date" means.
function modeCountedDate(rows, { classes = null, periodStart = null } = {}) {
  const tally = {};
  for (const r of rows) {
    if (classes && !classes.has(normClass(r.cls))) continue;
    const d = countedDate(r); if (!d || (periodStart && d < periodStart)) continue;
    const iso = d.toISOString().slice(0, 10); tally[iso] = (tally[iso] || 0) + 1;
  }
  let best = null, bestN = -1;
  for (const iso of Object.keys(tally)) { if (tally[iso] > bestN || (tally[iso] === bestN && iso > best)) { bestN = tally[iso]; best = iso; } }
  return best;
}

// ── Incomplete-count diagnosis ────────────────────────────────────────────────
// Which items/classes are still uncounted, ranked by their $ weight so the store
// chases the ones that actually move food cost. Uncounted, high-value items are
// the #1 driver of false variance (undercounted ending inventory → usage up).
// `acceptEarly` (owner 2026-07-31, count-date exception): the store's early count was approved as its
// EOM count (e.g., Ponce counted 07/28 and won't recount), so items counted EARLY this period are
// treated as counted — dropped from the uncounted/flagged set. See project-eom-count-exceptions.
// `windowStart` (dispatch #97, 2026-08-24): an explicit override for the completion window's
// start, for callers whose "is this counted yet" window isn't EOM's own last-3-days-of-month
// close window — e.g. the weekly-count widget's "since the store's current count attempt began."
// `period` still drives the stale-vs-early split below (which calendar month owns `periodStart`)
// even when `windowStart` overrides the window itself, so a caller can pass the current month's
// `period` for correct stale/early attribution while grading completion against its own window.
export function diagnoseIncompleteCount(onHandRows, { period, asOf, minValue = 0, acceptEarly = false, windowStart: windowStartOverride = null } = {}) {
  const rows = Array.isArray(onHandRows) ? onHandRows : [];
  const windowStart = windowStartOverride || (period ? countWindowStart(period) : new Date(0));
  // Period start (1st of the count month) so we can tell WHY an item reads "uncounted":
  //   never   — no count on record this period → a true blank (QSRSoft flags this too).
  //   early   — counted THIS period but before the final window → QSRSoft shows it counted;
  //             recounting it is the cascaded-count discussion, NOT free "just count it" money.
  //   stale   — last counted in a PRIOR period → likely an obsolete / discontinued / inactive item
  //             carrying a residual on-hand (QSRSoft drops it from the active count list). These
  //             inflate value-at-risk without being real to-count work — the Durant #5985 case.
  const periodStart = /^\d{4}-\d{2}$/.test(period || '') ? new Date(period + '-01T00:00:00') : null;

  // 2026-08-31 fix #2 (owner-reported live, Durant #5985's Fried Apple Pie / Honey Brown Butter Sce
  // Nat Flv): qsr_onhand is upsert-only (onConflict loc,period,wrin, never deleted) -- when QSRSoft
  // stops returning a WRIN in the On-Hand Report response (deactivated / dropped from the store's
  // roster), its row simply stops getting refreshed while every OTHER item in the SAME store's SAME
  // pull keeps updating. `onHandRows` is always already one-store-scoped (every caller passes a
  // per-loc slice), so the store's own freshest pull is the max `updatedAt` across these rows.
  // Live-measured (3 stores, 2026-08-31): 90-96% of a store's items refresh within 1 day of each
  // other; the tail that falls 3+ days behind the store's own freshest pull is overwhelmingly
  // already-deactivated items (the 3-7 day band at Ada was 6/7 "(Deactivated)"-tagged). This is an
  // EARLIER signal than isDeactivatedByDescr() below, which needs the row to have ALREADY been
  // refreshed with updated deactivated text -- Durant's two items sat 15+ days stale with NO
  // deactivation text at all, because they'd simply stopped appearing in Durant's on-hand response;
  // isDeactivatedByDescr() can never catch that, because the text it needs was never delivered to us.
  const STALE_PULL_GAP_MS = 3 * 24 * 3600 * 1000;
  const updatedTimes = rows.map(r => r.updatedAt ? new Date(r.updatedAt).getTime() : NaN).filter(Number.isFinite);
  const storeFreshAt = updatedTimes.length ? Math.max(...updatedTimes) : null;
  const offReport = droppedOffReport(rows);
  function droppedFromCurrentPull(r) {
    if (offReport(r)) return true;
    if (storeFreshAt == null || !r.updatedAt) return false;
    const t = new Date(r.updatedAt).getTime();
    return Number.isFinite(t) && (storeFreshAt - t) >= STALE_PULL_GAP_MS;
  }

  let uncounted = rows
    .filter(r => !isOpsSupply(r.cls) && !isCounted(r, windowStart))
    .map(r => {
      const d = countedDate(r);
      // QSRSoft's own `active` flag overrides the date-based state entirely (2026-08-30 fix,
      // generalizing the Tishomingo/#43380 finding): a deactivated item (active===false, NOT
      // null/undefined -- null means "unknown, pre-migration row", never treat that as inactive)
      // is Obsolete/Discontinued/Inactive territory regardless of when it was last counted or
      // whether it carries a nonzero residual. Previously only a HARD $0-AND-0-units item got
      // caught (the zero-substance filter below), which missed a deactivated item with a small
      // real residual (Ada-Country Club, 2026-08-30: LEMONS $11.07 and Big Mac Sauce Cup -$1.47,
      // both active:false, both still landing in the 'early' bucket and getting the aggressive
      // "recount now, real gap" framing meant for genuinely active items). Forcing 'stale' routes
      // it to the SAME "verify & clear" bucket real obsolete items already get -- consistent
      // everywhere this function's output is consumed (digest, dashboard, diagnosis report).
      // 2026-08-31 sweep: `active===false` alone still missed real cases -- Durant #5985's own Big
      // Mac Sauce Cup (active:null) and Caesar Sauce Pouch (active:true, despite its OWN descr
      // literally saying "(Deactivated)") both slipped through and re-surfaced the exact same
      // false-urgency bug the active-flag fix was meant to close. isDeactivatedByDescr() (above)
      // is the more complete signal -- see its own comment for the live measurement.
      // `confirmedDeactivated` = QSRSoft ITSELF told us (its own active flag, or its own descr
      // text) -- a fact, not an inference. `droppedFromCurrentPull()` is a WEAKER, inferred signal
      // (this row simply stopped refreshing while the rest of the store kept going) -- its own
      // measurement comment above says it, in isolation, is only ~85% right (6/7 in the original
      // sample), and 2026-08-31 live data confirms the miss is real: Ada's own Fried Apple Pie
      // carries `active: true` in QSRSoft right now (still genuinely on sale, still being counted
      // as recently as Aug 13) -- only droppedFromCurrentPull fires for it, because nobody has
      // recounted it in 11+ days, NOT because QSRSoft deactivated it. `deactivated` (used for
      // `state` routing) keeps ALL three signals -- an item that stopped refreshing still belongs
      // in the calm "verify & clear" bucket either way -- but the DISPLAY TEXT (recommendationForItem
      // below) must not claim "deactivated" as settled fact on the weak signal alone.
      const confirmedDeactivated = r.active === false || isDeactivatedByDescr(r.descr || r.desc);
      const deactivated = confirmedDeactivated || droppedFromCurrentPull(r);
      const state = deactivated
        ? 'stale' : (!d ? 'never' : (periodStart && d < periodStart ? 'stale' : 'early'));
      const totalUnits = Number(r.totalUnits) || 0;
      const valueAtRisk = Math.abs(Number(r.onHandAmt) || (Number(r.unitPrice) || 0) * totalUnits);
      return {
        wrin: r.wrin,
        descr: r.descr || r.desc,
        cls: normClass(r.cls),
        // value at risk if this item is skipped — prior on-hand amount is the best proxy
        valueAtRisk,
        lastCounted: d ? d.toISOString().slice(0, 10) : null,
        state,                                              // never | early | stale
        onHandAmt: Number(r.onHandAmt) || 0,
        totalUnits,
        // 2026-08-31 (owner req): "solve for items that are already deactivated in the system to
        // reflect such so as not to have managers waste their time chasing something already done."
        // `deactivated` is the SAME confirmed-inactive signal that already forces `state`, exposed
        // separately here because it now needs to change what a stale item is TOLD to do, not just
        // which bucket it lands in. `noActionNeeded` narrows that to the case where there's also
        // nothing left to clear: a deactivated item with $0/0-units on hand is genuinely done — the
        // owner's own correction: "we need to verify the on-hand is zero" first, because a
        // deactivated item STILL carrying a real residual (LEMONS $11.07, Big Mac Sauce Cup -$1.47
        // — the exact live Ada-Country Club cases the comment above already cites) is not done at
        // all; it still needs the residual zeroed out before close. `confirmedDeactivated` feeds
        // recommendationForItem's wording confidence, per the comment above.
        deactivated,
        confirmedDeactivated,
        // Same rule computeCountProgress uses: still on the newest report and not deactivated, so the store still has to count it.
        owed: !(offReport(r) || confirmedDeactivated),
        // Requires confirmedDeactivated, not just deactivated: excluding an item from the
        // actionable byState/byClass counts is a claim that nothing is needed, and a weak,
        // droppedFromCurrentPull()-only signal doesn't earn that claim even at $0 on hand — it
        // might just be an active item nobody's recounted recently, which still deserves a look.
        noActionNeeded: confirmedDeactivated && valueAtRisk === 0 && totalUnits === 0,
      };
    })
    .filter(r => r.valueAtRisk >= minValue)
    .sort((a, b) => b.valueAtRisk - a.valueAtRisk);
  // A never/early item with $0 on hand AND 0 units has nothing to recount — recounting it can't
  // change anything, so it shouldn't read as an action item (store 43380, WRIN 02373-015
  // APPLES/DICED: deactivated + zeroed out in QSRSoft, counted 8/15 [before the final window] →
  // state 'early', $0 value-at-risk, still surfaced as "needs recounting" purely from its count
  // date). `stale` is deliberately EXEMPT — that's the Obsolete/Discontinued/Inactive "verify &
  // clear" bucket, which exists specifically to catch a zeroed residual so the store can formally
  // deactivate it in QSRSoft; dropping zero-value items there would hide the exact rows it exists for.
  uncounted = uncounted.filter(u => u.state === 'stale' || u.valueAtRisk > 0 || u.totalUnits > 0);
  // Count-date exception: the store's early count was approved as its EOM count → early-counted items
  // are accepted (dropped from the uncounted/flagged set). Stale/never are unaffected.
  if (acceptEarly) uncounted = uncounted.filter(u => u.state !== 'early');
  // Tally by state so callers can separate true blanks from counted-early / obsolete-inactive items.
  // `noActionNeeded` items (2026-08-31, owner req) are excluded from this tally deliberately — they
  // stay in `uncounted` itself (still visible to a manager reading the list) but a confirmed-
  // deactivated, $0-on-hand item is nothing left to act on, so it shouldn't inflate an "N items need
  // attention" count/badge anywhere this tally feeds.
  const byState = { never: { n: 0, value: 0 }, early: { n: 0, value: 0 }, stale: { n: 0, value: 0 } };
  for (const u of uncounted) { if (u.noActionNeeded) continue; const b = byState[u.state]; if (b) { b.n++; b.value += u.valueAtRisk; } }

  // Late-count timing (owner 2026-07-31): Food/Condiment/Paper should be counted on the 2nd & 3rd day
  // out from EOM — NOT the last day (that's for Non-Product). If the store's BULK count of those classes
  // (the mode day) landed on the last calendar day, flag it "late" — a soft coaching note, not a gap
  // (the count IS done, just off the intended schedule). Prior-period (stale) counts are ignored.
  const lastIso = periodStart ? lastDayOfPeriod(period).toISOString().slice(0, 10) : null;
  const fcBulkDay = modeCountedDate(rows, { classes: new Set(EARLY_CLASSES), periodStart });
  const lateBulk = !!(lastIso && fcBulkDay && fcBulkDay === lastIso);

  // Roll up by class so the message to the store is "Food: 12 items left ($430)". `count`/
  // `valueAtRisk` skip `noActionNeeded` items for the same reason as byState above — the class
  // summary line is an ACTION count, and a confirmed-deactivated $0 item is not one; `items` still
  // carries it so any full per-item listing built off byClass stays complete.
  const byClass = {};
  for (const u of uncounted) {
    const b = byClass[u.cls] || (byClass[u.cls] = { cls: u.cls, count: 0, valueAtRisk: 0, items: [] });
    if (!u.noActionNeeded) { b.count++; b.valueAtRisk += u.valueAtRisk; }
    b.items.push(u);
  }

  return {
    uncountedCount: uncounted.length,
    uncountedValue: uncounted.reduce((s, u) => s + u.valueAtRisk, 0),
    uncounted,
    byClass: Object.values(byClass).sort((a, b) => b.valueAtRisk - a.valueAtRisk),
    byState,
    // "True blanks" only — items with NO count this period. This is the number that means
    // "count these before close"; early/stale items are a different (cascade / obsolete-inactive) story.
    trueBlankCount: byState.never.n,
    trueBlankValue: byState.never.value,
    // Late-count coaching (Food/Cond/Paper bulk-counted on the last day instead of the 2nd/3rd day out).
    lateBulk,
    lateBulkDay: fcBulkDay,
  };
}

// Owner req (2026-11-01): "a report to list out by location any items missed on the current
// count... All current counts should have the same count date, therefore if a date for last
// counted or last submitted is different or blank or n/a that would indicate it was not
// physically counted on the current count cycle." A deliberately DIFFERENT, stricter lens than
// diagnoseIncompleteCount's window-based uncounted/early/stale read above: this asks "does this
// item's own count date match the exact day this store's current count actually happened on,"
// not "was it counted somewhere inside the last few days of the period." The two can disagree —
// an item counted the day before the store's bulk count reads 'early' (lenient) to
// diagnoseIncompleteCount but "missed on the current count" (strict) here; both are legitimate
// reads of the same data, answering different questions.
//
// Non-Product's anchor is NOT a mode of its own counts — it's due on a SPECIFIC calendar day (the
// period's last day, see lastDayOfPeriod's own comment), so using that date directly is more
// correct than deriving a mode from however many Non-Product items happen to be counted so far.
// `onHandRows` = ONE store's rows (same calling convention as diagnoseIncompleteCount — the
// caller loops per store). `asOfOverride` ('YYYY-MM-DD') lets a user force a specific count date
// for BOTH class groups when the auto-detected mode isn't the one they mean (date-selectable, per
// the owner's own ask) — omit it to use the auto-detected anchors.
export function computeMissedCountItems(onHandRows, { period, asOfOverride = null } = {}) {
  const rows = Array.isArray(onHandRows) ? onHandRows : [];
  const periodStart = /^\d{4}-\d{2}$/.test(period || '') ? new Date(period + '-01T00:00:00') : null;
  const earlyAnchor = asOfOverride || modeCountedDate(rows, { classes: new Set(EARLY_CLASSES), periodStart });
  const lateAnchor = asOfOverride || (periodStart ? lastDayOfPeriod(period).toISOString().slice(0, 10) : null);
  const anchor = { early: earlyAnchor, late: lateAnchor };

  const dropped = droppedOffReport(rows);
  const items = [];
  for (const r of rows) {
    if (isOpsSupply(r.cls)) continue;
    if (dropped(r)) continue;   // no longer on the store's own On Hand report -- nothing to go count
    // Same exclusion diagnoseIncompleteCount makes — a confirmed-deactivated item isn't part of
    // "did the store miss this on the current count," it's the separate obsolete/discontinued story.
    const confirmedDeactivated = r.active === false || isDeactivatedByDescr(r.descr || r.desc);
    if (confirmedDeactivated) continue;
    const grp = LATE_CLASSES.includes(normClass(r.cls)) ? 'late' : 'early';
    const expected = anchor[grp];
    if (!expected) continue;   // no real count yet this cycle for this class group — nothing to compare against
    const d = countedDate(r);
    const actual = d ? d.toISOString().slice(0, 10) : null;
    if (actual === expected) continue;   // counted on the current count date — not missed
    const reason = actual == null ? 'no count date on file'
      : actual < expected ? `counted ${actual}, before this count (${expected})`
      : `counted ${actual}, after this count (${expected})`;
    items.push({
      loc: r.loc, wrin: r.wrin, descr: r.descr || r.desc, cls: normClass(r.cls),
      lastCounted: r.lastCounted ? new Date(r.lastCounted).toISOString().slice(0, 10) : null,
      lastSubmitted: r.lastSubmitted ? new Date(r.lastSubmitted).toISOString().slice(0, 10) : null,
      actualDate: actual, expectedDate: expected, classGroup: grp, reason,
      onHandAmt: Number(r.onHandAmt) || 0,
    });
  }
  return { items, anchor };
}

// ── Historical "missed" lookup — frozen count sessions, not the rolling snapshot ─────────────────
// computeMissedCountItems (above) always reads qsr_onhand, which is rolling-latest: a later
// recount overwrites last_counted/last_submitted in place, so asking it "what was missed as of a
// PAST date" with asOfOverride set only changes which date the CURRENT snapshot is compared
// against — it can't un-overwrite a recount that already happened by today. `inv_count_sessions`
// is the durable alternative: for every (loc, count_date, cls) that ever had a real session,
// scripts/qsrsoft-onhand-pull.mjs's deriveSessionRows() freezes `missing_items` — every item in
// that class's universe NOT counted on THAT exact session date — at the time, specifically so a
// later recount can never erase which items a past near-miss session still needed.
//
// Returns a map keyed by the NORMALIZED class (normClass — 'food'/'condiment'/'paper'/
// 'nonproduct'), one entry per class that has at least one matching session row for this
// loc + exact date:
//   { items: [{wrin, descr, cls}], legacy: false, classTotal, itemsCounted }  — real item-level detail
//   { items: [],                   legacy: true,  classTotal, itemsCounted }  — a real session row,
//     but it predates schema-inv-count-sessions-missing-items-2026-11-08.sql (missing_items is
//     null), so only the counted/total tally survives for it, not which specific items.
// A class with NO key in the returned map means no session row exists at all for this exact
// (loc, date, class) — the caller must say so plainly, never silently fall back to onHand (that
// reintroduces the exact bug this function exists to avoid) and never silently show nothing.
export function missedItemsFromSessions(sessionRows, { loc, asOf } = {}) {
  const out = {};
  if (!loc || !asOf) return out;
  const wantLoc = String(parseInt(loc, 10));
  for (const r of (sessionRows || [])) {
    if (String(parseInt(r.loc, 10)) !== wantLoc) continue;
    const cd = r.countDate instanceof Date ? r.countDate.toISOString().slice(0, 10) : String(r.countDate || '').slice(0, 10);
    if (cd !== asOf) continue;
    if (isOpsSupply(r.cls)) continue;
    const cls = normClass(r.cls);
    const slot = out[cls] || (out[cls] = { items: [], legacy: false, classTotal: 0, itemsCounted: 0 });
    slot.classTotal += Number(r.classTotal) || 0;
    slot.itemsCounted += Number(r.itemsCounted) || 0;
    if (r.missingItems == null) { slot.legacy = true; continue; }
    for (const it of r.missingItems) {
      // Same lightweight exclusion computeMissedCountItems makes — deriveSessionRows' own
      // universeByCls carries no active/isActive filter (by design, see its header comment), so a
      // deactivated item's name is the only deactivation signal frozen into this snapshot.
      if (isDeactivatedByDescr(it.descr)) continue;
      slot.items.push({ wrin: it.wrin, descr: it.descr || it.wrin, cls });
    }
  }
  return out;
}

// ── Variance follow-ups ───────────────────────────────────────────────────────
// Rank variance-stat items by how likely a count correction explains the miss.
// Mirrors the priority heuristic in fob-eom.js analyzeData:
//   large negative $ variance + low on-hand (few cases) ⇒ likely UNDERcount → recount up.
//   large positive variance + high days-supply ⇒ possible OVERcount → verify.
export function rankVarianceFollowups(varianceRows, onHandRows, summaryRows, { minDol = 50 } = {}) {
  const vr = Array.isArray(varianceRows) ? varianceRows : [];
  const ohMap = {}; (onHandRows || []).forEach(o => { ohMap[o.wrin] = o; });
  const sumMap = {}; (summaryRows || []).forEach(s => { sumMap[s.wrin] = s; });

  return vr
    .filter(v => Math.abs(Number(v.dolDiff) || 0) >= minDol)
    .map(v => {
      const oh = ohMap[v.wrin] || null;
      const s = sumMap[v.wrin] || {};
      const dol = Number(v.dolDiff) || 0;
      const cases = oh ? (Number(oh.cases) || 0) : 0;
      const dos = Number(s.daysSupply) || 0;
      const severity = Math.abs(dol) >= 300 ? 'critical' : Math.abs(dol) >= 100 ? 'high' : 'medium';
      const priority = Math.abs(dol) * (cases >= 3 ? 1.5 : 1) * (dos > 10 ? 0.8 : 1);
      let action = 'review';
      if (dol < 0) action = 'recount-up';          // undercounted ending inventory → correct up
      else if (dos > 10 && cases >= 1) action = 'verify-overcount';
      return {
        wrin: v.wrin,
        descr: v.descr || v.desc,
        cls: normClass(v.cls),
        dolDiff: dol,
        variance: Number(v.variance) || 0,
        rawWaste: Number(v.rawWaste) || 0,
        compWaste: Number(v.compWaste) || 0,
        onHand: oh,
        daysSupply: dos,
        severity,
        priority,
        action,
        tip: buildCountTip({ oh, s, dol }),
      };
    })
    .sort((a, b) => b.priority - a.priority);
}

export function buildCountTip({ oh, s = {}, dol = 0 }) {
  if (!oh) return 'Not on the On-Hand report — operational issue (waste, yield, or tracking), not a count error.';
  const dos = Number(s.daysSupply) || 0;
  const parts = [];
  if (oh.cases > 0) parts.push(`${oh.cases} case${oh.cases !== 1 ? 's' : ''}`);
  if (oh.packs > 0) parts.push(`${oh.packs} pack${oh.packs !== 1 ? 's' : ''}`);
  if (oh.loose > 0) parts.push(`${Number(oh.loose).toFixed(2)} loose`);
  const counted = parts.join(' + ') || 'nothing counted';
  const tip = dos < 3
    ? 'LOW on hand — look for uncounted stock in the freezer / walk-in.'
    : dos > 10
      ? 'Unusually high days-of-supply — double-check the case count is right.'
      : 'Verify the loose count.';
  return `Counted ${counted}. ${tip}`;
}

// ── Communication generator: incomplete-count nudge + diagnosis action plan ───
// For a store that believes it's finished but still has high-value items on an old
// count date, produce a ready-to-send message listing exactly what to recount — and,
// when the diagnosis engine has surfaced findings, fold those into the body as a
// concrete "what to fix" action plan (WRIN-level ±$50 variance, waste patterns, etc.).
// This is what makes the draft useful OFF the count window: even when the count looks
// complete (no On-Hand gaps), a populated `actionItems` still produces a real message.
// `storeName` is display text; `minValue` filters out trivial-dollar items.
// `actionItems` = diagnosis result `.actionItems` (medium+ severity strings);
// `diagSummary` = diagnosis `.summary`; `diagDollars` = `.totalDollars`.
export function buildIncompleteCountMessage(storeName, onHandRows, {
  period, asOf, minValue = 25, maxItems = 20,
  actionItems = [], diagSummary = '', diagDollars = 0, planMax = 12,
} = {}) {
  const diag = diagnoseIncompleteCount(onHandRows, { period, asOf, minValue });
  const hasGaps = !!diag.uncountedCount;
  const planItems = (actionItems || []).slice(0, planMax);
  const hasPlan = planItems.length > 0;
  const morePlan = (actionItems || []).length > planItems.length
    ? `\n  …and ${actionItems.length - planItems.length} more finding${actionItems.length - planItems.length !== 1 ? 's' : ''}.` : '';
  const planSection = hasPlan
    ? `Food-cost diagnosis — action plan${diagDollars ? ` (~$${Math.round(diagDollars).toLocaleString()} at stake)` : ''}:

${planItems.map(a => `  • ${a}`).join('\n')}${morePlan}`
    : '';

  // Nothing to say: count looks complete AND no diagnosis findings.
  if (!hasGaps && !hasPlan) {
    return {
      hasGaps: false, hasPlan: false,
      subject: `EOM count — ${storeName}: looks complete`,
      body: `${storeName}: your inventory count shows no outstanding high-value items and the food-cost diagnosis is clean. Nice work — go ahead and finalize.`,
      uncounted: [],
    };
  }

  // Count complete but diagnosis flagged issues (the common OFF-window case) →
  // deliver the action plan on its own instead of an empty "looks complete" note.
  if (!hasGaps && hasPlan) {
    const body =
`${storeName} — EOM food-cost review

Your inventory count looks complete, but the food-cost diagnosis flagged the following to review and correct before this period closes:

${planSection}

Please review each item, correct at the source where you can (recount + resubmit, re-log waste to the right manager/day, approve or reject the transfer), and reply with what you find. Thank you!`;
    return {
      hasGaps: false, hasPlan: true,
      subject: `EOM food-cost — ${storeName}: ${actionItems.length} item${actionItems.length !== 1 ? 's' : ''} to review${diagDollars ? ` (~$${Math.round(diagDollars).toLocaleString()})` : ''}`,
      body,
      uncounted: [],
      totalValue: diagDollars,
      count: actionItems.length,
    };
  }

  // Uncounted high-value items → recount nudge, with the action plan appended when present.
  const items = diag.uncounted.slice(0, maxItems);
  const byClass = diag.byClass.map(c => `${_titleClass(c.cls)}: ${c.count} item${c.count !== 1 ? 's' : ''} (~$${Math.round(c.valueAtRisk).toLocaleString()})`).join(' · ');
  const lines = items.map(u => `  • ${u.descr || u.wrin} — ~$${Math.round(u.valueAtRisk).toLocaleString()} on hand${u.cls ? ` [${_titleClass(u.cls)}]` : ''}`);
  const more = diag.uncountedCount > items.length ? `\n  …and ${diag.uncountedCount - items.length} more.` : '';
  const body =
`${storeName} — EOM count review

Before you finalize, these ${diag.uncountedCount} items (~$${Math.round(diag.uncountedValue).toLocaleString()}) are still showing an old count date. Uncounted ending inventory inflates usage and hurts your food-cost variance, so please physically recount and resubmit them:

${lines.join('\n')}${more}

Summary by class — ${byClass}${hasPlan ? `\n\n${planSection}` : ''}

Recount, resubmit, and reply when done. Thank you!`;
  return {
    hasGaps: true, hasPlan,
    subject: `EOM count — ${storeName}: ${diag.uncountedCount} items need recount (~$${Math.round(diag.uncountedValue).toLocaleString()})`,
    body,
    uncounted: items,
    totalValue: diag.uncountedValue,
    count: diag.uncountedCount,
  };
}

// ── Uncounted-item recommendation text (dispatch #227, District Missing-Items report) ─────────────
// Maps diagnoseIncompleteCount()'s never/early/stale `state` to the exact phrasing already proven
// in buildIncompleteCountMessage()'s body above — not new copy — so a printed all-store report reads
// consistently with the per-store recount nudge the owner already sends.
export const STATE_RECOMMENDATION = {
  never: 'Physically count and submit — no count on record this period.',
  early: 'Recount before close — last count predates the final count window; a cascade error earlier in the count can still be corrected here.',
  stale: 'Verify and deactivate in QSRSoft if no longer sold, or count if still active — no count since a prior period.',
};
export function recommendationForState(state) {
  return STATE_RECOMMENDATION[state] || 'Review this item\'s count status.';
}

// 2026-08-31 (owner req, verbatim): "we need to solve for items that are already deactivated in
// the system to reflect such so as not to have managers waste their time chasing something already
// done." STATE_RECOMMENDATION.stale's generic "verify and deactivate... or count if still active"
// line is written for an AMBIGUOUS stale item — one we don't yet know is inactive. It's the wrong
// instruction for an item diagnoseIncompleteCount() has ALREADY confirmed deactivated (`deactivated:
// true`, via QSRSoft's own active flag / description text / a dropped-from-pull signal): asking a
// manager to "verify and deactivate" something already deactivated is exactly the wasted-motion the
// owner is describing. Reuses `recommendationForState` for every other case (never/early/an
// unconfirmed stale item) rather than duplicating that copy.
//   - deactivated + $0 on hand + 0 units (u.noActionNeeded) → genuinely done, no action.
//   - deactivated but STILL carrying a residual (owner's own correction, same conversation: "we
//     need to verify the on-hand is zero... yet we were showing an on-hand amount") → not done at
//     all; the real remaining action is clearing that residual, not re-verifying deactivation.
export function recommendationForItem(u) {
  if (!u || u.state !== 'stale' || !u.deactivated) return recommendationForState(u && u.state);
  const amt = Math.round(Math.abs(u.onHandAmt ?? u.valueAtRisk ?? 0));
  // 2026-08-31 fix, same day as the first pass: `deactivated` alone isn't confident enough to
  // assert "Deactivated in QSRSoft" as fact -- it also fires on droppedFromCurrentPull() ALONE
  // (this row just stopped refreshing), which live data showed can be wrong (Ada's own Fried Apple
  // Pie: QSRSoft's own active flag says TRUE, yet it hadn't refreshed in 11+ days and only the
  // weak signal fired). Only `confirmedDeactivated` (QSRSoft's own active flag or its own descr
  // text) earns the confident wording; the weak-signal-only case gets an honest, hedged one that
  // doesn't claim a fact we don't actually have.
  if (!u.confirmedDeactivated) {
    return `Hasn't refreshed from QSRSoft in over a week (last known $${amt.toLocaleString()} on hand as of ${u.lastCounted || 'an earlier count'}) — may already be deactivated with a stale balance, or may still be active and just need a fresh count. Verify in QSRSoft.`;
  }
  if (u.noActionNeeded) return 'Already deactivated in QSRSoft, $0 on hand — no action needed.';
  return `Deactivated in QSRSoft but still carrying $${amt.toLocaleString()} on hand — zero it out (waste/write-off) before close so it doesn't ride into next period.`;
}

function _titleClass(k) {
  return { food: 'Food', condiment: 'Condiment', paper: 'Paper', nonproduct: 'Non-Product', other: 'Other' }[k] || k;
}

// ── Count-completion notification detection (dispatch #209) ────────────────────
// Generalizes the existing `notified_90` fire-once pattern (scripts/qsrsoft-onhand-pull.mjs —
// overall ~90% "believes done") to PER-CLASS completion, with the owner's exact wait/stale/
// not-started rules (memory/dispatch-209.md, "The exact rules", transcribed verbatim there):
//   1. Food+Condiment are usually counted together — wait for BOTH complete before notifying,
//      UNLESS a long period has passed with only one done (the "stale" timeout), in which case
//      notify anyway showing the stalled class's real status.
//   2. Paper is usually a separate day — the moment it completes, notify (independent trigger),
//      but ALWAYS include current Food/Condiment/Non-Product status in that same notification.
//   3. A class with zero items in the store's catalog is "not applicable" (never a fake 0%); a
//      touched-but-unfinished class is "in progress" with its real %; an untouched class with
//      real items is "not started" — never blank/missing. Every notification names every
//      relevant class's status, not just the trigger class(es).
//   4. Fire-once per store+period+trigger-kind — a later run must never re-notify for the same
//      transition even though the done-flags stay true for the rest of the month.
//
// Pure + asOf-parameterized (no Date.now() coupling) so it is deterministic to unit test. The
// caller (scripts/qsrsoft-onhand-pull.mjs) owns persistence: it must fold `triggerKinds` into
// the store's `notified_classes` marker (and stamp `${cls}_done_at` on first true) when it
// upserts `eom_count_status` — this function only DECIDES, it does not write anything.
export const NOTIFY_STALE_HOURS = 3; // default wait on a stalled Food/Condiment pairing (rule 1)
const NOTIFY_CLASS_KEYS = ['food', 'condiment', 'paper', 'nonproduct'];

// Rule 3's four-way classification for one class, for a notification payload. Never returns a
// fake 0% for a class with no items in the store's catalog — that's "not_applicable", distinct
// from "not_started" (real items, zero counted).
function classNotifyStatus(byClass, k) {
  const b = byClass && byClass[k];
  if (!b || !b.total) return { status: 'not_applicable', pct: null, total: 0, counted: 0 };
  if (b.counted === 0) return { status: 'not_started', pct: 0, total: b.total, counted: 0 };
  if (b.done) return { status: 'complete', pct: b.pct, total: b.total, counted: b.counted };
  return { status: 'in_progress', pct: b.pct, total: b.total, counted: b.counted };
}

// `prevStatus` — the store's PRIOR `eom_count_status` row (about to be overwritten this run):
//   needs `food_done/condiment_done/paper_done/nonproduct_done`, the matching `*_done_at`
//   timestamps, and `notified_classes` (the fire-once marker — an array of trigger-kind strings
//   already fired for this store+period, e.g. `['paper']`).
// `newProgress` — this run's fresh `computeCountProgress()` output.
// Returns `{ shouldNotify:true, triggerClasses, triggerKinds, reasons, classStatuses }` or
// `null` when there is nothing to notify this run (fire-once already consumed every trigger
// that is currently satisfied, or nothing is complete/stale enough yet).
export function detectCountNotifications(prevStatus, newProgress, { staleHours = NOTIFY_STALE_HOURS, asOf = new Date() } = {}) {
  const prev = prevStatus || {};
  const byClass = (newProgress && newProgress.byClass) || {};
  const now = asOf instanceof Date ? asOf : new Date(asOf);

  // Every relevant class's status, always (rule 3) — one shared payload reused by every trigger.
  const classStatuses = {};
  for (const k of NOTIFY_CLASS_KEYS) classStatuses[k] = classNotifyStatus(byClass, k);

  const isDone = k => !!(byClass[k] && byClass[k].done);
  const wasDone = k => !!prev[`${k}_done`];
  // The timestamp to reason about for class k: the stamp already on the prior row if it was
  // already done coming into this run, else "now" if it just flipped true THIS run, else null
  // (not done at all). The actual stamping into `${k}_done_at` is the caller's job (Task 2's
  // schema) — this only reads what the caller already knows plus what just became true.
  const doneAt = k => {
    const stamp = prev[`${k}_done_at`];
    if (stamp) return new Date(stamp);
    return (isDone(k) && !wasDone(k)) ? now : null;
  };
  const alreadyFired = kind => Array.isArray(prev.notified_classes) && prev.notified_classes.includes(kind);

  const firing = []; // { kind, classes, reason }

  // ── Rule 1: Food + Condiment pairing ────────────────────────────────────────
  if (!alreadyFired('food_condiment')) {
    if (isDone('food') && isDone('condiment')) {
      // Both read complete (whether they flipped true in the same run, or one arrived after the
      // other was already done) — fire immediately, no need to wait for the stale timer.
      firing.push({ kind: 'food_condiment', classes: ['food', 'condiment'], reason: 'both_complete' });
    } else if (isDone('food') !== isDone('condiment')) {
      // Exactly one done, the other still isn't — hold off unless the done one has been sitting
      // long enough (owner: "a long period... since it last submitted") that the store likely
      // isn't coming back to finish the pair today. Notify with the stalled class's REAL status
      // (never "not started" just because it's the one holding things up — rule 3 reserves that
      // for a class with zero counted items).
      const doneClass = isDone('food') ? 'food' : 'condiment';
      const at = doneAt(doneClass);
      if (at && (now - at) > staleHours * 3600 * 1000) {
        firing.push({ kind: 'food_condiment', classes: [doneClass], reason: 'stale_timeout' });
      }
    }
  }

  // ── Rule 2: Paper — independent trigger ─────────────────────────────────────
  if (!alreadyFired('paper') && isDone('paper')) {
    firing.push({ kind: 'paper', classes: ['paper'], reason: 'paper_complete' });
  }

  if (!firing.length) return null;

  return {
    shouldNotify: true,
    triggerClasses: [...new Set(firing.flatMap(f => f.classes))],
    triggerKinds: firing.map(f => f.kind),
    reasons: firing.map(f => f.reason),
    classStatuses,
  };
}

// ── Scoreboard row fields (dispatch #227) ───────────────────────────────────────
// The exact Store/State/Count%/FOB%/FOB$ fields eom-dashboard.js's own Scoreboard-tab CSV export
// (`exportCSV`) reads off a `rows` entry — factored out here (an engine file both eom-dashboard.js
// and the new "send to teams" snapshot report, eom-team-snapshot.js, can import without one view
// file importing the other) so the two reports can never drift on these 5 numbers (the "two panels
// disagree on one number" trap CLAUDE.md's Dev Rules calls out). `r` is one entry from
// EOMDashboardPanel's `rows`/`allRows` array (buildStoreStatus-shaped, with `.org`/`.prog`/
// `.fobPct`/`.fob$`/`.name`). Returns raw values (fractions for the two percents), not
// pre-formatted strings — each caller keeps its own display formatting (CSV vs. a printed table).
export function scoreboardRowFields(r) {
  return {
    store: r.name,
    state: r.org === 'emerald' ? 'FL' : 'OK',
    countPct: r.prog.earlyPctCounted ?? r.prog.pctCounted,
    fobPct: r.fobPct,
    fobDollar: r.fob$,
  };
}

// ── Store status roll-up (for the EOM dashboard + notification trigger) ────────
// Combines count progress with a FOB snapshot into one dashboard row per store.
export function buildStoreStatus({ loc, period, onHandRows, fobSnapshot, asOf } = {}) {
  const prog = computeCountProgress(onHandRows, { period, asOf });
  return {
    loc,
    period,
    itemsTotal: prog.itemsTotal,
    itemsCounted: prog.itemsCounted,
    pctCounted: prog.pctCounted,
    fobPctCounted: prog.fobPctCounted,
    byClass: prog.byClass,
    lastActivityAt: prog.lastActivityAt,
    believesDone: prog.believesDone,
    // fires the "store thinks they're finished — begin review" alert
    shouldNotify: prog.believesDone && prog.inWindow,
    fobPct: fobSnapshot?.fobPct ?? null,
    totalFcPct: fobSnapshot?.totalFcPct ?? null,
  };
}

// ── Manual-upload gap-fill merge (On-Hand / Variance Stat) ──────────────────────
// QSRSoft Operator Security Notice compliance pause (2026-11-16, CLAUDE.md) took the automated
// On-Hand and Variance Stat pulls offline with no prior manual-upload fallback. Fallback parsers
// now exist (parsers/inventory-parse.js's parseOnHandData/parseVarianceData) that produce rows
// in the exact shape their cloud-loader counterpart returns (loadQsrOnHand/loadQsrVarianceStat,
// src/lib/supabase.js) — this is the merge step every real consumer calls right after its own
// cloud fetch, same "auto always wins, manual only fills a genuine gap" discipline every other
// manual-upload stream in this app follows (CLAUDE.md's "Auto/emailed-first, freshest-wins").
//
// A manual row NEVER overrides a (loc,wrin) the cloud already covers for this period — the
// caller is expected to have already scoped both `cloudRows` and `manualRows` to the SAME
// period before calling this (both loaders/parsers carry their own `period` field; this
// function does not re-check it, to stay a plain array merge with no period-string coupling).
export function mergeManualGapFill(cloudRows, manualRows) {
  const covered = new Set((cloudRows || []).map(r => `${r.loc}|${r.wrin}`));
  const gapFill = (manualRows || []).filter(r => !covered.has(`${r.loc}|${r.wrin}`));
  return [...(cloudRows || []), ...gapFill];
}
