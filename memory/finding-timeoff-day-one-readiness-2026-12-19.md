# Time Off day-one readiness: B4 balances, S10 routing, B5 email (2026-12-19)

Read-only measurements, service-role GETs only, nothing written, no email sent, no edge function deployed.
Counts, store numbers and reason codes only (public repo: no names, emails or ids).
Re-run: `node scripts/time-off-staged-grants-dryrun.mjs` and `node scripts/time-off-routing-dryrun.mjs`
(need VITE_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in the environment).

## B4 day-one balances
- 58 unconsumed `pending_invites`; `staged_grant_year`, `staged_loc` both NULL on all 58. Live `time_off_balances`: 9 rows,
  every one year 2026 (4 vacation + 4 pto manual, 1 holiday auto). Zero 2027 rows exist.
- Mechanism: `handle_new_user()` writes the staged amounts as real balance rows at ACCOUNT CREATION (the invite-send, not the
  recipient's first click). Only the invite modal in Users & Balances ever stages a grant, and it stages `YEAR()`, i.e. 2026 today,
  and passes no `roleTable`. The admin quick-invite and Bulk Import never stage one. So a 2027 grant cannot come from the existing
  UI before Jan 1.
- Dry run for 2027 (engine: `computeAutoGrantEntitlement`, tiers from `time_off_benefit_tiers`, role match first):
  30 resolved by job code, 9 resolved by role, 19 unresolved. Balance rows that would be written for the 39 resolved: 115.
  Unresolved reason codes (an invite can carry more than one): NO_STORE 10, AMBIGUOUS_STORE 6, NO_ROSTER_CONTACT_FOR_EMAIL 6.
  Unresolved by role: maintenance 5, office_staff 3, gm 2, people_training 2, it_tech 2, area_supervisor 1, do 1, admin 1,
  owner 1, store_support 1. Warning on 4 resolved invites: STORE_FROM_MULTI_STORE_SCOPE_FIRST (multi-store scope, first store used).
  No invite lacks a job title or hire date; none is not-yet-eligible for 2027. All 27 stores appear among the resolved.
- Why unresolved: `time_off_balances.loc` is NOT NULL and above-store / department roles have no single home store, and a few
  GM/office invites have an email that is not in the LifeLenz contact table.
- Request form: a request with no row for the start date's year was accepted as pending and failed at approval. Fixed in the form
  (v6.257): checks the start-date year, loads next year's balances, shows a red message, disables Submit. DB trigger unchanged.

## S10 approval routing
- `time_off_approval_routing`: 1 row, org-wide default, no store, person or patch rows. `staff_assignments`: 16 rows, all open.
  `time_off_temp_coverage`: 0. `profiles`: 6.
- All 27 active stores resolve to that one org default (1 step each). None empty.
- The default approver is an `area_supervisor` profile whose `accessible_locs` is store 6972 only. For the other 26 stores the
  routed approver cannot decide under RLS (`APPROVER_NO_ACCESS_TO_STORE`); only 6972 is covered.
- Reports-to graph overseer exists for 7 stores (3708, 6972, 11657, 20475, 24471, 31357, 43380) and for none of the other 20
  (5183, 5985, 6178, 6838, 10034, 10422, 10915, 13113, 29760, 32525, 33109, 33222, 33704, 34222, 35064, 35242, 37566, 38609,
  43701, 44689). None of the 7 overseers has a login yet.
- Above-store requesters (5 people in staff_assignments): 2 area supervisors resolve via the graph to an overseer with no login
  (GRAPH_OVERSEER_NO_LOGIN 2); 2 DO and 1 OM fall to the org default.
- Patch rows are not exercised (there are none; the dry run passes an empty patch map).

## B5 notifications
- Deployed send-push v8 (Management API, eszip body) vs repo: `index.ts` identical after TypeScript transpile and whitespace/paren
  normalisation; `push-targets.js` and `scripts/lib/notification-targets.mjs` byte-identical. v8 = repo before this change.
- Every email goes to the hardcoded owner address once per event; the per-user opt-out only decides whether anyone is eligible.
- Change: recipient comes from secrets read per request. See `memory/plan-timeoff-email-recipients-2026-12-19.md`.

## S10 addendum: who can actually decide on Jan 1 (confirmed read-only, live policies read from pg_policies)
- `is_active_time_off_approver(loc, person)` matches only routing rows with a person_id, a loc, or a patch (step_order 1-2) and active
  temp coverage. The org-wide default row (all three NULL) never matches. Confirmed from the live function body.
- `time_off_requests` SELECT and UPDATE policies use the same four-way test (own row, `my_locs()` NULL, store in `my_locs()`,
  `is_active_time_off_approver`), so store/patch/person routing rows grant both see and decide; SELECT does not need widening for the
  requests themselves. `time_off_approval_steps` SELECT/ALL use the same test.
- NOT covered by a routing row: `profiles` "scoped read" and `time_off_balances` "self or overseer read" key on `my_locs()` only. A
  routing-only approver sees the request but not the requester's profile or balance. Fix is either accessible_locs on approvers
  (staged invites already carry them) or a separate, owner-approved RLS widening. Not drafted.
- Day-one deciders per store (roles only; `node scripts/time-off-routing-dryrun.mjs`): today every one of the 27 stores has admin 2 +
  owner 1 (`my_locs()` NULL); stores 3708, 6972, 24471, 43380 add one area_supervisor; 3708 also gm 1 + om 1. The other 22 stores have
  only admin/owner. After every staged invite is sent, every one of the 27 stores is covered by at least one invited gm, area_supervisor or do (plus admin/owner), so RLS-wise a request is decidable. But the request and its only
  notification are still routed to the single org-default approver (area_supervisor scoped to 6972).
- Per-store routing draft: `supabase/DRAFT-NOT-RUN-schema-time-off-routing-per-store-2026-12-19.sql` (ends in ROLLBACK). Its SELECT was run
  read-only: 0 of 27 stores derivable, because every live `profiles.person` is NULL so no staff_assignments holder joins to a login.
  The owner must supply a store -> approver list (or populate profiles.person) before it can produce rows.

## Write authority (#2599, applied live 2026-12-19) vs this PR
- Request form: read-only use of balances (SELECT); no new write path, nothing sets `used_days`. Unaffected.
- Dry-run scripts: service-role GETs only. Unaffected.
- Staged grants: `handle_new_user()` is SECURITY DEFINER, so its balance inserts are not a "client" session (`time_off_is_client()` is false) and pass the new balance trigger with `used_days` at its default 0.
- Applying 2027 grants AFTER sign-in (Apply Auto Grants) is now an admin-only write, or the person's routed approver. The org-wide default row does not make anyone a routed approver (`is_active_time_off_approver`), so per-store routing rows gate this too.
- The per-store routing draft SQL is the critical path for who can decide and write balances; it needs Fletcher's store -> approver sheet.
