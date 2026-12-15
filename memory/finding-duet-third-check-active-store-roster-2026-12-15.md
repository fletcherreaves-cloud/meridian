# Duet third-check cards 5 / 13 / 4 — the active-store roster (2026-12-15, v6.151)

## Card 5 — why the app counted 28 stores

Measured 2026-12-15, **service-role key** (`SUPABASE_SERVICE_ROLE_KEY`), REST reads:

- `tenant_stores`: 27 rows; `44689` present, `18213` absent.
- `org_config` key `app_settings`: `storeLifecycle = {18213: '2026-11-10'}`, `storeOpenDates = {44689: '2026-11-16'}`.
- `labor_rows` (`report_date >= 2025-11-01`): `18213` -> 263 rows (newest 2026-07-23), `44689` -> 15 rows.

Two independent leaks, same cause (nothing asked "is this store still open?"):

1. `ds.storeIds` (`pipeline.js` `dsAutoStoreIds`) is the UNION of every loc in any STREAMS row, so a closed store
   with history stays in it forever. `App.js` `rawStores` -> `stores` -> every panel's `allLocs`/`s.length` came
   from it (Intelligence Summary "28 locations", forecast "0/28", Tolerance "X of 28", Patch Heatmap, Bullseye,
   Forecast Accuracy Leaderboard #13, District Revenue-at-risk "of 28", Model health label).
2. ~90 sites read `Object.keys(STORE_NAMES)` (a NAME registry — must keep 18213 so `sName('18213')` resolves).

**Source of truth: `constants.js` `isStoreActive` / `activeStoreLocs` / `activeStoreCount`** (date-aware over
`storeLifecycle` + `storeOpenDates`, explicit-settings or live-singleton call shapes). `pipeline.js`
`activeBuildLocs` is what `App.js` builds `stores` from.

**The line:** active rollups / lists / rankings / "X of N" denominators = active roster. A loc's historical rows
(date-bounded queries, drill-downs, record days, backtests, SAGE's 60-day windows) are untouched; a closed store's
own Store Dashboard still opens (`closedStoreForDrill`). `STORE_NAMES` is never trimmed. `ds.storeIds` itself still
lists 18213 on purpose.

**Review round 2 (2026-12-15) — the window rule.** Dropping a closed store from `stores` also dropped its real
days from every SUM over a window that includes them. Rule now in `constants.js`: LISTS / COUNTS / "X of N" use the
active roster as of today (`activeStoreLocs`, business date, never the UTC day); a SUM over `[s,e]` includes every loc
open on ANY day of it (`isStoreActiveInWindow` / `locsForWindow`). Wired on Home (`closedLocs` prop -> `sumLocs` for
sales/labor/service/controls/FOB/digital + per-week in `computeWeeklyTrend`). **Known gap:** panels with their own date
picker that take `stores` (date-range report, PVSA, EOM...) still sum the active roster — wire them with `locsForWindow`.
First paint: constants.js seeds the singletons from `mf_settings` at module load; App.js re-seeds in render and gates
`stores` on `rosterReady`; `{}` now clears. ~60 more user-visible pickers/rosters converted (see changelog 6.151 for the
complete list); deliberately left on the full registry: SAGE 60-day builders, Analytics audit grid + user-window "All"
reports, Records, backtest/forecast engines, Signals quadrant, Settings Store Status editor.

## Card 13 notes

- (c) OEPE targets 75s–210s are real: `yearly_targets.oepe_pace` (2026, 27 rows) matches `DEFAULT_TARGETS.tOepe`
  for every store exactly (33109 Marietta 75 … 43701 Ponce 210). `44689` has NO `yearly_targets` row — its target is
  a placeholder copy of 18213's (constants.js comment).
- (d) The "4 abandoned cars per 30 s" line was `gap/30*4` with no source; abandonment is not measured
  (`memory/data-acquisition-shopping-list.md` §M). Removed, not cited.

## Card 4 — pairs are different computations

District Score (avg store 0.6 Ops + 0.4 Controls, trailing ~4-6 wk) vs Overall District Health (5 Pulse metrics,
toolbar range); findings count vs heatmap store count; Movers DT = one business day vs Bullseye = 6-wk avg; Digital
denominator = Ledger/Sales Mix `allNetSales` vs Net Sales tile = DAR chain. Labeled, not forced equal.
**Unresolved honestly:** Pauls Valley OEPE 170s (page) vs 177s (District card) — both read the same `store.p.oepe`
object; no second formula exists. Not reproduced as a code difference (suspect: captured across a deferred `ds`
rebuild, or a 2-wk/4-wk column). Both are now labeled 6-wk.

## Out-of-scope request received mid-task

A coordinator message asked for a cash-O/S "closed business day only" alert protection and referenced "your card-2
cash work" / "your existing 'cash O/S unverified' WATCH rule". Neither is part of this task (cash alert evaluation is
Wren's); not built here. Needs routing to the cash owner.

## Round 3 decisions (per-site, 2026-12-15) + exports/props for the #2454 merge

Roster wedge/28 fixes: `rosterSource` ('persisted'|'pending'|'cloud'|'fallback') in App.js; watchdog 10 s; no-Supabase
branch; only KNOWN sources seed the live singletons; `FALLBACK_STORE_LIFECYCLE` ({18213:'2026-11-10'}) used by the ROSTER
helpers only while no lifecycle was ever supplied (explicit `{}` still means none closed; org-group accessors untouched).
Module constants: `lazyRoster()` Proxy; ratchet `store-roster-ratchet-2026-12-15.test.js`.

Per-site: shell dev strip, session.js messages, security-panel list, labor-tools label + backtest default roster,
record-day, location-intel progress, Signals ParkOepeTab -> ACTIVE. LEFT (by design): analytics.js audit grid
(`ds.storeIds` = what is loaded on this device), analytics.js 5101 (already intersected with active `stores`) and 6869
(user-window "All" report -> now closedStores-aware in DateRangeReport), SAGE 60-day builders, Records engine.
Still understated for windows before 11/10 (use `locsForWindow`): Projection vs Actuals, EOM Dashboard/Supervisor,
Labor Analytics, Forecast Reports, Performance Trends, other panels with their own date picker over `stores`.
`tgtReal` = "at least one in-scope store has a real target" (a mixed district average is labeled Target, not Default).

Exports/props added (for union with #2454): constants.js `setLiveStoreOpenDates`, `FALLBACK_STORE_LIFECYCLE`, `lazyRoster`,
`isStoreActive`, `isStoreActiveInWindow`, `locsForWindow`, `activeStoreLocs`, `activeStoreCount` (+ `setLiveStoreLifecycle`
now accepts `{}`); pipeline.js `activeBuildLocs`, `buildDrillStore`; at-a-glance.js `moversBehindLabel`, `AtAGlance` prop
`closedLocs`, `computeWeeklyTrend(…, opts)`; analytics.js `DateRangeReport` prop `closedStores`; store-analytics.js
exports `TabDigestRow`; App.js `rosterSource`/`rosterSettings`/`closedStoresBuilt`/`aagClosedLocs`.

Trends (after #2455): `TrendReportPanel` takes `closedLocs` (App `scopedClosedLocs`); `computeScopeSummary(ds, actRows, activeLocs,
periods, extra)` widens per period with closed stores open in the window OR the LY window. Without it the all-stores
line drifts (+2.42 -> +3.80 Nov, +4.22 -> +6.36 Dec). New prop/arg for the #2454 union: `closedLocs`, `extra`.

## Round 4 (third review)

- **Window sums — fixed vs noted.** FIXED (closed store's traded days included): Home, Date Range Report (`closedStores`),
  Trends Email Summary (`closedLocs`). NOTED via `ClosedStoreNote` (text from `closedStoresInWindow`, i.e. the lifecycle):
  EOM Dashboard, Projection vs Actuals, Labor Analysis, Forecast Reports. Still silently active-only (no note): any other
  panel with its own date picker over `stores`; wire with `locsForWindow` or add the note.
- **rosterSource** is `engine/roster-source.js` (pure reducer; tested in `roster-source-reducer-2026-12-15.test.js`). A cloud
  `app_settings` row WITHOUT a `storeLifecycle` key = not known -> fallback; explicit `{}` = nothing closed -> cloud.
- **Fallback is not tenant-scoped.** `FALLBACK_STORE_LIFECYCLE` (18213) applies to any tenant whose cloud settings are
  missing. Cheap restriction not available (no tenant id in the client roster path); harm is nil in practice because an
  NSN is globally unique -- a second operator cannot own store 18213, so the fallback can only hide a loc their data lacks.
  If a future tenant ever shares a store number, move the fallback into org_config.
- **lazyRoster caveat:** `useMemo(() => ALL_LOCS..., [])` consumers compute once and do NOT react to a later roster change
  (the Proxy identity is stable). Fine for first-visit correctness; add the roster to deps if a panel must update live.
- `rosterReady` stays a plain, obviously named const in App.js (for Osei's `computeAagGates` fold in #2454).
