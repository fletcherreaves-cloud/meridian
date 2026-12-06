// @ts-nocheck
export default {version:'5.946', date:'2026-12-06', changes:[
  'Panel retirement: lfz-gap ("LifeLenz Gap") RETIRED, consolidated into lifelenz-bridge ("MBI vs ' +
  'LifeLenz Accuracy") -- owner decision, live, 2026-12-06, per the master RBAC/panel-readiness ' +
  'audit\'s §4.7 finding (memory/master-rbac-release-recommendation-2026-12-05.md). Both panels ' +
  'answered the same question (Meridian vs LifeLenz forecast accuracy) through two independently-' +
  'maintained code paths; lfz-gap had already drifted into a wrong number once in production (the ' +
  '2026-10-16 live-recompute fix) before being caught and fixed, and lifelenz-bridge\'s own Accuracy ' +
  'mode (dispatch #105 Part 2) is the more carefully leak-free design -- it compares two ' +
  'independently-RECORDED numbers (forecast_snapshots for Meridian, the auto-pulled ' +
  'lifelenz_schedule for LifeLenz) rather than live-recomputing one side via forecastDay against a ' +
  'manually-uploaded Labor Analysis file, the exact mechanism that produced lfz-gap\'s drift.',
  'What was removed: the LifelenzGapPanel component and its header comment (src/features/' +
  'lifelenz.js), its App.js state/dispatch/render wiring (showLFZGap and the LifelenzGapPanel ' +
  'import), and its dedicated test file (dispatch-lifelenz-gap-live-recompute-2026-10-16.test.js). ' +
  'panel-registry.js\'s lfz-gap entry stays (kind:\'test-kitchen\' -> kind:\'internal\') rather than ' +
  'being deleted outright -- the same "harvest, retire the id in place" pattern every other merged-' +
  'away panel in this registry already uses (feature-requests/time-punches/eom-summary/top-bottom/' +
  'count-cycle/fob-eom/calendar-manager) -- so a stale onOpenModal(\'lfz-gap\') call (an old Test ' +
  'Kitchen click, a cached SAGE ticket reference, etc.) redirects straight to lifelenz-bridge\'s tab ' +
  'instead of silently no-opping.',
  'What was NOT ported: lfz-gap\'s one real capability lifelenz-bridge\'s Accuracy mode doesn\'t ' +
  'reproduce -- an all-stores-at-once ranking table (Meridian-wins/LifeLenz-wins tally, sortable by ' +
  'gap/$ impact) plus a pre/post-Sep-2025-LifeLenz-cutover era split. Deliberately not carried over: ' +
  'it\'s built on exactly the manual-upload + live-recompute pattern this retirement removes, and ' +
  'already ran against CLAUDE.md\'s "auto/emailed-first" standing rule (ds.laborRows is last-resort-' +
  'fill manual data, not an auto-pulled stream). A cross-store rollup is a legitimate future ask, but ' +
  'belongs as a new mode on Accuracy\'s own leak-free sources, not a port of the retired code.',
  'Test fallout fixed in the same pass: panel-registry.test.js\'s dispatch/registry sync checks (kept ' +
  'the registry entry rather than deleting it, per above); ratchet-modal-backdrop-bypass.test.js\'s ' +
  'hand-rolled-backdrop CEILING (38 -> 37, LifelenzGapPanel\'s own position:fixed/inset:0/rgba(0,0,0,' +
  '.82) backdrop is gone, not converted); shell-nav-snapshot.test.js\'s Test Kitchen census ratchets ' +
  '(17 -> 16) and its EXPECTED/HIDDEN_WHEN_DENIED icon-ownership sets (📊\'s only remaining owners, ' +
  'Org Summary and Performance Trends, are both perm analytics.district, so 📊 now correctly joins ' +
  'that denial\'s hidden-icon set too).',
  'Full suite 1001 files / 9218 tests passing (5 unrelated timeouts on the first run were confirmed ' +
  'environmental -- heavy concurrent CPU contention from other sessions on this shared box -- by ' +
  're-running each in isolation clean). Build clean; eager payload 741.37 KB gzipped, within the ' +
  '850 KB budget.',
]};
