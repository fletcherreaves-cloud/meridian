// @ts-nocheck
// qsr_inventory_summary manual-upload mapping -- ONE definition shared by the email-parse handler
// (scripts/qsrsoft-email-parse.mjs 'inventory' HANDLER) and the in-app Data Manager upload
// (supabase.js saveInventorySummaryManual), so the two writers can never drift. Pure: the only
// import is the canonical loc padder, and the one function that talks to Supabase takes its
// client as an argument.
//
// Why a mapper and not a rename: the retired QSRSoft pull wrote this table in the item's NATURAL
// unit (uom 'Each', case_sz 60, quantities in eaches, cost per each) because that is what the
// eBOS API returns, and every reader (inventory.js cloudRowsToPanelShape, fob-eom.js
// summaryFromCloudRow) divides by case_sz to get cases. The manual "Inventory Summary and Usage"
// export is "Display as Cases": quantities are in CASES and Cost is per CASE. Written verbatim it
// would be read back case_sz times too small. Measured 2026-12-17 against the old pull's own
// 2026-11 rows for one store: Starting Inventory old == workbook x case_sz on 439 of 439 rows
// (exact), old == workbook raw on 80 (the zero rows). So cases are scaled up here.
import { padLoc } from './accuracy.js';

const _n = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const _ymd = v => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d) ? null : d.toISOString().slice(0, 10);
};
const _scale = (v, k) => (v == null ? null : v * k);

// Which date the period came from, so the caller can say so: 'workbook' (the export's own title
// cell / filename window), or 'upload-date' (neither carried one -> the pending_reports upload
// date, or today for an in-app upload).
export function inventorySummaryDbRow(r, { fallbackDate = null, source = 'manual', now = new Date().toISOString() } = {}) {
  const digits = String(r && r.loc != null ? r.loc : '').replace(/\D/g, '');
  // No store number => no safe key. Return loc '' so every caller's `r.loc` filter drops it
  // rather than saving a null/garbage loc.
  const loc = digits && parseInt(digits, 10) > 0 ? padLoc(digits) : '';
  const wrin = String(r && r.wrin != null ? r.wrin : '').trim();
  const end = _ymd(r && r.winEnd) || null;
  const start = _ymd(r && r.winStart) || null;
  const day = end || _ymd(fallbackDate);
  const period = day ? day.slice(0, 7) : null;
  const rng = end ? `${start || end}..${end}` : (day ? `${day}..${day}` : null);
  const cs = _n(r && r.caseSize) || 1;
  // Cases unless the workbook says otherwise; with no declaration, the historical filename
  // heuristic (eachFmt) decides, same as the panel's own manual path always did.
  const inCases = r && r.displayAsCases != null ? !!r.displayAsCases : !(r && r.eachFmt);
  const k = inCases && cs > 1 ? cs : 1;
  const nb = (r && r.nullable) || {};
  return {
    loc, period, wrin,
    descr: r && (r.description ?? r.descr) || null,
    cls: r && (r.class_ ?? r.cls) || null,
    uom: r && (r.unitType ?? r.uom) || null,
    case_sz: cs,
    cost: nb.cost == null ? null : nb.cost / k,
    start_inv: _scale(nb.startInv ?? null, k),
    purchases: _scale(nb.purchases ?? null, k),
    end_inv: _scale(nb.endInv ?? null, k),
    actual_usage: _scale(nb.actualUsage ?? null, k),
    usage_per_day: _scale(nb.usageDay ?? null, k),   // the workbook's own figure, blank stays NULL
    days_supply: nb.daysSupply ?? null,
    rng,
    source,
    updated_at: now,
    _periodSource: end ? 'workbook' : 'upload-date',
  };
}

// Batch form for the in-app path. Drops rows with no loc / wrin / period; reports what it dropped.
export function inventorySummaryDbRows(rows, opts = {}) {
  const out = [];
  let skippedNoLoc = 0, skippedOther = 0;
  const periodSources = new Set();
  for (const r of rows || []) {
    const d = inventorySummaryDbRow(r, opts);
    if (!d.loc) { skippedNoLoc++; continue; }
    if (!d.wrin || !d.period) { skippedOther++; continue; }
    periodSources.add(d._periodSource);
    const { _periodSource, ...clean } = d;
    out.push(clean);
  }
  return { rows: out, skippedNoLoc, skippedOther, periodSources: [...periodSources] };
}

const _rngEnd = rng => { const m = String(rng || '').match(/\.\.(\d{4}-\d{2}-\d{2})$/); return m ? m[1] : null; };

// A (loc,period,wrin) row is one month's latest window. Never let an EARLIER window overwrite a
// LATER one already stored (the old pull's last rows end 2026-11-15; a manual 2026-11-01..11-28
// export is newer and replaces them, but re-dropping an older mid-month file must not undo it).
// `client` is a supabase-js client (browser or service-role). Returns the rows still worth writing.
export async function filterNotNewerWindow(client, rows) {
  if (!client || !rows || !rows.length) return rows || [];
  const keys = new Map();
  for (const r of rows) keys.set(r.loc + '|' + r.period, { loc: r.loc, period: r.period });
  const existing = new Map();
  for (const { loc, period } of keys.values()) {
    const { data, error } = await client.from('qsr_inventory_summary').select('wrin,rng').eq('loc', loc).eq('period', period).range(0, 4999);
    if (error) { console.warn('[qsr_inventory_summary] newer-window check failed, writing anyway:', error.message); continue; }
    for (const e of data || []) existing.set(loc + '|' + period + '|' + e.wrin, _rngEnd(e.rng));
  }
  return rows.filter(r => {
    const have = existing.get(r.loc + '|' + r.period + '|' + r.wrin);
    const mine = _rngEnd(r.rng);
    return !(have && mine && have > mine);
  });
}

// Owner ruling 2026-12-19: a manual Inventory Summary file is a whole-month snapshot, so for any (loc, period) that
// has manual rows, readers use ONLY the rows from the newest manual file (newest window end). That drops (a) rows the
// retired automatic pull left for items the file doesn't carry, and (b) rows from an earlier, shorter manual file
// (e.g. a Dec 1-17 file under a later month-end file). Nothing is deleted from the table; this is a read-side rule.
// Groups with no manual rows are returned unchanged. Works on raw table rows (`source`, `rng`).
export function preferLatestManualFile(rows) {
  const list = rows || [];
  const newest = new Map();
  for (const r of list) {
    if (r && r.source === 'manual') {
      const k = r.loc + '|' + r.period, e = _rngEnd(r.rng) || '';
      if (!newest.has(k) || e > newest.get(k)) newest.set(k, e);
    }
  }
  if (!newest.size) return list;
  return list.filter(r => {
    const k = r.loc + '|' + r.period;
    if (!newest.has(k)) return true;
    return r.source === 'manual' && (_rngEnd(r.rng) || '') === newest.get(k);
  });
}

// As-of for a panel header: the newest period present and the newest write time, from rows in
// either shape (loader camelCase `updatedAt` or raw `updated_at`).
export function inventorySummaryAsOf(rows) {
  let period = null, updated = null;
  for (const r of rows || []) {
    if (r.period && (!period || r.period > period)) period = r.period;
    const u = r.updatedAt || r.updated_at;
    if (u && (!updated || u > updated)) updated = u;
  }
  return { period, updated: updated ? String(updated).slice(0, 10) : null };
}
