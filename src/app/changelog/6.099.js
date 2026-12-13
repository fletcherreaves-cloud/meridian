// @ts-nocheck
export default {version:'6.099', date:'2026-12-13', changes:[
  'Panel Readiness Triage Batch 3 -- Leaderboards\' GC-vs-LY ranking showed "🔰 New store" next '
  + 'to literally every location, not just genuinely new ones (owner report). Root cause: '
  + 'lyQuality()/firstRealTradingDate() (engine/vs-ly.js) look for a store\'s real grand-opening '
  + 'in ds.qsrActSummaryRows (App.js\'s own eager-load default: only 60 days) with ds.laborRows '
  + 'as fallback -- but laborRows is ALSO only eager-loaded 400 days by default, and '
  + 'store-dash.js\'s RankingTab (the real component behind Leaderboards) never called '
  + 'ensureLazyFillWide(\'laborRows\') -- the exact tier the Records panel ("Best Day Sales," '
  + '2026-09-15) already uses for the identical "needs real 2022+ depth" need -- to get real '
  + 'breadth. So the earliest day inside that narrow ~400-day window read as "the grand opening" '
  + 'for EVERY store, old or new: monthsOld computed to roughly the window\'s own width (~13 '
  + 'months), always under the 24-month honeymoon threshold lyQuality() checks against. The '
  + 'engine itself has no bug -- its own test suite already states the intended principle; the '
  + 'gap was purely that its real caller never gave it the depth to tell the difference.',
  'Fixed: RankingTab now calls ensureLazyFillWide(\'laborRows\') when the GC metric is selected '
  + '(scoped -- it\'s the only mode this comparison runs in). gcLyQualityMap\'s existing useMemo '
  + 'already depends on ds.laborRows, so it recomputes automatically once the wide fetch '
  + 'replaces it.',
  'New test: dispatch-leaderboards-new-store-badge-2026-12-13.test.js (3 tests) -- renders the '
  + 'REAL RankingTab with the REAL lazy-fill wiring and an old, established store (a laborRows '
  + 'fixture shaped exactly like the real eager default: a solid recent 400-day block, nothing '
  + 'earlier, until the wide loader resolves with genuine ~10-year-old evidence): confirms the '
  + 'badge wrongly shows on the narrow data alone (reproducing the exact reported bug) and '
  + 'disappears once the wide fetch lands. Full writeup: '
  + 'memory/finding-panel-readiness-batch3-persistence-2026-12-13.md.',
]}
