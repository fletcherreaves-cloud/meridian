// @ts-nocheck
// ── Above-Store One-Pager (Notes 47) — roll results across all panels for a group + period ────────
// Scheduling · Labor · FOB · Sales/GC · Controls · Voice, for a selected scope (All/OK/FL/store) and
// period (MTD / Last week / Last month). Reuses the proven one-pager-data builders + metric-source +
// vs-LY, plus the Event Impact registry's upcoming events. v1: quantified rollup (read-only) + print.
import * as React from 'react';
import { buildCurrentState, buildReviewActuals, fobByRange, buildPerLocationRows, buildScheduleActuals, buildControlsOutliers, summarizeCountStatus } from '../engine/one-pager-data.js';
import { metricAvg, metricRate } from '../engine/metric-source.js';
import { matchedVsLY } from '../engine/vs-ly.js';
import { groupEventRanges } from '../engine/events-import.js';
import { shiftDays } from '../engine/trading-days.js';
import { lastClosedBusinessDay } from '../engine/swing-feed.js';
import { STORE_NAMES, INV_ORG_COORDS, sName, EVENT_TYPES, supervisorGroups, activeStoreLocs, activeStoreCount } from '../constants.js';
import { supabase, loadEomCountStatus, loadLaborRows, loadQsrActSummary } from '../lib/supabase.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { LocationSelector } from '../components/PanelControls.js';
import { printHtml } from '../utils/print-html.js';
import { buildSageRequestBody } from '../lib/sage-client.js';
// Dispatch #190 — merges the retired "Leadership One-Pager" (registry id leader-one-pager,
// src/views/one-pager.js) into this panel via a `view` scope selector (see AboveStoreOnePager's
// headerExtra below). LeadershipCascadeBody is the harvested content, header-less so it embeds
// without a doubled RoutePanelShell; OnePagerPanel (one-pager.js's own thin wrapper around the
// same body) keeps working unchanged for anything that still renders it standalone.
import { LeadershipCascadeBody } from './one-pager.js';
import { InfoIcon } from '../engine/forecast.js';

// Stream a SAGE analysis (same edge-function contract as sage.js callSageStream).
async function askSageStream(prompt, systemPrompt, onChunk) {
  const sbUrl = import.meta.env.VITE_SUPABASE_URL || '';
  if (!sbUrl) throw new Error('Supabase not configured.');
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error('Sign in to use AI analysis.');
  const res = await fetch(`${sbUrl}/functions/v1/sage-chat`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(buildSageRequestBody([{ role: 'user', content: prompt }], systemPrompt)) });
  if (!res.ok) throw new Error((await res.text().catch(() => '')) || ('SAGE error ' + res.status));
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) { const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true }); const lines = buf.split('\n'); buf = lines.pop() || '';
    for (const line of lines) { if (!line.startsWith('data: ')) continue; const dt = line.slice(6).trim();
      if (dt === '[DONE]') return; try { const p = JSON.parse(dt); if (p.text) onChunk(p.text); if (p.error) throw new Error(p.error); } catch (e) { if (e.message && !e.message.startsWith('data:')) throw e; } } }
}

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

const iso = d => d.toISOString().slice(0, 10);
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "Aug 1 – Aug 26, 2026" (same year, elides the leading year) / "Dec 28, 2025 – Jan 3, 2026"
// (year shown on both ends when the range crosses one) — display text for a custom range, not
// a raw ISO string (dispatch #158 item 1, scope point 3).
function fmtRangeLabel(s, e) {
  const ds_ = new Date(s + 'T00:00:00'), de = new Date(e + 'T00:00:00');
  const sameYear = ds_.getFullYear() === de.getFullYear();
  const sPart = `${MONTH_NAMES[ds_.getMonth()]} ${ds_.getDate()}` + (sameYear ? '' : `, ${ds_.getFullYear()}`);
  const ePart = `${MONTH_NAMES[de.getMonth()]} ${de.getDate()}, ${de.getFullYear()}`;
  return `${sPart} – ${ePart}`;
}
const fmtV = (v, fmt) => {
  if (v == null || isNaN(v)) return '—';
  if (fmt === '$') return '$' + Math.round(v).toLocaleString();
  if (fmt === '%') return (v * 100).toFixed(2) + '%';
  if (fmt === 's') return Math.round(v) + 's';
  if (fmt === 'n') return (Math.round(v * 10) / 10).toString();
  return String(v);
};
const pct = v => v == null || isNaN(v) ? '—' : ((v >= 0 ? '+' : '') + (v * 100).toFixed(2) + '%');
const fmtHrs = v => v == null || isNaN(v) ? '—' : Math.round(v).toLocaleString() + 'h';

// The six selectable panels (Notes 49 "build your own"). Order = display order.
export const ONEPAGER_PANELS = [
  { key: 'sales',    label: 'Sales / GC' },
  { key: 'fob',      label: 'FOB / Food Cost' },
  { key: 'schedule', label: 'Scheduling' },
  { key: 'labor',    label: 'Labor' },
  { key: 'service',  label: 'Service' },
  { key: 'controls', label: 'Controls' },
  { key: 'voice',    label: 'Guest Voice' },
  // Owner-requested (2026-10-13): was an always-on tile with no way to hide it -- every other
  // section already had its own toggle here.
  { key: 'events',   label: 'Upcoming Impacts' },
];
const ALL_PANEL_KEYS = ONEPAGER_PANELS.map(p => p.key);

// scope stays the plain string this component already reads ('all'|'ok'|'fl'|'grp:X'|storeId) —
// LocationSelector's {level,id} value is only a UI-layer translation, converted at the edges,
// never stored (dispatch #160 item 3; identical pattern to report-subscriptions.js's own
// scopeToSelectorValue/selectorValueToScope, per memory/panel-contract.md section 3).
const scopeToSelectorValue = (scope) => {
  if (scope === 'all') return { level: 'all', id: null };
  if (scope === 'ok') return { level: 'state', id: 'OK' };
  if (scope === 'fl') return { level: 'state', id: 'FL' };
  if (String(scope).startsWith('grp:')) return { level: 'patch', id: scope.slice(4) };
  return { level: 'store', id: scope };
};
const selectorValueToScope = (v) => {
  if (!v || v.level === 'all') return 'all';
  if (v.level === 'state') return v.id === 'OK' ? 'ok' : v.id === 'FL' ? 'fl' : 'all';
  if (v.level === 'patch') return 'grp:' + v.id;
  if (v.level === 'store') return v.id || 'all';
  return 'all';
};

// Earliest date any row in `rows` carries for one of `locs` (null if none). Same helper
// performance-reviews.js's _dsForReviewYear uses, generalized to a loc SET (this panel's scope
// is usually a whole district/patch, not one store) — any one covered store is enough to call
// the stream "already reaches back far enough" for this scope, same spirit as that function's
// single-loc check.
const _oldestDateForLocs = (rows, locSet) => {
  let min = null;
  for (const r of (rows || [])) {
    if (!locSet.has(String(r.loc).replace(/^0+/, ''))) continue;
    const d = r.date instanceof Date ? r.date : new Date(String(r.date || '') + 'T00:00:00');
    if (isNaN(d)) continue;
    if (!min || d < min) min = d;
  }
  return min;
};
// ✅ FIXED (owner-reported live, mass-review notes 70 follow-on, 2026-10-13) — "the sales/gc
// section is not populating" for a Custom range far enough in the past. Root cause: App.js
// bootstraps the laborRows stream (400 days) and qsrActSummaryRows (60 days) ONCE at app startup,
// trailing from "today" — the same bug class already fixed twice this session elsewhere
// (Performance Reviews Auto-Fill, CurrentMonthPaceSection). matchedVsLY (engine/vs-ly.js) needs
// BOTH the picked range's own dates AND the dates 364 days further back (the LY leg) — for a
// Custom range ~11 months old, the LY leg lands ~23 months back, past even the 400-day window.
// Live-measured: labor_rows genuinely HAS both legs (2024-11-27 and 2025-11-27 for store 3708,
// confirmed via Supabase service-role read) — the table isn't the limiter, the app's narrow
// bootstrap fetch is. Mirrors performance-reviews.js's _dsForReviewYear exactly: widen ONLY the
// sources that don't already reach back far enough, merge into a local ds copy, never touch the
// app's own `ds`, and a failed/empty fetch never overrides existing non-empty rows.
async function _dsForOnePagerRange(ds, locs, range) {
  if (!ds || !range?.s) return ds;
  const locSet = new Set((locs || []).map(l => String(l).replace(/^0+/, '')));
  const rangeStart = new Date(range.s + 'T00:00:00');
  const lyStart = new Date(rangeStart); lyStart.setDate(lyStart.getDate() - 364);
  const daysBack = Math.max(60, Math.ceil((new Date() - lyStart) / 86400000) + 2);
  const needsWiden = (rows) => { const oldest = _oldestDateForLocs(rows, locSet); return !oldest || oldest > lyStart; };
  const [labor, act] = await Promise.all([
    needsWiden(ds.laborRows)         ? loadLaborRows(daysBack).catch(() => null)      : null,
    needsWiden(ds.qsrActSummaryRows) ? loadQsrActSummary(daysBack).catch(() => null)  : null,
  ]);
  const hasLabor = labor && labor.length, hasAct = act && act.length;
  if (!hasLabor && !hasAct) return ds;
  return { ...ds,
    ...(hasLabor ? { laborRows: labor }        : {}),
    ...(hasAct   ? { qsrActSummaryRows: act }   : {}),
  };
}

export function AboveStoreOnePager({ ds, settings, userEvents, eventImpact, onClose, initialScope, initialPeriod, initialPanels, initialView, initialCustomRange }) {
  const { useState, useMemo, useEffect } = React;
  // Dispatch #190's scope selector — NOT the same axis as the location `scope` below. This is
  // WHO the one-pager is being built for: the quantified, read-only district/patch/store ROLLUP
  // (the original Above-Store One-Pager — panel toggles, AI Analyze, Print) vs. the LEADERSHIP
  // CASCADE (the harvested Leadership One-Pager — Owner→DO/DO→Supervisor/Supervisor→GM framing,
  // opportunity-$ headline, a persisted week-to-week action plan with an accountability loop, and
  // the Weekly Review / Discussion-sheet / Word exports). The owner's own instruction named this
  // "a scope selector" but the two things it could plausibly mean are genuinely different axes —
  // audience/purpose vs. location — and forcing this one through LocationSelector (which only
  // models All/State/Patch/Store) would either drop the cascade framing entirely or misrepresent
  // it as a location tier it isn't. So `view` stays its own toggle here; each view keeps its OWN
  // location-scope control below (this rollup's LocationSelector; Leadership's own hand-rolled
  // Org/OK/FL/Owner/DO/Supervisor/OM + store-pill picker, deliberately NOT converted — see
  // LeadershipCascadeBody's own comment in one-pager.js and dispatch #160 item 3's test).
  const [view, setView] = useState(initialView === 'leadership' ? 'leadership' : 'rollup');
  const [scope, setScope] = useState(initialScope || 'all');
  const [period, setPeriod] = useState(initialPeriod || 'mtd');
  // Custom date range (dispatch #158 item 1) — {s,e} ISO strings, only consulted when
  // period==='custom'. Defaults to trailing 7 closed days, same shape one-pager.js's own
  // rangeMode==='custom' seeds with, so switching into Custom starts from a sane window
  // instead of an empty/invalid one.
  const [customRange, setCustomRange] = useState(() => {
    if (initialCustomRange && initialCustomRange.s && initialCustomRange.e) return initialCustomRange;
    const e = lastClosedBusinessDay(); const s = new Date(e); s.setDate(s.getDate() - 6);
    return { s: iso(s), e: iso(e) };
  });
  // Which panels are visible ("build your own"). A subscription can pin a subset.
  const [panels, setPanels] = useState(() => new Set(
    Array.isArray(initialPanels) && initialPanels.length ? initialPanels.filter(k => ALL_PANEL_KEYS.includes(k)) : ALL_PANEL_KEYS));
  const showP = k => panels.has(k);
  const togglePanel = k => setPanels(prev => { const n = new Set(prev); if (n.has(k)) { if (n.size > 1) n.delete(k); } else n.add(k); return n; });
  const [ai, setAi] = useState('');            // AI narrative (streamed)
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState('');
  // Per-panel drilldown (Notes 47 v2) — click a section to see ITS metrics broken out
  // per store, not just the fixed 6-column summary table at the bottom.
  const [expanded, setExpanded] = useState(() => new Set());
  const toggleExpand = k => setExpanded(prev => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // FOB must come from the qsr_fob DOLLAR stream (prodSalesAmt/compWasteAmt/…) that
  // fobByRange consumes — NOT ds.fobRows, which is the manual XLSX PERCENTAGE shape
  // (sales/fobPct/compWaste, no *Amt). Passing ds.fobRows made fobByRange skip every
  // row (prod<=0) → blank FOB% since v1. ds.qsrFobRows is loaded app-wide (App.js).
  const fobRows = (ds && ds.qsrFobRows) || [];

  const groups = useMemo(() => { try { return supervisorGroups() || {}; } catch { return {}; } }, []);
  // {loc} shape only — LocationSelector derives state/patch from INV_ORG_COORDS itself (same
  // report-subscriptions.js pattern).
  const locSelectorStores = useMemo(() => activeStoreLocs().map(loc => ({ loc })), []);
  const locs = useMemo(() => {
    if (scope.startsWith('grp:')) return (groups[scope.slice(4)] || []).map(l => String(l).replace(/^0+/, ''));
    return activeStoreLocs().filter(l =>
      scope === 'all' ? true : scope === 'ok' ? (INV_ORG_COORDS[l] || {}).state === 'OK'
        : scope === 'fl' ? (INV_ORG_COORDS[l] || {}).state === 'FL' : l === scope);
  }, [scope, groups]);
  const scopeLabel = scope === 'all' ? ('All ' + activeStoreCount() + ' stores') : scope === 'ok' ? 'Oklahoma' : scope === 'fl' ? 'Florida'
    : scope.startsWith('grp:') ? ('Patch: ' + scope.slice(4) + ' (' + locs.length + ')') : (sName(scope) || scope);

  const range = useMemo(() => {
    const now = new Date(); const y = now.getFullYear(), m = now.getMonth();
    // MTD excludes the still-open business day (businessDate() accounts for the 4am ABC
    // cutover) — otherwise labor%/OEPE averages a day that's only partially rung against a
    // full-day target, the same distortion documented in schedule-summary.js's normLaborPct.
    if (period === 'mtd') { const lastClosed = lastClosedBusinessDay(); return { s: iso(new Date(y, m, 1)), e: iso(lastClosed), label: 'Month-to-date' }; }
    if (period === 'lastweek') { const e = new Date(now); e.setDate(e.getDate() - 1); const s = new Date(e); s.setDate(s.getDate() - 6); return { s: iso(s), e: iso(e), label: 'Last 7 days' }; }
    if (period === 'custom') return { s: customRange.s, e: customRange.e, label: fmtRangeLabel(customRange.s, customRange.e) };
    const ls = new Date(y, m - 1, 1), le = new Date(y, m, 0); return { s: iso(ls), e: iso(le), label: 'Last month' };
  }, [period, customRange]);

  // On-demand widened ds for a Custom range old enough that the app's bootstrap-window streams
  // (laborRows/qsrActSummaryRows) don't reach back far enough for matchedVsLY's own LY leg (364
  // days further back than the range itself) — see _dsForOnePagerRange's comment above. Runs as
  // a background effect (not awaited inline) since `data` below is a passive memo, not a button
  // click; a brief render on the narrower `ds` while this resolves is expected and harmless,
  // same as every other async-widen consumer in this codebase.
  const [wideDs, setWideDs] = useState(null);
  useEffect(() => {
    let live = true;
    _dsForOnePagerRange(ds, locs, range).then(widened => { if (live) setWideDs(widened !== ds ? widened : null); });
    return () => { live = false; };
  }, [ds, locs, range.s, range.e]);
  const effectiveDs = wideDs || ds;

  const data = useMemo(() => {
    try {
      const cs = buildCurrentState(effectiveDs, fobRows, locs, range);      // [{key,label,actual,target,fmt,lowerBetter}]
      const rv = buildReviewActuals(effectiveDs, locs, range);              // {gcVsLY, osat, osatB2B, accB2B, kvsPerGc, kvsHealthy, projSales, ...}
      const salesVsLY = matchedVsLY(effectiveDs, locs, range, 'sales');
      const byKey = {}; for (const r of cs) byKey[r.key] = r;
      const controls = {
        cashOS: metricAvg(effectiveDs, locs, range, 'cashOSPct'),
        tRedA: metricAvg(effectiveDs, locs, range, 'tRedAPct'),
        disc: metricAvg(effectiveDs, locs, range, 'discPct'),
      };
      // Worst store-days behind the Controls averages (the "who + when"). Only for
      // multi-store scopes — a single store IS the outlier, no need to name it.
      const controlsOut = locs.length > 1 ? buildControlsOutliers(effectiveDs, locs, range) : null;
      // fobByRange has no locs param -- it returns EVERY loc present in fobRows (district-
      // wide), so it must be filtered to the selected scope here, same as every other
      // builder above already receives `locs` directly. Before this fix the header FOB%
      // silently summed all 27 stores regardless of scope, so switching between FL/OK,
      // patches, or a single store never changed the number (owner report 2026-08-27).
      const fobLocSet = new Set(locs.map(l => String(l).replace(/^0+/, '')));
      const fobAgg = Object.entries(fobByRange(fobRows, range))
        .filter(([loc]) => fobLocSet.has(loc)).map(([, a]) => a);
      const fob$ = fobAgg.reduce((s, a) => s + (a.fob$ || 0), 0);
      const fobProd = fobAgg.reduce((s, a) => s + (a.prodSales || 0), 0);
      // FOB% vs LY (dollar-weighted, same method as current) — the direction signal.
      const lyFob$ = fobAgg.reduce((s, a) => s + (a.lyFob$ || 0), 0);
      const lyFobProd = fobAgg.reduce((s, a) => s + (a.lyProdSales || 0), 0);
      const lyFobPct = lyFobProd ? lyFob$ / lyFobProd : null;
      const fobNowPct = fobProd ? fob$ / fobProd : null;
      // Percentage-point delta vs LY; NEGATIVE = better (FOB is lower than last year).
      const fobVsLyPp = (fobNowPct != null && lyFobPct != null) ? (fobNowPct - lyFobPct) : null;
      const sched = buildScheduleActuals(ds, locs, range);   // null if no schedule rows in window -- LifeLenz's own stream, unaffected by this fix
      const projSales = rv.projSales;
      const pace = (projSales && byKey.sales?.actual) ? byKey.sales.actual / projSales : null;
      const perStore = locs.length > 1 ? buildPerLocationRows(effectiveDs, fobRows, locs, range, null) : [];
      return { byKey, rv, salesVsLY, controls, controlsOut, sched, fob$, fobProd, lyFobPct, fobVsLyPp, projSales, pace, perStore, err: null };
    } catch (e) { return { err: String(e?.message || e) }; }
  }, [effectiveDs, ds, fobRows, locs, range]);

  // Upcoming events (next 21 days) for the scope. Multi-day spans (sharing a rangeId -- the
  // same convention orgEventsToDayMap/EventCalendar.save() write) are collapsed to ONE entry
  // covering the full period via groupEventRanges (owner-requested, 2026-10-13) -- a 4-day
  // closure used to show as 4 separate same-label lines, one per day. Dedup still runs on the
  // flat per-day list first (single-day events by dk+label as before; multi-day days by
  // rangeId+dk, cross-store so an org-wide event isn't repeated once per store in the scope).
  const upcoming = useMemo(() => {
    const start = new Date(); const end = new Date(); end.setDate(end.getDate() + 21);
    const seenSingle = new Set(), seenRangeDay = new Set(), flat = [];
    for (const l of locs) { const m = (userEvents || {})[l]; if (!m) continue;
      for (const dk of Object.keys(m)) { const d = new Date(dk + 'T12:00:00'); if (d < start || d > end) continue;
        const e = m[dk];
        if (e.rangeId) { const rk = e.rangeId + '|' + dk; if (seenRangeDay.has(rk)) continue; seenRangeDay.add(rk); }
        else { const key = dk + '|' + (e.label || e.type); if (seenSingle.has(key)) continue; seenSingle.add(key); }
        flat.push({ dk, ...e }); } }
    const out = groupEventRanges(flat);
    return out.sort((a, b) => a.dk.localeCompare(b.dk)).slice(0, 24);
  }, [locs, userEvents]);

  // LY-event awareness (Notes 47 v2) — tagged events that fell inside the WEEKDAY-ALIGNED
  // comparison window (52-week/364-day shift, same alignment fetchLY/vs-ly.js use) are a
  // caveat on "vs LY": a store isn't under- or over-performing vs a clean baseline if last
  // year's matching window had a closure/festival/etc. Enriched with the Event Impact
  // registry's measured lift for that (loc,type) when available (home/away), so the caveat
  // states a magnitude instead of just naming the event.
  const lyWindow = useMemo(() => ({ s: shiftDays(range.s, -364), e: shiftDays(range.e, -364) }), [range.s, range.e]);
  const lyWindowEvents = useMemo(() => {
    const seen = new Set(), out = [];
    for (const l of locs) { const m = (userEvents || {})[l]; if (!m) continue;
      for (const dk of Object.keys(m)) { if (dk < lyWindow.s || dk > lyWindow.e) continue;
        const e = m[dk]; const key = dk + '|' + (e.label || e.type); if (seen.has(key)) continue; seen.add(key);
        const imp = (eventImpact && eventImpact[l] && eventImpact[l][e.type]) || null;
        out.push({ dk, ...e, impact: imp }); } }
    return out.sort((a, b) => a.dk.localeCompare(b.dk));
  }, [locs, userEvents, lyWindow, eventImpact]);
  const lyEventCaveat = () => {
    if (!lyWindowEvents.length) return null;
    return lyWindowEvents.slice(0, 3).map(e => {
      const mag = e.impact ? ' (measured ' + (e.impact.home != null ? '+' + (e.impact.home * 100).toFixed(2) + '%' : e.impact.away != null ? '+' + (e.impact.away * 100).toFixed(2) + '%' : '') + ')' : '';
      return e.dk.slice(5) + ' ' + (e.label || (EVENT_TYPES[e.type] || {}).label || e.type) + mag;
    }).join(', ') + (lyWindowEvents.length > 3 ? ` +${lyWindowEvents.length - 3} more` : '');
  };

  // EOM count-completion (Notes 47 v2 FOB depth) — the inventory count isn't on ds; it's
  // a persisted per-store status loaded on demand by period ("YYYY-MM"), derived from the
  // window's end month. Cheap (one table, pre-computed). null = loading.
  const eomPeriod = useMemo(() => range.e.slice(0, 7), [range]);
  const [eomCount, setEomCount] = useState(null);
  useEffect(() => {
    let live = true; setEomCount(null);
    loadEomCountStatus({ period: eomPeriod }).then(r => { if (live) setEomCount(r || []); }).catch(() => { if (live) setEomCount([]); });
    return () => { live = false; };
  }, [eomPeriod]);
  const countSummary = useMemo(() => (eomCount ? summarizeCountStatus(eomCount, locs) : null), [eomCount, locs]);

  // Build a compact numeric brief of the rollup for the AI + print.
  const briefLines = () => {
    const d = data; if (d.err) return [];
    const L = [];
    if (showP('sales')) {
      L.push(`Sales: ${fmtV(d.byKey.sales?.actual, '$')}; vs LY ${pct(d.salesVsLY?.pct)}; GC vs LY ${pct(d.rv.gcVsLY)}${d.projSales ? `; pace to LifeLenz forecast ${d.pace ? (d.pace * 100).toFixed(2) + '%' : '—'}` : ''}`);
      if (d.rv.digitalAppPct != null) L.push(`  Digital App % of Sales: ${fmtV(d.rv.digitalAppPct, '%')} (target ${fmtV(d.rv.digitalAppPctTarget, '%')})`);
      if (lyWindowEvents.length) L.push(`  ⚠ LY window (${lyWindow.s} → ${lyWindow.e}) included: ${lyEventCaveat()} — vs-LY comparisons above may be skewed`);
    }
    if (showP('fob')) {
      L.push(`FOB %: ${fmtV(d.byKey.fobPct?.actual, '%')} (target ${fmtV(d.byKey.fobPct?.target, '%')})${d.lyFobPct != null ? `; vs LY ${fmtV(d.lyFobPct, '%')} (${d.fobVsLyPp <= 0 ? '' : '+'}${(d.fobVsLyPp * 100).toFixed(2)}pp, ${d.fobVsLyPp <= 0 ? 'better' : 'worse'})` : ''}`);
      if (countSummary && countSummary.n) L.push(`EOM count (Food+Cond, ${eomPeriod}): ${countSummary.nDone}/${countSummary.n} stores complete, avg ${fmtV(countSummary.avgPct, '%')}${countSummary.behind.length ? '; behind: ' + countSummary.behind.map(b => (sName(b.loc) || b.loc) + ' ' + fmtV(b.pct, '%')).join(', ') : ''}`);
    }
    if (showP('schedule') && d.sched) L.push(`Scheduling: Scheduled Labor % (Total) ${fmtV(d.sched.laborPctTotal, '%')}; ${fmtHrs(d.sched.schedHrs)} sched vs ${fmtHrs(d.sched.fcstHrs)} fcst (${d.sched.hrsDiff >= 0 ? '+' : ''}${fmtHrs(d.sched.hrsDiff)}); Schd TPMH ${fmtV(d.sched.tpmh, 'n')}; of total scheduled hours — Fixed ${fmtV(d.sched.fixedPct, '%')} / Floor ${fmtV(d.sched.floorPct, '%')} / VLH ${fmtV(d.sched.vlhPct, '%')} (Fixed+Floor combined ${fmtV(d.sched.combinedPct, '%')}, cap ${fmtV(d.sched.combinedMax, '%')})`);
    if (showP('labor')) L.push(`Labor %: ${fmtV(d.byKey.laborPct?.actual, '%')} (target ${fmtV(d.byKey.laborPct?.target, '%')}); TPPH ${fmtV(d.byKey.tpph?.actual, 'n')}`);
    if (showP('service')) L.push(`Service: OEPE ${fmtV(d.byKey.oepe?.actual, 's')} (tgt ${fmtV(d.byKey.oepe?.target, 's')}); R2P ${fmtV(d.byKey.r2p?.actual, 's')}; KVS/GC ${fmtV(d.rv.kvsPerGc, 's')}`);
    if (showP('controls')) {
      L.push(`Controls: Cash O/S ${fmtV(d.controls.cashOS, '%')}; T-Reds After ${fmtV(d.controls.tRedA, '%')}; Discount ${fmtV(d.controls.disc, '%')}`);
      const co = d.controlsOut;
      if (co) {
        const worst = (key, label, signed) => { const o = co[key]; if (!o || !o.outliers || !o.outliers.length) return null; return label + ' ' + o.outliers.map(p => (sName(p.loc) || p.loc) + ' ' + p.date.slice(5) + ' ' + (signed ? pct(p.val) : fmtV(p.val, '%'))).join(', '); };
        const parts = [worst('cashOSPct', 'Cash O/S:', true), worst('tRedAPct', 'T-Reds After:', false), worst('discPct', 'Discount:', false)].filter(Boolean);
        if (parts.length) L.push('  Controls outliers — ' + parts.join(' | '));
      }
    }
    if (showP('voice')) L.push(`Voice: OSAT 5★ ${fmtV(d.rv.osat, '%')} (tgt ${fmtV(d.rv.osatTarget, '%')}); OSAT B2B ${fmtV(d.rv.osatB2B, '%')}`);
    if (showP('events') && upcoming.length) L.push(`Upcoming (21d): ${upcoming.slice(0, 8).map(e => (e.dkEnd && e.dkEnd !== e.dk ? e.dk.slice(5) + '–' + e.dkEnd.slice(5) : e.dk.slice(5)) + ' ' + (e.label || e.type) + (e.totalDays > 1 ? ` (${e.totalDays}d)` : '')).join('; ')}`);
    return L;
  };
  const runAI = async () => {
    setAiBusy(true); setAiErr(''); setAi('');
    const sys = `You are SAGE, an above-store operations analyst for a McDonald's franchise. Given a period rollup for a store group, write a SHORT executive read (120-180 words): 2-3 sentences on what's driving results (positive AND negative), citing the specific metrics; call out the biggest risk and the biggest win; end with one concrete focus. Be direct, no fluff, no restating every number.`;
    const prompt = `Scope: ${scopeLabel}. Period: ${range.label} (${range.s} to ${range.e}).\n\n${briefLines().join('\n')}\n\nWrite the executive read.`;
    try { await askSageStream(prompt, sys, chunk => setAi(a => a + chunk)); }
    catch (e) { setAiErr(String(e?.message || e)); }
    setAiBusy(false);
  };
  // Dedicated print table for the Scheduling/VLH band (Notes 47 v2) — the on-screen band
  // visual (Fixed/Floor in/out of the owner-standard band, Combined vs its cap) was print-
  // flattened to one text line in briefLines(); this reproduces the actual band grading.
  const scheduleBandHtml = () => {
    if (!showP('schedule') || !d.sched) return '';
    const s = d.sched;
    const band = (label, v, lo, hi) => {
      const ok = v != null && v >= lo && v <= hi;
      const col = v == null ? '#999' : (ok ? '#0a7d3c' : '#c0392b');
      return `<tr><td>${label}</td><td style="text-align:right;font-weight:700;color:${col}">${fmtV(v, '%')}</td><td style="text-align:right;color:#666">band ${(lo * 100).toFixed(2)}–${(hi * 100).toFixed(2)}%</td></tr>`;
    };
    const diffCol = s.hrsDiff == null ? '#999' : (s.hrsDiff <= 0 ? '#0a7d3c' : '#c0392b');
    const cmbCol = s.combinedPct == null ? '#999' : (s.combinedPct <= s.combinedMax ? '#0a7d3c' : '#c0392b');
    const totalRow = s.laborPctTotal != null
      ? `<tr><td style="font-weight:700">Scheduled Labor % (Total)</td><td colspan="2" style="text-align:right;font-weight:800;color:#b45309">${fmtV(s.laborPctTotal, '%')}</td></tr>` : '';
    const vlhRow = s.vlhPct != null
      ? `<tr><td>VLH (Variable, % of Scheduled)</td><td style="text-align:right">${fmtHrs(s.vlhHrs)}</td><td style="text-align:right;font-weight:700">${fmtV(s.vlhPct, '%')}</td></tr>` : '';
    return `<h2>Scheduling / VLH band</h2>
      <div style="font-size:9px;color:#666;margin:0 0 4px">Fixed/Floor/VLH % are each metric's share of TOTAL SCHEDULED HOURS, not of sales.</div>
      <table style="width:100%;border-collapse:collapse;font-size:11px">
        ${totalRow}
        <tr><td>Scheduled vs Forecast hrs</td><td style="text-align:right">${fmtHrs(s.schedHrs)} / ${fmtHrs(s.fcstHrs)}</td><td style="text-align:right;font-weight:700;color:${diffCol}">${(s.hrsDiff >= 0 ? '+' : '') + fmtHrs(s.hrsDiff)}</td></tr>
        <tr><td>Schd TPMH</td><td colspan="2" style="text-align:right">${fmtV(s.tpmh, 'n')}</td></tr>
        ${band('Fixed Hrs (% of Scheduled)', s.fixedPct, s.segMin, s.segMax)}
        ${band('Floor Hrs (% of Scheduled)', s.floorPct, s.segMin, s.segMax)}
        ${vlhRow}
        <tr><td>Combined (Fixed+Floor, % of Scheduled)</td><td style="text-align:right;font-weight:700;color:${cmbCol}">${fmtV(s.combinedPct, '%')}</td><td style="text-align:right;color:#666">cap ${fmtV(s.combinedMax, '%')}</td></tr>
      </table>`;
  };
  // ── Print view (Notes 53 redesign) ────────────────────────────────────────────
  // Old print = the flat briefLines() bullet list + the schedule band only. Owner: "I
  // propose printing the dashboard screen... add the rollup in a clean well formatted
  // way... list patch store details expanded in each area as well." Rebuilt as one
  // section PER ENABLED PANEL, each with the same key metrics shown on screen (light,
  // print-safe colors) PLUS — for multi-store scopes — that panel's own per-store
  // drilldown table, reusing drilldownRows() so print can never drift from what the
  // screen's drilldown shows. page-break-inside:avoid keeps a section's table from
  // splitting mid-store-list across a page boundary.
  const printBadge = (actual, target, lowerBetter) => {
    if (actual == null || target == null) return '#666';
    const good = lowerBetter ? actual <= target : actual >= target;
    return good ? '#0a7d3c' : '#c0392b';
  };
  const printRow = (label, actual, target, fmt, lowerBetter) =>
    `<tr><td>${label}</td><td style="text-align:right;font-weight:700;color:${printBadge(actual, target, lowerBetter)}">${fmtV(actual, fmt)}</td><td style="text-align:right;color:#666">${target != null ? 'tgt ' + fmtV(target, fmt) : ''}</td></tr>`;
  const printDrilldownTable = (panelKey) => {
    if (locs.length <= 1) return '';
    const rows = drilldownRows(panelKey);
    if (!rows.length) return '';
    const colLabels = rows[0].cols.map(c => c[0]);
    return `<div style="font-size:8px;color:#888;text-transform:uppercase;letter-spacing:.04em;margin-top:6px 0 2px">Per-store</div>
      <table style="width:100%;border-collapse:collapse;font-size:9.5px">
        <thead><tr><th style="text-align:left;color:#666;font-size:8px;text-transform:uppercase;padding:2px 4px;border-bottom:1px solid #ccc">Store</th>${colLabels.map(l => `<th style="text-align:right;color:#666;font-size:8px;text-transform:uppercase;padding:2px 4px;border-bottom:1px solid #ccc">${l}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(r => `<tr><td style="padding:2px 4px;border-top:.5px solid #eee">${r.name}</td>${r.cols.map(c => `<td style="text-align:right;padding:2px 4px;border-top:.5px solid #eee">${c[1]}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>`;
  };
  const printSection = (title, icon, rowsHtml, panelKey) => `
    <div style="page-break-inside:avoid;margin-bottom:16px">
      <h2 style="margin:14px 0 4px;font-size:12px;text-transform:uppercase;color:#666">${icon} ${title}</h2>
      <table style="width:100%;border-collapse:collapse;font-size:11px">${rowsHtml}</table>
      ${printDrilldownTable(panelKey)}
    </div>`;
  const printOnePager = () => {
    const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const d = data;
    const sections = [];
    if (showP('sales')) {
      let rows = printRow('Product Sales', d.byKey.sales?.actual, null, '$')
        + `<tr><td>Sales vs LY (Trading Day)</td><td style="text-align:right;font-weight:700;color:${(d.salesVsLY?.pct || 0) >= 0 ? '#0a7d3c' : '#c0392b'}">${pct(d.salesVsLY?.pct)}</td><td></td></tr>`
        + `<tr><td>Guest Counts vs LY (Trading Day)</td><td style="text-align:right;font-weight:700;color:${(d.rv.gcVsLY || 0) >= 0 ? '#0a7d3c' : '#c0392b'}">${pct(d.rv.gcVsLY)}</td><td></td></tr>`;
      if (d.rv.digitalAppPct != null) rows += printRow('Digital App % of Sales', d.rv.digitalAppPct, d.rv.digitalAppPctTarget, '%', false);
      if (d.projSales) rows += `<tr><td>Pace to LifeLenz forecast</td><td style="text-align:right;font-weight:700">${d.pace ? (d.pace * 100).toFixed(2) + '%' : '—'}</td><td></td></tr>`;
      if (lyWindowEvents.length) rows += `<tr><td colspan="3" style="color:#b45309;font-size:9.5px;padding-top:4px">⚠ LY window (${lyWindow.s} → ${lyWindow.e}) included: ${esc(lyEventCaveat())} — vs-LY comparisons above may be skewed</td></tr>`;
      sections.push(printSection('Sales / GC', '💵', rows, 'sales'));
    }
    if (showP('fob')) {
      let rows = printRow('FOB %', d.byKey.fobPct?.actual, d.byKey.fobPct?.target, '%', true);
      if (d.lyFobPct != null) rows += `<tr><td>vs LY (Calendar)</td><td style="text-align:right;font-weight:700;color:${d.fobVsLyPp == null ? '#666' : (d.fobVsLyPp <= 0 ? '#0a7d3c' : '#c0392b')}">${d.fobVsLyPp == null ? '—' : (d.fobVsLyPp <= 0 ? '' : '+') + (d.fobVsLyPp * 100).toFixed(2) + 'pp'}</td><td style="text-align:right;color:#666">LY ${fmtV(d.lyFobPct, '%')}</td></tr>`;
      rows += `<tr><td colspan="3" style="font-size:9.5px;color:#888">Σ$ ${fmtV(d.fob$, '$')} ÷ Σ prod-sales ${fmtV(d.fobProd, '$')} (dollar-weighted)</td></tr>`;
      if (countSummary && countSummary.n) rows += `<tr><td>Count complete (Food+Cond)</td><td style="text-align:right;font-weight:700">${countSummary.nDone}/${countSummary.n}</td><td style="text-align:right;color:#666">avg ${fmtV(countSummary.avgPct, '%')}</td></tr>`;
      sections.push(printSection('FOB / Food Cost', '🥗', rows, 'fob'));
    }
    if (showP('schedule') && d.sched) {
      sections.push(`<div style="page-break-inside:avoid;margin-bottom:16px">${scheduleBandHtml()}${printDrilldownTable('schedule')}</div>`);
    }
    if (showP('labor')) {
      const rows = printRow('Labor %', d.byKey.laborPct?.actual, d.byKey.laborPct?.target, '%', true)
        + printRow('TPPH', d.byKey.tpph?.actual, d.byKey.tpph?.target, 'n', false);
      sections.push(printSection('Labor', '👥', rows, 'labor'));
    }
    if (showP('service')) {
      const rows = printRow('OEPE', d.byKey.oepe?.actual, d.byKey.oepe?.target, 's', true)
        + printRow('R2P', d.byKey.r2p?.actual, d.byKey.r2p?.target, 's', true)
        + printRow('KVS Time / GC', d.rv.kvsPerGc, d.rv.kvsTimeTarget, 's', true);
      sections.push(printSection('Service', '🚗', rows, 'service'));
    }
    if (showP('controls')) {
      let rows = printRow('Cash Over/Short %', d.controls.cashOS, null, '%', true)
        + printRow('T-Reds After %', d.controls.tRedA, null, '%', true)
        + printRow('Discount %', d.controls.disc, null, '%', true);
      const co = d.controlsOut;
      if (co) {
        const worst = (key, label, signed) => { const o = co[key]; if (!o || !o.outliers || !o.outliers.length) return null; return `${label} ` + o.outliers.map(p => `${sName(p.loc) || p.loc} ${p.date.slice(5)} ${signed ? pct(p.val) : fmtV(p.val, '%')}`).join(', '); };
        const parts = [worst('cashOSPct', 'Cash O/S:', true), worst('tRedAPct', 'T-Reds After:', false), worst('discPct', 'Discount:', false)].filter(Boolean);
        if (parts.length) rows += `<tr><td colspan="3" style="font-size:9.5px;color:#b45309;padding-top:4px">Outliers — ${esc(parts.join(' | '))}</td></tr>`;
      }
      sections.push(printSection('Controls', '🎛', rows, 'controls'));
    }
    if (showP('voice')) {
      let rows = printRow('OSAT 5★', d.rv.osat, d.rv.osatTarget, '%', false)
        + printRow('OSAT B2B (1★)', d.rv.osatB2B, d.rv.osatB2BTarget, '%', true);
      if (d.rv.smgMonth) rows += `<tr><td colspan="3" style="font-size:9.5px;color:#888">SMG month ${d.rv.smgMonth} · n-weighted</td></tr>`;
      sections.push(printSection('Guest Voice', '💬', rows, 'voice'));
    }
    const upcomingHtml = (showP('events') && upcoming.length)
      ? `<div style="page-break-inside:avoid;margin-bottom:16px"><h2 style="margin:14px 0 4px;font-size:12px;text-transform:uppercase;color:#666">📅 Upcoming Impacts (21 days)</h2>
        <ul style="margin:0;padding-left:16px;font-size:10.5px">${upcoming.map(e => { const et = EVENT_TYPES[e.type] || EVENT_TYPES.other;
          const dateLabel = (e.dkEnd && e.dkEnd !== e.dk) ? e.dk.slice(5) + ' – ' + e.dkEnd.slice(5) : e.dk.slice(5);
          const daysSuffix = e.totalDays > 1 ? ` (${e.totalDays}d)` : '';
          return `<li>${dateLabel} — ${esc(e.label || et.label)}${daysSuffix}</li>`; }).join('')}</ul></div>`
      : '';
    const aiHtml = ai ? `<div style="page-break-inside:avoid"><h2 style="margin:14px 0 4px;font-size:12px;text-transform:uppercase;color:#666">🧠 Analysis</h2><p style="font-size:11px;line-height:1.5">${esc(ai).replace(/\n/g, '<br>')}</p><p style="font-size:9.5px;color:#999;margin-top:6px">Assembled from this scope’s real rollup above, with AI writing the read — AI can make mistakes, so verify it for accuracy before acting on it.</p></div>` : '';
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Above-Store One-Pager — ${esc(scopeLabel)}</title>
      <style>body{font:12px -apple-system,Segoe UI,Roboto,sans-serif;color:#111;margin:28px;max-width:760px}h1{font-size:17px;margin:0 0 2px}.sub{color:#666;font-size:11px;margin-bottom:14px}table td,table th{padding:3px 6px}table td{border-top:.5px solid #ddd}@media print{body{margin:12px}}</style></head>
      <body><h1>Above-Store One-Pager — ${esc(scopeLabel)}</h1><div class="sub">${esc(range.label)} (${range.s} → ${range.e}) · printed ${new Date().toLocaleDateString()}</div>
      ${sections.join('')}${upcomingHtml}${aiHtml}</body></html>`;
    printHtml(html);
  };

  const badge = (actual, target, lowerBetter) => {
    if (actual == null || target == null) return 'var(--text3)';
    const good = lowerBetter ? actual <= target : actual >= target;
    return good ? '#4ade80' : 'var(--crit)';
  };
  // kb (fresh-eyes role audit, 2026-11-11, §2 Q8 -- "FOB % is still worth a tooltip everywhere,
  // cheaply") -- optional KB_ARTICLES key, reuses the same InfoIcon every other panel already uses.
  const Row = (label, actual, target, fmt, lowerBetter, extra, kb) => div({ key: label, style: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 0', borderTop: '1px solid var(--bdr)' } },
    span({ style: { flex: 1, fontSize: '11px', color: 'var(--text2)', display: 'flex', alignItems: 'center' } }, label, kb && h(InfoIcon, { articleKey: kb })),
    extra ? span({ style: { fontSize: '10px', color: 'var(--text3)' } }, extra) : null,
    span({ style: { fontSize: '12px', fontWeight: 700, color: badge(actual, target, lowerBetter), fontVariantNumeric: 'tabular-nums', minWidth: 60, textAlign: 'right' } }, fmtV(actual, fmt)),
    span({ style: { fontSize: '9px', color: 'var(--text3)', minWidth: 54, textAlign: 'right' } }, target != null ? 'tgt ' + fmtV(target, fmt) : ''));
  // A metric measured against a BAND (min–max), not a single target — e.g. Fixed/Floor
  // labor % (owner standard 10–15% each). Green in-band, red out. Shows the band range.
  const bandRow = (label, v, lo, hi, title) => div({ key: label, title, style: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 0', borderTop: '1px solid var(--bdr)' } },
    span({ style: { flex: 1, fontSize: '11px', color: 'var(--text2)' } }, label),
    span({ style: { fontSize: '12px', fontWeight: 700, color: v == null ? 'var(--text3)' : (v >= lo && v <= hi ? '#4ade80' : 'var(--crit)'), fontVariantNumeric: 'tabular-nums', minWidth: 60, textAlign: 'right' } }, fmtV(v, '%')),
    span({ style: { fontSize: '9px', color: 'var(--text3)', minWidth: 54, textAlign: 'right' } }, 'band ' + (lo * 100).toFixed(2) + '–' + (hi * 100).toFixed(2) + '%'));
  // Controls outliers — visual card (fresh-eyes role audit, 2026-11-11, §2 Q9: "Controls outliers
  // already surfaces 'who and when' for a patch — genuinely good data, currently only inside
  // Above-Store One-Pager's text brief, not its own dashboard... promote it to its own visual
  // card (sparkline of the outlier days, not just a text line)." Replaces the old single-line
  // "↳ Store MM-DD val · Store MM-DD val" text row (one per metric) with one card: a horizontal
  // bar per worst store-day, scaled to the worst offender across all three metrics so severity is
  // visually comparable at a glance, not just readable as numbers. Same data (buildControlsOutliers),
  // no new engine code. Renders nothing when there are no offenders at all (single-store scope,
  // or a genuinely clean period).
  const CTRL_OUTLIER_META = {
    cashOSPct: { label: 'Cash Over/Short', signed: true },
    tRedAPct: { label: 'T-Reds After', signed: false },
    discPct: { label: 'Discount %', signed: false },
  };
  const controlsOutlierCard = () => {
    const co = d.controlsOut;
    if (!co) return null;
    const metrics = Object.keys(CTRL_OUTLIER_META)
      .map(key => ({ key, ...CTRL_OUTLIER_META[key], outliers: (co[key] && co[key].outliers) || [] }))
      .filter(m => m.outliers.length);
    if (!metrics.length) return null;
    const maxSev = Math.max(0.0001, ...metrics.flatMap(m => m.outliers.map(o => Math.abs(o.val))));
    return div({ key: 'ctrlOutCard', style: { marginTop: 8, padding: '8px 10px', background: 'var(--surf2)', borderRadius: 6, border: '.5px solid var(--bdr)' } },
      div({ style: { fontSize: '9px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 6 } }, '🚨 Worst Store-Days'),
      ...metrics.map(m => div({ key: m.key, style: { marginBottom: 5 } },
        div({ style: { fontSize: '9px', color: 'var(--text2)', marginBottom: 2 } }, m.label),
        ...m.outliers.map((o, i) => {
          const w = Math.max(6, (Math.abs(o.val) / maxSev) * 100);
          return div({ key: i, style: { display: 'flex', alignItems: 'center', gap: 6, padding: '1px 0' } },
            span({ style: { fontSize: '8.5px', color: 'var(--text3)', width: 100, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              (sName(o.loc) || o.loc) + ' ' + o.date.slice(5)),
            div({ style: { flex: 1, height: 7, background: 'var(--bdr)', borderRadius: 3, overflow: 'hidden' } },
              div({ style: { width: w + '%', height: '100%', background: 'var(--crit)' } })),
            span({ style: { fontSize: '8.5px', fontWeight: 700, color: 'var(--crit)', width: 46, textAlign: 'right', flexShrink: 0 } },
              m.signed ? pct(o.val) : fmtV(o.val, '%')));
        })
      ))
    );
  };
  // Per-panel drilldown (Notes 47 v2) — per-store breakdown of THIS panel's own metrics,
  // computed by re-invoking the SAME builder functions with a single-store locs array
  // (buildScheduleActuals/buildReviewActuals/metricAvg/matchedVsLY all already accept
  // either an array or a single loc) — no new engine code, so every number reconciles
  // to the scope rollup above it by construction.
  const drilldownRows = (panelKey) => {
    if (locs.length <= 1) return [];
    const fobMap = fobByRange(fobRows, range);
    return locs.map(loc => {
      const L = String(loc).replace(/^0+/, ''); const name = sName(L) || L;
      let cols = [];
      if (panelKey === 'sales') {
        const s = matchedVsLY(effectiveDs, [loc], range, 'sales'); const g = matchedVsLY(effectiveDs, [loc], range, 'gc');
        const rv = buildReviewActuals(effectiveDs, [loc], range);
        cols = [['Sales vs LY (TD)', pct(s.pct)], ['GC vs LY (TD)', pct(g.pct)], ['Digital App %', fmtV(rv.digitalAppPct, '%')]];
      } else if (panelKey === 'fob') {
        const f = fobMap[L] || {};
        const vsLy = (f.fobPct != null && f.lyFobPct != null) ? (f.fobPct - f.lyFobPct) : null;
        cols = [['FOB %', fmtV(f.fobPct, '%')], ['vs LY (Cal)', vsLy == null ? '—' : (vsLy <= 0 ? '' : '+') + (vsLy * 100).toFixed(2) + 'pp']];
      } else if (panelKey === 'schedule') {
        const s = buildScheduleActuals(ds, [loc], range);
        cols = s ? [['Sched Labor % (Total)', fmtV(s.laborPctTotal, '%')], ['Sched/Fcst hrs', fmtHrs(s.schedHrs) + ' / ' + fmtHrs(s.fcstHrs)], ['Fixed % of Sched', fmtV(s.fixedPct, '%')], ['Floor % of Sched', fmtV(s.floorPct, '%')], ['VLH % of Sched', fmtV(s.vlhPct, '%')]] : [['No schedule rows', '—']];
      } else if (panelKey === 'labor') {
        // [sweep:data-sourcing] 2026-12-15 — TPPH is a kind:'ratio' metric (buildCurrentState's
        // headline card reads it via metricRate, Σtransactions/Σhours) but this drilldown row
        // used metricAvg (mean-of-daily-rates) for the same key, so a store's drilldown figure
        // could disagree with the headline number directly above it on any window with an
        // in-progress day. Moved to metricRate to match. laborPct is ALSO kind:'ratio' in
        // METRIC_SOURCES (laborDollar÷sales) but is left on metricAvg here deliberately — the
        // headline card (one-pager-data.js's buildCurrentState) already reads it via metricAvg
        // too, so headline and drilldown already agree; switching laborPct to metricRate would
        // be a real, separate finding (both call sites, not just this one), and laborDollar's
        // own derive carries a measured ~10% unreconciled-day rate (see metric-source.js's
        // laborPct comment) that makes its Σ/Σ behavior worth its own dedicated verification
        // rather than a drive-by change here. Flagged in this sweep's memory note, not applied.
        cols = [['Labor %', fmtV(metricAvg(effectiveDs, loc, range, 'laborPct'), '%')], ['TPPH', fmtV(metricRate(effectiveDs, loc, range, 'tpph'), 'n')]];
      } else if (panelKey === 'service') {
        const rv = buildReviewActuals(effectiveDs, [loc], range);
        // Same fix: OEPE/R2P are kind:'ratio' and the headline reads both via metricRate.
        cols = [['OEPE', fmtV(metricRate(effectiveDs, loc, range, 'oepe'), 's')], ['R2P', fmtV(metricRate(effectiveDs, loc, range, 'r2p'), 's')], ['KVS/GC', fmtV(rv.kvsPerGc, 's')]];
      } else if (panelKey === 'controls') {
        // [sweep:data-sourcing] 2026-12-15 — this read the narrower `ds` while the panel's own
        // headline Controls card (data useMemo above) reads the widened `effectiveDs` for the
        // identical cashOSPct/tRedAPct/discPct keys, so a custom-range-widened scope could show
        // a drilldown row that disagrees with its own headline. Switched to effectiveDs.
        cols = [['Cash O/S', fmtV(metricAvg(effectiveDs, loc, range, 'cashOSPct'), '%')], ['T-Reds After', fmtV(metricAvg(effectiveDs, loc, range, 'tRedAPct'), '%')], ['Discount', fmtV(metricAvg(effectiveDs, loc, range, 'discPct'), '%')]];
      } else if (panelKey === 'voice') {
        // Same effectiveDs fix — the headline `rv` (buildReviewActuals, osat/osatB2B included)
        // is built from effectiveDs too; this call site was missed from the original Controls-
        // only description and found by re-checking every drilldown branch against its headline.
        const rv = buildReviewActuals(effectiveDs, [loc], range);
        cols = [['OSAT 5★', fmtV(rv.osat, '%')], ['OSAT B2B', fmtV(rv.osatB2B, '%')]];
      }
      return { loc: L, name, cols };
    }).sort((a, b) => a.name.localeCompare(b.name));
  };
  const Drilldown = (panelKey) => {
    const rows = drilldownRows(panelKey);
    if (!rows.length) return null;
    const colLabels = rows[0].cols.map(c => c[0]);
    return div({ key: 'dd', style: { marginTop: 6, borderTop: '1px solid var(--bdr)', paddingTop: 4, overflowX: 'auto' } },
      h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '10px' } },
        h('thead', null, h('tr', null,
          h('th', { style: { textAlign: 'left', padding: '2px 6px', color: 'var(--text3)', fontSize: '8.5px', textTransform: 'uppercase' } }, 'Store'),
          ...colLabels.map((l, i) => h('th', { key: i, style: { textAlign: 'right', padding: '2px 6px', color: 'var(--text3)', fontSize: '8.5px', textTransform: 'uppercase' } }, l)))),
        h('tbody', null, rows.map((r, i) => h('tr', { key: i, style: { borderTop: '.5px solid var(--bdr)' } },
          h('td', { style: { padding: '2px 6px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, r.name),
          ...r.cols.map((c, j) => h('td', { key: j, style: { padding: '2px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, c[1])))))));
  };
  const Section = (title, icon, panelKey, ...kids) => {
    const canDrill = panelKey && locs.length > 1;
    const isOpen = canDrill && expanded.has(panelKey);
    return div({ style: { background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8, padding: '10px 12px' } },
      div({ style: { fontSize: '11px', fontWeight: 800, color: 'var(--text)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6, cursor: canDrill ? 'pointer' : 'default' },
        onClick: canDrill ? () => toggleExpand(panelKey) : undefined, title: canDrill ? (isOpen ? 'Hide per-store breakdown' : 'Show per-store breakdown') : undefined },
        (icon ? icon + ' ' : '') + title, canDrill ? span({ style: { marginLeft: 'auto', fontSize: '9px', color: 'var(--text3)', textTransform: 'none', fontWeight: 400 } }, isOpen ? '▾ per-store' : '▸ per-store') : null),
      ...kids, isOpen ? Drilldown(panelKey) : null);
  };

  const d = data;
  // Dispatch #160 (panel-contract adoption pass) — RoutePanelShell (route:true in
  // panel-registry.js, "would I ever want to send someone a link to this district's rollup?" —
  // yes) replaces the hand-rolled fixed/inset:0/rgba(0,0,0 backdrop+card+close-button this used
  // to roll itself (the exact anti-pattern src/__tests__/ratchet-modal-backdrop-bypass.test.js
  // guards against). AI Analyze + Print stay in the header via headerExtra (rollup view only —
  // Leadership Cascade's own toolbar, cascade select/Save/Reports menu, lives in its embedded
  // body per one-pager.js's LeadershipCascadeBody); the period/scope/panel-toggle rows become
  // ordinary page content below it, same as every other routed panel.
  // locSelectorStores is already the [{loc}] shape LeadershipCascadeBody's own `stores` prop
  // expects (see its allLocs derivation in one-pager.js) — no second store list to build.
  const viewPill = (v, label, icon) => btn({
    key: v, onClick: () => setView(v), title: label,
    style: { padding: '3px 9px', fontSize: '10px', fontWeight: 700, borderRadius: 999, cursor: 'pointer',
      border: '.5px solid ' + (view === v ? 'var(--amber)' : 'var(--bdr)'),
      background: view === v ? 'var(--adim)' : 'transparent', color: view === v ? 'var(--amber)' : 'var(--text3)' },
  }, icon + ' ' + label);
  return h(RoutePanelShell, {
    title: view === 'leadership' ? 'Leadership One-Pager' : 'Above-Store One-Pager',
    icon: view === 'leadership' ? '📋' : '📄',
    subtitle: div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
      span(null, view === 'leadership'
        ? 'Weekly cascade — Owner → DO → Supervisor → GM'
        : scopeLabel + ' · ' + range.label + ' (' + range.s + ' → ' + range.e + ')'),
      view !== 'leadership' && h(InfoIcon, { articleKey: 'above_store_guide' })),
    onBack: onClose,
    headerExtra: div({ style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
      // Dispatch #190's scope selector — Rollup (Above-Store, read-only quantified rollup) vs.
      // Leadership Cascade (the harvested weekly accountability loop). See the `view` state
      // comment above for why this is a separate axis from location scope.
      div({ style: { display: 'flex', gap: 2, border: '.5px solid var(--bdr)', borderRadius: 999, padding: 2 } },
        viewPill('rollup', 'Rollup', '📄'), viewPill('leadership', 'Leadership', '📋')),
      view === 'rollup' ? btn({ className: 'btn btn-sm', disabled: aiBusy, style: { fontSize: '9px', background: 'rgba(129,140,248,.1)', borderColor: 'rgba(129,140,248,.35)', color: '#a5b4fc' }, onClick: runAI }, aiBusy ? '🧠 …' : '🧠 Analyze') : null,
      view === 'rollup' ? btn({ className: 'btn btn-sm', style: { fontSize: '9px' }, onClick: printOnePager, title: 'Print this rollup' }, '🖨') : null),
  },
    view === 'leadership' ? h(LeadershipCascadeBody, { ds, stores: locSelectorStores, settings }) : h(React.Fragment, null,
    // period control (period-anchored presets + custom — dispatch #158's own choice, inherited
    // unchanged here per this dispatch's item 2: mtd/lastweek/lastmonth are period-anchored, the
    // same class memory/panel-contract.md's own table carves out for report-subscriptions.js).
    div({ style: { padding: '10px 16px', borderBottom: '.5px solid var(--bdr)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: 'var(--surf)' } },
      div({ style: { display: 'flex', gap: 2, border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', overflow: 'hidden' } },
        ...[['mtd', 'MTD'], ['lastweek', 'Last wk'], ['lastmonth', 'Last mo'], ['custom', 'Custom']].map(([v, l]) => btn({ key: v, onClick: () => setPeriod(v), style: { padding: '3px 8px', border: 'none', fontSize: '9px', cursor: 'pointer', background: period === v ? 'var(--amber)' : 'transparent', color: period === v ? '#000' : 'var(--text3)' } }, l))),
      period === 'custom' ? div({ style: { display: 'flex', gap: 4, alignItems: 'center' } },
        h('input', { type: 'date', value: customRange.s, max: customRange.e, onChange: e => e.target.value && setCustomRange(r => ({ ...r, s: e.target.value })),
          style: { fontSize: '9px', padding: '3px 5px', background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)' } }),
        span({ style: { fontSize: '9px', color: 'var(--text3)' } }, '→'),
        h('input', { type: 'date', value: customRange.e, min: customRange.s, onChange: e => e.target.value && setCustomRange(r => ({ ...r, e: e.target.value })),
          style: { fontSize: '9px', padding: '3px 5px', background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)' } })) : null),
    // scope — LocationSelector (dispatch #160 item 3) replaces the hand-rolled All/OK/FL toggle
    // + patch <select> + store <select>; scope stays the plain string this component's own
    // locs/scopeLabel logic already reads, translated at the UI boundary only (scopeToSelectorValue
    // / selectorValueToScope above). Deliberately PILLS, not variant:'dropdown' -- dispatch #160's
    // own test (dispatch-160-panel-contract.test.js) pins "button hierarchy... instead of the old
    // dropdowns" as this panel's standing contract (the panel used to have exactly the clunky
    // multi-<select> UI the 2026-11-02 dropdown rollout elsewhere replaces pills WITH, so
    // reintroducing a dropdown here specifically would undo that fix, not extend it). Tried once
    // during that rollout and reverted after the live test caught it -- do not re-attempt without
    // revisiting dispatch #160's own reasoning first.
    div({ style: { padding: '8px 16px', borderBottom: '.5px solid var(--bdr)', background: 'var(--surf2)' } },
      h(LocationSelector, {
        stores: locSelectorStores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
        value: scopeToSelectorValue(scope), onChange: v => setScope(selectorValueToScope(v)),
        collapsed: true,   // 2027-01-01 owner: one button everywhere. Inside it is still the same button hierarchy #160 asked for.
      })),
    // panel toggles ("build your own" — Notes 49)
    div({ style: { padding: '6px 16px', borderBottom: '.5px solid var(--bdr)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', background: 'var(--surf)' } },
      span({ style: { fontSize: '9px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', fontWeight: 700 } }, 'Panels'),
      ...ONEPAGER_PANELS.map(p => btn({ key: p.key, onClick: () => togglePanel(p.key),
        title: showP(p.key) ? 'Hide ' + p.label : 'Show ' + p.label,
        style: { padding: '2px 8px', fontSize: '9px', borderRadius: 999, cursor: 'pointer', border: '.5px solid ' + (showP(p.key) ? 'var(--amber)' : 'var(--bdr)'),
          background: showP(p.key) ? 'var(--adim)' : 'transparent', color: showP(p.key) ? 'var(--amber)' : 'var(--text3)', fontWeight: showP(p.key) ? 700 : 400 } },
        (showP(p.key) ? '✓ ' : '') + p.label)),
      panels.size < ALL_PANEL_KEYS.length ? btn({ onClick: () => setPanels(new Set(ALL_PANEL_KEYS)), style: { padding: '2px 8px', fontSize: '9px', borderRadius: 999, cursor: 'pointer', border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)' } }, 'All') : null),
    // body
    d.err ? div({ style: { padding: 30, color: '#fca5a5', fontSize: '12px' } }, 'Could not build rollup: ' + d.err)
    : div({ style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 12 } },
        // AI narrative
        (ai || aiBusy || aiErr) ? div({ style: { border: '.5px solid rgba(129,140,248,.35)', background: 'rgba(129,140,248,.06)', borderRadius: 8, padding: '10px 12px' } },
          div({ style: { fontSize: '10px', fontWeight: 800, color: '#a5b4fc', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 4 } }, '🧠 Analysis'),
          aiErr ? div({ style: { fontSize: '11px', color: '#fca5a5' } }, aiErr)
          : div({ style: { fontSize: '11.5px', color: 'var(--text2)', lineHeight: 1.5, whiteSpace: 'pre-wrap' } }, ai || 'Thinking…'),
          ai && !aiBusy && div({ style: { fontSize: '9px', color: 'var(--text3)', marginTop: 8, lineHeight: 1.5 } },
            'Assembled from this scope’s real rollup above, with AI writing the read — AI can make mistakes, so verify it for accuracy before acting on it.')) : null,
        div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(min(400px,100%),1fr))', gap: 12 } },
        // Sales / GC
        showP('sales') && Section('Sales / GC', '💵', 'sales',
          Row('Product Sales', d.byKey.sales?.actual, null, '$'),
          div({ key: 'svly', style: { display: 'flex', padding: '4px 0', borderTop: '1px solid var(--bdr)', fontSize: '11px' }, title: 'Same day-of-week, 364 days back (52 weeks) — not the same calendar date' }, span({ style: { flex: 1, color: 'var(--text2)' } }, 'Sales vs LY (Trading Day)'), span({ style: { fontWeight: 700, color: (d.salesVsLY?.pct || 0) >= 0 ? '#4ade80' : 'var(--crit)' } }, pct(d.salesVsLY?.pct))),
          div({ key: 'gcly', style: { display: 'flex', padding: '4px 0', borderTop: '1px solid var(--bdr)', fontSize: '11px' }, title: 'Same day-of-week, 364 days back (52 weeks) — not the same calendar date' }, span({ style: { flex: 1, color: 'var(--text2)' } }, 'Guest Counts vs LY (Trading Day)'), span({ style: { fontWeight: 700, color: (d.rv.gcVsLY || 0) >= 0 ? '#4ade80' : 'var(--crit)' } }, pct(d.rv.gcVsLY))),
          d.rv.digitalAppPct != null ? Row('Digital App % of Sales', d.rv.digitalAppPct, d.rv.digitalAppPctTarget, '%', false) : null,
          d.projSales ? div({ key: 'pace', style: { display: 'flex', padding: '4px 0', borderTop: '1px solid var(--bdr)', fontSize: '11px' } }, span({ style: { flex: 1, color: 'var(--text2)' } }, 'Pace to LifeLenz forecast'), span({ style: { fontWeight: 700, color: (d.pace || 0) >= 1 ? '#4ade80' : '#f5bc00' } }, d.pace ? (d.pace * 100).toFixed(2) + '%' : '—')) : null,
          lyWindowEvents.length ? div({ key: 'lyev', title: 'LY window: ' + lyWindow.s + ' → ' + lyWindow.e, style: { fontSize: '9px', color: '#f5bc00', padding: '3px 0 0 2px', lineHeight: 1.4 } }, '⚠ LY window included: ' + lyEventCaveat()) : null),
        // FOB
        showP('fob') && Section('FOB / Food Cost', '🥗', 'fob',
          Row('FOB %', d.byKey.fobPct?.actual, d.byKey.fobPct?.target, '%', true, null, 'fob_pct'),
          // vs LY (dollar-weighted, same method) — lower than last year = better (green).
          // Calendar, not Trading Day: qsr_fob's own ly_* columns come from QSRSoft's
          // compType='calendar' comparison (same calendar dates last year), unlike the
          // Sales/GC trading-day (-364) comparisons above.
          d.lyFobPct != null ? div({ key: 'fobly', style: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 0', borderTop: '1px solid var(--bdr)', fontSize: '11px' }, title: 'QSRSoft’s own same-calendar-dates comparison — not the Trading Day (364-day) shift used for Sales/GC' },
            span({ style: { flex: 1, color: 'var(--text2)' } }, 'vs LY (Calendar)'),
            span({ style: { fontSize: '10px', color: 'var(--text3)' } }, 'LY ' + fmtV(d.lyFobPct, '%')),
            span({ style: { fontWeight: 700, color: d.fobVsLyPp == null ? 'var(--text3)' : (d.fobVsLyPp <= 0 ? '#4ade80' : 'var(--crit)'), minWidth: 60, textAlign: 'right' } },
              d.fobVsLyPp == null ? '—' : (d.fobVsLyPp <= 0 ? '' : '+') + (d.fobVsLyPp * 100).toFixed(2) + 'pp')) : null,
          (d.lyFobPct != null && lyWindowEvents.length) ? div({ key: 'fobev', title: 'LY window: ' + lyWindow.s + ' → ' + lyWindow.e, style: { fontSize: '9px', color: '#f5bc00', padding: '3px 0 0 2px', lineHeight: 1.4 } }, '⚠ LY window included: ' + lyEventCaveat()) : null,
          div({ key: 'fobd', style: { fontSize: '9px', color: 'var(--text3)', paddingTop: 3 } }, 'Σ$ ' + fmtV(d.fob$, '$') + ' ÷ Σ prod-sales ' + fmtV(d.fobProd, '$') + ' (dollar-weighted)'),
          // EOM count completion (Food+Condiment) for the window's month.
          (countSummary && countSummary.n) ? h(React.Fragment, { key: 'cc' },
            div({ style: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 0', borderTop: '1px solid var(--bdr)', fontSize: '11px' } },
              span({ style: { flex: 1, color: 'var(--text2)' } }, 'Count complete (Food+Cond)'),
              span({ style: { fontSize: '9px', color: 'var(--text3)' } }, 'avg ' + fmtV(countSummary.avgPct, '%')),
              span({ style: { fontWeight: 700, color: countSummary.nDone === countSummary.n ? '#4ade80' : '#f5bc00', minWidth: 60, textAlign: 'right' } }, countSummary.nDone + '/' + countSummary.n)),
            countSummary.behind.length ? div({ style: { fontSize: '9px', color: 'var(--text3)', padding: '0 0 3px 2px', lineHeight: 1.4 } },
              span(null, '↳ behind: '),
              ...countSummary.behind.map((b, i) => span({ key: i, style: { color: '#f5bc00' } }, (i ? ' · ' : '') + (sName(b.loc) || b.loc) + ' ' + fmtV(b.pct, '%')))) : null)
          : (eomCount === null ? div({ key: 'ccl', style: { fontSize: '9px', color: 'var(--text3)', paddingTop: 3 } }, 'Count status loading…') : null)),
        // Scheduling / VLH (LifeLenz) — schedule-quality metrics distinct from actual labor.
        // Reconciled to the Scheduling panel via computeScheduleRollup (ratios of aggregates).
        showP('schedule') && (d.sched ? Section('Scheduling', '🗓', 'schedule',
          // Scheduled Labor % (Total) — highlighted at TOP (Notes 53): LifeLenz's own
          // "Labor % Sales" band figure, dollar-weighted scheduled labor cost ÷ forecasted
          // sales. Distinct basis from Fixed/Floor/VLH below (those are shares of total
          // SCHEDULED HOURS, not of sales) — kept visually separate so the two never blur.
          d.sched.laborPctTotal != null ? div({ key: 'lpt', title: 'Scheduled labor cost ÷ forecasted sales for the period (LifeLenz’s own "Labor % Sales")', style: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '6px 8px', marginBottom: 4, borderRadius: 6, background: 'rgba(245,188,0,.10)', border: '.5px solid rgba(245,188,0,.35)' } },
            span({ style: { flex: 1, fontSize: '11px', fontWeight: 700, color: 'var(--text)' } }, 'Scheduled Labor % (Total)'),
            span({ style: { fontSize: '13px', fontWeight: 800, color: '#f5bc00', fontVariantNumeric: 'tabular-nums' } }, fmtV(d.sched.laborPctTotal, '%'))) : null,
          // Scheduled vs Forecast hours + the gap (at/under forecast = green, over = red).
          div({ key: 'sh', style: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 0', borderTop: '1px solid var(--bdr)' } },
            span({ style: { flex: 1, fontSize: '11px', color: 'var(--text2)' } }, 'Scheduled vs Forecast hrs'),
            span({ style: { fontSize: '10px', color: 'var(--text3)' } }, fmtHrs(d.sched.schedHrs) + ' / ' + fmtHrs(d.sched.fcstHrs)),
            span({ style: { fontSize: '12px', fontWeight: 700, color: d.sched.hrsDiff == null ? 'var(--text3)' : (d.sched.hrsDiff <= 0 ? '#4ade80' : 'var(--crit)'), fontVariantNumeric: 'tabular-nums', minWidth: 56, textAlign: 'right' } }, (d.sched.hrsDiff >= 0 ? '+' : '') + fmtHrs(d.sched.hrsDiff))),
          Row('Schd TPMH', d.sched.tpmh, null, 'n'),
          // Fixed/Floor/VLH are all shares of TOTAL SCHEDULED HOURS, not of sales — labeled
          // explicitly (Notes 53: "distinguished clearly... make up xx.xx% of total scheduled
          // hours") so they're never read as a sales-basis %, matching Scheduled Labor % above.
          bandRow('Fixed Hrs (% of Scheduled)', d.sched.fixedPct, d.sched.segMin, d.sched.segMax,
            'Fixed hours make up this share of TOTAL SCHEDULED HOURS — not a % of sales'),
          bandRow('Floor Hrs (% of Scheduled)', d.sched.floorPct, d.sched.segMin, d.sched.segMax,
            'Floor hours make up this share of TOTAL SCHEDULED HOURS — not a % of sales'),
          d.sched.vlhPct != null ? div({ key: 'vlh', title: 'Variable Labor Hours — the remainder of scheduled hours after Fixed + Floor, as a share of TOTAL SCHEDULED HOURS', style: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 0', borderTop: '1px solid var(--bdr)' } },
            span({ style: { flex: 1, fontSize: '11px', color: 'var(--text2)' } }, 'VLH (Variable, % of Scheduled)'),
            span({ style: { fontSize: '10px', color: 'var(--text3)' } }, fmtHrs(d.sched.vlhHrs)),
            span({ style: { fontSize: '12px', fontWeight: 700, color: 'var(--text)', fontVariantNumeric: 'tabular-nums', minWidth: 60, textAlign: 'right' } }, fmtV(d.sched.vlhPct, '%'))) : null,
          div({ key: 'cmb', title: 'Fixed + Floor combined, as a share of TOTAL SCHEDULED HOURS', style: { display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 0', borderTop: '1px solid var(--bdr)' } },
            span({ style: { flex: 1, fontSize: '11px', color: 'var(--text2)' } }, 'Combined (Fixed+Floor, % of Scheduled)'),
            span({ style: { fontSize: '12px', fontWeight: 700, color: d.sched.combinedPct == null ? 'var(--text3)' : (d.sched.combinedPct <= d.sched.combinedMax ? '#4ade80' : 'var(--crit)'), fontVariantNumeric: 'tabular-nums', minWidth: 60, textAlign: 'right' } }, fmtV(d.sched.combinedPct, '%')),
            span({ style: { fontSize: '9px', color: 'var(--text3)', minWidth: 54, textAlign: 'right' } }, 'cap ' + fmtV(d.sched.combinedMax, '%')))
        ) : Section('Scheduling', '🗓', null,
          div({ style: { fontSize: '10px', color: 'var(--text3)', padding: '4px 0' } }, 'No LifeLenz schedule rows for this scope in the selected period.'))),
        // Labor
        showP('labor') && Section('Labor', '👥', 'labor',
          Row('Labor %', d.byKey.laborPct?.actual, d.byKey.laborPct?.target, '%', true),
          Row('TPPH', d.byKey.tpph?.actual, d.byKey.tpph?.target, 'n', false)),
        // Service / Speed
        showP('service') && Section('Service', '🚗', 'service',
          Row('OEPE', d.byKey.oepe?.actual, d.byKey.oepe?.target, 's', true, null, 'oepe'),
          Row('R2P', d.byKey.r2p?.actual, d.byKey.r2p?.target, 's', true, null, 'r2p'),
          Row('KVS Time / GC', d.rv.kvsPerGc, d.rv.kvsTimeTarget, 's', true)),
        // Controls
        showP('controls') && Section('Controls', '🎛', 'controls',
          Row('Cash Over/Short %', d.controls.cashOS, null, '%'),
          Row('T-Reds After %', d.controls.tRedA, null, '%'),
          Row('Discount %', d.controls.disc, null, '%'),
          controlsOutlierCard()),
        // Voice
        showP('voice') && Section('Guest Voice', '💬', 'voice',
          Row('OSAT 5★', d.rv.osat, d.rv.osatTarget, '%', false),
          Row('OSAT B2B (1★)', d.rv.osatB2B, d.rv.osatB2BTarget, '%', true),
          d.rv.smgMonth ? div({ key: 'sm', style: { fontSize: '9px', color: 'var(--text3)', paddingTop: 3 } }, 'SMG month ' + d.rv.smgMonth + ' · n-weighted') : null),
        // Upcoming impacts -- now its own toggle, like every other section (owner-requested,
        // 2026-10-13; panelKey:null before, so it was always on with no way to hide it).
        showP('events') && Section('Upcoming Impacts (21 days)', '📅', null,
          upcoming.length === 0 ? div({ style: { fontSize: '10px', color: 'var(--text3)', padding: '4px 0' } }, 'No tagged events in the next 3 weeks for this scope.')
          : div({ style: { display: 'flex', flexDirection: 'column', gap: 2 } },
            ...upcoming.map((e, i) => { const et = EVENT_TYPES[e.type] || EVENT_TYPES.other; const lbl = e.label || et.label;
              // A multi-day entry (groupEventRanges already collapsed it) shows its FULL period
              // ("11/24 – 11/27") plus a day-count badge, instead of just its first day.
              const isRange = e.dkEnd && e.dkEnd !== e.dk;
              const dateLabel = isRange ? e.dk.slice(5) + ' – ' + e.dkEnd.slice(5) : e.dk.slice(5);
              return div({ key: i, style: { display: 'flex', gap: 6, fontSize: '10px', alignItems: 'flex-start', borderTop: i ? '1px solid var(--bdr)' : 'none', padding: '2px 0' } },
                span({ style: { color: 'var(--text3)', minWidth: isRange ? 72 : 42, paddingTop: 1, whiteSpace: 'nowrap' } }, dateLabel),
                span({ style: { paddingTop: 1 } }, e.icon || et.icon),
                // Notes 53: long labels used to get ellipsis-truncated with no way to read the
                // rest. Now wraps to additional lines AND carries the full text as a hover title.
                span({ title: lbl, style: { color: 'var(--text2)', flex: 1, whiteSpace: 'normal', overflowWrap: 'break-word', lineHeight: 1.35 } }, lbl),
                e.totalDays > 1 ? span({ style: { fontSize: '8.5px', color: 'var(--text3)', background: 'var(--surf3)', borderRadius: 999, padding: '1px 6px', whiteSpace: 'nowrap' } }, e.totalDays + 'd') : null); }))),
        (d.perStore && d.perStore.length) ? h('div', { key: 'ps', style: { gridColumn: '1/-1', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8, padding: '10px 12px', overflowX: 'auto' } }, [
          h('div', { key: 't', style: { fontSize: '11px', fontWeight: 800, color: 'var(--text)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 6 } }, '🏬 Per-store · worst sales vs LY first'),
          h('table', { key: 'tbl', style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '11px' } }, [
            h('thead', { key: 'h' }, h('tr', null, ['Store', 'Sales', 'vs LY (TD)', 'FOB %', 'Labor %', 'OEPE'].map((t, i) => h('th', { key: i, title: t === 'vs LY (TD)' ? 'Trading Day — same day-of-week, 364 days back' : undefined, style: { textAlign: i === 0 ? 'left' : 'right', fontSize: '8.5px', textTransform: 'uppercase', color: 'var(--text3)', padding: '3px 6px', borderBottom: '1px solid var(--bdr2)' } }, t)))),
            h('tbody', { key: 'b' }, d.perStore.map((r, i) => h('tr', { key: i, style: { borderBottom: '1px solid var(--bdr)' } }, [
              h('td', { key: 'a', style: { padding: '3px 6px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, sName(r.loc) || r.loc),
              h('td', { key: 's', style: { padding: '3px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fmtV(r.netSales, '$')),
              h('td', { key: 'v', style: { padding: '3px 6px', textAlign: 'right', fontWeight: 700, color: (r.salesVsLYPct || 0) >= 0 ? '#4ade80' : 'var(--crit)' } }, r.salesVsLYPct == null ? '—' : (r.salesVsLYPct >= 0 ? '+' : '') + r.salesVsLYPct.toFixed(2) + '%'),
              h('td', { key: 'f', style: { padding: '3px 6px', textAlign: 'right', color: badge(r.fobPct, r.fobTarget, true) } }, fmtV(r.fobPct, '%')),
              h('td', { key: 'l', style: { padding: '3px 6px', textAlign: 'right', color: badge(r.laborPct, r.laborTarget, true) } }, fmtV(r.laborPct, '%')),
              h('td', { key: 'o', style: { padding: '3px 6px', textAlign: 'right' } }, fmtV(r.oepe, 's')),
            ])))
          ])
        ]) : null)),
    // footer
    div({ style: { padding: '8px 16px', borderTop: '.5px solid var(--bdr)', background: 'var(--surf2)', fontSize: '9px', color: 'var(--text3)' } },
      'Rollup + AI narrative + Scheduling/VLH. Click a section header for its per-store breakdown. Green = at/better than target (Fixed/Floor: in 10–15% band), red = worse.')));
}
