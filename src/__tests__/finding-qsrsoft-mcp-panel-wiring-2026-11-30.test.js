// @vitest-environment happy-dom
// @ts-nocheck
// QSRSoft Native MCP Server panel-wiring pass (2026-11-30) — follow-on to recovering the dead
// OAuth connection (memory/finding-qsrsoft-mcp-token-recovery-2026-11-30.md). Wires
// qsr_mcp_time_slice_summary / qsr_mcp_service_time_stats into real loaders
// (loadQsrMcpTimeSliceSummary/loadQsrMcpServiceTimeStats), a watermark delta-sync eager-load
// stage (_stQsrMcp), and three METRIC_SOURCES chains (oepe/kvst/r2p), live-diff-validated
// against daily_glimpse_daily for Nov 28-29 (53 matched store-days, all_net_sales exact match —
// see the finding memo above for the oepe-vs-oepe_no_park field-naming trap this avoided).
//
// Same watermark delta-sync shape as every prior pilot this session — mergeQsrMcpDelta's own
// comment and this file mirror
// dispatch-egress-wave1-pilot7-hmedt-watermark-2026-11-22.test.js's structure.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, supabase: null }; // App.js's top-level code must not need a real client to import
});

const { mergeQsrMcpDelta } = await import('../app/App.js');
const { METRIC_SOURCES } = await import('../engine/metric-source.js');
const { metricDaily } = await import('../engine/metric-source.js');

const row = (loc, dt, extra = {}) => ({ loc, dt, date: new Date(dt + 'T00:00:00'), ...extra });

const _fixtureDt = (daysAgo) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); return d.toISOString().slice(0, 10); };
const DT1 = _fixtureDt(10);
const DT2 = _fixtureDt(9);

describe('mergeQsrMcpDelta', () => {
  it('a delta row overwrites the cached row with the same (loc,dt) key, not a duplicate', () => {
    const prev = [row('3708', DT1, { oepeNoPark: 120 })];
    const delta = [row('3708', DT1, { oepeNoPark: 150 })];
    const merged = mergeQsrMcpDelta(prev, delta, { daysBack: 400 });
    expect(merged).toHaveLength(1);
    expect(merged[0].oepeNoPark).toBe(150);
  });

  it('a delta row for a NEW (loc,dt) is added alongside the untouched cached rows', () => {
    const prev = [row('3708', DT1, { r2p: 10 })];
    const delta = [row('5183', DT2, { r2p: 20 })];
    const merged = mergeQsrMcpDelta(prev, delta, { daysBack: 400 });
    expect(merged).toHaveLength(2);
    expect(merged.find(r => r.loc === '3708').r2p).toBe(10);
    expect(merged.find(r => r.loc === '5183').r2p).toBe(20);
  });

  it('an empty delta leaves every cached row untouched', () => {
    const prev = [row('3708', DT1), row('3708', DT2)];
    const merged = mergeQsrMcpDelta(prev, [], { daysBack: 400 });
    expect(merged).toHaveLength(2);
  });

  it('a cached row that has aged out of the current window is pruned, even with an empty delta', () => {
    const d = new Date(); d.setDate(d.getDate() - 5);
    const recentDt = d.toISOString().slice(0, 10);
    const farPast = row('3708', '2020-01-01', { r2p: 1 });
    const recent  = row('3708', recentDt, { r2p: 2 });
    const merged = mergeQsrMcpDelta([farPast, recent], [], { daysBack: 90 });
    expect(merged.some(r => r.r2p === 1)).toBe(false);
    expect(merged.some(r => r.r2p === 2)).toBe(true);
  });

  it('different stores on the same date are distinct keys, not collapsed into one row', () => {
    const prev = [row('3708', DT1, { r2p: 1 }), row('5183', DT1, { r2p: 2 })];
    const merged = mergeQsrMcpDelta(prev, [], { daysBack: 400 });
    expect(merged).toHaveLength(2);
  });
});

// The oepe-vs-oepe_no_park trap (finding memo, Phase 11 live diff): MCP's own `oepe` field is
// the WITH-park value; Meridian's `oepe` metric is no-park by definition (see the DAR-derived
// oepe comment in metric-source.js), so the chain MUST read `oepeNoPark`, never `oepe`.
describe('METRIC_SOURCES oepe/kvst/r2p — QSRSoft MCP source wiring', () => {
  it('oepe reads oepeNoPark from qsrMcpServiceTimeStatsRows, never the plain oepe field', () => {
    const entry = METRIC_SOURCES.oepe.srcs.find(([s]) => s === 'qsrMcpServiceTimeStatsRows');
    expect(entry, 'qsrMcpServiceTimeStatsRows missing from oepe.srcs').toBeTruthy();
    expect(entry[1]).toBe('oepeNoPark');
  });

  it('kvst reads kvsTimePerTran from qsrMcpServiceTimeStatsRows', () => {
    const entry = METRIC_SOURCES.kvst.srcs.find(([s]) => s === 'qsrMcpServiceTimeStatsRows');
    expect(entry).toBeTruthy();
    expect(entry[1]).toBe('kvsTimePerTran');
  });

  it('r2p reads r2p from qsrMcpServiceTimeStatsRows', () => {
    const entry = METRIC_SOURCES.r2p.srcs.find(([s]) => s === 'qsrMcpServiceTimeStatsRows');
    expect(entry).toBeTruthy();
    expect(entry[1]).toBe('r2p');
  });

  it('all three chains rank the MCP source after qsrActSummaryRows (DAR stays preferred when live)', () => {
    for (const key of ['oepe', 'kvst', 'r2p']) {
      const chain = METRIC_SOURCES[key].srcs.map(([s]) => s);
      const darIdx = chain.indexOf('qsrActSummaryRows');
      const mcpIdx = chain.indexOf('qsrMcpServiceTimeStatsRows');
      expect(darIdx, `${key}: qsrActSummaryRows missing`).toBeGreaterThanOrEqual(0);
      expect(mcpIdx, `${key}: qsrMcpServiceTimeStatsRows missing`).toBeGreaterThan(darIdx);
    }
  });

  it('metricDaily actually resolves oepe from qsrMcpServiceTimeStatsRows when DAR has no row for the day', () => {
    const loc = '3708';
    const dt = _fixtureDt(3);
    const ds = {
      qsrActSummaryRows: [],
      qsrMcpServiceTimeStatsRows: [row(loc, dt, { oepeNoPark: 142.5, oepe: 999 })],
    };
    const v = metricDaily(ds, loc, new Date(dt + 'T00:00:00'), 'oepe');
    expect(v).toBe(142.5); // must read the no-park field, not the WITH-park 999
  });

  it('metricDaily prefers a live DAR row over the MCP fallback for the same day', () => {
    const loc = '3708';
    const dt = _fixtureDt(3);
    const ds = {
      qsrActSummaryRows: [{ loc, date: new Date(dt + 'T00:00:00'), oepe: 88 }],
      qsrMcpServiceTimeStatsRows: [row(loc, dt, { oepeNoPark: 142.5 })],
    };
    const v = metricDaily(ds, loc, new Date(dt + 'T00:00:00'), 'oepe');
    expect(v).toBe(88);
  });
});
