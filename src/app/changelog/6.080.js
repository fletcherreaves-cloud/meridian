// @ts-nocheck
export default {version:'6.080', date:'2026-12-12', changes:[
  'GM Monthly Recap: resolved the owner\'s Phase-1 sourcing declaration -- "For everything I '
  + 'identified to check in monthly recap, the Manual Operations Report covers it" -- for the two '
  + 'items v6.079 hadn\'t yet moved off the auto-pulled cloud chain. "Cash Refund / Promo" now '
  + 'reads from the manual Controls upload first (measured for store 10034/Nov 2026: 3.56% '
  + 'day-mean vs the owner\'s stated 3.53%), same partial-coverage story as Labor/OEPE/KVS/Cash -- '
  + 'the auto-pulled qsr_cash_sheet only covered 17 of the month\'s 30 days for that store, the '
  + 'manual upload covers all 30. "KVS Healthy Usage" now reads from the manual Operations Report '
  + '(ops_rows.kvsu, the only field in either manual table shaped like a healthy-usage %) instead '
  + 'of the auto kvsHealthy chain v6.079 wired it to -- flagged honestly rather than forced: the '
  + 'measured value for that same store/month is 2.40%, a 1.3pp gap from the owner\'s stated 3.72% '
  + 'check figure, the largest residual of the five Phase-1 items, worth the owner double-checking '
  + 'that kvsu is really the field he means before trusting this line on a real payout. Both still '
  + 'fall back to their pre-existing auto chain for a month nobody manually uploaded.',
  'GM Monthly Recap: "Digital % Trans" scoring replaced with the owner\'s Phase-2 declared rule -- '
  + '"Beat last month or better than last month and >=20% result" -- a combined test, both legs '
  + 'required. Full points only when this month\'s digital-%-of-sales is both >= last month\'s AND '
  + '>= 20%; previously scored as a flat-or-improved hit/miss against a 0pp delta target with no '
  + 'absolute floor. The "beat last month" leg always grades against the real auto-pulled prior '
  + 'month\'s figure even when this month\'s result was hand-overridden -- an admin override never '
  + 'lets a store skip the comparison, it only changes what this month\'s own number is. Settled/'
  + 'frozen months now also preserve the prior month\'s figure, not just the final points, so a '
  + 'settled recap keeps showing its "vs last month" basis.',
]};
