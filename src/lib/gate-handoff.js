// @ts-nocheck
// AuthGate -> App handoff (card req-1797517740001 follow-up, 2026-12-17).  AuthGate's session-security check already
// reads this user's profile and panel_access_overrides on every restored session; App then read both AGAIN a moment
// later.  The gate parks what it read here; App takes it once -- for the SAME user, within MAX_AGE_MS, and (overrides)
// only for the same role-id set App would have asked for.  Anything else (other user, too old, role list changed, never
// parked) falls back to App's own read, so a stale or foreign handoff can never be used.
export const GATE_HANDOFF_MAX_AGE_MS = 30000;
let _h = null;
let _waiters = [];
export function parkGateHandoff({ userId, profile, overrides, roleIds, now = Date.now() }) {
  _h = { userId, profile: profile || null, overrides, roleIds: [...(roleIds || [])].sort().join(','), at: now };
  const w = _waiters; _waiters = []; w.forEach(f => f());
}
// Provisional paint mounts App BEFORE AuthGate's reads finish; App waits (bounded) for the handoff instead of re-reading.
export function waitForGateHandoff(timeoutMs = 8000) {
  if (_h) return Promise.resolve();
  return new Promise(res => { const t = setTimeout(res, timeoutMs); _waiters.push(() => { clearTimeout(t); res(); }); });
}
export function takeGateHandoff(userId, roleIds, now = Date.now()) {
  const h = _h; _h = null; // one-shot
  if (!h || h.userId !== userId || now - h.at > GATE_HANDOFF_MAX_AGE_MS) return null;
  return { profile: h.profile, overrides: h.roleIds === [...(roleIds || [])].sort().join(',') ? h.overrides : undefined };
}
