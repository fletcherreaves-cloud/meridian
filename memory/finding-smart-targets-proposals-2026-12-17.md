# Smart Targets as a proposal engine: input fixes (card req-1797474900012, v6.198)

Forecast math is untouched (simple trailing family stays the verdict). Only what it is fed and compared to changed.

## What changed, by symbol
- `plannedMonth` (`src/engine/smart-target-inputs.js`): planned month = month after the 4am business day (`businessDate`, never `new Date()`).
- `smartOfficial` / `smartOfficialComponent`: Official column through `resolveTarget` ('plan' lens for monthly-sheet metrics, 'day' lens for OEPE and R2P). `target-resolver.js` gained plan-lens ids for base food, paper, disc/coup and the six FOB parts. Blank stays null; DEFAULT_TARGETS is never read. Avg check and promo % have no target field, so their Official is blank.
- `fobMonthlyCurrent`: per (store, month) picks the snapshot covering the most days from `fob_rows` (dating rules as in the `fob-reference.js` header: 1st-stamped = full month, month-end = that day, other = through the day before) or `qsr_fob` (latest row WITH product sales). Ties: later row, then `fob_rows`. A 1st-stamped row cannot claim a month still open. `fobLatestPerMonth` (used by base food, paper, disc/coup) now skips rows with no product sales.
- `loadDarOepeRows` (`supabase.js`) + `darOepeDaily`: `dar_rows.oepe_pk` through `repairDarHourlyOverlay`, gc-weighted per store-day, unmeasured slots (0/null OEPE) excluded from numerator and weight.
- Closed stores: `isStoreActive` filter where history rows enter the model and the backtest series, so a closed store is neither listed nor a peer.
- `fobApplyParts` + `applyOfficialTargets` `extra`: FOB apply writes the six part columns with the total, parts rounded to 6 places and corrected to add to the total exactly. Extra columns accepted only beside `fob_target_pct`.

## Measured live (service role, 2026-12-17)
- monthly_targets 2027-01: 27 rows; store 3708 `tpph_target` = 5.6.
- FOB points through `fobMonthlyCurrent` with live `qsr_fob` + `fob_rows`: November 27 of 27 active stores, December 27 of 27 (all from `fob_rows`); September and October 26 of 27 (qsr_fob).
- `isStoreActive('18213')` false; active roster 27.
- `dar_rows`: 49,224 rows from 2026-10-14 to 2026-12-16 collapse to 989 store-days, 27 stores, but only 37 distinct days (gaps, for example only 6 days of Nov 1-16).

## Open, not resolved here
- The card's Daily Activity Report comparison figures for Nov 1-16 cannot be reproduced from `dar_rows`, which holds only part of that window. Over the days present, gc-weighted `oepe_pk` is lower than the card's figures, and QSRSoft's own rollup for the same store-day differs from `dar_rows` (140 s vs 167 s for one store-day). Weighting (guest count vs drive-thru cars) and basis (oepe_pk vs oepe) need the owner's workbook to settle.
- OEPE history is only ~37 days, so Smart OEPE leans on a short window until more DAR days are uploaded.
- `dar_rows` is the only OEPE source used; Glimpse days are not mixed in (different basis).
