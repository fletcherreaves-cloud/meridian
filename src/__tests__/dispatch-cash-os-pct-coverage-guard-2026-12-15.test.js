// @ts-nocheck
// Dispatch 2026-12-15 (memory/finding-cash-sheet-os-pct-never-derived-2026-12-15.md): the real
// Cash Sheet Extract report has NO percentage column for Cash Over/Short — confirmed live
// (store 5985, 2026-12-13: Cash Over/Short -$4,030.37 on $21,085.35 net sales, -19.11%).
// parseCashSheet never derived the % from the two real columns it carries, so cash_os_pct sat
// at a literal 0 on all 4,563 rows cash_sheet_daily has ever held, even on days with a real
// four-figure cash short — that parser bug is fixed separately (see
// src/__tests__/cash-handling-header-match.test.js's new "cashOSPct derived..." block).
//
// This file covers the second half of that dispatch item: buildBrief's CRITICAL — CASH
// INTEGRITY flag (src/engine/pipeline.js) must not fire off a single leftover stale-zero row,
// or off an average still diluted by a pile of them — it needs p._cov.cashOSPct (the same
// "how many real days actually resolved" coverage count computeCtrlScore already reads, just
// above it in the same file) to show at least 5 real covered store-days before trusting the
// average enough to raise the highest-priority integrity signal in the system.
import { describe, it, expect } from 'vitest';
globalThis.window = globalThis.window || {};
const { buildBrief } = await import('../engine/pipeline.js');

const t = { tRedAPct: 0.003, tOepe: 140 };
const baseP = { weeklySales: 70000, otHrs: 1 };

describe('buildBrief — CRITICAL CASH INTEGRITY requires >=5 covered real store-days (2026-12-15)', () => {
  it('does NOT fire on a real-looking 19% cashOSPct when coverage is a single stale row', () => {
    // The exact shape a lone leftover pre-fix row (or a brand-new, barely-covered store) would
    // produce: a real, large cashOSPct average backed by only 1 real day.
    const p = { ...baseP, cashOSPct: -0.1911, _cov: { cashOSPct: 1 } };
    const findings = buildBrief(p, t, 80, 80, 0, 0, null, '5985');
    expect(findings.find(f => f.rule === 'cashOS')).toBeUndefined();
  });

  it('does NOT fire with zero coverage at all (the pre-fix "every row defaults to 0" shape)', () => {
    const p = { ...baseP, cashOSPct: 0, _cov: {} };
    const findings = buildBrief(p, t, 80, 80, 0, 0, null, '5985');
    expect(findings.find(f => f.rule === 'cashOS')).toBeUndefined();
  });

  it('does NOT fire with undefined _cov entirely (same as zero coverage)', () => {
    const p = { ...baseP, cashOSPct: 0.1 };
    const findings = buildBrief(p, t, 80, 80, 0, 0, null, '5985');
    expect(findings.find(f => f.rule === 'cashOS')).toBeUndefined();
  });

  it('fires once coverage reaches the 5-real-day floor with a genuinely over-threshold average', () => {
    const p = { ...baseP, cashOSPct: -0.1911, _cov: { cashOSPct: 5 } };
    const findings = buildBrief(p, t, 80, 80, 0, 0, null, '5985');
    const f = findings.find(f => f.rule === 'cashOS');
    expect(f).toBeDefined();
    expect(f.m).toContain('-19.11%');
  });

  it('still does NOT fire at 5+ coverage when the real average is under the 0.5% threshold', () => {
    const p = { ...baseP, cashOSPct: 0.001, _cov: { cashOSPct: 40 } };
    const findings = buildBrief(p, t, 80, 80, 0, 0, null, '5985');
    expect(findings.find(f => f.rule === 'cashOS')).toBeUndefined();
  });

  it('4 covered days (one short of the floor) still does not fire even over threshold', () => {
    const p = { ...baseP, cashOSPct: 0.02, _cov: { cashOSPct: 4 } };
    const findings = buildBrief(p, t, 80, 80, 0, 0, null, '5985');
    expect(findings.find(f => f.rule === 'cashOS')).toBeUndefined();
  });
});
