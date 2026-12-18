// @ts-nocheck
export default {version:'6.241', date:'2026-12-17', headline:'Product outages and the menu price book now load from your own all-store exports.', changes:[
  'The Reported Product Outage export and the RFM Price Comparison export drop in the watched folder or Data Manager and land in the same outage and price-book tables the retired QSRSoft pulls filled, so the Pricing Engine reads them unchanged.',
  'Outages key on store, item and outage time, so a re-export upserts and a later file closes a row an earlier one left open; a stale file never re-opens a restored outage. The price book unpivots the wide per-store layout into one row per store and item for the snapshot date in the filename.',
  'The per-store Inventory Summary and Usage export is now recognized by the watched-folder router (its writer is the separate manual Inventory Summary change).',
]};
