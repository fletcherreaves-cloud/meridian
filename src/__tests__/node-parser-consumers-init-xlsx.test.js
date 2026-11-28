// @ts-nocheck
// src/parsers/index.js holds its OWN module-level `let XLSX = null`, populated only when a caller
// awaits ensureParsersXLSXReady(). In the browser App.js's handleFiles does that. A Node script
// that imports a parser and skips it gets `Cannot read properties of null (reading 'utils')` on the
// first sheet_to_json -- and, because each file is parsed inside a try/catch, that surfaces as a
// per-file warning rather than a crash.
//
// That is not hypothetical: scripts/qsrsoft-email-parse.mjs did exactly this from 2026-08-13
// (v5.006/#248, 2026-08-12, moved XLSX behind a lazy loader for the entry-chunk budget) to
// 2026-08-20 -- eight days. All three
// emailed streams -- sales_ledger_daily, daily_glimpse_daily, cash_sheet_daily -- went stale while
// the workflow reported SUCCESS on 15-of-15 failures. Found only because a per-stream freshness
// banner surfaced it in the UI.
//
// Importing its own `xlsx` package does NOT satisfy the contract: that binding is local to the
// importing file, while the parsers keep a separate handle. This asserts the contract statically
// across every script, so the next Node consumer of these parsers cannot reintroduce it.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '../../scripts');

// Parser exports whose implementations reach XLSX.utils.* -- importing any of these obliges the
// caller to await ensureParsersXLSXReady() first.
const XLSX_BACKED = [
  'parseSalesLedger', 'parseDailyGlimpse', 'parseCashSheet', 'parsePMixData',
  'parseSMGFullScale', 'parseYearlyTargets', 'parseProjectionsFile', 'sniffSheetType',
];
// Same contract, but for src/parsers/inventory-parse.js's OWN separate lazy XLSX handle
// (ensureInventoryXLSXReady) -- a different module-level `let XLSX = null` from parsers/index.js's,
// so awaiting one does NOT ready the other. parseOnHandData/parseVarianceData (added 2026-11-28 for
// the local-watcher ingest, scripts/qsrsoft-email-parse.mjs) reach XLSX.utils.* exactly like the
// index.js-backed functions above; detectOnHandWorkbook/detectVarianceWorkbook deliberately do NOT
// (see memory/finding-onhand-variance-manual-upload-2026-11-28.md's cross-module-bug section) so
// they are not listed here.
const INVENTORY_XLSX_BACKED = ['parseInventoryData', 'parseOnHandData', 'parseVarianceData'];

function scriptsImportingFrom(modulePathFragment, backedFns) {
  return readdirSync(SCRIPTS)
    .filter(f => f.endsWith('.mjs') || f.endsWith('.js'))
    .map(f => ({ file: f, src: readFileSync(join(SCRIPTS, f), 'utf8') }))
    .filter(({ src }) => new RegExp(`from\\s+['"][^'"]*${modulePathFragment}['"]`).test(src))
    .filter(({ src }) => backedFns.some(fn => new RegExp(`\\b${fn}\\b`).test(src)));
}

describe('Node scripts using src/parsers must initialise the parsers\' lazy XLSX handle', () => {
  const consumers = scriptsImportingFrom('parsers\\/index\\.js', XLSX_BACKED);

  it('finds at least one such script (guard against the detector silently matching nothing)', () => {
    expect(consumers.length).toBeGreaterThan(0);
  });

  it.each(consumers.map(c => c.file))('%s awaits ensureParsersXLSXReady()', (file) => {
    const src = consumers.find(c => c.file === file).src;
    expect(src).toMatch(/ensureParsersXLSXReady/);
    // Must be awaited, not merely imported -- importing it does nothing on its own.
    expect(src).toMatch(/await\s+ensureParsersXLSXReady\s*\(/);
  });
});

describe('Node scripts using src/parsers/inventory-parse.js must initialise ITS OWN lazy XLSX handle', () => {
  const consumers = scriptsImportingFrom('parsers\\/inventory-parse\\.js', INVENTORY_XLSX_BACKED);

  it('finds at least one such script (guard against the detector silently matching nothing)', () => {
    expect(consumers.length).toBeGreaterThan(0);
  });

  it.each(consumers.map(c => c.file))('%s awaits ensureInventoryXLSXReady()', (file) => {
    const src = consumers.find(c => c.file === file).src;
    expect(src).toMatch(/ensureInventoryXLSXReady/);
    expect(src).toMatch(/await\s+ensureInventoryXLSXReady\s*\(/);
  });
});
