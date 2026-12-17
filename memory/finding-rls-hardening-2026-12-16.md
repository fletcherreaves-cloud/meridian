# RLS / data-access hardening, 2026-12-16 (owner list, kept OFF The Pass by owner request)

Measured first, through real RLS (anon key + a signed-in user's JWT; never service role for the assertions): the GM test login (Maria Chen, store 3708)
could read a review at store 20475 and every profile row including the admin's `timeoff_pin_hash`. Harness: scratchpad `h.mjs` (admin generate_link ->
verify -> access token; no password changed on the test accounts). Probes use canary rows (reviews, dar_rows, cash_sheet_daily) written with the service role and removed.

| # | Item | State |
|---|---|---|
| 1 | reviews: drop permissive tenant_select/update/delete (and tenant_insert, same hole) | APPLIED, API-verified GM + OM: outside-store read/update/delete/insert blocked, own-store read intact |
| 2 | profiles read rule + revoke PIN columns | PENDING code (admin.js `select('*')` would 42501); see schema-rls-hardening-d |
| 3 | restrictive my_locs() scope on 39 tables | APPLIED 39/39 (null-loc tolerant on tasks, app_notifications, time_off_blackout_dates, time_off_approval_routing); API-verified where both own and other-store rows exist |
| 4 | cash_sheet_daily + dar_rows: only import job + admin/owner write | APPLIED, API-verified: GM/OM update/delete/insert blocked (the old permissive ALL `<t>_tenant_loc_scope` also granted writes, so it was replaced with an admin/owner write policy). Non-admin manual DAR upload from Data Manager now fails by design |
| 5 | my_locs() null/empty -> no stores below admin/owner | APPLIED (no live profile affected). No-role signups PENDING code (role NOT NULL today). Open sign-up is ON (`disable_signup=false`); turning it off needs the invite flow to pre-create auth users server-side |
| 6 | advisor | search_path on 24 functions APPLIED; HIBP leaked-password protection ON; OTP expiry 604800 -> 3000 s; pg_net NOT moved (not relocatable, 28 owned objects, 3 live cron heartbeats use net.http_post); the 29th SECURITY DEFINER function is `is_my_active_developer()` (created 2026-12-16 for app_changelog RLS; returns only the caller's own developer flag) |

Notes: `count=exact` on qsr_product_mix/qsr_daily_activity for a restricted user takes 4-8 s (per-row current_tenant_id() in the old tenant policy); plain reads are ~100 ms.
`reviews_write_allowed()` no longer treats NULL accessible_locs as all stores for non-admin roles.

## Migration D APPLIED LIVE (2026-12-16, owner approved the Supabase prompt) -- items 2 and 5 now PASS

Applied as migration `rls_hardening_d_profiles_pin_signup_role_2026_12_16` (the exact SQL of `supabase/schema-rls-hardening-d-2026-12-16.sql`), after the code half (v6.172) was live on production.
Measured through real RLS (anon key + signed-in test-user JWTs minted by admin `generate_link`; service role only for setup and cleanup):

- Maria Chen (GM, store 3708) and Priya Nandy (OM, store 3708): `profiles` returns exactly 3 rows each (Maria, Priya, the area supervisor who shares store 3708) -- down from all 6.
- `select=timeoff_pin_hash` and `select=*` from both logins: HTTP 403, code 42501. An explicit column list (the one the app uses) still reads: 206.
- Uninvited sign-up probe (throwaway auth user created through the admin API, deleted afterwards, profile gone): `role` NULL, `tenant_id` NULL, `accessible_locs` `{__none__}`.
- Regression: `verify_a` (reviews, cash_sheet_daily, dar_rows) ALL PASS; `verify_c` (PIN functions, `my_locs`, `get_my_role`, store settings) unchanged.
- No `from('profiles').select('*')` remains anywhere in `src/` on main.
- Not tested: the admin Users tab with a real admin session (it uses the explicit column list, which the restricted logins prove works); a future column added to `public.profiles` is NOT readable by `authenticated` until granted explicitly.

## Official targets: one designated editor, assigned by an admin (APPLIED LIVE 2026-12-16, card req-1797474900010 DB side item 1)

Owner decision, verbatim: "I write them and propose to operators monthly/yearly and make changes only on their explicit request ... If future orgs onboard, this would need to be setup for admin with ability to designate someone in charge. You do not need multiple hands with ability to change this whenever."
So no role writes targets by itself -- not owner, not admin. SQL: `supabase/schema-targets-editor-rls-2026-12-16.sql`.
- `can_edit_official_targets()` (security definer, search_path pinned): an active `panel_owner_grants` row with `panel_id='official-targets'` for `auth.uid()` in the caller's tenant.
- RESTRICTIVE insert/update/delete policies on `monthly_targets` and `yearly_targets` using it. Reads unchanged. Service-role import scripts bypass RLS and are unaffected.
- RESTRICTIVE insert/update on `panel_owner_grants`: rows in zone 'official-targets' only by role `admin`. (No delete policy exists on that table; revoking is an update of `revoked_at`.)
- Seed: the owner's account is the one designated editor for tenant 1.
- Companion items already live: `monthly_targets.source` + `stamp_target_write()` trigger (`schema-targets-source-audit-2026-12-16.sql`, item 2). Item 3 (target_overrides year/month) ships with card 11.

Measured through real RLS (anon key + signed-in JWTs from `sec/h.mjs`; the two test accounts temporarily set to role `do` (Maria) and `vp` (Priya), restored to gm/om after; canary rows in year 2099, loc 3708, removed after):

| probe | before | after |
|---|---|---|
| DO update / insert / delete monthly, update yearly | 200 rows=1 / 201 / 200 rows=1 / 200 rows=1 (all succeeded) | 200 rows=0 / 403 42501 / 200 rows=0 / 200 rows=0 |
| VP update yearly | 200 rows=1 | 200 rows=0 |
| VP self-assigns zone 'official-targets' | 201 (succeeded -- the hole) | 403 42501 |
| DO / VP read monthly 2026 | 206 | 206 (unchanged) |
| VP holding a grant: update monthly + yearly | -- | 200 rows=1 each |
| VP holding a grant assigns someone else | -- | 403 42501 |
| admin without a grant: update monthly | -- | 200 rows=0 |
| admin assigns (self) | -- | 201, then update 200 rows=1; trigger stamped updated_by = that user |

App side: PR #2511 (claude/targets-edit-gate) mirrors this -- gate = active grant only, assign tab admin-only. Until it merges, a non-designated user who clicks Apply or uploads sees the save fail (RLS), rather than the button being hidden.

## 2026-12-17 — org_config write lockdown (owner: "yes" to locking app-wide settings to admin/owner)

Found while applying the gap-target-rules policy: `org_config`'s "config: admin/supervisor write" let **area_supervisor write
every key**, including `org_roles` (role permissions) and `globally_disabled_panels`, so an AS could grant themselves more
access. "config: tenant write" allowed admin plus a legacy `supervisor` value no profile holds. Owner could write nothing.

Applied live (`supabase/schema-org-config-write-lockdown-2026-12-17.sql`; old policies backed up to the session scratchpad first):
- admin, owner -> any key in their tenant.
- area_supervisor -> only `custom_location_groups` (saved location groups) and `eom_manual_<year>_<month>` (Inventory Control >
  Supervisor Rollup). These are the only two keys an AS-reachable screen writes (grep of every org_config write path).
- `gap_target_rules` keeps its own policy (admin/owner or official-targets editor). Reads unchanged.

Measured in rolled-back transactions with real identities (no profile role changed; nothing left behind):
- AS (a real area_supervisor profile): insert new key -> 42501; update `org_roles` -> 0 rows; delete
  `globally_disabled_panels` -> 0 rows; insert `eom_manual_2099_1` -> 1 row.
- GM (Maria Chen test login): insert `eom_manual_2099_2` -> 42501; still reads `org_roles`.
- Fletcher (role admin): update `org_roles` -> 1 row.
Not measured with an actual `owner` profile (none tested); the policy names it explicitly.

## 2026-12-17 -- per-row function calls in RLS (Home load, card req-1797517740001; Osei)
Full measurements: memory/finding-home-load-root-cause-2026-12-17.md. Summary, measured through real RLS (authenticated role, owner and GM test login, EXPLAIN ANALYZE):
- Every policy that calls current_tenant_id() / get_my_role() / auth.uid() bare re-runs it per row. Owner: qsr_onhand freshness probe 875 ms (Seq Scan 49,828 rows), qsr_security_events 1.3-6.0 s, audit_rows offset-29000 page 1.47 s; GM 120 / 2,789 / 719 ms. Wrapped predicate (same table, no index): owner 21 ms, GM 29 ms.
- Policy count measured today: current_tenant_id 617 uses on 148 tables (the 361 figure counts policies, not clauses; 445 USING clauses + WITH CHECKs change in a dry run).
- Redundancy (item 2): on qsr_onhand-style tables, permissive tenant_select (A) OR <t>_tenant_loc_scope (A AND B) = A, and the restrictive <t>_loc_scope (B) still applies, so the effective rule is A AND B either way; the planner already folds it to one tenant test, so dropping a policy buys no speed beyond the wrap. NOT dropped (blast radius; tenant_select is SELECT-only, the loc_scope is ALL). Gap noticed: qsr_security_events has no my_locs() restrictive scope.
- Files for the owner to apply: supabase/schema-rls-wrap-functions-2026-12-17.sql, supabase/schema-home-load-indexes-2026-12-17.sql; per-table row-count check: supabase/verify-rls-row-counts-2026-12-17.sql (run before and after per login). NOT applied by Osei; after-numbers for the DB side still to be recorded here by whoever applies them.

### Applied live 2026-12-17 15:26 UTC (Mise) -- after-numbers
- Rollback copy first: all 735 public policies (`pg_policies` text) saved to `memory/backup-rls-policies-before-wrap-2026-12-17.json`.
- Ran `supabase/schema-rls-wrap-functions-2026-12-17.sql` via the Management API. Verification query: 0 unwrapped calls left; policy count still 735.
- Store scoping unchanged, measured through real RLS (authenticated role + each login's JWT claims, rolled-back transactions, `count(*)` on every RLS table, 217 tables x 3 logins, before and after):
  - GM test login (Maria Chen): 0 of 217 tables differ.
  - OM test login (Priya Nandy): 0 of 217 tables differ.
  - Owner/admin (Fletcher): 2 differ, `app_access_log` 1088 -> 1089 and `app_panel_sessions` 353 -> 355, both rows written at 15:22 UTC during the counting window (live app use), not a policy effect.
- Then the four `CREATE INDEX CONCURRENTLY` from `supabase/schema-home-load-indexes-2026-12-17.sql`, one at a time (0.3-1.1 s each), all `indisvalid = true`. The optional `ltrim(loc,'0')` indexes were NOT created; nothing measured needs them.
- Freshness probes, EXPLAIN ANALYZE as each login (before = Osei's numbers this morning):

| probe | admin before -> after | GM before -> after |
|---|---|---|
| qsr_onhand latest updated_at | 875 -> 2 ms | 120 -> 13 ms |
| qsr_inventory_summary | 583 -> 2 ms | 86 -> 11 ms |
| qsr_variance_stat | 803 -> 2 ms | 102 -> 6 ms |
| qsr_security_events latest event_dt | 1,308-5,988 -> 1 ms | 2,789 -> 2 ms |
| dar_rows 1,000 rows | 705 -> 3 ms | -> 22 ms |

- Home load, GM login, real app on current main (Osei's harness, read-only, 90 s): avg request 425 / 299 ms over two runs (bar: 0.6 s), 0 5xx or aborts, ~180 requests. Admin Home load over HTTP not measured (would mean minting a session for the owner's real account); admin evidence is the EXPLAIN numbers above.
- Still open: `qsr_security_events` has no `my_locs()` restrictive scope (a GM with the reveal flag reads every store's events). Not changed here.

## 2026-12-17 -- qsr_security_events store scope (owner: "as you suggested is fine")
Gap found during the Home-load work: the table's only read policy checked tenant + role (+ the GM identity-reveal flag) and never `my_locs()`.
Applied live 15:5x UTC: `supabase/schema-security-events-loc-scope-2026-12-17.sql`, a restrictive `qsr_security_events_loc_scope` policy, the same shape as every other store table's `<table>_loc_scope`.
Measured through real RLS (authenticated role + each login's JWT claims, rolled-back transactions; GM run with the reveal flag switched on inside the same rolled-back transaction):

| login | before | after |
|---|---|---|
| admin (Fletcher) | 759,600 rows / 28 stores | 759,600 / 28 |
| GM test login (1 store, reveal on) | 759,600 / 28 | 31,591 / 1 |
| area supervisor (3 stores) | 759,600 / 28 | 78,703 / 3 |
| OM test login | 0 (role not in the read policy) | 0 |
