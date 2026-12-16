// @ts-nocheck
export default {version:'6.179', date:'2026-12-16', headline:'LifeLenz roster sync no longer reports a merged duplicate as an unsaved row.', changes:[
  'Store 33704 now saves its roster (59 people, up from none). The one remaining line was two roster entries for the same person, merged into one on purpose, but the new save check counted it as lost and failed the sync. Duplicates are now merged before the count, so the check only fails when a real person fails to save.',
]};
