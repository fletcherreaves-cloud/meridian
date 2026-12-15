// @ts-nocheck
export default {version:'6.130', date:'2026-12-15', changes:[
  'Panel-disagreement audit (owner-flagged, automated review of the live app found the same '
  + 'measure showing different numbers on different panels in 8+ places). Full findings and '
  + 'per-item measurements in memory/finding-panel-disagreement-audit-2026-12-15.md. Fixed the '
  + 'two root causes that were genuine mechanical bugs (not judgment calls) — everything else '
  + 'in that review is either already fixed elsewhere (the cash O/S parser bug, a separate '
  + 'parallel dispatch), or a real definitional judgment call written up for the owner.',
  'District Pulse (At A Glance radar tile) hardcoded flat literal targets — "≤150s OEPE", '
  + '"≤22% labor", "≤0.30% T-Red", "≤4.0% FOB" — baked into the JSX, reused for both its score '
  + 'math and its on-screen hint text, completely independent of DEFAULT_TARGETS/settings.targets. '
  + 'Intelligence Summary, three inches away on the exact same screen, already computes the real '
  + 'district-wide average target for OEPE/labor correctly (intelSec.oepeTgt ≈141s, '
  + 'intelSec.laborTgt ≈22.17% via resolveLaborTarget/tCrewLabor) — which is why the two cards '
  + 'disagreed on "the" district OEPE/labor target (150s/22% vs 141s/22.17%) despite living on '
  + 'the same page. Reused that correctly-computed value for OEPE/Labor, and added two matching '
  + 'district averages (tRedTgt via tRedAPct, fobBaseTgt via tFOBBase — NOT tFOBTotal, a '
  + 'different ~28% total-food-cost field fobSec.fobPct is never compared against) for the '
  + 'T-Red/FOB wedges, which had no equivalent real target computed anywhere else on the page. '
  + 'All four wedges now also respect a live Monthly Targets override the same way Intelligence '
  + 'Summary already does, which a hardcoded literal structurally never could.',
  'OEPE mislabeling: `serviceSec.oepe` — read by the Service tile, District Pulse, and '
  + 'Intelligence Summary alike — is sourced from the "OEPE W/O Parked" column everywhere in '
  + 'the app (parsers/index.js), never the fuller figure with parked cars included. The Service '
  + 'tile already says so ("OEPE W/O Parked"); District Pulse labeled the identical number bare '
  + '"OEPE" and Intelligence Summary labeled it "OEPE / Drive-Thru Speed" — both implying the '
  + 'fuller measure, which runs meaningfully higher (an independent Dec 9-13 measurement put '
  + 'true district OEPE at 174.2s against this app\'s own ~162s for the same days). Relabeled '
  + 'both to "OEPE (w/o Parked)" — no data/engine change, label only.',
  'at-a-glance.js\'s laborSec.ranked (the per-store Labor % used by Intelligence Summary\'s '
  + 'storeAlerts and any other per-store reader of this section) was computed as '
  + 'avgOf(cRows,\'laborPct\')||avgOf(lRows,\'laborPct\') — a raw average straight off two row '
  + 'arrays, bypassing metric-source.js\'s auto-first resolver entirely (skipping '
  + 'lifelenzDarDailyRows as a source) in the exact shape CLAUDE.md\'s "never filter raw rows for '
  + 'a metric" standing rule warns about. The DISTRICT-level laborPct two lines above it in the '
  + 'same function already correctly calls metricAvg. Store Dashboard\'s own per-store Labor % '
  + '(pipeline.js\'s compute6wk) has always used metricAvg too — so this was the one path in the '
  + 'app computing a store\'s Labor % a third, different way, for the same metric name. Now calls '
  + 'metricAvg/metricRate like its neighbors. (The two panels can still show different Labor % '
  + 'for one store when they are deliberately looking at different windows — Home\'s '
  + 'toolbar-selected period vs. Store Dashboard\'s fixed trailing 6 weeks — that window choice '
  + 'is unchanged and is a legitimate, separate design decision, not touched here.)',
  'Confirmed, NOT independently fixed: Pauls Valley\'s two disagreeing Cash O/S% readings trace '
  + 'to the same cash_sheet_daily parser bug (cash_os_pct stuck near 0) a parallel dispatch is '
  + 'already fixing — metric-source.js\'s cashOSPct chain (glimpseRows → cashRows → ctrlRows, '
  + 'mode:"any") is correctly designed and needs no change; it will self-correct once that '
  + 'parser fix lands, since it currently has no way to tell a genuine 0 from the bug\'s one.',
  'District/store-count disagreements (28 vs 27 vs 26 vs other), the District Score 68-vs-61 '
  + 'split, the Critical Findings 5-vs-21 split, and the OEPE/MAPE window differences are all '
  + 'written up with their measured root causes in the memory file above as decisions for the '
  + 'owner, not silently picked here.',
  'npm run build clean, eager payload within the 850 KB gzip budget. Full suite passing '
  + '(1169 files / 11251 tests).',
]}
