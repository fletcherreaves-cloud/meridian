// @ts-nocheck
// ── Service-metric layering, extracted from at-a-glance.js's `svcEffective` (card 6, role front doors) ──────
// ONE implementation of "which source feeds OEPE / R2P / DT-Parked / KVS for a (loc, day)", shared by the full
// Home's Service tile (at-a-glance.js) and the one-screen "My store today" view (views/my-store-today.js), so the
// two can never disagree on the number. The body below is the exact layering that lived inline in at-a-glance.js
// (same order, same `v!=null && !isNaN(v) && v!==0` fill rule); only the closure-bound `_recentWeek` step stayed
// behind there, because it needs the Home toolbar's range -- see `rangeOrRecentWeek` for the pure twin of it.
//
// Precedence, low -> high (a higher layer wins any day it covers, per field):
//   QSRSoft MCP service stats -> DAR summary (qsr_daily_activity) -> auto Operations-Report service stats ->
//   emailed Daily Glimpse -> manual Operations Report.

const _kk = r => String(r.loc) + '|' + (r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10));

export function layerServiceRows(ds) {
  const m = new Map();
  const layer = (rows, map) => {
    for (const r of (rows || [])) {
      if (!r || !r.date) continue;
      const k = _kk(r);
      const ex = m.get(k) || { loc: r.loc, date: r.date };
      for (const dst in map) { const v = r[map[dst]]; if (v != null && !isNaN(v) && v !== 0) ex[dst] = v; }
      m.set(k, ex);
    }
  };
  // LOWEST: the sanctioned QSRSoft MCP service stats, which kept running through the 2026-11-17 DAR/Ops-Report pause
  // (third-check card 1, 2026-12-15: measured exact vs QSRSoft's DAR-derived R2P / DT-parked on 3 stores).
  layer(ds?.qsrMcpServiceTimeStatsRows, { oepe: 'oepeNoPark', r2p: 'r2p', kvst: 'kvsTimePerTran', park: 'dtPctPullForward' });
  // DAR summary: the only LIVE-intraday source (park / kvsHealthy derived from dt_carsheld / healthy_count).
  layer(ds?.qsrActSummaryRows, { oepe: 'oepe', r2p: 'r2p', kvst: 'kvst', park: 'park', kvsu: 'kvsHealthy' });
  // Auto Ops-Report service stats: closed days only (no row for the in-progress day).
  layer(ds?.opsServiceRows, { oepe: 'oepe', park: 'park', kvst: 'kvst', kvsu: 'kvsHealthy' });
  layer(ds?.glimpseRows, { oepe: 'oepe', park: 'parkedPct', kvst: 'kvst', kvsu: 'kvsHealthy' });
  layer(ds?.opsRows, { oepe: 'oepe', park: 'park', kvst: 'kvst', kvsu: 'kvsu', r2p: 'r2p' });
  return [...m.values()];
}

// Pure twin of at-a-glance.js's `_recentWeek`: rows inside `range` if any exist, else the most recent 7 days of rows
// (flagged stale, labelled). `range` = {s,e} of Dates.
export function rangeOrRecentWeek(rows, range) {
  if (!rows || !rows.length) return { rows: [], isStale: false, label: null };
  const inR = rows.filter(r => r.date && range && range.s && range.e && r.date >= range.s && r.date <= range.e);
  if (inR.length) return { rows: inR, isStale: false, label: null };
  const maxD = new Date(Math.max(...rows.map(r => r.date)));
  const wkStart = new Date(maxD); wkStart.setDate(maxD.getDate() - 6);
  const recent = rows.filter(r => r.date && r.date >= wkStart && r.date <= maxD);
  const lbl = maxD.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' });
  return { rows: recent, isStale: true, label: 'Most recent: wk of ' + lbl };
}

// Home's own `avgOf` (positive values only unless anyMode) -- shared for the same reason.
export function avgOf(rows, field, anyMode) {
  const v = rows.map(r => r[field]).filter(x => x != null && !isNaN(x) && (anyMode || x > 0));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
