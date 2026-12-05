// @ts-nocheck
export default {version:'5.917', date:'2026-12-05', changes:[
  'Fixed a real crash-then-recover on a cold ?panel=inventory deep link, found by Sable\'s ' +
  'visual-regression harness: InventoryIntelligence read ds.qsrActSummaryRows/ds.inventoryRows ' +
  'directly, with no guard for the brief window before App.js\'s data hydration finishes and ' +
  '`ds` is still null. React\'s error boundary caught it and the panel recovered a moment later, ' +
  'so nobody was stuck, but it was a real crash on first load, not cosmetic. Guarded all three ' +
  'direct ds. reads with ds?., matching the existing convention store-cockpit.js/signals.js/' +
  'store-analytics.js already use for the same race.',
  'New regression test (dispatch-inventory-null-ds-crash-2026-12-05.test.js) mounts the real ' +
  'InventoryIntelligence component with ds:null -- confirmed it fails against the pre-fix code ' +
  'and passes against the fix, per the standing "would this verification still pass if the ' +
  'change were reverted?" rule.',
]};
