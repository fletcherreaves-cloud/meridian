// @ts-nocheck
export default {version:'6.248', date:'2026-12-18', headline:'The sales-sources badge compares only days and stores both reports have, so a lagging report no longer looks like a disagreement.', changes:[
  'Found right after 6.247: the badge on At a Glance still read a large "Sales sources differ" gap. It was not real: the emailed Sales Ledger had not yet received the newest day, while the daily-activity summary already covered it, and the badge summed each source over the whole window independently (two days against one).',
  'Fix: the comparison now intersects (store, day) pairs first, then sums. A day or store that only one source has is left out of both sides. If the two sources share no store-day, the badge is hidden (and the print card says insufficient sources) instead of showing a false disagreement. A real disagreement on days both cover is still flagged.',
  'The tooltip states how many store-days were compared and the date span, and shows the intersected totals.',
  'The memo now depends on the row arrays themselves rather than their lengths, so a changed row set with the same count recomputes.',
  'Tests: a ledger one day behind (fails before: false disagreement), no overlap (fails before: false disagreement), a real disagreement still flagged, and a store missing from one source.',
]};
