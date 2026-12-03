# November Uber Eats tax reconciliation — findings (2026-12-03)

Owner asked, once a full November's worth of Uber Eats + QSRSoft data was in hand: "analyze the
tax issue and report back what you can deduce is happening, if anything." Ran the REAL shipped
engine/parser code (`src/engine/delivery-reconciliation.js`, `src/parsers/index.js` — not a
reimplementation) directly against the real November files across the whole district (27 stores),
not just the one-store sample used while building the Phase 2-3/6 engine. Two distinct, real,
separately-caused problems surfaced.

## Finding 1: Uber Eats is applying the wrong tax rate on a real share of orders

Across 832 checkable November orders (`checkOrdersTax`, all stores): **229 (27.5%) had a rate
mismatch** — net **$130.90 under-collected** for the month ($146.95 undercharged vs. $16.05
overcharged).

**101 of those 229 (44%) decisively attribute to one pattern**: the order's effective rate
(`tax_on_sales / sales_excl_tax`) matches the store's own **State + County** rate *exactly* —
the **Municipal/city portion is missing**. Confirmed against the owner's own Organization
Structure tax-rate breakdowns (`State_Tax_Rate`/`County_Local_Rate`/`Municipal_Rate` columns),
not inferred:

| Store | Combined (expected) | State+County | Observed low cluster | Net $ |
|---|---|---|---|---|
| Durant (5985) | 9.375% | 4.5%+0.5% = 5.000% | 4.95–6.53% (tight, mean ~5.01%) | **-$55.55** |
| Ardmore-Cooper (24471) | 9.125% | 4.5%+0.875% = 5.375% | 5.337–5.449% (very tight, mean 5.376%) | -$19.14 |
| Purcell (11657) | 10.000% | 4.5%+0.5% = 5.000% | 4.11–5.26% (mean ~4.78%) | -$14.69 |
| Elgin (33222) | 8.875% | 4.5%+0.375% = 4.875% | ~4.88–4.92% | -$8.37 |
| Chickasha (5183), Duncan (29760), Ardmore-Broadway (3708), others | — | — | same pattern, smaller $ | -$1 to -$6 each |

The affected-order clusters have very low variance (stddev 0.03–0.4 percentage points — a near-
fixed rate, not a continuous item-mix blend) and are scattered across **every day of November**
for each affected store (no mid-month cutover date), ruling out "a rate change mid-month" as the
explanation and pointing at a per-order or per-jurisdiction-lookup issue on Uber Eats' side.

**Harrah (34222) does NOT fit this pattern** — its mismatches split bimodally into a ~6% cluster
(below the 8.5% expected) and a ~10% cluster (ABOVE expected), neither of which matches its own
State+County figure (4.5%, since Harrah has no separate county rate in the reference data). This
is the clearest real example of an "unexplained" order that must stay flagged for a human, not be
folded into the missing-municipal explanation it doesn't actually fit.

**This is Uber Eats' own tax calculation, not a Meridian or QSRSoft problem** — worth raising with
Uber Eats merchant support directly, store by store, for the affected locations.

### Leading theory for *why*: a per-order jurisdiction/address lookup, not a static store misconfiguration

Owner-supplied external research (a Gemini query on Uber Eats' marketplace-facilitator tax
mechanics for OK/FL, 2026-12-03) adds a plausible mechanism that fits the measured pattern better
than anything considered while building the engine. **Flagged here as a hypothesis from an
external AI research tool, not a Meridian measurement or a primary-sourced fact** — the specific
effective dates it cited (Oklahoma marketplace-facilitator Nov 1, 2019; Florida Oct 1, 2023) have
not been independently verified against a primary source, and neither has its description of
Uber's internal tax-engine mechanics. Two things it did confirm that matter and ARE consistent
with established tax law: both Oklahoma and Florida are marketplace-facilitator states for Uber
Eats (Uber itself is responsible for calculating, collecting, and remitting), and **prepared
restaurant food is fully taxable in both states — no reduced-rate grocery/food-ingredient
exemption applies to QSR menu items.** That closes off the one more benign alternative
explanation this finding hadn't fully ruled out: the low-rate orders are not a legitimate reduced
tax category, they are a real miscalculation.

**The mechanism it suggests:** rather than a static misconfigured rate sitting in Uber's merchant
dashboard for a store (which would hit *every* order at that store, every time), a per-order
address/jurisdiction lookup that occasionally resolves to the wrong tax profile would explain
something the dollar-pattern above doesn't on its own — **why only ~27-29% of a given store's
orders are affected, not all of them.** A one-time dashboard misconfiguration doesn't naturally
produce a stable minority-of-orders split; an occasional per-order geocoding/jurisdiction-
resolution failure does. This is the better-fitting hypothesis of the two, but it remains
unverified — Meridian has no visibility into Uber's internal tax engine, only the outcome.

**A structural note this sharpens:** the "missing municipal" diagnosis is inherently
**Oklahoma-shaped**. Oklahoma's combined rate is State + County + a distinct Municipal layer, so
"the Municipal layer went missing" is a specific, nameable failure. Florida's combined rate is
just State + County surtax — there is no separate Municipal layer to drop. If the same underlying
jurisdiction-lookup issue exists on the Florida side, it would NOT show up as "missing municipal"
the same way; it would need its own pattern check. Only one tiny Florida mismatch surfaced in this
November sample ($0.12, Bonifay/10034) — nowhere near enough real data to say anything about
Florida yet.

**Recommended owner action (from the same research, and independently sensible):** verify each
affected store's address and tax-jurisdiction profile directly in the Uber Eats merchant
dashboard — if the per-order lookup theory is right, the store's configured address/jurisdiction
mapping is the first place to check. Separately, confirm with your CPA/tax advisor that
`Marketplace Facilitator Tax` withheld by Uber is not being remitted a second time on your own
direct POS sales tax return — a real compliance question outside anything Meridian can check from
this data.

## Finding 2: QSRSoft appears to be missing a chunk of orders at ONE store — OKC-I240/Sooner (20475)

Running the day-level QSRSoft-vs-Uber comparison (`compareQsrTransactionsVsUberEatsDaily`) across
all 27 stores: almost every store reconciles within a few dollars (district-wide net gap only
$92.39 on 271 matched store-days). **Store 20475 alone accounts for $53.86 of that (58%)** — on
**29 of 30 days** in November, QSRSoft's Transactions export shows **~12.4% less sales** than
Uber Eats itself reports for that store ($4,327.48 vs. $4,938.46 — a **$610.98** gap), one-
directional every single day, not random noise.

This store's own rate-mismatch dollar impact was negligible (-$0.14) — so this is **not** a tax-
rate issue. It looks like QSRSoft's register/POS integration is not capturing a subset of UberEats
orders at that one location specifically. Worth checking that store's QSRSoft-Uber Eats
integration setup directly, separately from Finding 1.

## What checked out clean

- Tax Details' plain `Delivery UberEats Tax` monthly column matched the Transactions export's own
  `Vendor='UberEats'` daily sum almost to the penny for every store with real UberEats activity
  that month (the handful of "mismatches" are stores with zero activity in both, not real
  discrepancies).
- 6 of 74 November payout periods still show "Awaiting Order Detail" — expected sparsity (this
  Order Detail export only covers November; those periods' orders fall in late October, outside
  its coverage), not a data gap.

## ⚠️ Self-correction folded into this same finding

An earlier pass of this same investigation (same session, before any of it shipped) mis-
transposed two adjacent Tax Details columns (`Delivery UberEats Tax` vs. its neighbor
`Delivery UberEats 1-AD Tax`) and wrongly concluded the whole Tax Details report was "3.4x off and
unreliable." It isn't — see `memory/plan-delivery-platform-reconciliation-2026-12-03.md`'s own
Phase 6 section for that correction. This finding's own numbers above were re-verified directly
against the real column indices before being written up.

## What shipped from this (Phase 7)

`src/engine/delivery-reconciliation.js`: `classifyRateMismatch(order, rateInfo, opts)` — given a
mismatched order and a store's FULL rate breakdown (not just the combined number), decisively
returns `{type:'missing_municipal', amount, appliedRate, expectedRate}` when the effective rate
lands within the same 0.2pp tolerance the rate check itself uses against State+County, or
`{type:'unexplained', amount, appliedRate, expectedRate}` otherwise — it never invents a second
explanation for an order that doesn't fit the one pattern measured so far. `checkOrdersTax` now
accepts either a bare combined-rate number per loc (old behavior, unchanged, no diagnosis) or the
full breakdown object (new: attaches `diagnosis` to every mismatched result, plus two new summary
counts `missingMunicipalCount`/`unexplainedMismatchCount`) — purely additive, backward compatible.

`src/views/delivery-reconciliation-panel.js`: the Per-Order Tax Check table now reads the full
rate breakdown (not just the combined number) and shows a **Diagnosis** column — a purple
"Missing Municipal ($X.XX)" pill where the pattern holds, a red "⚠ Needs Investigation" pill
otherwise. Two new summary tiles: "Missing Municipal" and "Needs Investigation".

Tests with the real numbers above: `src/__tests__/finding-rate-mismatch-attribution-2026-12-03.test.js`.

## Next step

Nothing further is owed to Meridian here — both findings point outside the app (Uber Eats' own
tax-rate configuration for the affected stores; QSRSoft's integration at store 20475
specifically). Re-run this same analysis once more months of real history accumulate, to see
whether the missing-municipal pattern and the 20475 gap are persistent or were November-specific.
