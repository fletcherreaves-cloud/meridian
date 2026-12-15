// @ts-nocheck
export default {version:'6.138', date:'2026-12-15', changes:[
  'Fixed: 44689 (Lindsay)\'s January 2027 forecast had collapsed to $16,584 for the whole month '
  + '(~$535/day) -- owner-flagged, live, against a real early-ramp run rate of $8-9k/day. Root '
  + 'cause: forecastDay()\'s New Store Launch Plan short-circuit decided whether to use the '
  + 'Launch Planner\'s comparable-store ramp curve based on the store\'s real age AS OF TODAY, '
  + 'applied the same way to every forecast date -- correct for a near-term target, but once '
  + 'today\'s real age crossed the 21-day graduation window, EVERY future date silently fell '
  + 'through to the live model dispatch, including dates 2+ months out that new_store_launch_plan '
  + 'explicitly models (the table runs a full year past open). A brand-new store with only a few '
  + 'real trailing weeks has no good basis to extrapolate that far forward.',
  'Graduation is now date-aware: a target date beyond the graduation window from today stays on '
  + 'the launch plan\'s own curve regardless of the store\'s real calendar age; dates within the '
  + 'window keep the exact prior (tested) behavior. Measured: January 2027\'s total moves from '
  + '$16,584 to $233,400, matching the launch plan\'s own January curve ($233,422) almost '
  + 'exactly. 3 new regression tests cover the far-future/near-future/past-date cases.',
  'Also checked the owner\'s second report (31357 Pauls Valley / 10422 Atoka "barely moved") -- '
  + 'confirmed not a bug: new_store_launch_plan only has rows for 44689, so these two established '
  + 'stores are structurally unaffected by this code path. Their real January-vs-December swing '
  + 'is a substantial, defensible ~13-15% ($50-60k) seasonal dip matching last year\'s actual '
  + 'December-to-January decline (~19-20%) closely. Full writeup: memory/finding-launch-plan-'
  + 'graduation-date-aware-2026-12-15.md',
]};
