// @ts-nocheck
export default {version:'6.035', date:'2026-12-10', changes:[
  'Fixed "N stores missing this week\'s projection commit" (At A Glance checklist) never ' +
  'clearing after a real commit. Owner reported it still read "28 due" right after committing ' +
  'all 28 stores; a direct Supabase read confirmed the commit itself fully succeeded (all 28 ' +
  'forecast_commits rows present for the real target week, timestamped minutes earlier) — this ' +
  'was purely a stale-UI bug, not a failed commit or user error. Root cause: App.js loads ' +
  'weeklyCommittedLocs (the state the checklist and the Projections "X/Y" stat both read) ONCE ' +
  'at session start and never again; ProjectionWorkflow\'s "🔖 Commit this week" button ' +
  '(commitWeekForAllStores, src/features/projections.js) writes the real commit to Supabase and ' +
  'refreshes only its OWN local Drift panel rows, with no path back up to App.js\'s copy. Fixed ' +
  'by pulling the load into its own refreshWeeklyCommits callback (App.js) and passing it down ' +
  'as a new onWeeklyCommitted prop, called right after a successful commit — the checklist now ' +
  'clears immediately instead of requiring a full app reload. npm run build clean, eager-payload ' +
  'budget 786.61 KB of 850 KB (flat). Full vitest suite green (1091 files / 10348 tests; the one ' +
  'unrelated happy-dom fetch-abort flake from the prior pass re-confirmed, not re-investigated).',
]}
