# Movers = "Today so far" again (v6.249, 2026-12-18)

Owner said Yes to: Movers shows each store's sales through the last COMPLETE LifeLenz hour of the current 4am business day vs
the same weekday last year (364d, trading basis, lyDateFor) through the SAME hour; fewer than MIN_THROUGH_HOUR (slot end 8 =
3 trading hours after the 5 AM open, ~8-9 AM local with the pull lag) -> last closed day labeled Yesterday. The behind-LY
count and alerts stay on closed days. Engine: src/engine/movers-today.js; wiring: at-a-glance.js (moversClosed unchanged,
todaySnap + composed moversStrip). LY hour history = loadDailyActivityRange(lyDate, lyDate) (one date, ~624 rows), lazily fetched
only when ds.lifelenzDarRows has rows for today's business date.

## Measurements (service role / Management API, read-only)
1. Hour alignment. Time zone: all 28 stores in constants.js INV_ORG_COORDS carry America/Chicago. lifelenz_dar.start_time is UTC;
   slot END hour = Chicago start hour + 1 (CT hours 0-3 -> 25-28), same as _lifelenzDarHourSlot. 2026-11-16, district per slot-end:
   LL vs QSRSoft: 06:00 3,949/3,949; 07:00 8,387/8,402; 09:00 18,675/18,670; 10:00 17,341/17,341; 12:00 22,765/22,764; 13:00 23,122/23,122;
   ... 24:00 1,220/1,220; offsets of +-1 hour miss by ~65K vs 241 at 0. Tail hours 25-28 are LL h_end 1-4 (19/26/14/18) = QSR 25-28.
   Per-store cumulative through 10:00 on 11-16: 26 of 27 stores within 2% (district 64,802 LL vs 64,933 QSR); 44689 is -29.6%
   (the store with 10 missing_actuals hours that day).
2. Per-store basis on FULL days: 11-16: 26/27 within 2% (district 271,158 vs 271,272); 44689 -4.0%. Dec 11-16 vs ops_sales_daily
   product_sales: 157 of 162 store-days within 0.5%; 4 outliers >2% (-6.8% to -21%) all had 21-23 of 24 hourly rows (a MISSING hour).
   Earlier days (Nov 17-Dec 10) the stream itself was incomplete (day row counts 336-672); since Dec 11 every day is 672 rows except
   Dec 15 (663). So freshness/completeness only became trustworthy recently -- this is why the hole check exists.
3. Complete hour: pull time (updated_at) >= hour end; contiguous rows from slot 5; no missing_actuals-with-zero-sales after the first
   sale; also not in the future vs now. Today's lifelenz sample: pulled 17:06 UTC (11:06 CT) with start hours through 15:00 UTC (9-10
   CT) -> through 10 AM; a pull mid-hour does not count that hour.

## What I could not verify
- Real phone render on a live morning (tests drive the real AtAGlance with real-shaped LL rows and a mocked LY loader).
- LifeLenz avg_dt_service_time units assumed seconds (same assumption aggregateLifelenzDarDaily already makes; drive-thru line reuses the 0<x<1200 guard).
- Per-store LL completeness through a given hour on LIVE morning data beyond the one hourly sample the coordinator measured.
- DST: Chicago hour via Intl, so it follows DST; the test fixtures are December (CST).
- businessDate() is local-clock; correct on a Central device, a non-Central device would shift the cutover (existing app-wide behavior).
Tests: src/__tests__/dispatch-movers-today-so-far-2026-12-18.test.js; four older Movers tests updated for the header text
("Movers" finder; Yesterday’s/Latest-day header on closed-day data).
