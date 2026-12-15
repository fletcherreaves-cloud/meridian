// @ts-nocheck
// ── Supabase connectivity banner signal (2026-12-15) ─────────────────────────────────────────
// Owner ask: a banner every signed-in user sees, automatically, whenever Supabase itself is
// genuinely unreachable -- prompted by the coordinator's own Supabase MCP connection going down
// for ~15 min this session with nothing in the app itself surfacing that real end users could be
// looking at stale data too.
//
// Deliberately NOT the same thing as any of these three, checked first per CLAUDE.md's "check
// whether a helper exists before writing one":
//   - src/utils/load-trace.js's classifyLoadHealth() / the sidebar health dot -- that measures
//     PAGE LOAD SPEED, not backend reachability. A fast page and an unreachable backend can
//     coexist (everything needed was already cached) and a slow page can load fine once
//     Supabase answers slowly -- orthogonal concerns, never conflated here.
//   - src/lib/announcements.js's admin-authored announcement banner (bl-5) -- manually typed by
//     an admin, for ANY message. This signal is automatic and specific to one real, detected
//     condition. The VISUAL presentation is reused (AlertBanner, same stacking convention in
//     src/app/shell.js's AppTopbar) -- only the trigger differs.
//   - src/engine/stream-freshness.js (+ the DAR-pause banners) -- answers "is this DATA stream
//     stale" per feed (QSRSoft DAR paused, a manual upload stopped, etc). A stream can read
//     "fresh as of this morning" while Supabase itself is throttled/unreachable RIGHT NOW for a
//     brand-new query -- that gap is exactly what this file closes, and the two are never pooled
//     into one severity scale (same reasoning src/engine/supabase-health.js's own header already
//     states for why it stays separate from stream-freshness.js).
//   - src/engine/supabase-health.js + scripts/supabase-health-check.mjs + the
//     supabase_health_checks table -- a REAL, already-built reachability probe + classifier, from
//     the 2026-12-11 spend-cap-throttle incident. Its scheduled GitHub Action runs server-side
//     (service-role) every ~30 min and writes a singleton heartbeat row; src/lib/supabase.js's
//     loadSupabaseHealthStatus() reads it back into ds.supabaseHealth, and src/views/
//     stream-health.js's DbReachabilityBanner DOES render it -- checked directly (this file's
//     header draft had first wrongly claimed nothing renders it; corrected after actually
//     grepping stream-health.js rather than trusting a narrower search). But Stream Health is an
//     admin/dev drill-down panel, not something every signed-in user has open, and its banner
//     only updates on that same ~30-min cadence -- neither fits "every signed-in user sees this
//     automatically," which is the actual ask. Rather than duplicate the probe logic, this file
//     REUSES checkSupabaseHealth()/classifyLatency() verbatim for the live, client-side half
//     below. The 30-min server heartbeat and its Stream Health display stay exactly as they are
//     (useful for a historical "when did this last happen" record) and are NOT what drives the
//     new live, app-wide banner -- a 30-min cadence can miss a 15-min blip entirely, which is
//     exactly what happened to the coordinator this session.
//
// HYBRID detection (task's own reasoning, applied): PASSIVE half sees real failures from normal
// app usage for free (no new instrumentation at each of the ~90+ ds.* loaders -- one centralized
// hook in src/lib/supabase.js's _fetchPageWithRetry, shared by fetchAll + _pagedParallel, which
// together carry nearly every paginated read in the app). ACTIVE half is a lightweight periodic
// ping (checkSupabaseHealth, reused) against the SAME small org_config table the server-side
// heartbeat already probes, run in the signed-in user's own browser against the real
// anon/publishable client -- because the 30-min server probe cannot stand in for "can THIS
// browser reach Supabase right now." Either half alone has a real gap: pure-passive misses an
// idle tab that isn't fetching anything during the outage; pure-active either pings so rarely it
// is slow to notice, or pings often enough to add real, measurable load to something that already
// had a spend-cap incident this month. Folding passive failures in lets the active ping stay
// infrequent while healthy (ACTIVE_PING_HEALTHY_MS) and only tightens its cadence
// (ACTIVE_PING_RECHECK_MS) once something looks wrong, for a fast, confirmed recovery.
//
// What must NEVER count as "down" (task's own three exclusions, all excluded in
// isConnectivityFailure() below):
//   - an expected EMPTY/RLS-scoped result -- never reaches this file: a successful query that
//     legitimately returned zero rows carries no error object, so there is nothing to classify.
//   - an expected AUTH state (signed out / JWT expired / no API key / not permitted) -- excluded
//     by code (PGRST301/PGRST302, 42501 insufficient_privilege), by HTTP status (401/403) where a
//     caller's error shape happens to carry one, and by message text for the PostgREST shapes
//     that carry neither ("No API key found in request", etc). These mean "we asked and were
//     told no," which is the opposite of "we asked and got no answer."
//   - a permanent schema mismatch (bad column, missing/unmigrated table) -- excluded via the same
//     42703/42P01/PGRST205 codes src/lib/supabase.js's own _isRetryablePageError already treats
//     as "retrying won't help." A code bug is not a reachability problem and would never clear on
//     its own the way a real outage does -- it must never flap this banner on and off.
// Everything else that reaches this file -- a client-side timeout, a raw network-level fetch
// failure with no HTTP response at all, or a 5xx/gateway-style failure -- is the exact "we asked
// and got no real answer" shape the 2026-12-11 incident measured live (Cloudflare 522s, 10s+
// hangs with zero response). That is what this banner means by "down."
import * as React from 'react';
import { checkSupabaseHealth, HEALTH_CHECK_TABLE } from '../engine/supabase-health.js';

// ── Passive half ──────────────────────────────────────────────────────────────────────────────
export const PASSIVE_WINDOW_MS = 2 * 60 * 1000;      // rolling window real page failures are counted in
export const PASSIVE_FAILURE_THRESHOLD = 3;           // >=3 genuine connectivity failures inside that window => down

// ── Active half ───────────────────────────────────────────────────────────────────────────────
export const ACTIVE_PING_HEALTHY_MS = 3 * 60 * 1000;  // ping cadence while not suspected down -- cheap, infrequent
export const ACTIVE_PING_RECHECK_MS = 20 * 1000;      // tighter recheck cadence once suspected down, for fast auto-recovery
export const ACTIVE_FAILURE_THRESHOLD = 2;            // consecutive failed pings => down

const NON_CONNECTIVITY_CODES = new Set([
  '42703',     // bad column -- the query itself is wrong, not a reachability problem
  '42P01',     // missing relation -- not migrated, not a reachability problem
  'PGRST205',  // PostgREST: table/view not found in the schema cache -- same as above
  '42501',     // insufficient_privilege -- RLS answered "no", not silence
  'PGRST301',  // JWT expired
  'PGRST302',  // JWT not yet valid / related auth state
]);

/**
 * True only for an error shape that means "we asked Supabase and got no real answer" -- a
 * client-side timeout, a raw network failure, or a 5xx/gateway failure. False for everything that
 * means "we asked and were told something" (an auth rejection, an RLS denial, a wrong-query
 * schema error) or "nothing went wrong at all" (no error object, which never reaches this
 * function in the first place -- see this file's header).
 */
export function isConnectivityFailure(error) {
  if (!error) return false;
  const status = Number(error.status ?? error.statusCode ?? error.httpStatus);
  if (status === 401 || status === 403) return false;
  if (Number.isFinite(status) && status >= 500) return true; // 5xx/gateway (502/503/504/522/524...)
  const code = error.code != null ? String(error.code) : null;
  if (code && NON_CONNECTIVITY_CODES.has(code)) return false;
  const msg = String(error.message || '');
  if (/jwt|not authenticated|api ?key|refresh_token/i.test(msg)) return false;
  // Everything else -- this file's own synthetic page-timeout error (no .code, no .status), a raw
  // network-level fetch failure (TypeError "Failed to fetch", AbortError), or any other
  // unrecognized shape -- reads as a genuine connectivity failure. Same "no .code at all means
  // network-level" reasoning src/lib/supabase.js's _isRetryablePageError already applies, scoped
  // here to the narrower "is this genuinely down" question rather than "should this be retried."
  return true;
}

let passiveFailureTimestamps = [];
const listeners = new Set();
let consecutivePingFailures = 0;
let state = { down: false, reason: null, detail: null };

function prune(now) {
  passiveFailureTimestamps = passiveFailureTimestamps.filter(t => now - t < PASSIVE_WINDOW_MS);
}

function setState(next) {
  const changed = next.down !== state.down;
  state = next;
  if (changed) listeners.forEach(fn => { try { fn(state); } catch { /* a bad listener is not this module's problem */ } });
}

export function getConnectivityState() { return state; }

/** How long the active ping should wait before its NEXT attempt. Tightens to the fast recheck
 *  cadence as soon as anything looks even slightly off (already down, a ping has started
 *  failing, or a passive failure has landed) rather than waiting for a full confirmed "down" --
 *  that would otherwise leave the active ping on its slow, healthy-state cadence for up to
 *  2x ACTIVE_PING_HEALTHY_MS before it could even register the 2nd consecutive failure needed to
 *  flip the state, defeating the point of having a faster recheck cadence at all. Reverts to the
 *  slow, cheap cadence the moment nothing looks off any more. */
export function nextPingDelayMs() {
  if (state.down || consecutivePingFailures > 0 || passiveFailureTimestamps.length > 0) return ACTIVE_PING_RECHECK_MS;
  return ACTIVE_PING_HEALTHY_MS;
}
/** Subscribe to down/up transitions only (not every intermediate failure count). Returns an
 *  unsubscribe fn. */
export function onConnectivityChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Call from the centralized paginated-read retry path whenever a page's FINAL error (after
 *  retries are exhausted) is a genuine connectivity failure per isConnectivityFailure(). */
export function recordConnectivityFailure(detail) {
  const now = Date.now();
  passiveFailureTimestamps.push(now);
  prune(now);
  if (passiveFailureTimestamps.length >= PASSIVE_FAILURE_THRESHOLD) {
    setState({ down: true, reason: 'passive', detail: detail || null });
  }
}

/** Call from the same centralized path on a successful page fetch. A real answer -- even a
 *  legitimately empty one -- is the strongest evidence Supabase is reachable, so this clears both
 *  halves immediately rather than waiting for the passive window to age out or the next ping. A
 *  partial outage where only SOME tables answer is exactly the DataErrorBanner's job ("DATA
 *  INCOMPLETE"), not this banner's -- this banner is specifically "can we reach it at all." */
export function recordConnectivitySuccess() {
  passiveFailureTimestamps = [];
  consecutivePingFailures = 0;
  if (state.down) setState({ down: false, reason: null, detail: null });
}

/** Feed one active-ping result in (checkSupabaseHealth()'s own return shape:
 *  status: 'healthy'|'degraded'|'unreachable'). 'degraded' (slow but answered) is NOT down. */
export function recordPingResult(result) {
  if (result && result.status !== 'unreachable') {
    consecutivePingFailures = 0;
    if (state.down) setState({ down: false, reason: null, detail: null });
    return;
  }
  consecutivePingFailures++;
  if (consecutivePingFailures >= ACTIVE_FAILURE_THRESHOLD) {
    setState({ down: true, reason: 'ping', detail: (result && result.error) || null });
  }
}

/** Test-only reset -- module-level state would otherwise leak between test files/cases. */
export function _resetConnectivityForTests() {
  passiveFailureTimestamps = [];
  consecutivePingFailures = 0;
  state = { down: false, reason: null, detail: null };
  listeners.clear();
}

/**
 * React hook: runs the active ping loop against `client` (the real anon/publishable Supabase
 * client -- callers pass src/lib/supabase.js's own `supabase` export; the browser never holds a
 * service-role client) and returns the live down/up boolean, kept in sync with the passive half
 * via the shared module state above (so a passive-triggered "down" shows up here too, with no
 * separate wiring). One ping fires immediately on mount (a tab opened mid-outage shows the
 * banner promptly, not after waiting out the first interval) and the cadence tightens from
 * ACTIVE_PING_HEALTHY_MS to ACTIVE_PING_RECHECK_MS while `down`, so recovery is caught quickly
 * without polling that fast while everything is fine -- a real cost given this project's own
 * recent Supabase spend-cap incident (memory/finding-supabase-spend-cap-outage-and-resilience-
 * 2026-12-11.md).
 */
export function useSupabaseConnectivity(client) {
  const [down, setDown] = React.useState(() => getConnectivityState().down);
  React.useEffect(() => onConnectivityChange(s => setDown(s.down)), []);
  React.useEffect(() => {
    if (!client) return undefined;
    let stopped = false;
    let timer = null;
    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(tick, nextPingDelayMs());
    };
    const tick = async () => {
      if (stopped) return;
      let result;
      try {
        result = await checkSupabaseHealth(client, { table: HEALTH_CHECK_TABLE });
      } catch (e) {
        result = { status: 'unreachable', latencyMs: null, error: (e && e.message) || String(e) };
      }
      if (stopped) return;
      recordPingResult(result);
      schedule();
    };
    tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [client]);
  return down;
}
