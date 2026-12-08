// @ts-nocheck
/* global __MERIDIAN_BUILD_ID__ */
// Update-available notification (owner ask, 2026-12-08): "not force updates constantly, but
// somehow users have to update from time to time" -- a gentle, dismissible nudge, never an
// auto-reload. This is the PROACTIVE half; App.js's lazyPanel() dead-chunk catch (a throttled
// forced reload when an old tab's dynamic import 404s) stays as the REACTIVE backstop for anyone
// who ignores this long enough to actually hit a dead chunk -- the two are deliberately
// complementary, not a replacement of each other.
//
// Mechanism: __MERIDIAN_BUILD_ID__ (vite.config.ts's `define`) is baked into THIS tab's JS at
// build time -- an already-open tab can never learn a new build exists by inspecting its own
// already-loaded code, so it has to ask the server for something fresh instead. vite.config.ts's
// versionFilePlugin writes the SAME id to dist/version.json, a plain static file never bundled
// into any JS chunk. Polling that file (no-store, so an intermediate cache can't serve a stale
// copy) and comparing it to the baked-in id is how a tab learns a newer build has shipped.
import { useEffect, useRef, useState } from 'react';

const POLL_MS = 12 * 60 * 1000; // ~12 min -- frequent enough to matter, far too infrequent to cost anything

export function currentBuildId() {
  // Falls back to 'dev' outside a vite build (e.g. a plain node test run) -- never throws on a
  // missing define, and a 'dev' tab simply never shows the banner, which is correct: there is no
  // meaningful "stale build" concept in local dev.
  return typeof __MERIDIAN_BUILD_ID__ !== 'undefined' ? __MERIDIAN_BUILD_ID__ : 'dev';
}

async function fetchLatestBuildId() {
  try {
    const res = await fetch('/version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data.buildId === 'string' ? data.buildId : null;
  } catch {
    return null; // offline, or the request itself failed -- never surface this as "update available"
  }
}

// Returns { available, refresh }. `available` flips true once a poll sees a buildId that differs
// from this tab's own -- never auto-reloads; `refresh()` is the explicit user action.
export function useUpdateAvailable() {
  const [latestBuildId, setLatestBuildId] = useState(null);
  const ownBuildId = useRef(currentBuildId());

  useEffect(() => {
    // 'dev' tabs never check -- see currentBuildId's own comment.
    if (ownBuildId.current === 'dev') return;
    let stopped = false;
    const check = async () => {
      const latest = await fetchLatestBuildId();
      if (!stopped && latest && latest !== ownBuildId.current) setLatestBuildId(latest);
    };
    check(); // once on mount -- a tab left open since before this code shipped learns immediately
    const interval = setInterval(check, POLL_MS);
    // Also check when the tab regains focus/visibility -- the moment a user comes back to a
    // backgrounded tab is exactly when a stale-build nudge is most useful and least intrusive.
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { stopped = true; clearInterval(interval); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  // `latestBuildId` (not a plain boolean) so a caller can re-show the banner if dismissed once
  // but a LATER poll detects a second, even-newer build -- dismissing "this" update should never
  // permanently silence the banner for a future one.
  return { available: !!latestBuildId, latestBuildId, refresh: () => window.location.reload() };
}
