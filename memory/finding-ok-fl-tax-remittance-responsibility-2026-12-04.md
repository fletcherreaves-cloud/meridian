# OK/FL Delivery Tax Remittance Responsibility — consolidated report (2026-12-04)

Live, editable version: https://claude.ai/artifact/Xsr4VCeiMVmpqFMkYfk2kb (Claude Docs — may have
been updated further since this snapshot). This file is the durable, committed copy of its content
as of 2026-12-04, built from the owner's own Gemini research cross-checked against Meridian's real
data, the two platforms' own FAQs, and primary-source Oklahoma/Florida tax law.

## Summary

DoorDash passes back $0 to any of the 25 real November-2026 stores to remit themselves — confirmed
directly against live Supabase data, zero exceptions, and independently corroborated by a separate
AI re-derivation of the same raw export. Uber Eats is materially different: a real, measured share
of November orders (101 of 229 checkable mismatches, concentrated at specific stores) show zero
municipal tax collected on an order, even though the Oklahoma Tax Commission administers municipal
tax through the identical mechanism as state and county (see below) — so this is **not** an
administrative pass-back the way DoorDash's genuinely separate local taxes are. The leading
explanation is that the specific delivery address on those orders falls outside city limits, where
no municipal tax is owed at all — destination-based sourcing, not a withheld remittance.

Both platforms' own official Marketplace Facilitator FAQs confirm the general mechanism:
state-administered tax is remitted directly, and a genuinely separate local tax (food & beverage,
meals, hospitality, bag fees — a distinct levy, not the municipal line-item of the general sales
tax) is passed back to the merchant. In Oklahoma, the Tax Commission administers the full combined
sales tax — state, county, **and municipal** — through one contracted mechanism (confirmed by
statute, see below), so the municipal portion of the general sales tax does not fall into that
"passed back" category at all.

**Two candidate mechanisms are on the table, not fully reconciled:** Meridian's own analysis, with
real supporting evidence, points to destination-based sourcing — Uber Eats taxing the delivery to
the customer's actual address, not the store's. A separate AI research pass (Gemini) instead
attributes the pattern to administrative mechanics (state+county centrally remitted, municipal
withheld). The two aren't necessarily exclusive, but Gemini's specific claim that Oklahoma remits
the full combined rate including municipal is directly contradicted by Meridian's own measured
data. See "Our hypothesis vs. the Gemini explanation" below.

**Bottom line action:** confirm with a CPA whether the Uber Eats municipal-tax-passed-back amount
is already captured in the restaurant's own OK/FL sales-tax filings — that money is sitting in
Uber Eats payouts, uncollected by Uber specifically because it was never obligated to remit it.

## Mechanism: who remits, to whom

| Tax layer | Uber Eats | DoorDash | Paid to | Owner's own return |
|---|---|---|---|---|
| OK state (4.5%) | Remits directly | Remits directly | Oklahoma Tax Commission | Exclude facilitated sales |
| OK county | Remits directly | Remits directly | Oklahoma Tax Commission | Exclude facilitated sales |
| OK municipal (city) | Should remit directly (same OTC mechanism as state+county) — real, measured gap on a share of November orders, likely destination-sourcing, not a designed pass-back | $0 passed back, confirmed, all 25 stores | Oklahoma Tax Commission | None expected — any gap here is a destination-sourcing or processing question, not the owner's own remittance obligation |
| FL state (6.0%) | Remits directly | Remits directly | FL Dept. of Revenue | Exclude facilitated sales |
| FL county surtax (1.0%–1.5%) | Remits directly | Remits directly | FL Dept. of Revenue | Exclude facilitated sales |
| Non-facilitated channels (e.g. DoorDash Drive On-Demand, direct POS/drive-thru) | N/A | Not facilitated — platform remits nothing | — | Owner remits 100% via normal returns |

Florida has no separate municipal sales-tax layer — confirmed directly against `store_tax_rates`:
every FL store (6178, 6838, 10034, 35242, 37566, 38609, 43701) carries `municipal_rate = 0`, with
the full local portion sitting in `county_local_rate`. Every OK store carries a nonzero municipal
rate.

## Store-by-store

Rates pulled directly from Meridian's own `store_tax_rates` table (ground truth, not retyped from
any secondary source). DoorDash status is uniform and confirmed district-wide. Uber Eats status
cites the specific stores the November 2026 reconciliation flagged by name; every other store had
no material flag in that sample — that is not the same as a clean guarantee, just the absence of a
named finding.

| Loc | Store | State | Combined rate | Municipal portion | DoorDash self-remit | Uber Eats Nov 2026 flag |
|---|---|---|---|---|---|---|
| 3708 | Ardmore-Broadway | OK | 9.125% | 3.75% | $0, confirmed | Same missing-municipal pattern, small $ |
| 5183 | Chickasha-So 4th | OK | 9.500% | 4.25% | $0, confirmed | Same missing-municipal pattern, small $ |
| 5985 | Durant-US Hwy 70/22 | OK | 9.375% | 4.375% | $0, confirmed | Largest named case: -$55.55 net, missing-municipal pattern |
| 6178 | Chipley-St.Rd.77 | FL | 7.500% | 0% (FL has no municipal layer) | $0, confirmed | No material flag |
| 6838 | DeFuniak Springs | FL | 7.000% | 0% | $0, confirmed | No material flag |
| 6972 | Ada-Country Club | OK | 9.375% | 4.0% | $0, confirmed | No material flag |
| 10034 | Bonifay | FL | 7.500% | 0% | $0, confirmed | One tiny mismatch, $0.12 |
| 10422 | Atoka-Mississippi | OK | 10.500% | 4.0% | $0, confirmed | No material flag |
| 10915 | Seminole-Milt Phillips | OK | 9.875% | 4.125% | $0, confirmed | No material flag |
| 11657 | Purcell | OK | 10.000% | 5.0% | $0, confirmed | Named case: -$14.69 net, missing-municipal pattern |
| 13113 | Madill-Hwy 70 | OK | 9.500% | 3.0% | $0, confirmed | No material flag |
| 18213 | Lindsay-Wal-Mart | OK | 9.250% | 4.0% | $0, confirmed | No material flag |
| 20475 | OKC-I240/Sooner | OK | 8.625% | 4.125% | $0, confirmed | No material flag (this store's real issue was a QSRSoft order-capture gap, not tax) |
| 24471 | Ardmore-Cooper/12th | OK | 9.125% | 3.75% | $0, confirmed | Named case: -$19.14 net, missing-municipal pattern |
| 29760 | Duncan-Hwy 81 | OK | 8.700% | 3.5% | $0, confirmed | Same missing-municipal pattern, small $ |
| 31357 | Pauls Valley-Ballard Rd | OK | 9.750% | 4.5% | $0, confirmed | No material flag |
| 32525 | Sulphur | OK | 9.500% | 3.0% | $0, confirmed | No material flag |
| 33109 | Marietta | OK | 10.000% | 3.0% | $0, confirmed | No material flag (store explicitly noted elsewhere as near the OK-TX line; confirmed no cross-state delivery) |
| 33222 | Elgin | OK | 8.875% | 4.0% | $0, confirmed | Named case: -$8.37 net, missing-municipal pattern |
| 33704 | Tecumseh | OK | 8.995% | 3.0% | $0, confirmed | No material flag |
| 34222 | Harrah | OK | 8.500% | 4.0% | $0, confirmed | Flagged, but does NOT fit the missing-municipal pattern — stays genuinely unexplained |
| 35064 | Holdenville | OK | 10.500% | 5.0% | $0, confirmed | No material flag |
| 35242 | Cottondale | FL | 7.500% | 0% | $0, confirmed | No material flag |
| 37566 | Mossy Head | FL | 7.000% | 0% | $0, confirmed | No material flag |
| 38609 | Freeport | FL | 7.000% | 0% | $0, confirmed | No material flag |
| 43380 | Tishomingo-Main & Refuge | OK | 9.500% | 3.0% | No Nov DoorDash rows | No material flag |
| 43701 | Ponce de Leon | FL | 7.500% | 0% | No Nov DoorDash rows | No material flag |
| 44689 | Lindsay (standalone) | OK | 9.250% | 4.0% | No Nov DoorDash rows | No material flag (opened 2026-11-09, limited history) |

## Our hypothesis vs. the Gemini explanation

**Meridian's own hypothesis, with real supporting evidence: destination-based sourcing.** Confirmed
directly against the actual statute, not just agency guidance: [68 O.S. §1354.27(A)](https://www.oscn.net/applications/oscn/DeliverDocument.asp?CiteID=437464)
(OSCN 2026) reads, verbatim: *"When the product is received by the purchaser at a business
location of the seller, the sale is sourced to that business location... When the product is not
received by the purchaser at a business location of the seller, the sale is sourced to the location
where receipt by the purchaser... occurs, including the location indicated by instructions for
delivery."* No restaurant or marketplace-facilitator carve-out in the statute's text.

**Florida's general mechanism is also confirmed, though not restaurant-specific language.** The
Florida Department of Revenue's own [Discretionary Sales Surtax guide](https://floridarevenue.com/taxes/taxesfees/Pages/discretionary.aspx)
states that when "the selling dealer delivers taxable goods or taxable services in or into a
county with a surtax," the surtax is "collected at the county rate where the delivery is made" —
and not collected at all when delivery is into a county with no surtax. This is general (any
taxable goods/services, in-state dealer), not restaurant-specific — the page never uses the words
"prepared food" or "restaurant," so an earlier characterization of this guide as being specifically
about prepared food was an overstatement, now corrected. The mechanism still logically covers
restaurant delivery as a taxable good, but that extension isn't named outright. One real
structural difference from Oklahoma: Florida's 6% **state** rate never varies by location within
Florida — only the **county surtax** layer (1.0–1.5% here) is destination-sourced. Florida's
restaurant-specific rule (12A-1.0115, confirmed via a [reproduction](https://www.floridasalestax.com/florida-sales-tax-rules/12a-1-0115/)
after the official flrules.org site refused access repeatedly) resolves this: it only establishes
that prepared restaurant food is taxable — explicitly including "take out" or "to go" sales — and
never mentions delivery, delivery addresses, or third-party platforms. It sets no separate sourcing
rule, so the general destination-sourcing mechanism above applies to restaurant delivery unmodified.

**Neither state's primary source explicitly names third-party delivery platforms.** Every one of
the 873 real November Uber Eats orders checked is a delivery (`diningMode` 100% "Delivery —
Partner Using Uber App"), so if the general rule applies, every order is covered — but that "if" is
solidly grounded for Oklahoma and genuinely open for Florida (though resolved in practice by the
12A-1.0115 finding above).

Durant's real mismatch data clusters tightly, and those clusters match real combined tax rates of
real, measured delivery destinations for that exact store (the owner's own Uber Eats "Customer
Locations" zip export, cross-checked against independent rate lookups):

| Effective rate | Count | Match | Candidate explanation |
|---|---|---|---|
| 4.95–5.05% | 43 | State + Bryan Co., no city | Unincorporated Bryan County delivery address |
| 8.98–9.06% | 11 | Calera/Colbert's own full combined rate (~9.00%) | Delivered to a neighboring town entirely — its own full rate, not Durant's minus municipal |
| 6.49–6.53% | 4 | State + Marshall Co., no city | Unincorporated Marshall County delivery address |
| 8.06% | 1 | Loosely Denison, TX (n=1, not a tight match) | Weak, single-order candidate only |

The Calera/Colbert cluster is the most important row: it lands on a different town's own full
combined rate, not "Durant's rate minus municipal." That pattern is explained by real
destination-based sourcing; it is not explained by a rule that simply withholds the municipal
portion uniformly on every order.

This was independently followed up with real DoorDash destination data (the merchant portal's own
"Top delivery destinations," owner-captured, 8 stores): Harrah and Tecumseh show genuine
cross-county delivery spread (county-convergence geography); Durant, both Ardmore stores, Madill,
and Marietta show none. Full detail: `memory/finding-doordash-destination-sourcing-2026-12-04.md`.
Note this doesn't directly test the theory for DoorDash itself — DoorDash remits 100% of tax
directly regardless of destination for every store right now (see Mechanism table), so there is
nothing for destination to change yet on that platform.

**Gemini's explanation: administrative mechanics, not geography.** Both platforms' own FAQs confirm
state-administered tax is remitted directly and locally-administered tax is passed back to the
merchant. Gemini's research goes further, claiming the Oklahoma Tax Commission centrally
administers municipal tax too, so the full combined rate (state + county + city) should go to the
OTC in one payment. **That specific claim is contradicted by Meridian's own measured data** — real
orders land on exactly State+County with Municipal missing, which shouldn't happen if the OTC
always received the full combined rate.

**Resolved, not just reconciled:** destination-based sourcing decides *which* jurisdiction's rate
applies to a given order; the administrative-split question is about *who* remits each piece of
that destination's own rate. The Calera-rate cluster is the clearest evidence for the former being
the dominant real mechanism — it only makes sense if the order's actual destination jurisdiction,
not a fixed withholding rule, decided the rate.

**Resolved, 2026-12-04: Oklahoma cities do not self-administer sales tax.** Checked directly
against a primary source: Oklahoma law (68 O.S. §2702) requires every incorporated city or town
that levies a sales tax to contract with the OTC for assessment, collection, and enforcement. The
City of Tulsa sued to keep its own private collector instead and **lost** — the Oklahoma Supreme
Court upheld the mandatory-OTC requirement (*City of Tulsa v. Oklahoma*, 2012). If even Tulsa can't
opt out, no city on this store list does either. Gemini's claim on this narrow point holds.

**That actually strengthens destination-based sourcing as the real mechanism, rather than
weakening it.** If the OTC collects state, county, and municipal tax through the identical
contracted mechanism regardless of layer, there's no administrative reason a platform would drop
the municipal piece uniformly — state+county and municipal all land with the same agency. A cleaner
explanation: the municipal amount isn't being withheld by rule, it's genuinely zero for that
specific order because the actual delivery address falls outside city limits (no city tax owed
there by law), and the Calera/Kingston-rate clusters are simply a different full combined rate
because the destination is a different jurisdiction entirely. Both patterns are just the OTC
collecting whatever the real destination's own correct combined rate is, varying by delivery
address.

**What's still genuinely open:** Harrah's mismatches split bimodally (a ~6% cluster below its
expected rate and a ~10% cluster above it) and fit neither theory cleanly — it stays an unexplained
case.

**A direct, decisive test, run 2026-12-04: does DoorDash show the same pattern at the same two
stores? No.** If destination-based sourcing were a rule both platforms follow, Harrah and Tecumseh
— confirmed to have real, substantial cross-county delivery from DoorDash's own portal data —
should show DoorDash orders taxed at a different rate when delivered to a different county. They
don't: Tecumseh's 717 real DoorDash orders average 8.991% against its own 8.995% rate (2
mismatches); Harrah's 723 average 8.502% against its own 8.500% (1 mismatch). DoorDash charges the
store's own flat rate almost without exception, regardless of actual delivery address.

**This means destination-based sourcing is not a law both platforms are forced to implement
identically — it looks like a per-platform choice.** Uber Eats' own data shows real
destination-varying tax; DoorDash's does not, despite the same real geographic exposure. Either
Oklahoma's marketplace-facilitator rules tolerate a store-level simplification for delivery tax, or
DoorDash has a real compliance gap here — genuinely outside what Meridian's data can resolve, and
worth raising with a tax advisor in its own right, separate from the Uber Eats question.

## Data provenance notes

- **Gemini's Uber Eats store table appears to be October data, not November.** It cites payout
  dates of 10/5/26–10/26/26 and an "October 2026" statement for store 33704, while Meridian's own
  Uber Eats reconciliation (the clusters above) is built from the full November export. Don't
  directly compare Gemini's per-store Uber Eats percentages to the November findings without
  reconciling the date range first.
- **Gemini's DoorDash per-store dollar figures are close to, but not identical to, Meridian's own
  live Supabase query** (e.g. store 3708: Gemini shows 1,978 orders and $3,205.59 remitted;
  Meridian's own query shows 1,973 orders and $3,197.15). Both agree completely on the one fact
  that matters — $0 passed to merchant, every store — and the small count differences are most
  likely scope/filter differences (which transaction types or statuses were counted), not a
  disagreement on the underlying data.
- **DoorDash's self-remit result is corroborated by two independent passes**, not just Meridian's
  own: Gemini's analysis of the same raw CSV exports reached the identical conclusion (every one of
  the 25 stores, $0 passed to merchant) working from the files directly, separately from Meridian's
  Supabase-ingested copy.

## Action checklist

- [ ] Confirm with a CPA whether the Uber Eats municipal/local tax passed back in payouts is
  already captured in the restaurant's own OK/FL sales-tax filings — real exposure if it isn't.
- [ ] Check the live Facilitator-Remittance Isolation panel in Meridian (Delivery Reconciliation)
  for the exact monthly dollar figure per store — this is already built and computed from real
  order data, not an estimate.
- [x] ~~Verify whether the OTC centrally administers every city's sales tax~~ — resolved: confirmed
  by statute (68 O.S. §2702) and the City of Tulsa v. Oklahoma (2012) ruling that it does,
  mandatorily, for essentially every Oklahoma city.
- [ ] Pull DoorDash's "Monthly Subtotal Tax Breakdown" report (Merchant Portal → Statements)
  if/when this merchant's integration becomes split-tax eligible — not available today since the
  self-remit column is $0 everywhere.
- [ ] Ask a tax advisor whether DoorDash's flat store-rate delivery tax (no destination adjustment,
  confirmed at Harrah and Tecumseh despite real cross-county delivery) is a compliant simplification
  under Oklahoma's marketplace-facilitator rules, or a gap on DoorDash's side — separate from the
  Uber Eats municipal question above.
- [ ] Keep POS registers (drive-thru, counter, kiosk) set to each store's own physical-address
  combined rate — this guidance applies regardless of which mechanism explains delivery-order
  splits.

## Sources

- [DoorDash: US Merchant Marketplace Facilitator FAQ](https://merchants.doordash.com/en-us/learning-center/merchant-tax-facilitator) — primary source, platform's own documentation.
- [Uber Eats: Marketplace facilitator — frequently asked questions](https://merchants.ubereats.com/us/en/resources/learning-center/marketplace-facilitator/) — primary source, platform's own documentation.
- `memory/finding-november-tax-reconciliation-2026-12-03.md` — Meridian's own Uber Eats reconciliation, the destination-sourcing hypothesis and the Durant corroborating evidence.
- `memory/finding-doordash-reconciliation-2026-12-04.md` — Meridian's own DoorDash reconciliation pipeline and findings.
- `memory/finding-doordash-destination-sourcing-2026-12-04.md` — the 8-store owner-captured DoorDash destination data.
- `memory/finding-marketplace-facilitator-faq-2026-12-04.md` — this session's correction of the self-remit framing against both platforms' FAQs.
- `store_tax_rates` (Supabase, live) — ground truth for every rate in the store-by-store table, queried directly for this report.
- Gemini research output (owner-supplied, 2026-12-04) — secondary AI synthesis, not a primary source; its specific claims are cross-checked against Meridian's own measured data throughout, and flagged where they disagree.
- [68 O.S. §2702](https://law.justia.com/codes/oklahoma/title-68/section-68-2702/) — Oklahoma statute requiring every city/town to contract with the OTC for sales tax assessment, collection, and enforcement.
- [City of Tulsa v. Oklahoma (2012)](https://law.justia.com/cases/oklahoma/supreme-court/2012/109559.html) — Oklahoma Supreme Court upheld the mandatory-OTC requirement against Tulsa's own challenge; resolves the "do any OK cities self-administer" question.
- [68 O.S. §1354.27(A)](https://www.oscn.net/applications/oscn/DeliverDocument.asp?CiteID=437464) (OSCN 2026) — the actual Oklahoma statute confirming general destination-based sourcing; no restaurant/marketplace carve-out in its text. Upgrades the earlier OTC-guidance-page citation, which agrees with this statute's own language.
- [Florida DOR: Discretionary Sales Surtax guide](https://floridarevenue.com/taxes/taxesfees/Pages/discretionary.aspx) — confirms the general in-state destination-based county-surtax mechanism (not restaurant-specific language). Florida's restaurant-specific rule (12A-1.0115), confirmed via a [reproduction](https://www.floridasalestax.com/florida-sales-tax-rules/12a-1-0115/) after the official flrules.org site refused access repeatedly: establishes taxability of prepared food (including take-out) only, sets no delivery or sourcing rule of its own.
