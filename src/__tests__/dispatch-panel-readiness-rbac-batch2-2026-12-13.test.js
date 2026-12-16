// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 2 — RBAC/gating fixes that live inside App.js's own
// render switch, which is too large to mount in full (see time-off-e2e-harness.test.js's own
// note: "the minimal restricted-user shell in App.js/shell.js... nothing here guesses at their
// API"). Per CLAUDE.md's "would this verification still pass if the change were reverted?" rule,
// these are source-level guards on the exact call sites (not just the engine functions they
// call) — the same technique dispatch-156-monthly-targets-cloud-precedence.test.js and
// changelog-version.test.js already use against this same file.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

const APP_SRC = readFileSync('src/app/App.js', 'utf8');

describe('Stream Health — route-panel render site is no longer perm-blind (direct-URL bypass)', () => {
  it('the stream-health RoutePanelShell render site checks seesPanel before rendering StreamHealthPanel', () => {
    const m = APP_SRC.match(/routePanel===['"]stream-health['"][^\n]*/);
    expect(m, 'stream-health render-site line not found — did the id or the render shape change?').toBeTruthy();
    expect(m[0]).toMatch(/seesPanel\(PANEL_BY_ID\['stream-health'\]\)/);
  });

  it('a generic routePanel permission-guard effect exists, keyed on seesPanel/PANEL_BY_ID[routePanel]', () => {
    // 2026-12-15: the guard is the pure routeStillAllowed(routePanel, seesPanel) (permissions.js) -- its 'legal'
    // exemption is tested behaviorally in dispatch-panel-bundles-2026-12-15.test.js.
    expect(APP_SRC).toMatch(/if\s*\(!routeStillAllowed\(routePanel,\s*seesPanel\)\)\s*goRoute\(null\)/);
  });
});

describe('Reports Hub — subscription launch path now matches each report\'s own registry perm', () => {
  it('the my-reports render site checks seesPanel before rendering ReportsHub', () => {
    const m = APP_SRC.match(/routePanel===['"]my-reports['"]&&[^\n]*h\(ReportsHub,/);
    expect(m, 'my-reports render-site line not found').toBeTruthy();
    expect(m[0]).toMatch(/seesPanel\(PANEL_BY_ID\['my-reports'\]\)/);
  });

  it('onOpenPanel (direct-launch catalog tiles) re-checks seesPanel before goRoute, not a bare goRoute(id)', () => {
    expect(APP_SRC).toMatch(/onOpenPanel:\(id\)=>\{\s*const p=PANEL_BY_ID\[id\];\s*if\(p&&!seesPanel\(p\)\)\s*return;\s*goRoute\(id\);\s*\}/);
  });

  it('the above-store subscription branch is gated on analytics.district — the real registry perm for that panel, not left ungated', () => {
    const m = APP_SRC.match(/else\s*\{\s*if\(!perm\('analytics\.district'\)\)[^\n]*setAboveStoreInit[^\n]*goRoute\('above-store'\);\s*\}/);
    expect(m, 'above-store subscription branch no longer has its own analytics.district gate').toBeTruthy();
  });
});

describe('What You Can Do (role-explainer) — now threads the real override-aware seesPanel through', () => {
  it('App.js passes seesPanel into RoleExplainerPanel at its render site', () => {
    const m = APP_SRC.match(/routePanel===['"]role-explainer['"][^\n]*/);
    expect(m, 'role-explainer render-site line not found').toBeTruthy();
    expect(m[0]).toMatch(/seesPanel/);
  });
});

describe('Forms Library — userRole now threaded through at the render site', () => {
  it('App.js passes userRole (effectiveRole) into FormsLibraryPanel', () => {
    const m = APP_SRC.match(/showFormsLibrary&&h\(FormsLibraryPanel,\{[^}]*\}\)/);
    expect(m, 'FormsLibraryPanel render-site call not found').toBeTruthy();
    expect(m[0]).toMatch(/userRole:effectiveRole/);
  });
});
