// @vitest-environment happy-dom
// @ts-nocheck
// Re-wire 2/3 (2026-12-17): At A Glance's Labor Metrics / Controls tiles read every Controls field
// (OT hours, Act vs Need, drawer opens, meals, ...) from ctrlEffective = mergeFresh(ctrlAuto, ctrlRows).
// mergeFresh is WHOLE-ROW: on any day the auto layers (Daily Glimpse / Cash Sheet email, DAR) already
// produced a ctrlAuto row, the ctrlRows row for that day is discarded -- including every field the auto
// row does not carry. Since the QSRSoft Operations Report pull froze (2026-11-17) nothing auto carries OT,
// Act vs Need or drawer opens, yet ctrl_rows (the ops_report email handler) has them every day. Measured
// live 2026-12-17 (service role, Dec 1-16): ctrl_rows holds 1,804.5 OT hours / $36,541 OT dollars on 147
// store-days and EVERY ONE of them sits under a day with a Glimpse/Cash row, so the tile read "0.0h" in green.
// The T-Red fields were already backfilled this way on 2026-12-14; this test pins the rest.
// Drives the REAL AtAGlance panel, so reverting the backfill loop fails it.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AtAGlance } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
const NOOP = () => {};
let container, root;
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); container = root = undefined; });

const LOC = '3708';
const DAYS = [1, 2, 3, 4, 5, 6, 7];
const date = d => new Date(2026, 11, d);
function mount(ds) {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  act(() => root.render(h(AtAGlance, {
    stores: [{ loc: LOC }], closedLocs: [], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
    dateRange: { s: new Date(2026, 11, 1), e: new Date(2026, 11, 7, 23, 59, 59), label: 'Dec' },
    onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP, ds,
  })));
  return container.textContent;
}
const salesRows = DAYS.map(d => ({ loc: LOC, date: date(d), sales: 10000, gc: 900, lySales: 9500 }));
// The emailed Daily Glimpse: auto, covers every day, carries NO OT / Act vs Need / drawer opens.
const glimpse = DAYS.map(d => ({ loc: LOC, date: date(d), laborPct: 0.21, promoPct: 0.01, cashOSPct: 0, cashOS: 0 }));

describe('AtAGlance Controls fields: ctrlRows backfills what the auto layers do not carry', () => {
  it('OT Hours sums the Operations Report email rows on days a Glimpse row also exists (was a false 0.0h)', () => {
    const ctrl = DAYS.map(d => ({ loc: LOC, date: date(d), otHrs: 4, otDollar: 80, actVsNeed: -3, laborPct: 0.2 }));
    const txt = mount({ loaded: true, qsrActSummaryRows: salesRows, glimpseRows: glimpse, ctrlRows: ctrl });
    expect(txt).toContain('28.0h');          // 7 days x 4 OT hours
    expect(txt).not.toMatch(/OT Hours.*?0\.0h/);
  });

  it('auto still wins where it has a value: the Glimpse Promo % is not replaced by the ctrlRows Promo %', () => {
    const ctrl = DAYS.map(d => ({ loc: LOC, date: date(d), otHrs: 4, promoPct: 0.05 }));
    const txt = mount({ loaded: true, qsrActSummaryRows: salesRows, glimpseRows: glimpse, ctrlRows: ctrl });
    expect(txt).toMatch(/Promo\/Disc %1\.00%/);
    expect(txt).not.toContain('5.00%');
  });

  it('a day with NO auto row at all still comes through whole from ctrlRows (nothing invented for it)', () => {
    // Day 3 has no DAR/Glimpse row, so ctrlAuto has no entry for it and ctrlEffective keeps the ctrlRows row.
    const noDay3 = salesRows.filter(r => r.date.getDate() !== 3);
    const ctrl = [{ loc: LOC, date: date(3), otHrs: 9, laborPct: 0.2 }];
    const txt = mount({ loaded: true, qsrActSummaryRows: noDay3, ctrlRows: ctrl });
    expect(txt).toContain('9.0h');
  });
});
