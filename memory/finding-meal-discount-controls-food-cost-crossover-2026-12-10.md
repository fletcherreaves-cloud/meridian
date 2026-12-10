# Meal Discount % — cash-controls ↔ food-cost crossover (2026-12-10)

## The ask

Owner, mid-conversation, unprompted: *"which reminds me, at some point we have to link cash
controls to food cost and report that as well."* He specifically flagged **meal-discount %** as
a real crossover metric worth surfacing in the EOM/FOB report family, because comp meals are
real dollars leaving the food-cost bucket — but this overlaps cash-controls loss-prevention
tracking too.

Scope, deliberately narrow: surface ONE real metric in a place it belongs. Not a new
cross-report reconciliation system, not a redesign.

## What "meal-discount %" actually is — there is no field by that name

Audited `src/engine/signal-registry.js`'s Controls loss-prevention metric group (`key: 'controls'`,
lines ~119-151) — T-Reds Before/After %+count, cash/cashless refunds, promo, disc, POS-over $,
cash O/S $, as named in the dispatch. **No field in that group, or anywhere in the registry, is
literally named "meal discount %".**

The closest real atoms are **`empMealAmt`/`mgrMealAmt`** — "Employee Meal ($)" / "Manager Meal
($)" — which ARE already part of that same `'controls'` group (added 2026-10-15, lines 146-150
of signal-registry.js), not the `'food_cost'` group. These are a genuinely different real-world
measurement from the FOB report's own `empMeal` %/`empMgrMealsAmt` (food-cost side, `fobRows`/
`qsr_fob`) a few hundred lines earlier in the same registry — Daily Glimpse's "Manager Discount
Amt" / register-level meal tracking vs. QSRSoft's FOB P&L Emp/Mgr Meals component. Two systems
independently tracking overlapping real-world events (a free/discounted employee or manager
meal), never previously put side by side anywhere in the app.

## The real find: a field literally named `mealDiscAmt` already existed, unwired

Checking `empMealAmt`/`mgrMealAmt`'s real auto/cloud source via `src/engine/metric-source.js`
(per the standing "source through the shared helpers" rule) turned up something better than
expected: `src/lib/supabase.js`'s `loadOpsCashSheet` (table `qsr_cash_sheet`, fed by the auto
QSRSoft ops-pull API script — an API pull, not even emailed, per the "API over email,
forward-only" standing rule) **already computes**:

```js
mealDiscAmt: (r.emp_meal_discount_amt || 0) + (r.mgr_meal_discount_amt || 0),
```

— a field with the *exact* name this crossover needed, sitting on the `opsCashRows` auto stream.
Confirmed via grep: **zero `METRIC_SOURCES` chains referenced `opsCashRows.mealDiscAmt` before
this work.** Every sibling Controls $ field fed by this same stream (`discAmt`, `cashOSAmt`,
`promoAmt`, `tRedAAmt`, etc.) already places `opsCashRows` first, ahead of `glimpseRows` /
`cashRows` / `ctrlRows` — `empMealAmt`/`mgrMealAmt` were wired before `opsCashRows` existed
(dispatch "Notes 60", 2026-08-08) and never got the same upgrade `discAmt`/`promoAmt`/etc. got
later (#175, #180). This is the same "re-measure, don't trust the doc" pattern CLAUDE.md's
standing rules describe for QSRSoft token handling — here it was `metric-source.js` itself that
was stale, not CLAUDE.md.

## What was wired (`src/engine/metric-source.js`)

```js
mealDiscAmt: { mode: 'any', srcs: [['opsCashRows', 'mealDiscAmt']],
               derive: { inputs: ['empMealAmt', 'mgrMealAmt'], fn: (emp, mgr) => (emp || 0) + (mgr || 0) } },
mealDiscPct: { mode: 'any', derive: { inputs: ['mealDiscAmt', 'sales'],
               fn: (c, s) => (s > 0 ? c / s : null), kind: 'ratio' } },
```

- **`mealDiscAmt`** — primary source is `opsCashRows.mealDiscAmt` (real, auto, freshest). Falls
  back to the derive (sum of the already-chained `empMealAmt` + `mgrMealAmt`, which themselves
  resolve `glimpseRows` → manual `ctrlRows` → manual `auditRows`, cashier-only, summed) for any
  date `opsCashRows` doesn't cover. This is the exact same `srcs` + fallback-`derive` hybrid shape
  already used by `condiment`/`empMeal`/`statVar`/`unexplained`/`paperCost` a few hundred lines up
  — not a new pattern.
- **`mealDiscPct`** — %-of-sales, `kind: 'ratio'` so `metricSumRatio` gives the true dollar-weighted
  Σ$/Σsales rollup (CLAUDE.md's "never average averages" / dollar-weight standing rule), not
  `metricAvg`'s mean-of-daily-%. Directly comparable in shape to the FOB report's own `empMeal` %.
- **`mode: 'any'`** on `mealDiscAmt` (not `empMealAmt`/`mgrMealAmt`'s `'pos'`) — a genuine $0
  meal-discount day is a real reading on `opsCashRows` (every `qsr_cash_sheet` row resolves the
  sum, defaulting a null column to 0 rather than being absent), matching every other
  `opsCashRows`-primary $ field's mode in this file section (`discAmt`/`cashOSAmt`/`promoAmt` are
  all `'any'`).
- **`direction` left deliberately UNSET on both new keys.** `empMealAmt`/`mgrMealAmt`'s own
  comment (signal-registry.js, lines ~143-145) already rules meal $/counts "operational facts,
  not a direction this app has ever ruled on" — unlike discount/refund/override, which ARE
  loss-prevention metrics where more is unambiguously worse. The FOB-side `empMeal` %'s own
  `direction: 'lower'` a few hundred lines earlier in `metric-source.js` is a SEPARATE,
  food-cost-framed ruling on the same real-world quantity — deliberately not carried over to the
  cash-controls side rather than silently overridden. Two systems, two framings; this crossover
  surfaces both without forcing one ruling onto the other.

No day-boundary math involved (both legs are already daily-bucketed records, not hour-level), so
the 4am-business-day cutover helpers in `src/utils/date.js` don't apply here.

## Where it's surfaced (`src/views/analytics.js`, `FOBAnalysisPanel`)

Added as a new, clearly-labeled reference card right under the existing FOB Contributors table in
Food Cost → FOB Analysis (Classic view), next to the "Emp / Mgr Meals" row that table already
renders:

- New `mealDiscCross` memo computes `metricSumRatio(ds, fobActiveLocs, {s,e}, 'mealDiscPct')` for
  the panel's own selected month + store scope (`fobActiveLocs` already resolves
  all/OK/FL/single-store — reused as-is, no new scoping logic).
- Renders the %, the Σ$/Σ$ it was built from, store-day count, and an explicit "no cash-controls
  meal data for this scope/period — not a zero" state when `metricSumRatio` returns `null` (per
  its own documented contract: null is a real "cannot compute" signal, never silently shown as 0).
- A tooltip names the real fallback chain (`opsCashRows` → Daily Glimpse → manual Controls →
  Register Audit) and explicitly calls out that this is compared against, not merged into, the
  FOB report's own food-cost-side Emp/Mgr Meals % line.

**Deliberately NOT folded into `FOB_COMP`/`computeFOBMetrics`.** That array/function operates on
`fobRowsEff`'s own per-row %-fields (the FOB report's OWN component shape, from `qsr_fob`/manual
`fobRows`) — a completely different data source from the cash-controls streams this crossover
reads. Mixing the two into one array would silently corrupt `computeFOBMetrics`'s six-component
Food-Over-Base sum and the `aboveCount`/checklist/print-report logic built on top of it, all of
which assume every row genuinely sums into FOB%. This stays a separate card instead.

## What this is not

- Not a new automated pull — both `opsCashRows` and the `empMealAmt`/`mgrMealAmt` fallback chain
  already existed and were already auto-first; this dispatch only added the missing derive/ratio
  wiring and the display. No `sync-failure-watch.yml` entry needed (no new workflow), no new
  Supabase table (no new persistent data type — this is a derived read-time metric), no new
  manual-upload fallback to design (the existing `ctrlRows`/`auditRows` legs already are the
  manual fallback, named explicitly in the UI tooltip, per "a newly-automated metric always names
  its manual fallback explicitly").
- Not a reconciliation system. No automatic "flag when FOB and Controls disagree by X%" logic was
  built — the owner asked to see the number, not to adjudicate a threshold. A gap between the two
  lines is presented as "worth a look," not scored.

## Files touched

- `src/engine/metric-source.js` — `mealDiscAmt` + `mealDiscPct` added to `METRIC_SOURCES`.
- `src/views/analytics.js` — `metricSumRatio` import, `mealDiscCross` memo, new reference card in
  `FOBAnalysisPanel`'s Classic view render.
- `src/app/changelog/6.046.js` + regenerated `src/app/changelog-latest.js`.
