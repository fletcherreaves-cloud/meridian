// @ts-nocheck
export default {version:'5.895', date:'2026-12-03', changes:[
  '**SAGE++ Tier 1 (new):** added `sage_findings`, a persisted-investigation table (loc-scoped ' +
  'RLS, service-role writes) — the in-app equivalent of this repo\'s own memory/finding-*.md ' +
  'files. First consumer: a new SAGE tool, `check_delivery_tax_rates`, reusing the exact ' +
  'already-tested delivery-reconciliation engine code (not a reimplementation) to check Uber ' +
  'Eats orders against each store\'s tax rate, with the same "measured pattern, not a confirmed ' +
  'error" caveat this session\'s own tax-reconciliation correction earned baked directly into ' +
  'the tool\'s output. Schema is live; the sage-chat Edge Function itself is not yet redeployed ' +
  '— ships through the normal review pipeline first. Full design: ' +
  'memory/plan-sage-plus-plus-2026-12-03.md.',
]};
