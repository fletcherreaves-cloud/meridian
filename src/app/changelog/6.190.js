// @ts-nocheck
export default {version:'6.190', date:'2026-12-16', headline:'The daily speed pull now catches up when yesterday is missing.', changes:[
  'Measured 2026-12-15/16: the MCP speed pull\'s GitHub tick landed about 18 hours late, and its 24-hour cadence gate then skipped the run, '
  + 'so Dec 15 never reached qsr_mcp_service_time_stats or qsr_mcp_time_slice_summary until a hand-run.',
  'Fix: scripts/qsrsoft-mcp-pull.mjs runs when yesterday is missing from either speed table, even inside its 24-hour cadence (a pause still wins), '
  + 'and counts business days in Central time with the 4 AM cutover instead of UTC (scripts/lib/count-window.mjs).',
  'A pg_cron backstop (supabase/schema-external-heartbeat-qsrsoft-mcp-pull-2026-12-16.sql) is written but not applied; it needs the owner\'s go-ahead.',
  'The DAR re-upload half of the original Dec 15 fix shipped separately as v6.187 (#2509).',
]};
