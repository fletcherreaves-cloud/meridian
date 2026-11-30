// @ts-nocheck
export default {version:'5.862', date:'2026-11-30', changes:[
  '**Fix: Action Checklist\'s "LifeLenz Attendance is 9 days old" survived a hard refresh** — ' +
  'the backend was genuinely fresh (2 days old; the real GitHub Action ran successfully the day ' +
  'before). Root cause: `at-a-glance.js`\'s `worstAuto` memo (the #171 fix\'s shared per-stream ' +
  'freshness check) hand-listed the 10 `STREAMS` dsFields that existed when it was written. ' +
  '`stream-freshness.js`\'s `STREAMS` array has grown to 29+ entries since — `lifelenzAttendance`, ' +
  '`scheduleVariance`, `complianceAudit`, and more — none of which were ever added to that list, ' +
  'so React never re-ran the memo when one of them changed without a tracked field also ' +
  'changing in the same render. Same #171 failure mode, reintroduced by every stream added to ' +
  '`STREAMS` since without updating this list. Fix: derive the dependency array from `STREAMS` ' +
  'itself (`STREAMS.map(s=>ds?.[s.dsField]?.length)`) so this bug class cannot recur a third ' +
  'time from the same cause. Regression test reproduces the exact two-render staleness; verified ' +
  'it fails on pre-fix code and passes on the fix. Also investigated (not a bug): the separate ' +
  '"missing this week\'s projection commit" item, re-pointed to the new `forecast_commits` ' +
  'table (2026-11-09) — it correctly reads 0 rows because the old Week/Month Lock the owner used ' +
  'is a different, still-functional system this checklist item no longer watches.',
]};
