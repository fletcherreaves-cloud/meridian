// @ts-nocheck
// @vitest-environment happy-dom
//
// Dispatch 2026-12-05 -- the real fix for the non-determinism a visual-regression probe found
// (memory/finding-visual-regression-2026-12-05.md's "determinism finding"): reloading the
// identical `?panel=curated-home` URL in fresh browser contexts produced different flag counts
// and different footer row counts each time. Root cause: this panel's district-wide flag scan
// (computeMorningBrief -> buildCuratedHomeItems) reads whatever SUBSET of the cloud/auto
// streams has landed in `ds` at the moment this component first renders -- different on every
// fresh load, same shape as dispatch #159's Performance-Reviews auto-fill race.
//
// This test proves the UI-level fix at the real call site (this project's "verification must
// touch the call site" standing rule -- a test that only asserted the flag engine is a pure
// function, as this repo's own finding file already measured, would still pass unchanged if
// the gating below were reverted). Mirrors dispatch #159's own two-test shape
// (src/__tests__/dispatch-159-review-autofill-button-gate.test.js): one test with
// `dataReady:false` proving the stale/partial body never reaches the screen, one with
// `dataReady:true` (and the default, no-prop case) proving the real content is unaffected.
//
// See memory/finding-curated-home-race-fix-2026-12-05.md for the fix writeup + the live
// before/after Playwright probe measurements.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const loadUserSettingMock = vi.fn();
const saveUserSettingMock = vi.fn();
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel that uses
  // LocationSelector's checklist variant (curated-home.js's own scope picker included).
  loadCustomLocationGroups: async () => [],
  loadUserSetting: (...args) => loadUserSettingMock(...args),
  saveUserSetting: (...args) => saveUserSettingMock(...args),
  loadInvCountSessions: async () => [],
  saveRecommendation: async () => ({ saved: 0, errors: [] }),
}));

// Real flag content -- same fixture shape curated-home-game-plan.test.js already uses. The
// point of this fixture is that it's non-empty: if `bodyReady` gating were reverted (or broken),
// this content would simply always render regardless of `dataReady`, and the "not ready" test
// below would catch that by finding it anyway.
const BRIEF_FIXTURE = {
  stores: [{ loc: '3708', name: 'Ardmore-Broadway', hasData: true,
    flags: [{ id: 'DRAWER_OPENS', name: 'DRAWER_OPENS', icon: '💰', category: 'controls', severity: 'RED',
      headline: '19 drawer opens — HIGH cash integrity risk', detail: 'detail', action: 'action' }] }],
  summary: { red: 1, amber: 0, green: 0, noData: 0, totalFlags: 1 },
};
vi.mock('../features/morning-brief.js', () => ({
  computeMorningBrief: () => BRIEF_FIXTURE,
  getLatestBriefDate: () => new Date('2026-12-05T12:00:00'),
  useBriefDarByLoc: () => ({}),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { CuratedHomePanel } = await import('../views/curated-home.js');

let container, root;
beforeEach(() => {
  loadUserSettingMock.mockReset().mockResolvedValue(null);
  saveUserSettingMock.mockReset().mockResolvedValue(undefined);
  try { localStorage.clear(); } catch {}
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

async function mount(props) {
  await act(async () => {
    root.render(React.createElement(CuratedHomePanel, { ds: {}, settings: {}, role: 'gm', darRows: [], ...props }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
}

describe('CuratedHomePanel — dataReady gates the flag-dependent body, not the header chrome (2026-12-05)', () => {
  it('dataReady=false: the real flagged content is withheld, a loading message shows instead -- never a partial/racy render', async () => {
    await mount({ dataReady: false });
    // The real data never reaches the screen while the cloud streams are still landing.
    expect(container.textContent).not.toContain('19 drawer opens');
    expect(container.textContent).not.toContain('Ardmore-Broadway');
    expect(container.textContent).not.toContain("Today's one thing"); // GamePlanFormat's own body text
    expect(container.textContent).toMatch(/still loading live data/i);
    // The stable header chrome (format picker) IS still present -- this gate only replaces the
    // BODY, matching the visual-regression suite's clipped screenshot assumption.
    expect(Array.from(container.querySelectorAll('button')).some(b => b.textContent === 'Game Plan')).toBe(true);
  });

  it('dataReady=true: the same fixture renders its real content immediately, unaffected by the gate', async () => {
    await mount({ dataReady: true });
    expect(container.textContent).toContain('19 drawer opens');
    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain("Today's one thing");
    expect(container.textContent).not.toMatch(/still loading live data/i);
  });

  it('dataReady omitted (default true) -- every existing render path/test that never passed this prop keeps working unchanged', async () => {
    await mount({});
    expect(container.textContent).toContain('19 drawer opens');
    expect(container.textContent).not.toMatch(/still loading live data/i);
  });

  it('dataReady=false also withholds the generic Checklist/Bullets/Narrative body (district altitude, non-default-format branch)', async () => {
    await mount({ dataReady: false, role: 'owner' }); // 'owner' -> district altitude -> defaults to 'bridge', but Checklist is reachable via the picker
    const checklistBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Checklist');
    expect(checklistBtn, 'Checklist entry not found in format picker').toBeTruthy();
    await act(async () => { checklistBtn.click(); });
    expect(container.textContent).not.toContain('19 drawer opens');
    expect(container.textContent).toMatch(/still loading live data/i);
    // Flag/item counts in the subtitle line are withheld too, not just the card list below.
    expect(container.textContent).not.toMatch(/\d+\s+flags?\s*·\s*\d+\s+items?/);
  });
});
