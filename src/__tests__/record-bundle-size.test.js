// @ts-nocheck
// scripts/record-bundle-size.mjs — buildEntry() is the pure measure→entry step (no real vite
// build, no filesystem) extracted so this is testable with fixture vite output + HTML, matching
// bundle-budget-parse.test.js's own fixtures.
import { describe, it, expect } from 'vitest';
import { buildEntry } from '../../scripts/record-bundle-size.mjs';

const VITE_OUTPUT = `
dist/assets/index-abc123.js  469.36 kB │ gzip: 145.20 kB
dist/assets/vendor-def456.js 300.00 kB │ gzip: 100.00 kB
`;
const HTML = `<link rel="modulepreload" href="/assets/vendor-def456.js">
<script type="module" src="/assets/index-abc123.js"></script>`;

describe('buildEntry', () => {
  it('produces a log entry with the real eager/entry KB and the passed-through date/buildId/budget', () => {
    const entry = buildEntry({ viteOutput: VITE_OUTPUT, html: HTML, budgetKB: 850, date: '2026-12-10', buildId: 'abc1234' });
    expect(entry).toEqual({ date: '2026-12-10', buildId: 'abc1234', eagerKB: 245.2, entryKB: 145.2, budgetKB: 850 });
  });

  it('throws rather than silently recording a wrong number when the reporter format is unrecognized', () => {
    expect(() => buildEntry({ viteOutput: 'no matching lines', html: HTML, budgetKB: 850, date: '2026-12-10', buildId: 'x' }))
      .toThrow(/gzip/i);
  });
});
