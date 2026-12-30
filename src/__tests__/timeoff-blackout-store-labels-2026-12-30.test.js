// @vitest-environment happy-dom
// @ts-nocheck
// Preloaded blackout dates (owner ask 2026-12-30): store-specific RGR windows plus companywide dates. The Team Calendar has to say
// whose dates they are, a request only meets its own store's and the companywide ones, and admins can edit every preloaded row.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'node:fs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../lib/supabase.js', () => ({ supabase: { auth: { signInWithOtp: vi.fn() }, from: vi.fn() } }));
import { TeamCalendarTab, AdminBlackoutsTab } from '../views/time-off.js';
import { blackoutConflicts } from '../engine/time-off.js';

const ROWS = [
  { id: 'a', loc: '5183', startDate: '2027-01-20', endDate: '2027-01-27', reason: 'RGR visit', overridePersonIds: [] },
  { id: 'b', loc: '33109', startDate: '2027-01-26', endDate: '2027-02-10', reason: 'RGR visit', overridePersonIds: [] },
  { id: 'c', loc: null, startDate: '2027-01-29', endDate: '2027-01-29', reason: 'Company day', overridePersonIds: [] },
];
let root, box;
const mount = async el => { box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); await act(async () => root.render(el)); };
afterEach(() => { act(() => root?.unmount()); box?.remove(); vi.useRealTimers(); });
const cal = locs => React.createElement(TeamCalendarTab, { me: { id: 'me', accessible_locs: locs }, requests: [], blackouts: ROWS, profilesById: {} });

describe('blackout dates name their store', () => {
  it('lists every window in the month with its own store, or All stores', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-05T18:00:00Z'), toFake: ['Date'] });
    await mount(cal(['5183', '33109']));
    const lines = [...box.querySelectorAll('[data-month-blackout]')].map(e => e.textContent);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Jan 20, 2027 – Jan 27, 2027: RGR visit · .*5183/);
    expect(lines[1]).toMatch(/33109/);
    expect(lines[2]).toBe('Jan 29, 2027: Company day · All stores');
    const day = n => [...box.querySelectorAll('button')].find(b => b.textContent.startsWith(String(n)) && b.querySelector('[data-day-blackout]'));
    expect(day(20).textContent).toMatch(/5183/);
    expect(day(26).querySelectorAll('[data-day-blackout]')).toHaveLength(2);
  });
  it('someone with one store sees the reason on the day, not their own store name', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-05T18:00:00Z'), toFake: ['Date'] });
    await mount(cal(['5183']));
    expect(box.querySelector('[data-day-blackout]').textContent).toBe('RGR visit');
  });
  it('a request meets its own store\'s dates and the companywide ones, first and last day included', () => {
    const hit = (loc, d) => blackoutConflicts({ loc, startDate: d, endDate: d, blackoutRows: ROWS }).map(b => b.id);
    expect(hit('0005183', '2027-01-19')).toEqual([]);
    expect(hit('0005183', '2027-01-20')).toEqual(['a']);
    expect(hit('5183', '2027-01-27')).toEqual(['a']);
    expect(hit('5183', '2027-01-28')).toEqual([]);
    expect(hit('5183', '2027-01-29')).toEqual(['c']);
    expect(hit('3708', '2027-01-29')).toEqual(['c']);
  });
  it('admins get Edit and Remove on every row; read-only viewers get neither', async () => {
    await mount(React.createElement(AdminBlackoutsTab, { blackouts: ROWS, onChanged() {} }));
    const n = t => [...box.querySelectorAll('button')].filter(b => b.textContent === t).length;
    expect([n('Edit'), n('Remove'), n('+ Add Blackout Date')]).toEqual([3, 3, 1]);
    act(() => root.unmount()); box.remove();
    await mount(React.createElement(AdminBlackoutsTab, { blackouts: ROWS, onChanged() {}, readOnly: true }));
    expect([n('Edit'), n('Remove'), n('+ Add Blackout Date')]).toEqual([0, 0, 0]);
  });
  it('the read rule covers companywide rows', () => {
    expect(readFileSync('supabase/schema-timeoff-blackout-orgwide-read-2026-12-30.sql', 'utf8')).toMatch(/loc is null and cardinality/);
  });
});
