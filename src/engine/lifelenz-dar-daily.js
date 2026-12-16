// @ts-nocheck
// Rolls up LifeLenz DAR's hourly rows (src/lib/supabase.js's loadLifeLenzDar) into one row per
// (loc, dt) -- the shape metric-source.js's METRIC_SOURCES srcs chains need (one row per day,
// not per hour, matching qsrActSummaryRows' own grain).
//
// Owner decision 2026-11-18 (practicality over a full field-by-field reconciliation project):
// use LifeLenz DAR for sales/gc/speed-of-service/labor% as-is, with a UI disclaimer covering
// the small, known variance against QSRSoft rather than holding every field to the same
// real-vs-real bar `sales` got (see memory/finding-lifelenz-dar-schema-2026-11-17.md).
//
// Still never averages an average, though -- "practical" isn't "wrong":
//   - netSales / transactions / actualPunchHours: straight sums (exact).
//   - avgDtServiceTime / avgFcServiceTime / avgMfyServiceTime: transaction-weighted daily
//     average, not a naive mean-of-hours -- LifeLenz exposes no per-station (DT/FC/MFY)
//     transaction count to weight by exactly, so overall hourly `transactions` is the best
//     available proxy weight. An approximation, not an exact figure; flagged in the UI
//     disclaimer, not just this comment.
//   - labourPercentageOfSales: net-sales-weighted daily average -- this one IS exact, not an
//     approximation: weighting a per-hour %-of-sales by that hour's sales exactly recovers
//     Σ(laborDollar)/Σ(sales) for the day, since laborDollar_hour = pct_hour × sales_hour.
//     Stored as a FRACTION (0-1), matching this app's laborPct convention -- LifeLenz's wire
//     value is a percent (e.g. 45.5, not 0.455), divided by 100 here, once, at the source.
// 🔴 Added 2026-12-15 (dec: "take care of the problem"): each daily row now carries `date` (the
// same 'YYYY-MM-DD' as `dt`) plus `hours` (how many hourly rows were rolled into it).
//  - `date`: metric-source.js's _srcIdx/_srcDates skip any row without `date`, and this
//    aggregate only ever emitted `dt`, so EVERY lifelenzDarDailyRows leg (sales, gc, oepe, r2p,
//    kvst, laborPct, actHrs) silently resolved to nothing in the live app. `dt` is kept so
//    existing readers don't change.
//  - `hours` / lifelenzDayComplete: a LifeLenz day is a partial stream on most post-pause days
//    (measured 2026-12-15, memory/finding-dar-fallback-per-date-completeness-2026-12-15.md: 336
//    of 672 expected store-hours on 12-07, $132K of a true $297K). With `date` fixed, an
//    incomplete day would otherwise START winning chains and understate them, so a row only
//    counts when ~98% of the day's 24 hours are present -- the same 98% rule as
//    withDarAutoFallback's llComplete (src/lib/supabase.js), applied per store-day instead of
//    district-wide. Rows with no `hours` field (hand-built fixtures) are trusted.
export const LIFELENZ_DAY_MIN_HOURS = Math.floor(24 * 0.98);
export const lifelenzDayComplete = (r) => !(r && r.hours != null) || r.hours >= LIFELENZ_DAY_MIN_HOURS;

export function aggregateLifelenzDarDaily(hourlyRows) {
  const byKey = new Map();
  for (const r of (hourlyRows || [])) {
    if (!r || !r.loc || !r.dt) continue;
    const key = `${r.loc}|${r.dt}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        loc: r.loc, dt: r.dt, hours: 0, netSales: 0, transactions: 0, actualPunchHours: 0,
        _dtTimeWeighted: 0, _dtWeight: 0,
        _fcTimeWeighted: 0, _fcWeight: 0,
        _mfyTimeWeighted: 0, _mfyWeight: 0,
        _laborPctWeighted: 0, _laborWeight: 0,
      });
    }
    const a = byKey.get(key);
    a.hours += 1;
    const trans = r.transactions || 0;
    const sales = r.netSales || 0;
    a.netSales += sales;
    a.transactions += trans;
    a.actualPunchHours += r.actualPunchHours || 0;
    if (r.avgDtServiceTime != null && trans > 0) { a._dtTimeWeighted += r.avgDtServiceTime * trans; a._dtWeight += trans; }
    if (r.avgFcServiceTime != null && trans > 0) { a._fcTimeWeighted += r.avgFcServiceTime * trans; a._fcWeight += trans; }
    if (r.avgMfyServiceTime != null && trans > 0) { a._mfyTimeWeighted += r.avgMfyServiceTime * trans; a._mfyWeight += trans; }
    if (r.labourPercentageOfSales != null && sales > 0) { a._laborPctWeighted += (r.labourPercentageOfSales / 100) * sales; a._laborWeight += sales; }
  }
  return [...byKey.values()].map(a => ({
    loc: a.loc, dt: a.dt, date: a.dt, hours: a.hours,
    netSales: a.netSales, transactions: a.transactions, actualPunchHours: a.actualPunchHours,
    avgDtServiceTime: a._dtWeight > 0 ? a._dtTimeWeighted / a._dtWeight : null,
    avgFcServiceTime: a._fcWeight > 0 ? a._fcTimeWeighted / a._fcWeight : null,
    avgMfyServiceTime: a._mfyWeight > 0 ? a._mfyTimeWeighted / a._mfyWeight : null,
    labourPercentageOfSales: a._laborWeight > 0 ? a._laborPctWeighted / a._laborWeight : null,
  }));
}
