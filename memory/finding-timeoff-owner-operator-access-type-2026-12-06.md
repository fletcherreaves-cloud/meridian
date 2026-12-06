# Time Off: Owner/Operator label, Account Access Type rework, multi-location scope, calendar status, person drill-down clarity (2026-12-06)

Five owner-reported items, addressed in one pass since they all touch the same two files
(`src/views/time-off.js`) -- each confirmed against the live code before changing it, not guessed.

## Owner / Developer -> Owner / Operator (manual invite only)

`DEFAULT_ROLES`'s own `owner` label ("Owner / Developer", `src/engine/permissions.js`) is correct
everywhere else in the app -- in every other context the real owner-tier account is Fletcher, the
app's literal owner and developer. But `AddUserManuallyModal`'s Role picker (Time Off > Admin >
Users & Balances > "+ Add User Manually") is the ONE invite path for someone who never appears in
a LifeLenz/QSRSoft roster at all -- and the person most likely to need owner-tier access through
that specific path is a real business owner/operator (a franchise partner, a second trusted
operator per the beta-deployment plan), not "the developer." `MANUAL_ROLE_OPTIONS` now maps just
that one option's label to "Owner / Operator" in this one dropdown; the value sent to
`profiles.role` is still the same `'owner'` id and carries the same `OWNER_PERMS` tier.

## Account Access Type + a real, separate Time Off Admin grant

Owner's own question: *"if i sent an invite through there and wanted someone to have access to
only admin functions in the time off section would that be judged based on role selection?"*
Answer, confirmed by reading the code: no, never. `time_off_admins` is a completely separate
authority tier (`grantTimeOffAdmin`/`revokeTimeOffAdmin`, `src/lib/supabase.js`), independent of
`profiles.role`. Before this change the ONLY way to grant it was a separate step on the person's
Users & Balances row, after their account already existed -- `AddUserManuallyModal` had no path to
it at invite time at all.

**Important wrinkle, caught by re-reading the code rather than assuming the old investigation
still held:** earlier the same night a separate dispatch (RBAC lockdown, PR #2201) had already made
the modal's "App access" toggle (Full Meridian access / Time Off only) REAL -- it now writes an
explicit DENY-every-other-panel + ALLOW-time-off `panel_access_overrides` batch
(`buildTimeOffOnlyOverrideRows`/`savePanelAccessOverridesBatch`), not the deferred placeholder it
was when this investigation started. That meant the owner's literal suggested rename ("rework the
'Full Meridian access' button to read 'Time Off Only Admin', and 'Time Off only' to read 'Time Off
Only User'") would have silently overwritten a real, already-shipped feature's meaning with a
confusing, false label (an "Admin" option that doesn't restrict panel access, a "User" option that
does). Caught this before writing any code, and built the actually-coherent version instead:

- **"App access" renamed "Account Access Type"** -- label only, exactly as asked. The real
  lockdown toggle underneath (`access`: `'full'` | `'timeoff_only'`) is unchanged.
- **New, separate "Time Off Admin" toggle** (`grantAdmin` state, `SegmentedPills`: "Regular user" /
  "Time Off Admin") -- calls the real `grantTimeOffAdmin({ personId })` once the new profile is
  found, same honest-failure-surfacing pattern every other apply-step in this function already
  uses (role/store apply, panel lockdown). Independent of Account Access Type: either can be
  combined with either (e.g. "Time Off only" + "Time Off Admin" for an operator who should
  administer time off and nothing else).

## Store / scope: multi-select

Owner ask: *"need a way to assign store/scope to multiple locations that may not fit into current
patches and groupings."* `LocationSelector` already has exactly this (`multi: true`, dispatch
2026-11-02, "multi-select any combination of locations" -- already shipped on visit-readiness.js).
Added `multi: true` to `AddUserManuallyModal`'s own Store/scope `LocationSelector` call -- no new
component, no new resolution logic (`locationSelectorLocs()` already handles `level:'multi'`).

## Team Calendar: pending vs approved

Owner ask: *"something clear to differentiate on the calendar whether a request is pending or
approved."* The month-grid day-cell pills (`TeamCalendarTab`) always rendered solid-filled
regardless of status -- status was only visible after clicking into the day (`StatusPill` in the
detail modal). Approved keeps the solid fill; pending now renders as a dashed outline in the same
bucket color with the fill dropped. Added an Approved/Pending legend pair next to the existing
bucket-type + Blackout legend.

## Person drill-down modal: job title, location, reporting chain; clearer sync-section label

Two owner asks on the same screenshot:

1. *"this needs to be more clear as well. add job title and location and hierarchy for
   reporting."* The header's `roleLabelOf(person.role)` rendered a bare `"—"` for anyone with no
   Time Off account yet (`role` is `null` there) -- e.g. the screenshot's Aliyah Richardson,
   who'd never signed in. Her real LifeLenz job title (`jobTitleCode` -> `resolveJobTitleByCode()`,
   already used elsewhere in this file at the roster-row level) was on hand the whole time; the
   header now falls back to it instead of the dash. Added an explicit Job title / Location /
   Reports to info line -- the reporting chain reuses `whoOversees()`
   (`src/engine/assignment-graph.js`), the SAME `staff_assignments`-backed oversight walk every
   Approvals/oversight check in this app already runs; wrapped in try/catch since a cyclic or
   malformed graph throws `AssignmentCycleError`, and a bad org-chart row elsewhere should degrade
   this one section quietly, not crash the whole modal. Required threading `staffAssignments`
   (already loaded in `TimeOffPanel`'s state) into `PersonDrilldownModal` as a new prop -- it
   wasn't passed before.
2. *"Where it says Account & sync (admin only) > what does that mean."* The label said neither
   WHAT it held nor WHY only admins see it. Reworded to a plain content title ("LifeLenz Roster
   Sync") with its own explicit "Visible to admins only" line, instead of a cryptic parenthetical
   bolted onto an unclear name.

## Verification

- `src/__tests__/dispatch-time-off-admin-ia-reports-2026-12-06.test.js`: 6 new tests (Owner /
  Operator label + admin exclusion unchanged, multi-select picker present, Account Access Type
  label, Time Off Admin grant wiring -- picked/not-picked/failure-surfaced).
- `src/__tests__/dispatch-time-off-team-calendar-2026-12-06.test.js`: reworded the stale "Account &
  sync" assertions to the new label/line; added job-title-fallback + reporting-chain tests for
  `PersonDrilldownModal`, and a pending-vs-approved pill-style test for `TeamCalendarTab` (pins
  "today" into December 2026 via `vi.setSystemTime` so the fixture's dates land in the rendered
  month regardless of when the suite actually runs).
- Full suite (1015 files / 9504 tests) + build clean, entry-chunk budget within range.

## Still open (not touched by this pass -- tracked separately)

A much larger owner ask arrived the same night: Reports > Utilization's scope-selector "Operator"
tier is mislabeled (it currently maps to State/OK-FL, when the app already has a REAL, dedicated
"Operator" concept -- franchise owner/operators like Ryan Thorley, Gary Mornhinweg, Rick/Kathy
Thorley, Jacob Thorley -- via `operatorGroups()`/`operatorOf()`, dispatch #224, `constants.js`),
"Organization" should be the McDOK/Emerald Arches choice instead, plus new DO/OM tiers are wanted
(to surface Ashley Podroza/Brad Denley/Hugh Bonner's oversight of supervisors while Brad still
shows under his own AS-level patch too), plus a search box as these lists grow. Real, separate
engineering work -- not folded into this pass. Known blocker worth flagging before building it:
`DEF_SETTINGS.omGroups` is an empty scaffold (no OM territory seeded for Ashley anywhere in the
authoritative constants.js data yet) -- but `management.js`'s GroupsEditor ("Operations Manager (OM)
Groups") already exists for the owner to populate this himself in Settings, live, no code needed
for that half.
