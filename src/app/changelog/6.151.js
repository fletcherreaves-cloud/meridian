// @ts-nocheck
export default {version:'6.151', date:'2026-12-15', changes:[
  'Duet third-check cards 5, 13 and 4 (v6.146, desktop, Dec 15 ~1:20 PM Central).',
  'CARD 5 -- the app counted 28 stores while the database has 27. Measured (service-role key): '
  + 'tenant_stores = 27 rows (44689 Lindsay present, 18213 Lindsay-Wal-Mart absent); org_config '
  + 'app_settings carries storeLifecycle {18213: 2026-11-10} and storeOpenDates {44689: 2026-11-16}; '
  + 'labor_rows still holds 263 rows for 18213 since 2025-11. Root cause: the store list every panel '
  + 'reads (`stores`, built from ds.storeIds) is a UNION of every loc in any data stream, so a closed '
  + 'store with history leaks into every count, list and denominator -- and a second family of panels '
  + 'counted Object.keys(STORE_NAMES), a NAME registry that must keep 18213 so history still resolves. '
  + 'Neither knew a store had closed.',
  'Fix: one active-store roster in constants.js (isStoreActive / activeStoreLocs / activeStoreCount, '
  + 'driven by the existing storeLifecycle + storeOpenDates settings, date-aware). App.js now builds '
  + '`stores` through pipeline.js activeBuildLocs, so everything fed by it -- Intelligence Summary '
  + '"27 locations" and forecast commits, Tolerance "X of 27", Patch Heatmap, Bullseye, Forecast '
  + 'Accuracy Leaderboard, District View Revenue-at-risk/MAPE counts, Model health -- drops 18213 and '
  + 'keeps 44689. Also moved to the active roster: District View "Stores Loaded" (27/27, tooltip names '
  + 'any store with no data), About dialog count, View-As store picker, Calendar (store list, "Search '
  + 'All N", event-scope collapse), One-Pager scope, Morning Brief default scope, Analytics '
  + 'correlation/VLH rosters, SAGE system prompt store count, News/Projections/Settings/Role labels.',
  'The line: ACTIVE rollups, lists, rankings and "X of N" denominators use the active roster; a loc\'s '
  + 'HISTORICAL rows (date-bounded queries, drill-downs, record days, backtests, SAGE\'s 60-day '
  + 'windows) are untouched, and a closed store\'s own Store Dashboard still opens (built on demand, '
  + 'closedStoreForDrill). STORE_NAMES itself is never trimmed. Today\'s Movers "13 of 25" now says '
  + '"13 of 25 comparable stores behind LY (27 active; no usable LY baseline: ...)" and names them. '
  + 'Model health now shows the not-scored (new-store) count so the dots reconcile to the roster.',
  'CARD 13 -- (a) the Home 6-week trend ended at the last COMPLETE week (Dec 2 on Dec 15); the newest '
  + 'bar is now this week to date (Dec 9 WTD, through the last closed business day) matched against '
  + 'the same elapsed days last year. (b) Controls & Integrity showed OT twice (161.4h vs 0.0h from two '
  + 'different sums); the duplicate Integrity row is removed, Labor Metrics keeps the one with the '
  + 'labor-rows fallback. (c) Per-store OEPE targets 75s (Marietta) to 210s (Ponce de Leon) are REAL: '
  + 'they match the owner-uploaded yearly_targets.oepe_pace for all 27 stores exactly -- no change. '
  + '(d) "Estimated 4 additional abandoned cars per peak hour" was gap/30s x 4 with no source '
  + '(abandonment is not measured anywhere) -- removed from the OEPE finding and the action plan. '
  + '(e) District View store-card alert text is no longer cut to ~35 characters: it wraps (3 lines) and '
  + 'the full sentence is in the tooltip. (f) Intelligence Summary status badges now name their '
  + 'target ("On Track · target 22.50%", "target < 5.00% MAPE (watch < 8%)"). (g) Store page Labor & '
  + 'Scheduling tile falls back to the same 6-wk figure the Labor % tile shows and labels its window '
  + 'instead of "—". (h) Store header now shows the city ("#31357 · Pauls Valley, OK").',
  'CARD 4 -- diffed each pair; they are different computations, so both sides now say which: District '
  + 'View "District Score" (avg store Ops 60% + Controls 40%, trailing ~4-6 wk) vs Home "Overall '
  + 'District Health" (5 District Pulse metrics vs target, toolbar range); District View Critical/Watch '
  + 'count FINDINGS ("38 findings in N stores") vs the Patch Heatmap counting STORES by worst dimension; '
  + 'Today\'s Movers slowest-DT is ONE business day (captioned with the date) vs Bullseye/store pages '
  + 'trailing ~6-wk avg (captioned); Digital panel denominator labeled as the Ledger/Sales Mix basis vs '
  + 'the Net Sales tile\'s DAR chain; store-page Cash O/S tile labeled "6 wk to <date>" (cash figures '
  + 'and targets are Wren\'s work and untouched). Pauls Valley OEPE 170s vs 177s: both surfaces read the '
  + 'identical store.p.oepe (same object) so no second formula exists; not reproduced as a code '
  + 'difference -- both now labeled 6-wk.',
  '14 new tests (duet-third-check-cards-5-13-4-2026-12-15.test.js) driving DistrictGrid/StoreCard '
  + 'renders, computeWeeklyTrend and the roster helper; 8 fail against the pre-fix files. Eager payload '
  + '815.40 -> 816.22 KB gzip (budget 850).',
]};
