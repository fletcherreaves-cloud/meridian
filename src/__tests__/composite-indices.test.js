import { describe, it, expect } from 'vitest';
import {
  computeProfitLeakIndex, leakVerdict, sumRatioLeg, districtDollarBenchmarks,
  LEAK_WINDOW_DAYS, LEAK_BAND, DOLLAR_LEGS,
  computeOperationalCoherence, coherenceVerdict, COHERENCE_WEIGHTS, ALIGNMENT_GAP_THRESHOLD,
} from '../engine/composite-indices.js';
import { DEFAULT_TARGETS } from '../constants.js';

const A = '3708';
const B = '5183';
const recent = n => new Date(Date.now() - n * 864e5);

describe('composite-indices — Profit-Leak Index', () => {
  it('sumRatioLeg computes a true Σ$÷Σ$ ratio, never a mean of daily %s', () => {
    // Day 1: num=10, den=100 (10%). Day 2: num=10, den=900 (1.11%). A mean-of-daily-ratios
    // would read ~5.55%; the real dollar-weighted total is (10+10)/(100+900) = 2%.
    const ds = {
      opsCashRows: [
        { loc: A, date: recent(2), discAmt: 10, netSalesAmt: 100 },
        { loc: A, date: recent(1), discAmt: 10, netSalesAmt: 900 },
      ],
    };
    const r = sumRatioLeg(ds, A, { s: recent(10), e: recent(0) }, 'discAmt', 'netSalesAmt');
    expect(r.numSum).toBe(20);
    expect(r.denSum).toBe(1000);
    expect(r.ratio).toBeCloseTo(0.02, 6);
  });

  it('cashOS leg sums |$| per day — an over day and a short day of equal size do not net to zero', () => {
    const ds = {
      opsCashRows: [
        { loc: A, date: recent(2), cashOSAmt: 50, netSalesAmt: 1000 },
        { loc: A, date: recent(1), cashOSAmt: -50, netSalesAmt: 1000 },
      ],
    };
    const r = sumRatioLeg(ds, A, { s: recent(10), e: recent(0) }, 'cashOSAmt', 'netSalesAmt', true);
    expect(r.numSum).toBe(100); // |50| + |-50|, not 0
    expect(r.ratio).toBeCloseTo(0.05, 6);
  });

  it('district benchmark is Σ(every store) ÷ Σ(every store) — never a mean of per-store ratios', () => {
    // Store A: a single huge-volume day with a tiny ratio. Store B: a single tiny-volume day
    // with a huge ratio. A mean-of-store-ratios benchmark would blend them 50/50; the dollar-
    // weighted truth is dominated by A's real dollar volume.
    const ds = {
      opsCashRows: [
        { loc: A, date: recent(1), discAmt: 100, netSalesAmt: 100000 }, // 0.1%
        { loc: B, date: recent(1), discAmt: 100, netSalesAmt: 200 },    // 50%
      ],
    };
    const range = { s: recent(10), e: recent(0) };
    const { benchmarkPer1000 } = districtDollarBenchmarks(ds, [A, B], range);
    // True Σ/Σ: (100+100) / (100000+200) * 1000 ≈ 1.996 per $1000 — nowhere near the naive
    // mean-of-ratios figure of (1+500)/2 = 250.5 per $1000.
    expect(benchmarkPer1000.discount).toBeCloseTo((200 / 100200) * 1000, 3);
    expect(benchmarkPer1000.discount).toBeLessThan(5);
  });

  it('computes a known-input composite score for one store, hand-verified', () => {
    const t = DEFAULT_TARGETS[A];
    // Waste: exactly AT target (comp+raw) → waste leg score = 100, leakPer1000 = (tCompWaste+tRawWaste)*1000.
    const ds = {
      fobRows: [{ loc: A, date: recent(10), compWaste: t.tCompWaste, rawWaste: t.tRawWaste }],
      // Discount: this store's own ratio exactly matches the only other store's ratio, so it
      // also exactly matches the district benchmark → discount leg score = 100.
      opsCashRows: [
        { loc: A, date: recent(1), discAmt: 20, netSalesAmt: 2000, cashOSAmt: 0, otDollar: undefined },
        { loc: B, date: recent(1), discAmt: 20, netSalesAmt: 2000, cashOSAmt: 0 },
      ],
      opsLaborRows: [
        { loc: A, date: recent(1), otDollar: 0 },
        { loc: B, date: recent(1), otDollar: 0 },
      ],
    };
    const res = computeProfitLeakIndex(ds, { locs: [A, B] });
    const storeA = res.stores.find(s => s.loc === A);
    expect(storeA).toBeTruthy();
    const waste = storeA.legs.find(l => l.key === 'waste');
    expect(waste.score).toBeCloseTo(100, 1);
    expect(waste.leakPer1000).toBeCloseTo((t.tCompWaste + t.tRawWaste) * 1000, 6);
    const disc = storeA.legs.find(l => l.key === 'discount');
    expect(disc.score).toBeCloseTo(100, 1); // at the district benchmark exactly
    // cashOS/overtime both 0 for everyone → perfect scores (clamp at 100, no leak).
    const cash = storeA.legs.find(l => l.key === 'cashOS');
    expect(cash.leakPer1000).toBe(0);
    expect(cash.score).toBe(100);
    // Weight = each leg's SHARE of this store's own total leak dollars, not an editorial %.
    const sumLeak = storeA.legs.reduce((s, l) => s + (l.leakPer1000 || 0), 0);
    const wasteLeg = storeA.legs.find(l => l.key === 'waste');
    expect(wasteLeg.weight).toBeCloseTo(wasteLeg.leakPer1000 / sumLeak, 6);
    // All legs perfect/at-benchmark → composite should be very high (near 100).
    expect(storeA.score).toBeGreaterThan(95);
    expect(storeA.band).toBe('low-leak');
  });

  it('a store leaking far above the district benchmark scores low and sorts first (worst)', () => {
    const ds = {
      opsCashRows: [
        // Store A: heavy discounting relative to sales.
        { loc: A, date: recent(1), discAmt: 500, netSalesAmt: 1000 },
        // Store B: minimal discounting.
        { loc: B, date: recent(1), discAmt: 1, netSalesAmt: 1000 },
      ],
    };
    const res = computeProfitLeakIndex(ds, { locs: [A, B] });
    expect(res.stores[0].loc).toBe(A); // worst (highest leak) sorts first
    const storeA = res.stores.find(s => s.loc === A);
    expect(storeA.score).toBeLessThan(50);
    expect(storeA.band).toBe('high-leak');
    const disc = storeA.legs.find(l => l.key === 'discount');
    expect(disc.weight).toBeCloseTo(1, 6); // the only leg with data → 100% of the (renormalized) weight
  });

  it('renormalizes over legs that actually resolved when others are missing entirely', () => {
    const t = DEFAULT_TARGETS[A];
    const ds = { fobRows: [{ loc: A, date: recent(10), compWaste: t.tCompWaste * 2, rawWaste: t.tRawWaste * 2 }] };
    const res = computeProfitLeakIndex(ds, { locs: [A] });
    const storeA = res.stores.find(s => s.loc === A);
    expect(storeA.coverage).toBeLessThan(1);
    const dataLegs = storeA.legs.filter(l => l.score != null);
    expect(dataLegs.length).toBe(1);
    expect(dataLegs[0].key).toBe('waste');
    expect(storeA.score).toBe(dataLegs[0].score);
  });

  it('leakVerdict names the biggest $ driver and its basis', () => {
    const ds = {
      opsCashRows: [
        { loc: A, date: recent(1), discAmt: 900, netSalesAmt: 1000 },
        { loc: B, date: recent(1), discAmt: 1, netSalesAmt: 1000 },
      ],
    };
    const res = computeProfitLeakIndex(ds, { locs: [A, B] });
    const storeA = res.stores.find(s => s.loc === A);
    const v = leakVerdict(storeA);
    expect(v).toMatch(/Discount/);
    expect(v).toMatch(/district average|store's own target/);
  });

  it('returns no stores when nothing in range resolves for any leg', () => {
    const res = computeProfitLeakIndex({}, { locs: [A] });
    expect(res.stores.length).toBe(0);
  });

  it('exposes the configured window/band as named, documented constants', () => {
    expect(LEAK_WINDOW_DAYS).toBeGreaterThan(0);
    expect(LEAK_BAND).toBeGreaterThan(0);
    expect(DOLLAR_LEGS.map(l => l.key).sort()).toEqual(['cashOS', 'discount', 'overtime']);
  });
});

describe('composite-indices — Operational Coherence Score', () => {
  function goodRows(loc) {
    const t = DEFAULT_TARGETS[loc];
    const days = [recent(1), recent(3), recent(6)];
    return {
      glimpse: days.map(d => ({ loc, date: d, oepe: t.tOepe * 0.85, kvst: t.tKvst * 0.8, laborPct: t.tCrewLabor * 0.9 })),
      ops: days.map(d => ({ loc, date: d, park: t.tPark * 0.7, r2p: t.tR2p * 0.85 })),
      labor: days.map(d => ({ loc, date: d, laborPct: t.tCrewLabor * 0.9 })),
      ctrl: days.map(d => ({ loc, date: d, tRedAPct: t.tRedAPct * 0.5 })),
    };
  }
  function mkDs(...perStore) {
    const ds = { glimpseRows: [], opsRows: [], laborRows: [], ctrlRows: [] };
    for (const s of perStore) {
      ds.glimpseRows.push(...s.glimpse); ds.opsRows.push(...s.ops);
      ds.laborRows.push(...s.labor); ds.ctrlRows.push(...s.ctrl);
    }
    return ds;
  }

  it('a store beating every target on every area scores high and is flagged coherent', () => {
    const res = computeOperationalCoherence(mkDs(goodRows(A)), { locs: [A] });
    const s = res.stores.find(x => x.loc === A);
    expect(s).toBeTruthy();
    expect(s.score).toBeGreaterThan(85);
    expect(s.band).toBe('coherent');
    expect(s.aligned).toBe(true);
  });

  it('weights speed/labor/accuracy exactly equally (1/3 each) absent a correlation study', () => {
    expect(COHERENCE_WEIGHTS.speed).toBeCloseTo(1 / 3, 6);
    expect(COHERENCE_WEIGHTS.labor).toBeCloseTo(1 / 3, 6);
    expect(COHERENCE_WEIGHTS.accuracy).toBeCloseTo(1 / 3, 6);
  });

  it('flags misalignment when one area is excellent and another is poor, without silently averaging it away', () => {
    const t = DEFAULT_TARGETS[A];
    // Speed excellent, accuracy terrible, labor middling.
    const ds = {
      glimpseRows: [{ loc: A, date: recent(1), oepe: t.tOepe * 0.7, kvst: t.tKvst * 0.7, laborPct: t.tCrewLabor }],
      opsRows: [{ loc: A, date: recent(1), park: t.tPark * 0.7, r2p: t.tR2p * 0.7 }],
      ctrlRows: [{ loc: A, date: recent(1), tRedAPct: t.tRedAPct * 6 }], // way over target
    };
    const res = computeOperationalCoherence(ds, { locs: [A] });
    const s = res.stores.find(x => x.loc === A);
    expect(s.aligned).toBe(false);
    expect(s.spread).toBeGreaterThan(ALIGNMENT_GAP_THRESHOLD);
    expect(s.worstArea.key).toBe('accuracy');
    const v = coherenceVerdict(s);
    expect(v).toMatch(/Accuracy|accuracy/);
    expect(v).toMatch(/not a uniformly coherent|disagree/);
  });

  it('renormalizes over areas with data when one area has none at all', () => {
    const t = DEFAULT_TARGETS[A];
    // Only speed data present — no labor, no accuracy rows at all.
    const ds = { glimpseRows: [{ loc: A, date: recent(1), oepe: t.tOepe * 0.8, kvst: t.tKvst * 0.8 }],
      opsRows: [{ loc: A, date: recent(1), park: t.tPark * 0.8, r2p: t.tR2p * 0.8 }] };
    const res = computeOperationalCoherence(ds, { locs: [A] });
    const s = res.stores.find(x => x.loc === A);
    expect(s).toBeTruthy();
    expect(s.coverage).toBeLessThan(1);
    expect(s.areas.length).toBe(1);
    expect(s.areas[0].key).toBe('speed');
    expect(s.score).toBeCloseTo(s.areas[0].score, 1);
    expect(s.aligned).toBeNull(); // can't judge alignment with only one area
  });

  it('least coherent store sorts first', () => {
    const t = DEFAULT_TARGETS[B];
    const badB = {
      glimpseRows: [{ loc: B, date: recent(1), oepe: t.tOepe * 2, kvst: t.tKvst * 2, laborPct: t.tCrewLabor * 2 }],
      opsRows: [{ loc: B, date: recent(1), park: t.tPark * 2, r2p: t.tR2p * 2 }],
      laborRows: [{ loc: B, date: recent(1), laborPct: t.tCrewLabor * 2 }],
      ctrlRows: [{ loc: B, date: recent(1), tRedAPct: t.tRedAPct * 2 }],
    };
    const good = mkDs(goodRows(A));
    const ds = {
      glimpseRows: [...good.glimpseRows, ...badB.glimpseRows],
      opsRows: [...good.opsRows, ...badB.opsRows],
      laborRows: [...good.laborRows, ...badB.laborRows],
      ctrlRows: [...good.ctrlRows, ...badB.ctrlRows],
    };
    const res = computeOperationalCoherence(ds, { locs: [A, B] });
    expect(res.stores[0].loc).toBe(B);
    expect(res.stores[0].score).toBeLessThan(res.stores[1].score);
  });

  it('returns no stores with no data at all', () => {
    const res = computeOperationalCoherence({}, { locs: [A] });
    expect(res.stores.length).toBe(0);
  });
});
