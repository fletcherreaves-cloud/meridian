// @ts-nocheck
// Rolls up the manual DAR-upload's hourly rows (src/lib/supabase.js's loadDarManual, fed by
// src/parsers/index.js's parseDARData) into one row per (loc, dt) -- the shape metric-source.js's
// METRIC_SOURCES srcs chains actually need (one row per day, matching qsrActSummaryRows'/
// lifelenzDarDailyRows' own grain), not the raw per-hour grain qsr_dar_manual is stored at.
//
// 🔴 Found 2026-12-02, while wiring the At-A-Glance Movers strip through metric-source.js's
// shared metricDaily() -- metric-source.js's 'sales'/'gc'/'oepe'/'r2p'/'avgCheck' chains already
// read `darManualRows` directly, with no `aggMode` (the srcs tuple's optional 4th element,
// 'sum' or the default 'first'). `_resolveLeg`'s default 'first' mode is "first row that has a
// real value wins" -- correct for a source that's already one row per (loc,date), but
// `darManualRows` is raw HOURLY (one row per loc+date+hour, same grain as `qsr_dar_manual`
// itself), so whenever it ends up being the leg that answers for a day, the chain silently
// returned just ONE HOUR's sales/oepe/etc., mislabeled as the day's total/average. This mirrors
// EXACTLY the problem aggregateLifelenzDarDaily (src/engine/lifelenz-dar-daily.js) already
// solved for LifeLenz -- this file is the same fix for the manual-upload source. See
// memory/finding-dar-manual-daily-aggregation-2026-12-02.md.
//
// Never averages an average, though -- same standing rule as the LifeLenz rollup:
//   - sales / gc: straight sums (exact).
//   - check (avg check): recomputed as sumSales/sumGc directly, not a weighted average of the
//     hourly `check` field -- exact, since avg check IS sales÷gc by definition.
//   - oepe / oepePk / r2p / ctp: gc-weighted daily average. parseDARData's manual-upload shape
//     carries no per-station transaction count (no DT/FC car count at all, unlike LifeLenz's
//     own `transactions` or QSRSoft's dt_trans_cnt/fc_trans_cnt) -- `gc` (guest count) is the
//     best available per-hour volume proxy to weight by, same "best available, not exact"
//     tradeoff aggregateLifelenzDarDaily's own header comment already documents for its three
//     service-time fields.
import { dropPartialClosedDays } from './dar-completeness.js';
export function aggregateDarManualDaily(hourlyRowsIn) {
  const byKey = new Map();
  // v6.245: a CLOSED day that is only a zero-filled mid-day snapshot (an in-progress upload read after
  // the 4am rollover) must not become that day's total -- drop it so the chain falls to the next leg.
  // Stored rows are untouched; the next upload overwrites the day. See dar-completeness.js.
  const hourlyRows = dropPartialClosedDays(hourlyRowsIn, { dayField: 'date', slotField: 'hour', salesField: 'sales' });
  for (const r of (hourlyRows || [])) {
    if (!r || !r.loc || !r.date) continue;
    const key = `${r.loc}|${r.date}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        loc: r.loc, date: r.date, sales: 0, gc: 0,
        _oepeW: 0, _oepePkW: 0, _r2pW: 0, _ctpW: 0, _wt: 0,
      });
    }
    const a = byKey.get(key);
    const gc = r.gc || 0;
    a.sales += r.sales || 0;
    a.gc += gc;
    if (gc > 0) {
      if (r.oepe != null) a._oepeW += r.oepe * gc;
      if (r.oepePk != null) a._oepePkW += r.oepePk * gc;
      if (r.r2p != null) a._r2pW += r.r2p * gc;
      if (r.ctp != null) a._ctpW += r.ctp * gc;
      a._wt += gc;
    }
  }
  return [...byKey.values()].map(a => ({
    loc: a.loc, date: a.date, sales: a.sales, gc: a.gc,
    check: a.gc > 0 ? a.sales / a.gc : null,
    oepe: a._wt > 0 ? a._oepeW / a._wt : null,
    oepePk: a._wt > 0 ? a._oepePkW / a._wt : null,
    r2p: a._wt > 0 ? a._r2pW / a._wt : null,
    ctp: a._wt > 0 ? a._ctpW / a._wt : null,
  }));
}
