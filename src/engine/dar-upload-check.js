// @ts-nocheck
// DAR upload row-count check (card req-1797474900004, item 3, 2026-12-17).
//
// A Daily Activity Report store-day is 96 quarter-hour rows. The 24-row HOURLY file that went in on
// Dec 15-16 was a one-off export mistake, and it silently wrote 24 rows where 96 belong. This is the
// gate between parse and save: a store-day that arrives at HOURLY granularity (every slot on :00), or
// with more than 96 rows (duplicates), is held back, named in the upload summary, and NOT loaded --
// neither saved to dar_rows nor kept in this session's ds.darRows. A quarter-hour store-day with FEWER
// than 96 rows is held back too (shape 'partial'): owner decision 2026-12-17, "let's leave it as qtr
// required. Allows for completeness and gives options for deeper analysis." Only a complete 96-row
// quarter-hour store-day loads. (A DST-change day can legitimately carry 92 or 100 slots; if one is
// ever held back for that reason, the summary line names its date and count.)
// Kept local, not imported from bonus-oepe.js: App.js imports this file eagerly, and pulling the whole
// scoreboard engine into the entry chunk for one constant would spend eager budget for nothing.
const QUARTER_ROWS_PER_DAY = 96; // same value as bonus-oepe.js's QUARTER_ROWS_PER_DAY (a test pins the two together)

const dstr = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

// rows: parseDARData output ({loc, date, hour, ...}). Returns
//   ok       rows to load (complete 96-row quarter-hour store-days only)
//   flagged  [{loc, date, count, shape}] one per held-back store-day, shape 'hourly' | 'partial' | 'other'
//   message  one summary line for the upload report, or null when nothing was held back
export function checkDarUploadShape(rows) {
  const groups = new Map();
  for (const r of rows || []) {
    const k = String(r.loc) + '|' + dstr(r.date);
    let g = groups.get(k); if (!g) groups.set(k, (g = { loc: String(r.loc), date: dstr(r.date), rows: [] }));
    g.rows.push(r);
  }
  const ok = [], flagged = [];
  for (const g of groups.values()) {
    const hourly = g.rows.length <= 28 && g.rows.every((r) => /:00$/.test(String(r.hour || '')));
    if (hourly) flagged.push({ loc: g.loc, date: g.date, count: g.rows.length, shape: 'hourly' });
    else if (g.rows.length < QUARTER_ROWS_PER_DAY) flagged.push({ loc: g.loc, date: g.date, count: g.rows.length, shape: 'partial' });
    else if (g.rows.length > QUARTER_ROWS_PER_DAY) flagged.push({ loc: g.loc, date: g.date, count: g.rows.length, shape: 'other' });
    else ok.push(...g.rows);
  }
  let message = null;
  if (flagged.length) {
    const counts = [...new Set(flagged.map((f) => f.count))].sort((a, b) => a - b).join(', ');
    const days = [...new Set(flagged.map((f) => f.date))].sort();
    message = 'Daily Activity Report NOT loaded for ' + flagged.length + ' store-day' + (flagged.length === 1 ? '' : 's')
      + ' (' + days.join(', ') + '): found ' + counts + ' rows per store-day, expected ' + QUARTER_ROWS_PER_DAY
      + ' quarter-hour rows' + (flagged.some((f) => f.shape === 'hourly') ? ' (an hourly export has 24)' : '')
      + (flagged.some((f) => f.shape === 'partial') ? ' (a day exported before it closed is short; upload it again once the day is complete)' : '')
      + '. Re-export the report at quarter-hour for the full day and upload it again; nothing from the held-back store-days was saved.';
  }
  return { ok, flagged, message };
}
