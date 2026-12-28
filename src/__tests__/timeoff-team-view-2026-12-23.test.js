// @vitest-environment happy-dom
// @ts-nocheck
// Team view for crew (owner, 2026-12-23): below GM, a coworker shows as a name and approved days off. GM and above, Time Off admins
// and named approvers keep the full view. Renders the whole panel, so un-wiring either half fails here.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { dKey } from '../utils/date.js';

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
    getTimeOffOverlapCount: vi.fn(async () => 1),
    loadDecidableTimeOffKeys: vi.fn(async () => new Set()),
  };
  return new Proxy(known, { get: (t, k) => {
    if (k in t) return t[k]; if (k === 'then') return undefined;
    t[k] = /^load/.test(String(k)) ? list(k) : vi.fn(async () => ({ error: null })); return t[k];
  }, has: () => true });
});
import { TimeOffPanel } from '../views/time-off.js';
import { usesTeamView, teamViewRequests, mergeTeamDays, mergeTeamNames } from '../engine/time-off.js';

const today = dKey(new Date());
const row = (id, personId, status, extra = {}) => ({ id, personId, loc: '3708', bucket: 'vacation', startDate: today, endDate: today, daysRequested: 1, note: 'my private note', status, currentStep: 1, paid: true, createdAt: today, ...extra });
const ME = { id: 'me', name: 'Casey Crew', email: 'casey@example.com', role: 'sm_am_dm', accessible_locs: ['3708'], person: null };
const MATE = { id: 'mate', name: 'Taylor Mate', email: 'taylor@example.com', role: 'sm_am_dm', accessible_locs: ['3708'], person: null };
const DAY = { id: 'a', personId: 'mate', loc: '3708', startDate: today, endDate: today };
const NAME = { id: 'mate', name: 'Taylor Mate', locs: ['3708'], role: null, person: null, inactive: false };
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
async function open(props = {}) {
  const el = document.createElement('div'); document.body.appendChild(el);
  await act(async () => { createRoot(el).render(React.createElement(TimeOffPanel, props)); });
  for (let i = 0; i < 6; i++) await tick();
  return el;
}
const click = async (el, text) => {
  const b = [...el.querySelectorAll('button')].filter(x => x.textContent.includes(text)).pop();
  if (!b) throw new Error('no button: ' + text);
  await act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await tick();
};
async function toCard(el) { // calendar -> today's list -> the coworker's card
  await click(el, 'Team Calendar'); const grid = el.textContent; await click(el, 'Taylor M.'); const day = document.body.textContent; await click(document.body, 'Taylor Mate');
  return { grid, day };
}
const hasCalendar = el => [...el.querySelectorAll('button')].some(b => b.textContent.includes('Team Calendar'));
async function toCardFromHome(el) { // no Team Calendar tab: "Off this week" -> the coworker's card
  expect(hasCalendar(el)).toBe(false); await click(el, 'Taylor Mate');
}
beforeEach(() => { document.body.innerHTML = ''; DB.calls = []; DB.me = ME; DB.tables = {}; });

describe('crew', () => {
  const crewDb = () => ({ loadTimeOffRequests: [row('mine', 'me', 'pending')], loadTimeOffEligibleProfiles: [ME], loadTimeOffTeamDays: [DAY], loadTimeOffTeamNames: [NAME] });
  it('have no Team Calendar, and see only a name and approved days on a coworker card', async () => {
    DB.tables = crewDb(); const el = await open(); await toCardFromHome(el);
    const card = document.querySelector('[data-teammate-card]');
    expect(card.textContent).toContain('Approved time off');
    expect(document.body.textContent).not.toMatch(/taylor@example|Vacation available|PTO available|Request history|private note/);
  });
  it('lands on My Time Off from an old calendar link, never a blank page', async () => {
    DB.tables = crewDb(); const was = location.href; history.replaceState(null, '', '?panel=time-off&tab=calendar');
    try { const el = await open(); expect(hasCalendar(el)).toBe(false); expect(el.textContent).toContain('Off this week'); } finally { history.replaceState(null, '', was); }
  });
  it('still see the coworker under "Off this week", without a type of leave', async () => {
    DB.tables = crewDb(); const el = await open();
    expect(el.textContent).toContain('Taylor Mate'); expect(el.textContent).toContain('1 teammate off this store this week');
    expect(el.textContent).not.toMatch(/undefined|null/);
  });
  it('get the same view when the database functions cannot be reached and full rows come back', async () => {
    DB.tables = { loadTimeOffRequests: [row('a', 'mate', 'approved'), row('p', 'mate', 'pending'), row('d', 'mate', 'denied')], loadTimeOffEligibleProfiles: [ME, MATE], loadTimeOffTeamDays: null, loadTimeOffTeamNames: null };
    const el = await open(); await toCardFromHome(el);
    expect(document.querySelectorAll('[data-teammate-card] > div').length).toBe(2); // heading + the one approved request
    expect(document.body.textContent).not.toMatch(/taylor@example|Vacation available|private note/);
  });
  it('a named approver sees the full card for the person they approve', async () => {
    DB.tables = { ...crewDb(), loadTimeOffRequests: [row('a', 'mate', 'approved'), row('p', 'mate', 'pending')], loadTimeOffApprovalRouting: [{ id: 'r', personId: 'mate', approverPersonId: 'me', stepOrder: 1 }] };
    const el = await open(); await toCard(el);
    expect(document.querySelector('[data-teammate-card]')).toBeNull(); expect(document.body.textContent).toContain('Request history · 2');
  });
});

describe('everyone else is unchanged', () => {
  const full = { loadTimeOffRequests: [row('a', 'mate', 'approved'), row('d', 'mate', 'denied')], loadTimeOffEligibleProfiles: [ME, MATE], loadTimeOffTeamDays: [DAY], loadTimeOffTeamNames: [NAME] };
  it.each([['a GM', { role: 'gm' }, []], ['an office Time Off admin', { role: 'office_staff' }, [{ personId: 'me', superAdmin: true }]]])('%s sees the full card', async (_n, patch, admins) => {
    DB.me = { ...ME, ...patch }; DB.tables = { ...full, loadTimeOffAdmins: admins };
    const el = await open(); await toCard(el);
    expect(document.querySelector('[data-teammate-card]')).toBeNull();
    expect(document.body.textContent).toContain('Request history · 2'); expect(document.body.textContent).toContain('taylor@example.com');
  });
  it('a GM does not ask for the team view at all', async () => {
    DB.me = { ...ME, role: 'gm' }; DB.tables = full; await open();
    expect(DB.calls).toContain('loadTimeOffRequests'); expect(DB.calls).not.toContain('loadTimeOffTeamDays');
  });
  it('an admin viewing as crew sees the crew card', async () => {
    DB.me = { ...ME, role: 'admin' }; DB.tables = full;
    const el = await open({ viewAsRole: 'sm_am_dm', viewAsScope: '3708' }); await toCardFromHome(el);
    expect(document.querySelector('[data-teammate-card]')).not.toBeNull(); expect(document.body.textContent).not.toContain('taylor@example.com');
  });
});

describe('the rules themselves', () => {
  it('GM and above and Time Off admins are not in the team view; every other role is', () => {
    for (const role of ['admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm']) expect(usesTeamView({ role })).toBe(false);
    for (const role of ['sm_am_dm', 'manager', 'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support', null]) expect(usesTeamView({ role })).toBe(true);
    expect(usesTeamView({ role: 'office_staff', isAdmin: true })).toBe(false);
  });
  it('coworker rows keep dates only, and approvers match by person, store, group and temporary cover', () => {
    const rows = [row('a', 'mate', 'approved'), row('p', 'mate', 'pending'), row('me1', 'me', 'denied')];
    const seen = teamViewRequests(rows, { personId: 'me' });
    expect(seen.map(r => r.id)).toEqual(['a', 'me1']);
    expect(seen[0]).toMatchObject({ bucket: null, note: null, daysRequested: null, limited: true }); expect(seen[1]).toBe(rows[2]);
    for (const rule of [{ personId: 'mate' }, { loc: '0003708' }, { patch: 'p1', patchLocs: ['3708'] }])
      expect(teamViewRequests(rows, { personId: 'me', routingRows: [{ approverPersonId: 'me', ...rule }] })).toEqual(rows);
    expect(teamViewRequests(rows, { personId: 'me', tempCoverageRows: [{ coveringPersonId: 'me', loc: '3708' }] })).toEqual(rows);
    expect(teamViewRequests(rows, { personId: 'me', routingRows: [{ approverPersonId: 'me', loc: '24471' }] })).toHaveLength(2);
  });
  it('joins the lookups without replacing rows already readable', () => {
    const mine = row('a', 'mate', 'approved');
    expect(mergeTeamDays([mine], [DAY, { ...DAY, id: 'b' }]).map(r => [r.id, !!r.limited])).toEqual([['a', false], ['b', true]]);
    const names = mergeTeamNames([ME], [NAME, { ...NAME, id: 'me' }, { ...NAME, id: 'x', role: 'gm', person: 'k1', inactive: true }]);
    expect(names).toHaveLength(3); expect(names[1]).toMatchObject({ email: null, role: null, accessible_locs: ['3708'], disabled_at: null });
    expect(names[2]).toMatchObject({ role: 'gm', person: 'k1' }); expect(names[2].disabled_at).toBeTruthy();
  });
  it('the database file holds the same rule', () => {
    const sql = readFileSync('supabase/schema-timeoff-team-view-2026-12-23.sql', 'utf8');
    expect(sql).toMatch(/time_off_role_rank\(public\.get_my_role\(\)\) <= 6, false\) or public\.is_time_off_admin\(\)/);
    expect(sql.match(/returns table\(([^)]*)\)/)[1]).toBe('id uuid, person_id uuid, loc text, start_date date, end_date date');
    expect(sql).toContain("r.status = 'approved'"); expect(sql).toMatch(/revoke all on function[^;]*from public, anon/);
  });
});
