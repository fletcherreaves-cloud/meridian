# Role & Stores editor, from inside Time Off

> Same onboarding thread as `memory/plan-time-off-teams-2026-12-07.md` and
> `memory/plan-time-off-teams-enforcement-2026-12-07.md`. Owner ask: Molly McGill is a Time Off
> Super Admin locked to "Time Off only" (the real, independently-enforced panel lockdown
> `buildTimeOffOnlyOverrideRows` builds — see `src/engine/permissions.js`). "Step B" of onboarding
> a new user (setting their app `role` and `accessible_locs`) previously existed only in the main
> Admin app's own Users tab (`src/views/admin.js`'s `UsersTab`, `updateRole()`/`saveLocs()`) — a
> panel the lockdown denies her by design. She had no way to finish onboarding Hugh/Ashley without
> the owner doing it for her.

## What this is — and isn't

A new **"Role & Stores"** action on each row of Time Off's own Users & Balances tab
(`AdminUsersTab`), opening a small modal (`RoleStoresEditModal`) with a Role dropdown
(`DEFAULT_ROLES`) and the same `LocationSelector` (`multi:true`, `variant:'dropdown'`) every other
store picker in this file already uses. Saving calls
`supabase.from('profiles').update({ role, accessible_locs }).eq('id', row.personId)` — **the exact
same write** `admin.js`'s `updateRole()`/`saveLocs()` already make, through the **exact same RLS
policy**. This is not a new authority tier and not a widened one: it's a second UI surface over an
authority that already existed.

**The gate is visibility, not a new permission.** `mySuperAdmin` controls whether the "Role &
Stores" button renders at all — but whether the underlying write actually *succeeds* is decided
entirely server-side by Postgres, exactly as before.

🟢 **Fixed same day — the first cut of `mySuperAdmin` checked only the grant table
(`admins.some(a => a.personId === me?.id && a.superAdmin)`) and missed the role bypass.** Caught
because the owner asked "does my own primary login have Time Off super admin" and a live check
answered: **no** — `fletcher.reaves@mcreaves.com`'s profile has ZERO rows in `time_off_admins` at
all. That's fine for every other Time Off admin surface, because `TimeOffPanel`'s own `loadAll()`
already computes the general `isAdmin` flag as `role==='admin' || role==='owner' ||
<time_off_admins row>` — the owner's own `role='admin'` already bypasses everything, grant row or
not. The new button's gate didn't use that same formula, so it was the one surface in the whole
panel that would have been invisible on the owner's own login. Fixed to the same formula:
`mySuperAdmin = me?.role === 'admin' || me?.role === 'owner' || admins.some(a => a.personId ===
me?.id && a.superAdmin)`. No existing test caught this because every fixture that exercised the
button happened to supply a grant row — none modeled "admin by role, no grant row at all," which
is the real owner's actual, measured state. A new test covers exactly that shape.

## Measured, not assumed: why this works for Molly specifically

Checked the real policies live (`pg_policy` on `public.profiles`) before building this:

```
admin_write_profiles:    qual = (get_my_role() = 'admin')
profiles: admin all:     qual = (get_my_role() = 'admin')
```

Both are `get_my_role() = 'admin'` **literally** — not `'owner'`, and not a `time_off_admins`
grant (that's its own authority tier, deliberately scoped to the `time_off_*` tables only — see
`schema-time-off.sql`'s own comment on why `time_off_approval_routing`'s write policy was
tightened away from any store-scoped "overseer" check). This was already known and already
documented, almost verbatim, in `AddUserManuallyModal`'s own header comment (`src/views/
time-off.js`) — it's the same reason that modal's own best-effort role/store apply can fail for a
Time Off Admin who isn't `role='admin'`.

**So this feature works today because the owner's own plan sets Molly's `profiles.role` to
`'admin'`** (per `memory/` onboarding notes from earlier the same night), not because of anything
new granted here. A Time Off Super Admin whose `role` is something else (`manager`, `gm`, …) will
see the exact same honest RLS failure the pre-existing `AddUserManuallyModal` already surfaces —
`RoleStoresEditModal` does the same: the real Postgres error message, never swallowed, never
reported as a false success.

## What was deliberately NOT done, and why

**The RLS policy was not widened** to also accept `is_time_off_admin()` or `is_super_admin()`.
That would let a Time Off Admin — a tier the schema's own history (`schema-time-off.sql`'s
`time_off_approval_routing` write-policy comment) explicitly narrowed to the `time_off_*` tables,
on purpose, after finding the old looser check "too loose for something that decides who holds
paid-time-off approval authority" — reach into the general `profiles` table and change ANY
person's app-wide role (including, in principle, promoting someone to `owner`) and location scope,
a capability with consequences well outside Time Off's own domain. That is a real, standalone
product-judgment call, not a mechanical follow-on to this UI addition, and it was not made here.
If a future Time Off Super Admin whose `role` isn't literally `admin` needs this same self-service
ability, that's the decision to put to the owner directly — not something to infer from "the owner
wants Molly to do everything."

## Files touched

- `src/views/time-off.js` — `AdminUsersTab` gained `me`/`profiles` params, `mySuperAdmin`, a
  "Role & Stores" button (gated to `mySuperAdmin`, next to the existing "Make admin" button), and
  the new exported `RoleStoresEditModal` component. The call site (`TimeOffPanel`'s render of
  `tab === 'users'`) now passes `me, profiles` through — both were already loaded in that scope
  for other tabs (`AdminSettingsTab` already receives `profiles`).
- `src/__tests__/dispatch-timeoff-role-stores-from-timeoff-2026-12-07.test.js` — the button's
  visibility gate (shown only to a super admin), the save call's exact field/value shape, that a
  real RLS failure is surfaced in the UI rather than swallowed, and that the modal pre-fills from
  the real profile row.
