// @ts-nocheck
// ── Panel view-session tracking (owner request, live 2026-12-10) ─────────────────────────────
// "Can we add what panels are viewed and how much time spent on them and if possible how much
// active time vs idle time." Pivots app_access_log's deliberately-narrow panel_view (a
// point-in-time mount event, 5 panels only) into real duration + active/idle, broadened to
// every route:true panel (98 of 148 registry ids) plus the handful of modal-driven panels that
// were already instrumented. See memory/project-access-log.md for the full design writeup and
// supabase/schema-app-panel-sessions.sql for the table this writes to.
//
// Two independent pieces, both exported so each is unit-testable on its own:
//   1. createPanelSessionTracker — a PURE, timer-free accumulator. Every input is an explicit
//      millisecond timestamp, so tests drive it deterministically with plain numbers, no fake
//      DOM timers, no React, no network. src/__tests__/panel-tracking.test.js exercises this
//      directly.
//   2. usePanelViewSession — the React hook that wires that pure tracker to real DOM activity
//      events, document.visibilitychange, a periodic flush, and a final flush on unmount. This
//      is the only piece that touches `document`/`window`/network.
//
// ── Active vs idle: the threshold ─────────────────────────────────────────────────────────────
// No existing idle-detection pattern was found anywhere in this app to reuse (grepped for
// mousemove/inactivity/auto-logout/session-timeout/visibilitychange across src/ — nothing; the
// only two timeout-shaped mechanisms in the repo are AuthGate's session-SECURITY gates
// (force_relogin_at / timeoff_only, see AuthGate.js + memory/finding-timeoff-pin-session-
// 2026-12-08.md), which answer "should this session require a fresh sign-in," a completely
// different question from "is the user actively looking at this panel right now"). So this is a
// new, first-of-its-kind pattern in this codebase, not a second copy of an existing one.
// IDLE_THRESHOLD_MS = 60s, chosen because: it's the conventional default for this exact kind of
// engagement measurement (GA4, Mixpanel, etc. all default to a similar order of magnitude), it's
// long enough that reading a dense data-first panel (CLAUDE.md's own UI-conventions framing —
// this is a power-user tool, not a tap-through consumer app) without touching the mouse for a
// beat doesn't get misclassified as idle, and it's short enough that "opened a panel, walked
// away, came back an hour later" correctly reads as mostly idle rather than mostly active.
export const IDLE_THRESHOLD_MS = 60_000;

// ── Bounce visits (owner-approved scope addition, live 2026-12-10) ───────────────────────────
// A visit under this threshold is a "bounce" — opened and immediately closed, almost always a
// wrong click / naming mismatch rather than genuine (if brief) engagement. 5s chosen because
// it's below the time a real glance at even a dense tile-and-table panel takes (reading one
// number and deciding "not what I wanted" is faster than that, but actually registering ANY
// content takes at least a couple of seconds), while being long enough that a merely FAST but
// real look (e.g. checking one tile on an At-A-Glance-style panel) doesn't get flagged. Surfaced
// as its own distinct signal in the Access Log UI, never folded into an average — a panel can
// have a perfectly reasonable median visit time and still have a bounce problem hiding inside.
export const BOUNCE_THRESHOLD_MS = 5_000;

// ── Write cadence ──────────────────────────────────────────────────────────────────────────────
// (Phase 0, 2026-12-17: the interval is now 30 s, a visible-time heartbeat whose rows also carry
// last_seen for the crash signal; writes are queued and sent as ONE batched request, see
// usage-writer.js. The 90 s figure below is the original reasoning.)
// One write per mousemove would be absurd (CLAUDE.md's own "keep write volume genuinely low"
// guardrail). The chosen shape: accumulate active/idle/hidden locally in a ref for as long as the
// panel stays mounted, write ONE row on close with the final totals (always), and ALSO flush
// the same row (upsert by a stable client-generated id) every FLUSH_INTERVAL_MS while the panel
// stays open — so a crashed tab or an abandoned/forgotten-open panel loses at most one
// interval's worth of data instead of the whole session. 90s chosen as a middle ground:
// frequent enough that a crash during a long SAGE/dashboard session still leaves a usable
// partial row, infrequent enough that even someone leaving a dozen panels open all day writes a
// handful of rows per hour, not hundreds. Local engagement classification (active vs idle)
// ticks far more often than that (every real activity event, throttled to ~1/s, plus a cheap
// no-network HEARTBEAT_MS tick) so the active/idle split stays accurate across a long gap
// between network flushes — only the WRITE is throttled to FLUSH_INTERVAL_MS, not the
// classification.
export const FLUSH_INTERVAL_MS = 30_000;
// A session hidden this long is ended; coming back starts a NEW one (Phase 0, 2026-12-17).
export const HIDDEN_CAP_MS = 30 * 60_000;
const HEARTBEAT_MS = 15_000;
const ACTIVITY_THROTTLE_MS = 1_000;

// ── Pure accumulator ───────────────────────────────────────────────────────────────────────────
// Three buckets, mutually exclusive, summing exactly to elapsed wall-clock time since start:
//   activeMs  — real input (mouse/key/scroll/touch/click) within IDLE_THRESHOLD_MS
//   idleMs    — tab visible, no recent input
//   hiddenMs  — document.hidden was true (tab backgrounded/minimized)
// hiddenMs is tracked SEPARATELY from idleMs, not folded into either active or idle — a
// backgrounded tab tells you nothing about engagement (the user may be reading something else
// entirely, or may be about to tab right back), so counting it as "idle" would overstate
// disengagement and counting it as "active" would overstate engagement. Kept out of both, with
// its own column, so a reader of the data can decide what it means for their question rather
// than this tracker deciding for them.
export function createPanelSessionTracker({ now = Date.now(), idleThresholdMs = IDLE_THRESHOLD_MS } = {}) {
  const startedAt = now;
  let lastTickAt = now;
  let lastActivityAt = now;
  let hidden = false;
  let activeMs = 0;
  let idleMs = 0;
  let hiddenMs = 0;

  function advance(toNow) {
    const dt = toNow - lastTickAt;
    if (dt > 0) {
      if (hidden) hiddenMs += dt;
      else if (toNow - lastActivityAt <= idleThresholdMs) activeMs += dt;
      else idleMs += dt;
    }
    if (toNow > lastTickAt) lastTickAt = toNow;
  }

  return {
    // Real user input observed at `atNow`. Resets the idle clock.
    recordActivity(atNow = Date.now()) {
      advance(atNow);
      lastActivityAt = atNow;
    },
    // document.visibilitychange observed at `atNow`. Becoming visible again counts as fresh
    // activity (the user just looked back at it), matching how recordActivity treats real input.
    setHidden(isHidden, atNow = Date.now()) {
      advance(atNow);
      hidden = !!isHidden;
      if (!hidden) lastActivityAt = atNow;
    },
    // A plain time-advance with no activity implication — used for the local heartbeat so the
    // active/idle split stays fine-grained between real activity events and network flushes.
    tick(atNow = Date.now()) {
      advance(atNow);
    },
    // Snapshot of totals so far. Does NOT reset anything — safe to call repeatedly (each
    // periodic flush) and once more on unmount; every call reports the full cumulative session.
    snapshot(atNow = Date.now()) {
      advance(atNow);
      return {
        startedAt,
        endedAt: atNow,
        totalMs: Math.max(0, atNow - startedAt),
        activeMs,
        idleMs,
        hiddenMs,
      };
    },
  };
}

// Whether a finalized session snapshot is a "bounce" per BOUNCE_THRESHOLD_MS.
export function isBounceSnapshot(snapshot) {
  return !!snapshot && snapshot.totalMs < BOUNCE_THRESHOLD_MS;
}

// Build the exact row writePanelSession/app_panel_sessions expects, from a tracker snapshot.
// Seconds are rounded, never left fractional — the table's columns are integer seconds.
// `actionTaken` is `null` (not `false`) when this panel never calls `markAction` at all, so a
// panel session where the field was never wired reads as "not tracked here," never as a
// measured "no action taken."
export function snapshotToRow({ id, panelId, snapshot, actionTaken = null, extra = null }) {
  return {
    id,
    panel_id: panelId,
    started_at: new Date(snapshot.startedAt).toISOString(),
    ended_at: new Date(snapshot.endedAt).toISOString(),
    active_seconds: Math.round(snapshot.activeMs / 1000),
    idle_seconds: Math.round(snapshot.idleMs / 1000),
    hidden_seconds: Math.round(snapshot.hiddenMs / 1000),
    action_taken: actionTaken,
    ...(extra || {}),
  };
}

function newSessionId() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch { /* fall through */ }
  return `pv-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

import * as React from 'react';
import { queuePanelSession, flushQueueKeepalive, maybeLogAppOpen } from './usage-writer.js';
import { getUsageContext, usageContextKey, usageBuildId, currentDeviceClass, usageDeviceId, heapMb } from './usage-context.js';

// ── React hook ────────────────────────────────────────────────────────────────────────────────
// Call with the id of whatever is currently showing. Pass `null`/`''`/falsy for "nothing is
// open right now" — the hook is a no-op until given a real id, and flushes+tears down the
// instant the id changes or the caller unmounts.
//
// `writeFn` is injectable (defaults to the real writePanelSession from lib/supabase.js) purely
// so this hook is testable without a network layer — tests pass a spy and assert on its calls.
//
// Returns `markAction()` — call it from within the panel when the user takes whatever that
// panel's own single primary action is (a drill-down click, an approve/commit button, etc.).
// Calling it at all flips this session's `action_taken` from `null` (not tracked) to a real
// boolean; never calling it leaves `action_taken` honestly `null`, not a silent `false`. Most
// panels never call it — that's expected, see memory/project-access-log.md for which of the
// small, deliberately-scoped set of panels wire it in this pass.
export function usePanelViewSession(panelId, { enabled = true, writeFn = queuePanelSession } = {}) {
  const writeRef = React.useRef(writeFn);
  writeRef.current = writeFn;
  const actionTakenRef = React.useRef(null);
  // Read at render so a role / View-as / scope change restarts the session with the new tags.
  const ctxKey = usageContextKey();

  const markAction = React.useCallback(() => {
    actionTakenRef.current = true;
  }, []);

  React.useEffect(() => {
    if (!enabled || !panelId || typeof document === 'undefined') return undefined;

    const ctx = getUsageContext();
    const tags = {
      role: ctx.role || null, view_as_role: ctx.viewAsRole || null, is_dev_or_test: !!ctx.isDevOrTest,
      scope_level: ctx.scopeLevel || null, store_count: Number.isFinite(ctx.storeCount) ? ctx.storeCount : null,
      device_class: currentDeviceClass(), build_id: usageBuildId(), device_id: usageDeviceId(),
    };

    let cur = null;       // the live session: { tracker, id, heapPeak }
    let hiddenAt = null;  // when the page last went hidden (for the 30 min cap)
    let capTimer = null;

    const startSession = (t) => {
      cur = { tracker: createPanelSessionTracker({ now: t }), id: newSessionId(), heapPeak: heapMb() };
      actionTakenRef.current = null;
      if (document.hidden) cur.tracker.setHidden(true, t);
    };
    const rowFor = (t, final) => snapshotToRow({
      id: cur.id, panelId, snapshot: cur.tracker.snapshot(t), actionTaken: actionTakenRef.current,
      extra: {
        ...tags, heap_peak_mb: cur.heapPeak, ended_cleanly: !!final,
        last_seen: new Date(t).toISOString(), last_state: final ? 'ended' : (document.hidden ? 'hidden' : 'visible'),
      },
    });
    const write = (row) => {
      const fn = writeRef.current;
      if (!fn) return;
      try { Promise.resolve(fn(row)).catch(() => {}); } catch { /* best-effort, never throw into the panel */ }
    };
    const endSession = (t) => {
      if (!cur) return;
      write(rowFor(t, true));
      cur = null;
    };
    const sampleHeap = () => {
      const m = heapMb();
      if (cur && m != null && (cur.heapPeak == null || m > cur.heapPeak)) cur.heapPeak = m;
    };

    startSession(Date.now());

    let lastActivityNote = 0;
    const onActivity = () => {
      if (!cur) return;
      const t = Date.now();
      if (t - lastActivityNote < ACTIVITY_THROTTLE_MS) return;
      lastActivityNote = t;
      cur.tracker.recordActivity(t);
    };
    const onVisibility = () => {
      const t = Date.now();
      if (document.hidden) {
        hiddenAt = t;
        if (cur) { cur.tracker.setHidden(true, t); sampleHeap(); write(rowFor(t, false)); }
        clearTimeout(capTimer);
        capTimer = setTimeout(() => { endSession(hiddenAt + HIDDEN_CAP_MS); }, HIDDEN_CAP_MS);
      } else {
        clearTimeout(capTimer);
        if (cur && hiddenAt != null && t - hiddenAt >= HIDDEN_CAP_MS) endSession(hiddenAt + HIDDEN_CAP_MS);
        hiddenAt = null;
        if (!cur) startSession(t); else cur.tracker.setHidden(false, t);
        maybeLogAppOpen().catch(() => {}); // a tab left open across 4am counts the new business day
      }
    };
    const onPageHide = () => {
      if (cur) { sampleHeap(); endSession(Date.now()); }
      flushQueueKeepalive();
    };
    const onPageShow = (e) => {
      // Restored from the back/forward cache: the session we ended on pagehide is over, begin a new one.
      if (e && e.persisted && !cur && !document.hidden) startSession(Date.now());
    };
    const ACTIVITY_EVENTS = ['mousemove', 'keydown', 'scroll', 'touchstart', 'click'];
    ACTIVITY_EVENTS.forEach(ev => document.addEventListener(ev, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    if (document.hidden) onVisibility();

    // Local classification ticks every HEARTBEAT_MS (no network); the visible-time flush below is the
    // ~30 s last_seen heartbeat. Both are timers, never per render, and neither runs while hidden.
    const heartbeat = setInterval(() => { if (cur && !document.hidden) { cur.tracker.tick(Date.now()); sampleHeap(); } }, HEARTBEAT_MS);
    const flushTimer = setInterval(() => { if (cur && !document.hidden) write(rowFor(Date.now(), false)); }, FLUSH_INTERVAL_MS);

    return () => {
      ACTIVITY_EVENTS.forEach(ev => document.removeEventListener(ev, onActivity));
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      clearInterval(heartbeat);
      clearInterval(flushTimer);
      clearTimeout(capTimer);
      sampleHeap();
      endSession(Date.now());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelId, enabled, ctxKey]);

  return markAction;
}
