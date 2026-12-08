# Finding: first real Bulk Import attempt lost 40 reviewed rows to a mid-session logout (2026-12-08)

## The report
Owner's first real Bulk Import attempt (Admin > Users > 📥 Bulk Import, Step 2 review table,
~40 CSV rows reviewed) ended with the app logging him out when he clicked "Stage All" — nothing
was saved, and the entire reviewed table was gone.

## What was verified (measure-it rule — real DB reads, not reasoning)
- **The logout was real and NOT a one-off.** `app_access_log` shows the owner's account
  (`c71d28f2-a210-42b3-8dfd-c872045010d5`) recording genuine `login` events (which only fire on a
  real `SIGNED_IN` auth event, never `INITIAL_SESSION`/`TOKEN_REFRESHED` — see AuthGate.js) roughly
  every 5-15 minutes between 18:59 and 20:24 UTC that evening. This was happening throughout the
  whole testing session, not just at the Bulk Import click — that click was simply the most
  expensive occurrence because 40 rows of review work were sitting in memory at the time.
- **Ruled out the app's own explicit re-auth gate (`AuthGate.js`'s `resolveSessionSecurityGate`,
  v5.986, shipped the same day).** It has exactly two triggers, both checked against live data:
  - `profiles.force_relogin_at` for the owner's own profile is `null`, and the audit log has
    **zero** `admin.force_relogin` or `profile.force_relogin_cleared` entries ever — so the
    one-shot admin flag was never set and never fired.
  - `panel_access_overrides` currently holds 132 rows, but **every one** is `scope_type:'user'`
    scoped to `caab02f4-90f0-4bf3-b1f9-93fc7d7288fb` (the owner's own preview test account from
    2026-12-06) — none target the owner's real account or any role. So the Time-Off-only lockdown
    gate cannot have misfired for him either.
  - Conclusion: the session-security gate code is not the mechanism, at least not via either of
    its two documented triggers, as the DB stood when checked.
- **Ruled out the multi-tab Supabase refresh-token race** (the next most likely mechanism given
  `persistSession:true`/`autoRefreshToken:true` with no tab-coordination) — owner confirmed only
  one tab/window was open.
- **Crash telemetry could not help diagnose this specific incident.** `supabase/schema-client-
  error-reports-2026-12-08.sql` (the migration that adds `view`/`build_id`/`kind`/`last_user_id`/
  `last_user_email` to `runtime_error_reports` and the `report_client_error()` RPC the new global
  `window error`/`unhandledrejection` handlers call) had been **written but never run live** — its
  own header said so honestly. Confirmed directly: `report_client_error` did not exist in
  `pg_proc` before this session ran it. Until it ran, EVERY client-side error report (both the old
  ErrorBoundary path and the new window-level handlers) was silently no-op'ing. **Fixed in this
  session** — ran the migration live via the Management API (standing schema/DDL authorization,
  live attended session, CLAUDE.md Dev Rules). Confirmed: `report_client_error` now exists,
  `runtime_error_reports` now has the `view`/`build_id`/`last_user_email` columns. If this logout
  recurs, there is now a real chance of a stack trace with who/where/which-build instead of
  nothing.

## Root cause of the LOGOUT itself: still open
Everything the app's own code could explain this with has been checked and ruled out against live
data. The remaining candidates (not confirmed, not disproven):
- Plain Supabase access-token expiry with a silent `autoRefreshToken` failure (network blip,
  clock skew) — would self-heal on manual re-login, matches the symptom, no DB trace either way.
- A `lazyPanel()` dead-chunk reload (`src/app/App.js`'s `lazyPanel()`, line ~99-104) if the tab had
  been open since before a Vercel deploy landed mid-session and then navigated into a panel whose
  chunk hash changed — plausible timing-wise (this same session merged PR #2266/#2267, deploying
  v6.004, in the hour before the report), but `bulk-import.js`/`time-off.js` were already loaded
  statically into the already-open tab, and Stage All itself does no dynamic import, so this
  doesn't cleanly explain a crash on that exact click.
- Something not yet identified. **Next time this happens:** check `runtime_error_reports` first
  (now actually live) filtered to `last_user_email`/`last_seen_at` around the report time, and
  check `app_access_log` the same way this finding did.

## What was fixed regardless (the "did not save" half)
`src/views/bulk-import.js`'s `BulkImportTool` Step 2 review table was pure in-memory React state
with **zero** persistence until a working "Stage All" — any reload or re-auth, for any reason,
wiped it. Added a `localStorage` draft (`mf_bulk_import_draft_v1`) that:
- Saves `{csvText, duplicateEmails, rows}` on every edit while `parsed` is true.
- Restores synchronously on mount (no flash of an empty Step 1) with a dismissible "Restored your
  in-progress review — nothing was lost" banner.
- Clears only on explicit "Start over".

This does not fix whatever caused the logout — it makes the logout (whatever its cause) no longer
cost 40 rows of re-entered data. Tests: `src/__tests__/dispatch-bulk-onboarding-import-2026-12-08.
test.js`'s new `crash-survival draft` describe block (3 tests, passing).

## Shipped
v6.005. Build clean, full suite green (10208/10208).
