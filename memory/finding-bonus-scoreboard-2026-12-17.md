# Bonus Scoreboard: Open-to-11pm OEPE (card req-1797474900004, 2026-12-17, v6.192)

No real store values here (public repo). Built by Vera. Draft PR, not merged.

## What shipped
- `src/engine/bonus-oepe.js` (pure): window resolution, store-day completeness, guest-count-weighted scoreboard, patch/district rollups that add the same two legs (sum of oepe*gc, sum of gc).
- `src/views/bonus-scoreboard.js` (lazy, `route:true`, `kind:'test-kitchen'`, `section:'operations'`, registry id `bonus-scoreboard`, tkOrder 25).
- `src/engine/dar-upload-check.js` + `App.js` handleFiles: a DAR store-day at hourly granularity (every slot on :00) or with more than 96 rows is held back and named in the upload summary (`data-testid="dar-held-banner"`). A partial quarter-hour day (a same-morning export) still loads, because the next upload replaces the store-day in full; the scoreboard leaves it uncounted as `part` until it is complete. Narrowed at coordinator review, 2026-12-17.
- OEPE column confirmed at review: main's manual DAR parser (`parseDARData`) maps `oepePk` to the "OEPE W/O Parked" column and `oepe` to plain "OEPE"; live `oepe_pk` reads below `oepe` at every store checked, as w/o-parked should. Default `oepeCol='oepePk'` stands.
- `supabase/schema-store-dt-hours-2026-12-17.sql` (also appended to `schema.sql`): `store_dt_hours`, tenant_id + RLS (tenant read, admin/owner write), seeded from the card's list. NOT applied live; Mise applies after review. Until it is applied the panel reads an empty list and the engine falls back to 05:00-23:00 for every store (no seeded exceptions, so 6:00 AM and 24-hour stores would be graded on the wrong window).

## Rules as built
- Metric column: `oepe_pk` ("OEPE W/O Parked"), not `oepe` ("OEPE", parked included). Measured on the live data these differ a lot for some stores (one 24-hour store read about 80 s higher on `oepe`). The card text says "oepe" in its column list but names the metric "OEPE w/o parked"; confirm against the owner's workbook column. `buildBonusScoreboard({oepeCol:'oepe'})` flips it.
- Window: start = max(listed drive-thru open, 05:00); end = close (default 23:00; a :59 close = next full hour). A slot counts when start < label <= end (label = END of the quarter-hour). 24-hour days start at 05:00, so the first counted slot is "05:15".
- Counted store-day = exactly 96 rows, every window slot present, business day over. Not counted, and named: `missing` (no rows), `hourly` (24 rows on the hour), `part` (short of 96 or a window slot absent), `open` (today).
- Pre-open check: a slot ending at or before the listed opening with guests and OEPE is listed under the store as pre-open activity, never counted. Skipped on 24-hour days (the 05:00 start is a rule there).
- Targets: 2027 = each store's `bonus_oepe_open_11pm` (`tBonusOepe` via `loadYearlyTargets`); 2026 dates, or a null target, use 145 s labelled "fallback".
- Expected days run from the first DAR date in the year (dar_rows begins Oct 14, 2026) to the last closed business day, per store, respecting open/closed dates.

## Findings from the live data (2026-12-17, service role, observation only)
- dar_rows shapes by date: Oct 14 to Nov 30 and Dec 12-14 are 24 rows per store-day (hourly); Dec 1-11 and Dec 15-16 are 96. So the scoreboard counts 13 complete days per store until Dec 12-14 are re-exported at quarter-hour. They are named as "hourly file".
- DAR labels run 04:15 ... 28:00 (04:00 to 04:00), so the 5:00 AM start is one hour after the first slot.
- Row-count gate applies to the in-app upload only. The email-parse `dar-manual` handler (scripts/qsrsoft-email-parse.mjs) was not changed; the scoreboard still refuses a 24-row day it loads.

## Open items
- Apply the DDL, then confirm the seed read back (27 default rows, 5 day-of-week rows).
- "44689 24 hours for its first year" is in the row note only; there is no effective-to date.
- No close-early dates are seeded (the card says the report lists close-early days only and gives none); enter them as on_date rows in the panel.
