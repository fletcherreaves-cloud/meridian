// @ts-nocheck
export default {version:'6.105', date:'2026-12-13', changes:[
  'Panel Readiness Batch 4: Promo/Discount ROI ("not showing data, probably due to auto pulls '
  + '-- rewire or turn off") root-caused -- NOT an auto-pull problem (the live Daily Glimpse '
  + 'promo-spend data feeding this lever is current). Measured live against production '
  + 'org_events: the national promo calendar has covered every single day of 2026 with no gap '
  + '(overlapping windows back to the 2025-01-07 import), so the exogenous matched-day method '
  + '(dispatch-113.md) has no untagged "control" day left to compare a tagged day against, for '
  + 'any store. matchedLift() used to return an empty byStore with NO reason set in this case -- '
  + 'indistinguishable from "not enough weeks loaded yet," the opposite of the real problem. Now '
  + 'reports an honest, specific reason (\'no_light_days\' vs \'insufficient_matched_days\') and '
  + 'the panel shows exactly why instead of a generic, actively misleading fallback. 3 new tests. '
  + 'Full writeup + the owner-level methodology question this surfaces (flagged, not solved): '
  + 'memory/finding-promo-roi-near-universal-coverage-2026-12-13.md.'
]}
