# Time Off Announcements — forced-splash, audience-targeted (2026-12-12)

## Why, verbatim

Owner, live: *"Let's build in an announcement feature for admin only in Time Off. Make it capable
for audience, but only eligible employees. This can be used to send out individual, group or bulk
messages or reminders to all those employees. I would envision it giving an alert or notification
where possible and minimally a splash screen or somehow forced way to show the message when
logging in."*

Four requirements read directly off that sentence:
1. Admin-only authoring, inside Time Off specifically — not a general Settings/Admin feature.
2. Audience at three granularities (individual / group / bulk), constrained to Time-Off-eligible
   employees only.
3. A **guaranteed minimum**: a forced, blocking splash on next login, until acknowledged.
4. A **best-effort upgrade** on top of that minimum: push notification where the existing
   infrastructure can reach the person — never a substitute for the splash, and the splash must
   never depend on whether the push succeeded.

## Not the same feature as `app_announcements`

This app already has a GENERAL, app-wide admin-authored announcement banner
(`src/lib/announcements.js`, `supabase/schema-app-announcements-2026-12-10.sql`,
`memory/plan-app-announcements-2026-12-10.md`), built two days earlier, modeled on a LifeLenz
outage notice. That one is: dismissible (not forced), scoped by role/loc only (never a named
individual), polled every ~10 min, rendered as a thin topbar row. Deliberately NOT reused or
extended here — the owner's own wording for THIS ask ("individual... minimally a splash screen or
somehow forced way") is both narrower in population (down to one specific person) and strictly
stronger in delivery (forced-until-acknowledged, not dismissible) than anything that banner does.
Retrofitting "forced until MY acknowledgment" onto a table built around one global on/off switch
would have been a worse shape than two tables that each do one job — so this is fully separate:
new tables, new engine file, new UI, new App.js call site. The two features will look and feel
different on purpose; that's the point, not an oversight.

## Schema — `supabase/schema-time-off-announcements-2026-12-12.sql`

Applied LIVE via the Supabase Management API in this session (standing authorization, CLAUDE.md
Dev Rules — "in a live session with the owner, run schema/DDL via the Supabase Management API
without asking first"), then read back directly: both tables' columns confirmed via
`information_schema.columns`, all 6 RLS policies confirmed via `pg_policies`, and a real
insert → pending-check → acknowledge → attempted-un-acknowledge (correctly blocked by the guard
trigger) → cleanup round trip run against a real `profiles` row (6 real profile rows exist in this
project; table counts both verified at 0 before and after, confirming the round trip left no
residue). See the PR description for the exact `curl`/SQL and raw output.

- **`time_off_announcements`** — `id, title, body, audience_type (individual|group|bulk),
  audience_value jsonb, created_by, created_at, active, expires_at`. `audience_value` shape:
  individual → `{personIds: [...]}`; group → `{roles: [...] | null, locs: [...] | null}`; bulk →
  `null`. Resolved against the real eligible roster at SEND time, not re-resolved later — a person
  who leaves the roster afterward keeps whatever `time_off_announcement_reads` row they were
  already given (never deleted), and a person who joins afterward is correctly NOT retroactively
  swept into an announcement that already went out. `active` is this codebase's standard
  soft-disable (never a hard delete) — deactivating stops the splash from blocking anyone not yet
  acknowledged, without touching anyone's read/ack history.
- **`time_off_announcement_reads`** — `id, announcement_id, person_id, delivered_at,
  acknowledged_at`, unique on `(announcement_id, person_id)`. This is what makes "forced until
  acknowledged" enforceable: a row with `acknowledged_at` null is PENDING. One row is written per
  resolved target at send time (never lazily created on first login), so delivery/ack counts are
  answerable at any time, not just when someone happens to log in. A partial index on
  `(person_id) where acknowledged_at is null` is the forced gate's own query shape — read on every
  single login.
- **Guard trigger (`guard_time_off_announcement_ack`)** — `announcement_id`/`person_id` are
  immutable after insert, and `acknowledged_at` can move from null → now() but never back to null.
  RLS alone can't express "one-way latch"; this is what actually prevents a person un-acknowledging
  their own row (or an admin accidentally clearing one), verified live by attempting exactly that
  in the round-trip test above and confirming it raised.
- **RLS**: `is_time_off_admin()` (the same helper `schema-time-off.sql` already defines — role
  admin/owner, or an explicit `time_off_admins` row) gates all writes on both tables and admin
  reads. A targeted person can read their own `time_off_announcement_reads` row and, through it,
  the announcement it points at (an EXISTS-based read policy on `time_off_announcements`, added
  after `time_off_announcement_reads` since it references that table) — never the whole table.
  A person may update only their OWN read row, and only in the one direction the guard trigger
  allows.

## Engine — `src/engine/time-off-announcements.js`

Pure, no React, no network (same engine/lib split CLAUDE.md's Dev Rules call for, and this file's
own sibling comment in `supabase.js` restates for Time Off specifically). `resolveAnnouncementAudience({audienceType, audienceValue}, {roster})`
takes `buildEligibleRoster()`'s own output (`src/engine/time-off.js`) — the SAME array
`AdminUsersTab` already builds, never a fresh query against the whole `profiles` table — and
returns `{eligible, noAccount, matchedCount}`:
- `eligible` — matched rows with a real account (`personId` set). These get a
  `time_off_announcement_reads` row and a best-effort push.
- `noAccount` — matched rows with no `personId` (a LifeLenz-only hire, an AS/OM/DO
  staff_assignments holder who's never logged in). Correctly excluded from delivery — a
  forced-login splash can only ever fire for someone with an account to log into — and surfaced
  separately so the authoring UI shows "N cannot receive — no account yet" instead of silently
  dropping them with no count at all.

A `group` send with **neither** `roles` nor `locs` set resolves to **nobody**, not everybody —
deliberately: "everyone" is what the `bulk` type is for, so a cleared/empty group picker can never
silently act as a bulk send. This is the one place this logic could plausibly have gone the other
way, and it's tested explicitly (`src/__tests__/time-off-announcements.test.js`).

This same function is the authoring UI's live "N will receive this" preview AND the real send
(`createTimeOffAnnouncement`) — they can never resolve a different population from each other
because there's only one resolution function.

## I/O — `src/lib/supabase.js`

`loadTimeOffAnnouncements()` (admin authoring list, every row regardless of active/expiry),
`loadTimeOffAnnouncementReadStats(id)` (delivered/acknowledged counts for the admin list's
"Show delivery" toggle), `loadPendingTimeOffAnnouncements(userId)` (the forced gate's own read —
every still-pending row for THIS person, `active=true`-filtered, joined to its announcement),
`acknowledgeTimeOffAnnouncement(readId)` (never throws — a failed write just means the same
announcement reappears next login, the safe failure direction for a forced gate),
`createTimeOffAnnouncement({title, body, audienceType, audienceValue, roster})` (the send: resolves
the audience, writes the announcement row, writes one reads-row per eligible target, audit-logs
it, then fires the best-effort push/email for each target), `setTimeOffAnnouncementActive(id,
active)` (the deactivate/reactivate toggle).

**Push/email reuses the existing pipeline, not a new one.** `createTimeOffAnnouncement` calls the
SAME `notifyTimeOffEvent({userId, title, detail, loc})` every other Time Off lifecycle event
(approve/deny/new-request) already calls, which writes an `app_notifications` row and fires
`sendPushForNotification()` → `supabase/functions/send-push`. This is exactly the task's own
instruction ("Use this... read it first to understand its exact shape") — no parallel push
mechanism was built. It's genuinely best-effort and non-blocking: the splash's guarantee comes
entirely from the `time_off_announcement_reads` rows already written before any push is even
attempted, never from whether a push succeeds.

## Authoring UI — `src/views/time-off.js`, `AdminAnnouncementsTab` + `ComposeAnnouncementModal`

**Placement: a new flat peer tab ("Announcements") inside Time Off's existing admin tab bar**
(`visibleTimeOffTabs`), next to Users/Reports, gated on the same `isAdmin`/`effectiveAdmin` every
other admin-only Time Off tab already uses (role admin/owner, or an explicit `time_off_admins`
grant) — not the lighter `(isAdmin || iOversee)` tier Settings gets, since composing a
forced-splash broadcast is a strictly stronger action than reviewing one pending request.

Why here and not a standalone panel/route: the task's own brief says "admin only... in Time Off,"
and every other Time Off admin surface (Users & Balances, Reports, Policies) already lives as a
flat tab inside this one panel, following the 2026-12-06 flat-tabs IA pass. A new standalone panel
would need its own `panel-registry.js` entry, its own nav placement, and would separate this
feature's authoring UI from the exact roster/admin-gating context it depends on, for no real
benefit — there's no reason for an admin composing a Time Off announcement to leave the Time Off
panel to do it. Matches the general `app_announcements` banner's own placement precedent too
(authored from a tab inside its own host surface, not a standalone panel).

`ComposeAnnouncementModal`: title + body, a `SegmentedPills` audience-type switch
(Individual/Group/Everyone — reusing the exact component the Roster Invite wizard's Account-Access
step already uses), a role-checkbox row sourced from roles actually present in the live roster
(never `DEFAULT_ROLES` wholesale, so the picker can't offer a role `buildEligibleRoster()` already
excludes) + the shared `LocationSelector` (checklist, multi) for the Group type — the exact
pattern `RosterInviteModal`'s own store-scope step already uses in this same file — and a
search-filtered checkbox list over the live roster for Individual, greying out (and labeling
"cannot receive — no account yet") any roster-only row with no `personId`. A live preview line
("N will receive this... M cannot receive it") is computed via the SAME
`resolveAnnouncementAudience()` the real send uses, so it's never a separate estimate.

## Forced-splash enforcement — `src/features/time-off-announcement-gate.js` + `src/app/App.js`

`TimeOffAnnouncementGate({announcements, onAcknowledged})` — a `ModalShell` with the new
`hideClose` prop (added to `ModalShell` itself, additive, every existing ~40 callers unaffected)
and `closeOnBackdrop` left at its default `false`. Renders exactly one pending announcement at a
time (oldest-delivered-first); clicking "I've read this" acknowledges the CURRENT one and the
caller advances the queue. Genuinely unclosable: no close button (suppressed by `hideClose`), no
backdrop-dismiss, and it declares no `showX` state for App.js's universal Escape hatch to reset —
Escape is a no-op here by construction, not a bypass that had to be specially blocked.

**Hook point in App.js**: a new `pendingTimeOffAnnouncements` state, loaded via
`loadPendingTimeOffAnnouncements(userId)` once a real `userId` resolves (its own effect, not
folded into the identity-resolution chain, since it's conceptually independent of
role/accessibleLocs/overrides). The render gate is a new early return placed **right after**
`if (!identityResolved)` and **right before** `if (timeOffOnlyRestricted)` — i.e. above both real
shell branches, so it blocks a full-access user and a Time-Off-only locked account identically.
This was the one placement decision that mattered: putting it inside/after either shell branch
would have let that shell's own chrome paint first, or would have missed the
`MinimalTimeOffShell` path entirely. `onAcknowledged` filters the local array by `readId` —
optimistic, since `acknowledgeTimeOffAnnouncement` never throws and a failed write just means the
same row re-resolves as pending next login (the safe failure direction for a forced gate, not a
silent "never mind").

**Why no role check at this call site**: the audience was already resolved against the real
eligible roster at SEND time. By construction, only a `userId` that `resolveAnnouncementAudience`
actually produced a reads-row for can ever have a pending row here — an admin/owner (excluded from
that roster by `buildEligibleRoster`'s own `ELIGIBLE_ROLES`) simply never gets one unless
individually targeted on purpose.

## Tests

- `src/__tests__/time-off-announcements.test.js` — engine-level, `resolveAnnouncementAudience`
  against realistic roster fixtures: bulk/individual/group resolution, the loc/role intersection
  (not union), the no-loc-row-never-matches-a-loc-filter case, and the deliberate
  "group with neither axis set resolves to nobody, not everybody" guard.
- `src/__tests__/time-off-announcement-gate.test.js` — real-component mount (happy-dom +
  `createRoot`/`act`, same pattern `count-cycle-panel-verdict.test.js`/`crew-schedule-panel.test.js`
  already use in this repo), proving the modal actually blocks (renders, no close button reachable)
  and actually clears (acknowledging advances/empties the queue, including the multi-announcement
  sequential case and the failed-write-still-advances case) — through a harness that mirrors
  App.js's EXACT `onAcknowledged` filter shape, not a reimplementation of it. A second block reads
  the live `App.js` source and asserts the real call site exists, is ordered before
  `timeOffOnlyRestricted`, and uses that exact filter shape — so a revert of the App.js splice
  point (not just the component) fails this file too, per CLAUDE.md's "would this verification
  still pass if the change were reverted?" rule.

## Deliberately not built in v1

- **No scheduled/recurring sends, no templates, no rich text/attachments.** Plain title + body,
  exactly what the task asked for.
- **No re-resolution of a `group`/`bulk` audience after send.** Intentional — see the schema
  section above; an announcement's targets are fixed at send time.
- **No admin edit of a sent announcement's title/body.** Only active/inactive toggling. Editing a
  message someone may have already seen (and had delivered via push) is a different, more
  deception-prone affordance than this ask called for; deactivate-and-send-a-new-one is the
  existing escape hatch.
