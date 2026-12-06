// @ts-nocheck
export default {version:'5.922', date:'2026-12-06', changes:[
  'Time Off: real Approval Routing admin editor (was read-only). Add/remove an org-wide ' +
  'default, a store override, or an individual-person override, each with a step order and an ' +
  'optional escalation hour count. This was the single most load-bearing gap in v5.921 -- the ' +
  'whole approval-chain feature (resolveApprovalChain / time_off_approval_steps) had no way to ' +
  'actually populate time_off_approval_routing. A banner now flags plainly when no org-wide ' +
  'default exists yet, rather than an admin discovering that by submitting a test request.',
  'Entry chunk unchanged (1534.3 KB / 457.7 KB gzipped); the Time Off lazy chunk grew from 25.5 ' +
  'to 29.8 KB gzipped-equivalent for the new editor.',
]};
