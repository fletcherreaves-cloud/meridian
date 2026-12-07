# Time Off Teams -- real approval-authorization enforcement

> Builds directly on `memory/plan-time-off-teams-2026-12-07.md` (the Teams schema/UI itself --
> read that first). This file covers ONLY the follow-up: making Teams/temp-coverage a REAL
> Approve/Deny authorization boundary, not just an informational label.

## Why this exists, and why it's a separate pass

The original Teams build (same night, earlier dispatch) deliberately shipped with Teams staying
informational -- `profiles.accessible_locs` via `public.my_locs()` stayed the one real gate on
who can actually decide a request. That dispatch's own report correctly declined a MID-BUILD
instruction to flip that boundary, because the instruction arrived relayed through the
coordinating agent, not directly from the owner in that conversation -- and a relayed "the owner
said X" is never the same as the owner saying X. That refusal was right.

What changed: the owner then said, directly, in the live conversation with the coordinating
session: **"Close the real gap > let's go this route for sure."** That is first-party
confirmation, not a relay -- so the coordinating session built this layer itself, directly, rather
than re-dispatching the same instruction to another station.

## Design: additive, not a replacement

`time_off_approval_routing`/`time_off_temp_coverage` were both empty at the time this shipped (the
owner populates real Teams assignments by hand, after this merges). Replacing the
`accessible_locs`-based grant outright would have locked every current approver out of every
request the moment this deployed. So the new grant is a SECOND path, OR'd with the existing one --
either alone is sufficient:

1. **Existing path (unchanged):** `person_id = auth.uid()` (self) OR `my_locs()` unrestricted OR
   the request's `loc` is in the caller's `accessible_locs`.
2. **New path:** the caller is named as the ACTIVE Primary or Secondary approver
   (`time_off_approval_routing`, `step_order` 1 or 2 only -- deeper legacy escalation steps stay
   informational, matching the Teams UI's own Primary/Secondary framing) OR an ACTIVE
   temp-coverage approver (`time_off_temp_coverage`, today between `start_date`/`end_date`) for the
   request's person, store, or patch scope -- **regardless of the caller's own `accessible_locs`.**

This is the actual problem being solved: a named Teams approver who has no `accessible_locs`
overlap with a scope could not act on it before. Now they can, without touching anyone else's
existing ability to approve.

## Schema (`supabase/schema-time-off-teams-enforcement-2026-12-07.sql`, run live via the Supabase
Management API in this session)

- **`patch_locs text[]`** added to both `time_off_approval_routing` and `time_off_temp_coverage`:
  the resolved store list for a patch-scoped row, written CLIENT-SIDE at save time from the same
  `buildLocationHierarchy()`/`_locTree.patches` every other patch picker in the app already reads
  (`src/components/PanelControls.js`). Postgres has no independent copy of `INV_ORG_COORDS`/
  `supervisorOf()` to resolve "which stores are in patch X" on its own, so the resolved list
  travels with the row instead. Tradeoff, stated plainly: this array goes stale if the org's real
  patch membership changes later and the row isn't re-saved -- the same re-save-on-org-change
  tradeoff every other routing row already carries, not something this migration tries to solve
  with a live DB-side patch mirror.
- **`public.is_active_time_off_approver(p_loc text, p_person_id uuid) returns boolean`** --
  `SECURITY DEFINER`, `search_path = public`, `STABLE`, same house pattern as `public.my_locs()`/
  `public.is_time_off_admin()`. Checks the two tables above for a row naming `auth.uid()` as
  approver/coverer for the given scope. Wrapped by every caller as
  `(select public.is_active_time_off_approver(...))` for the same InitPlan-once-per-statement
  reasoning `public.my_locs()`'s own comment documents.
- **4 policies extended** (dropped and recreated with the added `OR (select
  public.is_active_time_off_approver(...))` clause, everything else unchanged):
  `time_off_requests: self or overseer read`, `time_off_requests: self or overseer update`,
  `time_off_approval_steps: via parent request`, `time_off_approval_steps: overseer decide`.

## A real bug this pass found and fixed: `enforce_time_off_balance()` was not `SECURITY DEFINER`

Found live, during verification, not by inspection. `enforce_time_off_balance()` (the trigger on
`time_off_requests` that enforces the balance floor and books `used_days` on approval) runs its
own internal `select`/`update` against `time_off_balances` under the ACTING user's own RLS
visibility, because the function was plain (not `security definer`). This was invisible under the
old world because every real "overseer" grant was `accessible_locs`-based, and `accessible_locs`
covering a request's `loc` always also covered the balance row (same `loc`) -- so the trigger's
internal query always happened to see the row it needed, by coincidence of the old grant's shape,
not by design.

A Teams-only approver (granted via `is_active_time_off_approver()`, deliberately NOT via
`accessible_locs`) breaks that coincidence: their `accessible_locs` has no reason to cover the
request's store. Verified live, in a rolled-back transaction, BEFORE this fix: a Teams-approver
update that correctly passed the new `time_off_requests` RLS gate then failed INSIDE this trigger
with `"No vacation balance on file for <id> in <year>"` -- not because the balance was missing
(it was right there, inserted moments earlier in the same transaction), but because RLS hid it
from the trigger's own query once the acting role's `accessible_locs` didn't cover it. Added
`security definer set search_path = public` to the function (same shape as every other
cross-cutting function in this schema) and re-ran the identical scenario: it now books the
balance correctly. This fix is **already live** (run via the Management API in this session,
confirmed via `pg_proc.prosecdef`), independent of whether the owner ever asks for patch_locs to
be populated -- it's a correctness fix, not a Teams-specific feature.

## Live verification (all inside rolled-back transactions; `select count(*)` confirmed `0` stray
rows afterward both times -- nothing left in the real tables)

Simulated as specific users via `set local role authenticated; set local
request.jwt.claim.sub = '<uuid>';` against the real, already-applied policies and function --
the standard Supabase RLS-testing idiom, not a mock. Four throwaway `auth.users`/`profiles` rows
(ids `00000000-0000-4000-8000-00000000000{1,2,3}` and `...004`/`...005`), a throwaway
`time_off_balances` row, and throwaway `time_off_requests`/`time_off_approval_routing`/
`time_off_temp_coverage` rows, all inside `begin; ... rollback;`.

**Store-scoped primary approver** (`time_off_approval_routing`, `loc='1111111'`, `step_order=1`,
approver's own `accessible_locs=['2222222']` -- deliberately NOT covering the request's store):

| check | result |
|---|---|
| approver can SELECT the request | 1 row (yes) |
| approver's UPDATE to `approved` takes effect | yes |
| the balance's `used_days` is actually booked (proves the trigger fix, not just the outer gate) | yes |
| a stranger (unrelated `accessible_locs`, no Teams row at all) can SELECT the same request | 0 rows (correctly blocked) |

**Patch-scoped temp coverage** (`time_off_temp_coverage`, `scope_type='patch'`, `patch_locs`
containing the request's store, NO permanent routing row at all for this request -- the temp
grant is the ONLY path):

| check | result |
|---|---|
| coverer can SELECT within the active date window | 1 row (yes) |
| coverer's UPDATE to `approved` takes effect | yes |
| same coverer can SELECT once the window is moved entirely into the past | 0 rows (correctly expired) |

## What's deliberately still the same

- `src/views/time-off.js`'s `canDecide` -- **unchanged, and doesn't need to change.** It was
  already `r.status === 'pending' && r.personId !== me?.id`, with no separate client-side scope
  check -- the actual authorization boundary has always been 100% server-side (RLS), and
  `loadTimeOffRequests()` has no client-side location filter layered on top. So once RLS grants a
  Teams-named approver SELECT access, their pending request shows up in `ApprovalsTab`'s own
  `requests` state automatically, and the existing Approve/Deny buttons just work -- no UI
  component needed to change for the enforcement itself to take effect. (The Teams UI already
  built in the base dispatch -- the Teams management screen -- is the only UI surface this
  feature needed.)
- The non-blocking `accessible_locs` consistency warning badge from the base Teams build stays
  exactly as it was: still useful (an approver might also want to SEE the request through the
  normal Reports/dashboard surfaces, which still needs real `accessible_locs` coverage), just no
  longer the enforcement mechanism it never actually was.

## Files touched

- `supabase/schema-time-off-teams-enforcement-2026-12-07.sql` -- the DDL (patch_locs columns, the
  new function, the 4 policy updates, the `enforce_time_off_balance()` fix), run live.
- `src/lib/supabase.js` -- `patchLocs` threaded through `loadTimeOffApprovalRouting`/
  `saveTimeOffApprovalRoutingRow`/`loadTimeOffTempCoverage`/`saveTimeOffTempCoverageRow`.
- `src/views/time-off.js` -- both save call sites (`AdminRoutingTab`'s `addRow`,
  `AdminTempCoverageSection`'s `save`) now resolve and pass `patchLocs` from the same `_locTree`
  they already read for the patch picker.
- `src/__tests__/dispatch-time-off-teams-enforcement-2026-12-07.test.js` -- covers the
  `patchLocs` passthrough on both save functions (store/person scopes send `null`; patch scope
  sends the resolved array) and that both load functions map `patch_locs` back correctly. The
  actual RLS/trigger behavior is proven live above, per this repo's own "measure it, don't reason
  about it" standing rule -- Vitest mocks the Supabase client and can't exercise real Postgres RLS,
  so that part of the proof lives in this file's verification record, not in a unit test.
