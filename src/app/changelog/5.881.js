// @ts-nocheck
export default {version:'5.881', date:'2026-12-02', changes:[
  '**At-A-Glance "Today\'s Movers" is no longer permanently frozen at the QSRSoft DAR ' +
  'compliance-pause date.** It now sources vs-LY sales through the Sales Ledger email feed ' +
  '(carries a real same-date LY column, never subject to that pause) and DT speed through ' +
  'LifeLenz DAR, via this app\'s own shared auto-first helpers — the same way every other ' +
  'auto-first metric degrades. The caption now says which source actually answered instead of ' +
  'implying an uninterrupted DAR feed.',
  '**Fixed a phantom `prodSales` field** that silently zeroed out the Sales Ledger side of ' +
  'two features since they shipped: At-A-Glance\'s "✓ Sales reconciled" indicator (never once ' +
  'rendered — its Ledger leg always read $0) and Smart Targets\' Sales metric fast path ' +
  '(always fell through to the heavy fetch instead of the intended instant in-memory read). ' +
  'Sales Ledger has no separate Product Net Sales column at all — both now correctly read ' +
  '`allNetSales`, the field that actually exists.',
  '**Fixed the manual DAR-upload source (`darManualRows`, now `darManualDailyRows`) silently ' +
  'returning one hour\'s sales/OEPE/R2P/etc. as if it were the full day\'s total/average** — ' +
  'it\'s raw hourly data and every metric chain reading it had no aggregation mode. Now ' +
  'pre-rolled to one row per day (sums for sales/gc, gc-weighted averages for the service-time ' +
  'fields, an exact sales÷gc recompute for avg check) before metric-source.js ever sees it, ' +
  'same pattern already proven for LifeLenz DAR.',
  '**Added a Product Sales daily total to Signals → Live Ops\' collapsed per-store row** — the ' +
  'sum of today\'s completed hours, now the first figure in the strip and in the panel\'s ' +
  'CSV/print export.',
]};
