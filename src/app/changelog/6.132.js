// @ts-nocheck
export default {version:'6.132', date:'2026-12-15', changes:[
  'UI/UX review (automated screen-by-screen pass, 2026-12-15), item 9: a store header read '
  + '"#31357, , OK" — missing city, with the state only reading correctly there by coincidence '
  + 'with the header\'s own \'OK\' fallback. Root cause, measured directly: pipeline.js\'s '
  + 'buildStore sourced `state` from STORE_COORDS, which has only ever carried lat/lon/tz — '
  + '`state:sc2.state||\'\'` was \'\' for literally every one of the 27 real stores, FL included, '
  + 'so an FL store\'s header would have silently shown "OK" too (not just a cosmetic gap — '
  + 'actively wrong information). Fixed to read the real, already-populated '
  + '`INV_ORG_COORDS[loc].state` instead (confirmed present and correct for all 27 stores). '
  + 'store-analytics.js\'s header no longer leaves a dangling ", " when a store genuinely has '
  + 'no city on file (city itself is left as-is — no reliable, unambiguous city-name source '
  + 'exists to derive one from; inventing a wrong city would be worse than omitting it).',
  '5 new tests (dispatch-store-header-city-state-2026-12-15.test.js): confirms STORE_COORDS '
  + 'never carried state/city/addr (the root-cause measurement, not just the symptom), that '
  + 'buildStore now returns the real state for an OK store (31357) and an FL store (6178), and '
  + 'the header string shape both with and without a city.',
]}
