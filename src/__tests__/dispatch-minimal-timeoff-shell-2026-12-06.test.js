// @ts-nocheck
// Dispatch 2026-12-06 — the minimal, single-purpose top-level shell (src/app/shell-minimal.js)
// that App.js renders INSTEAD OF the real AppSidebar+AppTopbar for a user whose entire visible
// panel surface (panel_access_overrides-restricted, dispatch 2026-12-06's wiring) reduces to
// exactly the Time Off panel. Two things this file has to prove, per the dispatch's own
// non-negotiable bar:
//   1. panel-registry.js's isRestrictedToTimeOffOnly is a correct pure predicate in isolation.
//   2. It is FALSE for every one of this app's real role templates today (panelAccessOverrides
//      has zero live rows), so App.js's new early-return branch never fires for an existing
//      user — the single most important correctness property of this change, per the dispatch's
//      own instructions. This is checked against the REAL DEFAULT_ROLES ladder + the REAL
//      canSeePanel/PANELS, not a synthetic stand-in for either, so a future change to either
//      that accidentally makes some real role single-panel-restricted would fail this test loudly
//      rather than silently start showing the minimal shell to someone it was never meant for.
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import ReactDOMServer from 'react-dom/server';
import { DEFAULT_ROLES as CODE_DEFAULT_ROLES, canSeePanel } from '../engine/permissions.js';
// LEGACY-model fixture (2026-12-15, panel bundles): DEFAULT_ROLES now carry `enabledBundles`, under which
// disabledPanels and perm keys are not consulted (off-by-default model -- see
// dispatch-panel-bundles-2026-12-15.test.js). This file asserts the legacy opt-OUT mechanism, which is
// still live for any role with no enabledBundles (an un-migrated org_roles list, custom roles), so it
// runs against the roles with that one field stripped.
const DEFAULT_ROLES = CODE_DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
import { PANEL_BY_ID, PANELS, isRestrictedToTimeOffOnly } from '../app/panel-registry.js';

// MinimalTimeOffShell renders NotificationBell (src/app/shell.js), which — like AppSidebar in
// the sibling dispatch-panel-access-overrides-wiring test — reads window.innerWidth-shaped globals
// at module scope in sibling code paths. Same shim, same reasoning.
global.window = global.window || {
  innerWidth: 1200, addEventListener(){}, removeEventListener(){}, dispatchEvent(){},
};
global.performance = global.performance || { now: () => 0 };

const { MinimalTimeOffShell } = await import('../app/shell-minimal.js');
const h = React.createElement;

describe('isRestrictedToTimeOffOnly — pure predicate, synthetic sees', () => {
  it('true when `sees` says yes to time-off and no to literally everything else', () => {
    const sees = (p) => p.id === 'time-off';
    expect(isRestrictedToTimeOffOnly(sees)).toBe(true);
  });

  it('false when `sees` also allows one other panel (e.g. a perm:null panel like "about")', () => {
    const sees = (p) => p.id === 'time-off' || p.id === 'about';
    expect(isRestrictedToTimeOffOnly(sees)).toBe(false);
  });

  it('false when `sees` also allows one other panel of a DIFFERENT kind (hub-tab/optional/internal/test-kitchen) -- not just a nav-rendered one', () => {
    const hubTab = PANELS.find(p => p.kind === 'hub-tab');
    const optional = PANELS.find(p => p.kind === 'optional');
    const internal = PANELS.find(p => p.kind === 'internal');
    const testKitchen = PANELS.find(p => p.kind === 'test-kitchen' && p.id !== 'time-off');
    expect(hubTab && optional && internal && testKitchen).toBeTruthy(); // fixtures exist
    for (const extra of [hubTab, optional, internal, testKitchen]) {
      const sees = (p) => p.id === 'time-off' || p.id === extra.id;
      expect(isRestrictedToTimeOffOnly(sees)).toBe(false);
    }
  });

  it('false when `sees` denies time-off itself, even if it denies everything else too', () => {
    const sees = () => false;
    expect(isRestrictedToTimeOffOnly(sees)).toBe(false);
  });

  it('false for a non-function `sees` (defensive — never throws)', () => {
    expect(isRestrictedToTimeOffOnly(undefined)).toBe(false);
    expect(isRestrictedToTimeOffOnly(null)).toBe(false);
  });

  it('time-off panel itself really exists in the registry (fixture sanity)', () => {
    expect(PANEL_BY_ID['time-off']).toBeTruthy();
    expect(PANEL_BY_ID['time-off'].perm).toBe(null);
  });
});

// The non-negotiable property: with panelAccessOverrides empty/omitted (today's universal real
// state — the mechanism has zero live rows as of this dispatch), isRestrictedToTimeOffOnly must
// be false for EVERY real role template, so App.js's new early-return branch is dead code today
// and the minimal shell never activates for an existing user.
describe('isRestrictedToTimeOffOnly — false for every real role template today (no overrides)', () => {
  const roles = DEFAULT_ROLES.map(r => ({ ...r }));

  for (const role of DEFAULT_ROLES) {
    it(`role "${role.id}" is not restricted to time-off-only with zero override rows`, () => {
      const sees = (panel) => canSeePanel(panel, { roleId: role.id, roles, overrides: [] });
      // Sanity: this role really can see time-off (perm:null -- every role can request time off).
      expect(sees(PANEL_BY_ID['time-off'])).toBe(true);
      // And the real property under test: at least one OTHER panel is also visible to them today
      // (several registry panels carry perm:null — 'about'/'workflow'/'sage'/etc. -- so a plain
      // role-template narrowing, with no override, never isolates anyone down to one panel).
      expect(isRestrictedToTimeOffOnly(sees)).toBe(false);
    });
  }

  it('still false even with panelAccessOverrides passed as undefined (the real App.js default before any row loads)', () => {
    for (const role of DEFAULT_ROLES) {
      const sees = (panel) => canSeePanel(panel, { roleId: role.id, roles, overrides: undefined });
      expect(isRestrictedToTimeOffOnly(sees)).toBe(false);
    }
  });
});

// Proves the OTHER direction too: isRestrictedToTimeOffOnly is not vacuously false — a real,
// deliberately narrow override row set (every panel but time-off denied for one user) does flip
// it true against the REAL canSeePanel/PANELS, which is exactly the state App.js's new branch is
// waiting for.
describe('isRestrictedToTimeOffOnly — true once a real narrow override row set exists', () => {
  it('a per-user DENY on every other panel (ALLOW implicit for time-off, perm:null) flips it true', () => {
    const roles = DEFAULT_ROLES.map(r => ({ ...r }));
    const userId = 'restricted-user-1';
    const overrides = PANELS
      .filter(p => p.id !== 'time-off')
      .map(p => ({ scope_type: 'user', scope_id: userId, panel_id: p.id, mode: 'deny' }));
    const sees = (panel) => canSeePanel(panel, { roleId: 'manager', userId, roles, overrides });
    expect(sees(PANEL_BY_ID['time-off'])).toBe(true);
    expect(isRestrictedToTimeOffOnly(sees)).toBe(true);
  });
});

// Renders the REAL MinimalTimeOffShell (react-dom/server, same technique the sibling
// panel-access-overrides wiring test uses) and reads the rendered text — not just the predicate's
// return value. Confirms the actual header shape (icon+wordmark, bell, avatar) and that nothing
// from the full AppTopbar/AppSidebar (location pills, date range presets, SAGE, search, nav
// sections) leaks in, since this component imports none of that.
function renderShellTexts(children) {
  const html = ReactDOMServer.renderToStaticMarkup(
    h(MinimalTimeOffShell, { perm: () => false, onOpenModal: () => {} }, children),
  );
  return html.replace(/<[^>]+>/g, '|').split('|').map(s => s.trim()).filter(Boolean);
}

describe('MinimalTimeOffShell — real render, right content, no full-shell leakage', () => {
  it('renders the TIME OFF wordmark and the panel content passed as children', () => {
    const texts = renderShellTexts(h('div', null, 'TIME_OFF_PANEL_MARKER'));
    expect(texts).toContain('TIME OFF');
    expect(texts).toContain('TIME_OFF_PANEL_MARKER');
  });

  it('does not render any AppTopbar-only control (date presets, SAGE, search, Pre-Brief)', () => {
    const texts = renderShellTexts(h('div', null, 'x'));
    for (const stray of ['This Week', 'Next Week', 'Month to Date', 'SAGE', 'Pre-Brief', '🧠']) {
      expect(texts).not.toContain(stray);
    }
  });

  // Owner-reported 2026-12-06 ("notification bell leak") — NotificationBell's old gate was a
  // single blanket perm('analytics.store') check that hid the ENTIRE bell for a role lacking
  // that permission, even for a Time-Off-only restricted account's own time_off notifications.
  // That gate is gone: the bell toggle now always renders (visibility is decided per-row/per-
  // source against `seesPanel`, not by hiding the whole bell). This replaces the old "hides
  // itself" test with the deliberate opposite assertion, and proves `seesPanel` threads through
  // this shell to the real NotificationBell without crashing.
  it('NotificationBell always renders its toggle under this shell, even when seesPanel denies every panel', () => {
    const html = ReactDOMServer.renderToStaticMarkup(
      h(MinimalTimeOffShell, { seesPanel: () => false, onOpenModal: () => {} }, 'x'),
    );
    expect(html).toContain('🔔');
  });

  it('renders the owner-confirmed icon tile (an svg glyph, not an emoji) using real theme tokens, never a literal hex', () => {
    const html = ReactDOMServer.renderToStaticMarkup(
      h(MinimalTimeOffShell, { perm: () => false, onOpenModal: () => {} }, 'x'),
    );
    expect(html).toContain('<svg');
    // The calendar glyph's own path data (same path as the mockup's SVG) -- confirms the real
    // icon markup is present, not a placeholder.
    expect(html).toContain('M8 2v4M16 2v4M3 9h18');
    expect(html).not.toMatch(/#0a0a0a|#fff(?!f)|#ffffff/i);
  });

  it('avatar click opens the hooked-in Profile callback when one is supplied, instead of the local fallback menu', () => {
    // Static SSR markup can't exercise a click, but it can prove the prop is actually wired to
    // the button rather than silently ignored: with onOpenProfile supplied, the fallback
    // sign-out-only dropdown markup must never be present (toggle() calls onOpenProfile()
    // instead of ever setting the local `open` state that would render it).
    const withHook = ReactDOMServer.renderToStaticMarkup(
      h(MinimalTimeOffShell, { perm: () => false, onOpenModal: () => {}, onOpenProfile: () => {} }, 'x'),
    );
    expect(withHook).toContain('title="Profile"');
    expect(withHook).not.toContain('title="Account"');
  });

  it('falls back to a local Account menu trigger when onOpenProfile is omitted (today\'s real wiring)', () => {
    const withoutHook = ReactDOMServer.renderToStaticMarkup(
      h(MinimalTimeOffShell, { perm: () => false, onOpenModal: () => {} }, 'x'),
    );
    expect(withoutHook).toContain('title="Account"');
  });
});
