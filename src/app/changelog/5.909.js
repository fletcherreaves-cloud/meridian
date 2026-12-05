// @ts-nocheck
export default {version:'5.909', date:'2026-12-05', changes:[
  'Forecasting Command Center Phase 2 -- the "exception rail" named in ' +
  '`memory/plan-forecasting-command-center-2026-11-04.md` §6, shipping real value before the ' +
  'full landing page exists. Phase 1 (the owner\'s own ported sales-comp and Labor%/TPPH forecast ' +
  'models, v5.614/v5.621) was confirmed already shipped before writing any new code.',
  'New engine `src/engine/forecast-exceptions.js` -- a pure union/selection layer over Phase 1\'s ' +
  'two already-shipped engines (owner-sales-forecast.js\'s REVIEW flag, owner-labor-tpph-' +
  'forecast.js\'s trend arrow). No new forecasting math, no new thresholds: "exception" is exactly ' +
  'what the plan doc specified -- a store whose current sales comp% crosses the owner\'s own 5pt ' +
  'review dial, or whose labor%/TPPH is trending up/down past his own slope dials (that model has ' +
  'no separate review flag -- the trend break IS its exception signal). Severity ranks the unified ' +
  'list by how many multiples of EACH metric\'s own dial the swing crosses, never a raw cross-' +
  'metric comparison of comp-points vs. TPPH units.',
  'New panel `src/views/forecast-exceptions.js` (route `forecast-exceptions`, kind:test-kitchen, ' +
  'section:forecasting from day one): metric icon, store, model value, swing + direction, and a ' +
  'plain-language reason line per row (CLAUDE.md\'s "say the number AND the decision"), ' +
  'LocationSelector scoping, and a one-click deep link into the Planning hub\'s Monthly tab -- the ' +
  'actual override UI stays the Monthly Targets editor\'s existing suggestion badge/click-to-edit ' +
  'cell (task #80); this panel only triages where to look. RoutePanelShell + LocationSelector ' +
  'dropdown variant, panel-contract compliant from day one.',
  '6 new tests on the union/severity/sort logic (`src/__tests__/dispatch-forecast-exceptions-' +
  '2026-12-05.test.js`), plus the shell-nav-snapshot/panel-registry census ratchets updated for ' +
  'the new Test Kitchen panel (17 -> 18) and route-panel count (69 -> 70).',
  'Full spec of what "exception" means, what it reuses, and the one judgment call (no separate ' +
  'review flag exists for Labor%/TPPH in the owner\'s own workbook, so the trend-arrow break is ' +
  'its exception signal): `memory/finding-forecast-exceptions-2026-12-05.md`.',
]};
