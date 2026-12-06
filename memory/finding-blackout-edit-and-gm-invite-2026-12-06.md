# Blackout-dates edit + GM-invite-modal leak fix (2026-12-06)

Two small, independently-confirmed owner-reported gaps, shipped together since both touch
`src/views/time-off.js`'s admin surfaces.

## Blackout dates had no edit path

`AdminBlackoutsTab` (Admin > Policies) only ever offered Add + Remove. The data layer was
already edit-capable: `saveTimeOffBlackoutDate({id, ...})` (`src/lib/supabase.js`) upserts by
`id` when given one. The gap was purely in the form never loading an existing row back into
itself. Before this fix, correcting a typo or a wrong date meant delete-and-re-add, which also
discarded the row's real `id` and its audit-log history (`writeTimeOffAuditLog`'s `targetId`)
under a fresh one.

Fix: `editingId` state, `startEdit(b)` loads a row's real dates/reason/scope/override-level back
into the form (a store-scoped row's `loc` is unpadded via `unpadLoc()` to match
`STORE_OPTIONS`'s own unpadded keys — confirmed by reading `STORE_NAMES`' key format directly,
not assumed), `saveRow()` passes `id: editingId || undefined` through to the existing upsert. Form
header/button text and a "Cancel edit" control reflect edit vs. add mode. `AdminBlackoutsTab` is
now `export`ed so it can be tested/reused directly.

## "Invite from LifeLenz Roster" was silently dropping GMs

Root cause, confirmed by reading the code, not guessed: `RosterInviteModal`'s candidate filter
was

```js
const candidates = roster.filter(r => !r.personId).filter(isManagerCandidate)...
```

`!r.personId` was written as "show who still needs an invite" — but most real GMs already have a
Time Off account by now, so they were simply absent from the picker rather than shown as
already-set-up. `isManagerCandidate` itself was fine (GM's job code `00641` is in
`MANAGER_JOB_CODES`); the account-status filter was the actual bug.

Fix: removed that filter entirely — every `isManagerCandidate` row shows regardless of account
status. A row with `personId` set now renders a disabled "Already has an account" `StatusPill`
in place of the active "Invite" button, instead of being hidden from the list.

## Verification

- `src/__tests__/dispatch-blackout-dates-edit-2026-12-06.test.js` (new, 7 tests): Edit loads real
  values (including the store-scoped unpad case), Save Changes passes the real id through, a
  fresh Add never passes an id, Cancel/Cancel-edit resets without saving, editing one row never
  bleeds into another, Remove on the row being edited also resets the form.
- `src/__tests__/dispatch-time-off-admin-ia-reports-2026-12-06.test.js`: the old test asserting
  "Already Has Account" is hidden (written for the blanket filter) replaced with the deliberate
  opposite — every manager-level+ row shows, account status drives the control.
- Full suite + build clean.
