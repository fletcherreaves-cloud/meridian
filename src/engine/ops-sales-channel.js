// @ts-nocheck
// ops_sales_daily (ds.opsSalesRows, the Operations Report Sales sheet) -> the channel row shape At A Glance's Digital
// Sales tile already merges (the emailed Sales Ledger's: dtSales/dtGC, bfSales/bfGC, ...). Lives in the engine layer
// on purpose: reading a raw row set is that layer's job, and src/__tests__/ratchet-raw-metric-rows-wide.test.js keeps
// screens from growing new direct reads. QSRSoft re-wire 2/3, 2026-12-17: qsr_sales_mix froze 2026-11-17 and the Ledger
// email lags a day; this stream carries the same channel $ and GC (Nov 1-16: 100% match on 433 store-days, service role).
export function opsSalesChannelRows(ds) {
  return ((ds && ds.opsSalesRows) || []).map(r => ({
    loc: r.loc, date: r.date, sales: r.productSales, allNetSales: r.allNetSales,
    dtSales: r.dtSales, dtGC: r.dtGc, bfSales: r.bfSales, bfGC: r.bfGc,
    delivSales: r.delivSales, delivGC: r.delivGc, mopSales: r.mopSales, mopGC: r.mopGc,
    kioskSales: r.kioskSales, kioskGC: r.kioskGc, eatInSales: r.eatInSales, eatInGC: r.eatInGc,
  }));
}
