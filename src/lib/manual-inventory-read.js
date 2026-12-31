// @ts-nocheck
// Lazy readers for the three manual month-end inventory-detail tables (supabase/schema-manual-inventory-detail-2026-12-17.sql).
// Dynamically imported by the loaders in supabase.js so none of this ships in the eager bundle (budget is ~at the line).
// `supabase` and `fetchAll` are passed in (supabase.js keeps both module-private). A read failure never breaks the
// frozen-table result: transfers/waste fall back to [], raw item to the auto rows.
import { manualTransfersToLines, mergeRawItemRows } from '../engine/manual-inventory-detail.js';

export async function readTransfersManual(supabase, fetchAll, { period } = {}) {
  try {
    const data = await fetchAll((from, to) => {
      let q = supabase.from('qsr_transfers_manual').select('*').range(from, to);
      if (period) q = q.eq('period', period);
      return q;
    }, 1000, 'qsr_transfers_manual');
    return manualTransfersToLines(data || []);
  } catch (e) { console.warn('[qsr_transfers_manual] read failed:', e && e.message); return []; }
}

// Period totals: one row per (item, unit cost) per report span, spans overlapping `period` ('YYYY-MM').
export async function readWastePeriods(supabase, fetchAll, { period } = {}) {
  try {
    const data = await fetchAll((from, to) => {
      let q = supabase.from('qsr_waste_period_manual').select('*').range(from, to);
      if (period) {
        const [y, m] = period.split('-').map(Number);
        const last = new Date(y, m, 0).getDate();
        q = q.gte('period_end', `${period}-01`).lte('period_start', `${period}-${String(last).padStart(2, '0')}`);
      }
      return q;
    }, 1000, 'qsr_waste_period_manual');
    return (data || []).map(r => ({
      loc: String(parseInt(r.loc, 10)), wtype: r.wtype, periodStart: r.period_start, periodEnd: r.period_end, itemKey: r.item_key,
      unitCost: r.unit_cost, descr: r.descr, wasteUnits: r.waste_units, wasteCost: r.waste_cost, promoUnits: r.promo_units,
      promoCost: r.promo_cost, updatedAt: r.updated_at,
    }));
  } catch (e) { console.warn('[qsr_waste_period_manual] read failed:', e && e.message); return []; }
}

export async function readRawItemManualMerged(supabase, fetchAll, { period, loc } = {}, auto = []) {
  try {
    const man = await fetchAll((from, to) => {
      let q = supabase.from('qsr_raw_item_detail_manual').select('*').range(from, to);
      if (period) q = q.eq('period', period);
      if (loc) q = q.eq('loc', String(loc).padStart(7, '0'));
      return q;
    }, 200, 'qsr_raw_item_detail_manual'); // same page size as the frozen table: history jsonb rows are heavy
    return man && man.length ? mergeRawItemRows(auto, man) : auto;
  } catch (e) { console.warn('[qsr_raw_item_detail_manual] read failed:', e && e.message); return auto; }
}

// Waste ENTRIES (manual Waste export, Group By: By Time): one row per entry; rows whose business day falls in `period` ('YYYY-MM').
export async function readWasteEntries(supabase, fetchAll, { period } = {}) {
  try {
    const data = await fetchAll((from, to) => {
      let q = supabase.from('qsr_waste_entries_manual').select('*').range(from, to);
      if (period) {
        const [y, m] = period.split('-').map(Number);
        const last = new Date(y, m, 0).getDate();
        q = q.gte('busn_dt', `${period}-01`).lte('busn_dt', `${period}-${String(last).padStart(2, '0')}`);
      }
      return q;
    }, 1000, 'qsr_waste_entries_manual');
    return (data || []).map(r => ({
      loc: String(parseInt(r.loc, 10)), enteredAt: r.entered_at, dt: r.busn_dt, type: r.wtype, submittedBy: r.submitted_by || null,
      source: r.source || null, amount: Number(r.amount) || 0, periodStart: r.period_start || null, periodEnd: r.period_end || null, updatedAt: r.updated_at,
    }));
  } catch (e) { console.warn('[qsr_waste_entries_manual] read failed:', e && e.message); return []; }
}

// Names and upload times of one store's recent Variance Stat files (watched folder or Data Manager), newest first.
export async function readVarianceFiles(supabase, { loc } = {}) {
  try {
    const n = String(parseInt(loc, 10));
    const { data, error } = await supabase.from('pending_reports').select('filename,uploaded_at')
      .eq('report_type', 'variance').ilike('filename', `%${n}%`).order('uploaded_at', { ascending: false }).limit(12);
    if (error) throw error;
    return (data || []).filter(r => String(parseInt(r.filename, 10)) === n).map(r => ({ filename: r.filename, uploadedAt: r.uploaded_at }));
  } catch (e) { console.warn('[variance files] read failed:', e && e.message); return []; }
}
