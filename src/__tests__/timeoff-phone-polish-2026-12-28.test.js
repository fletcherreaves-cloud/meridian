// @vitest-environment happy-dom
// @ts-nocheck
// Owner phone test, 2026-12-28 (iPhone Safari): the page stayed zoomed in after sign-in, a requester's own alert opened
// with a store number, and the Request Time Off window was trapped in the scrolling area with its title cut off.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.unmock('../components/TimeOffOverlay.js');
vi.mock('../lib/supabase.js', async (original) => ({ ...(await original()), supabase: null }));

import { RequestTab } from '../views/time-off.js';
import { MinimalTimeOffShell } from '../app/shell-minimal.js';
import { noticeHeading, TIME_OFF_DECISION_TITLES } from '../engine/app-notifications.js';
import { detectPushCapability, IOS_INSTALL_HINT } from '../lib/push-subscribe.js';

const h = React.createElement;
const roots = [];
async function mount(el) {
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container); roots.push([root, container]);
  await act(async () => { root.render(el); }); return container;
}
afterEach(async () => { for (const [r, c] of roots.splice(0)) { await act(async () => r.unmount()); c.remove(); } });
const me = { id: 'me', name: 'Test Person', accessible_locs: ['0003708'] };
const inShell = child => h(MinimalTimeOffShell, { userName: 'Test Person', seesPanel: () => true, onOpenModal: () => {}, onOpenProfile: () => {} }, child);

describe('Request Time Off window', () => {
  it('is drawn at the top of the page, outside every scrolling area, and still closes', async () => {
    const container = await mount(inShell(h(RequestTab, { me, balances: [], requests: [], blackouts: [], routing: [],
      profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} })));
    const open = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
    await act(async () => { open.click(); });
    const overlay = document.querySelector('[data-timeoff-overlay]');
    expect(overlay.parentElement).toBe(document.body);
    expect(overlay.hasAttribute('data-timeoff-root')).toBe(true); // keeps Time Off's light colors
    expect(overlay.textContent).toContain('Request Time Off');
    expect(container.querySelector('[data-req-start]')).toBeNull();
    expect(overlay.querySelector('[data-req-start]').getAttribute('data-date-empty')).toBe('true');
    await act(async () => { overlay.querySelector('[aria-label="Close"]').click(); });
    expect(document.querySelector('[data-timeoff-overlay]')).toBeNull();
  });
});

describe('the circle in the top bar', () => {
  it("shows the person's own initial", async () => {
    const container = await mount(inShell(null));
    expect(container.querySelector('[aria-label="Profile"]').textContent).toBe('T');
  });
});

describe('alert wording', () => {
  const store = l => `STORE ${l}`;
  it('a decision on your own request says so, with no store', () => {
    expect(noticeHeading({ type: 'time_off', loc: '3708', title: TIME_OFF_DECISION_TITLES.approved }, store)).toBe('Your time off was approved!');
  });
  it('alerts saved before the change read the same way', () => {
    expect(noticeHeading({ type: 'time_off', loc: '3708', title: 'Time off request approved' }, store)).toBe('Your time off was approved!');
    expect(noticeHeading({ type: 'time_off', loc: '3708', title: 'Time off request denied' }, store)).toBe('Your time off request was denied');
  });
  it('a reminder or announcement drops the store too', () => {
    expect(noticeHeading({ type: 'time_off_holiday_reminder', loc: '3708', title: 'Use your Christmas day this month' }, store)).toBe('Use your Christmas day this month');
  });
  it('an approver, and an operations alert, still see which store it is', () => {
    expect(noticeHeading({ type: 'time_off', loc: '3708', title: 'New time off request to review', payload: { requestId: 'r1' } }, store)).toBe('STORE 3708 — New time off request to review');
    expect(noticeHeading({ type: 'swing', loc: '3708', title: 'Sales down' }, store)).toBe('STORE 3708 — Sales down');
  });
  it('the bell uses it', () => {
    expect(readFileSync('src/app/shell.js', 'utf8')).toContain('noticeHeading(row, sName)');
  });
});

describe('iPhone Safari', () => {
  it('a plain Safari tab, which has no push support at all, is told to add the app to the Home Screen', async () => {
    const ua = navigator.userAgent;
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', configurable: true });
    const mm = window.matchMedia; window.matchMedia = () => ({ matches: false });
    try { expect(window.PushManager).toBeUndefined(); expect(await detectPushCapability()).toBe('ios-install'); }
    finally { window.matchMedia = mm; Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true }); }
    expect(IOS_INSTALL_HINT).not.toContain('Meridian');
  });
  it('sign-in boxes are 16px, the size below which iPhone zooms the page', () => {
    const src = readFileSync('src/components/AuthGate.js', 'utf8');
    const box = src.slice(src.indexOf('function TextInput('), src.indexOf('function PrimaryBtn('));
    expect(Number(box.match(/fontSize: (\d+)/)[1])).toBeGreaterThanOrEqual(16);
  });
});
