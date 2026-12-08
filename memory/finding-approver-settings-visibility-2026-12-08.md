# Time Off: approver read-only Settings visibility (2026-12-08)

> Owner's live ask, verbatim: "Note that we will need to determine what approvers can and can't
> see in settings. Need to get this right. You can do it if you want and make it happen." Opened
> as a **draft** PR per his own instruction (he was going to sleep, signs off in the morning) --
> never merged by this dispatch.

## What was measured first (before deciding anything)

1. **`AdminSettingsTab`** (`src/views/time-off.js`) has four sub-sections: `grant`
   (`AdminGrantCarryoverTab`), `blackouts` (`AdminBlackoutsTab`), `admins`
   (`AdminAdminsListTab`), `routing` (`AdminRoutingTab`). Read all four fully before writing any
   code.
2. **`ApprovalsTab` already has a partial, narrower answer to this** -- `blackoutOverrideInfo()`
   (same file, header comment around the "blackout-conflict banner" note) computes whether the
   **one pending request currently being decided** falls inside a blackout window, whether this
   specific approver is senior enough to override it (`roleLevel(me.role)` vs. the window's own
   `requiresLevel`), and who else is off the same dates. This is real, already-shipped coverage --
   but it is scoped to a single request's own dates, not a general "what's the policy" view. An
   approver still had no way to browse the full blackout calendar, or to see carryover/accrual
   rules or the vacation-lockdown message/status, before deciding. **Confirmed this is a real gap,
   not a duplicate build** -- `grep`ed every use of `policies` inside `ApprovalsTab`'s own body:
   the prop is threaded through only for `fmtDaysCount`/`fmtDaysAmount` display-unit formatting,
   never rendered as a policy summary.
3. **The DB already permits this read for every signed-in user, admin or not.** `time_off_policies`,
   `time_off_blackout_dates`, `time_off_admins`, `time_off_approval_routing`, and
   `time_off_benefit_tiers` all carry a `"... : public read" ... for select using (true)` RLS
   policy (`supabase/schema-time-off.sql`, `schema-time-off-benefit-tiers-2026-12-07.sql`); writes
   stay locked to Time Off Admins at the DB level, unchanged. `TimeOffPanel`'s own `loadAll()`
   already fetches all of these for every viewer on every load, regardless of role -- confirmed by
   reading the `Promise.all([...])` call directly, not inferred. **This dispatch is a pure UI-layer
   visibility change. No schema/DDL, no RLS change, no new Supabase read.** (Which also means this
   was never a Tier C item under the self-maintenance framework -- it's additive UI gating over
   data that was already being fetched and was already DB-readable.)

## The RBAC decision (the actual ask)

A non-admin approver (`iOversee && !isAdmin` -- resolved via `whoOversees`/the reports-to graph,
exactly the same population that already gets the `approvals` tab) now also gets a `settings` tab,
but it renders **read-only** and **restricted to two of the four sub-sections**:

| Sub-section | Approver sees it? | Why |
|---|---|---|
| Grant & Carryover | **Yes, read-only** | Accrual rules (per-title benefit guide + org-wide default), carryover rule/cap, proration method, display units, and the vacation self-service lockdown toggle state + its employee-facing message -- exactly what's needed to judge whether a request is consistent with policy. |
| Blackout Dates | **Yes, read-only** | The full blackout calendar (dates, scope, reason, override level) -- `blackoutOverrideInfo()` already tells an approver about a conflict on the ONE request in front of them; this is the general list so they can plan ahead and sanity-check it themselves. |
| Time Off Admins | **No** | Purely administrative (who holds the `time_off_admins` grant) -- zero bearing on judging a time-off request. No approver-facing use case. |
| Teams (approval routing / temp coverage) | **No** | This is the one I'd flag hardest for owner review if he disagrees: it's not just "noise," it's a **real conflict-of-interest risk**. An approver who could see -- and especially one who could later be given any edit path into -- their own routing chain could effectively route requests away from an approver they don't want deciding them, or add themselves as a backup/temp-coverage approver for someone they oversee. Keeping it fully admin-only (not even read-only) avoids that question entirely rather than drawing a line inside it. |

Full admins (`isAdmin`) keep seeing and editing everything, completely unchanged -- every new
`readOnly` prop on every affected component defaults to `false`, and admin behavior was verified
unchanged (see Testing below).

### Why read-only, not just "show the two sections with the same editable UI"

An approver has no DB-level write grant on `time_off_policies`/`time_off_blackout_dates` (those
stay `admin write` policies) -- so offering the same Save/Add/Edit/Remove controls would dangle
actions that fail at the RLS layer, which is exactly the kind of UX this repo's Dev Rules already
warn against ("the trigger enforces, the UI just doesn't dangle an action nobody can actually
take" -- `blackoutOverrideInfo`'s own header comment states the identical posture). So the two
affected components (`AdminGrantCarryoverTab`, `AdminBlackoutsTab`) each take a new `readOnly`
prop (default `false`) and render a plain, non-interactive summary instead of their normal forms
when it's `true`.

## Implementation

- **`AdminBlackoutsTab({ blackouts, onChanged, readOnly = false })`** -- every hook the component
  owns is still called unconditionally (rules-of-hooks); a single early `if (readOnly) return
  (...)` placed right after the last hook renders the same list table with no add/edit form and no
  per-row Edit/Remove buttons. `readOnly` omitted/false is untouched -- same code path as before
  this dispatch, byte-identical behavior.
- **`AdminGrantCarryoverTab({ policies, onChanged, benefitTiers = [], readOnly = false })`** --
  same pattern: an early return (after every hook, before the first handler function is even
  defined) renders the vacation-lockdown status + message, the per-title benefit guide table, the
  org-wide default figures, and the carryover/proration/display-unit summary, read straight off
  the `policies` prop (not the component's own local `form` state, since that state exists only to
  support editing and is irrelevant to a pure read-only render).
- **`AdminSettingsTab`** gets `readOnly = false`. When `true`: the `UnderlineTabs` sub-nav is
  built from a new `APPROVER_SETTINGS_SECTIONS` (filtered to `grant`/`blackouts` only, so `admins`/
  `routing` never even appear as clickable labels -- not just unrendered content behind a tab that
  exists), a small info `Banner` explains the read-only state, and `admins`/`routing` content is
  additionally guarded with `!readOnly &&` as a defensive second layer (in case `section` state
  ever held one of those ids). `readOnly` is threaded down into both `AdminGrantCarryoverTab`/
  `AdminBlackoutsTab`.
- **`visibleTimeOffTabs({ isAdmin, iOversee, iManageDirectReports })`** -- `settings`'s gate
  changed from `isAdmin &&` to `(isAdmin || iOversee) &&`, mirroring the existing `approvals` gate
  one line above it.
- **`TimeOffPanel`'s own render** -- the `tab === 'settings'` call site's gate changed from
  `effectiveAdmin` to `(effectiveAdmin || iOversee)`, and passes `readOnly: !effectiveAdmin` into
  `AdminSettingsTab`. Using `effectiveAdmin` (not the real `isAdmin`) means this correctly
  interacts with the Employee/Admin preview toggle and the View As Role sandbox (next section) with
  no further changes needed anywhere.

## View As Role sandbox -- verified working, no engine changes needed

The task asked me to check this explicitly. `viewAsSimState`/`inSimScope` (engine/time-off.js) and
`TimeOffPanel`'s own `effectiveAdmin = isAdmin && !viewingAsEmployee && !simulating` /
`iOversee = simRequests.some(...)` were **already** exactly what's needed here, with zero changes:
simulation only ever runs for a *real* admin (`viewAsSimState` requires `isAdmin` true), so
"View as GM" always has `effectiveAdmin === false` regardless of the real admin's own role, and
`iOversee` is computed over `simRequests` (filtered to the simulated scope) against the simulated
`meView`. That means:

- **"View as GM" scoped to a store with a pending request from someone else** → `iOversee` is
  true, `effectiveAdmin` is false → Settings tab appears, `readOnly: true`.
- **"View as GM" with nothing pending in that scope** (or the only request in scope is the
  simulated viewer's own) → `iOversee` is false → Settings tab (and Approvals) don't appear at
  all, same as a real GM with no oversight would see.

Verified both scenarios through the real `TimeOffPanel` component (not just the pure helpers) in
the test suite below -- this is how the owner can verify the result himself in the morning, from
his own real admin login, without needing a second test account.

## Judgment calls for the owner to revisit

1. **Teams/routing excluded entirely, not even read-only.** This is the one call above I'd most
   want checked against his own mental model -- I treated "could later be given write access to
   their own routing" as reason enough to withhold read access too, rather than trusting that a
   read-only Teams view could never itself be a conflict-of-interest vector. If he disagrees, Teams
   can get the same `readOnly` treatment the other two sections already have -- the plumbing
   (`AdminRoutingTab` itself) would need its own `readOnly` prop added, which this dispatch did NOT
   do (deliberately narrower scope, to keep this additive and low-risk for a draft he hasn't seen
   yet).
2. **The per-title benefit guide is shown under "Grant & Carryover," not hidden.** The dispatch's
   own wording said "accrual rules" -- I read that as including the real per-title table (the
   actual policy, not just the org-wide fallback number), since that's what an approver would need
   to sanity-check e.g. "does this person's title actually accrue that much." If the owner considers
   job-title-level accrual detail too granular for an approver, the fix is narrowing
   `AdminGrantCarryoverTab`'s readOnly branch to drop that one card, not an architecture change.
3. **Settings tab label stays "Settings" for both audiences** (not renamed to something like
   "Policies" for an approver) -- the Eyebrow line above it already says "Approver · View only" vs
   "Admin," which felt like enough of a signal without adding a second tab-bar vocabulary.

## Testing

`src/__tests__/dispatch-approver-settings-visibility-2026-12-08.test.js` (11 tests, new):
`visibleTimeOffTabs` pure-rule coverage; `AdminBlackoutsTab`/`AdminGrantCarryoverTab` readOnly
render assertions (no inputs, no Save/Add/Edit/Remove, correct summary content) alongside an
explicit "readOnly omitted is unchanged" assertion for each; and the full `TimeOffPanel` +
View-As-Role render-level proof described above (mounting the real component, not just the pure
pieces, per this repo's "would this survive a revert of the WIRING" standing rule).

One existing test updated:
`src/__tests__/dispatch-time-off-admin-ia-reports-2026-12-06.test.js`'s `visibleTimeOffTabs`
describe block had a test asserting a non-admin overseer's tabs were exactly
`['request', 'calendar', 'approvals']` -- that assertion described the OLD, now-intentionally-
changed behavior, so it was updated to `['request', 'calendar', 'approvals', 'settings']` with a
comment pointing back here.

Full suite (`npx vitest run`) and `npm run build` both run clean -- see the PR body for the exact
counts at push time.
