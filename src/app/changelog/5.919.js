// @ts-nocheck
export default {version:'5.919', date:'2026-12-05', changes:[
  'Fixed a real crash-then-recover on a cold ?panel=curated-home deep link, found by Osei while ' +
  'verifying v5.918\'s cloud-data-race fix: getLatestBriefDate (src/features/morning-brief.js) ' +
  'read ds.laborRows/ds.ctrlRows/ds.peaksSvcRows/ds.qsrActSummaryRows directly, with no guard ' +
  'for the brief window before App.js\'s data hydration finishes and `ds` is still null. ' +
  'computeMorningBrief already guards this exact race with `ds = ds || {}`, but ' +
  'CuratedHomePanel calls getLatestBriefDate FIRST (its useState initializer), so that existing ' +
  'guard never got a chance to protect this call site. Added the identical guard to ' +
  'getLatestBriefDate itself -- same bug class as v5.917\'s inventory.js fix.',
  'New regression test (dispatch-curated-home-null-ds-crash-2026-12-05.test.js) mounts the real ' +
  'getLatestBriefDate and CuratedHomePanel with ds:null -- confirmed it fails against the ' +
  'pre-fix code (reproduces the exact crash) and passes against the fix.',
]};
