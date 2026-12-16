// @ts-nocheck
// Store-day replace semantics for Daily Activity Report writes (card req-1797374900001,
// 2026-12-16). dar_rows / qsr_dar_manual are keyed (loc,date,hour). A plain upsert therefore
// only ever OVERWRITES the keys a new file happens to carry and leaves every other key of that
// store-day behind. Two measured consequences:
//   * a quarter-hour file and an hourly file for the same store-day stack (the :15/:30/:45 rows
//     from one sit beside the :00 hourly totals of the other -- Dec 12-14 read ~1.75x), and
//   * a fuller file replacing a partial one leaves the partial's extra slots behind.
// A file is the whole truth for every (loc,date) it contains, so the writers replace that
// store-day as a SET. Order is upsert first, then prune the store-day's keys that are not in
// the file: same end state as delete-then-insert, but a failed insert can never leave a day
// empty, and the prune is skipped entirely if any insert failed.
//
// Pure -- takes a supabase-js-shaped client so the in-app writer (src/lib/supabase.js's
// saveDarRows), the email-parse handler (scripts/qsrsoft-email-parse.mjs) and the tests all run
// this one implementation. Each table keeps its OWN loc convention: the caller hands in rows
// already in the target table's convention (dar_rows unpadded, qsr_dar_manual 7-char padded).

const toDate = d => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

// A real store number: all digits, non-zero. Drops district-total rows ('0', 'Total', '0000000')
// -- same family as parseDARData's STORE_NAMES guard, kept here as a last line of defence at the
// write boundary (card req-1797337500005).
export function isRealStoreLoc(loc) {
  const s = String(loc ?? '').trim();
  return /^\d{1,7}$/.test(s) && parseInt(s, 10) > 0;
}

export async function replaceDarStoreDays(client, table, rows, { chunk = 500, pruneBatch = 8 } = {}) {
  const errors = [];
  const byKey = new Map();
  for (const r of rows || []) {
    if (!r || !isRealStoreLoc(r.loc) || !r.date) continue;
    byKey.set(`${r.loc}|${toDate(r.date)}|${r.hour ?? ''}`, r); // last write wins within one file
  }
  const clean = [...byKey.values()];
  if (!client || !clean.length) return { saved: 0, pruned: 0, errors };

  let saved = 0;
  for (let i = 0; i < clean.length; i += chunk) {
    const slice = clean.slice(i, i + chunk);
    const { error } = await client.from(table).upsert(slice, { onConflict: 'loc,date,hour' });
    if (error) { errors.push(`${table} upsert: ${error.message}`); } else saved += slice.length;
  }
  if (errors.length) return { saved, pruned: 0, errors }; // never prune behind a failed insert

  const groups = new Map(); // loc|date -> { loc, date, hours:Set }
  for (const r of clean) {
    const k = `${r.loc}|${toDate(r.date)}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { loc: r.loc, date: toDate(r.date), hours: new Set() }));
    g.hours.add(String(r.hour ?? ''));
  }
  const list = [...groups.values()];
  let pruned = 0;
  for (let i = 0; i < list.length; i += pruneBatch) {
    await Promise.all(list.slice(i, i + pruneBatch).map(async g => {
      const keep = `(${[...g.hours].map(h => `"${h.replace(/"/g, '')}"`).join(',')})`;
      const { error, count } = await client.from(table).delete({ count: 'exact' })
        .eq('loc', g.loc).eq('date', g.date).not('hour', 'in', keep);
      if (error) errors.push(`${table} prune ${g.loc} ${g.date}: ${error.message}`);
      else pruned += count || 0;
    }));
  }
  return { saved, pruned, errors };
}

// DAR rows -> qsr_dar_manual's 7-char padded payload. Accepts BOTH shapes: parseDARData's
// (oepePk, check) and dar_rows' DB columns (oepe_pk, check_avg).
export function darRowsToManualPayload(rows) {
  const now = new Date().toISOString();
  return (rows || []).filter(r => isRealStoreLoc(r.loc)).map(r => ({
    loc: String(r.loc).padStart(7, '0'), date: toDate(r.date), hour: String(r.hour || ''),
    oepe: r.oepe ?? null, oepe_pk: r.oepePk ?? r.oepe_pk ?? null, r2p: r.r2p ?? null, ctp: r.ctp ?? null,
    sales: r.sales ?? null, gc: r.gc ?? null, check_avg: r.check ?? r.check_avg ?? null, updated_at: now,
  }));
}

// In-app upload: the rows a DAR file contributed to this upload batch. Every row the file
// parsed, never a key diff against what is already loaded -- a re-upload of a fuller file has
// the SAME keys as the partial already saved, and a diff throws all of it away.
export function freshDarRows(beforeLen, ds) {
  return ((ds && ds.darRows) || []).slice(beforeLen);
}

// Saves each file's rows in selection order; every file replaces the store-days it contains.
export async function persistFreshDarFiles(fileRowSets, saveFn) {
  for (const rows of fileRowSets || []) {
    if (rows && rows.length) await saveFn(rows);
  }
}
