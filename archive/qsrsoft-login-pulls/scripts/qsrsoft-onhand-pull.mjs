#!/usr/bin/env node
// scripts/qsrsoft-onhand-pull.mjs — QSRSoft On-Hand Inventory sync (EOM count-progress)
//
// Pulls the On-Hand raw-items report from prod.ebos.qsrsoft.com for all 27 stores.
// On-Hand is the count-progress signal: each item's last_counted / last_submitted
// date tells us if/when it was counted. During the last 3 days of the month we pull
// every 30 minutes (dispatch #210, tightened from hourly) so we can see when each store
// finishes its EOM count.
//
// Endpoint (confirmed 2026-07-26):
//   GET /api/inv/{nsn}/on_hand/rawitems?date=YYYY-MM-DD&type={F|C|P|N}&recipe=all
//       &non_zero_on_hand=false&duplicate=false
//   → { on_hand_records: [...], total_on_hand_amt }
//   `type` is the inventory-class filter (F=Food, C=Condiment, P=Paper, N=Non-Product);
//   pulled per class and tagged by the row's own invty_class.
//
// Required env:
//   VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Auth — scripts/lib/ebos-auth.mjs's shared resolveEbosToken() ladder (prod.ebos host), tried
// in order: a fresh Cognito token exchanged via SSO (no secret rotation needed) → the static
// QSRSOFT_EBOS_TOKEN secret, which is honored only as a fallback since it goes stale within
// minutes → QSRSOFT_USERNAME + QSRSOFT_PASSWORD Playwright login as the last resort. This
// script used to carry its own copy of that ladder with QSRSOFT_EBOS_TOKEN checked FIRST
// (issue #1539, 2026-10-24) — since that secret is always set in CI, the fresh/correct path
// never ran and every pull failed once the stored secret aged past its few-minutes lifetime.
// Migrated to the shared lib so this can't drift from the three other eBOS pulls again.
// Optional:
//   ONHAND_FORCE=1        — run even outside the last-3-days window
//   ONHAND_PERIOD=YYYY-MM — override the period label (default: current month)
//   ONHAND_DATE=YYYY-MM-DD— override the business date queried (default: today UTC)
//   ONHAND_TYPES=F,C,P,N  — inventory class types to pull (default: F,C,P,N)
//   QSRSOFT_DEBUG=1
//
// Token refresh (only needed if the fresh SSO path itself is failing, not for routine use):
//   v3.myqsrsoft.com → Inventory → On Hand Inventory → DevTools → Network →
//   any prod.ebos.qsrsoft.com/api/inv/ request → copy X-Auth-Token → update QSRSOFT_EBOS_TOKEN secret.

import { EBOS_BASE, resolveEbosToken } from './lib/ebos-auth.mjs';
import { COVER_FRAC, sessionQualities, sessionLabel } from '../src/engine/count-cycle.js';
import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { nextMonthStart } from './lib/month-bounds.mjs';
// Reuse the SAME count-progress engine the app uses (pure ESM, zero drift).
import {
  computeCountProgress, diagnoseIncompleteCount, detectCountNotifications, BELIEVES_DONE_PCT,
  FOB_CLASSES, normClass, countedDate, fobSnapshotByStore,
} from '../src/engine/eom-inventory.js';
// dispatch #215 Task 1 — reuse fob-report.js's own comps/overTarget/gapPP/topDriver math
// (never a third hand-rolled version of it) for the notification's target-vs-actual section.
import { buildStoreFobReport } from '../src/engine/fob-report.js';
import { makeOutcomeTracker } from './lib/pull-outcome.mjs';
import { inCountWindow, inCtBusinessHours, centralWeekday } from './lib/count-window.mjs';
// 2026-09-01 (owner req) — weekly-count-day pull. Reuses the SAME "complete weekly count"
// detection cycleCompliance() already grades stores against, plus the Organization Structure
// fallback ("utilize both" -- owner-directed) for stores the derived signal can't yet call.
import { detectWeeklyCountDay, mergeWeeklyCountDay } from '../src/engine/count-cycle.js';
import { loadWeeklyCountDayFallback } from './lib/weekly-count-day.mjs';
import { sendEmailNotification, sendSmsViaCarrierGateway, triggerLabel } from './lib/resend-notify.mjs';
// dispatch #216 — real OS-level device alerts, the third channel alongside email/SMS above.
import { sendWebPush } from './lib/webpush-notify.mjs';
import { STORE_NAMES, DEFAULT_TARGETS, unpadLoc } from '../src/constants.js';
import {
  kbLinksForClasses, fobToolLinks, notifyRow, deliverNotifications, buildNotificationRow,
  STORE_NSNS, recentPeriodKeys, toEngineRows, foodCondimentCountCompletedAt, isFobFresh,
  fetchFobSnapshotForStore, resolveFobTargets, buildFobTargetReport, deriveSessionRows, deriveItemHistoryRows,
  classDoneAtStamp, buildStatusRow,
} from './lib/eom-count-shared.mjs';
// Everything above was extracted to scripts/lib/eom-count-shared.mjs on 2026-12-17 so live
// scripts keep working while this file sits in archive/. Re-exported so this script's own
// exports (and its archived tests) are unchanged after a restore.
export {
  kbLinksForClasses, fobToolLinks, notifyRow, deliverNotifications, buildNotificationRow,
  STORE_NSNS, toEngineRows, foodCondimentCountCompletedAt, isFobFresh,
  fetchFobSnapshotForStore, resolveFobTargets, buildFobTargetReport, classDoneAtStamp, buildStatusRow,
};



// EBOS_BASE now comes from lib/ebos-auth.mjs (same value, single source).
const DEBUG       = process.env.QSRSOFT_DEBUG === '1';
const FORCE       = process.env.ONHAND_FORCE === '1';
const TYPES       = (process.env.ONHAND_TYPES || 'F,C,P,N').split(',').map(s => s.trim()).filter(Boolean);


// safeCreateClient (scripts/lib/safe-supabase-client.mjs) — dispatch #209's own tests import this
// module directly for buildNotificationRow()/buildStatusRow()/kbLinksForClasses() (no supabase/
// fetch dependency in those functions themselves), matching the pattern
// scripts/qsrsoft-register-audit-pull.mjs already uses for the identical reason. Never throws,
// even on a leaked dummy-but-truthy env var from an unrelated test file's stub — see that
// helper's own header for the real CI incident this fixes (a leaked value once let a sibling
// guarded script construct a real SupabaseClient, which crashed on Node 20's missing native
// WebSocket support).
const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// ── Date + count-window helpers ───────────────────────────────────────────────
const pad2 = n => String(n).padStart(2, '0');
const fmtDate = d => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;

function businessDate() {
  return process.env.ONHAND_DATE || fmtDate(new Date());
}
function periodFor(dateStr) {
  return process.env.ONHAND_PERIOD || dateStr.slice(0, 7); // 'YYYY-MM'
}

// inCountWindow/centralHour/inCtBusinessHours moved to ./lib/count-window.mjs (dispatch
// #210) so qsrsoft-variance-pull.mjs can reuse the EXACT same gate instead of a second
// copy — this file still owns CT_START/CT_END/the env-tunable defaults below.

// Year-round "progress mode" snapshot: outside the count window we still take ONE
// light On-Hand pull per day (in a morning UTC WINDOW) so `last_counted` freshness
// stays current all month — feeding the dashboard's year-round Progress mode.
// Inside the count window we keep the hourly cadence (count-completion tracking).
// Owner's two-modes idea (Notes 29); the workflow fires hourly and this gate picks
// which hours actually do work. IMPORTANT: GitHub's scheduled runs are sparse and
// delayed (gaps of hours are common), so requiring an EXACT hour would miss the
// snapshot on days no run lands in that hour. We use a WINDOW [HOUR, HOUR+WINDOW)
// so at least one sparse run catches it; the upsert is idempotent, so the handful
// of possible extra pulls in-window are harmless. ONHAND_PROGRESS=0 disables it.
const PROGRESS_SNAPSHOT_HOUR = Number(process.env.ONHAND_PROGRESS_HOUR ?? 10);
const PROGRESS_SNAPSHOT_WINDOW = Number(process.env.ONHAND_PROGRESS_WINDOW ?? 4); // hours
const PROGRESS_ENABLED = process.env.ONHAND_PROGRESS !== '0';
function isProgressSnapshotHour() {
  if (!PROGRESS_ENABLED) return false;
  const h = new Date().getUTCHours();
  return h >= PROGRESS_SNAPSHOT_HOUR && h < PROGRESS_SNAPSHOT_HOUR + PROGRESS_SNAPSHOT_WINDOW;
}
// Intraday count-window pulls are restricted to Central business hours (Notes 35): managers
// count during the day, so hourly pulls overnight are wasted egress + noise. 8am–10pm CT,
// DST-safe via America/Chicago. A manual/on-demand run (FORCE=1) overrides this anytime.
// End extended 6pm->10pm (owner, 2026-08-30): closing-shift counts (esp. Non-Product on the
// last day) commonly land after 6pm, and the cron already fires every 30 min around the
// clock (qsrsoft-onhand-pull.yml) -- this gate was the only thing turning those runs into
// no-ops, so widening it costs nothing extra in cron entries or workflow changes.
const CT_START = Number(process.env.ONHAND_CT_START ?? 8);
const CT_END = Number(process.env.ONHAND_CT_END ?? 22);
// 2026-09-01 (owner req, verbatim): "we have the days of week that each store counts. Let's pull
// data for those days between 8am and 5pm, hourly to start." Narrower than the EOM count-window's
// 8a-10p (owner's own explicit hours here), and every-store-outside-the-EOM-window scoped down to
// just the stores actually expected to be counting today — see the per-store filter in main().
const WEEKLY_CT_START = Number(process.env.ONHAND_WEEKLY_CT_START ?? 8);
const WEEKLY_CT_END = Number(process.env.ONHAND_WEEKLY_CT_END ?? 17);
const WEEKLY_PULL_ENABLED = process.env.ONHAND_WEEKLY_PULL !== '0';
// Should this invocation do a pull at all, and in which mode?
// Cadence (dispatch #210): the workflow's own cron now fires every 30 min during the
// count window (see qsrsoft-onhand-pull.yml) — this gate is still the sole authority on
// whether a landed run does real work; the cron change only makes MORE runs land, it
// carries none of the window logic itself.
function runMode() {
  if (FORCE) return 'forced';
  if (inCountWindow()) return inCtBusinessHours(new Date(), CT_START, CT_END) ? 'count-window' : null; // every 30 min, last 3 days, 8a–10p CT only
  // Outside the EOM window (last 3 days), every OTHER day the workflow's own hourly cron lands on
  // still fires this check — 'weekly-count-day' below then narrows it to just today's stores, so
  // this doesn't pull all 27 stores every hour, only whichever few are expected to count today.
  if (WEEKLY_PULL_ENABLED && inCtBusinessHours(new Date(), WEEKLY_CT_START, WEEKLY_CT_END)) return 'weekly-count-day';
  if (isProgressSnapshotHour()) return 'progress'; // one daily snapshot, year-round
  return null;                                   // skip
}

// ── Weekly-count-day store filter ──────────────────────────────────────────────
// detectWeeklyCountDay() (src/engine/count-cycle.js) needs one qsr_onhand row-array PER PERIOD
// (see its own doc comment for why a flat multi-period blob would silently break the coverage
// math) — this loads the last WEEKLY_HISTORY_PERIODS months, one query per period, mapping
// `recipe_item` -> `recipeItem` (the one field toEngineRows() below doesn't carry, since that
// mapper is built for a single already-known store, not a cross-store/cross-period detector).
const WEEKLY_HISTORY_PERIODS = Number(process.env.ONHAND_WEEKLY_HISTORY_PERIODS ?? 6);
async function loadOnHandHistoryByPeriod(periods) {
  const rowsByPeriod = [];
  for (const p of periods) {
    const { data, error } = await supabase.from('qsr_onhand').select('loc,cls,wrin,last_counted,active,recipe_item').eq('period', p);
    if (error) { console.warn(`[weekly-count-day] qsr_onhand load error for ${p}:`, error.message); continue; }
    rowsByPeriod.push((data || []).map(r => ({ ...r, recipeItem: r.recipe_item })));
  }
  return rowsByPeriod;
}
// Which NSNs are expected to count TODAY (Central calendar date), per detectWeeklyCountDay()'s
// own confidence — CONFIDENCE_FLOOR (majority agreement, not just "saw it once") avoids pulling a
// store all week off one historical outlier. Deliberately does NOT fall back to the full store
// list when nothing matches (e.g. a data gap, or every store's detected day is some other day) --
// the owner's own framing was "let's pull data for those days... hourly TO START", a narrow,
// deliberately-scoped-down pull; silently widening to all 27 stores on a detection gap would be
// the opposite of that, and 'count-window'/'progress' mode already cover every store on their own
// (more thorough) schedules regardless of what this returns.
const WEEKLY_CONFIDENCE_FLOOR = Number(process.env.ONHAND_WEEKLY_CONFIDENCE_FLOOR ?? 0.5);
async function storesCountingToday(period) {
  const rowsByPeriod = await loadOnHandHistoryByPeriod(recentPeriodKeys(period, WEEKLY_HISTORY_PERIODS));
  const detected = detectWeeklyCountDay(rowsByPeriod);
  // "Utilize both" (owner-directed, 2026-09-01): the derived signal alone, gated on
  // WEEKLY_CONFIDENCE_FLOOR; below that (or absent), fall back to the real, owner-entered
  // Organization Structure weekly count day (org_config 'weekly_count_day_overrides') --
  // mergeWeeklyCountDay() (src/engine/count-cycle.js) does the actual precedence, reused as-is.
  const fallback = await loadWeeklyCountDayFallback(supabase);
  const merged = mergeWeeklyCountDay(detected, fallback, { confidenceFloor: WEEKLY_CONFIDENCE_FLOOR });
  const todayWd = centralWeekday();
  return STORE_NSNS.filter(nsn => {
    // detectWeeklyCountDay()/mergeWeeklyCountDay() key their output by UNPADDED loc (detectSessions'
    // own `unpad(r.loc)`, count-cycle.js) even though qsr_onhand itself stores `loc` zero-padded to
    // 7 chars (this file's own upsert, `loc: String(nsn).padStart(7,'0')`) -- a padded lookup key
    // here silently matched nothing, so this filter always returned an empty array. Fixed alongside
    // the fallback merge above since both land in the same review; verified live against real
    // qsr_onhand session data during this same investigation.
    const loc = String(nsn);
    const d = merged[loc];
    return d && d.weekday === todayWd;
  });
}

// ── eBOS auth ───────────────────────────────────────────────────────────────
// resolveEbosToken() (fresh SSO exchange → static QSRSOFT_EBOS_TOKEN fallback → Playwright
// last resort) now comes from the shared scripts/lib/ebos-auth.mjs — see the header comment
// for why the old copy here (QSRSOFT_EBOS_TOKEN checked first) was broken.

// ── Fetch one store's On-Hand items for one class type ────────────────────────
let dumpedRawFields = false; // #357-B2/3 — see DUMP_RAW_FIELDS note below; fire once per run.
// #357-B2/3 — the one-shot single-record dump (below) confirmed `active_in_recipe` exists,
// but one record can't tell us whether it actually VARIES (a flag that's always 1 is useless
// as a filter). Tally it across every item this run touches and print the distribution once
// at the end of main(), gated behind the same DUMP_RAW_FIELDS flag — still read-only.
const rawFieldTally = { total: 0, activeVals: new Map(), staleActive1: 0, staleTotal: 0 };
async function fetchOnHand(token, nsn, dateStr, type) {
  const params = new URLSearchParams({
    date: dateStr, type, recipe: 'all', non_zero_on_hand: 'false', duplicate: 'false',
  });
  const url = `${EBOS_BASE}/api/inv/${nsn}/on_hand/rawitems?${params}`;
  if (DEBUG) console.log('[onhand] GET', url);
  const resp = await fetch(url, {
    headers: {
      'X-Auth-Token': token, 'X-Current-Nsn': String(nsn), 'Accept': 'application/json',
      'Accept-Encoding': 'gzip, deflate, br, zstd',
      'Origin': 'https://v3.myqsrsoft.com', 'Referer': 'https://v3.myqsrsoft.com/',
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
    },
  });
  if (resp.status === 401 || resp.status === 403) throw new Error(`AUTH_FAILED:${resp.status}`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${(await resp.text().catch(() => '')).slice(0, 160)}`);
  const data = await resp.json();
  const items = Array.isArray(data?.on_hand_records) ? data.on_hand_records : [];
  // #357-B2/3 — one-shot probe: does the On-Hand API already carry an active/status/
  // discontinued flag? mapOnHandRow keeps 13 fields and silently drops whatever else
  // the API returns; log the full field set + one record ONCE per run so this is a
  // `grep`-able answer instead of re-guessing. DUMP_RAW_FIELDS=1, read-only (no schema
  // or upsert change — mapOnHandRow is untouched by this).
  if (process.env.DUMP_RAW_FIELDS === '1' && items.length) {
    if (!dumpedRawFields) {
      dumpedRawFields = true;
      console.log('[DUMP_RAW_FIELDS] on_hand_records[0] keys:', Object.keys(items[0]));
      console.log('[DUMP_RAW_FIELDS] on_hand_records[0] full record:', JSON.stringify(items[0]));
    }
    const periodPrefix = dateStr.slice(0, 7); // "2026-08"
    for (const it of items) {
      rawFieldTally.total++;
      const v = it.active_in_recipe;
      rawFieldTally.activeVals.set(v, (rawFieldTally.activeVals.get(v) || 0) + 1);
      // "stale" per eom-inventory.js's own definition: last_counted falls in a PRIOR period.
      // Parse MM/DD/YYYY and compare month/year to the query date's period.
      const lc = String(it.last_counted || '');
      const m = lc.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      if (m) {
        const lcPeriod = `${m[3]}-${String(m[1]).padStart(2, '0')}`;
        if (lcPeriod !== periodPrefix) {
          rawFieldTally.staleTotal++;
          if (v === 1 || v === '1') rawFieldTally.staleActive1++;
        }
      }
    }
  }
  return items;
}

const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
// "07/21/2026 08:59" → "2026-07-21"
function toISODate(v) {
  if (!v) return null;
  const m = String(v).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${pad2(+m[1])}-${pad2(+m[2])}` : null;
}

// #357-B2/3 — active_in_recipe → boolean. Measured (DUMP_RAW_FIELDS probe, 2026-08-17,
// 7127 items): a real, varying status flag {1: 4807, 0: 2320}, not a constant. Preserves
// null for a genuinely missing field (rather than defaulting to true/false) so
// count-cycle.js's `r.active !== false` check treats "field absent" the same as historical
// rows pulled before this column existed -- included in the denominator, not silently
// dropped.
const activeFlag = v => v == null ? null : !!Number(v);

// Dispatch16 (#374 KB verification, 2026-08-18) — active_in_recipe=0 alone is not "safe to
// exclude": the QSRSoft KB (Inventory Analysis Report) splits it into Topic 3 ("not in any
// recipe, inventory > 0" -- legacy/obsolete, correctly excluded) vs Topic 6 ("not active but
// part of an ACTIVE recipe" -- still real to-count work). Measured live (2026-08-17, all 27
// stores): of 2316 active_in_recipe=0 items, 144 (6.2%) are recipe_item='Yes' -- genuine
// Topic 6, concentrated in 23/27 stores (Harrah/43701 worst at 13). Small but real, so
// persisting the second field rather than accepting the miscategorization.
const recipeItemFlag = v => v == null ? null : v === 'Yes';

// Map a raw On-Hand record → qsr_onhand row (fields confirmed 2026-07-26).
function mapOnHandRow(item, nsn, period) {
  return {
    loc:            String(nsn).padStart(7, '0'),
    period,
    wrin:           String(item.full_wrin || '').trim(),
    descr:          item.long_desc ?? null,
    cls:            item.invty_class ?? null,          // "Food" / "Condiment" / "Paper" / "Non-Product"
    cases:          num(item.case_count),
    packs:          num(item.inner_pack_count),
    loose:          num(item.loose_count),
    total_units:    num(item.total_units),
    unit_price:     num(item.unit_price),
    on_hand_amt:    Number.isFinite(item.nonRoundedOnHandAmt) ? item.nonRoundedOnHandAmt : num(item.on_hand_amt),
    active:         activeFlag(item.active_in_recipe),  // #357-B2/3 — denominator status flag
    recipe_item:    recipeItemFlag(item.recipe_item),   // dispatch16 — Topic 6 rescue flag
    last_counted:   toISODate(item.last_counted),
    last_submitted: toISODate(item.last_submitted),
    source:         'auto', // the real QSRSoft API pull -- outranks any manual-upload row for the same (loc,period,wrin)
    updated_at:     new Date().toISOString(),
  };
}


async function upsertRows(rows) {
  if (!rows.length) return 0;
  const CHUNK = 500; let saved = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.from('qsr_onhand').upsert(rows.slice(i, i + CHUNK), { onConflict: 'loc,period,wrin' });
    if (error) console.warn('[supabase] upsert error:', error.message);
    else saved += Math.min(CHUNK, rows.length - i);
  }
  return saved;
}

// Existing per-store status rows for the period (preserve diagnosis/comms/notified_90).
async function loadExistingStatus(period) {
  const { data, error } = await supabase.from('eom_count_status').select('*').eq('period', period);
  if (error) { console.warn('[eom_count_status] load error:', error.message); return {}; }
  const m = {}; (data || []).forEach(r => { m[String(r.loc)] = r; });
  return m;
}


// #210 Task 4 / memory/project-eom-scoreboard-notify.md: the instant a store crosses
// "believes done" (>=90% counted), nudge the FOB pull immediately instead of waiting for
// its own 3x/day schedule (qsrsoft-pull.yml) — an EOM count finalizing is exactly the
// kind of intraday change that pull's own schedule comment already anticipates catching
// "within hours, not next morning". Wired off the SAME notified_90 trigger
// buildStatusRow() already computes (fireNow = crossed BELIEVES_DONE_PCT and wasn't
// already notified) — dispatch #209 (EOM count-completion notifications) was still
// doc-only on `main` as of this dispatch (checked live: only memory/dispatch-209.md
// exists, no script changes), so there are no finer-grained per-class fire-once events to
// hook yet. A per-class version (food/condiment/paper/nonproduct each independently
// crossing done) can follow once #209 lands those triggers — note left here rather than
// duplicating trigger-detection logic ahead of that work.
//
// At most once per SCRIPT RUN even if multiple stores cross this run — qsrsoft-pull.yml
// has no per-store subset input, so a second dispatch in the same run would only be a
// wasted duplicate call, not a mistake, but there's no reason to make it.
async function triggerFobPullIfPossible() {
  const token = process.env.GITHUB_TOKEN;
  const repoFull = process.env.GITHUB_REPOSITORY;
  if (!token || !repoFull) {
    console.log('[onhand-pull] believes-done fired but no GITHUB_TOKEN/GITHUB_REPOSITORY in this environment — skipping FOB pull nudge');
    return;
  }
  const [owner, repo] = repoFull.split('/');
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/qsrsoft-pull.yml/dispatches`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (res.ok) console.log('[onhand-pull] ✓ nudged QSRSoft FOB Pull (qsrsoft-pull.yml) via workflow_dispatch — a store just crossed believes-done');
    else console.warn(`[onhand-pull] FOB pull nudge HTTP ${res.status}`);
  } catch (e) {
    console.warn(`[onhand-pull] FOB pull nudge failed: ${e.message}`);
  }
}


async function main() {
  const mode = runMode();
  if (!mode) {
    console.log(`[onhand-pull] skipping — outside count window and not the daily progress-snapshot hour (${PROGRESS_SNAPSHOT_HOUR}:00 UTC). ONHAND_FORCE=1 to override.`);
    return;
  }
  const dateStr = businessDate();
  const period  = periodFor(dateStr);
  // weekly-count-day mode narrows the store list to just today's expected counters BEFORE
  // touching auth/API at all — an empty match means nothing to do this run, not a fallback to
  // everyone (see storesCountingToday()'s own comment).
  const targetNsns = mode === 'weekly-count-day' ? await storesCountingToday(period) : STORE_NSNS;
  if (!targetNsns.length) {
    console.log('[onhand-pull] weekly-count-day: no store expected to count today — skipping this run');
    return;
  }
  // Issue #1555 (2026-10-27, live): resolveEbosToken() used to accept a stale
  // QSRSOFT_EBOS_TOKEN unconditionally -- the secret is always present in CI, so once SSO
  // failed (as it was that day, HTTP 403) the ladder handed back an unverified static token
  // and never tried Playwright at all, even with QSRSOFT_USERNAME/PASSWORD set. The `verify`
  // callback (scripts/lib/ebos-auth.mjs) runs ONE real, cheap probe -- this store's/type's
  // actual on-hand request -- against each candidate before trusting it, so a rung that
  // can't really authenticate is rejected instead of assumed good.
  const verifyEbosToken = async (t) => {
    try { await fetchOnHand(t, targetNsns[0], dateStr, TYPES[0]); return true; }
    catch (e) { return !String(e.message).startsWith('AUTH_FAILED'); } // a non-auth error (e.g. 404 for a closed store) doesn't mean the TOKEN is bad
  };
  let token = await resolveEbosToken(verifyEbosToken);
  if (!token) { console.error('[onhand-pull] ✗ no eBOS token'); process.exit(1); }
  const prevStatus = await loadExistingStatus(period);
  console.log(`[onhand-pull] mode=${mode} · date ${dateStr} · period ${period} · types [${TYPES.join(',')}] × ${targetNsns.length} stores`);

  let totalSaved = 0, storesWithData = 0, authFailed = false;
  let anyBelievesDoneFired = false; // #210 Task 4 — nudge the FOB pull if any store crosses this run
  let anyFoodCondimentTriggerFired = false; // dispatch #213 Task 3.5 — also nudge on a food/condiment-only trigger
  const statusRows = [];
  const progressLog = [];   // timestamped per-store completion snapshots (one row / store / hour)
  const sessionRows = [];   // append-only count-session history (one row / store / count date / class)
  const itemHistoryRows = []; // append-only ITEM-level count history (one row / store / count date / wrin)
  const notificationRows = []; // dispatch #209 — fired count-completion notifications this run
  // #263: a store with zero on-hand items could be legitimately between count
  // cycles (nothing to report) or could be a fetch that errored on every type and
  // silently produced nothing. Only the second case is a failed unit -- track a
  // store as failed ONLY if at least one of its type requests actually threw.
  const tracker = makeOutcomeTracker('onhand-pull');
  for (const nsn of targetNsns) {
    if (authFailed) break;
    const rows = [];
    const storeErrors = [];
    for (const type of TYPES) {
      try {
        const items = await fetchOnHand(token, nsn, dateStr, type);
        rows.push(...items.map(it => mapOnHandRow(it, nsn, period)).filter(r => r.wrin));
      } catch (e) {
        if (e.message.startsWith('AUTH_FAILED')) { authFailed = true; console.error('[onhand-pull] auth failed — refresh QSRSOFT_EBOS_TOKEN'); break; }
        console.warn(`  ${nsn} type ${type}: ${e.message}`);
        storeErrors.push(`${type}: ${e.message}`);
      }
    }
    // de-dup by wrin within the store (a wrin should map to one class)
    const byWrin = new Map();
    for (const r of rows) byWrin.set(r.wrin, r);
    const deduped = [...byWrin.values()];
    if (!deduped.length && storeErrors.length) tracker.fail(nsn, storeErrors.join('; '));
    if (deduped.length) {
      totalSaved += await upsertRows(deduped);
      storesWithData++;
      const loc = String(nsn).padStart(7, '0');
      // engine expects camelCase (lastCounted as Date); map from the DB-shaped rows (dispatch
      // #219 Task 1 — extracted to toEngineRows() above, which now also carries descr).
      const ohForEngine = toEngineRows(deduped);
      // Dispatch #209 — count-completion notifications. Computed ONCE here (against
      // prevStatus[loc], the store's row from BEFORE this run's eom_count_status upsert) and
      // shared with buildStatusRow below so the pure detection function and the status-row
      // builder never disagree about what "done" means this run.
      const p = computeCountProgress(ohForEngine, { period, asOf: new Date() });
      const detection = detectCountNotifications(prevStatus[loc], p);
      if (detection) {
        const diag = diagnoseIncompleteCount(ohForEngine, { period, minValue: 0 });
        // dispatch #213 Task 3 — FOB + components section, freshness-gated: only when this run's
        // trigger touches Food and/or Condiment (FOB_CLASSES — the only classes that feed FOB),
        // and only when the store's latest qsr_fob pull is at least as recent as the count itself.
        let fobSnapshot = null;
        let fobTargetReport = null; // dispatch #215 Task 1 — only ever set alongside a fresh fobSnapshot
        const fobRelevant = detection.triggerClasses.some(c => FOB_CLASSES.includes(c));
        if (fobRelevant) {
          // Nudge the FOB pull regardless of whether THIS run's freshness check passes below —
          // that's what gives a LATER run's check a real chance to pass (Task 3.5).
          anyFoodCondimentTriggerFired = true;
          const completedAt = foodCondimentCountCompletedAt(ohForEngine);
          if (completedAt) {
            const fobResult = await fetchFobSnapshotForStore(loc, period);
            if (fobResult && isFobFresh(fobResult.updatedAt, completedAt)) {
              fobSnapshot = fobResult.snap;
              const t = await resolveFobTargets(loc, period);
              fobTargetReport = buildFobTargetReport(loc, period, fobSnapshot, t);
            }
          }
        }
        notificationRows.push(buildNotificationRow(loc, period, detection, diag, fobSnapshot, dateStr, fobTargetReport));
        console.log(`  🔔 ${nsn}: count-completion notification — ${detection.triggerKinds.join('+')} (${detection.reasons.join('/')})${fobSnapshot ? ' + fresh FOB snapshot' : ''}${fobTargetReport ? ' + target' : ''}`);
      }
      const st = buildStatusRow(loc, period, prevStatus[loc], p, detection?.triggerKinds);
      // #210 Task 4: nudge the FOB pull the instant a store crosses believes-done this run.
      if (st._fireNow) { console.log(`  🔔 ${nsn}: crossed ${Math.round(BELIEVES_DONE_PCT * 100)}% — store believes count is done`); anyBelievesDoneFired = true; }
      delete st._fireNow;
      // Append a timestamped snapshot to the progress log (deduped to one row per store per hour).
      const nowIso = new Date().toISOString();
      progressLog.push({ loc, period, snapshot_hour: nowIso.slice(0, 13), snapshot_at: nowIso, ...st._log });
      delete st._log;
      statusRows.push(st);
      // Snapshot the count SESSIONS visible right now. qsr_onhand.last_counted is
      // rolling-latest — a recount overwrites the prior date — so unless we append them
      // here, history is lost and "were all four weekly counts complete?" can never be
      // answered. Idempotent: the same session seen on consecutive days upserts the
      // same (loc, count_date, cls) row rather than duplicating.
      sessionRows.push(...deriveSessionRows(loc, period, deduped));
      // Owner request 2026-11-10, following memory/finding-variance-recount-signal-2026-11-10.md
      // (measured: qsr_onhand/qsr_variance_stat are both rolling-latest per (loc,period,wrin) --
      // there was no way to recover what an item's on-hand/variance actually was at a PAST count
      // date once it's been recounted). Same append-only fix as sessionRows above, at item grain.
      itemHistoryRows.push(...deriveItemHistoryRows(loc, period, deduped));
    }
    if (DEBUG) console.log(`  ${nsn}: ${deduped.length} items`);
  }

  // Upsert per-store status (count %, class-done flags, ~90% notify trigger).
  if (statusRows.length) {
    const { error } = await supabase.from('eom_count_status').upsert(statusRows, { onConflict: 'loc,period' });
    if (error) console.warn('[eom_count_status] upsert error:', error.message);
    else console.log(`[onhand-pull] status upserted for ${statusRows.length} stores`);
  }
  if (anyBelievesDoneFired || anyFoodCondimentTriggerFired) await triggerFobPullIfPossible(); // #210 Task 4 + dispatch #213 Task 3.5

  // Append the timestamped completion snapshots (per store per hour) — builds the trajectory.
  if (progressLog.length) {
    const { error } = await supabase.from('eom_count_progress_log').upsert(progressLog, { onConflict: 'loc,period,snapshot_hour' });
    if (error) console.warn('[eom_count_progress_log] upsert error (table may not exist yet):', error.message);
    else console.log(`[onhand-pull] progress-log: ${progressLog.length} snapshots`);
  }

  // Append the count-session history (supabase/schema-inv-count-sessions.sql).
  if (sessionRows.length) {
    const CH = 500;
    let saved = 0, failed = 0;
    for (let i = 0; i < sessionRows.length; i += CH) {
      const { error } = await supabase.from('inv_count_sessions')
        .upsert(sessionRows.slice(i, i + CH), { onConflict: 'loc,count_date,cls' });
      if (error) { failed++; console.warn('[inv_count_sessions] upsert error (table may not exist yet):', error.message); }
      else saved += Math.min(CH, sessionRows.length - i);
    }
    if (!failed) console.log(`[onhand-pull] count-sessions: ${saved} rows`);
  }

  // Append the item-level count history (supabase/schema-qsr-onhand-item-history-2026-11-10.sql).
  if (itemHistoryRows.length) {
    const CH = 500;
    let saved = 0, failed = 0;
    for (let i = 0; i < itemHistoryRows.length; i += CH) {
      const { error } = await supabase.from('qsr_onhand_item_history')
        .upsert(itemHistoryRows.slice(i, i + CH), { onConflict: 'loc,count_date,wrin' });
      if (error) { failed++; console.warn('[qsr_onhand_item_history] upsert error (table may not exist yet):', error.message); }
      else saved += Math.min(CH, itemHistoryRows.length - i);
    }
    if (!failed) console.log(`[onhand-pull] item-history: ${saved} rows`);
  }

  // Insert fired count-completion notifications (dispatch #209, supabase/schema-eom-count-
  // notifications.sql). Plain insert, not upsert — each row is a distinct fired EVENT, not a
  // per-store-per-period snapshot; detectCountNotifications()'s fire-once guard (notified_classes
  // on eom_count_status, folded in above) is what stops a duplicate row from ever being built,
  // not a DB constraint here.
  if (notificationRows.length) {
    const { error } = await supabase.from('eom_count_notifications').insert(notificationRows);
    if (error) console.warn('[eom_count_notifications] insert error (table may not exist yet — run supabase/schema-eom-count-notifications.sql):', error.message);
    else console.log(`[onhand-pull] notifications: ${notificationRows.length} fired`);
    // ── Email/SMS delivery (dispatch #211) — real Resend sends, once per row, after the insert
    // above succeeds. See notifyRow()/deliverNotifications() above and scripts/lib/resend-
    // notify.mjs for the send functions themselves. Neither send throws; a delivery failure is
    // logged and does not affect the insert already committed above or the rest of this run.
    await deliverNotifications(notificationRows);
  }

  console.log(`[onhand-pull] ✓ ${totalSaved} item-rows across ${storesWithData} stores for ${period}`);
  if (process.env.DUMP_RAW_FIELDS === '1' && rawFieldTally.total) {
    const dist = [...rawFieldTally.activeVals.entries()].map(([k, n]) => `${JSON.stringify(k)}:${n}`).join(', ');
    console.log(`[DUMP_RAW_FIELDS] active_in_recipe distribution across ${rawFieldTally.total} items: { ${dist} }`);
    console.log(`[DUMP_RAW_FIELDS] stale items (last_counted in a prior period): ${rawFieldTally.staleTotal} / ${rawFieldTally.total}, of which active_in_recipe===1: ${rawFieldTally.staleActive1}`);
  }
  if (authFailed) process.exit(1);

  // requestedUnits is the list THIS RUN actually attempted -- targetNsns, not the full district
  // roster -- so weekly-count-day mode's deliberately-narrowed store list doesn't read as 20+
  // "missing" stores to the outcome tracker. No manual store-subset override exists for this
  // script otherwise (unlike ROSTER_STORES on the people-report pulls).
  const code = tracker.finalize({
    requestedUnits: targetNsns, totalSaved,
    formatRerun: () => `ONHAND_DATE=${dateStr} node scripts/qsrsoft-onhand-pull.mjs (no store-subset flag exists yet — reruns all stores in the resolved mode)`,
  });
  if (code) process.exit(code);
}

// Only run main() when executed directly (not when imported for unit tests) — same guard
// scripts/qsrsoft-register-audit-pull.mjs uses. Exported for both dispatch #209's and #210's
// own test suites, which import this module directly for its pure/network-mockable functions
// without also firing off a live run.
// deriveSessionRows exported 2026-12-15 (dispatch, production data check) alongside the
// already-exported deriveItemHistoryRows — see qsrsoft-email-parse.mjs's manual 'onhand'
// handler, which now reuses both so a manual on-hand upload during the QSRSoft compliance pause
// keeps inv_count_sessions/qsr_onhand_item_history current too, not just qsr_onhand itself.
export { runMode, triggerFobPullIfPossible, recentPeriodKeys, storesCountingToday, deriveItemHistoryRows, deriveSessionRows };
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error('[onhand-pull] fatal:', err); process.exit(1); });
}

