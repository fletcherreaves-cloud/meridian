// @ts-nocheck
// Duet "third check" card 2 (2026-12-15, v6.150) — critical cash alerts still on ~20 stores after
// v6.145; a store could be critical on one screen and on target on the next.
//
// Measured root cause (memory/finding-cash-os-settled-vs-snapshot-2026-12-15.md): the emailed Cash
// Sheet / Daily Glimpse — which led every cash O/S chain once the API pull paused on 2026-11-17 — is
// an EARLY snapshot taken before the day's bank deposit is keyed into QSRSoft, so a full day's deposit
// reads as a full day's cash short and is never corrected (an email is forward-only). Against the
// owner's own Operations Report exports (Nov 1-Dec 14, 1,183 store-days) ctrl_rows matched on all
// 1,183 while the emails were >$100 off on 72/84 store-days, every miss equal to that day's deposit.
// On top of that, five different pieces of code each answered "is this store's cash critical?" with
// their own window, denominator, threshold and sentence. These tests drive the REAL consumers
// (compute6wk → buildBrief → the attention feed; metricRate; the chains) so reverting the evaluator,
// the chain order, or the wiring fails them.
import { describe, it, expect } from 'vitest';
globalThis.window = globalThis.window || {};
const { compute6wk } = await import('../engine/forecast.js');
const { buildBrief } = await import('../engine/pipeline.js');
const { evaluateCashIntegrity, cashIntegrityFinding, cashIntegrityRange, CASH_OS_CRIT_THRESHOLD } = await import('../engine/cash-integrity.js');
const { metricDaily, metricRate } = await import('../engine/metric-source.js');
const { attachFindingMeta } = await import('../engine/finding-rules.js');
const { findingsToFeedItems } = await import('../engine/attention-feed.js');
const { lastClosedBusinessDay, addD } = await import('../utils/date.js');

const END = lastClosedBusinessDay();
const dk = d => d.toISOString().slice(0, 10);
const day = i => addD(END, -i);                       // i=0 is the last closed day
const mk = d => new Date(dk(d) + 'T00:00:00');
const SALES = 10000;

// 30 closed days of rows for one store. `settled(i)` → Operations Report (ctrlRows) cash O/S $, or
// undefined for "that report has not covered this day yet"; `snapshot(i)` → what the emailed Cash
// Sheet / Glimpse carried for the same day.
function storeRows(loc, { settled, snapshot, days = 30 }) {
  const glimpseRows = [], cashRows = [], ctrlRows = [];
  for (let i = 0; i < days; i++) {
    const date = mk(day(i));
    const snap = snapshot(i);
    if (snap != null) {
      glimpseRows.push({ loc, date, cashOS: snap, cashOSPct: +(snap / SALES).toFixed(4), allNetSales: SALES });
      cashRows.push({ loc, date, cashOS: snap, cashOSPct: snap / SALES, allNetSales: SALES });
    }
    const st = settled(i);
    if (st != null) ctrlRows.push({ loc, date, cashOSAmt: st, cashOSPct: +(st / SALES).toFixed(4) });
  }
  return { glimpseRows, cashRows, ctrlRows };
}
const merge = (...parts) => ({
  glimpseRows: parts.flatMap(p => p.glimpseRows), cashRows: parts.flatMap(p => p.cashRows), ctrlRows: parts.flatMap(p => p.ctrlRows),
  laborRows: [], opsRows: [], loaded: true, targets: {},
});

// Elgin-like (33222): the Operations Report says ~$0 every day; the early email says -$1,750 on 20
// of the 30 days (the deposit). Settled truth is on target.
const elgin = storeRows('33222', { settled: i => (i % 3 === 0 ? 2.5 : -1.5), snapshot: i => (i % 3 === 0 ? 2.5 : -1750) });
// Durant-like (5985): a real shortage the Operations Report CONFIRMS (and the email agrees).
const durant = storeRows('5985', { settled: i => (i === 1 ? -4030.37 : i % 4 === 0 ? -400 : -2), snapshot: i => (i === 1 ? -4030.37 : i % 4 === 0 ? -400 : -2) });
// Pauls Valley-like (31357): on target everywhere.
const pauls = storeRows('31357', { settled: i => (i % 2 ? 1.59 : -1.59), snapshot: i => (i % 2 ? 1.59 : -1.59) });
// Unconfirmed-like (43380): only the early email covers the last 27 days (Operations Report has 3).
const unconf = storeRows('43380', { settled: i => (i >= 27 ? -2 : undefined), snapshot: i => (i < 27 ? -900 : -2) });

describe('metric chains — the settled Operations Report outranks the early email snapshot', () => {
  const loc = '33222', date = mk(day(5));
  const ds = {
    ctrlRows: [{ loc, date, cashOSAmt: 1.12, cashOSPct: 0.0001 }],
    glimpseRows: [{ loc, date, cashOS: -3571.88, cashOSPct: -0.3572 }],
    cashRows: [{ loc, date, cashOS: -3571.88, cashOSPct: -0.3572 }],
  };
  it('cashOSAmt and cashOSPct read ctrlRows first, not the email (the exact 3708/Nov-4 case: email -3571.88, Operations Report +1.12)', () => {
    expect(metricDaily(ds, loc, date, 'cashOSAmt')).toBe(1.12);
    expect(metricDaily(ds, loc, date, 'cashOSPct')).toBeCloseTo(0.0001, 6);
  });
  it('a day the Operations Report has not covered yet still falls back to the email (never blank)', () => {
    const d2 = mk(day(0));
    const ds2 = { ...ds, glimpseRows: [{ loc, date: d2, cashOS: -12, cashOSPct: -0.0012 }] };
    expect(metricDaily(ds2, loc, d2, 'cashOSAmt')).toBe(-12);
  });
  it('the paused API pull\'s Nov-17-style partial day (-$1,272 on $3,320 of sales) cannot beat the Operations Report', () => {
    const d = mk(day(7));
    const dsP = { ctrlRows: [{ loc: '31357', date: d, cashOSAmt: -0.5, cashOSPct: 0 }], opsCashRows: [{ loc: '31357', date: d, cashOSAmt: -1272.22, netSalesAmt: 3320.05 }] };
    expect(metricDaily(dsP, '31357', d, 'cashOSAmt')).toBe(-0.5);
  });
  it('metricRate("cashOSPct") is a Σ$/Σsales over the WHOLE window, not just the days the paused API covers (31357: card said -0.744%, page said -0.040%)', () => {
    // Only 3 API days exist (one a partial -$1,272 day on $3,320); 27 more days live in the emails/ctrl.
    const base = merge(pauls);
    const dsR = {
      ...base,
      opsCashRows: [
        { loc: '31357', date: mk(day(20)), cashOSAmt: -1.0, netSalesAmt: 11000 },
        { loc: '31357', date: mk(day(21)), cashOSAmt: 2.0, netSalesAmt: 12000 },
        { loc: '31357', date: mk(day(22)), cashOSAmt: -1272.22, netSalesAmt: 3320.05 },   // partial pause-transition day
      ],
    };
    const range = cashIntegrityRange(30, END);
    const rate = metricRate(dsR, '31357', range, 'cashOSPct');
    expect(Math.abs(rate)).toBeLessThan(0.0005);        // ≈ 0, not the -0.7% the API-only legs gave
  });
});

describe('evaluateCashIntegrity — one window, one denominator, one line', () => {
  it('uses a fixed 30 closed days ending on the last closed business day and says so', () => {
    const ci = evaluateCashIntegrity(merge(durant), '5985');
    expect(ci.windowDays).toBe(30);
    expect(ci.to).toBe(dk(END));
    expect(ci.from).toBe(dk(day(29)));
    expect(ci.threshold).toBe(CASH_OS_CRIT_THRESHOLD);
  });
  it('is dollar-weighted (Σ cash O/S $ ÷ Σ net sales $), not a mean of daily percentages', () => {
    const ci = evaluateCashIntegrity(merge(durant), '5985');
    expect(ci.pct).toBeCloseTo(ci.sumAmt / ci.sumSales, 10);
    expect(ci.sumSales).toBe(30 * SALES);
  });
  it('a store whose Operations Report is on target is OK even when the early emails carry a deposit-sized "short" on 20 of 30 days', () => {
    const ci = evaluateCashIntegrity(merge(elgin), '33222');
    expect(ci.level).toBe('ok');
    expect(Math.abs(ci.pct)).toBeLessThan(0.005);
    // …whereas the email alone, which led the chain before this fix, would have read about -5.8% of sales.
    const emailOnly = { glimpseRows: elgin.glimpseRows, cashRows: elgin.cashRows, ctrlRows: [], laborRows: [], opsRows: [], loaded: true };
    expect(Math.abs(evaluateCashIntegrity(emailOnly, '33222').pct)).toBeGreaterThan(0.05);
  });
  it('a real shortage the Operations Report confirms is CRITICAL', () => {
    const ci = evaluateCashIntegrity(merge(durant), '5985');
    expect(ci.level).toBe('crit');
    expect(ci.worst.amt).toBeCloseTo(-4030.37, 2);
    expect(ci.settledDays).toBe(30);
  });
  it('a breach that exists only on early-snapshot days is UNCONFIRMED (a watch), never CRITICAL', () => {
    const ci = evaluateCashIntegrity(merge(unconf), '43380');
    expect(Math.abs(ci.pct)).toBeGreaterThan(0.005);
    expect(ci.settledDays).toBeLessThan(5);
    expect(ci.level).toBe('unconfirmed');
  });
  it('needs at least 5 real days — no verdict from a nearly empty window', () => {
    const few = merge(storeRows('999', { settled: () => -500, snapshot: () => -500, days: 3 }));
    expect(evaluateCashIntegrity(few, '999').level).toBe('nodata');
  });
});

describe('the alert count == the stores that truly breach, through the real compute6wk → buildBrief path', () => {
  const ds = merge(elgin, durant, pauls, unconf);
  const t = {};
  const brief = loc => {
    const p = compute6wk(loc, ds, 6);
    return { p, findings: buildBrief(p, t, 80, 80, 0, 0, ds, loc) };
  };
  it('compute6wk attaches the evaluator result the brief reads', () => {
    expect(brief('5985').p._cashIntegrity.level).toBe('crit');
  });
  it('exactly one of the four test stores raises CRITICAL — CASH INTEGRITY (Durant); Elgin/Pauls Valley raise none; the unconfirmed one is a WATCH', () => {
    const crit = ['33222', '5985', '31357', '43380'].filter(l => brief(l).findings.some(f => f.rule === 'cashOS' && f.t === 'crit'));
    expect(crit).toEqual(['5985']);
    const w = brief('43380').findings.find(f => f.rule === 'cashOSUnverified');
    expect(w && w.t).toBe('watch');
    expect(brief('31357').findings.some(f => /CASH/.test(f.m))).toBe(false);
  });
  it('a store that is on target on its own page raises no cash alert of any kind, anywhere', () => {
    const { p, findings } = brief('31357');
    expect(p._cashIntegrity.level).toBe('ok');
    expect(findings.filter(f => /CASH/.test(f.m))).toEqual([]);
  });
});

describe('each card states store, window, figure and threshold in its own words', () => {
  const ciA = evaluateCashIntegrity(merge(durant), '5985');
  const durant2 = storeRows('10422', { settled: i => (i % 5 === 0 ? -2500 : -3), snapshot: i => (i % 5 === 0 ? -2500 : -3) });
  const ciB = evaluateCashIntegrity(merge(durant2), '10422');
  const fA = cashIntegrityFinding(ciA, 'Durant');
  const fB = cashIntegrityFinding(ciB, 'Atoka');
  it('names the store, the figure, the 30-day window dates and the 0.50% line', () => {
    expect(fA.m).toContain('Durant');
    expect(fA.m).toContain('30 days');
    expect(fA.m).toMatch(/\(\w{3} \d+–\w{3} \d+\)/);
    expect(fA.m).toContain('limit 0.50%');
    expect(fA.m).toContain((ciA.pct * 100).toFixed(2) + '%');
  });
  it('two stores never read as the same sentence — the card TITLE (before the colon) already differs, not just the % in a shared template', () => {
    const feedA = findingsToFeedItems(attachFindingMeta([{ ...fA }], {}, {}, '5985'), 'analytics', l => (l === '5985' ? 'Durant' : l));
    const feedB = findingsToFeedItems(attachFindingMeta([{ ...fB }], {}, {}, '10422'), 'analytics', l => (l === '10422' ? 'Atoka' : l));
    expect(feedA[0].title).not.toBe(feedB[0].title);
    expect(feedA[0].detail).not.toBe(feedB[0].detail);
    expect(feedA[0].title).toContain('Durant');
    expect(feedB[0].title).toContain('Atoka');
  });
  it('the first 110 characters (all District View shows) already carry the figure, the window and the limit', () => {
    const head = fA.m.replace(/^CRITICAL\s*—\s*/, '').slice(0, 110);
    expect(head).toContain((ciA.pct * 100).toFixed(2) + '%');
    expect(head).toContain('30 days');
    expect(head).toContain('limit 0.50%');
  });
});

// ── Owner requirement 2026-12-15: "the cash short issue is a likely artifact of the report being sent
// prior to end of day being completed. Let's protect for that somehow." ────────────────────────────
describe('closed days only; a row stamped before its day closed (rare in prod — the email job runs 1pm/4pm CT) is preliminary; the real protection is settled-first + CRITICAL needing confirmed days', () => {
  const noon = (d, plusDays = 0) => new Date(dk(addD(d, plusDays)) + 'T12:00:00').toISOString();
  // Healthy store (-$2/day on $10k) whose snapshots all landed AFTER close, plus the in-progress day
  // (business "today") carrying a mid-day -$3,500 snapshot, plus a closed day (i=1) whose snapshot was
  // generated BEFORE that day closed (-$3,500, updatedAt inside the day).
  function ds2({ prelimDay = true, inProgress = true, postCloseBad = false } = {}) {
    const glimpseRows = [], cashRows = [];
    for (let i = 0; i < 30; i++) {
      const d = day(i);
      let amt = -2, upd = noon(d, 1);                                    // captured the day AFTER → post-close
      if (i === 1 && prelimDay) { amt = -3500; upd = noon(d, 0); }       // captured mid-day on its own business day
      if (i === 1 && postCloseBad) { amt = -3500; upd = noon(d, 1); }    // captured after close but still implausible
      glimpseRows.push({ loc: '7001', date: mk(d), cashOS: amt, cashOSPct: amt / SALES, allNetSales: SALES, updatedAt: upd });
    }
    if (inProgress) {
      const today = addD(END, 1);                                        // the still-open business day
      glimpseRows.push({ loc: '7001', date: mk(today), cashOS: -3500, cashOSPct: -0.35, allNetSales: 2000, updatedAt: noon(today, 0) });
    }
    return { glimpseRows, cashRows, ctrlRows: [], laborRows: [], opsRows: [], loaded: true, targets: {} };
  }
  it('the still-open business day is never in the window (it ends on lastClosedBusinessDay)', () => {
    const ci = evaluateCashIntegrity(ds2({ prelimDay: false }), '7001');
    expect(ci.to).toBe(dk(END));
    expect(ci.sumAmt).toBeCloseTo(-60, 5);               // 30 closed days × -$2 — the -$3,500 open-day row is not in it
    expect(ci.inProgressDay).toBe(dk(addD(END, 1)));
  });
  it('a closed day whose only report was captured before that day closed is PRELIMINARY: excluded from the figure, counted, and the store is not alarmed', () => {
    const ci = evaluateCashIntegrity(ds2(), '7001');
    expect(ci.prelimDays).toBe(1);
    expect(ci.prelimDates).toEqual([dk(day(1))]);
    expect(ci.days).toBe(29);
    expect(ci.sumAmt).toBeCloseTo(-58, 5);               // not -3,558
    expect(ci.level).toBe('ok');
  });
  it('the same closed day captured AFTER close but still implausible is not preliminary — and on snapshots alone it can only ever be the UNVERIFIED WATCH, never CRITICAL', () => {
    const ci = evaluateCashIntegrity(ds2({ prelimDay: false, postCloseBad: true }), '7001');
    expect(ci.prelimDays).toBe(0);
    expect(Math.abs(ci.pct)).toBeGreaterThan(0.005);
    expect(ci.level).toBe('unconfirmed');
    const { buildBrief: bb } = { buildBrief };
    const p = compute6wk('7001', ds2({ prelimDay: false, postCloseBad: true }), 6);
    const f = bb(p, {}, 80, 80, 0, 0, ds2({ prelimDay: false, postCloseBad: true }), '7001');
    expect(f.some(x => x.rule === 'cashOS' && x.t === 'crit')).toBe(false);
    expect(f.find(x => x.rule === 'cashOSUnverified').t).toBe('watch');
  });
  it('a post-close snapshot of the same day is used instead of the pre-close one', () => {
    const d = ds2();
    const d1 = day(1);
    d.cashRows.push({ loc: '7001', date: mk(d1), cashOS: -2, cashOSPct: -0.0002, allNetSales: SALES, updatedAt: noon(d1, 1) });
    const ci = evaluateCashIntegrity(d, '7001');
    expect(ci.prelimDays).toBe(0);
    expect(ci.days).toBe(30);
    expect(ci.sumAmt).toBeCloseTo(-60, 5);
  });
  it('genuine closed-day overages stay ON: a real shortage confirmed by the Operations Report is still CRITICAL, with the in-progress row present and ignored', () => {
    const d = merge(durant);
    d.glimpseRows.push({ loc: '5985', date: mk(addD(END, 1)), cashOS: 0, cashOSPct: 0, allNetSales: 1000, updatedAt: noon(addD(END, 1), 0) });
    const p = compute6wk('5985', d, 6);
    const f = buildBrief(p, {}, 80, 80, 0, 0, d, '5985');
    const crit = f.find(x => x.rule === 'cashOS' && x.t === 'crit');
    expect(crit).toBeTruthy();
    expect(crit.m).toContain("Today's cash is still being counted; showing through");
  });
  it('the card says so in plain words, including how many preliminary days were left out', () => {
    const ci = evaluateCashIntegrity(ds2(), '7001');
    const fCard = cashIntegrityFinding({ ...ci, level: 'unconfirmed', pct: -0.01, sumAmt: -300, sumSales: 30000, settledPct: null }, 'Test');
    expect(fCard.m).toContain("Today's cash is still being counted; showing through");
    expect(fCard.m).toContain('1 recent day whose report was sent before close is left out as preliminary');
  });
  it('through the real consumer chain a preliminary closed day cannot raise any cash finding for a healthy store', () => {
    const d = ds2();
    const p = compute6wk('7001', d, 6);
    expect(buildBrief(p, {}, 80, 80, 0, 0, d, '7001').filter(x => /CASH/.test(x.m))).toEqual([]);
  });
});

describe('review S2: if the Operations Report feed goes quiet, the card says so (CRITICAL silently becoming a WATCH must be visible)', () => {
  it('a CRITICAL whose newest confirmed day is old carries "Operations Report last confirmed through <day>"', () => {
    // Confirmed days exist only for the OLDEST 12 of 30 days; the newest 18 are emails that agree.
    const stale = merge(storeRows('5985', { settled: i => (i >= 18 ? (i % 4 === 0 ? -400 : -2) : undefined), snapshot: i => (i % 4 === 0 ? -400 : -2) }));
    const ci = evaluateCashIntegrity(stale, '5985');
    expect(ci.settledDays).toBe(12);
    expect(ci.settledThrough).toBe(dk(day(18)));
    const f = cashIntegrityFinding({ ...ci, level: 'crit', pct: -0.01, sumAmt: -3000, sumSales: 300000 }, 'Durant');
    expect(f.m).toContain('Operations Report last confirmed through');
  });
  it('a feed that is current adds no such note', () => {
    const ci = evaluateCashIntegrity(merge(durant), '5985');
    expect(cashIntegrityFinding(ci, 'Durant').m).not.toContain('last confirmed through');
  });
  it('and with NO confirmed day at all the card says the Operations Report has confirmed none', () => {
    const ci = evaluateCashIntegrity(merge(unconf), '43380');
    const noneCi = { ...ci, settledDays: 0, settledThrough: null };
    expect(cashIntegrityFinding(noneCi, 'X').m).toContain('has confirmed none of these days');
  });
});
