// @ts-nocheck
// Calloway dispatch (2026-12-10) — graduated hand-off for the New Store Launch Plan
// short-circuit in forecastDay() (src/engine/forecast.js).
//
// Background: dispatch-new-store-launch-plan-forecast-2026-11-09.test.js covers the ORIGINAL
// short-circuit, which exited the moment `_locLaborRows.length` went from 0 to 1 — i.e. the
// instant 44689/Lindsay (opened 2026-11-16) got its first real trailing row, every subsequent
// forecast fell straight through to the normal model dispatch. For an unassigned new store that
// lands on getModelAssignment's own `dow` fallback, whose lyRaw comes from fetchRampSales's crude
// "65% of district DOW average" placeholder — and forecastSimple (the house's actual Simple-wins
// trailing model) itself refuses to run under 14 real trailing days, so the store got neither a
// real ramp forecast nor a real Simple one for its first ~3 weeks of real trading.
//
// This file tests the fix: the launch-plan branch now stays active (blending toward the real
// Simple trailing forecast) through a real graduation window (LAUNCH_GRADUATION_DAYS=21, matching
// Simple's own heaviest-weighted T3W window), keyed off storeAgeDays (real calendar days since
// the store's own first real sale) rather than a raw row count.
import { describe, it, expect } from 'vitest';
import { forecastDay } from '../engine/forecast.js';
import { isHoliday } from '../utils/holidays.js';

const NEW_LOC = '44689';

function dKey(d) {
  return (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);
}
// A forward target skips holidays (2026-12-22: two days out was Dec 24, a partial-closure
// holiday, so forecastDay applied the holiday adjustment and the exact-arithmetic assertions
// below failed on every run that week). Past dates (negative offsets) are left as they are.
function futureDate(daysAhead) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(12, 0, 0, 0);
  while (daysAhead > 0 && isHoliday(d)) d.setDate(d.getDate() + 1);
  return d;
}

// A store with exactly `ageDays` real, constant-$10,000 trailing daily sales rows, ending
// yesterday, plus a launch-plan entry for the forecast target date. Constant sales means
// forecastSimple's robust mean + DOW-shape multiplier both resolve to exactly 1x (no outliers,
// no DOW skew), so its own forecast is exactly $10,000 — making the blended arithmetic exact
// and assertable, not just bounded.
function buildAgingStoreDs(ageDays, launchPlanByLoc) {
  const laborRows = [];
  for (let i = ageDays; i >= 1; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    d.setHours(12, 0, 0, 0);
    laborRows.push({ loc: NEW_LOC, date: d, sales: 10000, gc: 1000, laborPct: 0.28 });
  }
  const laborIdx = {};
  for (const r of laborRows) {
    const k = r.loc + '_' + dKey(r.date);
    (laborIdx[k] || (laborIdx[k] = [])).push(r);
  }
  return {
    laborRows, laborIdx, laborByLoc: { [NEW_LOC]: laborRows },
    opsRows: [], ctrlRows: [], weatherRows: [],
    darRows: [], pmixData: {}, records: {},
    targets: {}, lastActual: ageDays ? { [NEW_LOC]: laborRows[laborRows.length - 1].date } : {},
    loaded: true,
    storeIds: [NEW_LOC],
    launchPlanByLoc,
  };
}

const BASE_SETTINGS = {
  mode: 'Forecast',
  trendWeights: { t2: 0.5, t4: 0.3, t6: 0.2 },
  dialedInEnabled: false,
  dialedIn: {},
  dialedInSkipped: [],
  _userEvents: {},
};

describe('forecastDay — launch-plan graduated hand-off (not a binary cutover)', () => {
  it('under 14 real trailing days: forecastSimple itself refuses, so this stays pure ramp (no blend)', () => {
    const target = futureDate(2);
    const ds = buildAgingStoreDs(10, {
      [NEW_LOC]: { [dKey(target)]: { effective: 7000, projectedSales: 7000, overrideSales: null, source: 'ramp' } },
    });
    const r = forecastDay(NEW_LOC, target, ds, BASE_SETTINGS);
    expect(r.modelUsed).toBe('launch-plan');
    expect(r.forecast).toBe(7000);
  });

  it('14-20 real trailing days: blends ramp and the real Simple forecast, weighted by ramp progress', () => {
    const target = futureDate(2);
    const ageDays = 18;
    const ds = buildAgingStoreDs(ageDays, {
      [NEW_LOC]: { [dKey(target)]: { effective: 7000, projectedSales: 7000, overrideSales: null, source: 'ramp' } },
    });
    const r = forecastDay(NEW_LOC, target, ds, BASE_SETTINGS);
    expect(r.modelUsed).toBe('launch-plan-blend');
    // Simple (constant $10,000/day history) resolves to exactly $10,000; rampWeight =
    // 1 - ageDays/21 = 1 - 18/21 = 3/21. Blend = 7000*(3/21) + 10000*(18/21) = 9571.43 -> 9571.
    const rampWeight = 1 - ageDays / 21;
    const expected = Math.round(7000 * rampWeight + 10000 * (1 - rampWeight));
    expect(r.forecast).toBe(expected);
    expect(r.forecast).toBeGreaterThan(7000);
    expect(r.forecast).toBeLessThan(10000);
  });

  it('>=21 real trailing days: fully graduated — falls through to the normal model dispatch even though a plan row still exists for this date', () => {
    const target = futureDate(2);
    const ageDays = 25;
    const ds = buildAgingStoreDs(ageDays, {
      // A deliberately absurd ramp value — if this still won, it would prove graduation failed.
      [NEW_LOC]: { [dKey(target)]: { effective: 999999, projectedSales: 999999, overrideSales: null, source: 'ramp' } },
    });
    const r = forecastDay(NEW_LOC, target, ds, BASE_SETTINGS);
    expect(r.modelUsed).not.toBe('launch-plan');
    expect(r.modelUsed).not.toBe('launch-plan-blend');
    expect(r.forecast).not.toBe(999999);
  });

  it('a store with zero real rows at all is completely unaffected by the graduation logic (pure ramp, as before)', () => {
    const target = futureDate(2);
    const ds = buildAgingStoreDs(0, {
      [NEW_LOC]: { [dKey(target)]: { effective: 7418.17, projectedSales: 7418.17, overrideSales: null, source: 'ramp' } },
    });
    const r = forecastDay(NEW_LOC, target, ds, BASE_SETTINGS);
    expect(r.modelUsed).toBe('launch-plan');
    expect(r.forecast).toBe(7418);
  });

  // Owner-flagged live bug, 2026-12-15 (see memory/finding-launch-plan-graduation-date-aware-
  // 2026-12-15.md): the three cases above all target a date 2 days ahead — i.e. the SAME real
  // calendar position whether you measure "today's real age" or "this target date's distance
  // from today." They never exercised a FAR-future target once the store has graduated, which is
  // exactly the case that collapsed 44689/Lindsay's January 2027 forecast to $16,584 for the
  // month: a real age of 25+ days (fully graduated, per the test above) silently discarded the
  // launch plan's own curve for EVERY date, including ones 2+ months out that the plan still
  // explicitly models, handing a far-future forecast to the live model dispatch with nothing but
  // a few real trailing weeks to extrapolate from.
  it('far-future target (beyond the graduation window from TODAY), fully-graduated store: stays on the launch plan — this is the bug that showed up as $16,584 for all of January', () => {
    const farTarget = futureDate(75); // ~January, if "today" is mid-November-ish — the point is just "far beyond 21 days out"
    const ageDays = 25; // same as the fully-graduated case above
    const ds = buildAgingStoreDs(ageDays, {
      [NEW_LOC]: { [dKey(farTarget)]: { effective: 7418.17, projectedSales: 7418.17, overrideSales: null, source: 'ramp' } },
    });
    const r = forecastDay(NEW_LOC, farTarget, ds, BASE_SETTINGS);
    expect(r.modelUsed).toBe('launch-plan');
    expect(r.forecast).toBe(7418);
  });

  it('near-future target (within the graduation window from TODAY) still graduates exactly as before, even for an older store', () => {
    const nearTarget = futureDate(10); // within LAUNCH_GRADUATION_DAYS of today
    const ageDays = 25;
    const ds = buildAgingStoreDs(ageDays, {
      // Deliberately absurd — if this won, the near-term case would have silently regressed.
      [NEW_LOC]: { [dKey(nearTarget)]: { effective: 999999, projectedSales: 999999, overrideSales: null, source: 'ramp' } },
    });
    const r = forecastDay(NEW_LOC, nearTarget, ds, BASE_SETTINGS);
    expect(r.modelUsed).not.toBe('launch-plan');
    expect(r.modelUsed).not.toBe('launch-plan-blend');
    expect(r.forecast).not.toBe(999999);
  });

  it('a target date in the past (a real actual exists) is unaffected by the date-aware check — same as before', () => {
    const pastTarget = futureDate(-5); // 5 days ago, within the real trailing history window
    const ageDays = 25;
    const ds = buildAgingStoreDs(ageDays, {
      [NEW_LOC]: { [dKey(pastTarget)]: { effective: 999999, projectedSales: 999999, overrideSales: null, source: 'ramp' } },
    });
    const r = forecastDay(NEW_LOC, pastTarget, ds, BASE_SETTINGS);
    // Fully graduated (ageDays=25) and the target isn't far in the future, so this still falls
    // through to the normal model dispatch exactly as it did before this fix.
    expect(r.modelUsed).not.toBe('launch-plan');
    expect(r.modelUsed).not.toBe('launch-plan-blend');
    expect(r.forecast).not.toBe(999999);
  });
});
