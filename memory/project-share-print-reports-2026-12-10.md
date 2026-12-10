# Share button on printed/exported reports (Sous Chef rollout, 2026-12-10)

## What was asked vs. what was actually true to measure first

The dispatch's framing was: *the real, app-wide native-share affordance still doesn't exist —
only two narrow link-copy buttons (Count Cycle, EOM Scoreboard) have it.* **That framing is false
as measured against the live code, and this file says so plainly rather than re-building
something that already shipped:**

- `src/utils/share.js`'s `shareOrCopy()` (url/text/title → OS share sheet → clipboard fallback)
  shipped 2026-09-01 (v5.309) and is exactly what Count Cycle / EOM Scoreboard use.
- The **app-wide version the owner actually asked for** ("I want that expanded app wide though…
  even better if it screenshots the whole screen") also already shipped the same day (v5.313):
  `ScreenshotShareButton` lives **inside `RoutePanelShell`** (`src/components/ModalShell.js`), so
  **every `route:true` panel already has a "📸 Share" button for free, zero per-panel wiring** —
  see `memory/project-share-screenshot.md`. This already covers Visit Readiness, Food Cost (FOB
  EOM), Performance Reviews — all three are `route:true` in `panel-registry.js`.
  **Do not re-build this. It is not what this dispatch's gap actually is.**

So the owner's later "where do I find that share feature" is a *discoverability* question about
a button that already exists on every route panel's header, not evidence the feature is missing
— that's a separate, smaller follow-up (naming/visibility), not addressed here.

## The real, narrower gap this dispatch closes

`ScreenshotShareButton` shares an image of **the live panel UI as currently filtered/scrolled**.
It does **not** help with the panel's own **printed report** — the formatted, print-styled HTML
document several panels build and hand to `printHtml()` (`src/utils/print-html.js`) specifically
to be printed, PDF'd, or (per several buttons' own labels) "shared." Two panels in this exact
bounded set (Smart Targets, GM Monthly Recap) also are **not** wrapped in `RoutePanelShell` at
all, so they had *no* share affordance of either kind before this change.

`printHtml()` is used at **63 call sites across 37 files** — adding a Share button to it
unconditionally would have been an unannounced app-wide rollout, which the dispatch explicitly
said not to do. Instead, `printHtml(html, opts)` grew an **opt-in** `opts.share = { title }`:
when passed, the print overlay's button bar gets a third "📤 Share" button that reuses the exact
same primitives `ScreenshotShareButton` already uses — `capturePanelScreenshot()` (html2canvas,
lazy-loaded) on the iframe's rendered document body, then `shareFileOrSave()` (OS share sheet →
clipboard-image → PNG download). The other ~32 files' `printHtml()` calls are **completely
unaffected** — this was checked against `print-html.test.js`'s 7 existing tests, all still green,
none of which ever pass `opts.share`.

`shareOrCopy()` itself got one small, backward-compatible extension: its clipboard fallback used
to only fire for a `url` payload. A caller with `text` and no `url` (GM Monthly Recap, below) now
falls back to clipboard-copying the **text** instead of silently doing nothing. No existing call
site (Count Cycle, EOM Scoreboard) ever omits `url`, so this changes no existing behavior —
checked directly against all 7 tests in `share-util.test.js`.

## Exactly which call sites got Share — and which didn't

| Panel | File | Function | What's shared | Pre-existing 📸 RoutePanelShell share? |
|---|---|---|---|---|
| Food Cost / FOB (End of Month) | `src/views/fob-eom.js` | `PrintReport`'s `handlePrint` | Image of the FOB troubleshooter text report (priority recount list, count alerts, compliance) | Yes (whole panel) — this adds the REPORT itself, not the live grid |
| Performance Reviews | `src/views/performance-reviews.js` | `printReview` (the completed semi-annual/annual review PDF) | Image of the filled-in review | Yes (whole panel) |
| Performance Reviews | `src/views/performance-reviews.js` | `printCheckpoint` (Monthly 1:1 Checkpoint) | Image of the checkpoint doc | Yes (whole panel) |
| Smart Targets ("Monthly Targets group report") | `src/views/smart-targets.js` | `printReport` (scope-filtered table: store/patch/state) | Image of the scoped Smart Targets table | **No** — `SmartTargetsPanel` is a standalone fixed overlay, not `RoutePanelShell` |
| Visit Readiness | `src/views/visit-readiness.js` | `doPrint` → `openPrint` (district/scope full-audit or summary report) | Image of the readiness audit report | Yes (whole panel) |
| Visit Readiness | `src/views/visit-readiness.js` | `printStoreReport` (per-store coaching one-pager) | Image of the one-pager | Yes (whole panel, but this report isn't on-screen at all) |
| GM Monthly Recap | `src/views/gm-monthly-recap.js` | new `shareRecap` (Monthly Entry tab) | **Plain text** (no printable report exists here yet — see below) | Indirectly, via the parent Performance Reviews `RoutePanelShell` |

**Deliberately left out, named:**
- `performance-reviews.js`'s `printBlankForm` (blank semi-annual review template — no data to
  share) and `buildShiftManagerStoreReportHtml`/`ShiftManagerReportForm` (Shift Manager Store
  Report — a different report type, not a performance review).
- GM Monthly Recap's **Year Tracking** tab (group/store rollups across quarters/year) — only the
  Monthly Entry tab (the single-store/single-month recap, the one the dispatch's "form" language
  actually describes) got Share.
- The other ~32 files' ~58 remaining `printHtml()` call sites (Inventory Control, EOM Supervisor,
  Signals, Trend Report, Promo ROI, Graded Visits, and more) — `opts.share` exists for them to opt
  into on a later pass, but none were touched here.
- All ~90 remaining panels app-wide, per the dispatch's own bound.

### GM Monthly Recap — the one real gap in the "already has print/export" premise

Measured directly (grepped the file): `gm-monthly-recap.js` has **no `printHtml`, no CSV export,
no print button at all** — the dispatch's framing assumed it had a printable PDF to attach Share
to, and that printable view doesn't exist yet. Rather than build a new print view just to hang a
Share button on it (out of scope here), this shares the same per-line-item data already on screen
as **plain text** via `shareOrCopy({title, text})` (store, month, each line's result + points,
total score, GM payout rate) — closer in spirit to FOB's own plain-text report than to a
screenshot. A real printable GM Monthly Recap PDF (store-ready, signable) is a legitimate
follow-on, not done here.

## Verification

- `src/__tests__/print-html.test.js` (7 tests, no `opts.share`) — unaffected, all green.
- `src/__tests__/share-util.test.js` (7 tests) — unaffected, all green.
- `src/__tests__/share-file-util.test.js`, `native-share-count-cycle.test.js`,
  `native-share-eom-dashboard.test.js`, `route-panel-shell-screenshot-share.test.js` — unaffected,
  all green (Count Cycle / EOM Scoreboard's existing behavior is untouched, additive only).
- Full suite + `npm run build` + eager-payload gzip size run in this same PR — see the commit body
  for the numbers.
