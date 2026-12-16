// @ts-nocheck
// dar-replace.js — "a Daily Activity Report file replaces a store-day as a set" (2026-12-16).
//
// Shared by the in-app upload (App.js handleFiles -> pipeline.js mergeDS -> supabase.js
// saveDarRows) and the server parse (scripts/qsrsoft-email-parse.mjs 'dar-manual'), so both
// writers follow one rule. Pure helpers plus one small async that takes the Supabase client
// as an argument; no imports, so Node scripts can load it directly.
//
// Why: two failures measured live on 2026-12-15/16.
//  1. App.js only saved DAR rows whose loc|date|hour key was NEW to the loaded data. The
//     8:59 AM partial Dec 15 export saved 24 hourly rows per store (most of them $0); the full
//     Dec 15 file uploaded the next morning had the SAME keys, so 0 rows were saved and
//     dar_rows held about a sixth of the day's sales (vs MyQSRSoft) until a server parse ran.
//  2. Both writers upserted per loc,date,hour. A quarter-hour export (96 slots per store)
//     and an hourly export (24 slots) for the same store-day left both sets in the table, so
//     Dec 12-14 summed to about 1.75x the real day (2,592 rows per day instead of 648).
// Rule: rows from the newest file for a store-day win, and any hour slot that file doesn't
// carry is removed for that store-day. Writers upsert first and prune second, so a failed
// write never leaves a store-day emptier than before.

/** YYYY-MM-DD for a Date (UTC slice, same as App.js's _toDs / saveDarRows) or a date string. */
export function darYmd(d) {
  return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
}

/** Store-day key that ignores loc zero-padding ('0003708' and '3708' match). */
export function darStoreDayKey(r) {
  return String(r.loc).replace(/^0+(?=\d)/, '') + '|' + darYmd(r.date);
}

/**
 * In-memory merge: drop every existing row for a store-day the incoming rows cover, then
 * append the incoming rows. Returns a NEW array; neither input is mutated. Existing row
 * objects that survive keep their identity, so a caller can tell fresh rows apart by
 * reference.
 */
export function replaceDarStoreDays(existing, incoming) {
  const inc = incoming || [];
  if (!inc.length) return [...(existing || [])];
  const days = new Set(inc.map(darStoreDayKey));
  return [...(existing || []).filter(r => !days.has(darStoreDayKey(r))), ...inc];
}

/**
 * Prune plan for a table write: one entry per (date, identical hour-slot set), listing the
 * locs (as written, so padded or unpadded to match the table) and the hour slots the file
 * carries. Rows missing loc or date are ignored. Hours are compared as strings; an empty
 * hour is kept as '' to match saveDarRows's String(r.hour || '').
 */
export function darPrunePlan(rows) {
  const byStoreDay = new Map();
  for (const r of rows || []) {
    if (!r || r.loc == null || r.loc === '' || !r.date) continue;
    const loc = String(r.loc), date = darYmd(r.date);
    const k = loc + '|' + date;
    let g = byStoreDay.get(k);
    if (!g) { g = { loc, date, hours: new Set() }; byStoreDay.set(k, g); }
    g.hours.add(String(r.hour ?? ''));
  }
  const groups = new Map();
  for (const g of byStoreDay.values()) {
    const hours = [...g.hours].sort();
    const k = g.date + '|' + hours.join(',');
    let p = groups.get(k);
    if (!p) { p = { date: g.date, hours, locs: [] }; groups.set(k, p); }
    p.locs.push(g.loc);
  }
  return [...groups.values()].map(p => ({ ...p, locs: p.locs.sort() }));
}

/** PostgREST `in` list with every value double-quoted ("05:00" contains a colon). */
export function postgrestInList(values) {
  return '(' + values.map(v => '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(',') + ')';
}

/**
 * Delete hour slots the just-written rows don't carry, for exactly the store-days they cover.
 * Call only after the upsert of `rows` fully succeeded. Returns { deleted, errors }.
 */
export async function pruneDarStaleHours(client, table, rows) {
  let deleted = 0; const errors = [];
  for (const p of darPrunePlan(rows)) {
    const { error, count } = await client.from(table)
      .delete({ count: 'exact' })
      .eq('date', p.date)
      .in('loc', p.locs)
      .not('hour', 'in', postgrestInList(p.hours));
    if (error) errors.push(`${table} ${p.date}: ${error.message}`);
    else deleted += count || 0;
  }
  return { deleted, errors };
}

/**
 * Rows to save after an upload batch: every row in `rows` that was not already loaded before
 * the batch (compared by object identity against `prevSet`). Because replaceDarStoreDays keeps
 * surviving rows' identity, this is exactly the rows parsed from this batch's DAR files.
 */
export function freshDarRows(rows, prevSet) {
  return (rows || []).filter(r => !prevSet.has(r));
}
