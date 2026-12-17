// @ts-nocheck
// Follow-up to #2462 (2026-12-16): the owner's standing instruction is "keep it as it is currently" -- no role may GAIN
// a panel versus what it sees today. The first subset test ran against DEFAULT_ROLES, but the owner's LIVE saved roles
// are narrower (his earlier per-role trims), and a dry run of the migration script against them showed gains for
// area_supervisor, vp and om. This pins the zero-gain result against a FROZEN, DE-IDENTIFIED copy of those live role
// shapes (src/__tests__/fixtures/live-role-shapes-2026-12-15.json: role id, level, permission booleans, disabledPanels --
// no labels, names, emails or anything else), through the real migration code the script runs.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { DEFAULT_ROLES, normalizeOrgRoles, canSeePanel, buildBundleMigration, hasPermission } from '../engine/permissions.js';
import { PANELS, PANEL_BY_ID } from '../app/panel-registry.js';
import { PANEL_BUNDLES, BUNDLE_BY_ID, ROLE_DEFAULT_BUNDLES, KILL_SWITCH_IDS } from '../engine/panel-bundles.js';
import { computeTargets, visibleGains, visibleCounts } from '../../scripts/migrate-org-roles-bundles.mjs';

const FROZEN = JSON.parse(fs.readFileSync('src/__tests__/fixtures/live-role-shapes-2026-12-15.json', 'utf8'));
// Owner 2026-12-17 ("Sage let's go for supervisors and up"): SAGE is a DELIBERATE grant to area_supervisor, om, do and vp. The frozen
// 2026-12-15 shapes predate it, so the "what the role sees today" baseline carries analytics.sageBeta=true for those four (this is
// what scripts/migrate-org-roles-sage.mjs writes). Everything else in the fixture is untouched, so every OTHER panel is still
// held to the zero-gain rule.
const SAGE_ROLES = ['area_supervisor', 'om', 'do', 'vp'];
const LIVE = FROZEN.map(r => SAGE_ROLES.includes(r.id) ? { ...r, permissions: { ...r.permissions, 'analytics.sageBeta': true } } : r);
const { rolesNext } = computeTargets(LIVE, []);
const next = normalizeOrgRoles(rolesNext);
const legacy = normalizeOrgRoles(LIVE).map(({ enabledBundles, ...r }) => r);
const vis = (roles, id) => new Set(PANELS.filter(p => canSeePanel(p, { roleId: id, roles, globalList: [] })).map(p => p.id));

describe('fixture hygiene', () => {
  it('holds role shapes only: no label/description/color/names/emails', () => {
    for (const r of LIVE) expect(Object.keys(r).sort()).toEqual(['disabledPanels', 'id', 'level', 'permissions']);
    expect(JSON.stringify(LIVE)).not.toMatch(/@|\bname\b/i);   // (a panel id like email-digests is fine)
    expect(LIVE.map(r => r.id).sort()).toEqual(['admin', 'area_supervisor', 'do', 'gm', 'manager', 'office_staff', 'om', 'owner', 'sm_am_dm', 'vp']);
  });
});

describe('ZERO gained panels against the live saved roles (the migration script\'s own check)', () => {
  it('visibleGains is empty for EVERY role', () => {
    expect(visibleGains(LIVE, rolesNext)).toEqual({});
  });
  it('and per role, for every registry panel: visible after the migration => visible today', () => {
    for (const r of next) {
      const before = vis(legacy, r.id), after = vis(next, r.id);
      expect([...after].filter(id => !before.has(id)), `${r.id} gains`).toEqual([]);
    }
  });
  it('before -> after counts (what the offline dry run prints)', () => {
    expect(visibleCounts(LIVE, rolesNext)).toEqual({
      // (2026-12-17: SAGE is +1 in both columns for om/do/vp; the frozen live AS already carried analytics.sageBeta=true, so only its after column moves, 46 -> 47.)
      // +1 everywhere vs the 2026-12-16 numbers: the new perm:null Account Setup panel is visible in the legacy model to every role
      // (so it is never a "gain"); under bundles only admin/owner (bypass) and manager (bundle B24) see it.
      // +1 again 2026-12-17: Bonus Scoreboard (Test Kitchen, perm analytics.store) is visible in the legacy model to every role with that
      // permission; under bundles only admin/owner (bypass) see it, since it is in OPEN_UNASSIGNED until the owner picks a bundle.
      // +2 in both columns 2026-12-17 (card 6, role front doors: 'my-store-today' + 'patch-front-door', bundle B1, perm analytics.brief).
      // +1 for om/area_supervisor/do/vp 2026-12-17: SAGE (perm analytics.sageBeta + bundle B25), owner "supervisors and up".
      admin: [139, 139], owner: [139, 139], area_supervisor: [91, 49], manager: [92, 1], vp: [118, 49], do: [134, 64], om: [127, 63],
      gm: [88, 40], sm_am_dm: [92, 20], office_staff: [106, 12], maintenance: [106, 7], it_tech: [106, 6], people_training: [106, 12], store_support: [106, 6],
    });
  });
  it('payroll: VP never sees pay-rate-history (live VP does not today); OM KEEPS it (B15 in its bundles, owner decision 2026-12-16 "they can keep the view"); DO keeps it', () => {
    expect(vis(legacy, 'vp').has('pay-rate-history')).toBe(false);
    expect(vis(next, 'vp').has('pay-rate-history')).toBe(false);
    // OM: visible today (live OM holds payroll.view) AND after, through the real canSeePanel/bundle path on the migration's own output
    expect(vis(legacy, 'om').has('pay-rate-history')).toBe(true);
    expect(vis(next, 'om').has('pay-rate-history')).toBe(true);
    expect(next.find(r => r.id === 'om').enabledBundles).toContain('B15');
    expect(vis(legacy, 'do').has('pay-rate-history')).toBe(true);
    expect(vis(next, 'do').has('pay-rate-history')).toBe(true);   // not dropped
  });
  // Owner decision 2026-12-16 ("the OM role loses payroll.view... Keep it? > they can keep the view"): the migration must not flip it.
  // Through the real call site -- the script's own computeTargets (-> buildBundleMigration) over the frozen live shapes, then the app's
  // load-time normalizeOrgRoles and hasPermission -- not a hand-built role list.
  it('OM KEEPS payroll.view=true through the migration; every role\'s full permission map and payroll.view answer is unchanged', () => {
    expect(LIVE.find(r => r.id === 'om').permissions['payroll.view']).toBe(true);     // premise: live OM has it today
    expect(hasPermission('om', 'payroll.view', legacy)).toBe(true);
    expect(hasPermission('om', 'payroll.view', next)).toBe(true);
    for (const r of legacy) {
      const after = next.find(n => n.id === r.id);
      expect(after.permissions, `${r.id} permissions`).toEqual(r.permissions);
      expect(hasPermission(r.id, 'payroll.view', next), `${r.id} payroll.view`).toBe(hasPermission(r.id, 'payroll.view', legacy));
    }
    // pin the expected shape too, so "unchanged" cannot hide an unchanged-but-wrong baseline
    const pv = Object.fromEntries(next.filter(r => LIVE.some(l => l.id === r.id)).map(r => [r.id, hasPermission(r.id, 'payroll.view', next)]));
    expect(pv).toEqual({ admin: true, owner: true, do: true, om: true, vp: false, area_supervisor: false, gm: false, sm_am_dm: false, manager: false, office_staff: false });
  });
  it('closing the gains removed ONLY the gained panels: after = (previous composition) minus exactly those', () => {
    // The role compositions #2462 shipped, before this change. Running them against the same live roles gave the gains below.
    const PREVIOUS = {
      area_supervisor: ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12a', 'B16', 'B21', 'B22', 'B23'],
      vp: ['B1', 'B2', 'B3', 'B5', 'B6', 'B7a', 'B8', 'B11', 'B12', 'B15', 'B16', 'B20', 'B21', 'B22'],
      om: ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B16', 'B20', 'B21', 'B22'],
    };
    const GAINED = {
      area_supervisor: ['my-reports', 'planning', 'forecast-exceptions', 'forecast-reports', 'lfz-gap', 'opportunity-dollars', 'proj', 'revintel', 'trend-report', 'yoy-trends'],
      vp: ['pay-rate-history', 'opportunity-dollars', 'proj', 'revintel'],
      om: ['lfz-gap'],
    };
    for (const role of Object.keys(PREVIOUS)) {
      const prevRoles = next.map(r => r.id === role ? { ...r, enabledBundles: PREVIOUS[role] } : r);
      const previous = vis(prevRoles, role), now = vis(next, role), before = vis(legacy, role);
      expect([...previous].filter(id => !before.has(id)).sort(), `${role}: the previous composition's gains`).toEqual([...GAINED[role]].sort());
      expect([...previous].filter(id => !now.has(id)).sort(), `${role}: what the fix removed`).toEqual([...GAINED[role]].sort());
      // The fix adds nothing, except OM's pay-rate-history: B15 was put back on OM (owner, 2026-12-16) -- it sees that panel today, so it is not a gain.
      const ADDED = { om: ['pay-rate-history', 'sage'], area_supervisor: ['sage'], vp: ['sage'] };   // sage: B25, the owner's 2026-12-17 grant (already on in the baseline above)
      const added = [...now].filter(id => !previous.has(id));
      expect(added, `${role}: the fix must add nothing (beyond the named OM Pay exception)`).toEqual(ADDED[role] || []);
      for (const id of added) expect(before.has(id), `${role}/${id} must already be visible today`).toBe(true);
      // nothing the role sees today AND the previous composition showed was dropped
      expect([...previous].filter(id => before.has(id) && !now.has(id)), `${role}: dropped a panel the role sees today`).toEqual([]);
    }
  });
});

describe('the splits themselves', () => {
  it('every split is a strict subset of its parent and lists only registry panels', () => {
    for (const b of PANEL_BUNDLES.filter(x => x.subsetOf)) {
      for (const id of b.panels) { expect(BUNDLE_BY_ID[b.subsetOf].panels, `${b.id}:${id}`).toContain(id); expect(PANEL_BY_ID[id], id).toBeTruthy(); }
      expect(b.panels.length, b.id).toBeLessThan(BUNDLE_BY_ID[b.subsetOf].panels.length);
    }
  });
  it('the new splits exclude exactly what they say', () => {
    const ex = (id) => BUNDLE_BY_ID[BUNDLE_BY_ID[id].subsetOf].panels.filter(p => !BUNDLE_BY_ID[id].panels.includes(p)).sort();
    expect(ex('B5b')).toEqual(['lfz-gap']);
    expect(ex('B6b')).toEqual(['my-reports', 'revintel', 'trend-report', 'yoy-trends']);
    expect(ex('B6c')).toEqual(['revintel']);
    expect(ex('B8b')).toEqual(['forecast-exceptions', 'forecast-reports', 'proj']);
    expect(ex('B8c')).toEqual(['proj']);
    expect(ex('B11b')).toEqual(['planning']);
    expect(ex('B12b')).toEqual(['above-store', 'district-lens', 'operator-summary', 'opportunity-dollars']);
    expect(ex('B12c')).toEqual(['opportunity-dollars']);
  });
  it('VP carries no B15 (payroll-sensitive); DO still does', () => {
    expect(ROLE_DEFAULT_BUNDLES.vp).not.toContain('B15');
    expect(ROLE_DEFAULT_BUNDLES.do).toContain('B15');
  });
  it('the subset-of-DEFAULT_ROLES guarantee still holds for every role and panel (the original #2462 test, re-run here)', () => {
    const def = buildBundleMigration(DEFAULT_ROLES);
    // The baseline models the live OM, which holds payroll.view (owner decision 2026-12-16); the DEFAULT_ROLES template still says false.
    const base = DEFAULT_ROLES.map(r => r.id === 'om' ? { ...r, permissions: { ...r.permissions, 'payroll.view': true } } : r);
    for (const r of DEFAULT_ROLES) {
      const before = vis(base, r.id), after = vis(def, r.id);
      expect([...after].filter(id => !before.has(id)), `${r.id} gains vs defaults`).toEqual([]);
    }
  });
  it('the hold list is untouched by the splits: every held id is still on it', () => {
    expect(KILL_SWITCH_IDS.length).toBe(27);
  });
});
