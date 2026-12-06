# Time Off admin tabs: Reports + Settings consolidation (2026-12-06)

> Same-night follow-up to the earlier flat-tab restructure (`memory/plan-visual-design-language-2026-12-06.md`
> covers the broader visual-language decision this reuses). Owner, this round, verbatim:
> "for the tabs on admin, let's add sync exceptions to reports, and put routing and policies
> under a settings tab" -- and then, following up the same evening when it hadn't landed yet:
> "reports and settings still not consolidated? also, in settings come up with a way to better
> separate the various settings so they dont appear to run on with one another."

## What changed

`visibleTimeOffTabs()` (`src/views/time-off.js`) now returns 6 flat peer tabs for an admin,
not 8:

```
request, calendar, approvals, users, reports, settings
```

(`sync`, `routing`, `policies` are gone as top-level ids -- their functionality is not gone,
just re-parented.)

### Sync Exceptions -> a sub-section of Reports

`AdminReportsTab` grew its own `UnderlineTabs` sub-nav: **Utilization** (the original
scope/KPI/export content, now under a `PageTitle` of "Utilization" instead of "Reports" so the
word isn't duplicated) and **Sync Exceptions** (renders the existing `AdminSyncTab` unchanged --
detection via `detectSyncExceptions()`, dismiss/invite/deactivate/reactivate/undo all untouched).
The sub-nav's "Sync Exceptions" label carries a live `· N` count, computed the same way
`AdminUsersTab`'s own exception banner already does (never a second detection implementation).

A `jumpTo` prop (`{ section: 'sync' }`, a fresh object each time so repeat clicks still re-fire
the effect) lets a caller land directly on the Sync Exceptions sub-section instead of just the
Reports tab's default. Both of the app's existing "-> Review exceptions" links (Approvals' admin-
landing banner, Users & Balances' exception banner) now go through one shared shell callback,
`goToSyncExceptions()`, which sets that jump signal and switches the shell to the `reports` tab
in the same call.

### Routing + Policies -> one Settings tab

The former `AdminPoliciesTab` (one long vertical stack: Grant & Carryover form, inlined
`AdminBlackoutsTab`, a Time Off Admins list -- almost no visual separation between any of them)
is split into two new standalone components:

- `AdminGrantCarryoverTab({ policies, onChanged })` -- just the annual-grant/carryover/proration
  form, unchanged logic.
- `AdminAdminsListTab({ admins, roster })` -- the "who has Time Off admin rights" list, unchanged
  logic, now rendered as proper `Avatar` + name + `StatusPill` rows (house visual language)
  instead of a plain text line.

A new `AdminSettingsTab({ policies, routing, blackouts, admins, roster, onChanged,
staffAssignments, prefill })` is the Settings tab's shell: an `Eyebrow`/`PageTitle` header, then
an `UnderlineTabs` sub-nav over four domains --

```
Grant & Carryover | Blackout Dates | Time Off Admins | Routing
```

-- each rendering its own component (`AdminGrantCarryoverTab`, the existing unchanged
`AdminBlackoutsTab`, the new `AdminAdminsListTab`, the existing unchanged `AdminRoutingTab`).
`AdminRoutingTab`'s own exported signature and its `prefill`-application `useEffect` are
untouched -- `AdminSettingsTab` just forwards the shell's `routingPrefill` state through, and
adds one more `useEffect` of its own (`if (prefill) setSection('routing')`) so a routing
suggestion from Users & Balances still lands on the right sub-section AND pre-fills the form,
exactly as before this pass.

## Why a sub-nav (`UnderlineTabs`), not an accordion or a bare section-header scroll

The task asked for "a way to better separate the various settings," explicitly leaving the
pattern choice open. `UnderlineTabs` was picked over an accordion or stacked section headers
because:

- It's the *exact* same component this file already uses one level up for the top-level admin
  tabs (`src/components/PersonBadge.js`), so Settings and Reports both getting a second-level row
  of it reads as one consistent idiom, not a third new widget.
- Routing and Blackout Dates in particular each already carry their own non-trivial form + a
  list/chain-diagram section. Showing all four domains open at once (an accordion with everything
  expanded, or a continuous scroll with just header labels) would just recreate the original
  "everything runs together" problem one level down -- the owner's actual complaint was about
  things *visually running into each other*, and a sub-nav is the only one of the three options
  that puts a hard page-level break between domains rather than a soft visual one.
- No new shared component was needed -- `check whether a helper exists before writing one`
  (CLAUDE.md Dev Rules) was satisfied by reusing `UnderlineTabs` as-is.

## Call-site changes in `TimeOffPanel` (the shell)

- Added `reportsJump` state + `goToSyncExceptions()` callback (sets `{section:'sync'}` and
  switches `tab` to `'reports'` in one call). Both `ApprovalsTab`'s and `AdminUsersTab`'s
  `onGoToSync` props now point at this one callback instead of each hand-rolling
  `() => setTab('sync')`.
- `AdminUsersTab`'s `onSuggestRouting` now does `setTab('settings')` instead of
  `setTab('routing')` (the id no longer exists); `routingPrefill` state and its propagation are
  otherwise unchanged.
- `AdminReportsTab`'s shell call site gained `accountStatus`, `dismissals`, `statusChanges`,
  `onChanged`, `onOpenPerson`, `jumpTo` -- all values the shell already had in state for other
  tabs, nothing newly fetched.
- `tab === 'sync'` and `tab === 'routing'` render lines removed; `tab === 'policies'` became
  `tab === 'settings'` rendering `AdminSettingsTab`.

## What did NOT change

- `AdminSyncTab`'s own detection, dismiss/invite/deactivate/reactivate/undo logic -- byte-for-byte
  the same function, just called from inside `AdminReportsTab` instead of directly from the
  shell.
- `AdminRoutingTab`'s and `AdminBlackoutsTab`'s exported signatures, their own internal state, or
  their own render logic. `AdminRoutingTab` is still exported (a sibling test,
  `time-off-tiers-direct-reports.test.js`, mounts it directly with `{ routing, roster, onChanged,
  staffAssignments }` -- unaffected by this reorg since its own props contract didn't move).
- Any Supabase schema, RLS, or data-loading. This is a pure client-side tab/IA reorganization
  over data `TimeOffPanel.loadAll()` already fetched for the old tab set.

## Known concurrent-PR overlap (handled, not avoided)

A separate same-night PR was landing real Edit capability on `AdminBlackoutsTab` (exporting it,
adding an Edit button, threading a real row `id` through `saveTimeOffBlackoutDate`) and a fix to
`RosterInviteModal` (show every manager+ roster row, grey out "Already has an account" instead of
hiding it), independently of this dispatch. This pass did not avoid touching the files those
land in -- `AdminBlackoutsTab`'s call site moved from the old `AdminPoliciesTab` into the new
`AdminSettingsTab` -- but it did not revert, simplify away, or re-implement either of that PR's
features; the merge conflict (if any) is between two call-site moves/renames, not a logic
collision, and is left for the coordinator per that PR's own heads-up.

## Tests

One pre-existing test asserted the full 8-id tab list and was updated to the 6-id list
(`src/__tests__/dispatch-time-off-admin-ia-reports-2026-12-06.test.js`, "an admin sees every flat
peer tab..."). Every other test across the Time Off suite (258 tests, 10 files) passed
unchanged -- none of them hardcoded the removed `sync`/`routing`/`policies` ids, since they
either test pure engine functions, test `AdminRoutingTab`/`AdminUsersTab`/`AdminReportsTab`
directly with explicit props (not through the shell's tab-switch), or only assert membership
(`toContain('users')`/`not.toContain('reports')`) rather than the exact full list.
