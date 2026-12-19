// @ts-nocheck
// Startup audit lever 3 (2026-12-18): the OPFS snapshot no longer carries the deferred fields (auditRows + the three LifeLenz people
// streams), is written as v8, and a restore IGNORES an older snapshot that still carries them (everything else restores normally).
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';

const fakeFiles = new Map();
class MockOpfsWorker {
  constructor() { this._l = []; }
  addEventListener(t, cb) { if (t === 'message') this._l.push(cb); }
  removeEventListener(t, cb) { this._l = this._l.filter(l => l !== cb); }
  postMessage(msg) {
    if (msg.cmd !== 'load') return;
    queueMicrotask(() => {
      const c = fakeFiles.get('meridian-data.json');
      const payload = c == null ? { cmd: 'load', ok: false, notFound: true } : { cmd: 'load', ok: true, buf: new TextEncoder().encode(c).buffer };
      this._l.slice().forEach(cb => cb({ data: payload }));
    });
  }
}
globalThis.Worker = MockOpfsWorker;
if (!globalThis.navigator) globalThis.navigator = {};
globalThis.navigator.storage = { getDirectory: async () => ({
  getFileHandle: async (name, opts) => {
    if (!fakeFiles.has(name) && !(opts && opts.create)) { const e = new Error('nf'); e.name = 'NotFoundError'; throw e; }
    return { createWritable: async () => { let buf = ''; return { write: async d => { buf += d; }, close: async () => { fakeFiles.set(name, buf); }, abort: async () => {} }; } };
  },
  removeEntry: async n => { fakeFiles.delete(n); },
}) };

const { opfsSave, loadDsFromIDB } = await import('../db/index.js');
beforeEach(() => fakeFiles.clear());

const ds = () => ({
  laborRows: [{ loc: '3708', date: new Date('2026-12-01'), sales: 100 }],
  auditRows: [{ loc: '3708', date: new Date('2026-12-01'), emp: 'x' }],
  complianceAuditRows: [{ loc: '3708', shiftDate: '2026-12-01' }],
  employeePerformanceRows: [{ loc: '3708', periodEnd: '2026-12-01' }],
  payrollReadinessRows: [{ loc: '3708', payPeriodStart: '2026-12-01' }],
  jobHours: [{ loc: '3708', k: 1 }],
});

describe('snapshot v8', () => {
  it('write: v8, the four deferred keys are absent (and the file is smaller for it), the rest present', async () => {
    await opfsSave(ds());
    const raw = JSON.parse(fakeFiles.get('meridian-data.json'));
    expect(raw.v).toBe(8);
    for (const k of ['audit', 'complianceAudit', 'employeePerformance', 'payrollReadiness']) expect(raw[k], k).toBeUndefined();
    expect(raw.labor.length).toBe(1); expect(raw.jobHours).toEqual([{ loc: '3708', k: 1 }]);
  });
  it('round trip: deferred fields come back empty (never restored), everything else intact', async () => {
    await opfsSave(ds());
    const r = await loadDsFromIDB();
    expect(r.labor.length).toBe(1); expect(r.jobHours).toEqual([{ loc: '3708', k: 1 }]);
    expect(r.audit).toEqual([]); expect(r.complianceAudit).toEqual([]); expect(r.employeePerformance).toEqual([]); expect(r.payrollReadiness).toEqual([]);
  });
  it('restore: an OLD v7 snapshot still carrying all four restores everything else and NONE of them (not half-restored)', async () => {
    fakeFiles.set('meridian-data.json', JSON.stringify({ v: 7,
      labor: [{ loc: '3708', _d: '2026-12-01', sales: 5 }], ops: [], ctrl: [], fob: [], peaks: [], dar: [], sched: [], qsrAct: [],
      audit: [{ loc: '3708', _d: '2026-12-01', emp: 'x' }],
      complianceAudit: [{ loc: '3708', shiftDate: '2026-12-01' }], employeePerformance: [{ loc: '3708', periodEnd: '2026-12-01' }], payrollReadiness: [{ loc: '3708' }],
      jobHours: [{ loc: '3708', k: 1 }] }));
    const r = await loadDsFromIDB();
    expect(r.labor.length).toBe(1); expect(r.jobHours).toEqual([{ loc: '3708', k: 1 }]);
    expect(r.audit).toEqual([]); expect(r.complianceAudit).toEqual([]); expect(r.employeePerformance).toEqual([]); expect(r.payrollReadiness).toEqual([]);
  });
});
