// @ts-nocheck
// Item 3, UI/UX review 2026-12-15: "a 'Data Incomplete' banner names a raw internal table name
// to end users." shell.js's DataErrorBanner renders `errs.map(x => x.label)` directly from
// `_recordDataError`'s entry — several `_pagedParallel({ ... label: ... })` call sites in
// src/lib/supabase.js passed the raw Supabase table name (or a raw camelCase field name)
// straight through as that label with no translation at all: 'qsr_fob', 'qsr_onhand',
// 'peaks_rows', 'audit_rows', 'lifelenz_shift_pay', 'qsr_product_mix',
// 'qsr_sales_quarter_hour', 'vlhGuideHours'.
//
// Reuses dispatch-paged-parallel-page-retry-2026-11-15.test.js's own mock shape (the only way
// to force every page of a _pagedParallel read to fail deterministically) and reads the real
// `_recordDataError` registry (dataLoadErrors()) rather than window events — this suite's
// default environment is 'node', and _recordDataError already falls back to an in-memory
// registry there (see its own "non-browser context" comment).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __fakeConfig = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const cfg = __fakeConfig[table] || { rows: [] };
      const builder = {
        select(_cols, opts) { builder._headMode = !!(opts && opts.head); return builder; },
        gte() { return builder; }, lt() { return builder; }, in() { return builder; }, order() { return builder; },
        eq() { return builder; },
        range() {
          return Promise.resolve({ data: null, error: { message: 'canceling statement due to statement timeout', code: '57014' } });
        },
        then(resolve, reject) {
          const result = cfg.countError
            ? { count: null, error: cfg.countError, data: null }
            : { count: cfg.rows.length, error: null, data: null };
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return builder;
    },
  }),
}));

let loadQsrFob, loadAuditRows, loadQsrOnHand, dataLoadErrors, clearDataLoadErrors;
beforeEach(async () => {
  vi.resetModules();
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  ({ loadQsrFob, loadAuditRows, loadQsrOnHand, dataLoadErrors, clearDataLoadErrors } = await import('../lib/supabase.js'));
  clearDataLoadErrors();
});
afterEach(() => { vi.unstubAllEnvs(); });

const row = (i) => ({ loc: '0010422', date: new Date(2026, 0, 1 + i).toISOString().slice(0, 10) });

describe('DATA INCOMPLETE banner source labels are plain English, never a raw table/field name', () => {
  it('loadQsrFob: a fully-failed read records "Food cost (FOB)", not "qsr_fob"', async () => {
    __fakeConfig.qsr_fob = { rows: [row(0)], countError: null };
    await loadQsrFob({ daysBack: 30 });
    const errs = dataLoadErrors();
    expect(errs.length).toBeGreaterThan(0);
    expect(errs[0].label).toBe('Food cost (FOB)');
    expect(errs[0].label).not.toBe('qsr_fob');
  });

  it('loadAuditRows: records "Register audit", not "audit_rows"', async () => {
    __fakeConfig.audit_rows = { rows: [row(0)], countError: null };
    await loadAuditRows(30);
    const errs = dataLoadErrors();
    expect(errs.length).toBeGreaterThan(0);
    expect(errs[0].label).toBe('Register audit');
    expect(errs[0].label).not.toBe('audit_rows');
  });

  it('loadQsrOnHand: records "On-hand inventory", not "qsr_onhand"', async () => {
    __fakeConfig.qsr_onhand = { rows: [row(0)], countError: null };
    await loadQsrOnHand({});
    const errs = dataLoadErrors();
    expect(errs.length).toBeGreaterThan(0);
    expect(errs[0].label).toBe('On-hand inventory');
    expect(errs[0].label).not.toBe('qsr_onhand');
  });

  it('none of the registered labels from these three loaders contain a raw snake_case table name', () => {
    // Static guard against regressing back to `label: 'qsr_fob'`-style literals in the source —
    // belt-and-braces alongside the three behavioral tests above.
    const fs = require('node:fs');
    const src = fs.readFileSync(new URL('../lib/supabase.js', import.meta.url), 'utf8');
    for (const raw of ['qsr_fob', 'qsr_onhand', 'peaks_rows', 'audit_rows', 'lifelenz_shift_pay', 'qsr_product_mix', 'qsr_sales_quarter_hour']) {
      expect(src).not.toMatch(new RegExp(`label:\\s*'${raw}'`));
    }
  });
});
