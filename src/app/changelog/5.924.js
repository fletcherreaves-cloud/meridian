// @ts-nocheck
export default {version:'5.924', date:'2026-12-06', changes:[
  'Time Off: wired the district/patch-tier (AS/OM/DO) approval fallback that had been built and ' +
  'tested but never called. A requester with no single store and no explicit person override ' +
  'now resolves their approver through the real reports-to graph before falling back to the ' +
  'org-wide default, matching the schema\'s own documented design. Low real-world effect today ' +
  '(the underlying org-chart data for OMs is not populated yet), but the plumbing is correct and ' +
  'activates automatically once it is -- no further code change needed then.',
  '5 new tests in src/__tests__/time-off-engine.test.js (33 total for the Time Off engine).',
]};
