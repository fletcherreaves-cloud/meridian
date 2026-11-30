// @ts-nocheck
export default {version:'5.860', date:'2026-11-30', changes:[
  '**Fix: AAG "EOM Count Progress" tile frozen at "28 Not Started / imported Nov 17" for 13 ' +
  'days straight, even though real counting was happening.** `items_total`/`items_counted`/ ' +
  '`pct_counted` on `eom_count_status` are only ever recomputed by `qsrsoft-onhand-pull.mjs`\'s ' +
  'own upsert — the automated QSRSoft credential-login pull paused for compliance since ' +
  '2026-11-16 (CLAUDE.md\'s QSRSoft Operator Security Notice). The new local-watcher pipeline ' +
  'keeps `qsr_onhand` itself genuinely fresh, but nothing recomputed this table\'s rollup from ' +
  'it, so the tile kept showing the exact moment the pause took effect. `eom-dashboard.js`\'s own ' +
  'Scoreboard never hit this — it already computes progress live from `qsr_onhand` via ' +
  '`computeCountProgress`. This simplified AAG tile now does the same, so it can never show a ' +
  'different state than opening the dashboard would; `diagnosisStatus`/`commsStatus` (real human ' +
  'actions, no live equivalent) still come from `eom_count_status`. 3 new regression tests ' +
  'render the real `AtAGlance` → `EOMScoreboardTile` call site.',
]};
