// @vitest-environment happy-dom
// @ts-nocheck
// GM Monthly Recap -- Year Tracking (owner follow-up ask, 2026-12-08: "lets create store
// tracking for the year, broken into quarterly, half year, and end of year. need to have patch,
// om and dm roll up as well. might as well do operator too"). Renders the REAL
// GmMonthlyRecapPanel -> Year Tracking tab (this repo's "verification must touch the call site"
// standing rule) -- a test that only called rollupStorePeriod/rollupGroupPeriod directly would
// still pass unchanged if the tab were never wired up or the group pills never worked.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { GmMonthlyRecapPanel } = await import('../views/gm-monthly-recap.js');
const { sName } = await import('../constants.js');

let container, root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

function clickButtonWithText(text) {
  const b = [...container.querySelectorAll('button')].find(el => el.textContent === text);
  expect(b, `button "${text}" not found`).toBeTruthy();
  return act(async () => { b.click(); });
}

describe('GM Monthly Recap -- Year Tracking tab', () => {
  it('defaults to Monthly Entry, and switches to Year Tracking on click', async () => {
    await act(async () => {
      root.render(React.createElement(GmMonthlyRecapPanel, { ds: {}, userId: 'u1' }));
    });
    // Monthly Entry's own "Save progress" button proves the default tab rendered.
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'Save progress')).toBe(true);

    await clickButtonWithText('Year Tracking');
    // Year Tracking's period pills (Q1..Year) and scope pills (Store/Patch/OM/DM/Operator) prove
    // the new tab rendered, not just an empty panel.
    const texts = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(texts).toContain('Q1');
    expect(texts).toContain('Full Year');
    expect(texts).toContain('Patch');
    expect(texts).toContain('DM (District)');
    expect(texts).toContain('Operator');
  });

  it('Store scope (default) shows a per-month breakdown table with a period total row', async () => {
    await act(async () => {
      root.render(React.createElement(GmMonthlyRecapPanel, { ds: {}, userId: 'u1' }));
    });
    await clickButtonWithText('Year Tracking');
    expect(container.textContent).toContain('Full Year total');
  });

  it('Patch scope rolls up the real seeded supervisorGroups patches (not a placeholder)', async () => {
    await act(async () => {
      root.render(React.createElement(GmMonthlyRecapPanel, { ds: {}, userId: 'u1' }));
    });
    await clickButtonWithText('Year Tracking');
    await clickButtonWithText('Patch');
    // DEF_SETTINGS.supervisorGroups (constants.js) seeds real patch names -- this one covers the
    // Emerald Arches/Florida 7-store group and is stable/unlikely to be renamed by future edits.
    expect(container.textContent).toContain('Brad Denley');
  });

  it('OM and DM scopes roll up the real seeded omGroups/doGroups (owner-confirmed non-empty org chart)', async () => {
    await act(async () => {
      root.render(React.createElement(GmMonthlyRecapPanel, { ds: {}, userId: 'u1' }));
    });
    await clickButtonWithText('Year Tracking');

    await clickButtonWithText('OM');
    expect(container.textContent).toContain('Ashley Podraza');

    await clickButtonWithText('DM (District)');
    expect(container.textContent).toContain('Hugh Bonner');
  });

  it('Operator scope rolls up the real seeded operatorGroups', async () => {
    await act(async () => {
      root.render(React.createElement(GmMonthlyRecapPanel, { ds: {}, userId: 'u1' }));
    });
    await clickButtonWithText('Year Tracking');
    await clickButtonWithText('Operator');
    expect(container.textContent).toContain('Ryan Thorley');
  });

  it('clicking a group row expands it to show member-store rollups, and collapses on a second click', async () => {
    await act(async () => {
      root.render(React.createElement(GmMonthlyRecapPanel, { ds: {}, userId: 'u1' }));
    });
    await clickButtonWithText('Year Tracking');
    await clickButtonWithText('Patch');

    // The group name renders inside a <span> nested inside the clickable row <div> -- clicking
    // the span (a descendant) bubbles up to the row's own onClick, same as a real user click
    // anywhere on the row; clicking an ANCESTOR wrapper div would not (bubbling runs up the DOM,
    // not down into it).
    const groupLabel = () => [...container.querySelectorAll('span')].find(s => /Brad Denley/.test(s.textContent));
    expect(groupLabel(), 'collapsed Brad Denley group row not found').toBeTruthy();
    expect(groupLabel().textContent).toContain('▸');
    await act(async () => { groupLabel().click(); });
    expect(groupLabel().textContent).toContain('▾');
    // A member store of that patch (6178, "Chipley") should now be visible in the expanded detail.
    expect(container.textContent).toContain(sName('6178'));

    await act(async () => { groupLabel().click(); });
    expect(groupLabel().textContent).toContain('▸');
  });

  it('switching period pills (e.g. Q1) does not crash and still renders a total row', async () => {
    await act(async () => {
      root.render(React.createElement(GmMonthlyRecapPanel, { ds: {}, userId: 'u1' }));
    });
    await clickButtonWithText('Year Tracking');
    await clickButtonWithText('Q1');
    expect(container.textContent).toContain('Q1 total');
  });
});
