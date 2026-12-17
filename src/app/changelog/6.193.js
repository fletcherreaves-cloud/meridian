// @ts-nocheck
export default {version:'6.193', date:'2026-12-17', headline:'One target lookup now picks targets by the date you view, and the Daily targets tab reads the yearly total-day targets from the new year.', changes:[
  'One target resolver (src/engine/target-resolver.js, resolveTarget(loc, date, metric, lens)), phase 1 of req-1797474900003. The month and year come from the date viewed, never the newest upload. '
  + 'Lenses: plan (monthly sheet), bonus (yearly bonus fields), peak (yearly per-peak and 3-peak), day (yearly total-day), yearly (annual-cadence fields). No lens ever falls back to another.',
  'Bonus labor, bonus FOB and bonus OEPE come only from the yearly fields. A monthly bonus value that differs from the yearly one is returned in flags (monthly-bonus-differs) and not used; target_overrides apply by scope as before.',
  'A blank target stays null: the two stores that are not on the delivery platforms get null for delivery targets, never 0 and never a built-in default.',
  'Targets vs Actual, Daily tab (owner decision D8): from 2027-01-01 the OEPE, KVS and Parked targets are the yearly total-day targets; earlier dates and the Daily metrics with no yearly field are unchanged.',
  'Nothing else switches screens yet. scripts/target-resolver-side-by-side.mjs runs every store, date and metric through the resolver and the seven old paths and explains each difference; the 14-day side-by-side comes before any other screen moves.',
]};
