// @ts-nocheck
// Settings-tab reader for the monthly workbook (card req-1797474900005, 2026-12-17).
// The Settings tab lists each scored metric with a "Yellow up to" cutoff: how far past target a store may
// be and still show yellow. Percent metrics are in points, TPPH is a plain number, Ops Supplies is percent
// over target dollars. A blank cell means NO yellow for that metric, so blanks are kept (as null), never
// dropped and never read as zero.
//
// Pure over an array-of-arrays (parseRaw's output), so it is testable without a real workbook. Labels are
// matched to the rulebook's metric ids by pattern; a label that matches nothing is kept under
// 'label:<slug>' so an upload never loses a row silently.

// Order matters: the more specific pattern first (crew labor before labor, total food before food, ...).
const LABEL_RULES = [
  ['crewlbr', /crew\s*labor/i],
  ['tpph', /tpph|transactions?\s*per\s*(person|labor)/i],
  ['labor', /labor/i],
  ['kvsu', /kvs.*(usage|healthy)/i],
  ['kvst', /kvs/i],
  ['r2p', /r2p|ready\s*to\s*pay/i],
  ['park', /park/i],
  ['oepe', /oepe/i],
  ['osatB2B', /(osat|satisf).*b2b/i],
  ['osat', /osat|satisf/i],
  ['fobTot', /total\s*food/i],
  ['baseFd', /base\s*food/i],
  ['fob', /\bfob\b|food\s*over\s*base/i],
  ['compW', /comp(l(imentary)?)?\s*waste/i],
  ['rawW', /raw\s*waste/i],
  ['cond', /condiment/i],
  ['empMl', /emp(loyee)?\s*(meal|food)/i],
  ['statV', /stat(utory)?\s*(var|loss)/i],
  ['disc', /disc/i],
  ['opsupply', /op(s|erating|erations)?\s*suppl/i],
  ['unex', /unexplained/i],
  ['sales', /sales/i],
];

export function metricIdForLabel(label) {
  const s = String(label || '').trim();
  for (const [id, re] of LABEL_RULES) if (re.test(s)) return id;
  return 'label:' + s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function cellNumber(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/[%$,\s]/g, '');
  if (s === '' || s === '-' || s === '—') return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * aoa -> { found, headerRow, byMetric: { id: number|null }, labels: { id: label }, unmatched: [label] }.
 * `found` is false when no row carries a "Yellow up to" header (not a Settings tab we understand).
 */
export function parseScoringCutoffsRows(aoa) {
  const out = { found: false, headerRow: -1, byMetric: {}, labels: {}, unmatched: [] };
  const rows = aoa || [];
  let hi = -1, yc = -1;
  for (let i = 0; i < Math.min(rows.length, 15) && hi < 0; i++) {
    const r = rows[i] || [];
    for (let c = 0; c < r.length; c++) if (/yellow\s*up\s*to/i.test(String(r[c] == null ? '' : r[c]))) { hi = i; yc = c; break; }
  }
  if (hi < 0) return out;
  out.found = true; out.headerRow = hi;
  // The table ends at the first blank row after its first metric: the real Settings tab carries a block of
  // numbered instructions further down, and those are not metrics.
  let seen = false;
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    // Metric label: first text cell in the row left of the cutoff column (numbers are never labels).
    let label = null;
    for (let c = 0; c < yc; c++) { const v = r[c]; if (typeof v === 'string' && v.trim()) { label = v.trim(); break; } }
    if (!label) { if (seen) break; continue; }
    seen = true;
    const id = metricIdForLabel(label);
    if (Object.prototype.hasOwnProperty.call(out.byMetric, id)) continue; // first row wins, never silently overwritten
    out.byMetric[id] = cellNumber(r[yc]);
    out.labels[id] = label;
    if (id.startsWith('label:')) out.unmatched.push(label);
  }
  return out;
}
