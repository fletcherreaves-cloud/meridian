// @ts-nocheck
export default {version:'5.909', date:'2026-12-05', changes:[
  'New: The Bridge -- the 4th and last of the "Four Decks" role-based home screens (Game Plan/' +
  'The Patch/Shift Scoreboard already shipped), now the new default Curated Home front door for ' +
  'District/VP/Owner/Admin (`altitude:\'district\'`). District/company-wide rollups and cross-' +
  'store comparisons -- the things only the top of the role ladder wants first -- never a scaled-' +
  'up single-store dashboard: district sales/vs-LY/labor%/OSAT (dollar-weighted, same ' +
  'computePatchRollup() The Patch already proved, just given every store instead of one patch); ' +
  'Oklahoma vs Florida, the one real cross-state comparison this org has (reuses operator-' +
  'ledger.js\'s operatorRegions() unfiltered); every real patch ranked against every other ' +
  '(computePatchStandings() over the whole district); district-average Profit-Leak Index + ' +
  'Operational Coherence Score (the composite indices shipped yesterday, v5.907) with the real ' +
  'worst 3 stores and their own real verdict line -- "who needs coaching this week," a decision ' +
  'nothing else on this screen answers; a capped district-wide Needs Attention list; and a ' +
  'data-trust banner (reuses stream-freshness.js\'s worstStream(), nothing fabricated, nothing ' +
  'shown when every stream is healthy).',
  'Cascading-views, completing the chain The Patch\'s own memory doc predicted ("Bridge will ' +
  'embed The Patch the same way later"): clicking a patch in Patch Standings drills into that ' +
  'patch\'s own real The Patch (PatchPlanFormat); clicking a store in Needs Attention drills into ' +
  'that store\'s own real Game Plan (GamePlanFormat) -- one real drill-down per tier, composable, ' +
  'never a summary.',
  'No new rollup math written -- every number reuses an engine this app already shipped and ' +
  'proved at a different scope (patch-plan.js/operator-ledger.js/composite-indices.js/stream-' +
  'freshness.js); new file src/engine/bridge-home.js only widens the scope and summarizes. ' +
  'PatchStandingsCard gained an optional `onPick` (still non-clickable everywhere it already ' +
  'rendered) and RegionCard is now exported from operator-ledger-view.js, both for this reuse.',
  'VP/OM/DO (cascading-scope roles) keep defaulting to The Ledger as before; a plain owner/admin ' +
  'account with no operator identity set now lands on The Bridge instead of Checklist -- ' +
  'Checklist/Bullets/Narrative stay exactly as reachable as always, one click away via the ' +
  'format picker, never removed.',
  'No panel-registry entry -- same architecture as its three siblings: a format inside the ' +
  'existing `curated-home` panel (already `route:true`/`kind:\'nav\'`), not a separate panel.',
  'Design notes + why each tile earns its place: `memory/plan-the-bridge-front-door-2026-12-05.md`.',
]};
