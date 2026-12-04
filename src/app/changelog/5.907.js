// @ts-nocheck
export default {version:'5.907', date:'2026-12-04', changes:[
  'Built the two composite-index differentiators named in `memory/vision-and-roadmap.md` ' +
  'Workstream E (written 2026-07-21) and flagged by the 2026-12-04 strategic review as having ' +
  'quietly fallen through the cracks for ~4.5 months: the Profit-Leak Index (waste + discount + ' +
  'cash over/short + overtime) and the Operational Coherence Score (speed + labor + accuracy).',
  'New engine: `src/engine/composite-indices.js`. Same transparent, per-store top-driver ' +
  'treatment as Visit Readiness -- no number ships without its exact driving legs, their basis ' +
  '(store target vs district benchmark), and a plain-language verdict next to the numbers, ' +
  'never instead of them. No new ingestion: every leg already flows through metric-source.js\'s ' +
  'auto-first resolver (waste/discount/cash O/S/overtime) or reuses visit-readiness.js\'s already-' +
  'tested SPEED/ACCURACY specs and `subScore` scoring engine directly (now exported for this).',
  'Profit-Leak Index weights its 4 legs by each leg\'s OWN measured dollar share of the store\'s ' +
  'total leak over a 90-day window -- a computed weight, not an editorial percentage -- and ' +
  'scores discount/cash-O/S/overtime against a TRUE district Σ$÷Σ$ benchmark (never a mean of ' +
  'per-store ratios) via a new `districtDollarBenchmarks`/`sumRatioLeg` pair. Cash O/S sums |$| ' +
  'per day so an over-day and a short-day of equal size don\'t net to a false zero.',
  'Operational Coherence Score weights speed/labor/accuracy equally (1/3 each) -- the only ' +
  'defensible default with no correlation study behind an uneven split -- and separately reports ' +
  'whether the three areas actually move together (an "aligned" flag + best-worst spread) rather ' +
  'than baking an unproven alignment penalty into the score itself.',
  'New panel `src/views/composite-indices.js` (route `composite-indices`, kind:test-kitchen per ' +
  'the standing promotion rule, section:analytics): a two-tab ranked list with per-store ' +
  'expandable breakdowns, LocationSelector scoping, and RoutePanelShell chrome -- panel-contract ' +
  'compliant from day one.',
  '15 new tests on the composite math alone (`src/__tests__/composite-indices.test.js`), ' +
  'including a direct proof that the district benchmark is a true Σ/Σ (not a mean of per-store ' +
  'ratios): two stores with wildly different ratios at wildly different dollar volumes produce ' +
  'the dollar-weighted truth, never the naive 50/50 average.',
  'Full formula, weight rationale, and honesty caveats (what IS and is NOT a proven correlation ' +
  'here): `memory/finding-composite-indices-2026-12-04.md`.',
  'Renumbered from v5.906 to v5.907 during the merge with main -- 5.906 was taken minutes earlier ' +
  'by a concurrently-merged PR (Vera\'s DT/Speed-of-Service finding, #2156), same version-collision ' +
  'pattern this file\'s own `strategic-review-2026-12-04.md` work already hit once today.',
]};
