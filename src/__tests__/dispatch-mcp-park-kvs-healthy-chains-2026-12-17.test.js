// @ts-nocheck
// Re-wire 2/3 (2026-12-17). The MCP Service Time Statistics pull (qsr_mcp_service_time_stats, sanctioned, daily)
// carries `DT % Pull Forward` and `Healthy Use %`, which equal qsr_service_stats' park / healthy-usage legs to
// 1% on every one of 182 / 176 overlapping store-days (Nov 10-16, service role). service-effective.js already
// layered park from it; the shared park and kvsHealthy chains (every panel that goes through metric-source.js)
// did not, so after 2026-11-17 they read the manual opsRows fill alone and went blank on any store-day it missed
// (25 of 432 for Dec 1-16, measured). Drives metricDaily/metricSeries, the consumer the panels call.
import { describe, it, expect } from 'vitest';
import { metricDaily, metricSeries, metricAvg } from '../engine/metric-source.js';

const day = (n) => new Date(2026, 11, n);
const mcp = [
  { loc: '3708', date: day(5), dtPctPullForward: 0.094, healthyUsePct: 0.31 },
  { loc: '3708', date: day(6), dtPctPullForward: 0.0, healthyUsePct: 0.28 },     // a real 0% parked day
];

describe('park / kvsHealthy chains include the MCP service-time stats', () => {
  it('park resolves from MCP when no other stream has the day (was null)', () => {
    expect(metricDaily({ qsrMcpServiceTimeStatsRows: mcp }, '3708', day(5), 'park')).toBeCloseTo(0.094, 6);
  });
  it('a genuine 0% park day is kept, not treated as missing (mode any)', () => {
    expect(metricDaily({ qsrMcpServiceTimeStatsRows: mcp }, '3708', day(6), 'park')).toBe(0);
  });
  it('kvsHealthy resolves from MCP healthyUsePct', () => {
    const s = metricSeries({ qsrMcpServiceTimeStatsRows: mcp }, '3708', { s: '2026-12-01', e: '2026-12-16' }, 'kvsHealthy');
    expect(s['2026-12-05']).toBeCloseTo(0.31, 6);
    expect(s['2026-12-06']).toBeCloseTo(0.28, 6);
  });
  it('the other autos still win a day they cover, and the manual opsRows fill never outranks MCP', () => {
    const ds = {
      qsrMcpServiceTimeStatsRows: mcp,
      glimpseRows: [{ loc: '3708', date: day(5), parkedPct: 0.2, kvsHealthy: 0.5 }],
      opsRows: [{ loc: '3708', date: day(5), park: 0.9, kvsu: 0.9 }, { loc: '3708', date: day(6), park: 0.9, kvsu: 0.9 }],
    };
    expect(metricDaily(ds, '3708', day(5), 'park')).toBe(0.2);            // Glimpse (auto, earlier in chain) wins
    expect(metricDaily(ds, '3708', day(6), 'park')).toBe(0);              // MCP beats manual opsRows 0.9
    expect(metricDaily(ds, '3708', day(6), 'kvsHealthy')).toBeCloseTo(0.28, 6);
    expect(metricAvg(ds, ['3708'], { s: '2026-12-05', e: '2026-12-06' }, 'park')).toBeCloseTo(0.1, 6);
  });
  it('opsRows still fills a day MCP lacks (no regression for stores/days only the manual stream has)', () => {
    const ds = { qsrMcpServiceTimeStatsRows: mcp, opsRows: [{ loc: '3708', date: day(7), park: 0.12, kvsu: 0.3 }] };
    expect(metricDaily(ds, '3708', day(7), 'park')).toBeCloseTo(0.12, 6);
  });
});
