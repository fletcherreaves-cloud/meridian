// @ts-nocheck
// ── Store Cockpit — Food Cost + Labor & Scheduling tabs (dispatch #204) ──────────────────────
// Owner-approved concept ("I am a fan of the store cockpit"). Design reference:
// memory/design-refs/store-cockpit-mockup.html — dark-first, McDonald's-gold accent, hero
// verdict band + driver bars + a flagship visual per tab. This file wires every number on that
// mockup to the REAL engines named in memory/dispatch-204.md, for the store actually selected
// in Store Analytics' District View. Content-only components (no ModalShell/own backdrop) —
// they render inside store-analytics.js's existing RoutePanelShell, matching dispatch #200's
// embedded LocationIntelligence pattern.
//
// Every number here is sourced through the named engines / metric-source.js — never a raw
// filter over labor/controls/FOB rows in ds, per CLAUDE.md's standing "source through the
// shared helpers" rule.
import * as React from 'react';
import { f$, fP, fPct } from '../utils/fmt.js';
import {
  loadQsrFob, loadQsrVarianceHistory, loadDailyActivityRangeForStore, loadStoreLaborConfig,
  loadInvCountSessions,
} from '../lib/supabase.js';
import { buildStoreFobReport } from '../engine/fob-report.js';
import { fobSnapshotByStore } from '../engine/eom-inventory.js';
import { currentFobRows } from '../engine/fob-current.js';
import { fobDailyTrace, biggestJumpDay, classTrace, FOB_CLASS_KEYS } from '../engine/variance-trace.js';
import { sessionsFromLog } from '../engine/count-cycle.js';
import { computeStoreDataDiscipline } from '../engine/waste-discipline.js';
import { scanAllPairs } from '../engine/signal-registry.js';
import { evaluateCashIntegrity, formatCashWindow } from '../engine/cash-integrity.js';
import { resolveLaborTarget } from '../engine/labor-basis.js';
import { computeLaborGapSplit, laborCoachVerdict, DEFAULT_LABOR_COACH_HRS_PER_DAY } from '../engine/labor-gap-split.js';
import { overnightOpenness, overnightExcessByStore } from '../engine/labor-standard.js';
import {
  metricSeries, metricRate, ensureLazyFill, isLazyFillPending, isLazyFillError,
} from '../engine/metric-source.js';
import { addD, dKey, lastClosedBusinessDay, dowOf, businessDate } from '../utils/date.js';
import { DEF_SETTINGS } from '../constants.js';
import { CoachingModal } from './coaching-modal.js';
import { InfoIcon } from '../engine/forecast.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const { useState, useEffect, useMemo } = React;

// ── Shared visual primitives — mirrors the mockup's card/pill/driver-bar shapes using this
// app's own CSS custom-property ladder (--surf/--surf2/--surf3/--bdr/--bdr2/--text/--text2/
// --text3/--good/--warn/--crit/--amber/--blue/--orange), never a hardcoded rgba(255,255,255,x)
// (CLAUDE.md's standing white-alpha rule) — color-mix(in srgb, var(--x) N%, transparent) tints
// the token itself, so it stays correct in both themes automatically. ──────────────────────────
const tint = (v, pct) => `color-mix(in srgb, var(${v}) ${pct}%, transparent)`;
const mixBg = (v, pct, base = '--surf3') => `color-mix(in srgb, var(${v}) ${pct}%, var(${base}))`;

const STATUS_COLOR = { good: 'var(--good)', warn: 'var(--warn)', crit: 'var(--crit)', flat: 'var(--text3)' };

// Plain-language-first subtitle with the technical statistics reachable on hover, per
// CLAUDE.md's "Voice by role" standing rule — "say the number AND the decision," the jargon
// stays exact underneath but is never the thing the operator hits unexplained (owner, live:
// "Most people would have no clue what that even means" re: this exact "Pearson r ·
// Benjamini–Hochberg FDR-guarded · dot = significant" line). `title` gives native-tooltip depth,
// the same affordance CorrRow's own significance dot already uses two components down.
function JargonTip(plain, jargon) {
  return span(null, plain, ' ',
    span({ title: jargon, style: { cursor: 'help', color: 'var(--text3)', fontWeight: 700, borderBottom: '1px dotted var(--text3)' } }, 'ⓘ'));
}

function Card({ title, sub, accent, style }, ...children) {
  return div({ style: {
    background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--rl)',
    padding: '16px 18px', borderLeft: accent ? '3px solid ' + accent : undefined, ...style,
  } },
    title && div({ style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 12, flexWrap: 'wrap' } },
      span({ style: { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: accent || 'var(--text2)' } }, title),
      sub && span({ style: { fontSize: 10, color: 'var(--text3)' } }, sub)),
    ...children);
}

// action (owner, live, 2026-10-14: "great opportunity to wire this to add to coaching as well")
// — an optional node (the "🎯 Coach" button both call sites below supply) rendered inline next
// to the label, so starting a real coaching cycle (#208) is one click from the exact narrative
// that justified it, not a separate trip to Patch Heatmap to find the same finding again.
function VerdictBand(label, textNode, whyNode, action) {
  return div({ style: {
    display: 'flex', gap: 10, padding: '11px 14px', background: 'var(--surf2)',
    border: '.5px solid var(--bdr)', borderLeft: '3px solid var(--amber)', borderRadius: 8, marginTop: 12,
  } },
    div({ style: { fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--amber)', flexShrink: 0, paddingTop: 1 } }, 'Coach'),
    div({ style: { flex: 1 } },
      div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 } },
        div({ style: { fontSize: 12.5, fontWeight: 600, lineHeight: 1.5, color: 'var(--text)' } }, textNode),
        action),
      whyNode && div({ style: { fontSize: 10.5, color: 'var(--text2)', marginTop: 7, paddingTop: 7, borderTop: '.5px solid var(--bdr)', lineHeight: 1.5 } }, whyNode)));
}

// Same "🎯 Coach" button + CoachingModal wiring patch-heatmap.js's "Coach this" already uses
// (dispatch #208) — one shared component so both VerdictBand call sites below stay identical,
// not two hand-copied versions that could drift.
function CoachThisButton({ loc, metricKey, ds, onCoachingSaved }) {
  const [open, setOpen] = useState(false);
  if (!metricKey) return null;
  return div(null,
    h('button', {
      onClick: () => setOpen(true),
      title: 'Start a coaching cycle for this store + metric (#208)',
      style: { fontSize: '8px', padding: '2px 7px', borderRadius: 3, background: 'transparent', color: 'var(--text3)', border: '.5px solid var(--bdr)', cursor: 'pointer', flexShrink: 0, whiteSpace: 'nowrap' },
    }, '🎯 Coach'),
    open && h(CoachingModal, {
      mode: 'start', loc, metricKey, ds,
      onClose: () => setOpen(false),
      onSaved: onCoachingSaved,
    })
  );
}

// One driver-bar row (Food Cost components, ranked).
function DriverRow({ rank, label, actualTxt, gapTxt, actualPct, targetPct, status }) {
  return div({ style: { display: 'grid', gridTemplateColumns: '128px 1fr 84px', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: '.5px solid var(--bdr)' } },
    div({ style: { fontSize: 11.5, fontWeight: 600 } }, span({ style: { color: 'var(--text3)', fontWeight: 400, marginRight: 5 } }, rank + '.'), label),
    div({ style: { position: 'relative', height: 16, background: 'var(--surf3)', borderRadius: 4 } },
      div({ style: { position: 'absolute', top: 0, left: 0, height: '100%', width: Math.max(2, Math.min(100, actualPct)) + '%', borderRadius: 4, background: STATUS_COLOR[status] } }),
      targetPct != null && div({ style: { position: 'absolute', top: -2, bottom: -2, width: 2, background: 'var(--text)', opacity: .5, left: Math.max(0, Math.min(100, targetPct)) + '%' } })),
    div({ style: { fontFamily: 'var(--mono)', fontSize: 11.5, fontWeight: 600, textAlign: 'right' } }, actualTxt,
      div({ style: { fontSize: 9.5, fontWeight: 500, color: 'var(--text3)' } }, gapTxt)));
}

function CorrRow({ a, b, r, sig }) {
  const mag = Math.min(Math.abs(r), 1) * 100;
  const pos = r >= 0;
  return div({ style: { display: 'grid', gridTemplateColumns: '1fr 120px 58px', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: '.5px solid var(--bdr)', fontSize: 11.5 } },
    div(null, span({ style: { fontWeight: 700 } }, a), ' ↔ ', span({ style: { color: 'var(--text2)' } }, b)),
    div({ style: { position: 'relative', height: 12, background: 'var(--surf3)', borderRadius: 3 } },
      div({ style: { position: 'absolute', left: '50%', top: -1, bottom: -1, width: 1, background: 'var(--bdr2)' } }),
      div({ style: { position: 'absolute', top: 1, bottom: 1, borderRadius: 3, background: pos ? 'var(--blue)' : 'var(--orange)', left: pos ? '50%' : (50 - mag / 2) + '%', width: (mag / 2) + '%' } })),
    div({ style: { fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 700, textAlign: 'right' } },
      (r >= 0 ? '+' : '') + r.toFixed(2), sig && span({ style: { display: 'inline-block', width: 5, height: 5, borderRadius: '50%', background: 'var(--amber)', marginLeft: 5 }, title: 'Statistically significant, FDR-guarded' })));
}

function CorrelationStrip({ results, emptyText }) {
  if (!results || !results.length) return div({ style: { fontSize: 11, color: 'var(--text3)', padding: '6px 0' } }, emptyText || 'No correlations surfaced yet for this store — needs more history.');
  return div(null, results.map((r, i) => h(CorrRow, { key: i, a: r.xLabel, b: r.yLabel, r: r.r, sig: r.fdrSig })));
}

function HeroNumber({ label, value, valueColor, delta, deltaColor, sub, oppLabel, oppValue }) {
  return div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' } },
    div(null,
      div({ style: { fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--text3)', marginBottom: 5 } }, label),
      div({ style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' } },
        span({ style: { fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 40, lineHeight: 1, color: valueColor || 'var(--text)' } }, value),
        delta != null && span({ style: { fontSize: 13, fontWeight: 600, color: deltaColor } }, delta)),
      sub && div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 4 } }, sub)),
    oppValue != null && div({ style: { textAlign: 'right' } },
      div({ style: { fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 21, color: 'var(--amber)' } }, oppValue),
      div({ style: { fontSize: 9.5, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em' } }, oppLabel)));
}

const gridStyle = (cols) => ({ display: 'grid', gridTemplateColumns: cols, gap: 12, marginBottom: 12 });

// ── Small date helpers, local to this file ───────────────────────────────────────────────────
function lastPeriods(period, n = 6) {
  const m = /^(\d{4})-(\d{2})$/.exec(period || '');
  if (!m) return period ? [period] : [];
  let y = +m[1], mo = +m[2] - 1;
  const out = [];
  for (let i = 0; i < n; i++) { const d = new Date(y, mo - i, 1); out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
  return out.reverse();
}
const statusOf = (deltaPP) => deltaPP == null ? 'flat' : deltaPP <= 0 ? 'good' : deltaPP <= 0.1 ? 'warn' : 'crit';

// ── Shared FOB rows loader — dispatch #208: same "read the copy App.js already loaded, fetch
// only if it genuinely isn't there yet" pattern eom-dashboard.js uses for ds.qsrFobRows
// (dispatch #211's perf fix), factored out so BOTH FoodCostCockpitTab and Overview's Tab Digest
// Food Cost tile share the one fallback-fetch effect instead of two copies of it. ──────────────
export function useFobRowsWithFallback(ds) {
  const dsFob = (ds && ds.qsrFobRows) || null;
  const [fobFallback, setFobFallback] = useState(null);
  useEffect(() => {
    if (dsFob && dsFob.length) return;
    let live = true;
    loadQsrFob().then(r => { if (live) setFobFallback(r || []); }).catch(() => { if (live) setFobFallback([]); });
    return () => { live = false; };
  }, [dsFob]);
  const raw = (dsFob && dsFob.length) ? dsFob : (fobFallback || []);
  const fobRows = useMemo(() => currentFobRows(ds, raw), [ds, raw]);   // sales base filled in, newest Operations Report snapshot added
  const pending = !(dsFob && dsFob.length) && fobFallback === null;
  return { fobRows, pending };
}

// ── Shared period-resolution/report-assembly — dispatch #208: this used to live INLINE inside
// FoodCostCockpitTab only (nowPeriod, lastPeriods(), monthlyByLoc, curSnap selection, the
// compActual/compTarget build, buildStoreFobReport call). Factored into one exported helper so
// Overview's Tab Digest Food Cost tile can get the same FOB %/gap/top-driver read without a
// second copy of this ~40-line assembly (CLAUDE.md's "check whether a helper exists before
// writing one" / never-duplicate-a-computation rule). `varRows` is OPTIONAL and defaults to
// none — the full cockpit tab passes its own self-loaded item-level variance (masking/topItems
// detail); a lighter caller (the Overview headline tile) can omit it entirely and still gets a
// correct fobPct/gapPP/topDriver/actions[0] (buildStoreFobReport handles varRows:[] gracefully —
// only the masking check and the statv action's example-item list go empty, never wrong).
export function computeFoodCostHeadline(loc, fobRows, t, opts = {}) {
  const { name, org, varRows } = opts;
  const locS = String(loc);
  const storeFobRows = (fobRows || []).filter(r => String(parseInt(r.loc, 10)) === locS);
  if (!storeFobRows.length) return null;
  const nowPeriod = new Date().toISOString().slice(0, 7);
  const months = lastPeriods(nowPeriod, 6);
  const byMonth = {};
  for (const mo of months) byMonth[mo] = fobSnapshotByStore(storeFobRows, mo);
  let reportPeriod = nowPeriod;
  for (let i = months.length - 1; i >= 0; i--) { const f = byMonth[months[i]] || {}; if (Object.values(f).some(x => x && x.fobPct != null)) { reportPeriod = months[i]; break; } }
  const monthlyByLoc = {};
  for (const mo of months) { if (mo > reportPeriod) continue; const f = byMonth[mo] || {}; const row = f[locS] || Object.values(f)[0]; if (row && row.fobPct != null) monthlyByLoc[mo] = row.fobPct; }
  const snap = byMonth[reportPeriod] || {};
  const curSnap = snap[locS] || Object.values(snap)[0] || null;
  if (!curSnap) return null;
  const compActual = curSnap.sales ? {
    statv: curSnap.statv / curSnap.sales, comp: curSnap.comp / curSnap.sales, raw: curSnap.raw / curSnap.sales,
    cond: curSnap.cond / curSnap.sales, emp: curSnap.emp / curSnap.sales, unex: curSnap.unex / curSnap.sales,
  } : null;
  const compTarget = { statv: t.tStatLoss, comp: t.tCompWaste, raw: t.tRawWaste, cond: t.tCondiment, emp: t.tEmpFood, unex: t.tUnex };
  const report = buildStoreFobReport(locS, {
    name, org, patch: null, fob: curSnap, target: t.tFOBTarget != null ? Number(t.tFOBTarget) : null,
    monthly: monthlyByLoc, varRows: (varRows || []).map(v => ({ descr: v.descr, wrin: v.wrin, dolDiff: v.dolDiff })),
    compActual, compTarget,
  });
  return { ...report, reportPeriod };
}

// ════════════════════════════════════════ FOOD COST TAB ═══════════════════════════════════════
export function FoodCostCockpitTab({ store, ds, onCoachingSaved }) {
  const loc = String(store.loc), t = store.t || {};

  // FOB rows — shared hook (see useFobRowsWithFallback above).
  const { fobRows, pending: fobPending } = useFobRowsWithFallback(ds);
  const storeFobRows = useMemo(() => fobRows.filter(r => String(parseInt(r.loc, 10)) === loc), [fobRows, loc]);

  // Report period — MTD if it has real (non-zero) FOB yet, else fall back to the latest
  // completed month, exactly like eom-dashboard.js's own FOB Report (owner's own review habit).
  // (computeFoodCostHeadline resolves this the same way; recomputed here too so `reportPeriod`
  // is available before varRows — which depends on it — can be fetched below.)
  const nowPeriod = new Date().toISOString().slice(0, 7);
  const { reportPeriod } = useMemo(() => {
    const months = lastPeriods(nowPeriod, 6);
    const byMonth = {};
    for (const mo of months) byMonth[mo] = fobSnapshotByStore(storeFobRows, mo);
    let rp = nowPeriod;
    for (let i = months.length - 1; i >= 0; i--) { const f = byMonth[months[i]] || {}; if (Object.values(f).some(x => x && x.fobPct != null)) { rp = months[i]; break; } }
    return { reportPeriod: rp };
  }, [storeFobRows, nowPeriod]);

  // Item-level variance — self-loaded, scoped to this one store + period (loadQsrVarianceHistory
  // is the scoped reader; never the district-wide loadQsrVarianceStat this tab has no use for).
  const [varRows, setVarRows] = useState(null);
  useEffect(() => {
    let live = true;
    setVarRows(null);
    loadQsrVarianceHistory({ loc, periods: [reportPeriod] })
      .then(r => { if (live) setVarRows((r || []).filter(v => v.dolDiff != null && v.dolDiff !== 0)); })
      .catch(() => { if (live) setVarRows([]); });
    return () => { live = false; };
  }, [loc, reportPeriod]);

  const report = useMemo(() => computeFoodCostHeadline(loc, storeFobRows, t, { name: store.name, org: store.org, varRows }),
    [storeFobRows, varRows, t, loc, store.name, store.org]);

  // Day-by-day variance trace + biggest-jump callout — the flagship visual, zero new data.
  // annotateTouchpoints (real-count bracketing) is DEFERRED here — it needs
  // analyzeCountCadence's session data (weekly-cadence.js), a separate load this tab doesn't
  // otherwise need; biggestJumpDay still works standalone (falls back to period-start as the
  // window bracket), so the callout is real, just less precise than the district FOB Report's
  // count-anchored version.
  const trace = useMemo(() => fobDailyTrace(storeFobRows, { loc, period: reportPeriod }), [storeFobRows, loc, reportPeriod]);
  const jump = useMemo(() => biggestJumpDay(trace), [trace]);
  // Per-class (Food/Condiment/Paper) $ swing (owner request 2026-11-05) — classTrace just
  // attaches each point's class breakdown to the same trace, zero new fetch.
  const clsTrace = useMemo(() => classTrace(trace), [trace]);

  // Real weekly/daily count-session touchpoints for the Day-by-Day Variance chart (owner,
  // live, 2026-11-12: "Still need to wire in the weekly and daily counts to this chart") — this
  // is the `annotateTouchpoints` deferral this tab's own trace comment already flagged.
  // Sourced from the SAME durable inv_count_sessions log Spot-Check Ruler/Huddle read
  // (sessionsFromLog, count-cycle.js) rather than weekly-cadence.js's older analyzeCountCadence
  // over qsr_raw_item_detail -- eom-dashboard.js's own dispatch #97 comment already states that
  // older basis was superseded by this log-backed one; this tab adopts the current one directly
  // rather than wiring up the superseded path.
  const [countSessions, setCountSessions] = useState(null);
  useEffect(() => {
    let live = true;
    setCountSessions(null);
    loadInvCountSessions({ period: reportPeriod })
      .then(rows => { if (live) setCountSessions(sessionsFromLog(rows).sessions[loc] || []); })
      .catch(() => { if (live) setCountSessions([]); });
    return () => { live = false; };
  }, [loc, reportPeriod]);

  // Data-discipline (waste-logging cadence) — lazy-fill, load-on-open, same shape as
  // analytics.js's FOBAnalysisPanel.
  const [wastePending, setWastePending] = useState(true);
  const [wasteFailed, setWasteFailed] = useState(false);
  useEffect(() => {
    const pending = ensureLazyFill('wasteRows');
    setWastePending(pending);
    if (!pending) { setWasteFailed(isLazyFillError('wasteRows')); return; }
    const id = setInterval(() => { if (!isLazyFillPending('wasteRows')) { setWastePending(false); setWasteFailed(isLazyFillError('wasteRows')); clearInterval(id); } }, 300);
    return () => clearInterval(id);
  }, []);
  const discipline = useMemo(() => {
    if (wastePending || wasteFailed || !ds) return null;
    const rows = (ds.wasteRows || []).filter(r => r && String(parseInt(r.loc, 10)) === loc);
    const d = computeStoreDataDiscipline(rows, { asOf: businessDate() });
    return d.find(x => x.loc === loc) || null;
  }, [ds, wastePending, wasteFailed, loc]);

  // Correlation strip — same scanAllPairs Scanner uses, scoped to this one store, monthly
  // (food_cost metrics are monthly-only) against everything (weather/calendar/controls/etc.).
  const scan = useMemo(() => (ds ? scanAllPairs(ds, { granularity: 'monthly', scopeLoc: loc }) : null), [ds, loc]);
  const foodCorr = useMemo(() => (scan ? scan.results.filter(r => r.xCat === 'Food Cost' || r.yCat === 'Food Cost').slice(0, 6) : []), [scan]);

  if (fobPending && !report) return div({ style: { padding: 30, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading Food Cost data…');
  if (!report) return div({ style: { padding: 30, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'No FOB data resolved yet for this store — check the auto QSRSoft pull or upload a Food Cost report.');

  const gapPP = report.gapPP;
  const comps = [...report.comps].sort((a, b) => (b.deltaPP ?? -999) - (a.deltaPP ?? -999));
  const maxComp = Math.max(1, ...comps.map(c => Math.max(c.actualPP || 0, c.tgtPP || 0))) * 1.15;

  const verdictText = report.actions[0]
    ? span(null, report.actions[0])
    : span(null, 'No action items — FOB is at or under target.');
  const whyText = report.topDriver
    ? `Why: unexplained shrink and waste usually trace to a small set of high-variance items or one component, not a store-wide issue — ${report.topDriver.label} is currently ${report.topDriver.deltaPP > 0 ? report.topDriver.deltaPP.toFixed(2) + 'pp over' : Math.abs(report.topDriver.deltaPP).toFixed(2) + 'pp under'} its own target.`
    : null;

  return div(null,
    div(gridStyle('1.3fr 1fr'),
      Card({ accent: 'var(--amber)' },
        HeroNumber({
          label: 'FOB % — Food Over Base · ' + reportPeriod,
          value: report.fobPct != null ? fP(report.fobPct) : '—',
          valueColor: report.overTarget ? 'var(--crit)' : report.underTarget ? 'var(--good)' : 'var(--text)',
          delta: gapPP != null ? (gapPP >= 0 ? '+' : '') + gapPP.toFixed(2) + 'pp' : null,
          deltaColor: gapPP != null ? (gapPP >= 0 ? 'var(--crit)' : 'var(--good)') : 'var(--text3)',
          sub: 'vs target ' + (report.target != null ? fP(report.target) : '—') + ' · ' + (report.sales ? f$(Math.round(report.sales)) + ' product sales' : ''),
          oppLabel: report.overTarget ? 'Monthly opportunity' : report.underTarget ? 'Monthly savings' : null,
          oppValue: report.overTarget ? f$(report.oppDollars) : report.underTarget ? f$(report.savingsDollars) : null,
        }),
        VerdictBand('Coach', verdictText, whyText, h(CoachThisButton, { loc, metricKey: 'fob_total_pct', ds, onCoachingSaved }))),
      Card({ title: 'Component Drivers', sub: 'actual vs. target, ranked worst→best' },
        div(null, comps.map((c, i) => h(DriverRow, {
          key: c.key, rank: i + 1, label: c.label,
          actualTxt: c.actualPP != null ? c.actualPP.toFixed(2) + '%' : '—',
          gapTxt: c.deltaPP != null ? (c.deltaPP >= 0 ? '+' : '') + c.deltaPP.toFixed(2) + 'pp' : '',
          actualPct: c.actualPP != null ? (c.actualPP / maxComp) * 100 : 0,
          targetPct: c.tgtPP != null ? (c.tgtPP / maxComp) * 100 : null,
          status: statusOf(c.deltaPP),
        })))),
    ),
    div(gridStyle('1fr 1fr'),
      Card({ title: 'Day-by-Day Variance', sub: '$ swing vs. prior day, ' + reportPeriod + ' · by class' },
        trace.length ? h(VarianceTrace, { trace: clsTrace, sessions: countSessions }) : div({ style: { fontSize: 11, color: 'var(--text3)', padding: 20, textAlign: 'center' } }, 'No daily FOB snapshots yet for this period.'),
        // Gated at >=$25, same threshold eom-dashboard.js's VarianceTraceChart callout uses
        // (line ~664) -- without it, a quiet-period trivial swing gets flagged with the same
        // critical red styling as a real jump (mass-review notes 70, 2026-10-13).
        jump && Math.abs(jump.delta) >= 25 && div({ style: { display: 'flex', gap: 10, marginTop: 12, padding: '9px 11px', background: tint('--crit', 8), border: '1px solid ' + tint('--crit', 30), borderRadius: 8 } },
          span({ style: { fontSize: 9, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--crit)', flexShrink: 0 } }, 'Biggest jump'),
          span({ style: { fontSize: 11.5, color: 'var(--text2)', lineHeight: 1.5 } },
            h('b', { style: { color: 'var(--text)' } }, jump.date + ' · ' + (jump.delta >= 0 ? '+' : '') + f$(Math.round(jump.delta))),
            ' single-day swing in total FOB. Window since ', h('b', { style: { color: 'var(--text)' } }, jump.windowStart || reportPeriod + '-01'), '.'))),
      Card({ title: 'Masking Check', sub: 'gross losses vs. gross gains', accent: report.masking ? 'var(--warn)' : undefined },
        (varRows == null) ? div({ style: { fontSize: 11, color: 'var(--text3)' } }, 'Loading item-level variance…')
        : div(null,
          div({ style: { display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 12, alignItems: 'center' } },
            div({ style: { textAlign: 'center' } }, div({ style: { fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 20, color: 'var(--crit)' } }, f$(Math.round(Math.abs(report.grossLoss)))), div({ style: { fontSize: 9.5, color: 'var(--text3)', textTransform: 'uppercase' } }, 'Gross losses')),
            div({ style: { color: 'var(--text3)', fontSize: 16, textAlign: 'center' } }, '−'),
            div({ style: { textAlign: 'center' } }, div({ style: { fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 20, color: 'var(--good)' } }, f$(Math.round(report.grossGain))), div({ style: { fontSize: 9.5, color: 'var(--text3)', textTransform: 'uppercase' } }, 'Gross gains'))),
          div({ style: { fontSize: 11.5, color: 'var(--text2)', marginTop: 12, lineHeight: 1.5 } },
            report.masking
              ? span(null, 'Net variance (', h('b', { style: { color: 'var(--text)' } }, f$(Math.round(report.net))), ') looks moderate, but it hides ', h('b', { style: { color: 'var(--text)' } }, f$(Math.round(Math.abs(report.grossLoss) + report.grossGain)) + ' in gross movement'), ' — verify the offsetting counts are real, not over-counts masking a true shortage.')
              : span(null, 'No material masking detected this period — gross gains do not meaningfully offset gross losses.')),
          discipline && div({ style: { display: 'flex', alignItems: 'center', gap: 9, marginTop: 13, paddingTop: 13, borderTop: '.5px solid var(--bdr)' } },
            span({ style: { width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: discipline.totalMissing > 0 ? 'var(--warn)' : 'var(--good)' } }),
            span({ style: { fontSize: 11, color: 'var(--text2)' } }, 'Waste-logging cadence: ',
              h('b', { style: { color: 'var(--text)' } }, discipline.totalMissing + ' missing in last 14 expected days'),
              discipline.estImpact ? span(null, ' · est. impact ', h('b', { style: { color: 'var(--text)' } }, '+' + f$(Math.round(discipline.estImpact)))) : null)),
          (!discipline && !wastePending) && div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 12 } }, wasteFailed ? 'Waste data failed to load.' : 'No submission pattern derivable yet for this store.'))),
    ),
    Card({ title: 'What Moves With Food Cost', sub: JargonTip('Metrics that tend to move with food cost — a dot means the pattern is real, not random noise', 'Pearson r · Benjamini–Hochberg FDR-guarded · dot = significant') },
      scan ? h(CorrelationStrip, { results: foodCorr }) : div({ style: { fontSize: 11, color: 'var(--text3)' } }, 'Scanning…')));
}

// Class line styling (owner request 2026-11-05: "add lines for the different classes
// (F/C/P)") — fixed hue + dash-pattern pairing, assigned in a fixed order and never cycled
// (dataviz skill's categorical rule). Colors are the only 3 non-status tokens this file's own
// header comment lists as its chart palette (--good/--warn/--crit stay reserved for status,
// never doubled as a series color). Dash pattern is a second, color-blind-safe encoding
// layered on top of hue — belt-and-suspenders for the 3 small swatches here, and required
// relief for what dataviz skill's validate_palette.js actually measures on this exact
// triplet: CVD-separation and the normal-vision floor both clear comfortably in BOTH modes
// (worst adjacent pair ~29 ΔE, well over the >=15 floor); light-mode contrast-vs-surface is
// a WARN (below 3:1), which the legend + per-point hover tooltip below satisfy as the
// skill's prescribed relief. Dark mode FAILS the skill's lightness-band check on these exact
// values — they're lifted from --amber/--blue/--orange, mode-independent globals already
// shipped elsewhere in this file for bars/dots — and re-tuning those globally for dark-mode
// line-chart lightness would touch every other call site in the app, out of this change's
// scope. Flagged here, measured, rather than silently papered over.
const CLASS_LINE = {
  food:      { color: 'var(--amber)',  dash: null,      label: 'Food' },
  condiment: { color: 'var(--blue)',   dash: '5,3',     label: 'Condiment' },
  paper:     { color: 'var(--orange)', dash: '2,2.5',   label: 'Paper' },
};

// SVG day-by-day variance trace, one line per F/C/P class plus a muted Total reference line
// (mirrors the mockup's inline SVG line chart, extended with the class breakdown). `trace` is
// variance-trace.js's classTrace() output — each point already carries `.cls.{food,
// condiment,paper}` alongside the existing `.delta.fob` total.
// Weekly/EOM/mid-month-paper cycle counts vs. a daily spot touch — same two-tier distinction
// sessionLabel() itself already encodes (a joined cycle-name string vs. "Spot check"/"Partial").
// Never a 3rd bucket invented here: these are the only two kinds a real inv_count_sessions row
// can resolve to.
const isCycleCount = (kind) => /Weekly|End of month|Mid-month paper/.test(kind || '');

function VarianceTrace({ trace, sessions }) {
  const W = 560, H = 150, padL = 6, padR = 6, padT = 10, padB = 20;
  const totalVals = trace.map(p => p.delta.fob || 0);
  const classVals = { food: [], condiment: [], paper: [] };
  for (const p of trace) for (const k of FOB_CLASS_KEYS) classVals[k].push((p.cls && p.cls[k]) || 0);
  // One shared axis across Total + all 3 classes (never a dual-axis/rescaled-per-line chart —
  // that's how a class's own swing gets visually overstated relative to the others).
  const allVals = [...totalVals, ...classVals.food, ...classVals.condiment, ...classVals.paper];
  const minV = Math.min(0, ...allVals), maxV = Math.max(0, ...allVals);
  const range = (maxV - minV) || 1;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const zeroY = padT + innerH - ((0 - minV) / range) * innerH;
  const xOf = i => padL + (trace.length > 1 ? (i / (trace.length - 1)) * innerW : innerW / 2);
  const yOf = v => padT + innerH - (((v || 0) - minV) / range) * innerH;
  const pathOf = vals => vals.map((v, i) => (i === 0 ? 'M' : 'L') + xOf(i).toFixed(1) + ',' + yOf(v).toFixed(1)).join(' ');
  const maxAbsIdx = vals => vals.reduce((best, v, i) => Math.abs(v) > Math.abs(vals[best]) ? i : best, 0);
  const dLbl = d => { try { return new Date(d + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch { return d; } };
  const money = v => (v >= 0 ? '+' : '') + f$(v);

  // Count-session touchpoints (owner, live, 2026-11-12: "Still need to wire in the weekly and
  // daily counts to this chart") — only the sessions whose date actually falls inside this
  // trace's own date range render; a count logged outside the period (last/next month's
  // spillover) is simply not plotted, never clamped onto an edge day it didn't happen on.
  const idxByDate = {}; trace.forEach((p, i) => { idxByDate[p.date] = i; });
  const markers = (sessions || [])
    .filter(s => idxByDate[s.date] !== undefined)
    .map(s => ({ i: idxByDate[s.date], date: s.date, kind: s.kind, n: s.n, cycle: isCycleCount(s.kind) }));
  const markerY = H - padB + 9;

  return div(null,
    h('svg', { viewBox: `0 0 ${W} ${H}`, style: { width: '100%', height: 'auto', display: 'block', overflow: 'visible' } },
      h('line', { x1: padL, y1: zeroY, x2: W - padR, y2: zeroY, stroke: 'var(--bdr2)', strokeWidth: 1, strokeDasharray: '2,3' }),
      // Total — de-emphasized, muted reference underneath the 3 class lines; it's the sum of
      // Food+Condiment the chart already showed, not a 4th new series needing its own identity.
      h('path', { d: pathOf(totalVals), fill: 'none', stroke: 'var(--text3)', strokeWidth: 1.25, strokeDasharray: '1,2', strokeLinejoin: 'round', strokeLinecap: 'round' }),
      ...FOB_CLASS_KEYS.map(k => {
        const style = CLASS_LINE[k], vals = classVals[k], mi = maxAbsIdx(vals);
        return h('g', { key: k },
          h('path', { d: pathOf(vals), fill: 'none', stroke: style.color, strokeWidth: 2, strokeDasharray: style.dash || undefined, strokeLinejoin: 'round', strokeLinecap: 'round' }),
          ...vals.map((v, i) => h('circle', {
            key: i, cx: xOf(i), cy: yOf(v), r: i === mi ? 4 : 2.2, fill: style.color, stroke: 'var(--surf)', strokeWidth: 1,
          }, h('title', null, `${dLbl(trace[i].date)} · ${style.label}: ${money(v)}`))));
      }),
      ...markers.map((m, idx) => h('path', {
        key: 'sess' + idx,
        d: `M${xOf(m.i).toFixed(1)},${(markerY - 4).toFixed(1)} l4,4 l-4,4 l-4,-4 z`,
        fill: m.cycle ? 'var(--amber)' : 'var(--text3)',
        stroke: 'var(--surf)', strokeWidth: 0.75,
      }, h('title', null, `${dLbl(m.date)} · ${m.kind}${m.n ? ' · ' + m.n + ' items counted' : ''}`)))),
    div({ style: { display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 9.5, color: 'var(--text3)', marginTop: 6 } },
      ...FOB_CLASS_KEYS.map(k => div({ key: k, style: { display: 'flex', alignItems: 'center', gap: 4 } },
        span({ style: { width: 7, height: 7, borderRadius: '50%', background: CLASS_LINE[k].color, flexShrink: 0 } }),
        span(null, CLASS_LINE[k].label))),
      div({ style: { display: 'flex', alignItems: 'center', gap: 4 } },
        span({ style: { width: 10, height: 0, borderTop: '1.5px dashed var(--text3)', flexShrink: 0 } }),
        span(null, 'Total (ref)')),
      markers.length > 0 && div({ style: { display: 'flex', alignItems: 'center', gap: 4 } },
        span({ style: { width: 7, height: 7, background: 'var(--amber)', flexShrink: 0, transform: 'rotate(45deg)' } }),
        span(null, 'Weekly/EOM count')),
      markers.some(m => !m.cycle) && div({ style: { display: 'flex', alignItems: 'center', gap: 4 } },
        span({ style: { width: 7, height: 7, background: 'var(--text3)', flexShrink: 0, transform: 'rotate(45deg)' } }),
        span(null, 'Daily spot count'))));
}

// ═════════════════════════════════════ LABOR & SCHEDULING TAB ═════════════════════════════════
const DAYS_BACK_HEAT = 42; // trailing 6 weeks, matching the mockup

function completeDayKeys(rows) {
  const byDay = new Map();
  for (const r of rows) {
    if (!r || !r.dt || !r.hour_slot) continue;
    const k = String(r.dt).slice(0, 10);
    if (!byDay.has(k)) byDay.set(k, new Set());
    byDay.get(k).add(r.hour_slot);
  }
  const complete = new Set();
  for (const [k, slots] of byDay) if (slots.size === 24) complete.add(k);
  return complete;
}
// Block label from hour_slot (the END of the hour, per CLAUDE.md) — displayed as the block's
// START clock hour ("05:00" -> the 4-5am block -> "4a"), so the 24 columns read left-to-right
// as the real 4am-4am business day, matching labor-standard.js's own hour_slot parsing.
function slotStartLabel(hourSlot) {
  const hEnd = parseInt(String(hourSlot).slice(0, 2), 10);
  const d = (hEnd - 1 + 24) % 24;
  const ampm = d < 12 ? 'a' : 'p';
  let hh = d % 12; if (hh === 0) hh = 12;
  return hh + ampm;
}

export function LaborCockpitTab({ store, ds, onCoachingSaved, settings }) {
  const loc = String(store.loc), t = store.t || {};

  // Planning-vs-execution split (labor-gap-split.js) — Wed-Tue PAY week, the engine's own
  // required boundary, distinct from the 4am business day used elsewhere in this tab.
  const splitWeeks = useMemo(() => {
    if (!ds) return [];
    const rows = (ds.qsrActSummaryRows || []).filter(r => String(r.loc) === loc);
    return computeLaborGapSplit(rows).filter(w => w.loc === loc || String(w.loc) === loc);
  }, [ds, loc]);
  const completeWeeks = useMemo(() => splitWeeks.filter(w => w.complete).sort((a, b) => b.weekKey.localeCompare(a.weekKey)), [splitWeeks]);
  const curWeek = completeWeeks[0] || null;
  const prevWeek = completeWeeks[1] || null;

  // Hero: current pay-week labor % (metricRate — sum/sum, never mean-of-daily, so an
  // in-progress day can't skew it) vs the resolved Crew Labor target.
  const target = resolveLaborTarget(t);
  const weekRange = curWeek ? { s: new Date(curWeek.weekStart + 'T00:00:00'), e: addD(new Date(curWeek.weekStart + 'T00:00:00'), 6) } : null;
  const actualPct = useMemo(() => (ds && weekRange) ? metricRate(ds, loc, weekRange, 'laborPct') : null, [ds, loc, weekRange]);
  const weekSales = useMemo(() => {
    if (!ds || !weekRange) return null;
    const s = metricSeries(ds, loc, weekRange, 'sales');
    return Object.values(s).reduce((a, b) => a + b, 0);
  }, [ds, loc, weekRange]);
  const gapPP = (actualPct != null && target != null) ? (actualPct - target) * 100 : null;
  const oppWeek = (gapPP != null && gapPP > 0 && weekSales) ? (actualPct - target) * weekSales : 0;

  // Rate/hours/sales decomposition — the three metric-source.js inputs, week-over-week.
  const decomp = useMemo(() => {
    if (!ds || !curWeek || !prevWeek) return null;
    const curR = { s: new Date(curWeek.weekStart + 'T00:00:00'), e: addD(new Date(curWeek.weekStart + 'T00:00:00'), 6) };
    const prevR = { s: new Date(prevWeek.weekStart + 'T00:00:00'), e: addD(new Date(prevWeek.weekStart + 'T00:00:00'), 6) };
    const sumOf = (range, key) => Object.values(metricSeries(ds, loc, range, key)).reduce((a, b) => a + b, 0);
    const avgOf = (range, key) => { const s = metricSeries(ds, loc, range, key); const v = Object.values(s); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const rateCur = avgOf(curR, 'avgRate'), ratePrev = avgOf(prevR, 'avgRate');
    const hrsCur = sumOf(curR, 'actHrs'), hrsPrev = sumOf(prevR, 'actHrs');
    const salCur = sumOf(curR, 'sales'), salPrev = sumOf(prevR, 'sales');
    return {
      rate: { cur: rateCur, prev: ratePrev, delta: (rateCur != null && ratePrev != null) ? rateCur - ratePrev : null },
      hrs: { cur: hrsCur, prev: hrsPrev, pct: hrsPrev ? (hrsCur - hrsPrev) / hrsPrev : null },
      sales: { cur: salCur, prev: salPrev, pct: salPrev ? (salCur - salPrev) / salPrev : null },
    };
  }, [ds, loc, curWeek, prevWeek]);

  // Intraday heat map + overnight excess — self-loaded, scoped to this one store's hourly rows
  // (loadDailyActivityRangeForStore, added this dispatch, so this doesn't pull all 27 stores).
  const [hourly, setHourly] = useState(null);
  const [storeLaborConfig, setStoreLaborConfig] = useState(null);
  useEffect(() => {
    let live = true;
    setHourly(null);
    const end = dKey(lastClosedBusinessDay());
    const start = dKey(addD(new Date(end + 'T00:00:00'), -DAYS_BACK_HEAT));
    Promise.all([loadDailyActivityRangeForStore(loc, start, end), loadStoreLaborConfig()])
      .then(([rows, cfg]) => { if (live) { setHourly(rows || []); setStoreLaborConfig(cfg || {}); } })
      .catch(() => { if (live) { setHourly([]); setStoreLaborConfig({}); } });
    return () => { live = false; };
  }, [loc]);

  const heat = useMemo(() => {
    if (!hourly) return null;
    // 24-slot completeness guard — this reads the RAW qsr_daily_activity table (via
    // loadDailyActivityRangeForStore), not the qsr_daily_activity_rollup CLAUDE.md warns
    // zero-fills an in-progress "today"; a genuinely incomplete pull here has FEWER than 24
    // distinct hour_slot rows for that day, so this guard (identical to labor-standard.js's
    // own) is the correct trap for this data source.
    const complete = completeDayKeys(hourly);
    const buckets = new Map(); // "h|dow" -> {sumAct,sumNeed,n}
    for (const r of hourly) {
      if (!r.hour_slot) continue;
      const dk = String(r.dt).slice(0, 10);
      if (!complete.has(dk)) continue;
      const hEnd = parseInt(String(r.hour_slot).slice(0, 2), 10);
      const dow = dowOf(dk + 'T12:00:00');
      const key = hEnd + '|' + dow;
      if (!buckets.has(key)) buckets.set(key, { sumAct: 0, sumNeed: 0, n: 0 });
      const b = buckets.get(key);
      b.sumAct += r.actual_punched_hours || 0; b.sumNeed += r.total_needed_hours || 0; b.n++;
    }
    const slots = [...new Set(hourly.map(r => r.hour_slot).filter(Boolean))].sort();
    return { buckets, slots, nDays: complete.size };
  }, [hourly]);

  const openness = useMemo(() => hourly ? overnightOpenness(hourly) : null, [hourly]);
  const excess = useMemo(() => (openness && storeLaborConfig) ? overnightExcessByStore(storeLaborConfig, openness) : null, [openness, storeLaborConfig]);
  const excessForLoc = excess ? (excess[loc] || Object.values(excess)[0] || null) : null;

  // Correlation strip.
  const scan = useMemo(() => (ds ? scanAllPairs(ds, { granularity: 'daily', scopeLoc: loc }) : null), [ds, loc]);
  const laborCorr = useMemo(() => (scan ? scan.results.filter(r => r.xCat === 'Labor' || r.yCat === 'Labor').slice(0, 6) : []), [scan]);

  if (!ds) return div({ style: { padding: 30, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…');
  if (!curWeek) return div({ style: { padding: 30, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'No complete pay week of DAR data yet for this store — the planning-vs-execution split needs at least one full Wed–Tue week.');

  const planGap = curWeek.planningGapHrs, execGap = curWeek.executionGapHrs;
  // Threshold-gated classification (labor-gap-split.js's laborCoachVerdict) — settable per
  // tenant via Settings > Labor % Thresholds (DEF_SETTINGS.laborCoachHrsPerDay, default the
  // owner's ±10 hrs/day rule of thumb). See that file's comment for the full reasoning.
  const hrsPerDay = (settings && settings.laborCoachHrsPerDay != null) ? settings.laborCoachHrsPerDay : DEFAULT_LABOR_COACH_HRS_PER_DAY;
  const verdict = laborCoachVerdict({ planGap, execGap, days: curWeek.days, hrsPerDay });
  let verdictText, whyText;
  if (verdict) {
    const { state, planAbs, execAbs, thresholdHrs } = verdict;
    const bandTxt = hrsPerDay + ' hrs/day · ' + thresholdHrs.toFixed(0) + ' hrs/week band';
    if (state === 'within-tolerance') {
      verdictText = span(null, h('b', { style: { color: 'var(--good)' } }, 'On track'), ' — Needed→Scheduled is ', h('b', null, planAbs.toFixed(1) + ' hrs'), ' and Scheduled→Actual is ', h('b', null, execAbs.toFixed(1) + ' hrs'), ', both inside the ±', bandTxt, '.');
      whyText = 'No coaching signal here — the schedule build and the shift execution are both within normal week-to-week variance. A 0-hour-flat schedule isn’t the goal; staying inside this band is.';
    } else if (state === 'plan-leads') {
      verdictText = span(null, 'The ', h('b', { style: { color: 'var(--amber)' } }, 'schedule'), ', not the shift — Needed→Scheduled gap is ', h('b', null, planAbs.toFixed(1) + ' hrs/week'), ', over the ±', bandTxt, '. Scheduled→Actual is only ', h('b', null, execAbs.toFixed(1) + ' hrs'), ' (execution is inside the guideline).');
      whyText = planGap < 0 ? 'The schedule itself was written short of the guide before the week started — the shortfall was built in, not lost at the punch. Fix the guide/scheduler, not the shift managers.' : 'The schedule itself was written over the guide before the week started — review the scheduler’s build against the guide.';
    } else if (state === 'exec-leads') {
      verdictText = span(null, h('b', { style: { color: 'var(--amber)' } }, 'Execution'), ', not the schedule — Scheduled→Actual gap is ', h('b', null, execAbs.toFixed(1) + ' hrs/week'), ', over the ±', bandTxt, '. Needed→Scheduled is only ', h('b', null, planAbs.toFixed(1) + ' hrs'), ' (the schedule itself is inside the guideline).');
      whyText = execGap < 0 ? 'The store is running under its own written schedule — shifts are cutting early or not filling. Coach the shift managers on running the plan as written.' : 'The store is running over its own written schedule — extensions or early clock-ins are adding hours the schedule didn’t call for. Coach the shift managers on holding the plan.';
    } else { // both-over-plan-leads | both-over-exec-leads
      const biggerIsPlan = state === 'both-over-plan-leads';
      verdictText = span(null, h('b', { style: { color: 'var(--crit)' } }, 'Both'), ' outside the ±', bandTxt, ' — Needed→Scheduled is ', h('b', null, planAbs.toFixed(1) + ' hrs/week'), ' and Scheduled→Actual is ', h('b', null, execAbs.toFixed(1) + ' hrs/week'), '; ', biggerIsPlan ? 'the schedule build is the larger piece' : 'execution is the larger piece', '.');
      whyText = 'Both legs are off this week — the schedule itself needs to be rebuilt against the guide, AND the shift managers need to be coached on running whatever schedule is written. Fixing only the larger piece leaves the other one unaddressed.';
    }
  } else {
    verdictText = 'Scheduled hours unknown for this week — total_scheduled_hours isn’t populated yet, so the planning-vs-execution split can’t be computed.';
    whyText = null;
  }

  return div(null,
    div(gridStyle('1.3fr 1fr'),
      Card({ accent: 'var(--amber)' },
        HeroNumber({
          label: 'Crew Labor % — tCrewLabor basis',
          value: actualPct != null ? fP(actualPct) : '—',
          valueColor: gapPP != null ? (gapPP > 0 ? 'var(--crit)' : 'var(--good)') : 'var(--text)',
          delta: gapPP != null ? (gapPP >= 0 ? '+' : '') + gapPP.toFixed(2) + 'pp' : null,
          deltaColor: gapPP != null ? (gapPP >= 0 ? 'var(--crit)' : 'var(--good)') : 'var(--text3)',
          sub: 'vs target ' + (target != null ? fP(target) : '—') + ' · pay week ' + curWeek.weekStart,
          oppLabel: oppWeek > 0 ? 'Opportunity / week' : null,
          oppValue: oppWeek > 0 ? f$(Math.round(oppWeek)) : null,
        }),
        VerdictBand('Coach', verdictText, whyText, h(CoachThisButton, { loc, metricKey: 'labor_pct', ds, onCoachingSaved }))),
      Card({ title: 'Why Labor % Moved', sub: 'rate · hours · sales, week-over-week' },
        decomp ? h(Decomp, { decomp }) : div({ style: { fontSize: 11, color: 'var(--text3)', padding: 16, textAlign: 'center' } }, 'Need two complete pay weeks to decompose the move.'))),
    div(gridStyle('1fr 1fr'),
      Card({ title: 'Planning vs. Execution', sub: 'split gap, current pay week' },
        h(SplitGauges, { planGap, execGap }),
        excessForLoc && !excessForLoc.na && excessForLoc.verdict && div({ style: { display: 'flex', alignItems: 'center', gap: 9, marginTop: 13, paddingTop: 13, borderTop: '.5px solid var(--bdr)' } },
          span({ style: { width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: excessForLoc.verdict.overStandard ? 'var(--warn)' : excessForLoc.verdict.underStandard ? 'var(--blue)' : 'var(--good)' } }),
          span({ style: { fontSize: 11, color: 'var(--text2)' } },
            excessForLoc.verdict.overStandard ? span(null, 'Overnight scheduled ', h('b', { style: { color: 'var(--text)' } }, excessForLoc.verdict.excess.toFixed(1) + ' hrs'), ' over the close-down/pre-open standard')
              : excessForLoc.verdict.underStandard ? span(null, 'Overnight running ', h('b', { style: { color: 'var(--text)' } }, excessForLoc.verdict.shortfall.toFixed(1) + ' hrs'), ' under the close-down/pre-open standard')
              : 'Overnight hours are on the close-down/pre-open standard')),
        excessForLoc && excessForLoc.na && div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 12 } }, excessForLoc.reason)),
      Card({ title: 'What Moves With Labor %', sub: JargonTip('Metrics that tend to move with labor % — a dot means the pattern is real, not random noise', 'Pearson r · FDR-guarded') },
        scan ? h(CorrelationStrip, { results: laborCorr }) : div({ style: { fontSize: 11, color: 'var(--text3)' } }, 'Scanning…'))),
    Card({ title: 'Intraday Deployment', sub: 'scheduled hrs needed − actual, by hour × day-of-week · trailing 6 weeks' },
      heat && heat.slots.length ? h(HeatMap, { heat }) : div({ style: { fontSize: 11, color: 'var(--text3)', padding: 24, textAlign: 'center' } }, hourly === null ? 'Loading hourly activity…' : 'No hourly DAR data loaded for this window.')));
}

// ═════════════════════════════════════ CASH CONTROLS TAB ══════════════════════════════════════
// Driver list: five real cash/loss-prevention % metrics (metric-source.js auto-first chains,
// each read via metricRate — Sum/Sum for the ones whose chain declares a ratio derive [cashOSPct/
// tRedAPct/tRedBPct/discPct/posOverPct all do; promoPct doesn't, so metricRate's own documented
// fallback to mean-of-daily covers it there], never a raw filter over ctrlRows/opsCashRows) vs
// each driver's own real per-store target field (constants.js) — same actual-vs-target gap
// framing Food Cost's Component Drivers and Labor's Crew Labor % hero already use.
//
// tRedAPct = "T-Red After %" (post-close voids), tRedBPct = "T-Red Before %" (pre-total voids) —
// confirmed against store-dash.js's CtrlScorecard (the one place in the app that already labels
// both), not the alphabetically-tempting opposite guess.
export const CTRL_DRIVERS = [
  { key: 'tRedAPct',   label: 'T-Red After %',  tgtKey: 'tRedAPct' },
  { key: 'tRedBPct',   label: 'T-Red Before %', tgtKey: 'tRedBPct' },
  { key: 'discPct',    label: 'Discount %',     tgtKey: 'tDiscCoupPct' },
  { key: 'posOverPct', label: 'POS Over %',     tgtKey: 'tPosOverPct' },
  { key: 'promoPct',   label: 'Promo %',        tgtKey: 'tPromoPct' },
];
// store-dash.js's own CtrlScorecard grades this exact row against a flat 2/day, not against
// t.tRefundCnt (which it leaves unread there) — reused here rather than guessing tRefundCnt's
// actual intended period (it reads like a monthly total, not a daily one, and nothing in the
// app currently compares it as either).
const CASH_REF_DAY_STANDARD = 2;

function CashTrend({ series, target }) {
  const W = 560, H = 150, padL = 6, padR = 6, padT = 10, padB = 20;
  const vals = series.map(p => p.value);
  const allVals = target != null ? [...vals, target, 0] : [...vals, 0];
  const minV = Math.min(...allVals), maxV = Math.max(...allVals);
  const range = (maxV - minV) || 0.001;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const xOf = i => padL + (series.length > 1 ? (i / (series.length - 1)) * innerW : innerW / 2);
  const yOf = v => padT + innerH - (((v || 0) - minV) / range) * innerH;
  const zeroY = yOf(0);
  const targetY = target != null ? yOf(target) : null;
  const pathD = series.map((p, i) => (i === 0 ? 'M' : 'L') + xOf(i).toFixed(1) + ',' + yOf(p.value).toFixed(1)).join(' ');
  const dLbl = d => { try { return new Date(d + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch { return d; } };
  const worstIdx = series.reduce((best, p, i) => {
    const score = target != null ? Math.abs(p.value - target) : Math.abs(p.value);
    const bestScore = target != null ? Math.abs(series[best].value - target) : Math.abs(series[best].value);
    return score > bestScore ? i : best;
  }, 0);

  return div(null,
    h('svg', { viewBox: `0 0 ${W} ${H}`, style: { width: '100%', height: 'auto', display: 'block', overflow: 'visible' } },
      h('line', { x1: padL, y1: zeroY, x2: W - padR, y2: zeroY, stroke: 'var(--bdr2)', strokeWidth: 1, strokeDasharray: '2,3' }),
      targetY != null && h('line', { x1: padL, y1: targetY, x2: W - padR, y2: targetY, stroke: 'var(--amber)', strokeWidth: 1, strokeDasharray: '4,3', opacity: .7 }),
      h('path', { d: pathD, fill: 'none', stroke: 'var(--blue)', strokeWidth: 2, strokeLinejoin: 'round', strokeLinecap: 'round' }),
      ...series.map((p, i) => h('circle', {
        key: i, cx: xOf(i), cy: yOf(p.value), r: i === worstIdx ? 4 : 2.2, fill: 'var(--blue)', stroke: 'var(--surf)', strokeWidth: 1,
      }, h('title', null, `${dLbl(p.date)}: ${fP(p.value, 3)}`)))),
    div({ style: { display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 9.5, color: 'var(--text3)', marginTop: 6 } },
      div({ style: { display: 'flex', alignItems: 'center', gap: 4 } }, span({ style: { width: 7, height: 7, borderRadius: '50%', background: 'var(--blue)', flexShrink: 0 } }), span(null, 'Cash O/S %')),
      target != null && div({ style: { display: 'flex', alignItems: 'center', gap: 4 } }, span({ style: { width: 10, height: 0, borderTop: '1.5px dashed var(--amber)', flexShrink: 0 } }), span(null, 'Target')),
      div({ style: { display: 'flex', alignItems: 'center', gap: 4 } }, span({ style: { width: 10, height: 0, borderTop: '1.5px dashed var(--bdr2)', flexShrink: 0 } }), span(null, 'Zero'))));
}

export function CashControlsCockpitTab({ store, ds, onCoachingSaved, settings }) {
  const loc = String(store.loc), t = store.t || {};

  // Trailing 6 weeks — same window Labor's Intraday Deployment heat map uses (DAYS_BACK_HEAT).
  // Every driver here is a % (already period-normalized), so there's no monthly-report-period
  // requirement the way Food Cost's FOB% has.
  const range = useMemo(() => {
    const end = lastClosedBusinessDay();
    return { s: addD(end, -(DAYS_BACK_HEAT - 1)), e: end };
  }, []);

  const sumOf = (key) => { if (!ds) return null; const vals = Object.values(metricSeries(ds, loc, range, key)); return vals.length ? vals.reduce((a, b) => a + b, 0) : null; };
  const avgOf = (key) => { if (!ds) return null; const vals = Object.values(metricSeries(ds, loc, range, key)); return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null; };

  const netSales = useMemo(() => sumOf('netSalesAmt'), [ds, loc, range]);
  // Duet third-check card 2: the hero figure is the ONE shared cash-integrity verdict (30 days,
  // dollar-weighted Σ$÷Σsales, Operations-Report-confirmed days first, 0.50% alert line) — the same
  // number every Needs You Today / District View card and the Store Analytics tile read. It was
  // metricRate over this tab's 6-week range, whose denominator leg was the paused qsr_cash_sheet only:
  // for Pauls Valley that meant Nov 3-17 alone, including the Nov 17 pause-transition partial day
  // (-$1,272 on $3,320 of sales = the card's -0.744%), while the store's own page read -0.040%.
  const cashCi = useMemo(() => (ds ? evaluateCashIntegrity(ds, loc) : null), [ds, loc]);
  const cashOSPct = cashCi ? cashCi.pct : null;
  const cashOSAmtSum = cashCi && cashCi.pct != null ? cashCi.sumAmt : null;
  const cashTarget = t.tCashOSPct != null ? Number(t.tCashOSPct) : null;
  const gapPP = (cashOSPct != null && cashTarget != null) ? (cashOSPct - cashTarget) * 100 : null;

  // Severity — the SAME |cashOSPct| tiers pipeline.js's computeCtrlScore uses for the real
  // Controls Health score (settings.scoring, DEF_SETTINGS fallback), collapsed to 3 bands, so
  // this tile's color never disagrees with wherever Controls Health is shown for this store.
  const sc = settings?.scoring || {};
  const cashT2 = sc.cashT2 ?? DEF_SETTINGS.scoring.cashT2, cashT4 = sc.cashT4 ?? DEF_SETTINGS.scoring.cashT4;
  const absCash = cashOSPct != null ? Math.abs(cashOSPct) : null;
  // 'crit' only when the shared evaluator says CRITICAL (past the line on Operations-Report-confirmed
  // days); a reading past the line that the Operations Report has not confirmed yet is 'warn'.
  const _tier = absCash == null ? 'flat' : absCash <= cashT2 ? 'good' : absCash <= cashT4 ? 'warn' : 'crit';
  const cashStatus = _tier === 'crit' && !(cashCi && cashCi.level === 'crit') ? 'warn' : _tier;

  const drivers = useMemo(() => CTRL_DRIVERS.map(d => {
    const actual = ds ? metricRate(ds, loc, range, d.key) : null;
    const tgt = t[d.tgtKey] != null ? Number(t[d.tgtKey]) : null;
    const actualPP = actual != null ? actual * 100 : null;
    const tgtPP = tgt != null ? tgt * 100 : null;
    const deltaPP = (actualPP != null && tgtPP != null) ? actualPP - tgtPP : null;
    return { ...d, actualPP, tgtPP, deltaPP };
  }).sort((a, b) => (b.deltaPP ?? -999) - (a.deltaPP ?? -999)), [ds, loc, range, t]);
  const maxDriver = Math.max(1, ...drivers.map(d => Math.max(d.actualPP || 0, d.tgtPP || 0))) * 1.15;

  // Loss-prevention counts — Drawer Opens has a real settable per-store target already labeled
  // "/Day" by store-dash.js's CtrlScorecard (t.tDrawer compared directly, no scaling); Cash
  // Refund Count reuses that same panel's own flat 2/day standard (see CASH_REF_DAY_STANDARD).
  const drawerPerDay = useMemo(() => avgOf('drawerOpens'), [ds, loc, range]);
  const drawerTarget = t.tDrawer != null ? Number(t.tDrawer) : null;
  const cashRefPerDay = useMemo(() => avgOf('cashRefCnt'), [ds, loc, range]);
  const lpMax = Math.max(1, drawerPerDay || 0, drawerTarget || 0, cashRefPerDay || 0, CASH_REF_DAY_STANDARD) * 1.15;

  // Flagship trend — Cash O/S % day by day over the same window, target as a dashed reference.
  const cashSeries = useMemo(() => {
    if (!ds) return [];
    const s = metricSeries(ds, loc, range, 'cashOSPct');
    return Object.keys(s).sort().map(dk => ({ date: dk, value: s[dk] }));
  }, [ds, loc, range]);

  // Correlation strip — same scanAllPairs Scanner uses, scoped to this store, daily (Controls
  // metrics are daily, unlike Food Cost's monthly-only FOB chain).
  const scan = useMemo(() => (ds ? scanAllPairs(ds, { granularity: 'daily', scopeLoc: loc }) : null), [ds, loc]);
  const ctrlCorr = useMemo(() => (scan ? scan.results.filter(r => r.xCat === 'Controls' || r.yCat === 'Controls').slice(0, 6) : []), [scan]);

  if (!ds) return div({ style: { padding: 30, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…');
  if (cashOSPct == null && !drivers.some(d => d.actualPP != null)) {
    return div({ style: { padding: 30, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'No Cash Controls data resolved yet for this store — check the auto Operations Report pull or upload a Controls report.');
  }

  const verdictText = (cashStatus !== 'good' && cashStatus !== 'flat')
    ? span(null, 'Cash Over/Short is running ', h('b', { style: { color: STATUS_COLOR[cashStatus] } }, (cashOSPct >= 0 ? '+' : '') + fP(cashOSPct, 3)), ' over the last ' + (cashCi ? cashCi.windowDays : 30) + ' days (' + (cashCi ? formatCashWindow(cashCi.from, cashCi.to) : '') + ') — store target is ', h('b', null, cashTarget != null ? fP(cashTarget, 3) : '—'), '. A swing this size usually traces to drawer-count discipline or a specific register/shift, not the whole store.')
    : span(null, 'Cash Over/Short is within normal range — no coaching signal here.');
  const whyText = (drivers[0] && drivers[0].deltaPP > 0)
    ? `Why: ${drivers[0].label} is currently ${drivers[0].deltaPP.toFixed(2)}pp over its own target, the largest gap of the five Controls drivers tracked here.`
    : null;

  return div(null,
    div(gridStyle('1.3fr 1fr'),
      Card({ accent: 'var(--amber)' },
        HeroNumber({
          label: span(null, 'Cash Over/Short % — last ' + (cashCi ? cashCi.windowDays : 30) + ' days' + (cashCi ? ' (' + formatCashWindow(cashCi.from, cashCi.to) + ')' : ''), h(InfoIcon, { articleKey: 'cash_os' })),
          value: cashOSPct != null ? fP(cashOSPct, 3) : '—',
          valueColor: STATUS_COLOR[cashStatus],
          delta: gapPP != null ? (gapPP >= 0 ? '+' : '') + gapPP.toFixed(3) + 'pp' : null,
          deltaColor: gapPP != null ? STATUS_COLOR[cashStatus] : 'var(--text3)',
          sub: 'vs store target ' + (cashTarget != null ? fP(cashTarget, 3) : '—') + ' · alert line 0.500% · ' + (cashCi && cashCi.sumSales ? f$(Math.round(cashCi.sumSales)) + ' net sales' : ''),
          oppLabel: cashOSAmtSum != null ? (cashOSAmtSum >= 0 ? 'Net over (30 days)' : 'Net short (30 days)') : null,
          oppValue: cashOSAmtSum != null ? f$(Math.round(Math.abs(cashOSAmtSum))) : null,
        }),
        VerdictBand('Coach', verdictText, whyText, h(CoachThisButton, { loc, metricKey: 'cash_os_pct', ds, onCoachingSaved }))),
      Card({ title: 'Controls Drivers', sub: 'actual vs. target, ranked worst→best' },
        div(null, drivers.map((d, i) => h(DriverRow, {
          key: d.key, rank: i + 1, label: d.label,
          actualTxt: d.actualPP != null ? d.actualPP.toFixed(2) + '%' : '—',
          gapTxt: d.deltaPP != null ? (d.deltaPP >= 0 ? '+' : '') + d.deltaPP.toFixed(2) + 'pp' : '',
          actualPct: d.actualPP != null ? (d.actualPP / maxDriver) * 100 : 0,
          targetPct: d.tgtPP != null ? (d.tgtPP / maxDriver) * 100 : null,
          status: statusOf(d.deltaPP),
        })))),
    ),
    div(gridStyle('1fr 1fr'),
      Card({ title: 'Cash O/S % Trend', sub: 'daily, trailing 6 weeks' },
        cashSeries.length ? h(CashTrend, { series: cashSeries, target: cashTarget }) : div({ style: { fontSize: 11, color: 'var(--text3)', padding: 20, textAlign: 'center' } }, 'No daily Cash O/S data yet for this window.')),
      Card({ title: 'Loss Prevention Signals', sub: 'daily average, trailing 6 weeks' },
        div(null,
          h(DriverRow, {
            rank: 1, label: span(null, 'Drawer Opens/Day', h(InfoIcon, { articleKey: 'drawer_open' })),
            actualTxt: drawerPerDay != null ? drawerPerDay.toFixed(1) : '—',
            gapTxt: (drawerPerDay != null && drawerTarget != null) ? ((drawerPerDay - drawerTarget) >= 0 ? '+' : '') + (drawerPerDay - drawerTarget).toFixed(1) + '/day' : '',
            actualPct: drawerPerDay != null ? (drawerPerDay / lpMax) * 100 : 0,
            targetPct: drawerTarget != null ? (drawerTarget / lpMax) * 100 : null,
            status: (drawerPerDay != null && drawerTarget != null) ? (drawerPerDay <= drawerTarget ? 'good' : 'warn') : 'flat',
          }),
          h(DriverRow, {
            rank: 2, label: 'Cash Refund/Day',
            actualTxt: cashRefPerDay != null ? cashRefPerDay.toFixed(1) : '—',
            gapTxt: cashRefPerDay != null ? ((cashRefPerDay - CASH_REF_DAY_STANDARD) >= 0 ? '+' : '') + (cashRefPerDay - CASH_REF_DAY_STANDARD).toFixed(1) + '/day' : '',
            actualPct: cashRefPerDay != null ? (cashRefPerDay / lpMax) * 100 : 0,
            targetPct: (CASH_REF_DAY_STANDARD / lpMax) * 100,
            status: cashRefPerDay != null ? (cashRefPerDay <= CASH_REF_DAY_STANDARD ? 'good' : 'warn') : 'flat',
          }),
          div({ style: { fontSize: 10, color: 'var(--text3)', marginTop: 10 } }, 'Cash Refund standard (2/day) mirrors the existing Controls Scorecard threshold — no separate settable target exists for this one yet.'))),
    ),
    Card({ title: 'What Moves With Controls', sub: JargonTip('Metrics that tend to move with cash/loss-prevention controls — a dot means the pattern is real, not random noise', 'Pearson r · Benjamini–Hochberg FDR-guarded · dot = significant') },
      scan ? h(CorrelationStrip, { results: ctrlCorr }) : div({ style: { fontSize: 11, color: 'var(--text3)' } }, 'Scanning…')));
}

function Decomp({ decomp }) {
  const step = (label, valTxt, dir) => div({ style: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0 6px' } },
    div({ style: { width: '100%', height: 56, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', marginBottom: 6 } },
      div({ style: { width: 28, borderRadius: '3px 3px 0 0', height: (dir === 'flat' ? 12 : 44) + 'px', background: STATUS_COLOR[dir] } })),
    div({ style: { fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.03em', color: 'var(--text2)' } }, label),
    div({ style: { fontFamily: 'var(--mono)', fontSize: 12, fontWeight: 700, marginTop: 2, color: STATUS_COLOR[dir] } }, valTxt));
  const rateDir = decomp.rate.delta == null ? 'flat' : Math.abs(decomp.rate.delta) < 0.02 ? 'flat' : decomp.rate.delta > 0 ? 'crit' : 'good';
  const hrsDir = decomp.hrs.pct == null ? 'flat' : Math.abs(decomp.hrs.pct) < 0.02 ? 'flat' : decomp.hrs.pct > 0 ? 'crit' : 'good';
  const salDir = decomp.sales.pct == null ? 'flat' : Math.abs(decomp.sales.pct) < 0.02 ? 'flat' : decomp.sales.pct > 0 ? 'good' : 'crit';
  const salesDown = decomp.sales.pct != null && decomp.sales.pct < -0.02;
  const hrsFlat = hrsDir === 'flat';
  return div(null,
    div({ style: { display: 'flex', alignItems: 'stretch', marginTop: 4 } },
      step('Avg Rate', decomp.rate.delta != null ? (decomp.rate.delta >= 0 ? '+' : '') + '$' + decomp.rate.delta.toFixed(2) + '/hr' : '—', rateDir),
      step('Hours Used', decomp.hrs.pct != null ? fPct(decomp.hrs.pct) : '—', hrsDir),
      step('Sales', decomp.sales.pct != null ? fPct(decomp.sales.pct) + ' vs prior wk' : '—', salDir)),
    (salesDown && hrsFlat) && div({ style: { fontSize: 11, color: 'var(--text2)', marginTop: 13, lineHeight: 1.5 } },
      'Hours barely moved — the labor% shift is mostly a ', h('b', { style: { color: 'var(--text)' } }, 'softer sales week'), ', not overstaffing. Coaching "cut hours" here would be the wrong lever.'));
}

function SplitGauges({ planGap, execGap }) {
  const bar = (label, desc, val, swatchColor) => {
    const abs = val != null ? Math.abs(val) : null;
    const maxRef = Math.max(4, Math.abs(planGap || 0), Math.abs(execGap || 0)) * 1.15;
    const pct = abs != null ? Math.min(100, (abs / maxRef) * 100) : 0;
    return div(null,
      div({ style: { display: 'flex', alignItems: 'center', gap: 7, marginBottom: 7 } },
        span({ style: { width: 9, height: 9, borderRadius: 2, background: swatchColor } }), span({ style: { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.03em' } }, label)),
      div({ style: { fontSize: 10.5, color: 'var(--text3)', marginBottom: 8 } }, desc),
      div({ style: { height: 24, background: 'var(--surf3)', borderRadius: 5, position: 'relative', overflow: 'hidden' } },
        div({ style: { height: '100%', display: 'flex', alignItems: 'center', paddingLeft: 9, fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 11.5, color: '#0b0d12', width: Math.max(pct, val ? 14 : 0) + '%', background: swatchColor } }, val != null ? Math.abs(val).toFixed(1) + ' hrs' : '—')),
      div({ style: { fontSize: 10, color: 'var(--text3)', marginTop: 5 } }, val == null ? 'Unknown for this week' : val < 0 ? desc.split('→')[0].trim() + ' called for more than ' + desc.split('→')[1].trim().toLowerCase() : desc.split('→')[1].trim() + ' ran over ' + desc.split('→')[0].trim().toLowerCase()));
  };
  return div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 } },
    bar('Planning', 'Needed → Scheduled', planGap, 'var(--blue)'),
    bar('Execution', 'Scheduled → Actual', execGap, 'var(--orange)'));
}

function HeatMap({ heat }) {
  const DOW_LBL = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const colorFor = (v) => {
    if (v == null) return 'var(--surf3)';
    const clamped = Math.max(-3, Math.min(3, v));
    return clamped < 0 ? mixBg('--crit', Math.round((-clamped / 3) * 100)) : mixBg('--blue', Math.round((clamped / 3) * 100));
  };
  return div(null,
    div({ style: { display: 'grid', gridTemplateColumns: '44px repeat(7,1fr)', gap: 2 } },
      div(null),
      ...DOW_LBL.map(d => span({ key: d, style: { fontSize: 9.5, fontWeight: 700, textAlign: 'center', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', paddingBottom: 3 } }, d)),
      ...heat.slots.flatMap(slot => {
        const hEnd = parseInt(String(slot).slice(0, 2), 10);
        const row = [span({ key: 'lbl-' + slot, style: { fontSize: 9, color: 'var(--text3)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', paddingRight: 5, fontFamily: 'var(--mono)' } }, slotStartLabel(slot))];
        for (let dispDow = 0; dispDow < 7; dispDow++) {
          const dow = (dispDow + 1) % 7; // display Mon..Sun -> JS 0=Sun..6=Sat
          const b = heat.buckets.get(hEnd + '|' + dow);
          const gap = b && b.n ? (b.sumAct - b.sumNeed) / b.n : null;
          const lbl = gap == null ? 'no data' : (gap >= 0 ? '+' : '') + gap.toFixed(1) + ' hrs ' + (gap < 0 ? 'short' : 'over');
          row.push(div({ key: hEnd + '-' + dow, title: DOW_LBL[dispDow] + ' ' + slotStartLabel(slot) + ' · ' + lbl,
            style: { position: 'relative', aspectRatio: '1.35/1', borderRadius: 3, background: colorFor(gap) } }));
        }
        return row;
      })),
    div({ style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 10, color: 'var(--text3)' } },
      span(null, 'Understaffed'),
      div({ style: { display: 'flex', height: 8, borderRadius: 3, overflow: 'hidden', width: 130 } },
        [{ v: '--crit', pct: 100 }, { v: '--crit', pct: 50 }, { v: null, pct: 0 }, { v: '--blue', pct: 50 }, { v: '--blue', pct: 100 }]
          .map((seg, i) => div({ key: i, style: { flex: 1, background: seg.v ? mixBg(seg.v, seg.pct) : 'var(--surf3)' } }))),
      span(null, 'Overstaffed'),
      heat.nDays != null && span({ style: { marginLeft: 'auto' } }, heat.nDays + ' complete days sampled')));
}
