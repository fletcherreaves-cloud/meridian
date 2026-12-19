# LifeLenz identity matching + admin linking (2026-12-07)

Dispatched as two tasks: (1) a secondary, job-code-assisted identity match in the LifeLenz roster
pull, for when the exact-name match fails (most commonly a married/maiden-name change); (2) a new
Sync Exceptions admin action to manually confirm "this LifeLenz identity is actually this existing
person" when Task 1's auto-match can't resolve it either. Both were scoped by reading the live
code first (not from an old backlog note) -- see the dispatch prompt's own "Background" section,
which I verified line-for-line against `scripts/lifelenz-pull.mjs` and `src/views/time-off.js`
before writing anything. Everything that section claimed was true was confirmed true; nothing in
it turned out to be wrong.

**What this is NOT**: the same-night, already-merged `resolveCurrentLocForDuplicates`/
`resolveManualRosterRows` (`src/engine/lifelenz-roster-dedup.js`, PR #2220) fix a DIFFERENT bug --
the SAME real person ending up at two DIFFERENT locs after a store transfer. This dispatch is
about a NAME mismatch for the same person at the same (or different) store, resolved by a better
identity signal (job code) and, failing that, a manual admin link. The two never overlap in code.

## Task 1 -- job-code-assisted matching

`scripts/lifelenz-pull.mjs`:
- `getRecentShiftIdentities(loc, sinceDate)` now also returns `rosterInfoById`: for every real
  employment id this store already has recent shift history for, that id's LAST-KNOWN
  `job_title_code`/`hire_date` (one extra loc-scoped read of `lifelenz_employee_roster`, never the
  whole table).
- `resolveRosterPersonKeys(rows, nameToId, rosterInfoById)`: unchanged exact-name pass first; for
  a row that pass can't place, a SECOND pass looks for exactly one real id among `rosterInfoById`
  (excluding ids this run already claimed by name) sharing the row's `job_title_code`, with
  `hire_date` cross-checked when both sides have one. Exactly one candidate -> resolved, flagged
  `matchedBy: 'job_code'`. Zero or 2+ candidates -> falls through to the SAME synthetic
  `name:<x>` key as before, unchanged. Never guesses -- mirrors the existing `nameToId`
  `'AMBIGUOUS'` discipline on purpose (read before writing, per the dispatch's own instruction).
- `upsertEmployeeRoster()` now writes `matched_by` (null for a clean name match), with a graceful
  fallback (strip the column and retry) if the DRAFT migration below hasn't been run yet -- a
  missing column must never take down the whole roster save.
- `computeRosterStatusChanges()` (`src/engine/lifelenz-roster-status.js`) passes `matched_by`
  through onto emitted `status_change`/`first_seen` rows.

Tests: `src/__tests__/lifelenz-employee-roster-pull-2026-11-05.test.js` (clean unique match,
already-claimed-by-name exclusion, genuine ambiguity -- two candidates sharing a job code, no
signal at all, hire-date cross-check both ways) and `src/__tests__/time-off-sync-exceptions.test.js`
(the change-log row carries `matched_by`).

**Two DRAFT migrations, not yet run** (I have no DB credentials in this sandbox and this is not
an attended session with the owner, so per CLAUDE.md's Dev Rules I wrote these as SQL files for
the owner to run, the same way `schema-lifelenz-roster-status-changes.sql` itself was a DRAFT
before 2026-12-06's go-ahead -- I did not attempt to execute DDL):
- `supabase/schema-lifelenz-employee-roster-matched-by.sql` -- adds `matched_by` to the
  wage-gated roster snapshot (admin/owner/do only).
- `supabase/schema-lifelenz-roster-status-changes-matched-by.sql` -- adds the SAME column to the
  broadly-readable change log, so a GM-tier Time Off Admin (who cannot read the wage-gated table
  at all -- see that table's own header) still gets the "please confirm" signal.

**Known, deliberate gap, not papered over**: `computeRosterStatusChanges()` only emits a row on an
actual transition (a new `person_key` at this store, or a status flip). A job-code match that
recurs day after day with an unchanged status writes NO new change-log row, so the broadly-
readable copy of the signal is only visible to a non-admin/owner/do Time Off Admin on the day it
was FIRST detected -- not every day after, unlike the wage-gated roster snapshot's own
`matched_by`, which is always current for whoever can read it. Closing this fully would mean
logging a non-transition event on every run, which I deliberately did not add (it would flood an
append-only table with a daily duplicate for every ongoing name mismatch). Documented in both SQL
files' own headers; flagging it here too so it isn't lost.

**UI**: `src/engine/time-off.js`'s `buildEligibleRoster()` propagates `lifelenzMatchedBy` onto
every eligible-roster row (from whichever of the three union branches resolved it);
`detectSyncExceptions()` folds in the change-log event's own `matchedBy` too, preferring the live
roster snapshot's value when both exist. `src/views/time-off.js`'s `_syncReasonText()` appends
"matched by job title + store, not name — please confirm" whenever `lifelenzMatchedBy === 'job_code'`.

## Task 2 -- "Match to existing user" / "Link LifeLenz identity"

New table (✅ applied live 2026-12-19 with a store-scope policy and anon grants revoked; see the SQL file header): `supabase/schema-time-off-identity-links.sql`'s
`time_off_identity_links` -- `{loc, lifelenz_person_key, linked_person_id, linked_by/at,
undone_by/at}`, unique on `(loc, lifelenz_person_key)`, same reversibility + DB-trigger-audit
convention as `time_off_account_status`/`time_off_exception_dismissals`
(`schema-time-off.sql`'s own precedent I read before building this).

**Why this shape, not `profiles.person`**: I considered reusing `profiles.person` (dispatch #151's
existing admin-set geid mapping, already read by `buildEligibleRoster()`). Rejected because (a) it
already has its own, different semantics elsewhere (performance-review routing's
`person_oversees_loc()`) that I did not want to risk disturbing by overloading it for a Time-Off-
specific link, and (b) a `name:<x>` synthetic key is exactly the kind of value that keeps changing
underneath a profile as the pull re-resolves it -- a dedicated, reversible, audit-logged table
with its own unique constraint is a cleaner fit than retrofitting a field built for a different,
stable identity space.

**The known trade-off, by design, not a bug**: the link is keyed on whatever
`lifelenz_person_key` the roster row carries AT LINK TIME. If a LATER pull resolves the same
person to a DIFFERENT key (e.g. Task 1's own job-code match upgrades a long-standing synthetic key
to a real id), the old link simply stops matching anything -- it goes quietly stale, and
`buildEligibleRoster()`'s normal name/profile matching takes back over. This is never worse than
not having the table at all; it just means a link can, in principle, need to be re-made after a
later, better-quality auto-resolution. Not seen in practice (no live data to test against), flagged
here as the thing to watch if it ever resurfaces.

**buildEligibleRoster()** (`src/engine/time-off.js`) takes `identityLinks` as a 4th union source.
Only ACTIVE (never-undone) links apply, keyed by `(loc, lifelenzPersonKey)` together (not by key
alone -- a synthetic `name:<x>` key is not guaranteed unique across stores, and the table's own
unique constraint is already loc-scoped, so honoring that scoping here is free and avoids a cross-
store false link). A profile with an active link gets a THIRD matching fallback (after `person`
and name), tried only when those fail. The LifeLenz-only union loop skips adding a second, separate
entry for an identity an active link already merged into a real profile row -- but falls through
to the old, unmerged behavior if the link points at a profile that isn't actually in the roster for
some other reason (deleted, ineligible role), so a stale/orphaned link can never cause a real person
to silently vanish from the list.

**The "match to existing user" / "move to user" scope question, resolved as asked**: these ARE the
same action from two directions, backed by ONE save function
(`linkTimeOffIdentity` in `src/lib/supabase.js`) and ONE shared picker component
(`LinkIdentityModal`, `src/views/time-off.js`), not two implementations:
- Entry point A -- Sync Exceptions' "New or possibly eligible" list: a new "Match to existing
  user" button next to Dismiss/Invite on every row (not only a job-code-flagged one -- an admin
  can spot the same person under any "possibly eligible" reason). Opens the picker with the
  candidate fixed; admin picks the EXISTING person.
- Entry point B -- Users & Balances: a new "Link LifeLenz identity…" button on every row that
  already has an account. Opens the same picker with the PERSON fixed; admin picks the LifeLenz-
  only candidate.
Both call `linkTimeOffIdentity({ loc, lifelenzPersonKey, linkedPersonId })`.

**Reversible, matching this tab's own stated design principle**: Sync Exceptions' "Recently
actioned" list gained a third kind, `linked` (tone `good`, label "Matched"), alongside the
existing `deactivated`/`dismissed` rows, with the same one-click "↺ Undo" ->
`undoTimeOffIdentityLink()`.

**Audit logging**: `linkTimeOffIdentity()`/`undoTimeOffIdentityLink()` make NO app-side
`writeTimeOffAuditLog()` call, by design -- same convention `setTimeOffAccountStatus()`/
`dismissTimeOffException()` already use, because `schema-time-off-identity-links.sql`'s own
`log_time_off_identity_link()` trigger writes `time_off_audit_log` on every insert/update
(`identity_link.create` / `identity_link.undo`). I verified this by reading the SQL and the
existing two tables' own "No app-side writeTimeOffAuditLog() call here" comments before writing
the third one the same way, rather than guessing the convention.

Tests: `src/__tests__/time-off-sync-exceptions.test.js` (buildEligibleRoster's identityLinks
union: clean merge, undone-link inert, loc-scoping prevents a cross-store false link, a stale
link's profile missing never drops the candidate) and a full, real-code end-to-end slice in
`src/__tests__/time-off-e2e-harness.test.js` (new `describe('identity links...')` block) driving
`lib.linkTimeOffIdentity`/`loadTimeOffIdentityLinks`/`undoTimeOffIdentityLink` against the
existing fake Supabase backend, through to `buildEligibleRoster`/`detectSyncExceptions`.

**One harness limitation I found and did NOT try to work around**: the fake backend
(`src/test-utils/fake-time-off-supabase.js`) only models a DB trigger's side effects for
`time_off_requests` (`enforceTimeOffBalanceModel`/`guardTimeOffRequestUpdateModel`); it has no
generic simulation of an audit-log-writing trigger for any other table, including the two that
already exist (`time_off_account_status`/`time_off_exception_dismissals`). So my e2e tests verify
the real table write/read/undo round trip but cannot verify the trigger-written audit row itself
through this harness -- that's an existing gap in the harness, not something Task 2 introduces,
and I did not add a generic trigger simulator to fix it (out of scope; would risk becoming a
second copy of real trigger SQL that can drift, the exact trap this harness's own header warns
against for `enforceTimeOffBalanceModel`).

## Judgment calls I made, for the owner to revisit if they disagree

1. **matched_by lives on the roster snapshot primarily, with a narrower broadly-readable copy on
   the change log** -- not a single new broadly-readable table duplicating more of the roster's
   fields. Chosen to keep the wage-gated/non-wage-gated split exactly where it already is.
2. **The job-code candidate pool is scoped to ids with recent shift history at the SAME store**
   (via `rosterInfoById`, built from `getRecentShiftIdentities`'s existing `employeeIds`), not a
   district/company-wide search. A transfer case (different store) is out of scope for Task 1 by
   the dispatch's own framing ("married/maiden name... can happen at the SAME store or across
   stores, and the fix is a better identity signal + a manual admin resolution action") -- the
   manual link (Task 2) is the intended path for a cross-store case Task 1's store-scoped search
   can't reach.
3. **`identityLinks` is wired into `buildEligibleRoster()`'s profile branch and the LifeLenz-only
   branch, but NOT the `staff_assignments` branch.** Staff_assignments-sourced rows are already
   keyed by an admin-set geid (`person`), not derived from LifeLenz name matching, so they're a
   much smaller target for this exact failure mode; adding a 3rd integration point there for a
   case I couldn't point to a real scenario for felt like scope creep rather than a real fix. Flag
   this if a district/patch-tier person ever hits the same mismatch.
4. **The manual-upload roster path (`resolveManualRosterRows`,
   `src/engine/lifelenz-roster-dedup.js`) was deliberately left untouched.** It has the exact same
   name-matching limitation (no job-code fallback), but the dispatch scoped this to the AUTOMATED
   pull; touching the manual path too would have doubled the surface area for a path the owner
   didn't ask about this time.

## Verified myself (not just believed)

- `npm run build` -- clean, within the eager-payload budget (748.58 KB / 850 KB).
- Full `npx vitest run` -- 9571 tests before this dispatch's own new tests, 9571 + ~20 new ones
  after, exactly ONE pre-existing failure (`cash-variance-pattern-panel.test.js`'s Monday-drill-
  down test), which I confirmed fails identically on an UNMODIFIED checkout by stashing this
  dispatch's changes (`git stash push -u`, re-ran, restored via `git stash apply <sha>`) -- a
  date-dependent test unrelated to this work, not something I introduced or should fix here.
- Read the real current data shapes before writing field names: `parseEmployeeRosterCSV()`'s row
  shape, `lifelenz_employee_roster`'s real columns, `time_off_exception_dismissals`'s real
  schema/trigger pattern -- all read directly from the files, not assumed from the dispatch prompt.
