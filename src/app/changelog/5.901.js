// @ts-nocheck
export default {version:'5.901', date:'2026-12-04', changes:[
  'Doc/comment-only follow-up to v5.900\'s DoorDash reconciliation (no behavior change). Owner ' +
  'manually captured real per-store delivery-destination data from the DoorDash merchant portal ' +
  '(8 stores) to test three hypotheses for why some stores show disproportionate self-remit/' +
  'rate-mismatch flags; all three (cross-state delivery, Tinker AFB proximity, tribal land) were ' +
  'ruled out. The real pattern is ordinary county-convergence geography -- Harrah (34222) and ' +
  'Tecumseh (33704) sit where multiple county lines meet and show genuine cross-county delivery ' +
  'spread. Written up in `memory/finding-doordash-destination-sourcing-2026-12-04.md`, ' +
  'cross-referenced from the original reconciliation finding, and noted as a forward-looking ' +
  'risk-tiering comment next to `classifyDoorDashRateMismatch`.',
]};
