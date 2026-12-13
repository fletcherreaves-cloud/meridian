# Promo/Discount ROI "not showing data" — root cause (2026-12-13, Batch 4 / Wren)

## Mandate

Owner's note (Panel Readiness triage, `memory/plan-panel-readiness-triage-2026-12-13.md`
Batch 4): "not showing data, probably due to auto pulls — rewire or turn off." Standing rule:
measure before guessing. The owner's own hypothesis (auto-pull failure) was **wrong** — do not
re-raise it as the cause.

## What was actually measured

Live, service-role REST against production (`VITE_SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`),
calibrated the same way CLAUDE.md's "measure it" rule requires (a bad column name returned a
real `42703`, not silence).

1. **The sales/promo-spend data behind the Promo lever is NOT broken.** `daily_glimpse_daily`
   (the `glimpse` stream, not paused) carries fresh `promo_amt`/`promo_pct` through the most
   recent pull date. Ran `src/engine/promo-roi.js`'s real `buildDailyRecords`/
   `computePromoDiscountRoi` against real fetched rows (60-day window, 27 stores): `nRecords`
   resolves to real, non-zero values. The Discount lever's auto source (`qsr_cash_sheet` /
   `opsCashRows`) genuinely IS paused (QSRSoft Operator Security Notice compliance, same as
   every other QSRSoft credential-login pull) — but that was already correctly reported as
   `reason: 'no_signal_exists'`/falls back to `ctrlRows`, not the bug here.

2. **The real cause: the national promo calendar (`org_events`, `event_type:'promo'`) has
   covered essentially every single day since the 2026-01-07 calendar import, with ZERO gaps
   in all of 2026.** Measured by fetching all 70 `event_type='promo'` rows and merging their
   `[date_start, date_end]` intervals:
   ```
   2025-01-07 -> 2025-03-31
   2025-04-01 -> 2025-08-11
   2025-08-12 -> 2025-10-20
   2025-10-21 -> 2025-11-03
   2025-11-04 -> 2025-12-29
   2026-01-06 -> 2027-01-04        <- one continuous merged window, no gap anywhere in 2026
   ```
   Every row carries `scope:'all'` with `scope_locs` listing all 27 stores — so this is uniform
   across every store, not a per-store quirk. Spot-checked store `3708` directly: of 55 real
   sales-record days inside its known calendar window (`covStart`=2026-08-28 via earliest tag,
   `covEnd`=2027-01-04), **0 were untagged ("light")** — all 55 fell inside some overlapping
   national promo window.

3. **`src/engine/promo-roi.js`'s `matchedLift()` is an exogenous-tag MATCHED-DAY comparison**
   (dispatch-113.md, deliberately NOT a same-day-intensity split — that was measured biased
   twice, see `memory/finding-promo-roi-denominator-bias-2026-08-23.md`). The method needs a
   real UNTAGGED day to compare a tagged day against, per store, per day-of-week. With the
   calendar this saturated, no store has one anywhere in the loaded window — every per-dow
   cell fails the `light.length < minPerCell` guard, so `byStore` comes back empty for every
   store, for any date range the app would ever load today.

## The actual bug fixed here

`matchedLift()` had `nCandidates > 0` (a real calendar window exists for every store) but
`byStore.length === 0` (nobody scored) **with no `reason` field set at all** — unlike the
`nCandidates === 0` early-return path, which already set `reason: 'no_exogenous_tag_data'`.
The view (`src/views/promo-roi.js`) fell through to a generic, actively misleading fallback —
*"Not enough daily data... yet (needs ~4+ weeks... across both tagged and untagged days)"* —
which reads as "give it more time / load more weeks," the **opposite** of the real problem
(there is no untagged day left to find, no matter how many more weeks are loaded). This is
exactly the silent-blank failure mode dispatch-113.md's own `NO_DATA_COPY` principle already
exists to prevent for the other two reasons; it was never extended to this third, real case.

## Fix (Tier A — same file, same established pattern)

- `src/engine/promo-roi.js`'s `matchedLift()` now tracks, across the full coverage-restricted
  record set (before any per-store `minDays` filtering), whether **any** untagged day exists at
  all. If `byStore` ends up empty, it now reports a real `reason`:
  - `'no_light_days'` — zero untagged days anywhere in the loaded, coverage-restricted data
    (today's live state).
  - `'insufficient_matched_days'` — some untagged days exist, just not enough per store/
    day-of-week to clear `minPerCell`/`minDays` (a genuinely fixable "load more range" case,
    kept distinct so the two are never confused).
- `src/views/promo-roi.js`'s `NO_DATA_COPY` gained both reasons with honest, specific text.
  `no_light_days`'s copy says explicitly that this is **not a data-pull issue** and that fixing
  it needs either a real calendar gap or a different comparison method — a methodology call
  for the owner, not something this fix can silently resolve.
- `scoredNote` ("Scored N of M stores...") now only renders when `rows.length > 0` (a partial
  result) — it used to be the *only* explanation shown for a fully-empty result, and read as
  generic/unhelpful next to the new, specific `no_light_days` box.
- Tests: `src/__tests__/promo-roi.test.js` gained two engine-level regression tests
  (`no_light_days`, `insufficient_matched_days`, distinguishing all-tagged from
  mostly-tagged-with-one-gap) and one panel-level test rendering the real near-universal-
  coverage scenario and asserting the new specific copy appears and the old generic fallback
  does not.

## What was deliberately NOT done (flagged, not solved)

**"Rewire" is a methodology decision, not a mechanical fix, and is out of this dispatch's
scope.** The options available if the owner wants a number again while national promos keep
running near-continuously:
- Accept a same-day-intensity split again — already tried twice and measured biased in
  *opposite* directions at a true effect of zero (dispatch-113.md) — not recommended without a
  new way to de-bias it.
- Compare against a different baseline entirely (e.g. the same store/day-of-week a year ago,
  store-level sales trend residual, etc.) — a real redesign, not a tweak.
- Accept that this lever may simply have nothing to say in a promotional environment this
  saturated, and treat "cannot determine, here's exactly why" (now shown) as the correct,
  permanent state rather than a defect to keep chasing.

None of these were applied — this fix only replaces a silent/misleading blank with an honest,
specific one, per the task's own instruction to "fall back cleanly rather than showing blank"
when there's genuinely no good source to rewire to. The owner should decide which path (if
any) is worth it; recommend flagging this as a Pass decision card, not re-opening it as a bug.

## Files touched

- `src/engine/promo-roi.js` — `matchedLift()`, new `reason` on a fully-empty result.
- `src/views/promo-roi.js` — `NO_DATA_COPY` additions, `scoredNote` gating.
- `src/__tests__/promo-roi.test.js` — 3 new tests.
