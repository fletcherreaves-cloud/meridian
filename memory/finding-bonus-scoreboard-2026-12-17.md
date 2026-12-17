# Bonus Scoreboard: Open-to-11pm OEPE (card req-1797474900004, 2026-12-17, v6.192)

No real store values here (public repo). Built by Vera, reviewed by Mise. Merged as PR #2518 on 2026-12-17.

## What shipped
- `src/engine/bonus-oepe.js` (pure): window resolution, store-day completeness, guest-count-weighted scoreboard, patch/district rollups that add the same two legs (sum of oepe*gc, sum of gc).
- `src/views/bonus-scoreboard.js` (lazy, `route:true`, `kind:'test-kitchen'`, `section:'operations'`, registry id `bonus-scoreboard`, tkOrder 25).
- `src/engine/dar-upload-check.js` + `App.js` handleFiles: a DAR store-day at hourly granularity (every slot on :00) or with more than 96 rows is held back and named in the upload summary (`data-testid="dar-held-banner"`). A partial quarter-hour day (a same-morning export) was briefly allowed through at coordinator review, then reverted the same day on the owner's ruling: "let's leave it as qtr required. Allows for completeness and gives options for deeper analysis." Now held back as shape `partial`; only a complete 96-row quarter-hour store-day loads. Known edge: a DST-change day can carry 92 or 100 slots and would be held back; its date and count show in the summary line.
- OEPE column confirmed at review: main's manual DAR parser (`parseDARData`) maps `oepePk` to the "OEPE W/O Parked" column and `oepe` to plain "OEPE"; live `oepe_pk` reads below `oepe` at every store checked, as w/o-parked should. Default `oepeCol='oepePk'` stands.
- `supabase/schema-store-dt-hours-2026-12-17.sql` (also appended to `schema.sql`): `store_dt_hours`, tenant_id + RLS (tenant read, admin/owner write), seeded from the card's list. APPLIED live 2026-12-17 via the Management API: 33 rules (28 default rows incl. closed 18213, 5 day-of-week rows), tenant 0001, 4 policies. If the table is ever emptied the engine falls back to 05:00-23:00 for every store, which grades 6:00 AM and 24-hour stores on the wrong window.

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

## Verification (2026-12-17, after merge)
- DONE WHEN 1 checked live: the merged engine (`resolveHours` + `bonusStoreDay` over live `dar_rows` and `store_dt_hours`) matched an independent SQL hand calculation (guest-count-weighted `oepe_pk` over 96-row days, slots after the start and through 23:00) to three decimals for five stores: the two 24-hour stores, one 6:00 AM store, two 5:00 AM stores. 13 complete days (Dec 1-11, 15-16), since Dec 12-14 are hourly files. Values are on the Pass card, not here.

## Open items
- "44689 24 hours for its first year" is in the row note only; there is no effective-to date.
- No close-early dates are seeded (the card says the report lists close-early days only and gives none); enter them as on_date rows in the panel.
