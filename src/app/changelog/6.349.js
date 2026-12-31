// @ts-nocheck
export default {version:'6.349', date:'2026-12-31', headline:'Month-end count bars now only count items on each store\'s newest On Hand report.', changes:[
  'EOM Count: an item that has dropped off a store\'s On Hand report, or that QSRSoft marks deactivated, no longer counts as "not counted yet". Finished stores were stuck in the 80s and 90s because of items like old birthday cakes. Items still on the report and not counted are still shown as left to count.',
  'The number left on each class chip and its hover list, the month-end digests and the count alerts use the same rule, so they agree with the bar. Dropped and deactivated items still show in the diagnosis as items to verify and clear.',
  'EOM Count: a store that closed before the month started no longer gets a row or adds to "Stores reporting".',
]};
