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
