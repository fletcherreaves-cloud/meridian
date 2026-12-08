# GM Monthly Recap — digitizing the real paper scoring form (2026-12-08)

## Why

Owner sent a photo of the real paper "2026 MONTHLY RECAPS" GM scoring/bonus form — the
actual mechanism GMs are reviewed and paid bonuses on today — and asked for it to be
digitized and tied to real Meridian data where possible, then incorporated into the app
**as the primary GM review process**, with the existing semi-annual Performance Reviews
system kept intact as a secondary "library" option, not removed.

Verbatim ask (second message, elaborating intent): *"this is how the gms are reviewed
currently, need to incorporate as review process for them in app. do not remove existing
review work, rather make this primary, with other in a library of options or similar. may
want to open up to tracking ongoing throughout month and users be able to see progress. PAC
will be manually uploaded once it arrives, usually 2-3 weeks after eom completes. payed out
to managers generally ~3 weeks after eom"*

So three hard requirements: (1) don't touch the existing Reviews/Customize system, (2) make
this the new default/primary tab, (3) support ongoing mid-month entry/progress-tracking, not
just an end-of-month-only form — PAC is the one line item that is deliberately always late
and always manual.

## What shipped

- `src/engine/gm-monthly-recap.js` — pure engine. `RECAP_LINE_ITEMS` (18 items, weights sum
  to exactly `RECAP_TOTAL_POINTS = 100` excluding the EcoSure bonus and the contacts-800
  penalty), `computeMonthlyRecap({ds, loc, year, month, manualInputs, smgRows, gradedVisits})`,
  `rateForScore`/`RECAP_RATE_TABLE` (the form's own GM Score% → Rate% payout breakpoints).
- `supabase/schema-gm-monthly-recap-2026-12-08.sql` — `gm_monthly_recaps` table
  (`loc, year, month` unique, `manual_inputs jsonb`), loc-scoped RLS mirroring
  `time_off_balances`'s own pattern. **Run live and verified** via the Supabase Management
  API (table, all 7 columns, unique constraint, index, and RLS policy all confirmed present).
- `src/lib/supabase.js` — `loadGmMonthlyRecap`, `loadGmMonthlyRecapsForLocs`,
  `saveGmMonthlyRecapInputs` (merge-upsert on `manual_inputs`, never blind-overwrite — this
  is what makes "ongoing tracking throughout the month" safe for more than one editor).
- `src/views/gm-monthly-recap.js` — `GmMonthlyRecapPanel({ds, userId})`. Store + month
  picker, one row per line item with a source badge (auto/visit/manual) and an input control
  driven by `inputKind` (percent/seconds/dollars/count/weeks/passfail/points), target/points
  columns, a summary band (earned points / score% / rate% / unresolved-item count), Save.
  Admin override always wins over the live-computed value, same convention as Time Off's
  `applyAutoGrant`.
- `src/views/performance-reviews.js` — `GmMonthlyRecapPanel` wired in as a new `'recap'` tab,
  first in the tab list and now the **default tab** (`initialTab || 'recap'`). The pre-existing
  `'reviews'`/`'customize'` tabs and all their code are completely unchanged.
- `src/app/App.js` — passes `userId` through to `PerformanceReviewsPanel`.
- `src/__tests__/dispatch-gm-monthly-recap-2026-12-08.test.js` — 15 tests on the engine.
- Updated 10 existing Performance-Reviews UI test files to pass `initialTab: 'reviews'`
  explicitly (`departure-auto-finalize-ui`, `dispatch-152-ui-crash-guard`,
  `dispatch-157-period-status`, `dispatch-157-segmented-review-ui`,
  `dispatch-159-review-autofill-button-gate`, `dispatch-location-attribution-ui`,
  `dispatch-perf-review-autofill-window-widen-2026-10-13`,
  `dispatch-review-list-search-score-filter`, `dispatch-review-yoy-trend-2026-09-23`,
  `missing-review-targets-banner`) — every one of them renders the panel directly and was
  exercising the Reviews tab's own behavior under the old default; none of them were testing
  "what tab opens by default," so pinning the tab they actually test is the correct fix, not
  a workaround.

## Per-item source mapping (why each item is auto / visit / manual)

Verified against real code before tagging, never guessed:

| id | source | reasoning |
|---|---|---|
| `pac` | manual | Owner-stated: PAC arrives 2-3wk after EOM by design — always late, always manual, by definition not automatable within the month it scores. |
| `labor` | auto | `metric-source.js` `METRIC_SOURCES.laborPct`, target from `DEFAULT_TARGETS[loc].tLabor`. |
| `fob` | auto | `METRIC_SOURCES.fobPct`, target from `DEFAULT_TARGETS[loc].tFOBBonusBase`. |
| `clean_walk` | visit | `ds.gradedVisits` (same CFV data Visit Readiness already uses), most recent as-of the report month. |
| `food_safety_walk` | manual | Squadle food-safety walks are third-party with no existing pull script in this repo. |
| `op_excellence` | manual | No confident metric mapping found for this line as the form states it. |
| `weekly_gm_sheet` | manual | No live source — a physical/manual weekly sign-off, `inputKind:'weeks'` (count of weeks completed that month). |
| `voice` | auto | `ds.smgRows` district-weighted `osatTop2`, response-count-weighted per `districtSmgAverage`. |
| `b2b` | auto | `ds.smgRows` `osatB2B`, same weighting. |
| `contacts_800` | manual, `penalty:true` (`maxPoints:0`) | `targets-vs-actual.js`'s own header explicitly says there is no live source for 1-800 contact counts. Only ever subtracts. |
| `crew_accounts` | manual | Deliberately NOT conflated with the existing T-Reds loss-prevention metric already in Signals — a different, named concept on the form ("crew accounts" reds), flagged as an open question rather than guessed equal. |
| `ecosure` | visit, `bonus:true` (+5 pts on top of the 100 base) | `ds.gradedVisits` EcoSure record, same real-vs-proxy logic Visit Readiness's `fsSource==='ecosure'` branch already uses. |
| `digital` | manual | `ds.digitalAppRows` exists but is QSRSoft-compliance-paused per CLAUDE.md's Operator Security Notice — not pulled from. |
| `oepe` | auto | `METRIC_SOURCES.oepe`, target `DEFAULT_TARGETS[loc].tOepe`, `inputKind:'seconds'`. |
| `kvs` | auto | `METRIC_SOURCES.kvst`, target `DEFAULT_TARGETS[loc].tKvst`, `inputKind:'seconds'`. |
| `promo_refund` | auto | `METRIC_SOURCES.promoPct`. |
| `cash_minus` | auto | `METRIC_SOURCES.cashOSAmt`, `inputKind:'dollars'`. |
| `second_side` | manual | No confident metric mapping; `fixedTarget: 0.60` is the literal ">=60%" handwritten on the form, kept as the only hardcoded threshold since it's the form's own number, not an invented one. |

## Deliberately NOT done (flagged as open questions for the owner)

- **The handwritten "ADD THIS YEAR 65-60%" margin annotation on the payout table was NOT
  applied.** `RECAP_RATE_TABLE` implements the table exactly as typed/printed (50/60/70/80
  breakpoints). Changing payout breakpoints is a real compensation decision, not an engineering
  judgment call — needs an explicit yes/no from the owner before it changes what GMs get paid.
- **"Crew accounts" was NOT assumed to equal T-Reds.** They may be the same concept under a
  different name, or may not be — asking rather than guessing on a line that feeds a payout.
- **No automated pull was built for PAC, Squadle food-safety walks, Op Excellence, Weekly GM
  Sheet, 1-800 contacts, Digital %, or Second Side %.** Per CLAUDE.md's "manual sourcing is
  always temporary" rule, each should be automated later if it proves worth having — PAC
  specifically never will be (it is late by the business process itself, not a data gap).

## Design decisions carried over from existing conventions

- **Admin-override-always-wins**: any `manualInputs[item.id]` entry overrides the live-computed
  value, same as Time Off's `applyAutoGrant`. `target` is always computed independently and
  shown even when the result is overridden, for context.
- **`manual_inputs jsonb` merge-upsert, never blind-overwrite** — supports one person entering
  a mid-month value and another entering a different line item later in the same month without
  either clobbering the other. This is what makes "ongoing tracking throughout the month" safe.
- **No upper clamp on `scorePct`** — EcoSure's 5 bonus points are a real bonus *on top of* the
  100-point base per the form's own wording; a clamp at 100% would silently defeat the entire
  purpose of the bonus category. Lower clamp at 0 is kept, so a large penalty can't go negative.
- **RLS policy mirrors `time_off_balances`'s own loc-scoped pattern exactly** —
  `(select public.my_locs()) is null or ltrim(loc,'0') in (select unnest((select public.my_locs())))`.

## Deferred, not yet requested

- No "library of other review options" IA restructuring beyond adding the new default tab —
  the owner's ask was "may want to," not a concrete spec yet.
- No new role/permission gating specific to editing a Monthly Recap — it currently inherits
  whatever gate the Performance Reviews panel itself already uses.
