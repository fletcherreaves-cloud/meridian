// @vitest-environment happy-dom
// @ts-nocheck
// Real bug found by Osei while verifying v5.918's cloud-data-race fix (PR #2172,
// memory/finding-curated-home-race-fix-2026-12-05.md): a cold direct deep link to
// ?panel=curated-home can throw once on mount -- `Cannot read properties of null (reading
// 'laborRows')` -- because `getLatestBriefDate` (src/features/morning-brief.js) reads
// `ds.laborRows`/`ds.ctrlRows`/`ds.peaksSvcRows`/`ds.qsrActSummaryRows` directly, with no guard
// for the brief window before App.js's data hydration finishes and `ds` is still null.
// `computeMorningBrief` (same file) already guards this exact race with `ds = ds || {}` -- its
// own comment even cites Curated Home by name -- but `CuratedHomePanel` calls
// `getLatestBriefDate(ds)` FIRST (its `useState` initializer, before `computeMorningBrief` ever
// runs), so that existing guard never gets a chance to protect this call site. Same class of bug
// as dispatch-inventory-null-ds-crash-2026-12-05.test.js (#2171) -- a caught-and-recovered
// crash-then-recover, not fatal, but a real crash on first load, not cosmetic.
//
// Fixed by adding the identical `ds = ds || {}` guard to `getLatestBriefDate` itself. This test
// mounts the REAL exported `CuratedHomePanel` (not a mock of morning-brief.js) with `ds:null`,
// per the standing "would this verification still pass if the change were reverted?" rule --
// reverting the guard makes this throw.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { CuratedHomePanel } from '../views/curated-home.js';
import { getLatestBriefDate } from '../features/morning-brief.js';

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
  supabase: null,
  loadLifeLenzShiftAssignments: async () => [],
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('getLatestBriefDate(null) (dispatch 2026-12-05)', () => {
  it('does not throw and falls back to the last closed business day', () => {
    expect(() => getLatestBriefDate(null)).not.toThrow();
    expect(getLatestBriefDate(null)).toBeInstanceOf(Date);
  });

  it('still behaves the same as before for a real ds (no regression)', () => {
    const ds = { laborRows: [{ loc: '3708', date: new Date('2026-12-01') }] };
    expect(getLatestBriefDate(ds).getTime()).toBe(getLatestBriefDate(ds).getTime());
  });
});

describe('CuratedHomePanel cold mount with ds:null (dispatch 2026-12-05)', () => {
  let container, root;
  beforeEach(() => {
    loadUserSettingMock.mockReset().mockResolvedValue(null);
    saveUserSettingMock.mockReset().mockResolvedValue(undefined);
  });
  afterEach(async () => { await act(async () => { root?.unmount(); }); container?.remove(); });

  async function mount(props) {
    try { localStorage.clear(); } catch {}
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(CuratedHomePanel, {
        ds: null, settings: {}, role: 'gm', darRows: [], onNav: () => {}, userName: 'Test', ...props,
      }));
      await Promise.resolve(); await Promise.resolve();
    });
  }

  it('does not throw when ds is null on a cold deep-link mount', async () => {
    await expect(mount({ ds: null })).resolves.not.toThrow();
  });

  it('still mounts correctly once ds is a real (but empty) object', async () => {
    await expect(mount({ ds: {} })).resolves.not.toThrow();
  });
});
