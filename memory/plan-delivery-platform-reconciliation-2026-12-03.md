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

## Next step

Once DoorDash login/sample access lands: build the DoorDash sibling ingestion the same way, then
tackle the payout-boundary measurement (the one real blocker on building actual reconciliation
math) using whichever platform gives the clearer signal first.
