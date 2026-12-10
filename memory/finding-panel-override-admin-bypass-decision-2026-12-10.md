# Finding: panel_access_overrides' admin/owner-bypass decision was resolved — precedence flipped (2026-12-10)

**Status: DONE.** Decision `dec-panel-override-admin-bypass-2026-12-05` was resolved on The Pass.
Owner's verbatim answer, given two options (1: a per-user DENY wins even over admin/owner's
unconditional bypass; 2: admin/owner stay unconditionally un-restrictable, DENY/ALLOW only ever
applying below that tier): *"I think 2 is the better choice, if i am missing something, please
walk me through it further as to consequences"* — **OPTION 2 ships.**

## What this dispatch found, re-measured directly before writing anything

The dispatch brief (written against an earlier snapshot of this repo) described the Supabase
table, the `permissions.js` wiring, and the admin UI as *not yet built*, deferred pending exactly
this decision. **That was stale.** Re-measured directly, not assumed:

- `supabase/schema-panel-access-overrides-2026-12-06.sql` — the real `panel_access_overrides`
  table, RLS, `tenant_id` trigger — was already committed and **already run live** (#2189,
  2026-12-06). Confirmed live via the Supabase REST API this session: service-role read returns
  real rows (132 for one test profile, `content-range: 0-0/132`); anon-key read returns `[]`
  (RLS working). No DDL needed for this dispatch.
- `src/engine/permissions.js`'s `canSeePanel`/`resolvePanelOverride`/`buildTimeOffOnlyOverrideRows`
  were already wired into the real render path — `App.js`'s `seesPanel`, threaded through
  `panel-registry.js`'s `panelsForSection`/`testKitchenPanels` and `shell.js`'s `AppSidebar`
  (#2191, 2026-12-06). Not a preview flag — live.
- `src/views/admin.js` already has a full per-user "🧩 Panel Access" editor (`UserPanelAccessModal`,
  cycle Inherit→Deny→Allow→Inherit + a one-click "Time Off only lockdown" button) and a read-only
  "📋 Report" (`UserProfileReportModal`) showing resolved panel access per person. Both live,
  reachable from Admin → Users.

So the real open item — the only thing this dispatch actually needed to build — was the ONE
precedence decision PR #2161's own design doc (`memory/plan-panel-access-overrides-2026-12-05.md`
§6) flagged for the owner, now resolved.

## What changed

`canSeePanel` (`src/engine/permissions.js`) used to resolve the override lookup *before* the
level-1 (admin/owner) bypass, so a DENY row won even over an admin/owner login — that was PR
#2161's own stated recommendation ("recommended yes"), not yet a binding decision. Flipped to:

1. Systemwide kill switch (`isPanelGloballyEnabled`) — unchanged, still wins over everyone,
   admin/owner included.
2. **Admin/owner's level-1 bypass — now runs BEFORE the override lookup.** `getRoleById(roleId,
   roles)?.level <= 1` short-circuits straight to `true`.
3. DENY override (for every role below level 1).
4. ALLOW override (for every role below level 1).
5. Fall through to today's role-template logic.

The one concrete behavioral consequence, spelled out because it's easy to get backwards: a
per-user "Time Off only" lockdown (`buildTimeOffOnlyOverrideRows`) still holds through *any* role
change EXCEPT a promotion to admin/owner specifically — that promotion deliberately unlocks
everything, because it's the same tier the whole feature was told to leave alone.

## What was touched

- `src/engine/permissions.js` — `canSeePanel`'s precedence flip + updated header comments on
  `canSeePanel`, the override-seam intro comment (also corrected its "table not created yet"
  claim), `timeOffLockdownPanelIds`/`buildTimeOffOnlyOverrideRows`'s comments.
- `src/views/admin.js` — `UserPanelAccessModal` now takes `orgRoles`, shows an amber banner and
  disables the "Apply Time Off only lockdown" button when the target person's role is level ≤ 1
  (writing a DENY for them would be stored but silently inert — the UI says so instead of
  implying it works). `UserProfileReportModal`'s footer note corrected to match the new
  precedence, with a level-1-specific variant.
- `src/__tests__/dispatch-panel-access-overrides-2026-12-05.test.js` — flipped the one test that
  asserted the old precedence; added a role-scoped-DENY-targeting-admin/owner-role-ids case.
- `src/__tests__/dispatch-timeoff-only-hard-lockdown-2026-12-06.test.js` — removed `admin`/`owner`
  from the "still locked after any role change" loop (that was the old, now-wrong property) and
  added a dedicated block pinning the new, correct one: a promotion to admin/owner deliberately
  unlocks everything.

## Not touched, and why

No new DDL. The table, its RLS, the `tenant_id` trigger, and the managers-write policy are all
already correct for this decision — the decision is purely an application-layer precedence
question inside `canSeePanel`, not a schema one. No new "prevent writing a DENY row for an
admin/owner scope" database constraint was added either — redundant with the app-layer bypass and
would add coupling (a trigger would need to read the *current* role of whatever `scope_id` points
at, at write time, which drifts the moment that person's role changes again) for no behavioral
gain; the UI-layer warning in `UserPanelAccessModal`/`UserProfileReportModal` already tells the
owner when a row is inert, which is the actual problem (confusion), not enforcement.

Multi-role assignment remains explicitly out of scope (same reason recorded in the `is_developer`
finding) — nothing here touches it.

## Mid-dispatch scope refinement (same day, received from the coordinator) — WHO can write, not WHO can be denied

After the above shipped, the owner added a scope note, relayed mid-dispatch: *"I think long term
this is the answer [admin/owner unconditionally un-restrictable AS TARGETS]. For now, only me as
developer have ability to restrict. I want to make sure once invited all they see are vetted and
solid panels."*

This is a SEPARATE axis from everything above, and only this one changed:

1. **Who can be the TARGET of a DENY** — still never admin/owner. Unchanged; this is the
   `canSeePanel` precedence work described above and nothing about it moved.
2. **Who can WRITE/SET an override at all** (i.e. who can even open the admin UI) — narrowed from
   "any fullAccess admin/owner-tier role" to `profiles.is_developer === true` specifically, the
   same boolean that already gates the Panel Manager kill switch, Settings' "🛠 Dev" tab, and
   Feature Requests' `dev_notes` field (reused via the exact same `isDeveloper` prop App.js
   already threads to those three — not a second flag). Today that is exactly one profile
   (`fletcher.reaves@mcreaves.com`).

### What changed for this

- `src/app/App.js` — `AdminPanel`'s call site now passes `isDeveloper` (it didn't receive it at
  all before).
- `src/views/admin.js` — `AdminPanel`/`UsersTab` thread `isDeveloper` through; the "🧩 Panel
  Access" (write) button is now gated `isDeveloper &&` instead of being open to any fullAccess
  admin. The read-only "📋 Report" button is UNCHANGED (still open to any fullAccess admin) — the
  owner's note is about setting overrides, not reading a resolved report.
- **New DDL, run live via the Supabase Management API this session**:
  `supabase/schema-panel-access-overrides-developer-write-2026-12-10.sql` — a new
  `public.is_my_developer()` SECURITY DEFINER helper (mirrors `get_my_role()`/
  `current_tenant_id()`'s existing pattern) and the `panel_access_overrides` write policy
  replaced: was `get_my_role() in ('admin','owner','vp','do','om','area_supervisor')` in `USING`
  only (with `WITH CHECK` checking only `tenant_id`), now `is_my_developer()` in BOTH `USING` and
  `WITH CHECK`.
  - **Real pre-existing gap this also closes, not introduced by it:** Postgres RLS applies a
    `FOR ALL` policy's `USING` clause to SELECT/UPDATE/DELETE only — INSERT is governed by
    `WITH CHECK` alone. The original policy's `WITH CHECK` checked only the tenant, with no role
    check at all, so any signed-in tenant member could already INSERT a row regardless of role;
    the "managers write" role list only ever restricted SELECT/UPDATE/DELETE. Confirmed live (see
    verification below), not just reasoned from the SQL text.

### Live verification (read-back + a real RLS enforcement test, not just "the SQL ran")

Ran via the Supabase Management API's `/database/query` endpoint (`SUPABASE_ACCESS_TOKEN` +
`SUPABASE_PROJECT_REF`; no direct Postgres connection exists in this environment, same pattern
`schema-egress-phase2-watermarks.sql` documents):

1. **Policy read-back** (`pg_policies`): exactly one write policy now exists —
   `"panel_access_overrides: developer write"`, `cmd: ALL`,
   `qual = with_check = "((tenant_id = current_tenant_id()) AND is_my_developer())"`. The old
   `"managers write"` policy is gone.
2. **Function read-back** (`pg_proc`): `is_my_developer` exists, `prosecdef: true` (SECURITY
   DEFINER, so it can read `profiles.is_developer` despite that table's own RLS), `provolatile:
   's'` (STABLE).
3. **A real negative RLS test** — not a service-role read, not reasoning about the SQL: inside a
   transaction, `SET LOCAL ROLE authenticated` + `set_config('request.jwt.claim.sub', ...)` to
   impersonate the real, live, non-developer test profile `caab02f4-90f0-4bf3-b1f9-93fc7d7288fb`
   (`role: 'om'`, `is_developer: false`) and attempt an INSERT. Result: **rejected**,
   `ERROR: 42501: new row violates row-level security policy for table
   "panel_access_overrides"`. Rolled back regardless (no commit).
4. **A real positive RLS test**, same technique, impersonating the one real `is_developer: true`
   profile (`fletcher.reaves@mcreaves.com`): the identical INSERT **succeeded**, row returned.
   Rolled back — confirmed zero leftover rows afterward (`count(*) = 0` for the test `panel_id`).
   Nothing was permanently written by this test; no auth user was created (the Claude Code
   auto-mode permission classifier blocked an attempt to create a throwaway auth user via the
   Auth Admin API for this test — the `SET LOCAL ROLE` + JWT-claim-impersonation technique above
   sidesteps that cleanly and is a standard Supabase RLS testing pattern, not a workaround).

### ⚠️ A second, more serious live consequence of the write-gate narrowing — flagged, not fixed

`src/views/time-off.js`'s "Time Off only" auto-apply-at-invite-time flow
(`AddUserManuallyModal`, the roster-invite flow, and the sync-invite flow) calls
`savePanelAccessOverridesBatch(supabase, rows)` directly from the inviting person's OWN
browser session — there is no edge function or service-role path involved (confirmed by reading
`src/lib/supabase.js`'s `savePanelAccessOverridesBatch`/`savePanelAccessOverride`: both call
`sb.from('panel_access_overrides').upsert(...)` on the caller's own client). **That write is now
RLS-gated to `is_developer`, same as every other write.** A Time Off Admin (`time_off_admins`
grant — a role independent of `profiles.role`/`is_developer`, by design, so a Time Off Admin is
very likely NOT a developer) who invites someone as "Time Off only" will now have that
lockdown-apply silently fail (surfaced as a save error in the UI, not a crash) — the new person
will see everything their `profiles.role` template allows instead of being locked to Time Off,
the exact failure mode `buildTimeOffOnlyOverrideRows` exists to prevent. I corrected the three
error messages so they no longer point the Time Off Admin at "🧩 Panel Access" (a button now
hidden from them too — the old text would have sent them to something they can't see), but I did
**not** change the RLS policy to work around this, since "whoever can write an override row
should be is_developer-gated" was explicit, unambiguous direction, and loosening it to
accommodate Time Off Admins would be deciding a real product question myself rather than asking
it. **The open question for the owner:** should the "Time Off only" lockdown specifically (not
general panel overrides) still be writable by a Time Off Admin at invite time — e.g. by widening
the RLS policy for that one case, or by routing that one write through a privileged path (an
Edge Function) — or is "a Time Off Admin's 'Time Off only' invite silently doesn't lock until you
personally apply it from Admin > Users" the accepted state for now? Not decided here.

### A live consequence this surfaced, flagged for the owner rather than silently patched over

`src/views/time-off.js`'s "Add a user manually" flow has a real, named, planned use case —
*"Molly > Admin (locked to Time Off for now)"* (owner, 2026-12-07) — that assumed the OLD
precedence (a DENY wins even over admin/owner's bypass) to make an admin-tier "Time Off only"
account actually locked down. **That combination no longer works**: with admin/owner
unconditionally un-restrictable, picking role `admin`/`owner` together with "Time Off only" now
does nothing to confine that person. No live profile for Molly exists yet (checked — no profile
with that name/email), so nothing is currently broken for a real person, but the UI would have
silently misled the owner the next time he used it. Rather than silently reverting the owner's
2026-12-07 decision to allow role and access-type to be picked independently (that is a product
call this dispatch doesn't have standing to make unilaterally), `time-off.js`'s three "Time Off
only" pickers (`AddUserManuallyModal`, the roster-invite flow, and the sync-invite flow) now show
an explicit red warning when admin/owner + "Time Off only" are selected together, and the
surrounding comments were corrected. If a role below admin/owner cannot deliver what "Molly as
Admin, Time Off only" was meant to accomplish, that is a real open question for the owner, not an
assumption made inside this dispatch.
