# Marketplace-facilitator FAQs settle the "missing municipal"/self-remit questions (2026-12-04)

Owner pasted both platforms' own official Marketplace Facilitator FAQs directly
(merchants.doordash.com and merchants.ubereats.com). This resolves — or at minimum gives a far
stronger, documented answer to — two things this repo had previously left as genuinely uncertain:
Finding 1 of `memory/finding-november-tax-reconciliation-2026-12-03.md` (Uber Eats' "missing
municipal" pattern, left as "destination-sourcing vs. defect, genuinely unknown"), and the framing
in `memory/finding-doordash-reconciliation-2026-12-04.md`/`checkDoorDashOrderTax`'s comments around
DoorDash's self-remit column.

## What both FAQs actually say

**DoorDash** ("US Merchant Marketplace Facilitator FAQ", merchants.doordash.com, dated 2026-06-29):
*"Some integrations support 'split tax' ... DoorDash remits certain taxes (typically state-level
taxes) directly to the tax authorities and includes certain other taxes (typically local taxes,
such as food and beverage taxes) in merchant payouts ... Where split tax is not supported, DoorDash
will remit all applicable taxes directly to the tax authorities and will not include any taxes in
merchant payouts."* Split-tax eligibility rolled out in phases: Alabama/Florida tablet merchants
May 2024, all non-integrated (tablet) merchants July 2025, **select POS-integrated merchants May
2026**.

**Uber Eats** ("Marketplace facilitator: frequently asked questions", merchants.ubereats.com):
*"Uber Eats is remitting certain locally administered taxes, such as food and beverage, meals, and
hospitality tax, back to merchants. Uber Eats is not responsible for reporting and remitting taxes
to local authorities that have been remitted back to merchants."* Oklahoma is listed as a Uber Eats
marketplace-facilitator state, remittance effective 11/1/2019 (matches CLAUDE.md's existing
"Oklahoma marketplace-facilitator Nov 1, 2019" note, previously only sourced from an unverified
Gemini exchange — this is now a primary-source confirmation of that one date).

**The key correction to this repo's own prior framing:** both of the above are facilitator-STATE
mechanisms, not facilitator-vs-non-facilitator-jurisdiction ones. The split is state-administered
tax (remitted directly) vs. locally-administered tax (passed back to the merchant) — it applies
*within* a state where the platform is already the registered marketplace facilitator. The existing
KB copy (`delivery_split_tax`/`delivery_facilitator_remittance` in `src/engine/forecast.js`) framed
self-remit as "expected in a non-facilitator jurisdiction" — that framing is corrected by this
finding, not merely supplemented. Oklahoma and Florida are both facilitator states for this
merchant on both platforms; the self-remit/missing-municipal pattern happens *inside* that status,
not outside it.

## Reframing Uber Eats Finding 1 ("missing_municipal")

The Nov 2026-12-03 finding measured 101 of 229 mismatched orders landing exactly on the store's
own State+County rate, Municipal portion absent — and, after a same-day correction, left the cause
as genuinely unresolved between "destination-based sourcing" and "an Uber-side defect," explicitly
calling it unverifiable from any data Meridian or the owner has access to.

**The marketplace-facilitator FAQ is a much more mundane, better-documented explanation, and fits
Oklahoma's own tax administration structure well:** Oklahoma state and county sales tax are both
administered through the Oklahoma Tax Commission; a number of Oklahoma cities self-administer their
own municipal sales tax separately from the OTC. If Uber Eats' "state-administered" remittance
obligation is scoped to what the OTC administers (State+County in Oklahoma), and municipal tax is
a separate administrative relationship Uber was never obligated to remit, that produces exactly the
measured State+County-remitted / Municipal-passed-back pattern — without needing destination-based
sourcing or a defect at all.

**This is a strong inference from real primary-source documentation, not an independently
confirmed mechanism for Oklahoma specifically** — neither FAQ breaks Oklahoma's combined rate down
into state/county/municipal by name, and this finding does not claim that level of certainty. It is
substantially better-supported than the destination-sourcing theory, though, because it's the
platform's own documented, general-purpose design rather than a per-order geocoding theory neither
Meridian nor the owner can verify from any available data.

**The real, actionable consequence, independent of which exact mechanism is correct:** that
municipal tax was collected from the customer and is sitting in the restaurant's own Uber Eats
payouts, uncollected by Uber specifically because Uber was never obligated to remit it. The
owner is the one responsible for remitting it on his own sales tax filings. This is a genuine
compliance question, not just a technical curiosity — worth confirming with a CPA whether this
municipal-tax-passed-back amount (computed per store/month by
`summarizeUberEatsFacilitatorRemittance`, shipped in PR #2149, "Self-Remit Remaining" on the
Facilitator-Remittance Isolation panel) is already captured in his regular filings.

## Reframing + correcting the DoorDash side

**Re-verified 2026-12-04, fresh query, broader than before:** `subtotal_tax_passed_to_merchant`
is **$0 across every single one of the 25 real stores for the entire November export, zero
exceptions** — not "all but one." This corrects a wrong claim that had crept into this repo's own
code comment (`summarizeDoorDashFacilitatorRemittance`'s header in
`src/engine/delivery-reconciliation.js`, shipped in PR #2149), which stated there was "one real
~$0.52 shortfall at store 3708" as an exception to the $0 pattern. There is no such exception.

**That $0.52 figure is real, but it was never a self-remit case — it's a separate, previously
reported finding that got conflated with this one in conversation.** Verified directly against
transaction `19256350629` (store 3708, 2026-11-19): `subtotal_tax_passed_to_merchant = 0`,
`subtotal_tax_remitted_by_doordash = -3.11` on a `subtotal_for_tax` base of `39.82` — DoorDash
remitted 100% of what it actually collected. The "$0.52 shortfall" is a **rate-mismatch /
under-collection** finding (effective rate 7.81% vs. the store's real combined rate 9.125%) —
DoorDash collected less tax from the customer than the store's rate implies it should have, on
that one order, which is an entirely different question from whether DoorDash remits what it
does collect. The two should never be conflated; this file exists partly to make sure a future
read of `memory/finding-doordash-reconciliation-2026-12-04.md` doesn't repeat the mix-up.

**Cross-checked specifically because both Ardmore stores (3708 and 24471) are the same city** —
if municipal-tax administration varied by city, same-city stores should behave identically. Both
show `self_remit_sum = 0`, `nonzero_orders = 0` for the full month. Confirmed district-wide (all
25 real stores, not just these two): same result everywhere, no store-level or city-level
exception to find.

**Per DoorDash's own FAQ, this reads as: this merchant's POS integration is not currently on
DoorDash's split-tax list** (the "select POS integrations" cohort as of May 2026) — DoorDash is
remitting 100% of applicable tax directly for every store in this district, full stop. Not a
geography question at all. If/when this merchant's integration becomes split-tax-eligible, real
nonzero Self-Remit Remaining amounts for DoorDash would start appearing — the
`summarizeDoorDashFacilitatorRemittance` engine function already handles that case correctly
(it reads the column directly, no assumption that it stays $0 baked in), it just hasn't happened
yet for this account.

## What was corrected, concretely

- `src/engine/delivery-reconciliation.js`: `summarizeDoorDashFacilitatorRemittance`'s header
  comment corrected (removed the wrong "except one ~$0.52 shortfall" claim; replaced with the
  real, re-verified "zero exceptions across all 25 stores" result and the clarification that the
  $0.52 figure is an unrelated rate-mismatch finding).
- `classifyRateMismatch`'s header comment (Uber Eats): added a note pointing to this file as a
  stronger, documented alternative to the destination-sourcing hypothesis — not a replacement of
  the existing "CORRECTED" section's honest uncertainty, since this finding doesn't claim full
  certainty either.
- `src/engine/forecast.js` KB articles `delivery_split_tax`, `delivery_split_tax_doordash`,
  `delivery_facilitator_remittance`: corrected the "non-facilitator jurisdiction" framing to the
  real state-administered-vs-locally-administered split that operates within a facilitator state,
  cited both FAQs by name, and (DoorDash article) updated to the confirmed-zero-exceptions,
  all-25-store result plus the "select POS integrations" eligibility explanation.

## Verification performed

Both corrections to live numbers (the all-25-store self-remit query, and the specific transaction
`19256350629` re-check) were run directly against live Supabase via the Management API, same
session, same credential, immediately before writing this file — not reasoned about from the
earlier PR's own report.
