---
name: finding-roster-duplicate-loc-rows-2026-12-06
description: Bobbie Marshall "wrong store" report — root cause (lifelenz_employee_roster accumulates one row per loc a person has ever had recent shift history at, never cleaned up on transfer), the fix (reconcileRosterLocDuplicates, cross-loc dedup by most-recent-shift signal), and the new manual Employee Roster upload fallback. Read before touching scripts/lifelenz-pull.mjs's pullEmployeeRoster(), src/engine/lifelenz-roster-dedup.js, or the lifelenz-roster-manual upload path.
metadata:
  node_type: memory
  type: project
---

# Bobbie Marshall "wrong store" finding — cross-loc roster duplicates (2026-12-06)

## The report

Owner: Bobbie Marshall shows as being at store 35064 "now" but "was 6972" — uploaded a LifeLenz
Employee Roster workbook (`Employee_Roster_2026-11-01_to_2026-11-30.xlsx`) as evidence, and
separately asked for a manual upload option for this report type.

## Root cause — verified live, not assumed

Direct service-role REST queries against production `lifelenz_employee_roster` (2026-12-06):

```
curl ".../lifelenz_employee_roster?select=person_key,full_name,loc,status,updated_at&full_name=ilike.*marshall*" ...
```

returned **two rows for the same `person_key`** (`0198671a-79d6-7979-9613-a72f2fcdb0b5`, "Bobbie
Marshall"): one at `loc:"0006972"`, one at `loc:"0035064"`, **both `status:"Active"`**, both
`updated_at` the same 2026-12-06 run (~8 seconds apart).

Cross-checked against `lifelenz_shift_assignments` (real per-day shift dates): her last real
shift at `0006972` was **2026-11-02**; her shifts at `0035064` run through **2026-11-30** (the
pull's own 60-day lookback window) — she genuinely transferred, and `0035064` is her real current
store, matching the owner's own report exactly.

**Mechanism** (`scripts/lifelenz-pull.mjs`'s `pullEmployeeRoster()`):
1. `getRecentShiftIdentities(loc, since)` finds everyone with a shift at `loc` in the last 60
   days — this is per-STORE, scoped to whichever schedule is being processed this iteration.
2. The roster report is requested per-store too, but the response reflects each employee's
   CURRENT GLOBAL status/pay rate — it is NOT store-scoped data, just a store-scoped REQUEST.
3. `upsertEmployeeRoster()` upserts with `onConflict: 'tenant_id,loc,person_key'` — `loc` is
   PART of the conflict key.

So a transferred person's OLD store keeps re-requesting (and re-upserting) their CURRENT global
status for up to 60 days after they leave, because their shift history there hasn't aged out of
the lookback window yet. The new store does the same for their new row. Neither upsert's
conflict key collides with the other, so the old row is never overwritten and never cleaned
up — a second "Active" row at a store the person no longer works, forever (or until their shift
history at the old store finally ages past 60 days — but the pull's own
`detectAndRecordLifelenzRosterChanges` comment already measured that a Terminated person keeps
getting re-reported for the SAME 60-day reason, so "it'll age out eventually" is not a real
safety net for someone who transfers and then stays active for 60+ days).

**Verified this is not a reason to drop `loc` from the key.** Read the whole pull function,
`upsertEmployeeRoster`, `detectAndRecordLifelenzRosterChanges`, and the table's own header
comment before changing anything. `loc` is part of the key because RLS is loc-scoped and the
roster report is requested per-schedule — correct for someone who's never transferred. No
legitimate reason for one person to carry two simultaneous CURRENT rows was found: of 54
duplicate `person_key`s measured live, 48 had the SAME status ("Active") at both locs, 6 had the
SAME non-Active status at both (e.g. both "Terminated", both "LOA") — zero cases had a real
status split that would suggest two genuinely different employment records.

**App-level symptom, independently confirmed:** `src/engine/time-off.js`'s `buildEligibleRoster`
builds `rosterByPersonKey`/the lifelenz-only roster loop from the raw `lifelenzRoster` array in
iteration order — a duplicate `person_key` resolves to whichever row happens to come first/last
in that array, which depends on Supabase's default row order, not real time or correctness. This
is exactly why the loc shown in the app can disagree with reality in either direction.

**Scope measured live:** 54 `person_key`s affected (48 real resolved employment ids + 6
synthetic `name:<x>` fallback keys, deliberately left alone — see below). 38 of the 48 are the
single `0018213→0044689` pair — the documented Lindsay relocation (`constants.js`'s own
`storeLifecycle`/`STORE_NAMES` comments: same crew, one building swap, old store's last day
2026-11-10, new store opened ~11/14-15). Not a special case — the same bug, just clustered by one
real-world event. The other 10 are individual transfers, Bobbie Marshall's among them.

## The fix

`src/engine/lifelenz-roster-dedup.js` — **new, zero-import file** (Node+browser safe — must
never import anything Node-only, since the browser-side manual upload path also uses it):
- `resolveCurrentLocForDuplicates(rowsForPerson, latestShiftDateByLoc)` — pure decision: the loc
  with the person's single most-recent shift (across their duplicate locs) is current; every
  other loc is stale. No shift signal anywhere → returns no staleLocs (never guesses).
- `resolveManualRosterRows(manualRows, currentRoster)` — pure gap-fill gate for the manual
  upload path (see below).

`scripts/lifelenz-pull.mjs`:
- `reconcileRosterLocDuplicates(locs, {dryRun})` — IO wrapper. Reads the current roster scoped to
  `locs` (**paged** — see the bug I caught in my own first draft, below), groups by
  `person_key`, skips `name:<x>` synthetic keys (two different unresolved people can coincidentally
  share a normalized name at two different stores — never "fixed" by deleting one of their rows),
  queries `lifelenz_shift_assignments` per affected person for their single most-recent shift
  among their own duplicate locs, calls `resolveCurrentLocForDuplicates`, and deletes the stale
  row(s) (or, with `dryRun:true`, just reports them).
- Called once per `pullEmployeeRoster()` run, after every schedule that run touched has already
  been upserted, scoped to all the locs that run touched (effectively every store, every day —
  so this reaches full-table coverage, including the existing 54, within a day or two of
  shipping; no separate backfill migration needed).
- **DELETE, not a status flip**, for the stale row: the table's own header comment says it "only
  ever holds the CURRENT state" — a stale old-store row is not that, and there is no real source
  status value ("Transferred") to flip it to without fabricating one. `lifelenz_roster_status_
  changes`' `change_type` CHECK constraint is `('status_change','first_seen')` only — adding a
  third type for this would be schema work out of scope for this fix; the cleanup is console-
  logged only, not written to that audit table.

**A real bug I caught in my own first draft, via live measurement (not assumed):** my first
version of `reconcileRosterLocDuplicates` read the current roster with an UNPAGED
`.in('loc', locs)` select. `scripts/lifelenz-pull.mjs` had *already* documented this exact
PostgREST 1000-row page cap trap elsewhere in the same file
(`detectAndRecordLifelenzRosterChanges`'s own comment, re: the table holding 1924 rows) — and I
re-made it. Measured directly: the unpaged version found only **9 of the 54** real duplicates
live, because the select truncated at row 1000 of 1924 before reaching most of them — **Bobbie
Marshall's own row was past that cut.** Fixed by paging the roster read (`_selectAllPaged`,
1000-row pages) and by resolving each person's shift-date signal with a small per-person query
(`.order('date',{ascending:false}).limit(1)`) instead of one big paged query across everyone —
sidesteps the cap entirely since each such query returns ≤1 row.

`scripts/lifelenz-roster-duplicate-report.mjs` — **new, read-only** script. Finds every currently
duplicated `person_key` via `reconcileRosterLocDuplicates(locs, {dryRun:true})` and prints the
decision, without deleting anything. Run any time, as often as wanted. Live output 2026-12-06
(48 person_keys, matching the measured scope above exactly — including
`0198671a-79d6-7979-9613-a72f2fcdb0b5: current=0035064, stale=[0006972]`, i.e. Bobbie Marshall,
resolved correctly).

**I did NOT execute the real (non-dry-run) delete against production from this session.** The
code fix is correct and verified read-only against live data; the actual cleanup happens
automatically the next time the daily `lifelenz-pull.yml` cron runs `pullEmployeeRoster()` (or
whenever someone runs `reconcileRosterLocDuplicates` with `dryRun:false`/the real pull, after
this PR merges). This was a judgment call, not an instruction I was given either way — flagging
it explicitly rather than silently deciding either way. Re-run
`node scripts/lifelenz-roster-duplicate-report.mjs` any time to see current state.

## Task 2 — manual Employee Roster upload (fallback, not a new source)

Same report `pullEmployeeRoster()` already pulls daily via the API. Per CLAUDE.md's "automate
everything, always keep manual upload as fallback" and "auto/emailed-first, freshest-wins":

- `src/parsers/index.js`'s `parseLifelenzEmployeeRosterManual(wb)` / `detectLifelenzEmployeeRosterManual(wb)`
  — reads ONLY the same 12 fields `scripts/lifelenz-pull.mjs`'s own `ROSTER_ALLOWED_HEADERS`
  already extracts for this report type (loc, first/last name, hire date, restaurant start date,
  job title code, pay rate, status, termination date/reason, email, cell phone) — the literal
  allow-list the automated pull already uses, not a narrower or wider one invented here. A header
  this map doesn't name is never looked up. **The 56-column real export's dangerous fields (SSN,
  DOB, full address, National Origin, Gender, Federal Marital Status, 3x Emergency Contact) are
  never read at all** — tested directly with a fixture carrying all of them (`src/__tests__/
  dispatch-lifelenz-roster-manual-upload-2026-12-06.test.js`), asserting neither the keys nor the
  dangerous values leak into parsed output.
- `src/lib/supabase.js`'s `saveLifelenzEmployeeRosterManual(rows)` — writes into the SAME
  `lifelenz_employee_roster`/`lifelenz_employee_contact` tables, through the SAME onConflict key
  and row shape the automated pull uses. Enforces **gap-fill only**: reads the FULL current
  roster first (`loadLifelenzEmployeeRoster()`, already paginated past the 1000-row cap), resolves
  each manual row's `person_key` by exact normalized full-name match against existing REAL
  employment ids (falling back to the same synthetic `name:<x>` convention
  `resolveRosterPersonKeys()` uses on the automated side for an unmatched or ambiguous name), and
  **skips any row whose resolved `person_key` already has a row anywhere in the table** — the
  automated pull's territory, never overwritten by a manual row. This is why Bobbie Marshall's
  own case would NOT be "fixed" by a manual upload of her — Task 1's reconciliation is what fixes
  that; the manual path only fills genuine coverage gaps (brand-new hires the automated pull
  hasn't seen yet, or the pull being down).
- Reuses, not duplicates, Task 1's dedup decision: `resolveCurrentLocForDuplicates` is called for
  the edge case where the SAME new person is listed twice in one manual upload under two
  different store rows — with (correctly) no shift signal for a brand-new person, it leaves both
  and logs a warning for manual review rather than guessing, which is exactly what prevents a
  manual upload from recreating the Task 1 bug.
- Wired into `src/app/App.js`'s upload handler as `type.type==='lifelenz-roster-manual'`, same
  pattern as the existing `people-skills`/`org-structure` manual-upload branches.

## Tests

- `src/__tests__/dispatch-roster-cross-loc-duplicate-cleanup-2026-12-06.test.js` —
  `resolveCurrentLocForDuplicates` (the Bobbie Marshall case verbatim, no-signal/don't-guess,
  3+ locs, same-status-both-sides, single-row no-op) + `resolveManualRosterRows` (gap-fill skip,
  new-person save, name-match-but-already-exists, ambiguous-name fallback, no-name skip, empty
  roster).
- `src/__tests__/dispatch-lifelenz-roster-manual-upload-2026-12-06.test.js` — `detectType`/
  `detectLifelenzEmployeeRosterManual` routing, field extraction correctness, and PII exclusion
  (both key-absence and value-leak checks against a 56-column-shaped fixture).

## Open items / things NOT done here

- `parseEmployeeRosterCSV`'s `ROSTER_ALLOWED_HEADERS.loc` maps to `'home store nsn'`, but that
  column's index (`I.loc`) is parsed and then **never used** — every row's `loc` comes from the
  schedule being queried, not from this per-row field. This COULD be the more direct fix (use the
  employee's own real current home store instead of inferring it from whichever store asked), but
  I did not change it: this environment has no `LIFELENZ_TOKEN`, so I could not live-verify
  whether that column is actually populated/meaningful in the real API response. Flagging as an
  open question for whoever next touches this with real LifeLenz access, not changing blind.
- The real manual-upload XLSX header text is unverified (no access to the owner's actual file in
  this session) — the parser uses `fc()`'s fuzzy/synonym matching per field, tried against the
  same field names the automated pull's CSV uses plus a few plausible alternates. If the real
  file's headers differ further, the affected field(s) will simply read as not-found (null),
  never grab the wrong column — but worth a quick real-file check once this ships.

## 2026-12-30: the LifeLenz home store now decides, shifts are the fallback

The open question above is settled. Since 2026-12-16 the parser uses the report's "Home Store NSN" to keep a person out of
other stores' rosters. The cleanup still judged by the latest shift only, so the two steps disagreed: a person whose home
store changed but who had no (or fewer recent) shifts at the new store had the new row saved and then deleted on every run,
leaving the old store's row in place. Signature: the same person logged as `first_seen` at the same store every day
(measured with a service-role read: 3 people, 15 times each in 14 days).

Fix: `parseEmployeeRosterCSV` marks a row `homeConfirmed` when the report named the store, `noteConfirmedHomes` collects them
for the run after a successful save, and `reconcileRosterLocDuplicates(locs, { homeByKey })` passes them to
`resolveCurrentLocForDuplicates`, where exactly one confirmed home beats shift dates. A blank home store or two confirmed
homes falls back to the shift rule. No exclusion list for above-store people: they have one home store like everyone else.
Tests: `src/__tests__/lifelenz-roster-store-transfer-2026-12-30.test.js` (real parse to cleanup path).

Not done: `computeJobTitleChanges` compares within one store, so a job code that changes at the same time as a store move is
only visible as the new store's `first_seen` row, not as a `job_title_change`.
