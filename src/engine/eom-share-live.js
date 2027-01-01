// @ts-nocheck
// ── Rebuild a shared EOM report from live rows ──────────────────────────────────────────────────────────────────────
// The share page (eom-share-view.js) loads this on demand when a link is opened or refreshed. Same readers as the in-app
// Food-Cost Diagnosis: uploaded Waste / Transfer / Raw Item files over the frozen tables, and currentFobRows() for the FOB
// percent (every qsr_fob row since 2026-11-29 carries dollars but no product sales).
import { buildEomReport } from './eom-report-build.js';
import { DEFAULT_CHECKS } from './eom-diagnosis.js';
import { fobSnapshotByStore } from './eom-inventory.js';
import { currentFobRows } from './fob-current.js';
import { mergeWasteForScan, mergeRawItemRows } from './manual-inventory-detail.js';
import { DEFAULT_TARGETS, unpadLoc } from '../constants.js';

const day = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00');

// resp = the eom-share function's `refresh` answer. Returns null when there is nothing to build from, so the caller keeps the snapshot.
export function buildSharedReport(resp, { levels = null } = {}) {
  const live = resp && resp.live; if (!live) return null;
  const loc = resp.loc, period = resp.period, L = String(unpadLoc(String(loc)));
  // An older deployed function sends none of the uploaded-file fields; every one defaults to empty.
  const ds = { opsSalesRows: live.opsSales || [], fobRows: (live.reportFob || []).map(r => ({ ...r, date: day(r.date) })) };
  // fobSnapshotByStore's keys inherit whatever loc convention its rows carry, so try both before falling back to the only store sent.
  const snap = fobSnapshotByStore(currentFobRows(ds, live.fob || []), period);
  const components = snap[L] || snap[L.padStart(7, '0')] || snap[String(loc)] || Object.values(snap)[0] || null;
  if (!components && !(live.onHand || []).length && !(live.variance || []).length) return null;
  const built = buildEomReport({
    loc, name: resp.storeName || '', period, components,
    onHand: live.onHand || [], variance: live.variance || [],
    waste: mergeWasteForScan(live.wasteEntries || [], live.waste || []),
    transfers: (live.transfers || []).concat(live.transfersUploaded || []),
    unmatchedTransfers: new Set(live.unmatchedTransfers || []),
    rawItems: mergeRawItemRows(live.rawItems || [], live.rawItemsUploaded || []),
    selfServeTower: !!live.selfServeTower,
    targets: { ...(DEFAULT_TARGETS[L] || {}), ...(resp.monthlyOverride || {}) },
    exception: live.exception || null, checks: DEFAULT_CHECKS, levels,
  });
  return { recapMd: built.recapMd, fullMd: built.fullMd, fob: components, syncedAsOf: resp.syncedAsOf || null, monthlyOverride: resp.monthlyOverride || null };
}
