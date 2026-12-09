// @ts-nocheck
export default {version:'6.025', date:'2026-12-09', changes:[
  'Daybreak visual-design rollout, At A Glance 4th pass (src/views/at-a-glance.js, ' +
  'memory/plan-daybreak-rollout-2026-12-09.md). The 3rd pass left 6 front-door "stat card" tiles ' +
  'alone because none fits the mockup\'s single-dominant-hero-number "balance card" shape -- that ' +
  'call stands. This pass re-checked each one for smaller, genuine Daybreak conversions the ' +
  'tile-level "left alone" note didn\'t cover. Real conversions, 3 of 6 tiles: ' +
  '1) ToleranceRollupTile\'s metric-row red/yellow badges (plain bold colored text, no pill shape ' +
  'at all) -> StatusPill (tone crit/warn). The headline red/yellow SPLIT stays a stat number, ' +
  'correctly -- that\'s the hero-number call already made and still correct, not re-litigated. ' +
  '2) SageRunsTile\'s per-run success/failure dot (hardcoded #10b981/#ef4444) -> StatusPill ' +
  '(OK/Failed, tone good/crit, icon check/x). 3) CoachingLoopTile\'s verdict word (Improved/' +
  'Worse/No change, hardcoded hex) -> StatusPill (tone good/crit/warn, icon check/x/clock); the ' +
  'adjacent baseline->result pct pair now sources its color from the same token the pill uses ' +
  'instead of a second hardcoded hex, so the two can never drift out of sync. Checked and left ' +
  'alone, with the specific reason recorded in a comment at each tile\'s own definition: ' +
  'ManualPullTriggersTile (per-row severity is a plain color dot with no text badge to convert -- ' +
  'forcing a StatusPill there would mean inventing a label that isn\'t in the markup today, not ' +
  'converting one that is); NeedsYouTodayTile (severity only colors a dollar figure, the same ' +
  'stat-number idiom used everywhere else in the file, not a text badge; confirmed against the ' +
  'real attention-feed item shape that no item carries a date field for DateChip to attach to); ' +
  'TrackingToPlanTile (no badges at all; its border-right column dividers are the correct idiom ' +
  'for 5 side-by-side cells, not a mismatch with the vertical-list row-separator convention). All ' +
  '6 tiles\' row/cell separators were independently re-checked and are already consistent with ' +
  'the rest of the file. Presentation only -- no data-fetching, metric math, or business-rule ' +
  'changes. npm run build clean, eager-payload budget 786.55 KB of 850 KB (unchanged from v6.024 ' +
  '-- these conversions reuse an already-loaded component), full vitest suite green (1090 files / ' +
  '10343 tests).',
]}
