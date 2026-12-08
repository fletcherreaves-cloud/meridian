# Finding: Bulk Import — the onboarding editor (2026-12-08)

## The ask

Owner, live, right after the pending-invites race was closed (`finding-pending-invites-race-2026-12-08.md`):
a full bulk-import/editor feature to replace one-at-a-time invites, ahead of inviting dozens of
real users over the next few weeks. Explicit must-haves: CSV upload, an editable review table
(not just a dry parse-and-send), and — his own words — *"I love the stage all plan, do that...
lets me load the data and review before sending invite."*

## What this builds on, unmodified

Entirely on top of the SAME pending-invites primitives the earlier dispatch that same day shipped
— `stagePendingInvite()`/`handle_new_user()` (`supabase/schema-pending-invites-2026-12-08.sql`),
and the Role/Store-scope/Position-tag UI pattern `RosterInviteModal`/`AdminSyncTab`/admin.js's
quick-invite already use. No schema change, no RLS change, no trigger change — this is a UI +
one new read loader (`loadPendingInvites()`) on top of what already existed and was already
live-verified.

## Design

**New files:**
- `src/engine/bulk-onboarding.js` — pure (no React, no Supabase) CSV parsing, role/store-name
  matching, and the field-level diff logic. Independently unit-tested.
- `src/views/bulk-import.js` — `BulkImportTool`, the modal component. Three sections matching the
  spec: Step 1 (upload/paste → parse), Step 2 (review table), Step 3 (Send in waves).
- `src/lib/supabase.js`: `loadPendingInvites()` — the one new loader. Lists ALL `pending_invites`
  rows (not just unconsumed ones) because `consumed_at` IS the durable "already sent" marker
  (see `stagePendingInvite()`'s own header comment: `handle_new_user()` consumes a row the
  instant `signInWithOtp` creates the auth user, not when the recipient clicks the link) — no new
  column needed to tell "staged, not sent" from "sent" apart.

**Entry points:** both Admin → Users (next to the existing quick-invite form) and Time Off →
Users (next to "Invite from Employee Roster" / "+ Add User Manually"), per the spec's "your call
on the best single home... or both if it's cheap to wire both." One component, two buttons —
`admin.js` passes its own already-loaded `users` state as `profiles`; `time-off.js`'s
`AdminUsersTab` passes its own `profiles` prop (`loadTimeOffEligibleProfiles()`'s raw rows) — no
second profiles query either way.

**Circular-import avoidance:** `bulk-import.js` needed `POSITION_TAG_SUGGESTIONS`, which lived
only as a local const in `time-off.js`. Since `time-off.js` now also imports `BulkImportTool`
from `bulk-import.js`, importing the other direction would be circular. Moved the constant to
`constants.js` (a leaf module) and had `time-off.js` re-export it for its own existing import
sites — no behavior change, just breaks the cycle.

## Duplicate detection + the "never silently overwrite" rule

Every parsed row is matched by lowercased email against two maps, built fresh on open:
- `profiles` (passed in as a prop — already loaded by the caller)
- `pending_invites`, filtered to `consumedAt == null` (a consumed row means that email now has a
  real profile, so it's a `profiles` match, not a `pending_invites` one — never double-counted)

**The seeding rule that keeps diffs meaningful instead of noisy:** for a matched existing person,
any field the CSV left BLANK is seeded from the EXISTING value, not from the generic new-row
baseline. Without this, a CSV with no Role column would make Stage All flag every existing GM/
DO/etc. as "changing to Manager" — a false positive on every single already-correct person. Only
a field the CSV (or the admin, afterward, in the table) actually specifies produces a diff. A
genuinely new row still gets the documented baseline (`role:'manager'`, `access_type:
'timeoff_only'`, no tag) since there's no existing value to inherit.

A matched row with a real diff renders "Existing — N changes" with the literal from/to per field
and needs an explicit "Apply this change" checkbox before Stage All will touch it. A matched row
with zero diff renders "up to date" and needs no acknowledgment — visible, not vanished, per the
spec. Stage All's eligible count and the per-row card use one shared `rowEligibility()` function
so the button's count and each row's own "ready"/"blocked" state can never disagree.

**Loc-padding trap caught while building the diff:** `profiles.accessible_locs` is NOT staged
consistently zero-padded across the app's existing invite surfaces — a LifeLenz-roster invite
(`sendRosterInvite`) stages a zero-padded loc (`'0003708'`, LifeLenz's own convention), while
admin.js's quick-invite form and this tool's own `LocationSelector` both resolve through
`STORE_NAMES`, whose keys are UNPADDED (`'3708'`). Comparing those naively would make this tool
report a false "store changed" for a person who was never actually touched. `resolveStoreTokens`/
`sameLocs`/`locsLabel` all normalize by stripping leading zeros before comparing or matching, so
the diff is correct regardless of which surface originally staged the person. This is a real,
pre-existing inconsistency in how the app stores `accessible_locs` — not something this dispatch
was asked to fix app-wide, and it isn't (no other file touched), but it would have produced wrong
diffs here if ignored.

## The one judgment call worth flagging for review

The spec says Stage All "calls `stagePendingInvite` for every row that's either new or has an
acknowledged change." Taken completely literally, that's wrong for one case: **a row matched
against a REAL existing profile** (the person already has a signed-in account). `stagePendingInvite`
only writes to `pending_invites`, which `handle_new_user()` consumes on a NEW `auth.users` insert
— and that trigger will never fire again for someone who already has a profile. Staging a
`pending_invites` row for their email would sit there harmlessly forever, never actually applying
the acknowledged change — a silent no-op in the exact direction the spec's own hard rule warns
against (the admin explicitly checked "apply this change" and clicked Stage All; nothing should
silently fail to happen).

So for that one case, Stage All instead writes directly to `profiles` (`role`/`accessible_locs`/
`position_tag`) — the same write `admin.js`'s `updateRole()`/`saveLocs()`/`savePerson()` already
make today. Each row's result pill distinguishes the two ("✓ Staged" vs "✓ Updated") so this is
visible, not hidden. A row matched against an un-consumed `pending_invites` row (no real account
yet) DOES go through `stagePendingInvite` as literally specified — re-staging there is correct,
since that's exactly what updates a still-pending invite's values before it's ever sent.

## Deliberately out of scope / not pursued

- **Smart role/position-tag detection** is implemented only against `org_email_directory`'s
  `roleHint` (`'gm'|'supervisor'|'operator'|...`), and ONLY suggests a `positionTag`, never a
  `role` — `positionTagHintFromRoleHint()`'s own comment explains why: `'operator'` means an
  Owner/Operator contact in the org structure workbook, often the single highest-privilege person
  in the district, and auto-assigning a role from that hint would be exactly the kind of silent-
  privilege-assumption this codebase's RBAC rules warn against (the fail-closed direction matters
  both ways). The fuller smart-match the spec gestures at (LifeLenz roster / `staff_assignments`
  role lookup) was not wired in — the spec explicitly allows this ("a nice-to-have, not a
  blocker... an entirely acceptable baseline if smart-detection is too large a side quest").
- **Grant Time Off Admin / Super Admin** has no column in this tool at all — not in the CSV shape,
  not in the review table. Bulk-granting admin rights is a judgment call better left to the
  existing one-at-a-time surfaces (`RosterInviteModal`/`AdminSyncTab` already have it); adding it
  here would widen this surface's blast radius for no ask in the spec.
  "Account access" (Full vs Time Off only) IS included, defaulting to `timeoff_only` per the
  spec's own stated acceptable baseline.
- **"Own" store scope** (the third SegmentedPills option, matching RosterInviteModal's "their own
  store") only appears for a row with exactly one matched/selected store — there is no roster
  row with a known home store to point at for a cold CSV import, so it's relabeled dynamically to
  show that one store's name rather than a generic "own," and is simply absent when zero stores
  are resolved (that row shows only "All stores" / "Specific…", with "Specific…" pre-selected and
  flagged as needing a pick before staging).
- **Resuming an in-progress CSV session** after closing the tool: Stage All's own writes are
  durable (profiles/pending_invites), so already-staged people never need re-entering — reopening
  the tool and re-uploading the SAME file will show them as "up to date," not duplicated. What is
  NOT persisted is the review table itself (unstaged rows, in-progress edits) — closing the
  modal before Stage All loses that CSV's in-progress review, same as closing any other unsaved
  form in this app. Not treated as a gap worth a new persistence mechanism for a first version.

## Testing

`src/__tests__/dispatch-bulk-onboarding-import-2026-12-08.test.js` — 46 tests. Pure engine
coverage (CSV parsing incl. quoted fields/duplicates/no-header fallback, role/store matching incl.
the loc-padding-insensitive match, the seeding "don't be noisy" rule, the diff logic) plus
component-level coverage (mocked `'../lib/supabase.js'`, same convention as
`dispatch-pending-invites-2026-12-08.test.js`): a new row stages with zero emails sent; an
existing-profile row with real changes is excluded from Stage All until acknowledged, then writes
to `profiles` directly (never `stagePendingInvite`); an existing-profile row with no real changes
needs no acknowledgment and triggers no write; a row with no resolvable store is blocked rather
than silently defaulting to all stores; Send Selected sends only the checked row and applies the
Time Off only lockdown when that row was staged that way.
