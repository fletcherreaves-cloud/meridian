# Settings-hygiene sweep — 2026-12-08 (`[sweep:settings-hygiene]`)

Rotation dimension picked because `git log --grep='\[sweep:' --oneline --all` showed zero prior
commits tagged `[sweep:settings-hygiene]` (unlike panel-contract/data-sourcing/dead-code/
duplication/doc-drift, which all have at least one). Re-confirmed that at the start of this run —
still zero. Measured fresh per the framework's own rule, rather than assuming either "never run"
or "ran clean before."

## Scope

1. `MANUAL_ONLY_METRICS` (`src/engine/metric-source.js`) staying empty.
2. Every top-level key of `DEF_SETTINGS` (`src/constants.js:115-269`), checked for real reads
   outside its own declaration.
3. The two main nested config blocks inside `DEF_SETTINGS` that are large enough to hide an
   orphan on their own: `scoring` and `weather`/`opsMults`.
4. A softer check for a boolean/enum setting that's been permanently pinned to one value since it
   shipped (no live Supabase read available this session — see below — so reasoned from the real
   UI control path instead, per the dispatch's own fallback instruction).

## 1. `MANUAL_ONLY_METRICS`

Already confirmed empty earlier tonight per the dispatch brief — not re-verified independently,
noted as given. Resting-state-clean, not a finding.

## 2. `DEF_SETTINGS` top-level keys — grep evidence

Walked every top-level key in `DEF_SETTINGS` (districtName, districtNameShort, userName, theme,
colorMode, navStyle, defaultLandingPanel, weekStartDay, lyOutlierThreshold, mode, cascade,
plusUp, tolerance, weeksBack, useTrendInForecast, trendAlpha, useGCAModel, showGCAComparison,
useEventRegistry, showDaypartSupplement, plusUpByStore, plusUpByPatch, trendWeights,
laborGreenPct, laborYellowPct, laborCoachHrsPerDay, weather, opsMults, scoring,
supervisorGroups, operators, doGroups, omGroups, storeLifecycle, storeOpenDates, metricActive,
empiricalWeather, dialedIn, dialedInEnabled, opsNorm, opsNormByStore, useEmpirical) with a
per-key grep across `src/`, excluding the declaration line itself.

Two keys initially looked like candidates because the raw grep count outside `constants.js` was
exactly 1 — the kind of false-negative the dispatch brief specifically warned about (reads via
destructuring/props don't always re-mention the literal key many times):

- `districtNameShort` → real read: `src/app/App.js:5230`
  (`settings.districtNameShort||'District'`, Morning Brief district-scope label).
- `opsNormByStore` → real read: `src/engine/forecast.js:2669`
  (`settings.opsNorm && (settings.opsNormByStore?.[loc]!==false)`).

Both are genuine, single-call-site reads — not orphans, just low-traffic settings. Every other
top-level key had either a UI write path in `src/views/management.js` (a `set(...)`/`inp2(...)`
row) or multiple real engine-side reads (`settings.X` / destructured `const{X}=settings`), or
both. No top-level `DEF_SETTINGS` key came back with **zero** reads outside its own declaration.

Full per-key grep counts (outside `src/constants.js`), for the record:

```
districtName:36  districtNameShort:1  userName:55  theme:113  colorMode:10  navStyle:25
defaultLandingPanel:19  weekStartDay:116  lyOutlierThreshold:4  mode:1362  cascade:102
plusUp:17  tolerance:285  weeksBack:78  useTrendInForecast:3  trendAlpha:5  useGCAModel:2
showGCAComparison:4  useEventRegistry:24  showDaypartSupplement:4  plusUpByStore:5
plusUpByPatch:2  trendWeights:6  laborGreenPct:11  laborYellowPct:9  laborCoachHrsPerDay:8
weather:265  opsMults:5  scoring:188  supervisorGroups:193  operators:133  doGroups:42
omGroups:45  storeLifecycle:14  storeOpenDates:10  metricActive:3  empiricalWeather:5
dialedIn:80  dialedInEnabled:49  opsNorm:10  opsNormByStore:1  useEmpirical:4
```

(`mode`/`tolerance`/`cascade`/`weekStartDay`/`theme` are inflated by being common words/widely-
threaded props elsewhere too — not evidence of anything, just noted so the raw numbers aren't
mistaken for a ranking of "how real" a setting is.)

## 3. Nested blocks — `scoring`, `weather`, `opsMults`

**`weather` sub-keys** (`enabled`,`hotDay`,`coldDay`,`niceDay`,`lightRain`,`heavyRain`,`highWind`,
`veryHighWind`): all read in `src/engine/forecast.js` (`getWxAdj`, ~lines 820-844), including
`ws.enabled` itself as the function's own early-return gate. Clean.

**`opsMults` sub-keys** (`oepeSeverePenalty`,`oepePenalty`,`oepeBonus`,`kvstPenalty`,
`kvsuPenalty`,`parkPenalty`,`tpphPenalty`,`tpphBonus`,`shortStaffPenalty`,`readyStaffBonus`,
`opsFactorFloor`): all read in `src/engine/forecast.js` (~lines 1143-1150), the ops-factor leg of
the forecast formula. Clean.

**`scoring` sub-keys** — one real, but already-documented, orphan cluster:

`src/engine/pipeline.js:510` reads the whole `scoring` object as `sc`, then
`computeOpsScore`/`computeCtrlScore`/`computeTrendBlendedScore` read every field off it. Grepped
every `sc.<field>` use in `pipeline.js` and diffed against the full `scoring` key list. Three
fields are referenced (`cashPts`/`tredPts`/`otPts`/`refundPts`/`discPts`/`cashT*`/`tredT*`/
`otT*`/`refundT*`/`discT*`/`kvst*`/`kvsu*`/`labor*`/`oepe*`/`tpph*`/`trendDamp`/`trendCap` — all
accounted for) **except** `parkMaxPts`, `parkPartialPts`, `parkPartialPct`. Confirmed zero call
sites for those three anywhere in `src/` outside their own declaration and the comment that
explains them.

This is **not a new finding** — `pipeline.js:242-245`'s own comment already documents it,
verbatim: park scoring was deliberately removed from `computeOpsScore` under dispatch #181
(2026-08-11), replaced by `src/engine/park-oepe-quadrant.js`'s park%×OEPE diagnostic (a
measurement tool, not a score component), and the comment explicitly says the three unused
`scoring.park*` fields are **"deliberately left in constants.js — #174 may still want tPark as a
target the diagnostic's quadrant split can reference, and removing unused config isn't this
issue's job."**

**Verdict: Tier C, no action.** Removing these would be reversing a documented owner-adjacent
product decision (dispatch #181) that explicitly anticipates a *future* dispatch (#174) wanting
the same fields back. The framework's own Tier C definition ("reversing a documented decision")
applies directly, and the code comment already is the write-up — there's nothing new to escalate
to the owner beyond what's already sitting in `pipeline.js` itself. Noting it here only so this
sweep's output is traceable to a real check, not skipped.

(`DEFAULT_TARGETS.tPark`, a sibling constant, is NOT dead — it's actively read by
`park-oepe-quadrant.js` and ~20 test files, exactly as the comment predicts. Don't confuse the
two: `scoring.parkMaxPts` et al. are the orphans; `tPark` itself is alive and well.)

## 4. Permanently-one-value toggle check

No live Supabase read attempted this session — a bare `env | grep -i supabase` was refused by
the auto-mode permission classifier (reasonable: credential-adjacent, and CLAUDE.md's own
standing PII/credential rules make that the right call to not push past). Per the dispatch's own
fallback instruction, reasoned from the real UI control path instead.

Spot-checked the booleans that looked most likely to be dead-by-default (`dialedInEnabled`,
`opsNorm`, `useGCAModel`, `useEmpirical`): all four have a real, user-operable control — a
checkbox or Toggle component wired to `onUpdateSettings`/`set(...)`, not a dead UI stub — in
`src/views/analytics.js` (`dialedInEnabled`, lines ~6449-6454) or `src/views/management.js`
(`opsNorm` line ~994, `useGCAModel` line ~960, `useEmpirical` line ~990). `dialedInEnabled`
specifically is also flipped programmatically by real app logic (Model Assignment backtest
apply-winners, analytics.js ~6286/6375/6379), i.e. it demonstrably changes at runtime, not just
in theory.

Found no comment admitting a toggle is inert, and no UI control that exists but doesn't actually
write the setting. **No permanently-one-value toggle findings** — nothing met the "real,
specific evidence" bar the dispatch brief set for this half of the dimension, so nothing is
flagged here on a hunch.

## Outcome

**Clean sweep.** No Tier A or Tier B changes. One Tier C item identified
(`scoring.parkMaxPts`/`parkPartialPts`/`parkPartialPct`), and it's already fully documented and
intentionally retained by a prior dispatch — flagging it here is a confirmation, not a new ask.
No code changes in this PR. Full suite (1066 files / 10071 tests) and `npm run build` both clean
on this branch before this memory file was committed (build: eager-payload 762.30 KB gzip vs the
850 KB budget, unaffected since nothing changed).
