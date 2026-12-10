// @vitest-environment happy-dom
// @ts-nocheck
// Owner-reported live bug (2026-12-10): the At-A-Glance "FOB & Food Cost" tile showed FOB %
// 580.85%, Base Food % 3353.83%, and every FOB component inflated ~80-150x. Root cause, measured
// live against production qsr_fob (not guessed): a pull regression left prod_sales_amt null on
// the newest snapshot for 27 of 28 real stores (confirmed via a live service-role read), while
// the dollar-cost fields kept populating and growing normally. at-a-glance.js's fobByMonth picked
// "latest row per store" with no regard for whether that row had a usable sales figure, so
// fobAgg() below it summed real cost dollars for stores whose sales had gone null right alongside
// a sales denominator built almost entirely from the one store whose feed hadn't broken -- a
// numerator/denominator mismatch, not a genuine >100% food cost.
//
// Renders the real AtAGlance -> FOB tile call site (not the extracted logic in isolation), per
// this repo's "verification must touch the call site" rule -- this exact bug could have existed
// even with a mathematically-correct helper function if the component never called it right.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const today = new Date(2026, 11, 10, 12); // Dec 10 2026
const h = React.createElement;

const { AtAGlance } = await import('../views/at-a-glance.js');

const NOOP = () => {};
const STORES = [{ loc: '3708' }, { loc: '5183' }, { loc: '5985' }];
const baseProps = {
  stores: STORES,
  settings: { weekStartDay: 3 },
  userEvents: [],
  lockedProjections: {},
  dateRange: { s: new Date(2026, 11, 4), e: new Date(2026, 11, 10), label: 'MTD' },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
};

// Mirrors the real shape confirmed live: each store's early-November rows carry a real,
// identical cached snapshot; one real refresh lands mid-month; then the newest rows (11/29,
// 11/30) have null prodSalesAmt for all but one store while $ cost fields keep growing.
function buildFobRows() {
  const rows = [];
  const emit = (loc, date, sales, mult) => rows.push({
    loc, date, prodSalesAmt: sales,
    rawWasteAmt: 300 * mult, compWasteAmt: 200 * mult, condimentsAmt: 500 * mult,
    empMgrMealsAmt: 150 * mult, statVarianceAmt: 250 * mult, unexplainedAmt: -20 * mult,
    totalBaseFood: 38000 * mult,
  });
  for (const loc of ['3708', '5183', '5985']) {
    emit(loc, '2026-11-17', 170000, 1); // last known-good snapshot, real sales
  }
  // Only store 3708 keeps reporting real sales past 11/17; 5183 and 5985 go null —
  // reproducing the real "27 of 28 stores null" ratio (most, not all, broken).
  emit('3708', '2026-11-30', 180000, 1.3);
  emit('5183', '2026-11-30', null, 1.6);
  emit('5985', '2026-11-30', null, 1.6);
  return rows;
}

describe('AtAGlance FOB tile — null prod_sales_amt on the newest snapshot (2026-12-10 live bug)', () => {
  let container, root;
  beforeEach(() => {
    vi.setSystemTime(today);
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); });

  const render = async (ds) => {
    await act(async () => { root.render(h(AtAGlance, { ...baseProps, ds })); await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  };

  const coreRows = STORES.map(s => ({ loc: s.loc, date: new Date(2026, 11, 10) }));

  it('never renders a >100% FOB % or Base Food % when most stores’ newest snapshot has null sales', async () => {
    const ds = { loaded: true, qsrActSummaryRows: coreRows, qsrFobRows: buildFobRows() };
    await render(ds);
    expect(container.textContent).toContain('FOB & Food Cost');
    // Would have rendered as hundreds of a percent before the fix (numerator from all 3 stores'
    // latest $ costs, denominator from only store 3708's sales). A real food-cost ratio is a low
    // double-digit percent at most.
    const pctTexts = [...container.querySelectorAll('div')]
      .map(el => el.textContent)
      .filter(t => /^\d+\.\d\d%$/.test(t || ''));
    expect(pctTexts.length).toBeGreaterThan(0);
    for (const t of pctTexts) {
      const v = parseFloat(t);
      expect(v, `rendered FOB-tile percent "${t}" must be sane, not a numerator/denominator mismatch`).toBeLessThan(100);
    }
  });

  it('falls back to each store’s last snapshot that DOES carry real sales, keeping cost $ and sales $ from the same date', async () => {
    const ds = { loaded: true, qsrActSummaryRows: coreRows, qsrFobRows: buildFobRows() };
    await render(ds);
    // 3708's own 11/30 row carries a real (non-null) sales figure, so its latest-valid row IS
    // 11/30 (mult 1.3); 5183/5985 went null on 11/30, so their latest-valid row falls back to
    // 11/17 (mult 1) -- per-store fallback, not a single district-wide date.
    // fob$ at mult 1 = 300+200+500+150+250-20 = 1380.
    // 3708: 1380*1.3=1794 / 180000 sales. 5183 & 5985: 1380 / 170000 sales each.
    const totalFob = 1380 * 1.3 + 1380 + 1380;
    const totalSales = 180000 + 170000 + 170000;
    const expectedFobPct = (totalFob / totalSales) * 100;
    expect(container.textContent).toContain(expectedFobPct.toFixed(2) + '%');
  });
});
