# RLS hardening D -- the code half (2026-12-16)

Owner ask: scope `profiles` reads to own row + profiles at stores the reader oversees, take the Time Off PIN columns away from
`authenticated`, and give an uninvited sign-up NO role until an admin assigns one. The DDL is
`supabase/schema-rls-hardening-d-2026-12-16.sql` (NOT yet applied; the coordinator applies it after this code is deployed).
Code PR is safe before AND after it. Tests: `src/__tests__/dispatch-rls-hardening-d-code-2026-12-16.test.js` (drives the real
Admin > Users tab against an in-memory table that enforces the column privilege), plus the two SAGE scope tests.

## 1. Reads that break under column-level SELECT (no `timeoff_pin_*`, so no `select('*')`)
Only one browser read broke: Admin > Users (`select('*')`), now `ADMIN_USER_PROFILE_COLUMNS` (`src/lib/profile-columns.js`).
Every other `.from('profiles')` read in `src/` already named its columns and none names a PIN column (a static test pins that).
Edge functions (`sage-chat`, `send-push`, `time-off-last-logins`) and `scripts/` read with the service role and are unaffected.
The PIN itself is only ever touched through the SECURITY DEFINER `has_timeoff_pin` / `set_timeoff_pin` / `verify_timeoff_pin`.
RLS policies on OTHER tables only read the caller's own profile row (`p.id = auth.uid()`); the cross-person lookups
(`merge_profiles`, `admin_force_relogin`, `person_oversees_target`) are SECURITY DEFINER. A write that returns rows must name them
(`update(...).select('id')` is fine; a bare `.select()`/`.single()` after an update would ask for `*` and fail) -- none exists.

## 2. Non-admin readers of OTHER people's profiles, against "own row + overlapping accessible_locs"
Overlap = the profile's store list (zero-stripped, `__none__` removed) shares a store with the reader's `my_locs()`. A profile with
a NULL/empty store list (an all-stores VP/DO/owner/admin) overlaps nobody, so a GM/OM/AS no longer sees those people. Admin/owner
keep tenant-wide read; an admin additionally reads tenant-less sign-ups through `profiles_select_own`.

| Reader | Who | Before | After | Verdict |
|---|---|---|---|---|
| Time Off `loadTimeOffEligibleProfiles` -> `profilesById` / `buildEligibleRoster` | every Time Off user | all tenant profiles | own + profiles at the reader's stores | names for requesters at the reader's own stores are unchanged; a GM/OM/AS no longer sees VP/owner/admin or other-district people |
| Request form "who will see this" (approval preview) | GM/OM/AS submitting | approver name from the roster | an approver outside the readable set read "Unassigned" | **FIXED** -> "Assigned approver" (`previewApprovalChain`); "Unassigned" only for a step with nobody wired up |
| Approvals / team calendar / "off this week" / conflict names (`profilesById[...]`) | approvers | any requester name | requester must be at an overlapping store; otherwise falls back to the raw id | rare (a graph/temp-coverage approver whose own store list lacks the requester's store); **listed, not fixed** |
| `approverRole` snapshot saved with a request (`saveTimeOffApprovalSteps`) | requester | the approver's real role | `manager` for an unreadable approver | cosmetic snapshot label, nothing reads it back; **listed** |
| Routing / temp-coverage approver pickers (`AdminRoutingTab`, `iOversee`) | non-admin overseers | all people | only overlapping people | intended; `approverAccessGap` already treats an unknown person as "nothing to compare" |
| Projections Owners picker (`OwnersTab`) | DO/VP (`projections.own`) | any user in the tenant | only people at their own stores | **real regression for "grant to someone in a different org"; needs a SECURITY DEFINER candidate list (DDL) -- listed for the owner** |
| Access Log actor names | `security.auditLog` = admin/owner | tenant-wide | tenant-wide (admin/owner branch) | none |
| Admin > Users, profile report, bulk import, Possible Duplicates | `users.manage.all` = admin/owner | tenant-wide | tenant-wide | none (an `owner` cannot read a tenant-less sign-up before or after -- only `admin` can; owner has no write policy anyway) |
| `findProfileByEmail` (invite flows) for a non-admin `users.manage.lower` holder | DO etc. | found anyone, then the admin-only write failed | finds only overlapping people; otherwise stages an invite | covered by the existing `LIMITED_VIEW_NOTE` ("your login cannot see or change it"); no new breakage |
| Own-row reads (App.js, AuthGate, notification consent, tenant lookup, Time Off `me`) | everyone | own row | own row | none |

Related, not in this task's scope: `my_locs()` returning NO stores for a non-admin/owner with NULL/[] store list makes the
Admin > Users editor's "blank = all" label (and `describeStoreScope`'s "All N stores" for NULL) wrong for those roles -- the
database will answer with nothing while the screen says "all". Needs an owner decision on wording/behavior.

## 3. NULL role (an unassigned sign-up), traced
* `App.js`: `roleAfterProfileRead` already maps a falsy role to the sign-up role, so a NULL-role profile runs as `manager` -> splash, no panels.
* `AuthGate.resolveSessionSecurityGate`: `canSeePanel(roleId: null)` sees nothing, so it is neither Time-Off-only nor locked out.
* `permissions.js`: `hasPermission(null, ...)` and `canSeePanel(null)` fail closed; `canManageRole` is false either way. `get_my_role()` -> NULL matches no RLS role literal.
* Admin > Users: showed `user.role || 'manager'` (so NULL looked like Manager and picking Manager never fired a change). Now a "No role yet - assign one" entry; any role, Manager included, is assignable and adopts the tenant. Email null-safe.
* `profile-tenant.js`: `applyInviteToExistingProfile` already treats a falsy role as unassigned (no overwrite prompt).
* Time Off `buildEligibleRoster`: dropped a NULL-role profile (role not in `ELIGIBLE_ROLES`); a sign-up used to be listed as manager, and the roster is where an admin assigns them. Now listed (role stays NULL).
* `OwnersTab` picker label no longer prints "(null)".
* `handle_new_user()` keeps an invite's role (still coalesced to `manager` when an invite carries none) -- only an UNINVITED sign-up is NULL.

## 4. SAGE
`supabase/functions/sage-chat/scope.js` `deriveScope`: NULL/[] `accessible_locs` is unrestricted ONLY for `admin`/`owner`; every other role
(and an unknown/NULL role) is restricted to zero stores. NOT deployed -- the coordinator deploys `sage-chat` after merge.
