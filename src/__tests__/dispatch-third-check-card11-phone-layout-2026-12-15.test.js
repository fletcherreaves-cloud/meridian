// @vitest-environment happy-dom
// @ts-nocheck
// "Third check" card 11 (2026-12-15): phone layout at 390px / 500px on Home, District View and a
// store page -- the account button ("F") cut off at the right end of the top bar, Recent Events
// lines running off the right edge, the page scrolling sideways, and the red Data Incomplete
// banner taking 4 lines.
//
// happy-dom has no layout engine, so geometry (no horizontal scrollbar, every button inside the
// viewport, wrapped text inside its box) was measured in a real Chromium at both widths -- see
// e2e/third-check-phone-layout.spec.js. What THIS file pins is the structure those measurements
// depend on, rendered through the real exported components: the bar's two-row phone structure,
// the collapsible banner, and the two layout fixes in store-analytics.js.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import { AppTopbar } from '../app/shell.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
global.performance = global.performance || { now: () => 0 };

let container, root;
const origWidth = window.innerWidth;
afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
  container = root = undefined;
  window.innerWidth = origWidth;
  vi.restoreAllMocks();
});

function mountTopbar(width, overrides = {}) {
  window.innerWidth = width;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(AppTopbar, {
    view: 'command', selStore: null, stores: [], ds: {}, settings: {}, dateRange: { s: new Date(), e: new Date() },
    onDateChange: () => {}, locScope: 'all', onScopeChange: () => {}, onOpenModal: () => {},
    onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '',
    setView: () => {}, sessionBanner: null, onClearSession: () => {}, userRole: 'admin',
    onOpenAdmin: null, perm: () => true, betaMode: false, onToggleBeta: () => {}, canViewAsRole: false,
    ...overrides,
  })));
}
const group = name => container.querySelector(`[data-topbar-group="${name}"]`);
const fireDataError = () => act(() => {
  window.dispatchEvent(new CustomEvent('mf:data-error', { detail: { label: 'x_table', failed: 3, total: 3, detail: 'd' } }));
});

describe('top bar -- phone structure (<768px)', () => {
  it.each([390, 500])('at %ipx the bar wraps to two rows: account group pinned on row 1, working controls on row 2', (w) => {
    mountTopbar(w);
    const bar = container.querySelector('[data-topbar-group]').parentElement.parentElement; // wrapper -> bar
    expect(bar.style.flexWrap).toBe('wrap');
    expect(bar.style.height).toBe(''); // no fixed 44px height that would clip row 2
    const acct = group('account'); const ctl = group('controls');
    expect(acct.style.order).toBe('2');
    expect(ctl.style.order).toBe('3');
    expect(ctl.style.flex).toMatch(/100%/); // full-width second row
    // the account circle ("F"/"U"), settings and the bell live in the PINNED group, not the scrolling one
    const titles = [...acct.querySelectorAll('button')].map(b => b.title);
    expect(titles).toContain('My Settings');
    expect(titles.some(t => /Account/i.test(t))).toBe(true);
    expect(titles).toContain('Notifications');
    // and the working controls are in the other group
    expect([...ctl.querySelectorAll('button')].some(b => b.title && b.title.includes('SAGE'))).toBe(true);
    expect(ctl.textContent).toContain('All');
    expect(ctl.textContent).toContain('OK');
    expect(ctl.textContent).toContain('FL');
  });

  it('the right-actions wrapper dissolves (display:contents) so its groups become flex items of the wrapping bar', () => {
    mountTopbar(390);
    expect(group('account').parentElement.style.display).toBe('contents');
    expect(group('account').parentElement.style.overflowX).toBe(''); // no inner horizontal scroll hiding the account button
  });

  it('desktop (>=768px) is unchanged: one fixed-height row, the scrollable right group, groups dissolved into it', () => {
    mountTopbar(1280);
    const wrap = group('account').parentElement;
    const bar = wrap.parentElement;
    expect(bar.style.height).toBe('44px');
    expect(bar.style.flexWrap).toBe('');
    expect(wrap.style.overflowX).toBe('auto');
    expect(group('account').style.display).toBe('contents');
    expect(group('controls').style.display).toBe('contents');
    // The title must stay FIRST in the row: on a phone it carries order:1 so the account group
    // (order:2) lands after it, but off a phone an order on the title would push it past the
    // order:0 right-actions wrapper -- the title jumping to the far right (caught in the browser).
    const title = container.querySelector('[data-topbar-title]');
    expect(title.style.order).toBe('');
    expect(bar.firstElementChild === title || bar.children[0] === title).toBe(true);
  });

  it('on a phone the title carries order:1 so row 1 reads hamburger / title / account', () => {
    mountTopbar(390);
    expect(container.querySelector('[data-topbar-title]').style.order).toBe('1');
  });
});

describe('DATA INCOMPLETE banner -- one line on a phone, expands on tap', () => {
  const msg = () => container.querySelector('[data-banner-msg]');

  it('phone: collapsed to a single ellipsized line by default', () => {
    mountTopbar(390);
    fireDataError();
    expect(msg()).not.toBeNull();
    expect(msg().getAttribute('data-banner-msg')).toBe('collapsed');
    expect(msg().style.whiteSpace).toBe('nowrap');
    expect(msg().style.textOverflow).toBe('ellipsis');
    expect(msg().style.overflow).toBe('hidden');
    // the full sentence is still in the DOM (screen readers / expand) -- just visually clipped
    expect(msg().textContent).toContain('page(s) failed to load');
    expect(msg().textContent).toContain('UNDERSTATED');
  });

  it('tapping the banner expands the full text; tapping again collapses it', () => {
    mountTopbar(390);
    fireDataError();
    const banner = msg().parentElement;
    act(() => { banner.click(); });
    expect(msg().getAttribute('data-banner-msg')).toBe('full');
    expect(msg().style.whiteSpace).not.toBe('nowrap');
    act(() => { banner.click(); });
    expect(msg().getAttribute('data-banner-msg')).toBe('collapsed');
  });

  it('the dismiss X closes the banner and does NOT also toggle it', () => {
    mountTopbar(390);
    fireDataError();
    const x = [...container.querySelectorAll('button')].find(b => b.textContent === '✕');
    act(() => { x.click(); });
    expect(container.textContent).not.toContain('DATA INCOMPLETE');
  });

  it('desktop: shown in full and not tap-collapsible', () => {
    mountTopbar(1280);
    fireDataError();
    expect(msg().getAttribute('data-banner-msg')).toBe('full');
    act(() => { msg().parentElement.click(); });
    expect(msg().getAttribute('data-banner-msg')).toBe('full');
  });
});

describe('store-analytics.js layout fixes (real source)', () => {
  const src = fs.readFileSync('src/views/store-analytics.js', 'utf8');

  it('Recent Events: the box can shrink (minWidth:0) and the label wraps instead of nowrap+ellipsis', () => {
    const start = src.indexOf("'📅 RECENT EVENTS'");
    expect(start).toBeGreaterThan(-1);
    const block = src.slice(start - 900, start + 2200);
    expect(block).toMatch(/flex:'1 1 180px',minWidth:0/);
    expect(block).toMatch(/overflowWrap:'anywhere'/);
    expect(block).not.toMatch(/whiteSpace:'nowrap'/);
  });

  it('Metric Vitals grid wraps (auto-fit) rather than a fixed five columns, and each tile may shrink', () => {
    expect(src).toMatch(/gridTemplateColumns:'repeat\(auto-fit,minmax\(120px,1fr\)\)',gap:6,marginBottom:10/);
    expect(src).not.toMatch(/gridTemplateColumns:'repeat\(5,1fr\)',gap:6,marginBottom:10/);
    expect(src).toMatch(/display:'flex',flexDirection:'column',gap:3,minWidth:0\}/);
  });
});
