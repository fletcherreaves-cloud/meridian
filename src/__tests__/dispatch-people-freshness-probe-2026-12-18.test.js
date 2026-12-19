// @vitest-environment happy-dom
// @ts-nocheck
// Startup audit lever 2 (2026-12-18): the deferred LifeLenz people streams keep their freshness verdict through ONE-ROW max-date probes.
// Real loaders against a recording fake client, then the real streamFreshness over what they return, compared with the verdict the old full-row read gave.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls = [];
let maxDates;
vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({
  from(table) {
    const rec = { table, ops: [] }; calls.push(rec);
    const b = new Proxy({}, { get(_, k) {
      if (k === 'then') return (res) => { const col = rec.ops.find(o => o[0] === 'select')[1][0]; const v = maxDates[table]; res({ data: v ? [{ [col]: v }] : [], error: null }); };
      return (...a) => { rec.ops.push([String(k), a]); return b; };
    } });
    return b;
  },
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
}) }));

const sb = await import('../lib/supabase.js');
const { streamFreshness } = await import('../engine/stream-freshness.js');

beforeEach(() => { calls.length = 0; maxDates = { lifelenz_compliance_audit: '2026-12-16', lifelenz_employee_performance: '2026-12-17' }; });

describe('people-stream freshness probes', () => {
  it('each probe is ONE request, one column, descending, limit 1 -- never the rows', async () => {
    const c = await sb.loadLifeLenzComplianceAuditFreshness();
    const e = await sb.loadLifeLenzEmployeePerformanceFreshness();
    expect(calls.length).toBe(2);
    expect(c).toEqual([{ shiftDate: '2026-12-16' }]);
    expect(e).toEqual([{ periodEnd: '2026-12-17' }]);
    for (const k of calls) {
      expect(k.ops.find(o => o[0] === 'select')[1]).toEqual([k.table === 'lifelenz_compliance_audit' ? 'shift_date' : 'period_end']);
      expect(k.ops.find(o => o[0] === 'limit')[1]).toEqual([1]);
      expect(k.ops.find(o => o[0] === 'order')[1][1]).toEqual({ ascending: false });
    }
  });
  it('an empty table or a failed read gives [] (no verdict), not a crash', async () => {
    maxDates = {};
    expect(await sb.loadLifeLenzComplianceAuditFreshness()).toEqual([]);
    expect(await sb.loadLifeLenzEmployeePerformanceFreshness()).toEqual([]);
  });
  it('streamFreshness over the probes equals the verdict over the full rows it replaces (same latestDate, staleDays, severity)', async () => {
    const asOf = new Date('2026-12-18T15:00:00Z');
    const probes = { complianceAuditFreshnessRows: await sb.loadLifeLenzComplianceAuditFreshness(), employeePerformanceFreshnessRows: await sb.loadLifeLenzEmployeePerformanceFreshness() };
    const full = { // what the old startup stages put in ds: many rows, newest one equal to the probe's value
      complianceAuditRows: [{ shiftDate: '2026-12-01' }, { shiftDate: '2026-12-16' }, { shiftDate: '2026-12-10' }],
      employeePerformanceRows: [{ periodEnd: '2026-12-17' }, { periodEnd: '2026-11-20' }] };
    const fromProbe = streamFreshness(probes, asOf).filter(s => ['complianceAudit', 'employeePerformance'].includes(s.key));
    // evaluate the OLD wiring by pointing a copy of each STREAMS entry at the full-row field
    const { STREAMS } = await import('../engine/stream-freshness.js');
    const saved = STREAMS.map(s => s.dsField);
    STREAMS.find(s => s.key === 'complianceAudit').dsField = 'complianceAuditRows';
    STREAMS.find(s => s.key === 'employeePerformance').dsField = 'employeePerformanceRows';
    const fromRows = streamFreshness(full, asOf).filter(s => ['complianceAudit', 'employeePerformance'].includes(s.key));
    STREAMS.forEach((s, i) => { s.dsField = saved[i]; });
    expect(fromProbe.length).toBe(2);
    expect(fromProbe.map(s => [s.key, s.latestDate?.toISOString(), s.staleDays, s.severity]))
      .toEqual(fromRows.map(s => [s.key, s.latestDate?.toISOString(), s.staleDays, s.severity]));
  });
  it('a stale probe still reads stale (the alarm is not lost by deferring the rows)', async () => {
    maxDates = { lifelenz_compliance_audit: '2026-11-01', lifelenz_employee_performance: '2026-11-01' };
    const ds = { complianceAuditFreshnessRows: await sb.loadLifeLenzComplianceAuditFreshness(), employeePerformanceFreshnessRows: await sb.loadLifeLenzEmployeePerformanceFreshness() };
    const out = streamFreshness(ds, new Date('2026-12-18T15:00:00Z'));
    expect(out.find(s => s.key === 'complianceAudit').severity).toBe('crit');
    expect(out.find(s => s.key === 'employeePerformance').severity).toBe('crit');
  });
  it('before the probe lands (ds field absent) there is no verdict, same as any not-yet-loaded stream', () => {
    expect(streamFreshness({ streamsLoading: false }, new Date()).some(s => s.key === 'complianceAudit')).toBe(false);
  });
});
