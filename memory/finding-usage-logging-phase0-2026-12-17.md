# Usage logging, Phase 0 (2026-12-17)

Owner (Fletcher) green-lit Phase 0 only. Plan and Mise's input: Pass card req-1797530000001. Phase 1 (events table, Usage screen, ranking) is NOT built.

## Measured before (read-only, Dec 17)
- app_panel_sessions: 360 rows, all the developer account, View-as previews untagged; hidden time 62% of recorded time; sessions up to ~14 h; action_taken null everywhere.
- app_access_log SIGNED_IN re-fires on tab wake: 235 of 863 logins within 2 min of the previous one.
- Only routePanel was tracked; Time Off-only shell, sage, data-manager, kb, gm-brief, why-engine and the command/district/store views recorded nothing.

## What shipped
- Schema (`supabase/schema-usage-logging-phase0.sql`, run live via the Management API): app_panel_sessions + role, view_as_role, is_dev_or_test, scope_level, store_count, device_class, build_id, device_id, heap_peak_mb, ended_cleanly, last_seen, last_state; app_access_log + role, view_as_role, is_dev_or_test, build_id, device_class, business_date, event_type 'app_open', unique (actor_id, business_date) where app_open; profiles.is_test (Maria Chen, Priya Nandy set true); view `app_probable_crashes` (security_invoker). Existing rows backfilled is_dev_or_test=true for developer/test actors (360/360 sessions).
- `src/lib/usage-context.js` (tags, device class, device id, heap, usageSurfaceFor), `src/lib/usage-writer.js` (queue, ONE batched upsert ~2 s after the first queued row, enable gate, keepalive flush on pagehide, app_open once per business day via `businessDate()`).
- `usePanelViewSession`: tags, 30 s visible-time heartbeat (last_seen/last_state), ended_cleanly on pagehide/unmount, heap peak, 30 min hidden cap (HIDDEN_CAP_MS) then a new session on return; restarts when role / View-as / scope tags change.
- App.js: one `usePanelViewSession(usageSurface)` placed BEFORE the Time Off-only early return; nothing starts until `homeSettledGateRef` resolves (60 s fallback for shells that never settle Home).
- AuthGate: `isRealLogin` — SIGNED_IN only counts when the tab did not already hold a session for that user.
- Access Log: real users only by default, visible toggle to include developer / test / View as.

## Two things found while verifying (not in the brief)
1. **Latent RLS bug**: the admin/owner-only SELECT policy also hid a user's OWN session rows from themselves, and UPDATE / upsert need SELECT visibility. A throwaway GM login's first write landed and every later write was refused (42501). Invisible until now because every row was an admin's. Fixed: select policy is `admin/owner OR actor_id = auth.uid()`. Others' rows are still admin/owner only. Re-measured after the change.
2. **preview-guard blocked usage writes during View as** (every write is refused while previewing). The two telemetry tables are now exempt (`PREVIEW_TELEMETRY_TABLES`), otherwise View-as sessions could never be tagged, only dropped, and the blocked-write toast would fire.

## Probable crashes
`select * from app_probable_crashes where not is_dev_or_test` — no clean end, last seen while visible (a tab backgrounded then killed by the OS reads last_state='hidden' and is excluded), and the same device_id opened a new session within 5 minutes. heap_peak_mb is null on Safari.

## Left for Phase 1
events table (screen_load / screen_error / empty_state / key_action / sage_question / nav_search), linking runtime_error_reports to session/role/panel, Usage screen + Monday digest, ranking formula (needs ~4 weeks of data), role weights and SAGE question-text retention (open for Fletcher), retention job (13 months), a view-as-aware "who counts as test" admin control (is_test is set by SQL only), top-level view ids are `view:command` etc. and show as unregistered in the Panels tab.
