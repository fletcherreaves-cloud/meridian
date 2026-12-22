// @ts-nocheck
// Startup-loader pieces that App.js's mount effect used to hold inline, pulled out so they can be driven
// directly by tests (the loader itself is a closure inside App()'s mount effect -- a regex over App.js can
// say "the text is there", but not "a hung stage no longer wedges the page").  At-A-Glance third-check
// fixes, Duet cards 1/8, 2026-12-15 -- see memory/finding-aag-third-check-load-race-2026-12-15.md.
//
// Everything here is behaviour-neutral for a healthy load: same stages, same order, same flush points,
// `cloudStreamsReady`'s meaning and timing unchanged.  What it adds is BOUNDS -- every wait that used to be
// unbounded (the ds seed, the watchdog) now has a deadline, and says so visibly instead of silently.
import * as React from 'react';

// How long the startup loader waits for performFullIDBRestore to seed `ds` before proceeding with an
// empty shell.  Chosen against the two failure modes: too short discards a slow-but-healthy OPFS restore
// (a big labor/ops/ctrl cache on a phone), too long leaves a hung IDB read wedging the page.  15 s is
// above any restore we have seen complete and well below the 150 s load watchdog.  UNMEASURED on real
// devices -- there is no live measurement available to this change.
export const DS_SEED_TIMEOUT_MS = 15000;

// After this long without the loader finishing, At a Glance stops showing per-tile "Loading..." and shows
// whatever ds holds -- BEHIND a visible "still loading" banner, with every verdict/alert surface still
// suppressed (see AtAGlance's `loadStalled`).  It never flips cloudStreamsReady / t3Settled / any other
// real settle flag.
export const AAG_LOAD_WATCHDOG_MS = 150000;

// Upper bound on how long the background ingest paths (email-report auto-ingest, VOICE / Conversion / Oil PDFs,
// cross-device manual sync) wait for Home to settle before starting anyway -- they are not allowed to starve forever
// on a Home that never finishes (the watchdog resolves the gate too, at 150 s; this is the shorter backstop).
export const HOME_INGEST_MAX_WAIT_MS = 60000;

// Heavy T2 stages that no At-A-Glance tile, Patch Heatmap cell or alert derivation reads -- so the page
// does not wait on them (`homeReady`).  The value is the ds keys each stage writes (RAW and DERIVED), which
// is what the test walks At-A-Glance's whole static import closure against: a stage may only be listed here
// if none of its keys is read anywhere on that closure.  'T2 smgComments' was in this set in the first
// cut and is NOT now: it writes `ds.smgRows`, which the Attention tile reads through attention-now.js's
// useAttentionFeed -> rankCommentOpportunities (found by checking imported components, not just
// at-a-glance.js's own text).  `_t2` / `cloudStreamsReady` still await EVERY stage regardless.
export const T2_BACKGROUND_STAGE_KEYS = {
  'T2 peopleFreshness': ['complianceAuditFreshnessRows', 'employeePerformanceFreshnessRows'],
  'T2 lifelenzJobHours': ['jobHours'],
  'T2 scheduleVariance': ['scheduleVarianceRows', 'scheduleVarianceDailyRows'],
  'T2 lifelenzAttendance': ['lifelenzAttendanceRows'],
  'T2 squadle': ['squadleChecklistRows'],
  'T2 hmeDt': ['hmeDtRows'],
  'T2 daypartActivity': ['daypartActivityRows'],
  'T2 voiceDaypart': ['voiceDaypart'],
  // The four freshness probes (single `select updated_at|event_dt order desc limit 1` each). Their ds fields are
  // read ONLY by stream-freshness.js's STREAMS check (alert-only, already gated on allStreamsReady) and the Data
  // Manager panel -- never by a Home tile -- yet they sat on homeReady's critical path and, on the 2026-12-17
  // measurement, were the requests that 500'd after 8-10 s on every Home load (per-row RLS function calls over
  // 34k-760k rows; fixed at the source in supabase/schema-rls-wrap-functions-2026-12-17.sql and
  // schema-home-load-indexes-2026-12-17.sql).  Home no longer waits for them either way.
  'T2 inventorySummaryFreshness': ['qsrInventorySummaryRows'],
  'T2 onHandFreshness': ['qsrOnHandFreshnessRows'],
  'T2 varianceFreshness': ['qsrVarianceFreshnessRows'],
  'T2 securityEventsFreshness': ['qsrSecurityEventsFreshnessRows'],
};
export const T2_BACKGROUND_STAGES = new Set(Object.keys(T2_BACKGROUND_STAGE_KEYS));

// Empty ds shell used when the OPFS/IDB restore never answers -- same shape performFullIDBRestore's own
// error branch seeds, so every `setDs(prev => { if(!prev) return prev; ... })` updater has something to
// apply on top of.
export function makeEmptyDsShell() {
  return {
    laborRows: [], opsRows: [], ctrlRows: [], fobRows: [], auditRows: [],
    peaksSvcRows: [], peaksSalesRows: [], daypartActivityRows: [], darRows: [],
    pmixData: {}, weatherRows: [], trendsRows: [], inventoryRows: [], onHandRows: [], varianceRows: [], records: {},
    glimpseRows: [], cashRows: [], salesLedgerRows: [], exceptionRows: [], schedRows: [], qsrActSummaryRows: [],
    targets: {}, monthlyTargets: {}, monthlyTargetsMeta: null, allMonthlyTargets: {}, allYearlyTargets: {},
    smgVoicePerf: [], loaded: false, streamsLoading: true, // streamsLoading cleared by App.js once T3 settles (card 9)
    laborIdx: {}, opsIdx: {}, ctrlIdx: {},
    laborByLoc: {}, opsByLoc: {}, ctrlByLoc: {}, darByLoc: {},
    weatherIdx: {}, wxByDate: {}, storeIds: [], lastActual: {}, launchPlanByLoc: {},
  };
}

// The "ds has been seeded" gate.  `promise` resolves when EITHER ds has committed non-null (`resolve()`) OR
// the deadline passes (`start()`'s timer -- which first runs `onTimeout`, expected to seed an empty shell
// and thereby let every queued updater apply instead of dropping onto a null ds).  A single deadline from
// mount, not one per awaiter, so a late waiter is never penalised by an early one's clock.
export function createSeedGate() {
  let release;
  const promise = new Promise(r => { release = r; });
  let timer = null;
  const gate = {
    promise, resolved: false, timedOut: false,
    resolve() { gate.resolved = true; if (timer) { clearTimeout(timer); timer = null; } release(); },
    start(onTimeout, timeoutMs = DS_SEED_TIMEOUT_MS) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (gate.resolved) return;
        gate.timedOut = true;
        try { onTimeout && onTimeout(); } catch (e) { console.warn('[Meridian] ds seed timeout handler failed:', e); }
        release();
      }, timeoutMs);
    },
    cancel() { if (timer) { clearTimeout(timer); timer = null; } },
  };
  return gate;
}

// True when the newest day across the cached rows + a delta fetch is more than `maxLagMs` old -- i.e. a
// watermark delta cannot be trusted to have brought the cache current (frozen rollup; see the stale-cache
// heal in App.js's _stQsrsoftActSummary).  Pure so the heal's trigger is unit-testable.
//
// Two deliberate guards (reviewer findings on the first cut):
//  * NO usable date anywhere (null/empty cache and empty delta) => `false`, not "behind".  We cannot tell
//    how stale an unknown cache is, and treating it as behind forced a full reload every load whenever the
//    cache read came back empty -- exactly the egress the watermark delta exists to avoid.
//  * 5-day threshold, not 2.5.  Basis: a healthy stream's newest day is yesterday (<= ~2 days, counting the
//    UTC-midnight date stamp); the longest NORMAL gap on a tier that is fed by a daily manual upload is a
//    weekend plus a Monday holiday -- Friday's data seen on Tuesday morning, ~4.2 days.  2.5 days fired every
//    Monday morning for any weekend lull.  The case this heal exists for is a rollup frozen for WEEKS (the
//    2026-11-17 compliance pause: ~4 weeks), so 5 days sits above every healthy gap and far below the frozen
//    one.  If it fires wrongly the cost is one extra full-window call (1-3 requests), not a wedge.
export const QSR_ACT_CACHE_MAX_LAG_MS = 5 * 86400000;
export function qsrActCacheBehind(cachedRows, deltaRows, now = Date.now(), maxLagMs = QSR_ACT_CACHE_MAX_LAG_MS) {
  let newest = 0;
  for (const rows of [cachedRows, deltaRows]) {
    for (const r of (rows || [])) {
      const t = r && r.date instanceof Date ? r.date.getTime() : (r && r.date ? new Date(r.date).getTime() : NaN);
      if (!isNaN(t) && t > newest) newest = t;
    }
  }
  if (newest === 0) return false;
  return now - newest > maxLagMs;
}

// Snapshot-vs-watermark desync detector (2026-12-17 LifeLenz "26 days old" incident).  A watermark delta-sync only
// works if the cached rows the delta is merged INTO really contain everything up to the watermark.  When the device's
// OPFS snapshot is older than its localStorage watermark (the page died after the watermark committed but before the
// snapshot write landed, or the stream was never in the snapshot at all), `updated_at > watermark` returns nothing and
// the gap is never refilled.  True when `since` is set and the cache's newest stamp (`updatedAt`, `pulledAt` or a Date
// like `refreshedAt`) trails it by more than `maxLagMs`, or the cache is an EMPTY array under a watermark.  A cache that
// is not an array at all (ds not committed yet) is UNKNOWN -> false, never a forced reload.  In a healthy cache the
// newest stamp EQUALS the watermark (the watermark is the max of what was merged), so 1 day of slack only absorbs
// window-pruned rows.  Cost of a false positive: one full-window fetch of that stream.
export const WATERMARK_SNAPSHOT_MAX_LAG_MS = 86400000;
// The HOURLY stream's own slack (LifeLenz DAR, 2026-12-21 false "LifeLenz DAR behind" on Home's data health badge).  The pull
// stamps every row of a run with ONE updated_at and runs every hour, so a cache whose newest stamp trails the watermark by even one
// run is missing that run's rows -- and a day of slack hid up to 23 of them.  Measured in the real <App/> mount
// (dispatch-lifelenz-dar-snapshot-behind-2026-12-21.test.js): snapshot newest 15:06 UTC, watermark 02:06 UTC (the live table's
// max), delta `updated_at > watermark` empty -> ds kept the 15:06 rows for the whole session and the freshness check called the
// stream 11.5 h stale while the table was 34 minutes old.  One minute only absorbs timestamp-format noise; a run is never closer
// than that to the previous one.  Cost of a false positive is unchanged: one full-window fetch of this one stream.
export const HOURLY_WATERMARK_SNAPSHOT_MAX_LAG_MS = 60000;
export function snapshotBehindWatermark(rows, since, stampKey = 'updatedAt', maxLagMs = WATERMARK_SNAPSHOT_MAX_LAG_MS) {
  if (!since || !Array.isArray(rows)) return false;
  const sinceMs = new Date(since).getTime();
  if (isNaN(sinceMs)) return false;
  let newest = -Infinity;
  for (const r of rows) {
    const v = r && r[stampKey];
    const t = v instanceof Date ? v.getTime() : (v ? new Date(v).getTime() : NaN);
    if (!isNaN(t) && t > newest) newest = t;
  }
  return newest < sinceMs - maxLagMs;
}

// The four gates App.js hands to AtAGlance, from the loader's own settle flags. Pure so tests can assert the
// exact AND-structure (which tile waits on what) rather than regex App.js's JSX.
//   coreReady      roster known + T1 committed + labor/settings merges -> Sales, Labor, Digital (NOT T3: they never read it)
//                  `rosterReady` (App.js: rosterSource !== 'pending', engine/roster-source.js) is folded in because the
//                  `stores` list handed to Home is HELD EMPTY while the active roster is pending (up to
//                  ROSTER_WATCHDOG_MS = 10 s on a device with no persisted storeLifecycle) -- without it Home would
//                  show "No data loaded" / $0 / "N stores at red" against an empty roster.
//   controlsReady  coreReady + T3 (ops/ctrl/fob rows)     -> Controls
//   homeReady      controlsReady + home-critical T2       -> everything else + every verdict/alert surface
//   allStreamsReady every T2 stage (== cloudStreamsReady) -> stale-stream alerts, loaded-data strip
//   done           everything above                       -> stops the watchdog timer
export function computeAagGates({ rosterReady, homeCoreSettled, laborMergeSettled, standaloneSettled, t3Settled, homeT2Settled, cloudStreamsReady }) {
  const coreReady = !!(rosterReady && homeCoreSettled && laborMergeSettled && standaloneSettled);
  const controlsReady = coreReady && !!t3Settled;
  const homeReady = controlsReady && !!homeT2Settled;
  const allStreamsReady = !!cloudStreamsReady;
  return { coreReady, controlsReady, homeReady, allStreamsReady, done: homeReady && allStreamsReady };
}

// Fires `stalled` once `done` has stayed false for `ms`.  The timer is cleared the moment `done` flips true
// and on unmount (the first cut set a bare setTimeout inside the mount effect and never cleared it).
export function useLoadWatchdog(done, ms = AAG_LOAD_WATCHDOG_MS) {
  const [stalled, setStalled] = React.useState(false);
  React.useEffect(() => {
    if (done) return undefined;
    const t = setTimeout(() => setStalled(true), ms);
    return () => clearTimeout(t);
  }, [done, ms]);
  return stalled && !done;
}

// The T1 -> T2 || T3 tier orchestration, lifted verbatim out of App.js's mount effect (same stages, same
// order, same flush points) so its sequencing can be tested with fake stages.  `stages` are the
// already-defined `_stXxx` functions; `flush` is the queued-setDs commit; `seeded` resolves when ds is safe
// to commit onto (the seed gate's promise); `on` carries the React setters.
//
// Sequencing contract (each is asserted in startup-tiers.test.js):
//   T1 stages run concurrently, then `await seeded` (bounded by the gate's deadline), then ONE flush, then
//   on.t1Flushed().  T2 (every stage, concurrent) and T3 (concurrent with T2, NOT chained behind it) start
//   after that flush.  on.t2HomeSettled fires when every non-background T2 stage is done; on.t2Settled
//   (cloudStreamsReady) only when EVERY T2 stage is done; on.t3Settled when T3 is done -- each preceded by
//   its own flush.
export async function runStartupTiers({ t1, t2, t3, backgroundStages = T2_BACKGROUND_STAGES, flush, seeded, on = {}, now = () => performance.now(), log = () => {} }) {
  const elapsed = start => Math.round(now() - start);
  const timed = (label, fn, start) => fn().then(r => { log(`  · ${label} — ${elapsed(start)}ms`); return r; });

  await Promise.allSettled(t1.map(fn => fn()));
  await seeded();
  flush(); // T1: one commit
  on.t1Flushed && on.t1Flushed();
  const t2Start = now();
  const t2Timed = t2.map(([label, fn]) => [label, timed(label, fn, t2Start)]);
  const t2p = Promise.all(t2Timed.map(([, p]) => p));
  const t2Home = Promise.all(t2Timed.filter(([label]) => !backgroundStages.has(label)).map(([, p]) => p));
  t2Home.then(() => { flush(); on.t2HomeSettled && on.t2HomeSettled(); log(`T2 home-critical streams complete (tier: ${elapsed(t2Start)}ms)`); });
  t2p.then(() => { flush(); on.t2Settled && on.t2Settled(); log(`T2 auto streams complete (tier: ${elapsed(t2Start)}ms)`); });
  const t3Start = now();
  const t3p = Promise.allSettled(t3.map(([label, fn]) => timed(label, fn, t3Start))).then(() => {
    flush(); on.t3Settled && on.t3Settled(); log(`T3 manual-fallback backfill complete (tier: ${elapsed(t3Start)}ms)`);
  });
  await Promise.allSettled([t2p, t3p]);
  flush(); // final sweep: anything queued after the last flush
}

// Re-run the streams whose load came back incomplete (Duet third-check card 9; fix 2026-12-22).
// `errors()` returns the data-load error registry (dataLoadErrors), `stages` maps a registry label to the
// stage that reloads it, `flush` is the SAME queued-setDs commit runStartupTiers uses. The stages only queue
// their ds update (App.js shadows setDs inside the mount effect), and runStartupTiers' own final flush has
// already run by the time a retry fires, so without the flush here a successful retry's rows were queued
// and never committed: the banner cleared but the screen kept the partial data until a reload.
// Attempts 1..maxAttempts, `baseMs * (attempt + 1)` apart; stops as soon as nothing is incomplete.
export const INCOMPLETE_RETRY_MAX_ATTEMPTS = 3;
export const INCOMPLETE_RETRY_BASE_MS = 20000;
export async function retryIncompleteStreams({ attempt = 1, errors, stages, flush, schedule = (fn, ms) => setTimeout(fn, ms), warn = () => {}, maxAttempts = INCOMPLETE_RETRY_MAX_ATTEMPTS, baseMs = INCOMPLETE_RETRY_BASE_MS }) {
  if (typeof flush !== 'function') throw new Error('retryIncompleteStreams needs flush');
  let bad = [];
  try {
    bad = (errors() || []).map(e => e && e.label);
    if (!bad.length || attempt > maxAttempts) return false;
    for (const [label, run] of Object.entries(stages || {})) {
      if (bad.includes(label)) await run();
    }
  } catch (e) {
    warn(e);
  } finally {
    flush(); // commit whatever the re-run stages queued, including a partial result from a stage that threw
  }
  if (!bad.length || attempt > maxAttempts) return false;
  schedule(() => retryIncompleteStreams({ attempt: attempt + 1, errors, stages, flush, schedule, warn, maxAttempts, baseMs }), baseMs * (attempt + 1));
  return true;
}
