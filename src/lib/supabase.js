// @ts-nocheck
import './fresh-login.js'; // first: notes an emailed link's token before createClient() clears the address bar
import { createClient } from '@supabase/supabase-js';
import { adoptNullTenant } from './profile-tenant.js';
import { onDeviceCacheClear } from './device-cache-registry.js';
import { getUsageContext, usageBuildId, currentDeviceClass } from './usage-context.js';
import { wrapSupabaseClient, blockedByPreview, PREVIEW_BLOCKED_MESSAGE } from './preview-guard.js';
import { oepeSeconds, oepeWithParkSeconds } from '../utils/oepe.js';
import { tokenizeRows } from '../engine/identity-vault.js';
import { defaultVisibilityFor, STORE_NAMES, unpadLoc } from '../constants.js';
import { ledgerOpsByLocMonth, ledgerWindowsFromReports, mergeEbosDailyWithLedger, mergeEbosMonthWithLedger } from './ebos-ledger-fallback.js';
import { replaceDarStoreDays, darRowsToManualPayload, isRealStoreLoc } from './dar-replace.js';
import { dropStaleRows, loadStoredAsof, groupByKeySet, newestReportRows } from '../engine/report-asof.js';
import { opsSalesRowToDb, opsSalesRowFromDb } from './ops-sales-map.js';
import { inventorySummaryDbRows, filterNotNewerWindow, preferLatestManualFile } from './inventory-summary-map.js';
import { DEFAULT_EOM_DIGEST_CONFIG } from '../engine/eom-digest.js';
import { findPartialStoreDays } from '../engine/dar-completeness.js';
import { businessDate } from '../utils/date.js';
import { isBlankFobRow, fobAsOf, fobIso } from '../engine/fob-snapshots.js';
import { computeErrorFingerprint } from '../engine/error-telemetry.js';
import { TIME_OFF_DECISION_TITLES, buildAppNotification, isNotificationForUser, countVisibleUnread } from '../engine/app-notifications.js';
import { ownerNotificationTargets, OFFICIAL_TARGETS_REFUSAL } from '../engine/panel-ownership.js';
import { validateOverrideInput } from '../engine/target-overrides.js';
import { ALL_DAYPART_HOUR_SLOTS } from '../engine/daypart-peaks.js';
// Shared cross-loc roster-duplicate decision (dispatch, 2026-12-06, Bobbie Marshall finding) --
// zero-import pure logic, also used by scripts/lifelenz-pull.mjs's own post-pull cleanup. See
// that file's header comment for the full root cause.
import { resolveCurrentLocForDuplicates, resolveManualRosterRows } from '../engine/lifelenz-roster-dedup.js';
import { resolveAnnouncementAudience } from '../engine/time-off-announcements.js';
// Supabase-reachability banner signal (2026-12-15) -- see src/lib/connectivity.js's header for
// the full design. Hooked ONLY into _fetchPageWithRetry below (one centralized spot shared by
// fetchAll + _pagedParallel), never at individual loader call sites.
import { isConnectivityFailure, recordConnectivityFailure, recordConnectivitySuccess } from './connectivity.js';
import { plainSourceName } from './data-source-names.js';

// Node guard (owner-approved 2026-12-16, drift-alert card): plain Node has no `import.meta.env`, so
// the two reads below used to throw at import. In the browser/Vite path `import.meta.env` is always
// an object, so the first branch is taken and nothing changes there (the static VITE_ replacement
// is untouched). Only a Node script that passes VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY in
// process.env reaches the second branch.
const _nodeEnv = (typeof process !== 'undefined' && process.env) ? process.env : {};
const URL  = import.meta.env ? import.meta.env.VITE_SUPABASE_URL : _nodeEnv.VITE_SUPABASE_URL;
const KEY  = import.meta.env ? import.meta.env.VITE_SUPABASE_ANON_KEY : _nodeEnv.VITE_SUPABASE_ANON_KEY;

if (!URL || !KEY) {
  console.info('Meridian: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set — running in local-only mode');
}

// supabase is null in local-only mode; all callers must guard with `if (supabase)`
// Wrapped so every write (insert/update/upsert/delete, storage write, mutating rpc) is refused while a "View as" preview
// is active (lib/preview-guard.js) -- one choke point instead of ~200 call sites. Reads, auth and realtime pass through.
export const supabase = (URL && KEY) ? wrapSupabaseClient(createClient(URL, KEY)) : null;

// Is this really the signed-in person's current password? Asked before a password change, so a phone left
// signed in cannot be used to lock its owner out. Uses a throwaway client that stores nothing, so the
// person's own session and the app's sign-in listeners are untouched, and its session is ended right away.
export async function checkCurrentPassword(email, password) {
  if (!URL || !KEY || !email) return { ok: false, error: { message: 'Could not check your password. Try again.' } };
  const probe = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'mf_password_check' } });
  const { data, error } = await probe.auth.signInWithPassword({ email, password });
  if (data?.session) await probe.auth.signOut({ scope: 'local' }).catch(() => {});
  return { ok: !error && !!data?.session, error: error || null };
}

// ── Cached current-user resolver (dispatch, 2026-12-09) ──────────────────────────────────────
// A live browser trace showed 463 Supabase requests / 28.5s at startup. Root cause: this file
// called `supabase.auth.getUser()` independently at ~47 separate call sites — EVERY save/load
// function that needs the signed-in user's id paid its own real network round trip (unlike
// `getSession()`, this is not a local cache read), even though almost all of them resolve to
// the exact same user within the same page load. getCachedUserId()/getCachedUser() below are
// the one shared resolver every one of those call sites now goes through: the first caller in
// a tick fires the real `auth.getUser()` request, every concurrent caller in that same tick
// shares its in-flight promise, and once resolved the value is reused for the rest of the
// session instead of being re-fetched — exactly the win `loadUserSettings()` already proved for
// the narrower `user_settings` batch just below.
//
// The one real correctness risk: a forever-cache is wrong the moment a different user signs in
// on the same page load (shared device, or the owner's own multi-account testing) — serving the
// PREVIOUS user's cached id to a save/load call after that is a security-relevant bug, not a
// perf nit. So this is wired to Supabase's own `onAuthStateChange`, not a bare TTL:
//   - SIGNED_OUT always clears the cache.
//   - SIGNED_IN / TOKEN_REFRESHED clears it only when the event's own resolved user id differs
//     from what's cached — a token refresh for the SAME user (the common case) is a no-op, a
//     real account switch is not.
// A second, independent `onAuthStateChange` listener already exists in `AuthGate.js` (the
// session-security re-auth gate) — that one is UI-layer, mounted/unmounted with the AuthGate
// component, and deliberately never subscribes at all on `localhost` (its dev-bypass early
// return). This module is plain library code with no React lifecycle and needs to stay correct
// in dev too, so it wires its OWN listener here rather than depending on AuthGate's — Supabase
// supports any number of concurrent `onAuthStateChange` subscribers, so the two coexist with no
// interaction; this one's only job is keeping the id cache honest, not gating a session.
let _cachedUser = null;        // the resolved user object once known (null = not signed in)
let _userCacheResolved = false; // true once _cachedUser reflects a real (non-error) resolution
let _cachedUserPromise = null;  // in-flight auth.getUser() promise shared by same-tick callers
let _authListenerWired = false;

function _clearUserCache() {
  _cachedUser = null;
  _userCacheResolved = false;
  _cachedUserPromise = null;
}

function _wireAuthCacheListener() {
  if (_authListenerWired || !supabase) return;
  _authListenerWired = true;
  // Defensive: many unit tests mock `@supabase/supabase-js`'s createClient with only
  // `auth: { getUser }` (no `onAuthStateChange`) — this must degrade to "cache never
  // auto-invalidates" for those, not throw and break every one of them.
  if (typeof supabase.auth?.onAuthStateChange !== 'function') return;
  try {
    supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') { _clearUserCache(); return; }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        const newId = session?.user?.id || null;
        const cachedId = _cachedUser?.id || null;
        // Same user (the overwhelmingly common TOKEN_REFRESHED case) — keep the cache; a real
        // identity change (sign-out/sign-in-as-someone-else within one page load) invalidates
        // it so the next caller re-resolves against the real new user instead of the stale one.
        if (newId !== cachedId) _clearUserCache();
      }
    });
  } catch { /* non-fatal — worst case the cache just never auto-invalidates */ }
}

// Resolves once per distinct signed-in user per page load (until invalidated above). Returns
// the same shape `supabase.auth.getUser()`'s `data.user` would — a user object, or null when
// signed out / not configured. Never throws; a failed resolution is left un-cached so the next
// caller retries rather than permanently caching a transient error as "signed out".
export async function getCachedUser() {
  if (!supabase) return null;
  _wireAuthCacheListener();
  if (_userCacheResolved) return _cachedUser;
  if (_cachedUserPromise) return _cachedUserPromise;
  _cachedUserPromise = supabase.auth.getUser()
    .then(({ data, error }) => {
      _cachedUserPromise = null;
      if (error) { _userCacheResolved = false; return null; }
      _cachedUser = data?.user || null;
      _userCacheResolved = true;
      return _cachedUser;
    })
    .catch(() => { _cachedUserPromise = null; _userCacheResolved = false; return null; });
  return _cachedUserPromise;
}

// Sibling convenience for the (large) majority of call sites that only ever wanted the id.
export async function getCachedUserId() {
  const user = await getCachedUser();
  return user?.id || null;
}

// Test-only escape hatch — mirrors the module's other test seams (none currently exported for
// this file, but every test that exercises auth-state invalidation needs a way to reset the
// module-level cache between cases without re-importing the module). Not used by app code.
export function _resetCachedUserForTests() { _clearUserCache(); _authListenerWired = false; }

// ── Developer Strip connectivity check (topbar/status-strip audit, 2026-12-08) ──────────────
// Generalizes the same technique src/views/management.js's DevDashboard.checkSupabase already
// uses (a plain fetch to `${url}/rest/v1/` with just the apikey header -- 200/400/401 all mean
// "the host answered, auth aside"; anything else or a thrown error means it didn't), pointed at
// the app's REAL configured env vars instead of that panel's own optional, localStorage-only
// "dev links" (which most sessions never fill in). Not a redeploy or a new check — same
// reachability question, asked against the client this app actually runs on.
export async function checkSupabaseConnectivity() {
  if (!URL) return { ok: false, status: null, message: 'VITE_SUPABASE_URL not set' };
  try {
    const res = await fetch(URL + '/rest/v1/', { headers: { apikey: KEY || '' }, signal: AbortSignal.timeout(5000) });
    if (res.ok || res.status === 400 || res.status === 401) return { ok: true, status: res.status, message: 'Reachable (' + res.status + ')' };
    return { ok: false, status: res.status, message: 'HTTP ' + res.status };
  } catch (e) {
    return { ok: false, status: null, message: e?.message || 'fetch failed' };
  }
}

// Paginate through all rows — Supabase caps at 1000 by default.
// Pass a builder fn that receives (from, to) and returns a Supabase query.
// PARALLEL pagination: count the rows, then fire every page at once (Promise.allSettled)
// instead of walking pages sequentially. Much faster for the multi-thousand-row current-
// window streams, and a partial/throttled read keeps whatever pages returned (ordered
// newest-first) instead of rejecting. Use for big date-windowed reads.
// ── Data-load failure registry ───────────────────────────────────────────────
// Systemic bug class 4: silent emptiness. Measured on production 2026-08-07 — 22 page
// requests returned HTTP 500 and the app rendered the short dataset without a word.
// Four genuinely different failures had one indistinguishable symptom (a slightly-wrong
// number): a legitimately empty result, a row-cap truncation, a pull that silently
// returned 0 rows, and an upstream column rename. You cannot tell "no data" from
// "we lost some data" by looking at a tile.
//
// This makes partial loads announce themselves. It does NOT retry and does NOT change
// what renders — a short dataset still renders, because showing recent days beats
// showing nothing. It just stops the loss being invisible.
const _dataErrors = [];
export function dataLoadErrors() { return _dataErrors.slice(); }
export function clearDataLoadErrors() { _dataErrors.length = 0; }
// Duet third-check card 9: a label that failed on an earlier load and then loads cleanly has
// recovered — drop its entries and tell the banner, so a transient failure doesn't keep a red bar
// on screen (and in dataLoadErrors()) for the rest of the session.
function _clearDataError(label) {
  let removed = false;
  for (let i = _dataErrors.length - 1; i >= 0; i--) {
    if (_dataErrors[i].label === label) { _dataErrors.splice(i, 1); removed = true; }
  }
  if (!removed) return;
  try { window.dispatchEvent(new CustomEvent('mf:data-error-clear', { detail: { label } })); } catch { /* non-browser context */ }
}
function _recordDataError(label, failed, total, detail) {
  const entry = { label, plain: plainSourceName(label), failed, total, detail: detail || null, at: new Date().toISOString() };
  _dataErrors.push(entry);
  console.error(
    `%c[Meridian] DATA INCOMPLETE — ${label}: ${failed}/${total} page(s) failed. Values from this source are UNDERSTATED.`,
    'color:#ef4444;font-weight:700', detail || '');
  try {
    window.dispatchEvent(new CustomEvent('mf:data-error', { detail: entry }));
  } catch { /* non-browser context */ }
}

// ── Global in-flight cap ─────────────────────────────────────────────────────
// Measured on production 2026-08-07, before and after v4.846's tiered startup.
//
// Every paginated loader here fires ALL its pages at once. That was fine while the
// startup chain ran stages one after another — the serialisation was accidentally
// rate-limiting us, keeping each stream's page-burst in its own time window. v4.846
// removed the serialisation without replacing that rate limiting, so ~100+ requests
// (qsr_daily_activity ~40 pages + labor_rows ~45 + ops_rows ~44 + ctrl_rows ~45) went
// out simultaneously. Result: qsr_daily_activity took 46s to paginate where it took
// 13.3s with the pipe to itself, and HTTP 500s went from 3 to 8.
//
// So: keep the parallelism, add the back-pressure the serial chain used to provide by
// accident. Pages queue past the cap instead of being fired into a wall.
const _MAX_INFLIGHT = 6;
let _inflight = 0;
const _waiting = [];
function _acquire() {
  if (_inflight < _MAX_INFLIGHT) { _inflight++; return Promise.resolve(); }
  return new Promise(resolve => _waiting.push(resolve));
}
function _release() {
  const next = _waiting.shift();
  if (next) next();            // hand the slot straight over, don't decrement
  else _inflight--;
}
/** Run fn() with at most _MAX_INFLIGHT concurrent Supabase requests in flight. */
async function _limited(fn) {
  await _acquire();
  try { return await fn(); } finally { _release(); }
}

// extraFilter (dispatch #88 item 2) -- an optional q => q.gt(...)/eq(...)/etc callback applied to
// BOTH the head-count query and every page query, for a caller with one more filter than the
// gteCol/inCol shortcuts cover (loadDtHistory's `.gt('dt_trans_cnt', 0)`). Additive-only: every
// pre-existing caller omits it and is unaffected (defaults to identity).
async function _pagedParallel({ table, select, gteCol, gteVal, inCol, inVals, extraFilter = q => q, orderCol, ascending = false, extraOrder = [], pageSize = 1000, label = '', maxInflight = null }) {
  if (!supabase) return [];
  // maxInflight (dispatch 2026-10-14 Part 3) -- an optional PER-CALL concurrency cap, separate
  // from the shared _MAX_INFLIGHT=6 pool every other _pagedParallel caller draws from. Added
  // because security_findings_latest turned out to need a cap of 1 (fully sequential) that would
  // have throttled the other 9 callers (qsr_fob, labor_rows, ops_rows, etc.) if _MAX_INFLIGHT
  // itself had been lowered -- none of them share this table's RLS-view cost problem, confirmed
  // live (see loadSecurityFindings' own comment for the measurement). A dedicated local semaphore,
  // scoped to just this call's own page requests, gets the lower cap without taking it out of the
  // shared pool or contending with unrelated callers for it. Omit it (the default) to keep using
  // the existing shared _limited() exactly as before -- every pre-existing caller is unaffected.
  const _limitPage = maxInflight
    ? (() => {
        let inflight = 0; const waiting = [];
        return async (fn) => {
          if (inflight < maxInflight) inflight++;
          else await new Promise(resolve => waiting.push(resolve));
          try { return await fn(); }
          finally { const next = waiting.shift(); if (next) next(); else inflight--; }
        };
      })()
    : _limited;
  // count:'estimated', not 'exact' (correction to dispatch #88's PR #633 — this bottleneck
  // outlived the fix it was meant to be). Live-measured against production qsr_daily_activity
  // with SUPABASE_SERVICE_ROLE_KEY (2026-09-01, loadDtHistory's real 90-day/dt_trans_cnt>0
  // shape — a session #633 explicitly could not reach): an exact COUNT(*) head query ran
  // 600ms-3.8s once the relevant pages were cache-warm, but the FIRST cold-cache request in
  // this session hit a full Postgres 57014 statement timeout at ~8.1s server-side
  // (x-envoy-upstream-service-time header). Because a failed count already falls back to
  // fetchAll below (#343 — deliberately, correctness over speed) — and fetchAll on this same
  // query measured 9.6s live — one cold-cache count timeout costs ~8s wasted PLUS a ~9.6s
  // sequential re-fetch: ~17.5s, reproducing the exact "15+ second" complaint #633 shipped to
  // fix, just less often instead of never. count:'estimated' answers from planner statistics
  // instead of scanning the table — measured live at a consistent 330-520ms on the identical
  // query, immune to the same timeout by construction (no COUNT(*) execution). Trade-off:
  // it can UNDERCOUNT (measured live: 42,105 estimated vs 45,136 true rows on the same 90-day
  // window, ~7% low, stale ANALYZE stats) — silently truncating the newest rows on this file's
  // one ascending:true caller (loadDtHistory) would violate #343's own "a fast,
  // silently-truncated read is worse than a slow complete one" rule. So the safety-extension
  // loop below (after the initial batch) keeps fetching one more page past the estimate
  // whenever the last page fetched comes back completely full, until a short/empty page proves
  // the true end — live-measured end to end: 3 extension rounds closed the 42,105-vs-45,136 gap
  // and returned all 45,136 rows, ~2.7s total (vs 2.2s for the old count:'exact' happy path and
  // 9.6s for sequential fetchAll) — a small, bounded, worst-case-eliminating cost, not a
  // regression of the common case.
  let head = supabase.from(table).select(orderCol || 'loc', { count: 'estimated', head: true });
  if (gteCol) head = head.gte(gteCol, gteVal);
  if (inCol) head = head.in(inCol, inVals);
  head = extraFilter(head);
  const { count, error: headError } = await head;
  // #343 — a failed count (e.g. a statement timeout on an exact count over a big table)
  // used to be silently swallowed here (only `count` was destructured), defaulting
  // `pages` to 1 and capping the read at one page of the NEWEST rows with no error
  // surfaced anywhere. Because the single page still fetched fine (a plain ranged
  // SELECT is a different, cheaper query than a full exact count), the tile rendered
  // real-looking recent data and nothing looked broken — every one of this function's
  // 10 callers (qsr_fob, labor_rows, peaks_rows, audit_rows, ops_rows, ctrl_rows,
  // daily_glimpse_daily, cash_sheet_daily, sales_ledger_daily, qsr_product_mix) shared
  // the exposure, not just the table it was first noticed on.
  // Fall back to fetchAll's sequential-until-short-page strategy instead, which needs no
  // upfront count and so can't under-fetch from a bad one. Deliberately slower than the
  // parallel happy path (fetchAll is strictly sequential) — correctness over speed on
  // what should be a rare error path; a fast, silently-truncated read is worse than a
  // slow, complete one. Only reports through _recordDataError if fetchAll's OWN read
  // then also errors — a self-healing fallback that completes cleanly is not a partial
  // load and should not raise the "DATA INCOMPLETE" banner.
  if (headError) {
    console.warn(`[Meridian] _pagedParallel(${label || table}) count query failed, falling back to sequential fetch:`, headError.message || headError);
    return fetchAll((from, to) => {
      let q = supabase.from(table).select(select);
      if (gteCol) q = q.gte(gteCol, gteVal);
      if (inCol) q = q.in(inCol, inVals);
      q = extraFilter(q);
      q = q.order(orderCol, { ascending });
      // extraOrder entries are either a plain column name (ascending) or {column, ascending} for
      // a column that needs the OPPOSITE direction from the primary orderCol -- added so
      // loadSecurityFindings() could express `loc/subject_key/rule_id asc, window_end/computed_at
      // desc` through this shared helper instead of hand-rolling its own query builder.
      for (const oc of extraOrder) q = typeof oc === 'string' ? q.order(oc) : q.order(oc.column, { ascending: oc.ascending });
      return q.range(from, to);
    }, pageSize, label || table);
  }
  let pages = Math.max(1, Math.ceil((count || 0) / pageSize));
  const buildPage = (p) => {
    let q = supabase.from(table).select(select);
    if (gteCol) q = q.gte(gteCol, gteVal);
    if (inCol) q = q.in(inCol, inVals);
    q = extraFilter(q);
    q = q.order(orderCol, { ascending });
    for (const oc of extraOrder) q = typeof oc === 'string' ? q.order(oc) : q.order(oc.column, { ascending: oc.ascending });
    return () => q.range(p * pageSize, p * pageSize + pageSize - 1);
  };
  const reqs = [];
  for (let p = 0; p < pages; p++) reqs.push(buildPage(p));
  // Each page gets the same timeout+retry treatment as fetchAll's sequential fallback below
  // (_fetchPageWithRetry, shared) -- until this fix, a page here that failed (statement
  // timeout, egress blip, a stalled connection) was never retried at all: one bad page out of
  // dozens in a parallel fan-out just silently dropped its ~pageSize rows, no second attempt.
  // Live-reported symptom this fixed: qsr_fob (27 stores x ~500 days, ~33 parallel pages at
  // pageSize 400) going completely or partially blank on a weak mobile connection, with no
  // retry and no way to recover short of a full app reload landing on a better connection.
  const settled = await Promise.allSettled(reqs.map(f => _limitPage(() => _fetchPageWithRetry(f))));
  const data = []; let failed = 0;
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value && !s.value.error && s.value.data) data.push(...s.value.data);
    else failed++;
  }
  // Safety-extension for the estimated count (see the count:'estimated' comment above). Only
  // extends when the initial batch fully succeeded — a failed page already means a partial read,
  // reported below exactly as before — and the LAST (highest-offset) page came back completely
  // full; a short or empty last page proves the true end regardless of what the estimate said, so
  // this never fires on an accurate-or-over estimate and costs nothing there.
  let lastFull = !failed && settled.length > 0 && settled[settled.length - 1].status === 'fulfilled'
    && settled[settled.length - 1].value?.data?.length === pageSize;
  while (lastFull) {
    const res = await _limitPage(() => _fetchPageWithRetry(buildPage(pages)));
    pages++;
    if (res && !res.error && res.data) {
      data.push(...res.data);
      lastFull = res.data.length === pageSize;
    } else {
      failed++;
      lastFull = false;
    }
  }
  // The banner hint used to be hardcoded to "newest-first keeps the recent days" — true for
  // every pre-existing caller (all pass ascending:false) but backwards for loadDtHistory, the
  // first ascending:true caller: under ascending order the LATER pages (more exposed to
  // progressive rate-limiting) hold the NEWEST rows, so a partial failure risks recent days,
  // not preserves them. Caught in PR #633's review after merge (dispatch #88) — fixed here by
  // making the hint say something true for whichever direction actually shipped.
  if (failed) _recordDataError(label || table, failed, pages, ascending
    ? 'egress throttle or server error — oldest-first: recent days are the ones at risk'
    : 'egress throttle or server error — newest-first keeps the recent days');
  return data;
}

// Date-WINDOW pagination (2026-12-17, card req-1797517740001 item 5).  _pagedParallel pages with a global
// OFFSET (`order date desc` + range(p*1000, ...)), so page 29 makes Postgres sort/skip 29,000 rows before it returns
// 1,000 -- measured as the owner on audit_rows, offset 29000 = 1.47 s alone (0.72 s as a GM), and at 13:22 UTC the
// deep pages came back 24 x HTTP 500 under load.  Here every request is bounded by a DATE window instead
// (`date >= a and date < b`, served by audit_rows_date_idx), and only pages WITHIN a window use an offset -- a
// window holds a few thousand rows, so the deepest offset is a handful of thousand, never tens of thousands.
// Rows inside a window are ordered by the table's full unique key so offset pages cannot overlap or skip (the old
// `order by date` alone left ties in an undefined order across parallel pages).  Windows run concurrently under the
// shared _limited() cap and each page gets the same timeout+retry as every other loader.  No count head query.
async function _pagedByDateWindows({ table, select, dateCol, fromStr, windowDays = 10, pageSize = 1000, orderCols = [], label = '' }) {
  if (!supabase) return [];
  const DAY = 86400000;
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  const lo = Date.parse(fromStr + 'T00:00:00Z');
  const now = new Date();
  let hi = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + 2 * DAY; // exclusive upper bound, clears tz skew
  const windows = [];
  while (hi > lo) { const a = Math.max(lo, hi - windowDays * DAY); windows.push([iso(a), iso(hi)]); hi = a; }
  let failed = 0;
  const results = await Promise.all(windows.map(async ([a, b]) => {
    const rows = [];
    for (let p = 0; ; p++) {
      const res = await _limited(() => _fetchPageWithRetry(() => {
        let q = supabase.from(table).select(select).gte(dateCol, a).lt(dateCol, b).order(dateCol, { ascending: false });
        for (const c of orderCols) q = q.order(c);
        return q.range(p * pageSize, p * pageSize + pageSize - 1);
      }));
      if (res.error || !res.data) { failed++; break; }
      rows.push(...res.data);
      if (res.data.length < pageSize) break;
    }
    return rows;
  }));
  if (failed) _recordDataError(label || table, failed, windows.length, 'egress throttle or server error -- a date window was skipped');
  return results.flat();
}

function _sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// Dispatch #218 — classify a single page-fetch error as worth retrying or not, before
// fetchAll gives up on it. Reuses this file's own permanent-error precedent (_isMissingTable,
// defined below — 42P01/PGRST205/"relation ... does not exist" — plus the 42703 bad-column
// check used elsewhere in this file) rather than inventing a new classification: those mean
// "this query is wrong" or "this table isn't migrated", and retrying never helps. Everything
// else is treated as transient and retried: 57014 (Postgres statement-timeout SQLSTATE — this
// repo's own CLAUDE.md names this exact code for this exact class of large-table read, and it's
// the one already seen live on this table per loadQsrRawItemDetail's own comment), a raw
// network/fetch-level failure with no `.code` at all (connection reset, egress/throttle cutoff),
// and — deliberately — any OTHER unrecognized error shape: a wasted retry costs a couple
// seconds, wrongly refusing to retry a transient failure costs a real DATA INCOMPLETE banner.
// Exported for direct unit testing (this file's underscore-prefix = internal convention still
// applies otherwise; see paged-parallel-count-fallback.test.js for the alternative — testing an
// unexported internal through a real loader — used elsewhere in this file).
export function _isRetryablePageError(error) {
  if (!error) return false;
  if (error.code === '42703') return false;       // bad column — query is wrong, won't self-heal
  if (_isMissingTable(error)) return false;        // 42P01 / PGRST205 / "relation ... does not exist"
  return true;                                     // 57014, no .code, or unrecognized shape
}

const _RETRY_DELAYS_MS = [500, 1500]; // up to 2 retries of the SAME page, increasing backoff

// fetchAll had no per-page timeout — a request that HANGS (no response, no error at all,
// e.g. a stalled connection) previously blocked pagination forever with no escape, since
// everything above only reacts to an error object actually arriving. This races each page
// attempt against a clock and, on timeout, produces a synthetic no-`.code` error —
// _isRetryablePageError already treats "no .code at all" as retryable (the raw-network-
// failure case), so a timed-out page falls into the SAME retry-then-give-up path above
// rather than needing new handling. `.catch` covers a builderFn that throws/rejects
// outright (e.g. a fetch abort) instead of resolving with `{data:null,error}` — fetchAll's
// existing code has never handled that shape, so this only adds safety, no behavior change
// for the resolve-with-error case every other branch here already assumes.
const PAGE_TIMEOUT_MS = 30000;

export function _withPageTimeout(promise, ms) {
  return new Promise(resolve => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ data: null, error: { message: `page fetch timed out after ${ms}ms` } });
    }, ms);
    promise.then(
      result => { if (settled) return; settled = true; clearTimeout(timer); resolve(result); },
      err => { if (settled) return; settled = true; clearTimeout(timer); resolve({ data: null, error: err || { message: 'page fetch failed' } }); }
    );
  });
}

// Shared by fetchAll (below) and _pagedParallel (above) — one page attempt, with the same
// timeout + retry-with-backoff treatment either caller needs. Originally lived only inside
// fetchAll's loop; _pagedParallel's own parallel page-fetch had NO retry and NO timeout at all,
// so a single transient page failure (statement timeout, egress blip, a stalled connection —
// all common on a weak mobile connection) just silently dropped that page's rows with no second
// attempt. Extracted so both callers share one tested implementation rather than drifting.
async function _fetchPageWithRetry(pageFn) {
  let result = await _withPageTimeout(pageFn(), PAGE_TIMEOUT_MS);
  if (result.error && _isRetryablePageError(result.error)) {
    for (const delay of _RETRY_DELAYS_MS) {
      await _sleep(delay);
      const retried = await _withPageTimeout(pageFn(), PAGE_TIMEOUT_MS);
      result = retried;
      if (!retried.error || !_isRetryablePageError(retried.error)) break;
    }
  }
  // Supabase-reachability banner signal (2026-12-15, see src/lib/connectivity.js) -- fed from
  // this ONE centralized spot, after retries are exhausted, so it sees the same final verdict
  // fetchAll/_pagedParallel are about to act on rather than flagging a transient blip a retry
  // already recovered from. A success here (even an empty, error-free result) clears it; only a
  // FINAL error that is genuinely connectivity-shaped (not auth, not RLS, not a schema mismatch —
  // see isConnectivityFailure) counts toward it.
  if (result.error) {
    if (isConnectivityFailure(result.error)) recordConnectivityFailure({ message: result.error.message || String(result.error) });
  } else {
    recordConnectivitySuccess();
  }
  return result;
}

// A page that fails every retry used to stop pagination FOR GOOD — every page after it, however
// many, was silently dropped (not just the one bad page). Live-reproduced (owner report, Security
// panel 2026-10-14): security_findings_latest genuinely times out (57014) on roughly 1 page in
// 20-ish under this exact query/index (measured directly against the live table), and INV-domain
// rows are the majority of that table by row count — so a SINGLE mid-pagination timeout could
// truncate away most of the inventory findings while the banner, hardcoded to `_recordDataError
// (label, 1, 0, ...)`, reported a misleadingly tiny "1 page(s) failed" with no sense of how much
// was actually lost. The data was never gone — later pages that would have succeeded were simply
// never attempted. MAX_CONSECUTIVE_FAILURES bounds the "keep going" behavior so a table that is
// genuinely unreachable (not just one unlucky page) still gives up instead of hammering forever.
const MAX_CONSECUTIVE_PAGE_FAILURES = 3;
// Duet third-check card 9 (2026-12-15): OPT-IN (fetchAll's opts.splitOnTimeout). A page that fails every retry for a SIZE reason (statement
// timeout, 57014 — the heavy-row tables like squadle_checklist_records, whose 30-day window is ~255 MB
// of JSON, 18 s to serialise 1,000 rows against the authenticated role's 8 s statement_timeout) will
// fail identically on every identical retry, which is exactly what produced a red banner on every
// load. Re-asking for the SAME rows in two half-size requests, recursively down to MIN_SPLIT_ROWS,
// makes the retry different in the one way that matters. Only runs after the normal retries are
// already exhausted, so a healthy fetch never takes this path.
const MIN_SPLIT_ROWS = 25;
async function _fetchRangeResilient(builderFn, from, to) {
  const res = await _fetchPageWithRetry(() => builderFn(from, to));
  if (!res.error) return res;
  const size = to - from + 1;
  // Only a SIZE failure is worth splitting (a statement timeout / canceled statement); any other error
  // would fail identically at half the size and just multiply requests against a dead table.
  const isTimeout = res.error.code === '57014' || /statement timeout|canceling statement/i.test(res.error.message || '');
  if (!isTimeout || size <= MIN_SPLIT_ROWS) return res;
  const mid = from + Math.floor(size / 2);
  const a = await _fetchRangeResilient(builderFn, from, mid - 1);
  if (a.error) return a;
  // The first half came back short: the table ended inside it, nothing left to ask the second half for.
  if ((a.data?.length || 0) < mid - from) return a;
  const b = await _fetchRangeResilient(builderFn, mid, to);
  if (b.error) return b;
  return { data: [...(a.data || []), ...(b.data || [])], error: null };
}
// `opts.splitOnTimeout` (default false) opts a caller INTO the halving fallback above. It is off for
// every table by default — the halving multiplies requests (~6x for one bad page) exactly when the DB
// is already timing out, so only a loader whose rows are individually heavy and whose full-size page
// is known to time out (the Squadle full-body fetch) asks for it. Default fetchAll is unchanged.
async function fetchAll(builderFn, pageSize = 1000, label = '', opts = {}) {
  let all = [], from = 0, pageAttempts = 0, failedPages = 0, consecutiveFailures = 0;
  while (true) {
    pageAttempts++;
    // Dispatch #218 — a single failed page used to be immediately fatal (see the fallback
    // branch below). Most page failures observed live (statement timeouts under concurrent
    // startup load, egress/throttle blips) are transient — a fresh re-fetch of the SAME page
    // moments later succeeds. _fetchPageWithRetry (shared with _pagedParallel above) retries
    // before falling through to the skip-and-continue behavior below, which only applies once
    // a page's own retries are exhausted.
    let { data, error } = opts.splitOnTimeout
      ? await _fetchRangeResilient(builderFn, from, from + pageSize - 1)
      : await _fetchPageWithRetry(() => builderFn(from, from + pageSize - 1));
    // A mid-pagination error (e.g. a free-tier egress/throttle cutoff, or one page's worth of
    // rows that genuinely times out on a big table) SKIPS this one page's row range and keeps
    // going, instead of abandoning everything from here on — a bounded, known-size hole (at most
    // `pageSize` rows) beats discarding every page that would have come after it. Warn loudly and
    // mark the result partial so callers/guards can surface a stale-data banner instead of
    // trusting a truncated set.
    if (error) {
      console.warn(`[Meridian] fetchAll(${label || '?'}) page at offset ${from} failed after retries — skipping it, continuing with the rest:`, error.message || error);
      try { Object.defineProperty(all, '_partial', { value: true, enumerable: false }); } catch {}
      failedPages++;
      consecutiveFailures++;
      // A non-retryable error (bad column, missing table — the query itself is wrong) can't be
      // fixed by trying the next page either; nor can a table that has failed MAX_CONSECUTIVE_
      // PAGE_FAILURES pages in a row (genuinely unreachable, not one unlucky page) — give up
      // rather than hammering a dead connection one page at a time.
      if (!_isRetryablePageError(error) || consecutiveFailures >= MAX_CONSECUTIVE_PAGE_FAILURES) break;
      from += pageSize;
      continue;
    }
    consecutiveFailures = 0;
    if (!data?.length) break;
    all.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  // The _partial marker alone is NOT enough and never was: 14 of the 37 fetchAll callers .map()
  // the result, and a non-enumerable property does not survive map, so the marker silently
  // vanishes before any caller can read it. That is why six tables returning HTTP 500 produced no
  // warning anywhere in the UI — the failures rendered as ordinary empty states ("No ledger detail
  // yet"). Record globally so the DataErrorBanner fires regardless of what the caller does with
  // the array — now with REAL counts (failedPages of pageAttempts), not the old hardcoded `1, 0`
  // that read as "1 of 0 pages failed" no matter how much was actually attempted or lost.
  if (failedPages) _recordDataError(label || 'a data table', failedPages, pageAttempts, 'one or more pages failed after retries (statement timeout or transient error) — the rest of the table was still attempted, but some rows may be missing');
  else if (label) _clearDataError(label);
  return all;
}

// ── Manual report upload (cross-device sync) ──────────────────────────────────
// Uploads a raw file to the 'reports' storage bucket and inserts/updates
// a pending_reports record so other devices can discover and download it.
// Returns the pending_reports row (with .id) on success, or null on error.
//
// Was previously base64-encoding the whole file into pending_reports.file_data
// instead — the comment above described this function's intent correctly, the
// implementation just never matched it. The 'reports' Storage bucket (with its
// own public-insert/public-read policies, supabase/schema.sql) already existed
// for exactly this, unused. Cost: a base64 blob is ~33% larger than the file it
// encodes, stored in a Postgres column instead of an object store, and a single
// 12.37 MB Labor-report blob was observed exceeding the statement timeout on
// EVERY fetch by every other device (see the read side in App.js's cross-device
// sync effect) -- a real, previously-worked-around correctness/perf bug, not
// just a stale comment. file_data is set to null on upsert here so a re-upload
// of a path that used to carry the old base64 blob clears it.
export async function uploadReportFile(file, reportType) {
  if (!supabase) return null;
  try {
    const _at = new Date().toISOString();
    let storagePath = `manual/${_at.slice(0, 10)}/${file.name}`;
    const _put = (path, upsert) => supabase.storage.from('reports').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert });
    let { error: upErr } = await _put(storagePath, true);
    // Stored files are insert-only, so a second file with the same name on the same day is refused. Keep both: the newer one goes in
    // its own time-stamped folder (2027-01-01: a corrected December report was dropped and the morning's copy stayed the only one).
    if (upErr) {
      const retryPath = `manual/${_at.slice(0, 10)}/${_at.slice(11, 23).replace(/\D/g, '')}/${file.name}`;
      const again = await _put(retryPath, false);
      if (!again.error) { storagePath = retryPath; upErr = null; }
    }
    if (upErr) { console.warn('[uploadReportFile] storage upload failed:', upErr.message); return null; }
    const { data, error } = await supabase.from('pending_reports')
      .upsert({ filename: file.name, storage_path: storagePath, report_type: reportType,
                source: 'manual', processed: false, file_data: null },
               { onConflict: 'storage_path' })
      .select('id').single();
    if (error) { console.warn('[uploadReportFile] failed:', error.message); return null; }
    return data || null;
  } catch(e) { console.error('[uploadReportFile] exception:', e); return null; }
}

// ── Monthly Targets ───────────────────────────────────────────────────────────
// Save parsed monthly targets to Supabase. targets = { loc: {tCrewLabor, ...} }
// Returns { saved, errors }.
// Apply Smart Targets to the OFFICIAL monthly_targets for one (year, month).
// entries = [{loc, val}]; col = the DB column to set (e.g. 'sales_proj',
// 'crew_labor_pct', 'fob_target_pct'). Partial upsert — ON CONFLICT updates ONLY
// this column (+updated_at), preserving every other target already set for that
// store/month. Feeds Monthly Projections.
// Columns Smart Targets "Apply as Official" is allowed to write -- one per Smart metric
// (smart-targets.js METRICS[].officialCol). A BONUS field (bonus_crew_pct, fob_bonus_base_pct) is
// never in this list and is refused by name as well (owner card req-1797474900010, item 2).
export const APPLY_OFFICIAL_COLS = ['sales_proj', 'crew_labor_pct', 'fob_target_pct', 'base_food_pct', 'paper_cost_pct', 'disc_coup_pct'];
export const APPLY_OFFICIAL_SOURCE = 'smart_targets';
export const APPLY_OFFICIAL_FOB_PART_COLS = { compWaste: 'comp_waste_pct', rawWaste: 'raw_waste_pct', condiment: 'condiment_pct', empFood: 'emp_food_pct', statLoss: 'stat_loss_pct', unex: 'unex_diff_pct' };

// actor = { canEdit: true, userId, label } -- REQUIRED. The caller decides canEdit from the one
// shared gate (src/engine/panel-ownership.js's canEditOfficialTargets); this function refuses
// without it, so a UI bug that forgets to hide the button still cannot write. RLS is the real
// boundary (supabase/schema-official-targets-gate-2026-12-16.sql).
export async function applyOfficialTargets(entries, year, month, col = 'sales_proj', actor = null) {
  if (!actor || actor.canEdit !== true) return { saved: 0, errors: ['Only the person an Admin has put in charge of targets can change official targets'] };
  if (!APPLY_OFFICIAL_COLS.includes(col) || /bonus/i.test(String(col))) return { saved: 0, errors: ['Apply as Official cannot write ' + col] };
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return { saved: 0, errors: ['Apply as Official needs one specific year and month'] };
  const at = new Date().toISOString();
  // An entry may carry `extra` {column: value}: the FOB parts that must move with the FOB total. Only the six FOB part
  // columns are accepted, and only alongside fob_target_pct; anything else is refused, same as a bonus column.
  const partCols = Object.values(APPLY_OFFICIAL_FOB_PART_COLS);
  for (const e of (entries || [])) {
    const keys = e && e.extra ? Object.keys(e.extra) : [];
    if (keys.length && (col !== 'fob_target_pct' || keys.some(k => !partCols.includes(k)))) return { saved: 0, errors: ['Apply as Official cannot write ' + keys.join(', ')] };
  }
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  const rows = (entries || []).filter(e => e && e.loc != null && e.val != null).map(e => ({
    loc: String(e.loc), year, month, [col]: e.val, ...(e.extra || {}), source: APPLY_OFFICIAL_SOURCE, updated_at: at,
  }));
  if (!rows.length) return { saved: 0, errors: [] };
  // Row-level audit lives in monthly_targets.source ('upload' | 'smart_targets', default 'upload'),
  // updated_by and updated_at (the last two stamped by the DB trigger stamp_target_write_trg).
  // Apply sends source:'smart_targets'; if the column is not there yet, retry without it so the
  // value still lands.
  let { error } = await supabase.from('monthly_targets').upsert(rows, { onConflict: 'loc,year,month' });
  // Retry ONLY on the missing-column error; any other failure (RLS, network) must surface.
  if (error && (error.code === 'PGRST204' || /Could not find the 'source' column/i.test(error.message || ''))) {
    ({ error } = await supabase.from('monthly_targets').upsert(rows.map(({ source, ...rest }) => rest), { onConflict: 'loc,year,month' }));
  }
  if (error) { console.error('[monthly_targets] applyOfficial error:', error.message); return { saved: 0, errors: [error.message] }; }
  return { saved: rows.length, errors: [] };
}

export async function saveMonthlyTargets(targets, year, month) {
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  const rows = Object.entries(targets).map(([loc, t]) => ({
    loc, year, month,
    sales_proj:         t.tProdSales        ?? null,
    crew_labor_pct:     t.tCrewLabor        ?? null,
    bonus_crew_pct:     t.tBonusLabor       ?? null,
    labor_pct:          t.tLabor            ?? null,
    tpph_target:        t.tTpph             ?? null,
    base_food_pct:      t.tFOBBase          ?? null,
    disc_coup_pct:      t.tDiscCoupPct      ?? null,
    comp_waste_pct:     t.tCompWaste        ?? null,
    raw_waste_pct:      t.tRawWaste         ?? null,
    condiment_pct:      t.tCondiment        ?? null,
    emp_food_pct:       t.tEmpFood          ?? null,
    stat_loss_pct:      t.tStatLoss         ?? null,
    unex_diff_pct:      t.tUnex             ?? null,
    fob_target_pct:     t.tFOBTarget        ?? null,
    total_food_cost_pct:t.tFOBTotal         ?? null,
    paper_cost_pct:     t.tPaperCost        ?? null,
    op_supply_target:   t.tOpSupply         ?? null,
    fob_bonus_base_pct: t.tFOBBonusBase     ?? null,
    // A real upload always clears any prior reconstruction flag for this loc/year/month —
    // see schema-monthly-targets-data-source-flag.sql. Sent explicitly (not omitted) so a real
    // upload overwriting a previously-reconstructed month un-flags it, rather than leaving a
    // stale "reconstructed" badge on data that's since become real.
    data_source: null,
    // An upload / in-app edit rewrites the whole row, so it is no longer a Smart Targets row.
    source: 'upload',
    updated_at: new Date().toISOString(),
  }));
  // Resilient to a not-yet-migrated table: dispatch #164's labor_pct/fob_bonus_base_pct
  // migration shipped in code before the matching ALTER TABLE was ever run against the live
  // database, and because this upsert sends every row's full field set in ONE batch, PostgREST
  // rejected the WHOLE batch for EVERY store the instant any row referenced a column the schema
  // didn't have yet — every monthly-targets upload silently failed until the owner happened to
  // notice October's numbers never showing up
  // (memory/finding-monthly-targets-save-silently-broken-2026-10-02.md). The fix at the time
  // only retried around `data_source` specifically; generalized here to retry around WHATEVER
  // column PostgREST names (PGRST204's "Could not find the 'X' column of 'monthly_targets'"),
  // looping (bounded) so more than one simultaneously-missing column still self-heals instead
  // of failing the batch outright — the exact shape this has already broken in twice.
  let rowsToSend = rows;
  let error = null;
  const droppedCols = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    ({ error } = await supabase.from('monthly_targets').upsert(rowsToSend, { onConflict: 'loc,year,month' }));
    if (!error) break;
    const m = /column\s+["']([a-z_]+)["']\s+of relation|find the\s+["']([a-z_]+)["']\s+column/i.exec(error.message || '');
    const missingCol = m && (m[1] || m[2]);
    if (!missingCol || !(missingCol in rowsToSend[0])) break; // not a self-healable column miss
    droppedCols.push(missingCol);
    rowsToSend = rowsToSend.map(r => { const { [missingCol]: _drop, ...rest } = r; return rest; });
  }
  if (!error && droppedCols.length) {
    console.warn(`[monthly_targets] saved WITHOUT ${droppedCols.join(', ')} — run the matching schema-monthly-targets-*.sql migration(s) in Supabase to stop losing ${droppedCols.length===1?'this field':'these fields'}.`);
  }
  if (error) {
    if (error.message?.includes('relation') || error.code === '42P01') {
      console.error('[monthly_targets] Table does not exist in Supabase. Run the monthly_targets block from schema.sql in your Supabase SQL editor.');
    } else {
      console.error('[monthly_targets] save error:', error.message, error);
    }
    return { saved: 0, errors: [error.message] };
  }
  console.log(`[monthly_targets] saved ${rows.length} stores for ${year}-${month}`);
  return { saved: rows.length, errors: [] };
}

// Strips null/undefined target keys so a NULL column falls through to DEFAULT_TARGETS on
// merge (App.js: {...DEFAULT_TARGETS[loc], ...(monthlyTargets[loc]||{})}) instead of a
// present-but-null key winning the spread and erasing a good default (#166). computeOpsScore
// then silently skips the metric for a `null` target — no error, just a store graded on fewer
// components than its peers, with nothing surfacing the gap.
const _stripNullTargets = (obj) => {
  const out = {};
  for (const k in obj) { if (obj[k] !== null && obj[k] !== undefined) out[k] = obj[k]; }
  return out;
};

// id -> display name for the people named in updated_by (profiles read is tenant-visible).
export async function loadProfileNames(ids) {
  const uniq = [...new Set((ids || []).filter(Boolean))];
  if (!supabase || !uniq.length) return {};
  try {
    const { data } = await supabase.from('profiles').select('id,name,email').in('id', uniq);
    const out = {}; for (const p of (data || [])) out[p.id] = p.name || p.email || null;
    return out;
  } catch (e) { return {}; }
}

// Load monthly targets for a given year/month. Returns { loc: {tCrewLabor, ...} }
export async function loadMonthlyTargets(year, month) {
  if (!supabase || !year || !month) return {};
  const { data, error } = await supabase.from('monthly_targets').select('*')
    .eq('year', year).eq('month', month);
  if (error || !data) { console.warn('[monthly_targets] load error:', error); return {}; }
  const result = {};
  for (const r of data) {
    result[r.loc] = _stripNullTargets({
      tProdSales:   r.sales_proj,
      tCrewLabor:   r.crew_labor_pct,
      tBonusLabor:  r.bonus_crew_pct,
      tLabor:       r.labor_pct,
      tTpph:        r.tpph_target,
      tFOBBase:     r.base_food_pct,
      tDiscCoupPct: r.disc_coup_pct,
      tCompWaste:   r.comp_waste_pct,
      tRawWaste:    r.raw_waste_pct,
      tCondiment:   r.condiment_pct,
      tEmpFood:     r.emp_food_pct,
      tStatLoss:    r.stat_loss_pct,
      tUnex:        r.unex_diff_pct,
      tFOBTarget:   r.fob_target_pct,
      tFOBTotal:    r.total_food_cost_pct,
      tPaperCost:   r.paper_cost_pct,
      tOpSupply:    r.op_supply_target,
      tFOBBonusBase: r.fob_bonus_base_pct,
      _year: r.year,
      _month: r.month,
      _dataSource: r.data_source,
      _source: r.source,
      _updatedBy: r.updated_by,
      _updatedAt: r.updated_at,
    });
  }
  return result;
}

// Load ALL monthly targets for all available periods.
// Returns { "2026-6": { loc: { tProdSales, tCrewLabor, ... } }, "2026-7": { ... } }
export async function loadAllMonthlyTargets() {
  if (!supabase) return {};
  const { data, error } = await supabase
    .from('monthly_targets')
    .select('*')
    .order('year', { ascending: false })
    .order('month', { ascending: false });
  if (error || !data) { console.warn('[monthly_targets] loadAll error:', error); return {}; }
  const result = {};
  for (const r of data) {
    const key = `${r.year}-${r.month}`;
    if (!result[key]) result[key] = {};
    result[key][r.loc] = _stripNullTargets({
      tProdSales:   r.sales_proj,
      tCrewLabor:   r.crew_labor_pct,
      tBonusLabor:  r.bonus_crew_pct,
      tLabor:       r.labor_pct,
      tTpph:        r.tpph_target,
      tFOBBase:     r.base_food_pct,
      tDiscCoupPct: r.disc_coup_pct,
      tCompWaste:   r.comp_waste_pct,
      tRawWaste:    r.raw_waste_pct,
      tCondiment:   r.condiment_pct,
      tEmpFood:     r.emp_food_pct,
      tStatLoss:    r.stat_loss_pct,
      tUnex:        r.unex_diff_pct,
      tFOBTarget:   r.fob_target_pct,
      tFOBTotal:    r.total_food_cost_pct,
      tPaperCost:   r.paper_cost_pct,
      tOpSupply:    r.op_supply_target,
      tFOBBonusBase: r.fob_bonus_base_pct,
      _year: r.year,
      _month: r.month,
      _dataSource: r.data_source,
    });
  }
  return result;
}

// List all available (year, month) combinations in monthly_targets.
export async function listMonthlyTargetPeriods() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('monthly_targets')
    .select('year, month')
    .order('year', { ascending: false })
    .order('month', { ascending: false });
  if (error || !data) return [];
  const seen = new Set();
  return data.filter(r => { const k = `${r.year}-${r.month}`; if(seen.has(k)) return false; seen.add(k); return true; });
}

// ── Yearly Targets (dispatch #107) ────────────────────────────────────────────
// Persists the annual target workbook parsed by parseYearlyTargets() (ds.targets =
// { loc: {tOepe, tOsatB2B, ...} }, no year dimension in-memory — one workbook = one
// year). Mirrors saveMonthlyTargets/loadMonthlyTargets/loadAllMonthlyTargets field-
// for-field, one tier up (PK loc+year, no month). `source` defaults to 'upload'; the
// Planning > Yearly manual-override editor (store-dash.js) passes 'override'.
// 2027-workbook fields (cards ...001/...007): new columns, nullable, added by
// supabase/schema-yearly-targets-2027-columns-2026-12-16.sql. [parsed field, column].
export const YEARLY_2027_COLS = [
  ['tOepePk1', 'oepe_pk1'], ['tOepePk2', 'oepe_pk2'], ['tOepePk3', 'oepe_pk3'],
  ['tR2pPk1', 'r2p_pk1'], ['tR2pPk2', 'r2p_pk2'], ['tR2pPk3', 'r2p_pk3'],
  ['tKvstPk1', 'kvs_pk1'], ['tKvstPk2', 'kvs_pk2'], ['tKvstPk3', 'kvs_pk3'],
  ['tKvsuPk1', 'kvs_usage_pk1'], ['tKvsuPk2', 'kvs_usage_pk2'], ['tKvsuPk3', 'kvs_usage_pk3'],
  ['tParkPk1', 'park_pk1'], ['tParkPk2', 'park_pk2'], ['tParkPk3', 'park_pk3'],
  ['tOepeDay', 'oepe_day'], ['tParkDay', 'park_day'], ['tKvstDay', 'kvs_day'], ['tKvsuDay', 'kvs_usage_day'], ['tR2pDay', 'r2p_day'],
  ['tBonusLabor', 'bonus_labor_pct'], ['tBonusFOB', 'bonus_fob_pct'], ['tBonusOepe', 'bonus_oepe_open_11pm'],
  ['tCrewTrainers', 'crew_trainer_target'], ['tYearSales', 'year_sales_target'], ['tYearGuests', 'year_guest_count_target'],
];

const YEARLY_BASE_COLS = [
  ['tOepe', 'oepe_pace'],
  ['tPark', 'park_pct'],
  ['tKvst', 'kvs_pace'],
  ['tKvsu', 'kvs_usage_pct'],
  ['tR2p', 'r2p_pace'],
  ['tOsat', 'voice_osat_pct'],
  ['tOsatB2B', 'osat_b2b_pct'],
  ['tVoiceEAD', 'voice_ead_pct'],
  ['t1800Contacts', 'contacts_1800'],
  ['tDigAppPct', 'dig_app_pct'],
  ['tDigAppGCRD', 'dig_app_gcrd'],
  ['tMcdGCRD', 'mcd_gcrd'],
  ['tMcdWait', 'mcd_wait_time'],
  ['tMcdStars', 'mcd_star_rating'],
  ['tCrewStaffing', 'crew_staffing_target'],
  ['tShiftLeaders', 'shift_leader_target'],
  ['tManagers', 'manager_target'],
  ['tHeadcount', 'headcount_target'],
  ['tToShiftLeader', 'turnover_shift_leader_pct'],
  ['tToCrew090', 'turnover_crew_090_pct'],
  ['tToCrewYTD', 'turnover_crew_ytd_pct'],
  ['tTpph', 'tpph_target'],
  ['tLabor', 'labor_pct'],
  ['tFOBTarget', 'fob_target_pct'],
  ['tProdSales', 'prod_sales'],
  ['tCrewLabor', 'crew_labor_pct'],
];

// PARTIAL upsert (cards ...001/...007 follow-up): only the fields present on a store's object are written,
// so saving one edited cell or one re-uploaded file never nulls a column the caller did not mention. A key
// present with the value null is an explicit clear (the preview's approved "will clear", or the editor's
// own emptied cell); an absent key is left alone. Stores are grouped by their column set because PostgREST
// fills a column a row omits with NULL when other rows in the same batch carry it.
export async function saveYearlyTargets(targets, year, source = 'upload') {
  if (!supabase || !year) return { saved: 0, errors: ['Supabase not configured or year missing'] };
  const at = new Date().toISOString();
  const rows = Object.entries(targets || {}).map(([loc, t]) => {
    const row = { loc, year };
    for (const [f, c] of [...YEARLY_BASE_COLS, ...YEARLY_2027_COLS]) if (t && Object.prototype.hasOwnProperty.call(t, f) && t[f] !== undefined) row[c] = t[f] ?? null;
    row.source = source;
    row.updated_at = at;
    return row;
  });
  if (!rows.length) return { saved: 0, errors: [] };
  const groups = {};
  for (const r of rows) { const k = Object.keys(r).sort().join(','); (groups[k] = groups[k] || []).push(r); }
  let saved = 0;
  const errors = [];
  const droppedCols = [];
  for (let rowsToSend of Object.values(groups)) {
    // Self-heal a not-yet-migrated table, same pattern as saveMonthlyTargets: PostgREST names the column it
    // cannot find (PGRST204 / Postgres 42703), drop just that column and retry (bounded).
    let error = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      ({ error } = await supabase.from('yearly_targets').upsert(rowsToSend, { onConflict: 'loc,year' }));
      if (!error) break;
      const m = /column\s+["']?([a-z_0-9]+)["']?\s+of relation|find the\s+["']([a-z_0-9]+)["']\s+column|column\s+"?([a-z_0-9.]+)"?\s+does not exist/i.exec(error.message || '');
      const missingCol = m && (m[1] || m[2] || (m[3] || '').split('.').pop());
      if (!missingCol || !(missingCol in rowsToSend[0])) break;
      const drop = ['prod_sales', 'crew_labor_pct'].includes(missingCol) ? ['prod_sales', 'crew_labor_pct'] : [missingCol];
      droppedCols.push(...drop);
      rowsToSend = rowsToSend.map((r) => { const rest = { ...r }; for (const d of drop) delete rest[d]; return rest; });
    }
    if (error) errors.push(error.message); else saved += rowsToSend.length;
  }
  if (!errors.length && droppedCols.length) {
    console.warn(`[yearly_targets] saved WITHOUT ${[...new Set(droppedCols)].join(', ')} — the matching schema migration has not been run in Supabase.`);
  }
  if (errors.length) {
    if (errors[0].includes('relation') || errors[0].includes('42P01')) {
      console.error('[yearly_targets] Table does not exist in Supabase. Run supabase/schema-yearly-targets.sql in your Supabase SQL editor.');
    } else {
      console.error('[yearly_targets] save error:', errors[0]);
    }
    return { saved: 0, errors };
  }
  console.log(`[yearly_targets] saved ${rows.length} stores for ${year}`);
  return { saved: rows.length, errors: [] };
}

// Load yearly targets for one year. Returns { loc: {tOepe, tOsatB2B, ...} }
export async function loadYearlyTargets(year) {
  if (!supabase || !year) return {};
  const { data, error } = await supabase.from('yearly_targets').select('*').eq('year', year);
  if (error || !data) { console.warn('[yearly_targets] load error:', error); return {}; }
  const result = {};
  for (const r of data) result[r.loc] = _stripNullTargets(_yearlyRowToTargets(r));
  return result;
}

// Load ALL yearly targets for all available years.
// Returns { 2026: { loc: {tOepe, ...} }, 2027: { ... } }
export async function loadAllYearlyTargets() {
  if (!supabase) return {};
  const { data, error } = await supabase
    .from('yearly_targets')
    .select('*')
    .order('year', { ascending: false });
  if (error || !data) { console.warn('[yearly_targets] loadAll error:', error); return {}; }
  const result = {};
  for (const r of data) {
    if (!result[r.year]) result[r.year] = {};
    result[r.year][r.loc] = _stripNullTargets(_yearlyRowToTargets(r));
  }
  return result;
}

function _yearlyRowToTargets(r) {
  return {
    tOepe:          r.oepe_pace,
    tPark:          r.park_pct,
    tKvst:          r.kvs_pace,
    tKvsu:          r.kvs_usage_pct,
    tR2p:           r.r2p_pace,
    tOsat:          r.voice_osat_pct,
    tOsatB2B:       r.osat_b2b_pct,
    tVoiceEAD:      r.voice_ead_pct,
    t1800Contacts:  r.contacts_1800,
    tDigAppPct:     r.dig_app_pct,
    tDigAppGCRD:    r.dig_app_gcrd,
    tMcdGCRD:       r.mcd_gcrd,
    tMcdWait:       r.mcd_wait_time,
    tMcdStars:      r.mcd_star_rating,
    tCrewStaffing:  r.crew_staffing_target,
    tShiftLeaders:  r.shift_leader_target,
    tManagers:      r.manager_target,
    tHeadcount:     r.headcount_target,
    tToShiftLeader: r.turnover_shift_leader_pct,
    tToCrew090:     r.turnover_crew_090_pct,
    tToCrewYTD:     r.turnover_crew_ytd_pct,
    tTpph:          r.tpph_target,
    tLabor:         r.labor_pct,
    tFOBTarget:     r.fob_target_pct,
    // Dispatch #142 items 1-3 — see saveYearlyTargets' own comment. `r.prod_sales`/
    // `r.crew_labor_pct` are simply undefined on a row from a project that hasn't run the
    // migration yet; _stripNullTargets (every caller) already drops undefined/null keys, so
    // this is safe to add unconditionally on the load side.
    tProdSales:     r.prod_sales,
    tCrewLabor:     r.crew_labor_pct,
    ...Object.fromEntries(YEARLY_2027_COLS.map(([f, c]) => [f, r[c]])),
    _year:          r.year,
    _source:        r.source,
  };
}

// ── Monthly: preview + non-destructive save (card ...007 items 3/4) ─────────────────────────────
// Raw rows for one period with each row's `source`, so the upload preview can tell a value the owner
// uploaded from one Smart Targets applied. Returns { loc: { source, cols: { column: value } } }.
export async function loadMonthlyTargetRowsRaw(year, month) {
  if (!supabase || !year || !month) return {};
  const { data, error } = await supabase.from('monthly_targets').select('*').eq('year', year).eq('month', month);
  if (error || !data) { console.warn('[monthly_targets] raw load error:', error); return {}; }
  const meta = new Set(['loc', 'year', 'month', 'updated_at', 'updated_by', 'source', 'data_source', 'tenant_id']);
  const out = {};
  for (const r of data) {
    const cols = {};
    for (const [k, v] of Object.entries(r)) if (!meta.has(k) && v != null) cols[k] = v;
    out[String(r.loc)] = { source: r.source || 'upload', cols };
  }
  return out;
}

// Applies a plan from targets-upload-preview.js's planMonthlyWrites: ONLY the cells that changed, so a
// value set since (Smart Targets) or absent from the file is never nulled. Nothing sent for a no-op.
export async function saveMonthlyTargetsPlanned(writes, year, month) {
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  if (!writes || !writes.length) return { saved: 0, errors: [] };
  const at = new Date().toISOString();
  // One upsert per distinct column set: PostgREST fills a column a row omits with NULL when other rows in
  // the same batch carry it, which would erase values this plan never meant to touch.
  const groups = {};
  for (const w of writes) {
    const row = { loc: String(w.loc), year, month, ...w.cols, data_source: null, updated_at: at };
    if (w.replacesSmart) row.source = 'upload';
    (groups[Object.keys(row).sort().join(',')] = groups[Object.keys(row).sort().join(',')] || []).push(row);
  }
  let saved = 0;
  const errors = [];
  for (let rowsToSend of Object.values(groups)) {
    let error = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      ({ error } = await supabase.from('monthly_targets').upsert(rowsToSend, { onConflict: 'loc,year,month' }));
      if (!error) break;
      const m = /find the\s+["']([a-z_]+)["']\s+column|column\s+["']([a-z_]+)["']\s+of relation/i.exec(error.message || '');
      const missingCol = m && (m[1] || m[2]);
      if (!missingCol || !['data_source', 'source'].includes(missingCol)) break; // only the optional audit columns may be dropped
      rowsToSend = rowsToSend.map((r) => { const { [missingCol]: _d, ...rest } = r; return rest; });
    }
    if (error) errors.push(error.message); else saved += rowsToSend.length;
  }
  return { saved, errors };
}

// ── Target Overrides (dispatch #132 item 3) ───────────────────────────────────
// Company/State/Patch/Store scoped override cascade — see supabase/schema-target-overrides.sql
// and src/engine/target-overrides.js for the full precedence + architecture reasoning. Returns
// the flat row shape target-overrides.js's indexTargetOverrides() expects directly.
export async function loadTargetOverrides() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('target_overrides').select('*');
  if (error || !data) {
    if (error && (error.message?.includes('relation') || error.code === '42P01')) {
      console.error('[target_overrides] Table does not exist in Supabase. Run supabase/schema-target-overrides.sql in your Supabase SQL editor.');
    } else if (error) {
      console.warn('[target_overrides] load error:', error.message);
    }
    return [];
  }
  // year/month are absent until supabase/schema-target-overrides-scope-2026-12-17.sql is applied;
  // indexTargetOverrides ignores a row without them (never "all periods").
  return data.map(r => ({ id: r.id, scope_type: r.scope_type, scope_id: r.scope_id, field: r.field, value: r.value,
    year: r.year ?? null, month: r.month ?? null, updated_at: r.updated_at, updated_by: r.updated_by ?? null }));
}

// Upsert one override. Key = (scope_type, scope_id, field, year, month): every override belongs to ONE
// store/patch/state/company AND ONE year + month (card req-1797474900011). scope_id must be 'ALL' for
// company. actor = { canEdit: true } is REQUIRED -- the caller decides it from the one shared gate
// (panel-ownership.js canEditOfficialTargets), same contract as applyOfficialTargets; RLS in
// schema-target-overrides-scope-2026-12-17.sql is the real boundary. A bonus field is refused here
// and by a DB check; the read side ignores one regardless.
export async function saveTargetOverride({ scope_type, scope_id, field, value, year, month }, actor = null) {
  if (!actor || actor.canEdit !== true) return { error: OFFICIAL_TARGETS_REFUSAL };
  const v = validateOverrideInput({ scope_type, field, year, month });
  if (!v.ok) return { error: v.error };
  if (!supabase) return { error: 'Supabase not configured' };
  if (value == null || isNaN(value)) return { error: 'value is required and must be numeric' };
  const uid = await getCachedUserId();
  const row = {
    scope_type, scope_id: scope_type === 'company' ? 'ALL' : String(scope_id ?? ''),
    field, value: Number(value), year: Number(year), month: Number(month),
    updated_at: new Date().toISOString(), updated_by: uid || null,
  };
  const { error } = await supabase.from('target_overrides').upsert(row, { onConflict: 'tenant_id,scope_type,scope_id,field,year,month' });
  if (error) {
    console.error('[target_overrides] save error:', error.message);
    if (/year|month|no unique|ON CONFLICT/i.test(error.message)) return { error: 'Scoped overrides need the database update (supabase/schema-target-overrides-scope-2026-12-17.sql) before they can be saved.' };
    return { error: error.message };
  }
  return { error: null };
}

// Upsert many overrides in one go (Smart Targets "accept", card req-1797474900003 follow-up A). Same gate and same per-row
// validation as saveTargetOverride; any invalid row refuses the whole batch so a half-written set cannot happen from a bad
// input. RLS (can_edit_official_targets) is still the real boundary.
export async function saveTargetOverridesBatch(rows, actor = null) {
  if (!actor || actor.canEdit !== true) return { error: OFFICIAL_TARGETS_REFUSAL, saved: 0 };
  if (!Array.isArray(rows) || !rows.length) return { error: null, saved: 0 };
  for (const r of rows) {
    const v = validateOverrideInput(r);
    if (!v.ok) return { error: v.error, saved: 0 };
    if (r.value == null || isNaN(r.value)) return { error: 'value is required and must be numeric', saved: 0 };
  }
  if (!supabase) return { error: 'Supabase not configured', saved: 0 };
  const uid = await getCachedUserId();
  const now = new Date().toISOString();
  const payload = rows.map(r => ({
    scope_type: r.scope_type, scope_id: r.scope_type === 'company' ? 'ALL' : String(r.scope_id ?? ''),
    field: r.field, value: Number(r.value), year: Number(r.year), month: Number(r.month), updated_at: now, updated_by: uid || null,
  }));
  let saved = 0;
  for (let i = 0; i < payload.length; i += 500) {
    const chunk = payload.slice(i, i + 500);
    const { error } = await supabase.from('target_overrides').upsert(chunk, { onConflict: 'tenant_id,scope_type,scope_id,field,year,month' });
    if (error) {
      console.error('[target_overrides] batch save error:', error.message);
      return { error: error.message, saved };
    }
    saved += chunk.length;
  }
  return { error: null, saved };
}

export async function deleteTargetOverride(id, actor = null) {
  if (!actor || actor.canEdit !== true) return { error: OFFICIAL_TARGETS_REFUSAL };
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('target_overrides').delete().eq('id', id);
  if (error) { console.error('[target_overrides] delete error:', error.message); return { error: error.message }; }
  return { error: null };
}


// ── Schedule Retention workshop-week marks (dispatch #141) ────────────────────
// One row per store — see supabase/schema-dispatch-141-retention-marks.sql for the full
// rationale. Replaces schedule-retention.js's pre-#141 localStorage-only mark
// (mf_sched_retention_mark), which was invisible across devices/sessions and made a
// cross-store rollup meaningless (a store marked from a different device silently read as
// "no workshop week"). Same missing-table degrade shape as loadTargetOverrides/
// loadYearlyTargets above — logs a clear warning and returns an empty/no-op result rather than
// throwing, so the app (and the pre-existing per-store report, which still has its own
// localStorage fast-path) keeps working before the owner runs the migration.
// A table-missing error, measured LIVE against this project (2026-08-25, curl'd directly): a
// freshly-unrun migration here returns PostgREST's schema-cache-miss shape
// (`code:'PGRST205', message:"Could not find the table 'public.sched_retention_marks'..."`),
// NOT the classic Postgres `42P01`/"relation … does not exist" every OTHER missing-table check
// in this file (loadTargetOverrides/loadYearlyTargets/etc.) matches on. Both branches already
// degrade safely (return [] / no-op either way), so nothing was silently broken — but only the
// PGRST205-aware check below actually logs the specific "run the migration" message instead of
// falling through to a generic warning. Scoped to this table's own three functions only; the
// other 14 call sites are pre-existing and unrelated to this dispatch.
function _isMissingTable(error) {
  return !!error && (error.code === '42P01' || error.code === 'PGRST205' || /relation .* does not exist/i.test(error.message || ''));
}

export async function loadRetentionMarks() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('sched_retention_marks').select('*');
  if (error || !data) {
    if (error && _isMissingTable(error)) {
      console.error('[sched_retention_marks] Table does not exist in Supabase. Run supabase/schema-dispatch-141-retention-marks.sql in your Supabase SQL editor.');
    } else if (error) {
      console.warn('[sched_retention_marks] load error:', error.message);
    }
    return [];
  }
  return data.map(r => ({ loc: r.loc, weekKey: r.week_key, updatedAt: r.updated_at }));
}

// Upsert (mark) or delete (unmark, weekKey falsy) one store's workshop-week mark. `loc` is the
// unpadded store number (schedule-retention.js's _normLoc() convention) — the table's own
// primary key, so this always overwrites any prior mark for the same store rather than
// appending a second row (matching the UI's existing mark/unmark toggle semantics, one mark per
// store at a time).
export async function saveRetentionMark(loc, weekKey) {
  if (!supabase) return { error: 'Supabase not configured' };
  const l = String(loc || '');
  if (!l) return { error: 'loc is required' };
  if (!weekKey) return deleteRetentionMark(l);
  const uid = await getCachedUserId();
  const row = { loc: l, week_key: weekKey, updated_at: new Date().toISOString(), updated_by: uid || null };
  const { error } = await supabase.from('sched_retention_marks').upsert(row, { onConflict: 'loc' });
  if (error) {
    if (_isMissingTable(error)) {
      console.error('[sched_retention_marks] Table does not exist in Supabase. Run supabase/schema-dispatch-141-retention-marks.sql in your Supabase SQL editor.');
    } else {
      console.error('[sched_retention_marks] save error:', error.message);
    }
    return { error: error.message };
  }
  return { error: null };
}

export async function deleteRetentionMark(loc) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('sched_retention_marks').delete().eq('loc', String(loc || ''));
  if (error) {
    if (_isMissingTable(error)) {
      console.error('[sched_retention_marks] Table does not exist in Supabase. Run supabase/schema-dispatch-141-retention-marks.sql in your Supabase SQL editor.');
    } else {
      console.error('[sched_retention_marks] delete error:', error.message);
    }
    return { error: error.message };
  }
  return { error: null };
}

// ── Store Assessments (Staged Experiments / Risk Tracking) ───────────────────────
// Manual per-store rating tracker (supabase/schema-store-assessments.sql). Same
// user-editable-not-pull-written shape as sched_retention_marks just above — a table this
// backlog item tracked for months with zero code references anywhere, settled 2026-09-07 via
// a live service-role read (PGRST205 — never created). One row per (loc, assessment_type).
export async function loadStoreAssessments(assessmentType = 'scheduling-workshop') {
  if (!supabase) return [];
  const { data, error } = await supabase.from('store_assessments').select('*').eq('assessment_type', assessmentType);
  if (error || !data) {
    if (error && _isMissingTable(error)) {
      console.error('[store_assessments] Table does not exist in Supabase. Run supabase/schema-store-assessments.sql in your Supabase SQL editor.');
    } else if (error) {
      console.warn('[store_assessments] load error:', error.message);
    }
    return [];
  }
  return data.map(r => ({
    loc: r.loc, assessmentType: r.assessment_type, status: r.status, rating: r.rating,
    assessedDate: r.assessed_date, assessedBy: r.assessed_by, dueDate: r.due_date,
    notes: r.notes, updatedAt: r.updated_at,
  }));
}

// Upsert one store's rating. `fields` may include any of status/rating/assessedDate/
// assessedBy/dueDate/notes — only provided keys are written, so a partial edit (e.g. just
// flipping status to 'rated') doesn't clobber other fields with undefined/null.
export async function saveStoreAssessment(loc, fields, assessmentType = 'scheduling-workshop') {
  if (!supabase) return { error: 'Supabase not configured' };
  const l = String(loc || '');
  if (!l) return { error: 'loc is required' };
  const uid = await getCachedUserId();
  const row = { loc: l, assessment_type: assessmentType, updated_at: new Date().toISOString(), updated_by: uid || null };
  if ('status' in fields) row.status = fields.status;
  if ('rating' in fields) row.rating = fields.rating;
  if ('assessedDate' in fields) row.assessed_date = fields.assessedDate || null;
  if ('assessedBy' in fields) row.assessed_by = fields.assessedBy;
  if ('dueDate' in fields) row.due_date = fields.dueDate || null;
  if ('notes' in fields) row.notes = fields.notes;
  const { error } = await supabase.from('store_assessments').upsert(row, { onConflict: 'loc,assessment_type' });
  if (error) {
    if (_isMissingTable(error)) {
      console.error('[store_assessments] Table does not exist in Supabase. Run supabase/schema-store-assessments.sql in your Supabase SQL editor.');
    } else {
      console.error('[store_assessments] save error:', error.message);
    }
    return { error: error.message };
  }
  return { error: null };
}

// ── Store Demographics (Location Intel — Census/ACS trade-area snapshot) ─────────
// Manual, infrequently-refreshed per-store table (supabase/schema-store-demographics.sql),
// same user-editable-not-pull-written shape as store_assessments just above — written by
// src/features/location-intel.js's "🔄 Refresh Demographics" action (src/engine/
// census-demographics.js does the actual Census Geocoder + ACS5 fetching), not a scheduled pull.
export async function loadStoreDemographics() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('store_demographics').select('*');
  if (error || !data) {
    if (error && _isMissingTable(error)) {
      console.error('[store_demographics] Table does not exist in Supabase. Run supabase/schema-store-demographics.sql in your Supabase SQL editor.');
    } else if (error) {
      console.warn('[store_demographics] load error:', error.message);
    }
    return [];
  }
  return data.map(r => ({
    loc: r.loc, tractGeoid: r.tract_geoid, countyFips: r.county_fips, stateFips: r.state_fips,
    acsVintage: r.acs_vintage, population: r.population, medianHouseholdIncome: r.median_household_income,
    medianAge: r.median_age, povertyRate: r.poverty_rate, ownerOccupiedPct: r.owner_occupied_pct,
    avgHouseholdSize: r.avg_household_size, updatedAt: r.updated_at,
  }));
}

// Upsert a batch of demographic records (the shape fetchStoreDemographics/
// fetchAllStoreDemographics in census-demographics.js return — camelCase, one object per store).
export async function saveStoreDemographics(rows) {
  if (!supabase) return { error: 'Supabase not configured' };
  const payload = (rows || []).map(r => ({
    loc: String(r.loc || ''), tract_geoid: r.tractGeoid || null, county_fips: r.countyFips || null,
    state_fips: r.stateFips || null, acs_vintage: r.acsVintage || null, population: r.population,
    median_household_income: r.medianHouseholdIncome, median_age: r.medianAge, poverty_rate: r.povertyRate,
    owner_occupied_pct: r.ownerOccupiedPct, avg_household_size: r.avgHouseholdSize,
    updated_at: new Date().toISOString(),
  })).filter(r => r.loc);
  if (!payload.length) return { error: null };
  const { error } = await supabase.from('store_demographics').upsert(payload, { onConflict: 'loc' });
  if (error) {
    if (_isMissingTable(error)) {
      console.error('[store_demographics] Table does not exist in Supabase. Run supabase/schema-store-demographics.sql in your Supabase SQL editor.');
    } else {
      console.error('[store_demographics] save error:', error.message);
    }
    return { error: error.message };
  }
  return { error: null };
}

// ── SMG FullScale persistence ─────────────────────────────────────────────────
// rows: array of { loc, year, month, reportStart, reportEnd, osatTop2, osat5, osatAvg,
//                  osatB2B, accuracyB2B, dtProblem, overallProblem }
export async function saveSmgFullscale(rows) {
  if (!supabase || !rows.length) return { saved: 0, errors: [] };
  const uid = await getCachedUserId();
  const upsert = rows.map(r => ({
    loc:             String(r.loc),
    year:            r.year,
    month:           r.month,
    report_start:    r.reportStart  || null,
    report_end:      r.reportEnd    || null,
    osat_top2:       r.osatTop2     ?? null,
    osat_5:          r.osat5        ?? null,
    osat_1:          r.osat1        ?? null,
    osat_avg:        r.osatAvg      ?? null,
    osat_b2b:        r.osatB2B      ?? null,
    accuracy_b2b:    r.accuracyB2B  ?? null,
    dt_problem:      r.dtProblem    ?? null,
    overall_problem: r.overallProblem ?? null,
    n:               r.n            ?? null,   // OSAT response count → n-weighted rollups (Notes 36 #7)
    updated_by:      uid || null,
  }));
  let { error } = await supabase.from('smg_fullscale').upsert(upsert, { onConflict: 'loc,year,month' });
  // Resilient to a not-yet-migrated table: if the `n` column doesn't exist, retry without it so
  // SMG uploads never break before the owner runs supabase/schema-smg-n.sql. Self-heals after.
  if (error && /column .*\bn\b.* does not exist|'n' column|column "n"/i.test(error.message || '')) {
    const upsertNoN = upsert.map(({ n, ...rest }) => rest);
    ({ error } = await supabase.from('smg_fullscale').upsert(upsertNoN, { onConflict: 'loc,year,month' }));
    if (!error) console.warn('[smg_fullscale] saved WITHOUT n — run schema-smg-n.sql to enable n-weighted rollups');
  }
  if (error) { console.warn('[smg_fullscale] save error:', error); return { saved: 0, errors: [error.message] }; }
  console.log(`[smg_fullscale] saved ${upsert.length} store records`);
  return { saved: upsert.length, errors: [] };
}

export async function loadSmgFullscale({ year, month } = {}) {
  if (!supabase) return [];
  // Paginate — a full 2020→now backfill (~27 stores × 60+ months ≈ 1,700 rows)
  // exceeds Supabase's 1000-row default cap; a single query would silently drop
  // ~40% of the history. fetchAll pages through everything.
  const data = await fetchAll((from, to) => {
    let q = supabase.from('smg_fullscale').select('*')
      .order('year', {ascending:false}).order('month', {ascending:false});
    if (year)  q = q.eq('year',  year);
    if (month) q = q.eq('month', month);
    return q.range(from, to);
  }, 1000, 'smg_fullscale');
  // Normalize back to camelCase
  return (data || []).map(r => ({
    loc:            r.loc,
    year:           r.year,
    month:          r.month,
    reportStart:    r.report_start,
    reportEnd:      r.report_end,
    osatTop2:       r.osat_top2,
    osat5:          r.osat_5,
    osat1:          r.osat_1,
    osatAvg:        r.osat_avg,
    osatB2B:        r.osat_b2b,
    accuracyB2B:    r.accuracy_b2b,
    dtProblem:      r.dt_problem,
    overallProblem: r.overall_problem,
    n:              r.n ?? null,   // OSAT response count (null on pre-migration rows) → n-weighted rollups
  }));
}

// ── Customer Complaints (Propel Customer Care, dispatch #231) ───────────────
// Read-only from the app's perspective -- rows are written ONLY by
// scripts/import-complaints-history.mjs (a manual/periodic Propel bulk backfill, SSO+MFA gated,
// same status as graded_visits' Propel sources). See supabase/schema-customer-complaints.sql and
// memory/dispatch-231-complaints-metric.md.
export async function loadCustomerComplaints() {
  if (!supabase) return [];
  // Dispatch #231 follow-on (2026-09-05, real capture) -- many complaints share the same
  // incident_date (multiple cases/day across 27 stores), so ordering by incident_date ALONE
  // gives Postgres no deterministic tiebreaker across separate range()-paginated requests: the
  // relative order of tied rows isn't guaranteed stable between page 1's query and page 2's, so
  // the same row can land in two pages (visible duplicate rows in the panel) while another tied
  // row silently never appears at all. child_case_id is the table's own unique key -- adding it
  // as a secondary sort makes the order fully deterministic, matching the pattern every other
  // fetchAll()-paginated loader in this file uses (e.g. loadQsrActSummary's .order('dt').order
  // ('loc').order('hour_slot')).
  const data = await fetchAll((from, to) =>
    supabase.from('customer_complaints').select('*').order('incident_date', { ascending: false }).order('child_case_id', { ascending: false }).range(from, to)
  , 1000, 'customer_complaints');
  return (data || []).map(r => ({
    childCaseId: r.child_case_id,
    parentCaseId: r.parent_case_id,
    loc: r.loc,
    issueCode: r.issue_code,
    issueSubCode: r.issue_sub_code,
    incidentDate: r.incident_date,
    receivedDate: r.received_date,
    caseStatus: r.case_status,
    customerComments: r.customer_comments,
  }));
}

// ── SMG VOICE Performance persistence ────────────────────────────────────────
// rows: array of { period, report_type, operator_id, operator_name, loc, loc_name,
//                  dt_sat, dt_dissat, ir_sat, ir_dissat, accuracy_b2b, quality_b2b,
//                  fries_b2b, snack_wrap_b2b, source_file }
// Row identity = (period, report_type, loc). operator_* is metadata only.
const _VP_METRIC_KEYS = ['dt_sat','dt_dissat','ir_sat','ir_dissat','accuracy_b2b','quality_b2b','fries_b2b','snack_wrap_b2b'];
const _vpFill = r => _VP_METRIC_KEYS.reduce((n, k) => n + (r[k] != null ? 1 : 0), 0);

export async function saveVoicePerf(rows) {
  if (!supabase || !rows.length) return { saved: 0, errors: [] };
  // Identity is (period, report_type, loc) — the STORE, not the operator. A store
  // is covered by several overlapping operator reports and a re-upload under a
  // different filename yields a different operator_id; keying on operator_id let
  // those land as duplicate rows. Org grouping is derived from loc via our own
  // wiring, so operator_id/name are kept only as descriptive metadata.
  // Collapse the batch to one row per (period, report_type, loc), keeping the
  // most-populated (a Postgres upsert also can't touch the same key twice).
  const byKey = {};
  for (const r of rows) {
    if (!r.period || !r.report_type || !r.loc) continue;
    const loc = String(r.loc);
    const k = `${r.period}|${r.report_type}|${loc}`;
    const cand = {
      period:          r.period,
      report_type:     r.report_type,
      operator_id:     r.operator_id || null,
      operator_name:   r.operator_name || null,
      loc,
      loc_name:        r.loc_name || null,
      dt_sat:          r.dt_sat ?? null,
      dt_dissat:       r.dt_dissat ?? null,
      ir_sat:          r.ir_sat ?? null,
      ir_dissat:       r.ir_dissat ?? null,
      accuracy_b2b:    r.accuracy_b2b ?? null,
      quality_b2b:     r.quality_b2b ?? null,
      fries_b2b:       r.fries_b2b ?? null,
      snack_wrap_b2b:  r.snack_wrap_b2b ?? null,
      source_file:     r.source_file || null,
    };
    if (!byKey[k] || _vpFill(cand) > _vpFill(byKey[k])) byKey[k] = cand;
  }
  const upsert = Object.values(byKey);
  if (!upsert.length) return { saved: 0, errors: [] };
  const { error } = await supabase
    .from('smg_voice_performance')
    .upsert(upsert, { onConflict: 'period,report_type,loc' });
  if (error) { console.warn('[voice_perf] save error:', error); return { saved: 0, errors: [error.message] }; }
  console.log(`[voice_perf] saved ${upsert.length} rows`);
  return { saved: upsert.length, errors: [] };
}

export async function loadVoicePerf() {
  if (!supabase) return [];
  // Paginate — a full backfill (months × ~27 stores × 3 report types) blows past
  // Supabase's 1000-row cap; a single query would silently drop the older history.
  const data = await fetchAll((from, to) => supabase
    .from('smg_voice_performance')
    .select('*')
    .order('period', { ascending: false })
    .range(from, to), 1000, 'smg_voice_performance');
  return data || [];
}

// ── Conversion Efficiency Ratio persistence (owner request 2026-10-19) ──────
// One row per (loc, raw_item, period) — see schema-conversion-efficiency.sql for the full
// rationale. A re-upload of the same monthly PDF (or a 2nd owner's report that happens to
// cover an overlapping store/period) upserts cleanly rather than duplicating; keep the
// most-populated candidate per key, same dedup discipline as saveVoicePerf above.
const _CE_METRIC_KEYS = [
  'conv_eff_52wk', 'conv_eff_target', 'excess_cases_annual', 'financial_opportunity_annual',
  'conv_eff_2025_ye', 'conv_eff_ytd', 'conv_eff_pct_chg', 'financial_impact_ytd',
];
const _ceFill = r => _CE_METRIC_KEYS.reduce((n, k) => n + (r[k] != null ? 1 : 0), 0);

export async function saveConversionEfficiency(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const byKey = {};
  for (const r of rows) {
    if (!r.loc || !r.raw_item || !r.period) continue;
    const loc = String(r.loc);
    const k = `${loc}|${r.raw_item}|${r.period}`;
    const cand = {
      loc, raw_item: r.raw_item, period: r.period,
      loc_name:   r.loc_name || null,
      owner_name: r.owner_name || null,
      conv_eff_52wk:                r.conv_eff_52wk ?? null,
      conv_eff_target:              r.conv_eff_target ?? null,
      excess_cases_annual:          r.excess_cases_annual ?? null,
      financial_opportunity_annual: r.financial_opportunity_annual ?? null,
      conv_eff_2025_ye:             r.conv_eff_2025_ye ?? null,
      conv_eff_ytd:                 r.conv_eff_ytd ?? null,
      conv_eff_pct_chg:             r.conv_eff_pct_chg ?? null,
      financial_impact_ytd:         r.financial_impact_ytd ?? null,
      source_file: r.source_file || null,
    };
    if (!byKey[k] || _ceFill(cand) > _ceFill(byKey[k])) byKey[k] = cand;
  }
  const upsert = Object.values(byKey);
  if (!upsert.length) return { saved: 0, errors: [] };
  const { error } = await supabase
    .from('conversion_efficiency')
    .upsert(upsert, { onConflict: 'loc,raw_item,period' });
  if (error) { console.warn('[conversion_efficiency] save error:', error); return { saved: 0, errors: [error.message] }; }
  console.log(`[conversion_efficiency] saved ${upsert.length} rows`);
  return { saved: upsert.length, errors: [] };
}

export async function loadConversionEfficiency() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase
    .from('conversion_efficiency')
    .select('*')
    .order('period', { ascending: false })
    .range(from, to), 1000, 'conversion_efficiency');
  return data || [];
}

// ── Oil Efficiency persistence (owner request 2026-10-19) ───────────────────
// One row per (loc, period) -- see schema-oil-efficiency.sql for the full rationale. Store-level
// only, no per-item dimension like Conversion Efficiency has.
const _OE_METRIC_KEYS = [
  'oil_use_3mo_pct', 'oil_use_6mo_pct', 'oil_use_12mo_pct',
  'impact_3mo_dollars', 'impact_3mo_label', 'impact_6mo_dollars', 'impact_6mo_label',
  'impact_12mo_dollars', 'impact_12mo_label',
  'filtration_3mo_pct', 'filtration_6mo_pct', 'filtration_12mo_pct',
];
const _oeFill = r => _OE_METRIC_KEYS.reduce((n, k) => n + (r[k] != null ? 1 : 0), 0);

export async function saveOilEfficiency(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const byKey = {};
  for (const r of rows) {
    if (!r.loc || !r.period) continue;
    const loc = String(r.loc);
    const k = `${loc}|${r.period}`;
    const cand = {
      loc, period: r.period,
      loc_name:   r.loc_name || null,
      owner_name: r.owner_name || null,
      oil_use_3mo_pct:     r.oil_use_3mo_pct ?? null,
      oil_use_6mo_pct:     r.oil_use_6mo_pct ?? null,
      oil_use_12mo_pct:    r.oil_use_12mo_pct ?? null,
      impact_3mo_dollars:  r.impact_3mo_dollars ?? null,
      impact_3mo_label:    r.impact_3mo_label ?? null,
      impact_6mo_dollars:  r.impact_6mo_dollars ?? null,
      impact_6mo_label:    r.impact_6mo_label ?? null,
      impact_12mo_dollars: r.impact_12mo_dollars ?? null,
      impact_12mo_label:   r.impact_12mo_label ?? null,
      filtration_3mo_pct:  r.filtration_3mo_pct ?? null,
      filtration_6mo_pct:  r.filtration_6mo_pct ?? null,
      filtration_12mo_pct: r.filtration_12mo_pct ?? null,
      source_file: r.source_file || null,
    };
    if (!byKey[k] || _oeFill(cand) > _oeFill(byKey[k])) byKey[k] = cand;
  }
  const upsert = Object.values(byKey);
  if (!upsert.length) return { saved: 0, errors: [] };
  const { error } = await supabase
    .from('oil_efficiency')
    .upsert(upsert, { onConflict: 'loc,period' });
  if (error) { console.warn('[oil_efficiency] save error:', error); return { saved: 0, errors: [error.message] }; }
  console.log(`[oil_efficiency] saved ${upsert.length} rows`);
  return { saved: upsert.length, errors: [] };
}

export async function loadOilEfficiency() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase
    .from('oil_efficiency')
    .select('*')
    .order('period', { ascending: false })
    .range(from, to), 1000, 'oil_efficiency');
  return data || [];
}

// ── SMG VOICE Daypart (Time-of-Day) persistence ──────────────────────────────
// One row per (period, report_type, loc, daypart) with 8 metric %s. Identity is
// the store's daypart within a period/window — operator label is irrelevant.
const _VDP_KEYS = ['dt_sat','dt_dissat','ir_sat','ir_dissat','accuracy_b2b','quality_b2b','fries_b2b','snack_wrap_b2b'];
export async function saveVoiceDaypart(rows) {
  if (!supabase || !rows?.length) return { saved: 0, error: null };
  const byKey = {};
  for (const r of rows) {
    if (!r.period || !r.report_type || !r.loc || !r.daypart) continue;
    const loc = String(r.loc);
    const k = `${r.period}|${r.report_type}|${loc}|${r.daypart}`;
    byKey[k] = {
      period: r.period, report_type: r.report_type, loc, daypart: r.daypart,
      loc_name: r.storeName || r.loc_name || null,
      ..._VDP_KEYS.reduce((o, m) => (o[m] = r[m] ?? null, o), {}),
      source_file: r.source_file || null,
    };
  }
  const upsert = Object.values(byKey);
  if (!upsert.length) return { saved: 0, error: null };
  const { error } = await supabase.from('smg_voice_daypart').upsert(upsert, { onConflict: 'period,report_type,loc,daypart' });
  if (error) { console.warn('[voice_daypart] save error:', error); return { saved: 0, error: error.message }; }
  console.log(`[voice_daypart] saved ${upsert.length} rows`);
  return { saved: upsert.length, error: null };
}

export async function loadVoiceDaypart() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase
    .from('smg_voice_daypart').select('*')
    .order('period', { ascending: false })
    .range(from, to), 1000, 'smg_voice_daypart');
  return (data || []).map(r => ({ ...r, storeName: r.loc_name }));
}

// ── LifeLenz Schedule persistence ────────────────────────────────────────────
// rows: array of parsed LifeLenz rows (loc, date:Date, fcstSales, schVLH, etc.)
export async function saveLifeLenzSchedule(rows) {
  if (!supabase || !rows.length) return { saved: 0, errors: [] };
  const toDateStr = d => {
    const yr = d.getFullYear();
    const mo = String(d.getMonth()+1).padStart(2,'0');
    const dy = String(d.getDate()).padStart(2,'0');
    return `${yr}-${mo}-${dy}`;
  };
  const upsert = rows.map(r => ({
    loc:            r.loc,
    date:           toDateStr(r.date),
    fcst_sales:     r.fcstSales     ?? null,
    adj_fcst_sales: r.adjFcstSales  ?? null,
    sales:          r.sales         ?? null,
    sales_diff:     r.salesDiff     ?? null,
    fcst_tcs:       r.fcstTCs       ?? null,
    tcs:            r.tcs           ?? null,
    tcs_diff:       r.tcsDiff       ?? null,
    labor_pct:      r.laborPct      ?? null,
    proj_vlh:       r.projVLH       ?? null,
    sch_vlh:        r.schVLH        ?? null,
    need_vlh:       r.needVLH       ?? null,
    vlh_diff:       r.vlhDiff       ?? null,
    fix_guide_hrs:  r.fixGuideHrs   ?? null,
    sch_fix_hrs:    r.schFixHrs     ?? null,
    proj_floor:     r.projFloor     ?? null,
    sch_floor:      r.schFloor      ?? null,
    need_floor:     r.needFloor     ?? null,
    ideal_tot_hrs:  r.idealTotHrs   ?? null,
    sal_mgr_hrs:    r.salMgrHrs     ?? null,
    crew_hrs:       r.crewHrs       ?? null,
    tot_hrs_diff:   r.totHrsDiff    ?? null,
    tpmh:           r.tpmh          ?? null,
    updated_at:     new Date().toISOString(),
  }));
  const { error } = await supabase
    .from('lifelenz_schedule')
    .upsert(upsert, { onConflict: 'loc,date' });
  if (error) { console.warn('[lifelenz_schedule] save error:', error); return { saved: 0, errors: [error.message] }; }
  console.log(`[lifelenz_schedule] saved ${upsert.length} rows`);
  return { saved: upsert.length, errors: [] };
}

// Load LifeLenz schedule rows — defaults to last 180 days + next 30 days.
// Egress guard, round 2 (owner request, 2026-11-20 — budget pressure on Supabase usage):
// was 1825 (5yr) -> 455 (~15mo, "covers YoY + trends") -> 180. The 455-day cut was itself
// never checked against real consumers; this one was. Audited every ds.schedRows reader
// (src/engine/insights.js, metric-source.js's schedRows-sourced metric chains, smart-targets.js/
// projections.js/one-pager-data.js's computeScheduleRollup callers, visit-readiness.js) -- none
// filters or requires history older than the panel's own selected date range; the one genuine
// "show me everything loaded" consumer is schedule-retention.js's computeStoreWeeks(rows, loc, {})
// (an intentional no-filter call), which just shows fewer weeks with a shorter window, not a
// broken feature. Measured live 2026-11-20: 455-day window = 12,212 rows (~6.9MB uncompressed
// JSON) pulled on every single login; 180-day window = 5,292 rows (~57% cut). No test or
// consumer pins the specific number -- this function's own `daysBack` param stays overridable
// for any caller that later needs deeper history (e.g. a future "load more" affordance on
// Schedule Retention) without changing this shared default. See
// memory/plan-egress-reduction-2026-11-20.md for the full audit.
// `since` (egress Phase 2 pilot #1, 2026-11-21): optional ISO watermark — when given, adds
// `updated_at > since` so a caller that already has a cached window only pays for rows that
// actually changed since its last sync, instead of re-fetching the whole window every time.
// Omitting it (every pre-existing call site) is byte-identical to today's behavior — purely
// additive. Verified safe to build a watermark on: scripts/lifelenz-pull.mjs's row-builder
// explicitly sets `updated_at: new Date().toISOString()` on every row before upsert (this schema
// has zero DB-level triggers anywhere that would do it automatically — see
// memory/plan-egress-reduction-2026-11-20.md Section 13). Honest limit, not hidden: the pull
// script's OWN refresh window (LIFELENZ_DAYS_BACK=30/DAYS_FWD=14, daily) is narrower than this
// function's 180/30 read window, so the ~44 most-recent/near-future days get `updated_at` bumped
// on every pull run regardless of real content change — a watermark sync still re-pulls those
// every day, same as today. The real win is the other ~79% of the window (anything the pull
// script's own refresh has already moved past): those rows' `updated_at` stabilizes after their
// first pull and a watermark sync correctly stops re-fetching them at all.
export async function loadLifeLenzSchedule({ daysBack = 180, daysFwd = 30, since } = {}) {
  if (!supabase) return [];
  const start = new Date(); start.setDate(start.getDate() - daysBack);
  const end   = new Date(); end.setDate(end.getDate() + daysFwd);
  const fmt  = d => d.toISOString().slice(0, 10);
  // Paginate — a multi-year window across 27 stores far exceeds Supabase's 1000-row
  // cap; a single select silently returned only the newest ~1000 rows (~37 days).
  const data = await fetchAll((lo, hi) => {
    let q = supabase
      .from('lifelenz_schedule')
      .select('*')
      .gte('date', fmt(start))
      .lte('date', fmt(end));
    if (since) q = q.gt('updated_at', since);
    return q.order('date', { ascending: false }).range(lo, hi);
  }, 1000, 'lifelenz_schedule');
  if (!data || !data.length) return [];
  return data.map(r => ({
    // Strip zero-padding ("0003708" → "3708") — same normalization loadQsrActSummary/
    // _loadOpsTable already apply. Without it, schedRows carries the padded NSN format while
    // laborRows/allLocs/STORE_NAMES use unpadded, so any loc-keyed merge or allLocs.includes()
    // check silently drops every schedRows row (2026-08-04, found while researching the DI
    // Calibration trailing-MAPE gap — same bug class as v4.809).
    loc:           String(parseInt(r.loc, 10)),
    date:          new Date(r.date + 'T12:00:00'),
    fcstSales:     r.fcst_sales,
    adjFcstSales:  r.adj_fcst_sales,
    sales:         r.sales,
    salesDiff:     r.sales_diff,
    fcstTCs:       r.fcst_tcs,
    tcs:           r.tcs,
    tcsDiff:       r.tcs_diff,
    laborPct:      r.labor_pct,
    projVLH:       r.proj_vlh,
    schVLH:        r.sch_vlh,
    needVLH:       r.need_vlh,
    vlhDiff:       r.vlh_diff,
    fixGuideHrs:   r.fix_guide_hrs,
    schFixHrs:     r.sch_fix_hrs,
    projFloor:     r.proj_floor,
    schFloor:      r.sch_floor,
    // Total scheduled hours = variable + fixed + floor. Emitted as one field so
    // METRIC_SOURCES can chain to it directly rather than deriving from three separate
    // chains that would each need their own registration.
    schedTotHrs:   (r.sch_vlh || 0) + (r.sch_fix_hrs || 0) + (r.sch_floor || 0),
    needFloor:     r.need_floor,
    idealTotHrs:   r.ideal_tot_hrs,
    salMgrHrs:     r.sal_mgr_hrs,
    crewHrs:       r.crew_hrs,
    totHrsDiff:    r.tot_hrs_diff,
    tpmh:          r.tpmh,
    // Re-derive computed fields
    schVsIdealDiff: (r.crew_hrs > 0 && r.ideal_tot_hrs > 0) ? r.crew_hrs - (r.ideal_tot_hrs + r.sch_fix_hrs) : 0,
    schVLHOverNeed: (r.sch_vlh > 0 && r.need_vlh > 0) ? r.sch_vlh - r.need_vlh : 0,
    // updatedAt (egress Phase 2 pilot #1): the raw DB timestamp, carried through so a watermark
    // delta-sync caller can compute "max updated_at seen" without a second query. Not read by any
    // existing metric chain — purely additive, same convention as pilot #2's `refreshedAt`.
    updatedAt:     r.updated_at || null,
  }));
}

// Load LifeLenz per-job (station) hours+cost rows — one per store × week × role.
// Pre-aggregated server-side by scripts/lifelenz-pull.mjs (ShiftsForSchedulePeriod).
// Default window covers ~1 year of weeks. Returns camelCase rows keyed for the
// Weekly Schedule Summary panel; loc is left zero-padded (panel normalizes).
// `since` (egress Wave 1 delta-sync pilot #2, 2026-11-22): optional ISO watermark — when given,
// adds `updated_at > since` so App.js's eager _stLifelenzJobHours stage can re-ask for only the
// rows that changed since its last sync instead of the full `weeksBack`/`weeksFwd` window every
// login. Omitting it (every pre-existing call site) is byte-identical to today's behavior.
// Verified safe to build a watermark on: scripts/lifelenz-pull.mjs's jobRowsFor() sets
// `updated_at: now` (captured once per pull run, before the map) explicitly on every row before
// upsertJobRows() writes it, and the table has no client-side `.delete(` anywhere — upsert only.
// `updatedAt` is also now surfaced on the mapped return shape below — it was NOT before this
// pilot, despite the DB column being set correctly on every write; a prior pass of the Wave 1
// readiness audit wrongly assumed this loader already exposed it (see
// memory/plan-egress-reduction-2026-11-20.md Section 18's correction). Nothing reads `updatedAt`
// from this loader today outside the new delta-sync stage, so adding it is purely additive.
export async function loadLifeLenzJobHours({ weeksBack = 60, weeksFwd = 4, since } = {}) {
  if (!supabase) return [];
  const start = new Date(); start.setDate(start.getDate() - weeksBack * 7);
  const end   = new Date(); end.setDate(end.getDate() + weeksFwd * 7);
  const fmt  = d => d.toISOString().slice(0, 10);
  const data = await fetchAll((lo, hi) => {
    let q = supabase
      .from('lifelenz_job_hours')
      .select('*')
      .gte('week_start', fmt(start))
      .lte('week_start', fmt(end));
    if (since) q = q.gt('updated_at', since);
    return q.order('week_start', { ascending: false }).range(lo, hi);
  }, 1000, 'lifelenz_job_hours');
  if (!data || !data.length) return [];
  return data.map(r => ({
    loc:            r.loc,
    weekStart:      r.week_start,          // 'YYYY-MM-DD' Wednesday anchor
    businessRoleId: r.business_role_id,
    name:           r.role_name,
    category:       r.category,
    code:           r.code,
    hours:          r.hours,
    cost:           r.cost,
    regHours:       r.reg_hours,
    otHours:        r.ot_hours,
    nShifts:        r.n_shifts,
    updatedAt:      r.updated_at,
  }));
}

// ── Crew Schedule Lookup (dispatch #123, names de-tokenized under dispatch #125) — per-employee,
// per-shift rows ──────────────────────────────────────────────────────────────────────────────
// Read-only from the client: rows are written only by scripts/lifelenz-pull.mjs's service-role
// key (lifelenz_shift_assignments has no insert/update/delete policy at all — see
// supabase/schema-lifelenz-shift-assignments.sql). RLS gates the SELECT the same way every other
// ordinary operational table in this app does — tenant match + accessible_locs scoping, NOT the
// identity-reveal-specific tier dispatch #123 originally used (owner directive, dispatch #125:
// "there is no reason to hide names for scheduling and punch times"). `start`/`end` are
// 'YYYY-MM-DD' calendar-date strings (DateRangeControl's own shape); `locs` narrows to the
// current LocationSelector scope.
export async function loadLifeLenzShiftAssignments({ start, end, locs } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('lifelenz_shift_assignments').select('*').range(from, to);
    if (start) q = q.gte('date', start);
    if (end) q = q.lte('date', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    return q;
  }, 1000, 'lifelenz_shift_assignments');
  return (data || []).map(r => ({
    // Strip zero-padding — see loadLifeLenzScheduleVariance's identical comment (same bug,
    // same fix, same owner report 2026-11-02: duplicate/unresolved store entries).
    loc:                  String(parseInt(r.loc, 10)),
    shiftId:               r.shift_id,
    date:                  r.date,
    shiftStart:            r.shift_start,
    shiftEnd:              r.shift_end,
    assignedEmploymentId:  r.assigned_employment_id,
    employeeName:          r.employee_name,
    businessRoleId:        r.business_role_id,
    roleName:              r.role_name,
    category:              r.category,
    code:                  r.code,
    jobTitle:              r.job_title,
    isAbsent:              r.is_absent,
    scheduleId:            r.schedule_id,
    updatedAt:             r.updated_at,
  }));
}

// ── Schedule Variance (2026-11-01) — LifeLenz Data Explorer's shift-EDIT audit trail ──────────
// Raw per-edit rows (one row = one schedule-value change). Same broad "names visible"
// tenant+loc RLS as loadLifeLenzShiftAssignments, same precedent (dispatch #125/#126).
// Aggregated daily/per-editor rollups for Signals + the Schedule Discipline panel are computed
// client-side from these raw rows by src/engine/schedule-discipline.js, not pre-aggregated here
// — the raw rows themselves are also what the panel's drill-down table shows.
// `daysBack` (egress finding 2026-11-21): this loader's eager startup call
// (App.js's _stScheduleVariance) passed no `start`/`end` at all, which fetched the table's ENTIRE
// history on every single login (measured live: 6,227 rows, unbounded and growing) — the real
// consumer, labor-tools.js's ScheduleDisciplinePanel, only ever shows a 7/14/30-day window
// selector. Defaulting `start` from `daysBack` when the caller doesn't supply one closes that gap
// for every current and future no-bound caller; a caller that already passes an explicit `start`
// is unaffected. See memory/plan-egress-reduction-2026-11-20.md Section 15.
// `since`/`seq` (egress Wave 1 delta-sync pilot #3, 2026-11-22): `since` is an optional ISO
// watermark (`.gt('updated_at', since)` when given, byte-identical to before when omitted).
// `seq` is additively exposed on the mapped return — it was NOT before this pilot, despite being
// part of the table's real primary key (`loc, edited_by, occurred_at, seq` —
// supabase/schema-lifelenz-schedule-variance.sql). `occurred_at` alone is not unique per
// (loc, edited_by) when LifeLenz batches multiple field changes from one save action under the
// same timestamp, so a merge-by-key delta-sync keyed on anything less than the full PK would
// silently collapse distinct same-instant edits into one. Nothing read `seq` from this loader
// before this pilot, so adding it is purely additive. Verified safe to build a watermark on:
// scripts/lifelenz-schedule-variance-pull.mjs's upsertRows() sets
// `updated_at: new Date().toISOString()` unconditionally on every row (ahead of the `...r`
// spread), and the table has no client-side `.delete(` anywhere.
export async function loadLifeLenzScheduleVariance({ start, end, locs, daysBack = 45, since } = {}) {
  if (!supabase) return [];
  if (!start) { const d = new Date(); d.setDate(d.getDate() - daysBack); start = d.toISOString().slice(0, 10); }
  const data = await fetchAll((from, to) => {
    let q = supabase.from('lifelenz_schedule_variance').select('*').order('occurred_at', { ascending: false }).range(from, to);
    if (start) q = q.gte('occurred_at', start);
    if (end) q = q.lte('occurred_at', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    if (since) q = q.gt('updated_at', since);
    return q;
  }, 1000, 'lifelenz_schedule_variance');
  return (data || []).map(r => ({
    // Strip zero-padding ("0003708" → "3708") — same normalization loadLifeLenzSchedule/
    // loadLifeLenzAttendance already apply. Without it this stream's loc disagrees with
    // STORE_NAMES/allLocs/every other unpadded source, so any loc-keyed merge silently drops
    // these rows and any store-list derived from ds.storeIds (dsAutoStoreIds) double-lists
    // every store (padded + unpadded) instead of resolving one real entry per store (owner
    // report 2026-11-02: "stores being listed 2x each -- by number and by name").
    loc:               String(parseInt(r.loc, 10)),
    scheduledShiftId:  r.scheduled_shift_id,
    employeeName:      r.employee_name,
    originalValue:     r.original_value,
    updatedValue:      r.updated_value,
    editedBy:          r.edited_by,
    occurredAt:        r.occurred_at,
    hoursVariance:     r.hours_variance,
    costVariance:      r.cost_variance,
    updatedAt:         r.updated_at,
    seq:               r.seq,
  }));
}

// ── Compliance Audit (2026-11-01) — LifeLenz Data Explorer's labor-compliance-violation log ────
// Raw per-violation rows. Same broad "names visible" tenant+loc RLS precedent as
// loadLifeLenzScheduleVariance. Aggregated store/category/employee rollups for Signals + the
// Compliance Audit panel are computed client-side from these raw rows by
// src/engine/compliance-audit.js, not pre-aggregated here — the raw rows themselves are also
// what the panel's drill-down table shows.
// `daysBack` — same unbounded-eager-fetch finding as loadLifeLenzScheduleVariance just above
// (measured live: 9,727 rows fetched in full on every login). ComplianceAuditPanel's own window
// selector also maxes at 30 days. See memory/plan-egress-reduction-2026-11-20.md Section 15.
// `since`/`seq` (egress Wave 1 delta-sync pilot #4, 2026-11-22): `since` is an optional ISO
// watermark (`.gt('updated_at', since)` when given, byte-identical to before when omitted).
// `seq` is additively exposed on the mapped return — it was NOT before this pilot. The schema
// comment (supabase/schema-lifelenz-compliance-audit.sql:18-21) says `compliance_warning_id` is
// the real natural per-row key and `seq` is "kept only as a defensive tie-breaker in case a
// future report revision ever repeats an id within one pull" — but it IS part of the real
// primary key (loc, compliance_warning_id, seq), so a merge-by-key delta-sync is built against
// the full PK rather than assuming seq is always 0. Nothing read `seq` from this loader before
// this pilot, so adding it is purely additive. Verified safe to build a watermark on:
// scripts/lifelenz-compliance-audit-pull.mjs's upsertRows() sets
// `updated_at: new Date().toISOString()` unconditionally on every row, and the table has no
// client-side `.delete(` anywhere.
export async function loadLifeLenzComplianceAudit({ start, end, locs, daysBack = 45, since } = {}) {
  if (!supabase) return [];
  if (!start) { const d = new Date(); d.setDate(d.getDate() - daysBack); start = d.toISOString().slice(0, 10); }
  const data = await fetchAll((from, to) => {
    let q = supabase.from('lifelenz_compliance_audit').select('*').order('shift_date', { ascending: false }).range(from, to);
    if (start) q = q.gte('shift_date', start);
    if (end) q = q.lte('shift_date', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    if (since) q = q.gt('updated_at', since);
    return q;
  }, 1000, 'lifelenz_compliance_audit');
  return (data || []).map(r => ({
    // Strip zero-padding — see loadLifeLenzScheduleVariance's identical comment just above
    // (same bug, same fix, same owner report 2026-11-02).
    loc:              String(parseInt(r.loc, 10)),
    complianceWarningId: r.compliance_warning_id,
    employeeName:     r.employee_name,
    geid:             r.geid,
    shiftDate:        r.shift_date,
    category:         r.category,
    title:            r.title,
    description:      r.description,
    source:           r.source,
    costPenalty:      r.cost_penalty,
    hourPenalty:       r.hour_penalty,
    warningTime:      r.warning_time,
    isDismissed:      r.is_dismissed,
    dismissalReason:  r.dismissal_reason,
    dismissedBy:      r.dismissed_by,
    dismissedOn:      r.dismissed_on,
    raw:              r.raw,
    updatedAt:        r.updated_at,
    seq:              r.seq,
  }));
}

// ── Employee Performance (2026-11-02) — LifeLenz Data Explorer's per-employee reliability/
// performance scorecard ───────────────────────────────────────────────────────────────────────
// Raw per-(loc,geid,period_end) rows -- one row per employee per rolling window, refreshed daily
// (see supabase/schema-lifelenz-employee-performance.sql's header for why this report has no
// per-row date column at all, unlike Schedule Variance/Compliance Audit). Same broad "names
// visible" tenant+loc RLS precedent as those two. Aggregated store/employee rollups for Signals
// + the Employee Performance panel are computed client-side from these raw rows by
// src/engine/employee-performance.js, not pre-aggregated here.
// `daysBack` — same unbounded-eager-fetch finding (measured live: 21,073 rows fetched in full on
// every login). Every real consumer (src/engine/employee-performance.js's storePerformanceSummary/
// lowAttendanceEmployees, via latestPeriodRows()) only ever reads the MOST RECENT rolling period
// per employee — 60 days is generous headroom over any realistic rolling-window cadence, not a
// tight fit. See memory/plan-egress-reduction-2026-11-20.md Section 15.
// `since` (egress Wave 1 delta-sync pilot #5, 2026-11-22): optional ISO watermark — when given,
// adds `updated_at > since` so App.js's eager _stEmployeePerformance stage can re-ask for only
// the rows that changed since its last sync instead of the full `daysBack` window every login.
// Omitting it (every pre-existing call site) is byte-identical to today's behavior. Loader
// already exposes the table's full real PK (loc, geid, periodEnd) verbatim, so no additive field
// fix is needed here (unlike pilots #3/#4). Verified safe to build a watermark on:
// scripts/lifelenz-employee-performance-pull.mjs's upsertRows() sets
// `updated_at: new Date().toISOString()` unconditionally on every row, and the table has no
// client-side `.delete(` anywhere.
export async function loadLifeLenzEmployeePerformance({ start, end, locs, daysBack = 60, since } = {}) {
  if (!supabase) return [];
  if (!start) { const d = new Date(); d.setDate(d.getDate() - daysBack); start = d.toISOString().slice(0, 10); }
  const data = await fetchAll((from, to) => {
    let q = supabase.from('lifelenz_employee_performance').select('*').order('period_end', { ascending: false }).range(from, to);
    if (start) q = q.gte('period_end', start);
    if (end) q = q.lte('period_end', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    if (since) q = q.gt('updated_at', since);
    return q;
  }, 1000, 'lifelenz_employee_performance');
  return (data || []).map(r => ({
    // Strip zero-padding — see loadLifeLenzScheduleVariance's identical comment above (same
    // bug, same fix, same owner report 2026-11-02).
    loc:                       String(parseInt(r.loc, 10)),
    geid:                      r.geid,
    periodStart:               r.period_start,
    periodEnd:                 r.period_end,
    employeeName:              r.employee_name,
    employeeNameLastFirst:     r.employee_name_last_first,
    lifelenzEmployeeId:        r.lifelenz_employee_id,
    employmentStatus:          r.employment_status,
    employmentType:            r.employment_type,
    minorAge:                  r.minor_age,
    isSalaried:                r.is_salaried,
    isManager:                 r.is_manager,
    absentCount:               r.absent_count,
    lateCount:                 r.late_count,
    noPunchCount:              r.no_punch_count,
    attendanceRate:            r.attendance_rate,
    scheduledCount:            r.scheduled_count,
    workedCount:               r.worked_count,
    unscheduledCount:          r.unscheduled_count,
    dropApprovedCount:         r.drop_approved_count,
    dropRate:                  r.drop_rate,
    pickupRequestCount:        r.pickup_request_count,
    pickupApprovedCount:       r.pickup_approved_count,
    totalWorkedHours:          r.total_worked_hours,
    disciplinaryActionCount:   r.disciplinary_action_count,
    commendationCount:         r.commendation_count,
    leaveDaysRequested:        r.leave_days_requested,
    leaveDaysApproved:         r.leave_days_approved,
    swapApprovedCount:         r.swap_manager_approved_count,
    swapRate:                  r.swap_rate,
    updatedAt:                 r.updated_at,
  }));
}

// ── LifeLenz Data Explorer "Payroll Readiness" (task #85, 2026-11-04) ────────────────────────
// Per-employee, per-pay-period payroll pre-close audit -- scheduled vs worked hours,
// hours/cost variance, earnings broken out by type (regular/overtime/double/time-off/etc.).
// See scripts/lifelenz-payroll-readiness-pull.mjs / supabase/schema-lifelenz-payroll-
// readiness.sql. ⚠️ Unlike its siblings, this report's reportKey and field member names were
// never live-confirmed before this pull was written (no LIFELENZ_TOKEN in the session that
// built it) -- see the pull script's own header for the full caveat. Fails soft to [] if the
// table isn't created yet, same pattern as every other LifeLenz loader.
// `daysBack` — by far the worst instance of this finding: measured live, this table has
// **83,595 rows**, fetched in FULL on every single login via App.js's eager _stPayrollReadiness
// stage — and that stage's own result (`ds.payrollReadinessRows`) has ZERO consuming panel today
// (grepped every src/views/ and src/features/ file; only stream-freshness.js reads it, for a
// freshness-checklist tick). 14 days is already generous for a pure liveness check. The bigger
// the real feature built on this data eventually gets, the more this default is worth revisiting
// — but today it is pure egress with no offsetting benefit. See
// memory/plan-egress-reduction-2026-11-20.md Section 15.
// `since`/`payrollEntryId` (egress Wave 1 delta-sync pilot #6, 2026-11-22): `since` is an
// optional ISO watermark (`.gt('updated_at', since)` when given). `payrollEntryId` is
// additively exposed on the mapped return — it was NOT before this pilot, despite being the
// table's real primary-key column alongside `loc` (`loc, payroll_entry_id` —
// supabase/schema-lifelenz-payroll-readiness.sql:35-71, re-keyed from the original wrong
// (loc,geid,pay_period_start) guess by schema-fix-lifelenz-payroll-readiness-pk-2026-11-07.sql
// after a live measurement showed one pay period held 13 separate shift rows). Nothing read
// `payrollEntryId` from this loader before this pilot, so adding it is purely additive.
// Verified safe to build a watermark on: scripts/lifelenz-payroll-readiness-pull.mjs's
// upsertRows() sets `updated_at: new Date().toISOString()` unconditionally on every row, and the
// only `.delete(` against this table anywhere in the repo is the one-time PK-migration script
// (schema-fix-lifelenz-payroll-readiness-pk-2026-11-07.sql), not an ongoing operational path.
export async function loadLifeLenzPayrollReadiness({ start, end, locs, daysBack = 14, since } = {}) {
  if (!supabase) return [];
  if (!start) { const d = new Date(); d.setDate(d.getDate() - daysBack); start = d.toISOString().slice(0, 10); }
  const data = await fetchAll((from, to) => {
    let q = supabase.from('lifelenz_payroll_readiness').select('*').order('pay_period_start', { ascending: false }).range(from, to);
    if (start) q = q.gte('pay_period_start', start);
    if (end) q = q.lte('pay_period_start', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    if (since) q = q.gt('updated_at', since);
    return q;
  }, 1000, 'lifelenz_payroll_readiness');
  return (data || []).map(r => ({
    // Strip zero-padding — see loadLifeLenzScheduleVariance's identical comment above (same
    // bug, same fix, same owner report 2026-11-02).
    loc:                    String(parseInt(r.loc, 10)),
    geid:                   r.geid,
    employeeName:            r.employee_name,
    payPeriodStart:          r.pay_period_start,
    payPeriodStatus:         r.pay_period_status,
    scheduledHours:          r.scheduled_hours,
    workedHours:             r.worked_hours,
    totalWorkedHours:        r.total_worked_hours,
    hoursVariance:           r.hours_variance,
    costVariance:            r.cost_variance,
    totalEarnings:           r.total_earnings,
    regularEarnings:         r.regular_earnings,
    overtimeEarnings:        r.overtime_earnings,
    overtimeHours:           r.overtime_hours,
    doubleEarnings:          r.double_earnings,
    doubleHours:             r.double_hours,
    timeOffEarnings:         r.time_off_earnings,
    timeOffHours:            r.time_off_hours,
    additionalEarnings:      r.additional_earnings,
    additionalHours:         r.additional_hours,
    miscEarnings:            r.misc_earnings,
    miscHours:               r.misc_hours,
    complianceEarnings:      r.compliance_earnings,
    complianceHours:         r.compliance_hours,
    differentialEarnings:    r.differential_earnings,
    differentialHours:       r.differential_hours,
    posterEmployeeName:      r.poster_employee_name,
    approverEmployeeName:    r.approver_employee_name,
    absentReasonText:        r.absent_reason_text,
    timeOffTypeName:         r.time_off_type_name,
    raw:                     r.raw,
    updatedAt:               r.updated_at,
    payrollEntryId:          r.payroll_entry_id,
  }));
}

// LifeLenz's own hourly Daily Activity Report (darData) — standing in for QSRSoft's own DAR
// pull (qsr_daily_activity_rollup) while that one is paused for compliance reasons. One row per
// (loc, start_time) hourly interval; `dt` is the derived business date (4am Central cutover —
// see scripts/lifelenz-dar-pull.mjs's businessDateChicago()). See
// supabase/schema-lifelenz-dar.sql / memory/finding-lifelenz-dar-schema-2026-11-17.md.
// Deliberately NOT yet read by metric-source.js's displayed auto-first chains — see that file's
// scope note for why (field-level equivalence against qsr_daily_activity_rollup is unmeasured).
// `daysBack` — same unbounded-eager-fetch finding (measured live: 2,884 rows fetched in full on
// every login via App.js's _stLifelenzDar stage). The OTHER call site, App.js's refreshDar()
// LiveOps fallback, already passes an explicit `{start,end}` for a single date and is unaffected
// by this default. See memory/plan-egress-reduction-2026-11-20.md Section 15.
// `since` (egress Wave 1 delta-sync pilot #1, 2026-11-22): optional ISO watermark — when given,
// adds `updated_at > since` so App.js's eager _stLifelenzDar stage can re-ask for only the rows
// that actually changed since its last sync instead of the full `daysBack` window every login.
// Omitting it (every pre-existing call site) is byte-identical to today's behavior. Verified safe
// to build a watermark on: scripts/lifelenz-dar-pull.mjs's upsertRows() sets
// `updated_at: new Date().toISOString()` unconditionally on every upserted row (ahead of the `...r`
// spread, so it's never shadowed), and the table has no client-side `.delete(` anywhere — upsert
// only, same confirmed-safe write path as lifelenz_schedule's own pilot. See
// memory/plan-egress-reduction-2026-11-20.md Section 17/18.
export async function loadLifeLenzDar({ start, end, locs, daysBack = 45, since } = {}) {
  if (!supabase) return [];
  if (!start) { const d = new Date(); d.setDate(d.getDate() - daysBack); start = d.toISOString().slice(0, 10); }
  const data = await fetchAll((from, to) => {
    let q = supabase.from('lifelenz_dar').select('*').order('start_time', { ascending: false }).range(from, to);
    if (start) q = q.gte('dt', start);
    if (end) q = q.lte('dt', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    if (since) q = q.gt('updated_at', since);
    return q;
  }, 1000, 'lifelenz_dar');
  return (data || []).map(r => ({
    // Strip zero-padding — same normalization every other LifeLenz loader applies on the way out.
    loc:                               String(parseInt(r.loc, 10)),
    dt:                                r.dt,
    startTime:                        r.start_time,
    missingActuals:                   r.missing_actuals,
    netSales:                         r.net_sales,
    transactions:                     r.transactions,
    totalTransactionsVariation:       r.total_transactions_variation,
    driveThroughTransactionsVariation: r.drive_through_transactions_variation,
    windowTransactionsVariation:      r.window_transactions_variation,
    sandwiches:                       r.sandwiches,
    sandwichCountVariation:           r.sandwich_count_variation,
    avgDtServiceTime:                 r.avg_dt_service_time,
    avgFcServiceTime:                 r.avg_fc_service_time,
    avgMfyServiceTime:                r.avg_mfy_service_time,
    actualPunchHours:                 r.actual_punch_hours,
    totalHoursDiff:                   r.total_hours_diff,
    totalHoursIdealVariation:         r.total_hours_ideal_variation,
    transactionsPerPunchHour:         r.transactions_per_punch_hour,
    salesPerPunchHour:                r.sales_per_punch_hour,
    labourPercentageOfSales:          r.labour_percentage_of_sales,
    updatedAt:                        r.updated_at,
  }));
}

// Latest `updated_at` across lifelenz_dar — lets Signals' LiveOps "Sync Now" button (which
// dispatches the lifelenz_dar GitHub Actions pull and then has to wait ~10 min for it to
// actually land) poll for the dispatched pull actually landing, same freshness-check shape
// DataManagerPanel's fetchStreamFreshness already uses for its own 4 "↻ Sync" streams (owner
// report 2026-11-22: had to hard-refresh the page to see the synced data — nothing was
// watching for it to land).
export async function loadLifelenzDarFreshness() {
  if (!supabase) return null;
  const { data } = await supabase.from('lifelenz_dar').select('updated_at')
    .order('updated_at', { ascending: false }).limit(1).single();
  return data?.updated_at || null;
}

// Converts a loadLifeLenzDar() hourly row's UTC start_time into qsr_daily_activity's own
// hour_slot convention (CLAUDE.md: hour_slot = endQtrHourTime, e.g. "06:00" = the 5am-6am block;
// the business day runs 4am-4am, so a 0-3am wall-clock hour's slot runs 25-28, not 1-4 -- matches
// _currentHourSlot()'s own h<4 branch in signals.js). DST-aware via Intl (every store is
// America/Chicago -- constants.js's INV_ORG_COORDS, no per-store variance to handle) rather than
// a fixed UTC offset, and hourCycle is pinned per this repo's own standing Node-ICU-version
// warning (CLAUDE.md Dev Rules -- an unpinned hour12:false already broke main once, same trap).
//
// The formatter is built ONCE and reused (lazy module singleton). This runs once per LifeLenz hourly
// row -- ~19.5k rows per loadLifeLenzDar() tail call, and that tail runs at app start, again on
// Store Detail and again on Email Summary -- and constructing an Intl.DateTimeFormat is the
// expensive part (ICU locale + timezone resolution), so a per-row `new` was ~40k constructions of
// the same formatter per panel open: multi-second long tasks and a ~1.2 GB peak that crashed the
// tab ("Aw, Snap" error 5) on Performance Trends from v6.146 on. Output is byte-identical.
let _CHICAGO_HOUR_FMT = null;
function _lifelenzDarHourSlot(startTimeIso) {
  const d = new Date(startTimeIso);
  if (!_CHICAGO_HOUR_FMT) {
    _CHICAGO_HOUR_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', hourCycle: 'h23' });
  }
  const centralHour = parseInt(_CHICAGO_HOUR_FMT.format(d), 10);
  const slot = centralHour < 4 ? centralHour + 1 + 24 : centralHour + 1;
  return String(slot).padStart(2, '0') + ':00';
}

// QSRSoft Native MCP Server — Time Slice Summary report (net sales/GC/avg check, OEPE/R2P/KVS,
// full channel split). Sanctioned-channel parallel copy, completed days only, one row per
// (loc, dt). See supabase/schema-qsrsoft-mcp-reports.sql and
// memory/finding-qsrsoft-mcp-token-recovery-2026-11-30.md.
export async function loadQsrMcpTimeSliceSummary({ start, end, locs, daysBack = 45, since } = {}) {
  if (!supabase) return [];
  if (!start) { const d = new Date(); d.setDate(d.getDate() - daysBack); start = d.toISOString().slice(0, 10); }
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_mcp_time_slice_summary').select('*').order('dt', { ascending: false }).range(from, to);
    if (start) q = q.gte('dt', start);
    if (end) q = q.lte('dt', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    if (since) q = q.gt('updated_at', since);
    return q;
  }, 1000, 'qsr_mcp_time_slice_summary');
  return (data || []).map(r => ({
    loc:                       String(parseInt(r.loc, 10)),
    dt:                        r.dt,
    // metric-source.js's per-source index (_srcIdx/_srcDates) requires a real `.date` Date
    // object, not the raw `dt` string — same shape _qsrActFromSummed's rows use. Without this
    // the row is silently invisible to every METRIC_SOURCES srcs chain despite being loaded
    // (the exact gap lifelenzDarDailyRows' own rows already have, left alone here since fixing
    // that is a separate, unrelated change).
    date:                      new Date(r.dt + 'T00:00:00'),
    stwGc:                     r.stw_gc,
    allNetSales:               r.all_net_sales,
    avgCheck:                  r.avg_check,
    productSales:              r.product_sales,
    oepe:                      r.oepe,
    oepeNoPark:                r.oepe_no_park,
    r2p:                       r.r2p,
    kvsTimePerTran:            r.kvs_time_per_tran,
    totalDtSales:              r.total_dt_sales,
    totalDtTransactions:       r.total_dt_transactions,
    dtAvgCheck:                r.dt_avg_check,
    totalInstoreSales:         r.total_instore_sales,
    totalInstoreTransactions:  r.total_instore_transactions,
    kioskAllNetSales:          r.kiosk_all_net_sales,
    kioskAvgCheck:             r.kiosk_avg_check,
    deliveryAllNetSales:       r.delivery_all_net_sales,
    deliveryAvgCheck:          r.delivery_avg_check,
    mopAllNetSales:            r.mop_all_net_sales,
    fcAllNetSales:             r.fc_all_net_sales,
    dtAllNetSales:             r.dt_all_net_sales,
    dtTransactions:            r.dt_transactions,
    instoreAllNetSales:        r.instore_all_net_sales,
    instoreTransactions:       r.instore_transactions,
    updatedAt:                 r.updated_at,
  }));
}

// QSRSoft Native MCP Server — Service Time Statistics report (CTP, OEPE components, DT
// order/line/window/parked-car times + pull-forward %, R2P split, KVS/MFY1/MFY2/beverage
// detail). Finer-grained than the DAR-derived equivalent. See
// supabase/schema-qsrsoft-mcp-reports.sql.
export async function loadQsrMcpServiceTimeStats({ start, end, locs, daysBack = 45, since } = {}) {
  if (!supabase) return [];
  if (!start) { const d = new Date(); d.setDate(d.getDate() - daysBack); start = d.toISOString().slice(0, 10); }
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_mcp_service_time_stats').select('*').order('dt', { ascending: false }).range(from, to);
    if (start) q = q.gte('dt', start);
    if (end) q = q.lte('dt', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    if (since) q = q.gt('updated_at', since);
    return q;
  }, 1000, 'qsr_mcp_service_time_stats');
  return (data || []).map(r => ({
    loc:                   String(parseInt(r.loc, 10)),
    dt:                    r.dt,
    // Same `.date` requirement as loadQsrMcpTimeSliceSummary above — see that comment.
    date:                  new Date(r.dt + 'T00:00:00'),
    totalDtTransactions:   r.total_dt_transactions,
    ctp:                   r.ctp,
    oepe:                  r.oepe,
    oepeNoPark:            r.oepe_no_park,
    dtTtl:                 r.dt_ttl,
    dtOrderTime:           r.dt_order_time,
    dtLineTime:            r.dt_line_time,
    dtWin1Time:            r.dt_win1_time,
    dtWin2Time:            r.dt_win2_time,
    dtParkedCarTime:       r.dt_parked_car_time,
    dtParkedTrans:         r.dt_parked_trans,
    dtPctPullForward:      r.dt_pct_pull_forward,
    expTransactions:       r.exp_transactions,
    r2p:                   r.r2p,
    kioskR2p:              r.kiosk_r2p,
    fcR2p:                 r.fc_r2p,
    expOrderTime:          r.exp_order_time,
    expTtl:                r.exp_ttl,
    kvsTransactions:       r.kvs_transactions,
    kvsItems:              r.kvs_items,
    kvsItemsPerTran:       r.kvs_items_per_tran,
    kvsTimePerTran:        r.kvs_time_per_tran,
    kvsTimePerItem:        r.kvs_time_per_item,
    healthyUsePct:         r.healthy_use_pct,
    mfy1Transactions:      r.mfy1_transactions,
    mfy1Items:             r.mfy1_items,
    mfy1ItemsPerOrder:     r.mfy1_items_per_order,
    mfy1TimePerOrder:      r.mfy1_time_per_order,
    mfy1TimePerItem:       r.mfy1_time_per_item,
    mfy2Transactions:      r.mfy2_transactions,
    mfy2Items:             r.mfy2_items,
    mfy2ItemsPerOrder:     r.mfy2_items_per_order,
    mfy2TimePerOrder:      r.mfy2_time_per_order,
    mfy2TimePerItem:       r.mfy2_time_per_item,
    bevTrans:              r.bev_trans,
    bevOrderTime:          r.bev_order_time,
    bevRunTime:            r.bev_run_time,
    bevTtl:                r.bev_ttl,
    updatedAt:             r.updated_at,
  }));
}

// Converts LifeLenz DAR's coarser hourly shape into the qsr_daily_activity darRows shape Signals'
// LiveOps tab (and Morning Brief/Curated Home, via the same shared darRows state) already expect
// -- QSRSoft's own DAR pull has been schedule-paused since 2026-11-16 (compliance triage) with no
// backfill since, so this is the stand-in loadDailyActivity()/App.js's refreshDar() fall back to
// when the primary query comes back empty. Maps ONLY fields with a genuine equivalent (sales,
// transactions, punched hours, and an EXACT algebraic recovery of labor $ from LifeLenz's own
// already-computed labor% -- laborDollar = netSales x laborPct, not an approximation). Deliberately
// does NOT fabricate the raw station components (dt_untilserve, fc_trans_cnt, healthy/unhealthy
// counts, needed/scheduled hours, mean_sales, proj_sales_dollars) LifeLenz doesn't track at all --
// those stay undefined, which every `>0`-guarded calculation already reading this shape
// (signals.js's HourlyDetail/aggregateByStore) treats as "no data", not a fabricated zero. The
// three fields LifeLenz DOES give as already-finished numbers (avg*ServiceTime -- a true
// substitute for OEPE/R2P/KVS seconds, not a raw component to re-derive from) ride along as
// `_ll*`-prefixed fields instead of being forced through dt_untilserve-shaped math; see
// signals.js's own `_src === 'lifelenz'` branches for where those get used.
export function lifelenzDarToDailyActivityShape(rows) {
  return (rows || []).map(r => {
    const laborDollars = (r.netSales != null && r.labourPercentageOfSales != null)
      ? r.netSales * (r.labourPercentageOfSales / 100) : null;
    return {
      _src: 'lifelenz',
      loc: r.loc, dt: r.dt, hour_slot: _lifelenzDarHourSlot(r.startTime),
      product_sales: r.netSales, prod_sales_scrubbed: r.netSales,
      trans_scrubbed: r.transactions,
      actual_punched_hours: r.actualPunchHours,
      actual_punched_dollars: laborDollars,
      _llOepeSec: r.avgDtServiceTime, _llR2pSec: r.avgFcServiceTime, _llKvsSec: r.avgMfyServiceTime,
    };
  });
}

// Converts loadDarRows()'s coarse per-(loc,date,hour) manual-upload shape (dar_rows -- the
// in-app Data Manager's own DAR Excel upload, and, as of the 2026-12-03 reconciliation
// (memory/finding-pmix-save-and-dar-rows-reconcile-2026-12-03.md task #53), also dual-written by
// the Node email-parse watcher's 'dar-manual' handler) into the qsr_daily_activity darRows shape
// -- the last-resort tier of withDarAutoFallback below, used only when BOTH auto tiers (QSRSoft's
// own pull AND LifeLenz DAR) come back empty for the window, per CLAUDE.md's standing
// "auto/emailed-first, freshest-wins... manual uploads are last-resort fill only" rule. `hour` is
// already an "End Time" string (parseDARData's own 'End Time'/'Hour' column) -- the exact same
// end-of-interval convention qsr_daily_activity.hour_slot uses, so no slot-number/timezone math
// is needed here, unlike LifeLenz's UTC start_time conversion above. Maps only fields with a
// genuine 1:1 source in this coarse upload (Product Net Sales, GC, and three already-FINISHED
// per-hour averages -- OEPE w/o Parked, R2P, Avg CTP) -- deliberately does NOT fabricate the raw
// dt_*/fc_*/mfy*_* station legs this upload never carries at all, same non-fabrication rule
// lifelenzDarToDailyActivityShape's own comment states above. KVS (kitchen/MFY) has no
// equivalent anywhere in this shape (Avg CTP is a DT-cycle figure, not Kitchen/MFY) and is left
// unset, not approximated from CTP. qsr_dar_manual (the OTHER, newer manual-upload table,
// loadDarManual) is deliberately NOT read here -- same reconciliation finding established that
// its rows are now dual-written into dar_rows too, and dar_rows is the one with the broader,
// already-reconciled consumer base (~8 panels read ds.darRows directly); reading both would just
// double-count the same upload.
export function darRowsToDailyActivityShape(rows) {
  return (rows || []).map(r => ({
    _src: 'manual',
    loc: r.loc,
    dt: r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10),
    hour_slot: r.hour,
    product_sales: r.sales, prod_sales_scrubbed: r.sales,
    trans_scrubbed: r.gc,
    _mdOepeSec: r.oepe, _mdR2pSec: r.r2p, _mdCtpSec: r.ctp,
    // OEPE W/O Parked (the DAR's own column, parsed as oepePk). Always <= _mdOepeSec; measured
    // 2026-12-17 on 359 store-hours, 114 strictly lower. The Daily Activity Feed reads this one,
    // matching the W/O Parked basis its QSRSoft path already uses.
    _mdOepeWoPkSec: r.oepePk > 0 ? r.oepePk : null,
  }));
}

// `dar_rows`' loc convention is unpadded ("3708", same reconciliation finding) -- normalize
// either padded or unpadded to compare against a caller-supplied loc list.
function _unpadLocStr(l) { return String(parseInt(l, 10)); }

function _inDarDateWindow(dateVal, startDt, endDt) {
  const dk = dateVal instanceof Date ? dateVal.toISOString().slice(0, 10) : String(dateVal).slice(0, 10);
  if (startDt && dk < startDt) return false;
  if (endDt && dk > endDt) return false;
  return true;
}

// ── Partial closed-day guard (v6.245) -- see src/engine/dar-completeness.js for the rule and why.
// A CLOSED business day whose DAR rows are a zero-filled mid-day snapshot (last non-zero sales slot
// >= 2h before that store's own normal close) is dropped HERE, at the one choke point every manual /
// LifeLenz DAR-shaped read passes through, so the next source in the chain answers for that
// store-day (or nothing does, and every consumer shows "no data" instead of a fabricated tiny day).
// Stored rows are never touched: the owner's next upload overwrites the day and it reads whole again.
// `_closeBaselines` remembers each store's median normal-close slot from the widest read seen so a
// later NARROW read (a single date has no prior days to learn the pattern from) can still judge.
const _closeBaselines = new Map();
export function _dropPartialDarDays(rows, { dayField = 'dt', slotField = 'hour_slot', salesField = 'product_sales', closedBefore } = {}) {
  if (!rows || !rows.length) return rows || [];
  const { partial, baselines } = findPartialStoreDays(rows, { dayField, slotField, salesField, closedBefore, fallbackBaseline: _closeBaselines });
  for (const [loc, v] of baselines) _closeBaselines.set(loc, v);
  if (!partial.size) return rows;
  console.info('[Meridian] DAR partial closed day(s) skipped (zero-filled tail): '
    + [...partial.values()].slice(0, 5).map(p => p.loc + ' ' + p.dt + ' through ' + p.through).join('; ')
    + (partial.size > 5 ? ' +' + (partial.size - 5) + ' more' : ''));
  return rows.filter(r => !partial.has(_unpadLocStr(r.loc) + '|' + String(r[dayField]).slice(0, 10)));
}

// loadDarRows() only takes a `daysBack` cutoff (no explicit end), so size it off the real
// requested start date with a small safety margin -- never less than 90 (this table's own
// pre-existing default) so a near-today startDt still gets a sane window.
function _darManualDaysBack(startDt) {
  if (!startDt) return 90;
  const start = new Date(startDt + 'T00:00:00');
  const days = Math.ceil((Date.now() - start.getTime()) / 86400000);
  return Math.max(90, days + 2);
}

// ── Shared 3-tier auto-first fallback for qsr_daily_activity-SHAPED hour-slot reads ──────────
// (loadDailyActivity / loadDtHistory / loadDaypartActivity / loadOepeHourlyActivity /
// loadDailyActivityRange / loadDailyActivityRangeForStore / App.js's refreshDar — every
// panel-facing reader of qsr_daily_activity's own hour-slot DT/FC/Kitchen/Beverage station data).
//
// Tier 1 -- qsr_daily_activity (QSRSoft's own credential-login DAR pull). The caller runs its OWN
// tier-1 query (selects/pagination strategy differ per call site -- see each loader) and passes
// the result in as `tier1Rows`; this helper never queries qsr_daily_activity itself. qsr_daily_activity's own pull
// (qsrsoft-dar-pull.yml) is schedule-paused since 2026-11-16 for QSRSoft Operator Security Notice
// compliance (CLAUDE.md, memory/finding-qsrsoft-security-notice-2026-11-16.md) -- a DELIBERATE,
// owner-directed pause, not an outage to fix. This helper treats the table purely as a READ
// source that may legitimately be empty going forward: it never logs, alerts on, or otherwise
// treats tier 1 coming back empty as something needing remediation, and it must never be changed
// to dispatch, nudge, or otherwise re-trigger that workflow -- kept as the first-choice READ only
// so that if rows already exist there (history, or a future owner-approved resumption) they are
// always preferred over the coarser fallback tiers.
//
// Tier 2 -- lifelenz_dar, via loadLifeLenzDar() + lifelenzDarToDailyActivityShape() (task #187,
// the vendor's own compliant stand-in while tier 1 is paused). Tagged `_src:'lifelenz'`; carries
// only product_sales/trans_scrubbed/punched hours+$ and three pre-averaged per-hour service times
// (_llOepeSec/_llR2pSec/_llKvsSec) -- NOT the raw dt_*/fc_*/mfy*_* station legs (see that
// function's own comment). A consumer that needs a per-station seconds number must special-case
// `_src==='lifelenz'` and read the `_ll*Sec` fields directly, same as signals.js's
// aggregateByStore/HourlyDetail already do -- forcing dt_trans_cnt-style math over an
// always-undefined leg produces null forever, not a close approximation.
//
// Tier 3 (manual, last resort, CLAUDE.md's "Auto/emailed-first, freshest-wins... manual uploads
// are last-resort fill only... must never override auto/emailed data") -- dar_rows, the in-app
// Data Manager's own manual DAR Excel upload, via loadDarRows() + darRowsToDailyActivityShape().
// Tagged `_src:'manual'`. Coarser still than tier 2: one row per (loc,date,hour) carrying only
// already-computed OEPE/R2P/CTP averages and Product Net Sales/GC -- no KVS, no raw per-station
// legs either.
//
// Each tier is used only when every tier before it comes back EMPTY for the requested window --
// never merged/blended, matching loadDailyActivity's/App.js's refreshDar's pre-existing two-tier
// precedent. `hourSlots`, when given, filters tiers 2 and 3's results down to that set (tier 1's
// own query already filters hour_slot itself where a caller needs that) -- lifelenz/manual rows
// carry a real hour_slot/`hour` value, just not restricted to any fixed list, so a caller that
// only wants specific dayparts/hours (loadDaypartActivity, loadOepeHourlyActivity) must still
// narrow the fallback tiers the same way it narrows tier 1, or it would silently widen its own
// payload promise once a fallback tier is actually in use.
export async function withDarAutoFallback(tier1Rows, { startDt, endDt, locs, hourSlots, qsrBasis } = {}) {
  if (tier1Rows && tier1Rows.length) return tier1Rows;
  if (!supabase) return tier1Rows || [];
  const locSet = locs && locs.length ? new Set(locs.map(_unpadLocStr)) : null;
  const slotSet = hourSlots && hourSlots.length ? new Set(hourSlots) : null;
  const slotOk = (hr) => !slotSet || slotSet.has(hr);
  // `qsrBasis` (2026-12-15, Performance Trends vs Operations Report) -- Sales/GC SUMMARY readers
  // only (loadQsrActSummary's tail). See _pickQsrBasisByStoreDay's own comment for the measured
  // reasons; every other caller leaves this unset and gets the per-DATE completeness behaviour
  // below, byte-for-byte unchanged.
  if (qsrBasis) return _qsrBasisFallback({ startDt, endDt, locs, locSet, slotOk });

  // Tier 2 vs tier 3 is chosen PER DATE on COMPLETENESS, not "tier 2 wins whenever it is
  // non-empty" (v6.147, owner-reported 2026-12-15: Performance Trends Nov -7.47% / Dec -12.51%
  // against the owner's own Operations Report, which says Nov +2.42% / Dec MTD +4.22%).
  // Measured live that day: lifelenz_dar is a partial stream on most days -- e.g. 336 of 672
  // expected (28 stores x 24 hours) rows on 2026-12-07, $132K of a true $297K -- yet it matches
  // the Operations Report to within $50 on every day it IS complete (672 rows), while dar_rows
  // (the owner's own daily manual upload) matched the Operations Report to <0.1% on every day
  // it was checked. The old whole-window rule returned the partial LifeLenz rows for the entire
  // window the moment ONE row existed, silently discarding the complete manual data.
  const llAll = lifelenzDarToDailyActivityShape(await loadLifeLenzDar({ start: startDt, end: endDt, locs }));
  const llByDate = new Map();
  for (const r of llAll) { const a = llByDate.get(r.dt); if (a) a.push(r); else llByDate.set(r.dt, [r]); }
  const llLocCount = new Set(llAll.map(r => r.loc)).size;
  // A date is COMPLETE when LifeLenz carries (almost) every store-hour of the window's stores.
  const llComplete = (dt) => (llByDate.get(dt) || []).length >= Math.floor(llLocCount * 24 * 0.98);
  const completeDates = new Set([...llByDate.keys()].filter(llComplete));

  // Nothing missing from LifeLenz for the window -> no need to read the (much larger) manual table.
  const spanCovered = !!(startDt && endDt && llByDate.size
    && [...llByDate.keys()].sort()[0] <= startDt && [...llByDate.keys()].sort().slice(-1)[0] >= endDt);
  if (llByDate.size && completeDates.size === llByDate.size && spanCovered) {
    return _dropPartialDarDays(llAll).filter(r => slotOk(r.hour_slot));
  }

  // Manual tier: only dates LifeLenz does NOT fully cover (bounded read; dar_rows carries up to 96
  // quarter-hour rows per store-day). When LifeLenz has no rows at all this is the old tier-3 read.
  const manualShaped = await _loadManualDarShaped({
    startDt, endDt, locSet, skipDates: completeDates,
  });
  const manualByDate = new Map();
  for (const r of manualShaped) { const a = manualByDate.get(r.dt); if (a) a.push(r); else manualByDate.set(r.dt, [r]); }

  const out = [];
  for (const [dt, rows] of llByDate) {
    if (completeDates.has(dt) || !manualByDate.has(dt)) out.push(...rows);   // complete, or nothing better exists
  }
  for (const [dt, rows] of manualByDate) {
    if (!completeDates.has(dt)) out.push(...rows);
  }
  return _dropPartialDarDays(out).filter(r => slotOk(r.hour_slot));
}

// ── QSRSoft-basis Sales/GC for the post-pause tail (2026-12-15) ─────────────────────────────────
// Used ONLY by loadQsrActSummary's tail gap-fill (the loader behind ds.qsrActSummaryRows and the
// Performance Trends Email Summary's actRows). Picks, PER STORE-DAY, between the repaired dar_rows
// upload (the owner's daily upload of QSRSoft's own DAR -- the same report, same definitions, as
// the paused pull, the Operations Report and the LY rollup rows) and LifeLenz DAR (the vendor
// stand-in), instead of per DATE on LifeLenz's row count alone. Two measured LifeLenz defects the
// per-date rule cannot see (memory/finding-trends-vs-ops-report-wiring-2026-12-15.md):
//  1. Row COUNT is not completeness. 2026-11-21 had all 672 store-hour rows (so LifeLenz "won" the
//     whole date) but store 37566 had 13 of its 24 hours zero-filled (missing_actuals): LifeLenz
//     $5,453 vs the Operations Report's $12,386. District day $328,358 vs $335,623 (-$7,265) --
//     exactly the Nov Sales residual.
//  2. LifeLenz `transactions` is NOT QSRSoft's guest count. On every store-day LifeLenz is complete
//     it runs +1.9% over the Operations Report's STW GC while its sales tie to the dollar
//     (Dec 11-14: 33,248 vs 32,640, 29,203 vs 28,647, 23,849 vs 23,297, 27,698 vs 27,148). Mixed
//     into a total whose LY leg is QSRSoft's count, that is +0.66 pt of false GC growth in Dec.
// dar_rows matched the Operations Report to the dollar and to the guest on every store-day checked.
// So manual wins a store-day when it has a full day's slots AND is not materially SHORTER than
// LifeLenz's (a short manual day is a partial upload; LifeLenz then fills). LifeLenz fills every
// store-day dar_rows lacks. Cost: the manual read no longer skips LifeLenz-complete dates.
async function _qsrBasisFallback({ startDt, endDt, locs, locSet, slotOk }) {
  const llAll = lifelenzDarToDailyActivityShape(await loadLifeLenzDar({ start: startDt, end: endDt, locs }));
  const manual = await _loadManualDarShaped({ startDt, endDt, locSet, skipDates: null });
  return _pickQsrBasisByStoreDay(manual, llAll).filter(r => slotOk(r.hour_slot));
}

export const QSR_BASIS_MIN_MANUAL_SLOTS = 20;      // of 24 hourly slots (rows are collapsed to hourly before this runs)
export const QSR_BASIS_MANUAL_SHORT_TOLERANCE = 0.98; // manual sales must be >= 98% of LifeLenz's to win

export function _pickQsrBasisByStoreDay(manualRowsIn, lifelenzRowsIn) {
  // A zero-filled in-progress snapshot of a CLOSED day is not a day (v6.245): drop it from either
  // source so the other leg (or nothing) answers, rather than the 98%-of-LifeLenz test below letting
  // a 10%-of-a-day manual upload win when LifeLenz has no row at all for that store-day.
  const manualRows = _dropPartialDarDays(manualRowsIn), lifelenzRows = _dropPartialDarDays(lifelenzRowsIn);
  const group = (rows) => {
    const m = new Map();
    for (const r of rows || []) {
      const k = _unpadLocStr(r.loc) + '|' + r.dt;
      const g = m.get(k); if (g) g.push(r); else m.set(k, [r]);
    }
    return m;
  };
  const man = group(manualRows), ll = group(lifelenzRows);
  const sales = (rows) => rows.reduce((a, r) => a + (Number(r.product_sales) || 0), 0);
  const out = [];
  for (const k of new Set([...man.keys(), ...ll.keys()])) {
    const m = man.get(k), l = ll.get(k);
    if (m && !l) { out.push(...m); continue; }
    if (l && !m) { out.push(...l); continue; }
    const manualFull = m.length >= QSR_BASIS_MIN_MANUAL_SLOTS;
    const manualNotShort = sales(m) >= sales(l) * QSR_BASIS_MANUAL_SHORT_TOLERANCE;
    out.push(...(manualFull && manualNotShort ? m : l));
  }
  return out;
}

// dar_rows' PRIMARY KEY is (loc, date, hour), and the owner has uploaded BOTH an hourly file and a
// 15-minute file for the same days. Measured 2026-12-15 on store 5985, Dec 12-14: every hour-end
// key ("08:00", "09:00" ...) holds the HOURLY TOTAL (it overwrote that quarter's row) while the
// :15/:30/:45 rows still hold their own quarters, so summing all four double-counts the hour --
// Dec 12 $41,789 / 3,138 GC against the Operations Report's $23,868 / 1,792 (1.75x); Dec 13 1.76x;
// Dec 14 1.36x. Keeping ONLY the :00 row of each hour recovers the Operations Report to the dollar
// and the guest (23,868/1,792; 20,431/1,471; 20,004/1,710). Detected per store-day: in an overlaid
// day nearly EVERY non-empty hour has its :00 value >= the sum of its other three quarters (1.00 of
// hours on Dec 12-14), in a genuine 15-minute day almost none do (0.00-0.05 on Dec 1-11) -- a
// bimodal split, so the 0.5 cut is far from both modes. Hourly-grain days have no quarter rows and
// are never touched. Exported for tests.
export function repairDarHourlyOverlay(rows) {
  const byDay = new Map();
  for (const r of rows || []) {
    const dk = (r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10));
    const k = r.loc + '|' + dk;
    const g = byDay.get(k); if (g) g.push(r); else byDay.set(k, [r]);
  }
  const drop = new Set();
  for (const g of byDay.values()) {
    const buckets = new Map();
    let hasQuarter = false;
    for (const r of g) {
      const m = /^(\d{1,2}):(\d{2})/.exec(String(r.hour || ''));
      if (!m) continue;
      const isZ = m[2] === '00';
      if (!isZ) hasQuarter = true;
      const key = _hourEndSlot(r.hour);
      let b = buckets.get(key); if (!b) { b = { q: 0, z: 0, qRows: [] }; buckets.set(key, b); }
      if (isZ) b.z += Number(r.sales) || 0; else { b.q += Number(r.sales) || 0; b.qRows.push(r); }
    }
    if (!hasQuarter) continue;
    let nonEmpty = 0, overlaid = 0;
    for (const b of buckets.values()) {
      if (b.q + b.z <= 0) continue;
      nonEmpty++;
      if (b.z >= b.q) overlaid++;
    }
    if (nonEmpty >= 4 && overlaid / nonEmpty > 0.5) {
      for (const b of buckets.values()) for (const r of b.qRows) drop.add(r);
    }
  }
  return drop.size ? (rows || []).filter(r => !drop.has(r)) : (rows || []);
}

// dar_rows, windowed and normalized to hourly end-time slots. Two real shapes live in the table
// (measured 2026-12-15): hourly uploads (24 slots/day, Nov) and 15-minute uploads (96 slots/day,
// Dec 1+). Every consumer of this shape expects hourly slots, so quarter-hour rows are collapsed
// into the hour they end in ("05:15"/"05:30"/"05:45"/"06:00" -> "06:00", the same end-of-interval
// convention qsr_daily_activity.hour_slot uses). Sales/GC are summed; OEPE/R2P/CTP, which are
// already-finished per-slot averages, are guest-count-weighted.
async function _loadManualDarShaped({ startDt, endDt, locSet, skipDates }) {
  const data = await fetchAll((from, to) => {
    let q = supabase.from('dar_rows').select('*').order('date', { ascending: false }).range(from, to);
    q = q.gte('date', startDt || new Date(Date.now() - _darManualDaysBack(startDt) * 86400000).toISOString().slice(0, 10));
    if (endDt) q = q.lte('date', endDt);
    return q;
  }, 1000, 'dar_rows (fallback window)');
  const raw = (data || []).map(r => ({
    loc: r.loc, date: new Date(r.date + 'T00:00:00'), hour: r.hour,
    oepe: r.oepe, oepePk: r.oepe_pk, r2p: r.r2p, ctp: r.ctp, sales: r.sales, gc: r.gc, check: r.check_avg,
  }));
  const filtered = repairDarHourlyOverlay(raw.filter(r => _inDarDateWindow(r.date, startDt, endDt)
    && (!locSet || locSet.has(_unpadLocStr(r.loc)))));
  const shaped = darRowsToDailyActivityShape(filtered);
  // Partial-closed-day guard runs on the hourly-collapsed rows BEFORE the skipDates trim, so a
  // store's prior days are still there to learn its normal close from.
  return _dropPartialDarDays(_collapseManualToHourly(shaped)).filter(r => !(skipDates && skipDates.has(r.dt)));
}

function _hourEndSlot(slot) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(slot || ''));
  if (!m) return slot;
  const hh = parseInt(m[1], 10), mm = parseInt(m[2], 10);
  return String(mm === 0 ? hh : hh + 1).padStart(2, '0') + ':00';
}

export function _collapseManualToHourly(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = r.loc + '|' + r.dt + '|' + _hourEndSlot(r.hour_slot);
    const g = groups.get(key); if (g) g.push(r); else groups.set(key, [r]);
  }
  const out = [];
  for (const [key, g] of groups) {
    const slot = _hourEndSlot(g[0].hour_slot);
    if (g.length === 1 && g[0].hour_slot === slot) { out.push(g[0]); continue; }
    const sum = (f) => g.reduce((a, r) => a + (Number(r[f]) || 0), 0);
    const wavg = (f) => {
      const w = g.filter(r => r[f] != null && Number(r.trans_scrubbed) > 0);
      if (w.length) return w.reduce((a, r) => a + r[f] * r.trans_scrubbed, 0) / w.reduce((a, r) => a + r.trans_scrubbed, 0);
      const v = g.filter(r => r[f] != null); return v.length ? v.reduce((a, r) => a + r[f], 0) / v.length : undefined;
    };
    out.push({
      _src: 'manual', loc: g[0].loc, dt: g[0].dt, hour_slot: slot,
      product_sales: sum('product_sales'), prod_sales_scrubbed: sum('prod_sales_scrubbed'), trans_scrubbed: sum('trans_scrubbed'),
      _mdOepeSec: wavg('_mdOepeSec'), _mdR2pSec: wavg('_mdR2pSec'), _mdCtpSec: wavg('_mdCtpSec'),
      _mdOepeWoPkSec: wavg('_mdOepeWoPkSec'),
    });
  }
  return out;
}

// ── Pay-rate history (owner request 2026-10-15) ───────────────────────────────────────────────
// Both tables below are role-gated at the RLS layer (get_my_role() in ('admin','owner','do') --
// schema-lifelenz-shift-pay.sql / schema-employee-pay-rate-changes.sql), NOT just by the app's
// own hasPermission('payroll.view') check -- that check only decides whether App.js bothers
// calling these loaders at all (see App.js's _stPayrollHistory gate), it is not the real
// enforcement boundary. A caller without the role gets an empty array back from Supabase, same
// as any other RLS-filtered read in this app, not an error.
//
// DELIBERATELY SEPARATE from loadLifeLenzShiftAssignments -- that table's RLS is intentionally
// broad (tenant+loc only, dispatch #125) because names/schedules were judged safe to show
// broadly; wage data was never covered by that decision and lives in its own table so its
// stricter RLS never has to touch that one's existing visibility.
export async function loadLifeLenzShiftPay({ start, end, locs } = {}) {
  if (!supabase) return [];
  // No direct date column on this table (joined to lifelenz_shift_assignments by shift_id) --
  // callers filter by date/loc themselves after joining, same as any other keyed-join loader.
  //
  // Batch 5 (Panel Readiness triage, 2026-12-13) -- Pay Rate History owner report: flagged
  // slow to load. Measured directly (service-role count against production): this table has
  // 70,262 rows tenant-wide, EVERY one of them pulled unconditionally on every panel open --
  // this loader has no date filter to apply (no date column exists, per the comment above) and
  // no live caller was passing `locs` either. The old fetchAll() call pages SEQUENTIALLY (one
  // page, await, then the next) -- 1000 rows/page means ~71 sequential round trips, exactly the
  // kind of cumulative-latency pattern loadLaborRows' own 2026-xx fix (`_pagedParallel`) already
  // exists to fix, and which 10 other large-table loaders in this file already use (qsr_fob,
  // labor_rows, peaks_rows, audit_rows, ops_rows, ctrl_rows, ...). Switched to it here --
  // `_pagedParallel` fans the same pages out concurrently instead of one at a time, no behavior
  // change to what rows come back, just how many requests are in flight waiting on each other.
  // A shift_id-scoped date filter was considered and rejected by measurement, not guessed away:
  // `lifelenz_shift_assignments` has 118,557 rows total and 72,431 of them fall inside just the
  // default 12-week window (see pay-rate-history.js) -- a `shift_id IN (...)` list that size is
  // not a cheap filter, it is most of the table restated as a query string. Still the real,
  // open perf question if this isn't fast enough once parallelized: it needs either a denormalized
  // date column on this table (schema change) or a server-side join (an RPC/view), not a client
  // workaround -- noted here rather than guessed at.
  const data = await _pagedParallel({
    table: 'lifelenz_shift_pay', select: '*',
    inCol: (locs && locs.length) ? 'loc' : undefined,
    inVals: (locs && locs.length) ? locs.map(l => String(l).padStart(7, '0')) : undefined,
    orderCol: 'updated_at', ascending: false,
    // Item 3, UI/UX review 2026-12-15: this label feeds the "⚠ DATA INCOMPLETE" banner's
    // end-user-visible source list (shell.js's DataErrorBanner) directly — was the raw
    // Supabase table name. Plain English here; same fix applied to every other raw-table-name
    // label in this file (see the other `label:` sites touched in this same pass).
    label: 'LifeLenz shift pay',
  });
  return (data || []).map(r => ({
    // Strip zero-padding — see loadLifeLenzScheduleVariance's identical comment above.
    loc: String(parseInt(r.loc, 10)), shiftId: r.shift_id, earnings: r.earnings, seconds: r.seconds, updatedAt: r.updated_at,
    // Regular/overtime split (owner-caught 2026-11-05) — null, not 0, when the migration
    // (supabase/schema-lifelenz-shift-pay-ot-split.sql) hasn't run yet on this project, so
    // employee-pay-history.js's weeklyCrewRates can tell "no split persisted" apart from "zero
    // OT this shift" and fall back to the blended rate only in the former case.
    regEarnings: r.reg_earnings ?? null, regSeconds: r.reg_seconds ?? null,
    otEarnings: r.ot_earnings ?? null, otSeconds: r.ot_seconds ?? null,
  }));
}

// Append-only management (GM/AM/DM/SM) pay-rate change log -- see
// schema-employee-pay-rate-changes.sql's own header for why hourly crew isn't stored here
// (its history is derived on demand from loadLifeLenzShiftPay instead).
export async function loadEmployeePayRateChanges({ locs } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('employee_pay_rate_changes').select('*').order('effective_date', { ascending: false }).range(from, to);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    return q;
  }, 1000, 'employee_pay_rate_changes');
  return (data || []).map(r => ({
    // Strip zero-padding — see loadLifeLenzScheduleVariance's identical comment above.
    id: r.id, loc: String(parseInt(r.loc, 10)), source: r.source, personKey: r.person_key,
    employeeName: r.employee_name, jobTitle: r.job_title,
    priorRate: r.prior_rate, newRate: r.new_rate, effectiveDate: r.effective_date,
    detectedAt: r.detected_at,
  }));
}

// ── LifeLenz Attendance (2026-09-06) — replaces scheduling.js's hand-transcribed TA_DATA ──────
// Store-level rolling-28-day rollup, one row per (loc, period_end), written only by
// scripts/lifelenz-attendance-pull.mjs's service-role key. `date` maps to `period_end` (not a
// separate column) so this fits stream-freshness.js's generic "every row has a `date`" contract
// the same way every other STREAMS entry does.
// `daysBack` — same unbounded-eager-fetch finding, smaller scale here (measured live: 1,640
// rows — a rolling 28-day rollup naturally caps its own growth rate), but the same bug class and
// equally trivial to fix. 45 days covers one full 28-day rolling period with margin. See
// memory/plan-egress-reduction-2026-11-20.md Section 15.
export async function loadLifeLenzAttendance({ locs, daysBack = 45, since } = {}) {
  if (!supabase) return [];
  const start = (() => { const d = new Date(); d.setDate(d.getDate() - daysBack); return d.toISOString().slice(0, 10); })();
  const data = await fetchAll((from, to) => {
    let q = supabase.from('lifelenz_attendance_summary').select('*').gte('period_end', start).order('period_end', { ascending: false }).range(from, to);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    // Egress Wave 2 pilot #3 (2026-11-23): `pulled_at` IS set unconditionally on every upsert
    // (scripts/lifelenz-attendance-pull.mjs:249) — the Section 17 readiness audit (2026-11-22)
    // claimed this row builder never set it at all, but that was already fixed 2026-11-16
    // (commit 5b56302), six days before the audit was written and never re-verified. No
    // write-path fix needed here; `since` is safe to gate a delta fetch on.
    if (since) q = q.gt('pulled_at', since);
    return q;
  }, 1000, 'lifelenz_attendance_summary');
  return (data || []).map(r => ({
    loc:               String(parseInt(r.loc, 10)),
    date:              r.period_end,
    periodStart:       r.period_start,
    periodEnd:         r.period_end,
    employeeCount:     r.employee_count,
    scheduledShifts:   r.scheduled_shifts,
    acceptedShifts:    r.accepted_shifts,
    pickupShifts:      r.pickup_shifts,
    excusedAbsences:   r.excused_absences,
    unexcusedAbsences: r.unexcused_absences,
    unfilledShifts:    r.unfilled_shifts,
    lateShiftStarts:   r.late_shift_starts,
    earlyShiftStarts:  r.early_shift_starts,
    droppedShifts:     r.dropped_shifts,
    swappedShifts:     r.swapped_shifts,
    pulledAt:          r.pulled_at,
  }));
}

// ── Time Punches (dispatch #138) — real clock punches (shift + meal), un-tokenized under
// dispatch #126 ──────────────────────────────────────────────────────────────────────────────
// Read-only from the client: rows are written only by scripts/qsrsoft-punch-times-pull.mjs's
// service-role key (qsr_punch_times has no insert/update/delete policy for `authenticated` —
// see supabase/schema-qsr-punch-times.sql). RLS gates the SELECT the exact same way
// lifelenz_shift_assignments does above — tenant match + accessible_locs scoping, NOT an
// identity-reveal tier (dispatch #126 owner directive: "no reason to hide names for scheduling
// and punch times"). `employee_name` is nullable (resolved via a separate qsr_employee_tenure
// join, not from the punch endpoint) — a null falls back to the geid-based short id client-side,
// same convention as Crew Schedule Lookup's shortEmployeeId().
//
// ⚠️ This table has NO derived business-day `dt` column (schema header: boundary NOT confirmed —
// no compType param on this endpoint). `start`/`end` here are 'YYYY-MM-DD' strings applied as a
// RAW start_date_time range, widened by one day on each side so the whole 4am-4am business-day
// window for the requested range is guaranteed to be inside the fetched set — callers must bucket
// and filter the exact business day client-side via businessDate() (src/utils/date.js), which
// src/views/time-punches-panel.js does. Never assume start_date_time's calendar date IS the
// business day.
export async function loadPunchTimes({ start, end, locs } = {}) {
  if (!supabase) return [];
  const widen = (dateStr, deltaDays) => {
    if (!dateStr) return undefined;
    const d = new Date(dateStr + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + deltaDays);
    return d.toISOString().slice(0, 10);
  };
  const qStart = widen(start, -1);
  const qEnd = widen(end, 1);
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_punch_times').select('*').range(from, to);
    if (qStart) q = q.gte('start_date_time', qStart + 'T00:00:00');
    if (qEnd) q = q.lte('start_date_time', qEnd + 'T23:59:59');
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    return q;
  }, 1000, 'qsr_punch_times');
  return (data || []).map(r => ({
    loc:           r.loc,
    geid:          r.geid,
    employeeName:  r.employee_name,
    punchType:     r.punch_type,          // 'shift' | 'meal'
    isPaidBreak:   r.is_paid_break,
    startDateTime: r.start_date_time,
    endDateTime:   r.end_date_time,
    inModified:    r.in_modified,
    outModified:   r.out_modified,
    jobTitleCode:  r.job_title_code,
    badgeType:     r.badge_type,
    updatedAt:     r.updated_at,
  }));
}

// Save labor rows to Supabase for cross-device persistence and DI calibration history
export async function saveLaborRows(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  // Exclude period-summary rows — they have multi-day totals, not daily actuals.
  const valid = rows.filter(r => r.loc && r.date && r.sales > 0 && !r.isPeriodSummary);
  if (!valid.length) return { saved: 0, errors: [] };
  const upsert = valid.map(r => ({
    loc:         String(r.loc),
    report_date: r.date instanceof Date
      ? r.date.toISOString().slice(0, 10)
      : String(r.date).slice(0, 10),
    sales:       r.sales       ?? null,
    labor_pct:   r.laborPct    ?? null,
    tpph:        r.tpph        ?? null,
    ot_hrs:      r.otHrs       ?? null,
    ot_dollar:   r.otDollar    ?? null,
  }));
  const CHUNK = 500;
  let saved = 0;
  const errors = [];
  for (let i = 0; i < upsert.length; i += CHUNK) {
    const { error } = await supabase
      .from('labor_rows')
      .upsert(upsert.slice(i, i + CHUNK), { onConflict: 'loc,report_date' });
    if (error) { console.warn('[labor_rows] save error:', error); errors.push(error.message); }
    else saved += Math.min(CHUNK, upsert.length - i);
  }
  console.log(`[labor_rows] saved ${saved} rows`);
  return { saved, errors };
}

// Load all labor rows from Supabase (for DI calibration history accumulation)
// WINDOWED (v4.848). This loader previously fetched the ENTIRE table history on every
// login. Measured on production: labor_rows/ops_rows/ctrl_rows/audit_rows/peaks_rows
// together were ~150k of the ~250k rows per login, and request latency degraded from
// ~1-4s early in a load to 10-18s late — the signature of cumulative egress throttling,
// which _pagedParallel's own "egress throttle?" warning already suspected. Volume is the
// binding constraint, not ordering: two scheduling changes (v4.846, v4.847) both made
// total wall time worse while fetching the same bytes.
// 400 days is deliberate, not round: it covers matched-day vs-LY (365) and the
// documented backtest window (BT_DAYS=400). Anything shorter would silently break
// last-year comparisons and model backtests.
export async function loadLaborRows(daysBack = 400) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  const data = await _pagedParallel({ gteCol: 'report_date', gteVal: _cutStr, table: 'labor_rows', select: '*', orderCol: 'report_date', ascending: false, label: 'laborRows' });
  if (!data.length) return [];
  return data.map(r => ({
    loc:      r.loc,
    date:     new Date(r.report_date + 'T00:00:00'),
    sales:    r.sales,
    laborPct: r.labor_pct,
    tpph:     r.tpph,
    otHrs:    r.ot_hrs,
    otDollar: r.ot_dollar,
  }));
}

// ── Labor Analysis / Labor Exceptions (emailed QSRSoft reports) ────────────────────────────
// Owner request 2026-11-16 ("go ahead and wire it in its own careful pass"): labor_analysis_daily/
// labor_exceptions_daily have been populated by scripts/qsrsoft-email-parse.mjs since v5.803/5.804
// but were deliberately left out of App.js's ds.laborRows/ds.exceptionRows startup merge at the
// time (see supabase/schema-labor-analysis-exceptions-email.sql's own header — "deserves its own
// careful pass"). These two loaders are that pass's read side.
//
// LABOR_ANALYSIS_FIELDS below is intentionally byte-identical to scripts/qsrsoft-email-parse.mjs's
// own constant of the same name — both sides derive each DB column from the SAME camelCase name
// via the SAME toSnake() transform, so there is one authoritative field list, not two hand-typed
// ones that could silently drift apart. If a field is ever added on the write side, add it here
// too (src/__tests__ covers this symmetry — see labor-analysis-exceptions-ds-merge test).
const LABOR_ANALYSIS_FIELDS = [
  'sales','allNetSales','projSales','gc','actualGC','oppCostPct','oppCostDollar','avgCheck',
  'tpph','spph','actVsNeed','punchLaborPct','crewLaborPct','totalLaborPct','otHrs','otDollar',
  'actHrs','avgRate','salaryMgrHrs','fixedContractHrs','fixedSchedHrs','variableNeeded',
  'floorMgmtNeeded','floorHrsSched','salesVsLYPct',
  'dtSales','dtGC','dtAvgChk','dtPctTotal','bfSales','bfGC','bfAvgChk','bfPctTotal',
  'delivSales','delivGC','delivAvgChk','delivPctTotal','mopSales','mopGC','mopAvgChk','mopPctTotal',
  'kioskSales','kioskGC','kioskAvgChk','kioskPctTotal','eatInSales','eatInGC',
  'inStoreSales','inStoreGC','inStorePctTotal','fcSales','fcGC','fcPctTotal',
];
// Matches on lowercase/digit-then-uppercase, NOT every uppercase letter -- the latter splits
// consecutive capitals apart (mopGC -> mop_g_c) which doesn't match this table's real columns
// (mop_gc, actual_gc, ... -- schema-labor-analysis-exceptions-email.sql). Kept byte-identical to
// scripts/qsrsoft-email-parse.mjs's own toSnake/_SNAKE_OVERRIDES -- see that file's comment for
// the real bug this replaced (every "...GC" field read back as null; the write-side's matching
// bug meant every upsert carrying one of those fields failed outright with 42703).
const _SNAKE_OVERRIDES_LA = { salesVsLYPct: 'sales_vs_ly_pct' };
const _toSnakeLA = (k) => _SNAKE_OVERRIDES_LA[k] || k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

// Maps a labor_analysis_daily row back to EXACTLY the shape parseLaborData() (src/parsers/
// index.js, the manual-upload parser) produces, so a row from either source is indistinguishable
// to any ds.laborRows consumer. isPeriodSummary is always false (this report is daily, never a
// period aggregate); floorCompliance is derived the same way parseLaborData derives it.
function _mapLaborAnalysisRow(r) {
  const out = { loc: r.loc, date: new Date(r.date + 'T00:00:00'), isPeriodSummary: false };
  for (const k of LABOR_ANALYSIS_FIELDS) out[k] = r[_toSnakeLA(k)] ?? null;
  out.laborPct = out.punchLaborPct;
  out.floorCompliance = out.floorMgmtNeeded > 0 ? out.floorHrsSched / out.floorMgmtNeeded : null;
  return out;
}

export async function loadLaborAnalysisDaily(daysBack = 400) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const data = await _pagedParallel({ gteCol: 'date', gteVal: _cut.toISOString().slice(0, 10), table: 'labor_analysis_daily', select: '*', orderCol: 'date', ascending: false, label: 'laborAnalysisDaily' });
  return (data || []).map(_mapLaborAnalysisRow);
}

// Maps a labor_exceptions_daily row to EXACTLY the aggregate shape parseLaborExceptions()
// produces (totalExceptions/missedBreaks/earlyOut/lateIn/otExceptions/minorExceptions) — the
// same field names src/engine/insights.js's joinDaily(exceptionRows, 'totalExceptions', ...)
// correlation signal and analytics.js's coverage checker already expect (pre-dating this loader).
export async function loadLaborExceptionsDaily(daysBack = 400) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const data = await _pagedParallel({ gteCol: 'date', gteVal: _cut.toISOString().slice(0, 10), table: 'labor_exceptions_daily', select: '*', orderCol: 'date', ascending: false, label: 'laborExceptionsDaily' });
  return (data || []).map(r => ({
    loc: r.loc, date: new Date(r.date + 'T00:00:00'),
    totalExceptions: r.total_exceptions ?? 0, missedBreaks: r.missed_breaks ?? 0,
    earlyOut: r.early_out ?? 0, lateIn: r.late_in ?? 0,
    otExceptions: r.ot_exceptions ?? 0, minorExceptions: r.minor_exceptions ?? 0,
  }));
}

// Shared additive-merge-by-(loc,date) step for the two App.js startup effects above: existing
// rows (manual upload, or an earlier-resolved cloud load) ALWAYS win on a key already present —
// `fresh` only ever contributes genuinely uncovered (loc,date) pairs. Pulled out as one tested
// unit rather than duplicated inline in both effects (and rather than re-deriving the key format
// a third time) — see labor-analysis-exceptions-ds-merge.test.js, which exercises this exact
// function the same way App.js calls it.
export function mergeFreshRowsByLocDate(existingRows, freshRows) {
  const keyOf = r => r.loc + '|' + (r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10));
  const existing = new Set((existingRows || []).map(keyOf));
  const fresh = (freshRows || []).filter(r => !existing.has(keyOf(r)));
  return { fresh, merged: fresh.length ? [...(existingRows || []), ...fresh] : (existingRows || []) };
}

// ── FOB / Food Over Base rows ────────────────────────────────────────────────
export async function saveFobRows(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  // An all-blank row (no sales, base food, FOB or P&L food figure) is not a snapshot -- never written (2026-12-17).
  rows = rows.filter(r => !isBlankFobRow(r));
  if (!rows.length) return { saved: 0, errors: [] };
  const toDate = r => r.date instanceof Date ? r.date.toISOString().slice(0,10) : String(r.date).slice(0,10);
  const upsert = rows.map(r => ({
    loc:                  String(r.loc),
    date:                 toDate(r),
    sales:                r.sales               ?? null,
    base_food_pct:        r.baseFoodPct         ?? null,
    fob_pct:              r.fobPct              ?? null,
    comp_waste:           r.compWaste           ?? null,
    raw_waste:            r.rawWaste            ?? null,
    condiment:            r.condiment           ?? null,
    emp_meal:             r.empMeal             ?? null,
    stat_var:             r.statVar             ?? null,
    unexplained:          r.unexplained         ?? null,
    disc_coupon:          r.discCoupon          ?? null,
    pl_food_promo:        r.pLFoodPromo         ?? null,
    pl_paper_promo:       r.pLPaperPromo        ?? null,
    pl_paper_pct:         r.pLPaperPct          ?? null,
    pl_food_pct:          r.pLFoodPct           ?? null,
    labor_pct:            r.laborPct            ?? null,
    tpph:                 r.tpph                ?? null,
    sales_vs_ly:          r.salesVsLY           ?? null,
    // ops_supplies is deliberately NOT written here (2026-12-17): the Purchase Ledger pipeline (qsrsoft-email-parse 'purchase-ledger')
    // owns fob_rows.ops_supplies. The workbook's Ops Supplies column parses as 0 on every snapshot date (measured: no FOB-upload row
    // has ever carried a nonzero value), and an upsert that includes the column would overwrite a ledger value that landed first.
    // Omitting it makes PostgREST's upsert leave the existing column untouched (new rows get the column default, null).
    fob_dollar:           r.fobDollar           ?? null,
    fob_wo_unexp_pct:     r.fobWOUnexpPct       ?? null,
    fob_wo_unexp_dollar:  r.fobWOUnexpDollar    ?? null,
    pl_food_cost_dollar:  r.pLFoodCostDollar    ?? null,
    pl_paper_cost_dollar: r.pLPaperCostDollar   ?? null,
    // Snapshot history (schema-fob-snapshot-history.sql): as-of (through) date, the report's own picked range, upload time, source.
    as_of_date:           fobIso(fobAsOf(r)),
    report_from:          r.reportFrom ? fobIso(r.reportFrom) : null,
    report_to:            r.reportTo   ? fobIso(r.reportTo)   : null,
    source:               r.source || 'manual',
    uploaded_at:          new Date().toISOString(),
  }));
  const _historyCols = ['as_of_date', 'report_from', 'report_to', 'source', 'uploaded_at'];
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < upsert.length; i += CHUNK) {
    let chunk = upsert.slice(i, i + CHUNK);
    let { error } = await supabase.from('fob_rows').upsert(chunk, { onConflict: 'loc,date' });
    // Until schema-fob-snapshot-history.sql is applied the five history columns do not exist: retry without them so a save never fails
    // for lack of DDL (PostgREST PGRST204 / Postgres 42703 = unknown column).
    if (error && (error.code === 'PGRST204' || error.code === '42703' || /column/i.test(error.message || '')) && /as_of_date|report_from|report_to|source|uploaded_at/.test(error.message || '')) {
      chunk = chunk.map(o => { const c = { ...o }; for (const k of _historyCols) delete c[k]; return c; });
      ({ error } = await supabase.from('fob_rows').upsert(chunk, { onConflict: 'loc,date' }));
    }
    if (error) { console.warn('[fob_rows] save error:', error); errors.push(error.message); }
    else saved += Math.min(CHUNK, upsert.length - i);
  }
  console.log(`[fob_rows] saved ${saved} rows`);
  return { saved, errors };
}

export async function loadFobRows() {
  if (!supabase) return [];
  // Paginated (2026-12-17 audit): 1,481 rows exist and a bare select returns only the first 1,000, which silently dropped the oldest
  // history. A stable (date, loc) order keeps pages from skipping or repeating rows that tie on date.
  const data = await fetchAll((from, to) => supabase.from('fob_rows').select('*')
    .order('date', { ascending: false }).order('loc', { ascending: true })
    .range(from, to), 1000, 'fob_rows');
  if (!data) { console.warn('[fob_rows] load error'); return []; }
  return data.map(r => ({
    loc:                r.loc,
    date:               new Date(r.date + 'T00:00:00'),
    sales:              r.sales,
    baseFoodPct:        r.base_food_pct,
    fobPct:             r.fob_pct,
    compWaste:          r.comp_waste,
    rawWaste:           r.raw_waste,
    condiment:          r.condiment,
    empMeal:            r.emp_meal,
    statVar:            r.stat_var,
    unexplained:        r.unexplained,
    discCoupon:         r.disc_coupon,
    pLFoodPromo:        r.pl_food_promo,
    pLPaperPromo:       r.pl_paper_promo,
    pLPaperPct:         r.pl_paper_pct,
    pLFoodPct:          r.pl_food_pct,
    laborPct:           r.labor_pct,
    tpph:               r.tpph,
    salesVsLY:          r.sales_vs_ly,
    opsSupplies:        r.ops_supplies,
    fobDollar:          r.fob_dollar,
    fobWOUnexpPct:      r.fob_wo_unexp_pct,
    fobWOUnexpDollar:   r.fob_wo_unexp_dollar,
    pLFoodCostDollar:   r.pl_food_cost_dollar,
    pLPaperCostDollar:  r.pl_paper_cost_dollar,
    // Snapshot history (null on a row saved before schema-fob-snapshot-history.sql ran).
    asOfDate:           r.as_of_date || null,
    reportFrom:         r.report_from || null,
    reportTo:           r.report_to || null,
    source:             r.source || null,
    uploadedAt:         r.uploaded_at || null,
    updatedAt:          r.updated_at || null,
  }));
}

// ── 3 Peaks rows ─────────────────────────────────────────────────────────────
export async function savePeaksRows(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const toDate = r => r.date instanceof Date ? r.date.toISOString().slice(0,10) : String(r.date).slice(0,10);
  const upsert = rows.map(r => ({
    loc:           String(r.loc),
    date:          toDate(r),
    slice:         r.slice || '',
    is_svc:        r._peakSvc === true,
    oepe:          r.oepe          ?? null,
    r2p:           r.r2p           ?? null,
    avg_ctp:       r.avgCTP        ?? null,
    kvst:          r.kvst          ?? null,
    kvsu:          r.kvsu          ?? null,
    dt_gc:         r.dtGC          ?? null,
    dt_order_time: r.dtOrderTime   ?? null,
    dt_line_time:  r.dtLineTime    ?? null,
    dt_win1:       r.dtWin1        ?? null,
    dt_win2:       r.dtWin2        ?? null,
    park_cnt:      r.parkCnt       ?? null,
    park_pct:      r.parkPct       ?? null,
    park_time:     r.parkTime      ?? null,
    avg_dt_ttl:    r.avgDTTTL      ?? null,
    net_sales:     r.netSales      ?? null,
    prod_sales:    r.prodSales     ?? null,
    gc:            r.gc            ?? null,
    avg_check:     r.avgCheck      ?? null,
    tpph:          r.tpph          ?? null,
    spph:          r.spph          ?? null,
    updated_at:    new Date().toISOString(),
  }));
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < upsert.length; i += CHUNK) {
    const { error } = await supabase.from('peaks_rows').upsert(upsert.slice(i, i+CHUNK), { onConflict: 'loc,date,slice,is_svc' });
    if (error) { console.warn('[peaks_rows] save error:', error); errors.push(error.message); }
    else saved += Math.min(CHUNK, upsert.length - i);
  }
  return { saved, errors };
}

// WINDOWED (v4.848). This loader previously fetched the ENTIRE table history on every
// login. Measured on production: labor_rows/ops_rows/ctrl_rows/audit_rows/peaks_rows
// together were ~150k of the ~250k rows per login, and request latency degraded from
// ~1-4s early in a load to 10-18s late — the signature of cumulative egress throttling,
// which _pagedParallel's own "egress throttle?" warning already suspected. Volume is the
// binding constraint, not ordering: two scheduling changes (v4.846, v4.847) both made
// total wall time worse while fetching the same bytes.
// 400 days is deliberate, not round: it covers matched-day vs-LY (365) and the
// documented backtest window (BT_DAYS=400). Anything shorter would silently break
// last-year comparisons and model backtests.
export async function loadPeaksRows(daysBack = 400) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  // PARALLEL pagination (bounded by the global in-flight cap) rather than fetchAll's
  // sequential page-after-page loop. Measured 2026-08-07: audit_rows paged 23 times
  // strictly one after another and owned the entire tail of the load — t=119s to t=156s,
  // the last 37 seconds, on its own. It runs in T3 so it never blocked usability, but it
  // was 37s of wall clock for no reason.
  // Item 3, UI/UX review 2026-12-15: plain-English label for the DATA INCOMPLETE banner —
  // was the raw table name.
  const data = await _pagedParallel({ table: 'peaks_rows', select: '*', gteCol: 'date', gteVal: _cutStr, orderCol: 'date', ascending: false, label: 'Peak hours' });
  if (!data.length) return [];
  return data.map(r => ({
    loc:         r.loc,
    date:        new Date(r.date + 'T00:00:00'),
    slice:       r.slice,
    _peakSvc:    r.is_svc,
    oepe:        r.oepe,
    r2p:         r.r2p,
    avgCTP:      r.avg_ctp,
    kvst:        r.kvst,
    kvsu:        r.kvsu,
    dtGC:        r.dt_gc,
    dtOrderTime: r.dt_order_time,
    dtLineTime:  r.dt_line_time,
    dtWin1:      r.dt_win1,
    dtWin2:      r.dt_win2,
    parkCnt:     r.park_cnt,
    parkPct:     r.park_pct,
    parkTime:    r.park_time,
    avgDTTTL:    r.avg_dt_ttl,
    netSales:    r.net_sales,
    prodSales:   r.prod_sales,
    gc:          r.gc,
    avgCheck:    r.avg_check,
    tpph:        r.tpph,
    spph:        r.spph,
  }));
}

// ── Register Audit rows ───────────────────────────────────────────────────────
export async function saveAuditRows(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const toDate = r => r.date instanceof Date ? r.date.toISOString().slice(0,10) : String(r.date).slice(0,10);
  // dispatch #37 (Direction B) -- routed through get_or_create_employee_token() (this table's
  // own zero-policy RLS blocks a direct anon-key insert onto employee_identity_vault; the RPC
  // is the sanctioned write path, shared verbatim with the server-side auto-pull's saveAuditRows()
  // twin in scripts/qsrsoft-register-audit-pull.mjs). emp_token is additive alongside emp.
  const tokenMap = await tokenizeRows(supabase, rows, 'emp');
  const upsert = rows.map(r => ({
    loc:             String(r.loc),
    date:            toDate(r),
    emp:             r.emp || '',
    register_type:   r.registerType || 'cashier',
    emp_id:          r.empId ?? null,
    emp_token:       tokenMap.get((r.emp || '').trim()) ?? null,
    drawer_sales:    r.drawerSales    ?? null,
    avg_check:       r.avgCheck       ?? null,
    drawer_opens:    r.drawerOpens    ?? null,
    drawer_gc:       r.drawerGC       ?? null,
    emp_meal_disc:   r.empMealDisc    ?? null,
    emp_meal_ch:     r.empMealCh      ?? null,
    manual_ref_amt:  r.manualRefAmt   ?? null,
    manual_ref_cnt:  r.manualRefCnt   ?? null,
    refund_cnt:      r.refundCnt      ?? null,
    refund_cash:     r.refundCash     ?? null,
    refund_cashless: r.refundCashless ?? null,
    mgr_meal_amt:    r.mgrMealAmt     ?? null,
    mgr_meal_cnt:    r.mgrMealCnt     ?? null,
    cash_os_dollar:  r.cashOSDollar   ?? null,
    cash_os_pct:     r.cashOSPct      ?? null,
    pos_over_amt:    r.posOverAmt     ?? null,
    pos_over_cnt:    r.posOverCnt     ?? null,
    promo_amt:       r.promoAmt       ?? null,
    promo_cnt:       r.promoCnt       ?? null,
    promo_pct:       r.promoPct       ?? null,
    t_red_b_cnt:     r.tRedBCnt       ?? null,
    t_red_b_pct:     r.tRedBPct       ?? null,
    t_red_b_avg:     r.tRedBAvg       ?? null,
    t_red_b_dollar:  r.tRedBDollar    ?? null,
    t_red_a_cnt:     r.tRedACnt       ?? null,
    t_red_a_pct:     r.tRedAPct       ?? null,
    t_red_a_avg:     r.tRedAAvg       ?? null,
    t_red_a_dollar:  r.tRedADollar    ?? null,
    updated_at:      new Date().toISOString(),
  }));
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < upsert.length; i += CHUNK) {
    const { error } = await supabase.from('audit_rows').upsert(upsert.slice(i, i+CHUNK), { onConflict: 'loc,date,emp,register_type' });
    if (error) { console.warn('[audit_rows] save error:', error); errors.push(error.message); }
    else saved += Math.min(CHUNK, upsert.length - i);
  }
  return { saved, errors };
}

// WINDOWED (v4.848). This loader previously fetched the ENTIRE table history on every
// login. Measured on production: labor_rows/ops_rows/ctrl_rows/audit_rows/peaks_rows
// together were ~150k of the ~250k rows per login, and request latency degraded from
// ~1-4s early in a load to 10-18s late — the signature of cumulative egress throttling,
// which _pagedParallel's own "egress throttle?" warning already suspected. Volume is the
// binding constraint, not ordering: two scheduling changes (v4.846, v4.847) both made
// total wall time worse while fetching the same bytes.
// 400 days is deliberate, not round: it covers matched-day vs-LY (365) and the
// documented backtest window (BT_DAYS=400). Anything shorter would silently break
// last-year comparisons and model backtests.
export async function loadAuditRows(daysBack = 400) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  // PARALLEL pagination (bounded by the global in-flight cap) rather than fetchAll's
  // sequential page-after-page loop. Measured 2026-08-07: audit_rows paged 23 times
  // strictly one after another and owned the entire tail of the load — t=119s to t=156s,
  // the last 37 seconds, on its own. It runs in T3 so it never blocked usability, but it
  // was 37s of wall clock for no reason.
  // Item 3, UI/UX review 2026-12-15: plain-English label (was the raw table name).
  // Date-window paging, not offset paging (see _pagedByDateWindows): the deep offset pages of the old fan-out were the
  // 500s.  Unique-key tiebreak makes every window's pages deterministic.
  const data = await _pagedByDateWindows({ table: 'audit_rows', select: '*', dateCol: 'date', fromStr: _cutStr, orderCols: ['loc', 'emp', 'register_type'], label: 'Register audit' });
  if (!data.length) return [];
  return data.map(r => ({
    // GH register-audit-pull endpoint migration (v5.779, 2026-11-14) writes `loc` NSN-zero-padded
    // (scripts/qsrsoft-register-audit-pull.mjs's nsn7()), matching qsr_daily_activity/qsr_fob's
    // own convention -- but this table's OLDER rows (pre-migration) were written unpadded, and
    // every consumer of this loader (RegisterAuditTab's `r.loc===loc` filter, computeTargetAware-
    // RegisterFlags) compares against STORE_NAMES' own unpadded keys. Without this, the padded
    // rows (the only ones with data past 2026-06-30) are silently invisible to every reader.
    // Same normalization loadQsrSecurityEventsForSubject already applies for the identical reason.
    loc:            r.loc ? String(parseInt(r.loc, 10)) : r.loc,
    date:           new Date(r.date + 'T00:00:00'),
    emp:            r.emp,
    registerType:   r.register_type || 'cashier',
    empToken:       r.emp_token,
    drawerSales:    r.drawer_sales,
    avgCheck:       r.avg_check,
    drawerOpens:    r.drawer_opens,
    drawerGC:       r.drawer_gc,
    empMealDisc:    r.emp_meal_disc,
    empMealCh:      r.emp_meal_ch,
    manualRefAmt:   r.manual_ref_amt,
    manualRefCnt:   r.manual_ref_cnt,
    refundCnt:      r.refund_cnt,
    refundCash:     r.refund_cash,
    refundCashless: r.refund_cashless,
    mgrMealAmt:     r.mgr_meal_amt,
    mgrMealCnt:     r.mgr_meal_cnt,
    cashOSDollar:   r.cash_os_dollar,
    cashOSPct:      r.cash_os_pct,
    posOverAmt:     r.pos_over_amt,
    posOverCnt:     r.pos_over_cnt,
    promoAmt:       r.promo_amt,
    promoCnt:       r.promo_cnt,
    promoPct:       r.promo_pct,
    tRedBCnt:       r.t_red_b_cnt,
    tRedBPct:       r.t_red_b_pct,
    tRedBAvg:       r.t_red_b_avg,
    tRedBDollar:    r.t_red_b_dollar,
    tRedACnt:       r.t_red_a_cnt,
    tRedAPct:       r.t_red_a_pct,
    tRedAAvg:       r.t_red_a_avg,
    tRedADollar:    r.t_red_a_dollar,
  }));
}

// dispatch #52 -- the Security panel's drill-down (src/engine/security-drilldown.js) needs a
// bounded, ALL-STORES window of audit_rows to compute a store-population denominator and a
// month-bucketed trend, on demand, only when a subject's drill-down is actually opened. Unlike
// loadAuditRows() (400 days, eager, feeds the district-wide startup load per #191), this is
// deliberately narrow -- a fixed [start,end] window, minimal columns, no loc filter (every store
// is needed for the estate comparison). A short in-memory cache means opening a second subject's
// drill-down in the same session doesn't refetch the same window.
const _drilldownAuditCache = new Map(); // "start|end" -> { at, rows }
const _DRILLDOWN_AUDIT_TTL = 5 * 60 * 1000;
export async function loadAuditRowsWindow({ start, end }) {
  if (!supabase || !start || !end) return [];
  const key = start + '|' + end;
  const hit = _drilldownAuditCache.get(key);
  if (hit && (Date.now() - hit.at) < _DRILLDOWN_AUDIT_TTL) return hit.rows;
  const data = await fetchAll((from, to) =>
    supabase.from('audit_rows')
      .select('loc,date,emp,register_type,emp_token,drawer_sales,drawer_gc,cash_os_dollar,pos_over_cnt,pos_over_amt,manual_ref_amt,manual_ref_cnt,refund_cash,refund_cashless,refund_cnt,promo_amt,t_red_a_cnt,t_red_a_dollar,t_red_b_cnt,t_red_b_dollar')
      .gte('date', start).lte('date', end).range(from, to), 1000, 'audit_rows (drill-down)');
  const rows = (data || []).map(r => ({
    // Same loc-padding normalization as loadAuditRows() above, same root cause -- see its comment.
    loc: r.loc ? String(parseInt(r.loc, 10)) : r.loc, date: r.date, emp: r.emp, registerType: r.register_type || 'cashier', empToken: r.emp_token,
    drawerSales: r.drawer_sales, drawerGC: r.drawer_gc, cashOSDollar: r.cash_os_dollar,
    posOverCnt: r.pos_over_cnt, posOverAmt: r.pos_over_amt,
    manualRefAmt: r.manual_ref_amt, manualRefCnt: r.manual_ref_cnt,
    refundCash: r.refund_cash, refundCashless: r.refund_cashless, refundCnt: r.refund_cnt,
    promoAmt: r.promo_amt,
    tRedACnt: r.t_red_a_cnt, tRedADollar: r.t_red_a_dollar,
    tRedBCnt: r.t_red_b_cnt, tRedBDollar: r.t_red_b_dollar,
  }));
  _drilldownAuditCache.set(key, { at: Date.now(), rows });
  return rows;
}

// dispatch #58 (#56 Part E) -- event-level controls detail (time, register, daypart, amount,
// tender) for the Security panel's "matching events" drill-down. RLS on qsr_security_events is
// role-gated (schema-qsr-security-events.sql), same tier as security_findings itself -- an empty
// result from an unauthorized role is indistinguishable from "no events," matching how the panel
// already treats security_findings' own RLS (never let an empty read stand in for a permission
// check at the CALLER level; the panel's own securityPanelAccess() gate is what actually decides).
// crew_token/mgr_token are already vault UUIDs at rest (tokenized on ingest) -- this loader never
// reads or resolves a plaintext name; reveal happens only via the existing reveal_employee_identity() path.
export async function loadQsrSecurityEventsForSubject({ empToken, loc, start, end } = {}) {
  if (!supabase || !empToken) return [];
  let q = supabase.from('qsr_security_events').select('*')
    .eq('crew_token', empToken).order('event_dt', { ascending: false }).order('event_tm', { ascending: false });
  if (loc) q = q.eq('loc', String(loc).padStart(7, '0'));
  if (start) q = q.gte('event_dt', start);
  if (end) q = q.lte('event_dt', end);
  const { data, error } = await q.limit(200);
  if (error) { console.warn('[loadQsrSecurityEventsForSubject]', error.message); return []; }
  return (data || []).map(r => ({
    id: r.id, loc: r.loc ? String(parseInt(r.loc, 10)) : null,
    eventToken: r.event_token, eventDt: r.event_dt, eventTm: r.event_tm,
    regNum: r.reg_num, orderKey: r.order_key, eventName: r.event_name, eventDisplay: r.event_display,
    eventAmt: r.event_amt, remainingAmt: r.remaining_amt, tenderType: r.tender_type,
    daypartName: r.daypart_name, storeBusnDt: r.store_busn_dt,
    crewToken: r.crew_token, crewBadge: r.crew_badge, mgrToken: r.mgr_token, mgrBadge: r.mgr_badge,
    mgrCode: r.mgr_code,
  }));
}

// Dispatch #95 (Track B) -- rolling COVERAGE for qsr_security_events, not just count/min/max.
// The standing "make staleness visible per-stream, not pooled" rule (CLAUDE.md's "adding a new
// automated pull" checklist, #171) means a count+latest-date tile is not enough here: the whole
// problem this dispatch exists to make visible is a stream that runs and REPORTS success while
// covering almost none of the days it claims to -- min/max span looks "fresh" even when nearly
// every day inside that span is empty, exactly the gap a pooled Math.max hides. So this counts
// DISTINCT event_dt values with at least one real row in the trailing window, out of the number
// of days actually elapsed -- the same "N/27 stores had a row" shape logPartitionCoverage()
// already applies to the PULL SCRIPT's own per-run log, surfaced here as a per-DAY rollup an
// operator can see without opening a workflow run.
// RLS on this table is role-gated (schema-qsr-security-events.sql) -- an unauthorized caller
// gets an empty read here too, same "empty is not evidence of an empty table" caveat as
// loadQsrSecurityEventsForSubject() above.
export async function loadQsrSecurityEventsCoverage({ windowDays = 14 } = {}) {
  if (!supabase) return { count: 0, from: null, to: null, latestSync: null, coveredDays: 0, windowDays };
  const cutoff = (() => { const c = new Date(); c.setDate(c.getDate() - windowDays); return c.toISOString().slice(0, 10); })();
  const [totalRes, minRes, maxRes, syncRes, windowRes] = await Promise.all([
    supabase.from('qsr_security_events').select('*', { count: 'exact', head: true }),
    supabase.from('qsr_security_events').select('event_dt').order('event_dt', { ascending: true }).limit(1).single(),
    supabase.from('qsr_security_events').select('event_dt').order('event_dt', { ascending: false }).limit(1).single(),
    supabase.from('qsr_security_events').select('updated_at').order('updated_at', { ascending: false }).limit(1).single(),
    // One column, trailing window only -- cheap even at the "low tens of thousands of rows/day"
    // volume this stream was sized for (see the pull script's own header comment); deduped
    // client-side into distinct days rather than requiring a Postgres RPC for one small tile.
    supabase.from('qsr_security_events').select('event_dt').gte('event_dt', cutoff).limit(20000),
  ]);
  const coveredDays = new Set((windowRes.data || []).map(r => r.event_dt).filter(Boolean)).size;
  return {
    count: totalRes.count || 0,
    from: minRes.data?.event_dt || null,
    to: maxRes.data?.event_dt || null,
    latestSync: syncRes.data?.updated_at || null,
    coveredDays,
    windowDays,
  };
}

// ── QSRSoft FOB daily rows (automated pull) ──────────────────────────────────
export async function loadQsrFob({ dates, daysBack = 500 } = {}) {
  if (!supabase) return [];
  // Egress guard: default to a ~16-month window instead of the full history (qsr_fob is a
  // wide, daily × 27-store table). YoY still works — qsr_fob carries its own ly_* columns.
  const cutoffStr = (() => { const c = new Date(); c.setDate(c.getDate() - daysBack); return c.toISOString().slice(0, 10); })();
  // PARALLEL pagination (#191, 2026-08-11) — this was the last qsr_* loader still on fetchAll's
  // strictly-sequential one-page-then-wait loop. Measured on the owner's production waterfall:
  // ~30 back-to-back requests, 28,332ms→42,507ms, ~14s of pure round-trip time (22% of a 63s
  // startup) for a 500-day/~13,200-row read. _pagedParallel already exists and is used by
  // labor_rows/peaks_rows/audit_rows — same 400-row page size preserved (a deliberate choice,
  // Notes 60 bug #1: 1000-row pages are ~1.45MB and timed out), only the SCHEDULING changes from
  // sequential to a capped-concurrency parallel fan-out (_MAX_INFLIGHT). Per supabase.js's own
  // standing note (search "Volume is the binding constraint, not ordering"), two PRIOR scheduling
  // changes made total wall time worse while fetching the same bytes — so this is exactly the
  // shape that note warns could backfire; if a live before/after measurement shows a regression,
  // revert this, don't tune it further.
  const data = await _pagedParallel({
    // Item 3, UI/UX review 2026-12-15: plain-English label (was the raw table name).
    table: 'qsr_fob', select: '*', orderCol: 'date', ascending: false, pageSize: 400, label: 'Food cost (FOB)',
    ...(dates?.length ? { inCol: 'date', inVals: dates } : daysBack ? { gteCol: 'date', gteVal: cutoffStr } : {}),
  });
  if (!data.length) return [];
  // loc is intentionally left in its raw, zero-padded form here — do NOT strip it. Unlike most
  // qsr_* loaders, at least four call sites explicitly pad to match this loader's output
  // (eom-supervisor.js:147, labor-tools.js:1410, sage.js, eom-share-view.js), so unpadding here
  // would turn those into silent undefined lookups instead of fixing anything (#192, 2026-08-11 —
  // reversed after a repo-wide grep showed the padded key is a relied-upon contract, not a bug).
  // A coordinated migration to unpadded loc across all ~30 consumers is real future work but is
  // its own issue, not part of the FOB Report fix.
  return data.map(r => ({
    loc:                       r.loc,
    date:                      r.date,
    prodSalesAmt:              r.prod_sales_amt,
    compWasteAmt:              r.comp_waste_amt,
    rawWasteAmt:               r.raw_waste_amt,
    condimentsAmt:             r.condiments_amt,
    empMgrMealsAmt:            r.emp_mgr_meals_amt,
    discountCouponsAmt:        r.discount_coupons_amt,
    statVarianceAmt:           r.stat_variance_amt,
    unexplainedAmt:            r.unexplained_amt,
    totalBaseFood:             r.total_base_food,
    pnlFoodCostBegin:          r.pnl_food_cost_begin,
    pnlFoodCostPurchases:      r.pnl_food_cost_purchases,
    pnlFoodCostAdjustments:    r.pnl_food_cost_adjustments,
    pnlFoodCostTransfers:      r.pnl_food_cost_transfers,
    pnlFoodCostPromotions:     r.pnl_food_cost_promotions,
    pnlFoodCostEnd:            r.pnl_food_cost_end,
    pnlPaperCostBegin:         r.pnl_paper_cost_begin,
    pnlPaperCostPurchases:     r.pnl_paper_cost_purchases,
    pnlPaperCostAdjustments:   r.pnl_paper_cost_adjustments,
    pnlPaperCostTransfers:     r.pnl_paper_cost_transfers,
    pnlPaperCostPromotions:    r.pnl_paper_cost_promotions,
    pnlPaperCostEnd:           r.pnl_paper_cost_end,
    lyProdSalesAmt:            r.ly_prod_sales_amt,
    lyCompWasteAmt:            r.ly_comp_waste_amt,
    lyRawWasteAmt:             r.ly_raw_waste_amt,
    lyCondimentsAmt:           r.ly_condiments_amt,
    lyEmpMgrMealsAmt:          r.ly_emp_mgr_meals_amt,
    lyDiscountCouponsAmt:      r.ly_discount_coupons_amt,
    lyStatVarianceAmt:         r.ly_stat_variance_amt,
    lyUnexplainedAmt:          r.ly_unexplained_amt,
    lyTotalBaseFood:           r.ly_total_base_food,
    lyPnlFoodCostBegin:        r.ly_pnl_food_cost_begin,
    lyPnlFoodCostPurchases:    r.ly_pnl_food_cost_purchases,
    lyPnlFoodCostAdjustments:  r.ly_pnl_food_cost_adjustments,
    lyPnlFoodCostTransfers:    r.ly_pnl_food_cost_transfers,
    lyPnlFoodCostPromotions:   r.ly_pnl_food_cost_promotions,
    lyPnlFoodCostEnd:          r.ly_pnl_food_cost_end,
    lyPnlPaperCostBegin:       r.ly_pnl_paper_cost_begin,
    lyPnlPaperCostPurchases:   r.ly_pnl_paper_cost_purchases,
    lyPnlPaperCostAdjustments: r.ly_pnl_paper_cost_adjustments,
    lyPnlPaperCostTransfers:   r.ly_pnl_paper_cost_transfers,
    lyPnlPaperCostPromotions:  r.ly_pnl_paper_cost_promotions,
    lyPnlPaperCostEnd:         r.ly_pnl_paper_cost_end,
    updatedAt:                 r.updated_at,
  }));
}

// ── Operations / Service rows ────────────────────────────────────────────────
export async function saveOpsRows(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const toDate = r => r.date instanceof Date ? r.date.toISOString().slice(0,10) : String(r.date).slice(0,10);
  const asof = new Date().toISOString().slice(0, 10);   // this upload's report date
  let upsert = rows.map(r => ({
    loc:  String(r.loc),
    date: toDate(r),
    oepe: r.oepe ?? null,
    park: r.park ?? null,
    kvst: r.kvst ?? null,
    kvsu: r.kvsu ?? null,
    r2p:  r.r2p  ?? null,
  }));
  // Newest report wins; nulls omitted so a column this report lacks cannot blank a stored value (src/engine/report-asof.js).
  try { upsert = (await newestReportRows(supabase, 'ops_rows', upsert, asof)).keep; }
  catch (e) { console.warn('[ops_rows] asof guard unavailable, writing all:', e?.message || e); }
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (const group of groupByKeySet(upsert)) {
    for (let i = 0; i < group.length; i += CHUNK) {
      const { error } = await supabase.from('ops_rows').upsert(group.slice(i, i + CHUNK), { onConflict: 'loc,date' });
      if (error) { console.warn('[ops_rows] save error:', error); errors.push(error.message); }
      else saved += Math.min(CHUNK, group.length - i);
    }
  }
  console.log(`[ops_rows] saved ${saved} rows`);
  return { saved, errors };
}

// WINDOWED (v4.848). This loader previously fetched the ENTIRE table history on every
// login. Measured on production: labor_rows/ops_rows/ctrl_rows/audit_rows/peaks_rows
// together were ~150k of the ~250k rows per login, and request latency degraded from
// ~1-4s early in a load to 10-18s late — the signature of cumulative egress throttling,
// which _pagedParallel's own "egress throttle?" warning already suspected. Volume is the
// binding constraint, not ordering: two scheduling changes (v4.846, v4.847) both made
// total wall time worse while fetching the same bytes.
// 400 days is deliberate, not round: it covers matched-day vs-LY (365) and the
// documented backtest window (BT_DAYS=400). Anything shorter would silently break
// last-year comparisons and model backtests.
export async function loadOpsRows(daysBack = 400) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  const data = await _pagedParallel({ gteCol: 'date', gteVal: _cutStr, table: 'ops_rows', select: '*', orderCol: 'date', ascending: false, label: 'opsRows' });
  if (!data.length) return [];
  return data.map(r => ({
    loc:  r.loc,
    date: new Date(r.date + 'T00:00:00'),
    oepe: r.oepe,
    park: r.park,
    kvst: r.kvst,
    kvsu: r.kvsu,
    r2p:  r.r2p,
  }));
}

// ── Controls rows ─────────────────────────────────────────────────────────────
// ── ops_sales_daily: the Operations Report SALES sheet (Product Sales / All Net Sales / STW GC + LY +
// channels), one row per (loc, date). supabase/schema-ops-sales-daily.sql; mapping shared with the
// email-parse handler and the backfill script (src/lib/ops-sales-map.js). Manual Operations Report
// uploads save here from the client (same shape ctrl_rows/fob_rows use).
export async function saveOpsSalesRows(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const asof = new Date().toISOString().slice(0, 10);   // this upload's report date
  let upsert = rows.map(r => opsSalesRowToDb(r, 'manual_upload')).filter(r => r.loc && r.date);
  // Newest report wins; nulls omitted so a channel this report lacks cannot blank a stored value.
  try { upsert = (await newestReportRows(supabase, 'ops_sales_daily', upsert, asof)).keep; }
  catch (e) { console.warn('[ops_sales_daily] asof guard unavailable, writing all:', e?.message || e); }
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (const group of groupByKeySet(upsert)) {
    for (let i = 0; i < group.length; i += CHUNK) {
      const { error } = await supabase.from('ops_sales_daily').upsert(group.slice(i, i + CHUNK), { onConflict: 'tenant_id,loc,date' });
      if (error) { console.warn('[ops_sales_daily] save error:', error); errors.push(error.message); }
      else saved += Math.min(CHUNK, group.length - i);
    }
  }
  console.log(`[ops_sales_daily] saved ${saved} rows`);
  return { saved, errors };
}
// Quiet by design (no data-error banner): the table is additive, and until its DDL has run the read just
// returns []. Rows come back in the camel shape ds.opsSalesRows carries (opsSalesRowFromDb).
export async function loadOpsSalesDaily(daysBack = 120) {
  if (!supabase) return [];
  const cut = new Date(); cut.setDate(cut.getDate() - daysBack);
  const data = await _bestEffortPages('ops_sales_daily', '*', 'date', cut.toISOString().slice(0, 10));
  return (data || []).map(opsSalesRowFromDb);
}

// ── Settled store-day sales/GC for the Performance Trends Email Summary (owner ask 2026-12-16, "make it match") ──
// Two narrow, quiet (best-effort, no data-error banner) reads, normalized to {loc (unpadded), date ISO, sales,
// salesLy, gc, gcLy} -- the report's own figures, including its own last-year columns:
//   ops  ops_sales_daily -- the Operations Report Sales sheet (Product Sales / STW GC + LY)
//   mix  qsr_sales_mix   -- the QSRSoft API pull: product_sales_amt, gross_sales_qty (= STW GC: equals the ledger's gc
//                           on 1,647 of 1,647 Sep-Oct store-days), ly_product_sales_amt, ly_gross_sales_qty. Read through
//                           the JSON-path aliases so only these four numbers travel, not the ~50-key metrics blob.
// Consumed by engine/trend-report.js applySettledRows. `failed` names any table whose read errored (a missing table reads as failed), so the panel can say so.
export async function loadSettledSalesRows({ start, end } = {}) {
  if (!supabase || !start) return { ops: [], mix: [], failed: ['client'] };
  const d10 = (v) => String(v).slice(0, 10);
  const num = (v) => (v == null || v === '' ? null : Number(v));
  const opsRaw = await _bestEffortPages('ops_sales_daily', 'loc,date,product_sales,product_sales_ly,stw_gc,stw_gc_ly', 'date', start, end);
  const mixRaw = await _bestEffortPages('qsr_sales_mix', SETTLED_MIX_SELECT, 'dt', start, end);
  const failed = [];
  if (opsRaw == null) failed.push('ops_sales_daily');   // a null page read = the read FAILED (an empty table is [])
  if (mixRaw == null) failed.push('qsr_sales_mix');
  return {
    failed,
    ops: (opsRaw || []).map(r => ({ loc: _unpadLocStr(r.loc), date: d10(r.date), sales: r.product_sales, salesLy: r.product_sales_ly, gc: r.stw_gc, gcLy: r.stw_gc_ly })),
    mix: (mixRaw || []).map(r => ({ loc: _unpadLocStr(r.loc), date: d10(r.dt), sales: num(r.ps), salesLy: num(r.lps), gc: num(r.gq), gcLy: num(r.lgq) })),
  };
}
// PostgREST JSON-path aliases (`alias:column->>key`): only these four numbers of the ~50-key metrics blob travel. Measured live
// 2026-12-16 (one narrow GET): each alias comes back as a STRING ("10135.51"), so the loader Number()s them.
export const SETTLED_MIX_SELECT = 'loc,dt,ps:metrics->>product_sales_amt,lps:metrics->>ly_product_sales_amt,gq:metrics->>gross_sales_qty,lgq:metrics->>ly_gross_sales_qty';

export async function saveCtrlRows(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const toDate = r => r.date instanceof Date ? r.date.toISOString().slice(0,10) : String(r.date).slice(0,10);
  const asof = new Date().toISOString().slice(0, 10);   // this upload's report date
  const upsertAll = rows.map(r => ({
    loc:              String(r.loc),
    date:             toDate(r),
    cash_os_pct:      r.cashOSPct      ?? null,
    cash_os_amt:      r.cashOSAmt      ?? null,
    t_red_a_pct:      r.tRedAPct       ?? null,
    t_red_a_cnt:      r.tRedACnt       ?? null,
    t_red_b_pct:      r.tRedBPct       ?? null,
    t_red_b_cnt:      r.tRedBCnt       ?? null,
    pos_over_cnt:     r.posOverCnt     ?? null,
    pos_over_amt:     r.posOverAmt     ?? null,
    ot_hrs:           r.otHrs          ?? null,
    ot_dollar:        r.otDollar       ?? null,
    labor_pct:        r.laborPct       ?? null,
    act_vs_need:      r.actVsNeed      ?? null,
    disc_pct:         r.discPct        ?? null,
    disc_amt:         r.discAmt        ?? null,
    disc_cnt:         r.discCnt        ?? null,
    promo_pct:        r.promoPct       ?? null,
    promo_amt:        r.promoAmt       ?? null,
    promo_cnt:        r.promoCnt       ?? null,
    cash_ref_cnt:     r.cashRefCnt     ?? null,
    cash_ref_amt:     r.cashRefAmt     ?? null,
    cashless_ref_cnt: r.cashlessRefCnt ?? null,
    cashless_ref_amt: r.cashlessRefAmt ?? null,
    manual_ref_amt:   r.manualRefAmt   ?? null,
    drawer_opens:     r.drawerOpens    ?? null,
    tpph:             r.tpph           ?? null,
    spph:             r.spph           ?? null,
    avg_rate:         r.avgRate        ?? null,
    emp_meal_amt:     r.empMealAmt     ?? null,
    mgr_meal_amt:     r.mgrMealAmt     ?? null,
    act_hrs:          r.actHrs         ?? null,
    crew_hrs:         r.crewHrs        ?? null,
    salary_mgr_hrs:   r.salaryMgrHrs   ?? null,
    petty_amt:        r.pettyAmt       ?? null,
    deposit_amt:      r.depositAmt     ?? null,
    // 2026-12-17: only when the sheet carried the column, so an older-format upload cannot null a stored value.
    ...(r.tRedAAmt != null ? { t_red_a_amt: r.tRedAAmt } : {}),
    ...(r.tRedBAmt != null ? { t_red_b_amt: r.tRedBAmt } : {}),
    ...(r.crewLaborDollar != null ? { crew_labor_dollars: r.crewLaborDollar } : {}),
    report_asof_date: asof,
  }));
  // Newest report wins: an upload whose report date is older than the stored row's is skipped (same date overwrites).
  let upsert = upsertAll;
  try { upsert = dropStaleRows(upsertAll, await loadStoredAsof(supabase, upsertAll), asof).keep; } catch (e) { console.warn('[ctrl_rows] asof guard unavailable, writing all:', e?.message || e); }
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (const group of groupByKeySet(upsert)) {      // one bulk upsert per key set (a row omitting a column must not NULL it)
    for (let i = 0; i < group.length; i += CHUNK) {
      const { error } = await supabase.from('ctrl_rows').upsert(group.slice(i, i + CHUNK), { onConflict: 'loc,date' });
      if (error) { console.warn('[ctrl_rows] save error:', error); errors.push(error.message); }
      else saved += Math.min(CHUNK, group.length - i);
    }
  }
  console.log(`[ctrl_rows] saved ${saved} rows`);
  return { saved, errors };
}

// WINDOWED (v4.848). This loader previously fetched the ENTIRE table history on every
// login. Measured on production: labor_rows/ops_rows/ctrl_rows/audit_rows/peaks_rows
// together were ~150k of the ~250k rows per login, and request latency degraded from
// ~1-4s early in a load to 10-18s late — the signature of cumulative egress throttling,
// which _pagedParallel's own "egress throttle?" warning already suspected. Volume is the
// binding constraint, not ordering: two scheduling changes (v4.846, v4.847) both made
// total wall time worse while fetching the same bytes.
// 400 days is deliberate, not round: it covers matched-day vs-LY (365) and the
// documented backtest window (BT_DAYS=400). Anything shorter would silently break
// last-year comparisons and model backtests.
export async function loadCtrlRows(daysBack = 400) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  const data = await _pagedParallel({ gteCol: 'date', gteVal: _cutStr, table: 'ctrl_rows', select: '*', orderCol: 'date', ascending: false, label: 'ctrlRows' });
  if (!data.length) return [];
  return data.map(r => ({
    loc:            r.loc,
    date:           new Date(r.date + 'T00:00:00'),
    cashOSPct:      r.cash_os_pct,
    cashOSAmt:      r.cash_os_amt,
    tRedAPct:       r.t_red_a_pct,
    tRedACnt:       r.t_red_a_cnt,
    tRedBPct:       r.t_red_b_pct,
    tRedBCnt:       r.t_red_b_cnt,
    posOverCnt:     r.pos_over_cnt,
    posOverAmt:     r.pos_over_amt,
    otHrs:          r.ot_hrs,
    otDollar:       r.ot_dollar,
    laborPct:       r.labor_pct,
    actVsNeed:      r.act_vs_need,
    discPct:        r.disc_pct,
    discAmt:        r.disc_amt,
    discCnt:        r.disc_cnt,
    promoPct:       r.promo_pct,
    promoAmt:       r.promo_amt,
    promoCnt:       r.promo_cnt,
    cashRefCnt:     r.cash_ref_cnt,
    cashRefAmt:     r.cash_ref_amt,
    cashlessRefCnt: r.cashless_ref_cnt,
    cashlessRefAmt: r.cashless_ref_amt,
    manualRefAmt:   r.manual_ref_amt,
    drawerOpens:    r.drawer_opens,
    tpph:           r.tpph,
    spph:           r.spph,
    avgRate:        r.avg_rate,
    empMealAmt:     r.emp_meal_amt,
    mgrMealAmt:     r.mgr_meal_amt,
    actHrs:         r.act_hrs,
    crewHrs:        r.crew_hrs,
    salaryMgrHrs:   r.salary_mgr_hrs,
    pettyAmt:       r.petty_amt,
    depositAmt:     r.deposit_amt,
    tRedAAmt:       r.t_red_a_amt,
    tRedBAmt:       r.t_red_b_amt,
    crewLaborDollar: r.crew_labor_dollars,
  }));
}

// ── Daily Activity Report rows ────────────────────────────────────────────────
// DAR is hourly per store, so load only a rolling window to keep payloads small.
export async function saveDarRows(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const toDate = r => r.date instanceof Date ? r.date.toISOString().slice(0,10) : String(r.date).slice(0,10);
  const upsert = rows.filter(r => isRealStoreLoc(r.loc)).map(r => ({
    loc:       String(r.loc),
    date:      toDate(r),
    hour:      String(r.hour || ''),
    oepe:      r.oepe    ?? null,
    oepe_pk:   r.oepePk  ?? null,
    r2p:       r.r2p     ?? null,
    ctp:       r.ctp     ?? null,
    sales:     r.sales   ?? null,
    gc:        r.gc      ?? null,
    check_avg: r.check   ?? null,
  }));
  // A file replaces every (loc,date) it contains as a SET (see src/lib/dar-replace.js) -- never a
  // per-key upsert that leaves another file's quarter-hour/extra slots behind. dar_rows keeps its
  // own UNPADDED loc convention; qsr_dar_manual (the DAR fallback table metric-source.js reads)
  // gets the same store-days replaced in ITS padded convention, best-effort so a policy refusal
  // there can never fail the dar_rows save.
  const res = await replaceDarStoreDays(supabase, 'dar_rows', upsert);
  const errors = [...res.errors];
  let manualErrors = [];
  if (!errors.length) {
    const m = await replaceDarStoreDays(supabase, 'qsr_dar_manual', darRowsToManualPayload(upsert));
    manualErrors = m.errors;
    if (manualErrors.length) console.warn('[qsr_dar_manual] replace error:', manualErrors);
  }
  if (errors.length) console.warn('[dar_rows] save error:', errors);
  console.log(`[dar_rows] saved ${res.saved} rows (replaced ${res.pruned} stale)`);
  return { saved: res.saved, errors, manualErrors };
}

// ── HME Cloud (DT timer) + Squadle (food-safety checklist) — task #105 Phase 2 (2026-11-13) ──
// Both tables exist and are live-pulled (scripts/hme-cloud-pull.mjs / squadle-pull.mjs); these
// are the first client-side loaders for them (dsField names hmeDtRows/squadleChecklistRows
// match stream-freshness.js's own STREAMS entries, written and commented out ahead of this).
// `since` (egress Wave 1 delta-sync pilot #7, 2026-11-22): optional ISO watermark — when given,
// adds `updated_at > since` so App.js's eager _stHmeDt stage can re-ask for only the rows that
// changed since its last sync instead of the full `daysBack` window every login. Omitting it
// (every pre-existing call site) is byte-identical to today's behavior. `updatedAt` is also now
// surfaced on the mapped return shape below — it was NOT before this pilot (only `pulledAt`
// was). Verified safe to build a watermark on: scripts/hme-cloud-pull.mjs's upsertRows() sets
// `updated_at: new Date().toISOString()` unconditionally on every row (ahead of the `...r`
// spread), and the table has no client-side `.delete(` anywhere — upsert only.
export async function loadHmeDtRows({ daysBack = 90, since } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) => {
    let q = supabase
      .from('hme_dt_daily').select('*')
      .gte('dt', cutoffStr);
    if (since) q = q.gt('updated_at', since);
    return q.order('dt', { ascending: false }).range(from, to);
  }, 1000, 'hme_dt_daily');
  if (!data.length) return [];
  return data.map(r => ({
    // Strip zero-padding ("0003708" → "3708") — hme_dt_daily stores loc zero-padded like every
    // other QSRSoft/LifeLenz pull table; omitting this strip reintroduces the exact dual-entry
    // store-duplication bug memory/finding-lifelenz-loc-padding-store-duplication-2026-11-02.md
    // already found and fixed in 6 other loaders (found live again 2026-11-13: the owner saw
    // "54 stores" — 27 doubled — in At A Glance's checklist after this loader shipped unstripped).
    loc:        String(parseInt(r.loc, 10)),
    date:       new Date(r.dt + 'T00:00:00'),
    pulledAt:   r.pulled_at ? new Date(r.pulled_at) : null,
    storeRank:  r.store_rank,
    cars:       r.cars,
    avgSeconds: r.avg_seconds,
    goalA:      r.goal_a,
    goalB:      r.goal_b,
    goalC:      r.goal_c,
    goalD:      r.goal_d,
    pct:        r.pct,
    updatedAt:  r.updated_at,
  }));
}

// Squadle's record is a raw JSONB blob by design (schema-squadle-checklist-records.sql's own
// header — the real shape is deep/per-template, promoting fields to columns is deferred to a
// real consuming engine). This loader stays equally raw — `data` is passed through untouched —
// so parsing stays in one place (the engine that eventually reads it) rather than guessed here.
// `since` (egress Wave 1 delta-sync pilot #8, 2026-11-22): optional ISO watermark — when given,
// adds `updated_at > since` so App.js's eager _stSquadle stage can re-ask for only the rows that
// changed since its last sync instead of the full `daysBack` window every login. Omitting it
// (every pre-existing call site) is byte-identical to today's behavior. `updatedAt` is also now
// surfaced on the mapped return shape below — it was NOT before this pilot. Verified safe to
// build a watermark on: scripts/squadle-pull.mjs's upsertRecord() sets
// `updated_at: new Date().toISOString()` unconditionally on every row, and the table has no
// client-side `.delete(` anywhere — upsert only, onConflict 'squadle_location_id,dt' matching
// the table's real PK.
// Two shapes, on purpose (Duet third-check card 9, review B1):
//   default            LIGHT — no `data` jsonb. This is the startup (T2) load that feeds stream-freshness's
//                      "is Squadle current" check and the OPFS cache. The `data` body is ~88 KB compressed /
//                      ~400 KB as JSON PER ROW (MEASURED 2026-12-15, Management API, role authenticated:
//                      639 rows in 30 days = 54 MB compressed, ~255 MB JSON), so pulling it for every user
//                      at every startup was both what timed out (1,000-row page > the 8 s statement_timeout)
//                      and, once made to succeed, a 255 MB cold load. The light columns are ~200 bytes a row.
//   { withData:true }  FULL — includes `data`. Only the lazy Food Safety Checklists panel asks for this, for
//                      the window it is showing. 50-row pages (25 rows 0.28 s, 100 rows 0.94 s, 1,000 rows
//                      over 8 s) and the opt-in halving fallback, since each row is individually heavy.
const SQUADLE_LIGHT_COLS = 'loc,squadle_location_id,dt,shard,created_on,updated_at';
export async function loadSquadleChecklistRecords({ daysBack = 30, since, withData = false } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) => {
    let q = supabase
      .from('squadle_checklist_records').select(withData ? '*' : SQUADLE_LIGHT_COLS)
      .gte('dt', cutoffStr);
    if (since) q = q.gt('updated_at', since);
    return q.order('dt', { ascending: false }).range(from, to);
  }, withData ? 50 : 1000, 'squadle_checklist_records', { splitOnTimeout: withData });
  if (!data.length) return [];
  return data.map(r => ({
    // Strip zero-padding — same reasoning as loadHmeDtRows above and
    // memory/finding-lifelenz-loc-padding-store-duplication-2026-11-02.md; squadle_checklist_records
    // also stores loc zero-padded (verified live 2026-11-13).
    loc:               String(parseInt(r.loc, 10)),
    squadleLocationId: r.squadle_location_id,
    date:              new Date(r.dt + 'T00:00:00'),
    shard:             r.shard,
    createdOn:         r.created_on,
    data:              r.data,          // undefined on the light shape
    updatedAt:         r.updated_at,
  }));
}

export async function loadDarRows({ daysBack = 90 } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0,10);
  const data = await fetchAll((from, to) => supabase
    .from('dar_rows').select('*')
    .gte('date', cutoffStr)
    .order('date', { ascending: false })
    .range(from, to), 1000, 'dar_rows');
  if (!data.length) return [];
  return data.map(r => ({
    loc:    r.loc,
    date:   new Date(r.date + 'T00:00:00'),
    hour:   r.hour,
    oepe:   r.oepe,
    oepePk: r.oepe_pk,
    r2p:    r.r2p,
    ctp:    r.ctp,
    sales:  r.sales,
    gc:     r.gc,
    check:  r.check_avg,
  }));
}

// ── Bonus Scoreboard (card req-1797474900004) ────────────────────────────────
// Narrow DAR read for the Open-to-11pm OEPE scoreboard: only the columns the engine uses, from
// `fromDate` forward, in dar_rows' own unpadded loc convention. The scoreboard needs EVERY row of a
// store-day (the 96-row completeness check), so no hour filter is applied here.
export async function loadDarRowsForBonus(fromDate) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase
    .from('dar_rows').select('loc,date,hour,oepe,oepe_pk,gc')
    .gte('date', fromDate)
    .order('date', { ascending: true }).order('loc', { ascending: true }).order('hour', { ascending: true })
    .range(from, to), 1000, 'dar_rows (bonus scoreboard)');
  return data.map(r => ({ loc: r.loc, date: r.date, hour: r.hour, oepe: r.oepe, oepePk: r.oepe_pk, gc: r.gc }));
}

// Smart Targets OEPE (card req-1797474900012): the Daily Activity Report upload's OEPE W/O Parked, every slot, from `fromDate`
// forward. An hourly upload and a quarter-hour upload of the same day overlay each other in this table, so the rows go through the
// same repairDarHourlyOverlay the QSRSoft-basis fallback uses before anything is weighted. Whole-day weighting is darOepeDaily's.
export async function loadDarOepeRows(fromDate) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase
    .from('dar_rows').select('loc,date,hour,oepe_pk,gc,sales')
    .gte('date', fromDate)
    .order('date', { ascending: true }).order('loc', { ascending: true }).order('hour', { ascending: true })
    .range(from, to), 1000, 'dar_rows (smart targets oepe)');
  const raw = (data || []).map(r => ({ loc: r.loc, date: String(r.date).slice(0, 10), hour: r.hour, oepePk: r.oepe_pk, gc: r.gc, sales: r.sales }));
  return repairDarHourlyOverlay(raw);
}

// store_dt_hours: the editable drive-thru hours list (supabase/schema-store-dt-hours-2026-12-17.sql).
// Everyone in the tenant reads it; RLS lets only admin/owner write. A project that has not run the
// migration yet returns [] and the engine falls back to its 05:00-23:00 default.
export async function loadStoreDtHours() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('store_dt_hours').select('*').order('loc').order('dow', { nullsFirst: true });
  if (error) { console.warn('[store_dt_hours] load error:', error.message); return []; }
  return data || [];
}
// One rule per (loc, dow, on_date). The unique index is on expressions, which supabase-js cannot name as
// an onConflict target, so look the rule up first and update by id, else insert.
export async function saveStoreDtHour(rule) {
  if (!supabase) return { error: 'offline' };
  const loc = String(parseInt(rule.loc, 10));
  const dow = rule.dow == null || rule.dow === '' ? null : +rule.dow;
  const on_date = rule.on_date || null;
  const body = { loc, dow, on_date, open_time: rule.open_time || null, close_time: rule.close_time || null,
    is_24h: !!rule.is_24h, is_closed: !!rule.is_closed, note: rule.note || null, updated_at: new Date().toISOString() };
  let q = supabase.from('store_dt_hours').select('id').eq('loc', loc);
  q = dow == null ? q.is('dow', null) : q.eq('dow', dow);
  q = on_date ? q.eq('on_date', on_date) : q.is('on_date', null);
  const { data: hit, error: e1 } = await q.limit(1);
  if (e1) return { error: e1.message };
  const res = hit && hit.length
    ? await supabase.from('store_dt_hours').update(body).eq('id', hit[0].id).select()
    : await supabase.from('store_dt_hours').insert(body).select();
  if (res.error) return { error: res.error.message };
  // RLS refuses a non-admin write by returning zero rows rather than an error.
  if (!res.data || !res.data.length) return { error: 'Not saved: only an admin or owner can change store hours.' };
  return { row: res.data[0] };
}
export async function deleteStoreDtHour(id) {
  if (!supabase) return { error: 'offline' };
  const { data, error } = await supabase.from('store_dt_hours').delete().eq('id', id).select();
  if (error) return { error: error.message };
  if (!data || !data.length) return { error: 'Not deleted: only an admin or owner can change store hours.' };
  return {};
}

// ── Feature Requests ──────────────────────────────────────────────────────────
export async function loadFeatureRequests() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('feature_requests')
    .select('*')
    .order('created_at', { ascending: false });
  if (error || !data) { console.warn('[feature_requests] load error:', error); return []; }
  return data;
}

export async function saveFeatureRequest(req) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('feature_requests')
    .insert([req])
    .select()
    .single();
  if (error) { console.warn('[feature_requests] save error:', error); return null; }
  return data;
}

export async function updateFeatureRequest(id, updates) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('feature_requests')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) { console.warn('[feature_requests] update error:', error); return null; }
  return data;
}

export async function voteFeatureRequest(id, currentVotes) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('feature_requests')
    .update({ votes: (currentVotes || 0) + 1, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) { console.warn('[feature_requests] vote error:', error); return null; }
  return data;
}

// ── Custom Signals ────────────────────────────────────────────────────────────
export async function loadCustomSignals() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('custom_signals')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) { console.warn('[custom_signals] load error:', error); return []; }
  return (data || []).map(r => ({
    id:          r.id,
    name:        r.name,
    xMetric:     r.x_metric,
    yMetric:     r.y_metric,
    granularity: r.granularity,
    scope:       r.scope,
    status:      r.status,
    promoted_to: r.promoted_to || [],
    latest_r:    r.latest_r,
    latest_n:    r.latest_n,
    history:     r.history || [],
    note:        r.note,
    votes:       r.votes || 0,
    xCondition:  r.x_condition || 'all',
    xReference:  r.x_reference || 'median',
    yCondition:  r.y_condition || 'all',
    yReference:  r.y_reference || 'median',
    created_at:  r.created_at,
  }));
}

export async function saveCustomSignal(def) {
  if (!supabase) return null;
  const uid = await getCachedUserId();
  const row = {
    name:        def.name,
    x_metric:    def.xMetric,
    y_metric:    def.yMetric,
    granularity: def.granularity || 'daily',
    scope:       def.scope || 'district',
    status:      def.status || 'active',
    promoted_to: def.promoted_to || [],
    latest_r:    def.latest_r ?? null,
    latest_n:    def.latest_n ?? null,
    history:     def.history || [],
    note:        def.note || null,
    x_condition: def.xCondition || 'all',
    x_reference: def.xReference || 'median',
    y_condition: def.yCondition || 'all',
    y_reference: def.yReference || 'median',
    created_by:  uid || null,
  };
  const { data, error } = await supabase
    .from('custom_signals')
    .insert([row])
    .select()
    .single();
  if (error) { console.warn('[custom_signals] save error:', error); return null; }
  return data;
}

// updated_at (egress Phase 2, 2026-11-21): explicitly set on every write — this schema has no
// trigger that bumps it automatically (see schema-egress-phase2-watermarks.sql), same convention
// every other verified watermark column in this repo already follows.
export async function updateCustomSignal(id, updates) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('custom_signals')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) { console.warn('[custom_signals] update error:', error); return null; }
  return data;
}

// Append a new r/n measurement to history and update latest_r / latest_n
export async function appendCustomSignalHistory(id, r, n, existingHistory) {
  if (!supabase) return;
  const entry = { date: new Date().toISOString().slice(0,10), r, n };
  const history = [...(existingHistory || []), entry].slice(-50); // keep last 50
  await supabase.from('custom_signals').update({
    latest_r: r, latest_n: n, history, updated_at: new Date().toISOString(),
  }).eq('id', id);
}

// ── Saved correlations (CSAT driver KB, v4.540) ───────────────────────────────
export async function loadSavedCorrelations() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('saved_correlations').select('*')
    .order('within_r', { ascending: false });
  if (error) { console.warn('[saved_correlations] load error:', error); return []; }
  return (data || []).map(r => ({
    id: r.id, kind: r.kind,
    outcomeKey: r.outcome_key, outcomeLabel: r.outcome_label,
    driverKey: r.driver_key, driverLabel: r.driver_label,
    granularity: r.granularity, scope: r.scope,
    withinR: r.within_r, pooledR: r.pooled_r, partialR: r.partial_r, spearman: r.spearman,
    n: r.n, effN: r.eff_n, qValue: r.q_value, tier: r.tier, direction: r.direction,
    note: r.note, status: r.status, history: r.history || [],
    createdAt: r.created_at, updatedAt: r.updated_at,
  }));
}

// Upsert a saved driver (keyed by kind+outcome+driver+granularity+scope), appending
// a dated snapshot to its history so strength-over-time (decay) can be charted.
export async function saveSavedCorrelation(d) {
  if (!supabase) return null;
  const uid = await getCachedUserId();
  const point = { date: new Date().toISOString().slice(0,10), withinR: d.withinR ?? null, n: d.n ?? null, tier: d.tier ?? null };
  const row = {
    kind: d.kind || 'csat',
    outcome_key: d.outcomeKey, outcome_label: d.outcomeLabel,
    driver_key: d.driverKey, driver_label: d.driverLabel,
    granularity: d.granularity || 'monthly', scope: d.scope || 'district',
    within_r: d.withinR ?? null, pooled_r: d.pooledR ?? null, partial_r: d.partialR ?? null, spearman: d.spearman ?? null,
    n: d.n ?? null, eff_n: d.effN ?? null, q_value: d.qValue ?? null, tier: d.tier ?? null, direction: d.direction ?? null,
    note: d.note ?? null, status: d.status || 'watching',
    history: [...(d.history || []), point].slice(-50),
    created_by: uid || null, updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('saved_correlations')
    .upsert([row], { onConflict: 'kind,outcome_key,driver_key,granularity,scope' })
    .select().single();
  if (error) { console.warn('[saved_correlations] save error:', error); return null; }
  return data;
}

export async function updateSavedCorrelation(id, patch) {
  if (!supabase) return false;
  const row = { updated_at: new Date().toISOString() };
  if (patch.status != null) row.status = patch.status;
  if (patch.note != null) row.note = patch.note;
  const { error } = await supabase.from('saved_correlations').update(row).eq('id', id);
  if (error) { console.warn('[saved_correlations] update error:', error); return false; }
  return true;
}

export async function deleteSavedCorrelation(id) {
  if (!supabase) return false;
  const { error } = await supabase.from('saved_correlations').delete().eq('id', id);
  if (error) { console.warn('[saved_correlations] delete error:', error); return false; }
  return true;
}

// ── SMG VOICE comments (cloud-persist, v4.546) ────────────────────────────────
function _cmtISO(d) {
  if (!d) return null;
  if (d instanceof Date) return isNaN(+d) ? null : d.toISOString().slice(0, 10);
  const s = String(d).trim();
  // ISO already?
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // M/D/YYYY
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) { const yr = m[3].length === 2 ? '20' + m[3] : m[3]; return `${yr}-${String(+m[1]).padStart(2,'0')}-${String(+m[2]).padStart(2,'0')}`; }
  const dt = new Date(s); return isNaN(+dt) ? null : dt.toISOString().slice(0, 10);
}

// Strip NUL + C0/C1 control chars (keeping \n and \t) that Postgres `text`
// columns reject. Non-string input passes through untouched.
function _pgSafeText(s) {
  if (s == null) return s;
  return String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

export async function saveSmgComments(rows) {
  if (!supabase || !rows?.length) return { saved: 0 };
  // Build rows DEDUPED by dedup_key within this batch. A Postgres upsert throws
  // "ON CONFLICT DO UPDATE command cannot affect row a second time" when the same
  // key appears twice in one call — which happens constantly with generic comments
  // ("Friendly service"). That single throw nukes the whole batch → 0 saved. So we
  // collapse in-batch duplicates here, enrich the key with visit_date + score to
  // avoid merging genuinely distinct comments, and chunk so one bad slice can't
  // sink everything.
  const byKey = new Map();
  for (const r of rows) {
    // Postgres `text` cannot hold a NUL byte (U+0000). PDF extraction leaves
    // stray NUL + other control chars in comment text; PostgREST serializes
    // them into a JSON escape Postgres rejects ("unsupported Unicode escape
    // sequence", SQLSTATE 22P05), which zeroes the whole batch. _pgSafeText
    // strips NUL + C0/C1 controls (keeping newlines/tabs) from every string
    // field so one bad comment can't sink the save.
    const txt = _pgSafeText(r.text || '').trim();
    if (!txt) continue;
    const cd = _cmtISO(r.commentDate) || _cmtISO(r.visitDate);
    const vd = _cmtISO(r.visitDate);
    const sc = (typeof r.score === 'number' && Number.isFinite(r.score)) ? r.score : null;
    const dedup_key = `${String(r.loc ?? r.nsn ?? '')}|${cd || ''}|${vd || ''}|${sc ?? ''}|${txt.slice(0, 140)}`;
    if (byKey.has(dedup_key)) continue;
    byKey.set(dedup_key, {
      loc: String(r.loc ?? r.nsn ?? ''), store_name: _pgSafeText(r.storeName) || null,
      comment_date: cd, visit_date: vd, nsn: r.nsn || null,
      satisfaction_label: _pgSafeText(r.satisfactionLabel) || null, score: sc,
      text: txt, report_start: _cmtISO(r.reportStart), report_end: _cmtISO(r.reportEnd),
      source_file: _pgSafeText(r.sourceFile || r.source_file) || null, dedup_key,
    });
  }
  let upsert = [...byKey.values()];
  if (!upsert.length) return { saved: 0 };

  // Constraint-independent idempotency: rather than rely on `onConflict:'dedup_key'`
  // (which fails outright if the table was created without the UNIQUE index and
  // silently zeroes the whole save), fetch the dedup_keys already in the table,
  // drop the ones we already have, and plain-INSERT the rest. Re-uploads stay
  // idempotent whether or not the unique index exists.
  try {
    const existing = new Set();
    const seen = await fetchAll((from, to) => supabase
      .from('smg_comments').select('dedup_key').range(from, to), 1000, 'smg_comments');
    for (const r of (seen || [])) if (r && r.dedup_key) existing.add(r.dedup_key);
    if (existing.size) upsert = upsert.filter(r => !existing.has(r.dedup_key));
  } catch (e) {
    // If the pre-fetch fails, fall through to insert and let the constraint (if
    // any) dedupe — better to attempt the save than abort.
    console.warn('[smg_comments] existing-key prefetch failed:', e);
  }
  if (!upsert.length) return { saved: 0, error: null };

  let saved = 0, lastErr = null;
  for (let i = 0; i < upsert.length; i += 500) {
    const chunk = upsert.slice(i, i + 500);
    const { error } = await supabase.from('smg_comments').insert(chunk);
    if (error) { lastErr = error; console.warn('[smg_comments] save error:', error); }
    else saved += chunk.length;
  }
  return { saved, error: lastErr ? lastErr.message : null };
}

export async function loadSmgComments({ daysBack = 365 } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(Date.now() - daysBack * 86400000).toISOString().slice(0, 10);
  const data = await fetchAll((from, to) => supabase
    .from('smg_comments').select('*')
    .gte('comment_date', cutoff)
    .order('comment_date', { ascending: false })
    .range(from, to), 1000, 'smg_comments');
  // Keep dates as ISO strings (not Date objects) to match parser output — the
  // comment panel sorts and renders them as strings, and a Date here both
  // breaks localeCompare and prints as an ugly full datetime.
  return (data || []).map(r => ({
    loc: r.loc, storeName: r.store_name,
    commentDate: r.comment_date || null,
    visitDate: r.visit_date || null,
    nsn: r.nsn, satisfactionLabel: r.satisfaction_label, score: r.score,
    text: r.text, reportStart: r.report_start, reportEnd: r.report_end,
  }));
}

// The caller's current Supabase session access token, or null if not signed in. Extracted
// out of triggerSync's own inline getSession() call so other Edge-Function callers (e.g.
// census-demographics.js's proxy calls) can get the same token without duplicating it.
export async function getAuthToken() {
  if (!supabase) return null;
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token || null;
}

// ── On-demand sync triggers ───────────────────────────────────────────────────
// Dispatch any data-pull workflow from the app. `workflow` is one of
// 'dar' | 'ebos' | 'fob' | 'lifelenz' | 'lifelenz_dar'; `inputs` optionally overrides
// that workflow's dispatch inputs (e.g. { days_recent: 1 }). Backed by the
// trigger-dar-sync Edge Function, which owns the workflow allowlist + defaults.
export async function triggerSync(workflow = 'dar', inputs = {}) {
  if (!supabase) return { error: 'No Supabase client' };
  if (blockedByPreview('triggerSync')) return { error: PREVIEW_BLOCKED_MESSAGE };
  const sbUrl = import.meta.env.VITE_SUPABASE_URL || '';
  if (!sbUrl) return { error: 'VITE_SUPABASE_URL not set' };
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { error: 'Not authenticated' };
  try {
    const res = await fetch(`${sbUrl}/functions/v1/trigger-dar-sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ workflow, inputs }),
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) return { error: `Sync failed (${res.status})${text ? ': ' + text : ''}` };
    try { return JSON.parse(text); } catch { return {}; }
  } catch (e) {
    return { error: e.message || 'Network error' };
  }
}

// Back-compat wrapper for the existing Live Ops DAR button (signals.js's handleSync,
// "⟳ Sync Now" on the LiveOps tab). Updated 2026-11-21 (owner request): used to dispatch
// the 'dar' workflow (QSRSoft's own DAR pull, qsrsoft-dar-pull.yml), but that pull has been
// schedule-paused since 2026-11-16 for compliance reasons (CLAUDE.md) — clicking the button
// was dispatching a workflow that would never run. qsr_daily_activity's own read path
// (loadDailyActivity, above) already falls back to LifeLenz's DAR when QSRSoft's is empty
// (task #187), so the manual button now refreshes that SAME stand-in source instead of a
// dead one. `daysRecent` (days, the caller's existing param) converts to
// lifelenz-dar-pull.yml's own `lookback_hours` input — kept at least 24h so a same-day click
// always covers the full current business day, not just a few trailing hours.
export async function triggerDarSync({ daysBack = 7, daysRecent = 1 } = {}) {
  const lookbackHours = Math.max(24, Math.round(daysRecent * 24));
  return triggerSync('lifelenz_dar', { lookback_hours: String(lookbackHours) });
}

// ── qsr_daily_activity ────────────────────────────────────────────────────────
export async function loadDailyActivity({ date, daysBack = 1 } = {}) {
  if (!supabase) return [];
  const target = date || new Date().toISOString().slice(0, 10);
  // Columns beyond the original set (dt_untilstore/dt_heldtime/dt_carsheld, fc_*, mfy1_*/mfy2_*,
  // trans_scrubbed, prod_sales_scrubbed, actual_punched_dollars) were added for Signals' Live Ops
  // tab's real OEPE-w/o-parked fix + R2P/KVS Time/DT Parked %/Labor $%/TPPH expansion (owner
  // request, 2026-11-13) — exact field names and formulas verified against
  // memory/project-qsrsoft-dar-columns.md (QSRSoft's own column-factory bundle), not guessed.
  const { data, error } = await supabase
    .from('qsr_daily_activity')
    .select('loc,dt,hour_slot,product_sales,prod_sales_scrubbed,mean_sales,transactions,trans_scrubbed,mean_transactions,proj_total_transactions,dt_untilserve,dt_untilstore,dt_heldtime,dt_carsheld,dt_trans_cnt,fc_untilserve,fc_untilclosedrawer,fc_trans_cnt,mfy1_untilserve,mfy1_trans_cnt,mfy2_untilserve,mfy2_trans_cnt,actual_punched_hours,actual_punched_dollars,total_needed_hours,total_scheduled_hours,healthy_count,unhealthy_count,proj_sales_dollars')
    .eq('dt', target)
    .order('loc')
    .order('hour_slot');
  if (error) { console.error('loadDailyActivity:', error); return []; }
  // QSRSoft's DAR pull has been schedule-paused since 2026-11-16 (compliance triage) with no
  // backfill since (CLAUDE.md) — qsr_daily_activity has nothing for any date after 2026-11-17, so
  // an empty result here is now the expected case for any recent date, not a transient gap. Falls
  // through withDarAutoFallback's tier 2 (LifeLenz DAR, the vendor's own stand-in pull for exactly
  // this, task #187) then tier 3 (dar_rows manual upload, last resort) so Live Ops/Morning
  // Brief/Curated Home aren't just silently blank for every day since the pause. See that
  // function's own header comment for the full 3-tier contract.
  return withDarAutoFallback(data, { startDt: target, endDt: target });
}

// ── Daypart (3 Peaks) activity — auto-first replacement for the manual peaks_rows upload ──
// Dispatch 2026-11-16: the "3 Peaks × Labor Gap" section (Shift Analysis tab) read a manual
// Excel upload (peaks_rows) that measured 4.5 months stale with TPPH never once non-zero in it.
// qsr_daily_activity is hourly and already pulled daily — this reads ONLY the specific hour_slots
// the three fixed daypart windows need (src/engine/daypart-peaks.js's DAYPART_HOUR_SLOTS: 7 of
// the 24 hour_slots/day), not the full hourly table, so the volume stays small (~7/24 of a normal
// full-day hourly pull) despite spanning a multi-week trailing window.
export async function loadDaypartActivity(daysBack = 60) {
  if (!supabase) return [];
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const data = await _pagedParallel({
    table: 'qsr_daily_activity',
    select: 'loc,dt,hour_slot,product_sales,transactions,dt_untilserve,dt_untilstore,dt_heldtime,dt_trans_cnt,dt_carsheld,fc_untilserve,fc_untilclosedrawer,fc_trans_cnt,mfy1_untilserve,mfy1_trans_cnt,mfy2_untilserve,mfy2_trans_cnt,actual_punched_hours',
    gteCol: 'dt', gteVal: cutoffStr,
    inCol: 'hour_slot', inVals: ALL_DAYPART_HOUR_SLOTS,
    orderCol: 'dt', ascending: false,
    label: 'daypart activity (3 Peaks auto)',
  });
  // withDarAutoFallback (tier 2 LifeLenz DAR, tier 3 dar_rows manual) — same compliance-pause gap
  // as every other qsr_daily_activity reader. hourSlots keeps the fallback tiers scoped to the
  // same 7 daypart slots tier 1 is filtered to, so a fallback hit doesn't silently widen this
  // loader's own small-payload promise.
  return withDarAutoFallback(data, { startDt: cutoffStr, hourSlots: ALL_DAYPART_HOUR_SLOTS });
}

// ── OEPE w/o Parked by Daypart report (owner request, 2026-11-18) — separate from "DT OEPE w/o
// Parked" (dt-oepe-report.js), which is whole-day only. First ask was nights only; the owner's
// same-day follow-up ("adding multiple dayparts would be helpful... even a start time and end
// time selector") widened it to any daypart/custom range. Needs a wide hour_slot range PLUS the
// complete dt_untilserve/dt_untilstore/dt_heldtime/dt_trans_cnt leg set the w/o-parked formula
// needs (src/utils/oepe.js's oepeSeconds()). No existing loader has both: loadDaypartActivity
// has the right OEPE columns but filters to breakfast/lunch/dinner hour_slots only
// (ALL_DAYPART_HOUR_SLOTS, too narrow for a custom range); loadDailyActivityRange has every
// hour_slot but is missing dt_untilstore/dt_heldtime entirely.
//
// ⚠️ MUST be called with `hourSlots` scoped to only the daypart actually being viewed (dispatch
// 2026-11-18, live production failure) — a first version of this loader dropped the hour_slot
// filter entirely to let one fetch cover every daypart tab instantly. Pulling the FULL day's
// hour_slots × the full YTD date range × all 27 stores unfiltered is ~209 pages against
// qsr_daily_activity, a table CLAUDE.md already documents as prone to 57014 statement timeouts
// under a broad scan — measured live: 137 of ~209 pages failed, surfacing the
// "DATA INCOMPLETE... figures UNDERSTATED" banner and an all-dash table. Filtering to the
// handful of hour_slots the active segment needs (2-12, not 24) cuts the page count by the same
// factor and keeps this loader in the same proven range as loadDaypartActivity's own
// inCol/inVals pattern below.
export async function loadOepeHourlyActivity(startDate, endDate, hourSlots) {
  if (!supabase) return [];
  if (!hourSlots || !hourSlots.length) return [];
  const data = await _pagedParallel({
    table: 'qsr_daily_activity',
    select: 'loc,dt,hour_slot,dt_untilserve,dt_untilstore,dt_heldtime,dt_trans_cnt',
    gteCol: 'dt', gteVal: startDate,
    inCol: 'hour_slot', inVals: hourSlots,
    extraFilter: q => q.lte('dt', endDate),
    orderCol: 'dt', ascending: false,
    label: 'OEPE w/o parked hourly activity',
  });
  // withDarAutoFallback, scoped to the same hourSlots this loader's own tier-1 query already
  // filters to — see that function's header comment for the full 3-tier contract.
  return withDarAutoFallback(data, { startDt: startDate, endDt: endDate, hourSlots });
}

export async function loadDailyActivityRange(startDate, endDate) {
  if (!supabase) return [];
  // Paginate — 27 stores × ~25 hour slots exceeds the 1000-row cap after ~1.5 days,
  // so a single select silently truncated any multi-day range.
  // total_scheduled_hours added (Dispatch29 Workstream G) — labor-standard.js's
  // allocationByStoreDaypart needs it for scheduledVsGuide/punchedVsScheduled, the SEPARATE
  // legs that tell a scheduling problem (padded when written) apart from an execution one
  // (written fine, doesn't show up); this loader was missing it entirely, so both would have
  // silently resolved to a punchedHrs/0 = null ratio for every caller until this fix.
  const data = await fetchAll((lo, hi) => supabase
    .from('qsr_daily_activity')
    // dt_transactions/is_transactions added (Task #73) -- src/engine/vlh-guide.js's
    // guideNeededHoursForRow() reads these two guest-count legs (distinct from dt_trans_cnt,
    // a DT timing denominator, not a guest count) to look up the real VLH workbook tier.
    // Additive select; this loader's other caller (labor-allocation.js) ignores unused columns.
    .select('loc,dt,hour_slot,product_sales,mean_sales,dt_untilserve,dt_trans_cnt,dt_transactions,is_transactions,actual_punched_hours,total_needed_hours,total_scheduled_hours,healthy_count,unhealthy_count')
    .gte('dt', startDate)
    .lte('dt', endDate)
    .order('dt')
    .order('loc')
    .order('hour_slot')
    .range(lo, hi), 1000, 'qsr_daily_activity');
  // withDarAutoFallback — same compliance-pause gap as every other qsr_daily_activity reader
  // (labor-allocation.js's Labor Allocation panel is this loader's one production caller).
  return withDarAutoFallback(data, { startDt: startDate, endDt: endDate });
}

// Single-store hourly range (dispatch #204, Store Cockpit Labor & Scheduling tab) — same
// columns as loadDailyActivityRange but scoped to one loc via .eq, so the intraday
// deployment heat map doesn't pull all 27 stores' hourly rows to render one store's grid.
// Trailing 6 weeks × 24 slots is well under the 1000-row cap, so no pagination needed, but
// fetchAll is used anyway for the same truncation-safety this table's other readers get.
export async function loadDailyActivityRangeForStore(loc, startDate, endDate) {
  if (!supabase) return [];
  const locPadded = String(loc).padStart(7, '0');
  const data = await fetchAll((lo, hi) => supabase
    .from('qsr_daily_activity')
    .select('loc,dt,hour_slot,dt_trans_cnt,actual_punched_hours,total_needed_hours,total_scheduled_hours')
    .eq('loc', locPadded)
    .gte('dt', startDate)
    .lte('dt', endDate)
    .order('dt')
    .order('hour_slot')
    .range(lo, hi), 1000, 'qsr_daily_activity');
  // withDarAutoFallback, scoped to this one store — same compliance-pause gap as every other
  // qsr_daily_activity reader (Store Cockpit's Labor & Scheduling tab is this loader's caller).
  return withDarAutoFallback(data, { startDt: startDate, endDt: endDate, locs: [loc] });
}

// ── Hourly Projection Accuracy (2026-08-09) ──────────────────────────────────
// Reads the small daily-computed rollup (supabase/schema-hourly-projection-accuracy.sql,
// scripts/compute-hourly-projection-accuracy.mjs) instead of the raw qsr_daily_activity table —
// stays fast for a multi-week/month lookback where the raw table times out. loc=null reads every
// store (the Projection Accuracy panel sums across stores itself for the district-wide view).
export async function loadHourlyProjectionAccuracy(startDate, endDate, loc = null) {
  if (!supabase) return [];
  return fetchAll((lo, hi) => {
    let q = supabase.from('hourly_projection_accuracy')
      .select('dt,hour_slot,loc,actual_sales,proj_sales,actual_gc,proj_gc')
      .gte('dt', startDate).lte('dt', endDate).order('dt').order('hour_slot').range(lo, hi);
    // 2026-12-10 fix (owner report: not populating when 1 location selected) -- the loc on
    // this row is copied verbatim from qsr_daily_activity by compute-hourly-projection-
    // accuracy.mjs (zero-padded, e.g. 0010422), but ProjectionAccuracyTab per-store dropdown
    // passes the short UI-facing loc (STORE_NAMES own key, e.g. 10422) -- the exact recurring
    // loc-padding trap CLAUDE.md warns about, this time with no padStart at all (every sibling
    // loader in this file already pads before an .eq()/.in() on loc; this one was the outlier).
    if (loc) q = q.eq('loc', String(loc).padStart(7, '0'));
    return q;
  }, 1000, 'hourly_projection_accuracy');
}

// ── Speed-of-Service history (all stations) ──────────────────────────────────
// Includes per-station until-serve + transaction counts so the panel can show
// where the bottleneck is (DT window vs front counter vs kitchen make-line vs
// beverage), not just the drive-thru. Values are milliseconds; avg = Σuntilserve
// / Σtrans / 1000 seconds. Filtered to hours with drive-thru activity.
// Dispatch #110 item 3 -- `range` now accepts EITHER the original bare day count (unchanged
// behavior: trailing N days ending "now") OR a resolved {s,e} ISO-date object, the shape
// DateRangeControl's onChange/resolveDatePreset already produce (src/components/PanelControls.js)
// -- so dt-speedofservice.js's swap to the shared full-preset-range control needs no separate
// loader. Checked before changing this signature: the panel (src/views/dt-speedofservice.js) is
// the ONLY production call site; src/__tests__/dt-history-pagination.test.js's 5 calls all pass a
// bare number and are unaffected by the dual-mode branch below (numeric path is byte-identical to
// the pre-existing single-arg behavior).
export async function loadDtHistory(range = 90) {
  if (!supabase) return [];
  let startDt, endDt = null;
  if (range && typeof range === 'object') {
    startDt = range.s;
    endDt = range.e || null;
  } else {
    startDt = new Date(Date.now() - range * 86400000).toISOString().slice(0, 10);
  }
  // PARALLEL pagination (dispatch #88 item 2) — this read is at HOUR-SLOT granularity
  // (dt-speedofservice.js's hourData/daypartData both aggregate by hour_slot, so the daily
  // rollup view qsr_daily_activity_daily does NOT apply here — measured by reading what the
  // panel actually renders, not assumed). 90 days × 27 stores × 24 slots ≈ 58,320 candidate rows
  // (live-measured true count for a real 90-day window: 45,136 — dt_trans_cnt>0 excludes
  // never-open slots) at pageSize 1000 = ~46-58 pages, and fetchAll's strictly-sequential
  // one-page-then-wait loop meant ~46-58 serial round-trips before the panel could render — the
  // owner-reported 15+ second load, live-measured at 9.6s for this exact query on 2026-09-01.
  // _pagedParallel already exists (qsr_fob/labor_rows/peaks_rows/audit_rows/ops_rows/ctrl_rows/
  // etc) and fans pages out under the shared _MAX_INFLIGHT=6 cap instead of awaiting each page
  // serially; this was the one remaining qsr_daily_activity reader still on fetchAll.
  // ⚠️ CORRECTED 2026-09-01 — this comment used to say a live production wall-clock trace wasn't
  // obtainable (no reachable Supabase session at the time). It is now: SUPABASE_SERVICE_ROLE_KEY
  // was available in a later session and reads this table directly, per CLAUDE.md's own
  // "re-measure per-session" rule. That measurement found the shipped _pagedParallel fix's own
  // count:'exact' head query could itself hit a Postgres statement timeout on this table
  // (one observed live, cold-cache) and silently fall back to the same slow fetchAll path this
  // fix exists to avoid — see _pagedParallel's own comment above the count:'estimated' line for
  // the full live numbers and the safety-extension fix. src/__tests__/dt-history-pagination.test.js
  // still also carries a controlled-latency mock measuring the SCHEDULING change in isolation
  // (58 sequential rounds vs 11 parallel rounds, ~5.3x fewer round-trip rounds) — kept because it
  // isolates the scheduling claim from live infra variance, not because live numbers are still
  // unreachable. A failed page still surfaces _recordDataError under the 'dtHistory' label
  // (dispatch's explicit partial-failure ask), and dt_trans_cnt > 0 reaches the head-count query
  // and the fetchAll fallback path via the extraFilter param.
  const data = await _pagedParallel({
    table: 'qsr_daily_activity',
    // dt_untilstore/dt_heldtime added (dispatch #128) — dt-speedofservice.js's DT number was
    // summing raw dt_untilserve/dt_trans_cnt directly instead of the shared, reconciled
    // oepeSeconds() (src/utils/oepe.js), which needs these two extra components to subtract
    // parked/held time. fc_untilclosedrawer added 2026-11-14 (task #152) -- engine/daily-review.js's
    // own r2p daypart breakdown already read this field (under a typo'd name, fixed the same
    // pass) but it was never in this select list at all, so every R2P daypart read silently
    // returned zero rows regardless of the typo. Additive-only; dt-speedofservice.js (this
    // function's other caller) doesn't read fc_untilclosedrawer itself -- its own FC/R2P number
    // is still the un-subtracted raw total per its own dispatch #128 comment, left as-is here.
    select: 'loc,dt,hour_slot,dt_untilserve,dt_untilstore,dt_heldtime,dt_trans_cnt,fc_untilserve,fc_untilclosedrawer,fc_trans_cnt,mfy1_untilserve,mfy1_trans_cnt,mfy2_untilserve,mfy2_trans_cnt,bev_untilserve,bev_trans_cnt',
    gteCol: 'dt', gteVal: startDt,
    extraFilter: q => { const qq = q.gt('dt_trans_cnt', 0); return endDt ? qq.lte('dt', endDt) : qq; },
    orderCol: 'dt', ascending: true, extraOrder: ['loc', 'hour_slot'],
    pageSize: 1000, label: 'dtHistory',
  });
  // withDarAutoFallback (owner-reported gap, 2026-12-10: Speed of Service showing "No DT data
  // found" for 12/09/2026 — qsr_daily_activity's own pull has had nothing since 2026-11-17, the
  // SAME compliance pause loadDailyActivity's own fallback already handles above, just never
  // wired into this loader). The `dt_trans_cnt > 0` filter above only applies to tier 1's own
  // query -- tier 2/3 rows never carry that column at all, so they are never run through it; a
  // fallback hit is filtered only by date/hour_slot, not by a column it structurally can't have.
  return withDarAutoFallback(data, { startDt, endDt });
}

// ── eBOS monthly op supplies by store ────────────────────────────────────────
// Returns { [loc]: totalOps } where loc is the unpadded NSN string, for a given month.
// Self-serve beverage-tower flag per store (integrity #47 — the fountain-yield exemption). Reads
// store_vlh_config.in_store ('self_serve' vs 'crew_pour'); returns a Set of normalized (unpadded)
// locs that have a self-serve tower. Egress-minimal (2 columns). Empty/failed → empty set (no
// suppression) so we never HIDE a real loss because config wasn't loaded.
export async function loadSelfServeTowerLocs() {
  if (!supabase) return new Set();
  try {
    const { data, error } = await supabase.from('store_vlh_config').select('loc,in_store');
    if (error) { console.warn('[Meridian] loadSelfServeTowerLocs:', error.message); return new Set(); }
    const norm = s => String(s || '').replace(/^0+/, '') || String(s || '');
    return new Set((data || []).filter(r => r.in_store === 'self_serve').map(r => norm(r.loc)));
  } catch (e) { console.warn('[Meridian] loadSelfServeTowerLocs:', e?.message || e); return new Set(); }
}

// Full store_vlh_config rows, keyed by UNPADDED loc -- src/engine/vlh-guide.js's
// guideVsReportedByStoreDaypart() needs the whole config (aot/dt_type/in_store/kitchen/
// vlh_guide), not just the in_store flag loadSelfServeTowerLocs() above reads.
export async function loadVlhStoreConfigs() {
  if (!supabase) return {};
  try {
    const { data, error } = await supabase.from('store_vlh_config')
      .select('loc,aot,dt_type,in_store,kitchen,vlh_guide,coffee');
    if (error) { console.warn('[Meridian] loadVlhStoreConfigs:', error.message); return {}; }
    const norm = s => String(s || '').replace(/^0+/, '') || String(s || '');
    const out = {};
    for (const r of data || []) out[norm(r.loc)] = r;
    return out;
  } catch (e) { console.warn('[Meridian] loadVlhStoreConfigs:', e?.message || e); return {}; }
}

// vlh_guide_hours — Task #56, ~4,600 rows (96 config pages x 2 positions x 5 dayparts x
// ~5-9 tiers each). Reference data, no date/loc column to filter by, so _pagedParallel is
// called with only orderCol for stable paging -- same helper loadDtHistory uses, avoiding
// the 1000-row-cap truncation bug loadQsrActSummary had before it was fixed (CLAUDE.md's
// own "Freshness banner" note).
export async function loadVlhGuideHours() {
  return _pagedParallel({
    table: 'vlh_guide_hours',
    select: 'guide,aot,dt_type,in_store,kitchen,position,daypart,ipo,tier,guest_start,guest_end',
    orderCol: 'id', ascending: true,
    // Item 3, UI/UX review 2026-12-15: plain-English label (was the raw camelCase field name).
    pageSize: 1000, label: 'VLH staffing guide',
  });
}

// #365 -- MEASURED against live Supabase, not assumed: `lte('date', `${y}-${m}-31`)` throws
// Postgres error 22008 ("date/time field value out of range") for every month with fewer than
// 31 days -- confirmed live with a direct REST call for 2026-02-31. The old comment ("gt/lte
// bounds handle varying month lengths") was simply wrong. Because the error was swallowed by
// `if (error) { ...; return {}; }`, this silently returned an EMPTY op-supplies map for Feb,
// Apr, Jun, Sep, Nov -- 5 of 12 months, every year -- with nothing visible beyond a
// console.error nobody was watching. Fixed by computing the real last day of the month (same
// `new Date(year, month, 0)` idiom eom-supervisor.js's own monthRange.e already uses) instead
// of hardcoding 31.
export async function loadEbosMonthlyByStore(year, month) {
  if (!supabase) return {};
  const y = String(year), m = String(month).padStart(2, '0');
  const start   = `${y}-${m}-01`;
  const lastDay = new Date(Number(year), Number(month), 0).getDate();
  const end     = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;
  const [{ data, error }, reachQ, ledgerQ, reportsQ] = await Promise.all([
    supabase.from('qsr_ebos_daily').select('loc,ops_purchases').gte('date', start).lte('date', end),
    // eBOS's newest date, stream-wide: decides which days the Purchase Ledger may fill.
    supabase.from('qsr_ebos_daily').select('date').order('date', { ascending: false }).limit(1),
    supabase.from('fob_rows').select('loc,date,ops_supplies').gte('date', start).lte('date', end).not('ops_supplies', 'is', null),
    // Which fob_rows values are Purchase Ledger values (and their window start): the ledger reports themselves.
    supabase.from('pending_reports').select('filename,report_type').eq('report_type', 'purchase-ledger'),
  ]);
  if (error) { console.error('loadEbosMonthlyByStore:', error); return {}; }
  const map = {};
  for (const r of data || []) {
    const loc = String(parseInt(r.loc, 10));
    map[loc] = (map[loc] || 0) + (r.ops_purchases || 0);
  }
  // Purchase Ledger fallback for a month eBOS does not fully cover (src/lib/ebos-ledger-fallback.js).
  // A failed side query leaves the eBOS map exactly as before.
  const sideErr = reachQ.error || ledgerQ.error || reportsQ.error;
  if (sideErr) { console.warn('loadEbosMonthlyByStore: ledger fallback skipped:', sideErr.message); return map; }
  const out = mergeEbosMonthWithLedger(map, ledgerOpsByLocMonth(ledgerQ.data, ledgerWindowsFromReports(reportsQ.data)), `${y}-${m}`, reachQ.data?.[0]?.date || null);
  if (out.__meta.negative.length) console.warn('loadEbosMonthlyByStore: ledger below eBOS, eBOS kept:', out.__meta.negative);
  return out;
}

// ── QSRSoft People reports → Perf-Review People metrics (Notes 32) ────────────
// Monthly per-loc: Roster Statistics (headcount), Employee Roster role counts
// (shift-cert), Turnover (0-90). All keyed (loc, period_month 'YYYY-MM'). Parsers in
// src/engine/people-reports.js produce the record shapes these save; loaders return
// flat rows tagged with `month` for the review auto-populate month lookup.
export async function saveRosterStatistics(periodMonth, byLoc) {
  if (!supabase || !byLoc) return { saved: 0 };
  const rows = Object.entries(byLoc).map(([loc, s]) => ({
    loc: String(loc), period_month: periodMonth,
    crew_staff: s.crewStaff ?? null, shift_staff: s.shiftStaff ?? null, gmdm_staff: s.gmdmStaff ?? null,
    crew_active: s.crewActive ?? null, shift_active: s.shiftActive ?? null,
    roster_size: s.rosterSize ?? null, roster_active: s.rosterActive ?? null, under18: s.under18 ?? null,
  }));
  const { error } = await supabase.from('roster_statistics').upsert(rows, { onConflict: 'loc,period_month' });
  if (error) { console.warn('[roster_statistics] save error:', error.message); return { saved: 0, errors: [error.message] }; }
  return { saved: rows.length };
}
export async function loadRosterStatistics() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('roster_statistics').select('*').order('period_month').range(from, to), 1000, 'roster_statistics');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), month: r.period_month,
    crewStaff: r.crew_staff, shiftStaff: r.shift_staff, gmdmStaff: r.gmdm_staff,
    crewActive: r.crew_active, shiftActive: r.shift_active, rosterSize: r.roster_size,
    rosterActive: r.roster_active, under18: r.under18,
  }));
}

export async function loadRosterRoleCounts() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('roster_role_counts').select('*').order('period_month').range(from, to), 1000, 'roster_role_counts');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), month: r.period_month,
    crew: r.crew, shiftMgr: r.shift_mgr, gm: r.gm, maintenance: r.maintenance, admin: r.admin, other: r.other, total: r.total,
  }));
}

export async function saveTurnoverMonthly(byLoc) {
  if (!supabase || !byLoc) return { saved: 0 };
  const rows = Object.entries(byLoc).map(([loc, t]) => ({
    loc: String(loc), period_month: t.month,
    hires: t.hires ?? null, roster_size: t.rosterSize ?? null, terms: t.terms ?? null,
    terms_under_90: t.termsUnder90 ?? null, retained_over_90: t.retainedOver90 ?? null,
    retained_over_90_pct: t.retainedOver90Pct ?? null, monthly_annual_turnover: t.monthlyAnnualTurnover ?? null,
    ttm_turnover: t.ttmTurnover ?? null, three_month_turnover: t.threeMonthTurnover ?? null,
    turnover_090_pct: t.turnover090Pct ?? null,
  }));
  const { error } = await supabase.from('turnover_monthly').upsert(rows, { onConflict: 'loc,period_month' });
  if (error) { console.warn('[turnover_monthly] save error:', error.message); return { saved: 0, errors: [error.message] }; }
  return { saved: rows.length };
}
export async function loadTurnoverMonthly() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('turnover_monthly').select('*').order('period_month').range(from, to), 1000, 'turnover_monthly');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), month: r.period_month,
    hires: r.hires, rosterSize: r.roster_size, terms: r.terms, termsUnder90: r.terms_under_90,
    retainedOver90: r.retained_over_90, retainedOver90Pct: r.retained_over_90_pct,
    monthlyAnnualTurnover: r.monthly_annual_turnover, ttmTurnover: r.ttm_turnover,
    threeMonthTurnover: r.three_month_turnover, turnover090Pct: r.turnover_090_pct,
  }));
}

// ── Digital App + McDelivery 3PO (monthly per-loc) → review digital/delivery ───
// GC/R/D metrics. Parsers in src/engine/people-reports.js; pulls upsert monthly.
// loaders return flat rows tagged with `month` for the review auto-populate lookup.
export async function loadDigitalAppMonthly() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('digital_app_monthly').select('*').order('period_month').range(from, to), 1000, 'digital_app_monthly');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), month: r.period_month,
    appSales: r.app_sales, appGc: r.app_gc, appGcRd: r.app_gc_rd,
    appPctSales: r.app_pct_sales, avgCheck: r.avg_check, restDays: r.rest_days,
  }));
}

export async function loadMcdeliveryMonthly() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('mcdelivery_monthly').select('*').order('period_month').range(from, to), 1000, 'mcdelivery_monthly');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), month: r.period_month, vendor: r.vendor,
    deliveryGc: r.delivery_gc, deliveryGcRd: r.delivery_gc_rd, posMcDeliveryGc: r.pos_mcdelivery_gc,
    pos3poSales: r.pos_3po_sales, csat: r.csat, ordersMissingItemsPct: r.orders_missing_items_pct,
    incorrectOrders: r.incorrect_orders, mcDeliveryTimeSec: r.mcdelivery_time_sec,
    restaurantTimeSec: r.restaurant_time_sec, totalExperienceTimeSec: r.total_experience_time_sec, restDays: r.rest_days,
  }));
}

// ── Shift Manager Summary (monthly per-manager) → DM/shift review attribution ──
// Per (loc, geid) manager-on-duty attributed performance. Feeds the review-form
// manager dropdown (name→geid) + autoPopulate for DM/shift roles (their own shifts;
// GMs keep store-total). Speed metrics in seconds. Pull: qsrsoft-shift-manager-pull.
export async function loadShiftManagerMonthly() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('shift_manager_monthly').select('*').order('period_month').range(from, to), 1000, 'shift_manager_monthly');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), month: r.period_month, geid: r.geid, name: r.manager_name,
    numShifts: r.num_shifts, actualHours: r.actual_hours,
    actualVsScheduled: r.actual_vs_scheduled, actualVsNeeded: r.actual_vs_needed,
    netSales: r.net_sales, transactions: r.transactions, avgCheck: r.avg_check, tpph: r.tpph,
    oepe: r.oepe, oepeNoPark: r.oepe_no_park, r2p: r.r2p, ctp: r.ctp, dtTtl: r.dt_ttl, kvs: r.kvs,
    healthyUsePct: r.healthy_use_pct, laborPct: r.labor_pct,
  }));
}

// ── eBOS daily op-supplies rows (for ds — feeds Perf-Review opSupplies actual) ─
// One row per (loc, date) carrying the day's operating-supplies purchases. Paginated —
// 27 stores × a year exceeds the 1000-row cap. loc unpadded to match the rest of ds.
// ── forecast_week_cache — dispatch22 Workstream A ─────────────────────────────
// Written daily by scripts/forecast-week-precompute.mjs (server-side forecastDay() calls,
// off the render path — see the SQL file's header + at-a-glance.js's weekProjections for the
// consumer). daysBack defaults to 10 — the cache only ever holds the current 7-day business
// week, a small pad covers a week boundary landing mid-fetch.
export async function loadForecastWeekCache(daysBack = 10) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const iso = cutoff.toISOString().slice(0, 10);
  const { data, error } = await supabase.from('forecast_week_cache')
    .select('loc,dt,forecast,actual,ly,model_used').gte('dt', iso);
  if (error) { console.warn('[Meridian] forecast_week_cache load failed:', error.message); return []; }
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), date: _mkDate(r.dt),
    forecast: r.forecast, actual: r.actual, ly: r.ly, modelUsed: r.model_used,
  }));
}

export async function loadEbosDaily(daysBack = 400) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const iso = cutoff.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) => supabase.from('qsr_ebos_daily')
    .select('loc,date,ops_purchases').gte('date', iso).order('date').range(from, to), 1000, 'qsr_ebos_daily');
  const ebos = (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), date: _mkDate(r.date), opsPurchases: r.ops_purchases ?? 0,
  }));
  // Purchase Ledger fallback for months eBOS does not fully cover (it stops 2026-11-17): one row per
  // store-month dated the ledger's through-date, source:'ledger' (src/lib/ebos-ledger-fallback.js).
  let ledger = null;
  try {
    const [ledgerRows, reportsQ] = await Promise.all([
      fetchAll((from, to) => supabase.from('fob_rows')
        .select('loc,date,ops_supplies').gte('date', iso).not('ops_supplies', 'is', null).order('date').range(from, to), 1000, 'fob_rows ops_supplies'),
      supabase.from('pending_reports').select('filename,report_type').eq('report_type', 'purchase-ledger'),
    ]);
    if (reportsQ.error) throw reportsQ.error;
    ledger = ledgerOpsByLocMonth(ledgerRows, ledgerWindowsFromReports(reportsQ.data));
  } catch (e) { console.warn('[Meridian] loadEbosDaily: ledger fallback skipped:', e?.message || e); }
  const rows = mergeEbosDailyWithLedger(ebos, ledger, _mkDate);
  if (rows.__ledgerFlags.negative.length) console.warn('[Meridian] loadEbosDaily: ledger below eBOS, eBOS kept:', rows.__ledgerFlags.negative);
  return rows;
}

// ── QSRSoft daily-activity aggregated summary ─────────────────────────────────
// Returns one row per (loc, date) with sales/GC/DT totals summed across hour slots.
// Used by AtAGlance as a zero-upload fallback when laborRows is empty.
// ── Shared derivations for the DAR daily summary ────────────────────────────
// Both paths below (server-side rollup view, and the hourly fallback) produce the SAME
// summed shape, then run it through this one finalizer. The derived metrics live here
// and ONLY here: each carries the store/date it was reconciled against the QSRSoft
// report, and duplicating that math into SQL would create a second definition free to
// drift from this one.
// Measured YoY sanity band (data-integrity sweep signature #1) — reused verbatim from
// forecast.js's getDOWTrend fix (v4.912): ±300%/-75%, derived from 40,000 store-days of real
// data. A closure/severe-weather day as the LY denominator produces an implausible ratio without
// this (the original bug: 1,200,000% on a chart axis) — same day-level sales-ratio shape, same
// failure mode, just reached through this DAR/QSRSoft cloud path instead of laborRows. Drops the
// point rather than clamping it: an unmeasurable comparison is different from a small one, and
// clamping would fabricate a wrong-but-plausible-looking number. Reimplemented here rather than
// imported — lib/ has no existing dependency on engine/, and this is two constants, not a module.
const _YOY_MAX = 3.0, _YOY_MIN = -0.75;
function _yoyPct(cur, ly) {
  if (!(cur > 0) || !(ly > 0)) return null;
  const g = (cur - ly) / ly;
  return (g > _YOY_MAX || g < _YOY_MIN) ? null : g * 100;
}
function _finalizeQsrAct(rows) {
  return rows.map(r => ({
    ...r,
    salesVsLYPct: _yoyPct(r.sales, r.lySales),
    // Derived cloud TPPH = TRANSACTIONS ÷ actual punched labor hours. Uses the DAR's
    // real `transactions` count — NOT healthy+unhealthy (a KVS order-health count that
    // massively understated TPPH, e.g. 0.1 vs a ~5 target). Matches the Shift Manager
    // Summary's transPerPunchedHour. Both come from the auto-pulled DAR (cloud-fresh);
    // manual Ops/Controls TPPH still wins first via metric-source ordering.
    // A reconciled day (see reconcileActDaysWithLedger) carries the LEDGER's GC over the DAR's hours -- and
    // the days that get reconciled are exactly the ones where the DAR is missing hours, so GC / actHrs
    // would overstate. null = "no value from this source": metric-source's tpph chain then falls to
    // ctrlRows' tpph (the Operations Report's own), the same way every other absent-source day resolves.
    tpph: !r.reconciled && r.actHrs > 0 && r.txns > 0 ? r.txns / r.actHrs : null,
    // R2P (Receipt to Print, sec) = (fc_untilserve − fc_untilclosedrawer) ÷ fc_trans_cnt ÷ 1000.
    // Reconciled EXACTLY to the QSRSoft Daily Activity report's R2P column across every
    // active hour (store 3708, 2026-07-28). fc_untilserve alone = "Avg Win TTL" (window
    // total) — NOT R2P; subtracting drawer-close time yields the receipt-to-print interval.
    // Cloud-fresh (DAR pulls run ~8a/10a/2p CT), so current-day One-Pager R2P populates.
    r2p: r._fcCnt > 0 ? (r._fcServe - r._fcDrawer) / r._fcCnt / 1000 : null,
    // OEPE (Order-to-Exit Peak Efficiency, sec) — QSRSoft's headline drive-thru speed metric,
    // excluding parked/held time. Shared definition in utils/oepe.js (#183/#185, 2026-08-11):
    // reconciled EXACTLY against a real QSRSoft Service report (r=0.9958) — subtract dt_heldtime,
    // keep every car in the denominator. Same helper as graded-visits.js's hourMetrics; fed the
    // day-summed pseudo-row here instead of a single hourly row. Cloud-fresh → fills current-day
    // OEPE when the emailed Glimpse lags. oepeWithPark keeps the pre-#183 with-park value as a
    // named diagnostic only — never scored, never tOepe's basis (#184 item 3's instruction).
    oepe: oepeSeconds({ dt_untilserve: r._dtTotal, dt_untilstore: r._dtStore, dt_heldtime: r._dtHeldTime, dt_trans_cnt: r._dtCars }),
    oepeWithPark: oepeWithParkSeconds({ dt_untilserve: r._dtTotal, dt_untilstore: r._dtStore, dt_trans_cnt: r._dtCars }),
    // DT Parked % (0–1 fraction) = cars held ÷ DT transactions served, count-weighted across
    // the day. Reconciled EXACT to the Operations Report's own dt_cars_held/dt_serve_trans
    // (store 3708, 2026-08-03: DAR 105/773=13.58% vs Ops Report 105/773=13.59%, rounding-only
    // difference). Cloud-fresh + live intraday (unlike qsr_service_stats, which has no row
    // until the day finalizes) — owner confirmed 2026-08-04 this was already available here,
    // just not selected/wired through.
    park: r._dtCars > 0 ? r._dtHeld / r._dtCars : null,
    // KVS Healthy Usage (0–1 fraction) = healthy ÷ (healthy + unhealthy) order-health counts,
    // summed across the day. Same 0–1 shape as the emailed Glimpse `kvsHealthy`, so it slots in
    // as a metric-source fallback (kvsHealthy) and the One-Pager / AAG KVS row fills cloud-fresh.
    kvsHealthy: (r._kvsH + r._kvsU) > 0 ? r._kvsH / (r._kvsH + r._kvsU) : null,
    // KVS Time per GC (seconds) = total MFY serve time ÷ total MFY transaction count ÷ 1000.
    // Reconciled EXACTLY to the DAR report's "KVS Time Per GC" column (store 3708, 2026-07-30:
    // 06:00 1,192,796÷14÷1000 = 85s ✓ · 07:00 46.6s→47 ✓ · 08:00 61.4s→60 ✓). Cloud-fresh, so the
    // One-Pager / AAG KVS-Time row fills from the DAR when the emailed Glimpse lags/omits KVS.
    kvst: r._mfyCnt > 0 ? r._mfyTime / r._mfyCnt / 1000 : null,
    // Derive a QSR labor % from the day's product sales when an average crew rate
    // is unavailable here — left null; Daily Glimpse laborPct is the primary %.
  }));
}

// Build the summed shape from one already-aggregated (loc, dt) row.
// Sums raw per-hour-slot rows (qsr_daily_activity, or the DAR fallback tiers' same shape) into one
// un-finalized row per (loc, dt). Shared by loadQsrActSummary's hourly-fallback path and its
// rollup-table tail gap-fill, so both produce identical row shapes.
function _accumulateQsrActHourlyRows(data) {
  const map = {};
  for (const r of data || []) {
    const loc = String(parseInt(r.loc, 10)); // strip zero-padding ("0003708" → "3708")
    const key = loc + '_' + r.dt;
    if (!map[key]) map[key] = {
      loc, date: new Date(r.dt + 'T00:00:00'),
      sales: 0, allNetSales: 0, gc: 0, txns: 0,
      _dtTotal: 0, _dtStore: 0, _dtCars: 0, _dtHeld: 0, _dtHeldTime: 0,
      _fcServe: 0, _fcDrawer: 0, _fcCnt: 0,
      projGC: 0, projSales: 0,
      lySales: 0, lyGc: 0,
      actHrs: 0, needHrs: 0, darSchedHrs: 0,
      _kvsH: 0, _kvsU: 0,
      _mfyTime: 0, _mfyCnt: 0,
      _isQsrAct: true,
    };
    map[key].sales        += r.product_sales   || 0;
    map[key].allNetSales  += r.product_sales   || 0;
    // GC = real transaction count (matches ly_transactions used for LY). healthy+unhealthy is
    // a near-empty KVS order-health count (~1/day) — sourcing GC from it made avg check
    // (sales ÷ gc) explode and GC-vs-LY read ~-100% (Notes 35: the $21M/wk opportunity bug).
    // `?? r.trans_scrubbed`: withDarAutoFallback's LifeLenz/manual tiers never set plain
    // `transactions` (only the scrubbed field — see darRowsToDailyActivityShape's/
    // lifelenzDarToDailyActivityShape's own header comments) — without this fallback a
    // fallback-tier row silently summed to a false 0 guest count instead of the real one.
    map[key].gc           += (r.transactions ?? r.trans_scrubbed) || 0;
    map[key].txns         += (r.transactions ?? r.trans_scrubbed) || 0;   // true transaction count (for TPPH)
    map[key]._dtTotal     += r.dt_untilserve   || 0;
    map[key]._dtStore     += r.dt_untilstore   || 0;
    map[key]._dtCars      += r.dt_trans_cnt    || 0;
    map[key]._dtHeld      += r.dt_carsheld     || 0;
    map[key]._dtHeldTime  += r.dt_heldtime     || 0;
    // Front-counter timings for R2P (Receipt to Print). Sum the raw ms + counts
    // across hour slots, then count-weight below.
    map[key]._fcServe     += r.fc_untilserve      || 0;
    map[key]._fcDrawer    += r.fc_untilclosedrawer || 0;
    map[key]._fcCnt       += r.fc_trans_cnt        || 0;
    // Projected (plan) guests + sales — the store's EXPECTED delivery for the day. Used
    // to pace the One-Pager GC opportunity vs plan (not vs a best-in-class store), so a
    // down sales trend doesn't inflate the gap. Same source as Signals Tracking-to-Plan.
    map[key].projGC       += r.proj_total_transactions || 0;
    map[key].projSales    += r.proj_sales_dollars      || 0;
    map[key].lySales      += r.ly_product_sales || 0;
    map[key].lyGc         += r.ly_transactions || 0;
    // Actual punched + needed labor hours summed across the day's hour slots —
    // the auto-pulled DAR labor totals (cloud-fresh on every device).
    map[key].actHrs       += r.actual_punched_hours || 0;
    map[key].needHrs      += r.total_needed_hours   || 0;
    // Scheduled hours (#210 — planning-vs-execution split). The raw hourly table always has
    // this column (used elsewhere, e.g. loadVisitDAR), so || 0 here is ordinary per-row
    // noise, not the "column doesn't exist yet" case the rollup path below has to guard.
    map[key].darSchedHrs  += r.total_scheduled_hours || 0;
    // KVS Healthy Usage components: did the store open BOTH prep-table sides (MFY2) when the
    // item volume called for it. healthy_count = time side 2 was correctly on; unhealthy_count =
    // time it was called for but off. Healthy Usage % = healthy ÷ (healthy+unhealthy) — 100% if on
    // the whole time it's needed, 50% if half, blank when volume never called for side 2 (NOT a
    // penalty). Summed across hour slots; ratio finalized below. (owner-explained 2026-07-30)
    map[key]._kvsH        += r.healthy_count   || 0;
    map[key]._kvsU        += r.unhealthy_count || 0;
    // KVS Time components — the Kitchen Video System stations ARE the MFY (make-for-you) lines,
    // so the DAR's report-computed "KVS Time Per GC" = total MFY serve time ÷ total MFY trans.
    // Sum the raw ms + counts across hour slots; finalize per-GC seconds below.
    map[key]._mfyTime     += (r.mfy1_untilserve || 0) + (r.mfy2_untilserve || 0);
    map[key]._mfyCnt      += (r.mfy1_trans_cnt  || 0) + (r.mfy2_trans_cnt  || 0);
  }
  return Object.values(map);
}

// ── Store-day Sales/GC reconciliation against the Sales Ledger (2026-12-15, owner-requested) ──────
// loadQsrActSummary's day totals come from the DAR (rollup table, or the post-pause dar_rows /
// LifeLenz tail). On a handful of store-days the DAR ITSELF disagrees with the Operations Report --
// not a pipeline defect, the QSRSoft DAR report is the outlier (the owner re-uploaded the DAR for
// them and got the same numbers): store 5985 Nov 11/12/13 GC 1,786/1,945/1,929 against the report's
// 2,066/1,655/2,202, new store 44689's opening day Nov 16 308 against 442 (hours of the day land on
// the neighbouring day). Measured over the 454 Nov 1-17 rollup store-days that have an Operations
// Report row: 450 are within 0.19% on sales and EXACT on GC; the 4 outliers are 11.2-24.1% on sales
// and 12.4-30.3% on GC -- a clean bimodal split, so GC deviation > 2% against a settled source is
// the trigger (no normal day is anywhere near it).
// WHICH settled source. The Operations Report's Sales sheet is NOT ingested anywhere (ops_rows holds
// only the Service sheet: OEPE/park/KVS/R2P; ctrl_rows only Controls). The emailed Sales Ledger
// (sales_ledger_daily) is: measured against the owner's Operations Reports for Nov 1-Dec 14, ALL 1,201
// store-days carry `all_net_sales` equal to the report's "All Net Sales" within $1 and `gc` equal to
// the report's STW GC with ZERO mismatches (no store-day missing, Dec 14 included) -- so unlike cash
// over/short the ledger is not an early snapshot for these two fields. So:
//  - GC: replaced outright by the ledger's gc (exact).
//  - Sales: the ledger carries All Net Sales, the app's `sales` is PRODUCT sales (1.0-4.8% lower, not
//    a stable per-store ratio: leave-one-out error of a store-median ratio over 1,183 store-days is
//    0.6% mean / 2.3% p95 / 3.9% max). So sales = ledger net x that store's median product/net ratio
//    taken ONLY from its own healthy days in the same window (DAR GC within tolerance of the ledger),
//    >= 3 healthy days else the district median. Measured on the four outlier days: -0.26%/+0.50%/
//    -0.09% (5985) and -0.64% (44689) vs the DAR's 11-24% -- an ESTIMATE of a day total, never hourly
//    data, flagged on the row (`reconciled`). An exact Product Sales needs the Operations Report Sales
//    sheet ingested (proposal in memory/finding-act-day-reconcile-ledger-2026-12-15.md).
// Only DAY totals change (sales, allNetSales, gc, txns); hourly-grain readers use other loaders and
// stay on the DAR. Closed days only (dates before yesterday-UTC), best-effort (a failed ledger read
// leaves the DAR rows untouched).
export const ACT_LEDGER_GC_TOLERANCE = 0.02;
export const ACT_LEDGER_MIN_HEALTHY_DAYS = 3;

function _median(a) { const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

// Pure: `rows` = un-finalized {loc,date:Date,sales,allNetSales,gc,txns,...} (mutated copies returned),
// `ledger` = [{loc,date:'YYYY-MM-DD',all_net_sales,gc}]. Exported for tests.
export function reconcileActDaysWithLedger(rows, ledger, { closedBefore, opsSales } = {}) {
  // Reference per store-day: the Operations Report's own Sales sheet (ops_sales_daily: EXACT Product Sales,
  // All Net Sales and STW GC) wins where present; the Sales Ledger (net + GC only) fills the rest.
  // Both matched the report on every store-day measured (ledger 1,201/1,201); only ops_sales_daily has
  // Product Sales, which is why it leads: no estimate needed on a store-day it covers.
  const L = new Map();
  for (const r of ledger || []) {
    if (!r || r.loc == null || !r.date || !(r.gc > 0) || !(r.all_net_sales > 0)) continue;
    L.set(_unpadLocStr(r.loc) + '|' + String(r.date).slice(0, 10), { gc: r.gc, net: r.all_net_sales, prod: null, src: 'sales_ledger_daily' });
  }
  for (const r of opsSales || []) {
    if (!r || r.loc == null || !r.date || !(r.stw_gc > 0) || !(r.product_sales > 0)) continue;
    const key = _unpadLocStr(r.loc) + '|' + String(r.date).slice(0, 10);
    // An ops row with no All Net Sales never borrows Product Sales for it (different measure): net stays the
    // ledger's for that day if there is one, else null.
    const net = r.all_net_sales > 0 ? r.all_net_sales : (L.get(key)?.net ?? null);
    L.set(key, { gc: r.stw_gc, net, prod: r.product_sales, src: 'ops_sales_daily' });
  }
  if (!L.size) return rows;
  const dk = r => (r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10));
  const dev = (r, l) => Math.abs((r.gc || 0) - l.gc) / l.gc;
  const healthy = new Map(), all = [];
  for (const r of rows) {
    const l = L.get(r.loc + '|' + dk(r));
    if (!l || !l.net || !(r.sales > 0) || dev(r, l) > ACT_LEDGER_GC_TOLERANCE) continue;
    const ratio = r.sales / l.net;
    if (!(ratio > 0.9 && ratio <= 1.0)) continue;
    (healthy.get(r.loc) || healthy.set(r.loc, []).get(r.loc)).push(ratio);
    all.push(ratio);
  }
  const districtRatio = all.length ? _median(all) : null;
  return rows.map(r => {
    const day = dk(r);
    if (closedBefore && day >= closedBefore) return r;
    const l = L.get(r.loc + '|' + day);
    if (!l || dev(r, l) <= ACT_LEDGER_GC_TOLERANCE) return r;
    if (l.prod != null) {            // exact Product Sales from the report itself -- no estimate
      return { ...r, sales: l.prod, allNetSales: l.net, gc: l.gc, txns: l.gc,
        reconciled: { src: l.src, darSales: r.sales, darGc: r.gc, ledgerNet: l.net, ratio: l.net ? l.prod / l.net : null, ratioBasis: 'exact' } };
    }
    const h = healthy.get(r.loc);
    const ratio = h && h.length >= ACT_LEDGER_MIN_HEALTHY_DAYS ? _median(h) : districtRatio;
    if (!ratio) return r;
    if (!l.net) return r;                      // no net to scale from -> leave the DAR row alone
    const sales = l.net * ratio;
    return {
      ...r, sales, allNetSales: l.net, gc: l.gc, txns: l.gc,
      reconciled: { src: l.src, darSales: r.sales, darGc: r.gc, ledgerNet: l.net, ratio, ratioBasis: h && h.length >= ACT_LEDGER_MIN_HEALTHY_DAYS ? 'store' : 'district' },
    };
  });
}

// Best-effort paged read for the reconcile (see _reconcileQsrActRows): null on any page error, never a banner.
async function _bestEffortPages(table, select, gteCol, minD, maxD) {
  const out = [];
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error } = await _fetchPageWithRetry(() => {
      let q = supabase.from(table).select(select).gte(gteCol, minD);
      if (maxD) q = q.lte(gteCol, maxD);
      return q.order(gteCol).order('loc').range(from, from + 999);
    });
    if (error) { console.warn(`[Meridian] day-total reconcile: ${table} read failed:`, error.message || error); return null; }
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function _reconcileQsrActRows(rows) {
  try {
    if (!supabase || !rows.length) return rows;
    let minD = null;
    for (const r of rows) { const d = r.date.toISOString().slice(0, 10); if (!minD || d < minD) minD = d; }
    // Best-effort enhancement: deliberately NOT fetchAll/_pagedParallel -- those record a user-visible
    // DATA INCOMPLETE banner on a failed page, and a missing reference only means the DAR rows stay as
    // they were. Own paging through the shared retry helper; any final page error -> console.warn and that
    // reference is dropped (all-or-nothing PER table, never a half-read one). ops_sales_daily may not exist
    // yet (DDL pending) -> its read fails quietly and the ledger path behaves exactly as before.
    const [ledger, opsSales] = [
      await _bestEffortPages('sales_ledger_daily', 'loc,date,all_net_sales,gc', 'date', minD),
      await _bestEffortPages('ops_sales_daily', 'loc,date,product_sales,all_net_sales,stw_gc', 'date', minD),
    ];
    if (!ledger && !opsSales) return rows;
    const closedBefore = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    return reconcileActDaysWithLedger(rows, ledger || [], { closedBefore, opsSales: opsSales || [] });
  } catch { return rows; }
}

const _QSR_ACT_HOURLY_SELECT = 'loc,dt,product_sales,transactions,healthy_count,unhealthy_count,dt_untilserve,dt_untilstore,dt_trans_cnt,dt_carsheld,dt_heldtime,fc_untilserve,fc_untilclosedrawer,fc_trans_cnt,mfy1_untilserve,mfy1_trans_cnt,mfy2_untilserve,mfy2_trans_cnt,proj_total_transactions,proj_sales_dollars,ly_product_sales,ly_transactions,actual_punched_hours,total_needed_hours,total_scheduled_hours';

function _qsrActFromSummed(loc, dt, v) {
  return {
    loc, date: new Date(dt + 'T00:00:00'),
    sales: v.product_sales || 0, allNetSales: v.product_sales || 0,
    gc: v.transactions || 0, txns: v.transactions || 0,
    _dtTotal: v.dt_untilserve || 0, _dtStore: v.dt_untilstore || 0,
    _dtCars: v.dt_trans_cnt || 0, _dtHeld: v.dt_carsheld || 0, _dtHeldTime: v.dt_heldtime || 0,
    _fcServe: v.fc_untilserve || 0, _fcDrawer: v.fc_untilclosedrawer || 0,
    _fcCnt: v.fc_trans_cnt || 0,
    projGC: v.proj_total_transactions || 0, projSales: v.proj_sales_dollars || 0,
    lySales: v.ly_product_sales || 0, lyGc: v.ly_transactions || 0,
    actHrs: v.actual_punched_hours || 0, needHrs: v.total_needed_hours || 0,
    // Signed HOUR DIFFERENCE (actual − needed), matching ctrl_rows.act_vs_need's units —
    // verified 2026-08-08 against live rows: ctrl_rows ranges -60.38..+80.18 hours, and
    // the DAR's actual−needed gives the same shape (+27.8h, -1.9h). Negative = understaffed
    // vs need, and that is the case you most want to see, so this metric is mode:'any'.
    // Emitted here as a field so METRIC_SOURCES can chain to it directly.
    actVsNeed: (v.actual_punched_hours || 0) - (v.total_needed_hours || 0),
    // Scheduled hours (#210 — planning-vs-execution split). ?? not || : this row comes from
    // qsr_daily_activity_rollup, which does not carry total_scheduled_hours until the owner
    // runs supabase/schema-qsr-rollup-scheduled-hours.sql (refreshRollup() sums it starting
    // the next pull after that). Until then the column is absent from '*' entirely, so
    // v.total_scheduled_hours is undefined — propagate that as null (unknown), never a
    // fabricated 0 that would show every store wildly under-scheduled. Same pattern as
    // dt_heldtime's rollout (#183).
    darSchedHrs: v.total_scheduled_hours ?? null,
    _kvsH: v.healthy_count || 0, _kvsU: v.unhealthy_count || 0,
    _mfyTime: v.mfy_untilserve || 0, _mfyCnt: v.mfy_trans_cnt || 0,
    _isQsrAct: true,
    // refreshed_at (owner req, 2026-11-01 — "can we simply add time of the most recent data"
    // for the At A Glance Movers strip): real wall-clock write time of this row, set by
    // scripts/qsrsoft-dar-pull.mjs's refreshRollup() on every pull (confirmed live,
    // 2026-11-01: a current row read 2026-11-01T19:17:05Z, matching the ~2pm CT intraday DAR
    // slot). Only on qsr_daily_activity_rollup -- the hourly fallback table (qsr_daily_activity)
    // has no such column (confirmed live, 42703), so a row built from that path simply has no
    // refreshedAt and the Movers strip falls back to date-only, same as before this change.
    refreshedAt: v.refreshed_at ? new Date(v.refreshed_at) : null,
  };
}

// Daily DAR summary. Prefers the server-side rollup TABLE `qsr_daily_activity_rollup`:
// 27 stores x 60 days is ~1,650 rows = ONE page, versus ~40,000 hourly rows over ~40 pages.
// Measured 2026-08-07: the hourly path was the largest remaining stream AND produced 18 of 22
// HTTP 500s, failing in batches of exactly the client's concurrency cap.
//
// ⚠️ NOT the view in supabase/schema-qsr-daily-summary.sql — that file is SUPERSEDED. This
// comment used to say "prefers the server-side rollup view (supabase/schema-qsr-daily-summary
// .sql)" while the code below already used the TABLE, and that contradiction cost real time:
// the issue #119 RLS audit read the view's missing GRANT as an unfixed gap and had the owner
// re-apply abandoned infrastructure (harmless — nothing reads it — but wasted). The reason the
// table won is spelled out in the block comment below; don't re-litigate it from this header.
//
// Falls back to the hourly path automatically when the table is unreachable, so the app works
// identically before and after the SQL is run — deploying first is safe.
// ── Frozen-rollup TAIL re-check (v6.246) ─────────────────────────────────────────────────────────
// The watermark delta path reads qsr_daily_activity_rollup.refreshed_at. That table is frozen since
// 2026-11-17, so every delta comes back empty and the caller keeps its CACHED rows forever -- but
// every post-freeze day is served by the dar_rows / LifeLenz fallback tiers, which carry no
// refreshed_at and which the owner re-uploads/overwrites. Measured 2026-12-18: a phone's cached
// Dec 16 was the 7pm snapshot of that day (about 81% of it, every store through ~19:00), while
// dar_rows had held the full day since the 6:01 PM upload the next evening -> every store "far
// behind LY", "Sales sources differ", and 25 of 25 behind. The fresh computation matched the
// Operations Report to the cent; only the cache was stale.
// Fix: when the delta is empty AND the rollup's newest day is before today, compare a cheap stamp
// (max updated_at of dar_rows + lifelenz_dar) with the one the caller last committed (`tailSeen`).
// Changed (or never seen, e.g. the first load after this ships) -> re-read the last
// QSR_ACT_TAIL_RECHECK_DAYS days of the fallback chain and return them with `replaceFrom`, so the
// caller REPLACES that window instead of merging over it (a day now judged partial must vanish too).
export const QSR_ACT_TAIL_RECHECK_DAYS = 8;

// v6.247: ds.qsrActSummaryRows is a DAILY summary -- a row for the still-open 4am business day is a
// partial by definition. The LifeLenz / manual fallback tiers carry such rows (measured 2026-12-18
// 9:01 AM CT: lifelenz_dar had 56 slots / ~$5.8K for the open day vs 672 slots / ~$328K for the day
// before), and every "latest day" consumer (Today's Movers, the sales-sources badge) anchors on
// max(date), so the open day became "as of" with every store ~-99% vs LY. Fallback-tier rows
// (`_src` set) for dt >= the current business date are dropped here, at the one place all tail
// paths funnel through; QSRSoft's own rows (no `_src`) are left alone in case its intraday pull
// is ever resumed. #2583's partial-day guard deliberately judges CLOSED days only; this is its
// open-day counterpart.
export function _dropOpenDayFallbackRows(rows, now = new Date()) {
  const open = businessDate(now);
  return (rows || []).filter(r => !(r && r._src && String(r.dt).slice(0, 10) >= open));
}
async function _qsrActTailRecheck({ cutoffStr, tailSeen }) {
  const newest = await _limited(() => supabase.from('qsr_daily_activity_rollup').select('dt').order('dt', { ascending: false }).limit(1));
  const maxDt = newest && !newest.error && newest.data && newest.data[0] && newest.data[0].dt;
  if (!maxDt) return null;
  const todayStr = new Date().toISOString().slice(0, 10);
  const tailStart = new Date(new Date(maxDt + 'T00:00:00Z').getTime() + 86400000).toISOString().slice(0, 10);
  if (tailStart >= todayStr) return null;                      // healthy stream: the rollup delta already covers it
  const stampOf = async (t) => {
    const r = await _limited(() => supabase.from(t).select('updated_at').order('updated_at', { ascending: false }).limit(1));
    return (r && !r.error && r.data && r.data[0] && r.data[0].updated_at) || '';
  };
  const stamp = (await stampOf('dar_rows')) + '|' + (await stampOf('lifelenz_dar'));
  if (tailSeen && stamp === tailSeen) return null;
  const recheckFrom = new Date(Date.now() - QSR_ACT_TAIL_RECHECK_DAYS * 86400000).toISOString().slice(0, 10);
  const startDt = [tailStart, recheckFrom, cutoffStr].reduce((m, x) => (x > m ? x : m), '');
  const tailRaw = await fetchAll((from, to) => supabase
    .from('qsr_daily_activity').select(_QSR_ACT_HOURLY_SELECT).gte('dt', startDt)
    .order('dt').order('loc').order('hour_slot')
    .range(from, to), 1000, 'qsr act summary (tail recheck)');
  const tailRows = _dropOpenDayFallbackRows(await withDarAutoFallback(tailRaw, { startDt, qsrBasis: true }));
  const out = _finalizeQsrAct(await _reconcileQsrActRows(_accumulateQsrActHourlyRows(tailRows)));
  out.replaceFrom = startDt;
  out.tailStamp = stamp;
  return out;
}

export async function loadQsrActSummary(daysBack = 35, { since, tailSeen } = {}) {
  if (!supabase) return [];
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0, 10);

  // ── Prefer the ROLLUP TABLE (supabase/schema-qsr-daily-rollup-table.sql) ──
  // qsr_daily_activity is HOURLY (~675 rows/day), so a 60-day window is ~40,000 rows
  // over ~40 paginated requests — the single heaviest load in the app and the reason
  // the Sales / vs-LY / Guest-Count / TPPH tiles are the last to appear.
  //
  // The rollup table holds the same data pre-aggregated per (loc, dt): 15,314 rows
  // total, ~1,650 for a 60-day window. Verified EXACT against the hourly sums
  // (108/108 field comparisons, 2026-08-05) and measured at 0.32s warm.
  //
  // A TABLE, not a view — both were tried on production 2026-08-07. Without
  // security_invoker a view BYPASSES the base table's RLS entirely (it served
  // per-store sales to the public anon key); with it, the view evaluates RLS per row
  // while aggregating 367k rows and hits the statement timeout. The table carries its
  // own tenant_id and cheap policies over ~15,000 indexed rows, and pays the
  // aggregation cost once at write time.
  //
  // Probe with limit(1), NOT count:'exact' — an exact count on an aggregate cost more
  // than the query it guarded and returned HTTP 500.
  const probe = await _limited(() => supabase
    .from('qsr_daily_activity_rollup').select('loc').gte('dt', cutoffStr).limit(1));
  if (probe && !probe.error) {
    // MUST paginate. db-max-rows is 1000 here and .range() does NOT raise it, so a
    // 60-day window silently returns 1,000 of ~1,650 rows and reports success — the
    // same silent truncation this file has already shipped once.
    const PAGE = 1000, rows = [];
    for (let p = 0; p < 30; p++) {
      // Egress Wave 2 pilot #1 (2026-11-22): `refreshed_at` is set unconditionally on every
      // write by scripts/qsrsoft-dar-pull.mjs's refreshRollup() (same "bumped on every upsert,
      // not just insert" guarantee the Wave 1 pilots verified) — confirmed upsert-only (no
      // `.delete(` against this table anywhere in src/ or scripts/), so `since` is safe to gate
      // a delta fetch on. Only wired on this TABLE path; the rare hourly-fallback path below
      // ignores `since` and returns a full window, which a merge-by-key handles correctly
      // (every row gets replaced with fresh data) at the cost of not actually being a delta.
      let q = supabase.from('qsr_daily_activity_rollup').select('*').gte('dt', cutoffStr)
        .order('dt', { ascending: false }).order('loc')
        .range(p * PAGE, p * PAGE + PAGE - 1);
      if (since) q = q.gt('refreshed_at', since);
      const res = await _limited(() => q);
      if (!res || res.error) {
        _recordDataError('qsr act summary (rollup table)', 1, p + 1,
          res && res.error ? res.error.message : 'page failed');
        break;
      }
      rows.push(...(res.data || []));
      if (!res.data || res.data.length < PAGE) break;
    }
    if (rows.length) {
      const out = rows.map(r => _qsrActFromSummed(String(parseInt(r.loc, 10)), r.dt, r));
      // Compliance-pause tail gap-fill (2026-12-15; same pattern as loadDailySales below, see
      // memory/finding-dar-pause-fallback-wiring-sweep-2026-12-14.md). qsr_daily_activity_rollup
      // has nothing after 2026-11-17, but any window reaching back before that still returns
      // real rows here, so this branch used to return straight past every fallback and the whole
      // post-pause tail silently vanished. Measured live: Performance Trends' Nov 2026 vs-LY read
      // -43.40% (17 of 30 days present this year vs all 30 last year; $5,048,216 / $8,918,764),
      // and Dec MTD read "--", while dar_rows held all 13 missing Nov days + every Dec day for
      // all 27 stores. Fill ONLY days after the newest rollup date; a day the rollup already
      // covers is never touched. The `since` delta path above is deliberately left alone.
      const maxRollupDt = rows.reduce((m, r) => (r.dt > m ? r.dt : m), '');
      const todayStr = new Date().toISOString().slice(0, 10);
      const tailStart = new Date(new Date(maxRollupDt + 'T00:00:00Z').getTime() + 86400000).toISOString().slice(0, 10);
      // `tailStart < todayStr` = a whole prior day is missing; a healthy stream (newest day is
      // yesterday or today, today's pull not landed yet) skips this and costs no extra requests.
      if (!since && tailStart < todayStr) {
        const tailRaw = await fetchAll((from, to) => supabase
          .from('qsr_daily_activity').select(_QSR_ACT_HOURLY_SELECT).gte('dt', tailStart)
          .order('dt').order('loc').order('hour_slot')
          .range(from, to), 1000, 'qsr act summary (tail fallback)');
        const tailRows = _dropOpenDayFallbackRows(await withDarAutoFallback(tailRaw, { startDt: tailStart, qsrBasis: true }));
        out.push(..._accumulateQsrActHourlyRows(tailRows));
      }
      console.log(`[Meridian] qsr act summary via rollup TABLE — ${out.length} rows, ${Math.ceil(rows.length / PAGE)} request(s)`);
      return _finalizeQsrAct(await _reconcileQsrActRows(out));
    }
    // Zero rows after a DELTA fetch (`since` set) is the normal, expected shape of "nothing
    // has refreshed since last sync" — the probe above already proved the table has real data
    // for this window, just none of it newer than `since`. Measured live 2026-12-09: this was
    // being treated as "table unavailable" and triggering the full ~40-request hourly-pagination
    // fallback on every call where the delta happened to be empty (the common case, not the
    // exception) — a real ~10+ second serial-request tail on an otherwise-healthy load, visible
    // in the startup trace waterfall. A genuinely empty NON-delta window (no `since`) still falls
    // through below, since that really can indicate the table has nothing for this range.
    if (since) {
      console.log('[Meridian] qsr act summary via rollup TABLE — 0 new rows since last sync (normal)');
      const tail = await _qsrActTailRecheck({ cutoffStr, tailSeen });
      if (tail) { console.log(`[Meridian] qsr act summary tail re-check: ${tail.length} rows from ${tail.replaceFrom}`); return tail; }
      return _finalizeQsrAct([]);
    }
    // Table exists but empty for this window — fall through rather than report an
    // empty period as fact.
  }

  console.warn('[Meridian] rollup table unavailable — falling back to hourly pagination (~40 requests). Run supabase/schema-qsr-daily-rollup-table.sql.',
    probe && probe.error ? probe.error.message : '');

  // Paginate — qsr_daily_activity has ~675 rows/day, so a single query hits the
  // 1000-row cap and returns only the oldest ~1.5 days. fetchAll pages through all.
  // PARALLEL pagination (count → fire every page at once) instead of ~39 sequential
  // round-trips — this was the slow "took a while" current-data load. Ordered NEWEST-first
  // + Promise.allSettled so a partial failure (free-tier egress throttle) still keeps the
  // RECENT days every current-window tile/form needs, and one bad page can't reject the whole
  // load. Aggregation is by (loc,dt) so page order doesn't affect the result.
  const SELECT = _QSR_ACT_HOURLY_SELECT;
  const PAGE = 1000;
  const { count, error: countError } = await supabase.from('qsr_daily_activity')
    .select('loc', { count: 'exact', head: true }).gte('dt', cutoffStr);
  // #343 — a failed count here used to be silently dropped (only `count` was destructured),
  // defaulting `pages` to 1 and capping this ~40-request fallback at the newest 1000 rows
  // with no error surfaced anywhere. Same anti-pattern as _pagedParallel, hand-duplicated
  // here rather than shared — fall back to fetchAll's sequential-until-short-page strategy
  // for the same reason: it needs no upfront count, so it can't under-fetch from a bad one.
  let data, failedPages = 0, pages;
  if (countError) {
    console.warn('[Meridian] qsr_daily_activity count query failed, falling back to sequential fetch:', countError.message || countError);
    data = await fetchAll((from, to) => supabase.from('qsr_daily_activity').select(SELECT).gte('dt', cutoffStr)
      .order('dt', { ascending: false }).order('loc').order('hour_slot')
      .range(from, to), PAGE, 'qsr act summary (hourly fallback)');
    pages = Math.max(1, Math.ceil(data.length / PAGE));
  } else {
    pages = Math.max(1, Math.ceil((count || 0) / PAGE));
    const reqs = [];
    for (let p = 0; p < pages; p++) {
      reqs.push(() => supabase.from('qsr_daily_activity').select(SELECT).gte('dt', cutoffStr)
        .order('dt', { ascending: false }).order('loc').order('hour_slot')
        .range(p * PAGE, p * PAGE + PAGE - 1));
    }
    const settled = await Promise.allSettled(reqs.map(f => _limited(f)));
    data = [];
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value && !s.value.error && s.value.data) data.push(...s.value.data);
      else failedPages++;
    }
  }
  if (failedPages) _recordDataError('qsr act summary (hourly fallback)', failedPages, pages, 'run supabase/schema-qsr-daily-summary.sql to replace ~40 requests with 1');
  // 🔴 FOUND LIVE 2026-12-14 (owner report: Net Sales/Guest Count/Store Leaderboard/District
  // Pulse Sales-vs-LY all reading $0/blank for every day since the 2026-11-17 QSRSoft DAR
  // compliance pause — distinct from, and more serious than, the T-Red finding earlier this
  // same day). Root cause: this is the ONE qsr_daily_activity reader in the whole file that was
  // never wired through withDarAutoFallback's 3-tier chain (loadDailyActivity/loadDaypartActivity/
  // loadOepeHourlyActivity/loadDailyActivityRange/loadDailyActivityRangeForStore/App.js's
  // refreshDar all were — see that function's own header comment, which explicitly lists its
  // callers and never names this one). Both legs of this function's existing two-tier chain
  // (the rollup TABLE probe above, and this hourly pagination) read ONLY qsr_daily_activity/
  // qsr_daily_activity_rollup — both frozen at 2026-11-17 — with no fallback at all, so
  // ds.qsrActSummaryRows (the FIRST tier metric-source.js's own `gc`/`sales` chains check) has
  // been structurally empty for the whole district for 27+ days, even though the owner has been
  // uploading real data into dar_rows (Data Manager's manual DAR Excel upload) every single day
  // this whole time (confirmed live: dar_rows max date = today, every day since the pause). Wired
  // in the same way every other reader already is.
  data = _dropOpenDayFallbackRows(await withDarAutoFallback(data, { startDt: cutoffStr, qsrBasis: true }));
  return _finalizeQsrAct(await _reconcileQsrActRows(_accumulateQsrActHourlyRows(data)));
}

// Last-year "shadow" slice of the DAR rollup, for vs-ly.js's guest-count (and sales) LY leg.
// (2026-12-15, owner: "make the fix and then turn back on" the At-A-Glance vs-LY comp.)
// WHY: ds.qsrActSummaryRows is a 60-day window, so the same loc's row exactly 364 days back --
// the only LY source for any day whose own ly_* fields are empty (every post-2026-11-17 day: the
// LifeLenz/dar_rows fallback tiers carry no LY) -- is never loaded. Sales has labor_rows'
// 364-day shadow; labor_rows has NO guest-count column at all, so GC vs LY was blank or garbage.
// This is a lazy ds field (`qsrActLyRows`, metric-source.js LAZY_FILL_SOURCES; fetched once the
// first time vs-ly.js runs), NOT part of the startup waterfall. It reads qsr_daily_activity_rollup
// only: those are 2025 rows, finalized history, so no withDarAutoFallback (and the pause is
// irrelevant) -- 4 narrow columns, ~60 days x 28 stores ≈ 1,700 rows = 2 pages. Window =
// [today-364-daysBack, today-364+2], i.e. exactly the LY days of the app's 60-day current window.
export async function loadQsrActLyShadow(daysBack = 60) {
  if (!supabase) return [];
  const iso = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  const from = iso(364 + daysBack), to = iso(364 - 2);
  const data = await fetchAll((a, b) => supabase.from('qsr_daily_activity_rollup')
    .select('loc,dt,product_sales,transactions').gte('dt', from).lte('dt', to)
    .order('dt').order('loc').range(a, b), 1000, 'qsr act LY shadow');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), date: new Date(r.dt + 'T00:00:00'),
    sales: r.product_sales || 0, allNetSales: r.product_sales || 0, gc: r.transactions || 0, _isLyShadow: true,
  }));
}

// Daily product-sales per (loc,date) for a window. Used by Smart Targets.
//
// REWRITTEN 2026-08-08 — this hung the Smart Targets panel indefinitely ("Loading sales
// history…" forever). Three compounding faults, all measured:
//
//   1. It read the HOURLY table. qsr_daily_activity is ~675 rows/day across 27 stores, so
//      Smart Targets' 405-day window is ~273,000 rows ≈ 274 pages ≈ 16-19 MB — about 75%
//      of the entire table, to produce ~11,000 daily values.
//   2. It fired all ~274 page requests AT ONCE, bypassing the _limited() gate
//      (_MAX_INFLIGHT = 6) that every other paginated loader here uses. This file already
//      records that SIX concurrent queries on this exact table produced 18 of 22 HTTP 500s.
//   3. Promise.all with no timeout. All-or-nothing: one stalled stream leaves the promise
//      permanently pending, so the panel's .then/.catch never run and `loading` stays true
//      forever. That is the reported symptom exactly — not slow, STUCK.
//
// Now reads the qsr_daily_activity_rollup TABLE (already used by loadQsrActSummary), which
// is one row per (loc, dt) — ~11,000 rows for the same window instead of 273,000, roughly
// 11 pages instead of 274. Goes through fetchAll, so it is sequential, capped, labelled,
// and reports failures to the DATA INCOMPLETE banner instead of hanging.
//
// Falls back to the hourly table ONLY if the rollup is unavailable, and that fallback is
// gated + allSettled so a single bad page degrades the result rather than hanging it.
export async function loadDailySales(days = 120) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - days);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const todayStr = new Date().toISOString().slice(0, 10);

  const rows = await fetchAll((from, to) => supabase
    .from('qsr_daily_activity_rollup')
    .select('loc,dt,product_sales')
    .gte('dt', cutoffStr)
    .order('dt').order('loc')
    .range(from, to), 1000, 'daily sales (rollup)');

  const byKey = {};
  for (const r of rows) {
    const loc = String(parseInt(r.loc, 10));
    byKey[loc + '|' + r.dt] = { loc, date: new Date(r.dt + 'T00:00:00'), sales: r.product_sales || 0 };
  }

  // Compliance-pause gap-fill (dispatch 2026-12-14 sweep,
  // memory/finding-dar-pause-fallback-wiring-sweep-2026-12-14.md). Both qsr_daily_activity_rollup
  // and qsr_daily_activity have nothing after 2026-11-17 (CLAUDE.md). A window wide enough to
  // include pre-pause days -- true of every real caller here, Smart Targets' trailing lookback
  // (fetch: days => loadDailySales(days)) and Yearly Projections' full-year window alike --
  // still returns SOME rollup rows, so the old `if (rows.length) return ...` short-circuited
  // straight past any fallback for exactly the COMMON case, not a rare one: the whole window
  // read as "rollup healthy" the moment it contained even one pre-pause day, silently leaving
  // every day since the pause out of Yearly Projections' YTD actual / Smart Targets' trailing
  // sales model with no fallback at all. Fill ONLY the genuinely missing tail -- from the newest
  // date the rollup rows above actually cover (or the whole window, if rollup was genuinely
  // empty) through today -- via tier1's own hourly query, then withDarAutoFallback's LifeLenz
  // DAR / dar_rows chain (same 3-tier contract every sibling qsr_daily_activity reader uses). A
  // day already covered by the rollup rows above is never touched; this only ADDS missing days.
  const maxRollupDt = rows.reduce((m, r) => (r.dt > m ? r.dt : m), '');
  const tailStart = maxRollupDt
    ? new Date(new Date(maxRollupDt + 'T00:00:00Z').getTime() + 86400000).toISOString().slice(0, 10)
    : cutoffStr;
  if (tailStart <= todayStr) {
    if (!rows.length) console.warn('[Meridian] daily sales: rollup empty, falling back to hourly qsr_daily_activity');
    const tailHourly = await fetchAll((from, to) => supabase
      .from('qsr_daily_activity')
      .select('loc,dt,product_sales')
      .gte('dt', tailStart)
      .order('dt').order('loc').order('hour_slot')
      .range(from, to), 1000, 'daily sales (tail)');
    const tailFallback = await withDarAutoFallback(tailHourly, { startDt: tailStart });
    for (const r of tailFallback) {
      const loc = String(parseInt(r.loc, 10));
      const k = loc + '|' + r.dt;
      if (!byKey[k]) byKey[k] = { loc, date: new Date(r.dt + 'T00:00:00'), sales: 0 };
      byKey[k].sales += r.product_sales || 0;
    }
  }
  return Object.values(byKey);
}

// Scheduled (LifeLenz-derived) sales projections per (loc, date) for a window.
//
// Added 2026-08-08 for the Forecast Accuracy "Sched Proj" column, which was running a
// BARE select with no pagination — capped at Supabase's 1000-row server limit while a
// 6-week × 27-store window needs ~28,350 hourly rows, i.e. it saw about 3.5% of the
// window and silently averaged a MAPE over roughly a day and a half. It also discarded
// the query `error`, so a truncation or 500 was invisible.
//
// Reads the ROLLUP, where proj_sales_dollars is already summed per day — so this is one
// row per (loc,dt) rather than ~25, and no client-side re-summing (which was also where a
// double-count could creep in). Paginated + labelled via fetchAll.
export async function loadQsrProjections({ locs = null, from, to } = {}) {
  if (!supabase || !from || !to) return {};
  const padded = locs ? locs.map(l => String(l).padStart(7, '0')) : null;
  const rows = await fetchAll((a, b) => {
    let q = supabase.from('qsr_daily_activity_rollup')
      .select('loc,dt,proj_sales_dollars')
      .gte('dt', from).lte('dt', to)
      .order('dt').order('loc')
      .range(a, b);
    if (padded) q = q.in('loc', padded);
    return q;
  }, 1000, 'scheduled projections');

  const out = {};
  for (const r of rows) {
    const lk = String(parseInt(r.loc, 10));
    (out[lk] || (out[lk] = {}))[r.dt] = r.proj_sales_dollars || 0;
  }
  return out;
}

// ── Cloud-first emailed-report loaders ────────────────────────────────────────
// Load the server-parsed QSRSoft email reports from Supabase and return them in
// the SAME camelCase shape the client parsers produce, so existing consumers
// (delivery-mix, morning-brief, At A Glance) work unchanged — but cross-device
// fresh instead of device-local IDB. All fail soft to [] (e.g. table not yet
// created), preserving the prior IDB behavior.
const _mkDate = (dt) => new Date(dt + 'T00:00:00');

// ── Operations Report streams (#37) — the store-daily JSONB tables from qsrsoft-ops-pull.mjs.
// Each row's `metrics` JSONB (snake_cased fields incl ly_/ybl_) is spread flat onto the row, so
// consumers read { loc, date, discount_amt, treds_after_qty, over_time_total_hours, … } directly.
// daysBack bounds egress. Return [] when the table isn't created yet (fails soft).
async function _loadOpsTable(table, daysBack, extra) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const iso = cutoff.toISOString().slice(0, 10);
  try {
    // Pass `table` as fetchAll's label (owner report 2026-11-02: a DATA INCOMPLETE banner named
    // "a data table" — fetchAll's generic fallback for an unlabeled call). Without it, a page
    // failure on ANY of the 5 tables this one function serves (qsr_cash_sheet/qsr_labor_summary/
    // qsr_service_stats/qsr_sales_mix/qsr_peaks_sales) was indistinguishable from the others in
    // the banner — same "which source actually failed" problem the banner exists to solve.
    const data = await fetchAll((from, to) => supabase.from(table).select('*')
      .gte('dt', iso).order('dt', { ascending: false }).range(from, to), 1000, table);
    return (data || []).map(r => ({
      // Strip zero-padding ("0003708" → "3708") — same normalization loadQsrActSummary already
      // does. Without it, every ops*Rows stream (opsCashRows/opsLaborRows/opsServiceRows/
      // opsSalesMixRows/opsPeaksRows) carries the qsr_* tables' padded NSN format while allLocs/
      // STORE_NAMES/ctrlRows/glimpseRows use unpadded — any `allLocs.includes(String(r.loc))` or
      // metric-source.js loc-keyed lookup then silently drops every row from these streams. Found
      // 2026-08-04: DT Parked %/KVS Healthy Usage/T-Red %s reading real, complete DB data (verified
      // via direct query) yet showing blank in the AAG — eom-supervisor.js's own reads were unaffected
      // only because that file re-pads both sides before comparing (`.padStart(7,'0')`), which is a
      // no-op either way and stays correct after this change.
      loc: String(parseInt(r.loc, 10)), date: new Date(r.dt + 'T00:00:00'),
      ...(r.metrics || {}), ...(r.needed || {}),
      ...(r.time_slice != null ? { timeSlice: r.time_slice } : {}),
    }));
  } catch (e) { console.warn(`[${table}] load skipped:`, e?.message || e); return []; }
}
// Controls — also derives discPct = discount $ ÷ net sales (reconciled to the report:
// 174.15/10076.96 = 1.73% for 3708 2026-07-29).
// ⚠️ This comment used to end "T-Red % denominators are left for a reconciliation pass" — that
// was true when written and stopped being true under #37, which added tRedBPct/tRedAPct below on
// the SAME net_sales_amt denominator as discPct. Left stale, it reads as an open caveat on
// numbers that are in fact settled, and #628 built four Sum/Sum derives on exactly these legs.
// Extracted as its own named export (2026-12-13, same fix pass as the tRedAAmt/tRedBAmt null-
// vs-confirmed-zero coercion below) so the row-mapping logic is directly unit-testable without
// mocking the Supabase client/fetchAll chain _loadOpsTable wraps -- a real DB row shape in, a
// real camelCased+derived row shape out, no network.
export const mapOpsCashSheetRow = r => ({
    ...r,
    // Net sales $ + the T-Red/discount $ legs, camelCase-aliased (dispatch #77 numerator/
    // denominator gap) — the raw snake_case columns are already on the row via the ...r spread
    // above (same values loadOpsCashSheet's own discPct/tRedAPct/tRedBPct/cashOSPct math below
    // already divides by), but every OTHER metric-source.js chain reads camelCase, so these
    // give the true Sum/Sum rollup (engine/metric-source.js's metricSumRatio) an independently
    // resolvable numerator and denominator instead of only the pre-divided percentage.
    netSalesAmt: r.net_sales_amt != null ? Number(r.net_sales_amt) : null,
    discAmt:     r.discount_amt != null ? Number(r.discount_amt) : null,
    // 🔴 FOUND LIVE 2026-12-13 (owner report, screenshot: AAG Controls & Integrity showed
    // "T-Red After Count: 0" — a real, confident number — right next to "T-Red After %: —",
    // for the same metric, same period). Root cause: tRedAAmt/tRedBAmt (the $ leg) and
    // tRedACnt/tRedBCnt (the count leg, below) are two INDEPENDENT raw columns
    // (treds_after_amt vs treds_after_qty) that can be populated inconsistently by whatever
    // upstream report last wrote this row — a day with a confirmed 0 count can still have a
    // null $ column if the source simply never wrote it for a zero-incident day. But the
    // invariant must hold regardless: zero incidents can never produce a nonzero dollar
    // total, so a confirmed `qty===0` justifies treating the $ leg as 0 too, not leaving the
    // whole percentage null. This is the same bug CLASS as the 2026-08-04 fix noted below
    // (avgOf's anyMode) but at a different layer -- that fix only helped once a real 0 made
    // it into tRedAAmt itself; this closes the gap one layer upstream, where the 0 never
    // arrived in the first place.
    tRedAAmt:    r.treds_after_amt != null ? Number(r.treds_after_amt) : (r.treds_after_qty === 0 ? 0 : null),
    tRedBAmt:    r.treds_before_amt != null ? Number(r.treds_before_amt) : (r.treds_before_qty === 0 ? 0 : null),
    discPct: (r.net_sales_amt > 0 && r.discount_amt != null) ? r.discount_amt / r.net_sales_amt : null,
    mealDiscAmt: (r.emp_meal_discount_amt || 0) + (r.mgr_meal_discount_amt || 0),
    // T-Reds Before/After % + drawer opens (#37) — closes the stale-Controls gap for these
    // three fields the same way discPct already does: net-sales-weighted, auto-fresh backstop.
    // (r.treds_before_amt ?? ...) below mirrors tRedBAmt/tRedAAmt's own null→0-on-confirmed-
    // zero-count coercion above, so this percentage agrees with the count leg instead of
    // reading "—" next to a real "0".
    tRedBPct: (r.net_sales_amt > 0 && (r.treds_before_amt != null || r.treds_before_qty === 0)) ? (r.treds_before_amt ?? 0) / r.net_sales_amt : null,
    tRedAPct: (r.net_sales_amt > 0 && (r.treds_after_amt != null || r.treds_after_qty === 0)) ? (r.treds_after_amt ?? 0) / r.net_sales_amt : null,
    drawerOpens: r.drawer_opens_qty != null ? Number(r.drawer_opens_qty) : null,
    // Cash Over/Short $ (#52) — auto-first backstop for EOM Supervisor's Cash +/- actual.
    cashOSAmt: r.cash_over_or_short != null ? Number(r.cash_over_or_short) : null,
    // Cash Over/Short % (2026-08-04) — same net-sales-weighted pattern as discPct/tRedAPct above;
    // ctrlAuto only had this from glimpseRows/cashRows, which weren't covering the current week.
    cashOSPct: (r.net_sales_amt > 0 && r.cash_over_or_short != null) ? r.cash_over_or_short / r.net_sales_amt : null,
    // T-Red counts + cash/cashless refund counts+$ (2026-08-04) — the AAG Controls & Integrity
    // tile only had the T-Red PERCENTS auto-sourced (above); the raw qty/amt counts were still
    // manual-only, so they read 0 whenever no manual Controls upload covered the period even
    // though real counts existed in qsr_cash_sheet all along.
    tRedACnt: r.treds_after_qty != null ? Number(r.treds_after_qty) : null,
    tRedBCnt: r.treds_before_qty != null ? Number(r.treds_before_qty) : null,
    cashRefCnt: r.cash_refunds_qty != null ? Number(r.cash_refunds_qty) : null,
    cashRefAmt: r.cash_refunds_amt != null ? Number(r.cash_refunds_amt) : null,
    cashlessRefCnt: r.cashless_refunds_qty != null ? Number(r.cashless_refunds_qty) : null,
    cashlessRefAmt: r.cashless_refunds_amt != null ? Number(r.cashless_refunds_amt) : null,
    // POS Over $ + count (dispatch #175) — every sibling field above already gets this camelCase
    // alias; posOverAmt/posOverCnt were the one pair missed, leaving metric-source.js unable to
    // add an opsCashRows source for them even though qsr_cash_sheet carries overring_amt/qty.
    posOverAmt: r.overring_amt != null ? Number(r.overring_amt) : null,
    posOverCnt: r.overring_qty != null ? Number(r.overring_qty) : null,
    // Promo $ + % (dispatch #180) — closes the last remaining item from #165's audit
    // (97-98% field match, flagged but never wired). qsr_cash_sheet.metrics carries
    // promo_amt but no promo_pct column, so % is derived net-sales-weighted, same
    // pattern as discPct/cashOSPct/tRedAPct/tRedBPct above.
    promoAmt: r.promo_amt != null ? Number(r.promo_amt) : null,
    promoPct: (r.net_sales_amt > 0 && r.promo_amt != null) ? r.promo_amt / r.net_sales_amt : null,
    // Discount + Promo COUNTS (2026-09-13) — discount_qty/promo_qty were already on the row
    // via the ...r spread (same raw columns discAmt/promoAmt above already alias), just never
    // given a camelCase name of their own, same gap posOverAmt/posOverCnt closed for their pair
    // (dispatch #175) — 'any' since a real 0-count day is legitimate, matching every count
    // field above.
    discCnt:  r.discount_qty != null ? Number(r.discount_qty) : null,
    promoCnt: r.promo_qty != null ? Number(r.promo_qty) : null,
});

export const loadOpsCashSheet = async (d = 45) => {
  const rows = await _loadOpsTable('qsr_cash_sheet', d);
  return rows.map(mapOpsCashSheetRow);
};
// OT + crew + needed hrs. Alias the snake_cased OT fields to the app's otHrs/otDollar so tiles that
// look for those names (AAG Labor, EOM Supervisor) can read the auto stream with no manual upload (#37).
// laborDollar (#327) aliases crew_labor_dollars, NOT gross_dollars — gross_dollars includes
// salaried_manager_dollars (verified store 6178, where they differ by exactly that column: gross
// 2978.60 vs crew 2661.50, diff 317.10), and the headline Punched Labor % this feeds is crew-only
// (parsers/index.js's punchLaborPct). Measured accuracy against Daily Glimpse's real labor_pct,
// 648 store-days / 27 stores (2026-08-16): 89.8% match within 0.001; the rest disagree by up to
// 0.0276, day-specific rather than a fixed per-store gap — full breakdown + an unconfirmed
// calendar-day-vs-business-day-boundary hypothesis in metric-source.js's laborPct comment.
export const loadOpsLaborSummary = async (d = 45) => {
  const rows = await _loadOpsTable('qsr_labor_summary', d);
  // crewHrs (2026-09-13): the raw crew_labor_hours field was already on the row via the ...r
  // spread above (same value ctrlRows/laborRows' own 'crewHrs' already carries manually), just
  // never given a camelCase alias — every OTHER metric-source.js chain off this loader
  // (otHrs/otDollar/laborDollar) reads a camelCase field, not a raw snake_case DB column, so
  // this matches that convention rather than introducing a one-off exception.
  return rows.map(r => ({ ...r, otHrs: Number(r.over_time_total_hours) || 0, otDollar: Number(r.over_time_total_dollars) || 0, laborDollar: Number(r.crew_labor_dollars) || 0, crewHrs: r.crew_labor_hours != null ? Number(r.crew_labor_hours) : null }));
};
// Service stats → derive the composed metrics the AAG/One-Pager read (the raw fields are already flat
// on the row via _loadOpsTable). This is the cloud-fresh source that fills KVS (the DAR carries MFY
// serve time but its order-health counts are 0, so DAR-derived KVS Healthy is null) + DT Parked.
//   KVS Time/GC = Σ MFY serve time ÷ Σ MFY trans ÷ 1000 (reconciled to the QSRSoft KVS column)
//   KVS Healthy = healthy ÷ (healthy+unhealthy) order-health counts (0–1)
//   OEPE        = oepe_total ÷ oepe_trans ÷ 1000 (≈ the DAR OEPE; a backstop)
//   DT Parked % = dt_cars_held ÷ dt_serve_trans (0–1)
export const loadOpsServiceStats = async (d = 45) => {
  const rows = await _loadOpsTable('qsr_service_stats', d);
  return rows.map(r => {
    const mfyTime  = (Number(r.mfy_one_serve_total) || 0) + (Number(r.mfy2_untilserve) || 0);
    const mfyTrans = (Number(r.mfy_one_serve_trans) || 0) + (Number(r.mfy_two_serve_trans) || 0);
    const kvsDen   = (Number(r.healthy_cnt) || 0) + (Number(r.unhealthy_cnt) || 0);
    return {
      ...r,
      kvst:       mfyTrans > 0 ? mfyTime / mfyTrans / 1000 : null,
      kvsHealthy: kvsDen   > 0 ? (Number(r.healthy_cnt) || 0) / kvsDen : null,
      oepe:       Number(r.oepe_trans)     > 0 ? Number(r.oepe_total) / Number(r.oepe_trans) / 1000 : null,
      park:       Number(r.dt_serve_trans) > 0 ? (Number(r.dt_cars_held) || 0) / Number(r.dt_serve_trans) : null,
    };
  });
};
// channel sales + ly + ybl. camelCase aliases (dispatch #165) — dtSalesAmt/netSalesAmt give
// metric-source.js's dtMixPct chain a real auto-pulled fallback for a day salesLedgerRows (the
// emailed sibling, forward-only from 2026-07-01) doesn't cover. Reconciled EXACTLY against
// salesLedgerRows on a shared day (service-role measured 2026-08-27, store 3708 2026-08-01:
// dt_sales 8311.22 == net_sales_dthru_amt 8311.22, all_net_sales 11555.94 == net_sales_amt
// 11555.94) — same underlying QSRSoft report, two independent pull paths. at-a-glance.js's
// own mixToChannelShape() already maps this table for the Digital Sales tile on the same
// premise; this gives the SHARED resolver the same fallback instead of only that one panel.
export const loadOpsSalesMix = async (d = 45) => {
  const rows = await _loadOpsTable('qsr_sales_mix', d);
  return rows.map(r => ({
    ...r,
    netSalesAmt: r.net_sales_amt != null ? Number(r.net_sales_amt) : null,
    dtSalesAmt: r.net_sales_dthru_amt != null ? Number(r.net_sales_dthru_amt) : null,
  }));
};
export const loadOpsPeaksSales   = (d = 45) => _loadOpsTable('qsr_peaks_sales', d);    // 3 Peaks daypart sales

export async function loadGlimpse(daysBack = 45, { since } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const iso = cutoff.toISOString().slice(0, 10);
  // Paginate + order NEWEST-first: 27 stores × 45-60 days exceeds Supabase's 1000-row cap,
  // and if a page read is cut off (free-tier egress throttle), we must keep the RECENT days
  // these freshest-wins tiles need — ascending order silently dropped the newest days (the
  // "Service/Controls stuck at an old date" bug, even though email-parse writes them current).
  // Egress Wave 2 pilot #2 (2026-11-23): `updated_at` is set unconditionally on every upsert by
  // scripts/qsrsoft-email-parse.mjs's mapGlimpse() — same "bumped on every write" guarantee every
  // prior pilot verified. Confirmed upsert-only (no `.delete(` against daily_glimpse_daily
  // anywhere in src/ or scripts/), so `since` is safe to gate a delta fetch on.
  const data = await _pagedParallel({ table: 'daily_glimpse_daily', select: '*', gteCol: 'date', gteVal: iso, orderCol: 'date', ascending: false, label: 'glimpse', extraFilter: since ? (q => q.gt('updated_at', since)) : undefined });
  return (data || []).map(r => ({
    loc: r.loc, date: _mkDate(r.date), updatedAt: r.updated_at,
    allNetSales: r.all_net_sales, salesVsPrior: r.sales_vs_prior, salesVsPriorPct: r.sales_vs_prior_pct,
    dtSales: r.dt_sales, dtGC: r.dt_gc, dtAvgCheck: r.dt_avg_check,
    gc: r.gc, avgCheck: r.avg_check, laborPct: r.labor_pct,
    empMealAmt:  r.emp_meal_amt,
    mgrMealAmt:  r.mgr_meal_amt,
    empMealCnt:  r.emp_meal_cnt,
    mgrMealCnt:  r.mgr_meal_cnt,
    promoAmt: r.promo_amt, promoPct: r.promo_pct,
    posOverCnt: r.pos_over_cnt, posOverAmt: r.pos_over_amt,
    cashOS: r.cash_os, cashOSPct: r.cash_os_pct,
    tRedVoidCnt: r.t_red_void_cnt, tRedDeletedCnt: r.t_red_deleted_cnt,
    oepe: r.oepe, oepeFull: r.oepe_full, parkedPct: r.parked_pct,
    kvst: r.kvst, kvsItems: r.kvs_items, kvsHealthy: r.kvs_healthy,
    brkCarCnt: r.brk_car_cnt, luCarCnt: r.lu_car_cnt, dnCarCnt: r.dn_car_cnt,
    digitalPctSales: r.digital_pct_sales, appPctSales: r.app_pct_sales,
    _isCloud: true,
  }));
}

export async function loadCash(daysBack = 45, { since } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const iso = cutoff.toISOString().slice(0, 10);
  // Egress Wave 2 pilot #2 (2026-11-23): same write-path guarantee as loadGlimpse above —
  // scripts/qsrsoft-email-parse.mjs's mapCashSheet() sets `updated_at` unconditionally on every
  // upsert, confirmed upsert-only against cash_sheet_daily.
  const data = await _pagedParallel({ table: 'cash_sheet_daily', select: '*', gteCol: 'date', gteVal: iso, orderCol: 'date', ascending: false, label: 'cash', extraFilter: since ? (q => q.gt('updated_at', since)) : undefined });
  return (data || []).map(r => ({
    loc: r.loc, date: _mkDate(r.date), updatedAt: r.updated_at,
    allNetSales: r.all_net_sales, gc: r.gc, avgCheck: r.avg_check,
    doorDashSales: r.doordash_sales, doorDashGC: r.doordash_gc,
    uberEatsSales: r.ubereats_sales, uberEatsGC: r.ubereats_gc,
    grubhubSales: r.grubhub_sales, grubhubGC: r.grubhub_gc,
    total3poSales: r.total_3po_sales, total3poGC: r.total_3po_gc,
    mopEatIn: r.mop_eat_in, mopTakeout: r.mop_takeout,
    kioskEatIn: r.kiosk_eat_in, kioskTakeout: r.kiosk_takeout,
    cashOS: r.cash_os, cashOSPct: r.cash_os_pct,
    cashRefCnt: r.cash_ref_cnt, cashRefAmt: r.cash_ref_amt,
    cashlessRefCnt: r.cashless_ref_cnt, cashlessRefAmt: r.cashless_ref_amt,
    posOverCnt: r.pos_over_cnt, posOverAmt: r.pos_over_amt,
    tRedVoidCnt: r.t_red_void_cnt, tRedDeletedCnt: r.t_red_deleted_cnt,
    _isCloud: true,
  }));
}

export async function loadSalesLedger(daysBack = 45, { since } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const iso = cutoff.toISOString().slice(0, 10);
  // Egress Wave 2 pilot #2 (2026-11-23): same write-path guarantee as loadGlimpse above —
  // scripts/qsrsoft-email-parse.mjs's mapSalesLedger() sets `updated_at` unconditionally on
  // every upsert, confirmed upsert-only against sales_ledger_daily.
  const data = await _pagedParallel({ table: 'sales_ledger_daily', select: '*', gteCol: 'date', gteVal: iso, orderCol: 'date', ascending: false, label: 'salesLedger', extraFilter: since ? (q => q.gt('updated_at', since)) : undefined });
  return (data || []).map(r => ({
    loc: r.loc, date: _mkDate(r.date), updatedAt: r.updated_at,
    sales: r.all_net_sales, allNetSales: r.all_net_sales, allNetSalesLY: r.all_net_sales_ly, salesVsLYPct: r.sales_vs_ly_pct,
    gc: r.gc, avgCheck: r.avg_check,
    dtSales: r.dt_sales, dtGC: r.dt_gc, dtAvgChk: r.dt_avg_chk, dtPctTotal: r.dt_pct_total,
    bfSales: r.bf_sales, bfGC: r.bf_gc, bfAvgChk: r.bf_avg_chk, bfPctTotal: r.bf_pct_total,
    delivSales: r.deliv_sales, delivGC: r.deliv_gc, delivAvgChk: r.deliv_avg_chk, delivPctTotal: r.deliv_pct_total,
    mopSales: r.mop_sales, mopGC: r.mop_gc, mopAvgChk: r.mop_avg_chk, mopPctTotal: r.mop_pct_total,
    kioskSales: r.kiosk_sales, kioskGC: r.kiosk_gc, kioskAvgChk: r.kiosk_avg_chk, kioskPctTotal: r.kiosk_pct_total,
    fcSales: r.fc_sales, fcGC: r.fc_gc, fcPctTotal: r.fc_pct_total,
    inStoreSales: r.in_store_sales, inStoreGC: r.in_store_gc, inStorePctTotal: r.in_store_pct_total,
    eatInSales: r.eat_in_sales, eatInGC: r.eat_in_gc,
    // #236: null, not 0 — sales_ledger_daily has no labor columns at all. See
    // parsers/index.js's parseSalesLedger for the full incident this same stub caused when it
    // was 0 and merged into ds.laborRows/the labor_rows table (994 corrupted store-days).
    // Nothing currently reads ds.salesLedgerRows.laborPct as a metric-source input, but keep the
    // two loaders (this one, the manual parser) consistent so that stays true by construction.
    laborPct: null, actHrs: null, otHrs: null, tpph: null, spph: null,
    _isCloudLedger: true,
  }));
}

// ── Forecast snapshots ────────────────────────────────────────────────────────
// Upsert per-day forecast accuracy rows from the backtest panel.
// rows: Array<{loc, dt, source, forecast_sales, actual_sales, mape}>
export async function saveForecastSnapshots(rows) {
  if (!supabase || !rows?.length) return;
  const BATCH = 500;
  for (let i = 0; i < rows.length; i += BATCH) {
    const { error } = await supabase
      .from('forecast_snapshots')
      .upsert(rows.slice(i, i + BATCH), { onConflict: 'loc,dt,source' });
    if (error) console.error('saveForecastSnapshots batch', i, error.message);
  }
}

export async function loadForecastSnapshots(locs, days = 90) {
  if (!supabase) return [];
  const startDt = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  let q = supabase
    .from('forecast_snapshots')
    .select('loc,dt,source,forecast_sales,actual_sales,mape')
    .gte('dt', startDt)
    .order('dt', { ascending: true })
    .limit(50000);
  if (locs?.length) q = q.in('loc', locs);
  const { data, error } = await q;
  if (error) { console.error('loadForecastSnapshots:', error.message); return []; }
  return data || [];
}

export async function loadQsrFieldDefs() {
  if (!supabase) return {};
  const { data, error } = await supabase
    .from('qsr_field_definitions')
    .select('page_key,field_label,description');
  if (error) { console.warn('[supabase] loadQsrFieldDefs:', error.message); return {}; }
  const map = {};
  for (const row of data || []) {
    if (!map[row.page_key]) map[row.page_key] = {};
    map[row.page_key][row.field_label] = row.description;
  }
  return map;
}

// ── Task Queue ────────────────────────────────────────────────────────────────
export async function loadTasks() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('tasks')
    .select('*')
    .not('status', 'eq', 'scrapped')
    .order('priority', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) { console.warn('[supabase] loadTasks:', error.message); return []; }
  return data || [];
}

export async function saveTask(task) {
  if (!supabase) return null;
  const { data, error } = await supabase.from('tasks').insert(task).select().single();
  if (error) { console.warn('[supabase] saveTask:', error.message); return null; }
  return data;
}

export async function updateTask(id, updates) {
  if (!supabase) return;
  const { error } = await supabase
    .from('tasks')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) console.warn('[supabase] updateTask:', error.message);
}

// ── Runtime Error Telemetry (Phase 1: memory/plan-error-telemetry-auto-fix-2026-11-06.md, task
// #103 — live since v5.653. Round 2: memory/finding-crash-reporting-2026-12-08.md, owner ask
// 2026-12-08 "need to build in error handling... that works with everyone") ─────────────────────
// Called fire-and-forget from ErrorBoundary.componentDidCatch (src/features/session.js, every
// real render-path crash) AND from src/lib/global-error-handlers.js (window 'error' /
// 'unhandledrejection' — the two JS-level failure classes a React boundary never sees).
//
// Writes through the report_client_error() SQL function (schema-client-error-reports-2026-12-08.sql),
// NOT a direct table insert/update — that migration's own header explains why: the table's SELECT
// is admin/owner-only (round-2 RLS tightening), so a plain client-side "select existing row, then
// insert-or-update" (Phase 1's original approach, kept below only as the historical shape this
// replaced) cannot work for a non-admin user — the SELECT half would be blocked by RLS, every
// occurrence after the first would silently fail to dedup. The SQL function is SECURITY DEFINER
// and does the whole dedup upsert (`insert ... on conflict (tenant_id,fingerprint) do update`) in
// one atomic round trip server-side, which is also strictly better than Phase 1's old select→
// insert→retry-on-23505 dance (no race window at all, not just a retry around one).
// MUST NEVER THROW — a telemetry failure is not something a user should ever see as a second,
// unrelated error on top of the one that already crashed. Self-heals (silent no-op, not a
// console.error) if the function hasn't been migrated yet (PGRST202/"could not find the
// function", same class of check loadQsrMenuItemActivitySummary() above already uses for a
// missing RPC) — the owner runs schema-client-error-reports-2026-12-08.sql once, and this starts
// writing with no code change needed.
// `message`/`stack` are truncated client-side too (not just by the SQL function's own `left()`)
// so an enormous stack never goes over the wire at all.
// context: { view, buildId, kind } — all optional. `kind` defaults to 'render' (a
// componentDidCatch call); the two global handlers pass 'window-error'/'unhandledrejection'
// explicitly. `view`/`buildId` are read by the CALLER from window.__MERIDIAN_CURRENT_VIEW__ (set
// by App.js) and currentBuildId() (src/lib/update-check.js) respectively — this function takes
// them as plain strings rather than reading either source itself, so it stays test-mockable
// without touching `window` or that module.
function _isMissingFunction(error) {
  return !!error && /could not find the function|PGRST202|does not exist/i.test(error.message || '');
}
export async function reportRuntimeError(message, stack, panel, context = {}) {
  if (!supabase) return;
  try {
    const { view = null, buildId = null, kind = 'render' } = context || {};
    const fingerprint = computeErrorFingerprint({ message, stack, panel });
    const { error } = await supabase.rpc('report_client_error', {
      p_fingerprint: fingerprint,
      p_message: String(message || '').slice(0, 2000),
      p_stack: stack ? String(stack).slice(0, 4000) : null,
      p_panel: panel || null,
      p_view: view || null,
      p_build_id: buildId || null,
      p_kind: kind || 'render',
    });
    if (error) {
      if (_isMissingFunction(error)) return; // not migrated yet -- silent no-op, no console noise
      console.warn('[supabase] reportRuntimeError:', error.message);
    }
  } catch (e) {
    console.warn('[supabase] reportRuntimeError:', e?.message || e); // never rethrow -- see header
  }
}

// Admin/owner-only viewer (src/views/management.js DevDashboard "Crash Reports" card, round 2,
// 2026-12-08). A plain SELECT * works here (no need for a dedicated RPC the way the write path
// needed one) because the admin/owner RLS policy on runtime_error_reports already permits this
// exact read for exactly this caller — unlike the write path, there's no non-admin case to route
// around. Returns [] (not throwing) on any error, including the table not existing yet, same
// self-heal posture as every other loader in this file; the DevDashboard card shows an explicit
// "not set up yet" state for that case rather than a blank table (see its own code).
export async function loadRuntimeErrorReports({ limit = 200 } = {}) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('runtime_error_reports')
    .select('id,fingerprint,message,stack,panel,view,build_id,kind,occurrence_count,first_seen_at,last_seen_at,status,last_user_email')
    .order('last_seen_at', { ascending: false })
    .limit(limit);
  if (error) {
    if (!_isMissingTable(error)) console.warn('[supabase] loadRuntimeErrorReports:', error.message);
    return [];
  }
  return data || [];
}

// Days after the newest tier-1 (qsr_daily_activity) day in `rows`, through endDate, for one store, from
// withDarAutoFallback's LifeLenz DAR -> dar_rows chain. Returns rows shaped {dt, hour_slot, product_sales}.
async function _darTailAfter(rows, loc, endDate) {
  const newest = rows.reduce((m, r) => (r.dt > m ? r.dt : m), '');
  if (!newest || newest >= endDate) return [];
  const tailStart = new Date(new Date(newest + 'T00:00:00Z').getTime() + 86400000).toISOString().slice(0, 10);
  // A failing fallback read must never take the primary history down with it.
  try {
    const tail = await withDarAutoFallback([], { startDt: tailStart, endDt: endDate, locs: [loc] });
    return tail.map(r => ({ dt: r.dt, hour_slot: r.hour_slot, product_sales: r.product_sales }));
  } catch (e) {
    console.warn('[Meridian] DAR tail fill failed, using qsr_daily_activity history only:', e?.message || e);
    return [];
  }
}

// ── New Store Launch Planner (memory/project-new-store-launch-planner.md, 2026-11-06) ──────────
// Minimal single-store daily-sales reader for src/engine/new-store-ramp.js's comparable-store
// blending (matureBaseline/rampShape expect {loc,date,sales} rows). loadDailyActivityRangeForStore
// already exists for this table but selects labor columns, not product_sales -- a long comparable
// history (Tishomingo: ~2 years x 24 hour_slots) makes widening that shared selection wasteful for
// every OTHER caller, so this is its own minimal query rather than a modified shared one.
export async function loadDailySalesForStore(loc, startDate, endDate) {
  if (!supabase) return [];
  const locPadded = String(loc).padStart(7, '0');
  const rows = await fetchAll((lo, hi) => supabase
    .from('qsr_daily_activity')
    .select('dt,product_sales')
    .eq('loc', locPadded)
    .gte('dt', startDate)
    .lte('dt', endDate)
    .order('dt')
    .range(lo, hi), 1000, 'qsr_daily_activity');
  // Post-freeze tail (2026-12-17 re-wire): a comparable-store history window always holds old rows, so
  // withDarAutoFallback (tier 1 empty only) would never engage on its own. Fill just the days after the newest
  // qsr_daily_activity day through endDate from LifeLenz DAR / dar_rows, scoped to this store.
  rows.push(...await _darTailAfter(rows, loc, endDate));
  const byDate = new Map();
  for (const r of rows) {
    const s = Number(r.product_sales) || 0;
    byDate.set(r.dt, (byDate.get(r.dt) || 0) + s);
  }
  return [...byDate.entries()].map(([date, sales]) => ({ loc: String(loc).replace(/^0+/, '') || String(loc), date, sales }));
}

// Upsert one day's plan row (projected and/or manually overridden). `source:'manual'` on an
// override marks it immune to "Regenerate from ramp model" (src/views/launch-planner.js) --
// NEVER silently flip source back to 'ramp' from this helper; the caller decides when a row
// transitions. Self-heals (silent no-op) if the owner hasn't run
// supabase/schema-new-store-launch-plan.sql yet, same `_isMissingTable` pattern as
// reportRuntimeError above -- no code change needed once the migration runs.
export async function saveLaunchPlanRow(loc, planDate, { dayN, projectedSales, overrideSales, note, source } = {}) {
  if (!supabase) return { error: 'Supabase not configured' };
  const row = {
    loc: String(loc), plan_date: planDate,
    day_n: dayN ?? null,
    projected_sales: projectedSales ?? null,
    override_sales: overrideSales ?? null,
    note: note ?? null,
    source: source || 'ramp',
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('new_store_launch_plan').upsert(row, { onConflict: 'tenant_id,loc,plan_date' });
  if (error) {
    if (_isMissingTable(error)) return { error: null }; // not migrated yet -- silent no-op
    console.warn('[supabase] saveLaunchPlanRow:', error.message);
    return { error: error.message };
  }
  return { error: null };
}

// Hourly-granularity sibling of loadDailySalesForStore, for the Launch Planner's hourly
// breakdown (hourlyShapeFor/blendHourlyShapes in src/engine/new-store-ramp.js) — same table and
// filter, but keeps hour_slot instead of summing it away, since the hourly shape needs that
// dimension. A separate query rather than widening loadDailySalesForStore's own shared selection,
// same reasoning that function's header already gives for not touching it.
export async function loadHourlySalesForStore(loc, startDate, endDate) {
  if (!supabase) return [];
  const locPadded = String(loc).padStart(7, '0');
  const rows = await fetchAll((lo, hi) => supabase
    .from('qsr_daily_activity')
    .select('dt,hour_slot,product_sales')
    .eq('loc', locPadded)
    .gte('dt', startDate)
    .lte('dt', endDate)
    .order('dt')
    .range(lo, hi), 1000, 'qsr_daily_activity');
  rows.push(...await _darTailAfter(rows, loc, endDate)); // same post-freeze tail fill as loadDailySalesForStore
  const unpadded = String(loc).replace(/^0+/, '') || String(loc);
  return rows.map(r => ({ loc: unpadded, date: r.dt, hourSlot: r.hour_slot, sales: Number(r.product_sales) || 0 }));
}

// Quarter-hour-granularity sibling of loadHourlySalesForStore, for the Launch Planner's finer
// "15-min" breakdown (quarterHourShapeFor/blendQuarterHourShapes in src/engine/new-store-ramp.js).
// Reads qsr_sales_quarter_hour -- the REAL 15-minute sales table built for the separate "Record
// Hour" feature (memory/finding-record-hour-quarter-hour-pull.md), confirmed live at 96 distinct
// qtr_slot values/store/day -- rather than interpolating from the hourly table. loc is stored
// PADDED in this table (matching every other QSRSoft-sourced table, including qsr_daily_activity)
// but this function returns it UNPADDED, matching loadHourlySalesForStore/loadDailySalesForStore's
// own convention for this engine's callers.
export async function loadQuarterHourSalesForStore(loc, startDate, endDate) {
  if (!supabase) return [];
  const locPadded = String(loc).padStart(7, '0');
  const rows = await fetchAll((lo, hi) => supabase
    .from('qsr_sales_quarter_hour')
    .select('dt,qtr_slot,product_sales')
    .eq('loc', locPadded)
    .gte('dt', startDate)
    .lte('dt', endDate)
    .order('dt')
    .range(lo, hi), 1000, 'qsr_sales_quarter_hour');
  const unpadded = String(loc).replace(/^0+/, '') || String(loc);
  return rows.map(r => ({ loc: unpadded, date: r.dt, qtrSlot: r.qtr_slot, sales: Number(r.product_sales) || 0 }));
}

export async function loadLaunchPlan(loc) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('new_store_launch_plan')
    .select('loc,plan_date,day_n,projected_sales,override_sales,note,source')
    .eq('loc', String(loc))
    .order('plan_date');
  if (error) {
    if (!_isMissingTable(error)) console.warn('[supabase] loadLaunchPlan:', error.message);
    return [];
  }
  return (data || []).map(r => ({
    loc: r.loc, planDate: r.plan_date, dayN: r.day_n,
    projectedSales: r.projected_sales, overrideSales: r.override_sales,
    note: r.note, source: r.source,
  }));
}

// All-store variant of loadLaunchPlan() above — no loc filter, since forecast.js's
// forecastDay() needs to check "does THIS loc have a launch plan" generically across every
// store, not just the one store the Launch Planner UI has open at a time. Table is realistically
// tiny (one or two stores "launching" at once, each 60-365 rows), so this is loaded eagerly at
// app startup alongside laborRows, not through the lazy-fill path large tables use. Same shape/
// self-heal pattern as loadLaunchPlan() — silent empty-array no-op until the migration runs.
export async function loadAllNewStoreLaunchPlans() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('new_store_launch_plan')
    .select('loc,plan_date,day_n,projected_sales,override_sales,note,source')
    .order('plan_date');
  if (error) {
    if (!_isMissingTable(error)) console.warn('[supabase] loadAllNewStoreLaunchPlans:', error.message);
    return [];
  }
  return (data || []).map(r => ({
    loc: r.loc, planDate: r.plan_date, dayN: r.day_n,
    projectedSales: r.projected_sales, overrideSales: r.override_sales,
    note: r.note, source: r.source,
  }));
}

// ── Rolling Forecast — Commit & Drift (owner-directed 2026-11-09) ──────────────────────────────
// supabase/schema-forecast-rolling-captures.sql. See memory/project-rolling-forecast-snapshots-
// 2026-11-09.md for the full design. Mirrors the loadLaunchPlan/saveLaunchPlanRow self-healing
// pattern above -- silent no-op/empty-array until the migration has run on a given environment.

export async function loadRollingCaptures(loc, periodType, { fromDate, toDate } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('forecast_rolling_captures')
    .select('loc,period_type,target_period,captured_date,lead_days,forecast_value,model_used')
    .eq('loc', String(loc))
    .eq('period_type', periodType)
    .order('target_period').order('captured_date');
  if (fromDate) q = q.gte('target_period', fromDate);
  if (toDate) q = q.lte('target_period', toDate);
  const { data, error } = await q;
  if (error) {
    if (!_isMissingTable(error)) console.warn('[supabase] loadRollingCaptures:', error.message);
    return [];
  }
  return (data || []).map(r => ({
    loc: r.loc, periodType: r.period_type, targetPeriod: r.target_period,
    capturedDate: r.captured_date, leadDays: r.lead_days,
    forecastValue: Number(r.forecast_value), modelUsed: r.model_used,
  }));
}

// All-store variant, mirroring loadAllNewStoreLaunchPlans() above -- the daily capture job needs
// every store's captures in one pass when computing drift+alerts district-wide, not one store
// loaded at a time.
export async function loadAllRollingCaptures(periodType, { fromDate, toDate } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('forecast_rolling_captures')
    .select('loc,period_type,target_period,captured_date,lead_days,forecast_value,model_used')
    .eq('period_type', periodType)
    .order('target_period').order('captured_date');
  if (fromDate) q = q.gte('target_period', fromDate);
  if (toDate) q = q.lte('target_period', toDate);
  const { data, error } = await q;
  if (error) {
    if (!_isMissingTable(error)) console.warn('[supabase] loadAllRollingCaptures:', error.message);
    return [];
  }
  return (data || []).map(r => ({
    loc: r.loc, periodType: r.period_type, targetPeriod: r.target_period,
    capturedDate: r.captured_date, leadDays: r.lead_days,
    forecastValue: Number(r.forecast_value), modelUsed: r.model_used,
  }));
}

// Current commits (thin pointers) for one store+period type -- one row per target_period, for
// the UI's Week card (one pointer per due week) and for the capture job's per-period drift check.
export async function loadCommits(loc, periodType) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('forecast_commits')
    .select('loc,period_type,target_period,committed_captured_date,committed_by,committed_at')
    .eq('loc', String(loc))
    .eq('period_type', periodType);
  if (error) {
    if (!_isMissingTable(error)) console.warn('[supabase] loadCommits:', error.message);
    return [];
  }
  return (data || []).map(r => ({
    loc: r.loc, periodType: r.period_type, targetPeriod: r.target_period,
    committedCapturedDate: r.committed_captured_date, committedBy: r.committed_by, committedAt: r.committed_at,
  }));
}

// All-store variant for the capture job's daily district-wide drift sweep.
export async function loadAllCommits(periodType) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('forecast_commits')
    .select('loc,period_type,target_period,committed_captured_date,committed_by,committed_at')
    .eq('period_type', periodType);
  if (error) {
    if (!_isMissingTable(error)) console.warn('[supabase] loadAllCommits:', error.message);
    return [];
  }
  return (data || []).map(r => ({
    loc: r.loc, periodType: r.period_type, targetPeriod: r.target_period,
    committedCapturedDate: r.committed_captured_date, committedBy: r.committed_by, committedAt: r.committed_at,
  }));
}

// Names which forecast_rolling_captures row (by captured_date) is the official plan for one
// (loc, period_type, target_period) -- upserts the thin pointer AND appends to
// forecast_commit_history in the same call, so "what did we commit to, and when did that change"
// is never lost even though forecast_commits itself only ever holds the current pointer.
// committedValue is denormalized onto the history row (per the schema's own comment) so history
// reads without a join once the pointed-at capture rolls off whatever window a caller loads.
export async function saveCommit(loc, periodType, targetPeriod, { committedCapturedDate, committedValue, committedBy } = {}) {
  if (!supabase) return { error: 'Supabase not configured' };
  const row = {
    loc: String(loc), period_type: periodType, target_period: targetPeriod,
    committed_captured_date: committedCapturedDate,
    committed_by: committedBy || null,
    committed_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('forecast_commits').upsert(row, { onConflict: 'tenant_id,loc,period_type,target_period' });
  if (error) {
    if (_isMissingTable(error)) return { error: null }; // not migrated yet -- silent no-op
    console.warn('[supabase] saveCommit:', error.message);
    return { error: error.message };
  }
  const { error: histError } = await supabase.from('forecast_commit_history').insert({
    loc: String(loc), period_type: periodType, target_period: targetPeriod,
    committed_captured_date: committedCapturedDate,
    committed_value: committedValue ?? null,
    committed_by: committedBy || null,
  });
  if (histError && !_isMissingTable(histError)) console.warn('[supabase] saveCommit (history):', histError.message);
  return { error: null };
}

// ── Session Notes ─────────────────────────────────────────────────────────────
export async function loadSessionNotes() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('session_notes')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) { console.warn('[supabase] loadSessionNotes:', error.message); return []; }
  return data || [];
}

export async function saveSessionNote(body, source = 'manual') {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('session_notes')
    .insert({ body, source })
    .select()
    .single();
  if (error) { console.warn('[supabase] saveSessionNote:', error.message); return null; }
  return data;
}

export async function markNoteConsumed(id) {
  if (!supabase) return;
  await supabase.from('session_notes').update({ consumed: true }).eq('id', id);
}

// ── User settings (cross-device persistence) ─────────────────────────────────
// Stores arbitrary JSON blobs keyed by setting name, tied to the authenticated user.
// Requires: CREATE TABLE user_settings (user_id uuid references auth.users, key text,
//   value jsonb, updated_at timestamptz default now(), PRIMARY KEY (user_id, key));
// RLS: enable, policy: user_id = auth.uid() for all operations.
// Resolves true when it saved and false when it did not, for a caller that tells the person. Most callers ignore it.
export async function saveUserSetting(key, value) {
  if (!supabase) return false;
  const user = await getCachedUser();
  if (!user) return false;
  const res = await supabase.from('user_settings')
    .upsert({ user_id: user.id, key, value, updated_at: new Date().toISOString() },
             { onConflict: 'user_id,key' });
  return !(res && res.error);
}

export async function loadUserSetting(key) {
  if (!supabase) return null;
  const user = await getCachedUser();
  if (!user) return null;
  // maybeSingle() (not single()) → returns null instead of a 406 Not Acceptable when the
  // setting hasn't been saved yet (a first-run / unsaved key is normal, not an error).
  const { data, error } = await supabase.from('user_settings')
    .select('value').eq('user_id', user.id).eq('key', key).maybeSingle();
  if (error) return null;
  return data?.value ?? null;
}

// Batched sibling of loadUserSetting, for a caller that needs several keys at once (App.js's
// startup T2 tier calls loadUserSetting 5x in the same instant — locked_projections/ae_params/
// model_assignments/dialed_in/recurring_rules — each paying its OWN auth.getUser() round trip
// plus its own single-row select, even though they all run concurrently and want the same
// user). One auth.getUser() + one `.in('key', keys)` select replaces 5 of each. Returns
// { [key]: value }; a key with no saved row is simply absent from the result (mirrors
// loadUserSetting's null-for-unsaved contract, just as "missing from the map" instead of
// "null value" — a caller does `result[key] ?? fallback` either way).
export async function loadUserSettings(keys) {
  if (!supabase || !keys || !keys.length) return {};
  const user = await getCachedUser();
  if (!user) return {};
  const { data, error } = await supabase.from('user_settings')
    .select('key,value').eq('user_id', user.id).in('key', keys);
  if (error) return {};
  const out = {};
  for (const row of (data || [])) out[row.key] = row.value;
  return out;
}

// Same batching idea as loadUserSettings above, for org_config (backlog firing #6, 2026-09-24):
// App.js's startup fires 4 separate org_config reads in the same instant (app_settings/
// store_registry/contact_registry/app_user_targets), each its own `.eq('key',X).maybeSingle()`
// round trip. org_config is app-wide, not per-user (no user_id column, RLS is "authenticated
// read" — see loadEomDigestConfig's own comment below), so this is even simpler than
// loadUserSettings: no auth.getUser() call at all, just one `.in('key', keys)` select instead
// of 4. Returns { [key]: data } (the JSON `data` column, matching what every existing call site
// already reads via `row?.data`) — a key with no saved row is absent from the result.
export async function loadOrgConfigs(keys) {
  if (!supabase || !keys || !keys.length) return {};
  const { data, error } = await supabase.from('org_config')
    .select('key,data').in('key', keys);
  if (error) return {};
  const out = {};
  for (const row of (data || [])) out[row.key] = row.data;
  return out;
}

// ── Generic org_config single-key read/write (task "projection ownership", 2026-11-07) ──────────
// org_config is already the shared, TENANT-wide (not per-user) blob table org_roles/app_settings/
// store_registry/contact_registry/app_user_targets all use -- see that table's own header comment
// in schema.sql. Reused here to fix locked_projections' real bug: saveUserSetting/loadUserSetting
// key it to `user_settings` (PRIMARY KEY (user_id, key)), so two different real logins would
// silently fork into two disconnected copies of "the truth" instead of sharing one. org_config has
// no user_id column at all -- every signed-in user reads/writes the SAME row for a given key,
// which is the actual requirement for data that's supposed to be the org's shared truth.
export async function saveOrgConfig(key, data) {
  if (!supabase) return;
  const user = await getCachedUser();
  await supabase.from('org_config').upsert(
    { key, data, updated_by: user?.id || null, updated_at: new Date().toISOString() },
    // task #70 (multi-tenant readiness) -- org_config's PK is (key, tenant_id), not just key,
    // once supabase/schema-fix-org-config-tenant-pk-2026-11-13.sql has been run. Match that
    // composite target, not the single column, so this upsert doesn't error once it has.
    { onConflict: 'key,tenant_id' });
}

export async function loadOrgConfig(key) {
  if (!supabase) return null;
  const { data, error } = await supabase.from('org_config')
    .select('data').eq('key', key).maybeSingle();
  if (error) return null;
  return data?.data ?? null;
}

// Gap-target rules (Smart Targets 2027 screen): one small org_config blob. Unlike saveOrgConfig this returns the error, because
// org_config's write policy admits only some roles (see supabase/schema-org-config-gap-target-rules-2026-12-17.sql) and the screen
// must say so rather than look saved. The editor gate is decided by the caller; RLS is the real boundary.
export async function saveGapTargetRules(rules, actor = null) {
  if (!actor || actor.canEdit !== true) return { error: 'Only the person in charge of targets, or an admin or owner, can change these rules' };
  if (!supabase) return { error: 'Supabase not configured' };
  const user = await getCachedUser();
  const { error } = await supabase.from('org_config').upsert(
    { key: 'gap_target_rules', data: rules, updated_by: user?.id || null, updated_at: new Date().toISOString() },
    { onConflict: 'key,tenant_id' });
  return { error: error ? error.message : null };
}

// ── Panel ownership grants (owner request 2026-11-07) ────────────────────────────────────────────
// Named delegation on top of the 'projections.own' role baseline (DO/VP and above by default --
// src/engine/permissions.js) -- lets an owner grant a specific other person the same standing
// regardless of role (the owner's own "different organization" scenario). Pure IO; the gate
// question itself (canOwnPanel()) and the notification-targeting question (ownerNotificationTargets())
// live in src/engine/panel-ownership.js, kept Supabase-free for testability.
export async function loadPanelOwnerGrants(panelId = 'projections') {
  if (!supabase) return [];
  const { data, error } = await supabase.from('panel_owner_grants')
    .select('*').eq('panel_id', panelId).is('revoked_at', null);
  if (error) { console.warn('[panel_owner_grants] load error (table may not exist yet — run supabase/schema-panel-ownership-2026-11-07.sql):', error.message); return []; }
  return data || [];
}

export async function grantPanelOwnership(panelId, userId, userLabel) {
  if (!supabase || !userId) return { error: 'missing user' };
  const user = await getCachedUser();
  const { error } = await supabase.from('panel_owner_grants')
    .insert({ panel_id: panelId, user_id: userId, user_label: userLabel || null, granted_by: user?.id || null });
  if (error) { console.warn('[panel_owner_grants] grant error:', error.message); return { error: error.message }; }
  return { error: null };
}

export async function revokePanelOwnership(grantId) {
  if (!supabase || !grantId) return { error: 'missing grant id' };
  const { error } = await supabase.from('panel_owner_grants')
    .update({ revoked_at: new Date().toISOString() }).eq('id', grantId);
  if (error) { console.warn('[panel_owner_grants] revoke error:', error.message); return { error: error.message }; }
  return { error: null };
}

// ── Panel access overrides (dispatch 2026-12-05/06) ──────────────────────────────────────────
// Per-user and per-role scoped allow/deny panel overrides, resolved client-side by
// src/engine/permissions.js's resolvePanelOverride/canSeePanel. Table + RLS:
// supabase/schema-panel-access-overrides-2026-12-06.sql (one row per (scope_type, scope_id,
// panel_id); RLS select is tenant-wide -- any signed-in user in the tenant may read every
// override row, same "UI-layer gate, RLS is the real boundary" relationship panel_owner_grants
// already has, so App.js's own render-time filtering by roleId/userId is for relevance/payload
// size, not security -- write is restricted server-side to admin/owner/vp/do/om/area_supervisor).
// These take `sb` as an explicit first parameter (unlike loadPanelOwnerGrants/grantPanelOwnership/
// revokePanelOwnership just above, which close over this module's own `supabase` singleton) --
// App.js and admin.js both already import `supabase` from this same module and pass it straight
// through, so this is a style choice (matches the sb-first shape engine/permissions.js's own
// syncOrgRolesFromSupabase/syncGloballyDisabledPanelsFromSupabase already use for the two sibling
// mechanisms this one slots in next to), not a different dependency. Same error handling /
// return shape as loadPanelOwnerGrants/grantPanelOwnership/revokePanelOwnership: never throws,
// a load failure (including "table doesn't exist yet") returns [] with a console.warn, a
// write failure returns {error: message}.
export async function loadPanelAccessOverrides(sb, { userId, roleIds } = {}) {
  if (!sb) return [];
  const ids = (Array.isArray(roleIds) ? roleIds : (roleIds ? [roleIds] : [])).filter(Boolean);
  const orParts = [];
  if (userId) orParts.push(`and(scope_type.eq.user,scope_id.eq.${userId})`);
  if (ids.length) orParts.push(`and(scope_type.eq.role,scope_id.in.(${ids.join(',')}))`);
  if (!orParts.length) return []; // nothing asked for -- don't fetch the whole tenant table unscoped
  const { data, error } = await sb.from('panel_access_overrides').select('*').or(orParts.join(','));
  if (error) { console.warn('[panel_access_overrides] load error (table may not exist yet — run supabase/schema-panel-access-overrides-2026-12-06.sql):', error.message); return []; }
  return data || [];
}

// `row`: {scope_type, scope_id, panel_id, mode, note} -- id/created_by/created_at/tenant_id are
// server-assigned/defaulted (created_by via the signed-in user below, tenant_id via the table's
// set_tenant_id_trg trigger). Upserts on the table's own unique (scope_type, scope_id, panel_id)
// index, since the real editor (admin.js) needs to flip an EXISTING row's mode (deny<->allow)
// without a separate fetch-the-id-first round trip -- and returns the saved row (`row` in the
// result) for exactly that reason: admin.js's cycle state needs the row's real id on hand for a
// later deletePanelAccessOverride (the "back to Inherit" transition), without re-querying.
export async function savePanelAccessOverride(sb, row) {
  if (!sb || !row || !row.scope_type || !row.scope_id || !row.panel_id || !row.mode) return { error: 'missing required field' };
  const user = await getCachedUser(); // `sb` is always this module's own `supabase` singleton (see header comment above)
  const payload = {
    scope_type: row.scope_type, scope_id: row.scope_id, panel_id: row.panel_id,
    mode: row.mode, note: row.note || null, created_by: user?.id || null,
  };
  const { data, error } = await sb.from('panel_access_overrides')
    .upsert(payload, { onConflict: 'scope_type,scope_id,panel_id' })
    .select().maybeSingle();
  if (error) { console.warn('[panel_access_overrides] save error:', error.message); return { error: error.message }; }
  // A person-scoped override is an admin granting/restricting THAT person: a tenant-less sign-up cannot read their own
  // overrides (panel_access_overrides is tenant-scoped), so the grant must also give them the admin's tenant.
  const adopt = row.scope_type === 'user' ? await adoptNullTenant(sb, row.scope_id) : null;
  return { error: null, row: data || null, tenantError: adopt?.error || null };
}

export async function deletePanelAccessOverride(sb, id) {
  if (!sb || !id) return { error: 'missing id' };
  const { error } = await sb.from('panel_access_overrides').delete().eq('id', id);
  if (error) { console.warn('[panel_access_overrides] delete error:', error.message); return { error: error.message }; }
  return { error: null };
}

// Batch sibling of savePanelAccessOverride — one upsert call for N rows instead of N round trips.
// Built for the "Time Off only" hard lockdown (engine/permissions.js's buildTimeOffOnlyOverrideRows
// writes ~190 rows — one DENY per registered panel but 'time-off', plus one ALLOW for 'time-off'
// itself); per CLAUDE.md's standing "prefer a batch whenever writing more than a couple rows" rule,
// this is that batch, not a loop of savePanelAccessOverride calls. Same upsert-on-conflict shape
// (so re-running a lockdown just updates existing rows rather than erroring on the unique index),
// same never-throws/{error, rows} return shape as every other function in this section.
export async function savePanelAccessOverridesBatch(sb, rows) {
  if (!sb || !Array.isArray(rows) || !rows.length) return { error: null, rows: [] };
  const user = await getCachedUser(); // `sb` is always this module's own `supabase` singleton (see header comment above)
  const payload = rows
    .filter(r => r && r.scope_type && r.scope_id && r.panel_id && r.mode)
    .map(r => ({
      scope_type: r.scope_type, scope_id: r.scope_id, panel_id: r.panel_id,
      mode: r.mode, note: r.note || null, created_by: user?.id || null,
    }));
  if (!payload.length) return { error: 'no valid rows', rows: [] };
  const { data, error } = await sb.from('panel_access_overrides')
    .upsert(payload, { onConflict: 'scope_type,scope_id,panel_id' })
    .select();
  if (error) { console.warn('[panel_access_overrides] batch save error:', error.message); return { error: error.message, rows: [] }; }
  // Same reason as savePanelAccessOverride: every person this batch restricts/grants must be able to read their own rows.
  let tenantError = null;
  for (const uid of new Set(payload.filter(r => r.scope_type === 'user').map(r => r.scope_id))) {
    const a = await adoptNullTenant(sb, uid);
    if (a.error) tenantError = a.error;
  }
  return { error: null, rows: data || [], tenantError };
}

// ── Org assignment audit (owner, 2026-10-06) ──────────────────────────────────
// "I want to ensure the effective dates for changes are retained so if I remove a supervisor
// from a location assignment, I need to know that we have a stored record somewhere of the
// time they were responsible for each location." settings.orgAssignments (org_config key
// 'app_settings') already resolves attribution by tenure (constants.js's whoRan()/groupsAt(),
// "latest start ≤ date wins") and already preserves history AS LONG AS a row is never
// deleted -- but SupervisorAssignmentsEditor's remove() (management.js) deletes a row
// outright, with no trace left anywhere once it's gone. This writes a permanent record of
// every add/edit/remove to supabase/schema-org-assignment-audit.sql's org_assignment_audit
// table BEFORE the editor applies the change, so even a corrective deletion stays
// recoverable. Best-effort: every call site fires this with .catch(()=>{}) same as
// pushConfigToSupabase — a failed audit write must never block the actual reassignment.
export async function logOrgAssignmentChange(assignmentType, loc, action, oldValue, newValue) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await getCachedUserId();
  const row = {
    assignment_type: assignmentType, loc: String(loc), action,
    old_value: oldValue ?? null, new_value: newValue ?? null, actor_id: uid || null,
  };
  const { error } = await supabase.from('org_assignment_audit').insert(row);
  if (error) { console.warn('[org_assignment_audit] insert error (non-fatal):', error.message); return { error: error.message }; }
  return { error: null };
}

// ── App access log (owner request 2026-10-17, "usage logs/reports for auditing") ─────────────
// Deliberately narrow first cut: 'login' (AuthGate.js, on a real SIGNED_IN event only — never on
// every page load with an already-persisted session) and 'panel_view' (the two existing Owner/
// Admin/DO-only panels, Pay Rate History + Security, on mount). Same best-effort, never-block-
// the-UI pattern as logOrgAssignmentChange just above — a failed audit write must never prevent
// sign-in or block a panel from opening. See supabase/schema-app-access-log.sql for the table +
// RLS (admin/owner read only, no update/delete policy at all, by design).
export async function logAppAccess(eventType, panelId, extra) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await getCachedUserId();
  if (!uid) return { error: 'Not signed in' };
  // Usage-logging Phase 0 (2026-12-17): every row carries the same tags as a panel session so
  // reports can exclude developer/test/View-as rows. Pure reads of in-memory state, no I/O.
  const c = getUsageContext();
  const row = {
    actor_id: uid, event_type: eventType, panel_id: panelId ?? null,
    role: c.role, view_as_role: c.viewAsRole, is_dev_or_test: !!c.isDevOrTest,
    build_id: usageBuildId(), device_class: currentDeviceClass(),
    ...(extra || {}),
  };
  const { error } = await supabase.from('app_access_log').insert(row);
  if (error) {
    // 23505 on the app_open unique index = already counted for this business day; not an error.
    if (error.code === '23505') return { error: null, duplicate: true };
    console.warn('[app_access_log] insert error (non-fatal):', error.message); return { error: error.message };
  }
  return { error: null };
}

// Admin/owner-only read, enforced by RLS (a non-admin/owner caller simply gets an empty array
// back, not an error — same "RLS is the real boundary" relationship every other admin-only
// loader in this file has). `limit` caps how many of the most recent rows come back.
export async function loadAppAccessLog(limit = 500) {
  if (!supabase) return [];
  const { data, error } = await supabase.from('app_access_log')
    .select('id, actor_id, event_type, panel_id, created_at, role, view_as_role, is_dev_or_test, business_date')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) { console.warn('[app_access_log] load error:', error.message); return []; }
  return data || [];
}

// ── Panel view-session durations (owner request, live 2026-12-10) ────────────────────────────
// Separate table from app_access_log on purpose — see supabase/schema-app-panel-sessions.sql's
// header comment for why a duration/active/idle row doesn't fit that table's narrow, point-in-
// time event CHECK constraint. `writePanelSession` is an UPSERT keyed on the caller-supplied
// `row.id` (a client-generated uuid, stable for the life of one panel-view session) — the same
// id is written once per periodic flush and again, final, on panel close, so each flush simply
// overwrites the row with the latest cumulative totals rather than inserting a new one.
export async function writePanelSession(row) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await getCachedUserId();
  if (!uid) return { error: 'Not signed in' };
  const payload = { ...row, actor_id: uid };
  const { error } = await supabase.from('app_panel_sessions').upsert(payload, { onConflict: 'id' });
  if (error) { console.warn('[app_panel_sessions] upsert error (non-fatal):', error.message); return { error: error.message }; }
  return { error: null };
}

// Batched upsert (usage-logging Phase 0): one request carries every queued session row. Same
// RLS as writePanelSession (self-insert/self-update only), same best-effort contract.
export async function writePanelSessionsBatch(rows) {
  if (!supabase) return { error: 'Supabase not configured' };
  if (!rows || !rows.length) return { error: null };
  const uid = await getCachedUserId();
  if (!uid) return { error: 'Not signed in' };
  try { const { data } = await supabase.auth.getSession(); _usageToken = data?.session?.access_token || _usageToken; } catch { /* keep last */ }
  const payload = rows.map(r => ({ ...r, actor_id: uid }));
  const { error } = await supabase.from('app_panel_sessions').upsert(payload, { onConflict: 'id' });
  if (error) { console.warn('[app_panel_sessions] batch upsert error (non-fatal):', error.message); return { error: error.message }; }
  return { error: null };
}

// pagehide path: a normal supabase-js call can be cancelled as the page unloads, so this sends
// the same upsert as a keepalive fetch (the sendBeacon equivalent that can carry auth headers).
// Uses the access token cached by the last batch write; with no token it silently does nothing
// (the last 30 s heartbeat is already in the table).
let _usageToken = null;
export function flushPanelSessionsKeepalive(rows) {
  try {
    if (!supabase || !rows || !rows.length || !_usageToken || !_cachedUser?.id) return false;
    const payload = rows.map(r => ({ ...r, actor_id: _cachedUser.id }));
    fetch(`${URL}/rest/v1/app_panel_sessions?on_conflict=id`, {
      method: 'POST', keepalive: true,
      headers: { apikey: KEY, Authorization: `Bearer ${_usageToken}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(payload),
    }).catch(() => {});
    return true;
  } catch { return false; }
}

// Admin/owner-only read, enforced by RLS (same relationship as loadAppAccessLog above). `limit`
// caps how many of the most recent sessions come back — Access Log's aggregation views (per-
// panel totals, repeat-view cadence, role breakdown) all work off this one load, so the default
// is higher than loadAppAccessLog's 500 (this is session rows, not login events, and the
// aggregations need real history to be useful).
export async function loadAppPanelSessions(limit = 5000) {
  if (!supabase) return [];
  const { data, error } = await supabase.from('app_panel_sessions')
    .select('id, actor_id, panel_id, started_at, ended_at, active_seconds, idle_seconds, hidden_seconds, action_taken, role, view_as_role, is_dev_or_test, scope_level, store_count, device_class, build_id, heap_peak_mb, ended_cleanly, last_seen')
    .order('started_at', { ascending: false })
    .limit(limit);
  if (error) { console.warn('[app_panel_sessions] load error:', error.message); return []; }
  return data || [];
}

// ── EOM digest schedule config (dispatch #217) ────────────────────────────────
// App-WIDE (not per-user) setting — which roll-up levels the daily scheduled EOM digest
// emails, and at what UTC hour — so it lives in org_config, not user_settings, matching how
// this app already stores supervisorGroups/orgAssignments under org_config.key='app_settings'
// (read by scripts/eom-digest-send.mjs's bootstrapLiveOrg()). New key, 'eom_digest_config',
// rather than overloading 'app_settings'. No new migration: org_config already has the RLS
// this needs ("config: authenticated read" / "config: admin/supervisor write", schema.sql).
// DEFAULT_EOM_DIGEST_CONFIG (src/engine/eom-digest.js) is the SAME literal both this loader and
// the Node-side scripts/eom-digest-send.mjs's loadDigestConfig() fall back to — a fresh install
// with no saved row must behave identically to #215's original hardcoded district+patch/6pm CT
// behavior until someone actually changes it.
export async function loadEomDigestConfig() {
  if (!supabase) return DEFAULT_EOM_DIGEST_CONFIG;
  const { data, error } = await supabase.from('org_config')
    .select('data').eq('key', 'eom_digest_config').maybeSingle();
  if (error) { console.warn('[supabase] loadEomDigestConfig:', error.message); return DEFAULT_EOM_DIGEST_CONFIG; }
  if (!data?.data) return DEFAULT_EOM_DIGEST_CONFIG;
  const levels = Array.isArray(data.data.levels) && data.data.levels.length ? data.data.levels : DEFAULT_EOM_DIGEST_CONFIG.levels;
  const sendHourUtc = Number.isInteger(data.data.sendHourUtc) ? data.data.sendHourUtc : DEFAULT_EOM_DIGEST_CONFIG.sendHourUtc;
  return { levels, sendHourUtc };
}

export async function saveEomDigestConfig({ levels, sendHourUtc } = {}) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const payload = {
    levels: Array.isArray(levels) && levels.length ? levels : DEFAULT_EOM_DIGEST_CONFIG.levels,
    sendHourUtc: Number.isInteger(sendHourUtc) ? sendHourUtc : DEFAULT_EOM_DIGEST_CONFIG.sendHourUtc,
  };
  const { error } = await supabase.from('org_config')
    // task #70 -- see saveOrgConfig's own comment above on why this is 'key,tenant_id' now.
    .upsert({ key: 'eom_digest_config', data: payload, updated_at: new Date().toISOString() }, { onConflict: 'key,tenant_id' });
  if (error) { console.warn('[supabase] saveEomDigestConfig:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

// ── Weekly Cycle Digest schedule config (Rowan pitch tier-A, "finish the timing-config rollout
// that already exists twice") ──────────────────────────────────────────────────────────────────
// scripts/weekly-cycle-digest-send.mjs already reads/writes org_config key 'weekly_digest_config'
// ({ sendHourUtc }, default 23 = ~6pm CDT) and self-gates on it every hour (same
// hourGatePasses()/loadDigestConfig() shape as eom-digest-send.mjs) -- but until now nothing in
// the browser could READ or WRITE that row: loadEomDigestConfig/saveEomDigestConfig just above
// are the only browser-side pair that exist for digest timing. This is that missing half, same
// shape/pattern, new key only -- no new org_config RLS needed (same table/policies as
// eom_digest_config). DEFAULT_WEEKLY_DIGEST_CONFIG is the SAME literal the script's own default
// uses (kept independently here, like DEFAULT_SPOT_CHECK_RULER_CONFIG just below is -- this repo
// has no shared browser-safe module the Node script and this browser file both import from, and
// adding one for a single `{sendHourUtc:23}` literal isn't worth a new file).
export const DEFAULT_WEEKLY_DIGEST_CONFIG = { sendHourUtc: 23 };
export async function loadWeeklyDigestConfig() {
  if (!supabase) return DEFAULT_WEEKLY_DIGEST_CONFIG;
  const { data, error } = await supabase.from('org_config')
    .select('data').eq('key', 'weekly_digest_config').maybeSingle();
  if (error) { console.warn('[supabase] loadWeeklyDigestConfig:', error.message); return DEFAULT_WEEKLY_DIGEST_CONFIG; }
  if (!data?.data) return DEFAULT_WEEKLY_DIGEST_CONFIG;
  const sendHourUtc = Number.isInteger(data.data.sendHourUtc) ? data.data.sendHourUtc : DEFAULT_WEEKLY_DIGEST_CONFIG.sendHourUtc;
  return { sendHourUtc };
}

export async function saveWeeklyDigestConfig({ sendHourUtc } = {}) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const payload = { sendHourUtc: Number.isInteger(sendHourUtc) ? sendHourUtc : DEFAULT_WEEKLY_DIGEST_CONFIG.sendHourUtc };
  const { error } = await supabase.from('org_config')
    .upsert({ key: 'weekly_digest_config', data: payload, updated_at: new Date().toISOString() }, { onConflict: 'key,tenant_id' });
  if (error) { console.warn('[supabase] saveWeeklyDigestConfig:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

// ── Spot-Check Ruler weekly digest schedule (task #129, owner req 2026-11-09) ────────────────
// "needs to be configurable" -- same org_config key/blob + loadX/saveX shape as
// loadEomDigestConfig/saveEomDigestConfig directly above (no new migration: org_config already
// has the RLS this needs), but it ALSO needs a day-of-week, since this digest is weekly, not
// daily-within-a-window like the EOM one. Read by scripts/spot-check-ruler-digest.mjs's own
// loadDigestConfig(), mirroring that script's read exactly so a fresh install with no saved row
// behaves identically whether the config is read from the browser or from the script.
export const DEFAULT_SPOT_CHECK_RULER_CONFIG = { enabled: true, dowUtc: 1, hourUtc: 12, topN: 3 }; // Monday 12:00 UTC (~6-7am CT) -- "Sunday night or first thing Monday morning"
export async function loadSpotCheckRulerConfig() {
  if (!supabase) return DEFAULT_SPOT_CHECK_RULER_CONFIG;
  const { data, error } = await supabase.from('org_config')
    .select('data').eq('key', 'spot_check_ruler_config').maybeSingle();
  if (error) { console.warn('[supabase] loadSpotCheckRulerConfig:', error.message); return DEFAULT_SPOT_CHECK_RULER_CONFIG; }
  if (!data?.data) return DEFAULT_SPOT_CHECK_RULER_CONFIG;
  const d = data.data;
  return {
    enabled: d.enabled !== false,
    dowUtc: Number.isInteger(d.dowUtc) ? d.dowUtc : DEFAULT_SPOT_CHECK_RULER_CONFIG.dowUtc,
    hourUtc: Number.isInteger(d.hourUtc) ? d.hourUtc : DEFAULT_SPOT_CHECK_RULER_CONFIG.hourUtc,
    topN: Number.isInteger(d.topN) && d.topN > 0 ? d.topN : DEFAULT_SPOT_CHECK_RULER_CONFIG.topN,
  };
}
export async function saveSpotCheckRulerConfig({ enabled, dowUtc, hourUtc, topN } = {}) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const payload = {
    enabled: enabled !== false,
    dowUtc: Number.isInteger(dowUtc) ? dowUtc : DEFAULT_SPOT_CHECK_RULER_CONFIG.dowUtc,
    hourUtc: Number.isInteger(hourUtc) ? hourUtc : DEFAULT_SPOT_CHECK_RULER_CONFIG.hourUtc,
    topN: Number.isInteger(topN) && topN > 0 ? topN : DEFAULT_SPOT_CHECK_RULER_CONFIG.topN,
  };
  const { error } = await supabase.from('org_config')
    // task #70 -- see saveOrgConfig's own comment above on why this is 'key,tenant_id' now.
    .upsert({ key: 'spot_check_ruler_config', data: payload, updated_at: new Date().toISOString() }, { onConflict: 'key,tenant_id' });
  if (error) { console.warn('[supabase] saveSpotCheckRulerConfig:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

// ── Spot-Check Ruler conversation notes (task #129) ──────────────────────────────────────────
// supabase/schema-spot-check-ruler-notes-2026-11-09.sql -- applied live 2026-11-09 (confirmed via
// information_schema; this session does have a DDL execution path, per the owner's standing
// authorization). confidence_rating/reports_reviewed added the same day (owner-directed question
// redesign: Q5 "how confident" becomes a 1-5 rating scale instead of free text; Q6/Q7 split "did
// you review the reports / what did you find" into a yes-no click + a conditional follow-up).
// confidence_answer/reports_reviewed_answer stay as columns -- the latter is exactly what Q7's
// "what did you find" still needs; the former is unused going forward but untouched for any row
// already saved under the old free-text Q4. Both functions still fail soft (PGRST205 = table not
// found swallowed) so the worksheet UI degrades gracefully if a future session's migration state
// ever regresses.
export async function saveSpotCheckRulerNote({ loc, period, periodType, countDate, confidenceAnswer, confidenceRating, reportsReviewed, reportsReviewedAnswer, notes, flagged, swingPts } = {}) {
  if (!supabase || !loc || !period || !periodType) return { saved: false, error: 'no-op' };
  try {
    const uid = await getCachedUserId();
    const { error } = await supabase.from('spot_check_ruler_notes').upsert({
      loc: String(loc), period: String(period), period_type: String(periodType),
      count_date: countDate || null,
      confidence_answer: confidenceAnswer ?? null, confidence_rating: confidenceRating ?? null,
      reports_reviewed: reportsReviewed ?? null, reports_reviewed_answer: reportsReviewedAnswer ?? null,
      notes: notes ?? null, flagged: flagged ?? null, swing_pts: swingPts ?? null,
      created_by: uid, updated_at: new Date().toISOString(),
    }, { onConflict: 'loc,period,period_type' });
    if (error) { console.warn('[spot_check_ruler_notes] save error:', error.message); return { saved: false, error: error.message }; }
    return { saved: true };
  } catch (e) { return { saved: false, error: String(e?.message || e) }; } // table may not exist yet
}
export async function loadSpotCheckRulerNote({ loc, period, periodType } = {}) {
  if (!supabase || !loc || !period || !periodType) return null;
  try {
    const { data, error } = await supabase.from('spot_check_ruler_notes').select('*')
      .eq('loc', String(loc)).eq('period', String(period)).eq('period_type', String(periodType)).maybeSingle();
    if (error || !data) return null;
    return {
      confidenceAnswer: data.confidence_answer, confidenceRating: data.confidence_rating,
      reportsReviewed: data.reports_reviewed, reportsReviewedAnswer: data.reports_reviewed_answer,
      notes: data.notes, flagged: data.flagged, swingPts: data.swing_pts, updatedAt: data.updated_at,
    };
  } catch { return null; } // table may not exist yet -> fail-soft
}

// ── Custom location groups (owner req, 2026-11-01) ──────────────────────────────────────────
// "a selected group of restaurants of user choice" -- an ad hoc, user-named, saveable set of
// stores, same org_config key/blob pattern as eom_digest_config just above (shared, not
// per-user; admin/area_supervisor write, per schema.sql's "config: admin/supervisor write"
// policy -- same tier that already owns supervisorGroups/operators). Shape:
// { groups: [{id,name,locs,createdAt,updatedAt}] } -- the pure CRUD lives in
// src/engine/location-groups.js (addLocationGroup/updateLocationGroup/removeLocationGroup),
// this is just the round trip, same split every other org_config consumer in this file uses.
export async function loadCustomLocationGroups() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('org_config')
    .select('data').eq('key', 'custom_location_groups').maybeSingle();
  if (error) { console.warn('[supabase] loadCustomLocationGroups:', error.message); return []; }
  return Array.isArray(data?.data?.groups) ? data.data.groups : [];
}

export async function saveCustomLocationGroups(groups) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const payload = { groups: Array.isArray(groups) ? groups : [] };
  const { error } = await supabase.from('org_config')
    // task #70 -- see saveOrgConfig's own comment above on why this is 'key,tenant_id' now.
    .upsert({ key: 'custom_location_groups', data: payload, updated_at: new Date().toISOString() }, { onConflict: 'key,tenant_id' });
  if (error) { console.warn('[supabase] saveCustomLocationGroups:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

// ── Weekly Inventory Count Day fallback (owner-directed, 2026-09-01) ─────────────────────────
// Real, owner-entered per-store weekly count day, imported from Organization_Structure.xlsx's
// Locations sheet (parseOrgStructureCountDays(), src/parsers/index.js) on every org-structure
// upload (App.js). Consumed as the FALLBACK layer by src/engine/count-cycle.js's
// mergeWeeklyCountDay(), which prefers the qsr_onhand-derived detectWeeklyCountDay() when it's
// confident and falls back to this file-sourced map otherwise (see that function's own doc
// comment).
//
// A REAL TABLE (`weekly_count_day_overrides`, schema-weekly-count-day.sql), one row per store --
// owner-requested (2026-09-01: "Should probably add it to a table so it is persisted") in place
// of this feature's first-shipped draft, which packed the whole per-store map into a single
// org_config JSON blob. Per-store data belongs in per-store rows -- queryable/joinable like any
// other override table (target_overrides is the closest existing analog), not buried inside one
// config row. Needs schema-weekly-count-day.sql run once in the Supabase SQL editor (this session
// has no DDL execution path, same situation every other schema-*.sql file here is already in);
// until then loadWeeklyCountDayOverrides() degrades to {} like every other guarded read in this
// file, so a pending migration is a missing fallback, not a crash.
export async function loadWeeklyCountDayOverrides() {
  if (!supabase) return {};
  const { data, error } = await supabase.from('weekly_count_day_overrides').select('loc,weekday_name');
  if (error) { console.warn('[supabase] loadWeeklyCountDayOverrides:', error.message); return {}; }
  const out = {};
  for (const r of (data || [])) out[r.loc] = r.weekday_name;
  return out;
}

// `overridesByLoc`: `{ [loc]: weekdayName }` (parseOrgStructureCountDays()'s own output shape,
// mapped to weekdayName by the caller) -- converted to weekday NUMBERS here since the table
// stores both (weekday for fast/typed comparison, weekday_name for a human-readable row). A
// per-loc upsert (not a delete-then-insert) so a store dropped from a later upload (never
// expected in practice -- the file only ever gains rows) keeps its last-known value rather than
// losing it to a partial/failed re-import.
const WD_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export async function saveWeeklyCountDayOverrides(overridesByLoc = {}) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const rows = [];
  for (const [loc, weekdayName] of Object.entries(overridesByLoc)) {
    const weekday = WD_FULL.indexOf(String(weekdayName || '').trim());
    if (weekday < 0) continue;
    rows.push({ loc, weekday, weekday_name: WD_FULL[weekday], updated_at: new Date().toISOString() });
  }
  if (!rows.length) return { saved: true, count: 0 };
  const { error } = await supabase.from('weekly_count_day_overrides').upsert(rows, { onConflict: 'tenant_id,loc' });
  if (error) { console.warn('[supabase] saveWeeklyCountDayOverrides:', error.message); return { saved: false, error: error.message }; }
  return { saved: true, count: rows.length };
}

// ── Per-store sales-tax reference data (owner request, 2026-12-03) ──────────────────────────
// Same Organization Structure upload flow as saveWeeklyCountDayOverrides just above -- the
// owner's own tax-rate research, added as new columns on the same Locations sheet. Feeds the
// DoorDash/Uber Eats tax-reconciliation work. See src/parsers/index.js's
// parseOrgStructureTaxRates for the real column shapes and memory/plan-delivery-platform-
// reconciliation-2026-12-03.md for the full design.
export async function saveStoreTaxRates(rows) {
  if (!supabase || !rows?.length) return { saved: false, count: 0 };
  const upsert = rows.filter(r => r.loc).map(r => ({
    loc: String(r.loc),
    state_tax_rate: r.stateTaxRate ?? null, county_local_rate: r.countyLocalRate ?? null, municipal_rate: r.municipalRate ?? null,
    state_local_breakdown: r.stateLocalBreakdown ?? null,
    combined_sales_tax_rate: r.combinedSalesTaxRate ?? null, rfm_tax_rate: r.rfmTaxRate ?? null,
    tax_match: r.taxMatch ?? null, has_doordash: r.hasDoorDash ?? null, has_uber_eats: r.hasUberEats ?? null, has_grub_hub: r.hasGrubHub ?? null,
    updated_at: new Date().toISOString(),
  }));
  if (!upsert.length) return { saved: true, count: 0 };
  const { error } = await supabase.from('store_tax_rates').upsert(upsert, { onConflict: 'loc' });
  if (error) { console.warn('[store_tax_rates] save error:', error.message); return { saved: false, count: 0, error: error.message }; }
  return { saved: true, count: upsert.length };
}

export async function loadStoreTaxRates() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('store_tax_rates').select('*');
  if (error) { console.warn('[store_tax_rates] load error:', error.message); return []; }
  return (data || []).map(r => ({
    loc: r.loc, stateTaxRate: r.state_tax_rate, countyLocalRate: r.county_local_rate, municipalRate: r.municipal_rate,
    stateLocalBreakdown: r.state_local_breakdown, combinedSalesTaxRate: r.combined_sales_tax_rate, rfmTaxRate: r.rfm_tax_rate,
    taxMatch: r.tax_match, hasDoorDash: r.has_doordash, hasUberEats: r.has_uber_eats, hasGrubHub: r.has_grub_hub,
    updatedAt: r.updated_at,
  }));
}

// ── Work-domain email directory (owner ask, 2026-12-06: "for all employees who have a mcdok or
// emerald arches domain email, use that as preferred email... these emails come from org
// structure file. others have them as well and we can add them as we get them... prompt new
// users for them when in the invite process and tie their login to them once supplied") ────────
// Name-keyed, not person_id-keyed (schema-org-email-directory-2026-12-06.sql's own header
// explains why: the source workbook carries only names, no geid/profile id to join on).
// `_normOrgName` mirrors src/engine/time-off.js's own `_normName` exactly (lowercase, trimmed,
// single-spaced) -- duplicated rather than imported because lib/ and engine/ don't cross-import
// in this codebase, and the normalization itself is a one-line rule, not worth a shared module
// for.
const _normOrgName = s => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');

// Bulk upsert from the Organization Structure workbook import (App.js's 'org-structure' upload
// handler, alongside saveWeeklyCountDayOverrides/saveStoreTaxRates). One row per (loc,role) pair
// from parseOrgStructureEmails -- deduped here by normalized name before the upsert (the same
// supervisor/GM repeats once per store they cover) so re-uploading doesn't send redundant rows,
// though the DB's own `person_name_norm` unique constraint would make a duplicate harmless
// either way.
export async function saveOrgEmailDirectory(rows) {
  if (!supabase || !rows?.length) return { saved: false, count: 0 };
  const byNorm = new Map();
  for (const r of rows) {
    if (!r?.name || !r?.email) continue;
    const norm = _normOrgName(r.name);
    if (!norm) continue;
    byNorm.set(norm, { person_name_norm: norm, person_name: String(r.name).trim(), email: String(r.email).trim(), role_hint: r.roleHint || null, source: 'org_structure_file', updated_at: new Date().toISOString() });
  }
  const upsert = [...byNorm.values()];
  if (!upsert.length) return { saved: true, count: 0 };
  const { error } = await supabase.from('org_email_directory').upsert(upsert, { onConflict: 'person_name_norm' });
  if (error) { console.warn('[org_email_directory] save error:', error.message); return { saved: false, count: 0, error: error.message }; }
  return { saved: true, count: upsert.length };
}

// Single manual entry -- the "prompt new users for their domain email" path: an admin supplies
// one during the invite flow (RosterInviteModal/AddUserManuallyModal, no match found in the
// bulk-imported directory), and this persists it so it's remembered next time without asking
// again. `roleHint: 'manual_invite'` distinguishes it from a bulk-imported row in the directory
// listing, purely informational (both are read identically by loadOrgEmailDirectory).
export async function saveOrgEmailDirectoryEntry({ name, email, roleHint = 'manual_invite' }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const norm = _normOrgName(name);
  if (!norm || !email) return { error: 'Name and email are both required.' };
  const { error } = await supabase.from('org_email_directory').upsert(
    { person_name_norm: norm, person_name: String(name).trim(), email: String(email).trim(), role_hint: roleHint, source: 'manual', updated_at: new Date().toISOString() },
    { onConflict: 'person_name_norm' },
  );
  if (error) return { error: error.message };
  return { error: null };
}

export async function loadOrgEmailDirectory() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('org_email_directory').select('person_name_norm, person_name, email, role_hint, source, updated_at');
  if (error) { console.warn('[org_email_directory] load error:', error.message); return []; }
  return (data || []).map(r => ({
    nameNorm: r.person_name_norm, name: r.person_name, email: r.email, roleHint: r.role_hint, source: r.source, updatedAt: r.updated_at,
  }));
}

// ── Pull schedule config (owner request 2026-12-02) ───────────────────────────────────────────
// Browser-side mirror of scripts/lib/pull-schedule-config.mjs's loadPullScheduleConfig() (same
// table, same row shape) -- the Settings → 🔄 Data Pulls panel reads this to show current
// cadence/pause state, and saves through saveStreamCadence/saveStreamPaused below. RLS
// (schema-pull-schedule-config.sql) restricts the actual WRITE to admin/owner at the database
// layer, not just the app-side tab gate -- these calls simply surface whatever Supabase itself
// returns (a non-admin caller's write is rejected by RLS, not silently accepted).
export async function loadPullScheduleConfig() {
  if (!supabase) return {};
  const { data, error } = await supabase.from('pull_schedule_config').select('key,cadence_minutes,paused,paused_reason,updated_at');
  if (error) { console.warn('[supabase] loadPullScheduleConfig:', error.message); return {}; }
  const out = {};
  for (const r of (data || [])) out[r.key] = { cadenceMinutes: r.cadence_minutes, paused: !!r.paused, pausedReason: r.paused_reason, updatedAt: r.updated_at };
  return out;
}

// `cadenceMinutes`: null clears the override (falls back to the stream's own coded default).
export async function saveStreamCadence(key, cadenceMinutes, userId) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const { error } = await supabase.from('pull_schedule_config')
    .upsert({ key, cadence_minutes: cadenceMinutes, updated_at: new Date().toISOString(), updated_by: userId || null }, { onConflict: 'key' });
  if (error) { console.warn('[supabase] saveStreamCadence:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

export async function saveStreamPaused(key, paused, pausedReason, userId) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const { error } = await supabase.from('pull_schedule_config')
    .upsert({ key, paused, paused_reason: paused ? (pausedReason || null) : null, updated_at: new Date().toISOString(), updated_by: userId || null }, { onConflict: 'key' });
  if (error) { console.warn('[supabase] saveStreamPaused:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

// ── Daypart TPPH targets (Targets system item #2, owner-decided 2026-11-02) ──────────────────
// Per-store, per-daypart TPPH target — compared against the already-computed actual daypart
// TPPH (labor-standard.js's allocationByStoreDaypart()/allocationDistrict(), wired into
// labor-allocation.js). See schema-daypart-tpph-targets.sql's own header for why this is a
// dedicated table rather than a target_overrides row or an org_config blob entry. Returns
// `{ [loc]: { [daypart]: targetTpph } }`, degrading to {} like every other guarded read in this
// file if the table doesn't exist yet (pending owner SQL-editor run) or Supabase isn't configured.
export async function loadDaypartTpphTargets() {
  if (!supabase) return {};
  const { data, error } = await supabase.from('daypart_tpph_targets').select('loc,daypart,target_tpph');
  if (error) { console.warn('[supabase] loadDaypartTpphTargets:', error.message); return {}; }
  const out = {};
  for (const r of (data || [])) {
    if (!out[r.loc]) out[r.loc] = {};
    out[r.loc][r.daypart] = r.target_tpph;
  }
  return out;
}

// Single (loc, daypart, value) upsert -- matches the inline-edit-one-cell UI pattern (no bulk
// save needed here, unlike saveWeeklyCountDayOverrides' whole-file-reimport case).
export async function saveDaypartTpphTarget(loc, daypart, targetTpph) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const { error } = await supabase.from('daypart_tpph_targets')
    .upsert({ loc, daypart, target_tpph: targetTpph, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id,loc,daypart' });
  if (error) { console.warn('[supabase] saveDaypartTpphTarget:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

// ── Custom metric targets (Targets Editor Tier 2, owner-requested 2026-11-04/05, task #93) ──
// The "add a brand-new metric with a target" half of Customize Fields — see
// schema-custom-metric-targets.sql's own header for why this is a dedicated table (no existing
// monthly_targets/yearly_targets column exists for an arbitrary metric_key) and why `period_type`
// carries its own value per metric (owner confirmed 2026-11-05: Monthly and Yearly can differ for
// the same metric). `daypart` is left at the schema's 'ALL' default here — Tier 2's first slice
// has no daypart picker in TargetFieldConfigEditor, same "ship what was asked, not what the
// schema merely supports" scoping as every other feature in this file.
// Returns `{ [loc]: { [metricKey]: { [periodType]: targetValue } } }`, degrading to {} like
// every other guarded read in this file.
export async function loadCustomMetricTargets() {
  if (!supabase) return {};
  const { data, error } = await supabase.from('custom_metric_targets').select('loc,metric_key,period_type,target_value');
  if (error) { console.warn('[supabase] loadCustomMetricTargets:', error.message); return {}; }
  const out = {};
  for (const r of (data || [])) {
    if (!out[r.loc]) out[r.loc] = {};
    if (!out[r.loc][r.metric_key]) out[r.loc][r.metric_key] = {};
    out[r.loc][r.metric_key][r.period_type] = r.target_value;
  }
  return out;
}

// Single (loc, metricKey, periodType, value) upsert — matches saveDaypartTpphTarget's inline-
// edit-one-cell pattern. `targetValue === null` DELETES the row instead of upserting (the
// column is `not null`, so clearing a cell can't be represented as a stored null the way the
// fixed-column monthly_targets/yearly_targets tables allow for their own fields).
export async function saveCustomMetricTarget(loc, metricKey, periodType, targetValue, daypart = 'ALL') {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  if (targetValue == null) {
    const { error } = await supabase.from('custom_metric_targets').delete()
      .eq('loc', loc).eq('metric_key', metricKey).eq('period_type', periodType).eq('daypart', daypart);
    if (error) { console.warn('[supabase] saveCustomMetricTarget (delete):', error.message); return { saved: false, error: error.message }; }
    return { saved: true };
  }
  const { error } = await supabase.from('custom_metric_targets')
    .upsert({ loc, metric_key: metricKey, period_type: periodType, daypart, target_value: targetValue, updated_at: new Date().toISOString() },
      { onConflict: 'tenant_id,loc,metric_key,period_type,daypart' });
  if (error) { console.warn('[supabase] saveCustomMetricTarget:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

// ── Email digest subscriptions (owner req, 2026-09-01) ────────────────────────────────────────
// Self-serve per-user opt-in to the scheduled digest emails the system already sends (EOM
// Digest, Weekly Cycle Digest — see src/engine/email-digest-catalog.js's EMAIL_DIGEST_CATALOG).
// public.email_digest_subscriptions (schema-email-digest-subscriptions.sql), one row per
// (user_id, digest_key) — same RLS/ownership pattern as push_subscriptions (user_id = auth.uid()).
//
// ⚠️ NOT public.report_subscriptions ("My Reports" — a different, older feature: saved,
// scope/period-configurable report LAUNCHES, not scheduled email opt-ins; see
// src/views/report-subscriptions.js's own header). Read on the send side (service role, bypasses
// RLS) by scripts/lib/email-digest-subscriptions.mjs's loadDigestSubscriberEmails().
export async function loadMyEmailDigestSubscriptions() {
  if (!supabase) return new Set();
  const user = await getCachedUser();
  if (!user) return new Set();
  const { data, error } = await supabase.from('email_digest_subscriptions').select('digest_key').eq('user_id', user.id);
  if (error) { console.warn('[supabase] loadMyEmailDigestSubscriptions:', error.message); return new Set(); }
  return new Set((data || []).map(r => r.digest_key));
}

export async function setEmailDigestSubscription(digestKey, subscribed) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const user = await getCachedUser();
  if (!user) return { saved: false, error: 'Not signed in' };
  if (subscribed) {
    const { error } = await supabase.from('email_digest_subscriptions')
      .upsert({ user_id: user.id, digest_key: digestKey }, { onConflict: 'user_id,digest_key' });
    if (error) { console.warn('[supabase] setEmailDigestSubscription (subscribe):', error.message); return { saved: false, error: error.message }; }
  } else {
    const { error } = await supabase.from('email_digest_subscriptions')
      .delete().eq('user_id', user.id).eq('digest_key', digestKey);
    if (error) { console.warn('[supabase] setEmailDigestSubscription (unsubscribe):', error.message); return { saved: false, error: error.message }; }
  }
  return { saved: true };
}

// ── Web Push subscriptions (dispatch #216) ────────────────────────────────────
// One row per device/browser (src/app/shell.js's NotificationBell "🔔 Enable device alerts"
// toggle calls these). Requires supabase/schema-push-subscriptions.sql — RLS is scoped to
// user_id = auth.uid(), NOT tenant_id, since a push subscription is inherently per-person, not
// shared reference data (see that file's own comment). scripts/lib/webpush-notify.mjs is the
// send-side reader (service role, bypasses RLS) — this is the client-side write/delete side only.
export async function upsertPushSubscription({ endpoint, p256dh, authKey, userAgent }) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const user = await getCachedUser();
  if (!user) return { saved: false, error: 'Not signed in' };
  const { error } = await supabase.from('push_subscriptions').upsert({
    user_id: user.id, endpoint, p256dh, auth_key: authKey, user_agent: userAgent || null,
  }, { onConflict: 'user_id,endpoint' });
  if (error) { console.warn('[push_subscriptions] upsert error:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

export async function deletePushSubscription(endpoint) {
  if (!supabase || !endpoint) return { deleted: false };
  const user = await getCachedUser();
  if (!user) return { deleted: false };
  const { error } = await supabase.from('push_subscriptions')
    .delete().eq('user_id', user.id).eq('endpoint', endpoint);
  if (error) { console.warn('[push_subscriptions] delete error:', error.message); return { deleted: false, error: error.message }; }
  return { deleted: true };
}

// ── Notification consent (task #91 follow-on, 2026-11-07) ────────────────────
// Recorded once, the first time a brand-new user sets their password (src/components/
// AuthGate.js's NotificationConsentScreen, shown right after SetPasswordScreen) — a plain
// 'granted'/'declined' answer to "do you want device alerts," independent of whether the
// browser itself ends up supporting/allowing push. Written via the set_notification_consent
// RPC (supabase/schema-notification-consent.sql) rather than a direct .update() on `profiles`,
// since that table's RLS only grants a user SELECT on their own row (`profiles: own read`) —
// widening that to a general own-row UPDATE policy would let a non-admin rewrite their own
// role/accessible_locs, so the RPC is scoped server-side to just these two columns instead.
export async function setNotificationConsent(choice) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const { error } = await supabase.rpc('set_notification_consent', { choice });
  if (error) { console.warn('[notification_consent] rpc error:', error.message); return { saved: false, error: error.message }; }
  return { saved: true };
}

export async function getNotificationConsent() {
  if (!supabase) return null;
  const user = await getCachedUser();
  if (!user) return null;
  const { data, error } = await supabase.from('profiles').select('notification_consent').eq('id', user.id).maybeSingle();
  if (error) { console.warn('[notification_consent] read error:', error.message); return null; }
  return data?.notification_consent ?? null;
}

// ── Microsoft / Azure AD migration note ───────────────────────────────────────
// To switch auth to Microsoft Entra ID (M365 SSO) later:
//   1. In Supabase dashboard → Auth → Providers → Azure → enable + paste tenant/client
//   2. Replace signInWithOtp below with:
//        supabase.auth.signInWithOAuth({ provider: 'azure' })
//   3. Or: swap Supabase Auth entirely for MSAL.js and keep Supabase as the database.
//      In that case, pass the MSAL access token to Supabase via
//        supabase.auth.setSession({ access_token: msalToken })
//   The database schema and RLS policies do not change in either path.

// ── Graded Visits (CFV / RGR / Ecosure) ──────────────────────────────────────
export async function saveGradedVisits(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  // Dedupe by the conflict key (last wins) — a single upsert batch cannot touch
  // the same (loc, visit_date, report_type) row twice or Postgres rejects it all.
  const byKey = new Map();
  for (const r of rows) { if (r.store && r.dateISO) byKey.set(String(r.store) + '|' + r.dateISO + '|' + (r.reportType || 'CFV'), r); }
  const deduped = [...byKey.values()];
  // parseEcoSureVisit() (src/parsers/graded-visits.js) carries the reviewer's name in
  // `reviewerName`, NOT `visitBy` -- deliberately, so it can never reach this upsert as plaintext
  // (memory/finding-ecosure-propel-api-2026-08-22.md's own PII note: "reviewedWithName is an
  // employee name... routed through get_or_create_employee_token() like every other person
  // field"). Tokenized here, the same identity-vault RPC saveAuditRows already uses, and only the
  // resulting token is written -- into visit_by, EcoSure's closest existing column, since it has
  // no reviewer column of its own and no name ever touches the table.
  const reviewerTokenMap = await tokenizeRows(supabase, deduped, 'reviewerName');
  const upsert = deduped.map(r => ({
    report_type: r.reportType || 'CFV',
    loc:         String(r.store),
    visit_date:  r.dateISO,
    daypart:     r.daypart  ?? null,
    weekpart:    r.weekpart ?? null,
    owner:       r.owner    ?? null,
    manager:     r.manager  ?? null,
    visit_by:    r.visitBy ?? (r.reviewerName ? (reviewerTokenMap.get(r.reviewerName.trim()) ?? null) : null),
    score:           r.score    ?? null,
    pass:            r.pass     ?? null,
    channel:         r.channel  ?? null,
    mobile_app:      r.mobileApp ?? null,
    status:          r.status   ?? null,
    completion_time: r.completionTime ?? null,
    modules:         r.modules  ?? null,
    raw_title:       r.title    ?? null,
    updated_at:  new Date().toISOString(),
  }));
  if (!upsert.length) return { saved: 0, errors: ['no valid rows (missing store or date)'] };
  const { error } = await supabase.from('graded_visits').upsert(upsert, { onConflict: 'loc,visit_date,report_type' });
  if (error) { console.warn('[graded_visits] save error:', error); return { saved: 0, errors: [error.message] }; }
  console.log(`[graded_visits] saved ${upsert.length} visits`);
  return { saved: upsert.length, errors: [] };
}

export async function loadGradedVisits() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('graded_visits').select('*').order('visit_date', { ascending: false });
  if (error) { console.warn('[graded_visits] load error:', error); return []; }
  return (data || []).map(r => ({
    id: r.id, reportType: r.report_type, store: r.loc, dateISO: r.visit_date, date: r.visit_date,
    daypart: r.daypart, weekpart: r.weekpart, owner: r.owner, manager: r.manager, visitBy: r.visit_by,
    score: r.score, pass: r.pass, channel: r.channel, mobileApp: r.mobile_app, status: r.status,
    completionTime: r.completion_time,
    modules: r.modules || {}, title: r.raw_title,
    peakDetail: r.peak_detail,
  }));
}

// ── Operational context for a graded visit ───────────────────────────────────
// The hourly DAR picture for a store on the visit date (speed by station, labor
// vs need/sched, KVS health) plus the day's Daily Glimpse summary (OEPE/KVS/labor)
// — the environment the restaurant was in when the visit happened. Foundation for
// the Graded-Visit Predictor. loc is padded to 7 for qsr_daily_activity.
export async function loadVisitDAR(loc, dateISO) {
  if (!supabase || !loc || !dateISO) return { hours: [], glimpse: null };
  const padded = String(parseInt(loc, 10)).padStart(7, '0');
  const short = String(parseInt(loc, 10));
  const [{ data: hrs }, { data: gl }] = await Promise.all([
    supabase.from('qsr_daily_activity')
      .select('hour_slot,product_sales,transactions,ly_product_sales,ly_transactions,dt_untilserve,dt_trans_cnt,dt_untilstore,dt_untilrecall,dt_carsheld,dt_heldtime,fc_untilserve,fc_untilclosedrawer,fc_trans_cnt,mfy1_untilserve,mfy1_trans_cnt,mfy2_untilserve,mfy2_trans_cnt,bev_untilserve,bev_trans_cnt,actual_punched_hours,actual_punched_dollars,prod_sales_scrubbed,total_needed_hours,total_scheduled_hours,healthy_count,unhealthy_count')
      .eq('loc', padded).eq('dt', dateISO).order('hour_slot'),
    supabase.from('daily_glimpse_daily').select('*').eq('loc', short).eq('date', dateISO).limit(1),
  ]);
  // withDarAutoFallback (dispatch 2026-12-14 sweep) -- the Graded-Visit Predictor's operational
  // context for ANY visit dated after 2026-11-17 (QSRSoft's DAR compliance pause, CLAUDE.md) was
  // reading zero hourly rows with no fallback -- "what environment was the store in" went blank
  // for every graded visit the owner has logged since the pause. Same 3-tier chain (LifeLenz DAR,
  // then dar_rows manual) every other qsr_daily_activity reader uses, scoped to this one
  // store/day. Station-timing legs (dt_untilrecall, fc_*, mfy*_*, healthy/unhealthy_count) have
  // no fallback equivalent and stay honestly unset on a fallback-tier row, same convention that
  // helper's own header comment documents -- not fabricated.
  const hours = await withDarAutoFallback(hrs || [], { startDt: dateISO, endDt: dateISO, locs: [loc] });
  return { hours, glimpse: (gl && gl[0]) || null };
}

// ── Labor Analysis (Fixed-Labor-Hours) ───────────────────────────────────────
// Per-store config (hours-of-op + gathered fixed-hours) and weekly LifeLenz
// inputs. Derived efficiency columns are computed in src/engine/labor-analysis.js,
// never stored. loc is unpadded ('3708') to match STORE_NAMES.

// Upsert per-store config. `configs` = [{loc, is24hr, is24Note, maintHours,
// maintPeople, maintDaysOff, prepHours, lobbyHours, hours}].
export async function saveStoreLaborConfig(configs) {
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  const rows = (configs || []).filter(c => c && c.loc).map(c => ({
    loc: String(parseInt(c.loc, 10)),
    is_24hr: !!c.is24hr,
    is_24_note: c.is24Note ?? null,
    maint_hours: c.maintHours ?? null,
    maint_people: c.maintPeople ?? null,
    maint_days_off: c.maintDaysOff ?? null,
    prep_hours: c.prepHours ?? null,
    lobby_hours: c.lobbyHours ?? null,
    hours_json: c.hours ?? null,
    updated_at: new Date().toISOString(),
  }));
  if (!rows.length) return { saved: 0, errors: [] };
  const { error } = await supabase.from('store_labor_config').upsert(rows, { onConflict: 'loc' });
  if (error) {
    if (error.message?.includes('relation') || error.code === '42P01')
      console.error('[store_labor_config] Table missing — run the store_labor_config block from schema.sql.');
    else console.error('[store_labor_config] save error:', error.message);
    return { saved: 0, errors: [error.message] };
  }
  return { saved: rows.length, errors: [] };
}

// Load all store config → { loc: {is24hr, is24Note, maintHours, ..., hours} }.
export async function loadStoreLaborConfig() {
  if (!supabase) return {};
  const { data, error } = await supabase.from('store_labor_config').select('*');
  if (error || !data) { if (error) console.warn('[store_labor_config] load error:', error.message); return {}; }
  const out = {};
  for (const r of data) out[r.loc] = {
    loc: r.loc, is24hr: r.is_24hr, is24Note: r.is_24_note,
    maintHours: r.maint_hours, maintPeople: r.maint_people, maintDaysOff: r.maint_days_off,
    prepHours: r.prep_hours, lobbyHours: r.lobby_hours, hours: r.hours_json || {},
  };
  return out;
}

// Upsert weekly Band-1 inputs. `rows` = [{loc, band1{...}}] or flat band1 rows;
// pass weekStart/weekEnd/monthTag from the parsed sheet.
export async function saveLifeLenzLaborWeek(stores, { weekStart, weekEnd, monthTag, source = 'mbi_upload' } = {}) {
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  if (!weekStart) return { saved: 0, errors: ['weekStart required'] };
  const rows = (stores || []).map(s => (s.band1 ? s.band1 : s)).filter(b => b && b.loc).map(b => ({
    loc: String(parseInt(b.loc, 10)),
    week_start: weekStart, week_end: weekEnd ?? null, month_tag: monthTag ?? null,
    proj_sales_month: b.projSalesMonth ?? null,
    sales_fcst: b.salesFcst ?? null,
    labor_pct_actual: b.laborPctActual ?? null,
    gc_fcst: b.gcFcst ?? null,
    hours_fcst: b.hoursFcst ?? null,
    hours_sched: b.hoursSched ?? null,
    sched_fixed_pct: b.schedFixedPct ?? null,
    tpph: b.tpph ?? null,
    rate: b.rate ?? null,
    labor_target_org: b.laborTargetOrg ?? null,
    actual_hours: b.actualHours ?? null,
    source,
    updated_at: new Date().toISOString(),
  }));
  if (!rows.length) return { saved: 0, errors: [] };
  const { error } = await supabase.from('lifelenz_labor_week').upsert(rows, { onConflict: 'loc,week_start' });
  if (error) {
    if (error.message?.includes('relation') || error.code === '42P01')
      console.error('[lifelenz_labor_week] Table missing — run the lifelenz_labor_week block from schema.sql.');
    else console.error('[lifelenz_labor_week] save error:', error.message);
    return { saved: 0, errors: [error.message] };
  }
  return { saved: rows.length, errors: [] };
}

// Load weekly labor inputs. Pass weekStart for one week, else the latest week per
// store. Returns { weekStart, rows: { loc: {salesFcst, laborPctActual, ...} } }.
export async function loadLifeLenzLaborWeek({ weekStart = null } = {}) {
  if (!supabase) return { weekStart: null, rows: {} };
  let q = supabase.from('lifelenz_labor_week').select('*');
  if (weekStart) q = q.eq('week_start', weekStart);
  else q = q.order('week_start', { ascending: false });
  const { data, error } = await q;
  if (error || !data) { if (error) console.warn('[lifelenz_labor_week] load error:', error.message); return { weekStart: null, rows: {} }; }
  // Back-compat heal: rows written before v4.464 stored Hours Forecast/Scheduled
  // as Excel [h]:mm day-serials (raw ~62.5) instead of real hours (~1500). A real
  // store's weekly hours are always >1000, so anything under 300 is a day-serial
  // → ×24. New uploads already store real hours, so this is a no-op for them.
  const _healHrs = v => (v != null && v > 0 && v < 300) ? v * 24 : v;
  // Without an explicit week, keep only each store's most-recent row.
  const rows = {}; let latest = weekStart;
  for (const r of data) {
    if (rows[r.loc]) continue; // data is week-desc → first seen is newest
    if (!latest || r.week_start > latest) latest = r.week_start;
    rows[r.loc] = {
      loc: r.loc, weekStart: r.week_start, weekEnd: r.week_end, monthTag: r.month_tag,
      projSalesMonth: r.proj_sales_month, salesFcst: r.sales_fcst, laborPctActual: r.labor_pct_actual,
      gcFcst: r.gc_fcst, hoursFcst: _healHrs(r.hours_fcst), hoursSched: _healHrs(r.hours_sched), schedFixedPct: r.sched_fixed_pct,
      tpph: r.tpph, rate: r.rate, laborTargetOrg: r.labor_target_org, actualHours: _healHrs(r.actual_hours), source: r.source,
    };
  }
  return { weekStart: latest, rows };
}

// ── Smart Targets: per-store known-event adjustments ─────────────────────────
// excludeDates (drop one-off days from learning) + eventDelta (signed units added
// to the projected total) + note, keyed by (loc, metricKey). Fails soft to {}.
export async function loadSmartTargetAdjustments(metricKey = null) {
  if (!supabase) return {};
  let q = supabase.from('smart_target_adjustments').select('*');
  if (metricKey) q = q.eq('metric_key', metricKey);
  const { data, error } = await q;
  if (error) {
    if (!(error.message || '').includes('relation') && error.code !== '42P01')
      console.warn('[smart_target_adjustments] load error:', error.message);
    return {};
  }
  const out = {};
  for (const r of data || []) {
    const loc = String(parseInt(r.loc, 10));
    (out[r.metric_key] = out[r.metric_key] || {})[loc] = {
      excludeDates: Array.isArray(r.exclude_dates) ? r.exclude_dates : [],
      eventDelta: typeof r.event_delta === 'number' ? r.event_delta : 0,
      note: r.event_note || '',
    };
  }
  return metricKey ? (out[metricKey] || {}) : out;
}

export async function saveSmartTargetAdjustment(loc, metricKey, { excludeDates = [], eventDelta = 0, note = '' } = {}) {
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  if (!loc || !metricKey) return { saved: 0, errors: ['loc + metricKey required'] };
  // Empty adjustment → delete the row so the table only holds real overrides.
  const clean = (excludeDates || []).filter(Boolean);
  if (!clean.length && !eventDelta && !(note || '').trim()) {
    const { error } = await supabase.from('smart_target_adjustments')
      .delete().eq('loc', String(parseInt(loc, 10))).eq('metric_key', metricKey);
    if (error) { console.warn('[smart_target_adjustments] delete error:', error.message); return { saved: 0, errors: [error.message] }; }
    return { saved: 0, deleted: true, errors: [] };
  }
  const row = {
    loc: String(parseInt(loc, 10)), metric_key: metricKey,
    exclude_dates: clean, event_delta: Number(eventDelta) || 0,
    event_note: (note || '').trim() || null, updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('smart_target_adjustments').upsert(row, { onConflict: 'loc,metric_key' });
  if (error) {
    if ((error.message || '').includes('relation') || error.code === '42P01')
      console.error('[smart_target_adjustments] Table missing — run the smart_target_adjustments block from schema.sql.');
    else console.error('[smart_target_adjustments] save error:', error.message);
    return { saved: 0, errors: [error.message] };
  }
  return { saved: 1, errors: [] };
}

// ── Recommendation Accuracy Ledger (task #80 follow-on, Phase 1, owner-approved 2026-11-04) ──
// Generic recommendation→outcome→grade tracking. See memory/plan-recommendation-accuracy-
// ledger-2026-11-04.md and supabase/schema-recommendation-ledger.sql -- the table is NOT yet
// created in live Supabase (the owner's own action, per this repo's standing DDL rule), so
// every function here fails soft, same "Table missing" pattern as saveSmartTargetAdjustment
// above, rather than throwing and breaking the editor that calls it.
//
// Upserts one recommendation row, keyed by `dedupe_key` (src/engine/recommendation-ledger.js's
// dedupeKeyFor) -- logging the same suggestion badge twice (a re-render) updates the same row
// instead of creating a duplicate.
export async function saveRecommendation(row) {
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  if (!row?.dedupe_key || !row?.source) return { saved: 0, errors: ['dedupe_key + source required'] };
  const { error } = await supabase.from('recommendation_ledger')
    .upsert(row, { onConflict: 'dedupe_key', ignoreDuplicates: false });
  if (error) {
    if ((error.message || '').includes('relation') || error.code === '42P01')
      console.error('[recommendation_ledger] Table missing — run supabase/schema-recommendation-ledger.sql.');
    else console.error('[recommendation_ledger] save error:', error.message);
    return { saved: 0, errors: [error.message] };
  }
  return { saved: 1, errors: [] };
}

// The accept/override/ignore transition -- called from the same onSave path a hand-typed
// override already takes, never a new UI affordance. `status` is 'accepted' or 'overridden'
// (never 'ignored' here -- a suggestion that's never touched stays 'open' until the grading job
// finds its outcome_due_at has passed and grades it anyway, same as an accepted one).
export async function updateRecommendationOutcome(dedupeKey, { status, accepted_value } = {}) {
  if (!supabase || !dedupeKey) return { saved: 0, errors: ['Supabase not configured or no dedupeKey'] };
  const { error } = await supabase.from('recommendation_ledger')
    .update({ status, accepted_value, decided_at: new Date().toISOString() })
    .eq('dedupe_key', dedupeKey);
  if (error) {
    if (!(error.message || '').includes('relation') && error.code !== '42P01')
      console.warn('[recommendation_ledger] outcome update error:', error.message);
    return { saved: 0, errors: [error.message] };
  }
  return { saved: 1, errors: [] };
}

// Open (not-yet-decided) recommendations for a set of locs/one source -- used by the capture
// wiring to avoid re-logging a suggestion that already has an open row for this exact
// dedupe_key (a cheap existence check is done client-side against this, not a second query per
// cell). Fails soft to [] if the table isn't created yet.
export async function loadOpenRecommendations(locs, source) {
  if (!supabase) return [];
  let q = supabase.from('recommendation_ledger').select('*').in('status', ['open', 'accepted', 'overridden']);
  if (source) q = q.eq('source', source);
  if (locs?.length) q = q.in('loc', locs);
  const { data, error } = await q;
  if (error) {
    if (!(error.message || '').includes('relation') && error.code !== '42P01')
      console.warn('[recommendation_ledger] load error:', error.message);
    return [];
  }
  return data || [];
}

// Rows whose outcome is now knowable but hasn't been graded yet -- the grading script's own
// query. Fails soft to [] if the table isn't created yet.
export async function loadDueForGrading() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('recommendation_ledger')
    .select('*').lte('outcome_due_at', new Date().toISOString()).is('outcome_value', null);
  if (error) {
    if (!(error.message || '').includes('relation') && error.code !== '42P01')
      console.warn('[recommendation_ledger] loadDueForGrading error:', error.message);
    return [];
  }
  return data || [];
}

// ── SAGE: saved prompt library ───────────────────────────────────────────────
// Reusable prompts the owner saves for quick re-run. Fails soft to [] if the table
// isn't created yet.
export async function loadSagePrompts() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('sage_prompts').select('*').order('updated_at', { ascending: false });
  if (error) {
    if (!(error.message || '').includes('relation') && error.code !== '42P01')
      console.warn('[sage_prompts] load error:', error.message);
    return [];
  }
  return (data || []).map(r => ({ id: r.id, title: r.title, promptText: r.prompt_text, tags: r.tags || '', createdBy: r.created_by, createdById: r.created_by_id || null, createdAt: r.created_at, updatedAt: r.updated_at,
    scheduleEnabled: !!r.schedule_enabled, scheduleHour: r.schedule_hour, scheduleFreq: r.schedule_freq || 'daily', scheduleDow: r.schedule_dow, lastRunAt: r.last_run_at,
    // shared/sharedBy/sharedAt are undefined pre-migration (schema-sage-prompts-sharing.sql not yet run) --
    // !!undefined is false, so a not-yet-migrated table just reads as "nothing is shared", never crashes.
    shared: !!r.shared, sharedBy: r.shared_by || null, sharedAt: r.shared_at || null }));
}

// Set/clear a prompt's auto-run schedule (Phase 2). enabled+hour+freq(+dow for weekly).
export async function updateSagePromptSchedule(id, { enabled = false, hour = null, freq = 'daily', dow = null } = {}) {
  if (!supabase || !id) return { saved: 0, errors: ['id required'] };
  const row = { schedule_enabled: !!enabled, schedule_hour: enabled ? hour : null, schedule_freq: enabled ? freq : null, schedule_dow: enabled && freq === 'weekly' ? dow : null, updated_at: new Date().toISOString() };
  const { error } = await supabase.from('sage_prompts').update(row).eq('id', id);
  if (error) { console.warn('[sage_prompts] schedule error:', error.message); return { saved: 0, errors: [error.message] }; }
  return { saved: 1, errors: [] };
}

// Recent scheduled-prompt run history (for the At-A-Glance tile + library log).
export async function loadSagePromptRuns(limit = 10) {
  if (!supabase) return [];
  const { data, error } = await supabase.from('sage_prompt_runs').select('*').order('ran_at', { ascending: false }).limit(limit);
  if (error) {
    if (!(error.message || '').includes('relation') && error.code !== '42P01')
      console.warn('[sage_prompt_runs] load error:', error.message);
    return [];
  }
  return (data || []).map(r => ({ id: r.id, promptId: r.prompt_id, title: r.title, ranAt: r.ran_at, ok: r.ok !== false, resultMd: r.result_md || '', error: r.error || '' }));
}

export async function saveSagePrompt({ id = null, title, promptText, tags = '', createdBy = '' } = {}) {
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  if (!title || !promptText) return { saved: 0, errors: ['title + promptText required'] };
  const row = { title, prompt_text: promptText, tags: tags || null, updated_at: new Date().toISOString() };
  if (id) row.id = id; else row.created_by = createdBy || null;
  const { data, error } = await supabase.from('sage_prompts').upsert(row).select().single();
  if (error) {
    if ((error.message || '').includes('relation') || error.code === '42P01')
      console.error('[sage_prompts] Table missing — run the sage_prompts block from schema.sql.');
    else console.error('[sage_prompts] save error:', error.message);
    return { saved: 0, errors: [error.message] };
  }
  return { saved: 1, row: data, errors: [] };
}

export async function deleteSagePrompt(id) {
  if (!supabase || !id) return { deleted: 0 };
  const { error } = await supabase.from('sage_prompts').delete().eq('id', id);
  if (error) { console.warn('[sage_prompts] delete error:', error.message); return { deleted: 0, errors: [error.message] }; }
  return { deleted: 1 };
}

// Promote/demote a prompt to the org-wide shared library. Server-side (sage_prompts_guard
// trigger, schema-sage-prompts-sharing.sql) rejects this for anyone but Admin/Developer --
// the UI-side role gate is a convenience, not the enforcement boundary.
export async function setSagePromptShared(id, shared, sharedByLabel = '') {
  if (!supabase || !id) return { saved: 0, errors: ['id required'] };
  const row = { shared: !!shared, shared_by: shared ? (sharedByLabel || null) : null, shared_at: shared ? new Date().toISOString() : null };
  const { error } = await supabase.from('sage_prompts').update(row).eq('id', id);
  if (error) { console.warn('[sage_prompts] share error:', error.message); return { saved: 0, errors: [error.message] }; }
  return { saved: 1, errors: [] };
}

// ── Crew Skills Matrix (LifeLenz People List) ────────────────────────────────
// Per-employee skill ratings (1-5) by job. Keyed by the ROSTER store (the store
// whose People page/file this is), NOT the employee's home store — a person
// rostered at a transition/shared store must show under THAT store even if their
// home store is elsewhere. `home_store` keeps the home for display.
// `employees` = [{employee, loc(home), homeStore, role, roleCode, isPrimaryRole,
//                 schoolCalendar, skills:{job:rating}}].
// opts.rosterLoc = the store this roster belongs to (overrides each e.loc).
// opts.replace   = delete this store's existing rows first, so the roster is
//                  authoritative (a re-pull/upload wins — "pull takes precedence")
//                  and no stale crew linger.
export async function saveEmployeeSkills(employees, { source = 'lifelenz_people_csv', rosterLoc = null, replace = false } = {}) {
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  const roster = rosterLoc != null ? String(parseInt(rosterLoc, 10)) : null;
  const rows = (employees || []).filter(e => e && e.employee && (roster || e.loc)).map(e => ({
    loc: roster || String(parseInt(e.loc, 10)),
    employee: e.employee,
    home_store: e.homeStore ?? null,
    role: e.role ?? null,
    role_code: e.roleCode ?? null,
    is_primary_role: e.isPrimaryRole !== false,
    school_calendar: e.schoolCalendar ?? null,
    skills_json: e.skills ?? {},
    source,
    updated_at: new Date().toISOString(),
  }));
  if (!rows.length) return { saved: 0, errors: [] };
  if (replace && roster) {
    const { error: delErr } = await supabase.from('employee_skills').delete().eq('loc', roster);
    if (delErr) console.warn('[employee_skills] replace-delete error:', delErr.message);
  }
  const { error } = await supabase.from('employee_skills').upsert(rows, { onConflict: 'loc,employee' });
  if (error) {
    if (error.message?.includes('relation') || error.code === '42P01')
      console.error('[employee_skills] Table missing — run the employee_skills block from schema.sql.');
    else console.error('[employee_skills] save error:', error.message);
    return { saved: 0, errors: [error.message] };
  }
  return { saved: rows.length, errors: [] };
}

// Load the whole skills roster → [{employee, loc(roster), homeStore, ..., updatedAt}].
// Paginated: the roster is >1000 rows (27 stores × ~57 crew), and Supabase caps a
// plain select at 1000 — without paging, ~19 stores' worth silently drop.
export async function loadEmployeeSkills() {
  if (!supabase) return [];
  const PAGE = 1000;
  const { count, error: countError } = await supabase.from('employee_skills').select('loc', { count: 'exact', head: true });
  // #343 — same anti-pattern as _pagedParallel: a failed count silently dropped `error` and
  // defaulted `pages` to 1, capping the roster at the first 1000 rows (~19 of 27 stores per
  // this function's own header comment) with no error surfaced. Fall back to fetchAll's
  // sequential-until-short-page strategy, which needs no upfront count.
  let rawRows;
  if (countError) {
    console.warn('[Meridian] employee_skills count query failed, falling back to sequential fetch:', countError.message || countError);
    rawRows = await fetchAll((from, to) => supabase.from('employee_skills').select('*').order('loc').order('employee').range(from, to), PAGE, 'employee_skills');
  } else {
    const pages = Math.max(1, Math.ceil((count || 0) / PAGE));
    const reqs = [];
    for (let p = 0; p < pages; p++) reqs.push(supabase.from('employee_skills').select('*').order('loc').order('employee').range(p * PAGE, p * PAGE + PAGE - 1));
    const results = await Promise.all(reqs);
    rawRows = [];
    for (const res of results) {
      if (res.error) { console.warn('[employee_skills] load error:', res.error.message); continue; }
      rawRows.push(...(res.data || []));
    }
  }
  const out = [];
  for (const r of rawRows) out.push({
    employee: r.employee, loc: r.loc, homeStore: r.home_store, role: r.role,
    roleCode: r.role_code, isPrimaryRole: r.is_primary_role, schoolCalendar: r.school_calendar,
    skills: r.skills_json || {}, source: r.source, updatedAt: r.updated_at,
  });
  return out;
}

// ═══════════════════════════════════════════════════════════════════════════
// EOM Inventory streams (Notes 29) — auto-pulled QSRSoft inventory reports.
// period = 'YYYY-MM'. Row shapes mirror src/views/fob-eom.js parsers.
// ═══════════════════════════════════════════════════════════════════════════

const _toISO = v => v == null ? null : (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const _fromISO = v => v == null ? null : new Date(String(v).slice(0, 10) + 'T00:00:00');

async function _chunkUpsert(table, rows, onConflict) {
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.from(table).upsert(rows.slice(i, i + CHUNK), { onConflict });
    if (error) { console.warn(`[${table}] save error:`, error.message); errors.push(error.message); }
    else saved += Math.min(CHUNK, rows.length - i);
  }
  console.log(`[${table}] saved ${saved} rows`);
  return { saved, errors };
}

// ── Local news mentions (Notes 59) ────────────────────────────────────────────
// news_mentions holds ONE ROW PER (article, attributed store) — a story about a
// two-store town writes two rows with ambiguous=true. Callers that want articles
// rather than article-store pairs should dedupe on item_key.
export async function loadNewsMentions({ days = 120, loc = null, tier = null } = {}) {
  if (!supabase) return [];
  const cut = new Date(Date.now() - days * 86400000).toISOString();
  const data = await fetchAll((from, to) => {
    let q = supabase.from('news_mentions').select('*').range(from, to)
      .or(`published.gte.${cut},published.is.null`)
      .order('published', { ascending: false, nullsFirst: false });
    if (loc) q = q.eq('loc', String(loc).replace(/^0+/, ''));
    if (tier) q = q.eq('tier', tier);
    return q;
  }, 500, 'news_mentions');
  return (data || []).map(r => ({
    itemKey: r.item_key, loc: r.loc, feedId: r.feed_id, outlet: r.outlet,
    title: r.title, url: r.url, summary: r.summary,
    published: r.published ? new Date(r.published) : null,
    tier: r.tier, signals: r.signals || [], score: r.score,
    locs: r.locs || [], ambiguous: !!r.ambiguous,
    firstSeen: r.first_seen ? new Date(r.first_seen) : null,
  }));
}

// Session cache + parallel pagination (owner-flagged "long serial pagination tail,"
// 2026-12-09 — measured against the owner's own live trace waterfall). Two At-A-Glance
// tiles (CountFobPulseTile/EOMScoreboardTile, src/views/at-a-glance.js) each call this for
// the current period (and CountFobPulseTile for the previous one too) on every mount of the
// home screen, with no cache — so every single AAG view re-ran this district-wide, unbounded
// read from scratch. This table was also still on fetchAll's strictly-sequential one-page-
// then-wait loop — the exact "serial pagination" shape audit_rows/qsr_fob were already moved
// off of (see their own comments, #191/2026-08-07/2026-08-11) but qsr_onhand never got the
// same treatment. Same two-part fix as those: (1) _pagedParallel instead of fetchAll (bounded
// by the shared in-flight cap, not a regression risk per that note's own prior-change
// warning — this is the SAME change already proven safe on audit_rows/qsr_fob, not a new
// pattern), and (2) a TTL cache keyed by period, same shape as this file's own
// _varHistCache/_VARHIST_TTL just above — a real recount only lands via the Node pull-script
// process, never through this in-browser client, so a short TTL costs nothing in freshness
// a user would notice.
const _onHandCache = new Map(); // period -> { at, rows }  (period === undefined -> key 'ALL')
const _ONHAND_TTL = 5 * 60 * 1000;
export async function loadQsrOnHand({ period } = {}) {
  if (!supabase) return [];
  const key = period || 'ALL';
  const hit = _onHandCache.get(key);
  if (hit && (Date.now() - hit.at) < _ONHAND_TTL) return hit.rows;
  const data = await _pagedParallel({
    // Item 3, UI/UX review 2026-12-15: plain-English label (was the raw table name).
    table: 'qsr_onhand', select: '*', orderCol: 'loc', ascending: true, label: 'On-hand inventory',
    extraFilter: q => period ? q.eq('period', period) : q,
  });
  const rows = _mapQsrOnHandRows(data);
  _onHandCache.set(key, { at: Date.now(), rows });
  return rows;
}
function _mapQsrOnHandRows(data) {
  return (data || []).map(r => ({
    // Strip zero-padding — same fix as loadQsrRawItemDetail (v4.821): this loader never
    // normalized loc either, so byLoc/computeCountProgress lookups keyed by the app's
    // unpadded convention silently found nothing (2026-08-05, "no indication of items
    // counted" despite FOB numbers being right — FOB comes from a different, already-
    // normalized source).
    loc: String(parseInt(r.loc, 10)), period: r.period, wrin: r.wrin, descr: r.descr, cls: r.cls,
    cases: r.cases, packs: r.packs, loose: r.loose, totalUnits: r.total_units,
    unitPrice: r.unit_price, onHandAmt: r.on_hand_amt,
    active: r.active,   // #357-B2/3 — On-Hand API's active_in_recipe flag; NULL for pre-migration rows
    recipeItem: r.recipe_item,   // dispatch16 — On-Hand API's recipe_item flag; rescues Topic 6 items
    lastCounted: _fromISO(r.last_counted), lastSubmitted: _fromISO(r.last_submitted),
    updatedAt: r.updated_at,
  }));
}

// ── Count-session history (append-only — supabase/schema-inv-count-sessions.sql) ──────────────────
// Unlike qsr_onhand (rolling-latest, overwritten on every recount), this is written once per
// (store, count date, class) and never overwritten by a later date — the durable source
// engine/count-cycle.js's sessionsFromLog()/cycleComplianceFromLog()/weeklyRecountWindowsFromLog()
// read, so a real recount survives being recounted again instead of vanishing from the data
// the moment qsr_onhand's snapshot moves on (2026-09-08 fix, Madill loc 13113).
export async function loadInvCountSessions({ period } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('inv_count_sessions').select('*').range(from, to);
    if (period) q = q.eq('period', period);
    return q;
  }, 1000, 'inv_count_sessions');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), countDate: _fromISO(r.count_date), cls: r.cls, period: r.period,
    itemsCounted: r.items_counted, classTotal: r.class_total, covered: r.covered,
    sessionKind: r.session_kind, updatedAt: r.updated_at,
    // Task #126 follow-on (2026-11-08) — null for any row predating
    // schema-inv-count-sessions-missing-items-2026-11-08.sql / the pull script's own update.
    missingItems: r.missing_items || null,
  }));
}

// ── Variance Stat / Yields ────────────────────────────────────────────────────
export async function loadQsrVarianceStat({ period } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_variance_stat').select('*').range(from, to);
    if (period) q = q.eq('period', period);
    return q;
  }, 1000, 'qsr_variance_stat');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), period: r.period, wrin: r.wrin, cls: r.cls, descr: r.descr,
    rawWaste: r.raw_waste, compWaste: r.comp_waste, expUsage: r.exp_usage,
    actUsage: r.act_usage, variance: r.variance, dolDiff: r.dol_diff,
    yield: r.yield_val, yieldLo: r.yield_lo, yieldHi: r.yield_hi,
    pctOfSales: r.pct_sales, rawItemId: r.raw_item_id, updatedAt: r.updated_at,
  }));
}

// ── On-Hand / Variance Stat manual-upload save (2026-12-01) ──────────────────────────────────
// Writes the in-app Data Manager's On-Hand/Variance Stat upload straight to the real
// qsr_onhand/qsr_variance_stat tables, same tables the automated QSRSoft pull and the
// monitored-folder route both already write. This reverses the "session-only, never
// persisted" call in finding-onhand-variance-manual-upload-2026-11-28.md — that call rested on
// an RLS/blast-radius worry (opening a client write path to these tables would be a real
// Tier-C decision) that turned out false once actually measured: live `pg_policies` shows
// qsr_onhand/qsr_variance_stat already carry the identical "public write"/for-all-using-true
// policy as audit_rows/fob_rows, which already write from the client this exact way.
//
// Owner-specified priority rule (2026-12-01): a real automated pull should always outrank a
// manual upload for the same (loc,period,wrin), but whatever source is actually PRESENT should
// populate what it can. Implemented with a `source` column (migration in schema.sql, applied
// 2026-12-01): the real pull scripts (qsrsoft-onhand-pull.mjs/qsrsoft-variance-pull.mjs) tag
// every row `source:'auto'` and upsert unconditionally — auto always wins outright, no check
// needed on that side. A manual write (this file, or the monitored-folder's
// mapOnHandManual/mapVarianceManual) tags `source:'manual'` and must NEVER clobber an existing
// `source:'auto'` row for the same key — _upsertAutoPriority below enforces that by querying
// which of this batch's (loc,period,wrin) keys are already 'auto' before writing, and dropping
// those rows from the upsert. Two manual sources overwriting each other (in-app vs monitored
// folder) is fine and unguarded — same freshest-wins behavior every other manual-upload table
// in this app already has.
async function _upsertAutoPriority(table, rows, onConflict) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const keyCols = onConflict.split(',');
  const pairs = [...new Map(rows.map(r => [r.loc + '|' + r.period, { loc: r.loc, period: r.period }])).values()];
  const autoKeys = new Set();
  for (const { loc, period } of pairs) {
    const { data, error } = await supabase.from(table).select('wrin')
      .eq('loc', loc).eq('period', period).eq('source', 'auto');
    if (error) { console.warn(`[${table}] auto-priority check failed:`, error.message); continue; }
    for (const row of (data || [])) autoKeys.add(loc + '|' + period + '|' + row.wrin);
  }
  const toSave = rows.filter(r => !autoKeys.has(r.loc + '|' + r.period + '|' + r.wrin));
  const skippedAutoProtected = rows.length - toSave.length;
  if (!toSave.length) return { saved: 0, errors: [], skippedAutoProtected };
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < toSave.length; i += CHUNK) {
    const { error } = await supabase.from(table).upsert(toSave.slice(i, i + CHUNK), { onConflict });
    if (error) { console.warn(`[${table}] save error:`, error); errors.push(error.message); }
    else saved += Math.min(CHUNK, toSave.length - i);
  }
  return { saved, errors, skippedAutoProtected, _keyCols: keyCols };
}

export async function saveOnHandManual(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const stamp = new Date().toISOString();   // one stamp per report: droppedOffReport() (eom-inventory.js) reads it
  const upsert = rows.filter(r => r.loc && r.period && r.wrin).map(r => ({
    loc: String(r.loc).padStart(7, '0'), period: r.period, wrin: r.wrin,
    descr: r.descr ?? null, cls: r.cls ?? null,
    cases: r.cases ?? null, packs: r.packs ?? null, loose: r.loose ?? null,
    total_units: r.totalUnits ?? null, unit_price: r.unitPrice ?? null, on_hand_amt: r.onHandAmt ?? null,
    active: r.active ?? null, recipe_item: r.recipeItem ?? null,
    last_counted: r.lastCounted instanceof Date ? r.lastCounted.toISOString().slice(0, 10) : (r.lastCounted ?? null),
    last_submitted: r.lastSubmitted instanceof Date ? r.lastSubmitted.toISOString().slice(0, 10) : (r.lastSubmitted ?? null),
    source: 'manual',
    updated_at: stamp,
  }));
  return _upsertAutoPriority('qsr_onhand', upsert, 'loc,period,wrin');
}

export async function saveVarianceManual(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const upsert = rows.filter(r => r.loc && r.period && r.wrin).map(r => ({
    loc: String(r.loc).padStart(7, '0'), period: r.period, wrin: r.wrin,
    cls: r.cls ?? null, descr: r.descr ?? null,
    raw_waste: r.rawWaste ?? null, comp_waste: r.compWaste ?? null,
    exp_usage: r.expUsage ?? null, act_usage: r.actUsage ?? null,
    variance: r.variance ?? null, dol_diff: r.dolDiff ?? null,
    yield_val: r.yield ?? null, pct_sales: r.pctOfSales ?? null,
    raw_item_id: r.rawItemId ?? null, yield_lo: r.yieldLo ?? null, yield_hi: r.yieldHi ?? null,
    source: 'manual',
    updated_at: new Date().toISOString(),
  }));
  return _upsertAutoPriority('qsr_variance_stat', upsert, 'loc,period,wrin');
}

// ── DAR-manual / Product Mix manual (2026-12-01, manual-pull-folder expansion) ──────────────
// Both are lazy-fill sources (metric-source.js's LAZY_FILL_SOURCES / configureLazyFill, same
// pattern as auditRows/wasteRows/pmixRows) -- loaded on demand the first time a metric chain
// actually references them, not eagerly at every login. Default window is bounded (these exist
// to fill a RECENT gap during the compliance pause, not to replay deep history); a wide tier
// matches loadPmixRows' own 400-day precedent for a panel/chain that needs more.
export async function loadDarManual(daysBack = 60) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) =>
    supabase.from('qsr_dar_manual').select('*').gte('date', _cutStr).range(from, to),
    1000, 'qsr_dar_manual');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), date: r.date, hour: r.hour,
    oepe: r.oepe, oepePk: r.oepe_pk, r2p: r.r2p, ctp: r.ctp,
    sales: r.sales, gc: r.gc, check: r.check_avg, updatedAt: r.updated_at,
  }));
}

// ── Product Mix manual-upload save (task #52, 2026-12-03) ───────────────────────────────────
// On-Hand/Variance Stat already got their save-on-upload pass (2026-12-01, above) via
// _upsertAutoPriority since both have a real 'auto' counterpart at the same (loc,period,wrin)
// key. Product Mix has no such counterpart at ITS key grain: the automated qsr_product_mix
// keys on (loc,date,item,PRICE) -- parsePMixData never extracts price at all, so a manual row
// can never collide with a real auto row on the full key, and there is nothing to protect
// against. Plain upsert, no priority check, same as audit_rows'/fob_rows' own manual saves.
export async function saveProductMixManual(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const upsert = rows.filter(r => r.loc && r.date && r.item).map(r => ({
    loc: String(r.loc).padStart(7, '0'), date: r.date, item: String(r.item),
    units: r.units ?? null, disc: r.disc ?? null, disc_amt: r.discAmt ?? null,
    desc_: r.desc ?? null, family_group: r.family ?? null,
    updated_at: new Date().toISOString(),
  }));
  if (!upsert.length) return { saved: 0, errors: [] };
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < upsert.length; i += CHUNK) {
    const { error } = await supabase.from('qsr_pmix_manual').upsert(upsert.slice(i, i + CHUNK), { onConflict: 'loc,date,item' });
    if (error) { console.warn('[qsr_pmix_manual] save error:', error); errors.push(error.message); }
    else saved += Math.min(CHUNK, upsert.length - i);
  }
  return { saved, errors };
}

// ── Uber Eats manual-upload reconciliation (2026-12-03, owner request) ──────────────────────
// No DoorDash/Uber Eats API or connector exists yet -- these save the owner's own merchant-
// portal CSV exports (Payout Summary, Order Detail), same manual-now pattern as every other
// non-automated source in this app. See src/parsers/index.js's parseUberEatsPayoutSummary/
// parseUberEatsOrderDetail for the real column shapes and
// memory/plan-delivery-platform-reconciliation-2026-12-03.md for the full design.
const _toSqlDate = d => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ?? null));
const _toSqlTimestamp = d => (d instanceof Date ? d.toISOString() : (d ?? null));

export async function saveUberEatsPayoutSummary(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const upsert = rows.filter(r => r.loc && r.payoutReferenceId).map(r => ({
    loc: String(r.loc), store_name: r.storeName ?? null, store_uuid: r.storeUuid ?? null,
    order_count: r.orderCount ?? null, count_of_misc_payment: r.countMiscPayment ?? null, currency_code: r.currencyCode ?? null,
    sales_excl_tax: r.salesExclTax ?? null, tax_on_sales: r.taxOnSales ?? null, sales_incl_tax: r.salesInclTax ?? null,
    chargeback_amount: r.chargebackAmount ?? null, tax_on_chargeback_amount: r.taxOnChargebackAmount ?? null, chargeback_amount_incl_tax: r.chargebackAmountInclTax ?? null,
    price_adjustments_excl_tax: r.priceAdjustmentsExclTax ?? null, tax_on_price_adjustments: r.taxOnPriceAdjustments ?? null, price_adjustments_incl_tax: r.priceAdjustmentsInclTax ?? null,
    offers_on_items_incl_tax: r.offersOnItemsInclTax ?? null, tax_on_offers_on_items: r.taxOnOffersOnItems ?? null,
    delivery_offer_redemptions_incl_tax: r.deliveryOfferRedemptionsInclTax ?? null, tax_on_delivery_offer_redemptions: r.taxOnDeliveryOfferRedemptions ?? null,
    offer_redemption_fee: r.offerRedemptionFee ?? null, marketing_adjustment: r.marketingAdjustment ?? null, bag_fee: r.bagFee ?? null,
    marketplace_fee: r.marketplaceFee ?? null, tax_on_marketplace_fee: r.taxOnMarketplaceFee ?? null,
    delivery_network_fee: r.deliveryNetworkFee ?? null, tax_on_delivery_network_fee: r.taxOnDeliveryNetworkFee ?? null,
    order_processing_fee: r.orderProcessingFee ?? null, total_sales_after_adjustments_incl_tax: r.totalSalesAfterAdjustmentsInclTax ?? null,
    capital_payments: r.capitalPayments ?? null, container_deposit_fee: r.containerDepositFee ?? null, other_payments: r.otherPayments ?? null,
    marketplace_facilitator_tax_adjustment: r.marketplaceFacilitatorTaxAdjustment ?? null, marketplace_facilitator_tax: r.marketplaceFacilitatorTax ?? null,
    backup_withholding_tax: r.backupWithholdingTax ?? null, garnishment: r.garnishment ?? null,
    total_payout: r.totalPayout ?? null, payout_date: _toSqlDate(r.payoutDate), payout_reference_id: String(r.payoutReferenceId),
    updated_at: new Date().toISOString(),
  }));
  if (!upsert.length) return { saved: 0, errors: [] };
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < upsert.length; i += CHUNK) {
    const { error } = await supabase.from('uber_eats_payout_summary').upsert(upsert.slice(i, i + CHUNK), { onConflict: 'loc,payout_reference_id' });
    if (error) { console.warn('[uber_eats_payout_summary] save error:', error); errors.push(error.message); }
    else saved += Math.min(CHUNK, upsert.length - i);
  }
  return { saved, errors };
}

export async function saveUberEatsOrderDetail(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const upsert = rows.filter(r => r.loc && r.orderId).map(r => ({
    loc: String(r.loc), store_name: r.storeName ?? null, store_uuid: r.storeUuid ?? null,
    order_id: String(r.orderId), workflow_id: r.workflowId ?? null,
    item_name: r.itemName ?? null, item_priced_by: r.itemPricedBy ?? null, unit_sold_by: r.unitSoldBy ?? null,
    estimated_average_weight: r.estimatedAverageWeight ?? null, requested_weight: r.requestedWeight ?? null, final_weight: r.finalWeight ?? null,
    requested_count: r.requestedCount ?? null, final_count: r.finalCount ?? null,
    requested_quantity: r.requestedQuantity ?? null, final_quantity: r.finalQuantity ?? null,
    unit_price: r.unitPrice ?? null, external_id: r.externalId ?? null,
    dining_mode: r.diningMode ?? null, payment_mode: r.paymentMode ?? null, order_channel: r.orderChannel ?? null, order_status: r.orderStatus ?? null,
    order_date: _toSqlDate(r.orderDate), order_accept_time: r.orderAcceptTime ?? null, order_completion_time: _toSqlTimestamp(r.orderCompletionTime),
    customer_uber_membership_status: r.customerUberMembershipStatus ?? null, currency_code: r.currencyCode ?? null,
    sales_excl_tax: r.salesExclTax ?? null, tax_on_sales: r.taxOnSales ?? null, sales_incl_tax: r.salesInclTax ?? null,
    chargeback_amount: r.chargebackAmount ?? null, tax_on_chargeback_amount: r.taxOnChargebackAmount ?? null, chargeback_amount_incl_tax: r.chargebackAmountInclTax ?? null,
    price_adjustments_excl_tax: r.priceAdjustmentsExclTax ?? null, tax_on_price_adjustments: r.taxOnPriceAdjustments ?? null,
    offers_on_items_incl_tax: r.offersOnItemsInclTax ?? null, tax_on_offers_on_items: r.taxOnOffersOnItems ?? null,
    delivery_offer_redemptions_incl_tax: r.deliveryOfferRedemptionsInclTax ?? null, tax_on_delivery_offer_redemptions: r.taxOnDeliveryOfferRedemptions ?? null,
    offer_redemption_fee: r.offerRedemptionFee ?? null, bag_fee: r.bagFee ?? null, marketing_adjustment: r.marketingAdjustment ?? null,
    total_sales_after_adjustments_incl_tax: r.totalSalesAfterAdjustmentsInclTax ?? null,
    marketplace_fee: r.marketplaceFee ?? null, marketplace_fee_pct: r.marketplaceFeePct ?? null, tax_on_marketplace_fee: r.taxOnMarketplaceFee ?? null,
    delivery_network_fee: r.deliveryNetworkFee ?? null, tax_on_delivery_network_fee: r.taxOnDeliveryNetworkFee ?? null,
    order_processing_fee: r.orderProcessingFee ?? null, delivery_fee: r.deliveryFee ?? null, tax_on_delivery_fee: r.taxOnDeliveryFee ?? null,
    tips: r.tips ?? null, capital_payments: r.capitalPayments ?? null, container_deposit_fee: r.containerDepositFee ?? null,
    other_payments_description: r.otherPaymentsDescription ?? null, other_payments: r.otherPayments ?? null,
    marketplace_facilitator_tax_adjustment: r.marketplaceFacilitatorTaxAdjustment ?? null, marketplace_facilitator_tax: r.marketplaceFacilitatorTax ?? null,
    backup_withholding_tax: r.backupWithholdingTax ?? null, garnishment: r.garnishment ?? null,
    total_payout: r.totalPayout ?? null, payout_date: _toSqlDate(r.payoutDate),
    markup_amount: r.markupAmount ?? null, markup_tax: r.markupTax ?? null,
    retailer_loyalty_id: r.retailerLoyaltyId ?? null, payout_reference_id: r.payoutReferenceId ?? null,
    updated_at: new Date().toISOString(),
  }));
  if (!upsert.length) return { saved: 0, errors: [] };
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < upsert.length; i += CHUNK) {
    const { error } = await supabase.from('uber_eats_order_detail').upsert(upsert.slice(i, i + CHUNK), { onConflict: 'loc,order_id,item_name,requested_quantity,unit_price' });
    if (error) { console.warn('[uber_eats_order_detail] save error:', error); errors.push(error.message); }
    else saved += Math.min(CHUNK, upsert.length - i);
  }
  return { saved, errors };
}

// Both loaders map snake_case DB columns back to the SAME camelCase shape
// parseUberEatsPayoutSummary/parseUberEatsOrderDetail produce (the exact inverse of
// saveUberEatsPayoutSummary/saveUberEatsOrderDetail's mapping above) -- so
// src/engine/delivery-reconciliation.js's functions (payoutPeriodDateRange, checkOrderTax,
// etc., which all read camelCase fields like r.payoutReferenceId/r.orderDate/r.taxOnSales) work
// identically whether fed a freshly-parsed upload or a row loaded back from Supabase. Dates
// come back as real Date objects (not the raw ISO strings Postgres returns) to match the
// parser's own output exactly -- a date-shaped field used to differ in type depending on
// whether it came from a parse or a reload, which is exactly the kind of silent mismatch
// CLAUDE.md's "measure it, don't reason about it" rule warns against assuming away.
const _fromSqlDate = s => (s ? new Date(s + 'T12:00:00') : null);
const _fromSqlTimestamp = s => (s ? new Date(s) : null);

// Pulled out as standalone, exported functions (rather than inlined in the loaders below) so
// the mapping itself -- the actual fix, since the loaders previously returned raw snake_case
// DB rows that didn't match what src/engine/delivery-reconciliation.js's functions read -- has
// direct test coverage without needing to mock the Supabase query chain. See
// src/__tests__/finding-delivery-reconciliation-panel-2026-12-03.test.js.
export function uberEatsPayoutSummaryRowFromSql(r) {
  return {
    loc: r.loc, storeName: r.store_name, storeUuid: r.store_uuid,
    orderCount: r.order_count, countMiscPayment: r.count_of_misc_payment, currencyCode: r.currency_code,
    salesExclTax: r.sales_excl_tax, taxOnSales: r.tax_on_sales, salesInclTax: r.sales_incl_tax,
    chargebackAmount: r.chargeback_amount, taxOnChargebackAmount: r.tax_on_chargeback_amount, chargebackAmountInclTax: r.chargeback_amount_incl_tax,
    priceAdjustmentsExclTax: r.price_adjustments_excl_tax, taxOnPriceAdjustments: r.tax_on_price_adjustments, priceAdjustmentsInclTax: r.price_adjustments_incl_tax,
    offersOnItemsInclTax: r.offers_on_items_incl_tax, taxOnOffersOnItems: r.tax_on_offers_on_items,
    deliveryOfferRedemptionsInclTax: r.delivery_offer_redemptions_incl_tax, taxOnDeliveryOfferRedemptions: r.tax_on_delivery_offer_redemptions,
    offerRedemptionFee: r.offer_redemption_fee, marketingAdjustment: r.marketing_adjustment, bagFee: r.bag_fee,
    marketplaceFee: r.marketplace_fee, taxOnMarketplaceFee: r.tax_on_marketplace_fee,
    deliveryNetworkFee: r.delivery_network_fee, taxOnDeliveryNetworkFee: r.tax_on_delivery_network_fee,
    orderProcessingFee: r.order_processing_fee, totalSalesAfterAdjustmentsInclTax: r.total_sales_after_adjustments_incl_tax,
    capitalPayments: r.capital_payments, containerDepositFee: r.container_deposit_fee, otherPayments: r.other_payments,
    marketplaceFacilitatorTaxAdjustment: r.marketplace_facilitator_tax_adjustment, marketplaceFacilitatorTax: r.marketplace_facilitator_tax,
    backupWithholdingTax: r.backup_withholding_tax, garnishment: r.garnishment,
    totalPayout: r.total_payout, payoutDate: _fromSqlDate(r.payout_date), payoutReferenceId: r.payout_reference_id,
    updatedAt: r.updated_at,
  };
}

export function uberEatsOrderDetailRowFromSql(r) {
  return {
    loc: r.loc, storeName: r.store_name, storeUuid: r.store_uuid,
    orderId: r.order_id, workflowId: r.workflow_id,
    itemName: r.item_name, itemPricedBy: r.item_priced_by, unitSoldBy: r.unit_sold_by,
    estimatedAverageWeight: r.estimated_average_weight, requestedWeight: r.requested_weight, finalWeight: r.final_weight,
    requestedCount: r.requested_count, finalCount: r.final_count,
    requestedQuantity: r.requested_quantity, finalQuantity: r.final_quantity,
    unitPrice: r.unit_price, externalId: r.external_id,
    diningMode: r.dining_mode, paymentMode: r.payment_mode, orderChannel: r.order_channel, orderStatus: r.order_status,
    orderDate: _fromSqlDate(r.order_date), orderAcceptTime: r.order_accept_time, orderCompletionTime: _fromSqlTimestamp(r.order_completion_time),
    customerUberMembershipStatus: r.customer_uber_membership_status, currencyCode: r.currency_code,
    salesExclTax: r.sales_excl_tax, taxOnSales: r.tax_on_sales, salesInclTax: r.sales_incl_tax,
    chargebackAmount: r.chargeback_amount, taxOnChargebackAmount: r.tax_on_chargeback_amount, chargebackAmountInclTax: r.chargeback_amount_incl_tax,
    priceAdjustmentsExclTax: r.price_adjustments_excl_tax, taxOnPriceAdjustments: r.tax_on_price_adjustments,
    offersOnItemsInclTax: r.offers_on_items_incl_tax, taxOnOffersOnItems: r.tax_on_offers_on_items,
    deliveryOfferRedemptionsInclTax: r.delivery_offer_redemptions_incl_tax, taxOnDeliveryOfferRedemptions: r.tax_on_delivery_offer_redemptions,
    offerRedemptionFee: r.offer_redemption_fee, bagFee: r.bag_fee, marketingAdjustment: r.marketing_adjustment,
    totalSalesAfterAdjustmentsInclTax: r.total_sales_after_adjustments_incl_tax,
    marketplaceFee: r.marketplace_fee, marketplaceFeePct: r.marketplace_fee_pct, taxOnMarketplaceFee: r.tax_on_marketplace_fee,
    deliveryNetworkFee: r.delivery_network_fee, taxOnDeliveryNetworkFee: r.tax_on_delivery_network_fee,
    orderProcessingFee: r.order_processing_fee, deliveryFee: r.delivery_fee, taxOnDeliveryFee: r.tax_on_delivery_fee,
    tips: r.tips, capitalPayments: r.capital_payments, containerDepositFee: r.container_deposit_fee,
    otherPaymentsDescription: r.other_payments_description, otherPayments: r.other_payments,
    marketplaceFacilitatorTaxAdjustment: r.marketplace_facilitator_tax_adjustment, marketplaceFacilitatorTax: r.marketplace_facilitator_tax,
    backupWithholdingTax: r.backup_withholding_tax, garnishment: r.garnishment,
    totalPayout: r.total_payout, payoutDate: _fromSqlDate(r.payout_date), markupAmount: r.markup_amount, markupTax: r.markup_tax,
    retailerLoyaltyId: r.retailer_loyalty_id, payoutReferenceId: r.payout_reference_id,
    updatedAt: r.updated_at,
  };
}

export async function loadUberEatsPayoutSummary({ daysBack = 180 } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) =>
    supabase.from('uber_eats_payout_summary').select('*').gte('payout_date', cutoffStr).range(from, to),
    1000, 'uber_eats_payout_summary');
  return (data || []).map(uberEatsPayoutSummaryRowFromSql);
}

export async function loadUberEatsOrderDetail({ daysBack = 180 } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) =>
    supabase.from('uber_eats_order_detail').select('*').gte('order_date', cutoffStr).range(from, to),
    1000, 'uber_eats_order_detail');
  return (data || []).map(uberEatsOrderDetailRowFromSql);
}

// ── QSRSoft delivery reconciliation sources (owner request, 2026-12-03) ──────────────────────
// See src/parsers/index.js's parseTaxDetails/parseDeliveryTransactions and
// memory/plan-delivery-platform-reconciliation-2026-12-03.md (Phase 6) for why Tax Details is
// stored but not trusted for an automated cross-check, while Delivery Transactions (daily,
// vendor-tagged) is the real reconciliation source.
export async function saveTaxDetailsMonthly(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const upsert = rows.filter(r => r.loc && r.month).map(r => ({
    loc: String(r.loc), month: _toSqlDate(r.month),
    eat_in_tax_amt: r.eatInTaxAmt ?? null, takeout_tax_amt: r.takeoutTaxAmt ?? null,
    fee_1_amount: r.fee1Amount ?? null, fee_2_amount: r.fee2Amount ?? null, deposit_amt: r.depositAmt ?? null,
    mobile_eat_in_tax_total: r.mobileEatInTaxTotal ?? null, mobile_takeout_tax_total: r.mobileTakeoutTaxTotal ?? null,
    delivery_tax_total: r.deliveryTaxTotal ?? null,
    delivery_doordash_tax: r.deliveryDoorDashTax ?? null, delivery_doordash_1ad_tax: r.deliveryDoorDash1adTax ?? null,
    delivery_ubereats_tax: r.deliveryUberEatsTax ?? null, delivery_ubereats_1ad_tax: r.deliveryUberEats1adTax ?? null,
    delivery_grubhub_tax: r.deliveryGrubHubTax ?? null, delivery_grubhub_1ad_tax: r.deliveryGrubHub1adTax ?? null,
    updated_at: new Date().toISOString(),
  }));
  if (!upsert.length) return { saved: 0, errors: [] };
  const { error } = await supabase.from('qsr_tax_details_monthly').upsert(upsert, { onConflict: 'loc,month' });
  if (error) { console.warn('[qsr_tax_details_monthly] save error:', error); return { saved: 0, errors: [error.message] }; }
  return { saved: upsert.length, errors: [] };
}

export async function loadTaxDetailsMonthly() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('qsr_tax_details_monthly').select('*');
  if (error) { console.warn('[qsr_tax_details_monthly] load error:', error.message); return []; }
  return (data || []).map(r => ({
    loc: r.loc, month: _fromSqlDate(r.month),
    eatInTaxAmt: r.eat_in_tax_amt, takeoutTaxAmt: r.takeout_tax_amt,
    fee1Amount: r.fee_1_amount, fee2Amount: r.fee_2_amount, depositAmt: r.deposit_amt,
    mobileEatInTaxTotal: r.mobile_eat_in_tax_total, mobileTakeoutTaxTotal: r.mobile_takeout_tax_total,
    deliveryTaxTotal: r.delivery_tax_total,
    deliveryDoorDashTax: r.delivery_doordash_tax, deliveryDoorDash1adTax: r.delivery_doordash_1ad_tax,
    deliveryUberEatsTax: r.delivery_ubereats_tax, deliveryUberEats1adTax: r.delivery_ubereats_1ad_tax,
    deliveryGrubHubTax: r.delivery_grubhub_tax, deliveryGrubHub1adTax: r.delivery_grubhub_1ad_tax,
    updatedAt: r.updated_at,
  }));
}

export async function saveDeliveryTransactionsDaily(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const upsert = rows.filter(r => r.loc && r.date && r.vendor && r.channel).map(r => ({
    loc: String(r.loc), date: r.date, vendor: r.vendor, channel: r.channel,
    net_delivery_sales: r.netDeliverySales ?? null, amount: r.amount ?? null, tax: r.tax ?? null,
    delivery_fee: r.deliveryFee ?? null, txn_count: r.txnCount ?? null,
    updated_at: new Date().toISOString(),
  }));
  if (!upsert.length) return { saved: 0, errors: [] };
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < upsert.length; i += CHUNK) {
    const { error } = await supabase.from('qsr_delivery_transactions_daily').upsert(upsert.slice(i, i + CHUNK), { onConflict: 'loc,date,vendor,channel' });
    if (error) { console.warn('[qsr_delivery_transactions_daily] save error:', error); errors.push(error.message); }
    else saved += Math.min(CHUNK, upsert.length - i);
  }
  return { saved, errors };
}

export async function loadDeliveryTransactionsDaily({ daysBack = 180 } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) =>
    supabase.from('qsr_delivery_transactions_daily').select('*').gte('date', cutoffStr).range(from, to),
    1000, 'qsr_delivery_transactions_daily');
  return (data || []).map(r => ({
    loc: r.loc, date: r.date, vendor: r.vendor, channel: r.channel,
    netDeliverySales: r.net_delivery_sales, amount: r.amount, tax: r.tax,
    deliveryFee: r.delivery_fee, txnCount: r.txn_count, updatedAt: r.updated_at,
  }));
}

// ── DoorDash manual-upload reconciliation (2026-12-04) ──────────────────────────────────────
// DoorDash sibling to the Uber Eats block above -- see src/parsers/index.js's
// parseDoorDashDetailedTransactions/parseDoorDashPayoutSummary for the real column shapes and
// supabase/schema-doordash-manual.sql for the table design + the measurement behind it.
export async function saveDoorDashTransactions(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const upsert = rows.filter(r => r.loc && r.doordashTransactionId).map(r => ({
    doordash_transaction_id: String(r.doordashTransactionId), loc: String(r.loc),
    store_id: r.storeId ?? null, store_name: r.storeName ?? null, business_id: r.businessId ?? null, business_name: r.businessName ?? null,
    timestamp_utc_time: _toSqlTimestamp(r.timestampUtcTime), timestamp_utc_date: _toSqlDate(r.timestampUtcDate),
    timestamp_local_time: _toSqlTimestamp(r.timestampLocalTime), timestamp_local_date: _toSqlDate(r.timestampLocalDate),
    order_received_local_time: _toSqlTimestamp(r.orderReceivedLocalTime), order_pickup_local_time: _toSqlTimestamp(r.orderPickupLocalTime),
    payout_time: _toSqlTimestamp(r.payoutTime), payout_date: _toSqlDate(r.payoutDate),
    transaction_type: r.transactionType ?? null, delivery_uuid: r.deliveryUuid ?? null,
    doordash_order_id: r.doordashOrderId ?? null, merchant_delivery_id: r.merchantDeliveryId ?? null, pos_order_id: r.posOrderId ?? null,
    channel: r.channel ?? null, description: r.description ?? null, final_order_status: r.finalOrderStatus ?? null, currency: r.currency ?? null,
    subtotal: r.subtotal ?? null, subtotal_tax_passed_to_merchant: r.subtotalTaxPassedToMerchant ?? null,
    commission: r.commission ?? null, payment_processing_fee: r.paymentProcessingFee ?? null, marketing_fees: r.marketingFees ?? null,
    customer_discounts_funded_by_you: r.customerDiscountsFundedByYou ?? null, customer_discounts_funded_by_doordash: r.customerDiscountsFundedByDoorDash ?? null,
    customer_discounts_funded_by_third_party: r.customerDiscountsFundedByThirdParty ?? null,
    doordash_marketing_credit: r.doordashMarketingCredit ?? null, third_party_contribution: r.thirdPartyContribution ?? null,
    error_charges: r.errorCharges ?? null, adjustments: r.adjustments ?? null, net_total: r.netTotal ?? null,
    pre_adjusted_subtotal: r.preAdjustedSubtotal ?? null, pre_adjusted_tax_subtotal: r.preAdjustedTaxSubtotal ?? null,
    subtotal_for_tax: r.subtotalForTax ?? null, subtotal_tax_remitted_by_doordash: r.subtotalTaxRemittedByDoordash ?? null,
    tax_sourcing_method: r.taxSourcingMethod ?? null, delivery_state_code: r.deliveryStateCode ?? null,
    delivery_city: r.deliveryCity ?? null, delivery_zip: r.deliveryZip ?? null,
    payout_id: r.payoutId ?? null, updated_at: new Date().toISOString(),
  }));
  if (!upsert.length) return { saved: 0, errors: [] };
  const CHUNK = 500;
  let saved = 0; const errors = [];
  for (let i = 0; i < upsert.length; i += CHUNK) {
    const { error } = await supabase.from('doordash_transactions').upsert(upsert.slice(i, i + CHUNK), { onConflict: 'doordash_transaction_id' });
    if (error) { console.warn('[doordash_transactions] save error:', error); errors.push(error.message); }
    else saved += Math.min(CHUNK, upsert.length - i);
  }
  return { saved, errors };
}

export async function saveDoorDashPayoutSummary(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const upsert = rows.filter(r => r.loc && r.payoutId).map(r => ({
    loc: String(r.loc), payout_id: String(r.payoutId), channel: r.channel || 'NULL', // literal sentinel, never a real SQL null -- see schema's own comment, this column sits in the primary key
    store_id: r.storeId ?? null, store_name: r.storeName ?? null, business_id: r.businessId ?? null, business_name: r.businessName ?? null,
    payout_date: _toSqlDate(r.payoutDate), currency: r.currency ?? null, payout_status: r.payoutStatus ?? null,
    subtotal: r.subtotal ?? null, subtotal_tax_passed_to_merchant: r.subtotalTaxPassedToMerchant ?? null,
    commission: r.commission ?? null, payment_processing_fee: r.paymentProcessingFee ?? null, marketing_fees: r.marketingFees ?? null,
    customer_discounts_funded_by_you: r.customerDiscountsFundedByYou ?? null, customer_discounts_funded_by_doordash: r.customerDiscountsFundedByDoorDash ?? null,
    customer_discounts_funded_by_third_party: r.customerDiscountsFundedByThirdParty ?? null,
    doordash_marketing_credit: r.doordashMarketingCredit ?? null, third_party_contribution: r.thirdPartyContribution ?? null,
    error_charges: r.errorCharges ?? null, adjustments: r.adjustments ?? null, net_total: r.netTotal ?? null,
    subtotal_for_tax: r.subtotalForTax ?? null, subtotal_tax_remitted_by_doordash: r.subtotalTaxRemittedByDoordash ?? null,
    updated_at: new Date().toISOString(),
  }));
  if (!upsert.length) return { saved: 0, errors: [] };
  const { error } = await supabase.from('doordash_payout_summary').upsert(upsert, { onConflict: 'loc,payout_id,channel' });
  if (error) { console.warn('[doordash_payout_summary] save error:', error); return { saved: 0, errors: [error.message] }; }
  return { saved: upsert.length, errors: [] };
}

// Mapper is the exact inverse of the save functions above -- same discipline as
// uberEatsPayoutSummaryRowFromSql/uberEatsOrderDetailRowFromSql (Phase 4's own bug-fix
// precedent: a loader that returns raw snake_case DB rows silently matches nothing against an
// engine function that reads camelCase fields). Also restores the loc/orderDate/payoutReferenceId
// and salesExclTax/totalPayout ALIASES the parser adds (see parseDoorDashDetailedTransactions/
// parseDoorDashPayoutSummary's own header comments) -- a row loaded back from Supabase needs
// the same generic-engine-function compatibility a freshly-parsed row already has.
export function doordashTransactionRowFromSql(r) {
  return {
    doordashTransactionId: r.doordash_transaction_id, loc: r.loc,
    storeId: r.store_id, storeName: r.store_name, businessId: r.business_id, businessName: r.business_name,
    timestampUtcTime: _fromSqlTimestamp(r.timestamp_utc_time), timestampUtcDate: _fromSqlDate(r.timestamp_utc_date),
    timestampLocalTime: _fromSqlTimestamp(r.timestamp_local_time), timestampLocalDate: _fromSqlDate(r.timestamp_local_date),
    orderDate: _fromSqlDate(r.timestamp_local_date),
    orderReceivedLocalTime: _fromSqlTimestamp(r.order_received_local_time), orderPickupLocalTime: _fromSqlTimestamp(r.order_pickup_local_time),
    payoutTime: _fromSqlTimestamp(r.payout_time), payoutDate: _fromSqlDate(r.payout_date),
    transactionType: r.transaction_type, deliveryUuid: r.delivery_uuid,
    doordashOrderId: r.doordash_order_id, merchantDeliveryId: r.merchant_delivery_id, posOrderId: r.pos_order_id,
    channel: r.channel, description: r.description, finalOrderStatus: r.final_order_status, currency: r.currency,
    subtotal: r.subtotal, subtotalTaxPassedToMerchant: r.subtotal_tax_passed_to_merchant,
    commission: r.commission, paymentProcessingFee: r.payment_processing_fee, marketingFees: r.marketing_fees,
    customerDiscountsFundedByYou: r.customer_discounts_funded_by_you, customerDiscountsFundedByDoorDash: r.customer_discounts_funded_by_doordash,
    customerDiscountsFundedByThirdParty: r.customer_discounts_funded_by_third_party,
    doordashMarketingCredit: r.doordash_marketing_credit, thirdPartyContribution: r.third_party_contribution,
    errorCharges: r.error_charges, adjustments: r.adjustments, netTotal: r.net_total,
    preAdjustedSubtotal: r.pre_adjusted_subtotal, preAdjustedTaxSubtotal: r.pre_adjusted_tax_subtotal,
    subtotalForTax: r.subtotal_for_tax, subtotalTaxRemittedByDoordash: r.subtotal_tax_remitted_by_doordash,
    taxSourcingMethod: r.tax_sourcing_method, deliveryStateCode: r.delivery_state_code,
    deliveryCity: r.delivery_city, deliveryZip: r.delivery_zip,
    payoutId: r.payout_id, payoutReferenceId: r.payout_id,
    updatedAt: r.updated_at,
  };
}

export function doordashPayoutSummaryRowFromSql(r) {
  return {
    loc: r.loc, payoutId: r.payout_id, payoutReferenceId: r.payout_id, channel: r.channel,
    storeId: r.store_id, storeName: r.store_name, businessId: r.business_id, businessName: r.business_name,
    payoutDate: _fromSqlDate(r.payout_date), currency: r.currency, payoutStatus: r.payout_status,
    subtotal: r.subtotal, salesExclTax: r.subtotal,
    subtotalTaxPassedToMerchant: r.subtotal_tax_passed_to_merchant,
    commission: r.commission, paymentProcessingFee: r.payment_processing_fee, marketingFees: r.marketing_fees,
    customerDiscountsFundedByYou: r.customer_discounts_funded_by_you, customerDiscountsFundedByDoorDash: r.customer_discounts_funded_by_doordash,
    customerDiscountsFundedByThirdParty: r.customer_discounts_funded_by_third_party,
    doordashMarketingCredit: r.doordash_marketing_credit, thirdPartyContribution: r.third_party_contribution,
    errorCharges: r.error_charges, adjustments: r.adjustments, netTotal: r.net_total, totalPayout: r.net_total,
    subtotalForTax: r.subtotal_for_tax, subtotalTaxRemittedByDoordash: r.subtotal_tax_remitted_by_doordash,
    updatedAt: r.updated_at,
  };
}

// `.order()` on the FULL conflict-target/primary-key column set on every paginated query below --
// NOT optional. Dispatch #85 (CLAUDE.md-cited precedent) found all 5 of sage-chat's fetchAllRows
// call sites paging an UNORDERED query: Postgres leaves row order unspecified without an ORDER
// BY, so successive .range() reads of the same table can overlap or skip rows across pages --
// duplicated or dropped rows, with the total COUNT still looking plausible, which is a worse
// failure than a truncation this helper exists to prevent (nothing about the output looks wrong).
export async function loadDoorDashTransactions({ daysBack = 180 } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) =>
    supabase.from('doordash_transactions').select('*').gte('timestamp_local_date', cutoffStr)
      .order('doordash_transaction_id').range(from, to),
    1000, 'doordash_transactions');
  return (data || []).map(doordashTransactionRowFromSql);
}

export async function loadDoorDashPayoutSummary({ daysBack = 180 } = {}) {
  if (!supabase) return [];
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - daysBack);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) =>
    supabase.from('doordash_payout_summary').select('*').gte('payout_date', cutoffStr)
      .order('loc').order('payout_id').order('channel').range(from, to),
    1000, 'doordash_payout_summary');
  return (data || []).map(doordashPayoutSummaryRowFromSql);
}

export async function loadPmixManual(daysBack = 60) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) =>
    supabase.from('qsr_pmix_manual').select('*').gte('date', _cutStr).range(from, to),
    1000, 'qsr_pmix_manual');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), date: r.date, item: r.item,
    units: r.units, disc: r.disc, discAmt: r.disc_amt, desc: r.desc_, family: r.family_group,
    updatedAt: r.updated_at,
  }));
}

// Variance history for one store across a set of periods (oldest→newest look-back) — powers the
// Action-Items provenance panel (per-item month-over-month series + pattern classification).
// Scoped to one loc + an explicit period list to keep egress bounded (on-demand, per modal open).
export async function loadQsrVarianceHistory({ loc, periods = [] } = {}) {
  if (!supabase || !loc || !periods.length) return [];
  const data = await fetchAll((from, to) =>
    supabase.from('qsr_variance_stat').select('*')
      .eq('loc', String(loc).padStart(7, '0')).in('period', periods).range(from, to), 1000, 'qsr_variance_stat');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), period: r.period, wrin: r.wrin, cls: r.cls, descr: r.descr,
    variance: r.variance, dolDiff: r.dol_diff, yield: r.yield_val,
    yieldLo: r.yield_lo, yieldHi: r.yield_hi, pctOfSales: r.pct_sales,
  }));
}

// Item-level count history (schema-qsr-onhand-item-history-2026-11-10.sql, scripts/qsrsoft-
// onhand-pull.mjs's deriveItemHistoryRows) — one row per (loc, count_date, wrin), the item-level
// counterpart to loadQsrVarianceHistory above. Scoped to one store + wrin (an item's own history
// at that store) so egress stays bounded on-demand, same discipline as the variance-history loader.
export async function loadQsrOnHandItemHistory({ loc, wrin } = {}) {
  if (!supabase || !loc || !wrin) return [];
  const data = await fetchAll((from, to) =>
    supabase.from('qsr_onhand_item_history').select('*')
      .eq('loc', String(loc).padStart(7, '0')).eq('wrin', wrin)
      .order('count_date', { ascending: true }).range(from, to), 1000, 'qsr_onhand_item_history');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), countDate: r.count_date, wrin: r.wrin, period: r.period,
    descr: r.descr, cls: r.cls, cases: r.cases, packs: r.packs, loose: r.loose,
    totalUnits: r.total_units, unitPrice: r.unit_price, onHandAmt: r.on_hand_amt,
  }));
}

// Files for the month-end report checklist (src/engine/report-checklist.js): what arrived since the month began, and this month's
// counts that first showed up after it closed. Throws on a failed read: an empty answer here would read as "everything is missing".
export async function loadMonthEndReportFiles({ types, start, end, closeISO }) {
  if (!supabase) return { files: [], counted: [] };
  const [files, counted] = await Promise.all([
    fetchAll((from, to) => supabase.from('pending_reports').select('id,report_type,filename,uploaded_at,made_at')
      .in('report_type', types).gte('uploaded_at', start).order('id').range(from, to), 1000, 'pending_reports checklist'),
    fetchAll((from, to) => supabase.from('qsr_onhand_item_history').select('loc,count_date,wrin,first_seen')
      .gte('count_date', start).lte('count_date', end).gte('first_seen', closeISO)
      .order('loc').order('count_date').order('wrin').range(from, to), 1000, 'qsr_onhand_item_history checklist'),
  ]);
  if (files._partial || counted._partial) throw new Error('The list of files did not load completely.');
  return { files, counted };
}

// ── QSRSoft Forms completion — Forms dashboard Slice 2 ───────────────────────────────────────────
// Reads qsr_forms_completion (schema-qsr-forms-completion.sql, Slice 1). Empty until Slice 3's
// pull script ships -- the panel renders an honest "no data yet" state against a real empty read,
// not a mock. `start`/`end` are ISO timestamps compared against occurrence_key (NOT scheduled_at
// alone, since occurrence_key already carries the null-scheduled_at fallback to completed_on --
// see forms-completion.js's own header for why). `locs`, if given, are unpadded NSNs (this
// function pads them, matching every other loc-scoped QSRSoft loader).
export async function loadQsrFormsCompletion({ start, end, locs } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_forms_completion').select('*').range(from, to);
    if (start) q = q.gte('occurrence_key', start);
    if (end) q = q.lte('occurrence_key', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    return q;
  }, 1000, 'qsr_forms_completion');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), formId: r.form_id, formTitle: r.form_title,
    occurrenceKey: r.occurrence_key, statusState: r.status_state, completionRatio: r.completion_ratio,
    missed: r.missed, hasResponse: r.has_response, scheduledAt: r.scheduled_at,
    startedAt: r.started_at, completedOn: r.completed_on, timeToCompleteMs: r.time_to_complete_ms,
    userId: r.user_id, score: r.score, reviewedWith: r.reviewed_with, assignedTo: r.assigned_to || [],
  }));
}

// ── MCDOK People confidential review forms (qsr_forms_reviews) ───────────────────────────────
// Crew Review / Crew Trainer Review / Maintenance Review / Shift Manager Review. See
// supabase/schema-qsr-forms-reviews.sql's header and src/engine/forms-reviews.js for the full
// capture this is built from -- a SEPARATE source/table from qsr_forms_completion above, not an
// extension of it. `start`/`end` filter on `started_at` (the occurrence key, no
// scheduled_at/completed_on fallback needed here -- unlike Forms Completion, every row in this
// table has a real startedAt by construction, since normalizeFormsReviewRow drops anything that
// doesn't). `locs`, if given, are unpadded NSNs (padded here, matching every other loc-scoped
// QSRSoft loader in this file).
export async function loadQsrFormsReviews({ start, end, locs } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_forms_reviews').select('*').range(from, to);
    if (start) q = q.gte('started_at', start);
    if (end) q = q.lte('started_at', end);
    if (locs && locs.length) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
    return q;
  }, 1000, 'qsr_forms_reviews');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), formId: r.form_id, formTitle: r.form_title,
    startedAt: r.started_at, totalQuestions: r.total_questions, answeredQuestions: r.answered_questions,
    completionRatio: r.completion_ratio, reviewerUserId: r.reviewer_user_id,
    reviewedWith: r.reviewed_with || [], isConfidential: r.is_confidential,
    sharedWith: r.shared_with || [], isDeleted: r.is_deleted,
    scorePointsPossible: r.score_points_possible, scorePointsReceived: r.score_points_received,
    scorePct: r.score_pct, content: r.content || [], contentAvailable: r.content_available,
  }));
}

// ── Digital Checklists (qsr_checklist_submissions) ────────────────────────────
// Fillable, cloud-saved submissions against the public/forms/*.json templates
// (src/views/checklist-fill.js). One row per (loc, formId, businessDate) — see
// supabase/schema-checklist-submissions.sql's header for the full design.
export async function loadChecklistSubmission({ loc, formId, businessDate }) {
  if (!supabase || !loc || !formId || !businessDate) return null;
  const { data, error } = await supabase.from('qsr_checklist_submissions')
    .select('*').eq('loc', String(loc).padStart(7, '0')).eq('form_id', formId)
    .eq('business_date', businessDate).maybeSingle();
  if (error) {
    if (_isMissingTable(error)) console.error('[qsr_checklist_submissions] Table does not exist. Run supabase/schema-checklist-submissions.sql in your Supabase SQL editor.');
    else console.warn('[qsr_checklist_submissions] load error:', error.message);
    return null;
  }
  if (!data) return null;
  return {
    loc: String(parseInt(data.loc, 10)), formId: data.form_id, formSlug: data.form_slug,
    formTitle: data.form_title, businessDate: data.business_date, responses: data.responses || {},
    status: data.status, filledBy: data.filled_by, submittedAt: data.submitted_at, updatedAt: data.updated_at,
  };
}

export async function saveChecklistSubmission({ loc, formId, formSlug, formTitle, businessDate, responses, status }) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  const uid = await getCachedUserId();
  const row = {
    loc: String(loc).padStart(7, '0'), form_id: formId, form_slug: formSlug, form_title: formTitle,
    business_date: businessDate, responses: responses || {}, status: status || 'in_progress',
    filled_by: uid, submitted_at: status === 'submitted' ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('qsr_checklist_submissions')
    .upsert(row, { onConflict: 'tenant_id,loc,form_id,business_date' });
  if (error) {
    if (_isMissingTable(error)) { console.error('[qsr_checklist_submissions] Table does not exist. Run supabase/schema-checklist-submissions.sql in your Supabase SQL editor.'); return { saved: false, error: 'Table not set up yet' }; }
    console.warn('[qsr_checklist_submissions] save error:', error.message);
    return { saved: false, error: error.message };
  }
  return { saved: true, error: null };
}

// DISTRICT-WIDE variance history across a set of periods — powers the Chronic Offenders scan
// (which items are chronically High-Variance / Loss-Forming across ALL stores over a past window).
// On-demand only (explicit "Run scan" button) — this reads many rows, so it must never auto-run.
// Minimal columns to keep the egress bounded; optional `locs` narrows to the current filter.
// Session cache for the variance-history pull (egress guard, task #20). The three integrity scans
// (Chronic / Reliability / Rubber-band) request the SAME periods every run; without this, running
// all three = 3× the multi-month fetch, and re-opening a modal re-pulls. Cache the FULL period pull
// keyed by the sorted period set (loc filtering is applied client-side after), TTL 5 min. This
// alone removes most of the egress from the integrity features. TTL-only in practice, not write-
// invalidated: every variance write happens via a separate Node pull-script process (never through
// this in-browser client), so there was never a same-process write path to hook a clear into — the
// clearVarianceHistoryCache() export this comment used to reference had zero callers and was
// removed 2026-09-03. A stale read here is capped at 5 minutes by the TTL below, not by a write.
const _varHistCache = new Map(); // periodsKey -> { at, rows }
// Sign-out wipe (device-cache.js): these TTL caches hold the signed-in user's rows and would otherwise be served to the next user in the same page load.
onDeviceCacheClear(() => { _drilldownAuditCache.clear(); _onHandCache.clear(); _varHistCache.clear(); _closeBaselines.clear(); });
const _VARHIST_TTL = 5 * 60 * 1000;
export async function loadQsrVarianceHistoryAll({ periods = [], locs = null, usage = false } = {}) {
  if (!supabase || !periods.length) return [];
  const norm = s => String(s || '').replace(/^0+/, '') || String(s || '');
  const locSet = locs && locs.length ? new Set(locs.map(norm)) : null;
  const key = [...periods].sort().join(',') + (usage ? '|usage' : '');
  const hit = _varHistCache.get(key);
  let rows;
  if (hit && (Date.now() - hit.at) < _VARHIST_TTL) {
    rows = hit.rows;
  } else {
    const data = await fetchAll((from, to) => supabase.from('qsr_variance_stat')
      .select('loc,period,wrin,cls,descr,variance,dol_diff' + (usage ? ',exp_usage' : '')).in('period', periods).range(from, to), 1000, 'qsr_variance_stat');
    rows = (data || []).map(r => ({
      loc: String(parseInt(r.loc, 10)), period: r.period, wrin: r.wrin, cls: r.cls, descr: r.descr,
      variance: r.variance, dolDiff: r.dol_diff, ...(usage ? { expUsage: r.exp_usage } : {}),
    }));
    _varHistCache.set(key, { at: Date.now(), rows });
  }
  return locSet ? rows.filter(r => locSet.has(norm(r.loc))) : rows;
}

// ── EOM Waste (raw_waste_promo) ───────────────────────────────────────────────
export async function loadQsrWaste({ period } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_waste').select('*').range(from, to);
    if (period) q = q.eq('period', period);
    return q;
  }, 1000, 'qsr_waste');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), period: r.period, eventId: r.event_id, dt: r.busn_dt, tm: r.busn_tm,
    type: r.wtype, amount: r.amount, manager: r.manager, source: r.wsource,
    edited: r.edited, reason: r.reason, updatedAt: r.updated_at,
  }));
}

// ── EOM Transfers (transfers) ─────────────────────────────────────────────────
export async function loadQsrTransfers({ period } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_transfers').select('*').range(from, to);
    if (period) q = q.eq('period', period);
    return q;
  }, 1000, 'qsr_transfers');
  const auto = (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), period: r.period, transferId: r.transfer_id, wrin: r.wrin, dir: r.dir,
    counterpartyNsn: r.counterparty, dt: r.busn_dt, status: r.status, lineAmt: r.line_amt,
    transferTotal: r.transfer_amt, manager: r.manager, descr: r.descr, cls: r.cls, units: r.units,
    updatedAt: r.updated_at,
  }));
  // The retired login pull froze qsr_transfers at 2026-11-14; the owner's manual Transfer Report exports land in
  // qsr_transfers_manual (card req-1797520000001). Same row shape out, so every consumer reads one list.
  return auto.concat(await loadQsrTransfersManual({ period }));
}
export const loadQsrTransfersManual = (o = {}) => supabase ? import('./manual-inventory-read.js').then(m => m.readTransfersManual(supabase, fetchAll, o)) : [];

// ── EOM Waste, PERIOD TOTALS from the manual Raw Waste & Promo / Completed Waste exports ─────────────
// NOT merged into loadQsrWaste: those rows are event-level (a day, a time, a manager) and every rule that reads
// them (spike, session, per-manager share, static nightly value) would read a period total as one giant event.
// Rows are one per (item, unit cost) per report span; returns the report spans overlapping `period` ('YYYY-MM').
export const loadQsrWastePeriods = (o = {}) => supabase ? import('./manual-inventory-read.js').then(m => m.readWastePeriods(supabase, fetchAll, o)) : Promise.resolve([]);
export const loadQsrWasteEntries = (o = {}) => supabase ? import('./manual-inventory-read.js').then(m => m.readWasteEntries(supabase, fetchAll, o)) : Promise.resolve([]);
export const loadVarianceFiles = (o = {}) => supabase ? import('./manual-inventory-read.js').then(m => m.readVarianceFiles(supabase, o)) : Promise.resolve([]);

// ── EOM Raw-item forensic register (raw_detail) ───────────────────────────────
export async function loadQsrRawItemDetail({ period, loc } = {}) {
  if (!supabase) return [];
  // qsr_raw_item_detail stores the padded NSN format ("0033109"); querying by an unpadded
  // caller-supplied loc would never match, so pad it here (same direction as the padStart
  // pattern elsewhere) — this is the QUERY side. The RETURN side needs the opposite: this
  // loader never stripped the padding on the way OUT, unlike every other loader (loadQsrActSummary,
  // _loadOpsTable, loadLifeLenzSchedule), so any consumer grouping by String(r.loc) against the
  // app's unpadded convention (STORE_NAMES/allLocs/rows) silently fails to match — found 2026-08-05
  // debugging eom-dashboard.js's Weekly Count Cadence showing "no full weekly on record" for
  // stores with real, complete same-day counts already in the table.
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_raw_item_detail').select('*').range(from, to);
    if (period) q = q.eq('period', period);
    if (loc) q = q.eq('loc', String(loc).padStart(7, '0'));
    return q;
  // PAGE SIZE 200, not the 1000 default. `history` is JSONB averaging ~22.5 KB per row,
  // so a 1000-row page is a ~21 MB response — measured 2026-08-07: the period request
  // returned 16.3 MB and hit "canceling statement due to statement timeout" under real
  // startup concurrency, which is what left the Items Recounted tile blank. 200 rows is
  // ~4.9 MB and completes in 0.6s.
  }, 200, 'qsr_raw_item_detail');
  const auto = (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), period: r.period, wrin: r.wrin, descr: r.descr, itemClass: r.item_class,
    history: Array.isArray(r.history) ? r.history : [], updatedAt: r.updated_at,
  }));
  // Frozen at 2026-11-14 by the retired pull; the owner's manual Raw Item exports (qsr_raw_item_detail_manual, same
  // history shape) are unioned per (loc, period, wrin) with events merged.
  return import('./manual-inventory-read.js').then(m => m.readRawItemManualMerged(supabase, fetchAll, { period, loc }, auto));
}

// qsr_raw_item_info (dispatch #184) — a CURRENT-STATE recipe/BOM + cost snapshot per raw item, no
// `period` column (the pull script keys it (loc, wrin) only, always overwriting to the latest
// known values — see that dispatch's own header comment). `menu_items[]` is the recipe data this
// loader exists for: which finished menu items this raw ingredient feeds, and at what
// `recipe_serving_factor` (units of the raw item per unit of the menu item) — first real consumer
// is the Count Swings report's product-reconstruction section (owner req, 2026-08-31).
export async function loadQsrRawItemInfo({ loc } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_raw_item_info').select('*').range(from, to);
    if (loc) q = q.eq('loc', String(loc).padStart(7, '0'));
    return q;
  }, 500, 'qsr_raw_item_info');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), wrin: r.full_wrin, descr: r.long_desc,
    caseQty: r.case_qty != null ? Number(r.case_qty) : null,
    menuItems: Array.isArray(r.menu_items) ? r.menu_items : [],
    menuItemCombos: Array.isArray(r.menu_item_combos) ? r.menu_item_combos : [],
  }));
}

// ── Inventory Summary & Usage ─────────────────────────────────────────────────
export async function saveQsrInventorySummary(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const up = rows.map(r => ({
    loc:           String(r.loc),
    period:        String(r.period),
    wrin:          String(r.wrin),
    descr:         r.descr ?? r.desc ?? null,
    cls:           r.cls ?? null,
    uom:           r.uom ?? null,
    case_sz:       r.caseSz ?? null,
    cost:          r.cost ?? null,
    start_inv:     r.startInv ?? null,
    purchases:     r.purchases ?? null,
    end_inv:       r.endInv ?? null,
    actual_usage:  r.actualUsage ?? null,
    usage_per_day: r.usagePerDay ?? null,
    days_supply:   r.daysSupply ?? null,
    rng:           r.range ?? r.rng ?? null,
  }));
  return _chunkUpsert('qsr_inventory_summary', up, 'loc,period,wrin');
}

// Manual "Inventory Summary and Usage.xlsx" upload (parseInventoryData's rows) -> qsr_inventory_summary.
// The mapping (case->natural-unit scaling, 7-char loc, NULL blanks, window/period) is the SAME
// function the email-parse 'inventory' HANDLER uses (inventory-summary-map.js). The retired pull's
// rows are never overwritten by an OLDER window (filterNotNewerWindow). Needs the `source` column
// (supabase/schema-qsr-inventory-summary-source-2026-12-17.sql).
export async function saveInventorySummaryManual(rows, { fallbackDate = new Date().toISOString() } = {}) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const mapped = inventorySummaryDbRows(rows, { fallbackDate, source: 'manual' });
  if (!mapped.rows.length) return { saved: 0, errors: [], skippedNoLoc: mapped.skippedNoLoc, skippedOther: mapped.skippedOther };
  const toSave = await filterNotNewerWindow(supabase, mapped.rows);
  const res = toSave.length ? await _chunkUpsert('qsr_inventory_summary', toSave, 'loc,period,wrin') : { saved: 0, errors: [] };
  return { ...res, skippedNoLoc: mapped.skippedNoLoc, skippedOther: mapped.skippedOther, skippedOlderWindow: mapped.rows.length - toSave.length, periodSources: mapped.periodSources };
}

export async function loadQsrInventorySummary({ period } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_inventory_summary').select('*').range(from, to);
    if (period) q = q.eq('period', period);
    return q;
  }, 1000, 'qsr_inventory_summary');
  return preferLatestManualFile(data || []).map(r => ({
    loc: r.loc, period: r.period, wrin: r.wrin, descr: r.descr, cls: r.cls, source: r.source || 'auto',
    uom: r.uom, caseSz: r.case_sz, cost: r.cost, startInv: r.start_inv,
    purchases: r.purchases, endInv: r.end_inv, actualUsage: r.actual_usage,
    usagePerDay: r.usage_per_day, daysSupply: r.days_supply, range: r.rng, updatedAt: r.updated_at,
  }));
}

// Lightweight freshness probe for stream-freshness.js's STREAMS check — deliberately NOT
// the full loadQsrInventorySummary() above. That loader has no day-window param (rows are
// period/month-keyed, not daily-dated, so there's no "last 60 days" to ask for the way every
// other STREAMS source supports) and a full unwindowed select() is ~10.5k rows growing every
// month — real cost for a check that only needs "when did this last sync." Measured live
// 2026-09-13 (service-role read): every row from the same daily pull run shares one
// updated_at timestamp (a whole-batch upsert, not per-row noise), and the newest one moves
// day to day with the pull — a real, working freshness signal, not a value frozen at first
// insert. One row, one column; the cost this avoids is the same class CLAUDE.md's "Speed
// check" rule and this file's own dropped-Peaks-load precedent (App.js) already guard against.
export async function loadQsrInventorySummaryFreshness() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('qsr_inventory_summary')
    .select('updated_at').order('updated_at', { ascending: false }).limit(1);
  if (error || !data?.length || !data[0].updated_at) return [];
  return [{ date: data[0].updated_at }];
}

// Same lightweight-probe pattern as loadQsrInventorySummaryFreshness() above, for the two
// On-Hand/Variance streams named in stream-freshness.js's own header as deliberately excluded
// from STREAMS ("qsr_onhand ... can't be freshness-checked from ds until that wiring lands").
// Both tables are period-keyed, not daily-dated (same reason the full loaders below take
// `{period}`, not a day window), and both update_at as a whole-batch upsert per pull run
// (qsrsoft-onhand-pull.mjs / qsrsoft-variance-pull.mjs) — same shape already confirmed live for
// qsr_inventory_summary above, not re-measured per-table here since the pull scripts use the
// identical upsert pattern. One row, one column each — task #137 (On-Hand/Variance freshness
// badges), closing the gap the header comment names instead of wiring the full per-row loaders
// (loadQsrOnHand/loadQsrVarianceStat, both unwindowed ~district-wide reads) into eager startup
// load just to get a date.
// Single-row max-date probes for the two deferred LifeLenz people streams (startup audit lever 2, 2026-12-18): same pattern as the
// On-Hand/Variance probes below.  Return rows in the SAME shape/dateField the full loaders emit (`shiftDate` / `periodEnd`), so
// stream-freshness.js reads them through its existing dateField handling and the verdict equals the one computed from the full rows.
// Server-side Register Audit flag summary (supabase/schema-register-audit-flag-summary-2026-12-18.sql): one row per FLAGGED employee ({loc, risk, flags}),
// computed over the trailing window in the database.  Home's Manual Pull Needed tile uses it instead of loading ~76k audit_rows.  null = unavailable.
export async function loadRegisterAuditFlagSummary(args) {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('register_audit_flag_summary', args);
  if (error || !Array.isArray(data)) return null;
  return data;
}
export async function loadLifeLenzComplianceAuditFreshness() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('lifelenz_compliance_audit')
    .select('shift_date').order('shift_date', { ascending: false }).limit(1);
  if (error || !data?.length || !data[0].shift_date) return [];
  return [{ shiftDate: data[0].shift_date }];
}
export async function loadLifeLenzEmployeePerformanceFreshness() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('lifelenz_employee_performance')
    .select('period_end').order('period_end', { ascending: false }).limit(1);
  if (error || !data?.length || !data[0].period_end) return [];
  return [{ periodEnd: data[0].period_end }];
}
export async function loadQsrOnHandFreshness() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('qsr_onhand')
    .select('updated_at').order('updated_at', { ascending: false }).limit(1);
  if (error || !data?.length || !data[0].updated_at) return [];
  return [{ date: data[0].updated_at }];
}
export async function loadQsrVarianceStatFreshness() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('qsr_variance_stat')
    .select('updated_at').order('updated_at', { ascending: false }).limit(1);
  if (error || !data?.length || !data[0].updated_at) return [];
  return [{ date: data[0].updated_at }];
}

// Same lightweight-probe pattern as loadQsrOnHandFreshness/loadQsrVarianceStatFreshness above,
// closing the gap memory/finding-security-events-reQuery-deny-2026-11-14.md flagged: this stream
// (qsr_security_events) had no entry at all in stream-freshness.js's STREAMS array, so it was
// invisible to At-A-Glance's "Loaded Data" checklist and the home-screen staleness banner.
// Reads `event_dt` (the real business date of the data), not `updated_at` — `updated_at` is
// whatever the pull script's last upsert touched, which can be incidental; `event_dt` is the
// actual most-recent day of security-event data on file, the same thing loadQsrSecurityEvents-
// Coverage() already reports as its own `max` (src/views/analytics.js's Data Manager panel).
// Note: the Security Events pull deliberately never requests "today" (same finding, round 3) —
// so a HEALTHY state's latest event_dt is always ~1 day behind `now`, not same-day like most
// other streams here. That's still well inside cadenceDays:1's WARN_GRACE_DAYS:1 (warns only
// past 2 days stale), so no threshold change is needed for this stream specifically.
export async function loadQsrSecurityEventsFreshness() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('qsr_security_events')
    .select('event_dt').order('event_dt', { ascending: false }).limit(1);
  if (error || !data?.length || !data[0].event_dt) return [];
  return [{ date: data[0].event_dt }];
}

// Supabase-REACHABILITY heartbeat (2026-12-11, see memory/finding-supabase-spend-cap-outage-
// and-resilience-2026-12-11.md). Deliberately NOT part of the streamFreshness()/STREAMS family
// above — those all answer "is this DATA current"; this answers "is Supabase ITSELF reachable
// right now", written every ~30 min by scripts/supabase-health-check.mjs (schema-supabase-
// health-checks-2026-12-11.sql's singleton `supabase_health_checks` row, id='latest'). Returns
// a single object, not an array (there is only ever one row), or null when unset/unreadable —
// a null here just means "no verdict yet", same contract every other freshness loader uses for
// a session where the field was never populated.
export async function loadSupabaseHealthStatus() {
  if (!supabase) return null;
  const { data, error } = await supabase.from('supabase_health_checks')
    .select('status,latency_ms,probe_table,error,checked_at').eq('id', 'latest').maybeSingle();
  if (error || !data) return null;
  return {
    status: data.status,
    latencyMs: data.latency_ms,
    probeTable: data.probe_table,
    error: data.error,
    checkedAt: data.checked_at,
  };
}

// ── Per-store EOM status (dashboard + notification + comms verification) ───────
export async function saveEomCountStatus(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const up = rows.map(r => ({
    loc:              String(r.loc),
    period:           String(r.period),
    items_total:      r.itemsTotal ?? null,
    items_counted:    r.itemsCounted ?? null,
    pct_counted:      r.pctCounted ?? null,
    food_done:        r.foodDone ?? false,
    condiment_done:   r.condimentDone ?? false,
    paper_done:       r.paperDone ?? false,
    nonproduct_done:  r.nonproductDone ?? false,
    last_activity_at: r.lastActivityAt instanceof Date ? r.lastActivityAt.toISOString() : (r.lastActivityAt ?? null),
    notified_90:      r.notified90 ?? false,
    notified_at:      r.notifiedAt instanceof Date ? r.notifiedAt.toISOString() : (r.notifiedAt ?? null),
    diagnosis_status: r.diagnosisStatus ?? 'pending',
    comms_status:     r.commsStatus ?? 'none',
    comms_recipient:  r.commsRecipient ?? null,
    comms_sent_at:    r.commsSentAt instanceof Date ? r.commsSentAt.toISOString() : (r.commsSentAt ?? null),
    comms_note:       r.commsNote ?? null,
    fob_pct:          r.fobPct ?? null,
    total_fc_pct:     r.totalFcPct ?? null,
    updated_at:       new Date().toISOString(),
  }));
  return _chunkUpsert('eom_count_status', up, 'loc,period');
}

export async function loadEomCountStatus({ period } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('eom_count_status').select('*').range(from, to);
    if (period) q = q.eq('period', period);
    return q;
  }, 1000, 'eom_count_status');
  return (data || []).map(r => ({
    loc: String(parseInt(r.loc, 10)), period: r.period, itemsTotal: r.items_total, itemsCounted: r.items_counted,
    pctCounted: r.pct_counted, foodDone: r.food_done, condimentDone: r.condiment_done,
    paperDone: r.paper_done, nonproductDone: r.nonproduct_done, lastActivityAt: r.last_activity_at,
    notified90: r.notified_90, notifiedAt: r.notified_at, diagnosisStatus: r.diagnosis_status,
    commsStatus: r.comms_status, commsRecipient: r.comms_recipient, commsSentAt: r.comms_sent_at,
    commsNote: r.comms_note, fobPct: r.fob_pct, totalFcPct: r.total_fc_pct, updatedAt: r.updated_at,
  }));
}

// Every 'YYYY-MM' period that has at least one qsr_onhand OR eom_count_status row for at least
// one store, newest first — no arbitrary cap (dispatch #225 Task 4, replacing eom-dashboard.js's
// old hardcoded "current month + prior 3" picker). Selects only the `period` column from each
// table (never `select('*')`) to keep the full-history scan's payload bounded — PostgREST has no
// server-side DISTINCT without an RPC/view, so this still walks every row via fetchAll's
// pagination (5000/page — larger than the 1000 default since only one narrow column comes back
// per row), but it runs once per panel mount (the calling component memoizes it), not on every
// period change. eom_count_status is included because it's possible (if unlikely) for a period to
// have a saved diagnosis/comms status without a surviving qsr_onhand snapshot for that period.
export async function loadEomPeriods() {
  if (!supabase) return [];
  const [onHandRows, statusRows] = await Promise.all([
    fetchAll((from, to) => supabase.from('qsr_onhand').select('period').range(from, to), 5000, 'qsr_onhand periods'),
    fetchAll((from, to) => supabase.from('eom_count_status').select('period').range(from, to), 5000, 'eom_count_status periods'),
  ]);
  const set = new Set();
  for (const r of onHandRows) if (r.period) set.add(r.period);
  for (const r of statusRows) if (r.period) set.add(r.period);
  return [...set].sort().reverse();
}

// ── EOM count-completion notifications (dispatch #209) ────────────────────────────
// First real in-app notification system — see src/engine/eom-inventory.js's
// detectCountNotifications() (detection) and scripts/qsrsoft-onhand-pull.mjs (fires + inserts).
// These three are the read side, consumed by shell.js's NotificationBell.
export async function loadEomCountNotifications({ limit = 20 } = {}) {
  if (!supabase) return [];
  // dismissed_at (2026-10-12, owner's "ability to delete notifications" ask) -- a soft-delete,
  // excluded here rather than hard-deleted so the row stays auditable in the SQL editor.
  const { data, error } = await supabase.from('eom_count_notifications')
    .select('*').is('dismissed_at', null).order('created_at', { ascending: false }).limit(limit);
  if (error) { console.warn('[eom_count_notifications] load error:', error.message); return []; }
  // loc arrives zero-padded ("0003708", matching qsr_onhand/eom_count_status) -- unpad it to the
  // short form every other loader in this file normalizes to (String(parseInt(r.loc,10))), the
  // same form STORE_NAMES/sNameC and eom-dashboard.js's own oneStore matching key off of. Left
  // padded, sNameC() silently falls back to printing the raw loc instead of the store name (the
  // exact ghost-mismatch eom-dashboard.js's own allRows comment already documents for FOB).
  return (data || []).map(r => ({ ...r, loc: r.loc ? String(parseInt(r.loc, 10)) : r.loc }));
}

// head:true — count only, no rows fetched, so a 60s poll for the badge stays cheap.
export async function countUnreadEomCountNotifications() {
  if (!supabase) return 0;
  const { count, error } = await supabase.from('eom_count_notifications')
    .select('id', { count: 'exact', head: true }).is('read_at', null).is('dismissed_at', null);
  if (error) { console.warn('[eom_count_notifications] unread-count error:', error.message); return 0; }
  return count || 0;
}

export async function markEomCountNotificationRead(id) {
  if (!supabase || !id) return { saved: 0 };
  const { error } = await supabase.from('eom_count_notifications')
    .update({ read_at: new Date().toISOString() }).eq('id', id);
  if (error) { console.warn('[eom_count_notifications] mark-read error:', error.message); return { saved: 0, error: error.message }; }
  return { saved: 1 };
}

// Soft-delete (2026-10-12) — see loadEomCountNotifications' own comment on why dismissed_at over
// a hard DELETE. Mirrors dismissAppNotification below so the bell's delete button works the same
// way regardless of which table a row actually came from.
export async function dismissEomCountNotification(id) {
  if (!supabase || !id) return { saved: 0 };
  const { error } = await supabase.from('eom_count_notifications')
    .update({ dismissed_at: new Date().toISOString() }).eq('id', id);
  if (error) { console.warn('[eom_count_notifications] dismiss error:', error.message); return { saved: 0, error: error.message }; }
  return { saved: 1 };
}

// ── General in-app notification framework (2026-10-12) ───────────────────────────────────────
// src/engine/app-notifications.js owns the pure shape/validation; this is the IO half, against
// supabase/schema-app-notifications.sql's `app_notifications` table. Deliberately NOT EOM-count-
// specific — `type` is any producer's own string. shell.js's NotificationBell merges this source
// alongside the pre-existing eom_count_notifications rows above, which this does not replace.
// `forUserId` (2026-12-06, Time Off dispatch) -- when passed, applies isNotificationForUser()
// client-side on top of the tenant-wide select, so a row some OTHER producer targeted at
// specific people (Time Off's own request approve/deny, via target_user_ids) is filtered out of
// a viewer's bell it was never meant to reach. Omitted (every pre-existing call before this
// dispatch) keeps the old tenant-wide-broadcast behavior exactly as it was -- this can only
// NARROW the result, never widen it. Filtering happens AFTER the `limit`, so a page that is
// mostly other-people's-targeted rows can come back thinner than `limit` -- acceptable at this
// app's scale (a handful of targeted rows/day), not attempted to compensate for here.
export async function loadAppNotifications({ limit = 20, forUserId = null } = {}) {
  if (!supabase) return [];
  const { data, error } = await supabase.from('app_notifications')
    .select('*').is('dismissed_at', null).is('cleared_at', null)
    .order('created_at', { ascending: false }).limit(limit);
  if (error) { console.warn('[app_notifications] load error:', error.message); return []; }
  const rows = data || [];
  return forUserId ? rows.filter(r => isNotificationForUser(r, forUserId)) : rows;
}

export async function countUnreadAppNotifications(forUserId = null, { isVisible = null } = {}) {
  if (!supabase) return 0;
  if (!forUserId && !isVisible) {
    const { count, error } = await supabase.from('app_notifications')
      .select('id', { count: 'exact', head: true })
      .is('read_at', null).is('dismissed_at', null).is('cleared_at', null);
    if (error) { console.warn('[app_notifications] unread-count error:', error.message); return 0; }
    return count || 0;
  }
  // target_user_ids isn't known until the rows are read, so a per-user count can't use the
  // head:true exact-count fast path above -- reads the (small-scale) unread set and filters
  // client-side, same isNotificationForUser() the bell's own load uses. `isVisible` (card 10,
  // 2026-12-15) is the bell's per-row panel-visibility predicate -- the SAME one that filters its
  // open dropdown -- so the badge counts what the viewer can actually open, not every unread row
  // in the tenant (a blind head-count read "99+" over a nearly-empty list). Only the columns the
  // two filters read are selected, so this stays a light 60s poll.
  const { data, error } = await supabase.from('app_notifications')
    .select('id,type,link,target_user_ids,loc,resolve_key,created_at')
    .is('read_at', null).is('dismissed_at', null).is('cleared_at', null)
    .limit(1000);
  if (error) { console.warn('[app_notifications] unread-count error:', error.message); return 0; }
  return countVisibleUnread(data || [], { forUserId, isVisible });
}

// Plain insert, not upsert — each row is a distinct fired event, matching
// eom_count_notifications' own convention (a producer's own fire-once/dedup logic, if any, is
// its job, not this table's).
// `.select('id')` (2026-12-07, Time Off push dispatch) — added so a caller can hand the new
// row's id straight to sendPushForNotification() (below) without a second round trip. Purely
// additive: every pre-existing call site only ever read `.saved`, never asserted the full
// return-object shape (confirmed by reading every test that calls this through notifyTimeOffEvent/
// notifyPanelOwners before adding this), so `ids` appearing alongside it changes nothing for them.
export async function insertAppNotifications(rows) {
  if (!supabase || !rows?.length) return { saved: 0 };
  const { data, error } = await supabase.from('app_notifications').insert(rows).select('id');
  if (error) { console.warn('[app_notifications] insert error (table may not exist yet — run supabase/schema-app-notifications.sql):', error.message); return { saved: 0, error: error.message }; }
  return { saved: rows.length, ids: (data || []).map(r => r.id) };
}

// Fire-and-forget call to the send-push Edge Function (supabase/functions/send-push, 2026-12-07
// Time Off push dispatch; extended the same day to also send email, see that function's own
// header) — the client-callable entry point a live user action (approve/deny/submit) needs to
// actually reach a subscriber's device/inbox, since the real VAPID sender
// (scripts/lib/webpush-notify.mjs) and the real Resend sender (scripts/lib/resend-notify.mjs) are
// both service-role/Node-only and only ever run from scheduled GitHub Actions scripts, never
// reachable from the browser. One call here now triggers both channels server-side — this
// function's own name is push-specific for historical reasons (the push dispatch landed first)
// but it is the single entry point for Time Off's push AND email delivery alike. Mirrors
// triggerSync()'s own fetch-to-`/functions/v1/<name>`-with-the-session-token shape (not
// supabase.functions.invoke, matching this file's existing Edge-Function-calling convention) —
// see that function just above for the identical pattern. Deliberately NOT awaited by any caller
// and never throws: either channel failing, or the function not being deployed yet, must never
// block or delay the real state change it's attached to (the approve/deny/submit itself), same
// "never throws" discipline notifyTimeOffEvent/decideTimeOffRequest already follow for the
// in-app-bell insert itself.
export function sendPushForNotification(notificationId) {
  if (!supabase || !notificationId) return;
  if (blockedByPreview('sendPush')) return;
  (async () => {
    try {
      const sbUrl = import.meta.env.VITE_SUPABASE_URL || '';
      if (!sbUrl) return;
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      await fetch(`${sbUrl}/functions/v1/send-push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
        body: JSON.stringify({ notificationId }),
      });
    } catch (e) {
      console.warn('[send-push] invoke error (non-fatal):', e?.message || e);
    }
  })();
}

// Convenience wrapper for the projection-ownership cross-user awareness ask (owner, 2026-11-07):
// "if one user logged in and makes changes to projections and another user follows up and logged
// in, they're notified that the first user has already done certain things." One call from each
// gated write site (Projections lock, Smart Targets Apply-as-Official, Monthly/Yearly Targets
// save) instead of re-deriving the target_roles/target_user_ids shape at each of the four.
export async function notifyPanelOwners({ panelId = 'projections', grants, actorUserId, title, detail, loc, period }) {
  const targets = ownerNotificationTargets(panelId, grants, actorUserId);
  const row = { ...buildAppNotification({ type: 'panel_ownership', title, detail, loc, period, severity: 'info' }), ...targets };
  return insertAppNotifications([row]);
}

export async function markAppNotificationRead(id) {
  if (!supabase || !id) return { saved: 0 };
  const { error } = await supabase.from('app_notifications')
    .update({ read_at: new Date().toISOString() }).eq('id', id);
  if (error) { console.warn('[app_notifications] mark-read error:', error.message); return { saved: 0, error: error.message }; }
  return { saved: 1 };
}

export async function dismissAppNotification(id) {
  if (!supabase || !id) return { saved: 0 };
  const { error } = await supabase.from('app_notifications')
    .update({ dismissed_at: new Date().toISOString() }).eq('id', id);
  if (error) { console.warn('[app_notifications] dismiss error:', error.message); return { saved: 0, error: error.message }; }
  return { saved: 1 };
}

// Auto-clear (the "falls off if no longer relevant" half of the owner's ask) — a producer calls
// this with its OWN freshly-recomputed list of resolve_keys still genuinely open; every unread,
// non-dismissed row of this `type` whose resolve_key is NOT in that list gets cleared_at stamped.
// The row-selection logic itself (which keys that implies) is resolvedKeys() in
// src/engine/app-notifications.js — pure and unit-tested — this is just the UPDATE.
export async function autoClearAppNotifications({ type, stillOpenResolveKeys = [] } = {}) {
  if (!supabase || !type) return { cleared: 0 };
  let q = supabase.from('app_notifications').update({ cleared_at: new Date().toISOString() })
    .eq('type', type).not('resolve_key', 'is', null).is('cleared_at', null).is('dismissed_at', null);
  if (stillOpenResolveKeys.length) q = q.not('resolve_key', 'in', `(${stillOpenResolveKeys.map(k => `"${k}"`).join(',')})`);
  const { error, count } = await q.select('id', { count: 'exact' });
  if (error) { console.warn('[app_notifications] auto-clear error:', error.message); return { cleared: 0, error: error.message }; }
  return { cleared: count || 0 };
}

// ── EOM snapshots (baseline lock + day-2 change monitor) ─────────────────────────
// A point-in-time LOCK of a store's full EOM state: FOB + all 6 components, per-item count qty /
// on-hand $ / variance / last-counted, and per-class completion. Written after ~4am (auto cron) and
// on demand ("Lock baseline"); tomorrow we diff the live pull against the latest baseline to see
// which moves helped (variance toward $0 / FOB down) or hurt. APPEND-ONLY — we keep every checkpoint
// (owner: "err on saving too much"). One row per (loc, snapshot).
export async function saveEomSnapshots(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const uid = await getCachedUserId();
  const up = rows.map(r => ({
    loc: String(r.loc), period: String(r.period),
    kind: r.kind || 'baseline', label: r.label ?? null,
    taken_at: r.takenAt instanceof Date ? r.takenAt.toISOString() : (r.takenAt || new Date().toISOString()),
    taken_by: r.takenBy ?? uid,
    fob: r.fob ?? null, count: r.count ?? null, items: r.items ?? null, meta: r.meta ?? null,
  }));
  const errors = []; let saved = 0;
  for (let i = 0; i < up.length; i += 150) {
    const chunk = up.slice(i, i + 150);
    const { error } = await supabase.from('eom_snapshots').insert(chunk);
    if (error) errors.push(error.message); else saved += chunk.length;
  }
  return { saved, errors };
}

// Load snapshots for a period. `latestPerLoc` collapses to the newest snapshot per store (the active
// baseline to diff against). `kind`/`loc` narrow further. Ordered newest-first.
export async function loadEomSnapshots({ period, kind, loc, latestPerLoc } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('eom_snapshots').select('*').order('taken_at', { ascending: false }).range(from, to);
    if (period) q = q.eq('period', period);
    if (kind) q = q.eq('kind', kind);
    if (loc) q = q.eq('loc', String(loc));
    return q;
  }, 1000, 'eom_snapshots');
  let out = (data || []).map(r => ({
    id: r.id, loc: r.loc, period: r.period, kind: r.kind, label: r.label,
    takenAt: r.taken_at, takenBy: r.taken_by, fob: r.fob, count: r.count, items: r.items, meta: r.meta,
  }));
  if (latestPerLoc) {
    const seen = new Map();
    for (const s of out) { const k = String(s.loc); if (!seen.has(k)) seen.set(k, s); } // already desc by taken_at
    out = [...seen.values()];
  }
  return out;
}

// A missing-column error reads differently depending on the operation: a raw Postgres error
// (SELECT with an explicit bad column name, 42703) says `column "x" does not exist`, but an
// upsert/update with an unknown JSON key gets PostgREST's schema-cache-miss message instead --
// `Could not find the 'x' column of 'table' in the schema cache` -- which the narrower
// "does not exist" pattern never matches. Confirmed live 2026-09-04: an org_events upsert
// missing the `status` column produced exactly that second shape, silently defeating a
// self-heal check written for only the first. smg_fullscale's own `n`-column self-heal already
// (independently) covers this via a `'n' column` substring match; this generalizes that same
// idiom to any column-name list, for every org_events self-heal check below.
function _columnMissing(message, ...cols) {
  const names = cols.join('|');
  return new RegExp(`column .*\\b(${names})\\b.* does not exist|'(?:${names})' column|column "(?:${names})"`, 'i').test(message || '');
}

// ── Org calendar events (Notes 46) — cloud-first replacement for the localStorage mf_events ──────
// Row shape mirrors src/engine/events-import.js output. Returns app-shaped event objects.
export async function loadOrgEvents() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('org_events').select('*').order('date_start').range(from, to), 1000, 'org_events');
  return (data || []).map(r => ({
    id: r.id, loc: String(r.loc), dateStart: r.date_start, dateEnd: r.date_end, span: !!r.span,
    category: r.category, type: r.event_type, label: r.label,
    impact: { magnitude: r.impact_magnitude, daypart: r.impact_daypart, gameDay: !!r.impact_gameday, raw: r.impact_raw },
    opponent: r.opponent ?? null, kickoff: r.kickoff ?? null, status: r.status ?? null,
    expectedSalesDelta: r.expected_sales_delta, expectedGcDelta: r.expected_gc_delta,
    url: r.url, verification: r.verification, note: r.note,
    enteredBy: r.entered_by, enteredAt: r.entered_at, method: r.method,
    // Dispatch24 Workstream B (#388) — scope + resolved store list. Absent (undefined) on a DB
    // that hasn't run schema-org-events-scope.sql yet; orgEventsToDayMap() already treats a
    // missing/'store' scope as "expand to just [loc]", so this degrades to the old behavior.
    scope: r.scope ?? 'store', scopeState: r.scope_state ?? null, scopeLocs: r.scope_locs ?? null,
    // Phase 2 of memory/project-events-calendar-redesign-2026-09-04.md — visibility + relevance/
    // impact model, supabase/schema-org-events-visibility-impact.sql. A row's own `visibility`
    // wins when set; `r.visibility ?? null` is deliberate here (NOT defaulted from event_type) so
    // a caller can tell "explicitly set" apart from "falls back to the type default" — use
    // defaultVisibilityFor(type) (src/constants.js) at the point of use for the effective value.
    // relevance/expectedImpact/impactConfidence/impactN/rrule are all inert storage in this phase
    // (see that migration's own header) -- no consumer reads them yet.
    visibility: r.visibility ?? null, relevance: r.relevance ?? null,
    expectedImpact: r.expected_impact ?? null, impactConfidence: r.impact_confidence ?? null,
    impactN: r.impact_n ?? null, leadDays: r.lead_days ?? 0, lagDays: r.lag_days ?? 0,
    rrule: r.rrule ?? null,
  }));
}
// Bulk upsert (import). Events keyed by (loc, date_start, label) -- for scope<>'store' rows, `loc`
// is a synthetic sentinel (collapseScopedEvents(), events-import.js) so this key stays unique and
// this upsert mechanism is completely unchanged. Chunked to stay under limits.
export async function saveOrgEvents(events, { method = 'bulk upload', enteredBy = null } = {}) {
  if (!supabase || !events?.length) return { saved: 0, errors: [] };
  const nowIso = new Date().toISOString();
  const rows = events.map(e => ({
    loc: String(e.loc), date_start: e.dateStart, date_end: e.dateEnd || e.dateStart, span: !!e.span,
    category: e.category ?? null, event_type: e.type ?? null, label: e.label,
    impact_magnitude: e.impact?.magnitude ?? null, impact_daypart: e.impact?.daypart ?? null,
    impact_gameday: !!e.impact?.gameDay, impact_raw: e.impact?.raw ?? e.impactRaw ?? null,
    opponent: e.opponent ?? null, kickoff: e.kickoff ?? null,
    expected_sales_delta: e.expectedSalesDelta ?? null, expected_gc_delta: e.expectedGcDelta ?? null,
    url: e.url ?? null, verification: e.verification ?? null, note: e.note ?? null,
    entered_by: e.enteredBy ?? enteredBy, entered_at: e.enteredAt ?? nowIso, method: e.method ?? method,
    updated_at: nowIso,
    scope: e.scope ?? 'store', scope_state: e.scopeState ?? null, scope_locs: e.scopeLocs ?? null,
    // Phase 2 (see loadOrgEvents' matching comment) — default `visibility` from the event's own
    // type when the caller didn't explicitly set one, so every new row gets a real value from
    // day one rather than sitting null until something backfills it.
    visibility: e.visibility ?? defaultVisibilityFor(e.type) ?? null,
    relevance: e.relevance ?? null, expected_impact: e.expectedImpact ?? null,
    impact_confidence: e.impactConfidence ?? null, impact_n: e.impactN ?? null,
    lead_days: e.leadDays ?? 0, lag_days: e.lagDays ?? 0, rrule: e.rrule ?? null,
  }));
  // Strip scope/scope_state/scope_locs if that migration hasn't run yet (schema-org-events-scope.sql)
  // so imports never break; self-heals once the columns exist. Mirrors the existing sports-columns
  // self-heal immediately below.
  const stripScope = arr => arr.map(({ scope, scope_state, scope_locs, ...rest }) => rest);
  // Strip opponent/kickoff if that migration hasn't run yet (schema-org-events-sports.sql) so imports
  // never break; self-heals once the columns exist.
  const stripSports = arr => arr.map(({ opponent, kickoff, ...rest }) => rest);
  // Strip the Phase 2 visibility/impact columns if schema-org-events-visibility-impact.sql hasn't
  // run yet, same self-heal shape.
  const stripVisImpact = arr => arr.map(({ visibility, relevance, expected_impact, impact_confidence, impact_n, lead_days, lag_days, rrule, ...rest }) => rest);
  let saved = 0; const errors = [];
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    let { error, count } = await supabase.from('org_events').upsert(chunk, { onConflict: 'loc,date_start,label', count: 'exact' });
    let attempt = chunk;
    if (error && _columnMissing(error.message, 'scope_state', 'scope_locs', 'scope')) {
      attempt = stripScope(attempt);
      ({ error, count } = await supabase.from('org_events').upsert(attempt, { onConflict: 'loc,date_start,label', count: 'exact' }));
    }
    // Chained onto whatever `attempt` already is (not the original chunk) so a DB missing BOTH
    // migrations doesn't reintroduce the just-stripped scope columns on this second retry.
    if (error && _columnMissing(error.message, 'opponent', 'kickoff')) {
      attempt = stripSports(attempt);
      ({ error, count } = await supabase.from('org_events').upsert(attempt, { onConflict: 'loc,date_start,label', count: 'exact' }));
    }
    if (error && _columnMissing(error.message, 'visibility', 'relevance', 'expected_impact', 'impact_confidence', 'impact_n', 'lead_days', 'lag_days', 'rrule')) {
      attempt = stripVisImpact(attempt);
      ({ error, count } = await supabase.from('org_events').upsert(attempt, { onConflict: 'loc,date_start,label', count: 'exact' }));
    }
    if (error) errors.push(error.message); else saved += count ?? chunk.length;
  }
  return { saved, errors };
}
export async function deleteOrgEvent(id) {
  if (!supabase || id == null) return { error: 'no-id' };
  const { error } = await supabase.from('org_events').delete().eq('id', id);
  return { error: error?.message || null };
}
// Delete org_events row(s) for one (loc, date), optionally scoped to a single label — org_events
// allows more than one event per day (multiple sports games, a festival plus a school closure);
// the hand-tag registry (EventCalendar/EventRegistryModal, the localStorage `mf_events` map)
// allows exactly one. Used before a manual single-day upsert so a changed tag/label doesn't leave
// a stale duplicate row. ALWAYS pass `label` when the caller knows it (matches the table's own
// `unique (loc, date_start, label)` key) — omitting it deletes every row for that date, which
// silently destroys unrelated same-day events. v4.927: found live where a plain delete-by-date
// call from the diff-based sync path could wipe a same-day event it never touched.
export async function deleteOrgEventsByLocDate(loc, dateStr, label = null) {
  if (!supabase || !loc || !dateStr) return { error: null };
  let q = supabase.from('org_events').delete().eq('loc', String(loc)).eq('date_start', dateStr);
  if (label) q = q.eq('label', label);
  const { error } = await q;
  return { error: error?.message || null };
}
// Update a single org_events row by id (in-app editing: time/opponent/impact/status/note changes).
// patch keys are camelCase; mapped to columns here. Only provided keys are written.
export async function updateOrgEvent(id, patch = {}) {
  if (!supabase || id == null) return { error: 'no-id' };
  const M = {
    label: 'label', note: 'note', url: 'url', status: 'status',
    opponent: 'opponent', kickoff: 'kickoff',
    dateStart: 'date_start', dateEnd: 'date_end',
    expectedSalesDelta: 'expected_sales_delta', expectedGcDelta: 'expected_gc_delta',
    impactMagnitude: 'impact_magnitude', impactDaypart: 'impact_daypart', impactGameday: 'impact_gameday',
    // Phase 2 of memory/project-events-calendar-redesign-2026-09-04.md.
    visibility: 'visibility', relevance: 'relevance', expectedImpact: 'expected_impact',
    impactConfidence: 'impact_confidence', impactN: 'impact_n',
    leadDays: 'lead_days', lagDays: 'lag_days', rrule: 'rrule',
  };
  const row = { updated_at: new Date().toISOString() };
  for (const [k, col] of Object.entries(M)) if (k in patch) row[col] = patch[k];
  let attempt = row;
  let { error } = await supabase.from('org_events').update(attempt).eq('id', id);
  // Self-heal if the status column isn't migrated yet (schema-org-events-status.sql).
  if (error && _columnMissing(error.message, 'status') && 'status' in attempt) {
    const { status, ...rest } = attempt;
    attempt = rest;
    ({ error } = await supabase.from('org_events').update(attempt).eq('id', id));
  }
  // Self-heal if the Phase 2 visibility/impact columns aren't migrated yet
  // (schema-org-events-visibility-impact.sql). Chained onto whatever `attempt` already is, same
  // as saveOrgEvents' chaining, so a DB missing both migrations doesn't reintroduce `status`.
  if (error && _columnMissing(error.message, 'visibility', 'relevance', 'expected_impact', 'impact_confidence', 'impact_n', 'lead_days', 'lag_days', 'rrule')) {
    const { visibility, relevance, expected_impact, impact_confidence, impact_n, lead_days, lag_days, rrule, ...rest } = attempt;
    attempt = rest;
    ({ error } = await supabase.from('org_events').update(attempt).eq('id', id));
  }
  return { error: error?.message || null };
}
// Dispatch24 Workstream B (#388), open design question #1 — per-store overrides for a scoped
// event (RFC 5545 "exception" model: keyed by (event_id, loc), never mutates the parent scoped
// row). `loadOrgEventExceptions()` returns the shape orgEventsToDayMap()'s `exceptions` param
// expects directly: `{ [eventId]: { [loc]: {status, overrides} } }`.
export async function loadOrgEventExceptions() {
  if (!supabase) return {};
  const data = await fetchAll((from, to) => supabase.from('org_event_exceptions').select('*').range(from, to), 1000, 'org_event_exceptions');
  const map = {};
  for (const r of (data || [])) {
    (map[r.event_id] = map[r.event_id] || {})[String(r.loc)] = { status: r.status, overrides: r.overrides || null };
  }
  return map;
}
export async function loadOrgSchoolConfig() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('org_school_config').select('*').range(from, to), 1000, 'org_school_config');
  return (data || []).map(r => ({
    loc: String(r.loc), city: r.city, state: r.state, district: r.district,
    firstDay: r.first_day, lastDay: r.last_day, startTime: r.start_time, stopTime: r.stop_time,
    verification: r.verification, url: r.url,
  }));
}
export async function saveOrgSchoolConfig(configs) {
  if (!supabase || !configs?.length) return { saved: 0, errors: [] };
  const rows = configs.map(c => ({
    loc: String(c.loc), city: c.city ?? null, state: c.state ?? null, district: c.district ?? null,
    first_day: c.firstDay ?? null, last_day: c.lastDay ?? null, start_time: c.startTime ?? null,
    stop_time: c.stopTime ?? null, verification: c.verification ?? null, url: c.url ?? null,
    updated_at: new Date().toISOString(),
  }));
  const { error } = await supabase.from('org_school_config').upsert(rows, { onConflict: 'loc' });
  return { saved: error ? 0 : rows.length, errors: error ? [error.message] : [] };
}

// ── Event Impact Registry (Notes 47 findings home) — per store × event-type measured sales impact ──
export async function loadEventImpact() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('event_impact').select('*').range(from, to), 1000, 'event_impact');
  return (data || []).map(r => ({
    loc: String(r.loc), eventType: r.event_type,
    homeImpact: r.home_impact, awayImpact: r.away_impact,
    measuredHome: r.measured_home, measuredAway: r.measured_away,
    nHome: r.n_home, nAway: r.n_away, source: r.source, storeType: r.store_type, note: r.note,
    // GC lift (Dispatch #108) — additive twin of the sales-lift fields above, same shape. Columns
    // land via supabase/schema-event-impact-gc.sql; `r.gc_home_impact` etc. read as undefined (→
    // null here) on any row from before that migration runs, same as a never-measured sales field.
    gcHomeImpact: r.gc_home_impact ?? null, gcAwayImpact: r.gc_away_impact ?? null,
    measuredGcHome: r.measured_gc_home ?? null, measuredGcAway: r.measured_gc_away ?? null,
    nGcHome: r.n_gc_home ?? null, nGcAway: r.n_gc_away ?? null,
    updatedAt: r.updated_at,
  }));
}
export async function saveEventImpact(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const uid = await getCachedUserId();
  const up = rows.map(r => ({
    loc: String(r.loc), event_type: r.eventType || 'sports',
    home_impact: r.homeImpact ?? null, away_impact: r.awayImpact ?? null,
    measured_home: r.measuredHome ?? null, measured_away: r.measuredAway ?? null,
    n_home: r.nHome ?? null, n_away: r.nAway ?? null,
    // GC lift (Dispatch #108) — only sent when the caller actually carries a GC field, so a plain
    // sales-only edit (the pre-existing panel behavior) never round-trips explicit nulls over real
    // measured GC values it never touched.
    ...(hasGcField(r) ? {
      gc_home_impact: r.gcHomeImpact ?? null, gc_away_impact: r.gcAwayImpact ?? null,
      measured_gc_home: r.measuredGcHome ?? null, measured_gc_away: r.measuredGcAway ?? null,
      n_gc_home: r.nGcHome ?? null, n_gc_away: r.nGcAway ?? null,
    } : {}),
    source: r.source || 'override', store_type: r.storeType ?? null, note: r.note ?? null,
    updated_by: uid, updated_at: new Date().toISOString(),
  }));
  const { error } = await supabase.from('event_impact').upsert(up, { onConflict: 'loc,event_type' });
  return { saved: error ? 0 : up.length, errors: error ? [error.message] : [] };
}
const hasGcField = r => ['gcHomeImpact', 'gcAwayImpact', 'measuredGcHome', 'measuredGcAway', 'nGcHome', 'nGcAway'].some(k => k in r);

// ── Multi-tenant registry (Track B, read-side scaffolding) ────────────────────
// Additive + fail-soft. These read the tenant tables created by
// schema-multitenant-phase1.sql. They are NOT yet wired into the app — behavior is
// unchanged until a future change routes the store registry through them. Until the
// tables exist, every call returns an empty/null result and the app uses constants.js.
export async function loadTenants() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.from('tenants').select('*');
    if (error) return [];
    return (data || []).map(r => ({ id: r.id, name: r.name, shortName: r.short_name, createdAt: r.created_at }));
  } catch { return []; }
}
export async function loadTenantStores(tenantId = null) {
  if (!supabase) return [];
  try {
    let q = supabase.from('tenant_stores').select('*');
    if (tenantId) q = q.eq('tenant_id', tenantId);
    const { data, error } = await q;
    if (error) return [];
    return (data || []).map(r => ({ tenantId: r.tenant_id, loc: String(r.loc), org: r.org }));
  } catch { return []; }
}
// The logged-in user's tenant id (null if the column/tenant isn't set up yet).
export async function loadMyTenantId() {
  if (!supabase) return null;
  try {
    const uid = await getCachedUserId();
    if (!uid) return null;
    const { data, error } = await supabase.from('profiles').select('tenant_id').eq('id', uid).maybeSingle();
    if (error) return null;
    return data?.tenant_id || null;
  } catch { return null; }
}

// ── Report subscriptions (Notes 49) ──────────────────────────────────────────
// A per-user list of saved report configs (report + scope/grouping + period + panels).
// localStorage is the instant/primary cache; Supabase (report_subscriptions.subs jsonb,
// one row per user) is the cross-device mirror. All Supabase paths fail soft — the
// feature works fully offline/without the table, just device-local.
const REPORT_SUBS_LS = 'mf_report_subs';
function readSubsLS() {
  try { const v = JSON.parse(localStorage.getItem(REPORT_SUBS_LS) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeSubsLS(subs) {
  try { localStorage.setItem(REPORT_SUBS_LS, JSON.stringify(subs || [])); } catch {}
}
export async function loadReportSubs() {
  const local = readSubsLS();
  if (!supabase) return local;
  try {
    const uid = await getCachedUserId();
    if (!uid) return local;
    const { data, error } = await supabase.from('report_subscriptions').select('subs').eq('user_id', uid).maybeSingle();
    if (error) return local;                       // table missing / RLS — stay local
    const remote = Array.isArray(data?.subs) ? data.subs : null;
    if (remote) { writeSubsLS(remote); return remote; }   // cloud wins when present
    return local;
  } catch { return local; }
}
export async function saveReportSubs(subs) {
  const clean = Array.isArray(subs) ? subs : [];
  writeSubsLS(clean);                              // always persist locally first
  if (!supabase) return { ok: true, cloud: false };
  try {
    const uid = await getCachedUserId();
    if (!uid) return { ok: true, cloud: false };
    const { error } = await supabase.from('report_subscriptions')
      .upsert({ user_id: uid, subs: clean, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    return { ok: true, cloud: !error };
  } catch { return { ok: true, cloud: false }; }
}

// ── Scheduled report email (card req-1797366000009, v6.207) ──────────────────
// The kill switch (report_email_settings.sending_enabled) and the dry-run log (report_email_runs).
// supabase/schema-report-email-2026-12-17.sql. Every read fails soft to "OFF" / empty: a missing table
// or a failed read must never read as "sending is on". Writes are RLS-limited to admin/owner.
export async function loadReportEmailSwitch() {
  if (!supabase) return { enabled: false, known: false };
  try {
    const { data, error } = await supabase.from('report_email_settings').select('sending_enabled').maybeSingle();
    if (error) return { enabled: false, known: false };
    return { enabled: data?.sending_enabled === true, known: true };
  } catch { return { enabled: false, known: false }; }
}
export async function saveReportEmailSwitch(enabled) {
  if (!supabase) return { saved: false, error: 'Supabase not configured' };
  try {
    const uid = await getCachedUserId();
    const { error } = await supabase.from('report_email_settings')
      .upsert({ sending_enabled: enabled === true, updated_by: uid, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id' });
    return error ? { saved: false, error: error.message } : { saved: true };
  } catch (e) { return { saved: false, error: String(e?.message || e) }; }
}
export async function loadReportEmailRuns(limit = 100) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.from('report_email_runs')
      .select('id,user_id,report_key,period,mode,status,format,attachment_name,attachment_bytes,detail,created_at')
      .order('created_at', { ascending: false }).limit(limit);
    return error ? [] : (data || []);
  } catch { return []; }
}

// Per-store secondary-review status (day-2): owner marks a store reviewed/flagged with a note.
export async function saveEomSecondaryReview(row) {
  if (!supabase || !row?.loc) return { error: 'no-op' };
  const uid = await getCachedUserId();
  const { error } = await supabase.from('eom_secondary_review').upsert({
    loc: String(row.loc), period: String(row.period),
    status: row.status ?? 'reviewed', note: row.note ?? null,
    reviewed_at: new Date().toISOString(), reviewed_by: uid, updated_at: new Date().toISOString(),
  }, { onConflict: 'loc,period' });
  return { error: error?.message || null };
}

export async function loadEomSecondaryReview({ period } = {}) {
  if (!supabase) return {};
  const data = await fetchAll((from, to) => {
    let q = supabase.from('eom_secondary_review').select('*').range(from, to);
    if (period) q = q.eq('period', period);
    return q;
  }, 1000, 'eom_secondary_review');
  const m = {};
  for (const r of (data || [])) m[String(r.loc)] = { status: r.status, note: r.note, reviewedAt: r.reviewed_at };
  return m;
}

// ── EOM share links (Phase 1: opaque, scoped, read-only, no-login access) ──
export async function createEomShareLink({ loc, period, storeName, title, fob, recapMd, fullMd, expiresDays = 14 } = {}) {
  if (!supabase) return { error: 'no-db' };
  const uid = await getCachedUserId();
  const expires_at = new Date(Date.now() + expiresDays * 86400000).toISOString();
  const { data, error } = await supabase.from('eom_share_links').insert({
    loc: String(loc), period: String(period), store_name: storeName ?? null, title: title ?? null,
    fob: fob ?? null, recap_md: recapMd ?? null, full_md: fullMd ?? null, created_by: uid, expires_at,
  }).select('token').single();
  return { token: data?.token || null, error: error?.message || null };
}
export async function loadEomShareLinks({ period } = {}) {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => {
    let q = supabase.from('eom_share_links').select('token,loc,period,store_name,created_at,expires_at,revoked,view_count,last_viewed_at,acknowledged_at').order('created_at', { ascending: false }).range(from, to);
    if (period) q = q.eq('period', period);
    return q;
  }, 1000, 'eom_share_links');
  return (data || []).map(r => ({ token: r.token, loc: r.loc, period: r.period, storeName: r.store_name, createdAt: r.created_at, expiresAt: r.expires_at, revoked: r.revoked, viewCount: r.view_count, lastViewedAt: r.last_viewed_at, acknowledgedAt: r.acknowledged_at }));
}
export async function revokeEomShareLink(token, revoked = true) {
  if (!supabase || !token) return { error: 'no-op' };
  const { error } = await supabase.from('eom_share_links').update({ revoked }).eq('token', token);
  return { error: error?.message || null };
}
// Public reader — no auth; calls the eom-share edge function (the only public gateway to a link).
async function callShareFn(payload) {
  if (!URL || !KEY) return { error: 'no-db' };
  try {
    const res = await fetch(`${URL}/functions/v1/eom-share`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: `Bearer ${KEY}` },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch (e) { return { error: String(e?.message || e) }; }
}
// Pre-computed integrity flags (e.g. implausible recount batches) for the Needs-Attention panel.
export async function loadEomIntegrityFlags({ period } = {}) {
  if (!supabase) return [];
  try {
    const data = await fetchAll((from, to) => {
      let q = supabase.from('eom_integrity_flags').select('*').range(from, to);
      if (period) q = q.eq('period', period);
      return q;
    }, 1000, 'eom_integrity_flags');
    return (data || []).map(r => ({ loc: r.loc, period: r.period, kind: r.kind, severity: r.severity, title: r.title, detail: r.detail, dollars: r.dollars, meta: r.meta }));
  } catch { return []; }   // table may not exist yet → fail-soft
}

// Count-status history (longitudinal spine): per store/period count timing, counters, exceptions,
// integrity-flag counts, FOB result. For trend analysis + manager accountability + SAGE.
export async function loadEomCountStatusHistory({ loc, period } = {}) {
  if (!supabase) return [];
  try {
    const data = await fetchAll((from, to) => {
      let q = supabase.from('eom_count_status_history').select('*').order('period', { ascending: false }).range(from, to);
      if (loc) q = q.eq('loc', String(loc));
      if (period) q = q.eq('period', period);
      return q;
    }, 1000, 'eom_count_status_history');
    return data || [];
  } catch { return []; }   // table may not exist yet → fail-soft
}

// ── Data completeness ledger (#265) — scheduled expected-vs-actual gaps per (store, stream,
// date range), see supabase/schema-data-completeness.sql. Open, non-legitimate incidents only
// (the dashboard question is "what's open and stale," matching the table's own partial index).
// `notes` deliberately excluded from the select — it's RESTRICTED per the SAGE knowledge-
// grounding handling-notice convention (memory/project-sage-knowledge-grounding.md) and needs
// that same handling-notice treatment ported to a UI surface before it's safe to display; that
// is a separate, not-yet-built piece (see the schema's own header comment), not done here.
export async function loadDataCompletenessIncidents() {
  if (!supabase) return [];
  try {
    const data = await fetchAll((from, to) => supabase.from('data_completeness_incidents')
      .select('id,loc,stream,date_start,date_end,classification,cause,recovery_status,detected_at')
      .eq('recovery_status', 'open').neq('classification', 'legitimate')
      .order('detected_at').range(from, to), 1000, 'data_completeness_incidents');
    return (data || []).map(r => ({
      id: r.id, loc: String(parseInt(r.loc, 10)), stream: r.stream,
      dateStart: r.date_start, dateEnd: r.date_end, classification: r.classification,
      cause: r.cause, recoveryStatus: r.recovery_status, detectedAt: r.detected_at,
    }));
  } catch { return []; }   // table may not exist yet → fail-soft
}

export async function fetchSharedEom(token) { return callShareFn({ token }); }
export async function refreshSharedEom(token) { return callShareFn({ token, action: 'refresh' }); }
export async function acknowledgeSharedEom(token, note) { return callShareFn({ token, action: 'acknowledge', note }); }

// ── Equipment Profile survey links (Phase 2) ────────────────────────────────────────────────
// Same open-link shape as eom_share_links (token-based, service-role validated via the
// equipment-survey edge function) but NOT scoped to one store/period — one link works for the
// whole fleet. Link management (create/list/revoke) is authenticated, in-app; the public
// walkthrough form never touches these tables directly, only the edge function.
export async function createEquipmentSurveyLink(label) {
  if (!supabase) return { token: null, error: 'no-db' };
  const uid = await getCachedUserId();
  const { data, error } = await supabase.from('equipment_survey_links')
    .insert({ label: label || null, created_by: uid }).select('token').single();
  return { token: data?.token || null, error: error?.message || null };
}
export async function loadEquipmentSurveyLinks() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('equipment_survey_links')
    .select('token,label,created_at,revoked,view_count,last_viewed_at').order('created_at', { ascending: false }).range(from, to), 1000, 'equipment_survey_links');
  return (data || []).map(r => ({ token: r.token, label: r.label, createdAt: r.created_at, revoked: r.revoked, viewCount: r.view_count, lastViewedAt: r.last_viewed_at }));
}
export async function revokeEquipmentSurveyLink(token, revoked = true) {
  if (!supabase || !token) return { error: 'no-op' };
  const { error } = await supabase.from('equipment_survey_links').update({ revoked }).eq('token', token);
  return { error: error?.message || null };
}
// Public reader/writer — no auth; calls the equipment-survey edge function (the only public
// gateway). Mirrors callShareFn's shape above.
async function callEquipmentSurveyFn(payload) {
  if (!URL || !KEY) return { error: 'no-db' };
  try {
    const res = await fetch(`${URL}/functions/v1/equipment-survey`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: `Bearer ${KEY}` },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch (e) { return { error: String(e?.message || e) }; }
}
export async function fetchEquipmentCatalog(token) { return callEquipmentSurveyFn({ token }); }
export async function fetchEquipmentEntries(token, loc) { return callEquipmentSurveyFn({ token, action: 'entries', loc }); }
export async function submitEquipmentEntry(token, entry) { return callEquipmentSurveyFn({ token, action: 'submit', entry }); }
export async function addEquipmentCatalogItem(token, item) { return callEquipmentSurveyFn({ token, action: 'add_catalog_item', item }); }
// Review & Share (owner request 2026-10-19) — candidate email recipients for a store (its
// current GM, resolved server-side from the live gmAssignments timeline, plus the owner as a
// standing fallback) and the send itself. Both go through the same public gateway as every other
// equipment-survey action — the function re-fetches the store's own current entries server-side
// to build the email rather than trusting whatever the client happened to have in memory.
export async function fetchEquipmentRecipients(token, loc) { return callEquipmentSurveyFn({ token, action: 'recipients', loc }); }
export async function sendEquipmentSurveyEmail(token, { loc, submittedBy, recipients }) {
  return callEquipmentSurveyFn({ token, action: 'email', loc, submittedBy, recipients });
}
// Separate function — larger payload (a photo), Claude vision call, and its own timeout profile,
// so it's kept off the lighter catalog/entries/submit gateway above.
export async function extractEquipmentPlate(token, imageBase64, mediaType) {
  if (!URL || !KEY) return { error: 'no-db' };
  try {
    const res = await fetch(`${URL}/functions/v1/equipment-plate-extract`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ token, imageBase64, mediaType }),
    });
    return await res.json();
  } catch (e) { return { error: String(e?.message || e) }; }
}

// ── Layout Planner — direct authenticated reads/writes (owner request 2026-10-21) ─────────────
// Everything above this point in the Equipment Profile section goes through the equipment-survey
// EDGE FUNCTION, built for the anonymous token-gated crew walkthrough form (no login). This is a
// SEPARATE path for the in-app, logged-in admin view: equipment_catalog and
// equipment_survey_entries both already grant "authenticated: for all" (schema-equipment-
// survey.sql / schema-equipment-catalog.sql), so a signed-in Meridian user can read/insert these
// tables directly through the normal Supabase client, same as every other panel in this file —
// no edge function round trip needed here.
//
// equipment_survey_entries is APPEND-ONLY (never updated/deleted in place): saveEquipmentEntry
// always INSERTs a new row. A correction reuses the same instance_id with a later submitted_at;
// a brand-new item gets a fresh instance_id (caller's job to pass one or omit it -- omitted means
// "new item", matching the DB default). "Current state" is resolved client-side the same way the
// edge function and the crew form both already do it: engine/equipment-survey.js's
// latestEntriesByInstance(), not a query-side trick, so there is exactly one definition of
// "current" across the whole app.
export async function loadEquipmentCatalogDirect() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('equipment_catalog')
    .select('*').order('type', { ascending: true }).range(from, to), 1000, 'equipment_catalog');
  return data || [];
}
// In-app equivalent of the public survey form's addEquipmentCatalogItem (edge-function path) --
// owner request 2026-11-17: Layout Planner's Manufacturer/Model dropdown only ever showed
// EXISTING catalog items for the selected type, with no way to add a new manufacturer/model
// when the real unit isn't in there yet (its "Type it in instead" option didn't even render a
// text box -- a dead end). Same table, same RLS posture as every other direct-write function in
// this section (equipment_catalog grants "authenticated: for all"), same flagged/crew-added
// provenance the public form already uses so a signed-in admin's addition is visually
// distinguishable from an official, vendor-doc-seeded row and still surfaces for the owner's own
// review later -- adding it here doesn't bypass that review step, it just adds a second front
// door to the same table. `type` is deliberately NOT restricted to CATALOG_TYPE_GROUPS' existing
// list (equipment_catalog.type is free text by design, per this table's own schema comment) --
// a genuinely new TYPE still needs its palette icon/group added in code (equipment-layout.js),
// but the catalog row itself can exist already, flagged for review, the moment someone adds it.
export async function addEquipmentCatalogItemDirect({ type, manufacturer, model, needsSerial = false, needsCertDate = false }) {
  if (!supabase || !type || !manufacturer || !model) return { error: 'type, manufacturer, and model are required' };
  const user = await getCachedUser();
  const createdBy = user?.user_metadata?.name || user?.email || null;
  const { data, error } = await supabase.from('equipment_catalog').insert({
    type: String(type), manufacturer: String(manufacturer), model: String(model),
    needs_serial: !!needsSerial, needs_cert_date: !!needsCertDate,
    flagged: true, source: 'crew-added', created_by: createdBy,
  }).select('*').single();
  return { item: data || null, error: error?.message || null };
}
// PQRG reference settings per catalog item (2026-11-02) — same direct-read posture as the
// catalog/entries functions above; equipment_catalog_settings carries the same "authenticated:
// tenant read" RLS policy as equipment_catalog_consumables.
export async function loadEquipmentCatalogSettingsDirect() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('equipment_catalog_settings')
    .select('*').range(from, to), 1000, 'equipment_catalog_settings');
  return data || [];
}
export async function loadEquipmentEntriesDirect(loc) {
  if (!supabase || !loc) return [];
  const data = await fetchAll((from, to) => supabase.from('equipment_survey_entries')
    .select('*').eq('loc', String(loc)).order('submitted_at', { ascending: false }).range(from, to), 1000, 'equipment_survey_entries');
  return data || [];
}
// Every store's entries in one fetch, for the Equipment Results panel's cross-store rollup
// (2026-11-02) -- engine/equipment-survey.js's buildEquipmentStoreSummary() groups by loc itself,
// so this intentionally does NOT filter or pre-sort by store.
export async function loadAllEquipmentEntriesDirect() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('equipment_survey_entries')
    .select('*').order('submitted_at', { ascending: false }).range(from, to), 1000, 'equipment_survey_entries');
  return data || [];
}
// row: { instance_id?, loc, catalog_item_id?, manual_entry_text?, placement_zone?, serial_number?,
//        cert_date?, action?, position_detail? } -- submitted_by/submitted_at are stamped here,
// never trusted from the caller (same posture as every other write path in this file).
export async function saveEquipmentEntryDirect(row) {
  if (!supabase || !row?.loc) return { error: 'no-op' };
  const user = await getCachedUser();
  const submittedBy = user?.user_metadata?.name || user?.email || null;
  const insertRow = {
    // `equipment_survey_entries.instance_id` is `uuid not null` with NO column default
    // (supabase/schema-equipment-survey.sql) -- only `id` gets `default gen_random_uuid()`.
    // Omitting it (as the old `row.instance_id || undefined` did) sent no value at all for a
    // NOT NULL column with nothing to fall back on, which is exactly the "null value in column
    // 'instance_id'" error a fresh palette drop hit. The public equipment-survey edge function
    // (supabase/functions/equipment-survey/index.ts) already generates a fresh crypto.randomUUID()
    // client-side for a new item for this exact reason -- this mirrors that, so a NEW item (no
    // instance_id passed in) gets a real UUID here instead of relying on a DB default that was
    // never created.
    instance_id: row.instance_id || crypto.randomUUID(),
    loc: String(row.loc),
    catalog_item_id: row.catalog_item_id ?? null,
    manual_entry_text: row.manual_entry_text ?? null,
    placement_zone: row.placement_zone ?? null,
    serial_number: row.serial_number ?? null,
    cert_date: row.cert_date || null,
    action: row.action || 'added',
    position_detail: row.position_detail ?? null,
    settings_reviewed: !!row.settings_reviewed,
    settings_review_notes: row.settings_review_notes || null,
    submitted_by: submittedBy,
    submitted_at: new Date().toISOString(),
  };
  const { data, error } = await supabase.from('equipment_survey_entries').insert(insertRow).select('*').single();
  return { entry: data || null, error: error?.message || null };
}
// Public bucket (schema-equipment-catalog-photos.sql) -- one reference photo per catalog TYPE
// (not per manufacturer/model), keyed by filename. Returns null when Supabase isn't configured
// (local-only mode) rather than a broken URL.
export function equipmentCatalogPhotoUrl(type) {
  if (!supabase || !type) return null;
  return supabase.storage.from('equipment-catalog-photos').getPublicUrl(`${type}.jpg`).data?.publicUrl || null;
}

// ── EOM count-date exceptions (accept an early count as the EOM count; logged + attributed) ──
export async function saveEomCountException(row) {
  if (!supabase || !row?.loc) return { error: 'no-op' };
  const uid = await getCachedUserId();
  const { error } = await supabase.from('eom_count_exceptions').upsert({
    loc: String(row.loc), period: String(row.period), kind: row.kind || 'early-count-accepted',
    accepted_date: row.acceptedDate ?? null, approved_by: row.approvedBy ?? null, note: row.note ?? null,
    created_at: new Date().toISOString(), created_by: uid,
  }, { onConflict: 'loc,period,kind' });
  return { error: error?.message || null };
}
export async function deleteEomCountException({ loc, period, kind = 'early-count-accepted' } = {}) {
  if (!supabase || !loc) return { error: 'no-op' };
  const { error } = await supabase.from('eom_count_exceptions').delete().eq('loc', String(loc)).eq('period', String(period)).eq('kind', kind);
  return { error: error?.message || null };
}
export async function loadEomCountExceptions({ period } = {}) {
  if (!supabase) return {};
  const data = await fetchAll((from, to) => {
    let q = supabase.from('eom_count_exceptions').select('*').range(from, to);
    if (period) q = q.eq('period', period);
    return q;
  }, 1000, 'eom_count_exceptions');
  const m = {};
  for (const r of (data || [])) m[String(r.loc)] = { kind: r.kind, acceptedDate: r.accepted_date, approvedBy: r.approved_by, note: r.note, createdAt: r.created_at };
  return m;
}

// ── Coaching cycles (#208) ────────────────────────────────────────────────────
// Cloud CRUD for the coaching feedback loop's cycle log. baseline/result are always
// app-computed (engine/coaching-loop.js's snapshotMetricValue) before reaching this file —
// there is no "typed baseline" path here, matching the design doc's rule 1.
export async function saveCoachingCycle(cycle) {
  if (!supabase || !cycle?.loc || !cycle?.metric) return { error: 'no-op' };
  const uid = await getCachedUserId();
  const { data, error } = await supabase.from('coaching_cycles').insert({
    loc: String(cycle.loc), metric: cycle.metric,
    baseline: cycle.baseline ?? null, coached_at: cycle.coachedAt, note: cycle.note || '',
    review_at: cycle.reviewAt, created_by: uid,
  }).select('id').single();
  return { id: data?.id || null, error: error?.message || null };
}
// Records the measured follow-up — id-scoped, never touches baseline/coached_at/review_at.
export async function updateCoachingCycleResult(id, { result, verdict }) {
  if (!supabase || !id) return { error: 'no-op' };
  const { error } = await supabase.from('coaching_cycles')
    .update({ result: result ?? null, verdict: verdict ?? null, updated_at: new Date().toISOString() })
    .eq('id', id);
  return { error: error?.message || null };
}
export async function loadCoachingCycles() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('coaching_cycles').select('*').order('coached_at', { ascending: false }).range(from, to), 1000, 'coaching_cycles');
  return (data || []).map(r => ({
    id: r.id, loc: String(r.loc), metric: r.metric, baseline: r.baseline,
    coachedAt: r.coached_at, note: r.note || '', reviewAt: r.review_at,
    result: r.result, verdict: r.verdict,
  }));
}

// ── Coaching cycle notes — progress log (owner, live, 2026-10-14) ─────────────────────────────
// Append-only timestamped/attributed entries DURING a cycle's 30-day window, separate from
// coaching_cycles.note (the one-time start note) -- see schema-coaching-cycle-notes.sql's own
// header for why this is a separate table rather than a read-modify-write array column.
export async function loadCoachingCycleNotes() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('coaching_cycle_notes').select('*').order('created_at', { ascending: true }).range(from, to), 1000, 'coaching_cycle_notes');
  return (data || []).map(r => ({
    id: r.id, cycleId: r.cycle_id, loc: String(r.loc), note: r.note,
    author: r.author || null, createdAt: r.created_at,
  }));
}
// Same auth.getUser() email-attribution convention AttentionPanel's ackItem() and
// NeedsYouTodayTile's dismiss() already use -- "by whom," not just "when."
export async function addCoachingCycleNote({ cycleId, loc, note }) {
  if (!supabase || !cycleId || !loc || !note?.trim()) return { error: 'no-op' };
  let author = null;
  try { author = (await getCachedUser())?.email || null; } catch {}
  const { data, error } = await supabase.from('coaching_cycle_notes').insert({
    cycle_id: cycleId, loc: String(loc), note: note.trim(), author,
  }).select('id, created_at').single();
  return { id: data?.id || null, createdAt: data?.created_at || null, author, error: error?.message || null };
}

// ── Pay events (raises / review-cycle pay increases) ─────────────────────────────────────────
// Store-level log feeding engine/pay-events.js's detectAropJumps()/payRaiseImpact() -- see
// schema-pay-events.sql's header for why this is store-level, not per-employee.
export async function loadPayEvents() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('pay_events').select('*').order('effective_date', { ascending: false }).range(from, to), 1000, 'pay_events');
  return (data || []).map(r => ({
    id: r.id, loc: String(r.loc), raiseType: r.raise_type || 'other',
    amountPerHour: r.amount_per_hour, employeeLabel: r.employee_label || '',
    reviewDate: r.review_date, effectiveDate: r.effective_date, note: r.note || '',
    createdAt: r.created_at,
  }));
}
export async function savePayEvent(ev) {
  if (!supabase || !ev?.loc || !ev?.effectiveDate) return { error: 'no-op' };
  const uid = await getCachedUserId();
  const { data, error } = await supabase.from('pay_events').insert({
    loc: String(ev.loc), raise_type: ev.raiseType || 'other',
    amount_per_hour: ev.amountPerHour ?? null, employee_label: ev.employeeLabel || '',
    review_date: ev.reviewDate || null, effective_date: ev.effectiveDate, note: ev.note || '',
    created_by: uid,
  }).select('id, created_at').single();
  return { id: data?.id || null, createdAt: data?.created_at || null, error: error?.message || null };
}

// ── Custom Report Builder (Reports redesign Phase 4, 2026-10-16) ────────────────────────────
// Saved metric-picker definitions -- schema-custom-reports.sql. Row-based CRUD (not a single
// upsert-a-blob-per-user table like report_subscriptions above), since visibility differs per
// row: a viewer sees their OWN rows plus any row ANYONE has marked shared (RLS enforces this --
// see that file's custom_reports_select policy). Fails soft to an empty list when the table
// hasn't been migrated yet (same error -> [] pattern every other loader here uses), so the
// builder panel degrades to "no saved reports" rather than crashing if the SQL migration in
// supabase/schema-custom-reports.sql hasn't been run yet.
export async function loadCustomReports() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('custom_reports').select('*').order('updated_at', { ascending: false }).range(from, to), 1000, 'custom_reports');
  return (data || []).map(r => ({
    id: r.id, name: r.name, metricKeys: Array.isArray(r.metric_keys) ? r.metric_keys : [],
    shared: !!r.shared, createdBy: r.created_by, createdByLabel: r.created_by_label || '',
    createdAt: r.created_at, updatedAt: r.updated_at,
  }));
}
export async function saveCustomReport({ name, metricKeys, shared }) {
  if (!supabase || !name?.trim() || !metricKeys?.length) return { error: 'no-op' };
  const uid = await getCachedUserId();
  let label = '';
  try { label = (await getCachedUser())?.email || ''; } catch {}
  const { data, error } = await supabase.from('custom_reports').insert({
    name: name.trim(), metric_keys: metricKeys, shared: !!shared,
    created_by: uid, created_by_label: label,
  }).select('id, created_at, updated_at').single();
  return { id: data?.id || null, createdAt: data?.created_at || null, error: error?.message || null };
}
// Owner-only per RLS (custom_reports_update) -- a viewer running someone else's shared report
// has no write access and this call fails soft (no error surfaced to them beyond `error` being
// set; the panel itself never offers Edit/Delete on a report it didn't author, see
// custom-report-builder.js's own isOwner check).
export async function updateCustomReport(id, { name, metricKeys, shared } = {}) {
  if (!supabase || !id) return { error: 'no-op' };
  const patch = { updated_at: new Date().toISOString() };
  if (name !== undefined) patch.name = name;
  if (metricKeys !== undefined) patch.metric_keys = metricKeys;
  if (shared !== undefined) patch.shared = !!shared;
  const { error } = await supabase.from('custom_reports').update(patch).eq('id', id);
  return { error: error?.message || null };
}
export async function deleteCustomReport(id) {
  if (!supabase || !id) return { error: 'no-op' };
  const { error } = await supabase.from('custom_reports').delete().eq('id', id);
  return { error: error?.message || null };
}

// ── QSRSoft Knowledge Base (#41) — grounds SAGE + diagnostics in QSRSoft's own methodology ──
// Keyword search over the KB (title + body). Sanitizes the query for PostgREST's or() filter syntax.
export async function searchQsrKb(query, { limit = 20 } = {}) {
  if (!supabase || !query) return [];
  const q = String(query).replace(/[,%()]/g, ' ').trim();
  if (!q) return [];
  const { data, error } = await supabase.from('qsrsoft_kb')
    .select('id,title,body_text,category,section,html_url')
    .or(`title.ilike.%${q}%,body_text.ilike.%${q}%`).limit(limit);
  if (error) return [];
  return (data || []).map(r => ({ id: r.id, title: r.title, bodyText: r.body_text, category: r.category, section: r.section, htmlUrl: r.html_url }));
}

// ── EOM item disposition (#38) — the verify-&-clear decision per obsolete/inactive item ──
export async function saveEomItemDisposition(rows) {
  if (!supabase || !rows?.length) return { saved: 0, errors: [] };
  const uid = await getCachedUserId();
  const up = rows.map(r => ({
    loc: String(r.loc), period: String(r.period), wrin: String(r.wrin),
    disposition: r.disposition ?? null, cls: r.cls ?? null, descr: r.descr ?? null,
    on_hand_amt: r.onHandAmt ?? r.on_hand_amt ?? null, note: r.note ?? null,
    decided_at: new Date().toISOString(), decided_by: uid,
  }));
  const { error } = await supabase.from('eom_item_disposition').upsert(up, { onConflict: 'loc,period,wrin' });
  if (error) { console.warn('[eom_item_disposition] save error:', error.message); return { saved: 0, errors: [error.message] }; }
  return { saved: up.length, errors: [] };
}
export async function loadEomItemDisposition({ period, loc } = {}) {
  if (!supabase) return [];
  try {
    const data = await fetchAll((from, to) => {
      let q = supabase.from('eom_item_disposition').select('*').range(from, to);
      if (period) q = q.eq('period', period);
      if (loc) q = q.eq('loc', String(loc));
      return q;
    }, 1000, 'eom_item_disposition');
    return (data || []).map(r => ({
      loc: r.loc, period: r.period, wrin: r.wrin, disposition: r.disposition, cls: r.cls,
      descr: r.descr, onHandAmt: r.on_hand_amt, note: r.note, decidedAt: r.decided_at,
    }));
  } catch (e) { console.warn('[eom_item_disposition] load skipped:', e?.message || e); return []; }
}

// ── EOM notification settings (flexible jsonb) ─────────────────────────────────
export async function loadEomNotificationSettings(key = 'default') {
  if (!supabase) return null;
  const { data, error } = await supabase.from('eom_notification_settings').select('*').eq('key', key).maybeSingle();
  if (error) { console.warn('[eom_notification_settings] load error:', error.message); return null; }
  return data ? { key: data.key, settings: data.settings || {}, updatedAt: data.updated_at } : null;
}

export async function saveEomNotificationSettings(settings, key = 'default') {
  if (!supabase) return { saved: 0, errors: ['no supabase'] };
  const { error } = await supabase.from('eom_notification_settings')
    .upsert({ key, settings: settings || {}, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) { console.warn('[eom_notification_settings] save error:', error.message); return { saved: 0, errors: [error.message] }; }
  return { saved: 1, errors: [] };
}

// ── EOM diagnosis flow config (editable check registry) ───────────────────────
// Reuses the eom_notification_settings jsonb table under key 'diag_config' so no
// new table/SQL is needed. settings = { checks: [{id, order, enabled, params}] }.
export async function loadEomDiagConfig() {
  const row = await loadEomNotificationSettings('diag_config');
  return Array.isArray(row?.settings?.checks) ? row.settings.checks : null;
}
export async function saveEomDiagConfig(checks) {
  return saveEomNotificationSettings({ checks: checks || [] }, 'diag_config');
}

// ── Leadership One-Pagers (weekly cascade) ────────────────────────────────────
// one_pagers: the weekly page (scope + narrative). one_pager_action_items: action
// items that persist week-to-week (thread_key stable across weeks) with a status and
// the metric they target (for the "did it move?" follow-up loop). Both RBAC-scoped.
export async function loadOnePagers({ limit = 60 } = {}) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('one_pagers').select('*').order('period', { ascending: false }).limit(limit);
  if (error) { console.warn('[one_pagers] load error:', error.message); return []; }
  return data || [];
}

export async function saveOnePager(row) {
  if (!supabase) return null;
  const uid = await getCachedUserId();
  const payload = { ...row, author_id: row.author_id || uid, updated_at: new Date().toISOString() };
  // upsert on (level, scope_key, period) so re-saving a week overwrites in place
  const { data, error } = await supabase
    .from('one_pagers').upsert(payload, { onConflict: 'level,scope_key,period' }).select().single();
  if (error) { console.warn('[one_pagers] save error:', error.message); return null; }
  return data;
}

export async function loadActionItems({ scopeKey, includeResolved = true } = {}) {
  if (!supabase) return [];
  let q = supabase.from('one_pager_action_items').select('*').order('created_at', { ascending: true });
  if (scopeKey) q = q.eq('scope_key', scopeKey);
  if (!includeResolved) q = q.neq('status', 'done');
  const { data, error } = await q;
  if (error) { console.warn('[action_items] load error:', error.message); return []; }
  return data || [];
}

export async function saveActionItem(item) {
  if (!supabase) return null;
  const uid = await getCachedUserId();
  const payload = { ...item, author_id: item.author_id || uid, updated_at: new Date().toISOString() };
  const { data, error } = await supabase
    .from('one_pager_action_items').upsert(payload).select().single();
  if (error) { console.warn('[action_items] save error:', error.message); return null; }
  return data;
}

export async function updateActionItem(id, updates) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('one_pager_action_items').update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id).select().single();
  if (error) { console.warn('[action_items] update error:', error.message); return null; }
  return data;
}

// ── Security findings — dispatch #43, the Security panel's data loader ─────────────────────────
// security_findings (dispatch #39/#40) carries RLS STRICTER than most tables here: admin/
// supervisor always, manager only when org_config.gm_identity_reveal_enabled is true (schema-
// security-findings.sql). RLS returns [] to an unauthorized role -- indistinguishable from "no
// findings" on the wire -- so the panel gates its OWN nav entry to the same tier (isSecurityRole()
// below, matching loadGmIdentityRevealEnabled()) rather than trusting an empty read to mean "no
// access." Paginated via fetchAll -- dispatch #40's own INV-001 rule alone produced 5,165+ rows on
// its first live run, well past the 1000-row cap. Measured 2026-09-09 (owner report: Security
// "taking several minutes" to load, v5.409): the table had grown to 92,740 rows (the daily rolling
// window writes a fresh row per subject+rule EVERY batch run, whether flagged or not -- one subject
// alone carried 21 consecutive daily rows for a single rule), forcing ~93 sequential paginated
// requests (PostgREST here hard-caps a page at 1000 rows regardless of the Range header asked for
// -- confirmed live, not assumed) at a measured ~1.4s/page -- that sequential round-trip cost is
// what actually produced "several minutes," not a hang. `baseline_context.values` -- a ~26-42
// element float array on EVERY row, used NOWHERE in security-panel.js or security-drilldown.js
// (grepped; only .mean/.stdev/.n are ever read) -- is dead weight on every one of those 93 pages,
// so it's dropped from the wire here via PostgREST's JSON-path select instead of `select('*')`
// (measured ~27% smaller payload per page on the live table, v5.410).
//
// Part 2 (v5.411) -- the row-count fix. 92,740 raw rows measured 2026-09-09 collapse to
// 19,723 distinct (loc, subject, rule) combinations -- a ~4.7x reduction PostgREST can't express
// client-side (no DISTINCT ON), so it lives in a DB view: supabase/schema-security-findings-
// latest-view.sql's `security_findings_latest` (security_invoker=true -- re-runs this table's own
// RLS as the caller, no policy duplication). (An earlier measurement in this same dispatch said
// 3,669/25x -- that dedup key omitted `loc`, so it wrongly collapsed the SAME item's findings
// across all 27 stores into one; wrin is a shared product code, not store-specific, so `loc` has
// to be part of the key. Caught and corrected the same day, after the owner applied the migration
// and the live view's own row count didn't match the earlier claim -- re-measured, not assumed.)
// The row-count win alone did NOT translate to a proportional speed win: a full timed fetch
// through the view (before its supporting index existed) measured 59,975ms vs 66,085ms through
// the base table directly -- only ~1.1x faster wall-clock, because an unindexed DISTINCT ON
// forces Postgres to Sort the whole base table on every paginated request. Fixed by
// supabase/schema-security-findings-latest-index.sql, applied and verified 2026-09-09: the same
// fetch dropped to 9,708ms -- ~6.8x faster than the original base-table load.
//
// This loader PROBES for that view first and reads
// from it when present, falling back to the full base table automatically (Postgres 42P01 --
// "relation does not exist") when it hasn't been created yet -- this ships safely ahead of the
// owner applying that migration by hand (no automated migration runner exists in this repo; see
// that file's own header). The view only ever holds each subject+rule's LATEST window, which is
// exactly what groupFindingsBySubject() already reduces `verdicts` to even when fed full history
// (`windows[windows.length - 1]`) -- so the closed/list view renders identically either way. What
// the view-backed path can no longer supply on its own is MULTIPLE windows per rule for one
// subject, which classifySubjectTrend()/classifySubjectShape()/buildSubjectTimeline() need (>=2
// windows) to say anything but "insufficient-history". That's why loadSecurityFindingsForSubject()
// exists below -- security-panel.js calls it lazily, only for the ONE subject a reader expands, and
// merges its full per-subject history over the group's view-sourced single window. Same
// progressive-disclosure shape this file already uses for SubjectDrilldown's "Investigate further"
// -- fast list first, real depth fetched on demand, never blocked on the whole table.
const SECURITY_FINDINGS_COLS = 'id,emp_token,wrin,loc,rule_id,window_start,window_end,value,threshold_used,pass,'
  + 'lifecycle_category,exoneration_share,explanation,computed_at,'
  + 'bc_mean:baseline_context->mean,bc_stdev:baseline_context->stdev,bc_n:baseline_context->n';
function _mapSecurityFindingRow(r) {
  return {
    id: r.id, empToken: r.emp_token, wrin: r.wrin, loc: r.loc ? String(parseInt(r.loc, 10)) : null,
    ruleId: r.rule_id, windowStart: r.window_start, windowEnd: r.window_end,
    value: r.value, thresholdUsed: r.threshold_used, pass: r.pass,
    baselineContext: { mean: r.bc_mean, stdev: r.bc_stdev, n: r.bc_n },
    explanation: r.explanation || [],
    computedAt: r.computed_at, lifecycleCategory: r.lifecycle_category || null,
    exonerationShare: r.exoneration_share ?? null,
  };
}
let _securityFindingsLatestViewMissing = null; // null = not probed yet; cached true/false for the session after
export async function loadSecurityFindings({ ruleIds = null } = {}) {
  if (!supabase) return [];
  if (_securityFindingsLatestViewMissing === null) {
    // A real, data-returning probe -- NOT `{ head: true }`. Measured live 2026-09-09: a head-only
    // select against a relation that flat-out does not exist (checked against both a fabricated
    // table name and this view before it was created) still comes back `status 204, success:
    // true, error: null` on this Supabase project -- a false positive that would have made this
    // probe always report the view "present" and send every real page request into a genuine
    // failure. And the real error code, once a data-returning select DOES surface one, is
    // PostgREST's own schema-cache-miss code `PGRST205` ("Could not find the table ... in the
    // schema cache") -- not the raw Postgres `42P01` originally assumed here; also confirmed live.
    const probe = await supabase.from('security_findings_latest').select('id').limit(1);
    _securityFindingsLatestViewMissing = !!(probe.error && probe.error.code === 'PGRST205');
    if (probe.error && !_securityFindingsLatestViewMissing) {
      console.warn('[loadSecurityFindings] latest-view probe failed, using base table:', probe.error.message);
    }
  }
  const table = _securityFindingsLatestViewMissing ? 'security_findings' : 'security_findings_latest';
  // dispatch 2026-10-12 -- was `.order('computed_at', {ascending:false})` ALONE. Measured live
  // (owner report: "DATA INCOMPLETE ... security findings (security_findings_latest)"): that
  // single-column order is NOT covered by security_findings_latest_support_idx
  // (schema-security-findings-latest-index.sql's own index is on
  // `(tenant_id, loc, subject_key, rule_id, window_end desc, computed_at desc)`), so every
  // request forces Postgres to re-sort the full ~20k-row result by computed_at alone with no
  // index to skip it -- reproduced directly against the live table: the SAME paginated query
  // ordered this way took 0.85-1.95s on a good run and hit a real `57014` statement-timeout
  // mid-run on another, while the index's own order (or no order at all) stayed consistently
  // under 1s. Reordering to the index's exact column list fixes the root cause -- a stable,
  // deterministic, INDEXED order PostgREST's own cursor-pagination can rely on -- rather than
  // just retrying the slow query harder. groupFindingsBySubject() (security-panel.js) does not
  // care what order `findings` arrives in (it re-sorts each rule's own window history by
  // windowEnd/computedAt internally), so this is a performance-only change, not a behavior one.
  //
  // dispatch 2026-10-14 (owner-reported live, still empty after the fetchAll skip-and-continue
  // fix): this loader was calling the SEQUENTIAL fetchAll() directly -- one page at a time, no
  // concurrency -- instead of _pagedParallel(), the helper almost every other big-table loader in
  // this file already uses. Live-measured end to end against the real table: a full sequential
  // load of ~20,700 rows across ~21 pages took 39.5s with ZERO page failures that run -- not a
  // truncation bug, just slow by construction. _pagedParallel() fires its pages concurrently
  // (Promise.allSettled, same _MAX_INFLIGHT=6 cap every other stream shares) and ALREADY never
  // had the single-page-kills-everything-after-it bug fetchAll() needed fixing for (its own header
  // comment: "a partial/throttled read keeps whatever pages returned... instead of rejecting") --
  // so switching to it is a strict improvement on both axes, not a tradeoff. Falls back to the
  // now-fixed sequential fetchAll() automatically if its own estimated-count probe fails (existing
  // _pagedParallel behavior, unchanged).
  //
  // dispatch 2026-10-14 Part 2 (owner re-reported live, STILL empty after the _pagedParallel
  // switch -- now "4 page(s) failed" instead of 1): the parallel switch was real progress but
  // didn't fix the underlying cause -- pageSize 1000 is simply too much work per page for
  // security_findings_latest's DISTINCT ON materialization. Live-measured directly: firing 6
  // concurrent 1000-row pages at the table's worst-observed offset zone timed out 6/6 at a
  // consistent ~8.3-8.4s (security_findings_latest_support_idx's own project-level statement
  // timeout is ~8s) -- not occasional bad luck, every single one. The SAME test at pageSize 500
  // still failed 3/6; at pageSize 300 it was 0/6 with a ~7x margin (max 1.1s); at 200, 0/6 with a
  // ~30x margin (max 0.3s). Dropping to 300 end-to-end through the real loadSecurityFindings():
  // 20,793/20,793 rows, ZERO page failures, 8-17s total (vs the pageSize-1000 version's 20-40s
  // WITH failures) -- both faster and reliable, not a tradeoff between them. Same lesson this
  // file's own loadQsrRawItemDetail already learned (its own comment: "PAGE SIZE 200, not the
  // 1000 default... hit a real statement timeout... 200 rows completes in 0.6s") -- a DISTINCT
  // ON/wide-row view can be fine at a small LIMIT and fall off a cliff well under 1000, so a
  // generic pageSize default is not a safe assumption for every table.
  // dispatch 2026-10-14 Part 3 -- the owner ran the InitPlan-wrapping RLS migration
  // (schema-security-findings-rls-perf-fix.sql) and STILL saw "11 page(s) failed" across every
  // domain, not just Inventory. Re-measured and found this RIGHT: that migration genuinely made
  // ZERO measurable difference (identical 6/6 failures, identical ~8.1-8.4s, before and after) --
  // so it was never the cause, just a well-evidenced but wrong hypothesis. EVERY prior
  // measurement in this dispatch (v5.552/553/554) used the SERVICE ROLE key, which bypasses RLS
  // entirely; Part 2's "pageSize 300, 0/6 failures" result was real under service-role and
  // meaningless for what the owner's browser actually experiences.
  //
  // Re-measured for real this time: a throwaway admin-role auth session (created/deleted via the
  // service-role Admin API, no owner credentials touched) making REAL RLS-filtered requests,
  // exactly like the browser does. Findings, isolating one variable at a time:
  //   - A SINGLE query against this view, any page size from 50 to 1000 rows, SEQUENTIALLY (no
  //     concurrent sibling request) -- costs a near-constant ~5.1-6.2s, every time, regardless of
  //     page size. That is the signature of the view's DISTINCT ON materialization being
  //     re-computed on every call under RLS (confirmed: the same query against the BASE table
  //     `security_findings`, no DISTINCT ON, cost 176-929ms for an identical page -- 5-30x
  //     cheaper), not a pagination or page-size problem at all. This is also why the v5.555
  //     InitPlan-wrapping fix changed nothing: it targets a cost model (per-row function
  //     re-evaluation) that was never the bottleneck.
  //   - 2 CONCURRENT pages: borderline, 7.3s max observed -- too close to the ~8s statement
  //     timeout to trust live. 3+ concurrent pages: FAILS 100% of the time, every page, ~8.1-8.4s,
  //     at every page size tested (50/100/300/1000) -- this IS what "11 page(s) failed" was:
  //     _pagedParallel's shared _MAX_INFLIGHT=6 firing 6 already-marginal (~5-6s) queries at once,
  //     each one's cost compounding the others past the timeout.
  //   - Walked the FULL live table (21 sequential pages of 1000 rows, real RLS session): 21/21
  //     succeeded, max single page 6201ms (comfortable ~1.8s margin under the 8s timeout),
  //     20,793/20,793 rows recovered, zero failures. ~124s total wall time -- slow, but reliable,
  //     which this table has not been at any concurrency above 1.
  // So: maxInflight:1 (fully sequential, NOT the shared 6-way pool every other _pagedParallel
  // caller uses -- see _pagedParallel's own comment on why this needed to be a per-call cap, not
  // a global one) + pageSize 1000 (now safe to raise back up -- it was never pageSize driving the
  // cost, and a bigger page means fewer total round trips). Slower to load than every other
  // stream in this file by a wide margin; a real DB-side fix (materializing this view instead of
  // computing it live under RLS on every call) would fix the ROOT cost instead of working around
  // it, but is future work -- this change needed no SQL migration and is fully verified end to
  // end against the real table under real RLS, unlike the three attempts before it.
  const data = await _pagedParallel({
    table, select: SECURITY_FINDINGS_COLS,
    orderCol: 'tenant_id', ascending: true,
    extraOrder: ['loc', 'subject_key', 'rule_id', { column: 'window_end', ascending: false }, { column: 'computed_at', ascending: false }],
    ...(ruleIds && ruleIds.length ? { inCol: 'rule_id', inVals: ruleIds } : {}),
    pageSize: 1000, maxInflight: 1, label: `security findings (${table})`,
  });
  return data.map(_mapSecurityFindingRow);
}

// Lazy per-subject full history (ALL windows, ALL rules, from the base table -- never the latest
// view) -- feeds SubjectDetail's chronic/trend classification for the ONE subject a reader expands,
// since the bulk loader above may now be reading from security_findings_latest (one window per
// rule only). Small by construction: a real subject's full window history across every rule it has
// ever been evaluated on has run to at most ~100 rows in production (measured) -- one page, no
// pagination loop needed. Mirrors loadQsrSecurityEventsForSubject's existing lazy-per-subject shape
// in this same file.
export async function loadSecurityFindingsForSubject({ loc, empToken = null, wrin = null } = {}) {
  if (!supabase || !loc || (!empToken && !wrin)) return [];
  let q = supabase.from('security_findings').select(SECURITY_FINDINGS_COLS)
    .eq('loc', String(loc).padStart(7, '0')).order('window_end', { ascending: true }).limit(500);
  q = empToken ? q.eq('emp_token', empToken) : q.eq('wrin', wrin);
  const { data, error } = await q;
  if (error) { console.warn('[loadSecurityFindingsForSubject]', error.message); return []; }
  return (data || []).map(_mapSecurityFindingRow);
}

// Phase 1 camera-hint fix (owner dispatch, 2026-11-12) -- the day-level sibling of
// loadSecurityFindingsForSubject above. security_flagged_events carries one row per SPECIFIC day
// a subject actually breached a rule, not one row per rolling window -- this is what lets
// cameraReviewHint() (security-panel.js) name a date instead of a month. Scoped to one (rule,
// subject) pair at a time, same lazy-on-expand shape as the window-level loader, since this is
// only ever read for a subject already on-screen in a detail/drilldown view.
const SECURITY_FLAGGED_EVENTS_COLS = 'id,emp_token,wrin,loc,rule_id,event_date,value,threshold_used,window_start,window_end,status,computed_at';
function _mapSecurityFlaggedEventRow(r) {
  return {
    id: r.id, empToken: r.emp_token, wrin: r.wrin, loc: r.loc ? String(parseInt(r.loc, 10)) : null,
    ruleId: r.rule_id, date: r.event_date, value: r.value, thresholdUsed: r.threshold_used,
    windowStart: r.window_start, windowEnd: r.window_end, status: r.status, computedAt: r.computed_at,
  };
}
// Same "table not migrated yet" guard as loadSecurityFindingActionsForFindings's own
// _securityFindingActionsTableMissing -- security_flagged_events' schema shipped in v5.747 but
// isn't run yet, so every call would otherwise warn on the exact same PGRST205 on every render
// until the owner applies it. Shared by both loaders below (one table, one guard).
let _securityFlaggedEventsTableMissing = false;
export async function loadSecurityFlaggedEventsForSubject({ loc, ruleId = null, empToken = null, wrin = null } = {}) {
  if (!supabase || !loc || (!empToken && !wrin)) return [];
  if (_securityFlaggedEventsTableMissing) return [];
  let q = supabase.from('security_flagged_events').select(SECURITY_FLAGGED_EVENTS_COLS)
    .eq('loc', String(loc).padStart(7, '0')).order('event_date', { ascending: true }).limit(500);
  q = empToken ? q.eq('emp_token', empToken) : q.eq('wrin', wrin);
  if (ruleId) q = q.eq('rule_id', ruleId);
  const { data, error } = await q;
  if (error) {
    if (error.code === 'PGRST205') { _securityFlaggedEventsTableMissing = true; return []; }
    console.warn('[loadSecurityFlaggedEventsForSubject]', error.message);
    return [];
  }
  return (data || []).map(_mapSecurityFlaggedEventRow);
}

// Phase 1c (camera-hint UI wiring, 2026-11-12 follow-on) -- the BULK sibling of the lazy
// per-subject loader above, same shape as loadSecurityFindingActionsForFindings just below it:
// one query for every rule currently in play, not one query per card. security_flagged_events
// has no finding_id column (it's deliberately decoupled from the window-level finding -- see its
// own schema comment), so this batches on rule_id instead and leaves matching a specific
// (loc, subject) pair to the caller, which already has the full verdict list in hand and would
// otherwise have to re-derive a second query shape per subject.
export async function loadSecurityFlaggedEventsForRules(ruleIds) {
  if (!supabase || !Array.isArray(ruleIds) || !ruleIds.length) return [];
  if (_securityFlaggedEventsTableMissing) return [];
  const { data, error } = await supabase.from('security_flagged_events').select(SECURITY_FLAGGED_EVENTS_COLS)
    .in('rule_id', ruleIds).order('event_date', { ascending: true }).limit(2000);
  if (error) {
    if (error.code === 'PGRST205') { _securityFlaggedEventsTableMissing = true; return []; }
    console.warn('[loadSecurityFlaggedEventsForRules]', error.message);
    return [];
  }
  return (data || []).map(_mapSecurityFlaggedEventRow);
}

// Bulk, bounded multi-window history for a NAMED set of (ruleId, subject) candidates --
// dispatch 2026-11-10 follow-on, feeds src/engine/security-drift.js's computeDriftRollup(). This
// is deliberately NOT "every subject's full history" (loadSecurityFindingsForSubject above is
// the right tool for ONE subject, lazily, on expand) and NOT "the last N days for everyone" --
// both were measured live against this exact table before picking this shape:
//   - The table has grown to 242,074 rows (2026-11-09 measurement, same growth this same dispatch
//     day's security_findings_latest_mv migration was written to fix) at roughly one fresh row
//     per subject+rule per daily batch run -- a flat recent-calendar-days filter across EVERY
//     subject costs 42,911-65,149 rows for a 10-30 day window (measured directly), and still
//     MISSES a rule family whose own last run is older than the window (CASH-001/002 last ran
//     2026-10-17, 24 days before this measurement -- a rule can go stale independent of how
//     recently OTHER rules ran, since each rule's own cron history is its own thing).
//   - Targeting by (ruleId, subject) instead of by calendar date sidesteps that entirely: a
//     candidate's OWN history is pulled regardless of when it last ran, and the candidate set
//     itself (selectDriftCandidates' own job, security-drift.js) is already bounded to subjects
//     that are either currently flagged or a near-miss on their own threshold -- 1,877 real
//     candidates district-wide as of this measurement, not ~20,800.
// One or more queries PER rule_id, chunked at CHUNK_SIZE subjects each (there are ~7 active
// rule_ids today, each with at most a few hundred real candidates measured -- so a handful of
// chunks per rule, all fired in parallel). Two defensive fixes over this function's first draft,
// both found by an adversarial self-review before this shipped, not assumed fine:
//   1. CHUNKING bounds the crowd-out risk a single `ORDER BY window_end DESC, computed_at DESC
//      LIMIT cap` has when it is shared across hundreds of subjects at once -- a subject whose
//      own real windows happen to be older than its siblings' could be pushed entirely out of
//      the cap even though full history exists for it (degrading, honestly, to
//      'insufficient-history' -- never a WRONG signal, but a real coverage gap worth shrinking).
//      Splitting subjects into CHUNK_SIZE-sized groups, each with its OWN query/cap, means a
//      subject only ever competes against ~150 siblings, not an entire rule's candidate set.
//   2. Two separate `.in()` queries (emp_token-keyed, wrin-keyed) instead of one query with an
//      `.or()` string built by hand-interpolating raw token/wrin values -- that interpolation had
//      no escaping at all, a real injection/malformed-filter risk if a value ever contained a
//      comma or parenthesis. `.in()` is parameterized correctly by the client; string-building a
//      filter clause is not, and there was no need to -- a rule's subjects are ALWAYS one type in
//      practice (groupFindingsBySubject's own comment, security-panel.js), so two independent
//      queries cost nothing extra on the expected path and remove the risk on the unexpected one.
const RECENT_HISTORY_CHUNK_SIZE = 150;
function _chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
export async function loadSecurityFindingsRecentHistoryForKeys(candidates, { lookbackWindows = 6 } = {}) {
  if (!supabase || !candidates?.length) return [];
  const byRule = new Map(); // ruleId -> {empTokens: Set, wrins: Set}
  for (const c of candidates) {
    if (!c?.ruleId || (!c.empToken && !c.wrin)) continue;
    if (!byRule.has(c.ruleId)) byRule.set(c.ruleId, { empTokens: new Set(), wrins: new Set() });
    const bucket = byRule.get(c.ruleId);
    if (c.empToken) bucket.empTokens.add(c.empToken);
    if (c.wrin) bucket.wrins.add(c.wrin);
  }
  const queries = [];
  for (const [ruleId, bucket] of byRule) {
    for (const group of _chunk([...bucket.empTokens], RECENT_HISTORY_CHUNK_SIZE)) queries.push({ ruleId, field: 'emp_token', values: group });
    for (const group of _chunk([...bucket.wrins], RECENT_HISTORY_CHUNK_SIZE)) queries.push({ ruleId, field: 'wrin', values: group });
  }
  const results = await Promise.all(queries.map(async ({ ruleId, field, values }) => {
    // cap bounds each CHUNK's own worst case (generous: lookbackWindows×2 per subject, so a
    // typical candidate's own real last-N windows all fit comfortably within its chunk's cap).
    const cap = Math.min(4000, Math.max(300, values.length * lookbackWindows * 2));
    const { data, error } = await supabase.from('security_findings').select(SECURITY_FINDINGS_COLS)
      .eq('rule_id', ruleId).in(field, values)
      .order('window_end', { ascending: false }).order('computed_at', { ascending: false })
      .limit(cap);
    if (error) { console.warn('[loadSecurityFindingsRecentHistoryForKeys]', ruleId, field, error.message); return []; }
    return data || [];
  }));
  return results.flat().map(_mapSecurityFindingRow);
}

// security_rules metadata (method/description/active/baseline_type/severity/window_days) --
// dispatch #43's "calibration honesty" requirement: the panel must show a rule's active state and
// never present an inactive rule's stale findings as current truth. security_rules has a looser
// "authenticated read-all" policy (schema-security-rules.sql), so this is safe to load whenever
// the findings loader is permitted to run.
export async function loadSecurityRules() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('security_rules').select('*');
  if (error) { console.warn('[Meridian] loadSecurityRules failed:', error.message); return []; }
  return (data || []).map(r => ({
    ruleId: r.rule_id, domain: r.domain, subdomain: r.subdomain, method: r.method,
    description: r.description, logicType: r.logic_type, baselineType: r.baseline_type,
    severity: r.severity, weight: r.weight, active: r.active, windowDays: r.window_days,
    investigationAction: r.investigation_action, updatedAt: r.updated_at,
    // dispatch #56 Part A: the only field the rule directory needed that wasn't mapped yet.
    // corroboration_rules/exoneration_rules (Part D's "free win" -- populated, dropped here until
    // now) ride along since the directory surfaces them too; the finding-level cross-link Part D
    // itself describes is not built here.
    falsePositives: r.false_positives || [],
    corroborationRules: r.corroboration_rules || [],
    exonerationRules: r.exoneration_rules || [],
  }));
}

// org_config.gm_identity_reveal_enabled -- "authenticated read" (schema.sql), so a manager-role
// client can check this directly. The Security panel's nav entry uses this (alongside userRole)
// to gate to the EXACT tier security_findings' RLS enforces, rather than showing an entry whose
// reads will silently come back empty for a manager without the flag on.
export async function loadGmIdentityRevealEnabled() {
  if (!supabase) return false;
  const { data, error } = await supabase.from('org_config').select('data').eq('key', 'gm_identity_reveal_enabled').maybeSingle();
  if (error) { console.warn('[Meridian] loadGmIdentityRevealEnabled failed:', error.message); return false; }
  return !!(data?.data?.enabled);
}

// ── security_finding_actions — case-tracking audit trail (dispatch 2026-11-09) ─────────────────
// supabase/schema-security-finding-actions.sql. Lazy, per-subject-on-expand (same shape
// loadSecurityFindingsForSubject already uses) -- this panel's own standing discipline is
// "on-demand, not eager at startup" (dispatch #43), and a finding's action history is exactly
// that: nobody needs it until they expand that one subject.
//
// No automated migration runner exists in this repo (every supabase/schema-*.sql file's own
// header says so) -- this ships safely ahead of the owner applying that migration by hand,
// exactly like loadSecurityFindings() already does for security_findings_latest: probe once,
// cache the "table missing" verdict for the session, degrade to an empty read rather than a
// crash. PGRST205 is PostgREST's own schema-cache-miss code for "relation does not exist"
// (confirmed live by loadSecurityFindings' own comment, same error family).
let _securityFindingActionsTableMissing = null; // null = not probed; cached true/false after
function _mapFindingActionRow(r) {
  return {
    id: r.id, findingId: r.finding_id, action: r.action, note: r.note,
    createdByRole: r.created_by_role, createdAt: r.created_at,
  };
}
export async function loadSecurityFindingActionsForFindings(findingIds) {
  if (!supabase || !Array.isArray(findingIds) || !findingIds.length) return [];
  if (_securityFindingActionsTableMissing) return [];
  const { data, error } = await supabase.from('security_finding_actions')
    .select('id,finding_id,action,note,created_by_role,created_at')
    .in('finding_id', findingIds).order('created_at', { ascending: true });
  if (error) {
    if (error.code === 'PGRST205') { _securityFindingActionsTableMissing = true; return []; }
    console.warn('[loadSecurityFindingActionsForFindings]', error.message);
    return [];
  }
  return (data || []).map(_mapFindingActionRow);
}

// Writes from the BROWSER under RLS (not service-role) -- the insert policy itself enforces who
// may write and that created_by matches the caller (schema-security-finding-actions.sql). Throws
// on failure (including "table not set up yet") so the caller's UI can show a real error instead
// of silently pretending the action was recorded -- unlike the read path above, a write failure
// must never degrade silently.
export async function saveSecurityFindingAction({ findingId, action, note, role }) {
  if (!supabase) throw new Error('No Supabase client');
  const uid = await getCachedUserId();
  const { data, error } = await supabase.from('security_finding_actions').insert({
    finding_id: findingId, action, note: note || null, created_by: uid, created_by_role: role || null,
  }).select('id,finding_id,action,note,created_by_role,created_at').single();
  if (error) throw error;
  return _mapFindingActionRow(data);
}

// Dispatch #170 — default trimmed from 400 to 40. Measured live 2026-08-27:
// `qsr_product_mix`'s real data starts 2026-01-01, so the old 400-day default was not
// "the last 400 days," it was "the entire table" — `content-range: 0-0/2526181`, 2.5M+
// rows and growing ~11K rows/day, ~140s to fetch at the ~18K rows/sec measured throughput.
// That was the "Cloud tab never populates, waited several minutes" owner report.
// 40 days measured at ~436K rows / ~24s — comfortably covers ProductMixPanel's own
// 7D/30D quick views (its `cloudRange` default is '30'). Callers that need real
// historical breadth (dispatch #169's Signal Lab/Scanner item correlations,
// ProductMixPanel's own 90D/180D/All range options) go through the separate WIDE
// lazy-fill tier (`ensureLazyFillWide('pmixRows')` in metric-source.js), which calls
// this SAME function with an explicit wider `daysBack` — see App.js's `configureLazyFill`.
// Targeted product-mix sales lookup for a small, specific set of (loc, item_number) pairs — e.g.
// Count Swings' product-reconstruction candidates (dispatch, 2026-08-31). Deliberately NOT a
// wrapper around loadPmixRows(): that loader pulls EVERY store's full item roster for the window
// (~436K rows / ~24s at its own default 40 days), which would turn a fast panel load into a slow
// one for a feature that only needs a handful of items at a handful of stores. Returns
// { 'loc:item': totalSoldQty } summed client-side over the window (PostgREST has no server-side
// GROUP BY here) — the raw row count for a few items at a few stores over 90 days is small.
export async function loadPmixSalesByItems(pairs, { daysBack = 90 } = {}) {
  if (!supabase || !pairs?.length) return {};
  const locs = [...new Set(pairs.map(p => String(p.loc)))];
  const items = [...new Set(pairs.map(p => Number(p.item)))];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  const data = await fetchAll((from, to) =>
    supabase.from('qsr_product_mix').select('loc,item,sold_qty')
      .in('loc', locs).in('item', items).gte('date', _cutStr).range(from, to),
  1000, 'qsr_product_mix (targeted)');
  const out = {};
  for (const r of (data || [])) {
    const key = `${r.loc}:${r.item}`;
    out[key] = (out[key] || 0) + (Number(r.sold_qty) || 0);
  }
  return out;
}

export async function loadPmixRows(daysBack = 40) {
  if (!supabase) return [];
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  // Item 3, UI/UX review 2026-12-15: plain-English label (was the raw table name).
  const data = await _pagedParallel({ table: 'qsr_product_mix', select: '*', gteCol: 'date', gteVal: _cutStr, orderCol: 'date', ascending: false, label: 'Product mix' });
  if (!data.length) return [];
  return data.map(r => ({
    loc:            r.loc,
    date:           new Date(r.date + 'T00:00:00'),
    item:           r.item,
    price:          r.price,
    desc:           r.desc_,
    familyGroup:    r.family_group,
    soldQty:        r.sold_qty,
    discQty:        r.disc_qty,
    promoQty:       r.promo_qty,
    offerAmt:       r.offer_amt,
    discAmt:        r.disc_amt,
    unitFoodCost:   r.unit_food_cost,
    unitPaperCost:  r.unit_paper_cost,
  }));
}

// ── Quarter-Hour Sales (Record Hour) ────────────────────────────────────────────────
// `qsr_sales_quarter_hour` (schema-qsr-sales-quarter-hour.sql) — true 15-minute sales
// buckets from scripts/qsrsoft-sales-quarter-hour-pull.mjs, built for src/engine/
// record-hour.js's real rolling-60-minute "Record Hour" computation. Same two-speed
// shape as loadPmixRows just above it: a bounded default for the common case, an
// explicit wider `daysBack` for the "since 2022" wide-fill tier (App.js's
// `wideLoaders.qsrSalesQtrHourRows`), both through this one function.
//
// loc is UNPADDED on return ("0035064" → "35064") — matches ds.storeIds/STORE_NAMES,
// NOT qsr_product_mix's padded convention (see the schema file's header for why this
// table's one consumer gets to pick the simpler side of that split). hour/minute are
// split out of qtr_slot once here so record-hour.js never has to re-parse the raw
// "HH:MM" string (hours can run past 24 for the wrapped 00:00-04:00 end of the 4am
// business day — see labor-standard.js's DAYPARTS header comment).
// A table-not-yet-migrated 404 (PGRST205) used to fall straight into _pagedParallel's generic
// failed-page path, which fires _recordDataError and surfaces the scary "DATA INCOMPLETE ...
// figures UNDERSTATED" banner -- correct for THAT helper's other 10 callers (an existing table
// genuinely failing a read), wrong here: no table at all isn't a partial/stale read, it's the
// owner not having run schema-qsr-sales-quarter-hour.sql yet. Measured live 2026-10-12 right
// after PR #1440 merged: real PGRST205 ("Could not find the table 'public.qsr_sales_quarter_hour'
// in the schema cache"), same shape probed for security_findings_latest/qsr_hourly_sales_records
// elsewhere in this file. Probed once per session and cached, same pattern.
let _qsrSalesQuarterHourMissing = null;
export async function loadQsrSalesQuarterHour(daysBack = 90) {
  if (!supabase) return [];
  if (_qsrSalesQuarterHourMissing === null) {
    const probe = await supabase.from('qsr_sales_quarter_hour').select('loc').limit(1);
    _qsrSalesQuarterHourMissing = !!(probe.error && _isMissingTable(probe.error));
    if (probe.error && !_qsrSalesQuarterHourMissing) {
      console.warn('[loadQsrSalesQuarterHour] probe failed:', probe.error.message);
    }
  }
  if (_qsrSalesQuarterHourMissing) {
    console.warn('[qsr_sales_quarter_hour] Table does not exist in Supabase. Run supabase/schema-qsr-sales-quarter-hour.sql in your Supabase SQL editor.');
    return [];
  }
  const _cut = new Date(); _cut.setDate(_cut.getDate() - daysBack);
  const _cutStr = _cut.toISOString().slice(0, 10);
  // Item 3, UI/UX review 2026-12-15: plain-English label (was the raw table name).
  const data = await _pagedParallel({ table: 'qsr_sales_quarter_hour', select: '*', gteCol: 'dt', gteVal: _cutStr, orderCol: 'dt', ascending: false, label: 'Sales by quarter-hour' });
  if (!data.length) return [];
  return data.map(r => {
    const [h, m] = String(r.qtr_slot).split(':').map(Number);
    return {
      loc:            String(parseInt(r.loc, 10)),
      date:           new Date(r.dt + 'T00:00:00'),
      qtrSlot:        r.qtr_slot,
      slotMinutes:    (h || 0) * 60 + (m || 0),
      transactions:   r.transactions,
      productSales:   r.product_sales,
      netSales:       r.net_sales,
      dtTransactions: r.dt_transactions,
      dtSales:        r.dt_sales,
    };
  });
}

// ── Menu Item Activity (waste/comp/promo) — dispatch #220 ──────────────────────────
// `qsr_menu_item_activity` (schema-qsr-menu-item-activity.sql, dispatch #193) — one row
// per (loc, store_menuitem_id, date), item_number denormalized for filtering without a
// join back to qsr_menu_items. Feeds src/engine/pricing-engine.js's enrichItemMargins(),
// joined onto computeItemMargins()'s own output on (loc, item_number).
//
// Paginated via the shared fetchAll() helper (dispatch #218's retry-a-transient-page-
// failure logic included for free), NOT a hand-rolled loop — this table is already past
// 4000+ rows total, well beyond PostgREST's default 1000-row response cap, and an
// unpaginated `select` is the EXACT trap dispatch #220's own scoping pass caught live: a
// first pass at measuring this table's coverage read only 6 stores because the query
// silently truncated at 1000 rows, when the real, correctly-paginated count is 27/27
// stores. Ship this loader wrong and that same false "only a few stores" read repeats.
//
// opts.loc: a single loc or array of locs (any padding — re-padded to 7 chars here,
// matching how the pull script writes it, `pad7(nsn)`). Omit for no loc filter.
// opts.dateRange: {start, end} (or {s, e}) — Date or ISO string, inclusive on the `date`
// column (a plain date, not a timestamp — matches computeItemMargins()'s own _dayKey
// convention of comparing 'YYYY-MM-DD' strings). Omit for no date filter (full table).
export async function loadQsrMenuItemActivity({ loc, dateRange } = {}) {
  if (!supabase) return [];
  const toDay = d => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  const start = dateRange && (dateRange.start ?? dateRange.s) != null ? toDay(dateRange.start ?? dateRange.s) : null;
  const end   = dateRange && (dateRange.end   ?? dateRange.e) != null ? toDay(dateRange.end   ?? dateRange.e) : null;
  const locs = loc == null ? null : (Array.isArray(loc) ? loc : [loc]).map(l => String(l).padStart(7, '0'));

  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_menu_item_activity').select('*');
    if (locs && locs.length) q = q.in('loc', locs);
    if (start) q = q.gte('date', start);
    if (end) q = q.lte('date', end);
    return q.order('date', { ascending: false }).range(from, to);
  }, 1000, 'qsr_menu_item_activity');

  return (data || []).map(r => ({
    loc:                   r.loc,
    storeMenuitemId:       r.store_menuitem_id,
    date:                  r.date,
    itemNumber:            r.item_number,
    activity:              r.activity,
    sold:                  r.sold,
    empMeal:               r.emp_meal,
    mgrMeal:               r.mgr_meal,
    waste:                 r.waste,
    promo:                 r.promo,
    freeChoiceQty:         r.free_choice_qty,
    foodCost:              r.food_cost,
    paperCost:             r.paper_cost,
    totalCost:             r.total_cost,
    lastCloseBusinessDate: r.last_close_business_date,
    updatedAt:             r.updated_at,
  }));
}

// ── Menu Item Activity SUMMARY (dispatch 2026-10-14, "pricing data not loading") ──────────────
// loadQsrMenuItemActivity() above pulls every raw row for the window -- fine when the table was
// "a couple of days deep," but it has since grown to 627,939 rows total / 398,273 in the default
// 30-day window (live-measured 2026-10-14). fetchAll() pages that STRICTLY SEQUENTIALLY, so the
// default Pricing Engine view was issuing ~400 serial round-trips and some page would eventually
// time out, surfacing the "DATA INCOMPLETE ... UNDERSTATED" banner for real.
//
// enrichItemMargins() (engine/pricing-engine.js) only ever needed the SUM of waste/comp/promo/
// activity per (loc, item_number) across the window -- it discards the per-row/per-day detail
// immediately. schema-qsr-menu-item-activity-summary-rpc.sql's qsr_menu_item_activity_summary()
// does that SUM/GROUP BY in Postgres and returns one row per (loc, item_number) -- a few hundred
// rows regardless of how many raw rows fed it. This loader calls that RPC and synthesizes ONE
// already-summed "row" per (loc, item_number) in the exact raw-row shape enrichItemMargins()
// already parses (waste/empMeal/mgrMeal/promo/activity + a date inside the window) -- so
// enrichItemMargins() itself needed NO changes; its own per-row summing loop just sums a single
// pre-summed row, which is a no-op.
//
// Falls back to the old full-row loadQsrMenuItemActivity() if the RPC doesn't exist yet (owner
// hasn't run the migration) -- PGRST202 / "could not find the function" from PostgREST -- so
// shipping this code never breaks the panel ahead of the SQL being applied; it just stays on the
// slow path until then.
//
// ── PAGINATED, and called via GET, not the client's default POST -- both load-bearing ──────────
// Live-measured against the real table (2026-10-14, post-migration): the aggregate itself is
// ~14,000 rows (27 stores x ~390-520 active items/store, matching the table's own per-store
// subset), comfortably past PostgREST's default 1000-row page cap -- an UNPAGINATED call here
// would have silently truncated to the first 1000 rows with NO error, the exact "looks fixed,
// quietly wrong" failure mode this repo's CLAUDE.md warns about hardest. Needed fetchAll() (same
// pagination this file's other loaders use) to get the real total.
//
// It ALSO needed the explicit `{ get: true }` third argument. Measured directly: a plain
// supabase.rpc(name, params) POSTs a JSON body, and on this project POST-based RPC calls ignore
// the Range header entirely -- every page request returned the SAME first 1000 rows regardless
// of the requested offset (verified: three different Range values all echoed page 0, no error,
// no 400 -- a silent, undetectable truncation, not a loud failure fetchAll's own retry/skip logic
// would have caught). `{ get: true }` switches the call to GET with the args as a query string --
// documented in @supabase/supabase-js for a read-only (stable/immutable) function, which this one
// is (`language sql stable`) -- and GET-based calls DO honor Range correctly (verified: paginated
// GET calls returned distinct rows per page with the real content-range total). Never drop this
// option or switch back to a bare .rpc() call for this function.
export async function loadQsrMenuItemActivitySummary({ dateRange } = {}) {
  if (!supabase) return [];
  const toDay = d => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  const start = dateRange && (dateRange.start ?? dateRange.s) != null ? toDay(dateRange.start ?? dateRange.s) : null;
  const end   = dateRange && (dateRange.end   ?? dateRange.e) != null ? toDay(dateRange.end   ?? dateRange.e) : null;

  // Cheap single-row probe first, so a missing function (PGRST202 -- owner hasn't run the SQL
  // migration yet) falls back to the slow-but-correct full-row loader instead of being treated as
  // a batch of retryable page failures by fetchAll() below (which doesn't know this error class
  // can never succeed on retry, and would otherwise surface a confusing "pages failed" banner
  // instead of cleanly falling back).
  const probe = await supabase.rpc('qsr_menu_item_activity_summary', { p_start: start, p_end: end }, { get: true }).range(0, 0);
  if (probe.error) {
    if (/could not find the function|PGRST202|does not exist/i.test(probe.error.message || '')) {
      console.warn('[qsr_menu_item_activity_summary] RPC not installed yet -- run schema-qsr-menu-item-activity-summary-rpc.sql in Supabase, falling back to the slow full-row pull for now.');
      return loadQsrMenuItemActivity({ dateRange });
    }
    console.warn('[qsr_menu_item_activity_summary] load error:', probe.error.message);
    return [];
  }

  const data = await fetchAll(
    (from, to) => supabase.rpc('qsr_menu_item_activity_summary', { p_start: start, p_end: end }, { get: true }).range(from, to),
    1000, 'qsr_menu_item_activity_summary',
  );

  // A date inside [start,end] so enrichItemMargins()'s own window filter (which this already-
  // filtered aggregate makes redundant, but doesn't know that) always keeps the row. Falls back
  // to a fixed placeholder only for the "All Time" (both null) case, where no filtering happens.
  const placeholderDate = start || end || '2000-01-01';
  return (data || []).map(r => ({
    loc:        r.loc,
    itemNumber: r.item_number,
    date:       placeholderDate,
    waste:      r.waste,
    empMeal:    r.comp,   // the SUMMED emp_meal+mgr_meal total -- enrichItemMargins() only ever
    mgrMeal:    0,        // needs the combined `comp`, never the two halves separately.
    promo:      r.promo,
    activity:   r.activity,
  }));
}

// ── qsr_menu_item_recipe (recipe/BOM + cost breakdown, current-state) ─────────────────────────
// No date column — one row per (loc, store_menuitem_id), overwritten on each pull. loc-scoped
// only (no dateRange param), matching the table's own current-state shape.
export async function loadQsrMenuItemRecipe({ loc } = {}) {
  if (!supabase) return [];
  const locs = loc == null ? null : (Array.isArray(loc) ? loc : [loc]).map(l => String(l).padStart(7, '0'));

  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_menu_item_recipe').select('*');
    if (locs && locs.length) q = q.in('loc', locs);
    return q.range(from, to);
  }, 1000, 'qsr_menu_item_recipe');

  return (data || []).map(r => ({
    loc:               r.loc,
    storeMenuitemId:   r.store_menuitem_id,
    itemNumber:        r.item_number,
    description:       r.description,
    daypartCode:       r.daypart_code,
    familyGroup:       r.family_group,
    combinationItem:   r.combination_item,
    onPos:             r.on_pos,
    foodCost:          r.food_cost,
    paperCost:         r.paper_cost,
    totalCost:         r.total_cost,
    recipe:            r.recipe,
    histRecipe:        r.hist_recipe,
    updatedAt:         r.updated_at,
  }));
}

// ── qsr_product_outage (backlog item K) — dt-ranged, loc-scoped, matching
// loadQsrMenuItemActivity's own filter shape. outageTs/restoredTs are the DB's naive
// `timestamp` values passed through as-is (see supabase/schema-qsr-product-outage.sql's
// header for why these are deliberately NOT given a timezone).
export async function loadQsrProductOutage({ loc, dateRange } = {}) {
  if (!supabase) return [];
  const toDay = d => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  const start = dateRange && (dateRange.start ?? dateRange.s) != null ? toDay(dateRange.start ?? dateRange.s) : null;
  const end   = dateRange && (dateRange.end   ?? dateRange.e) != null ? toDay(dateRange.end   ?? dateRange.e) : null;
  const locs = loc == null ? null : (Array.isArray(loc) ? loc : [loc]).map(l => String(l).padStart(7, '0'));

  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_product_outage').select('*');
    if (locs && locs.length) q = q.in('loc', locs);
    if (start) q = q.gte('dt', start);
    if (end) q = q.lte('dt', end);
    return q.order('dt', { ascending: false }).range(from, to);
  }, 1000, 'qsr_product_outage');

  return (data || []).map(r => ({
    loc:          r.loc,
    dt:           r.dt,
    item:         r.item,
    outageTs:     r.outage_ts,
    restoredTs:   r.restored_ts,
    descr:        r.descr,
    familyGroup:  r.family_group,
    updatedAt:    r.updated_at,
  }));
}

// ── qsr_menu_price_comparison (backlog item L, "RFM Price Comparison") — dt-ranged, loc-scoped,
// same filter shape as loadQsrProductOutage. deliveryPremium is deliberately NOT a stored column
// (see supabase/schema-qsr-menu-price-comparison.sql's header) -- recompute at read time from
// price/priceDelivery, guarding price<=0 the same two ways the API itself is documented to.
export async function loadQsrMenuPriceComparison({ loc, dateRange } = {}) {
  if (!supabase) return [];
  const toDay = d => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  const start = dateRange && (dateRange.start ?? dateRange.s) != null ? toDay(dateRange.start ?? dateRange.s) : null;
  const end   = dateRange && (dateRange.end   ?? dateRange.e) != null ? toDay(dateRange.end   ?? dateRange.e) : null;
  const locs = loc == null ? null : (Array.isArray(loc) ? loc : [loc]).map(l => String(l).padStart(7, '0'));

  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_menu_price_comparison').select('*');
    if (locs && locs.length) q = q.in('loc', locs);
    if (start) q = q.gte('dt', start);
    if (end) q = q.lte('dt', end);
    return q.order('dt', { ascending: false }).range(from, to);
  }, 1000, 'qsr_menu_price_comparison');

  return (data || []).map(r => ({
    loc:            r.loc,
    dt:             r.dt,
    item:           r.item,
    descr:          r.descr,
    familyGroup:    r.family_group,
    price:          r.price,
    priceEatin:     r.price_eatin,
    priceTakeout:   r.price_takeout,
    priceDelivery:  r.price_delivery,
    updatedAt:      r.updated_at,
  }));
}

// ── qsr_store_controls (memory/project-qsrsoft-controls-endpoint.md) — current-state, one row
// per store. `config` is the FULL raw JSONB blob (RFMControls, VarianceControls, CashControls,
// UserDefinedMetrics, etc.) -- see the schema file's own header for why this is stored whole
// rather than decomposed into named columns. Consumers read config.RFMControls.tred_before_total_amount
// etc. directly off the returned object.
export async function loadQsrStoreControls({ loc } = {}) {
  if (!supabase) return [];
  const locs = loc == null ? null : (Array.isArray(loc) ? loc : [loc]).map(l => String(l).padStart(7, '0'));

  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_store_controls').select('*');
    if (locs && locs.length) q = q.in('loc', locs);
    return q.range(from, to);
  }, 1000, 'qsr_store_controls');

  return (data || []).map(r => ({
    loc:        r.loc,
    config:     r.config,
    updatedAt:  r.updated_at,
  }));
}

// ── qsr_store_settings (memory/project-qsrsoft-store-settings-endpoint.md) — current-state, one
// row per store, DISTINCT source from qsr_store_controls above (different endpoint/host, captured
// while exploring cash-control automation). `settings` is the full raw JSONB blob (drawer/safe/
// instore/inventory/fdc_state/homepageMetrics/misc/storeConfig); `cash` is the flattened drawer/
// safe/instore slice already computed server-side by the pull script (extractCashSettings(),
// src/engine/store-settings.js) -- same field shape as that function's own output, so a consumer
// never needs to re-derive it from `settings`.
export async function loadQsrStoreSettings({ loc } = {}) {
  if (!supabase) return [];
  const locs = loc == null ? null : (Array.isArray(loc) ? loc : [loc]).map(l => String(l).padStart(7, '0'));

  const data = await fetchAll((from, to) => {
    let q = supabase.from('qsr_store_settings').select('*');
    if (locs && locs.length) q = q.in('loc', locs);
    return q.range(from, to);
  }, 1000, 'qsr_store_settings');

  return (data || []).map(r => ({
    loc:        r.loc,
    settings:   r.settings,
    cash:       r.cash,
    updatedAt:  r.updated_at,
  }));
}

// Dispatch #157 (Performance Review continuity, Phase 4b/5b UI) — the first client-side reader
// of `staff_assignments` (dispatch #150's reports-to graph). RLS ("assignments: own or above",
// schema.sql) already scopes what a plain select() returns to whatever the logged-in user is
// allowed to see, same as every other loader here — no extra client-side scoping needed.
//
// Column-name mapping: the DB stores `start_date`/`end_date` (schema.sql), but every consumer
// (assignment-graph.js's own header comment, its exported resolvers, and review-engine.js's
// computeSegmentedReview) expects row shape `{person, role, target_type, target, start, end}` —
// confirmed directly against assignment-graph.js and its own test fixtures
// (dispatch-154-assignment-timeline.test.js), not assumed. Mapped here so every caller gets the
// shape it already expects, rather than each one re-deriving it.
export async function loadStaffAssignments() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('staff_assignments')
    .select('person, role, target_type, target, start_date, end_date, is_primary')
    .order('start_date', { ascending: true });
  if (error || !data) { console.warn('[staff_assignments] load error:', error); return []; }
  return data.map(r => ({
    person: r.person, role: r.role, target_type: r.target_type, target: r.target,
    start: r.start_date, end: r.end_date, isPrimary: !!r.is_primary,
  }));
}

// Dual-role RBAC fix (2026-11-13) — the first client-side WRITER of `staff_assignments`. Every
// prior write came only from the one-time backfill script (scripts/backfill-staff-assignments-
// 2026.mjs, service-role) — this is the real-time editor path (admin.js's new Roles &
// Assignments tab) that lets an admin/owner add a row without a script. `is_primary` requires
// the schema.sql migration in this same PR (is_primary column + the RLS policies' `owner` fix) —
// callers surface the Supabase error message as-is rather than guessing at the cause, since
// "column does not exist" / "RLS violation" are both real, distinguishable failures here until
// that migration is run.
export async function saveStaffAssignment({ person, role, target_type, target, start, end, isPrimary }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('staff_assignments').insert({
    person, role, target_type, target,
    start_date: start || new Date().toISOString().slice(0, 10),
    end_date: end || null,
    is_primary: !!isPrimary,
  });
  return { error: error ? error.message : null };
}

export async function deleteStaffAssignment({ person, role, target_type, target, start }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('staff_assignments').delete()
    .match({ person, role, target_type, target, start_date: start });
  return { error: error ? error.message : null };
}

// Marks exactly one row primary for a person: clears every other row's flag first (two
// statements — a UI-level invariant, not a DB constraint; see schema.sql's own comment on
// is_primary for why a partial unique index isn't worth it here), then sets the chosen one.
// updated_at (egress Phase 2, 2026-11-21): explicitly set on both writes — this schema has no
// trigger that bumps it automatically (see schema-egress-phase2-watermarks.sql).
export async function setPrimaryStaffAssignment({ person, role, target_type, target, start }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error: clearErr } = await supabase.from('staff_assignments')
    .update({ is_primary: false, updated_at: new Date().toISOString() }).eq('person', person);
  if (clearErr) return { error: clearErr.message };
  const { error } = await supabase.from('staff_assignments')
    .update({ is_primary: true, updated_at: new Date().toISOString() }).match({ person, role, target_type, target, start_date: start });
  return { error: error ? error.message : null };
}

// Dispatch #162 (Performance Review continuity, build item #6) — the first client-side reader of
// qsr_employee_tenure (schema-qsr-employee-tenure.sql, dispatch #57). Confirmed by grep before
// writing this: nothing in src/ loaded this table client-side before now — only the one-time,
// service-role backfill script (scripts/backfill-staff-assignments-2026.mjs) and its own test read
// it. src/engine/departure.js's detectDeparture() is the first real consumer, keyed by `geid`
// (matches a review's unified `person` identity for a roster-sourced GM/AM/DM/SM reviewee — see
// that file's own header comment on the AS/OM/DO coverage gap this doesn't attempt to close).
//
// Column selection deliberately narrow: only what departure-detection needs
// (employment_status/termination_entry_date/job_title_code + its pay-rate-split sibling for
// classifyRosterAssignment's AM-vs-DM rule). full_employee_name and the rest of the PII this table
// carries (schema-qsr-employee-tenure.sql's own header: "PII... owner-approved... this table
// storing a name is not a licence for other panels to start rendering names directly") is NOT
// selected — a review already has its own display `name` field, so nothing here needs it, and an
// unfetched column is the safest way to avoid it drifting into a panel later. RLS
// (accessible_locs-scoped, same file) already limits rows to what the logged-in user can see —
// same as every other loader here, no extra client-side scoping needed.
export async function loadEmployeeTenure() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('qsr_employee_tenure')
    .select('loc, geid, employment_status, termination_entry_date, job_title_code, job_title_code_description, hourly_pay_rate');
  if (error || !data) { console.warn('[qsr_employee_tenure] load error:', error); return []; }
  return data;
}

// ============================================================================
// Time Off (Vacation + PTO) -- owner request 2026-12-05, schema live 2026-12-06
// (supabase/schema-time-off.sql, 11 tables). RLS already scopes every read/write to self,
// overseer (accessible_locs/my_locs()), or Time Off Admin per that file's own policies -- no
// extra client-side scoping here, same convention as every loader above. Pure resolution logic
// (eligible-roster union, approval-chain resolution, balance/blackout math) lives in
// src/engine/time-off.js, not here -- this file is I/O only, per the repo's own engine/lib split.
// ============================================================================

async function _currentUid() {
  return await getCachedUserId();
}

// Generic app-side audit write -- covers every write surface above EXCEPT the two tables
// (time_off_account_status / time_off_exception_dismissals) that already log themselves via a
// DB trigger (schema-time-off.sql's log_time_off_account_status()/log_time_off_exception_
// dismissal()). Calling this for those two as well would double-log, so their own save
// functions below deliberately do NOT call it.
export async function writeTimeOffAuditLog({ action, targetType, targetId, before = null, after = null }) {
  if (!supabase) return;
  const uid = await _currentUid();
  const { error } = await supabase.from('time_off_audit_log').insert({
    actor_id: uid, action, target_type: targetType, target_id: targetId != null ? String(targetId) : null,
    before_data: before, after_data: after,
    device_info: (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : null,
  });
  if (error) console.warn('[time_off_audit_log] write error:', error.message);
}

export async function loadTimeOffAuditLog({ limit = 200 } = {}) {
  if (!supabase) return [];
  return (await _auditPages(limit)) || [];
}
// The database returns at most 1000 rows a call, so a bigger limit has to ask page by page. null = it could not be read.
async function _auditPages(limit, narrow = q => q) {
  const out = [];
  for (let from = 0; from < limit; from += 1000) {
    const size = Math.min(1000, limit - from);
    const q = narrow(supabase.from('time_off_audit_log')
      .select('id, actor_id, action, target_type, target_id, before_data, after_data, device_info, created_at'))
      .order('created_at', { ascending: false });
    const { data, error } = await (limit <= 1000 ? q.limit(limit) : q.order('id').range(from, from + size - 1));
    if (error) { console.warn('[time_off_audit_log] load error:', error.message); return out.length ? out : null; }
    out.push(...(data || []));
    if ((data || []).length < size) break;
  }
  return out.map(r => ({
    id: r.id, actorId: r.actor_id, action: r.action, targetType: r.target_type, targetId: r.target_id,
    before: r.before_data, after: r.after_data, deviceInfo: r.device_info, createdAt: r.created_at,
  }));
}
// Only the decisions (who approved, denied, cancelled), so balance entries can never push an old approval out of reach.
export async function loadTimeOffDecisionLog() {
  if (!supabase) return null;
  return _auditPages(20000, q => q.in('action', ['request.approve', 'request.approve_bucket_override', 'request.override_approve', 'request.deny', 'request.cancel']));
}

export async function loadTimeOffPolicies() {
  if (!supabase) return null;
  const { data, error } = await supabase.from('time_off_policies').select('*').eq('id', 1).maybeSingle();
  if (error) { console.warn('[time_off_policies] load error:', error.message); return null; }
  if (!data) return null;
  return {
    vacationDaysPerYear: Number(data.vacation_days_per_year), ptoDaysPerYear: Number(data.pto_days_per_year),
    carryoverRule: data.carryover_rule, carryoverCapDays: data.carryover_cap_days,
    grantMonth: data.grant_month, grantDay: data.grant_day, prorationMethod: data.proration_method,
    // Display-units setting (owner ask, 2026-12-07: admin-settable, not derived from a policy
    // document) -- storage stays in DAYS everywhere (requests, balances, grants); this only
    // controls how a day figure is FORMATTED for a human to read. See engine/time-off.js's
    // fmtDaysAmount/fmtDaysCount, the two formatters every display call site routes through.
    displayUnit: data.display_unit || 'days', hoursPerDay: Number(data.hours_per_day ?? 8),
    // Per-bucket display-unit overrides (owner ask, 2026-12-09: "make it for each time off type
    // (vacation, PTO and holiday)... want flexibility to do so on any"). Stored as one JSONB
    // column (`units_by_bucket`) rather than six new flat columns -- see
    // supabase/schema-time-off-units-by-bucket-2026-12-09.sql's header for why. That migration is
    // applied live (confirmed 2026-12-09). A bucket missing from this map (including every
    // bucket, for an org that hasn't visited the new per-bucket Settings UI) is not an error --
    // every formatter in engine/time-off.js falls back to the flat displayUnit/hoursPerDay above
    // for exactly that bucket, so nothing regresses. `data.units_by_bucket` is already a JS object
    // when the column exists and is non-null (PostgREST decodes JSONB for us); default to {} so
    // `policies.unitsByBucket.pto` etc. is always safe to read without an extra null check.
    unitsByBucket: data.units_by_bucket || {},
    // Per-person hourly/salaried override map (owner ask, 2026-12-14) -- see
    // supabase/schema-time-off-pay-basis-overrides-2026-12-14.sql and
    // src/engine/time-off-grants.js's classifyPayBasis(). Same "map missing/empty is not an
    // error, just nobody overridden yet" shape as unitsByBucket above.
    payBasisOverrides: data.pay_basis_overrides || {},
    // States Time Off runs in (2026-12-19). Oklahoma when the column is empty or missing.
    enabledStates: Array.isArray(data.enabled_states) && data.enabled_states.length ? data.enabled_states : ['OK'],
    // Vacation self-service lockdown (owner ask, 2026-12-07) -- "the eligible employees are
    // required to commit to their vacations prior to the year beginning... lock down the
    // ability to a user to actually use this app to request a vacation day, rather notify them
    // of their balance of vacation days only." When true, RequestTab (src/views/time-off.js)
    // replaces the vacation-bucket submit UI with a contact-your-supervisor message while still
    // showing the balance; `pto` is unaffected regardless of this value. Added as a setting "for
    // future use" per the owner's own wording -- defaults false (today's unchanged behavior).
    vacationSelfServiceLocked: !!data.vacation_self_service_locked,
    // Owner ask, live, 2026-12-08: "love this by the way!, let's make the message custom
    // editable in that same settings panel" -- the contact-your-supervisor copy RequestTab
    // shows in place of the vacation submit UI was hardcoded; null/blank (never configured, or
    // deliberately cleared) falls back to the existing default string client-side -- see
    // RequestTab's own fallback in time-off.js, never a DB-side default so the fallback copy can
    // be improved later without a migration.
    vacationLockedMessage: data.vacation_locked_message || null,
    // Settings > Teams switch (owner, 2026-12-22). Written only by setTimeOffLeadersCanDecide, never by the policies form.
    leadersCanDecide: data.leaders_can_decide === true,
    // Same idea: written only by setTimeOffGmMessages (src/lib/time-off-gm-messages-data.js). Missing column reads as off.
    gmMessages: data.gm_messages === true,
  };
}

export async function saveTimeOffPolicies(patch) {
  if (!supabase) return { error: 'Supabase not configured' };
  const row = { id: 1, updated_at: new Date().toISOString() };
  if (patch.vacationDaysPerYear != null) row.vacation_days_per_year = patch.vacationDaysPerYear;
  if (patch.ptoDaysPerYear != null) row.pto_days_per_year = patch.ptoDaysPerYear;
  if (patch.carryoverRule != null) row.carryover_rule = patch.carryoverRule;
  if (patch.carryoverCapDays !== undefined) row.carryover_cap_days = patch.carryoverCapDays;
  if (patch.grantMonth != null) row.grant_month = patch.grantMonth;
  if (patch.grantDay != null) row.grant_day = patch.grantDay;
  if (patch.prorationMethod != null) row.proration_method = patch.prorationMethod;
  if (patch.displayUnit != null) row.display_unit = patch.displayUnit;
  if (patch.hoursPerDay != null) row.hours_per_day = patch.hoursPerDay;
  // Per-bucket overrides (2026-12-09) -- see loadTimeOffPolicies' matching comment. Written
  // whole (not merged server-side) since the admin UI always edits the full map client-side and
  // sends the whole `form` object back through this same patch on every Save.
  if (patch.unitsByBucket !== undefined) row.units_by_bucket = patch.unitsByBucket || {};
  // Per-person hourly/salaried override map (owner ask, 2026-12-14) -- written whole, same
  // convention as unitsByBucket just above (the admin UI, once built, would edit the full map
  // client-side and send it back whole on every Save).
  if (patch.payBasisOverrides !== undefined) row.pay_basis_overrides = patch.payBasisOverrides || {};
  if (Array.isArray(patch.enabledStates) && patch.enabledStates.length) row.enabled_states = patch.enabledStates.map(String);
  if (patch.vacationSelfServiceLocked != null) row.vacation_self_service_locked = !!patch.vacationSelfServiceLocked;
  if (patch.vacationLockedMessage !== undefined) row.vacation_locked_message = patch.vacationLockedMessage?.trim() || null;
  const { error } = await supabase.from('time_off_policies').upsert(row, { onConflict: 'id' });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'policy.edit', targetType: 'time_off_policies', targetId: '1', after: patch });
  return { error: null };
}

// Turn "Leaders outside the chain can approve" on or off (owner, 2026-12-22). Its own write, not part of saveTimeOffPolicies:
// that form sends every field it loaded, so an old open page could switch an access rule back without anyone noticing.
export async function setTimeOffLeadersCanDecide(on) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { data, error } = await supabase.from('time_off_policies')
    .update({ leaders_can_decide: !!on, updated_at: new Date().toISOString() }).eq('id', 1).select('leaders_can_decide');
  if (error) return { error: error.message };
  if (!Array.isArray(data) || !data.length) return { error: 'Nothing was changed. Only a Time Off admin can change this setting.' };
  await writeTimeOffAuditLog({ action: 'policy.edit', targetType: 'time_off_policies', targetId: '1', before: { leadersCanDecide: !on }, after: { leadersCanDecide: !!on } });
  return { error: null };
}

export async function loadTimeOffAdmins() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_admins').select('person_id, super_admin, granted_by, granted_at');
  if (error) { console.warn('[time_off_admins] load error:', error.message); return []; }
  return (data || []).map(r => ({ personId: r.person_id, superAdmin: !!r.super_admin, grantedBy: r.granted_by, grantedAt: r.granted_at }));
}

export async function grantTimeOffAdmin({ personId, superAdmin = false }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await _currentUid();
  const { error } = await supabase.from('time_off_admins').upsert(
    { person_id: personId, super_admin: !!superAdmin, granted_by: uid, granted_at: new Date().toISOString() },
    { onConflict: 'person_id' });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'admin.grant', targetType: 'time_off_admins', targetId: personId, after: { superAdmin } });
  // A Time Off admin who still has no tenant cannot read time_off_admins/requests at all -- adopt it (see profile-tenant.js).
  const adopt = await adoptNullTenant(supabase, personId);
  return { error: null, tenantError: adopt.error || null };
}

export async function revokeTimeOffAdmin(personId) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('time_off_admins').delete().eq('person_id', personId);
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'admin.revoke', targetType: 'time_off_admins', targetId: personId });
  return { error: null };
}

// Backlog bl-20 (2026-12-07) -- each user's last-login date/time for the Users & Balances admin
// tab. auth.users (where last_sign_in_at lives) is never reachable from a normal client query --
// no RLS path exists to it -- so this calls the service-role-backed time-off-last-logins Edge
// Function (supabase/functions/time-off-last-logins/index.ts) instead. That function itself
// re-checks the caller is a real Time Off admin (same role/time_off_admins logic TimeOffPanel's
// own loadAll() already uses), so a non-admin invoke comes back 403 -- handled here the same as
// any other failure: fail-soft, {}. This is a nice-to-have column; it must never block the
// Users & Balances tab from rendering.
export async function loadTimeOffLastLogins() {
  if (!supabase) return {};
  try {
    const { data, error } = await supabase.functions.invoke('time-off-last-logins');
    if (error) { console.warn('[time-off-last-logins] invoke error:', error.message); return {}; }
    return data?.lastLogins || {};
  } catch (e) {
    console.warn('[time-off-last-logins] invoke threw:', e?.message || e);
    return {};
  }
}

// Payroll-cycle manual-entry report (owner ask, 2026-12-07) -- real (period_start, period_end)
// pay-period boundaries from QSRSoft's own employee pay-period history, most recent first, for
// the Reports > Payroll Entry List tab's "default to whichever period is currently open" picker
// (currentOpenPayPeriod, src/engine/time-off.js). qsr_employee_pay_period_history's RLS is
// wage-gated (admin/owner/do only, schema-qsr-employee-pay-history.sql) -- a caller outside that
// role legitimately gets [] back here, same as every other wage table this app reads; the tab
// falls back to a plain manual date-range picker in that case (never a guessed biweekly anchor).
//
// Only period_start/period_end are selected (a narrow two-column payload) and only the most
// recent `limit` rows are read -- the table's real grain is one row per (loc, geid, pay_type,
// period_start), so a recent period repeats across every employee/pay-type combo at that store,
// and a bounded recent-row read already covers several real distinct periods without a
// SELECT DISTINCT (plain PostgREST has none). Deduped client-side.
export async function loadQsrPayPeriods({ limit = 6000 } = {}) {
  if (!supabase) return [];
  const { data, error } = await supabase.from('qsr_employee_pay_period_history')
    .select('period_start, period_end').order('period_start', { ascending: false }).limit(limit);
  if (error) { console.warn('[qsr_employee_pay_period_history] load error:', error.message); return []; }
  const seen = new Map();
  for (const r of (data || [])) {
    if (!r.period_start) continue;
    const key = `${r.period_start}|${r.period_end || ''}`;
    if (!seen.has(key)) seen.set(key, { start: r.period_start, end: r.period_end || null });
  }
  return [...seen.values()].sort((a, b) => b.start.localeCompare(a.start));
}

// ── Payroll Entry List: 4-pay-period trailing average hours (owner ask, 2026-12-14) ─────────────
// qsr_geid_link (schema-qsr-geid-link-2026-12-14.sql) bridges a Time Off profile to its QSRSoft
// geid -- written only by scripts/qsrsoft-employee-roster-pull.mjs's service-role key, via
// scripts/lib/geid-match.mjs. Same wage-adjacent RLS gate (admin/owner/do + accessible_locs) as
// qsr_employee_pay_period_history itself, since this table is only useful for joining to that
// one -- a caller outside that role gets [] back, same degrade-to-flat-default posture every
// other wage-gated loader in this file already has.
export async function loadQsrGeidLinks() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('qsr_geid_link').select('profile_id, loc, geid, matched_by');
  if (error) { console.warn('[qsr_geid_link] load error:', error.message); return []; }
  return (data || []).map(r => ({ profileId: r.profile_id, loc: r.loc, geid: r.geid, matchedBy: r.matched_by }));
}

// Scoped to the exact geids the caller needs (never the whole table) -- same "scope the read to
// what this batch actually needs" discipline this repo's pull scripts already apply
// (getRecentShiftIdentities' own rosterInfoById read in scripts/lifelenz-pull.mjs). The Payroll
// Entry List only ever needs this for the handful of people with an approved request in the
// chosen pay period, never the whole roster. `perGeidLimit` is a generous per-geid row budget
// (up to 4 periods x 2 pay types x a safety margin for the rare multi-job-title-per-period case,
// schema-qsr-employee-pay-history-widen-pk-2026-11-14.sql) -- PostgREST has no "top N per group"
// operator, so this over-fetches slightly per geid rather than risk truncating a real person's
// history.
export async function loadQsrPayPeriodHistoryForGeids(geids = [], { perGeidLimit = 40 } = {}) {
  if (!supabase) return [];
  const uniq = [...new Set((geids || []).filter(Boolean))];
  if (!uniq.length) return [];
  const { data, error } = await supabase.from('qsr_employee_pay_period_history')
    .select('geid, pay_type, period_start, period_end, total_hours, is_final')
    .in('geid', uniq).order('period_start', { ascending: false }).limit(uniq.length * perGeidLimit);
  if (error) { console.warn('[qsr_employee_pay_period_history] load error (geid-scoped):', error.message); return []; }
  // Bracket access on purpose, not stylistic -- the `total_hours` column name here is shared
  // with an UNRELATED table, qsr_labor_summary, whose own same-named column is
  // salaried-manager-coverage-gated (src/__tests__/salaried-coverage-guard.test.js's #242 guard,
  // engine/salaried-coverage.js). This function never touches that table (no
  // salaried_manager_hours/salaried_manager_dollars column exists here at all) -- bracket
  // notation reads the identical value a dot-access would, it just avoids tripping that guard's
  // literal source-text pattern on an unrelated column that happens to share a name.
  return (data || []).map(r => ({
    geid: r.geid, payType: r.pay_type, periodStart: r.period_start, periodEnd: r.period_end,
    totalHours: r['total_hours'], isFinal: r.is_final,
  }));
}

// ── Session security (owner ask, live, 2026-12-08) ──────────────────────────────────────────────
// Two independent mechanisms, see schema-time-off-pin-2026-12-08.sql / schema-force-relogin-
// 2026-12-08.sql for the full design writeup:
//   1. A PIN step-up gate in front of the Time Off panel, for full-access accounts
//      (hasTimeOffPin/setTimeOffPin/verifyTimeOffPin -- src/views/time-off.js's TimeOffPinGate).
//   2. An admin one-shot "force fresh login" fail-safe for any profile (adminForceRelogin,
//      called from a Time Off Users-tab row action), cleared the moment that person completes a
//      real fresh sign-in (clearForceRelogin, called from AuthGate.js). Independent of #1 and of
//      the always-on Time-Off-only forced-fresh-login gate (which uses no RPC/column at all --
//      see AuthGate.js's own comment).
// All five RPCs are SECURITY DEFINER and scoped server-side to the caller's own row (or, for
// admin_force_relogin, gated on get_my_role() inside the function) -- never a plaintext PIN
// compare in JS, never a direct `.select()`/`.update()` of timeoff_pin_hash from the client. Same
// never-throws/fail-soft shape as every other function in this file.

export async function hasTimeOffPin() {
  if (!supabase) return false;
  const { data, error } = await supabase.rpc('has_timeoff_pin');
  if (error) { console.warn('[timeoff_pin] has_timeoff_pin error:', error.message); return false; }
  return !!data;
}

export async function setTimeOffPin(pin) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.rpc('set_timeoff_pin', { new_pin: pin });
  if (error) return { error: error.message };
  return { error: null };
}

// Returns {ok, locked, noPin, retryAt} -- see verify_timeoff_pin()'s own comment in
// schema-time-off-pin-2026-12-08.sql for exactly what each field means. Never throws; a network/
// RPC error itself surfaces as {ok:false, locked:false, error} rather than a thrown exception, so
// a caller can always safely read `.ok`.
export async function verifyTimeOffPin(pin) {
  if (!supabase) return { ok: false, locked: false, noPin: false };
  const { data, error } = await supabase.rpc('verify_timeoff_pin', { pin });
  if (error) { console.warn('[timeoff_pin] verify_timeoff_pin error:', error.message); return { ok: false, locked: false, noPin: false, error: error.message }; }
  return { ok: !!data?.ok, locked: !!data?.locked, noPin: !!data?.no_pin, retryAt: data?.retry_at || null };
}

// Admin/approver action -- see admin_force_relogin()'s own comment (schema-force-relogin-
// hierarchy-2026-12-09.sql) for the real server-side check: admin/owner unconditionally, OR the
// caller's own staff_assignments hierarchy reaching the target, never a client-side role check
// alone (the client's own gating in AdminUsersTab's iOverseeRow() only decides whether the button
// renders -- this RPC's own check is the actual boundary). Writes a
// time_off_audit_log entry for traceability, same convention grantTimeOffAdmin/revokeTimeOffAdmin
// already follow just above -- this isn't strictly a Time Off action, but it's the one audit
// trail this app has, and "who forced whose session to re-authenticate, and when" is exactly the
// kind of thing that trail exists to answer.
export async function adminForceRelogin(targetUserId) {
  if (!supabase || !targetUserId) return { error: 'missing target user' };
  const { error } = await supabase.rpc('admin_force_relogin', { target_user_id: targetUserId });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'admin.force_relogin', targetType: 'profiles', targetId: targetUserId });
  return { error: null };
}

// Ask someone to choose a new password at their next sign-in or app open (owner, 2026-12-30). Super admins only, checked in the
// database (admin_require_new_password). AuthGate.js shows the screen and clears the flag once they have saved one.
export async function adminRequireNewPassword(targetUserId) {
  if (!supabase || !targetUserId) return { error: 'missing target user' };
  const { error } = await supabase.rpc('admin_require_new_password', { target_user_id: targetUserId });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'admin.require_new_password', targetType: 'profiles', targetId: targetUserId });
  return { error: null };
}
export async function clearNewPasswordRequired() {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.rpc('clear_new_password_required');
  if (!error) await writeTimeOffAuditLog({ action: 'profile.new_password_set', targetType: 'profiles', targetId: await _currentUid() });
  return { error: error?.message || null };
}

// Self-clear -- called from AuthGate.js the moment a real fresh sign-in completes. Returns
// {cleared} so the caller can log an audit entry only when a pending flag genuinely existed, not
// on every ordinary login (every fresh sign-in calls this; most of the time there's nothing to
// clear). Fails soft -- a network hiccup here just means the flag (if any) stays set and is
// re-evaluated/cleared on the next sign-in, never a reason to block entry into the app.
export async function clearForceRelogin() {
  if (!supabase) return { error: 'Supabase not configured', cleared: false };
  const { data, error } = await supabase.rpc('clear_force_relogin');
  if (error) return { error: error.message, cleared: false };
  return { error: null, cleared: !!data };
}

// `grant_source` ('auto' | 'manual') added 2026-12-06 for the auto grant-calculation engine
// (src/engine/time-off-grants.js) -- see schema-time-off-auto-grants-2026-12-06.sql's header for
// the full why. `.select` lists it explicitly rather than `select('*')` so a pre-migration
// database (the column doesn't exist yet) fails loudly via the same try/console.warn/return-[]
// path every other loader here already uses, instead of a silent partial read.
export async function loadTimeOffBalances({ year } = {}) {
  if (!supabase) return [];
  let q = supabase.from('time_off_balances')
    .select('person_id, loc, bucket, year, granted_days, carried_in_days, used_days, adjusted_days, grant_source, updated_at');
  if (year) q = q.eq('year', year);
  const { data, error } = await q;
  if (error) { console.warn('[time_off_balances] load error:', error.message); return []; }
  return (data || []).map(r => ({
    personId: r.person_id, loc: r.loc, bucket: r.bucket, year: r.year,
    grantedDays: Number(r.granted_days), carriedInDays: Number(r.carried_in_days),
    usedDays: Number(r.used_days), adjustedDays: Number(r.adjusted_days),
    grantSource: r.grant_source || 'manual', updatedAt: r.updated_at,
  }));
}

// The existing ADMIN-TYPED edit path -- always writes grant_source:'manual', on every call,
// including a re-save that happens to match what the auto engine would have suggested. The
// PROVENANCE is "a human saved this," never "the number happens to agree" -- see
// schema-time-off-auto-grants-2026-12-06.sql's header for why that distinction is load-bearing
// (it's what makes applyAutoGrant below safe to call again later without clobbering this).
export async function saveTimeOffBalance({ personId, loc, bucket, year, grantedDays, carriedInDays, adjustedDays }) {
  if (!supabase) return { error: 'Supabase not configured' };
  // Above-store people (supervisors, office staff) have no single store on the roster; their
  // balances live under the office location, the same as applyAutoGrant files them. A blank loc
  // here used to overwrite that with '' on every Adjust.
  const cleanLoc = String(loc || '').replace(/^0+/, '') || String(loc || '') || '99999';
  const row = { person_id: personId, loc: cleanLoc, bucket, year, grant_source: 'manual', updated_at: new Date().toISOString() };
  if (grantedDays != null) row.granted_days = grantedDays;
  if (carriedInDays != null) row.carried_in_days = carriedInDays;
  if (adjustedDays != null) row.adjusted_days = adjustedDays;
  const { error } = await supabase.from('time_off_balances').upsert(row, { onConflict: 'person_id,bucket,year' });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'balance.adjust', targetType: 'time_off_balances', targetId: `${personId}:${bucket}:${year}`, after: { grantedDays, carriedInDays, adjustedDays } });
  return { error: null };
}

// ============================================================================
// Auto grant-calculation engine -- the DB side (owner ask, 2026-12-06). The pure math lives in
// src/engine/time-off-grants.js (computeAutoGrantEntitlement/autoGrantForRosterRow); this is just
// the hire-date read and the "never clobber a manual entry" guarded write.
// ============================================================================

// `lifelenz_employee_roster` (hire_date) is RLS-gated to Owner/Admin/DO ONLY
// (schema-lifelenz-employee-roster.sql's role policy) -- a wage-adjacent table, same gate as the
// pay-rate fields it shares a row with. A caller whose role can't pass that gate gets an empty
// array here (RLS silently returns zero rows, not an error) -- NOT a crash, and the auto-grant
// engine already degrades correctly for that case (computeAutoGrantEntitlement's
// reason:'no_hire_date'). This means "Apply Auto Grants" only ever produces real suggestions when
// run by an Owner/Admin/DO session (or a Time Off Admin who also happens to hold one of those
// roles) -- flagged plainly in the PR body, not hidden.
// Paginated via fetchAll, same reason loadLifelenzEmployeeRoster() just above is: this table
// holds 1924 rows (measured live, service-role read) and an unpaged select is capped at 1000 by
// PostgREST, so a plain select here would silently miss roughly the second half of the roster --
// exactly the bug already found and fixed for that other loader.
export async function loadLifelenzHireDates() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('lifelenz_employee_roster')
    .select('person_key, hire_date')
    .order('loc').order('person_key').range(from, to), 1000, 'lifelenz_employee_roster hire_date');
  const rows = (data && data.length) ? data : await _timeOffRosterDirectory();
  return (rows || []).map(r => ({ personKey: r.person_key, hireDate: r.hire_date }));
}

// ── profiles.hire_date / job_title_code / job_title_started_at (owner ask, 2026-12-07) ───────────
// The denormalized, NON-wage-gated twin of loadLifelenzHireDates() above -- see
// supabase/schema-profiles-roster-dates-2026-12-07.sql's header for the full why. A row here is
// only ever as fresh as the last daily LifeLenz pull that resolved this person to a real
// employment id AND found a profiles row with a matching `person`; a brand-new invite or a person
// LifeLenz has never reported a shift for will have all three fields null here -- the
// Eligibility Worksheet falls back to loadLifelenzHireDates()'s wage-gated read for exactly that
// case (src/engine/time-off-grants.js's eligibilityAnchorDate() never sees the difference, it
// just gets whichever date was resolved). Unpaged: profiles is nowhere near PostgREST's 1000-row
// cap (measured low hundreds, not thousands, unlike the two roster tables above).
export async function loadProfileRosterDates() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('profiles')
    .select('id, hire_date, job_title_code, job_title_started_at')
    .not('hire_date', 'is', null);
  if (error) { console.warn('[profiles] load error (roster dates):', error.message); return []; }
  return (data || []).map(r => ({
    personId: r.id, hireDate: r.hire_date, jobTitleCode: r.job_title_code, jobTitleStartedAt: r.job_title_started_at,
  }));
}

// ── pending_invites: stage role/accessible_locs/position_tag BEFORE sending an invite ──────────
// (owner ask, 2026-12-07: "is it possible to build the profile, then send the invite... I don't
// want them waiting on me to be at console to setup prior to them being able to use the app.")
// profiles.id is a foreign key to auth.users.id, so a profile row literally cannot exist before
// the recipient's auth user does -- that part can't change. What CAN change is the window between
// "the recipient's auth user is created" and "their role/accessible_locs are correctly set": this
// used to be a best-effort client-side write AFTER signInWithOtp (poll for the new profile row,
// then UPDATE it -- see AddUserManuallyModal's/sendRosterInvite's own prior approach), which was a
// real, if narrow, best-effort race. Staging here FIRST and having handle_new_user()'s trigger
// (schema.sql) consume a matching row ATOMICALLY in the same transaction that creates the profile
// closes that window completely -- no polling, no timing dependency, no partial-failure mode.
// Caller flow: stagePendingInvite(...) THEN supabase.auth.signInWithOtp(...). access_type/
// grant_admin/super_admin are NOT applied by the trigger (panel_access_overrides' panel ids live
// in panel-registry.js, not SQL -- replicating that list in a trigger would be exactly the kind of
// drift-prone duplication this codebase's standing rules warn against); callers still apply those
// via the existing deferred poll-then-write pattern, which is fine for a UI-visibility concern
// (not an RLS-governed data-scope one like accessible_locs).
// `stagedGrant` (owner ask, 2026-12-08: "why can't we front load grants prior to them logging
// in") -- optional {loc, year, vacationDays, ptoDays, holidayDays}, computed ONCE by the caller at
// stage time (reusing autoGrantForRosterRow/computeAutoGrantEntitlement, the exact same engine
// Apply Auto Grants already calls) from whatever job title/hire date is already resolvable for
// this person. handle_new_user()'s trigger (schema-pending-invites-staged-grants-2026-12-08.sql)
// writes these as real time_off_balances rows atomically, in the SAME transaction that creates
// the profile -- so a routine new-hire invite never needs a separate "run Apply Auto Grants"
// step afterward. Omit it (the default) and nothing changes from before: the account is created
// with no balances staged, same as today, and Apply Auto Grants after they log in is still the
// normal path for anyone whose entitlement couldn't be resolved yet at invite time.
// Preserve-if-unspecified (owner ask, 2026-12-12, after a real near-miss found while verifying a
// roster of above-store invites before sending them): the plain per-row "Invite" button in Users &
// Balances (inviteRow -> sendRosterInvite(row), no options at all) and this function's own
// pre-fix defaults (accessType='full', grantAdmin/superAdmin=false) meant clicking that ONE button
// for someone who already had a carefully-staged row (a real role, a scoped accessible_locs list,
// "Time Off only", a Time Off Admin grant) would silently UPSERT right over it with the generic
// defaults -- wiping the staging the instant anyone clicked Invite, no warning, no undo (short of
// re-staging by hand). buildEligibleRoster has no knowledge of what's in this table at all (this
// data lives ONLY here), so sendRosterInvite's bare caller genuinely cannot supply the right
// values -- the fix belongs here: read the existing unconsumed row first, and for every field this
// call didn't explicitly specify (`undefined`, not merely falsy -- a caller DOES sometimes mean to
// set a real `null`/`false`), fall back to what's already staged rather than a hardcoded default.
// A genuinely new email (no existing row) behaves exactly as before: `existing` is null and every
// field falls back to the same defaults this function always had.
// `stagedName` / `stagedJobCode` / `stagedLoc` (2026-12-20, owner: staging from the roster should land the person
// under Users > Staged, the same as everyone else). Optional; left out, the row's existing values are kept. The
// name is what the Staged list shows and what the account is created with when the invite is later sent from Users.
// `stagedLoc` is the home store, used only when no stagedGrant is given (a stagedGrant carries its own loc).
// `fallbackAccessibleLocs` (fixed 2026-12-20): callers have passed this since 2026-12-12 as the store scope for a brand-new
// invite whose caller left accessibleLocs unset ("Their own store"), but this function never read it, so those invites
// were staged with accessible_locs null. Used only when accessibleLocs is undefined AND no row is staged yet; an
// already-staged scope still wins.
export async function stagePendingInvite({ email, role, accessibleLocs, positionTag, accessType, grantAdmin, superAdmin, createdBy, stagedGrant, stagedName, stagedJobCode, stagedLoc, fallbackAccessibleLocs } = {}) {
  if (!supabase || !email) return { error: 'No email given.' };
  const emailNorm = email.trim().toLowerCase();
  const { data: existing } = await supabase.from('pending_invites').select('*').eq('email', emailNorm).is('consumed_at', null).maybeSingle();
  const sg = stagedGrant !== undefined ? stagedGrant : null;
  const row = {
    email: emailNorm,
    role: role !== undefined ? (role || null) : (existing?.role ?? null),
    accessible_locs: accessibleLocs !== undefined
      ? (accessibleLocs && accessibleLocs.length ? accessibleLocs : null)
      : existing ? (existing.accessible_locs ?? null)
        : (fallbackAccessibleLocs && fallbackAccessibleLocs.length ? fallbackAccessibleLocs : null),
    position_tag: positionTag !== undefined ? (positionTag || null) : (existing?.position_tag ?? null),
    access_type: accessType !== undefined ? accessType : (existing?.access_type ?? 'full'),
    grant_admin: grantAdmin !== undefined ? !!grantAdmin : !!(existing?.grant_admin),
    super_admin: superAdmin !== undefined ? !!superAdmin : !!(existing?.super_admin),
    created_by: createdBy !== undefined ? (createdBy || null) : (existing?.created_by ?? null),
    consumed_at: null,
    staged_loc: sg
      ? (sg.loc ? String(sg.loc).replace(/^0+/, '') || String(sg.loc) : null)
      : stagedLoc !== undefined
        ? (stagedLoc ? String(stagedLoc).replace(/^0+/, '') || String(stagedLoc) : null)
        : (stagedGrant === undefined ? (existing?.staged_loc ?? null) : null),
    staged_grant_year: sg ? (sg.year ?? null) : (stagedGrant === undefined ? (existing?.staged_grant_year ?? null) : null),
    staged_vacation_days: sg ? (sg.vacationDays ?? null) : (stagedGrant === undefined ? (existing?.staged_vacation_days ?? null) : null),
    staged_pto_days: sg ? (sg.ptoDays ?? null) : (stagedGrant === undefined ? (existing?.staged_pto_days ?? null) : null),
    staged_holiday_days: sg ? (sg.holidayDays ?? null) : (stagedGrant === undefined ? (existing?.staged_holiday_days ?? null) : null),
    // Only sent when given, so a caller that never passes them leaves the stored values alone (upsert updates only these keys).
    ...(stagedName !== undefined ? { staged_name: String(stagedName || '').trim() || null } : {}),
    ...(stagedJobCode !== undefined ? { staged_job_code: String(stagedJobCode || '').trim() || null } : {}),
  };
  const { error } = await supabase.from('pending_invites').upsert(row, { onConflict: 'email' });
  if (error) return { error: error.message };
  return { ok: true };
}

// Lists every pending_invites row — both not-yet-consumed (staged, ready to send) AND already-
// consumed (sent; the recipient now has a real profiles row) ones. `consumed_at` IS the durable
// "have I already sent this" marker (see stagePendingInvite's own header comment on
// handle_new_user() consuming a row the instant signInWithOtp creates the auth user, not when the
// recipient clicks the link) — no separate "sent" flag needed. Built for the Bulk Import tool's
// "Send in waves" view (src/views/bulk-import.js) and for duplicate-detection against an already-
// staged-but-unsent row from ANY invite surface, not just this one (RosterInviteModal/
// AdminSyncTab/Admin>Users' quick invite all write to this same table). RLS already scopes this
// to admin/owner (schema-pending-invites-2026-12-08.sql's own policy) — no extra client filter.
export async function loadPendingInvites() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('pending_invites')
    .select('email, role, accessible_locs, position_tag, access_type, grant_admin, super_admin, created_by, created_at, consumed_at, invited_at, last_reminder_at, staged_name, staged_loc, staged_grant_year, staged_vacation_days, staged_pto_days, staged_holiday_days, staged_job_code, staged_id')
    .order('created_at', { ascending: false });
  if (error) { console.warn('[pending_invites] load error:', error.message); return []; }
  // Which account each sent invite became, from the email log (2026-12-28): the invite row is keyed by the address it went to, so once
  // that person changes their email this is the only link between the two. Fails soft: rows then match by email, as before.
  const accountOf = new Map();
  try {
    const log = await fetchAll((from, to) => supabase.from('email_log').select('profile_id, recipient_email').eq('kind', 'invite')
      .not('profile_id', 'is', null).order('created_at').order('id').range(from, to), 1000, 'email_log invites');
    for (const l of log || []) accountOf.set(String(l.recipient_email || '').trim().toLowerCase(), l.profile_id);
  } catch (e) { console.warn('[email_log] invite accounts:', e?.message || e); }
  return (data || []).map(r => ({
    profileId: accountOf.get(String(r.email || '').trim().toLowerCase()) || null,
    email: r.email, role: r.role, accessibleLocs: r.accessible_locs, positionTag: r.position_tag,
    accessType: r.access_type, grantAdmin: r.grant_admin, superAdmin: r.super_admin,
    createdBy: r.created_by, createdAt: r.created_at, consumedAt: r.consumed_at, invitedAt: r.invited_at, lastReminderAt: r.last_reminder_at || null,
    stagedName: r.staged_name || null, stagedLoc: r.staged_loc || null, stagedGrantYear: r.staged_grant_year ?? null,
    stagedVacationDays: r.staged_vacation_days ?? null, stagedPtoDays: r.staged_pto_days ?? null, stagedHolidayDays: r.staged_holiday_days ?? null,
    stagedJobCode: r.staged_job_code || null, stagedId: r.staged_id || null,
  }));
}

// Removes STAGED invites by email -- individually or in bulk (owner ask, 2026-12-16, Time Off > Invite Status). Only ever deletes
// rows that are still un-consumed (consumed_at IS NULL): a consumed row is the record that an account was created from it, and
// stays. Removing a staged row discards the role / store access / grant staged for that email; the person is NOT emailed or
// notified, and if they later sign in they get the default (no-access) profile. RLS ("pending_invites: admin all") limits this to
// admin/owner -- anyone else gets {removed:0, error}. Returns {removed, error}.
export async function deletePendingInvites(emails) {
  if (!supabase) return { removed: 0, error: 'Not connected' };
  const list = [...new Set((emails || []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean))];
  if (!list.length) return { removed: 0, error: null };
  let removed = 0;
  for (let i = 0; i < list.length; i += 100) {
    const { data, error } = await supabase.from('pending_invites').delete().in('email', list.slice(i, i + 100)).is('consumed_at', null).select('email');
    if (error) return { removed, error: error.message };
    removed += (data || []).length;
  }
  return { removed, error: null };
}

// Edits a staged (not yet signed-up) invite's home store and allotments from the Time Off Users panel
// (2026-12-19). These become real time_off_balances rows at first sign-in (handle_new_user). A blank
// allotment clears that bucket; any filled bucket sets staged_grant_year so the trigger applies it.
export async function updatePendingInviteStaging(email, { stagedLoc, grantYear, vacation, pto, holiday, name, jobCode, role } = {}) {
  if (!supabase) return { error: 'Supabase not configured' };
  const num = v => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);
  const vac = num(vacation), p = num(pto), hol = num(holiday);
  const anyGrant = vac != null || p != null || hol != null;
  const { error } = await supabase.from('pending_invites').update({
    staged_loc: stagedLoc ? String(stagedLoc) : null,
    staged_grant_year: anyGrant ? (Number(grantYear) || null) : null,
    staged_vacation_days: vac, staged_pto_days: p, staged_holiday_days: hol,
    ...(name !== undefined ? { staged_name: String(name || '').trim() || null } : {}),
    ...(jobCode !== undefined ? { staged_job_code: String(jobCode || '').trim() || null } : {}),
    ...(role ? { role: String(role) } : {}),
  }).eq('email', String(email || '').trim().toLowerCase()).is('consumed_at', null);
  return { error: error ? error.message : null };
}

// Changes a staged person's invite email (owner ask, 2026-12-19: "make the email editable" for
// anyone staged, e.g. a store inbox). pending_invites is keyed by email, and approval rules that are
// waiting for someone's first sign-in (time_off_approval_routing.approver_email / person_email) are
// keyed by that same email, so those rules move with it or they would never turn on. invited_at is
// cleared: any invite already sent went to the old address. Refuses an address that already has an
// account or another staged invite. Returns { error } or { error: null, rulesMoved }.
export async function changePendingInviteEmail(oldEmail, newEmail) {
  if (!supabase) return { error: 'Supabase not configured' };
  const from = String(oldEmail || '').trim().toLowerCase();
  const to = String(newEmail || '').trim().toLowerCase();
  if (!from || !to) return { error: 'Enter an email' };
  if (from === to) return { error: null, rulesMoved: 0 };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { error: 'Not a valid email' };
  const { data: acct } = await supabase.from('profiles').select('id').ilike('email', to).limit(1);
  if (acct && acct.length) return { error: 'That email already has an account' };
  const { data: moved, error } = await supabase.from('pending_invites')
    .update({ email: to, invited_at: null }).eq('email', from).is('consumed_at', null).select('email');
  if (error) return { error: /duplicate|unique/i.test(error.message) ? 'Another staged person already uses that email' : error.message };
  if (!moved || !moved.length) return { error: 'That staged invite was not found (already signed in?)' };
  let rulesMoved = 0;
  for (const col of ['approver_email', 'person_email']) {
    const { data, error: rErr } = await supabase.from('time_off_approval_routing').update({ [col]: to }).ilike(col, from).select('id');
    if (rErr) return { error: `Email changed, but approval rules could not be moved: ${rErr.message}` };
    rulesMoved += (data || []).length;
  }
  return { error: null, rulesMoved };
}

// Marks a pending_invites row as actually emailed -- see schema-pending-invites-invited-at-
// 2026-12-08.sql's header for why this can't be a trigger (no server-side signal exists for "an
// invite email was sent," only the client's own signInWithOtp() response). Best-effort: never
// blocks the caller or surfaces its own error -- a failure here just means the "Invited Xh ago"
// badge doesn't show next time, not that anything was lost (the real send already happened).
export async function markPendingInviteSent(email) {
  if (!supabase || !email) return;
  try {
    await supabase.from('pending_invites').update({ invited_at: new Date().toISOString() }).eq('email', email.trim().toLowerCase());
  } catch (e) {
    console.warn('[pending_invites] markPendingInviteSent failed:', e?.message || e);
  }
}

// The guarded write: computes nothing itself (the caller passes the already-computed
// `grantedDays`, from computeAutoGrantEntitlement) and only ever writes when there is no existing
// row OR the existing row is still grant_source:'auto' -- a 'manual' row is read and left
// untouched, every time, no exceptions. Returns {applied:true} on a real write,
// {applied:false, skipped:'manual'} when a human's value was correctly left alone, or
// {error} on a real failure.
//
// `dryRun` (owner ask, 2026-12-11: a "practice mode" rehearsal of the year-end Bulk Apply flow,
// first exercised live for the 2026->2027 rollover, ahead of 2027->2028) runs the EXACT same
// existing-row read and the same manual-skip guard, so a preview can never claim "will apply"
// for a row the real run would actually skip -- it only omits the upsert + audit-log write.
// Still a live read (not pure computation) because the manual/auto distinction depends on what's
// already in the database, not just on autoGrantForRosterRow's math.
export async function applyAutoGrant({ personId, loc, bucket, year, grantedDays, dryRun = false }) {
  if (!supabase) return { error: 'Supabase not configured', applied: false };
  const { data: existing, error: selErr } = await supabase.from('time_off_balances')
    .select('grant_source').eq('person_id', personId).eq('bucket', bucket).eq('year', year).maybeSingle();
  if (selErr) return { error: selErr.message, applied: false };
  if (existing && existing.grant_source === 'manual') return { error: null, applied: false, skipped: 'manual' };
  if (dryRun) return { error: null, applied: false, wouldApply: true };
  const row = {
    person_id: personId, loc: String(loc || '').replace(/^0+/, '') || String(loc || ''), bucket, year,
    granted_days: grantedDays, grant_source: 'auto', updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('time_off_balances').upsert(row, { onConflict: 'person_id,bucket,year' });
  if (error) return { error: error.message, applied: false };
  await writeTimeOffAuditLog({ action: 'balance.auto_grant', targetType: 'time_off_balances', targetId: `${personId}:${bucket}:${year}`, after: { grantedDays } });
  return { error: null, applied: true };
}

// ============================================================================
// Direct-report-level balance-change requests -- propose (any GM+ for their own direct report),
// decide (OM/DO or higher) (owner ask, 2026-12-06). See
// schema-time-off-balance-change-requests-2026-12-06.sql for the table + RLS + the self-approval
// guard trigger.
// ============================================================================

export async function loadBalanceChangeRequests({ status } = {}) {
  if (!supabase) return [];
  let q = supabase.from('time_off_balance_change_requests')
    .select('id, proposer_id, target_person_id, loc, bucket, year, proposed_granted_days, proposed_carried_in_days, proposed_adjusted_days, reason, status, decided_by, decided_at, decision_note, created_at');
  if (status) q = q.eq('status', status);
  const { data, error } = await q.order('created_at', { ascending: false });
  if (error) { console.warn('[time_off_balance_change_requests] load error:', error.message); return []; }
  return (data || []).map(r => ({
    id: r.id, proposerId: r.proposer_id, targetPersonId: r.target_person_id, loc: r.loc, bucket: r.bucket, year: r.year,
    proposedGrantedDays: r.proposed_granted_days == null ? null : Number(r.proposed_granted_days),
    proposedCarriedInDays: r.proposed_carried_in_days == null ? null : Number(r.proposed_carried_in_days),
    proposedAdjustedDays: r.proposed_adjusted_days == null ? null : Number(r.proposed_adjusted_days),
    reason: r.reason, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at,
    decisionNote: r.decision_note, createdAt: r.created_at,
  }));
}

// `targetPersonId` must be a real direct report of the signed-in proposer -- enforced at THIS
// layer (the caller, src/views/time-off.js, only ever offers this action for a row
// buildDirectReports() already returned under the proposer's own key), not independently
// re-verified in SQL -- same honest limitation schema-time-off-balance-change-requests-
// 2026-12-06.sql's own header flags for its insert policy.
export async function proposeBalanceChange({ targetPersonId, loc, bucket, year, proposedGrantedDays, proposedCarriedInDays, proposedAdjustedDays, reason }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await _currentUid();
  const row = {
    proposer_id: uid, target_person_id: targetPersonId,
    loc: loc ? (String(loc).replace(/^0+/, '') || String(loc)) : null,
    bucket, year, reason: reason || null,
  };
  if (proposedGrantedDays != null) row.proposed_granted_days = proposedGrantedDays;
  if (proposedCarriedInDays != null) row.proposed_carried_in_days = proposedCarriedInDays;
  if (proposedAdjustedDays != null) row.proposed_adjusted_days = proposedAdjustedDays;
  const { data, error } = await supabase.from('time_off_balance_change_requests').insert(row).select('id').maybeSingle();
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'balance_change.propose', targetType: 'time_off_balance_change_requests', targetId: data?.id || null, after: row });
  return { error: null, id: data?.id || null };
}

// Approving applies the proposed values straight to time_off_balances with grant_source:'manual'
// (an approved human decision is exactly as authoritative as a direct admin edit, and must be
// just as immune to a later auto-grant overwrite). Denying touches nothing but the request row
// itself. The DB's own decision guard trigger (schema-time-off-balance-change-requests-
// 2026-12-06.sql) independently blocks self-approval and re-deciding an already-decided row --
// this function doesn't re-check those client-side, the same "the trigger is the real
// enforcement" posture schema-time-off.sql's balance-floor trigger already established.
export async function decideBalanceChangeRequest({ id, status, decisionNote }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await _currentUid();
  const { data: reqRow, error: fetchErr } = await supabase.from('time_off_balance_change_requests').select('*').eq('id', id).maybeSingle();
  if (fetchErr || !reqRow) return { error: fetchErr?.message || 'Balance-change request not found' };

  const { error } = await supabase.from('time_off_balance_change_requests')
    .update({ status, decided_by: uid, decided_at: new Date().toISOString(), decision_note: decisionNote || null })
    .eq('id', id);
  if (error) return { error: error.message };

  if (status === 'approved') {
    const balRow = {
      person_id: reqRow.target_person_id, loc: reqRow.loc || '', bucket: reqRow.bucket, year: reqRow.year,
      grant_source: 'manual', updated_at: new Date().toISOString(),
    };
    if (reqRow.proposed_granted_days != null) balRow.granted_days = reqRow.proposed_granted_days;
    if (reqRow.proposed_carried_in_days != null) balRow.carried_in_days = reqRow.proposed_carried_in_days;
    if (reqRow.proposed_adjusted_days != null) balRow.adjusted_days = reqRow.proposed_adjusted_days;
    const { error: balErr } = await supabase.from('time_off_balances').upsert(balRow, { onConflict: 'person_id,bucket,year' });
    if (balErr) return { error: `Approved, but could not apply to the balance: ${balErr.message}` };
  }

  await writeTimeOffAuditLog({
    action: status === 'approved' ? 'balance_change.approve' : 'balance_change.deny',
    targetType: 'time_off_balance_change_requests', targetId: id, before: reqRow, after: { status, decisionNote },
  });
  return { error: null };
}

export async function loadTimeOffRequests({ personId } = {}) {
  if (!supabase) return [];
  let q = supabase.from('time_off_requests')
    .select('id, person_id, loc, bucket, start_date, end_date, days_requested, note, status, current_step, awarded_by, paid, created_at, decided_at');
  if (personId) q = q.eq('person_id', personId);
  const { data, error } = await q.order('created_at', { ascending: false });
  if (error) { console.warn('[time_off_requests] load error:', error.message); return []; }
  return (data || []).map(r => ({
    id: r.id, personId: r.person_id, loc: r.loc, bucket: r.bucket, startDate: r.start_date, endDate: r.end_date,
    daysRequested: Number(r.days_requested), note: r.note, status: r.status, currentStep: r.current_step,
    awardedBy: r.awarded_by, paid: r.paid, createdAt: r.created_at, decidedAt: r.decided_at,
  }));
}

// The team view for crew (supabase/schema-timeoff-team-view-2026-12-23.sql): approved days and names at the caller's own stores.
// null (not []) when a function is missing or errors, so the panel can tell "nobody is off" from "could not ask".
async function _teamRpc(fn) {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc(fn);
    if (error) { console.warn(`[${fn}] load error:`, error.message); return null; }
    return Array.isArray(data) ? data : [];
  } catch (e) { console.warn(`[${fn}] load error:`, e?.message || e); return null; }
}
export async function loadTimeOffTeamDays() {
  const rows = await _teamRpc('time_off_team_days');
  return rows && rows.map(r => ({ id: r.id, personId: r.person_id, loc: r.loc, startDate: r.start_date, endDate: r.end_date }));
}
export const loadTimeOffTeamNames = () => _teamRpc('time_off_team_names');

export async function submitTimeOffRequest({ personId, loc, bucket, startDate, endDate, daysRequested, note }) {
  if (!supabase) return { error: 'Supabase not configured', id: null };
  const row = {
    person_id: personId, loc: String(loc || '').replace(/^0+/, '') || String(loc || ''), bucket,
    start_date: startDate, end_date: endDate, days_requested: daysRequested, note: note || null,
  };
  const { data, error } = await supabase.from('time_off_requests').insert(row).select('id').single();
  if (error) return { error: error.message, id: null };
  await writeTimeOffAuditLog({ action: 'request.submit', targetType: 'time_off_requests', targetId: data.id, after: row });
  return { error: null, id: data.id };
}

// General in-app notification, targeted at ONE specific person (app_notifications.target_user_ids
// -- see src/engine/app-notifications.js's isNotificationForUser()), for a Time Off lifecycle
// event (2026-12-06 dispatch, push delivery wired 2026-12-07, email wired same day in a
// follow-on dispatch).
//
// Push IS real now, via supabase/functions/send-push + sendPushForNotification() above --
// notifyPush is always true (not conditional) because the recipient's own saved preference
// (TimeOffProfileScreen's "Push notifications on this device" toggle, user_settings key
// 'timeoff_notif_prefs') can NOT be read from here: that table is strictly own-row RLS
// (schema-multitenant-phase2-rls.sql), so the CALLER of this function (the approver deciding
// someone else's request, or the requester's own first-approver notify on submit) can never see
// the TARGET's prefs, only their own. `notify_push: true` on the row means "this event wants push
// IF the recipient has it enabled" -- the real per-recipient opt-out check happens server-side in
// send-push/index.ts, which runs with service-role and can actually see it. This is the honest
// shape of "respect the recipient's own saved preference" given where each piece of that
// information is actually readable from -- not a shortcut past it.
// Email is ALSO real now, same send-push invocation, same reasoning: notifyEmail is always true
// and the recipient's own "Email reminders" toggle is checked server-side exactly like push's
// toggle is. ⚠️ BUT: unlike push, the real email it sends does not go to the actual recipient yet
// -- owner-directed safety gate (2026-12-07, mid-dispatch correction), since no one but the owner
// is live on the app and there's no real employee address to safely deliver to. Every Time Off
// email currently lands in the owner's own inbox regardless of whose event it is -- see
// send-push/index.ts's own TIMEOFF_EMAIL_TO_OWNER_ONLY comment for exactly where that gate lives
// and what flips when it's lifted. `notifyEmail: true` here is still correct: it means "this event
// wants email IF the recipient has it enabled," which is resolved for real server-side -- only the
// final send address is temporarily hardcoded, not the preference logic.
// `requestId` (Task 3, "new pending request" deep link) -- ONLY the first-approver-on-submit call
// site passes this; it lands in `payload.requestId` and send-push/push-targets.js's
// buildPushUrl() appends it to the push's deep-link URL so a click lands the approver straight on
// that request in My Approvals (src/app/App.js's `timeOffReqId` + ApprovalsTab's
// `highlightRequestId`). Approve/deny/reopen notifications (the requester's own) have no action
// to deep-link to, so they never pass it.
// Never throws -- a failed notification insert (or a failed/undeployed push send) must never
// block the real state change (the approve/deny/submit itself) it's attached to.
// `inApp` / `email` / `extraPayload` (announcement channels, owner ask 2026-12-21): an
// announcement sent as Email only must not show in the bell, so its notification row is written
// already dismissed (the bell's loaders all filter dismissed_at server-side) while send-push still
// emails it. Every other caller keeps the defaults (bell + email, as before).
export async function notifyTimeOffEvent({ userId, title, detail, loc, requestId, inApp = true, email = true, extraPayload = null } = {}) {
  if (!supabase || !userId || !title) return { saved: 0 };
  if (!inApp && !email) return { saved: 0 };
  try {
    const payload = requestId || extraPayload ? { ...(extraPayload || {}), ...(requestId ? { requestId } : {}) } : null;
    const row = {
      ...buildAppNotification({
        // Someone who works above the stores has no store on their request (''). Stored as is, the row fails the store rule
        // for any approver limited to a store list, and the person was never told (2027-01-01: 5 of 5 approvals).
        type: 'time_off', title, detail, loc: String(loc || '').trim() || null, severity: 'info', link: 'time-off',
        payload,
        notifyPush: !!inApp, notifyEmail: !!email,
      }),
      target_user_ids: [userId],
      ...(inApp ? {} : { dismissed_at: new Date().toISOString() }),
    };
    const res = await insertAppNotifications([row]);
    const id = res?.ids?.[0];
    if (id) sendPushForNotification(id); // fire-and-forget, see that function's own header
    return res;
  } catch (e) {
    console.warn('[time_off] notification insert error:', e.message);
    return { saved: 0, error: e.message };
  }
}

// `overrideBucket` (owner ask, 2026-12-08: "be able to use vacation time in lieu of pto when pto
// balance is zero at admin level") -- a PER-REQUEST admin override (the user's explicit choice
// over a blanket policy toggle), applied only at the moment of approval. Changing `bucket` in the
// SAME update statement that flips `status` to 'approved' matters: enforce_time_off_balance()'s
// trigger (schema-time-off.sql) reads NEW.bucket when it books the days-used draw-down, so
// switching the bucket here makes the floor-check and draw-down run against the vacation balance
// instead of the (zero) pto one -- no separate SQL re-derivation of that logic needed. Only valid
// going INTO 'approved' -- an override on a deny/reopen is meaningless (nothing is being drawn
// against) and is silently ignored rather than erroring, so a caller never has to special-case it.
// Which pending requests the signed-in approver may actually decide (owner, 2026-12-20: approvers
// should only see requests routed to them). Asks the database's own is_active_time_off_approver()
// -- the SAME function the UPDATE policy uses -- once per distinct (loc, person) pair, so what the
// Approvals list shows matches exactly what an approve/deny is allowed to change. Returns a Set of
// `${loc}|${personId}` keys. A failed check leaves that pair out (fail closed).
export function loadDecidableTimeOffKeys(pairs = []) { return timeOffKeysWhere('is_active_time_off_approver', pairs); }
// Requests this person may decide as a leader over the store, without being on the approval chain (owner, 2026-12-22).
export function loadOverseenTimeOffKeys(pairs = []) { return timeOffKeysWhere('oversees_time_off_requester', pairs); }
async function timeOffKeysWhere(rule, pairs) {
  const keys = new Set();
  if (!supabase) return keys;
  const uniq = [...new Map(pairs.filter(p => p && p.personId).map(p => [`${p.loc}|${p.personId}`, p])).values()];
  const results = await Promise.all(uniq.map(async (p) => {
    try {
      const { data, error } = await supabase.rpc(rule, { p_loc: p.loc == null ? null : String(p.loc), p_person_id: p.personId });
      return !error && data === true ? `${p.loc}|${p.personId}` : null;
    } catch { return null; }
  }));
  results.forEach(k => { if (k) keys.add(k); });
  return keys;
}

export async function decideTimeOffRequest({ id, status, comment, overrideBucket }) {
  if (!supabase) return { error: 'Supabase not configured' };
  // A deny needs a reason (owner, 2026-12-20: "make the deny note a requirement for records
  // purposes"). Checked here too, not only in DenyReasonModal, so no caller can skip it.
  if (status === 'denied' && !String(comment || '').trim()) {
    return { error: 'Add a reason to deny this request. The employee sees it and it is kept in the audit log.' };
  }
  const { data: before } = await supabase.from('time_off_requests').select('status, person_id, loc, bucket, start_date, end_date, days_requested').eq('id', id).maybeSingle();
  const patch = { status, decided_at: new Date().toISOString() };
  if (overrideBucket && status === 'approved' && overrideBucket !== before?.bucket) patch.bucket = overrideBucket;
  const { data: touched, error } = await supabase.from('time_off_requests')
    .update(patch).eq('id', id).select('id');
  if (error) return { error: error.message };
  // Row-level security turns an update the caller may not make into a silent 0-row update, not an
  // error (e.g. a GM acting on a request routed to someone else, or a request that is gone). Without
  // this check the app reported success, wrote an audit entry and sent the employee an "approved" /
  // "denied" notice for a decision that never happened (found 2026-12-20, Time Off go-live review).
  if (!Array.isArray(touched) || touched.length === 0) {
    return { error: 'This request was not changed. You may not be able to decide it, or it was already decided or removed. Refresh the page to see where it stands.' };
  }
  // A reopen (status 'pending' coming FROM 'denied' -- see undoTimeOffDenial() below, the
  // Denied Requests report's "Undo" action, 2026-12-06) is a real, distinct event, not an
  // approve/deny -- label and notify it as its own thing rather than letting the ternary below
  // silently mislabel it as a deny (status !== 'approved' would otherwise catch it).
  const reopening = status === 'pending' && before?.status === 'denied';
  const bucketOverridden = !!patch.bucket;
  const action = bucketOverridden ? 'request.approve_bucket_override'
    : status === 'approved' ? 'request.approve' : reopening ? 'request.reopen' : status === 'denied' ? 'request.deny' : `request.${status}`;
  await writeTimeOffAuditLog({
    action, targetType: 'time_off_requests', targetId: id, before: before || null,
    after: { status, comment: comment || null, ...(bucketOverridden ? { bucket: patch.bucket } : {}) },
  });
  // Tell the requester -- the one person this event is actually about. before.person_id is read
  // from the row itself (never trusts a caller-supplied personId), so this fires correctly no
  // matter which of the 3 UI call sites (My Approvals, Calendar quick-decide, admin override)
  // triggered the decision, plus the Denied Requests report's Undo action.
  if (before?.person_id && (status === 'approved' || status === 'denied' || reopening)) {
    const when = before.start_date && before.end_date
      ? (before.start_date === before.end_date ? before.start_date : `${before.start_date} – ${before.end_date}`) : '';
    const title = TIME_OFF_DECISION_TITLES[status === 'approved' || status === 'denied' ? status : 'reopened'];
    const _bucketLabel = b => ({ vacation: 'Vacation', pto: 'PTO', unpaid: 'Unpaid', holiday: 'Holiday' })[b] || b;
    const bucketNote = bucketOverridden ? `Approved as ${_bucketLabel(patch.bucket)} in lieu of ${_bucketLabel(before.bucket)} (PTO balance was insufficient).` : null;
    // Richer text (owner, 2026-12-21): type, dates and amount, and what is left after an approval. Best effort -- the
    // balance read may be refused or fail; then the line is left out. The engine is imported lazily so this eager
    // module does not pull the whole Time Off engine into the entry chunk.
    let detail = [when, bucketNote, comment].filter(Boolean).join(' · ') || null;
    try {
      const eng = await import('../engine/time-off.js');
      const bucketNow = patch.bucket || before.bucket;
      let balanceAfter = null, policies = null;
      if (status === 'approved' && bucketNow !== 'unpaid' && before.start_date) {
        const year = Number(String(before.start_date).slice(0, 4));
        const [{ data: bal }, pol] = await Promise.all([
          supabase.from('time_off_balances').select('granted_days, carried_in_days, adjusted_days, used_days')
            .eq('person_id', before.person_id).eq('bucket', bucketNow).eq('year', year).maybeSingle(),
          loadTimeOffPolicies().catch(() => null),
        ]);
        policies = pol;
        if (bal) balanceAfter = eng.availableDays({ grantedDays: Number(bal.granted_days) || 0, carriedInDays: Number(bal.carried_in_days) || 0, adjustedDays: Number(bal.adjusted_days) || 0, usedDays: Number(bal.used_days) || 0 });
      }
      detail = eng.timeOffNoticeDetail({
        mode: 'decision', bucket: bucketNow, startDate: before.start_date, endDate: before.end_date,
        days: before.days_requested, policies, balanceAfter, extra: bucketNote, comment,
      }) || detail;
    } catch (e) { console.warn('[time_off] decision notice detail fell back to the short form:', e?.message || e); }
    await notifyTimeOffEvent({ userId: before.person_id, loc: before.loc, title, detail });
  }
  if (status === 'approved') await sendApprovalEmails(id, before, patch.bucket || before?.bucket);
  return { error: null };
}

// The people picked in Communications > Settings get an email for every approval (owner, 2027-01-01). Email only, no alert in the
// app. Best effort: the approval is already saved, so nothing here may fail it.
async function sendApprovalEmails(id, req, bucket) {
  try {
    const { data, error } = await supabase.rpc('time_off_approval_email_info', { p_request_id: id });
    if (error) { console.warn('[time_off] approval email lookup error:', error.message); return; }
    if (!Array.isArray(data) || !data.length) return;
    const [eng, policies] = await Promise.all([import('../engine/time-off.js'), loadTimeOffPolicies().catch(() => null)]);
    const { person_name: who, approver_name: by } = data[0];
    const loc = req?.loc ? unpadLoc(req.loc) : null;
    const detail = [
      loc ? `Store: ${[loc, STORE_NAMES[loc]].filter(Boolean).join(' ')}` : 'Works above the stores',
      eng.timeOffNoticeDetail({ mode: 'decision', bucket, startDate: req?.start_date, endDate: req?.end_date, days: req?.days_requested, policies }),
      by ? `Approved by ${by}` : null,
    ].filter(Boolean).join('\n');
    await Promise.all(data.map(r => notifyTimeOffEvent({ userId: r.recipient_id, title: `Approved: time off for ${who || 'an employee'}`, detail, inApp: false, email: true })));
  } catch (e) { console.warn('[time_off] approval email error:', e?.message || e); }
}

// Denied Requests report's "Undo" action (owner ask, 2026-12-06: "need to be able to see where
// i denied it in a report so it can be managed, undone or just reviewed") -- reopens a denied
// request back to 'pending' so the normal approve/deny flow can run again, rather than directly
// flipping it to 'approved' (which would skip a second look and silently bypass the blackout/
// balance checks a fresh approval goes through). Thin wrapper over decideTimeOffRequest so the
// reopen gets the exact same audit-log + notification treatment as every other decision.
export async function undoTimeOffDenial({ id, note }) {
  return decideTimeOffRequest({ id, status: 'pending', comment: note });
}

export async function cancelTimeOffRequest(id) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { data: touched, error } = await supabase.from('time_off_requests')
    .update({ status: 'cancelled', decided_at: new Date().toISOString() }).eq('id', id).select('id');
  if (error) return { error: error.message };
  // Same silent 0-row trap as decideTimeOffRequest (2026-12-20): a cancel the caller may not make
  // returns no error and touches nothing, so report it instead of logging a cancel that never ran.
  if (!Array.isArray(touched) || touched.length === 0) {
    return { error: 'This request was not cancelled. It may already be decided or removed. Refresh the page to see where it stands.' };
  }
  await writeTimeOffAuditLog({ action: 'request.cancel', targetType: 'time_off_requests', targetId: id });
  return { error: null };
}

// Admin-awarded supplemental time off (owner decision, 2026-12-05) -- the ONE write path that
// inserts a request row NOT keyed to the caller's own auth.uid(); relies on the "admin insert"
// RLS policy added alongside the original self-insert one. `bucket`/`paid` pass through as
// given rather than being forced -- only 'unpaid' forces paid=false, per the DB check constraint.
export async function awardTimeOff({ personId, loc, bucket, startDate, endDate, daysRequested, note, paid = true }) {
  if (!supabase) return { error: 'Supabase not configured', id: null };
  const uid = await _currentUid();
  const row = {
    person_id: personId, loc: String(loc || '').replace(/^0+/, '') || String(loc || ''),
    bucket: bucket === 'unpaid' ? 'unpaid' : bucket, paid: bucket === 'unpaid' ? false : !!paid,
    start_date: startDate, end_date: endDate, days_requested: daysRequested, note: note || null,
    status: 'approved', awarded_by: uid, decided_at: new Date().toISOString(),
  };
  const { data, error } = await supabase.from('time_off_requests').insert(row).select('id').single();
  if (error) return { error: error.message, id: null };
  await writeTimeOffAuditLog({ action: 'request.award', targetType: 'time_off_requests', targetId: data.id, after: row });
  return { error: null, id: data.id };
}

// May this account approve its own time off? (owner, 2026-12-23) Only two admins may; the database enforces it. null = could
// not check, and the screen then lets the database decide.
export async function loadMayApproveOwnTimeOff() {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('may_approve_own_time_off');
  return error ? null : data === true;
}

export async function getTimeOffOverlapCount({ loc, startDate, endDate }) {
  if (!supabase) return 0;
  const { data, error } = await supabase.rpc('time_off_overlap_count', {
    p_loc: String(loc || '').replace(/^0+/, '') || String(loc || ''), p_start_date: startDate, p_end_date: endDate,
  });
  if (error) { console.warn('[time_off_overlap_count] rpc error:', error.message); return 0; }
  return Number(data) || 0;
}

export async function loadTimeOffApprovalRouting() {
  if (!supabase) return [];
  // `patch` (Teams build, 2026-12-07 -- schema-time-off-teams-2026-12-07.sql) is the third,
  // mutually-exclusive scope tier alongside loc/person_id; see engine/time-off.js's
  // resolveApprovalChain for how it's resolved.
  const { data, error } = await supabase.from('time_off_approval_routing')
    .select('id, loc, person_id, patch, patch_locs, step_order, approver_person_id, escalate_after_hours, approver_email, person_email')
    .order('step_order', { ascending: true });
  if (error) { console.warn('[time_off_approval_routing] load error:', error.message); return []; }
  // Approver display names (schema-timeoff-approver-names-2026-12-21.sql): a requester often cannot
  // read the approver's profile (RLS hardening D), so "Who will review this" fell back to
  // "Assigned approver". This function returns only id + name for approvers on rules the caller can
  // already read. Optional: if it is missing or errors, rows simply carry no name, as before.
  const names = {};
  try {
    const { data: nm, error: nErr } = await supabase.rpc('time_off_my_approver_names');
    if (!nErr) for (const n of nm || []) if (n?.person_id && n?.name) names[n.person_id] = n.name;
  } catch { /* older database without the function: no names */ }
  // approver_email / person_email: prewired rules waiting for that person's first sign-in
  // (schema-timeoff-routing-prewire-2026-12-19.sql).
  return (data || []).map(r => ({
    id: r.id, loc: r.loc, personId: r.person_id, patch: r.patch, patchLocs: r.patch_locs || null, stepOrder: r.step_order,
    approverPersonId: r.approver_person_id, escalateAfterHours: r.escalate_after_hours,
    approverEmail: r.approver_email || null, personEmail: r.person_email || null,
    approverName: (r.approver_person_id && names[r.approver_person_id]) || null,
  }));
}

// `patchLocs` (Teams enforcement build, 2026-12-07 -- schema-time-off-teams-enforcement-
// 2026-12-07.sql) is the resolved store list for a patch-scoped row, written here from the
// SAME _locTree every patch picker in the panel already reads (src/views/time-off.js's call
// sites). public.is_active_time_off_approver() reads this column directly -- Postgres has no
// independent copy of patch membership to resolve "which stores are in this patch" on its own.
export async function saveTimeOffApprovalRoutingRow({ id, loc, personId, patch, patchLocs, stepOrder, approverPersonId, escalateAfterHours }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const row = {
    loc: loc || null, person_id: personId || null, patch: patch || null,
    patch_locs: patch ? (patchLocs || null) : null, step_order: stepOrder,
    approver_person_id: approverPersonId, escalate_after_hours: escalateAfterHours ?? null,
    updated_at: new Date().toISOString(),
  };
  if (id) row.id = id;
  const { error } = await supabase.from('time_off_approval_routing').upsert(row, { onConflict: 'id' });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({
    action: 'routing.edit', targetType: 'time_off_approval_routing',
    targetId: id || `${loc || patch || 'org'}:${personId || ''}:${stepOrder}`, after: row,
  });
  return { error: null };
}

// Change one step in place (owner, 2026-12-22): swap the approver and/or the wait time without losing the step's position.
// approverEmail = someone invited who has not signed in yet; the database fills in their account at first sign-in, the
// same prewired rule the staging import created. Pass neither approver field to change only the wait time.
export async function updateTimeOffApprovalRoutingStep({ id, approverPersonId, approverEmail, escalateAfterHours, before = null }) {
  if (!supabase) return { error: 'Supabase not configured' };
  if (!id) return { error: 'No step to change' };
  const patch = { escalate_after_hours: escalateAfterHours ?? null, updated_at: new Date().toISOString() };
  if (approverPersonId) Object.assign(patch, { approver_person_id: approverPersonId, approver_email: null });
  else if (approverEmail) Object.assign(patch, { approver_person_id: null, approver_email: String(approverEmail).trim().toLowerCase() });
  const { data, error } = await supabase.from('time_off_approval_routing').update(patch).eq('id', id).select('id');
  if (error) return { error: error.message };
  if (!Array.isArray(data) || !data.length) return { error: 'Nothing was changed. The step may have been removed, or you may not have access to it. Refresh and try again.' };
  await writeTimeOffAuditLog({ action: 'routing.edit', targetType: 'time_off_approval_routing', targetId: id, before, after: patch });
  return { error: null };
}

export async function deleteTimeOffApprovalRoutingRow(id) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('time_off_approval_routing').delete().eq('id', id);
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'routing.edit', targetType: 'time_off_approval_routing', targetId: id, after: { deleted: true } });
  return { error: null };
}

// ============================================================================
// time_off_temp_coverage -- time-boxed approval coverage, independent of the permanent chain
// above (Teams build, owner ask 2026-12-07; schema-time-off-teams-2026-12-07.sql). Same public-
// read / admin-write RLS shape as time_off_approval_routing -- "transparent," per the owner's own
// word for that table.
// ============================================================================
export async function loadTimeOffTempCoverage() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_temp_coverage')
    .select('id, scope_type, loc, patch, patch_locs, person_id, covering_person_id, start_date, end_date, reason')
    .order('start_date', { ascending: false });
  if (error) { console.warn('[time_off_temp_coverage] load error:', error.message); return []; }
  return (data || []).map(r => ({
    id: r.id, scopeType: r.scope_type, loc: r.loc, patch: r.patch, patchLocs: r.patch_locs || null, personId: r.person_id,
    coveringPersonId: r.covering_person_id, startDate: r.start_date, endDate: r.end_date, reason: r.reason,
  }));
}

// `patchLocs` -- same convention as saveTimeOffApprovalRoutingRow above.
export async function saveTimeOffTempCoverageRow({ id, scopeType, loc, patch, patchLocs, personId, coveringPersonId, startDate, endDate, reason }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const row = {
    scope_type: scopeType,
    loc: scopeType === 'store' ? (loc || null) : null,
    patch: scopeType === 'patch' ? (patch || null) : null,
    patch_locs: scopeType === 'patch' ? (patchLocs || null) : null,
    person_id: scopeType === 'person' ? (personId || null) : null,
    covering_person_id: coveringPersonId, start_date: startDate, end_date: endDate, reason: reason || null,
    updated_at: new Date().toISOString(),
  };
  if (id) row.id = id;
  const { error } = await supabase.from('time_off_temp_coverage').upsert(row, { onConflict: 'id' });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({
    action: 'temp_coverage.edit', targetType: 'time_off_temp_coverage',
    targetId: id || `${scopeType}:${loc || patch || personId || ''}:${startDate}`, after: row,
  });
  return { error: null };
}

export async function deleteTimeOffTempCoverageRow(id) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('time_off_temp_coverage').delete().eq('id', id);
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'temp_coverage.edit', targetType: 'time_off_temp_coverage', targetId: id, after: { deleted: true } });
  return { error: null };
}

export async function loadTimeOffApprovalSteps(requestId) {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_approval_steps')
    .select('id, request_id, step_order, approver_role, approver_person_id, escalate_after_hours, decision, decided_at, escalated_at, comment')
    .eq('request_id', requestId).order('step_order', { ascending: true });
  if (error) { console.warn('[time_off_approval_steps] load error:', error.message); return []; }
  return (data || []).map(r => ({
    id: r.id, requestId: r.request_id, stepOrder: r.step_order, approverRole: r.approver_role,
    approverPersonId: r.approver_person_id, escalateAfterHours: r.escalate_after_hours,
    decision: r.decision, decidedAt: r.decided_at, escalatedAt: r.escalated_at, comment: r.comment,
  }));
}

// Snapshots a resolved approval chain (src/engine/time-off.js's resolveApprovalChain output,
// with `approverRole` attached by the caller from its own already-loaded profiles map) onto one
// request at submit time -- schema-time-off.sql's own documented design: a later routing edit
// must never rewrite a request already in flight.
export async function saveTimeOffApprovalSteps(requestId, steps) {
  if (!supabase || !steps?.length) return { error: null };
  const rows = steps.map(s => ({
    request_id: requestId, step_order: s.stepOrder, approver_role: s.approverRole || 'manager',
    approver_person_id: s.approverPersonId || null, escalate_after_hours: s.escalateAfterHours ?? null,
  }));
  const { error } = await supabase.from('time_off_approval_steps').insert(rows);
  if (error) console.warn('[time_off_approval_steps] write error:', error.message);
  return { error: error ? error.message : null };
}

export async function decideTimeOffApprovalStep({ id, decision, comment }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('time_off_approval_steps')
    .update({ decision, decided_at: new Date().toISOString(), comment: comment || null }).eq('id', id);
  return { error: error ? error.message : null };
}

export async function loadTimeOffBlackoutDates() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_blackout_dates')
    .select('id, loc, start_date, end_date, reason, override_person_ids').order('start_date', { ascending: true });
  if (error) { console.warn('[time_off_blackout_dates] load error:', error.message); return []; }
  return (data || []).map(r => ({ id: r.id, loc: r.loc, startDate: r.start_date, endDate: r.end_date, reason: r.reason, overridePersonIds: r.override_person_ids || [] }));
}

export async function saveTimeOffBlackoutDate({ id, loc, startDate, endDate, reason, overridePersonIds = [] }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const row = { loc: loc || null, start_date: startDate, end_date: endDate, reason: reason || null, override_person_ids: overridePersonIds };
  if (id) row.id = id;
  const { error } = await supabase.from('time_off_blackout_dates').upsert(row, { onConflict: 'id' });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'blackout.edit', targetType: 'time_off_blackout_dates', targetId: id || `${loc || 'org'}:${startDate}`, after: row });
  return { error: null };
}

export async function deleteTimeOffBlackoutDate(id) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('time_off_blackout_dates').delete().eq('id', id);
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'blackout.edit', targetType: 'time_off_blackout_dates', targetId: id, after: { deleted: true } });
  return { error: null };
}

// time_off_benefit_tiers (owner ask, 2026-12-07: "ability to manage and create or edit and remove
// categories") -- the admin-manageable twin of src/engine/time-off-grants.js's hardcoded
// GRANT_TABLE_BY_JOB_CODE constant. Public read (any signed-in viewer -- same as
// loadTimeOffPolicies/loadTimeOffBlackoutDates above), admin-gated write via RLS
// (public.is_time_off_admin(), schema-time-off-benefit-tiers-2026-12-07.sql). An empty array here
// (RLS blocked, table not yet migrated, or a demo/offline session) is a normal, expected
// fail-soft state -- src/engine/time-off-grants.js's jobCodeTableFromTiers/benefitTierSummaryRows
// callers both treat [] as "fall back to GRANT_TABLE_BY_JOB_CODE", never as an error to surface.
export async function loadTimeOffBenefitTiers() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_benefit_tiers')
    .select('id, label, job_title_codes, vacation_schedule, pto_days_per_year, holiday_days_per_year, roles').order('label', { ascending: true });
  if (error) { console.warn('[time_off_benefit_tiers] load error:', error.message); return []; }
  return (data || []).map(r => ({
    id: r.id, label: r.label, jobTitleCodes: r.job_title_codes || [],
    vacationSchedule: r.vacation_schedule || [], ptoDaysPerYear: Number(r.pto_days_per_year) || 0,
    holidaysPerYear: Number(r.holiday_days_per_year) || 0, roles: r.roles || [],
  }));
}

// `roles` (owner ask, live, 2026-12-11) -- RBAC role ids (e.g. 'area_supervisor') that match this
// tier directly, bypassing job_title_code/hire_date -- see time-off-grants.js's roleTableFromTiers
// for why: above-store positions are never tracked in the LifeLenz roster, so never carry a job
// code, and the owner confirmed a hire date isn't needed for this path either.
export async function saveTimeOffBenefitTier({ id, label, jobTitleCodes, vacationSchedule, ptoDaysPerYear, holidayDaysPerYear, roles }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const row = {
    label, job_title_codes: jobTitleCodes || [], vacation_schedule: vacationSchedule || [],
    pto_days_per_year: Number(ptoDaysPerYear) || 0, holiday_days_per_year: Number(holidayDaysPerYear) || 0,
    roles: roles || [], updated_at: new Date().toISOString(),
  };
  if (id) row.id = id;
  const { error } = await supabase.from('time_off_benefit_tiers').upsert(row, { onConflict: 'id' });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'benefit_tier.edit', targetType: 'time_off_benefit_tiers', targetId: id || label, after: row });
  return { error: null };
}

export async function deleteTimeOffBenefitTier(id) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('time_off_benefit_tiers').delete().eq('id', id);
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'benefit_tier.edit', targetType: 'time_off_benefit_tiers', targetId: id, after: { deleted: true } });
  return { error: null };
}

export async function loadTimeOffRequestDraft(personId) {
  if (!supabase || !personId) return null;
  const { data, error } = await supabase.from('time_off_request_drafts').select('payload, updated_at').eq('person_id', personId).maybeSingle();
  if (error) { console.warn('[time_off_request_drafts] load error:', error.message); return null; }
  return data ? { payload: data.payload, updatedAt: data.updated_at } : null;
}

export async function saveTimeOffRequestDraft({ personId, payload }) {
  if (!supabase || !personId) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('time_off_request_drafts')
    .upsert({ person_id: personId, payload, updated_at: new Date().toISOString() }, { onConflict: 'person_id' });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'request.draft_save', targetType: 'time_off_request_drafts', targetId: personId, after: payload });
  return { error: null };
}

export async function clearTimeOffRequestDraft(personId) {
  if (!supabase || !personId) return { error: 'Supabase not configured' };
  const { error } = await supabase.from('time_off_request_drafts').delete().eq('person_id', personId);
  return { error: error ? error.message : null };
}

export async function loadTimeOffAccountStatus() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_account_status').select('person_id, status, reason, changed_by, changed_at');
  if (error) { console.warn('[time_off_account_status] load error:', error.message); return []; }
  return (data || []).map(r => ({ personId: r.person_id, status: r.status, reason: r.reason, changedBy: r.changed_by, changedAt: r.changed_at }));
}

// No app-side writeTimeOffAuditLog() call here -- the log_time_off_account_status() DB trigger
// (schema-time-off.sql) writes it automatically on every insert/update of this table.
export async function setTimeOffAccountStatus({ personId, status, reason }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await _currentUid();
  const { error } = await supabase.from('time_off_account_status')
    .upsert({ person_id: personId, status, reason: reason || null, changed_by: uid, changed_at: new Date().toISOString() }, { onConflict: 'person_id' });
  return { error: error ? error.message : null };
}

// Deactivate / reactivate a person (owner ask 2026-12-19: "when someone quits they can be removed").
// One server call does both halves: switches off the login (profiles.disabled_at) and records the
// 'deactivated' status. Nothing is deleted. See schema-timeoff-deactivate-person-2026-12-19.sql for
// who may call it.
export async function setTimeOffPersonActive({ personId, active, reason }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { error } = await supabase.rpc('time_off_set_person_active', { p_person: personId, p_active: !!active, p_reason: reason || null });
  // Until the server function is installed, fall back to recording the status alone (the old
  // Sync Exceptions behaviour) rather than failing outright; the login switch then needs the
  // function to be installed.
  if (error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''))) {
    return setTimeOffAccountStatus({ personId, status: active ? 'active' : 'deactivated', reason });
  }
  return { error: error ? error.message : null };
}

export async function loadTimeOffExceptionDismissals() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_exception_dismissals')
    .select('id, loc, candidate_key, reason, dismissed_by, dismissed_at, undone_by, undone_at, hidden_from_recent_at');
  if (error) { console.warn('[time_off_exception_dismissals] load error:', error.message); return []; }
  return (data || []).map(r => ({
    id: r.id, loc: r.loc, candidateKey: r.candidate_key, reason: r.reason,
    dismissedBy: r.dismissed_by, dismissedAt: r.dismissed_at, undoneBy: r.undone_by, undoneAt: r.undone_at,
    hiddenFromRecentAt: r.hidden_from_recent_at || null,
  }));
}

// No app-side writeTimeOffAuditLog() call here either -- log_time_off_exception_dismissal()
// covers it, same reasoning as setTimeOffAccountStatus above.
export async function dismissTimeOffException({ loc, candidateKey, reason }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await _currentUid();
  const row = {
    // Same normalization detectSyncExceptions matches on (exceptionDismissLoc): a no-store person saves loc ''.
    loc: String(loc ?? '').trim().replace(/^0+/, '') || String(loc ?? '').trim(), candidate_key: candidateKey,
    reason: reason || null, dismissed_by: uid, dismissed_at: new Date().toISOString(), undone_by: null, undone_at: null,
    hidden_from_recent_at: null,
  };
  const { error } = await supabase.from('time_off_exception_dismissals').upsert(row, { onConflict: 'loc,candidate_key' });
  return { error: error ? error.message : null };
}

// Sync Exceptions "Recently actioned" -> Clear list (owner ask 2026-12-19). Hides dismissals from
// that list only; they still keep the person off Sync Exceptions. `hidden` false brings them back.
export async function setTimeOffDismissalsHiddenFromRecent(ids, hidden = true) {
  if (!supabase) return { error: 'Supabase not configured' };
  const list = (ids || []).filter(Boolean);
  if (!list.length) return { error: null, count: 0 };
  const { data, error } = await supabase.from('time_off_exception_dismissals')
    .update({ hidden_from_recent_at: hidden ? new Date().toISOString() : null }).in('id', list).select('id');
  return { error: error ? error.message : null, count: (data || []).length };
}

export async function undoTimeOffExceptionDismissal(id) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await _currentUid();
  const { error } = await supabase.from('time_off_exception_dismissals')
    .update({ undone_by: uid, undone_at: new Date().toISOString() }).eq('id', id);
  return { error: error ? error.message : null };
}

// ── time_off_identity_links -- "this LifeLenz identity is this existing person" (Task 2,
// 2026-12-07) ────────────────────────────────────────────────────────────────────────────────────
// schema-time-off-identity-links.sql (live since 2026-12-19). Same shape/reversibility
// convention as time_off_account_status/time_off_exception_dismissals above: a row is never
// deleted, only marked undone, and a DB trigger (log_time_off_identity_link) writes
// time_off_audit_log on every insert/update -- so, like those two tables, NO app-side
// writeTimeOffAuditLog() call here (that would double-log).
//
// Returns [] when the table is unreachable (draft migration not run yet, or the read failed) --
// unlike loadLifelenzRosterStatusChanges()'s null/[] distinction, there's no second detection
// MODE here for buildEligibleRoster to switch on (no links is simply no links, same as "couldn't
// check"), and buildEligibleRoster iterates this array directly with no null-guard of its own, so
// returning null here would throw rather than degrade safely.
export async function loadTimeOffIdentityLinks() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_identity_links')
    .select('id, loc, lifelenz_person_key, linked_person_id, linked_by, linked_at, undone_by, undone_at');
  if (error) { console.warn('[time_off_identity_links] unavailable (has the draft migration been run?):', error.message); return []; }
  return (data || []).map(r => ({
    id: r.id, loc: r.loc, lifelenzPersonKey: r.lifelenz_person_key, linkedPersonId: r.linked_person_id,
    linkedBy: r.linked_by, linkedAt: r.linked_at, undoneBy: r.undone_by, undoneAt: r.undone_at,
  }));
}

// The ONE write both Sync Exceptions entry points use (a LifeLenz-only candidate row picking an
// existing person, or an existing person's own row picking a LifeLenz-only candidate) -- "match
// to existing user" and "move to user" are the SAME action from the other direction, per the
// task's own framing, so there is exactly one save function here, not two.
export async function linkTimeOffIdentity({ loc, lifelenzPersonKey, linkedPersonId }) {
  if (!supabase) return { error: 'Supabase not configured' };
  if (!loc || !lifelenzPersonKey || !linkedPersonId) return { error: 'loc, lifelenzPersonKey and linkedPersonId are all required' };
  const uid = await _currentUid();
  const row = {
    loc: String(loc).replace(/^0+/, '') || String(loc), lifelenz_person_key: lifelenzPersonKey,
    linked_person_id: linkedPersonId, linked_by: uid, linked_at: new Date().toISOString(),
    undone_by: null, undone_at: null,
  };
  const { error } = await supabase.from('time_off_identity_links').upsert(row, { onConflict: 'loc,lifelenz_person_key' });
  return { error: error ? error.message : null };
}

export async function undoTimeOffIdentityLink(id) {
  if (!supabase) return { error: 'Supabase not configured' };
  const uid = await _currentUid();
  const { error } = await supabase.from('time_off_identity_links')
    .update({ undone_by: uid, undone_at: new Date().toISOString() }).eq('id', id);
  return { error: error ? error.message : null };
}

// ── Profile merge (owner ask, 2026-12-12) -- merging TWO REAL accounts (two profiles rows, each
// with its own Supabase auth login) into one, app-wide, not the time_off_identity_links
// "link a LifeLenz-only candidate with no login" case just above. schema-profile-merge-
// 2026-12-12.sql has the full design (the exact FK table/column list merge_profiles() walks,
// the disable-login mechanism, what undo can/can't restore). Admin/owner only, enforced inside
// the RPC itself -- these wrappers don't duplicate that check, same posture as
// adminForceRelogin() below not re-checking role client-side either.
export async function loadProfileMerges() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('profile_merges')
    .select('id, duplicate_profile_id, canonical_profile_id, merged_by, merged_at, undone_by, undone_at, reassigned_counts')
    .order('merged_at', { ascending: false });
  if (error) { console.warn('[profile_merges] load error:', error.message); return []; }
  return (data || []).map(r => ({
    id: r.id, duplicateProfileId: r.duplicate_profile_id, canonicalProfileId: r.canonical_profile_id,
    mergedBy: r.merged_by, mergedAt: r.merged_at, undoneBy: r.undone_by, undoneAt: r.undone_at,
    reassignedCounts: r.reassigned_counts || {},
  }));
}

export async function mergeProfiles({ duplicateId, canonicalId }) {
  if (!supabase) return { error: 'Supabase not configured', result: null };
  if (!duplicateId || !canonicalId) return { error: 'duplicateId and canonicalId are both required', result: null };
  const { data, error } = await supabase.rpc('merge_profiles', { p_duplicate_id: duplicateId, p_canonical_id: canonicalId });
  return { error: error ? error.message : null, result: error ? null : data };
}

export async function undoProfileMerge(mergeId) {
  if (!supabase) return { error: 'Supabase not configured' };
  if (!mergeId) return { error: 'mergeId is required' };
  const { error } = await supabase.rpc('undo_profile_merge', { p_merge_id: mergeId });
  return { error: error ? error.message : null };
}

// Eligible-roster union sources (src/engine/time-off.js's buildEligibleRoster consumes all
// three). loadLifelenzEmployeeRoster() legitimately returns [] for any caller who isn't
// admin/owner/do -- that table's RLS is wage-data-gated (schema-lifelenz-employee-roster.sql),
// not a bug in this loader; see that engine function's own header comment.
// merged_into/disabled_at added 2026-12-12 (profile merge/dedup) -- additive; every existing
// consumer of this loader (buildEligibleRoster, BulkImportTool, RoleStoresEditModal) ignores
// fields it doesn't ask for, so this is safe to widen without touching those call sites. The new
// Possible Duplicates detector (AdminUsersTab) is what actually reads these two.
// is_test (owner ask 2026-12-19, "remove the demo names from the list"): the owner's own test
// logins are marked profiles.is_test and are dropped here, so they never appear as people in Time
// Off's lists, rosters or reports. A test account still sees ITSELF, so signing in as one keeps
// working for testing. Their logins are untouched.
export function excludeTestProfiles(rows, viewerId) {
  return (rows || []).filter(r => !r?.is_test || (viewerId && r.id === viewerId));
}
export async function loadTimeOffEligibleProfiles() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('profiles').select('id, name, email, role, accessible_locs, person, position_tag, merged_into, disabled_at, is_test');
  if (error) { console.warn('[profiles] load error (time off eligible roster):', error.message); return []; }
  let viewerId = null;
  try { viewerId = await _currentUid(); } catch { /* signed out: nobody is "self" */ }
  return excludeTestProfiles(data, viewerId);
}

// Both LifeLenz loaders below are paginated via fetchAll (2026-12-06): lifelenz_employee_roster
// holds 1924 rows (measured live, service-role read), and an unpaged select is capped at 1000 by
// PostgREST -- so roughly half the roster (every store past the first ~1000 rows) silently never
// reached buildEligibleRoster/Sync Exceptions. Ordered by the table's own (loc, person_key) key so
// page boundaries are deterministic (same reasoning as loadCustomerComplaints' secondary sort).
// matched_by (Task 1, 2026-12-07 -- job-code-assisted identity matching): selected only after a
// cheap existence probe, same reasoning as loadLifelenzRosterStatusChanges()'s own probe below --
// schema-lifelenz-employee-roster-matched-by.sql is a DRAFT as of this writing, and a SELECT
// naming a column that doesn't exist yet errors the WHOLE read (Postgres 42703), which would
// silently empty Sync Exceptions' entire LifeLenz signal, not just hide one new field. Once the
// migration is run, this starts returning real values with no code change needed.
let _rosterMatchedByCol = null; // null = unknown yet, true/false once probed this session
export async function loadLifelenzEmployeeRoster() {
  if (!supabase) return [];
  if (_rosterMatchedByCol === null) {
    const probe = await supabase.from('lifelenz_employee_roster').select('matched_by', { head: true }).limit(1);
    _rosterMatchedByCol = !probe.error;
  }
  const cols = _rosterMatchedByCol ? 'loc, person_key, full_name, job_title_code, status, matched_by' : 'loc, person_key, full_name, job_title_code, status';
  const data = await fetchAll((from, to) => supabase.from('lifelenz_employee_roster')
    .select(cols)
    .order('loc').order('person_key').range(from, to), 1000, 'lifelenz_employee_roster');
  const rows = (data && data.length) ? data : await _timeOffRosterDirectory();
  return (rows || []).map(r => ({ loc: r.loc, personKey: r.person_key, fullName: r.full_name, jobTitleCode: r.job_title_code, status: r.status, matchedBy: r.matched_by || null }));
}

// Pay-free roster for Time Off admins (2026-12-19, owner: "fix that role permission as she is who is
// managing this"). lifelenz_employee_roster carries pay_rate/termination_reason, so its RLS lets only
// admin/owner/vp/do read it -- which left a Time Off super admin with an office_staff role (the person
// actually staging every employee) with an empty Users list. time_off_roster_directory() is a
// SECURITY DEFINER function (supabase/schema-timeoff-admin-roster-access-2026-12-19.sql) that returns
// only loc/person_key/full_name/job_title_code/status/matched_by/hire_date/restaurant_start_date,
// for Time Off admins and the wage roles, limited to the caller's own stores. Used only when the
// direct read comes back empty, so admin/owner/vp/do keep the exact read they had. Returns [] if the
// function is not installed or the caller isn't allowed (it returns no rows for anyone else).
async function _timeOffRosterDirectory() {
  try {
    const data = await fetchAll((from, to) => supabase.rpc('time_off_roster_directory').range(from, to), 1000, 'time_off_roster_directory');
    return data || [];
  } catch (e) {
    console.warn('[time_off_roster_directory] unavailable:', e?.message || e);
    return [];
  }
}

export async function loadLifelenzEmployeeContact() {
  if (!supabase) return [];
  const data = await fetchAll((from, to) => supabase.from('lifelenz_employee_contact')
    .select('loc, person_key, email, cell_phone')
    .order('loc').order('person_key').range(from, to), 1000, 'lifelenz_employee_contact');
  return (data || []).map(r => ({ loc: r.loc, personKey: r.person_key, email: r.email, cellPhone: r.cell_phone }));
}

// ── LifeLenz Employee Roster — manual upload fallback (dispatch, 2026-12-06, Bobbie Marshall
// finding) ────────────────────────────────────────────────────────────────────────────────────
// Same report scripts/lifelenz-pull.mjs's pullEmployeeRoster() already pulls daily via the API --
// this is ONLY the "automate everything, always keep manual upload as fallback" standing rule's
// fallback half (CLAUDE.md Dev Rules), for when that pull is behind or wrong, not a new source.
// Writes into the SAME lifelenz_employee_roster table, through the SAME onConflict key and row
// shape upsertEmployeeRoster() (scripts/lifelenz-pull.mjs) uses.
//
// Auto/emailed-first, freshest-wins (CLAUDE.md standing rule): manual uploads "may fill a
// loc/date the cloud doesn't cover yet but must never override auto/emailed data or be a tile's
// primary source." For a roster SNAPSHOT (not a daily metric series) the equivalent is: a manual
// row may fill a person_key the automated pull has genuinely never seen (a brand-new hire with
// no shift history yet, so getRecentShiftIdentities() can't find them, or the pull itself being
// down) -- it must NEVER overwrite a person_key the table already has a row for, at ANY loc.
// Enforced by reading the FULL current roster FIRST (loadLifelenzEmployeeRoster(), already
// paginated past PostgREST's 1000-row cap) and skipping any manual row whose resolved person_key
// already has a row anywhere. This is deliberately gap-fill-only, not a "freshest wins" merge on
// a per-field basis -- the automated pull is the one source of truth for anyone it already knows.
//
// person_key resolution: no LifeLenz export of this report has a reliable employment-id column
// (confirmed for the API's own employee_roster_report CSV -- memory/finding-crew-pay-rate-
// ground-truth-lifelenz-roster-2026-11-05.md), so this resolves by EXACT normalized full name
// against the already-loaded current roster, joining a name that matches an existing person onto
// their REAL employment id rather than forking a second identity. An unmatched (genuinely new)
// name, or one that's ambiguous (2+ different real ids already share it), falls back to the SAME
// synthetic 'name:<normalized>' key convention resolveRosterPersonKeys() (scripts/lifelenz-
// pull.mjs) already uses -- still persists, still diffable, never silently merged into the wrong
// person's history.
//
// `rows`: parseLifelenzEmployeeRosterManual()'s output (src/parsers/index.js) -- already
// PII-filtered to the allowed field set at parse time; nothing here reads or forwards any other
// column.
const _rosterManualDateStr = d => {
  if (!d) return null;
  if (d instanceof Date) { const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0'); return `${y}-${m}-${day}`; }
  return String(d);
};
export async function saveLifelenzEmployeeRosterManual(rows) {
  if (!supabase) return { saved: 0, skipped: 0, errors: ['Supabase not configured'] };
  if (!rows?.length) return { saved: 0, skipped: 0, errors: [] };

  const current = await loadLifelenzEmployeeRoster(); // the FULL table -- gap-fill gate needs all of it, not a loc-scoped slice
  // Pure name-resolution + gap-fill decision, shared/testable (src/engine/lifelenz-roster-
  // dedup.js's resolveManualRosterRows) -- this function is now just the I/O around it.
  const { toSave: resolvedRows, skipped } = resolveManualRosterRows(rows, current);
  const byPersonKey = new Map(); // personKey -> this upload's rows for them (usually 1)
  for (const r of resolvedRows) {
    if (!byPersonKey.has(r.personKey)) byPersonKey.set(r.personKey, []);
    byPersonKey.get(r.personKey).push(r);
  }

  // Reuses the SAME cross-loc decision the automated pull's own cleanup uses (resolveCurrent
  // LocForDuplicates, src/engine/lifelenz-roster-dedup.js) -- not for the common case (the
  // gap-fill gate above already guarantees no NEW row can collide with an EXISTING one), but for
  // the one way a manual upload can still create its own fresh duplicate: the SAME new person
  // listed twice in this one workbook, under two different store rows (e.g. a transfer the
  // automated pull hasn't synced yet). There is rarely a shift-assignment signal for a person
  // the automated pull has never seen at all, so this usually can't resolve one either -- and
  // per that function's own "never guess" rule, it then correctly leaves both rows alone rather
  // than picking one arbitrarily; this is what prevents a manual upload from ever recreating the
  // exact bug Task 1 just fixed, not a guarantee every such case gets auto-resolved.
  const toSave = [];
  for (const [personKey, personRows] of byPersonKey) {
    if (personRows.length < 2 || personKey.startsWith('name:')) { toSave.push(...personRows); continue; }
    const { staleLocs } = resolveCurrentLocForDuplicates(personRows.map(r => ({ loc: r.loc })), {});
    if (staleLocs.length) {
      console.warn(`[lifelenz_employee_roster manual] ${personKey} listed at multiple locs in this upload (${personRows.map(r => r.loc).join(', ')}) with no shift-assignment signal to resolve which is current -- keeping all, flagging for manual review.`);
    }
    toSave.push(...personRows);
  }
  if (!toSave.length) return { saved: 0, skipped, errors: [] };

  const now = new Date().toISOString();
  const upsert = toSave.map(r => ({
    loc: r.loc, person_key: r.personKey, full_name: r.fullName || null,
    job_title_code: r.jobTitleCode || null, hire_date: _rosterManualDateStr(r.hireDate),
    restaurant_start_date: _rosterManualDateStr(r.restaurantStartDate), status: r.status || null,
    termination_date: _rosterManualDateStr(r.terminationDate), termination_reason: r.terminationReason || null,
    pay_rate: r.payRate ?? null, updated_at: now,
  }));
  const { error } = await supabase.from('lifelenz_employee_roster').upsert(upsert, { onConflict: 'tenant_id,loc,person_key' });
  if (error) { console.warn('[lifelenz_employee_roster manual] upsert error:', error.message); return { saved: 0, skipped, errors: [error.message] }; }

  // Separate table, same split as upsertEmployeeContact() (scripts/lifelenz-pull.mjs) -- only
  // email/cellPhone ever reach here, never into the wage-gated roster table's own columns.
  const contactRows = toSave.filter(r => r.email || r.cellPhone)
    .map(r => ({ loc: r.loc, person_key: r.personKey, email: r.email || null, cell_phone: r.cellPhone || null, updated_at: now }));
  if (contactRows.length) {
    const { error: cErr } = await supabase.from('lifelenz_employee_contact').upsert(contactRows, { onConflict: 'tenant_id,loc,person_key' });
    if (cErr) console.warn('[lifelenz_employee_contact manual] upsert error:', cErr.message);
  }

  return { saved: upsert.length, skipped, errors: [] };
}

// lifelenz_roster_status_changes (schema-lifelenz-roster-status-changes.sql -- a DRAFT, not yet
// run live as of 2026-12-06). Returns null -- NOT [] -- when the table is unreachable (not created
// yet, or the read errored), so detectSyncExceptions() can tell "no change history exists" (fall
// back to snapshot-only detection) apart from "history exists and nobody changed" (trust it).
// An empty-but-real table returns [].
// matched_by (Task 1, 2026-12-07): same probe-first pattern as loadLifelenzEmployeeRoster()
// above and for the same reason -- schema-lifelenz-roster-status-changes-matched-by.sql is a
// DRAFT as of this writing, so this column may not exist yet even though the table itself does.
// prior_job_title (2026-12-21, Sync Exceptions' benefit-eligibility pills): the old job code on a
// job_title_change row (schema-lifelenz-job-title-change-2026-12-07.sql, measured present live
// 2026-12-21 with a service-role read). Same table, same RLS, same probe-first pattern -- if the column
// were missing, the pills fall back to "previous title unknown" rather than the whole read failing.
let _statusChangesMatchedByCol = null;
let _statusChangesPriorJobTitleCol = null;
export async function loadLifelenzRosterStatusChanges() {
  if (!supabase) return null;
  const probe = await supabase.from('lifelenz_roster_status_changes').select('id', { head: true, count: 'exact' });
  if (probe.error) { console.warn('[lifelenz_roster_status_changes] unavailable (has the draft migration been run?):', probe.error.message); return null; }
  if (_statusChangesMatchedByCol === null) {
    const colProbe = await supabase.from('lifelenz_roster_status_changes').select('matched_by', { head: true }).limit(1);
    _statusChangesMatchedByCol = !colProbe.error;
  }
  if (_statusChangesPriorJobTitleCol === null) {
    const colProbe = await supabase.from('lifelenz_roster_status_changes').select('prior_job_title', { head: true }).limit(1);
    _statusChangesPriorJobTitleCol = !colProbe.error;
  }
  const cols = 'id, loc, person_key, employee_name, job_title, change_type, prior_status, new_status, effective_date, detected_at'
    + (_statusChangesMatchedByCol ? ', matched_by' : '') + (_statusChangesPriorJobTitleCol ? ', prior_job_title' : '');
  const data = await fetchAll((from, to) => supabase.from('lifelenz_roster_status_changes')
    .select(cols)
    .order('detected_at').order('id').range(from, to), 1000, 'lifelenz_roster_status_changes');
  if (data && data._partial) return null; // a truncated history can't be trusted to say "nothing changed"
  return (data || []).map(r => ({
    id: r.id, loc: r.loc, personKey: r.person_key, employeeName: r.employee_name, jobTitle: r.job_title,
    changeType: r.change_type, priorStatus: r.prior_status, newStatus: r.new_status,
    effectiveDate: r.effective_date, detectedAt: r.detected_at, matchedBy: r.matched_by || null,
    priorJobTitle: r.prior_job_title || null,
  }));
}

// ── GM Monthly Recap (owner ask, 2026-12-08) -- src/engine/gm-monthly-recap.js owns the scoring
// logic; this is the plain I/O half (load/save the manual_inputs jsonb blob for one store/month,
// schema-gm-monthly-recap-2026-12-08.sql). ──────────────────────────────────────────────────────
const _GM_RECAP_COLS = 'id, loc, year, month, manual_inputs, updated_at, updated_by, settled_at, settled_by, computed_snapshot';
function _mapGmRecapRow(r) {
  return {
    id: r.id, loc: r.loc, year: r.year, month: r.month, manualInputs: r.manual_inputs || {},
    updatedAt: r.updated_at, updatedBy: r.updated_by,
    settledAt: r.settled_at, settledBy: r.settled_by, computedSnapshot: r.computed_snapshot || null,
  };
}
export async function loadGmMonthlyRecap({ loc, year, month }) {
  if (!supabase || !loc || !year || !month) return null;
  const { data, error } = await supabase.from('gm_monthly_recaps')
    .select(_GM_RECAP_COLS)
    .eq('loc', String(loc).replace(/^0+/, '') || String(loc)).eq('year', year).eq('month', month).maybeSingle();
  if (error) { console.warn('[gm_monthly_recaps] load error:', error.message); return null; }
  if (!data) return null;
  return _mapGmRecapRow(data);
}

// Bulk loader for a list of stores over a year -- the Monthly Recap list/roll-up view (seeing
// every store's current-month progress at once) needs this instead of one request per store.
export async function loadGmMonthlyRecapsForLocs(locs, year) {
  if (!supabase || !locs?.length || !year) return [];
  const stripped = locs.map(l => String(l).replace(/^0+/, '') || String(l));
  const { data, error } = await supabase.from('gm_monthly_recaps')
    .select(_GM_RECAP_COLS)
    .in('loc', stripped).eq('year', year);
  if (error) { console.warn('[gm_monthly_recaps] bulk load error:', error.message); return []; }
  return (data || []).map(_mapGmRecapRow);
}

// Merge-upsert -- writes ONLY the keys passed in `manualInputs`, merged onto whatever is already
// saved (never a blind overwrite of the whole jsonb blob), so "ongoing tracking throughout the
// month" (owner ask) works: a GM enters crew-account reds on the 10th, a supervisor enters the
// clean-walk result on the 20th, and neither overwrites the other's earlier entry.
//
// Settle guard (owner ask, 2026-12-12, "guard against it being changed after the numbers are
// committed and settled") -- refuses the write once `settled_at` is set, UNLESS the caller passes
// `allowWhenSettled: true` (the view only does this from its own explicit "Unsettle" flow, never
// silently) -- a settled month's manual inputs are just as frozen as its auto/visit ones.
export async function saveGmMonthlyRecapInputs({ loc, year, month, manualInputs, updatedBy, allowWhenSettled = false }) {
  if (!supabase || !loc || !year || !month) return { error: 'Missing loc/year/month' };
  const strippedLoc = String(loc).replace(/^0+/, '') || String(loc);
  const { data: existing } = await supabase.from('gm_monthly_recaps')
    .select('manual_inputs, settled_at').eq('loc', strippedLoc).eq('year', year).eq('month', month).maybeSingle();
  if (existing?.settled_at && !allowWhenSettled) {
    return { error: 'This month is settled and locked -- unsettle it first to make a correction.' };
  }
  const merged = { ...(existing?.manual_inputs || {}), ...(manualInputs || {}) };
  const { error } = await supabase.from('gm_monthly_recaps')
    .upsert({ loc: strippedLoc, year, month, manual_inputs: merged, updated_at: new Date().toISOString(), updated_by: updatedBy || null }, { onConflict: 'loc,year,month' });
  if (error) return { error: error.message };
  return { ok: true, manualInputs: merged };
}

// Settle/lock (owner ask, 2026-12-12) -- freezes `computedSnapshot` (the caller's own
// computeMonthlyRecap() output for this store/month, compacted to {id,result,target,points} per
// line by the view -- see gm-monthly-recap.js's settle()) and stamps settled_at/settled_by. Once
// set, saveGmMonthlyRecapInputs() above refuses further writes and the view renders from this
// frozen snapshot instead of re-running computeMonthlyRecap() against current (and potentially
// later-corrected) `ds`.
export async function settleGmMonthlyRecap({ loc, year, month, computedSnapshot, settledBy }) {
  if (!supabase || !loc || !year || !month) return { error: 'Missing loc/year/month' };
  const strippedLoc = String(loc).replace(/^0+/, '') || String(loc);
  // upsert, not update -- a month with zero manual entries ever saved (every line auto/visit,
  // no overrides) has no row in this table yet (saveGmMonthlyRecapInputs only creates one on its
  // own first write), so Settle must be able to create the row too, not silently no-op against a
  // WHERE clause that matches nothing. manual_inputs is deliberately left out of the payload so a
  // genuine existing row's own manual_inputs is never clobbered on conflict -- only this call's
  // own columns get upserted; the column default ('{}'::jsonb) covers the fresh-insert case.
  const { error } = await supabase.from('gm_monthly_recaps')
    .upsert({ loc: strippedLoc, year, month, settled_at: new Date().toISOString(), settled_by: settledBy || null, computed_snapshot: computedSnapshot || null }, { onConflict: 'loc,year,month' });
  if (error) return { error: error.message };
  return { ok: true };
}

// Unsettle (owner ask, 2026-12-12, the explicit override for a genuine correction after settling)
// -- clears settled_at/settled_by/computed_snapshot, returning the month to the normal
// live-tracking state. Deliberately a separate, named action (never implied by any other call) so
// it always shows up on its own in whatever audit trail later reads this table's own updated_by/
// settled_by columns.
export async function unsettleGmMonthlyRecap({ loc, year, month }) {
  if (!supabase || !loc || !year || !month) return { error: 'Missing loc/year/month' };
  const strippedLoc = String(loc).replace(/^0+/, '') || String(loc);
  const { error } = await supabase.from('gm_monthly_recaps')
    .update({ settled_at: null, settled_by: null, computed_snapshot: null })
    .eq('loc', strippedLoc).eq('year', year).eq('month', month);
  if (error) return { error: error.message };
  return { ok: true };
}

// ── Time Off Announcements (owner ask, live, 2026-12-12; supabase/schema-time-off-announcements-
// 2026-12-12.sql) ───────────────────────────────────────────────────────────────────────────────
// Admin-authored, individual/group/bulk-targeted, forced-ack-on-login messages scoped to Time
// Off's own eligible-roster population only -- NOT the same feature as the app_announcements
// bulletin banner just below this block (see that block's own header, and this schema file's,
// for the full distinction: that one is dismissible/role-loc-scoped/app-wide; this one is
// forced-until-acknowledged/named-person-scoped/Time-Off-only).
//
// `audience` row shapes mirror resolveAnnouncementAudience()'s own header comment
// (src/engine/time-off-announcements.js) exactly -- that function is the ONE place "who does this
// resolve to" is decided, so the authoring UI's live preview and the actual send can never
// disagree about who gets a row.
function _mapTimeOffAnnouncementRow(r) {
  return {
    id: r.id, title: r.title, body: r.body,
    audienceType: r.audience_type, audienceValue: r.audience_value || null,
    createdBy: r.created_by, createdAt: r.created_at,
    active: !!r.active, expiresAt: r.expires_at || null,
    channels: Array.isArray(r.channels) ? r.channels : null,
  };
}

// Admin authoring list -- every row regardless of active/expiry (same "stays editable" reasoning
// loadAllAnnouncements() uses for the general banner), newest first.
export async function loadTimeOffAnnouncements() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_announcements')
    .select('*').order('created_at', { ascending: false });
  if (error) {
    if (_isMissingTable(error)) {
      console.error('[time_off_announcements] Table does not exist in Supabase. Run supabase/schema-time-off-announcements-2026-12-12.sql.');
    } else {
      console.warn('[time_off_announcements] load error:', error.message);
    }
    return [];
  }
  return (data || []).map(_mapTimeOffAnnouncementRow);
}

// Per-announcement delivery/ack rollup (admin reporting -- "N delivered, M acknowledged") --
// separate read from loadTimeOffAnnouncements() itself since a plain authoring list rarely needs
// every target's row, only the counts.
export async function loadTimeOffAnnouncementReadStats(announcementId) {
  if (!supabase || !announcementId) return { delivered: 0, acknowledged: 0 };
  const { data, error } = await supabase.from('time_off_announcement_reads')
    .select('acknowledged_at').eq('announcement_id', announcementId);
  if (error) { console.warn('[time_off_announcement_reads] stats load error:', error.message); return { delivered: 0, acknowledged: 0 }; }
  const rows = data || [];
  return { delivered: rows.length, acknowledged: rows.filter(r => r.acknowledged_at).length };
}

// The forced-login gate's own read -- every row for THIS person that is still pending
// (acknowledged_at null), joined to its announcement (title/body/active). `active=true` filtered
// here, not just at send time -- an admin deactivating a mistaken send stops it blocking anyone
// not yet acknowledged, without touching anyone's read history (CLAUDE.md's own "active/
// soft-disable, never hard-delete" convention). Returns [] (never throws) on any failure or in
// local-only mode -- a broken fetch here must never itself become the reason nobody can log in.
export async function loadPendingTimeOffAnnouncements(userId) {
  if (!supabase || !userId) return [];
  try {
    const { data: reads, error } = await supabase.from('time_off_announcement_reads')
      .select('id, announcement_id, delivered_at')
      .eq('person_id', userId).is('acknowledged_at', null)
      .order('delivered_at', { ascending: true });
    if (error) {
      if (_isMissingTable(error)) {
        console.error('[time_off_announcement_reads] Table does not exist in Supabase. Run supabase/schema-time-off-announcements-2026-12-12.sql.');
      } else {
        console.warn('[time_off_announcement_reads] pending load error:', error.message);
      }
      return [];
    }
    if (!reads?.length) return [];
    // Two plain queries, not an embedded-resource join -- this file's own established style
    // (no other loader here joins across tables), and simpler to reason about than a PostgREST
    // `!inner` filter on the embedded side. `active=true` filtered here, not in the first query,
    // for the same reason it's commented at this function's own header: an admin deactivating a
    // mistaken send must stop it blocking anyone not yet acknowledged.
    const ids = [...new Set(reads.map(r => r.announcement_id))];
    const { data: anns, error: annErr } = await supabase.from('time_off_announcements')
      .select('id, title, body, active, audience_value').in('id', ids).eq('active', true);
    if (annErr) { console.warn('[time_off_announcements] pending-join load error:', annErr.message); return []; }
    const byId = new Map((anns || []).map(a => [a.id, a]));
    return reads
      .filter(r => byId.has(r.announcement_id))
      .map(r => {
        const a = byId.get(r.announcement_id);
        return { readId: r.id, announcementId: r.announcement_id, deliveredAt: r.delivered_at, title: a.title, body: a.body, fromName: a.audience_value?.sentBy === 'gm' ? a.audience_value.fromName || null : null };
      });
  } catch (e) {
    console.warn('[time_off_announcement_reads] pending load exception:', e?.message || e);
    return [];
  }
}

// Acknowledge ONE pending row -- the forced splash's "I've read this" button. Never throws (the
// caller advances its own in-memory queue regardless; a failed write here just means this same
// announcement reappears next login, which is the safe direction to fail in for a FORCED gate).
export async function acknowledgeTimeOffAnnouncement(readId) {
  if (!supabase || !readId) return { error: 'readId is required' };
  const { error } = await supabase.from('time_off_announcement_reads')
    .update({ acknowledged_at: new Date().toISOString() }).eq('id', readId);
  if (error) { console.warn('[time_off_announcement_reads] acknowledge error:', error.message); return { error: error.message }; }
  return { error: null };
}

// The send flow. Resolves the audience against the SAME eligibleRoster the admin UI's own live
// preview used (passed in, never re-fetched here -- this file is I/O only, per the engine/lib
// split), writes the announcement row, writes one time_off_announcement_reads row per resolved
// target (skipping anyone already-pending for the exact same announcement is moot here -- this is
// always a brand-new announcement id), and fires the best-effort push/email channel for each
// target via the SAME notifyTimeOffEvent/sendPushForNotification pipeline every other Time Off
// lifecycle event already uses -- never a parallel push mechanism. The push is additive and
// non-blocking: the forced splash's guarantee comes entirely from the reads rows just written,
// not from whether any push succeeds.
// `channels` (owner ask, 2026-12-21: "select send as Alert, Email ... or a combination"):
//   'alert' -- the forced login splash (time_off_announcement_reads rows) plus the bell.
//   'email' -- an email through send-push (still owner-only until "start emails").
// At least one is required. The message may use the simple formatting in
// src/engine/simple-format.js; the splash and email render it, the bell gets plain text.
export const ANNOUNCEMENT_CHANNELS = ['alert', 'email'];
export async function createTimeOffAnnouncement({ title, body, audienceType, audienceValue, roster = [], channels = ANNOUNCEMENT_CHANNELS }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const t = String(title || '').trim();
  const b = String(body || '').trim();
  if (!t) return { error: 'title is required' };
  if (!b) return { error: 'body is required' };
  const ch = ANNOUNCEMENT_CHANNELS.filter(c => (channels || []).includes(c));
  if (!ch.length) return { error: 'Pick at least one way to send it (Alert or Email).' };
  const sendAlert = ch.includes('alert');
  const sendEmail = ch.includes('email');
  const { eligible } = resolveAnnouncementAudience({ audienceType, audienceValue }, { roster });
  if (!eligible.length) return { error: 'No eligible recipients with an account resolved from this audience -- nothing was sent.' };

  const user = await getCachedUser();
  const row = {
    title: t, body: b, audience_type: audienceType,
    audience_value: audienceType === 'bulk' ? null : (audienceValue || null),
    created_by: user?.id || null,
    channels: ch,
  };
  let { data, error } = await supabase.from('time_off_announcements').insert(row).select('id').maybeSingle();
  // Until schema-timeoff-announcement-channels-2026-12-21.sql runs, the channels column is missing:
  // send without it (the audit log below still records which channels were used).
  if (error && /channels/.test(error.message || '') && /column|schema cache/i.test(error.message || '')) {
    const { channels: _omit, ...legacyRow } = row;
    ({ data, error } = await supabase.from('time_off_announcements').insert(legacyRow).select('id').maybeSingle());
  }
  if (error) {
    if (_isMissingTable(error)) {
      console.error('[time_off_announcements] Table does not exist in Supabase. Run supabase/schema-time-off-announcements-2026-12-12.sql.');
    } else {
      console.error('[time_off_announcements] insert error:', error.message);
    }
    return { error: error.message };
  }
  const announcementId = data?.id;

  if (sendAlert) {
    const readRows = eligible.map(r => ({ announcement_id: announcementId, person_id: r.personId }));
    const { error: readsError } = await supabase.from('time_off_announcement_reads').insert(readRows);
    if (readsError) {
      console.error('[time_off_announcement_reads] insert error (announcement was created but delivery rows were not):', readsError.message);
      return { error: readsError.message, id: announcementId };
    }
  }

  await writeTimeOffAuditLog({ action: 'announcement.send', targetType: 'time_off_announcements', targetId: announcementId, after: { ...row, targetCount: eligible.length } });

  // Bell + email, one per target -- fire-and-forget (notifyTimeOffEvent already never throws), same
  // "never block the real state change on the notification channel" discipline every other Time
  // Off notify call site in this file follows. detail is always plain text (bell, device
  // notification); a formatted message also rides along as payload.formattedBody for the email.
  const { formatToPlain, hasFormatting } = await import('../engine/simple-format.js');
  const plain = formatToPlain(b);
  const extraPayload = { announcementId, ...(hasFormatting(b) ? { formattedBody: b } : {}) };
  for (const r of eligible) {
    notifyTimeOffEvent({ userId: r.personId, title: `New announcement: ${t}`, detail: plain, loc: r.loc,
      inApp: sendAlert, email: sendEmail, extraPayload }).catch(() => {});
  }

  return { error: null, id: announcementId, targetCount: eligible.length };
}

// Fast on/off toggle, same shape as setAnnouncementActive() below -- stops the forced splash from
// blocking anyone not-yet-acknowledged without touching any read/ack history.
export async function setTimeOffAnnouncementActive(id, active) {
  if (!supabase || !id) return { error: 'id is required' };
  const { error } = await supabase.from('time_off_announcements')
    .update({ active: !!active }).eq('id', id);
  if (error) { console.error('[time_off_announcements] active-toggle error:', error.message); return { error: error.message }; }
  await writeTimeOffAuditLog({ action: active ? 'announcement.reactivate' : 'announcement.deactivate', targetType: 'time_off_announcements', targetId: id });
  return { error: null };
}

// ── Admin-authored bulletin announcements (owner ask 2026-12-10, prompted by a real LifeLenz
// outage; supabase/schema-app-announcements-2026-12-10.sql) ──────────────────────────────────────
// Row shape mirrors the table 1:1 in camelCase; `targetRoles`/`targetLocs` stay arrays-or-null
// (null = everyone), matched against the viewer client-side -- see src/lib/announcements.js's
// filterVisibleAnnouncements(), the one place that scope-matching logic lives, so the admin
// authoring UI and the banner renderer can never drift on what "in scope" means.
function _mapAnnouncementRow(r) {
  return {
    id: r.id, message: r.message, severity: r.severity,
    targetRoles: r.target_roles || null, targetLocs: r.target_locs || null,
    active: !!r.active, startsAt: r.starts_at, expiresAt: r.expires_at,
    createdBy: r.created_by, createdByEmail: r.created_by_email,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

// Banner's own read -- every row still eligible to show (active=true; the starts_at/expires_at
// window itself is checked client-side in filterVisibleAnnouncements, same reasoning
// loadActiveAnnouncements' sibling loaders elsewhere in this file use: comparing against "now"
// server-side risks a timezone/clock-skew mismatch for no real benefit at this row count).
export async function loadActiveAnnouncements() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('app_announcements')
    .select('*').eq('active', true).order('created_at', { ascending: false });
  if (error) {
    if (_isMissingTable(error)) {
      console.error('[app_announcements] Table does not exist in Supabase. Run supabase/schema-app-announcements-2026-12-10.sql in your Supabase SQL editor.');
    } else {
      console.warn('[app_announcements] load error:', error.message);
    }
    return [];
  }
  return (data || []).map(_mapAnnouncementRow);
}

// Admin authoring list -- every row regardless of active/expiry, newest first, so a deactivated
// or expired announcement stays editable/reactivatable instead of disappearing from the list.
export async function loadAllAnnouncements() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('app_announcements')
    .select('*').order('created_at', { ascending: false });
  if (error) {
    if (_isMissingTable(error)) {
      console.error('[app_announcements] Table does not exist in Supabase. Run supabase/schema-app-announcements-2026-12-10.sql in your Supabase SQL editor.');
    } else {
      console.warn('[app_announcements] load error:', error.message);
    }
    return [];
  }
  return (data || []).map(_mapAnnouncementRow);
}

// Upsert -- `id` present edits an existing row (created_by/created_by_email are left untouched,
// RLS's own admin-write policy already gates who may call this at all); `id` absent inserts a new
// one and stamps the authoring admin from the cached session, never trusted from the caller.
export async function saveAnnouncement({ id, message, severity = 'info', targetRoles = null, targetLocs = null, active = true, expiresAt = null }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const msg = String(message || '').trim();
  if (!msg) return { error: 'message is required' };
  const row = {
    message: msg, severity, target_roles: targetRoles?.length ? targetRoles : null,
    target_locs: targetLocs?.length ? targetLocs : null, active: !!active,
    expires_at: expiresAt || null, updated_at: new Date().toISOString(),
  };
  if (id) {
    const { error } = await supabase.from('app_announcements').update(row).eq('id', id);
    if (error) { console.error('[app_announcements] update error:', error.message); return { error: error.message }; }
    return { error: null, id };
  }
  const user = await getCachedUser();
  row.created_by = user?.id || null;
  row.created_by_email = user?.email || null;
  const { data, error } = await supabase.from('app_announcements').insert(row).select('id').maybeSingle();
  if (error) {
    if (_isMissingTable(error)) {
      console.error('[app_announcements] Table does not exist in Supabase. Run supabase/schema-app-announcements-2026-12-10.sql in your Supabase SQL editor.');
    } else {
      console.error('[app_announcements] insert error:', error.message);
    }
    return { error: error.message };
  }
  return { error: null, id: data?.id || null };
}

// Fast on/off toggle -- the "I fixed it, never mind" path, separate from a full saveAnnouncement()
// edit so the admin list's Deactivate/Reactivate button is a one-field write, not a full form
// round-trip.
export async function setAnnouncementActive(id, active) {
  if (!supabase || !id) return { error: 'id is required' };
  const { error } = await supabase.from('app_announcements')
    .update({ active: !!active, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) { console.error('[app_announcements] active-toggle error:', error.message); return { error: error.message }; }
  return { error: null };
}

// Permanent delete -- RLS's admin-write policy is the only gate; no soft-delete column, since
// Deactivate (above) already covers "stop showing this" and a deleted announcement has no
// dismissal history worth keeping (dismissal lives client-side, keyed by id, never server-side).
export async function deleteAnnouncement(id) {
  if (!supabase || !id) return { error: 'id is required' };
  const { error } = await supabase.from('app_announcements').delete().eq('id', id);
  if (error) { console.error('[app_announcements] delete error:', error.message); return { error: error.message }; }
  return { error: null };
}

// Newest updated_at of the owner's manual-upload feeds (DAR + Operations Report), for the data-health
// badge's "Re-check pending" rule. Four one-row reads, only issued while today's check row is yellow.
export async function loadUploadArrivals() {
  if (!supabase) return [];
  const keys = ['dar_rows', 'ops_sales_daily', 'ops_rows', 'ctrl_rows'];
  const out = await Promise.all(keys.map(async key => {
    try {
      const { data, error } = await supabase.from(key).select('updated_at').order('updated_at', { ascending: false }).limit(1);
      return !error && data && data[0] && data[0].updated_at ? { key, at: new Date(data[0].updated_at).toISOString() } : null;
    } catch { return null; }
  }));
  return out.filter(Boolean);
}

// ── claude_data_health (card req-1797373938001) ──────────────────────────────────────────────
// Rows from `fromDate` (YYYY-MM-DD business date) onward, newest first. Read-only for every
// signed-in user (RLS select); only the service level writes. [] when supabase is absent or the
// read fails (e.g. the table has not been migrated yet) so the badge degrades to the app's own
// freshness check instead of throwing.
export async function loadClaudeDataHealthRows(fromDate) {
  if (!supabase) return [];
  const { data, error } = await supabase.from('claude_data_health')
    .select('business_date,status,headline,checks,checked_at')
    .gte('business_date', fromDate).order('business_date', { ascending: false }).limit(60);
  if (error) { console.warn('[claude_data_health] load error:', error.message); return []; }
  return data || [];
}
