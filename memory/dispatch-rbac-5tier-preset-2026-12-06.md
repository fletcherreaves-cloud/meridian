# Dispatch: 5-tier RBAC default-nav preset (task #88 Stage 2) — 2026-12-06

**Implements `memory/master-rbac-release-recommendation-2026-12-05.md` §2** ("Per-role minimum
release set"). Owner sign-off (the Tier C approval that doc's §8 requires), live 2026-12-06: "go
ahead and dispatch the 5-tier RBAC preset". Stage 1 (§4 fixes, incl. the `data.opsVisibility`
split) shipped earlier the same day as #2201.

## What shipped

| Piece | Where |
|---|---|
| Per-tier IN/OUT transcription of §2 + the one apply formula | `src/engine/rbac-tier-preset.js` (`TIER_PRESET`, `applyTierPresetToRole`, `tierPresetDiff`) |
| Code defaults run through the preset | `src/engine/permissions.js` — `DEFAULT_ROLES = applyTierPreset([...])` |
| New permission key `analytics.signalsLab` (om/do/vp + level-1) | `permissions.js` PERMISSION_GROUPS + every template |
| Signals tab gate: Scanner / Signal Lab / Graveyard hidden without the key; LiveOps everywhere | `src/views/signals.js` (`SIGNALS_ANALYST_TAB_IDS`, `visibleSignalsTabIds`, `canSeeAnalystTabs` prop), wired in `App.js` as `perm('analytics.signalsLab')` |
| Fill ABSENT built-in permission keys on a persisted role list | `permissions.js` `mergeMissingPermissionKeys`, chained into `getOrgRoles`/`syncOrgRolesFromSupabase` |
| Owner-clicked "Apply 5-tier preset" (diff shown before writing) | `src/views/admin.js` RolesTab `applyPreset` |
| Tests | `src/__tests__/dispatch-rbac-5tier-preset-2026-12-06.test.js` (32) |

Tiers (role ids per `DEFAULT_ROLES`): Store = gm/sm_am_dm/manager · Patch = area_supervisor ·
District = om/do · Executive = vp. admin/owner untouched (level-1 bypass).

## The formula

`next disabledPanels = (existing − tier IN) ∪ (tier OUT ∩ {kind nav, test-kitchen})`

- IN is cumulative upward (§2's "everything in Store's set, plus"); OUT is per tier as written, and
  a tier's own OUT beats an inherited IN (Executive's drill-down exclusions).
- Where §2 is silent, the existing setting is kept (gm's 2026-11-03 `ranking` trim survives).
- Same formula for code defaults and for a persisted org list — one answer, two entry points.

### What disabledPanels does and does not do (measured in shell.js / App.js)
It hides a panel from the sidebar, Test Kitchen and nav search (all via `seesPanel` →
`canSeePanel`). It does **not** block `onOpenModal`/route dispatch (perm-key-only) or the Reports
Hub catalog (perm-key-only) — which is exactly §2's "OUT of default set, stays reachable".

### §2 entries deliberately NOT turned into disabledPanels
1. **`kind:'optional'` panels** (aiscan, compare, district-lens, why-engine, dar-daypart, revintel,
   priority-brief, gm-brief, pmix). Already off by default for every role; a disabledPanels entry
   would *also* kill the Panel Manager route (OPTIONAL_PANELS runs through the same `seesPanel`),
   making a "stays reachable" panel unreachable. IN-listed optional panels are only *removed* from
   disabledPanels; per-role default-ON for an optional panel isn't expressible (panelVis is
   per-device).
2. **`kind:'hub-tab'`/`'internal'` ids** (monthly-proj, yearly-proj, smart-targets-v2,
   fcst-accuracy, lifelenz-bridge, labor-allocation, store-kb, lfz-gap, top-bottom, proj-brief, …).
   Nothing in the nav reads them, so an entry would be inert. Kept in the IN/OUT transcription,
   filtered out of the arrays. Gating Planning's Monthly/Yearly/Smart Targets tabs for Store would
   need a tab gate like Signals' — **not built** (the dispatch scoped tab gates to Signals only).
3. **data-manager / stream-health** — exception #2 of the dispatch. Already gated by Stage 1's
   `data.opsVisibility` perm key (District+). Chose the perm key over `disabledPanels` for
   gm/area_supervisor/om because (a) a perm key also blocks the direct `onOpenModal`/route
   dispatch, which §2/§4.4's "remove from reachable set" actually asks for and disabledPanels
   cannot do, and (b) `perm:` is how the registry already expresses every other "this role may not
   reach this at all" gate (payroll.view, security.auditLog, settings.view), while disabledPanels
   is consistently used for "may reach, not in default nav". Not doubled up in disabledPanels.

### Exception #1 — Signals
A new key, `analytics.signalsLab`, not a reuse: no existing key matches District+ without Patch
(`analytics.ai` is true for area_supervisor; `analytics.integrity` is false for do). Gates
Scanner + Signal Lab + Graveyard (Lab's own archive). Prop defaults to false (fail closed); the
active tab is *derived* from the permission so a View-As-Role downgrade can't keep a gated tab
rendered; a gated `initialTab` (e.g. App.js's `modal==='scanner'`) lands on LiveOps.

## Preconditions re-measured (2026-12-06)
- **Met → treated as IN:** model-assign/dialedin bulk-write scoping (`runModelAssignmentBacktest`'s
  `locs` param, on main via #2177 — §2's District "still need the fix" text predates it);
  composite-indices `stores`-prop fix (App.js passes `scopedStores`, #2200; component derives
  ALL_LOCS from it); priority-brief's dispatch-site perm (#2201).
- **Not met → OUT until shipped:** Store's loss-prevention ("once it gets a decision line"),
  labor-opportunity-cost ("once narrative gap closed"), fob-reference-table ("simplified view
  first") — Patch IN lists all three unconditionally, so they're IN from Patch up. gm-brief ("once
  scoping bug fixed" — `coaching.js`'s `LOCS` is still `Object.keys(STORE_NAMES)`), optional kind
  so no array change. To promote: delete the line from `STORE_PENDING`/`PATCH_PENDING`.
- **forecast-exceptions** (District "once graduated past test-kitchen") left silent on purpose: a
  disabledPanels entry would keep it hidden from District *after* the kind flip graduates it.

## ⚠️ The code defaults alone do NOT reach production — measured
`getOrgRoles`/`syncOrgRolesFromSupabase` use a persisted `org_config.org_roles` list wholesale.
Production has one (service-role read, `updated_at 2026-11-13T18:24:47Z`) containing all 9 role
ids, with owner-made manual `disabledPanels` on gm (18), om (13) and area_supervisor (15). So
`DEFAULT_ROLES` changes have **zero** live effect for this org; the preset reaches production only
when someone clicks **Settings → Roles → Apply 5-tier preset**. Not clicked by this dispatch — it
rewrites live, owner-made per-role settings, and some of the diff reverses them (om un-hides
pricing-engine/dialedin/proj/pvsa/price-change-impact/item-velocity/aiscan; area_supervisor
un-hides pvsa/item-velocity; gm un-hides loc-intel/trends/signals/item-velocity). The confirm
dialog shows exactly that list. Live profiles at the time: 3 total — 1 admin, 2 manager — so the
only real accounts the click would affect are the 2 managers (30 panels hidden, Store tier).

## Live regression found and fixed in the same pass
The same wholesale-persisted list has **no entry for any permission key added after 2026-11-13**:
vp/do lack `payroll.view`, `projections.own`, `data.opsVisibility`; om lacks `data.opsVisibility`.
`hasPermission` reads absent as false, so Stage 1's split (#2201) silently **removed** Data Manager
/ Stream Health from om/do/vp in production (opposite of its intent), and VP never actually got the
2026-11-11 payroll.view correction. `mergeMissingPermissionKeys` fills absent keys only, built-in
role ids only, from that role's template. Measured effect on production's list once loaded:
vp/do gain payroll.view, projections.own, data.opsVisibility, analytics.signalsLab; om gains
data.opsVisibility, analytics.signalsLab; **manager gains security.view=true** (the template's
documented intent — the panel itself then runs `securityPanelAccess()`'s live check); everything
else filled is `false` (no change). Explicit persisted values (e.g. gm `data.upload:false`, om
`payroll.view:true`) are never touched. No live profile holds vp/do/om today.

Other persisted-vs-template drift seen but **not** touched (explicit owner-saved values, i.e.
decisions, not gaps): gm/om/area_supervisor have `reviews.view/create/submit/approve:false`;
gm/area_supervisor `data.upload:false`; area_supervisor `settings.view:true`; om
`analytics.integrity:false`; persisted `manager` level is 6 (code says 3; `reconcileLadderLevels`
deliberately leaves manager alone).

## IN items the preset cannot surface (perm key blocks them; preset never grants perms)
District IN `settings`/`panel-manager` — om's template has `settings.view:false` (so om won't see
them; do/vp do). Store IN `brief`/`morning-brief`/`curated-home` are fine (`analytics.brief`
true). Any other IN panel whose perm the role lacks is simply asserted-skipped in the tests
(`permOk` filter), not forced.

## Verification
- New file 32/32; revert check: unwrapping `applyTierPreset` in DEFAULT_ROLES fails 19 of them.
- Two existing tests updated to the new semantics (not loosened): `dispatch-gm-disabled-panels-
  2026-11-03.test.js` (exact-18 assertion → formula assertion) and `dispatch-panel-access-
  overrides-wiring-2026-12-06.test.js` (its gm-visible test-kitchen fixture moved from
  composite-indices, now Store-OUT, to daily-review, which §2 is silent about).
- Build clean; eager payload 744.47 KB / 850 KB gzip.

## View-As-Role caveat (§4.8)
The preset itself resolves through `effectiveRole` (sidebar + Signals tabs both use it), so View As
Role does preview the nav correctly. Not re-audited: panels outside #2200's 9 that may still read
unscoped `stores` — orthogonal to the nav preset.
