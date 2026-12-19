// @ts-nocheck
// ── Usage-logging context (Phase 0, 2026-12-17) ───────────────────────────────────────────────
// The tags every usage row carries: role at the time, View-as role, developer/test flag, scope
// level + store count, device class, build id, and an anonymous per-browser device id (used ONLY
// to link a session to the next one on the same device for the probable-crash view).
// Deliberately tiny and dependency-free so it adds nothing meaningful to the eager bundle:
// App.js pushes the current values in with setUsageContext(); the writers read them with
// getUsageContext(). No keystrokes, on-screen values, IP or location are ever captured here.
/* global __MERIDIAN_BUILD_ID__ */

let _ctx = { role: null, viewAsRole: null, isDevOrTest: false, scopeLevel: null, storeCount: null };

export function setUsageContext(next) {
  _ctx = { ..._ctx, ...(next || {}) };
}
export function getUsageContext() {
  return _ctx;
}
// Stable string so a hook can restart its session when any tag changes (e.g. View-as on/off).
export function usageContextKey(c = _ctx) {
  return [c.role, c.viewAsRole, c.isDevOrTest ? 1 : 0, c.scopeLevel, c.storeCount].join('|');
}

export function usageBuildId() {
  try { return typeof __MERIDIAN_BUILD_ID__ !== 'undefined' ? __MERIDIAN_BUILD_ID__ : 'dev'; } catch { return 'dev'; }
}

// phone | tablet | desktop, from viewport width plus coarse-pointer (touch) — never a fingerprint.
export function classifyDevice(width, coarse) {
  const w = Number(width) || 0;
  if (w && w < 700) return 'phone';
  if (coarse && w < 1100) return 'tablet';
  if (w && w < 820) return 'tablet';
  return 'desktop';
}
export function currentDeviceClass() {
  try {
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;
    return classifyDevice(window.innerWidth, coarse);
  } catch { return null; }
}

// Random, anonymous, per-browser id. localStorage may be blocked; fall back to a per-load id.
let _deviceId = null;
export function usageDeviceId() {
  if (_deviceId) return _deviceId;
  try {
    let v = localStorage.getItem('mf_usage_device_v1');
    if (!v) {
      v = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `d-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem('mf_usage_device_v1', v);
    }
    _deviceId = v;
  } catch {
    _deviceId = `d-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  return _deviceId;
}

// Peak JS heap in MB where the browser exposes it (Chromium); null on Safari/Firefox.
export function heapMb() {
  try {
    const m = typeof performance !== 'undefined' && performance.memory;
    return m && m.usedJSHeapSize ? Math.round(m.usedJSHeapSize / 1048576) : null;
  } catch { return null; }
}

// Whether a usage row should count as real usage by default (reports exclude the rest).
export function isRealUsageRow(row) {
  return !!row && !row.is_dev_or_test && !row.view_as_role;
}

// Which surface the one session hook should be recording right now. Priority: the Time Off-only
// shell (its own early-return render, which used to record nothing) > an open modal panel > the
// route panel > the top-level view. Pure so a test can pin each branch.
export function usageSurfaceFor({ timeOffOnly, sageOpen, dataManager, kb, gmBrief, whyEngine, routePanel, view }) {
  if (timeOffOnly) return 'time-off';
  if (sageOpen) return 'sage';
  if (dataManager) return 'data-manager';
  if (kb) return 'kb';
  if (gmBrief) return 'gm-brief';
  if (whyEngine) return 'why-engine';
  if (routePanel) return routePanel;
  return `view:${view || 'command'}`;
}
