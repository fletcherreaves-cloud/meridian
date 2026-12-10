// @ts-nocheck
export default {version:'6.059', date:'2026-12-10', changes:[
  'Fixed the AI Insights "Weekly Sales Avg" reconciliation gap (owner-reported, Atoka: sheet ' +
  '$91,427/wk vs live $87,463/wk, a 4.3% gap). Root cause: compute6wk() in src/engine/forecast.js ' +
  'computed avgSales/avgCheck/weeklySales/t2w by filtering ds.laborRows directly -- the manual-' +
  'upload-only array, last-resort-fill per the standing Auto/emailed-first rule -- instead of ' +
  'going through the same auto-first metric-source.js chain (M()) that every other field in this ' +
  'function already uses. A store with a stale or missing manual upload held an outdated sales ' +
  'figure here while every sibling metric had already moved on to live auto-pulled data. All four ' +
  'fields now route through metricAvg/metricSeries\'s auto-first chains, same as the rest of the ' +
  'function.',
]};
