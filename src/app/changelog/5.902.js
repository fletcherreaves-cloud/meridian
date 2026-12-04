// @ts-nocheck
export default {version:'5.902', date:'2026-12-04', changes:[
  'Delivery Reconciliation: added the QSRSoft-vs-DoorDash daily cross-check (the DoorDash ' +
  'sibling of the existing Uber Eats daily check), after root-causing the gap the prior ' +
  'DoorDash dispatch deliberately deferred. Measured directly against 16 real stores\' full ' +
  'real November data: it is a net-vs-gross definitional difference (QSRSoft\'s own "Net ' +
  'Delivery Sales" tracks DoorDash\'s post-discount "Subtotal for tax", not its pre-discount ' +
  'gross "Subtotal"), NOT a day-boundary issue -- shifting DoorDash\'s own date by ±1 day made ' +
  'every store\'s fit roughly 15x worse, decisively ruling that out. Using the right base, all ' +
  '16 real stores measured reconcile within 0.5-4.8% for the month. Full measurement: ' +
  '`memory/finding-doordash-qsr-daily-crosscheck-2026-12-04.md`.',
  'Delivery Reconciliation: new "Facilitator-Remittance Isolation" section -- per store, per ' +
  'month, how much sales tax Uber Eats/DoorDash has already remitted to tax authorities as ' +
  'marketplace facilitator (Facilitator Remitted) vs. how much the store itself still has left ' +
  'to remit on its own return (Self-Remit Remaining), with a real over-remitted case (the ' +
  'facilitator paying MORE than it collected on an order) tracked in its own column rather than ' +
  'netted away. Reuses the panel\'s existing LocationSelector; adds its own month-period picker ' +
  'since this is the first report on this panel to need one. New engine functions ' +
  '`summarizeUberEatsFacilitatorRemittance`/`summarizeDoorDashFacilitatorRemittance` -- kept as ' +
  'two separate functions, not one shared implementation, since Uber\'s self-remit figure is a ' +
  'reconstructed 5-leg sum and DoorDash\'s is one direct column (same judgment the per-order tax ' +
  'check already made for the two platforms\' different export shapes).',
  'Both additions covered by 20 new tests built from real Supabase rows (not invented ' +
  'fixtures): `finding-doordash-qsr-daily-crosscheck-2026-12-04.test.js`, ' +
  '`finding-facilitator-remittance-isolation-2026-12-04.test.js`.',
]};
