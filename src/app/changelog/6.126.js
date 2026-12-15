// @ts-nocheck
export default {version:'6.126', date:'2026-12-14', changes:[
  'Systematic sweep for every remaining qsr_daily_activity/qsr_daily_activity_rollup/ '
  + 'qsr_cash_sheet reader never wired through withDarAutoFallback (CLAUDE.md\'s new '
  + 'standing-fact rule on the DAR pause mandates this before writing up any future blank-tile '
  + 'finding) -- the two earlier same-day fixes (loadQsrActSummary, At-A-Glance\'s ctrlAuto) '
  + 'were found reactively from owner screenshots, not from an exhaustive audit. This is that '
  + 'audit. 6 real gaps found and fixed, 2 genuine open gaps flagged (no fabrication). Full '
  + 'writeup: memory/finding-dar-pause-fallback-wiring-sweep-2026-12-14.md.',
  'loadDailySales (src/lib/supabase.js) -- the widest-blast-radius gap: Yearly Projections\' '
  + 'Sales Pace view (its ONLY source for YTD actual/month sales) and Smart Targets\' sales '
  + 'metric fallback fetch. Old code returned as soon as qsr_daily_activity_rollup had ANY '
  + 'rows for the window -- true of every real caller here (window always wide enough to '
  + 'include pre-pause days) -- so withDarAutoFallback, which only engages on a genuinely EMPTY '
  + 'tier-1 input, never ran. Restructured to fill only the genuinely-missing tail (newest date '
  + 'rollup covers through today), never double-counting an already-covered day.',
  'loadVisitDAR (Graded-Visit Predictor operational context) and three view-layer readers -- '
  + 'store-analytics.js\'s DaypartPaceCard (always targets today/yesterday, i.e. inside the '
  + 'pause for its entire duration), morning-brief.js\'s TodayPaceCard own-fetch path (runs '
  + 'whenever the owner picks a Morning Brief date the shared darRows doesn\'t cover -- the one '
  + 'case the 2026-12-10 useBriefDarByLoc fix in the same file didn\'t reach), and '
  + 'labor-tools.js\'s StoreKBEditor Primary Daypart auto-pull -- all wired through '
  + 'withDarAutoFallback, each scoped to its own store/date/hour-slot window. Fields with no '
  + 'fallback equivalent degrade honestly to 0/undefined, never fabricated.',
  'sage-chat\'s query_labor_summary tool now names its one genuinely unfixable gap explicitly: '
  + 'the Act-vs-Need staffing figure has no fallback (total_needed_hours exists nowhere but '
  + 'qsr_daily_activity_rollup -- neither LifeLenz DAR nor dar_rows computes a needed-hours '
  + 'baseline), so an empty window now returns an explicit note instead of a silent null.',
  'Flagged, not fixed (no honest fallback exists): Projections\' QSRSoft proj_sales_dollars '
  + 'baseline -- documented in place why this stays an acknowledged gap.',
  '8 new tests across 2 files (dispatch-dar-pause-fallback-sweep-2026-12-14.test.js, '
  + 'dispatch-dar-pause-fallback-sweep-views-2026-12-14.test.js) -- real production code/'
  + 'components rendered against a mocked Supabase client, proving real fallback data reaches '
  + 'the consumer, not just that the code compiles. DaypartPaceCard/TodayPaceCard added to their '
  + 'files\' existing export lists (were previously unexported).',
  'npm run build clean. Full suite passing.',
]}