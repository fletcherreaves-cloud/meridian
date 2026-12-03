# November Uber Eats tax reconciliation — findings (2026-12-03)

Owner asked, once a full November's worth of Uber Eats + QSRSoft data was in hand: "analyze the
tax issue and report back what you can deduce is happening, if anything." Ran the REAL shipped
engine/parser code (`src/engine/delivery-reconciliation.js`, `src/parsers/index.js` — not a
reimplementation) directly against the real November files across the whole district (27 stores),
not just the one-store sample used while building the Phase 2-3/6 engine. Two distinct, real,
separately-caused problems surfaced.

## ⚠️ CORRECTED same day — "missing municipal" may not be an error at all (destination-based sourcing)

Everything below in Finding 1 was written, and shipped (Phase 7, PR #2135), on the assumption
that a low-rate order landing on State+County is a tax-calculation defect. That assumption turned
out to be unverified and quite possibly wrong, surfaced by the owner's own follow-up research
(two Gemini exchanges, 2026-12-03) and confirmed by one real measurement against the data:

**Every one of the 873 real Order Detail rows checked is a delivery order** — `diningMode` is
100% `"Delivery - Partner Using Uber App"`, with zero pickup orders, uniformly across all three
diagnosis buckets (`missing_municipal`: 100, `correct`: 603, `unexplained`: 129). That rules out
"Dining Mode explains the split" (it's constant, so it can't), but it does something more
important: it means **every single order here is subject to destination-based sourcing** —
established tax law in both Oklahoma and Florida for delivery transactions, under which the
legally correct rate is the rate at the **customer's delivery address**, not the store's own
municipal location. Pickup/dine-in sources to the store; delivery does not.

That reframes the finding, not just softens it: a store near the edge of a small Oklahoma town
plausibly delivers a real share of its radius into unincorporated county area outside city
limits — no municipal tax owed there, by law. That would produce *exactly* the clean
State+County-only cluster measured below, as **correct** tax law, not a bug. It also fits
Harrah's "unexplained" ~10% cluster (ABOVE its own combined rate) better than randomness would:
if Harrah's delivery radius reaches a *different* neighboring city with its own higher municipal
rate, that's a third legitimate destination rate, not noise — though this is NOT independently
confirmed, since Meridian has no reference data for neighboring jurisdictions' rates, only each
store's own.

**This cannot be settled from data Meridian has.** Uber's own Order Detail export has no
delivery-address or geocoordinate field at all — the one fact the legal theory actually turns on
isn't in any file this app can read. The $130.90/44%-attribution numbers below are still the real,
correctly-measured PATTERN (effective rate landing exactly on State+County); what's now in doubt
is purely the INTERPRETATION — "error" vs. "correct destination-sourced tax" — and that
interpretation drove the dollar-shortfall framing, the UI's "Missing Municipal" label (now
relabeled "State+County Only" in the panel), and the "worth raising with Uber Eats merchant
support" recommendation below (now downgraded to "worth verifying first").

**What would confirm it at the per-order level — owner-confirmed 2026-12-03: Uber Eats Manager
does NOT show the delivery address.** The obvious verification (look up a flagged Order ID's
delivery address and check it against the store's city boundary) isn't actually available through
the merchant dashboard — the owner checked directly. That closes off the one cheap path to
confirming any *individual* order's cause. **Order-level proof remains out of reach for both
Meridian and the owner.** But see the "Strong new corroborating evidence" subsection further down
this file, added the same day: a statistical/pattern-level check (comparing Durant's real
mismatch-rate clusters against real combined tax rates of its real, measured nearby delivery
destinations) turned up a tight, multi-point match — real evidence, short of per-order proof, that
meaningfully raises confidence this is destination-sourcing, not a defect. The remaining paths to
close the gap further, neither cheap: (1) ask Uber Eats merchant support directly whether per-order
tax is destination-sourced and, if so, whether they can supply the jurisdiction/address basis for
specific flagged orders — the Kingston stale-rate finding below gives this a much more specific,
answerable question to ask than "why is my tax sometimes wrong"; (2) a tax advisor familiar with
marketplace-facilitator mechanics may be able to get a more
definitive answer on how Uber's engine actually sources delivery tax in OK/FL than either Gemini
research pass did. Until one of those happens, treat the pattern below as a measured fact and its
cause — error vs. correct destination-sourced tax — as genuinely unknown, not "probably one or the
other." Read everything below with that caveat.

## Finding 1: Uber Eats is applying the wrong tax rate on a real share of orders — PATTERN, cause now in doubt (see correction above)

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

**This is Uber Eats' own tax calculation, not a Meridian or QSRSoft problem — but per the
correction above, it may well be the CORRECT calculation** (destination-based sourcing for a
delivery outside city limits), not a defect. Worth *verifying* real delivery addresses in Uber
Eats Manager before raising anything with Uber Eats merchant support.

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

**⚠️ Superseded as the leading theory (see the correction at the top of this file):** a second,
more pointed owner-supplied Gemini exchange the same day raised destination-based sourcing — a
real, citable legal rule, not Uber-internals speculation like the per-order-lookup theory above —
as a better-fitting explanation for the SAME pattern: every order here is a delivery, and OK/FL
both source delivery tax to the customer's address. That fits the data at least as well (possibly
better, see Harrah) without requiring Uber to have a geocoding bug at all. The per-order-lookup
theory above isn't ruled out, but it's no longer the only — or necessarily the best — candidate.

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

Finding 2 (store 20475) stands as written — that's a QSRSoft integration gap, unaffected by the
sourcing question. **Finding 1 is now a strongly-corroborated-but-not-order-level-proven
hypothesis**, not a closed one and not a dead end either: the per-order delivery address that
would make it certain isn't in Meridian's data, and the owner confirmed 2026-12-03 it isn't in
Uber Eats Manager either — but the statistical corroboration below (real rate clusters matching
real nearby towns' real tax rates, including a specific stale-rate candidate at Kingston) moves
this well past "unverified theory." The remaining paths to full certainty both go outside
Meridian/Uber Eats Manager — asking Uber Eats merchant support the specific Kingston question
below, or a tax advisor's read on how Uber's engine actually sources delivery tax in OK/FL.
Re-run this same analysis once more months of real history accumulate, to see whether the pattern
(and the same town-level clusters) persist or were November-specific.

### Strong new corroborating evidence (2026-12-03): Durant's "unexplained" rate clusters match real neighboring-town tax rates

The owner pulled Uber Eats Manager's "Customer Locations" ZIP-code export for Durant (5985) at
both of its two available windows (12 weeks: Sep 4 – Dec 2; 30 days: ~Nov 3 – Dec 3, the closer
match to this file's November-only tax data) and asked whether the real rates in those surrounding
towns could be looked up. They were (web search against third-party rate aggregators —
SalesTaxHandbook/Avalara/Sales-Taxes.com, not the Oklahoma Tax Commission directly; cited inline,
confirm before relying on for filing). Re-running `classifyRateMismatch` against Durant's real
November mismatches and bucketing by effective rate turned up something not visible before:
**Durant's "unexplained" mismatches aren't noise — they cluster tightly, and those clusters match
real combined tax rates of specific towns that are also real, measured delivery destinations for
this exact store.**

| Effective rate cluster | Count | Diagnosis | Candidate town (ZIP) | Town's real combined rate | That town's Durant customers (30-day / 12-week) |
|---|---|---|---|---|---|
| 4.95–5.05% | 43 | `missing_municipal` | — (any unincorporated address; not store-specific) | 5.000% (Durant's own State+County) | — |
| 8.98–9.06% | 11 | `unexplained` | Calera (74730) and/or Colbert (74729/74733) | ~9.00% (both towns: 4.5% state + 0.5% Bryan Co. + 4.0% city, per SalesTaxHandbook/Avalara) | Calera 22/59, Colbert 4/16 |
| 6.49–6.53% | 4 | `unexplained` | Kingston (73439) — but only its **outdated, pre-2022 rate** | 6.500% is STALE (pre-city-tax); the CURRENT real rate is **9.500%** (4.5% state + 2% Marshall Co. + 3% city), confirmed by SalesTaxHandbook, Avalara, and Taxwire | Kingston 2/12 |
| 8.06% | 1 | `unexplained` | Denison, TX (75020) — loose candidate, n=1 | 8.25% (6.25% state + 2% city, Grayson Co. 0%) — not a tight match | Denison 0/2 |

(Cartwright 5.0% and Madill 9.5% were also looked up as candidates since they're real Durant
customer ZIPs at the 12-week window — neither matches a distinct cluster above; Caney 8.5% has
only one corroborating source and likewise doesn't match a cluster. Not every real nearby ZIP has
to show up as its own cluster — Cartwright's 5.0% is indistinguishable from the State+County
bucket, and the handful of Madill/Caney customers may simply not have ordered in November.)

**This is real corroboration, not proof** — it's a statistical/pattern match (effective-rate
clusters vs. town rates, both independently measured), not confirmation that any *specific*
flagged order went to any specific address. But the convergence is hard to wave off: every
distinct cluster in Durant's real November mismatch data lines up with a real town that is also a
real, measured, recurring delivery destination for this exact store, pulled independently from
Uber's own dashboard. That's much stronger support for destination-based sourcing being real and
operative here than the original theoretical argument was.

**It also sharpens the ask, if the owner raises this with Uber Eats merchant support** — not a
vague "my tax looks wrong," but something concrete and checkable on Uber's side: *"Durant store
5985's delivery orders to Kingston, OK (73439) appear to be taxed at 6.5%, which was Kingston's
rate before its city sales tax took effect — the current rate is 9.5%. Please confirm whether your
tax engine's jurisdiction rate table for Kingston is current."* That is a fundamentally different,
and far more answerable, question than "why is my combined rate sometimes wrong" — and if true, it
would mean destination-based sourcing is conceptually correct here but running off at least one
stale rate table, a genuine (if narrower and more specific) bug, distinct from the original
"missing municipal" framing this file corrected away from above.
