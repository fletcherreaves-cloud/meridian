// @ts-nocheck
// @vitest-environment happy-dom
// Reports > Approval Flow (owner ask, 2026-12-30): who approves each person's requests, by group, without the owners.
// Owner, 2027-01-01: the Director, the admins and the super admins are listed, and can be left out of a print or a file.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const { exportReportCSV, exportReportPDF, printReportHTML } = vi.hoisted(() => ({ exportReportCSV: vi.fn(), exportReportPDF: vi.fn(async () => {}), printReportHTML: vi.fn() }));
vi.mock('../utils/report-export.js', async (orig) => ({ ...(await orig()), exportReportCSV, exportReportPDF, printReportHTML }));
import { approvalFlowReport, approvalFlowExportRows } from '../engine/approval-flow.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const person = (id, name, role, locs = []) => ({ id, name, role, accessible_locs: locs });
const profiles = [
  person('own', 'Olive Owner', 'vp', ['3708', '5183']),
  person('dir', 'Dirk Director', 'do', ['3708', '5183']),
  person('adm', 'Ada Admin', 'admin', ['99999']),
  person('off', 'Otto Office', 'office_staff', ['99999']),
  person('boss', 'Bea Boss', 'office_staff', ['99999']),
  person('sup', 'Sue Super', 'area_supervisor', ['3708', '5183']),
  person('tech', 'Tia Tech', 'it_tech'),
  person('gm', 'Gus Manager', 'gm', ['0003708']),
  person('crew', 'Cam Crew', 'manager', ['0003708']),
  person('far', 'Fay Far', 'manager', ['0005183']),
  { ...person('t', 'Test Login', 'manager', ['0003708']), is_test: true },
  { ...person('g', 'Gone Person', 'manager', ['0003708']), disabled_at: '2026-12-01' },
];
const rule = (o, step, who) => ({ personId: null, loc: null, patch: null, ...o, stepOrder: step, approverPersonId: who });
const routing = [
  rule({}, 1, 'off'),
  rule({ loc: '0003708' }, 1, 'gm'), rule({ loc: '0003708' }, 2, 'sup'),
  rule({ personId: 'gm' }, 1, 'sup'), rule({ personId: 'gm' }, 2, 'dir'),
  rule({ personId: 'tech' }, 1, 'dir'), rule({ personId: 'tech' }, 2, 'own'),
  rule({ personId: 'adm' }, 1, 'own'), rule({ personId: 'off' }, 1, 'own'), rule({ personId: 'sup' }, 1, 'dir'),
];
const names = g => g.people.map(p => p.name);

describe('approvalFlowReport', () => {
  const r = approvalFlowReport({ profiles, routing, superAdminIds: ['boss'] });
  it('lists everyone once, by group, without owners, test logins or closed accounts', () => {
    expect(r.groups.map(g => g.label)).toEqual(['Director of Operations', 'Area Supervisors', 'Office Staff', 'IT / Tech', 'General Managers', expect.stringMatching(/^3708 /), expect.stringMatching(/^5183 /)]);
    expect(r.peopleCount).toBe(9);
    expect(JSON.stringify(r.groups.map(names))).not.toMatch(/Olive|Test Login|Gone/);
  });
  it('admins sit with the office staff; the Director, admins and super admins are the ones that can be left out', () => {
    expect(names(r.groups[2])).toEqual(['Ada Admin', 'Bea Boss', 'Otto Office']);
    expect(r.groups.flatMap(g => g.people).filter(p => p.canLeaveOut).map(p => p.name)).toEqual(['Dirk Director', 'Ada Admin', 'Bea Boss']);
  });
  it('shows approvers in the order a real request goes, owners and the Director included as approvers', () => {
    const by = Object.fromEntries(r.groups.flatMap(g => g.people).map(p => [p.name, p]));
    expect(by['Cam Crew'].approvers).toEqual(['Gus Manager', 'Sue Super']);
    expect(by['Gus Manager'].approvers).toEqual(['Sue Super', 'Dirk Director']);
    expect(by['Tia Tech'].approvers).toEqual(['Dirk Director', 'Olive Owner']);
  });
  it('points out who has only the default approver, and who has none', () => {
    expect(r.groups.flatMap(g => g.people).filter(p => p.fallback).map(p => p.name)).toEqual(['Dirk Director', 'Bea Boss', 'Fay Far']);
    const none = approvalFlowReport({ profiles, routing: routing.filter(x => x.personId || x.loc), superAdminIds: ['boss'] });
    expect(none.noApprover).toBe(3);
  });
  it('a store scope keeps that store; the office comes along only when it is in the scope', () => {
    const at = locs => approvalFlowReport({ profiles, routing, superAdminIds: ['boss'], scopeLocs: locs }).groups.flatMap(names).sort();
    expect(at(['5183'])).toEqual(['Dirk Director', 'Fay Far', 'Sue Super']);
    expect(at(['5183', '99999'])).toEqual(['Ada Admin', 'Bea Boss', 'Dirk Director', 'Fay Far', 'Otto Office', 'Sue Super', 'Tia Tech']);
    expect(approvalFlowReport({ profiles, routing, scopePersonId: 'crew' }).peopleCount).toBe(1);
  });
  it('the file has one row per person', () => {
    const { headers, rows } = approvalFlowExportRows(r.groups);
    expect(headers).toEqual(['Group', 'Name', 'Store', '1st approver', '2nd approver', '3rd approver']);
    expect(rows).toHaveLength(9);
    expect(rows.find(x => x[1] === 'Cam Crew').slice(3)).toEqual(['Gus Manager', 'Sue Super', '']);
  });
});

describe('Reports > Approval Flow on screen', () => {
  let container, root;
  beforeEach(() => { exportReportCSV.mockClear(); printReportHTML.mockClear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
  const button = t => [...container.querySelectorAll('button')].find(b => b.textContent.trim() === t);
  async function open(props = {}) {
    const { AdminReportsTab } = await import('../views/time-off.js');
    await import('../views/time-off-approval-flow.js');
    await act(async () => { root.render(React.createElement(AdminReportsTab, { balances: [], policies: {}, roster: [], me: { id: 'adm', role: 'admin' }, requests: [], profiles, routing, admins: [{ personId: 'boss', superAdmin: true }, { personId: 'sup', superAdmin: false }], ...props })); });
    const tab = button('Approval Flow');
    if (tab) { await act(async () => { tab.click(); }); await act(async () => { await new Promise(r => setTimeout(r, 0)); }); }
    return tab;
  }
  it('an admin opens it, sees the groups, searches by approver, and exports what is showing', async () => {
    await open();
    expect(container.querySelector('[data-flow-person="tech"]').textContent).toMatch(/Tia Tech.*1\. Dirk Director.*2\. Olive Owner/);
    expect(container.querySelector('[data-flow-status]').textContent).toMatch(/^Everyone has an approver\. 3 use the default/);
    const box = container.querySelector('input[aria-label="Search a person or an approver"]');
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, 'olive'); box.dispatchEvent(new Event('input', { bubbles: true })); });
    expect([...container.querySelectorAll('[data-flow-person]')].map(e => e.dataset.flowPerson)).toEqual(['adm', 'off', 'tech']);
    await act(async () => { button('Export CSV').click(); });
    expect(exportReportCSV.mock.calls[0][0].rows.map(x => x[1])).toEqual(['Ada Admin', 'Otto Office', 'Tia Tech']);
  });
  it('the leave-out box names who it covers, changes the file and the print, and leaves the screen alone', async () => {
    await open();
    const label = container.querySelector('[data-flow-leave-out]');
    expect(label.textContent).toBe('Leave Dirk Director, Ada Admin, and Bea Boss out when I print or export');
    await act(async () => { label.querySelector('input').click(); });
    await act(async () => { button('Export CSV').click(); button('Print').click(); });
    for (const call of [exportReportCSV.mock.calls[0][0], printReportHTML.mock.calls[0][0]]) {
      expect(call.rows).toHaveLength(6);
      expect(call.rows.map(x => x[1]).join()).not.toMatch(/Dirk|Ada|Bea/);
    }
    expect(container.querySelectorAll('[data-flow-person]')).toHaveLength(9);
  });
  it('view-only owners do not get the tab', async () => {
    expect(await open({ viewOnly: true })).toBeUndefined();
  });
});
