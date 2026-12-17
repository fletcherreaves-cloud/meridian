// @ts-nocheck
import * as React from 'react';
import { STORE_NAMES, sName, DEFAULT_TARGETS, DOW_BASE, DEF_SETTINGS, STORE_COORDS, INV_ORG_COORDS, EVENT_TYPES, getKB, supervisorGroups, supervisorOf } from '../constants.js';
import { addD, dKey, sodOf, eodOf, fmtDI, spanTagInfo, businessDate } from '../utils/date.js';
import { forecastRange, modelAccuracy, modelHealthScore, _wxCache, forecastModels, forecastRangeAsync, InfoIcon } from '../engine/forecast.js';
import { analyzeRegisterAudit, registerTypeBreakdown, computeTargetAwareRegisterFlags } from '../utils/register-audit.js';
import { tolMergedTarget } from '../engine/tolerance-status.js';
import { calibrateStore } from '../engine/backtest.js';
import { lastClosedBusinessDay } from '../engine/swing-feed.js';
import { computeOepeDollarGap, computeDaypartErosion, computeParkOptimization } from '../engine/revenue-opportunity.js';
import { OpsBarChart, CompareRadarChart, CompareLineChart, ExportDropdown, autoFirstPeaks, fetchForecastWeather, normSlice, SalesChart, OpsRadar, TrendChart, Brief, OpsScorecard, CtrlScorecard, AITabInsight, PeaksTab, ActionPlanTab, ForecastTable, generatePlan } from './store-dash.js';
import { AIInsightsTab } from './analytics.js';
import { ModelHealthBadge } from './model-health-badge.js';
import { LocationIntelligence, liComputeAll, liBuildRoadmap } from '../features/location-intel.js';
import { FoodCostCockpitTab, LaborCockpitTab, CashControlsCockpitTab, useFobRowsWithFallback, computeFoodCostHeadline, CTRL_DRIVERS } from './store-cockpit.js';
import { TH, f$, fPct, fP, grade, fmtMoney, fmtCompact$ } from '../utils/fmt.js';
import { supabase, withDarAutoFallback } from '../lib/supabase.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { AlertBanner } from '../components/PersonBadge.js';
import { evaluateCashIntegrity } from '../engine/cash-integrity.js';
import { metricSeries, metricDaily, metricAvg, metricRate, ensureLazyFill, isLazyFillPending, ensureLazyFillWide, isLazyFillWideLoaded, isLazyFillWideError } from '../engine/metric-source.js';
import { matchedVsLY } from '../engine/vs-ly.js';
import { computeVisitReadiness } from '../engine/visit-readiness.js';
import { DateRangeControl, DATE_RANGE_PRESETS, resolveDatePreset, simpleSelectStyle } from '../components/PanelControls.js';
import { LocationGroupPicker } from '../components/LocationGroupPicker.js';
import { addLocationGroup } from '../engine/location-groups.js';
import { loadCustomLocationGroups, saveCustomLocationGroups } from '../lib/supabase.js';
import { reportRender as _traceRender } from '../utils/click-trace.js';
import { resolveLaborTarget } from '../engine/labor-basis.js';
import { oepeTarget, gradeOepe, oepeWindowForSlice, OEPE_WINDOWS } from '../engine/oepe-windows.js';
import { DAYPART_SLOTS } from '../engine/labor-standard.js';
import { computeLaborGapSplit, laborCoachVerdict, DEFAULT_LABOR_COACH_HRS_PER_DAY } from '../engine/labor-gap-split.js';
// dispatch #200 (Task Group C) -- the same live-data record-computation engine record-day.js's
// main-menu "Record Days" panel uses, reused (not re-derived) for StoreRecordsTab's week/month/
// day-of-week depth. See StoreRecordsTab's own header comment for why only the computation +
// formatters are imported, never record-day.js's own React components.
import { computeRecords, scopeRecordData, fDate as rdFDate, fWeekLabel as rdFWeekLabel, fMonthLabel as rdFMonthLabel, fSec as rdFSec, fGC as rdFGC, f$2 as rdF$2, DOW_SHORT as RD_DOW_SHORT, HourRecordTab, buildBreakIndex } from './record-day.js';
import { computeHourRecords, scopeHourRecords } from '../engine/record-hour.js';
import { groupEventRanges } from '../engine/events-import.js';
// Shift Scoreboard (task #122) was only reachable via Curated Home's own format picker, gated
// to altitude==='store' -- so a district/patch/supervisor altitude drilling into one specific
// store via StoreDash (THIS component, the one page every altitude's "deep dive a store" click
// already lands on) had no way to reach it at all (owner request 2026-11-09: "pass the
// scoreboard to view to all levels upwards when they deep dive their stores"). Reused directly,
// not re-implemented -- ShiftScoreboardFormat already takes a plain {ds, loc, storeName} and
// owns its own metric-visibility persistence, so no new engine code is needed here.
import { ShiftScoreboardFormat } from './shift-scoreboard-view.js';

const h=React.createElement;
const div=(p,...c)=>h('div',p,...c);
const span=(p,...c)=>h('span',p,...c);
const btn=(p,...c)=>h('button',p,...c);
const tr=(p,...c)=>h('tr',p,...c);
const td=(p,...c)=>h('td',p,...c);
const th=(p,...c)=>h('th',p,...c);
const tbl=(p,...c)=>h('table',p,...c);
const thead=(p,...c)=>h('thead',p,...c);
const tbody=(p,...c)=>h('tbody',p,...c);
const sel=(p,...c)=>h('select',p,...c);
const opt=(p,...c)=>h('option',p,...c);
const inp=(p,...c)=>h('input',p,...c);
const { useState, useEffect, useRef, useMemo, useCallback } = React;

export function laborColor(laborPct, tLabor, settings) {
  if(!laborPct||!tLabor) return {color:'#94a3b8',arrow:'',label:'—'};
  const s = settings||DEF_SETTINGS;
  const green = (s.laborGreenPct!=null?s.laborGreenPct:0.5)/100;
  const yellow= (s.laborYellowPct!=null?s.laborYellowPct:1.5)/100;
  const diff  = laborPct - tLabor;            // positive = over target (bad), negative = under (good)
  const absDiff = Math.abs(diff);
  const arrow = diff > 0.001 ? ' ▲' : diff < -0.001 ? ' ▼' : '';
  if(absDiff <= green)  return {color:'#10b981', arrow, label:'On Target'};
  if(absDiff <= yellow) return {color:'#f59e0b', arrow, label: diff>0?'Slightly High':'Slightly Low'};
  return {color:'#ef4444', arrow, label: diff>0?'Over Target':'Under Target'};
}

async function fetchHistoricalWeather(locs, startDate, endDate) {
  // Auto-fetch historical weather from Open-Meteo for any store without Mesonet data
  const results = [];
  for(const loc of locs) { // Open-Meteo is free with no hard rate limitlimiting
    const sc = STORE_COORDS[loc];
    if(!sc) continue;
    try {
      const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${sc.lat}&longitude=${sc.lon||sc.lng}&start_date=${startDate}&end_date=${endDate}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,windspeed_10m_max&temperature_unit=fahrenheit&windspeed_unit=mph&precipitation_unit=inch&timezone=America%2FChicago`;
      const r = await fetch(url);
      if(!r.ok) continue;
      const data = await r.json();
      if(data.daily) {
        data.daily.time.forEach((dt, i) => {
          results.push({
            loc, date: new Date(dt+'T12:00:00'),
            tmax: data.daily.temperature_2m_max[i]||0,
            tmin: data.daily.temperature_2m_min[i]||0,
            rain: data.daily.precipitation_sum[i]||0,
            wmax: data.daily.windspeed_10m_max[i]||0,
            source: 'open-meteo-hist'
          });
        });
      }
    } catch(e) { /* silent fail */ }
  }
  // Store results in _wxCache so ForecastRow can access them
  for(const row of results){
    const key = row.loc+'_'+dKey(row.date);
    if(!_wxCache[key]) _wxCache[key] = {
      tmax:row.tmax, tmin:row.tmin, rain:row.rain, wmax:row.wmax, source:'open-meteo-hist'
    };
  }
  return results;
}


// SHIFT ANALYSIS TAB
function ShiftAnalysisTab({store, ds, settings, userEvents}) {
  const {p, t, loc} = store;
  const wb = settings.weeksBack||6;
  const cut = new Date(Date.now()-wb*7*86400000);
  const locStr = String(loc||'').trim();
  // peaksSvcRows/peaksSalesRows are lazy-loaded (egress audit, 2026-11-20). Trigger here, not
  // just inside autoFirstPeaks -- hasPeaks (below) reads ds.peaksSvcRows directly to decide
  // whether to call autoFirstPeaks at all, same chicken-egg gating store-dash.js's PeaksTab has.
  ensureLazyFill('peaksSvcRows');
  ensureLazyFill('peaksSalesRows');
  // #178 item 2 (extended 2026-09-07, backlog `labor_rows` sweep): tpph/labor/ot were already
  // routed through metricSeries (auto-first across every stream) instead of a raw filter over
  // the manual Labor Excel upload's rows; sales + the 5 channel-mix percentages below them were
  // NOT — they still averaged that manual upload directly, so this whole DOW breakdown (and the
  // Weekday-vs-Weekend / Channel Mix sections built on it) silently went blank on any device with
  // only cloud data and no manual Labor Excel upload ever done. Every field below is now bucketed
  // the same way: an auto-first metricSeries pull, grouped by weekday.
  // dtMixPct/bfMixPct/mopMixPct/kioskMixPct/delivMixPct (metric-source.js) resolve manual Labor
  // first, then the emailed Sales Ledger — same fallback order the raw manual-first read implied,
  // just with a real auto backstop now.
  // ✅ FIXED (mass-review notes 70, 2026-10-13) — oepe/kvst/park/r2p/kvsu were the one group
  // this #178 item 2 pass missed: still a raw ds.opsRows filter + oAvg() straight off the
  // manual Ops upload (same manual-only antipattern the comment above describes for the OTHER
  // fields, just never migrated for these five). Bucketed through metricSeries below like
  // everything else in this table now.
  const range = {s:cut, e:lastClosedBusinessDay()};
  const dowMetric = {sales:{},tpph:{},labor:{},ot:{},dtPct:{},bfPct:{},mopPct:{},kioskPct:{},delivPct:{},
    oepe:{},kvst:{},park:{},r2p:{},kvsu:{}};
  {
    const bucket=(series,key)=>{for(const dk in series) (dowMetric[key][new Date(dk+'T00:00:00').getDay()] ??= []).push(series[dk]);};
    bucket(metricSeries(ds,loc,range,'sales'),       'sales');
    bucket(metricSeries(ds,loc,range,'tpph'),        'tpph');
    bucket(metricSeries(ds,loc,range,'laborPct'),    'labor');
    bucket(metricSeries(ds,loc,range,'otHrs'),       'ot');
    bucket(metricSeries(ds,loc,range,'dtMixPct'),    'dtPct');
    bucket(metricSeries(ds,loc,range,'bfMixPct'),    'bfPct');
    bucket(metricSeries(ds,loc,range,'mopMixPct'),   'mopPct');
    bucket(metricSeries(ds,loc,range,'kioskMixPct'), 'kioskPct');
    bucket(metricSeries(ds,loc,range,'delivMixPct'), 'delivPct');
    bucket(metricSeries(ds,loc,range,'oepe'),        'oepe');
    bucket(metricSeries(ds,loc,range,'kvst'),        'kvst');
    bucket(metricSeries(ds,loc,range,'park'),        'park');
    bucket(metricSeries(ds,loc,range,'r2p'),         'r2p');
    bucket(metricSeries(ds,loc,range,'kvsHealthy'),  'kvsu');
  }
  const dowMean=(bucket,d)=>{const v=bucket[d];return v&&v.length?v.reduce((a,b)=>a+b,0)/v.length:0;};
  const dowN   =(bucket,d)=>(bucket[d]?bucket[d].length:0);
  // Auto-first (dispatch 2026-11-16): prefer the auto-derived daypart activity
  // (ds.daypartActivityRows, from the already-pulled hourly qsr_daily_activity stream) over the
  // manual "3 Peaks" upload — see store-dash.js's autoFirstPeaks for why (the manual upload
  // measured 4.5 months stale with TPPH never once resolving). hasPeaks now also covers the auto
  // stream so the section no longer silently disappears for a store with fresh auto data but no
  // manual upload history at all.
  const hasPeaks  = !!(ds&&((ds.peaksSvcRows&&ds.peaksSvcRows.some(r=>String(r.loc||'').trim()===locStr))
    || (ds.daypartActivityRows&&ds.daypartActivityRows.some(r=>String(r.loc||'').trim()===locStr))));
  const peaksData = hasPeaks ? autoFirstPeaks(ds,loc,wb) : null;
  const _wkdayVals = [1,2,3,4,5].flatMap(d=>dowMetric.sales[d]||[]);
  const _wkndVals  = [0,6].flatMap(d=>dowMetric.sales[d]||[]);
  const avgDay    = _wkdayVals.length ? _wkdayVals.reduce((a,b)=>a+b,0)/_wkdayVals.length : 0;
  const avgWknd   = _wkndVals.length  ? _wkndVals.reduce((a,b)=>a+b,0)/_wkndVals.length   : 0;
  const hasSalesData = Object.values(dowMetric.sales).some(v=>v&&v.length);

  const dowData = [0,1,2,3,4,5,6].map(d=>{
    return{dow:DOW_BASE[d],n:dowN(dowMetric.sales,d),sales:dowMean(dowMetric.sales,d),
      oepe:dowMean(dowMetric.oepe,d),kvst:dowMean(dowMetric.kvst,d),park:dowMean(dowMetric.park,d),r2p:dowMean(dowMetric.r2p,d),
      tpph:dowMean(dowMetric.tpph,d),kvsu:dowMean(dowMetric.kvsu,d),labor:dowMean(dowMetric.labor,d),ot:dowMean(dowMetric.ot,d),
      dtPct:dowMean(dowMetric.dtPct,d),bfPct:dowMean(dowMetric.bfPct,d),mopPct:dowMean(dowMetric.mopPct,d),
      kioskPct:dowMean(dowMetric.kioskPct,d),delivPct:dowMean(dowMetric.delivPct,d),
    };
  });
  const maxSales = Math.max(...dowData.map(d=>d.sales),1);
  const best  = dowData.reduce((b,d)=>d.sales>b.sales?d:b,dowData[0]);
  const worst = dowData.filter(d=>d.sales>0).reduce((b,d)=>d.sales<b.sales?d:b,dowData.find(d=>d.sales>0)||dowData[0]);

  const _oepeYmd = businessDate(new Date());
  const SliceCard = ({sl, data}) => {
    const info={breakfast:{label:'Breakfast',time:'7–9 AM',col:'#f59e0b'},lunch:{label:'Lunch',time:'11 AM–2 PM',col:'#10b981'},dinner:{label:'Dinner',time:'5–7 PM',col:'#818cf8'}};
    const inf=info[sl]||{label:sl,time:'',col:'#94a3b8'};
    if(!data||(!data.oepe&&!data.netSales))return null;
    // Each peak is graded ONLY against its own window's target (7-9am / 11am-2pm / 5-7pm), never the 3-peak or
    // total-day one. Before 2027 no per-peak target exists, so the peak shows ungraded (card req-1797474900009).
    const _pw=oepeWindowForSlice(sl);
    const _pt=_pw?oepeTarget({ds,loc,ymd:_oepeYmd,window:_pw}):null;
    const oepeOk=_pt?gradeOepe(data.oepe,_pt):null;
    return div({style:{background:'var(--surf2)',border:`.5px solid ${inf.col}33`,borderRadius:'var(--r)',padding:'10px 12px',flex:1,minWidth:140}},
      div({style:{display:'flex',alignItems:'baseline',gap:6,marginBottom:8}},
        span({style:{fontSize:'12px',fontWeight:700,color:inf.col}},inf.label),
        span({style:{fontSize:'9px',color:'var(--text3)'}},inf.time)
      ),
      [{l:'OEPE '+(_pw?OEPE_WINDOWS[_pw].label:inf.time)+(_pt&&_pt.graded?' (target '+Math.round(_pt.value)+'s)':' (not graded)'),v:data.oepe>0?Math.round(data.oepe)+'s':'—',ok:oepeOk},
       {l:'R2P', v:data.r2p>0?Math.round(data.r2p)+'s':'—',ok:data.r2p>0?data.r2p<=90:null},
       {l:'KVS', v:data.kvst>0?Math.round(data.kvst)+'s':'—',ok:data.kvst>0&&t.tKvst>0?data.kvst<=t.tKvst:null},
       {l:'Parked',v:data.parkPct>0?fP(data.parkPct,2):'—',ok:null},
       {l:'Sales',v:data.netSales>0?f$(Math.round(data.netSales)):'—',ok:null},
       {l:'TPPH', v:data.tpph>0?data.tpph.toFixed(2):'—',ok:data.tpph>0&&t.tTpph>0?data.tpph>=t.tTpph:null},
      ].map((m,i)=>div({key:i,style:{display:'flex',justifyContent:'space-between',fontSize:'10px',padding:'3px 0',borderBottom:i<5?'.5px solid var(--bdr)':'none'}},
        span({style:{color:'var(--text3)'}},m.l),
        span({style:{fontFamily:'var(--mono)',color:m.ok===null?'var(--text)':m.ok?'#10b981':'#f97316',fontWeight:m.ok!==null?600:400}},m.v)
      ))
    );
  };

  // Inline OEPE revenue opportunity callout
  const oepeOpp = (()=>{
    if(!p.oepe||!t.tOepe||p.oepe<=t.tOepe) return null;
    const ro = computeRevenueOpportunity(store, ds, settings);
    return ro.oepe||null;
  })();

  return div(null,
    div({style:{display:'flex',alignItems:'center',gap:10,marginBottom:8,flexWrap:'wrap'}},
    div({style:{fontSize:'13px',fontWeight:700,display:'flex',alignItems:'center',gap:5}},'⏱ Shift Analysis',h(InfoIcon,{articleKey:'shift_analysis_tab'})),
    div({style:{fontSize:'10px',color:'var(--text3)',background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:4,padding:'2px 8px'}},
      'Last '+wb+' weeks · '+new Date(Date.now()-wb*7*86400000).toLocaleDateString('en-US',{month:'short',day:'numeric'})+' – Today · Avg per day of week'
    )
  ),
  div({style:{display:'flex',gap:6,flexWrap:'wrap',marginBottom:12,fontSize:'8.5px'}},
    ...[
      {icon:'📅',label:'DOW Ops Metrics & Channel Heat-Map',id:'sa-dow'},
      {icon:'⚡',label:'OEPE Revenue Opportunity',dim:!oepeOpp,id:'sa-oepe'},
      {icon:'📊',label:'3 Peaks × Labor Gap',dim:!hasPeaks,id:'sa-peaks'},
      {icon:'🏪',label:'Competitive Impact',dim:!userEvents||Object.keys(userEvents||{}).length===0,id:'sa-comp'},
    ].map((f,i)=>div({key:i,
      onClick:()=>{const el=document.getElementById(f.id);if(el)el.scrollIntoView({behavior:'smooth',block:'nearest'});},
      style:{padding:'2px 8px',borderRadius:3,border:'.5px solid var(--bdr)',
      background:f.dim?'transparent':'var(--surf2)',
      color:f.dim?'var(--text3)':'var(--text2)',opacity:f.dim?.5:1,
      cursor:'pointer',userSelect:'none'}},
      f.icon+' '+f.label))
  ),

  // OEPE revenue opportunity — shown only when store is above target
  oepeOpp&&div({id:'sa-oepe',style:{marginBottom:14,background:'rgba(245,158,11,.06)',border:'.5px solid rgba(245,158,11,.25)',borderRadius:'var(--r)',padding:'10px 14px'}},
    div({style:{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:8,flexWrap:'wrap'}},
      div(null,
        div({style:{fontSize:'10px',fontWeight:700,color:'#f59e0b',marginBottom:4}},'💡 OEPE Revenue Opportunity'),
        div({style:{fontSize:'10px',color:'var(--text2)',lineHeight:1.5}},
          'Current OEPE is '+Math.round(p.oepe)+'s — '+Math.round(oepeOpp.gapSec)+'s above the '+Math.round(t.tOepe)+'s target. ',
          'Closing this gap adds ~'+oepeOpp.addlCarsPerHour.toFixed(1)+' cars/hr in peak windows.'
        )
      ),
      div({style:{display:'flex',gap:8,flexShrink:0}},
        [
          {l:'Daily Opp.',v:'$'+Math.round(oepeOpp.dailyOpportunity)},
          {l:'Monthly',   v:'$'+Math.round(oepeOpp.monthlyOpportunity).toLocaleString()},
          {l:'Per Second',v:'$'+oepeOpp.valuePerSecond.toFixed(2)+'/s'},
        ].map(({l,v},i)=>div({key:i,style:{textAlign:'center',minWidth:70,background:'rgba(245,158,11,.08)',borderRadius:6,padding:'6px 10px'}},
          div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:2}},l),
          div({style:{fontFamily:'var(--mono)',fontSize:'13px',fontWeight:700,color:'#f59e0b'}},v)
        ))
      )
    )
  ),
    hasSalesData&&div({style:{marginBottom:14}},
      div({style:{fontSize:'10px',fontWeight:600,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},'Weekday vs Weekend'),
      div({style:{display:'flex',gap:8,flexWrap:'wrap'}},
        [{label:'Mon–Fri Avg',val:avgDay,col:'#60a5fa'},{label:'Sat–Sun Avg',val:avgWknd,col:'#f59e0b'},
         {label:'Wknd Premium',val:avgDay>0?(avgWknd-avgDay)/avgDay:0,col:'#34d399',isPct:true,tip:'How much more the store sells per day on weekends vs weekdays. Positive = weekends are stronger.'}
        ].map((k,i)=>div({key:i,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'10px 14px',flex:1,minWidth:120}},
          div({style:{fontSize:'10px',color:'var(--text3)',marginBottom:4}},k.label),
          div({style:{fontFamily:'var(--mono)',fontSize:'17px',fontWeight:700,color:k.col}},
            k.isPct?fPct(k.val,2):k.val>0?f$(Math.round(k.val)):'—'),k.tip&&div({title:k.tip,style:{fontSize:'8px',color:'var(--text3)',marginTop:2,cursor:'help'}},k.label==='Wknd Premium'?'ℹ Sat/Sun avg vs Mon–Fri avg':'')
        ))
      )
    ),
    hasSalesData&&div({style:{marginBottom:14}},
      div({style:{fontSize:'10px',fontWeight:600,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},'Average Sales by Day of Week'),
      div({style:{display:'flex',gap:5,alignItems:'flex-end',height:80,padding:'0 2px'}},
        dowData.map((d,i)=>{
          const barH=maxSales>0?Math.max(6,(d.sales/maxSales)*68):6;
          const isWknd=i===0||i===6;
          return div({key:i,style:{flex:1,display:'flex',flexDirection:'column',alignItems:'center',gap:2}},
            d.sales>0&&div({style:{fontSize:'8px',color:'var(--text3)',fontFamily:'var(--mono)'}},'$'+Math.round(d.sales/1000)+'K'),
            div({style:{width:'100%',height:barH+'px',background:isWknd?'#f59e0b':'#60a5fa',borderRadius:'2px 2px 0 0',
              opacity:d.n>0?1:.2,position:'relative'}},
              (d===best||d===worst)&&div({style:{position:'absolute',top:-12,width:'100%',textAlign:'center',fontSize:'8px',color:d===best?'#10b981':'#f97316'}},d===best?'▲':'▼')
            ),
            div({style:{fontSize:'9px',color:'var(--text3)',fontWeight:isWknd?600:400}},d.dow.slice(0,3))
          );
        })
      )
    ),
    div({id:'sa-dow',style:{marginBottom:14}},
      div({style:{fontSize:'10px',fontWeight:600,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},'Ops Metrics by Day of Week'),
      div({style:{overflowX:'auto'}},
        tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px',tableLayout:'fixed'}},
          h('thead',null,tr(null,
            ...[['Day',60],['Days',38],['Sales',70],['OEPE day',55],['KVS',50],['Park%',52],['R2P',48],['TPPH',50],['KVS%',50],['Labor%',55],['OT',44]]
            .map(([l,w])=>th({style:{padding:'4px 6px',background:'var(--surf3)',fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text2)',textAlign:l==='Day'?'left':'right',borderBottom:'.5px solid var(--bdr)',width:w,whiteSpace:'nowrap'}},l))
          )),
          h('tbody',null,dowData.map((d,i)=>{
            const isWknd=i===0||i===6;
            const c2=(ok)=>ok===null?'var(--text3)':ok?'#10b981':'#f97316';
            const oepeOk=d.oepe>0&&t.tOepe>0?d.oepe<=t.tOepe:null;
            const kvstOk=d.kvst>0&&t.tKvst>0?d.kvst<=t.tKvst:null;
            const parkOk=d.park>0?(d.park>=.12&&d.park<=.16):null;
            const r2pOk=d.r2p>0?d.r2p<=90:null;
            const tpphOk=d.tpph>0&&t.tTpph>0?d.tpph>=t.tTpph:null;
            const _lt=resolveLaborTarget(t);
            const lDiff=d.labor>0&&_lt>0?Math.abs(d.labor-_lt):null;
            const laborOk=lDiff!=null?lDiff<=(settings.laborGreenPct||0.5)/100:null;
            const otOk=d.ot>0?d.ot<=2:null;
            return tr({key:i,style:{borderBottom:'.5px solid var(--bdr)',background:i%2===0?'transparent':'var(--surf2)'}},
              td({style:{padding:'4px 6px',fontWeight:isWknd?700:400,color:isWknd?'#f59e0b':'var(--text)'}},
                d.dow+(d===best?' ▲':d===worst&&d.sales>0?' ▼':'')),
              td({style:{padding:'4px 6px',textAlign:'right',color:'var(--text3)'}},d.n>0?d.n:'—'),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:600}},d.sales>0?f$(Math.round(d.sales)):'—'),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:c2(oepeOk)}},d.oepe>0?Math.round(d.oepe)+'s':'—'),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:c2(kvstOk)}},d.kvst>0?Math.round(d.kvst)+'s':'—'),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:c2(parkOk)}},d.park>0?fP(d.park,2):'—'),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:c2(r2pOk)}},d.r2p>0?Math.round(d.r2p)+'s':'—'),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:c2(tpphOk)}},d.tpph>0?d.tpph.toFixed(2):'—'),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:d.kvsu>0&&t.tKvsu>0?(d.kvsu>=t.tKvsu?'#10b981':'#ef4444'):'var(--text3)'}},d.kvsu>0?fP(d.kvsu,2):'—'),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:c2(laborOk)}},d.labor>0?fP(d.labor,2):'—'),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:c2(otOk)}},d.ot>0?d.ot.toFixed(1):'—')
            );
          }))
        )
      ),
      div({style:{display:'flex',gap:10,marginTop:5,fontSize:'9px',color:'var(--text3)'}},
        span(null,span({style:{color:'#10b981'}},'● '),'On target'),
        span(null,span({style:{color:'#f97316'}},'● '),'Off target'),
        span({style:{marginLeft:'auto'}},'▲ Best day  ▼ Lowest day')
      )
    ),

    // Channel Mix by Day of Week heat-map
    hasSalesData&&dowData.some(d=>d.dtPct>0||d.mopPct>0||d.kioskPct>0)&&(()=>{
      const CH=[
        {key:'dtPct',   label:'Drive-Thru', col:'#60a5fa'},
        {key:'bfPct',   label:'Breakfast',  col:'#fbbf24'},
        {key:'mopPct',  label:'MOP',        col:'#a78bfa'},
        {key:'kioskPct',label:'Kiosk',      col:'var(--crit)'},
        {key:'delivPct',label:'Delivery',   col:'#34d399'},
      ].filter(ch=>dowData.some(d=>d[ch.key]>0.005));
      if(!CH.length) return null;
      // Find best/worst day per channel for callout
      const bestDay=(key)=>dowData.filter(d=>d[key]>0).reduce((b,d)=>d[key]>b[key]?d:b,dowData.find(d=>d[key]>0)||dowData[0]);
      return div({style:{marginBottom:14}},
        div({style:{fontSize:'10px',fontWeight:600,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},
          'Channel Mix by Day of Week'),
        div({style:{display:'flex',flexDirection:'column',gap:5}},
          CH.map(ch=>{
            const vals=dowData.map(d=>d[ch.key]);
            const maxV=Math.max(...vals,0.001);
            const bd=bestDay(ch.key);
            return div({key:ch.key,style:{display:'flex',alignItems:'center',gap:6}},
              div({style:{width:70,fontSize:'9px',color:ch.col,fontWeight:600,flexShrink:0}},ch.label),
              div({style:{flex:1,display:'flex',gap:3}},
                dowData.map((d,i)=>{
                  const isWknd=i===0||i===6;
                  const intensity=maxV>0?d[ch.key]/maxV:0;
                  const bg=ch.col+(Math.round(intensity*200).toString(16).padStart(2,'0'));
                  return div({key:i,style:{flex:1,display:'flex',flexDirection:'column',alignItems:'center',gap:2}},
                    div({style:{width:'100%',height:20,background:bg,borderRadius:3,position:'relative',
                      border:d===bd?'.5px solid '+ch.col:'none'},
                      title:d.dow+': '+(d[ch.key]*100).toFixed(2)+'%'}),
                    div({style:{fontSize:'8px',color:isWknd?'#f59e0b':'var(--text3)',fontWeight:isWknd?600:400}},d.dow.slice(0,2))
                  );
                })
              ),
              div({style:{width:38,textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',color:ch.col,flexShrink:0}},
                bd&&bd[ch.key]>0?(bd[ch.key]*100).toFixed(2)+'%':'—')
            );
          })
        ),
        div({style:{fontSize:'8px',color:'var(--text3)',marginTop:4}},'Color intensity = relative share within channel. Right column = peak day %.')
      );
    })(),

    div({style:{marginBottom:12}},
      div({style:{fontSize:'10px',fontWeight:600,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},
        'Peak Daypart Performance'+(hasPeaks?' (3 Peaks Data)':' — Load 3 Peaks file to unlock')
      ),
      hasPeaks&&div({style:{display:'flex',gap:8,flexWrap:'wrap'}},
        ['breakfast','lunch','dinner'].map(sl=>peaksData&&peaksData[sl]&&h(SliceCard,{key:sl,sl,data:peaksData[sl]}))
      ),
      !hasPeaks&&div({style:{padding:'12px',background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',fontSize:'11px',color:'var(--text3)'}},
        'Load a 3 Peaks YYYY-MM-DD to YYYY-MM-DD.xlsx file to unlock Breakfast / Lunch / Dinner performance breakdown.'
      )
    ),

    // 3 Peaks × Labor Gap — cross-reference peak OEPE with same-day labor deployment
    hasPeaks&&(()=>{
      const sliceInfo={breakfast:{l:'Breakfast',col:'#f59e0b'},lunch:{l:'Lunch',col:'#10b981'},dinner:{l:'Dinner',col:'#818cf8'}};
      // Auto-first per-day lookup (2026-09-07, backlog `labor_rows` sweep) — was matching against
      // a laborByDate map built from the manual Labor Excel upload's rows only, blank on any
      // device with no manual upload. metricDaily resolves laborPct auto-first for the exact
      // date, same chain dowMetric.labor above uses.
      const avgLaborOn=(rows)=>{
        const matched=rows.map(r=>metricDaily(ds,loc,r.date,'laborPct')).filter(v=>v!=null);
        return matched.length?matched.reduce((a,v)=>a+v,0)/matched.length:null;
      };

      const sliceGaps = ['breakfast','lunch','dinner'].map(sl=>{
        const svcRows=ds.peaksSvcRows.filter(r=>String(r.loc||'').trim()===locStr&&normSlice(r.slice)===sl&&r.oepe>0);
        if(svcRows.length<3) return null;
        const avgOepe=svcRows.reduce((a,r)=>a+r.oepe,0)/svcRows.length;
        // This peak's OWN window target; with none (before 2027) the peak's own average is the baseline, as before.
        const _pwt=oepeTarget({ds,loc,ymd:_oepeYmd,window:oepeWindowForSlice(sl)});
        const tOepe=_pwt.graded?_pwt.value:avgOepe;
        const highOepe=svcRows.filter(r=>r.oepe>tOepe);
        const okOepe  =svcRows.filter(r=>r.oepe<=tOepe);
        // If all above target, compare top-half vs bottom-half by OEPE
        const _high = highOepe.length ? highOepe : svcRows.slice(Math.floor(svcRows.length/2));
        const _ok   = okOepe.length   ? okOepe   : svcRows.slice(0,Math.floor(svcRows.length/2));
        const allAbove = !okOepe.length;
        const highL=avgLaborOn(_high), okL=avgLaborOn(_ok);
        if(highL==null||okL==null) return null;
        const gap=highL-okL;
        return {sl, ...sliceInfo[sl], avgOepe, tOepe, allAbove, n:svcRows.length,
          highL, okL, gap,
          finding: Math.abs(gap)<0.005?'neutral':gap<-0.01?'understaffed':gap>0.02?'staffing not the issue':'marginal'
        };
      }).filter(Boolean);

      if(!sliceGaps.length) return null;
      return div({id:'sa-peaks',style:{marginBottom:14,background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'12px 14px'}},
        div({style:{fontSize:'10px',fontWeight:700,color:'var(--text3)',letterSpacing:'.4px',textTransform:'uppercase',marginBottom:10}},'3 Peaks × Labor Gap'),
        div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:8}},'Compares labor % on high-OEPE days vs on-target days. A negative gap means the store was understaffed on slow-service peaks.'),
        div({style:{display:'flex',gap:8,flexWrap:'wrap'}},
          sliceGaps.map(sg=>{
            const findingCol={understaffed:'var(--crit)',neutral:'#94a3b8','staffing not the issue':'#60a5fa',marginal:'var(--warn)'}[sg.finding]||'#94a3b8';
            const findingLabel={understaffed:'⚠ Understaffed',neutral:'✓ No gap','staffing not the issue':'ℹ Not labor-driven',marginal:'◉ Watch'}[sg.finding]||'—';
            return div({key:sg.sl,style:{flex:1,minWidth:130,background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'8px 10px'}},
              div({style:{fontSize:'10px',fontWeight:700,color:sg.col,marginBottom:6}},sg.l),
              sg.allAbove&&div({style:{fontSize:'8px',color:'#f59e0b',marginBottom:4}},'All days above target — comparing worst vs best half'),
              div({style:{display:'flex',justifyContent:'space-between',fontSize:'10px',marginBottom:3}},
                span({style:{color:'var(--text3)'}},'High-OEPE days labor'),
                span({style:{fontFamily:'var(--mono)',color:'var(--crit)'}},fP(sg.highL,2))
              ),
              div({style:{display:'flex',justifyContent:'space-between',fontSize:'10px',marginBottom:6}},
                span({style:{color:'var(--text3)'}},(sg.allAbove?'Best-OEPE days labor':'On-target days labor')),
                span({style:{fontFamily:'var(--mono)',color:'#10b981'}},fP(sg.okL,2))
              ),
              div({style:{fontSize:'9px',fontWeight:700,color:findingCol,padding:'2px 6px',background:findingCol+'15',borderRadius:3}},
                findingLabel+' ('+fP(Math.abs(sg.gap),2)+' diff)')
            );
          })
        )
      );
    })(),

    // Competitive Intelligence Impact Analysis
    (()=>{
      if(!userEvents||!hasSalesData) return null;
      const COMP_KEYS=['comp','comp_new','comp_promo','comp_closure','comp_pricing','comp_media'];
      // userEvents is {[loc]:{[dk]:eventObj}} — flatten to array for this store
      const evtArr=[];
      Object.entries(userEvents||{}).forEach(([loc2,dkMap])=>{
        if(String(loc2)!==String(loc)) return;
        Object.entries(dkMap||{}).forEach(([dk,ev])=>{
          if(ev) evtArr.push({...ev, loc:loc2, evDate:new Date(dk+'T12:00:00Z')});
        });
      });
      const compEvts=evtArr.filter(e=>{
        const tags=e.tags||[];
        return COMP_KEYS.includes(e.type)||tags.some(t=>COMP_KEYS.includes(t.type));
      });
      if(!compEvts.length) return div({id:'sa-comp',style:{marginBottom:14,background:'rgba(148,163,184,.04)',border:'.5px solid rgba(148,163,184,.15)',borderRadius:'var(--r)',padding:'12px 14px'}},
        div({style:{fontSize:'10px',fontWeight:700,color:'var(--text3)',marginBottom:4,display:'flex',alignItems:'center'}},'🏪 Competitive Intelligence',h(InfoIcon,{articleKey:'competitive_impact_guide'})),
        div({style:{fontSize:'9px',color:'var(--text3)',lineHeight:1.6}},
          'No competition events tagged for this store. To enable impact analysis, open the ',
          span({style:{fontWeight:700,color:'var(--text2)'}},'Calendar'),
          ' tab, find a date when a competitor opened, ran a promotion, or closed, and tag it with a ',
          span({style:{fontWeight:700,color:'var(--text2)'}},'Competition'),
          ' event type. Meridian will then compare your sales on those days vs. your DOW average to measure the impact.'
        )
      );
      // For each competition event, find the same-day sales and compare to DOW avg — reuses the
      // same auto-first dowMetric.sales/dowMean bucketing the DOW breakdown table above already
      // built (was rebuilding an equivalent allSalesByDow from the manual Labor upload's rows
      // only, same blank-on-cloud-only-device gap as the rest of this sweep item).
      const dowAvg=d=>dowMean(dowMetric.sales,d);
      const impacts=compEvts.map(e=>{
        const evDate=e.evDate;
        const sales=metricDaily(ds,loc,evDate,'sales');
        if(!(sales>0)) return null;
        const avg=dowAvg(evDate.getDay());
        const impact=avg>0?(sales-avg)/avg:null;
        return{...e,sales,avg,impact,evDate};
      }).filter(Boolean);
      if(!impacts.length) return null;
      const avgImpact=impacts.reduce((a,e)=>a+(e.impact||0),0)/impacts.length;
      const colPkg=['comp_closure'].includes(impacts[0]?.type)?'positive':'negative';
      return div({id:'sa-comp',style:{marginBottom:14,background:'rgba(244,63,94,.04)',border:'.5px solid rgba(244,63,94,.2)',borderRadius:'var(--r)',padding:'12px 14px'}},
        div({style:{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}},
          div({style:{fontSize:'10px',fontWeight:700,color:'var(--crit)',display:'flex',alignItems:'center'}},'🏪 Competitive Intelligence',h(InfoIcon,{articleKey:'competitive_impact_guide'})),
          div({style:{fontSize:'9px',fontFamily:'var(--mono)',color:avgImpact>=0?'#10b981':'var(--crit)',fontWeight:700}},
            'Avg impact: '+(avgImpact>=0?'+':'')+((avgImpact||0)*100).toFixed(2)+'%')
        ),
        div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:6}},impacts.length+' tagged competition event'+(impacts.length>1?'s':'')+' vs DOW baseline:'),
        impacts.slice(0,5).map((e,i)=>{
          const typeLabel=(EVENT_TYPES&&EVENT_TYPES[e.type])||{label:e.type||'Competition',icon:'🏪'};
          const impCol=e.impact!=null?(e.type==='comp_closure'?(e.impact>=0?'#10b981':'#94a3b8'):(e.impact>=0?'#94a3b8':'var(--crit)')):'var(--text3)';
          return div({key:i,style:{display:'flex',alignItems:'center',gap:8,padding:'3px 0',borderBottom:i<Math.min(4,impacts.length-1)?'.5px solid var(--bdr)':'none'}},
            div({style:{fontSize:'10px',flexShrink:0}},typeLabel.icon),
            div({style:{flex:1,fontSize:'9px',color:'var(--text2)'}},
              e.evDate.toLocaleDateString('en-US',{month:'short',day:'numeric'})+' · '+typeLabel.label+(e.note?' · '+e.note.slice(0,30):'')),
            div({style:{fontFamily:'var(--mono)',fontSize:'9px',fontWeight:700,color:impCol,flexShrink:0}},
              e.impact!=null?((e.impact>=0?'+':'')+((e.impact||0)*100).toFixed(2)+'% vs avg'):'—')
          );
        })
      );
    })(),

    h(AITabInsight,{
      label:'AI Labor & Shift Analysis',
      buildPrompt:()=>{
        const storeName = STORE_NAMES[loc]||loc;
        const laborPct = p.laborPct>0?(p.laborPct*100).toFixed(2)+'%':'N/A';
        const targetLab = resolveLaborTarget(t)?(resolveLaborTarget(t)*100).toFixed(2)+'%':'N/A';
        const tpph = p.tpph>0?p.tpph.toFixed(2):'N/A';
        return 'You are a McDonald\'s labor management expert. Analyze shift data for '+storeName+' (store #'+loc+').\n\n'+
          'Labor %: '+laborPct+' (target: '+targetLab+')\n'+
          'TPPH: '+tpph+' (target: '+(t.tTpph||'N/A')+')\n'+
          'OEPE: '+(p.oepe>0?Math.round(p.oepe)+'s':'N/A')+' (target: '+(t.tOepe||'N/A')+'s)\n'+
          'Avg rate: $'+(p.avgRate>0?p.avgRate.toFixed(2):'N/A')+'\n\n'+
          'Based on this data, provide 3-5 specific recommendations to optimize labor scheduling, reduce over/under staffing, and improve crew productivity. Include specific tactics for peak vs off-peak deployment.';
      }
    })
  );
}

// OPS BAR CHART

// MULTI-MODEL PROJECTION PANEL
function ModelComparisonPanel({loc, date, ds, settings, userEvents}) {
  const [accuracy,   setAccuracy]   = useState(null);
  const [loading,    setLoading]    = useState(false);
  const [drillWeek,  setDrillWeek]  = useState(null); // week index to drill into
  const wb = settings.weeksBack||6;

  const models = useMemo(()=>{
    if(!ds||!ds.loaded) return null;
    return forecastModels(loc, date, ds, {...settings,_userEvents:userEvents});
  },[loc, date, ds, settings]);

  // Build 6-week actual history
  const weekHistory = useMemo(()=>{
    if(!ds||!ds.loaded) return [];
    const now = new Date();
    const weeks = [];
    for(let w=0;w<wb;w++){
      const wEnd   = new Date(now); wEnd.setDate(now.getDate()-w*7);
      const wStart = new Date(wEnd); wStart.setDate(wEnd.getDate()-6);
      // Auto-first (data-integrity sweep signature #2) — was ds.laborRows only, manual-only.
      const salesSeries = metricSeries(ds, loc, {s:wStart, e:wEnd}, 'sales');
      const dateKeys = Object.keys(salesSeries).sort();
      if(!dateKeys.length) continue;
      const totalAct = dateKeys.reduce((a,dk)=>a+salesSeries[dk],0);
      // Run forecast model for each day to get model predictions
      const days = dateKeys.map(dk=>{
        const d = new Date(dk+'T12:00:00');
        const m = forecastModels(loc, d, ds, {...settings,_userEvents:userEvents});
        return {date:d, actual:salesSeries[dk],
          m1:m.composite?.forecast||0, m2:m.trendOnly?.forecast||0,
          m3:m.momentum?.forecast||0,  m4:m.regression?.forecast||0,
          ens:m.ensemble?.forecast||0};
      });
      const totM1  = days.reduce((a,d)=>a+d.m1,0);
      const totEns = days.reduce((a,d)=>a+d.ens,0);
      const varM1  = totM1>0  ? (totalAct-totM1)/totM1   : null;
      const varEns = totEns>0 ? (totalAct-totEns)/totEns : null;
      weeks.push({w, wStart, wEnd, totalAct, totM1, totEns, varM1, varEns, days,
        label: wStart.toLocaleDateString('en-US',{month:'short',day:'numeric'})+
               '–'+wEnd.toLocaleDateString('en-US',{month:'short',day:'numeric'})});
    }
    return weeks.reverse(); // oldest first
  },[loc, ds, settings, wb]);

  const runAccuracy = () => {
    setLoading(true);
    setTimeout(()=>{
      const acc = modelAccuracy(loc, ds, {...settings,_userEvents:userEvents}, wb);
      setAccuracy(acc);
      setLoading(false);
    }, 0);
  };

  if(!models) return div({style:{padding:16,color:'var(--text3)',fontSize:'11px'}},'Load data to run model comparison.');

  const MODEL_COLS = ['#60a5fa','#34d399','#f59e0b','#a78bfa','#f472b6'];
  const MODEL_NAMES = {m1:'Composite',m2:'Trend-Only',m3:'Momentum',m4:'Regression',ens:'Ensemble'};

  return div({style:{padding:'12px 16px'}},
    // ── Header
    div({style:{display:'flex',alignItems:'center',gap:10,marginBottom:8,flexWrap:'wrap'}},
      div(null,
        div({style:{fontSize:'13px',fontWeight:700}},'📐 Projection Model Comparison'),
        div({style:{fontSize:'10px',color:'var(--text3)',marginTop:2}},
          accuracy&&accuracy._best
            ? '★ Most accurate: '+(MODEL_NAMES[accuracy._best]||accuracy._best)+
              (accuracy[accuracy._best]?' ('+accuracy[accuracy._best].mape.toFixed(2)+'% avg error)':'')
            : 'Hit ⚡ Score to backtest all 5 models — the winner gets a star.'
        )
      ),
      btn({className:'btn btn-sm',style:{marginLeft:'auto'},onClick:runAccuracy,disabled:loading},
        loading?'⏳ Scoring…':'⚡ Score Accuracy ('+wb+'wk)')
    ),

    // ── Model cards — today forecast
    div({style:{display:'grid',gridTemplateColumns:'repeat(5,1fr)',gap:6,marginBottom:14}},
      models.allModels.filter(m=>m.forecast>0).map((m,i)=>{
        const acc = accuracy&&accuracy[m.key];
        const isBest = accuracy&&accuracy._best===m.key;
        return div({key:m.key,style:{
          background:'var(--surf2)',
          border:`.5px solid ${isBest?MODEL_COLS[i]:'var(--bdr)'}`,
          borderRadius:'var(--r)',padding:'8px 10px',textAlign:'center',
          boxShadow:isBest?`0 0 10px ${MODEL_COLS[i]}40`:undefined}},
          isBest&&div({style:{fontSize:'8px',fontWeight:700,color:MODEL_COLS[i],marginBottom:2,letterSpacing:'.4px'}},'★ BEST'),
          div({style:{fontSize:'9px',fontWeight:600,color:MODEL_COLS[i],marginBottom:4}},m.name),
          div({style:{fontFamily:'var(--mono)',fontSize:'18px',fontWeight:700,marginBottom:2}},f$(m.forecast)),
          acc&&div({style:{fontSize:'9px',color:acc.mape<=5?'#10b981':acc.mape<=10?'#f59e0b':'#ef4444',fontWeight:600}},
            acc.accuracy+'% acc · '+acc.mape.toFixed(2)+'% err')
        );
      })
    ),

    // ── 6-Week Actual History table
    weekHistory.length>0&&div(null,
      div({style:{fontSize:'10px',fontWeight:700,color:'var(--text2)',marginBottom:6,
        textTransform:'uppercase',letterSpacing:'.4px'}},
        'Last '+wb+' Weeks — Actual vs Model'),
      tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px',marginBottom:12}},
        h('thead',null,tr(null,
          ...[['Week','left'],['Actual','right'],['Composite','right'],
              ['vs Act','right'],['Ensemble','right'],['vs Act','right']].map(([l,a])=>
            th({style:{padding:'4px 8px',background:'var(--surf3)',fontSize:'8px',
              textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text3)',
              textAlign:a,borderBottom:'.5px solid var(--bdr)'}},l)
          )
      )),
        h('tbody',null,weekHistory.map((wk,i)=>{
          const isOpen = drillWeek===i;
          const varM1col = wk.varM1===null?'var(--text3)':Math.abs(wk.varM1)<.02?'#10b981':Math.abs(wk.varM1)<.05?'#f59e0b':'#ef4444';
          const varEnscol= wk.varEns===null?'var(--text3)':Math.abs(wk.varEns)<.02?'#10b981':Math.abs(wk.varEns)<.05?'#f59e0b':'#ef4444';
          return [
            tr({key:'r'+i,
              onClick:()=>setDrillWeek(isOpen?null:i),
              style:{borderBottom:'.5px solid var(--bdr)',cursor:'pointer',
                background:isOpen?'rgba(96,165,250,.06)':'transparent'}},
              td({style:{padding:'5px 8px',fontWeight:600,color:'var(--text2)'}},'← '+wk.label),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700}},f$(wk.totalAct)),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)'}},wk.totM1>0?f$(wk.totM1):'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:600,color:varM1col}},
                wk.varM1!==null?((wk.varM1>=0?'+':'')+fPct(wk.varM1,2)):'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)'}},wk.totEns>0?f$(wk.totEns):'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:600,color:varEnscol}},
                wk.varEns!==null?((wk.varEns>=0?'+':'')+fPct(wk.varEns,2)):'—')
            ),
            // Drill-down rows
            isOpen&&wk.days.map((day,di)=>
              tr({key:'d'+i+di,style:{background:'rgba(96,165,250,.04)',borderBottom:'.5px solid var(--bdr)'}},
                td({style:{padding:'3px 8px 3px 20px',color:'var(--text3)',fontSize:'9px'}},
                  day.date.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})),
                td({style:{padding:'3px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',
                  fontWeight:700,color:'#60a5fa'}},f$(day.actual)),
                td({style:{padding:'3px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',color:'var(--text3)'}},
                  day.m1>0?f$(day.m1):'—'),
                td({style:{padding:'3px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',
                  color:day.m1>0?Math.abs(day.actual-day.m1)/day.actual<.02?'#10b981':'var(--crit)':'var(--text3)'}},
                  day.m1>0?((day.actual>=day.m1?'+':'')+fPct((day.actual-day.m1)/day.m1,2)):'—'),
                td({style:{padding:'3px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'10px',color:'var(--text3)'}},
                  day.ens>0?f$(day.ens):'—'),
                td({style:{padding:'3px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',
                  color:day.ens>0?Math.abs(day.actual-day.ens)/day.actual<.02?'#10b981':'var(--crit)':'var(--text3)'}},
                  day.ens>0?((day.actual>=day.ens?'+':'')+fPct((day.actual-day.ens)/day.ens,2)):'—')
              )
            )
          ];
        }))
      ),
      // Summary footer
      weekHistory.length>=2&&div({style:{fontSize:'10px',color:'var(--text3)',
        background:'var(--surf2)',borderRadius:'var(--r)',padding:'8px 12px'}},
        span({style:{fontWeight:600,color:'var(--text)'}},'Spread: '),
        f$(Math.min(...models.allModels.filter(m=>m.forecast>0).map(m=>m.forecast))),
        ' – ',
        f$(Math.max(...models.allModels.filter(m=>m.forecast>0).map(m=>m.forecast))),
        span({style:{marginLeft:12,color:'#94a3b8'}},'Click any week row to see daily breakdown.')
      )
    )
  );
}

// REVENUE INTELLIGENCE ENGINE
// The thing you haven't thought of:
// Dollar value of OEPE gap + unrealized revenue
// Daypart erosion as competitive pressure signal
// Labor efficiency inflection analysis
function computeRevenueOpportunity(store, ds, settings) {
  const {p, t, loc} = store;
  const result = {};

  // 1. OEPE Dollar Gap — what is each second of OEPE improvement worth?
  const oepeGap = computeOepeDollarGap(p, t);
  if(oepeGap) result.oepe = oepeGap;

  // 2. DT Parked % Optimization — where is the efficiency sweet spot?
  const parkOpt = computeParkOptimization(loc, p, ds);
  if(parkOpt) result.parkOpt = parkOpt;

  // 3. Daypart Erosion — asymmetric decline signals competitive pressure
  const erosion = computeDaypartErosion(loc, ds, settings);
  if(erosion) result.erosion = erosion;

  // 4. TPPH Gap
  if(p.tpph>0 && t.tTpph>0 && p.tpph<t.tTpph) {
    const gap=t.tTpph-p.tpph, avgCheck=p.avgCheck>0?p.avgCheck:8.50;
    const addlTx=gap*8*4; // gap × crew × peak hrs
    result.tpph={gap:+gap.toFixed(2),dailyOpportunity:+(addlTx*avgCheck).toFixed(0),
      monthlyOpportunity:+(addlTx*avgCheck*30).toFixed(0),
      note:'TPPH gap of '+gap.toFixed(2)+' vs target. ~'+addlTx.toFixed(0)+' missed transactions/day at current check average.'};
  }

  // 5. Average Check Gap
  if(p.avgCheck>0 && t.tAvgCheck>0 && p.avgCheck<t.tAvgCheck) {
    const gap=t.tAvgCheck-p.avgCheck, dailyGC=Math.max((p.dtGC||0)+(p.tpph||0)*32,200);
    result.avgCheck={gap:+gap.toFixed(2),current:+p.avgCheck.toFixed(2),target:+t.tAvgCheck.toFixed(2),
      dailyOpportunity:+(gap*dailyGC).toFixed(0),monthlyOpportunity:+(gap*dailyGC*30).toFixed(0),
      note:'Check avg $'+p.avgCheck.toFixed(2)+' vs $'+t.tAvgCheck.toFixed(2)+' target. $'+gap.toFixed(2)+' gap × ~'+Math.round(dailyGC)+' daily transactions.'};
  }

  // 6. Labor % Overage. #164: resolveLaborTarget (tCrewLabor), not t.tLabor directly.
  const _laborTgt6=resolveLaborTarget(t);
  if(p.laborPct>0 && _laborTgt6>0 && p.laborPct>_laborTgt6) {
    const gap=p.laborPct-_laborTgt6, weekly=p.weeklySales||5000;
    result.labor={gapPct:+(gap*100).toFixed(2),weeklyDollarImpact:+(gap*weekly).toFixed(0),
      monthlyDollarImpact:+(gap*weekly*4.3).toFixed(0),
      note:'Labor '+( gap*100).toFixed(2)+'% over target. ~$'+(gap*weekly).toFixed(0)+'/week in excess labor at current sales pace.'};
  }

  // 7. OT Cost
  if(p.otHrs>0) {
    const rate=p.avgRate>0?p.avgRate:12, cost=p.otHrs*rate*0.5;
    result.ot={dailyOTHrs:+p.otHrs.toFixed(1),dailyOTCost:+cost.toFixed(0),
      weeklyOTCost:+(cost*7).toFixed(0),monthlyOTCost:+(cost*7*4.3).toFixed(0),
      note:p.otHrs.toFixed(1)+' OT hrs/day avg × $'+rate.toFixed(2)+' × 50% premium = ~$'+cost.toFixed(0)+'/day avoidable cost.'};
  }

  // 8. Cash O/S Exposure
  if(p.cashOSPct!=null && Math.abs(p.cashOSPct)>0.002) {
    const weekly=p.weeklySales||5000, exposure=Math.abs(p.cashOSPct)*weekly;
    result.cashExposure={osPct:p.cashOSPct,weeklyExposure:+exposure.toFixed(0),annualExposure:+(exposure*52).toFixed(0),
      note:'Cash O/S at '+fP(Math.abs(p.cashOSPct),2)+'=~$'+exposure.toFixed(0)+'/week ($'+(exposure*52).toFixed(0)+' annualized). '+(Math.abs(p.cashOSPct)>0.01?'INVESTIGATE.':'Monitor.')};
  }

  // Auto-first (data-integrity sweep signature #2) — items 9-12 below were ds.laborRows/
  // ctrlRows only, manual-only, so they all went stale/blank on auto/emailed-only days.
  // Ends on the last CLOSED business day, not literal "now" (signature #4) — otherwise
  // today's still-filling partial day drags every one of these 42-day averages toward
  // whatever fraction of a normal day has rung so far.
  const _lastClosed42 = lastClosedBusinessDay();
  const range42 = {s:addD(_lastClosed42,-41), e:_lastClosed42};

  // 9. Avg Check Momentum
  if(p.avgCheck>0){
    const range2 = {s:addD(_lastClosed42,-13), e:_lastClosed42};
    const range6 = {s:range42.s, e:addD(_lastClosed42,-14)};
    const ac2Vals = Object.values(metricSeries(ds, loc, range2, 'avgCheck')).filter(v=>v>0);
    const ac6Vals = Object.values(metricSeries(ds, loc, range6, 'avgCheck')).filter(v=>v>0);
    const ac2=ac2Vals.length?ac2Vals.reduce((a,b)=>a+b,0)/ac2Vals.length:0;
    const ac6=ac6Vals.length?ac6Vals.reduce((a,b)=>a+b,0)/ac6Vals.length:0;
    if(ac2>0&&ac6>0){
      const mom=(ac2-ac6)/ac6, wkGC=p.avgGC||500;
      result.avgCheckMomentum={current:+ac2.toFixed(2),prior:+ac6.toFixed(2),momentum:+mom.toFixed(4),
        direction:mom>=0?'up':'down',weeklyImpact:+(mom*ac6*wkGC*7).toFixed(0),
        note:'Avg check '+(mom>=0?'up':'down')+' '+(Math.abs(mom)*100).toFixed(2)+'% vs prior 4 wks. '
          +(mom<-0.02?'Investigate upsell, suggestive selling, combo attachment.':mom>0.02?'Positive momentum — protect with LTO & combo focus.':'Avg check stable.')};
    }
  }

  // 10. DT Sales Mix
  const dtVals=Object.values(metricSeries(ds, loc, range42, 'dtMixPct')).filter(v=>v>0);
  if(dtVals.length>=5){
    const dtMix=dtVals.reduce((a,b)=>a+b,0)/dtVals.length;
    const tDT=t.tDtPct||0.70, gap=tDT-dtMix;
    if(Math.abs(gap)>0.03)
      result.dtSalesMix={actual:+dtMix.toFixed(4),target:+tDT.toFixed(4),gap:+gap.toFixed(4),
        weeklyImpact:+(Math.abs(gap)*(p.weeklySales||30000)).toFixed(0),
        note:'DT mix '+(dtMix*100).toFixed(2)+'% vs '+(tDT*100).toFixed(2)+'% target. '
          +(gap>0.05?'Under-performing DT — check window time, headset, pre-sell.':gap<-0.05?'Strong DT mix. Monitor FC/Kiosk.':'Within range.')};
  }

  // 11. Salaried Manager Compliance
  const salVals=Object.values(metricSeries(ds, loc, range42, 'salaryMgrHrs'));
  if(salVals.length>=5){
    const avgSal=salVals.reduce((a,b)=>a+b,0)/salVals.length, tSal=t.tSalMgrHrs||8;
    if(Math.abs(tSal-avgSal)>0.5)
      result.salMgrCompliance={actual:+avgSal.toFixed(1),target:tSal,gapHrs:+(tSal-avgSal).toFixed(1),
        weeklyImpact:+((tSal-avgSal)*(p.avgRate||13)*7).toFixed(0),
        note:'Sal mgr avg '+avgSal.toFixed(1)+'h/day vs '+tSal+'h target. '
          +(tSal-avgSal>1?'Under-floor: inadequate mgmt coverage.':tSal-avgSal<-1?'Over-floor: review swing efficiency.':'Within tolerance.')};
  }

  // 12. Promo / Discount Drag
  const promoVals=Object.values(metricSeries(ds, loc, range42, 'promoAmt')).filter(v=>v>0);
  if(promoVals.length>=5){
    const avgD=promoVals.reduce((a,b)=>a+b,0)/promoVals.length;
    const pPct=(p.weeklySales||30000)/7>0?avgD/((p.weeklySales||30000)/7):0;
    if(pPct>0.02)
      result.promoDrag={avgDaily:+avgD.toFixed(2),promoPct:+pPct.toFixed(4),
        weeklyImpact:+(avgD*7).toFixed(0),annualImpact:+(avgD*365).toFixed(0),
        note:'Avg $'+avgD.toFixed(0)+'/day promos ('+(pPct*100).toFixed(2)+'% of sales). '
          +(pPct>0.08?'HIGH — investigate unauthorized discounts/meal abuse.':pPct>0.04?'ELEVATED — review authorization workflow.':'Monitor.')};
  }

  return result;
}

// Daybreak crispening (2026-12-13, memory/plan-daybreak-rollout-2026-12-09.md) — the ~10
// Opportunity Deep Dive cards below each used to be a whole-card translucent-alpha wash
// (background: rgba(hue,.04-.08) + a matching ~.2-.35-alpha border), the exact "faded/pastel"
// shape the Daybreak pass converts elsewhere to a neutral surface + solid accent bar
// (visit-readiness.js's "Why:" callout, at-a-glance.js's tileHead()). Each card carries its own
// CATEGORICAL hue (amber=TPPH, blue=DT sales mix, indigo=parked%/promo, red/green=direction of a
// gap) rather than a 4-tone good/warn/crit/muted severity read — forcing all of them onto
// StatusPill's fixed enum would lose that distinction (not every card is "good vs bad", some are
// just "this is the DT category" vs "this is the labor category"), so this keeps each card's own
// hue as a solid LEFT ACCENT BAR on a neutral surface instead of collapsing it onto a tone that
// doesn't fit, or inventing a new palette.
function OppCard({color, radius='var(--rl)', padding='12px 16px', marginBottom, children}) {
  return div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderLeft:`3px solid ${color}`,
    borderRadius:radius,padding,marginBottom}}, ...(Array.isArray(children)?children:[children]));
}

function RevenueIntelligence({stores, ds, settings, userEvents, onSelectStore, onClose}) {
  // peaksSvcRows/peaksSalesRows are lazy-loaded (egress audit, 2026-11-20) -- this panel's
  // empty-state message below reads peaksSvcRows directly to tell "file loaded, store not in
  // it" apart from "no file loaded at all", and computeRevenueOpportunity (just below) feeds
  // engine/revenue-opportunity.js's computeDaypartErosion, which reads both. Trigger here so
  // neither is stuck reading the pre-load state.
  ensureLazyFill('peaksSvcRows');
  ensureLazyFill('peaksSalesRows');
  const [selStore, setSelStore] = useState(stores[0]?.loc||'');
  const store = stores.find(s=>s.loc===selStore)||stores[0];
  const [modelDate, setModelDate] = useState(fmtDI(addD(new Date(),1)));

  const opData = useMemo(()=>{
    if(!store) return null;
    return computeRevenueOpportunity(store, ds, settings);
  },[store,ds,settings]);

  const models = useMemo(()=>{
    if(!store||!ds||!ds.loaded) return null;
    try{return forecastModels(store.loc, new Date(modelDate+'T12:00:00'), ds, {...settings,_userEvents:userEvents});}
    catch{return null;}
  },[store,ds,settings,modelDate]);

  // District-wide opportunity ranking
  const districtOps = useMemo(()=>{
    return stores.map(s=>{
      const op = computeRevenueOpportunity(s, ds, settings);
      return {...s, oepeMo:op.oepe?.monthlyOpportunity||0, hasCompSig:op.erosion?.competitiveSignal||false,
        worstSlice:op.erosion?.worstSlice, erosionTrend:op.erosion?.worstTrend||0, opData:op};
    }).sort((a,b)=>b.oepeMo-a.oepeMo);
  },[stores,ds]);

  const totalDistrictOpp = districtOps.reduce((a,s)=>a+(s.oepeMo||0),0);

  // Panel-not-popup conversion (2026-12-13, Panel Readiness triage Batch 1) -- RevenueIntelligence
  // used to carry its own ModalShell internally (no wrapper at the App.js call site); now
  // RoutePanelShell, same "shell inside the component" pattern as pricing-engine.js/
  // fob-analysis.js, so this is routePanel==='revintel' instead of a showRevIntel modal flag.
  return h(RoutePanelShell,{
    title:'💡 Revenue Intelligence Engine', onBack:onClose,
    // dispatch 2026-11-10 (KB rollout) -- InfoIcon lives in `subtitle`, never `title`: ModalShell
    // passes `title` straight into ScreenshotShareButton's slugify(title)/native-share title,
    // both of which expect a plain string -- a React node there degrades the screenshot filename
    // and could throw at the Web Share API boundary. Same reason store_one_pager_guide etc. all
    // wire InfoIcon through subtitle instead.
    subtitle:h('span',null,'OEPE dollar value · Unrealized revenue · Daypart erosion · Competitive pressure signals · Multi-model projections',h(InfoIcon,{articleKey:'revenue_intelligence'})),
    headerExtra: btn({onClick:()=>window.print(),className:'btn btn-sm',style:{fontSize:'9px'},title:'Print / Save as PDF'},'🖨 Print / PDF'),
  },

        // District opportunity summary
        div({style:{padding:'12px 18px',borderBottom:'.5px solid var(--bdr)',background:'var(--surf2)'}},
          div({style:{display:'flex',gap:16,flexWrap:'wrap',alignItems:'center'}},
            div(null,
              div({style:{fontSize:'10px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px'}},
                'District OEPE Revenue Opportunity (Monthly)'),
              div({style:{fontFamily:'var(--mono)',fontSize:'24px',fontWeight:700,color:'#f59e0b'}},
                totalDistrictOpp>0?f$(totalDistrictOpp):'Calculate below')
            ),
            div({style:{fontSize:'10px',color:'var(--text3)',maxWidth:360,lineHeight:1.6}},
              'If every store closed its OEPE gap to target, this is the estimated monthly revenue increase from additional throughput. Each second of improvement has a store-specific dollar value shown below.'
            ),
            districtOps.filter(s=>s.hasCompSig).length>0&&h(AlertBanner,{tone:'crit',
              label:'🔍 '+districtOps.filter(s=>s.hasCompSig).length+' competitive pressure signal'+(districtOps.filter(s=>s.hasCompSig).length>1?'s':'')+' detected'},
              districtOps.filter(s=>s.hasCompSig).map(s=>s.name.split(' ')[0]).join(', '))
          )
        ),

        // Store selector + detail
        div({style:{padding:'12px 18px'}},
          div({style:{display:'flex',gap:8,marginBottom:14,flexWrap:'wrap',alignItems:'center'}},
            sel({value:selStore,onChange:e=>setSelStore(e.target.value),
              style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'12px',padding:'6px 10px'}},
              stores.map(s=>opt({key:s.loc,value:s.loc},s.name+' #'+s.loc))
            ),
            btn({className:'btn btn-sm',onClick:()=>{if(store)onSelectStore(store);onClose();}},
              '→ Open Store Dashboard')
          ),

          store&&opData&&div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:16}},

            // OEPE Dollar Value card
            opData.oepe?h(OppCard,{color:'#f59e0b',padding:'14px 16px'},
              div({style:{fontSize:'11px',fontWeight:700,color:'#f59e0b',marginBottom:10}},'⏱ OEPE Revenue Gap'),
              div({style:{fontFamily:'var(--mono)',fontSize:'22px',fontWeight:700,color:'#f59e0b',marginBottom:4}},
                f$(opData.oepe.monthlyOpportunity)+'/mo'),
              div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:10}},
                'Estimated additional revenue if total-day OEPE reaches '+store.t.tOepe+'s target'),
              [
                ['Current OEPE', Math.round(store.p.oepe)+'s'],
                ['Target OEPE', store.t.tOepe+'s'],
                ['Gap', opData.oepe.gapSec.toFixed(1)+'s'],
                ['$/second of improvement', f$(opData.oepe.valuePerSecond)],
                ['Extra cars/hr at target', '+'+opData.oepe.addlCarsPerHour.toFixed(1)],
                ['Extra revenue/day', f$(opData.oepe.dailyOpportunity)],
              ].map(([l,v],i)=>div({key:i,style:{display:'flex',justifyContent:'space-between',fontSize:'10px',padding:'3px 0',borderBottom:i<5?'.5px solid rgba(245,158,11,.15)':'none'}},
                span({style:{color:'var(--text3)'}},l),
                span({style:{fontFamily:'var(--mono)',fontWeight:600}},v)
              ))
            ):div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'14px',display:'flex',alignItems:'center',justifyContent:'center',color:'var(--text3)',fontSize:'11px'}},'OEPE on target — no gap'),

            // Daypart Erosion card
            opData.erosion?h(OppCard,{color:opData.erosion.competitiveSignal?'var(--crit)':'#34d399',padding:'14px 16px'},
              div({style:{fontSize:'11px',fontWeight:700,color:opData.erosion.competitiveSignal?'var(--crit)':'#34d399',marginBottom:10}},
                opData.erosion.competitiveSignal?'🔍 Competitive Pressure Detected':'📊 Daypart Trend Analysis'),
              div({style:{fontSize:'10px',color:'var(--text2)',lineHeight:1.6,marginBottom:10}},opData.erosion.explanation),
              Object.entries(opData.erosion.erosion).map(([sl,data],i)=>div({key:i,style:{
                display:'flex',justifyContent:'space-between',fontSize:'10px',padding:'4px 0',
                borderBottom:i<Object.keys(opData.erosion.erosion).length-1?'.5px solid var(--bdr)':'none'}},
                span({style:{textTransform:'capitalize',fontWeight:600}},sl),
                div({style:{display:'flex',gap:10}},
                  span({style:{fontFamily:'var(--mono)',color:'var(--text3)'}},f$(data.avgRecent)+'/day'),
                  span({style:{fontFamily:'var(--mono)',fontWeight:700,color:data.trend>=0?'#10b981':'var(--crit)'}},
                    (data.trend>=0?'+':'')+fPct(data.trend,2))
                )
              ))
            ):div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'14px',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',color:'var(--text3)',fontSize:'11px',textAlign:'center',gap:4}},
              (ds&&ds.peaksSvcRows&&ds.peaksSvcRows.some(r=>String(r.loc||'').trim()===String(store.loc||'').trim()))
                ?'📊 Daypart sales data not found in this 3 Peaks export — need 3+ recent and 3+ older rows per daypart'
                :'Load 3 Peaks data to unlock daypart erosion analysis'),

            // Parked % Optimization card
            opData.parkOpt&&h(OppCard,{color:'#a5b4fc',radius:'var(--r)',padding:'12px 14px'},
              div({style:{fontSize:'11px',fontWeight:700,color:'#a5b4fc',marginBottom:8}},'🚗 DT Parked % Optimization'),
              div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:8}},opData.parkOpt.note),
              div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:6}},
                [{l:'Your optimal (by data)',v:opData.parkOpt.optimalParkPct+'%',c:'#a5b4fc'},
                 {l:'Current avg',v:opData.parkOpt.currentParkPct.toFixed(2)+'%',c:'var(--text)'},
                 {l:'Best TPPH found',v:opData.parkOpt.bestTPPH.toFixed(2),c:'#a5b4fc'},
                 {l:'Current TPPH',v:(opData.parkOpt.currentTPPH||0).toFixed(2),c:'var(--text)'},
                ].map((k,i)=>div({key:i,style:{textAlign:'center',background:'var(--surf3)',borderRadius:'var(--r)',padding:'6px'}},
                  div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:2}},k.l),
                  div({style:{fontFamily:'var(--mono)',fontWeight:700,color:k.c}},k.v)
                ))
              )
            )
          ),

          // ── TPPH Gap card
          opData&&opData.tpph&&h(OppCard,{color:'#fbbf24',marginBottom:8},
            div({style:{fontSize:'11px',fontWeight:700,color:'#fbbf24',marginBottom:4}},'⚡ TPPH Efficiency Gap'),
            div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:8}},opData.tpph.note),
            div({style:{display:'flex',gap:8}},
              ...[['TPPH Gap',opData.tpph.gap.toFixed(2)],
                  ['Extra TX/Day','+'+opData.tpph.dailyOpportunity&&(opData.tpph.dailyOpportunity/8.5).toFixed(0)],
                  ['Daily Opp',f$(opData.tpph.dailyOpportunity)],
                  ['Monthly Opp',f$(opData.tpph.monthlyOpportunity)]
              ].map(([l,v],i)=>div({key:i,style:{flex:1,background:'var(--surf2)',borderRadius:'var(--r)',padding:'8px',textAlign:'center'}},
                div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:2}},l),
                div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'12px'}},v)
              ))
            )
          ),

          // ── Labor Cost card
          opData&&opData.labor&&h(OppCard,{color:opData.labor.gapPct>0?'var(--crit)':'#10b981',marginBottom:8},
            div({style:{fontSize:'11px',fontWeight:700,color:opData.labor.gapPct>0?'var(--crit)':'#10b981',marginBottom:4}},
              opData.labor.gapPct>0?'⚠ Labor % Overage':'✓ Labor Efficiency'),
            div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:8}},opData.labor.note),
            div({style:{display:'flex',gap:8}},
              ...[['Gap',opData.labor.gapPct.toFixed(2)+'%'],
                  ['Weekly Impact',f$(opData.labor.weeklyDollarImpact)],
                  ['Monthly Impact',f$(opData.labor.monthlyDollarImpact)]
              ].map(([l,v],i)=>div({key:i,style:{flex:1,background:'var(--surf2)',borderRadius:'var(--r)',padding:'8px',textAlign:'center'}},
                div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:2}},l),
                div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'12px',
                  color:opData.labor.gapPct>0&&l==='Gap'?'var(--crit)':'inherit'}},v)
              ))
            )
          ),

          // ── OT Cost card
          opData&&opData.ot&&opData.ot.weeklyOTCost>50&&h(OppCard,{color:'#fb923c',marginBottom:8},
            div({style:{fontSize:'11px',fontWeight:700,color:'#fb923c',marginBottom:4}},'⏱ OT Cost Exposure'),
            div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:8}},opData.ot.note),
            div({style:{display:'flex',gap:8}},
              ...[['OT Hrs/Day',opData.ot.dailyOTHrs.toFixed(1)],
                  ['Weekly Cost','$'+opData.ot.weeklyOTCost],
                  ['Monthly Cost','$'+opData.ot.monthlyOTCost]
              ].map(([l,v],i)=>div({key:i,style:{flex:1,background:'var(--surf2)',borderRadius:'var(--r)',padding:'8px',textAlign:'center'}},
                div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:2}},l),
                div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'12px'}},v)
              ))
            )
          ),

          // ── Cash Exposure card
          opData&&opData.cashExposure&&h(OppCard,{color:'var(--crit)',marginBottom:8},
            div({style:{fontSize:'11px',fontWeight:700,color:'var(--crit)',marginBottom:4}},'💰 Cash O/S Exposure'),
            div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:8}},opData.cashExposure.note),
            div({style:{display:'flex',gap:8}},
              ...[['O/S %',fP(Math.abs(opData.cashExposure.osPct),2)],
                  ['Weekly',f$(opData.cashExposure.weeklyExposure)],
                  ['Annualized',f$(opData.cashExposure.annualExposure)]
              ].map(([l,v],i)=>div({key:i,style:{flex:1,background:'var(--surf2)',borderRadius:'var(--r)',padding:'8px',textAlign:'center'}},
                div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:2}},l),
                div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'12px',color:'var(--crit)'}},v)
              ))
            )
          ),

          // ── Avg Check Momentum card
          opData&&opData.avgCheckMomentum&&h(OppCard,{color:opData.avgCheckMomentum.direction==='up'?'#10b981':'var(--crit)',marginBottom:8},
            div({style:{fontSize:'11px',fontWeight:700,color:opData.avgCheckMomentum.direction==='up'?'#10b981':'var(--crit)',marginBottom:4}},
              opData.avgCheckMomentum.direction==='up'?'📈 Avg Check Momentum — Positive':'📉 Avg Check Momentum — Declining'),
            div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:8}},opData.avgCheckMomentum.note),
            div({style:{display:'flex',gap:8}},
              ...[['2-Wk Avg','$'+opData.avgCheckMomentum.current],
                  ['Prior Avg','$'+opData.avgCheckMomentum.prior],
                  ['Wk Impact',f$(opData.avgCheckMomentum.weeklyImpact)]
              ].map(([l,v],i)=>div({key:i,style:{flex:1,background:'var(--surf2)',borderRadius:'var(--r)',padding:'8px',textAlign:'center'}},
                div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:2}},l),
                div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'12px'}},v)
              ))
            )
          ),

          // ── DT Sales Mix card
          opData&&opData.dtSalesMix&&h(OppCard,{color:'#60a5fa',marginBottom:8},
            div({style:{fontSize:'11px',fontWeight:700,color:'#60a5fa',marginBottom:4}},'🚗 DT Sales Mix'),
            div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:8}},opData.dtSalesMix.note),
            div({style:{display:'flex',gap:8}},
              ...[['Actual',fP(opData.dtSalesMix.actual,2)],
                  ['Target',fP(opData.dtSalesMix.target,2)],
                  ['Wk Opp',f$(opData.dtSalesMix.weeklyImpact)]
              ].map(([l,v],i)=>div({key:i,style:{flex:1,background:'var(--surf2)',borderRadius:'var(--r)',padding:'8px',textAlign:'center'}},
                div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:2}},l),
                div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'12px',color:'#60a5fa'}},v)
              ))
            )
          ),

          // ── Salaried Manager Compliance card
          opData&&opData.salMgrCompliance&&h(OppCard,{color:opData.salMgrCompliance.gapHrs>0?'#f59e0b':'#10b981',marginBottom:8},
            div({style:{fontSize:'11px',fontWeight:700,color:opData.salMgrCompliance.gapHrs>0?'#f59e0b':'#10b981',marginBottom:4}},'👔 Salaried Mgr Compliance'),
            div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:8}},opData.salMgrCompliance.note),
            div({style:{display:'flex',gap:8}},
              ...[['Actual',opData.salMgrCompliance.actual+'h'],
                  ['Target',opData.salMgrCompliance.target+'h'],
                  ['Wk Impact',f$(Math.abs(opData.salMgrCompliance.weeklyImpact))]
              ].map(([l,v],i)=>div({key:i,style:{flex:1,background:'var(--surf2)',borderRadius:'var(--r)',padding:'8px',textAlign:'center'}},
                div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:2}},l),
                div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'12px'}},v)
              ))
            )
          ),

          // ── Promo / Discount Drag card
          opData&&opData.promoDrag&&h(OppCard,{color:'#a5b4fc',marginBottom:8},
            div({style:{fontSize:'11px',fontWeight:700,color:'#a5b4fc',marginBottom:4}},'🏷 Promo / Discount Drag'),
            div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:8}},opData.promoDrag.note),
            div({style:{display:'flex',gap:8}},
              ...[['Avg/Day','$'+opData.promoDrag.avgDaily],
                  ['Wk Total',f$(opData.promoDrag.weeklyImpact)],
                  ['Annual',f$(opData.promoDrag.annualImpact)]
              ].map(([l,v],i)=>div({key:i,style:{flex:1,background:'var(--surf2)',borderRadius:'var(--r)',padding:'8px',textAlign:'center'}},
                div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:2}},l),
                div({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'12px',color:'#a5b4fc'}},v)
              ))
            )
          ),

          // Multi-model projection panel
          store&&div({style:{border:'.5px solid var(--bdr)',borderRadius:'var(--rl)',overflow:'hidden',marginBottom:12}},
            div({style:{padding:'8px 14px',background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)',display:'flex',gap:10,alignItems:'center'}},
              div({style:{fontSize:'11px',fontWeight:600}},'Multi-Model Projection'),
              inp({type:'date',value:modelDate,onChange:e=>setModelDate(e.target.value),
                style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'11px',padding:'3px 7px'}})
            ),
            store&&h(ModelComparisonPanel,{loc:store.loc,date:new Date(modelDate+'T12:00:00'),ds,settings,userEvents})
          ),

          // District OEPE opportunity ranked list
          div({style:{border:'.5px solid var(--bdr)',borderRadius:'var(--rl)',overflow:'hidden'}},
            div({style:{padding:'8px 14px',background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)',fontSize:'11px',fontWeight:600}},'District OEPE Opportunity Ranking'),
            div({style:{overflowX:'auto'}},
              tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
                h('thead',null,tr(null,
                  ...[['Store',''],['OEPE Gap',''],['$/second',''],['$/month opp',''],['Daypart Signal','']].map(([l])=>
                    th({style:{padding:'5px 10px',background:'var(--surf3)',fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text2)',textAlign:'left',borderBottom:'.5px solid var(--bdr)'}},l)
                  )
                )),
                h('tbody',null,districtOps.map((s,i)=>tr({key:s.loc,style:{borderBottom:'.5px solid var(--bdr)',
                  background:selStore===s.loc?'rgba(245,158,11,.06)':'transparent',cursor:'pointer'},
                  onClick:()=>setSelStore(s.loc)},
                  td({style:{padding:'5px 10px',fontWeight:600}},s.name),
                  td({style:{padding:'5px 10px',fontFamily:'var(--mono)',color:s.oepeMo>0?'#f59e0b':'#10b981'}},
                    s.opData?.oepe?s.opData.oepe.gapSec.toFixed(1)+'s':'On target ✓'),
                  td({style:{padding:'5px 10px',fontFamily:'var(--mono)'}},
                    s.opData?.oepe?f$(s.opData.oepe.valuePerSecond):'—'),
                  td({style:{padding:'5px 10px',fontFamily:'var(--mono)',fontWeight:s.oepeMo>5000?700:400,color:s.oepeMo>5000?'#f59e0b':'var(--text)'}},
                    s.oepeMo>0?f$(s.oepeMo):'—'),
                  td({style:{padding:'5px 10px'}},
                    s.hasCompSig?span({style:{fontSize:'9px',color:'var(--crit)',fontWeight:700}},'🔍 Comp pressure — '+s.worstSlice):
                    s.erosionTrend<-0.04?span({style:{fontSize:'9px',color:'#f59e0b'}},
                      '⚠ '+( s.worstSlice||'')+ ' declining'):
                    span({style:{fontSize:'9px',color:'#34d399'}},'✓ Stable'))
                )))
              )
            )
          )
        )
  );
}

// REGISTER AUDIT — NARRATIVE ENGINE
// ── RevealName — dispatch #38, the reveal-UI half of dispatch #37's identity-vault architecture ──
// ⚠️ dispatch #200 (Task Group B, 2026-08-28) — Register Audit itself no longer calls this
// component. Owner, live: "on the Register Audit tab, no need to hide the employee names here.
// anyone with access to register audit on qsrsoft can see names anyway." Investigated before
// changing anything (register-audit.js's own header comment has the full measurement): the raw
// name (audit_rows.emp) was ALREADY present, unredacted, in every row this app loads into
// ds.auditRows — analyzeRegisterAudit() was simply discarding it before this dispatch. So the
// click/reason/RPC/log gate below never actually withheld the name from this app's own already-
// loaded client state, only from rendering it — removing it for Register Audit is a display-only
// change, not a new data exposure. RegisterAuditTab/RegisterAuditNarrative below now render
// `e.empName` directly. This component is KEPT UNCHANGED and still load-bearing for Security
// Findings (security-panel.js imports it and calls it with `token: group.empToken`) — THAT
// surface's underlying data genuinely has no raw name alongside the token (security_findings is
// built from a token-keyed aggregate, not audit_rows' per-row shape), so its reveal-with-reason/
// audit-log trail is a real confidentiality boundary, not a redundant one, and dispatch #200's own
// scope explicitly leaves it alone.
// analyzeRegisterAudit's employee objects carry only e.id (a token) now, by design (dispatch
// #37 §4 — "blind mode" default, not a data gap). This is the ONE place that resolves a token
// back to a real name: a deliberate click, a required reason, logged server-side by
// reveal_employee_identity() itself — this component does none of the role-gating or logging
// logic client-side, it only calls the RPC and renders whatever it returns or rejects with.
// `cache` (token -> name) is lifted to RegisterAuditTab so revealing one employee once resolves
// them everywhere else in the same panel view without a second prompt or RPC call.
function RevealName({token, cache, onReveal}) {
  const [busy, setBusy] = React.useState(false);
  const [err, setErr]   = React.useState(null);

  // Pre-backfill rows (dispatch #37) have no token yet -- analyzeRegisterAudit falls back to
  // the literal string 'Unknown' for e.id in that case. Nothing to reveal; render it plainly,
  // same as before this dispatch, rather than a click target that can never resolve.
  if (!token || token === 'Unknown') return span({style:{color:'var(--text3)'}}, 'Unknown');

  const name = cache ? cache[token] : null;
  if (name) return span(null, name);

  const reveal = async (e) => {
    e?.stopPropagation?.();
    if (busy) return;
    const reason = typeof window !== 'undefined'
      ? window.prompt('Reason for revealing this employee\'s identity (required — logged):', '')
      : '';
    if (!reason || !reason.trim()) return; // cancelled or left blank -- no prompt loop, no call
    if (!supabase) { setErr('Not connected to Supabase'); return; }
    setBusy(true); setErr(null);
    try {
      const { data, error } = await supabase.rpc('reveal_employee_identity', { p_token: token, p_reason: reason.trim() });
      if (error) { setErr(error.message); return; }
      onReveal(token, data);
    } catch (ex) {
      setErr(ex?.message || 'Reveal failed');
    } finally {
      setBusy(false);
    }
  };

  return span({
    onClick: reveal,
    title: err ? err : 'Click to reveal — reason required, logged',
    style: {cursor: busy?'wait':'pointer', color: err?'var(--crit)':'var(--amber)',
      textDecoration:'underline dotted', fontSize:'inherit'},
  }, busy ? 'revealing…' : err ? '⚠ reveal failed' : '🔒 reveal');
}

// dispatch #200 -- empName() is the one place this narrative resolves an employee's display
// name, so every paragraph agrees on the same fallback (pre-#37-backfill rows have no name).
const empName = e => (e&&e.empName) || (e&&e.id) || 'Unknown';

function RegisterAuditNarrative({auditData, store, ds}) {
  if(!auditData||!auditData.employees||!auditData.employees.length) return null;
  const {p, t} = store;
  const employees = auditData.employees;
  const wxR = ds ? ds.weatherRows&&ds.weatherRows.length>0 ? ds.weatherRows[ds.weatherRows.length-1] : null : null;

  // Find patterns
  const highRisk = employees.filter(e=>e.riskScore>=40);
  const medRisk  = employees.filter(e=>e.riskScore>=40&&e.riskScore<=70);
  // `e.cashOS` is `null` (not `0`) when this employee has no real cash-O/S reading at all (GH
  // #1314's endpoint migration found the auto-pulled Register Audit source doesn't expose this
  // field) -- excluded here via `.filter(e=>e.cashOS!=null)` BEFORE sorting/picking "worst," so
  // an employee with genuinely unknown cash O/S can never be singled out in the narrative below
  // as having "the most significant cash variance" when the real answer is "no data."
  const cashKnown = employees.filter(e=>e.cashOS!=null);
  const topCash  = [...cashKnown].sort((a,b)=>(b.cashOS||0)-(a.cashOS||0)).slice(0,3).filter(e=>Math.abs(e.cashOS||0)>2);
  const topVoids = [...employees].sort((a,b)=>(b.voids||0)-(a.voids||0)).slice(0,3).filter(e=>(e.voids||0)>0);
  const topDisc  = [...employees].sort((a,b)=>(b.discPct||0)-(a.discPct||0)).slice(0,3).filter(e=>(e.discPct||0)>.15);
  const avgDrawer= employees.reduce((a,e)=>a+(e.drawerOpens||0),0)/employees.length;
  const highOpens= employees.filter(e=>(e.drawerOpens||0)>avgDrawer*1.5);

  // Build narrative paragraphs
  const paras = [];

  // Opening: overall picture
  const totalRisk = highRisk.length;
  const riskPct = (totalRisk/employees.length*100).toFixed(2);
  paras.push({
    type: totalRisk>5?'crit':totalRisk>2?'watch':'ok',
    title: 'Overall Controls Picture',
    text: employees.length===0
      ? 'No employee-level register data is available for this period.'
      : totalRisk===0
        ? `Controls reviewed across ${employees.length} employees. ${employees.filter(e=>e.riskScore>=15).length} employees show minor deviations worth monitoring. No registers are triggering high-risk thresholds at this time — cash variance is within normal range, void activity is not concentrated, and no unusual discount patterns found.`
        : `Out of ${employees.length} employees reviewed, ${totalRisk} (${riskPct}%) are showing elevated risk indicators that warrant direct attention. ${medRisk.length} more fall in the watch category. The concerns are not distributed randomly — they concentrate in specific individuals and specific patterns, which points toward behavior rather than system error.`
  });

  // Cash O/S narrative. When NO employee has a real cash-O/S reading (GH #1314: the auto-pulled
  // Register Audit source doesn't expose this field), say so plainly instead of silently
  // skipping the paragraph -- "no data" and "verified clean" must never look the same.
  if(employees.length>0 && cashKnown.length===0) {
    paras.push({ type:'watch', title:'Cash Over/Short',
      text:'Cash O/S data is not available from the automated Register Audit pull for this period — the underlying QSRSoft report doesn\'t expose this field. No cash-variance read is possible until a manual upload or a different source covers it.' });
  } else if(topCash.length>0) {
    const worst = topCash[0];
    const patternNote = cashKnown.filter(e=>Math.abs(e.cashOS||0)>1).length>=3
      ? `The cash variance pattern is spread across ${cashKnown.filter(e=>Math.abs(e.cashOS||0)>1).length} employees, which can indicate a systemic issue — possibly incorrect change-making procedure, inconsistent counting protocols at shift change, or a manager not catching variances before closeout.`
      : `The variance is concentrated in 1–2 employees rather than spread across the team, which is more consistent with an individual behavior issue than a process failure.`;
    paras.push({
      type: Math.abs(worst.cashOS||0)>10?'crit':'watch',
      title: 'Cash Over/Short',
      text: [
        'The most significant cash variance belongs to ',
        empName(worst),
        `, running ${worst.cashOS>=0?'+':'-'}${fmtMoney(Math.abs(worst.cashOS||0))} over/short across their shifts. ${Math.abs(worst.cashOS||0)>10?'At this level, the variance is too large and consistent to attribute to counting error alone — this warrants a video review of their drawer interactions.':'This is at the upper edge of acceptable variance but not yet in the territory that demands escalation.'} ${patternNote}`,
      ],
    });
  }

  // Void pattern narrative
  if(topVoids.length>0) {
    const worst = topVoids[0];
    const totalVoids = employees.reduce((a,e)=>a+(e.voids||0),0);
    const avgVoids = totalVoids/employees.length;
    const isConcentrated = (worst.voids||0)>avgVoids*3;
    paras.push({
      type: (worst.voids||0)>10||(p.tRedAPct||0)>(.005)?'crit':'watch',
      title: 'Void & Refund Activity',
      text: [
        `Total void activity across the team averages ${avgVoids.toFixed(1)} per employee. `,
        empName(worst),
        ` is running at ${worst.voids} voids — ${isConcentrated?`3× the store average, which is statistically significant and not consistent with normal order correction. Voids concentrated in one employee, especially if they cluster after close or in periods of low supervision, are a primary integrity indicator.`:`above average but not at a level that definitively indicates a pattern.`} ${(p.tRedAPct||0)>(t.tRedAPct||.003)*1.5?'Combined with the elevated T-Red After rate for this store, the void pattern strengthens the case for a closer look at specific transactions.':''}`,
      ],
    });
  }

  // Discount narrative
  if(topDisc.length>0) {
    const worst = topDisc[0];
    paras.push({
      type: (worst.discPct||0)>.25?'crit':'watch',
      title: 'Discount & Meal Activity',
      text: [
        empName(worst),
        ` is applying discounts on ${fP(worst.discPct||0,2)} of transactions — ${(worst.discPct||0)>.20?'well above':(worst.discPct||0)>.12?'above':'near'} the expected range. Discount rates above 15% on a consistent basis either indicate a misunderstanding of discount eligibility, a habit of applying unauthorized discounts to drive tips or personal relationships, or systematic meal fraud. Cross-reference these transactions with the Meal Activity report to determine if the employee meals policy explains the rate or if there's an unexplained gap.`,
      ],
    });
  }

  // Interleaves RevealName elements for a list of employees with ', ' separators — used by
  // both Drawer Open Frequency below and the Recommended Actions block. Returns an array of
  // (string|element), never a joined string, since a name can't be a raw string until revealed.
  const namesList = emps => [emps.map(empName).join(', ')];

  // Drawer opens
  if(highOpens.length>0) {
    paras.push({
      type: 'watch',
      title: 'Drawer Open Frequency',
      text: [
        ...namesList(highOpens),
        ` ${highOpens.length>1?'are':'is'} opening the drawer at ${highOpens[0].drawerOpens} times — significantly more than the ${Math.round(avgDrawer)} team average. Every non-tendered drawer open is an integrity exposure. Frequent opens that don't correspond to cash transactions are worth investigating, particularly if they coincide with periods of high cash variance.`,
      ],
    });
  }

  // What to do — each entry is either a plain string OR an array of (string|element), since
  // the "pull video" action embeds up to 2 employee names that may need a reveal click.
  const actions = [];
  if(highRisk.length>0) actions.push(['Pull video on the top '+Math.min(2,highRisk.length)+' risk employee'+(highRisk.length>1?'s':'')+' (', ...namesList(highRisk.slice(0,2)), ') for a representative week of transactions.']);
  if(topVoids.length>0) actions.push('Cross-reference void report with T-Red After report — are voids happening after the transaction is tendered?');
  if(topCash.length>0) actions.push('Implement supervisor double-count at shift change for any drawer running >±$3 consistently.');
  if(topDisc.length>0) actions.push('Pull the Meal Activity log for the high-discount employees and compare to scheduled hours.');
  if(actions.length===0) actions.push('Continue monitoring. Set a 30-day alert threshold — if any metric crosses the amber level, escalate immediately.');

  // Flatten numbered actions into ONE children array (mirrors the old '\n'-joined string,
  // rendered with whiteSpace:'pre-line' below) — each action is prefixed '<n>. ', separated
  // by '\n' from the next, its body either the plain string or the mixed name-bearing array.
  const actionParts = actions.flatMap((a,i)=>[
    (i+1)+'. ', ...(Array.isArray(a)?a:[a]), i<actions.length-1?'\n':'',
  ]);
  paras.push({type:'fc',title:'Recommended Actions',text:actionParts});

  const colMap={crit:'var(--crit)',watch:'var(--warn)',ok:'#10b981',fc:'#60a5fa'};
  const bgMap={crit:'rgba(239,68,68,.05)',watch:'rgba(245,158,11,.05)',ok:'rgba(16,185,129,.04)',fc:'rgba(96,165,250,.05)'};

  return div({style:{marginTop:14}},
    div({style:{fontSize:'11px',fontWeight:700,color:'var(--text2)',marginBottom:10,textTransform:'uppercase',letterSpacing:'.4px'}},'📋 Register Intelligence Narrative'),
    paras.map((p2,i)=>div({key:i,style:{background:bgMap[p2.type],border:`.5px solid ${colMap[p2.type]}33`,borderRadius:'var(--r)',padding:'10px 12px',marginBottom:8}},
      div({style:{fontSize:'10px',fontWeight:700,color:colMap[p2.type],textTransform:'uppercase',letterSpacing:'.4px',marginBottom:5}},p2.title),
      div({style:{fontSize:'11px',color:'var(--text2)',lineHeight:1.7,whiteSpace:'pre-line'}},p2.text)
    ))
  );
}

function RegisterAuditTab({ds, loc, dateRange}) {
  // #191: auditRows is no longer eagerly loaded at startup — it's the reference "load on open"
  // consumer for metric-source.js's lazy-fill mechanism. Trigger it on mount (this tab reading
  // ds.auditRows directly, not through the resolver, would never fire the demand on its own) and
  // track pending state so a genuinely-empty result isn't shown while the load is still in flight
  // (v4.870 rule — an in-flight read must never look identical to a confirmed-empty one).
  const [pending, setPending] = React.useState(true);
  React.useEffect(() => {
    const stillPending = ensureLazyFill('auditRows');
    setPending(stillPending);
    if (!stillPending) return;
    const id = setInterval(() => { if (!isLazyFillPending('auditRows')) { setPending(false); clearInterval(id); } }, 300);
    return () => clearInterval(id);
  }, []);

  // dispatch #200 -- the token->name reveal cache (dispatch #38) is gone: employee objects now
  // carry `empName` directly (register-audit.js), so there's nothing left to reveal or cache
  // for this tab. See RevealName's own header comment for why this is a display-only change,
  // and why RevealName itself stays intact for Security Findings.
  // dispatch #62 -- register-type filter/pill state, plus which blended employee (if any) has
  // its per-type breakdown expanded. Declared here, before the early returns below, for the
  // same reason hooks generally must be (hooks can't be conditional).
  const [registerFilter, setRegisterFilter] = React.useState('all');
  const [expandedEmp, setExpandedEmp] = React.useState(null);
  // Which detail section (Overview/T-Reds/Refunds/Cash) is active. Hoisted up here, alongside
  // the other unconditional hooks, from its old position just after the three early returns
  // below -- found while fixing the date-range bug (not itself the reported symptom, but a
  // real, reproduced separate defect in this same component): a hook declared only AFTER an
  // early `return` is a genuine Rules-of-Hooks violation whenever a later render of the SAME
  // mounted instance takes a different branch than the render that first committed -- exactly
  // what happens here on a fresh load (mount commits via the "Loading…" branch, hooks up to
  // `expandedEmp` only; the lazy-fill resolving via `ensureLazyFill` then re-renders this same
  // instance past all three early returns, reaching this hook for the first time). Reproduced
  // directly against React 19 in isolation before touching this: an equivalent minimal
  // component throws "Rendered more hooks than during the previous render." on that exact
  // mount→loaded transition. Moving the hook here (same initial value, same name, same usage
  // below) removes the conditional-hook shape entirely without changing any behavior.
  const [activeSection, setActiveSection] = React.useState('overview');

  // Root cause of the live bug report ("changing date selection does not appear to update
  // anything" on this tab): this filter used to check ONLY `r.loc===loc` -- `dateRange` was
  // never in this component's signature at all, so the toolbar's date-range control (the
  // "Oct 28 – Nov 3 · Last Week" pill StoreDash renders above every tab) had nothing to drive
  // here. Not a missing useEffect dependency (the mount-only `ensureLazyFill` effect above is
  // correct as-is -- it triggers a one-time demand-load of the WHOLE auditRows stream, not a
  // date-scoped fetch, same as every other LAZY_FILL_SOURCES consumer); the bug was downstream
  // of that, in the render-time filter itself never consulting the range at all. Reproduced live
  // (per CLAUDE.md's "measure it" rule) before touching this: with a two-day stub + a dateRange
  // excluding one of them, `RegisterAuditTab` with the pre-fix filter still rendered both days'
  // totals regardless of which range was passed, confirming the symptom is real and not a subtle
  // update that was easy to miss.
  const inDateRange = r => !dateRange || !dateRange.s || !dateRange.e || (r.date>=dateRange.s && r.date<=dateRange.e);
  // allLocRows -- every loaded row for this store, BEFORE the date-range narrowing. Kept
  // separate so the pending/empty gates below (and the "no data in THIS range, but there is
  // data outside it" message) can tell "nothing has loaded for this store at all" apart from
  // "data loaded fine, the selected date range just doesn't overlap it" -- those are different
  // situations and were indistinguishable before this fix since there was no date filter to
  // miss in the first place.
  const allLocRows = ds&&ds.auditRows ? ds.auditRows.filter(r=>r.loc===loc) : [];
  const auditRows = allLocRows.filter(inDateRange);
  // The filter narrows the INPUT rows, not analyzeRegisterAudit's own aggregation -- the default
  // ('all') passes every row through unfiltered, so a cashier-only store (or any employee who
  // never touches more than one register) renders behaviourally identically to before #62.
  const filteredAuditRows = registerFilter==='all' ? auditRows : auditRows.filter(r=>(r.registerType||'cashier')===registerFilter);
  const auditData = filteredAuditRows.length>0 ? analyzeRegisterAudit(filteredAuditRows) : null;
  // Notes 61 items #10/#11 (owner, 2026-11-14) -- target-aware risk, independent of whatever
  // date-range the toolbar above has selected. Fed the FULL row history for this store
  // (allLocRows, not the date-range-filtered auditRows analyzeRegisterAudit above uses for its
  // period-scoped totals) so "recent window" flags and "full history" reference stats both mean
  // what they say regardless of which date range happens to be selected. See register-audit.js's
  // own header on computeTargetAwareRegisterFlags for the full design + the thresholds chosen.
  // Owner request 2026-11-16 ("aren't we computing targets... give me an opportunity to
  // override them"): tolMergedTarget already resolves DEFAULT_TARGETS <- ds.targets <-
  // ds.monthlyTargets (yearly/monthly workbook upload already captures tCashOSPct/tRedBPct/
  // tRedAPct/tPosOverPct/tRefundPct, confirmed in parsers/index.js) for this one store -- same
  // merge UnifiedTargetsPanel/Smart Targets already use. Passing it through closes a real bug:
  // targetAwareFlagsForEmployee used to read the literal DEFAULT_TARGETS[loc] constant only, so
  // a workbook override for any of these 5 fields was silently ignored by this flagging engine
  // even though it visibly won everywhere else.
  const mergedTargets = {[loc]: tolMergedTarget(ds, loc)};
  const targetFlags = allLocRows.length>0 ? computeTargetAwareRegisterFlags(allLocRows, mergedTargets) : {};
  const flagsFor = e => targetFlags[e.loc+'::'+e.empName] || null;
  // Breakdown is always computed against the FULL (unfiltered) rows -- an employee's "blended"
  // status and per-type split shouldn't disappear just because the filter narrowed the table.
  const breakdown = React.useMemo(() => registerTypeBreakdown(auditRows), [auditRows]);
  const availableTypes = React.useMemo(() => [...new Set(auditRows.map(r=>r.registerType||'cashier'))].sort(), [auditRows]);

  if(pending && !allLocRows.length) return div({style:{padding:20}},
    div({className:'empty-st'},
      div({className:'empty-st-t'},'Loading Register Audit data…'),
      div({className:'empty-st-s'},'Fetching from Supabase — this stream loads on demand rather than at startup.')
    )
  );

  if(!allLocRows.length) return div({style:{padding:20}},
    div({className:'empty-st'},
      div({className:'empty-st-t'},'No Register Audit data'),
      div({className:'empty-st-s'},'Load a Register Audit YYYY-MM-DD to YYYY-MM-DD.xlsx file to activate employee-level register analysis.')
    )
  );

  if(!auditRows.length) {
    const sortedDates = allLocRows.map(r=>r.date).sort((a,b)=>a-b);
    const spanS = sortedDates[0], spanE = sortedDates[sortedDates.length-1];
    return div({style:{padding:20}},
      div({className:'empty-st'},
        div({className:'empty-st-t'},'No Register Audit data in the selected date range'),
        div({className:'empty-st-s'},
          'This store has '+allLocRows.length+' Register Audit row'+(allLocRows.length!==1?'s':'')+' on file, '
          +'spanning '+spanS.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})+' – '
          +spanE.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})+', but none fall inside '
          +(dateRange&&dateRange.label?'"'+dateRange.label+'"':'the current date range')+'. '
          +'Pick a date range that overlaps that window to see it here.')
      )
    );
  }

  const {employees=[],summary={}} = auditData||{};
  // Target-aware score (full-history, recency-weighted, computed above) drives the badge/sort/
  // summary whenever it's available — it reflects real opportunities to act on, not just
  // whatever's in the toolbar's current date-range window. Falls back to the legacy period-
  // scoped score only if no full-history data reached this employee at all (shouldn't happen in
  // practice: allLocRows is always a superset of whatever window produced `employees`).
  const riskScoreOf = e => flagsFor(e)?.riskScore ?? e.riskScore ?? 0;
  const sorted = [...employees].sort((a,b)=>riskScoreOf(b)-riskScoreOf(a));
  const riskColor = s=>s>=70?'var(--crit)':s>=40?'var(--warn)':s>=15?'#84cc16':'#10b981';
  const riskLabel = s=>s>=70?'HIGH':s>=40?'WATCH':s>=15?'LOW':'CLEAN';
  const flagsTitleFor = e => {
    const f = flagsFor(e);
    if (!f) return 'No target data available for this store.';
    if (!f.flags.length) return 'No target-relative issues in the trailing '+f.recentWindowDays+' days.';
    return f.flags.map(x => (x.kind==='egregious'?'⚠ EGREGIOUS':'↻ REPETITIVE')+' '+x.label+(x.detail?' — '+x.detail:'')).join('\n');
  };

  // dispatch #62 -- register type is now a visible, filterable dimension instead of an inert
  // column on the wire. Pill style copied from PanelControls.js's _pillStyle (the established
  // selector idiom, memory/feedback-selector-ui-standard.md) rather than inventing a new one.
  const REGISTER_TYPE_LABELS = {cashier:'Cashier',manager:'Manager',preparer:'Preparer'};
  const registerTypeLabel = t => REGISTER_TYPE_LABELS[t]||t;
  const registerPillStyle = active => ({
    padding:'4px 12px',borderRadius:'var(--r)',
    border:'.5px solid '+(active?'rgba(245,158,11,.4)':'var(--bdr)'),
    background:active?'var(--adim)':'transparent',
    color:active?'var(--amber)':'var(--text2)',
    fontSize:'10px',fontWeight:active?700:400,cursor:'pointer',
  });
  const blendedCount = Object.keys(breakdown).length;
  // A "blended" employee's Register cell is a click target that expands a per-type split row
  // right beneath them -- their totals above stay the #59-audited sum-across-types, unchanged.
  const registerCell = e => {
    const types = e.registerTypes && e.registerTypes.length ? e.registerTypes : ['cashier'];
    if (types.length<=1) return span({style:{fontSize:'9px',color:'var(--text3)'}},registerTypeLabel(types[0]));
    const key = e.loc+'::'+e.id, isOpen = expandedEmp===key;
    return span({
      onClick:ev=>{ev.stopPropagation();setExpandedEmp(isOpen?null:key);},
      title:'Blended across '+types.map(registerTypeLabel).join(' + ')+' -- click to split by type',
      style:{fontSize:'9px',fontWeight:700,padding:'2px 6px',borderRadius:3,cursor:'pointer',
        background:'rgba(245,158,11,.15)',color:'var(--warn)',border:'.5px solid rgba(245,158,11,.35)',
        textDecoration:'underline dotted',whiteSpace:'nowrap'},
    },(isOpen?'▾ ':'▸ ')+'Blended ('+types.length+')');
  };
  // The expanded per-type split row for one blended employee, or null. Rendered as a second
  // <tr> immediately under the employee's normal row so it reads as "this row, split open" --
  // reuses registerTypeBreakdown's finalized per-type numbers, computed with the same
  // accumulate/finalize pipeline as the combined totals (register-audit.js), not a re-derivation.
  const registerBreakdownRow = (e, colSpan) => {
    const key = e.loc+'::'+e.id;
    if (expandedEmp!==key) return null;
    const b = breakdown[key];
    if (!b) return null;
    return tr({key:key+'-bd'},td({colSpan,style:{padding:'6px 10px 10px 26px',background:'var(--surf2)'}},
      div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:4}},'Split by register type (the totals above are the sum across all of these):'),
      tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'9px'}},
        h('thead',null,tr(null,ColHdr('Type'),ColHdr('Days','right'),ColHdr('T-Red A#','right'),ColHdr('Refunds','right'),ColHdr('O/S','right'),ColHdr('Disc%','right'))),
        h('tbody',null,b.registerTypes.map(t=>{
          const et = b.byType[t];
          return tr({key:t},
            Cell(registerTypeLabel(t)),
            Cell(et.days,'var(--text3)','right'),
            Cell(et.tRedACnt||0,'var(--text)','right'),
            Cell(et.refundCnt||0,'var(--text)','right'),
            Cell(et.cashOS==null?'—':((et.cashOS>=0?'+':'')+et.cashOS.toFixed(2)),'var(--text)','right'),
            Cell((et.discPct||0)>0?fP(et.discPct,2):'—','var(--text)','right'),
          );
        }))
      )
    ));
  };

  const SECTIONS = [
    {k:'overview', l:'Overview'},
    {k:'treds',    l:'T-Reds'},
    {k:'refunds',  l:'Refunds & Overrings'},
    {k:'cash',     l:'Cash & Discounts'},
  ];

  const ColHdr = (l, align='left') =>
    th({style:{padding:'5px 8px',background:'var(--surf3)',fontSize:'8px',textTransform:'uppercase',
      letterSpacing:'.3px',color:'var(--text2)',textAlign:align,borderBottom:'.5px solid var(--bdr)'}},l);

  const Cell = (v, col='var(--text)', align='left') =>
    td({style:{padding:'5px 8px',fontFamily:'var(--mono)',fontSize:'10px',color:col,textAlign:align}},v);

  return div(null,
    div({style:{fontSize:'13px',fontWeight:700,marginBottom:4}},'⚖ Register Audit Analysis'),
    div({style:{fontSize:'10px',color:'var(--text3)',marginBottom:10}},
      auditRows.length+' transactions · '+employees.length+' employees · sorted by risk score'
      +(dateRange&&dateRange.label?' · '+dateRange.label:'')),

    // dispatch #62 -- register-type filter pill row. Only shown once there's more than one
    // type to filter between -- a cashier-only store (or a window before the #59 pull started
    // collecting Manager/Preparer) has nothing to click and sees no new UI.
    availableTypes.length>1 && div({style:{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap',marginBottom:8}},
      span({style:{fontSize:'9px',color:'var(--text3)',marginRight:2}},'Register:'),
      btn({style:registerPillStyle(registerFilter==='all'),onClick:()=>setRegisterFilter('all')},'All'),
      ...availableTypes.map(t=>btn({key:t,style:registerPillStyle(registerFilter===t),onClick:()=>setRegisterFilter(t)},registerTypeLabel(t))),
    ),

    // Voice-by-role: the decision, in restaurant words, before the analyst-only Register column
    // below. Shown only when there's something to act on (dispatch #62 standing rule: "a number
    // nobody acts on is not a shipped feature").
    blendedCount>0 && registerFilter==='all' && div({style:{fontSize:'10px',color:'var(--warn)',
      background:'rgba(245,158,11,.08)',border:'.5px solid rgba(245,158,11,.25)',borderRadius:'var(--r)',
      padding:'6px 10px',marginBottom:8}},
      '⚠ '+blendedCount+' employee'+(blendedCount>1?'s have':' has')+' activity on more than one register '
      +'this period — their totals below blend Cashier/Manager/Preparer drawers together. Click '
      +'"Blended" in the Register column to split one apart before flagging or pulling video.'),

    // Summary KPIs
    div({style:{display:'flex',gap:8,flexWrap:'wrap',marginBottom:10}},
      [{l:'Employees',v:employees.length,c:'var(--text)'},
       {l:'High Risk',v:employees.filter(e=>riskScoreOf(e)>=70).length,c:'var(--crit)'},
       {l:'Watch',v:employees.filter(e=>riskScoreOf(e)>=40&&riskScoreOf(e)<70).length,c:'#f59e0b'},
       {l:'T-Red After (total)',v:employees.reduce((a,e)=>a+e.tRedACnt,0),c:'var(--crit)'},
       {l:'T-Red $ (total)',v:fmtMoney(employees.reduce((a,e)=>a+e.tRedADollar,0)),c:'var(--crit)'},
       {l:'Refunds (count)',v:employees.reduce((a,e)=>a+e.refundCnt,0),c:'#f59e0b'},
       {l:'Refunds $ (total)',v:fmtMoney(employees.reduce((a,e)=>a+(e.refundCash||0)+(e.refundCashless||0),0)),c:'#f59e0b'},
       {l:'POS Overrings',v:employees.reduce((a,e)=>a+e.posOver,0),c:'#fb923c'},
       {l:'Avg O/S',v:(()=>{ const known=employees.filter(e=>e.cashOS!=null); return known.length===0?'—':fmtMoney(known.reduce((a,e)=>a+Math.abs(e.cashOS),0)/known.length); })(),c:'var(--text)'},
      ].map((k,i)=>div({key:i,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'6px 10px',textAlign:'center',flex:1,minWidth:70}},
        div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:2}},k.l),
        div({style:{fontFamily:'var(--mono)',fontSize:'13px',fontWeight:700,color:k.c}},k.v)
      ))
    ),

    // Section tabs
    div({style:{display:'flex',gap:4,marginBottom:8,borderBottom:'.5px solid var(--bdr)',paddingBottom:6}},
      SECTIONS.map(s=>div({key:s.k,onClick:()=>setActiveSection(s.k),
        style:{padding:'4px 12px',fontSize:'10px',fontWeight:activeSection===s.k?700:400,
          color:activeSection===s.k?'var(--amber)':'var(--text3)',cursor:'pointer',
          borderBottom:activeSection===s.k?'2px solid var(--amber)':'2px solid transparent'}},s.l))
    ),

    // ── OVERVIEW ──
    // Notes 61 item #11 (owner, 2026-11-14): "the big ones are cash +/-, T-Reds before and
    // after, Refunds and Overrings" -- each now has its %-of-sales right next to its $/count,
    // not buried in a separate tab. The Risk badge's title is the egregious/repetitive detail
    // (target-aware, trailing-window) rather than a plain label, so hovering it says WHY.
    activeSection==='overview'&&div({style:{overflowX:'auto'}},
      tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
        h('thead',null,tr(null,
          ColHdr('Employee'),ColHdr('Risk'),ColHdr('Register'),ColHdr('Days'),
          ColHdr('T-Red Before (%)','right'),ColHdr('T-Red After (%)','right'),
          ColHdr('Refund $ (%)','right'),ColHdr('Overring $ (%)','right'),ColHdr('O/S $ (%)','right'),ColHdr('Disc%','right')
        )),
        h('tbody',null,sorted.flatMap((e,i)=>{
          const score = riskScoreOf(e);
          return [tr({key:i,style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
          td({style:{padding:'5px 8px',fontWeight:600,maxWidth:160,overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}},empName(e)),
          td({style:{padding:'5px 8px'}},span({title:flagsTitleFor(e),style:{fontSize:'9px',fontWeight:700,padding:'2px 6px',borderRadius:3,cursor:'help',
            background:riskColor(score)+'22',color:riskColor(score),border:`.5px solid ${riskColor(score)}44`}},riskLabel(score))),
          td({style:{padding:'5px 8px'}},registerCell(e)),
          Cell(e.txCount||'—','var(--text3)','right'),
          Cell((e.tRedBDollar||0)===0?'—':fmtMoney(e.tRedBDollar)+' ('+fP(e.tRedBPctSelf,2)+')',
            flagsFor(e)?.metrics?.tRedB?.isEgregious?'var(--crit)':flagsFor(e)?.metrics?.tRedB?.isRepetitive?'var(--warn)':'var(--text)','right'),
          Cell((e.tRedADollar||0)===0?'—':fmtMoney(e.tRedADollar)+' ('+fP(e.tRedAPctSelf,2)+')',
            flagsFor(e)?.metrics?.tRedA?.isEgregious?'var(--crit)':flagsFor(e)?.metrics?.tRedA?.isRepetitive?'var(--warn)':'var(--text)','right'),
          Cell(((e.refundCash||0)+(e.refundCashless||0))===0?'—':fmtMoney((e.refundCash||0)+(e.refundCashless||0))+' ('+fP(e.refundPctSelf,2)+')',
            flagsFor(e)?.metrics?.refund?.isEgregious?'var(--crit)':flagsFor(e)?.metrics?.refund?.isRepetitive?'var(--warn)':'var(--text)','right'),
          Cell((e.posOverAmt||0)===0?'—':fmtMoney(e.posOverAmt)+' ('+fP(e.posOverPctSelf,2)+')',
            flagsFor(e)?.metrics?.posOver?.isEgregious?'var(--crit)':flagsFor(e)?.metrics?.posOver?.isRepetitive?'var(--warn)':'var(--text)','right'),
          Cell(e.cashOS==null?'—':(((e.cashOSTotal||0)>=0?'+$':'-$')+Math.abs(e.cashOSTotal||0).toFixed(2)+' ('+fPct(e.cashOSPctSelf||0,2)+')'),
            flagsFor(e)?.metrics?.cashOS?.isEgregious?'var(--crit)':flagsFor(e)?.metrics?.cashOS?.isRepetitive?'var(--warn)':'var(--text)','right'),
          Cell((e.discPct||0)>0?fP(e.discPct,2):'—', (e.discPct||0)>.2?'var(--crit)':(e.discPct||0)>.1?'var(--warn)':'var(--text)','right')
        ), registerBreakdownRow(e,10)].filter(Boolean);
        }))
      )
    ),

    // ── T-REDS ──
    activeSection==='treds'&&div({style:{overflowX:'auto'}},
      div({style:{fontSize:'10px',color:'var(--text3)',marginBottom:8}},'T-Red After = post-transaction void (highest risk). T-Red Before = pre-total correction (context-dependent).'),
      tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
        h('thead',null,tr(null,
          ColHdr('Employee'),ColHdr('T-Red After #','right'),ColHdr('T-Red After $','right'),ColHdr('T-Red A $/day','right'),
          ColHdr('T-Red Before #','right'),ColHdr('T-Red Before $','right'),ColHdr('Risk Flag')
        )),
        h('tbody',null,sorted.filter(e=>e.tRedACnt>0||e.tRedBCnt>0).map((e,i)=>tr({key:i,
          style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
          td({style:{padding:'5px 8px',fontWeight:600,maxWidth:160,overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}},empName(e)),
          Cell(e.tRedACnt, e.tRedACnt>5?'var(--crit)':e.tRedACnt>2?'var(--warn)':'var(--text)','right'),
          Cell(fmtMoney(e.tRedADollar||0), e.tRedADollar>20?'var(--crit)':e.tRedADollar>5?'var(--warn)':'var(--text)','right'),
          Cell(fmtMoney(e.avgTRedADollar||0), e.avgTRedADollar>3?'var(--crit)':e.avgTRedADollar>1?'var(--warn)':'var(--text)','right'),
          Cell(e.tRedBCnt, e.tRedBCnt>8?'#f59e0b':'var(--text)','right'),
          Cell(fmtMoney(e.tRedBDollar||0),'var(--text3)','right'),
          // Notes 61 item #10 (owner, 2026-11-14) -- target-relative, not a flat magic number.
          // Pulls whichever of this employee's T-Red A/B metric results carries a flag, egregious
          // taking priority over repetitive (same priority the risk score itself weights by).
          td({style:{padding:'5px 8px',fontSize:'9px',color:'var(--text3)'}}, (() => {
            const f = flagsFor(e); const a = f?.metrics?.tRedA, b = f?.metrics?.tRedB;
            if (a?.isEgregious) return '⚠ EGREGIOUS T-Red After — worst day '+a.worst?.dk+' ('+(a.worst?.dayPct*100).toFixed(2)+'% vs target)';
            if (b?.isEgregious) return '⚠ EGREGIOUS T-Red Before — worst day '+b.worst?.dk+' ('+(b.worst?.dayPct*100).toFixed(2)+'% vs target)';
            if (a?.isRepetitive) return '↻ Repetitive T-Red After — '+a.overDays+'/'+a.totalRecentDays+' recent days over target';
            if (b?.isRepetitive) return '↻ Repetitive T-Red Before — '+b.overDays+'/'+b.totalRecentDays+' recent days over target';
            return '—';
          })())
        )))
      )
    ),

    // ── REFUNDS & OVERRINGS ──
    activeSection==='refunds'&&div({style:{overflowX:'auto'}},
      tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
        h('thead',null,tr(null,
          ColHdr('Employee'),ColHdr('Refund #','right'),ColHdr('Refund Cash$','right'),ColHdr('Refund Cashless$','right'),
          ColHdr('POS Overring #','right'),ColHdr('POS Overring $','right'),ColHdr('Manual Refund $','right')
        )),
        h('tbody',null,sorted.filter(e=>e.refundCnt>0||e.posOver>0||e.manualRef>0).map((e,i)=>tr({key:i,
          style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
          td({style:{padding:'5px 8px',fontWeight:600,maxWidth:160,overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}},empName(e)),
          Cell(e.refundCnt||0, e.refundCnt>5?'#f59e0b':'var(--text)','right'),
          Cell(fmtMoney(e.refundCash||0),'var(--text)','right'),
          Cell(fmtMoney(e.refundCashless||0),'var(--text3)','right'),
          Cell(e.posOver||0, e.posOver>5?'#f59e0b':'var(--text)','right'),
          Cell(fmtMoney(e.posOverAmt||0), e.posOverAmt>50?'#f59e0b':'var(--text)','right'),
          Cell(fmtMoney(e.manualRef||0), e.manualRef>25?'var(--crit)':e.manualRef>10?'var(--warn)':'var(--text)','right')
        )))
      )
    ),

    // ── CASH & DISCOUNTS ──
    activeSection==='cash'&&div({style:{overflowX:'auto'}},
      tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
        h('thead',null,tr(null,
          ColHdr('Employee'),ColHdr('Days'),ColHdr('Cash O/S$','right'),ColHdr('Avg O/S$/day','right'),
          ColHdr('Drawer Opens','right'),ColHdr('Avg Opens/day','right'),ColHdr('Disc/Promo %','right'),ColHdr('Promo $','right')
        )),
        h('tbody',null,sorted.map((e,i)=>tr({key:i,
          style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
          td({style:{padding:'5px 8px',fontWeight:600,maxWidth:160,overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}},empName(e)),
          Cell(e.txCount||'—','var(--text3)','right'),
          Cell(e.cashOS==null?'—':(((e.cashOSTotal||0)>=0?'+':'')+((e.cashOSTotal||0).toFixed(2))), Math.abs(e.cashOSTotal||0)>10?'var(--crit)':Math.abs(e.cashOSTotal||0)>3?'var(--warn)':'var(--text)','right'),
          Cell(e.cashOS==null?'—':(((e.cashOS>=0?'+':'')+(e.cashOS.toFixed(2)))), e.cashOS!=null&&Math.abs(e.cashOS)>5?'var(--crit)':e.cashOS!=null&&Math.abs(e.cashOS)>2?'var(--warn)':'var(--text)','right'),
          Cell(e.drawerOpens||0,'var(--text3)','right'),
          Cell(e.avgDrawerOpens>0?e.avgDrawerOpens.toFixed(1):'—', e.avgDrawerOpens>8?'#f59e0b':'var(--text)','right'),
          Cell((e.discPct||0)>0?fP(e.discPct,2):'—', (e.discPct||0)>.2?'var(--crit)':(e.discPct||0)>.1?'var(--warn)':'var(--text)','right'),
          Cell(e.promoAmt>0?fmtMoney(e.promoAmt):'—','var(--text3)','right')
        )))
      )
    ),

    h(RegisterAuditNarrative,{auditData,store:{p:{},t:{}},ds}),
    h(AITabInsight,{label:'AI Register Audit Analysis',
      buildPrompt:()=>{
        // dispatch #200 — now reads e.empName (the plaintext name, register-audit.js), since
        // there's no reveal step left to avoid triggering. Was e.id (the token) pre-#200,
        // per dispatch #38 §5's original "deliberately not wired to reveal" note.
        if(!auditData||!auditData.employees||!auditData.employees.length) return 'No audit data.';
        const top3=(auditData.employees||[]).slice(0,3).map(e=>
          empName(e)+' risk:'+Math.round(e.riskScore||0)+' voids:'+e.tRedACnt+' OS:'+(e.cashOS==null?'no data':fmtMoney(e.cashOS))).join('; ');
        const s=auditData.summary||{};
        return 'McDonald\'s register audit for '+loc+'. Top risk: '+top3+'. District: '+(s.totalVoids||0)+' voids, '+(s.highRisk||0)+' high-risk. Provide coaching talking points for high-risk employees and 2-3 process improvements to reduce cash handling errors.';
      }})
  );
}

// COMPARE COMPONENTS

// ── Daypart Pace Card — today's per-store DAR data ────────────────────────────
// Dinner/Late Night slots corrected (task #104, 2026-11-08) — these used to split at
// 9pm/10pm ('din' ending '21:00', 'late' starting '22:00'), silently moving the real
// 9-11pm hours from Dinner into Late Night. labor-standard.js's DAYPART_SLOTS (the VLH
// guide's own Dinner 5p-11p / Late Night 11p-5a, see that file's header) splits at 11pm —
// this card now matches it for Dinner exactly. Late Night drops DAYPART_SLOTS' own leading
// '05:00' entry on purpose: that slot is the 4-5am TAIL of the PRIOR business day's Late
// Night (hour_slot's business day starts at 4am), and daypartTimeStatus() below needs one
// CONTIGUOUS elapsed-hours window per daypart within a single business day — mixing in
// '05:00' (elapsed hour 1) with '24:00'-'28:00' (elapsed hours 20-24) would make Late
// Night's isActive/isDone span nearly the entire day. A scope limit of this per-day card,
// not a boundary error.
const DAYPARTS_DEF = [
  {id:'bfst', label:'Breakfast', emoji:'🌅', slots:DAYPART_SLOTS['Breakfast']},
  {id:'lnch', label:'Lunch',     emoji:'☀',  slots:DAYPART_SLOTS['Lunch']},
  {id:'pm',   label:'Snack',     emoji:'🌤',  slots:DAYPART_SLOTS['Afternoon']},
  {id:'din',  label:'Dinner',    emoji:'🌆',  slots:DAYPART_SLOTS['Dinner']},
  {id:'late', label:'Late Night',emoji:'🌙',  slots:DAYPART_SLOTS['Late Night'].filter(s => s !== '05:00')},
];

// Owner-caught 2026-11-05 (screenshot): Lunch correctly showed "done" while Snack correctly
// showed "live", but Breakfast -- EARLIER in the day than both -- ALSO still showed "live".
// Root cause: isActive/isDone used to be keyed off whether every slot in the daypart had a
// nonzero product_sales row, not off the actual clock -- a single $0 slot (a genuinely slow
// opening hour, a late-arriving row) pins a daypart at "live" forever, even hours after it's
// actually over. "We should mark done based on time of day" (owner's own words) -- so this is
// now purely a clock comparison against each daypart's own hour_slot window, independent of
// whether any sales landed. hour_slot's label is the END of the hour block it covers (e.g.
// '06:00' = the 5-6am block, '28:00' = the last hour of the 4am-4am business day) -- subtracting
// the business day's 4am start turns a label into "hours elapsed since this business day began",
// directly comparable to elapsedBusinessHours() below. A daypart with no sales at all by the
// time its window closes still reads as "done" (the $ tile is hidden separately by visibleDp's
// own actual>0||proj>0 filter) -- "done" now means "time's up," not "and it had sales."
function slotElapsedHours(slotLabel) {
  return parseInt(slotLabel.split(':')[0], 10) - 4;
}

// Hours elapsed since targetDate's own 4am business-day start, as of `now` -- clamped to
// [0, 24] so a business day already fully in the past (yesterday's view, or this view running
// past the next 4am rollover) reads as fully elapsed, and one that hasn't started yet (shouldn't
// occur via this card's today/yesterday toggle, but defensive) reads as not-yet-started.
function elapsedBusinessHours(targetDateStr, now = new Date()) {
  const dayStart = new Date(targetDateStr + 'T04:00:00');
  const hrs = (now.getTime() - dayStart.getTime()) / 3600000;
  return Math.max(0, Math.min(24, hrs));
}

// Most-recent-first sort for groupEventRanges() output (District View's "RECENT EVENTS" strip).
// groupEventRanges() (engine/events-import.js) only sets dkEnd on a COLLAPSED multi-day group --
// a hand-entered single-day event (no rangeId) passes straight through with no dkEnd at all.
// Sorting directly on `.dkEnd` crashed the instant a real single-day event reached this sort
// ("undefined is not an object (evaluating 't.dkEnd.localeCompare')"), owner-caught live on
// District View 2026-11-06. A single-day event's own "end" is just its own dk. Exported (pure,
// no I/O) so this can be asserted directly, same convention as daypartTimeStatus below.
export function sortRecentEvents(events) {
  return [...events].sort((a, b) => (b.dkEnd || b.dk).localeCompare(a.dkEnd || a.dk));
}

// isActive/isDone for ONE daypart, given hours already elapsed in its business day. Exported
// (pure, no I/O) so this can be asserted directly against a fixed "now" without mocking Date.
export function daypartTimeStatus(slots, elapsedHours) {
  const starts = slots.map(s => slotElapsedHours(s) - 1);
  const ends   = slots.map(slotElapsedHours);
  const dpStart = Math.min(...starts);
  const dpEnd   = Math.max(...ends);
  return { isActive: elapsedHours > dpStart && elapsedHours < dpEnd, isDone: elapsedHours >= dpEnd };
}

// Owner-caught live 2026-11-12 (6:48pm CST): "today" flipped to tomorrow's date hours before
// midnight. Root cause: `new Date().toISOString().slice(0,10)` reads the UTC calendar day, which
// is already tomorrow for any US timezone once local time crosses (24 - UTC offset) — 6pm CST
// (UTC-6), 7pm CDT (UTC-5). businessDate()/lastClosedBusinessDay() (utils/date.js) are the
// standing local+4am-aware answer (CLAUDE.md: "Never re-derive the cutover inline") and also
// correctly keep a 1am view on yesterday's business day instead of flipping at local midnight.
// Exported (pure, no I/O) so this can be asserted directly at a fixed `now`, same convention as
// daypartTimeStatus/sortRecentEvents above.
export function daypartTargetDate(dateOpt, now = new Date()) {
  return dateOpt === 'yesterday' ? dKey(lastClosedBusinessDay(now)) : businessDate(now);
}

function DaypartPaceCard({loc}) {
  const [rows, setRows]     = useState(null);
  const [loading, setLoading] = useState(true);
  const [dateOpt, setDateOpt] = useState('today');  // 'today' | 'yesterday'
  const [collapsed, setCollapsed] = useState(false);

  const targetDate = daypartTargetDate(dateOpt);

  useEffect(() => {
    if(!supabase || !loc) { setLoading(false); return; }
    setLoading(true);
    const nsn = String(loc).padStart(7, '0');
    supabase.from('qsr_daily_activity')
      .select('hour_slot,product_sales,mean_sales,proj_sales_dollars,ly_product_sales,dt_trans_cnt,dt_untilserve,actual_punched_hours,total_needed_hours')
      .eq('dt', targetDate)
      .eq('loc', nsn)
      .order('hour_slot')
      // withDarAutoFallback (dispatch 2026-12-14 sweep) -- this card always targets 'today' or
      // 'yesterday' (daypartTargetDate above), i.e. a date inside QSRSoft's DAR compliance pause
      // (frozen since 2026-11-17, CLAUDE.md) for the entire duration of the pause, with zero
      // fallback. Every store's Daypart Pace card was silently reading "no data for this
      // period" for every store, every day, since the pause -- the exact blank-tile class this
      // sweep exists to close. Falls through to LifeLenz DAR then dar_rows manual upload, same
      // 3-tier contract every other qsr_daily_activity reader in the app already uses; fields
      // with no fallback equivalent (mean_sales/proj_sales_dollars/ly_product_sales/
      // total_needed_hours) simply stay 0/undefined on a fallback-tier row, same honest-gap
      // convention withDarAutoFallback's own header comment documents, never fabricated.
      .then(({data, error}) => withDarAutoFallback(error ? [] : (data || []), { startDt: targetDate, endDt: targetDate, locs: [loc] }))
      .then(rows => {
        setRows(rows || []);
        setLoading(false);
      });
  }, [loc, dateOpt]);

  if(!supabase) return null;

  const pctClr = v => v == null ? '#6b7280' : v >= 0.01 ? '#10b981' : v <= -0.01 ? '#ef4444' : '#f59e0b';
  const fK = v => fmtCompact$(v);

  const completedSlots = (rows||[]).filter(r => (r.product_sales || 0) > 0).map(r => r.hour_slot).sort();
  const hasData = completedSlots.length > 0;

  const dpData = DAYPARTS_DEF.map(dp => {
    const dpRows = (rows||[]).filter(r => dp.slots.includes(r.hour_slot));
    if(!dpRows.length) return null;
    const doneRows = dpRows.filter(r => (r.product_sales || 0) > 0);
    const actual  = doneRows.reduce((a,r) => a + (r.product_sales || 0), 0);
    const mean    = doneRows.reduce((a,r) => a + (r.mean_sales    || 0), 0);
    const proj    = dpRows.reduce((a,r) => a + (r.proj_sales_dollars || 0), 0);
    const ly      = doneRows.reduce((a,r) => a + (r.ly_product_sales  || 0), 0);
    const dtSecs  = doneRows.reduce((a,r) => a + (r.dt_untilserve     || 0), 0) / 1000;
    const dtCnt   = doneRows.reduce((a,r) => a + (r.dt_trans_cnt      || 0), 0);
    const avgDT   = dtCnt > 0 ? dtSecs / dtCnt : null;
    const pctMean = mean > 0 && actual > 0 ? (actual - mean) / mean : null;
    const pctLY   = ly   > 0 && actual > 0 ? (actual - ly)   / ly   : null;
    const pctProj = proj > 0 && actual > 0 ? (actual - proj)  / proj : null;
    const labor   = doneRows.reduce((a,r) => a + (r.actual_punched_hours || 0), 0);
    const needed  = doneRows.reduce((a,r) => a + (r.total_needed_hours   || 0), 0);
    const laborVsNeed = needed > 0 ? labor - needed : null;
    const { isActive, isDone } = daypartTimeStatus(dp.slots, elapsedBusinessHours(targetDate));
    return {...dp, actual, mean, proj, ly, avgDT, pctMean, pctLY, pctProj, labor, needed, laborVsNeed, isActive, isDone, doneRows: doneRows.length, totalSlots: dpRows.length};
  }).filter(Boolean);

  const visibleDp = dpData.filter(dp => dp.actual > 0 || dp.proj > 0);

  return div({style:{marginBottom:10,border:'.5px solid var(--bdr)',borderRadius:'var(--r)',overflow:'hidden'}},
    // Card header
    div({style:{display:'flex',alignItems:'center',gap:8,padding:'7px 12px',
      background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)',cursor:'pointer'},
      onClick:()=>setCollapsed(c=>!c)},
      span({style:{fontSize:'11px',fontWeight:800,color:'var(--text)',flex:1}},'⏱ Daypart Pace'),
      div({style:{display:'flex',gap:4}},
        ...['today','yesterday'].map(v =>
          h('button',{key:v,
            onClick:e=>{e.stopPropagation();setDateOpt(v);},
            style:{fontSize:'7px',fontWeight:700,padding:'1px 6px',borderRadius:3,border:'.5px solid',cursor:'pointer',
              background:dateOpt===v?'rgba(245,158,11,.15)':'transparent',
              borderColor:dateOpt===v?'rgba(245,158,11,.4)':'var(--bdr)',
              color:dateOpt===v?'var(--amber)':'var(--text3)'}},
            v==='today'?'Today':'Yesterday'))
      ),
      loading && span({style:{fontSize:'8px',color:'#4a6080'}},'Loading…'),
      span({style:{fontSize:'10px',color:'var(--text3)',marginLeft:4}}, collapsed?'▶':'▼')
    ),

    !collapsed && div({style:{padding:'10px 12px'}},
      !hasData && !loading && div({style:{fontSize:'9px',color:'#4a6080',textAlign:'center',padding:'12px 0'}},
        'No data for '+targetDate+' — sync runs ~5am CDT'),

      hasData && div(null,
        // Summary row
        (()=>{
          const totAct  = visibleDp.reduce((a,d)=>a+(d.actual||0),0);
          const totMean = visibleDp.reduce((a,d)=>a+(d.mean||0),0);
          const totProj = visibleDp.reduce((a,d)=>a+(d.proj||0),0);
          const totLY   = visibleDp.reduce((a,d)=>a+(d.ly||0),0);
          const pm = totMean>0?(totAct-totMean)/totMean:null;
          const pl = totLY>0?(totAct-totLY)/totLY:null;
          return div({style:{display:'flex',gap:12,marginBottom:10,paddingBottom:8,borderBottom:'.5px solid var(--bdr)',flexWrap:'wrap'}},
            div({style:{fontFamily:'var(--mono)',fontSize:'16px',fontWeight:800,color:pctClr(pm)}},fK(totAct)),
            pm!=null&&span({style:{fontSize:'10px',fontWeight:700,color:pctClr(pm),alignSelf:'center'}},(pm>=0?'+':'')+(pm*100).toFixed(2)+'% vs mean'),
            pl!=null&&span({style:{fontSize:'10px',color:pctClr(pl),alignSelf:'center'}},(pl>=0?'+':'')+(pl*100).toFixed(2)+'% vs LY'),
            totProj>0&&span({style:{fontSize:'9px',color:'#60a5fa',alignSelf:'center'}},fK(totProj)+' full-day proj'),
            span({style:{fontSize:'8px',color:'#4a6080',alignSelf:'center',marginLeft:'auto'}},
              completedSlots.length+' hr'+(completedSlots.length!==1?'s':'')+' · '+targetDate)
          );
        })(),

        // Daypart grid
        div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(140px,1fr))',gap:6}},
          visibleDp.map(dp =>
            div({key:dp.id,style:{
              background:dp.isActive?'rgba(245,158,11,.06)':dp.isDone?'rgba(16,185,129,.05)':'var(--surf2)',
              border:'.5px solid '+(dp.isActive?'rgba(245,158,11,.2)':dp.isDone?'rgba(16,185,129,.15)':'var(--bdr)'),
              borderRadius:6,padding:'8px 10px'}},
              div({style:{display:'flex',alignItems:'center',gap:4,marginBottom:4}},
                span({style:{fontSize:'11px'}},dp.emoji),
                span({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.05em',flex:1}},dp.label),
                dp.isActive&&span({style:{fontSize:'7px',color:'#f59e0b',fontWeight:700}},'live'),
                dp.isDone&&span({style:{fontSize:'7px',color:'#10b981',fontWeight:700}},'done'),
              ),
              // Sales actual
              dp.actual>0&&div({style:{fontFamily:'var(--mono)',fontSize:'13px',fontWeight:800,
                color:pctClr(dp.pctMean),lineHeight:1,marginBottom:3}},fK(dp.actual)),
              dp.actual===0&&dp.proj>0&&div({style:{fontFamily:'var(--mono)',fontSize:'13px',fontWeight:700,
                color:'#60a5fa',lineHeight:1,marginBottom:3}},fK(dp.proj)+' proj'),
              // vs mean / LY
              div({style:{display:'flex',gap:6,flexWrap:'wrap'}},
                dp.pctMean!=null&&span({style:{fontSize:'8px',color:pctClr(dp.pctMean),fontWeight:600}},
                  (dp.pctMean>=0?'+':'')+(dp.pctMean*100).toFixed(2)+'% mean'),
                dp.pctLY!=null&&span({style:{fontSize:'8px',color:pctClr(dp.pctLY)}},
                  (dp.pctLY>=0?'+':'')+(dp.pctLY*100).toFixed(2)+'% LY'),
              ),
              // DT speed
              dp.avgDT!=null&&dp.avgDT>0&&div({style:{fontSize:'8px',color:'#94a3b8',marginTop:3}},
                '⚡ '+Math.round(dp.avgDT)+'s DT avg'),
              // Labor vs needed
              dp.laborVsNeed!=null&&div({style:{fontSize:'8px',color:dp.laborVsNeed>2?'#ef4444':dp.laborVsNeed<-2?'#60a5fa':'#4a6080',marginTop:2}},
                '👷 '+(dp.laborVsNeed>=0?'+':'')+dp.laborVsNeed.toFixed(1)+'h vs need'),
            )
          )
        )
      )
    )
  );
}

// ── Tab Digest (dispatch #208) ──────────────────────────────────────────────────────────────
// Owner, live: "let's add new data to overview tab to represent the new tabs and be all
// inclusive!" One tile per District View tab NOT already represented in Overview's own KPI/
// Findings sections. Scorecards (opsScore/ctrlScore — top KPI row), Intelligence Brief
// (store.findings top severity — the Priority Findings section right above this row) and
// Forecast Table (rangeTotal vs rangeLY — the Period Sales KPI card) are deliberately SKIPPED
// here — already shown, via the same underlying data, elsewhere on this same tab. 3 Peaks (its
// daypart-OEPE headline is already partially echoed in Shift Analysis's "3 Peaks x Labor Gap"
// widget) and AI Insights (narrative-only, no single headline number) are deliberately excluded
// too. See memory/dispatch-208.md for the full scoping.
//
// Same "headline number, one-line why, click through to the real thing" idiom
// at-a-glance.js's ToleranceRollupTile/OpportunityTile establish at the district level, one
// level down here per-store — and the same icon+label+big-mono-value+colored-dot+one-line-detail
// VISUAL shape as this same tab's own "Metric Vitals" tiles a few sections above (digestTile
// below clones that block's col/bg/bdr/dot logic), so this reads as a natural extension of
// Overview's existing language, not a bolted-on new component.
function digestTileStatus(ok, bad) {
  const col = ok ? '#10b981' : bad ? '#ef4444' : '#f59e0b';
  const bg  = ok ? 'rgba(16,185,129,.06)' : bad ? 'rgba(239,68,68,.06)' : 'rgba(245,158,11,.06)';
  const bdr = ok ? 'rgba(16,185,129,.2)' : bad ? 'rgba(239,68,68,.2)' : 'rgba(245,158,11,.2)';
  return {col, bg, bdr};
}
// `neutral` tiles (Location Intelligence's $ opportunity, Records' best-day figure) aren't a
// vs-target pass/fail read — same amber/informational idiom OpportunityTile (at-a-glance.js)
// uses for its own $ headline, rather than forcing a traffic-light verdict onto a number that
// doesn't have one.
function digestTile({key, icon, label, value, detail, ok, bad, neutral, onClick, innerRef}) {
  let col, bg, bdr, dot;
  if (neutral) { col = 'var(--amber)'; bg = 'rgba(245,158,11,.06)'; bdr = 'rgba(245,158,11,.2)'; dot = '●'; }
  else { const s = digestTileStatus(ok, bad); col = s.col; bg = s.bg; bdr = s.bdr; dot = ok ? '●' : bad ? '●' : '◑'; }
  return div({key, ref:innerRef, onClick, title:'Click to open the full ' + label + ' tab',
    style:{background:bg, border:'.5px solid '+bdr, borderRadius:'var(--r)',
      padding:'10px 12px', display:'flex', flexDirection:'column', gap:3, cursor:'pointer'}},
    div({style:{display:'flex',alignItems:'center',gap:4,marginBottom:2}},
      span({style:{fontSize:'13px'}},icon),
      div({style:{fontSize:'8px',color:'var(--text3)',fontWeight:600,letterSpacing:'.4px',flex:1}},label),
      span({style:{fontSize:'9px',color:col}},dot)
    ),
    div({style:{fontFamily:'var(--mono)',fontSize:'19px',fontWeight:800,color:col,lineHeight:1,letterSpacing:'-1px'}},value),
    div({style:{fontSize:'8px',color:'var(--text3)',marginTop:2,lineHeight:1.4}},detail)
  );
}

// Register Audit tile — the one genuine tradeoff (dispatch #208): ds.auditRows is a LAZY_FILL
// source (metric-source.js), today only pulled on demand by RegisterAuditTab itself
// (ensureLazyFill('auditRows')). Making Overview trigger the same fetch unconditionally on every
// mount would fire a district-wide, 400-day audit_rows pull (loadAuditRows()'s own comment: this
// table alone was ~150k of ~250k rows per login before #191 made it lazy, 23 sequential pages,
// 10-18s late in a load) on EVERY single store-dash open, not just when Register Audit is
// actually visited — for a district-touring session that's most opens, reintroducing almost
// exactly the eager-load cost #191 removed. Measured this session (synthetic data at the
// documented ~150k-row scale, this sandbox has no live Supabase credentials to time the network
// leg itself): the CPU-side cost once rows exist is cheap (~12ms to filter+aggregate one store's
// ~5.5k rows via analyzeRegisterAudit; ~309ms for the full district-wide aggregation over all
// 150k) — so the fetch, not the aggregation, is what's worth deferring. Gated behind an
// IntersectionObserver instead: the fetch only fires once this tile actually scrolls into view,
// preserving #191's "load on demand" intent while still painting real data quickly for a normal
// single-screen viewport where the digest row is already visible on mount.
function RegisterAuditDigestTile({store, ds, setTab}) {
  const loc = store.loc;
  const [inView, setInView] = React.useState(false);
  const ref = React.useRef(null);
  React.useEffect(() => {
    if (inView) return;
    if (typeof IntersectionObserver === 'undefined') { setInView(true); return; } // SSR/test env fallback
    if (!ref.current) return;
    const obs = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setInView(true); obs.disconnect(); }
    }, {threshold: 0.1});
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, [inView]);

  const [pending, setPending] = React.useState(true);
  React.useEffect(() => {
    if (!inView) return;
    const stillPending = ensureLazyFill('auditRows');
    setPending(stillPending);
    if (!stillPending) return;
    const id = setInterval(() => { if (!isLazyFillPending('auditRows')) { setPending(false); clearInterval(id); } }, 300);
    return () => clearInterval(id);
  }, [inView]);

  const auditRows = (inView && ds && ds.auditRows) ? ds.auditRows.filter(r => r.loc === loc) : [];
  const auditData = auditRows.length > 0 ? analyzeRegisterAudit(auditRows) : null;
  const highRisk = auditData ? auditData.summary.highRisk : null;
  const watchCount = auditData ? auditData.summary.watchCount : null;

  return digestTile({
    key:'register', icon:'🧾', label:'REGISTER AUDIT', innerRef:ref,
    value: !inView ? '···' : (pending && !auditData) ? '…' : (highRisk!=null ? String(highRisk) : '—'),
    detail: !inView ? 'Scrolls into view to load'
      : (pending && !auditData) ? 'Loading…'
      : auditData ? highRisk+' high-risk · '+watchCount+' watch · '+auditData.summary.employeeCount+' employees'
      : 'No audit data yet for this store',
    ok: highRisk===0 && watchCount===0, bad: highRisk!=null && highRisk>0,
    onClick: () => setTab('register'),
  });
}

function TabDigestRow({store, ds, settings, setTab}) {
  const loc = store.loc, locS = String(loc), t = store.t || {};

  // 1. Food Cost -> foodcost. FOB % vs target, gap pp, top driver. Shares the "read the ds copy,
  // fetch only if genuinely missing" hook + the period-resolution/report-assembly helper with
  // FoodCostCockpitTab (store-cockpit.js) — see that file's dispatch #208 comments.
  const {fobRows, pending: fobPending} = useFobRowsWithFallback(ds);
  const foodCostReport = React.useMemo(() => {
    if (!fobRows.length) return null;
    return computeFoodCostHeadline(loc, fobRows, t, {name: store.name, org: store.org});
  }, [fobRows, loc, t, store.name, store.org]);

  // 2. Labor & Scheduling -> laborsched. Crew Labor % vs target + gap, plus a SHORT one-clause
  // planning-vs-execution read (LaborCockpitTab's own verdict is a full paragraph; this is the
  // one-clause version, same computeLaborGapSplit numbers). ds.qsrActSummaryRows is already
  // eagerly loaded — no new fetch.
  const laborInfo = React.useMemo(() => {
    const target = resolveLaborTarget(t);
    const rows = ((ds && ds.qsrActSummaryRows) || []).filter(r => String(r.loc) === locS);
    const splitWeeks = computeLaborGapSplit(rows).filter(w => String(w.loc) === locS);
    const curWeek = splitWeeks.filter(w => w.complete).sort((a,b) => b.weekKey.localeCompare(a.weekKey))[0] || null;
    const weekRange = curWeek ? {s:new Date(curWeek.weekStart+'T00:00:00'), e:addD(new Date(curWeek.weekStart+'T00:00:00'), 6)} : null;
    const actualPct = (ds && weekRange) ? metricRate(ds, loc, weekRange, 'laborPct') : null;
    const gapPP = (actualPct!=null && target!=null) ? (actualPct-target)*100 : null;
    // Same laborCoachVerdict threshold LaborCockpitTab's own full verdict uses (this is
    // explicitly the one-clause version of THAT verdict, per the comment above) — if this used
    // its own unthresholded comparison instead, the Overview tab and the Labor & Scheduling tab
    // could show opposite coaching directions for the identical store/week.
    let shortVerdict = null;
    if (curWeek) {
      const hrsPerDay = (settings && settings.laborCoachHrsPerDay != null) ? settings.laborCoachHrsPerDay : DEFAULT_LABOR_COACH_HRS_PER_DAY;
      const v = laborCoachVerdict({ planGap: curWeek.planningGapHrs, execGap: curWeek.executionGapHrs, days: curWeek.days, hrsPerDay });
      if (v) {
        shortVerdict = v.state === 'within-tolerance' ? 'On track — within guideline'
          : (v.state === 'plan-leads' || v.state === 'both-over-plan-leads') ? 'Planning-driven, not the shift'
          : 'Execution-driven, not the schedule';
      }
    }
    // Duet third-check card 13(g), 2026-12-15 (Pauls Valley): this tile read '—' + "needs a complete pay
    // week" while the Overview's own Labor % tile (the same `store.p.laborPct`, "6-wk avg") read 21.09% --
    // two windows, only one of them labeled. When no complete pay week exists the tile now falls back to
    // that SAME 6-week figure and says so; when one does exist it states which week it is. Either way the
    // window is visible text, never implied.
    const wkLabel = weekRange ? 'wk of ' + weekRange.s.toLocaleDateString('en-US', {month:'short', day:'numeric'}) : null;
    let windowLabel = wkLabel, shown = actualPct;
    if (shown == null && store.p && store.p.laborPct > 0) { shown = store.p.laborPct; windowLabel = '6-wk avg (no complete pay week yet)'; }
    const shownGapPP = (shown!=null && target!=null) ? (shown-target)*100 : null;
    return {target, actualPct: shown, gapPP: shownGapPP, shortVerdict, windowLabel};
  }, [ds, loc, locS, t, store.p]);

  // 2b. Cash Controls -> cashcontrols. Cash O/S % vs target + gap, plus the worst of the 5
  // Controls drivers (CTRL_DRIVERS, imported from store-cockpit.js rather than re-listed here —
  // same single-source-of-truth reasoning as laborInfo's threshold reuse above). Trailing 6
  // weeks, matching CashControlsCockpitTab's own window.
  const cashInfo = React.useMemo(() => {
    if (!ds) return { cashOSPct: null, target: null, gapPP: null, worstLabel: null };
    const end = lastClosedBusinessDay();
    const range = { s: addD(end, -41), e: end };
    // Duet third-check card 2: the headline figure is the ONE shared cash-integrity verdict (30 days,
    // dollar-weighted, Operations-Report-confirmed days first) — the same number every alert card and
    // the cockpit tab read. It used to be metricRate over 6 weeks whose denominator leg was the
    // paused qsr_cash_sheet only (Pauls Valley read -0.744% here while its own page said -0.040%).
    const ci = evaluateCashIntegrity(ds, loc);
    const cashOSPct = ci.pct;
    const target = t.tCashOSPct != null ? Number(t.tCashOSPct) : null;
    const gapPP = (cashOSPct != null && target != null) ? (cashOSPct - target) * 100 : null;
    const drivers = CTRL_DRIVERS.map(d => {
      const actual = metricRate(ds, loc, range, d.key);
      const tgt = t[d.tgtKey] != null ? Number(t[d.tgtKey]) : null;
      const deltaPP = (actual != null && tgt != null) ? (actual - tgt) * 100 : null;
      return { label: d.label, deltaPP };
    }).sort((a, b) => (b.deltaPP ?? -999) - (a.deltaPP ?? -999));
    const worstLabel = (drivers[0] && drivers[0].deltaPP > 0) ? drivers[0].label : null;
    return { cashOSPct, target, gapPP, worstLabel, ci };
  }, [ds, loc, t]);

  // 3. Location Intelligence -> intelligence. Total Opp/Year — sum of the roadmap's dollarOpp.
  // liComputeAll/liBuildRoadmap were module-private in location-intel.js; dispatch #208 added
  // both to that file's export list (pure addition, no logic change) so this tile can call them.
  // Synchronous over already-loaded ds — no new fetch.
  const liInfo = React.useMemo(() => {
    if (!ds || !ds.loaded) return null;
    const stats = liComputeAll(loc, ds, settings);
    if (!stats) return null;
    const roadmap = liBuildRoadmap(stats);
    return {totalOpp: roadmap.reduce((s,o) => s+o.dollarOpp, 0), nOpps: roadmap.length, topCat: roadmap[0] ? roadmap[0].cat : null};
  }, [ds, loc, settings]);

  // 4. Records -> records. Best Day Sales, live engine (record-day.js's computeRecords/
  // scopeRecordData, already imported into this file — no new import, no new fetch). Same 60-day
  // default window StoreRecordsTab itself uses.
  const recInfo = React.useMemo(() => {
    if (!ds) return null;
    const liveAll = computeRecords(ds, 60);
    const scoped = scopeRecordData(liveAll, [loc]);
    const rec = scoped && scoped.stores ? scoped.stores[loc] : null;
    const recentBreaks = scoped ? scoped.recentBreakers.length : 0;
    return rec ? {rec, recentBreaks} : null;
  }, [ds, loc]);

  // 5. Action Plan -> action. Top action by generatePlan's fixed priority order. Plain function
  // over store/settings already in scope — no new fetch.
  const topAction = React.useMemo(() => {
    const plan = generatePlan(store, settings);
    return (plan && plan.actions && plan.actions[0]) || null;
  }, [store, settings]);

  const tiles = [
    digestTile({
      key:'foodcost', icon:'🥫', label:'FOOD COST',
      value: foodCostReport ? (foodCostReport.fobPct!=null ? fP(foodCostReport.fobPct) : '—') : (fobPending ? '…' : '—'),
      detail: foodCostReport
        ? 'target '+(foodCostReport.target!=null?fP(foodCostReport.target):'—')
          +(foodCostReport.gapPP!=null?' · '+(foodCostReport.gapPP>=0?'+':'')+foodCostReport.gapPP.toFixed(2)+'pp':'')
          +(foodCostReport.topDriver?' · driver: '+foodCostReport.topDriver.label:'')
        : (fobPending ? 'Loading FOB data…' : 'No FOB data yet for this store'),
      ok: foodCostReport ? (foodCostReport.target!=null && foodCostReport.overTarget===false) : false,
      bad: foodCostReport ? (foodCostReport.gapPP!=null && foodCostReport.gapPP>0.5) : false,
      onClick: () => setTab('foodcost'),
    }),
    digestTile({
      key:'laborsched', icon:'👷', label:'LABOR & SCHEDULING',
      value: laborInfo.actualPct!=null ? fP(laborInfo.actualPct) : '—',
      detail: (laborInfo.target!=null ? 'target '+fP(laborInfo.target) : 'no target set')
        + (laborInfo.gapPP!=null ? ' · '+(laborInfo.gapPP>=0?'+':'')+laborInfo.gapPP.toFixed(2)+'pp' : '')
        + (laborInfo.windowLabel ? ' · '+laborInfo.windowLabel : '')
        + (laborInfo.shortVerdict ? ' · '+laborInfo.shortVerdict : (laborInfo.actualPct==null ? ' · needs a complete pay week' : '')),
      ok: laborInfo.actualPct!=null && laborInfo.target!=null && laborInfo.actualPct<=laborInfo.target*1.01,
      bad: laborInfo.actualPct!=null && laborInfo.target!=null && laborInfo.actualPct>laborInfo.target*1.03,
      onClick: () => setTab('laborsched'),
    }),
    digestTile({
      key:'cashcontrols', icon:'💵', label:'CASH CONTROLS',
      value: cashInfo.cashOSPct!=null ? fP(cashInfo.cashOSPct,3) : '—',
      detail: 'last '+cashInfo.ci.windowDays+' days · '+(cashInfo.target!=null ? 'target '+fP(cashInfo.target,3) : 'no target set')+' · alert line 0.500%'
        + (cashInfo.ci.level==='crit' ? ' · CRITICAL' : cashInfo.ci.level==='unconfirmed'||cashInfo.ci.level==='unverified' ? ' · unconfirmed' : '')
        + (cashInfo.gapPP!=null ? ' · '+(cashInfo.gapPP>=0?'+':'')+cashInfo.gapPP.toFixed(3)+'pp' : '')
        + (cashInfo.worstLabel ? ' · driver: '+cashInfo.worstLabel : ''),
      ok: cashInfo.cashOSPct!=null && cashInfo.ci.level==='ok' && (cashInfo.target==null || Math.abs(cashInfo.cashOSPct - cashInfo.target) <= 0.001),
      bad: cashInfo.ci.level==='crit',
      onClick: () => setTab('cashcontrols'),
    }),
    digestTile({
      key:'intelligence', icon:'📊', label:'LOCATION INTELLIGENCE', neutral:true,
      value: liInfo ? f$(Math.round(liInfo.totalOpp)) : '—',
      detail: liInfo ? liInfo.nOpps+' opportunit'+(liInfo.nOpps===1?'y':'ies')+' identified/yr'+(liInfo.topCat?' · top: '+liInfo.topCat:'') : 'Needs more data',
      onClick: () => setTab('intelligence'),
    }),
    digestTile({
      key:'records', icon:'🏆', label:'RECORDS', neutral:true,
      value: recInfo && recInfo.rec.sales && recInfo.rec.sales.day && recInfo.rec.sales.day.val ? rdF$2(recInfo.rec.sales.day.val) : '—',
      detail: recInfo && recInfo.rec.sales && recInfo.rec.sales.day && recInfo.rec.sales.day.dk
        ? 'Best day sales · '+rdFDate(recInfo.rec.sales.day.dk)+(recInfo.recentBreaks>0?' · '+recInfo.recentBreaks+' recent break'+(recInfo.recentBreaks===1?'':'s'):'')
        : 'No live sales records yet',
      onClick: () => setTab('records'),
    }),
    h(RegisterAuditDigestTile, {key:'register', store, ds, setTab}),
    digestTile({
      key:'action', icon:'📋', label:'ACTION PLAN',
      value: topAction ? topAction.priority : 'CLEAR',
      detail: topAction ? topAction.issue : 'No priority action items right now',
      ok: !topAction || topAction.priority==='MAINTAIN',
      bad: !!topAction && (topAction.priority==='CRITICAL' || topAction.priority==='HIGH'),
      onClick: () => setTab('action'),
    }),
  ];

  return div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:6,marginBottom:10}}, ...tiles);
}

// STORE DASHBOARD (SECTION 13)
function StoreDash({store, ds, settings, allStores, onBack, onNav, dateRange, userEvents, lockedProjections, onUpdateSettings, initialTab, onCoachingSaved}) {
  // #189: same pattern as AtAGlance (at-a-glance.js) — one of 4 possible active-panel views.
  const _rt0 = performance.now();
  React.useLayoutEffect(() => { _traceRender('StoreDash', 'render+commit', performance.now() - _rt0); });
  // initialTab (2026-10-12) -- same "read once on mount, never force-reset after" lifted-tab
  // pattern App.js's schedTab/planningTab/crewTab/signalsTab already use for their own hub
  // panels. First real use: FOBAnalysisPanel's Register Audit cross-reference landing directly
  // on this store's 'register' tab instead of always 'overview'.
  const [tab, setTab]             = useState(initialTab || 'overview');
  const [wk, setWk]               = useState([]);
  const [wkLoading, setWkLoading] = useState(false);
  const [wkProgress, setWkProgress]= useState(0);
  const [opsChartType, setOpsChartType]= useState('radar');
  const [showCharts, setShowCharts]   = useState(false);
  const {p, t} = store;
  const today = new Date();

  useEffect(()=>{
    if(!ds) return;
    setWkLoading(true); setWkProgress(0);
    fetchForecastWeather(store.loc); // always fetch — covers up to 16 days ahead
    // Auto-fetch historical weather from Open-Meteo for any dates not in Mesonet file
    const _wxS = dateRange.s, _wxE = dateRange.e;
    const _wxToday = new Date();
    const _wxFmt = d => d.toISOString().slice(0,10);
    if(_wxS < _wxToday) {
      const _wxHistEnd = _wxE < _wxToday ? _wxE : new Date(_wxToday.getTime()-864e5);
      fetchHistoricalWeather([store.loc], _wxFmt(_wxS), _wxFmt(_wxHistEnd))
        .then(()=>{ setWk(prev=>[...prev]); }); // force re-render after cache populated
    }
    forecastRangeAsync(store.loc, dateRange.s, dateRange.e, ds, {...settings,_userEvents:userEvents},
      (partial,done,total)=>{setWk(partial);setWkProgress(Math.round(done/total*100));},
      (final)=>{setWk(final);setWkLoading(false);setWkProgress(100);
        // Auto-calibrate: silent background run, only when 10+ new data points since last calibration
        if(ds&&ds.loaded&&settings.dialedInEnabled!==false) {
          const _existing = settings.dialedIn&&settings.dialedIn[store.loc];
          // Gate: count rows added since last calibration run date
          const _lastRun = _existing&&_existing.runDate ? new Date(_existing.runDate) : new Date(0);
          const _newRows = (ds.laborRows||[]).filter(r=>r.loc===store.loc&&r.sales>0&&r.date>_lastRun);
          const _shouldRun = _newRows.length>=10 || !_existing; // 10+ new points or never calibrated
          if(_shouldRun) {
            calibrateStore(store.loc,ds,{...settings,_userEvents:userEvents}).then(result=>{
              if(!result) return;
              if(!_existing||result.mape<(_existing.mape||99)-0.5) {
                // Dispatch #72 (post-triage sweep) -- `saveSettings` was never a prop or a
                // local of this component: App.js's own saveSettings useCallback (which
                // persists to localStorage + Supabase) never crossed the h(StoreDash,{...})
                // boundary, unlike DialedInPanel's identical onUpdateSettings:saveSettings a
                // few hundred lines away. Deep enough short-circuit (dialedInEnabled, 10+ new
                // rows or first run, AND an improved MAPE) that this silently discarded a
                // genuinely improved calibration on every hit -- the outer .catch(()=>{})
                // swallowed the resulting rejected promise without a trace.
                const next={...settings,dialedIn:{...(settings.dialedIn||{}),[store.loc]:result}};
                onUpdateSettings&&onUpdateSettings(next);
              }
            }).catch(()=>{});
          }
        }
      }
    );
  },[store.loc, ds, settings, dateRange]);

  const rangeTotal = wk.reduce((a,r)=>a+(r.forecast||0),0);
  const rangeLY    = wk.reduce((a,r)=>a+(r.lyAdj||0),0);
  const rangeAct   = wk.filter(r=>r.actual>0).reduce((a,r)=>a+r.actual,0);
  // Guard: only show vs LY variance if LY data is meaningful (>$500 for the period)
  const rangeVar   = rangeLY>500?(rangeTotal-rangeLY)/rangeLY:null;
  const mode       = rangeAct>rangeTotal*.8&&rangeTotal>0?'past':rangeTotal>0&&wk.filter(r=>r.isFuture).length>wk.length*.5?'future':'mixed';

  const tabs=[
    {id:'overview',    l:'Overview'},
    {id:'forecast',    l:'Forecast Table'},
    {id:'scorecards',  l:'Scorecards'},
    {id:'brief',       l:'Intelligence Brief'},
    {id:'intelligence',l:'📊 Intelligence'},
    {id:'foodcost',    l:'Food Cost'},
    {id:'laborsched',  l:'Labor & Scheduling'},
    {id:'cashcontrols',l:'Cash Controls'},
    {id:'action',      l:'📋 Action Plan'},
    {id:'shift',       l:'⏱ Shift Analysis'},
    {id:'scoreboard',  l:'🏁 Shift Scoreboard'},
    {id:'peaks',       l:'3 Peaks'},
    {id:'register',    l:'Register Audit'},
    {id:'records',     l:'🏆 Records'},
    {id:'insights',    l:'💡 AI Insights'},
  ];

  // ── "As of" tile freshness (dispatch #168) ────────────────────────────────
  // Extends at-a-glance.js's _spanTag pattern (src/utils/date.js's spanTagInfo, extracted
  // from it under this same dispatch) to Store Dashboard's KPI cards. Each tag states its
  // OWN metric's real date span from ITS OWN rows — not the toolbar dateRange — because
  // OEPE/TPPH/Labor %/Cash O/S below are compute6wk's fixed 6-week trailing window (see
  // forecast.js) and were never toolbar-scoped to begin with; tagging them with the toolbar
  // range would misstate what they show. Rows are resolved auto-first via metric-source.js's
  // metricSeries (never the raw ops/ctrl/labor row arrays directly, per CLAUDE.md's "source
  // data through the shared helpers" standing rule) — a plain {date} pseudo-row per date key,
  // since metricSeries's job is picking the right VALUE per day, not carrying row objects.
  // Falls back to the metric's own most recent 30 days when the toolbar's selected period
  // has none of it, same 30-day-fallback semantics as at-a-glance.js's effectiveDateRange
  // (CLAUDE.md: reuse the fallback window as-is, don't invent a different threshold) — this
  // can still happen even for a fixed-window KPI: the fallback is against the metric's OWN
  // rows, not against the 6-week compute6wk window.
  //
  // Period Sales/Ops Score/Controls/T2W Trend are deliberately left untagged: Period Sales
  // blends live forecast days with actuals (tagging it would misrepresent forecast-only
  // days as "data"), and Ops Score/Controls/T2W Trend are composites/multi-window
  // comparisons with no single rows set to span — the "no natural rows concept" skip this
  // dispatch calls for explicitly, rather than forcing a tag onto them.
  const _kpiWideRange = React.useMemo(()=>({s:new Date(2000,0,1),e:lastClosedBusinessDay()}),[]);
  const kpiSpanTags = React.useMemo(()=>{
    const tMs=t=>t instanceof Date?t.getTime():new Date(t).getTime();
    const tags={};
    for(const key of ['oepe','tpph','laborPct','cashOSPct']){
      const rows=Object.keys(metricSeries(ds,[store.loc],_kpiWideRange,key)).map(dk=>({date:dk}));
      if(!rows.length){tags[key]=null;continue;}
      let eff=dateRange&&dateRange.s?dateRange:null, isFallback=false;
      if(eff){
        const hasData=rows.some(r=>tMs(r.date)>=tMs(eff.s)&&tMs(r.date)<=tMs(eff.e));
        if(!hasData){
          const dates=rows.map(r=>tMs(r.date)).filter(t=>!isNaN(t)&&t<=today.getTime());
          if(dates.length){
            const maxD=new Date(Math.max(...dates));
            const minD=new Date(maxD);minD.setDate(minD.getDate()-29);minD.setHours(0,0,0,0);
            const toD=new Date(maxD);toD.setHours(23,59,59,999);
            eff={s:minD,e:toD}; isFallback=true;
          }
        }
      }
      const effRows=eff?rows.filter(r=>tMs(r.date)>=tMs(eff.s)&&tMs(r.date)<=tMs(eff.e)):rows;
      const info=spanTagInfo(effRows, today, {isFallback, fallbackLabel:dateRange&&dateRange.label});
      tags[key]=info?span({style:{fontSize:'8px',color:info.isFallback?'#f59e0b':'var(--text3)',
        fontStyle:'italic',whiteSpace:'nowrap',display:'block',marginTop:1},title:info.tip},info.text):null;
    }
    return tags;
    // `today` deliberately not in deps, same rationale as at-a-glance.js's worstAuto/latestLab
    // memos: it's `new Date()`, a fresh reference every render, which would defeat memoization.
  },[ds, store.loc, dateRange, _kpiWideRange]);

  // KPI cards
  const lyV = store.pLY>0?(store.pSales-store.pLY)/store.pLY:null;
  const kpis=[
    {l:'Period Sales',  v:wkLoading&&wk.length===0?'…':mode==='past'&&rangeAct>0?f$(rangeAct):f$(rangeTotal), s:rangeVar!=null?fPct(rangeVar,2)+' vs LY':ds&&ds.loaded?'Live':'Mock', c:rangeVar!=null?(rangeVar>=0?'#10b981':'#ef4444'):'#94a3b8', tag:null},
    {l:'Ops Score',     v:store.opsScore+'/100',  s:'Operations health',    c:store.opsScore>=80?'#10b981':store.opsScore>=65?'#f59e0b':'#ef4444', tag:null},
    {l:'Controls',      v:store.ctrlScore+'/100', s:'Controls health',      c:store.ctrlScore>=80?'#10b981':store.ctrlScore>=65?'#f59e0b':'#ef4444', tag:null},
    {l:'OEPE',          v:p.oepe>0?Math.round(p.oepe)+'s':'—',   s:'Target '+( t.tOepe||'—')+'s · 6-wk avg',  c:p.oepe>0&&t.tOepe>0?(p.oepe<=t.tOepe?'#10b981':'#ef4444'):'#94a3b8', tag:kpiSpanTags.oepe},
    {l:'TPPH',          v:p.tpph>0?p.tpph.toFixed(2):'—',         s:'Target '+(t.tTpph||'—')+' · 6-wk avg',       c:p.tpph>0&&t.tTpph>0?(p.tpph>=t.tTpph?'#10b981':'#ef4444'):'#94a3b8', tag:kpiSpanTags.tpph},
    {l:'Labor %',       v:p.laborPct>0?fP(p.laborPct,2):'—',      s:'Target '+(resolveLaborTarget(t)?(resolveLaborTarget(t)*100).toFixed(2)+'%':'—')+' · 6-wk avg', c:laborColor(p.laborPct,resolveLaborTarget(t),settings).color, tag:kpiSpanTags.laborPct},
    {l:'T2W Trend',     v:p.t2w!=null?fPct(p.t2w,2):'—',            s:p.t2w!=null?'2-wk vs prior 2-wk avg (rolling)':'Insufficient data (need 3+ days each period)',              c:p.t2w!=null?(p.t2w>=0?'#10b981':'#ef4444'):'#94a3b8', tag:null},
    // Duet third-check card 2: same shared verdict as the Cash Controls tile/tab and every alert card
    // (30 days, dollar-weighted, confirmed days first, 0.50% alert line). The old card read a 6-week
    // mean of daily %s, graded green <0.10%/amber <0.30%, and only rendered when a MANUAL ctrlRows upload
    // existed for the store — three different rules on one number.
    {l:'Cash O/S',      v:(p._cashIntegrity&&p._cashIntegrity.pct!=null)?((p._cashIntegrity.pct>=0?'+':'')+(p._cashIntegrity.pct*100).toFixed(3)+'%'):'—', s:'Last 30 days · alert line 0.50% · +over −short'+((t.tCashOSPct!=null)?' · target '+(t.tCashOSPct*100).toFixed(3)+'%':''), c:!p._cashIntegrity||p._cashIntegrity.pct==null?'#94a3b8':p._cashIntegrity.level==='crit'?'#ef4444':p._cashIntegrity.level==='ok'?'#10b981':'#f59e0b', tag:kpiSpanTags.cashOSPct},
  ];

  // Model Health Score computation
  const health = modelHealthScore(store.loc, ds, settings);

  return div(null,
    // Model Health Confidence Bar — shows above store header
    div({
      style:{padding:'5px 16px',background:
        health.score>=75?'rgba(16,185,129,.07)':health.score>=50?'rgba(245,158,11,.07)':'rgba(239,68,68,.07)',
        borderBottom:'.5px solid '+(health.score>=75?'rgba(16,185,129,.2)':health.score>=50?'rgba(245,158,11,.2)':'rgba(239,68,68,.2)'),
        display:'flex',alignItems:'center',gap:10,cursor:'pointer',userSelect:'none'},
      title:'Model Health measures how much you can trust this store\'s AI forecast. Click to open Knowledge Base.',
      onClick:()=>{if(window._openKB)window._openKB('model_health');}},
      div({style:{display:'flex',flexDirection:'column',gap:1}},
        div({style:{display:'flex',alignItems:'center',gap:6}},
          span({style:{fontSize:'10px',fontWeight:800,color:health.grade.color}},
            health.grade.emoji+' Forecast Model Health: '+health.score+'/100 — '+health.grade.label),
          span({style:{fontSize:'8px',color:'var(--text3)',border:'.5px solid var(--bdr)',
            borderRadius:3,padding:'0 4px'}},'Forecasting only · Click for details')
        ),
        span({style:{fontSize:'9px',color:'var(--text2)'}},health.statement)
      ),
      div({style:{marginLeft:'auto',display:'flex',gap:4,fontSize:'8px',color:'var(--text3)',fontFamily:'var(--mono)'}},
        health.reasons.map((r,i)=>div({key:i,style:{textAlign:'center',padding:'2px 6px',
          background:'var(--surf2)',borderRadius:3}},
          div(null,r.cat),
          div({style:{color:r.pts>=r.max*.7?'#10b981':r.pts>=r.max*.4?'#f59e0b':'#ef4444',fontWeight:700}},r.pts+'/'+r.max)
        ))
      )
    ),
    // Store header bar
    div({style:{display:'flex',alignItems:'center',gap:10,padding:'10px 0',marginBottom:8,flexWrap:'wrap'}},
      btn({className:'btn btn-sm',onClick:onBack},'← District'),
      div({style:{flex:1}},
        div({style:{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}},
          div({style:{fontSize:'15px',fontWeight:700}},store.name),
          tab==='overview'&&h(InfoIcon,{articleKey:'store_dashboard_overview'}),
          store.org&&store.org!=='MCDOK'&&span({style:{fontSize:'9px',fontWeight:700,padding:'2px 7px',
            borderRadius:3,background:'rgba(167,139,250,.15)',color:'#a78bfa',
            border:'.5px solid rgba(167,139,250,.3)'}},store.org)
        ),
        div({style:{fontSize:'10px',color:'var(--text3)',marginTop:2,display:'flex',gap:12,flexWrap:'wrap'}},
          // Item 9, UI/UX review 2026-12-15: was always `city + ', ' + state` — a store with no
          // city on file (every store, until pipeline.js's state-sourcing fix landed alongside
          // this) rendered a bare dangling comma ("#31357 · , OK"). Only prefix the comma when
          // there's a real city to put before it.
          span(null,'#'+store.loc+' · '+(store.city?store.city+', ':'')+(store.state||'OK')),
          store.gm&&span({title:store.gmEmail||''},'GM: ',span({style:{color:'var(--text2)',fontWeight:600}},store.gm)),
          store.sup&&span({title:store.supEmail||''},' · Sup: ',span({style:{color:'var(--text2)'}},store.sup)),
          store.operator&&span({},' · Op: ',span({style:{color:'var(--text2)'}},store.operator))
        ),
        store.addr&&div({style:{fontSize:'9px',color:'var(--text3)',marginTop:1}},store.addr),
        div({style:{marginTop:6}},
          h(ModelHealthBadge,{loc:store.loc,settings,ds,showDetail:true})
        )
      ),
      wkLoading&&div({style:{fontSize:'10px',color:'#f59e0b'}},wkProgress+'%')
    ),

    // KPI cards
    div({style:{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:6,marginBottom:10}},
      kpis.map((k,i)=>div({key:i,className:'kpi-card',style:{cursor:'default'}},
        div({className:'kpi-l'},k.l),
        div({className:'kpi-v',style:{color:k.c}},k.v),
        div({className:'kpi-s',style:{color:k.c}},k.s),
        k.tag||null
      ))
    ),

    // Loading bar
    wkLoading&&div({style:{height:2,background:'var(--bdr)',position:'relative',overflow:'hidden',marginBottom:4}},
      div({style:{position:'absolute',top:0,left:0,height:'100%',width:wkProgress+'%',background:'var(--amber)',transition:'width .2s'}})
    ),

    // Tabs
    div({className:'tabs'},tabs.map(tb=>div({key:tb.id,className:'tab'+(tab===tb.id?' on':''),onClick:()=>setTab(tb.id)},tb.l))),

    // Date range context pill
    div({style:{display:'flex',alignItems:'center',gap:8,padding:'4px 0',marginBottom:4,flexWrap:'wrap'}},
      div({style:{fontSize:'9px',background:'rgba(245,158,11,.1)',border:'.5px solid rgba(245,158,11,.3)',borderRadius:4,padding:'2px 10px',color:'var(--amber)',fontWeight:600}},
        '📅 '+dateRange.s.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})+
        ' – '+dateRange.e.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})+
        (dateRange.label?' · '+dateRange.label:'')
      ),
      wk.length>0&&div({style:{fontSize:'9px',color:'var(--text3)'}},
        wk.filter(r=>!r.isFuture).length+' actual day'+(wk.filter(r=>!r.isFuture).length!==1?'s':'') +
        (wk.filter(r=>r.isFuture).length>0?' · '+wk.filter(r=>r.isFuture).length+' projected':'')
      )
    ),
    // Tab content
    tab==='overview'&&div(null,

      // ── Context Strip: KB note + recent events ──────────────────
      (()=>{
        const kb = getKB(store.loc);
        const kbNote = kb.notes && kb.notes.trim();
        const kbTags = kb.tags && kb.tags.length ? kb.tags : [];
        const evMap  = (userEvents && userEvents[store.loc]) || {};
        const today  = new Date().toISOString().slice(0,10);
        // Owner-flagged 2026-11-05: this used to list every PER-DAY occurrence a multi-day
        // event was expanded into (orgEventsToDayMap writes one map entry per calendar day it
        // spans) -- a 4-day promo showed as 4 identical-looking rows. groupEventRanges()
        // already exists for exactly this (above-store-onepager.js's "Upcoming Impacts" list
        // already reuses it, per that function's own header comment) -- collapses same-rangeId
        // days into one dkStart..dkEnd entry with a clean label (its own "(Day N of M)" suffix
        // already stripped). A hand-entered single-day event (no rangeId) passes through
        // unchanged, one row each, same as before.
        const recentEvs = sortRecentEvents(groupEventRanges(
          Object.entries(evMap).map(([dk,ev])=>({dk,...ev})).filter(ev=>ev.dk<=today)
        )).slice(0,4);
        if(!kbNote && !kbTags.length && !recentEvs.length) return null;
        return div({style:{display:'flex',gap:8,marginBottom:10,flexWrap:'wrap'}},
          (kbNote||kbTags.length>0)&&div({style:{flex:'2 1 260px',background:'rgba(251,191,36,.05)',
            border:'.5px solid rgba(251,191,36,.2)',borderRadius:'var(--r)',padding:'8px 12px'}},
            div({style:{fontSize:'8.5px',color:'var(--amber)',fontWeight:700,letterSpacing:'.5px',marginBottom:kbNote?5:3}},'📝 STORE CONTEXT'),
            kbNote&&div({style:{fontSize:'9px',color:'var(--text2)',lineHeight:1.6,marginBottom:kbTags.length?6:0}},kbNote),
            kbTags.length>0&&div({style:{display:'flex',gap:4,flexWrap:'wrap'}},
              kbTags.map((tg,i)=>div({key:i,style:{fontSize:'8px',padding:'1px 7px',borderRadius:10,
                background:'rgba(251,191,36,.12)',border:'.5px solid rgba(251,191,36,.3)',color:'var(--amber)'}},tg))
            )
          ),
          // minWidth:0 + a wrapping label (card 11, 2026-12-15): this box used to be sized by its
          // longest event label (whiteSpace:nowrap -> min-content width), so a long calendar
          // entry pushed it past a 390px viewport and the whole page scrolled sideways. The full
          // label wraps inside the box now; the long sourcing note stays on hover as before.
          recentEvs.length>0&&div({style:{flex:'1 1 180px',minWidth:0,background:'rgba(165,180,252,.05)',
            border:'.5px solid rgba(165,180,252,.2)',borderRadius:'var(--r)',padding:'8px 12px'}},
            div({style:{fontSize:'8.5px',color:'#a5b4fc',fontWeight:700,letterSpacing:'.5px',marginBottom:6}},'📅 RECENT EVENTS'),
            recentEvs.map((ev,i)=>{
              const evDef = EVENT_TYPES[ev.type]||{icon:'•',label:ev.type||'Event'};
              const dShort = dk=>dk.slice(5).replace('-','/');
              const dateLabel = ev.dkEnd && ev.dkEnd!==ev.dk ? dShort(ev.dk)+'–'+dShort(ev.dkEnd) : dShort(ev.dk);
              // Plain label up front (what it is); the long sourcing/citation note some
              // calendar-import rows carry (e.g. "Per the official 2026 OPNAD Marketing
              // Program Start/Stop Dates workbook...") is reachable on hover, never forced
              // inline -- same depth-stays-reachable convention CLAUDE.md's "Voice by role"
              // rule already applies to every other panel.
              return div({key:i,style:{display:'flex',gap:7,fontSize:'9px',alignItems:'flex-start',
                borderTop:i>0?'.5px solid var(--bdr)':'none',paddingTop:i>0?5:0,marginTop:i>0?5:0},
                title:ev.note&&ev.note!==ev.label?ev.note:undefined},
                div({style:{fontSize:'12px',flexShrink:0}},ev.icon||evDef.icon),
                div({style:{flex:1,minWidth:0}},
                  div({style:{color:'var(--text3)',fontSize:'8px'}},dateLabel),
                  div({style:{color:'var(--text2)',overflowWrap:'anywhere'}},ev.label||evDef.label)
                )
              );
            })
          )
        );
      })(),

      // ── Metric Vitals: 5 traffic-light KPI tiles ────────────────
      // auto-fit instead of a fixed repeat(5,1fr) (card 11, 2026-12-15): five fixed columns left
      // each tile ~70px on a 390px phone, narrower than its own "71.4/100" figure, so the grid
      // pushed the whole page 85px sideways. auto-fit keeps one row of 5 on any wide screen
      // (empty tracks collapse, so the tiles still stretch to fill) and wraps to 3 / 2 per row on
      // a tablet / phone instead of overflowing.
      div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))',gap:6,marginBottom:10}},
        [
          {icon:'⚡',l:'OEPE',
           v:p.oepe>0?Math.round(p.oepe)+'s':'—',
           ok:p.oepe>0&&t.tOepe>0&&p.oepe<=t.tOepe,
           warn:p.oepe>0&&t.tOepe>0&&p.oepe<=t.tOepe*1.05,
           bad:p.oepe>0&&t.tOepe>0&&p.oepe>t.tOepe*1.05,
           detail:'target '+(t.tOepe||'—')+'s · 6-wk avg'},
          {icon:'👷',l:'Labor %', // #164: resolveLaborTarget (tCrewLabor), not t.tLabor directly
           v:p.laborPct>0?fP(p.laborPct,2):'—',
           ok:p.laborPct>0&&resolveLaborTarget(t)>0&&p.laborPct<=resolveLaborTarget(t)*1.01,
           warn:p.laborPct>0&&resolveLaborTarget(t)>0&&p.laborPct<=resolveLaborTarget(t)*1.03,
           bad:p.laborPct>0&&resolveLaborTarget(t)>0&&p.laborPct>resolveLaborTarget(t)*1.03,
           detail:'target '+(resolveLaborTarget(t)?(resolveLaborTarget(t)*100).toFixed(2)+'%':'—')+' · 6-wk avg'},
          {icon:'🧾',l:'TPPH',
           v:p.tpph>0?p.tpph.toFixed(2):'—',
           ok:p.tpph>0&&t.tTpph>0&&p.tpph>=t.tTpph,
           warn:p.tpph>0&&t.tTpph>0&&p.tpph>=t.tTpph*.97,
           bad:p.tpph>0&&t.tTpph>0&&p.tpph<t.tTpph*.97,
           detail:'target '+(t.tTpph||'—')+' · 6-wk avg'},
          {icon:'💵',l:'Cash O/S',
           v:(!p._cashIntegrity||p._cashIntegrity.pct==null)?'—':(p._cashIntegrity.pct>=0?'+':'')+(p._cashIntegrity.pct*100).toFixed(3)+'%',
           ok:!!p._cashIntegrity&&p._cashIntegrity.level==='ok',
           warn:!!p._cashIntegrity&&(p._cashIntegrity.level==='unconfirmed'||p._cashIntegrity.level==='unverified'),
           bad:!!p._cashIntegrity&&p._cashIntegrity.level==='crit',
           detail:'alert line 0.50% · last 30 days'},
          {icon:'📊',l:'Ops Score',
           v:store.opsScore+'/100',
           ok:store.opsScore>=80,
           warn:store.opsScore>=65,
           bad:store.opsScore<65,
           detail:'operations health'},
        ].map((m,i)=>{
          const col = m.ok?'#10b981':m.bad?'#ef4444':'#f59e0b';
          const bg  = m.ok?'rgba(16,185,129,.06)':m.bad?'rgba(239,68,68,.06)':'rgba(245,158,11,.06)';
          const bdr = m.ok?'rgba(16,185,129,.2)':m.bad?'rgba(239,68,68,.2)':'rgba(245,158,11,.2)';
          const dot = m.ok?'●':m.bad?'●':'◑';
          return div({key:i,style:{background:bg,border:'.5px solid '+bdr,borderRadius:'var(--r)',
            padding:'10px 12px',display:'flex',flexDirection:'column',gap:3,minWidth:0}},
            div({style:{display:'flex',alignItems:'center',gap:4,marginBottom:2}},
              span({style:{fontSize:'13px'}},m.icon),
              div({style:{fontSize:'8px',color:'var(--text3)',fontWeight:600,letterSpacing:'.4px',flex:1}},m.l),
              span({style:{fontSize:'9px',color:col}},dot)
            ),
            div({style:{fontFamily:'var(--mono)',fontSize:'19px',fontWeight:800,color:col,lineHeight:1,letterSpacing:'-1px'}},m.v),
            div({style:{fontSize:'8px',color:'var(--text3)',marginTop:2}},m.detail)
          );
        })
      ),

      // ── Daypart Pace Card (from qsr_daily_activity) ─────────────
      h(DaypartPaceCard, {loc: store.loc}),

      // ── Priority Findings ────────────────────────────────────────
      (()=>{
        const trendAlerts=(store.findings||[]).filter(f=>f.t==='watch'&&f.m&&f.m.startsWith('TREND ALERT'));
        const findings=(store.findings||[]).filter(f=>f.t==='risk'||f.t==='watch').slice(0,4);
        return div({style:{marginBottom:10}},
          trendAlerts.length>0&&div({style:{marginBottom:8,background:'rgba(251,191,36,.06)',
            border:'.5px solid rgba(251,191,36,.25)',borderRadius:'var(--r)',padding:'8px 12px'}},
            div({style:{fontSize:'8.5px',fontWeight:700,color:'#fbbf24',letterSpacing:'.5px',marginBottom:4}},'⚡ PREDICTIVE ALERTS'),
            trendAlerts.map((f,i)=>div({key:i,style:{fontSize:'9px',color:'var(--text2)',lineHeight:1.5,
              marginTop:i>0?5:0,borderTop:i>0?'.5px solid var(--bdr)':'none',paddingTop:i>0?5:0}},f.m))
          ),
          findings.length===0
            ? div({style:{fontSize:'9px',color:'#10b981',textAlign:'center',padding:'12px',
                background:'rgba(16,185,129,.05)',border:'.5px solid rgba(16,185,129,.15)',borderRadius:'var(--r)'}},
                '✓ No critical findings for this location')
            : div(null,
                div({style:{fontSize:'8.5px',fontWeight:700,color:'var(--text3)',letterSpacing:'.5px',marginBottom:5}},'TOP FINDINGS'),
                div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:6}},
                  findings.map((f,i)=>{
                    const isRisk=f.t==='risk';
                    const col=isRisk?'var(--crit)':'#fbbf24';
                    const bg =isRisk?'rgba(239,68,68,.05)':'rgba(251,191,36,.05)';
                    const bdr=isRisk?'rgba(239,68,68,.18)':'rgba(251,191,36,.18)';
                    return div({key:i,style:{display:'flex',gap:8,background:bg,
                      border:'.5px solid '+bdr,borderRadius:'var(--r)',padding:'8px 10px'}},
                      div({style:{fontSize:'13px',flexShrink:0,lineHeight:1,paddingTop:1}},isRisk?'⚠':'◉'),
                      div({style:{flex:1,minWidth:0}},
                        div({style:{fontSize:'8px',color:col,fontWeight:700,textTransform:'uppercase',
                          letterSpacing:'.5px',marginBottom:2}},isRisk?'Risk':'Watch'),
                        div({style:{fontSize:'9px',color:'var(--text2)',lineHeight:1.5}},f.m)
                      )
                    );
                  })
                )
              )
        );
      })(),

      // ── Tab Digest (dispatch #208) ───────────────────────────────
      h(TabDigestRow, {store, ds, settings, setTab}),

      // ── Charts (collapsed by default) ───────────────────────────
      div(null,
        div({style:{display:'flex',alignItems:'center',gap:8,marginBottom:6}},
          btn({onClick:()=>setShowCharts(c=>!c),
            style:{fontSize:'9px',color:'var(--text3)',background:'transparent',
              border:'.5px solid var(--bdr)',borderRadius:3,padding:'3px 10px',cursor:'pointer'}},
            (showCharts?'▲ Hide Charts':'▼ Show Charts')),
          !showCharts&&div({style:{fontSize:'9px',color:'var(--text3)'}},
            'Ops Performance · Sales Trend · 6-Week Trend')
        ),
        showCharts&&div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}},
          div({className:'chart-box'},
            div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:6}},
              div({className:'chart-title',style:{margin:0}},'Ops Performance'),
              div({style:{display:'flex',gap:3}},
                [['radar','⬡'],['bar','▬']].map(([k,l])=>btn({key:k,className:'sbtn'+(opsChartType===k?' on':''),
                  onClick:()=>setOpsChartType(k),style:{fontSize:'9px',padding:'1px 5px'}},l))
              )
            ),
            opsChartType==='radar'?h(OpsRadar,{perf:p,tgt:t}):h(OpsBarChart,{perf:p,tgt:t})
          ),
          div({className:'chart-box'},div({className:'chart-title'},'Sales Trend'),h(SalesChart,{dayRows:wk,tgt:t,schedRows:ds?.schedRows,loc:store.loc})),
          div({className:'chart-box',style:{gridColumn:'1/-1'}},
            div({className:'chart-title'},'6-Week Performance — T2W & T6W Trend'),h(TrendChart,{dayRows:wk}))
        )
      )
    ),

    tab==='forecast'   && h(ForecastTable,{weekDays:wk,tgt:t,ds,loc:store.loc,settings,store,userEvents,lockedProjections}),
    tab==='scorecards' && div(null,h(OpsScorecard,{store,settings}),h(CtrlScorecard,{store,settings})),
    tab==='brief'      && div(null,
        h(Brief,{store,rangeTotal,rangeLY}),
        h(AITabInsight,{
          label:'💡 AI Priority Actions',
          buildPrompt:()=>{
            const {p,t}=store||{p:{},t:{}};
            const storeName=STORE_NAMES[store&&store.loc]||(store&&store.loc)||'Store';
            const issues=[];
            if(p.oepe>0&&t.tOepe>0&&p.oepe>t.tOepe) issues.push('OEPE '+Math.round(p.oepe)+'s vs '+t.tOepe+'s target');
            if(p.tpph>0&&t.tTpph>0&&p.tpph<t.tTpph) issues.push('TPPH '+p.tpph.toFixed(2)+' vs '+t.tTpph+' target');
            if(p.laborPct>0&&resolveLaborTarget(t)>0&&p.laborPct>resolveLaborTarget(t)) issues.push('Labor '+(p.laborPct*100).toFixed(2)+'% vs '+(resolveLaborTarget(t)*100).toFixed(2)+'% target');
            const vsLY=rangeLY>0?(rangeTotal-rangeLY)/rangeLY*100:null;
            if(vsLY!==null) issues.push('Sales '+(vsLY>=0?'+':'')+vsLY.toFixed(2)+'% vs LY');
            return 'McDonald\'s operations consultant reviewing '+storeName+'. Key metrics: '+issues.join(', ')+'. Give a prioritized 3-action plan for THIS WEEK. Each action must be specific, measurable, and tied directly to these metrics. Lead with the highest-impact item.';
          }
        })
      ),
    tab==='action'     && h(ActionPlanTab,{store,ds,settings,dateRange}),
    tab==='shift'      && h(ShiftAnalysisTab,{store,ds,settings,userEvents}),
    tab==='scoreboard' && h(ShiftScoreboardFormat,{ds,loc:store.loc,storeName:store.name}),
    tab==='peaks'      && h(PeaksTab,{ds,loc:store.loc,tgt:t,settings}),
    tab==='register'   && h(RegisterAuditTab,{ds,loc:store.loc,dateRange}),
    tab==='records'    && h(StoreRecordsTab,{ds,loc:store.loc,name:store.name}),
    tab==='insights'   && h(AIInsightsTab,{store,ds,settings}),
    tab==='intelligence'&&h(LocationIntelligence,{store,allStores,ds,settings,scope:'store',embedded:true,onClose:()=>setTab('overview')}),
    tab==='foodcost'   && h(FoodCostCockpitTab,{store,ds,onCoachingSaved}),
    tab==='laborsched' && h(LaborCockpitTab,{store,ds,onCoachingSaved,settings}),
    tab==='cashcontrols' && h(CashControlsCockpitTab,{store,ds,onCoachingSaved,settings})
  );
}

// STORE RECORDS TAB
// dispatch #200 (Task Group C, 2026-08-28) — merges this per-store tab with the main-menu
// "Record Days" panel's (record-day.js) richer, live-data record engine. Owner, live: "why
// don't we merge the records tab in there with the results from the records panel on the main
// menu. It would provide an even more robust records experience for each location in district
// view."
//
// Read both fully before choosing a shape. record-day.js's own React components (HeroGrid,
// SalesVolumeTab, DOWTab, etc.) are all built around a cross-store SORTABLE TABLE — one row per
// store, click-to-sort by column — the wrong shape for a single-store drill-down tab. They also
// turn out to style themselves entirely through CSS custom properties (--txt/--txt2/--txt3/
// --acc/--rm/--rs) that are never DEFINED anywhere in meridian.css — a real, pre-existing bug in
// that file, discovered while reading it for this dispatch, out of scope to fix here (this
// dispatch's own instruction: don't change record-day.js's cross-store UI/behavior) and flagged
// rather than silently carried into new code.
//
// So this tab reuses ONLY the pure computation — computeRecords()/scopeRecordData(), scoped to
// this one store via scopeRecordData(data, [loc]), UNCHANGED (matches dispatch #136 Part 2's own
// precedent: "do not touch computeRecords()'s scoring logic beyond location filtering") — and its
// plain-string formatters, then renders a fresh, single-store-shaped view in THIS file's own
// established card/table idiom (the same one LocationIntelligence/RegisterAuditTab above use).
//
// The two record sources are DELIBERATELY KEPT SEPARATE, not collapsed into one number per
// metric: the Excel-uploaded "Records - Total Day - Sun-Sat - Total.xlsx" all-time section
// (unchanged below) can carry history from before this app's daily cloud streams existed —
// silently replacing it with the live engine's number would regress a store whose real all-time
// best predates Meridian's own data. The live section is ADDITIVE depth: week/month/day-of-week
// breakdowns, speed records (OEPE/KVS/R2P), recent record breaks, and top days, all computed
// from data already loaded (computeRecords() already sources through metricSeries(), this app's
// auto-first shared helper) — no upload required. record-day.js's own main-menu panel is
// unchanged — still live, still the cross-store comparison view, per this dispatch's scope.
function StoreRecordsTab({ds, loc, name}) {
  const recs = ds&&ds.records&&ds.records[loc];

  // Same default window (60 days) and same engine call RecordDayPanel itself uses — computed
  // district-wide (computeRecords doesn't take a location filter, by design), then narrowed to
  // this one store via scopeRecordData, exactly like RecordDayPanel's own LocationSelector scope
  // narrows it. Memoized on [ds, liveWindow] so switching tabs doesn't re-run the district scan.
  const [liveWindow, setLiveWindow] = React.useState(60);
  const liveAll    = React.useMemo(() => computeRecords(ds, liveWindow), [ds, liveWindow]);
  const liveScoped = React.useMemo(() => scopeRecordData(liveAll, loc ? [loc] : null), [liveAll, loc]);
  const liveRec    = liveScoped && liveScoped.stores ? liveScoped.stores[loc] : null;
  const liveBreaks = (liveScoped && liveScoped.recentBreakers) || [];
  const liveTop    = (liveScoped && liveScoped.topDays) || [];

  // "Go back to 2022" (owner request, 2026-09-15) — same wide-tier laborRows fetch record-day.js's
  // own RecordDayTab uses (App.js's `wideLoaders.laborRows`); see that file's comment for the full
  // rationale. Declared before the empty-state early return below so the button is reachable even
  // when this store has no record data in the currently-loaded (recent-only) window — exactly the
  // case this fixes.
  const [deepHistoryState, setDeepHistoryState] = React.useState(() => (isLazyFillWideLoaded('laborRows') ? 'loaded' : 'idle'));
  const handleLoadFullHistory = React.useCallback(() => {
    ensureLazyFillWide('laborRows');
    setDeepHistoryState('loading');
  }, []);
  React.useEffect(() => {
    if (deepHistoryState !== 'loading') return;
    if (isLazyFillWideLoaded('laborRows')) setDeepHistoryState('loaded');
    else if (isLazyFillWideError('laborRows')) setDeepHistoryState('error');
  }, [ds, deepHistoryState]);
  const loadHistoryBtn = deepHistoryState !== 'loaded' && h('button',{
    className:'btn btn-sm',
    disabled: deepHistoryState === 'loading',
    onClick: handleLoadFullHistory,
    title: 'Records only cover data already loaded into the app — this pulls the full sales history already saved in the cloud, back to 2022.',
  }, deepHistoryState === 'loading' ? 'Loading history since 2022…' : deepHistoryState === 'error' ? '⚠ Retry: full history since 2022' : '🕰 Load full history (since 2022)');

  // Record Hour (mass-review notes 70, 2026-10-13) — same HourRecordTab the district-wide
  // Records panel (record-day.js's RecordDayTab) already ships, reused here scoped to this one
  // store (scopedLocs:[loc]) rather than rebuilt. Independent of the day-level `recs`/`liveRec`
  // empty-state gate below — HourRecordTab has its own loading/empty states for its own stream
  // (ds.qsrSalesQtrHourRows), same as RecordDayTab's own `tab==='hour'` branch.
  const scopedLocs = loc ? [loc] : null;
  const hourData     = React.useMemo(() => computeHourRecords(ds, { windowDays: liveWindow }), [ds, liveWindow]);
  const hourViewData = React.useMemo(() => scopeHourRecords(hourData, scopedLocs), [hourData, scopedLocs]);
  const hourBreakIndex = React.useMemo(
    () => buildBreakIndex(hourViewData?.recentBreakers?.map(b => ({ ...b, type:'Hour Sales' }))),
    [hourViewData]);
  const [qtrHourHistoryState, setQtrHourHistoryState] = React.useState(
    () => (isLazyFillWideLoaded('qsrSalesQtrHourRows') ? 'loaded' : 'idle'));
  const handleLoadQtrHourHistory = React.useCallback(() => {
    ensureLazyFillWide('qsrSalesQtrHourRows');
    setQtrHourHistoryState('loading');
  }, []);
  React.useEffect(() => {
    if (qtrHourHistoryState !== 'loading') return;
    if (isLazyFillWideLoaded('qsrSalesQtrHourRows')) setQtrHourHistoryState('loaded');
    else if (isLazyFillWideError('qsrSalesQtrHourRows')) setQtrHourHistoryState('error');
  }, [ds, qtrHourHistoryState]);
  const hourSection = div({style:{marginTop:20,paddingTop:16,borderTop:'.5px solid var(--bdr)'}},
    h(HourRecordTab, {
      data: hourViewData, breakIndex: hourBreakIndex,
      fullHistoryLoaded: isLazyFillWideLoaded('qsrSalesQtrHourRows'),
      onLoadFullHistory: handleLoadQtrHourHistory,
      fullHistoryState: qtrHourHistoryState,
      ds, scopedLocs, windowDays: liveWindow,
    }));

  if(!recs && !liveRec) return div({style:{padding:20}},
    hourSection,
    div({className:'empty-st'},
      div({className:'empty-st-t'},'No Records Data'),
      div({className:'empty-st-s'},'Load the Records - Total Day - Sun-Sat - Total.xlsx file, or load daily sales/ops data, to see store records.'),
      div({style:{marginTop:10}}, loadHistoryBtn),
    )
  );

  // Build display list from record keys
  const LABELS = {
    dt_sales_value:      {l:'DT Sales',         fmt:'dollar', icon:'🚗', col:'#60a5fa'},
    dt_transactions:     {l:'DT Transactions',  fmt:'num',    icon:'🚗', col:'#60a5fa'},
    kvs_sandwiches:      {l:'KVS Sandwiches',   fmt:'num',    icon:'⏱',  col:'#a78bfa'},
    kvs_time:            {l:'KVS Time',          fmt:'sec',    icon:'⏱',  col:'#a78bfa', lower:true},
    oepe_no_parked:      {l:'OEPE (No Parked)', fmt:'sec',    icon:'🏁', col:'#34d399', lower:true},
    r2p:                 {l:'R2P',              fmt:'sec',    icon:'🍟', col:'#f59e0b', lower:true},
    total_sales:         {l:'Total Sales',      fmt:'dollar', icon:'💰', col:'#10b981'},
    total_transactions:  {l:'Total Transactions',fmt:'num',   icon:'💰', col:'#10b981'},
  };

  const entries = recs ? Object.entries(recs)
    .filter(([k,v])=>k!=='loc'&&v&&v.value>0)
    .map(([k,v])=>({key:k, ...v, meta:LABELS[k]||{l:v.label||k, fmt:'num', icon:'📊', col:'var(--text3)'}}))
    .sort((a,b)=>a.meta.l.localeCompare(b.meta.l)) : [];

  const fmtRec = (val, fmt) => {
    if(fmt==='dollar') return f$(val);
    if(fmt==='sec')    return val.toFixed(1)+'s';
    return val.toLocaleString();
  };

  // ── Live-data record cards (dispatch #200) — same visual idiom as the Excel cards above,
  // driven by computeRecords()'s output instead of ds.records[loc]. ────────────────────────
  const liveCard = (key, label, icon, col, valStr, sub, lower) => div({key,style:{
      background:'var(--surf2)', border:`.5px solid ${col}40`, borderRadius:'var(--rl)',
      padding:'12px 14px', position:'relative', overflow:'hidden'}},
    div({style:{position:'absolute',top:0,left:0,width:3,height:'100%',background:col,borderRadius:'3px 0 0 3px'}}),
    div({style:{paddingLeft:8}},
      div({style:{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:6}},
        div({style:{fontSize:'9px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.4px',color:col}},icon+' '+label),
        lower&&span({style:{fontSize:'7px',color:'var(--text3)',marginTop:1}},'lower=better')
      ),
      div({style:{fontFamily:'var(--mono)',fontSize:'22px',fontWeight:800,color:col,marginBottom:4}},valStr||'—'),
      div({style:{fontSize:'9px',color:'var(--text3)'}},sub||'No data yet')
    )
  );

  const liveCards = liveRec ? [
    liveCard('sday','Best Day Sales','💰','#10b981', liveRec.sales.day&&rdF$2(liveRec.sales.day.val), liveRec.sales.day&&rdFDate(liveRec.sales.day.dk)),
    liveCard('sweek','Best Week Sales','📅','#10b981', liveRec.sales.week&&rdF$2(liveRec.sales.week.val), liveRec.sales.week&&rdFWeekLabel(liveRec.sales.week.wdk)),
    liveCard('smonth','Best Month Sales','📊','#10b981', liveRec.sales.month&&rdF$2(liveRec.sales.month.val), liveRec.sales.month&&rdFMonthLabel(liveRec.sales.month.ym)),
    liveCard('gcday','Best Day GC','👥','#8b5cf6', liveRec.gc.day&&rdFGC(liveRec.gc.day.val), liveRec.gc.day&&rdFDate(liveRec.gc.day.dk)),
    liveCard('avgchk','Best Avg Check','💳','#ec4899', liveRec.avgChk.day&&rdF$2(liveRec.avgChk.day.val), liveRec.avgChk.day&&rdFDate(liveRec.avgChk.day.dk)),
    liveCard('bf','Best Breakfast Sales','🌅','#f59e0b', liveRec.bf.day&&rdF$2(liveRec.bf.day.val), liveRec.bf.day&&rdFDate(liveRec.bf.day.dk)),
    liveCard('oepe','Best OEPE','⚡','#06b6d4', liveRec.speed.oepe&&rdFSec(liveRec.speed.oepe.val), liveRec.speed.oepe&&rdFDate(liveRec.speed.oepe.dk), true),
    liveCard('kvs','Best KVS','🍟','#06b6d4', liveRec.speed.kvs&&rdFSec(liveRec.speed.kvs.val), liveRec.speed.kvs&&rdFDate(liveRec.speed.kvs.dk), true),
    liveCard('r2p','Best R2P','📦','#06b6d4', liveRec.speed.r2p&&rdFSec(liveRec.speed.r2p.val), liveRec.speed.r2p&&rdFDate(liveRec.speed.r2p.dk), true),
  ] : [];

  const dowRows = liveRec ? RD_DOW_SHORT.map((label,i) => ({label, sales:liveRec.sales.dow[i], gc:liveRec.gc.dow[i]})) : [];

  const RHdr = (l, align='left') => th({style:{padding:'5px 8px',background:'var(--surf3)',fontSize:'8px',
    textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text2)',textAlign:align,borderBottom:'.5px solid var(--bdr)'}},l);

  return div({style:{padding:2}},
    hourSection,
    recs && div(null,
      div({style:{display:'flex',alignItems:'center',gap:8,marginBottom:14}},
        div({style:{fontSize:'13px',fontWeight:700}},'🏆 All-Time Store Records'),
        div({style:{fontSize:'10px',color:'var(--text3)'}},'Uploaded file · best single-day performance on record')
      ),
      div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(200px,1fr))',gap:8,marginBottom:20}},
        entries.map((rec,i)=>div({key:i,style:{
          background:'var(--surf2)',
          border:`.5px solid ${rec.meta.col}40`,
          borderRadius:'var(--rl)',padding:'12px 14px',
          position:'relative',overflow:'hidden'}},
          div({style:{position:'absolute',top:0,left:0,width:3,height:'100%',background:rec.meta.col,borderRadius:'3px 0 0 3px'}}),
          div({style:{paddingLeft:8}},
            div({style:{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:6}},
              div({style:{fontSize:'9px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.4px',
                color:rec.meta.col}},rec.meta.icon+' '+rec.meta.l),
              rec.meta.lower&&span({style:{fontSize:'7px',color:'var(--text3)',marginTop:1}},'lower=better')
            ),
            div({style:{fontFamily:'var(--mono)',fontSize:'22px',fontWeight:800,
              color:rec.meta.col,marginBottom:4}},fmtRec(rec.value, rec.meta.fmt)),
            div({style:{fontSize:'9px',color:'var(--text3)'}},
              rec.date
                ? '📅 '+rec.date.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})
                : 'Date unknown'
            )
          )
        ))
      ),
      entries.length===0&&div({style:{color:'var(--text3)',padding:16,fontSize:'11px',marginBottom:20}},
        'No records found in loaded file.'),
    ),

    // ── Live-data records (dispatch #200) ─────────────────────────────────
    liveRec && div(null,
      div({style:{display:'flex',alignItems:'center',gap:8,marginBottom:6,marginTop:recs?8:0,flexWrap:'wrap'}},
        div({style:{fontSize:'13px',fontWeight:700}},'📈 Live Data Records'),
        div({style:{fontSize:'10px',color:'var(--text3)',flex:1}},'Computed from daily sales/ops data already loaded — updates automatically, no upload needed'),
        loadHistoryBtn,
      ),
      div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(200px,1fr))',gap:8,marginBottom:14}},
        liveCards
      ),

      // Day-of-week breakdown
      div({style:{fontSize:'11px',fontWeight:700,color:'var(--text2)',marginBottom:6}},'Day-of-Week Bests'),
      div({style:{overflowX:'auto',marginBottom:16}},
        tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
          h('thead',null,tr(null,RHdr('Day'),RHdr('Best Sales','right'),RHdr('Date','right'),RHdr('Best GC','right'),RHdr('Date','right'))),
          h('tbody',null,dowRows.map((r,i)=>tr({key:i,style:{borderBottom:'.5px solid var(--bdr)'}},
            td({style:{padding:'5px 8px',fontWeight:600,fontSize:'10px'}},r.label),
            td({style:{padding:'5px 8px',fontFamily:'var(--mono)',fontSize:'10px',textAlign:'right'}},r.sales?rdF$2(r.sales.val):'—'),
            td({style:{padding:'5px 8px',fontSize:'9px',color:'var(--text3)',textAlign:'right'}},r.sales?rdFDate(r.sales.dk):'—'),
            td({style:{padding:'5px 8px',fontFamily:'var(--mono)',fontSize:'10px',textAlign:'right'}},r.gc?rdFGC(r.gc.val):'—'),
            td({style:{padding:'5px 8px',fontSize:'9px',color:'var(--text3)',textAlign:'right'}},r.gc?rdFDate(r.gc.dk):'—'),
          )))
        )
      ),

      // Recent record breaks
      div({style:{display:'flex',alignItems:'center',gap:8,marginBottom:6}},
        div({style:{fontSize:'11px',fontWeight:700,color:'var(--text2)'}},`Recent Record Breaks — Last ${liveWindow} Days`),
        sel({value:liveWindow,onChange:e=>setLiveWindow(+e.target.value),
          style:{marginLeft:'auto',background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'9px',padding:'2px 6px'}},
          opt({value:30},'30 days'),opt({value:60},'60 days'),opt({value:90},'90 days'),opt({value:180},'180 days'),
        )
      ),
      liveBreaks.length===0
        ? div({style:{color:'var(--text3)',padding:'10px 0',fontSize:'10px',marginBottom:16}},`No records broken in the last ${liveWindow} days.`)
        : div({style:{overflowX:'auto',marginBottom:16}},
            tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
              h('thead',null,tr(null,RHdr('Date'),RHdr('Record'),RHdr('New','right'),RHdr('Previous','right'),RHdr('Status'))),
              h('tbody',null,liveBreaks.map((b,i)=>{
                const fVal = b.isLow ? rdFSec : b.type.includes('GC') ? rdFGC : rdF$2;
                const dLabel = b.type.includes('Week') ? rdFWeekLabel(b.dk) : b.type.includes('Month') ? rdFMonthLabel(b.dk) : rdFDate(b.dk);
                return tr({key:i,style:{borderBottom:'.5px solid var(--bdr)',background:b.isProvisional?'rgba(249,115,22,.06)':'transparent'}},
                  td({style:{padding:'5px 8px',fontSize:'9px'}},dLabel),
                  td({style:{padding:'5px 8px',fontSize:'10px'}},b.type),
                  td({style:{padding:'5px 8px',fontFamily:'var(--mono)',fontSize:'10px',textAlign:'right',fontWeight:700,color:b.isProvisional?'#f97316':'var(--amber)'}},fVal(b.val)),
                  td({style:{padding:'5px 8px',fontFamily:'var(--mono)',fontSize:'10px',textAlign:'right',color:'var(--text3)'}},b.prev!=null?fVal(b.prev):'first record'),
                  td({style:{padding:'5px 8px',fontSize:'9px'}},b.isProvisional?'⏳ provisional':'✓ confirmed'),
                );
              }))
            )
          ),

      // Top days
      liveTop.length>0 && div(null,
        div({style:{fontSize:'11px',fontWeight:700,color:'var(--text2)',marginBottom:6}},'Top Days'),
        div({style:{overflowX:'auto'}},
          tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
            h('thead',null,tr(null,RHdr('Date'),RHdr('Sales','right'),RHdr('GC','right'))),
            h('tbody',null,liveTop.slice(0,10).map((d,i)=>tr({key:i,style:{borderBottom:'.5px solid var(--bdr)'}},
              td({style:{padding:'5px 8px',fontSize:'9px'}},rdFDate(d.dk)),
              td({style:{padding:'5px 8px',fontFamily:'var(--mono)',fontSize:'10px',textAlign:'right'}},rdF$2(d.sales)),
              td({style:{padding:'5px 8px',fontFamily:'var(--mono)',fontSize:'10px',textAlign:'right'}},d.gc?rdFGC(d.gc):'—'),
            )))
          )
        )
      ),
    ),

    h(AITabInsight,{label:'AI Records Analysis',
      buildPrompt:()=>{
        const parts=[];
        if(recs) parts.push('Uploaded all-time records: '+Object.entries(recs).slice(0,8).map(([k,v])=>k+':'+(typeof v==='object'?JSON.stringify(v).slice(0,40):String(v))).join(', '));
        if(liveRec) parts.push('Live-data records: best day sales '+(liveRec.sales.day?rdF$2(liveRec.sales.day.val):'—')+', best week '+(liveRec.sales.week?rdF$2(liveRec.sales.week.val):'—')+', best OEPE '+(liveRec.speed.oepe?rdFSec(liveRec.speed.oepe.val):'—')+'.');
        if(!parts.length) return 'No records data.';
        return 'McDonald\'s store records for '+name+'. '+parts.join(' ')+'. Which records are most at risk of being broken given current trends? Which represent the biggest operational gaps? Give specific improvement actions.';
      }})
  );
}

// Daily-series-capable metrics for the Trend tab -- every id here resolves through
// metric-source.js's auto-first chain (same as the scorecard's own sourcing), so this list is
// deliberately a SUBSET of the scorecard's metric surface: Visit Readiness/Guest Voice/Sales
// Target below are snapshot composites (a monthly rollup or a computed score), not a real daily
// series, so they stay scorecard-only rather than silently plotting a flat line.
const CMP_TREND_METRICS = [
  {id:'sales',    l:'Sales'},
  {id:'gc',       l:'Guest Count'},
  {id:'laborPct', l:'Labor %'},
  {id:'oepe',     l:'OEPE'},
  {id:'tpph',     l:'TPPH'},
  {id:'kvst',     l:'KVS Time'},
  {id:'park',     l:'DT Parked %'},
  {id:'otHrs',    l:'OT Hours'},
];

// Store Compare -- rebuilt cross-domain (owner, 2026-12-13: "Store Compare - go with making it
// cross domain", approving Rowan's full A-E pitch). Promoted out of the Panel Manager optional
// list to route:true/kind:'nav' (panel-registry.js) -- RoutePanelShell lives inside this
// component, same "shell inside the component" pattern as pricing-engine/revintel.
function MultiStoreComparison({stores, ds, settings, onSelectStore, onClose}) {
  const [selected, setSelected] = useState([]);
  const [tab, setTab] = useState('scorecard');
  // (B) Trend tab's own metric + period -- a SELF-CONTAINED local control (same deliberate
  // choice RankingTab/store-dash.js makes for a comparison-style view: "NOT dependent on
  // App-level dateRange round-trip"), not a hand-rolled day-count cut like the old 42-day-ago
  // hardcode this replaces. DateRangeControl (components/PanelControls.js) is the shared
  // presets+custom picker the panel contract calls for.
  const [trendMetric, setTrendMetric] = useState('sales');
  const [range, setRange] = useState(()=>resolveDatePreset('28d'));
  // (D) Saved comparison sets -- reuses the EXISTING "selected group of restaurants of user
  // choice" mechanism (src/engine/location-groups.js + org_config, already shared app-wide with
  // Analytics' Performance Summary Custom Group mode) rather than inventing a second,
  // comparison-only persistence layer for the same concept.
  const [customGroups, setCustomGroups] = useState([]);
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  useEffect(()=>{ loadCustomLocationGroups().then(setCustomGroups).catch(()=>{}); },[]);
  const saveGroups = async(next)=>{ setCustomGroups(next); await saveCustomLocationGroups(next).catch(()=>{}); };

  const cw=(settings.ctrlWeight||40)/100, ow=1-cw;
  const toggle=loc=>setSelected(prev=>prev.includes(loc)?prev.filter(l=>l!==loc):prev.length<5?[...prev,loc]:prev);
  const selStores=stores.filter(s=>selected.includes(s.loc));
  const selLocKey=selected.slice().sort().join(',');
  const COLS=['#60a5fa','#f59e0b','#34d399','#f472b6','#a78bfa'];

  // (E) Cross-domain metric sourcing -- real computed values pulled from each subsystem's own
  // engine, never re-derived: computeVisitReadiness (engine/visit-readiness.js) is the exact
  // function the Visit Readiness panel itself calls; Guest Voice reads ds.smgFullscale's own
  // osatTop2/accuracyB2B fields directly (the raw monthly upload, same fields smg-voice.js's
  // own FS_METRICS reads -- no scoring duplicated since there IS no scoring here, just the
  // latest month on file); Smart Targets' own peer-blended per-metric computation lives entirely
  // inside SmartTargetsPanel's internal useMemo chain (adjustments/backtest/peer-sets, not a
  // reusable pure function) -- duplicating it would break this repo's standing "don't re-derive
  // another subsystem's scoring" rule, so this instead reads the MERGED TARGETS CHAIN
  // (tolMergedTarget, the same single source of truth UnifiedTargetsPanel/the coaching pipeline
  // use) which already carries whatever Smart Targets' own "Apply" action wrote into
  // ds.monthlyTargets -- a real number this app's targets system produced, not a recomputation.
  const vrMap = useMemo(()=>{
    if(!selected.length||!ds) return {};
    const map={};
    try{ (computeVisitReadiness(ds,{locs:selected}).stores||[]).forEach(st=>{map[String(st.loc)]=st;}); }
    catch{ /* defensive -- a comparison tool must never hard-crash on one subsystem's data gap */ }
    return map;
  },[ds,selLocKey]);
  const voiceByLoc = useMemo(()=>{
    const map={};
    for(const r of (ds&&ds.smgFullscale||[])){
      const loc=String(r.loc); const key=(r.year||0)*12+(r.month||0);
      if(!map[loc]||key>map[loc]._key) map[loc]={...r,_key:key};
    }
    return map;
  },[ds&&ds.smgFullscale]);

  const METRICS=[
    {label:'Combined',fn:s=>+(s.opsScore*ow+s.ctrlScore*cw).toFixed(1),fmt:v=>v.toFixed(1),higherBetter:true},
    {label:'Ops Score',fn:s=>s.opsScore,fmt:v=>v.toFixed(1),higherBetter:true},
    {label:'Controls',fn:s=>s.ctrlScore,fmt:v=>v.toFixed(1),higherBetter:true},
    {label:'OEPE',fn:s=>s.p.oepe||0,fmt:v=>Math.round(v)+'s',higherBetter:false},
    {label:'TPPH',fn:s=>s.p.tpph||0,fmt:v=>v.toFixed(2),higherBetter:true},
    {label:'KVS Time',fn:s=>s.p.kvst||0,fmt:v=>Math.round(v)+'s',higherBetter:false},
    {label:'DT Parked%',fn:s=>s.p.park||0,fmt:v=>fP(v,2),higherBetter:'range'},
    {label:'Labor%',fn:s=>s.p.laborPct||0,fmt:v=>fP(v,2),higherBetter:'target'},
    {label:'OT Hrs',fn:s=>s.p.otHrs||0,fmt:v=>v.toFixed(1),higherBetter:false},
    // -- Cross-domain (E) --
    {label:'Visit Readiness',fn:s=>vrMap[String(s.loc)]?.readiness||0,fmt:v=>v.toFixed(1)+'/100',higherBetter:true},
    {label:'Guest Voice OSAT',fn:s=>voiceByLoc[String(s.loc)]?.osatTop2||0,fmt:v=>fP(v,2),higherBetter:true},
    {label:'Guest Voice Acc B2B',fn:s=>voiceByLoc[String(s.loc)]?.accuracyB2B||0,fmt:v=>fP(v,2),higherBetter:true},
    {label:'Sales Target (mo.)',fn:s=>tolMergedTarget(ds,s.loc,settings).tProdSales||0,fmt:v=>v>0?'$'+Math.round(v).toLocaleString():'—',higherBetter:null},
  ];
  const getBest=(m,vals)=>{const nz=vals.filter(v=>v>0);if(!nz.length)return null;return m.higherBetter===false?Math.min(...nz):m.higherBetter===true?Math.max(...nz):null;};

  // (C) vs-district/patch baseline columns -- same METRICS fn, just averaged over a wider
  // store set, so a selected store's number reads against a real reference rather than only
  // against the 2-5 other stores picked into the comparison.
  const avgOf=(m,list)=>{const vals=(list||[]).map(s=>m.fn(s)).filter(v=>v>0);return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;};
  const patchOf=loc=>supervisorOf(String(loc));
  const selPatches=[...new Set(selStores.map(s=>patchOf(s.loc)).filter(Boolean))];
  const commonPatch=selPatches.length===1?selPatches[0]:null;
  const patchStores=commonPatch?stores.filter(s=>patchOf(s.loc)===commonPatch):[];
  const BASELINE_COLS=[
    {key:'district',label:'District Avg',list:stores},
    ...(commonPatch?[{key:'patch',label:commonPatch+' Avg',list:patchStores}]:[]),
  ];

  // (D) Export -- the shared ExportDropdown (CSV/print), same pattern every other panel-contract
  // conversion reuses rather than hand-rolling a download. Built from the same METRICS/baseline
  // data the scorecard renders, so the export always matches what's on screen.
  const exportCols=[{key:'metric',label:'Metric'},...selStores.map(s=>({key:String(s.loc),label:s.name})),...BASELINE_COLS.map(b=>({key:b.key,label:b.label}))];
  const exportRows=METRICS.map(m=>{
    const row={metric:m.label};
    selStores.forEach(s=>{const v=m.fn(s);row[String(s.loc)]=v>0?m.fmt(v):'—';});
    BASELINE_COLS.forEach(b=>{const v=avgOf(m,b.list);row[b.key]=v!=null&&v>0?m.fmt(v):'—';});
    return row;
  });

  return h(RoutePanelShell,{
    title:'📊 Store Compare', onBack:onClose,
    subtitle:h('span',null,selected.length>=2?selected.length+' stores selected — cross-domain: ops, controls, Visit Readiness, Guest Voice, Smart Targets':'Select 2–5 stores to compare',h(InfoIcon,{articleKey:'store_compare_guide'})),
    headerExtra: selected.length>=2 && h(ExportDropdown,{rows:exportRows,columns:exportCols,title:'Store Compare'}),
  },
    div({style:{padding:'0 0 10px',borderBottom:'.5px solid var(--bdr)',marginBottom:14,display:'flex',flexDirection:'column',gap:8}},
      div({style:{display:'flex',gap:5,flexWrap:'wrap'}},
        stores.map(s=>{const idx=selected.indexOf(s.loc);const col=idx>=0?COLS[idx]:null;
          return btn({key:s.loc,style:{fontSize:'10px',padding:'3px 8px',borderRadius:4,border:`.5px solid ${col||'var(--bdr)'}`,background:col?col+'22':'transparent',color:col||'var(--text2)',cursor:'pointer',opacity:!col&&selected.length>=5?.4:1},onClick:()=>toggle(s.loc)},
            (col?'✓ ':'')+s.name.split(' ')[0]+' '+s.loc);
        })
      ),
      div({style:{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}},
        customGroups.length>0&&span({style:{fontSize:'9px',color:'var(--text3)',fontWeight:700,textTransform:'uppercase',letterSpacing:'.3px'}},'Saved sets:'),
        customGroups.map(g=>btn({key:g.id,className:'btn btn-sm',style:{fontSize:'10px'},
          onClick:()=>setSelected(g.locs.filter(l=>stores.some(s=>String(s.loc)===String(l))).slice(0,5))},
          '📂 '+g.name)),
        selected.length>=2&&btn({className:'btn btn-sm',style:{fontSize:'10px'},onClick:()=>setGroupPickerOpen(true)},'💾 Save this set'),
      ),
      selected.length>=2&&div({style:{display:'flex'}},
        [['scorecard','Scorecard'],['chart','Radar'],['trend','Trend']].map(([id,l])=>div({key:id,className:'tab'+(tab===id?' on':''),onClick:()=>setTab(id),style:{fontSize:'11px'}},l))
      ),
    ),
    groupPickerOpen&&h(LocationGroupPicker,{
      stores, invOrgCoords:INV_ORG_COORDS, storeNames:STORE_NAMES, editGroup:{locs:selected},
      onClose:()=>setGroupPickerOpen(false),
      onSave:async({name,locs})=>{ await saveGroups(addLocationGroup(customGroups,{name,locs})); setGroupPickerOpen(false); },
    }),
    selected.length<2
      ?div({style:{padding:30,textAlign:'center',color:'var(--text3)',fontSize:'13px'}},'Select at least 2 stores to compare')
      :div(null,
          tab==='scorecard'&&div({style:{overflowX:'auto'}},
            tbl({style:{borderCollapse:'collapse',width:'100%',fontSize:'11px'}},
              h('thead',null,h('tr',null,
                h('th',{style:{padding:'8px 12px',background:'var(--surf3)',textAlign:'left',fontSize:'9px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text2)'}},'Metric'),
                selStores.map((s,i)=>h('th',{key:s.loc,style:{padding:'8px 10px',background:'var(--surf3)',borderLeft:'.5px solid var(--bdr)'}},
                  div({style:{fontWeight:700,color:COLS[i],fontSize:'11px'}},s.name),
                  div({style:{fontSize:'9px',color:'var(--text3)'}},'#'+s.loc)
                )),
                BASELINE_COLS.map(b=>h('th',{key:b.key,style:{padding:'8px 10px',background:'var(--surf2)',borderLeft:'.5px solid var(--bdr)'}},
                  div({style:{fontWeight:700,color:'var(--text3)',fontSize:'10px'}},b.label)
                ))
              )),
              h('tbody',null,METRICS.map((m,mi)=>{
                const vals=selStores.map(s=>m.fn(s));const best=getBest(m,vals);
                return h('tr',{key:mi,style:{borderBottom:'.5px solid var(--bdr)'}},
                  h('td',{style:{padding:'6px 12px',fontSize:'11px',color:'var(--text2)'}},m.label),
                  vals.map((v,i)=>{const isBest=best!==null&&v===best&&v>0;
                    return h('td',{key:i,style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:isBest?700:400,color:isBest?COLS[i]:'var(--text)',borderLeft:'.5px solid var(--bdr)'}},
                      v>0?m.fmt(v):'—',isBest&&h('span',{style:{fontSize:'8px',marginLeft:3}},'★'));
                  }),
                  BASELINE_COLS.map(b=>{const v=avgOf(m,b.list);
                    return h('td',{key:b.key,style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontStyle:'italic',borderLeft:'.5px solid var(--bdr)'}},
                      v!=null&&v>0?m.fmt(v):'—');
                  })
                );
              }))
            )
          ),
          tab==='chart'&&h(CompareRadarChart,{selStores,COLS,METRICS}),
          // (B) Trend tab -- the active metric picker + a real period control (replacing the old
          // hardcoded 42-day-ago cut) + vs-LY for the two metrics vs-ly.js actually covers
          // (sales/gc -- the others have no comparable LY leg in this app's data model, per that
          // engine's own documented scope).
          tab==='trend'&&div(null,
            div({style:{display:'flex',gap:12,flexWrap:'wrap',alignItems:'center',padding:'16px 16px 0'}},
              sel({value:trendMetric,onChange:e=>setTrendMetric(e.target.value),style:simpleSelectStyle},
                CMP_TREND_METRICS.map(m=>opt({key:m.id,value:m.id},m.l))),
              h(DateRangeControl,{presets:DATE_RANGE_PRESETS,value:range,onChange:setRange}),
            ),
            (trendMetric==='sales'||trendMetric==='gc')&&div({style:{display:'flex',gap:8,flexWrap:'wrap',padding:'10px 16px 0'}},
              selStores.map((s,i)=>{
                const mv=matchedVsLY(ds,s.loc,range,trendMetric);
                return div({key:s.loc,style:{fontSize:'10px',padding:'4px 8px',borderRadius:4,border:'.5px solid var(--bdr)',color:COLS[i]}},
                  s.name+': '+(mv&&mv.ly>0?((mv.pct>=0?'+':'')+(mv.pct*100).toFixed(1)+'% vs LY'):'no LY data'));
              })
            ),
            h(CompareLineChart,{selStores,COLS,ds,metric:trendMetric,range}),
          )
        )
  );
}

export { TabDigestRow, ShiftAnalysisTab, ModelComparisonPanel, RevenueIntelligence, RegisterAuditTab, StoreDash, StoreRecordsTab, MultiStoreComparison, RevealName, DaypartPaceCard };

