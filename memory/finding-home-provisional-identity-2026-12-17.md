# Provisional identity paint -- 2026-12-17 (Osei; Fletcher: "unless there is some compelling reason, I think this might actually be a good idea")

## How it works
- Stamp (`mf_home_cache_v2`, device level) now also records role, accessible_locs, is_developer, timeOffOnly and the confirmed panel_access_overrides, written at the settle point.
- AuthGate, at mount, reads the stored Supabase session LOCALLY (`sb-*-auth-token`, no network). If its user id == stamp.userId, stamp < 36 h, role present, not timeOffOnly, not cleared by claimHomeCache, it begins a provisional session and renders `children` (App) instead of the outline while `loading`.
- App seeds userRole / accessibleLocs / isDeveloper / userId / panelAccessOverrides / identityResolved from it, lands on the remembered role's front door, and paints from the restored cached ds (the PR #2561 cached-first path). Live loads start exactly as before (they run under the REAL session's RLS, never a role the UI assumed); App waits (bounded 8 s) for AuthGate's handoff instead of re-reading profile + overrides.
- Reconcile: AuthGate's own profile + overrides read (which was always the gate) is compared with the stamp: role, scope, restriction (timeOffOnly), disabled/merged, force_relogin, developer flag. Agreement lifts the write guard. ANY difference clears the stamp and reloads (no stamp -> outline -> normal path under the real identity); merged / re-auth keep their existing blocked / login screens. No session at all -> provisional dropped, login. A watchdog (20 s) clears the stamp and reloads if the server read never answers; it never lifts the guard.
- Guard (guardrail 2): REUSES lib/preview-guard.js (now on main with View as): a second module flag `setProvisionalMode` beside `previewing` on the same wrapped client / `blockedByPreview` choke point -- own flag so the two can never switch each other off. (My first cut was a separate twin file; dropped after View-as merged, it also cost ~1 KB of the eager budget.) Known limits: writes a startup stage attempts before confirmation are refused, not queued; the blocked toast text is the preview one.
- Guardrail 4: Time-Off-only stamps never provisional. force_relogin: the stamp cannot know a later admin request, so it is caught by reconcile before the guard lifts (and AuthGate's existing gate still signs the user out).

## Measured (GM test login, real RLS, production build via `vite preview` on 127.0.0.1 so AuthGate is active, second open in the same browser context)
| | base (#2561 tip) first figure | this branch first figure | label |
| normal link | 1.49 / 1.56 s | 1.34 / 1.37 s | none seen (window ~0) |
| +600 ms per request | 2.63 / 2.49 s | 1.39 / 1.34 s | 1.52 / 1.43 s; live 2.79 / 2.85 s |
Target (under 2 s, second open): MET in this harness on a production build at both link speeds. The dev server was far slower (2.2 s / 2.4-3.0 s) because it serves ~hundreds of unbundled modules -- not representative.
Not measured: Fletcher's phone, an admin login (no session minted for a real account), the cold-OPFS case.
Budget: eager gzip 849.2 KB of 850 (headroom 0.8 KB) -- the next eager addition needs a lazy split first.

## 2026-12-18 merge with main (6.254)
Stacked on #2561 (6.253). Conflicts: imports, and preview-guard's write check, which main changed for usage telemetry (`PREVIEW_TELEMETRY_TABLES` stay writable during View as). Resolution: a provisional (unconfirmed) paint blocks EVERY write including telemetry, silently for telemetry (nothing may be recorded under an identity the server has not confirmed), with the usual toast for real writes (dispatch-provisional-telemetry-2026-12-18). A provisional session starts only from a stored session, i.e. INITIAL_SESSION, which `isRealLogin` already treats as not a login; SIGNED_IN logging and role gating are untouched. Changelog renumbered 6.230 -> 6.254.
