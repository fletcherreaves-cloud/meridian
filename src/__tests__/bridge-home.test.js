// @ts-nocheck
// The Bridge engine (owner request 2026-11-07, built 2026-12-05) -- computeDistrictRollup/
// computeStateComparison/computeAllPatchStandings/districtNeedsAttention/summarizeComposite/
// computeDistrictComposite/districtDataHealth. Most of these are thin wrappers over engines
// patch-plan.js/operator-ledger.js/composite-indices.js/stream-freshness.js already test in
// full on their own -- this file proves the WIRING (the real function gets called with the
// real wider scope) and the genuinely new logic (summarizeComposite's avg + worst-N, the
// attention cap + real total), not a second copy of math those files already cover.
import { describe, it, expect } from 'vitest';
import {
  computeDistrictRollup, computeStateComparison, computeAllPatchStandings,
  districtNeedsAttention, summarizeComposite, computeDistrictComposite, districtDataHealth,
} from '../engine/bridge-home.js';
import { supervisorGroups, DEFAULT_TARGETS } from '../constants.js';
import { STREAMS } from '../engine/stream-freshness.js';

function store(loc, name, over) {
  return { loc, name, hasData: true, severity: 'GREEN', sales: null, vsLYSales: null,
    laborPct: null, smgOsat: null, flags: [], ...over };
}

describe('computeDistrictRollup', () => {
  it('delegates to the real computePatchRollup math (dollar-weighted vs-LY), just over a wider store set', () => {
    const stores = [
      store('A', 'A', { sales: 10000, vsLYSales: 10 }),
      store('B', 'B', { sales: 1000, vsLYSales: -50 }),
    ];
    const r = computeDistrictRollup(stores);
    const expectedLY = 10000 / 1.10 + 1000 / 0.50;
    expect(r.vsLYPct).toBeCloseTo(((11000 - expectedLY) / expectedLY) * 100, 5);
    expect(r.totalSales).toBe(11000);
  });

  it('a district with zero real data returns nulls, not NaN or a fabricated zero', () => {
    const r = computeDistrictRollup([]);
    expect(r.vsLYPct).toBeNull();
    expect(r.laborPct).toBeNull();
    expect(r.totalSales).toBe(0);
  });
});

describe('computeStateComparison', () => {
  it('returns real Oklahoma/Florida regions when the stores span 2+ real states', () => {
    // 3708 (Oklahoma) and 10034 (Florida) are real seeded INV_ORG_COORDS locs.
    const stores = [store('3708', 'Ardmore', { sales: 1000 }), store('10034', 'Bonifay', { sales: 1000 })];
    const regions = computeStateComparison(stores);
    expect(regions.length).toBe(2);
    expect(regions.map(r => r.state).sort()).toEqual(['FL', 'OK']);
  });

  it('returns [] (never a fabricated 1-row "comparison") when every store is in the same state', () => {
    const stores = [store('3708', 'Ardmore', { sales: 1000 }), store('5183', 'Chickasha', { sales: 1000 })];
    expect(computeStateComparison(stores)).toEqual([]);
  });

  it('returns [] for zero stores', () => {
    expect(computeStateComparison([])).toEqual([]);
  });
});

describe('computeAllPatchStandings', () => {
  const groups = supervisorGroups();
  const supNames = Object.keys(groups).filter(n => (groups[n] || []).length > 0);

  it('ranks every real patch in the whole district, not just whatever one caller happened to pass before', () => {
    expect(supNames.length).toBeGreaterThanOrEqual(2);
    const locA = groups[supNames[0]][0], locB = groups[supNames[1]][0];
    const stores = [
      store(locA, 'A', { sales: 10000, vsLYSales: 20 }),
      store(locB, 'B', { sales: 10000, vsLYSales: -10 }),
    ];
    const standings = computeAllPatchStandings(stores);
    expect(standings).toHaveLength(2);
    expect(standings[0].patch).toBe(supNames[0]);
  });

  it('returns null (same honesty rule as computePatchStandings) when fewer than 2 patches are represented', () => {
    const name = supNames.find(n => groups[n].length >= 1);
    const stores = [store(groups[name][0], 'A', { sales: 1000, vsLYSales: 5 })];
    expect(computeAllPatchStandings(stores)).toBeNull();
  });
});

describe('districtNeedsAttention', () => {
  it('caps the rendered list but always reports the real total ("a number nobody acts on is not a shipped feature")', () => {
    const stores = Array.from({ length: 9 }, (_, i) =>
      store('L' + i, 'Store ' + i, { severity: 'RED', flags: [{ headline: 'Issue ' + i }] }));
    const r = districtNeedsAttention(stores);
    expect(r.ranked.length).toBe(6); // ATTENTION_CAP
    expect(r.total).toBe(9); // real total, never understated
  });

  it('an all-clear district returns an empty ranked list and a real total of 0', () => {
    const stores = [store('A', 'A', { severity: 'GREEN', flags: [] })];
    const r = districtNeedsAttention(stores);
    expect(r.ranked).toEqual([]);
    expect(r.total).toBe(0);
  });
});

describe('summarizeComposite', () => {
  it('averages real per-store scores and keeps the worst N stores\' own full objects intact', () => {
    const result = {
      stores: [
        { loc: 'A', score: 90, band: 'low-leak', topDriver: { label: 'Discount' } },
        { loc: 'B', score: 60, band: 'high-leak', topDriver: { label: 'Overtime' } },
        { loc: 'C', score: 75, band: 'watch', topDriver: { label: 'Waste' } },
        { loc: 'D', score: 50, band: 'high-leak', topDriver: { label: 'Cash O/S' } },
      ],
    };
    const s = summarizeComposite(result);
    // avgScore is rounded to 1 decimal (same precision composite-indices.js itself reports a
    // per-store score at), so compare against that same rounded figure, not the raw mean.
    expect(s.avgScore).toBeCloseTo((90 + 60 + 75 + 50) / 4, 1);
    expect(s.nScored).toBe(4);
    expect(s.nTotal).toBe(4);
    expect(s.worst.map(x => x.loc)).toEqual(['D', 'B', 'C']); // 3 worst, ascending score
    expect(s.worst[0].topDriver.label).toBe('Cash O/S'); // the real object, not a summary
  });

  it('a store with no real score is excluded from the average and from nScored, but still counted in nTotal', () => {
    const result = { stores: [{ loc: 'A', score: 80 }, { loc: 'B', score: null }] };
    const s = summarizeComposite(result);
    expect(s.avgScore).toBe(80);
    expect(s.nScored).toBe(1);
    expect(s.nTotal).toBe(2);
  });

  it('returns avgScore:null (never a fabricated figure) when no store has a real score', () => {
    const s = summarizeComposite({ stores: [{ loc: 'A', score: null }] });
    expect(s.avgScore).toBeNull();
    expect(s.worst).toEqual([]);
  });

  it('handles a missing/empty result the same honest way', () => {
    expect(summarizeComposite(undefined).avgScore).toBeNull();
    expect(summarizeComposite({ stores: [] }).nTotal).toBe(0);
  });
});

describe('computeDistrictComposite', () => {
  it('scopes both indices to exactly the locs passed, never the engine\'s own district-wide default', () => {
    const A = '3708', B = '5183';
    const t = DEFAULT_TARGETS[A];
    const recent = n => new Date(Date.now() - n * 864e5);
    const ds = {
      fobRows: [{ loc: A, date: recent(10), compWaste: t.tCompWaste, rawWaste: t.tRawWaste }],
      opsCashRows: [{ loc: A, date: recent(1), discAmt: 20, netSalesAmt: 2000, cashOSAmt: 0 }],
      opsLaborRows: [{ loc: A, date: recent(1), otDollar: 0 }],
    };
    // Scoped to ONLY store A -- store B (which has real DEFAULT_TARGETS and would otherwise be
    // swept in by composite-indices.js's own Object.keys(DEFAULT_TARGETS) default) must not
    // appear in either summary.
    const { leak, coherence } = computeDistrictComposite(ds, [A]);
    expect(leak.nTotal).toBe(1);
    expect(coherence.nTotal === 0 || coherence.nTotal === 1).toBe(true); // coherence may have no scoreable legs for A with this minimal fixture
    expect(leak.avgScore).not.toBeNull();
  });
});

describe('districtDataHealth', () => {
  function freshDs(asOf) {
    const ds = {};
    for (const s of STREAMS) ds[s.dsField] = [{ loc: '1', [s.dateField || 'date']: asOf }];
    return ds;
  }

  it('returns null (no banner) when every loaded stream is healthy -- never a fabricated all-clear claim beyond what worstStream itself says', () => {
    expect(districtDataHealth(freshDs(new Date()))).toBeNull();
  });

  it('returns the real worst stream, unchanged from worstStream() itself, when something is stale', () => {
    const ds = freshDs(new Date());
    const staleStream = STREAMS.find(s => !s.paused && s.cadenceDays != null);
    const staleDate = new Date(Date.now() - (staleStream.cadenceDays + 10) * 864e5);
    ds[staleStream.dsField] = [{ loc: '1', [staleStream.dateField || 'date']: staleDate }];
    const worst = districtDataHealth(ds);
    expect(worst).toBeTruthy();
    expect(worst.key).toBe(staleStream.key);
    expect(worst.severity).toBe('crit');
  });
});
