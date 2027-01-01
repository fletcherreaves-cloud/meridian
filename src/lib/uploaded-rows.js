// @ts-nocheck
// Which rows of a daily dataset came from the file just parsed, and so must be saved to the cloud.
//
// mergeDS() pushes a file's rows onto the array and then removes the OLDER copy of any store-day the file repeats. Taking
// `after.slice(before.length)` therefore returned only the last N rows, N being the number of brand-new store-days: none at all when
// every date was already loaded (a corrected month-end food sheet), one store's tail when one day was new (the 2027-01-01 full
// December report: 26 new store-days, so only the last store's last 26 days were saved).
//
// A parsed row is a new object and every row already loaded keeps its identity, so "not in the array before" is exact.
//   * A file a person uploads: every row in it, corrections included.
//   * A background reload of a stored file: only store-days that were not loaded yet. Those files can be older than what is saved, so
//     they fill gaps and never overwrite.
const _day = (d) => (d instanceof Date ? (isNaN(d) ? '' : d.toISOString().slice(0, 10)) : String(d || '').slice(0, 10));
const _key = (r) => `${r.loc}|${_day(r.date)}`;

export function uploadedRows(before, after, { background = false } = {}) {
  const had = new Set(before || []);
  const fresh = (after || []).filter((r) => !had.has(r));
  if (!background) return fresh;
  const keys = new Set((before || []).map(_key));
  return fresh.filter((r) => !keys.has(_key(r)));
}
