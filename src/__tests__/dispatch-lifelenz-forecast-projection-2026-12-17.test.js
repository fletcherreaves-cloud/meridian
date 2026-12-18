// @vitest-environment happy-dom
// @ts-nocheck
// QSRSoft re-wire follow-up (2026-12-17, owner decision): QSRSoft's projection (proj_sales_dollars / proj_total_transactions)
// stopped 2026-11-17 with the retired DAR pull. LifeLenz's schedule forecast (fcst_sales / fcst_tcs) is now the source for
// the projSales / projGC chains when QSRSoft has no value for the day, and the Projection Workspace baseline column reads
// the same chain and is labelled "LifeLenz Forecast". Synthetic numbers only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { metricDaily, metricSeries } from '../engine/metric-source.js';

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, supabase: null };
});
import { ProjectionWorkflow } from '../features/projections.js';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const day = (n) => new Date(2026, 11, n);

describe('projSales / projGC chains', () => {
  const sched = [{ loc: '3708', date: day(5), fcstSales: 12000, fcstTCs: 1000 }];
  it('fall to the LifeLenz forecast when QSRSoft has no projection for the day', () => {
    expect(metricDaily({ schedRows: sched }, '3708', day(5), 'projSales')).toBe(12000);
    expect(metricDaily({ schedRows: sched }, '3708', day(5), 'projGC')).toBe(1000);
  });
  it('a real QSRSoft projection still wins the day', () => {
    const ds = { schedRows: sched, qsrActSummaryRows: [{ loc: '3708', date: day(5), projSales: 11000, projGC: 950 }] };
    expect(metricDaily(ds, '3708', day(5), 'projSales')).toBe(11000);
    expect(metricDaily(ds, '3708', day(5), 'projGC')).toBe(950);
  });
  it('a zero / missing forecast is not a value (mode pos)', () => {
    expect(metricSeries({ schedRows: [{ loc: '3708', date: day(6), fcstSales: 0, fcstTCs: null }] }, '3708', { s: '2026-12-01', e: '2026-12-31' }, 'projSales')).toEqual({});
  });
});

describe('Projection Workspace baseline column', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  it('shows the LifeLenz forecast sum for the period, labelled as such', async () => {
    // The default period is the Wed-Tue work week containing today; give every day of a wide span a forecast.
    const sched = [];
    for (let i = -20; i <= 20; i++) { const d = new Date(); d.setDate(d.getDate() + i); sched.push({ loc: '3708', date: new Date(d.getFullYear(), d.getMonth(), d.getDate()), fcstSales: 1000, fcstTCs: 100 }); }
    await act(async () => {
      root.render(React.createElement(ProjectionWorkflow, {
        stores: [{ loc: '3708', name: 'Ardmore-Broadway' }], ds: { loaded: true, schedRows: sched }, settings: { operators: {}, supervisorGroups: {} },
        userEvents: [], lockedProjections: [], onSaveLocked: () => {},
      }));
      for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 50));
    });
    const txt = container.textContent;
    expect(txt).toContain('LifeLenz Forecast');
    expect(txt).not.toContain('QSRSoft Proj');
    expect(txt).toContain('$7,000');           // 7 days x $1,000
  });
});
