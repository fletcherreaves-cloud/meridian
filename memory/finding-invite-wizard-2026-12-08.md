# Invite-a-new-user: audit + stepped wizard (2026-12-08)

Owner ask (verbatim): *"Do me one more solid pass on setting up a new user as well. Review
method and find a way to make it as simple as humanly possible. Maybe a stepped approach so it
is super clear that all settings are correct prior to inviting."*

## What was already there (do not re-pitch any of this)

This landed the SAME DAY as two earlier dispatches in this session's own branch history:
- PR #2247 (v5.985) — `stagePendingInvite()` + a rewritten `handle_new_user()` trigger
  (`supabase/schema-pending-invites-2026-12-08.sql`). Role/accessible_locs/position_tag are
  staged to a new `pending_invites` table BEFORE `signInWithOtp()` is called, and consumed
  ATOMICALLY in the same trigger transaction that creates the `profiles` row — closes the real
  race the owner flagged ("once I hit send... the race is on"). `access_type`/`grant_admin`/
  `super_admin` are staged in the same table but are NOT trigger-applied (panel-id/table
  knowledge lives in JS, not SQL) — those stay a short client-side poll-then-write right after
  `signInWithOtp` succeeds.
- PR #2248 (v5.986) — `src/views/bulk-import.js`'s `BulkImportTool`: CSV import, per-row
  duplicate diff against both `profiles` and `pending_invites` with a required acknowledgment
  before "Stage All" touches an existing match, and a durable "staged, not yet sent" view with
  wave-sending.
- `src/views/time-off.js`'s `AddUserManuallyModal`: single-user manual add with a roster-name
  substring-match hint, PLUS an "Account Access Type" (Full Meridian / Time Off only) and a
  "Time Off Admin"/"Super Admin" grant, applied via `buildTimeOffOnlyOverrideRows()` +
  `grantTimeOffAdmin()` right after the invite goes out.

## What was actually auditied this pass: Admin > Users' own quick-invite form

Before this change, `src/views/admin.js`'s `UsersTab` had its own separate "Invite a new user"
card — a single flat form: Email / Role / Position tag / Accessible Stores, one submit button.
It already used the safe `stagePendingInvite()` primitive (so the race-condition problem was
already fixed structurally), but as a *form* it had the exact shape the owner was unhappy with:
every field sat in one undifferentiated block, nothing stopped an admin from hitting Send Invite
having barely looked at Role or Stores, and there was no review step at all.

**Three concrete gaps found, in order of how a new user actually gets set up:**

1. **No role context at the point of choice.** A bare `<select>` of 9 role ids/labels — no level,
   no "this bypasses store scoping," nothing to stop an admin picking the wrong rung of a 9-deep
   ladder (which, per CLAUDE.md's own RBAC section, is already stale there too — `office_staff`
   was added 2026-12-06 and CLAUDE.md's table still shows the old 9, not 10; not fixed in this
   pass, flagged for a future doc-drift sweep since it's a one-line table edit, not code).
2. **No feedback that Admin/Owner roles make the store-scope step moot.** The Users *table* row
   already special-cases `role==='admin'` → "All stores (admin)" display, but the *invite form*
   never told an admin that in advance — someone could carefully multi-select 6 stores for a
   new Owner-role invite and have it silently not matter.
3. **A real parity gap between the two single-user invite surfaces.** Time Off's own
   `AddUserManuallyModal` can set Account Access Type + Time Off Admin/Super Admin at invite
   time; Admin > Users' quick invite could not — an admin who wanted a Time-Off-only account had
   to go to a second screen (Time Off > Users) to get it, for the exact same underlying
   `pending_invites` row and the exact same `access_type`/`grant_admin`/`super_admin` columns.
4. (Minor, fixed in passing) Admin > Users' invite form hand-rolled its own position-tag
   suggestion list (`['GM','AM','SM','Shift Lead','AS','OM','DO','VP','Office Staff','Owner']`),
   a shorter, drifted duplicate of the real shared `POSITION_TAG_SUGGESTIONS` constant
   (`src/constants.js`) that Time Off and Bulk Import already both import. Switched to the shared
   constant — one line, no behavior change beyond picking up the 2 tags (`Company Maintenance`,
   `IT/Technology`) the duplicate was missing.

## Decision: built it directly (Tier A/B, not a Tier C judgment call)

Per CLAUDE.md's self-maintenance-sweep tiers: this is UI/UX restructuring of an existing flow,
zero schema/DDL, fully reversible (it's a React component swap, not a data-model or policy
change), and it doesn't reverse any documented decision — it implements the exact stepped shape
the owner described almost verbatim ("Basic Info → Role → Store/Location Scope → Review &
Confirm → Send Invite"). Building it directly, flagged as its own PR (Tier B: changes visible
behavior), rather than writing a pitch-only memo, per the owner's own "make changes... or loop me
in" framing and the fact there was no real design ambiguity to resolve.

## What shipped

`src/views/admin.js`'s `UsersTab`: the old flat "Invite a new user" card is now a trigger button
("+ Invite a new user") that opens `InviteUserWizard`, a 5-step gated modal:

1. **Basic Info** — Full name (optional, now feeds `signInWithOtp`'s `data.name` so
   `handle_new_user()`'s `coalesce(raw_user_meta_data->>'name', ...)` picks it up instead of
   falling back to the email's local part — Admin > Users' quick invite never did this before;
   Time Off's modal and Bulk Import already did), Email (required, validated against a real
   regex before Continue unlocks), Position tag (optional, shared suggestion list).
2. **Role** — a clickable card list (`RolePicker`, new) instead of a bare `<select>`: shows each
   role's color dot, label, and level, with an inline note on level-1 roles ("bypasses all
   permission checks"). Reuses the live `orgRoles`/`DEFAULT_ROLES` data — no second role list.
3. **Stores** — the same `LocationSelector` the old form used, but now with an explicit note
   when the chosen role is `admin`/`owner`: *"X always sees every store, regardless of this
   setting... leave this blank unless you want it on record for later."* Closes gap #2 above.
4. **Account Access** *(optional, explicitly labeled as such)* — Full Meridian access vs. Time
   Off only, plus Time Off Admin / Super Admin, lifted byte-for-byte in behavior from Time Off's
   `AddUserManuallyModal` (same `buildTimeOffOnlyOverrideRows`/`grantTimeOffAdmin` calls, same
   post-send poll-then-write pattern, same caveat copy about panels added after the lockdown).
   Closes gap #3 — an admin no longer needs to leave Admin > Users to set this up front.
5. **Review & Confirm** — an avatar + status-pill summary card (reuses `Avatar`/`StatusPill` from
   `src/components/PersonBadge.js`, the visual-design-language components) plus a plain-language
   checklist of every setting about to be applied. **"Send Invite" does not exist as a control
   until this step** — every earlier step only has Back/Continue, so there is no path to sending
   an invite without passing through a full settings review first.

A numbered step progress bar (`WizardProgress`, built on `StepCircle` from `PersonBadge.js` —
the SAME component the approval-routing chain UI already uses for a done/active/pending
sequence, not a new stepper idiom) sits above every step so the "5 steps, where am I" context
never has to be inferred from the form around it.

On send: same mechanism as before (`stagePendingInvite` → `signInWithOtp`), then the Step-4
Account Access fields apply via the same short post-send poll Time Off's modal already uses.
Terminal state (after a real send) replaces the stepper with a plain confirmation card +
"Invite another" / "Done", same shape Time Off's own modal uses for its result message.

The per-user table (role dropdown, Accessible Stores editor, Person-mapping editor, 🧩 Panel
Access button) is UNCHANGED — this pass only touched the single-user invite entry point, not how
an existing user's settings are edited afterward.

## Explicitly left alone / out of scope for this pass

- **Person (assignment-graph identity) mapping** stays a post-invite-only field, edited from the
  Users table row (✎), same as before. It drives Time Off/Performance-Review routing, not
  day-one app access, and Time Off's own invite modal doesn't collect it at invite time either —
  adding it to the wizard would be a real scope decision (does it belong at invite time at all?
  there's no reliable auto-derivation from an email), not an obvious drive-by, so it was left for
  the owner to ask for explicitly if wanted.
- **Panel Access overrides** (the per-user allow/deny mechanism beyond role templates,
  `panel_access_overrides`) stay post-invite-only (🧩 Panel Access button on the user row) except
  for the "Time Off only" lockdown preset, which the wizard's Step 4 does apply at invite time
  (that preset already existed at invite time in Time Off's own modal — this just ports it).
  A full per-panel override picker inside the invite wizard would be a much bigger step and
  wasn't asked for.
- **CLAUDE.md's RBAC role table is stale again** (`office_staff` added 2026-12-06, table still
  shows 9 roles) — noted here, not fixed in this PR; it's a doc-only one-line edit for a future
  pass, unrelated to the wizard itself. The wizard itself never hand-lists role ids — it reads
  `orgRoles`/`DEFAULT_ROLES` live, so this staleness doesn't affect its behavior.

## Verification

- `npm run build`: clean. Entry+eager-preload payload 764.47 KB gzip vs. 850 KB budget (was
  already there pre-change; this is a pure React-component reshuffle inside an existing lazy
  panel chunk, not a new import added to `App.js`, so no budget-relevant change).
- `npm test -- --run`: 1067 test files / 10076 tests, all passing (no existing test imports
  `UsersTab`'s removed internal state directly — the only direct admin.js test coverage is
  `LocationsEditorModal` (dispatch-admin-locations-picker-2026-11-09.test.js, untouched),
  `AssignmentsTab` (dispatch-dual-role-rbac-2026-11-13.test.js, untouched), and `AdminPanel`'s
  mount-logs-a-panel-view check (admin-panel-access-log.test.js) — none render deep enough into
  `UsersTab` to touch the invite form, and Supabase is unconfigured in that test's environment so
  `UsersTab` renders its "Connect Supabase" early-return anyway).
- No new tests were added for `InviteUserWizard` itself in this pass — flagged here rather than
  silently skipped; a follow-on dispatch should add component tests for the step-gating logic
  (Continue disabled until email is valid, Send Invite only rendered on step 5, the admin/owner
  store-scope note) the same way `dispatch-pending-invites-2026-12-08.test.js` already covers
  the sibling Time Off invite surfaces.

## A live-session working-tree note (not part of this task, recorded for whoever reads this next)

While finishing this pass, `git status` showed THREE other files modified
(`src/app/shell.js`, `src/utils/load-trace.js`, `src/views/time-off.js`) and one new untracked
test file (`src/__tests__/dispatch-site-health-sidebar-2026-12-09.test.js`) that this session
never touched — clearly a concurrent session's in-progress work (a "site health sidebar" /
Developer-Strip-threshold feature, going by the diff content) sharing this same checkout. Per
CLAUDE.md's own worktree-isolation finding (`memory/finding-worktree-isolation-gap-2026-12-05.md`),
this session did NOT touch, stage, stash, or commit any of those three files or the untracked
test — only `src/views/admin.js` and this memory file were staged and committed, on a fresh
branch off the then-current `main` HEAD (`c2a21e86`), so the other session's uncommitted work was
left exactly as found.
