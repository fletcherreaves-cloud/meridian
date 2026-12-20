# eBOS purchases -> Purchase Ledger fallback (2026-12-19, card req-1797520000007)

## What changed
`qsr_ebos_daily` (retired QSRSoft login pull) stops at 2026-11-17. `loadEbosDaily` and
`loadEbosMonthlyByStore` (`src/lib/supabase.js`) now fall back to the owner's Purchase Ledger upload,
which the `purchase-ledger` HANDLER writes to `fob_rows.ops_supplies` (one month-to-date total per
store, stamped with the ledger window's end date, Total Purchases + Total Transfers per owner ruling D9).
Shared logic: `src/lib/ebos-ledger-fallback.js`.

Rule per store and calendar month: eBOS when its newest date reaches the month's last day; otherwise
the ledger month total replaces that month's eBOS rows (never added to them); otherwise eBOS as before.
Only Ops Supplies is mapped: it is the only eBOS category any loader or panel reads, and the only one the
ledger handler stores. The ledger in `fob_rows` is a period total, so November and December are monthly
only; `ds.ebosRows` carries one `source:'ledger'` row per store-month, and the EOM Supervisor status line
says "month total through <date>, no daily detail".

## Side by side, November 1-17 (live data)
Credential: `SUPABASE_SERVICE_ROLE_KEY` (service role) for both the `qsr_ebos_daily` read and the
download of the 27 real ledger files from the `qsr-reports` bucket (`pending_reports.report_type =
'purchase-ledger'`, uploaded 2026-12-17). Ledger side = the file's own line items (Purchase, Credit and
Adjustment records, the same record types the old pull summed; transfers excluded, as the old pull did)
with a Posted date of Nov 1-17. Line items sum to each file's Total Purchases row to the cent on all 27.
The old pull's `other_purchases` is the ledger's Non-Product Other column (exact on 25 stores).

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
**Result: Nov 1-16, every store and every category, within $0.01 (27 stores x 5 categories).**
22 of 27 stores are within $0.01 for Nov 1-17 too. The five misses (5985, 6838, 31357, 32525, 34222)
are all on Nov 17 alone: one or two invoices posted Nov 17 that the last eBOS pull ran before (four of
the five have no eBOS row for Nov 17 at all). The ledger is right; the old pull's last day is partial.
That is why the fallback replaces the whole month rather than starting the ledger on Nov 18.

## Definition difference (expected, owner ruling)
The ledger value in `fob_rows` is Total Purchases + Total Transfers (ruling D9, 2026-12-17); the old pull
excluded transfers. So Oct and earlier (eBOS) are purchases only, Nov onward (ledger) includes the
store's ops-supply transfers. Example: store 5183 Nov = 4,046.80 purchases - 21.30 transfers = 4,025.50.

## What the purchase views now show
| Store | Nov eBOS (old loader, Nov 1-17) | Nov ledger (new) | Dec (new, ledger through Dec 15) |
|---|---|---|---|
| 3708 | 1,313.82 | 1,882.62 | 1,346.12 (through 12-15) |
| 5183 | 3,106.76 | 4,025.50 | 3,072.06 (through 12-15) |
| 5985 | 1,998.89 | 4,609.95 | 3,015.07 (through 12-16*) |
| 6178 | 1,956.76 | 2,634.27 | 1,695.95 (through 12-15) |
| 6838 | 1,729.11 | 2,327.97 | 2,164.12 (through 12-15) |
| 6972 | 2,700.66 | 4,031.72 | 2,527.50 (through 12-15) |
| 10034 | 1,869.90 | 2,127.25 | 1,506.09 (through 12-15) |
| 10422 | 2,152.18 | 3,678.36 | 1,845.37 (through 12-15) |
| 10915 | 1,950.92 | 2,994.39 | 1,733.36 (through 12-15) |
| 11657 | 2,439.62 | 3,418.09 | 1,640.36 (through 12-15) |
| 13113 | 1,315.02 | 2,714.46 | 1,458.40 (through 12-15) |
| 20475 | 1,752.66 | 2,769.93 | 1,621.14 (through 12-15) |
| 24471 | 2,116.07 | 4,430.86 | 1,705.38 (through 12-15) |
| 29760 | 2,915.92 | 3,900.24 | 2,122.78 (through 12-15) |
| 31357 | 1,878.62 | 3,710.84 | 1,798.01 (through 12-15) |
| 32525 | 1,547.19 | 2,616.46 | 1,862.98 (through 12-15) |
| 33109 | 1,162.16 | 2,142.68 | 1,113.85 (through 12-15) |
| 33222 | 803.88 | 1,731.20 | 1,030.58 (through 12-15) |
| 33704 | 1,837.62 | 3,387.96 | 1,139.49 (through 12-15) |
| 34222 | 1,846.61 | 2,742.36 | 1,660.72 (through 12-15) |
| 35064 | 1,326.56 | 3,136.80 | 1,333.76 (through 12-15) |
| 35242 | 1,173.74 | 2,598.84 | 1,166.55 (through 12-15) |
| 37566 | 2,108.16 | 2,961.09 | 2,046.55 (through 12-15) |
| 38609 | 1,608.73 | 2,267.65 | 1,658.19 (through 12-15) |
| 43380 | 2,081.09 | 2,261.59 | 1,176.35 (through 12-15) |
| 43701 | 622.40 | 1,723.42 | 365.50 (through 12-15) |
| 44689 | 2,063.18 | 2,422.00 | 1,896.36 (through 12-15) |

Before this change November read only Nov 1-17 (the "eBOS" column, 27-store total about $46k vs the
ledger's about $82k) and December read nothing.

## Open items
- **Store 5985, December:** the newest nonzero `fob_rows.ops_supplies` in December is a 2026-12-16 row
  carrying 3,015.07 that the FOB Excel upload wrote (it still wrote ops_supplies until 2026-12-17); the
  Purchase Ledger file for Dec 1-15 says 2,761.78. The fallback, like the existing Op Supply Target in
  `fob-reference.js`, takes the newer row. Owner call: which is right, and should FOB-upload rows ever
  count as ledger values. Every other store reads its ledger row.
- A month whose ledger total is exactly $0 reads as "no ledger" (stored 0s are indistinguishable from the
  old FOB template gap). No store has one today.
- Food, Paper, Kids Meal Premiums and Non-Product Other are not stored from the ledger. No loader or panel
  reads them from eBOS either; the ledger files carry them (see table above) if a consumer is ever built.
- Daily detail is in the ledger files (Posted date on every line item), but the handler stores one total.
  A daily feed would need a new table; not done.
