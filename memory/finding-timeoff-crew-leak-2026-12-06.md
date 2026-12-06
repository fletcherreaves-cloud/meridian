# Time Off Users & Balances crew-leak fix (2026-12-06)

**Owner report:** "Still need to fix the employees shown in time off" → "Last I looked still
showed crew people" → in **Users & Balances (admin)**.

## Root cause

`buildEligibleRoster()` (`src/engine/time-off.js`) merges four sources into one roster: `profiles`,
`staff_assignments`, the LifeLenz employee roster, and LifeLenz contact info. Its third merge
branch — LifeLenz roster rows that matched nobody from the first two sources — had **no job-title
filter at all**:

```js
for (const r of lifelenzRoster) {
  const key = `person:${_key(r.personKey)}`;
  if (byKey.has(key)) continue;
  // ... added unconditionally
}
```

`detectSyncExceptions()`, defined later in the same file, already has exactly the right filter for
its own "new or possibly eligible" list:

```js
export const NON_MANAGER_JOB_CODES = new Set(['00650', '00648', '00670']);
...
if (row.jobTitleCode && NON_MANAGER_JOB_CODES.has(String(row.jobTitleCode).trim())) continue;
```

Its own header comment even documents why: *"the roster is ~1400 people, mostly crew"* — but that
filter was only ever applied to `detectSyncExceptions`' own derived list, never to the base roster
`buildEligibleRoster()` builds, which is exactly what Users & Balances (and anything else reading
`eligibleRoster`) actually displays. So every active LifeLenz crew member who didn't happen to
already match a Meridian profile or staff_assignments row (the vast majority of crew — they have
neither) was added to the admin table unconditionally.

## Fix

Added the identical `NON_MANAGER_JOB_CODES` check to `buildEligibleRoster()`'s LifeLenz-only loop,
in the same place `detectSyncExceptions()` already uses it — so both lists now agree, from one
shared constant, rather than drifting in only one place getting the exclusion.

- An unknown/unmapped job code is still listed ("possibly eligible," never silently dropped) — same
  policy `NON_MANAGER_JOB_CODES`' existing call site already documents. Only the three confirmed
  non-manager codes (Crew Person / Crew Trainer / Backup Maintenance, per `lifelenz-shift-jobs.js`)
  are excluded.
- A person already matched via a real `profiles` row or `staff_assignments` row is never affected —
  the new check only runs inside the LifeLenz-only branch, which already `continue`s past anyone
  the first two merge sections already added.

## Verification

3 new tests in `src/__tests__/time-off-engine.test.js`:
1. A LifeLenz-only row with each of the three confirmed crew codes is excluded entirely.
2. A LifeLenz-only row with an unknown code is still listed.
3. A crew job code on a person already matched via `profiles`/`staff_assignments` does not suppress
   that (correctly separate, already-added) row.

Full existing suite re-run clean: 142/142 time-off tests (engine, sync-exceptions, e2e-harness,
stress) — no sibling behavior changed. `npm run build` clean.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01BT59P11WmBzrF5wizsEv1q
