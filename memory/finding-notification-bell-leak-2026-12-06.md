# Notification bell leak + first-load flash, Time-Off-only locked account (2026-12-06)

Owner report, using the `timeoff.preview.test@mcreaves.com` test account created for exactly
this purpose (locked to Time Off only via `panel_access_overrides`): the notification bell
showed company-wide broadcasts (fletcher.reaves' projection-lock/unlock notices), and the first
load briefly flashed the full site before collapsing to the Time Off-only shell.

## Bell leak — root cause

`NotificationBell` (`src/app/shell.js`) gated its ENTIRE self on one check, written before
`panel_access_overrides` existed:

```js
if (perm && !perm('analytics.store')) return null;
```

`panel_access_overrides` is per-user/per-role ALLOW/DENY rows layered on top of a role's
template permissions (`src/engine/permissions.js`'s `canSeePanel`/`resolvePanelOverride`) — this
gate never consulted it. A role template that still grants `analytics.store` (the test account's
`manager` role does) sails straight through regardless of what panel_access_overrides actually
denies. Both notification sources (`eom_count_notifications`, `app_notifications`) then loaded
and rendered unfiltered.

This also had the opposite failure mode nobody had reported yet: a role genuinely lacking
`analytics.store` got **no bell at all**, not even for its own `time_off`-type notifications
(request approved/denied), which always carry `target_user_ids:[userId]` and are never a leak.

## Fix

Removed the blanket gate. `App.js` already builds `seesPanel` (a closure over the real
`canSeePanel`, override-aware) for its own panel-visibility decisions — threaded it through as a
new prop, through both real call sites (`AppTopbar` and `MinimalTimeOffShell` — the restricted
account's actual shell):

- EOM-count source: suppressed entirely (both the badge count and the dropdown) unless
  `seesPanel(PANEL_BY_ID['eom-dashboard'])`.
- Generic `app_notifications` rows: each filtered by the panel its own `link` field points to. A
  `panel_ownership`-type row has no `link` at all (see `src/lib/supabase.js`'s
  `buildAppNotification` call site) — mapped via a small `GENERIC_TYPE_PANEL` table to the `proj`
  panel it's actually about (Projections ownership). An unmapped/unknown target **fails closed**
  (hidden), the opposite direction from the old gate's failure — the leaked content in the
  owner's report was exactly this linkless case.
- The bell's toggle button itself always renders now (never disappears) — only the row content
  is filtered. This is the deliberate fix for the flip-side bug above.

Only one real call site reaches `NotificationBell` in production (`AppTopbar`), plus
`MinimalTimeOffShell` for a restricted account — both now pass `seesPanel`.

## Flash-of-full-site fix — root cause

`App.js`'s `userRole` state defaults to `'admin'`:

```js
const [userRole, setUserRole] = useState('admin');
```

This exists so local dev (`AuthGate.js` bypasses auth entirely on `localhost`, so there's no real
session to read a role from) isn't stuck with a null role. In production it means every fresh
login renders under an `'admin'`-shaped shell for the brief window before
`supabase.auth.getUser()` → `profiles` role fetch → `panelAccessOverrides` fetch all resolve.
For almost every real role this is invisible (the UI narrows a beat later, same general shape).
For a `panel_access_overrides`-restricted account it's the actual bug: `timeOffOnlyRestricted`
(which decides AppTopbar+AppSidebar vs. `MinimalTimeOffShell`) can't even be computed correctly
until BOTH `userRole` and `panelAccessOverrides` have loaded — so the full shell paints once
under the stale `'admin'` default, then flips.

## Fix

New `identityResolved` state (`App.js`), `true` immediately when there's no `supabase` at all
(test harnesses, local-no-backend), else `false` until the identity-loading effect reaches a
terminal branch: no signed-in user, the profile+overrides fetch settling (success path now
explicitly `return`s the overrides promise so the chain's `.finally` actually waits for it, not
just the role fetch above it — the first version of this fix missed that and would have reopened
the exact race), or the outer `getUser()` call itself rejecting. While `!identityResolved`, App.js
returns a small role-blind, data-blind loading screen (`'Loading Meridian…'`) instead of either
real shell — neither the stale `'admin'` default's chrome nor the eventual real role's chrome
paints before the real answer is known.

## Why this wasn't caught by the original dispatch

The 2026-12-06 `MinimalTimeOffShell`/`timeOffOnlyRestricted` dispatch built the DECISION
(`isRestrictedToTimeOffOnly`) correctly and proved it in isolation, but didn't audit what the full
shell renders BEFORE that decision can be made, nor every component the full shell exposes
(NotificationBell) against the same override-aware standard the panel-registry/sidebar/search
index already use. Both gaps are the same shape: a pre-existing mechanism (the `userRole`
dev-convenience default; `NotificationBell`'s original perm-only gate) that nothing before this
dispatch needed to be override-aware, suddenly needing to be once a real per-user restriction
existed.

## Verification

- `src/__tests__/eom-count-notification-bell.test.js`: back-compat (no `seesPanel` prop → still
  renders everything, as before), `seesPanel` denying everything → EOM source never even queried,
  both sources filtered out of the open dropdown; `seesPanel` allowing only `eom-dashboard` → EOM
  rows show, generic row hidden; a `panel_ownership`-type linkless row hidden when the viewer
  can't see `proj` (the owner's reported leak, reproduced directly).
- `src/__tests__/dispatch-minimal-timeoff-shell-2026-12-06.test.js`: replaced the old "hides
  itself" assertion (written for the removed blanket gate) with the deliberate opposite — the
  bell toggle always renders under `MinimalTimeOffShell`, even when `seesPanel` denies everything.
- Full suite (1010 files) + build clean. Eager entry 447.42 KB gzip (baseline 447.28 KB,
  negligible).
