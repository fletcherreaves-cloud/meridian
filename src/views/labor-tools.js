// @ts-nocheck
import * as React from 'react';
import { SearchInput } from '../components/SearchInput.js';
import { STORE_NAMES, activeStoreCount, sName, sNameC, getKB, getKBEdits, saveKBEdits, INV_ORG_COORDS, DEFAULT_MODEL_ASSIGNMENTS, DEFAULT_TARGETS, MODEL_ASSIGNMENT_KEY, STORE_KB, supervisorGroups, VLH_DT_TYPES, VLH_IN_STORE, VLH_KITCHEN, VLH_COFFEE } from '../constants.js';
import { tolMergedTarget } from '../engine/tolerance-status.js';
import { forecastDay, getModelAssignment, saveModelOverride, _masgnInvalidate, InfoIcon } from '../engine/forecast.js';
import { addD, sodOf, dKey } from '../utils/date.js';
import { lastClosedBusinessDay } from '../engine/swing-feed.js';
import { DAYPART_SLOTS } from '../engine/labor-standard.js';
import { TH, f$, gCol } from '../utils/fmt.js';
import { parseCtrlData, parseOpsData } from '../parsers/index.js';
import { runModelAssignmentBacktest, runPeriodTotalBacktest, applyPeriodTotalWinners } from '../engine/backtest.js';
import { saveUserSetting, loadUserSetting, loadVlhStoreConfigs, supabase, withDarAutoFallback } from '../lib/supabase.js';
import { pushBlob as _pushBlob, readBlobLocal as _readBlobLocal, hydrateBlob as _hydrateBlob, normalizeDialedIn as _normalizeDialedIn } from '../lib/blob-sync.js';
import { computeInsights, normLoc } from '../engine/insights.js';
import { computeLaborGapSplit, latestCompleteWeekByStore, laborGapSplitSummary } from '../engine/labor-gap-split.js';
import { detectAropJumps, payRaiseImpact, PAY_EVENT_TYPES, AROP_WINDOW_DAYS } from '../engine/pay-events.js';
import { PayEventModal } from './pay-event-modal.js';
import { storeScheduleDisciplineSummary, editorBreakdown } from '../engine/schedule-discipline.js';
import { storeComplianceSummary, categoryBreakdown, employeeViolationSummary } from '../engine/compliance-audit.js';
import { latestPeriodEnd, storePerformanceSummary, lowAttendanceEmployees } from '../engine/employee-performance.js';

// Cloud-persist model assignments (v4.544): after any local write (backtest,
// apply-winners, manual override, reset), push the whole blob to Supabase as a
// per-user setting so it follows the user across devices. Fire-and-forget; the
// device-local localStorage cache remains the fast read path (hydrated from cloud
// on startup in App.js).
function _pushModelAssignments() {
  try { saveUserSetting('model_assignments', JSON.parse(localStorage.getItem(MODEL_ASSIGNMENT_KEY) || '{}')); } catch {}
}

// ── Backtest RESULT persistence (v4.835) ────────────────────────────────────
// v4.544 cloud-persisted the model ASSIGNMENTS (the winners + manual overrides)
// but not the two backtest RESULT artifacts, which stayed in React state only and
// died on panel close / reload / device switch:
//   • the daily backtest run summary (run date + which assignments changed)
//   • the Period-Total Scoreboard matrix — a 30–90s, 27-store × 5-model × 6-fold
//     compute that had to be re-run from scratch every single time it was opened
// Both now round-trip through user_settings (same per-user table + RLS as
// model_assignments — no new table, no SQL for the owner to run). localStorage is
// the instant read path; the cloud copy wins when it's newer, so a run on the Mac
// shows up on the iPad. `savedAt` is the merge key.
const BT_SUMMARY_KEY = 'mf_bt_summary';
const PT_SCORE_KEY   = 'mf_period_scoreboard';

// _pushBlob/_readBlobLocal/_hydrateBlob/_normalizeDialedIn moved to lib/blob-sync.js
// (issue #118) so App.js/session.js/analytics.js can use them without statically
// importing this whole (large, otherwise lazy-loaded) panel module — that mistake
// cost ~25KB gzip on the main entry chunk the first time it was tried. Imported above.
import { matchedVsLY, autoFirstTotal } from '../engine/vs-ly.js';
import { metricAvg, metricRate, metricSeries, metricSumRatio, ensureLazyFill, isLazyFillPending, isLazyFillError, ensureLazyFillWide, isLazyFillWidePending, isLazyFillWideError, isLazyFillWideLoaded } from '../engine/metric-source.js';
import { streamByKey, severityColor } from '../engine/stream-freshness.js';
import { fobSnapshotByStore } from '../engine/eom-inventory.js';
import { resolveLaborTarget } from '../engine/labor-basis.js';
import { ExportDropdown } from './store-dash.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { LocationSelector, useCustomLocationGroups } from '../components/PanelControls.js';
import { canSeePipelineDetail } from '../engine/permissions.js';

// #164 triage finding 2: a district/operator/patch labor-% TARGET must be sales-weighted the
// same way its corresponding ACTUAL is (both call sites below weight their actual laborPct by
// sales) — an unweighted per-store mean produces a different number than the true blended rate
// ($700k@20% + $300k@25% is a real 21.5%, not the unweighted 22.5% a straight mean gives), so
// comparing a sales-weighted actual against an unweighted-mean target is apples-to-oranges.
// One shared, exported, pure function so both call sites (OperatorSummaryPanel's per-group
// distTgt, LaborAnalyticsPanel's district-wide distTgt) can't drift into two different answers.
export function weightedLaborTarget(items, weightField) {
  let tS = 0, tV = 0;
  for (const it of (items || [])) {
    const v = resolveLaborTarget(it.tgt);
    const w = it[weightField];
    if (v != null && v > 0 && w > 0) { tS += w; tV += v * w; }
  }
  return tS > 0 ? tV / tS : 0;
}

// Issue #175: same shape as weightedLaborTarget above, generalized to any plain numeric
// it.tgt[tgtField] (tTpph/tOepe aren't labor%, so resolveLaborTarget doesn't apply) weighted
// by it[weightField]. Callers must weight the target by the SAME basis the corresponding
// ACTUAL was rolled up by (hours for TPPH, DT transactions for OEPE — see metricSumRatio's
// derive.inputs for each) so actual and target stay comparable apples-to-apples.
export function weightedTarget(items, tgtField, weightField) {
  let tS = 0, tV = 0;
  for (const it of (items || [])) {
    const v = it.tgt && it.tgt[tgtField];
    const w = it[weightField];
    if (v != null && v > 0 && w > 0) { tS += w; tV += v * w; }
  }
  return tS > 0 ? tV / tS : 0;
}

const h=React.createElement;
const div=(p,...c)=>h('div',p,...c);
const span=(p,...c)=>h('span',p,...c);
const btn=(p,...c)=>h('button',p,...c);
const tr=(p,...c)=>h('tr',p,...c);
const td=(p,...c)=>h('td',p,...c);
const th=(p,...c)=>h('th',p,...c);
const thead=(p,...c)=>h('thead',p,...c);
const tbody=(p,...c)=>h('tbody',p,...c);
const sel=(p,...c)=>h('select',p,...c);
const opt=(p,...c)=>h('option',p,...c);

function DARDaypartPanel({stores, ds, settings, onClose}) {
  const {useState:uSt, useMemo:uM} = React;
  // View As Role scoping (owner-directed audit, 2026-11-11) -- LOCS used to enumerate every
  // store in the system (Object.keys(STORE_NAMES)) regardless of the `stores` prop this panel
  // receives, so its store picker (and default selLoc) could reach any store in the company
  // even while an admin/owner was simulating a lower role's narrower scope. Derive LOCS from
  // the `stores` prop instead -- identical to the full company list for a real, unscoped login.
  const LOCS = (stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc).sort((a,b)=>(STORE_NAMES[a]||a).localeCompare(STORE_NAMES[b]||b));
  const [selLoc, setSelLoc] = uSt(LOCS[0]);
  const [view,   setView]   = uSt('heatmap'); // 'heatmap' | 'daypart' | 'capacity'

  const hasDAR = ds.darRows && ds.darRows.length > 0;

  const data = uM(()=>{
    if(!hasDAR) return null;
    const rows = (ds.darRows||[]).filter(r=>String(r.loc)===selLoc);
    if(!rows.length) return null;

    // Parse hour from "12:00 PM" format → 0-23
    const parseHour = h=>{
      if(!h) return null;
      const m=String(h).match(/(\d+):(\d+)\s*(AM|PM)?/i);
      if(!m) return null;
      let hr=parseInt(m[1]);
      const mn=parseInt(m[2]);
      const ampm=(m[3]||'').toUpperCase();
      if(ampm==='PM'&&hr<12) hr+=12;
      if(ampm==='AM'&&hr===12) hr=0;
      return hr;
    };

    // Group by hour
    const byHour={};
    rows.forEach(r=>{
      const hr=parseHour(r.hour);
      if(hr==null||hr<5) return; // skip overnight
      if(!byHour[hr]) byHour[hr]={oepe:[],gc:[],sales:[],n:0};
      if(r.oepe>0) byHour[hr].oepe.push(r.oepe);
      if(r.gc>0)   byHour[hr].gc.push(r.gc);
      if(r.sales>0)byHour[hr].sales.push(r.sales);
      byHour[hr].n++;
    });

    const hourData = Object.keys(byHour).map(h=>({
      hour: parseInt(h),
      label: parseInt(h)>12?`${parseInt(h)-12}pm`:parseInt(h)===12?'12pm':parseInt(h)===0?'12am':`${h}am`,
      oepe:  byHour[h].oepe.length?byHour[h].oepe.reduce((a,b)=>a+b)/byHour[h].oepe.length:null,
      gc:    byHour[h].gc.length?byHour[h].gc.reduce((a,b)=>a+b)/byHour[h].gc.length:null,
      sales: byHour[h].sales.length?byHour[h].sales.reduce((a,b)=>a+b)/byHour[h].sales.length:null,
      n:     byHour[h].n,
    })).sort((a,b)=>a.hour-b.hour);

    // Daypart definitions
    const dayparts=[
      {id:'am',   l:'AM Peak',   range:[6,9],   icon:'🌅'},
      {id:'lunch',l:'Lunch',     range:[11,13],  icon:'☀️'},
      {id:'pm',   l:'PM Peak',   range:[17,19],  icon:'🌇'},
      {id:'eve',  l:'Evening',   range:[19,22],  icon:'🌙'},
    ];

    const dpData=dayparts.map(dp=>{
      const hrs=hourData.filter(h=>h.hour>=dp.range[0]&&h.hour<=dp.range[1]);
      const avgOepe=hrs.filter(h=>h.oepe).reduce((a,h)=>a+h.oepe,0)/Math.max(hrs.filter(h=>h.oepe).length,1);
      const avgGC=hrs.filter(h=>h.gc).reduce((a,h)=>a+h.gc,0)/Math.max(hrs.filter(h=>h.gc).length,1);
      const avgSales=hrs.filter(h=>h.sales).reduce((a,h)=>a+h.sales,0)/Math.max(hrs.filter(h=>h.sales).length,1);
      return{...dp,avgOepe:avgOepe||null,avgGC:avgGC||null,avgSales:avgSales||null};
    });

    // Find capacity constraint: hour where OEPE peaks relative to GC
    const peakGCHour=hourData.reduce((a,b)=>(b.gc||0)>(a.gc||0)?b:a,hourData[0]);
    const peakOepeHour=hourData.reduce((a,b)=>(b.oepe||0)>(a.oepe||0)?b:a,hourData[0]);

    return{hourData,dpData,peakGCHour,peakOepeHour,
      maxOepe:Math.max(...hourData.map(h=>h.oepe||0)),
      maxGC:Math.max(...hourData.map(h=>h.gc||0)),
      maxSales:Math.max(...hourData.map(h=>h.sales||0)),
    };
  },[ds.darRows,selLoc]);

  const oepeCol=v=>!v?'var(--text3)':v<120?'#10b981':v<150?'#f59e0b':v<180?'#f97316':'#ef4444';

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:456,
    display:'flex',flexDirection:'column',paddingTop:20}},
    div({style:{flex:'0 0 20px',cursor:'pointer'},onClick:onClose}),
    div({style:{flex:1,background:'var(--surf)',maxWidth:1100,margin:'0 auto',width:'calc(100%-32px)',
      borderRadius:'var(--rl) var(--rl) 0 0',display:'flex',flexDirection:'column',overflow:'hidden',
      boxShadow:'0 -8px 40px rgba(0,0,0,.4)',width:'calc(100% - 32px)'}},
      div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}},
        span({style:{fontSize:'18px'}},'⏱'),
        div({style:{flex:1}},
          div({style:{fontSize:'13px',fontWeight:800,color:'var(--text)',display:'flex',alignItems:'center'}},'DAR Daypart Analytics',h(InfoIcon,{articleKey:'dar_daypart_guide'})),
          div({style:{fontSize:'9px',color:'var(--text3)'}},'Hourly OEPE, GC, and Sales from Daily Activity Reports — peak identification, capacity analysis')
        ),
        // 2026-11-02 — standardized onto the shared LocationSelector (mode:'store' -- this
        // panel's own DAR row-filter only ever targets one real store at a time).
        h(LocationSelector, {
          stores: LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
          mode: 'store', variant: 'dropdown',
          value: selLoc ? { level: 'store', id: selLoc } : { level: 'all', id: null },
          onChange: v => setSelLoc(v.level === 'store' ? v.id : ''),
        }),
        ...['heatmap','daypart','capacity'].map(v=>
          btn({key:v,className:'btn btn-sm',
            style:{fontSize:'8.5px',background:view===v?'var(--adim)':'transparent',
              color:view===v?'var(--amber)':'var(--text3)'},
            onClick:()=>setView(v)},
            v==='heatmap'?'Hour View':v==='daypart'?'Dayparts':'Capacity')
        ),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),
      !hasDAR?div({style:{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
        flexDirection:'column',gap:10,color:'var(--text3)',padding:40}},
        div({style:{fontSize:36}},'⏱'),
        div({style:{fontSize:'13px',fontWeight:700,color:'var(--text)'}},'No DAR Data Loaded'),
        div({style:{fontSize:'10px',textAlign:'center',maxWidth:400,lineHeight:1.7}},'Load Daily Activity Report files (Daily_Activity_Report_YYYYMMDD.xlsx) to see hourly performance data. Multiple DARs can be loaded for trend analysis.')
      ):
      !data?div({style:{flex:1,color:'var(--text3)',textAlign:'center',padding:40,fontSize:'11px'}},'No DAR data for this store yet.'):
      div({style:{flex:1,overflowY:'auto',padding:'12px 16px'}},
        // Summary cards
        div({style:{display:'flex',gap:8,marginBottom:12,flexWrap:'wrap'}},
          ...[
            {l:'Peak GC Hour',     v:data.peakGCHour?.label||'—', sub:'Highest guest volume'},
            {l:'Peak OEPE Hour',   v:data.peakOepeHour?.label||'—',sub:'Slowest service',warn:true},
            {l:'Max Hourly GC',    v:data.maxGC?Math.round(data.maxGC):'—',sub:'Guests in peak hour'},
            {l:'Peak OEPE',        v:data.maxOepe?Math.round(data.maxOepe)+'s':'—',sub:'Worst hour avg'},
            {l:'DAR Days Loaded',  v:(ds.darRows||[]).filter(r=>String(r.loc)===selLoc).length,sub:'Total hourly rows'},
          ].map((k,i)=>div({key:i,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',
            borderRadius:'var(--r)',padding:'8px 12px',flex:'1 1 100px',minWidth:90}},
            div({style:{fontSize:'7.5px',textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)'}},(k.l)),
            div({style:{fontSize:'14px',fontWeight:800,fontFamily:'var(--mono)',
              color:k.warn?oepeCol(parseFloat(k.v)):' var(--amber)'}},(k.v)),
            div({style:{fontSize:'7.5px',color:'var(--text3)'}},(k.sub))
          ))
        ),
        // Hourly bar chart (OEPE)
        view==='heatmap'&&div(null,
          div({style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',marginBottom:6}},'Hourly OEPE by Hour of Day'),
          div({style:{display:'flex',gap:4,alignItems:'flex-end',height:120,overflowX:'auto'}},
            data.hourData.map((h,i)=>{
              const pct=data.maxOepe>0?(h.oepe||0)/data.maxOepe*100:0;
              return div({key:i,style:{display:'flex',flexDirection:'column',alignItems:'center',gap:2,flex:'0 0 36px'}},
                h.oepe&&span({style:{fontSize:'7px',color:oepeCol(h.oepe),fontFamily:'var(--mono)'}},Math.round(h.oepe)+'s'),
                div({style:{width:24,height:Math.max(4,pct)+'%',background:oepeCol(h.oepe||0),
                  borderRadius:'3px 3px 0 0',transition:'height .3s'}}),
                span({style:{fontSize:'7.5px',color:'var(--text3)',marginTop:2}},(h.label))
              );
            })
          ),
          div({style:{marginTop:16,fontSize:'9px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',marginBottom:6}},'Hourly Guest Count'),
          div({style:{display:'flex',gap:4,alignItems:'flex-end',height:80,overflowX:'auto'}},
            data.hourData.map((h,i)=>{
              const pct=data.maxGC>0?(h.gc||0)/data.maxGC*100:0;
              return div({key:i,style:{display:'flex',flexDirection:'column',alignItems:'center',gap:2,flex:'0 0 36px'}},
                h.gc&&span({style:{fontSize:'7px',color:'#34d399',fontFamily:'var(--mono)'}},Math.round(h.gc)),
                div({style:{width:24,height:Math.max(2,pct)+'%',background:'#34d399',
                  borderRadius:'3px 3px 0 0',opacity:.7}}),
                span({style:{fontSize:'7.5px',color:'var(--text3)'}},(h.label))
              );
            })
          )
        ),
        // Daypart view
        view==='daypart'&&div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}},
          data.dpData.map(dp=>div({key:dp.id,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',
            borderRadius:'var(--r)',padding:'14px 16px'}},
            div({style:{fontSize:'20px',marginBottom:6}},(dp.icon)),
            div({style:{fontSize:'12px',fontWeight:800,color:'var(--text)',marginBottom:8}},(dp.l)),
            ...[
              {l:'Avg OEPE',v:dp.avgOepe?Math.round(dp.avgOepe)+'s':'—',c:oepeCol(dp.avgOepe)},
              {l:'Avg GC/hr',v:dp.avgGC?Math.round(dp.avgGC):'—',c:'#34d399'},
              {l:'Avg Sales/hr',v:dp.avgSales?'$'+Math.round(dp.avgSales):'—',c:'var(--amber)'},
            ].map((k,i)=>div({key:i,style:{display:'flex',justifyContent:'space-between',
              padding:'4px 0',borderBottom:'.5px solid var(--bdr)',fontSize:'9px'}},
              span({style:{color:'var(--text3)'}},(k.l)),
              span({style:{fontFamily:'var(--mono)',fontWeight:700,color:k.c}},(k.v))
            ))
          ))
        ),
        // Capacity view
        view==='capacity'&&div(null,
          div({style:{marginBottom:12,padding:'10px 14px',background:'rgba(245,158,11,.07)',
            borderRadius:'var(--r)',border:'.5px solid rgba(245,158,11,.2)',fontSize:'9px',color:'var(--amber)',lineHeight:1.7}},
            span({style:{fontWeight:700}},'Capacity Analysis — '),
            `For ${sName(selLoc)}: `,
            data.peakGCHour&&`Peak GC hour is ${data.peakGCHour.label} (avg ${Math.round(data.peakGCHour.gc||0)} guests). `,
            data.peakOepeHour&&`Highest OEPE is ${data.peakOepeHour.label} (avg ${Math.round(data.peakOepeHour.oepe||0)}s). `,
            data.peakGCHour&&data.peakOepeHour&&data.peakGCHour.hour===data.peakOepeHour.hour
              ?'⚠ Peak GC and worst OEPE occur in the same hour — capacity constraint confirmed.'
              :'Peak OEPE and peak GC occur at different hours — demand pattern may not be capacity-limited.'
          ),
          h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9px'}},
            h('thead',null,h('tr',null,
              ...['Hour','OEPE','Guest Count','Sales/hr','Throughput','Notes']
               .map((l,i)=>h('th',{key:i,style:{padding:'5px 8px',fontSize:'8px',fontWeight:700,
                 textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',
                 borderBottom:'.5px solid var(--bdr)',textAlign:i>0?'right':'left'}},(l)))
            )),
            h('tbody',null,...data.hourData.map((hr,i)=>{
              const throughput=hr.oepe?Math.round(3600/(hr.oepe+35)):null;
              const isPeakGC=data.peakGCHour&&hr.hour===data.peakGCHour.hour;
              const isPeakOepe=data.peakOepeHour&&hr.hour===data.peakOepeHour.hour;
              return h('tr',{key:i,style:{
                background:isPeakGC?'rgba(52,211,153,.08)':isPeakOepe?'rgba(239,68,68,.06)':
                  i%2?'var(--surf2)':'transparent',
                borderBottom:'.5px solid var(--bdr)'}},
                td({style:{padding:'5px 8px',fontWeight:600,color:'var(--text2)'}},hr.label),
                td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',
                  color:oepeCol(hr.oepe||0),fontWeight:700}},hr.oepe?Math.round(hr.oepe)+'s':'—'),
                td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',
                  color:'#34d399'}},hr.gc?Math.round(hr.gc):'—'),
                td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',
                  color:'var(--amber)'}},hr.sales?'$'+Math.round(hr.sales):'—'),
                td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',
                  color:'var(--text3)'}},throughput?throughput+'/hr':'—'),
                td({style:{padding:'5px 8px',textAlign:'right',fontSize:'8px',color:'var(--text3)'}},
                  isPeakGC?'🏆 Peak GC':isPeakOepe?'⚠ Slowest':'')
              );
            }))
          )
        )
      )
    )
  );
}

// PRODUCT MIX DASHBOARD  (v186)
// Family group sales breakdown, discount exposure, mix shift analysis.
function ProductMixPanel({stores, ds, settings, onClose}) {
  const {useState:uSt, useMemo:uM, useEffect:uE} = React;
  const [sortBy,  setSortBy]  = uSt('units');

  // ── Cloud (dispatch #114) ────────────────────────────────────────────────
  // ds.pmixRows is the real, auto-pulled stream: scripts/qsrsoft-pmix-pull.mjs
  // (scheduled Action) -> qsr_product_mix -> loadPmixRows() -> App.js's
  // configureLazyFill. It's per-store, per-date, per-item -- unlike ds.pmixData
  // below (manual upload: per-file, lifetime-cumulative, no store/date grain).
  // Auto/emailed-first standing rule (CLAUDE.md): cloud is primary whenever it
  // has data; manual is last-resort fill, kept as a separate tab (additive).
  // pmixRows is LAZY_FILL_SOURCES-only (metric-source.js), never eager at
  // startup, and reached ONLY via an explicit ensureLazyFill('pmixRows') call
  // -- same "load on open" contract as auditRows/wasteRows (analytics.js).
  // This panel is the on-demand trigger; without it ds.pmixRows never
  // populates no matter how much qsr_product_mix has in Supabase, and the
  // panel reads its own permanently-empty state as "the auto-pull hasn't
  // landed rows yet," which is false. Confirmed 2026-08-26: qsr_product_mix
  // had 2.5M rows, fresh through the prior day, while this panel showed
  // "No Cloud Product Mix Data" -- labor-tools.js never imported
  // ensureLazyFill at all.
  const [pmixPending, setPmixPending] = uSt(true);
  const [pmixFailed,  setPmixFailed]  = uSt(false);
  uE(() => {
    const stillPending = ensureLazyFill('pmixRows');
    setPmixPending(stillPending);
    if (!stillPending) { setPmixFailed(isLazyFillError('pmixRows')); return; }
    const id = setInterval(() => {
      if (!isLazyFillPending('pmixRows')) {
        setPmixPending(false); setPmixFailed(isLazyFillError('pmixRows')); clearInterval(id);
      }
    }, 300);
    return () => clearInterval(id);
  }, []);
  const hasCloudPMix  = !!(ds.pmixRows && ds.pmixRows.length);
  // Batch 4 / Wren, 2026-12-13 (owner: "need to work on reliable data stream") — the auto-pull
  // IS genuinely paused (QSRSoft Operator Security Notice compliance, same as every other
  // credential-login pull), but until now nothing in this panel said so: the subtitle claimed
  // "Auto-pulled" unconditionally and the only staleness signal was a small date range buried in
  // the toolbar. 'pmix' is now a real STREAMS entry (stream-freshness.js) specifically so this
  // can read the same paused/last-updated verdict Stream Health and Data Manager now show.
  const pmixStream = streamByKey(ds, 'pmix');
  const pmixPaused = pmixStream?.severity === 'paused';
  const hasManualPMix = !!(ds.pmixData && Object.keys(ds.pmixData).length);
  // hasCloudPMix is always false at this initializer's mount-time evaluation
  // (pmixRows is lazy-loaded, see above) -- so in practice this has always
  // defaulted to 'manual' on first open. Deliberately left as-is (dispatch-
  // 114-product-mix-cloud.test.js encodes it): a store with real manual data
  // already uploaded shouldn't be hidden behind a loading/empty Cloud tab.
  // The actual bug this fix addresses is that Cloud never worked even when
  // the user clicked it themselves -- ensureLazyFill above is that fix; once
  // it resolves, clicking (or already being on) the Cloud tab shows real data.
  const [dataSrc, setDataSrc] = uSt(hasCloudPMix ? 'cloud' : 'manual');

  const pmixDate = r => r.date instanceof Date ? r.date : new Date(r.date);

  const cloudLocs = uM(()=>{
    const s = new Set();
    (ds.pmixRows||[]).forEach(r=>{ if(r.loc!=null) s.add(String(r.loc)); });
    // View As Role scoping (owner-directed audit, 2026-11-11) -- this scanned ds.pmixRows (the
    // cloud-wide stream) directly for distinct locs, completely ignoring the `stores` prop this
    // panel receives, so a simulated lower role could still pick and view any store that has
    // ever had product-mix data. Intersect with `stores` -- a no-op for a real, unscoped login.
    const allowed = new Set((stores||[]).map(st=>String(st.loc)));
    const scoped = allowed.size ? [...s].filter(l=>allowed.has(l)) : [...s];
    return scoped.sort((a,b)=>sNameC(a).localeCompare(sNameC(b)));
  },[ds.pmixRows,stores]);
  const [cloudLocSel, setCloudLocSel] = uSt('');
  const cloudLoc = cloudLocSel && cloudLocs.includes(cloudLocSel) ? cloudLocSel : cloudLocs[0];
  const [cloudRange, setCloudRange] = uSt('30'); // '7'|'30'|'90'|'180'|'all'

  // ── Wide range (dispatch #170) ────────────────────────────────────────────
  // ds.pmixRows now defaults to a BOUNDED 40-day fetch (loadPmixRows's own default,
  // src/lib/supabase.js) -- enough for the 7D/30D quick views below with margin, but not
  // for 90D/180D/All. Those three opt into the separate WIDE lazy-fill tier
  // (ensureLazyFillWide, metric-source.js), which re-fetches the SAME ds.pmixRows field
  // with a much wider window. Gated on cloudRange itself (not on mount) so the default
  // 30D view never pays the wide-fetch cost, and re-checked isLazyFillWideLoaded first so
  // switching between 90/180/all after the wide fetch has landed doesn't re-request it.
  // Never render cloudFiltered under a WIDE_RANGES selection before this resolves --
  // ds.pmixRows may still only hold the bounded 40 days, which would silently show a
  // "90D"/"180D"/"All Time" label over data that isn't actually that range (the exact
  // "range options must not lie" trap the dispatch calls out).
  const WIDE_RANGES = ['90', '180', 'all'];
  const [wideState, setWideState] = uSt(isLazyFillWideLoaded('pmixRows') ? 'loaded' : 'idle');
  uE(() => {
    if (!WIDE_RANGES.includes(cloudRange)) return;
    if (isLazyFillWideLoaded('pmixRows')) { setWideState('loaded'); return; }
    const stillPending = ensureLazyFillWide('pmixRows');
    if (!stillPending) { setWideState(isLazyFillWideError('pmixRows') ? 'error' : 'loaded'); return; }
    setWideState('pending');
    const id = setInterval(() => {
      if (!isLazyFillWidePending('pmixRows')) {
        setWideState(isLazyFillWideError('pmixRows') ? 'error' : 'loaded');
        clearInterval(id);
      }
    }, 300);
    return () => clearInterval(id);
  }, [cloudRange]);
  const wideNeededAndNotReady = WIDE_RANGES.includes(cloudRange) && wideState !== 'loaded';

  const cloudMaxDate = uM(()=>{
    let max=null;
    (ds.pmixRows||[]).forEach(r=>{ const d=pmixDate(r); if(!isNaN(d)&&(!max||d>max)) max=d; });
    return max;
  },[ds.pmixRows]);

  const cloudFiltered = uM(()=>{
    if(!cloudLoc) return [];
    let rows = (ds.pmixRows||[]).filter(r=>String(r.loc)===cloudLoc);
    if(cloudRange!=='all' && cloudMaxDate){
      const cutoff = new Date(cloudMaxDate); cutoff.setDate(cutoff.getDate()-parseInt(cloudRange,10));
      rows = rows.filter(r=>pmixDate(r) >= cutoff);
    }
    return rows;
  },[ds.pmixRows,cloudLoc,cloudRange,cloudMaxDate]);

  const cloudDateExtent = uM(()=>{
    if(!cloudFiltered.length) return null;
    let min=null,max=null;
    cloudFiltered.forEach(r=>{ const d=pmixDate(r); if(!min||d<min) min=d; if(!max||d>max) max=d; });
    return {min,max};
  },[cloudFiltered]);

  const cloudData = uM(()=>{
    if(!cloudFiltered.length) return null;
    const combined = {};
    cloudFiltered.forEach(r=>{
      const fam = r.familyGroup || 'Other';
      if(!combined[fam]) combined[fam]={family:fam,units:0,disc:0,sales:0};
      const units = r.soldQty||0;
      combined[fam].units += units;
      combined[fam].disc  += r.discQty||0;
      combined[fam].sales += (r.price||0)*units;
    });
    const families = Object.values(combined);
    const totalUnits = families.reduce((a,f)=>a+f.units,0);
    const totalDisc  = families.reduce((a,f)=>a+f.disc,0);
    return families.map(f=>({
      ...f,
      unitPct:  totalUnits>0?f.units/totalUnits:0,
      discRate: f.units>0?f.disc/f.units:0,
      discPct:  totalDisc>0?f.disc/totalDisc:0,
    })).sort((a,b)=>b.units-a.units);
  },[cloudFiltered]);

  // Item-level breakdown -- only the cloud stream carries this grain; the
  // manual-upload file collapses straight to family-group totals.
  const cloudTopItems = uM(()=>{
    if(!cloudFiltered.length) return [];
    const byItem = {};
    cloudFiltered.forEach(r=>{
      if(r.item==null) return;
      const key = r.item;
      if(!byItem[key]) byItem[key]={item:key,desc:r.desc||'',family:r.familyGroup||'Other',units:0,sales:0,disc:0};
      byItem[key].units += r.soldQty||0;
      byItem[key].sales += (r.price||0)*(r.soldQty||0);
      byItem[key].disc  += r.discQty||0;
    });
    return Object.values(byItem).sort((a,b)=>b.units-a.units).slice(0,15);
  },[cloudFiltered]);

  // ── Manual upload (ds.pmixData -- per-file, lifetime-cumulative rollup) ──
  // #302 — a file that failed column validation (missing Family Group / Disc Qty /
  // Offer Discount $) carries an explicit .error instead of silently defaulting; surface
  // it rather than letting it render as an empty/zero panel.
  const pmixErrors = uM(()=>Object.entries(ds.pmixData||{})
    .filter(([,pmx])=>pmx&&pmx.error).map(([name,pmx])=>({name,error:pmx.error})),[ds.pmixData]);

  const manualData = uM(()=>{
    if(!hasManualPMix) return null;
    // Aggregate across all loaded PMix files
    const combined = {};
    Object.values(ds.pmixData).forEach(pmx=>{
      Object.entries(pmx.byFamily||{}).forEach(([fam,stats])=>{
        if(!combined[fam]) combined[fam]={family:fam,units:0,disc:0,items:0};
        combined[fam].units += stats.units||0;
        combined[fam].disc  += stats.disc||0;
        combined[fam].items += stats.items||0;
      });
    });
    const families = Object.values(combined);
    const totalUnits = families.reduce((a,f)=>a+f.units,0);
    const totalDisc  = families.reduce((a,f)=>a+f.disc,0);
    return families.map(f=>({
      ...f,
      unitPct:  totalUnits>0?f.units/totalUnits:0,
      discRate: f.units>0?f.disc/f.units:0,
      discPct:  totalDisc>0?f.disc/totalDisc:0,
    })).sort((a,b)=>b.units-a.units);
  },[ds.pmixData]);

  const data = dataSrc==='cloud' ? cloudData : manualData;
  const activeHasData = dataSrc==='cloud' ? cloudFiltered.length>0 : hasManualPMix;

  const sorted = data ? [...data].sort((a,b)=>{
    if(sortBy==='units') return b.units-a.units;
    if(sortBy==='disc')  return b.discRate-a.discRate;
    if(sortBy==='pct')   return b.unitPct-a.unitPct;
    return 0;
  }) : [];

  const COLORS=['var(--warn)','#34d399','#60a5fa','#a78bfa','var(--crit)','#fb923c','#4ade80','#38bdf8'];
  const maxUnits = data?Math.max(...data.map(f=>f.units)):1;
  const fmtD = d => d ? d.toISOString().slice(0,10) : '—';

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:457,
    display:'flex',flexDirection:'column',paddingTop:20}},
    div({style:{flex:'0 0 20px',cursor:'pointer'},onClick:onClose}),
    div({style:{flex:1,background:'var(--surf)',maxWidth:1000,margin:'0 auto',
      width:'calc(100% - 32px)',borderRadius:'var(--rl) var(--rl) 0 0',
      display:'flex',flexDirection:'column',overflow:'hidden',boxShadow:'0 -8px 40px rgba(0,0,0,.4)'}},
      div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}},
        span({style:{fontSize:'18px'}},'🍔'),
        div({style:{flex:1}},
          div({style:{fontSize:'13px',fontWeight:800,color:'var(--text)',display:'flex',alignItems:'center'}},'Product Mix Dashboard',h(InfoIcon,{articleKey:'product_mix_dashboard_guide'})),
          div({style:{fontSize:'9px',color:'var(--text3)'}},
            dataSrc==='cloud'
              ? (pmixPaused
                ? 'Per-store per-date product mix (qsr_product_mix) — family mix, discount exposure, top items. Auto-pull PAUSED, not broken.'
                : 'Auto-pulled, per-store per-date product mix (qsr_product_mix) — family mix, discount exposure, top items')
              : 'Family group unit sales, discount exposure, mix contribution — from loaded Product Mix files'),
          dataSrc==='cloud'&&pmixPaused&&div({style:{fontSize:'8px',fontWeight:700,color:severityColor('paused'),marginTop:2,display:'flex',alignItems:'center',gap:4},
            title:pmixStream.pausedReason},
            span({style:{display:'inline-block',width:6,height:6,borderRadius:'50%',background:severityColor('paused'),flexShrink:0}}),
            '⏸ Auto-pull schedule-paused (QSRSoft compliance) — last real data '+(pmixStream.latestDate?fmtD(pmixStream.latestDate):'unknown')+'. Not a broken stream.')
        ),
        span({style:{fontSize:'8px',color:'var(--text3)'}},'Source:'),
        ...['cloud','manual'].map(s=>btn({key:s,className:'btn btn-sm',
          style:{fontSize:'8.5px',background:dataSrc===s?'var(--adim)':'transparent',
            color:dataSrc===s?'var(--amber)':'var(--text3)'},onClick:()=>setDataSrc(s)},
          s==='cloud'?('☁ Cloud'+(pmixPending?' (loading…)':hasCloudPMix?'':' (none)')):('📁 Manual'+(hasManualPMix?'':' (none)')))),
        span({style:{fontSize:'8px',color:'var(--text3)'}},'Sort:'),
        ...['units','disc','pct'].map(s=>btn({key:s,className:'btn btn-sm',
          style:{fontSize:'8.5px',background:sortBy===s?'var(--adim)':'transparent',
            color:sortBy===s?'var(--amber)':'var(--text3)'},onClick:()=>setSortBy(s)},
          s==='units'?'Units':s==='disc'?'Disc Rate':'Mix %')),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),
      dataSrc==='cloud'&&hasCloudPMix&&div({style:{padding:'6px 16px',borderBottom:'.5px solid var(--bdr)',
        flexShrink:0,background:'var(--surf2)',display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}},
        span({style:{fontSize:'8px',color:'var(--text3)'}},'Store:'),
        h('select',{value:cloudLoc||'',onChange:e=>setCloudLocSel(e.target.value),
          style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'9px',padding:'3px 6px'}},
          cloudLocs.map(l=>h('option',{key:l,value:l},sName(l)))
        ),
        span({style:{fontSize:'8px',color:'var(--text3)',marginLeft:8}},'Range:'),
        ...['7','30','90','180','all'].map(r=>btn({key:r,className:'btn btn-sm',
          style:{fontSize:'8.5px',background:cloudRange===r?'var(--adim)':'transparent',
            color:cloudRange===r?'var(--amber)':'var(--text3)'},onClick:()=>setCloudRange(r)},
          r==='all'?'All':r+'D')),
        cloudDateExtent&&span({style:{fontSize:'8px',color:'var(--text3)',marginLeft:'auto'}},
          fmtD(cloudDateExtent.min)+' → '+fmtD(cloudDateExtent.max))
      ),
      dataSrc==='manual'&&pmixErrors.length>0&&div({style:{padding:'8px 16px',flexShrink:0,background:'var(--adim)',
        borderBottom:'.5px solid var(--bdr)'}},
        pmixErrors.map(e=>div({key:e.name,style:{fontSize:'9.5px',color:'var(--amber)',lineHeight:1.6}},
          span({style:{fontWeight:700}},e.name+': '),e.error))
      ),
      (dataSrc==='cloud'&&pmixPending)?div({style:{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
        flexDirection:'column',gap:10,color:'var(--text3)',padding:40}},
        div({style:{fontSize:36}},'☁'),
        div({style:{fontSize:'13px',fontWeight:700,color:'var(--text)'}},'Loading Product Mix…'),
        div({style:{fontSize:'10px',textAlign:'center',maxWidth:380,lineHeight:1.7}},
          'Pulling qsr_product_mix from Supabase (loaded on open, not at startup).')
      ):
      // Dispatch #170 -- 90D/180D/All need the WIDE fetch (see wideState above). Never fall
      // through to cloudFiltered here: ds.pmixRows may still only hold the bounded 40-day
      // default, which would silently render a "180D"/"All Time" label over 40 days of real
      // data -- the exact "range option lies about what it shows" trap the dispatch calls out.
      (dataSrc==='cloud'&&wideNeededAndNotReady)?div({style:{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
        flexDirection:'column',gap:10,color:'var(--text3)',padding:40}},
        div({style:{fontSize:36}},wideState==='error'?'⚠':'☁'),
        div({style:{fontSize:'13px',fontWeight:700,color:'var(--text)'}},
          wideState==='error'?'Full-History Load Failed':'Loading Full History…'),
        div({style:{fontSize:'10px',textAlign:'center',maxWidth:380,lineHeight:1.7}},
          wideState==='error'
            ? 'The wider qsr_product_mix read failed. Try a narrower range (7D/30D), or reopen this panel to retry.'
            : (cloudRange==='all'?'All Time':cloudRange+'D')+' pulls real historical breadth from Supabase -- this can take longer than the default 30D view. Narrow the range for a faster look while this loads.')
      ):
      !activeHasData?div({style:{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
        flexDirection:'column',gap:10,color:'var(--text3)',padding:40}},
        div({style:{fontSize:36}},'🍔'),
        div({style:{fontSize:'13px',fontWeight:700,color:'var(--text)'}},
          dataSrc==='cloud'?'No Cloud Product Mix Data':'No Product Mix Data Loaded'),
        div({style:{fontSize:'10px',textAlign:'center',maxWidth:380,lineHeight:1.7}},
          dataSrc==='cloud'
            ? (pmixFailed
              ? 'The cloud read failed. Try reopening this panel, or check Data Manager for the pull\'s sync status.'
              : hasCloudPMix
                ? 'No product-mix rows for '+(cloudLoc?sName(cloudLoc):'this store')+' in the selected range. Try a wider range or another store.'
                : 'The auto-pull hasn\'t landed any qsr_product_mix rows yet. Check the Manual tab, or Data Manager for the pull\'s sync status.')
            : 'Load Product Mix files (Product_Mix_YYYYMMDD_to_YYYYMMDD_[store].xlsx) to see menu analytics.')
      ):
      div({style:{flex:1,overflowY:'auto',padding:'12px 16px'}},
        // Summary strip
        data&&div({style:{display:'flex',gap:8,marginBottom:14,flexWrap:'wrap'}},
          ...(dataSrc==='cloud'?[
            {l:'Store',v:sName(cloudLoc)},
            {l:'Family Groups',v:data.length},
            {l:'Total Units',  v:data.reduce((a,f)=>a+f.units,0).toLocaleString()},
            {l:'Disc Units',   v:data.reduce((a,f)=>a+f.disc,0).toLocaleString()},
            {l:'Overall Disc Rate',v:((data.reduce((a,f)=>a+f.disc,0)/Math.max(data.reduce((a,f)=>a+f.units,0),1))*100).toFixed(2)+'%'},
          ]:[
            {l:'Family Groups',v:data.length},
            {l:'Total Units',  v:data.reduce((a,f)=>a+f.units,0).toLocaleString()},
            {l:'Disc Units',   v:data.reduce((a,f)=>a+f.disc,0).toLocaleString()},
            {l:'Overall Disc Rate',v:((data.reduce((a,f)=>a+f.disc,0)/Math.max(data.reduce((a,f)=>a+f.units,0),1))*100).toFixed(2)+'%'},
            {l:'Files Loaded', v:Object.keys(ds.pmixData||{}).length},
          ]).map((k,i)=>div({key:i,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',
            borderRadius:'var(--r)',padding:'8px 12px',flex:'1 1 80px'}},
            div({style:{fontSize:'7.5px',textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)'}},(k.l)),
            div({style:{fontSize:'13px',fontWeight:800,fontFamily:'var(--mono)',color:'var(--amber)'}},(k.v))
          ))
        ),
        // Main bar chart
        div({style:{marginBottom:16}},
          div({style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},'Unit Sales by Family Group'),
          sorted.map((f,i)=>{
            const pct=maxUnits>0?f.units/maxUnits*100:0;
            const col=COLORS[i%COLORS.length];
            return div({key:f.family,style:{marginBottom:8}},
              div({style:{display:'flex',justifyContent:'space-between',marginBottom:2,fontSize:'9px'}},
                span({style:{fontWeight:600,color:'var(--text)'}},(f.family)),
                div({style:{display:'flex',gap:12}},
                  span({style:{fontFamily:'var(--mono)',color:col,fontWeight:700}},f.units.toLocaleString()+' units'),
                  span({style:{color:'var(--text3)'}},(f.unitPct*100).toFixed(2)+'% mix'),
                  span({style:{color:(f.discRate>.1?'var(--crit)':'var(--text3)'),fontFamily:'var(--mono)'}},
                    (f.discRate*100).toFixed(2)+'% discounted')
                )
              ),
              div({style:{height:12,background:'var(--surf3)',borderRadius:4,overflow:'hidden'}},
                div({style:{height:'100%',width:pct+'%',background:col,borderRadius:4,
                  transition:'width .4s ease'}})
              )
            );
          })
        ),
        // Discount exposure analysis
        div({style:{padding:'12px 14px',background:'rgba(244,63,94,.06)',
          borderRadius:'var(--r)',border:'.5px solid rgba(244,63,94,.2)',fontSize:'8.5px',
          color:'var(--text3)',lineHeight:1.7}},
          span({style:{fontWeight:700,color:'var(--text)'}},'Discount Exposure: '),
          sorted.filter(f=>f.discRate>.10).length>0
            ?`${sorted.filter(f=>f.discRate>.10).length} family group(s) with >10% discount rate: `
              +sorted.filter(f=>f.discRate>.10).map(f=>f.family+' ('+((f.discRate*100).toFixed(2))+'%)').join(', ')
              +'. High discount rates may indicate promo over-reliance or operational comp-out issues.'
            :'No family groups exceed 10% discount rate. Discount exposure appears controlled.'
        ),
        // Top items (cloud only -- item-level grain the manual-upload rollup doesn't carry)
        dataSrc==='cloud'&&cloudTopItems.length>0&&div({style:{marginTop:16}},
          div({style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},
            'Top Items — '+sName(cloudLoc)+' · '+(cloudRange==='all'?'All Time':cloudRange+'D')),
          h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9px'}},
            h('thead',null,h('tr',null,
              h('th',{style:{textAlign:'left',padding:'4px 6px',color:'var(--text3)',fontSize:'8px',textTransform:'uppercase',borderBottom:'.5px solid var(--bdr)'}},'Item'),
              h('th',{style:{textAlign:'left',padding:'4px 6px',color:'var(--text3)',fontSize:'8px',textTransform:'uppercase',borderBottom:'.5px solid var(--bdr)'}},'Family'),
              h('th',{style:{textAlign:'right',padding:'4px 6px',color:'var(--text3)',fontSize:'8px',textTransform:'uppercase',borderBottom:'.5px solid var(--bdr)'}},'Units'),
              h('th',{style:{textAlign:'right',padding:'4px 6px',color:'var(--text3)',fontSize:'8px',textTransform:'uppercase',borderBottom:'.5px solid var(--bdr)'}},'Sales'),
              h('th',{style:{textAlign:'right',padding:'4px 6px',color:'var(--text3)',fontSize:'8px',textTransform:'uppercase',borderBottom:'.5px solid var(--bdr)'}},'Disc Rate')
            )),
            tbody(null, cloudTopItems.map((it,i)=>tr({key:i,style:{borderBottom:'.5px solid var(--bdr)'}},
              td({style:{padding:'4px 6px',color:'var(--text)'}},it.desc||('Item '+it.item)),
              td({style:{padding:'4px 6px',color:'var(--text3)'}},it.family),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text)'}},it.units.toLocaleString()),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text)'}},f$(it.sales)),
              td({style:{padding:'4px 6px',textAlign:'right',fontFamily:'var(--mono)',
                color:(it.units>0&&(it.disc/it.units)>.1?'var(--crit)':'var(--text3)')}},
                it.units>0?((it.disc/it.units*100).toFixed(1)+'%'):'—')
            )))
          )
        )
      )
    )
  );
}

function ModelAssignmentPanel({stores, ds, settings, userEvents, onClose}) {
  const [filter,    setFilter]    = React.useState('all');
  const [search,    setSearch]    = React.useState('');
  const [tick,      setTick]      = React.useState(0);
  const [btRunning, setBtRunning] = React.useState(false);
  const [btProg,    setBtProg]    = React.useState(null);  // {storesDone,storesTotal,storeName,hz,model,status}
  const [btSummary, setBtSummary] = React.useState(null);  // result from runModelAssignmentBacktest
  const [showScore, setShowScore] = React.useState(false); // Period-Total Scoreboard overlay
  const cancelRef = React.useRef(false);
  const refresh = () => setTick(t=>t+1);

  // Restore the last run's summary (local cache, then cloud if newer) so the
  // banner + "Last backtest" header survive a reload and follow the user across
  // devices. `dismissed` is respected — a dismissed banner stays dismissed.
  React.useEffect(()=>{
    _hydrateBlob(BT_SUMMARY_KEY,'model_backtest_summary',blob=>{
      if(!blob.dismissed) setBtSummary(blob);
    });
  },[]);

  // ── Launch the backtest engine ──────────────────────────────────────────
  const runBacktest = async () => {
    if (!ds || !ds.laborRows || !ds.laborRows.length) {
      alert('Load an Operations Report first — no data to backtest.'); return;
    }
    if (!window.confirm(
      'Re-run Model Assignment Backtest for '+LOCS.length+' store'+(LOCS.length===1?'':'s')+' × 3 horizons?\n\n' +
      'This tests DOW, AE, EWMA, and DI (where calibrated) on live forecastDay data ' +
      'and writes the winners back as model assignments.\n\n' +
      'Manual overrides you\'ve set are preserved.\n' +
      'Runtime: ~30–90 seconds.'
    )) return;

    cancelRef.current = false;
    setBtRunning(true);
    setBtSummary(null);
    setBtProg({storesDone:0, storesTotal:LOCS.length, storeName:'Starting…', hz:'', model:'', status:''});

    try {
      const result = await runModelAssignmentBacktest(
        ds, settings, userEvents,
        (info) => {
          if (cancelRef.current) return;
          setBtProg({...info});
        },
        LOCS
      );
      if (!cancelRef.current) {
        // Persist the summary only — the full per-store × horizon MAPE matrix
        // (result.results) is already merged into the assignment blob by the
        // engine, so re-storing it here would just duplicate it.
        setBtSummary(_pushBlob(BT_SUMMARY_KEY,'model_backtest_summary',{
          runDate: result.runDate, changedCount: result.changedCount, changes: result.changes,
        }));
        _pushModelAssignments(); // sync backtest winners to cloud
        refresh(); // re-render table with updated assignments
      }
    } catch(e) {
      alert('Backtest error: ' + String(e));
    }
    setBtRunning(false);
    setBtProg(null);
  };

  const cancelBacktest = () => { cancelRef.current = true; setBtRunning(false); setBtProg(null); };

  // View As Role scoping (owner-directed audit, 2026-11-11) -- LOCS used to enumerate every
  // store in the system (Object.keys(STORE_NAMES)) regardless of the `stores` prop this panel
  // receives, so the per-store model-assignment table (and a "Backtest ALL stores" run) could
  // reach any store in the company even while an admin/owner was simulating a lower role's
  // narrower scope. Derive LOCS from the `stores` prop instead -- identical to the full company
  // list for a real, unscoped login.
  const LOCS = (stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc).sort((a,b)=>(STORE_NAMES[a]||a).localeCompare(STORE_NAMES[b]||b));
  const HORIZONS = [
    {id:'weekly',l:'Weekly',icon:'📅',sub:'~10-day lock'},
    {id:'monthly',l:'Monthly',icon:'🗓',sub:'15th prior'},
    {id:'yearly', l:'Yearly', icon:'📆',sub:'~Dec 1'},
  ];
  const ML = {di:'🎯 DI',ly:'📅 LY',dow:'📊 DOW',ewma:'📈 EWMA',ae:'🤖 AE',addi:'🎯 DI+',simple:'✨ Simple'};
  const mc = v=>v==null?'var(--text3)':v<6?'#10b981':v<8?'#34d399':v<10?'#f59e0b':v<14?'#f97316':'#ef4444';

  const ovr = React.useMemo(()=>{try{return JSON.parse(localStorage.getItem(MODEL_ASSIGNMENT_KEY)||'{}')}catch{return{}}},[tick]);

  // Newest backtestDate actually stamped on a live assignment. This is the honest
  // answer to "when was this last backtested?" — previously the header fell back to
  // a hardcoded "DI calibration 05/27/26" string, so after any real re-run the panel
  // kept advertising a stale 2026-05 calibration date once the summary banner was
  // dismissed or the page reloaded.
  const lastBtDate = React.useMemo(()=>{
    let best=null;
    for(const hzMap of Object.values(ovr||{}))
      for(const e of Object.values(hzMap||{}))
        if(e&&e.backtestDate&&(!best||e.backtestDate>best)) best=e.backtestDate;
    return best;
  },[ovr]);

  const distro = React.useMemo(()=>{
    const c={weekly:{di:0,ly:0,dow:0},monthly:{di:0,ly:0,dow:0},yearly:{di:0,ly:0,dow:0}};
    LOCS.forEach(l=>HORIZONS.forEach(h=>{const m=getModelAssignment(l,h.id,settings).model||'dow';c[h.id][m]=(c[h.id][m]||0)+1;}));
    return c;
  },[tick,settings]);

  const visLocs = LOCS.filter(l=>{
    const def = DEFAULT_MODEL_ASSIGNMENTS[l]||{};
    if(search&&!STORE_NAMES[l].toLowerCase().includes(search.toLowerCase())&&!l.includes(search)) return false;
    if(filter==='override') return !!ovr[l];
    if(filter==='all') return true;
    return ['weekly','monthly','yearly'].some(h=>(getModelAssignment(l,h,settings).model||'dow')===filter);
  });

  const handleOvr = (loc,hz,m) => { saveModelOverride(loc,hz,m); _pushModelAssignments(); refresh(); };
  const clearOvr  = (loc,hz) => {
    // Dispatch #72 (post-triage sweep) -- _masgnInvalidate is exported from engine/forecast.js
    // (used correctly by App.js and backtest.js) but was never imported here, so this bare
    // catch{} silently swallowed a ReferenceError on every "clear override" click.
    // getModelAssignment's _masgnCache stayed stale until something else invalidated it, so a
    // cleared override could keep showing its old model until an unrelated write happened to
    // reset the cache.
    try{const o=JSON.parse(localStorage.getItem(MODEL_ASSIGNMENT_KEY)||'{}');
      if(o[loc]){delete o[loc][hz];if(!Object.keys(o[loc]).length)delete o[loc];}
      localStorage.setItem(MODEL_ASSIGNMENT_KEY,JSON.stringify(o));
      _masgnInvalidate();}catch{}
    _pushModelAssignments();
    refresh();
  };

  const thS={padding:'5px 8px',fontSize:'8px',fontWeight:700,textTransform:'uppercase',
    letterSpacing:'.4px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',textAlign:'center'};

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:460,
    display:'flex',flexDirection:'column',paddingTop:20}},
    div({style:{flex:'0 0 20px',cursor:'pointer'},onClick:onClose}),
    div({style:{flex:1,background:'var(--surf)',maxWidth:1080,margin:'0 auto',width:'calc(100% - 32px)',
      borderRadius:'var(--rl) var(--rl) 0 0',display:'flex',flexDirection:'column',overflow:'hidden',
      boxShadow:'0 -8px 40px rgba(0,0,0,.4)'}},
      div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}},
        span({style:{fontSize:'18px'}},'🎯'),
        div({style:{flex:1}},
          div({style:{fontSize:'13px',fontWeight:800,color:'var(--text)'}},'Model Assignments — Per Store Per Horizon'),
          div({style:{fontSize:'9px',color:'var(--text3)',marginTop:1}},
            btSummary
              ? `Last backtest: ${btSummary.runDate} — ${btSummary.changedCount} assignment${btSummary.changedCount!==1?'s':''} updated`
              : lastBtDate
                ? `Last backtest: ${lastBtDate} (newest date stamped on a live assignment)`
                : 'No backtest run on this account yet — assignments are the shipped defaults. ' +
                  'Walk-forward baseline: Labor Analysis 01/01/22–05/06/26 + DI calibration 05/27/26.')
        ),
        btn({className:'btn btn-sm',
          style:{fontSize:'8px',
            background:btRunning?'rgba(244,63,94,.12)':'rgba(245,158,11,.10)',
            border:'.5px solid '+(btRunning?'rgba(244,63,94,.3)':'rgba(245,158,11,.3)'),
            color:btRunning?'var(--crit)':'var(--amber)',
            opacity:(!ds||!ds.laborRows||!ds.laborRows.length)?0.4:1,
            cursor:(!ds||!ds.laborRows||!ds.laborRows.length)?'not-allowed':'pointer'},
          onClick: btRunning ? cancelBacktest : runBacktest},
          btRunning ? '⏹ Cancel' : '🔄 Re-run Backtest'),
        btn({className:'btn btn-sm',
          style:{fontSize:'8px',background:'rgba(245,188,0,.10)',border:'.5px solid rgba(245,188,0,.3)',
            color:'#f5bc00',
            opacity:(!ds||!ds.laborRows||!ds.laborRows.length)?0.4:1,
            cursor:(!ds||!ds.laborRows||!ds.laborRows.length)?'not-allowed':'pointer'},
          title:'Grade every model on 28-day PERIOD TOTALS (the metric the Simple model was discovered on) instead of daily MAPE — read-only, changes no assignments.',
          disabled:btRunning,
          onClick:()=>{ if(ds&&ds.laborRows&&ds.laborRows.length) setShowScore(true); }},
          '📊 Period-Total Scoreboard'),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),
      // ── Backtest progress view (replaces table while running) ────────────
      btRunning && btProg && div({style:{flex:1,display:'flex',flexDirection:'column',
        alignItems:'center',justifyContent:'center',padding:'32px 24px',gap:16}},
        div({style:{fontSize:'14px',fontWeight:700,color:'var(--amber)'}},'🔄 Running Model Assignment Backtest…'),
        div({style:{width:'100%',maxWidth:480}},
          div({style:{display:'flex',justifyContent:'space-between',marginBottom:4,fontSize:'9px',color:'var(--text3)'}},
            span(null,`Store ${btProg.storesDone} of ${btProg.storesTotal}`),
            span(null,btProg.storesDone && btProg.storesTotal
              ? (btProg.storesDone/btProg.storesTotal*100).toFixed(2)+'%' : '—')
          ),
          div({style:{height:6,background:'var(--surf)',borderRadius:99,overflow:'hidden'}},
            div({style:{height:'100%',width:(btProg.storesTotal
              ? (btProg.storesDone/btProg.storesTotal*100).toFixed(2)+'%' : '0%'),
              background:'var(--amber)',borderRadius:99,transition:'width .3s'}})
          )
        ),
        div({style:{textAlign:'center',fontSize:'9.5px',color:'var(--text2)',lineHeight:1.7}},
          btProg.storeName && span({style:{fontWeight:700,color:'var(--text)'}},btProg.storeName),
          btProg.hz && btProg.hz !== 'done' && ' · '+btProg.hz.charAt(0).toUpperCase()+btProg.hz.slice(1),
          btProg.model && btProg.model !== '—' && span({style:{color:'var(--amber)'}},' · Testing '+btProg.model.toUpperCase())
        ),
        div({style:{fontSize:'8.5px',color:'var(--text3)',textAlign:'center',maxWidth:400,lineHeight:1.5}},
          'Calls forecastDay with forceModel for every store × horizon × model combination. ',
          'Results are written to localStorage when complete. Manual overrides are preserved.'
        ),
        btn({className:'btn btn-sm',
          style:{marginTop:8,background:'rgba(244,63,94,.1)',border:'.5px solid rgba(244,63,94,.3)',
            color:'var(--crit)',fontSize:'9px'},
          onClick:cancelBacktest},'⏹ Cancel')
      ),

      // ── Summary banner (shows after run, above table) ─────────────────
      !btRunning && btSummary && div({style:{
        padding:'8px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'rgba(52,211,153,.06)',display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}},
        div({style:{flex:1}},
          div({style:{fontSize:'9.5px',fontWeight:700,color:'#34d399'}},
            '✅ Backtest complete — '+btSummary.runDate),
          div({style:{fontSize:'8.5px',color:'var(--text3)',marginTop:2}},
            btSummary.changedCount > 0
              ? btSummary.changedCount+' assignment'+(btSummary.changedCount!==1?'s':'')+' updated · '
              : 'No changes — all assignments confirmed · ',
            (activeStoreCount() * 3)+' total (store × horizon) evaluated'
          )
        ),
        btSummary.changes && btSummary.changes.length > 0 && div({style:{fontSize:'8px',color:'var(--text2)',maxWidth:340}},
          btSummary.changes.slice(0,4).map((c,i)=>
            div({key:i,style:{lineHeight:1.6}},
              span({style:{color:'var(--amber)',fontWeight:600}},(STORE_NAMES[c.loc]||c.loc).split(' ').slice(0,2).join(' ')),
              ' '+c.hz+': ',
              span({style:{color:'var(--crit)'}},c.from.toUpperCase()),
              ' → ',
              span({style:{color:'#34d399'}},c.to.toUpperCase()),
              c.mape!=null?' ('+c.mape+'% MAPE)':''
            )
          ),
          btSummary.changes.length > 4 && div({style:{color:'var(--text3)',fontStyle:'italic'}},
            '…+'+(btSummary.changes.length-4)+' more')
        ),
        btn({className:'btn btn-sm',style:{fontSize:'8px',color:'var(--text3)',flexShrink:0},
          // Persist the dismissal too, so the banner doesn't reappear on reload —
          // but keep runDate/changedCount so the header line still reports it.
          onClick:()=>{_pushBlob(BT_SUMMARY_KEY,'model_backtest_summary',{...btSummary,dismissed:true});setBtSummary(null);}},
          '✕ Dismiss')
      ),

      // ── Distribution + filters (hidden while backtest running) ─────────
      !btRunning && div({style:{padding:'6px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)',display:'flex',gap:12,flexWrap:'wrap',alignItems:'center'}},
        div({style:{display:'flex',gap:8}},
          ...HORIZONS.map(h=>div({key:h.id,style:{fontSize:'8.5px',color:'var(--text3)'}},
            h.icon+' '+h.l+': ',
            distro[h.id].simple? span({style:{color:'#f5bc00'}},(distro[h.id].simple||0)+' Simple ') : null,
            distro[h.id].ae  ? span({style:{color:'#34d399'}},(distro[h.id].ae||0)+' AE ') : null,
            distro[h.id].ewma? span({style:{color:'#c084fc'}},(distro[h.id].ewma||0)+' EWMA ') : null,
            distro[h.id].di  ? span({style:{color:'#f59e0b'}},(distro[h.id].di||0)+' DI ') : null,
            distro[h.id].ly  ? span({style:{color:'#60a5fa'}},(distro[h.id].ly||0)+' LY ') : null,
            (distro[h.id].dow||0) > 0 ? span({style:{color:'#a78bfa'}},(distro[h.id].dow||0)+' DOW') : null
          ))
        ),
        div({style:{marginLeft:'auto',display:'flex',gap:4,alignItems:'center'}},
          h(SearchInput, {type:'text',placeholder:'Search…',value:search,onChange:e=>setSearch(e.target.value),
            style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
              color:'var(--text)',fontSize:'9px',padding:'2px 6px',width:140}}),
          ...['all','simple','ae','ewma','di','ly','dow','override'].map(f=>btn({key:f,className:'btn btn-sm',
            style:{fontSize:'8px',background:filter===f?'var(--adim)':'transparent',
              color:filter===f?'var(--amber)':'var(--text3)'},onClick:()=>setFilter(f)},
            f==='override'?'Overridden':f==='all'?'All':(ML[f]||f)))
        )
      ),
      !btRunning && div({style:{flex:1,overflowY:'auto'}},
        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9px'}},
          h('thead',null,h('tr',{style:{position:'sticky',top:0,background:'var(--surf2)',zIndex:2}},
            h('th',{style:{...thS,textAlign:'left',paddingLeft:14,width:220}},'Store'),
            h('th',{style:{...thS,borderLeft:'.5px solid var(--bdr)'}},'📅 Weekly Lock\n~10 days out'),
            h('th',{style:{...thS,borderLeft:'.5px solid var(--bdr)'}},'🗓 Monthly Lock\n15th prior month'),
            h('th',{style:{...thS,borderLeft:'.5px solid var(--bdr)'}},'📆 Yearly Plan\n~Dec 1')
          )),
          h('tbody',null,
            !visLocs.length&&h('tr',null,h('td',{colSpan:4,style:{padding:'28px 14px',textAlign:'center',color:'var(--text3)',fontSize:'9px'}},
              filter==='ewma'
                ? '📈 No stores are currently assigned EWMA. The backtest tested EWMA for all stores but AE or DOW won everywhere. To manually assign EWMA to a store, select "All" filter, then click the EWMA button in any store\'s row.'
                : filter==='simple'
                ? '✨ No stores are currently assigned Simple. Run the backtest (top-right) to let the Simple trailing model compete for each store/horizon — it gets assigned wherever it wins on held-out actuals. Or select "All" and click the SIMPLE button on any store row to assign it manually.'
                : filter==='override'
                  ? 'No manual overrides set. Click the model buttons on any store row to override.'
                  : 'No stores match this filter.'
            )),
            ...visLocs.flatMap((loc,ri)=>{
            const def = DEFAULT_MODEL_ASSIGNMENTS[loc]||{};
            const isOvrAny = !!ovr[loc];
            return [
              h('tr',{key:loc,style:{borderTop:ri>0?'.5px solid var(--bdr)':'none'}},
                h('td',{style:{padding:'8px 8px 3px 14px',verticalAlign:'top'}},
                  div({style:{fontWeight:700,color:isOvrAny?'#f59e0b':'var(--amber)',fontSize:'9px'}},(STORE_NAMES[loc]||loc)+(isOvrAny?' ✎':'')),
                  def.note&&div({style:{fontSize:'7px',color:'var(--text3)',fontStyle:'italic',marginTop:2,lineHeight:1.4,maxWidth:200}},
                    def.note.slice(0,90)+(def.note.length>90?'…':''))
                ),
                ...HORIZONS.map(hz=>{
                  const asgn = getModelAssignment(loc,hz.id,settings);
                  const ovrEntry = ovr[loc] && ovr[loc][hz.id];
                  // Distinguish: manual override (no backtestDate) vs backtest result (has backtestDate)
                  const isManualOvr = !!(ovrEntry && !ovrEntry.backtestDate);
                  const isBtResult  = !!(ovrEntry &&  ovrEntry.backtestDate);
                  const m    = asgn.model||'dow';
                  // Model colors: AE=green, EWMA=purple, DI=amber, LY=blue, DOW=violet
                  const mCol = m==='ae'?'#34d399':m==='ewma'?'#c084fc':m==='di'?'#f59e0b':m==='ly'?'#60a5fa':m==='simple'?'#f5bc00':'#a78bfa';
                  // Prefer ref from the live assignment (includes backtest ref), fall back to default
                  const ref  = asgn.ref || (def[hz.id] && def[hz.id].ref) || '';
                  return h('td',{key:hz.id,style:{padding:'8px 8px 3px',textAlign:'center',
                    borderLeft:'.5px solid var(--bdr)',verticalAlign:'top'}},
                    div({style:{display:'flex',alignItems:'center',justifyContent:'center',gap:4,marginBottom:3}},
                      span({style:{display:'inline-block',fontSize:'10px',fontWeight:800,
                        padding:'2px 10px',borderRadius:99,
                        background:mCol+'22',color:mCol,whiteSpace:'nowrap'}},
                        ML[m]),
                      isManualOvr && span({style:{fontSize:'7px',color:'#f59e0b',title:'Manual override'}},'✎'),
                      isBtResult  && span({style:{fontSize:'7px',color:'#34d399',title:'Auto-backtest result'}},'🔄')
                    ),
                    div({style:{fontSize:'7.5px',color:'var(--text3)',lineHeight:1.5,
                      marginBottom:3,maxWidth:160,margin:'0 auto'}},
                      (ref||'—').slice(0,54)+(ref.length>54?'…':'')),
                    div({style:{display:'flex',gap:3,justifyContent:'center',flexWrap:'wrap'}},
                      ...(['simple','ae','ewma','di','ly','dow'].filter(opt=>opt!==m).map(opt=>
                        btn({key:opt,style:{fontSize:'7px',padding:'1px 5px',borderRadius:4,
                          background:'var(--surf2)',border:'.5px solid var(--bdr)',
                          color:'var(--text3)',cursor:'pointer'},onClick:()=>handleOvr(loc,hz.id,opt)},
                          opt==='simple'?'SIMPLE':opt.toUpperCase())
                      )),
                      isManualOvr&&btn({style:{fontSize:'7px',padding:'1px 5px',borderRadius:4,
                        background:'rgba(244,63,94,.1)',border:'.5px solid rgba(244,63,94,.3)',
                        color:'var(--crit)',cursor:'pointer'},onClick:()=>clearOvr(loc,hz.id)},'↺ reset')
                    )
                  );
                })
              )
            ];
          }))
        )
      ),
      !btRunning && div({style:{padding:'6px 16px',borderTop:'.5px solid var(--bdr)',flexShrink:0,
        fontSize:'7.5px',color:'var(--text3)',background:'var(--surf2)'}},
        '🎯 DI  · 📅 LY  · 📊 DOW  · 🤖 AE  · 📈 EWMA  · ',
        '🔄 = auto-backtest result  · ✎ = manual override  · ↺ reset restores backtest/default  · ',
        'Re-run Backtest updates all non-manual assignments with live forecastDay data · ',
        '"outlier days excluded" = worst ~5% of daily errors trimmed before averaging — a single bad-data day no longer skews the winner')
    ),
    showScore && h(PeriodTotalScoreboard, {stores, ds, settings, userEvents, onClose:()=>setShowScore(false)})
  );
}

// ── Period-Total Scoreboard (v4.534) ────────────────────────────────────────
// Re-validates "Simple wins" on 28-day PERIOD TOTALS (the metric of the v4.483
// discovery) rather than daily MAPE. NOT read-only -- "Apply to Monthly + Yearly locks"
// (applyWinners, below) writes model assignments, same as the daily backtest above it.
// RBAC-scoping fix (2026-12-13): LOCS now derives from the `stores` prop (same pattern as
// ModelAssignmentPanel's own LOCS, just above) instead of the full company, so a Patch-tier
// Area Supervisor or District-tier OM (both have analytics.forecasting) can no longer run
// this and overwrite monthly/yearly model-assignment winners for stores outside their own
// scope -- the exact gap the 2026-12-05 RBAC audit closed for the daily backtest but missed
// in this sibling panel.
function PeriodTotalScoreboard({stores, ds, settings, userEvents, onClose}) {
  const [running, setRunning] = React.useState(false);
  const [prog,    setProg]    = React.useState(null);
  const [result,  setResult]  = React.useState(null);
  const [applied, setApplied] = React.useState(null); // {applied, changes} after Apply
  const cancelRef = React.useRef({current:false});

  // Same `stores`-prop derivation as ModelAssignmentPanel's own LOCS above -- identical to the
  // full company for a real, unscoped login.
  const LOCS = (stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc).sort((a,b)=>(STORE_NAMES[a]||a).localeCompare(STORE_NAMES[b]||b));

  // Restore the last scoreboard instead of forcing a fresh 30–90s recompute every
  // time the panel is opened (and on every device). Cloud copy wins if newer.
  React.useEffect(()=>{
    _hydrateBlob(PT_SCORE_KEY,'model_period_scoreboard',blob=>{
      if(blob.result) setResult(blob.result);
      if(blob.applied) setApplied(blob.applied);
    });
  },[]);

  const applyWinners = () => {
    if (!result) return;
    const engWins = (result.winnerCounts && (result.winnerCounts.ae||0)+(result.winnerCounts.ewma||0)+(result.winnerCounts.di||0)+(result.winnerCounts.dow||0)) || 0;
    if (!window.confirm(
      'Apply the period-total winners to the Monthly + Yearly lock assignments?\n\n' +
      'These locks are judged on the 28-day TOTAL, where these winners (mostly AE) '+
      'beat the daily-graded picks. Weekly stays on its daily-optimal model. '+
      'Your manual overrides are preserved. You can re-run the daily backtest to revert.'
    )) return;
    const res = applyPeriodTotalWinners(result);
    _pushModelAssignments(); // sync the applied monthly/yearly winners to cloud
    _pushBlob(PT_SCORE_KEY,'model_period_scoreboard',{result, applied:res});
    setApplied(res);
  };

  const ML = {simple:'✨ Simple',dow:'📊 DOW',ae:'🤖 AE',ewma:'📈 EWMA',di:'🎯 DI'};
  const mCol = {simple:'#f5bc00',dow:'#a78bfa',ae:'#34d399',ewma:'#c084fc',di:'#f59e0b'};
  const mapeCol = v => v==null?'var(--text3)':v<6?'#10b981':v<8?'#34d399':v<10?'#f59e0b':v<14?'#f97316':'#ef4444';

  const run = async () => {
    cancelRef.current.current = false;
    setRunning(true); setResult(null);
    setProg({storesDone:0, storesTotal:LOCS.length, storeName:'Starting…', status:''});
    try {
      const res = await runPeriodTotalBacktest(ds, settings, userEvents,
        (info)=>{ if(!cancelRef.current.current) setProg({...info}); },
        {cancelRef:cancelRef.current, locs:LOCS});
      if(!cancelRef.current.current){
        setResult(res);
        _pushBlob(PT_SCORE_KEY,'model_period_scoreboard',{result:res, applied:null});
      }
    } catch(e){ alert('Scoreboard error: '+String(e)); }
    setRunning(false); setProg(null);
  };
  const cancel = () => { cancelRef.current.current = true; setRunning(false); setProg(null); };

  const thS={padding:'5px 8px',fontSize:'8px',fontWeight:700,textTransform:'uppercase',
    letterSpacing:'.4px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',textAlign:'center'};

  const rows = result ? Object.entries(result.perStore)
    .sort((a,b)=>a[1].storeName.localeCompare(b[1].storeName)) : [];

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.86)',zIndex:475,
    display:'flex',flexDirection:'column',paddingTop:20}},
    div({style:{flex:'0 0 20px',cursor:'pointer'},onClick:onClose}),
    div({style:{flex:1,background:'var(--surf)',maxWidth:1080,margin:'0 auto',width:'calc(100% - 32px)',
      borderRadius:'var(--rl) var(--rl) 0 0',display:'flex',flexDirection:'column',overflow:'hidden',
      boxShadow:'0 -8px 40px rgba(0,0,0,.4)'}},
      // Header
      div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)',display:'flex',alignItems:'center',gap:10}},
        span({style:{fontSize:'18px'}},'📊'),
        div({style:{flex:1}},
          div({style:{fontSize:'13px',fontWeight:800,color:'var(--text)'}},'Period-Total Model Scoreboard'),
          div({style:{fontSize:'9px',color:'var(--text3)',marginTop:1}},
            'Grades each model on 28-day TOTALS — the metric Simple was discovered on. Read-only; changes no assignments.',
            // Stamp the run date on a restored scoreboard so a cached result is never
            // mistaken for one that just ran against today's data.
            result && result.runDate ? span({style:{color:'var(--amber)'}},` · Run ${result.runDate}`) : null)
        ),
        !running && result && btn({className:'btn btn-sm',
          style:{fontSize:'8px',fontWeight:700,background:applied?'rgba(16,185,129,.14)':'rgba(52,211,153,.12)',
            border:'.5px solid '+(applied?'rgba(16,185,129,.4)':'rgba(52,211,153,.35)'),color:applied?'#10b981':'#34d399'},
          title:'Write these totals-winners into the Monthly + Yearly lock assignments (per store). Preserves manual overrides; Weekly unchanged.',
          onClick:applyWinners}, applied?`✓ Applied ${applied.applied}`:'📌 Apply to Monthly + Yearly locks'),
        !running && result && btn({className:'btn btn-sm',
          style:{fontSize:'8px',background:'rgba(245,188,0,.10)',border:'.5px solid rgba(245,188,0,.3)',color:'#f5bc00'},
          onClick:()=>{setApplied(null);run();}},'↻ Re-run'),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),

      // Intro / run screen
      !running && !result && div({style:{flex:1,display:'flex',flexDirection:'column',
        alignItems:'center',justifyContent:'center',padding:'32px 28px',gap:16,textAlign:'center'}},
        div({style:{fontSize:'13px',fontWeight:700,color:'var(--amber)'}},'Re-validate the Simple model on its home turf'),
        div({style:{fontSize:'10px',color:'var(--text2)',lineHeight:1.7,maxWidth:560}},
          'The Model Assignment backtest and Forecast Accuracy panel grade ',
          span({style:{color:'var(--text)'}},'daily'),
          ' MAPE — how close each individual day is. Day-level noise and exact day-of-week placement dominate there, which is the game the engineered models (DOW / DI / AE) were built to win. ',
          span({style:{color:'#f5bc00',fontWeight:700}},'The v4.483 discovery graded 28-day TOTALS'),
          ', where day-level errors cancel. This scoreboard grades the total too — the like-for-like test — so you can see whether Simple still sweeps.'),
        div({style:{fontSize:'9px',color:'var(--text3)',lineHeight:1.6,maxWidth:560}},
          'For each store it rolls 6 contiguous 28-day windows, sums each model\'s leak-free daily forecasts over the window\'s data days, and compares to the actual total for those same days. Runs in Back Test mode so every model is strictly ex-ante. ~30–90s.'),
        btn({className:'btn',
          style:{marginTop:8,fontSize:'11px',fontWeight:700,padding:'8px 20px',
            background:'rgba(245,188,0,.14)',border:'.5px solid rgba(245,188,0,.4)',color:'#f5bc00'},
          onClick:run},'▶ Run Scoreboard')
      ),

      // Progress
      running && prog && div({style:{flex:1,display:'flex',flexDirection:'column',
        alignItems:'center',justifyContent:'center',padding:'32px 24px',gap:16}},
        div({style:{fontSize:'14px',fontWeight:700,color:'#f5bc00'}},'📊 Scoring period totals…'),
        div({style:{width:'100%',maxWidth:480}},
          div({style:{display:'flex',justifyContent:'space-between',marginBottom:4,fontSize:'9px',color:'var(--text3)'}},
            span(null,`Store ${prog.storesDone} of ${prog.storesTotal}`),
            span(null,prog.storesTotal?(prog.storesDone/prog.storesTotal*100).toFixed(2)+'%':'—')),
          div({style:{height:6,background:'var(--surf)',borderRadius:99,overflow:'hidden'}},
            div({style:{height:'100%',width:(prog.storesTotal?(prog.storesDone/prog.storesTotal*100).toFixed(2)+'%':'0%'),
              background:'#f5bc00',borderRadius:99,transition:'width .3s'}}))
        ),
        div({style:{textAlign:'center',fontSize:'9.5px',color:'var(--text2)',lineHeight:1.7}},
          prog.storeName && span({style:{fontWeight:700,color:'var(--text)'}},prog.storeName),
          prog.model && span({style:{color:'#f5bc00'}},' · '+(ML[prog.model]||prog.model)),
          prog.fold && span({style:{color:'var(--text3)'}},` · window ${prog.fold}/${prog.folds}`)),
        btn({className:'btn btn-sm',
          style:{marginTop:8,background:'rgba(244,63,94,.1)',border:'.5px solid rgba(244,63,94,.3)',color:'var(--crit)',fontSize:'9px'},
          onClick:cancel},'⏹ Cancel')
      ),

      // Results
      !running && result && div({style:{flex:1,display:'flex',flexDirection:'column',overflow:'hidden'}},
        // Verdict banner
        (()=>{
          const sw=result.simpleWins, tot=result.storesScored;
          const swept = tot>0 && sw/tot>=0.6;
          const gap = (result.medianBestEngMape!=null && result.medianSimpleMape!=null)
            ? +(result.medianBestEngMape - result.medianSimpleMape).toFixed(1) : null;
          return div({style:{padding:'12px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
            background:swept?'rgba(16,185,129,.08)':'rgba(245,158,11,.08)'}},
            div({style:{fontSize:'12px',fontWeight:800,color:swept?'#10b981':'var(--amber)'}},
              swept ? '✅ Simple sweeps on period totals' : '⚖️ Mixed — Simple does not dominate period totals'),
            div({style:{fontSize:'10px',color:'var(--text2)',marginTop:3,lineHeight:1.6}},
              span({style:{fontWeight:700,color:'#f5bc00'}},`Simple won ${sw}/${tot} stores`),
              ' on 28-day totals',
              result.medianSimpleMape!=null ? span(null,' · median Simple ',
                span({style:{color:mapeCol(result.medianSimpleMape),fontWeight:700}},result.medianSimpleMape+'%')) : null,
              result.medianBestEngMape!=null ? span(null,' vs median best-engineered ',
                span({style:{color:mapeCol(result.medianBestEngMape),fontWeight:700}},result.medianBestEngMape+'%')) : null,
              gap!=null ? span({style:{color:gap>0?'#10b981':'#ef4444',fontWeight:700}},` (${gap>0?'−':'+'}${Math.abs(gap)} pts ${gap>0?'better':'worse'})`) : null),
            div({style:{fontSize:'8.5px',color:'var(--text3)',marginTop:4}},
              'Winner tally: '+result.models.map(m=>`${ML[m]||m} ${result.winnerCounts[m]||0}`).join('  ·  ')+
              `  ·  ${result.folds}×${result.periodDays}-day windows · ${result.runDate}`)
          );
        })(),
        // Per-store table
        div({style:{flex:1,overflowY:'auto'}},
          h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9px'}},
            h('thead',null,h('tr',{style:{position:'sticky',top:0,background:'var(--surf2)',zIndex:2}},
              h('th',{style:{...thS,textAlign:'left',paddingLeft:14,width:200}},'Store'),
              h('th',{style:{...thS}},'Winner'),
              ...result.models.map(m=>h('th',{key:m,style:{...thS,borderLeft:'.5px solid var(--bdr)'}},ML[m]||m)),
              h('th',{style:{...thS}},'Windows')
            )),
            h('tbody',null,
              !rows.length && h('tr',null,h('td',{colSpan:result.models.length+3,style:{padding:'28px',textAlign:'center',color:'var(--text3)'}},'No stores had enough history to score.')),
              ...rows.map(([loc,s],ri)=>{
                return h('tr',{key:loc,style:{borderTop:ri>0?'.5px solid var(--bdr)':'none'}},
                  h('td',{style:{padding:'6px 8px 6px 14px',fontWeight:700,color:'var(--text)'}},s.storeName),
                  h('td',{style:{padding:'6px 8px',textAlign:'center'}},
                    s.winner ? span({style:{display:'inline-block',fontSize:'9px',fontWeight:800,padding:'2px 8px',
                      borderRadius:99,background:(mCol[s.winner]||'#888')+'22',color:mCol[s.winner]||'#888',whiteSpace:'nowrap'}},ML[s.winner]||s.winner)
                      : span({style:{color:'var(--text3)'}},'—')),
                  ...result.models.map(m=>{
                    const pm=s.perModel[m];
                    const isWin = s.winner===m;
                    return h('td',{key:m,style:{padding:'6px 8px',textAlign:'center',
                      borderLeft:'.5px solid var(--bdr)',
                      background:isWin?(mCol[m]||'#888')+'14':'transparent'}},
                      pm ? span({style:{color:mapeCol(pm.mape),fontWeight:isWin?800:600}},pm.mape+'%')
                        : span({style:{color:'var(--text3)'}},'·'));
                  }),
                  h('td',{style:{padding:'6px 8px',textAlign:'center',color:'var(--text3)'}},s.folds||0)
                );
              })
            )
          )
        ),
        div({style:{padding:'6px 16px',borderTop:'.5px solid var(--bdr)',flexShrink:0,fontSize:'7.5px',
          color:'var(--text3)',background:'var(--surf2)'}},
          'MAPE on 28-day totals (lower = better). Green cell = per-store winner. ',
          'Diagnostic by default (changes nothing). "📌 Apply to Monthly + Yearly locks" writes these per-store totals-winners into those lock assignments — the locks judged on the total, where these winners beat the daily-graded picks — preserving manual overrides and leaving Weekly on its daily-optimal model. Simple is graded strictly leak-free (asOf = window start-of-day); engineered models run in Back Test mode so they are ex-ante too, and AE is graded on its static default params (no full-history-fit blend weights) so its win carries no in-sample lookahead.')
      )
    )
  );
}

// Restaurant Profiles — Store Format options (owner req 2026-10-12). 'Dessert Kiosk' removed
// (not a real format in this org's footprint); 'Gas Alliance' (co-branded gas-station location),
// 'Special Point of Distribution (SPOD)' (compact/limited-menu format), and 'Walmart'
// (in-store/embedded) added as real non-traditional formats. No auto-pull source for this field
// -- it's a business-model distinction, not a physical-layout one, so Store VLH Config has
// nothing to offer here; manual-select only, same as Market Type/Volume Tier/Primary Daypart.
const STORE_FORMAT_OPTIONS = ['Traditional','Drive-Thru Only','Walk-Up / Mall','Dual DT','Gas Alliance','Special Point of Distribution (SPOD)','Walmart'];

// The four new Profile sections (owner req 2026-10-12) -- each one modeled directly off
// store_vlh_config (Data Manager -> ⚙ Store VLH Config), since that table already carries this
// exact physical-layout detail per store (memory/project-vlh-config.md). Reusing VLH_DT_TYPES/
// VLH_IN_STORE/VLH_KITCHEN's own LABELS verbatim as this panel's own option list keeps the two
// screens' vocabulary identical by construction -- a label typed once in constants.js, not
// duplicated and liable to drift. VLH_COFFEE's own labels ("BDAP Only", "McCafé Only") are NOT
// reused as-is here -- the owner's own wording for this field was "BDAP, McCafe, BDAP + McCafe",
// so SERVICE_AREA_LAYOUT_OPTIONS restates VLH_COFFEE's same 4 real values (none/bdap/mccafe/both)
// under that shorter phrasing; 'None' is kept (not in the owner's literal list) because a real
// store can and does have coffee:'none' on file -- dropping it would leave nothing for the
// auto-pull to map to on a store with neither station, which would silently show blank instead
// of the real "we checked, there's neither" answer.
const DT_LAYOUT_OPTIONS = VLH_DT_TYPES.map(o => o.label);
const BEVERAGE_OPTIONS = VLH_IN_STORE.map(o => o.label);
const PRODUCTION_AREA_LAYOUT_OPTIONS = VLH_KITCHEN.map(o => o.label);
const SERVICE_AREA_LAYOUT_OPTIONS = ['None', 'BDAP', 'McCafe', 'BDAP + McCafe'];

// raw store_vlh_config value -> this panel's own display label, for auto-pull only (never
// stored under these raw codes -- every PROFILE_FIELD, old or new, stores the plain label
// string directly, matching Store Format/Market Type's own existing convention).
const VLH_DT_TYPE_LABEL = Object.fromEntries(VLH_DT_TYPES.map(o => [o.value, o.label]));
const VLH_IN_STORE_LABEL = Object.fromEntries(VLH_IN_STORE.map(o => [o.value, o.label]));
const VLH_KITCHEN_LABEL = Object.fromEntries(VLH_KITCHEN.map(o => [o.value, o.label]));
const VLH_COFFEE_TO_SERVICE_AREA_LABEL = Object.fromEntries(
  VLH_COFFEE.map(o => [o.value, { none: 'None', bdap: 'BDAP', mccafe: 'McCafe', both: 'BDAP + McCafe' }[o.value]])
);

// Volume Tier bands (owner correction 2026-11-13 — the prior <$1.2M/$1.2–2M/$2–3M/>$3M bands
// were stale) — Low <$2M/yr, Mid $2–3.5M, High $3.5–6M, Very High >$6M, all trailing-12-month
// actual sales.
const VOLUME_TIER_OPTIONS = ['Low (<$2M/yr)', 'Mid ($2–3.5M)', 'High ($3.5–6M)', 'Very High (>$6M)'];
export function volumeTierForAnnualSales(annual) {
  if (annual == null) return undefined;
  if (annual < 2_000_000) return 'Low (<$2M/yr)';
  if (annual < 3_500_000) return 'Mid ($2–3.5M)';
  if (annual < 6_000_000) return 'High ($3.5–6M)';
  return 'Very High (>$6M)';
}

// Primary Daypart auto-pull (owner req 2026-11-13) — same auto-pull/manual-override shape as the
// VLH-backed fields above. Bucketed on the SAME DAYPART_SLOTS boundaries labor-standard.js/
// daily-review.js/store-analytics.js's Daypart Pace card already use (never re-derive the
// Breakfast/Lunch/Afternoon/Dinner/Late Night hour windows a 4th time) — Afternoon is tracked for
// an honest total/share denominator but has no matching option in this field's own dropdown, so a
// store genuinely led by it (same as one with no standout daypart at all) reads as 'Balanced'.
const DAYPART_MIX_DEF = [
  { label: 'Breakfast', slots: DAYPART_SLOTS['Breakfast'] },
  { label: 'Lunch', slots: DAYPART_SLOTS['Lunch'] },
  { label: 'Afternoon', slots: DAYPART_SLOTS['Afternoon'] },
  { label: 'Dinner', slots: DAYPART_SLOTS['Dinner'] },
  { label: 'Late Night', slots: DAYPART_SLOTS['Late Night'] },
];
// Exported (pure) so this can be asserted directly against a fixed mix without a network mock.
export function primaryDaypartFromMix(byLabel) {
  const total = Object.values(byLabel || {}).reduce((a, b) => a + (b || 0), 0);
  if (!total) return undefined;
  const entries = Object.entries(byLabel).sort((a, b) => b[1] - a[1]);
  const [topLabel, topVal] = entries[0];
  const topShare = topVal / total;
  const runnerUpShare = (entries[1]?.[1] || 0) / total;
  // A real plurality: the leading daypart clears 30% of sales AND holds at least an 8-point
  // lead over the runner-up -- otherwise this store doesn't have ONE dominant daypart, which is
  // exactly what 'Balanced' means (not "we couldn't compute an answer").
  if (topLabel === 'Afternoon' || topShare < 0.30 || (topShare - runnerUpShare) < 0.08) return 'Balanced';
  return topLabel;
}

const DEFAULT_PROFILE = {
  storeType:'', market:'', volumeTier:'', primaryDaypart:'',
  dtLayout:'', serviceAreaLayout:'', beverage:'', productionAreaLayout:'',
  characteristics:'',
};

function StoreKBEditor({onClose, ds, stores}) {
  // View As Role scoping (RBAC audit §4.5, task #88, 2026-12-06) -- same standing fix as
  // DARDaypartPanel above (own comment there: "LOCS used to enumerate every store in the
  // system (Object.keys(STORE_NAMES)) regardless of the `stores` prop this panel receives").
  // StoreKBEditor had the identical gap, independently: its picker enumerated ALL 27 stores'
  // candid per-GM notes (STORE_KB is a hardcoded client-bundle constant, visible to any role
  // via the universal analytics.store perm) with no `accessibleLocs`/`stores` prop at all.
  // `stores` is already the real, RLS-scoped list for an actual restricted login (the
  // underlying ds query only returns rows for accessible_locs) AND the admin View-As-Role
  // preview's narrowed `scopedStores` -- so deriving LOCS from it, same as every sibling fix,
  // closes both the real-login UI leak and the preview-sandbox gap in one change. This is a
  // UI-layer mitigation only: STORE_KB itself still ships client-side (moving it server-side
  // with real RLS is a separate, larger, explicitly-deferred lift -- not done here).
  const KB_LOCS = (stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc).sort((a,b)=>(STORE_NAMES[a]||a).localeCompare(STORE_NAMES[b]||b));
  const [edits,      setEdits]      = React.useState(getKBEdits);
  const [selLoc,     setSelLoc]     = React.useState(KB_LOCS[0]);
  const [draft,      setDraft]      = React.useState(null);
  const [saved,      setSaved]      = React.useState(false);
  // Store VLH Config auto-pull (owner req 2026-10-12) -- loaded once per panel open, keyed by
  // UNPADDED loc (loadVlhStoreConfigs' own convention, measured live: store_vlh_config.loc is
  // stored unpadded, e.g. '3708' not '0003708' -- confirmed against the real table before writing
  // this, not assumed from the column's own name). Load failure/no-session degrades to {} (empty),
  // same "never guess, just leave it for manual selection" fallback every field below already has.
  const [vlhConfigs, setVlhConfigs] = React.useState({});
  React.useEffect(() => { loadVlhStoreConfigs().then(setVlhConfigs).catch(() => {}); }, []);
  const [search,     setSearch]     = React.useState('');
  const [activeTab,  setActiveTab]  = React.useState('notes');
  const [newInsight, setNewInsight] = React.useState('');

  // Load draft from current KB (merged) when loc changes
  React.useEffect(()=>{
    const kb = {...(STORE_KB[selLoc]||{notes:'',tags:[]}), ...(edits[selLoc]||{})};
    setDraft({
      notes:  kb.notes||'',
      tags:   (kb.tags||[]).join(', '),
      profile: {...DEFAULT_PROFILE, ...(kb.profile||{})},
      intelligenceNotes: kb.intelligenceNotes||[],
    });
    setSaved(false);
  },[selLoc]);

  // The real store_vlh_config row for the selected store, if one exists -- normLoc() matches
  // loadVlhStoreConfigs' own unpadded-loc keying (both already measured/confirmed above).
  const vlhCfg = vlhConfigs[normLoc(selLoc)] || null;
  // Auto-pull values for the 4 new VLH-backed fields, translated to THIS panel's own display
  // labels (see the lookup tables above) -- undefined (not '') for any field the config row
  // doesn't have a real value for, so PROFILE_FIELD's own `manual || autoValue` fallback never
  // mistakes "nothing to pull" for a real empty-string answer.
  const vlhAuto = vlhCfg ? {
    dtLayout: VLH_DT_TYPE_LABEL[vlhCfg.dt_type] || undefined,
    serviceAreaLayout: VLH_COFFEE_TO_SERVICE_AREA_LABEL[vlhCfg.coffee] || undefined,
    beverage: VLH_IN_STORE_LABEL[vlhCfg.in_store] || undefined,
    productionAreaLayout: VLH_KITCHEN_LABEL[vlhCfg.kitchen] || undefined,
  } : {};

  // Volume Tier auto-pull (owner req 2026-11-13) -- trailing-12-month actual sales, summed from
  // the SAME auto-first metric-source.js registry every other panel reads (ds already holds this
  // app-wide, no new network call needed). metricSeries, not metricAvg -- a tier needs the real
  // ANNUAL TOTAL, never a mean-of-daily-values treated as a sum.
  const annualSales = React.useMemo(() => {
    if (!ds || !selLoc) return null;
    const e = lastClosedBusinessDay(new Date());
    const s = addD(e, -364);
    const series = metricSeries(ds, selLoc, { s: dKey(s), e: dKey(e) }, 'sales');
    const vals = Object.values(series).filter(v => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  }, [ds, selLoc]);
  const volumeTierAuto = volumeTierForAnnualSales(annualSales);

  // Primary Daypart auto-pull (owner req 2026-11-13) -- trailing-90-day hourly product_sales,
  // bucketed into the standard dayparts. Needs real hour_slot granularity, which ds's own
  // day-aggregated qsrActSummaryRows doesn't carry (same "rollup table, not the hourly source"
  // shape loadQsrActSummary's own header documents) -- a direct per-store query, same pattern
  // store-analytics.js's DaypartPaceCard already uses for one day, just a wider window here, and
  // re-fetched on store change rather than once per panel open (the mix is store-specific).
  const [daypartMix, setDaypartMix] = React.useState(null);
  React.useEffect(() => {
    if (!supabase || !selLoc) { setDaypartMix(null); return; }
    let cancelled = false;
    const nsn = String(selLoc).padStart(7, '0');
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 90);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    (async () => {
      const PAGE = 1000; let rows = []; let from = 0;
      while (true) {
        const { data, error } = await supabase.from('qsr_daily_activity')
          .select('hour_slot,product_sales').eq('loc', nsn).gte('dt', cutoffStr)
          .range(from, from + PAGE - 1);
        if (error || !data || !data.length) break;
        rows = rows.concat(data);
        if (data.length < PAGE) break;
        from += PAGE;
      }
      // withDarAutoFallback (dispatch 2026-12-14 sweep) -- qsr_daily_activity has nothing after
      // 2026-11-17 (CLAUDE.md), so this trailing-90-day window was quietly missing its most
      // recent ~27+ days with no fallback, skewing the Primary Daypart auto-pull suggestion
      // toward whatever pre-pause days happened to still be in the window. hourSlots scoped to
      // this card's own DAYPART_MIX_DEF slots so a fallback hit can't widen the query beyond
      // what this reader already asks for.
      const allSlots = DAYPART_MIX_DEF.flatMap(dp => dp.slots);
      rows = await withDarAutoFallback(rows, { startDt: cutoffStr, locs: [selLoc], hourSlots: allSlots });
      if (cancelled) return;
      const byLabel = {};
      for (const dp of DAYPART_MIX_DEF) {
        byLabel[dp.label] = rows.filter(r => dp.slots.includes(r.hour_slot))
          .reduce((a, r) => a + (r.product_sales || 0), 0);
      }
      setDaypartMix(byLabel);
    })().catch(() => { if (!cancelled) setDaypartMix(null); });
    return () => { cancelled = true; };
  }, [selLoc]);
  const primaryDaypartAuto = daypartMix ? primaryDaypartFromMix(daypartMix) : undefined;

  const saveDraft = () => {
    // Persist whichever value is actually ON SCREEN -- a VLH-backed field the user never
    // touched is still showing (and meant) its auto-pulled default (see PROFILE_FIELD's own
    // `manual || autoValue` display logic); Save should write that real, visible value, not an
    // empty string that would silently discard the auto-pull the moment this store is reopened
    // from a device/session where store_vlh_config hasn't loaded yet.
    const resolvedProfile = {...draft.profile};
    for (const key of ['dtLayout','serviceAreaLayout','beverage','productionAreaLayout']) {
      if (!resolvedProfile[key] && vlhAuto[key]) resolvedProfile[key] = vlhAuto[key];
    }
    if (!resolvedProfile.volumeTier && volumeTierAuto) resolvedProfile.volumeTier = volumeTierAuto;
    if (!resolvedProfile.primaryDaypart && primaryDaypartAuto) resolvedProfile.primaryDaypart = primaryDaypartAuto;
    const newEdits = {...edits, [selLoc]:{
      notes:  draft.notes,
      tags:   draft.tags.split(',').map(t=>t.trim()).filter(Boolean),
      profile: resolvedProfile,
      intelligenceNotes: draft.intelligenceNotes,
    }};
    setEdits(newEdits);
    saveKBEdits(newEdits);
    // Mirror the resolved profile back into `draft` itself -- without this, a field the user
    // never touched keeps showing the "📡 Store VLH Config" not-yet-confirmed badge even right
    // after a successful Save, because `draft.profile[key]` was still '' the whole time (only
    // the DISPLAYED `effective` value, computed in PROFILE_FIELD, ever reflected the auto-pull).
    // The value just got explicitly saved -- it's a real, confirmed choice now, same as if the
    // user had picked it by hand, so the badge should clear.
    setDraft(d => ({...d, profile: resolvedProfile}));
    setSaved(true);
    setTimeout(()=>setSaved(false),2000);
  };

  const resetLoc = () => {
    const newEdits = {...edits}; delete newEdits[selLoc];
    setEdits(newEdits); saveKBEdits(newEdits);
    const kb = STORE_KB[selLoc]||{notes:'',tags:[]};
    setDraft({notes:kb.notes||'',tags:(kb.tags||[]).join(', '),
      profile:{...DEFAULT_PROFILE},
      intelligenceNotes:[]});
    setSaved(false);
  };

  const addInsightNote = () => {
    if(!newInsight.trim()) return;
    const entry = {text:newInsight.trim(), date:new Date().toISOString().split('T')[0]};
    setDraft(d=>({...d, intelligenceNotes:[entry,...(d.intelligenceNotes||[])]}));
    setNewInsight('');
  };

  // Per-store signals (when ds available)
  const storeSignals = React.useMemo(()=>{
    if(!ds||!selLoc) return [];
    const DS_ARRAYS = ['laborRows','schedRows','opsRows','fobRows','smgRows','ctrlRows','darRows'];
    const filteredDs = {};
    for(const key of DS_ARRAYS) {
      filteredDs[key] = (ds[key]||[]).filter(r=>normLoc(r.loc||r.store||'')===normLoc(selLoc));
    }
    try { return computeInsights(filteredDs).filter(s=>s); }
    catch { return []; }
  },[ds, selLoc]);

  const ALL_KB_LOCS = KB_LOCS;
  const filteredLocs = ALL_KB_LOCS.filter(l=>{
    if(!search) return true;
    const q=search.toLowerCase();
    return l.includes(q)||(STORE_NAMES[l]||'').toLowerCase().includes(q)||
      (getKB(l).notes||'').toLowerCase().includes(q);
  });

  const tagCol = t => t.includes('fl')?'#60a5fa':t.includes('well-run')||t.includes('excellent')?'#10b981':
    t.includes('watch')||t.includes('degrad')||t.includes('recalib')?'var(--crit)':
    t.includes('improving')?'#34d399':t.includes('tourist')||t.includes('interstate')?'#a78bfa':
    t.includes('new-location')||t.includes('insufficient')?'#f59e0b':'#64748b';

  const TAB_BTN_STYLE = (active) => ({
    padding:'5px 14px',fontSize:'9.5px',fontWeight:active?700:400,cursor:'pointer',
    border:'none',borderBottom:active?'2px solid var(--amber)':'2px solid transparent',
    background:'transparent',color:active?'var(--amber)':'var(--text3)',letterSpacing:'.3px',
  });

  // `autoValue` (owner req 2026-10-12) -- optional. When the field has no manual selection yet
  // AND a real Store VLH Config value exists, the dropdown DISPLAYS that auto-pulled value
  // (shown via `effective` below) and a small badge names where it came from -- but
  // `draft.profile[key]` itself stays untouched until the user actually picks something OR
  // Save resolves it (saveDraft's own fallback, same value this renders). A field with no
  // `autoValue` (every pre-existing field, plus a VLH-backed one with no config row/value yet)
  // behaves exactly as before.
  const PROFILE_FIELD = (label, key, options, autoValue, badgeLabel) => {
    const manual = draft.profile[key] || '';
    const effective = manual || autoValue || '';
    const isAuto = !manual && !!autoValue;
    return div({style:{marginBottom:10}},
      div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:4,display:'flex',alignItems:'center',gap:5}},
        label,
        isAuto && span({style:{fontSize:'7px',fontWeight:700,color:'#60a5fa',textTransform:'none',letterSpacing:0,padding:'1px 5px',borderRadius:99,background:'rgba(96,165,250,.15)'}},
          badgeLabel || '📡 Store VLH Config'),
      ),
      options
        ? h('select',{value:effective,
            onChange:e=>setDraft(d=>({...d,profile:{...d.profile,[key]:e.target.value}})),
            style:{width:'100%',background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
              color:'var(--text)',fontSize:'10px',padding:'5px 8px'}},
            h('option',{value:''},'— select —'),
            ...options.map(o=>h('option',{key:o,value:o},o))
          )
        : h('input',{type:'text',value:effective,
            onChange:e=>setDraft(d=>({...d,profile:{...d.profile,[key]:e.target.value}})),
            style:{width:'100%',background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
              color:'var(--text)',fontSize:'10px',padding:'5px 8px',boxSizing:'border-box'}})
    );
  };

  const sigStrColor = r => Math.abs(r)>=.7?'var(--crit)':Math.abs(r)>=.5?'var(--warn)':'#10b981';

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:460,display:'flex',
    alignItems:'flex-start',justifyContent:'center',padding:24}},
    div({style:{background:'var(--surf)',border:'.5px solid var(--bdr2)',borderRadius:'var(--rl)',
      width:'100%',maxWidth:960,maxHeight:'90vh',display:'flex',flexDirection:'column',
      boxShadow:'0 20px 60px rgba(0,0,0,.5)',overflow:'hidden'}},
      // Header
      div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)',display:'flex',alignItems:'center',gap:10}},
        span({style:{fontSize:'18px'}},'📍'),
        div({style:{flex:1}},
          div({style:{fontSize:'13px',fontWeight:800,color:'var(--text)',display:'flex',alignItems:'center'}},
            'Restaurant Profiles',h(InfoIcon,{articleKey:'store_kb_guide'})),
          div({style:{fontSize:'9px',color:'var(--text3)',marginTop:1}},
            'Operational context, structured profile, and data-derived intelligence per location.')
        ),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),
      // Body: left list + right editor
      div({style:{display:'flex',flex:1,overflow:'hidden'}},
        // Left: store list
        div({style:{width:220,borderRight:'.5px solid var(--bdr)',display:'flex',flexDirection:'column',flexShrink:0}},
          div({style:{padding:'6px 8px',borderBottom:'.5px solid var(--bdr)'}},
            h(SearchInput, {type:'text',placeholder:'Search stores…',value:search,
              onChange:e=>setSearch(e.target.value),
              style:{width:'100%',background:'var(--surf)',border:'.5px solid var(--bdr)',
                borderRadius:'var(--r)',color:'var(--text)',fontSize:'9.5px',padding:'4px 7px'}})
          ),
          div({style:{flex:1,overflowY:'auto'}},
            filteredLocs.map(loc=>{
              const kb = {...(STORE_KB[loc]||{tags:[]}), ...(edits[loc]||{})};
              const isEdited = !!edits[loc];
              const hasProfile = edits[loc]?.profile&&Object.values(edits[loc].profile).some(Boolean);
              const hasIntel   = (edits[loc]?.intelligenceNotes||[]).length>0;
              return div({key:loc,
                style:{padding:'6px 10px',cursor:'pointer',borderBottom:'.5px solid var(--bdr)',
                  background:selLoc===loc?'rgba(245,158,11,.1)':'transparent',
                  borderLeft:selLoc===loc?'2px solid var(--amber)':'2px solid transparent'},
                onClick:()=>setSelLoc(loc)},
                div({style:{display:'flex',alignItems:'center',gap:4}},
                  div({style:{fontSize:'8.5px',fontWeight:600,color:selLoc===loc?'var(--amber)':'var(--text2)',flex:1,lineHeight:1.3}},
                    STORE_NAMES[loc]||loc),
                  hasProfile&&span({style:{fontSize:'7px',color:'#60a5fa',opacity:.8}},'🏪'),
                  hasIntel&&span({style:{fontSize:'7px',color:'#a78bfa',opacity:.8}},'🔬'),
                  isEdited&&span({style:{fontSize:'7px',color:'#f59e0b'}},'✎')
                ),
                div({style:{display:'flex',gap:2,flexWrap:'wrap',marginTop:2}},
                  (kb.tags||[]).slice(0,3).map((t,i)=>
                    span({key:i,style:{fontSize:'6.5px',padding:'1px 4px',borderRadius:99,
                      background:'var(--surf2)',color:tagCol(t)}},t)
                  )
                )
              );
            })
          )
        ),
        // Right: editor
        div({style:{flex:1,display:'flex',flexDirection:'column',overflow:'hidden'}},
          !draft?null:React.createElement(React.Fragment,null,
            // Store header + tab bar
            div({style:{padding:'10px 16px 0',borderBottom:'.5px solid var(--bdr)',flexShrink:0,background:'var(--surf2)'}},
              div({style:{display:'flex',alignItems:'center',gap:8,marginBottom:8}},
                div({style:{flex:1}},
                  div({style:{fontSize:'13px',fontWeight:700,color:'var(--amber)'}},(STORE_NAMES[selLoc]||selLoc)),
                  div({style:{fontSize:'8px',color:'var(--text3)'}},'Store #'+selLoc)
                ),
                edits[selLoc]&&btn({className:'btn btn-sm',style:{color:'var(--crit)',fontSize:'8.5px'},onClick:resetLoc},'↺ Reset'),
                saved&&span({style:{fontSize:'9px',color:'#10b981',fontWeight:700}},'✓ Saved!'),
                btn({className:'btn btn-sm btn-a',style:{fontWeight:700,padding:'4px 14px'},onClick:saveDraft},'💾 Save')
              ),
              div({style:{display:'flex',gap:0}},
                btn({style:TAB_BTN_STYLE(activeTab==='notes'),onClick:()=>setActiveTab('notes')},'📝 Notes & Tags'),
                btn({style:TAB_BTN_STYLE(activeTab==='profile'),onClick:()=>setActiveTab('profile')},'🏪 Profile'),
                btn({style:TAB_BTN_STYLE(activeTab==='intelligence'),onClick:()=>setActiveTab('intelligence')},
                  '🔬 Intelligence'+(draft.intelligenceNotes.length>0?' ('+draft.intelligenceNotes.length+')':''))
              )
            ),
            // Tab content
            div({style:{flex:1,overflowY:'auto',padding:'14px 16px',display:'flex',flexDirection:'column',gap:10}},
              // --- NOTES & TAGS tab ---
              activeTab==='notes'&&React.createElement(React.Fragment,null,
                // Quick Tags
                div(null,
                  div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:6}},
                    'Operational Factors — click to toggle'),
                  (()=>{
                    const QUICK_TAGS=[
                      {group:'Performance',items:[
                        {tag:'well-run',label:'✓ Well-Run',col:'#10b981'},
                        {tag:'high-volume',label:'↑ High Volume',col:'#60a5fa'},
                        {tag:'improving',label:'↗ Improving',col:'#34d399'},
                        {tag:'model-degrading',label:'⚠ Model Degrading',col:'var(--crit)'},
                      ]},
                      {group:'Management',items:[
                        {tag:'gm-in-training',label:'🎓 GM in Training',col:'#f59e0b'},
                        {tag:'new-gm',label:'👤 New GM (<6mo)',col:'#f59e0b'},
                        {tag:'fl',label:'⭐ FL Store',col:'#60a5fa'},
                        {tag:'high-turnover',label:'🔄 High Turnover',col:'var(--crit)'},
                      ]},
                      {group:'Location',items:[
                        {tag:'tourist',label:'🏖 Tourist Area',col:'#a78bfa'},
                        {tag:'interstate',label:'🛣 Interstate',col:'#a78bfa'},
                        {tag:'seasonal',label:'❄ Seasonal Variance',col:'#a78bfa'},
                        {tag:'school-zone',label:'🏫 School Zone',col:'#a78bfa'},
                      ]},
                      {group:'Physical',items:[
                        {tag:'capacity-limited',label:'⚡ Capacity Limited',col:'#f59e0b'},
                        {tag:'single-lane',label:'🚗 Single DT Lane',col:'#f59e0b'},
                        {tag:'new-location',label:'🆕 New/Ramp-Up',col:'#f59e0b'},
                        {tag:'remodel',label:'🔨 Post-Remodel',col:'#f59e0b'},
                      ]},
                      {group:'Context',items:[
                        {tag:'loves-gas-station',label:'⛽ Gas Station',col:'#64748b'},
                        {tag:'historical-anomaly',label:'📈 Historical Anomaly',col:'#64748b'},
                        {tag:'di-skipped',label:'⏭ DI Skipped',col:'#64748b'},
                        {tag:'insufficient-data',label:'📊 Insuf. Data',col:'#64748b'},
                      ]},
                    ];
                    const activeTags=new Set(draft.tags.split(',').map(t=>t.trim()).filter(Boolean));
                    const toggleTag=(tag)=>{
                      const next=new Set(activeTags);
                      if(next.has(tag)) next.delete(tag); else next.add(tag);
                      setDraft(d=>({...d,tags:[...next].join(', ')}));
                    };
                    return div(null,
                      QUICK_TAGS.map(grp=>div({key:grp.group,style:{marginBottom:6}},
                        div({style:{fontSize:'7px',textTransform:'uppercase',letterSpacing:'.5px',color:'var(--text3)',marginBottom:3}},grp.group),
                        div({style:{display:'flex',gap:4,flexWrap:'wrap'}},
                          grp.items.map(item=>{
                            const on=activeTags.has(item.tag);
                            return btn({key:item.tag,onClick:()=>toggleTag(item.tag),
                              style:{fontSize:'8px',padding:'3px 8px',borderRadius:99,cursor:'pointer',border:'none',
                                background:on?item.col+'30':'var(--surf3)',
                                color:on?item.col:'var(--text3)',
                                outline:on?'1px solid '+item.col+'80':'1px solid transparent',
                                transition:'all .15s'}},item.label);
                          })
                        )
                      ))
                    );
                  })()
                ),
                // Notes field
                div(null,
                  div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:4}},
                    'Operational Context'),
                  h('textarea',{value:draft.notes,rows:5,
                    onChange:e=>setDraft(d=>({...d,notes:e.target.value})),
                    placeholder:'Describe the location\'s specific situation, recent changes, management context, equipment issues, local competition, or any factors that explain unusual performance…',
                    style:{width:'100%',background:'var(--surf)',border:'.5px solid var(--bdr)',
                      borderRadius:'var(--r)',color:'var(--text)',fontSize:'10px',
                      padding:'7px 10px',resize:'vertical',lineHeight:1.6,boxSizing:'border-box'}})
                ),
                // Custom tags
                (()=>{
                  const activeTags=draft.tags.split(',').map(t=>t.trim()).filter(Boolean);
                  const KNOWN_TAGS=new Set(['well-run','high-volume','improving','model-degrading','gm-in-training','new-gm','fl','high-turnover','tourist','interstate','seasonal','school-zone','capacity-limited','single-lane','new-location','remodel','loves-gas-station','historical-anomaly','di-skipped','insufficient-data']);
                  const customTags=activeTags.filter(t=>!KNOWN_TAGS.has(t));
                  return div(null,
                    div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:4}},'Custom Tags'),
                    h('input',{type:'text',
                      value:customTags.join(', '),
                      onChange:e=>{
                        const quickTags=activeTags.filter(t=>KNOWN_TAGS.has(t));
                        const newCustom=e.target.value.split(',').map(t=>t.trim()).filter(Boolean);
                        setDraft(d=>({...d,tags:[...quickTags,...newCustom].join(', ')}));
                      },
                      placeholder:'Additional tags (comma-separated)…',
                      style:{width:'100%',background:'var(--surf)',border:'.5px solid var(--bdr)',
                        borderRadius:'var(--r)',color:'var(--text)',fontSize:'10px',
                        padding:'6px 10px',boxSizing:'border-box'}})
                  );
                })(),
                div({style:{padding:'8px 10px',background:'var(--surf2)',
                  borderRadius:'var(--r)',border:'.5px solid var(--bdr)',fontSize:'8.5px',color:'var(--text3)',lineHeight:1.7}},
                  span({style:{fontWeight:700,color:'var(--text)'}},'How this is used: '),
                  '📊 Ops Analysis — note shown on every anomaly. ',
                  '🔍 Anomaly Scanner — seasonal/tourist tags raise thresholds. ',
                  '🎯 DI Calibration — new-location prevents calibration warnings. ',
                  '📋 Pre-Forecast Brief — management context informs AI commentary. ',
                  '⭐ FL stores — highlighted in District View.'
                )
              ),
              // --- PROFILE tab ---
              activeTab==='profile'&&div({style:{display:'flex',flexDirection:'column',gap:0}},
                div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:12,lineHeight:1.6}},
                  'Structured profile for this location. Used as context in SAGE, Forecast Brief, and future coaching tools.'),
                div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'0 16px'}},
                  PROFILE_FIELD('Store Format',    'storeType',     STORE_FORMAT_OPTIONS),
                  PROFILE_FIELD('Market Type',     'market',        ['Rural','Small Town','Suburban','Urban','Interstate/Highway','Tourist/Seasonal']),
                  PROFILE_FIELD('Volume Tier',     'volumeTier',    VOLUME_TIER_OPTIONS, volumeTierAuto, '📊 Auto (trailing 12mo sales)'),
                  PROFILE_FIELD('Primary Daypart', 'primaryDaypart',['Breakfast','Lunch','Dinner','Late Night','Balanced'], primaryDaypartAuto, '📊 Auto (sales mix, 90d)')
                ),
                // Layout & Equipment (owner req 2026-10-12) -- the 4 new sections, modeled off
                // Store VLH Config (Data Manager -> ⚙ Store VLH Config) and auto-pulled from it
                // wherever that table has a real value for this store (📡 badge on the field
                // label); anything it doesn't cover stays a plain manual pick, same as every
                // other field on this tab.
                div({style:{marginTop:14,paddingTop:12,borderTop:'.5px dashed var(--bdr)'}},
                  div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:2}},
                    'Layout & Equipment'),
                  div({style:{fontSize:'7.5px',color:'var(--text3)',marginBottom:10,lineHeight:1.5,fontStyle:'italic'}},
                    vlhCfg
                      ? 'Pre-filled from this store\'s Store VLH Config where available — pick a different option anytime to override.'
                      : 'No Store VLH Config on file for this store yet — set it in Data Manager → ⚙ Store VLH Config, or just pick below.'),
                  div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'0 16px'}},
                    PROFILE_FIELD('DT Layout',               'dtLayout',             DT_LAYOUT_OPTIONS,             vlhAuto.dtLayout),
                    PROFILE_FIELD('Service Area Layout',     'serviceAreaLayout',    SERVICE_AREA_LAYOUT_OPTIONS,   vlhAuto.serviceAreaLayout),
                    PROFILE_FIELD('Beverage',                'beverage',             BEVERAGE_OPTIONS,              vlhAuto.beverage),
                    PROFILE_FIELD('Production Area Layout',  'productionAreaLayout',PRODUCTION_AREA_LAYOUT_OPTIONS,vlhAuto.productionAreaLayout),
                  ),
                ),
                div({style:{marginTop:4}},
                  div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:4}},
                    'Additional Characteristics'),
                  h('textarea',{value:draft.profile.characteristics||'',rows:4,
                    onChange:e=>setDraft(d=>({...d,profile:{...d.profile,characteristics:e.target.value}})),
                    placeholder:'Parking, seating capacity, proximity to schools/hospitals/anchors, known competitive pressure, remodel history, unique circumstances…',
                    style:{width:'100%',background:'var(--surf)',border:'.5px solid var(--bdr)',
                      borderRadius:'var(--r)',color:'var(--text)',fontSize:'10px',
                      padding:'7px 10px',resize:'vertical',lineHeight:1.6,boxSizing:'border-box'}})
                )
              ),
              // --- INTELLIGENCE tab ---
              activeTab==='intelligence'&&div({style:{display:'flex',flexDirection:'column',gap:12}},
                // Auto-detected signals for this store
                storeSignals.length>0&&div(null,
                  div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},
                    'Data-Detected Patterns'),
                  div({style:{display:'flex',flexDirection:'column',gap:4}},
                    storeSignals.map((sig,i)=>div({key:i,
                      style:{padding:'7px 10px',borderRadius:'var(--r)',border:'.5px solid var(--bdr)',
                        background:'var(--surf2)',display:'flex',gap:8,alignItems:'flex-start'}},
                      div({style:{flex:1}},
                        div({style:{fontSize:'10px',fontWeight:600,color:'var(--text)',marginBottom:2}},sig.name),
                        div({style:{fontSize:'8px',color:'var(--text3)',lineHeight:1.5}},sig.summary)
                      ),
                      div({style:{flexShrink:0,textAlign:'right'}},
                        div({style:{fontSize:'10px',fontWeight:700,color:sigStrColor(sig.r||0)}},
                          'r='+(sig.r!=null?sig.r.toFixed(2):'—')),
                        div({style:{fontSize:'7px',color:'var(--text3)',marginTop:1}},
                          (sig.n||0)+' data pts')
                      )
                    ))
                  )
                ),
                storeSignals.length===0&&ds&&div({style:{fontSize:'9px',color:'var(--text3)',fontStyle:'italic'}},
                  'Not enough data to detect patterns for this location yet. Upload Ops Reports, Labor, or SMG data to enable signal detection.'),
                !ds&&div({style:{fontSize:'9px',color:'var(--text3)',fontStyle:'italic'}},
                  'Load store data to enable automatic pattern detection.'),
                // Manual intelligence notes
                div(null,
                  div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:8}},
                    'Insights & Correlations'),
                  div({style:{display:'flex',gap:6,marginBottom:8}},
                    h('textarea',{value:newInsight,rows:2,
                      onChange:e=>setNewInsight(e.target.value),
                      onKeyDown:e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();addInsightNote();}},
                      placeholder:'Record a pattern, correlation, or finding from your analysis… (Cmd+Enter to save)',
                      style:{flex:1,background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
                        color:'var(--text)',fontSize:'10px',padding:'6px 9px',resize:'none',lineHeight:1.5,boxSizing:'border-box'}}),
                    btn({className:'btn btn-sm btn-a',style:{alignSelf:'flex-end',padding:'6px 12px',fontWeight:600},
                      onClick:addInsightNote},'+ Add')
                  ),
                  draft.intelligenceNotes.length===0&&div({style:{fontSize:'9px',color:'var(--text3)',fontStyle:'italic'}},
                    'No insights recorded yet. Add patterns or correlations you\'ve discovered through data analysis.'),
                  div({style:{display:'flex',flexDirection:'column',gap:5}},
                    draft.intelligenceNotes.map((note,i)=>div({key:i,
                      style:{padding:'7px 10px',borderRadius:'var(--r)',border:'.5px solid var(--bdr)',
                        background:'rgba(167,139,250,.06)',position:'relative'}},
                      div({style:{fontSize:'9.5px',color:'var(--text)',lineHeight:1.6}},note.text),
                      div({style:{display:'flex',alignItems:'center',gap:8,marginTop:4}},
                        span({style:{fontSize:'7.5px',color:'var(--text3)'}},'📅 '+note.date),
                        btn({onClick:()=>setDraft(d=>({...d,intelligenceNotes:d.intelligenceNotes.filter((_,j)=>j!==i)})),
                          style:{fontSize:'7px',color:'var(--crit)',background:'transparent',border:'none',cursor:'pointer',padding:'0 4px',marginLeft:'auto'}},
                          '✕ Remove')
                      )
                    ))
                  )
                )
              )
            )
          )
        )
      )
    )
  );
}

function OperatorSummaryPanel({stores, ds, settings, onClose}) {
  const {useState:uSt, useMemo:uM} = React;
  const [selPeriod, setSelPeriod] = uSt('4wk');
  const [cStart,    setCStart]    = uSt('');
  const [cEnd,      setCEnd]      = uSt('');
  const [expanded,  setExpanded]  = uSt({});
  const [sortMet,   setSortMet]   = uSt('sales');
  const [groupBy,   setGroupBy]   = uSt('operator');
  const [focusGroup, setFocusGroup] = uSt('__all__'); // focus filter

  // Build loc→group maps from settings (fall back to INV_ORG_COORDS)
  const locToOp  = uM(()=>{
    const m={};
    const ops=(settings&&settings.operators)||{};
    for(const [name,locs] of Object.entries(ops)) for(const l of locs) m[String(l)]=name;
    // fallback for any loc not in settings
    for(const loc of Object.keys(INV_ORG_COORDS)) if(!m[loc]) m[loc]=INV_ORG_COORDS[loc]?.op||'Unknown';
    return m;
  },[settings]);
  // dispatch #139 — settings.supervisorGroups is a snapshot the Settings editor recomputes only
  // AT SAVE TIME (management.js's SupervisorAssignmentsEditor); the live, always-current source
  // is supervisorGroups() (constants.js, effective-dated via whoRan/orgAssignments), the same
  // function every already-correct panel (one-pager.js, smart-targets.js, etc.) calls directly.
  const locToSup = uM(()=>{
    const m={};
    const sups=supervisorGroups()||{};
    for(const [name,locs] of Object.entries(sups)) for(const l of locs) m[String(l)]=name;
    for(const loc of Object.keys(INV_ORG_COORDS)) if(!m[loc]) m[loc]=INV_ORG_COORDS[loc]?.sup||'Unknown';
    return m;
  },[settings]);

  const GROUP_OPTS = [
    {id:'company',    l:'Company'},
    {id:'org',        l:'Org'},
    {id:'operator',   l:'Operator'},
    {id:'patch',      l:'Patch'},
  ];
  const groupIcon = groupBy==='patch' ? '🧑‍💼' : groupBy==='org' ? '📍' : groupBy==='company' ? '🏢' : '👔';

  const today = new Date();
  const addDx = (d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x;};
  // Trailing windows end on the last CLOSED business day (businessDate() accounts for the 4am
  // ABC cutover), not literal "today" — otherwise a still-filling day averages into labor%/TPPH/
  // OEPE against the tight red-yellow-green grading bands below as if it were a complete day.
  const lastClosed = lastClosedBusinessDay();
  const PERIODS=[
    {id:'2wk', l:'2 Wk',    fn:()=>({s:sodOf(addDx(lastClosed,-13)),  e:lastClosed})},
    {id:'4wk', l:'4 Wk',    fn:()=>({s:sodOf(addDx(lastClosed,-27)),  e:lastClosed})},
    {id:'6wk', l:'6 Wk',    fn:()=>({s:sodOf(addDx(lastClosed,-41)),  e:lastClosed})},
    {id:'mtd', l:'MTD',     fn:()=>({s:new Date(today.getFullYear(),today.getMonth(),1),e:lastClosed})},
    {id:'lm',  l:'Last Mo', fn:()=>({s:new Date(today.getFullYear(),today.getMonth()-1,1),e:new Date(today.getFullYear(),today.getMonth(),0)})},
    {id:'3m',  l:'3 Mo',    fn:()=>({s:sodOf(addDx(lastClosed,-89)),  e:lastClosed})},
    {id:'6m',  l:'6 Mo',    fn:()=>({s:sodOf(addDx(lastClosed,-179)), e:lastClosed})},
    {id:'ytd', l:'YTD',     fn:()=>({s:new Date(today.getFullYear(),0,1),e:lastClosed})},
    {id:'custom',l:'Custom',fn:()=>({s:cStart?new Date(cStart+'T00:00:00'):null,e:cEnd?new Date(cEnd+'T00:00:00'):null})},
  ];
  const curP  = PERIODS.find(p=>p.id===selPeriod)||PERIODS[1];
  const range = uM(()=>{const r=curP.fn();return(r.s&&r.e&&!isNaN(r.s)&&!isNaN(r.e)&&r.s<=r.e)?r:null;},[selPeriod,cStart,cEnd]);
  const allLocs = uM(()=>(stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc),[stores]);

  const opGroups = uM(()=>{
    const groups={};
    for(const loc of allLocs){
      const c=INV_ORG_COORDS[loc]||{};
      const key = groupBy==='company'    ? 'All Stores'
                : groupBy==='org'        ? (c.state||'?')
                : groupBy==='patch'      ? (locToSup[loc]||c.sup||'Unknown')
                : (locToOp[loc]||c.op||'Unknown');
      if(!groups[key]) groups[key]={key,locs:[],state:new Set(),sups:new Set(),ops:new Set()};
      groups[key].locs.push(loc);
      groups[key].state.add(c.state||'?');
      groups[key].sups.add(locToSup[loc]||c.sup||'Unknown');
      groups[key].ops.add(locToOp[loc]||c.op||'Unknown');
    }
    return Object.values(groups).map(g=>({
      op:g.key, locs:g.locs,
      state:[...g.state].join('/'),
      sups:[...g.sups].join(', '),
      ops:[...g.ops].join(', '),
    }));
  },[allLocs, groupBy, locToOp, locToSup]);

  // All unique group names for focus dropdown
  const groupNames = uM(()=>['__all__',...opGroups.map(g=>g.op)],[opGroups]);

  const opStats = uM(()=>{
    if(!range||!ds) return [];
    const _avg =(rows,f)=>{const v=rows.map(r=>r[f]).filter(v=>v!=null&&!isNaN(v)&&v>0);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};
    const _avgZ=(rows,f)=>{const v=rows.map(r=>r[f]).filter(v=>v!=null&&!isNaN(v));return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};
    const _sum =(rows,f)=>{const v=rows.map(r=>r[f]).filter(v=>v!=null&&!isNaN(v));return v.length?v.reduce((a,b)=>a+b,0):0;};
    const isoD =d=>(d instanceof Date?d:new Date(d)).toISOString().slice(0,10);
    const rangeDays=Math.max(1,Math.floor((range.e.getTime()-range.s.getTime())/86400000)+1);
    const lyS=addDx(range.s,-364), lyE=addDx(range.e,-364);

    return opGroups.map(g=>{
      const storeData=g.locs.map(loc=>{
        const tgt=tolMergedTarget(ds,loc,settings);
        const fRows=(ds.fobRows||[]).filter(r=>r.date>=range.s&&r.date<=range.e&&String(r.loc)===loc);
        // Sales + vs-LY via the shared auto-first + matched-day helper (engine/vs-ly.js) —
        // ONE implementation for every current-vs-LY comparison (fixes the "everyone ~-32%").
        const sales     = autoFirstTotal(ds, loc, range, 'sales');   // full current period (display)
        const _mv       = matchedVsLY(ds, loc, range, 'sales');      // matched-day comparison
        const matchedCur= _mv.cur, lySales = _mv.ly, vsLY = _mv.pct;
        // Rate metrics via the shared auto-first resolver (manual → Glimpse) so recent windows fill.
        const laborPct   = metricAvg(ds,loc,range,'laborPct');
        // tpph/oepe via metricRate, not metricAvg (dispatch #155) — every PERIODS entry above
        // except 'custom' ends on lastClosed (the last CLOSED business day, per this panel's
        // own PERIODS comment), but 'custom' lets the user pick an end date of literally
        // today, which would include the still-open business day. Converting costs nothing on
        // the safe (non-custom) periods — metricSumRatio and metricAvg agree once every day in
        // range is complete — and closes the gap on 'custom'.
        const tpph       = metricRate(ds,loc,range,'tpph');
        const oepe       = metricRate(ds,loc,range,'oepe');
        // Issue #175: the per-store weight for a cross-store TPPH/OEPE rollup must be the
        // SAME basis metricSumRatio already summed to produce this store's own tpph/oepe
        // value (Σhours for TPPH, ΣdtTransCnt for OEPE — metricSumRatio's denSum) — not
        // sales, which has no relationship to either ratio. A store whose ratio fell back to
        // metricAvg (metricSumRatio returned null — no day resolved both legs) gets weight 0
        // and is naturally excluded from the weighted group figures below, same as a store
        // with no tgt.tTpph/tOepe set.
        const tpphWeight = metricSumRatio(ds,loc,range,'tpph')?.denSum || 0;
        const oepeWeight = metricSumRatio(ds,loc,range,'oepe')?.denSum || 0;
        // otHrs now auto-first via metric-source.js (2026-08-06) — matches laborPct/tpph/oepe/
        // cashOS above, which already routed through metricAvg; this one was still raw
        // lRows/cRows-only with no auto (opsLaborRows) backstop.
        const otHrs      = metricAvg(ds,loc,range,'otHrs');
        const cashOS     = metricAvg(ds,loc,range,'cashOSPct');
        // FOB — manual FOB Report (an intentional monthly submission) preferred; when missing
        // for this store/period, fall back to the auto qsr_fob snapshot via the SAME
        // fobSnapshotByStore helper eom-supervisor.js already uses (data-integrity sweep
        // signature #2, MEDIUM item). qsr_fob rows are period-to-date SNAPSHOTS, never a daily
        // increment — summing them inflates $ ~30x (see eom-inventory.js's own warning) — so
        // filter to this range first, then let fobSnapshotByStore pick the latest-in-range row
        // per store rather than summing or averaging.
        let baseFoodPct = _avg(fRows,'baseFoodPct');
        let totFoodPct  = _avg(fRows,'pLFoodPct');
        if(baseFoodPct==null || totFoodPct==null){
          const qFobRows=(ds.qsrFobRows||[]).filter(r=>{
            const d=r.date instanceof Date?r.date:new Date(r.date);
            return !isNaN(d)&&d>=range.s&&d<=range.e&&String(r.loc).padStart(7,'0')===String(loc).padStart(7,'0');
          });
          const snap=fobSnapshotByStore(qFobRows,null)[String(loc).padStart(7,'0')];
          if(baseFoodPct==null) baseFoodPct=snap?.fobPct??null;
          if(totFoodPct==null)  totFoodPct=snap?.pLFoodPct??null;
        }
        return{loc,tgt,sales,lySales,matchedCur,vsLY,laborPct,tpph,oepe,tpphWeight,oepeWeight,otHrs,cashOS,baseFoodPct,totFoodPct,days:rangeDays,
          storeName:loc+' — '+(STORE_NAMES[loc]||loc)};
      });
      const totSales=storeData.reduce((a,s)=>a+s.sales,0);          // full current (display)
      const totMatchedCur=storeData.reduce((a,s)=>a+(s.matchedCur||0),0);
      const totLY   =storeData.reduce((a,s)=>a+s.lySales,0);        // matched-day LY
      const vsLY    =totLY>0?(totMatchedCur-totLY)/totLY:null;      // apples-to-apples
      const wAvg=f=>{let tS=0,tV=0;for(const s of storeData){if(s[f]!=null&&s.sales>0){tS+=s.sales;tV+=s[f]*s.sales;}}return tS>0?tV/tS:null;};
      const simAvg=f=>{const v=storeData.map(s=>s[f]).filter(v=>v!=null);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};
      // Issue #175: tpph/oepe were simAvg (a straight mean of each store's own ratio) — the
      // group ACTUAL belongs to the same Σ/Σ family metricRate already gives a single store;
      // metricRate/metricSumRatio already accept an array of locs, so passing the whole
      // group's loc list here gives the true cross-store Σnumerator/Σdenominator rollup
      // instead of weighting every store equally regardless of its hours/transaction volume.
      return{op:g.op,state:g.state,sups:g.sups,storeCount:g.locs.length,
        totSales,totLY,vsLY,
        laborPct:wAvg('laborPct'),tpph:metricRate(ds,g.locs,range,'tpph'),oepe:metricRate(ds,g.locs,range,'oepe'),
        otHrs:simAvg('otHrs'),cashOS:simAvg('cashOS'),
        baseFoodPct:wAvg('baseFoodPct'),totFoodPct:wAvg('totFoodPct'),
        stores:storeData};
    }).filter(g=>g.stores.some(s=>s.sales>0));
  },[range,opGroups,ds,settings]);

  const SORT_OPTS=[
    {id:'sales', l:'Sales',   fn:(a,b)=>b.totSales-a.totSales},
    {id:'vly',   l:'vs LY',   fn:(a,b)=>(b.vsLY||0)-(a.vsLY||0)},
    {id:'labor', l:'Labor %', fn:(a,b)=>(a.laborPct||99)-(b.laborPct||99)},
    {id:'food',  l:'Food %',  fn:(a,b)=>(b.baseFoodPct||0)-(a.baseFoodPct||0)},
    {id:'tpph',  l:'TPPH',    fn:(a,b)=>(b.tpph||0)-(a.tpph||0)},
    {id:'oepe',  l:'OEPE',    fn:(a,b)=>(a.oepe||9999)-(b.oepe||9999)},
  ];
  const sortedOps=uM(()=>{
    let ops=[...opStats];
    if(focusGroup!=='__all__') ops=ops.filter(o=>o.op===focusGroup);
    return ops.sort((SORT_OPTS.find(s=>s.id===sortMet)||SORT_OPTS[0]).fn);
  },[opStats,sortMet,focusGroup]);

  const hasFOB = uM(()=>opStats.some(o=>o.baseFoodPct!=null),[opStats]);

  // Formatting helpers
  const fPO=(v,d=2)=>v!=null?(v*100).toFixed(d)+'%':'—';
  const fNO=(v,d=2)=>v!=null?v.toFixed(d):'—';
  const lbCol=(pct,tgt)=>{if(!pct||!tgt)return'var(--text2)';const d=Math.abs(pct-tgt)*100;return d<=.5?'#10b981':d<=1.5?'#f59e0b':'#ef4444';};
  const tpCol=(v,tgt)=>{if(!v||!tgt)return'var(--text2)';return v>=tgt?'#10b981':v>=tgt*.9?'#f59e0b':'#ef4444';};
  const fcCol=(v,tgt)=>{if(!v)return'var(--text2)';if(!tgt)return v<0.30?'#10b981':v<0.33?'#f59e0b':'#ef4444';return v<=tgt?'#10b981':v<=tgt+0.005?'#f59e0b':'#ef4444';};
  const thS={padding:'5px 8px',fontSize:'8px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'};

  // ── No data guard (dispatch #156) ──
  // Was `!ds||!ds.loaded||opStats.length===0` — folding "nothing loaded at all" together with
  // "the currently-selected range resolves zero rows" blanked the ENTIRE panel (controls bar +
  // date inputs included) the instant "Custom" was clicked, since cStart/cEnd start empty and
  // opStats is gated `if(!range||!ds) return []`. Split, mirroring LaborAnalyticsPanel's
  // already-correct `hasData` pattern: this check is independent of range/selPeriod/opStats —
  // it only asks whether ANY of the underlying streams opStats actually reads from (directly,
  // via ds.fobRows/ds.qsrFobRows; or through autoFirstTotal/matchedVsLY/metricAvg/metricRate's
  // registered METRIC_SOURCES chains for sales/laborPct/tpph/oepe/otHrs/cashOSPct — see
  // engine/metric-source.js) are present at all. The "resolves to zero rows for THIS period"
  // case is handled below by the panel's own (previously unreachable) `sortedOps.length===0`
  // placeholder inside the results area, so the header/controls/date-inputs stay visible.
  const hasData = ds && (
    (ds.fobRows||[]).length>0 || (ds.qsrFobRows||[]).length>0 ||
    (ds.laborRows||[]).length>0 || (ds.ctrlRows||[]).length>0 ||
    (ds.qsrActSummaryRows||[]).length>0 || (ds.opsLaborRows||[]).length>0 ||
    (ds.glimpseRows||[]).length>0 || (ds.cashRows||[]).length>0
  );
  // route:true (dispatch #205, URL migration batch 2) — RoutePanelShell replaces this
  // component's own hand-rolled position:fixed/inset:0/rgba(0,0,0 backdrops (this empty-state
  // early return AND the main panel body below) + sheet + '✕' close button — same "two hand-
  // rolled backdrops under one component" shape FOBAnalysisPanel had under dispatch #188. Same
  // treatment as OperatorSummaryPanel's siblings in this batch (StoreOnePager/GradedVisitsPanel/
  // VisitReadinessPanel), and AttentionPanel/RankingView under dispatch #192.
  if(!hasData)
    return h(RoutePanelShell,{icon:groupIcon,title:'Org Summary',onBack:onClose,subtitle:h(InfoIcon,{articleKey:'operator_summary_guide'})},
      div({style:{textAlign:'center',color:'var(--text3)',padding:40}},
        div({style:{fontSize:40,marginBottom:12}},'📊'),
        div({style:{fontSize:'14px',fontWeight:700,color:'var(--text)',marginBottom:8}},'No Data Loaded'),
        div({style:{fontSize:'11px',marginBottom:16,lineHeight:1.6}},'Load an Operations Report or Labor Analysis.')));

  // route:true (dispatch #205, URL migration batch 2) — RoutePanelShell replaces this
  // component's own hand-rolled position:fixed/inset:0/rgba(0,0,0 backdrop + sheet + '✕' close
  // button (see the empty-state early return above for the other one this same panel hand-rolled).
  // The Controls bar (period/group/focus/sort) moves up to be the first body child —
  // RoutePanelShell has no subHeader slot, same treatment AttentionPanel's severity chips got
  // under dispatch #192.
  return h(RoutePanelShell,{
    icon:groupIcon,
    title:'Org Summary',
    subtitle:h('span',null,'Sales, labor, food cost & service by '+GROUP_OPTS.find(g=>g.id===groupBy).l.toLowerCase()+' · Expand rows for store detail',h(InfoIcon,{articleKey:'operator_summary_guide'})),
    onBack:onClose,
    headerExtra:
          h(ExportDropdown,{
            title:'District Summary (by '+GROUP_OPTS.find(g=>g.id===groupBy).l+') — '+curP.l,
            filename:'district_summary_'+groupBy+'_'+selPeriod+'_'+new Date().toISOString().slice(0,10),
            rows:sortedOps.map(op=>({
              Group:         op.op,
              Market:        op.state,
              Stores:        op.storeCount,
              'Sales':       op.totSales>0?f$(op.totSales):'—',
              'LY Sales':    op.totLY>0?f$(op.totLY):'—',
              'vs LY':       op.vsLY!=null?((op.vsLY>=0?'+':'')+((op.vsLY*100).toFixed(2))+'%'):'—',
              'Labor %':     op.laborPct!=null?((op.laborPct*100).toFixed(2)+'%'):'—',
              'Base Food %': op.baseFoodPct!=null?((op.baseFoodPct*100).toFixed(2)+'%'):'—',
              'Total Food %':op.totFoodPct!=null?((op.totFoodPct*100).toFixed(2)+'%'):'—',
              'TPPH':        op.tpph!=null?op.tpph.toFixed(2):'—',
              'OEPE (s)':    op.oepe?Math.round(op.oepe)+'s':'—',
              'OT/Day':      op.otHrs!=null?op.otHrs.toFixed(1):'—',
            })),
            extraHTML:(()=>{
              const thS='border:1px solid #ddd;padding:4px 8px;font-size:9px;text-transform:uppercase;letter-spacing:.3px;font-weight:700;background:#f5f5f7';
              const tdS='border:1px solid #e0e0e0;padding:4px 8px;font-size:10px';
              const tdSr=tdS+';text-align:right;font-family:monospace';
              return '<style>.op-card{margin-bottom:24px;border:1px solid #ddd;border-radius:8px;overflow:hidden}'+
                '.op-hdr{background:#f5f5f7;padding:8px 12px;font-weight:700;font-size:12px;border-bottom:1px solid #ddd}'+
                '.op-meta{font-size:10px;color:#666;font-weight:normal;margin-left:8px}</style>'+
              sortedOps.map(op=>
                '<div class="op-card"><div class="op-hdr">'+groupIcon+' '+op.op+
                ' <span class="op-meta">'+op.state+' · '+op.storeCount+' stores · Sales: '+f$(op.totSales)+
                (op.vsLY!=null?' · vs LY: '+(op.vsLY>=0?'+':'')+((op.vsLY*100).toFixed(2))+'%':'')+'</span></div>'+
                '<table style="width:100%;border-collapse:collapse">'+
                '<thead><tr>'+['Store','Sales','LY Sales','vs LY','Labor%','Tgt','Base Food','Tot Food','TPPH','OEPE','OT/Day'].map((h,i)=>
                  '<th style="'+thS+(i===0?';text-align:left':'')+'">'+h+'</th>').join('')+'</tr></thead>'+
                '<tbody>'+op.stores.filter(s=>s.sales>0).map((s,i)=>{
                  const vsLY=s.vsLY;   // matched-day (precomputed)
                  return '<tr style="background:'+(i%2?'#fafafa':'#fff')+'">'+
                    '<td style="'+tdS+';font-weight:600">'+s.storeName+'</td>'+
                    '<td style="'+tdSr+'">'+( s.sales>0?f$(s.sales):'—')+'</td>'+
                    '<td style="'+tdSr+';color:#666">'+( s.lySales>0?f$(s.lySales):'—')+'</td>'+
                    '<td style="'+tdSr+';color:'+(vsLY!=null?(vsLY>=0?'#10b981':'#ef4444'):'#999')+'">'+( vsLY!=null?((vsLY>=0?'+':'')+((vsLY*100).toFixed(2))+'%'):'—')+'</td>'+
                    '<td style="'+tdSr+'">'+( s.laborPct!=null?((s.laborPct*100).toFixed(2)+'%'):'—')+'</td>'+
                    '<td style="'+tdSr+';color:#999">'+( resolveLaborTarget(s.tgt)?((resolveLaborTarget(s.tgt)*100).toFixed(2)+'%'):'—')+'</td>'+
                    '<td style="'+tdSr+'">'+( s.baseFoodPct!=null?((s.baseFoodPct*100).toFixed(2)+'%'):'—')+'</td>'+
                    '<td style="'+tdSr+'">'+( s.totFoodPct!=null?((s.totFoodPct*100).toFixed(2)+'%'):'—')+'</td>'+
                    '<td style="'+tdSr+'">'+( s.tpph!=null?s.tpph.toFixed(2):'—')+'</td>'+
                    '<td style="'+tdSr+'">'+( s.oepe?Math.round(s.oepe)+'s':'—')+'</td>'+
                    '<td style="'+tdSr+'">'+( s.otHrs!=null?s.otHrs.toFixed(1):'—')+'</td>'+
                  '</tr>';
                }).join('')+
                '</tbody></table></div>'
              ).join('');
            })(),
          }),
  },

      // ── Controls bar (period · group-by · focus · sort) ────────────────────
      div({style:{flexShrink:0,borderBottom:'.5px solid var(--bdr)',background:'var(--surf)'}},
        // Row 1: Period
        div({style:{display:'flex',gap:3,padding:'7px 16px 6px',flexWrap:'wrap',alignItems:'center',borderBottom:'.5px solid var(--bdr)'}},
          span({style:{fontSize:'8px',color:'var(--text3)',marginRight:4,textTransform:'uppercase',letterSpacing:'.3px',flexShrink:0}},'Period:'),
          ...PERIODS.map(p=>p.id!=='custom'?
            btn({key:p.id,style:{padding:'3px 9px',borderRadius:99,border:'.5px solid '+(selPeriod===p.id?'rgba(245,158,11,.4)':'var(--bdr)'),background:selPeriod===p.id?'var(--adim)':'transparent',color:selPeriod===p.id?'var(--amber)':'var(--text2)',fontSize:'9.5px',cursor:'pointer'},onClick:()=>setSelPeriod(p.id)},p.l):
            btn({key:'custom',style:{padding:'3px 9px',borderRadius:99,border:'.5px solid '+(selPeriod==='custom'?'rgba(245,158,11,.4)':'var(--bdr)'),background:selPeriod==='custom'?'var(--adim)':'transparent',color:selPeriod==='custom'?'var(--amber)':'var(--text2)',fontSize:'9.5px',cursor:'pointer'},onClick:()=>setSelPeriod('custom')},'Custom')
          ),
          selPeriod==='custom'&&React.createElement(React.Fragment,null,
            h('input',{type:'date',value:cStart,onChange:e=>setCStart(e.target.value),style:{marginLeft:6,background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'9.5px',padding:'2px 6px',colorScheme:'dark'}}),
            span({style:{fontSize:'9px',color:'var(--text3)',margin:'0 3px'}},'→'),
            h('input',{type:'date',value:cEnd,onChange:e=>setCEnd(e.target.value),style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'9.5px',padding:'2px 6px',colorScheme:'dark'}})
          )
        ),
        // Row 2: Group by + Focus + Sort
        div({style:{display:'flex',gap:12,padding:'6px 16px 7px',flexWrap:'wrap',alignItems:'center'}},
          div({style:{display:'flex',gap:3,alignItems:'center'}},
            span({style:{fontSize:'8px',color:'var(--text3)',marginRight:4,textTransform:'uppercase',letterSpacing:'.3px',flexShrink:0}},'Group:'),
            ...GROUP_OPTS.map(g=>btn({key:g.id,
              style:{padding:'3px 9px',borderRadius:99,border:'.5px solid '+(groupBy===g.id?'rgba(96,165,250,.4)':'var(--bdr)'),
                background:groupBy===g.id?'rgba(96,165,250,.12)':'transparent',
                color:groupBy===g.id?'#60a5fa':'var(--text2)',fontSize:'9.5px',cursor:'pointer'},
              onClick:()=>{ setGroupBy(g.id); setFocusGroup('__all__'); setExpanded({}); }},g.l))
          ),
          div({style:{display:'flex',gap:3,alignItems:'center'}},
            span({style:{fontSize:'8px',color:'var(--text3)',marginRight:4,textTransform:'uppercase',letterSpacing:'.3px',flexShrink:0}},'Focus:'),
            h('select',{value:focusGroup,onChange:e=>setFocusGroup(e.target.value),
              style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:focusGroup==='__all__'?'var(--text2)':'var(--amber)',
                fontSize:'9.5px',padding:'3px 8px',cursor:'pointer',colorScheme:'dark',maxWidth:200}},
              h('option',{value:'__all__'},'All Groups'),
              ...opGroups.map(g=>h('option',{key:g.op,value:g.op},g.op))
            )
          ),
          div({style:{display:'flex',gap:3,alignItems:'center',marginLeft:'auto'}},
            span({style:{fontSize:'8px',color:'var(--text3)',marginRight:4,flexShrink:0}},'Sort:'),
            ...SORT_OPTS.filter(s=>s.id!=='food'||hasFOB).map(s=>btn({key:s.id,
              style:{padding:'3px 9px',borderRadius:'var(--r)',border:'.5px solid '+(sortMet===s.id?'rgba(245,158,11,.4)':'var(--bdr)'),background:sortMet===s.id?'var(--adim)':'transparent',color:sortMet===s.id?'var(--amber)':'var(--text2)',fontSize:'9.5px',cursor:'pointer'},
              onClick:()=>setSortMet(s.id)},s.l+(sortMet===s.id?' ↓':'')))
          )
        )
      ),

      // ── Group cards ────────────────────────────────────────────────────────
      div({style:{flex:1,overflowY:'auto',padding:'12px 16px 40px'}},
        sortedOps.length===0?div({style:{color:'var(--text3)',textAlign:'center',padding:40,fontSize:'11px'}},'No data for selected period.'):
        sortedOps.map((op)=>{
          const isExp=!!expanded[op.op];
          // Issue #175: op.tpph/op.oepe are now the group's true Σ/Σ rollup (metricRate over
          // g.locs, above), so the target must be weighted the same way — by each store's
          // own contribution to that Σ/Σ (tpphWeight/oepeWeight = metricSumRatio's denSum,
          // i.e. Σhours / ΣdtTransCnt), not an unweighted per-store mean. Mirrors
          // weightedLaborTarget's reasoning for tLabor exactly, just generalized (tTpph/
          // tOepe aren't labor%, so resolveLaborTarget doesn't apply — see weightedTarget).
          const distTgt=op.stores.length?{
            tLabor:weightedLaborTarget(op.stores,'sales'),
            tTpph: weightedTarget(op.stores,'tTpph','tpphWeight'),
            tOepe: weightedTarget(op.stores,'tOepe','oepeWeight'),
          }:{};
          return div({key:op.op,style:{marginBottom:10,border:'.5px solid var(--bdr)',borderRadius:'var(--rl)',overflow:'hidden'}},
            // Summary bar
            div({style:{background:'var(--surf2)',padding:'10px 14px',cursor:'pointer',
              display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'},
              onClick:()=>setExpanded(p=>({...p,[op.op]:!p[op.op]}))},
              div({style:{minWidth:180,flexShrink:0}},
                div({style:{fontSize:'12px',fontWeight:800,color:'var(--text)'}},groupIcon+' '+op.op),
                div({style:{fontSize:'8.5px',color:'var(--text3)',marginTop:2}},
                  op.storeCount+' stores · '+op.state+
                  (groupBy==='operator'&&op.sups?' · '+op.sups:
                   groupBy==='patch'&&op.ops?' · '+op.ops:''))
              ),
              div({style:{display:'flex',gap:10,flex:1,flexWrap:'wrap',justifyContent:'flex-end',alignItems:'center'}},
                ...[
                  {l:'Sales',      v:op.totSales>0?f$(op.totSales):'—',                   col:'var(--text)'},
                  {l:'vs LY',      v:op.vsLY!=null?(op.vsLY>=0?'+':'')+fPO(op.vsLY):'—',  col:op.vsLY!=null?(op.vsLY>=0?'#10b981':'#ef4444'):'var(--text3)'},
                  {l:'LY Sales',   v:op.totLY>0?f$(op.totLY):'—',                         col:'var(--text3)'},
                  {l:'Labor %',    v:fPO(op.laborPct),                                      col:lbCol(op.laborPct,resolveLaborTarget(distTgt))},
                  ...(hasFOB?[
                    {l:'Base Food', v:fPO(op.baseFoodPct),                                  col:fcCol(op.baseFoodPct,null)},
                    {l:'Tot Food',  v:fPO(op.totFoodPct),                                   col:fcCol(op.totFoodPct,null)},
                  ]:[]),
                  {l:'TPPH',       v:fNO(op.tpph),                                          col:tpCol(op.tpph,distTgt.tTpph)},
                  {l:'OEPE',       v:op.oepe?Math.round(op.oepe)+'s':'—',                   col:op.oepe&&distTgt.tOepe?(op.oepe<=distTgt.tOepe?'#10b981':'#f97316'):'var(--text2)'},
                  {l:'OT/Day',     v:op.otHrs!=null?fNO(op.otHrs,1):'—',                   col:op.otHrs!=null?(op.otHrs<=2?'#10b981':op.otHrs<=4?'#f59e0b':'#ef4444'):'var(--text2)'},
                ].map((k,i)=>div({key:i,style:{textAlign:'center',minWidth:55}},
                  div({style:{fontSize:'7px',textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',marginBottom:1}},k.l),
                  div({style:{fontSize:'12px',fontFamily:'var(--mono)',fontWeight:700,color:k.col}},k.v)
                ))
              ),
              span({style:{fontSize:'12px',color:'var(--text3)',flexShrink:0}},isExp?'▲':'▼')
            ),
            // Store detail table (expanded)
            isExp&&div({style:{overflowX:'auto'}},
              h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9px',minWidth:hasFOB?900:760}},
                h('thead',null,h('tr',null,
                  ...[['Store','left'],['Sales','right'],['LY Sales','right'],['vs LY','right'],
                    ['Labor%','right'],['Tgt','right'],
                    ...(hasFOB?[['Base Food','right'],['Tot Food','right']]:[]),
                    ['TPPH','right'],['OEPE','right'],['OT/Day','right'],['Days','right']]
                  .map((c,i)=>th({key:i,style:{...thS,textAlign:c[1],paddingLeft:i===0?14:8}},c[0]))
                )),
                h('tbody',null,...op.stores.filter(s=>s.sales>0).map((s,i)=>{
                  const vsLY=s.vsLY;   // matched-day (precomputed)
                  return tr({key:s.loc,style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
                    td({style:{padding:'4px 8px 4px 14px',fontWeight:600,color:'var(--amber)',whiteSpace:'nowrap',fontSize:'8.5px'}},s.storeName),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:'var(--text2)'}},s.sales>0?f$(s.sales):'—'),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8.5px'}},s.lySales>0?f$(s.lySales):'—'),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:vsLY!=null?(vsLY>=0?'#10b981':'#ef4444'):'var(--text3)',fontSize:'8.5px',fontWeight:700}},vsLY!=null?(vsLY>=0?'+':'')+fPO(vsLY):'—'),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:lbCol(s.laborPct,resolveLaborTarget(s.tgt))}},fPO(s.laborPct)),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8.5px'}},resolveLaborTarget(s.tgt)?fPO(resolveLaborTarget(s.tgt)):'—'),
                    ...(hasFOB?[
                      td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:fcCol(s.baseFoodPct,null)}},fPO(s.baseFoodPct)),
                      td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:fcCol(s.totFoodPct,null)}},fPO(s.totFoodPct)),
                    ]:[]),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:tpCol(s.tpph,s.tgt.tTpph)}},fNO(s.tpph)),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:s.oepe&&s.tgt.tOepe?(s.oepe<=s.tgt.tOepe?'#10b981':'#f97316'):'var(--text2)'}},s.oepe?Math.round(s.oepe)+'s':'—'),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:s.otHrs!=null?(s.otHrs<=2?'#10b981':s.otHrs<=4?'#f59e0b':'#ef4444'):'var(--text2)'}},s.otHrs!=null?fNO(s.otHrs,1):'—'),
                    td({style:{padding:'4px 8px',textAlign:'right',color:'var(--text3)'}},s.days)
                  );
                }))
              )
            )
          );
        })
      )
  );
}

// ── end OperatorSummaryPanel ─────────────────────────────────────────────────

function LaborAnalyticsPanel({stores, ds, settings, onClose, embedded, userRole, isDeveloper}) {
  const {useState:uSt,useMemo:uM} = React;
  const allLocs = uM(()=>(stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc),[stores]);
  const okLocs  = uM(()=>allLocs.filter(l=>(INV_ORG_COORDS[l]||{}).state==='OK'),[allLocs]);
  const flLocs  = uM(()=>allLocs.filter(l=>(INV_ORG_COORDS[l]||{}).state==='FL'),[allLocs]);

  const [selPeriod,setSelPeriod] = uSt('4wk');
  const [cStart,   setCStart]    = uSt('');
  const [cEnd,     setCEnd]      = uSt('');
  const [selLoc,   setSelLoc]    = uSt('all');
  // Arbitrary multi-store selection (owner ask, 2026-11-02) -- parallel to `selLoc`'s existing
  // 'all'|'ok'|'fl'|loc string shape, same pattern labor-analysis.js/skills-matrix.js/
  // dt-speedofservice.js/graded-visits.js use. Non-null overrides `selLoc`.
  const [multiLocs, setMultiLocs] = uSt(null);
  const customGroups = useCustomLocationGroups();
  const [tab,      setTab]       = uSt('overview');
  const [sortMet,  setSortMet]   = uSt('laborPct');
  const [sortDir,  setSortDir]   = uSt(1);

  const today = new Date();
  const addDx = (d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x;};
  // Trailing windows end on the last CLOSED business day, not literal "today" — see the
  // matching comment in the sibling PERIODS array above.
  const lastClosed = lastClosedBusinessDay();

  const PERIODS = [
    // sodOf() normalizes start to midnight local time so the start day's rows
    // (stored at noon UTC) are never excluded by a time-of-day mismatch.
    // Offset is (n-1) so that n calendar days are always returned:
    //   sodOf(addDx(lastClosed,-13)) = midnight 13 days before lastClosed → lastClosed = 14 days ✓
    {id:'2wk',  l:'2 Wk',   fn:()=>({s:sodOf(addDx(lastClosed,-13)),  e:lastClosed})},
    {id:'4wk',  l:'4 Wk',   fn:()=>({s:sodOf(addDx(lastClosed,-27)),  e:lastClosed})},
    {id:'6wk',  l:'6 Wk',   fn:()=>({s:sodOf(addDx(lastClosed,-41)),  e:lastClosed})},
    {id:'mtd',  l:'MTD',    fn:()=>({s:new Date(today.getFullYear(),today.getMonth(),1), e:lastClosed})},
    {id:'lm',   l:'Last Mo',fn:()=>({s:new Date(today.getFullYear(),today.getMonth()-1,1), e:new Date(today.getFullYear(),today.getMonth(),0)})},
    {id:'3m',   l:'3 Mo',   fn:()=>({s:sodOf(addDx(lastClosed,-89)),  e:lastClosed})},
    {id:'6m',   l:'6 Mo',   fn:()=>({s:sodOf(addDx(lastClosed,-179)), e:lastClosed})},
    {id:'ytd',  l:'YTD',    fn:()=>({s:new Date(today.getFullYear(),0,1), e:lastClosed})},
    {id:'ly',   l:'Last Yr',fn:()=>({s:new Date(today.getFullYear()-1,0,1), e:new Date(today.getFullYear()-1,11,31)})},
    {id:'custom',l:'Custom',fn:()=>({s:cStart?new Date(cStart+'T00:00:00'):null, e:cEnd?new Date(cEnd+'T00:00:00'):null})},
  ];
  const curP  = PERIODS.find(p=>p.id===selPeriod)||PERIODS[1];
  const range = uM(()=>{const r=curP.fn();return(r.s&&r.e&&!isNaN(r.s)&&!isNaN(r.e)&&r.s<=r.e)?r:null;},[selPeriod,cStart,cEnd]);

  const activeLocs = uM(()=>{
    if(multiLocs) return allLocs.filter(l=>multiLocs.includes(l));
    if(selLoc==='all') return allLocs;
    if(selLoc==='ok')  return okLocs;
    if(selLoc==='fl')  return flLocs;
    return allLocs.includes(selLoc)?[selLoc]:[];
  },[selLoc,multiLocs,allLocs,okLocs,flLocs]);

  // ── Per-location stats ──
  const locStats = uM(()=>{
    if(!range||!ds) return [];
    const _sum =(rows,f)=>{const v=rows.map(r=>r[f]).filter(v=>v!=null&&!isNaN(v));return v.length?v.reduce((a,b)=>a+b,0):0;};
    return activeLocs.map(loc=>{
      const tgt=tolMergedTarget(ds,loc,settings);
      // lRows: daily labor rows — correct source for day count and sales totals
      const lRows=(ds.laborRows||[]).filter(r=>r.date>=range.s&&r.date<=range.e&&r.sales>0&&String(r.loc)===loc);
      // cRows: ctrlRows from Operations Report Controls sheet OR Shift Mgr Summary.
      // CRITICAL: parseCtrlData (Operations Report) pushes NO sales field, so r.sales>0
      // is always false for those rows. Remove sales filter here — gate by date+loc only.
      const cRows=(ds.ctrlRows||[]).filter(r=>r.date>=range.s&&r.date<=range.e&&String(r.loc)===loc);
      // ── Period length from date range (calendar days the user selected) ──────
      // Using rangeDays for "days" ensures "2 Wk" always shows 14, "4 Wk" shows 28, etc.
      // regardless of how many rows happen to be in the loaded data files.
      const rangeDays = Math.max(1, Math.floor((range.e.getTime()-range.s.getTime())/86400000)+1);
      // Day count for display = calendar days in range
      const days       = rangeDays;
      // ── Rate/percentage metrics ─────────────────────────────────────────────
      // laborPct/tpph route through metric-source.js's auto-first per-day resolver
      // (2026-08-05) — both already had a registered ctrlRows→glimpseRows→laborRows/DAR
      // fallback chain (used elsewhere, e.g. analytics.js's ctrlSec) that this panel wasn't
      // using, so it went stale/blank whenever neither manual upload covered the range even
      // though real auto data existed. avgRate/otHrs/actHrs/actVsNeed now migrated too
      // (#324) — same gap, same fix, once #323 landed the auto stream (opsLaborRows) these
      // actually resolve against. avgRate is a DERIVED metric (metric-source.js:280,
      // laborPct×sales÷actHrs); otHrs/actVsNeed are mode:'any' (0/negative are legitimate,
      // not "missing").
      const laborPct  = metricAvg(ds,loc,range,'laborPct');
      // tpph via metricRate, not metricAvg (dispatch #155) — same PERIODS shape as
      // OperatorSummaryPanel above (every entry ends on lastClosed except 'custom', which
      // lets the user pick today as the end date).
      const tpph      = metricRate(ds,loc,range,'tpph');
      // Issue #175: same weight basis as OperatorSummaryPanel's tpphWeight — Σhours
      // (metricSumRatio's denSum for 'tpph'), the exact denominator this store's own tpph
      // ratio above was summed over. 0 (and so excluded by weightedTarget) when the ratio
      // fell back to metricAvg (no day resolved both legs).
      const tpphWeight = metricSumRatio(ds,loc,range,'tpph')?.denSum || 0;
      const avgRate   = metricAvg(ds,loc,range,'avgRate');
      const actVsNeed = metricAvg(ds,loc,range,'actVsNeed');
      const otHrs     = metricAvg(ds,loc,range,'otHrs');
      const actHrs    = metricAvg(ds,loc,range,'actHrs');
      // salaryMgrHrs is a registered metric (metric-source.js:232, mode:'pos',
      // schedRows→ctrlRows) — migrated to match. crewHrs was the one metric left on the raw
      // manual read with no registry entry ("no auto source registered, opsLaborRows
      // included" — true when #324 wrote that comment). Closed 2026-09-13: opsLaborRows
      // already carries crewLaborHours (metric-source.js's own comment on the new chain),
      // so crewHrs now migrates the same way otHrs/actVsNeed/avgRate already did above.
      const salMgrHrs = metricAvg(ds,loc,range,'salaryMgrHrs');
      const crewHrs   = metricAvg(ds,loc,range,'crewHrs');
      // OT cost: was hrs×0.5×rate estimated (otCostEst) because the real dollar figure was
      // unreliable — #324 measured it directly before deciding whether that's still true:
      // 1647/1647 (100%) of qsr_labor_summary rows over the trailing 60 days carry a real,
      // non-null over_time_total_dollars across all 27 stores, post-#323's backfill. With
      // the real figure reliably present, the estimate (and its "~" approximation flag)
      // retires outright rather than staying as a needless fallback. otCost is a PERIOD
      // TOTAL (unlike otHrs, a daily average) — metricAvg returns a mean, so sum the daily
      // series directly instead. This preserves #309's null-vs-zero fix: null only when NO
      // day in range resolved a value (missing), never when every resolved day's OT was a
      // genuine $0 — do not touch that guard, only the sourcing underneath it.
      const otSeries = metricSeries(ds,loc,range,'otDollar');
      const otDays   = Object.keys(otSeries);
      const otCost   = otDays.length ? otDays.reduce((a,dk)=>a+otSeries[dk],0) : null;
      // Sales — same period-total-from-daily-series idiom as otCost above. 'sales' already
      // has a registered auto-first chain (qsrActSummaryRows.sales/allNetSales → laborRows),
      // so summing it here instead of raw lRows is the same fix as every metric above, not a
      // new mechanism. Kept as a $ total (not null) when no day resolves, matching _sum's
      // original zero-not-null contract — nothing downstream (district wA weighting, the
      // table's $K display) was written to expect null here.
      const salesSeries = metricSeries(ds,loc,range,'sales');
      const totalSales  = Object.keys(salesSeries).length
        ? Object.values(salesSeries).reduce((a,b)=>a+b,0) : _sum(lRows,'sales');
      // ── Store inclusion ─────────────────────────────────────────────────────
      // Dispatch #68 (measured live, 2026-08-22): manual labor_rows/ctrl_rows have been
      // EMPTY district-wide for 28+ days (0/27 stores) while the auto DAR + opsLaborRows
      // streams cover all 27 — so the OLD gate here (lRows/cRows presence only) was
      // dropping every single store from the default 4-week view, even though every rate
      // metric above already resolves via metric-source.js's auto-first chains. Same
      // "auto chain exists, inclusion gate never checks it" bug class as #64 (Visit
      // Readiness). Include a store if EITHER the legacy manual rows exist OR any migrated
      // metric actually resolved for it — crewHrs joined the rest of this list 2026-09-13
      // once it got its own auto chain (metric-source.js); every metric checked here now has
      // one.
      const hasAnyMetric = [laborPct,tpph,avgRate,actVsNeed,otHrs,actHrs,salMgrHrs,otCost,crewHrs]
        .some(v=>v!=null) || totalSales>0;
      if(!lRows.length&&!cRows.length&&!hasAnyMetric) return null;
      return{loc,days,laborPct,tpph,tpphWeight,otHrs,avgRate,actVsNeed,actHrs,crewHrs,salMgrHrs,
        otCost,totalSales,tgt,
        storeName:loc+' — '+(STORE_NAMES[loc]||loc)};
    }).filter(Boolean);
  },[range,activeLocs,ds,settings]);

  // ── District weighted aggregates ──
  const dist = uM(()=>{
    if(!locStats.length) return null;
    const wA=f=>{let tS=0,tV=0,n=0;locStats.forEach(s=>{if(s[f]!=null&&s.totalSales>0){tS+=s.totalSales;tV+=s[f]*s.totalSales;n++;}});return n&&tS>0?tV/tS:null;};
    const sA=f=>{const v=locStats.map(s=>s[f]).filter(v=>v!=null);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};
    // Issue #175: district tpph is now the true Σhours-weighted rollup (metricRate over every
    // included store's loc), not a straight mean of each store's own ratio — same fix as
    // OperatorSummaryPanel's group tpph above, same reasoning.
    return{laborPct:wA('laborPct'),tpph:metricRate(ds,locStats.map(s=>s.loc),range,'tpph'),otHrs:sA('otHrs'),avgRate:sA('avgRate'),actVsNeed:sA('actVsNeed'),
      otCost:locStats.reduce((a,s)=>a+(s.otCost||0),0),
      // #303: otCost sums s.otCost||0, which is correct for a SUM (a store with no data
      // contributes 0, same as a store with genuine $0 OT) but loses the "every store's data
      // was missing" signal once summed -- the district tile below had no guard at all and
      // showed "$0" whenever every store's otCost happened to be null. otCostKnown tracks
      // whether at least one store actually had a real reading.
      otCostKnown:locStats.some(s=>s.otCost!=null),
      totalSales:locStats.reduce((a,s)=>a+(s.totalSales||0),0),
      storeCount:locStats.length};
  },[locStats,ds,range]);

  // ── Planning vs Execution split (#210) ──────────────────────────────────
  // Always the latest COMPLETE Wed-Tue pay week per store — independent of this panel's own
  // flexible period selector, since the split is inherently a pay-week construct (mixing a
  // trailing N-day window with paid hours produces a labor % that is wrong and does not look
  // wrong — the issue's own caution). Reads ds.qsrActSummaryRows directly rather than through
  // metric-source.js: this is a correlated TRIPLET decomposition (needed/scheduled/actual
  // must all come from the same rows to stay internally consistent), not an independent
  // per-metric scalar with a fallback chain.
  const splitData = uM(()=>{
    if(!ds) return {byLoc:{}, summary:null};
    const rows=(ds.qsrActSummaryRows||[]).filter(r=>activeLocs.includes(String(r.loc)));
    const weeks=computeLaborGapSplit(rows);
    const byLoc=latestCompleteWeekByStore(weeks);
    const summary=laborGapSplitSummary(Object.values(byLoc));
    return {byLoc, summary};
  },[ds,activeLocs]);

  // ── District avg targets ── Derived from locStats (already has totalSales + tgt per loc)
  // rather than activeLocs/settings directly, since weightedLaborTarget's weight has to come
  // from the same per-store sales figure dist.laborPct (wA, above) used. Issue #175: dist.tpph
  // above is now the true Σhours-weighted rollup, so tTpph is weighted the same way — by each
  // store's own tpphWeight (Σhours, the exact basis dist.tpph was summed over) — instead of
  // the unweighted per-store mean this used to be (which matched the old unweighted dist.tpph,
  // but not the fixed one).
  const distTgt = uM(()=>{
    if(!locStats.length) return{tLabor:0,tTpph:0};
    return{tLabor:weightedLaborTarget(locStats,'totalSales'), tTpph:weightedTarget(locStats,'tTpph','tpphWeight')};
  },[locStats]);

  // ── DOW breakdown ──
  const DOW_N=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const dowStats = uM(()=>{
    if(!range||!ds) return [];
    // count: still from raw lRows — this column means "how many manually-uploaded daily
    // rows landed on this weekday", a manual-coverage diagnostic, not a metric value, so it
    // is deliberately NOT routed through the auto-first resolver.
    const all=(ds.laborRows||[]).filter(r=>r.date>=range.s&&r.date<=range.e&&r.sales>0&&activeLocs.includes(String(r.loc)));
    // laborPct/tpph/otHrs/actVsNeed all bucketed from metricSeries's auto-first per-day
    // values (2026-08-05 laborPct/tpph; dispatch #68 otHrs/actVsNeed) instead of raw
    // laborRows — metricAvg itself wants one contiguous range, but its underlying per-day
    // resolver works fine bucketed by weekday after the fact. Both otHrs and actVsNeed
    // already had a registered METRIC_SOURCES chain (mode:'any' — 0/negative are real, not
    // missing) that this DOW breakdown wasn't using; a comment here previously claimed
    // actVsNeed "has no METRIC_SOURCES entry yet", which was stale by the time it was
    // written (verified against metric-source.js before touching this — the chain has
    // existed since #64's era) and is exactly the kind of unrechecked assumption dispatch
    // #68 exists to close.
    const byDow={}; for(let d=0;d<7;d++) byDow[d]={laborPct:[],tpph:[],otHrs:[],actVsNeed:[]};
    for(const loc of activeLocs){
      const lp=metricSeries(ds,loc,range,'laborPct'), tp=metricSeries(ds,loc,range,'tpph');
      const oh=metricSeries(ds,loc,range,'otHrs'), av=metricSeries(ds,loc,range,'actVsNeed');
      for(const dk in lp) byDow[new Date(dk+'T00:00:00').getDay()].laborPct.push(lp[dk]);
      for(const dk in tp) byDow[new Date(dk+'T00:00:00').getDay()].tpph.push(tp[dk]);
      for(const dk in oh) byDow[new Date(dk+'T00:00:00').getDay()].otHrs.push(oh[dk]);
      for(const dk in av) byDow[new Date(dk+'T00:00:00').getDay()].actVsNeed.push(av[dk]);
    }
    const mean=arr=>arr.length?arr.reduce((a,b)=>a+b,0)/arr.length:null;
    return DOW_N.map((name,dow)=>{
      const rows=all.filter(r=>new Date(r.date).getDay()===dow);
      return{name,dow,count:rows.length,laborPct:mean(byDow[dow].laborPct),tpph:mean(byDow[dow].tpph),otHrs:mean(byDow[dow].otHrs),actVsNeed:mean(byDow[dow].actVsNeed)};
    });
  },[range,activeLocs,ds]);

  // ── 6-week rolling trend (weekly buckets) ──
  const trendData = uM(()=>{
    if(!ds) return [];
    const weeks=[];
    for(let w=5;w>=0;w--){
      const wEnd=addDx(today,-w*7), wStart=addDx(wEnd,-7);
      // laborPct/tpph/otHrs/actVsNeed all auto-first via metricAvg — each weekly bucket IS a
      // contiguous range, unlike the DOW breakdown above, so metricAvg applies directly.
      // actVsNeed already had a registered METRIC_SOURCES chain; a comment here previously
      // claimed otherwise (stale by the time it was written — see dowStats's matching note,
      // dispatch #68) and kept this on a manual-only lRows average despite the chain existing.
      const wr={s:wStart,e:addDx(wEnd,-1)};
      weeks.push({label:wEnd.toLocaleDateString('en-US',{month:'short',day:'numeric'}),laborPct:metricAvg(ds,activeLocs,wr,'laborPct'),tpph:metricAvg(ds,activeLocs,wr,'tpph'),otHrs:metricAvg(ds,activeLocs,wr,'otHrs'),actVsNeed:metricAvg(ds,activeLocs,wr,'actVsNeed')});
    }
    return weeks;
  },[activeLocs,ds]);

  // ── Formatters ──
  const pFmtL = (v,d=2)=>v!=null?(v*100).toFixed(d)+'%':'—';
  const nFmtL = (v,d=2)=>v!=null?v.toFixed(d):'—';
  const avnFmt= v=>v!=null?((v>0?'+':'')+v.toFixed(0)+' hrs'):'—';

  // ── Color helpers ──
  const lbCol=(pct,tgt)=>{if(pct==null||!tgt)return'var(--text2)';const d=Math.abs(pct-tgt)*100;return d<=(settings.laborGreenPct||0.5)?'#10b981':d<=(settings.laborYellowPct||1.5)?'#f59e0b':'#ef4444';};
  const tpCol=(v,tgt)=>{if(!v||!tgt)return'var(--text2)';return v>=tgt?'#10b981':v>=tgt*.9?'#f59e0b':'#ef4444';};
  const otCol=v=>{if(v==null)return'var(--text2)';return v<=2?'#10b981':v<=4?'#f59e0b':'#ef4444';};
  const avCol=v=>{if(v==null)return'var(--text2)';return Math.abs(v)<=30?'#10b981':Math.abs(v)<=60?'#f59e0b':'#ef4444';};

  // ── Rank metric definitions ──
  const RANK_MET=[
    {id:'laborPct', l:'Labor %',     lB:true,  fmt:s=>pFmtL(s.laborPct),          col:s=>lbCol(s.laborPct,resolveLaborTarget(s.tgt))},
    {id:'tpph',     l:'TPPH',        lB:false, fmt:s=>nFmtL(s.tpph),              col:s=>tpCol(s.tpph,s.tgt.tTpph)},
    {id:'otHrs',    l:'OT Hrs/Day',  lB:true,  fmt:s=>nFmtL(s.otHrs,1),           col:s=>otCol(s.otHrs)},
    {id:'actVsNeed',l:'Act vs Need', lB:null,  fmt:s=>avnFmt(s.actVsNeed),         col:s=>avCol(s.actVsNeed)},
    {id:'avgRate',  l:'AROP',        lB:null,  fmt:s=>s.avgRate?'$'+nFmtL(s.avgRate,2):'—', col:()=>'var(--text2)'},
    {id:'actHrs',   l:'Act Hrs/Day', lB:null,  fmt:s=>nFmtL(s.actHrs,1),          col:()=>'var(--text2)'},
    {id:'otCost',   l:'OT Cost',     lB:true,  fmt:s=>s.otCost>0?f$(s.otCost):'—', col:s=>s.otCost>500?'#ef4444':s.otCost>100?'#f59e0b':'#10b981'},
  ];
  const curMet=RANK_MET.find(m=>m.id===sortMet)||RANK_MET[0];
  const rankSorted=uM(()=>[...locStats].sort((a,b)=>{
    const va=a[sortMet],vb=b[sortMet];
    if(va==null&&vb==null)return 0;if(va==null)return 1;if(vb==null)return-1;
    const nat=curMet.lB===false?-1:1;
    return(va-vb)*nat*sortDir;
  }),[locStats,sortMet,sortDir,curMet]);

  const thSL={padding:'5px 8px',fontSize:'8px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'};

  // ── No data guard ──
  // Dispatch #68: was manual-only (laborRows/ctrlRows), so a district with real auto DAR/
  // opsLabor coverage but zero manual uploads (measured live 2026-08-22 — the district's
  // actual current state) hit this dead-end "No Labor Data Loaded" screen instead of the
  // per-period "no data for this range" state locStats already handles correctly below.
  const hasData=ds&&((ds.laborRows||[]).length>0||(ds.ctrlRows||[]).length>0
    ||(ds.qsrActSummaryRows||[]).length>0||(ds.opsLaborRows||[]).length>0);
  if(!hasData)return div({style:embedded?{position:'relative',flex:1,minHeight:0,display:'flex',alignItems:'center',justifyContent:'center'}:{position:'fixed',inset:0,background:'rgba(0,0,0,.85)',zIndex:450,display:'flex',alignItems:'center',justifyContent:'center'}},
    div({style:{textAlign:'center',color:'var(--text3)',padding:40}},
      div({style:{fontSize:40,marginBottom:12}},'👷'),
      div({style:{fontSize:'14px',fontWeight:700,color:'var(--text)',marginBottom:8}},'No Labor Data Loaded'),
      div({style:{fontSize:'11px',marginBottom:16,lineHeight:1.6}},'Load a Labor Analysis or Operations Report to populate this dashboard.'),
      !embedded&&btn({className:'btn btn-sm',onClick:onClose},'✕')));

  // ── KPI cards ──
  const kpiCards=()=>{
    if(!dist) return null;
    const labDiffPP=dist.laborPct&&resolveLaborTarget(distTgt)?(dist.laborPct-resolveLaborTarget(distTgt))*100:null;
    const cards=[
      {l:'Labor %',      v:pFmtL(dist.laborPct),
       sub:resolveLaborTarget(distTgt)?(labDiffPP!=null?(labDiffPP>0?'▲ ':'▼ ')+Math.abs(labDiffPP).toFixed(2)+'% vs '+pFmtL(resolveLaborTarget(distTgt))+' target':'—'):'No target set',
       col:lbCol(dist.laborPct,resolveLaborTarget(distTgt)),
       bg:labDiffPP!=null&&labDiffPP>(settings.laborYellowPct||1.5)?'rgba(239,68,68,.06)':labDiffPP!=null&&labDiffPP>(settings.laborGreenPct||0.5)?'rgba(245,158,11,.06)':'rgba(16,185,129,.06)'},
      {l:'TPPH',         v:nFmtL(dist.tpph),
       sub:distTgt.tTpph?'Target: '+nFmtL(distTgt.tTpph,1):'No target set',
       col:tpCol(dist.tpph,distTgt.tTpph), bg:'var(--surf2)'},
      {l:'OT Hrs / Day', v:nFmtL(dist.otHrs,1),
       sub:'District avg  ·  Target: ≤ 2.0 hrs',
       col:otCol(dist.otHrs),
       bg:(dist.otHrs||0)>4?'rgba(239,68,68,.06)':(dist.otHrs||0)>2?'rgba(245,158,11,.06)':'rgba(16,185,129,.06)'},
      {l:'Act vs Need',  v:avnFmt(dist.actVsNeed),
       sub:'+ overstaffed  ·  − understaffed',
       col:avCol(dist.actVsNeed), bg:'var(--surf2)'},
      {l:'OT Cost (Period)',v:dist.otCostKnown?f$(dist.otCost):'—', // #303: was unconditional f$(dist.otCost), showed "$0" when every store's input was missing
       sub:(dist.avgRate?'$'+nFmtL(dist.avgRate,2)+'/hr AROP  ·  ':'')+(dist.storeCount)+' locations',
       col:dist.otCost>5000?'#ef4444':dist.otCost>1000?'#f59e0b':'#a5b4fc',
       bg:'rgba(165,180,252,.04)'},
    ];
    return div({style:{display:'flex',gap:8,padding:'10px 16px',flexWrap:'wrap',borderBottom:'.5px solid var(--bdr)',flexShrink:0,background:'var(--surf2)'}},
      ...cards.map((k,i)=>div({key:i,style:{flex:'1 1 130px',minWidth:130,background:k.bg,border:'.5px solid var(--bdr)',borderRadius:6,padding:'8px 12px'}},
        div({style:{fontSize:'8px',textTransform:'uppercase',letterSpacing:'.5px',color:'var(--text3)',marginBottom:2}},k.l),
        div({style:{fontSize:'15px',fontFamily:'var(--mono)',fontWeight:700,color:k.col}},k.v),
        div({style:{fontSize:'8px',color:'var(--text3)',marginTop:2}},k.sub)
      ))
    );
  };

  // ── Period pill bar ──
  const periodBar=div({style:{display:'flex',gap:3,padding:'7px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,background:'var(--surf)',flexWrap:'wrap',alignItems:'center'}},
    span({style:{fontSize:'8px',color:'var(--text3)',marginRight:4,textTransform:'uppercase',letterSpacing:'.3px'}},'Period:'),
    ...PERIODS.map(p=>p.id!=='custom'?
      btn({key:p.id,style:{padding:'3px 9px',borderRadius:99,border:'.5px solid '+(selPeriod===p.id?'rgba(245,158,11,.4)':'var(--bdr)'),background:selPeriod===p.id?'var(--adim)':'transparent',color:selPeriod===p.id?'var(--amber)':'var(--text2)',fontSize:'9.5px',cursor:'pointer'},onClick:()=>setSelPeriod(p.id)},p.l):
      btn({key:'custom',style:{padding:'3px 9px',borderRadius:99,border:'.5px solid '+(selPeriod==='custom'?'rgba(245,158,11,.4)':'var(--bdr)'),background:selPeriod==='custom'?'var(--adim)':'transparent',color:selPeriod==='custom'?'var(--amber)':'var(--text2)',fontSize:'9.5px',cursor:'pointer'},onClick:()=>setSelPeriod('custom')},'Custom')
    ),
    selPeriod==='custom'&&React.createElement(React.Fragment,null,
      h('input',{type:'date',value:cStart,onChange:e=>setCStart(e.target.value),style:{marginLeft:6,background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'9.5px',padding:'2px 6px'}}),
      span({style:{fontSize:'9px',color:'var(--text3)',margin:'0 3px'}},'→'),
      h('input',{type:'date',value:cEnd,onChange:e=>setCEnd(e.target.value),style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'9.5px',padding:'2px 6px'}})
    )
  );

  // ── OVERVIEW TAB (table) ──
  const overviewTab=()=>{
    if(!locStats.length) return div({style:{color:'var(--text3)',textAlign:'center',padding:40,fontSize:'12px'}},'No labor data for this period and location. Try widening the date range.');
    const cols=[{l:'Store',a:'left'},{l:'Labor %',a:'right'},{l:'Tgt',a:'right'},{l:'vs Tgt',a:'right'},{l:'TPPH',a:'right'},{l:'Tgt TPPH',a:'right'},{l:'OT Hrs/Day',a:'right'},{l:'Act vs Need',a:'right'},{l:'AROP',a:'right'},{l:'Act Hrs/Day',a:'right'},{l:'OT Cost',a:'right'},{l:'Days',a:'right'}];
    return div({style:{overflowX:'auto'}},
      div({style:{padding:'5px 16px 2px',fontSize:'8.5px',color:'var(--text3)',display:'flex',gap:16,borderBottom:'.5px solid var(--bdr)'}},
        span(null,locStats.length+' locations · '+curP.l+' period'),
        dist&&span(null,'District Labor: '+pFmtL(dist.laborPct)),
        dist&&span(null,'TPPH: '+nFmtL(dist.tpph)),
        span({style:{marginLeft:'auto',fontStyle:'italic'}},'OT Cost ~ = estimated premium (0.5× premium on OT hrs × AROP × days)')
      ),
      h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9.5px',minWidth:860}},
        h('thead',null,h('tr',null,...cols.map((c,i)=>th({key:i,style:{...thSL,textAlign:c.a,paddingLeft:i===0?16:8}},c.l)))),
        h('tbody',null,...locStats.map((s,i)=>{
          const lc=lbCol(s.laborPct,resolveLaborTarget(s.tgt)),tc=tpCol(s.tpph,s.tgt.tTpph),oc=otCol(s.otHrs),ac=avCol(s.actVsNeed);
          const ld=s.laborPct!=null&&resolveLaborTarget(s.tgt)?(s.laborPct-resolveLaborTarget(s.tgt))*100:null;
          return tr({key:s.loc,style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
            td({style:{padding:'5px 8px 5px 16px',fontWeight:600,color:'var(--text)',whiteSpace:'nowrap',fontSize:'9px'}},s.storeName),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:lc}},pFmtL(s.laborPct)),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8.5px'}},resolveLaborTarget(s.tgt)?pFmtL(resolveLaborTarget(s.tgt)):'—'),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:lc,fontSize:'8.5px'}},ld!=null?(ld>0?'+':'')+ld.toFixed(2)+'%':'—'),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:tc}},nFmtL(s.tpph)),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8.5px'}},s.tgt.tTpph?nFmtL(s.tgt.tTpph,1):'—'),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:oc}},nFmtL(s.otHrs,1)),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:ac}},avnFmt(s.actVsNeed)),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)'}},s.avgRate?'$'+nFmtL(s.avgRate,2):'—'),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)'}},nFmtL(s.actHrs,1)),
            td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'8.5px',color:s.otCost>500?'#ef4444':s.otCost>100?'#f59e0b':'var(--text2)'}},s.otCost>0?f$(s.otCost):'—'),
            td({style:{padding:'5px 8px',textAlign:'right',color:'var(--text3)',fontSize:'8.5px'}},s.days)
          );
        })),
        dist&&h('tfoot',null,tr(null,
          td({style:{padding:'6px 8px 6px 16px',fontWeight:700,fontSize:'9px',borderTop:'.5px solid var(--bdr2)',color:'var(--amber)'}},'District Avg'),
          td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:lbCol(dist.laborPct,resolveLaborTarget(distTgt)),borderTop:'.5px solid var(--bdr2)'}},pFmtL(dist.laborPct)),
          td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8.5px',borderTop:'.5px solid var(--bdr2)'}},resolveLaborTarget(distTgt)?pFmtL(resolveLaborTarget(distTgt)):'—'),
          td({style:{borderTop:'.5px solid var(--bdr2)'}}),
          td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:tpCol(dist.tpph,distTgt.tTpph),borderTop:'.5px solid var(--bdr2)'}},nFmtL(dist.tpph)),
          td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8.5px',borderTop:'.5px solid var(--bdr2)'}},distTgt.tTpph?nFmtL(distTgt.tTpph,1):'—'),
          td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:otCol(dist.otHrs),borderTop:'.5px solid var(--bdr2)'}},nFmtL(dist.otHrs,1)),
          td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',color:avCol(dist.actVsNeed),borderTop:'.5px solid var(--bdr2)'}},avnFmt(dist.actVsNeed)),
          td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)',borderTop:'.5px solid var(--bdr2)'}},dist.avgRate?'$'+nFmtL(dist.avgRate,2):'—'),
          td({style:{borderTop:'.5px solid var(--bdr2)'}}),
          td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'8.5px',fontWeight:700,color:dist.otCost>2000?'#ef4444':dist.otCost>500?'#f59e0b':'var(--text2)',borderTop:'.5px solid var(--bdr2)'}},dist.otCostKnown?f$(dist.otCost):'—'), // #303: same guard as the OT Cost tile above
          td({style:{padding:'6px 8px',textAlign:'right',color:'var(--text3)',fontSize:'8.5px',borderTop:'.5px solid var(--bdr2)'}},dist.storeCount+' locs')
        ))
      )
    );
  };

  // ── RANKINGS TAB ──
  const rankingsTab=()=>div({style:{padding:'0 16px'}},
    div({style:{display:'flex',gap:4,marginBottom:10,flexWrap:'wrap',alignItems:'center'}},
      span({style:{fontSize:'8.5px',color:'var(--text3)',marginRight:4}},'Sort by:'),
      ...RANK_MET.map(m=>btn({key:m.id,
        style:{padding:'3px 9px',borderRadius:'var(--r)',border:'.5px solid '+(sortMet===m.id?'rgba(245,158,11,.4)':'var(--bdr)'),background:sortMet===m.id?'var(--adim)':'transparent',color:sortMet===m.id?'var(--amber)':'var(--text2)',fontSize:'9.5px',cursor:'pointer'},
        onClick:()=>{if(sortMet===m.id)setSortDir(d=>d*-1);else{setSortMet(m.id);setSortDir(1);}},
      },m.l+(sortMet===m.id?(sortDir===1?' ↑':' ↓'):'')))
    ),
    h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9.5px',minWidth:720}},
      h('thead',null,h('tr',null,
        th({style:{...thSL,textAlign:'center',width:32}},'#'),
        th({style:{...thSL,textAlign:'left'}},'Store'),
        ...RANK_MET.map((m,i)=>th({key:i,style:{...thSL,textAlign:'right',color:m.id===sortMet?'var(--amber)':'var(--text3)',cursor:'pointer'},onClick:()=>{if(sortMet===m.id)setSortDir(d=>d*-1);else{setSortMet(m.id);setSortDir(1);}}},m.l+(m.id===sortMet?(sortDir===1?' ↑':' ↓'):'')))
      )),
      h('tbody',null,...rankSorted.map((s,i)=>tr({key:s.loc,style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
        td({style:{padding:'5px 8px',textAlign:'center',fontFamily:'var(--mono)',fontSize:'8.5px',color:'var(--text3)'}},
          i===0?span({style:{fontSize:'11px'}},'🥇'):i===1?span({style:{fontSize:'11px'}},'🥈'):i===2?span({style:{fontSize:'11px'}},'🥉'):(i+1)),
        td({style:{padding:'5px 8px',fontWeight:600,color:'var(--text)',whiteSpace:'nowrap',fontSize:'9px'}},s.storeName),
        ...RANK_MET.map((m,j)=>td({key:j,style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:m.id===sortMet?700:400,color:m.col(s)}},m.fmt(s)))
      )))
    )
  );

  // ── DOW TAB ──
  const dowTab=()=>div({style:{padding:'0 16px'}},
    div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:10}},'Average metrics by day of week. Faded rows have no records in this period.'),
    h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9.5px'}},
      h('thead',null,h('tr',null,
        ...[{l:'Day',a:'left'},{l:'Labor %',a:'right'},{l:'vs Target',a:'right'},{l:'TPPH',a:'right'},{l:'vs Target',a:'right'},{l:'OT Hrs/Day',a:'right'},{l:'Act vs Need',a:'right'},{l:'Sample Days',a:'right'}]
        .map((c,i)=>th({key:i,style:{...thSL,textAlign:c.a,paddingLeft:i===0?16:8}},c.l))
      )),
      h('tbody',null,...dowStats.map((d,i)=>{
        const lpDiff=d.laborPct!=null&&resolveLaborTarget(distTgt)?(d.laborPct-resolveLaborTarget(distTgt))*100:null;
        const tpDiff=d.tpph!=null&&distTgt.tTpph?(d.tpph-distTgt.tTpph):null;
        return tr({key:i,style:{borderBottom:'.5px solid var(--bdr)',background:d.count>0?i%2?'var(--surf2)':'transparent':'transparent',opacity:d.count>0?1:.35}},
          td({style:{padding:'5px 8px 5px 16px',fontWeight:600,color:'var(--text)',width:60}},d.name),
          td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:lbCol(d.laborPct,resolveLaborTarget(distTgt))}},pFmtL(d.laborPct)),
          td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'8.5px',color:lbCol(d.laborPct,resolveLaborTarget(distTgt))}},lpDiff!=null?(lpDiff>0?'+':'')+lpDiff.toFixed(2)+'%':'—'),
          td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:tpCol(d.tpph,distTgt.tTpph)}},nFmtL(d.tpph)),
          td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'8.5px',color:tpCol(d.tpph,distTgt.tTpph)}},tpDiff!=null?(tpDiff>0?'+':'')+tpDiff.toFixed(2):'—'),
          td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:otCol(d.otHrs)}},nFmtL(d.otHrs,1)),
          td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:avCol(d.actVsNeed)}},avnFmt(d.actVsNeed)),
          td({style:{padding:'5px 8px',textAlign:'right',color:'var(--text3)',fontSize:'8.5px'}},d.count>0?d.count:'—')
        );
      }))
    )
  );

  // ── TREND TAB (SVG sparklines) ──
  const trendTab=()=>{
    const hasAny=trendData.some(w=>w.laborPct!=null||w.tpph!=null||w.otHrs!=null);
    if(!hasAny) return div({style:{color:'var(--text3)',textAlign:'center',padding:40,fontSize:'12px'}},'No trend data available for this selection.');
    const sparkline=(key,label,fmt,colFn,tgtVal)=>{
      const vals=trendData.map(d=>d[key]).filter(v=>v!=null&&!isNaN(v));
      if(!vals.length) return null;
      const minV=Math.min(...vals)*0.95;
      const rawMax=Math.max(...vals)*1.05;
      const maxV=rawMax<=minV?minV+0.001:rawMax;
      const W=580,H=74,pX=10,pYt=16,pYb=18;
      const xOf=i=>pX+(i/Math.max(trendData.length-1,1))*(W-pX*2);
      const yOf=v=>pYt+(1-(v-minV)/(maxV-minV))*(H-pYt-pYb);
      const pts=trendData.map((d,i)=>[xOf(i),d[key]!=null?yOf(d[key]):null]);
      const poly=pts.filter(p=>p[1]!=null).map(p=>p.join(',')).join(' ');
      const filledPoly=pts.filter(p=>p[1]!=null);
      const areaStr=filledPoly.length>1?poly+' '+xOf(trendData.length-1)+','+(H-pYb)+' '+xOf(0)+','+(H-pYb):'';
      const tY=tgtVal!=null&&(maxV-minV)>0?yOf(Math.min(Math.max(tgtVal,minV),maxV)):null;
      return div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'10px 14px',marginBottom:10}},
        div({style:{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:4}},
          div({style:{fontSize:'10px',fontWeight:700,color:'var(--text)'}},'📊 '+label),
          tY!=null&&div({style:{fontSize:'8px',color:'rgba(245,158,11,.8)'}},'— target: '+fmt(tgtVal))
        ),
        h('svg',{viewBox:'0 0 '+W+' '+H,style:{width:'100%',height:H,display:'block',overflow:'visible'}},
          h('defs',null,h('linearGradient',{id:'lg_la_'+key,x1:'0',y1:'0',x2:'0',y2:'1'},
            h('stop',{offset:'0%',stopColor:'#60a5fa',stopOpacity:.18}),
            h('stop',{offset:'100%',stopColor:'#60a5fa',stopOpacity:0})
          )),
          areaStr&&h('polygon',{points:areaStr,fill:'url(#lg_la_'+key+')'}),
          tY!=null&&h('line',{x1:pX,y1:tY,x2:W-pX,y2:tY,stroke:'rgba(245,158,11,.45)',strokeWidth:1,strokeDasharray:'5,4'}),
          poly&&h('polyline',{points:poly,fill:'none',stroke:'#60a5fa',strokeWidth:1.5,strokeLinejoin:'round',strokeLinecap:'round'}),
          ...trendData.map((d,i)=>{
            if(d[key]==null||isNaN(d[key]))return null;
            const px=xOf(i),py=yOf(d[key]),col=colFn(d[key]);
            return React.createElement(React.Fragment,{key:i},
              h('circle',{cx:px,cy:py,r:3,fill:col,stroke:'var(--surf2)',strokeWidth:1.2}),
              h('text',{x:px,y:py-8,textAnchor:'middle',fontSize:8,fill:col,fontWeight:600},fmt(d[key])),
              h('text',{x:px,y:H,textAnchor:'middle',fontSize:7,fill:'var(--text3)'},d.label)
            );
          }).filter(Boolean)
        )
      );
    };
    return div({style:{padding:'0 16px 12px'}},
      sparkline('laborPct','Labor %',  v=>pFmtL(v),  v=>lbCol(v,resolveLaborTarget(distTgt)), resolveLaborTarget(distTgt)||null),
      sparkline('tpph',    'TPPH',     v=>nFmtL(v,2),v=>tpCol(v,distTgt.tTpph),  distTgt.tTpph||null),
      sparkline('otHrs',   'OT Hours / Day', v=>nFmtL(v,1),otCol, 2),
      sparkline('actVsNeed','Act vs Need (hrs)', avnFmt, avCol, null)
    );
  };

  // ── INSIGHTS TAB (v4.197) ─────────────────────────────────────────────────
  // Surfaces ranked, actionable labor intelligence from the current period's
  // locStats + trendData. Each insight carries a severity level (critical /
  // warning / positive), a store attribution, a cost-impact estimate, and a
  // specific recommended action. Sorted critical-first, then by $ impact so
  // the highest-value intervention is always at the top.
  //
  // Generator rules (fired in this priority order):
  //   CRITICAL  labor > target + 2 pp      → excess labor cost identified
  //   CRITICAL  OT hrs/day > 4             → unsustainable OT level
  //   WARNING   labor > target + 1 pp      → trending over, review schedule
  //   WARNING   labor < target − 2 pp      → understaffed, service risk
  //   WARNING   OT hrs/day > 2             → above-threshold OT
  //   WARNING   TPPH < target × 0.88       → scheduling inefficiency
  //   WARNING   |Act vs Need| > 80 hrs     → severe scheduling gap
  //   WARNING   district labor trending up  → 2+ consecutive weeks rising
  //   POSITIVE  N stores within green band → acknowledge wins
  //   POSITIVE  district OT below 1 hr/day → exceptional efficiency
  // ── PLANNING / EXECUTION SPLIT TAB (#210) ──
  const splitTab=()=>{
    const rows=Object.values(splitData.byLoc||{}).sort((a,b)=>Math.abs(b.combinedGapHrs)-Math.abs(a.combinedGapHrs));
    const summary=splitData.summary;
    const noSchedData = summary && summary.stores>0 && summary.storesWithSchedData===0;
    return div({style:{padding:'0 16px'}},
      div({style:{fontSize:'8.5px',color:'var(--text3)',marginBottom:10,lineHeight:1.6}},
        'Needed → Scheduled = planning accuracy (coach the scheduler / the forecast). Scheduled → Actual = execution (coach the shift manager). Always the latest COMPLETE Wed–Tue pay week per store — never an in-progress week whose number is still moving.'),
      // End-user-facing gate (owner report, live, 2026-12-13): this warning names a schema file
      // and a pending database migration -- internal pipeline commentary, admin/developer-only
      // (canSeePipelineDetail, engine/permissions.js). Combined Gap (the real, working number
      // below) renders unaffected either way; this is purely whether the "why" is explained.
      noSchedData && canSeePipelineDetail(userRole, isDeveloper) && div({style:{padding:'8px 12px',marginBottom:10,borderRadius:'var(--r)',border:'.5px solid rgba(245,158,11,.3)',background:'rgba(245,158,11,.06)',fontSize:'9px',color:'#f59e0b',lineHeight:1.5}},
        '⚠ Scheduled-hours data needs a one-time database migration (supabase/schema-qsr-rollup-scheduled-hours.sql) that hasn\'t run yet. Combined Gap below is live today from the same DAR pull; Planning/Execution will populate automatically once the migration runs and the next pull backfills it.'),
      !rows.length ? div({style:{color:'var(--text3)',textAlign:'center',padding:40,fontSize:'12px'}},'No complete pay week available yet for the selected locations.') :
      div({style:{overflowX:'auto'}},
        summary && div({style:{padding:'2px 0 8px',fontSize:'8.5px',color:'var(--text3)',display:'flex',gap:16,flexWrap:'wrap'}},
          span(null, rows.length+' store'+(rows.length!==1?'s':'')),
          summary.storesWithSchedData>0 && span(null, summary.storesOverPlanning+' over-scheduled vs plan'),
          summary.storesWithSchedData>0 && span(null, summary.storesOverExecution+' ran over their own schedule'),
        ),
        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9.5px',minWidth:820}},
          h('thead',null,h('tr',null,
            ...[{l:'Store',a:'left'},{l:'Week Of',a:'left'},{l:'Needed',a:'right'},{l:'Scheduled',a:'right'},{l:'Actual',a:'right'},{l:'Planning Gap',a:'right'},{l:'Execution Gap',a:'right'},{l:'Combined',a:'right'},{l:'Coach',a:'left'}]
              .map((c,i)=>th({key:i,style:{...thSL,textAlign:c.a,paddingLeft:i===0?16:8}},c.l)))),
          h('tbody',null,...rows.map((s,i)=>{
            // "On plan" reuses avCol's already-established combined-gap banding (30/60 hrs,
            // the same threshold this panel's own Overview/Trend tabs already grade Act vs
            // Need against) as the "is this worth coaching at all" gate, rather than inventing
            // a new unmeasured cutoff for the split specifically.
            const coach = s.planningGapHrs==null ? '—' :
              avCol(s.combinedGapHrs)==='#10b981' ? 'On plan' :
              Math.abs(s.planningGapHrs)>=Math.abs(s.executionGapHrs) ? 'Scheduler' : 'Shift Manager';
            const coachColor = coach==='Scheduler'?'#f59e0b':coach==='Shift Manager'?'#ef4444':'var(--text3)';
            return tr({key:s.loc,style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
              td({style:{padding:'5px 8px 5px 16px',fontWeight:600,color:'var(--text)',whiteSpace:'nowrap',fontSize:'9px'}}, STORE_NAMES[s.loc]||s.loc),
              td({style:{padding:'5px 8px',color:'var(--text3)',fontSize:'8.5px',whiteSpace:'nowrap'}}, s.weekStart),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)'}}, nFmtL(s.needHrs,0)),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)'}}, s.schedHrs!=null?nFmtL(s.schedHrs,0):'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)'}}, nFmtL(s.actHrs,0)),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:s.planningGapHrs!=null?avCol(s.planningGapHrs):'var(--text2)'}}, s.planningGapHrs!=null?avnFmt(s.planningGapHrs):'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:s.executionGapHrs!=null?avCol(s.executionGapHrs):'var(--text2)'}}, s.executionGapHrs!=null?avnFmt(s.executionGapHrs):'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:avCol(s.combinedGapHrs)}}, avnFmt(s.combinedGapHrs)),
              td({style:{padding:'5px 8px',fontSize:'8.5px',fontWeight:600,color:coachColor}}, coach)
            );
          }))
        )
      )
    );
  };

  const insightsTab = () => {
    if(!locStats.length) return div({style:{color:'var(--text3)',textAlign:'center',padding:40,fontSize:'12px'}},
      'No labor data for this period. Try widening the date range.');

    const insights = [];

    // ── Per-store rules ──────────────────────────────────────────────────
    locStats.forEach(s => {
      const lpDiff  = s.laborPct!=null&&resolveLaborTarget(s.tgt) ? (s.laborPct-resolveLaborTarget(s.tgt))*100 : null;
      const lpPP    = lpDiff!=null ? Math.abs(lpDiff).toFixed(1) : null;
      const excessDollar = lpDiff!=null&&lpDiff>0&&s.totalSales>0
        ? Math.round(s.totalSales*(lpDiff/100)) : 0;

      // ── Critical: over-labor ≥ 2 pp ───────────────────────────────────
      if(lpDiff!=null&&lpDiff>=2) {
        insights.push({
          level:'critical', loc:s.loc, metric:'laborPct',
          headline:`Labor ${(s.laborPct*100).toFixed(2)}% — +${lpPP}pp over target`,
          detail:`${lpPP} percentage points above the ${(resolveLaborTarget(s.tgt)*100).toFixed(2)}% target. `+
            (excessDollar>0?`Estimated excess cost this period: ${f$(excessDollar)}.`:''),
          action:'Audit next week\'s schedule. Reduce over-assignments on low-traffic shifts. Tighten OT approvals.',
          impact:excessDollar,
        });
      }
      // ── Warning: over-labor 1–2 pp ────────────────────────────────────
      else if(lpDiff!=null&&lpDiff>=1) {
        insights.push({
          level:'warning', loc:s.loc, metric:'laborPct',
          headline:`Labor ${(s.laborPct*100).toFixed(2)}% — +${lpPP}pp over target`,
          detail:`Approaching the critical threshold. Estimated excess: ${f$(excessDollar)}.`,
          action:'Review current week schedule. Flag for GM discussion before next week locks.',
          impact:excessDollar,
        });
      }

      // ── Warning: under-labor ≤ −2 pp (service risk) ───────────────────
      if(lpDiff!=null&&lpDiff<=-2) {
        insights.push({
          level:'warning', loc:s.loc, metric:'underLabor',
          headline:`Labor ${(s.laborPct*100).toFixed(2)}% — −${lpPP}pp under target`,
          detail:`Understaffing at this level risks service degradation, OEPE pressure, and crew burnout.`,
          action:'Verify open positions are filled. Check if crew is breaking properly. Review peak-hour coverage.',
          impact:0,
        });
      }

      // ── Critical: OT > 4 hrs/day ──────────────────────────────────────
      if(s.otHrs!=null&&s.otHrs>4) {
        insights.push({
          level:'critical', loc:s.loc, metric:'otHrs',
          headline:`OT ${s.otHrs.toFixed(1)} hrs/day — excessive overtime`,
          detail:`More than 4 daily OT hours is unsustainable. `+
            (s.otCost>0?`Period cost: ${f$(s.otCost)}.`:''),
          action:'Audit OT approvals. Determine if root cause is chronic understaffing, call-outs, or scheduling errors. Increase base crew if needed.',
          impact:s.otCost||0,
        });
      }
      // ── Warning: OT 2–4 hrs/day ───────────────────────────────────────
      else if(s.otHrs!=null&&s.otHrs>2) {
        insights.push({
          level:'warning', loc:s.loc, metric:'otHrs',
          headline:`OT ${s.otHrs.toFixed(1)} hrs/day — above target`,
          detail:`Target is ≤2 hrs/day. Period premium: ${f$(s.otCost||0)}.`,
          action:'Review weekend and close-shift scheduling. Identify if specific shifts drive OT.',
          impact:s.otCost||0,
        });
      }

      // ── Warning: TPPH < 88% of target ────────────────────────────────
      if(s.tpph!=null&&s.tgt.tTpph&&s.tpph<s.tgt.tTpph*0.88) {
        const shortfall = ((1-s.tpph/s.tgt.tTpph)*100).toFixed(2);
        insights.push({
          level:'warning', loc:s.loc, metric:'tpph',
          headline:`TPPH ${s.tpph.toFixed(2)} — ${shortfall}% below target`,
          detail:`Target is ${s.tgt.tTpph.toFixed(1)} TPPH. Low TPPH relative to target indicates crew hours are high relative to transaction volume.`,
          action:'Review daypart deployment — are crew scheduled during slow periods? Check for splits vs dead-time coverage.',
          impact:0,
        });
      }

      // ── Warning: severe scheduling gap (Act vs Need) ──────────────────
      if(s.actVsNeed!=null&&Math.abs(s.actVsNeed)>80) {
        const dir = s.actVsNeed>0 ? 'over' : 'under';
        insights.push({
          level:'warning', loc:s.loc, metric:'actVsNeed',
          headline:`Act vs Need: ${s.actVsNeed>0?'+':''}${s.actVsNeed.toFixed(0)} hrs — severely ${dir}scheduled`,
          detail:`Actual hours ${s.actVsNeed>0?'exceed':'fall short of'} the labor model's computed need by ${Math.abs(s.actVsNeed).toFixed(0)} hrs.`,
          action:s.actVsNeed>0
            ? 'Align schedule to labor model output. Reduce excess coverage on predicted low-volume windows.'
            : 'Increase scheduled crew on high-volume windows. Review if labor model reflects current traffic.',
          impact:0,
        });
      }
    });

    // ── District trend check: labor rising 2+ consecutive weeks ──────────
    if(trendData.length>=3) {
      const recent3 = trendData.slice(-3);
      const allRising = recent3.every((w,i)=>i===0||(w.laborPct!=null&&recent3[i-1].laborPct!=null&&w.laborPct>recent3[i-1].laborPct));
      if(allRising&&recent3[2].laborPct!=null&&recent3[0].laborPct!=null) {
        const rise = ((recent3[2].laborPct-recent3[0].laborPct)*100).toFixed(1);
        insights.push({
          level:'warning', loc:null, metric:'districtTrend',
          headline:`District labor trending up +${rise}pp over 3 weeks`,
          detail:`The district average labor % has risen ${rise} percentage points over the last 3 weekly periods, a pattern that compounds quickly if unchecked.`,
          action:'Hold district call focused on schedule discipline. Identify which stores are driving the rise.',
          impact:0,
        });
      }
    }

    // ── Positive: stores on target ────────────────────────────────────────
    const onTarget = locStats.filter(s=>{
      const lpd=s.laborPct!=null&&resolveLaborTarget(s.tgt)?(s.laborPct-resolveLaborTarget(s.tgt))*100:null;
      return lpd!=null&&Math.abs(lpd)<=(settings.laborGreenPct||0.5);
    });
    if(onTarget.length>0) {
      const nameList = onTarget.slice(0,3).map(s=>STORE_NAMES[s.loc]||s.loc).join(', ');
      insights.push({
        level:'positive', loc:null, metric:'onTarget',
        headline:`${onTarget.length} store${onTarget.length>1?'s':''} on target: ${nameList}${onTarget.length>3?'…':''}`,
        detail:'These stores are within the green band of their labor % target this period.',
        action:'',
        impact:0,
      });
    }

    // ── Positive: district OT under 1 hr/day ──────────────────────────────
    if(dist&&dist.otHrs!=null&&dist.otHrs<1) {
      insights.push({
        level:'positive', loc:null, metric:'districtOT',
        headline:`District OT averaging only ${dist.otHrs.toFixed(1)} hrs/day — excellent`,
        detail:'Consistently low OT is a sign of strong schedule discipline and stable crew coverage.',
        action:'',
        impact:0,
      });
    }

    // ── Sort: critical → warning → positive; within level by $ impact ─────
    const PLV={critical:0,warning:1,positive:2};
    insights.sort((a,b)=>{
      if(PLV[a.level]!==PLV[b.level]) return PLV[a.level]-PLV[b.level];
      return b.impact-a.impact;
    });

    // ── Summary bar ───────────────────────────────────────────────────────
    const critN   = insights.filter(i=>i.level==='critical').length;
    const warnN   = insights.filter(i=>i.level==='warning').length;
    const posN    = insights.filter(i=>i.level==='positive').length;
    const totalImpact = insights.reduce((a,i)=>a+(i.impact||0),0);

    const summaryBar = div({style:{
      display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',
      background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
      padding:'10px 14px',marginBottom:12}},
      div({style:{flex:1}},
        div({style:{fontSize:'11px',fontWeight:700,color:'var(--text)',marginBottom:3}},
          '⚡ Labor Intelligence — '+curP.l+
          (multiLocs?' · Custom ('+activeLocs.length+' store'+(activeLocs.length===1?'':'s')+')'
            :selLoc!=='all'&&selLoc!=='ok'&&selLoc!=='fl'?' · '+(STORE_NAMES[selLoc]||selLoc):selLoc==='ok'?' · MCDOK':selLoc==='fl'?' · Emerald Arches':' · All Locations')
        ),
        div({style:{display:'flex',gap:10,flexWrap:'wrap',fontSize:'9px'}},
          critN>0&&span({style:{color:'#ef4444',fontWeight:700}},critN+' critical'),
          warnN>0&&span({style:{color:'#f59e0b',fontWeight:600}},warnN+' warning'+(critN?'':'')),
          posN>0&&span({style:{color:'#34d399'}},posN+' positive'),
          critN===0&&warnN===0&&span({style:{color:'#34d399',fontWeight:700}},'✅ No issues detected'),
          totalImpact>0&&span({style:{color:'var(--text3)',marginLeft:4}},'·  Est. excess labor cost: '+f$(totalImpact))
        )
      ),
      // Quick legend
      div({style:{display:'flex',flexDirection:'column',gap:2,fontSize:'7.5px',color:'var(--text3)'}},
        div(null,'🚨 Critical — act today'),
        div(null,'⚠️ Warning — monitor this week'),
        div(null,'✅ Positive — acknowledge the win')
      )
    );

    // ── Insight cards ─────────────────────────────────────────────────────
    const insightCards = insights.length===0
      ? div({style:{color:'var(--text3)',textAlign:'center',padding:40,fontSize:'12px'}},
          '✅ No labor issues detected for this period and location scope. All stores within acceptable bands.')
      : div({style:{display:'flex',flexDirection:'column',gap:8}},
          ...insights.map((ins,i)=>{
            const isC=ins.level==='critical', isP=ins.level==='positive';
            const borderCol=isC?'rgba(239,68,68,.4)':isP?'rgba(52,211,153,.3)':'rgba(245,158,11,.3)';
            const bgCol    =isC?'rgba(239,68,68,.05)':isP?'rgba(52,211,153,.05)':'rgba(245,158,11,.04)';
            const icon     =isC?'🚨':isP?'✅':'⚠️';
            const iconCol  =isC?'#ef4444':isP?'#34d399':'#f59e0b';
            return div({key:i,style:{border:'.5px solid '+borderCol,borderRadius:'var(--r)',padding:'10px 14px',background:bgCol}},
              div({style:{display:'flex',alignItems:'flex-start',gap:10}},
                span({style:{fontSize:'13px',flexShrink:0,lineHeight:'20px'}},icon),
                div({style:{flex:1,minWidth:0}},
                  div({style:{display:'flex',alignItems:'baseline',gap:6,flexWrap:'wrap',marginBottom:3}},
                    ins.loc&&span({style:{fontSize:'8px',fontWeight:700,color:'var(--amber)',background:'rgba(245,158,11,.1)',
                      border:'.5px solid rgba(245,158,11,.25)',padding:'1px 7px',borderRadius:99,whiteSpace:'nowrap',flexShrink:0}},
                      STORE_NAMES[ins.loc]||ins.loc),
                    div({style:{fontSize:'10.5px',fontWeight:700,color:iconCol,lineHeight:1.3}},ins.headline)
                  ),
                  ins.detail&&div({style:{fontSize:'8.5px',color:'var(--text2)',marginBottom:ins.action?5:0,lineHeight:1.55}},ins.detail),
                  ins.action&&div({style:{fontSize:'8.5px',color:'var(--text3)',lineHeight:1.4}},
                    span({style:{color:'var(--amber)',fontWeight:700,fontStyle:'normal'}},'Action: '),ins.action)
                ),
                ins.impact>0&&div({style:{textAlign:'right',flexShrink:0}},
                  div({style:{fontSize:'9px',fontWeight:700,color:'#ef4444',fontFamily:'var(--mono)'}},
                    '−'+f$(ins.impact)),
                  div({style:{fontSize:'7px',color:'var(--text3)'}},'est. cost')
                )
              )
            );
          })
        );

    return div({style:{padding:'0 16px 20px'}},
      summaryBar,
      insightCards
    );
  };

  // ── TABS config ──
  const TABS=[{id:'overview',l:'📋 Overview'},{id:'rankings',l:'⇈ Rankings'},{id:'dow',l:'📅 Day of Week'},{id:'trend',l:'📈 6-Wk Trend'},{id:'split',l:'🎯 Planning/Execution'},{id:'insights',l:'⚡ Insights'}];

  const OUTER=embedded?{position:'relative',flex:1,minHeight:0,display:'flex',flexDirection:'column',overflow:'hidden'}:{position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:450,display:'flex',flexDirection:'column',paddingTop:20};
  const CARD=embedded?{flex:1,minHeight:0,background:'var(--surf)',width:'100%',display:'flex',flexDirection:'column',overflow:'hidden'}:{flex:1,background:'var(--surf)',maxWidth:1200,margin:'0 auto',width:'calc(100% - 32px)',borderRadius:'var(--rl) var(--rl) 0 0',display:'flex',flexDirection:'column',overflow:'hidden',boxShadow:'0 -8px 40px rgba(0,0,0,.4)'};
  return div({style:OUTER},
    !embedded&&div({style:{flex:'0 0 20px',cursor:'pointer'},onClick:onClose}),
    div({style:CARD},
      // Header
      div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,background:'var(--surf2)',display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}},
        div({style:{fontSize:'14px',fontWeight:800,color:'var(--text)'}},'👷 Labor Analytics'),
        div({style:{display:'flex',flexDirection:'column',gap:1}},
          div({style:{fontSize:'7.5px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px'}},'Location'),
          // 2026-11-02 — standardized onto the shared LocationSelector. selLoc stays the plain
          // 'all'|'ok'|'fl'|storeId string every other read in this component already uses,
          // translated at the UI boundary only (same scopeToSelectorValue/selectorValueToScope
          // pattern report-subscriptions.js/above-store-onepager.js established).
          h(LocationSelector, {
            stores: (stores || []).filter(s => /^\d+$/.test(s.loc)), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups,
            mode: 'full', variant: 'checklist', multi: true,
            value: multiLocs ? { level: 'multi', ids: multiLocs }
              : selLoc === 'all' ? { level: 'all', id: null }
              : selLoc === 'ok' ? { level: 'state', id: 'OK' }
              : selLoc === 'fl' ? { level: 'state', id: 'FL' }
              : { level: 'store', id: selLoc },
            onChange: v => {
              if (v.level === 'multi') { setMultiLocs(v.ids); return; }
              setMultiLocs(null);
              setSelLoc(
                v.level === 'all' ? 'all'
                  : v.level === 'state' ? (v.id === 'OK' ? 'ok' : 'fl')
                  : v.level === 'store' ? v.id
                  : 'all'
              );
            },
          })
        ),
        dist&&span({style:{fontSize:'9px',padding:'3px 10px',borderRadius:99,background:'var(--surf2)',border:'.5px solid var(--bdr)',color:'var(--text2)'}},
          dist.storeCount+' stores'+(dist.totalSales>0?'  ·  $'+(dist.totalSales/1000).toFixed(0)+'K sales':'')
        ),
        div({style:{marginLeft:'auto',display:'flex',gap:6,alignItems:'center'}},
                    h(ExportDropdown,{
            title:'Labor Analytics — '+curP.l,
            filename:'labor_analytics_'+selPeriod+'_'+new Date().toISOString().slice(0,10),
            rows:locStats.map(s=>({
              'Store':           s.storeName,
              'Labor %':         s.laborPct!=null?((s.laborPct*100).toFixed(2)+'%'):'—',
              'Target Labor %':  resolveLaborTarget(s.tgt)?((resolveLaborTarget(s.tgt)*100).toFixed(2)+'%'):'—',
              'vs Target':       (s.laborPct&&resolveLaborTarget(s.tgt))?((s.laborPct-resolveLaborTarget(s.tgt))*100>0?'+':'')+((s.laborPct-resolveLaborTarget(s.tgt))*100).toFixed(2)+'%':'—',
              'TPPH':            s.tpph!=null?s.tpph.toFixed(2):'—',
              'Target TPPH':     s.tgt.tTpph?s.tgt.tTpph.toFixed(1):'—',
              'OT Hrs/Day':      s.otHrs!=null?s.otHrs.toFixed(1):'—',
              'Act vs Need':     s.actVsNeed!=null?((s.actVsNeed>0?'+':'')+s.actVsNeed.toFixed(0)+' hrs'):'—',
              'AROP':            s.avgRate?('$'+s.avgRate.toFixed(2)):'—',
              'Act Hrs/Day':     s.actHrs!=null?s.actHrs.toFixed(1):'—',
              'OT Cost':         s.otCost>0?f$(s.otCost):'—',
              'Days':            s.days,
            }))
          }),
          !embedded&&btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕'))
      ),
      // Period pills
      periodBar,
      // KPI cards
      kpiCards(),
      // Tab bar
      div({style:{display:'flex',gap:0,borderBottom:'.5px solid var(--bdr)',flexShrink:0,background:'var(--surf)',padding:'0 16px'}},
        ...TABS.map(t=>btn({key:t.id,
          style:{padding:'7px 14px',border:'none',borderBottom:tab===t.id?'2px solid var(--amber)':'2px solid transparent',
            fontSize:'11px',fontWeight:tab===t.id?700:400,background:'transparent',
            color:tab===t.id?'var(--amber)':'var(--text3)',cursor:'pointer',marginBottom:-1},
          onClick:()=>setTab(t.id)},t.l))
      ),
      // Tab content
      div({style:{flex:1,overflowY:'auto',paddingTop:12,paddingBottom:40}},
        tab==='overview' && overviewTab(),
        tab==='rankings' && rankingsTab(),
        tab==='dow'      && dowTab(),
        tab==='trend'    && trendTab(),
        tab==='split'    && splitTab(),
        tab==='insights' && insightsTab()
      )
    )
  );
}

// ── Pay Events report (owner request 2026-10-15) ────────────────────────────
// "Labor & Scheduling tab" + "a report I can pull that shows impact of those raises to labor
// and profitability" — lives as a tab right next to the AROP column it explains (this file's
// own LaborAnalyticsPanel, just above). Two sections: stores with an unexplained AROP jump
// (engine/pay-events.js's detectAropJumps — a nudge to log one), and every logged pay event
// with its measured before/after impact (payRaiseImpact).
// Always rendered embedded (a SchedulingHubPanel/RoutePanelShell tab, never a standalone
// overlay) — so, per the panel contract (memory/panel-contract.md), there is no second
// hand-rolled fixed/inset/backdrop branch to maintain here at all; a standalone mode would use
// ModalShell/RoutePanelShell, never its own backdrop.
function PayEventsReportPanel({ stores, ds, onPayEventSaved }) {
  const { useState: uSt, useMemo: uM } = React;
  const allLocs = uM(() => (stores || []).filter(s => /^\d+$/.test(s.loc)).map(s => s.loc), [stores]);
  const payEvents = ds?.payEvents || [];
  const [modalLoc, setModalLoc] = uSt(null);
  const [modalDefaultDate, setModalDefaultDate] = uSt(null);
  const [newLoc, setNewLoc] = uSt('');

  const jumps = uM(() => detectAropJumps(ds, allLocs, payEvents), [ds, allLocs, payEvents]);
  const events = uM(() => payEvents.map(ev => ({ ev, impact: payRaiseImpact(ds, ev) })), [ds, payEvents]);

  const pct = v => v == null ? '—' : (v * 100).toFixed(2) + 'pp';
  const dol = v => v == null ? '—' : f$(v);
  const rateStr = v => v == null ? '—' : '$' + v.toFixed(2);

  const OUTER = { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto', padding: '14px 16px' };

  return div({ style: OUTER },
    div({ style: { fontSize: '9px', color: 'var(--text3)', marginBottom: 12, lineHeight: 1.6 } },
      'AROP = Average Rate Of Pay (labor $ ÷ actual hours). A jump that\'s still unexplained below is a nudge, not an alarm — log a reason once you know it, and the before/after impact fills in automatically once ' + AROP_WINDOW_DAYS + ' days have passed.'),

    // ── Unexplained jumps ──
    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '⚠ Unexplained Rate Jumps (' + jumps.length + ')'),
    !jumps.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)', marginBottom: 16 } }, 'No unexplained AROP jumps right now.')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 } },
        ...jumps.map(j => div({ key: j.loc, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px', borderRadius: 6, background: 'var(--surf2)', border: '.5px solid rgba(245,158,11,.3)', fontSize: '10px' } },
          span({ style: { fontWeight: 700, color: 'var(--text)', minWidth: 140 } }, sName(j.loc)),
          span({ style: { color: 'var(--text2)', fontFamily: 'var(--mono)' } }, rateStr(j.prior) + ' → ' + rateStr(j.current)),
          span({ style: { color: '#f59e0b', fontWeight: 700, fontFamily: 'var(--mono)' } }, '+' + rateStr(j.delta) + '/hr'),
          btn({ style: { marginLeft: 'auto', fontSize: '9px', padding: '2px 8px', borderRadius: 4, background: 'transparent', color: 'var(--amber)', border: '.5px solid rgba(245,188,0,.4)', cursor: 'pointer' },
            onClick: () => { setModalLoc(j.loc); setModalDefaultDate(null); } }, '💰 Log reason'))),
      ),

    // ── Log a new event (any store, any time) ──
    div({ style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 } },
      h('select', { value: newLoc, onChange: e => setNewLoc(e.target.value),
        style: { background: 'var(--surf3)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)', fontSize: '10px', padding: '4px 8px' } },
        h('option', { value: '' }, 'Choose a store…'),
        ...allLocs.map(l => h('option', { key: l, value: l }, sName(l)))),
      btn({ className: 'btn btn-sm', disabled: !newLoc, style: { opacity: newLoc ? 1 : .5 },
        onClick: () => { setModalDefaultDate(null); setModalLoc(newLoc); } }, '💰 Log Pay Event')),

    // ── Logged events + impact ──
    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '📋 Logged Pay Events (' + events.length + ')'),
    !events.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)' } }, 'Nothing logged yet.')
      : div({ style: { overflowX: 'auto' } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 760 } },
          h('thead', null, h('tr', null,
            ...['Store', 'Type', 'Effective', '$/hr', 'Who/What', 'AROP before→after', 'Labor % Δ', 'Weekly $ impact', 'Annualized'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 0 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          h('tbody', null, ...events.map(({ ev, impact }, i) => tr({ key: ev.id || i, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' } }, sName(ev.loc)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)' } }, (PAY_EVENT_TYPES[ev.raiseType] || {}).label || ev.raiseType),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, ev.effectiveDate),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, ev.amountPerHour != null ? rateStr(ev.amountPerHour) : '—'),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontSize: '8.5px', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' } }, ev.employeeLabel || '—'),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text2)' } }, rateStr(impact.aropBefore) + ' → ' + rateStr(impact.aropAfter) + (impact.ready ? '' : ' (so far)')),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', fontWeight: 700, color: impact.laborPctDeltaPP > 0 ? '#f59e0b' : impact.laborPctDeltaPP < 0 ? '#10b981' : 'var(--text2)' } }, impact.laborPctDeltaPP != null ? (impact.laborPctDeltaPP > 0 ? '+' : '') + pct(impact.laborPctDeltaPP / 100) : '—'),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text2)' } }, dol(impact.weeklyLaborDollarImpact)),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--amber)' } }, dol(impact.annualizedLaborDollarImpact)),
          )))
        )
      ),

    modalLoc && h(PayEventModal, {
      loc: modalLoc, ds, defaultEffectiveDate: modalDefaultDate,
      onClose: () => setModalLoc(null),
      onSaved: onPayEventSaved,
    }),
  );
}

// ── Schedule Discipline (2026-11-01) — LifeLenz Data Explorer "Schedule Variance" ──────────────
// Always rendered embedded (a SchedulingHubPanel/RoutePanelShell tab, never a standalone
// overlay) — same panel-contract reasoning as PayEventsReportPanel just above: no second
// hand-rolled backdrop branch to maintain.
//
// Edits made to a published schedule — who made them, how many, and what they cost — surfaced
// as a real per-store/per-editor view rather than left sitting in a table nobody reads. Voice-
// by-role: the window selector + store table state the number AND let an operator act (which
// store, which editor, how much $) without hiding the exact figures behind a plain-language
// summary line.
function ScheduleDisciplinePanel({ ds }) {
  const { useState: uSt, useMemo: uM } = React;
  const [windowDays, setWindowDays] = uSt(14);
  const allRows = ds?.scheduleVarianceRows || [];

  const windowed = uM(() => {
    if (!allRows.length) return [];
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - windowDays);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    return allRows.filter(r => r.occurredAt && String(r.occurredAt).slice(0, 10) >= cutoffStr);
  }, [allRows, windowDays]);

  const storeSummary = uM(() => storeScheduleDisciplineSummary(windowed), [windowed]);
  const editors = uM(() => editorBreakdown(windowed), [windowed]);
  const recent = uM(() => [...windowed].sort((a, b) => (b.occurredAt || '').localeCompare(a.occurredAt || '')).slice(0, 50), [windowed]);

  const hrs = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + 'h';
  const dol = v => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '-' : '') + '$' + Math.round(Math.abs(v)).toLocaleString('en-US');
  const dolColor = v => v > 0 ? '#f59e0b' : v < 0 ? '#10b981' : 'var(--text2)';

  const totalEdits = windowed.length;
  const totalCost = windowed.reduce((a, r) => a + (r.costVariance || 0), 0);

  const OUTER = { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto', padding: '14px 16px' };

  if (!allRows.length) {
    return div({ style: OUTER },
      div({ style: { fontSize: '10px', color: 'var(--text3)' } },
        'No schedule-edit data yet. This tab reads LifeLenz\'s Data Explorer "Schedule Variance" report, synced daily by scripts/lifelenz-schedule-variance-pull.mjs — give the first sync a day to populate.'));
  }

  return div({ style: OUTER },
    div({ style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 } },
      div({ style: { fontSize: '9px', color: 'var(--text3)', lineHeight: 1.6, flex: 1 } },
        'Edits made to a published schedule — a store that keeps editing after publish, especially adding cost, is a planning-discipline signal, not a neutral one. Each edit carries who made it and the $ impact.'),
      sel({ value: windowDays, onChange: e => setWindowDays(parseInt(e.target.value, 10)),
        style: { background: 'var(--surf3)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)', fontSize: '10px', padding: '4px 8px', flexShrink: 0 } },
        opt({ value: 7 }, 'Last 7 days'), opt({ value: 14 }, 'Last 14 days'), opt({ value: 30 }, 'Last 30 days')),
    ),

    div({ style: { display: 'flex', gap: 16, marginBottom: 14, fontSize: '10px' } },
      div(null, span({ style: { color: 'var(--text3)' } }, 'Total edits: '), span({ style: { fontWeight: 700, color: 'var(--text)' } }, totalEdits)),
      div(null, span({ style: { color: 'var(--text3)' } }, 'Net cost impact: '), span({ style: { fontWeight: 700, color: dolColor(totalCost) } }, dol(totalCost))),
    ),

    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '📝 By Store (' + storeSummary.length + ')'),
    !storeSummary.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)', marginBottom: 16 } }, 'No schedule edits in this window.')
      : div({ style: { overflowX: 'auto', marginBottom: 16 } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 560 } },
          thead(null, tr(null,
            ...['Store', 'Edits', 'Hours Δ', 'Cost Δ', 'Last Edit'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 0 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          tbody(null, ...storeSummary.map((s, i) => tr({ key: s.loc, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' } }, sName(s.loc)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, s.editCount),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, hrs(s.hoursVarianceSum)),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'var(--mono)', color: dolColor(s.costVarianceSum) } }, dol(s.costVarianceSum)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontFamily: 'var(--mono)' } }, s.lastEditAt ? String(s.lastEditAt).slice(0, 16).replace('T', ' ') : '—'),
          )))
        )
      ),

    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '👤 By Editor (' + editors.length + ')'),
    !editors.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)', marginBottom: 16 } }, 'No schedule edits in this window.')
      : div({ style: { overflowX: 'auto', marginBottom: 16 } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 560 } },
          thead(null, tr(null,
            ...['Editor', 'Edits', 'Store(s)', 'Cost Δ'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 0 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          tbody(null, ...editors.map((e, i) => tr({ key: e.editedBy, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' } }, e.editedBy),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, e.editCount),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontSize: '8.5px' } }, e.locs.map(l => sName(l)).join(', ')),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'var(--mono)', color: dolColor(e.costVarianceSum) } }, dol(e.costVarianceSum)),
          )))
        )
      ),

    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '🕐 Recent Edits (' + recent.length + (windowed.length > recent.length ? ' of ' + windowed.length : '') + ')'),
    !recent.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)' } }, 'No schedule edits in this window.')
      : div({ style: { overflowX: 'auto' } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 760 } },
          thead(null, tr(null,
            ...['When', 'Store', 'Employee', 'Edited By', 'Before → After', 'Cost Δ'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 4 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          tbody(null, ...recent.map((r, i) => tr({ key: r.loc + '|' + r.editedBy + '|' + r.occurredAt + '|' + i, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', color: 'var(--text3)', fontFamily: 'var(--mono)', whiteSpace: 'nowrap' } }, r.occurredAt ? String(r.occurredAt).slice(0, 16).replace('T', ' ') : '—'),
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' } }, sName(r.loc)),
            td({ style: { padding: '5px 8px', color: 'var(--text2)', fontSize: '8.5px' } }, r.employeeName || '—'),
            td({ style: { padding: '5px 8px', color: 'var(--text2)', fontSize: '8.5px' } }, r.editedBy),
            td({ style: { padding: '5px 8px', color: 'var(--text3)', fontSize: '8.5px' } }, (r.originalValue || '—') + ' → ' + (r.updatedValue || '—')),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'var(--mono)', color: dolColor(r.costVariance) } }, dol(r.costVariance)),
          )))
        )
      ),
  );
}

// Deferred LifeLenz people streams (startup audit lever 2, 2026-12-18): complianceAuditRows / employeePerformanceRows are lazy-fill sources
// now, fetched when the panel that reads them opens.  `pending` keeps an in-flight load from reading as the confirmed-empty "no data yet" state.
function usePeopleLazyFill(src) {
  const [pending, setPending] = React.useState(true);
  React.useEffect(() => {
    const still = ensureLazyFill(src);
    setPending(still);
    if (!still) return;
    const id = setInterval(() => { if (!isLazyFillPending(src)) { setPending(false); clearInterval(id); } }, 300);
    return () => clearInterval(id);
  }, [src]);
  return pending;
}

function ComplianceAuditPanel({ ds }) {
  const { useState: uSt, useMemo: uM } = React;
  const [windowDays, setWindowDays] = uSt(14);
  const loadingRows = usePeopleLazyFill('complianceAuditRows');
  const allRows = ds?.complianceAuditRows || [];

  const windowed = uM(() => {
    if (!allRows.length) return [];
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - windowDays);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    return allRows.filter(r => r.shiftDate && String(r.shiftDate).slice(0, 10) >= cutoffStr);
  }, [allRows, windowDays]);

  const storeSummary = uM(() => storeComplianceSummary(windowed), [windowed]);
  const categories = uM(() => categoryBreakdown(windowed), [windowed]);
  const employees = uM(() => employeeViolationSummary(windowed), [windowed]);
  const recent = uM(() => [...windowed].sort((a, b) => (b.shiftDate || '').localeCompare(a.shiftDate || '')).slice(0, 50), [windowed]);

  const dol = v => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '-' : '') + '$' + Math.round(Math.abs(v)).toLocaleString('en-US');
  const hrs = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + 'h';
  const pct = v => v == null ? '—' : (v * 100).toFixed(0) + '%';
  const costColor = v => v > 0 ? '#ef4444' : 'var(--text2)';

  const totalViolations = windowed.length;
  const totalCost = windowed.reduce((a, r) => a + (r.costPenalty || 0), 0);
  const totalDismissed = windowed.filter(r => r.isDismissed).length;

  const OUTER = { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto', padding: '14px 16px' };

  if (!allRows.length && loadingRows) {
    return div({ style: OUTER }, div({ 'data-people-loading': '1', style: { fontSize: '10px', color: 'var(--text3)' } }, 'Loading…'));
  }
  if (!allRows.length) {
    return div({ style: OUTER },
      div({ style: { fontSize: '10px', color: 'var(--text3)' } },
        'No compliance-audit data yet. This tab reads LifeLenz\'s Data Explorer "Compliance Audit" report, synced daily by scripts/lifelenz-compliance-audit-pull.mjs — give the first sync a day to populate.'));
  }

  return div({ style: OUTER },
    div({ style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 } },
      div({ style: { fontSize: '9px', color: 'var(--text3)', lineHeight: 1.6, flex: 1 } },
        'Labor-compliance violations (meal/rest break, minor-labor-law, etc.) with a real dollar and hours penalty. A store racking up real-dollar penalties is a concrete, measurable risk and cost — a high dismissal rate alongside it is its own separate signal.'),
      sel({ value: windowDays, onChange: e => setWindowDays(parseInt(e.target.value, 10)),
        style: { background: 'var(--surf3)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)', fontSize: '10px', padding: '4px 8px', flexShrink: 0 } },
        opt({ value: 7 }, 'Last 7 days'), opt({ value: 14 }, 'Last 14 days'), opt({ value: 30 }, 'Last 30 days')),
    ),

    div({ style: { display: 'flex', gap: 16, marginBottom: 14, fontSize: '10px' } },
      div(null, span({ style: { color: 'var(--text3)' } }, 'Total violations: '), span({ style: { fontWeight: 700, color: 'var(--text)' } }, totalViolations)),
      div(null, span({ style: { color: 'var(--text3)' } }, 'Total cost penalty: '), span({ style: { fontWeight: 700, color: costColor(totalCost) } }, dol(totalCost))),
      div(null, span({ style: { color: 'var(--text3)' } }, 'Dismissed: '), span({ style: { fontWeight: 700, color: 'var(--text)' } }, totalDismissed + ' (' + pct(totalViolations > 0 ? totalDismissed / totalViolations : 0) + ')')),
    ),

    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '⚖️ By Store (' + storeSummary.length + ')'),
    !storeSummary.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)', marginBottom: 16 } }, 'No violations in this window.')
      : div({ style: { overflowX: 'auto', marginBottom: 16 } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 620 } },
          thead(null, tr(null,
            ...['Store', 'Violations', 'Cost Penalty', 'Hour Penalty', 'Dismissed', 'Last Violation'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 0 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          tbody(null, ...storeSummary.map((s, i) => tr({ key: s.loc, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' } }, sName(s.loc)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, s.violationCount),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'var(--mono)', color: costColor(s.costPenaltySum) } }, dol(s.costPenaltySum)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, hrs(s.hourPenaltySum)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontFamily: 'var(--mono)' } }, s.dismissedCount + ' (' + pct(s.dismissedRate) + ')'),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontFamily: 'var(--mono)' } }, s.lastViolationAt ? String(s.lastViolationAt).slice(0, 10) : '—'),
          )))
        )
      ),

    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '📂 By Category (' + categories.length + ')'),
    !categories.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)', marginBottom: 16 } }, 'No violations in this window.')
      : div({ style: { overflowX: 'auto', marginBottom: 16 } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 480 } },
          thead(null, tr(null,
            ...['Category', 'Violations', 'Cost Penalty', 'Hour Penalty'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 0 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          tbody(null, ...categories.map((c, i) => tr({ key: c.category, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)' } }, c.category),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, c.violationCount),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'var(--mono)', color: costColor(c.costPenaltySum) } }, dol(c.costPenaltySum)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, hrs(c.hourPenaltySum)),
          )))
        )
      ),

    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '👤 By Employee (' + employees.length + ')'),
    !employees.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)', marginBottom: 16 } }, 'No violations in this window.')
      : div({ style: { overflowX: 'auto', marginBottom: 16 } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 520 } },
          thead(null, tr(null,
            ...['Employee', 'Violations', 'Store(s)', 'Cost Penalty'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 0 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          tbody(null, ...employees.map((e, i) => tr({ key: e.employeeName, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' } }, e.employeeName),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, e.violationCount),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontSize: '8.5px' } }, e.locs.map(l => sName(l)).join(', ')),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'var(--mono)', color: costColor(e.costPenaltySum) } }, dol(e.costPenaltySum)),
          )))
        )
      ),

    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '🕐 Recent Violations (' + recent.length + (windowed.length > recent.length ? ' of ' + windowed.length : '') + ')'),
    !recent.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)' } }, 'No violations in this window.')
      : div({ style: { overflowX: 'auto' } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 780 } },
          thead(null, tr(null,
            ...['Date', 'Store', 'Employee', 'Category', 'Title', 'Dismissed', 'Cost Δ'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 5 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          tbody(null, ...recent.map((r, i) => tr({ key: r.loc + '|' + r.complianceWarningId + '|' + i, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', color: 'var(--text3)', fontFamily: 'var(--mono)', whiteSpace: 'nowrap' } }, r.shiftDate ? String(r.shiftDate).slice(0, 10) : '—'),
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' } }, sName(r.loc)),
            td({ style: { padding: '5px 8px', color: 'var(--text2)', fontSize: '8.5px' } }, r.employeeName || '—'),
            td({ style: { padding: '5px 8px', color: 'var(--text2)', fontSize: '8.5px' } }, r.category || '—'),
            td({ style: { padding: '5px 8px', color: 'var(--text3)', fontSize: '8.5px' } }, r.title || r.description || '—'),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontSize: '8.5px' } }, r.isDismissed ? 'Yes' : 'No'),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'var(--mono)', color: costColor(r.costPenalty) } }, dol(r.costPenalty)),
          )))
        )
      ),
  );
}

function EmployeePerformancePanel({ ds }) {
  const { useMemo: uM } = React;
  const loadingRows = usePeopleLazyFill('employeePerformanceRows');
  const allRows = ds?.employeePerformanceRows || [];
  const asOf = uM(() => latestPeriodEnd(allRows), [allRows]);
  const storeSummary = uM(() => storePerformanceSummary(allRows), [allRows]);
  const lowAttendance = uM(() => lowAttendanceEmployees(allRows), [allRows]);

  const pct1 = v => v == null ? '—' : v.toFixed(1) + '%';
  const hrs = v => v == null ? '—' : v.toFixed(1) + 'h';

  const OUTER = { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto', padding: '14px 16px' };

  if (!allRows.length && loadingRows) {
    return div({ style: OUTER }, div({ 'data-people-loading': '1', style: { fontSize: '10px', color: 'var(--text3)' } }, 'Loading…'));
  }
  if (!allRows.length) {
    return div({ style: OUTER },
      div({ style: { fontSize: '10px', color: 'var(--text3)' } },
        'No employee-performance data yet. This tab reads LifeLenz\'s Data Explorer "Employee Performance" report, synced daily by scripts/lifelenz-employee-performance-pull.mjs — give the first sync a day to populate.'));
  }

  return div({ style: OUTER },
    div({ style: { fontSize: '9px', color: 'var(--text3)', lineHeight: 1.6, marginBottom: 10 } },
      'Per-employee reliability scorecard — attendance, drops/pickups/swaps, discipline and commendations — for the current rolling window' + (asOf ? ' (as of ' + asOf + ')' : '') + '. Richer than the store-only Attendance rollup: every row below is one employee, not a pooled store total.'),

    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '📊 By Store (' + storeSummary.length + ')'),
    !storeSummary.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)', marginBottom: 16 } }, 'No current-window data.')
      : div({ style: { overflowX: 'auto', marginBottom: 16 } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 680 } },
          thead(null, tr(null,
            ...['Store', 'Employees', 'Avg Attendance %', 'Absences', 'Late', 'Discipline', 'Commendations', 'Hours Worked'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 0 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          tbody(null, ...storeSummary.map((s, i) => tr({ key: s.loc, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' } }, sName(s.loc)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, s.employeeCount),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'var(--mono)', color: s.avgAttendanceRate != null && s.avgAttendanceRate < 80 ? '#ef4444' : 'var(--text)' } }, pct1(s.avgAttendanceRate)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, s.totalAbsences),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, s.totalLate),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, s.totalDisciplinaryActions),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, s.totalCommendations),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontFamily: 'var(--mono)' } }, hrs(s.totalWorkedHours)),
          )))
        )
      ),

    div({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, '🚩 Below 80% Attendance (' + lowAttendance.length + ')'),
    !lowAttendance.length
      ? div({ style: { fontSize: '10px', color: 'var(--text3)' } }, 'No one below the attendance floor this window.')
      : div({ style: { overflowX: 'auto' } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', minWidth: 620 } },
          thead(null, tr(null,
            ...['Store', 'Employee', 'Attendance %', 'Absences', 'Late', 'Scheduled', 'Worked'].map((l, i) =>
              th({ key: i, style: { textAlign: i > 1 ? 'right' : 'left', fontSize: '8px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px', padding: '4px 8px', borderBottom: '.5px solid var(--bdr)' } }, l)))),
          tbody(null, ...lowAttendance.map((r, i) => tr({ key: r.loc + '|' + r.geid, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { padding: '5px 8px', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' } }, sName(r.loc)),
            td({ style: { padding: '5px 8px', color: 'var(--text2)', fontSize: '8.5px' } }, r.employeeName || '—'),
            td({ style: { padding: '5px 8px', textAlign: 'right', fontWeight: 700, fontFamily: 'var(--mono)', color: '#ef4444' } }, pct1(r.attendanceRate)),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, r.absentCount),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontFamily: 'var(--mono)' } }, r.lateCount),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontFamily: 'var(--mono)' } }, r.scheduledCount),
            td({ style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text3)', fontFamily: 'var(--mono)' } }, r.workedCount),
          )))
        )
      ),
  );
}

export { DARDaypartPanel, ProductMixPanel, LaborAnalyticsPanel, PayEventsReportPanel, OperatorSummaryPanel, ModelAssignmentPanel, StoreKBEditor, ScheduleDisciplinePanel, ComplianceAuditPanel, EmployeePerformancePanel, _pushBlob, _readBlobLocal, _hydrateBlob, _normalizeDialedIn };
