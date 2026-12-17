// @ts-nocheck
export default {version:'6.202', date:'2026-12-17', headline:'Daily Activity uploads load only complete quarter-hour days again; a part-day export is held back and named.', changes:[
  'A Daily Activity Report store-day must carry all of its quarter-hour rows to load. A day exported before it closed is now held back and named in the upload summary, the same way an hourly export already was. Owner decision: keep it quarter-hour required, for completeness and deeper analysis.',
  'Role bundles are now live: every role reads its panels from bundles, and the hold list keeps unfinished panels to admin and owner. The before-migration role config is saved in memory/ so it can be restored.',
]};
