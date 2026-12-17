// @ts-nocheck
import * as React from 'react';
import { Chart } from 'chart.js/auto';
import { loadDtHistory } from '../lib/supabase.js';
import { STORE_NAMES, sName, getStoreOrg, DEF_SETTINGS, supervisorGroups, DEFAULT_TARGETS, INV_ORG_COORDS, activeStoreLocs, lazyRoster } from '../constants.js';
import { DateRangeControl, DATE_RANGE_PRESETS, resolveDatePreset, LocationSelector, useCustomLocationGroups } from '../components/PanelControls.js';
// Dispatch #128 Part 1 -- the DT number below used to sum raw dt_untilserve/dt_trans_cnt
// directly, which is NOT the reconciled OEPE-without-park formula (#183/#185, r=0.9958 against a
// real QSRSoft Service report) that tOepe (the per-store target used in Part 2) was calibrated
// against. oepeSeconds is the one shared, already-reconciled definition -- reused here, not
// re-derived, matching graded-visits.js and supabase.js's loadQsrActSummary.
import { oepeSeconds } from '../utils/oepe.js';
import { printHtml } from '../utils/print-html.js';
// withAlpha (not string-concat) for any NEW alpha-tinted color -- R4 ratchet
// (src/__tests__/ratchet-color-alpha-concat.test.js) caps color+hex-suffix concatenation sites in
// src/ and requires new alpha tints go through this helper instead (safe for both hex-literal and
// var() colors; a raw `+'66'` silently drops on a var() color per #351/#368).
import { withAlpha } from './patch-heatmap.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { InfoIcon } from '../engine/forecast.js';
import { canSeePipelineDetail } from '../engine/permissions.js';
import { DAYPART_SLOTS } from '../engine/labor-standard.js';
import { oepeTarget } from '../engine/oepe-windows.js';

// Dispatch #136 Part 1 -- ExportDropdown lives in store-dash.js, a 145 KB module (+ chart.js/
// auto, which this panel already pulls in directly) that this session's established pattern
// (record-day.js, dispatch #130) keeps out of the immediately-loaded panel code via React.lazy:
// the actual import() only fires on first render of the Export control, which only happens once
// this already-lazyPanel()'d panel is open AND has data to export.
const LazyExportDropdown = React.lazy(() =>
  import('./store-dash.js').then(m => ({ default: m.ExportDropdown }))
);

// Local HTML-escaper for the print report only -- same tiny pattern every print/export builder
// in this codebase repeats locally (record-day.js, analytics.js, eom-dashboard.js, etc.) rather
// than a shared import, since it's a two-line function, not a module.
function esc(s) { return String(s==null?'':s).replace(/[&<>]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])); }

const h = React.createElement;
const div  = (p,...c) => h('div',  p, ...c);
const span = (p,...c) => h('span', p, ...c);
const btn  = (p,...c) => h('button', p, ...c);

const DT_GREEN = 200; // seconds — fallback band when no per-store target exists (Beverage today)
const DT_AMB   = 240; // seconds — fallback band's caution threshold (DT_GREEN + 40s buffer)

const fmtDT = (s) => s == null || isNaN(s) ? '—' : Math.round(s) + 's';

// Dispatch #128 Part 2 -- green/amber thresholds now take an explicit (green, amber) pair instead
// of the flat module constants, so callers can pass a per-store, per-station target. Default
// params keep every pre-existing flat-threshold call site byte-identical.
// green === null means "no target exists for this view": the value is shown ungraded (neutral), never colored.
const dtColor = (s, green = DT_GREEN, amber = DT_AMB) =>
  s == null ? 'var(--text3)' : green === null ? 'var(--text)' : s < green ? '#10b981' : s < amber ? '#f59e0b' : '#ef4444';

const dtBg = (s, green = DT_GREEN, amber = DT_AMB) =>
  s == null || green === null ? 'transparent' : s < green ? 'rgba(16,185,129,.08)' : s < amber ? 'rgba(245,158,11,.08)' : 'rgba(239,68,68,.08)';

// Dispatch #128 -- station → per-store target field, confirmed via src/lib/supabase.js's own
// derivation comments (not guessed): DT→tOepe (location-intel.js's existing oepeTgt=t.tOepe||240
// precedent), Front Counter→tR2p ("R2P (Receipt to Print, sec) = (fc_untilserve −
// fc_untilclosedrawer) ÷ fc_trans_cnt"), Kitchen/MFY→tKvst ("KVS Time per GC (seconds) = total MFY
// serve time ÷ total MFY transaction count"). Beverage has no per-store target (owner-confirmed) →
// null. tKvsu (KVS *utilization*, a 0-1 fraction) is deliberately NOT used anywhere here — a
// different metric class, not a seconds-based speed threshold.
// Card req-1797474900009: Front Counter until-serve is NOT receipt-to-print, so it is never graded against tR2p.
// It has no target of its own, so it is shown ungraded (UNGRADED_STATIONS), not against a borrowed band.
// DT is graded against the TOTAL-DAY OEPE target (see dtTargetFor); no hourly OEPE target exists, so hour rows are
// never colored.
const TARGET_FIELD = { dt: 'tOepe', fc: null, kitchen: 'tKvst', bev: null };
const UNGRADED_STATIONS = { fc: true };
const NO_BANDS = { green: null, amber: null, hasTarget: false, ungraded: true };
const bandText = (b) => (b.green == null ? 'not graded' : Math.round(b.green) + 's / ' + Math.round(b.amber) + 's' + (b.hasTarget ? '' : ' (default)'));

// Date the targets are read for: the END of the range on screen (same convention as targetPeriodForRange).
// Set once per render by the panel; module-level so the many band helpers below stay one-liners.
let _tgtCtx = { ds: null, ymd: null };
function dtTargetFor(loc) {
  const legacy = DEFAULT_TARGETS[loc]?.tOepe;
  if (!_tgtCtx.ymd) return legacy != null ? legacy : null;
  const r = oepeTarget({ ds: _tgtCtx.ds, loc, ymd: _tgtCtx.ymd, window: 'day', legacy });
  return r.graded ? r.value : null;
}
const STATION_SHORT = { dt: 'DT', fc: 'FC', kitchen: 'Kitchen', bev: 'Bev' };

// Per-store, per-station green/amber bands. Green < target, amber < target+40 (reusing the
// existing 40s amber buffer, just relocated per-store per-station), red >= target+40. Falls back
// to the flat DT_GREEN/DT_AMB bands (same 40s relationship) when the station has no target field
// (Beverage) or this store is missing that field in DEFAULT_TARGETS — hasTarget:false marks that
// fallback so callers can render it as a visually distinct "not a calibrated target" state.
function stationBands(stationKey, loc) {
  if (UNGRADED_STATIONS[stationKey]) return NO_BANDS;
  const field = TARGET_FIELD[stationKey];
  const t = stationKey === 'dt' ? dtTargetFor(loc) : (field ? DEFAULT_TARGETS[loc]?.[field] : null);
  const green = t != null ? t : DT_GREEN;
  return { green, amber: green + 40, hasTarget: t != null };
}

// Scope-level bands for aggregates that span multiple stores (the district "by station" summary,
// the "By Hour" breakdown) — no single store's target applies, so this averages the target field
// across the stores actually in scope. Falls back to the flat bands when the station has no
// target field or none of the in-scope stores carry one.
function scopeBands(stationKey, locs) {
  if (UNGRADED_STATIONS[stationKey]) return NO_BANDS;
  const field = TARGET_FIELD[stationKey];
  const vals = stationKey === 'dt' ? locs.map(l => dtTargetFor(l)).filter(v => v != null)
    : (field ? locs.map(l => DEFAULT_TARGETS[l]?.[field]).filter(v => v != null) : []);
  if (!vals.length) return { green: DT_GREEN, amber: DT_AMB, hasTarget: false };
  const green = vals.reduce((a, b) => a + b, 0) / vals.length;
  return { green, amber: green + 40, hasTarget: true };
}

// Dispatch #128 Part 3 -- one field mapping shared by stationData, hourData/daypartData, and
// DtTrendChart, so "which raw columns feed which station" is defined exactly once. DT additionally
// carries store/held (dt_untilstore/dt_heldtime) — the two extra components oepeSeconds needs;
// the other three stations keep their existing untilserve/trans_cnt-only sourcing (dispatch's own
// instruction: "reuse that field mapping, don't re-derive it" — FC/Kitchen's own R2P/KVS-time
// formulas are a different, out-of-scope fix).
const STATION_FIELDS = [
  { key:'dt',      label:'Drive-Thru',    icon:'🚗', us:['dt_untilserve'], store:['dt_untilstore'], held:['dt_heldtime'], cnt:['dt_trans_cnt'] },
  { key:'fc',      label:'Front Counter', icon:'🧾', us:['fc_untilserve'], cnt:['fc_trans_cnt'] },
  // Panel Readiness triage Batch 1 (2026-12-13, owner note: real icons for Lane/Front
  // Counter/KVS/Beverage) -- was 🍔 (generic food), which reads as "menu item" rather than
  // "kitchen video/make-line system" the way DT's 🚗/Front Counter's 🧾/Beverage's 🥤 already
  // read as their own station. 🖥️ matches KVS (Kitchen Video Screen) by name; label text
  // itself ("Kitchen (MFY)") is unchanged -- icon only, per this item's own cosmetic scope.
  { key:'kitchen', label:'Kitchen (MFY)', icon:'🖥️', us:['mfy1_untilserve','mfy2_untilserve'], cnt:['mfy1_trans_cnt','mfy2_trans_cnt'] },
  { key:'bev',     label:'Beverage',      icon:'🥤', us:['bev_untilserve'], cnt:['bev_trans_cnt'] },
];

// Turn summed components into a seconds value for one station. DT uses the shared, reconciled
// oepeSeconds() (Part 1's fix); the other stations keep the pre-existing raw Σus/Σcnt/1000 ratio
// (their own R2P/KVS-time formula corrections are out of this dispatch's scope).
//
// Dispatch 2026-12-10 (loadDtHistory 3-tier fallback) -- a bucket whose rows are ALL from the
// LifeLenz DAR / dar_rows-manual fallback tiers (QSRSoft's own DAR pull schedule-paused since
// 2026-11-16) has zero raw station legs to sum (sums.cnt stays 0 -- those tiers never carry
// dt_trans_cnt/fc_trans_cnt/etc. at all, see lib/supabase.js's lifelenzDarToDailyActivityShape/
// darRowsToDailyActivityShape). Falls back to sums.pcW/pcWt -- a transaction-weighted average of
// whichever already-finished per-hour seconds figure that fallback tier DOES carry for this
// station (accumulateStation below) -- same methodology signals.js's aggregateByStore already
// uses for the identical gap. A bucket mixing real QSRSoft rows with fallback rows still prefers
// the real components (sums.cnt > 0 short-circuits before pcW/pcWt is ever consulted).
function stationAvgSec(stationKey, sums) {
  if (sums.cnt > 0) {
    if (stationKey === 'dt') {
      return oepeSeconds({ dt_untilserve: sums.us, dt_untilstore: sums.store, dt_heldtime: sums.held, dt_trans_cnt: sums.cnt });
    }
    return sums.us / sums.cnt / 1000;
  }
  return sums.pcWt > 0 ? sums.pcW / sums.pcWt : null;
}

// Which already-finished per-hour seconds field (if any) a fallback-tier row carries for a given
// station. LifeLenz DAR (_src:'lifelenz') covers DT/FC/Kitchen (_llOepeSec/_llR2pSec/_llKvsSec);
// the coarser dar_rows manual upload (_src:'manual') covers only DT/FC (_mdOepeSec/_mdR2pSec) --
// it has no Kitchen/MFY figure at all (Avg CTP is a DT-cycle number, not Kitchen). Beverage has
// no equivalent in either fallback tier. Real QSRSoft rows (no `_src`) never match either branch,
// which is correct -- their seconds come from the raw-component sum above, not this path.
function fallbackSecFor(stationKey, r) {
  if (r._src === 'lifelenz') {
    return stationKey === 'dt' ? r._llOepeSec : stationKey === 'fc' ? r._llR2pSec : stationKey === 'kitchen' ? r._llKvsSec : null;
  }
  if (r._src === 'manual') {
    return stationKey === 'dt' ? r._mdOepeSec : stationKey === 'fc' ? r._mdR2pSec : null;
  }
  return null;
}

// Shared accumulator for one station's raw components PLUS (new) the fallback-tier
// transaction-weighted seconds -- used by weeklySeriesFor, storeData, stationData, and hourData
// below so the four aggregations can't drift from each other on how a fallback row is folded in.
function accumulateStation(cell, r, fields, stationKey) {
  for (const k of fields.us)  cell.us  += r[k] || 0;
  for (const k of fields.cnt) cell.cnt += r[k] || 0;
  for (const k of (fields.store || [])) cell.store += r[k] || 0;
  for (const k of (fields.held  || [])) cell.held  += r[k] || 0;
  const pc = fallbackSecFor(stationKey, r);
  if (pc != null) {
    const w = r.trans_scrubbed || 0;
    if (w > 0) { cell.pcW = (cell.pcW || 0) + pc * w; cell.pcWt = (cell.pcWt || 0) + w; }
  }
}
function newStationCell() { return { us: 0, store: 0, held: 0, cnt: 0, pcW: 0, pcWt: 0 }; }

// Gauge-style color bar (dispatch #128 Part 2): 0 → red-threshold scale, green/amber/red zones,
// a marker at the current value. hasTarget:false (no per-store target — Beverage today, or a
// store missing that field) renders a dashed border + "(default)" label so a guessed band never
// looks as trustworthy as a real per-store target.
function StationGauge({ value, green, amber, hasTarget, width = 100, height = 6 }) {
  if (green == null) return span({ style:{ fontSize:'7px', color:'var(--text3)', fontStyle:'italic', whiteSpace:'nowrap' }}, 'not graded');
  const scaleMax = amber; // "0 → red-threshold" per the dispatch's own gauge spec
  const pct = v => Math.max(0, Math.min(100, (v / scaleMax) * 100));
  const greenPct = pct(green), amberPct = pct(amber);
  const markerPct = value == null ? null : pct(value);
  return div({ style:{ display:'flex', alignItems:'center', gap:4 }},
    div({ style:{ position:'relative', width, height, borderRadius:3, flexShrink:0,
      background:`linear-gradient(to right, #10b981 0%, #10b981 ${greenPct}%, #f59e0b ${greenPct}%, #f59e0b ${amberPct}%, #ef4444 ${amberPct}%, #ef4444 100%)`,
      border: hasTarget ? '.5px solid var(--bdr)' : '1px dashed var(--bdr2)' }},
      markerPct != null && div({ style:{ position:'absolute', top:-2, bottom:-2,
        left:`calc(${markerPct}% - 1px)`, width:2, background:'var(--text)', borderRadius:1 }}),
    ),
    !hasTarget && span({ style:{ fontSize:'7px', color:'var(--text3)', fontStyle:'italic', whiteSpace:'nowrap' }}, '(default)'),
  );
}

const ALL_LOCS = lazyRoster(() => activeStoreLocs());
const FL_LOCS  = new Set(ALL_LOCS.filter(l => getStoreOrg(l) === 'emerald'));

// Distinct series colors for the multi-line (by store / by patch) trend view.
const SERIES_COLORS = ['#60a5fa','#f59e0b','#10b981','#ef4444','#a78bfa','#f472b6','#22d3ee','#facc15','#fb923c','#4ade80','#e879f9','#38bdf8','#fca5a5','#c4b5fd','#5eead4','#fdba74'];
// loc (unpadded) → short patch name, read LIVE from the current supervisor groups
// (a function, not a module-scope const, so it reflects org edits after startup).
function locPatch(loc) {
  const key = String(parseInt(loc, 10));
  for (const [name, locs] of Object.entries(supervisorGroups() || {})) {
    if ((locs || []).some(l => String(parseInt(l, 10)) === key)) return name.split(' ')[0];
  }
  return null;
}

const HOUR_LABELS = {
  '05:00':'5am','06:00':'6am','07:00':'7am','08:00':'8am','09:00':'9am','10:00':'10am',
  '11:00':'11am','12:00':'12pm','13:00':'1pm','14:00':'2pm','15:00':'3pm','16:00':'4pm',
  '17:00':'5pm','18:00':'6pm','19:00':'7pm','20:00':'8pm','21:00':'9pm','22:00':'10pm',
  '23:00':'11pm','00:00':'12am','01:00':'1am','02:00':'2am',
};

// Daypart buckets — hour_slot membership for each daypart, sourced from labor-standard.js's
// DAYPART_SLOTS (task #104, 2026-11-08). This array used to hand-roll its own `hours` lists,
// one full hour EARLY on every daypart (Breakfast 4am-10am instead of the VLH guide's 5am-11am,
// Dinner 4pm-8pm instead of 5pm-11pm, etc.) — exactly the "built from general knowledge rather
// than the authoritative source" boundary error labor-standard.js's own header comment was
// written to kill, just never reconciled to this file. It also carried a dead '00:00' entry in
// Late Night that could never match a real row (qsr_daily_activity.hour_slot runs '05:00' ->
// '28:00' only, confirmed live — a wrapped post-midnight hour is '24:00'-'28:00', never '00:00'),
// so the old Late Night bucket was silently 3 hours wide instead of 4, on top of being the wrong
// 4 hours. Pulling the real lists from DAYPART_SLOTS means this can't drift from the canonical
// boundaries again. Afternoon/Dinner/Late Night's canonical labor-standard.js names are kept as
// this file's own 'pm'/'dinner'/'late' ids+labels ('Snack' label per owner direction 2026-09-07).
const DAYPARTS = [
  { id:'breakfast', label:'Breakfast', hours:DAYPART_SLOTS['Breakfast'] },
  { id:'lunch',     label:'Lunch',     hours:DAYPART_SLOTS['Lunch'] },
  { id:'pm',        label:'Snack',     hours:DAYPART_SLOTS['Afternoon'] },
  { id:'dinner',    label:'Dinner',    hours:DAYPART_SLOTS['Dinner'] },
  { id:'late',      label:'Late Night',hours:DAYPART_SLOTS['Late Night'] },
];

// ── Chart.js helpers ─────────────────────────────────────────────────────────
const TT = { backgroundColor:'#1a2332', titleColor:'#e2e8f0', bodyColor:'#94a3b8',
              borderColor:'#1e2d3d', borderWidth:1 };
const AX = { ticks:{ color:'#64748b', font:{ size:9 }}, grid:{ color:'rgba(255,255,255,.04)' }};

function useChart(canvasRef, buildFn, deps) {
  const chartRef = React.useRef(null);
  React.useEffect(() => {
    if (!canvasRef.current) return;
    if (chartRef.current) { chartRef.current.destroy(); chartRef.current = null; }
    try { chartRef.current = buildFn(canvasRef.current); }
    catch(e) { console.warn('Chart error:', e); }
    return () => { if (chartRef.current) { chartRef.current.destroy(); chartRef.current = null; } };
  }, deps); // eslint-disable-line
}

// Pure weekly (Mon–Sun) aggregation, shared by DtTrendChart's useMemo below AND the Part 1
// print report (dispatch #136) -- extracted verbatim (no behavior change) from what used to be
// DtTrendChart's own inline useMemo body, so the printed Weekly Trend numbers are computed by
// the SAME code the on-screen chart draws from, not a second hand-copy that could drift (the
// exact "diff the two computations" trap CLAUDE.md warns about).
function weeklySeriesFor(rows, activeLocs, mode, label, station) {
  const fields = STATION_FIELDS.find(f => f.key === station) || STATION_FIELDS[0];
  const bySeries = {}, weekSet = new Set();
  for (const r of rows) {
    const loc = String(parseInt(r.loc, 10));
    if (!activeLocs.includes(loc)) continue;
    const d = new Date(r.dt + 'T00:00:00');
    const day = d.getDay();
    d.setDate(d.getDate() - (day === 0 ? 6 : day - 1)); // Monday of week
    const wk = d.toISOString().slice(0, 10);
    weekSet.add(wk);
    const sk = mode === 'store' ? loc : mode === 'patch' ? (locPatch(loc) || 'Other') : 'all';
    const bs = (bySeries[sk] = bySeries[sk] || {});
    const cell = (bs[wk] = bs[wk] || newStationCell());
    accumulateStation(cell, r, fields, station);
  }
  const weeks = [...weekSet].sort();
  const series = Object.entries(bySeries).map(([key, wkMap]) => ({
    key,
    name: mode === 'store' ? (STORE_NAMES[key] || key) : mode === 'patch' ? key : label,
    data: weeks.map(w => {
      if (!wkMap[w] || (wkMap[w].cnt <= 0 && wkMap[w].pcWt <= 0)) return null;
      const v = stationAvgSec(station, wkMap[w]);
      return v == null ? null : Math.round(v * 10) / 10;
    }),
    // pcWt folded into the sort weight too, so a week made up entirely of fallback-tier rows
    // (QSRSoft's own pull paused) doesn't sort as if it had zero activity.
    totalCnt: Object.values(wkMap).reduce((a, v) => a + v.cnt + (v.pcWt || 0), 0),
  })).sort((a, b) => b.totalCnt - a.totalCnt);
  return { weeks, series };
}

// ── Trend chart (weekly aggregation) ─────────────────────────────────────────
// mode: 'avg' = single weighted district/scope line; 'store' = one line per store;
// 'patch' = one line per patch. Every line sums the SELECTED station's raw components within its
// group per Mon–Sun week, then applies that station's formula once (weighted — never an average
// of daily averages; DT's formula is oepeSeconds, Part 1's fix). station selects which of
// STATION_FIELDS' column mappings feeds the reducer (dispatch #128 Part 3).
function DtTrendChart({ rows, activeLocs, label, mode = 'avg', station = 'dt' }) {
  const ref = React.useRef(null);
  const bands = scopeBands(station, activeLocs);

  const { weeks, series } = React.useMemo(
    () => weeklySeriesFor(rows, activeLocs, mode, label, station),
    [rows, activeLocs.join(','), mode, label, station]);

  useChart(ref, canvas => {
    if (!weeks.length) return null;
    const labels = weeks.map(w => new Date(w + 'T00:00:00').toLocaleDateString('en-US', { month:'short', day:'numeric' }));
    const green = bands.green == null ? null : Math.round(bands.green), amber = bands.amber == null ? null : Math.round(bands.amber);
    // type param (dispatch #110 item 2): 'avg' mode's single ref lines need an explicit
    // type:'line' override once the base chart is type:'bar' (Chart.js mixed-chart requirement --
    // a dataset with no type inherits the base chart's type). 'store'/'patch' modes keep the base
    // chart type:'line', so their ref lines are left exactly as before (no explicit type needed).
    // isRef (dispatch #128) replaces the old label-text regex match for "is this a reference
    // line, hide it from legend/tooltip" -- a real dataset property instead of pattern-matching a
    // label whose text is now variable (the store's own target, not a fixed 200/240).
    const refLine = (val, color, lbl, asType) => ({
      label: lbl, data: labels.map(() => val), isRef: true, ...(asType ? { type: asType } : null),
      borderColor: color, borderWidth: 1, borderDash: [4, 4],
      pointRadius: 0, fill: false, tension: 0, spanGaps: true,
    });
    let chartType, datasets;
    if (mode === 'avg') {
      // Owner: "use the bar throughout... visually impactful." Single-series avg mode converts
      // to bars, matching DtDaypartChart's existing bar treatment (dispatch #110 item 2) -- the
      // multi-series store/patch modes below are deliberately left as lines (grouped bars across
      // 15+ stores/patches per week would be unreadable at this panel's width; see dispatch's own
      // design note). weeks/series themselves are untouched above -- this is rendering only.
      chartType = 'bar';
      const data = series[0]?.data || [];
      const barColors = data.map(v => v == null ? '#60a5fa' : dtColor(v, bands.green, bands.amber));
      datasets = [
        ...(green == null ? [] : [refLine(green, 'rgba(16,185,129,.4)', `🟢 ${green}s target`, 'line'),
          refLine(amber, 'rgba(239,68,68,.35)',  `🔴 ${amber}s caution`, 'line')]),
        { label: `Avg ${STATION_SHORT[station]}`, data, backgroundColor: barColors.map(c => withAlpha(c, 'b3')), borderRadius: 3, order: 1 },
      ];
    } else {
      chartType = 'line';
      datasets = [
        ...(green == null ? [] : [refLine(green, 'rgba(16,185,129,.35)', `${green}s`),
          refLine(amber, 'rgba(239,68,68,.3)',    `${amber}s`)]),
        ...series.map((s, i) => {
          const c = SERIES_COLORS[i % SERIES_COLORS.length];
          return { label: s.name, data: s.data, borderColor: c, backgroundColor: c + '22',
            borderWidth: 2, tension: 0.3, fill: false, pointRadius: 2, pointBackgroundColor: c, spanGaps: true };
        }),
      ];
    }
    return new Chart(canvas, {
      type: chartType,
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: mode !== 'avg', position: 'bottom',
            labels: { color:'#94a3b8', font:{ size:9 }, boxWidth:10, padding:6,
              filter: it => !datasets[it.datasetIndex]?.isRef } },
          tooltip: { ...TT, callbacks: {
            label: c => datasets[c.datasetIndex]?.isRef ? null : `${c.dataset.label}: ${c.raw}s`,
          }},
        },
        scales: {
          x: { ...AX },
          y: { ...AX, min: 0, suggestedMax: 300, ticks: { ...AX.ticks, callback: v => v + 's' }},
        },
      },
    });
  // Dispatch #110 item 4 (root-caused bug fix): the old deps [weeks.join(','), series.length, mode]
  // omitted the actual filtered VALUES. In 'avg' mode series always has exactly one entry and
  // weeks (the set of week-starts with any qualifying row) usually doesn't change across a patch
  // switch either, so neither dep changed and the canvas kept the previous patch's stale bars/line
  // even though series[0].data genuinely changed. seriesSig is a content signature -- every
  // datapoint of every series, not just their count -- so ANY value change (any mode) re-fires the
  // redraw. Verified against all three modes, not just 'avg' (see dispatch-110.md Resolution).
  // station/bands.green added (dispatch #128) so a station switch (Part 3) also re-fires.
  }, [weeks.join(','), series.length, mode, station, bands.green, series.map(s => s.key + ':' + s.data.join(',')).join('|')]);

  if (!weeks.length) return null;
  return div({ style:{ height: mode === 'avg' ? 160 : 220 }}, h('canvas', { ref }));
}

// ── Daypart bar chart ─────────────────────────────────────────────────────────
// station-aware (dispatch #128 Part 3) -- daypartData is already computed for whichever station
// is selected (see hourData below); green/amber colors the bars against that station's scope band.
function DtDaypartChart({ daypartData, green = DT_GREEN, amber = DT_AMB, stationShort = 'DT' }) {
  const ref = React.useRef(null);
  useChart(ref, canvas => {
    if (!daypartData.length) return null;
    const labels = daypartData.map(d => d.label);
    const data   = daypartData.map(d => d.avg != null ? Math.round(d.avg * 10) / 10 : null);
    const colors = data.map(v => v == null || green == null ? 'rgba(148,163,184,.5)' : v < green ? 'rgba(16,185,129,.7)' : v < amber ? 'rgba(245,158,11,.7)' : 'rgba(239,68,68,.7)');
    return new Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: [{
          label: `Avg ${stationShort} by daypart`,
          data,
          backgroundColor: colors,
          borderRadius: 3,
        }],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { ...TT, callbacks: { label: c => `Avg ${stationShort}: ${c.raw}s` }},
        },
        scales: {
          x: { ...AX },
          y: { ...AX, min: 0, suggestedMax: 300, ticks: { ...AX.ticks, callback: v => v + 's' }},
        },
      },
    });
  }, [daypartData, green, amber, stationShort]);
  if (!daypartData.length) return null;
  return div({ style:{ height:130 }}, h('canvas', { ref }));
}

// ── Sub-components ───────────────────────────────────────────────────────────
// ── Print / Export (dispatch #136 Part 1) ─────────────────────────────────────
// Reuses this session's established pattern (dispatch #122/#129/#134, and record-day.js's own
// dispatch #130 adoption): a full, scroll-independent printable HTML document built straight from
// the same computed data the screen renders -- not a native window.print() against this panel's
// scrolled/chart-heavy overlay, which would hit the exact viewport-clipping trap those dispatches
// already fixed elsewhere. Colors are literal hex (this opens in a blank window with no
// meridian.css loaded), carried by TEXT color, never a background fill -- dispatch #129's own
// finding that print-color-adjust defaults to 'economy' (unset anywhere in this codebase), so a
// background-only signal prints as nearly blank.
function reportTable(headers, rows) {
  if (!rows.length) return '<p style="color:#9ca3af;font-size:12px;padding:8px 0">No data.</p>';
  return `<table style="width:100%;border-collapse:collapse;font-size:11px">
    <thead><tr>${headers.map(h=>`<th style="padding:6px 10px;text-align:left;font-size:10px;color:#6b7280;font-weight:700;text-transform:uppercase;letter-spacing:.04em;border-bottom:2px solid #e5e7eb;background:#f8fafc">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r,i)=>`<tr style="background:${i%2?'#fff':'#fafafa'}">${r.map(c=>`<td style="padding:5px 10px;border-bottom:1px solid #f1f5f9;color:#111">${c}</td>`).join('')}</tr>`).join('')}</tbody>
  </table>`;
}
function reportSection(title, bodyHtml) {
  return `<div style="padding:20px 32px;border-top:1px solid #e5e7eb">
    <div style="font-size:11px;font-weight:700;letter-spacing:.06em;color:#6b7280;text-transform:uppercase;margin-bottom:12px">${esc(title)}</div>
    ${bodyHtml}
  </div>`;
}

// Store Ranking CSV/JSON export spec for the currently selected station -- the shared
// ExportDropdown's per-tab-scoped pattern (record-day.js dispatch #130), here scoped to
// "currently selected station" since that's this panel's one interactive dimension. Rows follow
// the ON-SCREEN sort (sortCol/sortDir), so an export triggered right after a header-click sort
// matches what's visibly on screen, not always avg-ascending.
function dtExportSpec(sorted, station, shortLabel, rangeLabel, trendLabel) {
  const today = new Date().toISOString().slice(0,10);
  const rowsOut = sorted.map(s => {
    const sBands = stationBands(station, s.loc);
    return {
      Store: sName(s.loc),
      [`Avg ${shortLabel}`]: fmtDT(s.avg),
      Transactions: s.trans,
      Trend: s.trend==null ? '—' : (s.trend<0?'▲ ':'▼ ')+Math.abs(s.trend).toFixed(1)+'s',
      'Target (green)': sBands.green == null ? 'not graded' : Math.round(sBands.green)+'s'+(sBands.hasTarget?'':' (default)'),
      'Caution Threshold (amber)': Math.round(sBands.amber)+'s',
    };
  });
  return {
    rows: rowsOut,
    columns: ['Store',`Avg ${shortLabel}`,'Transactions','Trend','Target (green)','Caution Threshold (amber)'].map(k=>({key:k,label:k})),
    title: `Speed of Service — ${shortLabel} — ${trendLabel} — ${rangeLabel}`,
    filename: `speed-of-service-${station}-${today}`,
  };
}

// Full district print report -- district/station summary, the per-store table with its
// color-banded targets (as text, per the print-color-adjust note above), and the weekly-trend/
// daypart/hour numbers underlying the on-screen charts, all as real tables (a chart-only print
// with no numbers would fail the dispatch's own verification bar). weeklySeriesFor is the exact
// same function DtTrendChart's 'avg' mode useMemo calls, so these numbers can't drift from what
// the chart draws.
function buildDtPrintHtml({ rows, activeLocs, station, rangeLabel, trendLabel, sorted, stationData,
  hourData, daypartData, districtAvg, totalTrans, bestStore, worstStore, bestDp, worstDp }) {
  const now = new Date().toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});
  const shortLabel = STATION_SHORT[station];
  const bands = scopeBands(station, activeLocs);

  const heroCard = (label, val, sub, color) => `<div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;padding:12px 14px">
    <div style="font-size:10px;font-weight:700;letter-spacing:.06em;color:#6b7280;text-transform:uppercase;margin-bottom:5px">${esc(label)}</div>
    <div style="font-size:17px;font-weight:800;color:${color||'#0f172a'};margin-bottom:2px">${esc(val||'—')}</div>
    <div style="font-size:10px;color:#6b7280">${esc(sub||'')}</div>
  </div>`;
  const heroSection = `<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:10px">
      ${heroCard(`District Avg ${shortLabel}`, fmtDT(districtAvg), `${totalTrans.toLocaleString()} transactions`, dtColor(districtAvg, bands.green, bands.amber))}
      ${bestStore  ? heroCard('Fastest Store', sName(bestStore.loc), fmtDT(bestStore.avg), '#10b981') : ''}
      ${worstStore ? heroCard('Needs Attention', sName(worstStore.loc), fmtDT(worstStore.avg), '#ef4444') : ''}
      ${bestDp     ? heroCard('Fastest Daypart', bestDp.label, fmtDT(bestDp.avg), '#10b981') : ''}
      ${worstDp    ? heroCard('Slowest Daypart', worstDp.label, fmtDT(worstDp.avg), '#ef4444') : ''}
    </div>`;

  const stationRows = stationData.map(s => {
    const sBands = scopeBands(s.key, activeLocs);
    return [esc(s.icon+' '+s.label), `<b style="color:${dtColor(s.avg, sBands.green, sBands.amber)}">${fmtDT(s.avg)}</b>`,
      bandText(sBands),
      s.cnt.toLocaleString()];
  });

  const storeRows = sorted.map(s => {
    const sBands = stationBands(station, s.loc);
    const trendStr = s.trend == null ? '—' : (s.trend < 0 ? '▲ ' : '▼ ') + Math.abs(s.trend).toFixed(1) + 's';
    return [esc(sName(s.loc)), `<b style="color:${dtColor(s.avg, sBands.green, sBands.amber)}">${fmtDT(s.avg)}</b>`,
      s.trans.toLocaleString(), trendStr,
      bandText(sBands)];
  });

  const { weeks, series } = weeklySeriesFor(rows, activeLocs, 'avg', trendLabel, station);
  const avgSeries = series[0];
  const weekRows = weeks.map((w,i) => [
    new Date(w+'T00:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'}),
    avgSeries?.data[i]!=null ? fmtDT(avgSeries.data[i]) : '—',
  ]);

  const daypartRows = daypartData.map(d => [esc(d.label), d.avg!=null?fmtDT(d.avg):'—', d.trans.toLocaleString()]);
  const hourRows = hourData.map(r => [esc(r.label), fmtDT(r.avg), r.trans.toLocaleString()]);

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>Speed of Service — District Report</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fafc;color:#111;font-size:13px}
  @media print{
    body{background:white}
    .no-print{display:none!important}
    .page{box-shadow:none!important;margin:0!important;border-radius:0!important;max-width:100%!important}
  }
</style>
</head><body>
<div class="page" style="max-width:1000px;margin:24px auto;background:white;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,.10);overflow:hidden">
  <div style="background:linear-gradient(135deg,#0f172a 0%,#1e3a5f 100%);padding:28px 32px;color:white">
    <div style="display:flex;justify-content:space-between;align-items:flex-start">
      <div>
        <div style="font-size:11px;letter-spacing:.08em;color:#94a3b8;text-transform:uppercase;margin-bottom:6px">District Report</div>
        <div style="font-size:26px;font-weight:900;letter-spacing:-.5px">🚗 Speed of Service</div>
        <div style="margin-top:8px;font-size:12px;color:#94a3b8">${esc(trendLabel)} · ${esc(rangeLabel)} · station: ${esc(shortLabel)}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:11px;color:#94a3b8">Generated</div>
        <div style="font-size:16px;font-weight:700;color:#f59e0b">${now}</div>
      </div>
    </div>
  </div>

  ${reportSection('Summary', heroSection)}
  ${reportSection('Speed of Service by Station', reportTable(['Station','Avg','Target (green / amber)','Transactions'], stationRows))}
  ${reportSection(`Store Ranking — ${shortLabel}`, reportTable(['Store',`Avg ${shortLabel}`,'Transactions','Trend','Target (green / amber)'], storeRows))}
  ${reportSection(`Weekly ${shortLabel} Trend`, reportTable(['Week', `Avg ${shortLabel}`], weekRows))}
  ${reportSection(`Avg ${shortLabel} by Daypart`, reportTable(['Daypart', `Avg ${shortLabel}`, 'Transactions'], daypartRows))}
  ${reportSection(`By Hour — ${shortLabel}`, reportTable(['Hour', `Avg ${shortLabel}`, 'Transactions'], hourRows))}

  <div style="padding:12px 32px;background:#0f172a;display:flex;justify-content:space-between;align-items:center">
    <span style="color:#f59e0b;font-weight:800;font-size:14px">Meridian</span>
    <span style="color:#475569;font-size:11px">QSR Forecasting & Analytics · Generated ${now} · CONFIDENTIAL</span>
  </div>
</div>
</body></html>`;
  return html;
}

function SummaryCard({ label, value, sub, color }) {
  return div({ style:{ background:'var(--surf2)', border:'.5px solid var(--bdr)', borderRadius:'var(--r)',
    padding:'10px 14px', minWidth:130 }},
    div({ style:{ fontSize:'7.5px', color:'var(--text3)', textTransform:'uppercase',
      letterSpacing:'.5px', fontWeight:700, marginBottom:4 }}, label),
    div({ style:{ fontSize:'22px', fontWeight:800, color: color || 'var(--text)', lineHeight:1 }}, value),
    sub && div({ style:{ fontSize:'8px', color:'var(--text3)', marginTop:3 }}, sub),
  );
}

// ── HME Cloud DT timer (task #105 Phase 2, 2026-11-13) ────────────────────────
// Deliberately NOT folded into the stations above as a 5th station: HME's own REST API only
// ever returns the CURRENT business day's accumulating rollup (no real historical range, no
// hour-level data — confirmed live, see memory/finding-hme-squadle-integration-2026-11-06.md),
// so it can't feed the weekly-trend chart, daypart chart, or early/late split those stations
// share. Shown as its own small, clearly-labeled "today" strip instead of pretending it's a
// 6th qsr_daily_activity station it structurally isn't.
function HmeTodayStrip({ hmeRows, activeLocs }) {
  const latest = React.useMemo(() => {
    const byLoc = {};
    for (const r of (hmeRows || [])) {
      const loc = String(parseInt(r.loc, 10));
      if (activeLocs.length && !activeLocs.includes(loc)) continue;
      const prev = byLoc[loc];
      if (!prev || r.date > prev.date) byLoc[loc] = r;
    }
    return Object.entries(byLoc).map(([loc, r]) => ({ loc, ...r }))
      .sort((a, b) => (a.storeRank ?? 999) - (b.storeRank ?? 999));
  }, [hmeRows, activeLocs]);
  // Duet third-check card 7 (2026-12-15): stores in scope that HME Cloud returns NOTHING for used to
  // vanish from this strip with no trace (24 of 27 listed, the other three simply absent) — so a
  // reader could not tell "no timer data for this store" from "this strip forgot it". Measured:
  // hme_dt_daily has had 24 stores every day since 2026-11-13 (35242 Cottondale, 37566 Mossy Head and
  // 44689 Lindsay have never had a row) and the pull script maps whatever getDashboardData returns
  // with no filter of its own. They are now listed explicitly, labelled "no timer data". A store that
  // has closed (storeLifecycle) is not a gap and is left out.
  const missing = React.useMemo(() => {
    const have = new Set(latest.map(r => r.loc));
    const inScope = activeLocs.length ? activeLocs : [];
    // The ONE active roster (constants.js activeStoreLocs: lifecycle + open dates, with the last-known fallback when
    // settings are not loaded) -- not a lifecycle-only filter that is blind to the fallback (card 5 + card 7 union).
    return activeStoreLocs(inScope.filter(l => !have.has(l)));
  }, [latest, activeLocs]);
  if (!latest.length) return null;
  const asOf = latest.reduce((max, r) => (r.date > max ? r.date : max), latest[0].date);
  // Owner request 2026-11-13: the date alone doesn't say how fresh this read is — this is a live
  // vendor rollup accumulating through the business day, so "as of Nov 13" could mean 6am or
  // 6pm. `pulledAt` (hme_dt_daily's own pulled_at timestamp, already on every row, just not
  // previously surfaced) is the actual last-pull time, not the business date.
  const pulledAt = latest.reduce((max, r) => (r.pulledAt && (!max || r.pulledAt > max) ? r.pulledAt : max), null);
  return div({ style:{ border:'.5px solid var(--bdr)', borderRadius:'var(--r)', background:'var(--surf2)', padding:'10px 14px' }},
    div({ style:{ display:'flex', alignItems:'baseline', gap:8, marginBottom:8, flexWrap:'wrap' }},
      span({ style:{ fontSize:'12px', fontWeight:800, color:'var(--text)' }}, '🚗 HME Cloud — DT Timer (Today)'),
      span({ style:{ fontSize:'9px', color:'var(--text3)' }}, 'live vendor rollup, accumulating through the business day — separate from the qsr_daily_activity stations below'),
      span({ style:{ fontSize:'9px', color:'var(--text3)', marginLeft:'auto' }},
        'as of ' + asOf.toLocaleDateString('en-US', { month:'short', day:'numeric' }) +
        (pulledAt ? ', ' + pulledAt.toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit' }) : ''))),
    div({ style:{ overflowX:'auto' }},
      h('table', { style:{ width:'max-content', minWidth:'100%', borderCollapse:'collapse', fontSize:'10px' }},
        h('thead', null, h('tr', null,
          ['Rank','Store','Cars','Avg (s)','Goal %'].map(c => h('th', { key:c,
            style:{ textAlign: c==='Store' ? 'left' : 'right', padding:'4px 8px', color:'var(--text3)',
              fontWeight:700, borderBottom:'.5px solid var(--bdr)' }}, c)))),
        h('tbody', null, latest.map(r => h('tr', { key:r.loc, style:{ borderTop:'.5px solid var(--bdr)' }},
          h('td', { style:{ padding:'4px 8px', textAlign:'right', color:'var(--text3)', fontVariantNumeric:'tabular-nums' }}, r.storeRank ?? '—'),
          h('td', { style:{ padding:'4px 8px', fontWeight:600 }}, sName(r.loc)),
          h('td', { style:{ padding:'4px 8px', textAlign:'right', fontVariantNumeric:'tabular-nums' }}, (r.cars ?? 0).toLocaleString()),
          h('td', { style:{ padding:'4px 8px', textAlign:'right', fontVariantNumeric:'tabular-nums' }}, r.avgSeconds ?? '—'),
          h('td', { style:{ padding:'4px 8px', textAlign:'right', fontVariantNumeric:'tabular-nums',
            color: r.pct==null ? 'var(--text3)' : r.pct<70 ? '#ef4444' : r.pct<85 ? '#f59e0b' : '#10b981' }},
            r.pct!=null ? Math.round(r.pct)+'%' : '—'),
        )).concat(missing.map(loc => h('tr', { key:'nodata-'+loc, style:{ borderTop:'.5px solid var(--bdr)' }},
          h('td', { style:{ padding:'4px 8px', textAlign:'right', color:'var(--text3)' }}, '—'),
          h('td', { style:{ padding:'4px 8px', fontWeight:600 }}, sName(loc)),
          h('td', { colSpan:3, title:'HME Cloud does not return this store, so there is no drive-thru timer reading for it. It is not counted in any average here.',
            style:{ padding:'4px 8px', textAlign:'right', color:'var(--text3)', fontStyle:'italic' }}, 'no timer data')))))),
    ));
}

// ── Drive-Thru Lane (owner ask 2026-12-10, "build the drive-thru lane next") ──────────────────
// Alternate view for Store Ranking: every store in scope queues along a single track by how far
// off ITS OWN target it is -- the real drive-thru-queue metaphor this panel is already named
// for, and unlike Bullseye's gauge/scatter choice this fits every station here (all four are
// speed-in-seconds metrics, never a %-based one). Validated as a standalone interactive mockup
// before building it in: stores landing at nearly the same spot stack into a second depth lane
// instead of their labels colliding, so density degrades by adding lanes, never by compressing
// illegible text -- the exact failure mode a sibling scatter-style chart (Bullseye's darts
// exploration) hit at district-wide scope. Reuses the SAME stationBands()/dtColor() the table
// view uses, so switching views never shows a different verdict for the same store.
export function laneXFrac(avg, green, amber) {
  if (avg == null) return null;
  const scaleMin = green * 0.5, scaleMax = amber + (amber - green); // half-target..one-more-buffer-past-amber
  return Math.max(0, Math.min(1, (avg - scaleMin) / (scaleMax - scaleMin)));
}
function DriveThruLane({ sorted, station, activeLocs }) {
  const trackW = 640, minGap = 62, laneH = 46, pad = 30;

  const groups = React.useMemo(() => {
    const anyFL = sorted.some(s => FL_LOCS.has(s.loc));
    const anyOK = sorted.some(s => !FL_LOCS.has(s.loc));
    if (anyFL && anyOK) {
      return [
        { key: 'FL', members: sorted.filter(s => FL_LOCS.has(s.loc)) },
        { key: 'OK', members: sorted.filter(s => !FL_LOCS.has(s.loc)) },
      ].filter(g => g.members.length);
    }
    return [{ key: null, members: sorted }];
  }, [sorted]);

  if (!sorted.length) return null;

  return div({ style:{ display:'flex', flexDirection:'column', gap:14 }},
    ...groups.map(g => {
      const placed = g.members.map(s => {
        const b = stationBands(station, s.loc);
        const xFrac = b.green == null ? null : laneXFrac(s.avg, b.green, b.amber);
        return { s, b, x: xFrac == null ? null : pad + xFrac * (trackW - 2 * pad) };
      }).filter(p => p.x != null).sort((a, b) => a.x - b.x);

      if (!placed.length) return null;

      const lanes = []; // last-placed x per lane
      placed.forEach(p => {
        let laneIdx = lanes.findIndex(lastX => p.x - lastX >= minGap);
        if (laneIdx === -1) { laneIdx = lanes.length; lanes.push(p.x); } else lanes[laneIdx] = p.x;
        p.lane = laneIdx;
      });
      const svgH = 30 + Math.max(1, lanes.length) * laneH;

      // Pickup-window shading -- the scope-averaged green/amber boundary, drawn once as a shared
      // visual reference even though each car is scored against its OWN store's band.
      const sb = scopeBands(station, activeLocs);
      if (sb.green == null) return null;
      const scaleMin = sb.green * 0.5, scaleMax = sb.amber + (sb.amber - sb.green);
      const frac = v => Math.max(0, Math.min(1, (v - scaleMin) / (scaleMax - scaleMin)));
      const xGreen = pad + frac(sb.green) * (trackW - 2 * pad);
      const xAmber = pad + frac(sb.amber) * (trackW - 2 * pad);

      return div({ key: g.key || 'all' },
        g.key && div({ style:{ fontSize:'9px', fontWeight:700, color:'var(--text3)',
          textTransform:'uppercase', letterSpacing:'.04em', marginBottom:4 }},
          g.key + ' (' + g.members.length + ')'),
        h('svg', { viewBox:`0 0 ${trackW} ${svgH}`, style:{ width:'100%', height:'auto', display:'block' }},
          h('rect', { x:xGreen, y:0, width:Math.max(0, xAmber - xGreen), height:svgH, fill:'#f59e0b', opacity:.08 }),
          h('line', { x1:xGreen, y1:0, x2:xGreen, y2:svgH, stroke:'#f59e0b', strokeWidth:1, strokeDasharray:'3,3', opacity:.5 }),
          h('line', { x1:xAmber, y1:0, x2:xAmber, y2:svgH, stroke:'#f59e0b', strokeWidth:1, strokeDasharray:'3,3', opacity:.5 }),
          h('text', { x:(xGreen + xAmber) / 2, y:11, textAnchor:'middle', fontSize:8, fontWeight:700, fill:'#f59e0b' }, 'PICKUP WINDOW'),
          ...placed.map(p => {
            const cy = 26 + p.lane * laneH + laneH / 2, cx = p.x;
            const color = dtColor(p.s.avg, p.b.green, p.b.amber);
            return h('g', { key:p.s.loc, title:`${sName(p.s.loc)} — ${fmtDT(p.s.avg)} vs ${Math.round(p.b.green)}s target` },
              h('rect', { x:cx - 13, y:cy - 7, width:26, height:13, rx:3, fill:color }),
              h('rect', { x:cx - 8, y:cy - 12, width:16, height:7, rx:2, fill:color, opacity:.75 }),
              h('circle', { cx:cx - 7, cy:cy + 7, r:3.2, fill:'var(--surf2)' }),
              h('circle', { cx:cx + 7, cy:cy + 7, r:3.2, fill:'var(--surf2)' }),
              h('text', { x:cx, y:cy - 15, textAnchor:'middle', fontSize:7.3, fontWeight:600, fill:color },
                sName(p.s.loc).slice(0, 10) + ' ' + fmtDT(p.s.avg)),
            );
          }),
        ),
      );
    }),
  );
}

// ── Main panel ───────────────────────────────────────────────────────────────
// `initialStation` (dispatch 2026-12-13, owner report: "we have an identified issue with KVS
// timing and we are directing to DT Speed of service. Let's direct to KVS in this instance") --
// one-shot deep-link seam, same shape as every other panel's `initialMode`/`initialScope` in
// App.js (e.g. FOBAnalysisPanel's `initialMode`, SMGVoicePanel's `initialScope`). Lets a caller
// that already knows WHICH station a finding is about (game-plan.js's RULE_PANEL_PARAMS,
// KVS_USAGE_LOW -> {station:'kitchen'}) land here on that tab instead of this panel's own 'dt'
// default -- validated against the real STATION_FIELDS keys below so a stale/bad value can never
// desync the `station` state from what's actually selectable; falls back to 'dt' exactly as
// before when omitted or invalid, so every existing caller (none pass it yet beyond the new
// RULE_PANEL_PARAMS-driven ones) is unaffected.
export function DTSpeedOfServicePanel({ stores, ds, onClose, userRole, isDeveloper, initialStation }) {
  // Dispatch #110 item 3 -- was a hardcoded PERIODS=[30d,60d,90d] <select>; now the shared
  // DateRangeControl (7/14/28/30/60/90/180 presets + custom start/end), matching security-panel.js/
  // forms-panel.js's own adoption. Default unchanged in spirit (was 90d).
  const [dateRange, setDateRange] = React.useState(() => resolveDatePreset('90d'));
  const [orgFilter, setOrgFilter] = React.useState('all');
  // Arbitrary multi-store selection (owner ask, 2026-11-02) -- parallel to `orgFilter`'s existing
  // 'all'|'fl'|'ok'|'__patch__X'|loc string shape, same pattern labor-analysis.js/
  // skills-matrix.js/graded-visits.js use. Non-null overrides `orgFilter`, and is a genuine fit
  // here specifically: Store Ranking + trendMode:'store' already compare one line per store in
  // scope, so picking an arbitrary custom combination to compare is this panel's own feature,
  // not a bolt-on.
  const [multiLocs, setMultiLocs] = React.useState(null);
  const customGroups = useCustomLocationGroups();
  const [sortCol,   setSortCol]   = React.useState('avg');
  const [sortDir,   setSortDir]   = React.useState(1); // 1=asc (fast first), -1=desc
  const [trendMode, setTrendMode] = React.useState('avg'); // 'avg' | 'store' | 'patch'
  // Dispatch #128 Part 3 -- which station drives Store Ranking + the trend/daypart charts. The
  // "Speed of Service by Station" boxes double as this selector (click to switch), so every
  // station gets DT's full interactive treatment, not just static avg boxes.
  const [station,   setStation]   = React.useState(() =>
    STATION_FIELDS.some(f => f.key === initialStation) ? initialStation : 'dt'); // 'dt' | 'fc' | 'kitchen' | 'bev'
  // Owner ask 2026-12-10 ("build the drive-thru lane next") -- Store Ranking's alternate view.
  // 'table' stays the default (unchanged behavior); 'lane' is opt-in. See DriveThruLane below.
  const [storeViewMode, setStoreViewMode] = React.useState('table'); // 'table' | 'lane'
  const [loading,   setLoading]   = React.useState(true);
  const [rows,      setRows]      = React.useState([]);

  React.useEffect(() => {
    setLoading(true);
    loadDtHistory({ s: dateRange.s, e: dateRange.e }).then(data => {
      setRows(data || []);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [dateRange.s, dateRange.e]);

  // ── Derived ──────────────────────────────────────────────────────────────
  const activeLocs = React.useMemo(() => {
    const storeLocs = new Set((stores || []).map(s => String(s.loc)));
    const base = ALL_LOCS.filter(l => storeLocs.has(l) || storeLocs.size === 0);
    if (multiLocs) { const set = new Set(multiLocs); return base.filter(l => set.has(l)); }
    if (orgFilter === 'fl') return base.filter(l =>  FL_LOCS.has(l));
    if (orgFilter === 'ok') return base.filter(l => !FL_LOCS.has(l));
    if (orgFilter.startsWith('__patch__')) {
      const patchName = orgFilter.slice(9);
      const patchLocs = new Set((supervisorGroups()?.[patchName] || []).map(String));
      return base.filter(l => patchLocs.has(l));
    }
    if (orgFilter !== 'all') return base.filter(l => l === orgFilter);
    return base;
  }, [stores, orgFilter, multiLocs]);

  const hmeRows = ds?.hmeDtRows || [];

  // Dispatch 2026-12-10 -- true once loadDtHistory's own tier-1 (qsr_daily_activity) query came
  // back empty for the selected window and at least some rows are sourced from the fallback
  // chain instead (LifeLenz DAR and/or the dar_rows manual upload -- lib/supabase.js's
  // withDarAutoFallback). Same "say what's real vs substitute" banner precedent signals.js's
  // HourlyDetail already uses for the identical gap.
  const fallbackSrcs = React.useMemo(() => {
    const s = new Set();
    for (const r of rows) if (r._src) s.add(r._src);
    return s;
  }, [rows]);

  // Midpoint of the SELECTED range (was "now - days/2", implicitly assuming the range always
  // ends today -- no longer true once custom start/end dates are selectable). Early/late halves
  // stay symmetric around whatever [s,e] window is actually loaded.
  const midDt = React.useMemo(() => {
    const sMs = new Date(dateRange.s + 'T00:00:00').getTime();
    const eMs = new Date(dateRange.e + 'T00:00:00').getTime();
    return new Date((sMs + eMs) / 2).toISOString().slice(0, 10);
  }, [dateRange.s, dateRange.e]);

  // Dispatch #128 Parts 1 & 3 -- per-store speed for the SELECTED station (Store Ranking table).
  // DT's total/early/late sums now carry store/held too, so the avg/trend below run through
  // oepeSeconds (Part 1's fix) instead of a raw Σus/Σcnt ratio; FC/Kitchen/Beverage keep their
  // existing untilserve/trans_cnt-only sourcing via the shared STATION_FIELDS/stationAvgSec.
  // Dispatch 2026-12-10 -- accumulateStation/stationAvgSec now also fold in the loadDtHistory
  // fallback tiers' already-finished per-hour seconds (see those functions' own comments), so
  // `avg`/`early`/`late` are no longer gated on `cnt > 0` -- stationAvgSec itself decides whether
  // it has real components or only the fallback-tier weighted average to fall back to.
  const storeData = React.useMemo(() => {
    const fields = STATION_FIELDS.find(f => f.key === station) || STATION_FIELDS[0];
    const map = {};
    for (const r of rows) {
      const loc = String(parseInt(r.loc, 10));
      if (!activeLocs.includes(loc)) continue;
      if (!map[loc]) map[loc] = { total: newStationCell(), early: newStationCell(), late: newStationCell() };
      const d = map[loc];
      const bucket = r.dt < midDt ? d.early : d.late;
      accumulateStation(d.total, r, fields, station);
      accumulateStation(bucket, r, fields, station);
    }
    return Object.entries(map).map(([loc, d]) => {
      const avg   = stationAvgSec(station, d.total);
      const early = stationAvgSec(station, d.early);
      const late  = stationAvgSec(station, d.late);
      const trend = (early != null && late != null) ? late - early : null; // negative = improving
      // Combined real + fallback-tier transaction weight -- a store reading entirely off the
      // LifeLenz/manual fallback for this window still shows real activity, not "0 transactions".
      return { loc, avg, trans: d.total.cnt + d.total.pcWt, trend };
    });
  }, [rows, activeLocs, midDt, station]);

  // Per-station district speed-of-service — where the bottleneck actually is, and the panel's
  // station selector (dispatch #128 Part 3 -- these boxes are now clickable, not static). Kitchen
  // combines both MFY make-lines. DT's avg is oepeSeconds (Part 1); the other three keep their
  // existing Σuntilserve/Σtrans/1000 s. Stations run on different scales (a counter serve is far
  // shorter than a DT window cycle), so we show each on its own — the point is trend + which
  // station is dragging, not a like-for-like race between them.
  const stationData = React.useMemo(() => {
    const sums = STATION_FIELDS.map(f => ({ f, ...newStationCell() }));
    for (const r of rows) {
      const loc = String(parseInt(r.loc, 10));
      if (!activeLocs.includes(loc)) continue;
      for (const s of sums) accumulateStation(s, r, s.f, s.f.key);
    }
    return sums.map(s => ({ key:s.f.key, label:s.f.label, icon:s.f.icon,
      avg: stationAvgSec(s.f.key, s), cnt:s.cnt + s.pcWt }));
  }, [rows, activeLocs]);

  // By-hour breakdown for the SELECTED station (feeds both the "By Hour" table and, via
  // daypartData below, DtDaypartChart -- dispatch #128 Part 3).
  const hourData = React.useMemo(() => {
    const fields = STATION_FIELDS.find(f => f.key === station) || STATION_FIELDS[0];
    const map = {};
    for (const r of rows) {
      const loc = String(parseInt(r.loc, 10));
      if (!activeLocs.includes(loc)) continue;
      const slot = r.hour_slot;
      if (!map[slot]) map[slot] = newStationCell();
      const d = map[slot];
      accumulateStation(d, r, fields, station);
    }
    return Object.entries(map)
      .map(([slot, d]) => ({
        slot,
        label: HOUR_LABELS[slot] || slot,
        avg: stationAvgSec(station, d),
        trans: d.cnt + d.pcWt,
      }))
      .filter(r => r.avg != null)
      .sort((a, b) => a.slot.localeCompare(b.slot));
  }, [rows, activeLocs, station]);

  // Daypart aggregation (Breakfast / Lunch / PM / Dinner / Late Night)
  const daypartData = React.useMemo(() => {
    const hourMap = {};
    for (const r of hourData) hourMap[r.slot] = r;
    return DAYPARTS.map(dp => {
      const matching = dp.hours.map(h => hourMap[h]).filter(Boolean);
      const totalUs  = matching.reduce((a, r) => a + r.avg * r.trans, 0);
      const totalCnt = matching.reduce((a, r) => a + r.trans, 0);
      return { ...dp, avg: totalCnt > 0 ? totalUs / totalCnt : null, trans: totalCnt };
    });
  }, [hourData]);

  // District summary
  const districtAvg = React.useMemo(() => {
    const total = storeData.reduce((a, s) => a + (s.avg != null ? s.avg * s.trans : 0), 0);
    const cnt   = storeData.reduce((a, s) => a + s.trans, 0);
    return cnt > 0 ? total / cnt : null;
  }, [storeData]);

  const totalTrans  = storeData.reduce((a, s) => a + s.trans, 0);
  const validStores = storeData.filter(s => s.avg != null);
  const bestStore   = validStores.length ? validStores.reduce((a, b) => a.avg < b.avg ? a : b) : null;
  const worstStore  = validStores.length ? validStores.reduce((a, b) => a.avg > b.avg ? a : b) : null;
  const bestDp      = daypartData.filter(d => d.avg != null).reduce((a, b) => (!a || b.avg < a.avg) ? b : a, null);
  const worstDp     = daypartData.filter(d => d.avg != null).reduce((a, b) => (!a || b.avg > a.avg) ? b : a, null);

  // Sorted store list
  const sorted = [...storeData].sort((a, b) => {
    const va = sortCol === 'trans' ? a.trans : sortCol === 'trend' ? (a.trend ?? 999) : (a.avg ?? 999);
    const vb = sortCol === 'trans' ? b.trans : sortCol === 'trend' ? (b.trend ?? 999) : (b.avg ?? 999);
    return (va - vb) * sortDir;
  });

  const thClick = col => { if (sortCol === col) setSortDir(d => -d); else { setSortCol(col); setSortDir(1); } };
  const thS = col => ({
    fontSize:'7.5px', fontWeight:700, textTransform:'uppercase', letterSpacing:'.5px',
    color: sortCol === col ? 'var(--accent)' : 'var(--text3)',
    padding:'5px 10px', textAlign:'right', borderBottom:'.5px solid var(--bdr)',
    background:'var(--surf2)', whiteSpace:'nowrap', cursor:'pointer', userSelect:'none',
  });

  const selStyle = { fontSize:'9px', padding:'2px 7px', background:'var(--surf2)',
    border:'.5px solid var(--bdr)', borderRadius:'var(--r)', color:'var(--text)', colorScheme:'dark', cursor:'pointer' };

  const maxTrans = Math.max(1, ...hourData.map(r => r.trans));
  const maxAvg   = Math.max(1, ...hourData.map(r => r.avg || 0));

  // Label for trend chart tooltip
  const trendLabel = multiLocs ? `Custom (${activeLocs.length} store${activeLocs.length === 1 ? '' : 's'})`
    : orgFilter === 'all' ? 'District avg'
    : orgFilter === 'fl' ? 'Florida avg'
    : orgFilter === 'ok' ? 'Oklahoma avg'
    : orgFilter.startsWith('__patch__') ? orgFilter.slice(9).split(' ')[0] + ' Patch'
    : (STORE_NAMES[orgFilter] || orgFilter);

  // Display label for the selected date range -- preset label when one applies, else the
  // explicit start–end (covers 'custom' and any preset whose catalog entry moved/renamed).
  const rangeLabel = DATE_RANGE_PRESETS.find(p => p.id === dateRange.id)?.label
    || `${dateRange.s} – ${dateRange.e}`;

  // Dispatch #128 Part 2/3 -- scope-level bands (target averaged across activeLocs) for the
  // aggregate views (by-station boxes, weekly trend, daypart, By Hour); Store Ranking colors each
  // row against that STORE's own band via stationBands(station, loc) instead.
  _tgtCtx = { ds, ymd: dateRange && dateRange.e ? String(dateRange.e).slice(0, 10) : null };
  const bands      = scopeBands(station, activeLocs);
  const shortLabel = STATION_SHORT[station];

  // Dispatch #136 Part 1 -- CSV/JSON export spec (Store Ranking, current station + on-screen
  // sort) and the full district print report, both recomputed whenever what's currently in view
  // changes so a print/export triggered right after switching station/date-range/org filter
  // always reflects what's actually on screen.
  const exportSpec = React.useMemo(
    () => dtExportSpec(sorted, station, shortLabel, rangeLabel, trendLabel),
    [sorted, station, shortLabel, rangeLabel, trendLabel]);

  const handlePrintReport = React.useCallback(() => {
    const html = buildDtPrintHtml({ rows, activeLocs, station, rangeLabel, trendLabel, sorted,
      stationData, hourData, daypartData, districtAvg, totalTrans, bestStore, worstStore, bestDp, worstDp });
    printHtml(html, { autoPrint: false });
  }, [rows, activeLocs, station, rangeLabel, trendLabel, sorted, stationData, hourData, daypartData,
      districtAvg, totalTrans, bestStore, worstStore, bestDp, worstDp]);

  // route:true (dispatch #206, URL migration batch 3) — RoutePanelShell replaces this
  // component's own hand-rolled position:fixed/inset:0/rgba(0,0,0 backdrop + sheet + '✕' close
  // button (same treatment as this batch's other backdrop conversions, and dispatch #205/#192's
  // precedents). The date-range control, org filter select, and export/print buttons move into
  // headerExtra — no sub-header controls bar to relocate into the body here.
  return h(RoutePanelShell, {
    icon: '🚗',
    title: 'Speed of Service',
    subtitle: div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
      span(null,
        'Order-to-serve by station (DT · front counter · kitchen · beverage) · from qsr_daily_activity, auto-falling back to LifeLenz DAR then the manual DAR upload when it has nothing for the window · ' +
        'DT/FC/Kitchen thresholds are each store\'s own target (tOepe/tR2p/tKvst) +40s amber buffer · ' +
        'Beverage has no target yet — shown as a dashed "(default)" band'),
      h(InfoIcon, { articleKey: 'speed_of_service_guide' })),
    onBack: onClose,
    headerExtra: div({ style:{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }},
      h(DateRangeControl, { presets: DATE_RANGE_PRESETS, value: dateRange, onChange: setDateRange }),
      h(LocationSelector, {
        stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups,
        mode: 'full', variant: 'checklist', multi: true,
        value: multiLocs ? { level: 'multi', ids: multiLocs }
          : orgFilter === 'all' ? { level: 'all', id: null }
          : orgFilter === 'fl' ? { level: 'state', id: 'FL' }
          : orgFilter === 'ok' ? { level: 'state', id: 'OK' }
          : orgFilter.startsWith('__patch__') ? { level: 'patch', id: orgFilter.slice(9) }
          : { level: 'store', id: orgFilter },
        onChange: v => {
          if (v.level === 'multi') { setMultiLocs(v.ids); return; }
          setMultiLocs(null);
          setOrgFilter(
            v.level === 'all' ? 'all'
              : v.level === 'state' ? (v.id === 'OK' ? 'ok' : 'fl')
              : v.level === 'patch' ? '__patch__' + v.id
              : v.level === 'store' ? v.id
              : 'all'
          );
        },
      }),
      // Dispatch #136 Part 1 -- Export (CSV/JSON, current station + on-screen sort) and Print
      // Report (full district document -- station/store/weekly-trend/daypart/hour tables, not
      // just a chart image). Hidden while loading/empty, matching this session's other panels.
      !loading && rows.length > 0 && h(React.Suspense, {
        fallback: h('button', { className:'btn btn-sm', style:{ opacity:.5 }, disabled:true }, '⬇ Export') },
        h(LazyExportDropdown, { rows:exportSpec.rows, columns:exportSpec.columns, title:exportSpec.title, filename:exportSpec.filename }),
      ),
      !loading && rows.length > 0 && btn({ className:'btn btn-sm', onClick:handlePrintReport }, '🖨 Print Report'),
    ),
  },
      loading
        ? div({ style:{ flex:1, display:'flex', alignItems:'center', justifyContent:'center',
            color:'var(--text3)', fontSize:'11px' }}, 'Loading DT history…')
        : rows.length === 0
        ? div({ style:{ flex:1, display:'flex', alignItems:'center', justifyContent:'center',
            color:'var(--text3)', fontSize:'11px', textAlign:'center', padding:'0 24px' }},
            'No DT data found for this window — checked qsr_daily_activity, LifeLenz DAR, and the dar_rows manual upload; none have rows here')
        : div({ style:{ flex:1, overflowY:'auto', padding:'12px 16px', display:'flex',
            flexDirection:'column', gap:14 }},

            // End-user-facing gate (owner report, live, 2026-12-13, same dispatch that gated the
            // identical sentence in signals.js's HourlyDetail) -- internal pipeline commentary,
            // admin/developer-only. See canSeePipelineDetail (engine/permissions.js). The "—"
            // cells themselves render unaffected either way.
            fallbackSrcs.size > 0 && canSeePipelineDetail(userRole, isDeveloper) && div({ style:{ fontSize:'10px', color:'var(--text3)',
              background:'var(--surf2)', border:'.5px solid var(--bdr)', borderRadius:'var(--r)',
              padding:'7px 10px' }},
              "QSRSoft's own DAR pull has been paused since 2026-11-16 (compliance) — some hours in this window are sourced from " +
              [fallbackSrcs.has('lifelenz') && 'LifeLenz DAR', fallbackSrcs.has('manual') && 'the manual DAR upload']
                .filter(Boolean).join(' and ') +
              ' instead. Product Sales, Transactions, and (DT/FC' + (fallbackSrcs.has('lifelenz') ? '/Kitchen' : '') +
              ' only) Avg speed are real; DT Parked%, Punch/Need, and 2nd Side Usage aren\'t tracked by either fallback and show as "—".'),

            // ── HME Cloud DT timer (today, separate source) ───────
            h(HmeTodayStrip, { hmeRows, activeLocs }),

            // ── Summary cards ─────────────────────────────────────
            div({ style:{ display:'flex', gap:10, flexWrap:'wrap' }},
              h(SummaryCard, { label:`District Avg ${shortLabel}`, value:fmtDT(districtAvg),
                color:dtColor(districtAvg, bands.green, bands.amber), sub:`${totalTrans.toLocaleString()} transactions` }),
              bestStore  && h(SummaryCard, { label:'Fastest Store',  value:sName(bestStore.loc),  color:'#10b981', sub:fmtDT(bestStore.avg)  }),
              worstStore && h(SummaryCard, { label:'Needs Attention', value:sName(worstStore.loc), color:'#ef4444', sub:fmtDT(worstStore.avg) }),
              bestDp     && h(SummaryCard, { label:'Fastest Daypart', value:bestDp.label,           color:'#10b981', sub:fmtDT(bestDp.avg)     }),
              worstDp    && h(SummaryCard, { label:'Slowest Daypart', value:worstDp.label,          color:'#ef4444', sub:fmtDT(worstDp.avg)    }),
            ),

            // ── Speed of Service by station ───────────────────────
            // Where the bottleneck is: DT window vs front counter vs kitchen make-line vs
            // beverage. Each station on its own scale. Dispatch #128 Part 3 -- these boxes are
            // now the panel's station SELECTOR (click to switch DT/FC/Kitchen/Beverage; the
            // selected one drives Store Ranking + the trend/daypart charts below), not static
            // avg boxes with nothing to click into. Each carries a Part 2 gauge against the
            // scope-averaged per-store target for that station (real target for DT/FC/Kitchen,
            // the flagged "(default)" fallback band for Beverage).
            div({ style:{ background:'var(--surf2)',
              border:'.5px solid var(--bdr)', borderRadius:'var(--r)', padding:'10px 12px' }},
              div({ style:{ fontSize:'10px', fontWeight:800, color:'var(--text)', marginBottom:8 }},
                'Speed of Service by Station — click a station to drill in'),
              div({ style:{ display:'flex', gap:10, flexWrap:'wrap' }},
                ...stationData.map(s => {
                  const sBands = scopeBands(s.key, activeLocs);
                  const selected = station === s.key;
                  return div({ key:s.key, onClick:()=>setStation(s.key), role:'button', tabIndex:0,
                    onKeyDown:e=>{ if (e.key==='Enter'||e.key===' ') setStation(s.key); },
                    style:{ flex:'1 1 130px', minWidth:130, cursor:'pointer',
                      background:'var(--surf)', borderRadius:'var(--r)', padding:'8px 10px',
                      border: selected ? '1.5px solid #60a5fa' : '.5px solid var(--bdr)' }},
                    div({ style:{ fontSize:'9px', color: selected ? '#60a5fa' : 'var(--text3)', fontWeight:700,
                      textTransform:'uppercase', letterSpacing:'.4px', marginBottom:3 }},
                      s.icon + ' ' + s.label),
                    div({ style:{ fontSize:'17px', fontWeight:800, fontFamily:'var(--mono)',
                      color: dtColor(s.avg, sBands.green, sBands.amber), marginBottom:4 }},
                      s.avg != null ? fmtDT(s.avg) : '—'),
                    h(StationGauge, { value:s.avg, green:sBands.green, amber:sBands.amber, hasTarget:sBands.hasTarget }),
                    div({ style:{ fontSize:'8px', color:'var(--text3)', marginTop:3 }},
                      s.cnt > 0 ? s.cnt.toLocaleString() + ' orders' : 'no data')
                  );
                })
              )
            ),

            // ── Weekly trend chart ────────────────────────────────
            (() => {
              const modeBtn = (m, lbl) => btn({ onClick:()=>setTrendMode(m),
                style:{ padding:'2px 9px', fontSize:'8.5px', fontWeight:700, borderRadius:5, cursor:'pointer',
                  border:'1px solid var(--bdr)', background: trendMode===m ? '#60a5fa' : 'var(--surf)',
                  color: trendMode===m ? '#08121f' : 'var(--text3)' }}, lbl);
              const modeSub = trendMode==='avg' ? `${trendLabel} weighted avg`
                : trendMode==='store' ? 'one line per store in scope'
                : 'one line per patch';
              return div({ style:{ background:'var(--surf2)', border:'.5px solid var(--bdr)', borderRadius:'var(--r)', padding:'10px 12px' }},
                div({ style:{ display:'flex', alignItems:'center', gap:8, marginBottom:6, flexWrap:'wrap' }},
                  div({ style:{ fontSize:'10px', fontWeight:800, color:'var(--text)' }}, `Weekly ${shortLabel} Trend (${rangeLabel})`),
                  span({ style:{ fontSize:'8px', color:'var(--text3)' }}, modeSub),
                  div({ style:{ display:'flex', gap:4, marginLeft:'auto' }},
                    modeBtn('avg', 'Avg'), modeBtn('store', 'By store'), modeBtn('patch', 'By patch'))),
                h(DtTrendChart, { rows, activeLocs, label: trendLabel, mode: trendMode, station }),
              );
            })(),

            // ── Daypart bar chart ─────────────────────────────────
            div({ style:{ background:'var(--surf2)', border:'.5px solid var(--bdr)', borderRadius:'var(--r)',
              padding:'10px 12px' }},
              div({ style:{ fontSize:'10px', fontWeight:800, color:'var(--text)', marginBottom:6 }},
                `Avg ${shortLabel} by Daypart`),
              h(DtDaypartChart, { daypartData, green:null, amber:null, stationShort:shortLabel }), // dayparts are not total-day: no matching target, ungraded
            ),

            // ── Store table + Hour breakdown ──────────────────────
            div({ style:{ display:'flex', gap:12, alignItems:'flex-start', flexWrap:'wrap' }},

              // Store ranking table
              // Dispatch #110 item 1 -- was flex:'2 1 400px' / By Hour flex:'1 1 220px' (a ~2:1
              // split). By Hour now carries two bars per row (Avg DT + Trans) instead of one, so
              // it needs more room; rebalanced to a ~3:2 split rather than the old ~2:1.
              div({ style:{ flex:'3 1 380px', background:'var(--surf2)', border:'.5px solid var(--bdr)',
                borderRadius:'var(--r)', overflow:'hidden', overflowX: storeViewMode === 'table' ? 'auto' : 'visible' }},
                div({ style:{ padding:'8px 12px', borderBottom:'.5px solid var(--bdr)',
                  display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }},
                  div({ style:{ fontSize:'10px', fontWeight:800, color:'var(--text)' }},
                    `Store Ranking — ${shortLabel} — ${sorted.length} stores`),
                  div({ style:{ display:'flex', gap:2, marginLeft:'auto', background:'var(--surf)',
                    borderRadius:20, padding:2, border:'.5px solid var(--bdr)' }},
                    ...['table', 'lane'].map(v => btn({
                      key:v, onClick:()=>setStoreViewMode(v),
                      style:{ fontSize:'9px', fontWeight:700, padding:'3px 10px', borderRadius:18,
                        border:'none', cursor:'pointer',
                        background: storeViewMode===v ? '#60a5fa' : 'transparent',
                        color: storeViewMode===v ? '#08121f' : 'var(--text3)' },
                    }, v === 'table' ? 'Table' : '🚗 Lane'))),
                ),
                storeViewMode === 'lane'
                  ? div({ style:{ padding:'12px' }}, h(DriveThruLane, { sorted, station, activeLocs }))
                  : h('table', { style:{ width:'max-content', minWidth:'100%', borderCollapse:'collapse' }},
                  h('thead', null,
                    h('tr', null,
                      h('th', { style:{ ...thS('name'), textAlign:'left', cursor:'default' }}, 'Store'),
                      h('th', { style:thS('avg'),   onClick:()=>thClick('avg')   },
                        `Avg ${shortLabel} ` + (sortCol==='avg'   ? (sortDir===1?'↑':'↓') : '')),
                      h('th', { style:thS('trans'), onClick:()=>thClick('trans') },
                        'Trans '  + (sortCol==='trans' ? (sortDir===1?'↑':'↓') : '')),
                      h('th', { style:thS('trend'), onClick:()=>thClick('trend') },
                        'Trend '  + (sortCol==='trend' ? (sortDir===1?'↑':'↓') : '')),
                    )
                  ),
                  h('tbody', null,
                    ...sorted.map(s => {
                      // Dispatch #128 Part 2 -- this store's OWN target (tOepe/tR2p/tKvst),
                      // not the flat district constant. hasTarget:false (Beverage, or a store
                      // missing the field) falls back to the flat band and flags it visually.
                      const sBands = stationBands(station, s.loc);
                      const trendStr = s.trend == null ? '—'
                        : (s.trend < 0 ? '▲ ' : '▼ ') + Math.abs(s.trend).toFixed(1) + 's';
                      const trendColor = s.trend == null ? 'var(--text3)'
                        : s.trend < -5 ? '#10b981' : s.trend > 5 ? '#ef4444' : 'var(--text3)';
                      const trendTitle = s.trend == null ? '' : s.trend < 0
                        ? `${Math.abs(s.trend).toFixed(1)}s faster vs first half of period`
                        : `${Math.abs(s.trend).toFixed(1)}s slower vs first half of period`;
                      return h('tr', { key:s.loc, style:{ borderTop:'.5px solid var(--bdr)', background:dtBg(s.avg, sBands.green, sBands.amber) }},
                        h('td', { style:{ padding:'5px 10px', fontSize:'10px', color:'var(--text)', fontWeight:600 }},
                          sName(s.loc)),
                        h('td', { style:{ padding:'5px 10px', fontSize:'10px', textAlign:'right' }},
                          div({ style:{ display:'flex', alignItems:'center', justifyContent:'flex-end', gap:6 }},
                            h(StationGauge, { value:s.avg, green:sBands.green, amber:sBands.amber, hasTarget:sBands.hasTarget, width:56 }),
                            span({ style:{ fontWeight:700, color:dtColor(s.avg, sBands.green, sBands.amber),
                              fontVariantNumeric:'tabular-nums' }}, fmtDT(s.avg)),
                          )
                        ),
                        h('td', { style:{ padding:'5px 10px', fontSize:'9px', textAlign:'right',
                          color:'var(--text3)' }}, s.trans.toLocaleString()),
                        h('td', { style:{ padding:'5px 10px', fontSize:'9px', textAlign:'right',
                          color:trendColor }, title:trendTitle }, trendStr),
                      );
                    })
                  )
                )
              ),

              // Hour-of-day breakdown
              div({ style:{ flex:'2 1 300px', background:'var(--surf2)', border:'.5px solid var(--bdr)',
                borderRadius:'var(--r)', overflow:'hidden', overflowX:'auto' }},
                div({ style:{ padding:'8px 12px', borderBottom:'.5px solid var(--bdr)',
                  fontSize:'10px', fontWeight:800, color:'var(--text)' }}, `By Hour — ${shortLabel} — ` + trendLabel,
                  span({ style:{ marginLeft:8, fontSize:'8px', fontWeight:400, color:'var(--text3)' }}, 'not graded: no hourly target exists')),
                h('table', { style:{ width:'max-content', minWidth:'100%', borderCollapse:'collapse' }},
                  h('thead', null,
                    h('tr', null,
                      h('th', { style:{ ...thS('hour'), textAlign:'left', cursor:'default' }}, 'Hour'),
                      h('th', { style:thS('hour_avg') }, `Avg ${shortLabel}`),
                      h('th', { style:thS('hour_cnt') }, 'Trans'),
                    )
                  ),
                  h('tbody', null,
                    ...hourData.map(r =>
                      h('tr', { key:r.slot, style:{ borderTop:'.5px solid var(--bdr)' }},
                        h('td', { style:{ padding:'4px 10px', fontSize:'9px', color:'var(--text3)' }}, r.label),
                        // Dispatch #110 item 1 -- Avg bar, matching the existing trans bar's
                        // treatment (same hand-rolled <div> sizing convention + dtColor fill).
                        // Colored against the scope band (bands), not per-store -- this table
                        // aggregates every store in scope, so no single target applies.
                        h('td', { style:{ padding:'4px 6px 4px 0', fontSize:'9px', textAlign:'right' }},
                          div({ style:{ display:'flex', alignItems:'center', justifyContent:'flex-end', gap:4 }},
                            span({ style:{ fontWeight:700, color:dtColor(r.avg, null, null), fontVariantNumeric:'tabular-nums' }},
                              fmtDT(r.avg)),
                            div({ style:{ height:6, width:Math.round(r.avg / maxAvg * 60),
                              background:withAlpha(dtColor(r.avg, null, null), '66'), borderRadius:2, flexShrink:0 }}),
                          )
                        ),
                        h('td', { style:{ padding:'4px 6px 4px 0', fontSize:'8px', textAlign:'right' }},
                          div({ style:{ display:'flex', alignItems:'center', justifyContent:'flex-end', gap:4 }},
                            span({ style:{ color:'var(--text3)' }}, r.trans.toLocaleString()),
                            div({ style:{ height:6, width:Math.round(r.trans / maxTrans * 60),
                              background:dtColor(r.avg, null, null)+'66', borderRadius:2, flexShrink:0 }}),
                          )
                        ),
                      )
                    )
                  )
                )
              ),
            ),

            // Footer note
            div({ style:{ fontSize:'7.5px', color:'var(--text3)', paddingTop:4 }},
              `DT = order at speaker to food delivery, minus parked/held time (oepeSeconds — the ` +
              `same reconciled formula tOepe is calibrated against, #183/#185). FC/Kitchen/Beverage ` +
              `= sum(station untilserve) / sum(station trans_cnt) / 1000 seconds. Green/amber/red ` +
              `bands are each store's own target (tOepe/tR2p/tKvst) +40s amber buffer; Beverage has ` +
              `no target yet and shows a dashed "(default)" band. Weekly trend aggregates Mon–Sun. ` +
              `Store trend = 2nd half of period vs 1st half (▲ faster, ▼ slower).`
            ),
          )
  );
}
