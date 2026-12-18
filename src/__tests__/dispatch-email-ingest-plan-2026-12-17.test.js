// @ts-nocheck
// White-screen incident 2026-12-17, round 3: a fresh device re-parsed up to 100 stored reports after Home settled.  For types the SERVER
// already parses (scripts/qsrsoft-email-parse.mjs HANDLERS, rolling 4-day window, run at least twice a day), reports older than that window are
// already in their Supabase tables, so the client no longer fetches/parses/re-saves them.  What is still ingested must not change.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { SERVER_PARSED, SERVER_WINDOW_DAYS, SERVER_SETTLED_HOURS, needsClientIngest, emailIngestOrFilter, serverParsedBefore } from '../engine/email-ingest-plan.js';

// HANDLERS is read from the script's source: importing it would run its env checks / process.exit (it is a CLI).
const _src = readFileSync('scripts/qsrsoft-email-parse.mjs', 'utf8');
const HANDLERS = {};
for (const m of _src.slice(_src.indexOf('export const HANDLERS')).matchAll(/^\s+'([a-z_-]+)':\s*\{\s*table:\s*'([a-z_]+)'/gm)) HANDLERS[m[1]] = { table: m[2] };

const NOW = Date.parse('2026-12-17T18:00:00Z');
const ago = d => new Date(NOW - d * 86400000).toISOString();
const hoursAgo = h => new Date(NOW - h * 3600000).toISOString();

describe('the skip list is exactly what the server parses, into the table the server writes', () => {
  it('every skipped type is a HANDLERS key and names that handler\'s own table', () => {
    for (const [type, [table]] of Object.entries(SERVER_PARSED)) {
      expect(HANDLERS[type], `${type} has a server handler`).toBeTruthy();
      expect(HANDLERS[type].table, `${type} -> table`).toBe(table);
    }
  });
  it('the window matches the server script\'s own default (--days)', () => {
    expect(readFileSync('scripts/qsrsoft-email-parse.mjs', 'utf8')).toMatch(new RegExp(`: ${SERVER_WINDOW_DAYS}; \\}\\)\\(\\);`));
  });
  it('the client still has a way to read each skipped type\'s data (startup stream or on-demand loader)', () => {
    const SB = readFileSync('src/lib/supabase.js', 'utf8'), APP = readFileSync('src/app/App.js', 'utf8');
    const loaders = { 'sales-ledger': 'loadSalesLedger', 'daily-glimpse': 'loadGlimpse', 'cash-sheet': 'loadCash', labor: 'loadLaborAnalysisDaily',
      'labor-exceptions': 'loadLaborExceptionsDaily', ops_report: 'loadOpsRows', 'fob-contributors': 'loadQsrFob', 'purchase-ledger': 'loadFobRows',
      onhand: 'loadQsrOnHand', variance: 'loadQsrVarianceStat', 'dar-manual': 'loadDarManual', 'pmix-manual': 'loadPmixManual', 'register-audit': 'loadAuditRows' };
    expect(Object.keys(loaders).sort()).toEqual(Object.keys(SERVER_PARSED).sort());
    for (const fn of Object.values(loaders)) expect(new RegExp(`export (async )?function ${fn}\\b`).test(SB), fn).toBe(true);
    for (const fn of ['loadSalesLedger', 'loadGlimpse', 'loadCash', 'loadLaborAnalysisDaily', 'loadLaborExceptionsDaily', 'loadOpsRows', 'loadQsrFob', 'loadFobRows'])
      expect(APP, `${fn} is called at startup`).toMatch(new RegExp(`${fn}\\(`));
  });
});

describe('needsClientIngest -- only server-parsed types older than the server window are skipped', () => {
  it('recent server-parsed reports (the server may not have reached them yet) are still ingested', () => {
    for (const type of Object.keys(SERVER_PARSED)) expect(needsClientIngest({ report_type: type, uploaded_at: ago(1) }, NOW), type).toBe(true);
    expect(needsClientIngest({ report_type: 'onhand', uploaded_at: hoursAgo(SERVER_SETTLED_HOURS - 1) }, NOW)).toBe(true);
    expect(needsClientIngest({ report_type: 'onhand', uploaded_at: hoursAgo(SERVER_SETTLED_HOURS + 1) }, NOW)).toBe(false);
    expect(SERVER_SETTLED_HOURS).toBeLessThanOrEqual(SERVER_WINDOW_DAYS * 24);   // never trust the server beyond what it re-parses each run
  });
  it('old server-parsed reports are skipped', () => {
    for (const type of Object.keys(SERVER_PARSED)) expect(needsClientIngest({ report_type: type, uploaded_at: ago(10) }, NOW), type).toBe(false);
  });
  it('types the server does not parse are ALWAYS ingested, however old', () => {
    for (const type of ['smg-voice', 'voice-performance', 'conversion-efficiency', 'oil-efficiency', 'unknown', undefined, null])
      expect(needsClientIngest({ report_type: type, uploaded_at: ago(25) }, NOW), String(type)).toBe(true);
  });
  it('an unreadable age is ingested (as before)', () => {
    expect(needsClientIngest({ report_type: 'onhand', uploaded_at: 'garbage' }, NOW)).toBe(true);
    expect(needsClientIngest({ report_type: 'onhand' }, NOW)).toBe(true);
  });
  it('the query filter and the pure rule agree on the cutoff', () => {
    const f = emailIngestOrFilter(NOW);
    expect(f).toContain(`uploaded_at.gte.${serverParsedBefore(NOW)}`);
    expect(f).toMatch(/^report_type\.not\.in\.\(sales-ledger,/);
    expect(Date.parse(serverParsedBefore(NOW))).toBe(NOW - SERVER_SETTLED_HOURS * 3600000);
  });
});

describe('App wiring (regex: App() cannot be mounted here)', () => {
  const APP = readFileSync('src/app/App.js', 'utf8');
  it('the ingest query applies the filter before ordering/limit, and re-checks the fetched rows', () => {
    expect(APP).toMatch(/\.or\(emailIngestOrFilter\(\)\)\s*\n\s*\.order\('uploaded_at',\{ascending:true\}\)\s*\n\s*\.limit\(100\)/);
    expect(APP).toMatch(/!emailSynced\.has\(String\(r\.id\)\)&&needsClientIngest\(r\)/);
    expect(APP).toMatch(/\.select\('id,filename,storage_path,report_type,uploaded_at'\)/);
  });
  it('the manual cross-device sync gets the same skip (server HANDLERS have no source filter), in the query and on the rows', () => {
    expect(APP).toMatch(/\.eq\('source','manual'\)\s*\n\s*\.gte\('uploaded_at',cutoff\)[\s\S]*?\.or\(emailIngestOrFilter\(\)\)\s*\n\s*\.order\('uploaded_at',\{ascending:true\}\)\s*\n\s*\.limit\(50\)/);
    expect(APP).toMatch(/&&needsClientIngest\(f\)\);/);
    expect(readFileSync('scripts/qsrsoft-email-parse.mjs', 'utf8')).not.toMatch(/\.eq\('source'/);   // the server really does not filter by source
  });
  it('background handleFiles yields to the main thread between files', () => {
    expect(APP).toMatch(/if\(isBackground\) await new Promise\(r=>setTimeout\(r,0\)\);/);
  });
});
