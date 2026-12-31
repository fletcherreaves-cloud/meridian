// @ts-nocheck
// Owner's EOM tracking sheet vs the EOM Count screen: finished stores read 83-93% because items no longer on the store's
// On Hand report were still counted as owed.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClassChips } from '../views/eom-dashboard.js';
import { computeCountProgress, diagnoseIncompleteCount, computeMissedCountItems, droppedOffReport } from '../engine/eom-inventory.js';

const NEW = '2026-12-31T13:27:00Z', OLD = '2026-12-30T13:55:00Z';
const d = s => new Date(s + 'T00:00:00');
const it_ = (wrin, cls, counted, o = {}) => ({ loc: '32525', wrin, cls, descr: 'Item ' + wrin, totalUnits: 5, onHandAmt: 50, lastCounted: counted ? d(counted) : null, updatedAt: NEW, active: null, ...o });
const done = (n, cls = 'Food') => Array.from({ length: n }, (_, i) => it_(cls + i, cls, '2026-12-30'));
const P = { period: '2026-12', asOf: d('2026-12-30') };

describe('count progress only owes what is on the store\'s newest On Hand report', () => {
  it('items off the newest report no longer hold a finished store below 100%', () => {
    const rows = [...done(20), it_('cake', 'Food', '2026-11-29', { updatedAt: OLD }), it_('lemonade', 'Food', '2026-11-29', { updatedAt: OLD })];
    const p = computeCountProgress(rows, P);
    expect(p.byClass.food).toMatchObject({ total: 20, counted: 20, pct: 1, done: true });
    expect(p.earlyPctCounted).toBe(1);
  });
  it('an item still on the report and not counted is still owed', () => {
    const p = computeCountProgress([...done(19), it_('pie', 'Food', null)], P);
    expect(p.byClass.food).toMatchObject({ total: 20, counted: 19 });
  });
  it('a deactivated, uncounted item is not owed; a counted one still counts', () => {
    const p = computeCountProgress([...done(4), it_('straw', 'Food', '2026-12-17', { descr: 'STRAW (Deactivated)' }), it_('mop', 'Food', '2026-12-30', { descr: 'MOP (Obsolete)' })], P);
    expect(p.byClass.food).toMatchObject({ total: 5, counted: 5 });
  });
  it('a one-class export does not make the other classes look dropped', () => {
    const rows = [...done(6), ...done(6, 'Paper').map(r => ({ ...r, updatedAt: OLD })), it_('cup', 'Paper', '2026-12-12', { updatedAt: OLD })];
    expect(computeCountProgress(rows, P).byClass.paper).toMatchObject({ total: 7, counted: 6 });
  });
  it('a small class that lost most of its rows on a full report still drops them', () => {
    const rows = [...done(20), ...done(3, 'Non-Product'), ...Array.from({ length: 6 }, (_, i) => it_('toy' + i, 'Non-Product', null, { updatedAt: OLD }))];
    expect(computeCountProgress(rows, P).byClass.nonproduct).toMatchObject({ total: 3, counted: 3 });
  });
  it('a partial export of a class drops nothing', () => {
    const rows = [it_('a', 'Food', '2026-12-30'), ...done(5).map(r => ({ ...r, lastCounted: null, updatedAt: OLD }))];
    expect(computeCountProgress(rows, P).byClass.food).toMatchObject({ total: 6, counted: 1 });
  });
  it('rows with no stamp are treated as on the report', () => {
    const isOff = droppedOffReport([it_('a', 'Food', null, { updatedAt: null }), it_('b', 'Food', null)]);
    expect(isOff({ cls: 'Food', updatedAt: null })).toBe(false);
  });
  it('the leftover list and the Missing Items report agree with the bar', () => {
    const rows = [...done(20), it_('cake', 'Food', '2026-12-10', { updatedAt: OLD }), it_('pie', 'Food', null)];
    const diag = diagnoseIncompleteCount(rows, P);
    expect(diag.uncounted.filter(u => u.state !== 'stale').map(u => u.wrin)).toEqual(['pie']);
    expect(computeMissedCountItems(rows, { period: '2026-12' }).items.map(i => i.wrin)).toEqual(['pie']);
  });
  it('the number on the class chip and its hover list match the bar', () => {
    const rows = [...done(20), it_('cake', 'Food', '2026-12-10', { updatedAt: OLD }), it_('straw', 'Food', '2026-12-10', { descr: 'STRAW (Deactivated)' }), it_('pie', 'Food', null)];
    const byClass = computeCountProgress(rows, P).byClass;
    const uncounted = Object.fromEntries(diagnoseIncompleteCount(rows, P).byClass.map(b => [b.cls, b.items]));
    expect(uncounted.food).toHaveLength(3);   // all three stay in the diagnosis
    const html = renderToStaticMarkup(React.createElement(ClassChips, { byClass, uncounted, npDueToday: true }));
    expect(byClass.food.total - byClass.food.counted).toBe(1);
    expect(html).toContain(' ·1'); expect(html).toContain('Item pie'); expect(html).not.toContain('Item cake'); expect(html).not.toContain('STRAW');
  });
  it('a store closed before the month started gets no row from an old food cost snapshot', () => {
    const src = readFileSync(new URL('../views/eom-dashboard.js', import.meta.url), 'utf8');
    expect(src).toMatch(/if \(!fob\[uk\] && isStoreActive\(uk, `\$\{period\}-01`\)\) fob\[uk\]/);
  });
  it('the scheduled snapshot passes the stamp through', () => {
    const src = readFileSync(new URL('../../scripts/eom-snapshot-pull.mjs', import.meta.url), 'utf8');
    expect(src.match(/updatedAt: o\.updated_at/g)).toHaveLength(2);
  });
});
