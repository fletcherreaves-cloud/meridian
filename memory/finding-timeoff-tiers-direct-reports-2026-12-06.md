# Time Off Users & Balances: tiers, contact, invite, direct reports, routing suggestions (2026-12-06, v5.954)

Owner-requested build. Code: `src/engine/lifelenz-shift-jobs.js` (`tierForJobCode`, `JOB_TIER`),
`src/engine/time-off.js` (`rosterTierOf`, `groupRosterByTier`, `ROSTER_TIER_ORDER`,
`buildDirectReports`, `suggestApprovalRouting`), `src/views/time-off.js` (`AdminUsersTab`,
`AdminRoutingTab`, `sendRosterInvite`). Tests: `src/__tests__/time-off-tiers-direct-reports.test.js`.

## Tier classification — which signal wins

1. **Meridian role first for area_supervisor / om / do / vp.** These are never LifeLenz job titles
   (assignment-graph.js's own header: no roster job-title code exists for them). A stray LifeLenz
   code on a matched roster row never demotes an OM. VP was not in the owner's 7-group list but is
   in `buildEligibleRoster`'s `ELIGIBLE_ROLES`; it gets its own group after DO rather than being
   filed as Unclassified when its tier is known.
2. **Confirmed LifeLenz job code** for store level: 00641 → General Manager, 00647/00739 → Shift
   Manager, 10001 → Department Manager. LifeLenz is the HR system of record for the actual title, so
   it beats a store-level Meridian role (profile says `gm`, LifeLenz says Cert. Swing Mgr. → Shift
   Manager).
3. **Role fallback when the code is missing or unmapped:** `gm` → General Manager only. This is what
   makes profile-only / staff_assignment-only people (never synced from LifeLenz) group correctly.
4. **Unclassified otherwise** — 00671/10002 (real, unnamed, deliberately not guessed), unknown codes,
   and the `sm_am_dm` / `manager` roles. `sm_am_dm` collapses Shift/Assistant/Department Manager
   onto one ladder rung (backfill-staff-assignments-2026.mjs's header), so choosing Shift or
   Department for it would be a guess. **Open owner question:** should `sm_am_dm` with no LifeLenz
   code group as Shift Manager instead? It is a one-line change in `_ROLE_TIER_FALLBACK`.

## Why "direct reports" is same-store grouping, not a graph traversal

`assignment-graph.js` resolves exactly **one** winning holder per store target
(`currentHolderOfTarget`, latest start wins) and treats GM/AM/DM/SM as leaf assignees. GM, SM and
AS rows for a store all use `target_type:'store'` on the same target (see
`scripts/backfill-staff-assignments-2026.mjs`), so they **compete** — the graph cannot say "a GM and
four shift managers are all at 3708 right now". So:

- **GM tier:** direct reports = every other roster row at the same `loc` (unpadded compare) that is
  not itself GM-tier or a district role.
- **area_supervisor / om / do:** the existing graph, unchanged — `directTargetsOf()` (the "direct"
  primitive; `resolveScope` would be recursive and list every GM under a DO). A `person` target is a
  direct report by identity; a `store` target contributes that store's GM-tier roster lead(s).

**Known limitation (pre-existing data model, not fixed here):** because store targets compete, an
AS's own store rows lose to a GM/SM row with a later `start`, so `directTargetsOf(AS)` can return
fewer stores than the AS actually covers. That affects `resolveScope`/`whoOversees` everywhere, not
just this feature. Not worked around here on purpose — a second reports-to mechanism was explicitly
ruled out.

## Approval-routing suggestion

`suggestApprovalRouting(row, …)` **proposes, never writes** (same pattern as admin.js's
`applyPreset`). Returns null when: the person has no login; ANY person-level routing row exists
for them (explicit override always wins); the suggested approver has no login; or the person
already resolves to that approver today (no diff). Who is suggested:

- store-level non-GM → their store's GM-tier lead (with a login);
- GM tier → first AS/OM/DO/VP rung in `whoOversees(loc)`;
- AS/OM/DO → `nextOverseerOf` — which `resolveApprovalChain` **already** uses as its graph
  fallback, so in practice these produce no suggestion (no diff). Measured in the test, not assumed.

UI: GM+ cards show it under Direct reports with "Review in Routing →"; the Routing tab lists every
suggestion under "Suggested from org structure". "Pre-fill" only fills the existing add-step form
(scope=Individual, person, approver, step 1); only the unchanged "Add step" button saves, through
the same `saveTimeOffApprovalRoutingRow`.

## Invite from the main table

`sendRosterInvite(row)` extracted from `RosterInviteModal` — modal and per-row Invite both call it.
**Not changed:** Sync Exceptions' own "Invite" button still only writes the `'invited'` dismissal
and sends no email (pre-existing; the RosterInviteModal comment claims that gap was closed for both
entry points, but Sync's button never called the real send). Wiring it to `sendRosterInvite` is a
one-line change but sends real email from a button that currently doesn't — left as an owner call.

## Email/phone

Email was already in the row subtitle; phone was not. Both now on their own line
(`[data-contact]`), with "No email or phone on file" when neither exists.
