// @ts-nocheck
// "Newest report wins" guard for ctrl_rows (Operations Report Controls sheet). Later uploads of an overlapping period carry punch
// corrections, so an OLDER report reprocessed later (a backfill re-run, out-of-order email processing, a stale manual upload) must
// not overwrite numbers a newer report already corrected. Each stored row records report_asof_date (the report's own date);
// an incoming row is dropped when the stored one is strictly NEWER; equal dates overwrite (a same-day re-upload); a stored NULL
// (written before the column existed) never blocks. Pure, no I/O, shared by the email handler, the client save and the backfill.
export const rowKey = (loc, date) => String(parseInt(loc, 10)) + '|' + String(date).slice(0, 10);

// existing: Map or plain object of rowKey -> stored report_asof_date ('YYYY-MM-DD' or null). rows: db-shaped rows ({loc,date,...}).
export function dropStaleRows(rows, existing, asof) {
  const get = (k) => (existing instanceof Map ? existing.get(k) : existing && existing[k]);
  const keep = [], skipped = [];
  for (const r of rows || []) {
    const stored = get(rowKey(r.loc, r.date));
    if (stored && asof && String(stored).slice(0, 10) > String(asof).slice(0, 10)) skipped.push(r); else keep.push(r);
  }
  return { keep, skipped };
}

// Reads the stored report_asof_date for the (loc,date) keys of `rows` with ONE ranged, paged query. `sb` is a supabase client.
export async function loadStoredAsof(sb, rows, table = 'ctrl_rows') {
  const out = new Map();
  if (!rows || !rows.length) return out;
  const dates = rows.map(r => String(r.date).slice(0, 10)).sort();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select('loc,date,report_asof_date')
      .gte('date', dates[0]).lte('date', dates[dates.length - 1]).order('date').order('loc').range(from, from + 999);
    if (error) throw new Error(table + ' asof read failed: ' + error.message);
    for (const r of data || []) out.set(rowKey(r.loc, r.date), r.report_asof_date);
    if (!data || data.length < 1000) break;
  }
  return out;
}

// Splits rows into groups that share the SAME key set. supabase-js turns a bulk upsert's missing keys into NULLs, so a row that
// omits a column (a report without it) batched beside rows that carry it would blank the stored value. Uniform input = one group.
export function groupByKeySet(rows) {
  const groups = new Map();
  for (const r of rows || []) {
    const sig = Object.keys(r).sort().join(',');
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig).push(r);
  }
  return [...groups.values()];
}

// A row without its null/undefined fields. A bulk upsert writes every key it is given, so a null sent for a column a report did not
// carry would blank the stored value; omitting the key leaves it alone. (loc/date/report_asof_date are never null here.)
export function omitNulls(row) {
  const out = {};
  for (const k in row) if (row[k] != null) out[k] = row[k];
  return out;
}

// Everything a newest-report-wins write needs, in one place: stamp, drop stale, omit nulls. `sb` reads the stored dates from `table`.
export async function newestReportRows(sb, table, rows, asof) {
  const stamped = (rows || []).map(r => omitNulls({ ...r, report_asof_date: asof || null }));
  if (!stamped.length) return { keep: [], skipped: [] };
  return dropStaleRows(stamped, await loadStoredAsof(sb, stamped, table), asof);
}

// "Newest report wins" for the On Hand report (qsr_onhand, 2026-12-31). The email job replays the last few days of files every run;
// stamping each row with the time of the RUN made every file look equally new, so (a) an older file briefly put older counts back
// over newer ones on every run, and (b) nothing could tell an item on today's report from one that dropped off yesterday's.
// Here every row carries its report's own upload time as updated_at, and a row is skipped when a newer report already wrote it.
// `sb` is a supabase client. Same report again (equal stamp) overwrites, so a replay is a no-op, not a loss.
export async function newestOnHandRows(sb, rows, uploadedAt) {
  const at = new Date(uploadedAt || NaN).getTime();
  if (!rows || !rows.length || !Number.isFinite(at)) return { keep: rows || [], skipped: [] };
  const iso = new Date(at).toISOString();
  const stored = new Map();
  const pairs = [...new Map(rows.map(r => [r.loc + '|' + r.period, [r.loc, r.period]])).values()];
  for (const [loc, period] of pairs) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('qsr_onhand').select('wrin,updated_at').eq('loc', loc).eq('period', period).order('wrin').range(from, from + 999);
      if (error) throw new Error('qsr_onhand stamp read failed: ' + error.message);
      for (const s of data || []) stored.set(loc + '|' + period + '|' + s.wrin, new Date(s.updated_at).getTime());
      if (!data || data.length < 1000) break;
    }
  }
  const keep = [], skipped = [];
  for (const r of rows) {
    const prev = stored.get(r.loc + '|' + r.period + '|' + r.wrin);
    if (Number.isFinite(prev) && prev > at) skipped.push(r); else keep.push({ ...r, updated_at: iso });
  }
  return { keep, skipped };
}
