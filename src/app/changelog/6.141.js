// @ts-nocheck
export default {version:'6.141', date:'2026-12-15', changes:[
  '[sweep:data-sourcing] Redid this week\'s self-maintenance data-sourcing sweep from scratch -- '
  + 'the earlier run (same day, a different container) found and fixed the same 4 bugs, wrote a '
  + 'test, and verified everything (build clean, full suite green), but its environment had no '
  + 'push credentials for this repo, so that commit and its patch files were stranded in a '
  + 'container that no longer exists. Nothing to `git am`; every finding below was independently '
  + 're-verified against the live code (not the prior run\'s description) before being fixed.',
  'Fixed Projections\' "📋 Brief & Refresh" (PreForecastBrief, features/projections.js): its '
  + 'Sales Trend strip filtered ds.laborRows directly, and its Operations Snapshot (OEPE/TPPH/'
  + 'Labor %) filtered ds.opsRows/ds.ctrlRows directly -- all three are manual-upload tables, '
  + 'last-resort fill only per the auto/emailed-first standing rule, and have been empty '
  + 'district-wide since the DAR/cash-sheet compliance pause (~2026-08). The trend strip and the '
  + '"Generate Summary" AI brief were silently blank ("Data pending"/"-") this whole time even '
  + 'though real data has been in the auto streams the entire pause. Now uses the shared '
  + 'auto-first helpers -- matchedVsLY/autoFirstTotal (vs-ly.js) for the sales trend, metricRate '
  + '(metric-source.js) for OEPE/TPPH/Labor % -- windowed to end on lastClosedBusinessDay(), '
  + 'never a still-filling "today".',
  'Fixed Above-Store One-Pager\'s per-store drilldown rows (views/above-store-onepager.js): TPPH/'
  + 'OEPE/R2P used metricAvg (mean-of-daily) while the panel\'s own headline cards already use '
  + 'metricRate (the Σ/Σ rollup) for the same keys, so a drilldown row could disagree with the '
  + 'headline number directly above it. Switched to metricRate to match (laborPct correctly '
  + 'stayed metricAvg on both sides -- it is not a kind:\'ratio\' metric). Also found, independent '
  + 'of the dispatch that started this: the Controls AND Voice drilldown rows read the narrower '
  + '`ds` while their own headline cards read the widened `effectiveDs` (the Custom-range widen-'
  + 'fetch) -- both now read `effectiveDs` too.',
  'Fixed engine/fob-reference.js\'s \'tpphTarget\' metric, the one remaining ratio-capable metric '
  + 'in that report still computed via metricAvg while its sibling \'crewLaborPct\' (literally '
  + 'the next line) already used metricRate. Switched to match.',
  'Fixed views/performance-calculator.js\'s baseline memo, which seeded the OEPE/TPPH '
  + 'what-if-slider starting points from metricAvg. Also fixed, same class, found while reading '
  + 'the live code rather than trusting the description: its Avg Check baseline did too, and '
  + 'avgCheck is a kind:\'ratio\' metric (Σsales/Σgc) exactly like OEPE/TPPH. laborPct/sales/gc/'
  + 'avgRate are not ratio-marked and correctly stayed on metricAvg.',
  'New test file src/__tests__/sweep-data-sourcing-2026-12-15.test.js (5 tests) -- renders/calls '
  + 'the REAL consumer for each fix (PreForecastBrief, resolveMetricForRange(\'tpphTarget\'), '
  + 'PerformanceCalculatorSection, AboveStoreOnePager\'s drilldown), per this repo\'s "would this '
  + 'verification still pass if reverted?" rule. Each test was manually confirmed to fail when '
  + 'its one corresponding fix is reverted (checked by temporarily restoring the pre-fix file and '
  + 're-running), not just asserted to pass with the fix in.',
  'Updated memory/data-sourcing-standard.md (documented metricRate as the standard accessor for '
  + 'a kind:\'ratio\' metric -- it was missing from that file entirely -- and logged this sweep\'s '
  + '4 fixes) and memory/weighted-rollup-audit.md (corrected two stale entries: the projections.js '
  + 'avgTPPH "Fixed" row was feeding a correct weightedMean formula from an empty manual table, '
  + 'and the "OEPE has no car/GC count anywhere" framing predates metric-source.js\'s oepe derive, '
  + 'which closed exactly the gap that section asked for -- for the one call site this sweep '
  + 'touched; the other 3 listed sites were not re-checked).',
  'Flagging, not fixing (CLAUDE.md\'s own standing rule against unattended edits to it): the '
  + '"Source data through the shared helpers" Dev Rules bullet names metricDaily/metricSeries/'
  + 'metricAvg but not metricRate as the standard for a ratio metric -- worth a one-line addition '
  + 'in an interactive pass.',
  'Flagging, not fixing (own separate finding, not one of the 4 above): laborPct IS '
  + 'kind:\'ratio\' in METRIC_SOURCES (laborDollar÷sales) -- corrected a wrong assumption made '
  + 'mid-fix that it wasn\'t -- but above-store-onepager.js (both headline and drilldown) and '
  + 'performance-calculator.js\'s baseline still read it via metricAvg. Left alone here: both '
  + 'call sites already agree with each other (no revert-detectable mismatch the way TPPH/OEPE/'
  + 'R2P had), and laborDollar\'s own derive carries a measured ~10% unreconciled-day rate '
  + '(dispatch #327) that makes switching its consumers to Σ/Σ worth its own dedicated before/'
  + 'after measurement rather than a drive-by change bundled into this sweep.',
]};
