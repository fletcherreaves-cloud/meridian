# S9: Time Off-only users read only Time Off data (draft, 2026-12-19)

Owner ruling (via The Pass): "Time Off-only users only read what's gated to them in Time Off." Until now that was a UI boundary.

## Read-only inventory (live policies via the Management API, `read_only`; nothing written)
Method: all 758 live `pg_policies` + the functions they call + 221 table definitions were copied into PGlite (kept OUT of the repo; see "Regenerating the test fixture"), one tenant row, one other-tenant row and per-person "own" rows seeded in every table, then `select count(*)` run as `authenticated` with a real `request.jwt.claims` for a Time Off-only person of each role (manager, gm, sm_am_dm, om, area_supervisor, do, vp, each with one store). A table counts as readable when its rows for that person's tenant/store/own come back.

- 221 tables (+4 security_invoker views that inherit the base policies, +1 matview with no `authenticated` grant). Every table has RLS enabled.

### What Time Off needs (no policy added): 32 tables
time_off_* (16): account_status, admins, announcement_reads, announcements, approval_routing, approval_steps, audit_log, balance_change_requests, balances, benefit_tiers, blackout_dates, exception_dismissals, policies, request_drafts, requests, temp_coverage.
Identity/shell: profiles, panel_access_overrides, user_settings, push_subscriptions, staff_assignments, org_email_directory, tenants, tenant_stores, feature_requests.
Usage/logging/help: app_access_log, app_panel_sessions, runtime_error_reports, app_announcements, app_changelog, meridian_release_notes, qsrsoft_kb.
Basis: tables the lean shell's ~30 requests hit (Osei's S1 note: profiles x5, panel_access_overrides x2, org_config x2, app_notifications x2, lifelenz_employee_roster x2, time_off_*, staff_assignments, org_email_directory) plus every table `time-off.js` and AuthGate reach through `lib/supabase.js`.

### Narrower rule (policy per table)
- app_notifications: Time Off rows (type `time_off*`) and rows addressed to the person; not the ops alerts.
- org_config: keys `org_roles`, `org_roles_preset_snapshot`, `globally_disabled_panels` only (the table also holds `locked_projections` ~0.9 MB, app_settings, review_templates).
- Role-gated people tables the Time Off admin tools read: lifelenz_employee_roster, lifelenz_employee_contact, lifelenz_roster_status_changes, qsr_employee_pay_period_history, qsr_geid_link, pending_invites: only a Time Off admin.

### Everything else: 181 tables get `not is_timeoff_only_user()`.

## Fix
`supabase/DRAFT-NOT-RUN-schema-timeoff-only-data-scope-2026-12-19.sql` (rollback alongside). Helper `is_timeoff_only_user()` keyed on the `__timeoff_only__` sentinel (v6.257, #2601; admin/owner never), plus one RESTRICTIVE SELECT policy per table (AND-ed with existing permissive ones, so no widening; `(select ...)` wrapped for a once-per-statement initPlan), plus storage.objects. No existing policy is edited.

## Ordering
- Depends on the sentinel row existing for a person (#2601 writes it; existing locked accounts need it back-filled: until then they keep today's read access). Safe to apply before #2601 merges: with no sentinel rows it changes nothing.
- Briggs's `schema-timeoff-write-authority-2026-12-19.sql` (#2599, now applied live; the proof was re-run against the live policies after it) edits only time_off_requests/time_off_balances policies, triggers and helpers; this file touches no `time_off_*` object. Either order, or together. Test pins it.
- App changes: none required.

## Not covered (follow-ups)
- Writes: operational INSERT/UPDATE/DELETE stay governed by their own role policies (this is the read ruling).
- SECURITY DEFINER RPCs executable by authenticated that return data carry their own role checks and are not changed here.

## Regenerating the test fixture (not committed)
The test `dispatch-timeoff-only-data-scope-2026-12-19.test.js` runs when `TIMEOFF_SCOPE_FIXTURE` points at a PGlite fixture and skips cleanly otherwise. Build it from READ-ONLY Management API queries (`POST /v1/projects/<ref>/database/query` with `read_only: true`), never a write:
1. tables/columns: `select c.relname, a.attname, format_type(a.atttypid,a.atttypmod) from pg_attribute a join pg_class c ... where nspname='public' and relkind='r' and attnum>0 and not attisdropped`;
2. policies: `select tablename, policyname, permissive, roles, cmd, qual, with_check from pg_policies where schemaname in ('public','storage')`;
3. functions the policies call: `select pg_get_functiondef(p.oid) from pg_proc p ... where proname in (...)` (get_my_role, my_locs, current_tenant_id, is_time_off_admin, is_active_time_off_approver, is_time_off_balance_approver, is_time_off_super_admin, is_my_developer, is_my_active_developer, can_edit_official_targets, person_oversees_loc, review_role_to_ladder, reviews_write_allowed, role_level);
4. emit `create table` (all columns nullable), `enable row level security`, grants, the policies verbatim, and stubs for `auth.uid()`, `auth.role()` and the three roles; add a `storage.objects` stub with its policies.
The first test in the file asserts the table and policy counts, so a stale fixture fails loudly.
