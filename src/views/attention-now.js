// @ts-nocheck
// ── Attention feed hook ────────────────────────────────────────────────────────
// useAttentionFeed fuses buildBrief's per-store findings with the cross-domain
// detectors in src/engine/attention-feed.js (food-cost outliers, behind-LY,
// drive-thru speed, sync health, visit-readiness, signal decay) into one ranked
// feed. The standalone "Attention Now" modal that used to render this feed
// directly (WhatNeedsAttentionPanel) was retired 2026-08-10 (issue #115) — its
// content is fully absorbed into AttentionPanel (src/views/analytics.js), which
// this hook now feeds exclusively.
import { oepeTarget } from '../engine/oepe-windows.js';
import * as React from 'react';
import { STORE_NAMES, DEFAULT_TARGETS, DEFAULT_MODEL_ASSIGNMENTS, unpadLoc } from '../constants.js';
import { matchedVsLY } from '../engine/vs-ly.js';
import { metricAvg, metricRate, metricSeries } from '../engine/metric-source.js';
import { computeVisitReadiness } from '../engine/visit-readiness.js';
import { lastClosedBusinessDay } from '../engine/swing-feed.js';
import { addD } from '../utils/date.js';
import { buildAttentionFeed, mergeWorstSalesLY } from '../engine/attention-feed.js';
import { topAlertsFor, MAX_CARDS_PER_USER } from '../engine/alert-quality.js';
import { rankCommentOpportunities } from '../engine/csat-opportunities.js';
import { computeOepeDollarGap, computeDaypartErosion } from '../engine/revenue-opportunity.js';
import { districtOpportunity, mtdRange } from '../engine/opportunity-district.js';
import { dueForReview, toAttentionItem } from '../engine/coaching-loop.js';
import { loadGradedVisits, loadSavedCorrelations, loadEomCountExceptions, loadEomIntegrityFlags } from '../lib/supabase.js';
import { recordFireVolume, hydrateFireVolume } from '../engine/insight-ledger-measure.js';

const { useMemo, useState, useEffect } = React;
export const unpad = (l) => String(l || '').replace(/^0+/, '') || String(l || '');
const nm = (l) => STORE_NAMES[unpad(l)] || unpad(l);

// FOB-by-store for the latest month present in the auto qsr_fob stream (same
// Σ$ ÷ Σsales math the dashboard uses). Exported for patch-heatmap.js (#201) — same
// per-store FOB% calc, a different consumer.
export function fobByStoreLatest(rows) {
  const monthOf = (r) => (typeof r.date === 'string' ? r.date : (r.date && r.date.toISOString ? r.date.toISOString() : '')).slice(0, 7);
  const months = [...new Set((rows || []).map(monthOf).filter(Boolean))].sort();
  const latest = months.pop();
  if (!latest) return {};
  const acc = {};
  for (const r of rows) {
    if (monthOf(r) !== latest) continue;
    const loc = unpad(r.loc);
    const a = acc[loc] || (acc[loc] = { sales: 0, fob: 0 });
    a.sales += r.prodSalesAmt || 0;
    a.fob += (r.compWasteAmt || 0) + (r.rawWasteAmt || 0) + (r.condimentsAmt || 0) + (r.empMgrMealsAmt || 0) + (r.statVarianceAmt || 0) + (r.unexplainedAmt || 0);
  }
  for (const loc in acc) { const a = acc[loc]; a.fob$ = a.fob; a.fobPct = a.sales ? a.fob / a.sales : null; }
  return acc;
}

// ── Shared engine hook (Needs Attention / Attention Now merge, Part 1) ──────────────────────
// Both AttentionPanel (analytics.js) and WhatNeedsAttentionPanel below now go through this ONE
// hook, so buildAttentionFeed is the single engine for both instead of AttentionPanel grouping
// store.findings itself. `briefFindings` (buildBrief's per-store findings, already carrying
// severity/category/dollars/title/detail/loc via finding-rules.js's attachFindingMeta) is
// merged in alongside the other 9 detectors via findingsToFeedItems, so a store showing up in
// EITHER of the old panels shows up here too.
//
// `max` is a real parameter, not a fixed constant, because the two consumers need genuinely
// different shapes: WhatNeedsAttentionPanel wants a flat top-N "what to look at first" list
// (max:20, unchanged from before); AttentionPanel wants a store-GROUPED view where a flat
// top-15/20 cap would silently drop whole stores, so it passes an effectively unbounded max —
// rankAttention's own no-silent-caps warning is what protects against that mistake being made
// silently at either call site, not a magic number picked here.
// 'YYYY-MM-DD' of a range's end (Date or date string), local calendar day; null when absent.
function _rangeEndYmd(range) {
  const e = range && range.e;
  if (!e) return null;
  if (typeof e === 'string' && /^\d{4}-\d{2}-\d{2}/.test(e)) return e.slice(0, 10);
  const d = e instanceof Date ? e : new Date(e);
  if (isNaN(+d)) return null;
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

export function useAttentionFeed({ ds, stores, dateRange, max = 20 }) {
  const allLocs = useMemo(() => (stores || []).filter(s => /^\d+$/.test(s.loc)).map(s => s.loc), [stores]);
  // View As Role scoping (owner bug report 2026-11-11) -- shared loc-membership set for every
  // detector below that needs to filter a raw ds.* array which carries no loc scoping of its
  // own (coachingCycles, smgRows), same allLocs this hook's other detectors already loop over.
  const allowedLocSet = useMemo(() => new Set(allLocs.map(unpadLoc)), [allLocs]);

  // Phase-2 inputs load async (graded visits → readiness; saved correlations → decay; EOM exceptions).
  const [gradedVisits, setGradedVisits] = useState(ds?.gradedVisits || null);
  const [savedCorr, setSavedCorr] = useState(null);
  const [exceptions, setExceptions] = useState(null);   // eom_count_exceptions for the current period → Integrity
  const [integrity, setIntegrity] = useState(null);     // eom_integrity_flags (recount-padding batches) → Integrity

  // #178 item 3: hydrateFireVolume was exported/tested but never called — each device
  // accumulated its own day buckets and they were never unioned, contradicting the Insight
  // Ledger design's stated premise of measuring "a week of real multi-device usage." One-shot
  // on mount, same as this hook's other startup reads below. See insight-ledger-measure.js.
  useEffect(() => { hydrateFireVolume(() => {}); }, []);

  useEffect(() => {
    let live = true;
    if (!ds?.gradedVisits) loadGradedVisits().then(v => { if (live) setGradedVisits(v || []); }).catch(() => { if (live) setGradedVisits([]); });
    loadSavedCorrelations().then(c => { if (live) setSavedCorr(c || []); }).catch(() => { if (live) setSavedCorr([]); });
    const period = new Date().toISOString().slice(0, 7);
    loadEomCountExceptions({ period }).then(m => { if (live) setExceptions(m || {}); }).catch(() => { if (live) setExceptions({}); });
    loadEomIntegrityFlags({ period }).then(f => { if (live) setIntegrity(f || []); }).catch(() => { if (live) setIntegrity([]); });
    return () => { live = false; };
  }, [ds]);

  const visitStores = useMemo(() => {
    if (!gradedVisits) return [];
    // computeVisitReadiness returns { stores, district, weights, ... } — NOT an array.
    // visitRisk() does `for (const s of (stores || []))`, so passing the whole object
    // throws "(e || []) is not iterable" and takes the panel down. This was latent from
    // v4.552: the try/catch returned [] whenever the call THREW for want of graded-visit
    // data, which masked it. It only surfaced once the data was complete enough to
    // succeed — a crash that appears when the data gets better.
    // View As Role scoping (owner bug report 2026-11-11, the same leak found in At A Glance's
    // own VisitReadinessTile) -- computeVisitReadiness always scores the FULL ds regardless of
    // caller scope, so its result must be narrowed to allLocs (this hook's own already-scoped
    // store list) before it reaches buildAttentionFeed's visitRisk(), the same "narrow the
    // input" pattern this file's other detectors already use via allLocs.map(...).
    try {
      const all = computeVisitReadiness({ ...ds, gradedVisits })?.stores || [];
      if (!allLocs.length) return all;
      const allowed = new Set(allLocs.map(unpadLoc));
      return all.filter(s => allowed.has(unpadLoc(s.loc)));
    } catch { return []; }
  }, [ds, gradedVisits, allLocs]);

  return useMemo(() => {
    // Freshest business date across the auto streams → data age in days.
    const tMs = Date.now();
    const pick = (arr) => (arr || []).map(r => r.date).filter(Boolean)
      .map(d => d instanceof Date ? d.getTime() : new Date(d).getTime())
      .filter(ms => !Number.isNaN(ms) && ms <= tMs);
    const fresh = [...pick(ds?.laborRows), ...pick(ds?.qsrActSummaryRows), ...pick(ds?.qsrFobRows), ...pick(ds?.glimpseRows), ...pick(ds?.salesLedgerRows)];
    const ageDays = fresh.length ? Math.floor((tMs - Math.max(...fresh)) / 864e5) : null;

    const fobByStore = fobByStoreLatest(ds?.qsrFobRows || []);
    // Card req-1797365100007 (e): no card fires on a value that came from a fallback window or a feed
    // that has gone quiet. (1) a caller range that says it silently fell back (`isFallback`, set by
    // At A Glance's effectiveDateRange) contributes no window-based rows; (2) a store whose own feed has
    // no value for ANY of the last 3 closed business days is a missing feed, not a store at zero, so its
    // sales / guest-count / speed rows are dropped rather than graded on stale or empty history.
    const windowOk = !(dateRange && dateRange.isFallback);
    const _recentEnd = lastClosedBusinessDay();
    const _recent = { s: addD(_recentEnd, -2), e: _recentEnd };
    const feedLive = (loc, key) => { try { return Object.keys(metricSeries(ds, loc, _recent, key) || {}).length > 0; } catch { return false; } };
    const salesLYWindow = !windowOk ? [] : allLocs.filter(loc => feedLive(loc, 'sales')).map(loc => { const m = matchedVsLY(ds, [loc], dateRange); return { loc, cur: m.cur, ly: m.ly }; })
      .filter(r => r.ly > 0);
    // Rolling 28-day window, independent of whatever dateRange is currently selected — a
    // real multi-week decline shouldn't need to clear salesBehindLY's threshold in one
    // specific week to surface here (Notes 63 part 2). >=14-of-28 matched-days floor mirrors
    // the same guard buildBrief's trailing-28-day detector uses (engine/pipeline.js), so an
    // aggregate built from a handful of days doesn't get treated as a trend.
    // Ends on the last CLOSED business day, not literal "now" — otherwise today's
    // still-filling partial day matches against a FULL last-year day and inflates every
    // decline (signature #4 — same defect the swing alarm hit 2026-08-07, see
    // swing-feed.js's businessDate() doc).
    const lastClosedRolling = lastClosedBusinessDay();
    const rollingRange = { s: addD(lastClosedRolling, -27), e: lastClosedRolling };
    const salesLYRolling = allLocs.filter(loc => feedLive(loc, 'sales')).map(loc => {
      const m = matchedVsLY(ds, [loc], rollingRange);
      return { loc, cur: m.cur, ly: m.ly, days: m.days };
    }).filter(r => r.ly > 0 && r.days >= 14);
    // Worse of the two windows per store — never averaged, never both shown (that would be
    // a duplicate row for the same store at two severities).
    const salesLY = mergeWorstSalesLY(salesLYWindow, salesLYRolling);

    // GH #316 — guest counts get the same auto-first/matched-day/worst-of-two-windows
    // treatment as sales above (mirrors salesLYWindow/salesLYRolling exactly, kind:'gc').
    const gcLYWindow = !windowOk ? [] : allLocs.filter(loc => feedLive(loc, 'gc')).map(loc => { const m = matchedVsLY(ds, [loc], dateRange, 'gc'); return { loc, cur: m.cur, ly: m.ly }; })
      .filter(r => r.ly > 0);
    const gcLYRolling = allLocs.filter(loc => feedLive(loc, 'gc')).map(loc => {
      const m = matchedVsLY(ds, [loc], rollingRange, 'gc');
      return { loc, cur: m.cur, ly: m.ly, days: m.days };
    }).filter(r => r.ly > 0 && r.days >= 14);
    const gcLY = mergeWorstSalesLY(gcLYWindow, gcLYRolling);

    // GH #316 — traffic/sales divergence (the McValue signature) needs BOTH legs over the
    // SAME window so the two percentages are comparable; mergeWorstSalesLY above can pick a
    // different window per side for the single-metric detectors, which would misalign this
    // check. Built from the same rolling 28-day matched-day sums already computed for
    // salesLYRolling/gcLYRolling, joined by loc — a store missing a reliable window on either
    // side (filtered out above) simply has no divergence row, same null-safe pattern as dtRows.
    const salesRollByLoc = new Map(salesLYRolling.map(r => [r.loc, r]));
    const gcRollByLoc = new Map(gcLYRolling.map(r => [r.loc, r]));
    const trafficRows = allLocs.map(loc => {
      const s = salesRollByLoc.get(loc), g = gcRollByLoc.get(loc);
      if (!s || !g) return null;
      return { loc, curSales: s.cur, lySales: s.ly, curGc: g.cur, lyGc: g.ly };
    }).filter(Boolean);

    // Drive-thru speed vs each store's own OEPE target. The slowDT detector has been
    // implemented and tested since the engine was written but was never fed inputs, so
    // it silently contributed nothing. Sourced through metricRate (auto-first per day,
    // true Σ/Σ period rollup — dispatch #155, was metricAvg) per the standing rule — never
    // filter opsRows directly. `dateRange` is this hook's own caller-supplied prop (the
    // app's top-level toolbar range), which this "Attention Now" LIVE-monitoring panel has
    // no reason to assume excludes the current, still-open business day — genuinely the
    // shape metricRate exists for, not just a defensive conversion.
    // Note: OEPE is a mean of daily values, not car-weighted — the source stores it as a
    // ratio with no car count (see memory/notes-57-metric-registry-plan.md §4).
    // Decisions Panel Inventory salvage #4 — dollars was hardcoded 0 here (slowDT's own header
    // comment named this exact gap: "cannot rank against FOB or sales items"). computeOepeDollarGap
    // (engine/revenue-opportunity.js) needs a few supporting per-store factors (dtGC/avgCheck/
    // laborPct/tpph) beyond oepe itself — those come from the store's own computed `.p`, but the
    // oepe/target VALUES it's compared against stay exactly what they already were (dt/tgt from
    // metricRate/DEFAULT_TARGETS above), not store.p.oepe — preserving dispatch #155's freshness
    // fix rather than silently reverting to whatever staleness that dispatch moved away from.
    const storesByLoc = new Map((stores || []).map(s => [s.loc, s]));
    const dtRows = (!windowOk ? [] : allLocs.filter(loc => feedLive(loc, 'oepe'))).map(loc => {
      const dt = metricRate(ds, [loc], dateRange, 'oepe');
      // Whole-day OEPE is graded against the target of its own window (total day): from 2027 that is the yearly total-day
      // target, before that the built-in value, exactly as before (oepeTarget keeps the legacy value for earlier dates).
      const legacyTgt = (DEFAULT_TARGETS[unpad(loc)] || {}).tOepe;
      const tgt = _rangeEndYmd(dateRange) ? oepeTarget({ ds, loc: unpad(loc), ymd: _rangeEndYmd(dateRange), window: 'day', legacy: legacyTgt }).value : legacyTgt;
      if (dt == null || tgt == null) return null;
      const s = storesByLoc.get(loc);
      const oepeGap = s?.p ? computeOepeDollarGap({ ...s.p, oepe: dt }, { tOepe: Number(tgt) }) : null;
      return { loc, dt, target: Number(tgt), dollars: oepeGap ? oepeGap.dailyOpportunity : 0 };
    }).filter(Boolean);

    // Decisions Panel Inventory salvage #5 — computeDaypartErosion (engine/revenue-
    // opportunity.js) is the same asymmetric-decline computation RevenueIntelligence already
    // ships; this hook receives no `settings` prop, so weeksBack falls to that function's own
    // default (6), matching what a store would see with default settings there too.
    const erosionRows = allLocs.map(loc => ({ loc, result: computeDaypartErosion(loc, ds, undefined) })).filter(r => r.result);

    const countExceptionRows = Object.entries(exceptions || {}).map(([loc, e]) => ({ loc, acceptedDate: e.acceptedDate, approvedBy: e.approvedBy }));
    const integrityItems = (integrity || []).map(f => ({ id: `intg-${f.loc}-${f.kind}`, loc: f.loc, severity: f.severity, dollars: f.dollars, title: `${nm(f.loc)} — ${f.title || 'integrity flag'}`, detail: f.detail, nav: 'analytics' }));
    const briefFindings = (stores || []).flatMap(s => s.findings || []);
    // #208 — coaching-cycle reviews due. dueForReview()+toAttentionItem() (engine/
    // coaching-loop.js) do all the real work; this hook just supplies ds.coachingCycles and
    // the store-name lookup, matching every other detector input on this line.
    // View As Role scoping (owner bug report 2026-11-11) -- dueForReview() has no loc filter of
    // its own and each cycle row carries a `.loc` (toAttentionItem's id is `coaching-review-
    // ${cycle.loc}-...`), so ds.coachingCycles must be narrowed to allLocs here first, same as
    // every other detector in this hook -- otherwise a simulated lower role could see another
    // store's coaching-review-due item in their Attention feed.
    const coachingCyclesScoped = allLocs.length
      ? (ds?.coachingCycles || []).filter(c => allowedLocSet.has(unpadLoc(c.loc)))
      : (ds?.coachingCycles || []);
    const coachingItems = dueForReview(coachingCyclesScoped).map(c => toAttentionItem(c, nm));
    // Opportunity $ (memory/design-opportunity-dollars.md) — MTD Labor+Food+GC $ vs each
    // store's own target, combined into ONE cross-domain figure per store (opportunityAlerts
    // below is deliberately separate from fobOutliers/fobOverTarget above, not a duplicate of
    // either — see that detector's own comment in attention-feed.js).
    const opportunityByStore = districtOpportunity(ds, ds?.qsrFobRows || [], allLocs, mtdRange()).perStore;
    // Decisions Panel Inventory salvage #6 (forecastCalibrationGap) — the store's own weekly
    // backtest MAPE from DEFAULT_MODEL_ASSIGNMENTS, the same static per-store figure
    // modelHealthScore (engine/forecast.js) reads for its own Accuracy component; no live
    // override lookup here either, matching that existing precedent rather than introducing a
    // new one.
    const mapeRows = allLocs.map(loc => {
      const mape = DEFAULT_MODEL_ASSIGNMENTS[unpad(loc)]?.weekly?.mape;
      return mape != null ? { loc, mape } : null;
    }).filter(Boolean);
    // GH #317 — rankCommentOpportunities() (csat-opportunities.js) already ranks stores by
    // real guest-comment detractor volume and already feeds the SMG VOICE panel's own
    // Opportunities tab, but nothing fed it into this cross-domain feed — csatOpportunityAlerts
    // below is a pure function over this already-computed result, matching every other
    // detector's "already-computed inputs" convention.
    // View As Role scoping (owner bug report 2026-11-11) -- rankCommentOpportunities takes
    // whatever rows it's given with no loc filter of its own, so the input must already be
    // narrowed to allLocs here, same as every other detector in this hook.
    const smgRowsScoped = allLocs.length ? (ds?.smgRows || []).filter(r => allowedLocSet.has(unpadLoc(r.loc))) : (ds?.smgRows || []);
    const csatOpportunities = rankCommentOpportunities(smgRowsScoped, { storeName: nm });
    // issue #143 — Insight Ledger step 0 instrumentation. Observation only: recordFireVolume
    // never touches what buildAttentionFeed returns, it just writes a day-bucketed count of
    // what fired to a throwaway Supabase blob. See engine/insight-ledger-measure.js.
    return buildAttentionFeed({ fobByStore, targetsByLoc: DEFAULT_TARGETS, salesLY, dtRows, ageDays, visitStores, savedCorrelations: savedCorr || [], countExceptionRows, integrityItems, briefFindings, coachingItems, opportunityByStore, mapeRows, erosionRows, csatOpportunities, gcLY, trafficRows, storeName: nm, max, onFireVolume: recordFireVolume });
  }, [ds, stores, allLocs, dateRange, visitStores, savedCorr, exceptions, integrity, max]);
}

// WhatNeedsAttentionPanel (the standalone "Attention Now" modal) was retired 2026-08-10
// (issue #115, Part 2 of the merge into Needs Attention — AttentionPanel in analytics.js).
// Its content is fully absorbed there: the pinned district strip carries the loc-less
// items (staleData, signalDecay) this panel used to be the only surface for.


// The card list every card surface reads (Needs You Today today; Vera's "My store today" next): the same
// feed, then alert-quality.js's topAlertsFor() -- usable, one per store per cause, ranked by dollars,
// at most `n` cards plus the count behind "see all". `locs` narrows to a store scope; `isAcked` hides
// what the viewer already dismissed.
export function useTopAlerts({ ds, stores, dateRange, locs, isAcked, n = MAX_CARDS_PER_USER }) {
  const feed = useAttentionFeed({ ds, stores, dateRange, max: Infinity });
  return useMemo(() => topAlertsFor({ items: feed, locs, isAcked }, n), [feed, locs, isAcked, n]);
}
