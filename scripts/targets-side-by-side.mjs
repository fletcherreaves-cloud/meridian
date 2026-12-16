// Read-only. Card req-1797474900006 part 4: old vs new target inputs per screen, per date.
// Reads monthly_targets / yearly_targets via the REST API with SUPABASE_SERVICE_ROLE_KEY from the
// environment (never printed, never written). No writes of any kind.
//   node scripts/targets-side-by-side.mjs [loc ...]      (default 0003708 0005183)
import { mergeTargetsForDate } from '../src/engine/targets-by-date.js';

const URL_ = process.env.VITE_SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_ || !KEY) { console.error('Need VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in env.'); process.exit(1); }
const get = async (t, q) => {
  const r = await fetch(`${URL_}/rest/v1/${t}?${q}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Range-Unit': 'items', Range: '0-9999' } });
  if (!r.ok) throw new Error(`${t}: HTTP ${r.status}`);
  return r.json();
};
const locs = (process.argv.slice(2).length ? process.argv.slice(2) : ['0003708', '0005183']);
const strip = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));
const allM = {}, allY = {};
for (const r of await get('monthly_targets', 'select=*')) {
  (allM[`${r.year}-${r.month}`] ||= {})[r.loc.replace(/^0+/, '')] = strip({ tCrewLabor: r.crew_labor_pct, tBonusLabor: r.bonus_crew_pct, tLabor: r.labor_pct, tTpph: r.tpph_target, tFOBTarget: r.fob_target_pct, tFOBBase: r.base_food_pct });
}
for (const r of await get('yearly_targets', 'select=*')) {
  (allY[r.year] ||= {})[r.loc.replace(/^0+/, '')] = strip({ tTpph: r.tpph_target, tLabor: r.labor_pct, tFOBTarget: r.fob_target_pct, tOepe: r.oepe_pace });
}
console.log('monthly keys:', Object.keys(allM).join(', ') || '(none)');
console.log('yearly keys :', Object.keys(allY).join(', ') || '(none)');

// OLD selection, copied verbatim in behaviour from App.js before this change.
const oldMonthlyKey = Object.keys(allM).sort().reverse()[0];
const oldYear = Object.keys(allY).sort((a, b) => b - a)[0];
const oldFlat = (L) => ({ ...(allY[oldYear]?.[L] || {}), ...(allM[oldMonthlyKey]?.[L] || {}) });
const ds = { allMonthlyTargets: allM, allYearlyTargets: allY, monthlyTargets: {}, targets: {} };
const FIELDS = ['tTpph', 'tLabor', 'tCrewLabor', 'tBonusLabor', 'tFOBTarget'];
const dates = ['2026-09-15', '2026-10-15', '2026-11-15', '2026-12-15'];
console.log(`\nOLD picks monthly=${oldMonthlyKey} yearly=${oldYear} for EVERY date.\n`);
for (const raw of locs) {
  const L = raw.replace(/^0+/, '');
  for (const d of dates) {
    const nw = mergeTargetsForDate(ds, L, d);
    const od = oldFlat(L);
    const rows = FIELDS.map(f => ({ field: f, old: od[f] ?? null, new: nw[f] ?? null, changed: (od[f] ?? null) !== (nw[f] ?? null) }));
    console.log(`store ${raw}  date ${d}  basis: ${nw._targetBasis.monthly} (${nw._targetBasis.monthKey})`);
    for (const r of rows) console.log(`   ${r.field.padEnd(12)} old ${String(r.old).padEnd(8)} new ${String(r.new).padEnd(8)} ${r.changed ? 'CHANGED' : ''}`);
  }
}
