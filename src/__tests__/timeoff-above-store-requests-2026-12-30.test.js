// @vitest-environment happy-dom
// @ts-nocheck
// Owner, 2026-12-30: an above-store request reached its approver with an account id for a name and another store's blackout on it
// ("need to fix the name part and then create a rule for them as well to not be affected by blackouts"), and a page left open never
// showed it ("i cannot see the request in my account"). Renders the whole panel, so un-wiring any part fails here.
// The database half (schema-timeoff-above-store-2026-12-30.sql) was run role by role in a rolled-back transaction.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const DB = vi.hoisted(() => ({ me: null, tables: {}, calls: [] }));
vi.mock('../lib/supabase.js', () => {
  const list = k => vi.fn(async () => { DB.calls.push(k); return DB.tables[k] === undefined ? [] : DB.tables[k]; });
  const known = {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: DB.me.id } } }) },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: DB.me }) }) }) }),
    },
    loadTimeOffPolicies: vi.fn(async () => ({ leadersCanDecide: false })),
    loadTimeOffRequestDraft: vi.fn(async () => null),
    getTimeOffOverlapCount: vi.fn(async () => 0),
    loadDecidableTimeOffKeys: vi.fn(async pairs => new Set(pairs.map(p => `${p.loc}|${p.personId}`))),
    loadOverseenTimeOffKeys: vi.fn(async () => new Set()),
  };
  return new Proxy(known, { get: (t, k) => {
    if (k in t) return t[k]; if (k === 'then') return undefined;
    t[k] = /^load/.test(String(k)) ? list(k) : vi.fn(async () => ({ error: null })); return t[k];
  }, has: () => true });
});
import { TimeOffPanel, blackoutOverrideInfo } from '../views/time-off.js';
import { blackoutExempt, blackoutConflicts, timeOffCurrentYear } from '../engine/time-off.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const D = `${timeOffCurrentYear() + 1}-05-14`;
const ID = '00000000-0000-4000-8000-000000000001';
const BOSS = { id: 'boss', name: 'Robin Boss', email: 'boss@example.com', role: 'do', accessible_locs: ['3708', '5183'], person: null };
const TECH = { id: ID, name: 'Jordan Tech', email: 'tech@example.com', role: 'it_tech', accessible_locs: null, person: null };
const CREW = { id: 'crew', name: 'Casey Crew', email: 'crew@example.com', role: 'sm_am_dm', accessible_locs: ['3708'], person: null };
const req = (id, personId, loc) => ({ id, personId, loc, bucket: 'vacation', startDate: D, endDate: D, daysRequested: 1, note: null, status: 'pending', currentStep: 1, paid: true, createdAt: '2026-12-30' });
const STORE = { id: 'b1', loc: '3708', startDate: D, endDate: D, reason: 'RGR visit', overridePersonIds: [] };
const ALL = { id: 'b2', loc: null, startDate: D, endDate: D, reason: 'Christmas Eve', overridePersonIds: [] };
let root;
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
const click = async t => { const b = [...document.querySelectorAll('button')].filter(x => x.textContent.includes(t)).pop(); await act(async () => { b.click(); }); await tick(); };
const open = async () => { const el = document.body.appendChild(document.createElement('div')); root = createRoot(el); await act(async () => { root.render(React.createElement(TimeOffPanel, {})); }); await tick(); };
const approveButtons = () => document.querySelectorAll('button[title="Approve"]').length;
beforeEach(() => { document.body.innerHTML = ''; DB.calls = []; DB.me = BOSS; DB.tables = { loadTimeOffEligibleProfiles: [BOSS, TECH, CREW], loadTimeOffRequests: [req('r1', ID, '')], loadTimeOffBlackoutDates: [STORE, ALL] }; });
afterEach(async () => { await act(async () => root?.unmount()); root = null; });

describe('an above-store request on the approver\'s screen', () => {
  it('shows the name and can be approved, on a store date and a company-wide date', async () => {
    await open(); await click('Approvals');
    expect(document.body.textContent).toContain('Jordan Tech'); expect(document.body.textContent).not.toContain('blacked out'); expect(approveButtons()).toBe(1);
  });
  it('store crew on the same dates still cannot be approved', async () => {
    DB.tables.loadTimeOffRequests = [req('r2', 'crew', '3708')];
    await open(); await click('Approvals');
    expect(document.body.textContent).toContain('blacked out'); expect(approveButtons()).toBe(0);
  });
  it('never prints an account id when a name cannot be read', async () => {
    DB.tables.loadTimeOffEligibleProfiles = [BOSS];
    await open(); await click('Approvals');
    expect(document.body.textContent).toContain('Name not available'); expect(document.body.textContent).not.toContain(ID);
  });
});

describe('the rule', () => {
  it('goes by role when it is known, else by having no store', () => {
    expect(['it_tech', 'maintenance', 'people_training', 'office_staff', 'area_supervisor', 'do'].map(role => blackoutExempt({ role, loc: '3708' }))).toEqual(Array(6).fill(true));
    expect(['gm', 'sm_am_dm', 'manager'].map(role => blackoutExempt({ role, loc: '' }))).toEqual([false, false, false]);
    expect([blackoutExempt({ loc: '' }), blackoutExempt({ loc: '99999' }), blackoutExempt({ loc: '3708' })]).toEqual([true, true, false]);
  });
  it('a request with no store matches company-wide dates only', () => {
    expect(blackoutConflicts({ startDate: D, endDate: D, loc: '', blackoutRows: [STORE, ALL] }).map(b => b.id)).toEqual(['b2']);
    expect(blackoutOverrideInfo({ request: req('r', 'crew', ''), blackouts: [STORE], profilesById: { crew: CREW } })).toBe(null);
  });
});

describe('new requests appear without reloading the page', () => {
  it('coming back to the page picks one up; nothing new means no full reload', async () => {
    await open(); await click('Approvals');
    const full = () => DB.calls.filter(c => c === 'loadTimeOffBlackoutDates').length;
    const before = full();
    await act(async () => { window.dispatchEvent(new Event('focus')); }); await tick();
    expect(full()).toBe(before);
    DB.tables.loadTimeOffRequests = [req('r1', ID, ''), req('r3', 'crew', '5183')];
    await act(async () => { window.dispatchEvent(new Event('focus')); }); await tick();
    expect(document.body.textContent).toContain('Casey Crew'); expect(full()).toBe(before + 1);
  });
  it('an empty answer (a failed read) never clears the screen', async () => {
    await open(); await click('Approvals');
    DB.tables.loadTimeOffRequests = [];
    await act(async () => { window.dispatchEvent(new Event('focus')); }); await tick();
    expect(document.body.textContent).toContain('Jordan Tech');
  });
});
