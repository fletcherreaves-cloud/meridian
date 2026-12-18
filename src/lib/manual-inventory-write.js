// @ts-nocheck
// Writers for the three manual month-end inventory-detail tables (card req-1797520000001,
// supabase/schema-manual-inventory-detail-2026-12-17.sql). Pure: they take a supabase-js-shaped
// client, so the cron handler (scripts/qsrsoft-email-parse.mjs) and the tests run the same code.
//
// NEWEST REPORT WINS (the dar-replace.js idea, with a staleness guard): a file is the whole truth for the
// span it covers, so a re-upload upserts its rows and prunes rows of the same span that it no longer
// contains -- but never over rows that came from a report with a LATER period_end (an older, narrower file
// re-uploaded after a newer one must not roll the data back). Ties (same range re-uploaded) go to the file
// processed last. Upsert first, prune second, and no prune behind a failed upsert.
import { mergeRawItemHistory } from '../engine/eom-parsers.js';

const padLoc = l => String(l).padStart(7, '0');
const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const now = () => new Date().toISOString();

export function mapTransfersManual(r, sourceFile = null) {
  return {
    loc: padLoc(r.loc), entered_at: r.enteredAt, dir: r.dir, counterparty: String(r.counterparty), wrin: r.wrin, line_seq: r.lineSeq || 1,
    approved_at: r.approvedAt || null, busn_dt: r.busnDt, period: r.period, manager: r.manager, approval_type: r.approvalType,
    cls: r.cls, descr: r.descr, cases: num(r.cases), inners: num(r.inners), loose: num(r.loose), units: num(r.units), line_amt: num(r.cost),
    period_start: r.periodStart, period_end: r.periodEnd, source_file: sourceFile, updated_at: now(),
  };
}
export function mapWastePeriodManual(r, sourceFile = null) {
  return {
    loc: padLoc(r.loc), wtype: r.kind, period_start: r.periodStart, period_end: r.periodEnd, item_key: String(r.itemKey), unit_cost: num(r.unitCost),
    descr: r.descr, waste_units: num(r.wasteUnits), waste_cost: num(r.wasteCost), promo_units: num(r.promoUnits), promo_cost: num(r.promoCost),
    source_file: sourceFile, updated_at: now(),
  };
}

async function pageAll(build, size = 1000) {
  const out = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await build().range(from, from + size - 1);
    if (error) return { error, data: out };
    out.push(...(data || []));
    if (!data || data.length < size) break;
  }
  return { data: out };
}
async function upsertChunks(client, table, rows, onConflict, errors) {
  let saved = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const slice = rows.slice(i, i + 500);
    const { error } = await client.from(table).upsert(slice, { onConflict });
    if (error) errors.push(`${table} upsert: ${error.message}`); else saved += slice.length;
  }
  return saved;
}

// ── transfers ───────────────────────────────────────────────────────────────────────────────
const tKey = r => `${r.entered_at}|${r.dir}|${r.counterparty}|${r.wrin}|${r.line_seq}`;
export async function writeTransfersManual(client, mapped) {
  const errors = []; let saved = 0, pruned = 0, skippedStale = 0;
  const byLoc = new Map();
  for (const r of mapped || []) { if (r.loc && r.entered_at) (byLoc.get(r.loc) || byLoc.set(r.loc, []).get(r.loc)).push(r); }
  for (const [loc, rows] of byLoc) {
    const end = rows[0].period_end, start = rows[0].period_start;
    const ex = await pageAll(() => client.from('qsr_transfers_manual').select('entered_at,dir,counterparty,wrin,line_seq,period_end').eq('loc', loc).gte('busn_dt', start).lte('busn_dt', end));
    if (ex.error) { errors.push(`qsr_transfers_manual read: ${ex.error.message}`); continue; }
    const newer = new Set((ex.data || []).filter(e => e.period_end && e.period_end > end).map(tKey));
    const mine = rows.filter(r => !newer.has(tKey(r)));
    skippedStale += rows.length - mine.length;
    const before = errors.length;
    saved += await upsertChunks(client, 'qsr_transfers_manual', mine, 'loc,entered_at,dir,counterparty,wrin,line_seq', errors);
    if (errors.length > before) continue;
    const keep = new Set(rows.map(tKey));
    const stale = (ex.data || []).filter(e => !keep.has(tKey(e)) && !(e.period_end && e.period_end > end));
    for (const e of stale) {
      const { error } = await client.from('qsr_transfers_manual').delete().eq('loc', loc).eq('entered_at', e.entered_at).eq('dir', e.dir).eq('counterparty', e.counterparty).eq('wrin', e.wrin).eq('line_seq', e.line_seq);
      if (error) errors.push(`qsr_transfers_manual prune: ${error.message}`); else pruned++;
    }
  }
  for (const e of errors) console.error(`  ✗ ${e}`);
  return { saved, pruned, skippedStale, errors };
}

// ── waste (period totals) ───────────────────────────────────────────────────────────────────
// A report for [s,e] supersedes stored reports of the same (loc,wtype) whose span lies inside [s,e]
// (including the exact same span: its rows are replaced as a set). It is itself skipped when a stored report
// with a LATER end already contains it. Partially-overlapping reports are both kept; selectWastePeriods()
// (src/engine/manual-inventory-detail.js) picks non-overlapping coverage at read time.
export async function writeWastePeriodManual(client, mapped) {
  const errors = []; let saved = 0, pruned = 0, skippedStale = 0;
  const groups = new Map();
  for (const r of mapped || []) { const k = `${r.loc}|${r.wtype}|${r.period_start}|${r.period_end}`; (groups.get(k) || groups.set(k, []).get(k)).push(r); }
  for (const rows of groups.values()) {
    const { loc, wtype, period_start: s, period_end: e } = rows[0];
    const ex = await pageAll(() => client.from('qsr_waste_period_manual').select('period_start,period_end,item_key,unit_cost').eq('loc', loc).eq('wtype', wtype));
    if (ex.error) { errors.push(`qsr_waste_period_manual read: ${ex.error.message}`); continue; }
    const covering = (ex.data || []).some(x => x.period_start <= s && x.period_end > e);
    if (covering) { skippedStale += rows.length; continue; }
    const before = errors.length;
    saved += await upsertChunks(client, 'qsr_waste_period_manual', rows, 'loc,wtype,period_start,period_end,item_key,unit_cost', errors);
    if (errors.length > before) continue;
    const keep = new Set(rows.map(r => `${r.period_start}|${r.period_end}|${r.item_key}|${Number(r.unit_cost)}`));
    const stale = (ex.data || []).filter(x => x.period_start >= s && x.period_end <= e && !keep.has(`${x.period_start}|${x.period_end}|${x.item_key}|${Number(x.unit_cost)}`));
    for (const x of stale) {
      const { error } = await client.from('qsr_waste_period_manual').delete().eq('loc', loc).eq('wtype', wtype).eq('period_start', x.period_start).eq('period_end', x.period_end).eq('item_key', x.item_key).eq('unit_cost', x.unit_cost);
      if (error) errors.push(`qsr_waste_period_manual prune: ${error.message}`); else pruned++;
    }
  }
  for (const e of errors) console.error(`  ✗ ${e}`);
  return { saved, pruned, skippedStale, errors };
}

// ── raw item detail ─────────────────────────────────────────────────────────────────────────
// One-item-at-a-time exports: merge into whatever history the manual table already holds for (loc,period,wrin)
// (incoming wins on a shared event key, a narrower later file never drops an earlier event -- the same
// "only overwrite what changed" rule mergeRawItemHistory already encodes for the retired pull).
// item_class (the export has none) is borrowed from the store's own On-Hand row for that WRIN when one exists.
export async function writeRawItemManual(client, rows, sourceFile = null) {
  const errors = []; let saved = 0;
  for (const r of rows || []) {
    const loc = padLoc(r.loc);
    const { data: ex, error: re } = await client.from('qsr_raw_item_detail_manual').select('history,item_class').eq('loc', loc).eq('period', r.period).eq('wrin', r.wrin).maybeSingle();
    if (re) { errors.push(`qsr_raw_item_detail_manual read: ${re.message}`); continue; }
    let cls = (ex && ex.item_class) || r.itemClass || null;
    if (!cls) {
      const { data: oh } = await client.from('qsr_onhand').select('cls').eq('loc', loc).eq('wrin', r.wrin).order('period', { ascending: false }).limit(1);
      cls = (oh && oh[0] && oh[0].cls) || null;
    }
    const history = mergeRawItemHistory(ex && ex.history, r.history).sort((a, b) =>
      String(a.createdAt || `${a.dt}T${a.tm || ''}`).localeCompare(String(b.createdAt || `${b.dt}T${b.tm || ''}`)));
    const { error } = await client.from('qsr_raw_item_detail_manual').upsert(
      [{ loc, period: r.period, wrin: r.wrin, descr: r.descr, item_class: cls, history, source_file: sourceFile, updated_at: now() }], { onConflict: 'loc,period,wrin' });
    if (error) errors.push(`qsr_raw_item_detail_manual upsert: ${error.message}`); else saved++;
  }
  for (const e of errors) console.error(`  ✗ ${e}`);
  return { saved, errors };
}

// ── waste ENTRIES (Waste, Group By: By Time) ────────────────────────────────────────────────
// Same replace-the-window + newest-report-wins rules as writeTransfersManual: a file is the whole truth for the business days
// [period_start, period_end] it covers (upsert, then prune rows in that window it no longer contains); rows that came from a report
// with a LATER period_end are never overwritten or pruned by an older, narrower file.
export function mapWasteEntriesManual(r, sourceFile = null) {
  return {
    loc: padLoc(r.loc), entered_at: r.enteredAt, wtype: r.wtype, submitted_by: r.submittedBy || '', source: r.source || '', line_seq: r.lineSeq || 1,
    busn_dt: r.busnDt, amount: num(r.amount), period_start: r.periodStart, period_end: r.periodEnd, source_file: sourceFile, updated_at: now(),
  };
}
const wKey = r => `${r.entered_at}|${r.wtype}|${r.submitted_by}|${r.source}|${r.line_seq}`;
export async function writeWasteEntriesManual(client, mapped) {
  const errors = []; let saved = 0, pruned = 0, skippedStale = 0;
  const byLoc = new Map();
  for (const r of mapped || []) { if (r.loc && r.entered_at && r.amount != null) (byLoc.get(r.loc) || byLoc.set(r.loc, []).get(r.loc)).push(r); }
  for (const [loc, rows] of byLoc) {
    const start = rows[0].period_start, end = rows[0].period_end;
    const ex = await pageAll(() => client.from('qsr_waste_entries_manual').select('entered_at,wtype,submitted_by,source,line_seq,period_end').eq('loc', loc).gte('busn_dt', start).lte('busn_dt', end));
    if (ex.error) { errors.push(`qsr_waste_entries_manual read: ${ex.error.message}`); continue; }
    const newer = new Set((ex.data || []).filter(e => e.period_end && e.period_end > end).map(wKey));
    const mine = rows.filter(r => !newer.has(wKey(r)));
    skippedStale += rows.length - mine.length;
    const before = errors.length;
    saved += await upsertChunks(client, 'qsr_waste_entries_manual', mine, 'loc,entered_at,wtype,submitted_by,source,line_seq', errors);
    if (errors.length > before) continue;
    const keep = new Set(rows.map(wKey));
    for (const e of (ex.data || []).filter(e => !keep.has(wKey(e)) && !(e.period_end && e.period_end > end))) {
      const { error } = await client.from('qsr_waste_entries_manual').delete().eq('loc', loc).eq('entered_at', e.entered_at).eq('wtype', e.wtype).eq('submitted_by', e.submitted_by).eq('source', e.source).eq('line_seq', e.line_seq);
      if (error) errors.push(`qsr_waste_entries_manual prune: ${error.message}`); else pruned++;
    }
  }
  for (const e of errors) console.error(`  ✗ ${e}`);
  return { saved, pruned, skippedStale, errors };
}
