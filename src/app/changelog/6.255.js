// @ts-nocheck
export default {version:'6.255', date:'2026-12-18', headline:'Home no longer loads register-audit and LifeLenz people data it never shows, so it opens lighter on a phone.', changes:[
  'Register Audit rows are loaded only when a screen that uses them opens (the Register Audit tab and tile, Data Manager). Home used to fetch tens of thousands of them in the background once it settled. The four meal and manual-refund metrics keep their other sources on Home and lose only the deepest-history fallback.',
  'LifeLenz Compliance Audit, Employee Performance and Payroll Readiness are no longer loaded at startup. Labor Tools opens them on demand (with a Loading note while they arrive) and Signals asks for the compliance rollup when its metrics are used.',
  'Data freshness for those two streams now comes from a one-row "newest date" check each, so the Stream Health and Data Manager verdicts are unchanged without reading the rows.',
  'The saved offline snapshot no longer stores those four deferred fields and ignores them when restoring an older one, so it is much smaller and restores faster. The "Manual Pull Needed" tile on Home only sees Security Events register-audit flags after Register Audit data has been loaded in the session.',
]};
