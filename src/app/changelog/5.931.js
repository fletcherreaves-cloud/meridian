// @ts-nocheck
export default {version:'5.931', date:'2026-12-06', changes:[
  'Panel access overrides: wired the designed-but-unwired canSeePanel/resolvePanelOverride seam ' +
  '(permissions.js, dispatch 2026-12-05) into the real render path. src/lib/supabase.js gets ' +
  'loadPanelAccessOverrides/savePanelAccessOverride/deletePanelAccessOverride (thin wrappers over ' +
  'the panel_access_overrides table, same error-handling shape as loadPanelOwnerGrants and ' +
  'siblings); App.js loads the active override set once alongside orgRoles/globalDisabledPanels ' +
  'and composes a new seesPanel(panel) = canSeePanel(panel,{...}) -- the one function every ' +
  'panel-visibility call site should route through now.',
  'The real gap: panel-registry.js\'s panelsForSection/testKitchenPanels (and canOpen) used to ' +
  'pre-filter on a bare perm-key predicate (can(p.perm)) BEFORE a panel ever reached shell.js\'s ' +
  'nav/search rendering -- so an explicit ALLOW override, which is supposed to resurrect a panel ' +
  'a role\'s own template/disabledPanels would otherwise hide, could never work for anything ' +
  'reached through the sidebar or search index, only the 3 call sites that composed the check ' +
  'inline. All three now take the full override-aware predicate instead, and every call site in ' +
  'shell.js (navP/navPBeta, renderSection, renderTestKitchen, the nav search index, both ' +
  'OPTIONAL_PANELS filters) passes `sees` (seesPanel, falling back to today\'s exact composition ' +
  'when the prop is omitted) in place of the old can+panelOk split.',
  'admin.js: PANEL_OVERRIDES_UI_ENABLED flipped true. The per-user Panel Access modal (2026-12-05\'s ' +
  'local-state-only preview, Save permanently disabled) now loads a user\'s real override rows on ' +
  'open and saves/deletes real rows on Save -- same Inherit -> Deny -> Allow -> Inherit cycling UI, ' +
  'now against a real baseline instead of starting blank every time.',
  'New wiring-proof test file (dispatch-panel-access-overrides-wiring-2026-12-06.test.js, 11 tests) ' +
  'exercises the REAL consumers -- panelsForSection/testKitchenPanels directly, and a full ' +
  'ReactDOMServer render of the real AppSidebar with a real seesPanel prop -- not canSeePanel in ' +
  'isolation (the 2026-12-05 parity tests, confirmed still passing unchanged). Verified these new ' +
  'tests actually catch a reverted wiring: temporarily reverting one call site back to the old ' +
  '`can`-only predicate failed 2 of them before the revert was undone.',
  'Full suite 1000 files / 9175+ tests passing. Build clean; eager payload 750.29 KB gzipped ' +
  '(750.29 vs 749.09 KB before this change, well within the 850 KB budget). Live-screenshotted the ' +
  'sidebar with zero overrides present to confirm parity holds in the real UI, not just tests.',
]};
