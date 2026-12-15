// @ts-nocheck
export default {version:'6.126', date:'2026-12-15', changes:[
  'Owner report: Targets vs Actual (Monthly tab), store Durant-US Hwy 70/22 (loc 5985), 12/01-'
  + '12/14/2026 — Crew Labor % and all 11 FOB-leg metrics (plus Op Supply $) showed a bare "—" '
  + 'for Actual/Variance/Status, even though real manual Controls/Ops/FOB data was sitting in '
  + 'Supabase for almost the entire window. memory/finding-targets-vs-actual-report-2026-11-15.md '
  + 'already documents these fields as wired through fob-reference.js\'s resolveMetricForRange() '
  + 'and metric-source.js\'s resolvers — so this was never a "never built" gap; two real, '
  + 'confirmed-by-reading-the-code-and-the-live-data root causes were making already-wired '
  + 'resolvers come back null for this store/window specifically.',
  '',
  'Root cause 1 (Crew Labor %, both the FOB Reference Table panel and the Monthly + Yearly tabs '
  + 'of Targets vs Actual): all three called `metricSumRatio(ds,[loc],range,\'laborPct\')` '
  + 'DIRECTLY and returned null whenever it had nothing. metricSumRatio only sums laborPct\'s '
  + 'declared ratio legs (laborDollar/sales); laborDollar has NO manual source of its own, only '
  + 'a derive off opsLaborRows (qsr_labor_summary) — so an empty auto pull for the window reads '
  + 'as "no Crew Labor % anywhere," completely bypassing laborPct\'s own glimpseRows/'
  + 'lifelenzDarDailyRows/ctrlRows/laborRows manual-fallback chain. Measured live: qsr_labor_'
  + 'summary had ZERO rows for loc 5985, 12/01-12/14, while ctrl_rows carried 13 real days. '
  + 'Fixed by switching all three call sites to `metricRate()` (already exported by metric-'
  + 'source.js, already used correctly for tpph/oepe/kvst/r2p elsewhere in the same file) — Σ$/Σ$ '
  + 'first, falling back to the full auto-first/manual-fallback metricAvg chain only when '
  + 'metricSumRatio has nothing. A stale comment on the tpph row ("same fix as crewLaborPct '
  + 'right above") had claimed crewLaborPct already had this fix when it never actually did — '
  + 'corrected in the same pass.',
  '',
  'Root cause 2 (the 11 FOB-leg metrics + Op Supply $): fob-reference.js\'s resolveMetricForRange '
  + '(and computeFobReferenceTable, the FOB Reference Table panel\'s own engine) had NO manual-'
  + 'upload fallback at all. _fobWindowRatio\'s `salesSum > 0` guard discards a real qsr_fob row '
  + 'whose own sales leg is null/0 — measured live: the ONE qsr_fob row in this store\'s window '
  + '(2026-12-14) had comp_waste_amt=$575.17 and raw_waste_amt=$396.10, both real, but '
  + 'prod_sales_amt was NULL, so the whole day\'s real $ legs were discarded with nowhere else to '
  + 'look. A real manual FOB Excel row for this exact store sat in fob_rows on 2026-12-04, '
  + 'inside the window, already unused. Fixed with a new `_fobManualWindowAvg` fallback: ds.'
  + 'fobRows carries every one of these 11 metrics under the exact same camelCase field name as '
  + 'FOB_LEGS\' own keys (confirmed by reading parseFobData), so no new field map was needed — '
  + 'auto still wins whenever _fobWindowRatio resolves; the manual upload now fills the gap '
  + 'instead of resolving to nothing. Op Supply Target gets the same treatment against '
  + 'ds.fobRows.opsSupplies when ebosRows has nothing for the window.',
  '',
  'Checked whether the gap extends further, per the owner\'s "as well as the other missing data": '
  + 'a second store/date-range (including a cross-month-boundary window) reproduces the exact '
  + 'same pattern whenever the same auto-thin/manual-present shape exists, and the SAME '
  + 'crewLaborPct bug was independently present in the Yearly tab (yLabor) and in fob-reference.'
  + 'js\'s own crewLaborPct case (shared by the FOB Reference Table panel) — all three fixed '
  + 'together since they share the one root cause. The Daily tab was already correct (its '
  + 'ratio-capable metrics already routed through metricRate, not a bare metricSumRatio call) — '
  + 'confirmed by reading the code, not assumed.',
  '',
  'Also: a null Actual on this report used to be indistinguishable from a genuine "nothing on '
  + 'file anywhere" and a silent wiring gap — both rendered as a bare "—". Now that every '
  + 'resolver this report calls has a real manual-upload fallback wherever one exists, a '
  + 'remaining null is an honest dead end, so the Actual cell (on-screen, print, and CSV/Excel/'
  + 'PDF export) now says "No data for this period" instead of leaving the dash unexplained.',
  '',
  '15 new tests (src/__tests__/dispatch-targets-crewlabor-fob-manual-fallback-2026-12-15.test.js) '
  + 'reproducing the exact measured live shapes (qsr_fob row with a null sales leg + a real '
  + 'manual fob_rows row in the same window; empty qsr_labor_summary + real ctrl_rows data) '
  + 'against the real consumers (computeFobReferenceTable, resolveMetricForRange, '
  + 'computeTargetsVsActual for Monthly AND Yearly), plus regression coverage proving auto still '
  + 'wins over a conflicting manual value whenever it genuinely resolves, and that a store with '
  + 'neither auto nor manual data still resolves to null, not a throw.',
]};
