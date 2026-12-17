// Read-only. Card req-1797474900003 part 3: runs every store x date x metric through resolveTarget and
// through each of the old target paths, lists every difference with an explanation.
// Reads monthly_targets / yearly_targets / target_overrides via REST with SUPABASE_SERVICE_ROLE_KEY from
// the environment (never printed, never written). No writes of any kind.
//
//   node scripts/target-resolver-side-by-side.mjs [--from=2026-12-01 --to=2026-12-16 --asof=2026-12-17] [--csv=/path/out.csv]
//   (repeat with --from=2027-01-01 --to=2027-01-31 for January)
//
// The CSV carries target VALUES from the live tables; keep it out of the repo (the repo is public).
//
// Old paths (all run through their real code where it is importable in Node; see the memory file):
//   P1 App.js mergedTargets          mergeTargetsForDate(ds, loc, TODAY, DEFAULT)  (+ device-local userTargets/v2: empty here)
//   P2 tolMergedTarget               DEFAULT < ds.targets < ds.monthlyTargets (ds loaded for TODAY)
//   P3 review-engine mergedTargetsForLoc  mergeTargetsForDate(... TODAY) + applyTargetOverrides
//   P4 targets-vs-actual effective*  effectiveMonthlyTarget(month of date) for monthly fields, effectiveYearlyTarget(year) otherwise
//   P5 store-dash getTargetsForDate  device-local mf_targets_v2; empty store here, so it returns DEFAULT_TARGETS
//   P6 at-a-glance getTgt            settings.targets (device-local, absent here) || DEFAULT_TARGETS
//   P7 raw DEFAULT_TARGETS           the hard-coded constants.js table (about 11 panels read it directly)
import { writeFileSync } from 'node:fs';
import { DEFAULT_TARGETS } from '../src/constants.js';
import { mergeTargetsForDate, applyLoadedMonthlyTargets, applyLoadedYearlyTargets } from '../src/engine/targets-by-date.js';
import { indexTargetOverrides, applyTargetOverrides } from '../src/engine/target-overrides.js';
import { tolMergedTarget } from '../src/engine/tolerance-status.js';
import { effectiveMonthlyTarget, effectiveYearlyTarget } from '../src/engine/targets-vs-actual.js';
import { resolveTarget } from '../src/engine/target-resolver.js';

const URL_ = process.env.VITE_SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_ || !KEY) { console.error('Need VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in env.'); process.exit(1); }
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const FROM = arg('from', '2026-12-01'), TO = arg('to', '2026-12-16'), ASOF = arg('asof', '2026-12-17'), CSV = arg('csv', '');

const get = async (t) => {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${URL_}/rest/v1/${t}?select=*`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Range-Unit': 'items', Range: `${off}-${off + 999}` } });
    if (!r.ok) throw new Error(`${t}: HTTP ${r.status}`);
    const rows = await r.json(); out.push(...rows); if (rows.length < 1000) break;
  }
  return out;
};
const strip = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));
const unpad = l => String(parseInt(l, 10));

// Column -> field maps mirror src/lib/supabase.js (loadAllMonthlyTargets / _yearlyRowToTargets / YEARLY_2027_COLS).
const MONTHLY = { tProdSales: 'sales_proj', tCrewLabor: 'crew_labor_pct', tBonusLabor: 'bonus_crew_pct', tLabor: 'labor_pct', tTpph: 'tpph_target', tFOBTarget: 'fob_target_pct', tFOBBonusBase: 'fob_bonus_base_pct', tFOBBase: 'base_food_pct' };
const YEARLY = { tOepe: 'oepe_pace', tPark: 'park_pct', tKvst: 'kvs_pace', tKvsu: 'kvs_usage_pct', tR2p: 'r2p_pace', tOsat: 'voice_osat_pct', tOsatB2B: 'osat_b2b_pct', tVoiceEAD: 'voice_ead_pct', t1800Contacts: 'contacts_1800', tDigAppPct: 'dig_app_pct', tDigAppGCRD: 'dig_app_gcrd', tMcdGCRD: 'mcd_gcrd', tMcdWait: 'mcd_wait_time', tMcdStars: 'mcd_star_rating', tHeadcount: 'headcount_target', tTpph: 'tpph_target', tLabor: 'labor_pct', tFOBTarget: 'fob_target_pct',
  tOepePk1: 'oepe_pk1', tOepePk2: 'oepe_pk2', tOepePk3: 'oepe_pk3', tR2pPk1: 'r2p_pk1', tR2pPk2: 'r2p_pk2', tR2pPk3: 'r2p_pk3', tKvstPk1: 'kvs_pk1', tKvstPk2: 'kvs_pk2', tKvstPk3: 'kvs_pk3', tKvsuPk1: 'kvs_usage_pk1', tKvsuPk2: 'kvs_usage_pk2', tKvsuPk3: 'kvs_usage_pk3', tParkPk1: 'park_pk1', tParkPk2: 'park_pk2', tParkPk3: 'park_pk3',
  tOepeDay: 'oepe_day', tParkDay: 'park_day', tKvstDay: 'kvs_day', tKvsuDay: 'kvs_usage_day', tR2pDay: 'r2p_day', tBonusLabor: 'bonus_labor_pct', tBonusFOB: 'bonus_fob_pct', tBonusOepe: 'bonus_oepe_open_11pm', tYearSales: 'year_sales_target', tYearGuests: 'year_guest_count_target' };
const map = (r, m) => strip(Object.fromEntries(Object.entries(m).map(([f, c]) => [f, r[c]])));

const [mRows, yRows, oRows] = await Promise.all([get('monthly_targets'), get('yearly_targets'), get('target_overrides').catch(() => [])]);
const allM = {}, allY = {};
for (const r of mRows) (allM[`${r.year}-${r.month}`] ||= {})[unpad(r.loc)] = map(r, MONTHLY);
for (const r of yRows) (allY[r.year] ||= {})[unpad(r.loc)] = map(r, YEARLY);
const ovIdx = indexTargetOverrides(oRows.map(r => ({ id: r.id, scope_type: r.scope_type, scope_id: r.scope_id, field: r.field, value: r.value })));
const data = { yearly: allY, monthly: allM, overrides: ovIdx };

// ds as the app holds it on the TODAY business day (what P1-P3 see no matter which date a screen is showing).
const ds = { ...applyLoadedMonthlyTargets({ monthlyTargets: {} }, allM, ASOF), ...applyLoadedYearlyTargets({ targets: {} }, allY, ASOF), targetOverrides: ovIdx };
ds.allMonthlyTargets = allM; ds.allYearlyTargets = allY;
const dsBlank = { allMonthlyTargets: allM, allYearlyTargets: allY, targetOverrides: ovIdx };

const locs = [...new Set([...Object.keys(allY[2027] || {}), ...Object.keys(allM['2026-12'] || {}), ...Object.keys(allM['2027-1'] || {})])].sort((a, b) => a - b);
const dates = []; for (let d = new Date(FROM + 'T12:00:00Z'); d <= new Date(TO + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) dates.push(d.toISOString().slice(0, 10));
const ym = d => { const [y, m] = d.split('-'); return `${y}-${+m}`; };

// [metric, lens, oldField, oldTier]  oldTier: 'monthly' (P4 reads effectiveMonthlyTarget) | 'yearly' (effectiveYearlyTarget)
const CASES = [
  ['laborPct', 'plan', 'tCrewLabor', 'monthly'], ['laborPct', 'bonus', 'tBonusLabor', 'monthly'],
  ['fobPct', 'plan', 'tFOBTarget', 'monthly'], ['fobPct', 'bonus', 'tFOBBonusBase', 'monthly'],
  ['tpph', 'plan', 'tTpph', 'monthly'], ['sales', 'plan', 'tProdSales', 'monthly'],
  ['oepe', 'peak', 'tOepe', 'yearly'], ['kvst', 'peak', 'tKvst', 'yearly'], ['kvsu', 'peak', 'tKvsu', 'yearly'], ['park', 'peak', 'tPark', 'yearly'], ['r2p', 'peak', 'tR2p', 'yearly'],
  ['oepe', 'day', 'tOepe', 'yearly'], ['kvst', 'day', 'tKvst', 'yearly'], ['park', 'day', 'tPark', 'yearly'],
  ['mcdGcrd', 'yearly', 'tMcdGCRD', 'yearly'], ['mcdWait', 'yearly', 'tMcdWait', 'yearly'], ['mcdStars', 'yearly', 'tMcdStars', 'yearly'],
  ['digAppGcrd', 'yearly', 'tDigAppGCRD', 'yearly'], ['digAppPct', 'yearly', 'tDigAppPct', 'yearly'],
  ['osat', 'yearly', 'tOsat', 'yearly'], ['osatB2b', 'yearly', 'tOsatB2B', 'yearly'], ['ead', 'yearly', 'tVoiceEAD', 'yearly'],
  ['contacts1800', 'yearly', 't1800Contacts', 'yearly'], ['headcount', 'yearly', 'tHeadcount', 'yearly'],
];
const SAME = (a, b) => a === b || (a != null && b != null && Math.abs(a - b) <= 1e-9 + 1e-6 * Math.max(Math.abs(a), Math.abs(b)));
const nv = v => (typeof v === 'number' && isFinite(v) ? v : null);

const PATHS = ['P1 App.mergedTargets', 'P2 tolMergedTarget', 'P3 review mergedTargetsForLoc', 'P4 targets-vs-actual effective*', 'P5 store-dash getTargetsForDate', 'P6 at-a-glance getTgt', 'P7 raw DEFAULT_TARGETS'];
function oldValues(L, date, field, tier) {
  const dflt = DEFAULT_TARGETS[L] || {};
  const p1 = mergeTargetsForDate(ds, L, ASOF, dflt);
  const p3 = applyTargetOverrides(mergeTargetsForDate(ds, L, ASOF, dflt), ovIdx, L);
  const p2 = tolMergedTarget(ds, L, {});
  const p4 = tier === 'monthly' ? effectiveMonthlyTarget(L, ym(date), allM) : effectiveYearlyTarget(L, +date.slice(0, 4), allY);
  return [nv(p1[field]), nv(p2[field]), nv(p3[field]), nv(p4[field]), nv(dflt[field]), nv(dflt[field]), nv(dflt[field])];
}
// "What would this path say if it had used the month/year of the date viewed?" -- used to prove a date-basis explanation.
function oldAtViewed(L, date, field) { return nv(mergeTargetsForDate(dsBlank, L, date, DEFAULT_TARGETS[L] || {})[field]); }

// Which layer of the old path produced oldV: 'default' | 'monthly' | 'yearly' (provenance, measured by re-running the
// path WITHOUT the DEFAULT_TARGETS layer, so a default that happens to equal a sheet value is not mistaken for it).
function layerOf(pi, L, date, field, tier, oldV) {
  if (oldV == null) return null;
  if (pi >= 4 && pi <= 6) return 'default';
  if (pi === 3) { const o = tier === 'monthly' ? ((allM[ym(date)] || {})[L] || {}) : ((allY[+date.slice(0, 4)] || {})[L] || {}); return o[field] != null ? tier : 'default'; }
  const bare = pi === 1 ? { ...((ds.targets || {})[L] || {}), ...((ds.monthlyTargets || {})[L] || {}) } : mergeTargetsForDate(ds, L, ASOF, {});
  if (bare[field] == null) return 'default';
  return ((ds.monthlyTargets || {})[L] || {})[field] != null ? 'monthly' : 'yearly';
}

function explain({ pi, L, date, metric, lens, field, tier, oldV, res }) {
  const layer = layerOf(pi, L, date, field, tier, oldV);
  const holdsToday = pi <= 2; // P1-P3 resolve the business day they were loaded for, not the date viewed
  const monthShift = holdsToday && ym(date) !== ym(ASOF), yearShift = holdsToday && date.slice(0, 4) !== ASOF.slice(0, 4);
  if (res.source && String(res.source).startsWith('override')) return 'resolver applied a target_overrides value';
  if (res.value == null && oldV != null) {
    if (layer === 'default') return lens === 'yearly' && /^mcd/.test(metric) && (L === '43380' || L === '43701') && date >= '2027-01-01'
      ? 'old path fills a default where the target is deliberately blank (store not on delivery platforms); resolver returns null, never a default'
      : `old path fills a built-in DEFAULT_TARGETS value; the sheet has no ${lens} target for that date, resolver returns null (no default)`;
    if (layer === 'monthly' && lens === 'bonus') return 'old flat merge reads the MONTHLY bonus value; the yearly sheet for that year carries no bonus value, so the resolver returns null and flags monthly-bonus-ignored';
    if (layer === 'monthly') return 'old path reads the monthly sheet for a yearly-lens metric; resolver reads the yearly row only';
    if (layer === 'yearly' && lens === 'plan') return 'old monthly-over-yearly flat merge falls back across tiers for a metric with no declared yearly equivalent; resolver does not substitute (D7)';
    if (layer === 'yearly' && lens === 'day') return 'old field is the 3-peak target; the yearly sheet for that year has no total-day target, resolver returns null (D7)';
    if (layer === 'yearly' && yearShift) return /^mcd/.test(metric) && (L === '43380' || L === '43701')
      ? `old path reads TODAY's year (${ASOF.slice(0, 4)}) and shows a value for a store that is not on the delivery platforms; the year viewed (${date.slice(0, 4)}) is a deliberate blank, resolver returns null`
      : `old path reads TODAY's year (${ASOF.slice(0, 4)}), not the year viewed (${date.slice(0, 4)}), which has no value`;
    return null;
  }
  if (res.value != null && oldV == null) {
    if (pi >= 4 && pi <= 6) return 'old path is the hard-coded table and carries no such field; resolver reads the sheet';
    if (monthShift || yearShift) return `old path resolved TODAY's month/year (${ym(ASOF)}), which has no value; resolver reads the month/year viewed`;
    return `old path carries no ${field} for this store/date (tier it reads has no value)`;
  }
  // both present, different values
  if (layer === 'default') return lens === 'day'
    ? 'old Daily-tab/Peak value is the built-in peak-period default; resolver is the total-day sheet target (D8/D7)'
    : 'old path shows the built-in DEFAULT_TARGETS value; the sheet for the date viewed has a different value';
  if (layer === 'monthly' && lens === 'bonus' && !monthShift) return 'old flat merge reads the MONTHLY bonus value; resolver uses the yearly bonus and flags the monthly difference (card)';
  if (layer === 'monthly' && monthShift) return `old path used TODAY's month (${ym(ASOF)}); resolver used the month viewed (${ym(date)})`;
  if (layer === 'yearly' && yearShift) return `old path used TODAY's year (${ASOF.slice(0, 4)}); resolver used the year viewed (${date.slice(0, 4)})`;
  if (layer === 'yearly' && lens === 'day') return 'old field is the 3-peak target; resolver day lens is the total-day target (D7)';
  if (lens === 'bonus' && field === 'tFOBBonusBase') return 'old reads monthly "Bonus Food Over Base"; resolver reads the yearly bonus FOB (card: bonus FOB always from the yearly field)';
  return null;
}

const stats = { total: 0, same: 0, diff: 0, byPath: {}, byMetric: {}, byExplain: {}, unexplained: [] };
const rows = []; // run-length compressed: same (loc, path, metric, lens, old, new, explanation) across consecutive dates
const open = new Map();
for (const L of locs) {
  for (const date of dates) {
    for (const [metric, lens, field, tier] of CASES) {
      const res = resolveTarget(L, date, metric, lens, data);
      const olds = oldValues(L, date, field, tier);
      for (let pi = 0; pi < PATHS.length; pi++) {
        stats.total++;
        const oldV = olds[pi];
        if (SAME(oldV, res.value)) { stats.same++; continue; }
        const why = explain({ pi, L, date, metric, lens, field, tier, oldV, res });
        stats.diff++;
        const k = `${L}|${pi}|${metric}|${lens}|${oldV}|${res.value}`;
        stats.byPath[PATHS[pi]] = (stats.byPath[PATHS[pi]] || 0) + 1;
        const mk = `${metric}/${lens}`; stats.byMetric[mk] = (stats.byMetric[mk] || 0) + 1;
        const ek = why || 'UNEXPLAINED'; stats.byExplain[ek] = (stats.byExplain[ek] || 0) + 1;
        if (!why) stats.unexplained.push({ L, date, path: PATHS[pi], metric, lens, oldV, res: res.value, source: res.source });
        let r = open.get(k);
        if (r) { r.to = date; r.days++; }
        else { r = { loc: L, path: PATHS[pi], metric, lens, field, old: oldV, resolver: res.value, source: res.source, why: ek, from: date, to: date, days: 1 }; open.set(k, r); rows.push(r); }
      }
    }
  }
}
// Resolver-side flags (bonus mismatches) once per store/month, for the report.
const flagRows = [];
for (const L of locs) for (const date of [dates[0]]) for (const [metric, lens] of [['laborPct', 'bonus'], ['fobPct', 'bonus']]) {
  const res = resolveTarget(L, date, metric, lens, data);
  for (const f of res.flags) flagRows.push({ loc: L, metric, ...f });
}

console.log(`window ${FROM}..${TO}  asof ${ASOF}  stores ${locs.length}  dates ${dates.length}  metric/lens cases ${CASES.length}  old paths ${PATHS.length}`);
console.log(`overrides rows: ${oRows.length}  monthly tables: ${Object.keys(allM).sort().join(', ')}  yearly years: ${Object.keys(allY).join(', ')}`);
console.log(`comparisons ${stats.total}  identical ${stats.same}  different ${stats.diff}  unexplained ${stats.unexplained.length}`);
console.log('\nDifferences by old path:'); for (const [k, v] of Object.entries(stats.byPath)) console.log('  ' + k.padEnd(40), v);
console.log('\nDifferences by metric/lens:'); for (const [k, v] of Object.entries(stats.byMetric).sort((a, b) => b[1] - a[1])) console.log('  ' + k.padEnd(24), v);
console.log('\nDifferences by explanation:'); for (const [k, v] of Object.entries(stats.byExplain).sort((a, b) => b[1] - a[1])) console.log('  ' + String(v).padStart(7) + '  ' + k);
console.log(`\nBonus flags raised (monthly bonus differs from yearly or has no yearly): ${flagRows.length}`);
const fc = {}; for (const f of flagRows) fc[`${f.metric}/${f.code}/${f.month}`] = (fc[`${f.metric}/${f.code}/${f.month}`] || 0) + 1;
for (const [k, v] of Object.entries(fc).sort()) console.log('  ' + k.padEnd(50), v);
const ex = {}; for (const u of stats.unexplained) { const k = `${u.path}|${u.metric}/${u.lens}`; (ex[k] ||= []).push(u); }
console.log(`\nTop unexplained (${stats.unexplained.length} total, grouped path|metric):`);
for (const [k, v] of Object.entries(ex).sort((a, b) => b[1].length - a[1].length).slice(0, 15)) console.log('  ' + String(v.length).padStart(6) + '  ' + k + '   e.g. store ' + v[0].L + ' ' + v[0].date + ' old=' + v[0].oldV + ' resolver=' + v[0].res);
if (CSV) {
  const head = 'store,path,metric,lens,old_field,old_value,resolver_value,resolver_source,date_from,date_to,days,explanation';
  const q = s => '"' + String(s).replace(/"/g, '""') + '"';
  writeFileSync(CSV, [head, ...rows.map(r => [r.loc, q(r.path), r.metric, r.lens, r.field, r.old ?? '', r.resolver ?? '', r.source ?? '', r.from, r.to, r.days, q(r.why)].join(','))].join('\n'));
  console.log(`\nwrote ${rows.length} run-length rows to ${CSV}`);
}
