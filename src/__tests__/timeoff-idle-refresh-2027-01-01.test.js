// @ts-nocheck
// @vitest-environment happy-dom
// Owner, 2027-01-01: refresh an open Time Off page when we ship, as long as nobody is in the middle of something, or show the bar.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { useIdleRefresh, pageIsBusy, IDLE_MS } from '../lib/update-check.js';

vi.unmock('../components/TimeOffOverlay.js'); // the real popup wrapper, not the shared test stand-in
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
let host, root, refresh, build;
const Probe = ({ v, page, children }) => { useIdleRefresh(v, refresh); return h('div', page === false ? {} : { 'data-timeoff-root': '' }, children); };
const show = (v, children = null, page) => act(async () => { root.render(h(Probe, { v, page }, children)); });
const wait = ms => act(async () => { vi.advanceTimersByTime(ms); });
const fire = (el, type) => act(async () => { el.dispatchEvent(new Event(type, { bubbles: true })); });

beforeEach(() => {
  vi.useFakeTimers(); build = 'B' + Math.random(); refresh = vi.fn(); sessionStorage.clear();
  Element.prototype.getClientRects = function () { return [1]; };
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.body.innerHTML = ''; vi.useRealTimers(); });

describe('idle refresh', () => {
  it('an untouched, outdated Time Off page refreshes once after ten minutes, never twice for the same version', async () => {
    await show(build);
    await wait(IDLE_MS - 60000); expect(refresh).not.toHaveBeenCalled();
    await wait(120000); expect(refresh).toHaveBeenCalledTimes(1);
    await wait(IDLE_MS * 3); expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('does nothing when the page is up to date, and nothing outside Time Off', async () => {
    await show(null); await wait(IDLE_MS * 2); expect(refresh).not.toHaveBeenCalled();
    await show(build, null, false); await wait(IDLE_MS * 2); expect(refresh).not.toHaveBeenCalled();
  });
  it('using the page starts the ten minutes over', async () => {
    await show(build, h('p', { id: 'x' }, 'hi'));
    await wait(IDLE_MS - 60000); await fire(host.querySelector('#x'), 'pointerdown');
    await wait(IDLE_MS - 60000); expect(refresh).not.toHaveBeenCalled();
    await wait(120000); expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('waits while something typed is still on the page, then goes once it is gone', async () => {
    await show(build, h('textarea', { id: 't', defaultValue: 'half a note' }));
    await fire(host.querySelector('#t'), 'input');
    await wait(IDLE_MS * 3); expect(refresh).not.toHaveBeenCalled();
    await show(build, h('p', null, 'sent')); await wait(60000); expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('pageIsBusy', () => {
  const page = html => { document.body.innerHTML = html; return pageIsBusy(new Set()); };
  it('a popup, a cursor in a box, or a live Save button all count', () => {
    expect(page('<div role="dialog">x</div>')).toBe(true);
    expect(page('<button>Save settings</button>')).toBe(true);
    expect(page('<button disabled>Submit request</button><button>See all</button>')).toBe(false);
    document.body.innerHTML = '<input id="i">'; document.querySelector('#i').focus();
    expect(pageIsBusy(new Set())).toBe(true);
  });
});

describe('a real Time Off popup', () => {
  it('holds the refresh while it is open', async () => {
    const { TimeOffOverlay } = await import('../components/TimeOffOverlay.js');
    await show(build, h(TimeOffOverlay, null, h('p', null, 'popup')));
    await wait(IDLE_MS * 3); expect(refresh).not.toHaveBeenCalled();
    await show(build); await wait(60000); expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('the Time Off-only view', () => {
  it('has the update bar, worded for Time Off', async () => {
    vi.useRealTimers(); globalThis.__MERIDIAN_BUILD_ID__ = 'old';
    const real = globalThis.fetch; globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ buildId: 'new' }) }));
    const { MinimalTimeOffShell } = await import('../app/shell-minimal.js');
    await act(async () => { root.render(h(MinimalTimeOffShell, { perm: () => false, seesPanel: () => false, userName: 'Ada' }, h('p', null, 'body'))); });
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(host.textContent).toContain('A newer version of Time Off is ready');
    expect(host.textContent).toContain('Refresh now');
    delete globalThis.__MERIDIAN_BUILD_ID__; globalThis.fetch = real;
  });
});
