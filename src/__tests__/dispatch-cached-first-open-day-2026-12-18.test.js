// @vitest-environment happy-dom
// @ts-nocheck
// Cached-first Home paints the OPFS-restored ds BEFORE any live fetch.  A snapshot written by a build older than v6.246/#2586 can hold a
// partial OPEN-day qsrActSummaryRows row (LifeLenz fallback tier); Movers anchors on max(date), so it would show the open day as "latest"
// with every store far below last year.  The restore seed must drop open-day summary rows (live loads re-add what is legitimate).
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';

vi.mock('../lib/supabase.js', async (importOriginal) => ({ ...(await importOriginal()), supabase: null }));
const { dropOpenDaySummaryRows } = await import('../app/startup-tiers.js');
const { AtAGlance } = await import('../views/at-a-glance.js');
const { businessDate, dKey } = await import('../utils/date.js');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const day = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d; };
const NOW = new Date();
const snapshot = () => [
  { loc: '3708', date: day(2), sales: 9000 }, { loc: '3708', date: day(1), sales: 9500 },
  { loc: '3708', date: new Date(businessDate(NOW) + 'T00:00:00'), sales: 120 },   // partial open day from an old build
];

describe('cached-first restore never resurrects an open-day summary row', () => {
  it('drops rows dated at or after the current business day, keeps closed days', () => {
    const out = dropOpenDaySummaryRows(snapshot(), NOW);
    expect(out.length).toBe(2);
    expect(out.every(r => dKey(r.date) < businessDate(NOW))).toBe(true);
    expect(dropOpenDaySummaryRows(null)).toEqual([]);
  });
  it('App.js seeds the restored ds through it (call-site wiring)', () => {
    const src = readFileSync(join(__dirname, '../app/App.js'), 'utf8');
    expect(src).toMatch(/qsrActSummaryRows:dropOpenDaySummaryRows\(qsrAct\|\|\[\]\)/);
  });
  it('the real AtAGlance, painted cached from the cleaned seed, never anchors its data on the open day', () => {
    const ds = { loaded: true, qsrActSummaryRows: dropOpenDaySummaryRows(snapshot(), NOW), laborRows: [], ctrlRows: [] };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    const NOOP = () => {};
    act(() => { root.render(React.createElement(AtAGlance, { stores: [{ loc: '3708' }], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {}, dateRange: { s: day(10), e: day(1) },
      onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP, viewAsAltitude: 'district',
      ds, coreReady: false, controlsReady: false, homeReady: false, allStreamsReady: false, cachedAsOf: new Date(Date.now() - 3600e3) })); });
    expect(container.querySelector('[data-aag-cached="sales"]')).toBeTruthy();
    expect(container.textContent).not.toMatch(/\$120\b/);
    act(() => root.unmount()); container.remove();
  });
});
