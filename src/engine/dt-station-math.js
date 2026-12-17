// @ts-nocheck
// ── DT station math, shared (card req-1797365100007 item f) ─────────────────────────────────────
// Moved VERBATIM out of src/views/dt-speedofservice.js so the Daily Brief and the DT Speed of Service
// panel compute a store's drive-thru OEPE with literally the same code (the Brief used to read
// Σdt_untilserve/Σcars, i.e. WITH parked time, while dt-sos subtracts store+held time via oepeSeconds, and
// its 3-Peaks average could land on a hard 0). Nothing here changed in the move; dt-sos now imports it.
import { oepeSeconds } from '../utils/oepe.js';

// DT's own column mapping (the `dt` entry of dt-sos's STATION_FIELDS, minus the label/icon).
export const DT_FIELDS = { us: ['dt_untilserve'], store: ['dt_untilstore'], held: ['dt_heldtime'], cnt: ['dt_trans_cnt'] };

// Turn summed components into a seconds value for one station. DT uses the shared, reconciled
// oepeSeconds() (Part 1's fix); the other stations keep the pre-existing raw Σus/Σcnt/1000 ratio
// (their own R2P/KVS-time formula corrections are out of this dispatch's scope).
//
// Dispatch 2026-12-10 (loadDtHistory 3-tier fallback) -- a bucket whose rows are ALL from the
// LifeLenz DAR / dar_rows-manual fallback tiers (QSRSoft's own DAR pull schedule-paused since
// 2026-11-16) has zero raw station legs to sum (sums.cnt stays 0 -- those tiers never carry
// dt_trans_cnt/fc_trans_cnt/etc. at all, see lib/supabase.js's lifelenzDarToDailyActivityShape/
// darRowsToDailyActivityShape). Falls back to sums.pcW/pcWt -- a transaction-weighted average of
// whichever already-finished per-hour seconds figure that fallback tier DOES carry for this
// station (accumulateStation below) -- same methodology signals.js's aggregateByStore already
// uses for the identical gap. A bucket mixing real QSRSoft rows with fallback rows still prefers
// the real components (sums.cnt > 0 short-circuits before pcW/pcWt is ever consulted).
export function stationAvgSec(stationKey, sums) {
  if (sums.cnt > 0) {
    if (stationKey === 'dt') {
      return oepeSeconds({ dt_untilserve: sums.us, dt_untilstore: sums.store, dt_heldtime: sums.held, dt_trans_cnt: sums.cnt });
    }
    return sums.us / sums.cnt / 1000;
  }
  return sums.pcWt > 0 ? sums.pcW / sums.pcWt : null;
}
// Which already-finished per-hour seconds field (if any) a fallback-tier row carries for a given
// station. LifeLenz DAR (_src:'lifelenz') covers DT/FC/Kitchen (_llOepeSec/_llR2pSec/_llKvsSec);
// the coarser dar_rows manual upload (_src:'manual') covers only DT/FC (_mdOepeSec/_mdR2pSec) --
// it has no Kitchen/MFY figure at all (Avg CTP is a DT-cycle number, not Kitchen). Beverage has
// no equivalent in either fallback tier. Real QSRSoft rows (no `_src`) never match either branch,
// which is correct -- their seconds come from the raw-component sum above, not this path.
export function fallbackSecFor(stationKey, r) {
  if (r._src === 'lifelenz') {
    return stationKey === 'dt' ? r._llOepeSec : stationKey === 'fc' ? r._llR2pSec : stationKey === 'kitchen' ? r._llKvsSec : null;
  }
  if (r._src === 'manual') {
    return stationKey === 'dt' ? r._mdOepeSec : stationKey === 'fc' ? r._mdR2pSec : null;
  }
  return null;
}
// Shared accumulator for one station's raw components PLUS (new) the fallback-tier
// transaction-weighted seconds -- used by weeklySeriesFor, storeData, stationData, and hourData
// below so the four aggregations can't drift from each other on how a fallback row is folded in.
export function accumulateStation(cell, r, fields, stationKey) {
  for (const k of fields.us)  cell.us  += r[k] || 0;
  for (const k of fields.cnt) cell.cnt += r[k] || 0;
  for (const k of (fields.store || [])) cell.store += r[k] || 0;
  for (const k of (fields.held  || [])) cell.held  += r[k] || 0;
  const pc = fallbackSecFor(stationKey, r);
  if (pc != null) {
    const w = r.trans_scrubbed || 0;
    if (w > 0) { cell.pcW = (cell.pcW || 0) + pc * w; cell.pcWt = (cell.pcWt || 0) + w; }
  }
}
export function newStationCell() { return { us: 0, store: 0, held: 0, cnt: 0, pcW: 0, pcWt: 0 }; }

/**
 * One store-day's drive-thru OEPE (seconds) from that store's DAR rows (any mix of real QSRSoft rows and
 * the LifeLenz / manual fallback tiers), exactly as dt-sos's per-store day figure: sum the raw legs across
 * the rows, then stationAvgSec('dt', ...). Returns null (never 0) when the rows carry nothing usable.
 */
export function dayOepeFromDarRows(rows) {
  const cell = newStationCell();
  for (const r of rows || []) accumulateStation(cell, r, DT_FIELDS, 'dt');
  const v = stationAvgSec('dt', cell);
  return v != null && v > 0 ? v : null;
}
