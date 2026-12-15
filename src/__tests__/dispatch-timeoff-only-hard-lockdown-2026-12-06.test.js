// @ts-nocheck
// Dispatch 2026-12-06 (follow-on, "build this out to completion") — PR #2194 shipped "Time Off
// only" as (a) pin the new user to `manager` (lowest-privilege role template) + (b) one
// belt-and-suspenders ALLOW override for 'time-off'. That is an honest approximation: "every
// other panel is hidden" was an emergent property of `manager`'s own template (which still says
// yes to every perm:null panel, and to whatever its real perm keys grant), never an independent
// fact about the person. This file proves the REAL mechanism that replaces it:
// engine/permissions.js's timeOffLockdownPanelIds/buildTimeOffOnlyOverrideRows, feeding the
// already-live canSeePanel/resolvePanelOverride DENY-wins precedence from the 2026-12-05 dispatch.
//
// Per this repo's own "would this verification still pass if the change were reverted?" rule
// (CLAUDE.md, Dev Rules): every test below is written so that reverting buildTimeOffOnlyOverrideRows
// back to "write only an ALLOW override for time-off" (the OLD, PR #2194 behavior) makes it FAIL —
// not just the predicate in isolation, but through the real canSeePanel/isRestrictedToTimeOffOnly
// render-gate composition, and through an actual render of MinimalTimeOffShell vs. the real
// panel-registry-driven sidebar surface.
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import ReactDOMServer from 'react-dom/server';
import {
  DEFAULT_ROLES as CODE_DEFAULT_ROLES, canSeePanel, timeOffLockdownPanelIds, buildTimeOffOnlyOverrideRows,
} from '../engine/permissions.js';
// LEGACY-model fixture (2026-12-15, panel bundles): DEFAULT_ROLES now carry `enabledBundles`, under which
// disabledPanels and perm keys are not consulted (off-by-default model -- see
// dispatch-panel-bundles-2026-12-15.test.js). This file asserts the legacy opt-OUT mechanism, which is
// still live for any role with no enabledBundles (an un-migrated org_roles list, custom roles), so it
// runs against the roles with that one field stripped.
const DEFAULT_ROLES = CODE_DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
import { PANELS, PANEL_BY_ID, isRestrictedToTimeOffOnly, panelsForSection, testKitchenPanels } from '../app/panel-registry.js';

global.window = global.window || {
  innerWidth: 1200, addEventListener(){}, removeEventListener(){}, dispatchEvent(){},
};
global.performance = global.performance || { now: () => 0 };

const { MinimalTimeOffShell } = await import('../app/shell-minimal.js');
const h = React.createElement;
const roles = DEFAULT_ROLES.map(r => ({ ...r }));

describe('timeOffLockdownPanelIds — derived from the live registry, not hand-maintained', () => {
  it('is every real panel id except time-off, with no duplicates and nothing extra', () => {
    const ids = timeOffLockdownPanelIds();
    const allRealIds = PANELS.map(p => p.id);
    expect(ids).not.toContain('time-off');
    expect(new Set(ids).size).toBe(ids.length); // no duplicates
    expect(ids.length).toBe(allRealIds.length - 1);
    for (const id of ids) expect(allRealIds).toContain(id);
    for (const id of allRealIds) if (id !== 'time-off') expect(ids).toContain(id);
  });

  it('accepts an injected panel list (pure, testable) rather than only the live singleton', () => {
    const fake = [{ id: 'time-off' }, { id: 'a' }, { id: 'b' }];
    expect(timeOffLockdownPanelIds(fake).sort()).toEqual(['a', 'b']);
  });
});

describe('buildTimeOffOnlyOverrideRows — the exact override set a "Time Off only" flag writes', () => {
  it('returns [] with no userId (defensive — never writes an unscoped row)', () => {
    expect(buildTimeOffOnlyOverrideRows(null)).toEqual([]);
    expect(buildTimeOffOnlyOverrideRows(undefined)).toEqual([]);
    expect(buildTimeOffOnlyOverrideRows('')).toEqual([]);
  });

  it('one DENY row per non-time-off panel, scoped to this exact user, plus one ALLOW for time-off', () => {
    const rows = buildTimeOffOnlyOverrideRows('user-123');
    const denyRows = rows.filter(r => r.panel_id !== 'time-off');
    const allowRow = rows.find(r => r.panel_id === 'time-off');
    expect(denyRows.length).toBe(PANELS.length - 1);
    for (const r of denyRows) {
      expect(r.scope_type).toBe('user');
      expect(r.scope_id).toBe('user-123');
      expect(r.mode).toBe('deny');
    }
    expect(allowRow).toBeTruthy();
    expect(allowRow.scope_type).toBe('user');
    expect(allowRow.scope_id).toBe('user-123');
    expect(allowRow.mode).toBe('allow');
    // No panel appears twice (one row per id, deny XOR allow).
    const ids = rows.map(r => r.panel_id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('a custom note is carried onto every row when supplied', () => {
    const rows = buildTimeOffOnlyOverrideRows('user-123', { note: 'Applied via Admin > Users' });
    expect(rows.every(r => r.note === 'Applied via Admin > Users')).toBe(true);
  });
});

// The core correctness property, through the REAL render-gate composition (canSeePanel), not a
// synthetic `sees`. Mirrors the sibling 2026-12-05 test's "a per-user DENY on every other panel
// flips it true" case, but built from the actual production function under test instead of a
// hand-rolled override array — so a bug in buildTimeOffOnlyOverrideRows itself (wrong panel_id,
// wrong scope, a missed id) would be caught here even if a hand-rolled fixture elsewhere would not.
describe('buildTimeOffOnlyOverrideRows + canSeePanel — isRestrictedToTimeOffOnly actually flips true', () => {
  it('for the role this flow actually assigns today (manager)', () => {
    const overrides = buildTimeOffOnlyOverrideRows('restricted-1');
    const sees = (panel) => canSeePanel(panel, { roleId: 'manager', userId: 'restricted-1', roles, overrides });
    expect(sees(PANEL_BY_ID['time-off'])).toBe(true);
    expect(isRestrictedToTimeOffOnly(sees)).toBe(true);
  });

  // THE load-bearing property PR #2194 could not claim: this is the exact scenario the dispatch
  // flagged ("if a restricted user's role is ever changed... this person could end up seeing
  // panels they were never meant to"). The override rows are role-INDEPENDENT for every role
  // BELOW the admin/owner tier — a role change afterward among those roles must not unlock
  // anything.
  //
  // ⚠️ CORRECTED 2026-12-10 (decision dec-panel-override-admin-bypass-2026-12-05, resolved on The
  // Pass) — 'admin'/'owner' used to be IN this loop, asserting the lockdown held even through a
  // promotion to admin/owner. The owner was walked through two options (DENY wins even over
  // admin/owner, vs. admin/owner stay unconditionally un-restrictable) and explicitly picked the
  // latter. canSeePanel's precedence was flipped to match, so that old assertion is now FALSE by
  // design, not a regression — see the dedicated admin/owner-escape block right after this one,
  // which pins the new, correct behavior. Do not move 'admin'/'owner' back into this loop.
  for (const roleId of ['vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm']) {
    it(`still locked to Time Off only after a role change to "${roleId}" (DENY still applies below the admin/owner tier)`, () => {
      const overrides = buildTimeOffOnlyOverrideRows('restricted-1');
      const sees = (panel) => canSeePanel(panel, { roleId, userId: 'restricted-1', roles, overrides });
      expect(sees(PANEL_BY_ID['time-off'])).toBe(true);
      expect(isRestrictedToTimeOffOnly(sees)).toBe(true);
      // And spot-check a panel that role would normally see nothing-held-back on (e.g. Admin's
      // own Settings/Panel Manager, which only level-1 roles see at all) — still denied.
      expect(sees(PANEL_BY_ID['settings'])).toBe(false);
      expect(sees(PANEL_BY_ID['panel-manager'])).toBe(false);
    });
  }

  // The admin/owner carve-out, pinned explicitly (dec-panel-override-admin-bypass-2026-12-05):
  // the exact same override rows that hold for every other role are deliberately NOT consulted
  // once this person's role is admin/owner — canSeePanel's level-1 bypass short-circuits before
  // the DENY lookup ever runs. This is the one named exception, not an oversight; it mirrors
  // "admin/owner stay unconditionally un-restrictable" everywhere else in the app.
  for (const roleId of ['admin', 'owner']) {
    it(`a role change to "${roleId}" DELIBERATELY unlocks everything — admin/owner are never restricted`, () => {
      const overrides = buildTimeOffOnlyOverrideRows('restricted-1');
      const sees = (panel) => canSeePanel(panel, { roleId, userId: 'restricted-1', roles, overrides });
      expect(sees(PANEL_BY_ID['time-off'])).toBe(true); // still true — never relied on the override for this
      expect(isRestrictedToTimeOffOnly(sees)).toBe(false); // no longer "restricted" — they see everything
      expect(sees(PANEL_BY_ID['settings'])).toBe(true);
      expect(sees(PANEL_BY_ID['panel-manager'])).toBe(true);
      // Every other registered panel also resolves open, not just the two spot-checks above.
      for (const p of PANELS) expect(sees(p)).toBe(true);
    });
  }

  // Also role-independent in the other, more mundane direction: widening `manager`'s own
  // permission template later (the dispatch's other named failure mode) must not unlock anything
  // either, since nothing here depends on manager's template at all once the override rows exist.
  it('still locked even if the manager role template is hypothetically widened to admin-equivalent perms', () => {
    const widenedRoles = roles.map(r => r.id === 'manager' ? { ...r, permissions: { ...DEFAULT_ROLES.find(d => d.id === 'admin').permissions } } : r);
    const overrides = buildTimeOffOnlyOverrideRows('restricted-1');
    const sees = (panel) => canSeePanel(panel, { roleId: 'manager', userId: 'restricted-1', roles: widenedRoles, overrides });
    expect(isRestrictedToTimeOffOnly(sees)).toBe(true);
  });

  // Negative control proving these tests are not vacuous: PR #2194's OLD mechanism (role pin +
  // a single ALLOW override, no DENY rows at all) genuinely does NOT satisfy this property —
  // this is the exact bug being fixed, pinned so it can never silently regress back to it.
  it('the OLD mechanism (manager role + ALLOW-only override) was NOT actually locked down — contrast case', () => {
    const oldOverrides = [{ scope_type: 'user', scope_id: 'restricted-1', panel_id: 'time-off', mode: 'allow' }];
    const sees = (panel) => canSeePanel(panel, { roleId: 'manager', userId: 'restricted-1', roles, overrides: oldOverrides });
    expect(sees(PANEL_BY_ID['time-off'])).toBe(true);
    expect(isRestrictedToTimeOffOnly(sees)).toBe(false); // manager still sees other perm:null panels
    expect(sees(PANEL_BY_ID['about'])).toBe(true);
    // 'quick-capture', not 'sage' -- the 2026-12-08 topbar audit gated 'sage' to admin/owner
    // only (perm 'analytics.sageBeta'), so it no longer demonstrates this contrast case for
    // 'manager' (manager's own template now explicitly denies that key). 'quick-capture' is
    // still perm:null by design (see panel-registry.js's own comment on that id) and still
    // makes the same point.
    expect(sees(PANEL_BY_ID['quick-capture'])).toBe(true);
  });
});

// Render-through, not just the predicate: walks every section the real sidebar would iterate
// (panelsForSection) plus the real Test Kitchen list (testKitchenPanels), using the SAME `sees`
// App.js's seesPanel would compute once these rows are loaded, and confirms the ACTUAL nav/render
// surface collapses to nothing (every section empty, Test Kitchen empty) while the Time Off panel
// itself is still independently reachable — i.e. this is what the real sidebar would render, not
// an assumption about it.
describe('render-through: the real sidebar/Test-Kitchen panel lists collapse to nothing once locked', () => {
  // 2026-12-09: 'time-off' was promoted out of Test Kitchen (kind:'test-kitchen' -> kind:'nav',
  // the usual one-field flip -- owner: going live to a lot of people soon). Its section was
  // 'people' at the time, so it surfaced through panelsForSection('people', ...) directly, same
  // as any other nav panel, instead of only through the includeTestKitchen path.
  // 2026-12-14: moved again to section:'pinned' (owner request: pull Time Off out of People &
  // HR into its own persistent top-level sidebar item, see panel-registry.js's SECTIONS comment
  // on that id) -- updated here to match.
  it('panelsForSection/testKitchenPanels never surface any panel OTHER than time-off itself', () => {
    // time-off (kind:'nav', section:'pinned') is deliberately still visible through these same
    // functions -- that's the one real nav surface this person should have. The property under
    // test is that NOTHING ELSE is, not that these lists are empty outright.
    const overrides = buildTimeOffOnlyOverrideRows('restricted-1');
    const sees = (panel) => canSeePanel(panel, { roleId: 'manager', userId: 'restricted-1', roles, overrides });
    const sectionIds = [...new Set(PANELS.map(p => p.section))];
    for (const sectionId of sectionIds) {
      const ids = panelsForSection(sectionId, sees).map(p => p.id);
      const expected = sectionId === 'pinned' ? ['time-off'] : [];
      expect(ids, sectionId).toEqual(expected);
      const withTk = panelsForSection(sectionId, sees, { includeTestKitchen: true }).map(p => p.id);
      expect(withTk.every(id => id === 'time-off')).toBe(true);
    }
    // No longer surfaces through Test Kitchen at all -- it's a plain nav panel now.
    expect(testKitchenPanels(sees).map(p => p.id)).toEqual([]);
  });

  it('but the Time Off panel itself is still independently reachable via canSeePanel directly', () => {
    const overrides = buildTimeOffOnlyOverrideRows('restricted-1');
    expect(canSeePanel(PANEL_BY_ID['time-off'], { roleId: 'manager', userId: 'restricted-1', roles, overrides })).toBe(true);
  });

  // The actual component App.js swaps in once isRestrictedToTimeOffOnly is true — a real render
  // (react-dom/server), not just asserting the boolean. Confirms the thing a locked-down user
  // would actually see is the minimal shell (no sidebar, no AppTopbar chrome), with the panel
  // content passed through untouched — same technique the sibling 2026-12-06 shell test uses.
  it('App.js\'s actual branch target (MinimalTimeOffShell) renders Time Off content with none of the full-shell nav/chrome', () => {
    const overrides = buildTimeOffOnlyOverrideRows('restricted-1');
    const sees = (panel) => canSeePanel(panel, { roleId: 'manager', userId: 'restricted-1', roles, overrides });
    expect(isRestrictedToTimeOffOnly(sees)).toBe(true); // the exact condition App.js's branch checks
    const html = ReactDOMServer.renderToStaticMarkup(
      h(MinimalTimeOffShell, { perm: () => false, onOpenModal: () => {} },
        h('div', null, 'TIME_OFF_CONTENT_MARKER')),
    );
    expect(html).toContain('TIME_OFF_CONTENT_MARKER');
    expect(html).toContain('TIME OFF');
    for (const navLabel of ['Analytics', 'Scheduling', 'Reports', 'Admin', 'Forecasting', 'Panel Manager']) {
      expect(html).not.toContain(navLabel);
    }
  });
});
