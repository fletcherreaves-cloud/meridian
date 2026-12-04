# DoorDash reconciliation pipeline (2026-12-04)

Owner uploaded a real DoorDash FINANCIAL export (Nov 2026, 4 CSVs, 32,120 transactions, 25
stores) and asked to "tie in to our reconciliation" — building the DoorDash sibling to the
Uber Eats delivery-tax reconciliation work (`memory/finding-november-tax-reconciliation-2026-12-03.md`,
PR #2137).

## The hoped-for opportunity, measured and ruled out

The dispatch brief hoped DoorDash's own export — which has `Delivery state code`/`city`/`zip`
and `Tax sourcing method` columns Uber Eats' export never had — could resolve the
destination-based-sourcing question Uber's data left open (OK/FL both source delivery tax to
the customer's address; Uber's export has no delivery-address field at all).

**Measured directly against the real export, not assumed: this doesn't work.**
- `Delivery state code`/`city`/`zip` are `'N/A'` on all 32,120 rows, zero exceptions.
- `Tax sourcing method` is `'N/A'` on all 30,966 real `Order` transactions. The only non-`'N/A'`
  value, `'ORIGIN'`, appears on exactly 71 rows — every one a $0-taxable-base `'Adjustment'`
  transaction (`Description` = "Misc" or "C&R rebate"), never a real taxed order.

So the destination-sourcing question remains open for both platforms. `classifyDoorDashRateMismatch`
still checks the same State+County pattern `classifyRateMismatch` (Uber) does — that pattern is a
property of OK/FL tax law, not of which platform delivered the order — but makes no stronger claim.

## What the real opportunity turned out to be

- **Simplified Transactions and Error Charges & Adjustments are exact subsets of Detailed
  Transactions** — measured: Simplified's 32,120 transaction IDs are identical to Detailed's
  (zero set difference either way); all 1,154 real Error Charges rows match a Detailed row on
  the same transaction ID + Description, zero mismatches. Only Detailed was built into a table;
  the other two are detected (recognized on upload, not "Unknown") and routed to a no-op.
- **DoorDash's own tax math is measurably far cleaner than Uber's for this fleet**: 29 of 30,778
  checkable transactions (0.094%) have a rate mismatch beyond the 0.2% tolerance, vs. Uber Eats'
  measured 229/832 (27.5%). None of the 29 land on the State+County pattern — all classify
  `'unexplained'`, overwhelmingly tiny-dollar orders where cent rounding dominates the percentage.
  One real, verified exception: store 3708 (Ardmore-Broadway), transaction `19256350629`, a
  genuine ~$0.52 shortfall on a $39.82 order (7.81% charged vs. the store's real 9.125% rate).
- `Subtotal tax passed to merchant` (DoorDash's own self-remit column) is **$0.00 on every real
  Order row** in the whole export — re-confirmed 2026-12-04 district-wide, all 25 real stores,
  zero exceptions. Per DoorDash's own Marketplace Facilitator FAQ (see
  `memory/finding-marketplace-facilitator-faq-2026-12-04.md`), this means this merchant's POS
  integration simply isn't on DoorDash's "split tax" list — DoorDash remits everything directly
  for every store, full stop. The facilitator check (`fullyRemittedByFacilitator`) is a real
  mechanism, trivially clean today — unlike Uber Eats, which per its own equivalent FAQ passes
  locally-administered tax back to the merchant even within a facilitator state (not a
  "non-facilitator" distinction, corrected in the linked file).

## Why the engine logic is NOT a reuse of Uber's functions

`checkOrderTax`'s `splitTax` reconstructs a self-remit amount from 5 separate legs (Uber has no
single "gross tax collected" column). DoorDash's export is structured more directly:
`Subtotal tax passed to merchant` IS the self-remit amount already, and `Subtotal tax remitted
by DoorDash to tax authorities` is the facilitator amount directly — summing the two gives the
real gross tax collected, no legs to reconstruct. Feeding a DoorDash row into Uber's function
would have mis-derived "fully remitted" from fields that don't exist on a DoorDash row.

New, distinct functions in `src/engine/delivery-reconciliation.js`: `checkDoorDashOrderTax`,
`classifyDoorDashRateMismatch`, `checkDoorDashOrdersTax`. The **result shape is deliberately
identical** to `checkOrderTax`'s (`orderId`/`loc`/`salesExclTax`/`taxOnSales`/`expectedRate`/
`effectiveRate`/`taxDelta`/`rateMatches`/`splitTax`/`fullyRemittedByFacilitator`/`diagnosis`) so
`src/views/delivery-reconciliation-panel.js`'s existing `OrdersTable`/`DiagnosisPill` components
render a DoorDash result row exactly like an Uber one — one reconciliation view, not a second
silo, per the owner's own framing ("tie in to our reconciliation").

**Taxable base**: `Subtotal for tax` (the real post-discount base), not plain `Subtotal` — proven
by averaging effective rate against each store's own `store_tax_rates.combined_sales_tax_rate`
for all 25 stores (deltas 0.0001–0.0101, median ~0.001); plain `Subtotal` doesn't reconcile
nearly as cleanly.

**Payout-period date-range derivation** genuinely reuses `payoutPeriodDateRange` (Uber's own
function) unchanged — it only ever reads `loc`/`payoutReferenceId`/`orderDate`, and
`parseDoorDashDetailedTransactions` names those three fields identically on purpose so the reuse
is real, not coincidental. DoorDash's own Payout Summary groups by `(loc, payoutId)` into up to 3
`channel` rows (`'Marketplace'` = real order volume; `'Storefront'`/misc-rebate channels = much
smaller, separate figures) — only `'Marketplace'` rows are period-matched against the derived
Transactions date range.

## Schema / parsing details

- `supabase/schema-doordash-manual.sql` — run live (owner pre-authorized, standing "run SQL, no
  permission needed" 2026-12-04). `doordash_transactions` (PK = DoorDash transaction ID directly
  — measured zero duplicates across 32,120 real rows, no generated-identity key needed, unlike
  `uber_eats_order_detail`). `doordash_payout_summary` (PK `loc,payout_id,channel`). Confirmed
  live: 46 and 26 columns respectively, both empty.
- DoorDash writes the **literal text `"NULL"`** into empty cells (confirmed across all 4 real
  files), not a blank cell — `_ddV`/`_ddDateTime`/`_ddShortDate` helpers in `src/parsers/index.js`
  handle this.
- Loaders (`src/lib/supabase.js`) order by the full PK/conflict-target before `.range()` —
  the CLAUDE.md-flagged pagination lesson (unordered pagination can silently duplicate/drop rows
  across pages, bit `uber_eats_order_detail` once already).

## Deliberately deferred, not silently skipped

- **QSRSoft-vs-DoorDash daily cross-check** (the Uber Eats panel's "Phase 6" equivalent). Real
  data exists (`qsr_delivery_transactions_daily` already has `vendor='DoorDash'` rows), but a
  quick live spot-check (store 20475, Nov 1) found QSRSoft's `net_delivery_sales`/`tax` figures
  ~12%/~5% off DoorDash's own `Subtotal`/tax numbers — an unresolved definitional gap (net vs.
  gross, or a day-boundary issue) not run down yet. Building a comparison tile without
  understanding that gap would have shipped something wrong by construction.
- Error Charges' own itemized reason-code taxonomy — out of scope per the original dispatch; raw
  text captured verbatim in `doordash_transactions.description` for any `'Error Charge'` row.
- **The destination-based-sourcing question above is now partially answered — manually, not
  automated.** `memory/finding-doordash-destination-sourcing-2026-12-04.md` (2026-12-04) pulled
  real per-store delivery-destination data from a different DoorDash source (the merchant
  portal's "Top delivery destinations" card, owner-captured via DevTools, 8 of ~25 stores) to
  test three hypotheses for why some stores show disproportionate self-remit/rate-mismatch flags
  (cross-state delivery, Tinker AFB proximity, tribal land). All three were ruled out. The real
  pattern is ordinary county-convergence geography — Harrah (34222) and Tecumseh (33704) sit
  where multiple county lines meet and show genuine cross-county delivery spread, while every
  geographically-isolated store checked shows none. It does **not** explain the one
  already-confirmed mismatch (store 3708/Ardmore-Broadway) above, which stays `'unexplained'`.

## Verification performed

Parsers run against the real 4 CSVs end-to-end (exact row counts: 32,120 / 32,120 / 1,155 / 238).
Engine math run against the real parsed data joined to the live `store_tax_rates` table. Live
round-trip: 3 real transactions + 2 real payout rows upserted to the live tables via the exact
`saveDoorDash*` REST shape, read back, confirmed matching, then deleted (tables left empty for
the owner's real first upload through Data Manager). Every one of the above numbers —
`Delivery state code`/`Tax sourcing method` distributions, the Simplified/Error-Charges subset
claims, the 29/30,778 mismatch count, and the specific $0.52 store-3708 transaction — was
independently re-measured by Mise directly against the raw CSVs and live Supabase before
shipping, not taken on the builder's own report.

37 new tests, built from real CSV rows (not invented fixtures): `finding-doordash-manual-upload-
2026-12-04.test.js`, `finding-doordash-tax-check-2026-12-04.test.js`, `finding-doordash-payout-
period-2026-12-04.test.js`, `finding-doordash-supabase-mapper-2026-12-04.test.js`.
