// @ts-nocheck
import { describe, it, expect } from 'vitest';
import fs from 'fs';

// The engine tests prove the diff is right; these prove it is reachable: the panel exists, uses the SAME parsers and
// loaders the upload path uses, never writes before Apply, and Data Manager actually mounts it.
describe('verify against export: wiring', () => {
  const view = fs.readFileSync('src/views/export-verify.js', 'utf8');
  const dm = fs.readFileSync('src/views/analytics.js', 'utf8');

  it('exports a panel component', async () => {
    const m = await import('../views/export-verify.js');
    expect(typeof m.ExportVerifyPanel).toBe('function');
  });

  it('uses the upload path\'s own parsers, loaders and savers for all three Operations Report tables', () => {
    for (const fn of ['parseCtrlData', 'parseOpsData', 'parseOpsSalesData', 'loadCtrlRows', 'loadOpsRows', 'loadOpsSalesDaily', 'saveCtrlRows', 'saveOpsRows', 'saveOpsSalesRows']) {
      expect(view).toContain(fn);
    }
  });

  it('refuses a period-summary export, and writes only inside apply()', () => {
    expect(view).toContain('opsReportIsDaily');
    const before = view.slice(0, view.indexOf('const apply = async'));
    expect(before).not.toMatch(/\.save\(/);
  });

  it('downloads before-values before it saves', () => {
    const body = view.slice(view.indexOf('const apply = async'));
    expect(body.indexOf('downloadJson(')).toBeGreaterThan(-1);
    expect(body.indexOf('downloadJson(')).toBeLessThan(body.indexOf('t.save('));
  });

  it('apply() files the export as the newest Operations Report so the 30-minute re-read keeps the correction', () => {
    const body = view.slice(view.indexOf('const apply = async'));
    expect(body).toContain("uploadReportFile(res.file, 'ops_report')");
    expect(body.indexOf('t.save(')).toBeLessThan(body.indexOf('uploadReportFile('));
  });

  it('Data Manager lazy-loads the panel and has the button', () => {
    expect(dm).toContain("import('./export-verify.js')");
    expect(dm).toContain('btn-verify-against-export');
    expect(dm).toMatch(/showVerify&&h\(React\.Suspense/);
  });
});
