// @ts-nocheck
// DAR upload row-count check (card req-1797474900004, item 3, 2026-12-17).
//
// A Daily Activity Report store-day is 96 quarter-hour rows. The 24-row HOURLY file that went in on
// Dec 15-16 was a one-off export mistake, and it silently wrote 24 rows where 96 belong. This is the
// gate between parse and save: any store-day in a file whose row count is not 96 is held back, named
// in the upload summary, and NOT loaded -- neither saved to dar_rows nor kept in this session's
// ds.darRows. Store-days that do have 96 rows in the same file still load.
// Kept local, not imported from bonus-oepe.js: App.js imports this file eagerly, and pulling the whole
// scoreboard engine into the entry chunk for one constant would spend eager budget for nothing.
const QUARTER_ROWS_PER_DAY = 96; // same value as bonus-oepe.js's QUARTER_ROWS_PER_DAY (a test pins the two together)

const dstr = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

// rows: parseDARData output ({loc, date, hour, ...}). Returns
//   ok       rows to load (store-days with exactly 96 rows)
//   flagged  [{loc, date, count, shape}] one per held-back store-day, shape 'hourly' | 'other'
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
    if (g.rows.length === QUARTER_ROWS_PER_DAY) ok.push(...g.rows);
    else {
      const hourly = g.rows.length <= 28 && g.rows.every((r) => /:00$/.test(String(r.hour || '')));
      flagged.push({ loc: g.loc, date: g.date, count: g.rows.length, shape: hourly ? 'hourly' : 'other' });
    }
  }
  let message = null;
  if (flagged.length) {
    const counts = [...new Set(flagged.map((f) => f.count))].sort((a, b) => a - b).join(', ');
    const days = [...new Set(flagged.map((f) => f.date))].sort();
    message = 'Daily Activity Report NOT loaded for ' + flagged.length + ' store-day' + (flagged.length === 1 ? '' : 's')
      + ' (' + days.join(', ') + '): found ' + counts + ' rows per store-day, expected ' + QUARTER_ROWS_PER_DAY
      + ' quarter-hour rows' + (flagged.some((f) => f.shape === 'hourly') ? ' (an hourly export has 24)' : '')
      + '. Re-export the report at quarter-hour and upload it again; nothing from the held-back store-days was saved.';
  }
  return { ok, flagged, message };
}
