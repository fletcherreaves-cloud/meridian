// @vitest-environment happy-dom
// @ts-nocheck
// Review item D4 (2026-12-15): CuratedHomePanel must hand ITS `role` to computeMorningBrief, otherwise the
// area-supervisor-and-up-only "Sales and guest count moving apart" flag (formerly "Theft Signal") reaches the
// GM's own Home screen. Drives the real panel; spies on the real engine call (pass-through, not a stub).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const calls = [];
vi.mock('../features/morning-brief.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, computeMorningBrief: (...a) => { const out = actual.computeMorningBrief(...a); calls.push({ args: a, out }); return out; } };
});
const { CuratedHomePanel } = await import('../views/curated-home.js');
const { STORE_NAMES } = await import('../constants.js');

function divergingDs() {
  const loc = Object.keys(STORE_NAMES)[0];
  const laborRows = [];
  for (let i = 2; i <= 41; i++) { const d = new Date('2026-12-15T12:00:00'); d.setDate(d.getDate() - i); laborRows.push({ loc, date: d, sales: 5000, gc: 250, projSales: 5000, actualGC: 250 }); }
  laborRows.push({ loc, date: new Date('2026-12-14T12:00:00'), sales: 3800, projSales: 5000, gc: 260, actualGC: 260 });
  return { loaded: true, laborRows };
}

describe('CuratedHomePanel passes the viewer role to computeMorningBrief', () => {
  let root, container;
  beforeEach(() => { calls.length = 0; vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-15T15:00:00')); });
  afterEach(() => { try { act(() => root.unmount()); } catch {} container?.remove(); vi.useRealTimers(); });
  const mountAs = (role) => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    act(() => { root.render(React.createElement(CuratedHomePanel, { ds: divergingDs(), settings: {}, role, darRows: [], onNav() {}, userName: 'T', dataReady: true })); });
  };
  const divergeFlags = () => calls.flatMap(c => c.out.stores.flatMap(s => s.flags)).filter(f => f.id === 'GC_SALES_DIVERGE');

  it('role gm: the 6th argument is "gm" and the diverging store carries NO such flag', () => {
    mountAs('gm');
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(c => c.args[5] === 'gm')).toBe(true);
    expect(divergeFlags()).toEqual([]);
  });
  it('role om: the 6th argument is "om" and the same store DOES carry the flag (so the GM result above is not vacuous)', () => {
    mountAs('om');
    expect(calls.every(c => c.args[5] === 'om')).toBe(true);
    expect(divergeFlags().length).toBeGreaterThan(0);
  });
});
