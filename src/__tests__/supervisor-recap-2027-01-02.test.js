// @ts-nocheck
// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { buildSupervisorRecaps, draftMark } from '../engine/supervisor-recap.js';
import { SupervisorRecapModal, recapKey } from '../views/supervisor-recap-view.js';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const item = o => ({ fam: '00006', wrins: ['00006-001'], wrin: '00006-001', name: 'quarter patties', cls: 'food', known: 3, past: [0, 0, 0], usual: 0, last: 0, units: o.now, kind: 'ask', pattern: 'new', noWaste: false, ...o });
const store = (loc, sup, o = {}) => ({ loc, sup, state: 'OK', pct: 0.04, tgt: 0.045, prevPct: 0.04, c: { sales: 300000, comp: 600, raw: 1200, cond: 4500, emp: 900 }, pc0: { sales: 300000, cond: 4500 }, left: [], toys: 0, tooEarly: false, caseSz: { '00006-001': 100 }, transfers: [], ...o, screen: { ask: o.ask || [], unsure: o.unsure || [], items: o.ask || o.unsure || [] } });
const one = (stores, o) => buildSupervisorRecaps(stores, { period: '2026-12', from: 'Pat', ...o });

describe('what a recap note says', () => {
  it('opens with the result, then three things at most, each with a done-when', () => {
    const ask = ['a', 'b', 'c', 'd', 'e'].map((k, n) => item({ fam: k, wrin: k, wrins: [k], name: ['fries', 'ice cream mix', 'tea sweetener', '12 oz hot cups', 'orange juice'][n], now: -500 + n * 50 }));
    const [r] = one([store('6972', 'Sam Lee', { ask, pct: 0.05 }), store('5183', 'Sam Lee')]);
    expect(r.subject).toBe('December food cost recap, Sam');
    expect(r.body).toMatch(/^Hi Sam,\n\nDecember is in\. 1 of your 2 stores met target\./);
    expect(r.body).toContain('ADA: 5.00%, target 4.50% (0.50 over target)\n$1,500 over for the month.');
    expect(r.body).toContain('3. ');
    expect(r.body).not.toContain('4. ');
    expect(r.body.match(/Done when:/g)).toHaveLength(3);
    expect(r.body).toContain('Nothing out of the ordinary to check.');
    expect(r.body).toMatch(/Thank you,\nPat$/);
  });
  it('joins items with the same thing to do, and says cases before dollars', () => {
    const [r] = one([store('6972', 'Sam Lee', { caseSz: { a: 10, b: 10 }, ask: [item({ fam: 'a', wrin: 'a', wrins: ['a'], name: 'McNuggets', now: -700, units: -95, usual: -350 }), item({ fam: 'b', wrin: 'b', wrins: ['b'], name: 'quarter patties', now: -300, units: -40 })] })]);
    expect(r.body).toContain('1. McNuggets short 9 and a half cases ($700). About double the usual. Quarter patties short 4 cases ($300). Usually close to right. Check that dropped and expired product is being written down.');
    expect(r.body).not.toContain('\n2. ');
  });
  it('calls a swing back from last month a correction, and an unmatched swing a recount', () => {
    const [r] = one([store('6972', 'Sam Lee', { ask: [item({ now: -500, last: 480, pattern: 'recount', usual: 100 })] }), store('5183', 'Sam Lee', { ask: [item({ now: 300, last: -900, pattern: 'recount', usual: -300 })] })]);
    expect(r.body).toContain('This looks like a correction, not a loss. November was $480 over');
    expect(r.body).toContain('The two months do not fit together.');
  });
  it('joins two stores on a transfer that looks like it never moved, in both directions', () => {
    const t = (dir, other) => [{ wrin: '00006-001', dir, counterpartyNsn: other, dt: '2026-12-06', units: 1200 }];
    const r = one([store('11657', 'Ana Ortiz', { ask: [item({ now: -1000, units: -1370 })], transfers: t('In', '0024471') }), store('24471', 'Sam Lee', { ask: [item({ now: 850, units: 1170 })], transfers: t('Out', '0011657') })]);
    expect(r[0].body).toContain('A transfer in from Ardmore-Cooper on December 6 was 12 cases, and Ardmore-Cooper is over by');
    expect(r[1].body).toContain('A transfer out to Purcell on December 6 was 12 cases, and Purcell is short by');
  });
  it('asks about a neighbor only when one store matches and no transfer is on file', () => {
    const a = store('11657', 'Ana', { ask: [item({ now: -1000, units: -1300 })] }), b = store('24471', 'Sam', { ask: [item({ now: 950, units: 1200 })] }), c = store('5985', 'Kim', { ask: [item({ now: 960, units: 1250 })] });
    expect(one([a, b])[0].body).toContain('no transfer between you is on file. Did some go to Ardmore-Cooper?');
    expect(one([a, b, c])[0].body).not.toContain('no transfer between you');
  });
  it('says what is left to count, never lists toys by dollars, and says so when most of the count is early', () => {
    const [r] = one([store('6972', 'Sam Lee', { toys: 10 }), store('5183', 'Sam Lee', { left: [{ descr: 'COOKIE TOTE', wrin: '1' }] }), store('5985', 'Sam Lee', { tooEarly: true, left: Array(150).fill({ descr: 'X', wrin: '2' }) })]);
    expect(r.body).toContain('10 toys and cartons were not counted. Count them now so January starts right.');
    expect(r.body).toMatch(/Done when: there is a number\./);
    expect(r.body).toContain('Most of the count (150 items) is not from month-end.');
  });
  it('a store with no past months says it is too soon to know what is usual', () => {
    const [r] = one([store('44689', 'Sam Lee', { unsure: [item({ now: -772, units: -500, known: 1, usual: null, kind: 'unsure', newHere: true })] })]);
    expect(r.body).toContain('Quarter patties short 5 cases ($772). It is too soon to know what is usual here.');
  });
  it('skips what is about the same as always, and never mentions cash or a dash', () => {
    const [r] = one([store('6972', 'Sam Lee', { ask: [item({ now: -105, usual: -90 })] })]);
    expect(r.body).toContain('Nothing out of the ordinary to check.');
    expect(r.body).not.toMatch(/cash|—|critical/i);
  });
});

describe('the recap popup', () => {
  const recaps = [{ sup: 'Sam Lee', subject: 'S1', body: 'Draft one', stores: ['6972'] }, { sup: 'Ana Ortiz', subject: 'S2', body: 'Draft two', stores: ['5183'] }];
  let host, root; const byText = t => [...document.querySelectorAll('button')].find(b => b.textContent.startsWith(t));
  const type = async v => { const t = document.querySelector('textarea'); await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, v); t.dispatchEvent(new Event('input', { bubbles: true })); }); };
  const show = async p => { await act(async () => { root.render(React.createElement(SupervisorRecapModal, { recaps, status: 'ready', label: 'December 2026', period: '2026-12', onClose() {}, onPrint() {}, ...p })); }); };
  beforeEach(() => { if (root) act(() => root.unmount()); document.body.innerHTML = ''; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });

  it('shows a draft per supervisor and says nothing is sent', async () => {
    await show({ load: async () => ({}), save: async () => true });
    expect(document.querySelector('textarea').value).toBe('Draft one');
    await act(async () => byText('Ana Ortiz').click());
    expect(document.querySelector('textarea').value).toBe('Draft two');
    expect(document.body.textContent).toContain('Nothing is sent from here');
  });
  it('saves only the note that changed, and saves it on closing even if typing just stopped', async () => {
    const save = vi.fn(async () => true); await show({ load: async () => ({}), save });
    await type('My words'); expect(save).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    expect(save.mock.calls).toEqual([[recapKey('2026-12', 'Sam Lee'), { body: 'My words', mark: draftMark('Draft one') }]]);
  });
  it('says so when a save fails, and keeps the words', async () => {
    await show({ load: async () => ({}), save: async () => false });
    await type('My words'); await act(async () => { await new Promise(r => setTimeout(r, 900)); });
    expect(document.body.textContent).toContain('Not saved.'); expect(document.querySelector('textarea').value).toBe('My words');
  });
  it('brings back saved changes and says when the numbers have moved since', async () => {
    await show({ load: async () => ({ [recapKey('2026-12', 'Sam Lee')]: { body: 'Kept', mark: 'old' } }), save: async () => true });
    expect(document.querySelector('textarea').value).toBe('Kept');
    expect(document.body.textContent).toContain('The numbers have changed since you edited this note.');
  });
});

describe('where it is wired', () => {
  const src = fs.readFileSync(process.cwd() + '/src/views/eom-dashboard.js', 'utf8'), view = fs.readFileSync(process.cwd() + '/src/views/supervisor-recap-view.js', 'utf8') + fs.readFileSync(process.cwd() + '/src/engine/supervisor-recap.js', 'utf8');
  it('has a button on the page itself for the owner, not only a menu choice', () => {
    const src = fs.readFileSync(process.cwd() + '/src/views/eom-dashboard.js', 'utf8');
    expect(src).toMatch(/ownerPreview && !mystoreMode && div\([\s\S]{0,500}setRecapOpen\(true\)[\s\S]{0,500}'Supervisor recap notes'\)/);
  });
  it('the store table scrolls in its own box, so a phone page does not slide side to side', () => {
    const src = fs.readFileSync(process.cwd() + '/src/views/eom-dashboard.js', 'utf8');
    expect(src).toMatch(/overflowX: 'auto' \} \}, h\('table', \{ style: \{ width: '100%', minWidth: '900px'[^}]*\} \},\s*h\('thead'[\s\S]{0,160}\['Store'\], \['Count progress'\]/);
  });
  it('only the owner can open it, and it has no way to send', () => {
    expect(src).toMatch(/ownerPreview \? \[\{ label: 'Supervisor recap notes \(only you\)'/);
    expect(src).toMatch(/ownerPreview && recapOpen && h\(SupervisorRecapModal/);
    expect(view).not.toMatch(/functions\.invoke|send-push|sendDigest|mailto:|fetch\(/);
  });
});
