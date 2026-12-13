// @ts-nocheck
export default {version:'6.107', date:'2026-12-13', changes:[
  '**Panel Readiness: 5 panels promoted out of hiding** (owner review, dec-panel-readiness-' +
  'promotions) — GM Letters, Historical Sales Anomaly Scanner (renamed from Anomaly Scan), ' +
  'What Happened? (renamed from Why Engine), Priority Actions, District Lens. Promotion is ' +
  'more than a kind: flip when a panel is ALSO listed in constants.js\'s OPTIONAL_PANELS ' +
  '(Panel Manager toggle list) — found and fixed that gap here: all 5 removed from that list ' +
  'too, so they are not left double-registered (a stale toggle entry that, for anyone who\'d ' +
  'previously switched its panelVis on, would double-render the panel).',
  '**9 panel renames** (owner review, dec-panel-readiness-renames): Anomaly Scan -> ' +
  'Historical Sales Anomaly Scanner, Why Engine -> What Happened?, Loss Prevention Summary -> ' +
  'Controls Summary, Spot-Check Ruler -> Weekly Inventory Check, Date-Range Report -> Daily ' +
  'Performance Scorecard, Inventory -> On-Hand and Product Usage, Signals -> Intelligence ' +
  'Signals (AI), and the nav-label/on-screen-title mismatch fixed for two panels at once: ' +
  '"Market Intelligence" (sidebar) opening a panel titled "Location Intelligence" and ' +
  '"Forecast Brief" (sidebar) opening a panel titled "Intelligence Brief" both now read the ' +
  'same name in both places — "Market Intelligence (AI)" and "Performance Brief (AI)". One ' +
  'rename (FOB Reference Table vs. Targets vs Actual) held pending owner clarification — the ' +
  'owner\'s description of what to rename didn\'t match the panel asked about.',
  '**Workflow Guide help page re-gated on real permissions, not role level** (dec-panel-' +
  'readiness-workflow-help-split). The WEEKLY/MONTHLY sections (locking a projection) used to ' +
  'gate on a role-level cutoff (level<=4) as a proxy for "upload/projection-capable" — ' +
  'measured against the real permission grid and found real drift: level<=4 showed those ' +
  'steps to `manager` (data.upload:false, can\'t actually do them) and hid them from ' +
  '`area_supervisor`/`gm` (data.upload:true, genuinely can). Re-gated on the real ' +
  '`projections.own` permission (true only for admin/owner/vp/do, matching the owner\'s own ' +
  '2026-11-07 "DO/VP and above" call); the AS-NEEDED automation-candidates section now checks ' +
  '`data.upload` instead.',
]};
