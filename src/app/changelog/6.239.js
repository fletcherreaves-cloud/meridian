// @ts-nocheck
export default {version:'6.239', date:'2026-12-17', headline:'Month-end transfers, waste and raw item history now load from your own exports instead of the retired QSRSoft pulls.', changes:[
  'Four manual exports (Transfer Report, Raw Waste and Promo Detail, Completed Waste Detail, Raw Item) drop in the watched folder or Data Manager and land in their own tables, one store per file. The frozen pull tables are untouched.',
  'The EOM Change Monitor and Diagnose now read transfers and raw item event history for dates after the pull stopped, merged with the older rows in one shape. Re-uploading the same store and range replaces it; a newer report for an overlapping range wins.',
  'Waste exports are period totals with no day, time or manager, so they appear as an informational waste-by-item line and never feed the spike, session or per-manager waste checks.',
]};
