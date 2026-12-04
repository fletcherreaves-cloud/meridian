// @ts-nocheck
export default {version:'5.904', date:'2026-12-04', changes:[
  'QSRSoft Native MCP Server connector fully authorized (owner completed OAuth sign-in) and ' +
  'exercised live for the first time -- confirmed read-only access to all 27 RKT Inc. stores ' +
  'and the server\'s 2 exposed reports (Time Slice Summary, Service Time Statistics), with a ' +
  'live sanity check against the existing `qsr_mcp_time_slice_summary`/`qsr_mcp_service_time_stats` ' +
  'tables.',
  'Found and fixed a real, silent data gap this check surfaced: `scripts/qsrsoft-mcp-pull.mjs`\'s ' +
  'field mapping guessed the wrong CSV column label for `dt_transactions` ("DT GC", which the ' +
  'server never actually renders) -- the real label is "DT Where Ordered GCs". The column had ' +
  'been NULL on 100% of rows (642/642) since the table\'s first pull; nothing in the app reads ' +
  'this table yet, so there was no user-visible symptom, but the data itself was silently missing.',
  'Fixed the label, replaced a test built on the same wrong guess with one using a real MCP ' +
  'capture, and backfilled all 642 existing rows directly against production Supabase -- ' +
  'verified 642/642 populated after, spot-checked against live server values, and confirmed no ' +
  'other column was disturbed by the targeted backfill.',
  'Full writeup: `memory/finding-qsrsoft-mcp-dt-transactions-label-fix-2026-12-04.md`.',
]};
