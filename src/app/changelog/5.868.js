// @ts-nocheck
export default {version:'5.868', date:'2026-11-30', changes:[
  '**QSRSoft Native MCP Server data wired into real metric chains (OEPE/KVS/R2P)** — the ' +
  'follow-on to recovering the connection\'s dead OAuth refresh token (previous entry). New ' +
  'loaders `loadQsrMcpTimeSliceSummary`/`loadQsrMcpServiceTimeStats` plus a watermark delta-' +
  'sync eager-load stage feed `qsr_mcp_time_slice_summary`/`qsr_mcp_service_time_stats` into ' +
  'the app for the first time. Before trusting either in a live chain, diffed MCP\'s numbers ' +
  'against the already-trusted emailed Daily Glimpse stream for Nov 28-29 (53 matched store-' +
  'days): `all_net_sales` matched exactly, and the diff caught a real field-naming trap before ' +
  'it shipped — MCP\'s own `oepe` column is the WITH-park value, not the no-park value this ' +
  'app\'s `oepe` metric is defined as; the correct field is `oepe_no_park`. `oepe`/`kvst`/`r2p` ' +
  'now each gain a `qsrMcpServiceTimeStatsRows` source, ranked right after the DAR-derived ' +
  'source — a real backstop for the window the credential-login DAR pull is paused for ' +
  'compliance, deferring to a live DAR day when one exists. `park`/`kvsHealthy` and the Movers ' +
  'strip\'s vs-LY math are deliberately NOT wired this pass (unvalidated mapping / needs its ' +
  'own design). Full diff results + field mappings: ' +
  '`memory/finding-qsrsoft-mcp-panel-wiring-2026-11-30.md`.',
]};
