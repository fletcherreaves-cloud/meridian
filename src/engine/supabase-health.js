// @ts-nocheck
// ── Supabase reachability health check (2026-12-11) ─────────────────────────────────────────
// Distinct from src/engine/stream-freshness.js: that module answers "is the DATA current" (has
// the LifeLenz/QSRSoft pull run recently and written fresh rows into a table). This module
// answers a different question it has no way to see: "is Supabase ITSELF reachable for a real
// query, right now." A stream can show "fresh as of 2 hours ago" in stream-freshness.js while
// the database is actively throttled and unable to serve any NEW query at all — that gap is
// exactly what this file closes. The two are deliberately never merged into one check or one
// severity scale; see memory/finding-supabase-spend-cap-outage-and-resilience-2026-12-11.md.
//
// Built from that same incident: the owner's Supabase Pro Plan spend cap was hit, and the
// project's own Fair Use Policy throttle made every service-role query that touched a real
// table HANG for 10s+, surfacing as a Cloudflare 522 ("connected to origin, request never
// finished") on the write side — while the bare REST edge endpoint (apikey-only, no table
// touch) still answered in well under a second. Measured twice via direct curl. That is a HANG,
// not a clean error, so classification has to be driven by a client-side timeout (the query
// must be raced against a clock this code controls), not by waiting for PostgREST/Postgres to
// answer on their own — they may never answer at all.
//
// classifyLatency's two breakpoints:
//   healthy     <= HEALTHY_MS    — a real query answered fast; normal operation.
//   degraded    <= DEGRADED_MS   — answered, but slow (approaching a throttle, or genuine load);
//                                  worth a yellow flag, not an alarm.
//   unreachable  > DEGRADED_MS,  — timed out, errored outright, or no client configured at all.
//                  or no answer    This is the exact shape measured live on 2026-12-11.
export const HEALTHY_MS = 2000;
export const DEGRADED_MS = 8000;
// Matches the 10s+ hang-with-zero-response measured live in the incident (checkStream's own
// repro: "timed out completely after 10s with zero response. Reproduced twice."). A query that
// is going to hang at all hangs well past this, so there is no real cost to cutting it off here
// rather than waiting longer — the only purpose of waiting further would be to distinguish two
// shades of "unreachable," which is not useful information.
export const HEALTH_CHECK_TIMEOUT_MS = 10000;
// org_config: small (one row per config key, currently a handful), always populated — App.js
// reads it (`app_settings`) on every single login already — and a HEAD/count-only query against
// it touches nothing expensive. Exactly the "cheap and safe to hit repeatedly" table the task
// asked for; not a new table created just to be probed.
export const HEALTH_CHECK_TABLE = 'org_config';

/** Pure classification off a measured latency (ms). Anything non-finite/negative (the shape a
 *  timeout or thrown error produces when no real latency was ever measured) reads as
 *  'unreachable' — never silently treated as 'healthy' for lack of a number. */
export function classifyLatency(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return 'unreachable';
  if (ms <= HEALTHY_MS) return 'healthy';
  if (ms <= DEGRADED_MS) return 'degraded';
  return 'unreachable';
}

/**
 * Runs a supabase-js query builder with a hard CLIENT-SIDE timeout, so a genuine hang (the
 * exact 2026-12-11 symptom — no response at all, not even an error) gets classified rather than
 * left to block the caller forever. supabase-js/postgrest-js exposes `.abortSignal(signal)` on
 * its query builders; when that's not available (a stub/mock in a test, or a very old client)
 * this just awaits the builder directly rather than throwing on a missing method.
 */
export async function withBoundedTimeout(builder, timeoutMs) {
  const hasAbort = typeof AbortController !== 'undefined';
  const controller = hasAbort ? new AbortController() : null;
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs)
    : null;
  try {
    const q = (controller && typeof builder?.abortSignal === 'function')
      ? builder.abortSignal(controller.signal)
      : builder;
    return await q;
  } catch (err) {
    if (timedOut) {
      const e = new Error(`timed out after ${timeoutMs}ms (no response)`);
      e.timedOut = true;
      throw e;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * The real, cheap, bounded-timeout reachability probe. `client` is a real supabase-js client
 * (e.g. scripts/lib/safe-supabase-client.mjs's safeCreateClient() result, or src/lib/
 * supabase.js's `supabase` export) — or null, which reads as 'unreachable' with a clear reason
 * rather than being silently skipped (a missing client is itself a real "can't reach it" state,
 * not a "no verdict" state the way an unloaded ds field is in stream-freshness.js).
 *
 * Returns { status: 'healthy'|'degraded'|'unreachable', latencyMs, error, checkedAt }.
 * `latencyMs` is null only when the client itself was missing — every real attempt (success,
 * error, or timeout) produces a measured number, even on failure, so a caller can always show
 * "it took Nms and then failed" rather than just "it failed."
 */
export async function checkSupabaseHealth(client, { table = HEALTH_CHECK_TABLE, timeoutMs = HEALTH_CHECK_TIMEOUT_MS } = {}) {
  const checkedAt = new Date();
  if (!client) {
    return { status: 'unreachable', latencyMs: null, error: 'no Supabase client configured', checkedAt };
  }
  const start = Date.now();
  try {
    // HEAD + count:'exact', no row data returned — the cheapest real query PostgREST offers
    // that still proves the table is actually reachable (as opposed to a bare apikey ping
    // against /rest/v1/, which the incident showed answers fine even while every table-touching
    // query hangs — see the finding file's step 3). `.limit(1)` is a no-op under head:true
    // (no rows are ever returned) but documents intent and matches the task's own "count(*)
    // with limit 1" framing.
    const { error } = await withBoundedTimeout(
      client.from(table).select('key', { count: 'exact', head: true }).limit(1),
      timeoutMs,
    );
    const latencyMs = Date.now() - start;
    if (error) return { status: 'unreachable', latencyMs, error: error.message || String(error), checkedAt };
    return { status: classifyLatency(latencyMs), latencyMs, error: null, checkedAt };
  } catch (err) {
    const latencyMs = Date.now() - start;
    return { status: 'unreachable', latencyMs, error: (err && err.message) || String(err), checkedAt };
  }
}

// Shared severity→color, same convention stream-freshness.js's severityColor() already
// establishes (so a new badge doesn't invent a fourth color scale) — but intentionally its own
// export, not a re-export of that function, since 'degraded'/'unreachable' are not the same
// state space as stream-freshness.js's 'ok'/'warn'/'crit'/'paused' and must never be compared
// across the two directly.
export function healthColor(status) {
  if (status === 'healthy') return '#10b981';
  if (status === 'degraded') return '#f59e0b';
  return '#ef4444';
}

export function healthLabel(status) {
  if (status === 'healthy') return 'Reachable';
  if (status === 'degraded') return 'Slow';
  return 'Unreachable';
}
