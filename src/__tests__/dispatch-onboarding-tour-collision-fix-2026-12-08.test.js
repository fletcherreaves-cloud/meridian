// @vitest-environment happy-dom
// @ts-nocheck
// Onboarding-tour collision fix (2026-12-08) -- implements Finding 1 of
// memory/plan-help-docs-ux-structure-2026-12-08.md: src/app/App.js used to mount TWO unrelated
// first-run tours unconditionally -- src/components/OnboardingTour.js (a narrow, anchor-skip-safe
// 4-step spotlight tour, fires via a sessionStorage flag on the real first-sign-in path) and
// src/views/tutorial.js's TutorialOverlay (an older 9-step full-screen modal naming specific
// panels, fired automatically via a bare `shouldShowTutorial()` localStorage check with no role
// or anchor awareness). Both could fire simultaneously for a brand-new user's first sign-in.
//
// Full details + what was measured: memory/finding-onboarding-tour-collision-fix-2026-12-08.md.
//
// App.js's top-level `App` component is never mounted directly in this suite (it needs a real
// Supabase/auth environment) -- same convention every other App.js-sourced test in this repo
// already follows (WorkflowGuidePanel/PanelManagerPanel/SchedulingHubPanel etc. are all tested
// as named exports or via source inspection, never by rendering the default `App` export). So
// this file proves the fix two ways: (1) source-level assertions on the exact wiring that used
// to cause the collision, the same technique tutorial-topbar-reachable.test.js already uses for
// this same component, and (2) real-render behavioral tests of OnboardingTour/TutorialOverlay
// themselves (already covered individually elsewhere; here only the NEW collision-relevant
// behavior is added).
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { DEFAULT_ROLES as CODE_DEFAULT_ROLES, canSeePanel } from '../engine/permissions.js';
// LEGACY-model fixture (2026-12-15, panel bundles): DEFAULT_ROLES now carry `enabledBundles`, under which
// disabledPanels and perm keys are not consulted (off-by-default model -- see
// dispatch-panel-bundles-2026-12-15.test.js). This file asserts the legacy opt-OUT mechanism, which is
// still live for any role with no enabledBundles (an un-migrated org_roles list, custom roles), so it
// runs against the roles with that one field stripped.
const DEFAULT_ROLES = CODE_DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
import { PANEL_BY_ID, PANELS, isRestrictedToTimeOffOnly } from '../app/panel-registry.js';
import { shouldShowTutorial, resetTutorial } from '../views/tutorial.js';

const APP_SRC = fs.readFileSync('src/app/App.js', 'utf8');

describe('TutorialOverlay no longer auto-fires on first launch (only one tour can fire for a fresh sign-in)', () => {
  it('showTutorial\'s initial state is a hardcoded false, not shouldShowTutorial()', () => {
    const decl = APP_SRC.match(/const \[showTutorial, setShowTutorial\] = useState\(([^)]*)\);/);
    expect(decl).toBeTruthy();
    expect(decl[1].trim()).toBe('false');
    expect(decl[1]).not.toMatch(/shouldShowTutorial/);
  });

  it('App.js no longer imports shouldShowTutorial from tutorial.js (nothing left to call it)', () => {
    const importLine = APP_SRC.match(/import \{[^}]*\} from '\.\.\/views\/tutorial\.js';/);
    expect(importLine).toBeTruthy();
    expect(importLine[0]).not.toMatch(/shouldShowTutorial/);
    expect(importLine[0]).toMatch(/TutorialOverlay/);
    // resetTutorial is still imported -- the manual "Start Tour" replay path (below) needs it.
    expect(importLine[0]).toMatch(/resetTutorial/);
  });

  it('the ONLY place setShowTutorial(true) is ever called (as code, not a comment) is the manual Start Tour wiring', () => {
    const codeOnly = APP_SRC.split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
    const setTrueCalls = [...codeOnly.matchAll(/setShowTutorial\(true\)/g)];
    expect(setTrueCalls.length).toBe(1);
    // That one call site is WorkflowGuidePanel's onStartTour handler, and it resets the legacy
    // flag first -- a deliberate manual replay, not a disguised auto-fire.
    expect(APP_SRC).toMatch(/onStartTour:\(\)=>\{setShowWorkflow\(false\);resetTutorial\(\);setShowTutorial\(true\);\}/);
  });

  // The exact pre-fix condition that used to cause the collision: a completely fresh browser
  // (mf_tutorial_v1 never set) is precisely the case shouldShowTutorial() reports as "should
  // show". Proving that function still reports true here, while the two tests above prove
  // App.js no longer wires it into showTutorial's initial state, together show the collision
  // condition is real and is the thing that got fixed -- not a stale/already-impossible case.
  it('shouldShowTutorial() still reports true for a fresh browser (the collision precondition), but App.js ignores it', () => {
    try { localStorage.removeItem('mf_tutorial_v1'); } catch {}
    expect(shouldShowTutorial()).toBe(true);
  });

  it('TutorialOverlay is kept in the codebase (manual replay still real) -- not deleted outright', () => {
    expect(APP_SRC).toMatch(/import \{ TutorialOverlay, resetTutorial \} from '\.\.\/views\/tutorial\.js';/);
    expect(APP_SRC).toMatch(/showTutorial&&h\(TutorialOverlay,\{onClose:/);
  });
});

describe('a Time-Off-only restricted role never gets steered toward a panel it cannot open', () => {
  it('the timeOffOnlyRestricted early return in App.js appears before BOTH tours\' render call sites', () => {
    const restrictedIdx = APP_SRC.indexOf('if (timeOffOnlyRestricted) {');
    const onboardingTourIdx = APP_SRC.indexOf("h(OnboardingTour, null)");
    const tutorialOverlayIdx = APP_SRC.indexOf('showTutorial&&h(TutorialOverlay,{onClose:');
    expect(restrictedIdx).toBeGreaterThan(-1);
    expect(onboardingTourIdx).toBeGreaterThan(-1);
    expect(tutorialOverlayIdx).toBeGreaterThan(-1);
    // A `return` inside the function body executes before any later statement runs, so an
    // earlier source index for the early return means neither tour's h() call is ever reached
    // once timeOffOnlyRestricted is true.
    expect(restrictedIdx).toBeLessThan(onboardingTourIdx);
    expect(restrictedIdx).toBeLessThan(tutorialOverlayIdx);
  });

  it('isRestrictedToTimeOffOnly is false for every real role template today (no tour-gating regression risk)', () => {
    const roles = DEFAULT_ROLES.map(r => ({ ...r }));
    for (const role of DEFAULT_ROLES) {
      const sees = (panel) => canSeePanel(panel, { roleId: role.id, roles, overrides: [] });
      expect(isRestrictedToTimeOffOnly(sees)).toBe(false);
    }
  });

  it('a real narrow per-user override DOES flip isRestrictedToTimeOffOnly true (the branch that hides both tours is reachable, not dead)', () => {
    const roles = DEFAULT_ROLES.map(r => ({ ...r }));
    const userId = 'restricted-user-1';
    const overrides = PANELS
      .filter(p => p.id !== 'time-off')
      .map(p => ({ scope_type: 'user', scope_id: userId, panel_id: p.id, mode: 'deny' }));
    const sees = (panel) => canSeePanel(panel, { roleId: 'manager', userId, roles, overrides });
    expect(isRestrictedToTimeOffOnly(sees)).toBe(true);
  });

  it('none of OnboardingTour\'s 4 spotlight anchors correspond to a permission-gated registry panel', () => {
    // sidebar/home/scope-filter/bell are shell chrome (AppSidebar's container, the always-
    // rendered Home nav item, AppTopbar's scope pills, NotificationBell), never panel-registry
    // entries -- so the remaining tour has no step that could ever point at a panel a role is
    // denied. Confirms OnboardingTour's anchor-skip-safe behavior isn't accidentally masking a
    // real gated-panel step; there simply isn't one.
    for (const anchorId of ['sidebar', 'home', 'scope-filter', 'bell']) {
      expect(PANEL_BY_ID[anchorId]).toBeUndefined();
    }
  });
});
