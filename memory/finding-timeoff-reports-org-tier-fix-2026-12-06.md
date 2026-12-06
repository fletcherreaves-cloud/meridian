# Time Off Reports: Organization/Operator/DO/OM scope-tier fix (2026-12-06)

Owner report, same night as the v5.960 pass: *"under reports > utilization, operator should map
to the operators, not states, Organization should be McDok or emerald Arches, Still need to see
both combined... need to resolve for OM and DO as well, may be new wiring, this will account for
Ashley, Brad and Hugh overseeing supervisors while still allowing ashley and brad to show under
supervisor patch as well."*

## What was actually wrong

`AdminReportsTab`'s scope-tier selector (`src/views/time-off.js`) had a real mislabeling, confirmed
by reading its own header comment before touching anything: *"'Operator' = the State tier -- OK/FL
ARE the two real operators, MCDOK/Emerald Arches"*. That reasoning was wrong -- the app already has
a REAL, separate "Operator" concept, built the same night as a much earlier dispatch (#224):
`constants.js`'s `operatorGroups()`/`operatorOf()` -- actual franchise owner/operators (Ryan
Thorley, Gary Mornhinweg, Rick/Kathy Thorley, Jacob Thorley), explicitly documented as **not**
nested one-per-state (Ryan Thorley operates stores in both Oklahoma and Florida; `operatorGroups()`'s
own header comment says so: *"Owner/operator is NOT nested under organization -- never model it as
a strict tree."*). So "Operator" and "State/Organization" were two genuinely different concepts
that had been collapsed into one tier.

## The fix

Each real concept now gets its own tier in `REPORT_TIERS`:

- **Organization** -- now the McDOK/Emerald Arches choice (what "Operator" used to mean here),
  PLUS an explicit **"All (combined)"** option. The owner's own phrasing ("still need to see both
  combined, but i can't remember how we refer to that") pointed at exactly this gap: the combined
  view already existed as an implicit always-everything default, with no actual picker naming it as
  a choice. The "change →" link (previously hidden for the Organization tier entirely, since there
  was "nothing to change") now reveals it like every other tier.
- **Operator** -- now the real thing: `operatorGroups()`.
- **DO** (new) -- `doGroups()`: Hugh Bonner (21-store OK super-patch), Brad Denley (7-store FL).
- **OM** (new) -- `omGroups()`: empty today (DEF_SETTINGS.omGroups is a scaffold, no OM territory
  seeded anywhere in the authoritative constants.js data yet). Degrades honestly -- "OM: (none
  assigned yet)", never a fabricated name, never a crash.
- **Patch** (supervisorGroups, AS-level) -- unchanged. Brad Denley's own 7-store AS patch still
  shows here too, same stores as his DO entry -- he (and anyone else dual-hatted the same way)
  appears under BOTH tiers because these are independent flat maps, not a nested tree. Nothing
  special-cased; this is exactly "Brad still shows under supervisor patch as well" from the owner's
  own ask, confirmed already true of the underlying data, just needed the DO tier built to surface
  the other half.
- **Location / Individual** -- unchanged (owner confirmed these were already correct).

## The Ashley Podroza gap -- real, not fabricated

Per `staff_assignments` (the OLD org-mapping source the owner already decided NOT to treat as
authoritative going forward, per an earlier decision this same session), Ashley Podroza is an OM
overseeing Robert Spencer + Zukarr Eaves + store 6972. But in the NOW-authoritative source
(`constants.js`'s `supervisorGroups`/`doGroups`/`omGroups`), she appears ONLY in `supervisorGroups`
(her own 3-store AS patch) -- `omGroups` has no entry for her at all; it's an empty scaffold.
**This is not something the fix could invent.** The good news: `management.js`'s `GroupsEditor`
("Operations Manager (OM) Groups", Settings > Org Chart) already exists, already writes
`settings.omGroups` live, and this dispatch's new `setLiveOmGroups()` singleton (see below) means
whatever the owner adds there will show up in this new OM tier automatically, with no further code
changes needed. This is a data-entry task for the owner, not an engineering gap.

## New plumbing: doGroups()/omGroups() live singletons (constants.js)

`settings.doGroups`/`settings.omGroups` already existed and already had a live-EDIT path
(`management.js`'s `GroupsEditor`) -- but no live-SYNC singleton like `supervisorGroups()`/
`operatorGroups()` have. Every existing consumer (`admin.js`, `management.js`, `one-pager.js`,
`App.js`) read `settings.doGroups`/`settings.omGroups` directly off the app-wide `settings` object
passed down as a React prop. **Time Off's components never receive `settings` as a prop at all** --
so before this fix, there was no path whatsoever for Time Off to read live DO/OM data.

Added `setLiveDoGroups()`/`doGroups()` and `setLiveOmGroups()`/`omGroups()`, mirroring
`operatorGroups()`'s own live-or-seed pattern exactly (same flat `{ name: [locs] }` shape, same
"falsy/empty input never overrides" guard). Wired into `App.js`'s existing org-settings sync effect
(`setLiveOperators(settings?.operators)`'s own neighboring block) -- one more free field off the
same already-fetched `app_settings` row, not a new query.

**Known limitation, not fixed here:** `omGroups()`'s own seed is `{}` (empty), and
`setLiveOmGroups({})` is deliberately a no-op (the same guard every live-singleton in this app
shares) -- there is no way to force the live value back to "unset" from outside `constants.js`.
Worked around in tests by ordering (every test that sets a live override runs after the "seed
default" assertions, never before), not by adding a new reset mechanism -- this is a pre-existing
limitation of the live-singleton pattern itself (shared with `operatorGroups`/`supervisorGroups`,
just never exercised there since their own seeds are non-empty), not something introduced by this
dispatch.

## Search box

Owner ask: *"As the users grow, consider a search option in those areas to narrow down lists
faster too."* Added a text filter above the "change →" `<select>`, shown only once a tier's own
instance list is longer than 6 entries (Location: every real store) -- a 2-3 entry Organization or
DO list doesn't need one cluttering it.

## Verification

- New `src/__tests__/dispatch-timeoff-do-om-live-plumbing-2026-12-06.test.js` (constants.js
  plumbing, mirrors `dispatch-224-operator-plumbing.test.js`'s own shape).
- `src/__tests__/dispatch-timeoff-capsule-reports-employee-admin-2026-12-06.test.js`: updated the
  stale "Organization has no change link" assertion (now false, and correctly so) plus
  `viewerOwnLocationScope`'s null-case shape; added tests for the real Operator default, DO
  default, honest-empty OM, and the search box appearing/not-appearing by list length.
- Full suite (1016 files / 9519 tests) + build clean, entry-chunk budget within range.

## Still open

- OM data entry is the owner's own next step (Settings > Org Chart > Operations Manager (OM)
  Groups) -- not re-raised as an engineering gap once he does it.
- The research fork on "what else should be added to Reports" (run the same night, separate from
  this scope-tier fix) recommended, in priority order: a pending-request aging/SLA report, an
  escalation-history report, an auto-grant audit trail (`grant_source` is tracked per balance row
  but never surfaced), a denial-rate/blackout-conflict report, and confirming the "no Time Off
  account yet" reconciliation isn't already covered by Sync Exceptions before building a duplicate.
  None of these are built yet -- separate follow-on work, not part of this fix.
