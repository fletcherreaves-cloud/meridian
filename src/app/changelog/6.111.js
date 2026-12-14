// @ts-nocheck
export default {version:'6.111', date:'2026-12-13', changes:[
  'Store Compare rebuilt cross-domain (owner: "go with making it cross domain", approving the '
  + 'full A-E rebuild pitch). (A) Promoted out of the Panel Manager optional-toggle list to '
  + "kind:'nav'/route:true -- removed from constants.js's OPTIONAL_PANELS too, not just the "
  + 'kind: flip (the exact double-registration gap just found and fixed this round for 5 other '
  + 'panels). (B) Sales Trend tab replaced with a real Trend tab: an active metric picker '
  + '(Sales/Guest Count/Labor %/OEPE/TPPH/KVS/DT Parked %/OT Hours, all auto-first sourced via '
  + 'metric-source.js) and a real period control (DateRangeControl, replacing the old hardcoded '
  + '42-day-ago cut), plus vs-LY badges (matchedVsLY) for the two metrics vs-ly.js actually '
  + 'covers. (C) A District Avg reference column on every scorecard metric, plus a Patch Avg '
  + 'column when the selected stores share one supervisor patch. (D) Export (ExportDropdown '
  + 'CSV/print) + Save-this-set (reuses the existing custom-location-groups mechanism, '
  + 'LocationGroupPicker/org_config, shared app-wide) + the automatic screenshot-share button '
  + "every RoutePanelShell panel now gets for free. (E) Broadened beyond the original 9 ops/"
  + 'controls metrics to genuinely cross-domain: Visit Readiness (computeVisitReadiness, the '
  + "real Visit Readiness panel engine), Guest Voice OSAT + Accuracy B2B (ds.smgFullscale's own "
  + 'latest-month fields), and a Monthly Sales Target column sourced from the real merged-'
  + "targets chain (tolMergedTarget) -- which already carries whatever Smart Targets' own "
  + "Apply action wrote into ds.monthlyTargets. Smart Targets' own peer-blended per-metric "
  + 'computation lives entirely inside SmartTargetsPanel\'s internal useMemo chain (adjustments/'
  + 'backtest/peer-sets, not a reusable pure function) -- deliberately not duplicated, per this '
  + "repo's standing rule against re-deriving another subsystem's scoring."
]}
