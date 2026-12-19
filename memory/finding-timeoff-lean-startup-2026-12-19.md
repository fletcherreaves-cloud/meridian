# S1: Time-Off-only lean startup (v6.261, 2026-12-19)

Problem (Time Off readiness audit S1): a Time-Off-only login rendered MinimalTimeOffShell but App.js still ran the whole operational startup behind it (T1/T2/T3, OPFS snapshot restore, lazy fills,
email/PDF ingest, storage fetches): hundreds of requests, tens of MB, ~170 MB heap.

## How it is gated (at the source, no new request)
- `AuthGate.resolveSessionSecurityGate` already reads the profile + panel_access_overrides before <App/> mounts and evaluates `isRestrictedToTimeOffOnly(sees)` (the SAME predicate App uses for
  MinimalTimeOffShell).  It now records that answer in `lib/lean-startup.js` (`setLeanTimeOffStartup(userId, bool)`, reset to false at the start of every evaluation).
- `App()` reads it once on first render (`LEAN`).  When true: the full mount effect (T1/T2/T3, ingest, storage), the lazy-fill/peaks effect, the snapshot seed + restore effect, `refreshDar`,
  the weather auto-fetch, the swing-ack setting and the release-notes read all return immediately.  A small lean effect runs instead: `setSupabaseClient`, the two org-config syncs `seesPanel`
  depends on (org roles, globally disabled panels), identity, and it resolves the usage gate at once (no Home to settle) so usage logging starts immediately.
- Identity (getUser -> profile -> overrides) moved out of the big effect into `resolveIdentityFromSession(lean)` unchanged; the lean call skips the two owner-grant reads.
- Independent of Priya's `__timeoff_only__` sentinel (#2601): the flag follows whatever `isRestrictedToTimeOffOnly` returns, so it works with or without that override row.
- If AuthGate's answer were stale the worst case is the old behaviour (full App mounts and picks the shell itself).

## Measured (prod build, iPhone profile, throwaway sm_am_dm with a complete lockdown, 3 runs each, medians)
base 6.255: 345 requests / 70.8 MB / heap peak 170 MB / first Time Off 1.8 s (second open 258 req, 5.5 MB, 31 MB heap).
fix: 30 requests / 0.13 MB / heap peak 10.4 MB / first Time Off 1.1 s (both opens).  Targets were <=40 requests, <1 MB, <40 MB.
Shell text identical between builds (29 lines: TIME OFF header, bell, Help, avatar, My Time Off / Team Calendar, balances, requests).  Full-user Home text identical on replayed data (860/865 lines).
The harness window is 30-40 s; a 45 s production run by the audit saw 838 requests, so the real before-number is larger.

## Tests
`dispatch-timeoff-lean-app` (real App + recording client: no operational table, no storage, <=40 requests, shell + usage read present; a full user still starts the operational stages),
`dispatch-timeoff-lean-gate` (AuthGate records restricted/not, user-scoped, cleared per evaluation, never for merged/forced-relogin).
Remaining 30 requests (all Time Off or identity): profiles x5, panel_access_overrides x2, org_config x2, app_notifications x2, lifelenz_employee_roster x2, time_off_* tables, staff_assignments, org_email_directory.
