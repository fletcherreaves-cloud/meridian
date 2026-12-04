// @ts-nocheck
export default {version:'5.900', date:'2026-12-04', changes:[
  '**DoorDash reconciliation, the sibling to the Uber Eats pipeline.** Built from a real ' +
  'November 2026 DoorDash FINANCIAL export (4 CSVs, 32,120 transactions, 25 stores). New ' +
  '`doordash_transactions`/`doordash_payout_summary` tables, parsers (`parseDoorDashDetailed' +
  'Transactions`/`parseDoorDashPayoutSummary`), and distinct engine checks (`checkDoorDashOrder' +
  'Tax`/`classifyDoorDashRateMismatch`) -- not a reuse of Uber\'s functions, since DoorDash\'s ' +
  'tax fields are shaped differently (a direct self-remit column vs. Uber\'s 5-leg formula), but ' +
  'the result shape matches exactly so the existing Delivery Reconciliation panel renders both ' +
  'platforms in one view, not a second silo. Panel now has two sections: 🛵 Uber Eats / 🚪 DoorDash.',
  'Real finding along the way: the task that kicked this off hoped DoorDash\'s delivery-address ' +
  'and tax-sourcing-method fields could resolve the destination-based-sourcing question Uber\'s ' +
  'export left open. Measured directly against the real export -- they\'re \'N/A\' on literally ' +
  'every real row. That question stays open for both platforms; the Data Notes are explicit ' +
  'about it rather than overclaiming a capability the data doesn\'t support.',
  'Also found: DoorDash\'s own tax accuracy for this fleet is far cleaner than Uber\'s -- 0.094% ' +
  'of checkable transactions mismatch (29 of 30,778) vs. Uber\'s measured 27.5% -- and DoorDash ' +
  'is fully the marketplace facilitator for every real order in this export (self-remit is $0 ' +
  'everywhere). One real, verified mismatch worth a look: store 3708 (Ardmore-Broadway), a ' +
  '~$0.52 shortfall on a $39.82 order (7.81% charged vs. 9.125% expected).',
  'A QSRSoft-vs-DoorDash daily cross-check (the Uber Eats panel\'s equivalent) is deliberately ' +
  'deferred -- a quick live check found QSRSoft\'s own DoorDash figures ~12%/~5% off DoorDash\'s ' +
  'reported numbers, an unresolved definitional gap not run down yet. Named as a real follow-up, ' +
  'not silently skipped.',
]};
