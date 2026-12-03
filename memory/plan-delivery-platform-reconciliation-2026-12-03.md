# DoorDash / Uber Eats marketplace reconciliation (owner request, 2026-12-03)

## The ask

Owner wants to reconcile orders, sales, and taxes paid between DoorDash/Uber Eats and Meridian's
own POS (QSRSoft) readings, across OK and FL stores. Explicitly scoped as a two-phase build:

> "lets do what realistic for now then, i will explore the developer access for later"

No DoorDash or Uber Eats connector or developer/API access exists yet (confirmed: a connector
search for "doordash"/"uber"/"delivery"/"food" returned nothing). Neither platform offers a
self-serve "connect your account" integration with Claude today — both have merchant reporting
APIs, but those need an approved developer relationship, same gate every other franchise-owner
API integration in this project has hit. So Phase 1 (this pass) is the realistic option: manual
CSV export from the Uber Eats merchant portal, ingested the same way every other non-automated
source in this app already is (manual upload now, automate later if API access comes through —
CLAUDE.md's own standing "manual sourcing is always temporary" rule).

## What the owner actually has access to right now

- **Uber Eats merchant portal: logged in.** Missing 6 of the ~27 locations in that portal
  (owner's own words: "missing 6 locations in Uber Eats though, but we can work with what we
  have") — not something this build can fix; it's an account-access gap on the owner's side.
- **DoorDash: not logged in yet** ("Should have a login for DoorDash today"). No real DoorDash
  sample exists yet, so DoorDash ingestion is NOT built in this pass — the schema/pipeline shape
  below is designed so a DoorDash sibling slots in the same way once a real sample exists,
  without needing to redesign anything already shipped.

## Real samples measured (owner-supplied, 2026-12-03) — what each actually is

1. **Uber Eats Payout Summary CSV** ("united_states.csv", 369 rows) — one row per
   (store, weekly payout period). Columns: `External Store ID`, `Sales (excl. tax)`,
   `Tax on Sales`, `Marketplace Fee`, `Marketplace Facilitator Tax`, `Total payout`,
   `Payout Date`, `Payout reference ID`, ~37 columns total. **Filename carries zero identifying
   information** — this is Uber's generic export name, confirmed on two separate real exports.
2. **Uber Eats Order Detail CSV** ("united_states.csv", 756 rows) — one row per order (or per
   order-item-line; only one sample row was inspected and it had a blank `Item Name`, so the
   multi-item-per-order row shape is unconfirmed). Columns: `Order ID`, `Workflow ID`,
   `Order Date`, `Order Status`, item-level fields, same financial columns as the payout summary
   plus `Tips`/`Delivery Fee`/`Markup Amount`, ~63 columns total. Same filename collision as #1 —
   content-sniffing is the only reliable detection path for either file.
3. **QSRSoft Tax Details** (monthly, per store) — `Delivery DoorDash Tax`, `Delivery DoorDash
   1-AD Tax`, `Delivery UberEats Tax`, `Delivery UberEats 1-AD Tax`, etc. Not yet wired into any
   parser — noted for Phase 2 (tax-side reconciliation), not acted on this pass.
4. **QSRSoft Cash Sheet Download** (daily, per store) — confirmed this app's own `parseCashSheet`
   / `cash_sheet_daily` **already captures** `doordash_sales`/`doordash_gc`/`ubereats_sales`/
   `ubereats_gc`/`grubhub_sales`/`grubhub_gc` per store/day, via the existing emailed (not
   compliance-paused) Cash Sheet pipeline. This is the POS-side sales/GC half of the
   reconciliation and **already exists in production** — no new QSRSoft-side parsing was needed
   for sales. Tax fields (`DoorDash Tax`, `UberEats Tax`, `DoorDash 1AD Tax`, etc.) in this same
   workbook are NOT yet captured — open item, see below.
5. **QSRSoft McDelivery** (monthly, per store, 7 sheets) — breaks `UberEats`/`DoorDash`/
   `GrubHub` sales/GC/avg-check into **3PO vs GMA Del ("1AD")** sub-components separately. The
   automated pull for this exists (`mcdelivery_monthly` table, `qsrsoft-mcdelivery-pull.mjs`) but
   is **compliance-paused** (credential-login, 2026-11-16 notice) — so this table is currently
   empty/stale in production despite existing. Not acted on this pass.

## What shipped (Phase 1 — Uber Eats ingestion only)

- **`supabase/schema-uber-eats-manual.sql`** — two new tables, `uber_eats_payout_summary`
  (PK `loc,payout_reference_id`, ~37 real columns) and `uber_eats_order_detail` (generated
  identity PK + a `unique(loc,order_id,item_name,requested_quantity,unit_price)` constraint —
  see that file's own comment for why no small composite key is provably unique without seeing
  a real multi-item-order sample). Same public-read/public-write RLS shape every other recent
  manual-upload table already carries (`qsr_pmix_manual`/`qsr_dar_manual` precedent). ✅
  **RESOLVED (2026-12-03) — owner confirmed via "sql done."** Both tables exist in production;
  do not re-raise this as a pending step.
- **`src/parsers/index.js`**: `detectUberEatsPayoutSummaryWorkbook`/`detectUberEatsOrderDetailWorkbook`
  (content-sniff only — the filename is useless) and `parseUberEatsPayoutSummary`/
  `parseUberEatsOrderDetail`, wired into `detectType()`. Two small date helpers
  (`_ueShortDate`/`_ueDateTime`) handle a real gotcha found while writing the tests: SheetJS's
  CSV reader auto-converts a date-shaped cell like `'6/1/26'` into an **Excel serial number**
  during `XLSX.read()` itself, not a string — and the existing shared `parseXLDate()` helper's
  numeric branch unconditionally adds +12h to shift a date-only midnight value to a tz-safe
  noon, which is correct for a bare date but SILENTLY SHIFTS A REAL TIMESTAMP BY 12 HOURS (caught
  by the real-fixture test: `'2026-11-01 11:33:18'` would have come back as `23:33:18`). Fixed
  by giving `_ueDateTime` its own serial-to-Date conversion with no artificial shift, since a
  timestamp field has a real time-of-day to preserve, unlike the bare-date case `parseXLDate`
  was built for.
- **`src/lib/supabase.js`**: `saveUberEatsPayoutSummary`/`saveUberEatsOrderDetail` (plain
  upserts, no auto-priority check — no automated Uber Eats pull exists to protect against) +
  `loadUberEatsPayoutSummary`/`loadUberEatsOrderDetail` (not yet called from anywhere — no
  reconciliation UI exists yet, this is ingestion only).
- **`src/app/App.js`**: `handleFiles` gets two new standalone branches (`uber-eats-payout`/
  `uber-eats-orders`), parse-then-save directly — same precedent as the existing `smg-fullscale`
  branch (reconciliation data isn't part of the unified `ds` object any panel reads yet, so it
  doesn't thread through `mergeDS`'s generic diff-and-save pattern the way on-hand/variance/
  product-mix do).

## Deliberately NOT done in this pass (and why)

- **No DoorDash ingestion.** No real sample exists. The schema/parser/save pattern above is
  built generically enough that a DoorDash payout-summary/order-detail pair should slot in as
  two more `detectType()`/parser/save functions without touching what's already shipped — but
  guessing DoorDash's real column names rather than measuring them against a real export would
  violate this project's own standing "measure it, don't reason about it" rule. Wait for the
  owner's DoorDash login + a real sample.
- **No reconciliation engine/view yet.** The hard, real open question is **payout-period
  boundary alignment**: `uber_eats_payout_summary.payout_date` marks the END of a ~weekly cycle,
  but the exact day-range that payout covers (and the lag between order date and payout date) is
  not documented anywhere measured in this pass — guessing it wrong would produce a
  reconciliation report with silently incorrect date-range math, matching dollars to the wrong
  days. This needs either Uber's own documented payout-cycle rule, or a live measurement once
  real `cash_sheet_daily` data and multiple real payout periods can be cross-checked against each
  other for the SAME store (summing `cash_sheet_daily.ubereats_sales` over candidate day-windows
  and seeing which window's total lines up with a given payout period's `sales_excl_tax`).
- **No tax-field capture added to `parseCashSheet`.** The uploaded Cash Sheet workbook has
  `DoorDash Tax`/`UberEats Tax`/`DoorDash 1AD Tax`/`UberEats 1AD Tax` columns this app doesn't
  parse yet. Adding them is a small, low-risk additive change to an existing working parser —
  reasonable Phase 2 work, deliberately not bundled into this ingestion-only pass to keep this
  PR's blast radius to "new tables + new parsers," not "also touch a parser 8+ panels already
  depend on."
- **The 3PO-vs-"1AD"/GMA-Del split is not reconciled.** `cash_sheet_daily`'s `ubereats_sales`
  column was measured to come from the plain `'UberEats Delivery Amt'` header (via `findCol`'s
  first-candidate-wins order), which per the McDelivery report's own breakdown is the 3PO-only
  slice, NOT `'UberEats Delivery Amt Total'` (3PO + 1AD combined). Whether Uber Eats' own payout
  export's `Sales (excl. tax)` corresponds to 3PO-only, the combined total, or something else
  entirely is an open, unverified question — flagged here rather than assumed either way.

## Phase 2 — payout-period date-range derivation (same day)

Owner supplied Uber's own merchant-help FAQ, which settles the Phase 1 boundary question
directly: the Payment Summary and Payment Details (order-level) reports share a `Payout
reference ID`, specifically "to reconcile payouts" between the two. So the real date range a
payout period covers is **derived**, not guessed: group `uber_eats_order_detail` rows by
`(loc, payout_reference_id)` and take the min/max `order_date` in that group. The FAQ also
confirms the payout summary is sparse by design -- "if a day has no payouts, it will not be
shown" -- so a period with no matching order-detail rows yet is a gap to fill, not an error.

`src/engine/delivery-reconciliation.js`: `payoutPeriodDateRange()` (one period) and
`payoutPeriodDateRangesForStore()` (every known period for a store, skipping ones with no
order-detail match yet). Still unresolved from Phase 1 and NOT assumed here: whether
`cash_sheet_daily`'s `ubereats_sales` (the 3PO-only slice) is even the same scope of revenue as
this payout (vs. the combined 3PO+1AD/GMA-Del total) -- this phase derives the real date RANGE,
useful regardless of that question, but still doesn't compare dollar totals against
`cash_sheet_daily`.

## Phase 3 — per-order tax verification + store tax-rate reference data (same day)

Owner's real ask, sharpened: *"I am really digging in to finding out if sales tax is being
taken out and paid through Marketplace Facilitator as required and for the right amounts per
location... on a per order basis... not all orders are taxed consistently."* Two separable
questions, both now checkable: (1) was the right RATE applied to a given order, and (2) was
that tax actually remitted through Marketplace Facilitator Tax, not just calculated correctly
on paper.

**Reference data: `store_tax_rates`.** The owner added 10 new columns directly to the
Organization Structure workbook's `Locations` sheet (own research): `State_Tax_Rate` +
`County_Local_Rate` + `Municipal_Rate` = `Combined_Sales_Tax_Rate`, cross-checked against an
independently-sourced `RFM Tax Rate` (`Tax Match?` flags agreement -- measured 'Yes' for all 27
real stores in the current file, so the two already agree everywhere), plus `Has DoorDash`/
`Has Uber Eats`/`Has Grub Hub` per-store flags. `src/parsers/index.js`'s
`parseOrgStructureTaxRates()` reads this (same `Locations` sheet, same conventions as the
pre-existing `parseOrgStructureCountDays()` right above it -- including a real gotcha measured
directly against the owner's file: the `RFM Tax Rate` column mixes two cell formats side by
side, a plain fraction for some stores and a `' 9.125%'` percentage string for others; a
small `_pctRate()` helper normalizes either). Wired into the SAME Organization Structure upload
branch in `App.js` that already saves retention marks and weekly count-day overrides -- a third
single-upsert step, `saveStoreTaxRates()`/`store_tax_rates` table
(`supabase/schema-store-tax-rates.sql`, owner needs to run once).

**The actual check: `checkOrderTax()`/`checkOrdersTax()`** (`src/engine/delivery-
reconciliation.js`). For one order: `rateMatches` compares the order's own effective rate
(`tax_on_sales / sales_excl_tax`) against the store's `combined_sales_tax_rate`;
`facilitatorCoversTax` separately checks whether `marketplace_facilitator_tax` is the
(negative) mirror of `tax_on_sales` -- a correct rate with nothing actually remitted through
the facilitator mechanism is a materially different problem than a wrong rate, so these are two
independent flags, never collapsed into one. Verified against the one real order sample this
session has (store 5985, order `#F402F`): `sales_excl_tax` 7.34, `tax_on_sales` 0.69, store
5985's real combined rate 0.09375 → effective rate 0.69/7.34 = 0.09400, delta 0.00025 (within
the default 0.002 tolerance) -- and `marketplace_facilitator_tax` -0.69 exactly mirrors
`tax_on_sales` 0.69. **This one real order checks out clean on both axes** -- that is one data
point, not a verdict on every order; it's exactly the kind of case the owner's own research
flagged as worth checking at scale once more real order-detail history exists.

**Correction made before this ever shipped (same day):** the first version of the "paid on our
behalf" check only summed `tax_on_sales + marketplace_facilitator_tax`. The owner then supplied
Uber's own merchant-help FAQ, which gives the real formula for what Uber calls **"Split Tax"**:
`Tax on Food Sales + Tax on Adjustments + Tax on Promotion on Food + Marketplace Facilitator
Tax`. The real sample order happened to have zero adjustment/promotion tax, so the narrower
formula matched by coincidence — fixed to the full 4-term formula (`splitTax`,
`fullyRemittedByFacilitator` in `checkOrderTax()`) before any of this reached a committed
state, with a test that specifically exercises nonzero adjustment/promotion tax so the narrower
bug can't silently return. Field mapping confirmed by the same FAQ's own glossary: "Tax on
Offers on items: Tax on promotions you've applied to orders" IS "Tax on Promotion on Food."

**A second real nuance from that same FAQ, baked into how results are interpreted, not just
computed:** *"If no Marketplace Facilitator Tax is being kept from your payout, this means all
tax collected is being passed back from Uber to you to be remitted."* A nonzero `splitTax` is
**not** evidence of an error — it's the expected outcome in a jurisdiction where Uber isn't a
marketplace facilitator for that specific tax. `checkOrdersTax()`'s summary field is
`splitTaxNonZeroCount`, deliberately not `facilitatorMismatchCount` — a count to review, not a
count of bugs. `rateMismatchCount` stays a real finding (the wrong rate charged IS always wrong,
unlike a nonzero split tax).

**A third correction, from Uber's real order-status enum (Completed/Canceled/Refund/
Unfulfilled, same FAQ's glossary):** `checkOrdersTax()` now only checks `Completed` orders —
a Canceled/Unfulfilled order's sales/tax figures don't represent a real sale, and a Refund's
`sales_excl_tax` is typically negative (a credit), neither meaningful against this check's rate
math. Skipped orders are counted (`notCompletedCount`), not silently dropped.

**Deliberately not built yet:** no UI panel surfacing this (no real multi-order history exists
yet to make a panel meaningful), and the discount/promotion effect on the taxable base the owner
flagged ("I am sure there are factors such as discounts... that affect this") is not modeled --
`checkOrderTax()` flags a mismatch for a human to investigate, never asserts the cause.

## Phase 4 — Delivery Reconciliation panel (same day, owner: "Let's work on a UI for this")

Built the UI the "Next step" below used to defer. `src/views/delivery-reconciliation-panel.js`
(new `kind:'test-kitchen'`, `section:'reports'` panel, `delivery-reconciliation`, tkOrder:22) --
multi-store `LocationSelector`, summary tiles (payout periods / date-range-pending / orders
checked / rate mismatches / split-tax-to-review / no-rate-or-not-completed), a Payout Periods
table (matched periods show the real derived date range; still-unmatched ones show "⏳ Awaiting
Order Detail" rather than being silently absent), and a Per-Order Tax Check table (Flagged Only /
All Checked toggle) plus a callout naming any store that has order history but no
`store_tax_rates` row yet.

**Real bug caught building this, fixed before it shipped:** `loadUberEatsPayoutSummary`/
`loadUberEatsOrderDetail` (`src/lib/supabase.js`) previously did a plain `select('*')` and
returned the row AS-IS -- raw snake_case DB columns (`payout_reference_id`, `sales_excl_tax`,
...). Every function in `delivery-reconciliation.js` reads camelCase fields
(`r.payoutReferenceId`, `r.salesExclTax`, ...), so a row loaded back from Supabase silently
matched nothing -- `payoutPeriodDateRange` always returned null, `checkOrderTax` always saw
`undefined` sales/tax. This worked invisibly in the Phase 2-3 tests because those fed the
engine functions freshly-parsed (already-camelCase) rows directly, never a reloaded one -- the
exact "engine right, call site unwired" shape CLAUDE.md's own Dev Rules warn about. Fixed by
extracting `uberEatsPayoutSummaryRowFromSql`/`uberEatsOrderDetailRowFromSql` (now exported,
directly tested) as the loaders' per-row mapper -- the exact inverse of
`saveUberEatsPayoutSummary`/`saveUberEatsOrderDetail`'s own mapping, dates converted back to
real `Date` objects to match the parser's own output type.

Two small new engine exports (`buildPeriodRows`, `locsMissingTaxRate` in
`delivery-reconciliation.js`) hold the panel's join/gap logic so it's tested without mounting
React -- same "thin view over a tested engine function" split `trend-report.js`/
`engine/trend-report.js` already uses.

## Phase 5 — second real Uber Eats export sample turned out to be a non-event (same day)

Owner uploaded 3 files from a real monthly pull, worried one was a third report type requiring
a new parser. Measured directly (not assumed): file 1 is the already-supported Payout Summary.
Files 2 and 3 are the SAME Order Detail report, exported two different ways -- confirmed by
comparing their Order ID sets directly: **854 distinct orders in each, 100% overlap, zero
orders unique to either file.** File 3 (the one already supported) has one real header row and
includes item-level sub-rows (3967 data rows for 854 orders). File 2 has an EXTRA leading
human-readable description row ("Store name as per Uber Eats manager", etc.) before the real
terse header row, and skips the item-level sub-rows (917 data rows for the same 854 orders) --
a two-row-header shape, same class of bug already fixed once this project for QSRSoft's
`parseOpsData`/`parseCtrlData`. Since it carries zero data not already in the already-supported
file, and our `detectUberEatsOrderDetailWorkbook`'s substring column lookups mostly fail
against file 2's verbose first row (e.g. `'Order Date'` never substring-matches "Local date the
order was placed, or local date of the original order placed for which there is a refund"), it
is NOT built as a second ingestion path -- there is no real-world data gap to close by doing so.
**Owner guidance going forward:** keep uploading the Payout Summary + the terse-header,
item-level Order Detail export (file 3's style); the verbose-header variant (file 2's style) can
be skipped/discarded every month -- it is a redundant export of the same orders, not a separate
report.

## Open question raised, not yet acted on: QSRSoft Tax Details

Owner asked (2026-12-03) whether QSRSoft's own **Tax Details** export (`Delivery DoorDash Tax`/
`Delivery DoorDash 1-AD Tax`/`Delivery UberEats Tax`/`Delivery UberEats 1-AD Tax`, monthly, per
store -- flagged back in Phase 1 as "noted for Phase 2, not acted on") would help. Real answer:
yes, for a different check than anything built so far. `checkOrderTax`/`checkOrdersTax` only
verify Uber's OWN numbers are internally self-consistent (effective rate vs. the owner's
reference `combined_sales_tax_rate`, and whether `marketplace_facilitator_tax` covers the Split
Tax) -- there is still no check against what QSRSoft, the actual POS, independently recorded as
delivery tax for the same orders. Tax Details would be that second, independent source. Two
real caveats before building it: (1) it's monthly/store-level, not per-order, so it complements
the per-order check rather than replacing it -- a QSRSoft-vs-Uber comparison would run at the
per-store-month grain; (2) the Phase 1-era open "1AD" scope question is directly in the way here
too -- QSRSoft splits UberEats tax into plain `Delivery UberEats Tax` (presumably 3PO) and
`Delivery UberEats 1-AD Tax` separately, and whether Uber's own payout/order-detail exports cover
3PO only or 3PO+1AD combined is still unresolved (same open question `cash_sheet_daily
.ubereats_sales`'s scope raised in Phase 1/2). Not acted on this session -- offered to the owner,
awaiting a go-ahead and/or a real sample file before building the QSRSoft-tax-details side.

## Next step

Once DoorDash login/sample access lands: build the DoorDash sibling ingestion the same way.
Once more real Uber Eats order-detail history accumulates (the owner uploading more exports over
time): run `checkOrdersTax()` at scale on real backfilled data. If the owner wants the QSRSoft
Tax Details cross-check built, get a real sample file and resolve the 3PO-vs-1AD scope question
above before writing anything that compares dollar totals.
