// @ts-nocheck
// ── Batched usage writer (Phase 0, 2026-12-17) ─────────────────────────────────────────────────
// Everything usage-related that has to reach Supabase goes through here so the cost is bounded:
//   * rows are QUEUED in memory (latest cumulative row per session id wins) and sent as ONE batched
//     upsert about 2 s after the first queued row, never per render and never per event;
//   * nothing is sent until enableUsageWriter() is called — App.js does that once Home has settled
//     (the existing _homeSettled gate), so logging adds no work to startup;
//   * on pagehide the queue is flushed with a keepalive fetch (sendBeacon-style, but able to carry
//     the auth header) so the final "ended cleanly" row survives the page going away.
// The once-per-business-day app_open event lives here too.
import { writePanelSessionsBatch, flushPanelSessionsKeepalive, logAppAccess, getCachedUserId } from './supabase.js';
import { businessDate } from '../utils/date.js';

export const DRAIN_DELAY_MS = 2_000;
export const APP_OPEN_KEY = 'mf_app_open_v1';

const queue = new Map();
let enabled = false;
let drainTimer = null;

export function queuePanelSession(row) {
  if (!row || !row.id) return;
  queue.set(row.id, row);
  scheduleDrain();
  return Promise.resolve();
}

function scheduleDrain() {
  if (!enabled || drainTimer) return;
  drainTimer = setTimeout(() => { drainTimer = null; drainUsageQueue(); }, DRAIN_DELAY_MS);
}

export async function drainUsageQueue() {
  if (!enabled || !queue.size) return;
  const rows = [...queue.values()];
  queue.clear();
  try { await writePanelSessionsBatch(rows); } catch { /* best-effort; the next cumulative row rewrites it */ }
}

// pagehide: send whatever is queued right now, even if the gate has not opened (a crash/close
// during startup still leaves its row). Returns true when a request was sent.
export function flushQueueKeepalive() {
  if (!queue.size) return false;
  const rows = [...queue.values()];
  const sent = flushPanelSessionsKeepalive(rows);
  if (sent) queue.clear();
  return sent;
}

// Once-per-person-per-business-day (4am-4am) open event. localStorage guards the common case;
// the partial unique index on app_access_log(actor_id, business_date) is the backstop.
export async function maybeLogAppOpen(now = new Date()) {
  if (!enabled) return false;
  try {
    const uid = await getCachedUserId();
    if (!uid) return false;
    const day = businessDate(now);
    const key = `${uid}|${day}`;
    let seen = null;
    try { seen = localStorage.getItem(APP_OPEN_KEY); } catch { /* blocked storage: rely on the DB index */ }
    if (seen === key) return false;
    try { localStorage.setItem(APP_OPEN_KEY, key); } catch { /* ignore */ }
    await logAppAccess('app_open', null, { business_date: day });
    return true;
  } catch { return false; }
}

export function enableUsageWriter() {
  if (enabled) return;
  enabled = true;
  scheduleDrain();
  maybeLogAppOpen().catch(() => {});
}
export function isUsageWriterEnabled() { return enabled; }

// Test seam only.
export function _resetUsageWriterForTests() {
  queue.clear(); enabled = false;
  if (drainTimer) { clearTimeout(drainTimer); drainTimer = null; }
}
