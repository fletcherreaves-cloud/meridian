// @ts-nocheck
import * as React from 'react';
import { SearchInput } from '../components/SearchInput.js';
import { Chart } from 'chart.js/auto';
import { addD, addDR, dKey, fmtDI, sodOf } from '../utils/date.js';
import { businessDate } from '../engine/swing-feed.js';
import { DEFAULT_TARGETS, DOW_BASE, STORE_COORDS, STORE_NAMES, sName, sNameC, EVENT_TYPES, INV_ORG_COORDS, supervisorOf, supervisorGroups, getStoreOrg, operatorOf, activeStoreLocs } from '../constants.js';
import { storeTownState } from '../engine/locality.js';
import { buildGroupSections, summarizeGroup, addLocationGroup, updateLocationGroup, removeLocationGroup } from '../engine/location-groups.js';
import { LocationGroupPicker } from '../components/LocationGroupPicker.js';
import { InfoIcon, fetchWx, getForecastWeather, gcCrossCheck, locRows, _wxCache } from '../engine/forecast.js';
import { computeSmartTarget, peerBaselinesFor } from '../engine/smart-targets-model.js';
import { robustBaseline, dollarWeightedRatio, median as _median } from '../utils/stats.js';
import { matchedVsLY, lyQuality } from '../engine/vs-ly.js';
import { metricAvg, metricRate, metricSeries as _msSeries, ensureLazyFill, ensureLazyFillWide } from '../engine/metric-source.js';
import { diagnoseMiss, lookupMissEvent, CauseLinks } from '../engine/why.js';
import { resolveLaborTarget } from '../engine/labor-basis.js';
import { reportRender as _traceRender } from '../utils/click-trace.js';
import { TH, f$, fPct, fP, fN, grade, gLbl, gCol, escapeHtml as esc, fmtCompact$ } from '../utils/fmt.js';
import { targetBasisLabel } from '../engine/targets-by-date.js';
import { ymKey, loadTargetsV2, saveTargetsV2, migrateTargetsToV2 } from '../engine/monthly-targets-v2.js';
import { lastPriceChangeByStore } from '../engine/price-events.js';
import { TOL_METRICS, TOL_SPEC, tolValuesForLoc, tolFobMonthly, tolMergedTarget, tolStatus, tolDirectionFor, TOL_STATUS_COLOR, TOL_STATUS_ICON } from '../engine/tolerance-status.js';
import { aggregateAutoPeaks } from '../engine/daypart-peaks.js';
import { worstStream, staleSentence, STREAMS } from '../engine/stream-freshness.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { DateRangeControl, DATE_RANGE_PRESETS, isValidCustomRange, LocationSelector, buildLocationHierarchy, locationSelectorLocs } from '../components/PanelControls.js';
import { ReportExportMenu } from '../components/ReportExportMenu.js';
import { printHtml } from '../utils/print-html.js';
// Dispatch #203 -- LeaderboardPanel (below) merges Rankings/Record Days/Top-Bottom Performers
// into one panel with three modes, so this file pulls in the other two's content components.
import { RecordDayTab } from './record-day.js';
import { TopBottomTab } from './top-bottom-performers.js';
import { callSageOnce } from '../lib/sage-client.js';
import { loadCustomLocationGroups, saveCustomLocationGroups } from '../lib/supabase.js';

const {useState, useEffect, useCallback, useMemo, useRef} = React;
const h    = React.createElement;
const div  = (props, ...c) => h('div',    props, ...c);
const span = (props, ...c) => h('span',   props, ...c);
const btn  = (props, ...c) => h('button', props, ...c);
const inp  = (props)       => h('input',  props);
const sel  = (props, ...c) => h('select', props, ...c);
const opt  = (props, ...c) => h('option', props, ...c);
const td   = (props, ...c) => h('td',    props, ...c);
const th   = (props, ...c) => h('th',    props, ...c);
const tr   = (props, ...c) => h('tr',    props, ...c);
const tbl  = (props, ...c) => h('table', props, ...c);

async function fetchForecastWeather(loc) {
  const coord = STORE_COORDS[loc];
  if(!coord) return;
  // Cache for 3 hours - refresh to catch new forecast windows
  const cacheKey='_fetched_'+loc+'_'+new Date().toISOString().slice(0,13);
  if(_wxCache[cacheKey]) return;
  _wxCache[cacheKey]=true;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coord.lat}&longitude=${coord.lon||coord.lng}`
      + `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,windspeed_10m_max,precipitation_hours`
      + `&temperature_unit=fahrenheit&windspeed_unit=mph&precipitation_unit=inch`
      + `&forecast_days=16&timezone=America%2FChicago`;
    const res = await fetch(url);
    if(!res.ok) return;
    const data = await res.json();
    const {time,temperature_2m_max,temperature_2m_min,precipitation_sum,windspeed_10m_max,precipitation_hours} = data.daily||{};
    if(!time) return;
    time.forEach((dateStr,i)=>{
      const key = loc+'_'+dateStr;
      const _fwEntry = {
        tmax:  Math.round(temperature_2m_max[i]||0),
        tmin:  Math.round(temperature_2m_min[i]||0),
        rain:  +(precipitation_sum[i]||0).toFixed(2),
        wmax:  Math.round(windspeed_10m_max[i]||0),
        rnum:  Math.round(precipitation_hours[i]||0)/5,
        source:'forecast'
      };
      _wxCache[key] = _fwEntry;
    });
  } catch(e) { console.warn('Weather fetch failed for '+loc+':', e.message); }
}

// ── Yearly targets ──────────────────────────────────────────────────
// Dispatch #107 Part 3: this file used to carry its own manual, localStorage-only
// yearly-target editor here (mf_targets_yearly_* keys — getYearlyStorageKey/
// loadYearlyTargets/saveYearlyTargets/setYearlyTarget/getYearlyTarget/
// exportYearlyTargets, plus MonthlyTargetManager's "🏆 Yearly Goals" mode below).
// RETIRED, not wired in. Two things made it a dead end rather than a second real
// system worth keeping:
//   1. Nothing downstream ever read it. mergedTargetsForLoc (review-engine.js) reads
//      DEFAULT_TARGETS < ds.targets (the real yearly workbook, now Supabase-backed —
//      Part 1) < ds.monthlyTargets. This editor's only effect was its own "Apply as
//      Monthly Defaults" button, which copied its localStorage bucket into the
//      *separate* legacy mf_targets_v2 monthly store — never into ds.targets, never
//      into the real monthly_targets Supabase table.
//   2. Its field set (TARGET_FIELDS_CATS — OEPE/TPPH/KVS/Park/R2P/labor/T-Reds/
//      promos/cash-controls/FOB) is the MONTHLY operational field taxonomy, not the
//      real yearly workbook's categories (Voice OSAT/EAD/B2B, 1-800 Contacts,
//      Digital App/McDelivery, staffing/headcount/turnover — see YEARLY_CATS in
//      yearly-projections.js). Keeping a "Yearly" editor with a different, and
//      overlapping-but-incomplete, field vocabulary right next to the real one would
//      have been actively confusing, not just redundant.
// The owner's own repeated re-uploads of the real workbook are the signal that the
// bulk upload is the intended source of truth for yearly targets, not per-field
// manual entry — matching Part 1/2's fix. Retiring this also frees the
// loadYearlyTargets/saveYearlyTargets names for the real Supabase-backed functions
// (src/lib/supabase.js) without a collision. Full reasoning in
// memory/dispatch-107.md's Resolution section.

// MONTHLY TARGETS v2 — Per-month versioned target system (Option C)
// Storage: localStorage 'mf_targets_v2': { 'YYYY-MM': { loc: {targets} } }
// ymKey/loadTargetsV2/saveTargetsV2/migrateTargetsToV2 moved to engine/monthly-targets-v2.js
// (#232 Finding 3) — App.js needs them unconditionally at startup, and they were the only thing
// keeping this whole file pinned into the entry chunk. Imported back above so the rest of this
// file's targets functions keep working unchanged.

// Get targets for a specific year-month string (e.g. '2026-05')
// Falls back to the most recent prior month that has targets, then DEFAULT_TARGETS
function getMonthTargets(ym, loc, defaultFallback) {
  const v2 = loadTargetsV2();
  // Try the exact month
  if (v2[ym] && v2[ym][loc]) return {...(defaultFallback||{}), ...v2[ym][loc]};
  // Try prior months in reverse order
  const months = Object.keys(v2).filter(k=>k<=ym).sort().reverse();
  for (const m of months) {
    if (v2[m] && v2[m][loc]) return {...(defaultFallback||{}), ...v2[m][loc]};
  }
  return defaultFallback || {};
}

// Get targets appropriate for a specific date
function getTargetsForDate(date, loc, defaultFallback) {
  return getMonthTargets(ymKey(date), loc, defaultFallback);
}

// Set targets for a specific month (merges with existing)
function setMonthTargets(ym, loc, fields) {
  const v2 = loadTargetsV2();
  if (!v2[ym]) v2[ym] = {};
  v2[ym][loc] = {...(v2[ym][loc]||{}), ...fields};
  saveTargetsV2(v2);
}

// Copy one month's targets to another (or all months)
function copyMonthTargets(fromYm, toYm, locs) {
  const v2 = loadTargetsV2();
  const fromData = v2[fromYm] || {};
  if (!v2[toYm]) v2[toYm] = {};
  (locs||Object.keys(fromData)).forEach(loc=>{
    if (fromData[loc]) v2[toYm][loc] = {...fromData[loc]};
  });
  saveTargetsV2(v2);
}

// Lock/unlock a month (locked months show warning before editing)
function toggleMonthLock(ym) {
  const v2 = loadTargetsV2();
  if (!v2[ym]) v2[ym] = {};
  v2[ym]._locked = !v2[ym]._locked;
  saveTargetsV2(v2);
  return v2[ym]._locked;
}

// Export all monthly targets as JSON
function exportTargetsV2() {
  return JSON.stringify(loadTargetsV2(), null, 2);
}

// Get available months that have targets set
function getTargetMonths() {
  const v2 = loadTargetsV2();
  return Object.keys(v2).filter(k=>!k.startsWith('_')).sort().reverse();
}

const PEAK_SLICES = {
  '7am-9am':'breakfast','7am - 9am':'breakfast','breakfast':'breakfast',
  '11am-2pm':'lunch','11am - 2pm':'lunch','lunch':'lunch',
  '5pm-7pm':'dinner','5pm - 7pm':'dinner','dinner':'dinner'
};
function normSlice(s){return PEAK_SLICES[s.toLowerCase().trim()]||s.toLowerCase().replace(/\s/g,'');}

// `explicitRange` (mass-review notes 70, 2026-10-13) — {s,e} Date/ISO-string pair from the
// 3 Peaks tab's own DateRangeControl. When given, it's used verbatim (inclusive both ends,
// no "need ≥3 rows or fall back to all" relaxation — an explicit pick is intentional, unlike
// the wb-trailing-window default below) instead of the wb-based trailing cutoff.
function analyzePeaks(peakSvcRows, peakSalesRows, loc, wb, explicitRange) {
  // Use all available data for this location — no arbitrary date cutoff
  // so loaded historical files are always visible
  const locStr = String(loc||'').trim();
  const svcRows  = peakSvcRows.filter(r=>String(r.loc||'').trim()===locStr);
  const salesRows= peakSalesRows.filter(r=>String(r.loc||'').trim()===locStr);
  let svcR, salesR;
  if (explicitRange && explicitRange.s && explicitRange.e) {
    const s = new Date(explicitRange.s), e = new Date(explicitRange.e);
    e.setHours(23,59,59,999);
    svcR   = svcRows.filter(r=>r.date>=s&&r.date<=e);
    salesR = salesRows.filter(r=>r.date>=s&&r.date<=e);
  } else {
    // Prefer recent wb weeks if we have enough data, otherwise use all
    const cut = new Date(Date.now()-(wb||6)*7*86400000);
    svcR  = svcRows.filter(r=>r.date>=cut).length  >= 3 ? svcRows.filter(r=>r.date>=cut)  : svcRows;
    salesR= salesRows.filter(r=>r.date>=cut).length>= 3 ? salesRows.filter(r=>r.date>=cut): salesRows;
  }
  const slices=['breakfast','lunch','dinner'];
  const result={};
  for(const sl of slices){
    const sv=svcR.filter(r=>normSlice(r.slice)===sl);
    const sa=salesR.filter(r=>normSlice(r.slice)===sl);
    const avg=(arr,field)=>arr.length?arr.reduce((a,r)=>a+(r[field]||0),0)/arr.length:0;
    result[sl]={
      oepe:avg(sv,'oepe'),r2p:avg(sv,'r2p'),kvst:avg(sv,'kvst'),
      parkPct:avg(sv,'parkPct'),dtGC:avg(sv,'dtGC'),
      netSales:avg(sa,'netSales'),gc:avg(sa,'gc'),
      avgCheck:avg(sa,'avgCheck'),tpph:avg(sa,'tpph'),
      count:Math.max(sv.length,sa.length)
    };
  }
  return result;
}

// Auto-first wrapper around analyzePeaks (dispatch 2026-11-16) — prefers the auto-derived
// daypart activity (src/engine/daypart-peaks.js, sourced from the already-pulled HOURLY
// qsr_daily_activity stream) over the manual "3 Peaks" Excel upload (peaksSvcRows/
// peaksSalesRows), per-daypart, per-field. Falls back to the manual data only where the auto
// side has no coverage for this store/daypart (count===0) -- e.g. a store whose hourly stream
// hasn't been pulled far enough back yet. analyzePeaks itself is untouched (same manual-only
// behavior, same existing tests) so this is purely additive.
function autoFirstPeaks(ds, loc, wb, explicitRange) {
  // peaksSvcRows/peaksSalesRows are lazy-loaded (egress audit, 2026-11-20) -- this is the
  // single chokepoint every manual-fallback read of them already goes through, so triggering
  // here (idempotent, metric-source.js dedupes repeat calls) covers every caller without
  // hunting down each one individually.
  ensureLazyFill('peaksSvcRows');
  ensureLazyFill('peaksSalesRows');
  const manual = analyzePeaks(ds?.peaksSvcRows||[], ds?.peaksSalesRows||[], loc, wb, explicitRange);
  let range;
  if (explicitRange && explicitRange.s && explicitRange.e) {
    range = { s: explicitRange.s, e: explicitRange.e };
  } else {
    range = { s: new Date(Date.now()-(wb||6)*7*86400000), e: new Date() };
  }
  const auto = aggregateAutoPeaks(ds?.daypartActivityRows||[], loc, range);
  const hasAuto = Object.values(auto).some(d=>d.count>0);
  if (!hasAuto) return manual;
  const out = {};
  for (const sl of ['breakfast','lunch','dinner']) {
    const a = auto[sl], m = manual[sl];
    out[sl] = a.count>0
      ? { oepe:a.oepe||m.oepe, r2p:a.r2p||m.r2p, kvst:a.kvst||m.kvst, parkPct:a.parkPct||m.parkPct,
          dtGC:a.dtGC||m.dtGC, netSales:a.netSales||m.netSales, gc:a.gc||m.gc,
          avgCheck:a.avgCheck||m.avgCheck, tpph:a.tpph||m.tpph, count:a.count }
      : m;
  }
  return out;
}

function mdToNodes(text){
  if(!text) return [];
  const lines=text.split('\n');
  const nodes=[];
  let inList=false;
  let listItems=[];
  const flushList=()=>{
    if(listItems.length){
      nodes.push(h('ul',{style:{margin:'4px 0 8px 0',paddingLeft:18}},
        listItems.map((li,i)=>h('li',{key:i,style:{fontSize:'10px',color:'var(--text)',
          lineHeight:1.6,marginBottom:2}},inlineFormat(li)))
      ));
      listItems=[]; inList=false;
    }
  };
  const inlineFormat=(s)=>{
    // Bold **text** and **Priority X:** patterns
    const parts=s.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((p,i)=>{
      if(p.startsWith('**')&&p.endsWith('**'))
        return h('strong',{key:i,style:{color:'var(--text)',fontWeight:700}},p.slice(2,-2));
      return p;
    });
  };
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    const trimmed=line.trim();
    if(!trimmed){flushList();if(nodes.length)nodes.push(h('div',{key:'sp'+i,style:{height:4}}));continue;}
    // H1 #
    if(/^#\s/.test(trimmed)){flushList();nodes.push(h('div',{key:i,style:{fontSize:'13px',fontWeight:800,color:'var(--amber)',marginBottom:6,marginTop:10,borderBottom:'.5px solid var(--bdr)',paddingBottom:4}},trimmed.replace(/^#+\s*/,'')));continue;}
    // H2 ##
    if(/^##\s/.test(trimmed)){flushList();nodes.push(h('div',{key:i,style:{fontSize:'11px',fontWeight:700,color:'var(--text)',marginBottom:4,marginTop:10}},trimmed.replace(/^#+\s*/,'')));continue;}
    // H3 ###
    if(/^###\s/.test(trimmed)){flushList();nodes.push(h('div',{key:i,style:{fontSize:'10px',fontWeight:700,color:'var(--amber)',marginBottom:3,marginTop:8,letterSpacing:'.3px',textTransform:'uppercase'}},trimmed.replace(/^#+\s*/,'')));continue;}
    // Bullets - or *
    if(/^[-*]\s/.test(trimmed)){
      inList=true;
      listItems.push(trimmed.replace(/^[-*]\s/,''));
      continue;
    }
    // Numbered list 1. 2. etc
    if(/^\d+\.\s/.test(trimmed)){
      inList=true;
      listItems.push(trimmed.replace(/^\d+\.\s/,''));
      continue;
    }
    // Horizontal rule ---
    if(/^---+$/.test(trimmed)){flushList();nodes.push(h('div',{key:i,style:{height:1,background:'var(--bdr)',margin:'8px 0'}}));continue;}
    // Bold-only lines (action headers like **Priority 1:**)
    if(/^\*\*.*\*\*:?$/.test(trimmed)){
      flushList();
      nodes.push(h('div',{key:i,style:{fontSize:'10px',fontWeight:700,color:'var(--amber)',marginTop:8,marginBottom:2}},trimmed.replace(/\*\*/g,'')));
      continue;
    }
    // Regular paragraph
    flushList();
    nodes.push(h('p',{key:i,style:{fontSize:'10px',color:'var(--text2)',lineHeight:1.7,margin:'0 0 4px 0'}},inlineFormat(trimmed)));
  }
  flushList();
  return nodes;
}

// SECTION 9: CHART WRAPPERS
function useChart(canvasRef, buildFn, deps) {
  const chartRef = useRef(null);
  useEffect(() => {
    if(!canvasRef.current) return;
    if(chartRef.current) { chartRef.current.destroy(); chartRef.current = null; }
    try { chartRef.current = buildFn(canvasRef.current); }
    catch(e) { console.warn('Chart error:', e); }
    return () => { if(chartRef.current) { chartRef.current.destroy(); chartRef.current = null; } };
  }, deps); // eslint-disable-line
}

const TT = {backgroundColor:'#1a2332',titleColor:'#e2e8f0',bodyColor:'#94a3b8',borderColor:'#1e2d3d',borderWidth:1};
const AX = {ticks:{color:'#64748b',font:{size:9}},grid:{color:'rgba(255,255,255,.04)'}};
const LEG = {position:'bottom',labels:{color:'#94a3b8',boxWidth:10,font:{size:10}}};

// Matches each dayRows row to LifeLenz's own forecast for the same (loc, date) out of
// ds.schedRows — already loaded app-wide (App.js's loadLifeLenzSchedule()), no new fetch.
// Same lookup convention as lifelenz.js's computeLifeLenzAdjustment/runAccuracy (String(loc)
// + dKey(date) match on fcstSales/adjFcstSales) — that panel's own "Accuracy" mode already
// treats ds.schedRows as the reference LifeLenz number for PAST dates too (not the lead-time-
// matched lifelenz_forecast_captures table, which has no UI consumer yet), so this overlay is
// consistent with the one existing precedent rather than inventing a new convention.
function lifeLenzSeries(dayRows, schedRows, loc) {
  if(!schedRows||!schedRows.length||!loc) return null;
  const byDk = new Map();
  schedRows.forEach(r=>{ if(String(r.loc)===String(loc)&&r.date) byDk.set(dKey(r.date), r); });
  let anyPast = false, anyVal = false;
  const data = dayRows.map(r=>{
    const row = byDk.get(dKey(r.date));
    const v = row ? (row.adjFcstSales>0?row.adjFcstSales:row.fcstSales) : null;
    if(v>0){ anyVal = true; if(!r.isFuture) anyPast = true; return Math.round(v); }
    return null;
  });
  return anyVal ? {data, anyPast} : null;
}

// Generalized backtest-stats compute, extracted from ForecastTable (dispatch 2026-11-05, LifeLenz
// forecast toggle) so the SAME math can grade either forecast source off one function instead of
// two hand-duplicated copies ("check whether a helper exists before writing one" — in this case,
// the existing inline IIFE already WAS the helper, just not parametrized yet). `rows` must already
// carry the forecast value to grade under `.forecast` (ForecastTable builds two such row sets —
// one with the engineered model's own r.forecast untouched, one with r.forecast swapped to the
// LifeLenz number via lifeLenzBacktestRows below) plus `.actual` and `.pass`. Behavior for the
// engineered/default path is UNCHANGED — same formulas, same >=2-day guard.
function computeBacktestStats(rows) {
  if(!rows || rows.length < 2) return null;
  const errs = rows.map(r=>Math.abs(r.actual-r.forecast)/r.actual);
  const mape = errs.reduce((a,v)=>a+v,0)/errs.length*100;
  const bias = rows.reduce((a,r)=>a+(r.forecast-r.actual)/r.actual,0)/rows.length*100;
  const passRate = rows.filter(r=>r.pass===true).length/rows.length*100;
  const accuracy = Math.max(0,Math.min(100,100-mape));
  const best = rows.reduce((b,r)=>Math.abs(r.actual-r.forecast)<Math.abs(b.actual-b.forecast)?r:b);
  const worst= rows.reduce((b,r)=>Math.abs(r.actual-r.forecast)>Math.abs(b.actual-b.forecast)?r:b);
  return {mape:+mape.toFixed(2),bias:+bias.toFixed(2),passRate:+passRate.toFixed(2),accuracy:+accuracy.toFixed(2),n:rows.length,best,worst};
}

// Builds the actualDays-equivalent row set for the LifeLenz forecast source: same (actual>0,
// forecast>0, not-today-business-day) filter the engineered backtest uses, but reads the forecast
// from each row's precomputed `.lfzForecast` (lifeLenzSeries match, zipped onto weekDays once by
// the caller — no new fetch, same ds.schedRows convention as the Overview tab's overlay) instead
// of the engine's `.forecast`. varPct/pass are RECOMPUTED against the LifeLenz number with the
// same formula forecast.js's engine uses ((actual-forecast)/actual, tolerance from
// settings.tolerance||5) — needed because diagnoseMiss/missCauses and the passRate above both
// read r.varPct/r.pass, and those were computed against the ENGINEERED forecast upstream; without
// this recompute, "Biggest Miss" cause analysis would diagnose a miss that was never graded.
// Keeps the original engineered forecast on `.engForecast` so the chart can overlay it back in.
function lifeLenzBacktestRows(rowsWithLfz, tolerance, todayBiz) {
  return rowsWithLfz.reduce((acc, r) => {
    const fc = r.lfzForecast;
    if(!(fc>0) || !(r.actual>0) || dKey(r.date)===todayBiz) return acc;
    const varPct = (r.actual-fc)/r.actual;
    acc.push({...r, forecast:fc, engForecast:r.forecast, varPct, pass:Math.abs(varPct)<=tolerance});
    return acc;
  }, []);
}

function SalesChart({dayRows, tgt, schedRows, loc}) {
  const ref = useRef(null);
  const lfz = lifeLenzSeries(dayRows, schedRows, loc);
  useChart(ref, canvas => {
    if(!dayRows||!dayRows.length) return null;
    const labels = dayRows.map(r => DOW_BASE[r.date.getDay()]+' '+r.date.toLocaleDateString('en-US',{month:'numeric',day:'numeric'}));
    const datasets = [
      {label:'LY Sales', data:dayRows.map(r=>Math.round(r.lyAdj)||0), backgroundColor:'rgba(100,116,139,.45)', borderColor:'rgba(100,116,139,.7)', borderWidth:.5, order:4},
      {label:'Goal',     data:dayRows.map(r=>Math.round(r.goal)||0),  backgroundColor:'rgba(74,222,128,.15)',  borderColor:'rgba(74,222,128,.5)',  borderWidth:.5, order:3},
      {label:'AI Forecast', data:dayRows.map(r=>Math.round(r.forecast)||0), type:'line', borderColor:'#f59e0b', backgroundColor:'transparent', borderWidth:2.5, pointStyle:'diamond', pointRadius:5, order:1, tension:.3},
      {label:'Actual',   data:dayRows.map(r=>r.actual>0?Math.round(r.actual):null), type:'line', borderColor:'#60a5fa', backgroundColor:'transparent', borderWidth:2, pointRadius:4, order:0, tension:.3, spanGaps:false},
    ];
    if(lfz) datasets.push({label:'LifeLenz Forecast', data:lfz.data, type:'line', borderColor:'#c084fc', backgroundColor:'transparent', borderWidth:2, borderDash:[5,3], pointStyle:'rectRot', pointRadius:3.5, order:2, tension:.3, spanGaps:false});
    return new Chart(canvas, {type:'bar', data:{labels, datasets},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},
      plugins:{legend:LEG, tooltip:{...TT,callbacks:{label:c=>`${c.dataset.label}: $${Math.round(c.raw||0).toLocaleString()}`}}},
      scales:{x:{...AX},y:{...AX,ticks:{...AX.ticks,callback:v=>'$'+Math.round(v/1000)+'K'}}}}});
  }, [dayRows, lfz]);
  return div({},
    div({style:{height:180}}, h('canvas',{ref})),
    lfz&&lfz.anyPast && div({style:{fontSize:'9px',color:'var(--text3)',marginTop:4,lineHeight:1.4}},
      'LifeLenz Forecast on past dates is their most recently reported number for that date (LifeLenz continuously updates it as the date approaches) — not a point-in-time snapshot of what was known in advance.'),
  );
}

function OpsRadar({perf, tgt}) {
  const ref = useRef(null);
  useChart(ref, canvas => {
    const toS=(a,t,low=true)=>(!t||!a)?50:Math.min(100,Math.round((low?t/a:a/t)*100));
    const labels = ['OEPE','TPPH','KVS Time','KVS Usage','DT Parked%','Labor%'];
    const data = [
      toS(perf.oepe,tgt.tOepe), toS(perf.tpph,tgt.tTpph,false),
      toS(perf.kvst,tgt.tKvst), toS(perf.kvsu,tgt.tKvsu,false),
      toS(perf.park,tgt.tPark), toS(Math.abs((perf.laborPct||0)-(resolveLaborTarget(tgt)||0)),.03)
    ];
    return new Chart(canvas, {type:'radar', data:{labels, datasets:[
      {label:'Target', data:[100,100,100,100,100,100], borderColor:'rgba(245,158,11,.3)', backgroundColor:'rgba(245,158,11,.04)', borderWidth:1, pointRadius:0},
      {label:'Actual', data, borderColor:'#60a5fa', backgroundColor:'rgba(96,165,250,.12)', borderWidth:2, pointRadius:4, pointBackgroundColor:'#60a5fa'},
    ]},
    options:{responsive:true,maintainAspectRatio:false,plugins:{legend:LEG,tooltip:{...TT}},
      scales:{r:{backgroundColor:'transparent',angleLines:{color:'rgba(255,255,255,.05)'},grid:{color:'rgba(255,255,255,.07)'},pointLabels:{color:'#94a3b8',font:{size:9}},ticks:{display:false},suggestedMin:0,suggestedMax:100}}}});
  }, [perf, tgt]);
  return div({style:{height:195}}, h('canvas',{ref}));
}

function TrendChart({dayRows}) {
  const ref = useRef(null);
  useChart(ref, canvas => {
    if(!dayRows||!dayRows.length) return null;
    const labels = dayRows.map(r => DOW_BASE[r.date.getDay()]);
    return new Chart(canvas, {type:'bar', data:{labels, datasets:[
      {label:'T2W %', data:dayRows.map(r=>+(r.t2*100).toFixed(2)), backgroundColor:dayRows.map(r=>r.t2>=0?'rgba(74,222,128,.5)':'rgba(244,63,94,.5)'), borderColor:dayRows.map(r=>r.t2>=0?'#4ade80':'var(--crit)'), borderWidth:1},
      {label:'T6W %', data:dayRows.map(r=>+(r.t6*100).toFixed(2)), backgroundColor:dayRows.map(r=>r.t6>=0?'rgba(74,222,128,.25)':'rgba(244,63,94,.25)'), borderColor:dayRows.map(r=>r.t6>=0?'rgba(74,222,128,.5)':'rgba(244,63,94,.5)'), borderWidth:1},
    ]},
    options:{responsive:true,maintainAspectRatio:false,plugins:{legend:LEG,tooltip:{...TT,callbacks:{label:c=>`${c.dataset.label}: ${c.raw}%`}}},
      scales:{x:{...AX},y:{...AX,ticks:{...AX.ticks,callback:v=>v+'%'}}}}});
  }, [dayRows]);
  return div({style:{height:155}}, h('canvas',{ref}));
}

// SECTION 10: FORECAST TABLE
function wxIcon(row, ds, loc) {
  if(!row) return {icon:'—',col:'var(--text3)',tip:''};
  // Historical Mesonet first, then live forecast cache
  const r = (fetchWx(ds, row.date))
            || getForecastWeather(loc||row.loc, row.date);
  const adj = row.wAdj||0;
  const rain = r ? (r.rain||0) : 0;
  const tmax = r ? (r.tmax||0) : 0;
  const rnum = r ? (r.rnum||0) : 0;
  const wmax = r ? (r.wmax||0) : 0;
  const isForecast = r&&r.source==='forecast';
  const suffix = isForecast ? '*' : ''; // asterisk = live forecast data
  if(rain > 1.5) return {icon:'⛈'+suffix, col:'#93c5fd', tip:'Heavy rain'+(isForecast?' (forecast)':'')};
  if(rain > 0.25 && rnum >= 3) return {icon:'🌦'+suffix, col:'#93c5fd', tip:'Intermittent rain'+(isForecast?' (forecast)':'')};
  if(rain > 0.25) return {icon:'🌧'+suffix, col:'#93c5fd', tip:'Rain'+(isForecast?' (forecast)':'')};
  if(wmax > 35) return {icon:'💨'+suffix, col:'#fbbf24', tip:'High wind'+(isForecast?' (forecast)':'')};
  if(tmax > 100) return {icon:'🌡'+suffix, col:'var(--crit)', tip:'Extreme heat'+(isForecast?' (forecast)':'')};
  if(tmax > 0 && tmax < 25) return {icon:'🌨'+suffix, col:'#bfdbfe', tip:'Very cold'+(isForecast?' (forecast)':'')};
  if(tmax >= 65 && tmax <= 85) return {icon:'☀️'+suffix, col:'#fbbf24', tip:'Ideal'+(isForecast?' (forecast)':'')};
  if(adj < -0.03) return {icon:'↓', col:'#f97316', tip:'Weather headwind'};
  if(adj > 0.005) return {icon:'↑', col:'#4ade80', tip:'Weather tailwind'};
  if(isForecast) return {icon:'📡', col:'#a5b4fc', tip:'Forecast loaded'};
  return {icon:'—', col:'var(--text3)', tip:''};
}

// FORECAST ROW — extracted so useState is legal
function ForecastRow({r, di, wi, tgt, ds, loc, settings, userEvents}) {
  const [showTag, setShowTag] = useState(false);
  const [tagLocs, setTagLocs] = useState([loc]);
  // Local weather state: captures async Open-Meteo data for past dates where
  // the Mesonet file may not have coverage. Updates after fetch completes.
  const [localWx, setLocalWx] = useState(null);
  const ev  = userEvents&&userEvents[loc]&&userEvents[loc][dKey(r.date)];
  const et  = ev ? EVENT_TYPES[ev.type] : null;
  // Weather lookup chain: Mesonet file → _wxCache (Open-Meteo) → localWx (async) → forecast API
  const wxR = fetchWx(ds, r.date) || _wxCache[r.loc+'_'+dKey(r.date)] || localWx || (r.isFuture?getForecastWeather(r.loc, r.date):null);
  // For past days without Mesonet coverage: kick off async fetch and re-render when it arrives
  React.useEffect(()=>{
    if(r.isFuture){
      // Future date: try _wxCache first, if empty kick off forecast fetch + re-render
      const fKey = r.loc+'_'+dKey(r.date);
      if(_wxCache[fKey]) return; // already cached — no fetch needed
      const fCoord = STORE_COORDS[r.loc];
      if(!fCoord) return;
      // Fetch 16-day forecast (covers all future rows in one call per store)
      fetchForecastWeather(r.loc).then(()=>{
        const fw = _wxCache[fKey];
        if(fw) setLocalWx(fw); // triggers re-render of this row
      }).catch(()=>{});
      return;
    }
    const key = r.loc+'_'+dKey(r.date);
    if(fetchWx(ds,r.date)||_wxCache[key]) return; // already have data
    if(localWx) return; // already loaded locally
    const dk = dKey(r.date);
    // Fetch single-day historical weather from Open-Meteo archive
    const coord = STORE_COORDS[r.loc];
    if(!coord) return;
    const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${coord.lat}&longitude=${coord.lon||coord.lng}`
      + `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,windspeed_10m_max`
      + `&temperature_unit=fahrenheit&windspeed_unit=mph&precipitation_unit=inch`
      + `&start_date=${dk}&end_date=${dk}&timezone=America%2FChicago`;
    let cancelled = false;
    fetch(url).then(res=>res.ok?res.json():null).then(data=>{
      if(cancelled||!data||!data.daily) return;
      const wx = {
        tmax: Math.round(data.daily.temperature_2m_max[0]||0),
        tmin: Math.round(data.daily.temperature_2m_min[0]||0),
        rain: +(data.daily.precipitation_sum[0]||0).toFixed(2),
        wmax: Math.round(data.daily.windspeed_10m_max[0]||0),
        source: 'open-meteo-hist'
      };
      _wxCache[key] = wx; // populate cache for future renders
      setLocalWx(wx);
    }).catch(()=>{});
    return ()=>{ cancelled=true; };
  },[r.date, r.loc, r.isFuture]);
  const wxSuggest = wxR&&wxR.rain>1.0?'weather':wxR&&(wxR.tmax>100||wxR.tmax<28&&wxR.tmax>0)?'weather':null;
  // Guest Count cross-validation (future days only)
  const gcCheck = (r.isFuture&&r.forecast>0&&ds)
    ? gcCrossCheck(loc,r.date,ds,{...settings,_userEvents:userEvents||{}},r.forecast) : null;
  const hasWxData = wxR&&(wxR.tmax>0||wxR.rain>0||wxR.wmax>0);
  const gc  = v => v>=0?'#4ade80':'var(--crit)';
  const laborCol = (()=>{const _lt=resolveLaborTarget(tgt);if(!r.labor||!_lt)return{color:'#94a3b8',arrow:'',label:'—'};const d=r.labor-_lt;const a=Math.abs(d);const grn=(settings?.laborGreenPct??0.5)/100;const yel=(settings?.laborYellowPct??1.5)/100;const arrow=d>0.001?' ▲':d<-0.001?' ▼':'';if(a<=grn)return{color:'#10b981',arrow,label:'On Target'};if(a<=yel)return{color:'#f59e0b',arrow,label:d>0?'Slightly High':'Slightly Low'};return{color:'#ef4444',arrow,label:d>0?'Over Target':'Under Target'};})();

  return tr({className:r.isFuture?'fut':''},
    // ── Date cell with tagger ──
    td({style:{position:'relative',whiteSpace:'nowrap'}},
      div({style:{display:'flex',alignItems:'center',gap:2}},
        span(null, r.date.toLocaleDateString('en-US',{month:'numeric',day:'numeric'})),
        et&&span({title:et.label+(ev.note?' — '+ev.note:''),style:{fontSize:'10px'}}, et.icon),
        btn({
          style:{background:'none',border:'none',cursor:'pointer',fontSize:'9px',
            color:ev?'var(--amber)':'var(--text3)',padding:'0 1px',opacity:ev?1:.35,lineHeight:1},
          title:'Tag date as event',
          onClick:e=>{e.stopPropagation();setShowTag(s=>!s);if(!showTag)setTagLocs([loc]);}
        }, ev?'✎':'📌'),
        showTag&&div({
          style:{position:'absolute',top:'calc(100% + 2px)',left:0,zIndex:200,
            background:'var(--surf)',border:'.5px solid var(--bdr2)',borderRadius:'var(--rl)',
            padding:'10px 12px',minWidth:280,boxShadow:'0 8px 32px rgba(0,0,0,.5)',fontSize:'10px'},
          onClick:e=>e.stopPropagation()
        },
          div({style:{fontWeight:600,color:'var(--text)',marginBottom:6}},
            '📌 '+r.date.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric'})
          ),
          // Weather tip
          hasWxData&&div({style:{
            fontSize:'9px',color:'#93c5fd',background:'rgba(96,165,250,.08)',
            border:'.5px solid rgba(96,165,250,.2)',borderRadius:3,padding:'4px 7px',marginBottom:7
          }},
            '🌦 ',
            wxR.tmax>0&&span(null,'Hi '+Math.round(wxR.tmax)+'°'),
            wxR.tmin>0&&span({style:{color:'#60a5fa',marginLeft:4}},'Lo '+Math.round(wxR.tmin)+'°'),
            wxR.rain>0.05&&span({style:{marginLeft:4}},wxR.rain.toFixed(2)+'"'),
            wxR.wmax>0&&span({style:{color:'#94a3b8',marginLeft:4}},Math.round(wxR.wmax)+'mph'),
            wxSuggest&&span({style:{color:'#f59e0b',marginLeft:6,fontWeight:600}},'→ likely weather event')
          ),
          !hasWxData&&div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:6}},'No weather data for this date'),
          // Event type picker
          div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:4,fontWeight:600,textTransform:'uppercase',letterSpacing:'.3px'}},'Event type:'),
          div({style:{display:'flex',flexWrap:'wrap',gap:3,marginBottom:8}},
            Object.entries(EVENT_TYPES).map(([k,v])=>
              btn({key:k,
                style:{fontSize:'9px',padding:'2px 8px',borderRadius:3,cursor:'pointer',
                  border:'.5px solid '+v.color+'66',
                  background:ev&&ev.type===k?v.bg+'44':'transparent',
                  color:v.color,fontWeight:ev&&ev.type===k?700:400},
                onClick:()=>{
                  const defNote = wxSuggest===k&&wxR
                    ? 'Weather: '+(wxR.tmax?Math.round(wxR.tmax)+'°F ':'')+(wxR.rain>0.05?wxR.rain.toFixed(2)+'"':'')+( wxR.wmax>25?' '+Math.round(wxR.wmax)+'mph wind':'')
                    : (ev&&ev.note)||'';
                  const note = prompt('Add a note (optional):', defNote)||defNote;
                  document.dispatchEvent(new CustomEvent('mf_tag_event_multi',{
                    detail:{locs:tagLocs, date:r.date, type:k, note}
                  }));
                  setShowTag(false); setTagLocs([loc]);
                }
              }, v.icon+' '+v.label)
            )
          ),
          // Multi-store picker
          div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:3,fontWeight:600}},'Apply to stores:'),
          div({style:{display:'flex',flexWrap:'wrap',gap:2,maxHeight:60,overflowY:'auto',marginBottom:7}},
            activeStoreLocs(Object.keys(DEFAULT_TARGETS)).map(l=>{
              const selected = tagLocs.includes(l);
              return btn({key:l,
                style:{fontSize:'8px',padding:'1px 5px',borderRadius:3,cursor:'pointer',
                  border:'.5px solid var(--bdr)',
                  background:selected?'rgba(99,102,241,.15)':'transparent',
                  color:selected?'#a5b4fc':'var(--text3)'},
                onClick:e=>{e.stopPropagation();
                  setTagLocs(prev=>prev.includes(l)?prev.filter(x=>x!==l):[...prev,l]);}
              }, (STORE_NAMES[l]||l).split(' ')[0]+' #'+l);
            })
          ),
          div({style:{display:'flex',gap:6,alignItems:'center',justifyContent:'space-between'}},
            ev&&btn({
              style:{fontSize:'8px',color:'var(--crit)',background:'none',border:'.5px solid rgba(239,68,68,.3)',borderRadius:3,cursor:'pointer',padding:'2px 6px'},
              onClick:()=>{document.dispatchEvent(new CustomEvent('mf_remove_event',{detail:{loc,date:r.date}}));setShowTag(false);}
            },'✕ Remove tag'),
            btn({style:{fontSize:'8px',color:'var(--text3)',background:'none',border:'none',cursor:'pointer'},
              onClick:()=>{setShowTag(false);setTagLocs([loc]);}},'✕ Close')
          )
        )
      )
    ),
    // ── Rest of columns ──
    td(null, DOW_BASE[r.date.getDay()]),
    td(null, r.lyAdj>0 ? f$(r.lyAdj) : r.noLYData ? span({style:{color:'#64748b',fontSize:'9px'}},'No LY') : '—'),
    td(null, r.m2>0?f$(r.m2):'—'),
    td({className:'fcc'},
      r.forecast>0?div(null,
        div({style:{fontFamily:'var(--mono)',fontWeight:700}},f$(r.forecast)),
        r.lyAdj>0?div({style:{fontSize:'8px',
          color:r.forecast>=r.lyAdj?'#10b981':'var(--crit)',fontWeight:600}},
          (r.forecast>=r.lyAdj?'+':'')+((r.forecast-r.lyAdj)/r.lyAdj*100).toFixed(2)+'% vs LY'):null
      ):'—'),
    // GC column: actual guest count (past days) or cross-check indicator (future days)
    td({style:{textAlign:'center',padding:'2px 4px',verticalAlign:'middle',
        cursor:(!r.isFuture&&r.actualGC>0)||(r.isFuture&&gcCheck&&gcCheck.flag)?'help':'default'},
        title:r.isFuture&&gcCheck
          ?'GC Forecast: '+(gcCheck.gcForecast||r.forecastGC||0)+' guests\nImplied Avg Check: $'+gcCheck.impliedCheck+'\nStore Norm: $'+gcCheck.normCheck+' ('+(gcCheck.deviation*100>=0?'+':'')+(gcCheck.deviation*100).toFixed(2)+'%)'
          :!r.isFuture&&r.actualGC>0
          ?'Actual: '+r.actualGC+' guests'+(r.lyGC>0?'\nLY: '+r.lyGC+' ('+(r.actualGC>=r.lyGC?'+':'')+((r.actualGC-r.lyGC)/r.lyGC*100).toFixed(2)+'% YOY)':'')+(r.forecastGC>0?'\nFcst: '+r.forecastGC:'')
          :r.forecastGC>0?'Forecast GC: '+r.forecastGC+' guests':undefined},
      r.isFuture
        ? (gcCheck&&gcCheck.flag==='alert'?span({style:{color:'var(--crit)',fontSize:'10px'}},'🔴')
           :gcCheck&&gcCheck.flag==='watch'?span({style:{color:'#f59e0b',fontSize:'10px'}},'⚠')
           :gcCheck?span({style:{color:'#10b981',fontSize:'10px'}},'✓')
           :r.forecastGC>0?span({style:{color:'var(--text3)',fontFamily:'var(--mono)',fontSize:'9px'}},r.forecastGC.toLocaleString())
           :null)
        : r.actualGC>0
          ? div({style:{display:'flex',flexDirection:'column',alignItems:'center',lineHeight:1.25}},
              span({style:{fontWeight:700,color:'var(--text2)',fontFamily:'var(--mono)',fontSize:'9px'}},r.actualGC.toLocaleString()),
              r.lyGC>0?span({style:{fontSize:'8px',color:r.actualGC>=r.lyGC?'#10b981':'var(--crit)'}},(r.actualGC>=r.lyGC?'+':'')+((r.actualGC-r.lyGC)/r.lyGC*100).toFixed(2)+'%')
              :null)
          : span({style:{color:'var(--text3)',fontSize:'9px'}},'—')
    ),
    td(null, r.actual>0?f$(r.actual):'—'),
    td({style:{color:'#4ade80'}}, r.goal>0?f$(r.goal):'—'),
    td({style:{color:gc(r.t2)}}, (r.t2*100).toFixed(2)+'%'),
    td({style:{color:gc(r.t6)}}, (r.t6*100).toFixed(2)+'%'),
    td({style:{color:r.oepe>0&&tgt.tOepe>0?(r.oepe<=tgt.tOepe?'#4ade80':'#f97316'):'inherit'}}, r.oepe>0?Math.round(r.oepe)+'s':'—'),
    td({style:{color:r.tpph>0&&tgt.tTpph>0?(r.tpph>=tgt.tTpph?'#4ade80':'#f97316'):'inherit'}}, r.tpph>0?r.tpph.toFixed(2):'—'),
    td({style:{color:laborCol.color}}, r.labor>0?(fP(r.labor,2)+laborCol.arrow):'—'),
    td({style:{textAlign:'center',fontFamily:'var(--mono)',fontSize:'10px'}},
      r.opsFactor>0?((r.opsFactor>=1?'+':'')+((r.opsFactor-1)*100).toFixed(2)+'%'):'—'),
    td({style:{textAlign:'center',fontFamily:'var(--mono)',fontSize:'10px',
      color:r.varPct!=null?(r.varPct>=0?'#4ade80':'var(--crit)'):'inherit'}},
      // Display-only magnitude cap (data-integrity sweep signature #1) — varPct's denominator is
      // that day's own actual, so a near-zero actual (closure, storm) against a normal forecast
      // can render a nonsensical number like "-111,000%". This does NOT touch r.varPct/r.pass —
      // grading and sorting elsewhere still see the real value; only this cell's TEXT is capped
      // at a familiar ±300%, with a trailing '+' signaling the true value ran past the cap.
      r.varPct!=null?((r.varPct>=0?'+':'')+fP(Math.max(-3,Math.min(3,r.varPct)),2)+(Math.abs(r.varPct)>3?'+':'')):'—'),
    td(null, r.pass===true?span({className:'pass'},'PASS'):r.pass===false?span({className:'fail'},'MISS'):r.isFuture?span({className:'proj'},'PROJ'):null),
    td({style:{textAlign:'center',verticalAlign:'top',padding:'4px 2px'}}, (()=>{
      if(!hasWxData) return span({style:{fontSize:'13px',color:'var(--text3)'},title:wxR?'No data':''},wxR?'—':'');
      const isFcstWx = wxR&&wxR.source==='forecast';
      const wxIco = wxR.rain>1.5?'⛈':wxR.rain>0.25?'🌧':wxR.tmax>95?'🌡':wxR.tmax<28&&wxR.tmax>0?'🥶':wxR.tmax>=65&&wxR.tmax<=85?'😎':'🌤';
      return div({style:{display:'flex',flexDirection:'column',alignItems:'center',gap:'1px',minWidth:50}},
        div({style:{display:'flex',alignItems:'center',gap:3}},
          span({style:{fontSize:'13px'}},wxIco),
          isFcstWx&&span({style:{fontSize:'7px',color:'#a5b4fc',fontWeight:700}},'FCST')
        ),
        wxR.tmax>0&&div({style:{display:'flex',gap:3,fontSize:'8px',fontFamily:'var(--mono)'}},
          span({style:{color:'var(--crit)',fontWeight:600}},Math.round(wxR.tmax)+'°'),
          wxR.tmin>0&&span({style:{color:'#93c5fd'}},Math.round(wxR.tmin)+'°')
        ),
        (wxR.rain>0.05||wxR.wmax>0)&&div({style:{fontSize:'8px',fontFamily:'var(--mono)',color:'var(--text3)',display:'flex',gap:3}},
          wxR.rain>0.05&&span({style:{color:'#93c5fd'}},wxR.rain.toFixed(2)+'"'),
          wxR.wmax>0&&span({style:{color:'#94a3b8'}},Math.round(wxR.wmax)+'mph')
        )
      );
    })())
  );
}

// altField/altLabel (added for the LifeLenz-vs-engineered toggle, dispatch 2026-11-05): an
// optional second forecast-line overlay for the source NOT currently driving the bars/Accuracy%
// — e.g. when the toggle is driving the chart off LifeLenz, this overlays the engineered/Simple
// model's number for the same days (and vice versa) so both are visible for comparison at once.
// Same overlay-line visual treatment (dashed purple, rectRot points) as the Overview tab's
// Sales Trend 'LifeLenz Forecast' dataset — see SalesChart above — so the two tabs read as one
// convention, not two independently-invented ones.
function BacktestChart({actualDays, altField, altLabel}) {
  const ref = useRef(null);
  useChart(ref, canvas => {
    if(!actualDays||actualDays.length<3) return null;
    const sorted = [...actualDays].sort((a,b)=>a.date-b.date);
    const labels = sorted.map(r=>DOW_BASE[r.date.getDay()].slice(0,3)+' '+r.date.toLocaleDateString('en-US',{month:'numeric',day:'numeric'}));
    const fc = sorted.map(r=>Math.round(r.forecast));
    const ac = sorted.map(r=>Math.round(r.actual));
    const absErrs = sorted.map(r=>+Math.abs((r.forecast-r.actual)/r.actual*100).toFixed(2));
    const errColors = absErrs.map(e=>e<5?'rgba(16,185,129,.65)':e<10?'rgba(245,158,11,.65)':'rgba(239,68,68,.65)');
    const errBorders = absErrs.map(e=>e<5?'#10b981':e<10?'#f59e0b':'#ef4444');
    const alt = altField ? sorted.map(r=>r[altField]>0?Math.round(r[altField]):null) : null;
    const hasAlt = alt && alt.some(v=>v!=null);
    const datasets = [
      {label:'Forecast',data:fc,backgroundColor:'rgba(99,102,241,.2)',borderColor:'#818cf8',borderWidth:1,order:2},
      {label:'Actual',data:ac,type:'line',borderColor:'#34d399',backgroundColor:'transparent',borderWidth:2.5,pointRadius:3,pointBackgroundColor:'#34d399',order:1,tension:.3},
      {label:'Accuracy',data:absErrs,type:'bar',backgroundColor:errColors,borderColor:errBorders,borderWidth:1,yAxisID:'y2',order:3,barPercentage:.35},
    ];
    if(hasAlt) datasets.push({label:altLabel, data:alt, type:'line', borderColor:'#c084fc', backgroundColor:'transparent', borderWidth:2, borderDash:[5,3], pointStyle:'rectRot', pointRadius:3.5, order:1.5, tension:.3, spanGaps:false});
    return new Chart(canvas,{type:'bar',data:{labels,datasets},options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},
      plugins:{legend:LEG,tooltip:{...TT,callbacks:{label:c=>c.dataset.label==='Accuracy'?
        (c.raw<5?'✓ '+c.raw+'% error (excellent)':c.raw<10?'⚠ '+c.raw+'% error (ok)':'✗ '+c.raw+'% error (missed)'):
        `${c.dataset.label}: $${Math.round(c.raw||0).toLocaleString()}`}}},
      scales:{
        x:{...AX},
        y:{...AX,ticks:{...AX.ticks,callback:v=>'$'+Math.round(v/1000)+'K'}},
        y2:{position:'right',min:0,max:Math.max(20,...absErrs)+2,
          ticks:{color:'#94a3b8',font:{size:8},callback:v=>v+'%'},
          grid:{display:false},title:{display:true,text:'Forecast Error %',color:'#94a3b8',font:{size:8}}}
      }}});
  },[actualDays, altField, altLabel]);
  return div({style:{height:160,marginTop:10}},h('canvas',{ref}));
}

// ════════════════════════════════════════════════════════════════════════════════
// MISS DIAGNOSIS  (extracted to top-level in v4.201 — was a closure inside
// ForecastTable, scoped to a single rendered store/view). Promoted so the
// Why Engine can call it across many stores and many days systematically,
// not just on a single clicked-into worst-miss. Behavior is UNCHANGED —
// loc/ds/userEvents are now explicit parameters instead of closures.
// ════════════════════════════════════════════════════════════════════════════════
// crossStoreCheck, lookupMissEvent, diagnoseMiss, computeForecastComposition,
// classifyMissCauses, runWhyEngineScan, runWhyEngineDistrict → src/engine/why.js

function ForecastTable({weekDays, tgt, ds, loc, settings, store, userEvents}) {
  if(!weekDays||!weekDays.length) return div({className:'empty-st'}, div({className:'empty-st-t'}, 'Computing forecast...'));
  // Forecast-source toggle (owner req 2026-11-05): "lets add lifelenz forecast line as well like
  // we did on Overview... implement a toggle, defaulted to Lifelenz forecast since that is what
  // is officially driving the schedule." Persisted like the other small view-preference toggles
  // in this app (mf_fob_view_style, mf_comment_mode, …) — same localStorage-with-try/catch pattern.
  const [fcSourcePref, setFcSourcePrefState] = useState(()=>{
    try { return localStorage.getItem('mf_fc_table_source')==='engineered' ? 'engineered' : 'lifelenz'; }
    catch(e) { return 'lifelenz'; }
  });
  const setFcSourcePref = v => { setFcSourcePrefState(v); try{ localStorage.setItem('mf_fc_table_source', v); }catch(e){} };
  const today = sodOf(new Date());
  const gc = v => v>=0?'#4ade80':'var(--crit)';
  const noLYDays = weekDays.filter(r=>r.noLYData).length;
  const totalDays = weekDays.length;
  const hasNoLY = noLYDays > totalDays * 0.5;
  const hasWeather = ds && ds.weatherRows && ds.weatherRows.length > 0;

  // Group into weeks
  const weeks = [];
  for(let i=0; i<weekDays.length; i+=7) weeks.push(weekDays.slice(i,i+7));

  // Scenarios for future days
  const futureDays = weekDays.filter(r=>r.isFuture);
  // Hoist these so they're available in the render scope below
  const pastTotal = weekDays.filter(r=>!r.isFuture&&r.actual>0).reduce((a,r)=>a+r.actual,0);
  const futureTotal = futureDays.reduce((a,r)=>a+(r.forecast||0),0);
  let scenarios = null;
  if(futureDays.length>0) {
    const base = pastTotal + futureTotal;
    const t2avg = futureDays.reduce((a,r)=>a+r.t2,0)/futureDays.length;
    const t6avg = futureDays.reduce((a,r)=>a+r.t6,0)/futureDays.length;
    const allBull = t2avg>0&&t6avg>0, allBear = t2avg<0&&t6avg<0;
    const weeksOut = Math.ceil(futureDays.length/7);
    const baseConf = Math.max(30, Math.min(95, 90-(weeksOut-1)*8-(allBull||allBear?0:12)));
    scenarios = {
      bull:{amt:base*1.04,pastTotal,futureTotal, conf:Math.round(baseConf*.9), why:(allBull?'T2/T4/T6 all positive. ':'Mixed trends. ')+'Assumes ops improvement and favorable conditions.'},
      base:{amt:base,pastTotal,futureTotal,conf:baseConf,               why:'Weighted T2/T4/T6 blend with current ops factor. '+(allBull?'Trend windows aligned bullish.':allBear?'Trend windows aligned bearish.':'Trend windows diverging.')},
      cons:{amt:base*.96,pastTotal,futureTotal,conf:Math.round(baseConf*.9), why:'Conservative: assumes ops headwinds persist. '+(weeksOut>2?'Confidence decays beyond 2 weeks.':'Near-term projection.')},
    };
  }

  // Backtest accuracy — compute when we have both forecast and actual
  // actualDays: days with both real actuals and model forecast in selected range
  // EXCLUDE THE CURRENT BUSINESS DAY. A day still filling has only its sales-so-far recorded,
  // and comparing that against a WHOLE-day forecast makes it look like a catastrophic miss —
  // so it wins "Biggest Miss" almost every time and drags MAPE, bias and pass rate with it.
  // Worse, the number moves through the day: alarming at 10am, fine by close (Notes 61).
  //
  // This is the same defect the swing alarm hit on 2026-08-07, and businessDate() is the helper
  // written for it — it carries McDonald's 4am ABC cutover, so "today" ends at 4am, not
  // midnight. Reused rather than re-deriving the boundary here; hand-rolled date arithmetic is
  // how 23 different week-start implementations happened.
  const _todayBiz = businessDate();
  const _todayRow = weekDays.find(r=>r.actual>0&&dKey(r.date)===_todayBiz);

  // LifeLenz forecast overlay/source — same ds.schedRows + lifeLenzSeries match the Overview
  // tab's Sales Trend chart uses (no new fetch, App.js's loadLifeLenzSchedule() already loaded
  // it app-wide). Zipped onto weekDays once; both forecast-source row sets below read off this.
  const lfz = lifeLenzSeries(weekDays, ds&&ds.schedRows, loc);
  const weekDaysWithLfz = weekDays.map((r,i)=>({...r, lfzForecast: lfz&&lfz.data[i]>0 ? lfz.data[i] : null}));
  const tolerance = (settings&&settings.tolerance||5)/100;

  const actualDaysEng = weekDaysWithLfz.filter(r=>r.actual>0&&r.forecast>0&&dKey(r.date)!==_todayBiz);
  const actualDaysLfz = lifeLenzBacktestRows(weekDaysWithLfz, tolerance, _todayBiz);
  const backtestEng = computeBacktestStats(actualDaysEng);
  const backtestLfz = computeBacktestStats(actualDaysLfz);
  const lfzAvailable = !!backtestLfz;
  // Toggle picks which source drives the stats/callouts below — defaults to LifeLenz, but falls
  // back to the engineered model (with the fallback stated on-screen, not silently) when LifeLenz
  // has no usable backtest for this store/range, per the "section: must be truthful" standing
  // rule: a toggle that claims a source it isn't actually using would be the same kind of lie.
  const fcSource = (fcSourcePref==='lifelenz' && lfzAvailable) ? 'lifelenz' : 'engineered';
  const fellBackFromLfz = fcSourcePref==='lifelenz' && !lfzAvailable;
  const backtest = fcSource==='lifelenz' ? backtestLfz : backtestEng;
  const activeRows = fcSource==='lifelenz' ? actualDaysLfz : actualDaysEng;
  const altField = fcSource==='lifelenz' ? 'engForecast' : 'lfzForecast';
  const altLabel = fcSource==='lifelenz' ? 'Engineered Forecast' : 'LifeLenz Forecast';
  const sourceLabel = fcSource==='lifelenz' ? 'LifeLenz' : 'Engineered Model';

  // ── Miss diagnosis ─────────────────────────
  // ── Cross-store correlation on miss date ────
  // For a given date, check how many OTHER stores also missed in the same direction
  const missCauses = backtest&&backtest.worst ? diagnoseMiss(loc, ds, userEvents, backtest.worst) : [];
  const bestDrivers = backtest&&backtest.best ? (()=>{
    const r=backtest.best;const ev=userEvents&&userEvents[loc]&&userEvents[loc][dKey(r.date)];
    const d=[];
    if(ev) d.push(ev.icon+' '+ev.label);
    if((r.wAdj||0)>0.01) d.push('☀️ Favorable weather (+'+((r.wAdj||0)*100).toFixed(2)+'%)');
    if((r.opsFactor||1)>1.01) d.push('⚙️ Strong ops execution');
    if((r.t2||0)>0.02) d.push('📈 Positive T2W trend');
    return d.length?d.join(' · '):'Model aligned — no single dominant driver.';
  })() : '';

  return div(null,
    backtest && div({style:{background:'rgba(52,211,153,.06)',border:'.5px solid rgba(52,211,153,.25)',borderRadius:'var(--r)',padding:'12px 16px',marginBottom:12}},
      div({style:{display:'flex',alignItems:'center',gap:8,marginBottom:4,flexWrap:'wrap'}},
        div({style:{fontSize:'13px',fontWeight:700,color:'#34d399'}},'📐 Backtest Accuracy Report'),
        div({style:{fontSize:'10px',color:'var(--text3)'}},'Based on '+backtest.n+' days with actual data in selected range'),
        // Forecast-source toggle — defaults to LifeLenz ("that is what is officially driving the
        // schedule," owner 2026-11-05). Grades/callouts below follow whichever is active.
        div({style:{display:'flex',gap:4,marginLeft:'auto'}},
          [{key:'lifelenz',label:'LifeLenz'},{key:'engineered',label:'Engineered Model'}].map(o=>{
            const isActive = fcSource===o.key;
            const isDisabled = o.key==='lifelenz' && !lfzAvailable;
            return btn({
              key:o.key, className:'btn btn-sm', disabled:isDisabled,
              title:isDisabled?'No LifeLenz forecast data for this store/range':undefined,
              style:{fontSize:'10px',fontWeight:600,padding:'3px 10px',
                background:isActive?'rgba(192,132,252,.16)':'transparent',
                color:isActive?'#c084fc':'var(--text3)',
                borderColor:isActive?'rgba(192,132,252,.4)':'var(--bdr)',
                opacity:isDisabled?.4:1, cursor:isDisabled?'not-allowed':'pointer'},
              onClick:()=>{ if(!isDisabled) setFcSourcePref(o.key); }
            }, o.label);
          })
        )
      ),
      div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:10,lineHeight:1.5}},
        'Scored against the '+sourceLabel+' forecast'+(fcSource==='lifelenz'?' — the number officially driving the schedule.':'.')+
        (fellBackFromLfz?' LifeLenz forecast was requested but has no usable data for this store/range — showing the Engineered Model instead.':'')
      ),
      div({style:{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:8,marginBottom:10}},
        [{l:'Accuracy Score',v:backtest.accuracy+'%',c:backtest.accuracy>=90?'#10b981':backtest.accuracy>=80?'#84cc16':backtest.accuracy>=70?'#f59e0b':'#ef4444',s:backtest.accuracy>=90?'Excellent':backtest.accuracy>=80?'Good':backtest.accuracy>=70?'Acceptable':'Needs calibration'},
         {l:'MAPE',v:backtest.mape+'%',c:backtest.mape<=5?'#10b981':backtest.mape<=10?'#f59e0b':'#ef4444',s:'Mean abs % error'},
         {l:'Forecast Bias',v:(backtest.bias>0?'+':'')+backtest.bias+'%',c:Math.abs(backtest.bias)<=2?'#10b981':'#f59e0b',s:backtest.bias>2?'Engine skews high':backtest.bias<-2?'Engine skews low':'Unbiased'},
         {l:'Pass Rate',v:backtest.passRate+'%',c:backtest.passRate>=80?'#10b981':backtest.passRate>=60?'#f59e0b':'#ef4444',s:'Days within tolerance'},
        ].map((k,i)=>div({key:i,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'8px 12px',textAlign:'center'}},
          div({style:{fontSize:'9px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px',marginBottom:4}},k.l),
          div({style:{fontFamily:'var(--mono)',fontSize:'18px',fontWeight:700,color:k.c}},k.v),
          div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},k.s)
        ))
      ),
      // Today is excluded from the grades above, so say so and show it separately — a number
      // that vanishes without explanation reads as a bug. It is labelled in-progress rather
      // than scored, because a part-day variance is not a miss.
      _todayRow&&div({style:{display:'flex',alignItems:'baseline',gap:8,flexWrap:'wrap',
        background:'var(--surf2)',border:'.5px dashed var(--bdr2)',borderRadius:'var(--r)',
        padding:'6px 10px',marginBottom:8,fontSize:'10px'}},
        span({style:{fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px'}},'Today — in progress'),
        span({style:{color:'var(--text2)'}},f$(_todayRow.actual)+' so far vs '+f$(_todayRow.forecast)+' full-day forecast'),
        span({style:{color:'var(--text3)',marginLeft:'auto',fontStyle:'italic'}},'not graded — the day is still filling')),
      h(BacktestChart,{actualDays:activeRows, altField, altLabel}),
      div({style:{display:'flex',gap:12,flexWrap:'wrap'}},
        backtest.best&&div({style:{flex:1,minWidth:200,background:'rgba(16,185,129,.06)',border:'.5px solid rgba(16,185,129,.2)',borderRadius:'var(--r)',padding:'9px 12px'}},
          div({style:{fontSize:'9px',color:'#34d399',fontWeight:700,textTransform:'uppercase',letterSpacing:'.4px',marginBottom:4}},
            '✓ Most Accurate Forecast ',
            span({style:{color:'var(--text3)',fontWeight:600,letterSpacing:0,textTransform:'none'}},'('+sourceLabel+')')),
          div({style:{fontSize:'12px',fontWeight:600}},DOW_BASE[(backtest.best.date instanceof Date?backtest.best.date:new Date(backtest.best.date)).getDay()]+' '+(backtest.best.date instanceof Date?backtest.best.date:new Date(backtest.best.date)).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})),
          div({style:{fontSize:'10px',color:'var(--text2)',marginTop:2}},f$(backtest.best.forecast)+' forecast · '+f$(backtest.best.actual)+' actual · ',span({style:{color:'#34d399',fontWeight:600}},fPct((backtest.best.forecast-backtest.best.actual)/backtest.best.actual,2)+' off')),
          bestDrivers&&div({style:{fontSize:'10px',color:'#34d399',marginTop:5,lineHeight:1.4}},bestDrivers)
        ),
        backtest.worst&&(()=>{
          const [aiResult, setAiResult] = useState({loading:false,text:'',error:null});
          const cross = missCauses.find(c=>c.crossData);
          const affectedCount = cross?(cross.crossData.sameDir.length+1):1;
          const wRow = (fetchWx(ds,backtest.worst.date))||getForecastWeather(loc,backtest.worst.date);
          return div({style:{flex:2,minWidth:240,background:'rgba(239,68,68,.05)',border:'.5px solid rgba(239,68,68,.25)',borderRadius:'var(--r)',padding:'9px 12px'}},
            div({style:{fontSize:'9px',color:'var(--crit)',fontWeight:700,textTransform:'uppercase',letterSpacing:'.4px',marginBottom:4}},
              '✗ Biggest Miss — Cause Analysis ',
              span({style:{color:'var(--text3)',fontWeight:600,letterSpacing:0,textTransform:'none'}},'('+sourceLabel+')')),
            div({style:{display:'flex',alignItems:'baseline',gap:8,marginBottom:4,flexWrap:'wrap'}},
              div({style:{fontSize:'12px',fontWeight:600}},DOW_BASE[(backtest.worst.date instanceof Date?backtest.worst.date:new Date(backtest.worst.date)).getDay()]+' '+(backtest.worst.date instanceof Date?backtest.worst.date:new Date(backtest.worst.date)).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})),
              div({style:{fontSize:'10px',color:'var(--text2)'}},f$(backtest.worst.forecast)+' fcst · '+f$(backtest.worst.actual)+' actual'),
              div({style:{fontSize:'11px',fontWeight:700,
                color:backtest.worst.actual>backtest.worst.forecast?'#10b981':'var(--crit)',marginLeft:'auto'}},
                (backtest.worst.actual>backtest.worst.forecast?'📈 Beat Forecast +':'')+
                (backtest.worst.actual<=backtest.worst.forecast?'':'')+(backtest.worst.actual>backtest.worst.forecast?'':'')+
                (backtest.worst.actual>backtest.worst.forecast
                  ? fPct((backtest.worst.actual-backtest.worst.forecast)/backtest.worst.forecast,2)+' vs fcst'
                  : fPct((backtest.worst.actual-backtest.worst.forecast)/backtest.worst.forecast,2)+' vs fcst')
              )
            ),
            // Cross-store summary banner if multi-store
            cross&&div({style:{background:'rgba(249,115,22,.1)',border:'.5px solid rgba(249,115,22,.3)',borderRadius:'var(--r)',padding:'6px 10px',marginBottom:8,display:'flex',gap:8,alignItems:'flex-start'}},
              span({style:{fontSize:'16px',flexShrink:0}},'🏪'),
              div(null,
                div({style:{fontSize:'11px',fontWeight:600,color:'#fb923c',marginBottom:2}},cross.weight+' EVENT — '+cross.crossData.sameDir.length+' OTHER STORES ALSO IMPACTED'),
                div({style:{fontSize:'10px',color:'var(--text2)',lineHeight:1.5}},
                  cross.crossData.sameDir.slice(0,6).map((s,i)=>
                    span({key:i,style:{display:'inline-block',background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:3,padding:'1px 6px',fontSize:'9px',fontFamily:'var(--mono)',marginRight:4,marginBottom:2}},s.name.split(' ')[0]+' '+s.loc)
                  ),
                  cross.crossData.sameDir.length>6&&span({style:{fontSize:'9px',color:'var(--text3)'}},'+'+( cross.crossData.sameDir.length-6)+' more')
                )
              )
            ),
            // Cause list
            missCauses.filter(c=>!c.crossData).map((cause,ci)=>div({key:ci,style:{display:'flex',gap:7,padding:'5px 0',borderTop:ci>0?'.5px solid rgba(239,68,68,.12)':'none',alignItems:'flex-start'}},
              span({style:{fontSize:'13px',flexShrink:0,marginTop:1}},cause.icon),
              div({style:{flex:1}},
                span({style:{fontSize:'8px',fontWeight:700,padding:'1px 5px',borderRadius:2,background:'rgba(239,68,68,.12)',color:cause.color,letterSpacing:'.3px',marginRight:5}},cause.weight),
                span({style:{fontSize:'10px',color:'var(--text2)',lineHeight:1.5}},cause.text),
                cause.remedy&&div({style:{fontSize:'10px',color:'#34d399',lineHeight:1.5,marginTop:3,display:'flex',gap:5}},
                  span({style:{flexShrink:0}},'→'),span(null,cause.remedy)),
                h(CauseLinks,{cause})
              )
            )),
            // AI Lookup button
            div({style:{marginTop:8,paddingTop:8,borderTop:'.5px solid rgba(239,68,68,.15)'}},
              !aiResult.loading&&!aiResult.text&&btn({
                className:'btn btn-sm',
                style:{fontSize:'10px',background:'rgba(99,102,241,.15)',borderColor:'rgba(99,102,241,.4)',color:'#a5b4fc'},
                onClick:()=>lookupMissEvent(backtest.worst.date,loc,wRow,setAiResult,cross?cross.crossData.sameDir:[])
              },'🤖 AI Lookup — What happened on this date?'),
              aiResult.loading&&div({style:{display:'flex',alignItems:'center',gap:6,fontSize:'10px',color:'#a5b4fc'}},
                span({className:'spinner'}),
                'Searching for events near '+((storeTownState(loc)||{}).label||'this area')+' on '+(backtest.worst.date instanceof Date?backtest.worst.date:new Date(backtest.worst.date)).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})+'…'
              ),
              aiResult.text&&div({style:{marginTop:6}},
                div({style:{display:'flex',alignItems:'center',gap:6,marginBottom:5}},
                  div({style:{fontSize:'10px',fontWeight:600,color:'#a5b4fc'}},'🤖 AI Analysis'),
                  btn({onClick:()=>setAiResult({loading:false,text:'',error:null}),style:{background:'none',border:'none',color:'var(--text3)',fontSize:'10px',cursor:'pointer',marginLeft:'auto'}}),'× Clear'
                ),
                div({style:{fontSize:'10px',color:'var(--text2)',lineHeight:1.6,background:'rgba(99,102,241,.07)',border:'.5px solid rgba(99,102,241,.2)',borderRadius:'var(--r)',padding:'8px 10px',whiteSpace:'pre-line'}},
                  aiResult.text
                ),
                div({style:{marginTop:8}},
                  div({style:{fontSize:'9px',color:'#a5b4fc',fontWeight:600,textTransform:'uppercase',letterSpacing:'.4px',marginBottom:5}},'📌 Tag this date in Event Calendar'),
                  div({style:{display:'flex',flexWrap:'wrap',gap:4,marginBottom:6}},
                    Object.entries(EVENT_TYPES).map(([k,v])=>
                      btn({key:k,
                        style:{fontSize:'9px',padding:'3px 8px',borderRadius:3,border:'.5px solid '+v.color+'55',background:v.bg,color:v.color,cursor:'pointer'},
                        onClick:()=>{
                          const note=aiResult.text.split('\n').find(l=>l.trim().startsWith('-'))||aiResult.text.slice(0,100);
                          document.dispatchEvent(new CustomEvent('mf_tag_event',{detail:{loc,date:backtest.worst.date,type:k,note:note.replace(/^[-•*]\s*/,'').slice(0,120)}}));
                          setAiResult(prev=>({...prev,tagged:k}));
                        }
                      }, v.icon+' '+v.label)
                    )
                  ),
                  aiResult.tagged&&div({style:{fontSize:'10px',color:'#34d399',fontWeight:600}},
                    '✓ Tagged as '+EVENT_TYPES[aiResult.tagged].label+' · Open Event Calendar to review or edit'
                  )
                )
              ),
              aiResult.error&&div({style:{fontSize:'10px',color:'var(--crit)',marginTop:6,lineHeight:1.6,whiteSpace:'pre-line'}},
                aiResult.error,
                aiResult.searchUrl&&div({style:{marginTop:6}},
                  btn({className:'btn btn-sm',style:{fontSize:'9px'},onClick:()=>window.open(aiResult.searchUrl,'_blank')},'🔍 Open Web Search Instead')
                )
              )
            )
          );
        })()
      )
    ),
    hasNoLY && div({style:{background:'rgba(129,140,248,.08)',border:'.5px solid rgba(129,140,248,.3)',borderRadius:'var(--r)',padding:'10px 14px',marginBottom:12,display:'flex',alignItems:'center',gap:10}},
      span({style:{fontSize:'20px'}},'ℹ️'),
      div(null,
        div({style:{fontWeight:600,fontSize:'12px',color:'#a5b4fc'}},'New Store — Limited Last-Year Data'),
        div({style:{fontSize:'11px',color:'#94a3b8',marginTop:2}},
          'This location has no prior-year sales history for '+noLYDays+' of '+totalDays+' days in this range. Projections use district trend averages as a substitute baseline. Accuracy will improve as the store builds history. Backtest results for this store will be limited until 12+ months of data are available.'
        )
      )
    ),
    futureDays.length>0 && div({style:{
      display:'flex',gap:8,padding:'10px 0 4px',flexWrap:'wrap',alignItems:'center'}},
      // MAPE-based confidence band — derived from actual store forecast accuracy
      (()=>{
        const calMape = settings&&settings.dialedIn&&settings.dialedIn[loc]&&settings.dialedIn[loc].mape!=null
          ? Math.min(settings.dialedIn[loc].mape/100, 0.25) : 0.10; // cap at 25%, default 10%
        const base = (scenarios&&scenarios.base&&scenarios.base.amt)||0;
        const pastT = scenarios&&scenarios.base&&scenarios.base.pastTotal||0;
        const futT  = scenarios&&scenarios.base&&scenarios.base.futureTotal||0;
        if(base<=0) return null;
        const lo = Math.round(base*(1-calMape));
        const hi = Math.round(base*(1+calMape));
        const mapeLabel = (calMape*100).toFixed(2)+'% MAPE';
        return [
          div({style:{flex:'0 0 auto',textAlign:'center',background:'rgba(239,68,68,.06)',
            border:'.5px solid rgba(239,68,68,.25)',borderRadius:'var(--r)',padding:'6px 14px'}},
            div({style:{fontSize:'8px',color:'var(--crit)',fontWeight:700,marginBottom:2}},'LOW END'),
            div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'13px',color:'var(--crit)'}},f$(lo)),
            div({style:{fontSize:'8px',color:'var(--text3)'}},'-'+mapeLabel)
          ),
          div({style:{flex:1,textAlign:'center',padding:'6px 0'}},
            div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:4}},
              pastT>0?(f$(pastT)+' actual + '+f$(futT)+' projected'):'All projected'),
            div({style:{fontFamily:'var(--mono)',fontWeight:800,fontSize:'16px',color:'#a5b4fc'}},f$(base)),
            div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},
              'Forecast · ±'+mapeLabel+' confidence'),
            div({style:{display:'flex',height:3,borderRadius:2,overflow:'hidden',marginTop:6,background:'var(--surf2)'}},
              div({style:{flex:1,background:'rgba(239,68,68,.4)'}}),
              div({style:{flex:2,background:'#a5b4fc'}}),
              div({style:{flex:1,background:'rgba(16,185,129,.4)'}})
            )
          ),
          div({style:{flex:'0 0 auto',textAlign:'center',background:'rgba(16,185,129,.06)',
            border:'.5px solid rgba(16,185,129,.25)',borderRadius:'var(--r)',padding:'6px 14px'}},
            div({style:{fontSize:'8px',color:'#10b981',fontWeight:700,marginBottom:2}},'HIGH END'),
            div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'13px',color:'#10b981'}},f$(hi)),
            div({style:{fontSize:'8px',color:'var(--text3)'}},'+'+mapeLabel)
          )
        ];
      })()
    ),
    // Daypart panel — shown when 3 Peaks data produces daypart forecasts
    (()=>{
      const dpDays = weekDays.filter(r=>r.isFuture&&r.dayparts&&Object.keys(r.dayparts).length>=2);
      if(!dpDays.length) return null;
      const sliceInfo={breakfast:{l:'Breakfast',t:'7–9 AM',c:'#f59e0b',bg:'rgba(245,158,11,.07)'},lunch:{l:'Lunch',t:'11 AM–2 PM',c:'#10b981',bg:'rgba(16,185,129,.07)'},dinner:{l:'Dinner',t:'5–7 PM',c:'#818cf8',bg:'rgba(129,140,248,.07)'}};
      // Aggregate dayparts across projection days
      const dpTotals={};
      for(const r of dpDays){for(const[sl,dp]of Object.entries(r.dayparts||{})){if(!dpTotals[sl]){dpTotals[sl]={total:0,days:0,trend:0};}dpTotals[sl].total+=dp.forecast||0;dpTotals[sl].days++;dpTotals[sl].trend+=dp.trend||0;}}
      const hasDp=Object.keys(dpTotals).length>=2;
      if(!hasDp) return null;
      return div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'10px 14px',marginBottom:10}},
        div({style:{fontSize:'10px',fontWeight:600,color:'var(--text2)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},
          '📊 Daypart Forecast — '+dpDays.length+'-Day Projection (from 3 Peaks data)'),
        div({style:{display:'flex',gap:8,flexWrap:'wrap'}},
          Object.entries(dpTotals).map(([sl,dp])=>{
            const inf=sliceInfo[sl]||{l:sl,t:'',c:'#94a3b8',bg:'rgba(148,163,184,.07)'};
            const avgTrend=dp.days?dp.trend/dp.days:0;
            return div({key:sl,style:{flex:1,minWidth:130,background:inf.bg,border:`.5px solid ${inf.c}33`,borderRadius:'var(--r)',padding:'9px 12px'}},
              div({style:{display:'flex',alignItems:'baseline',gap:6,marginBottom:6}},
                span({style:{fontSize:'12px',fontWeight:700,color:inf.c}},inf.l),
                span({style:{fontSize:'10px',color:'var(--text3)'}},inf.t)
              ),
              div({style:{fontFamily:'var(--mono)',fontSize:'18px',fontWeight:700,marginBottom:4}},f$(Math.round(dp.total))),
              div({style:{fontSize:'10px',color:avgTrend>=0?'#10b981':'var(--crit)'}},(avgTrend>=0?'▲ +':'▼ ')+(avgTrend*100).toFixed(2)+'% trend vs LY'),
              div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},dp.days+' days · '+f$(Math.round(dp.total/dp.days))+'/day avg')
            );
          })
        )
      );
    })(),
    div({className:'fc-wrap'},
      tbl({className:'fc-tbl'},
        h('thead', null,
          // ── Row 1: Group labels spanning column groups ──
          tr(null,
            th({colSpan:2,style:{background:'var(--surf3)',borderBottom:'.5px solid var(--bdr)'}},''),
            th({colSpan:6,style:{background:'rgba(96,165,250,.06)',borderBottom:'.5px solid var(--bdr)',
              textAlign:'center',fontSize:'8px',color:'var(--text3)',fontWeight:600,letterSpacing:'.3px'}},'SALES PROJECTION'),
            th({colSpan:2,style:{background:'rgba(16,185,129,.06)',borderBottom:'.5px solid var(--bdr)',
              textAlign:'center',fontSize:'8px',color:'#34d399',fontWeight:600,letterSpacing:'.3px'}},'YOY TREND — 6-WK AVG'),
            th({colSpan:3,style:{background:'rgba(245,158,11,.06)',borderBottom:'.5px solid var(--bdr)',
              textAlign:'center',fontSize:'8px',color:'#f59e0b',fontWeight:600,letterSpacing:'.3px'}},'OPS METRICS — 6-WK AVG'),
            th({style:{background:'var(--surf3)',borderBottom:'.5px solid var(--bdr)'}},''),
            th({colSpan:2,style:{background:'rgba(239,68,68,.06)',borderBottom:'.5px solid var(--bdr)',
              textAlign:'center',fontSize:'8px',color:'var(--crit)',fontWeight:600,letterSpacing:'.3px'}},'RESULT'),
            th({style:{background:'rgba(96,165,250,.04)',borderBottom:'.5px solid var(--bdr)'}},'')
          ),
          // ── Row 2: Column labels ──
          tr(null,
            th({style:{textAlign:'left',whiteSpace:'nowrap'}},'Date'),
            th({style:{textAlign:'left'}},'DOW'),
            th(null,'LY Adj'),
            th(null,'Blend'),
            th({style:{color:'#93c5fd',whiteSpace:'nowrap'}},'AI Fcst'),
            th({style:{textAlign:'center',fontSize:'8px',color:'var(--text3)'},title:'Past days: actual guest count with YOY%. Future days: GC cross-check — ✓=aligned, ⚠=implied avg check >10% off, 🔴=>20% off'},'GC'),
            th(null,'Actual'),
            th({style:{color:'#4ade80'}},'Goal'),
            th({style:{color:'#34d399',fontSize:'9px',lineHeight:1.2,textAlign:'center'}},'T2W',h('br'),h('span',{style:{fontWeight:400,color:'var(--text3)',fontSize:'8px'}},'YOY Sales%')),
            th({style:{color:'#34d399',fontSize:'9px',lineHeight:1.2,textAlign:'center'}},'T6W',h('br'),h('span',{style:{fontWeight:400,color:'var(--text3)',fontSize:'8px'}},'YOY Sales%')),
            th({style:{color:'#f59e0b',fontSize:'9px'}},'OEPE'),
            th({style:{color:'#f59e0b',fontSize:'9px'}},'TPPH'),
            th({style:{color:'#f59e0b',fontSize:'9px'}},'Labor%'),
            th({style:{fontSize:'9px'}},'Ops×'),
            th({style:{color:'var(--crit)',fontSize:'9px',whiteSpace:'nowrap'}},'AI vs Act'),
            th({style:{color:'#4ade80',fontSize:'9px'}},'✓'),
            th({style:{color:'#a5b4fc',fontSize:'8px',lineHeight:1.3,textAlign:'center'}},'Wx')
          )
        ),
        h('tbody', null, [
          ...weeks.map((wk,wi) => {
          const wkLY  = wk.reduce((a,r)=>a+(r.lyAdj||0),0);
          const wkFC  = wk.reduce((a,r)=>a+(r.forecast||0),0);
          const wkAct = wk.filter(r=>r.actual>0).reduce((a,r)=>a+r.actual,0);
          const wkGoal= wk.reduce((a,r)=>a+(r.goal||0),0);
          const wkLabel= 'Week '+(wi+1)+'  ·  '+wk[0].date.toLocaleDateString('en-US',{month:'short',day:'numeric'})+' – '+wk[wk.length-1].date.toLocaleDateString('en-US',{month:'short',day:'numeric'});
          return [
            wi>0 && tr({key:'wkb'+wi, className:'wkbreak'}, td({colSpan:15}, wkLabel)),
            ...wk.map((r,di) => h(ForecastRow, {key:wi+'-'+di, r, di, wi, tgt, ds, loc, settings, userEvents})),
            (()=>{
              const wkGC   = wk.reduce((a,r)=>a+(r.actualGC||0),0);
              const wkFcGC = wk.reduce((a,r)=>a+(r.forecastGC||0),0);
              return tr({key:'wtot'+wi, className:'wtot'},
                td({colSpan:2}, weeks.length>1?'Wk '+(wi+1)+' Total':'WEEK TOTAL'),
                td(null,f$(wkLY)), td(null,'—'), td({className:'fcc'},f$(wkFC)),
                // GC col: show actual GC sum for the week, or forecast GC if no actuals
                td({style:{textAlign:'center',fontFamily:'var(--mono)',fontSize:'9px',color:'var(--text3)'}},
                  wkGC>0?wkGC.toLocaleString():wkFcGC>0?span({style:{color:'rgba(100,116,139,.7)',fontStyle:'italic'}},wkFcGC.toLocaleString()):'—'),
                td(null,wkAct>0?f$(wkAct):'—'), td({style:{color:'#4ade80'}},f$(wkGoal)),
                td({colSpan:9},null)
              );
            })()
          ];
        }).flat().filter(Boolean),
          // ── Period Total ──
          weekDays.length>1&&(()=>{
            const totLY=weekDays.reduce((a,r)=>a+(r.lyAdj||0),0);
            const totFC=weekDays.reduce((a,r)=>a+(r.forecast||0),0);
            const totAct=weekDays.filter(r=>r.actual>0).reduce((a,r)=>a+r.actual,0);
            const totGoal=weekDays.reduce((a,r)=>a+(r.goal||0),0);
            const pctLabel=totAct>0?'vs Actual':totLY>0?'vs LY':'';
            const pctVal=totAct>0&&totFC>0?(totAct-totFC)/totAct:totLY>0&&totFC>0?(totFC-totLY)/totLY:null;
            return tr({key:'ptot',style:{background:'rgba(245,158,11,.07)',borderTop:'.5px solid rgba(245,158,11,.3)'}},
              td({colSpan:2,style:{padding:'6px 10px',fontFamily:'var(--mono)',fontSize:'10px',fontWeight:700,color:'var(--amber)',textTransform:'uppercase',letterSpacing:'.5px'}},'PERIOD TOTAL · '+weekDays.length+' days'),
              td({style:{fontFamily:'var(--mono)',fontWeight:600}},totLY>0?f$(totLY):'—'),
              td(null,'—'),
              td({className:'fcc',style:{fontSize:'13px',fontWeight:700}},
                div(null,
                  div({style:{fontFamily:'var(--mono)',fontWeight:700}},f$(totFC)),
                  totLY>0?div({style:{fontSize:'8px',fontWeight:600,
                    color:totFC>=totLY?'#10b981':'var(--crit)'}},(totFC>=totLY?'+':'')+((totFC-totLY)/totLY*100).toFixed(2)+'% vs LY'):null
                )),
              // GC column — period total of actual GC, or forecast GC
              (()=>{
                const totGC   = weekDays.reduce((a,r)=>a+(r.actualGC||0),0);
                const totFcGC = weekDays.reduce((a,r)=>a+(r.forecastGC||0),0);
                return td({style:{textAlign:'center',fontFamily:'var(--mono)',fontSize:'9px',color:'var(--text3)'}},
                  totGC>0?div({style:{display:'flex',flexDirection:'column',alignItems:'center',lineHeight:1.3}},
                    span({style:{fontWeight:700,color:'var(--text2)'}},totGC.toLocaleString()),
                    span({style:{fontSize:'8px'}},totGC>0?'guests':'')
                  ):totFcGC>0?span({style:{fontStyle:'italic',fontSize:'8.5px'}},totFcGC.toLocaleString()):'—');
              })(),
              td({style:{fontFamily:'var(--mono)',fontWeight:600,color:'#60a5fa'}},
                div(null,
                  div(null,totAct>0?f$(totAct):'—'),
                  totAct>0&&totLY>0?div({style:{fontSize:'8px',fontWeight:600,
                    color:totAct>=totLY?'#10b981':'var(--crit)'}},(totAct>=totLY?'+':'')+((totAct-totLY)/totLY*100).toFixed(2)+'% vs LY'):null
                )),
              td({style:{fontFamily:'var(--mono)',fontWeight:600,color:'#4ade80'}},totGoal>0?f$(totGoal):'—'),
              td({colSpan:7},null), // T2W, T6W, OEPE, TPPH, Labor%, OPS×, AI VS ACT
              td({style:{fontFamily:'var(--mono)',fontSize:'11px',fontWeight:700,color:pctVal!=null?(pctVal>=0?'#4ade80':'var(--crit)'):'var(--text3)'}},
                pctVal!=null?fPct(pctVal,2)+' '+pctLabel:'—'),
              td(null)
            );
          })()
        ])
      )
    )
  );
}

// SECTION 11: INTELLIGENCE BRIEF
function Brief({store, rangeTotal, rangeLY}) {
  const imap={crit:'!!',watch:'▶▶',ok:'OK',fc:'FC'};
  const bcls={crit:'bi bi-crit',watch:'bi bi-watch',ok:'bi bi-ok',fc:'bi bi-fc'};
  const icls={crit:'biicon ic-crit',watch:'biicon ic-watch',ok:'biicon ic-ok',fc:'biicon ic-fc'};
  const tcls={crit:'bitext bt-crit',watch:'bitext bt-watch',ok:'bitext bt-ok',fc:'bitext bt-fc'};
  // If we have live range totals, re-compute the forecast finding with correct numbers
  const findings = rangeTotal&&rangeLY
    // rule:'forecast' must stay on this rebuilt finding — attachFindingMeta tags the one
    // buildBrief emits, and replacing it here without the rule would silently strip the
    // structured fields (severity/category/title/detail) on the store dashboard only.
    ? store.findings.filter(f=>f.t!=='fc').concat([{rule:'forecast',t:'fc',
        m:'AI FORECAST: '+f$(rangeTotal)+' projected this period ('+fPct((rangeTotal-rangeLY)/rangeLY,2)+' vs LY '+f$(rangeLY)+'). '
          +(rangeTotal>=rangeLY?'Bullish — sustained momentum across T2/T4/T6 trend windows.':'Model reflects current operational headwinds and trend pressure.'),
        severity:'info',category:'Forecast',icon:'🔮',dollars:0
      }])
    : store.findings;
  return div(null,
    div({className:'brief-hdr'}, 'Intelligence Brief — '+store.name, h(InfoIcon,{articleKey:'intelligence_brief'})),
    findings.map((f,i) =>
      div({key:i, className:bcls[f.t]},
        span({className:icls[f.t]}, imap[f.t]),
        span({className:tcls[f.t]}, f.m)
      )
    )

  );
}

// SECTION 12: SCORECARDS

// Trend-blended score badge (owner-requested 2026-11-04, memory/plan-ops-ctrl-score-redesign-
// 2026-11-04.md) — rendered next to the flat base score, never replacing it. `base` is the
// unchanged actual-vs-target opsScore/ctrlScore every sort/rollup/coaching threshold still
// reads; `blended` is pipeline.js's computeTrendBlendedScore output, which nudges that number
// up or down by the store's own recent trend. Hidden when they're within half a point of each
// other — a trend badge that always shows a near-identical number is noise, not signal.
function trendBlendBadge(base, blended) {
  if (base == null || blended == null || Math.abs(blended - base) < 0.5) return null;
  const up = blended > base;
  return span({style:{marginLeft:8,fontSize:'10px',fontFamily:'var(--mono)',fontWeight:600,
    color: up ? '#10b981' : '#ef4444'},
    title:'Trend-blended score: the flat '+base+'/100 actual-vs-target grade, adjusted by this store\'s own recent trend (damped, capped). Never replaces the base score — same actual-vs-target math everywhere else still uses '+base+'.'},
    (up?'↑ ':'↓ ')+blended.toFixed(0)+' trend-blended');
}

function OpsScorecard({store, settings}) {
  const {p, p2, p4, t} = store;
  const q2 = p2||p; const q4 = p4||p; // fallback to 6wk if not computed

  // [label, raw_6wk, raw_2wk, raw_4wk, target_raw, higher_better, note, fmt]
  // fmt: 'sec'|'pct'|'num'|'dollar'|null
  const opsRows = [
    ['OEPE W/O Parked (total day)', p.oepe, q2.oepe, q4.oepe, t.tOepe, false, 'Lower = faster DT', 'sec'],
    ['KVS Time/GC',     p.kvst, q2.kvst, q4.kvst, t.tKvst, false, 'Kitchen speed',      'sec'],
    ['KVS Healthy %',   p.kvsu!=null?p.kvsu*100:null, q2.kvsu!=null?q2.kvsu*100:null, q4.kvsu!=null?q4.kvsu*100:null,
                        t.tKvsu!=null?t.tKvsu*100:null, true,  'Dual-side utilization', 'pct'],
    ['DT Parked %',     p.park!=null?p.park*100:null, q2.park!=null?q2.park*100:null, q4.park!=null?q4.park*100:null,
                        t.tPark!=null?t.tPark*100:null, false, 'Pull-forward rate',  'pct'],
    ['TPPH',            p.tpph, q2.tpph, q4.tpph, t.tTpph, true,  'Trans/person hour',  'num'],
    ['R2P',             p.r2p,  q2.r2p,  q4.r2p,  90,      false, 'Dine-in speed ≤90s', 'sec'],
    ['Floor Compliance',p.floorCompliance!=null?p.floorCompliance*100:null,
                        q2.floorCompliance!=null?q2.floorCompliance*100:null,
                        q4.floorCompliance!=null?q4.floorCompliance*100:null,
                        90, true, 'Mgr floor notations', 'pct'],
  ];
  const laborRows = [
    ['Labor %',         p.laborPct*100, q2.laborPct*100, q4.laborPct*100, resolveLaborTarget(t)*100, null, '≤target = green', 'pct'],
    ['Act vs Need',     p.actVsNeed,    q2.actVsNeed,    q4.actVsNeed,    0,            null, 'Scheduling gap',  'num'],
    ['OT Hrs/Day',      p.otHrs,        q2.otHrs,        q4.otHrs,        2,            false,'OT discipline',   'num'],
    ['Avg Rate',        p.avgRate,      q2.avgRate,      q4.avgRate,      null,         null, '6-wk avg wage',   'dollar'],
    ['Salary Mgr Hrs',  p.salaryMgrHrs, q2.salaryMgrHrs, q4.salaryMgrHrs, null,        null, 'Fixed cost',      'num'],
  ];

  const fmtVal = (v, fmt) => {
    if(v==null||v===0&&fmt==='pct') return '—';
    if(fmt==='sec') return v>0?Math.round(v)+'s':'—';
    if(fmt==='pct') return v>0||v<0?fP(v/100,2):'—';
    if(fmt==='dollar') return v>0?'$'+fN(v,2):'—';
    if(fmt==='num') return v!=null?fN(v,v<10?2:0):'—';
    return v!=null?String(v):'—';
  };

  const varColor = (v2, tgt, hb) => {
    if(v2==null||tgt==null||tgt===0) return 'var(--text3)';
    const good = hb===null ? Math.abs(v2-tgt)<=tgt*.01 : hb ? v2>=tgt : v2<=tgt;
    return good ? '#10b981' : '#ef4444';
  };
  const varStr = (v2, tgt, fmt, hb) => {
    if(v2==null||tgt==null) return '—';
    const diff = v2-tgt;
    const s = (diff>=0?'+':'')+fN(diff, fmt==='pct'?1:fmt==='sec'?0:2);
    return fmt==='pct'?s+'pp':fmt==='sec'?s+'s':s;
  };

  const trendDir = (v2, v6) => {
    if(v2==null||v6==null||v6===0) return null;
    const pct = (v2-v6)/Math.abs(v6);
    return Math.abs(pct)<.02?null:pct>0?'↑':'↓';
  };

  const ScRow = ({row, isLabor}) => {
    const [l, v6, v2, v4, tgt, hb, note, fmt] = row;
    const vstr = varStr(v2, tgt, fmt, hb);
    const vcol = varColor(v2, tgt, hb);
    const trend = trendDir(v2, v6);
    const trendCol = hb===false ? (trend==='↓'?'#10b981':trend==='↑'?'#ef4444':null) : (trend==='↑'?'#10b981':trend==='↓'?'#ef4444':null);
    return tr(null,
      td({style:{padding:'5px 8px',color:'var(--text2)',fontSize:'10px'}},
        l, trend&&span({style:{fontSize:'10px',color:trendCol,marginLeft:3}},trend)
      ),
      td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',
        fontWeight:600,color:'var(--text)'}}, fmtVal(v2, fmt)),
      td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',
        color:'var(--text3)'}}, fmtVal(v4, fmt)),
      td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',
        color:'var(--text3)'}}, fmtVal(v6, fmt)),
      td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',
        color:'var(--text3)'}},
        tgt!=null?(fmt==='pct'?fP(tgt/100,2):fmt==='sec'?tgt+'s':fmt==='dollar'?'$'+fN(tgt,2):fN(tgt,1)):'—'),
      td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',
        fontWeight:600,color:vcol}}, vstr),
      td({style:{padding:'5px 8px',fontSize:'9px',color:'var(--text3)'}}, note)
    );
  };

  const THead = () => tr(null,
    th({style:{padding:'5px 8px',textAlign:'left',fontSize:'8px',textTransform:'uppercase',
      letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',minWidth:130}},'Metric'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',
      letterSpacing:'.3px',color:'#60a5fa',borderBottom:'.5px solid var(--bdr)',width:65}},'2-Wk'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',
      letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',width:65}},'4-Wk'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',
      letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',width:65}},'6-Wk'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',
      letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',width:65}},'Target'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',
      letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',width:55}},'Var'),
    th({style:{padding:'5px 8px',fontSize:'8px',textTransform:'uppercase',
      letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)'}}, 'Note')
  );

  return div({className:'sc-section'},
    div({className:'sc-hdr', style:{background:'rgba(56,189,248,.08)',color:'#7dd3fc',border:'.5px solid rgba(56,189,248,.2)'}},
      'OPERATIONAL METRICS',
      span({style:{fontSize:'9px',color:'var(--text3)',marginLeft:8,fontWeight:400}},'2-Wk = primary · ↑↓ vs 6-Wk trend'),
      span({style:{marginLeft:'auto',fontFamily:'var(--mono)',fontSize:'15px',color:gCol(store.opsScore)}},
        store.opsScore+' / 100 · '+grade(store.opsScore)+' '+gLbl(store.opsScore)),
      trendBlendBadge(store.opsScore, store.opsScoreBlended)
    ),
    tbl({className:'sc-tbl'},
      h('thead',null,
        tr(null,
          th({colSpan:1,style:{background:'var(--surf3)',borderBottom:'.5px solid var(--bdr)'}},''),
          th({colSpan:3,style:{background:'rgba(96,165,250,.06)',borderBottom:'.5px solid var(--bdr)',
            textAlign:'center',fontSize:'7px',color:'var(--text3)',fontWeight:700,letterSpacing:'.3px',
            textTransform:'uppercase',padding:'3px 8px'}},
            'ROLLING AVERAGES (2-Wk / 4-Wk / 6-Wk)'),
          th({colSpan:2,style:{background:'var(--surf3)',borderBottom:'.5px solid var(--bdr)'}},'')
        ),
        h(THead)
      ),
      h('tbody',null, opsRows.map((row,i)=>h(ScRow,{key:i,row})))
    ),
    div({style:{padding:'4px 10px',background:'rgba(96,165,250,.08)',border:'.5px solid rgba(96,165,250,.25)',borderRadius:'6px 6px 0 0',fontSize:'9px',fontWeight:700,letterSpacing:'.3px',color:'#60a5fa',marginTop:8}},'LABOR & SCHEDULING'),
    tbl({className:'sc-tbl', style:{borderTop:'none',borderRadius:'0 0 6px 6px'}},
      h('thead',null,
            tr(null,
              th({colSpan:1,style:{background:'var(--surf3)',borderBottom:'.5px solid var(--bdr)'}},''),
              th({colSpan:2,style:{background:'rgba(16,185,129,.06)',borderBottom:'.5px solid var(--bdr)',
                textAlign:'center',fontSize:'7px',color:'#34d399',fontWeight:700,letterSpacing:'.3px',
                textTransform:'uppercase',padding:'3px 8px'}},
                'ROLLING AVERAGES (2-Wk · 6-Wk)'),
              th({colSpan:2,style:{background:'var(--surf3)',borderBottom:'.5px solid var(--bdr)'}},'')
            ),
            h(THead)
          ),
      h('tbody',null, laborRows.map((row,i)=>h(ScRow,{key:i,row})))
    )
  );
}

function CtrlScorecard({store}) {
  const {p, p2, p4, t} = store;
  const q2 = p2||p; const q4 = p4||p;

  // THead shared with OpsScorecard style
  const THead = () => tr(null,
    th({style:{padding:'5px 8px',textAlign:'left',fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',minWidth:140}},'Metric'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'#60a5fa',borderBottom:'.5px solid var(--bdr)',width:65}},'2-Wk'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',width:65}},'4-Wk'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',width:65}},'6-Wk'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',width:65}},'Target'),
    th({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',width:55}},'Var'),
    th({style:{padding:'5px 8px',fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)'}},'Note')
  );

  // Ctrl rows: [label, 6wk_val, 2wk_val, 4wk_val, target, pass_fn, note]
  const groups = [
    {l:'CASH INTEGRITY', col:'rgba(239,68,68,.08)', bc:'rgba(239,68,68,.25)', tc:'var(--crit)', rows:[
      ['Cash Over/Short % (daily avg)',  p.cashOSPct,  q2.cashOSPct,  q4.cashOSPct,  t.tCashOSPct||-.001, v=>Math.abs(v||0)<=.005, 'pct3', (p._cashIntegrity&&p._cashIntegrity.pct!=null)?('Alert line 0.50% — last '+p._cashIntegrity.windowDays+' days read '+((p._cashIntegrity.pct>=0?'+':'')+(p._cashIntegrity.pct*100).toFixed(3))+'%'+(p._cashIntegrity.level==='crit'?' (CRITICAL)':p._cashIntegrity.level==='ok'?' (within line)':' (unconfirmed)')):'>0.5% = immediate review'],
      ['Drawer Opens/Day',   p.drawerOpens,q2.drawerOpens,q4.drawerOpens, t.tDrawer||50,      v=>v<=(t.tDrawer||50),   'num1', 'Excess opens = cash gap risk'],
    ]},
    {l:'POS INTEGRITY', col:'rgba(249,115,22,.08)', bc:'rgba(249,115,22,.25)', tc:'#fb923c', rows:[
      ['T-Red After %',      p.tRedAPct,   q2.tRedAPct,   q4.tRedAPct,   t.tRedAPct||.003,   v=>v<=(t.tRedAPct||.003),'pct2', 'Post-close voids = manipulation risk'],
      // Owner-caught 2026-11-05: Target/Var columns showed blank -- the tRedBPct target DOES
      // exist as a settable field (Targets Editor, 'tRedBPct' key) but this row never read it.
      // Still deliberately ungraded (passFn null, unlike T-Red After's v=>v<=... check) -- "Pre-
      // total voids, context dependent" per this row's own note -- a target now DISPLAYS when
      // the owner sets one, it just never turns this row green/red.
      ['T-Red Before %',     p.tRedBPct,   q2.tRedBPct,   q4.tRedBPct,   t.tRedBPct||null,   null,                    'pct2', 'Pre-total voids — context dependent'],
      ['POS Overrings/Day',  p.posOverCnt, q2.posOverCnt, q4.posOverCnt, 5,                  v=>v<=5,                 'num1', '>5/day = investigate'],
      ['Manual Refund/Day',  p.manualRefAmt,q2.manualRefAmt,q4.manualRefAmt,50,              v=>v<=50,                'dollar','Rising trend = flag'],
    ]},
    {l:'REFUND & DISCOUNT', col:'rgba(251,191,36,.08)', bc:'rgba(251,191,36,.2)', tc:'#fbbf24', rows:[
      ['Cash Refund/Day',    p.cashRefCnt, q2.cashRefCnt, q4.cashRefCnt, 2,                  v=>v<=2,                 'num1', 'Harder to audit than cashless'],
      ['Discount % Sales',   p.discPct,    q2.discPct,    q4.discPct,    t.tDiscPct||.05,    v=>v<=.065,              'pct1', '>6.5% without active LTO = check'],
    ]},
    {l:'MEAL ACTIVITY', col:'rgba(52,211,153,.08)', bc:'rgba(52,211,153,.2)', tc:'#34d399', rows:[
      ['Emp Meal/Day',       p.empMealAmt, q2.empMealAmt, q4.empMealAmt, null,               null,                    'dollar','Track for unusual patterns'],
      ['Mgr Meal/Day',       p.mgrMealAmt, q2.mgrMealAmt, q4.mgrMealAmt, null,               null,                   'dollar','Track for unusual patterns'],
    ]},
    {l:'OVERTIME', col:'rgba(96,165,250,.08)', bc:'rgba(96,165,250,.2)', tc:'#60a5fa', rows:[
      ['OT Hours/Day',       p.otHrs,      q2.otHrs,      q4.otHrs,      2,                  v=>v<=2,                 'num1', 'Compresses labor % fast'],
    ]},
  ];

  // A metric with ZERO observations must render '—', not 0.00%. A raw trailing average
  // returns 0 for both "no data" and a genuine zero, so compute6wk ships a `_cov`
  // observation-count map (obs6(), forecast.js) to tell the two apart.
  // Without this a store with no Controls upload showed a full column of 0.00% AND the
  // pass functions graded every one of them GREEN — missing data presented as compliance,
  // which is worse than showing nothing.
  //
  // The row tuples carry values rather than field names, so this maps label → field once
  // instead of restructuring twenty tuples.
  const COV_FIELD = {
    'Cash Over/Short % (daily avg)':'cashOSPct', 'Drawer Opens/Day':'drawerOpens',
    'T-Red After %':'tRedAPct', 'T-Red Before %':'tRedBPct',
    'POS Overrings/Day':'posOverCnt', 'Manual Refund/Day':'manualRefAmt',
    'Cash Refund/Day':'cashRefCnt', 'Discount % Sales':'discPct',
    'Emp Meal/Day':'empMealAmt', 'Mgr Meal/Day':'mgrMealAmt', 'OT Hours/Day':'otHrs',
  };
  // #178 item 4: this used to read ONLY store.p._cov (the 6-Wk window's own observation
  // count) and apply that single flag to all three displayed columns. compute6wk computes
  // a SEPARATE _cov scoped to whatever window it was called with (store.p2 for 2-Wk, store.p4
  // for 4-Wk, store.p for 6-Wk) — so a store with zero real observations in the trailing 2
  // weeks specifically, but at least one somewhere in the wider 6-week window, had its 2-Wk
  // "no data" guard silently pass (6-Wk coverage was nonzero) and fell through to the raw
  // `metricAvg(...) ?? 0` value — displaying "$0.00" instead of "—". Reported as "Employee
  // meals $0.00 at 2-wk"; every metric in this scorecard had the identical latent bug, Emp
  // Meal/Day was just the one someone noticed.
  const _cov2 = (store.p2 && store.p2._cov) || null;
  const _cov4 = (store.p4 && store.p4._cov) || null;
  const _cov6 = (store.p  && store.p._cov)  || null;
  const _noDataIn = (cov, label) => {
    const f = COV_FIELD[label];
    return !!(f && cov && cov[f] === 0);
  };
  const fmtV = (v, fmt) => {
    if(v==null) return '—';
    if(fmt==='pct3') return fP(v,2);
    if(fmt==='pct2') return fP(v,2);
    if(fmt==='pct1') return fP(v,2);
    if(fmt==='num1') return fN(v,1);
    if(fmt==='dollar') return '$'+fN(v,2);
    return fN(v,1);
  };

  return div({className:'sc-section', style:{marginTop:14}},
    div({className:'sc-hdr', style:{background:'rgba(249,115,22,.08)',color:'#fb923c',border:'.5px solid rgba(249,115,22,.2)'}},
      'CONTROLS INTEGRITY',
      span({style:{fontSize:'9px',color:'var(--text3)',marginLeft:8,fontWeight:400}},'2-Wk primary · ↑↓ vs 6-Wk'),
      span({style:{marginLeft:'auto',fontFamily:'var(--mono)',fontSize:'15px',color:gCol(store.ctrlScore)}},
        store.ctrlScore+' / 100 · '+grade(store.ctrlScore)+' '+gLbl(store.ctrlScore)),
      trendBlendBadge(store.ctrlScore, store.ctrlScoreBlended)
    ),
    groups.map((g,gi) =>
      div({key:gi, style:{marginBottom:8}},
        div({style:{padding:'4px 10px',background:g.col,border:`.5px solid ${g.bc}`,borderRadius:'6px 6px 0 0',fontSize:'9px',fontWeight:700,letterSpacing:'.3px',color:g.tc}}, g.l),
        tbl({className:'sc-tbl', style:{borderTop:'none',borderRadius:'0 0 6px 6px'}},
          h('thead',null, h(THead)),
          h('tbody',null, g.rows.map(([l,v6,v2,v4,tgt,passFn,fmt,note],ri) => {
            // Do not grade a metric we have no observations for — an absent value must
            // not score as a pass. Each column checks its OWN window's coverage now, not a
            // shared 6-Wk flag (#178 item 4).
            const noData2 = _noDataIn(_cov2, l);
            const noData4 = _noDataIn(_cov4, l);
            const noData6 = _noDataIn(_cov6, l);
            const pass = (!noData2 && passFn && v2!=null) ? passFn(v2) : null;
            const tgtStr = tgt!=null?(fmt.startsWith('pct')?fP(tgt,2):fmt==='dollar'?'$'+fN(tgt,2):fN(tgt,1)):'—';
            const varV = (!noData2 && v2!=null && tgt!=null) ? v2-tgt : null;
            const varS = varV!=null ? ((varV>=0?'+':'')+fmtV(Math.abs(varV),fmt).replace('$','')).replace('--','-') : '—';
            return tr({key:ri},
              td({style:{padding:'5px 8px',fontSize:'10px',color:'var(--text2)'}}, l),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',fontWeight:600,color:'var(--text)'}}, (noData2?'—':fmtV(v2,fmt))),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',color:'var(--text3)'}}, (noData4?'—':fmtV(v4,fmt))),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',color:'var(--text3)'}}, (noData6?'—':fmtV(v6,fmt))),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',color:'var(--text3)'}}, tgtStr),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',fontWeight:600,
                color:pass===null?'var(--text3)':pass?'#10b981':'#ef4444'}}, varV!=null?varS:'—'),
              td({style:{padding:'5px 8px',fontSize:'9px',color:'var(--text3)'}}, note)
            );
          }))
        )
      )
    )
  );
}

// PEAKS TAB COMPONENT
// AI Tab Insight — reusable AI button for any tab
function AITabInsight({buildPrompt, label}) {
  const [insight, setInsight] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [err,     setErr]     = React.useState(null);

  const run = async () => {
    setLoading(true); setErr(null); setInsight(null);
    try {
      const prompt = buildPrompt();
      const text = await callSageOnce([{role:'user', content:prompt}]);
      setInsight(text||'No insights generated.');
      // Store AI plan globally for printPlan to access
      if(label&&label.includes('Priority')) window._lastAIPriorityPlan=text;
    } catch(e){ setErr('AI error: '+e.message); }
    finally { setLoading(false); }
  };

  return div({style:{marginTop:12,borderTop:'.5px solid var(--bdr)',paddingTop:10}},
    div({style:{display:'flex',alignItems:'center',gap:8,marginBottom:6}},
      btn({className:'btn btn-sm',onClick:run,disabled:loading,
        style:{color:'#a5b4fc',borderColor:'rgba(165,180,252,.3)'}},
        loading?'⏳ Analyzing…':'💡 '+label),
      insight&&btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:()=>setInsight(null)},'✕')
    ),
    err&&div({style:{fontSize:'10px',color:'var(--crit)',padding:'6px 10px',background:'rgba(239,68,68,.06)',borderRadius:'var(--r)'}},err),
    insight&&div({style:{padding:'10px 12px',
      background:'rgba(165,180,252,.06)',borderRadius:'var(--r)',border:'.5px solid rgba(165,180,252,.2)'}},
      ...mdToNodes(insight),
      div({style:{marginTop:8,paddingTop:6,borderTop:'.5px solid rgba(165,180,252,.2)',fontSize:'9px',color:'var(--text3)',lineHeight:1.5}},
        'Assembled from this store’s real metrics, with AI writing the narrative — AI can make mistakes, so verify it for accuracy before acting on it.'))
  );
}

// mass-review notes 70 (2026-10-13) — a dedicated date-range filter for 3 Peaks, independent of
// the global weeksBack setting every other store-dash tab shares. null = the existing wb-
// trailing-window default (unchanged behavior); a real {id,s,e} picks an explicit window via
// analyzePeaks's new explicitRange param. Same DateRangeControl every other panel-contract-
// compliant panel uses (panel-contract.md), not a hand-rolled picker.
const PEAKS_DATE_PRESETS = DATE_RANGE_PRESETS.filter(p => ['28d','60d','90d','180d'].includes(p.id));

function PeaksTab({ds, loc, tgt, settings}) {
  const locStr = String(loc||'').trim();
  // peaksSvcRows/peaksSalesRows are lazy-loaded (egress audit, 2026-11-20). Trigger here, not
  // just inside autoFirstPeaks below -- hasPeaks (next line) reads ds.peaksSvcRows/
  // peaksSalesRows directly to decide whether to call autoFirstPeaks at all, so gating the
  // trigger behind that same check would never fire it for a store the (not-yet-loaded) manual
  // data covers but the auto daypartActivityRows stream doesn't.
  ensureLazyFill('peaksSvcRows');
  ensureLazyFill('peaksSalesRows');
  // Debug: check what locs are in peaks data
  const allPeakLocs = ds&&ds.peaksSvcRows ? [...new Set(ds.peaksSvcRows.map(r=>String(r.loc||'').trim()))] : [];
  // Auto-first (dispatch 2026-11-16): hasPeaks now also covers ds.daypartActivityRows (the
  // auto-derived replacement for the stale manual "3 Peaks" upload) — see store-analytics.js's
  // ShiftAnalysisTab for the full rationale and autoFirstPeaks for the merge logic.
  const hasPeaks = allPeakLocs.includes(locStr) ||
    (ds&&ds.peaksSalesRows&&ds.peaksSalesRows.some(r=>String(r.loc||'').trim()===locStr)) ||
    (ds&&ds.daypartActivityRows&&ds.daypartActivityRows.some(r=>String(r.loc||'').trim()===locStr));
  const record = ds&&ds.records&&ds.records[loc];
  const wb = settings.weeksBack||6;
  const [dateRange, setDateRange] = useState(null);
  const peaks = hasPeaks ? autoFirstPeaks(ds,loc,wb,dateRange) : null;
  const sliceInfo = {
    breakfast:{label:'Breakfast',time:'7:00 AM – 9:00 AM',color:'#f59e0b',bg:'rgba(245,158,11,.08)',bdr:'rgba(245,158,11,.25)'},
    lunch:    {label:'Lunch',    time:'11:00 AM – 2:00 PM',color:'#10b981',bg:'rgba(16,185,129,.08)',bdr:'rgba(16,185,129,.25)'},
    dinner:   {label:'Dinner',   time:'5:00 PM – 7:00 PM',color:'#818cf8',bg:'rgba(129,140,248,.08)',bdr:'rgba(129,140,248,.25)'},
  };
  if(!hasPeaks) return div({style:{padding:20}},
    div({className:'empty-st'},
      div({className:'empty-st-t'},'No 3 Peaks data for this store'),
      div({className:'empty-st-s',style:{maxWidth:480}},
        ds&&(ds.peaksSvcRows||[]).length>0
          ? div(null,
              div({style:{marginBottom:8}},'3 Peaks file IS loaded ('+( ds.peaksSvcRows||[]).length+' rows total) but store #'+locStr+' was not found in it.'),
              div({style:{marginBottom:6,fontSize:'11px',color:'var(--text3)'}},'Store numbers found in file: '),
              div({style:{display:'flex',flexWrap:'wrap',gap:4}},
                allPeakLocs.slice(0,20).map(l=>span({key:l,style:{fontFamily:'var(--mono)',fontSize:'10px',padding:'1px 6px',background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:3}},l))
              ),
              allPeakLocs.length>20&&div({style:{fontSize:'10px',color:'var(--text3)',marginTop:4}},'...and '+(allPeakLocs.length-20)+' more'),
              div({style:{marginTop:10,fontSize:'11px',color:'#f59e0b'}},
                '💡 If your store numbers match, check that the 3 Peaks file contains data for store #'+locStr+'. Some QSRSoft exports omit stores with no peak activity.'
              )
            )
          : 'Load a 3 Peaks YYYY-MM-DD to YYYY-MM-DD.xlsx file to activate peak hour analysis.'
      )
    )
  );
  return div(null,
    div({style:{marginBottom:12,padding:'8px 0',borderBottom:'.5px solid var(--bdr)',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}},
      div({style:{fontSize:'11px',fontWeight:600,color:'var(--text2)',textTransform:'uppercase',letterSpacing:'.5px'}},
        'Peak Hour Performance — '+(dateRange?dateRange.s+' to '+dateRange.e:wb+'-Week Avg')),
      div({style:{fontSize:'10px',color:'var(--text3)'}},loc+' · '+STORE_NAMES[loc]),
      div({style:{marginLeft:'auto',display:'flex',alignItems:'center',gap:6}},
        dateRange&&btn({onClick:()=>setDateRange(null),title:'Back to the default '+wb+'-week trailing average',
          style:{padding:'3px 9px',fontSize:9,borderRadius:'var(--r)',border:'.5px solid var(--bdr)',
            background:'transparent',color:'var(--text3)',cursor:'pointer'}},'↺ Default'),
        h(DateRangeControl,{presets:PEAKS_DATE_PRESETS,value:dateRange,onChange:setDateRange}))
    ),
    ['breakfast','lunch','dinner'].map(sl => {
      const info = sliceInfo[sl];
      const p = peaks&&peaks[sl];
      if(!p) return null;
      const oepeOk = p.oepe>0&&tgt.tOepe>0?p.oepe<=tgt.tOepe:null;
      const r2pOk  = p.r2p>0?p.r2p<=90:null;
      return div({key:sl, style:{background:info.bg,border:`.5px solid ${info.bdr}`,borderRadius:'var(--rl)',padding:'14px 16px',marginBottom:10}},
        div({style:{display:'flex',alignItems:'baseline',gap:10,marginBottom:12}},
          div({style:{fontSize:'14px',fontWeight:700,color:info.color}},info.label),
          div({style:{fontSize:'11px',color:'var(--text2)'}},info.time),
          p.count>0&&div({style:{fontSize:'10px',color:'var(--text3)',marginLeft:'auto'}},p.count+' sessions in window')
        ),
        div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(120px,1fr))',gap:8}},
          [
            {l:'OEPE (total day)',v:p.oepe>0?Math.round(p.oepe)+'s':'—',ok:oepeOk,tg:tgt.tOepe?'Target: '+tgt.tOepe+'s':''},
            {l:'R2P',v:p.r2p>0?Math.round(p.r2p)+'s':'—',ok:r2pOk,tg:'Target: ≤90s'},
            {l:'KVS Time',v:p.kvst>0?Math.round(p.kvst)+'s':'—',ok:p.kvst>0&&tgt.tKvst>0?p.kvst<=tgt.tKvst:null,tg:tgt.tKvst?'Target: '+tgt.tKvst+'s':''},
            {l:'TPPH',v:p.tpph>0?p.tpph.toFixed(2):'—',ok:p.tpph>0&&tgt.tTpph>0?p.tpph>=tgt.tTpph:null,tg:tgt.tTpph?'Target: '+tgt.tTpph:''},
            {l:'DT Parked %',v:p.parkPct>0?fP(p.parkPct,2):'—',ok:p.parkPct>0&&tgt.tPark>0?p.parkPct<=tgt.tPark:null,tg:tgt.tPark?'Target: '+fP(tgt.tPark):''},
            {l:'Net Sales',v:p.netSales>0?f$(p.netSales):'—',ok:null,tg:'Peak window total'},
            {l:'Transactions',v:p.gc>0?Math.round(p.gc):'—',ok:null,tg:'Peak window GC'},
            {l:'Avg Check',v:p.avgCheck>0?'$'+p.avgCheck.toFixed(2):'—',ok:null,tg:'Peak avg check'},
          ].map((k,i)=>div({key:i,className:'kcard',style:{background:'rgba(0,0,0,.15)'}},
            div({className:'kl'},k.l),
            div({className:'kv',style:{color:k.ok===null?'var(--text)':k.ok?'#10b981':'#f97316',fontSize:'15px'}},k.v),
            div({className:'ks',style:{color:k.ok===null?'var(--text3)':k.ok?'#065f46':'#7c2d12'}},k.tg)
          ))
        )
      );
    }),
    record && div({style:{marginTop:16}},
      div({className:'sec-lbl',style:{marginBottom:10}},'Store All-Time Records'),
      div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(180px,1fr))',gap:8}},
        Object.entries(record).filter(([k])=>k!=='loc').map(([k,v],i)=>
          div({key:i,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'9px 11px'}},
            div({style:{fontSize:'9px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px',marginBottom:3}},v.label),
            div({style:{fontFamily:'var(--mono)',fontSize:'15px',fontWeight:700,color:'#f59e0b'}},
              typeof v.value==='number'&&v.value>1000?f$(v.value):typeof v.value==='number'?v.value.toFixed(2):v.value
            ),
            v.date&&div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},'Set: '+v.date.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}))
          )
        )
      )
    ),
    hasPeaks&&div({style:{margin:'0 0 10px',padding:'8px 12px',background:'rgba(96,165,250,.06)',border:'.5px solid rgba(96,165,250,.2)',borderRadius:'var(--r)',fontSize:'9px',color:'#60a5fa'}},
      '💡 ',span({style:{fontWeight:700}},'3 Peaks × Labor Gap'),' — cross-references peak-hour OEPE against same-day labor % to reveal understaffed high-OEPE days. Available in the ',span({style:{fontWeight:700}},'Shift Analysis'),' tab → scroll past "Peak Daypart Performance."'
    ),
    hasPeaks&&h(AITabInsight,{
      label:'AI Analysis — 3 Peaks',
      buildPrompt:()=>{
        const storeName=STORE_NAMES[loc]||loc;
        const bk=peaks&&peaks.breakfast||{}, ln=peaks&&peaks.lunch||{}, dn=peaks&&peaks.dinner||{};
        const fv = (v,suffix) => v>0?(+v.toFixed(v<10?2:0))+suffix:'no data';
        return 'You are a McDonald\'s service speed expert. Analyze this 3 Peaks data for '+storeName+' (#'+loc+').\n\n'+
          'BREAKFAST — OEPE: '+fv(bk.oepe,'s')+' | R2P: '+fv(bk.r2p,'s')+' | TPPH: '+fv(bk.tpph,'')+' | Park%: '+fv(bk.parkPct*100,'%')+'\n'+
          'LUNCH     — OEPE: '+fv(ln.oepe,'s')+' | R2P: '+fv(ln.r2p,'s')+' | TPPH: '+fv(ln.tpph,'')+' | Park%: '+fv(ln.parkPct*100,'%')+'\n'+
          'DINNER    — OEPE: '+fv(dn.oepe,'s')+' | R2P: '+fv(dn.r2p,'s')+' | TPPH: '+fv(dn.tpph,'')+' | Park%: '+fv(dn.parkPct*100,'%')+'\n\n'+
          'Give 3-5 specific, actionable recommendations to improve speed and throughput. Call out which daypart needs the most attention first. Include specific tactics for EXPO discipline, pre-sell, and order accuracy. Be direct.';
      }
    })
  );
}

function generatePlan(store, settings) {
  const {p,t,findings,opsScore:os,ctrlScore:cs,loc} = store;
  const crits  = findings.filter(f=>f.t==='crit');
  const watchs = findings.filter(f=>f.t==='watch');
  const oks    = findings.filter(f=>f.t==='ok');
  const green  = (settings&&settings.laborGreenPct||0.5)/100;
  const yellow = (settings&&settings.laborYellowPct||1.5)/100;

  // Build priority actions from findings + metric gaps
  const actions = [];

  // OT first if critical
  if((p.otHrs||0)>2) {
    const otCost = Math.round((p.otHrs||0)*1.5*(p.avgRate||12)*30);
    actions.push({
      priority:'HIGH', category:'Labor Cost', icon:'💰',
      issue:`Overtime averaging ${(p.otHrs||0).toFixed(1)} hrs/day`,
      target:'≤ 2.0 OT hrs/day',
      gap:`${((p.otHrs||0)-2).toFixed(1)} hrs over`,
      cost:`~$${otCost.toLocaleString()}/month in OT premium`,
      steps:[
        'Audit current schedule for structural OT causes (shift overlap, early call-ins, late closures). Review current staffing levels vs. projected need',
        'Review peak coverage — is OT driven by volume or scheduling gaps?',
        'Set hard stop on voluntary OT without manager approval',
        'Schedule 30-min review with the store manager — identify which specific shifts are generating OT',
        'Implement daily OT tracking visible to all managers'
      ],
      week1:'Identify top 3 OT-generating shifts. Document and present findings.',
      week2:'New schedule implemented. Track week-over-week OT change to validate improvement.',
      week3:'Track compliance. Address any schedule drift immediately.',
      week4:'Measure result. Target: OT ≤ 2.0/day. Recalibrate if needed.'
    });
  }

  // Cash O/S if elevated
  // Duet third-check card 2: graded off the SAME 30-day, dollar-weighted, Operations-Report-confirmed
  // verdict (cash-integrity.js) every alert card uses — not a second copy of the 0.5% line on a 42-day
  // mean. 'crit' → CRITICAL, 'unconfirmed'/'unverified' → HIGH (needs confirming), 'ok' → nothing; a
  // hand-built `p` with no evaluator result keeps the old field.
  const _cashCi=p._cashIntegrity;
  const _cashPct=_cashCi&&_cashCi.pct!=null?_cashCi.pct:(p.cashOSPct||0);
  const _cashRaise=_cashCi?(_cashCi.level==='crit'||_cashCi.level==='unconfirmed'||_cashCi.level==='unverified'):Math.abs(p.cashOSPct||0)>.003;
  if(_cashRaise) {
    actions.push({
      priority:(_cashCi?_cashCi.level==='crit':Math.abs(p.cashOSPct||0)>.005)?'CRITICAL':'HIGH', category:'Cash Integrity', icon:'🔒',
      issue:`Cash Over/Short at ${(_cashPct*100).toFixed(2)}% of sales${_cashCi&&_cashCi.windowDays?` over the last ${_cashCi.windowDays} days`:''}`,
      target:'Within the 0.50% alert line',
      gap:`${Math.max(0,Math.abs(_cashPct)*100-.5).toFixed(2)}% over the alert line`,
      cost:`~$${Math.round(Math.abs(_cashPct)*(p.laborPct>0?120000:80000))}/yr estimated exposure`,
      steps:[
        'Pull register-level report for last 30 days — identify which drawers/shifts are driving variance',
        'Compare deposit slips to POS daily summary for each day in the period',
        'Review drawer open frequency by cashier — high opens correlate with cash gaps',
        'Implement double-count protocol at shift change for all drawers over ±$5',
        'Supervisor spot-count at least 3 drawers per week unannounced'
      ],
      week1:'Complete register audit review. Flag top 3 high-risk employees to supervisor.',
      week2:'Double-count protocol live on all shifts. Review first week results.',
      week3:'Compare O/S trend week-over-week. Hold individual coaching if still elevated.',
      week4:'Target: back inside the 0.50% alert line. If not achieved, escalate to full video audit.'
    });
  }

  // OEPE if elevated
  if((t.tOepe||0)>0&&(p.oepe||0)>t.tOepe+10) {
    const gapSec = Math.round((p.oepe||0)-t.tOepe);
    actions.push({
      priority:'HIGH', category:'Drive-Thru Speed', icon:'⏱',
      issue:`OEPE at ${Math.round(p.oepe||0)}s vs ${t.tOepe}s target (+${gapSec}s)`,
      target:`≤ ${t.tOepe}s OEPE`,
      gap:`${gapSec} seconds above target`,
      // Duet card 13(d): the invented "gap/30s x 4 abandoned cars per peak hour" estimate had no source; lost-car
      // impact isn't measured (no line-abandonment feed), so say that instead of a made-up number.
      cost:`Lost-car impact not measured yet (no line-abandonment data connected)`,
      steps:[
        'Time-study the window sequence: order → cashier → expo → delivery. Identify the longest dwell point.',
        'Review beverage staging — pre-positioned vs made-to-order at window is the single biggest OEPE lever',
        'Check pull-time execution — cars being held at window instead of stacked',
        'Review crew positioning during peak: dedicated window vs flex roles',
        'Set OEPE visible on KVS or digital board during peak hours for real-time awareness'
      ],
      week1:'Conduct window time-study during top 2 peak windows. Document dwell breakdown.',
      week2:'Implement top fix (usually beverage staging or pull timing). Measure.',
      week3:'Track OEPE daily. Coach any shift running >15s over target.',
      week4:`Target: ${t.tOepe}s or better. Document what worked — replicate across shifts.`
    });
  }

  // T-Red After if elevated
  if((t.tRedAPct||0)>0&&(p.tRedAPct||0)>t.tRedAPct*1.3) {
    actions.push({
      priority:'CRITICAL', category:'POS Integrity', icon:'🚨',
      issue:`T-Red After at ${((p.tRedAPct||0)*100).toFixed(2)}% (target: ${((t.tRedAPct||0)*100).toFixed(2)}%)`,
      target:`≤ ${((t.tRedAPct||0)*100).toFixed(2)}% T-Red After`,
      gap:`${(((p.tRedAPct||0)-(t.tRedAPct||0))*100).toFixed(2)}% above target`,
      cost:'Unquantifiable — integrity risk. Cannot be left unaddressed.',
      steps:[
        'Pull T-Red After report by register and by shift — isolate timing and location',
        'Cross-reference with video for top 5 T-Red After dates in the period',
        'Review with store manager — has this been tracked and addressed previously?',
        'Set up daily T-Red After alert — any day over threshold triggers same-day review',
        'Require manager approval for any Reduction after Total is pressed on ePOS over $5'
      ],
      week1:'Complete video cross-reference on top 5 events. Document findings.',
      week2:'Approval process live for Reductions after Total is pressed on ePOS. Track compliance.',
      week3:'Review T-Red After trend. Any repeat patterns = escalate.',
      week4:'Target: at or below threshold. Ongoing weekly monitoring required.'
    });
  }

  // TPPH if below target (higher-is-better, unlike OEPE/T-Red above)
  if((t.tTpph||0)>0&&(p.tpph||0)>0&&(p.tpph||0)<t.tTpph*0.9) {
    const gapPct = ((t.tTpph-p.tpph)/t.tTpph*100);
    actions.push({
      priority:'HIGH', category:'Labor Productivity', icon:'⚡',
      issue:`TPPH at ${p.tpph.toFixed(2)} vs ${t.tTpph.toFixed(2)} target`,
      target:`≥ ${t.tTpph.toFixed(2)} TPPH`,
      gap:`${gapPct.toFixed(1)}% below target`,
      cost:'Over-scheduled relative to transaction volume — direct labor-hour waste',
      steps:[
        'Compare scheduled hours to actual transaction volume by daypart — identify where staffing outpaces demand',
        'Review position assignments during slow windows — are crew stacked on non-critical stations?',
        'Cross-check against Labor % and OT — a low TPPH with normal Labor % usually means over-scheduling, not under-selling',
        'Adjust the schedule template for the dayparts showing the largest gap',
        'Track TPPH daily alongside OEPE — productivity and speed should move together, not trade off'
      ],
      week1:'Pull daypart-level TPPH for the last 2 weeks. Identify the worst dayparts.',
      week2:'Revised schedule template live for those dayparts. Track daily TPPH.',
      week3:'Measure improvement. Confirm speed metrics (OEPE) did not degrade.',
      week4:`Target: ${t.tTpph.toFixed(2)} TPPH or better. Recalibrate schedule template if needed.`
    });
  }

  // Labor % if off. #164: laborTgt is the resolved target (tCrewLabor) — same basis
  // computeOpsScore and the WATCH-LABOR finding use, not t.tLabor directly.
  const laborTgt = resolveLaborTarget(t);
  const laborDiff = (p.laborPct||0)-(laborTgt||0);
  if(laborTgt>0&&Math.abs(laborDiff)>yellow) {
    actions.push({
      priority:Math.abs(laborDiff)>.03?'HIGH':'MEDIUM', category:'Labor Management', icon:'👥',
      issue:`Labor % at ${((p.laborPct||0)*100).toFixed(2)}% vs ${((laborTgt||0)*100).toFixed(2)}% target`,
      target:`${((laborTgt||0)*100).toFixed(2)}% ± ${(yellow*100).toFixed(2)}%`,
      gap:`${(Math.abs(laborDiff)*100).toFixed(2)}% ${laborDiff>0?'over':'under'} target`,
      cost:laborDiff>0?`~$${Math.round(laborDiff*80000*12/52)}/week above labor budget`:'Under-labor may be impacting service',
      steps:[
        laborDiff>0?'Verify floor management compliance first — incomplete floor notations inflate variable hours':'Confirm staffing levels are meeting traffic demand',
        'Review schedule against actual punches — identify early arrivals, late departures, and no-shows',
        'Compare act vs need vs actual hours by day — scheduling gap or over-schedule?',
        laborDiff>0?'Establish schedule approval process: manager builds → supervisor approves before posting':'Consider adding strategic positions during proven high-volume windows',
        'Track labor % daily, not just weekly — catch problems before they compound'
      ],
      week1:'Complete schedule vs punch audit for last 2 weeks. Document gaps.',
      week2:'Revised scheduling process live. First full week of new approach.',
      week3:'Measure improvement. Is labor % moving toward target?',
      week4:`Target: ${((laborTgt||0)*100).toFixed(2)}% ± ${(yellow*100).toFixed(2)}%. Adjust and continue.`
    });
  }

  // If no critical issues, add a continuous improvement action
  if(actions.length===0) {
    actions.push({
      priority:'MAINTAIN', category:'Continuous Improvement', icon:'📈',
      issue:'All primary metrics within acceptable ranges',
      target:'Sustain current performance while driving top-line growth',
      gap:'Focus shifts from correction to optimization',
      cost:'Opportunity cost: each 1% OEPE improvement → ~3 additional transactions/peak',
      steps:[
        'Document what is working well — standardize and train to these practices',
        'Identify the single metric closest to threshold — address it proactively',
        'Set a stretch goal: if OEPE is at target, can you beat it by 5s this month?',
        'Share this store\'s strengths with other stores in the patch',
        'Review records data — which all-time bests are reachable this period?'
      ],
      week1:'Document top 3 operational strengths and how they are being maintained.',
      week2:'Identify stretch metric. Set measurable goal.',
      week3:'Mid-period check: on track for stretch goal?',
      week4:'Assess results. Celebrate wins. Set next period targets.'
    });
  }

  const overallHealth = os>80&&cs>80?'STRONG':os>70&&cs>70?'SOLID':crits.length>0?'NEEDS ATTENTION':'DEVELOPING';
  const outlook = store.pSales>store.pLY?'Positive trend — store is running ahead of prior year.':store.pLY>0?'Store is running behind prior year. Sales-side focus needed alongside ops improvements.':'Insufficient LY data for trend comparison.';

  return {actions, overallHealth, outlook, crits, watchs, oks, os, cs};
}

function ActionPlanTab({store, ds, settings, dateRange}) {
  const plan = useMemo(()=>generatePlan(store,settings),[store,settings]);
  const {p,t} = store;
  const printPlan = () => {
    const priorityColor={CRITICAL:'#dc2626',HIGH:'#ea580c',MEDIUM:'#d97706',MAINTAIN:'#16a34a'};
    const actionHtml=plan.actions.map(a=>`
      <div style="border:1px solid #ddd;border-radius:6px;padding:14px 16px;margin-bottom:14px;page-break-inside:avoid">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
          <span style="font-size:18px">${a.icon}</span>
          <div>
            <span style="background:${priorityColor[a.priority]||'#666'};color:white;font-size:10px;font-weight:700;padding:2px 8px;border-radius:3px">${a.priority}</span>
            <strong style="margin-left:8px;font-size:14px">${a.category}</strong>
          </div>
        </div>
        <p style="margin:4px 0;font-size:13px"><strong>Issue:</strong> ${a.issue}</p>
        <p style="margin:4px 0;font-size:13px"><strong>Target:</strong> ${a.target}</p>
        <p style="margin:4px 0;font-size:12px;color:#555"><strong>Gap:</strong> ${a.gap}</p>
        ${a.cost?`<p style="margin:4px 0 10px;font-size:12px;color:#555"><strong>Impact:</strong> ${a.cost}</p>`:''}
        <div style="margin:10px 0">
          <strong style="font-size:11px;text-transform:uppercase;letter-spacing:.5px">Action Steps</strong>
          <ol style="margin:6px 0 0;padding-left:18px;font-size:12px;line-height:1.7">
            ${a.steps.map(s=>`<li>${s}</li>`).join('')}
          </ol>
        </div>
        <div style="background:#f8f8f8;border-radius:4px;padding:10px;margin-top:8px;font-size:11px">
          <strong>Checkpoints:</strong><br>
          Week 1: ${a.week1}<br>Week 2: ${a.week2}<br>Week 3: ${a.week3}<br>Week 4: ${a.week4}
        </div>
      </div>`).join('');
    const html = `<!DOCTYPE html><html><head><title>Action Plan — ${store.name}</title>
      <style>body{font-family:Arial,sans-serif;padding:28px;color:#111;max-width:800px;margin:0 auto}
      h1{font-size:22px;margin-bottom:4px}h2{font-size:14px;font-weight:600;margin:18px 0 6px;color:#333;border-bottom:1px solid #eee;padding-bottom:4px}
      p{margin:0 0 6px;font-size:13px}@page{margin:.6in}
/* ═══════════════════════════════════════════
   SIDEBAR & TOPBAR — v0.dev layout
═══════════════════════════════════════════ */

/* Sidebar scrollbar */
aside::-webkit-scrollbar{width:4px;}
aside::-webkit-scrollbar-track{background:transparent;}
aside::-webkit-scrollbar-thumb{background:var(--bdr2);border-radius:2px;}

/* Smooth sidebar hover states */
.sidebar-nav-item{
  display:flex;align-items:center;gap:8px;
  padding:5px 10px;border-radius:var(--r);
  cursor:pointer;font-size:12px;font-weight:400;
  color:var(--text2);transition:all .12s;
  user-select:none;
}
.sidebar-nav-item:hover{background:var(--surf2);color:var(--text);}
.sidebar-nav-item.active{
  background:var(--adim);color:var(--amber);font-weight:600;
}
.sidebar-section-label{
  font-size:9px;font-weight:700;letter-spacing:.8px;
  text-transform:uppercase;color:var(--text3);
  padding:10px 10px 3px;margin-top:2px;
}

/* KPI strip */
.kpi-strip{
  display:flex;flex-direction:row;align-items:stretch;gap:0;
  background:var(--surf);border-bottom:.5px solid var(--bdr);
  overflow-x:auto;flex-shrink:0;width:100%;
}
.kpi-tile{
  display:flex;flex-direction:column;gap:2px;
  padding:8px 20px;flex-shrink:0;
  border-right:.5px solid var(--bdr);
}
.kpi-tile-label{
  font-size:9px;font-weight:700;letter-spacing:.6px;
  text-transform:uppercase;color:var(--text3);
}
.kpi-tile-value{
  font-size:16px;font-weight:700;font-family:var(--mono);
  color:var(--amber);line-height:1;
}
.kpi-tile-trend{
  display:flex;align-items:center;gap:3px;
  font-size:9px;font-family:var(--mono);
}

/* Projection cell colors (v0.dev style) */
.proj-cell-above-strong{background:rgba(16,185,129,.18);}
.proj-cell-above{background:rgba(16,185,129,.09);}
.proj-cell-below{background:rgba(239,68,68,.09);}
.proj-cell-below-strong{background:rgba(239,68,68,.18);}
.proj-cell-actual{border-top:2px solid rgba(16,185,129,.4);}
.proj-cell-projected{border-top:2px solid rgba(100,116,139,.3);}

/* Pulse animation */
@keyframes pulse{
  0%,100%{opacity:1;}
  50%{opacity:.5;}
}

</style></head><body>
      <h1>📋 Action Plan — ${store.name}</h1>
      <p style="color:#666;font-size:12px">${settings.districtName} · Store #${store.loc} · Generated ${new Date().toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})}</p>
      <div style="display:flex;gap:12px;margin:12px 0;flex-wrap:wrap">
        <div style="padding:8px 14px;background:#f0f9f4;border:1px solid #bbf7d0;border-radius:4px;font-size:12px"><strong>Ops Health:</strong> ${store.opsScore}/100</div>
        <div style="padding:8px 14px;background:#fff7ed;border:1px solid #fed7aa;border-radius:4px;font-size:12px"><strong>Controls:</strong> ${store.ctrlScore}/100</div>
        <div style="padding:8px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:4px;font-size:12px"><strong>Status:</strong> ${plan.overallHealth}</div>
      </div>
      <h2>OVERALL OUTLOOK</h2><p>${plan.outlook}</p>
      <h2>PRIORITY ACTION ITEMS</h2>${actionHtml}
      ${window._lastAIPriorityPlan ? `<h2>AI COACHING ANALYSIS</h2>
        <div style="background:#f8f8f8;border-left:4px solid #c8a840;padding:16px 20px;margin-top:8px;border-radius:0 6px 6px 0;font-size:12px;line-height:1.8;white-space:pre-wrap">${window._lastAIPriorityPlan.replace(/\*\*(.*?)\*\*/g,'<strong>$1</strong>').replace(/^## (.*$)/gm,'<strong style=\"font-size:13px\">$1</strong><br>').replace(/^### (.*$)/gm,'<em>$1</em><br>').replace(/^- (.*$)/gm,'• $1<br>').replace(/\n/g,'<br>')}</div>
        <p style="color:#999;font-size:10px;margin-top:6px">Assembled from this store’s real priority-item data above, with AI writing the analysis — AI can make mistakes, so verify it for accuracy before acting on it.</p>` : ''}
      <p style="color:#999;font-size:10px;margin-top:20px;border-top:1px solid #eee;padding-top:8px">Generated by Meridian · ${settings.districtName}</p>
      </body></html>
`;
    printHtml(html);
  };

  const priorityColors={CRITICAL:{bg:'rgba(244,63,94,.08)',bdr:'rgba(244,63,94,.3)',tc:'var(--crit)'},HIGH:{bg:'rgba(249,115,22,.07)',bdr:'rgba(249,115,22,.3)',tc:'#fb923c'},MEDIUM:{bg:'rgba(245,158,11,.07)',bdr:'rgba(245,158,11,.25)',tc:'var(--warn)'},MAINTAIN:{bg:'rgba(16,185,129,.06)',bdr:'rgba(16,185,129,.25)',tc:'#34d399'}};

  return div(null,
    div({style:{display:'flex',alignItems:'center',gap:10,marginBottom:14,flexWrap:'wrap'}},
      div({style:{flex:1}},
        div({style:{fontSize:'14px',fontWeight:700}},'📋 Action Plan — '+store.name),
        div({style:{fontSize:'11px',color:'var(--text2)',marginTop:2}},
          'Status: ',span({style:{fontWeight:600,color:plan.overallHealth==='STRONG'?'#10b981':plan.overallHealth==='SOLID'?'#84cc16':'#f97316'}},plan.overallHealth),
          ' · Ops: '+plan.os+'/100 · Controls: '+plan.cs+'/100'
        )
      ),
      btn({className:'btn btn-sm',onClick:printPlan},'⎙ Print Plan')
    ),
    div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'10px 14px',marginBottom:14,fontSize:'11px',color:'var(--text2)',lineHeight:1.6}},
      span({style:{fontWeight:600,color:'var(--text)'}},'30-Day Outlook: '),plan.outlook
    ),
    plan.actions.map((a,i)=>{
      const pc=priorityColors[a.priority]||priorityColors.MEDIUM;
      const [open,setOpen]=useState(true);
      return div({key:i,style:{background:pc.bg,border:`.5px solid ${pc.bdr}`,borderRadius:'var(--r)',marginBottom:10,overflow:'hidden'}},
        div({style:{padding:'10px 14px',display:'flex',alignItems:'center',gap:10,cursor:'pointer'},onClick:()=>setOpen(o=>!o)},
          span({style:{fontSize:'18px',flexShrink:0}},a.icon),
          div({style:{flex:1}},
            div({style:{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}},
              span({style:{fontSize:'9px',fontWeight:700,padding:'2px 7px',borderRadius:3,background:pc.bdr,color:pc.tc}},a.priority),
              span({style:{fontSize:'12px',fontWeight:600}},a.category)
            ),
            div({style:{fontSize:'11px',color:'var(--text2)',marginTop:2}},a.issue)
          ),
          span({style:{fontSize:'12px',color:'var(--text3)'}}),open?'▲':'▼'
        ),
        open&&div({style:{padding:'0 14px 12px',borderTop:`.5px solid ${pc.bdr}`}},
          div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:6,margin:'10px 0',fontSize:'11px'}},
            div(null,span({style:{color:'var(--text3)'}},'Target: '),span({style:{fontWeight:600}},a.target)),
            div(null,span({style:{color:'var(--text3)'}},'Gap: '),span({style:{fontWeight:600,color:pc.tc}},a.gap))
          ),
          a.cost&&div({style:{fontSize:'10px',color:'var(--text3)',marginBottom:8}},a.cost),
          div({style:{marginBottom:10}},
            div({style:{fontSize:'10px',fontWeight:600,textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text2)',marginBottom:6}},'Action Steps'),
            a.steps.map((step,si)=>div({key:si,style:{display:'flex',gap:8,fontSize:'11px',padding:'4px 0',borderBottom:`.5px solid ${pc.bdr}`,lineHeight:1.5}},
              span({style:{fontFamily:'var(--mono)',fontSize:'10px',color:pc.tc,flexShrink:0,paddingTop:1}},(si+1)+'.'),
              span(null,step)
            ))
          ),
          div({style:{background:'var(--surf)',borderRadius:'var(--r)',padding:'10px 12px',fontSize:'10px'}},
            div({style:{fontWeight:600,marginBottom:6,color:'var(--text2)',textTransform:'uppercase',letterSpacing:'.4px'}},'4-Week Checkpoints'),
            ['Wk 1','Wk 2','Wk 3','Wk 4'].map((wl,wi)=>div({key:wi,style:{display:'flex',gap:8,padding:'3px 0',borderBottom:wi<3?`.5px solid var(--bdr)`:'none'}},
              span({style:{fontFamily:'var(--mono)',color:pc.tc,fontWeight:700,minWidth:32,flexShrink:0}},wl),
              span({style:{color:'var(--text2)'}},[a.week1,a.week2,a.week3,a.week4][wi])
            ))
          )
        )
      );
    }),
    plan.oks.length>0&&div({style:{marginTop:8}},
      div({style:{fontSize:'10px',fontWeight:600,textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',marginBottom:8}},'Strengths to Protect'),
      plan.oks.slice(0,3).map((f,i)=>div({key:i,style:{fontSize:'11px',color:'#34d399',padding:'4px 10px',background:'rgba(52,211,153,.06)',border:'.5px solid rgba(52,211,153,.2)',borderRadius:'var(--r)',marginBottom:4}},f.m))
    )
  );
}

// DISTRICT GRID (SECTION 13a)
function StoreCard({store, onSelect, priceChange}) {
  const {p, t, opsScore, ctrlScore, name, loc, vel, pSales, pLY} = store;
  const combined = Math.round(opsScore*0.6+ctrlScore*0.4);

  // FL = gold accent, OK = blue accent; look up state from INV_ORG_COORDS (STORE_COORDS has no state field)
  const isFl = INV_ORG_COORDS[loc]?.state === 'FL';
  const orgAccent = isFl ? '#f5bc00' : '#1D4ED8';
  const orgLabel  = isFl ? 'FL' : 'OK';

  const healthColor = combined>=80?'#10b981':combined>=65?'#f59e0b':'#ef4444';
  const healthLabel = combined>=80?'Model healthy':combined>=65?'Watch zone':'Needs attention';

  // Metric status color: lowerBetter means over-target is bad
  const metCol = (val, tgt, lowerBetter) => {
    if(!val||!tgt) return '#94a3b8';
    if(lowerBetter) return val<=tgt?'#10b981':val<=tgt*1.05?'#f59e0b':'#ef4444';
    return val>=tgt?'#10b981':val>=tgt*0.95?'#f59e0b':'#ef4444';
  };

  const fmtSales = v => !v ? '—' : fmtCompact$(v);
  const vsLY = pSales>0&&pLY>0 ? (pSales-pLY)/pLY : null;

  const crits = store.findings.filter(f=>f.t==='crit');
  const warns  = store.findings.filter(f=>f.t==='warn'||f.t==='watch');
  const topIssue = crits.length?crits[0]:warns[0];
  const _issueTxt = topIssue?(topIssue.m||'').replace(/^(CRITICAL|WATCH|INTEGRITY ALERT)\s*—\s*/,''):'';

  const tileBdr = crits.length?'rgba(239,68,68,.25)':warns.length?'rgba(245,158,11,.2)':'var(--bdr)';

  return div({className:'store-card',onClick:()=>onSelect(store),style:{
    borderRadius:'var(--r)',border:'.5px solid '+tileBdr,
    background:'var(--surf2)',overflow:'hidden',display:'flex',
    flexDirection:'column',cursor:'pointer'}},

    // 4px top accent bar: blue for FL, gold for OK
    div({style:{height:4,background:orgAccent,flexShrink:0}}),

    div({style:{padding:'9px 10px',display:'flex',flexDirection:'column',gap:7,flex:1}},

      // Header: store name + org chip
      div({style:{display:'flex',alignItems:'flex-start',gap:4}},
        div({style:{flex:1,minWidth:0}},
          div({style:{fontWeight:800,fontSize:'11.5px',lineHeight:'15px',
            whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',color:'var(--text)'}},
            // Item 6, UI/UX review 2026-12-15: `hasRecords` means "this store appears in the
            // uploaded all-time-records workbook" (pipeline.js), not "this store is currently a
            // top performer" — every store with any sales history has an all-time-best DAY by
            // definition, so this flag is true for essentially every card, including ones
            // flagged crit/warn right below it in the same card. A 🏆 next to the name read as
            // an achievement/leaderboard signal it never actually was; dropped here. The real
            // Records feature (store-dash.js's own "🏆 Records" tab/drill-down) is untouched —
            // this only removes the inline badge from the district grid's store-name line.
            name),
          div({style:{fontSize:'7.5px',color:'var(--text3)',marginTop:1}},'#'+loc+
            (store.gm?' · GM: '+store.gm.split(' ')[0]:'')
          )
        ),
        span({style:{fontSize:'7px',fontWeight:700,padding:'1px 5px',borderRadius:99,flexShrink:0,
          background:isFl?'rgba(245,188,0,.12)':'rgba(29,78,216,.18)',
          color:orgAccent,border:'.5px solid '+orgAccent+'55'}},orgLabel)
      ),

      // 4-metric rows: Sales, Labor, OEPE, TPPH
      div({style:{display:'flex',flexDirection:'column',gap:3}},
        // Sales row
        div({style:{display:'flex',justifyContent:'space-between',alignItems:'baseline',
          fontSize:'9.5px',borderBottom:'.5px solid var(--bdr)',paddingBottom:3}},
          span({style:{color:'var(--text3)'}},'Sales'),
          div({style:{display:'flex',alignItems:'baseline',gap:4}},
            span({style:{fontFamily:'var(--mono)',fontWeight:700,color:'var(--amber)'}}
              ,fmtSales(pSales)),
            vsLY!=null&&span({style:{fontSize:'7.5px',color:vsLY>=0?'#10b981':'var(--crit)',fontWeight:600}},
              (vsLY>=0?'+':'')+((vsLY*100).toFixed(2))+'%')
          )
        ),
        // Labor row
        div({style:{display:'flex',justifyContent:'space-between',alignItems:'baseline',
          fontSize:'9.5px',borderBottom:'.5px solid var(--bdr)',paddingBottom:3}},
          span({style:{color:'var(--text3)'}},'Labor'),
          span({style:{fontFamily:'var(--mono)',fontWeight:700,
            color:metCol(p.laborPct,resolveLaborTarget(t),true)}},
            p.laborPct>0?(p.laborPct*100).toFixed(2)+'%':'—')
        ),
        // OEPE row
        div({style:{display:'flex',justifyContent:'space-between',alignItems:'baseline',
          fontSize:'9.5px',borderBottom:'.5px solid var(--bdr)',paddingBottom:3}},
          span({style:{color:'var(--text3)'},title:'Trailing ~6-week average (same figure as the store page and the Bullseye). A single day, like Today\'s Movers, can differ a lot.'},'OEPE · 6wk'),
          span({style:{fontFamily:'var(--mono)',fontWeight:700,
            color:metCol(p.oepe,t.tOepe,true)}},
            p.oepe>0?Math.round(p.oepe)+'s':'—')
        ),
        // TPPH row
        div({style:{display:'flex',justifyContent:'space-between',alignItems:'baseline',
          fontSize:'9.5px'}},
          span({style:{color:'var(--text3)'}},'TPPH'),
          span({style:{fontFamily:'var(--mono)',fontWeight:700,
            color:metCol(p.tpph,t.tTpph,false)}},
            p.tpph>0?p.tpph.toFixed(1):'—')
        )
      ),

      // Footer: health label + combined score
      div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginTop:'auto',paddingTop:2}},
        div({style:{display:'flex',alignItems:'center',gap:4,fontSize:'8px',color:healthColor}},
          span({style:{width:6,height:6,borderRadius:'50%',background:healthColor,display:'inline-block',flexShrink:0}}),
          healthLabel,
          vel&&vel.opsScore!=null&&Math.abs(vel.opsScore)>=2&&span({style:{
            fontSize:'7.5px',fontWeight:700,marginLeft:2,
            color:vel.opsScore>0?'#10b981':'var(--crit)'}},
            (vel.opsScore>0?'↑+':'↓')+Math.round(Math.abs(vel.opsScore))+'pt')
        ),
        div({style:{fontFamily:'var(--mono)',fontSize:'18px',fontWeight:800,color:healthColor,lineHeight:1}},
          combined)
      ),

      // Last price change (dispatch20 addendum, 2026-08-18) — src/engine/price-events.js's
      // confirmed-step detector, so this is a real menu reprice (14/14-day-flat validated),
      // never a promo-tier blip. Only rendered when a confirmed change exists for this store.
      priceChange&&div({style:{
        fontSize:'7.5px',borderTop:'.5px solid var(--bdr)',paddingTop:4,marginTop:1,
        color:'var(--text3)',display:'flex',alignItems:'center',gap:3,overflow:'hidden'}},
        span(null,'💲'),
        span({style:{fontWeight:600,flexShrink:0,color:'var(--text2)'}},'Last price change'),
        span({style:{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},
          ': '+priceChange.date+' ('+priceChange.itemsChanged+' item'+(priceChange.itemsChanged===1?'':'s')
          +(priceChange.meanStepPct!=null?', '+(priceChange.meanStepPct>=0?'+':'')+priceChange.meanStepPct.toFixed(1)+'%':'')+')')
      ),

      // Critical/Watch flag (top issue -- full text wraps, see below)
      topIssue&&div({style:{
        fontSize:'7.5px',borderTop:'.5px solid var(--bdr)',paddingTop:4,marginTop:1,
        color:crits.length?'var(--crit)':'var(--warn)',
        display:'flex',alignItems:'flex-start',gap:3,overflow:'hidden'}},
        span(null,crits.length?'⚠':'●'),
        span({style:{fontWeight:600,flexShrink:0}},crits.length?'Critical':'Watch'),
        // Item 9, UI/UX review 2026-12-15: was a bare `.slice(0,35)+'...'` (mid-word cut), then
        // truncateAtWord at 35 -- still only ~35 chars, so "CASH INTEGRITY: Cash Over/Short..."
        // never reached the actual finding (Duet third-check card 13(e)). Now the FULL text wraps on
        // the card (clamped to 3 lines so one verbose alert can't stretch the grid) and the whole
        // sentence is always in the hover/long-press tooltip. Text CONTENT is owned by the alert
        // evaluators (pipeline.js buildBrief) -- this only changes how it is shown.
        span({title:_issueTxt,style:{color:'var(--text3)',whiteSpace:'normal',overflow:'hidden',display:'-webkit-box',
          WebkitLineClamp:3,WebkitBoxOrient:'vertical',lineHeight:1.35,minWidth:0}},
          ': '+_issueTxt)
      )
    )
  );
}

// ── District Overview Panels — Revenue at Risk, District Forecast Confidence, Sales Momentum
// Rank, MAPE Leaderboard, Performance Summary (owner req 2026-11-01: "give that a tile of its
// own that could be dynamically viewed by selecting the grouping"). Moved here from StoreDash
// 2026-11-02 — owner report: "in district view, the company rollups are still showing on each
// locations page" (store-analytics.js's StoreDash, the per-STORE page) "need to move or
// relocate it separately." This content is genuinely district-wide (computed over allStores,
// never the one selected store), so it belongs on DistrictGrid (the real top-level District
// View, rendered once) — not repeated on every individual store's own Overview tab, which is
// what `tab==='overview'&&allStores&&allStores.length>1` in StoreDash was actually gating on
// (StoreDash renders once PER SELECTED STORE, always defaulting to the 'overview' tab, so that
// condition was true on every single store's page). Code itself is otherwise unchanged from the
// StoreDash version — same formulas, same owner-approved Performance Summary grouping UI.
function DistrictOverviewPanels({allStores, settings}) {
  // Performance Summary grouping (owner req, 2026-11-01) -- replaces the 3 fixed Supervisor/
  // Operator/Organization sections (each the same Stores/4-Wk Sales/Ops Score/T2W Trend card
  // shape computed independently over a different split) with one selectable grouping.
  // customGroups loaded lazily here (not App.js startup), same pattern eom_digest_config
  // already uses -- only the panel that actually renders this tile needs it.
  const [groupMode, setGroupMode] = useState('patch');
  const [customGroups, setCustomGroups] = useState([]);
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState(null);
  useEffect(()=>{ loadCustomLocationGroups().then(setCustomGroups).catch(()=>{}); },[]);
  const saveGroups = async (next) => { setCustomGroups(next); await saveCustomLocationGroups(next).catch(()=>{}); };

  if (!allStores || allStores.length<=1) return null;

  return div({style:{marginBottom:16}},

    // Revenue at Risk widget
    (()=>{
      const today=new Date();
      const next4wk=addD(today,28);
      const districtStores=allStores.filter(s=>/^\d+$/.test(s.loc));
      // #178 item 4b: this always rendered "+$0" / "0 of N locations" — s.t.tSales doesn't
      // exist anywhere in DEFAULT_TARGETS (grepped, zero hits), so `tgt` always fell through
      // to `weekSales` itself, making the gap identically 0 for every store, always. A
      // second bug rode along: s.pSales/s.pLY (pipeline.js's buildStore) are ALREADY the
      // trailing 28-day (4-week) matched total, not a single week's — the old `weekSales`
      // name was a misnomer, and multiplying an already-4-week gap by 4 would have inflated
      // "Revenue at Risk" 4x once a real target ever got wired in. Target is now the same
      // Goal-column convention already used elsewhere (forecastDay's _goalOf): the matched
      // 28-day LY total grown by the store's tGrowth. No ×4 — pSales/pLY already span the
      // 4-week window this widget is titled for.
      const goal28=s=>(s.pLY>0)?s.pLY*(1+((s.t&&s.t.tGrowth)||0.05)):(s.pSales||0);
      const totalGap=districtStores.reduce((a,s)=>a+(goal28(s)-(s.pSales||0)),0);
      const atRisk=districtStores.filter(s=>(s.pSales||0)<goal28(s)*0.97);
      return div({style:{display:'flex',gap:8,marginBottom:12,flexWrap:'wrap'}},
        div({style:{flex:'1 1 200px',background:'rgba(239,68,68,.06)',border:'.5px solid rgba(239,68,68,.25)',
          borderRadius:'var(--rl)',padding:'12px 16px'}},
          div({style:{fontSize:'9px',color:'var(--crit)',fontWeight:700,letterSpacing:'.5px',marginBottom:4}},'⚠ REVENUE AT RISK — NEXT 4 WEEKS'),
          div({style:{fontFamily:'var(--mono)',fontWeight:800,fontSize:'20px',color:totalGap>0?'var(--crit)':'#10b981'}},
            totalGap>0?'-'+f$(Math.abs(Math.round(totalGap))):'+'+f$(Math.abs(Math.round(totalGap)))),
          div({style:{fontSize:'9px',color:'var(--text3)',marginTop:4}},
            atRisk.length+' of '+districtStores.length+' locations running below target pace')
        ),
        div({style:{flex:'1 1 200px',background:'rgba(165,180,252,.06)',border:'.5px solid rgba(165,180,252,.25)',
          borderRadius:'var(--rl)',padding:'12px 16px'}},
          div({style:{fontSize:'9px',color:'#a5b4fc',fontWeight:700,letterSpacing:'.5px',marginBottom:4}},'📊 DISTRICT FORECAST CONFIDENCE'),
          (()=>{
            const calStores=districtStores.filter(s=>settings.dialedIn&&settings.dialedIn[s.loc]&&settings.dialedIn[s.loc].mape!=null);
            const avgMape=calStores.length?calStores.reduce((a,s)=>a+settings.dialedIn[s.loc].mape,0)/calStores.length:null;
            return div(null,
              div({style:{fontFamily:'var(--mono)',fontWeight:800,fontSize:'20px',color:avgMape!=null?(avgMape<6?'#10b981':avgMape<10?'var(--warn)':'var(--crit)'):'var(--text3)'}},
                avgMape!=null?'±'+avgMape.toFixed(2)+'% MAPE':'Not Calibrated'),
              div({style:{fontSize:'9px',color:'var(--text3)',marginTop:4}},
                calStores.length+'/'+districtStores.length+' stores calibrated')
            );
          })()
        )
      );
    })(),

    // Sales Momentum Rank
    div({style:{marginBottom:12}},
      div({style:{fontSize:'10px',fontWeight:700,color:'var(--amber)',marginBottom:8,display:'flex',alignItems:'center',gap:6}},
        '📈 Sales Momentum Rank',
        div({style:{fontSize:'9px',color:'var(--text3)',fontWeight:400}},'2-wk trend vs prior 2-wk · all locations')),
      div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))',gap:6}},
        [...(allStores||[])].filter(s=>/^\d+$/.test(s.loc)&&s.p&&s.p.t2w!=null)
          .sort((a,b)=>b.p.t2w-a.p.t2w)
          .map((s,i)=>{
            const arrow=s.p.t2w>0.02?'▲':s.p.t2w<-0.02?'▼':'→';
            const col=s.p.t2w>0.02?'#10b981':s.p.t2w<-0.02?'var(--crit)':'var(--warn)';
            const name=sName(s.loc);
            return div({key:s.loc,
              style:{display:'flex',alignItems:'center',gap:8,padding:'6px 10px',
                background:'var(--surf2)',borderRadius:'var(--r)',border:'.5px solid var(--bdr)',
                borderLeft:'.5px solid '+col}},
              div({style:{fontSize:'10px',color:'var(--text3)',minWidth:20,fontWeight:600}},i+1),
              span({style:{fontSize:'12px',color:col}},[arrow]),
              div({style:{flex:1,fontSize:'10px',color:'var(--text)'}},[name]),
              div({style:{fontFamily:'var(--mono)',fontSize:'10px',fontWeight:700,color:col}},
                (s.p.t2w>=0?'+':'')+( s.p.t2w*100).toFixed(2)+'%')
            );
          })
      )
    ),

    // MAPE Leaderboard (if calibrated)
    settings.dialedInEnabled&&settings.dialedIn&&(()=>{
      const calList=(allStores||[]).filter(s=>/^\d+$/.test(s.loc)&&settings.dialedIn[s.loc]&&settings.dialedIn[s.loc].mape!=null);
      if(!calList.length) return null;
      const sorted=[...calList].sort((a,b)=>settings.dialedIn[a.loc].mape-settings.dialedIn[b.loc].mape);
      return div({style:{marginBottom:12}},
        div({style:{fontSize:'10px',fontWeight:700,color:'var(--amber)',marginBottom:8}},
          '🎯 Forecast Accuracy Leaderboard — MAPE (lower is better)'),
        div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))',gap:6}},
          sorted.map((s,i)=>{
            const cal=settings.dialedIn[s.loc];
            const col=cal.mape<6?'#10b981':cal.mape<10?'var(--warn)':'var(--crit)';
            const name=sName(s.loc);
            const recent=cal.recentMape!=null?cal.recentMape:null;
            return div({key:s.loc,
              style:{display:'flex',alignItems:'center',gap:8,padding:'6px 10px',
                background:'var(--surf2)',borderRadius:'var(--r)',border:'.5px solid var(--bdr)',
                borderLeft:'.5px solid '+col}},
              div({style:{fontSize:'10px',color:'var(--text3)',minWidth:20,fontWeight:600}},i+1),
              div({style:{flex:1,fontSize:'10px',color:'var(--text)'}},[name]),
              div({style:{textAlign:'right'}},
                div({style:{fontFamily:'var(--mono)',fontSize:'10px',fontWeight:700,color:col}},cal.mape.toFixed(2)+'%'),
                recent!=null&&div({style:{fontSize:'8px',color:'var(--text3)'}},['4wk: '+recent.toFixed(2)+'%'])
              )
            );
          })
        )
      );
    })(),

    // Performance Summary — owner req 2026-11-01: "move the total company performance off of
    // the individual location tiles... give that a tile of its own that could be dynamically
    // viewed by selecting the grouping." Replaces the three fixed sections above (Supervisor/
    // Operator/Organization Performance Summary — each was the same Stores/4-Wk Sales/Ops
    // Score/T2W Trend card shape computed independently over a different split) with ONE
    // selectable grouping, plus a 5th mode for the owner's "selected group of restaurants of
    // user choice" (QSRSoft-style saveable custom groups, src/engine/location-groups.js).
    // 'State' and 'Organization' collapse to one mode ('organization') — for this fleet they
    // are the same 1:1 partition (MCDOK=Oklahoma, Emerald Arches=Florida, constants.js's
    // getStoreOrg/CLAUDE.md's own canonical mapping), so a separate 'state' pill would render
    // byte-identical groups under a different label.
    (()=>{
      const GROUP_MODES=[{id:'location',label:'📍 Location'},{id:'patch',label:'🌀 Patch'},{id:'operator',label:'🏢 Operator'},{id:'organization',label:'🗺️ Organization'},{id:'custom',label:'🔧 Custom Group'}];
      const sections=buildGroupSections(groupMode,allStores,{
        supervisorGroupsLive:supervisorGroups(),
        operatorGroupsFn:(loc)=>operatorOf(loc),
        getStoreOrgFn:(loc)=>getStoreOrg(loc),
        customGroups,
      });
      const renderCard=(sec)=>{
        const {n,totalSales,avgOps,avgTrend}=summarizeGroup(sec.stores);
        return div({key:sec.key,
          style:{flex:'1 1 200px',background:'var(--surf2)',border:'.5px solid var(--bdr)',
            borderRadius:'var(--rl)',padding:'12px 14px'}},
          div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}},
            div({style:{fontSize:'11px',fontWeight:700}},sec.name),
            groupMode==='custom'&&div({style:{display:'flex',gap:4}},
              btn({title:'Edit group',style:{fontSize:'10px',background:'none',border:'none',color:'var(--text3)',cursor:'pointer'},
                onClick:()=>{setEditingGroup(customGroups.find(g=>g.id===sec.key)||null);setGroupPickerOpen(true);}},'✎'),
              btn({title:'Delete group',style:{fontSize:'10px',background:'none',border:'none',color:'var(--text3)',cursor:'pointer'},
                onClick:()=>saveGroups(removeLocationGroup(customGroups,sec.key))},'🗑'),
            ),
          ),
          div({style:{display:'flex',gap:12,flexWrap:'wrap'}},
            [{l:'Stores',v:n,c:'var(--text)'},
             {l:'4-Wk Sales',v:f$(Math.round(totalSales)),c:'var(--text)'},
             {l:'Ops Score',v:avgOps!=null?Math.round(avgOps)+'/100':'—',c:avgOps!=null?(avgOps>=80?'#10b981':avgOps>=65?'var(--warn)':'var(--crit)'):'var(--text3)'},
             {l:'T2W Trend',v:avgTrend!=null?((avgTrend>=0?'+':'')+( avgTrend*100).toFixed(2)+'%'):'—',
              c:avgTrend!=null?(avgTrend>=0?'#10b981':'var(--crit)'):'var(--text3)'}
            ].map((k,j)=>div({key:j,style:{textAlign:'center'}},
              div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:2}},k.l),
              div({style:{fontFamily:'var(--mono)',fontWeight:700,color:k.c,fontSize:'12px'}},k.v)
            ))
          )
        );
      };
      return div({style:{marginBottom:12}},
        div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:8,marginBottom:8}},
          div({style:{fontSize:'10px',fontWeight:700,color:'var(--amber)'}},'📊 Performance Summary'),
          div({style:{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}},
            GROUP_MODES.map(m=>btn({key:m.id,
              style:{padding:'4px 10px',borderRadius:'var(--r)',border:'.5px solid '+(groupMode===m.id?'rgba(245,158,11,.4)':'var(--bdr)'),
                background:groupMode===m.id?'var(--adim)':'transparent',color:groupMode===m.id?'var(--amber)':'var(--text2)',
                fontSize:'10px',fontWeight:groupMode===m.id?700:400,cursor:'pointer'},
              onClick:()=>setGroupMode(m.id)},m.label)),
            groupMode==='custom'&&btn({style:{fontSize:'10px'},className:'btn btn-sm',
              onClick:()=>{setEditingGroup(null);setGroupPickerOpen(true);}},'➕ New Group'),
          )
        ),
        sections.length
          ? div({style:{display:'flex',gap:8,flexWrap:'wrap'}},sections.map(renderCard))
          : div({style:{fontSize:'10px',color:'var(--text3)'}},
              groupMode==='custom'?'No custom groups saved yet — click "➕ New Group" to build one.':'No data for this grouping.'),
        groupPickerOpen&&h(LocationGroupPicker,{
          stores:allStores,invOrgCoords:INV_ORG_COORDS,storeNames:STORE_NAMES,editGroup:editingGroup,
          onClose:()=>setGroupPickerOpen(false),
          onSave:async({id,name,locs})=>{
            const next=id?updateLocationGroup(customGroups,id,{name,locs}):addLocationGroup(customGroups,{name,locs});
            await saveGroups(next);
            setGroupPickerOpen(false);
          },
        }),
      );
    })()
  );
}

// dateRange dropped (2026-12-14, owner-flagged topbar date-selector audit) -- it was destructured
// here but never read anywhere in this function; passing it implied the global topbar DatePicker
// drove this view when it never did. See shell.js's AppTopbar DatePicker-gating comment.
function DistrictGrid({stores, ds, settings, userEvents, onSelectStore}) {
  // #189: same pattern as AtAGlance (at-a-glance.js) — one of 4 possible active-panel views.
  const _rt0 = performance.now();
  React.useLayoutEffect(() => { _traceRender('DistrictGrid', 'render+commit', performance.now() - _rt0); });
  const [sort, setSort] = useState('score');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [showUpload, setShowUpload] = useState(!ds||!ds.loaded);
  const [showCohorts, setShowCohorts] = useState(false);

  const sorted = useMemo(()=>{
    let s=[...stores];
    if(search) s=s.filter(st=>st.name.toLowerCase().includes(search.toLowerCase())||String(st.loc).includes(search));
    if(filter==='crit') s=s.filter(st=>st.findings.some(f=>f.t==='crit'));
    // buildBrief emits 'watch', never 'warn' — this filter matched nothing at all until
    // v4.858. Accept both, as line 1714 already does.
    if(filter==='watch') s=s.filter(st=>st.findings.some(f=>f.t==='warn'||f.t==='watch'));
    s.sort((a,b)=>{
      if(sort==='score') return (b.opsScore*0.6+b.ctrlScore*0.4)-(a.opsScore*0.6+a.ctrlScore*0.4);
      if(sort==='oepe') return (a.p.oepe||999)-(b.p.oepe||999);
      if(sort==='tpph') return (b.p.tpph||0)-(a.p.tpph||0);
      // labor is "lower is better," so — unlike tpph just above, where a missing-data 0 already
      // sorts to the bottom by construction — a bare ||0 here sorted a store with NO labor/
      // controls data to rank #1 (best in the district). Data-integrity sweep signature #5
      // (2026-08-09): use the same 999 "missing → worst" sentinel oepe already uses, gated on
      // p._cov (forecast.js compute6wk's observation-count map) actually having a laborPct read.
      if(sort==='labor') { const lv=x=>(x.p._cov&&x.p._cov.laborPct>0)?x.p.laborPct:999; return lv(a)-lv(b); }
      if(sort==='t2w') return (b.p.t2w||0)-(a.p.t2w||0);
      if(sort==='vel') return ((b.vel&&b.vel.opsScore)||0)-((a.vel&&a.vel.opsScore)||0);
      return 0;
    });
    return s;
  },[stores,sort,filter,search]);

  // Most improved / most declining (need vel data)
  const velStores = useMemo(()=>{
    const vs = stores.filter(s=>s.vel&&s.vel.opsScore!=null);
    if(vs.length<3) return null;
    const sorted2 = [...vs].sort((a,b)=>b.vel.opsScore-a.vel.opsScore);
    return {top:sorted2.slice(0,3), bottom:sorted2.slice(-3).reverse()};
  },[stores]);

  // Volume cohort grouping — bucket stores into High/Mid/Low by avg daily sales
  const cohorts = useMemo(()=>{
    const s = stores.filter(st=>/^\d+$/.test(st.loc)&&st.pSales>0);
    if(s.length<4) return null;
    const byVol = [...s].sort((a,b)=>b.pSales-a.pSales);
    const n = byVol.length;
    const hiCut = Math.ceil(n/3), midCut = Math.ceil(2*n/3);
    const hi = byVol.slice(0,hiCut), mid = byVol.slice(hiCut,midCut), lo = byVol.slice(midCut);
    const tierScore = t => t.length ? Math.round(t.reduce((a,s)=>a+(s.opsScore*0.6+s.ctrlScore*0.4),0)/t.length) : 0;
    return [
      {id:'hi',  label:'High Volume',  col:'#60a5fa', stores:hi,  avgScore:tierScore(hi)},
      {id:'mid', label:'Mid Volume',   col:'#34d399', stores:mid, avgScore:tierScore(mid)},
      {id:'lo',  label:'Low Volume',   col:'#a78bfa', stores:lo,  avgScore:tierScore(lo)},
    ].filter(t=>t.stores.length);
  },[stores]);

  // Dispatch20 addendum, 2026-08-18 — "last price change" per store for StoreCard, the
  // Store Dashboard consumer of src/engine/price-events.js. Computed once here (not inside
  // each StoreCard) since it walks the district-wide ds.pmixRows array once for all stores.
  const priceChanges = useMemo(()=>lastPriceChangeByStore(ds&&ds.pmixRows||[]),[ds&&ds.pmixRows]);

  const distScore = stores.length?Math.round(stores.reduce((a,s)=>a+(s.opsScore*0.6+s.ctrlScore*0.4),0)/stores.length):0;
  const critCount = stores.reduce((a,s)=>a+s.findings.filter(f=>f.t==='crit').length,0);

  // 2026-12-15 (dispatch, production data check, owner report: "District View's own Data Status
  // still says Live" while the real streams feeding it have been stale/paused for weeks). This
  // tile used to be a blanket `ds.loaded ? 'Live' : 'Mock'` -- true the moment ANY data loaded
  // this session, with no regard for whether any individual auto stream has gone stale or was
  // deliberately paused (the QSRSoft compliance pause, stream-freshness.js's STREAMS). Wired to
  // the SAME per-stream worst() check At-A-Glance's own checklist/freshness badges already use,
  // so this tile can never disagree with those -- 'crit' reads "Stale", 'warn' reads "Delayed",
  // anything else (including every stream being 'paused', which worstStream() never surfaces as
  // worst) still reads "Live".
  // Deps from STREAMS itself (same fixed-length-array precedent as at-a-glance.js's own
  // `worstAuto` memo, see that file's 2026-11-30 comment) -- never from `Object.keys(ds)`, whose
  // own key set can grow across a session as lazy-loaded fields land, which would change this
  // array's LENGTH and break React's hook-dependency contract.
  const worstAutoStream = React.useMemo(()=>ds&&ds.loaded?worstStream(ds):null,
    [ds&&ds.loaded, ds&&ds.streamsLoading, ...STREAMS.map(s=>ds?.[s.dsField])]);
  const dataStatusLabel = !ds||!ds.loaded ? 'Mock'
    : worstAutoStream?.severity==='crit' ? `Stale (${worstAutoStream.label})`
    : worstAutoStream?.severity==='warn' ? `Delayed (${worstAutoStream.label})`
    : 'Live';
  const dataStatusColor = !ds||!ds.loaded ? '#94a3b8'
    : worstAutoStream?.severity==='crit' ? '#ef4444'
    : worstAutoStream?.severity==='warn' ? '#f59e0b'
    : '#10b981';
  const dataStatusTitle = worstAutoStream
    ? `${worstAutoStream.label} ${staleSentence(worstAutoStream,'old')} — the worst of every auto-pulled/emailed stream this session has loaded. A deliberately paused stream (QSRSoft compliance pause) never counts as the worst here.`
    : (ds&&ds.loaded ? 'Every auto-pulled/emailed stream loaded this session is current (or deliberately paused, never a false "Live").' : '');

  const _activeRegistry = activeStoreLocs(null,null,settings&&settings.storeLifecycle,settings&&settings.storeOpenDates);
  const _loadedActive = activeStoreLocs((ds&&ds.storeIds)||[],null,settings&&settings.storeLifecycle,settings&&settings.storeOpenDates).filter(l=>_activeRegistry.includes(l));
  const _notLoaded = _activeRegistry.filter(l=>!_loadedActive.includes(l));

  return div(null,
    // District summary bar
    div({style:{display:'flex',gap:8,padding:'8px 0 14px',flexWrap:'wrap',alignItems:'center'}},
      // Card 4 (Duet third-check, 2026-12-15): this bar disagreed with Home -- District Score 51 vs "Overall
      // District Health" 68/76, Critical 38 / Watch 61 vs the Patch Heatmap's 13/15. Diffed, they are
      // DIFFERENT computations, not one wrong number: District Score = mean over stores of 0.6xOps +
      // 0.4xControls (pipeline.js buildStore, trailing ~4-6wk); Home's Overall Health = the 5-metric
      // District Pulse composite for the toolbar's date range; Critical/Watch here count FINDINGS (a store
      // can carry several), the heatmap counts STORES by worst dimension. Same word, different unit and
      // window -- so each tile now says which it is (sub-line + tooltip) rather than being forced equal.
      [{l:'District Score',v:distScore+'/100',c:distScore>=80?'#10b981':distScore>=65?'#f59e0b':'#ef4444',
       sub:'avg store score · Ops 60% + Controls 40% · trailing ~4-6 wk',
       title:'Average of each store\'s Ops (60%) + Controls (40%) score over the trailing ~4-6 week rule window. Home\'s "Overall District Health" is a different measure: the 5-metric District Pulse vs target for the date range selected up top.'},
       // Active-roster basis (Duet card 5): numerator = ACTIVE stores that have data (a closed store's
       // history in ds.storeIds no longer counts), denominator = the active registry (27), and the
       // tooltip names any active store with no data so "26/27" is never an unexplained gap.
       {l:'Stores Loaded',v:_loadedActive.length+'/'+_activeRegistry.length,c:ds&&ds.loaded?'#10b981':'#94a3b8',
        title:_notLoaded.length?('No data loaded yet for: '+_notLoaded.map(l=>sNameC(l)).join(', ')):'Every active store has data loaded.'},
       {l:'Critical Findings',v:critCount,c:critCount>0?'#ef4444':'#10b981',
        sub:'findings in '+stores.filter(s=>s.findings.some(f=>f.t==='crit')).length+' stores · trailing ~4-6 wk',
        title:'Counts individual findings (one store can have several). The Patch Heatmap on Home counts STORES by their single worst dimension, so its numbers are smaller by design.'},
       {l:'Watch Flags',v:stores.reduce((a,s)=>a+s.findings.filter(f=>f.t==='warn'||f.t==='watch').length,0),c:'#f59e0b',
        sub:'flags in '+stores.filter(s=>s.findings.some(f=>f.t==='warn'||f.t==='watch')).length+' stores · trailing ~4-6 wk',
        title:'Counts individual watch flags (one store can have several). The Patch Heatmap on Home counts STORES by their single worst dimension.'},
       {l:'Data Status',v:dataStatusLabel,c:dataStatusColor,title:dataStatusTitle,/* click removed — showDataStatus not implemented */},
      ].map((k,i)=>div({key:i,className:'kpi-card',
        style:{flex:1,minWidth:100,cursor:k.click?'pointer':'default',
          outline:k.click?'.5px solid var(--bdr)':'none'},
        onClick:k.click||undefined,title:k.click?'Click for details':(k.title||'')},
        div({className:'kpi-l'},k.l),
        div({className:'kpi-v',style:{color:k.c,fontSize:'18px'}},k.v),
        k.sub&&div({style:{fontSize:'8px',color:'var(--text3)',marginTop:2,lineHeight:1.3}},k.sub)
      ))
    ),

    // Upload prompt if no data
    !ds||!ds.loaded?div({style:{marginBottom:16,background:'rgba(96,165,250,.06)',border:'.5px solid rgba(96,165,250,.2)',borderRadius:'var(--rl)',padding:'16px 20px'}},
      div({style:{fontSize:'13px',fontWeight:700,marginBottom:6}},'📂 Load QSRSoft Data'),
      div({style:{fontSize:'11px',color:'var(--text2)',marginBottom:10,lineHeight:1.6}},
        'Drop any QSRSoft export anywhere on the page, or click Load in the header. Accepts: Labor Analysis, Service, Controls, 3 Peaks, Register Audit, Mesonet weather CSV, and Targets files.'),
      div({style:{fontSize:'10px',color:'var(--text3)'}},
        'While waiting for data, the app shows projected numbers based on district averages and default targets.')
    ):null,

    // District-wide overview — Revenue at Risk, Forecast Confidence, Sales Momentum, MAPE
    // Leaderboard, Performance Summary. See DistrictOverviewPanels' own header comment above for
    // why this lives here now (moved from StoreDash, owner report 2026-11-02).
    h(DistrictOverviewPanels, {allStores: stores, settings}),

    // Sort/filter toolbar
    div({style:{display:'flex',gap:6,marginBottom:12,flexWrap:'wrap',alignItems:'center'}},
      ['score','oepe','tpph','labor','t2w','vel'].map(s=>btn({key:s,className:'sbtn'+(sort===s?' on':''),onClick:()=>setSort(s),style:{fontSize:'10px'}},
        {score:'Score',oepe:'OEPE',tpph:'TPPH',labor:'Labor',t2w:'Trend',vel:'Velocity'}[s])),
      span({style:{borderLeft:'.5px solid var(--bdr)',margin:'0 2px'}}),
      ['all','crit','watch'].map(f=>btn({key:f,className:'sbtn'+(filter===f?' on':''),onClick:()=>setFilter(f),style:{fontSize:'10px'}},
        {all:'All',crit:'⚠ Critical',watch:'Watch'}[f])),
      h(SearchInput, {className:'srch',placeholder:'Search store…',value:search,onChange:e=>setSearch(e.target.value),style:{marginLeft:'auto',width:120}})
    ),

    // Velocity spotlight (most improved / most declining)
    velStores&&sort==='vel'&&div({style:{marginBottom:16,display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}},
      div({style:{background:'rgba(16,185,129,.06)',border:'.5px solid rgba(16,185,129,.2)',borderRadius:'var(--rl)',padding:'10px 14px'}},
        div({style:{fontSize:'10px',fontWeight:700,color:'#10b981',marginBottom:6}},'↑ Most Improved (2w vs 4w)'),
        velStores.top.map((s,i)=>div({key:s.loc,style:{display:'flex',justifyContent:'space-between',fontSize:'10px',padding:'3px 0',borderBottom:i<2?'.5px solid var(--bdr)':'none'}},
          div({style:{color:'var(--text2)',cursor:'pointer'},onClick:()=>onSelectStore(s)},s.name.slice(0,22)),
          div({style:{fontFamily:'var(--mono)',color:'#10b981',fontWeight:700}},'+'+Math.round(s.vel.opsScore)+'pt')
        ))
      ),
      div({style:{background:'rgba(244,63,94,.06)',border:'.5px solid rgba(244,63,94,.2)',borderRadius:'var(--rl)',padding:'10px 14px'}},
        div({style:{fontSize:'10px',fontWeight:700,color:'var(--crit)',marginBottom:6}},'↓ Most Declining (2w vs 4w)'),
        velStores.bottom.map((s,i)=>div({key:s.loc,style:{display:'flex',justifyContent:'space-between',fontSize:'10px',padding:'3px 0',borderBottom:i<2?'.5px solid var(--bdr)':'none'}},
          div({style:{color:'var(--text2)',cursor:'pointer'},onClick:()=>onSelectStore(s)},s.name.slice(0,22)),
          div({style:{fontFamily:'var(--mono)',color:'var(--crit)',fontWeight:700}},Math.round(s.vel.opsScore)+'pt')
        ))
      )
    ),

    // Cohort toggle button (only show if we have volume data)
    cohorts&&div({style:{marginBottom:10}},
      btn({className:'sbtn'+(showCohorts?' on':''),onClick:()=>setShowCohorts(v=>!v),style:{fontSize:'10px'}},
        showCohorts?'✕ Exit Cohort View':'👥 Peer Cohorts')
    ),

    // Cohort view — grouped by volume tier
    (showCohorts&&cohorts)?div(null,
      div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:10}},'Stores grouped into volume tiers by 28-day sales. In-tier rank uses combined score.'),
      cohorts.map(tier=>div({key:tier.id,style:{marginBottom:16}},
        div({style:{display:'flex',alignItems:'center',gap:8,marginBottom:6}},
          div({style:{flex:1,height:'.5px',background:tier.col+'44'}}),
          div({style:{fontSize:'10px',fontWeight:700,color:tier.col,padding:'2px 10px',background:tier.col+'15',borderRadius:12,border:'.5px solid '+tier.col+'44',flexShrink:0}},
            tier.label+' · '+tier.stores.length+' stores · avg '+tier.avgScore+'/100'),
          div({style:{flex:1,height:'.5px',background:tier.col+'44'}})
        ),
        div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))',gap:8}},
          [...tier.stores].sort((a,b)=>(b.opsScore*0.6+b.ctrlScore*0.4)-(a.opsScore*0.6+a.ctrlScore*0.4))
            .map((s,i)=>div({key:s.loc,style:{position:'relative'}},
              div({style:{position:'absolute',top:6,right:6,zIndex:2,fontFamily:'var(--mono)',fontSize:'9px',fontWeight:700,
                padding:'1px 6px',borderRadius:3,
                background:i===0?tier.col+'33':i<3?'var(--surf3)':'var(--surf2)',
                color:i===0?tier.col:i<3?'var(--text2)':'var(--text3)',
                border:'.5px solid '+(i===0?tier.col+'55':'var(--bdr)')
              }},['#1','#2','#3'][i]||(i===tier.stores.length-1?'↓last':'#'+(i+1))),
              h(StoreCard,{store:s,onSelect:onSelectStore,priceChange:priceChanges[s.loc]})
            ))
        )
      ))
    ):

    // Normal store cards grid
    div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))',gap:8}},
      sorted.map(s=>h(StoreCard,{key:s.loc,store:s,onSelect:onSelectStore,priceChange:priceChanges[s.loc]}))
    )
  );
}

// ORG VIEW
function OrgView({stores, ds, settings, onSelectStore}) {
  // #189: same pattern as AtAGlance — one of 4 possible active-panel views.
  const _rt0 = performance.now();
  React.useLayoutEffect(() => { _traceRender('OrgView', 'render+commit', performance.now() - _rt0); });
  // Dispatch #72 A1 -- priceChanges was read here without ever being declared in this
  // function (it's DistrictGrid's own local, a sibling function): an unconditional
  // ReferenceError on every render of Patch/Org, both nav views' every tab. Computed the
  // same way DistrictGrid does, from the ds this component now also receives.
  const priceChanges = useMemo(()=>lastPriceChangeByStore(ds&&ds.pmixRows||[]),[ds&&ds.pmixRows]);
  const operators = settings.operators||{};
  // Dispatch #144 flagged this as the one call site its own conversion left behind: settings.
  // supervisorGroups is a save-time snapshot (stale the moment Settings recomputes it), same bug
  // #139 fixed everywhere else. Live supervisorGroups() (constants.js, effective-dated via
  // whoRan/orgAssignments) is the always-current source every already-fixed panel reads.
  const supervisors = supervisorGroups()||{};
  const byOp = Object.entries(operators).map(([name,locs])=>({name,stores:stores.filter(s=>locs.includes(s.loc))})).filter(g=>g.stores.length>0);
  const bySup = Object.entries(supervisors).map(([name,locs])=>({name,stores:stores.filter(s=>locs.includes(s.loc))})).filter(g=>g.stores.length>0);
  const [view,setView]=useState('operator');

  const GroupCard=({group,onSelectStore})=>{
    const avg=s=>group.stores.length?group.stores.reduce((a,st)=>a+s(st),0)/group.stores.length:0;
    const comb=avg(s=>s.opsScore*0.6+s.ctrlScore*0.4);
    const crits=group.stores.reduce((a,s)=>a+s.findings.filter(f=>f.t==='crit').length,0);
    return div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--rl)',overflow:'hidden',marginBottom:12}},
      div({style:{padding:'10px 14px',borderBottom:'.5px solid var(--bdr)',display:'flex',alignItems:'center',gap:10}},
        div({style:{flex:1}},
          div({style:{fontWeight:700,fontSize:'13px'}},group.name),
          div({style:{fontSize:'10px',color:'var(--text3)'}},group.stores.length+' stores · '+group.stores.map(s=>'#'+s.loc).join(', '))
        ),
        div({style:{fontFamily:'var(--mono)',fontSize:'18px',fontWeight:700,color:comb>=80?'#10b981':comb>=65?'#f59e0b':'#ef4444'}},Math.round(comb)),
        crits>0&&div({style:{fontSize:'9px',color:'var(--crit)',fontWeight:700}},crits+' crit')
      ),
      div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(190px,1fr))',gap:6,padding:10}},
        group.stores.map(s=>h(StoreCard,{key:s.loc,store:s,onSelect:onSelectStore,priceChange:priceChanges[s.loc]}))
      )
    );
  };

  return div(null,
    div({style:{display:'flex',gap:6,marginBottom:14}},
      [['operator','By Operator'],['supervisor','By Patch'],['all','All Stores']].map(([k,l])=>btn({key:k,className:'sbtn'+(view===k?' on':''),onClick:()=>setView(k)},l))
    ),
    view==='operator'&&(byOp.length>0?byOp.map((g,i)=>h(GroupCard,{key:i,group:g,onSelectStore})):div({style:{color:'var(--text3)',padding:16,fontSize:'11px'}},'Configure operator groups in Settings → Operator Groups')),
    view==='supervisor'&&(bySup.length>0?bySup.map((g,i)=>h(GroupCard,{key:i,group:g,onSelectStore})):div({style:{color:'var(--text3)',padding:16,fontSize:'11px'}},'Configure supervisor patches in Settings → Supervisor Patches')),
    view==='all'&&div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(210px,1fr))',gap:8}},stores.filter(s=>/^\d+$/.test(s.loc)).map(s=>h(StoreCard,{key:s.loc,store:s,onSelect:onSelectStore,priceChange:priceChanges[s.loc]})))
  );
}

// RANKING VIEW
// UNIVERSAL EXPORT DROPDOWN  (v171)
// Reusable export button: CSV · JSON · HTML Report · Print
// Props: rows (array), columns ([{key,label}]), title, filename
//        extraHTML (optional pre-built HTML string for the report body)
function ExportDropdown({rows, columns, title, filename, extraHTML, btnClassName}) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef(null);

  // Close on outside click
  React.useEffect(()=>{
    const h=e=>{if(ref.current&&!ref.current.contains(e.target))setOpen(false);};
    document.addEventListener('mousedown',h);return()=>document.removeEventListener('mousedown',h);
  },[]);

  const dl = (text, fname, mime) => {
    const blob=new Blob([text],{type:mime});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=fname;document.body.appendChild(a);a.click();
    setTimeout(()=>{URL.revokeObjectURL(url);document.body.removeChild(a);},800);
  };
  // Every export should say what it is + when (Notes 53: no bare "export.csv") — a caller-supplied
  // filename is trusted as-is (it may already carry its own date/scope); otherwise fall back to
  // the title (content) + today's date, never the literal word "export" alone.
  const _baseName = () => filename || `${title || 'export'}-${new Date().toISOString().slice(0,10)}`;

  const toCSV = () => {
    if(!rows||!rows.length) return alert('No data to export.');
    const cols = columns || Object.keys(rows[0]).map(k=>({key:k,label:k}));
    const header = cols.map(c=>'"'+c.label+'"').join(',');
    const body   = rows.map(r=>cols.map(c=>{
      const v=r[c.key];
      if(v==null) return '""';
      if(typeof v==='number') return v;
      return '"'+String(v).replace(/"/g,'""')+'"';
    }).join(',')).join('\n');
    dl(header+'\n'+body, _baseName()+'.csv', 'text/csv');
    setOpen(false);
  };

  const toJSON = () => {
    if(!rows||!rows.length) return alert('No data to export.');
    dl(JSON.stringify({title,exportedAt:new Date().toISOString(),rows},null,2),
      _baseName()+'.json','application/json');
    setOpen(false);
  };

  const toHTML = () => {
    const cols = columns || (rows&&rows.length?Object.keys(rows[0]).map(k=>({key:k,label:k})):[]);
    const now = new Date().toLocaleDateString('en-US',{weekday:'long',year:'numeric',month:'long',day:'numeric'});
    const tbl = extraHTML || (rows&&rows.length?
      '<table style="border-collapse:collapse;width:100%;font-size:11px">'+
      '<thead><tr>'+cols.map(c=>'<th style="border:1px solid #ddd;padding:5px 8px;background:#f5f5f7;font-size:9px;text-transform:uppercase;letter-spacing:.4px">'+esc(c.label)+'</th>').join('')+'</tr></thead>'+
      '<tbody>'+rows.map((r,i)=>'<tr style="background:'+(i%2?'#f9f9f9':'#fff')+'">'
        +cols.map(c=>'<td style="border:1px solid #ddd;padding:4px 8px">'+(r[c.key]!=null?esc(r[c.key]):'')+'</td>').join('')+'</tr>').join('')+
      '</tbody></table>':'<p>No data</p>');
    const html='<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">'+
      '<title>'+esc(title)+'</title>'+
      '<style>body{font-family:system-ui,sans-serif;padding:24px;color:#1c1c1e}h1{font-size:20px;margin:0 0 4px}p.meta{font-size:11px;color:#666;margin:0 0 16px}'+
      '@media print{button{display:none}}</style></head><body>'+
      '<button onclick="window.print()" style="margin-bottom:16px;padding:6px 14px;background:#007aff;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:12px">🖨 Print</button>'+
      '<h1>'+title+'</h1><p class="meta">Generated '+now+' · Meridian</p>'+
      tbl+'</body></html>';
    printHtml(html, { autoPrint: false });
    setOpen(false);
  };

  const menuStyle={position:'absolute',top:'calc(100% + 4px)',right:0,zIndex:350,
    background:'var(--surf)',border:'.5px solid var(--bdr2)',borderRadius:'var(--rl)',
    boxShadow:'0 8px 28px rgba(0,0,0,.35)',overflow:'hidden',minWidth:160};
  const itemStyle={display:'block',width:'100%',textAlign:'left',padding:'7px 14px',
    background:'none',border:'none',fontSize:'11px',cursor:'pointer',color:'var(--text)',
    borderBottom:'.5px solid var(--bdr)'};

  return div({ref,style:{position:'relative',display:'inline-block'}},
    btn({className:btnClassName||'btn btn-sm',
      style:{display:'flex',alignItems:'center',gap:4},
      onClick:()=>setOpen(o=>!o)},
      '⬇ Export',span({style:{fontSize:'9px',color:'var(--text3)'}},' '+(open?'▲':'▼'))),
    open&&div({style:menuStyle},
      btn({style:itemStyle,onClick:toCSV},'📊 Download CSV'),
      btn({style:itemStyle,onClick:toJSON},'📋 Download JSON'),
      btn({style:{...itemStyle,borderBottom:'none'},onClick:toHTML},'📄 HTML Report / Print')
    )
  );
}

// Was RankingView, a standalone route:true panel owning its own RoutePanelShell. Dispatch #203
// merged it into the Leaderboards panel (LeaderboardPanel below) as a mode alongside Record Days
// and Top/Bottom Performers, 'ranking' surviving as the registry id/route (the most-established
// of the three -- already kind:'nav', route:true, section:'reports', vs record-day's
// kind:'optional' and top-bottom's kind:'test-kitchen'). RankingTab is the SAME body this file
// always computed (METRICS/localStats/groups/sorted all unchanged), just with the RoutePanelShell
// wrapper peeled off -- what was its title/subtitle/headerExtra now renders as ordinary top rows,
// since the host owns the outer shell.
// dateRange/onDateChange dropped (2026-12-14, owner-flagged topbar date-selector audit) -- see
// LeaderboardPanel's own header comment above for why. The "Filter period" row just below is
// unaffected: it already drove itself off local rankRange/activePreset state, never off these.
function RankingTab({stores, ds, settings, defaultMetric, onSelectStore}) {
  const [metric, setMetric] = useState(defaultMetric||'score');
  const [groupDim, setGroupDim] = useState('store');   // store | patch | operator | state (Notes 25 #5)
  // Sync if defaultMetric changes (when opened from different nav sources)
  React.useEffect(()=>{if(defaultMetric)setMetric(defaultMetric);},[defaultMetric]);
  // 2026-12-13 fix (Panel Readiness Triage Batch 3) — "🔰 New store" was showing on EVERY
  // location on the GC-vs-LY ranking, not just genuinely new ones. Root cause: lyQuality()/
  // firstRealTradingDate() (engine/vs-ly.js) look for a store's real grand-opening in
  // ds.qsrActSummaryRows (eager-loaded only 60 days — App.js's own _stQsrsoftActSummary
  // default) with laborRows as fallback, but that field is ALSO only eager-loaded 400 days
  // (App.js's own wideLoaders comment on laborRows) unless something calls
  // ensureLazyFillWide('laborRows') -- this panel never did. So for every established store,
  // the earliest day found within that narrow window reads as "the grand opening" itself,
  // computing monthsOld around 1-13 (the window's own width), always under the 24-month
  // honeymoon threshold -- flagging literally everyone, old or new, as "New store." Mirrors
  // the exact fix the Records panel already uses for the identical "needs real 2022+ depth"
  // need (same wideLoaders.laborRows entry, same ensureLazyFillWide call) -- not a new
  // mechanism. Scoped to metric==='gc' since that's the only place this comparison runs.
  React.useEffect(()=>{ if(metric==='gc') ensureLazyFillWide('laborRows'); },[metric]);
  // Pre-compute GC vs LY per store using dateRange
  const addDR=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x;};
  // Self-contained local date range — NOT dependent on App-level dateRange round-trip
  const [rankRange, setRankRange] = React.useState(()=>{
    const e=addDR(new Date(),-1);return{s:addDR(e,-27),e,id:'l4w'};
  });
  const [activePreset, setActivePreset] = React.useState('l4w');
  // Custom date range (task #95, owner req 2026-11-05) — same {s,e} Custom… affordance
  // DateRangeControl already offers elsewhere in this app (components/PanelControls.js),
  // wired to this tab's own Date-object range state rather than that component's ISO-string
  // shape. Still one ranked total for the whole picked range, same as every preset above —
  // see this file's own LeaderboardPanel header comment + the leaderboards_guide KB article
  // for why a period-by-period breakdown of a multi-period Custom range belongs in
  // Performance Trends, not here.
  const [customOpen, setCustomOpen] = React.useState(false);
  const [customS, setCustomS] = React.useState('');
  const [customE, setCustomE] = React.useState('');
  const DR = rankRange;
  // gcLyQualityMap: the young-restaurant vs-LY trap (dispatch20 addendum, 2026-08-18;
  // src/engine/vs-ly.js's lyQuality). A store under ~24 months old is still lapping its own
  // grand-opening honeymoon and its vs-LY improves on its own regardless of operations —
  // Tishomingo ranked 2nd-best of 26 stores on this exact GC-vs-LY ranking purely from that
  // artifact. `reliable:false` = real LY data exists but sits inside the honeymoon window
  // (flag, don't hide); `reliable:null` = no comparable LY data at all (Ponce de Leon —
  // render "no LY", not a dash that reads the same as "we don't have this metric"). Computed
  // in the SAME memo/dependency-array as gcVsLYMap (not a second one) — src/__tests__/
  // ratchet-raw-metric-rows.test.js caps raw ds row-field reads (laborRows etc) in src/views/,
  // and a second memo would have added a second, redundant hit for the same two fields.
  const {gcVsLYMap,gcLyQualityMap}=React.useMemo(()=>{
    // GC vs LY via the shared auto-first + matched-day helper (engine/vs-ly.js) — same
    // ONE implementation used by Org Summary etc. Null when there's no comparable LY data
    // (instead of the old false -100% from empty current guests vs a full last year).
    const pct={},qual={};
    (stores||[]).forEach(s=>{
      const loc=String(s.loc);
      const mv=matchedVsLY(ds,loc,DR,'gc');
      pct[loc]=mv.ly>10?mv.pct:null;
      qual[loc]=lyQuality(ds,loc,DR);
    });
    return {gcVsLYMap:pct,gcLyQualityMap:qual};
  },[stores,ds.laborRows,ds.qsrActSummaryRows,ds.qsrActLyRows,DR.s,DR.e]);

  // Quick date presets for Rankings
  const DR_PRESETS=[
    {l:'Today',   id:'today', fn:()=>{const d=new Date();return{s:d,e:d,label:'Today'}}},
    {l:'Yest',    id:'yest',  fn:()=>{const d=addDR(new Date(),-1);return{s:d,e:d,label:'Yesterday'}}},
    {l:'LW',      id:'lw',    fn:()=>{const e=addDR(new Date(),-1);const s=addDR(e,-6);return{s,e,label:'Last Week'}}},
    {l:'L2W',     id:'l2w',   fn:()=>{const e=addDR(new Date(),-1);const s=addDR(e,-13);return{s,e,label:'Last 2 Weeks'}}},
    {l:'MTD',     id:'mtd',   fn:()=>{const t=new Date();const e=addDR(t,-1);return{s:new Date(t.getFullYear(),t.getMonth(),1),e,label:'Month to Date'}}},
    {l:'L4W',     id:'l4w',   fn:()=>{const e=addDR(new Date(),-1);const s=addDR(e,-27);return{s,e,label:'Last 4 Weeks'}}},
    {l:'L6W',     id:'l6w',   fn:()=>{const e=addDR(new Date(),-1);const s=addDR(e,-41);return{s,e,label:'Last 6 Weeks'}}},
  ];

  const METRICS = [
    {id:'score',    l:'Combined Score',    fn:s=>s.opsScore*0.6+s.ctrlScore*0.4,  fmt:v=>Math.round(v),      higherBetter:true},
    {id:'ops',      l:'Ops Score',         fn:s=>s.opsScore,                       fmt:v=>v+'/100',           higherBetter:true},
    {id:'ctrl',     l:'Controls Score',    fn:s=>s.ctrlScore,                      fmt:v=>v+'/100',           higherBetter:true},
    {id:'oepe',     l:'OEPE (lower=better)',fn:s=>s.p.oepe||0,                    fmt:v=>v>0?Math.round(v)+'s':'—', higherBetter:false},
    {id:'tpph',     l:'TPPH (higher=better)',fn:s=>s.p.tpph||0,                  fmt:v=>v>0?v.toFixed(2):'—', higherBetter:true},
    {id:'kvst',     l:'KVS Time',          fn:s=>s.p.kvst||0,                     fmt:v=>v>0?Math.round(v)+'s':'—', higherBetter:false},
    {id:'park',     l:'DT Parked%',        fn:s=>s.p.park||0,                     fmt:v=>v>0?fP(v,2):'—',    higherBetter:null},
    {id:'labor',    l:'Labor %',           fn:s=>s.p.laborPct||0,                 fmt:v=>v>0?fP(v,2):'—',    higherBetter:false},
    {id:'t2w',      l:'2-Wk vs LY',            fn:s=>s.p.t2w||0,                      fmt:v=>fPct(v,2),            higherBetter:true},
    {id:'gc',       l:'GC vs LY',              fn:s=>s._gc!==undefined?(s._gc==null?-999:s._gc):(gcVsLYMap[String(s.loc)]??-999),  fmt:v=>v>-999?(v>=0?'+':'')+(v*100).toFixed(2)+'%':'—', higherBetter:true},
    {id:'cashOS',   l:'Cash O/S',          fn:s=>Math.abs(s.p.cashOSPct||0),      fmt:v=>fP(v,2),            higherBetter:false},
    {id:'tRedA',    l:'T-Red After%',      fn:s=>s.p.tRedAPct||0,                 fmt:v=>fP(v,2),            higherBetter:false},
    {id:'ot',       l:'OT Hours',          fn:s=>s.p.otHrs||0,                    fmt:v=>v>0?v.toFixed(1):'—', higherBetter:false},
    {id:'r2p',      l:'R2P (lower=better)',fn:s=>s.p.r2p||0,                     fmt:v=>v>0?Math.round(v)+'s':'—', higherBetter:false},
    {id:'disc',     l:'Discount%',         fn:s=>s.p.discPct||0,                  fmt:v=>v>0?fP(v,2):'—',    higherBetter:false},
    {id:'mape',     l:'Forecast MAPE',     fn:s=>settings.dialedIn&&settings.dialedIn[s.loc]&&settings.dialedIn[s.loc].mape!=null?settings.dialedIn[s.loc].mape:999,
                    fmt:v=>v<900?v.toFixed(2)+'%':'—',                             higherBetter:false},
  ];
  const m=METRICS.find(x=>x.id===metric)||METRICS[0];
  // ── LOCAL metric recomputation based on selected DR ──────────────────────
  // The stores prop has pre-computed p.* metrics for a fixed App-level window.
  // This memo recomputes all key metrics from ds filtered by the CURRENT DR
  // so the period selector actually changes what the rankings show.
  const localStats = React.useMemo(()=>{
    // All metrics now source auto-first via the shared resolver (engine/metric-source.js) —
    // manual Ops/Controls first, then the auto DAR / Daily Glimpse — so a recent window that
    // lacks a manual upload fills from the synced streams instead of showing "—"/-100%.
    const res={};
    (stores||[]).forEach(s=>{
      const loc=String(s.loc);
      res[loc]={
        laborPct: metricAvg(ds,loc,DR,'laborPct'),
        // tpph/oepe/r2p via metricRate, not metricAvg (dispatch #155) — DR_PRESETS below
        // (this panel's own period filter) includes a preset literally called 'today'
        // ({s:d,e:d} where d=new Date()), so a single-day, still-open-business-day range is
        // a real, user-reachable selection here, not a theoretical edge case.
        tpph:     metricRate(ds,loc,DR,'tpph'),
        oepe:     metricRate(ds,loc,DR,'oepe'),
        kvst:     metricRate(ds,loc,DR,'kvst'), // dispatch #221 — kvst is now kind:'ratio' too
        park:     metricAvg(ds,loc,DR,'park'),
        otHrs:    metricAvg(ds,loc,DR,'otHrs'),
        cashOSPct:metricAvg(ds,loc,DR,'cashOSPct'),
        tRedAPct: metricAvg(ds,loc,DR,'tRedAPct'),
        discPct:  metricAvg(ds,loc,DR,'discPct'),
        r2p:      metricRate(ds,loc,DR,'r2p'),
        // sales total: sum of the freshest daily value per day (manual, else auto DAR).
        sales:    Object.values(_msSeries(ds,loc,DR,'sales')).reduce((a,b)=>a+b,0),
      };
    });
    return res;
  },[stores,ds,rankRange.s.getTime?.()??0,rankRange.e.getTime?.()??0]);

  // Augment each store with locally-computed metrics so period changes take effect
  const augStores = React.useMemo(()=>(stores||[]).map(s=>({
    ...s,
    p:{...s.p,...(localStats[String(s.loc)]||{})}
  })),[stores,localStats]);

  // ── Group rollups (Notes 25 #5) ──────────────────────────────────────────
  // When grouping, pool each group's member-store ROWS and aggregate the same way a
  // single store is computed (rate = row-mean over the pooled rows, sales/GC = summed,
  // score = mean of member indices) — so groups and stores are computed consistently
  // and we never "average an average" of pre-rolled store rates. GC vs LY is summed.
  const groups=React.useMemo(()=>{
    if(groupDim==='store') return null;
    // dispatch #139 — patch resolves LIVE (supervisorOf/whoRan) first; s.sup/INV_ORG_COORDS.sup
    // are just the fallback chain for a loc the live timeline doesn't cover.
    const keyOf=s=> groupDim==='patch'? (supervisorOf(s.loc,s.sup)||'')
      : groupDim==='operator'? (s.operator||(INV_ORG_COORDS[s.loc]||{}).operator||'')
      : groupDim==='state'? ((INV_ORG_COORDS[s.loc]||{}).state||'')
      : '';
    const map={};
    augStores.forEach(s=>{ const k=keyOf(s); if(!k)return; (map[k]=map[k]||[]).push(s); });
    const mean=arr=>{const v=arr.filter(x=>x!=null&&!isNaN(x));return v.length?v.reduce((x,y)=>x+y)/v.length:null;};
    const lyS=addDR(DR.s,-364),lyE=addDR(DR.e,-364);
    return Object.entries(map).map(([name,members])=>{
      // Aggregate from each member's ALREADY-computed p.* (auto-first via metricAvg above,
      // same as the ungrouped per-store view) — was re-deriving straight from raw ds.ctrlRows/
      // ds.laborRows/ds.opsRows here, silently reverting every column to manual-only data the
      // moment the location filter switched to Patch/Operator/State grouping (2026-08-04).
      // GC was missed in that fix — still read raw ds.laborRows (manual-only), unlike every
      // other column here (data-integrity sweep signature #2). Now sums metricSeries' auto-first
      // per-day values across the group's members, same pattern as `sales` in localStats above.
      const curGc=members.reduce((tot,mm)=>tot+Object.values(_msSeries(ds,String(mm.loc),DR,'gc')).reduce((a,b)=>a+b,0),0);
      const lyGc=members.reduce((tot,mm)=>tot+Object.values(_msSeries(ds,String(mm.loc),{s:lyS,e:lyE},'gc')).reduce((a,b)=>a+b,0),0);
      return {
        loc:'__grp__'+name, name, city:members.length+' store'+(members.length>1?'s':''), isGroup:true, n:members.length,
        opsScore:mean(members.map(mm=>mm.opsScore))||0, ctrlScore:mean(members.map(mm=>mm.ctrlScore))||0,
        _gc: lyGc>10?(curGc-lyGc)/lyGc:null,
        p:{ laborPct:mean(members.map(mm=>mm.p.laborPct)), tpph:mean(members.map(mm=>mm.p.tpph)), oepe:mean(members.map(mm=>mm.p.oepe)), kvst:mean(members.map(mm=>mm.p.kvst)),
            park:mean(members.map(mm=>mm.p.park)), otHrs:mean(members.map(mm=>mm.p.otHrs)), cashOSPct:mean(members.map(mm=>mm.p.cashOSPct)), tRedAPct:mean(members.map(mm=>mm.p.tRedAPct)), discPct:mean(members.map(mm=>mm.p.discPct)),
            r2p:mean(members.map(mm=>mm.p.r2p)), sales:members.reduce((x,mm)=>x+(mm.p.sales||0),0), t2w:mean(members.map(mm=>mm.p.t2w)) },
      };
    });
  },[groupDim,augStores,ds,DR.s,DR.e]);

  const sorted=[...(groups||augStores)]
    .sort((a,b)=>{
      const va=m.fn(a),vb=m.fn(b);
      // Nulls / zeros sort to bottom regardless of direction
      const aNull=va==null||va===0||va===-999;
      const bNull=vb==null||vb===0||vb===-999;
      if(aNull&&bNull) return 0;
      if(aNull) return 1;
      if(bNull) return -1;
      return m.higherBetter===false?va-vb:vb-va;
    });

  // Was RoutePanelShell's title/subtitle/headerExtra -- now an ordinary top row, same content.
  return div({},
      div({style:{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',padding:'0 0 10px'}},
        div({style:{flex:1,minWidth:160,fontSize:11,color:'var(--text3)'}},
          DR&&('Period: '+(DR.label||new Date(DR.s).toLocaleDateString('en-US',{month:'short',day:'numeric'})+' – '+new Date(DR.e).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})))),
        // v6.201: the shared Export menu (Print / CSV / Excel / PDF; Share is the Leaderboards shell's).
        h(ReportExportMenu,{
          title:'Store Rankings',
          filename:'Rankings_'+m.l.replace(/[^A-Za-z0-9]/g,'')+'_'+new Date().toISOString().slice(0,10),
          enabled:sorted.length>0,
          getExportData:()=>({
            title:'Store Rankings — '+m.l,
            subtitle:DR?('Period: '+(DR.label||new Date(DR.s).toLocaleDateString('en-US',{month:'short',day:'numeric'})+' – '+new Date(DR.e).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}))):'',
            headers:['Rank','Store',m.l,'Labor %','TPPH','OEPE','Sales'],
            rows:sorted.map((s,i)=>[
              i+1, sName(s.loc), m.fmt(m.fn(s)),
              s.p.laborPct!=null?((s.p.laborPct*100).toFixed(2)+'%'):'—',
              s.p.tpph!=null?s.p.tpph.toFixed(2):'—',
              s.p.oepe?Math.round(s.p.oepe)+'s':'—',
              s.p.sales>0?f$(s.p.sales):'—',
            ]),
          }),
        }),
      ),
      // Unconditional now (was `onDateChange&&...`, 2026-12-14 date-selector audit cleanup) --
      // this filter-period row is RankingTab's own self-contained control (drives rankRange/DR
      // above, not the removed onDateChange round-trip), so it was never actually optional; the
      // old gate just happened to always be true since every real call site passed the callback.
      div({style:{padding:'5px 14px',borderBottom:'.5px solid var(--bdr)',display:'flex',gap:3,flexWrap:'wrap',alignItems:'center',background:'var(--surf2)',marginBottom:6}},
        span({style:{fontSize:'8px',color:'var(--text3)',alignSelf:'center',marginRight:4}},'Filter period:'),
        DR_PRESETS.map(p=>btn({key:p.id,className:'btn btn-sm',
          style:{fontSize:'8px',padding:'2px 6px',
            background:activePreset===p.id?'rgba(245,188,0,.12)':'transparent',
            color:activePreset===p.id?'var(--gold)':'var(--text3)',
            borderColor:activePreset===p.id?'rgba(245,188,0,.4)':'var(--bdr)'},
          onClick:()=>{
            const r=p.fn();
            setRankRange({s:r.s,e:r.e,id:p.id});
            setActivePreset(p.id);
            setCustomOpen(false);
          }},p.l)),
        btn({key:'custom',className:'btn btn-sm',
          style:{fontSize:'8px',padding:'2px 6px',
            background:activePreset==='custom'?'rgba(245,188,0,.12)':'transparent',
            color:activePreset==='custom'?'var(--gold)':'var(--text3)',
            borderColor:activePreset==='custom'?'rgba(245,188,0,.4)':'var(--bdr)'},
          onClick:()=>setCustomOpen(o=>!o)},'Custom…'),
        customOpen&&div({style:{display:'flex',alignItems:'center',gap:4}},
          inp({type:'date',value:customS,onChange:e=>setCustomS(e.target.value),
            style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'9px',padding:'2px 6px'}}),
          span({style:{fontSize:'9px',color:'var(--text3)'}},'–'),
          inp({type:'date',value:customE,onChange:e=>setCustomE(e.target.value),
            style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'9px',padding:'2px 6px'}}),
          btn({className:'btn btn-sm',disabled:!isValidCustomRange(customS,customE),
            style:{fontSize:'8px',padding:'2px 8px'},
            onClick:()=>{
              const s=new Date(customS+'T00:00:00'),e=new Date(customE+'T00:00:00');
              setRankRange({s,e,id:'custom'});
              setActivePreset('custom');
            }},'Apply'))
      ),
      // Group-by dimension (Notes 25 #5): rank stores or rolled-up groups
      div({style:{padding:'6px 18px',borderBottom:'.5px solid var(--bdr)',display:'flex',gap:5,alignItems:'center',background:'var(--surf2)'}},
        span({style:{fontSize:'8px',color:'var(--text3)',marginRight:2}},'Rank by:'),
        ...[['store','Stores'],['patch','Patch'],['operator','Operator'],['state','State']].map(([id,l])=>
          btn({key:id,className:'btn btn-sm',
            style:{fontSize:'9px',padding:'2px 9px',
              background:groupDim===id?'rgba(245,188,0,.14)':'transparent',
              color:groupDim===id?'var(--gold)':'var(--text3)',
              borderColor:groupDim===id?'rgba(245,188,0,.4)':'var(--bdr)'},
            onClick:()=>setGroupDim(id)},l))
      ),
      div({style:{padding:'8px 18px',borderBottom:'.5px solid var(--bdr)',display:'flex',gap:4,flexWrap:'wrap'}},
        METRICS.map(mx=>btn({key:mx.id,className:'sbtn'+(metric===mx.id?' on':''),onClick:()=>setMetric(mx.id),style:{fontSize:'10px'}},mx.l.split('(')[0].trim()))
      ),
      div({style:{overflowY:'auto',flex:1}},
        sorted.map((s,i)=>{
          const val=m.fn(s);let fmt=m.fmt(val);
          // gc-vs-LY only: the young-restaurant honeymoon-ramp trap. A store's own real LY
          // quality (never the group's, even when grouped by patch/operator/state) — s.loc
          // is only a single store's loc when groupDim==='store'; group rollups don't carry
          // a single meaningful "age," so this only applies ungrouped, matching what the
          // dispatch's verification bar actually asks for (Tishomingo/Ponce as INDIVIDUAL
          // stores, not a patch rollup).
          const lyq = metric==='gc' && !s.isGroup ? gcLyQualityMap[String(s.loc)] : null;
          const lyFlagged = lyq && lyq.reliable===false;
          if (metric==='gc' && !s.isGroup && lyq && lyq.reliable===null && val<=-999) fmt='no LY';
          const color=lyFlagged?'var(--text3)':i===0?'var(--warn)':i<3?'#34d399':i>=sorted.length-3?'var(--crit)':'var(--text)';
          return div({key:s.loc,style:{display:'flex',alignItems:'center',gap:12,padding:'10px 18px',borderBottom:'.5px solid var(--bdr)',cursor:s.isGroup?'default':'pointer',background:'transparent'},
            // onSelectStore alone (no separate onClose call) -- the merged host's own
            // onSelectStore, threaded down from App.js, already navigates AND closes the
            // Leaderboards route panel (goStore(s);goRoute(null)), same as Record Days/
            // Top-Bottom's own onSelectStore. Matches this app's existing convention rather
            // than a second, redundant close call.
            onClick:s.isGroup?undefined:()=>onSelectStore(s)},
            div({style:{fontFamily:'var(--mono)',fontSize:'13px',fontWeight:700,color,minWidth:24,textAlign:'right'}},i+1),
            div({style:{flex:1}},
              div({style:{fontWeight:600,fontSize:'12px',display:'flex',alignItems:'center',gap:5}},
                s.isGroup?(s.name+(groupDim==='state'?(s.name==='OK'?' — Oklahoma':s.name==='FL'?' — Florida':''):'')):s.name,
                lyFlagged&&span({title:'Opened '+lyq.firstTradingDate+' — vs-LY still reflects the grand-opening ramp, not steady-state performance',
                  style:{fontSize:'7.5px',fontWeight:700,padding:'1px 5px',borderRadius:99,background:'rgba(245,158,11,.15)',color:'var(--warn)',border:'.5px solid rgba(245,158,11,.4)'}},'🔰 New store')
              ),
              div({style:{fontSize:'9px',color:'var(--text3)'}},s.isGroup?s.city:(s.city+' · #'+s.loc))
            ),
            div({style:{fontFamily:'var(--mono)',fontSize:'16px',fontWeight:700,color}},fmt)
          );
        })
      )
  );
}

// ── Leaderboards (dispatch #203) ────────────────────────────────────────────
// Merges three panels that all shared the 🏆 icon and a "who's leading/lagging" framing --
// Rankings (this file's own RankingTab, above), Record Days (record-day.js's RecordDayTab), and
// Top/Bottom Performers (top-bottom-performers.js's TopBottomTab) -- into one panel with three
// clearly labeled modes, per the owner's live approval this session. They answer three genuinely
// different questions (current-period cross-store rank / all-time single best day-week-month per
// store / distribution of over- vs under-performers on one metric), so this is NOT a
// harvest-and-retire merge like most of this session's other panel merges -- each mode keeps its
// full original computation and UI untouched (see the "Was X" comments on RankingTab/RecordDayTab/
// TopBottomTab above), closer in spirit to how Signals hosts LiveOps/Scanner/Signal Lab as
// distinct tabs over one shell. 'ranking' survives as the registry id/route -- the most-established
// of the three (already kind:'nav', route:true, section:'reports') -- with 'record-day' and
// 'top-bottom' retired to kind:'internal' in panel-registry.js (old modal ids still redirect here,
// selecting the right mode, at App.js's onOpenModal). 'top-bottom' is also promoted out of Test
// Kitchen in the same move, per CLAUDE.md's standing one-field `kind` flip promotion rule.
//
// NOT shared across modes, deliberately: each mode keeps its OWN location scope and OWN window/
// period controls, rather than one lifted-up shared control. Checked before assuming otherwise
// (CLAUDE.md's "check whether a helper exists"/"shared vs not" precedent from dispatch #197):
// Rankings has no LocationSelector at all (it has a group-by-patch/operator/state dimension
// instead, a materially different scoping model); Record Days' LocationSelector scopes an
// ALL-TIME computation; Top-Bottom's scopes a WINDOWED one -- three different meanings for
// "which stores," so a shared picker would either be wrong for two of the three or would need to
// silently mean different things depending which mode is active. Same reasoning applies to the
// window/period pickers: Rankings' DR_PRESETS (Today/Yest/LW/L2W/MTD/L4W/L6W) and Top-Bottom's
// WINDOW_PRESETS (LW/L4W/L6W/MTD) are close but not identical, and Record Days doesn't have a
// "window" at all in the same sense (its windowDays only bounds the Recent Breaks tab, not the
// all-time record scan itself) -- forcing one picker onto all three would silently change what at
// least one of them means.
// perm on each mode -- 'top-bottom' carries its pre-merge analytics.district gate (stricter
// than Rankings/Record Days' analytics.store), same as it had as a standalone panel. The merge
// itself only widened WHERE you reach it from (one nav entry instead of three); it must not
// widen WHO can see it -- filtered below the same way SCHED_TABS/SchedulingHubPanel already
// gates a stricter-perm tab inside a looser-perm hub (App.js).
const LEADERBOARD_MODES = [
  { key:'ranking',    label:'🏆 Rankings',    perm:'analytics.store' },
  { key:'record-day', label:'🏆 Record Days', perm:'analytics.store' },
  { key:'top-bottom', label:'🏆 Top/Bottom',  perm:'analytics.district' },
];

// dateRange/onDateChange dropped (2026-12-14, owner-flagged topbar date-selector audit) --
// RankingTab below never read the `dateRange` prop (its own comment already said its ranking is
// "self-contained... NOT dependent on App-level dateRange round-trip"), but it WAS still calling
// onDateChange to mirror its own preset picks into the global App.js dateRange -- a real trap in
// exactly the direction the owner flagged: picking a filter period here could silently change
// what a DIFFERENT panel (At A Glance, Store Dashboard) shows next, with no visible link between
// the two. Removed both ends of that round-trip; RankingTab's own date-preset UI is unaffected.
function LeaderboardPanel({stores, ds, settings, defaultMetric, mode, onModeChange, onSelectStore, onClose, perm}) {
  const allowed = LEADERBOARD_MODES.filter(m => !perm || perm(m.perm));
  const firstAllowed = (allowed[0] && allowed[0].key) || 'ranking';
  const [localMode, setLocalMode] = useState(allowed.some(m=>m.key===mode) ? mode : firstAllowed);
  // Sync if the caller's mode changes (e.g. a different nav/deep-link source re-opens this panel
  // on a different mode) -- same pattern RankingTab already uses for defaultMetric above. Falls
  // back to firstAllowed rather than trusting the caller's mode blindly -- a stale deep link or a
  // caller bug asking for 'top-bottom' must not bypass the perm filter above.
  React.useEffect(()=>{ if(mode) setLocalMode(allowed.some(m=>m.key===mode) ? mode : firstAllowed); },[mode]);
  const setMode = (m) => { setLocalMode(m); onModeChange && onModeChange(m); };

  return h(RoutePanelShell,{
    title:'🏆 Leaderboards',
    subtitle:div({style:{display:'flex',alignItems:'center'}},
      span(null,'Current rankings · all-time records · top & bottom performers — three distinct leaderboard questions, one home'),
      h(InfoIcon,{articleKey:'leaderboards_guide'})),
    onBack:onClose,
  },
    div({style:{display:'flex',gap:6,padding:'0 0 16px',flexWrap:'wrap',borderBottom:'.5px solid var(--bdr)',marginBottom:16}},
      ...allowed.map(md=>btn({
        key:md.key, className:'btn btn-sm',
        style:{fontSize:'11px',fontWeight:600,padding:'6px 14px',
          background:localMode===md.key?'rgba(245,188,0,.14)':'transparent',
          color:localMode===md.key?'var(--gold)':'var(--text3)',
          borderColor:localMode===md.key?'rgba(245,188,0,.4)':'var(--bdr)'},
        onClick:()=>setMode(md.key)},
        md.label)),
    ),
    localMode==='ranking'    && h(RankingTab,    {stores,ds,settings,defaultMetric,onSelectStore}),
    localMode==='record-day' && h(RecordDayTab,  {stores,ds}),
    localMode==='top-bottom' && allowed.some(m=>m.key==='top-bottom') && h(TopBottomTab,  {stores,ds,onSelectStore}),
  );
}

// TARGET MANAGER

// MONTHLY TARGET MANAGER — Option C: Per-month versioned targets
// UNIFIED TARGETS PANEL  (v182)
// Single source of truth for all targets.
// Tier 1 📋 Official — from uploaded 2026 Yearly Targets file (DEFAULT_TARGETS)
// Tier 2 💡 Smart    — best-quartile derived from ds history
// Tier 3 —  Current  — last 4W actual average from loaded data
// Distinguishes clearly: what management set vs what data suggests.
// PERFORMANCE CALCULATOR — RETIRED from this file (dispatch #199, 2026-08-28): moved into
// Performance Review → Customize → Calculator, the same "harvest-then-remove" move dispatch
// #135 item 3 already did for Targets Editor. See src/views/performance-calculator.js
// (PerformanceCalculatorSection) for the ported logic + the scoring-divergence and RBAC notes.

function UnifiedTargetsPanel({stores, ds, settings, onClose, embedded}) {
  const {useState:uSt, useMemo:uM} = React;
  const [selLoc, setSelLoc] = uSt('all');
  const [selCat, setSelCat] = uSt('all');
  const [viewMode, setViewMode] = uSt('table'); // 'table' | 'cards'

  const CATS = [
    {id:'all',  l:'All Metrics'},
    {id:'svc',  l:'Service'},
    {id:'labor',l:'Labor'},
    {id:'fob',  l:'Food & Paper'},
    {id:'pos',  l:'POS Controls'},
    {id:'sales',l:'Sales'},
  ];

  // ── Metric definitions + value-sourcing — dispatch #94 Phase 2 moved these into
  // engine/tolerance-status.js as the single source of truth, so the Analytics/At-A-Glance
  // out-of-tolerance rollup tile and the Coaching findings pipeline compute "current" and
  // "official target" the identical way this table does — see that module's header comment
  // for why (CLAUDE.md's "two panels disagree on one number" rule). This panel now imports
  // TOL_METRICS/TOL_SPEC/tolValuesForLoc/tolFobMonthly/tolMergedTarget rather than declaring
  // its own copies.
  const METRICS = TOL_METRICS;
  const valuesForLoc = (metricId, loc, sinceMs) => tolValuesForLoc(ds, metricId, loc, sinceMs);
  // Dollar-weighted district value for FOB metrics (Σcomponent$/Σprodsales$).
  const fobDollarPairs = (metricId, locs, sinceMs) => {
    const spec = TOL_SPEC[metricId]; if (!spec || !spec.fob) return null;
    const pairs = [];
    for (const loc of locs) for (const p of tolFobMonthly(ds, loc, sinceMs, spec)) pairs.push({ num: p.num, den: p.den });
    return pairs.length ? pairs : null;
  };
  const _mktOf = l => (INV_ORG_COORDS[String(l)] || {}).state;

  // Official targets — yearly (ds.targets) then monthly (ds.monthlyTargets) override
  // DEFAULT_TARGETS, Targets-panel/v2 overrides (settings.targets) win over all of it (#1221).
  const mergedT = loc => tolMergedTarget(ds, loc, settings);
  const officialT = uM(()=>{
    if(selLoc==='all'){
      const locs=activeStoreLocs(Object.keys(DEFAULT_TARGETS));
      const agg={};
      for(const key of ['tOepe','tPark','tKvst','tR2p','tTpph','tLabor','tCrewLabor','tFOBBase','tFOBTarget','tFOBTotal','tCompWaste','tRawWaste','tCondiment','tEmpFood','tStatLoss']){
        const vals=locs.map(l=>mergedT(l)[key]).filter(v=>v!=null&&v>0);
        agg[key]=vals.length?vals.reduce((a,b)=>a+b)/vals.length:null;
      }
      return agg;
    }
    return mergedT(selLoc);
  },[selLoc,ds]);

  // ── Per-metric Smart + Current, computed through the tested v2 model ─────────
  const computed = uM(() => {
    if (!ds) return {};
    const allLocs = activeStoreLocs(Object.keys(DEFAULT_TARGETS));
    const scopeLocs = selLoc === 'all' ? allLocs : [selLoc];
    const histMs = addDR(new Date(), -365).getTime();
    const l4wMs = addDR(new Date(), -28).getTime();
    const frac = 0.25; // realistic step toward district best-quartile
    // Volume once (robust avg daily sales) for peer-tier matching.
    const volMap = {};
    for (const l of allLocs) volMap[l] = robustBaseline(valuesForLoc('sales', l, histMs)).value || 0;
    const out = {};
    for (const m of METRICS) {
      // Precompute each store's history + robust baseline ONCE per metric so the
      // peer loop is O(stores), not O(stores²) of re-scanning ds arrays.
      const histByLoc = {}, baseByLoc = {};
      for (const l of allLocs) { histByLoc[l] = valuesForLoc(m.id, l, histMs); baseByLoc[l] = robustBaseline(histByLoc[l]).value; }
      const peersFor = (loc) => {
        const mkt = _mktOf(loc), me = volMap[loc] || 0, arr = [];
        for (const l of allLocs) {
          if (l === loc || _mktOf(l) !== mkt || baseByLoc[l] == null) continue;
          if (me > 0 && volMap[l] > 0 && Math.abs(volMap[l] - me) / me > 0.40) continue;
          arr.push(baseByLoc[l]);
        }
        return arr;
      };
      const targetFor = (loc) => {
        const base = baseByLoc[loc];
        if (base == null) return { smart: null, excluded: 0, n: 0, confidence: 'none' };
        // reuse the precomputed series via the model (series drives excluded/n/confidence)
        return computeSmartTarget(histByLoc[loc], peersFor(loc), { lowerBetter: m.lowerBetter, frac });
      };
      if (selLoc === 'all') {
        const smarts = []; let excl = 0, nSum = 0;
        for (const l of scopeLocs) { const r = targetFor(l); if (r.smart != null) { smarts.push(r.smart); excl += r.excluded; nSum += r.n; } }
        const pairs = fobDollarPairs(m.id, scopeLocs, l4wMs);
        const current = pairs ? dollarWeightedRatio(pairs)
          : _median(scopeLocs.map(l => robustBaseline(valuesForLoc(m.id, l, l4wMs)).value).filter(v => v != null));
        out[m.id] = { smart: _median(smarts), current, excluded: excl, confidence: nSum >= 40 ? 'high' : nSum >= 15 ? 'medium' : 'low' };
      } else {
        const r = targetFor(selLoc);
        const current = robustBaseline(valuesForLoc(m.id, selLoc, l4wMs)).value;
        out[m.id] = { smart: r.smart, current, excluded: r.excluded, confidence: r.confidence };
      }
    }
    return out;
  }, [ds, selLoc]);

  const fmtVal = (v,m)=>{
    if(v==null) return '—';
    if(m.unit==='s') return Math.round(v)+'s';
    if(m.unit==='%') return (v*100).toFixed(2)+'%';
    if(m.unit==='$') return '$'+v.toFixed(2);
    return v.toFixed(1);
  };
  // Dispatch #94 Phase 1 -- was a uniform 5%/15%-relative-to-target band, which is the wrong
  // comparison unit across metrics of very different scale (5% of a $30K sales target vs 5% of
  // a tiny FOB-waste % target are not comparable signals -- the latter turned red on noise; see
  // dispatch-94.md Resolution for the real-data measurement). Now compares the absolute gap
  // against each metric's own `tol` (declared per-metric above, in the same units as the metric).
  // Multiplier picked by checking real per-store data, not guessed -- see Resolution.
  // Phase 2 moved the actual comparison into engine/tolerance-status.js's tolStatus() (single
  // implementation, shared with the district rollup tile and Coaching findings) -- these two
  // wrappers just translate its 'green'/'yellow'/'red' string back to the hex color + icon this
  // table's render code already expects, so nothing downstream of statusCol/statusIcon changed.
  const statusCol = (cur,off,m)=> TOL_STATUS_COLOR[tolStatus(cur,off,m.tol,tolDirectionFor(m.id))] || null;
  const statusIcon = (cur,off,m)=> TOL_STATUS_ICON[tolStatus(cur,off,m.tol,tolDirectionFor(m.id))] || null;

  const visMetrics = METRICS.filter(m=>selCat==='all'||m.cat===selCat);
  const thS={padding:'5px 8px',fontSize:'8px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'};

  const OUTER = embedded ? {position:'relative',flex:1,minHeight:0,display:'flex',flexDirection:'column',overflow:'hidden'} : {position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:450,display:'flex',flexDirection:'column',paddingTop:16};
  const CARD = embedded ? {flex:1,minHeight:0,background:'var(--surf)',width:'100%',display:'flex',flexDirection:'column',overflow:'hidden'} : {flex:1,background:'var(--surf)',maxWidth:1200,margin:'0 auto',width:'calc(100% - 32px)',borderRadius:'var(--rl) var(--rl) 0 0',display:'flex',flexDirection:'column',overflow:'hidden',boxShadow:'0 -8px 40px rgba(0,0,0,.4)'};
  return div({style:OUTER},
    !embedded&&div({style:{flex:'0 0 16px',cursor:'pointer'},onClick:onClose}),
    div({style:CARD},
      // ── Header ──────────────────────────────────────────────────────
      div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}},
        span({style:{fontSize:'18px'}},'◉'),
        div({style:{flex:1}},
          div({style:{fontSize:'14px',fontWeight:800,color:'var(--text)'}},'Unified Targets'),
          div({style:{fontSize:'9px',color:'var(--text3)',marginTop:1}},
            span({style:{color:'#60a5fa'}},'📋 Official'),
            span({style:{marginLeft:8,color:'#34d399'}},'💡 Smart'),
            span({style:{color:'var(--text3)',marginLeft:8}},' · Official = 2026 yearly targets file · Smart = model: robust baseline → realistic step toward your district best-quartile (FL/OK separate, anomalies excluded)'))
        ),
        // Store selector
        h('select',{value:selLoc,onChange:e=>setSelLoc(e.target.value),
          style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'9.5px',padding:'3px 7px'}},
          h('option',{value:'all'},'All Stores (Avg)'),
          activeStoreLocs().sort((a,b)=>STORE_NAMES[a].localeCompare(STORE_NAMES[b])).map(l=>
            h('option',{key:l,value:l},sName(l))
          )
        ),
        !embedded&&btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),
      // ── Category tabs ───────────────────────────────────────────────
      div({style:{display:'flex',gap:0,borderBottom:'.5px solid var(--bdr)',flexShrink:0,background:'var(--surf2)'}},
        CATS.map(c=>btn({key:c.id,
          style:{padding:'6px 14px',fontSize:'9px',fontWeight:600,background:'transparent',border:'none',
            borderBottom:selCat===c.id?'2px solid var(--amber)':'2px solid transparent',
            color:selCat===c.id?'var(--amber)':'var(--text3)',cursor:'pointer'},
          onClick:()=>setSelCat(c.id)},c.l))
      ),
      // ── Legend ──────────────────────────────────────────────────────
      div({style:{padding:'5px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        display:'flex',gap:12,flexWrap:'wrap',alignItems:'center',background:'var(--surf2)'}},
        ...[
          {l:'📋 Official',sub:'From 2026 yearly targets file — management-set. Takes priority.',c:'#60a5fa'},
          {l:'💡 Smart',   sub:'Best-quartile from your historical data — achievable baseline.',c:'#34d399'},
          {l:'📊 Current', sub:'Last 4 weeks actual average from loaded Operations Report data.',c:'var(--text2)'},
        ].map((k,i)=>div({key:i,style:{display:'flex',alignItems:'center',gap:5}},
          span({style:{fontSize:'10px',color:k.c,fontWeight:700}},k.l),
          span({style:{fontSize:'7.5px',color:'var(--text3)'}},k.sub)
        ))
      ),
      // ── Table ────────────────────────────────────────────────────────
      div({style:{flex:1,overflowY:'auto'}},
        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9.5px'}},
          h('thead',null,h('tr',null,
            ...['Metric','📋 Official Target','💡 Smart Target','📊 Current (L4W)','vs Official','Status']
             .map((l,i)=>th({key:i,style:{...thS,textAlign:i>=1?'right':'left',paddingLeft:i===0?14:8}},(l)))
          )),
          h('tbody',null,...visMetrics.map((m,i)=>{
            const offVal  = m.offKey ? officialT[m.offKey] : null;
            const cm      = computed[m.id] || {};
            const smVal   = cm.smart != null ? cm.smart : null;
            const cur     = cm.current != null ? cm.current : null;
            const sCol    = statusCol(cur,offVal,m);
            const sIcon   = statusIcon(cur,offVal,m);
            const gap     = cur!=null&&offVal!=null ? (m.lowerBetter?(cur-offVal):-(cur-offVal)) : null;
            const gapStr  = gap!=null?(m.unit==='s'?(gap>0?'+':'')+Math.round(gap)+'s':
              m.unit==='%'?(gap>0?'+':'')+((gap*100).toFixed(2))+'%':
              (gap>0?'+':'')+gap.toFixed(1)):null;
            return tr({key:m.id,style:{borderBottom:'.5px solid var(--bdr)',
              background:i%2?'var(--surf2)':'transparent'}},
              td({style:{padding:'5px 8px 5px 14px',fontWeight:600,color:'var(--text2)'}},(m.l)),
              td({style:{padding:'5px 8px',textAlign:'right'}},
                offVal!=null
                  ? div({style:{display:'inline-flex',alignItems:'center',gap:3}},
                      span({style:{fontFamily:'var(--mono)',fontWeight:700,color:'#60a5fa'}},(fmtVal(offVal,m))),
                      span({style:{fontSize:'7px',color:'#60a5fa',opacity:.7}},'📋'))
                  : span({style:{color:'var(--text3)',fontSize:'8px'}},'— not in file')),
              td({style:{padding:'5px 8px',textAlign:'right'}},
                smVal!=null
                  ? div({title:(cm.excluded?cm.excluded+' anomalous day(s) set aside · ':'')+(cm.confidence||'')+' confidence',
                      style:{display:'inline-flex',alignItems:'center',gap:3}},
                      span({style:{fontFamily:'var(--mono)',color:'#34d399'}},fmtVal(smVal,m)),
                      span({style:{fontSize:'7px',color:'#34d399',opacity:.7}},'💡'),
                      cm.confidence&&span({style:{fontSize:'6.5px',fontWeight:700,marginLeft:1,
                        color:cm.confidence==='high'?'#34d399':cm.confidence==='medium'?'#f59e0b':'#94a3b8'}},
                        cm.confidence[0].toUpperCase()))
                  : span({style:{color:'var(--text3)',fontSize:'8px'}},'— no data')),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)'}},
                cur!=null ? fmtVal(cur,m) : span({style:{color:'var(--text3)',fontSize:'8px'}},'— no data')),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',
                color:gap!=null?(gap>0?'#ef4444':'#10b981'):'var(--text3)',fontWeight:gap!=null&&Math.abs(gap)>0?700:400}},
                gapStr||'—'),
              td({style:{padding:'5px 8px',textAlign:'right'}},
                sIcon&&span({style:{fontSize:'9px',fontWeight:700,padding:'2px 7px',borderRadius:99,
                  background:sCol+'22',color:sCol}},sIcon+' '+(sCol==='#10b981'?'On Target':sCol==='#f59e0b'?'Watch':'Off Track')))
            );
          }))
        )
      ),
      // ── Footer note ──────────────────────────────────────────────────
      div({style:{padding:'6px 16px',borderTop:'.5px solid var(--bdr)',flexShrink:0,fontSize:'8px',color:'var(--text3)',background:'var(--surf2)'}},
        '📋 Official targets loaded from: 2026 Restaurant Targets — Updated — OK — FL.xlsx  · ',
        '💡 Smart = robust baseline (median, anomalies excluded) stepped 25% toward your district (FL/OK) best-quartile of similar-volume stores · dollar-weighted where $ known · hover for confidence + anomalies set aside  · ',
        'Current = last-4-week robust average (cloud-first). Suffix H/M/L = confidence.')
    )
  );
}

function MonthlyTargetManager({userTargets, mergedTargets, onUpdate, onClose, ds}) {
  const [activeMonth, setActiveMonth] = React.useState(ymKey(new Date()));
  const [editLoc, setEditLoc] = React.useState(null);
  const [v2, setV2] = React.useState(()=>loadTargetsV2());
  const [showImport, setShowImport] = React.useState(false);
  const [importText, setImportText] = React.useState('');
  const [msg, setMsg] = React.useState(null);

  // Run migration on first open
  React.useEffect(()=>{
    migrateTargetsToV2(userTargets, ymKey(new Date()));
    setV2(loadTargetsV2());
  },[]);

  const refresh = ()=>setV2(loadTargetsV2());
  const showMsg = (m, isErr)=>{ setMsg({m,isErr}); setTimeout(()=>setMsg(null),3000); };

  // Get months with data (last 12 months + next 3)
  const monthList = React.useMemo(()=>{
    const now = new Date();
    const months = [];
    for(let i=-11;i<=3;i++){
      const d = new Date(now.getFullYear(), now.getMonth()+i, 1);
      const ym = ymKey(d);
      months.push({
        ym, 
        label: d.toLocaleDateString('en-US',{month:'short',year:'numeric'}),
        hasData: !!(v2[ym] && Object.keys(v2[ym]).filter(k=>k!=='_locked').length > 0),
        locked: !!(v2[ym]&&v2[ym]._locked),
        isCurrent: ym===ymKey(new Date()),
        isFuture: ym > ymKey(new Date())
      });
    }
    return months.reverse(); // newest first
  },[v2]);

  const locs = ds ? activeStoreLocs(ds.storeIds.filter(l=>/^\d+$/.test(l))) : activeStoreLocs(Object.keys(DEFAULT_TARGETS));
  // Narrow-to-one-store/state/patch (dispatch 2026-12-06): this was a flat district-wide grid
  // with no search/filter at all -- same shared LocationSelector every other panel uses. Only
  // the rendered rows below are scoped; bulk actions (Export, Apply to Forecasts, coverage
  // count) intentionally still operate over the FULL `locs` list regardless of this filter --
  // narrowing what you're LOOKING at shouldn't silently narrow what a bulk action affects.
  const [targetLocSel, setTargetLocSel] = React.useState({level:'all', id:null});
  const targetLocTree = React.useMemo(()=>buildLocationHierarchy(locs.map(l=>({loc:l})), INV_ORG_COORDS, STORE_NAMES), [locs]);
  const filteredLocs = React.useMemo(()=>locationSelectorLocs(targetLocSel, targetLocTree), [targetLocSel, targetLocTree]);
  const activeMonthData = v2[activeMonth] || {};
  const isLocked = !!activeMonthData._locked;

  const TARGET_FIELDS_CATS = [
    {cat:'Service & Ops',fields:[
      {k:'tOepe',l:'OEPE (s)',unit:'s',type:'number',min:60,max:300},
      {k:'tTpph',l:'TPPH Target',unit:'',type:'number',min:1,max:20,step:0.1},
      {k:'tKvst',l:'KVS Time (s)',unit:'s',type:'number',min:10,max:120},
      {k:'tKvsu',l:'KVS Usage',unit:'%',type:'number',min:0,max:100,scale:100},
      {k:'tPark',l:'DT Parked %',unit:'%',type:'number',min:0,max:50,step:0.1,scale:100},
      {k:'tR2p',l:'R2P (s)',unit:'s',type:'number',min:30,max:180},
      {k:'tAvgCheck',l:'Avg Check $',unit:'$',type:'number',min:0,max:50,step:0.01},
      {k:'tProdSales',l:'Product Sales $',unit:'$',type:'number',min:0,step:100},
    ]},
    {cat:'Labor',fields:[
      {k:'tLabor',l:'Labor % (Crew)',unit:'%',type:'number',min:0,max:50,step:0.1,scale:100},
      {k:'tCombLabor',l:'Combined Labor %',unit:'%',type:'number',min:0,max:70,step:0.1,scale:100},
      {k:'tBonusLabor',l:'Bonus Crew %',unit:'%',type:'number',min:0,max:50,step:0.1,scale:100},
      {k:'tGrowth',l:'Growth Goal',unit:'%',type:'number',min:-20,max:30,step:0.1,scale:100},
    ]},
    {cat:'T-Reds Before',fields:[
      {k:'tRedBPct',l:'T-Red Before %',unit:'%',type:'number',min:0,max:30,step:0.01,scale:100},
      {k:'tRedBAvg',l:'T-Red Before Avg $',unit:'$',type:'number',min:0,step:0.01},
      {k:'tRedBDollar',l:'T-Red Before Total $',unit:'$',type:'number',min:0,step:1},
    ]},
    {cat:'T-Reds After (Integrity)',fields:[
      {k:'tRedAPct',l:'T-Red After Total %',unit:'%',type:'number',min:0,max:5,step:0.01,scale:100},
      {k:'tRedAAvg',l:'T-Red After Avg $',unit:'$',type:'number',min:0,step:0.01},
      {k:'tRedADollar',l:'T-Red After Total $',unit:'$',type:'number',min:0,step:1},
    ]},
    {cat:'Promos (High Integrity Risk)',fields:[
      {k:'tPromoCnt',l:'Promo Count',unit:'',type:'number',min:0},
      {k:'tPromoPct',l:'Promo %',unit:'%',type:'number',min:0,max:20,step:0.01,scale:100},
      {k:'tPromoAmt',l:'Promo Total $',unit:'$',type:'number',min:0,step:1},
    ]},
    {cat:'Disc Coup',fields:[
      {k:'tDiscCoupPct',l:'Disc Coup %',unit:'%',type:'number',min:0,max:20,step:0.01,scale:100},
    ]},
    {cat:'Drawer / POS / Refunds',fields:[
      {k:'tDrawer',l:'Drawer Opens',unit:'',type:'number',min:0,max:200},
      {k:'tPosOverPct',l:'POS Overring %',unit:'%',type:'number',min:0,max:5,step:0.01,scale:100},
      {k:'tPosOverAmt',l:'POS Overring $',unit:'$',type:'number',min:0,step:1},
      {k:'tRefundCnt',l:'Refund Count',unit:'',type:'number',min:0},
      {k:'tRefundPct',l:'Refund %',unit:'%',type:'number',min:0,max:5,step:0.01,scale:100},
      {k:'tRefundAmt',l:'Refund $',unit:'$',type:'number',min:0,step:1},
      {k:'tRefundCash',l:'Refund Cashless $',unit:'$',type:'number',min:0,step:1},
      {k:'tManRefPct',l:'Manual Refund/Overring %',unit:'%',type:'number',min:0,max:5,step:0.01,scale:100},
      {k:'tManRefAmt',l:'Manual Refund $',unit:'$',type:'number',min:0,step:1},
    ]},
    {cat:'Cash Controls',fields:[
      {k:'tCashOSPct',l:'Cash O/S %',unit:'%',type:'number',min:-2,max:2,step:0.001,scale:100},
      {k:'tCashOSAmt',l:'Cash O/S $',unit:'$',type:'number',min:-500,max:500,step:1},
    ]},
    {cat:'Food Cost (FOB)',fields:[
      {k:'tFOBBase',l:'Base Food %',unit:'%',type:'number',min:0,max:50,step:0.1,scale:100},
      {k:'tFOBTarget',l:'FOB Target (w/o Disc Coup)',unit:'%',type:'number',min:0,max:15,step:0.01,scale:100},
      {k:'tFOBTotal',l:'Total Food Cost %',unit:'%',type:'number',min:0,max:40,step:0.1,scale:100},
      {k:'tFOBBonusBase',l:'Bonus Food Threshold',unit:'%',type:'number',min:0,max:10,step:0.01,scale:100},
      {k:'tCompWaste',l:'Comp Waste %',unit:'%',type:'number',min:0,max:5,step:0.01,scale:100},
      {k:'tRawWaste',l:'Raw Waste %',unit:'%',type:'number',min:0,max:5,step:0.01,scale:100},
      {k:'tCondiment',l:'Condiment %',unit:'%',type:'number',min:0,max:10,step:0.01,scale:100},
      {k:'tEmpFood',l:'Employee Meal %',unit:'%',type:'number',min:0,max:5,step:0.01,scale:100},
      {k:'tStatLoss',l:'Stat Loss %',unit:'%',type:'number',min:0,max:5,step:0.01,scale:100},
      {k:'tUnex',l:'Unexplained Diff %',unit:'%',type:'number',min:0,max:5,step:0.01,scale:100},
    ]},
    {cat:'P&L / Supplies',fields:[
      {k:'tPaperCost',l:'Paper Cost %',unit:'%',type:'number',min:0,max:10,step:0.01,scale:100},
      {k:'tOpSupply',l:'Op Supply $',unit:'$',type:'number',min:0,step:100},
    ]},
  ];
  const [activeCat, setActiveCat] = React.useState('Service & Ops');
  const TARGET_FIELDS = (TARGET_FIELDS_CATS.find(c=>c.cat===activeCat)||TARGET_FIELDS_CATS[0]).fields;

  // Dispatch #142 item 4 — %-scale fields already round via .toFixed above; $ fields (no
  // `scale`, unit:'$') rendered the raw imported decimal with no formatting at all (the
  // owner's "I did not realize they had decimals until I checked in workbook" — this display-
  // only round, never the stored value: saveField below still parses whatever the user types).
  const _fieldDisplay = (raw, field) => {
    if (field.scale) return (raw*field.scale).toFixed(field.k==='tCashOSPct'?2:1);
    if (field.unit === '$') return Number(raw).toFixed(0);
    return raw;
  };
  const getFieldVal = (loc, field) => {
    const mData = activeMonthData[loc];
    if(mData&&mData[field.k]!=null) return _fieldDisplay(mData[field.k], field);
    const merged = mergedTargets[loc]||DEFAULT_TARGETS[loc]||{};
    if(merged[field.k]!=null) return _fieldDisplay(merged[field.k], field);
    return '';
  };

  const saveField = (loc, field, rawVal) => {
    if(isLocked){showMsg('This month is locked. Unlock to edit.',true);return;}
    const num = parseFloat(rawVal);
    if(isNaN(num)) return;
    const stored = field.scale ? num/field.scale : num;
    setMonthTargets(activeMonth, loc, {[field.k]: stored});
    refresh();
    showMsg('Saved ✓');
  };

  const handleCopyMonth = (fromYm) => {
    if(!fromYm||fromYm===activeMonth) return;
    if(isLocked){showMsg('Unlock this month first.',true);return;}
    copyMonthTargets(fromYm, activeMonth, locs);
    refresh();
    showMsg('Copied from '+fromYm+' ✓');
  };

  const handleLock = () => {
    const nowLocked = toggleMonthLock(activeMonth);
    refresh();
    showMsg(nowLocked?'Month locked 🔒':'Month unlocked 🔓');
  };

  const handleExport = () => {
    // Export ALL stores' merged targets for active month (not just overrides)
    const exportData = {};
    locs.forEach(loc=>{
      const defaultT = DEFAULT_TARGETS[loc]||{};
      const monthT = v2[activeMonth]&&v2[activeMonth][loc]||{};
      exportData[loc] = {...defaultT,...(mergedTargets[loc]||{}),...monthT};
      // Remove internal keys
      delete exportData[loc]._locked;
    });
    const fullExport = {[activeMonth]: exportData};
    const el = document.createElement('a');
    el.href = 'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(fullExport,null,2));
    el.download = 'Targets_'+activeMonth+'_'+new Date().toISOString().slice(0,10)+'.json';
    el.click();
    showMsg('Exported '+locs.length+' stores for '+activeMonth+' ✓');
  };

  const handleImport = () => {
    try {
      const parsed = JSON.parse(importText);
      if(typeof parsed !== 'object') throw new Error('Invalid format');
      saveTargetsV2({...loadTargetsV2(), ...parsed});
      refresh();
      setShowImport(false);
      setImportText('');
      showMsg('Imported successfully ✓');
    } catch(e) {
      showMsg('Import failed: '+e.message, true);
    }
  };

  const coverageCount = locs.filter(loc=>activeMonthData[loc]&&Object.keys(activeMonthData[loc]).some(k=>k!=='_locked')).length;

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.8)',zIndex:300,
    display:'flex',alignItems:'flex-start',justifyContent:'center',padding:'32px 16px',
    overflowY:'auto'}},

    div({style:{width:'100%',maxWidth:1060,background:'var(--surf)',borderRadius:'var(--rl)',
      border:'.5px solid var(--bdr2)',boxShadow:'0 20px 60px rgba(0,0,0,.6)',
      display:'flex',flexDirection:'column',maxHeight:'90vh',overflow:'hidden'}},

      // Header
      div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',
        padding:'14px 20px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)'}},
        div(null,
          div({style:{fontSize:'14px',fontWeight:800,color:'var(--amber)',
            letterSpacing:'-.2px'}},'🎯 Monthly Targets — Versioned by Period'),
          div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},
            'Targets are stored per month and automatically applied when viewing historical data')
        ),
        div({style:{display:'flex',gap:6,alignItems:'center'}},
          msg&&div({style:{fontSize:'9px',padding:'3px 8px',borderRadius:3,
            background:msg.isErr?'rgba(239,68,68,.15)':'rgba(16,185,129,.15)',
            color:msg.isErr?'var(--crit)':'#10b981',border:'.5px solid '+(msg.isErr?'rgba(239,68,68,.3)':'rgba(16,185,129,.3)')
          }},msg.m),
          btn({className:'btn btn-sm',onClick:()=>{
              // Export merged targets (all sources) for active month
              const exportData = {};
              locs.forEach(loc=>{
                const merged = {...(mergedTargets[loc]||DEFAULT_TARGETS[loc]||{}),
                  ...(v2[activeMonth]&&v2[activeMonth][loc]||{})};
                if(Object.keys(merged).length>0) exportData[loc]=merged;
              });
              const fullExport = {};
              fullExport[activeMonth] = exportData;
              const el=document.createElement('a');
              el.href='data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(fullExport,null,2));
              el.download='Targets_'+activeMonth+'_'+new Date().toISOString().slice(0,10)+'.json';
              el.click();
              showMsg('Exported all stores for '+activeMonth+' ✓');
            }},'⬇ Export JSON'),
          btn({className:'btn btn-sm',onClick:()=>setShowImport(p=>!p)},'⬆ Import'),
          btn({className:'btn btn-sm',onClick:onClose},'✕')
        )
      ),

      div({style:{padding:'6px 20px',fontSize:'9.5px',color:'var(--text2)',background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)',lineHeight:1.4,flexShrink:0}},
        'Targets saved here live in this browser only and no longer change any grade, bonus or official target. Official targets come from the uploaded files; a scoped override (Performance Reviews > Customize > Targets) is the only way to adjust one.'),
      // Mode toggle: Monthly vs Yearly
      // Import panel
      showImport&&div({style:{padding:'12px 20px',borderBottom:'.5px solid var(--bdr)',
        background:'var(--surf2)',flexShrink:0}},
        div({style:{fontSize:'10px',fontWeight:600,color:'var(--text2)',marginBottom:6}},
          'Paste exported JSON to import targets:'),
        div({style:{display:'flex',gap:8,alignItems:'flex-start'}},
          h('textarea',{value:importText,onChange:e=>setImportText(e.target.value),
            placeholder:'{"2026-05": {"3708": {"tOepe": 140, ...}}, ...}',
            style:{flex:1,height:60,fontFamily:'var(--mono)',fontSize:'9px',
              background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
              color:'var(--text)',padding:'6px 8px',resize:'vertical'}}),
          btn({className:'btn btn-sm btn-a',onClick:handleImport,
            style:{marginTop:0}},'Import')
        )
      ),

      // Main layout: month selector + target grid
      div({style:{display:'flex',flex:1,overflow:'hidden'}},

        // Left: month list
        div({style:{width:180,flexShrink:0,borderRight:'.5px solid var(--bdr)',
          overflowY:'auto',background:'var(--surf)'}},
          div({style:{padding:'8px 10px 4px',fontSize:'8px',fontWeight:700,
            letterSpacing:'.6px',textTransform:'uppercase',color:'var(--text3)'}},'Period'),
          monthList.map(m=>
            div({key:m.ym,onClick:()=>setActiveMonth(m.ym),
              style:{padding:'8px 12px',cursor:'pointer',borderBottom:'.5px solid var(--bdr)',
                background:activeMonth===m.ym?'var(--adim)':'transparent',
                display:'flex',alignItems:'center',justifyContent:'space-between'},
              onMouseEnter:e=>{if(activeMonth!==m.ym)e.currentTarget.style.background='var(--surf2)';},
              onMouseLeave:e=>{if(activeMonth!==m.ym)e.currentTarget.style.background='transparent';}},
              div(null,
                div({style:{fontSize:'11px',fontWeight:activeMonth===m.ym?700:400,
                  color:activeMonth===m.ym?'var(--amber)':m.isCurrent?'var(--text)':'var(--text2)'
                }},m.label),
                div({style:{fontSize:'8px',color:'var(--text3)',marginTop:1}},
                  m.hasData?(coverageCount+' stores set'):
                  m.isFuture?'Future — no targets yet':'Not configured')
              ),
              div({style:{display:'flex',gap:3}},
                m.locked&&span({style:{fontSize:'10px'}},'🔒'),
                m.isCurrent&&span({style:{fontSize:'8px',fontWeight:700,padding:'1px 4px',
                  borderRadius:3,background:'rgba(255,188,13,.15)',color:'var(--amber)'}},'NOW'),
                m.isFuture&&span({style:{fontSize:'8px',color:'var(--text3)'}},'upcoming')
              )
            )
          )
        ),

        // Right: target grid for active month
        div({style:{flex:1,display:'flex',flexDirection:'column',overflow:'hidden'}},

          // Month toolbar
          div({style:{display:'flex',alignItems:'center',gap:8,padding:'10px 16px',
            borderBottom:'.5px solid var(--bdr)',flexShrink:0,
            background:isLocked?'rgba(239,68,68,.04)':'var(--surf2)'}},
            div(null,
              div({style:{fontSize:'12px',fontWeight:700,color:'var(--text)',
                display:'flex',alignItems:'center',gap:6}},
                (monthList.find(m=>m.ym===activeMonth)||{}).label||activeMonth,
                isLocked&&span({style:{fontSize:'10px'}},'🔒 LOCKED')
              ),
              div({style:{fontSize:'9px',color:'var(--text3)',marginTop:1}},
                coverageCount+'/'+locs.length+' stores configured'+
                (filteredLocs.length!==locs.length?' · showing '+filteredLocs.length:'')+' · '+
                (isLocked?'Locked — targets cannot be edited':'Click any target to edit inline')+
                // Card req-1797474900006: say which tier the live grades actually use today.
                ((()=>{const b=(Object.values(mergedTargets||{}).find(t=>t&&t._targetBasis)||{})._targetBasis;return b?' · Grading now uses: '+targetBasisLabel(b):'';})()))
            ),
            div({style:{marginLeft:'auto',display:'flex',gap:6}},
              // Copy from month selector
              div({style:{display:'flex',alignItems:'center',gap:4}},
                span({style:{fontSize:'9px',color:'var(--text3)'}},'Copy from:'),
                h('select',{
                  onChange:e=>handleCopyMonth(e.target.value),
                  value:'',
                  style:{fontSize:'9px',background:'var(--surf)',border:'.5px solid var(--bdr)',
                    borderRadius:'var(--r)',color:'var(--text)',padding:'3px 6px',cursor:'pointer'}},
                  h('option',{value:''},'— Select month —'),
                  monthList.filter(m=>m.ym!==activeMonth&&m.hasData).map(m=>
                    h('option',{key:m.ym,value:m.ym},m.label)
                  )
                )
              ),
              btn({className:'btn btn-sm',onClick:handleLock},
                isLocked?'🔓 Unlock':'🔒 Lock'),
              // Apply this month's targets to App
              btn({className:'btn btn-sm btn-a',
                onClick:()=>{
                  // Merge this month's targets into userTargets (flat format for backward compat)
                  const monthData = activeMonthData;
                  const next = {};
                  locs.forEach(loc=>{
                    const mt = monthData[loc]||{};
                    if(Object.keys(mt).length>0) next[loc]=mt;
                  });
                  onUpdate(next);
                  showMsg('Applied to forecasts ✓');
                }
              },'✓ Apply to Forecasts')
            )
          ),

          // Location filter row (dispatch 2026-12-06) — narrows which stores' rows render
          // below; bulk actions above (Export/Apply/coverage count) stay district-wide.
          div({style:{padding:'8px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
            background:'var(--surf2)'}},
            h(LocationSelector, {
              stores: locs.map(l=>({loc:l})), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
              mode: 'progressive', collapsed: true, value: targetLocSel, onChange: setTargetLocSel,
            })
          ),

          // Category selector
          div({style:{display:'flex',gap:0,borderBottom:'.5px solid var(--bdr)',
            flexShrink:0,overflowX:'auto',flexWrap:'nowrap'}},
            TARGET_FIELDS_CATS.map(cat=>btn({key:cat.cat,
              onClick:()=>setActiveCat(cat.cat),
              style:{padding:'5px 10px',fontSize:'8px',fontWeight:600,border:'none',
                borderBottom:activeCat===cat.cat?'2px solid var(--amber)':'2px solid transparent',
                background:'transparent',color:activeCat===cat.cat?'var(--amber)':'var(--text3)',
                cursor:'pointer',flexShrink:0,whiteSpace:'nowrap'}},
              cat.cat+' ('+cat.fields.length+')')
            )
          ),
          // Target grid — stores as rows, selected category fields as columns
          div({style:{flex:1,overflowY:'auto'}},
            div({style:{overflowX:'auto'}},
              h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'10px',minWidth:700}},
                h('thead',null,
                  h('tr',null,
                    h('th',{style:{padding:'6px 10px',textAlign:'left',fontWeight:700,
                      fontSize:'8px',letterSpacing:'.4px',textTransform:'uppercase',
                      color:'var(--text3)',background:'var(--surf3)',
                      borderBottom:'.5px solid var(--bdr)',position:'sticky',top:0,zIndex:2,
                      minWidth:140}},'Store'),
                    ...TARGET_FIELDS.map(f=>
                      h('th',{key:f.k,style:{padding:'6px 8px',textAlign:'center',fontWeight:600,
                        fontSize:'8px',color:'var(--text2)',background:'var(--surf3)',
                        borderBottom:'.5px solid var(--bdr)',borderLeft:'.5px solid var(--bdr)',
                        position:'sticky',top:0,zIndex:2,minWidth:90}},
                        f.l+(f.unit?' ('+f.unit+')':''))
                    )
                  )
                ),
                h('tbody',null,
                  filteredLocs.map((loc,ri)=>{
                    const isEditing = editLoc===loc;
                    const hasOverride = !!(activeMonthData[loc]&&
                      Object.keys(activeMonthData[loc]).some(k=>k!=='_locked'));
                    return h('tr',{key:loc,
                      style:{borderBottom:'.5px solid var(--bdr)',
                        background:isEditing?'rgba(255,188,13,.04)':
                          hasOverride?'rgba(16,185,129,.02)':'transparent'}},
                      h('td',{style:{padding:'5px 10px',whiteSpace:'nowrap',
                        position:'sticky',left:0,background:isEditing?'rgba(255,188,13,.04)':
                          hasOverride?'rgba(16,185,129,.04)':'var(--surf)',zIndex:1}},
                        div({style:{display:'flex',alignItems:'center',gap:6}},
                          div({style:{width:4,height:4,borderRadius:'50%',flexShrink:0,
                            background:hasOverride?'#10b981':'var(--text3)'}}),
                          div(null,
                            div({style:{fontWeight:600,fontSize:'10px',color:'var(--text)'}},sName(loc)),
                            div({style:{fontSize:'8px',color:'var(--text3)'}},'#'+loc)
                          ),
                          hasOverride&&span({style:{fontSize:'7px',fontWeight:700,padding:'1px 3px',
                            borderRadius:2,background:'rgba(16,185,129,.15)',color:'#10b981'}},'SET')
                        )
                      ),
                      ...TARGET_FIELDS.map(f=>{
                        const val = getFieldVal(loc, f);
                        const isMonthOverride = !!(activeMonthData[loc]&&activeMonthData[loc][f.k]!=null);
                        return h('td',{key:f.k,style:{padding:'3px 6px',textAlign:'center',
                          borderLeft:'.5px solid var(--bdr)'}},
                          h('input',{
                            type:'number',min:f.min,max:f.max,step:f.step||1,
                            value:val,
                            disabled:isLocked,
                            onChange:e=>saveField(loc,f,e.target.value),
                            title:(isMonthOverride?'✓ Monthly override set':'Using '+
                              (mergedTargets[loc]&&mergedTargets[loc][f.k]!=null?'merged':'default')+' value'),
                            style:{width:'100%',textAlign:'center',fontFamily:'var(--mono)',
                              fontSize:'10px',fontWeight:isMonthOverride?700:400,
                              background:isMonthOverride?'rgba(16,185,129,.08)':'transparent',
                              color:isMonthOverride?'#10b981':'var(--text2)',
                              border:'.5px solid '+(isMonthOverride?'rgba(16,185,129,.2)':'var(--bdr)'),
                              borderRadius:'var(--r)',padding:'3px 4px',
                              cursor:isLocked?'not-allowed':'text',
                              outline:'none'}
                          })
                        );
                      })
                    );
                  })
                )
              )
            )
          )
        )
      )
    )
  );
}


// EVENT CALENDAR
// viewToggle (dispatch #191, 2026-08-28) — optional ReactNode, the List/Calendar mode switcher
// rendered by the merged EventsAndTagsPanel wrapper (App.js) so this panel and its sibling
// CalendarManagerPanel (features/calendar.js) can be swapped without either owning the other's
// state. Undefined/falsy when EventCalendar is rendered standalone (unchanged for existing
// callers, e.g. dispatch-122-events-calendar.test.js) — nothing renders in that case.
function EventCalendar({userEvents, onUpdate, onClose, stores, viewToggle}) {
  const [editKey, setEditKey] = useState(null);
  const [editType, setEditType] = useState('other');
  const [editNote, setEditNote] = useState('');
  const [editLoc, setEditLoc] = useState('');
  const [editDate, setEditDate] = useState(fmtDI(new Date()));
  // Date-range creation (mass-review notes 70, 2026-10-13, owner-requested) — null means
  // "single day" (every existing behavior: edit one day, add one day, unchanged). Only
  // offered for a brand-new event (editKey==='new'); editing an existing day via startEdit()
  // still edits just that one day, even if it's part of a multi-day range someone else
  // created — matching how the list already treats a multi-day event as N separate per-day
  // entries sharing a rangeId, not one editable object. Reuses the exact same rangeId/
  // rangeDayNum/rangeTotalDays/"(Day N of M)" label convention events-import.js's
  // orgEventsToDayMap() already established for org-sourced multi-day spans, so a manually-
  // created range is structurally identical to an imported one to every downstream consumer
  // (dupe detection's normLabel() already strips the "(Day N of M)" suffix).
  const [editEndDate, setEditEndDate] = useState(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  // Dispatch #122: "which holiday" sub-filter, only meaningful when typeFilter==='holiday' —
  // auto-tagging (below) pools every holiday into one `type:'holiday'` bucket, so this narrows
  // by the distinct holiday name carried in each tagged event's `note` field instead. Reset
  // whenever the top-level type changes so a stale holiday selection can't silently narrow a
  // later, unrelated type filter.
  const [holidayFilter, setHolidayFilter] = useState('all');
  useEffect(()=>{ setHolidayFilter('all'); },[typeFilter]);
  const [locFilter, setLocFilter] = useState('all');
  const [sortBy, setSortBy] = useState('date-desc');
  const [dupesOnly, setDupesOnly] = useState(false);

  const allEvents = useMemo(()=>{
    const ev=[];
    for(const [loc,dkMap] of Object.entries(userEvents)){
      for(const [dk,info] of Object.entries(dkMap)){
        // issue #142: org_events legitimately allows >1 event per (loc,date) — a school closure
        // AND a sports game on the same day is real data (measured 261 such pairs, all 27 stores).
        // orgEventsToDayMap now combines those into one entry (info.combinedEvents) instead of the
        // old silent overwrite that just dropped whichever one lost the race. Expand back out here
        // so each event is still its own visible, searchable row — combining at the data layer only
        // to survive the map's one-slot-per-day shape, not to hide anything from this list.
        if(info.combinedEvents&&info.combinedEvents.length>1){
          info.combinedEvents.forEach((sub,i)=>ev.push({loc,dk,date:new Date(dk+'T12:00:00'),...info,...sub,combinedIdx:i,combinedOf:info.combinedEvents.length}));
        } else {
          ev.push({loc,dk,date:new Date(dk+'T12:00:00'),...info});
        }
      }
    }
    return ev.sort((a,b)=>b.date-a.date);
  },[userEvents]);

  // "Duplicate" = the cloud's own definition (same loc + same date + same label, matching
  // org_events' unique(loc,date_start,label) constraint) — not the local map's old implicit
  // same-loc+same-date rule (issue #142). Normalized so a multi-day range's " (Day N of M)"
  // suffix (events-import.js) doesn't hide a genuine same-day repeat. Measured against live
  // org_events on 2026-08-10: zero real duplicates today (the sync-gap this was suspected to
  // cause has not actually produced any) — this stays cheap and answerable rather than growing
  // merge machinery nothing currently needs.
  const normLabel = s => String(s||'').replace(/\s*\(Day \d+ of \d+\)\s*$/i,'').trim().toLowerCase();
  const dupeKeys = useMemo(()=>{
    const counts = {};
    for(const e of allEvents){
      const k = e.loc+'|'+e.dk+'|'+normLabel(e.label);
      counts[k]=(counts[k]||0)+1;
    }
    return new Set(Object.entries(counts).filter(([,n])=>n>1).map(([k])=>k));
  },[allEvents]);

  const typeOptions = useMemo(()=>[...new Set(allEvents.map(e=>e.type||'other'))].sort(),[allEvents]);

  // Dispatch #122: distinct holiday names present among 'holiday'-typed events, keyed off
  // `note` — historically written from buildHolidays()'s stable per-holiday `label` straight
  // into `note` (note:hol.label) by this panel's own "🗓 Auto-Tag Holidays" button (retired,
  // see below) and by other writers (calendar.js, analytics.js's anomaly scanner) that still
  // use the same convention, so this is the same name every "New Year Day"/"Independence
  // Day"/etc event carries across every year and store it was tagged on.
  const holidayCounts = useMemo(()=>{
    const c={};
    for(const e of allEvents){
      if((e.type||'other')!=='holiday') continue;
      const name=e.note||'(Unnamed Holiday)';
      c[name]=(c[name]||0)+1;
    }
    return c;
  },[allEvents]);
  const holidayOptions = useMemo(()=>Object.keys(holidayCounts).sort(),[holidayCounts]);

  // Locations ordered by tag count, highest first, each showing its count — a store with an
  // implausible number of tagged days (450 on one store broke Dialed-In calibration district-wide,
  // v4.910) should be the first thing visible here, not buried in an alphabetical list.
  const locCounts = useMemo(()=>{
    const c={};
    for(const e of allEvents) c[e.loc]=(c[e.loc]||0)+1;
    return Object.entries(c).sort((a,b)=>b[1]-a[1]);
  },[allEvents]);
  const HEAVY_TAGS = 300;

  const filtered = useMemo(()=>{
    let evs=allEvents;
    if(dupesOnly) evs=evs.filter(e=>dupeKeys.has(e.loc+'|'+e.dk+'|'+normLabel(e.label)));
    if(typeFilter!=='all') evs=evs.filter(e=>(e.type||'other')===typeFilter);
    if(typeFilter==='holiday'&&holidayFilter!=='all')
      evs=evs.filter(e=>(e.note||'(Unnamed Holiday)')===holidayFilter);
    if(locFilter!=='all') evs=evs.filter(e=>String(e.loc)===String(locFilter));
    if(search.trim()){
      const s=search.toLowerCase();
      evs=evs.filter(e=>
        (e.note||'').toLowerCase().includes(s)||
        (e.label||'').toLowerCase().includes(s)||
        (STORE_NAMES[e.loc]||e.loc).toLowerCase().includes(s)||
        e.dk.includes(s)
      );
    }
    evs=[...evs];
    if(sortBy==='date-asc') evs.sort((a,b)=>a.date-b.date);
    else if(sortBy==='loc') evs.sort((a,b)=>(STORE_NAMES[a.loc]||a.loc).localeCompare(STORE_NAMES[b.loc]||b.loc));
    else if(sortBy==='type') evs.sort((a,b)=>(a.type||'other').localeCompare(b.type||'other'));
    else evs.sort((a,b)=>b.date-a.date);
    return evs;
  },[allEvents,typeFilter,holidayFilter,locFilter,search,sortBy,dupesOnly,dupeKeys]);

  // Phase 0 of memory/project-events-calendar-redesign-2026-09-04.md: this ledger used to render
  // one row per (store x day) with zero grouping, so a districtwide event became N visually-
  // identical consecutive rows -- the owner's "wall of repetitive events". calendar.js's
  // monthAgenda already solved this for the month-grid view (byLabel grouping + "(N stores)");
  // this ports the identical grouping key -- (dk, normalized label, type) -- into the flat ledger,
  // sorted-by list here instead of by-day. Grouping happens AFTER filter/sort so `filtered`'s
  // ordering (date/loc/type) still drives which group is "first" and where it sorts.
  const groupKeyOf = e => e.dk+'|'+normLabel(e.label)+'|'+(e.type||'other');
  const groupEvents = (evs) => {
    const byKey = new Map();
    for(const e of evs){
      const k = groupKeyOf(e);
      if(!byKey.has(k)) byKey.set(k, {...e, locs:[e.loc], items:[e]});
      else { const g=byKey.get(k); g.locs.push(e.loc); g.items.push(e); }
    }
    return Array.from(byKey.values());
  };
  const allEventsGrouped = useMemo(()=>groupEvents(allEvents),[allEvents]);
  const groupedFiltered = useMemo(()=>groupEvents(filtered),[filtered]);
  const [expandedGroups, setExpandedGroups] = useState({});

  const save=()=>{
    const next=JSON.parse(JSON.stringify(userEvents));
    // Date range (mass-review notes 70) — only live for a brand-new event with a real end
    // date past the start; editing an existing single day (startEdit) never sets editEndDate,
    // so that path is byte-for-byte the single-day behavior this always had.
    const days=[];
    if(editEndDate && editEndDate>editDate){
      let d=new Date(editDate+'T12:00:00'); const last=new Date(editEndDate+'T12:00:00');
      for(let guard=0; d<=last && guard<92; guard++){ days.push(dKey(d)); d=addDR(d,1); }
    } else {
      days.push(editDate);
    }
    const multi=days.length>1;
    const baseLabel=EVENT_TYPES[editType]?.label||'Other';
    // issue #142: mf_events is structurally one entry per (loc,date) — a write to an occupied slot
    // used to silently overwrite whatever was there, no warning. Warn before clobbering a DIFFERENT
    // event than the one actually being edited; editing the same slot in place (this modal was
    // opened via startEdit on it) still saves silently — that's just editing, not an overwrite.
    // For a range, one confirm covers every day that would be overwritten, named individually so
    // nobody blind-replaces a week of unrelated tags with a single click.
    const targetKey = editLoc+'_'+editDate;
    const collisions = days.filter(dk => next[editLoc] && next[editLoc][dk] && (dk!==editDate || editKey!==targetKey));
    if(collisions.length){
      const names = collisions.map(dk => dk+' ("'+(next[editLoc][dk].label||next[editLoc][dk].note||'an event')+'")');
      const ok=window.confirm(
        (STORE_NAMES[editLoc]||editLoc)+' already has '+(collisions.length>1?collisions.length+' days':'a day')+' tagged in this range:\n'+
        names.join('\n')+'\n\nSaving will replace '+(collisions.length>1?'them':'it')+' with "'+baseLabel+'". Continue?'
      );
      if(!ok) return;
    }
    if(!next[editLoc])next[editLoc]={};
    const rangeId = multi ? `manual_${editLoc}_${editDate}_${editEndDate}_${Date.now()}` : null;
    days.forEach((dk,i)=>{
      next[editLoc][dk]={
        type:editType, note:editNote, icon:EVENT_TYPES[editType]?.icon||'📌',
        label: multi ? `${baseLabel} (Day ${i+1} of ${days.length})` : baseLabel,
        ...(multi ? { rangeId, rangeDayNum:i+1, rangeTotalDays:days.length } : {}),
      };
    });
    onUpdate(next);setEditKey(null);setEditEndDate(null);
  };
  const remove=(loc,dk)=>{
    const next=JSON.parse(JSON.stringify(userEvents));
    if(next[loc]){delete next[loc][dk];if(!Object.keys(next[loc]).length)delete next[loc];}
    onUpdate(next);
  };
  const startEdit=(ev)=>{setEditKey(ev.loc+'_'+ev.dk);setEditLoc(ev.loc);setEditDate(ev.dk);setEditType(ev.type||'other');setEditNote(ev.note||'');setEditEndDate(null);};

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.65)',zIndex:300,display:'flex',flexDirection:'column',alignItems:'center',padding:20,overflowY:'auto'}},
    div({style:{background:'var(--surf)',borderRadius:'var(--rl)',border:'.5px solid var(--bdr2)',width:'100%',maxWidth:900,display:'flex',flexDirection:'column',maxHeight:'92vh',overflow:'auto',overflow:'hidden'}},
      div({style:{padding:'14px 18px',borderBottom:'.5px solid var(--bdr)',display:'flex',alignItems:'center',gap:10}},
        div(null,div({style:{fontSize:'15px',fontWeight:700}},'📅 Event Calendar'),div({style:{fontSize:'11px',color:'var(--text2)',marginTop:2}},
          allEventsGrouped.length+' event'+(allEventsGrouped.length===1?'':'s')+
          (allEvents.length!==allEventsGrouped.length?' ('+allEvents.length+' store-tags)':'')+
          (groupedFiltered.length!==allEventsGrouped.length?' · '+groupedFiltered.length+' shown':''))),
        btn({className:'btn btn-sm btn-a',onClick:()=>{setEditKey('new');setEditLoc(stores[0]?.loc||'');setEditDate(fmtDI(new Date()));setEditType('other');setEditNote('');setEditEndDate(null);}},'+Add Event'),
        // Phase 0 of memory/project-events-calendar-redesign-2026-09-04.md: the "🗓 Auto-Tag
        // Holidays" button used to live here — one click wrote ~1,539 org_events rows (19
        // holidays x 27 stores x 3 years) purely to materialize a fact isHoliday()/buildHolidays()
        // (src/utils/holidays.js) already answers on demand at forecast/display time (#197 Slice 1
        // established the same principle and stopped the automatic-on-load version of this write;
        // this was the one remaining owner-clicked path). Retired, not replaced — there is nothing
        // for a user to click to get the same information, because there was never anything to
        // compute that isHoliday() doesn't already provide.
        // Dispatch #122: reuse the repo's existing print pattern (ExportDropdown's "HTML
        // Report / Print" — same component RankingView etc. already use) instead of a native
        // Ctrl+P, since this panel's results live inside a scrolled overflow:auto container
        // capped by the modal's own maxHeight — native print of that would only capture what's
        // currently scrolled into view. ExportDropdown builds its printable HTML from the raw
        // `rows` array (not the DOM), so it always contains the FULL current `filtered` set —
        // both the type filter and, when applicable, the holiday sub-filter — never just what's
        // visible in the scroll viewport. CSV/JSON come along for free from the same component.
        h(ExportDropdown,{
          title:'Events & Tags'+
            (typeFilter!=='all'?' — '+(EVENT_TYPES[typeFilter]?.label||typeFilter):'')+
            (typeFilter==='holiday'&&holidayFilter!=='all'?' — '+holidayFilter:''),
          filename:'events-tags_'+new Date().toISOString().slice(0,10),
          rows:filtered.map(ev=>({
            // Weekday via toLocaleDateString (same as the on-screen row below), not a raw
            // getDay call — src/__tests__/ratchet-week-day-arithmetic.test.js ratchets bare
            // getDay call sites in src/views/+src/features/ to a fixed ceiling.
            Date: ev.date.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric'}),
            Store: STORE_NAMES[ev.loc]||ev.loc,
            Type: (EVENT_TYPES[ev.type]||EVENT_TYPES.other).label,
            Event: ev.label||(EVENT_TYPES[ev.type]||EVENT_TYPES.other).label,
            Note: ev.note||'',
          })),
        }),
        viewToggle,
        btn({onClick:onClose,style:{marginLeft:viewToggle?0:'auto',background:'none',border:'none',color:'var(--text2)',fontSize:20,cursor:'pointer'}},'✕')
      ),
      // #192: was a warning claiming heavy tagging drops LY comparison entirely — true before
      // v4.924, when tag presence alone excluded a candidate day (what broke Tishomingo
      // district-wide on 2026-08-08 with 450 tagged days). Since v4.924 the tag-independent
      // _robustCandidates (forecast.js) excludes a candidate only when its own sales/GC is a
      // statistical outlier vs. its same-DOW peers — tagging no longer affects LY matching, so
      // this is now an informational count, not a warning.
      locCounts.some(([,n])=>n>=HEAVY_TAGS) && div({style:{padding:'5px 18px',
        borderBottom:'.5px solid var(--bdr)',background:'rgba(96,165,250,.06)',fontSize:'8.5px',
        color:'#60a5fa',lineHeight:1.5}},
        'ℹ️ ',
        locCounts.filter(([,n])=>n>=HEAVY_TAGS).map(([l,n])=>(STORE_NAMES[l]||l)+' ('+n+')').join(', '),
        ' — over a year of tagged days. Tagging does not affect last-year comparison, with one ',
        'exception: store problem days (utilities, power, outage, own store closed, winter storm) are skipped when ',
        'other comparable days exist. Any other day is skipped only if its own sales are far out of line.'),
      div({style:{padding:'8px 18px',borderBottom:'.5px solid var(--bdr)',display:'flex',gap:8,
        alignItems:'center',flexWrap:'wrap',background:'var(--surf2)'}},
        btn({className:'btn btn-sm',onClick:()=>setDupesOnly(v=>!v),
          style:{fontSize:'10px',fontWeight:dupesOnly?700:400,
            background:dupesOnly?'rgba(244,63,94,.15)':'transparent',
            color:dupesOnly?'var(--crit)':'var(--text2)',
            borderColor:dupesOnly?'rgba(244,63,94,.4)':'var(--bdr)'}},
          '⧉ Possible duplicates ('+dupeKeys.size+')'),
        h(SearchInput, {type:'text',value:search,onChange:e=>setSearch(e.target.value),
          placeholder:'Search location, type, note…',
          style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'10px',padding:'4px 8px',minWidth:180,outline:'none'}}),
        sel({value:typeFilter,onChange:e=>setTypeFilter(e.target.value),
          style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'10px',padding:'4px 6px'}},
          opt({value:'all'},'All Types ('+allEvents.length+')'),
          typeOptions.map(t=>opt({key:t,value:t},
            (EVENT_TYPES[t]?.icon||'')+' '+(EVENT_TYPES[t]?.label||t)+' ('+allEvents.filter(e=>(e.type||'other')===t).length+')'))
        ),
        // Dispatch #122: which-holiday sub-filter — only shown for the Holiday type, since
        // that's the only type where a single filter pools many distinct, differently-named
        // days together (New Year's, Independence Day, Thanksgiving, …).
        typeFilter==='holiday'&&holidayOptions.length>0&&sel({value:holidayFilter,onChange:e=>setHolidayFilter(e.target.value),
          style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'10px',padding:'4px 6px'}},
          opt({value:'all'},'All Holidays ('+Object.values(holidayCounts).reduce((a,n)=>a+n,0)+')'),
          holidayOptions.map(name=>opt({key:name,value:name},name+' ('+holidayCounts[name]+')'))
        ),
        sel({value:locFilter,onChange:e=>setLocFilter(e.target.value),
          style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'10px',padding:'4px 6px'}},
          opt({value:'all'},'All Locations ('+locCounts.length+')'),
          locCounts.map(([l,n])=>opt({key:l,value:l},
            (n>=HEAVY_TAGS?'⚠ ':'')+(STORE_NAMES[l]||l)+' — '+n+' tagged'))
        ),
        sel({value:sortBy,onChange:e=>setSortBy(e.target.value),
          style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'10px',padding:'4px 6px'}},
          opt({value:'date-desc'},'Newest first'),
          opt({value:'date-asc'},'Oldest first'),
          opt({value:'loc'},'By Location'),
          opt({value:'type'},'By Event Type')
        )
      ),
      (editKey!=null)&&div({style:{padding:'10px 18px',borderBottom:'.5px solid var(--bdr)',background:'var(--surf2)'}},
        div({style:{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center',marginBottom:6}},
          inp({type:'date',value:editDate,onChange:e=>setEditDate(e.target.value),style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'11px',padding:'4px 8px'}}),
          // Date-range creation (mass-review notes 70) — only offered when adding a brand-new
          // event; editing an existing day (startEdit) keeps editEndDate null, same single-day
          // UI this always had.
          editKey==='new'&&span({style:{fontSize:'10px',color:'var(--text3)'}},'through'),
          editKey==='new'&&inp({type:'date',value:editEndDate||'',min:editDate,placeholder:'(same day)',onChange:e=>setEditEndDate(e.target.value||null),title:'Optional — tag the same event across a range of days (e.g. a multi-day promotion or closure)',style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'11px',padding:'4px 8px'}}),
          sel({value:editLoc,onChange:e=>setEditLoc(e.target.value),style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'11px',padding:'4px 8px'}},
            stores.map(s=>opt({key:s.loc,value:s.loc},s.name))),
          sel({value:editType,onChange:e=>setEditType(e.target.value),style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'11px',padding:'4px 8px'}},
            Object.entries(EVENT_TYPES).map(([k,v])=>opt({key:k,value:k},v.icon+' '+v.label)))
        ),
        div({style:{display:'flex',gap:6}},
          inp({value:editNote,onChange:e=>setEditNote(e.target.value),placeholder:'Note (optional)…',style:{flex:1,background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'11px',padding:'5px 8px'}}),
          btn({className:'btn btn-a',onClick:save},'Save'),
          btn({className:'btn',onClick:()=>setEditKey(null)},'Cancel')
        )
      ),
      div({style:{overflowY:'auto',flex:1}},
        !groupedFiltered.length&&div({style:{padding:30,textAlign:'center',color:'var(--text3)',fontSize:'13px'}},
          allEvents.length===0?'No events tagged yet. Tag events from the Forecast Table or Anomaly Panel.':'No events match your search/filter.'),
        groupedFiltered.map(g=>{
          const et=EVENT_TYPES[g.type]||EVENT_TYPES.other;
          const key=groupKeyOf(g);
          const isMulti=g.locs.length>1;
          const expanded=!!expandedGroups[key];
          const isDupe = dupesOnly && g.items.some(ev=>dupeKeys.has(ev.loc+'|'+ev.dk+'|'+normLabel(ev.label)));
          const isCombined = g.combinedOf>1;
          return div({key},
            div({style:{display:'flex',alignItems:'center',gap:10,padding:'10px 18px',
              borderBottom:'.5px solid var(--bdr)',background:isDupe?'rgba(244,63,94,.06)':'transparent',
              cursor:isMulti?'pointer':'default'},
              onClick:isMulti?()=>setExpandedGroups(p=>({...p,[key]:!p[key]})):undefined},
              span({style:{fontSize:'18px'}}),g.icon||et.icon,
              div({style:{flex:1}},
                div({style:{fontWeight:600,fontSize:'11px'}},g.label||et.label),
                div({style:{fontSize:'10px',color:'var(--text3)'}},
                  (isMulti?('◍ '+g.locs.length+' stores '+(expanded?'▾':'▸')):(STORE_NAMES[g.loc]||g.loc))+
                  ' · '+new Date(g.dk+'T12:00:00').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})),
                g.note&&div({style:{fontSize:'10px',color:'var(--text2)',marginTop:2}},g.note),
                isCombined&&div({style:{fontSize:'9px',color:'#a5b4fc',marginTop:2}},
                  'Shares this day with '+(g.combinedOf-1)+' other tagged event'+(g.combinedOf-1!==1?'s':'')+' — Edit/✕ act on the whole day')
              ),
              !isMulti&&btn({className:'btn btn-sm',onClick:e=>{e.stopPropagation();startEdit(g.items[0]);}},'✎ Edit'),
              !isMulti&&btn({className:'btn btn-sm btn-red',onClick:e=>{e.stopPropagation();remove(g.items[0].loc,g.items[0].dk);}},'✕')
            ),
            isMulti&&expanded&&g.items.map((ev,j)=>{
              const isDupeItem = dupesOnly && dupeKeys.has(ev.loc+'|'+ev.dk+'|'+normLabel(ev.label));
              return div({key:j,style:{display:'flex',alignItems:'center',gap:10,padding:'6px 18px 6px 46px',
                borderBottom:'.5px solid var(--bdr)',background:isDupeItem?'rgba(244,63,94,.06)':'var(--surf2)',fontSize:'10px'}},
                div({style:{flex:1,color:'var(--text2)'}},STORE_NAMES[ev.loc]||ev.loc),
                btn({className:'btn btn-sm',onClick:()=>startEdit(ev)},'✎ Edit'),
                btn({className:'btn btn-sm btn-red',onClick:()=>remove(ev.loc,ev.dk)},'✕')
              );
            })
          );
        })
      )
    )
  );
}

function OpsBarChart({perf, tgt}) {
  const ref = useRef(null);
  useChart(ref, canvas => {
    const metrics=[
      {l:'OEPE', actual:perf.oepe>0?perf.oepe:null, target:tgt.tOepe, inv:true, unit:'s'},
      {l:'TPPH', actual:perf.tpph>0?perf.tpph:null, target:tgt.tTpph, inv:false,unit:''},
      {l:'KVS t',actual:perf.kvst>0?perf.kvst:null, target:tgt.tKvst, inv:true, unit:'s'},
      {l:'Park%',actual:perf.park>0?perf.park*100:null,target:tgt.tPark?tgt.tPark*100:null,inv:true,unit:'%'},
      {l:'Labor%',actual:perf.laborPct>0?perf.laborPct*100:null,target:resolveLaborTarget(tgt)?resolveLaborTarget(tgt)*100:null,inv:null,unit:'%'},
    ].filter(m=>m.actual!==null&&m.target);
    const labels=metrics.map(m=>m.l);
    const actuals=metrics.map(m=>+m.actual.toFixed(2));
    const targets=metrics.map(m=>+m.target.toFixed(2));
    const colors=metrics.map(m=>{
      if(m.inv===null)return Math.abs(m.actual-m.target)<=1.5?'rgba(74,222,128,.7)':'rgba(244,63,94,.7)';
      return m.inv?(m.actual<=m.target?'rgba(74,222,128,.7)':'rgba(244,63,94,.7)'):
                   (m.actual>=m.target?'rgba(74,222,128,.7)':'rgba(244,63,94,.7)');
    });
    return new Chart(canvas,{type:'bar',data:{labels,datasets:[
      {label:'Actual',data:actuals,backgroundColor:colors,borderColor:colors.map(c=>c.replace('.7)','.9)')),borderWidth:1},
      {label:'Target',data:targets,backgroundColor:'transparent',borderColor:'rgba(245,158,11,.7)',borderWidth:1.5,type:'line',pointStyle:'dash',pointRadius:5,order:0},
    ]},options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},
      plugins:{legend:LEG,tooltip:{...TT}},scales:{x:{...AX},y:{...AX}}}});
  },[perf,tgt]);
  return div({style:{height:190}},h('canvas',{ref}));
}


function CompareRadarChart({selStores, COLS, METRICS}) {
  const ref = useRef(null);
  useChart(ref, canvas => {
    if(!selStores||selStores.length<2) return null;
    const labels = METRICS.slice(0,9).map(m=>m.label);
    const toScore=(m,v,all)=>{
      if(!v||v<=0)return 50;
      const nz=all.filter(x=>x>0);if(!nz.length)return 50;
      const mn=Math.min(...nz),mx=Math.max(...nz),rng=mx-mn;
      if(rng===0)return 75;
      return m.higherBetter===false?Math.round((1-(v-mn)/rng)*100):Math.round(((v-mn)/rng)*100);
    };
    return new Chart(canvas,{type:'radar',data:{labels,datasets:selStores.map((s,i)=>({
      label:s.name,
      data:METRICS.slice(0,9).map(m=>{const all=selStores.map(s2=>m.fn(s2));return toScore(m,m.fn(s),all);}),
      borderColor:COLS[i],backgroundColor:COLS[i]+'22',borderWidth:2,pointRadius:3,pointBackgroundColor:COLS[i],
    }))},options:{responsive:true,maintainAspectRatio:false,
      plugins:{legend:LEG,tooltip:{...TT,callbacks:{label:c=>c.dataset.label+': '+c.raw+'/100'}}},
      scales:{r:{backgroundColor:'transparent',angleLines:{color:'rgba(255,255,255,.05)'},
        grid:{color:'rgba(255,255,255,.07)'},pointLabels:{color:'#94a3b8',font:{size:9}},
        ticks:{display:false},suggestedMin:0,suggestedMax:100}}}});
  },[selStores]);
  return div({style:{height:340,padding:16}},h('canvas',{ref}));
}

// `metric` (default 'sales') and `range` (default last 42 days, the old hardcoded cut, kept as
// the fallback for any caller that doesn't pass one) -- Store Compare's Trend tab (dispatch
// 2026-12-13 rebuild) passes its own active metric-picker selection + DateRangeControl value
// instead of relying on this component's old sales-only/42-day-only defaults; every other
// caller is unaffected since both params are optional and this is the only consumer today.
function CompareLineChart({selStores, COLS, ds, metric='sales', range}) {
  const ref = useRef(null);
  useChart(ref, canvas => {
    if(!ds||!ds.loaded||!selStores.length) return null;
    const r=range||{s:new Date(Date.now()-42*86400000),e:new Date()};
    const isDollar=metric==='sales';
    // Auto-first (data-integrity sweep signature #2) — was ds.laborRows only, manual-only.
    const seriesByLoc=Object.fromEntries(selStores.map(s=>[s.loc,_msSeries(ds,s.loc,r,metric)]));
    const allDates=[...new Set(Object.values(seriesByLoc).flatMap(s=>Object.keys(s)))].sort();
    const labels=allDates.map(dk=>{const d=new Date(dk+'T12:00:00');return DOW_BASE[d.getDay()].slice(0,2)+' '+d.toLocaleDateString('en-US',{month:'numeric',day:'numeric'});});
    return new Chart(canvas,{type:'line',data:{labels,datasets:selStores.map((s,i)=>{
      const data=allDates.map(dk=>{const v=seriesByLoc[s.loc][dk];return v>0?(isDollar?Math.round(v):+v.toFixed(2)):null;});
      return{label:s.name,data,borderColor:COLS[i],backgroundColor:'transparent',borderWidth:2,pointRadius:2,tension:.3,spanGaps:false};
    })},options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},
      plugins:{legend:LEG,tooltip:{...TT,callbacks:{label:c=>isDollar?`${c.dataset.label}: $${(c.raw||0).toLocaleString()}`:`${c.dataset.label}: ${c.raw??'—'}`}}},
      scales:{x:{...AX},y:{...AX,ticks:{...AX.ticks,callback:v=>isDollar?'$'+Math.round(v/1000)+'K':v}}}}});
  },[selStores,ds,metric,range&&range.s,range&&range.e]);
  return div({style:{height:300,padding:16}},h('canvas',{ref}));
}

export {
  fetchForecastWeather,
  getMonthTargets, getTargetsForDate, setMonthTargets,
  copyMonthTargets, toggleMonthLock, exportTargetsV2, getTargetMonths,
  PEAK_SLICES, normSlice, analyzePeaks, autoFirstPeaks,
  mdToNodes,
  useChart, TT, AX, LEG, SalesChart, lifeLenzSeries, OpsRadar, TrendChart,
  computeBacktestStats, lifeLenzBacktestRows,
  wxIcon, ForecastRow, ForecastTable,
  Brief, OpsScorecard, CtrlScorecard, AITabInsight, PeaksTab, generatePlan, ActionPlanTab,
  StoreCard, DistrictGrid, DistrictOverviewPanels, OrgView, ExportDropdown, LeaderboardPanel, RankingTab,
  UnifiedTargetsPanel, MonthlyTargetManager, EventCalendar,
  OpsBarChart, CompareRadarChart, CompareLineChart,
};
