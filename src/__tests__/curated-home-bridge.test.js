// @ts-nocheck
// The Bridge (owner request 2026-11-07, built 2026-12-05) -- the front-facing District/VP/
// Owner/Admin home screen, layered on CuratedHomePanel the same way Game Plan/The Patch/The
// Ledger already are (see their own dedicated test files for that same pattern).
// @vitest-environment happy-dom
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
  // Task #125/#128 -- HuddleNarrative also loads count-cycle session history on mount; none of
  // this file's tests are about that, so "nothing on record" keeps every existing test unchanged.
  loadInvCountSessions: async () => [],
  saveRecommendation: async () => ({ saved: 0, errors: [] }),
}));

function flag(id, over) {
  return { id, name: id, icon: '💰', category: 'controls', severity: 'RED',
    headline: `${id} headline`, detail: `${id} detail`, action: `${id} action`, ...over };
}
let BRIEF_FIXTURE;
function freshBrief() {
  return {
    // Real seeded locs (src/constants.js): 3708/24471 share supervisor ZüKarr Eaves (Oklahoma),
    // 5183 is Krystiana Langford (Oklahoma, a different patch), 10034 is Brad Denley (Florida) --
    // real org data, not a parallel fixture, same stores curated-home-operator-ledger.test.js
    // already uses for the exact same reason.
    stores: [
      { loc: '3708', name: 'Ardmore-Broadway', hasData: true, sales: 10000, vsLYSales: 2, laborPct: 0.25, smgOsat: 90,
        severity: 'RED', flags: [flag('DRAWER_OPENS', { severity: 'RED', headline: '19 drawer opens — HIGH cash integrity risk' })] },
      { loc: '24471', name: 'Ardmore-Cooper', hasData: true, sales: 8000, vsLYSales: 2, laborPct: 0.25, smgOsat: 90, severity: 'GREEN', flags: [] },
      { loc: '5183', name: 'Chickasha', hasData: true, sales: 9000, vsLYSales: 9, laborPct: 0.24, smgOsat: 91, severity: 'GREEN', flags: [] },
      { loc: '10034', name: 'Bonifay', hasData: true, sales: 12000, vsLYSales: 6, laborPct: 0.23, smgOsat: 92, severity: 'GREEN', flags: [] },
    ],
    summary: { red: 1, amber: 0, green: 3, noData: 0, totalFlags: 1 },
  };
}
vi.mock('../features/morning-brief.js', () => ({
  computeMorningBrief: () => BRIEF_FIXTURE,
  getLatestBriefDate: () => new Date('2026-11-06T12:00:00'),
  useBriefDarByLoc: () => ({}),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { CuratedHomePanel } = await import('../views/curated-home.js');

let container, root;
beforeEach(() => {
  BRIEF_FIXTURE = freshBrief();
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
    root.render(React.createElement(CuratedHomePanel, { ds: {}, settings: {}, role: 'admin', darRows: [], ...props }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
}

describe('CuratedHomePanel — The Bridge default (owner request 2026-11-07, built 2026-12-05)', () => {
  it('a fresh admin login with no saved preference and no operator identity lands on The Bridge, with real district numbers', async () => {
    await mount({});
    expect(container.textContent).toContain('The Bridge');
    expect(container.textContent).toContain('4 stores'); // real district store count
    expect(container.textContent).toContain('District Sales');
    expect(container.textContent).toContain('$39,000'); // real dollar-weighted total (10000+8000+9000+12000)
    expect(container.textContent).toContain("Today's biggest pattern");
    expect(container.textContent).toContain('flagging DRAWER_OPENS'); // the real district-altitude pattern headline (buildCuratedHomeItems' own wording, not the store-level flag headline)
  });

  // Regression (owner screenshot: The Bridge's OSAT tile read "0.9%" instead of ~"90.9%").
  // features/morning-brief.js's assembleBriefStoreData sets smgOsat straight from
  // smgFs?.osatTop2, which is not guaranteed to already be on a 0-100 scale -- every other
  // reader of that field normalizes with `raw>1?raw:raw*100` first. This fixture's freshBrief()
  // already used already-percent-scale values (90/91/92), which never would have caught this;
  // this test uses the real fraction scale instead.
  it('the OSAT tile normalizes a fraction-scale smgOsat to percent, never rendering a sub-1% figure', async () => {
    BRIEF_FIXTURE = {
      stores: [
        { loc: '3708', name: 'Ardmore-Broadway', hasData: true, sales: 10000, vsLYSales: 2, laborPct: 0.25, smgOsat: 0.909, severity: 'GREEN', flags: [] },
      ],
      summary: { red: 0, amber: 0, green: 1, noData: 0, totalFlags: 0 },
    };
    await mount({});
    // Query the OSAT tile's own value directly (RollupStat's label div, then its value div) --
    // a plain textContent substring check can't tell "90.9%" apart from the un-normalized bug's
    // "0.9%" ("90.9%" contains "0.9%" as a substring).
    const osatLabel = Array.from(container.querySelectorAll('div')).find(d => d.textContent === 'OSAT');
    expect(osatLabel, 'OSAT tile not found').toBeTruthy();
    const osatValue = osatLabel.nextElementSibling;
    expect(osatValue.textContent).toBe('90.9%');
  });

  it('shows every real patch ranked against every other, district-wide', async () => {
    await mount({});
    expect(container.textContent).toContain('Patch Standings');
    expect(container.textContent).toContain('ZüKarr Eaves');
    expect(container.textContent).toContain('Krystiana Langford');
  });

  it('shows the real Oklahoma vs Florida comparison', async () => {
    await mount({});
    expect(container.textContent).toContain('By state, right now');
    expect(container.textContent).toContain('Oklahoma');
    expect(container.textContent).toContain('Florida Panhandle');
  });

  // Regression (owner screenshot): every bubble on "By state, right now"'s territory map showed
  // a plain 2-digit NUMBER instead of a store initial. The fixture above (and every other test
  // in this file, and in bridge-home.test.js/patch-plan.test.js) used a bare `name` like
  // 'Ardmore-Broadway', which never reproduced the bug -- real production stores carry
  // `name: sName(loc)` (features/morning-brief.js), a DISPLAY label shaped "<loc> — <StoreName>"
  // (e.g. "33109 — Marietta"). This test uses that exact real shape so a revert of the engine
  // fix (engine/patch-plan.js's computePatchMap) shows up here, not just in computePatchMap's
  // own unit test.
  it('"By state, right now" renders real store initials on the map, never the store\'s own loc digits (real production `name` shape: "loc — StoreName")', async () => {
    BRIEF_FIXTURE = {
      stores: [
        { loc: '33109', name: '33109 — Marietta', hasData: true, sales: 10000, vsLYSales: 5, laborPct: 0.25, smgOsat: 90, severity: 'GREEN', flags: [] },
        { loc: '18213', name: '18213 — Lindsay-Wal-Mart', hasData: true, sales: 9000, vsLYSales: 4, laborPct: 0.24, smgOsat: 91, severity: 'RED', flags: [] },
        { loc: '10034', name: '10034 — Bonifay', hasData: true, sales: 12000, vsLYSales: 6, laborPct: 0.23, smgOsat: 92, severity: 'GREEN', flags: [] },
      ],
      summary: { red: 1, amber: 0, green: 2, noData: 0, totalFlags: 0 },
    };
    await mount({});
    expect(container.textContent).toContain('By state, right now');
    const svgLabels = Array.from(container.querySelectorAll('svg text')).map(t => t.textContent);
    expect(svgLabels.length).toBeGreaterThan(0); // the map actually rendered bubbles
    for (const label of svgLabels) {
      expect(label).toMatch(/^[A-Z]{2}$/); // real store initials, never a 2-digit loc prefix like "33"/"18"/"10"
    }
  });

  it('an existing saved format preference is never overridden by the new default', async () => {
    // Asserting on the rendered BODY content, not on "The Bridge" textContent generally --
    // the format picker's own button is always labeled "The Bridge" at district altitude
    // regardless of which format is actually showing, so that string alone can't distinguish
    // "Bridge is the default" from "Bridge is just one of the picker's options."
    loadUserSettingMock.mockResolvedValue('narrative');
    await mount({});
    expect(container.textContent).not.toContain('District Sales');
    expect(container.textContent).not.toContain('Patch Standings');
  });

  it('clicking a store in Needs Attention drills into that store\'s own real Game Plan, with a way back to The Bridge', async () => {
    await mount({});
    const openLink = Array.from(container.querySelectorAll('span'))
      .find(s => s.textContent === 'Open →' && s.parentElement.textContent.includes('Ardmore-Broadway'));
    expect(openLink, 'Ardmore-Broadway needs-attention row not found').toBeTruthy();
    await act(async () => { openLink.parentElement.click(); });
    expect(container.textContent).toContain('19 drawer opens');
    expect(container.textContent).toContain("Today's one thing");
    const back = Array.from(container.querySelectorAll('button')).find(b => b.textContent.includes('Back to The Bridge'));
    expect(back).toBeTruthy();
    await act(async () => { back.click(); });
    expect(container.textContent).toContain('The Bridge');
  });

  it('clicking a patch in Patch Standings drills into that patch\'s own real The Patch, scoped to only that patch\'s stores, with a way back', async () => {
    await mount({});
    const openLink = Array.from(container.querySelectorAll('span'))
      .find(s => s.textContent === 'Open →' && s.parentElement.textContent.includes('ZüKarr Eaves'));
    expect(openLink, 'ZüKarr Eaves patch-standings row not found').toBeTruthy();
    await act(async () => { openLink.parentElement.click(); });
    expect(container.textContent).toContain('Your Patch');
    expect(container.textContent).toContain('2 stores'); // scoped to exactly ZüKarr Eaves' 2 real stores, not the full district's 4
    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).not.toContain('Chickasha'); // Krystiana Langford's own patch, not ZüKarr's
    const back = Array.from(container.querySelectorAll('button')).find(b => b.textContent.includes('Back to The Bridge'));
    expect(back).toBeTruthy();
    await act(async () => { back.click(); });
    expect(container.textContent).toContain('The Bridge');
  });

  it('"The Bridge" is never offered in the format picker at store or patch altitude', async () => {
    await mount({ role: 'gm' });
    expect(Array.from(container.querySelectorAll('button')).map(b => b.textContent)).not.toContain('The Bridge');
    await act(async () => { root.unmount(); });
    container.remove();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await mount({ role: 'area_supervisor' });
    expect(Array.from(container.querySelectorAll('button')).map(b => b.textContent)).not.toContain('The Bridge');
  });

  it('a district with every store clean shows an honest all-clear, never a fabricated pattern or attention item', async () => {
    BRIEF_FIXTURE = {
      stores: [{ loc: '3708', name: 'Ardmore-Broadway', hasData: true, sales: 10000, vsLYSales: 5, laborPct: 0.25, smgOsat: 90, severity: 'GREEN', flags: [] }],
      summary: { red: 0, amber: 0, green: 1, noData: 0, totalFlags: 0 },
    };
    await mount({});
    expect(container.textContent).toContain('Nothing flagged district-wide');
    expect(container.textContent).toContain('Every store is clean right now');
  });

  it('an owner/VP/admin with a real operator identity set still defaults to The Ledger, not The Bridge (unaffected by this change)', async () => {
    try { localStorage.setItem('mf_curated_home_operator_group', 'Ryan Thorley'); } catch {}
    await mount({});
    expect(container.textContent).toContain('Ryan Thorley'); // The Ledger's own real operator header (real seeded data: 3708/24471/10034)
    expect(container.textContent).not.toContain('District Sales'); // not The Bridge's body
  });
});
