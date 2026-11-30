// @ts-nocheck
export default {version:'5.861', date:'2026-11-30', changes:[
  '**Fix: EOM digest email reading the same dead `eom_count_status` rollup as the AAG tile ' +
  '(v5.860).** `scripts/eom-digest-send.mjs`\'s `buildStoreRows()` read ' +
  '`classStatusesFromStatusAndLog(status, log)` for every store\'s per-class (food/condiment/ ' +
  'paper/nonproduct) counting status — frozen since the 2026-11-16 compliance pause for the same ' +
  'reason as the AAG tile. Verified live: `buildStoreRows(\'2026-11\', ...)` returned all 28 ' +
  'stores at 0%/not_started before the fix; after, Ardmore-Broadway showed 95.8%/97.3%/84.4%/ ' +
  '81.8% in-progress across classes, matching real `qsr_onhand` activity the same day. New ' +
  '`classStatusesFromOnHand(prog)` computes the same per-class statuses live from ' +
  '`computeCountProgress` (same engine v5.860 wired into the AAG tile) whenever a store has ' +
  'on-hand rows loaded, falling back to the old status/log read only when it has none; ' +
  '`completedAt` similarly now prefers `prog.fullCountDate` when food+condiment are both ' +
  'complete. 6 new tests.',
]};
