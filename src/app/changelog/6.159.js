// @ts-nocheck
export default {version:'6.159', date:'2026-12-16', changes:[
  'Closed the panels three roles would GAIN under the bundles against the owner\'s LIVE saved roles (his earlier per-role '
  + 'trims are narrower than DEFAULT_ROLES, which is what the first subset test ran against). The migration dry run showed '
  + 'area_supervisor gaining 10 panels, vp 4 (including pay-rate-history) and om 1; it now shows ZERO gained panels for every role.',
  'New split bundles, each its parent minus only the named panels: B5b (no lfz-gap: AS, OM), B6b (AS: no my-reports/revenue/'
  + 'trend-report/yoy-trends), B6c (VP: no revenue), B8b (AS: no proj/forecast reports/exceptions), B8c (VP: no proj), B11b '
  + '(AS: no Planning), B12b (AS: compare only), B12c (VP: no opportunity-$). VP no longer carries the Pay bundle (B15): '
  + 'pay-rate-history is payroll-sensitive and the live VP does not see it; DO keeps it.',
  'The migration script\'s offline run now also prints the per-role before/after visible-panel counts and the gained panels, so '
  + 'the zero-gain result can be re-checked against any saved role list without touching the database.',
  'Tests: a frozen, de-identified copy of the live role shapes (ids, levels, permission booleans, disabledPanels only) pins the '
  + 'zero-gain result through the same code the script runs, plus the exact before/after counts, the payroll rule, and that the '
  + 'fix removed only the gained panels; the subset-of-DEFAULT_ROLES test is kept.',
]};
