// @ts-nocheck
export default {version:'6.096', date:'2026-12-13', changes:[
  'Panel Readiness triage Batch 1 (owner\'s Panel_Readiness.xlsx audit, memory/'
  + 'plan-panel-readiness-triage-2026-12-13.md) -- Daybreak solid-fill/crispening pass '
  + '(StatusPill/statusFill/AlertBanner/left-accent-bar cards replacing hand-rolled '
  + 'translucent-alpha washes and badges) on Revenue (store-analytics.js), Location Dossier, '
  + 'Food Cost, Scheduling, Projections, and Anomaly Scan.',
  'Panel-not-popup conversion (RoutePanelShell/route:true) for Revenue, Priority Actions, '
  + 'Opportunity $, DI Calibration, and Proj vs Actuals -- all five were still a showX modal '
  + 'flag; District Priority Brief (Priority Actions) additionally had its OWN hand-rolled '
  + 'position:fixed backdrop with no ModalShell wrapper at all, the exact anti-pattern '
  + 'ratchet-modal-backdrop-bypass.test.js tracks. Events\' Calendar/Impact/Rules tabs are '
  + 'flagged, not converted -- that merge is real, ~2000-line-touching redesign work this '
  + 'environment can\'t visually verify, already scoped as deliberate follow-on in '
  + 'events-panel.js\'s own header comment.',
  'Location-selector fix, checked first per the dispatch\'s own instruction: of the 8 panels '
  + 'named (District Lens, Priority Actions, DT Speed of Service, Opportunity $, Weekly Count '
  + 'Status, Graded Visits, Pricing Engine, Form Completions), 7 already use the shared '
  + 'LocationSelector component via a variant (dropdown/progressive) the tier-label bug never '
  + 'touched -- no code change. District Lens has no location-scope selector of any kind, '
  + 'hand-rolled or shared, to convert; flagged as its own finding rather than invented.',
  'Small additive items: DT Speed of Service\'s Kitchen (MFY) station icon changed to a '
  + 'KVS-reading 🖥️ (was a generic 🍔); Store One-Pager\'s "Store Context" print section '
  + 'hidden (reversibly); Needs Attention states the represented data date explicitly; DT OEPE '
  + 'w/o Parked + OEPE w/o Parked by Daypart bold the MTD column (the one still-filling '
  + 'window); Labor Opportunity Cost adds a TPPH column immediately ahead of SPPH (a genuinely '
  + 'new metric -- the report only had SPPH before); FOB Reference Table adds a YTD window '
  + '(Jan 1 of asOf\'s year through asOf, same real Σdelta÷Σsales path every other window '
  + 'uses) -- rename held for a separate owner decision per that note.',
]}
