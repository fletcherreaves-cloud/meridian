# Finding: closing the invite role/store race (2026-12-08)

## The ask

Owner, live: *"is it possible to build the profile, then send the invite... I realize that may
the same ask i just mafde, i am actually looking now though. looks like invite has to be sent
first. One concern is if someone logs in using magic link i dont want them waiting on me to be
at console to setup prior to them being able to use the app. Need to solve for this somehow"*

And, earlier in the same thread: *"should i initiate their invite from the main app user
settings and lock it in before inviting? would make sense it seems... I just want this to be
seamless and go off without a hitch. Once i hit send on the invite, the race is on! Need to make
sure we have done ALL due diligence in preventing any issues whatsoever to feel polished and
ready for live deployment."*

## The real mechanism (measured, not assumed)

`profiles.id` is a foreign key to `auth.users.id`. A profile row literally cannot exist before
`supabase.auth.signInWithOtp()` creates the auth user -- and that happens the instant an admin
clicks "Send Invite," not when the recipient opens the email. So "build the profile first, then
invite" is backwards from how Supabase auth works; the owner's own refinement (not wanting the
recipient blocked on the admin being at the console) pointed at the right fix instead: **stage
the intended role/store BEFORE the auth user exists, and have the DB apply it atomically the
moment the row is created.**

Before this fix, every invite surface in the app left a fresh profile at
`role='manager'` (the column default) and `accessible_locs=null` -- which, per `schema.sql`'s own
comment on that column, means **unrestricted, every store**. An admin had to separately open the
new user's Role/Store editor afterward to narrow it. For the busiest, lowest-friction invite
path (the one-click per-row "Invite" button) there was no step at all where that correction
reliably happened.

## The fix

`supabase/schema-pending-invites-2026-12-08.sql`:
- `pending_invites` table: `email` (PK, matched case-insensitively), `role`, `accessible_locs`,
  `position_tag`, `access_type`/`grant_admin`/`super_admin` (staged but NOT applied by the
  trigger -- see below), `created_by`, `created_at`, `consumed_at`.
- `profiles.position_tag` column added (see "position_tag vs job_title_code" below).
- `handle_new_user()` rewritten: on a new `auth.users` row, looks up the newest
  not-yet-consumed `pending_invites` row for that email (case-insensitive), and uses its
  `role`/`accessible_locs`/`position_tag` directly in the SAME insert that creates the profile.
  No polling, no window where the row exists with the wrong scope. Marks the staged row consumed
  in the same trigger invocation.
- `access_type`/`grant_admin`/`super_admin` are staged in the table but deliberately NOT read by
  the trigger -- their panel-id/table knowledge (`panel_access_overrides`, `grantTimeOffAdmin`)
  lives in JS, not SQL, and duplicating it into a trigger would drift. Those two still use the
  pre-existing deferred poll-then-write pattern (profile lookup after `signInWithOtp` succeeds),
  same as before this fix -- only `role`/`accessible_locs` (the two RLS-governed, data-scope-
  critical fields) needed the atomic path.

`src/lib/supabase.js`'s new `stagePendingInvite({ email, role, accessibleLocs, positionTag,
accessType, grantAdmin, superAdmin, createdBy })` upserts the staging row. Every invite call site
now calls it BEFORE `signInWithOtp`, and refuses to send the invite at all if staging fails --
"never send an invite we can't guarantee is scoped" was the explicit design bar.

## Four invite surfaces, one safe default

1. **`AddUserManuallyModal`** ("+ Add User Manually") -- already had Role+Store+AccessType;
   rewritten to stage-then-send.
2. **`RosterInviteModal`** ("Invite from Employee Roster") -- previously had ONLY Account-Access-
   Type/grant-admin toggles, no Role/Store picker at all. This is the natural path for a real
   employee (Molly/Hugh/Ashley). Extended with shared "applies to whoever you invite next"
   controls: Role select, Store scope (Their own store / All stores / Specific stores...,
   SegmentedPills), Position tag.
3. **`AdminSyncTab`'s own `invite()`** (Admin -> Time Off -> Sync Exceptions tab) -- a separate,
   previously-unfixed call site whose own existing code comment names exactly this onboarding
   scenario ("found while answering 'how to best tie them in without creating a manual user and
   having duplicates'"). Extended identically to RosterInviteModal.
4. **Admin -> Users' plain "Send Invite" quick form** (`src/views/admin.js`'s `UsersTab`) --
   previously email-only, zero role/store/tag options. Extended with Email/Role/Position-tag
   fields plus a full `LocationSelector` for store scope.

**The one-click per-row "Invite" quick action** (`inviteRow()` in the roster Users table) has no
form to collect a scope in -- it's a single click on a table row. Rather than add a form there,
`sendRosterInvite()` itself now defaults `accessibleLocs` to the candidate's own store
(`row.loc ? [row.loc] : null`) whenever the caller doesn't pass one explicitly, instead of
leaving it `null`/unrestricted. The richer modals above still explicitly widen scope when a
DO/OM/VP-tier invite legitimately needs it (`'own' | 'all' | 'custom'`).

## position_tag vs job_title_code

Checked whether the pre-existing `job_title_code` column could serve this purpose before adding
a new one (per the "check whether a helper exists before writing one" standing rule). Measured:
all 5 existing profiles have `job_title_code = NULL`, and it's consumed by
`engine/departure.js`/`engine/lifelenz-roster-status.js`/eligibility logic -- it's a
LifeLenz-roster-driven, hourly-employee-scoped, auto-synced field used for departure/eligibility
math, not a free-form admin label. Repurposing it would have broken that already-committed
consumer. `position_tag` is a new, independent, admin-set free-form text column (GM/AM/Office
Staff/etc.), surfaced via an HTML `<datalist>` (`POSITION_TAG_SUGGESTIONS`) rather than a CHECK
constraint, so a new title never needs a schema migration.

## Live verification (measure it, don't reason about it)

Ran the full migration live via the Supabase Management API, then:
1. Staged a throwaway `pending_invites` row with a known role/accessible_locs/position_tag.
2. Inserted a matching fake `auth.users` row directly via SQL (simulating `signInWithOtp`).
3. Confirmed the resulting `profiles` row carried exactly the staged values -- no manual
   correction step, no delay.
4. Deleted all three test rows (profiles, auth.users, pending_invites) to leave no residue.

Also caught and fixed before any application code used the table: the first RLS policy pass only
allowed `role = 'admin'`, excluding the owner's own `'owner'` role (a separate top tier equal to
`admin` per CLAUDE.md's RBAC table) -- fixed to `get_my_role() in ('admin','owner')` before
building on top of it.

## Tests

`src/__tests__/dispatch-pending-invites-2026-12-08.test.js` (11 tests, all passing):
- `sendRosterInvite()`'s own-store-default logic directly (defaults to `row.loc`; respects an
  explicit `null`/custom array; falls back to `null` when the row has no `loc` at all; never
  calls `signInWithOtp` when staging fails; threads `positionTag` through).
- `RosterInviteModal`'s new Role/Store-scope/Position-tag controls end to end (default "Their own
  store" stages the candidate's own loc; the "All stores" pill switches to explicit `null`; the
  Role select and Position-tag input both reach the staged invite).
- `AdminSyncTab`'s ported controls (same own-store default).
- `RoleStoresEditModal`'s `position_tag` field (pre-fills from the real profile row, saves
  alongside role/accessible_locs).

Full suite (`npx vitest run`): 9915 tests, 1 pre-existing-convention failure caught and fixed in
the same pass (`schema-drift.test.js` requires every migration-added column to also appear in
`schema.sql`'s own `CREATE TABLE` block -- added `profiles.position_tag` there with the same
"live-table touch declared for the drift test" comment convention the phone/hire_date columns
already use). Build passes clean, within the eager-payload budget.

## Not yet done

Part B of the same owner message -- changing the Priya (test/demo account) individual-location
picker to the selection-circle style the owner liked elsewhere, and moving the Adjust button to
the Vacation/PTO columns -- is a separate UI request, not touched by this fix.
