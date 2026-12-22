// @ts-nocheck
// "Dec 22 · 27 stores" for the Upload summary (owner, 2026-12-22, after a one-store Daily Activity export looked the same
// as a full one). Reports whose files carry months (Guest Voice) keep showing months; this covers the ones that carry
// daily rows. Built only from rows that actually loaded, so a held-back store-day is not counted.
import { unpadLoc } from '../constants.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dkey = (d) => (d instanceof Date ? (Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)) : String(d ?? '').slice(0, 10));
const dayNo = (k) => Date.parse(`${k}T00:00:00Z`) / 86400000;

// Adds rows ({loc, date}) to a Map<YYYY-MM-DD, Set<store>>. Rows without a real date or store are ignored.
export function addCoverage(map, rows) {
  for (const r of rows || []) {
    const k = dkey(r?.date), loc = r?.loc == null ? '' : unpadLoc(r.loc);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !loc) continue;
    if (!map.has(k)) map.set(k, new Set());
    map.get(k).add(String(loc));
  }
  return map;
}

// '' when there is nothing dated to describe. A year is shown only when it is not `thisYear`.
export function describeCoverage(map, { thisYear = new Date().getFullYear() } = {}) {
  const days = [...(map || new Map()).keys()].sort();
  if (!days.length) return '';
  const first = days[0], last = days[days.length - 1];
  const parts = (k) => ({ y: Number(k.slice(0, 4)), m: MON[Number(k.slice(5, 7)) - 1], d: Number(k.slice(8, 10)) });
  const a = parts(first), b = parts(last);
  const yr = (p) => (p.y === thisYear ? '' : `, ${p.y}`);
  let when = `${b.m} ${b.d}${yr(b)}`;
  if (first !== last) {
    when = a.y === b.y && a.m === b.m ? `${a.m} ${a.d}-${b.d}${yr(b)}`
      : a.y === b.y ? `${a.m} ${a.d}-${b.m} ${b.d}${yr(b)}` : `${a.m} ${a.d}, ${a.y}-${b.m} ${b.d}, ${b.y}`;
    if (dayNo(last) - dayNo(first) + 1 !== days.length) when = `${days.length} days, ${when}`;
  }
  const counts = days.map((k) => map.get(k).size);
  const lo = Math.min(...counts), hi = Math.max(...counts);
  return `${when} · ${lo === hi ? `${hi} store${hi === 1 ? '' : 's'}` : `${lo}-${hi} stores a day`}`;
}
