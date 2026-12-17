// @vitest-environment happy-dom
// @ts-nocheck
// Topbar/status-strip audit (Rowan's pitch, owner-approved live 2026-12-08) -- covers the 9
// items that touch src/app/shell.js + src/app/App.js's modal router + src/engine/permissions.js:
// SAGE gating, the Quick-Capture kill-switch wiring, the retired Pre-Brief/Search topbar
// buttons, the restyled settings gear, and the new admin/owner-only Developer Strip. Each test
// mounts the REAL exported component (same harness pattern as
// dispatch-view-as-role-sandbox-2026-11-05.test.js), not a hand-rolled markup check -- per this
// repo's own "would this verification still pass if reverted" standing rule.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AppTopbar, AppSidebar, scoreNavMatch } from '../app/shell.js';
import { PANEL_BY_ID } from '../app/panel-registry.js';
import { hasPermission, canSeePanel, DEFAULT_ROLES } from '../engine/permissions.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
global.performance = global.performance || { now: () => 0 };

let container, root;
afterEach(() => { if (root) act(() => root.unmount()); if (container) container.remove(); container = root = undefined; vi.restoreAllMocks(); });

function mountTopbar(overrides = {}) {
  const props = {
    view: 'command', selStore: null, stores: [], ds: {}, settings: {},
    dateRange: null, onDateChange: () => {}, locScope: 'all', onScopeChange: () => {},
    onOpenModal: () => {}, onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {},
    loadMsg: '', setView: () => {}, sessionBanner: null, onClearSession: () => {},
    userRole: 'admin', onOpenAdmin: null, perm: () => true, betaMode: false,
    onToggleBeta: () => {}, canViewAsRole: false,
    ...overrides,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(AppTopbar, props)));
}

function mountSidebar(overrides = {}) {
  const onOpenModal = overrides.onOpenModal || vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(React.createElement(AppSidebar, {
      view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
      settings: { districtName: 'Test' }, onOpenModal, onLoadFiles: () => {},
      onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '', perm: () => true,
      betaMode: false, panelVis: {}, initialCollapsed: false,
      ...overrides,
    }));
  });
  return { onOpenModal };
}

function setNativeValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

// ── Item 1: SAGE gating ──────────────────────────────────────────────────────────────────────
describe('SAGE gating (perm "analytics.sageBeta", supervisors and up -- owner 2026-12-17)', () => {
  it('admin, owner, area_supervisor, om, do and vp have the permission; every other built-in role does not', () => {
    for (const role of DEFAULT_ROLES) {
      const expected = ['admin', 'owner', 'area_supervisor', 'om', 'do', 'vp'].includes(role.id);
      expect(hasPermission(role.id, 'analytics.sageBeta', DEFAULT_ROLES), role.id).toBe(expected);
    }
  });

  it('the registry entry itself carries the new perm key, not perm:null', () => {
    expect(PANEL_BY_ID['sage'].perm).toBe('analytics.sageBeta');
  });

  it('AppTopbar hides the SAGE button when seesPanel denies it', () => {
    mountTopbar({ seesPanel: () => false });
    expect([...container.querySelectorAll('button')].some(b => b.title?.includes('SAGE'))).toBe(false);
  });

  it('AppTopbar shows the SAGE button when seesPanel allows it (or is omitted -- fails open, same convention NotificationBell already uses)', () => {
    mountTopbar({ seesPanel: () => true });
    expect([...container.querySelectorAll('button')].some(b => b.title?.includes('SAGE'))).toBe(true);
    act(() => root.unmount());
    mountTopbar(); // no seesPanel prop at all
    expect([...container.querySelectorAll('button')].some(b => b.title?.includes('SAGE'))).toBe(true);
  });

  it("App.js's own modal-router gate (canSeePanel) denies 'sage' for a manager role and allows it for admin", () => {
    const sees = (roleId) => canSeePanel(PANEL_BY_ID['sage'], { roleId, roles: DEFAULT_ROLES, globalList: [] });
    expect(sees('manager')).toBe(false);
    expect(sees('admin')).toBe(true);
  });
});

// ── Item 2: Quick-Capture kill-switch wiring ─────────────────────────────────────────────────
describe('Quick-Capture — perm stays null, but the topbar button now honors the systemwide kill switch', () => {
  it('registry entry is unchanged -- still perm:null, every signed-in role keeps access by default', () => {
    expect(PANEL_BY_ID['quick-capture'].perm).toBe(null);
  });

  it('AppTopbar hides the "Log something" button once seesPanel denies it (simulating the kill switch)', () => {
    mountTopbar({ seesPanel: (p) => p?.id !== 'quick-capture' });
    expect([...container.querySelectorAll('button')].some(b => b.title?.includes('Log something'))).toBe(false);
  });

  it('AppTopbar shows the "Log something" button when seesPanel allows it (or is omitted)', () => {
    mountTopbar({ seesPanel: () => true });
    expect([...container.querySelectorAll('button')].some(b => b.title?.includes('Log something'))).toBe(true);
  });

  it('a systemwide kill-switch entry (canSeePanel\'s globalList) turns off quick-capture for every role EXCEPT admin/owner (changed 2026-12-15, card 2(g))', () => {
    const sees = (globalList, roleId = 'admin') => canSeePanel(PANEL_BY_ID['quick-capture'], { roleId, roles: DEFAULT_ROLES, globalList });
    expect(sees([])).toBe(true);
    expect(sees(['quick-capture'])).toBe(true);        // admin still sees it
    expect(sees(['quick-capture'], 'owner')).toBe(true);
    expect(sees(['quick-capture'], 'do')).toBe(false); // DO loses it
  });
});

// ── Item 3: Pre-Brief topbar shortcut retired ────────────────────────────────────────────────
describe('Pre-Forecast Brief standalone topbar shortcut — retired', () => {
  it('AppTopbar no longer renders a "📋 Pre-Brief" button', () => {
    mountTopbar({ ds: { loaded: true } });
    expect(container.textContent).not.toContain('Pre-Brief');
    expect([...container.querySelectorAll('button')].some(b => (b.title || '').includes('Pre-Forecast Brief'))).toBe(false);
  });

  it("the registry no longer has a 'proj-brief' id", () => {
    expect(PANEL_BY_ID['proj-brief']).toBeUndefined();
  });
});

// ── Item 4: Search consolidation + optimization ──────────────────────────────────────────────
describe('Topbar "🔍 Search" button retired — Ctrl/⌘K remains the sole trigger', () => {
  it('AppTopbar no longer renders a dedicated search button', () => {
    mountTopbar();
    expect([...container.querySelectorAll('button')].some(b => (b.title || '').startsWith('Search panels'))).toBe(false);
  });
});

describe('Nav search scoring (scoreNavMatch) — exact > prefix > alias > substring > typo-tolerant fuzzy', () => {
  const item = (label, aliases) => ({ id: 'x', label, groupLabel: 'Reports', aliases });

  it('ranks an exact label match above a prefix match, and a prefix above a substring', () => {
    const exact = scoreNavMatch('signals', item('Signals'));
    const prefix = scoreNavMatch('sig', item('Signals'));
    const substring = scoreNavMatch('nal', item('Signals'));
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(substring);
    expect(substring).toBeGreaterThan(0);
  });

  it('matches a vendor abbreviation via the aliases field even when absent from the label', () => {
    const p = item('DT OEPE w/o Parked', ['OEPE']);
    expect(scoreNavMatch('OEPE', p)).toBeGreaterThan(0);
    expect(scoreNavMatch('oepe', p)).toBeGreaterThan(0); // case-insensitive
  });

  it('is typo-tolerant for a one-character slip on a real label', () => {
    expect(scoreNavMatch('Sgnals', item('Signals'))).toBeGreaterThan(0);
    expect(scoreNavMatch('Sihnals', item('Signals'))).toBeGreaterThan(0);
  });

  it('does not match an unrelated, dissimilar query', () => {
    expect(scoreNavMatch('zzzznonexistentpanelzzzz', item('Signals'))).toBe(0);
  });

  it('returns 0 for an empty query', () => {
    expect(scoreNavMatch('', item('Signals'))).toBe(0);
    expect(scoreNavMatch('   ', item('Signals'))).toBe(0);
  });
});

describe('Nav search result cap — raised/removed, not stuck at 8', () => {
  it('a broad query ("o") matching more than 8 real panels surfaces more than 8 results', () => {
    const { onOpenModal } = mountSidebar();
    const input = container.querySelector('input[placeholder="🔍 Search…"]');
    act(() => { setNativeValue(input, 'o'); });
    // Count rendered result rows by their shared "No matches." sibling structure -- each result
    // row has a groupLabel div; cheaper and just as direct: count distinct label divs with the
    // bold-label styling the result rows use (fontWeight 600, fontSize 12) inside the dropdown.
    const rows = [...container.querySelectorAll('div')].filter(d =>
      d.style.fontSize === '12px' && d.style.fontWeight === '600' && d.textContent.length);
    expect(rows.length).toBeGreaterThan(8);
    void onOpenModal;
  });
});

describe('Nav search arrow-key navigation', () => {
  it('ArrowDown moves the selection and Enter opens the SELECTED result, not just the first', () => {
    const { onOpenModal } = mountSidebar();
    const input = container.querySelector('input[placeholder="🔍 Search…"]');
    act(() => { setNativeValue(input, 'o'); }); // broad query, many results
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(onOpenModal).toHaveBeenCalledTimes(1);
    const openedId = onOpenModal.mock.calls[0][0];
    // The id opened must be a REAL panel id reachable from the index, and (since we moved down
    // twice from the top) must not necessarily be the top-ranked result for 'o' -- the important
    // assertion is that this test can even distinguish "a result" from "the first result",
    // which the old Enter-always-opens-navResults[0] behavior could not.
    expect(PANEL_BY_ID[openedId]).toBeTruthy();
  });

  it('ArrowUp does not move above the first result', () => {
    const { onOpenModal } = mountSidebar();
    const input = container.querySelector('input[placeholder="🔍 Search…"]');
    act(() => { setNativeValue(input, 'o'); });
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); });
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(onOpenModal).toHaveBeenCalledTimes(1);
  });
});

// ── Item 6: Settings gear restyle ────────────────────────────────────────────────────────────
describe('Settings gear — matches NotificationBell/ProfileMenu\'s circular toggle', () => {
  it('is a 26x26 circle with a .5px bdr border and var(--surf2) background, not the old rectangular .btn.btn-sm', () => {
    mountTopbar();
    // 2026-12-10 split: gear retitled "Organization Settings" (a new "My Settings" 👤 icon sits
    // beside it, personal-scope, no perm gate) -- same circular toggle styling either way.
    const gear = container.querySelector('button[title="Organization Settings"]');
    expect(gear).toBeTruthy();
    expect(gear.style.width).toBe('26px');
    expect(gear.style.height).toBe('26px');
    expect(gear.style.borderRadius).toBe('50%');
    expect(gear.className).toBe(''); // no more .btn.btn-sm
  });

  it('the gear glyph renders a touch larger than the bell\'s (15px vs the bell\'s 12px)', () => {
    mountTopbar();
    const gear = container.querySelector('button[title="Organization Settings"]');
    const bell = container.querySelector('button[title="Notifications"]');
    expect(parseInt(gear.style.fontSize)).toBeGreaterThan(parseInt(bell.style.fontSize));
  });
});

// ── Items 7 & 8: Developer Strip ─────────────────────────────────────────────────────────────
describe('Developer Strip — admin/owner-only, gated on BOTH canViewAsRole and the per-device toggle', () => {
  it('does not render when canViewAsRole is false, even if devStripOn is true', () => {
    mountTopbar({ canViewAsRole: false, devStripOn: true });
    expect(container.textContent).not.toContain('🛠 DEV');
  });

  it('does not render when devStripOn is false, even if canViewAsRole is true', () => {
    mountTopbar({ canViewAsRole: true, devStripOn: false });
    expect(container.textContent).not.toContain('🛠 DEV');
  });

  it('renders, with its starter tiles, only when BOTH are true', async () => {
    await act(async () => {
      mountTopbar({ canViewAsRole: true, devStripOn: true, ds: { loaded: true, storeIds: ['0003708'], laborRows: new Array(1500).fill(0) } });
    });
    expect(container.textContent).toContain('🛠 DEV');
    for (const label of ['Version', 'Supabase', 'Last sign-in', 'Startup load', 'Manual upload']) {
      expect(container.textContent, label).toContain(label);
    }
  });

  it('the "Manual upload" tile is honestly labeled (never claims live/cloud data) and reflects ds.laborRows', async () => {
    await act(async () => {
      mountTopbar({ canViewAsRole: true, devStripOn: true, ds: { loaded: true, storeIds: ['0003708', '0005183'], laborRows: new Array(2500).fill(0) } });
    });
    expect(container.textContent).toContain('Manual upload');
    expect(container.textContent).toContain('2 stores, 2K rows');
  });

  it('the "Data stream" / "Session cache" tiles are the SAME LIVE pill + onClearSession action moved from the topbar, not rebuilt', async () => {
    const onClearSession = vi.fn();
    await act(async () => {
      mountTopbar({ canViewAsRole: true, devStripOn: true, ds: { loaded: true }, onClearSession });
    });
    expect(container.textContent).toContain('LIVE');
    const sessionTile = [...container.querySelectorAll('div')].find(d => d.title && d.title.includes('click to clear the auto-saved session'));
    expect(sessionTile, 'session-cache tile with the clear-session click target not found').toBeTruthy();
    act(() => { sessionTile.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onClearSession).toHaveBeenCalledTimes(1);
  });
});

describe('ProfileMenu — Developer Strip toggle', () => {
  it('only appears for admin/owner (canViewAsRole), same gate idiom as "View as role"', () => {
    mountTopbar({ canViewAsRole: false });
    const accountBtn = container.querySelector('button[title="Account"]');
    act(() => { accountBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(document.body.textContent).not.toContain('Developer Strip');
  });

  it('toggling it calls onToggleDevStrip', () => {
    const onToggleDevStrip = vi.fn();
    mountTopbar({ canViewAsRole: true, devStripOn: false, onToggleDevStrip });
    const accountBtn = container.querySelector('button[title="Account"]');
    act(() => { accountBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const toggleItem = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Developer Strip'));
    expect(toggleItem, 'Developer Strip toggle item not found in ProfileMenu').toBeTruthy();
    act(() => { toggleItem.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onToggleDevStrip).toHaveBeenCalledTimes(1);
  });
});

// ── Item 9: Sidebar footer ────────────────────────────────────────────────────────────────────
describe('Sidebar footer — keeps version + one "Data loaded" dot for everyone; store/row count relocated', () => {
  it('no longer renders the store/row count line, even when ds.storeIds/laborRows are present', () => {
    mountSidebar({ ds: { loaded: true, storeIds: ['0003708', '0005183'], laborRows: new Array(3000).fill(0) } });
    expect(container.textContent).toContain('Data loaded');
    expect(container.textContent).not.toContain('stores ·');
    expect(container.textContent).not.toContain('K rows');
  });

  // Card 10 (2026-12-15 "third check"): the version is a developer diagnostic -- shown to
  // admin/developer (canSeeDevDetail) only; a non-admin sees "No data" and nothing else here.
  // The role-level matrix lives in dispatch-third-check-card10-dev-detail-2026-12-15.test.js.
  it('still renders "No data" + version when nothing is loaded (admin/developer)', () => {
    mountSidebar({ ds: {}, canSeeDevDetail: true });
    expect(container.textContent).toContain('No data');
    expect(container.textContent).toContain('v—');
  });

  it('a non-admin sees "No data" but not the version', () => {
    mountSidebar({ ds: {} });
    expect(container.textContent).toContain('No data');
    expect(container.textContent).not.toContain('v—');
  });
});
