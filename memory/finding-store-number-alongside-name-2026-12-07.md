# Finding: store number alongside store name — 2026-12-07

## The ask

Owner wants the store NUMBER shown alongside the store NAME everywhere the app currently shows
only the name.

## The real starting state (don't re-derive this)

There were already **two** existing helpers in `src/constants.js`, not one:

```js
const sName  = l => l + ' — ' + (STORE_NAMES[l] || l);   // "3708 — Ardmore-Broadway"
const sNameC = l => STORE_NAMES[l] || l;                 // "Ardmore-Broadway" (bare name)
```

`sName` was **already** the canonical "number + name" formatter — identical in shape to
`PanelControls.js`'s `storeLabel: (l) => (storeNames?.[l] ? l + ' — ' + storeNames[l] : l)`, which
already drives every `LocationSelector`/`PanelControls` picker (pills, dropdowns, multi-select —
all already show the number, confirmed via `panel-controls.test.js`). Before this dispatch,
`sName` was already wired into 145 call sites across 28 files. `sNameC` (the bare-name helper) had
208 call sites across 50 files, plus 5 more in `src/app/shell.js`/`src/app/App.js` outside the
original `views/features/components` grep.

**So the actual gap was narrower than it looked**: don't invent a third helper — just convert the
real, user-facing `sNameC(` display call sites to `sName(` wherever the number isn't already
shown some other way nearby. `sName`/`sNameC`/`storeLabel` all already agree on the exact same
`"<number> — <name>"` shape, so this is pure consistency work, not a new convention.

## What changed this pass

**~181 call sites converted from `sNameC(` to `sName(` across 49 source files** (42 in
`src/views/`, 5 in `src/features/`, 2 in `src/app/` — `shell.js`'s notification-bell rows + view
title, `App.js`'s "View as Store" picker + Brief scope label) **+ 4 test files** updated for the
new rendered text (one pre-existing test, `cash-variance-pattern-panel.test.js`, was already
flaky against today's date before this change — verified independently by stashing this work and
re-running it clean; not touched here, not caused by this pass).

Files touched (import line changed from `sNameC` to `sName`, or `sName` added alongside):
`analytics.js`, `time-off.js`, `labor-tools.js`, `pricing-engine.js`, `dt-speedofservice.js`,
`above-store-onepager.js`, `at-a-glance.js`, `calendar.js`, `delivery-reconciliation-panel.js`,
`location-intel.js`, `trend-report.js`, `inventory.js`, `pay-rate-history.js`,
`oil-efficiency.js`, `conversion-efficiency.js`, `weather-impact.js`, `price-change-impact.js`,
`loss-prevention-report.js`, `location-dossier.js`, `labor-opportunity-cost.js`,
`equipment-results.js`, `dt-oepe-report.js`, `daypart-oepe-report.js`,
`controls-food-cost-link.js`, `channel-mix.js`, `cash-variance-pattern.js`,
`targets-vs-actual-report.js` (1 of 3 sites), `patch-heatmap.js` (1 of 3 sites), `yoy-trends.js`,
`top-bottom-performers.js`, `schedule-retention.js`, `forecast-exceptions.js`,
`fob-reference-table.js`, `curated-home.js`, `weekly-count-status-report.js`,
`visit-readiness.js`, `targets-editor.js`, `store-dash.js`, `spot-check-ruler-report.js`,
`signals.js`, `role-explainer.js`, `report-subscriptions.js`, `opportunity-dollars.js`,
`management.js`, `projections.js`, `morning-brief.js`, `lifelenz.js`, `shell.js`, `App.js`.

**One real bug fixed along the way, not just reformatted:** `weekly-count-status-report.js` and
`visit-readiness.js` both had `sNameC(scope) || sName(scope)` — a dead fallback, since `sNameC`
always returns a truthy string (falls back to the raw loc, never `''`/`null`), so the `sName`
branch could never fire. Simplified to `sName(scope)` directly, which both fixes the dead code and
gets the number.

**One local name collision found and fixed:** `visit-readiness.js` had its own private
`const sName = loc => STORE_NAMES?.[String(loc)] || ('Store ' + loc);` (bare name, despite the
name) that shadowed the import and broke the build (`sName has already been declared`). Removed
the local duplicate — exactly the "check whether a helper exists before writing one" trap, just
discovered via a build error instead of a grep. That file's coaching-report `<h1>` used to render
`{name} #{loc}` (number already shown separately); since `sName` now carries the number itself,
dropped the redundant `#{loc}` span rather than double-showing it.

## What was deliberately left as bare `sNameC(` — and why (27 call sites, 14 files)

- **Sort comparators, never rendered as text** — `sNameC(a).localeCompare(sNameC(b))` used purely
  to order an array before it's rendered with the *converted* call site. `time-off.js` (2),
  `labor-tools.js` (1), `location-intel.js` (1), `pay-rate-history.js` (1), `patch-heatmap.js` (1).
- **Already paired with the number some other way** — converting would duplicate it:
  - `trend-report.js`: the on-screen table has a dedicated "Loc #" column (`r.loc`) right next to
    the name column; the CSV export and HTML print both already emit `loc` and `name` as two
    separate fields/columns.
  - `eom-supervisor.js`'s OP Supplies export: `['Store #', r => r.num]` + `['Store', r => r.name]`
    — two columns already.
  - `targets-vs-actual-report.js`'s `StoreWorkbookCard` header (1 of 3 sites) and its HTML print
    band both already render a separate `<span>`/`.loc` element with the bare number right next
    to the name.
  - `bullseye-tile.js`: both the tooltip and the hover card already append `' (' + loc + ')'`
    after the name.
  - `analytics.js` (2 of several sites): the Forecast Accuracy CSV export has a separate
    `Store#`/`Store Name` column pair; its on-screen "Needs Attention" store header already shows
    a separate `'· ' + loc` span right next to the name.
- **Genuinely space-constrained** (narrow table column / tight pill / chart axis label, the exact
  exception the dispatch brief named):
  - `analytics.js`: an SVG bar-chart axis label truncated to 2 words.
  - `at-a-glance.js`: a `maxWidth:100`, ellipsis-truncated drift chip — this exact spot has a
    standing comment (dispatch #127) about a *previous* truncation bug from cramming the name into
    too little space; adding the number back in would reopen the same problem.
  - `patch-heatmap.js`: the heatmap grid's own per-store cell (not its "selected cell" detail panel
    below, which *was* converted).
  - `calendar.js`: two `☑/☐` store-toggle pill lists (recurring-rule form + pending-item
    confirmation), `fontSize 7.5–8px`.
- **A shared helper left untouched, on purpose**: `src/components/ReportShell.js`'s
  `reportScopeLabel()` feeds BOTH the on-screen subtitle of every `ReportShell`-based report AND
  (through `buildReportFilename`'s own sanitizer) every one of those reports' export filenames.
  Converting it would ripple into every report built on `ReportShell`, several of which this pass
  already touched directly — deliberately left for a dedicated pass that can verify each
  consuming report rather than one blind find/replace with a wide, unverified blast radius.
- **A filename component, not display text**: `analytics.js`'s Date Range Report CSV filename
  (`_scope`) — the owner's ask is about what renders on screen, and this is sanitized to
  alnum-only before it ever reaches a filename anyway.

## The canonical shape, for a future pass to extend consistently

One function owns `"<number> — <name>"`: **`sName(loc)`** in `src/constants.js`, already exported
and already identical in shape to `PanelControls.js`'s `storeLabel()` (which every
`LocationSelector` picker already uses — never touch those, they're already correct).
`sNameC(loc)` stays as the bare-name helper for the contexts above where the number is either
already shown separately or genuinely doesn't fit. Don't add a third formatter.

## Verification

- `npm run build` clean before and after; entry-chunk payload unchanged (748.26 KB / 850 KB
  budget — pure string-formatting change, no bundle-size impact).
- Ran the ~308 test files that import any of the 51 touched source files (4 chunks), plus the full
  Time Off suite. 3 real failures found, all from rendered-text assertions on files this pass
  changed — fixed, with a comment explaining why the old assertion was stale, not worked around:
  - `dispatch-118-visit-readiness-headers.test.js` / `dispatch-73-visit-patterns-threshold.test.js`
    — rebuilt their fixture's expected store-name string from the real `sName()` helper instead of
    a hand-copied bare name, so they can't drift from the real format again.
  - `eom-count-notification-bell.test.js` — used to assert the row's text did **not** contain the
    raw loc number (guarding against a blank/raw-loc fallback bug); now the row legitimately
    contains the number as part of the real resolved label, so the assertion was flipped to assert
    the real expected string instead.
  - `dispatch-timeoff-capsule-reports-employee-admin-2026-12-06.test.js` — same pattern, one
    `'Location: Ardmore-Broadway'` → `'Location: 3708 — Ardmore-Broadway'`.
  - `cash-variance-pattern-panel.test.js`'s one failure is **pre-existing and unrelated** —
    confirmed by stashing this pass's changes and re-running it clean, where it fails identically.
    Not touched; flagged as a separate pre-existing issue, not fixed under this dispatch's scope.

## Remaining work for a future pass

- The 27 deliberately-skipped call sites above, if a future pass wants to push further (most are
  legitimately fine as bare names; `ReportShell.reportScopeLabel()` is the one with real further
  value, since fixing it once would propagate to every `ReportShell` report that still shows a
  bare name in its subtitle).
- This pass only converted `sNameC` sites in `src/views/`, `src/features/`, `src/components/`,
  and `src/app/` (shell.js/App.js, found opportunistically). `src/parsers/`, `src/engine/`, and
  test files were explicitly out of scope per the dispatch brief (internal logic/computation, not
  display) and were not audited.
