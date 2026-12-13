// @vitest-environment happy-dom
// @ts-nocheck
// Found 2026-12-13: src/app/App.js's browser-upload cloud-sync path tagged pending_reports rows
// with detectType()'s own raw type string ('dar'/'pmix'), but scripts/qsrsoft-email-parse.mjs's
// HANDLERS object -- the only consumer of these rows for these two types, since neither has a
// direct client-side save function -- only recognizes 'dar-manual'/'pmix-manual'. The processor
// queries `.in('report_type', Object.keys(HANDLERS))`, so a mistagged row is never even
// selected: not attempted, not errored, just silently invisible forever. Measured live: 23
// browser-uploaded DAR files sat in pending_reports for days, 0 ever processed, before this fix
// and a one-off data correction of the already-stuck rows.
import { describe, it, expect } from 'vitest';
import { cloudSyncReportTypeFor } from '../app/App.js';

describe('cloudSyncReportTypeFor (dispatch, 2026-12-13)', () => {
  it('maps the two types with no direct-save path to their real HANDLERS key', () => {
    expect(cloudSyncReportTypeFor('dar')).toBe('dar-manual');
    expect(cloudSyncReportTypeFor('pmix')).toBe('pmix-manual');
  });

  it('passes every other detectType() type straight through unchanged', () => {
    // These already save directly client-side (ops/ctrl/labor/fob/register-audit/etc.) and are
    // not HANDLERS keys at all -- the cloud-sync row is purely for cross-device file discovery,
    // so their raw detectType() string is the correct tag.
    for (const t of ['ops_report', 'combined', 'register', 'trends', 'records', 'shiftmgr', 'unknown']) {
      expect(cloudSyncReportTypeFor(t)).toBe(t);
    }
  });
});
