// @ts-nocheck
export default {version:'6.079', date:'2026-12-12', changes:[
  'GM Monthly Recap: fixed Labor %/OEPE/KVS/Cash +/- to match the owner\'s own manual Operations '
  + 'Report/Controls reconciliation (store 10034/Bonifay, November 2026) -- these four now read '
  + 'from the manual Ops Report/Controls upload first (the exact source the owner reconciles '
  + 'against by hand today), falling back to the normal auto-pulled cloud chain only for a month '
  + 'nobody manually uploaded. OEPE/KVS confirmed within 1s of the owner\'s figures; Cash +/- '
  + 'matched exactly; Labor % is within 0.32pp (a sales-weighted variant was tried and read '
  + 'further off, not closer, so the plain day-mean stays the better of the two -- the residual '
  + 'gap is flagged as still open, not forced to match). All percents on the form now render to '
  + '2 decimals.',
  'GM Monthly Recap: "Cash Minus (month)" relabeled to "Cash +/-" (wording only, owner ask -- the '
  + 'underlying metric/id is unchanged). "Second Side % (above goal)" relabeled to "KVS Healthy '
  + 'Usage" and now auto-populates from the same KVS Healthy Usage metric At A Glance already '
  + 'shows, instead of manual entry -- target is 90% (matching At A Glance\'s own displayed '
  + 'figure), not a confirmed workbook figure, flagged for owner confirmation before a real payout '
  + 'relies on it.',
  'GM Monthly Recap: added "Digital % Trans (vs last month)" -- this month\'s digital-%-of-sales '
  + 'minus last month\'s, to 2 decimals, scored as a plain hit/miss against flat-or-improved. '
  + 'Sourced from daily_glimpse_daily only (ds.digitalAppRows\' own pull stays paused under the '
  + 'QSRSoft Operator Security Notice).',
  'GM Monthly Recap: added Settle/Unsettle -- once a month\'s PAC has come back and the GM has '
  + 'been paid, "Settle" freezes that month\'s numbers permanently (every auto/visit/manual field '
  + 'locks, inputs render read-only, Refresh/Save/Settle hide behind an explicit "Unsettle" '
  + 'action). Before this, every recap re-derived from whatever the underlying data streams held '
  + 'at the moment the page loaded, so a later correction/backfill could silently move an '
  + 'already-paid-out month\'s numbers. Also added a "Refresh" button that re-pulls the saved row '
  + 'and re-runs the live computation on demand (hidden once settled, since a settled month has '
  + 'nothing left to refresh).',
]};
