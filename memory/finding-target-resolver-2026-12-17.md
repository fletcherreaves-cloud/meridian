---
name: finding-target-resolver-2026-12-17
description: Phase 1 of the one target resolver (card req-1797474900003, v6.193). What resolveTarget returns, the lens rules (D7), the Daily-tab switch (D8), and the live side-by-side against the seven old paths for Dec 1-16 2026 and Jan 2027.
metadata:
  type: finding
---

# One target resolver, phase 1 (2026-12-17)

`src/engine/target-resolver.js`: `resolveTarget(loc, date, metric, lens, data, opts)`. Pure function over rows the
caller passes in (`data.yearly` = `ds.allYearlyTargets`, `data.monthly` = `ds.allMonthlyTargets`, `data.overrides` =
`target_overrides` rows or `ds.targetOverrides`). Returns `{value, field, source, flags, basis}`. It builds on
`targets-by-date.js` (`ymdParts`) and `target-overrides.js` (`resolveOverrideWithSource`); it adds no new merge math.

## Rules it encodes

- Month and year come from the **date viewed** (`'YYYY-M'` monthly key, year key yearly). Never the newest upload.
- Lenses (D7: each target is graded against its own matching actual, none replaces another):
  `plan` = monthly sheet; `bonus` = yearly bonus fields; `peak` = yearly per-peak (`oepe.pk1..pk3`) and 3-peak (bare
  `oepe`); `day` = yearly total-day; `yearly` = annual-cadence yearly fields (sales, delivery, OSAT, headcount ...).
  **No lens falls back to another.** The only fallback is inside `plan`: `tpph` and `fobPct` use the yearly field of the
  same name when the month has no monthly value, labeled `source:'yearly-fallback'` plus a `monthly-missing-used-yearly`
  flag. Labor and sales have none.
- Bonus labor / bonus FOB / bonus OEPE: yearly row only. A monthly bonus value that differs (for every month of that year
  on file, not just the viewed one) is returned as `monthly-bonus-differs`; a monthly bonus with no yearly one is
  `monthly-bonus-ignored`. The yearly value is the value.
- Blank stays `null`. No `DEFAULT_TARGETS` unless the caller passes `opts.defaults`, and then only on `plan`.
- Overrides win for the field the lens reads (store > patch > state > company).
- Added a fourth lens name beyond the card's three (`Bonus`, `Plan`, `Peak`): `day` and `yearly`, because D7 names
  total-day and annual targets as their own targets.

## D8: Daily tab switch (the one screen that moved)

`computeTargetsVsActual(... which:'daily' ...)` in `targets-vs-actual.js`: when the range END date (local calendar day) is
on or after `DAILY_YEARLY_TARGETS_FROM` (2027-01-01) and `allYearlyTargets` is passed, OEPE, KVS time and Parked % use the
yearly total-day targets (`tOepeDay`, `tKvstDay`, `tParkDay`) through the resolver. Everything before that date is the old
`DEFAULT_TARGETS` path, byte for byte. A store with no 2027 yearly row at all keeps today's value; a blank cell on a real
row is `null` (shows a dash), never 0. Report view labels the cell "From yearly targets (total day)". The Daily metrics
with **no 2027 yearly field keep today's DEFAULT_TARGETS value**: Average Check, T-Red A %, T-Red B %, POS Overring %, Cash
O/S %, Drawer Opens, Promo %.

A range that straddles Jan 1 is graded by its end date (same convention as `targetPeriodForRange`); not blended.

## Side-by-side (`scripts/target-resolver-side-by-side.mjs`, read-only, live data)

Run as `node scripts/target-resolver-side-by-side.mjs --from=.. --to=.. --asof=2026-12-17 --csv=/path/out.csv`. The CSV
carries target values, so it is not committed (public repo). 24 metric/lens cases x 27 stores x each day x 7 old paths.
Paths: P1 App `mergedTargets`, P2 `tolMergedTarget`, P3 review-engine `mergedTargetsForLoc`, P4 `effectiveMonthlyTarget` /
`effectiveYearlyTarget`, P5 store-dash `getTargetsForDate`, P6 at-a-glance `getTgt`, P7 raw `DEFAULT_TARGETS`. P5 and P6 read
device-local storage the script does not have, so they reduce to `DEFAULT_TARGETS` (same as P7) here; P1's device-local
`userTargets`/v2 layers are likewise empty. P1-P3 are evaluated for the as-of business day (2026-12-17), which is how the
app holds them regardless of the date a screen is showing. "Explained" means a rule matched on measured provenance (each old
value is traced to default / monthly / yearly by re-running the path without the defaults layer).

| window | comparisons | identical | different | unexplained |
|---|---|---|---|---|
| 2026-12-01..16 (16 days) | 72,576 | 51,120 | 21,456 | 0 |
| 2027-01-01..31 (31 days) | 140,616 | 41,261 | 99,355 | 0 |

Differences by old path, Dec: P5/P6/P7 4,048 each; P1/P2/P3 2,400 each; P4 2,112. Jan: P5/P6/P7 16,306 each; P1/P2/P3
16,089 each; P4 2,170.

Dec explanations (all 21,456): old Daily/peak field is the 3-peak target and 2026 yearly has no total-day target 4,992;
old shows a built-in default where the sheet has a different value 4,944; old fills a default for a total-day target the
2026 sheet does not carry 4,032; old reads the **monthly** bonus value where the 2026 yearly sheet has no bonus value
3,456 (resolver null + `monthly-bonus-ignored`); default fills for bonus 2,592, yearly 960, peak 480.

Jan explanations (all 99,355): built-in default differs from the 2027 sheet 42,873; old reads today's year (2026)
instead of 2027 33,294; old reads today's month (Dec) instead of Jan 13,299; old peak-period default vs resolver total-day
6,603; old field is the 3-peak target vs total-day 2,170; old shows the 2026 value for the two stores not on delivery
platforms where 2027 is a deliberate blank 558 (plus 558 default fills of the same blank).

Largest single cause of difference: **P1-P3 resolve the as-of day's month/year, not the date viewed**, so every January
date shows December/2026 targets on those paths until a screen moves to the resolver. That is the card's bug, now measured.

Bonus flags: Jan 2027 monthly bonus labor and bonus FOB base equal the yearly bonus for 27 of 27 stores, so **zero
`monthly-bonus-differs` flags** today (checked against the live tables). Dec 2026 and earlier: 581 `monthly-bonus-ignored`,
because the 2026 yearly sheet carries no bonus fields at all (see decision below).

## Open items for the owner / next phase

1. **2026 bonus targets.** Under "bonus always comes from yearly", every 2026 date has no bonus labor / bonus FOB (the 2026
   yearly workbook never had those columns; 2026 bonus lives only in the monthly sheet and `DEFAULT_TARGETS`). Any screen that
   moves to the resolver for a 2026 date will show a blank bonus unless the owner wants 2026 monthly bonus values honored.
   Not decided here; the resolver returns null and flags.
2. **Which "labor %" D7 means.** Plan lens labor is the monthly `tCrewLabor` (what Targets vs Actual's Monthly tab grades).
   The yearly sheet also has `tLabor` ("Labor"). D7 says labor % vs punched labor without naming the sheet.
3. **Bonus FOB comparator.** The monthly counterpart used for the differ-flag is `tFOBBonusBase` ("Bonus Food Over Base
   Target"). Assumed to be the same concept as the yearly "Bonus FOB".
4. **Daily-tab OEPE actual.** The Daily tab's OEPE actual is whole-day (`metricRate` over the window), so it maps to the
   total-day OEPE target. `DEFAULT_TARGETS.tOepe` was a peak-period (dinner) target, which is the mismatch D8 removes.
5. The 14-day side-by-side clock: the script is run on demand; nothing in the app writes a daily record of it.
