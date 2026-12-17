// @ts-nocheck
// Smart Targets as a proposal engine (card req-1797474900012). The forecasting math is NOT touched here (the
// simple trailing family stays the verdict); this file only fixes what the math is fed and what it is compared to:
//
//   1. plannedMonth        which month is being planned, set by the 4am business day (never the calendar date)
//   2. smartOfficial       the Official column = the uploaded monthly target for THAT month, through the shared
//                          target resolver ('plan' lens). Null when nothing is uploaded; never DEFAULT_TARGETS.
//   3. fobMonthlyCurrent   FOB monthly points from a current source: the FOB workbook / Purchase Ledger snapshots
//                          (fob_rows) beat the frozen qsr_fob pull wherever they cover more of the month
//   4. darOepeDaily        whole-day OEPE w/o Parked from the Daily Activity Report upload (dar_rows), gc-weighted
//   5. fobApplyParts       the six FOB parts, split so they add back to the total that gets written
//   6. smartBasisNote      the one-line "what this number is built from" shown on screen

import { resolveTarget } from './target-resolver.js';
import { yearlyDataFor } from './oepe-windows.js';

const pad2 = n => String(n).padStart(2, '0');
const normLoc = l => String(parseInt(String(l == null ? '' : l).replace(/\D/g, ''), 10) || '');
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// The month a proposal is FOR: the month after the one the 4am business day falls in. `businessYmd` is
// businessDate()'s output; pass it in so this stays pure (at 2am on the 1st the business day is still last month).
export function plannedMonth(businessYmd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(businessYmd || ''));
  if (!m) return null;
  let ty = +m[1], tm = +m[2] + 1;
  if (tm > 12) { tm = 1; ty++; }
  const first = `${ty}-${pad2(tm)}-01`;
  const daysInMonth = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return { ty, tm, first, daysInMonth, label: `${MONTH_NAMES[tm - 1]} ${ty}`, key: `${ty}-${tm}` };
}

// Smart metric key -> the resolver id + lens its Official column reads.
//  * sales / labor / FOB / TPPH / base food / paper / disc-coup: the MONTHLY sheet ('plan' lens).
//  * OEPE and R2P are graded as total-day speeds here, so they read the yearly total-day targets ('day' lens).
//  * avg check and promo % have no monthly or yearly target field at all: their Official is blank, not a default, until a
//    proposal is accepted for the planned month (an accepted target_overrides row), which the 'day' lens then serves.
export const SMART_OFFICIAL = {
  sales:     { id: 'sales',        lens: 'plan' },
  laborpct:  { id: 'laborPct',     lens: 'plan' },
  fob:       { id: 'fobPct',       lens: 'plan' },
  tpph:      { id: 'tpph',         lens: 'plan' },
  basefood:  { id: 'baseFoodPct',  lens: 'plan' },
  papercost: { id: 'paperCostPct', lens: 'plan' },
  disccoup:  { id: 'discCoupPct',  lens: 'plan' },
  oepe:      { id: 'oepe',         lens: 'day' },
  r2p:       { id: 'r2p',          lens: 'day' },
  // No yearly column: blank until a store's proposal is ACCEPTED (a scoped override for the planned month), then that value.
  avgcheck:  { id: 'avgCheck',     lens: 'day' },
  promopct:  { id: 'promoPct',     lens: 'day' },
};
const COMPONENT_IDS = { compWaste: 'compWaste', rawWaste: 'rawWaste', condiment: 'condiment', empFood: 'empFood', statLoss: 'statLoss', unex: 'unexDiff' };

function dataFor(ds) {
  return { yearly: yearlyDataFor(ds), monthly: (ds && ds.allMonthlyTargets) || {}, overrides: ds && ds.targetOverrides };
}

// Labor % Official can be read two ways (owner, card req-1797474900003): the monthly Crew Labor % target (default; what the
// Monthly tab grades) or the yearly sheet's Labor % column. Both are graded against the same punched-labor actual, so this
// changes the target and its label only. 'both' reads the monthly one as the primary and returns the yearly one alongside.
export const LABOR_BASES = ['monthly', 'yearly', 'both'];
export const LABOR_BASIS_NOTE = 'Monthly Crew Labor % is set each month and is what the Monthly tab grades; Yearly Labor % is the annual sheet\'s one figure for the year and is a separate target that need not match it. Either is compared with the same punched labor.';
export const normLaborBasis = b => (LABOR_BASES.includes(b) ? b : 'monthly');

// { value, source, field, temporary, temporaryNote } for one store and the planned month. value is null when nothing is
// uploaded. temporary is the resolver's own flag (yearly fallback in use because the month has no monthly value).
// opts.laborBasis ('monthly' | 'yearly' | 'both') only matters for the labor metric.
export function smartOfficial(ds, metricKey, loc, planned, opts = {}) {
  const spec = SMART_OFFICIAL[metricKey];
  if (!spec || !planned) return { value: null, source: null, field: null, temporary: false, temporaryNote: null };
  const lens = metricKey === 'laborpct' && opts.laborBasis === 'yearly' ? 'yearly' : spec.lens;
  const r = resolveTarget(loc, planned.first, spec.id, lens, dataFor(ds));
  const out = { value: r.value, source: r.source, field: r.field, temporary: !!r.temporary, temporaryNote: r.temporaryNote || null };
  if (metricKey === 'laborpct' && opts.laborBasis === 'both') {
    const y = resolveTarget(loc, planned.first, spec.id, 'yearly', dataFor(ds));
    out.alt = { value: y.value, source: y.source, field: y.field, label: 'Yearly Labor %' };
  }
  return out;
}
export function smartOfficialComponent(ds, compKey, loc, planned) {
  const id = COMPONENT_IDS[compKey];
  if (!id || !planned) return null;
  return resolveTarget(loc, planned.first, id, 'plan', dataFor(ds)).value;
}

// ── FOB from a current source ────────────────────────────────────────────────────────────────────────────────────
// qsr_fob is frozen at 2026-11-17 and its later rows carry NO product sales, so the old "latest row per month" read
// either a stale partial month or (when the latest row was blank) dropped the month entirely. fob_rows holds dated
// snapshots from the FOB workbook / Purchase Ledger. Its dating (see fob-reference.js, "fob_rows dating is NOT
// uniform"): a 1st-stamped row describes the month it names, a month-end-stamped row covers that day, and any other
// row is an upload-day snapshot covering month-to-date through the day BEFORE. A snapshot with no product sales is
// unusable. Per (store, month) the candidate covering the most days wins; a tie goes to the later row, then to qsr_fob.
const FOB_COMPS = ['compWaste', 'rawWaste', 'condiment', 'empMeal', 'statVar', 'unexplained']; // fob_rows leg names
const COMP_KEYS = ['compWaste', 'rawWaste', 'condiment', 'empFood', 'statLoss', 'unex'];        // Smart's keys, same order

const ymdOf = d => {
  if (d instanceof Date) return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  return String(d || '').slice(0, 10);
};
const utcDay = ymd => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10));
const ymdFromUtc = ms => new Date(ms).toISOString().slice(0, 10);

// qsr_fob candidates: the latest row of each month that actually carries product sales.
function qsrFobCandidates(rows) {
  const best = new Map();
  for (const r of rows || []) {
    const sales = r && r.prodSalesAmt;
    if (!(sales > 0) || r.loc == null || !r.date) continue;
    const ymd = ymdOf(r.date);
    const loc = normLoc(r.loc);
    const k = loc + '|' + ymd.slice(0, 7);
    const ex = best.get(k);
    if (!ex || ymd > ex.cov) {
      const comps = {
        compWaste: (r.compWasteAmt || 0) / sales, rawWaste: (r.rawWasteAmt || 0) / sales, condiment: (r.condimentsAmt || 0) / sales,
        empFood: (r.empMgrMealsAmt || 0) / sales, statLoss: (r.statVarianceAmt || 0) / sales, unex: (r.unexplainedAmt || 0) / sales,
      };
      best.set(k, { loc, cov: ymd, from: 'qsr_fob', w: sales, comps, v: COMP_KEYS.reduce((a, c) => a + comps[c], 0) });
    }
  }
  return [...best.values()];
}

// fob_rows candidates, one per snapshot: coverage date + the month it covers.
function sheetFobCandidates(rows, todayYmd) {
  const out = [];
  for (const r of rows || []) {
    if (!r || r.loc == null || !r.date) continue;
    const sales = Number(r.sales);
    const total = Number(r.fobPct);
    if (!(sales > 0) || r.fobPct == null || !isFinite(total)) continue;
    const ymd = ymdOf(r.date);
    const lastDay = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7), 0)).getUTCDate();
    const day = +ymd.slice(8, 10);
    let cov;
    if (day === 1) {
      const monthEnd = ymd.slice(0, 7) + '-' + pad2(lastDay);
      if (todayYmd && monthEnd >= todayYmd) continue; // a still-open month cannot have a full-month row
      cov = monthEnd;
    } else if (day === lastDay) cov = ymd;
    else cov = ymdFromUtc(utcDay(ymd) - 86400000);
    const raw = FOB_COMPS.map(k => (isFinite(Number(r[k])) && r[k] != null ? Number(r[k]) : 0));
    const comps = {}; COMP_KEYS.forEach((k, i) => { comps[k] = raw[i]; });
    out.push({ loc: normLoc(r.loc), cov, stamped: ymd, from: 'fob_rows', w: sales, comps, v: total });
  }
  return out;
}

// One point per (store, month): { loc, date, v, w, comps, src }. `date` is the coverage date as a UTC-midnight Date.
export function fobMonthlyCurrent(qsrFobRows, sheetRows, opts = {}) {
  const today = opts.todayYmd || null;
  const cands = [...sheetFobCandidates(sheetRows, today), ...qsrFobCandidates(qsrFobRows)];
  const best = new Map();
  for (const c of cands) {
    const k = c.loc + '|' + c.cov.slice(0, 7);
    const ex = best.get(k);
    const better = !ex || c.cov > ex.cov
      || (c.cov === ex.cov && c.from === 'fob_rows' && ex.from === 'qsr_fob')
      || (c.cov === ex.cov && c.from === ex.from && (c.stamped || '') > (ex.stamped || ''));
    if (better) best.set(k, c);
  }
  return [...best.values()].map(c => ({ loc: c.loc, date: new Date(c.cov + 'T00:00:00Z'), v: c.v, w: c.w, comps: c.comps, src: c.from }));
}

// ── OEPE from the Daily Activity Report ──────────────────────────────────────────────────────────────────────────
// dar_rows (the owner's daily DAR upload) carries OEPE W/O Parked per hour or per quarter hour, and the same report
// the workbook reads. Whole-day OEPE = guest-count-weighted mean of those slots. A slot with no OEPE reading (0 or
// null) is left out of BOTH the numerator and the weight, so an unmeasured hour never drags the day toward zero.
// Callers pass rows already de-overlaid (repairDarHourlyOverlay in supabase.js) so an hourly + quarter-hour upload of
// the same day is not double counted.
export function darOepeDaily(rows) {
  const by = new Map();
  for (const r of rows || []) {
    if (!r || r.loc == null || !r.date) continue;
    const oe = Number(r.oepePk), gc = Number(r.gc);
    if (!(oe > 0) || !(gc > 0)) continue;
    const date = ymdOf(r.date);
    const k = normLoc(r.loc) + '|' + date;
    let a = by.get(k); if (!a) { a = { loc: normLoc(r.loc), date, n: 0, w: 0 }; by.set(k, a); }
    a.n += oe * gc; a.w += gc;
  }
  return [...by.values()].map(a => ({ loc: a.loc, date: new Date(a.date + 'T00:00:00Z'), v: a.n / a.w, w: a.w }));
}

// ── Apply FOB with its parts in step ─────────────────────────────────────────────────────────────────────────────
export const FOB_PART_COLS = {
  compWaste: 'comp_waste_pct', rawWaste: 'raw_waste_pct', condiment: 'condiment_pct',
  empFood: 'emp_food_pct', statLoss: 'stat_loss_pct', unex: 'unex_diff_pct',
};
const r6 = v => Math.round(v * 1e6) / 1e6;

// total = the Smart FOB written to fob_target_pct; parts = {compKey: smart share}. Returns {val, extra} where extra holds the
// six part columns rounded to 6 places and corrected so they add back to the rounded total EXACTLY (the residual goes to
// the largest part). null when the parts are missing, so the caller can refuse rather than write a total with stale parts.
export function fobApplyParts(total, parts) {
  if (!(typeof total === 'number' && isFinite(total)) || !parts) return null;
  const keys = Object.keys(FOB_PART_COLS);
  if (!keys.every(k => typeof parts[k] === 'number' && isFinite(parts[k]))) return null;
  const val = r6(total);
  const rounded = {}; let sum = 0;
  for (const k of keys) { rounded[k] = r6(parts[k]); sum += rounded[k]; }
  const resid = r6(val - sum);
  if (resid !== 0) {
    const big = keys.reduce((a, k) => (Math.abs(rounded[k]) > Math.abs(rounded[a]) ? k : a), keys[0]);
    rounded[big] = r6(rounded[big] + resid);
  }
  const extra = {}; for (const k of keys) extra[FOB_PART_COLS[k]] = rounded[k];
  return { val, extra };
}

// ── What the screen says each number is built from ───────────────────────────────────────────────────────────────
export function smartBasisNote(metricKey, planned, salesSrc, opts = {}) {
  const target = planned ? planned.label : 'the planned month';
  const official = {
    sales: 'Official = the uploaded monthly Product Sales target for ' + target,
    laborpct: opts.laborBasis === 'yearly' ? 'Official = the yearly Labor % target (the annual sheet\'s labor column), not the monthly Crew Labor %'
      : opts.laborBasis === 'both' ? 'Official = the uploaded monthly Crew Labor % target for ' + target + ', with the yearly Labor % beside it'
      : 'Official = the uploaded monthly Crew Labor % target for ' + target,
    fob: 'Official = the uploaded monthly FOB target for ' + target,
    tpph: 'Official = the uploaded monthly TPPH target for ' + target,
    basefood: 'Official = the uploaded monthly Base Food target for ' + target,
    papercost: 'Official = the uploaded monthly Paper Cost target for ' + target,
    disccoup: 'Official = the uploaded monthly Disc/Coup target for ' + target,
    oepe: 'Official = the yearly total-day OEPE target',
    r2p: 'Official = the yearly total-day R2P target',
  }[metricKey] || 'No uploaded target exists for this metric, so Official stays blank';
  const smart = {
    sales: salesSrc === 'dar'
      ? 'Smart sales = product net sales from the Daily Activity Report, summed per month'
      : 'Smart sales = All Net Sales from the Sales Ledger, summed per month (the Official target is Product Sales, so expect a small basis gap)',
    oepe: 'Smart OEPE = OEPE w/o Parked from the Daily Activity Report upload, whole day, weighted by guest count',
    fob: 'Smart FOB = latest FOB workbook / Purchase Ledger snapshot per month (qsr_fob only where it covers more of the month)',
  }[metricKey] || '';
  return [smart, official, 'Closed stores are left out and do not count as peers'].filter(Boolean).join(' · ');
}
