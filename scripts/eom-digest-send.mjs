#!/usr/bin/env node
// scripts/eom-digest-send.mjs — dispatch #215 Task 3: EOM roll-up digest, scheduled + on-demand.
//
// Rolls per-store EOM count-completion + FOB(+target) data up to District / Patch (Org optional
// via DIGEST_LEVEL, see below) via src/engine/eom-digest.js's buildEomDigest(), then emails ONE
// digest per (level, group) through scripts/lib/eom-digest-notify.mjs's sendDigestEmail() — a
// Supervisor's own patch, the district as a whole, etc., not one giant combined email.
//
// Data sources — this script pulls NOTHING from QSRSoft itself:
//   qsr_onhand               — per-class count progress (classStatusesFromOnHand(),
//                              computeCountProgress() from src/engine/eom-inventory.js), the
//                              SAME live engine eom-dashboard.js's own Scoreboard uses. This is
//                              the PRIMARY source as of 2026-11-30 (see classStatusesFromOnHand's
//                              own header) — eom_count_status/eom_count_progress_log below are
//                              both written exclusively by qsrsoft-onhand-pull.mjs's own upsert,
//                              the automated QSRSoft credential-login pull paused for compliance
//                              since 2026-11-16 (CLAUDE.md), so they are frozen and used only as
//                              a fallback for a store with no on-hand rows at all this period.
//   eom_count_status        — fallback per-class done flags, when a store has no qsr_onhand
//                              rows yet this period at all.
//   eom_count_progress_log  — fallback per-class pct_counted snapshot, same condition as above.
//   eom_count_notifications — latest FIRED notification per store this period, for its
//                              uncounted_items.totalValue (the $ risk figure — see
//                              loadLatestUncountedValueByLoc's own note: a store with no fired
//                              notification yet this period has no persisted $ figure anywhere in
//                              this data model, so it reads 0, not a guess). Written by the same
//                              paused script -- not yet re-pointed at a live source (open item).
//   qsr_fob                 — via fetchFobSnapshotForStore()/resolveFobTargets()/
//                              buildFobTargetReport() (all imported unchanged from
//                              qsrsoft-onhand-pull.mjs — dispatch #213/#215 Task 1), captioned
//                              using the live "count completed at" anchor (classStatuses'
//                              food/condiment done + computeCountProgress's fullCountDate) when
//                              on-hand data is available, falling back to the stale
//                              food_done_at/condiment_done_at otherwise.
//
// Live org-chart grouping — the Node-script gotcha dispatch #215 calls out explicitly:
// supervisorGroups()/supervisorOf() (src/constants.js) are populated CLIENT-SIDE at app startup
// (App.js's useEffect calling setLiveSupervisorGroups()/setLiveAssignments(), fed by a Supabase
// org_config 'app_settings' row read). A bare Node import of constants.js does NOT get that for
// free — bootstrapLiveOrg() below reads the SAME org_config row and calls the SAME two setters,
// mirroring App.js's useEffect line for line, before this script calls
// supervisorGroups()/getStoreOrg() for real. VERIFIED LIVE (not assumed) during this dispatch's
// own build: a Node script run WITHOUT this bootstrap silently falls back to the stale
// INV_ORG_COORDS seed; run WITH it, supervisorGroups() returned the real 7-supervisor/27-store
// live assignment and every spot-checked store matched CLAUDE.md's own FL/OK store list. See the
// dispatch's PR body for the exact measurement.
//
// Required env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY.
// Optional:
//   DIGEST_FORCE=1        — send even outside the active count window AND outside the
//                           configured send hour (see loadDigestConfig()/hourGatePasses()
//                           below, dispatch #217) — used by the on-demand "Generate Report"
//                           panel action, which always passes an explicit DIGEST_LEVEL too.
//   DIGEST_LEVEL=district|patch|org|operator|store|all — which level(s) to send. When unset,
//                           defaults to the org_config-configured levels (loadDigestConfig(),
//                           dispatch #217) rather than a hardcoded district+patch — see
//                           levelsToRun(). 'all' does NOT include 'store' -- a per-store blast
//                           to all 27 is never implied by "send everything", only an explicit
//                           DIGEST_LEVEL=store (see ALL_LEVELS below).
//   DIGEST_LOC=0003708[,0005183,...] — restrict to just these store(s) (7-char zero-padded or
//                           not, both accepted), filtering buildStoreRows()'s output before any
//                           grouping. Owner req 2026-10-29: "resend a digest report to just one
//                           location" — used by the EOM Dashboard's Store-level "Email" action,
//                           which always passes exactly one loc.
//   DIGEST_EXCLUDE=a@x.com[,b@y.com,...] — drop these email(s) from EVERY group's resolved
//                           recipients this run. Owner req 2026-10-30: "make the pre-determined
//                           email group selectable... unselect that person" — used by the EOM
//                           Dashboard's recipients checklist, whichever boxes got unchecked.
//   DIGEST_PERIOD=YYYY-MM — override the period (default: current month)
//   DIGEST_DATE=YYYY-MM-DD— override the business date queried (default: today UTC)
//   QSRSOFT_DEBUG=1
//
// Cadence (dispatch #217): the workflow's cron now runs HOURLY
// (.github/workflows/eom-digest-send.yml) and this script self-gates on whether the current
// UTC hour matches org_config's configured `sendHourUtc` (loadDigestConfig()/
// hourGatePasses() below) — the same "cron just gives it a landing point, the script does
// the real filtering" pattern inCountWindow() already uses, and the same self-gating
// scripts/qsrsoft-onhand-pull.mjs uses for its own count-window check. 23 of 24 hourly runs
// simply no-op via this gate; DIGEST_FORCE=1 bypasses it exactly like it already bypasses
// inCountWindow().

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import {
  STORE_NAMES, unpadLoc, getStoreOrg, supervisorOf, operatorOf,
  setLiveSupervisorGroups, setLiveOperators, setLiveAssignments, seedAssignmentsFromGroups,
} from '../src/constants.js';
import { buildEomDigest, DIGEST_CLASS_ORDER, DEFAULT_EOM_DIGEST_CONFIG } from '../src/engine/eom-digest.js';
import { diagnoseIncompleteCount, computeCountProgress } from '../src/engine/eom-inventory.js';
import {
  STORE_NSNS, fetchFobSnapshotForStore, resolveFobTargets, buildFobTargetReport, toEngineRows,
} from './lib/eom-count-shared.mjs';
import { inCountWindow } from './lib/count-window.mjs';
import { sendDigestEmail, reportContactDirectoryHealth } from './lib/eom-digest-notify.mjs';

const DEBUG = process.env.QSRSOFT_DEBUG === '1';
const FORCE = process.env.DIGEST_FORCE === '1';
const LEVEL_ARG = (process.env.DIGEST_LEVEL || '').trim().toLowerCase();
// 2026-10-29 (owner req) — "resend to just one location": a comma-separated loc list that, when
// set, filters buildStoreRows()'s output down to just those stores before any grouping. Primarily
// for DIGEST_LEVEL=store (one group per store already), but works with any level the same way a
// narrower patch/org scope would -- it's a pre-filter on the input, not a new grouping concept.
const LOC_ARG = (process.env.DIGEST_LOC || '').trim();
export function filterRowsByLoc(rows, locArg) {
  if (!locArg) return rows;
  const wanted = new Set(locArg.split(',').map(s => s.trim()).filter(Boolean).map(s => s.padStart(7, '0')));
  return rows.filter(r => wanted.has(r.loc));
}
// 2026-10-30 (owner req: "make the pre-determined email group selectable... unselect that
// person") — a comma-separated email list to drop from EVERY group's resolved recipients this
// run, passed straight through to sendDigestEmail()/recipientsFor()'s own exclude filter.
const EXCLUDE_ARG = (process.env.DIGEST_EXCLUDE || '').trim();
// Exit code for the run (pure, exported for tests): non-zero when NOTHING sent, OR when the contact
// directory is wholly unavailable (see the 2026-12-15 note in main()) -- both turn the run red so
// sync-failure-watch.yml alerts instead of a dead recipient list hiding behind a green check.
export function digestExitCode({ sent = 0, failed = 0, dirHealth = null } = {}) {
  return ((failed && !sent) || (dirHealth && !dirHealth.ok)) ? 1 : 0;
}
export function parseExcludeEmails(excludeArg) {
  return excludeArg ? excludeArg.split(',').map(s => s.trim()).filter(Boolean) : [];
}
// dispatch #224 Task 3 — 'operator' joins district/patch/org as a real on-demand + scheduled
// level, matching .github/workflows/eom-digest-send.yml's `level` input and buildEomDigest()'s
// new level branch (src/engine/eom-digest.js).
const ALL_LEVELS = ['district', 'patch', 'org', 'operator'];
// 'store' is explicitly selectable (DIGEST_LEVEL=store) but deliberately NOT part of ALL_LEVELS
// / the scheduled-config level set — 2026-10-29 owner req is "just one location", and DIGEST_LOC
// is what actually narrows it there; without that guard, DIGEST_LEVEL=all or a saved schedule
// naming every configured level would silently blast an individual email to every one of the 27
// stores, which nobody asked for.
const EXPLICIT_LEVELS = [...ALL_LEVELS, 'store'];
// Default source is now the loaded org_config, not a hardcoded literal (dispatch #217) — but
// DIGEST_LEVEL, when explicitly set, still wins unconditionally. This is what the on-demand
// panel send relies on (it always passes an explicit level via trigger-dar-sync's `digest`
// workflow entry) — that path is untouched by this change, it never reaches the config branch.
// Pure + takes `config` as a parameter (default DEFAULT_EOM_DIGEST_CONFIG) rather than reading
// a module-scope "loaded config" variable, so tests can call it directly with a fixture.
export function levelsToRun(config = DEFAULT_EOM_DIGEST_CONFIG) {
  if (LEVEL_ARG === 'all') return ALL_LEVELS;
  if (EXPLICIT_LEVELS.includes(LEVEL_ARG)) return [LEVEL_ARG];
  const levels = config && Array.isArray(config.levels) && config.levels.length ? config.levels : null;
  return levels || DEFAULT_EOM_DIGEST_CONFIG.levels;
}

// True when `now`'s UTC hour matches the configured send hour, OR force is set — force
// bypasses this exactly like it already bypasses inCountWindow() above (dispatch #217's own
// requirement: an on-demand click must never be blocked by "it's not the configured hour
// yet"). Pure, explicit `now`/`force` params (no env reads inside) so a test can pin a fixed
// instant, mirroring how scripts/lib/count-window.mjs's own functions take `now` explicitly.
export function hourGatePasses(sendHourUtc, now = new Date(), force = false) {
  if (force) return true;
  return now.getUTCHours() === sendHourUtc;
}

// safeCreateClient (scripts/lib/safe-supabase-client.mjs) — matches qsrsoft-onhand-pull.mjs's own
// module-scope pattern (its tests import pure functions from this module without a live
// Supabase/RESEND credential). Never throws, even on a leaked dummy-but-truthy env var from an
// unrelated test file's stub — see that helper's own header for the real CI incident this fixes.
const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const pad2 = n => String(n).padStart(2, '0');
const fmtDate = d => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
function businessDate() { return process.env.DIGEST_DATE || fmtDate(new Date()); }
function periodFor(dateStr) { return process.env.DIGEST_PERIOD || dateStr.slice(0, 7); }

// ── Live org-chart bootstrap (see header) ──────────────────────────────────────
export async function bootstrapLiveOrg() {
  if (!supabase) return false;
  const { data, error } = await supabase.from('org_config').select('data').eq('key', 'app_settings').maybeSingle();
  if (error) { console.warn('[eom-digest-send] org_config load error:', error.message); return false; }
  if (!data?.data) { console.warn('[eom-digest-send] no org_config app_settings row — supervisorGroups() will fall back to the stale INV_ORG_COORDS seed'); return false; }
  const remote = data.data;
  setLiveSupervisorGroups(remote.supervisorGroups);
  const a = (remote.orgAssignments && remote.orgAssignments.length) ? remote.orgAssignments : seedAssignmentsFromGroups(remote.supervisorGroups);
  setLiveAssignments(a);
  // dispatch #224 Task 2 — same already-fetched app_settings row, one more field.
  setLiveOperators(remote.operators);
  return true;
}

// ── Digest schedule config (dispatch #217) ─────────────────────────────────────
// Mirrors bootstrapLiveOrg()'s own org_config read pattern above — same file, same query
// shape, just a different key ('eom_digest_config' vs 'app_settings') — and falls back to
// the SAME literal default as src/lib/supabase.js's loadEomDigestConfig() (both import
// DEFAULT_EOM_DIGEST_CONFIG from src/engine/eom-digest.js), so a fresh install with no saved
// row behaves identically whether the config is read from the browser or from this script.
export async function loadDigestConfig() {
  if (!supabase) return DEFAULT_EOM_DIGEST_CONFIG;
  const { data, error } = await supabase.from('org_config').select('data').eq('key', 'eom_digest_config').maybeSingle();
  if (error) { console.warn('[eom-digest-send] eom_digest_config load error:', error.message); return DEFAULT_EOM_DIGEST_CONFIG; }
  if (!data?.data) return DEFAULT_EOM_DIGEST_CONFIG;
  const levels = Array.isArray(data.data.levels) && data.data.levels.length ? data.data.levels : DEFAULT_EOM_DIGEST_CONFIG.levels;
  const sendHourUtc = Number.isInteger(data.data.sendHourUtc) ? data.data.sendHourUtc : DEFAULT_EOM_DIGEST_CONFIG.sendHourUtc;
  return { levels, sendHourUtc };
}

// ── Per-store data loads ────────────────────────────────────────────────────────
async function loadEomCountStatusByLoc(period) {
  if (!supabase) return {};
  const { data, error } = await supabase.from('eom_count_status').select('*').eq('period', period);
  if (error) { console.warn('[eom_count_status] load error:', error.message); return {}; }
  const m = {}; for (const r of (data || [])) m[String(r.loc)] = r;
  return m;
}

// Latest progress-log snapshot per store this period (per-class pct_counted). Ordered
// newest-first so the FIRST row seen per loc is the latest one.
async function loadLatestProgressLogByLoc(period) {
  if (!supabase) return {};
  const { data, error } = await supabase.from('eom_count_progress_log').select('*')
    .eq('period', period).order('snapshot_at', { ascending: false });
  if (error) { console.warn('[eom_count_progress_log] load error:', error.message); return {}; }
  const m = {};
  for (const r of (data || [])) { const k = String(r.loc); if (!(k in m)) m[k] = r; }
  return m;
}

// Latest FIRED notification's uncounted_items.totalValue per store this period — the only place
// a dollar figure for "still open" risk is persisted anywhere in this data model. A store that
// hasn't fired a notification yet this period has NO persisted $ figure (not zero risk, just
// nothing observed yet) — callers must read a 0 here as "not yet observed," never "confirmed
// clean," matching this file's own email-rendering note.
async function loadLatestUncountedValueByLoc(period) {
  if (!supabase) return {};
  const { data, error } = await supabase.from('eom_count_notifications')
    .select('loc,uncounted_items,created_at').eq('period', period).order('created_at', { ascending: false });
  if (error) { console.warn('[eom_count_notifications] load error:', error.message); return {}; }
  const m = {};
  for (const r of (data || [])) { const k = String(r.loc); if (!(k in m)) m[k] = (r.uncounted_items && r.uncounted_items.totalValue) || 0; }
  return m;
}

// dispatch #224 Task 4 — raw qsr_onhand rows for this period, grouped by loc (padded, matching
// mapOnHandRow()'s own upsert shape) and mapped through toEngineRows() — the SAME DB-row -> engine-
// row mapping qsrsoft-onhand-pull.mjs/eom-snapshot-pull.mjs already use, reused here rather than a
// second hand-rolled mapping — so diagnoseIncompleteCount() (src/engine/eom-inventory.js) can run
// on them exactly like it does client-side. This is net-new for this script: buildStoreRows()
// below previously never loaded qsr_onhand at all (only the status/log/notifications SUMMARY
// tables), because the roll-up digest had no per-item content to show before this dispatch.
async function loadOnHandByLoc(period) {
  if (!supabase) return {};
  const { data, error } = await supabase.from('qsr_onhand').select('*').eq('period', period);
  if (error) { console.warn('[qsr_onhand] load error:', error.message); return {}; }
  const rawByLoc = {};
  for (const r of (data || [])) (rawByLoc[String(r.loc)] || (rawByLoc[String(r.loc)] = [])).push(r);
  const out = {};
  for (const loc in rawByLoc) out[loc] = toEngineRows(rawByLoc[loc]);
  return out;
}

// dispatch #224 Task 4 — count-date exceptions (an early count accepted AS the EOM count, see
// eom-inventory.js's diagnoseIncompleteCount `acceptEarly` doc) for this period, presence-only
// (loc -> true), mirroring eom-dashboard.js's own `!!exceptions[loc]` read of the same table —
// so the email's recount-opportunities list agrees with what the app already shows for the same
// store/period rather than drifting on a data source the app's diag call already accounts for.
async function loadExceptionLocs(period) {
  if (!supabase) return {};
  const { data, error } = await supabase.from('eom_count_exceptions').select('loc').eq('period', period);
  if (error) { console.warn('[eom_count_exceptions] load error:', error.message); return {}; }
  const m = {}; for (const r of (data || [])) m[String(r.loc)] = true;
  return m;
}

// Combines eom_count_status's done booleans with eom_count_progress_log's per-class pct into
// eom-digest.js's classStatuses shape. Neither source alone carries both "is it done" AND "how
// far along if not" — status has the fire-once-accurate done flag, the log has the finer pct.
// A class absent from BOTH sources reads 'not_applicable' (nothing pulled for it, not "zero
// counted") — never fabricated as not_started.
export function classStatusesFromStatusAndLog(status, log) {
  const out = {};
  for (const k of DIGEST_CLASS_ORDER) {
    const hasStatus = status && (`${k}_done` in status);
    const hasLog = log && (`${k}_pct` in log) && log[`${k}_pct`] != null;
    if (!hasStatus && !hasLog) { out[k] = { status: 'not_applicable', pct: null }; continue; }
    const done = hasStatus ? !!status[`${k}_done`] : false;
    const pct = hasLog ? log[`${k}_pct`] : null;
    out[k] = { status: done ? 'complete' : ((pct || 0) > 0 ? 'in_progress' : 'not_started'), pct };
  }
  return out;
}

// Live equivalent of classStatusesFromStatusAndLog(), built from computeCountProgress()'s own
// byClass breakdown (src/engine/eom-inventory.js) rather than eom_count_status/
// eom_count_progress_log -- both of those tables are written EXCLUSIVELY by
// qsrsoft-onhand-pull.mjs's own upsert, the automated QSRSoft credential-login pull paused for
// compliance since 2026-11-16 (CLAUDE.md). Measured live against production before this fix: on
// 2026-11-30, every one of 28 stores' eom_count_status/eom_count_progress_log rows were frozen
// at a single updated_at of 2026-11-17, reading 0% / not_started for every class -- meaning this
// script, if its hour/window gates ever lined up, would have mailed supervisors a false
// "nobody's started counting" digest for every store regardless of real activity, the same bug
// class the AAG "EOM Count Progress" tile had (at-a-glance.js's EOMScoreboardTile, same session).
// buildStoreRows() below prefers this whenever the store has any qsr_onhand rows this period
// (the thing actually still being fed, via the local-watcher pipeline) and falls back to the
// dead tables only when a store genuinely has none yet (early in the count window, or a brand
// new store) -- that fallback happens to still read correctly ("not started" is also true then),
// it just can't be trusted once real counting is underway.
export function classStatusesFromOnHand(prog) {
  const out = {};
  for (const k of DIGEST_CLASS_ORDER) {
    const b = prog && prog.byClass && prog.byClass[k];
    if (!b || !b.total) { out[k] = { status: 'not_applicable', pct: null }; continue; }
    out[k] = { status: b.done ? 'complete' : (b.pct > 0 ? 'in_progress' : 'not_started'), pct: b.pct };
  }
  return out;
}

// Assembles buildEomDigest()'s per-store input shape (src/engine/eom-digest.js) for every store
// in STORE_NSNS that has SOME data for this period — a store with neither an eom_count_status nor
// an eom_count_progress_log row yet this period is skipped (out of scope, not a fabricated
// all-zero row).
export async function buildStoreRows(period, asOf = new Date()) {
  await bootstrapLiveOrg();
  // dispatch #224 Task 4 — onHandByLoc/exceptionLocs are net-new loads (this script never read
  // qsr_onhand before this dispatch — see loadOnHandByLoc()'s own header note); the other three
  // are unchanged from #215.
  const [statusByLoc, logByLoc, uncountedByLoc, onHandByLoc, exceptionLocs] = await Promise.all([
    loadEomCountStatusByLoc(period), loadLatestProgressLogByLoc(period), loadLatestUncountedValueByLoc(period),
    loadOnHandByLoc(period), loadExceptionLocs(period),
  ]);

  const rows = [];
  for (const nsn of STORE_NSNS) {
    const loc = String(nsn).padStart(7, '0');
    const u = unpadLoc(loc);
    const status = statusByLoc[loc] || statusByLoc[u] || null;
    const log = logByLoc[loc] || logByLoc[u] || null;
    const ohRows = onHandByLoc[loc] || onHandByLoc[u] || [];
    if (!status && !log && !ohRows.length) continue;

    const acceptEarly = !!(exceptionLocs[loc] || exceptionLocs[u]);
    // Live count progress whenever this store has any qsr_onhand rows this period -- see
    // classStatusesFromOnHand()'s own header for why eom_count_status/eom_count_progress_log can
    // no longer be trusted for this. Falls back to the stale tables only when a store genuinely
    // has no on-hand rows yet this period (early in the count window, or a brand-new store) --
    // that fallback still reads correctly in that specific case ("not started" is also true
    // then), it just can't be trusted once real counting is underway.
    const prog = ohRows.length ? computeCountProgress(ohRows, { period, asOf, acceptEarly }) : null;
    const classStatuses = prog ? classStatusesFromOnHand(prog) : classStatusesFromStatusAndLog(status, log);

    // "Count completed at" — used here only to caption the FOB shown, not to gate whether it
    // shows (owner feedback, dispatch #224 follow-up: a store still finishing its count has
    // whatever FOB snapshot exists for this period regardless — show it captioned "count in
    // progress" rather than hiding the whole section until completion). Prefer the live
    // classStatuses result (fullCountDate — the day the BULK of items were counted, same anchor
    // the EOM Dashboard itself attributes a count to) over eom_count_status's frozen
    // food_done_at/condiment_done_at, for the same reason as above.
    let completedAt = null;
    if (prog) {
      const foodDone = classStatuses.food?.status === 'complete';
      const condDone = classStatuses.condiment?.status === 'complete';
      if (foodDone && condDone && prog.fullCountDate) completedAt = new Date(prog.fullCountDate);
    } else {
      const doneAts = [status?.food_done_at, status?.condiment_done_at].filter(Boolean).map(d => new Date(d)).filter(d => !isNaN(d));
      if (doneAts.length) completedAt = new Date(Math.max(...doneAts.map(d => d.getTime())));
    }
    const countComplete = !!completedAt;
    let fob = null, fobTarget = null;
    const fobResult = await fetchFobSnapshotForStore(loc, period);
    if (fobResult) {
      fob = fobResult.snap;
      const t = await resolveFobTargets(loc, period);
      fobTarget = buildFobTargetReport(loc, period, fob, t);
    }

    // dispatch #224 Task 4 — recount opportunities: diagnoseIncompleteCount() on this store's raw
    // on-hand rows, same acceptEarly semantics the app's own diag call uses (count-date
    // exceptions). src/engine/eom-digest.js's rollupGroup() re-filters to state !== 'stale' as the
    // single authoritative gate (decision 3), so filtering again here is belt-and-suspenders, not
    // load-bearing — but doing it here too keeps this array small even before it reaches that gate.
    let recountItems = [];
    if (ohRows.length) {
      try {
        recountItems = diagnoseIncompleteCount(ohRows, { period, asOf, acceptEarly }).uncounted.filter(it => it.state !== 'stale');
      } catch (e) { console.warn(`[eom-digest-send] diagnoseIncompleteCount failed for ${loc}:`, e.message); }
    }

    rows.push({
      loc, name: STORE_NAMES[u] || loc, org: getStoreOrg(u), patch: supervisorOf(u), operator: operatorOf(u),
      classStatuses, uncountedValue: uncountedByLoc[loc] || uncountedByLoc[u] || 0,
      fob, fobTarget, countComplete, recountItems,
    });
  }
  return rows;
}

async function main() {
  if (!FORCE && !inCountWindow()) {
    console.log('[eom-digest-send] skipping — outside the active EOM count window. DIGEST_FORCE=1 to override.');
    return;
  }
  const config = await loadDigestConfig();
  const now = new Date();
  if (!FORCE && !hourGatePasses(config.sendHourUtc, now)) {
    console.log(`[eom-digest-send] skipping — current UTC hour ${now.getUTCHours()} != configured sendHourUtc ${config.sendHourUtc}. DIGEST_FORCE=1 to override.`);
    return;
  }
  const dateStr = businessDate();
  const period = periodFor(dateStr);
  console.log(`[eom-digest-send] period ${period} · date ${dateStr} · levels [${levelsToRun(config).join(',')}]`);

  const gotLiveOrg = await bootstrapLiveOrg();
  if (DEBUG) console.log('[eom-digest-send] live org bootstrap:', gotLiveOrg ? 'OK' : 'fell back to seed');

  const allRows = await buildStoreRows(period, new Date());
  const rows = filterRowsByLoc(allRows, LOC_ARG);
  console.log(`[eom-digest-send] ${rows.length}/${STORE_NSNS.length} stores have data for ${period}${LOC_ARG ? ` (filtered to loc=${LOC_ARG})` : ''}`);
  if (!rows.length) { console.log('[eom-digest-send] nothing to send'); return; }

  const excludeEmails = parseExcludeEmails(EXCLUDE_ARG);
  let sent = 0, failed = 0;
  for (const level of levelsToRun(config)) {
    const digest = buildEomDigest(rows, { level, period, asOf: new Date() });
    for (const group of digest.groups) {
      const ok = await sendDigestEmail(group, level, excludeEmails);
      if (ok) sent++; else failed++;
      console.log(`[eom-digest-send] ${level}/${group.key}: ${ok ? '✓ sent' : '✗ FAILED'} — ${group.headline}`);
    }
  }
  console.log(`[eom-digest-send] ✓ ${sent} sent, ${failed} failed`);
  // 2026-12-15: recipient addresses come from the org_contact_directory table now. With the
  // owner-only gate on, the owner's copy still sends even when that table is unseeded/unreachable,
  // so a green run could hide a dead recipient list -- turn the run red (sync-failure-watch.yml
  // then alerts) when nothing could be resolved at all. A merely incomplete directory warns only.
  // (Only when at least one group was attempted -- recipientsFor() is what loads the directory, so a
  // run that sent nothing never tried and would otherwise read as a false 'unloaded'.)
  const dirHealth = (sent + failed) ? reportContactDirectoryHealth('eom-digest-send') : null;
  if (digestExitCode({ sent, failed, dirHealth })) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error('[eom-digest-send] fatal:', err); process.exit(1); });
}
