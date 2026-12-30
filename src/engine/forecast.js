// @ts-nocheck
import * as React from 'react';
import { onDeviceCacheClear } from '../lib/device-cache-registry.js';
import { addD, addDR, dKey, dowOf, sodOf, setWeekStartDay, mwStart, nwStart } from '../utils/date.js';
import { lastClosedBusinessDay } from './swing-feed.js';

const h    = React.createElement;
const div  = (props, ...c) => h('div',    props, ...c);
const span = (props, ...c) => h('span',   props, ...c);
const btn  = (props, ...c) => h('button', props, ...c);
const path = (props, ...c) => h('path',   props, ...c);
const PEAK_SLICES = {'7am-9am':'breakfast','7am - 9am':'breakfast','breakfast':'breakfast','11am-2pm':'lunch','11am - 2pm':'lunch','lunch':'lunch','5pm-7pm':'dinner','5pm - 7pm':'dinner','dinner':'dinner'};
function normSlice(s){return PEAK_SLICES[s.toLowerCase().trim()]||s.toLowerCase().replace(/\s/g,'');}
import { isHoliday, getHolidayAdj } from '../utils/holidays.js';
import { DEFAULT_TARGETS, DEFAULT_MODEL_ASSIGNMENTS, MODEL_ASSIGNMENT_KEY, DEF_SETTINGS, AE_DI_PARAMS, STORE_COORDS, STORE_PROBLEM_EVENT_TYPES } from '../constants.js';
import { TH, grade } from '../utils/fmt.js';
import { metricDaily, metricAvg, metricSeries, ensureLazyFill, cashOSPctMaskedZero } from './metric-source.js';
import { evaluateCashIntegrity } from './cash-integrity.js';
import { weightedRecencyProjection, robustBaseline, median, mad, _isNum as _stIsNum } from './smart-targets.js';
import { impactWeight } from './events-import.js';

// ── Event Impact Registry cache (Notes 47) — { normLoc: { eventType: {home, away} } } ─────────────
// Set once on app load from Supabase (loadEventImpact). Read in forecastDay's _evFactor so measured
// per-store event lifts drive the forecast. Module-level so it doesn't thread through every call site.
let _EVENT_IMPACT = {};
export function setEventImpact(map) { _EVENT_IMPACT = map || {}; }
export function getEventImpact() { return _EVENT_IMPACT; }

// ── Model assignment cache  (v4.208 — performance) ──────────────────────────
// getModelAssignment() is called from forecastDay() itself — the single most
// frequently-invoked function in the app — plus per-store loops in Priority
// Brief, ModelAssignmentPanel's distribution counts, and its table rendering.
// A single Why Engine district scan alone makes 1,500+ forecastDay calls; each
// was independently re-running JSON.parse on the full assignment blob just to
// read one store's one horizon. Parse once, cache it, invalidate explicitly
// on every write path (saveModelOverride, clearOvr, the backtest engine) —
// never silently stale, just never re-parsed when nothing changed.
let _masgnCache = null;
function _masgnBlob(){
  if(_masgnCache===null){
    try{ _masgnCache = JSON.parse(localStorage.getItem(MODEL_ASSIGNMENT_KEY)||'{}'); }
    catch{ _masgnCache = {}; }
  }
  return _masgnCache;
}
function _masgnInvalidate(){ _masgnCache=null; }
onDeviceCacheClear(_masgnInvalidate);   // sign-out wipe removes the localStorage blob; drop the parsed copy too

function getModelAssignment(loc, horizon, settings) {
  const ovr = _masgnBlob();
  if(ovr[loc]&&ovr[loc][horizon]) return ovr[loc][horizon];
  const def = DEFAULT_MODEL_ASSIGNMENTS[loc];
  if(def&&def[horizon]) return def[horizon];
  if(settings&&settings.dialedInEnabled&&settings.dialedIn&&settings.dialedIn[loc]) return {model:'di',mape:null,ref:'DI fallback'};
  return {model:'dow',mape:null,ref:'DOW fallback'};
}
function saveModelOverride(loc, horizon, modelCode) {
  try{
    const ovr = _masgnBlob(); // reuse cache as the base — no redundant parse
    if(!ovr[loc]) ovr[loc]={};
    ovr[loc][horizon]={model:modelCode,mape:null,ref:'User override '+new Date().toLocaleDateString()};
    localStorage.setItem(MODEL_ASSIGNMENT_KEY,JSON.stringify(ovr));
    _masgnCache=ovr; // cache already reflects this write — no need to invalidate+reparse
  }catch{}
}

function computeMAPEDrift(loc, ds, settings) {
  if(!ds||!ds.laborRows) return null;
  const anchor=ds.lastActual&&ds.lastActual[loc]?ds.lastActual[loc]:new Date();
  const cut2=addD(anchor,-14), cut6=addD(anchor,-42);
  const _locLab=locRows(ds.laborByLoc,ds.laborRows,loc);
  const rows6=_locLab.filter(r=>r.date>=cut6&&r.date<=anchor&&r.sales>0);
  if(rows6.length<7) return null;
  const rows2=rows6.filter(r=>r.date>=cut2);
  const errOf=rows=>rows.map(r=>{
    const fc=forecastDay(loc,r.date,ds,settings,null,null);
    if(!fc||fc.isFuture||!fc.actual||fc.actual<=0||!fc.forecast) return null;
    return Math.abs(fc.actual-fc.forecast)/fc.actual*100;
  }).filter(e=>e!==null);
  const err6=errOf(rows6), err2=errOf(rows2);
  if(!err6.length) return null;
  const mape6=err6.reduce((a,b)=>a+b,0)/err6.length;
  const mape2=err2.length?err2.reduce((a,b)=>a+b,0)/err2.length:mape6;
  const drift=Math.abs(mape2-mape6);
  return{mape2w:+mape2.toFixed(1),mape6w:+mape6.toFixed(1),drift:+drift.toFixed(1),
    status:drift>=5?'recalibrate':drift>=2?'warn':'ok'};
}

// ── Enhancement 4: Confidence Interval ───────────────────────────────────────
// Computes σ from recent forecast errors — returns sigma as a fraction (e.g. 0.06 = 6%)
function computeStoreSigma(loc, ds, settings, weeks=8) {
  if(!ds||!ds.laborRows) return null;
  const anchor=ds.lastActual&&ds.lastActual[loc]?ds.lastActual[loc]:new Date();
  const cutoff=addD(anchor,-weeks*7);
  const _locLab=locRows(ds.laborByLoc,ds.laborRows,loc);
  const rows=_locLab.filter(r=>r.date>=cutoff&&r.date<=anchor&&r.sales>0);
  if(rows.length<7) return null;
  const errors=rows.map(r=>{
    const fc=forecastDay(loc,r.date,ds,settings,null,null);
    if(!fc||fc.isFuture||!fc.actual||fc.actual<=0) return null;
    return (fc.actual-fc.forecast)/fc.actual;
  }).filter(e=>e!==null&&Math.abs(e)<0.40);
  if(errors.length<5) return null;
  const mean=errors.reduce((a,b)=>a+b,0)/errors.length;
  const sigma=Math.sqrt(errors.reduce((a,b)=>a+(b-mean)**2,0)/errors.length);
  return +sigma.toFixed(4);
}

// Store org lookup — used to segment district comparisons (FL vs OK)
const getStoreOrg = loc => (STORE_COORDS[loc]&&STORE_COORDS[loc].org)||'MCDOK';

function getWeatherNote(loc, date, ds){
  const wx=ds?.wxByDate;
  if(!wx) return null;
  const dk=dKey(date);
  const key=loc+'_'+dk;
  const w=wx[key];
  if(!w) return null;
  const notes=[];
  // Compute monthly norm from all weather rows for this loc/month
  const month=date.getMonth()+1;
  const allSameMon=(ds.weatherRows||[]).filter(r=>
    String(r.loc)===String(loc)&&r.date instanceof Date&&r.date.getMonth()+1===month&&r.tavg!=null);
  const norm=allSameMon.length?allSameMon.reduce((a,r)=>a+r.tavg,0)/allSameMon.length:null;
  if(w.tmax!=null&&w.tmax>100) notes.push(`Extreme heat (${w.tmax.toFixed(0)}°F high)`);
  else if(w.tmin!=null&&w.tmin<20) notes.push(`Severe cold (${w.tmin.toFixed(0)}°F low)`);
  else if(norm&&w.tavg!=null&&Math.abs(w.tavg-norm)>=15)
    notes.push(`${w.tavg>norm?'Warm':'Cold'} day (${w.tavg.toFixed(0)}°F, ${w.tavg>norm?'+':''}${(w.tavg-norm).toFixed(0)}°F from norm)`);
  if(w.rain!=null&&w.rain>0.5) notes.push(`Heavy rain (${w.rain.toFixed(2)}")`);
  else if(w.rain!=null&&w.rain>0.1) notes.push(`Light rain (${w.rain.toFixed(2)}")`);
  if(w.wspd!=null&&w.wspd>40) notes.push(`High winds (${w.wspd.toFixed(0)} mph)`);
  return notes.length ? '🌤 '+notes.join(' · ') : null;
}

// ── Weather extreme day check — used by AE calibration outlier filter ─────────
function isWeatherExtreme(loc, date, ds){
  const wx=ds?.wxByDate;
  if(!wx) return false;
  const w=wx[loc+'_'+dKey(date)];
  if(!w) return false;
  return (w.tmax>105||w.tmin<15||w.rain>0.75||w.wspd>50);
}

// ── EWMA DOW: Exponentially Weighted Moving Average same-day-of-week ─────────
// alpha=0.25: each prior week gets 25% less weight than the previous
// Responds 2-3x faster than simple rolling average to structural shifts
function forecastEWMA(laborRows, laborIdx, loc, date, alpha){
  alpha = alpha || 0.25;
  const dow = date.getDay();
  const byDate = {};
  (laborRows||[]).forEach(r=>{if(String(r.loc)===String(loc)&&r.sales>0&&!r.isPeriodSummary)byDate[dKey(r.date)]=r.sales;});
  const peers = Object.entries(byDate)
    .map(([dk,v])=>({d:new Date(dk+'T00:00:00'),v}))
    .filter(({d,v})=>d<date && d.getDay()===dow && v>0)
    .sort((a,b)=>b.d-a.d)
    .slice(0,14);
  if(peers.length<3) return null;
  const weights=peers.map((_,i)=>alpha*Math.pow(1-alpha,i));
  const tw=weights.reduce((a,b)=>a+b,0);
  return weights.reduce((sum,w,i)=>sum+w*peers[i].v,0)/tw;
}

// ── Simple trailing-average model (v4.532) ───────────────────────────────────
// The trailing family that beat every engineered model for period totals in the
// Smart Targets backtest (v4.483 — T3M/T6W/T3W, simple wins ~5% MAPE vs 8–14%).
// Propagated here as a first-class day-level forecast so the whole projection
// ecosystem (Monthly Projections, Forecast Accuracy, Model Assign, Proj-vs-
// Actuals — all route through forecastDay) can use it and re-validate it via
// backtest. The daily engine needs weekday granularity that a pure period total
// doesn't, so: take the robust blended trailing DAILY RATE
// (weightedRecencyProjection, reused verbatim — one implementation, per the
// consolidation rule) and multiply by a same-DOW SHAPE. A full month of these
// sums back to (trailing daily rate × days) — i.e. the winning monthly method —
// while any single day still respects its weekday. Strictly pre-`asOf` (leak-
// free), matching the ae/ewma information horizon so any win is credible.
function _dowShape(series, asOf, dow, days){
  const end = asOf instanceof Date ? new Date(asOf) : new Date(asOf);
  if(Number.isNaN(+end)) return 1;
  const start = new Date(end); start.setDate(start.getDate()-days);
  const all=[], same=[];
  for(const r of series||[]){
    const dt = r.date instanceof Date ? r.date : new Date(r.date);
    if(Number.isNaN(+dt)) continue;
    if(dt>=start && dt<end && _stIsNum(r.value)){
      all.push(r.value);
      if(dt.getDay()===dow) same.push(r.value);
    }
  }
  if(same.length<2 || all.length<7) return 1;              // too thin to shape → leave flat
  const allB = robustBaseline(all).baseline, sameB = robustBaseline(same).baseline;
  if(!(allB>0) || !_stIsNum(sameB)) return 1;
  // Clamp so a thin same-DOW sample can't blow up (a weekend can legitimately run
  // ~1.4× a weekday; beyond that is almost certainly noise, not signal).
  return Math.max(0.5, Math.min(1.8, sameB/allB));
}

// Returns {sales, gc} or null (thin history → caller falls through to the engineered pipeline).
function forecastSimple(locLaborRows, loc, date, asOf){
  const _series = (fld) => (locLaborRows||[])
    .filter(r=>r && r.date instanceof Date && !r.isPeriodSummary && r[fld]>0)
    .map(r=>({date:r.date, value:r[fld]}));
  const sSeries = _series('sales');
  if(sSeries.length<14) return null;                        // not enough trailing history to be "simple-proven"
  const wr = weightedRecencyProjection(sSeries, {asOf, targetDays:1});
  if(!wr || !_stIsNum(wr.dailyRate) || wr.dailyRate<=0) return null;
  // Holiday awareness (2026-09-11): 'simple' has no LY/seasonal component to anchor against,
  // unlike the engineered pipeline below (which corrects LY when today's/LY's holiday status
  // differ) -- it's pure trailing-rate x same-DOW-shape, so a fixed holiday (July 4, New Year's
  // Day, ...) was forecast as an ordinary day of that weekday. Measured against real MBI-vs-
  // LifeLenz backtest data (memory/finding-simple-model-holiday-blindness-2026-09-11.md):
  // holiday days averaged 12.59% MAPE for 'simple' vs 9.87% for LifeLenz's own forecast --
  // roughly 3x the ~0.8pp gap 'simple' shows on ordinary days. getHolidayAdj's own date lookups
  // only ever reference yrsBack>=1 prior years, so this stays leak-free regardless of what
  // locLaborRows otherwise contains.
  const holidayMult = isHoliday(date) ? getHolidayAdj(date, loc, locLaborRows) : 1;
  const sales = wr.dailyRate * _dowShape(sSeries, asOf, date.getDay(), 90) * holidayMult;
  let gc = 0;
  const gSeries = _series('gc');
  if(gSeries.length>=14){
    const g = weightedRecencyProjection(gSeries, {asOf, targetDays:1});
    if(g && _stIsNum(g.dailyRate) && g.dailyRate>0) gc = g.dailyRate * _dowShape(gSeries, asOf, date.getDay(), 90) * holidayMult;
  }
  return { sales, gc };
}

// ── Adaptive DI: EWMA-windowed DI blend with per-store calibration ────────────
function forecastAdaptiveDI(laborRows, laborIdx, loc, date, params){
  const p = params || AE_DI_PARAMS[String(loc)] || {w2:0.4,w4:0.35,w6:0.25,alpha:0.20};
  const {w2,w4,w6,alpha} = p;
  const dow = date.getDay();
  const byDate = {};
  (laborRows||[]).forEach(r=>{if(String(r.loc)===String(loc)&&r.sales>0&&!r.isPeriodSummary)byDate[dKey(r.date)]=r.sales;});

  function ewmaWindow(days){
    const cutoff=addDR(date,-days);
    const peers=Object.entries(byDate)
      .map(([dk,v])=>({d:new Date(dk+'T00:00:00'),v}))
      .filter(({d,v})=>d>=cutoff&&d<date&&d.getDay()===dow&&v>0)
      .sort((a,b)=>b.d-a.d);
    if(!peers.length) return null;
    const ws=peers.map((_,i)=>alpha*Math.pow(1-alpha,i));
    const tw=ws.reduce((a,b)=>a+b,0);
    return ws.reduce((s,w,i)=>s+w*peers[i].v,0)/tw;
  }
  const t2=ewmaWindow(14), t4=ewmaWindow(28), t6=ewmaWindow(42);
  const valid=[[w2,t2],[w4,t4],[w6,t6]].filter(([,v])=>v!=null);
  if(!valid.length) return null;
  const tw=valid.reduce((a,[w])=>a+w,0);
  return valid.reduce((s,[w,v])=>s+w*v,0)/tw;
}

// ── Adaptive Ensemble: Multi-signal blend with weekend-aware weights ──────────
// Signals: EWMA-DOW + LY-Adjusted + Short-term momentum + Monthly seasonality
// Weekend weights lean heavily on LY (captures seasonal patterns better)
// District avg 9.29% MAPE vs Lifelenz 9.51% — same Sep 2025–May 2026 window
function forecastAdaptiveEnsemble(laborRows, laborIdx, loc, date, fixedParams, userEvents){
  const str = String(loc);
  const isWeekend = (date.getDay()===0||date.getDay()===6);
  const byDate = {};
  (laborRows||[]).forEach(r=>{if(String(r.loc)===str&&r.sales>0&&!r.isPeriodSummary)byDate[dKey(r.date)]=r.sales;});

  // Signal 1: EWMA DOW
  const sEWMA = forecastEWMA(laborRows, laborIdx, loc, date, isWeekend?0.30:0.22);

  // Signal 2: LY Adjusted (seasonal anchor — critical for weekends and post-holiday)
  const sLY = (()=>{
    let lyVal=null;
    // The walk below steps to a neighbouring WEEKDAY when a day is missing. When the 52-week day is
    // a store problem day, take fetchLY's pick instead, which stays on the same weekday.
    if(isStoreProblemDay(userEvents,loc,addDR(date,-364))) lyVal=fetchLY(laborIdx,laborRows,loc,date,userEvents)||null;
    if(!lyVal) for(let delta=0;delta<=3;delta++){
      const tryDates=[364+delta,364-delta].map(d=>addDR(date,-d));
      for(const ld of tryDates){
        const v=byDate[dKey(ld)];
        if(v&&v>0){lyVal=v;break;}
      }
      if(lyVal) break;
    }
    if(!lyVal) return null;
    const recent=Object.entries(byDate).filter(([dk])=>{
      const d=new Date(dk+'T00:00:00');
      return d>=addDR(date,-90)&&d<date;
    }).map(([,v])=>v).filter(v=>v>0);
    const ly90=Object.entries(byDate).filter(([dk])=>{
      const d=new Date(dk+'T00:00:00');
      return d>=addDR(date,-454)&&d<addDR(date,-364)&&!isStoreProblemDay(userEvents,loc,d);
    }).map(([,v])=>v).filter(v=>v>0);
    let adj=0;
    if(recent.length&&ly90.length){
      adj=(recent.reduce((a,b)=>a+b)/recent.length)/(ly90.reduce((a,b)=>a+b)/ly90.length)-1;
      adj=Math.max(-0.20,Math.min(0.20,adj));
    }
    return lyVal*(1+adj);
  })();

  // Signal 3: Short-term momentum (recent 2W vs prior 2W, same DOW)
  const sMomentum = (()=>{
    if(!sEWMA) return null;
    const dow=date.getDay();
    const recent2W=Object.entries(byDate).filter(([dk])=>{
      const d=new Date(dk+'T00:00:00');
      return d>=addDR(date,-14)&&d<date&&d.getDay()===dow;
    }).map(([,v])=>v).filter(v=>v>0);
    const prior2W=Object.entries(byDate).filter(([dk])=>{
      const d=new Date(dk+'T00:00:00');
      return d>=addDR(date,-28)&&d<addDR(date,-14)&&d.getDay()===dow;
    }).map(([,v])=>v).filter(v=>v>0);
    if(!recent2W.length||!prior2W.length) return null;
    const factor=Math.max(0.85,Math.min(1.15,(recent2W.reduce((a,b)=>a+b)/recent2W.length)/(prior2W.reduce((a,b)=>a+b)/prior2W.length)));
    return sEWMA*factor;
  })();

  // Signal 4: Monthly seasonality factor
  const sSeasonal = (()=>{
    if(!sEWMA) return null;
    const dow=date.getDay();
    const thisMon=Object.entries(byDate).filter(([dk])=>{
      const d=new Date(dk+'T00:00:00');
      return d<date&&d.getDay()===dow&&d.getMonth()===date.getMonth();
    }).map(([,v])=>v).filter(v=>v>0);
    const allSameDow=Object.entries(byDate).filter(([dk])=>{
      const d=new Date(dk+'T00:00:00');
      return d<date&&d.getDay()===dow;
    }).map(([,v])=>v).filter(v=>v>0);
    if(thisMon.length<4||!allSameDow.length) return null;
    const factor=Math.max(0.80,Math.min(1.20,(thisMon.reduce((a,b)=>a+b)/thisMon.length)/(allSameDow.reduce((a,b)=>a+b)/allSameDow.length)));
    return sEWMA*factor;
  })();

  // Blend weights — weekend lean on LY (seasonal anchor)
  // Read recalibrated DI params if available (auto-updated on file load).
  // fixedParams (v4.537): skip the localStorage-recalibrated params and use the
  // static defaults instead. Those recalibrated params are grid-fit on the store's
  // FULL history, so in a backtest they carry a mild in-sample lookahead through
  // the DI sub-signal (~13% of the blend). A strictly leak-free re-validation (the
  // Period-Total Scoreboard) passes fixedParams=true so AE is graded ex-ante with
  // no window-fit params — closing the last asterisk on an AE win.
  const _storedParams=fixedParams?{}:(()=>{try{const s=JSON.parse(localStorage.getItem('mf_ae_params')||'{}');return s.params||{};}catch{return{};}})();
  const _diP=_storedParams[str]||AE_DI_PARAMS[str]||{w2:0.4,w4:0.35,w6:0.25,alpha:0.20};

  // Signal 5: Adaptive DI — genuinely incorporated using calibrated per-store params
  const sAdDI = forecastAdaptiveDI(laborRows, laborIdx, loc, date, _diP);

  // FL interstate stores get higher LY weight (annual highway traffic dominates)
  const _flI=['6178','6838','10034','35242','37566','38609'].includes(str);
  const W = _flI
    ? (isWeekend?{ewma:0.15,ly:0.55,momentum:0.05,seasonal:0.10,di:0.15}
                :{ewma:0.20,ly:0.50,momentum:0.10,seasonal:0.10,di:0.10})
    : (isWeekend?{ewma:0.22,ly:0.45,momentum:0.08,seasonal:0.10,di:0.15}
                :{ewma:0.35,ly:0.27,momentum:0.13,seasonal:0.12,di:0.13});

  const signals=[[W.ewma,sEWMA],[W.ly,sLY],[W.momentum,sMomentum],[W.seasonal,sSeasonal],[W.di,sAdDI]];
  const valid=signals.filter(([,v])=>v!=null&&v>0);
  if(valid.length<2) return sEWMA||sLY;
  const tw=valid.reduce((a,[w])=>a+w,0);
  return valid.reduce((s,[w,v])=>s+w*v,0)/tw;
}

const _wxCache = {};
function getForecastWeather(loc, date) {
  return _wxCache[loc+'_'+dKey(date)] || null;
}

// Auto-first fallback index over the DAR summary (qsrActSummaryRows), lazily built and
// cached on the ds object. Lets forecast/actual reads fall back to the auto-synced DAR for
// completed days that never got a manual Operations Report upload (fixes the forecast table's
// blank current-week Actual / GC columns — Notes 27 #2). Rebuilt automatically when ds changes
// (setDs makes a new object, so the non-enumerable cache is absent on the new one).
function _qsrActIdx(ds){
  if(!ds) return null;
  if(!ds._qsrActIdx){
    const idx={};
    for(const r of (ds.qsrActSummaryRows||[])){ if(!r.loc||!r.date)continue; const k=r.loc+'_'+dKey(r.date); (idx[k]||(idx[k]=[])).push(r); }
    try{ Object.defineProperty(ds,'_qsrActIdx',{value:idx,enumerable:false,configurable:true}); }catch{ ds._qsrActIdx=idx; }
  }
  return ds._qsrActIdx;
}
function fetchRow(idx,loc,date,field){
  if(!idx)return field?0:null; // ops/ctrl/weather indices are optional — absent = no row
  const rows=idx[loc+'_'+dKey(date)];
  if(!rows||!rows.length)return field?0:null;
  if(!field) return rows.find(r=>!r.isPeriodSummary)||rows[0];
  // Prefer non-period-summary rows; period-summary rows have inflated multi-day totals.
  // Among eligible rows, pick the one with the highest value for the requested field.
  const eligible=rows.filter(r=>!r.isPeriodSummary);
  const pool=eligible.length?eligible:rows;
  if(pool.length===1) return pool[0][field]||0;
  const best=pool.reduce((b,r)=>(r[field]||0)>(b[field]||0)?r:b, pool[0]);
  return best[field]||0;
}
// Weather lookup: use date-only index since Mesonet uses station IDs not store IDs
function fetchWx(ds, date, loc){
  if(!ds) return null;
  const dk = dKey(date);
  // Try loc-specific key first (Open-Meteo per-store data)
  if(loc && ds.wxByDate){
    const lk = String(loc)+'_'+dk;
    if(ds.wxByDate[lk]) return ds.wxByDate[lk];
  }
  // Fall back to date-only (Mesonet regional or last-store-wins)
  if(ds.wxByDate) return ds.wxByDate[dk]||null;
  // Last resort: scan weatherRows directly
  if(ds.weatherRows&&ds.weatherRows.length){
    return ds.weatherRows.find(r=>String(r.loc)===String(loc)&&dKey(r.date)===dk)
        || ds.weatherRows.find(r=>dKey(r.date)===dk)
        || null;
  }
  return null;
}

// ── Per-store row index  (v4.206 — performance) ─────────────────────────────
// avg6()/compute6wk() were each independently re-scanning the FULL multi-year,
// all-27-store rows array per field requested — compute6wk alone makes ~28
// avg6() calls, run 3x per store (p/p2/p4 windows) x 27 stores = ~2,000+ full
// array passes every time the store list recomputes. bLocIdx() groups rows by
// store ONCE; locRows() retrieves a store's slice in O(1) instead of O(n),
// with a safe .filter() fallback for any ds shape built before this existed.
function bLocIdx(rows){
  const idx={};
  for(const r of (rows||[])){
    if(!r.loc) continue;
    if(!idx[r.loc]) idx[r.loc]=[];
    idx[r.loc].push(r);
  }
  return idx;
}
function locRows(idxObj, fallbackRows, loc){
  if(idxObj && idxObj[loc]) return idxObj[loc];
  if(idxObj && idxObj[String(loc)]) return idxObj[String(loc)];
  return (fallbackRows||[]).filter(r=>r.loc===loc);
}

// Extracted from the 'ae'/'ewma'/'simple' branches' own inline _aeAct/_ewmaAct/_sAct IIFEs
// (dispatch22, Workstream A) — the SAME "most-recent-actual" lookup those branches already
// did independently: manual ds.laborRows first (same-day match, excluding period-summary
// rows), falling back to the auto-synced DAR (_qsrActIdx). Exported so a caller sitting on a
// PRECOMPUTED forecast (a cache — see scripts/forecast-week-precompute.mjs) can still get a
// live-fresh actual without re-running forecastDay's whole (expensive) forecast computation
// just to reach this cheap tail of it — a second hand-copy of this same filter+fallback would
// only need to drift once to make a cached row and a live-computed row disagree on "actual"
// for the exact same store/day, which is worse than the render cost this is meant to fix.
function fetchRecentActual(ds, loc, date, field='sales'){
  if(!ds) return 0;
  const _rows = locRows(ds.laborByLoc, ds.laborRows, loc);
  const rr = _rows.filter(r=>r.date instanceof Date&&Math.abs(r.date-date)<86400000&&!r.isPeriodSummary);
  return (rr.length ? (rr[0][field]||0) : 0) || fetchRow(_qsrActIdx(ds), loc, date, field);
}

// obs6() (manual-rows-only observation counting) removed 2026-10-13, mass-review notes 70 —
// compute6wk()'s `_cov` coverage map now counts via metricSeries() (the same auto-first chain
// M() itself resolves through), not raw ctrlL/opsL. See the comment above `_cov`'s construction
// in compute6wk() for the bug this replaces. Same fate as avg6() (removed 2026-09-07) once its
// last caller migrated.

// SECTION 5: ANALYTICS ENGINE
//
// Robust, tag-INDEPENDENT replacement for "is this candidate day excluded?" (v4.924). Owner
// directive: "the only time a date should be excluded from forecasting is if it is a true
// anomaly in sales or GC" — tagging an event is informational (a human explanation for a swing),
// never itself a reason to drop a day (one later, narrow exception: see _pickLY below). A prior version skipped any candidate with a user-event
// tag, full stop, with no check on whether that day's actual value was unusual at all. That
// silently became catastrophic once a store had many tagged days: on 2026-08-08 Tishomingo had
// 450 tagged days, so every candidate came back excluded and calibration died district-wide
// (the fix at the time was a tag-ignoring second pass — a patch, not a redesign). This replaces
// tag presence with the SAME median ± k·MAD outlier test already proven elsewhere in this
// codebase (robustBaseline, Smart Targets, the "Simple" model): a candidate is dropped only if
// its own actual value doesn't look like it belongs with its peers — the other same-DOW
// candidates in this same offset window. Holidays are still excluded before the statistical
// test runs, because a closure genuinely has no comparable sales to test in the first place.
function _robustCandidates(found, k = 3) {
  if (found.length <= 1) return found; // nothing to compare against — nothing to judge
  const vals = found.map(f => f.v);
  const med = median(vals), md = mad(vals, med);
  const thr = md != null && md > 0 ? 1.4826 * md * k : Infinity;
  const clean = found.filter(f => Math.abs(f.v - med) <= thr);
  return clean.length ? clean : found; // never end up with zero purely from the filter
}

// Was (loc, date) tagged as a day our store could not run normally (STORE_PROBLEM_EVENT_TYPES)?
// `userEvents` is the calendar day map, `{loc:{'YYYY-MM-DD':entry}}`.
function isStoreProblemDay(userEvents, loc, date) {
  const tag = userEvents && userEvents[loc] && userEvents[loc][dKey(date)];
  if (!tag) return false;
  // Two events on one day are joined into one entry; combinedEvents keeps each one's own status.
  const evs = (tag.combinedEvents && tag.combinedEvents.length) ? tag.combinedEvents : [tag];
  return evs.some(e => e.status !== 'canceled' && e.status !== 'postponed' &&
    ((e.tags && e.tags.length) ? e.tags.map(t => t.type) : [e.type])
      .some(t => STORE_PROBLEM_EVENT_TYPES.has(t)));
}
// Same weekday, ~52 weeks back: -364 (exactly 52wk) first, the rest as fallbacks in this order.
const LY_OFFSETS = [-364,-357,-371,-378,-350,-385,-343];
// Which last-year day(s) stand in for `date`: `[{off,dt,v}]`, or [] when there is no history.
// Normally ONE real day, never a blend and never adjusted, so the number matches a day the user can
// look up. The outlier test only decides WHICH day, never alters its value.
//
// The ONE narrow exception to "a tag never drops a day" (see _robustCandidates above): owner
// request 2026-12-29, after a city water outage cut a store by about 30% for days. That is a bad
// basis for next year, but not always far enough out of line for the outlier test to catch.
// - Store problem days (isStoreProblemDay) are skipped, unless every candidate is one, so a tag can
//   never leave a store with no last-year number (the 2026-08-08 Tishomingo failure).
// - When the 52-week day itself was a problem day, the same weekday one week either side stands in,
//   averaged. Measured on 22,500 store-days: 7.4% average miss vs 8.9% for either week alone, and
//   6.2% vs 11.2% for Dec 26-30, where the week after is always the slow start of January.
//   The screens that show the date name both days (fetchLYDates).
function _pickLY(valueOf, loc, date, userEvents) {
  const tDow = dowOf(date);
  const found = [];
  for (const off of LY_OFFSETS) {
    const dt = addD(date, off);
    if (dowOf(dt) !== tDow) continue;       // must be same day of week
    if (isHoliday(dt)) continue;            // closures: no comparable sales, not testable
    const v = valueOf(dt);
    if (v > 0) found.push({ off, dt, v });
  }
  if (!found.length) return [];
  const usable = found.filter(f => !isStoreProblemDay(userEvents, loc, f.dt));
  const lyWasProblem = usable.length > 0 && isStoreProblemDay(userEvents, loc, addD(date, -364));
  // A problem on some OTHER candidate must not change the verdict on a good 52-week day, so the
  // outlier test keeps its usual peers unless the 52-week day is the one being replaced.
  let clean = _robustCandidates(lyWasProblem ? usable : found);
  const cleanUsable = clean.filter(f => usable.includes(f));
  if (cleanUsable.length) clean = cleanUsable;
  else if (usable.length) clean = _robustCandidates(usable);
  const at = off => clean.find(f => f.off === off);
  if (lyWasProblem) {
    const pair = [at(-371), at(-357)].filter(Boolean);
    if (pair.length) return pair;
  }
  for (const off of LY_OFFSETS) if (at(off)) return [at(off)]; // priority order among survivors
  return [];
}
const _lyValue = picks => picks.length ? picks.reduce((a, p) => a + p.v, 0) / picks.length : 0;

// fetchLY — last year's actual sales for the same weekday, 52 weeks back (see _pickLY).
function fetchLY(lIdx,lRows,loc,date,userEvents){
  return _lyValue(_pickLY(dt => fetchRow(lIdx, loc, dt, 'sales'), loc, date, userEvents));
}
// fetchLYDates — the calendar day(s) fetchLY's number came from, oldest first, for display.
function fetchLYDates(lIdx, loc, date, userEvents){
  const picks = _pickLY(dt => fetchRow(lIdx, loc, dt, 'sales'), loc, date, userEvents);
  return picks.length ? picks.map(p => p.dt) : [addD(date, -364)]; // 52 weeks prior if no data
}
function fetchLYDate(lIdx, loc, date, userEvents){ return fetchLYDates(lIdx, loc, date, userEvents)[0]; }

// fetchGC — last year's actual guest count, picked the same way as fetchLY.
function fetchGC(lIdx,lRows,loc,date,userEvents){
  return _lyValue(_pickLY(dt => fetchRow(lIdx, loc, dt, 'gc') || fetchRow(lIdx, loc, dt, 'guestCount') || 0,
    loc, date, userEvents));
}

// gcCrossCheck — validate sales forecast against GC forecast
// Returns {gcForecast, impliedCheck, normCheck, deviation, flag}
// flag: null | 'watch' (>10%) | 'alert' (>20%)
function gcCrossCheck(loc,date,ds,settings,salesForecast){
  const _uev=settings&&settings._userEvents;
  const gcLY=fetchGC(ds.laborIdx,ds.laborRows,loc,date,_uev);
  if(!gcLY||gcLY<1)return null;

  // GC trend — use same trend signal as sales
  const tDow=dowOf(date);
  const today=new Date();
  const eDt=(ds.lastActual&&ds.lastActual[loc])||today;
  const gcTrend=getDOWTrend(ds.laborIdx,loc,date,eDt,1,2,_uev)*0.5+
                getDOWTrend(ds.laborIdx,loc,date,eDt,3,4,_uev)*0.3+
                getDOWTrend(ds.laborIdx,loc,date,eDt,5,6,_uev)*0.2;
  const gcForecast=Math.round(gcLY*(1+gcTrend));
  if(gcForecast<1)return null;

  // Implied average check from sales forecast
  const impliedCheck=salesForecast/gcForecast;

  // Store's 6-week rolling avg check norm
  const cut6=addD(today,-42);
  const normRows=(ds.laborRows||[]).filter(r=>r.loc===loc&&r.date>=cut6&&r.sales>0&&r.gc>0);
  if(normRows.length<5)return null;
  const normCheck=normRows.reduce((a,r)=>a+r.sales/r.gc,0)/normRows.length;
  if(normCheck<0.5)return null;

  const deviation=(impliedCheck-normCheck)/normCheck;
  const flag=Math.abs(deviation)>0.20?'alert':Math.abs(deviation)>0.10?'watch':null;

  return{gcForecast,impliedCheck:+impliedCheck.toFixed(2),
    normCheck:+normCheck.toFixed(2),deviation:+deviation.toFixed(4),flag};
}

function storeAgeDays(laborRows, loc) {
  const rows = laborRows.filter(r=>r.loc===loc&&r.sales>0&&r.date);
  if(!rows.length) return 0;
  const first = rows.reduce((a,r)=>r.date<a?r.date:a, rows[0].date);
  return Math.round((Date.now()-first.getTime())/864e5);
}

// Ramp model for new stores (<365 days of history)
// Uses rolling actual averages by DOW, falling back to district avg
function fetchRampSales(laborRows, laborIdx, loc, date, ds) {
  const ageDays = storeAgeDays(laborRows, loc);
  const dow = dowOf(date);
  const today = new Date();

  // How many weeks of actuals to use based on age
  let lookbackDays;
  if(ageDays < 14)        lookbackDays = ageDays;        // all we have
  else if(ageDays < 42)   lookbackDays = 14;              // 2 weeks
  else if(ageDays < 98)   lookbackDays = 28;              // 4 weeks
  else                    lookbackDays = 42;              // 6 weeks

  if(lookbackDays < 3) {
    // Brand new — use district DOW average
    const districtRows = (ds.laborRows||[]).filter(r=>r.date>=addD(today,-42)&&r.sales>0&&r.loc!==loc);
    const dowRows = districtRows.filter(r=>dowOf(r.date)===dow);
    if(dowRows.length>=3) return dowRows.reduce((a,r)=>a+r.sales,0)/dowRows.length * 0.65; // new stores open at ~65% of district avg
    return 0;
  }

  // Rolling average of same DOW actuals
  const cutoff = addD(date, -lookbackDays);
  const myRows = (ds.laborRows||[]).filter(r=>r.loc===loc&&r.sales>0&&r.date>=cutoff&&r.date<today&&dowOf(r.date)===dow);
  if(myRows.length>=1) return myRows.reduce((a,r)=>a+r.sales,0)/myRows.length;

  // Fallback: any recent actuals for this DOW
  const anyRows = (ds.laborRows||[]).filter(r=>r.loc===loc&&r.sales>0&&dowOf(r.date)===dow);
  if(anyRows.length>=1) {
    const sorted = anyRows.sort((a,b)=>b.date-a.date);
    return sorted.slice(0,4).reduce((a,r)=>a+r.sales,0)/Math.min(sorted.length,4);
  }
  return 0;
}

// A same-DOW year-over-year growth point is only meaningful if BOTH days were normal trading
// days. A closure day has sales just above zero, and `ly > 0` alone lets it through as a
// DENOMINATOR — which is how the 6-Week Performance chart came to plot a 1,200,000% axis
// (Notes 62). Real examples in labor_rows: $8.98 on 2026-01-25, $9.38 on Christmas 2024,
// $30.07 on the 2025-01-22 ice storm. An $8.98 last-year denominator against a $10k day is
// +111,300%, and averaging even one of those destroys the trend it is meant to measure.
//
// THE BOUND IS MEASURED, NOT CHOSEN. Across 40,000 store-days in 26 stores, 39,357 (98.4%)
// fall at or above 70% of their own store's median day, and only 76 fall below 25%. Those 76
// are the closures and severe-weather days. A day at 25% of median against a median day is
// exactly +300% growth, so ±300% is where the real distribution ends and artifacts begin —
// the cut is the measurement, not a round number that felt safe.
//
// Points are DROPPED, not clamped: clamping a +12,000 outlier to +3 still drags the mean up
// and would keep reporting a fake surge. A closure is missing information, not a big number.
const YOY_MAX_GROWTH = 3.0;    // +300% — LY day at 25% of median vs a normal current day
const YOY_MIN_GROWTH = -0.75;  // -75%  — current day at 25% of median vs a normal LY day
const _yoyPoint = (cur, ly) => {
  if (!(cur > 0) || !(ly > 0)) return null;
  const g = (cur - ly) / ly;
  return (g > YOY_MAX_GROWTH || g < YOY_MIN_GROWTH) ? null : g;
};

function getDOWTrend(lIdx,loc,tDt,eDt,wkS,wkE,userEvents){
  // Collect YOY growth for same DOW in the specific week range [wkS..wkE]
  const tDow=dowOf(tDt);const points=[];
  // Walk back from eDt, collect one same-DOW point per week in range
  let chk=new Date(eDt);let weekIdx=0;let lastSun=null;
  for(let att=0;att<wkE*14+14;att++){
    chk=addD(chk,-1);
    if(dowOf(chk)===0) weekIdx++; // crossed Sunday = new week back
    if(weekIdx>=wkS&&weekIdx<=wkE&&dowOf(chk)===tDow){
      const cur=fetchRow(lIdx,loc,chk,'sales');
      // A store problem day last year would read as false growth this year, so it counts as no LY.
      const ly=isStoreProblemDay(userEvents,loc,addD(chk,-364))?0:fetchRow(lIdx,loc,addD(chk,-364),'sales');
      { const _g=_yoyPoint(cur,ly); if(_g!==null) points.push(_g); }
    }
    if(weekIdx>wkE+1) break;
  }
  return points.length?points.reduce((a,v)=>a+v,0)/points.length:0;
}

// DOW-specific trend: YOY trend for THIS specific weekday only
function getDOWSpecificTrend(lIdx, loc, targetDow, eDt, weeksBack, userEvents) {
  const points=[];
  let chk=new Date(eDt); let weekIdx=0;
  for(let att=0;att<weeksBack*14+14;att++){
    chk=addD(chk,-1);
    if(dowOf(chk)===0) weekIdx++;
    if(weekIdx<=weeksBack&&dowOf(chk)===targetDow){
      const cur=fetchRow(lIdx,loc,chk,'sales');
      // A store problem day last year would read as false growth this year, so it counts as no LY.
      const ly=isStoreProblemDay(userEvents,loc,addD(chk,-364))?0:fetchRow(lIdx,loc,addD(chk,-364),'sales');
      { const _g=_yoyPoint(cur,ly); if(_g!==null) points.push(_g); }
    }
    if(weekIdx>weeksBack+1) break;
  }
  return points.length>=3 ? points.reduce((a,v)=>a+v,0)/points.length : null;
}

// ── EMPIRICAL WEATHER CALIBRATION ────────────
// For each store, compute actual correlation between weather variables
// and sales deviation from DOW baseline using historical data.
// Returns {loc: {rain, hot, cold, wind}} coefficients.
function calibrateWeather(ds) {
  if(!ds||!ds.loaded||!ds.laborRows.length||!ds.weatherRows.length) return {};
  const result = {};
  const storeIds = ds.storeIds||[];

  for(const loc of storeIds) {
    const laborByDate = {};
    ds.laborRows.filter(r=>r.loc===loc&&r.sales>0)
      .forEach(r=>laborByDate[dKey(r.date)]=r);

    // Build DOW baselines (sunny, non-rain days only for clean baseline)
    const dowBase = {};
    for(const [dk, row] of Object.entries(laborByDate)) {
      const wRow = fetchWx(ds, row.date);
      if(wRow&&(wRow.rain||0)>0.1) continue; // exclude rainy days from baseline
      const d = row.date.getDay();
      if(!dowBase[d]) dowBase[d] = [];
      dowBase[d].push(row.sales);
    }
    const dowMean = {};
    for(const [d,vals] of Object.entries(dowBase)) {
      if(vals.length>=3) dowMean[d] = vals.reduce((a,v)=>a+v,0)/vals.length;
    }

    // Collect paired (weather, sales deviation) samples
    const rainSamples=[], hotSamples=[], coldSamples=[], windSamples=[];
    for(const [dk, row] of Object.entries(laborByDate)) {
      const wRow = fetchWx(ds, row.date);
      if(!wRow) continue;
      const baseline = dowMean[row.date.getDay()];
      if(!baseline) continue;
      const dev = (row.sales - baseline) / baseline; // fractional deviation

      if((wRow.rain||0)>0.1) rainSamples.push({x:wRow.rain, y:dev});
      if((wRow.tmax||0)>95)  hotSamples.push({x:(wRow.tmax-95)/10, y:dev});
      if((wRow.tmax||0)>0&&(wRow.tmax||0)<35) coldSamples.push({x:(35-wRow.tmax)/35, y:dev});
      if((wRow.wmax||0)>25)  windSamples.push({x:(wRow.wmax-25)/25, y:dev});
    }

    // Simple linear regression: y = slope * x
    function slope(samples) {
      if(samples.length<4) return null;
      const n=samples.length;
      const sx=samples.reduce((a,s)=>a+s.x,0), sy=samples.reduce((a,s)=>a+s.y,0);
      const sxy=samples.reduce((a,s)=>a+s.x*s.y,0), sx2=samples.reduce((a,s)=>a+s.x*s.x,0);
      const denom=n*sx2-sx*sx;
      if(Math.abs(denom)<1e-10) return null;
      return (n*sxy-sx*sy)/denom;
    }

    const rainCoef  = slope(rainSamples);
    const hotCoef   = slope(hotSamples);
    const coldCoef  = slope(coldSamples);
    const windCoef  = slope(windSamples);

    if(rainCoef!==null||hotCoef!==null) {
      result[loc] = {
        rain:  rainCoef  !==null ? Math.max(-0.15, Math.min(0.02, rainCoef))  : null,
        hot:   hotCoef   !==null ? Math.max(-0.10, Math.min(0.01, hotCoef))   : null,
        cold:  coldCoef  !==null ? Math.max(-0.08, Math.min(0.01, coldCoef))  : null,
        wind:  windCoef  !==null ? Math.max(-0.05, Math.min(0.01, windCoef))  : null,
        n:     rainSamples.length+hotSamples.length,
        calibrated: true
      };
    }
  }
  return result;
}

// ── DAYPART FORECAST ENGINE ──────────────────
// When 3 Peaks data is loaded, compute separate trend per daypart
// Returns {breakfast, lunch, dinner} forecast objects or null
function forecastDayparts(loc, date, ds, settings) {
  // peaksSvcRows/peaksSalesRows are lazy-loaded (egress audit, 2026-11-20) -- trigger here so
  // this engine starts seeing real rows once they resolve instead of being stuck reading the
  // pre-load empty array forever (ensureLazyFill is idempotent/cheap; safe to call from a hot
  // per-store per-date path like this one).
  ensureLazyFill('peaksSvcRows');
  ensureLazyFill('peaksSalesRows');
  if(!ds||!ds.peaksSvcRows||!ds.peaksSvcRows.length) return null;
  if(!ds.peaksSalesRows||!ds.peaksSalesRows.length) return null;

  const locStr = String(loc||'').trim();
  const dow = date.getDay();
  const wb = settings.weeksBack||6;
  const slices = ['breakfast','lunch','dinner'];
  const sliceNames = {breakfast:'7–9 AM',lunch:'11 AM–2 PM',dinner:'5–7 PM'};
  const result = {};

  for(const sl of slices) {
    // Get all same-DOW sales rows for this slice for this store
    const salesRows = ds.peaksSalesRows
      .filter(r=>String(r.loc||'').trim()===locStr && normSlice(r.slice)===sl && r.date.getDay()===dow && r.netSales>0)
      .sort((a,b)=>b.date-a.date);

    if(salesRows.length < 3) continue;

    // T2W / T6W trend for this daypart + DOW
    const cut2 = new Date(date.getTime() - 14*86400000);
    const cut6 = new Date(date.getTime() - 42*86400000);
    const cutLY = new Date(date.getTime() - 364*86400000);

    const recent = salesRows.filter(r=>r.date<date&&r.date>=cut2);
    const mid    = salesRows.filter(r=>r.date<cut2&&r.date>=cut6);
    const ly     = salesRows.filter(r=>r.date>=cutLY&&r.date<cut2);

    const avgR = recent.length ? recent.reduce((a,r)=>a+r.netSales,0)/recent.length : 0;
    const avgM = mid.length    ? mid.reduce((a,r)=>a+r.netSales,0)/mid.length       : 0;
    const avgLY= ly.length     ? ly.reduce((a,r)=>a+r.netSales,0)/ly.length        : 0;

    const lyAnchor = avgLY>0 ? avgLY : (salesRows[salesRows.length-1]?.netSales||0);
    if(lyAnchor<=0) continue;

    const tw = settings.trendWeights||{t2:.5,t4:.3,t6:.2};
    const t2 = avgR>0&&lyAnchor>0 ? (avgR-lyAnchor)/lyAnchor : 0;
    const t6 = avgM>0&&lyAnchor>0 ? (avgM-lyAnchor)/lyAnchor : 0;
    const trend = t2*tw.t2 + t6*(tw.t4+tw.t6);
    const forecast = lyAnchor*(1+trend)*(1+(settings.plusUp||0)/100);

    // Service metrics avg for this daypart
    const svcRows = ds.peaksSvcRows
      .filter(r=>String(r.loc||'').trim()===locStr && normSlice(r.slice)===sl)
      .slice(0, wb*1); // recent entries
    const avgOepe = svcRows.length ? svcRows.reduce((a,r)=>a+(r.oepe||0),0)/svcRows.length : 0;
    const avgPark = svcRows.length ? svcRows.reduce((a,r)=>a+(r.parkPct||0),0)/svcRows.length : 0;

    result[sl] = {
      slice:sl, label:sliceNames[sl],
      lyAnchor, trend:+trend.toFixed(4), t2:+t2.toFixed(4), t6:+t6.toFixed(4),
      forecast:+forecast.toFixed(2),
      avgOepe:+avgOepe.toFixed(1), avgPark:+avgPark.toFixed(4),
      sampleCount:salesRows.length
    };
  }
  return Object.keys(result).length >= 2 ? result : null;
}

function getWxAdj(wIdx,loc,date,ws,empirical,ds){
  if(!ws||!ws.enabled)return 0;
  // Use fetchWx (date-only) since Mesonet uses station IDs, not store IDs
  let row = (ds?fetchWx(ds,date):null) || getForecastWeather(loc,date);
  if(!row)return 0;
  const{tmax=0,davg=0,havg=0,rain=0,rnum=0,wmax=0,mslp=0}=row;
  // Use empirical per-store coefficients when calibrated
  const emp=empirical&&empirical[loc];
  if(emp&&emp.calibrated){
    let adj=0;
    if(rain>0.1&&emp.rain!=null) adj+=emp.rain*Math.min(rain,3);
    if(tmax>95&&emp.hot!=null)   adj+=emp.hot*((tmax-95)/10);
    if(tmax>0&&tmax<35&&emp.cold!=null) adj+=emp.cold*((35-tmax)/35);
    if(wmax>25&&emp.wind!=null)  adj+=emp.wind*((wmax-25)/25);
    return Math.max(-.15,Math.min(.03,adj));
  }
  // Fallback: settings sliders
  let adj=0;
  if(tmax>100)adj+=ws.hotDay/100;else if(tmax>95)adj+=(ws.hotDay/100)*.6;
  if(tmax>0&&tmax<20)adj+=ws.coldDay/100;else if(tmax>0&&tmax<32)adj+=(ws.coldDay/100)*.5;
  if(tmax>=65&&tmax<=85)adj+=ws.niceDay/100;
  if(rain>.25){adj+=rnum>=3?(ws.lightRain/100)*1.3:ws.lightRain/100;if(rain>1.5)adj+=ws.heavyRain/100;}
  if(wmax>35)adj+=ws.highWind/100;if(wmax>50)adj+=ws.veryHighWind/100;
  if(davg>65)adj-=.01;if(davg>72)adj-=.01;
  if(havg>90&&tmax>80)adj-=.008;
  if(mslp>0&&mslp<1005)adj-=.008;
  return Math.max(-.10,Math.min(.03,adj));
}
// MODEL HEALTH SCORE — 0 to 100 per store
// CANONICAL implementation (dispatch #41, 2026-08-25). This used to be one of two independently-
// maintained 0-100 scorers in this file — `computeModelHealth` below was the other, feeding
// ModelHealthBadge while this one fed at-a-glance.js/store-analytics.js. Reconciled: this stays
// canonical (true-zero component floors, 6W→4W→full MAPE-window priority), and computeModelHealth
// is now a thin adapter over this function (see its own header) — both call sites see zero change.
// Measured before reconciling (throwaway fixture harness, not committed — see
// memory/dispatch-41.md ## Resolution for the numbers): on identical inputs the two functions
// disagreed by up to 17 points on a stale-calibration case and by 25 points on a drifting-MAPE
// case, and — independent of that disagreement — THIS function alone already had the
// floor-masking bug the dispatch flagged: a store with perfect Calibration/Freshness/Sample but a
// catastrophic 25-30% MAPE (Accuracy 0/25) still weighted-summed to 75/100, a green "Healthy"
// grade, because three healthy components diluted one true failure. The weakest-link gate below
// fixes that directly — it did not require picking one function's rubric over the other's.
function modelHealthScore(loc, ds, settings) {
  // New/ramp stores (recentOnly flag + no DI calibration yet) are exempt from
  // health scoring — they cannot satisfy calibration or MAPE requirements by
  // design. Return a neutral "Not applicable" grade so they don't pollute
  // district health dashboards.
  const _masgn = DEFAULT_MODEL_ASSIGNMENTS[loc];
  if(_masgn&&_masgn.recentOnly&&!(settings.dialedIn&&settings.dialedIn[loc])){
    // recentOnly conflates two different real situations (see backtest.js's own comment on this
    // flag): a genuinely new/ramp-up location with too little history for DI (Ponce de Leon,
    // opened 2026-03-13, monthly/yearly n:0), OR a long-open store with a documented early
    // bad-data period that DI's LY-based method still can't clear despite real AE/DOW/LY
    // calibration existing (Elgin/Mossy Head/Tishomingo — all n in the hundreds at monthly/
    // yearly horizons per DEFAULT_MODEL_ASSIGNMENTS). Labeling the second group "New Store" was
    // measured wrong 2026-09-06 (Tishomingo has been open >1 year with 503 days of yearly
    // calibration on record) — a data-sparse-for-DI store is not the same claim as a new store.
    const _hasLongRunCalibration = !!((_masgn.monthly&&_masgn.monthly.n>0)||(_masgn.yearly&&_masgn.yearly.n>0));
    if(_hasLongRunCalibration){
      return{score:null,grade:{label:'DI N/A',color:'#64748b',emoji:'🔵'},
        reasons:[{cat:'Status',pts:null,max:null,msg:'Established store — DI calibration not viable for this data pattern; AE/DOW/LY models calibrated instead'}],
        statement:'Established store. Dialed-In calibration is not viable for this store\'s data pattern (see model-assignment note), but simpler models (AE/DOW/LY) are calibrated and running — not a new-location gap.',
        samples:0,dataDaysOld:999,newStore:true,longRunCalibrated:true};
    }
    return{score:null,grade:{label:'New Store',color:'#64748b',emoji:'🔵'},
      reasons:[{cat:'Status',pts:null,max:null,msg:'New/ramp-up store — DI calibration not yet applicable'}],
      statement:'New or recently opened store. Health scoring not applicable until calibration window (typically 6 months of history).',
      samples:0,dataDaysOld:999,newStore:true,longRunCalibrated:false};
  }
  const di = settings.dialedIn&&settings.dialedIn[loc];
  const today = Date.now();
  let score = 0;
  const reasons = [];
  // 1. CALIBRATION STATUS (30 pts)
  if(!di){
    score+=0; reasons.push({cat:'Calibration',pts:0,max:30,msg:'Not calibrated — run Dialed-In'});
  } else {
    const dsc = di.runDate ? Math.floor((today-new Date(di.runDate).getTime())/864e5) : 999;
    let cp = dsc>30?15:dsc>14?22:30;
    // Settings-fingerprint check — fixed for real (dispatch #41). This used to compare
    // di.settingsFp against settings._fp, a field never assigned anywhere in the app (grepped
    // the whole src tree), so the -10 penalty fired on EVERY calibrated store unconditionally.
    // computeModelHealth had the mirror-image bug (compared against settings._settingsFp,
    // also never assigned, so its penalty never fired). Fixed by computing the CURRENT
    // settings' fingerprint the same way backtest.js's calibrateStore already stamps di.settingsFp
    // (JSON.stringify of the same two calibration-relevant fields), so the comparison is real.
    const _curSettingsFp = JSON.stringify({lyOutlierThreshold:settings.lyOutlierThreshold, opsNorm:settings.opsNorm});
    const fpChanged = di.settingsFp && di.settingsFp !== _curSettingsFp;
    if(fpChanged) cp=Math.max(0,cp-10);
    score+=cp;
    reasons.push({cat:'Calibration',pts:cp,max:30,
      msg:fpChanged?'Settings changed — re-run recommended':cp===30?'Current and matched':dsc>30?'Stale ('+dsc+'d) — re-run Dialed-In':dsc+'d ago'});
  }
  // 2. DATA FRESHNESS (25 pts)
  const _locLab=locRows(ds&&ds.laborByLoc,(ds&&ds.laborRows)||[],loc);
  const rows=_locLab.filter(r=>r.sales>0);
  const lastDt=rows.length?Math.max(...rows.map(r=>r.date instanceof Date?r.date.getTime():new Date(r.date).getTime())):0;
  const daysOld=lastDt?Math.floor((today-lastDt)/864e5):999;
  const fp=daysOld<3?25:daysOld<7?20:daysOld<14?12:daysOld<30?5:0;
  score+=fp;
  reasons.push({cat:'Data Freshness',pts:fp,max:25,
    msg:fp>=20?'Current ('+daysOld+'d)':rows.length?daysOld+'d old — refresh recommended':'No data loaded'});
  // 3. MAPE ACCURACY (25 pts) — use best available short-window MAPE, not full-period
  // mp/isDrifting hoisted to function scope (not just this block) — the weakest-link gate
  // below needs both: mp===0 is one of the gate's OR conditions, and a drifting store is
  // held out of a green grade even when mp itself still scores decently.
  let mp=0, isDrifting=false;
  if(di&&(di.mape6w!=null||di.mape4w!=null||di.mape!=null)){
    // Prefer 6W MAPE (most operationally relevant), fall back to 4W then full
    const m = di.mape6w!=null ? di.mape6w : di.mape4w!=null ? di.mape4w : di.mape;
    const m2=di.mape2w; const m6=di.mape6w;
    mp=m<5?25:m<8?20:m<12?13:m<18?6:0;
    isDrifting=m2!=null&&m6!=null&&m2>m6+5;
    if(isDrifting) mp=Math.max(0,mp-8);
    score+=mp;
    const drift=isDrifting?' (⚠ drifting)':'';
    const mLabel=di.mape6w!=null?'6W MAPE':di.mape4w!=null?'4W MAPE':'Full MAPE';
    reasons.push({cat:'Accuracy',pts:mp,max:25,msg:mp>=20?m.toFixed(2)+'% '+mLabel+drift:m.toFixed(2)+'% '+mLabel+' — recalibrate'+drift});
  } else {
    reasons.push({cat:'Accuracy',pts:0,max:25,msg:'Run Dialed-In to measure accuracy'});
  }
  // 4. SAMPLE SIZE (20 pts)
  const samp=di&&di.samples!=null?di.samples:rows.length;
  const sp=samp>=300?20:samp>=150?15:samp>=50?10:samp>=20?4:0;
  score+=sp;
  reasons.push({cat:'Sample Size',pts:sp,max:20,msg:samp+' data points'+(sp>=15?' (strong)':sp>=8?' (adequate)':' (limited)')});

  // ── Weakest-link override gate (dispatch #41, step 2) ──────────────────────────────────────
  // On top of the weighted sum, not a 5th weighted bucket. A single catastrophic component must
  // not be diluted by three healthy ones — measured live in scenario F of the pre-fix divergence
  // harness: Calibration 30/30 + Freshness 25/25 + Sample 20/20 + Accuracy a true 0/25 still
  // weighted-summed to 75/100, a green "Healthy" grade, for a store whose forecast is measurably
  // wrong 25-30% of the time. SLA-scoring precedent for this shape: min(hard-gate,
  // weighted-average), not a replacement for the weighted core.
  // Three conditions are full failures and cap the grade at red outright: never calibrated, data
  // critically stale (>45d — roughly double the top Freshness cutoff), or Accuracy itself scored
  // a true 0. A 4th — MAPE drift (2W meaningfully worse than 6W) — is a leading indicator the
  // Accuracy number alone hasn't caught up to yet, not a proven failure, so it only holds the
  // grade out of green (caps at yellow) rather than forcing red.
  const neverCalibrated=!di;
  const dataCriticallyStale=daysOld>45;
  const accuracyIsZero=mp===0;
  const hardFail=neverCalibrated||dataCriticallyStale||accuracyIsZero;
  const rawLabel=score>=75?'Healthy':score>=50?'Fair':'Needs Attention';
  let grade=score>=75?{label:'Healthy',color:'#10b981',emoji:'🟢'}:
             score>=50?{label:'Fair',color:'#f59e0b',emoji:'🟡'}:
                       {label:'Needs Attention',color:'#ef4444',emoji:'🔴'};
  // displayScore: the weighted total, clamped to agree with the gated grade when the gate
  // overrides it. Every consumer of this function's return value that buckets by `.score`
  // thresholds instead of reading `.grade` directly (at-a-glance.js's checklist item and its
  // district green/yellow/red tally both do — `s<50`, `score>=75`) needs the NUMBER itself to
  // land in the right band, or the gate would only ever show up in the two spots
  // (store-analytics.js's confidence bar, ModelHealthBadge) that read `.grade` as a string.
  // `reasons[].pts` — the individual component breakdown users actually see broken out — stays
  // the honest unclamped weighted math; only this single summary number is capped, matching the
  // SLA-scoring precedent this dispatch is grounded in (`min(hard-gate, weighted-average)`).
  let displayScore=score;
  let gateReason=null;
  if(hardFail && rawLabel!=='Needs Attention'){
    gateReason=neverCalibrated?'Never calibrated.':dataCriticallyStale?'Data '+daysOld+'d stale (>45d).':'Accuracy scored 0 — MAPE at or above the failing threshold.';
    grade={label:'Needs Attention',color:'#ef4444',emoji:'🔴'};
    displayScore=Math.min(score,49);
  } else if(isDrifting && rawLabel==='Healthy'){
    gateReason='MAPE is drifting (2W meaningfully worse than 6W) — held out of Healthy pending recalibration.';
    grade={label:'Fair',color:'#f59e0b',emoji:'🟡'};
    displayScore=Math.min(score,74);
  }
  const top=reasons.filter(r=>r.pts<r.max*0.5).sort((a,b)=>b.max-a.max)[0];
  const statement=grade.label==='Healthy'?'Calibrated and current — projections can be trusted for scheduling.':
    grade.label==='Fair'?'Usable with caution. '+(gateReason||(top&&top.msg)||''):
    'Needs attention before committing projections. '+(gateReason||(top&&top.msg)||'');
  return{score:displayScore,grade,reasons,statement,samples:samp,dataDaysOld:daysOld,gated:!!gateReason,gateReason};
}

function compute6wk(loc,ds,wb){
  wb=wb||6;
  // Pre-filter to this store's rows ONCE via the index — every avg6() call
  // below used to independently re-scan the FULL multi-year, all-27-store
  // array for a single field. With ~28 avg6() calls per invocation and this
  // function running 3x per store across 27 stores, that was 2,000+ full
  // array passes per recompute. Same avg6() logic, same semantics — just a
  // far smaller array handed to it.
  const opsL  = locRows(ds.opsByLoc, ds.opsRows, loc);
  const ctrlL = locRows(ds.ctrlByLoc, ds.ctrlRows, loc);
  const laborL= locRows(ds.laborByLoc, ds.laborRows, loc);
  // ── Resolvable metrics go through metric-source.js (auto-first per day) ──────
  // These 18 previously read raw ds.opsRows / ds.ctrlRows / ds.laborRows — the MANUAL
  // uploads only — which is the standing-rule violation that made recent windows blank or
  // stale everywhere compute6wk feeds: both scorecards, every KPI tile, StoreCard and
  // RankingView's inputs. metricAvg resolves each DAY auto-first through that metric's
  // chain, so a day covered by Glimpse or the DAR now counts.
  //
  // ⚠️ THIS CHANGES DISPLAYED NUMBERS, deliberately. laborPct in particular: the chain
  // puts glimpseRows FIRST because pre-2026-08-03 ctrlRows.laborPct holds the wrong
  // (Actual, not Punched) value — so some stores will move, and the new number is the
  // correct one.
  //
  // `?? 0` preserves avg6's contract for the ~30 consumers that do arithmetic on these.
  // The no-data signal lives in r._cov below, which is what the scorecards read.
  // Ends on the last CLOSED business day, not literal "now" (signature #4) — this range
  // feeds oepe/tpph/kvst/park/kvsu into calcOpsF's baseOpsF (backtest.js), so a still-filling
  // today doesn't just distort a display number here, it distorts the forecast adjustment
  // every store gets. Computed once and reused below for T2W and the avgCheck window too, so
  // every trailing comparison compute6wk makes agrees on where "today" ends.
  const _lastClosed6wk = lastClosedBusinessDay();
  const _range = { s: addD(_lastClosed6wk, -(wb * 7 - 1)), e: _lastClosed6wk };
  const M = (key) => metricAvg(ds, [loc], _range, key) ?? 0;

  const r={oepe:M('oepe'),kvst:M('kvst'),park:M('park'),r2p:M('r2p'),
    tpph:M('tpph'),spph:M('spph'),laborPct:M('laborPct'),
    actVsNeed:M('actVsNeed'),otHrs:M('otHrs'),actHrs:M('actHrs'),avgRate:M('avgRate'),
    cashOSPct:M('cashOSPct'),tRedAPct:M('tRedAPct'),tRedBPct:M('tRedBPct'),
    discPct:M('discPct'),cashRefCnt:M('cashRefCnt'),
    posOverCnt:M('posOverCnt'),drawerOpens:M('drawerOpens'),

    // ⚠️ This heading used to read "Manual-only: no auto stream carries these and no
    // derivation exists," verified 2026-08-08 — that stopped being true 2026-08-28 when
    // empMealAmt/mgrMealAmt gained glimpseRows+auditRows chains and manualRefAmt gained an
    // auditRows fallback (metric-source.js). All three were already routed through M() here
    // regardless (so the VALUES were never actually manual-only), but found stale while
    // fixing _cov's own manual-only assumption for the Controls Integrity fields above
    // (2026-10-13) — left as a pointer that these three are no longer MANUAL_ONLY_METRICS
    // either, not a claim that nothing here still is.
    empMealAmt:M('empMealAmt'),mgrMealAmt:M('mgrMealAmt'),
    manualRefAmt:M('manualRefAmt'),
    depositAmt:M('depositAmt'),
    floorMgmtNeeded:M('floorMgmtNeeded'),
    floorHrsSched:M('floorHrsSched'),
    fixedContractHrs:M('fixedContractHrs'),
    variableNeeded:M('variableNeeded'),
    oppCostPct:M('oppCostPct'),
    oppCostDollar:M('oppCostDollar')};
  // Coverage map: how many real observations backed each metric. M() returns 0 for
  // "no data", which the scorecards graded as a passing zero — see the note below.
  // Consumers can now tell a genuine 0 from an absent metric and render '—' instead of green.
  //
  // ✅ FIXED (mass-review notes 70, 2026-10-13) — this used to count ONLY raw manual rows
  // (obs6(ctrlL,...)/obs6(opsL,...)), completely bypassing the auto-first metric-source.js
  // chain M() itself already resolves each of these fields through. A store with zero MANUAL
  // Controls/Ops uploads (the now-common case per the "Auto/emailed-first" standing rule) read
  // cov=0 for every field here even when metricAvg found real values from an auto-pulled
  // source (e.g. qsr_cash_sheet → opsCashRows → cashOSPct/tRedAPct/drawerOpens/etc). Two
  // compounding effects: CtrlScorecard's COV_FIELD gate (store-dash.js) showed '—' for every
  // row despite real underlying data, and computeCtrlScore (pipeline.js) — which treats
  // cov[field]<=0 as "skip this component, shrink the denominator" — ended up skipping EVERY
  // component for such a store, collapsing to the same degenerate 75/100 (the one flat
  // structural +3 allowance divided by the 4 max points left once every other component's
  // "else max-=N" fired) regardless of real performance. Found live: a uniform 75/100 CTRL
  // column across 26 stores with wildly different real OPS scores; qsr_cash_sheet confirmed
  // (service-role read) to hold real, current drawer/T-Red/refund/overring data for a sample
  // store the whole time. Now counts how many days metricSeries actually resolved — the same
  // chain M() uses — so cov and the value it gates can never disagree about whether data exists.
  const COV_CHAIN_KEY = {
    cashOSPct:'cashOSPct', tRedAPct:'tRedAPct', tRedBPct:'tRedBPct', drawerOpens:'drawerOpens',
    posOverCnt:'posOverCnt', cashRefCnt:'cashRefCnt', discPct:'discPct', manualRefAmt:'manualRefAmt',
    empMealAmt:'empMealAmt', mgrMealAmt:'mgrMealAmt', otHrs:'otHrs', tpph:'tpph', laborPct:'laborPct',
    oepe:'oepe', r2p:'r2p', kvst:'kvst', park:'park', kvsu:'kvsHealthy', // kvsu's own chain key differs
  };
  r._cov=(()=>{
    const c={};
    for(const f in COV_CHAIN_KEY) c[f]=Object.keys(metricSeries(ds,loc,_range,COV_CHAIN_KEY[f])).length;
    return c;
  })();
  // Live cash-integrity verification (2026-12-15, memory/finding-cash-sheet-os-pct-never-
  // derived-2026-12-15.md) — r._cov.cashOSPct>=5 above only proves N days resolved to SOME
  // value; it can't tell a real 0% apart from the exact stale-zero masking signature that bug
  // produced on every un-backfilled cash_sheet_daily row. cashOSPctMaskedZero re-checks that
  // invariant every call (not just once, at fix time) so the CRITICAL cash-integrity alert in
  // pipeline.js's buildBrief can require the number be actually verified, not merely that the
  // parser fix has shipped.
  r._cashOSMaskedZero=cashOSPctMaskedZero(ds,loc,_range);
  // Duet third-check card 2: the ONE cash-integrity verdict (30 days, dollar-weighted, settled-first,
  // 0.5% line) every alert/card reads — see cash-integrity.js's header for the five disagreeing
  // evaluators this replaces. The 6-week r.cashOSPct above stays for the score/scorecard columns it
  // has always fed; it is no longer what raises an alert.
  r._cashIntegrity=evaluateCashIntegrity(ds,loc);
  // ✅ FIXED (mass-review notes 70, 2026-10-13) — kvsu used to be the one metric in this
  // function still read straight off raw opsL (manual Ops upload only), bypassing
  // metric-source.js's auto-first 'kvsHealthy' chain (glimpseRows→opsServiceRows→
  // qsrActSummaryRows→opsRows.kvsu) that every sibling metric above already uses via M().
  // Routed through metricAvg directly (not the shared M() helper, which does `?? 0`) so the
  // null-vs-zero distinction below is preserved: metricAvg already returns null on zero
  // resolved days, exactly matching the old raw loop's kvsuC?sum/count:null contract that
  // computeOpsScore's p.kvsu!=null presence check (#150/#178 item 6) depends on. The old
  // loop's own eodOf()/noon-row upper-bound concern doesn't apply here — metricSeries buckets
  // by calendar date, same as every other M()-routed metric already sharing this _range.
  r.kvsu=metricAvg(ds,[loc],_range,'kvsHealthy');
  const cut=_range.s;
  r.floorCompliance=r.floorMgmtNeeded>0?r.floorHrsSched/r.floorMgmtNeeded:null;
  r.r2pSuspect=r.r2p>0&&r.r2p<60;
  r.hasPettyCash=ctrlL.some(row=>row.date>=cut&&row.date<=_lastClosed6wk&&row.hasPettyCash);
  // avgSales now routes through the same auto-first 'sales' chain M() already uses for every
  // sibling metric above, instead of reading laborL (manual-upload-only, last-resort per the
  // standing Auto/emailed-first rule) directly. This WAS the AI Insights "Weekly Sales Avg"
  // reconciliation gap (owner-reported 2026-12-10, Atoka: sheet $91,427/wk vs live $87,463/wk):
  // every other field in this function had already moved on to live auto-pulled data, but this
  // one was still reading a stale manual upload as if it were current.
  const avgSales=M('sales');
  r.depositVsSalesRatio=r.depositAmt>0&&avgSales>0?r.depositAmt/avgSales:null;
  // Dynamic deposit baseline: derive from this store own history (cashless ratio varies by location)
  const allDep=ctrlL.filter(row=>row.depositAmt>0);
  const allSales=laborL.filter(row=>row.sales>0);
  let depositBaseline=0.20; // default floor
  if(allDep.length>=7&&allSales.length>=7){
    const sMap={};for(const row of allSales)sMap[dKey(row.date)]=row.sales;
    const ratios=allDep.map(row=>{const s=sMap[dKey(row.date)];return s>0?row.depositAmt/s:null;}).filter(v=>v!==null&&v>0.05&&v<=1.5);
    if(ratios.length>=5){
      ratios.sort((a,b)=>a-b);
      const med=ratios[Math.floor(ratios.length/2)];
      depositBaseline=Math.max(0.10,med-0.12); // flag if 12pts below store"s own median
    }
  }
  r.depositBaseline=(depositBaseline*100).toFixed(2)+'%';
  r.depositSuspect=r.depositVsSalesRatio!==null&&r.depositVsSalesRatio<depositBaseline;
  // T2W trend: last 2 weeks avg sales vs prior 2 weeks avg sales. Ends on the last CLOSED
  // business day (signature #4), not literal "now" — both cuts also gained an upper bound
  // (row.date<=_lastClosed6wk), since neither had one before: a logged-today row would have
  // ridden along into recentAvg uncapped even after fixing just the cutoff's start.
  const t2wCut = addD(_lastClosed6wk,-13);
  const t4wCut = addD(_lastClosed6wk,-27);
  // t2w is the same bug as avgSales above (laborL direct read) — fixed the same way, through
  // the auto-first 'sales' chain. metricSeries's resolved-day count replaces the old
  // recentRows.length/priorRows.length>=3 data-sufficiency gate.
  const t2wRange = { s: t2wCut, e: _lastClosed6wk };
  const t4wRange = { s: t4wCut, e: addD(t2wCut, -1) };
  const recentCov = Object.keys(metricSeries(ds,loc,t2wRange,'sales')).length;
  const priorCov  = Object.keys(metricSeries(ds,loc,t4wRange,'sales')).length;
  const recentAvg = metricAvg(ds,[loc],t2wRange,'sales') ?? 0;
  const priorAvg  = metricAvg(ds,[loc],t4wRange,'sales') ?? 0;
  r.t2w = (recentCov>=3 && priorCov>=3 && priorAvg>100)
    ? +((recentAvg - priorAvg) / priorAvg).toFixed(4) : null;
  // avgCheck for AI Insights — same fix: avgCheck already has its own auto-first chain
  // (metric-source.js's _avgCheckSeries, which already outranks laborRows), so M() here
  // replaces the old manual-only laborL/opsL fallback reads.
  r.avgCheck = M('avgCheck');
  r.weeklySales = avgSales * 7;
  return r;
}

function calcOpsF(p,t,om,norm){
  // norm = {oepe,tpph,kvst} — store own historical avg to use instead of targets when opsNorm enabled
  let f=1;
  // Use norm (store historical avg) if provided, else use target
  const effOepe = norm&&norm.oepe>0 ? norm.oepe : t.tOepe;
  if(p.oepe>0&&effOepe>0){if(p.oepe>effOepe+20)f*=(1+om.oepeSeverePenalty/100);else if(p.oepe>effOepe)f*=(1+om.oepePenalty/100);else f*=(1+om.oepeBonus/100);}
  if(p.kvst>0&&t.tKvst>0&&p.kvst>t.tKvst)f*=(1+om.kvstPenalty/100);
  if(p.kvsu>0&&t.tKvsu>0&&p.kvsu<t.tKvsu)f*=(1+om.kvsuPenalty/100);
  if(p.park>0&&t.tPark>0&&p.park>t.tPark)f*=(1+om.parkPenalty/100);
  const effTpph = norm&&norm.tpph>0 ? norm.tpph : t.tTpph;
  if(p.tpph>0&&effTpph>0){if(p.tpph<effTpph)f*=(1+om.tpphPenalty/100);else f*=(1+om.tpphBonus/100);}
  if(p.actVsNeed<-30)f*=(1+om.shortStaffPenalty/100);else if(p.actVsNeed>15)f*=(1+om.readyStaffBonus/100);
  return Math.max(om.opsFactorFloor/100,f);
}

// KNOWLEDGE BASE (KB_ARTICLES, KnowledgeBasePanel, InfoIcon) moved out in v6.243 -- see
// src/engine/knowledge-base.js (the ~120 KB gz of article text, loaded on first click) and
// src/components/InfoIcon.js (the tiny eager shell). Re-exported below so every importer is unchanged.

// ── Event-registry weight for the trailing/adaptive models (ae/ewma/simple) ──────────────
// dow/di forecast off an explicit LY+trend blend, so a tagged event's factor is pure added
// signal with no risk of double-counting. ae/ewma/simple are different: they fit directly to
// recent actuals, so once a MULTI-DAY event's own elevated days roll into their trailing
// windows, those models start reflecting the new reality on their own — applying the full
// event factor on top of that would double-count it. Measured directly in each model's own
// code: forecastAdaptiveEnsemble's momentum signal compares the last 14 calendar days against
// the prior 14 (clamped ±15%), its LY-adjustment signal compares 90-day windows (clamped
// ±20%), and forecastEWMA's same-weekday window holds the last 14 OCCURRENCES of that weekday
// (up to ~98 calendar days back). None of them see anything until enough event-period days
// have actually accumulated in those windows — so the gap is real and worth closing, but it
// closes itself once the event is old enough that the adaptive signals have caught up.
// _evEventAgeDays walks backward from `date` counting consecutive prior days carrying the
// SAME tag type (0 = date itself is the first tagged day) — this naturally gives 0 for a
// single-day event (holiday, sports, etc.), so this taper never changes behavior for those;
// it only ramps down a factor that's been active for many consecutive days, which in practice
// means the long-running comp_closure/own_closure events this was built for.
function _evEventAgeDays(userEvents, loc, date, type){
  const evMap = userEvents && userEvents[loc];
  if(!evMap || !type) return 0;
  let d = date, age = 0;
  while(age < 400){
    const prev = addD(d, -1);
    const tag = evMap[dKey(prev)];
    const types = tag ? ((tag.tags&&tag.tags.length) ? tag.tags.map(t=>t.type) : [tag.type||'other']) : [];
    if(!types.includes(type)) break;
    d = prev; age++;
  }
  return age;
}
// Full weight through day 14 (none of the trailing models have turned over their shortest
// window yet), linearly down to zero by day 90 (AE's LY-adjustment window and EWMA's
// same-weekday window have both substantially rotated in event-period days by then). A
// judgment call, not a backtested constant — documented here so it's easy to find and
// recalibrate against a real backtest later rather than silently drifting.
function _trailingModelEvWeight(ageDays){
  const RAMP_FULL=14, RAMP_ZERO=90;
  if(ageDays<=RAMP_FULL) return 1;
  if(ageDays>=RAMP_ZERO) return 0;
  return 1-(ageDays-RAMP_FULL)/(RAMP_ZERO-RAMP_FULL);
}

function forecastDay(loc,date,ds,settings,casc,tgt,horizon,forceModel){
  if(!ds)return{date,loc,ly:0,lyAdj:0,t2:0,t4:0,t6:0,forecast:0,actual:0,goal:0,varPct:null,pass:null,isFuture:true,opsFactor:1,wAdj:0,m1:0,m2:0,oepe:0,tpph:0,labor:0,noLYData:true};
  const t=tgt||ds.targets[loc]||DEFAULT_TARGETS[loc]||{};
  // Goal = last year grown by the store's target growth. The main pipeline computes this
  // at the bottom of the function, but the AE / EWMA / simple short-circuits above it all
  // returned `goal:0` — and since all 27 stores are assigned model 'ae', the Goal column
  // was dead for every store, always. Same formula, hoisted so every return path can use
  // it. Falls back to 0 when there is no LY, which is honest: no LY, no goal.
  const _goalOf=(ly)=>(ly>0?Math.round(ly*(1+(t.tGrowth||.05))):0);
  const anchor=(ds.lastActual&&ds.lastActual[loc])||addD(new Date(),-1);
  // isFuture: date is after the last known actual OR after today (whichever is more conservative)
  const todayStart=sodOf(new Date());
  const isFuture=date>anchor&&date>=todayStart;
  const eDt=settings.mode==='Back Test'?date:anchor;
  const _uev=settings._userEvents; // calendar day map, so store problem days are skipped as last year
  let lyRaw=fetchLY(ds.laborIdx,ds.laborRows,loc,date,_uev);
  const noLYData=lyRaw===0;
  // For new stores (<365 days history), use the ramp model instead of LY lookup
  if(noLYData&&ds&&ds.laborRows) {
    const ageDays=storeAgeDays(ds.laborRows,loc);
    if(ageDays>0&&ageDays<400) lyRaw=fetchRampSales(ds.laborRows,ds.laborIdx,loc,date,ds)||0;
  }
  // Per-store Dialed-In calibration overrides global settings
  // Only use Dialed-In calibration if explicitly enabled by user
  // Per-store DI skip: if this store is in dialedInSkipped, use default model params
  // Model assignment: use backtest-derived optimal model per store+horizon
  // forceModel (v4.195): optional override bypassing getModelAssignment entirely —
  // added so the Forecast Accuracy Report can backtest "what would DI/AE/EWMA have
  // produced for this store+date" through the SAME pipeline every other model uses,
  // without mutating localStorage/settings.dialedIn or duplicating forecast logic
  // into the report itself (which would silently drift out of sync over time as
  // this pipeline changes). undefined/omitted = fully unchanged prior behavior.
  const _assignedHorizon = horizon||'weekly';
  const _assignment = forceModel ? {model:forceModel} : getModelAssignment(loc, _assignedHorizon, settings);
  const _assignedModel = _assignment.model||'dow';
  const _diSkip=forceModel ? false : (settings.dialedInSkipped||[]).includes(loc);
  const _hasDI = !_diSkip&&settings.dialedInEnabled&&settings.dialedIn&&settings.dialedIn[loc];
  // Pre-filter to this store's rows once — AE/EWMA internally scan laborRows for
  // the matching loc on every call; using the per-store slice is identical math
  // but ~80× faster (1,539 rows vs 123k rows per call × hundreds of calls).
  const _locLaborRows = locRows(ds.laborByLoc, ds.laborRows, loc);
  // ── New Store Launch Plan short-circuit (memory/project-new-store-launch-planner.md) ──────
  // A store with a real comparable-store ramp plan (new_store_launch_plan, built by the Launch
  // Planner tool) but no usable real trading history yet — e.g. 44689/Lindsay before its
  // 2026-11-16 opening — has nothing for ANY model below to work from: ae/ewma/simple/dow/di all
  // key off `_locLaborRows`, which is empty, so every one of them returns 0 or falls through.
  // `fetchRampSales` above only ever substitutes a LY figure (65% of district DOW average) and
  // only once `ageDays>0`, which a store with zero rows never reaches — so without this, a
  // genuinely-ramp-modeled store (real $/week assumption, real day-of-week shape from its real
  // predecessor) silently showed 0 everywhere Monthly Projections/Forecast Accuracy/etc. read it.
  // Checked BEFORE the model dispatch below (a model "trained" on too little real history is
  // meaningless regardless of which one the store happens to be assigned).
  //
  // GRADUATION (2026-12-10, Calloway dispatch — graduated hand-off, not a binary one): the
  // original gate was `_locLaborRows.length===0` — the INSTANT the store had even one real row,
  // this short-circuit stopped firing and every date fell straight to the model dispatch below.
  // For an unassigned new store (no DEFAULT_MODEL_ASSIGNMENTS entry, no backtest possible yet)
  // that dispatch lands on `getModelAssignment`'s own `dow` fallback, whose `lyRaw` comes from
  // `fetchRampSales` — the SAME crude "65% of district DOW average" placeholder this engine's
  // own file header (new-store-ramp.js) calls out as "wrong for Lindsay". Worse, `forecastSimple`
  // below (the house's Simple-wins trailing model) itself refuses to run under 14 real trailing
  // days ("not enough trailing history to be simple-proven") — so a store that graduated at 1
  // real day got handed off to neither the ramp model nor a real Simple forecast for its first
  // ~3 weeks, just the crude district-average fallback.
  // Fix: stay on the launch plan — blending toward the real Simple trailing forecast as real
  // history accumulates — through a real graduation window, not a single row. `LAUNCH_GRADUATION_DAYS`
  // reuses the Simple family's own heaviest-weighted window (T3W, smart-targets.js's
  // `weightedRecencyProjection`, weight 0.5) as full graduation, not an invented number; blending
  // only starts once `forecastSimple` itself has enough (its own 14-day gate) to speak at all —
  // before that, this still returns the pure ramp figure, identical to the original behavior.
  // Still gated to exactly the dates the Launch Planner's own model actually covers
  // (`ds.launchPlanByLoc[loc][date]` — no entry past the plan's own `maxDays` window) and to a
  // store with no real LY to speak of (`noLYData` — true for virtually all of a new store's first
  // year regardless of ageDays, since `fetchLY`'s literal year-ago lookup has nothing to find) —
  // every other store (no launchPlanByLoc entry at all) is completely unaffected either way.
  //
  // BUG FOUND + FIXED 2026-12-15 (Calloway, owner-flagged live on 44689/Lindsay's January 2027
  // numbers — see memory/finding-launch-plan-graduation-date-aware-2026-12-15.md): `_rampAgeDays`
  // used to be `storeAgeDays(ds.laborRows||[], loc)` alone — the store's real age AS OF TODAY,
  // computed ONCE per forecastDay call and applied to whichever `date` is being forecast. That's
  // fine for a NEAR-TERM target (forecasting tomorrow, or next week) — "today's real age" and
  // "this target date's real age" are the same thing. It silently breaks for a FAR-FUTURE target:
  // once today's real age crosses LAUNCH_GRADUATION_DAYS (e.g. Lindsay/44689 at ~29 real days as
  // of 2026-12-15), EVERY future date — including ones 2+ months out that `new_store_launch_plan`
  // explicitly models (the table covers a full year past open, not just the near term) — fell
  // through to the live model dispatch, which for a store this young has only a few weeks of real
  // trailing data to extrapolate months forward from. Measured live: January 2027's month total
  // collapsed to $16,584 (~$535/day) this way, against a real early-ramp run rate the owner
  // measured at $8-9k/day and the launch plan's own (ignored) January curve summing to ~$233k.
  // Fix: graduation answers "is TODAY's real trailing data a better basis for THIS target date
  // than the launch plan's modeled curve" — true only when the target date is close enough to
  // today that real recent data is directly relevant. A date more than LAUNCH_GRADUATION_DAYS
  // away from today can't be informed by today's handful of real trailing weeks either way, so it
  // stays on the launch plan's own curve (pure ramp, no blend) regardless of how old the store has
  // become in real calendar time. Dates within the window keep the exact prior behavior (and the
  // existing dispatch-launch-plan-graduation-2026-12-10 tests, which all use near-term targets,
  // pass unchanged) — this only changes the FAR-future case that was never covered before.
  const LAUNCH_GRADUATION_DAYS = 21; // T3W — Simple's heaviest-weighted, shortest trailing window
  const _launchPlanDay = ds.launchPlanByLoc && ds.launchPlanByLoc[loc] && ds.launchPlanByLoc[loc][dKey(date)];
  const _daysFromToday = Math.round((sodOf(date) - sodOf(new Date())) / 864e5);
  const _rampAgeDays = _launchPlanDay
    ? (_daysFromToday > LAUNCH_GRADUATION_DAYS ? 0 : storeAgeDays(ds.laborRows || [], loc))
    : 0;
  if (_launchPlanDay && noLYData && _rampAgeDays < LAUNCH_GRADUATION_DAYS) {
    const _lpRampVal = Math.round(_launchPlanDay.effective);
    // Blend toward the real Simple trailing forecast as real history accumulates. forecastSimple
    // itself returns null under 14 real trailing days, so days 0-13 are always pure ramp
    // regardless of `_rampWeight` below; days 14-20 blend; day 21+ has already fallen out of this
    // branch entirely (graduated to the normal model dispatch, same as every established store).
    const _lpSimple = _rampAgeDays > 0 ? forecastSimple(_locLaborRows, loc, date, sodOf(date)) : null;
    const _rampWeight = (_lpSimple && _lpSimple.sales > 0)
      ? Math.max(0, 1 - _rampAgeDays / LAUNCH_GRADUATION_DAYS) : 1;
    const _lpVal = (_rampWeight < 1)
      ? Math.round(_lpRampVal * _rampWeight + _lpSimple.sales * (1 - _rampWeight))
      : _lpRampVal;
    const _lpFut = date > sodOf(new Date());
    const _lpAct = _lpFut ? 0 : (fetchRow(_qsrActIdx(ds), loc, date, 'sales') || 0);
    const _lpVarPct = _lpAct > 0 ? (_lpAct - _lpVal) / _lpAct : null;
    const _lpPass = _lpVarPct !== null ? Math.abs(_lpVarPct) <= (settings.tolerance || 5) / 100 : null;
    return {
      date, loc, forecast: _lpVal, ly: 0, lyAdj: _lpVal, t2: 0, t4: 0, t6: 0,
      actual: _lpAct,
      // goal = forecast, not _goalOf(lyRaw) — there's no real prior year to grow from for a
      // brand-new store; the launch plan's (blended) own projection IS the target.
      goal: _lpVal,
      varPct: _lpVarPct, pass: _lpPass, isFuture: _lpFut, opsFactor: 1, wAdj: 0, m1: _lpVal, m2: _lpVal,
      oepe: _lpFut ? 0 : (metricDaily(ds, loc, date, 'oepe') || 0),
      tpph: _lpFut ? 0 : (metricDaily(ds, loc, date, 'tpph') || 0),
      labor: _lpFut ? 0 : (metricDaily(ds, loc, date, 'laborPct') || 0),
      actualGC: 0, forecastGC: 0, lyGC: 0, noLYData: true,
      modelUsed: _rampWeight < 1 ? 'launch-plan-blend' : 'launch-plan',
    };
  }
  // ── Enhancement 5: Event Registry ────────────────────────────────────────
  // Hoisted above the ae/ewma/simple short-circuits (was previously only computed in the
  // dow/di pipeline further below) so every model path can see a tagged event — see
  // _trailingModelEvWeight's comment for why ae/ewma/simple get a tapered version instead of
  // the full factor dow/di use unchanged.
  const _dk = dKey(date);
  const _evTag = settings._userEvents && settings._userEvents[loc] && settings._userEvents[loc][_dk];
  const _evFactor = (()=>{
    if(!_evTag || !settings.useEventRegistry) return 0;
    // A canceled/postponed event drops its lift entirely (editability, Notes 46).
    if(_evTag.status==='canceled'||_evTag.status==='postponed') return 0;
    const types = (_evTag.tags&&_evTag.tags.length)
      ? _evTag.tags.map(t=>t.type) : [_evTag.type||'other'];
    // 1) Event Impact Registry (Notes 47) — the MEASURED, curated per-store × event-type value wins.
    // For sports, pick home vs away from the label; other types use the single home_impact.
    const reg = _EVENT_IMPACT[String(loc).replace(/^0+/,'')];
    if(reg){
      const label=String(_evTag.label||'');
      const away=/\(away\)/i.test(label), home=/\(home\)/i.test(label);
      const rv = types.map(t=>{ const e=reg[t]; if(!e)return null;
        if(t==='sports') return _stIsNum(away?e.away:home?e.home:e.home)?(away?e.away:e.home):null;
        return _stIsNum(e.home)?e.home:null; }).filter(v=>v!=null);
      if(rv.length) return Math.max(-0.25, Math.min(0.25, rv.reduce((a,b)=>a+b,0)/rv.length));
    }
    // 2) Learned historical impact (data-driven), when present.
    const factors = (settings._eventFactors && settings._eventFactors[loc]) || {};
    const learned = types.map(t=>factors[t]??0).filter(v=>v!==0);
    if(learned.length) return learned.reduce((a,b)=>a+b,0)/learned.length;
    // 3) Stored expected impact on the event record: manual expectedSalesDelta, else magnitude×daypart weight.
    const stored = (_stIsNum(_evTag.expectedSalesDelta) && _evTag.expectedSalesDelta!==0)
      ? _evTag.expectedSalesDelta
      : (_evTag.impact ? impactWeight(_evTag.impact) : 0);
    return Math.max(-0.25, Math.min(0.25, stored||0));
  })();
  // Age keyed off the first tag type present (realistically there's only ever one tag type
  // per store-day — see the comment on _evEventAgeDays). Full weight for dow/di (unchanged
  // behavior); tapered for ae/ewma/simple, applied at each of their own return points below.
  const _evAgeType = _evTag ? ((_evTag.tags&&_evTag.tags.length) ? _evTag.tags[0].type : (_evTag.type||'other')) : null;
  const _evTrailingWeight = _evTag ? _trailingModelEvWeight(_evEventAgeDays(settings._userEvents, loc, date, _evAgeType)) : 1;
  // Route new models: Adaptive Ensemble and EWMA short-circuit here
  if(_assignedModel==='ae'){
    const _aeFcst=forecastAdaptiveEnsemble(_locLaborRows,ds.laborIdx,loc,date,settings&&settings._aeStrictParams,settings&&settings._userEvents);
    if(_aeFcst&&_aeFcst>0){
      const _aeAct=(()=>{const rr=_locLaborRows.filter(r=>r.date instanceof Date&&Math.abs(r.date-date)<86400000&&!r.isPeriodSummary);return rr.length?rr[0].sales:0;})()||fetchRow(_qsrActIdx(ds),loc,date,'sales');
      // WAS: fetchRow(ds.opsIdx/ds.ctrlIdx) — raw ds.opsRows / ds.ctrlRows, i.e. the
      // MANUAL uploads only. That violates the standing auto-first rule and is why the
      // Forecast Table showed '—' for OEPE / TPPH / Labor% on recent days: those days are
      // served by Glimpse and the DAR, which the raw read cannot see. Not an edge case —
      // all 27 stores are assigned weekly:{model:'ae'}, so this branch IS the universal
      // path for that table. metricDaily resolves auto-first per day, and for laborPct it
      // matters twice over: the chain puts glimpseRows FIRST because pre-2026-08-03
      // ctrlRows.laborPct holds the wrong (Actual, not Punched) value — so the raw read
      // could also show a known-wrong number, not just a blank.
      // The 'simple' branch below already did this correctly.
      const _aeIsFuture=date>sodOf(new Date());
      // #178 item 4: t2/t4/t6 used to be set to the raw dollar forecast (Math.round(_aeFcst))
      // instead of a YOY trend RATIO, which is what every other model path puts there and what
      // ForecastRow's "T2W/T6W — YOY Sales%" cells render as (r.t2*100).toFixed(2)+'%'. Since
      // all 27 stores are assigned model 'ae', this made every store's T2W/T6W column show a
      // ~$10k-40k daily forecast × 100 as a "percent" — a 6-7 digit garbage number the owner
      // reported as "xxxxxxx.xx%". Now computed the same way the engineered/dow path does.
      const _aeT2=getDOWTrend(ds.laborIdx,loc,date,eDt,1,2,_uev), _aeT4=getDOWTrend(ds.laborIdx,loc,date,eDt,3,4,_uev), _aeT6=getDOWTrend(ds.laborIdx,loc,date,eDt,5,6,_uev);
      // Tagged-event adjustment, tapered — see _trailingModelEvWeight. AE's own trailing
      // signals (momentum/LY-adjustment) only partially see a just-started event, so a fresh
      // tag still needs this; an old one is already reflected in _aeFcst on its own.
      const _aeEvFactor = _evFactor * _evTrailingWeight;
      const _aeAdjFcst = _aeFcst * (1 + _aeEvFactor);
      // #178 item 4: `pass` was hardcoded null in this branch, and since all 27 real stores
      // are assigned model 'ae', the Forecast Table's Pass Rate was UNCONDITIONALLY 0% for
      // every store, every range — not a legitimate "this store is missing its forecast"
      // reading, a value that could structurally never be anything else. varPct was already
      // computed correctly here; pass just never got derived from it. Same tolerance formula
      // the engineered/dow path already uses below.
      const _aeVarPct=_aeAct>0?(_aeAct-Math.round(_aeAdjFcst))/_aeAct:null;
      const _aePass=_aeVarPct!==null?Math.abs(_aeVarPct)<=(settings.tolerance||5)/100:null;
      return{date,loc,forecast:Math.round(_aeAdjFcst),ly:lyRaw,lyAdj:Math.round(_aeAdjFcst),t2:_aeT2,t4:_aeT4,t6:_aeT6,_evFactor:_aeEvFactor,actual:_aeAct,goal:_goalOf(lyRaw),varPct:_aeVarPct,pass:_aePass,isFuture:_aeIsFuture,opsFactor:1,wAdj:0,m1:Math.round(_aeAdjFcst),m2:Math.round(_aeAdjFcst),
        oepe:_aeIsFuture?0:(metricDaily(ds,loc,date,'oepe')||0),tpph:_aeIsFuture?0:(metricDaily(ds,loc,date,'tpph')||0),labor:_aeIsFuture?0:(metricDaily(ds,loc,date,'laborPct')||0),
        actualGC:_aeAct>0?(()=>{const rr=_locLaborRows.filter(r=>r.date instanceof Date&&Math.abs(r.date-date)<86400000);return rr.length?rr[0].gc||0:0;})():0,forecastGC:0,lyGC:0,
        noLYData:!lyRaw,modelUsed:'ae'};
    }
  }
  if(_assignedModel==='ewma'){
    const _ewmaFcst=forecastEWMA(_locLaborRows,ds.laborIdx,loc,date);
    if(_ewmaFcst&&_ewmaFcst>0){
      const _ewmaAct=(()=>{const rr=_locLaborRows.filter(r=>r.date instanceof Date&&Math.abs(r.date-date)<86400000&&!r.isPeriodSummary);return rr.length?rr[0].sales:0;})()||fetchRow(_qsrActIdx(ds),loc,date,'sales');
      // Same raw-read bug as the AE branch above — resolved auto-first via metricDaily.
      const _ewmaIsFuture=date>sodOf(new Date());
      // Same fix as the AE branch above — t2/t4/t6 are YOY trend ratios, not dollars.
      const _ewT2=getDOWTrend(ds.laborIdx,loc,date,eDt,1,2,_uev), _ewT4=getDOWTrend(ds.laborIdx,loc,date,eDt,3,4,_uev), _ewT6=getDOWTrend(ds.laborIdx,loc,date,eDt,5,6,_uev);
      // Tagged-event adjustment, tapered — see _trailingModelEvWeight / the AE branch above.
      const _ewEvFactor = _evFactor * _evTrailingWeight;
      const _ewAdjFcst = _ewmaFcst * (1 + _ewEvFactor);
      // Same Pass Rate fix as the AE branch above — pass derived from the already-correct varPct.
      const _ewVarPct=_ewmaAct>0?(_ewmaAct-Math.round(_ewAdjFcst))/_ewmaAct:null;
      const _ewPass=_ewVarPct!==null?Math.abs(_ewVarPct)<=(settings.tolerance||5)/100:null;
      return{date,loc,forecast:Math.round(_ewAdjFcst),ly:lyRaw,lyAdj:Math.round(_ewAdjFcst),t2:_ewT2,t4:_ewT4,t6:_ewT6,_evFactor:_ewEvFactor,actual:_ewmaAct,goal:_goalOf(lyRaw),varPct:_ewVarPct,pass:_ewPass,isFuture:date>sodOf(new Date()),opsFactor:1,wAdj:0,m1:Math.round(_ewAdjFcst),m2:Math.round(_ewAdjFcst),
        oepe:_ewmaIsFuture?0:(metricDaily(ds,loc,date,'oepe')||0),tpph:_ewmaIsFuture?0:(metricDaily(ds,loc,date,'tpph')||0),labor:_ewmaIsFuture?0:(metricDaily(ds,loc,date,'laborPct')||0),
        actualGC:0,forecastGC:0,lyGC:0,noLYData:false,modelUsed:'ewma'};
    }
  }
  if(_assignedModel==='simple'){
    // Anchor to the START of `date` (not eDt) so the trailing windows never see the
    // day being forecast or anything after it — strictly leak-free, so any backtest
    // win is credible. windowRate normalizes rows to midnight, so a start-of-day
    // bound cleanly excludes the target day itself.
    const _sf=forecastSimple(_locLaborRows,loc,date,sodOf(date));
    if(_sf&&_sf.sales>0){
      // Tagged-event adjustment, tapered — see _trailingModelEvWeight / the AE branch above.
      // Sales only, matching the dow/di path (which doesn't apply _evFactor to forecastGC either).
      const _spEvFactor = _evFactor * _evTrailingWeight;
      const _sVal=Math.round(_sf.sales*(1+_spEvFactor));
      const _sFut=date>sodOf(new Date());
      const _sAct=!_sFut?((()=>{const rr=_locLaborRows.filter(r=>r.date instanceof Date&&Math.abs(r.date-date)<86400000&&!r.isPeriodSummary);return rr.length?rr[0].sales:0;})()||fetchRow(_qsrActIdx(ds),loc,date,'sales')):0;
      const _sActGC=!_sFut?((()=>{const rr=_locLaborRows.filter(r=>r.date instanceof Date&&Math.abs(r.date-date)<86400000&&!r.isPeriodSummary);return rr.length?(rr[0].gc||0):0;})()||fetchRow(_qsrActIdx(ds),loc,date,'gc')):0;
      // Same fix as the AE/EWMA branches above — t2/t4/t6 are YOY trend ratios, not dollars.
      const _spT2=getDOWTrend(ds.laborIdx,loc,date,eDt,1,2,_uev), _spT4=getDOWTrend(ds.laborIdx,loc,date,eDt,3,4,_uev), _spT6=getDOWTrend(ds.laborIdx,loc,date,eDt,5,6,_uev);
      // Same Pass Rate fix as the AE/EWMA branches above — pass derived from the already-correct varPct.
      const _spVarPct=_sAct>0?(_sAct-_sVal)/_sAct:null;
      const _spPass=_spVarPct!==null?Math.abs(_spVarPct)<=(settings.tolerance||5)/100:null;
      return{date,loc,forecast:_sVal,ly:lyRaw,lyAdj:_sVal,t2:_spT2,t4:_spT4,t6:_spT6,_evFactor:_spEvFactor,
        actual:_sAct,goal:_goalOf(lyRaw),varPct:_spVarPct,pass:_spPass,isFuture:_sFut,opsFactor:1,wAdj:0,m1:_sVal,m2:_sVal,
        oepe:_sFut?0:(metricDaily(ds,loc,date,'oepe')||0),tpph:_sFut?0:(metricDaily(ds,loc,date,'tpph')||0),labor:_sFut?0:(metricDaily(ds,loc,date,'laborPct')||0),
        actualGC:_sActGC,forecastGC:Math.round(_sf.gc||0),lyGC:0,noLYData:!lyRaw,modelUsed:'simple'};
    }
    // thin history → fall through to the engineered dow pipeline below
  }
  const cal = (_assignedModel==='di'&&_hasDI) ? settings.dialedIn[loc] : null;
  const tw = cal ? {t2:cal.t2,t4:cal.t4||.25,t6:cal.t6} : (settings.trendWeights||{t2:.5,t4:.3,t6:.2});
  const calOpsMult = cal ? cal.opsMult : 1.0;
  const calLyW = (cal&&cal.lyW!=null) ? cal.lyW : 1.0; // LY weight from calibration
  // lyW blend: when calibration lyW < 1.0, blend store LY with district DOW avg
  // This helps distorted-LY stores (new openings, grand-opening year) forecast more accurately
  let lyAdj=lyRaw;
  if(calLyW<0.999&&lyRaw>0) {
    const _dow=date.getDay();
    const _locOrg = getStoreOrg(loc); // segment by org: FL stores compare to FL, OK to OK
    const _distRows=(ds.laborRows||[]).filter(r=>r.loc!==loc&&r.sales>0&&dowOf(r.date)===_dow
      &&Math.abs(r.date.getTime()-addD(date,-364).getTime())<30*864e5
      &&getStoreOrg(r.loc)===_locOrg); // same org only
    const _distAvg=_distRows.length?_distRows.reduce((a,r)=>a+r.sales,0)/_distRows.length:lyRaw;
    lyAdj=lyRaw*calLyW+_distAvg*(1-calLyW);
  }
  const t2=getDOWTrend(ds.laborIdx,loc,date,eDt,1,2,_uev);
  const t4=getDOWTrend(ds.laborIdx,loc,date,eDt,3,4,_uev);
  const t6=getDOWTrend(ds.laborIdx,loc,date,eDt,5,6,_uev);
  const _globalTrend=t2*tw.t2+t4*tw.t4+t6*tw.t6;
  // DOW-specific trend: how is THIS weekday performing YOY vs all-DOW trend?
  const _dowSpecific=getDOWSpecificTrend(ds.laborIdx,loc,date.getDay(),eDt,settings.weeksBack||6,_uev);
  // Blend: 65% global trend, 35% DOW-specific (when available)
  const wTrend=_dowSpecific!==null ? _globalTrend*0.65+_dowSpecific*0.35 : _globalTrend;
  const p=compute6wk(loc,ds,settings.weeksBack||6);
  // calOpsMult scales the ops INFLUENCE (deviation from 1.0), not the raw factor.
  // opsMult=1.0 = normal, 0.5 = half the ops signal, 0.0 = ignore ops entirely.
  // Ops normalization: use store own historical avg as baseline if enabled
  const _opsNormEnabled = settings.opsNorm && (settings.opsNormByStore?.[loc]!==false);
  const _opsNorm = _opsNormEnabled ? {
    oepe: p.oepe||0,   // current 6-wk rolling avg IS the store normal
    tpph: p.tpph||0,
    kvst: p.kvst||0,
  } : null;
  const _rawOpsF=calcOpsF(p,t,settings.opsMults||DEF_SETTINGS.opsMults,_opsNorm);
  const opsFactor=1+((_rawOpsF-1)*calOpsMult);
  const wAdj=getWxAdj(ds.weatherIdx,loc,date,settings.weather,settings.useEmpirical?settings.empiricalWeather:null,ds);
  const m1=lyAdj*(1+t6);const m2=lyAdj*(1+wTrend);
  // Holiday awareness: adjust LY baseline for known holiday impact
  const holidayInfo = isHoliday(date);
  // Only apply LY holiday correction if the -364 date was actually used as LY baseline.
  // If fetchLY excluded it (it was a holiday), no correction needed — LY is already clean.
  const _ly364 = addD(date,-364);
  const _ly364IsHoliday = !!isHoliday(_ly364);
  const _ly364IsExcluded = _ly364IsHoliday || !!(settings._userEvents&&settings._userEvents[loc]&&settings._userEvents[loc][dKey(_ly364)]);
  const lyHolidayInfo = _ly364IsExcluded ? null : isHoliday(_ly364);
  // If TODAY is a holiday but LY was not (or different holiday), adjust LY up
  // If LY was a holiday but today is not, adjust LY down
  const holidayLyAdj = (()=>{
    if(holidayInfo&&lyHolidayInfo&&holidayInfo.label===lyHolidayInfo.label) return 1; // same holiday, use LY as-is
    if(holidayInfo&&!lyHolidayInfo) return getHolidayAdj(date,loc,_locLaborRows); // today is holiday, LY was not → expect lower
    if(!holidayInfo&&lyHolidayInfo) return 1/Math.max(0.3,getHolidayAdj(addD(date,-364),loc,_locLaborRows)); // LY was holiday, today not → LY underestimates
    return 1;
  })();
  const lyAdjH = lyAdj * holidayLyAdj;
  // ── Enhancement 1: Trend Integration ─────────────────────────────────────
  // wTrend is already computed above (65% global + 35% DOW-specific)
  const _trendAlpha = settings.trendAlpha ?? 0.30;
  const trendFactor = settings.useTrendInForecast !== false
    ? Math.max(-0.15, Math.min(0.15, wTrend * _trendAlpha)) // clamped ±15%
    : 0;
  // _evFactor (and _evTag/_dk) is now computed once, above, before the ae/ewma/simple
  // short-circuits — this dow/di path keeps using the same full (untapered) value it always
  // has; only ae/ewma/simple get the tapered version, applied at their own return points.
  // ── Enhanced primary forecast (LY model + trend + event adj) ─────────────
  const _plusFrac = effectivePlusUp(loc,settings)/100;
  const forecast = Math.round(lyAdjH * opsFactor * (1+wAdj) * (1+trendFactor) * (1+_evFactor) * (1+_plusFrac));
  const isHol = !!holidayInfo;
  if(settings.cascade&&isFuture&&casc)casc[loc+'_'+dKey(date)]=forecast;
  // Auto-first: manual Operations Report actual, else the auto-synced DAR (qsrActSummaryRows).
  const actual=!isFuture?(fetchRow(ds.laborIdx,loc,date,'sales')||fetchRow(_qsrActIdx(ds),loc,date,'sales')):0;
  const goal=lyAdjH*(1+(t.tGrowth||.05));
  const varPct=actual>0?(actual-forecast)/actual:null;
  const pass=varPct!==null?Math.abs(varPct)<=(settings.tolerance||5)/100:null;
  const oRow=fetchRow(ds.opsIdx,loc,date);const cRow=fetchRow(ds.ctrlIdx,loc,date);
  // Daypart forecast (from 3 Peaks data if available)
  const dayparts=isFuture?forecastDayparts(loc,date,ds,settings):null;
  const actualGC = !isFuture ? (fetchRow(ds.laborIdx, loc, date, 'gc')||fetchRow(_qsrActIdx(ds),loc,date,'gc')) : 0;
  const lyGC     = (isStoreProblemDay(settings._userEvents,loc,addD(date,-364))&&fetchGC(ds.laborIdx,ds.laborRows,loc,date,settings._userEvents)) || fetchRow(ds.laborIdx, loc, addD(date,-364), 'gc') || fetchRow(_qsrActIdx(ds),loc,addD(date,-364),'gc') || 0;
  const forecastGC = lyGC>0 ? Math.round(lyGC*(1+(t.tGrowth||.05))*(opsFactor)) : 0;
  // ── Enhancement 2: GC × AvgCheck parallel model (must be after lyGC is declared) ─
  const lyAvgCheck = lyGC > 0 && lyRaw > 0 ? lyRaw / lyGC : 0;
  const lyAdjHgc   = lyGC * holidayLyAdj;
  const forecastGC_gca = lyAdjHgc * opsFactor * (1+wAdj) * (1+trendFactor) * (1+_evFactor);
  const forecastGCA = lyAvgCheck > 0
    ? Math.round(forecastGC_gca * lyAvgCheck * (1+_plusFrac)) : 0;
  return{date,loc,ly:lyRaw,lyAdj,t2,t4,t6,wTrend,m1,m2,forecast,forecastGCA,trendFactor,_evFactor,actual,goal,varPct,pass,isFuture,noLYData,
    opsFactor,wAdj,actualGC,lyGC,forecastGC,
    isHol, holiday:holidayInfo, holidayLyAdj,
    // Auto-first per-day metrics (manual Ops/Controls → Daily Glimpse) via the shared resolver,
    // so completed days that only have auto-synced data still populate. Fall back to the 6-wk avg.
    oepe:isFuture?p.oepe:(metricDaily(ds,loc,date,'oepe')||p.oepe),
    tpph:isFuture?p.tpph:(metricDaily(ds,loc,date,'tpph')||p.tpph),
    labor:isFuture?p.laborPct:(metricDaily(ds,loc,date,'laborPct')||p.laborPct),
    dayparts,
    // modelUsed (v4.195): distinguishes a genuinely DI-calibrated result (cal
    // was non-null, real settings.dialedIn[loc] data applied) from a silent
    // fallback to default trend weights when DI was requested/assigned but
    // this store has no calibration on file. Previously only the AE/EWMA
    // short-circuit branches set this; the main pipeline never did.
    modelUsed: cal ? 'di' : (_assignedModel==='dow'||_assignedModel==='simple' ? 'dow' : _assignedModel)};
}

// Dispatch #41 step 4 — give a red Model Health grade a real consequence. When the canonical
// modelHealthScore() grades a store red ("Needs Attention"), the store's DISPLAYED default
// projection switches to the Simple/trailing model (T3M/T6W/T3W median — forecastDay's 'simple'
// branch) instead of whatever engineered model triggered the red grade. That family is the one
// this project's own v4.483 27-store backtest already proved most robust, so it's the reasonable
// fallback rather than continuing to display a model the health score just said not to trust.
// Scoped deliberately narrow: this only picks forecastDay's forceModel argument for the two range
// functions below, which is what feeds the store's displayed projection (store-analytics.js's
// StoreDash). It does NOT touch getModelAssignment, saveModelOverride, or any Model Assignment
// backtest/override data — a caller that explicitly passes its own forceModel (the Forecast
// Accuracy Report, backtest.js) bypasses getModelAssignment entirely already and never reaches
// this gate. Computed ONCE per range call (not per day) — modelHealthScore does an O(rows) scan,
// and a display range can cover many days.
function _redGateForceModel(loc,ds,settings){
  const h=modelHealthScore(loc,ds,settings);
  return (h&&h.grade&&h.grade.label==='Needs Attention')?'simple':undefined;
}

function forecastRange(loc,startDate,endDate,ds,settings){
  const t=ds?ds.targets[loc]||DEFAULT_TARGETS[loc]||{}:DEFAULT_TARGETS[loc]||{};
  const casc={};const days=[];
  const _fm=_redGateForceModel(loc,ds,settings);
  let cur=new Date(startDate);
  while(cur<=endDate){days.push(forecastDay(loc,new Date(cur),ds,settings,casc,t,undefined,_fm));cur=addD(cur,1);}
  return days;
}

// Async chunked version — used by StoreDash to prevent UI freeze on long ranges
function forecastRangeAsync(loc,startDate,endDate,ds,settings,onChunk,onDone){
  const t=ds?ds.targets[loc]||DEFAULT_TARGETS[loc]||{}:DEFAULT_TARGETS[loc]||{};
  const casc={};
  const _fm=_redGateForceModel(loc,ds,settings);
  const dates=[];let cur=new Date(startDate);
  while(cur<=endDate){dates.push(new Date(cur));cur=addD(cur,1);}
  const CHUNK=14;let i=0;const results=[];
  function processChunk(){
    const end=Math.min(i+CHUNK,dates.length);
    for(;i<end;i++) results.push(forecastDay(loc,dates[i],ds,settings,casc,t,undefined,_fm));
    if(onChunk) onChunk([...results],i,dates.length);
    if(i<dates.length) setTimeout(processChunk,0);
    else if(onDone) onDone(results);
  }
  setTimeout(processChunk,0);
}


// Per-store plus-up: store override > patch override > global
function effectivePlusUp(loc, settings) {
  const byStore = settings.plusUpByStore||{};
  if(byStore[loc]!=null) return byStore[loc];
  // Check patch override
  const byPatch = settings.plusUpByPatch||{};
  const patches = settings.supervisorGroups||{};
  for(const [patch,ids] of Object.entries(patches)) {
    if(ids.includes(loc)&&byPatch[patch]!=null) return byPatch[patch];
  }
  return settings.plusUp||0;
}

// MULTI-MODEL FORECAST ENGINE
// 4 independent projection methods + ensemble
function forecastModels(loc, date, ds, settings) {
  const t = ds ? ds.targets[loc]||DEFAULT_TARGETS[loc]||{} : DEFAULT_TARGETS[loc]||{};
  const casc = {};

  // Model 1: Composite (current engine — LY + trend + ops + weather)
  const m1 = forecastDay(loc, date, ds, settings, casc, t);

  // Model 2: Pure Trend (LY + T2/T6 blend, no ops factor, no weather)
  const pureTrend = (() => {
    const {lyAdj,t2,t6,wTrend} = m1;
    const fc = lyAdj*(1+wTrend)*(1+effectivePlusUp(loc,settings)/100);
    return {forecast:Math.round(fc), name:'Trend-Only', key:'m2'};
  })();

  // Model 3: Momentum (exponential decay weighting of last 8 weeks actual)
  const momentum = (() => {
    if(!ds||!ds.laborRows) return null;
    const dow = date.getDay();
    const recent = ds.laborRows
      .filter(r=>r.loc===loc&&r.date<date&&r.date.getDay()===dow&&r.sales>0&&!r.isPeriodSummary)
      .sort((a,b)=>b.date-a.date).slice(0,8);
    if(recent.length<3) return null;
    let wtSum=0, wSum=0;
    recent.forEach((r,i)=>{const w=Math.exp(-0.3*i);wtSum+=r.sales*w;wSum+=w;});
    const fc = (wtSum/wSum)*(1+effectivePlusUp(loc,settings)/100);
    return {forecast:Math.round(fc), name:'Momentum', key:'m3'};
  })();

  // Model 4: DOW Linear Regression (12-week same-DOW trendline)
  const regression = (() => {
    if(!ds||!ds.laborRows) return null;
    const dow = date.getDay();
    const pts = ds.laborRows
      .filter(r=>r.loc===loc&&r.date<date&&r.date.getDay()===dow&&r.sales>0&&!r.isPeriodSummary)
      .sort((a,b)=>a.date-b.date).slice(-12);
    if(pts.length<5) return null;
    const n=pts.length;
    const xs=pts.map((_,i)=>i), ys=pts.map(r=>r.sales);
    const xMean=xs.reduce((a,v)=>a+v,0)/n, yMean=ys.reduce((a,v)=>a+v,0)/n;
    const slope=xs.reduce((a,x,i)=>a+(x-xMean)*(ys[i]-yMean),0)/xs.reduce((a,x)=>a+(x-xMean)**2,0);
    const intcpt=yMean-slope*xMean;
    const fc=(intcpt+slope*n)*(1+effectivePlusUp(loc,settings)/100);
    return {forecast:Math.round(Math.max(fc,0)), name:'Regression', key:'m4'};
  })();

  // Ensemble: equal-weight blend of available models
  const avail = [m1.forecast, pureTrend.forecast, momentum?.forecast, regression?.forecast].filter(Boolean);
  const ensemble = {forecast:Math.round(avail.reduce((a,v)=>a+v,0)/avail.length), name:'Ensemble', key:'ens'};

  return {composite:m1, pureTrend, momentum, regression, ensemble,
    allModels:[
      {key:'m1',name:'Composite',forecast:m1.forecast,desc:'LY + trend + ops + weather'},
      {key:'m2',name:'Trend-Only',forecast:pureTrend.forecast,desc:'LY anchor + weighted trend, no ops/weather'},
      {key:'m3',name:'Momentum',forecast:momentum?.forecast,desc:'Exponential decay weighting of last 8 same-DOW actuals'},
      {key:'m4',name:'Regression',forecast:regression?.forecast,desc:'12-week same-DOW linear regression'},
      {key:'ens',name:'Ensemble',forecast:ensemble.forecast,desc:'Equal blend of all available models'},
    ]};
}

// Track model accuracy to find most reliable per store
function modelAccuracy(loc, ds, settings, weeksBack) {
  if(!ds||!ds.laborRows) return {};
  const wb = weeksBack||(settings&&settings.weeksBack)||6;
  const cut = new Date(Date.now()-wb*7*86400000);
  const actuals = ds.laborRows.filter(r=>r.loc===loc&&r.date>=cut&&r.sales>0);
  if(actuals.length<5) return {};

  const scores = {m1:[],m2:[],m3:[],m4:[],ens:[]};
  for(const row of actuals) {
    const models = forecastModels(loc, row.date, ds, settings);
    for(const m of models.allModels) {
      if(m.forecast>0) {
        const err = Math.abs(row.sales - m.forecast)/row.sales*100;
        scores[m.key].push(err);
      }
    }
  }

  const result = {};
  for(const [k,errs] of Object.entries(scores)) {
    if(errs.length>=3) {
      const mape = errs.reduce((a,v)=>a+v,0)/errs.length;
      result[k] = {mape:+mape.toFixed(1), n:errs.length, accuracy:+Math.max(0,100-mape).toFixed(1)};
    }
  }
  const best = Object.entries(result).sort((a,b)=>a[1].mape-b[1].mape)[0];
  result._best = best?best[0]:null;
  return result;
}

// ── DI Use/No-Use Recommendation Engine ──────────────────────────────────────
// Returns {label, color, bg, border, detail} based on per-store MAPE profile
function getDIRecommendation(r) {
  if(!r||r.mape==null) return null;
  const m6=r.mape6w??r.mape, m4=r.mape4w??m6, m2=r.mape2w??m4, m1=r.mape1w;
  const improving = m2<m4 && m4<=m6+0.5;           // getting better toward present
  const degrading  = m2>m4+0.8 || m2>m6+1.5;        // getting worse recently
  const veryLow    = Math.min(m6,m4,m2) < 5.5;
  const highErr    = Math.min(m6,m4,m2) > 11;
  const stable     = Math.abs(m6-m2) < 1.2;

  if(veryLow && !degrading)
    return{label:'🏆 Excellent',color:'#10b981',bg:'rgba(16,185,129,.12)',border:'rgba(16,185,129,.35)',
      detail:'Sub-5.5% recent MAPE — best-in-class accuracy. Strong DI benefit.'};
  if(improving && !highErr)
    return{label:'✅ Improving',color:'#34d399',bg:'rgba(52,211,153,.1)',border:'rgba(52,211,153,.3)',
      detail:'Recent MAPE trending down ('+m6.toFixed(2)+'%→'+m4.toFixed(2)+'%→'+m2.toFixed(2)+'%). DI is working well.'};
  if(stable && !highErr && !degrading)
    return{label:'→ Stable',color:'#60a5fa',bg:'rgba(96,165,250,.1)',border:'rgba(96,165,250,.3)',
      detail:'MAPE consistent across windows ('+m6.toFixed(2)+'%/'+m4.toFixed(2)+'%/'+m2.toFixed(2)+'%). DI holding steady.'};
  if(degrading && !highErr)
    return{label:'⚠ Recalibrate',color:'#f59e0b',bg:'rgba(245,158,11,.1)',border:'rgba(245,158,11,.3)',
      detail:'Recent 2W MAPE ('+m2.toFixed(2)+'%) higher than 6W ('+m6.toFixed(2)+'%). Re-run calibration with latest data.'};
  if(highErr)
    return{label:'❌ Review',color:'var(--crit)',bg:'rgba(244,63,94,.1)',border:'rgba(244,63,94,.3)',
      detail:'MAPE above 11% in recent windows. Consider using default params or investigate anomalies.'};
  return{label:'→ Stable',color:'#60a5fa',bg:'rgba(96,165,250,.1)',border:'rgba(96,165,250,.3)',
    detail:'MAPE consistent. DI calibration reasonable.'};
}

// MODEL HEALTH SCORE — 0-100 per store — THIN ADAPTER (dispatch #41, 2026-08-25)
// Tells you instantly: "Can I trust this forecast?"
// Green ≥75 = Trust it   Yellow 50-74 = Use with judgment   Red <50 = Needs work
//
// Used to be a second, independently-maintained scorer with its own copy of the whole 30/25/25/20
// rubric — same weights and cutoffs as modelHealthScore above by coincidence of a shared origin
// commit, but its own component floors that could never reach true 0 (Calibration/Freshness/MAPE/
// Sample floored at 6/3/5/3 respectively once a store had ever had any data — see modelHealthScore's
// header for the measured consequence) and a mirror-image dead-field bug on the settings
// fingerprint (compared against settings._settingsFp — also never assigned anywhere in the app, so
// this function's fingerprint penalty never fired, opposite of modelHealthScore's always-fired bug).
// Reconciled by calling the canonical modelHealthScore(loc, ds, settings) and reshaping its result
// into this function's existing return shape. Zero behavior difference for at-a-glance.js/
// store-analytics.js (unchanged, canonical directly); model-health-badge.js's ModelHealthBadge now
// renders the SAME numbers store-analytics.js's confidence bar does, on the same screen.
// Argument order (loc, settings, ds) is kept exactly as before — NOT (loc, ds, settings) like the
// canonical function — because that was always the swapped order every real call site already uses;
// changing it here would just move the "which order" foot-gun into this file instead of removing it.
function computeModelHealth(loc, settings, ds) {
  const h = modelHealthScore(loc, ds, settings);
  if (h.newStore) {
    // longRunCalibrated (2026-09-06): an established store where DI specifically isn't viable
    // (Elgin/Mossy Head/Tishomingo) is a different claim than a genuinely new location — forward
    // modelHealthScore's own corrected label/note instead of this wrapper's hardcoded 'New Store'
    // string, which previously overrode it unconditionally for every recentOnly store alike.
    return {
      total: null, grade: 'blue', gradeLabel: h.grade.label, gradeColor: '#64748b',
      components: { cal: null, fresh: null, mape: null, sample: null },
      notes: { cal: h.longRunCalibrated ? 'DI not viable — AE/DOW/LY calibrated' : 'New/ramp-up store', fresh: '', mape: '', sample: '' },
      statement: h.statement, newStore: true, longRunCalibrated: !!h.longRunCalibrated,
    };
  }
  // reasons[].cat → this function's fixed 4 keys. modelHealthScore's reasons array is the single
  // source of both the points and the human-readable note per component.
  const byCat = {};
  for (const r of h.reasons) byCat[r.cat] = r;
  const grade = h.grade.label === 'Healthy' ? 'green' : h.grade.label === 'Fair' ? 'yellow' : 'red';
  const gradeLabel = h.grade.label === 'Healthy' ? 'Trusted' : h.grade.label === 'Fair' ? 'Caution' : 'Needs Attention';
  const gradeColor = grade === 'green' ? '#10b981' : grade === 'yellow' ? 'var(--warn)' : 'var(--crit)';
  return {
    total: h.score, grade, gradeLabel, gradeColor,
    components: {
      cal: byCat['Calibration'] ? byCat['Calibration'].pts : 0,
      fresh: byCat['Data Freshness'] ? byCat['Data Freshness'].pts : 0,
      mape: byCat['Accuracy'] ? byCat['Accuracy'].pts : 0,
      sample: byCat['Sample Size'] ? byCat['Sample Size'].pts : 0,
    },
    notes: {
      cal: byCat['Calibration'] ? byCat['Calibration'].msg : '',
      fresh: byCat['Data Freshness'] ? byCat['Data Freshness'].msg : '',
      mape: byCat['Accuracy'] ? byCat['Accuracy'].msg : '',
      sample: byCat['Sample Size'] ? byCat['Sample Size'].msg : '',
    },
    statement: h.statement,
  };
}

export {
  _masgnInvalidate, getModelAssignment, saveModelOverride,
  computeMAPEDrift, computeStoreSigma, getStoreOrg,
  getWeatherNote, isWeatherExtreme, calibrateWeather,
  forecastEWMA, forecastAdaptiveDI, forecastAdaptiveEnsemble,
  _wxCache, getForecastWeather,
  fetchRow, fetchWx, fetchLY, fetchLYDate, fetchLYDates, fetchGC, isStoreProblemDay, storeAgeDays, fetchRampSales,
  getDOWTrend, getDOWSpecificTrend,
  forecastDayparts, getWxAdj, modelHealthScore, compute6wk, calcOpsF,
  forecastDay, forecastRange, forecastRangeAsync,
  effectivePlusUp, forecastModels, modelAccuracy,
  getDIRecommendation, computeModelHealth,
  bLocIdx, locRows, gcCrossCheck,
  fetchRecentActual,
};
export { InfoIcon, KnowledgeBasePanel } from '../components/InfoIcon.js';
