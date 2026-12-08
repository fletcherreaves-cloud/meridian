---
name: finding-om-groups-real-data-2026-12-08
description: Owner added real DO/OM columns to Organization_Structure.xlsx's Locations sheet (2026-12-08); DEF_SETTINGS.omGroups seeded from them (was an empty scaffold since it was first added). doGroups re-verified, already matched exactly.
metadata:
  node_type: memory
  type: finding
---

# OM org data seeded from the owner's updated org structure file (2026-12-08)

## Owner ask
> "added columns for do and om to main sheet if needed" — with a fresh upload of
> `Organization_Structure_updated_20260825.xlsx`.

## What was measured
The "Locations" sheet (header row 2) now has two columns that weren't captured in the app
before: **DO** (col F) and **OM** (col G), one value per store, for all 28 real store rows
(rows 3-23 = 21 Oklahoma/MCDOK stores, rows 24-30 = 7 Florida/Emerald Arches stores).

- **DO column**: every MCDOK row = `Hugh Bonner`; every Emerald Arches row = `Brad Denley`.
  Cross-checked against `DEF_SETTINGS.doGroups` in `constants.js` — **already an exact match**
  (Hugh Bonner 21 stores, Brad Denley 7 stores). No code change needed for DO.
- **OM column**: real data, previously uncaptured anywhere in the app.
  `DEF_SETTINGS.omGroups` had been an empty scaffold (`{}`) since it was first added —
  its own comment read "no OM names seeded yet; populate via Settings when ready" — and
  `src/__tests__/dispatch-timeoff-do-om-live-plumbing-2026-12-06.test.js` explicitly asserted
  that empty state ("an honest empty scope, not a fabricated name").

## What changed
`src/constants.js`'s `DEF_SETTINGS.omGroups` is now seeded with the real mapping:
- `Ashley Podraza`: 3708, 5985, 6972, 10422, 13113, 24471, 32525, 33109, 35064, 43380 (10 OK stores)
- `Hugh Bonner`: 5183, 10915, 11657, 18213, 20475, 29760, 31357, 33222, 33704, 34222, 44689
  (11 OK stores — OM seat vacant there, covered by the DO himself; a real org-chart fact, not
  a data error)
- `Brad Denley`: 6178, 6838, 10034, 35242, 37566, 38609, 43701 (all 7 FL stores — same
  vacant-covered-by-DO pattern)

10 + 11 = 21 matches doGroups' own OK total exactly; + 7 FL = 28 total, matching doGroups' split.

`doGroups` itself was left unchanged (already correct).

## Secondary fix: the settings-merge gap this exposed
`omGroups()`/`doGroups()` (constants.js live-singleton functions) pick up the new seed with
zero further change — they already fall back to `DEF_SETTINGS.xGroups` whenever the live
override is unset/empty, which is how Time Off's org-tier reports read them
(`src/views/time-off.js`).

But **three other call sites read `settings.omGroups`/`settings.doGroups` directly**, not
through the singleton functions: `src/views/one-pager.js`'s Leadership scope picker,
`src/views/admin.js`'s nav-dropdown builder, and `src/app/App.js`'s own nav-dropdown builder.
`App.js`'s settings-merge logic (both the localStorage-seed path, line ~1454, and the
Supabase `app_settings` hydration path, line ~2319) does a **shallow top-level spread**
(`{...DEF_SETTINGS, ...saved}` / `{...DEF_SETTINGS, ...cur, ...remote}`) with explicit nested
merges only for `operators` and `supervisorGroups` — so a previously-persisted
`omGroups: {}` (plausible: anyone who ever saved settings while the scaffold was still empty
would have that literal baked into localStorage or the Supabase `org_config` row) would
shallow-overwrite the new DEF_SETTINGS seed and silently resurrect the empty state for those
three call sites, even though `omGroups()` itself would be fine.

Fixed by giving `doGroups`/`omGroups` the same nested-merge treatment `operators`/
`supervisorGroups` already had, at both merge sites in `App.js`.

## Verification
- `src/__tests__/dispatch-timeoff-do-om-live-plumbing-2026-12-06.test.js` updated: the
  "omGroups() -- seed default (empty scaffold)" block now asserts the real seed (3 names,
  21+7 store split), mirroring doGroups' own seed-assertion test. The afterEach reset also
  now resets omGroups to its seed the same way doGroups already did (previously impossible
  since `setLiveOmGroups({})` is a guarded no-op and the old seed was itself `{}`).
- Full suite: 1067 files / 10086 tests passing before this change; re-run after.
- `npm run build`: clean, eager payload 764.47 KB / 850 KB budget (no new eager import added).

## Not done here (explicitly out of scope)
- No automated parser wiring from an `Organization_Structure.xlsx` upload into
  `settings.doGroups`/`omGroups` — unlike `supervisorGroups`, which `project-org-structure.md`
  says "a full org file upload can also populate," DO/OM is, like `doGroups` already was, a
  hand-maintained code seed + the existing `Management → Settings → Org Chart` GroupsEditor UI
  for live edits. Building an automated upload path for this is a separate, larger piece of
  work if ever wanted — not attempted here.
- Dispatch #158's item 2 (Leadership One-Pager DO/OM/Owner scope tiers, deferred 2026-08-27 for
  lack of data) was NOT revisited/built here — only the underlying data gap it cited is now
  closed. Building that UI tier is still a separate task if still wanted.
