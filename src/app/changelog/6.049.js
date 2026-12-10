// @ts-nocheck
export default {version:'6.049', date:'2026-12-10', changes:[
  'Share button on printed reports (Sous Chef rollout) -- the existing app-wide "📸 Share" ' +
  'button (RoutePanelShell, shipped 2026-09-01) shares the LIVE panel UI; it does nothing for a ' +
  'panel\'s own printed report, the formatted HTML document several panels hand to printHtml() ' +
  'specifically to print/PDF. printHtml() grew an opt-in `opts.share:{title}` (NOT a default -- ' +
  'it has 63 call sites across 37 files, this rollout touches 7 of them) that adds a "📤 Share" ' +
  'button to the print overlay, reusing the exact same capturePanelScreenshot/shareFileOrSave ' +
  'primitives the existing screenshot button already uses. Wired into: Food Cost/FOB EOM\'s ' +
  'troubleshooter report, Performance Reviews\' printReview + printCheckpoint, Smart Targets\' ' +
  'scoped (store/patch/state) printReport, and Visit Readiness\' district/scope audit report + ' +
  'per-store coaching one-pager. GM Monthly Recap had no print/export affordance at all (measured ' +
  '-- grepped the file) so it gets a lighter plain-text Share instead (shareOrCopy, extended to ' +
  'fall back to clipboard-copying text when there is no url, same backward-compatible shape as ' +
  'before for Count Cycle/EOM Scoreboard\'s existing url-based calls). Deliberately left out: ' +
  'printBlankForm (blank template, no data) and the Shift Manager Store Report (a different ' +
  'report type) in performance-reviews.js, GM Monthly Recap\'s Year Tracking tab, and the other ' +
  '~32 files\' ~58 remaining printHtml() call sites app-wide -- a named, bounded first slice, not ' +
  'an app-wide sweep. Full scope + what was deliberately left out: ' +
  'memory/project-share-print-reports-2026-12-10.md.',
]}
