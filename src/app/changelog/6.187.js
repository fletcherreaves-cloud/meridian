// @ts-nocheck
export default {version:'6.187', date:'2026-12-16', headline:'Re-uploading a Daily Activity Report now replaces that day instead of being skipped or stacking on the old file.', changes:[
  'A fuller Daily Activity Report for a day that was already saved used to be thrown away because its hours looked already loaded, so a morning partial file stayed until the next scheduled parse. Every row of an uploaded file is now saved, and the day updates right away.',
  'Each file now replaces the store-days it contains as a whole, in both the manual upload and the emailed-report parse. A quarter-hour file followed by an hourly file for the same store and day (or the reverse) leaves only the latest file, so the day is no longer counted about one and three quarter times. Rows for the district total or a non-store are refused before they are written.',
]};
