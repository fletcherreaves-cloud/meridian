#!/usr/bin/env node
// scripts/check-data-completeness.mjs — the completeness ledger's scheduled comparison (#265).
//
// #263 makes a pull say so when it KNOWS it failed. It cannot catch Sulphur's 8-day
// service-stats outage (2025-09-09→09-16) or Marietta's single-day upstream hole
// (2025-08-03) — in both cases the pull ran cleanly, QSRSoft itself simply had no row to
// return, and nothing anywhere flagged it (memory/store-events-material-changes.md). This
// script is the other half: for each stream below, compare which (store, day) rows SHOULD
// exist against which actually do, over a trailing window, and write any gap to
// data_completeness_incidents (supabase/schema-data-completeness.sql) — tolerating the
// legitimate cases already on record (openings, closures, weather, reduced hours) instead
// of flagging them as outages.
//
// Scope, deliberately: this ships with the two streams that already have DOCUMENTED real
// incidents against them (qsr_service_stats, qsr_daily_activity) — not silently, every
// other stream #263 covers (ebos, onhand, variance, roster, lifelenz) is a real gap in this
// ledger's coverage, left for a follow-up rather than guessed at here without a known
// incident to design the tolerance rules against.
//
// Required env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Optional: COMPLETENESS_DAYS_BACK (default 60) · COMPLETENESS_DEBUG=1

import { createClient } from '@supabase/supabase-js';
import { PULL_REGISTRY } from './lib/scheduled-pull-registry.mjs';

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const DEBUG = process.env.COMPLETENESS_DEBUG === '1';
const DAYS_BACK = parseInt(process.env.COMPLETENESS_DAYS_BACK || '60', 10);

const STORE_NSNS = [
  3708, 5183, 5985, 6178, 6838, 6972,
  10034, 10422, 10915, 11657, 13113, 18213,
  20475, 24471, 29760, 31357, 32525, 33109,
  33222, 33704, 34222, 35064, 35242, 37566,
  38609, 43380, 43701, 44689,
];
const nsn7 = n => String(n).padStart(7, '0');
const ALL_LOCS = STORE_NSNS.map(nsn7);

// First-trading-day exceptions (memory/store-events-material-changes.md, established by
// direct query) -- a store with no rows before this date is not missing data, it didn't
// exist yet. Add here as new stores open; do NOT infer this from row presence (that begs
// the question this script exists to answer).
const FIRST_TRADING_DAY = {
  '0043701': '2026-03-13', // Ponce de Leon
};

// Known-legitimate gaps, sourced from memory/store-events-material-changes.md -- confirmed
// by the owner or by direct query, not inferred. A SEED list: expected to grow as open
// incidents get reviewed and reclassified, not a claim of completeness. `scope:'all'`
// applies to every store; otherwise `loc` is the padded NSN.
const KNOWN_LEGITIMATE = [
  { scope: 'all', date: '2025-12-25', cause: 'holiday_closure', note: 'Christmas — most of the district closes' },
  { loc: '0032525', date: '2025-04-20', cause: 'holiday_closure', note: 'Sulphur Easter closure — confirmed $0/0gc vs $8,699.51 LY' },
  { loc: '0032525', dateStart: '2025-09-09', dateEnd: '2025-09-16', cause: 'upstream_provider_hole', note: 'Sulphur 8-day KVS/timer reporting outage, traded normally' },
  { loc: '0033109', date: '2025-08-03', cause: 'upstream_provider_hole', note: 'Marietta upstream service-stats hole — traded normally ($10,715.51/976gc), QSRSoft had no per-location row' },
  { loc: '0013113', date: '2025-09-06', cause: 'weather', note: 'Madill-Hwy 70, isolated single day' },
  { loc: '0029760', date: '2026-01-20', cause: 'weather', note: 'OK winter storm, confirmed by owner 2026-08-13' },
  { loc: '0032525', date: '2026-01-25', cause: 'weather', note: 'OK winter storm' },
  { loc: '0018213', date: '2026-01-25', cause: 'weather', note: 'OK winter storm' },
  { loc: '0043380', dateStart: '2026-01-25', dateEnd: '2026-01-26', cause: 'weather', note: 'OK winter storm' },
];

// pausedKey maps to scheduled-pull-registry.mjs's PULL_REGISTRY — the same keys
// stream-freshness.js's STREAMS already use, so this reuses the existing pause flag rather
// than hand-rolling a second one. qsr_daily_activity has no registry entry of its own (the
// registry's 'dar' entry is keyed to qsr_daily_activity_rollup, the ROLLUP table
// stream-freshness.js's own freshness check reads) -- but both tables are written by the
// SAME paused pull (qsrsoft-dar-pull.yml writes the raw hourly rows AND the rollup from one
// run), so 'dar' is the correct pause signal for this raw table too.
// 2026-12-15 (dispatch, production data check): two more active, unpaused daily streams added
// -- confirmed live via direct Supabase queries before adding, per this file's own "ships with
// the two streams that already have DOCUMENTED real incidents" scoping note above (every other
// stream #263 covers is still deliberately left for its own follow-up, same as before; these two
// are the ones a specific dispatch finding already measured a real gap against):
//   - hme_dt_daily: confirmed covering only 24 of 27 active stores (missing 0035242/0037566/
//     0044689) every day checked, not an isolated outage -- this stream has no `pausedKey`
//     (HME Cloud, unrelated to the QSRSoft compliance pause), so this per-store absence will
//     now surface as a real, sustained open incident per missing store (one row per store,
//     its date_end shifting forward each run via this script's own existing "re-date in place"
//     logic) rather than going completely unwatched the way it was before this addition.
//   - lifelenz_dar: also unpaused and already the PRIMARY live Net Sales/GC source district-
//     wide right now (metric-source.js's sales/gc chains, since qsrActSummaryRows froze for the
//     compliance pause) -- a silent per-store gap here has real downstream effect and had zero
//     completeness coverage of any kind before this.
// Neither stream's accuracy is in question here -- this only watches for a MISSING (loc,date)
// row, same shape as the two pre-existing entries. lifelenzDar's own separate, measured
// ACCURACY caveat (an unreconciled $ gap against an independent source on specific days, not a
// missing-row problem) is flagged instead on its stream-freshness.js STREAMS entry, per this
// repo's "don't silently fix the numbers" rule -- this script fixes neither.
export const STREAMS = [
  { name: 'qsr_service_stats', table: 'qsr_service_stats', locCol: 'loc', dateCol: 'dt', pausedKey: 'opsService' },
  { name: 'qsr_daily_activity', table: 'qsr_daily_activity', locCol: 'loc', dateCol: 'dt', pausedKey: 'dar' },
  { name: 'hme_dt_daily', table: 'hme_dt_daily', locCol: 'loc', dateCol: 'dt' },
  { name: 'lifelenz_dar', table: 'lifelenz_dar', locCol: 'loc', dateCol: 'dt' },
];

const dkey = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => { const r = new Date(d); r.setUTCDate(r.getUTCDate() + n); return r; };

export function isKnownLegitimate(loc, date) {
  for (const k of KNOWN_LEGITIMATE) {
    if (k.scope !== 'all' && k.loc !== loc) continue;
    if (k.date && k.date === date) return k;
    if (k.dateStart && date >= k.dateStart && date <= k.dateEnd) return k;
  }
  return null;
}

// Fetch every distinct (loc, date) that HAS a row for this stream, in the window.
async function fetchActualDays(stream, startDate, endDate) {
  const seen = new Set(); // `${loc}|${date}`
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(stream.table)
      .select(`${stream.locCol},${stream.dateCol}`)
      .gte(stream.dateCol, startDate).lte(stream.dateCol, endDate)
      // #269 review: Postgres doesn't guarantee row order across separate paged queries
      // without an explicit ORDER BY — a row skipped or repeated between pages surfaces as
      // a false gap, indistinguishable from a real one (the same class of bug that already
      // cost this repo a real incident: loadQsrActSummary's 1000-row truncation).
      .order(stream.locCol, { ascending: true }).order(stream.dateCol, { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    if (!data || !data.length) break;
    for (const r of data) seen.add(`${r[stream.locCol]}|${r[stream.dateCol]}`);
    if (data.length < 1000) break;
  }
  return seen;
}

// Same paging/ordering contract as fetchActualDays, scoped to a specific loc set and date
// range instead of ALL_LOCS × the run's own window — used by closeRecoveredIncidents to
// re-check old, out-of-window incidents without re-fetching the whole district.
async function fetchActualDaysForLocs(stream, locs, startDate, endDate) {
  const seen = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(stream.table)
      .select(`${stream.locCol},${stream.dateCol}`)
      .in(stream.locCol, locs)
      .gte(stream.dateCol, startDate).lte(stream.dateCol, endDate)
      .order(stream.locCol, { ascending: true }).order(stream.dateCol, { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    if (!data || !data.length) break;
    for (const r of data) seen.add(`${r[stream.locCol]}|${r[stream.dateCol]}`);
    if (data.length < 1000) break;
  }
  return seen;
}

// Group a sorted list of missing dates for one loc into contiguous [start,end] runs, so a
// week-long outage is one incident, not seven.
export function groupConsecutive(dates) {
  const runs = [];
  let start = null, prev = null;
  for (const d of dates) {
    if (start === null) { start = d; prev = d; continue; }
    const gapDays = Math.round((new Date(d) - new Date(prev)) / 86400000);
    if (gapDays === 1) { prev = d; continue; }
    runs.push([start, prev]);
    start = d; prev = d;
  }
  if (start !== null) runs.push([start, prev]);
  return runs;
}

// #269 review (owner, 2026-08-14): nothing ever closed an incident. The only writes were
// the 'open' default on a new row and a carry-forward of a prior row's own status —
// recovered_at appeared in the schema and in no code path. Worse than "the happy path
// isn't wired": checkStream's incident query below is scoped to Object.keys(incidentsByLoc)
// — the locs that STILL have a gap — so a loc whose gap was fully backfilled is never even
// looked at, and its row stays 'open' permanently. Partial recovery is the same shape and
// hits sooner: gap Aug1-8 writes date_start=2026-08-01; Aug1 gets backfilled; the next run
// groups the remainder as date_start=2026-08-02 and inserts a SECOND row (the unique key is
// loc+stream+date_start) — the Aug1 row stays open forever. That lands squarely on
// printRanking()'s headline output, which sorts open incidents oldest-first: the entries
// most likely to already be fixed were permanently pinned to the top.
//
// #269 review round 2 (owner, 2026-08-15): the first fix above still had a gap in the same
// direction. It checked every prior 'open' incident, but only against `actual` — the fetch
// bounded to THIS run's [startDate,endDate] window — and SKIPPED any incident whose range
// fell outside it. printRanking() sorts oldest-first, so the incidents this skip can never
// reach are exactly the ones sitting at the top of that ranked list: the older an incident
// gets, the more certain this pass becomes that it will never be reconsidered, however long
// ago it actually recovered. Fixed by fetching those out-of-window incidents' own ranges
// directly — ONE extra query per stream (their combined min..max envelope, scoped to just
// the locs with an out-of-window incident), not one query per incident.
export async function closeRecoveredIncidents(stream, actual, startDate, endDate) {
  const { data: priorOpen, error } = await supabase.from('data_completeness_incidents')
    .select('loc,date_start,date_end')
    .eq('stream', stream.name).eq('recovery_status', 'open');
  if (error) { console.warn(`[completeness]   recovery check failed: ${error.message}`); return 0; }
  if (!priorOpen || !priorOpen.length) return 0;

  const inWindow = priorOpen.filter(inc => inc.date_start >= startDate && inc.date_end <= endDate);
  const outOfWindow = priorOpen.filter(inc => inc.date_start < startDate || inc.date_end > endDate);

  let outOfWindowActual = null;
  if (outOfWindow.length) {
    const locs = [...new Set(outOfWindow.map(inc => inc.loc))];
    const minDate = outOfWindow.reduce((m, inc) => inc.date_start < m ? inc.date_start : m, outOfWindow[0].date_start);
    const maxDate = outOfWindow.reduce((m, inc) => inc.date_end > m ? inc.date_end : m, outOfWindow[0].date_end);
    if (DEBUG) console.log(`[completeness]   ${outOfWindow.length} out-of-window open incident(s) — re-checking ${minDate}…${maxDate} for ${locs.length} loc(s)`);
    outOfWindowActual = await fetchActualDaysForLocs(stream, locs, minDate, maxDate);
  }

  let closed = 0;
  for (const inc of [...inWindow, ...outOfWindow]) {
    const coverage = (inc.date_start >= startDate && inc.date_end <= endDate) ? actual : outOfWindowActual;
    if (!coverage) continue; // outOfWindowActual only fetched when outOfWindow is non-empty; guards a stray null
    let fullyPresent = true;
    for (let d = new Date(inc.date_start + 'T00:00:00Z'); dkey(d) <= inc.date_end; d = addDays(d, 1)) {
      if (!coverage.has(`${inc.loc}|${dkey(d)}`)) { fullyPresent = false; break; }
    }
    if (!fullyPresent) continue;
    const { error: updErr } = await supabase.from('data_completeness_incidents')
      .update({ recovery_status: 'backfilled', recovered_at: new Date().toISOString() })
      .eq('stream', stream.name).eq('loc', inc.loc).eq('date_start', inc.date_start);
    if (updErr) { console.warn(`[completeness]   ✗ recovery update failed for ${inc.loc} ${inc.date_start}: ${updErr.message}`); continue; }
    closed++;
  }
  if (closed) console.log(`[completeness]   ✓ ${closed} incident(s) recovered — marked backfilled`);
  return closed;
}

export async function checkStream(stream, startDate, endDate) {
  console.log(`[completeness] ${stream.name}: ${startDate} → ${endDate} × ${ALL_LOCS.length} stores`);
  const actual = await fetchActualDays(stream, startDate, endDate);

  // Recovery pass runs UNCONDITIONALLY, before any early return below — the common case is
  // exactly "zero new incidents this run, but an old one just got backfilled," and an early
  // return on an empty `rows` array must never skip this.
  await closeRecoveredIncidents(stream, actual, startDate, endDate);

  // 2026-12-01: a stream whose automated pull is currently paused (QSR_COMPLIANCE_PAUSE,
  // memory/finding-qsrsoft-security-notice-2026-11-16.md) has EXPECTED gaps for the whole
  // paused window -- not real incidents. Reuses scheduled-pull-registry.mjs's existing
  // `paused` flag (the same one stream-freshness.js's checklist already trusts) rather than
  // hand-rolling a second pause signal. Confirmed live: a wave of ~95 of the Incidents tab's
  // 102 rows were exactly this -- every store, same Nov 17-30 window, the compliance pause,
  // not a real per-store outage, burying the handful of genuinely old incidents underneath.
  // The recovery pass above still runs (an incident opened BEFORE the pause can still close
  // if it was backfilled) -- only NEW incident generation stops while paused.
  if (stream.pausedKey && PULL_REGISTRY[stream.pausedKey]?.paused) {
    console.log(`[completeness]   ⏸ ${stream.name}'s pull is paused (${PULL_REGISTRY[stream.pausedKey].pausedReason || 'compliance'}) — skipping new-incident generation for this run`);
    return 0;
  }

  const incidentsByLoc = {}; // loc -> [date, date, ...] missing, tolerated ones excluded up front
  let tolerated = 0;
  for (const loc of ALL_LOCS) {
    const opened = FIRST_TRADING_DAY[loc];
    const missing = [];
    for (let d = new Date(startDate + 'T00:00:00Z'); dkey(d) <= endDate; d = addDays(d, 1)) {
      const date = dkey(d);
      if (opened && date < opened) continue; // store didn't exist yet -- not a gap
      if (actual.has(`${loc}|${date}`)) continue;
      const known = isKnownLegitimate(loc, date);
      if (known) { tolerated++; continue; } // recorded as tolerated, not written as an incident
      missing.push(date);
    }
    if (missing.length) incidentsByLoc[loc] = missing;
  }

  const rows = [];
  for (const [loc, missing] of Object.entries(incidentsByLoc)) {
    for (const [s, e] of groupConsecutive(missing)) {
      rows.push({
        loc, stream: stream.name, date_start: s, date_end: e,
        classification: 'unclassified', cause: 'unknown', recovery_status: 'open',
      });
    }
  }

  if (DEBUG) console.log(`[completeness]   tolerated ${tolerated} known-legitimate day(s)`);
  if (!rows.length) { console.log(`[completeness]   ✓ no unexplained gaps`); return 0; }

  console.log(`[completeness]   ${rows.length} unclassified incident(s):`);
  for (const r of rows) console.log(`     ${r.loc} ${r.date_start}${r.date_start === r.date_end ? '' : '…' + r.date_end}`);

  // Upsert on (tenant_id,loc,stream,date_start) — an existing 'legitimate'/'outage'
  // classification a human already applied is preserved; only date_end and updated_at
  // refresh, so re-running never clobbers a review someone already did.
  const { data: existing } = await supabase.from('data_completeness_incidents')
    .select('loc,stream,date_start,classification,cause,recovery_status')
    .eq('stream', stream.name).in('loc', Object.keys(incidentsByLoc));
  const already = new Map((existing || []).map(e => [`${e.loc}|${e.date_start}`, e]));

  // 2026-12-01: the exact-date_start match above only recognizes the SAME ongoing gap when
  // its date_start hasn't moved. A gap whose front keeps getting backfilled one day at a time
  // (real pattern measured for store 0044689/"Lindsay" -- 60+ incident rows, each one day
  // later than the last) shifts date_start forward every run, so it never matches here and a
  // brand-new row gets inserted instead of extending the existing one. closeRecoveredIncidents
  // above only closes an incident whose ENTIRE original range is now fully present, which a
  // still-growing gap's tail end prevents — so the stale row never closes either, and it just
  // accumulates duplicates forever.
  //
  // Fix: for any row whose exact date_start has no match, look for an OPEN incident for the
  // same (loc,stream) whose range touches or overlaps the newly computed range (within 1 day
  // either side) — that is the SAME ongoing gap with a shifted start, not a new incident.
  // UPDATE that row in place (by its OLD date_start, the only way to address it under the
  // current unique key) rather than inserting a second row for the same outage.
  const { data: allOpenForStream } = await supabase.from('data_completeness_incidents')
    .select('loc,date_start,date_end')
    .eq('stream', stream.name).eq('recovery_status', 'open').in('loc', Object.keys(incidentsByLoc));
  const openByLoc = {};
  for (const inc of (allOpenForStream || [])) (openByLoc[inc.loc] ||= []).push(inc);

  const toInsert = [];
  const toShift = []; // {oldDateStart, loc, date_start, date_end}
  for (const r of rows) {
    if (already.has(`${r.loc}|${r.date_start}`)) { toInsert.push(r); continue; } // unchanged gap, handled by the upsert below
    const match = (openByLoc[r.loc] || []).find(c => {
      const gapBefore = Math.round((new Date(r.date_start) - new Date(c.date_end)) / 86400000);
      const gapAfter = Math.round((new Date(c.date_start) - new Date(r.date_end)) / 86400000);
      return gapBefore <= 1 && gapAfter <= 1; // touches or overlaps, either direction
    });
    if (match) toShift.push({ oldDateStart: match.date_start, loc: r.loc, date_start: r.date_start, date_end: r.date_end });
    else toInsert.push(r);
  }

  let shifted = 0;
  for (const s of toShift) {
    const { error: shiftErr } = await supabase.from('data_completeness_incidents')
      .update({ date_start: s.date_start, date_end: s.date_end, updated_at: new Date().toISOString() })
      .eq('stream', stream.name).eq('loc', s.loc).eq('date_start', s.oldDateStart);
    if (shiftErr) { console.warn(`[completeness]   ✗ shift update failed for ${s.loc} ${s.oldDateStart}→${s.date_start}: ${shiftErr.message}`); continue; }
    shifted++;
  }
  if (shifted) console.log(`[completeness]   ↔ ${shifted} ongoing incident(s) re-dated in place (same outage, shifted start) instead of duplicated`);

  const toUpsert = toInsert.map(r => {
    const prior = already.get(`${r.loc}|${r.date_start}`);
    return prior
      ? { ...r, classification: prior.classification, cause: prior.cause, recovery_status: prior.recovery_status, updated_at: new Date().toISOString() }
      : { ...r, updated_at: new Date().toISOString() };
  });

  if (!toUpsert.length) { console.log(`[completeness]   ✓ no new incidents (${shifted} shifted in place)`); return 0; }

  const { error } = await supabase.from('data_completeness_incidents')
    .upsert(toUpsert, { onConflict: 'tenant_id,loc,stream,date_start' });
  if (error) { console.error(`[completeness]   ✗ upsert failed: ${error.message}`); return 1; }
  console.log(`[completeness]   ✓ ${toUpsert.length} incident(s) upserted to data_completeness_incidents`);
  return 0;
}

// Ranked by UNRECOVERED DAYS (days an 'open' incident has sat undetected/unfixed), not by
// how long the outage itself ran — a 1-day gap open for 200 days outranks a 30-day gap
// fixed yesterday, per the issue's own framing.
async function printRanking() {
  const { data, error } = await supabase.from('data_completeness_incidents')
    .select('loc,stream,date_start,date_end,classification,recovery_status,detected_at')
    .eq('recovery_status', 'open').neq('classification', 'legitimate')
    .order('detected_at', { ascending: true });
  if (error) { console.warn('[completeness] ranking query failed:', error.message); return; }
  if (!data || !data.length) { console.log('[completeness] ranking: nothing open.'); return; }
  console.log('\n[completeness] ── open incidents, ranked by unrecovered days ──');
  const now = Date.now();
  for (const r of data) {
    const unrecoveredDays = Math.floor((now - new Date(r.detected_at).getTime()) / 86400000);
    console.log(`  ${unrecoveredDays}d unrecovered  ·  ${r.loc}  ${r.stream}  ${r.date_start}${r.date_start === r.date_end ? '' : '…' + r.date_end}  [${r.classification}]`);
  }
}

async function main() {
  const today = new Date();
  // #269 review (owner, 2026-08-14): the window must never reach today. An in-progress day
  // has no completeness guard, and this repo already hit exactly this bug once —
  // qsrsoft-ops-pull.mjs's cash-anomaly check compares against `.lt('dt', todayStr)` under
  // the comment "it looked wildly anomalous vs closed days for 23 of 27 stores
  // simultaneously on first run — a systematic false-positive, not real anomalies. Only
  // ever evaluate the most recent COMPLETE (yesterday-or-earlier) day." Same comparison,
  // same partial-current-day cause, same 27-store blast radius here. This also makes the
  // workflow's shared 13:00 UTC cron minute with qsrsoft-dar-pull.yml harmless rather than
  // a race: once the window stops at yesterday, this check depends only on data that had
  // an entire prior day's worth of DAR runs to land, never on today's still-running pull.
  const endDate = dkey(addDays(today, -1));
  const startDate = dkey(addDays(today, -DAYS_BACK));

  let worst = 0;
  for (const stream of STREAMS) {
    const code = await checkStream(stream, startDate, endDate);
    if (code) worst = code;
  }
  await printRanking();
  if (worst) process.exit(worst);
}

// CLI-run guard — matches every other script in this repo (eom-notification-resend.mjs,
// qsrsoft-onhand-pull.mjs, etc.): lets test files import the exports above without also
// firing a live run (and its process.exit calls) on import.
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error('[completeness] FATAL:', err); process.exit(1); });
}
