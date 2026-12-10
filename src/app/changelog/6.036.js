// @ts-nocheck
export default {version:'6.036', date:'2026-12-10', changes:[
  'Location-scoping fix (RBAC/panel-curation sweep, memory/finding-role-panel-curation-and-' +
  'location-scoping-2026-12-10.md) — App.js\'s routePanel dispatch passed 34 panels the raw, ' +
  'unscoped `stores` list instead of `scopedStores` (the View-As-Role-narrowed list already used ' +
  'correctly by 14 others). Priya\'s recommendation memo named only 2 of these (crew-schedule, ' +
  'pay-rate-history); a direct grep of every routePanel branch before implementing found 32 more ' +
  '(checklist-fill, sched-hub, planning, perf-reviews, eom-dashboard, loss-prevention, custom-' +
  'reports, controls-food-cost-link, weather-impact, price-change-impact, location-dossier, item-' +
  'velocity, channel-mix, labor-opportunity-cost, cash-variance-pattern, fob-reference-table, ' +
  'targets-vs-actual, dt-oepe-report, daypart-oepe-report, spot-check-ruler-report, conversion-' +
  'efficiency, oil-efficiency, equipment-layout, equipment-results, one-pager, weekly-count-status, ' +
  'customer-complaints, store-assessments, dt-sos, inventory, loc-intel (its `allStores` prop — ' +
  'same component-level semantics, confirmed by reading LocationIntelligence\'s own destructuring, ' +
  'not a deliberate broader-by-design prop), smg-voice). All 34 now pass `stores:scopedStores` (or ' +
  '`allStores:scopedStores` for loc-intel). Severity unchanged from Priya\'s own classification: a ' +
  'real non-admin login already gets RLS/accessible_locs-scoped `ds`/`stores` at the fetch layer ' +
  'regardless of this prop, so the live-data exposure is zero; the actual effect is that an admin\'s ' +
  '"View as [role]" preview on these 34 panels incorrectly showed the full company list instead of ' +
  'the simulated role\'s narrower set — a preview-fidelity bug, now closed app-wide, not a 2-panel one. ' +
  'Also shipped (the other half of the same owner-approved Tier A batch): 4 more Phase-5-Reports ' +
  'panels (weather-impact, channel-mix, cash-variance-pattern, item-velocity) added to rbac-tier-' +
  'preset.js\'s STORE_PENDING, joining the 3 already gated there (loss-prevention, labor-' +
  'opportunity-cost, fob-reference-table) — same "lacks decisionLine" defect Priya\'s memo measured ' +
  'across all 11 Phase-5 panels (zero decisionLine/verdict hits), same gating mechanism, applied ' +
  'only to the 4 of her flagged 8 that were actually reachable at Store tier today (the other 4 — ' +
  'controls-food-cost-link/price-change-impact/dt-oepe-report/daypart-oepe-report — are already ' +
  'Patch/District-only, never exposed at Store, so nothing to gate there). One existing test ' +
  'updated (dispatch-rbac-5tier-preset-2026-12-06.test.js) to match the now-7-panel pending set. ' +
  'The Tier B (full decisionLine implementation for all 11 panels, per-tier default-nav cuts) and ' +
  'Tier C (leaderboard-by-state exception, naming renames) items from the same memo are NOT in this ' +
  'PR — unchanged, awaiting their own owner sign-off. npm run build clean, eager-payload budget ' +
  '786.60 KB of 850 KB (flat — no new eager imports). Full vitest suite green (1091 files / 10348 ' +
  'tests; one unrelated happy-dom fetch-abort timeout in dispatch-kb-panel-guide-batch13 confirmed ' +
  'a flake, re-ran in isolation and passed clean).',
]}
