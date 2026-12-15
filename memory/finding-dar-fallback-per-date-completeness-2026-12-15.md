---
name: finding-dar-fallback-per-date-completeness-2026-12-15
description: "withDarAutoFallback now picks LifeLenz vs dar_rows per DATE on completeness. Owner's Operations Reports (Nov, Dec 1-14) were the ground truth that showed v6.146 was still wrong (-7.47%/-12.51% vs true +2.42%/+4.22%). lifelenz_dar is partial on most post-pause days; dar_rows is whole. Also collapses 15-minute dar_rows to hourly."
metadata:
  type: finding
---

# withDarAutoFallback: per-date completeness (2026-12-15, v6.148)

## What the owner's Operations Reports said (product sales, all 28 stores, summed from the Sales tab)
- Nov 2026: $9,134,326 vs LY $8,918,531 = **+2.42%**; STW GC 834,098 vs 845,046 = **-1.30%**
- Dec 1-14: $4,647,983 vs LY $4,459,585 = **+4.22%**; GC 405,459 vs 406,406 = **-0.23%**
- The Sales tab's All Net Sales also equals `sales_ledger_daily` exactly (Nov $9,224,667, Dec $4,771,860).

## What the app showed and why
Performance Trends: Nov -7.47% / Dec -12.51%. `withDarAutoFallback` returned `lifelenz_dar` for the
whole window if it held ANY row. Measured live, `lifelenz_dar` row counts per day vs 672 (28 stores
x 24 hours): complete only on 2026-11-16, 11-21, 12-01, 12-11..12-14; otherwise 336-644. Where
complete it matches the Operations Report within ~$50/day; where partial it understates 20-50%.
`dar_rows` matched the Operations Report <0.1% on every day compared (Nov 16-30 hourly, Dec 1-11
15-minute).

## Why not just read sales_ledger_daily
It has no LY (all_net_sales_ly sums 0), starts 2026-07-01, and is All Net Sales (~1.0099x Product
Sales). Trends' LY side is Nov/Dec 2025 product_sales from the rollup, so mixing bases skews every
comp ~1 point. It is the CHECK, not the source, for Trends.

## Replay of the new rule against live tables (SQL, 2026-12-15)
Dec 1-14: $4,648,371 vs $4,647,983. Nov 1-17 rollup ($5,048,216) + Nov 18-30 ($4,075,594) =
$9,123,810 vs $9,134,326 (-0.12%).

## Open, not fixed
`dar_rows` Dec 12-14 has hourly AND 15-minute rows overlaid on the same (store,date): :00 slots hold
the hourly total while :15/:30/:45 also exist. Dec 12 sums $621,889 vs true $354,580. Masked today
only because LifeLenz is complete those days. Writers: Data Manager DAR upload and the dar-manual
email handler (updated_at shows two writers 18:01-18:02 on 12-15). Trace before the next re-upload.
