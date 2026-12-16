// @vitest-environment happy-dom
// @ts-nocheck
// Owner-reported 2026-11-10, portrait phone: "Can't reach far right icon in portrait mode" --
// the far-right icon is ProfileMenu's account button. AppTopbar's right-side actions group
// (src/app/shell.js) had flexShrink:0 and no overflowX, and the outer bar itself has no
// overflowX either -- so on a narrow viewport the combined width of Search/SAGE/Log something/
// scope pills/DatePicker/NotificationBell/Settings/ProfileMenu simply ran past the right edge
// with nothing to scroll it into view. (The standalone "🔍 Search" button named above was
// retired in the 2026-12-08 topbar audit -- Ctrl/⌘K is now the sole trigger -- so this test
// anchors on the SAGE button instead; the group's own scroll mechanics are unchanged either
// way.) Same shape and same established fix as the hub tab bars
// (dispatch-hub-tabbar-scroll-2026-11-10.test.js) and PanelChrome.js's own Inventory Control
// pilot: minWidth:0 + overflowX:'auto' (+ overflowY:'visible', since NotificationBell/ProfileMenu
// render their own dropdowns as descendants of this div via position:'absolute').
//
// Renders the REAL AppTopbar and inspects the actual DOM style of the right-actions wrapper, per
// this repo's "would this verification still pass if reverted" standing rule.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AppTopbar } from '../app/shell.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;
afterEach(() => { if (root) act(() => root.unmount()); if (container) container.remove(); container = null; root = null; });

function mount(overrides = {}) {
  const props = {
    view: 'command', selStore: null, stores: [], ds: {}, settings: {},
    dateRange: null, onDateChange: () => {}, locScope: 'all', onScopeChange: () => {},
    onOpenModal: () => {}, onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {},
    loadMsg: '', setView: () => {}, sessionBanner: null, onClearSession: () => {},
    userRole: 'admin', onOpenAdmin: null, perm: () => true, betaMode: false,
    onToggleBeta: () => {},
    ...overrides,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root.render(React.createElement(AppTopbar, props)); });
}

describe('AppTopbar right-actions group scrolls instead of overflowing (dispatch 2026-11-10)', () => {
  it('the wrapper around SAGE/Log something/.../ProfileMenu has overflowX:auto + minWidth:0, no flexShrink:0', () => {
    mount();
    // Anchor is the SAGE button, not the old standalone "🔍 Search" button (retired 2026-12-08,
    // topbar/status-strip audit -- Ctrl/⌘K is now the sole trigger) -- same scrollable group,
    // same verification.
    const sageBtn = container.querySelector('button[title="Open SAGE — AI analytics advisor"]');
    expect(sageBtn, 'top bar SAGE button not found').toBeTruthy();
    // Card 11 (2026-12-15): SAGE now sits in an inner 'controls' group (display:contents off a
    // phone, a real wrapping row on one); the scrollable wrapper is that group's parent. The
    // phone behaviour (<768px: wrapper dissolves, two rows, account pinned) is covered in
    // dispatch-third-check-card11-phone-layout-2026-12-15.test.js.
    const group = sageBtn.closest('[data-topbar-group]').parentElement;
    expect(group.style.overflowX).toBe('auto');
    expect(group.style.overflowY).toBe('visible');
    expect(group.style.minWidth).toBe('0');
    expect(group.style.flexShrink).not.toBe('0');
  });

  it('the account (ProfileMenu) button is inside that same scrollable group, reachable regardless of viewport width', () => {
    mount();
    const accountBtn = container.querySelector('button[title="Account"]');
    expect(accountBtn, 'Account button not found').toBeTruthy();
    const sageBtn = container.querySelector('button[title="Open SAGE — AI analytics advisor"]');
    const group = sageBtn.closest('[data-topbar-group]').parentElement;
    expect(group.contains(accountBtn), 'Account button is not inside the scrollable right-actions group').toBe(true);
  });
});

// Follow-up, same day (owner-reported): "our menu fix at top of app did same thing it did in
// inventory control. Cannot see the dropdowns now." overflowY:'visible' on the right-actions
// group above does NOT reliably survive the CSS Overflow spec's cross-axis coercion on every
// engine (the exact thing task #119 diagnosed for ActionMenu/PanelChrome) -- NotificationBell's
// and ProfileMenu's dropdowns were still position:'absolute' descendants of that scrollable
// group, so they could still get clipped into its own tiny box. Fixed the same way #119 was:
// portal the open panel to document.body, position:'fixed' from the toggle's own screen coords.
describe('NotificationBell / ProfileMenu dropdowns escape the scrollable right-actions group (dispatch 2026-11-10)', () => {
  it('NotificationBell renders its open panel outside the scrollable group, position:fixed, not absolute', async () => {
    mount();
    const bellBtn = container.querySelector('button[title="Notifications"]');
    expect(bellBtn, 'Notifications bell button not found').toBeTruthy();
    await act(async () => { bellBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const heading = [...document.querySelectorAll('div')].find(d => d.textContent === 'Notifications' && d.parentElement);
    expect(heading, 'open notifications panel not found in document').toBeTruthy();
    const panel = heading.parentElement;
    expect(container.contains(panel), 'notifications panel must not be a descendant of the scrollable top bar').toBe(false);
    expect(panel.style.position).toBe('fixed');
  });

  it('ProfileMenu renders its open panel outside the scrollable group, position:fixed, not absolute', async () => {
    mount();
    const accountBtn = container.querySelector('button[title="Account"]');
    expect(accountBtn, 'Account button not found').toBeTruthy();
    await act(async () => { accountBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // dispatch 2026-11-10 follow-on -- was anchored on the "Sign out" item (ChangePasswordBtn/
    // SignOutBtn, src/components/AuthGate.js), which renders `null` whenever `supabase` is falsy
    // (no VITE_SUPABASE_URL/VITE_SUPABASE_ANON_KEY). This sandbox has those env vars set, so it
    // passed here every time; GitHub Actions' `verify` job does not, so the real content this test
    // anchored on never existed there -- a deterministic CI failure measured directly against
    // main's own HEAD check-runs, not a flake. The "Dark mode"/"Light mode" toggle item renders
    // unconditionally regardless of auth config, and is just as valid an anchor for what this test
    // actually verifies (the panel's own portal/position:fixed mechanics, not sign-out specifically).
    const modeToggle = [...document.querySelectorAll('button')].find(b => b.textContent.includes('mode'));
    expect(modeToggle, 'open profile panel (Dark/Light mode item) not found in document').toBeTruthy();
    // Walk up to the panel itself (the bordered dropdown box, not the backdrop) to check position.
    let panel = modeToggle;
    while (panel && panel.style.position !== 'fixed') panel = panel.parentElement;
    expect(panel, 'profile panel with position:fixed not found').toBeTruthy();
    expect(container.contains(panel), 'profile panel must not be a descendant of the scrollable top bar').toBe(false);
  });
});

// Owner-reported 2026-12-12: unwanted vertical scroll on the top bar, traced to "the little strip
// that pops up" -- the load-status toast (`loadMsg`). Same exact bug as the two cases above, one
// case this file's own describe block titles didn't yet cover: the toast used to render via
// position:'absolute' nested INSIDE the scrollable right-actions group, so the moment it appeared
// (taller than the group's own box) the group grew its own internal vertical scrollbar to reveal
// it, instead of overlaying below the bar. Fixed the same established way: portal to
// document.body, position:'fixed', from the anchor's own screen coordinates.
describe('Load-status toast (loadMsg) escapes the scrollable right-actions group (dispatch 2026-12-12)', () => {
  it('renders outside the scrollable group, position:fixed, not absolute, when loadMsg is set', () => {
    mount({ loadMsg: '✓ Data loaded' });
    const toast = [...document.querySelectorAll('div')].find(d => d.textContent === '✓ Data loaded');
    expect(toast, 'load-status toast not found in document').toBeTruthy();
    expect(container.contains(toast), 'load toast must not be a descendant of the scrollable top bar').toBe(false);
    expect(toast.style.position).toBe('fixed');
  });

  it('renders nothing extra when loadMsg is empty/falsy', () => {
    mount({ loadMsg: '' });
    const toast = [...document.querySelectorAll('div')].find(d => d.textContent.includes('Data loaded'));
    expect(toast).toBeFalsy();
  });
});

// Owner-reported 2026-12-14: "need to fix date selector, the dropdown getting swallowed" --
// screenshot showed the open popup squashed to a single clipped line below the bar. Same
// mechanism as every case above (position:'absolute' nested inside the scrollable right-actions
// group), but this was the ONE dropdown in the row never converted to the portal fix -- it still
// relied on the row's overflowY:'visible' pin, which the CSS Overflow spec does not actually
// honor once overflowX is 'auto' on the same box (the exact coercion this file's own 2026-11-10
// follow-on section already documents). Fixed the same established way.
describe('DatePicker dropdown escapes the scrollable right-actions group (dispatch 2026-12-14)', () => {
  it('renders its open popup outside the scrollable group, position:fixed, not absolute', async () => {
    mount();
    const dateBtn = container.querySelector('.drp-btn');
    expect(dateBtn, 'date-range toggle button not found').toBeTruthy();
    await act(async () => { dateBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const popup = document.querySelector('.drp-popup');
    expect(popup, 'open date-range popup not found in document').toBeTruthy();
    expect(container.contains(popup), 'date-range popup must not be a descendant of the scrollable top bar').toBe(false);
    expect(popup.style.position).toBe('fixed');
  });

  it('still shows presets, custom range inputs, and the footer badge once open (nothing lost in the portal move)', async () => {
    mount();
    const dateBtn = container.querySelector('.drp-btn');
    await act(async () => { dateBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const popup = document.querySelector('.drp-popup');
    expect(popup.querySelector('.drp-presets')).toBeTruthy();
    expect(popup.querySelector('.drp-custom')).toBeTruthy();
    expect(popup.querySelector('.drp-foot')).toBeTruthy();
  });

  it('selecting a preset closes the popup and fires onDateChange (backdrop-close does not eat the real click)', async () => {
    let lastChange = null;
    mount({ onDateChange: r => { lastChange = r; } });
    const dateBtn = container.querySelector('.drp-btn');
    await act(async () => { dateBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    let popup = document.querySelector('.drp-popup');
    const preset = popup.querySelector('.drp-pre');
    expect(preset, 'no preset button found in popup').toBeTruthy();
    await act(async () => { preset.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(lastChange, 'onDateChange was not called by the preset click').toBeTruthy();
    expect(document.querySelector('.drp-popup'), 'popup should have closed after selecting a preset').toBeFalsy();
  });
});
