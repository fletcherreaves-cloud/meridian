// @ts-nocheck
// ── My Store Today -- the numbers (card 6, role front doors) ─────────────────────────────────────────────────
// NO new metric lives here. Every figure is the SAME call the full Home makes, scoped to one store:
//   OEPE        -> engine/service-effective.js (layerServiceRows + rangeOrRecentWeek + avgOf), the exact layering
//                  at-a-glance.js's Service tile reads; target = the store's own `tOepe`.
//   Labor %     -> metric-source.js metricAvg(ds,[loc],range,'laborPct'), the call at-a-glance.js's laborSec makes.
//   Act vs Need -> metricAvg(ds,[loc],range,'actVsNeed'), same call (a SIGNED hour gap; negative = understaffed).
//   Sales vs plan -> tracking-to-plan.js intradayPace (today) and periodPace().weekly (week), the Tracking to Plan tile's
//                  own two functions; the store's plan is its official monthly $ target run-rate.
// "Week" is Home's default window (thisWeek(): Mon-Sun, data only up to today), so with the toolbar on its default the
// two screens read the same window. Every block carries its own date label, like Home's tiles.
import { layerServiceRows, rangeOrRecentWeek, avgOf } from './service-effective.js';
import { metricAvg } from './metric-source.js';
import { intradayPace, periodPace } from './tracking-to-plan.js';
import { resolveLaborTarget } from './labor-basis.js';
import { DEFAULT_TARGETS, unpadLoc } from '../constants.js';
import { businessDate, thisWeek } from '../utils/date.js';

const dk = d => (d instanceof Date ? d.toISOString() : String(d || '')).slice(0, 10);
const md = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return m + '/' + d; };
const rangeLabel = (a, b) => (a === b ? md(a) : md(a) + '-' + md(b));

export function computeMyStoreToday(ds, loc, { now = new Date(), darRows = [], targets, week } = {}) {
  const L = String(unpadLoc(loc));
  const todayKey = businessDate(now);
  const wk = week || thisWeek();
  const wkS = dk(wk.s), wkE = dk(wk.e);
  const t = (targets && targets[L]) || DEFAULT_TARGETS[L] || {};

  // ── Service (OEPE) ── pooled rows first (Home's own _recentWeek is district-wide), THEN narrowed to this store.
  const sel = rangeOrRecentWeek(layerServiceRows(ds), wk);
  const mine = sel.rows.filter(r => String(unpadLoc(r.loc)) === L);
  const weekOepe = avgOf(mine, 'oepe');
  const withOepe = mine.filter(r => r.oepe > 0).sort((a, b) => dk(b.date).localeCompare(dk(a.date)));
  const newest = withOepe[0] || null;
  const oepeDays = mine.map(r => dk(r.date)).sort();
  const oepe = {
    target: t.tOepe > 0 ? t.tOepe : null,
    week: weekOepe,
    weekLabel: oepeDays.length ? rangeLabel(oepeDays[0], oepeDays[oepeDays.length - 1]) : null,
    weekStale: !!sel.isStale,
    // "today" = today's business day if a row exists; otherwise the newest day we do have, labelled with ITS date --
    // never a stale number dressed as today's.
    today: newest ? newest.oepe : null,
    todayDate: newest ? dk(newest.date) : null,
    todayIsToday: !!(newest && dk(newest.date) === todayKey),
  };

  // ── Labor ── same calls as laborSec, one store, the week window.
  const laborPct = metricAvg(ds, [L], wk, 'laborPct');
  const avn = metricAvg(ds, [L], wk, 'actVsNeed');
  const labor = {
    pct: laborPct, avn, target: resolveLaborTarget(t),
    label: rangeLabel(wkS, wkE < todayKey ? wkE : todayKey),
  };

  // ── Sales vs forecast ──
  const todayRows = (darRows || []).filter(r => r && r.dt === todayKey && String(unpadLoc(r.loc)) === L);
  const intra = intradayPace(todayRows);
  const allFallback = todayRows.length > 0 && todayRows.every(r => r._src === 'lifelenz' || r._src === 'manual');
  const per = periodPace(ds, [L], { today: now });
  const sales = {
    todayDate: todayKey,
    todayPct: intra && intra.fullProj > 0 ? intra.projectedEOD / intra.fullProj * 100 : null, // Home's "Daily" cell
    todayPace: intra ? intra.pacePct : null,                                                   // Home's "Hourly" cell
    todayActual: intra ? intra.doneActual : null,
    todayProjected: intra ? intra.projectedEOD : null,
    todayPaused: !intra && allFallback,
    weekPct: per.weekly.pacePct, weekActual: per.weekly.actual, weekPlan: per.weekly.plan,
    weekLabel: rangeLabel(dk(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), dk(new Date(now.getFullYear(), now.getMonth(), now.getDate()))),
  };

  return { loc: L, todayKey, week: { s: wkS, e: wkE }, oepe, labor, sales };
}
