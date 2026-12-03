// @ts-nocheck
export default {version:'5.890', date:'2026-12-03', changes:[
  '**Delivery Reconciliation panel (Test Kitchen):** a real UI over the Uber Eats payout-period ' +
  'derivation + per-order tax-check engine (v5.889) — payout periods with their real derived ' +
  'date range (or "Awaiting Order Detail" where the matching export hasn\'t been uploaded yet), ' +
  'per-order tax checks (right rate applied, actually remitted via Marketplace Facilitator), and ' +
  'which stores still need a tax rate on file. Multi-store selector. Also fixed the Uber Eats ' +
  'loaders themselves, which previously returned raw snake_case Supabase rows instead of the ' +
  'camelCase shape the engine functions expect — reloaded data silently failed every check until ' +
  'this panel surfaced it.',
]};
