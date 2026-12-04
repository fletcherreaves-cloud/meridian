// @ts-nocheck
export default {version:'5.903', date:'2026-12-04', changes:[
  'Delivery Reconciliation: corrected the "self-remit" framing for both platforms after the ' +
  'owner surfaced both Uber Eats\' and DoorDash\'s own official Marketplace Facilitator FAQs. ' +
  'The real mechanism, confirmed by the platforms themselves, is state-administered tax ' +
  '(remitted directly) vs. locally-administered tax (passed back to the merchant) -- this ' +
  'operates WITHIN a facilitator state (Oklahoma and Florida both are), not instead of ' +
  'facilitator status. Corrected the prior "non-facilitator jurisdiction" framing in the KB ' +
  'articles and code comments, which was wrong. This also gives the November Uber Eats ' +
  '"missing municipal" finding a far better-documented candidate explanation than destination-' +
  'based sourcing (Oklahoma state+county tax is jointly OTC-administered, many OK cities ' +
  'self-administer their own municipal tax) -- not claimed as fully certain, but the strongest ' +
  'one found so far.',
  'Fixed a real, wrong claim that had crept into this repo\'s own code: a comment on ' +
  '`summarizeDoorDashFacilitatorRemittance` stated DoorDash\'s self-remit column was "$0 except ' +
  'one real ~$0.52 shortfall at store 3708." Re-verified directly against live data, district-' +
  'wide: it is $0 across all 25 real stores, zero exceptions. The $0.52 figure is real but ' +
  'unrelated -- a separate rate-mismatch/under-collection finding on one order, not a self-' +
  'remit case; the two had gotten conflated in conversation, not in the original written finding.',
  'Full writeup: `memory/finding-marketplace-facilitator-faq-2026-12-04.md`.',
]};
