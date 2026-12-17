// @ts-nocheck
// R1 (dispatch16, 2026-08-18) — panels must not read raw metric rows.
//
// src/engine/metric-source.js exists specifically so a metric's value comes from ONE place
// (auto stream first, manual fill as last resort) — see CLAUDE.md's "Source data through the
// shared helpers" standing rule. Reading ds.laborRows/ctrlRows/opsRows directly in a PANEL
// re-introduces the manual-only bug class (recent windows blank/"-100%"/"-32%") that
// metric-source.js was built to retire. Nine of the last fifteen dispatch16-era defects were
// this same shape recurring in a file nobody had checked — this ratchet exists so the count
// can only go DOWN from here, never creep back up unnoticed.
//
// SCOPE: src/views/ ONLY. src/features/session.js is the PIPELINE layer where `ds` itself is
// assembled — reading raw rows there is its job, not a violation. The rule is that PANELS must
// not source metrics from raw rows; it was never that raw rows are untouchable anywhere. Do
// NOT widen this test's ROOT to src/features/ "to be thorough" — that conflates the two layers
// dispatch16 explicitly kept separate (see its own body: "features/session.js is the pipeline
// layer... reading raw rows there is its job").
//
// BOTH DIRECTIONS matter, same as sync-failure-watch.test.js and light-mode-white-alpha.test.js
// (the only two ratchets in this repo whose class has never recurred):
//   - count > CEILING → FAIL, naming the new file:line (a violation crept in)
//   - count < CEILING → FAIL, saying "lower the ceiling to N" (a stale ceiling is silent loss
//     of protection — a check that runs, passes, and cannot fail in the case it exists for)
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'src/views';
// Measured fresh against origin/main, 2026-08-18 (re-measured per dispatch16's own instruction
// — main has moved since the dispatch's "~162/13 files at v5.034" estimate; this run landed on
// the identical number, so no drift occurred between v5.034 and this ratchet's seed commit).
// Dispatch #68 (2026-08-22): -1 in labor-tools.js's trendData — actVsNeed's own
// METRIC_SOURCES chain already existed (a stale comment claimed otherwise) and this dropped
// the raw ds.laborRows read it was routed through instead, switching to metricAvg like its
// laborPct/tpph/otHrs siblings on the same line.
// Dispatch #94 Phase 2 moved UnifiedTargetsPanel's SPEC/valuesForLoc/_fobMonthly raw-row
// filtering (ctrlRows/laborRows/opsRows/fobRows) out of src/views/store-dash.js into
// engine/tolerance-status.js, so 3 fewer raw reads remain in src/views/ -- per this test's own
// remediation instructions ("lower CEILING... this is not a bug in your change").
// Dispatch #156 (2026-08-27): +2 -- OperatorSummaryPanel's new `hasData` empty-data guard
// (mirroring LaborAnalyticsPanel's already-existing, already-counted `hasData` pattern at
// this same file's line ~2135, which reads ds.laborRows/ds.ctrlRows for the identical reason)
// reads ds.laborRows/ds.ctrlRows once each, alongside several non-pattern-matched streams
// (qsrActSummaryRows/opsLaborRows/glimpseRows/cashRows/fobRows/qsrFobRows), purely to answer
// "is ANY data loaded at all" for the panel's full-screen empty state. This is an EXISTENCE
// check, not a metric-VALUE read -- opStats itself still sources every metric value through
// metricAvg/metricRate (metric-source.js), unchanged. Same category this file's own header
// comment carves out ("PANELS must not source metrics from raw rows; it was never that raw
// rows are untouchable anywhere"), and the same category the sibling's pre-existing hasData
// already established as acceptable within this ratchet's own baseline.
// 2026-09-04: -5 -- analytics.js's computeAllCorrelations and signals.js's CorrelationsTab
// (District Lens / Signals Correlations tab) both joined RAW ds.laborRows/opsRows/ctrlRows rows
// by date to pair a predictor against a target, manual-upload-only -- so either correlation
// explorer went blank on any auto-only recent day. Converted both to metric-source.js's
// metricSeries (auto-first per metric), removing the raw-row reads entirely. See
// src/__tests__/analytics-correlations-auto-first.test.js and
// src/__tests__/signals-correlations-tab-auto-first.test.js for the regression coverage.
// 2026-09-07: -2 -- store-analytics.js's ShiftAnalysisTab (Store Analytics > Shift Analysis) had
// its DOW-breakdown sales/mix-% table, its Weekday-vs-Weekend cards, its 3 Peaks x Labor Gap
// same-day lookup, and its Competitive Intelligence Impact same-day/DOW-avg lookup ALL reading
// the manual Labor Excel upload directly -- the whole tab silently went blank on any device with
// only cloud data. Routed through metricSeries/metricDaily (new bfMixPct/mopMixPct/kioskMixPct/
// delivMixPct chains added to metric-source.js alongside the existing dtMixPct, same manual ->
// emailed Sales Ledger fallback order). See
// src/__tests__/store-analytics-shift-tab-auto-first.test.js.
// 2026-09-07 (same day, continued sweep): -4 -- signals.js's SignalBuilder, ScannerTab, and
// SignalsPanel each built their store-picker/location-filter dropdown by unioning presence
// across ds.laborRows/opsRows/schedRows/ctrlRows only -- so a store whose only data was
// cloud-pulled (qsrActSummaryRows/glimpseRows/etc, which Signal Lab and Scanner's own metrics
// already read via metric-source.js's auto-first resolver) never appeared in its own picker.
// SignalsPanel's case was the widest blast radius: its filter dropdown gates every Signals tab,
// LiveOps included, which reads the fully-automated qsr_daily_activity stream and never touches
// laborRows/opsRows/schedRows at all. Fixed to Object.keys(STORE_NAMES) -- same pattern this
// file's own ParkOepeTab (`LOCS`, ~line 2028) already used. CsatDriversTab's availLocs (scoped to
// stores with real SMG rows) is NOT the same bug -- SMG has no auto-first source, so scoping to
// actual data presence there is correct; left as-is. filteredDs (SignalsPanel, feeds
// computeInsights only when a location filter is active) was NOT touched -- computeInsights fans
// out to ~30 sig_* functions with a mix of raw-row and metricSeries reads; auditing which ds
// fields it actually needs is real, separate work, not a quick extension of this fix.
// 2026-09-07 (continued sweep): -6 -- analytics.js's generateInsights() (District View "AI
// Insights" button) declared laborRows/ctrlRows/opsRows (raw-filtered from ds) plus an `avg`
// helper, then never referenced any of them again -- the AI prompt's `ctx` object is built
// entirely from already-computed p./t./store. fields. Genuinely dead code (confirmed via a
// search of the function's full body, not an unused-import guess), not an auto-first violation
// needing a metricSeries conversion -- deleted outright.
// 2026-10-13 (mass-review notes 70): -2 -- store-analytics.js's ShiftAnalysisTab still had a
// raw ds.opsRows.filter() feeding oAvg() (oepe/kvst/park/r2p/kvsu), left over from the
// 2026-09-07 sweep above which converted sales/labor/ot/channel-mix in the same table but
// missed this group. Bucketed through metricSeries (park/oepe/kvst/r2p/kvsHealthy) like every
// other field in the DOW table now, so the raw opsRows filter was removed entirely. Live-
// measured root cause (not just a style fix): daily_glimpse_daily's parked_pct/kvs_healthy are
// 0 for every row ever ingested (a parser null-vs-0 bug, fixed the same pass in parsers/
// index.js), and metric-source.js's park/kvsHealthy chains are mode:'any' (accepts a literal 0
// as real), so that false 0 permanently masked opsServiceRows' real, auto-pulled, nonzero data
// -- this conversion is what lets the fixed chain actually reach it. See
// src/__tests__/cash-handling-header-match.test.js.
// 2026-10-13 (owner-reported live, same-day follow-on): +1 -- above-store-onepager.js's new
// _dsForOnePagerRange() reads ds.laborRows ONCE, in an on-demand widen-fetch's needsWiden()
// coverage check ("does this stream already reach back far enough"), the SAME existence-check
// category dispatch #156's OperatorSummaryPanel hasData guard (already counted in this ratchet's
// baseline) and performance-reviews.js's own _dsForReviewYear widen helper (reads
// qsrActSummaryRows/glimpseRows/opsServiceRows -- outside this ratchet's 3-field pattern, so it
// was never counted) both already established as acceptable here -- it answers "is there enough
// history," never reads a metric VALUE from the raw row. See
// dispatch-onepager-vsly-window-widen-2026-10-13.test.js.
// 2026-12-14: +2 -- at-a-glance.js's ctrlAuto gained a new `ds?.ctrlRows` read (the T-Red
// paused-vs-zero fix, same session) to backfill tRedAPct/tRedACnt/tRedBPct/tRedBCnt from the
// ops_report email-parse pipeline (ctrlRows is no longer manual-upload-only -- it's auto-fed
// daily since the 2026-11-30 HANDLER, confirmed live fresh through 2026-12-13, vs qsr_cash_sheet
// frozen at 2026-11-17). This is the SAME category ctrlAuto's own pre-existing reads of
// glimpseRows/cashRows/opsCashRows/qsrActSummaryRows/opsLaborRows already are (building the
// auto-first MERGE other code then reads through) -- those don't match this ratchet's 3-field
// regex, so they were never counted, but ctrlRows is one of the 3 tracked fields and this is a
// genuine new site, not a false positive. Not a panel reading a raw row to shortcut a metric
// value -- ctrlSec (the actual panel-facing consumer) still reads only through ctrlEffective's
// already-merged rows, unchanged. The count is +2, not +1 -- the new loop itself is one site,
// and ctrlAuto's own useMemo dependency array gained a second `ds?.ctrlRows?.length` entry
// (correctness requirement: the memo must re-run when ctrlRows changes) which also matches this
// ratchet's plain-text regex. Caught by independently recomputing the real count rather than
// trusting a one-line mental diff -- this file's own standing rule.
// 2026-12-15: -2 -- at-a-glance.js's salesSec (Sales & Guest Counts tile) and the Store
// Leaderboard's Sales tab both migrated off a direct `labInRange`/raw-row read onto the shared
// metric-source.js's metricSumCoverage + vs-ly.js's matchedVsLY (the same "never filter raw rows
// for a metric in a panel" standing rule, same bug class #54/#55 already fixed elsewhere in this
// file). The removed hand-rolled vs-LY block's own `const labLY=(ds?.laborRows||[]).filter(...)`
// was one real site; salesSec's useMemo dependency array also dropped its explicit
// `ds?.laborRows` entry in favor of depending on `ds` directly (matchedVsLY/metricSumCoverage
// read several ds fields now, not just laborRows, so the memo needs the whole object as a dep).
// Both are genuine removals, not a false-positive drop -- see
// dispatch-at-a-glance-sales-auto-first-2026-12-15.test.js for the regression coverage.
// 139 -> 138 (Duet third check card 2, 2026-12-15): store-analytics.js's Cash O/S KPI card no longer gates
// on a raw `ds.ctrlRows` manual-upload check — it reads the shared cash-integrity evaluator instead. One
// read REMOVED, none added (every new read in that change goes through metric-source.js / cash-integrity.js).
// 138 -> 135 (SAGE server-built prompt, 2026-12-15): src/views/sage.js's client-side prompt builders (buildLaborSummary /
// buildOpsSummary / buildControlsSummary / buildScheduleSummary, which read ds.laborRows/opsRows/ctrlRows) were deleted
// with the client-side prompt -- 3 reads REMOVED, none added.
// 135 -> 134 (card 6, role front doors, 2026-12-17): at-a-glance.js's svcEffective layering moved to engine/service-effective.js
// (shared with My Store Today) -- 1 read REMOVED here, 5 from the wide ratchet's at-a-glance.js ceiling (101 -> 96); none added.
const CEILING = 134;

const PATTERN = /\bds\??\.(laborRows|ctrlRows|opsRows)\b/g;

function walk(dir) {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return name.endsWith('.js') && !name.endsWith('.test.js') ? [p] : [];
  });
}

function findHits() {
  const hits = [];
  for (const file of walk(ROOT)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const matches = line.match(PATTERN);
      if (matches) for (const m of matches) hits.push(`${file}:${i + 1}  ${m}`);
    });
  }
  return hits;
}

describe('R1: panels must not read raw metric rows (ds.laborRows/ctrlRows/opsRows) directly', () => {
  it(`stays at exactly the measured ceiling (${CEILING}) — route new metric reads through metric-source.js instead`, () => {
    const hits = findHits();
    if (hits.length > CEILING) {
      throw new Error(
        `${hits.length} raw metric-row reads in src/views/, ${hits.length - CEILING} more than the ` +
        `ceiling of ${CEILING}. New site(s):\n${hits.join('\n')}\n\n` +
        `Route through metricDaily/metricSeries/metricAvg (src/engine/metric-source.js) instead of ` +
        `reading ds.laborRows/ctrlRows/opsRows directly — see CLAUDE.md's "Source data through the ` +
        `shared helpers" standing rule.`
      );
    }
    if (hits.length < CEILING) {
      throw new Error(
        `Only ${hits.length} raw metric-row reads remain in src/views/ (ceiling was ${CEILING}) — ` +
        `some site(s) were converted since the ceiling was last set. Lower CEILING to ${hits.length} ` +
        `in this file so the ratchet doesn't leave slack for the class to regrow into. This is not ` +
        `a bug in your change; it's this ratchet's own upkeep.`
      );
    }
    expect(hits.length).toBe(CEILING);
  });

  it('sanity: the pattern actually matches something (would false-pass if the regex broke)', () => {
    expect(findHits().length).toBeGreaterThan(0);
  });
});
