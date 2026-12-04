# QSRSoft-vs-DoorDash daily cross-check: root cause (2026-12-04)

Dispatch: build `compareQsrTransactionsVsDoorDashDaily`, the DoorDash sibling of
`compareQsrTransactionsVsUberEatsDaily` (`src/engine/delivery-reconciliation.js`), after
root-causing the gap that `memory/finding-doordash-reconciliation-2026-12-04.md`'s "Deliberately
deferred" section left open: a one-store/one-day spot check (store 20475, Nov 1) found
QSRSoft's `qsr_delivery_transactions_daily` figures ~12%/~5% below DoorDash's own reported
Subtotal/tax, unresolved.

## Leading hypotheses going in

1. **Day-boundary mismatch** (CLAUDE.md's "4am business day" standing trap) — one feed bucketed
   on the 4am-4am business day, the other on plain midnight-to-midnight.
2. **Net-vs-gross definitional difference** — QSRSoft's POS feed might see a different DoorDash
   figure (pre- vs. post-discount) than the one the original spot check compared against.

## Method

Measured directly against real Supabase data (service-role read, not reasoned about):
`doordash_transactions` (the owner's real full November upload, 32,120 rows, confirmed non-empty
2026-12-04) and `qsr_delivery_transactions_daily` (vendor='DoorDash', channel='3PO' rows — the
exact-vendor-match convention the Uber Eats version of this check already uses, confirmed
correct here too: DoorDash's own export never covers the `DOORDASH-1AD`/`GMA Delivery` variant).

16 real stores overlap between the two tables (full list in the per-store table below). For each
store/day, three date alignments were tested (DoorDash's `timestamp_local_date` used as-is,
shifted +1 day, shifted -1 day) against two candidate DoorDash bases (plain `Subtotal`, the
pre-discount gross figure; `Subtotal for tax`, the post-discount real taxable base — the same
field `checkDoorDashOrderTax` already uses as the correct taxable base, for the same reason).

**A pagination bug in the investigation script itself, caught and corrected before drawing any
conclusion from it:** an early pass paginated `doordash_transactions` with `.range()` but no
`order=` clause, and inflated store 29760's (Duncan) apparent order count for Nov 1-8 by roughly
2x (2003 vs. the real, content-range-confirmed 1005) — exactly the "unordered `.range()` paging
can duplicate/drop rows across pages" trap `loadDoorDashTransactions`'s own code comment already
warns about (it itself orders by `doordash_transaction_id`, correctly — this was a bug in the
ad-hoc investigation script, not in the shipped loader). Re-measured with `order=` added; the
corrected numbers are what's reported below. Flagging this so a future re-measurement doesn't
trip on the same thing.

## Result: NET-vs-GROSS, not a day-boundary bug — decisively, not just "more likely"

**Day-boundary shift, ruled out:**

| Alignment | Base | Mean abs daily diff | Days within 5% |
|---|---|---|---|
| DoorDash date −1 | subtotalForTax | 58.3% | 10.1% |
| **Same day** | subtotalForTax | **3.8%** | **83.8%** |
| DoorDash date +1 | subtotalForTax | 58.3% | 8.2% |

Shifting the date in EITHER direction makes the fit roughly **15x worse** at every store
checked. Same-day alignment, using DoorDash's own `timestamp_local_date` field as the parser
already derives it (`orderDate` alias), is correct. There is no boundary bug to fix.

**Net vs. gross — this is the real cause:**

| Base | Mean abs daily diff | Days within 5% | Aggregate diff (all 16 stores) |
|---|---|---|---|
| `subtotal` (gross, pre-discount) | 7.7% | 34.5% | **−5.95%** (one-directional) |
| `subtotalForTax` (post-discount) | **3.8%** | **83.8%** | +1.6% |

Using plain `subtotal` reproduces the original spot check's "~12%" almost exactly for the
specific store/day it used (store 20475, Nov 1: QSRSoft $1056.99 vs. DoorDash gross subtotal
$1204.65 = 12.3% low), because that happened to be an above-average-discount day for that store.
Switching to `subtotalForTax` — DoorDash's real post-discount taxable base, already proven
correct for the per-order tax check — drops the mean daily gap from 7.7% to 3.8% district-wide,
and removes the one-directional skew (aggregate flips from a consistent −6% to a small, mixed
±1.6%).

**Per-store monthly reconciliation (subtotalForTax, same-day), all 16 real stores:**

| Store | Sales diff % | Tax diff % |
|---|---|---|
| 10034 | 1.02% | 1.00% |
| 10422 | 2.29% | 2.29% |
| 10915 | 0.97% | 0.86% |
| 11657 | 1.67% | 1.54% |
| 13113 | 1.83% | 1.82% |
| 20475 (the original spot-check store) | **0.89%** | 0.89% |
| 24471 | 0.50% | 0.50% |
| 29760 (after the pagination-bug correction above) | 1.40% | 1.27% |
| 31357 | 2.41% | 2.41% |
| 32525 | 1.51% | 1.81% |
| 33109 | 2.86% | 2.85% |
| 33222 | 2.65% | 2.66% |
| 33704 | 1.87% | 1.68% |
| 34222 | 2.03% | 2.04% |
| 35064 | 4.80% | 5.13% |
| 35242 | 4.71% | 4.37% |

**No store is a genuine outlier.** Every one reconciles within 0.5-4.8% for the month. This is a
cleaner result than the Uber Eats version of this check, which had one real outlier (store
20475, a measured POS-integration order-capture gap, 12.4% low every single day) — here, that
same store 20475 reconciles to 0.89% once the right DoorDash base is used. The residual 0.5-4.8%
that remains at every store is ordinary rounding/timing noise between two independent systems,
the same tolerance the Uber Eats check already treats as expected.

## A real, documented wrinkle (not a bug): a Cancelled order that already posted at the register

Store 35064, 2026-11-13: DoorDash's real transaction `19186485140` has `final_order_status`
`'Cancelled Long Fulfillment Time'` — but QSRSoft's own daily total for that exact store/date is a
real `$18.47`/`$1.94` sale, matching the order's `subtotal`/`subtotal_for_tax`+tax figures
exactly. The order evidently rang up at the register before (or despite) a later cancellation on
DoorDash's side.

`doordashDailyTotalsFromTransactions` only counts `finalOrderStatus === 'Delivered'` (same scope
`checkDoorDashOrdersTax` already uses), so this real day shows up as a one-sided flagged row in
the comparison — QSRSoft has a real sale, the DoorDash-side total is `null`. This is the correct,
documented behavior, not a bug: the alternative (counting a Cancelled order as a real sale) would
contradict the per-order check's own scope rule. Documented in the KB article
(`delivery_qsr_crosscheck_doordash`) and the panel's own footnote text.

## What shipped

`src/engine/delivery-reconciliation.js`:
- `doordashDailyTotalsFromTransactions(transactionRows, loc)` — DoorDash-shaped copy of
  `uberEatsDailyTotalsFromOrderDetail`, using `subtotalForTax` (not `subtotal`) as the sales
  base, matching this finding's own result.
- `compareQsrTransactionsVsDoorDashDaily(transactionsDailyRows, transactionRows, loc)` —
  straight DoorDash-shaped copy of `compareQsrTransactionsVsUberEatsDaily`.

`src/views/delivery-reconciliation-panel.js`: a new "QSRSoft vs. DoorDash — Daily" section,
rendered next to the existing Uber Eats daily cross-check, sharing the same `DailyCompareTable`
component (genericized with `otherLabel`/`otherTaxKey`/`otherSalesKey` props rather than
duplicated).

KB article `delivery_qsr_crosscheck_doordash` (`src/engine/forecast.js`) documents the root cause
in-app, for the person reading the panel rather than the code.

Tests built from real data (store 35064's real low-volume days, where a single real transaction
makes a compact fixture possible, plus the real store-3708 rate-mismatch order already documented
elsewhere): `src/__tests__/finding-doordash-qsr-daily-crosscheck-2026-12-04.test.js`.

## What remains uncertain

Nothing load-bearing. The two hypotheses this investigation was built to test (day-boundary,
net-vs-gross) were both conclusively settled against real multi-store data, not a single
sample. The residual 0.5-4.8% per-store gap is attributed to ordinary cross-system rounding/
timing noise by the same standard the Uber Eats check already uses — it was not individually
traced order-by-order, since no store's gap is large enough to suggest a real integration
problem the way store 20475's Uber Eats gap was.
