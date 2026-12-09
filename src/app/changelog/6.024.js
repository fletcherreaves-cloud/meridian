// @ts-nocheck
export default {version:'6.024', date:'2026-12-09', changes:[
  'Daybreak visual-design rollout, At A Glance 3rd pass (src/views/at-a-glance.js, ' +
  'src/components/PersonBadge.js, memory/plan-daybreak-rollout-2026-12-09.md). Pulled the real ' +
  'mockup spec directly from its source markup (project/Main.dc.html) rather than guessing from a ' +
  'screenshot. 1) StatusPill gained an optional `icon` prop ("check"|"clock"|"x", inline SVG, ' +
  'currentColor so it always matches the pill\'s own tone) -- omitted by default, so every ' +
  'existing call site across time-off.js/task-queue.js/admin.js/bulk-import.js (none of which ' +
  'pass it) renders byte-identical to before; verified by reading every call site first, not ' +
  'assumed. Wired into 2 real spots: VisitReadinessTile\'s band pill (good=check/watch=clock/' +
  'at-risk=x) and EOMScoreboardTile\'s "N ready" pill (clock). 2) Of the 7 front-door "stat card" ' +
  'tiles the 2nd pass explicitly left alone (NeedsYouTodayTile, VisitReadinessTile, ' +
  'TrackingToPlanTile, CoachingLoopTile, SageRunsTile, ToleranceRollupTile, ' +
  'ManualPullTriggersTile -- the 7 ids in the configurable DEF_SECS front-door section), only ' +
  'ONE genuinely matches the mockup\'s single-dominant-number "balance card" shape: ' +
  'VisitReadinessTile (one readiness score/100). Restyled it for real: Eyebrow label added above ' +
  'the store name, hero number 36px/800 -> 52px/900 with -0.03em letter-spacing (mockup\'s own ' +
  '56px/900), a proper 16px/600 "/100" unit label beside it on the baseline (was 11px "/100 ' +
  'band:"), progress bars thickened 6px/3px-radius -> 8px/5px-radius to the mockup\'s exact spec, ' +
  'and the card radius upsized 12 -> 18 LOCALLY on this one tile only -- a deliberate, flagged ' +
  'local inconsistency with the shared radius:8/12 convention the rest of the app (including the ' +
  'other 6 front-door tiles right beside it) still uses, not a token change. The other 6 were ' +
  'checked and left alone with the reason recorded in the code at each one: NeedsYouTodayTile is ' +
  'a list of findings with no single number; ToleranceRollupTile/ManualPullTriggersTile are a ' +
  'red/yellow count split (picking one to feature would hide the other); TrackingToPlanTile is 5 ' +
  'deliberately co-equal paces (hourly/daily/weekly/monthly/YTD); CoachingLoopTile is a ' +
  'baseline->result TRANSITION, not a single stat; SageRunsTile is a run list. 3) Checked every ' +
  'full-card-per-row list in the file against the mockup\'s thin border-top row separator and ' +
  'found two real candidates (the Store Leaderboard\'s top3/bottom3 rows, the Action Checklist) ' +
  '-- both declined, with the reason recorded in the code: in both, the per-row background tint ' +
  'IS the information (rank-based green/red, priority-based red/amber/plain), not decoration, so ' +
  'swapping to a thin top-border would lose that cue, not just restyle it. The other list rows in ' +
  'the file (NeedsYouTodayTile/SageRunsTile/ToleranceRollupTile/ManualPullTriggersTile item rows, ' +
  'the Service/Controls metric rows) already use a thin `borderBottom` separator -- already ' +
  'matched, nothing to do. 4) DateChip: no genuine fit found. The closest candidate (the Lock ' +
  'Deadlines strip -- each deadline really is a dated event) is a dense single-line horizontal ' +
  'strip, not vertical rows, so a 40px two-line chip would force it onto multiple lines -- the ' +
  'exact mobile-density regression the panel contract\'s mobile rule warns against. Left as plain ' +
  'text, reasoning recorded in the code rather than inventing a row that isn\'t there. ' +
  'Presentation only -- no data-fetching, metric math, or business-rule changes. npm run build ' +
  'clean, eager-payload budget 786.55 KB of 850 KB (was 786.29 KB in v6.022 -- effectively flat), ' +
  'full vitest suite green (1090 files / 10343 tests).',
]}
