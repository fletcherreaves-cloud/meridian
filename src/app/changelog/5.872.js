// @ts-nocheck
export default {version:'5.872', date:'2026-12-01', changes:[
  '**DAR-manual and Product Mix added to the local-watcher manual-upload pipeline, via two new ' +
  'dedicated tables rather than forcing them into the richer automated tables they\'d otherwise ' +
  'collide with.** `qsr_dar_manual` mirrors the manual Daily Activity Report export\'s own ' +
  'computed-ratio shape (OEPE/R2P/CTP/sales/GC/check) and is registered as a last-resort ' +
  'fallback source in `metric-source.js`\'s `oepe`/`r2p`/`sales`/`gc`/`avgCheck` chains — ' +
  'reachable the moment a day has nothing from any other source, same auto-first discipline ' +
  'every other metric already follows. `qsr_pmix_manual` keys on `(loc, date, item)` — no ' +
  '`price`, since the existing Product Mix parser never extracted one and this sidesteps ' +
  'guessing at a real export this agent hasn\'t seen — reachable via `ensureLazyFill` but not ' +
  'yet merged into the Pricing Engine\'s display (a real, scoped follow-on, not a silent gap). ' +
  'Three manual steps still needed before any of this actually flows: the new table DDL run ' +
  'against production, an `ingest-report` Edge Function redeploy, and a one-line local-watcher ' +
  'filter edit — none could run from this session (blocked as destructive actions). Full design ' +
  'and the shape-mismatch reasoning behind the dedicated-table choice: `memory/finding-manual-' +
  'pull-folder-expansion-2026-12-01.md`.',
]};
