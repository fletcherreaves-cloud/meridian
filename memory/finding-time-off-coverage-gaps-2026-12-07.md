# Time Off Teams -- Coverage Gaps: what counts as "covered"

> Builds on `memory/plan-time-off-teams-2026-12-07.md` (schema/UI) and
> `memory/plan-time-off-teams-enforcement-2026-12-07.md` (the RLS enforcement layer). This file is
> about a single follow-on UI addition: a "Coverage Gaps" section inside the Teams tab
> (`AdminRoutingTab`, `src/views/time-off.js`), landed the same night both tables are still
> essentially empty while the owner populates real assignments by hand.

## The ask

Both `time_off_approval_routing` and `time_off_temp_coverage` are empty. The owner wants a quick
way to see which stores (or patches) still have **no active Primary approver**, so he can fill
gaps systematically instead of guessing which ones he's already covered.

## The one real decision: does the org-wide default count as "covered"?

**Chosen: yes, the org-wide default (`loc`/`person_id`/`patch` all null, `step_order === 1`)
counts as real coverage** -- but it is tracked and shown as its own distinct category, never
silently folded into either "fully covered" or "gapped."

Why: a brand-new system with zero store/patch-specific rows but one org-wide default row is
*functionally* covered -- every request still resolves to a real Primary approver, per
`resolveApprovalChain`'s own documented precedence (temp coverage > person > store > patch > org
default). Flagging every one of the 27 stores as "100% gapped" the moment a single org-wide
default exists would be noisy and wrong -- it would tell the owner to go fill in 27 rows he
doesn't need to fill in, when the actual open work is "nothing specific exists yet, is that
intentional for this store or did I forget it."

But collapsing the distinction the other way (treating "has the org default" as identical to "has
its own specific team") would hide a real, different piece of information: whether a *particular*
store or patch has been deliberately set up yet, versus just inheriting whatever catches
everything else. The owner explicitly asked for a way to track which ones he's "already covered"
in the sense of *having done the work for that store* -- not just "would a request technically
resolve."

So the UI shows **three buckets**, not two:

| Bucket | Meaning | In the `noCoverage` gap list? |
|---|---|---|
| `specific` | A store-level row, a patch-level row covering this store, or active temp coverage | No |
| `default` (`defaultOnly`) | Nothing store/patch-specific, but an org-wide default row exists | No -- shown in a separate, explicitly labeled toggle view |
| `none` | Nothing resolves at all -- not even an org default | **Yes -- the real gap** |

A `SegmentedPills` toggle switches between "No coverage at all" (`none`, the default view, since
that's the urgent list) and "Org-wide default only" (`default`) -- a named, visible distinction
per the dispatch's own instruction, not a silently-picked interpretation.

## What counts as a match, per the dispatch's own listed scope

Deliberately **narrower** than `resolveApprovalChain`'s full resolution order: this question is
"does this STORE have an approver," not "who approves for this specific requester." The dispatch's
own wording lists exactly: a store-level `loc` match, a patch-level `patch`/`patch_locs` match, the
org-wide default triple-null row, or active temp coverage. **Person-level routing rows do not
count** -- a person-scoped override (`time_off_approval_routing.person_id` set, or
`time_off_temp_coverage.scope_type === 'person'`) answers "who approves for one specific person,"
which says nothing about whether the *store* as a whole has a Primary approver. This is a
deliberate narrowing, not an oversight: `resolveApprovalChain` is correct to check person-level
first for an actual request (that specific requester IS covered by their personal override), but
"does store X have a team" and "does person Y have an override" are different questions, and
conflating them would under-report real gaps (a store could look "covered" purely because one
person who happens to work there has an unrelated personal override) or over-report them.

A patch-level row matches a store two ways, OR'd: the **live** `patchByLoc` lookup (the same
`buildLocationHierarchy()`-derived map every other patch resolution in this codebase already
reads, so a patch whose real membership changed since the row was saved still resolves correctly
today), OR the row's own stored `patchLocs` snapshot (written at save time -- see
`schema-time-off-teams-enforcement-2026-12-07.sql`'s own tradeoff note: Postgres's
`is_active_time_off_approver()` has no live copy of patch membership to check against, so the
resolved list travels with the row). Checking both means a store the row covers by *either*
definition shows as covered, rather than gapping a store whose patch membership moved since the
row was saved but whose stale snapshot (or the live tree) still names it.

## Implementation

- **`src/engine/time-off.js`**: `storeCoverageStatus(loc, {routingRows, tempCoverageRows,
  patchByLoc, asOfDate})` -> `'specific' | 'default' | 'none'`, and `computeCoverageGaps(locs,
  {...})` -> `{rows, noCoverage, defaultOnly, specific}` (each an array of locs). Pure, no
  Supabase I/O, same split as the rest of this file. Deliberately **not** implemented as a call to
  `resolveApprovalChain()` per store -- that function resolves for a *request* (a specific
  person + their loc) and its person-level tier answers the wrong question for this purpose (see
  above). Instead it reuses the exact same field semantics (`isTempCoverageActive`, the
  patch/patchLocs OR, the triple-null org-default test) so there is no second definition of "what
  counts as a match" to drift out of sync with `resolveApprovalChain` -- only a second, correct
  definition of "whose coverage counts for a whole store," which is the actual ask.
- **`src/views/time-off.js`**: `AdminRoutingTab` computes `gaps = computeCoverageGaps(ALL_LOCS,
  {routingRows: routing, tempCoverageRows: tempCoverage, patchByLoc: _patchByLoc})` via
  `useMemo` keyed on `[routing, tempCoverage]` -- both are props this tab already receives and
  re-renders on, so the section updates live as the owner adds real Teams rows, with no separate
  fetch. Grouped by patch (via the same `_patchByLoc`/`_locTree.patches` every other patch
  resolution in this file reads) for display, with a "No patch assigned" bucket for any store
  `_patchByLoc` doesn't map (shouldn't happen for a real store today, but fails safe rather than
  dropping it from the list).
- **"Add assignment →"**: `prefillStoreGap(loc)`/`prefillPatchGap(patchId)` call the exact
  same `setScope`/`setLoc`/`setPatch`/`setPersonId`/`setApproverPersonId` state setters the
  existing "Add a team assignment" form (`addRow`) already owns -- not a second copy of the form's
  state. Deliberately leaves the approver blank (unlike the "Suggested from org structure" card,
  there is no candidate approver to suggest for a pure gap).

## Tests

`src/__tests__/dispatch-time-off-coverage-gaps-2026-12-07.test.js`:
- Pure-engine tests for `storeCoverageStatus`/`computeCoverageGaps` covering: no coverage at all,
  org-default-only, store-specific (even alongside a default), patch-specific via both
  `patchByLoc` and a stale `patchLocs` snapshot, active vs. expired temp coverage, and the two
  deliberate non-matches (person-level rows, Secondary-only/step 2 rows).
- Render-level tests against `AdminRoutingTab`, using **real store/patch data** (measured directly
  via `buildLocationHierarchy()` + `INV_ORG_COORDS`, not assumed from a stale comment elsewhere in
  the codebase -- see the fixture's own guard that throws if store 3708's real patch membership
  ever changes): a store with no routing/temp-coverage row renders as a gap; a store with a real
  Primary step never appears in either gap view; a store covered *only* by the org default proves
  the chosen three-bucket definition (absent from "No coverage at all," present only after
  toggling to "Org-wide default only"); clicking "Add assignment →" (store and patch
  variants) actually pre-fills the real add-step form's `<select>`s; and a live-prop-update test
  (new `routing` array via re-render, no remount) proves the section recomputes without a fetch.
