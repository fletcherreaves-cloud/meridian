// @ts-nocheck
export default {version:'6.180', date:'2026-12-16', headline:'Data Manager: Verify against export, a store-day check of the app against an Operations Report.', changes:[
  'New in Data Manager: Verify against export. Upload an Operations Report exported by day and the app lists every store-day and field where what it holds differs from the export, before anything is written. Nothing changes until you press Apply, and a before-values file downloads first so any change can be put back.',
  'Last-year columns are left out of the check on purpose, because each export chooses its own last-year basis and two honest exports of the same week do not agree there.',
]};
