// @ts-nocheck
// Uber Eats marketplace reconciliation engine (task spawned 2026-12-03, Phase 2 of
// memory/plan-delivery-platform-reconciliation-2026-12-03.md).
//
// The real blocker Phase 1 left open: uber_eats_payout_summary.payout_date marks the END of a
// payout cycle, but the exact day-range a given payout covers was not documented or measured
// anywhere -- guessing it (e.g. "payout_date minus 7 days") risks silently matching dollars to
// the wrong days. Uber's own merchant-help FAQ (owner-supplied, 2026-12-03) settles the real
// mechanism: the Payment Summary report and the Payment Details (order-level) report share a
// `Payout reference ID` -- "To reconcile payouts, use the Payout Reference ID in the 2
// reports." So the period's real date range is DERIVED, not guessed: group the order-level
// rows (uber_eats_order_detail) by payout_reference_id, and the min/max order_date in that
// group IS the period's real covered range.
//
// Still open (deliberately NOT assumed here, see that memory file's own list): whether
// cash_sheet_daily's ubereats_sales (measured to come from the 3PO-only 'UberEats Delivery
// Amt' column, not the combined 'UberEats Delivery Amt Total') is even the same SCOPE of
// revenue as this payout -- McDelivery's own report breaks UberEats into 3PO vs "1AD"/GMA Del
// sub-components, and whether 1AD revenue settles through Uber's OWN merchant payout system at
// all (vs. some other channel, since the order itself isn't placed through the Uber Eats app)
// is unverified. So this file derives the real date RANGE a payout covers -- useful and
// measured regardless of that open question -- but does not yet compare dollar totals against
// cash_sheet_daily, which would require that scope question answered first.

// Pure function: given this store's order-detail rows (any shape with loc/payoutReferenceId/
// orderDate) and one payout_reference_id, returns the real {start,end,orderCount} the payout
// covers, or null if no matching order-detail rows exist yet (e.g. only the payout summary has
// been uploaded so far, not the matching order-detail export).
export function payoutPeriodDateRange(orderDetailRows, loc, payoutReferenceId) {
  if (!orderDetailRows?.length || !loc || !payoutReferenceId) return null;
  const matches = orderDetailRows.filter(r =>
    String(r.loc) === String(loc) && r.payoutReferenceId === payoutReferenceId && r.orderDate);
  if (!matches.length) return null;
  const dates = matches.map(r => r.orderDate instanceof Date ? r.orderDate : new Date(r.orderDate));
  const start = new Date(Math.min(...dates));
  const end = new Date(Math.max(...dates));
  return { start, end, orderCount: matches.length };
}

// Derives every known payout period's real date range for one store, from whatever
// order-detail rows have been uploaded so far. Periods with no matching order-detail rows are
// simply absent from the result (same "if a day has no payouts, it isn't shown" sparsity
// Uber's own FAQ describes for the payout summary report itself) -- not an error, just a gap
// to fill once that payout's order-detail export is uploaded too.
export function payoutPeriodDateRangesForStore(payoutSummaryRows, orderDetailRows, loc) {
  const periods = (payoutSummaryRows || []).filter(r => String(r.loc) === String(loc));
  const out = [];
  for (const period of periods) {
    const range = payoutPeriodDateRange(orderDetailRows, loc, period.payoutReferenceId);
    if (range) out.push({ payoutReferenceId: period.payoutReferenceId, payoutDate: period.payoutDate, salesExclTax: period.salesExclTax, totalPayout: period.totalPayout, ...range });
  }
  return out;
}

// UI-facing join: every known payout period for a set of stores, matched periods (real derived
// date range) PLUS still-unmatched ones (payout summary uploaded, Order Detail not yet matched
// to it) -- so a gap in the upload is a visible row/status, never a silent omission, same
// sparsity note as payoutPeriodDateRangesForStore's own comment. Sorted newest payout_date
// first. Pulled out of the Delivery Reconciliation panel (src/views/delivery-reconciliation-
// panel.js) so this join logic is independently testable without mounting React, the same
// "thin view over a tested engine function" split trend-report.js/engine/trend-report.js uses.
export function buildPeriodRows(payoutSummaryRows, orderDetailRows, locs) {
  const out = [];
  for (const loc of (locs || [])) {
    const matched = payoutPeriodDateRangesForStore(payoutSummaryRows, orderDetailRows, loc);
    const matchedIds = new Set(matched.map(m => m.payoutReferenceId));
    out.push(...matched.map(m => ({ ...m, loc, matched: true })));
    out.push(...(payoutSummaryRows || []).filter(p => String(p.loc) === String(loc) && !matchedIds.has(p.payoutReferenceId))
      .map(p => ({ loc, payoutReferenceId: p.payoutReferenceId, payoutDate: p.payoutDate, salesExclTax: p.salesExclTax, totalPayout: p.totalPayout, orderCount: p.orderCount, matched: false })));
  }
  return out.sort((a, b) => (b.payoutDate?.getTime?.() || 0) - (a.payoutDate?.getTime?.() || 0));
}

// Stores that have real order-detail history but no store_tax_rates row yet -- surfaced so the
// owner knows which stores still need the Organization Structure workbook's
// Combined_Sales_Tax_Rate column filled in, rather than those orders silently falling into
// checkOrdersTax's noRateCount with no indication of WHICH store needs it.
export function locsMissingTaxRate(orderDetailRows, taxRatesByLoc) {
  const haveOrders = new Set((orderDetailRows || []).map(r => String(r.loc)));
  return [...haveOrders].filter(l => (taxRatesByLoc || {})[l] == null);
}

// ── Per-order tax check (owner request, 2026-12-03) ──────────────────────────────────────────
// "I want to... ensure correct taxes are applied and paid on our behalf... on a per order
// basis." Checks ONE real order (uber_eats_order_detail row) against that store's expected
// combined sales tax rate (store_tax_rates.combined_sales_tax_rate, src/parsers/index.js's
// parseOrgStructureTaxRates) two separate ways:
//   1. rateMatches -- does the order's own effective rate (tax_on_sales / sales_excl_tax)
//      land within `rateTolerance` of the store's expected combined rate? Catches the wrong-
//      rate-applied case the owner's own research flagged ("not all orders are taxed
//      consistently... discounts and so on").
//   2. splitTax / fullyRemittedByFacilitator -- Uber's own merchant-help FAQ (owner-supplied,
//      2026-12-03) gives the REAL formula: "Split Tax" = Tax on Food Sales + Tax on
//      Adjustments + Tax on Promotion on Food + Marketplace Facilitator Tax (confirmed field
//      mapping, same FAQ's own glossary: "Tax on Offers on items: Tax on promotions you've
//      applied to orders" IS "Tax on Promotion on Food" -- not a guess). A splitTax of ~0
//      means Marketplace Facilitator Tax fully covered everything collected; a nonzero
//      splitTax is the amount Uber passed back to the merchant to remit themselves ("Split
//      Tax", their own term) -- this happens in NON-facilitator jurisdictions for that
//      specific tax and is NOT by itself evidence of an error. The same FAQ: "If no
//      Marketplace Facilitator Tax is being kept from your payout, this means all tax
//      collected is being passed back from Uber to you to be remitted" -- a flat $0
//      marketplace_facilitator_tax is a legitimate state, not a red flag on its own.
//      An EARLIER version of this function only summed tax_on_sales + marketplace_facilitator_
//      tax (missing the adjustments/promotion legs) -- happened to match Uber's real formula
//      for the one sample order available (which had zero adjustment/promotion tax), but was
//      wrong in general. Fixed before this ever shipped.
//      SECOND bug, found 2026-12-04 answering the owner's own question ("all our locations are
//      in facilitator states -- what would cause some transactions to fall under non-facilitator
//      jurisdiction?"): this function was ALSO missing `marketplace_facilitator_tax_adjustment`
//      (a real, separately-parsed Uber export column -- see parseUberEatsOrderDetail,
//      src/parsers/index.js -- already saved to Supabase, just never read here). Measured
//      against all 832 live completed orders: 32 were flagged "Self-remit" under the old
//      formula; adding this one field resolves 30 of them to exactly (or within a cent of) $0 --
//      i.e. fully facilitator-covered, the label was a false positive, not a real jurisdictional
//      case. Only 2 orders remain nonzero after the fix, and both have `marketplace_facilitator_
//      tax` AND its adjustment at a flat $0 (no facilitator tax activity recorded at all for
//      those two orders) -- looks like a data-timing artifact on 2/832 orders, not evidence any
//      store is actually in a non-facilitator jurisdiction. All of this fleet's stores (OK/FL)
//      are themselves facilitator states; nothing here contradicts that.
// Verified against the one real order sample this session has (store 5985, order #F402F):
// sales_excl_tax 7.34, tax_on_sales 0.69, store 5985's real combined rate 0.09375 ->
// effective rate 0.69/7.34 = 0.09400..., delta from 0.09375 is 0.00025 (within a 0.002
// default tolerance) -- and splitTax = 0.69 + 0 + 0 + (-0.69) = 0, so this one real order
// checks out clean on both axes. That is NOT evidence every order will -- it's the one data
// point available; the point of this function is to run that same check at scale once more
// order-detail history exists.
// A discount/adjustment can legitimately change the sales base tax is computed on (the
// owner's own caveat) -- this function does NOT attempt to model that; it flags a mismatch
// for a human to investigate the real cause of, never asserts what that cause is.
export function checkOrderTax(order, combinedSalesTaxRate, { rateTolerance = 0.002, amountTolerance = 0.02 } = {}) {
  if (!order || combinedSalesTaxRate == null) return null;
  const sales = order.salesExclTax;
  const taxOnSales = order.taxOnSales;
  const hasSales = sales != null && sales > 0;
  const effectiveRate = hasSales && taxOnSales != null ? taxOnSales / sales : null;
  const expectedTax = hasSales ? sales * combinedSalesTaxRate : null;
  const taxDelta = (taxOnSales != null && expectedTax != null) ? taxOnSales - expectedTax : null;
  const rateMatches = effectiveRate != null ? Math.abs(effectiveRate - combinedSalesTaxRate) <= rateTolerance : null;
  const haveSplitTaxInputs = [taxOnSales, order.taxOnPriceAdjustments, order.taxOnOffersOnItems, order.marketplaceFacilitatorTax, order.marketplaceFacilitatorTaxAdjustment]
    .some(v => v != null);
  const splitTax = haveSplitTaxInputs
    ? (taxOnSales || 0) + (order.taxOnPriceAdjustments || 0) + (order.taxOnOffersOnItems || 0) + (order.marketplaceFacilitatorTax || 0) + (order.marketplaceFacilitatorTaxAdjustment || 0)
    : null;
  const fullyRemittedByFacilitator = splitTax != null ? Math.abs(splitTax) <= amountTolerance : null;
  return {
    orderId: order.orderId, loc: order.loc,
    salesExclTax: sales, taxOnSales, marketplaceFacilitatorTax: order.marketplaceFacilitatorTax,
    expectedRate: combinedSalesTaxRate, effectiveRate, taxDelta, rateMatches,
    splitTax, fullyRemittedByFacilitator,
  };
}

// ── Rate-mismatch attribution (owner request, 2026-12-03, Phase 7) ──────────────────────────
// Real measurement against the full November order-detail history (all stores, not just the
// one-store sample used while building the per-order check): 229/832 checkable orders had a
// rate mismatch, and 101 of those (44%) landed EXACTLY on the store's own State+County rate --
// the Municipal/city portion specifically missing -- confirmed by comparing each mismatched
// order's effective rate against that store's own State_Tax_Rate + County_Local_Rate columns
// (Organization Structure workbook), not a guess. Concentrated at Durant (5985, $55.55 net),
// Ardmore-Cooper (24471, $19.14), Purcell (11657, $14.69), scattered across every day of the
// month (not a one-time rate-change event). This decisively attributes that SPECIFIC pattern,
// wherever it holds, and otherwise says plainly that it doesn't explain the gap -- it never
// invents a cause for an order that doesn't fit. Full writeup:
// memory/finding-november-tax-reconciliation-2026-12-03.md.
//
// ⚠️ CORRECTED same day this shipped: "the Municipal/city portion specifically missing" is a
// measured PATTERN, not a confirmed error. All 873 real orders checked are deliveries (Dining
// Mode 100% "Delivery - Partner Using Uber App"), and Oklahoma/Florida both use destination-based
// sourcing for delivery -- the legally correct rate is the CUSTOMER'S delivery address, not the
// store's. A store delivering outside its own city limits would show exactly this clean
// State+County-only cluster as correct tax law, not a bug. Meridian has no delivery-address data
// to distinguish the two, and the owner confirmed Uber Eats Manager doesn't show it either -- this
// is currently unverifiable from anything either side has access to. The function's return value
// (type `'missing_municipal'`, kept as the internal/historical name) still means "effective rate
// lands on State+County," nothing more. See the memory file's "CORRECTED" section for the full
// reasoning and the (non-cheap) remaining paths.
//
// ADDENDUM 2026-12-04 (memory/finding-marketplace-facilitator-faq-2026-12-04.md): a much better-
// documented alternative to destination-sourcing surfaced from Uber Eats' own Marketplace
// Facilitator FAQ -- Uber remits state-administered tax directly but passes locally-administered
// tax (food/beverage, etc.) back to the merchant, a general-purpose policy that applies WITHIN a
// facilitator state, not a facilitator-vs-non-facilitator distinction. Oklahoma's state+county
// tax is jointly OTC-administered while many OK cities self-administer their own municipal tax --
// a plausible, better-fitting mechanism for the exact State+County-remitted/Municipal-passed-back
// pattern below than a per-order geocoding theory neither Meridian nor the owner can verify. Not
// claimed as fully certain (neither FAQ names Oklahoma's state/county/municipal split explicitly)
// -- this does not replace the honest uncertainty above, it adds a stronger candidate to it.
//
// `rateInfo` is the FULL per-store rate breakdown (loadStoreTaxRates()'s own row shape:
// {combinedSalesTaxRate, stateTaxRate, countyLocalRate, municipalRate, ...}), not just the bare
// combined number checkOrderTax takes -- the attribution needs the components, not just the
// total. Returns null when there isn't enough rate-breakdown data to attempt it (checkOrderTax
// already reports rateMatches itself; this only runs the attribution once that's already false).
export function classifyRateMismatch(order, rateInfo, { rateTolerance = 0.002 } = {}) {
  if (!order || !rateInfo || typeof rateInfo !== 'object') return null;
  const sales = order.salesExclTax, taxOnSales = order.taxOnSales;
  const { combinedSalesTaxRate, stateTaxRate, countyLocalRate } = rateInfo;
  if (!(sales > 0) || taxOnSales == null || combinedSalesTaxRate == null) return null;
  const effectiveRate = taxOnSales / sales;
  const amount = taxOnSales - sales * combinedSalesTaxRate;
  if (Math.abs(effectiveRate - combinedSalesTaxRate) <= rateTolerance) return { type: 'correct', amount: 0 };
  if (stateTaxRate != null) {
    const stateCounty = stateTaxRate + (countyLocalRate || 0);
    if (Math.abs(effectiveRate - stateCounty) <= rateTolerance) {
      return { type: 'missing_municipal', amount, appliedRate: stateCounty, expectedRate: combinedSalesTaxRate };
    }
  }
  // Doesn't land on the one pattern measured so far -- say so plainly rather than guessing a
  // second explanation; this is exactly the "orders defying this logic" case the owner asked
  // to have surfaced for a human to look at, not silently folded into "missing_municipal".
  return { type: 'unexplained', amount, appliedRate: effectiveRate, expectedRate: combinedSalesTaxRate };
}

// Batch version -- checks every order for one store against that store's known rate, and
// summarizes the two axes separately. taxRatesByLoc: {[loc]: combinedSalesTaxRate} (e.g. built
// from loadStoreTaxRates()'s rows, keyed by loc). Orders for a store with no known rate yet are
// skipped (reported in `noRateCount`), not defaulted to some guessed rate.
//
// A value in taxRatesByLoc can ALSO be the full rate-breakdown object (loadStoreTaxRates()'s own
// row shape) instead of a bare number -- when it is, every mismatched order additionally gets a
// `diagnosis` (see classifyRateMismatch above), and the two new summary counts below are real.
// A bare number still works exactly as before (no diagnosis, both new counts stay 0) -- this is
// a purely additive change, kept for every existing caller that only has the combined rate.
//
// `rateMismatchCount` IS a real finding -- the wrong rate was applied, full stop.
// `splitTaxNonZeroCount` is deliberately NOT named "...MismatchCount": per Uber's own FAQ, a
// nonzero split tax is the expected, correct outcome in a non-facilitator jurisdiction for
// that tax ("all tax collected is being passed back from Uber to you to be remitted") -- it
// means the owner needs to remit that amount themselves, not that anything is wrong. Surfaced
// as a count to review, not a count of errors.
//
// Only `order_status === 'Completed'` orders are checked (Uber's own enum, confirmed by their
// merchant-help glossary: Completed/Canceled/Refund/Unfulfilled) -- a Canceled/Unfulfilled
// order's sales/tax figures don't represent a real completed sale, and a Refund's sales_excl_tax
// is typically negative (a credit), neither of which this check's rate math is meaningful
// against. Skipped orders are counted in `notCompletedCount`, not silently dropped from the
// totals. An order with no order_status field at all (e.g. an older/synthetic row) is treated
// as checkable, not skipped -- the field didn't exist before this real data arrived.
export function checkOrdersTax(orderDetailRows, taxRatesByLoc, opts) {
  const results = [];
  let noRateCount = 0, notCompletedCount = 0;
  for (const order of (orderDetailRows || [])) {
    if (order.orderStatus != null && order.orderStatus !== 'Completed') { notCompletedCount++; continue; }
    const rateInfo = taxRatesByLoc?.[String(order.loc)];
    const combined = typeof rateInfo === 'number' ? rateInfo : rateInfo?.combinedSalesTaxRate;
    if (combined == null) { noRateCount++; continue; }
    const r = checkOrderTax(order, combined, opts);
    if (r) {
      r.diagnosis = r.rateMatches === false ? classifyRateMismatch(order, typeof rateInfo === 'object' ? rateInfo : null, opts) : null;
      results.push(r);
    }
  }
  return {
    results,
    checkedCount: results.length,
    noRateCount, notCompletedCount,
    rateMismatchCount: results.filter(r => r.rateMatches === false).length,
    splitTaxNonZeroCount: results.filter(r => r.fullyRemittedByFacilitator === false).length,
    missingMunicipalCount: results.filter(r => r.diagnosis?.type === 'missing_municipal').length,
    unexplainedMismatchCount: results.filter(r => r.diagnosis?.type === 'unexplained').length,
  };
}

// ── QSRSoft-side cross-check (owner request, 2026-12-03, Phase 6) ──────────────────────────
// Everything above checks Uber's OWN numbers for internal self-consistency. This is the second,
// independent check: does what QSRSoft -- the actual POS -- recorded for the same orders agree
// with what Uber Eats itself reported? Two real QSRSoft exports were measured (store 5985,
// November 2026, src/parsers/index.js's parseTaxDetails/parseDeliveryTransactions):
//   - Tax Details (monthly rollup): the plain "Delivery UberEats Tax" column reconciled closely
//     ($345.78, matching both Uber's own order-level total and Transactions below almost
//     exactly) -- an earlier draft of this file mis-transposed that column with its neighbor,
//     "Delivery UberEats 1-AD Tax" ($1185.50 that same month), and wrongly called the plain
//     column unreliable; corrected 2026-12-03. Still monthly grain only, so stored
//     (qsr_tax_details_monthly) but not read here -- Transactions gives the same real number at
//     daily grain.
//   - Transactions (raw per-transaction, Vendor-tagged, aggregated to daily totals at parse
//     time): reconciled within a few percent for that same store/month ($345.78 vs. ~$335-346,
//     depending on whether canceled/refunded orders are included on Uber's side). This is the
//     real day-level cross-check source, used below.
//
// The vendor-name match below is EXACT ('UberEats', never a prefix/substring match against
// 'UberEats-1AD') by design, not an oversight: QSRSoft's Transactions export separately tags a
// '<Vendor>-1AD' variant (channel 'GMA Delivery') for orders placed through the MERCHANT's own
// channel but delivered via Uber's courier network ("Uber Direct"/white-label dispatch) --
// those orders were never placed on the Uber Eats platform at all, so they never appear in
// Uber's own order-detail export. Matching the plain vendor name only is what made the
// measurement above reconcile; summing in the '-1AD' variant would silently inflate the QSRSoft
// side with orders Uber never saw. This also answers Phase 1/2's open "does Uber's own export
// cover 3PO only, or 3PO+1AD combined?" question: 3PO only.
export function uberEatsDailyTotalsFromOrderDetail(orderDetailRows, loc) {
  const byDate = new Map();
  for (const r of (orderDetailRows || [])) {
    if (String(r.loc) !== String(loc)) continue;
    if (r.orderStatus != null && r.orderStatus !== 'Completed') continue;
    if (!r.orderDate) continue;
    const d = r.orderDate instanceof Date ? r.orderDate : new Date(r.orderDate);
    if (isNaN(d)) continue;
    const dateStr = d.toISOString().slice(0, 10);
    let acc = byDate.get(dateStr);
    if (!acc) { acc = { date: dateStr, salesExclTax: 0, taxOnSales: 0, orderCount: 0 }; byDate.set(dateStr, acc); }
    acc.salesExclTax += r.salesExclTax || 0;
    acc.taxOnSales += r.taxOnSales || 0;
    acc.orderCount += 1;
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

// ── DoorDash per-order tax check (task spawned 2026-12-04, DoorDash sibling to the Uber Eats
// Phase 2-3/7 work above) ───────────────────────────────────────────────────────────────────
// Deliberately NOT a thin reuse of checkOrderTax/classifyRateMismatch -- measured why not before
// writing this. Uber's tax_on_sales is a single gross-tax-collected figure, and its splitTax
// formula reconstructs the self-remit amount by summing 5 separate legs (tax on sales +
// adjustments + offers + 2 facilitator-tax columns). DoorDash's real export is structured
// differently and more directly: `Subtotal tax passed to merchant` IS the self-remit amount
// already (no legs to sum), and `Subtotal tax remitted by DoorDash to tax authorities` is the
// facilitator amount DIRECTLY -- summing the two gives the real gross tax collected. Naively
// feeding a DoorDash row into checkOrderTax would have used its taxOnSales-shaped field as if it
// were already the gross tax (it isn't -- DoorDash has no single "tax on sales" column at all)
// and would have mis-derived "fully remitted" from fields that don't exist on a DoorDash row.
//
// ⚠️ Real finding that corrects this project's own premise for building this (see
// supabase/schema-doordash-manual.sql's header comment for the measurement): `Tax sourcing
// method` is 'N/A' for every real Order transaction in the one real export measured so far
// (30,966/30,966), and `Delivery state code`/`city`/`zip` are 'N/A' on literally all 32,120 data
// rows -- this export does NOT let Meridian compute a real destination-sourcing comparison the
// way the task hoped. classifyDoorDashRateMismatch below still checks the same State+County
// pattern Uber's classifyRateMismatch does (that pattern is a property of OK/FL tax law, not of
// which platform delivered the order), but makes no stronger claim than Uber's version did.
//
// Taxable base: `Subtotal for tax` (the real post-discount base), NOT plain `Subtotal` -- proven
// against this store fleet's real November data: averaging -remitted/subtotalForTax across each
// store's full month landed within half a tenth of a percentage point of that store's own
// store_tax_rates.combined_sales_tax_rate for all 25 stores (deltas 0.0001-0.0101, median
// ~0.001), using plain Subtotal as the base does not reconcile nearly as cleanly.
//
// Result shape is deliberately IDENTICAL to checkOrderTax's (orderId/loc/salesExclTax/
// taxOnSales/expectedRate/effectiveRate/taxDelta/rateMatches/splitTax/fullyRemittedByFacilitator/
// diagnosis) so src/views/delivery-reconciliation-panel.js's existing OrdersTable/DiagnosisPill
// components render a DoorDash result row exactly like an Uber one, with no new table component
// needed -- "ONE reconciliation view," not a second silo, per the owner's own framing. Only the
// MEANING behind splitTax/fullyRemittedByFacilitator differs (see above); the shape matches on
// purpose, the math underneath does not get forced to match.
export function checkDoorDashOrderTax(txn, combinedSalesTaxRate, { rateTolerance = 0.002, amountTolerance = 0.02 } = {}) {
  if (!txn || combinedSalesTaxRate == null) return null;
  const base = txn.subtotalForTax;
  const hasBase = base != null && base > 0;
  const selfRemit = txn.subtotalTaxPassedToMerchant; // DoorDash's own direct self-remit split -- no legs to reconstruct, unlike Uber's splitTax.
  const facilitatorAmt = txn.subtotalTaxRemittedByDoordash; // negative when DoorDash withheld+remitted it.
  const haveTaxInputs = selfRemit != null || facilitatorAmt != null;
  const taxCollected = haveTaxInputs ? Math.abs(selfRemit || 0) + Math.abs(facilitatorAmt || 0) : null;
  const effectiveRate = hasBase && taxCollected != null ? taxCollected / base : null;
  const expectedTax = hasBase ? base * combinedSalesTaxRate : null;
  const taxDelta = (taxCollected != null && expectedTax != null) ? taxCollected - expectedTax : null;
  const rateMatches = effectiveRate != null ? Math.abs(effectiveRate - combinedSalesTaxRate) <= rateTolerance : null;
  // "splitTax"/"fullyRemittedByFacilitator" named to match checkOrderTax's shape (see header
  // comment) -- here splitTax IS simply the self-remit column itself, no formula to reconstruct.
  const splitTax = selfRemit != null ? selfRemit : null;
  const fullyRemittedByFacilitator = splitTax != null ? Math.abs(splitTax) <= amountTolerance : null;
  return {
    orderId: txn.doordashTransactionId, loc: txn.loc,
    salesExclTax: base, taxOnSales: taxCollected,
    expectedRate: combinedSalesTaxRate, effectiveRate, taxDelta, rateMatches,
    splitTax, fullyRemittedByFacilitator,
  };
}

// Same State+County-only pattern check as classifyRateMismatch, same honest caveat -- see that
// function's own header comment for the full reasoning, which applies here unchanged (OK/FL's
// destination-based delivery tax sourcing is a property of state law, not of which delivery
// platform carried the order). Kept as a separate function (not a shared helper) because its
// inputs are DoorDash's own field names, not Uber's -- see checkDoorDashOrderTax's header
// comment on why the two orders' shapes don't force-fit a shared implementation.
// Risk-tiering note (not a behavior change): stores 34222 (Harrah) and 33704 (Tecumseh) are
// owner-verified to have real cross-county delivery exposure (county-convergence geography,
// not cross-state/base-proximity/tribal land) -- memory/finding-doordash-destination-sourcing-
// 2026-12-04.md. A future real destination-sourcing 'unexplained' mismatch at those two
// specifically would not be surprising.
export function classifyDoorDashRateMismatch(txn, rateInfo, { rateTolerance = 0.002 } = {}) {
  if (!txn || !rateInfo || typeof rateInfo !== 'object') return null;
  const base = txn.subtotalForTax;
  const taxCollected = Math.abs(txn.subtotalTaxPassedToMerchant || 0) + Math.abs(txn.subtotalTaxRemittedByDoordash || 0);
  const { combinedSalesTaxRate, stateTaxRate, countyLocalRate } = rateInfo;
  if (!(base > 0) || combinedSalesTaxRate == null) return null;
  const effectiveRate = taxCollected / base;
  const amount = taxCollected - base * combinedSalesTaxRate;
  if (Math.abs(effectiveRate - combinedSalesTaxRate) <= rateTolerance) return { type: 'correct', amount: 0 };
  if (stateTaxRate != null) {
    const stateCounty = stateTaxRate + (countyLocalRate || 0);
    if (Math.abs(effectiveRate - stateCounty) <= rateTolerance) {
      return { type: 'missing_municipal', amount, appliedRate: stateCounty, expectedRate: combinedSalesTaxRate };
    }
  }
  return { type: 'unexplained', amount, appliedRate: effectiveRate, expectedRate: combinedSalesTaxRate };
}

// Batch version -- same shape/semantics as checkOrdersTax (see that function's own header
// comment for the summary-field naming rationale, which carries over unchanged). Only
// `transactionType === 'Order'` rows are checkable at all (Error Charge/Adjustment rows have a
// $0 taxable base by construction -- not a tax question); only `finalOrderStatus === 'Delivered'`
// orders are checked for rate (DoorDash's own real status enum, measured 2026-12-04: 'Delivered'
// plus 10 distinct 'Cancelled ...' reasons -- a cancelled order's figures don't represent a
// completed, taxable sale). Both skip categories are counted, never silently dropped.
export function checkDoorDashOrdersTax(transactionRows, taxRatesByLoc, opts) {
  const results = [];
  let noRateCount = 0, notDeliveredCount = 0, zeroBaseCount = 0;
  for (const txn of (transactionRows || [])) {
    if (txn.transactionType != null && txn.transactionType !== 'Order') continue; // Error Charge/Adjustment -- not a sale, not counted in any tile
    if (txn.finalOrderStatus != null && txn.finalOrderStatus !== 'Delivered') { notDeliveredCount++; continue; }
    const rateInfo = taxRatesByLoc?.[String(txn.loc)];
    const combined = typeof rateInfo === 'number' ? rateInfo : rateInfo?.combinedSalesTaxRate;
    if (combined == null) { noRateCount++; continue; }
    if (!(txn.subtotalForTax > 0)) { zeroBaseCount++; continue; } // e.g. a 100%-discounted order -- no meaningful rate to check
    const r = checkDoorDashOrderTax(txn, combined, opts);
    if (r) {
      r.diagnosis = r.rateMatches === false ? classifyDoorDashRateMismatch(txn, typeof rateInfo === 'object' ? rateInfo : null, opts) : null;
      results.push(r);
    }
  }
  return {
    results,
    checkedCount: results.length,
    noRateCount, notDeliveredCount, zeroBaseCount,
    rateMismatchCount: results.filter(r => r.rateMatches === false).length,
    splitTaxNonZeroCount: results.filter(r => r.fullyRemittedByFacilitator === false).length,
    missingMunicipalCount: results.filter(r => r.diagnosis?.type === 'missing_municipal').length,
    unexplainedMismatchCount: results.filter(r => r.diagnosis?.type === 'unexplained').length,
  };
}

// ── DoorDash payout-period date-range derivation ────────────────────────────────────────────
// Reuses payoutPeriodDateRange() ABOVE completely unchanged -- it only ever reads loc/
// payoutReferenceId/orderDate, and parseDoorDashDetailedTransactions names those three fields
// identically on purpose (see that function's own header comment) specifically so this reuse is
// real, not coincidental. Only the two field-name-touching wrapper functions need a DoorDash
// version, because they read salesExclTax/totalPayout from the SUMMARY row, and
// parseDoorDashPayoutSummary carries both DoorDash's real names (subtotal/netTotal) and these
// aliases, so this, too, is deliberate, not a schema mismatch worked around.
//
// DoorDash's own Payout Summary groups by (loc, payoutId) into up to 3 CHANNEL rows (confirmed
// 2026-12-04: 'Marketplace' real-order rows, plus 'Storefront'/misc-rebate rows with their own,
// much smaller figures) -- only the 'Marketplace' channel's rows represent real delivery-order
// volume comparable to a derived Transactions date range, so period-matching filters to that
// channel; the other channel(s)' dollars are real but aren't a "payout period" in the sense this
// table is about.
export function doordashPayoutPeriodDateRangesForStore(payoutSummaryRows, transactionRows, loc) {
  const periods = (payoutSummaryRows || []).filter(r => String(r.loc) === String(loc) && r.channel === 'Marketplace');
  const out = [];
  for (const period of periods) {
    const range = payoutPeriodDateRange(transactionRows, loc, period.payoutReferenceId);
    if (range) out.push({ payoutReferenceId: period.payoutReferenceId, payoutDate: period.payoutDate, salesExclTax: period.salesExclTax, totalPayout: period.totalPayout, ...range });
  }
  return out;
}

export function buildDoorDashPeriodRows(payoutSummaryRows, transactionRows, locs) {
  const out = [];
  for (const loc of (locs || [])) {
    const matched = doordashPayoutPeriodDateRangesForStore(payoutSummaryRows, transactionRows, loc);
    const matchedIds = new Set(matched.map(m => m.payoutReferenceId));
    out.push(...matched.map(m => ({ ...m, loc, matched: true })));
    out.push(...(payoutSummaryRows || []).filter(p => String(p.loc) === String(loc) && p.channel === 'Marketplace' && !matchedIds.has(p.payoutReferenceId))
      .map(p => ({ loc, payoutReferenceId: p.payoutReferenceId, payoutDate: p.payoutDate, salesExclTax: p.salesExclTax, totalPayout: p.totalPayout, orderCount: null, matched: false })));
  }
  return out.sort((a, b) => (b.payoutDate?.getTime?.() || 0) - (a.payoutDate?.getTime?.() || 0));
}

// Same purpose as locsMissingTaxRate, DoorDash-side -- only real Order rows count (an
// Error Charge/Adjustment-only store with no actual orders yet shouldn't show a false gap).
export function doordashLocsMissingTaxRate(transactionRows, taxRatesByLoc) {
  const haveOrders = new Set((transactionRows || []).filter(r => r.transactionType === 'Order').map(r => String(r.loc)));
  return [...haveOrders].filter(l => (taxRatesByLoc || {})[l] == null);
}

export function compareQsrTransactionsVsUberEatsDaily(transactionsDailyRows, orderDetailRows, loc) {
  const qsrByDate = new Map();
  for (const r of (transactionsDailyRows || [])) {
    if (String(r.loc) !== String(loc) || r.vendor !== 'UberEats') continue; // exact match, see header comment
    let acc = qsrByDate.get(r.date);
    if (!acc) { acc = { date: r.date, netDeliverySales: 0, tax: 0, txnCount: 0 }; qsrByDate.set(r.date, acc); }
    acc.netDeliverySales += r.netDeliverySales || 0;
    acc.tax += r.tax || 0;
    acc.txnCount += r.txnCount || 0;
  }
  const uberByDate = new Map(uberEatsDailyTotalsFromOrderDetail(orderDetailRows, loc).map(d => [d.date, d]));
  const allDates = new Set([...qsrByDate.keys(), ...uberByDate.keys()]);
  const out = [];
  for (const date of allDates) {
    const qsr = qsrByDate.get(date);
    const uber = uberByDate.get(date);
    out.push({
      loc, date,
      qsrTax: qsr ? qsr.tax : null, qsrSales: qsr ? qsr.netDeliverySales : null, qsrTxnCount: qsr ? qsr.txnCount : null,
      uberTax: uber ? uber.taxOnSales : null, uberSales: uber ? uber.salesExclTax : null, uberOrderCount: uber ? uber.orderCount : null,
      taxDelta: (qsr && uber) ? qsr.tax - uber.taxOnSales : null,
      salesDelta: (qsr && uber) ? qsr.netDeliverySales - uber.salesExclTax : null,
    });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// ── DoorDash-side daily totals + QSRSoft cross-check (task spawned 2026-12-04, root-caused the
// same day) ──────────────────────────────────────────────────────────────────────────────────
// The prior finding (memory/finding-doordash-reconciliation-2026-12-04.md, "Deliberately
// deferred") left this unbuilt after a one-store/one-day spot check (store 20475, Nov 1) found
// QSRSoft's net_delivery_sales ~12% below DoorDash's own numbers -- flagged as an unresolved
// gap, NOT shipped on top of. Root-caused 2026-12-04 against real Supabase data: 16 real stores,
// the full real November history, same-day vs. ±1-day-shifted alignment, two candidate DoorDash
// bases (plain `Subtotal` vs. post-discount `Subtotal for tax`).
//
// RESULT: this is a NET-vs-GROSS definitional difference, NOT a day-boundary bug.
//   - Same-day alignment against plain `subtotal` (gross, pre-discount): mean abs daily diff
//     7.7%, one-directional (QSRSoft running ~4-6% below DoorDash in aggregate) -- this
//     reproduces the original spot-check's "~12%" almost exactly for the specific store/day it
//     used, which happened to be a day with an above-average discount rate for that store.
//   - Same-day alignment against `subtotalForTax` (DoorDash's real post-discount taxable base --
//     the SAME field checkDoorDashOrderTax already uses as the correct taxable base, see that
//     function's own header comment): mean abs daily diff drops to 3.8%, 84% of store-days
//     within 5%, and the per-store monthly aggregate reconciles within 0.5-4.8% for all 16 real
//     stores measured -- no store is a true outlier (unlike Finding 2's store 20475 for Uber
//     Eats). QSRSoft's "Net Delivery Sales" tracks DoorDash's post-discount base, not its
//     pre-discount gross -- the same lesson the per-order tax check already learned the hard way
//     for the TAXABLE base (see checkDoorDashOrderTax's own header comment).
//   - The day-boundary hypothesis (CLAUDE.md's "4am business day" standing trap, this task's own
//     leading hypothesis) is DECISIVELY RULED OUT, not just unconfirmed: shifting DoorDash's own
//     `timestamp_local_date` by ±1 day against QSRSoft's `date` makes the fit roughly 15x WORSE
//     (mean abs diff jumps to 56-59%) at every one of the 16 stores checked. Same-day, no shift, is
//   correct -- DoorDash's own local-date field already reflects the real calendar day the order
//   happened on, and QSRSoft's Transactions export `Date` column buckets the same way.
// Full measurement (the actual per-store/per-alignment numbers, not just the summary above):
// memory/finding-doordash-qsr-daily-crosscheck-2026-12-04.md.
//
// Shape deliberately mirrors uberEatsDailyTotalsFromOrderDetail -- {date,salesExclTax,
// taxOnSales,orderCount} -- so compareQsrTransactionsVsDoorDashDaily below can be a straight
// DoorDash-shaped copy of compareQsrTransactionsVsUberEatsDaily, not a re-derivation. Only
// 'Order' transactions, only 'Delivered' ones -- same scope checkDoorDashOrdersTax already uses
// (an Error Charge/Adjustment/Cancelled row isn't a completed sale).
export function doordashDailyTotalsFromTransactions(transactionRows, loc) {
  const byDate = new Map();
  for (const r of (transactionRows || [])) {
    if (String(r.loc) !== String(loc)) continue;
    if (r.transactionType != null && r.transactionType !== 'Order') continue;
    if (r.finalOrderStatus != null && r.finalOrderStatus !== 'Delivered') continue;
    if (!r.orderDate) continue;
    const d = r.orderDate instanceof Date ? r.orderDate : new Date(r.orderDate);
    if (isNaN(d)) continue;
    const dateStr = d.toISOString().slice(0, 10);
    let acc = byDate.get(dateStr);
    if (!acc) { acc = { date: dateStr, salesExclTax: 0, taxOnSales: 0, orderCount: 0 }; byDate.set(dateStr, acc); }
    // `subtotalForTax` -- the post-discount base, NOT `subtotal` -- see this block's own header
    // comment for the measurement that settled this; using plain `subtotal` here would reproduce
    // the original "~12% gap" false alarm.
    acc.salesExclTax += r.subtotalForTax || 0;
    acc.taxOnSales += Math.abs(r.subtotalTaxPassedToMerchant || 0) + Math.abs(r.subtotalTaxRemittedByDoordash || 0);
    acc.orderCount += 1;
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

// Straight DoorDash-shaped copy of compareQsrTransactionsVsUberEatsDaily -- same vendor-exact-
// match convention (QSRSoft's Transactions export tags a separate 'DOORDASH-1AD'/'GMA Delivery'
// variant for merchant-channel orders delivered via DoorDash's courier network, which never
// appear in DoorDash's own Detailed Transactions export -- matching only the plain 'DoorDash'
// vendor name is what makes this reconcile, exactly the same reasoning as the Uber Eats sibling's
// own header comment).
export function compareQsrTransactionsVsDoorDashDaily(transactionsDailyRows, transactionRows, loc) {
  const qsrByDate = new Map();
  for (const r of (transactionsDailyRows || [])) {
    if (String(r.loc) !== String(loc) || r.vendor !== 'DoorDash') continue; // exact match, see header comment
    let acc = qsrByDate.get(r.date);
    if (!acc) { acc = { date: r.date, netDeliverySales: 0, tax: 0, txnCount: 0 }; qsrByDate.set(r.date, acc); }
    acc.netDeliverySales += r.netDeliverySales || 0;
    acc.tax += r.tax || 0;
    acc.txnCount += r.txnCount || 0;
  }
  const ddByDate = new Map(doordashDailyTotalsFromTransactions(transactionRows, loc).map(d => [d.date, d]));
  const allDates = new Set([...qsrByDate.keys(), ...ddByDate.keys()]);
  const out = [];
  for (const date of allDates) {
    const qsr = qsrByDate.get(date);
    const dd = ddByDate.get(date);
    out.push({
      loc, date,
      qsrTax: qsr ? qsr.tax : null, qsrSales: qsr ? qsr.netDeliverySales : null, qsrTxnCount: qsr ? qsr.txnCount : null,
      ddTax: dd ? dd.taxOnSales : null, ddSales: dd ? dd.salesExclTax : null, ddOrderCount: dd ? dd.orderCount : null,
      taxDelta: (qsr && dd) ? qsr.tax - dd.taxOnSales : null,
      salesDelta: (qsr && dd) ? qsr.netDeliverySales - dd.salesExclTax : null,
    });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// ── Facilitator-Remittance Isolation (owner request 2026-12-04) ────────────────────────────
// "How much tax [the platform] has already remitted to tax authorities on the restaurant's
// behalf (as marketplace facilitator), and how much the store itself still has left to remit on
// its own sales tax return" -- per store, per period. Monthly is the natural grain (matches how
// sales-tax filing periods actually work), but the period key is derived generically so a future
// weekly/quarterly grain would only need a second small key function, not a rewrite of either
// summarizer below. Independent of the QSRSoft cross-check above -- this only reads each
// platform's own already-parsed order data.
//
// Deliberately TWO summarizers, not one shared function forced across both shapes -- same
// judgment checkDoorDashOrderTax's own header comment already made for the per-order check:
// Uber's splitTax is a RECONSTRUCTED 5-leg sum (no single "amount passed back" column exists on
// an Uber row), while DoorDash's `subtotalTaxPassedToMerchant` is that same concept read
// directly off one real column. Forcing a shared implementation would mean one side either
// fakes columns that don't exist or silently skips the reconstruction the other side needs.
// What IS genuinely shared: the period-key derivation (periodKeyOf) and the per-(loc,period)
// accumulation logic (_bumpFacilitatorRemittance) -- both summarizers feed the same small helper
// once they've each computed their own facilitatorAmt/selfRemitAmt per order.
export function periodKeyOf(date) {
  if (date == null) return null;
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d)) return null;
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

// Shared accumulation for both summarizers. `selfRemitAmt` is the SIGNED per-order amount still
// left for the store to remit -- a negative value means the facilitator remitted MORE than it
// collected on that one order (a real, distinct state the owner's own framing called out as
// "worth surfacing distinctly, not silently netted to zero"). Split into two buckets so a
// store's real selfRemitRemaining total is never quietly reduced by an unrelated over-remit on a
// different order in the same period -- `overRemitted` is always a magnitude (>=0),
// `selfRemitRemaining` is the real amount still owed (also always >=0 once split this way).
// `facilitatorAmt` has no such sign ambiguity (it's the gross amount the facilitator itself
// remitted) and is summed straight through.
function _bumpFacilitatorRemittance(map, loc, period, facilitatorAmt, selfRemitAmt) {
  const key = loc + '|' + period;
  let acc = map.get(key);
  if (!acc) { acc = { loc, period, facilitatorRemitted: 0, selfRemitRemaining: 0, overRemitted: 0, orderCount: 0 }; map.set(key, acc); }
  acc.facilitatorRemitted += facilitatorAmt || 0;
  if (selfRemitAmt > 0) acc.selfRemitRemaining += selfRemitAmt;
  else if (selfRemitAmt < 0) acc.overRemitted += -selfRemitAmt;
  acc.orderCount += 1;
}

// Uber Eats side -- reuses checkOrderTax's own splitTax reconstruction (identical 5-leg formula,
// identical scope: only Completed orders with a known store rate) rather than re-deriving it.
// For one order, facilitatorRemitted = taxOnSales - splitTax -- the gross tax collected minus
// whatever's left for the merchant to remit themselves; this already accounts for a negative
// splitTax correctly (the subtraction naturally pushes facilitatorRemitted above taxOnSales when
// the facilitator over-remitted on that order), no special case needed on that side.
export function summarizeUberEatsFacilitatorRemittance(orderDetailRows, taxRatesByLoc, opts) {
  const map = new Map();
  let noRateCount = 0, notCompletedCount = 0;
  for (const order of (orderDetailRows || [])) {
    if (order.orderStatus != null && order.orderStatus !== 'Completed') { notCompletedCount++; continue; }
    const rateInfo = taxRatesByLoc?.[String(order.loc)];
    const combined = typeof rateInfo === 'number' ? rateInfo : rateInfo?.combinedSalesTaxRate;
    if (combined == null) { noRateCount++; continue; }
    const r = checkOrderTax(order, combined, opts);
    if (!r || r.taxOnSales == null || r.splitTax == null) continue;
    const period = periodKeyOf(order.orderDate);
    if (!period) continue;
    _bumpFacilitatorRemittance(map, String(order.loc), period, r.taxOnSales - r.splitTax, r.splitTax);
  }
  return { rows: [...map.values()], noRateCount, notCompletedCount };
}

// DoorDash side -- both legs read DIRECTLY off real columns, no reconstruction (same reasoning
// as checkDoorDashOrderTax's own header comment): facilitatorRemitted is
// abs(subtotalTaxRemittedByDoordash) (negative on the real column when DoorDash withheld+
// remitted it), selfRemitRemaining's signed input is subtotalTaxPassedToMerchant directly.
// CORRECTED 2026-12-04 (memory/finding-marketplace-facilitator-faq-2026-12-04.md): an earlier
// version of this comment claimed "$0.00 except one real ~$0.52 shortfall at store 3708" -- that
// exception is WRONG. Re-verified directly against live data, district-wide: `subtotalTaxPassed
// ToMerchant` is $0 across ALL 25 real stores for the full November export, zero exceptions, no
// conflation. The real $0.52 figure at store 3708 (transaction 19256350629) is a SEPARATE,
// unrelated finding -- a rate-mismatch/under-collection case (DoorDash correctly remitted 100%
// of the $3.11 it actually collected; it collected less than the store's real rate implies it
// should have). Per DoorDash's own Marketplace Facilitator FAQ, this merchant's POS integration
// is simply not on DoorDash's "split tax" list (the May-2026-rollout "select POS integrations"
// cohort) -- DoorDash remits 100% of applicable tax directly for every store in this district,
// full stop. Not a geography or per-store question. Same scope as checkDoorDashOrdersTax: only
// real 'Order' transactions, only 'Delivered' ones count
// as a completed sale.
export function summarizeDoorDashFacilitatorRemittance(transactionRows) {
  const map = new Map();
  let notDeliveredCount = 0;
  for (const txn of (transactionRows || [])) {
    if (txn.transactionType != null && txn.transactionType !== 'Order') continue;
    if (txn.finalOrderStatus != null && txn.finalOrderStatus !== 'Delivered') { notDeliveredCount++; continue; }
    const period = periodKeyOf(txn.orderDate);
    if (!period) continue;
    const facilitatorAmt = Math.abs(txn.subtotalTaxRemittedByDoordash || 0);
    const selfRemitAmt = txn.subtotalTaxPassedToMerchant || 0;
    _bumpFacilitatorRemittance(map, String(txn.loc), period, facilitatorAmt, selfRemitAmt);
  }
  return { rows: [...map.values()], notDeliveredCount };
}
