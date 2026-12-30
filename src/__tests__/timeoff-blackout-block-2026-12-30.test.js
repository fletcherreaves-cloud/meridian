// @vitest-environment happy-dom
// @ts-nocheck
// Owner, 2026-12-30: "Blackouts should block, full stop", then "configurable as to if someone wants to allow overrides and then a
// precise selection of everyone allowed to override, per blackout period". Nobody picked: the dates can't be requested, approved or
// recorded by anyone. People picked: they can be requested, and only those people can approve or record. The database holds the
// same rule (schema-timeoff-blackout-block-and-password-2026-12-30.sql, run role by role in a rolled-back transaction).
import React, { act } from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';

const save = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase.js', async orig => ({ ...(await orig()), saveTimeOffBlackoutDate: save }));
import { blackoutOverrideInfo, PinnedHead, AdminBlackoutsTab, AdminRecordTimeOffTab, TeamCalendarTab, PersonDrilldownModal, RequestTab } from '../views/time-off.js';
import { timeOffCurrentYear, timeOffAuditEntrySummary, auditActionLabel } from '../engine/time-off.js';
import { passwordProblem } from '../lib/password-rule.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
let root, el;
beforeEach(() => { save.mockReset(); save.mockResolvedValue({ error: null }); el = document.body.appendChild(document.createElement('div')); root = createRoot(el); });
afterEach(async () => { await act(async () => root.unmount()); el.remove(); });
const show = async node => { await act(async () => { root.render(node); }); await act(async () => {}); };
const btn = t => [...document.body.querySelectorAll('button')].find(b => b.textContent.includes(t));
const click = async b => { await act(async () => { b.click(); }); };
const type = async (i, v) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); }); };

const Y = timeOffCurrentYear();
const bo = (ids, over = {}) => ({ id: 'b', loc: '3708', startDate: `${Y}-12-10`, endDate: `${Y}-12-12`, reason: 'RGR visit', overridePersonIds: ids, ...over });
const req = { id: 'r', personId: 'emp', loc: '3708', startDate: `${Y}-12-11`, endDate: `${Y}-12-11`, status: 'pending', bucket: 'vacation', daysRequested: 1 };

describe('who can override', () => {
  it('overlapping blackouts must all allow the same person', () => {
    const both = [bo(['a', 'b']), bo(['b'], { id: 'c' })];
    expect(blackoutOverrideInfo({ request: req, blackouts: both, myId: 'a' }).canOverride).toBe(false);
    expect(blackoutOverrideInfo({ request: req, blackouts: both, myId: 'b' }).canOverride).toBe(true);
    expect(blackoutOverrideInfo({ request: req, blackouts: [...both, bo([], { id: 'd' })], myId: 'b' }).canOverride).toBe(false);
  });
});

describe('Settings > Blackout Dates', () => {
  const profiles = [{ id: 'g1', name: 'Gm One', role: 'gm' }, { id: 'a1', name: 'Office Admin', role: 'office_staff' }, { id: 'c1', name: 'Crew One', role: 'manager' }, { id: 'x1', name: 'Gone Gm', role: 'gm', disabled_at: 'x' }];
  const props = { blackouts: [bo(['g1'])], onChanged: () => {}, profiles, admins: [{ personId: 'a1' }], routing: [] };
  const picks = () => [...document.querySelectorAll('[data-pick-overrider]')].map(i => i.getAttribute('data-pick-overrider'));
  it('off by default; on, it needs exact people and saves them', async () => {
    await show(h(AdminBlackoutsTab, { ...props, blackouts: [] }));
    expect(picks()).toEqual([]);
    const [s, e] = document.querySelectorAll('input[type=date]');
    await type(s, `${Y}-12-10`); await type(e, `${Y}-12-12`);
    await click(btn('Add Blackout Date'));
    expect(save.mock.calls[0][0].overridePersonIds).toEqual([]);
    await type(s, `${Y}-12-10`); await type(e, `${Y}-12-12`);
    await click(btn('Yes'));
    expect(picks()).toEqual(['g1', 'a1']);                     // admins and approvers, not crew or closed accounts
    await click(btn('Add Blackout Date'));
    expect(save).toHaveBeenCalledTimes(1); expect(document.body.textContent).toContain('pick at least one person');
    await click(document.querySelector('[data-pick-overrider="a1"]'));
    await click(btn('Add Blackout Date'));
    expect(save.mock.calls[1][0].overridePersonIds).toEqual(['a1']);
  });
  it('a supervisor can be picked before their account exists; other waiting people cannot', async () => {
    const pendingInvites = [{ email: 's@x.test', role: 'area_supervisor', stagedName: 'Drew Super', stagedId: 'st1' }, { email: 'c@x.test', role: 'sm_am_dm', stagedName: 'Quinn Crew', stagedId: 'st2' },
      { email: 'd@x.test', role: 'area_supervisor', stagedName: 'Has Account', stagedId: 'st3', consumedAt: 'x' }];
    await show(h(AdminBlackoutsTab, { ...props, blackouts: [bo(['st1'])], pendingInvites }));
    expect(document.querySelector('[data-blackout-overriders]').textContent).toBe('Drew Super');
    await click(btn('Edit'));
    expect(picks()).toEqual(['st1', 'g1', 'a1']); expect(document.body.textContent).toContain('invite not sent yet');
    await click(btn('Save Changes'));
    expect(save.mock.calls[0][0].overridePersonIds).toEqual(['st1']);   // an opaque id, never the email: everyone signed in can read it
  });
  it('the list names them, and editing keeps or clears them', async () => {
    await show(h(AdminBlackoutsTab, props));
    expect(document.querySelector('[data-blackout-overriders]').textContent).toBe('Gm One');
    await click(btn('Edit'));
    expect(document.querySelector('[data-pick-overrider="g1"]').checked).toBe(true);
    await click([...document.querySelectorAll('[data-blackout-allow] button')].find(b => b.textContent === 'No'));
    await click(btn('Save Changes'));
    expect(save.mock.calls[0][0]).toMatchObject({ id: 'b', overridePersonIds: [] });
  });
});

describe('the top of the page stays put', () => {
  it('the panel head and the Settings and Reports heads are pinned, and nothing between them and the scroller scrolls', async () => {
    await show(h(PinnedHead, { lead: 'Title' }, 'Tabs'));
    expect(document.querySelector('[data-to-pinned="main"]').style.position).toBe('sticky');
    const src = readFileSync('src/views/time-off.js', 'utf8');
    expect(src.match(/h\(PinnedHead, \{ sub: true/g)).toHaveLength(2);
    expect(src).toContain("h(PinnedHead, { lead: div({ 'data-timeoff-header': true");
    expect(src).toMatch(/div\(\{ style: \{ flex: 1, minWidth: 0, padding: 16 \} \},\n\s+shownTab === 'request'/);
  });
});

describe('every screen that can approve or record', () => {
  const emp = { key: 'emp', personId: 'emp', name: 'Emp One', role: 'manager', loc: '3708' };
  const approve = () => document.querySelector('button[title="Approve"]');
  const card = (ids, myId) => h(PersonDrilldownModal, { person: emp, me: { id: myId, role: 'admin' }, isAdmin: true, balances: [], requests: [req], accountStatus: [], statusChanges: [], blackouts: [bo(ids)], onClose() {}, onDecide() {} });
  it("a person's card offers Approve only to someone picked; Deny stays", async () => {
    await show(card(['z'], 'me')); expect(approve()).toBeNull(); expect(document.querySelector('button[title="Deny"]')).toBeTruthy();
    await show(card(['me'], 'me')); expect(approve()).toBeTruthy();
  });
  it('Record Time Off is blocked for anyone not picked, and warns someone who is', async () => {
    const rec = ids => h(AdminRecordTimeOffTab, { roster: [emp], balances: [{ personId: 'emp', bucket: 'vacation', year: Y, grantedDays: 9, usedDays: 0, carriedInDays: 0, adjustedDays: 0 }], me: { id: 'me' }, isTimeOffAdmin: true, blackouts: [bo(ids)], onChanged() {} });
    await show(rec([]));
    const search = document.querySelector('input[type=text]'); await type(search, 'Emp'); await click(btn('Emp One'));
    const [s, e] = document.querySelectorAll('input[type=date]'); await type(s, req.startDate); await type(e, req.endDate);
    expect(document.body.textContent).toContain('blacked out (RGR visit)'); expect(document.body.textContent).toContain('No overrides are allowed.');
    await show(rec(['me']));
    expect(document.querySelector('[data-rv-blackout]').textContent).toContain('Recording this overrides it for Emp One');
  });
  it('the calendar and the panel hand the blackouts through', () => {
    const src = readFileSync('src/views/time-off.js', 'utf8');
    expect(src.match(/blackoutOverrideInfo\(\{ request: r, blackouts, myId: me\?\.id \}\)\?\.canOverride \?\? true/g)).toHaveLength(2);
    expect(src).toMatch(/h\(AdminRecordTimeOffTab, \{[^\n]*blackouts/);
    expect(src).toContain('onDecide: decideFromCard, blackouts,');
    expect(TeamCalendarTab).toBeTypeOf('function');
  });
});

describe('the request form', () => {
  const form = async ids => {
    await show(h(RequestTab, { me: { id: 'emp', name: 'Emp One', accessible_locs: ['0003708'] }, balances: ['vacation', 'pto'].map(bucket => ({ personId: 'emp', bucket, year: Y, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 0 })),
      requests: [], blackouts: [bo(ids)], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted() {} }));
    await click(btn('Request Time Off'));
    const [s, e] = document.querySelectorAll('input[type=date]'); await type(s, req.startDate); await type(e, req.endDate);
  };
  it('nobody can override: it cannot be sent', async () => {
    await form([]);
    expect(btn('Dates blacked out').disabled).toBe(true); expect(document.body.textContent).toContain("Time off can't be requested on them");
  });
  it('someone can: it can be sent, with a warning', async () => {
    await form(['boss']);
    expect(btn('Dates blacked out')).toBeUndefined(); expect(document.body.textContent).toContain('only certain people can approve it');
  });
});

describe('passwords and the audit log', () => {
  it('the rule is eight characters with a letter and a number, nothing else', () => {
    for (const ok of ['password1', 'MCDONALDS4', '1234567a', 'my dog has 3 legs']) expect(passwordProblem(ok)).toBeNull();
    for (const bad of ['', 'short1', 'lettersonly', '1234567890', '!!!!!!!!']) expect(passwordProblem(bad)).toContain('at least one letter and one number');
  });
  it('reads as plain words', () => {
    const nameOf = id => ({ emp: 'Emp One', a: 'Boss' }[id]);
    expect(auditActionLabel('admin.require_new_password')).toBe('New password required');
    expect(timeOffAuditEntrySummary({ action: 'admin.require_new_password', targetId: 'emp' }, { nameOf })).toBe('Asked Emp One to choose a new password');
    expect(timeOffAuditEntrySummary({ action: 'blackout.edit', after: { start_date: '2027-01-01', end_date: '2027-01-01', override_person_ids: ['a'] } }, { nameOf })).toContain('Can override: Boss');
  });
});
