// @ts-nocheck
export default {version:'5.894', date:'2026-12-03', changes:[
  '**Delivery Reconciliation correction, same day as v5.893:** "Missing Municipal" was shipped ' +
  'as if the rate-mismatch pattern (effective rate landing exactly on a store\'s State+County ' +
  'rate) were a confirmed tax error. It may not be — every order checked is a delivery, and ' +
  'Oklahoma/Florida both source delivery tax to the CUSTOMER\'S address, not the store\'s, so a ' +
  'store delivering outside its own city limits could show exactly this pattern as correct tax ' +
  'law, not a bug. Uber\'s own order data has no delivery address, and the owner confirmed Uber ' +
  'Eats Manager doesn\'t show it either — so this is currently unverifiable from anything ' +
  'either side can access. Relabeled the pill/tile "State+County Only" and reworded the ' +
  'tooltip/footnote to say so plainly, and corrected the finding writeup to match — see the ' +
  '"CORRECTED" section at the top of memory/finding-november-tax-reconciliation-2026-12-03.md. ' +
  'No underlying math changed; this corrects the interpretation, not the measurement.',
]};
