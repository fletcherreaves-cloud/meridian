# eBOS purchases -> Purchase Ledger fallback (2026-12-19, card req-1797520000007)

Reworked the same day after an independent review (fidelity NO on the first version, which replaced
whole eBOS months with the ledger). This file describes the reworked rule.

## Rule
`qsr_ebos_daily` (retired QSRSoft login pull) stops at 2026-11-17. `loadEbosDaily` and
`loadEbosMonthlyByStore` (`src/lib/supabase.js`) keep every eBOS day and fill only the days after it
from the owner's Purchase Ledger upload (`fob_rows.ops_supplies`, written by the `purchase-ledger`
handler: one month-to-date total per store, stamped with the ledger end date). Shared logic:
`src/lib/ebos-ledger-fallback.js`.

- Per store-month the ledger covers past eBOS's newest date: ONE residual row = ledger month-to-date
  total minus that store-month's eBOS sum, covering periodStart = the day after eBOS's newest date
  (Nov 18), or the 1st when eBOS has nothing that month (December), to periodEnd = the ledger end date.
  The row is dated periodEnd. Month totals equal the ledger; any window eBOS covers keeps its eBOS sum.
- A negative residual is never served: eBOS stays, the store-month is flagged (console warning +
  `__meta.negative` / `__ledgerFlags.negative`). None today.
- `fob-reference.js`'s `_ebosSum` (Op Supply Target's eBOS leg) counts a residual only when the window
  contains its whole period, returns null for a window that cuts through one, and judges eBOS reach from
  eBOS rows only, so a residual can never make a window look complete.
- Which `fob_rows` values count: only a (store, date) that a `pending_reports` Purchase Ledger report ends
  on. `fob_rows.ops_supplies` shares its key with the FOB Excel upload, which wrote that column until
  2026-12-17; store 5985's 2026-12-16 value (3,015.07) has no ledger report and is now ignored (its Dec
  ledger, 2,761.78 through Dec 15, is used). `pending_reports` is readable by every tenant user. If that
  read fails, the loaders return eBOS only, as before.
- A ledger report whose window does not start on the 1st is skipped (its stored total would not be
  month-to-date) and listed in `__meta.skipped`. All 54 ledger reports on file start on the 1st.
- Only Ops Supplies is mapped (the only eBOS category any loader or panel reads, the only one stored).
- `review-engine.js` now filters `ds.ebosRows` to the review's year before grouping by month number.
- Stream Health's eBOS row reads `ebosPullDate`, so it still shows Nov 17.

## Definition difference: October and earlier vs November onward
**eBOS (Oct and earlier, and Nov 1-17) is purchases only. The ledger value the loaders serve is
Purchases + Transfers (owner ruling D9, 2026-12-17).** So November and December include each store's
ops-supply transfers; October does not. The gap is the transfers column below: November, 17 of 27 stores
nonzero, from -45.10 to +45.10, net -21.30 across all stores; December (through Dec 15), 8 stores,
-35.87 to +17.80, net -35.87.

## Side by side on the SERVED value (live data, service-role key)
Served = `fob_rows.ops_supplies` at the ledger end date, the number the loaders hand out. Compared with
each real ledger file (27 stores x Nov and Dec, from the `qsr-reports` bucket) and with `qsr_ebos_daily`.

- Served = file Total Purchases + Total Transfers to the cent on all 54 store-months.
- Served − purchases = that store's transfers (the definition gap above).
- The residual row minus the file's own Nov 18-30 line items equals the store's transfers on 26 stores.
  The exception is 32525: +180.22, an invoice posted Nov 17 after the last eBOS pull ran, so the
  residual carries it.

| Store | eBOS Nov 1-17 | Ledger purchases Nov 1-30 (file) | Transfers (file) | **Served** Nov (fob_rows) | Served − purchases | Residual row (Nov 18-30) | Residual − Nov 18-30 line items | Ledger purchases Dec 1-15 | Transfers Dec | **Served** Dec | Served − purchases |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 3708 | 1,313.82 | 1,882.62 | 0.00 | 1,882.62 | 0.00 | 568.80 | 0.00 | 1,346.12 | 0.00 | 1,346.12 | 0.00 |
| 5183 | 3,106.76 | 4,046.80 | -21.30 | 4,025.50 | -21.30 | 918.74 | -21.30 | 3,072.06 | 0.00 | 3,072.06 | 0.00 |
| 5985 | 1,998.89 | 4,609.95 | 0.00 | 4,609.95 | 0.00 | 2,611.06 | 0.00 | 2,761.78 | 0.00 | 2,761.78 | 0.00 |
| 6178 | 1,956.76 | 2,605.07 | 29.20 | 2,634.27 | 29.20 | 677.50 | 29.20 | 1,685.00 | 10.95 | 1,695.95 | 10.95 |
| 6838 | 1,729.11 | 2,298.87 | 29.10 | 2,327.97 | 29.10 | 598.86 | 29.10 | 2,184.71 | -20.59 | 2,164.12 | -20.59 |
| 6972 | 2,700.66 | 4,031.72 | 0.00 | 4,031.72 | 0.00 | 1,331.06 | 0.00 | 2,527.50 | 0.00 | 2,527.50 | 0.00 |
| 10034 | 1,869.90 | 2,156.45 | -29.20 | 2,127.25 | -29.20 | 257.35 | -29.20 | 1,506.09 | 0.00 | 1,506.09 | 0.00 |
| 10422 | 2,152.18 | 3,678.36 | 0.00 | 3,678.36 | 0.00 | 1,526.19 | 0.00 | 1,845.37 | 0.00 | 1,845.37 | 0.00 |
| 10915 | 1,950.92 | 3,011.40 | -17.01 | 2,994.39 | -17.01 | 1,043.47 | -17.01 | 1,757.14 | -23.78 | 1,733.36 | -23.78 |
| 11657 | 2,439.62 | 3,372.99 | 45.10 | 3,418.09 | 45.10 | 978.46 | 45.10 | 1,640.36 | 0.00 | 1,640.36 | 0.00 |
| 13113 | 1,315.02 | 2,714.46 | 0.00 | 2,714.46 | 0.00 | 1,399.44 | 0.00 | 1,458.40 | 0.00 | 1,458.40 | 0.00 |
| 20475 | 1,752.66 | 2,778.72 | -8.79 | 2,769.93 | -8.79 | 1,017.27 | -8.79 | 1,627.11 | -5.97 | 1,621.14 | -5.97 |
| 24471 | 2,116.07 | 4,396.90 | 33.96 | 4,430.86 | 33.96 | 2,314.79 | 33.96 | 1,705.38 | 0.00 | 1,705.38 | 0.00 |
| 29760 | 2,915.92 | 3,906.77 | -6.53 | 3,900.24 | -6.53 | 984.33 | -6.53 | 2,122.78 | 0.00 | 2,122.78 | 0.00 |
| 31357 | 1,878.62 | 3,744.80 | -33.96 | 3,710.84 | -33.96 | 1,832.22 | -33.96 | 1,833.88 | -35.87 | 1,798.01 | -35.87 |
| 32525 | 1,547.19 | 2,616.46 | 0.00 | 2,616.46 | 0.00 | 1,069.27 | 180.22 | 1,862.98 | 0.00 | 1,862.98 | 0.00 |
| 33109 | 1,162.16 | 2,142.68 | 0.00 | 2,142.68 | 0.00 | 980.52 | 0.00 | 1,113.85 | 0.00 | 1,113.85 | 0.00 |
| 33222 | 803.88 | 1,724.67 | 6.53 | 1,731.20 | 6.53 | 927.31 | 6.53 | 1,030.58 | 0.00 | 1,030.58 | 0.00 |
| 33704 | 1,837.62 | 3,379.67 | 8.29 | 3,387.96 | 8.29 | 1,550.34 | 8.29 | 1,121.69 | 17.80 | 1,139.49 | 17.80 |
| 34222 | 1,846.61 | 2,741.86 | 0.50 | 2,742.36 | 0.50 | 895.74 | 0.50 | 1,648.77 | 11.95 | 1,660.72 | 11.95 |
| 35064 | 1,326.56 | 3,119.79 | 17.01 | 3,136.80 | 17.01 | 1,810.24 | 17.01 | 1,333.76 | 0.00 | 1,333.76 | 0.00 |
| 35242 | 1,173.74 | 2,598.84 | 0.00 | 2,598.84 | 0.00 | 1,425.11 | 0.00 | 1,166.55 | 0.00 | 1,166.55 | 0.00 |
| 37566 | 2,108.16 | 2,996.48 | -35.39 | 2,961.09 | -35.39 | 852.93 | -35.39 | 2,036.91 | 9.64 | 2,046.55 | 9.64 |
| 38609 | 1,608.73 | 2,267.65 | 0.00 | 2,267.65 | 0.00 | 658.91 | 0.00 | 1,658.19 | 0.00 | 1,658.19 | 0.00 |
| 43380 | 2,081.09 | 2,261.59 | 0.00 | 2,261.59 | 0.00 | 180.50 | 0.00 | 1,176.35 | 0.00 | 1,176.35 | 0.00 |
| 43701 | 622.40 | 1,717.13 | 6.29 | 1,723.42 | 6.29 | 1,101.02 | 6.29 | 365.50 | 0.00 | 365.50 | 0.00 |
| 44689 | 2,063.18 | 2,467.10 | -45.10 | 2,422.00 | -45.10 | 358.82 | -45.10 | 1,896.36 | 0.00 | 1,896.36 | 0.00 |

## Side by side by category, November 1-17 (purchases only, both sides)
Ledger side = the file's own line items (Purchase, Credit and Adjustment records, the same types the old
pull summed; transfers excluded, as the old pull did) with a Posted date of Nov 1-17. Line items sum to
each file's Total Purchases row to the cent on all 27. The old pull's `other_purchases` is the ledger's
Non-Product Other column.

| Store | eBOS days | Food eBOS / ledger | Paper eBOS / ledger | Ops Supplies eBOS / ledger | Kids Meal Premiums eBOS / ledger | Non-Product Other eBOS / ledger | Max miss |
|---|---|---|---|---|---|---|---|
| 3708 | 5 | 55,392.71 / 55,392.71 | 6,085.87 / 6,085.87 | 1,313.82 / 1,313.82 | 2,641.28 / 2,641.28 | 401.08 / 401.08 | 0.00 |
| 5183 | 5 | 82,037.99 / 82,037.99 | 11,040.55 / 11,040.55 | 3,106.76 / 3,106.76 | 3,494.07 / 3,494.07 | 650.33 / 650.33 | 0.00 |
| 5985 | 10 | 96,530.94 / 97,400.29 | 15,168.41 / 15,168.41 | 1,998.89 / 1,998.89 | 4,205.62 / 4,205.62 | 661.36 / 661.36 | 869.35 |
| 6178 | 6 | 51,406.17 / 51,406.17 | 6,680.83 / 6,680.84 | 1,956.76 / 1,956.76 | 1,950.93 / 1,950.93 | 355.75 / 355.75 | 0.01 |
| 6838 | 6 | 48,928.86 / 49,497.41 | 6,115.29 / 6,115.29 | 1,729.11 / 1,729.11 | 2,129.20 / 2,129.20 | 383.78 / 383.78 | 568.55 |
| 6972 | 6 | 99,276.12 / 99,276.12 | 13,085.61 / 13,085.61 | 2,700.66 / 2,700.66 | 4,244.65 / 4,244.65 | 853.93 / 853.93 | 0.00 |
| 10034 | 5 | 43,179.82 / 43,179.82 | 4,666.81 / 4,666.81 | 1,869.90 / 1,869.90 | 1,517.43 / 1,517.43 | 292.86 / 292.86 | 0.00 |
| 10422 | 5 | 61,542.84 / 61,542.84 | 7,834.96 / 7,834.96 | 2,152.18 / 2,152.18 | 1,676.45 / 1,676.45 | 330.07 / 330.07 | 0.00 |
| 10915 | 7 | 68,212.17 / 68,212.17 | 8,787.90 / 8,787.90 | 1,950.92 / 1,950.92 | 2,743.81 / 2,743.81 | 491.73 / 491.73 | 0.00 |
| 11657 | 5 | 57,405.52 / 57,405.52 | 7,466.14 / 7,466.14 | 2,439.62 / 2,439.62 | 2,534.13 / 2,534.13 | 372.94 / 372.94 | 0.00 |
| 13113 | 6 | 49,520.04 / 49,520.04 | 5,250.47 / 5,250.47 | 1,315.02 / 1,315.02 | 1,958.96 / 1,958.96 | -286.34 / -286.34 | 0.00 |
| 20475 | 7 | 58,376.89 / 58,376.89 | 7,762.18 / 7,762.18 | 1,752.66 / 1,752.66 | 2,212.52 / 2,212.52 | 500.49 / 500.49 | 0.00 |
| 24471 | 6 | 55,020.06 / 55,020.06 | 7,000.82 / 7,000.82 | 2,116.07 / 2,116.07 | 2,100.26 / 2,100.26 | -43.70 / -43.70 | 0.00 |
| 29760 | 7 | 83,993.62 / 83,993.62 | 10,335.88 / 10,335.88 | 2,915.92 / 2,915.92 | 3,752.46 / 3,752.46 | 693.27 / 693.27 | 0.00 |
| 31357 | 5 | 48,495.53 / 59,346.26 | 6,136.23 / 6,761.26 | 1,878.62 / 1,878.62 | 1,642.26 / 1,642.26 | 300.11 / 360.86 | 10,850.73 |
| 32525 | 5 | 32,175.91 / 40,330.22 | 4,171.71 / 5,350.97 | 1,547.19 / 1,727.41 | 1,247.55 / 1,247.55 | 227.45 / 246.11 | 8,154.31 |
| 33109 | 6 | 48,704.44 / 48,704.44 | 5,226.95 / 5,226.95 | 1,162.16 / 1,162.16 | 1,428.01 / 1,428.01 | 264.69 / 264.69 | 0.00 |
| 33222 | 6 | 41,825.67 / 41,825.67 | 5,046.20 / 5,046.20 | 803.88 / 803.88 | 1,676.35 / 1,676.35 | 327.32 / 327.32 | 0.00 |
| 33704 | 6 | 49,517.07 / 49,517.07 | 6,217.84 / 6,217.84 | 1,837.62 / 1,837.61 | 2,534.10 / 2,534.11 | 325.03 / 325.03 | 0.01 |
| 34222 | 6 | 47,861.16 / 48,561.72 | 5,531.19 / 5,531.19 | 1,846.61 / 1,846.61 | 2,105.41 / 2,105.41 | 334.93 / 334.93 | 700.56 |
| 35064 | 6 | 37,074.42 / 37,074.42 | 4,338.23 / 4,338.23 | 1,326.56 / 1,326.56 | 857.69 / 857.69 | 199.45 / 199.45 | 0.00 |
| 35242 | 8 | 37,736.36 / 37,736.36 | 4,193.61 / 4,193.61 | 1,173.74 / 1,173.74 | 793.50 / 793.50 | 197.50 / 197.50 | 0.00 |
| 37566 | 8 | 53,058.84 / 53,058.84 | 6,230.29 / 6,230.29 | 2,108.16 / 2,108.16 | 936.43 / 936.43 | 332.10 / 332.10 | 0.00 |
| 38609 | 7 | 52,431.30 / 52,431.30 | 6,370.89 / 6,370.89 | 1,608.73 / 1,608.73 | 2,166.27 / 2,166.27 | 385.49 / 385.49 | 0.00 |
| 43380 | 5 | 38,743.72 / 38,743.72 | 4,774.29 / 4,774.29 | 2,081.09 / 2,081.09 | 784.60 / 784.60 | 202.59 / 202.59 | 0.00 |
| 43701 | 9 | 30,886.93 / 30,886.93 | 3,212.96 / 3,212.96 | 622.40 / 622.40 | 758.23 / 758.23 | 183.08 / 183.08 | 0.00 |
| 44689 | 1 | 23,638.14 / 23,638.14 | 5,393.47 / 5,393.47 | 2,063.18 / 2,063.18 | 1,040.56 / 1,040.56 | 400.60 / 400.60 | 0.00 |

**Nov 1-16: every store and every category within $0.01.** Nov 1-17: 22 of 27 exact; the five misses
(5985, 6838, 31357, 32525, 34222) are all invoices posted Nov 17 after the last eBOS pull ran. Only
32525's miss touches Ops Supplies (180.22), and the residual row carries it.

## Open items
- Owner: confirm the D9 definition (purchases + transfers) is what Op Supply actuals should show from
  November on, given October and earlier are purchases only.
- A store-month whose ledger total is below its eBOS sum is flagged, not served. None today.
- Food, Paper, Kids Meal Premiums and Non-Product Other are not stored from the ledger; no consumer reads
  them. Daily detail is in the files (Posted date on every line item) but would need a new table.
- `fob-reference.js`'s ledger-first Op Supply Target path (`_settledSnapshotValue`, stampedIsCoverage) still
  reads any nonzero `fob_rows.ops_supplies`, including 5985's Dec 16 FOB-upload value. Not changed here.
- `review-engine.js`'s other `byMonth` users (laborRows, fobRows) have the same missing year filter; only
  ebosRows was fixed here.
