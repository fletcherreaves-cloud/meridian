// @ts-nocheck
// Which emailed / watched reports the CLIENT still has to ingest on login (2026-12-17 white-screen incident, round 3).
//
// App.js's login ingest pulls the last 30 days of non-manual pending_reports (oldest 100) that this device has not seen.  On a device with
// empty localStorage -- including a phone where iOS evicted storage -- that is up to 100 workbooks parsed on the main thread after Home
// settles (measured: the fresh-device peak was ~1.05 GB, mostly this).  For the report types below the SERVER already does the same work:
// scripts/qsrsoft-email-parse.mjs's HANDLERS parse them with the SAME src/parsers functions into Supabase tables, on a rolling window
// (DAYS=4, run at least twice a day), independent of whether anyone logged in.  A report older than that window has therefore already been
// parsed by the server, and the client already loads the destination table (startup streams) or reads it on demand -- re-parsing it
// client-side only duplicates rows in ds and re-saves what the server saved.
//
// Reports newer than SERVER_SETTLED_HOURS (and every type the server does not parse: smg-voice, voice-performance, graded visits, ...) are
// still ingested by the client exactly as before, so a report the server has not had a run for yet is never missed.  36 h = the server runs at
// least twice a day (1 PM / 4 PM CT crons) plus a 30-minute heartbeat in the EOM count window, and re-parses the whole rolling window each time,
// so any report older than a day and a half has had several chances.
export const SERVER_WINDOW_DAYS = 4; // scripts/qsrsoft-email-parse.mjs: `--days` default (DAYS) -- the server re-parses everything this recent each run
export const SERVER_SETTLED_HOURS = 36;

// pending_reports.report_type values that HANDLERS in scripts/qsrsoft-email-parse.mjs parse (test-checked against that object), mapped to
// the table the server writes -- and, in the second field, how the client gets that data without the ingest.
export const SERVER_PARSED = Object.freeze({
  'sales-ledger':     ['sales_ledger_daily',     'startup T1 loadSalesLedger -> ds.salesLedgerRows'],
  'daily-glimpse':    ['daily_glimpse_daily',    'startup T1 loadGlimpse -> ds.glimpseRows'],
  'cash-sheet':       ['cash_sheet_daily',       'startup T1 loadCash -> ds.cashRows'],
  'labor':            ['labor_analysis_daily',   'startup loadLaborAnalysisDaily merged into ds.laborRows'],
  'labor-exceptions': ['labor_exceptions_daily', 'startup loadLaborExceptionsDaily -> ds.exceptionRows'],
  'ops_report':       ['ops_rows',               'startup T3 loadOpsRows -> ds.opsRows'],
  'fob-contributors': ['qsr_fob',                'startup T2 loadQsrFob -> ds.qsrFobRows'],
  'purchase-ledger':  ['fob_rows',               'startup T3 loadFobRows -> ds.fobRows'],
  'onhand':           ['qsr_onhand',             'on demand: loadQsrOnHand (EOM / weekly-count panels); ds.onHandRows is only a session gap-fill'],
  'variance':         ['qsr_variance_stat',      'on demand: loadQsrVarianceStat (EOM panels); ds.varianceRows is only a session gap-fill'],
  'dar-manual':       ['qsr_dar_manual',         'on demand: loadDarManual -> ds.darManualDailyRows (lazy fill)'],
  'pmix-manual':      ['qsr_pmix_manual',        'on demand: loadPmixManual (lazy fill)'],
  'register-audit':   ['audit_rows',             'on demand: loadAuditRows (lazy fill)'],
});

export function serverParsedBefore(now = Date.now()) {
  return new Date(now - SERVER_SETTLED_HOURS * 3600000).toISOString();
}

// PostgREST `or=` filter that keeps everything EXCEPT a server-parsed type older than the server window.  Applied in the query (not after
// the fetch) because the query is `order uploaded_at asc limit 100`: filtering afterwards would let 100 skippable old rows starve the
// newer reports that still need the client.
export function emailIngestOrFilter(now = Date.now()) {
  return `report_type.not.in.(${Object.keys(SERVER_PARSED).join(',')}),uploaded_at.gte.${serverParsedBefore(now)}`;
}

// The same decision as a pure function (tests, and a belt-and-braces re-check on the fetched rows).
export function needsClientIngest(rec, now = Date.now()) {
  if (!rec) return false;
  if (!Object.prototype.hasOwnProperty.call(SERVER_PARSED, rec.report_type)) return true;
  const t = Date.parse(rec.uploaded_at);
  if (isNaN(t)) return true;                       // unknown age: ingest, as before
  return t >= now - SERVER_SETTLED_HOURS * 3600000;
}
