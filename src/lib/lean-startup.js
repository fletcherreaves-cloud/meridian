// @ts-nocheck
// Time-Off-only lean startup (2026-12-19, go-live item S1).  AuthGate already reads the signed-in profile and panel_access_overrides before it renders
// <App/> (resolveSessionSecurityGate), and isRestrictedToTimeOffOnly(sees) is the SAME predicate App uses to pick MinimalTimeOffShell.  AuthGate records that
// answer here, App reads it synchronously on its first render and skips every operational data stage (T1/T2/T3, snapshot restore, lazy fills, email/PDF
// ingest, storage fetches).  No new request, no second way of deciding "restricted".  null = not decided (dev bypass, no gate) = the full app, as always.
let _state = null;   // { userId, timeOffOnly }
export function setLeanTimeOffStartup(userId, timeOffOnly) { _state = userId ? { userId, timeOffOnly: !!timeOffOnly } : null; }
export function getLeanTimeOffStartup() { return !!(_state && _state.timeOffOnly); }
export function _resetLeanStartupForTests() { _state = null; }
