// @vitest-environment happy-dom
// @ts-nocheck
// Backlog: "Panel Manager — list every panel with a locked 'core' reference section." Before
// this, Panel Manager's own footer text just described the always-shown panels in prose ("The
// forecast / engineered-model diagnostic tools are always shown and are not listed here") --
// there was no actual reference list for the ~65 core (kind:'nav') panels, only the toggleable
// optional ones. Renders the REAL PanelManagerPanel from src/app/App.js, not a hand-rolled
// stand-in -- reverting the App.js addition must fail this test, since a test against a
// duplicated component could pass unchanged with the real one reverted.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { PanelManagerPanel } from '../app/App.js';
import { PANELS } from '../app/panel-registry.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Owner request 2026-10-17 (app_access_log) -- extending Access Log beyond Pay Rate History/
// Security to the other restricted-tier panels. Mocked here (spread, not full-replacement) in
// the SAME test file that already imports PanelManagerPanel from the full App.js module, rather
// than a second dedicated test file -- importing App.js a second time (its own isolated
// environment/module graph) is what caused a stray dynamic import of at-a-glance.js/
// count-cycle.js/weekly-cadence.js to resolve after that second file's environment had already
// torn down (an EnvironmentTeardownError surfaced only under the full-suite run, not in
// isolation). One shared import of App.js avoids the duplicate exposure entirely.
const logAppAccessMock = vi.fn().mockResolvedValue({ error: null });
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, logAppAccess: (...args) => logAppAccessMock(...args) };
});

function mountRoot() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  return { container, root };
}

describe('PanelManagerPanel -- core panel reference section', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); logAppAccessMock.mockClear(); });

  it('logs its own view on mount (app_access_log, owner request 2026-10-17)', async () => {
    ({ container, root } = mountRoot());
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true, onClose: () => {} }));
    });
    expect(logAppAccessMock).toHaveBeenCalledWith('panel_view', 'panel-manager');
  });

  it('is collapsed by default, and expanding it lists every kind:"nav" panel, grouped by section', async () => {
    ({ container, root } = mountRoot());
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true, onClose: () => {} }));
    });

    const navCount = PANELS.filter(p => p.kind === 'nav').length;
    // .querySelectorAll('div') is document order (ancestor before descendant), and textContent
    // aggregates descendants -- so a naive .find() on substring match grabs the outer modal
    // wrapper, not the actual clickable toggle row. The toggle row is the innermost (last)
    // matching div.
    const toggle = [...container.querySelectorAll('div')].filter(d => d.textContent.includes('Core panels')).pop();
    expect(toggle, 'core-panels toggle not found').toBeTruthy();
    expect(toggle.textContent).toContain(`(${navCount})`);

    // Collapsed: a real core-only panel's label is not yet in the DOM.
    expect(container.textContent).not.toContain('About');

    await act(async () => { toggle.click(); });

    // Expanded: 'about' (kind:'nav', section:'admin') now renders, under its real section label.
    expect(container.textContent).toContain('About');
    expect(container.textContent).toContain('Admin');
  });

  it('dims an inaccessible core panel and marks it "no access", same convention as the optional list', async () => {
    ({ container, root } = mountRoot());
    // 'above-store' requires 'analytics.district' -- deny everything so it renders dimmed.
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => false, onClose: () => {} }));
    });
    const toggle = [...container.querySelectorAll('div')].filter(d => d.textContent.includes('Core panels')).pop();
    await act(async () => { toggle.click(); });

    expect(container.textContent).toContain('Above-Store One-Pager');
    expect(container.textContent).toContain('no access');
  });
});

// Owner request 2026-11-12: "Let's leave it the same for the panel manager, but for developer/
// admin role add a secondary toggle to disable systemwide." A SEPARATE control from the existing
// per-device show/hide switch above -- answers "does anyone ever see this" rather than "do I see
// this on my device".
// ⚠️ CHANGED 2026-12-09 (RBAC dispatch, owner go-ahead): originally gated on isAdmin (App.js
// passed effectiveRole's level<=1, the real admin/owner tier). The owner later drew a hard line
// between "Owner / Operator" (a business owner/operator, full app-wide access) and genuine
// engineering/developer-only capability -- marking a panel unavailable for any/all users is HIS
// right to retain specifically, not every admin/owner-tier login's. So this prop is now
// `isDeveloper`, sourced from the independent, additive `profiles.is_developer` flag, not role
// level -- renamed throughout this describe block and the one below it.
//
// Example panel swapped 'district-lens'/'District Lens' -> 'compare'/'Store Compare' throughout
// this block (Panel Readiness promotions, 2026-12-13): district-lens was promoted kind:'optional'
// -> 'nav' and removed from constants.js's OPTIONAL_PANELS, so PanelManagerPanel (which only
// renders rows for panels in that list) no longer lists it at all -- it's not a valid example of
// a per-device-toggleable panel here anymore. 'compare' was then ITSELF promoted kind:'optional'
// -> 'nav' the same day (Store Compare cross-domain rebuild) and removed from OPTIONAL_PANELS too
// -- swapped again to 'revintel'/'Revenue', still kind:'optional' per that same list.
describe('PanelManagerPanel -- systemwide kill switch (owner request 2026-11-12, developer access only)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); logAppAccessMock.mockClear(); });

  it('a non-developer viewer sees no "Everyone" secondary control at all', async () => {
    ({ container, root } = mountRoot());
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true, onClose: () => {}, isDeveloper: false, globalDisabled: [], onToggleGlobal: () => {} }));
    });
    expect(container.textContent).not.toContain('Everyone');
  });

  it('a developer viewer sees the "Everyone" toggle per optional panel, and clicking it calls onToggleGlobal with that panel id', async () => {
    const onToggleGlobal = vi.fn();
    ({ container, root } = mountRoot());
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true, onClose: () => {}, isDeveloper: true, globalDisabled: [], onToggleGlobal }));
    });
    expect(container.textContent).toContain('Everyone');
    const row = [...container.querySelectorAll('div')].filter(d => d.textContent.includes('Revenue') && d.textContent.includes('Everyone')).pop();
    expect(row, 'Revenue row with Everyone toggle not found').toBeTruthy();
    const lockToggle = [...row.querySelectorAll('span')].find(s => s.textContent.includes('Everyone'));
    await act(async () => { lockToggle.parentElement.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onToggleGlobal).toHaveBeenCalledWith('revintel');
  });

  it('a globally-disabled panel reads "off for everyone" and the per-device switch no longer toggles it (the stronger gate wins)', async () => {
    const onToggle = vi.fn();
    ({ container, root } = mountRoot());
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: { 'revintel': true }, onToggle, onShowAll: () => {}, onHideAll: () => {}, perm: () => true, onClose: () => {}, isDeveloper: true, globalDisabled: ['revintel'], onToggleGlobal: () => {} }));
    });
    expect(container.textContent).toContain('off for everyone');
    // Clicking the panel's own icon (inside the per-device wrapper, not the lock control) must
    // NOT fire onToggle -- a systemwide-killed panel can't be turned back on per-device.
    // '🌐' was district-lens's icon, then '⇄' was Store Compare's; swapped again to '◈'
    // (Revenue's, per panel-registry.js) along with the panel-id swap above.
    const icon = [...container.querySelectorAll('span')].find(s => s.textContent === '◈');
    await act(async () => { icon.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('clicking "Everyone" on an already-killed panel calls onToggleGlobal again (to re-enable it)', async () => {
    const onToggleGlobal = vi.fn();
    ({ container, root } = mountRoot());
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true, onClose: () => {}, isDeveloper: true, globalDisabled: ['revintel'], onToggleGlobal }));
    });
    const row = [...container.querySelectorAll('div')].filter(d => d.textContent.includes('Revenue') && d.textContent.includes('Everyone')).pop();
    const lockToggle = [...row.querySelectorAll('span')].find(s => s.textContent.includes('Everyone'));
    await act(async () => { lockToggle.parentElement.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onToggleGlobal).toHaveBeenCalledWith('revintel');
  });
});

// Owner follow-on, same session 2026-11-12: "Panel manager looks great. Do you think the option
// should be there for the core panels as well? If so, go ahead and wire that up also." Confirmed
// first (not assumed) that isPanelGloballyEnabled/globalDisabled already gate CORE panels for
// free -- shell.js's navP/navPBeta (sidebar) and navIndex (search) both call panelOk(id) with no
// kind:'nav' vs kind:'optional' distinction -- so this is pure UI, reusing onToggleGlobal/
// globalDisabled verbatim on the Core panels reference list.
describe('PanelManagerPanel -- systemwide kill switch, Core panels section (owner follow-on, 2026-11-12)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); logAppAccessMock.mockClear(); });

  async function openCoreSection() {
    const toggle = [...container.querySelectorAll('div')].filter(d => d.textContent.includes('Core panels')).pop();
    await act(async () => { toggle.click(); });
  }

  it('a non-developer viewer sees no "Everyone" control on any core panel row', async () => {
    ({ container, root } = mountRoot());
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true, onClose: () => {}, isDeveloper: false, globalDisabled: [], onToggleGlobal: () => {} }));
    });
    await openCoreSection();
    expect(container.textContent).toContain('About'); // core section did expand
    expect(container.textContent).not.toContain('Everyone');
  });

  it('a developer viewer sees the "Everyone" toggle on a real core panel row, and clicking it calls onToggleGlobal with that panel id', async () => {
    const onToggleGlobal = vi.fn();
    ({ container, root } = mountRoot());
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true, onClose: () => {}, isDeveloper: true, globalDisabled: [], onToggleGlobal }));
    });
    await openCoreSection();
    const row = [...container.querySelectorAll('div')].filter(d => d.textContent.includes('About') && d.textContent.includes('Everyone')).pop();
    expect(row, 'About row with Everyone toggle not found').toBeTruthy();
    const lockToggle = [...row.querySelectorAll('span')].find(s => s.textContent.includes('Everyone'));
    await act(async () => { lockToggle.parentElement.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onToggleGlobal).toHaveBeenCalledWith('about');
  });

  it('a globally-disabled core panel reads "off for everyone" in the reference list', async () => {
    ({ container, root } = mountRoot());
    await act(async () => {
      root.render(React.createElement(PanelManagerPanel, { vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true, onClose: () => {}, isDeveloper: true, globalDisabled: ['about'], onToggleGlobal: () => {} }));
    });
    await openCoreSection();
    const row = [...container.querySelectorAll('div')].filter(d => d.textContent.includes('About')).pop();
    expect(row.textContent).toContain('off for everyone');
  });
});
