// @ts-nocheck
import * as React from 'react';
import { STORE_NAMES, sName, sNameC, DOW_BASE, DEFAULT_TARGETS, DEF_SETTINGS, MODEL_CODE_LABELS, STORE_COORDS, EVENT_TYPES, EVENT_TYPE_GROUPS, getKB, INV_ORG_COORDS, DEFAULT_MODEL_ASSIGNMENTS, STORE_KB, VLH_DT_TYPES, VLH_IN_STORE, VLH_KITCHEN, VLH_GUIDE, VLH_COFFEE, supervisorOf, isStoreNotYetOpenOn, activeStoreLocs, activeStoreCount } from '../constants.js';
import { tolMergedTarget } from '../engine/tolerance-status.js';
import { dKey, addD, dowOf, dFmt, nDK, weekStartOf } from '../utils/date.js';
import { ClosedStoreNote } from '../components/ClosedStoreNote.js';
import { isHoliday } from '../utils/holidays.js';
import { forecastDay, getWeatherNote, getDIRecommendation, fetchLY, getStoreOrg, getModelAssignment, InfoIcon, fetchRow } from '../engine/forecast.js';
import { businessDate, lastClosedBusinessDay, acknowledge, pruneAcks, partitionAcked, ATTENTION_ACK_SETTING_KEY, buildAckHistory } from '../engine/swing-feed.js';
import { SEV_META, groupAttentionByStore } from '../engine/attention-feed.js';
import { pushBlob as _pushBlob, readBlobLocal as _readBlobLocal, hydrateBlob as _hydrateBlob, normalizeDialedIn as _normalizeDialedIn } from '../lib/blob-sync.js';
import { runWhyEngineScan, diagnoseMiss, runWhyEngineDistrict, CauseLinks } from '../engine/why.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs, useCustomLocationGroups } from '../components/PanelControls.js';
import { RoutePanelShell, ModalShell } from '../components/ModalShell.js';
import { ReportExportMenu } from '../components/ReportExportMenu.js';
import { AlertBanner, statusFill } from '../components/PersonBadge.js';
import { TargetFieldConfigEditor } from '../components/TargetFieldConfigEditor.js';
import { applyFieldConfig } from '../engine/target-field-config.js';
import { weightedMean, ratioOfSums, ratioOfSumsDerived } from '../engine/weighted.js';
import { calibrateStore } from '../engine/backtest.js';
import { computeEventFactors } from '../utils/events.js';
import { EventEntryModal, EventRegistryModal, generateReviewPack } from '../features/calendar.js';
import { TH, f$, fN, escapeHtml as esc, withAlpha, fmtMoney, fmtCompact$ } from '../utils/fmt.js';
import { printHtml } from '../utils/print-html.js';
import { storeDistance, regionalRadius } from '../features/morning-brief.js';
import { storeTownState } from '../engine/locality.js';
import { idbClearAll, opfsClear } from '../db/index.js';
import { ExportDropdown, StoreCard, mdToNodes } from './store-dash.js';
import { useAttentionFeed, unpad } from './attention-now.js';
import { audit as _audit, check as _chk, checkInRange as _chkRange, weightedMean as _wmean, reconcile as _recon } from '../lib/accuracy.js';
import { listMonthlyTargetPeriods, loadMonthlyTargets, saveMonthlyTargets, supabase, saveForecastSnapshots, triggerSync, loadQsrFob, saveUserSetting, loadUserSetting, loadQsrProjections, loadQsrSecurityEventsCoverage, loadDataCompletenessIncidents, loadQsrActSummary, loadSalesLedger, addCoachingCycleNote, saveRecommendation, updateRecommendationOutcome, loadCustomMetricTargets, saveCustomMetricTarget } from '../lib/supabase.js';
import { PERFORMER_METRICS } from '../engine/top-bottom-performers.js';
import { dedupeKeyFor, outcomeDueAtForMonth, gradeOutcome } from '../engine/recommendation-ledger.js';
import { COACHING_METRICS, openCoachingCycles } from '../engine/coaching-loop.js';
import { detectAropJumps } from '../engine/pay-events.js';
import { classifyObviousPair } from '../engine/signal-registry.js';
import { PayEventModal } from './pay-event-modal.js';
import { metricSeries, metricAvg, metricDaily, metricSumRatio, ensureLazyFill, isLazyFillPending, isLazyFillError, ensureLazyFillWide, isLazyFillWideLoaded, isLazyFillWideError } from '../engine/metric-source.js';
import { fobSnapshotByStore, pLFoodCostFromRow } from '../engine/eom-inventory.js';
import { resolveLaborTarget } from '../engine/labor-basis.js';
import { computeStoreDataDiscipline, disciplineSummary } from '../engine/waste-discipline.js';
import { CORR_TARGETS, CORR_PREDICTORS, TARGET_METRIC_KEY, PREDICTOR_METRIC_KEY } from '../engine/correlation-predictors.js';
import { CoachingModal } from './coaching-modal.js';
import { callSageOnce, callSageStream } from '../lib/sage-client.js';
import { districtOpportunity, trailing6moRange, annualizedFromSixMo } from '../engine/opportunity-district.js';
import { computeOwnerSalesForecast } from '../engine/owner-sales-forecast.js';
import { computeLaborTpphForecast } from '../engine/owner-labor-tpph-forecast.js';
import { altitudeForRole } from '../engine/curated-home.js';
import { computeManualPullTriggers } from '../engine/manual-pull-triggers.js';
import { STREAMS } from '../engine/stream-freshness.js';

const h=React.createElement;
const div=(p,...c)=>h('div',p,...c);
const span=(p,...c)=>h('span',p,...c);
const btn=(p,...c)=>h('button',p,...c);
const tr=(p,...c)=>h('tr',p,...c);
const td=(p,...c)=>h('td',p,...c);
const label=(p,...c)=>h('label',p,...c);
const th=(p,...c)=>h('th',p,...c);
const tbl=(p,...c)=>h('table',p,...c);
const thead=(p,...c)=>h('thead',p,...c);
const tbody=(p,...c)=>h('tbody',p,...c);
const sel=(p,...c)=>h('select',p,...c);
const opt=(p,...c)=>h('option',p,...c);
const inp=(p,...c)=>h('input',p,...c);
const lbl=(p,...c)=>h('label',p,...c);

function AIInsightsTab({store, ds, settings}) {
  const {p, t, loc} = store;
  const wb = settings.weeksBack||6;  // component-level so render can use it
  const [insights, setInsights] = React.useState(null);
  const [loading,  setLoading]  = React.useState(false);
  const [error,    setError]    = React.useState(null);

  const generateInsights = async () => {
    setLoading(true); setError(null);

    const ctx = {
      store: STORE_NAMES[loc]||loc, loc,
      weeksBack: wb,
      oepe:        p.oepe?.toFixed(1),     tOepe: t.tOepe,
      tpph:        p.tpph?.toFixed(2),     tTpph: t.tTpph,
      kvst:        p.kvst?.toFixed(1),     tKvst: t.tKvst,
      kvsu:        p.kvsu?(p.kvsu*100).toFixed(1):null, tKvsu: t.tKvsu?(t.tKvsu*100).toFixed(1):null,
      labor:       p.laborPct?(p.laborPct*100).toFixed(2):null, tLabor: resolveLaborTarget(t)?(resolveLaborTarget(t)*100).toFixed(2):null,
      opsScore:    store.opsScore, ctrlScore: store.ctrlScore,
      cashOS:      p.cashOSPct?(p.cashOSPct*100).toFixed(3):null,
      tRedAPct:    p.tRedAPct?(p.tRedAPct*100).toFixed(2):null,
      otHrs:       p.otHrs?.toFixed(1),
      avgCheck:    p.avgCheck>0?p.avgCheck.toFixed(2):'N/A', tAvgCheck: t.tAvgCheck>0?t.tAvgCheck.toFixed(2):'N/A',
      t2wTrend:    p.t2w?(p.t2w*100).toFixed(1):null,
      t6wSales:    Math.round(p.weeklySales||p.avgSales||0),
    };

    const prompt = `You are an expert McDonald's district analytics consultant reviewing performance data for ${ctx.store} (store #${ctx.loc}).

Here is the last ${ctx.weeksBack}-week performance summary:
- OEPE: ${ctx.oepe}s (target ≤${ctx.tOepe}s) — ${ctx.oepe>ctx.tOepe?"OVER target by "+(ctx.oepe-ctx.tOepe).toFixed(1)+'s':'at or under target'}
- TPPH: ${ctx.tpph} (target ≥${ctx.tTpph}) — ${ctx.tpph<ctx.tTpph?'UNDER target':'meeting target'}
- KVS Time: ${ctx.kvst}s (target ≤${ctx.tKvst}s)
- KVS Usage: ${ctx.kvsu}% (target ≥${ctx.tKvsu}%)
- Labor %: ${ctx.labor}% (target ${ctx.tLabor}%)
- Cash O/S: ${ctx.cashOS}% (target ≤0.5%)
- T-Red After %: ${ctx.tRedAPct}%
- OT Hours/day: ${ctx.otHrs}
- Avg Check: $${ctx.avgCheck} (target $${ctx.tAvgCheck})
- Ops Score: ${ctx.opsScore}/100 | Controls Score: ${ctx.ctrlScore}/100
- 2-Week Sales Trend: ${ctx.t2wTrend}% vs prior 2 weeks
- Weekly Sales Avg: $${ctx.t6wSales.toLocaleString()}

Based on this data, provide:
1. **Top 3 Priority Actions** — the highest-leverage improvements this store should make RIGHT NOW, with specific operational steps, not generic advice
2. **Key Correlation Finding** — identify any metric relationships that stand out (e.g., if OEPE is high AND TPPH is low, that suggests staffing not speed; if labor is over AND OT is high, that's a scheduling problem not a hiring problem)
3. **One Positive** — what is this store doing well that should be protected/replicated
4. **Risk Flag** — any metric combination that should prompt a personal visit or coaching conversation

Be specific, quantitative, and direct. This is for a district manager who knows their business.`;

    try {
      const text = await callSageOnce([{role:'user', content:prompt}]);
      setInsights(text);
    } catch(e){ setError('AI call failed: '+e.message); }
    setLoading(false);
  };

  // Parse AI response: split on clearly-labeled section headers so each renders in its own card
  const parseSections = (text) => {
    if(!text) return [];
    // Split on numbered top-level items or standalone bold headers at line start
    const raw = text.split(/(?=\n(?:\d+\.\s+\*\*|\*\*(?:Top|Key|One |Risk|Priority|Action|Finding|Positive|Visit|Flag|Summary|Recommendation)))/i);
    return raw.map(s=>s.trim()).filter(Boolean);
  };
  const sections = parseSections(insights);

  const sectionStyle = (sec) => {
    const s = sec.toLowerCase();
    if(s.includes('risk')||s.includes('visit')||s.includes('flag')||s.includes('concern'))
      return{bg:'rgba(239,68,68,.06)',bdr:'rgba(239,68,68,.25)'};
    if(s.includes('positive')||s.includes('doing well')||s.includes('strength')||s.includes('protect'))
      return{bg:'rgba(16,185,129,.06)',bdr:'rgba(16,185,129,.25)'};
    if(s.includes('correlation')||s.includes('pattern')||s.includes('relationship')||s.includes('finding'))
      return{bg:'rgba(96,165,250,.06)',bdr:'rgba(96,165,250,.25)'};
    return{bg:'var(--surf2)',bdr:'var(--bdr)'};
  };

  return div({style:{padding:2}},
    div({style:{display:'flex',alignItems:'center',gap:10,marginBottom:12}},
      div(null,
        div({style:{fontSize:'13px',fontWeight:700}},'💡 AI Performance Insights'),
        div({style:{fontSize:'10px',color:'var(--text3)',marginTop:2}},
          'Claude analyzes this store\'s metrics and returns prioritized, specific recommendations.')
      ),
      btn({className:'btn btn-a',style:{marginLeft:'auto',padding:'6px 16px'},
        onClick:generateInsights, disabled:loading},
        loading ? '⏳ Analyzing…' : insights ? '↻ Refresh' : '⚡ Generate Insights')
    ),

    error&&div({style:{background:'rgba(239,68,68,.08)',border:'.5px solid rgba(239,68,68,.3)',
      borderRadius:'var(--r)',padding:'10px 14px',fontSize:'10px',color:'var(--crit)',marginBottom:10}},error),

    !insights&&!loading&&!error&&div({style:{color:'var(--text3)',fontSize:'11px',textAlign:'center',padding:'32px 16px',
      border:'.5px dashed var(--bdr)',borderRadius:'var(--rl)',marginBottom:10}},
      '📊 Hit \"Generate Insights\" to have Claude review this store\'s metrics and surface the highest-leverage opportunities.'),

    loading&&div({style:{textAlign:'center',padding:32,color:'var(--text3)'}},
      div({style:{fontSize:'11px',marginBottom:8}},'🤖 Analyzing '+wb+'-week performance data…'),
      div({style:{fontSize:'10px'}},'Claude is reviewing OEPE, labor, controls, check avg, and trend data...')),

    insights&&div(null,
      sections.length > 1
        ? sections.map((sec,i)=>{
            const {bg,bdr} = sectionStyle(sec);
            return div({key:i,style:{background:bg,border:`.5px solid ${bdr}`,borderRadius:'var(--r)',
              padding:'10px 14px',marginBottom:8}},
              ...mdToNodes(sec));
          })
        : div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'12px 16px'}},
            ...mdToNodes(insights)),
      div({style:{fontSize:'9px',color:'var(--text3)',marginTop:8,textAlign:'right'}},
        'Assembled from this store’s real last-'+wb+'-week metrics, with Claude writing the narrative — AI can make mistakes, so verify before acting on it. Reload or refresh to update.')
    )
  );
}

// AI BACKTEST ANOMALY SCANNER

// ── Manual Event Entry Modal (Phase 1b) ────────────────────────────────────────
// Lets the user tag ANY date at ANY location — no scan required.
// Supports single dates and date ranges (tags each day individually with rangeId).

function importReview(file, onTagEvent, onDone) {
  const reader=new FileReader();
  reader.onload=e=>{
    try{
      const data=JSON.parse(e.target.result);
      const loc=data.loc;
      let count=0;
      (data.responses||[]).forEach(r=>{
        if(!r.type&&!r.note) return; // skip unreviewed
        const evType=r.type||'other';
        const et=EVENT_TYPES[evType]||EVENT_TYPES.other;
        const note=r.note||r.label||et.label;
        onTagEvent(loc,r.dk,note,evType,{tagLabel:r.label||et.label,source:'GM Review Import',tags:[{type:evType,...et}]});
        count++;
      });
      onDone&&onDone(count,data.storeName||loc);
    }catch(err){alert('Could not read review file: '+err.message);}
  };
  reader.readAsText(file);
}


// EVENT REGISTRY MODAL
// Shows ALL tagged events from userEvents — independent of scan results.
// Searchable, filterable, exportable as CSV.

// FOB ANALYSIS PANEL — Session 1
// Mirrors the QSRSoft FOB/Operations Report format.
// Data: ds.fobRows | Targets: DEFAULT_TARGETS[loc] per store
// Month-only selection (as per business requirement).
const FOB_COMP=[
  {key:'compWaste',  tgt:'tCompWaste',  label:'Completed Waste',     icon:'🗑', threshold:0.001,  lower:true,  qsrPage:'fob',  qsrField:'Comp Waste %'},
  {key:'rawWaste',   tgt:'tRawWaste',   label:'Raw Waste',           icon:'🥩', threshold:0.001,  lower:true},
  {key:'condiment',  tgt:'tCondiment',  label:'Condiments',          icon:'🧂', threshold:0.001,  lower:true,  qsrPage:'fob',  qsrField:'Condiment %'},
  {key:'empMeal',    tgt:'tEmpFood',    label:'Emp / Mgr Meals',     icon:'🍔', threshold:0.001,  lower:true,  qsrPage:'fob',  qsrField:'Emp Meal %'},
  {key:'statVar',    tgt:'tStatLoss',   label:'Variance Stat',       icon:'📊', threshold:0.002,  lower:true,  qsrPage:'cash', qsrField:'Stat Var %'},
  {key:'unexplained',tgt:'tUnex',       label:'Unexplained',         icon:'❓', threshold:0.0005, lower:true,  qsrPage:'cash', qsrField:'Unexplained %'},
  {key:'fobPct',     tgt:'tFOBTarget',  label:'Food Over Base (FOB)',icon:'📈', threshold:0.003,  lower:true,  sep:true, qsrPage:'fob', qsrField:'FOB %'},
  {key:'baseFoodPct',tgt:'tFOBBase',    label:'Base Food',           icon:'🥗', threshold:0.005,  lower:true,  actionable:false, qsrPage:'fob',  qsrField:'Base Food %'},
  {key:'discCoupon', tgt:'tDiscCoupPct',label:'Discounts / Coupons', icon:'🎫', threshold:0.003,  lower:false, note:'Lower is favorable — means more discount activity vs. sales', qsrPage:'fob', qsrField:'Disc Coupon %'},
  {key:'pLFoodPct',  tgt:'tFOBTotal',   label:'Total Food Cost',     icon:'💰', threshold:0.005,  lower:true,  isTotal:true, qsrPage:'fob', qsrField:'P & L Food Cost %'},
];

// FOB Focus View (owner-approved reskin pilot, 2026-10-07) — a plain-language first read of the
// SAME FOB_COMP/rootCauseItems data the Classic table already computes, not a new diagnosis. One
// generic "what to check next" hint per component, worded as a next step rather than a verdict —
// this is deliberately NOT "it's portioning, not theft": the real data model has no portion-
// variance line, so the hint only ever names what IS actually tracked (Variance Stat is a
// register/cash-control line, not a food-prep one — worded that way on purpose).
const FOB_ACTION_HINTS = {
  compWaste:  'check completed-waste logging and prep discipline on this shift',
  rawWaste:   'spot-check raw/prep waste logging and portioning with the AM',
  condiment:  'check condiment dispense calibration and portion packet counts',
  empMeal:    'verify employee/manager meal discounts are being rung correctly',
  statVar:    'reconcile register stat variance with the GM — a cash-control line, not food prep',
  unexplained:'cross-check waste-entry discipline and recent inventory counts — the catch-all for untracked loss',
};

function computeFOBMetrics(fobRows, allTargets, selLoc, selMonth){
  const monthRows=(fobRows||[]).filter(r=>{
    if(r.sales<=0) return false;
    if(selLoc!=='all'&&r.loc!==selLoc) return false;
    if(selMonth&&r.date){const ym=r.date.toISOString().slice(0,7);if(ym!==selMonth)return false;}
    return true;
  });
  if(!monthRows.length) return null;
  // Dispatch #102 — qsr_fob (and a manual Ops-Report FOB sheet with a real per-row Business Date
  // column, per parseFOBData) both carry ONE ROW PER (loc, date), but the dollar fields on that
  // row are a PERIOD-TO-DATE snapshot as of that date, not a daily increment — the same QSRSoft
  // FOB report re-published under every date already pulled/uploaded this month. Summing every
  // row therefore adds the same monthly total to itself once per row (measured 24x for a
  // 23-elapsed-day month). fobSnapshotByStore (engine/eom-inventory.js) already established the
  // fix for this exact row shape elsewhere in the codebase — keep only the LATEST-dated row per
  // loc before aggregating. Mirrored here rather than imported: fobSnapshotByStore's own
  // signature works off the raw qsr_fob $ field names (compWasteAmt, prodSalesAmt, …), while
  // `monthRows` here is this panel's already-normalized ratio shape (compWaste as a %, cloud AND
  // manual sources merged by fobRowsEff) — the reusable part is the SELECTION rule (latest date
  // wins, one row survives per loc), which is what's duplicated below.
  // Safe for BOTH sources without telling them apart: fobRowsEff (its construction, ~"cloudFobRows.map")
  // never mixes cloud and manual rows for the same (loc, month) — a month is either fully covered by
  // cloud's daily snapshots or, when the cloud has no row for it at all, filled entirely by manual
  // rows — so grouping by loc alone within this already-month-filtered set is equivalent to grouping
  // by (loc, month) for either source. And where a source genuinely already had one row per (loc,
  // month) (e.g. a period-summary manual upload with no Business Date column), collapsing to "latest"
  // is a no-op — there's only one row to pick.
  const latestByLoc={};
  monthRows.forEach(r=>{
    const k=r.date?r.date.toISOString().slice(0,10):'';
    const cur=latestByLoc[r.loc];
    if(!cur||k>cur.key) latestByLoc[r.loc]={row:r,key:k};
  });
  const rows=Object.values(latestByLoc).map(v=>v.row);
  const totalSales=rows.reduce((a,r)=>a+r.sales,0);
  const locTotals={}; // for per-location breakdown
  rows.forEach(r=>{if(!locTotals[r.loc])locTotals[r.loc]={sales:0,rows:[]};locTotals[r.loc].sales+=r.sales;locTotals[r.loc].rows.push(r);});
  // Get district-level weighted targets
  const tgtLocs=selLoc!=='all'?[selLoc]:Object.keys(locTotals);
  const result={totalSales,rowCount:rows.length,locCount:Object.keys(locTotals).length};
  FOB_COMP.forEach(c=>{
    // Weighted actual — null-aware: rows that don't report this metric (e.g. cloud
    // qsr_fob rows carry no Total Food Cost %) are excluded from the weighting, and
    // if NO row reports it the metric is null (rendered "—") rather than a false 0.
    const contrib=rows.filter(r=>r[c.key]!=null);
    const cSales=contrib.reduce((a,r)=>a+r.sales,0);
    const wPct=cSales>0?contrib.reduce((a,r)=>a+r[c.key]*r.sales,0)/cSales:null;
    // Weighted target (use store-specific targets weighted by sales)
    const wTgt=totalSales>0?tgtLocs.reduce((a,loc)=>{
      const s=locTotals[loc]?.sales||0;
      const t=(allTargets&&allTargets[loc]&&allTargets[loc][c.tgt])||0;
      return a+t*s;
    },0)/totalSales:0;
    const diffPct=wPct==null?null:wPct-wTgt; // positive = over target (unfavorable for cost metrics)
    const diffDollar=diffPct==null?null:diffPct*totalSales;
    // Per-location breakdown (also null-aware)
    const locBreakdown=Object.entries(locTotals).map(([loc,d])=>{
      const lc=d.rows.filter(r=>r[c.key]!=null);
      const lcSales=lc.reduce((a,r)=>a+r.sales,0);
      const lPct=lcSales>0?lc.reduce((a,r)=>a+r[c.key]*r.sales,0)/lcSales:null;
      const lTgt=(allTargets&&allTargets[loc]&&allTargets[loc][c.tgt])||wTgt;
      return{loc,pct:lPct,tgt:lTgt,diff:lPct==null?null:lPct-lTgt,dollar:lPct==null?null:(lPct-lTgt)*d.sales,sales:d.sales};
    }).sort((a,b)=>Math.abs(b.diff||0)-Math.abs(a.diff||0)); // sorted by biggest variance
    result[c.key]={actual:wPct,target:wTgt,diffPct,diffDollar,actualDollar:wPct==null?null:wPct*totalSales,locBreakdown,hasData:wPct!=null};
  });
  return result;
}

// LABOR ANALYTICS DASHBOARD  (v163)
// Period-selectable labor intelligence: Labor%, TPPH, OT, Act vs Need, AROP
// Tabs: Overview | Rankings | Day of Week | 6-Week Trend
// Data: ds.laborRows + ds.ctrlRows  ·  Targets: DEFAULT_TARGETS per store
// OPERATOR PERFORMANCE SUMMARY  (v169)
// Groups stores by operator (INV_ORG_COORDS.op) and shows aggregated
// sales, labor, service, and controls metrics with store drill-down.
// COMPREHENSIVE BACKTEST ENGINE  (v179 — Build 3)
// Runs all 3 models (LY Adj, DI, Default Trend) against all loaded
// historical actuals for every store. Computes MAPE per model per
// standard period. Identifies best model by period. Shows goal-seek
// improvement if different DI params had been used.
// STORE KNOWLEDGE BASE EDITOR  (v181)
// Lets the user view and edit operational notes + tags per location.
// Edits are persisted to localStorage and merged over the STORE_KB
// constant at runtime via getKB(loc). Used by: Ops Analysis, Anomaly
// Scanner, Pre-Forecast Brief, Backtest interpretation, DI warnings.
// METRIC CORRELATION EXPLORER  (v183 — New Tools)
// For each store: Pearson correlation between operational metrics and
// sales/GC outcomes. Shows which levers most drive results.
// Computed from all available ctrlRows + laborRows + opsRows.
// ─── Correlation analysis — module-level shared constants ────────────────────
// CORR_TARGETS/CORR_PREDICTORS moved to src/engine/correlation-predictors.js under dispatch
// #195 (2026-08-28) — shared with the merged Correlations tab in Signals (signals.js) without
// that tab needing a static import of this whole (8000+ line) module. Still used here by
// computeAllCorrelations/computeMetricAverages/DistrictLensPanel below, unchanged.

const corrPearson = (xs, ys) => {
  if(xs.length < 10) return null;
  const mx=xs.reduce((a,b)=>a+b)/xs.length, my=ys.reduce((a,b)=>a+b)/ys.length;
  let num=0, dxa=0, dya=0;
  for(let i=0;i<xs.length;i++){const dx=xs[i]-mx,dy=ys[i]-my;num+=dx*dy;dxa+=dx*dx;dya+=dy*dy;}
  const denom=Math.sqrt(dxa*dya);
  return denom===0?null:num/denom;
};

// Auto-first per-day series (metric-source.js's metricSeries) — same fix signature #2 already
// gave computeMetricAverages below: this used to join RAW ds.laborRows/opsRows/ctrlRows rows by
// date, manual-upload-only, so the correlation explorer went blank on any auto-only recent day
// (notes-61 measured labor_rows 16 days stale while every auto stream was current). Pairing is
// now per-metric-series-by-date instead of per-raw-row, but the value filter (x>0/y>0, dropping
// zero/negative readings) is preserved EXACTLY as it was, to avoid silently changing which days
// count toward a store's correlation beyond the sourcing fix itself.
// Full history, not a recency-capped window like computeMetricAverages' 90 days below — a
// correlation coefficient wants maximum sample size (n), not "current state"; the two functions
// answer different questions and intentionally use different windows. Matches the existing
// "load everything" idiom already used elsewhere in this file (e.g. the peer-comparison range).
function computeAllCorrelations(ds) {
  if(!ds||!ds.loaded) return {};
  const range={s:new Date('2000-01-01'), e:lastClosedBusinessDay()};
  // Active stores only (Duet card 5): the labels below say "across all N stores" -- N is the active fleet.
  const LOCS=activeStoreLocs();
  const result={};
  LOCS.forEach(loc=>{
    result[loc]={};
    const tgtSeries={};
    CORR_TARGETS.forEach(tgt=>{ tgtSeries[tgt.id]=metricSeries(ds,loc,range,TARGET_METRIC_KEY[tgt.id]); });
    const predSeries={};
    CORR_PREDICTORS.forEach(p=>{ const key=PREDICTOR_METRIC_KEY[p.id]; predSeries[p.id]=key?metricSeries(ds,loc,range,key):{}; });
    CORR_TARGETS.forEach(tgt=>{
      const tSeries=tgtSeries[tgt.id];
      const dates=Object.keys(tSeries);
      if(dates.length<10){result[loc][tgt.id]=[];return;}
      result[loc][tgt.id]=CORR_PREDICTORS.map(p=>{
        const pSeries=predSeries[p.id];
        const paired=dates.map(dk=>({x:pSeries[dk],y:tSeries[dk]}))
          .filter(({x,y})=>x!=null&&x>0&&y>0&&!isNaN(x)&&!isNaN(y));
        const r=corrPearson(paired.map(d=>d.x),paired.map(d=>d.y));
        const n=paired.length;
        const t=r!=null&&n>2?Math.abs(r)*Math.sqrt(n-2)/Math.sqrt(1-r*r):null;
        const sig=t!=null&&n>=10?(t>2.6?'strong':t>1.96?'sig':'weak'):null;
        return{...p,r,n,sig};
      }).filter(p=>p.r!=null).sort((a,b)=>Math.abs(b.r)-Math.abs(a.r));
    });
  });
  return result;
}

function computeMetricAverages(ds) {
  if(!ds||!ds.loaded) return {};
  const LOCS=activeStoreLocs();
  // Ends on the last CLOSED business day, not literal "now" (signature #4) — low-risk on a
  // 90-day average (one partial day is diluted ~1%), but a known-contaminated window left in
  // place is how this recurs a sixth time.
  const lastClosed90=lastClosedBusinessDay();
  const cutDate=addD(lastClosed90,-89);
  const range={s:cutDate, e:lastClosed90};
  const result={};
  LOCS.forEach(loc=>{
    result[loc]={};
    CORR_PREDICTORS.forEach(p=>{
      const key=PREDICTOR_METRIC_KEY[p.id];
      result[loc][p.id]=key?metricAvg(ds,loc,range,key):null;
    });
  });
  return result;
}

// ─── DISTRICT LENS PANEL ─────────────────────────────────────────────────────
function DistrictLensPanel({stores, ds, settings, onClose}) {
  const {useState:uSt, useMemo:uM} = React;

  // View As Role scoping (owner-directed audit, 2026-11-11) -- ALL_LOCS used to enumerate every
  // store in the system (Object.keys(STORE_NAMES)) regardless of the `stores` prop this panel
  // receives, so the correlation heatmap/opportunity ranking/OK-FL summaries could reach any
  // store in the company even while an admin/owner was simulating a lower role's narrower
  // scope. Derive ALL_LOCS from the `stores` prop instead -- identical to the full company list
  // for a real, unscoped login. Every downstream read here (distAvgs, okLocs/flLocs, etc.) is
  // already keyed off this list, so narrowing it alone closes the leak.
  const ALL_LOCS = uM(()=>(stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc).sort((a,b)=>(STORE_NAMES[a]||a).localeCompare(STORE_NAMES[b]||b)),[stores]);
  const okLocs   = uM(()=>ALL_LOCS.filter(l=>(INV_ORG_COORDS[l]||{}).state!=='FL'),[ALL_LOCS]);
  const flLocs   = uM(()=>ALL_LOCS.filter(l=>(INV_ORG_COORDS[l]||{}).state==='FL'),[ALL_LOCS]);

  const [activeTab,   setActiveTab]   = uSt('heatmap');
  const [outcome,     setOutcome]     = uSt('sales');
  const [lensMetric,  setLensMetric]  = uSt('oepe');
  const [narrative,   setNarrative]   = uSt('');
  const [narLoading,  setNarLoading]  = uSt(false);

  const allCorrs   = uM(()=>computeAllCorrelations(ds),[ds]);
  const metricAvgs = uM(()=>computeMetricAverages(ds),[ds]);

  const distAvgs = uM(()=>{
    const a={};
    CORR_PREDICTORS.forEach(p=>{
      const vals=ALL_LOCS.map(l=>metricAvgs[l]?.[p.id]).filter(v=>v!=null);
      a[p.id]=vals.length?vals.reduce((s,v)=>s+v)/vals.length:null;
    });
    return a;
  },[metricAvgs,ALL_LOCS]);

  const hasData = ds?.loaded && ALL_LOCS.some(l=>Object.values(allCorrs[l]||{}).some(arr=>arr.length>0));

  const corrColor = r=>{
    if(r===null||Math.abs(r)<0.05) return 'var(--surf2)';
    const abs=Math.min(Math.abs(r)/0.65,1);
    const alpha=0.1+abs*0.8;
    return r>0?`rgba(52,211,153,${alpha})`:`rgba(244,63,94,${alpha})`;
  };

  const fmtVal = (pid,v)=>{
    if(v==null) return '—';
    if(pid==='oepe'||pid==='r2p') return Math.round(v)+'s';
    if(['park','labor','cashOS','tRedA','discPct','fobPct'].includes(pid)) return (v*100).toFixed(2)+'%';
    if(pid==='tpph') return v.toFixed(1);
    if(pid==='otHrs') return v.toFixed(1)+'h';
    return v.toFixed(1);
  };

  const oppRanking = uM(()=>ALL_LOCS.map(loc=>{
    const corrs=allCorrs[loc]?.[outcome]||[];
    if(!corrs.length) return null;
    const top=corrs[0];
    const sa=metricAvgs[loc]?.[top.id], da=distAvgs[top.id];
    let gap=0;
    if(sa&&da&&da>0) gap=top.r<0?Math.max(0,(sa-da)/da):Math.max(0,(da-sa)/da);
    return{loc,metric:top,sa,da,gap,score:Math.abs(top.r)*(1+Math.min(gap,1.5))};
  }).filter(Boolean).sort((a,b)=>b.score-a.score),[allCorrs,metricAvgs,distAvgs,outcome,ALL_LOCS]);

  const orgSummary = uM(()=>{
    const summarize=locs=>{
      const byId={};
      locs.forEach(loc=>(allCorrs[loc]?.[outcome]||[]).forEach(c=>{
        if(!byId[c.id]) byId[c.id]={...c,rs:[]};
        if(c.r!==null) byId[c.id].rs.push(c.r);
      }));
      return Object.values(byId)
        .map(m=>({...m,avgR:m.rs.reduce((a,b)=>a+b,0)/m.rs.length}))
        .filter(m=>m.rs.length>=Math.ceil(locs.length*0.5)&&Math.abs(m.avgR)>0.1)
        .sort((a,b)=>Math.abs(b.avgR)-Math.abs(a.avgR)).slice(0,5);
    };
    return{ok:summarize(okLocs),fl:summarize(flLocs)};
  },[allCorrs,outcome,okLocs,flLocs]);

  const generateNarrative = async()=>{
    setNarLoading(true); setNarrative('');
    try{
      const outL=outcome==='sales'?'daily sales':outcome==='gc'?'guest count':'average check size';
      const fmtTop=arr=>arr.slice(0,3).map(m=>`${m.shortL} (avg r=${m.avgR.toFixed(2)})`).join(', ')||'insufficient data';
      const fmtOpp=oppRanking.slice(0,3).map(o=>`${STORE_NAMES[o.loc]||o.loc}: lever is ${o.metric.shortL} (r=${o.metric.r.toFixed(2)}, ${Math.round(o.gap*100)}% gap)`).join('; ')||'insufficient data';
      const prompt=`Correlation analysis for a 27-store district:

Oklahoma (MCDOK, ${okLocs.length} stores) — top metrics linked to ${outL}: ${fmtTop(orgSummary.ok)}
Florida Panhandle (Emerald Arches, ${flLocs.length} stores) — top metrics linked to ${outL}: ${fmtTop(orgSummary.fl)}

Top 3 coaching opportunities (store with strongest lever + biggest gap from district average):
${fmtOpp}

Write a 3-paragraph executive summary (no headers, no bullets):
1. What consistently moves the needle across the whole district for ${outL}
2. How Oklahoma and Florida differ operationally and what that reveals
3. The top 3 specific coaching actions — name each store and lever

Tone: practical, direct, written for a district manager presenting to a field consultant.`;
      const text = await callSageOnce(
        [{role:'user', content:prompt}],
        'You are a McDonald\'s district performance analyst.',
      );
      setNarrative(text||'No narrative generated.');
    }catch(e){setNarrative('Error: '+e.message);}
    finally{setNarLoading(false);}
  };

  // ── Heatmap ──────────────────────────────────────────────────────────────
  const hmRow=loc=>{
    const corrs=allCorrs[loc]?.[outcome]||[];
    const byId={}; corrs.forEach(c=>{byId[c.id]=c.r;});
    return tr({key:loc,style:{borderBottom:'.5px solid var(--bdr)'}},
      td({style:{padding:'3px 8px',fontSize:'10px',color:'var(--text2)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',maxWidth:158}},
        STORE_NAMES[loc]||loc),
      ...CORR_PREDICTORS.map(p=>{
        const r=byId[p.id]??null, abs=r!==null?Math.abs(r):0;
        return td({key:p.id,style:{padding:'2px',textAlign:'center'},
          title:r!==null?`${p.shortL}: r=${r>0?'+':''}${r.toFixed(3)}`:`${p.shortL}: no data`},
          div({style:{width:46,height:22,borderRadius:4,background:corrColor(r),margin:'0 auto',
            display:'flex',alignItems:'center',justifyContent:'center',
            fontSize:'8px',fontFamily:'var(--mono)',
            color:abs>0.3?'rgba(0,0,0,.8)':'var(--text3)',fontWeight:700}},
            r!==null&&abs>0.2?(r>0?'+':'')+r.toFixed(2):null)
        );
      })
    );
  };

  const renderHeatmap=()=>div(null,
    div({style:{fontSize:'10px',color:'var(--text3)',lineHeight:1.7,marginBottom:10,padding:'9px 12px',
      background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)'}},
      span({style:{fontWeight:600,color:'var(--text2)'}},'Heatmap: '),
      'Each cell shows the Pearson correlation (r) between an ops metric and your selected outcome across the last 90 days for that store. ',
      span({style:{fontWeight:600,color:'#10b981'}},'Green'),
      ' = positive link (metric goes up → outcome goes up). ',
      span({style:{fontWeight:600,color:'var(--crit)'}},'Red'),
      ' = inverse link. Darker = stronger. Use this to see at a glance which levers matter most — and where.'
    ),
    tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
      thead(null,tr(null,
        th({style:{width:158,textAlign:'left',padding:'4px 8px',color:'var(--text3)',fontSize:'9px',fontWeight:600}},'Store'),
        ...CORR_PREDICTORS.map(p=>th({key:p.id,style:{textAlign:'center',padding:'4px 3px',color:'var(--text3)',fontSize:'9px',fontWeight:600,minWidth:50}},p.shortL))
      )),
      tbody(null,
        tr(null,td({colSpan:CORR_PREDICTORS.length+1,style:{padding:'5px 8px 3px',fontSize:'9px',fontWeight:700,
          textTransform:'uppercase',letterSpacing:'.6px',color:'var(--amber)',
          background:'rgba(255,199,44,.04)',borderTop:'.5px solid var(--bdr)'}},'🏛 Oklahoma — MCDOK')),
        ...okLocs.map(hmRow),
        tr(null,td({colSpan:CORR_PREDICTORS.length+1,style:{padding:'8px 8px 3px',fontSize:'9px',fontWeight:700,
          textTransform:'uppercase',letterSpacing:'.6px',color:'#34d399',
          background:'rgba(52,211,153,.04)',borderTop:'.5px solid var(--bdr)'}},'🌴 Florida Panhandle — Emerald Arches')),
        ...flLocs.map(hmRow)
      )
    ),
    div({style:{display:'flex',alignItems:'center',gap:12,marginTop:10,padding:'7px 12px',
      background:'var(--surf2)',borderRadius:'var(--r)',border:'.5px solid var(--bdr)',
      fontSize:'9px',color:'var(--text3)',flexWrap:'wrap'}},
      span(null,'Color key:'),
      ...[-0.6,-0.3,0.3,0.6].map((r,i)=>div({key:i,style:{display:'flex',alignItems:'center',gap:4}},
        div({style:{width:14,height:14,borderRadius:2,background:corrColor(r)}}),
        span(null,(r<0?'Neg ':'Pos ')+Math.abs(r).toFixed(1))
      )),
      div({style:{marginLeft:'auto',fontStyle:'italic'}},'Green = positive · Red = negative · Darker = stronger')
    )
  );

  // ── Metric Lens ───────────────────────────────────────────────────────────
  const lensRow=(row,maxAbs)=>{
    const abs=Math.abs(row.r), col=corrColor(row.r);
    const barW=maxAbs>0?abs/maxAbs*100:0;
    const strL=abs>0.5?'Very Strong':abs>0.35?'Moderate':abs>0.2?'Some Link':'Minimal';
    return div({key:row.loc,style:{display:'flex',alignItems:'center',gap:8,padding:'6px 4px',
      borderBottom:'.5px solid var(--bdr)'}},
      div({style:{width:150,fontSize:'10px',color:'var(--text2)',flexShrink:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},STORE_NAMES[row.loc]||row.loc),
      div({style:{flex:1,height:14,background:'var(--surf2)',borderRadius:3,overflow:'hidden'}},
        div({style:{width:barW+'%',height:'100%',background:col,borderRadius:3}})),
      div({style:{width:54,textAlign:'right',fontSize:'9px',fontFamily:'var(--mono)',color:col,fontWeight:700,flexShrink:0}},
        (row.r>0?'+':'')+row.r.toFixed(3)),
      div({style:{width:68,textAlign:'right',fontSize:'9px',color:abs>0.2?col:'var(--text3)',flexShrink:0}},strL),
      div({style:{width:38,textAlign:'right',fontSize:'8px',color:'var(--text3)',flexShrink:0}},row.n+'d')
    );
  };

  const renderLens=()=>{
    const pred=CORR_PREDICTORS.find(p=>p.id===lensMetric);
    const rows=ALL_LOCS.map(loc=>{
      const c=(allCorrs[loc]?.[outcome]||[]).find(c=>c.id===lensMetric);
      return{loc,r:c?.r??null,n:c?.n??0};
    }).filter(r=>r.r!==null).sort((a,b)=>Math.abs(b.r)-Math.abs(a.r));
    const maxAbs=rows.length?Math.max(...rows.map(r=>Math.abs(r.r))):1;
    return div(null,
      div({style:{fontSize:'10px',color:'var(--text3)',lineHeight:1.7,marginBottom:10,padding:'9px 12px',
        background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)'}},
        span({style:{fontWeight:600,color:'var(--text2)'}},'Metric Lens: '),
        'Pick one ops metric to see how strongly it correlates with your selected outcome across all '+activeStoreCount()+' stores, ranked by relationship strength. The bar length shows relative strength — longer = matters more. Use this to identify which metric deserves a coaching focus district-wide.'
      ),
      div({style:{display:'flex',gap:6,flexWrap:'wrap',marginBottom:12}},
        ...CORR_PREDICTORS.map(p=>btn({key:p.id,
          style:{padding:'4px 10px',borderRadius:'var(--r)',cursor:'pointer',fontSize:'10px',
            border:'.5px solid '+(lensMetric===p.id?'rgba(245,158,11,.4)':'var(--bdr)'),
            background:lensMetric===p.id?'var(--adim)':'transparent',
            color:lensMetric===p.id?'var(--amber)':'var(--text3)',
            fontWeight:lensMetric===p.id?700:400},
          onClick:()=>setLensMetric(p.id)},p.shortL))
      ),
      pred&&div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'10px 14px',marginBottom:12}},
        div({style:{fontSize:'12px',fontWeight:700,color:'var(--text)',marginBottom:3}},pred.l),
        div({style:{fontSize:'10px',color:'var(--text3)',lineHeight:1.6}},pred.note)
      ),
      rows.length===0
        ?div({style:{color:'var(--text3)',padding:'40px 20px',textAlign:'center',fontSize:'11px'}},'No correlation data for this metric. Load an Operations Report.')
        :div(null,
          div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:6,fontWeight:600,textTransform:'uppercase',letterSpacing:'.5px'}},'🏛 Oklahoma'),
          ...rows.filter(r=>okLocs.includes(r.loc)).map(r=>lensRow(r,maxAbs)),
          div({style:{fontSize:'9px',color:'var(--text3)',marginTop:12,marginBottom:6,fontWeight:600,textTransform:'uppercase',letterSpacing:'.5px'}},'🌴 Florida Panhandle'),
          ...rows.filter(r=>flLocs.includes(r.loc)).map(r=>lensRow(r,maxAbs))
        )
    );
  };

  // ── Opportunity Ranker ────────────────────────────────────────────────────
  const renderOpportunity=()=>div(null,
    div({style:{fontSize:'10px',color:'var(--text3)',lineHeight:1.7,marginBottom:12,padding:'9px 12px',
      background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)'}},
      span({style:{fontWeight:600,color:'var(--text2)'}},'Opportunity Score = '),
      '|correlation| × (1 + performance gap). High score = strong lever this store hasn\'t fully pulled yet — best ROI coaching target.'
    ),
    oppRanking.length===0
      ?div({style:{color:'var(--text3)',padding:'40px 20px',textAlign:'center',fontSize:'11px'}},'No data. Load an Operations Report.')
      :tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
        thead(null,tr({style:{borderBottom:'.5px solid var(--bdr)'}},
          ...['#','Store','Top Lever','r Value','Store Avg','Dist Avg','Gap','Score'].map((l,i)=>
            th({key:i,style:{padding:'5px 8px',fontSize:'8px',fontWeight:700,textTransform:'uppercase',
              letterSpacing:'.4px',color:'var(--text3)',textAlign:i>1?'right':'left'}},l))
        )),
        tbody(null,...oppRanking.filter(Boolean).map((o,i)=>{
          const isTop=i<5, sc=isTop?'#f59e0b':'var(--text3)';
          return tr({key:o.loc,style:{borderBottom:'.5px solid var(--bdr)',
            background:isTop?'rgba(245,158,11,.03)':'transparent'}},
            td({style:{padding:'6px 8px',fontWeight:700,color:sc,textAlign:'center',width:28,fontSize:'11px'}},'#'+(i+1)),
            td({style:{padding:'6px 8px',color:isTop?'var(--text)':'var(--text2)',fontWeight:isTop?600:400,fontSize:'10px'}},STORE_NAMES[o.loc]||o.loc),
            td({style:{padding:'6px 8px',textAlign:'right',color:'var(--text)',fontWeight:600}},o.metric.shortL),
            td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',
              color:o.metric.r>0?'#34d399':'var(--crit)',fontWeight:700}},
              (o.metric.r>0?'+':'')+o.metric.r.toFixed(3)),
            td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)'}},fmtVal(o.metric.id,o.sa)),
            td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)'}},fmtVal(o.metric.id,o.da)),
            td({style:{padding:'6px 8px',textAlign:'right',color:o.gap>0.15?'var(--crit)':'var(--text3)'}},
              o.gap>0.01?'+'+(o.gap*100).toFixed(2)+'%':'—'),
            td({style:{padding:'6px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:sc}},
              o.score.toFixed(2))
          );
        }))
      )
  );

  // ── Story ─────────────────────────────────────────────────────────────────
  const orgCard=(summary,key)=>{
    const acol=key==='ok'?'var(--amber)':'#34d399';
    const abg=key==='ok'?'rgba(255,199,44,.05)':'rgba(52,211,153,.04)';
    const abdr=key==='ok'?'rgba(255,199,44,.2)':'rgba(52,211,153,.15)';
    return div({style:{background:abg,border:'.5px solid '+abdr,borderRadius:'var(--rl)',padding:'14px 16px'}},
      div({style:{fontSize:'10px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.7px',color:acol,marginBottom:10}},
        key==='ok'?'🏛 Oklahoma — MCDOK':'🌴 Florida Panhandle — EA'),
      summary.length===0
        ?div({style:{fontSize:'10px',color:'var(--text3)'}},'Insufficient data')
        :div(null,...summary.map((m,i)=>{
          const col=Math.abs(m.avgR)>0.4?'#34d399':Math.abs(m.avgR)>0.2?'#f59e0b':'var(--text3)';
          return div({key:m.id,style:{display:'flex',alignItems:'center',gap:8,marginBottom:i<summary.length-1?6:0}},
            div({style:{width:18,height:18,borderRadius:3,fontSize:'9px',fontWeight:700,
              background:key==='ok'?'rgba(255,199,44,.15)':'rgba(52,211,153,.12)',
              color:acol,display:'flex',alignItems:'center',justifyContent:'center'}},'#'+(i+1)),
            div({style:{flex:1,fontSize:'10px',color:'var(--text2)'}},m.l),
            div({style:{fontSize:'9px',fontFamily:'var(--mono)',color:col,fontWeight:700}},
              (m.avgR>0?'+':'')+m.avgR.toFixed(2))
          );
        }))
    );
  };

  const renderStory=()=>div(null,
    div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:16}},
      orgCard(orgSummary.ok,'ok'),
      orgCard(orgSummary.fl,'fl')
    ),
    div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--rl)',padding:'16px'}},
      div({style:{fontSize:'11px',fontWeight:700,color:'var(--text)',marginBottom:4}},'📖 District Story'),
      div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:12,lineHeight:1.7}},
        'Assembled from the real correlation data above, with AI writing the executive summary. Great for field consultant visits or team meetings — AI can make mistakes, so verify it for accuracy before presenting it.'),
      narLoading&&div({style:{color:'var(--text3)',fontSize:'11px',padding:'20px',textAlign:'center'}},'Analyzing district data...'),
      narrative&&!narLoading&&div({style:{fontSize:'11px',color:'var(--text2)',lineHeight:1.8,marginBottom:12,
        whiteSpace:'pre-wrap',borderLeft:'2px solid rgba(245,158,11,.35)',paddingLeft:14}},narrative),
      !narLoading&&btn({className:'btn btn-a',style:{fontSize:'10px',width:'100%',textAlign:'center'},onClick:generateNarrative},
        narrative?'↻ Regenerate Story':'✨ Generate District Story')
    )
  );

  const TABS=[
    {id:'heatmap',     l:'🗺 Heatmap',      r:renderHeatmap},
    {id:'lens',        l:'🔭 Metric Lens',   r:renderLens},
    {id:'opportunity', l:'⭐ Opportunities', r:renderOpportunity},
    {id:'story',       l:'📖 Story',         r:renderStory},
  ];

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.85)',zIndex:460,
    display:'flex',alignItems:'flex-start',justifyContent:'center',padding:'20px 16px',overflowY:'auto'}},
    div({style:{background:'var(--surf)',border:'.5px solid var(--bdr2)',borderRadius:'var(--rl)',
      width:'100%',maxWidth:1020,display:'flex',flexDirection:'column',
      boxShadow:'0 20px 60px rgba(0,0,0,.6)',overflow:'hidden'}},

      div({style:{padding:'12px 16px',borderBottom:'.5px solid var(--bdr)',background:'var(--surf2)',
        display:'flex',alignItems:'center',gap:10}},
        span({style:{fontSize:'20px'}},'🌐'),
        div({style:{flex:1}},
          div({style:{fontSize:'13px',fontWeight:800,color:'var(--text)',display:'flex',alignItems:'center'}},'District Lens — What Works Where',h(InfoIcon,{articleKey:'district_lens_guide'})),
          div({style:{fontSize:'9px',color:'var(--text3)',marginTop:1}},
            'Correlation patterns across all '+activeStoreCount()+' stores — heatmap, metric ranking, coaching opportunities & AI narrative')
        ),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),

      div({style:{padding:'8px 16px',borderBottom:'.5px solid var(--bdr)',background:'var(--surf2)',
        display:'flex',gap:16,alignItems:'center',flexWrap:'wrap'}},
        div({style:{display:'flex',alignItems:'center',gap:8}},
          span({style:{fontSize:'10px',color:'var(--text3)',fontWeight:500}},'Outcome:'),
          ...CORR_TARGETS.map(t=>btn({key:t.id,style:{padding:'4px 12px',borderRadius:'var(--r)',
            border:'.5px solid '+(outcome===t.id?'rgba(245,158,11,.4)':'var(--bdr)'),
            background:outcome===t.id?'var(--adim)':'transparent',
            color:outcome===t.id?'var(--amber)':'var(--text2)',
            fontSize:'10px',fontWeight:outcome===t.id?700:400,cursor:'pointer'},
            onClick:()=>setOutcome(t.id)},t.emoji+' '+t.l))
        ),
        div({style:{display:'flex',gap:4,marginLeft:'auto'}},
          ...TABS.map(t=>btn({key:t.id,style:{padding:'4px 12px',borderRadius:'var(--r)',
            border:'.5px solid '+(activeTab===t.id?'rgba(245,158,11,.4)':'var(--bdr)'),
            background:activeTab===t.id?'var(--adim)':'transparent',
            color:activeTab===t.id?'var(--amber)':'var(--text3)',
            fontSize:'10px',fontWeight:activeTab===t.id?700:400,cursor:'pointer'},
            onClick:()=>setActiveTab(t.id)},t.l))
        )
      ),

      !hasData&&div({style:{padding:'60px 20px',textAlign:'center',color:'var(--text3)'}},
        div({style:{fontSize:'36px',marginBottom:12}},'🌐'),
        div({style:{fontSize:'13px',fontWeight:600,color:'var(--text2)',marginBottom:6}},'No data loaded'),
        div({style:{fontSize:'11px',lineHeight:1.7}},'Load an Operations Report to compute district-wide correlations across all '+activeStoreCount()+' stores.')
      ),

      hasData&&div({style:{overflowY:'auto',padding:'16px'}},
        (TABS.find(t=>t.id===activeTab)||TABS[0]).r()
      )
    )
  );
}

// MODEL ASSIGNMENT PANEL  (v184)
// Per-store per-horizon model recommendations from backtest.
// Shows winning MAPE + competing MAPEs as supporting evidence.
// User can override any assignment per store per horizon.
// STORE ONE-PAGER GENERATOR  (v185)
// Generates a professional, print-ready one-page store brief.
// Opens in a new browser window/tab — print to PDF via browser.
// Data: last 4W actuals vs targets, DOW pattern, model assignment,
// top observations, KB context.
function StoreOnePager({stores, ds, settings, onClose}) {
  // View As Role scoping (owner-directed audit, 2026-11-11) -- the `stores` prop was never
  // referenced anywhere in this component; both the default selected store and the store-picker
  // list (LOCS, below) came from Object.keys(STORE_NAMES) -- every store in the company,
  // regardless of simulation. Scoped to the stores prop instead; a real, unscoped login sees
  // the identical full list.
  const ONE_PAGER_LOCS = (stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc).sort((a,b)=>(STORE_NAMES[a]||a).localeCompare(STORE_NAMES[b]||b));
  const [selLoc,   setSelLoc]   = React.useState(ONE_PAGER_LOCS[0]);
  const [period,   setPeriod]   = React.useState('4wk');
  const [preview,  setPreview]  = React.useState(false);

  const PERIODS = [{id:'2wk',l:'Last 2 Weeks'},{id:'4wk',l:'Last 4 Weeks'},
                   {id:'6wk',l:'Last 6 Weeks'},{id:'mtd',l:'Month to Date'}];

  const periodDays = {twk:14,'2wk':14,'4wk':28,'6wk':42,'mtd':null};

  const data = React.useMemo(()=>{
    const cutoff = period==='mtd'
      ? new Date(new Date().getFullYear(), new Date().getMonth(), 1)
      : addD(new Date(), -(periodDays[period]||28));
    // Excludes the still-open business day — otherwise a partial today averages into the
    // printed one-pager's narrative sentences (labor%/OEPE/sales) as if it were a full day.
    const _openDay = new Date(businessDate()+'T00:00:00');
    const range = {s:cutoff, e:addD(_openDay,-1)};
    const lyRange = {s:addD(cutoff,-364), e:addD(new Date(),-364)};
    // Auto-first (data-integrity sweep signature #2) — was ds.laborRows/opsRows/ctrlRows
    // only, manual-only, so recent auto/emailed-only days dropped out of the printed one-pager.
    const salesSeries  = metricSeries(ds, selLoc, range, 'sales');
    const gcSeries      = metricSeries(ds, selLoc, range, 'gc');
    const checkSeries   = metricSeries(ds, selLoc, range, 'avgCheck');
    const oepeSeries    = metricSeries(ds, selLoc, range, 'oepe');
    const parkSeries    = metricSeries(ds, selLoc, range, 'park');
    const laborSeries   = metricSeries(ds, selLoc, range, 'laborPct');
    const tpphSeries    = metricSeries(ds, selLoc, range, 'tpph');
    const lySalesSeries = metricSeries(ds, selLoc, lyRange, 'sales');
    // ✅ FIXED (mass-review notes 70, 2026-10-13) — this comment used to say "FOB has no auto/
    // emailed chain in metric-source.js yet", which went stale when dispatch #104 added the
    // fobPct derive chain (qsrFobRows-backed) without updating this call site. Routed through
    // the same metricSeries pattern as every other field above, instead of a raw ctrlRows read
    // that only ever saw manual Controls uploads.
    const fobSeries = metricSeries(ds, selLoc, range, 'fobPct');

    const dateKeys = Object.keys(salesSeries).sort();
    const lR = dateKeys.map(dk=>({date:new Date(dk+'T12:00:00'), sales:salesSeries[dk],
      gc:gcSeries[dk]||0, avgCheck:checkSeries[dk]||0, laborPct:laborSeries[dk]||0, tpph:tpphSeries[dk]||0}));
    const oR = dateKeys.map(dk=>({date:new Date(dk+'T12:00:00'), oepe:oepeSeries[dk]||0, park:parkSeries[dk]||0}));

    const avg=(arr,f)=>{const v=arr.map(r=>r[f]).filter(v=>v!=null&&v>0);return v.length?v.reduce((a,b)=>a+b)/v.length:null;};
    const sum=(arr,f)=>arr.reduce((a,r)=>a+(r[f]||0),0);
    const n=lR.length||1;

    // DOW breakdown
    const byDOW=[0,1,2,3,4,5,6].map(d=>{
      const rows=lR.filter(r=>r.date.getDay()===d);
      return{day:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d],
        sales:rows.length?sum(rows,'sales')/rows.length:null,
        gc:rows.length?sum(rows,'gc')/rows.length:null,n:rows.length};
    }).filter(d=>d.n>0);

    // LY comparison
    const lyVals = Object.values(lySalesSeries).filter(v=>v>0);
    const lyAvgSales = lyVals.length ? lyVals.reduce((a,b)=>a+b,0)/lyVals.length : null;
    const curAvgSales = avg(lR,'sales');
    const vsLY = curAvgSales&&lyAvgSales ? (curAvgSales-lyAvgSales)/lyAvgSales : null;

    const tgt = DEFAULT_TARGETS[selLoc]||{};
    const kb  = getKB(selLoc);
    const assign = DEFAULT_MODEL_ASSIGNMENTS[selLoc]||{};
    const org = INV_ORG_COORDS&&INV_ORG_COORDS[selLoc];

    // Auto-observations
    const obs = [];
    const laborPct=avg(lR,'laborPct');
    const tpph=avg(lR,'tpph');
    const oepe=avg(oR,'oepe');
    const fobVals=Object.values(fobSeries).filter(v=>v!=null&&v>0);
    const fob=fobVals.length?fobVals.reduce((a,b)=>a+b,0)/fobVals.length:null;
    if(vsLY!=null){obs.push(vsLY>=0
      ?`Sales trending ${(vsLY*100).toFixed(2)}% above last year — positive trajectory`
      :`Sales ${Math.abs(vsLY*100).toFixed(2)}% below last year — review traffic patterns`);}
    if(tgt.tOepe&&oepe){const gap=oepe-tgt.tOepe;obs.push(gap>15
      ?`OEPE averaging ${Math.round(oepe)}s — ${Math.round(gap)}s above ${tgt.tOepe}s target; throughput opportunity`
      :`OEPE at ${Math.round(oepe)}s — within ${Math.abs(Math.round(gap))}s of ${tgt.tOepe}s target`);}
    if(resolveLaborTarget(tgt)&&laborPct){const gap=(laborPct-resolveLaborTarget(tgt))*100;obs.push(Math.abs(gap)<1
      ?`Labor % on target at ${(laborPct*100).toFixed(2)}%`
      :gap>0?`Labor ${gap.toFixed(1)}pp above target — scheduling review recommended`:`Labor ${Math.abs(gap).toFixed(1)}pp below target`);}
    if(byDOW.length>0){const best=byDOW.reduce((a,b)=>((b.sales||0)>(a.sales||0)?b:a));
      const worst=byDOW.reduce((a,b)=>((b.sales||0)<(a.sales||0)?b:a));
      obs.push(`Strongest day: ${best.day} (avg $${Math.round(best.sales||0).toLocaleString()}) — consider additional staffing`);}
    if(fob&&tgt.tFOBBase){const gap=(fob-tgt.tFOBBase)*100;obs.push(gap>0.5
      ?`FOB ${(fob*100).toFixed(2)}% — ${gap.toFixed(1)}pp above ${(tgt.tFOBBase*100).toFixed(2)}% target`
      :`FOB on track at ${(fob*100).toFixed(2)}%`);}

    return {lR,oR,n,tgt,kb,assign,org,byDOW,vsLY,lyAvgSales,
      sales:curAvgSales,gc:avg(lR,'gc'),check:avg(lR,'avgCheck'),
      laborPct,tpph,oepe,park:avg(oR,'park'),fob,obs:obs.slice(0,5)};
  },[selLoc,period,ds,settings]);

  // v6.201: builds the one-pager HTML; Print AND PDF in the shared Export menu both use this exact
  // layout (owner-critical print layouts are never replaced), and the main button prints it too.
  const buildOnePagerHTML = () => {
    const d=data;
    const fmt$=v=>v?'$'+Math.round(v).toLocaleString():'—';
    const fmtP=v=>v!=null?(v*100).toFixed(2)+'%':'—';
    const fmtN=v=>v!=null?v.toFixed(1):'—';
    const tgt=d.tgt;
    const store=STORE_NAMES[selLoc]||selLoc;
    const org=d.org;
    const assign=d.assign;
    const now=new Date().toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});
    const pLabel=PERIODS.find(p=>p.id===period)?.l||period;

    const kpiRow=(label,val,target,fmt,lowerBetter)=>{
      const tgtStr=target?fmt(target):'—';
      let status='', statusColor='#6b7280';
      if(val!=null&&target!=null){
        const gap=lowerBetter?(val-target)/target:(target-val)/target;
        if(gap<=0.05){status='✓ On Target';statusColor='#059669';}
        else if(gap<=0.15){status='⚠ Watch';statusColor='#d97706';}
        else{status='✗ Off Track';statusColor='#dc2626';}
      }
      return `<tr>
        <td style="padding:8px 12px;font-weight:600;color:#111;border-bottom:1px solid #f3f4f6">${label}</td>
        <td style="padding:8px 12px;font-family:monospace;font-size:15px;font-weight:700;color:#111;border-bottom:1px solid #f3f4f6">${val!=null?fmt(val):'—'}</td>
        <td style="padding:8px 12px;color:#6b7280;border-bottom:1px solid #f3f4f6">${tgtStr}</td>
        <td style="padding:8px 12px;font-weight:600;color:${statusColor};border-bottom:1px solid #f3f4f6">${status}</td>
      </tr>`;
    };

    const dowRows=d.byDOW.map(d=>{
      const maxS=Math.max(...data.byDOW.map(r=>r.sales||0));
      const pct=maxS>0?((d.sales||0)/maxS*100):0;
      const isMax=d.sales===maxS;
      return `<tr style="background:${isMax?'#ecfdf5':'white'}">
        <td style="padding:6px 12px;font-weight:${isMax?'700':'400'};color:${isMax?'#059669':'#374151'}">${d.day}</td>
        <td style="padding:6px 12px;font-family:monospace;color:#111">${d.sales?'$'+Math.round(d.sales).toLocaleString():'—'}</td>
        <td style="padding:6px 12px;color:#6b7280">${d.gc?Math.round(d.gc):'—'}</td>
        <td style="padding:6px 12px"><div style="width:${pct.toFixed(0)}%;height:10px;background:${isMax?'#059669':'#d1fae5'};border-radius:3px"></div></td>
        <td style="padding:6px 12px;color:#6b7280">${d.n}d</td>
      </tr>`;
    }).join('');

    const modelRow=(hz,icon,label)=>{
      const a=(assign[hz]||{});
      const m=a.model||'dow';
      const mc=m==='di'?'#d97706':m==='ly'?'#2563eb':'#7c3aed';
      const ml={di:'Dialed-In',ly:'LY Adjusted',dow:'DOW Trend'};
      return `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid #f3f4f6">
        <span style="width:80px;font-size:12px;color:#6b7280">${icon} ${label}</span>
        <span style="background:${mc}22;color:${mc};padding:2px 10px;border-radius:99px;font-weight:700;font-size:12px">${ml[m]}</span>
        ${a.mape?`<span style="font-family:monospace;font-size:12px;color:#374151">${a.mape.toFixed(2)}% MAPE</span>`:''}
        ${a.ref?`<span style="font-size:11px;color:#9ca3af;margin-left:4px">${a.ref.slice(0,50)}</span>`:''}
      </div>`;
    };

    const html=`<!DOCTYPE html><html><head><meta charset="utf-8">
<title>Store One-Pager — ${store}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&family=JetBrains+Mono:wght@400;700&display=swap');
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Inter',sans-serif;background:#f8fafc;color:#111;font-size:13px}
  @media print{
    body{background:white}
    .no-print{display:none!important}
    .page{box-shadow:none!important;margin:0!important;border-radius:0!important;max-width:100%!important}
  }
</style>
</head><body>
<div class="page" style="max-width:900px;margin:24px auto;background:white;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,.10);overflow:hidden">
  <!-- Header -->
  <div style="background:linear-gradient(135deg,#0f172a 0%,#1e3a5f 100%);padding:28px 32px;color:white">
    <div style="display:flex;justify-content:space-between;align-items:flex-start">
      <div>
        <div style="font-size:11px;letter-spacing:.08em;color:#94a3b8;text-transform:uppercase;margin-bottom:6px">Store Performance Brief</div>
        <div style="font-size:28px;font-weight:900;letter-spacing:-.5px">${esc(store)}</div>
        <div style="margin-top:8px;display:flex;gap:16px;flex-wrap:wrap">
          <span style="font-size:12px;color:#94a3b8">Store #${esc(selLoc)}</span>
          ${org?`<span style="font-size:12px;color:#94a3b8">Operator: ${esc(org.op||'—')}</span>`:''}
          ${org?`<span style="font-size:12px;color:#94a3b8">Supervisor: ${esc(org.sup||'—')}</span>`:''}
          <span style="font-size:12px;color:#94a3b8">${org&&org.state==='FL'?'Emerald Arches (FL)':'MCDOK (OK)'}</span>
        </div>
      </div>
      <div style="text-align:right">
        <div style="font-size:11px;color:#94a3b8">Period</div>
        <div style="font-size:16px;font-weight:700;color:#f59e0b">${pLabel}</div>
        <div style="font-size:11px;color:#94a3b8;margin-top:4px">Generated ${now}</div>
        <div style="font-size:11px;color:#64748b;margin-top:2px">CONFIDENTIAL</div>
      </div>
    </div>
    <!-- LY comparison banner -->
    ${d.vsLY!=null?`<div style="margin-top:16px;padding:10px 16px;background:${d.vsLY>=0?'rgba(5,150,105,.2)':'rgba(220,38,38,.2)'};border-radius:8px;display:inline-block">
      <span style="font-size:13px;font-weight:700;color:${d.vsLY>=0?'#34d399':'var(--crit)'}">
        ${d.vsLY>=0?'↑':'↓'} ${Math.abs(d.vsLY*100).toFixed(2)}% vs Prior Year
      </span>
      <span style="font-size:12px;color:#94a3b8;margin-left:8px">Avg daily: ${fmt$(d.sales)} vs LY ${fmt$(d.lyAvgSales)}</span>
    </div>`:''}
  </div>

  <div style="display:grid;grid-template-columns:1fr 1fr;gap:0">
    <!-- KPI Table -->
    <div style="padding:24px 32px;border-right:1px solid #f1f5f9">
      <div style="font-size:11px;font-weight:700;letter-spacing:.08em;color:#6b7280;text-transform:uppercase;margin-bottom:12px">Key Performance Indicators</div>
      <table style="width:100%;border-collapse:collapse">
        <thead><tr>
          <th style="padding:6px 12px;text-align:left;font-size:11px;color:#9ca3af;font-weight:600;border-bottom:2px solid #e5e7eb">Metric</th>
          <th style="padding:6px 12px;text-align:left;font-size:11px;color:#9ca3af;font-weight:600;border-bottom:2px solid #e5e7eb">Actual</th>
          <th style="padding:6px 12px;text-align:left;font-size:11px;color:#9ca3af;font-weight:600;border-bottom:2px solid #e5e7eb">Target</th>
          <th style="padding:6px 12px;text-align:left;font-size:11px;color:#9ca3af;font-weight:600;border-bottom:2px solid #e5e7eb">Status</th>
        </tr></thead>
        <tbody>
          ${kpiRow('Daily Sales ($)',d.sales,null,fmt$,false)}
          ${kpiRow('Guest Count',d.gc,null,v=>''+Math.round(v),false)}
          ${kpiRow('Avg Check',d.check,tgt.tAvgCheck,v=>'$'+v.toFixed(2),false)}
          ${kpiRow('Labor %',d.laborPct,resolveLaborTarget(tgt),fmtP,true)}
          ${kpiRow('TPPH',d.tpph,tgt.tTpph,fmtN,false)}
          ${kpiRow('OEPE (seconds)',d.oepe,tgt.tOepe,v=>Math.round(v)+'s',true)}
          ${kpiRow('Park %',d.park,tgt.tPark,fmtP,true)}
          ${kpiRow('FOB %',d.fob,tgt.tFOBBase,fmtP,true)}
        </tbody>
      </table>
    </div>

    <!-- DOW + Model -->
    <div style="padding:24px 32px">
      <div style="font-size:11px;font-weight:700;letter-spacing:.08em;color:#6b7280;text-transform:uppercase;margin-bottom:12px">Day of Week Pattern</div>
      <table style="width:100%;border-collapse:collapse;margin-bottom:20px">
        <thead><tr>
          <th style="padding:4px 12px;text-align:left;font-size:11px;color:#9ca3af;font-weight:600;border-bottom:2px solid #e5e7eb">Day</th>
          <th style="padding:4px 12px;text-align:left;font-size:11px;color:#9ca3af;font-weight:600;border-bottom:2px solid #e5e7eb">Avg Sales</th>
          <th style="padding:4px 12px;text-align:left;font-size:11px;color:#9ca3af;font-weight:600;border-bottom:2px solid #e5e7eb">Avg GC</th>
          <th style="padding:4px 12px;text-align:left;font-size:11px;color:#9ca3af;font-weight:600;border-bottom:2px solid #e5e7eb">Relative</th>
          <th style="padding:4px 12px;text-align:left;font-size:11px;color:#9ca3af;font-weight:600;border-bottom:2px solid #e5e7eb">n</th>
        </tr></thead>
        <tbody>${dowRows}</tbody>
      </table>
      <div style="font-size:11px;font-weight:700;letter-spacing:.08em;color:#6b7280;text-transform:uppercase;margin-bottom:8px">Forecast Model Assignments</div>
      ${modelRow('weekly','📅','Weekly')}${modelRow('monthly','🗓','Monthly')}${modelRow('yearly','📆','Yearly')}
    </div>
  </div>

  <!-- Observations -->
  <div style="padding:20px 32px;background:#f8fafc;border-top:1px solid #e5e7eb">
    <div style="font-size:11px;font-weight:700;letter-spacing:.08em;color:#6b7280;text-transform:uppercase;margin-bottom:12px">Key Observations</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      ${d.obs.map(o=>`<div style="display:flex;gap:8px;align-items:flex-start;padding:8px 12px;background:white;border-radius:6px;border:1px solid #e5e7eb">
        <span style="color:#f59e0b;flex-shrink:0;margin-top:1px">◆</span>
        <span style="font-size:12px;color:#374151;line-height:1.5">${o}</span>
      </div>`).join('')}
    </div>
  </div>

  <!-- Context -->
  <!-- Panel Readiness triage Batch 1 (2026-12-13, owner note: "hide Store Context section") --
       hidden by forcing the condition false rather than deleting the block, so it stays a
       one-line revert if the owner ever wants it back (d.kb.notes/.tags are unchanged, still
       computed above; only this section's render is suppressed). -->
  ${false&&d.kb&&d.kb.notes?`<div style="padding:16px 32px;border-top:1px solid #e5e7eb">
    <div style="font-size:11px;font-weight:700;letter-spacing:.08em;color:#6b7280;text-transform:uppercase;margin-bottom:6px">Store Context</div>
    <div style="font-size:12px;color:#6b7280;line-height:1.6">${esc(d.kb.notes)}</div>
    ${d.kb.tags&&d.kb.tags.length?`<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">${d.kb.tags.map(t=>`<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:#f1f5f9;color:#64748b">${esc(t)}</span>`).join('')}</div>`:''}
  </div>`:''}

  <!-- Footer -->
  <div style="padding:12px 32px;background:#0f172a;display:flex;justify-content:space-between;align-items:center">
    <span style="color:#f59e0b;font-weight:800;font-size:14px">Meridian</span>
    <span style="color:#475569;font-size:11px">QSR Forecasting & Analytics · Generated ${now} · CONFIDENTIAL</span>
  </div>
</div>
</body></html>`;

    return html;
  };
  const generateAndPrint = () => printHtml(buildOnePagerHTML(), { autoPrint: false });

  // Shared Export menu data (v6.201): the same KPI / day-of-week / observation figures the one-pager prints.
  const getOnePagerExport = () => {
    const d=data, tgt=d.tgt;
    const fmtP=v=>v!=null?(v*100).toFixed(2)+'%':'';
    const status=(val,target,lowerBetter)=>{
      if(val==null||target==null) return '';
      const gap=lowerBetter?(val-target)/target:(target-val)/target;
      return gap<=0.05?'On Target':gap<=0.15?'Watch':'Off Track';
    };
    const r1=v=>v!=null?Math.round(v*100)/100:'';
    const kpis=[
      ['Daily Sales ($)',d.sales!=null?Math.round(d.sales):'','',''],
      ['Guest Count',d.gc!=null?Math.round(d.gc):'','',''],
      ['Avg Check',r1(d.check),tgt.tAvgCheck??'',status(d.check,tgt.tAvgCheck,false)],
      ['Labor %',fmtP(d.laborPct),fmtP(resolveLaborTarget(tgt)),status(d.laborPct,resolveLaborTarget(tgt),true)],
      ['TPPH',r1(d.tpph),tgt.tTpph??'',status(d.tpph,tgt.tTpph,false)],
      ['OEPE (seconds)',d.oepe!=null?Math.round(d.oepe):'',tgt.tOepe??'',status(d.oepe,tgt.tOepe,true)],
      ['Park %',fmtP(d.park),fmtP(tgt.tPark),status(d.park,tgt.tPark,true)],
      ['FOB %',fmtP(d.fob),fmtP(tgt.tFOBBase),status(d.fob,tgt.tFOBBase,true)],
    ].map(k=>['Key performance indicator',...k,'','']);
    const dow=d.byDOW.map(x=>['Day of week',x.day,x.sales!=null?Math.round(x.sales):'','','',x.gc!=null?Math.round(x.gc):'',x.n]);
    const obs=d.obs.map(o=>['Observation',o,'','','','','']);
    return {
      title:'Store One-Pager — '+(STORE_NAMES[selLoc]||selLoc),
      subtitle:(PERIODS.find(p=>p.id===period)?.l||period)+' · Store #'+selLoc,
      headers:['Section','Item','Actual / avg sales','Target','Status','Avg guest count','Days'],
      rows:[...kpis,...dow,...obs],
    };
  };
  const onePagerFile=()=>`StoreOnePager_${selLoc}_${period}`;

  const LOCS = ONE_PAGER_LOCS;

  // route:true (dispatch #205, URL migration batch 2) — RoutePanelShell is now the SOLE shell
  // (back button/title), replacing this component's own hand-rolled position:fixed/inset:0/
  // rgba(0,0,0 backdrop + card + '✕' close button. Same treatment as AttentionPanel/RankingView
  // got under dispatch #192 (see that dispatch's own comment on this exact pattern). The
  // duplicate "Cancel" body button is dropped too — the header back arrow is the only dismiss
  // action now, matching every other RoutePanelShell-wrapped panel in this file.
  return h(RoutePanelShell,{
    icon:'📄',
    title:'Store One-Pager Generator',
    subtitle:h('span',null,'Professional print-ready brief — opens in new tab, save as PDF via browser print',h(InfoIcon,{articleKey:'store_one_pager_guide'})),
    onBack:onClose,
    headerExtra:h(ReportExportMenu,{title:'Store One-Pager',filename:onePagerFile,getExportData:getOnePagerExport,getPrintHTML:buildOnePagerHTML,enabled:!!selLoc}),
  },
    div({style:{display:'flex',flexDirection:'column',gap:14,maxWidth:640}},
      div(null,
        div({style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:5}},'Select Store'),
        h('select',{value:selLoc,onChange:e=>setSelLoc(e.target.value),
          style:{width:'100%',background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'11px',padding:'6px 10px'}},
          LOCS.map(l=>h('option',{key:l,value:l},sName(l)))
        )
      ),
      div(null,
        div({style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginBottom:5}},'Report Period'),
        div({style:{display:'flex',gap:6}},
          PERIODS.map(p=>btn({key:p.id,className:'btn btn-sm',
            style:{fontSize:'9px',background:period===p.id?'var(--adim)':'transparent',
              color:period===p.id?'var(--amber)':'var(--text3)',
              borderColor:period===p.id?'rgba(245,158,11,.4)':'var(--bdr)'},
            onClick:()=>setPeriod(p.id)},p.l))
        )
      ),
      // Summary preview
      data.sales&&div({style:{padding:'12px',background:'rgba(245,158,11,.06)',
        borderRadius:'var(--r)',border:'.5px solid rgba(245,158,11,.2)',fontSize:'9px',color:'var(--text3)'}},
        `Preview: ${STORE_NAMES[selLoc]} · Avg daily sales ${data.sales?'$'+Math.round(data.sales).toLocaleString():'—'} · `,
        data.n+' days of data · ',
        (data.vsLY!=null?`${data.vsLY>=0?'+':''}${(data.vsLY*100).toFixed(2)}% vs LY`:' LY comparison unavailable')
      ),
      div({style:{display:'flex',gap:8,justifyContent:'flex-end',marginTop:4}},
        btn({className:'btn btn-sm btn-a',style:{fontWeight:700,padding:'7px 20px',fontSize:'11px'},
          onClick:generateAndPrint},'📄 Generate & Open One-Pager')
      )
    )
  );
}


// DAR DAYPART ANALYTICS  (v186)
// Surfaces hourly data from Daily Activity Reports.
// Shows: peak hour identification, OEPE by hour, GC by hour,
// daypart breakdown (AM/Lunch/PM/Evening), capacity analysis.
// DATA MANAGER PANEL  (v187)
// View and manage persisted IndexedDB data coverage.
// Shows row counts and date ranges per data type.
// Allows selective clear or full reset.
function DataManagerPanel({ds, idbCoverage, onClose, onLoad, onOpenStoreConfig, onStreamSynced}) {
  const {useState:uSt, useEffect:uE, useRef:uRef} = React;
  const [showVerify, setShowVerify] = uSt(false); // Verify against export (owner-approved 2026-12-16)
  const [tab,    setTab]   = uSt('overview');
  const [cov,    setCov]   = uSt(idbCoverage||{});
  const [status, setStatus]= uSt('');
  // Batch 5 (Panel Readiness triage, 2026-12-13) — click-to-expand groups for the sections that
  // were cluttering the Overview tab with raw stale-looking rows: the 11-of-13 "extended auto"
  // streams that are QSRSoft-compliance-paused (see PAUSED_DSFIELDS below), the per-period VOICE
  // Performance sub-rows, and the Manual Upload section as a whole. Collapsed by default; a
  // single click reveals the real rows underneath -- nothing here is removed, just not shown
  // until asked for.
  const [expanded, setExpanded] = uSt({});
  const toggleGroup = (key) => setExpanded(p=>({...p,[key]:!p[key]}));
  const [qsrFiles, setQsrFiles] = uSt([]);
  const [ebosCov,  setEbosCov]  = uSt({count:0});
  const [darCov,   setDarCov]   = uSt({count:0});
  // Dispatch #95 (Track B): rolling per-day coverage, not just count/min/max -- see
  // loadQsrSecurityEventsCoverage()'s own comment for why min/max alone hides a stream that
  // "succeeds" while covering almost none of its own claimed date span.
  const [secEventsCov, setSecEventsCov] = uSt({count:0, coveredDays:0, windowDays:14});
  const [syncTimes, setSyncTimes] = uSt({life:null, ebos:null, dar:null, fob:null});
  // #191: auditRows is lazy-loaded on demand, not eager at startup — this panel's own job is
  // reporting row COUNTS per stream (the "coverage tiles" the fix's own design doc calls out as
  // the trap: naively demanding the full stream here would just move the eager load from startup
  // to modal-open, on every open, undoing the point). Opening this panel IS a genuine, deliberate
  // "load on open" — trigger it here rather than pretend a 0 count means no data exists.
  const [auditPending, setAuditPending] = uSt(true);
  uE(() => {
    const stillPending = ensureLazyFill('auditRows');
    setAuditPending(stillPending);
    if (!stillPending) return;
    const id = setInterval(() => { if (!isLazyFillPending('auditRows')) { setAuditPending(false); clearInterval(id); } }, 300);
    return () => clearInterval(id);
  }, []);
  // peaksSvcRows/peaksSalesRows added to the lazy-fill set alongside auditRows (egress audit,
  // 2026-11-20) -- same reasoning: this panel's coverage tiles (peaksRows/peaksSalesRows below)
  // report row COUNTS, and a naive 0 here would misreport "no data" during the brief window
  // before the on-open trigger resolves.
  uE(() => { ensureLazyFill('peaksSvcRows'); ensureLazyFill('peaksSalesRows'); }, []);
  // On-demand pull triggers (dispatch GitHub Actions via trigger-dar-sync fn)
  const [syncBusy, setSyncBusy] = uSt(null);   // workflow key currently dispatching
  const [syncNote, setSyncNote] = uSt(null);   // { wf, msg, err }
  // What each Sync button SHOULD trigger, and a distinctive keyword the server's
  // confirmation must contain. If you click one stream but the server's message names a
  // DIFFERENT stream, the trigger-dar-sync Edge Function is stale/misrouted — flag it
  // loudly instead of silently trusting it (it once always fired DAR regardless of key).
  const SYNC_LABEL = { dar:'QSRSoft Daily Activity', ebos:'eBOS Purchases', fob:'FOB / P&L Cost', lifelenz:'LifeLenz Schedule', secevents:'Security Events' };
  const SYNC_KW    = { dar:'daily activity', ebos:'ebos', fob:'fob', lifelenz:'lifelenz', secevents:'security' };

  // ── Auto-refresh after a manual "↻ Sync" (owner request, 2026-11-09) ─────────────────────
  // The dispatch above returns almost immediately ("sync started; data refreshes in ~10 min")
  // but the real rows don't land in Supabase until the GitHub Actions pull finishes. Previously
  // the only way to see them was a hard browser reload. This polls the SAME stream's own
  // `updated_at` (already the freshness column syncTimes/secEventsCov read) until it moves past
  // the baseline captured right before dispatch, then calls back into App.js's onStreamSynced —
  // which reuses the exact loader+merge the tiered startup loader already has for this stream
  // (STREAM_RELOADERS in App.js) — so the merge logic is never duplicated here.
  // table + the syncTimes key each ds-backed stream's freshness lives under, combined into one
  // lookup (not two parallel ones) so a future stream only has one freshness entry to add, not
  // two that can silently drift apart. secevents has no entry: its own secEventsCov.latestSync,
  // refreshed via loadQsrSecurityEventsCoverage below, already covers it — see that function's
  // own header comment.
  const SYNC_FRESHNESS = {
    lifelenz: {table:'lifelenz_schedule', timeKey:'life'},
    fob:      {table:'qsr_fob',           timeKey:'fob'},
    ebos:     {table:'qsr_ebos_daily',    timeKey:'ebos'},
    dar:      {table:'qsr_daily_activity',timeKey:'dar'},
  };
  // Interval chosen inside the brief's 30-60s band: wide enough that 5 possible concurrent
  // polls (one per stream) never hammer Supabase, tight enough to notice promptly once the
  // ~10-minute Action actually finishes. Max attempts gives it ~1.5x that "~10 min" estimate
  // before giving up with a clear message rather than polling forever.
  const SYNC_POLL_MS = 45000;
  const SYNC_POLL_MAX_ATTEMPTS = 20; // 20 * 45s = 15 min

  const fetchStreamFreshness = async (wf) => {
    if (wf === 'secevents') {
      const cov = await loadQsrSecurityEventsCoverage({windowDays:14});
      setSecEventsCov(cov);
      return cov.latestSync || null;
    }
    const table = SYNC_FRESHNESS[wf]?.table;
    if (!table || !supabase) return null;
    const { data } = await supabase.from(table).select('updated_at')
      .order('updated_at',{ascending:false}).limit(1).single();
    return data?.updated_at || null;
  };

  // Per-stream poll state — keyed by `wf` (not a single flag) so syncing two different streams
  // in quick succession tracks each independently, same shape syncBusy/syncNote already use for
  // their own per-click state. pollTimersRef (not state) holds the live interval ids so cleanup
  // can clear them synchronously without waiting on a render.
  const [pollState, setPollState] = uSt({});   // { [wf]: {active, attempts} }
  const pollTimersRef = uRef({});
  const stopPolling = (wf) => {
    if (pollTimersRef.current[wf]) { clearInterval(pollTimersRef.current[wf]); delete pollTimersRef.current[wf]; }
  };
  // Unmount guard: never let a 45s interval outlive the panel it was started from (closing Data
  // Manager mid-poll stops watching — reopening and clicking ↻ Sync again starts a fresh poll).
  uE(() => () => { Object.keys(pollTimersRef.current).forEach(stopPolling); }, []);

  const startPolling = (wf, baseline, label, baselineUnknown) => {
    stopPolling(wf); // a second click on the SAME stream restarts its poll, never doubles it up
    // `attempts` is a plain closure counter, NOT read back out of React state — setPollState's
    // functional updater only runs when React actually processes the update (batched, not
    // necessarily synchronous with the call), so using it as the counter's source of truth
    // under-counted every tick in practice. setPollState below is purely for the UI (the
    // "👀 watching" button state); this closure variable is what the give-up logic trusts.
    let attempts = 0;
    // `needsBaseline` covers a real bug a self-review caught: if the pre-dispatch baseline read
    // itself failed (network blip), `baseline` came back null not because the table was
    // genuinely empty but because we never found out — and `!baseline` below would then treat
    // the very FIRST successful poll read as "newer than nothing", firing a false-positive
    // "✓ synced" on data that was already there before the sync even started. When the baseline
    // read failed, the first successful poll read becomes the trusted baseline instead (not
    // treated as a detection); comparisons only start from the poll after that.
    let needsBaseline = !!baselineUnknown;
    setPollState(prev => ({...prev, [wf]: {active:true, attempts:0}}));
    const tick = async () => {
      attempts++;
      setPollState(prev => ({...prev, [wf]: {active:true, attempts}}));
      let fresh = null;
      try { fresh = await fetchStreamFreshness(wf); }
      catch(e) { console.warn('[DataManager] freshness poll failed:', wf, e); }
      if (needsBaseline) {
        if (fresh !== null) { baseline = fresh; needsBaseline = false; }
      } else {
        const isNewer = !!fresh && (!baseline || new Date(fresh).getTime() > new Date(baseline).getTime());
        if (isNewer) {
          stopPolling(wf);
          setPollState(prev => ({...prev, [wf]: {active:false, attempts}}));
          const syncKey = SYNC_FRESHNESS[wf]?.timeKey;
          if (syncKey) setSyncTimes(s => ({...s, [syncKey]: fresh}));
          const res = onStreamSynced ? await onStreamSynced(wf, label) : {ok:true, count:0};
          setSyncNote({ wf, err: !res.ok, msg: res.ok
            ? `✓ ${label} — new data loaded, no refresh needed${res.count ? ' ('+res.count.toLocaleString()+' rows)' : ''}.`
            : `⚠ ${label} data arrived but the auto-reload failed (${res.error||'unknown error'}) — reload the page to see it.` });
          return;
        }
      }
      if (attempts >= SYNC_POLL_MAX_ATTEMPTS) {
        stopPolling(wf);
        setPollState(prev => ({...prev, [wf]: {active:false, attempts}}));
        setSyncNote({ wf, err:false, msg: `⏳ ${label}: still not back yet after ~15 min — check again later.` });
      }
    };
    pollTimersRef.current[wf] = setInterval(tick, SYNC_POLL_MS);
  };

  const doSync = async (wf) => {
    setSyncBusy(wf); setSyncNote(null);
    // Baseline captured BEFORE dispatch — what "newer" below gets compared against. A failed
    // read (vs. a genuinely empty table) is tracked separately — see startPolling's own comment.
    let baseline = null, baselineUnknown = false;
    try { baseline = await fetchStreamFreshness(wf); }
    catch(e) { baselineUnknown = true; console.warn('[DataManager] baseline freshness read failed:', wf, e); }
    const r = await triggerSync(wf, {});
    setSyncBusy(null);
    const want = SYNC_LABEL[wf] || wf;
    if (r && r.error) { setSyncNote({ wf, msg: `✗ ${want}: ${r.error}`, err:true }); return; }
    const srv = ((r && r.message) || '').trim();
    const lower = srv.toLowerCase();
    // Mismatch only when the message clearly names a DIFFERENT known stream (avoids false
    // positives on a generic "Sync started" message that names nothing).
    const namesOther = Object.entries(SYNC_KW).some(([k, kw]) => k !== wf && lower.includes(kw));
    const mismatch = !!srv && SYNC_KW[wf] && !lower.includes(SYNC_KW[wf]) && namesOther;
    if (mismatch) {
      setSyncNote({ wf, err:true, msg: `⚠ You clicked ${want}, but the server started a different sync — "${srv}". The trigger-dar-sync Edge Function is likely stale; redeploy it (supabase functions deploy trigger-dar-sync).` });
      return;
    }
    setSyncNote({ wf, err:false, msg: `✓ ${want} — ${srv || 'sync started; data refreshes in ~10 min.'} Watching for it to land…` });
    startPolling(wf, baseline, want, baselineUnknown);
  };
  // 2026-11-29 — dar/ebos/fob/secevents dispatch qsrsoft-dar-pull.yml / qsrsoft-ebos-pull.yml /
  // qsrsoft-pull.yml / qsrsoft-security-events-pull.yml, all QSRSoft credential-login scrapers
  // schedule-paused since 2026-11-16 for compliance (CLAUDE.md's QSRSoft Operator Security
  // Notice) but still workflow_dispatch-live (confirmed via the GitHub API) — this row's own
  // help text already says "schedule paused (compliance) — manual sync only" via
  // PAUSED_DSFIELDS, but the button itself never honored that. Disabled rather than redirected:
  // `fob` already has a compliant manual-upload fallback (same message EOMDataRefreshButton.js
  // uses for the same stream); `dar` has an automatic one (loadDailyActivity's own LifeLenz
  // fallback, already live) but NOT via this exact button -- ds.darRows (what this button's own
  // success path reloads, loadDarRows()/dar_rows) is a THIRD table, distinct from both
  // qsr_daily_activity (what this button's freshness-poll watches) and lifelenz_dar (the real
  // compliant source) -- redirecting the dispatch alone would trade today's "dispatches a
  // prohibited scrape" bug for a new "polls a table that can never move, watches forever" one.
  // `ebos`/`secevents` have no compliant alternative at all yet. See
  // memory/finding-eom-routines-tidy-2026-11-29.md for the full trace.
  const DISABLED_SYNC_MSG = {
    dar: 'Paused for QSRSoft compliance — live views already fall back to LifeLenz DAR automatically; no manual sync available for this row right now.',
    ebos: 'Paused for QSRSoft compliance — no replacement source yet; data stays at its last pull.',
    fob: 'Paused for QSRSoft compliance — upload the FOB Excel export manually instead.',
    secevents: 'Paused for QSRSoft compliance — no replacement source yet; data stays at its last pull.',
  };
  const syncBtn = (wf, disabledMsg) => {
    // QSRSoft login pulls are off for good (owner go 2026-12-17, off-switch step a): always the disabled button, paused flag or not.
    disabledMsg = disabledMsg || DISABLED_SYNC_MSG[wf];
    if (disabledMsg) {
      return h('button', {
        onClick: () => setSyncNote({ wf, err: false, msg: disabledMsg }), title: disabledMsg,
        style: { marginLeft:6, fontSize:'7px', fontWeight:700, padding:'1px 6px', borderRadius:3,
          cursor:'pointer', verticalAlign:'middle', whiteSpace:'nowrap',
          background:'var(--surf3)', color:'var(--text3)', border:'.5px solid var(--bdr2)' },
      }, '↻ Sync');
    }
    const watching = !!pollState[wf]?.active && syncBusy!==wf;
    return h('button',{
      onClick:()=>doSync(wf), disabled:syncBusy===wf, title:watching?'Watching for fresh data…':'Pull fresh data now',
      style:{marginLeft:6,fontSize:'7px',fontWeight:700,padding:'1px 6px',borderRadius:3,
        cursor:syncBusy===wf?'default':'pointer',verticalAlign:'middle',whiteSpace:'nowrap',
        background:syncBusy===wf?'var(--surf3)':watching?'rgba(96,165,250,.15)':'rgba(245,188,0,.15)',
        color:syncBusy===wf?'var(--text3)':watching?'#60a5fa':'var(--accent)',
        border:'.5px solid '+(syncBusy===wf?'var(--bdr2)':watching?'rgba(96,165,250,.4)':'rgba(245,188,0,.4)')}},
      syncBusy===wf?'…':watching?'👀 watching':'↻ Sync');
  };

  uE(()=>{
    if(idbCoverage && Object.keys(idbCoverage).length>0) setCov(idbCoverage);
  },[idbCoverage]);

  uE(()=>{
    if(!supabase) return;
    supabase.from('pending_reports')
      .select('filename,report_type,processed,processed_at')
      .order('uploaded_at',{ascending:false})
      .then(({data})=>{ if(data) setQsrFiles(data); });
    Promise.all([
      supabase.from('qsr_ebos_daily').select('*',{count:'exact',head:true}),
      supabase.from('qsr_ebos_daily').select('date').order('date',{ascending:true}).limit(1).single(),
      supabase.from('qsr_ebos_daily').select('date').order('date',{ascending:false}).limit(1).single(),
      supabase.from('qsr_daily_activity').select('*',{count:'exact',head:true}),
      supabase.from('qsr_daily_activity').select('dt').order('dt',{ascending:true}).limit(1).single(),
      supabase.from('qsr_daily_activity').select('dt').order('dt',{ascending:false}).limit(1).single(),
      supabase.from('lifelenz_schedule').select('updated_at').order('updated_at',{ascending:false}).limit(1).single(),
      supabase.from('qsr_ebos_daily').select('updated_at').order('updated_at',{ascending:false}).limit(1).single(),
      supabase.from('qsr_daily_activity').select('updated_at').order('updated_at',{ascending:false}).limit(1).single(),
      supabase.from('qsr_fob').select('updated_at').order('updated_at',{ascending:false}).limit(1).single(),
    ]).then(([cnt,mn,mx,darCnt,darMn,darMx,lifeSy,ebosSy,darSy,fobSy])=>{
      if(cnt.count) setEbosCov({count:cnt.count,from:mn.data?.date||'?',to:mx.data?.date||'?'});
      if(darCnt.count) setDarCov({count:darCnt.count,from:darMn.data?.dt||'?',to:darMx.data?.dt||'?'});
      setSyncTimes({
        life: lifeSy.data?.updated_at||null,
        ebos: ebosSy.data?.updated_at||null,
        dar:  darSy.data?.updated_at||null,
        fob:  fobSy.data?.updated_at||null,
      });
    });
  },[]);

  // Separate effect (not folded into the Promise.all above) so an RLS-gated or slow
  // security-events read never blocks the other auto-synced tiles from rendering.
  uE(()=>{
    if(!supabase) return;
    loadQsrSecurityEventsCoverage({windowDays:14}).then(setSecEventsCov);
  },[]);

  // #265 — data-completeness ledger, own effect (same "never block the other tiles" reasoning
  // as security-events above). Backlog §14: the table was populated by scripts/check-data-
  // completeness.mjs but had zero UI/SAGE consumer anywhere in src/ — this Incidents tab is that
  // first consumer (notes column excluded, see loadDataCompletenessIncidents's own comment).
  const [incidents, setIncidents] = uSt([]);
  uE(()=>{
    if(!supabase) return;
    loadDataCompletenessIncidents().then(setIncidents);
  },[]);

  const IDB_LABELS = {
    pmixRows:'Product Mix',
    weatherRows:'Weather Data',
  };

  // Helper: compute coverage from any row array
  const calcCov = (rows, dateKey) => {
    if(!rows||!rows.length) return {count:0};
    const toStr = r => {
      const v = dateKey ? r[dateKey] : (r._d||r.date);
      if(!v) return null;
      if(typeof v === 'string') return v.slice(0,10);
      if(v instanceof Date) return v.toISOString().slice(0,10);
      return null;
    };
    const dates = rows.map(toStr).filter(Boolean).sort();
    return {count:rows.length, from:dates[0]||'?', to:dates[dates.length-1]||'?'};
  };

  // Format a UTC timestamp as "Xm ago" / "Xh ago" / "Xd ago"
  const fmtSyncAgo = (ts) => {
    if(!ts) return null;
    const ms = Date.now() - new Date(ts).getTime();
    if(ms < 0) return null;
    const m = Math.floor(ms/60000);
    if(m < 60) return m+'m ago';
    const h = Math.floor(ms/3600000);
    if(h < 24) return h+'h ago';
    const d = Math.floor(ms/86400000);
    return d+'d ago';
  };

  // Staleness: days since latest date in coverage
  const staleDays = (c) => {
    if(!c||!c.to||c.to==='?') return null;
    const last = new Date(c.to+'T00:00:00');
    if(isNaN(last)) return null;
    return Math.floor((Date.now()-last.getTime())/86400000);
  };
  const stalenessColor = (days) => {
    if(days===null) return 'var(--text3)';
    if(days<=3) return '#10b981';
    if(days<=10) return '#f59e0b';
    return '#ef4444';
  };
  const staleDot = (c) => {
    const d=staleDays(c);
    if(d===null) return null;
    return span({style:{display:'inline-block',width:6,height:6,borderRadius:'50%',
      background:stalenessColor(d),marginRight:4,flexShrink:0,verticalAlign:'middle',
      title:d+'d old'}});
  };

  // Coverage tab (harvested from the orphaned DevDashboard's Data Audit tab, issue #123 —
  // "nothing live has an equivalent." Everything above computes coverage per SOURCE across
  // the whole district; this is per-STORE — which source(s) is THIS store missing, not just
  // the district total. That distinction is exactly what would have caught the labor_rows
  // staleness incident at a glance instead of two weeks late. Same math as the orphan, only
  // relocated: coverage% = rows for this store ÷ expected calendar days between its own
  // first/last labor row, graded Full (>=90%) / Partial at the same 90/70 thresholds.
  // Deliberately reads laborRows/opsRows/ctrlRows directly (not metricDaily/metric-source.js)
  // — this tab's whole job is auditing what's actually loaded on THIS device, so reading the
  // raw manual/device-local rows is correct here, not a violation of the auto-first standard.
  // Don't "fix" this into the shared metric-sourcing helpers; that would hide the exact gap
  // this diagnostic exists to show.
  const auditGrid = React.useMemo(()=>{
    if(!ds||!ds.loaded) return null;
    return (ds.storeIds||[]).map(loc=>{
      const lR=(ds.laborRows||[]).filter(r=>r.loc===loc);
      const oR=(ds.opsRows||[]).filter(r=>r.loc===loc);
      const cR=(ds.ctrlRows||[]).filter(r=>r.loc===loc);
      const wR=(ds.weatherRows||[]).filter(r=>r.loc===loc);
      // Ported verbatim from the orphan. Checked parse3PeaksService (parsers/index.js):
      // it already trims + digit-validates loc before storage, same as the other 5 sources —
      // found no code path that would leave peaksSvcRows.loc as a non-string. Likely inherited
      // defensiveness rather than a proven quirk; kept rather than simplified on that hunch.
      const pR=(ds.peaksSvcRows||[]).filter(r=>String(r.loc||'').trim()===loc);
      const aR=(ds.auditRows||[]).filter(r=>r.loc===loc);
      const dates=lR.map(r=>r.date).sort((a,b)=>a-b);
      const first=dates[0], last=dates[dates.length-1];
      const exp=first&&last?Math.round((last-first)/86400000)+1:0;
      const cov=exp>0?+(lR.length/exp*100).toFixed(2):0;
      return {
        loc, name:STORE_NAMES[loc]||loc,
        labor:lR.length, ops:oR.length, ctrl:cR.length, weather:wR.length, peaks:pR.length, audit:aR.length,
        first, last, coverage:cov, ok:lR.length>0&&oR.length>0&&cR.length>0,
      };
    });
  },[ds&&ds.storeIds, ds&&ds.laborRows, ds&&ds.opsRows, ds&&ds.ctrlRows, ds&&ds.weatherRows, ds&&ds.peaksSvcRows, ds&&ds.auditRows]);

  // Compute records stats from ds
  const recStats = React.useMemo(()=>{
    const recs = ds&&ds.records||{};
    const locs = Object.keys(recs).filter(k=>recs[k]&&Object.keys(recs[k]).length>0);
    let total=0;
    locs.forEach(l=>{ total+=Object.keys(recs[l]).length; });
    return {count:total, stores:locs.length};
  },[ds&&ds.records]);

  // Build peaks coverage from ds (split svc/sales)
  const peaksCov = React.useMemo(()=>{
    return{
      peaksRows:calcCov(ds&&ds.peaksSvcRows||[]),
      peaksSalesRows:calcCov(ds&&ds.peaksSalesRows||[]),
    };
  },[ds&&ds.peaksSvcRows,ds&&ds.peaksSalesRows]);

  // Manual Pull Triggers (owner request 2026-11-16, QSRSoft compliance pause follow-up) —
  // which store + which Tier-2 report is actually worth a manual pull right now, driven by the
  // signals that survived the pause (FOB tolerance, graded-visit cadence), not a blanket weekly
  // pull across all stores. See engine/manual-pull-triggers.js's own header for the full why.
  // auditRows is explicit-only (metric-source.js EXPLICIT_ONLY_SOURCES): this panel's per-store audit count, coverage row and the
  // Security Events manual-pull trigger all read it, so opening the panel is what asks for it.
  React.useEffect(()=>{ ensureLazyFill('auditRows'); },[]);
  const manualPullTriggers = React.useMemo(()=>{
    try { return computeManualPullTriggers(ds||{}); } catch { return []; }
  },[ds]);

  // Coverage for session/pipeline data sources (not in idbCoverage)
  const sessionCov = React.useMemo(()=>({
    schedRows:    calcCov(ds&&ds.schedRows||[]),
    glimpseRows:  calcCov(ds&&ds.glimpseRows||[]),
    cashRows:     calcCov(ds&&ds.cashRows||[]),
    exceptionRows:calcCov(ds&&ds.exceptionRows||[]),
    smgRows:      (()=>{const sr=ds&&ds.smgRows||[];if(!sr.length)return{count:0};const rs=sr.map(r=>r.reportStart).filter(Boolean);const re=sr.map(r=>r.reportEnd).filter(Boolean);return{count:sr.length,from:rs[0]||'?',to:re[re.length-1]||'?'};})(),
    deliveryRows: (ds&&ds.deliveryRows||[]).length ? {count:(ds.deliveryRows||[]).length,
      from:(ds.deliveryRows||[]).map(r=>r.date?.toISOString?.()?.slice(0,10)||'').filter(Boolean).sort()[0]||'?',
      to:(ds.deliveryRows||[]).map(r=>r.date?.toISOString?.()?.slice(0,10)||'').filter(Boolean).sort().at(-1)||'?'} : {count:0},
  }),[ds&&ds.schedRows,ds&&ds.glimpseRows,ds&&ds.cashRows,ds&&ds.exceptionRows,ds&&ds.smgRows,ds&&ds.deliveryRows]);

  // QSRSoft pipeline file status — period coverage from pending_reports
  const qsrStatus = React.useMemo(()=>{
    const byType={};
    for(const f of qsrFiles){
      const type=f.report_type||'unknown';
      if(!byType[type]) byType[type]={daily:null,weekly:null,monthly:null};
      const fn=(f.filename||'').toLowerCase();
      const period=fn.includes('_daily_')?'daily':fn.includes('_weekly_')?'weekly':fn.includes('_monthly_')?'monthly':null;
      if(period){
        const dm=fn.match(/(\d{4}-\d{2}-\d{2})/);
        byType[type][period]=dm?dm[1]:'✓';
      }
    }
    return byType;
  },[qsrFiles]);

  const periodBadge=(period,date)=>h('span',{key:period,title:date||'',
    style:{fontSize:'7px',fontWeight:700,padding:'1px 4px',borderRadius:3,
      marginLeft:2,display:'inline-block',letterSpacing:'.3px',
      background:date?'rgba(16,185,129,.12)':'var(--surf2)',
      color:date?'#10b981':'var(--text3)',
      border:`.5px solid ${date?'rgba(16,185,129,.25)':'var(--bdr)'}`}},
    period[0].toUpperCase());

  const periodBadges=(reportType)=>{
    const s=qsrStatus[reportType]||{};
    return h('span',{style:{display:'inline-flex',gap:2,marginLeft:5,verticalAlign:'middle'}},
      periodBadge('daily',s.daily),
      periodBadge('weekly',s.weekly),
      periodBadge('monthly',s.monthly));
  };

  // Supabase-backed data — SMG FullScale broken down by period + operational tables
  const supabaseCov = React.useMemo(()=>{
    const fsRows = ds&&ds.smgFullscale||[];
    const mt = ds&&ds.monthlyTargets||{};
    const mtLocs = Object.keys(mt).length;
    const mtPeriod = mtLocs ? Object.values(mt).find(v=>v._year) : null;
    const mtMeta = ds&&ds.monthlyTargetsMeta;
    const mtLabel = mtPeriod
      ? `${mtPeriod._year}-${String(mtPeriod._month).padStart(2,'0')}`
      : mtMeta ? `${mtMeta.year}-${String(mtMeta.month).padStart(2,'0')}` : 'loaded';
    const fsByPeriod = {};
    for(const r of fsRows){
      const k=`${r.year}-${String(r.month||1).padStart(2,'0')}`;
      if(!fsByPeriod[k]) fsByPeriod[k]={key:k,count:0,from:r.reportStart,to:r.reportEnd};
      fsByPeriod[k].count++;
    }
    const fsPeriods = Object.values(fsByPeriod).sort((a,b)=>b.key.localeCompare(a.key));
    const vpRows = ds&&ds.smgVoicePerf||[];
    const vpPeriods = [...new Set(vpRows.map(r=>r.period).filter(Boolean))].sort().reverse();
    return {
      fsPeriods,
      smgFullscale: fsRows.length ? {count:fsRows.length} : {count:0},
      smgVoicePerfPeriods: vpPeriods,
      smgVoicePerf: vpRows.length ? {count:vpRows.length} : {count:0},
      monthlyTargets: mtLocs ? {count:mtLocs, label:mtLabel} : {count:0},
      laborRows:    calcCov(ds&&ds.laborRows||[]),
      opsRows:      calcCov(ds&&ds.opsRows||[]),
      ctrlRows:     calcCov(ds&&ds.ctrlRows||[]),
      fobRows:      calcCov(ds&&ds.fobRows||[]),
      darRows:      calcCov(ds&&ds.darRows||[]),
      peaksRows:    calcCov(ds&&ds.peaksSvcRows||[]),
      peaksSalesRows: calcCov(ds&&ds.peaksSalesRows||[]),
      auditRows:    calcCov(ds&&ds.auditRows||[]),
      qsrFobRows:   calcCov(ds&&ds.qsrFobRows||[], 'date'),
    };
  },[ds&&ds.smgFullscale,ds&&ds.smgVoicePerf,ds&&ds.monthlyTargets,ds&&ds.monthlyTargetsMeta,
     ds&&ds.laborRows,ds&&ds.opsRows,ds&&ds.ctrlRows,ds&&ds.fobRows,ds&&ds.darRows,
     ds&&ds.peaksSvcRows,ds&&ds.peaksSalesRows,ds&&ds.auditRows,ds&&ds.qsrFobRows]);

  // Auto-synced streams that were already eager-loaded into ds at startup (same STREAMS
  // entries src/engine/stream-freshness.js's own coverage checker reads) but had no source
  // label anywhere in this panel — backlog: "Data Manager — show source report per data
  // type, extend to auto-synced sources". No new network calls: every field here already
  // lives in ds by the time this panel opens, so this is calcCov() over already-loaded
  // arrays, the exact cloudOpRows pattern just above, not the separate live-Supabase-query
  // mechanism the ⚡ Auto-Synced tiles above use. dateKey:'month' for the 6 "monthly"
  // Performance-Review streams matches stream-freshness.js's own dateField override for the
  // identical reason (period_month rows, not a daily date).
  const extAutoCov = React.useMemo(()=>({
    opsCashRows:      calcCov(ds&&ds.opsCashRows||[]),
    opsLaborRows:     calcCov(ds&&ds.opsLaborRows||[]),
    opsServiceRows:   calcCov(ds&&ds.opsServiceRows||[]),
    opsSalesMixRows:  calcCov(ds&&ds.opsSalesMixRows||[]),
    lifelenzAttendanceRows: calcCov(ds&&ds.lifelenzAttendanceRows||[]),
    qsrInventorySummaryRows: calcCov(ds&&ds.qsrInventorySummaryRows||[]),
    forecastWeekCache: calcCov(ds&&ds.forecastWeekCache||[]),
    rosterStatsRows:  calcCov(ds&&ds.rosterStatsRows||[], 'month'),
    rosterRoleCounts: calcCov(ds&&ds.rosterRoleCounts||[], 'month'),
    turnoverRows:     calcCov(ds&&ds.turnoverRows||[], 'month'),
    digitalAppRows:   calcCov(ds&&ds.digitalAppRows||[], 'month'),
    mcdeliveryRows:   calcCov(ds&&ds.mcdeliveryRows||[], 'month'),
    shiftManagerRows: calcCov(ds&&ds.shiftManagerRows||[], 'month'),
    // Added 2026-12-13 (Batch 4 / Wren) -- qsr_product_mix had NO Data Manager row at all before
    // this (confirmed by reading this list), so its coverage/staleness/pause state was invisible
    // here no matter how long the pull had been dark. Lazy-loaded (pmixRows is absent from `ds`
    // until a panel calls ensureLazyFill('pmixRows')) -- calcCov's own `!rows||!rows.length`
    // guard already renders that as a plain "0 rows" row, same as every other not-yet-opened
    // stream, not a crash or a false incident.
    pmixRows:         calcCov(ds&&ds.pmixRows||[]),
  }),[ds&&ds.opsCashRows,ds&&ds.opsLaborRows,ds&&ds.opsServiceRows,ds&&ds.opsSalesMixRows,
     ds&&ds.lifelenzAttendanceRows,ds&&ds.qsrInventorySummaryRows,ds&&ds.forecastWeekCache,
     ds&&ds.rosterStatsRows,ds&&ds.rosterRoleCounts,ds&&ds.turnoverRows,ds&&ds.digitalAppRows,
     ds&&ds.mcdeliveryRows,ds&&ds.shiftManagerRows,ds&&ds.pmixRows]);

  const totalRows = Object.values(cov).reduce((a,v)=>a+(v?.count||0),0)+(recStats.count||0)
    + Object.values(sessionCov).reduce((a,v)=>a+(v?.count||0),0);

  const handleClear = async()=>{
    if(!confirm('Clear ALL stored data? The app will require re-uploading files on next launch.')) return;
    setStatus('Clearing…');
    await Promise.all([idbClearAll(), opfsClear()]);
    const zeroCov = Object.fromEntries(Object.keys(IDB_LABELS).map(k=>[k,{count:0}]));
    setCov(zeroCov);
    setStatus('✓ All stored data cleared');
  };

  // Click-to-expand group header — same visual weight as sectionHdr but interactive, used for
  // groups that default collapsed (see `expanded` state above). `detail` is the short
  // explanatory line shown while collapsed, in place of the raw rows it stands in for.
  const groupHdr = (key, label, detail) => {
    const open = !!expanded[key];
    return h('tr',{key:'grp-'+key, onClick:()=>toggleGroup(key),
      style:{cursor:'pointer'}, title:open?'Click to collapse':'Click to expand'},
      h('td',{colSpan:4,
        style:{padding:'6px 10px',fontSize:'8px',fontWeight:700,letterSpacing:'.3px',
          color:'var(--text2)',borderTop:'.5px solid var(--bdr)',borderBottom:'.5px solid var(--bdr)',
          background:'var(--surf2)',display:'flex',alignItems:'center',gap:6}},
        span({style:{fontSize:'8px',color:'var(--text3)',display:'inline-block',width:8}},open?'▾':'▸'),
        span(null,label),
        !open && detail && span({style:{fontWeight:400,color:'var(--text3)',fontSize:'7.5px'}},detail)
      ));
  };

  const sectionHdr = (key, label) => h('tr',{key},h('td',{colSpan:4,
    style:{padding:'6px 10px 3px',fontSize:'7px',fontWeight:800,textTransform:'uppercase',letterSpacing:'.6px',
      color:'var(--text3)',borderTop:'.5px solid var(--bdr)',borderBottom:'.5px solid var(--bdr)',
      background:'var(--surf2)'}},(label)));

    // What actual report/source feeds each Data Type (Notes 25 #8) — shown as a hover
    // tooltip + fine print so it's clear where each row's data originates.
    const SRC_INFO = {
      laborRows:      'QSRSoft "Labor Analysis" (or Operations Report) — daily sales, GC, labor %, TPPH per store',
      opsRows:        'QSRSoft Operations Report (Excel) — daily ops: OEPE, KVS, DT park, R2P',
      ctrlRows:       'QSRSoft Controls / DAR export — cash O/S, T-Reds, refunds, discounts',
      fobRows:        'QSRSoft FOB / Food Cost (EOM) — food-cost & waste actuals',
      darRows:        'QSRSoft Daily Activity Report (DAR) — hourly sales / DT / labor (auto-pulled)',
      peaksRows:      'QSRSoft "3 Peaks — Service" report',
      peaksSalesRows: 'QSRSoft "3 Peaks — Sales" report',
      auditRows:      'Register Audit export',
      glimpseRows:    'Emailed QSRSoft "Daily Glimpse" — channel mix, OEPE/KVS, controls',
      cashRows:       'Emailed QSRSoft "Cash Sheet" — 3PO, cash O/S, refunds',
      exceptionRows:  'Emailed QSRSoft "Labor Exceptions"',
      smgRows:        'SMG VOICE comments PDF drop',
      deliveryRows:   '3PD / delivery-mix export',
      weatherRows:    'Open-Meteo weather API (auto-fetched)',
      qsrFobRows:     'QSRSoft FOB (auto-pulled, GitHub Actions)',
      schedRows:      'LifeLenz schedule (auto-synced daily)',
      monthlyTargets: 'Monthly Targets Excel drop',
      opsCashRows:      'QSRSoft Ops Cash Sheet (auto-pulled, GitHub Actions daily)',
      opsLaborRows:     'QSRSoft Ops Labor Summary (auto-pulled, GitHub Actions daily)',
      opsServiceRows:   'QSRSoft Ops Service Stats (auto-pulled, GitHub Actions daily)',
      opsSalesMixRows:  'QSRSoft Ops Sales Mix (auto-pulled, GitHub Actions daily)',
      lifelenzAttendanceRows: 'LifeLenz attendance/T&A (auto-pulled, GitHub Actions daily)',
      qsrInventorySummaryRows: 'QSRSoft Inventory Summary/Usage (auto-pulled, GitHub Actions daily)',
      forecastWeekCache: 'Meridian forecast-week precompute (derived, not a raw pull)',
      rosterStatsRows:  'QSRSoft Roster Statistics (auto-pulled monthly)',
      rosterRoleCounts: 'QSRSoft Employee Roster (auto-pulled monthly)',
      turnoverRows:     'QSRSoft Turnover (auto-pulled monthly)',
      digitalAppRows:   'QSRSoft Digital App (auto-pulled monthly)',
      mcdeliveryRows:   'QSRSoft McDelivery (auto-pulled monthly)',
      shiftManagerRows: 'QSRSoft Shift Manager (auto-pulled monthly)',
      pmixRows:         'QSRSoft Product Mix (auto-pulled, per-item per-price-point — loads on demand when the Product Mix or Pricing Engine panel is opened)',
    };
  // QSRSoft Operator Security Notice compliance pause (2026-11-16) -- these streams' SCHEDULES
  // are paused (STREAMS[].paused, see stream-freshness.js), but every retrigger failsafe that
  // could silently undo the pause (scheduled-pull-watchdog.mjs, the two still-live pg_cron
  // "external heartbeat" jobs) has now also been found and accounted for -- see
  // memory/finding-qsrsoft-compliance-pause-watchdog-override-2026-11-17.md. This badge
  // replaces the misleading "AUTO · no action needed" treatment for exactly those streams so
  // the panel never again implies a pull is running when its schedule has been deliberately
  // silenced. Keyed by dsField (STREAMS' own join key), not a hand-maintained key list, so this
  // can't drift from STREAMS the way #171's duplicated stream lists once did.
  const PAUSED_DSFIELDS = new Set(STREAMS.filter(s=>s.paused).map(s=>s.dsField));
  const pausedBadge = h('span',{style:{fontSize:'7px',fontWeight:700,padding:'1px 5px',borderRadius:3,
    marginLeft:6,background:'rgba(100,116,139,.18)',color:'#94a3b8',
    border:'.5px solid rgba(100,116,139,.35)',letterSpacing:'.3px',verticalAlign:'middle',cursor:'help'},
    title:'Schedule paused — QSRSoft Operator Security Notice compliance pause (2026-11-16)'},'⏸ PAUSED');

  const dataRow = (key, label, c, colorVar, altIdx, badges) => {
    const hasData = c.count>0;
    const sd = hasData ? staleDays(c) : null;
    const src = SRC_INFO[String(key).replace('-cloud','')];
    return h('tr',{key,title:src||label,style:{background:altIdx?'var(--surf2)':'transparent',borderBottom:'.5px solid var(--bdr)'}},
      h('td',{style:{padding:'6px 10px',fontWeight:600,color:hasData?'var(--text)':'var(--text3)'}},
        h('div',{style:{display:'flex',alignItems:'center',gap:4}}, hasData&&staleDot(c), label, badges||null),
        src&&h('div',{style:{fontSize:'7.5px',fontWeight:400,color:'var(--text3)',marginTop:1,lineHeight:1.3,maxWidth:230,whiteSpace:'normal'}},src)),
      h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:hasData?(colorVar||'var(--amber)'):'var(--text3)',fontWeight:hasData?700:400}},
        hasData?c.count.toLocaleString():'—'),
      h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},hasData&&c.from?c.from:'—'),
      h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:sd!==null?stalenessColor(sd):'var(--text3)',fontSize:'8px'}},
        hasData&&c.to?c.to+(sd!==null?' ('+sd+'d)':''):'—')
    );
  };

  // Pre-build IDB rows — weather uses live ds.weatherRows so it reflects auto-fetch immediately
  const liveWxCov = React.useMemo(()=>calcCov(ds&&ds.weatherRows||[]),[ds&&ds.weatherRows]);
  const idbRows = Object.entries(IDB_LABELS).map(([k,label],i)=>{
    const c=(k==='weatherRows'?liveWxCov:k==='peaksRows'?peaksCov.peaksRows:k==='peaksSalesRows'?peaksCov.peaksSalesRows:cov[k])||{count:0};
    const badges = k==='laborRows' ? periodBadges('labor') : null;
    // auditRows loads on demand (#191) — a 0 here while auditPending is "not loaded yet," not
    // "confirmed empty," so the row label says so instead of reading like every other stream's
    // real zero.
    const rowLabel = (k==='auditRows'&&auditPending&&!c.count) ? label+' (loading…)' : label;
    return dataRow(k, rowLabel, c, 'var(--amber)', i%2, badges);
  });

  // QSRSoft: derive coverage from pending_reports (survives reload; same approach for all report types)
  const mkQsrCov = rtype => {
    const fs = qsrFiles.filter(f=>f.report_type===rtype);
    const ds = fs.map(f=>(f.filename||'').match(/(\d{4}-\d{2}-\d{2})/)?.[1]).filter(Boolean).sort();
    return fs.length ? {count:fs.length,from:ds[0]||'?',to:ds[ds.length-1]||'?'} : {count:0};
  };
  const slFiles = qsrFiles.filter(f=>f.report_type==='sales-ledger');
  const slDates = slFiles.map(f=>(f.filename||'').match(/(\d{4}-\d{2}-\d{2})/)?.[1]).filter(Boolean).sort();
  const slCov        = slFiles.length ? {count:slFiles.length,from:slDates[0]||'?',to:slDates[slDates.length-1]||'?'} : {count:0};
  const glimpseCov   = mkQsrCov('daily-glimpse');
  const cashCov      = mkQsrCov('cash-sheet');
  const exceptionCov = mkQsrCov('labor-exceptions');

  // Pre-build session/pipeline rows
  const qsrPipelineRows = [
    ['glimpseRows',   'QSRSoft Daily Glimpse',   'daily-glimpse',    glimpseCov],
    ['cashRows',      'QSRSoft Cash Sheet',       'cash-sheet',       cashCov],
    ['exceptionRows', 'QSRSoft Labor Exceptions', 'labor-exceptions', exceptionCov],
  ].map(([k,label,rtype,fileCov],i)=>dataRow(k, label, fileCov, 'var(--amber)', i%2, periodBadges(rtype)));

  // Sales Ledger row — count = files ingested, tooltip explains data merges into Labor Analysis
  const slIdx = qsrPipelineRows.length;
  const slHasData = slCov.count > 0;
  const slRow = h('tr',{key:'sl-row',style:{background:slIdx%2?'var(--surf2)':'transparent',borderBottom:'.5px solid var(--bdr)'}},
    h('td',{style:{padding:'6px 10px',fontWeight:600,color:slHasData?'var(--text)':'var(--text3)',display:'flex',alignItems:'center',gap:4}},
      'QSRSoft Sales Ledger', periodBadges('sales-ledger')),
    h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontWeight:400,fontSize:'8px'}},
      slHasData?slCov.count+' files':'—'),
    h('td',{colSpan:2,style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},
      slHasData?slCov.from+(slCov.from!==slCov.to?' → '+slCov.to:'')+'  →  Labor Analysis':'—')
  );

  const pipelineRows = [
    slRow,
    ...qsrPipelineRows,
    dataRow('smgRows',      'SMG VOICE Comments', sessionCov.smgRows||{count:0},      'var(--amber)', (slIdx+3)%2),
    dataRow('deliveryRows', '3PD Delivery Mix',   sessionCov.deliveryRows||{count:0}, 'var(--amber)', (slIdx+4)%2),
  ];

  // EOM Troubleshooter file types (per-store). Fixed 2026-12-13 (Panel Readiness Triage Batch
  // 3): On Hand Inventory and Variance Stat now save to Supabase on upload (saveOnHandManual/
  // saveVarianceManual in fob-eom.js's own UploadZone, mirroring the save-on-upload pattern
  // On-Hand/Variance already use everywhere else in Data Manager). Contributors/Total P&L Cost
  // have no Supabase table of their own (derived from qsr_fob only) and Inventory History has
  // no real parser yet ({raw:true} placeholder) — those 3 (+ Inventory Summary, not yet wired)
  // genuinely stay session-only, so this row-by-row label is truthful per file type rather than
  // one blanket "session only" that used to be wrong for 2 of the 6.
  const EON_FILES = [
    {key:'contributors', label:'FOB Contributors',   hint:'*_Contributors_*.xlsx',          optional:false, persists:false},
    {key:'onhand',       label:'On Hand Inventory',  hint:'*_On Hand Inventory_*.xlsx',     optional:false, persists:true},
    {key:'summary',      label:'Inventory Summary',  hint:'*_Inventory Summary_*.xlsx',     optional:false, persists:false},
    {key:'variance',     label:'Variance Stat',      hint:'*_Variance Stat_*.xlsx',         optional:false, persists:true},
    {key:'pl',           label:'Total P&L Cost',     hint:'*_Total PL Cost_*.xlsx',         optional:false, persists:false},
    {key:'history',      label:'Inventory History',  hint:'*_Inventory History_*.xlsx',     optional:true,  persists:false},
  ];
  const eomFileRows = EON_FILES.map((f,i)=>h('tr',{key:'eom-'+f.key,
    style:{background:i%2?'var(--surf2)':'transparent',borderBottom:'.5px solid var(--bdr)'}},
    h('td',{style:{padding:'5px 10px',fontWeight:600,color:f.optional?'var(--text3)':'var(--text)',fontSize:'8.5px'}},
      f.label,
      f.optional&&span({style:{marginLeft:4,fontSize:'7px',color:'var(--text3)',fontWeight:400}},'(optional)')),
    h('td',{style:{padding:'5px 10px',textAlign:'right',fontFamily:'var(--mono)',color:f.persists?'#60a5fa':'var(--text3)',fontSize:'7.5px',fontWeight:f.persists?700:400}},f.persists?'cloud':'session'),
    h('td',{colSpan:2,style:{padding:'5px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'7.5px',opacity:.7}},f.hint)
  ));

  // Pre-build Supabase rows — SMG FullScale shown per period
  const cfM = supabaseCov.monthlyTargets||{count:0};
  const fsPeriods = supabaseCov.fsPeriods||[];
  const cloudOpRows = [
    ['laborRows',     'Labor Analysis',      supabaseCov.laborRows],
    ['opsRows',       'Operations Report',   supabaseCov.opsRows],
    ['ctrlRows',      'Controls Data',       supabaseCov.ctrlRows],
    ['fobRows',       'FOB Report (EOM)',    supabaseCov.fobRows],
    ['darRows',       'Daily Activity',      supabaseCov.darRows],
    ['peaksRows',     '3 Peaks — Service',   supabaseCov.peaksRows],
    ['peaksSalesRows','3 Peaks — Sales',     supabaseCov.peaksSalesRows],
    ['auditRows',     'Register Audit',      supabaseCov.auditRows],
  ].map(([k,label,c],i)=>dataRow(k+'-cloud', label, c||{count:0}, '#60a5fa', i%2));

  // Split into still-live streams (rendered plainly) and QSRSoft-compliance-paused ones (11 of
  // these 13, as of 2026-12-13 — opsCash/opsLabor/opsService/opsSalesMix/qsrInventorySummary/
  // rosterStats/rosterRoleCounts/turnover/digitalApp/mcdelivery/shiftManager; only
  // lifelenzAttendanceRows and forecastWeekCache are not paused). Showing 11 raw "—" rows for
  // streams the owner already knows are paused is the "raw stale-looking lines" this collapses
  // behind one explanatory line — see groupHdr('ext-paused', …) below.
  const extAutoDefs = [
    ['opsCashRows',      'Ops Cash Sheet',       extAutoCov.opsCashRows],
    ['opsLaborRows',     'Ops Labor Summary',    extAutoCov.opsLaborRows],
    ['opsServiceRows',   'Ops Service Stats',    extAutoCov.opsServiceRows],
    ['opsSalesMixRows',  'Ops Sales Mix',        extAutoCov.opsSalesMixRows],
    ['lifelenzAttendanceRows', 'LifeLenz Attendance', extAutoCov.lifelenzAttendanceRows],
    ['qsrInventorySummaryRows', 'Inventory Summary/Usage', extAutoCov.qsrInventorySummaryRows],
    ['forecastWeekCache', 'Forecast Week Cache', extAutoCov.forecastWeekCache],
    ['rosterStatsRows',  'Roster Statistics',    extAutoCov.rosterStatsRows],
    ['rosterRoleCounts', 'Employee Roster',      extAutoCov.rosterRoleCounts],
    ['turnoverRows',     'Turnover',             extAutoCov.turnoverRows],
    ['digitalAppRows',   'Digital App',          extAutoCov.digitalAppRows],
    ['mcdeliveryRows',   'McDelivery',           extAutoCov.mcdeliveryRows],
    ['shiftManagerRows', 'Shift Manager',        extAutoCov.shiftManagerRows],
    ['pmixRows',         'Product Mix',          extAutoCov.pmixRows],
  ];
  const extAutoLiveDefs   = extAutoDefs.filter(([k])=>!PAUSED_DSFIELDS.has(k));
  const extAutoPausedDefs = extAutoDefs.filter(([k])=>PAUSED_DSFIELDS.has(k));
  const extAutoRows       = extAutoLiveDefs.map(([k,label,c],i)=>dataRow(k, label, c||{count:0}, '#10b981', i%2));
  const extAutoPausedRows = extAutoPausedDefs.map(([k,label,c],i)=>dataRow(k, label, c||{count:0}, '#10b981', i%2, pausedBadge));

  const vpPeriods = supabaseCov.smgVoicePerfPeriods||[];

  // Auto-synced badge
  const autoTag = h('span',{style:{fontSize:'7px',fontWeight:700,padding:'1px 5px',borderRadius:3,
    marginLeft:6,background:'rgba(16,185,129,.15)',color:'#10b981',
    border:'.5px solid rgba(16,185,129,.3)',letterSpacing:'.3px',verticalAlign:'middle'}},'AUTO');

  // Auto-synced rows (GitHub Actions daily)
  const schedCov = sessionCov.schedRows||{count:0};
  const qsrFobCov = supabaseCov.qsrFobRows||{count:0};

  // Helper: sync time sub-label shown below the data source name
  const syncLabel = (ts) => {
    const ago = fmtSyncAgo(ts);
    if(!ago) return null;
    return span({style:{display:'block',fontSize:'7px',color:'var(--text3)',fontWeight:400,marginTop:1,lineHeight:1}},
      '↻ synced '+ago);
  };

  const autoSyncedRows = [
    (()=>{const c=schedCov;const hasData=c.count>0;
      return h('tr',{key:'auto-lifelenz',style:{borderBottom:'.5px solid var(--bdr)'}},
        h('td',{style:{padding:'6px 10px',fontWeight:600,color:hasData?'var(--text)':'var(--text3)',display:'flex',alignItems:'center',gap:4}},
          hasData?staleDot(c):null,
          span({style:{display:'flex',flexDirection:'column'}},
            'LifeLenz Schedule',
            h('span',{style:{fontSize:'7.5px',fontWeight:400,color:'var(--text3)',lineHeight:1.3}},'LifeLenz API · GitHub Actions daily — scheduled shifts + labor by store'),
            syncLabel(syncTimes.life)),
          autoTag,syncBtn('lifelenz')),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:hasData?'#10b981':'var(--text3)',fontWeight:hasData?700:400}},
          hasData?c.count.toLocaleString()+' rows':'—'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},hasData?c.from:'—'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:hasData?'#10b981':'var(--text3)',fontSize:'8px'}},hasData?c.to:'—')
      );
    })(),
    (()=>{const c=qsrFobCov;const hasData=c.count>0;
      return h('tr',{key:'auto-qsrfob',style:{background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)'}},
        h('td',{style:{padding:'6px 10px',fontWeight:600,color:hasData?'var(--text)':'var(--text3)',display:'flex',alignItems:'center',gap:4}},
          hasData?staleDot(c):null,
          span({style:{display:'flex',flexDirection:'column'}},
            'QSRSoft FOB Daily',
            h('span',{style:{fontSize:'7.5px',fontWeight:400,color:'var(--text3)',lineHeight:1.3}},
              PAUSED_DSFIELDS.has('qsrFobRows')
                ? 'QSRSoft FOB · schedule paused (compliance) — manual sync only'
                : 'QSRSoft FOB · auto-pull daily — daily food-cost actuals'),
            syncLabel(syncTimes.fob)),
          PAUSED_DSFIELDS.has('qsrFobRows')?pausedBadge:autoTag,syncBtn('fob', PAUSED_DSFIELDS.has('qsrFobRows')?DISABLED_SYNC_MSG.fob:null)),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:hasData?'#10b981':'var(--text3)',fontWeight:hasData?700:400}},
          hasData?c.count.toLocaleString()+' rows':'—'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},hasData?c.from:'—'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:hasData?'#10b981':'var(--text3)',fontSize:'8px'}},hasData?c.to:'—')
      );
    })(),
    (()=>{const c=ebosCov;const hasData=c.count>0;
      return h('tr',{key:'auto-ebos',style:{borderBottom:'.5px solid var(--bdr)'}},
        h('td',{style:{padding:'6px 10px',fontWeight:600,color:hasData?'var(--text)':'var(--text3)',display:'flex',alignItems:'center',gap:4}},
          hasData?staleDot(c):null,
          span({style:{display:'flex',flexDirection:'column'}},
            'QSRSoft eBOS Purchases',
            h('span',{style:{fontSize:'7.5px',fontWeight:400,color:'var(--text3)',lineHeight:1.3}},
              PAUSED_DSFIELDS.has('ebosRows')
                ? 'QSRSoft eBOS · schedule paused (compliance) — manual sync only'
                : 'QSRSoft eBOS · auto-pull daily 10:00 UTC — purchases by store'),
            syncLabel(syncTimes.ebos)),
          PAUSED_DSFIELDS.has('ebosRows')?pausedBadge:autoTag,syncBtn('ebos', PAUSED_DSFIELDS.has('ebosRows')?DISABLED_SYNC_MSG.ebos:null)),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:hasData?'#10b981':'var(--text3)',fontWeight:hasData?700:400}},
          hasData?c.count.toLocaleString()+' store-days':'—'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},hasData?c.from:'—'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:hasData?'#10b981':'var(--text3)',fontSize:'8px'}},hasData?c.to:'—')
      );
    })(),
    (()=>{const c=darCov;const hasData=c.count>0;
      return h('tr',{key:'auto-dar',style:{background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)'}},
        h('td',{style:{padding:'6px 10px',fontWeight:600,color:hasData?'var(--text)':'var(--text3)',display:'flex',alignItems:'center',gap:4}},
          hasData?staleDot(c):null,
          span({style:{display:'flex',flexDirection:'column'}},
            'QSRSoft Daily Activity',
            h('span',{style:{fontSize:'7.5px',fontWeight:400,color:'var(--text3)',lineHeight:1.3}},
              PAUSED_DSFIELDS.has('qsrActSummaryRows')
                ? 'QSRSoft DAR · schedule paused (compliance) — manual sync only'
                : 'QSRSoft DAR · auto-pull daily + intraday — hourly sales / DT speed / labor'),
            syncLabel(syncTimes.dar)),
          PAUSED_DSFIELDS.has('qsrActSummaryRows')?pausedBadge:autoTag,syncBtn('dar', PAUSED_DSFIELDS.has('qsrActSummaryRows')?DISABLED_SYNC_MSG.dar:null)),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:hasData?'#10b981':'var(--text3)',fontWeight:hasData?700:400}},
          hasData?c.count.toLocaleString()+' hour-slots':'—'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},hasData?c.from:'—'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:hasData?'#10b981':'var(--text3)',fontSize:'8px'}},hasData?c.to:'—')
      );
    })(),
    // Dispatch #95 (Track B) -- rolling coverage, deliberately NOT count/min/max like the rows
    // above. A ~10% real-world run success rate means min/max would read "fresh" (spans up to
    // today) while covering almost none of the days inside that span -- the same pooled-max blind
    // spot #171 already fixed for At-A-Glance. coveredDays/windowDays is the number an operator
    // should actually watch here; count/from/to are shown too, but as secondary context.
    (()=>{const c=secEventsCov;const hasData=c.count>0;
      const covRatio = c.windowDays ? c.coveredDays / c.windowDays : 0;
      const covColor = c.coveredDays===0 ? '#ef4444' : covRatio>=0.7 ? '#10b981' : covRatio>=0.3 ? '#f59e0b' : '#ef4444';
      return h('tr',{key:'auto-secevents',style:{borderBottom:'.5px solid var(--bdr)'}},
        h('td',{style:{padding:'6px 10px',fontWeight:600,color:hasData?'var(--text)':'var(--text3)',display:'flex',alignItems:'center',gap:4}},
          span({style:{display:'inline-block',width:6,height:6,borderRadius:'50%',background:covColor,marginRight:4,flexShrink:0}}),
          span({style:{display:'flex',flexDirection:'column'}},
            'QSRSoft Security Events',
            h('span',{style:{fontSize:'7.5px',fontWeight:400,color:'var(--text3)',lineHeight:1.3}},
              PAUSED_DSFIELDS.has('qsrSecurityEventsFreshnessRows')
                ? 'event_details · schedule paused (compliance) — manual sync only'
                : `event_details · self-hosted runner, unreliable upstream (dispatch #95) -- ${c.coveredDays}/${c.windowDays}d covered in the rolling window, not just latest-run pass/fail`),
            syncLabel(c.latestSync)),
          PAUSED_DSFIELDS.has('qsrSecurityEventsFreshnessRows')?pausedBadge:autoTag,syncBtn('secevents', PAUSED_DSFIELDS.has('qsrSecurityEventsFreshnessRows')?DISABLED_SYNC_MSG.secevents:null)),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:covColor,fontWeight:700}},
          `${c.coveredDays}/${c.windowDays}d`),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},hasData?c.from:'—'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},hasData?c.to:'—')
      );
    })(),
  ];

  // VOICE Performance sub-rows (one per period) nested under their own click-to-expand group —
  // these were the specific "line items" cluttering the Manual Upload section when several
  // periods are loaded. Collapsed by default; group header always shows the real period count
  // so collapsing never hides *that* there's data, only the per-period breakdown.
  const voicePerfRows = vpPeriods.length > 0
    ? vpPeriods.map((p,i)=>h('tr',{key:'vp-'+p,style:{background:i%2?'var(--surf2)':'transparent',borderBottom:'.5px solid var(--bdr)'}},
        h('td',{style:{padding:'5px 10px 5px 18px',color:'var(--text)',fontSize:'8.5px',display:'flex',alignItems:'center',gap:4}},
          span({style:{display:'inline-block',width:6,height:6,borderRadius:'50%',background:'var(--accent)',flexShrink:0}}),
          'VOICE Performance — '+p),
        h('td',{style:{padding:'5px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--accent)',fontWeight:700,fontSize:'8.5px'}},
          (supabaseCov.smgVoicePerf?.count||0)+' rows'),
        h('td',{colSpan:2,style:{padding:'5px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'7.5px'}},'SMG VOICE PDF')
      ))
    : [h('tr',{key:'vp-empty',style:{borderBottom:'.5px solid var(--bdr)'}},
        h('td',{style:{padding:'6px 10px',color:'var(--text3)',fontWeight:600}},'VOICE Performance'),
        h('td',{style:{padding:'6px 10px',textAlign:'right',color:'var(--text3)',fontFamily:'var(--mono)'}},'—'),
        h('td',{colSpan:2,style:{padding:'6px 10px',textAlign:'right',color:'var(--text3)',fontSize:'8px'}},'No data — upload VOICE PDF')
      )];
  const voicePerfGroup = [
    groupHdr('voice-perf', 'VOICE Performance', vpPeriods.length ? `${vpPeriods.length} period${vpPeriods.length!==1?'s':''} — click to view` : 'no data — click to view'),
    ...(expanded['voice-perf'] ? voicePerfRows : []),
  ];

  const cloudRows = [
    ...cloudOpRows,
    ...voicePerfGroup,
    // SMG FullScale: one sub-row per loaded month
    ...(fsPeriods.length > 0
      ? fsPeriods.map((p,i)=>h('tr',{key:'fs-'+p.key,style:{background:i%2?'var(--surf2)':'transparent',borderBottom:'.5px solid var(--bdr)'}},
          h('td',{style:{padding:'5px 10px 5px 18px',color:'var(--text)',fontSize:'8.5px',display:'flex',alignItems:'center',gap:4}},
            span({style:{display:'inline-block',width:6,height:6,borderRadius:'50%',background:'var(--accent)',flexShrink:0}}),
            'SMG FullScale — '+new Date(p.key+'-01').toLocaleDateString('en-US',{month:'long',year:'numeric'})),
          h('td',{style:{padding:'5px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--accent)',fontWeight:700,fontSize:'8.5px'}},p.count+' stores'),
          h('td',{colSpan:2,style:{padding:'5px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'7.5px'}},p.from&&p.to?p.from+' → '+p.to:'—')
        ))
      : [h('tr',{key:'fs-empty',style:{borderBottom:'.5px solid var(--bdr)'}},
          h('td',{style:{padding:'6px 10px',color:'var(--text3)',fontWeight:600}},'SMG FullScale Scorecard'),
          h('td',{style:{padding:'6px 10px',textAlign:'right',color:'var(--text3)',fontFamily:'var(--mono)'}},'—'),
          h('td',{colSpan:2,style:{padding:'6px 10px',textAlign:'right',color:'var(--text3)',fontSize:'8px'}},'No data — upload FullScale .xlsx')
        )]
    ),
    h('tr',{key:'monthlyTargets',style:{background:fsPeriods.length%2===0?'var(--surf2)':'transparent',borderBottom:'.5px solid var(--bdr)'}},
      h('td',{style:{padding:'6px 10px',fontWeight:600,color:cfM.count?'var(--text)':'var(--text3)'}},'Monthly Targets'),
      h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:cfM.count?'var(--accent)':'var(--text3)',fontWeight:cfM.count?700:400}},cfM.count?cfM.count+' stores':'—'),
      h('td',{colSpan:2,style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},cfM.count?cfM.label||'—':'—')
    ),
  ];

  const colVal = (c,k) => c?.[k] != null ? c[k] : '—';

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:462,
    display:'flex',alignItems:'center',justifyContent:'center',padding:20}},
    div({style:{background:'var(--surf)',border:'.5px solid var(--bdr2)',borderRadius:'var(--rl)',
      width:'100%',maxWidth:680,maxHeight:'calc(100vh - 40px)',display:'flex',flexDirection:'column',
      boxShadow:'0 20px 60px rgba(0,0,0,.5)',overflow:'hidden'}},
      div({style:{padding:'12px 16px',borderBottom:'.5px solid var(--bdr)',background:'var(--surf2)',
        display:'flex',alignItems:'center',gap:10}},
        span({style:{fontSize:'18px'}},'🗄'),
        div({style:{flex:1}},
          div({style:{display:'flex',alignItems:'center'}},
            div({style:{fontSize:'13px',fontWeight:800,color:'var(--text)'}},'Data Manager'),
            h(InfoIcon,{articleKey:'data_manager_guide'})),
          div({style:{fontSize:'9px',color:'var(--text3)'}},'LifeLenz auto-sync · QSRSoft pulls paused (compliance) · '+totalRows.toLocaleString()+' rows · upload-once cloud persistence')
        ),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),
      div({className:'tabs',style:{padding:'0 16px',background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)'}},
        ['overview','coverage','incidents'].map(t2=>div({key:t2,className:'tab'+(tab===t2?' on':''),
          onClick:()=>setTab(t2),style:{fontSize:'11px'}},
          t2==='overview'?'Overview':t2==='coverage'?'Coverage':`Incidents${incidents.length?` (${incidents.length})`:''}`))
      ),
      div({style:{padding:'16px',overflowY:'auto',flex:1,minHeight:0}},
        tab==='coverage'&&(auditGrid?div({style:{overflowX:'auto'}},
          tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
            thead(null,tr(null,...['Store','Labor','Ops','Ctrl','Wx','Peaks',auditPending?'Audit ⏳':'Audit','Coverage','Status'].map(l=>
              th({key:l,style:{padding:'4px 8px',background:'var(--surf3)',fontSize:'8px',textTransform:'uppercase',
                color:'var(--text2)',textAlign:'left',borderBottom:'.5px solid var(--bdr)'}},l)))),
            tbody(null,auditGrid.map(a=>tr({key:a.loc,style:{borderBottom:'.5px solid var(--bdr)'}},
              td({style:{padding:'4px 8px',fontWeight:500}},a.name),
              // Audit (last of the 6) reads while its lazy-fill may still be in flight (#191) — a
              // 0 there isn't yet a confirmed "no data" the way the other 5 (always eager-loaded)
              // are, so it gets its own neutral "…" instead of the red-zero everyone else uses.
              ...[a.labor,a.ops,a.ctrl,a.weather,a.peaks,a.audit].map((v,j)=>td({key:j,
                style:{padding:'4px 8px',fontFamily:'var(--mono)',
                  color:(j===5&&auditPending&&v===0)?'var(--text3)':v>0?'#10b981':'#ef4444'}},
                (j===5&&auditPending&&v===0)?'…':v)),
              td({style:{padding:'4px 8px',color:a.coverage>=90?'#10b981':a.coverage>=70?'#f59e0b':'#ef4444',
                fontFamily:'var(--mono)'}},a.coverage>0?a.coverage.toFixed(2)+'%':'—'),
              td({style:{padding:'4px 8px'}},span({style:{fontSize:'8px',fontWeight:700,padding:'1px 5px',
                borderRadius:2,background:a.ok?'rgba(16,185,129,.1)':'rgba(245,158,11,.1)',
                color:a.ok?'#10b981':'#f59e0b'}},a.ok?'Full':'Partial'))
            )))
          )
        ):div({style:{padding:20,color:'var(--text3)',textAlign:'center'}},'Load real data to run the coverage audit')),
        tab==='incidents'&&(incidents.length===0
          ?div({style:{padding:20,color:'var(--text3)',textAlign:'center'}},'No open data-completeness incidents — either none detected, or scripts/check-data-completeness.mjs hasn\'t run yet.')
          :div({style:{overflowX:'auto'}},
            div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:8}},'Scheduled expected-vs-actual gaps per store/stream (#265) — excludes legitimate closures/reduced-hours windows. Sorted oldest-detected first.'),
            tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
              thead(null,tr(null,...['Store','Stream','Gap','Cause','Status','Days Open'].map(l=>
                th({key:l,style:{padding:'4px 8px',background:'var(--surf3)',fontSize:'8px',textTransform:'uppercase',
                  color:'var(--text2)',textAlign:'left',borderBottom:'.5px solid var(--bdr)'}},l)))),
              tbody(null,incidents.map(inc=>{
                const daysOpen=Math.max(0,Math.floor((Date.now()-new Date(inc.detectedAt).getTime())/86400000));
                return tr({key:inc.id,style:{borderBottom:'.5px solid var(--bdr)'}},
                  td({style:{padding:'4px 8px',fontWeight:500}},sName(inc.loc)),
                  td({style:{padding:'4px 8px',fontFamily:'var(--mono)'}},inc.stream),
                  td({style:{padding:'4px 8px'}},inc.dateStart===inc.dateEnd?inc.dateStart:`${inc.dateStart} → ${inc.dateEnd}`),
                  td({style:{padding:'4px 8px'}},inc.cause.replace(/_/g,' ')),
                  td({style:{padding:'4px 8px'}},span({style:{fontSize:'8px',fontWeight:700,padding:'1px 5px',
                    borderRadius:2,background:inc.classification==='outage'?'rgba(239,68,68,.1)':'rgba(245,158,11,.1)',
                    color:inc.classification==='outage'?'#ef4444':'#f59e0b'}},inc.classification)),
                  td({style:{padding:'4px 8px',fontFamily:'var(--mono)',color:daysOpen>=7?'#ef4444':'var(--text2)'}},daysOpen));
              }))
            )
          )),
        tab==='overview'&&div(null,
          // Quick Upload pin tip (owner request, 2026-11-17) — iOS Safari has no Web Share
          // Target API (v5.816's finding), so there's no way to make Meridian show up in the
          // native Share Sheet on iPhone the way it already does on Android. This is the
          // zero-setup fallback that scales to every future user: pin a low-chrome upload-only
          // screen to the home screen once, then tap it after downloading a report.
          div({style:{display:'flex',alignItems:'center',gap:10,padding:'8px 12px',marginBottom:12,
            borderRadius:8,background:'rgba(245,188,0,.07)',border:'.5px solid rgba(245,188,0,.25)'}},
            span({style:{fontSize:16}},'📱'),
            div({style:{flex:1,fontSize:'10px',color:'var(--text2)',lineHeight:1.4}},
              h('b',null,'Faster mobile uploads: '),
              'open ',h('code',{style:{fontSize:'10px'}},location.origin+'/?quickupload=1'),' on your phone and ',
              h('b',null,'Share → Add to Home Screen'),'. That icon opens straight to a one-tap upload ' +
              'screen — no need to navigate the full dashboard first.'),
            btn({className:'btn btn-sm',style:{fontSize:'9px',whiteSpace:'nowrap'},onClick:()=>{
              const url=location.origin+'/?quickupload=1';
              if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(url).catch(()=>{});
            }},'Copy link')
          ),
          // Coverage table
          div({style:{fontSize:'9px',fontWeight:600,color:'var(--text3)',marginBottom:4,letterSpacing:'.5px',display:'flex',alignItems:'center'}},
            'DATA COVERAGE',h(InfoIcon,{articleKey:'data_collection_bounds'})),
          h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9px',marginBottom:14}},
            h('thead',null,h('tr',null,
              ...['Data Type','Rows','Earliest','Latest'].map((l,i)=>
                h('th',{key:i,style:{padding:'6px 10px',fontSize:'8px',fontWeight:700,
                  textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',
                  borderBottom:'.5px solid var(--bdr)',textAlign:i===0?'left':'right'}},(l)))
            )),
            h('tbody',null,
            // "+ intraday" dropped (2026-12-13 cross-check) — of this section's 5 streams, only
            // LifeLenz Schedule still runs (daily only, no intraday slot); FOB/eBOS/Daily
            // Activity/Security Events are QSRSoft-compliance-paused, each already labeled so
            // below. Claiming "+ intraday" here no longer matches any live workflow cron.
            sectionHdr('hdr-auto','⚡ Auto-Synced · GitHub Actions · LifeLenz daily ~5am CT · QSRSoft streams below are compliance-paused · ↻ Sync to pull now'),
            ...autoSyncedRows,
            syncNote&&h('tr',{key:'sync-note'},
              h('td',{colSpan:4,style:{padding:'2px 10px 8px',fontSize:'8px',
                color:syncNote.err?'var(--crit)':'#10b981'}}, syncNote.msg)),
            sectionHdr('hdr-auto-ext','⚡ Auto-Synced · GitHub Actions (extended)'),
            ...extAutoRows,
            extAutoPausedDefs.length>0 && groupHdr('ext-paused',
              `⏸ ${extAutoPausedDefs.length} more streams — QSRSoft compliance pause`,
              'paused since 2026-11-16, see memory/finding-qsrsoft-security-notice-2026-11-16.md — click to view'),
            ...(expanded['ext-paused'] ? extAutoPausedRows : []),
            sectionHdr('hdr-pipeline','📧 Email Pipeline · QSRSoft'),
            ...pipelineRows,
            groupHdr('cloud', '☁ Cloud-Persisted · Manual Upload', `${cloudRows.length} items — click to view`),
            ...(expanded.cloud ? cloudRows : []),
            sectionHdr('hdr-idb','Session Only · Not Persisted'),
            ...idbRows,
            h('tr',{key:'records',style:{borderBottom:'.5px solid var(--bdr)'}},
              h('td',{style:{padding:'6px 10px',fontWeight:600,color:recStats.count>0?'var(--text)':'var(--text3)'}},'Store Records'),
              h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',
                color:recStats.count>0?'var(--amber)':'var(--text3)',fontWeight:recStats.count>0?700:400}},
                recStats.count>0?recStats.count.toLocaleString()+' entries':'—'),
              h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},
                recStats.count>0?recStats.stores+' store'+(recStats.stores!==1?'s':''):'—'),
              h('td',{style:{padding:'6px 10px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},'—')
            ),
            sectionHdr('hdr-eom','FOB EOM Troubleshooter (per-store — On Hand/Variance persist to cloud, rest session only)'),
            ...eomFileRows
          )  // tbody
          ),  // table
          // Manual Pull Triggers (owner request 2026-11-16) — per-store flags for the Tier-2
          // reports that are paused and have no bulk export (eBOS Purchases) or are worth a
          // look ahead of a visit (Forms Completion Report), driven by signals that survived the
          // compliance pause rather than a blanket weekly pull across every store.
          manualPullTriggers.length>0 && div({style:{marginBottom:14}},
            div({style:{fontSize:'9px',fontWeight:600,color:'var(--text3)',marginBottom:6,letterSpacing:'.5px'}},
              '📋 MANUAL PULL NEEDED · '+manualPullTriggers.length+' flag'+(manualPullTriggers.length!==1?'s':'')),
            div({style:{display:'flex',flexDirection:'column',gap:6}},
              ...manualPullTriggers.map((t,i)=>{
                const red=t.severity==='red';
                return div({key:i,style:{display:'flex',gap:8,alignItems:'flex-start',
                  padding:'7px 10px',borderRadius:'var(--r)',
                  background:red?'rgba(239,68,68,.08)':'rgba(245,158,11,.08)',
                  border:'.5px solid '+(red?'rgba(239,68,68,.25)':'rgba(245,158,11,.25)')}},
                  span({style:{fontSize:'12px',marginTop:1}},red?'🔴':'🟡'),
                  div({style:{flex:1,minWidth:0}},
                    div({style:{fontSize:'9.5px',fontWeight:700,color:'var(--text)'}},
                      sName(t.loc)||t.locName,' — ',span({style:{color:red?'#ef4444':'#f59e0b'}},t.report)),
                    div({style:{fontSize:'8.5px',color:'var(--text3)',marginTop:1}},t.reason)));
              })
            )
          ),
          // Info box
          div({style:{padding:'10px 14px',background:'rgba(16,185,129,.07)',
            borderRadius:'var(--r)',border:'.5px solid rgba(16,185,129,.2)',marginBottom:14,
            fontSize:'9px',color:'#34d399',lineHeight:1.7}},
            span({style:{fontWeight:700}},'⚡ Auto-synced daily (~5am CDT): '),
            'LifeLenz schedule pulls automatically via GitHub Actions — no action needed. ',
            span({style:{color:'var(--text3)'}},'Manual uploads (Ops, Controls, SMG, etc.) persist to Supabase and load on any device without re-uploading.')
          ),
          // QSRSoft compliance-pause notice (owner request 2026-11-17, following up on the
          // 2026-11-16 Operator Security Notice pause) -- replaces the above box's old claim
          // that QSRSoft FOB/eBOS/Daily Activity still pull "no action needed." Every stream
          // flagged ⏸ PAUSED above has had its schedule silenced, and every retrigger failsafe
          // (scheduled-pull-watchdog.mjs's auto-heal + the two still-live pg_cron "external
          // heartbeat" jobs) that could have silently undone that pause has been found and
          // disarmed -- see memory/finding-qsrsoft-compliance-pause-watchdog-override-2026-11-17.md.
          div({style:{padding:'10px 14px',background:'rgba(100,116,139,.1)',
            borderRadius:'var(--r)',border:'.5px solid rgba(100,116,139,.3)',marginBottom:14,
            fontSize:'9px',color:'#94a3b8',lineHeight:1.7}},
            span({style:{fontWeight:700}},'⏸ QSRSoft pulls paused (compliance): '),
            'FOB, eBOS Purchases, Daily Activity, and 15 other QSRSoft credential-login streams are deliberately paused per the 2026-11-16 Operator Security Notice — their GitHub Actions schedules are off, and every mechanism that could silently retrigger them has been checked and disarmed. ',
            span({style:{color:'var(--text3)'}},'Use the ↻ Sync buttons above for a one-off manual pull when you need fresh data.')
          ),
          // EOM Supervisor auto-population note
          div({style:{padding:'9px 14px',background:'rgba(96,165,250,.06)',
            borderRadius:'var(--r)',border:'.5px solid rgba(96,165,250,.15)',marginBottom:10,
            fontSize:'8.5px',color:'var(--text3)',lineHeight:1.8}},
            span({style:{fontWeight:700,color:'var(--accent)',marginRight:4}},'EOM Supervisor auto-populates from:'),
            span(null,'FOB Report → food cost actuals · Operations Report → sales & labor actuals · Controls → cash · Monthly Targets → projections. '),
            span({style:{opacity:.7}},'FOB EOM Troubleshooter uses the 6 per-store QSRSoft inventory files listed above — On Hand Inventory and Variance Stat now save to Supabase on upload; the other 4 (Contributors, Inventory Summary, Total P&L Cost, Inventory History) are still re-upload-each-month, session only.')
          ),
          // Status
          status&&div({style:{marginBottom:10,fontSize:'9px',color:'#10b981'}},(status)),
          // Staleness legend
          div({style:{display:'flex',gap:12,marginBottom:12,fontSize:'8px',color:'var(--text3)',alignItems:'center'}},
            span(null,'Data freshness:'),
            ...[['#10b981','≤3 days'],['#f59e0b','4–10 days'],['#ef4444','11+ days']].map(([c,l])=>
              span({style:{display:'flex',alignItems:'center',gap:3}},
                span({style:{display:'inline-block',width:6,height:6,borderRadius:'50%',background:c}}), l)
            )
          ),
          showVerify&&h(React.Suspense,{fallback:div({style:{padding:12,fontSize:'10px',color:'var(--text3)'}},'Loading…')},h(ExportVerifyLazy)),
          // Actions
          div({style:{display:'flex',gap:8,justifyContent:'space-between',alignItems:'center',flexWrap:'wrap'}},
            div({style:{display:'flex',gap:8}},
              onOpenStoreConfig&&btn({className:'btn btn-sm',
                style:{background:'rgba(245,188,0,.1)',border:'.5px solid rgba(245,188,0,.3)',color:'var(--gold)',fontSize:'9px'},
                onClick:onOpenStoreConfig},'⚙ Store VLH Config'),
              btn({className:'btn btn-sm',id:'btn-verify-against-export',
                style:{background:'rgba(16,185,129,.1)',border:'.5px solid rgba(16,185,129,.3)',color:'#10b981',fontSize:'9px'},
                onClick:()=>setShowVerify(v=>!v)},showVerify?'✓ Hide verify':'✓ Verify against export')
            ),
            div({style:{display:'flex',gap:8,alignItems:'center'}},
            onLoad&&btn({className:'btn btn-sm',style:{background:'rgba(96,165,250,.12)',border:'.5px solid rgba(96,165,250,.3)',color:'#60a5fa',fontSize:'9px'},
              onClick:()=>{onClose();onLoad();}},'📂 Upload Files'),
      div({style:{fontSize:'10px',color:'var(--text3)',padding:'4px 6px',fontStyle:'italic'}},
        '🌤 Weather auto-downloads in background on startup'),
            btn({className:'btn btn-sm btn-a',onClick:onClose},'Close')
            )  // inner flex div (actions)
          )  // actions row
        )
      )
    )
  );
}


// ── end LaborAnalyticsPanel ───────────────────────────────────────────

// ════════════════════════════════════════════════════════════════════════════════
// STORE VLH CONFIGURATION  (v4.360)
// ════════════════════════════════════════════════════════════════════════════════
// Per-store physical configuration panel for VLH guide lookup.
// Saves to store_vlh_config Supabase table; used to select correct VLH guide page
// for labor-efficiency calculations.
function StoreVlhConfigPanel({onClose}) {
  const {useState:uSt, useEffect:uE} = React;
  const [configs, setConfigs] = uSt({});
  const [status, setStatus]   = uSt({});   // loc -> 'saving'|'saved'
  const [loaded, setLoaded]   = uSt(false);
  const [err, setErr]         = uSt(null);

  uE(() => {
    if (!supabase) { setLoaded(true); return; }
    // Harden the load: a rejected or hung query used to leave `loaded` false forever → perpetual
    // "Loading store configurations…". Always resolve to a usable state (configs, an error banner,
    // or a timeout that still shows editable defaults). Errors are NON-blocking (table still renders).
    let done = false;
    const finish = (patch) => { if (done) return; done = true; if (patch) patch(); setLoaded(true); };
    const to = setTimeout(() => finish(() => setErr('Timed out loading configurations — showing defaults. Your edits still save.')), 8000);
    supabase.from('store_vlh_config').select('*').then(
      ({data,error:e}) => { clearTimeout(to); finish(() => {
        if (e) setErr(e.message);
        else { const m={}; (data||[]).forEach(r=>{ m[r.loc]=r; }); setConfigs(m); }
      }); },
      (e) => { clearTimeout(to); finish(() => setErr(String(e?.message || e) + ' — showing defaults; edits still save.')); },
    );
    return () => clearTimeout(to);
  }, []);

  const dflt = (loc) => ({loc, aot:false, dt_type:'side_tandem', in_store:'self_serve', kitchen:'fryer_same', vlh_guide:'standard', coffee:'none'});
  const getCfg = (loc) => configs[loc] || dflt(loc);

  const saveField = async (loc, field, value) => {
    const updated = {...getCfg(loc), [field]:value};
    setConfigs(prev => ({...prev, [loc]:updated}));
    setStatus(prev => ({...prev, [loc]:'saving'}));
    if (supabase) {
      await supabase.from('store_vlh_config')
        .upsert({...updated, updated_at:new Date().toISOString()}, {onConflict:'loc'});
    }
    setStatus(prev => ({...prev, [loc]:'saved'}));
    setTimeout(() => setStatus(prev => { const n={...prev}; delete n[loc]; return n; }), 2000);
  };

  // Save ALL stores at once (owner req 2026-07-30) — persists every store's CURRENT displayed config
  // (incl. the self_serve defaults) in one upsert, so unconfigured stores get a real saved row. The
  // beverage-tower yield exemption reads saved rows, so this makes it apply everywhere it should.
  const [savingAll, setSavingAll] = uSt('');   // '' | 'saving' | 'saved'
  const saveAll = async () => {
    const locs = Object.keys(STORE_NAMES);
    const rows = locs.map(loc => ({...getCfg(loc), updated_at:new Date().toISOString()}));
    const map = {}; rows.forEach(r => { map[r.loc] = r; });
    setConfigs(prev => ({...prev, ...map}));    // reflect locally so getCfg returns saved objects
    setSavingAll('saving');
    if (supabase) {
      const { error } = await supabase.from('store_vlh_config').upsert(rows, {onConflict:'loc'});
      if (error) { console.warn('[VLH] saveAll:', error.message); setErr(error.message); }
    }
    setSavingAll('saved');
    setTimeout(() => setSavingAll(''), 2500);
  };

  const allLocs = activeStoreLocs();
  const okLocs  = allLocs.filter(l => getStoreOrg(l) === 'mcdok').sort((a,b) => sName(a).localeCompare(sName(b)));
  const flLocs  = allLocs.filter(l => getStoreOrg(l) !== 'mcdok').sort((a,b) => sName(a).localeCompare(sName(b)));

  const selS = {background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:4,color:'var(--text)',fontSize:'9px',padding:'2px 4px',width:'100%'};
  const thS  = {fontSize:'8px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.5px',color:'var(--text3)',padding:'6px 8px',background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap',textAlign:'left'};

  const storeRow = (loc, i) => {
    const cfg = getCfg(loc);
    const st  = status[loc];
    return h('tr', {key:loc, style:{background:i%2?'transparent':'var(--surf2)',borderBottom:'.5px solid var(--bdr)'}},
      h('td',{style:{padding:'5px 8px 5px 12px',whiteSpace:'nowrap'}},
        span({style:{fontWeight:600,color:'var(--gold)',fontSize:'9px'}}, sName(loc))),
      h('td',{style:{padding:'4px 8px',textAlign:'center'}},
        h('input',{type:'checkbox',checked:!!cfg.aot,onChange:e=>saveField(loc,'aot',e.target.checked),
          style:{cursor:'pointer',accentColor:'var(--gold)'}})),
      h('td',{style:{padding:'3px 6px'}},
        h('select',{value:cfg.dt_type,onChange:e=>saveField(loc,'dt_type',e.target.value),style:selS},
          VLH_DT_TYPES.map(o=>h('option',{key:o.value,value:o.value},o.label)))),
      h('td',{style:{padding:'3px 6px'}},
        h('select',{value:cfg.kitchen,onChange:e=>saveField(loc,'kitchen',e.target.value),style:selS},
          VLH_KITCHEN.map(o=>h('option',{key:o.value,value:o.value},o.label)))),
      h('td',{style:{padding:'3px 6px'}},
        h('select',{value:cfg.coffee||'none',onChange:e=>saveField(loc,'coffee',e.target.value),style:selS},
          VLH_COFFEE.map(o=>h('option',{key:o.value,value:o.value},o.label)))),
      h('td',{style:{padding:'3px 6px'}},
        h('select',{value:cfg.in_store,onChange:e=>saveField(loc,'in_store',e.target.value),style:selS},
          VLH_IN_STORE.map(o=>h('option',{key:o.value,value:o.value},o.label)))),
      h('td',{style:{padding:'3px 6px'}},
        h('select',{value:cfg.vlh_guide,onChange:e=>saveField(loc,'vlh_guide',e.target.value),style:selS},
          VLH_GUIDE.map(o=>h('option',{key:o.value,value:o.value},o.label)))),
      h('td',{style:{padding:'4px 8px',textAlign:'center',fontSize:'10px',
        color:st==='saved'?'#10b981':st==='saving'?'#f59e0b':'transparent',minWidth:16}},
        st==='saved'?'✓':st==='saving'?'…':'.')
    );
  };

  const secRow = (label) => h('tr',{key:label},
    h('td',{colSpan:8,style:{padding:'5px 12px',fontSize:'8px',fontWeight:700,textTransform:'uppercase',
      letterSpacing:'.5px',color:'var(--text3)',background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)'}},label)
  );

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:450,display:'flex',flexDirection:'column',paddingTop:16}},
    div({style:{flex:'0 0 16px',cursor:'pointer'},onClick:onClose}),
    div({style:{flex:1,background:'var(--surf)',maxWidth:1000,margin:'0 auto',width:'calc(100% - 32px)',
      borderRadius:'var(--rl) var(--rl) 0 0',display:'flex',flexDirection:'column',overflow:'hidden',
      boxShadow:'0 -8px 40px rgba(0,0,0,.4)'}},
      // Header
      div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,background:'var(--surf2)',display:'flex',alignItems:'center',gap:10}},
        div({style:{flex:1}},
          div({style:{fontSize:'14px',fontWeight:800,color:'var(--text)'}},'Store VLH Configuration'),
          div({style:{fontSize:'8px',color:'var(--text3)',marginTop:2}},
            'Physical configuration per store — used to select the correct VLH guide page for labor-efficiency calculations. Changes auto-save.')),
        h('button',{onClick:saveAll,disabled:savingAll==='saving',
          title:'Persist every store\'s current settings at once (incl. the self-serve defaults) — needed for the beverage-tower food-cost exemption to apply.',
          style:{background:savingAll==='saved'?'rgba(16,185,129,.15)':'var(--surf3)',color:savingAll==='saved'?'#10b981':'var(--gold)',border:`1px solid ${savingAll==='saved'?'#10b981':'var(--bdr2)'}`,borderRadius:6,padding:'5px 11px',fontSize:'11px',fontWeight:700,cursor:savingAll==='saving'?'wait':'pointer',whiteSpace:'nowrap'}},
          savingAll==='saving'?'Saving…':savingAll==='saved'?'✓ All saved':'Save all'),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),
      // Legend row
      div({style:{padding:'5px 16px',fontSize:'8.5px',color:'var(--text3)',background:'rgba(245,188,0,.04)',borderBottom:'.5px solid var(--bdr)',lineHeight:1.8}},
        span({style:{fontWeight:700,color:'var(--gold)'}},'AOT '),'= Automated Order Taking (kiosks present)  ·  ',
        span({style:{fontWeight:700,color:'var(--gold)'}},'Coffee '),'= BDAP and/or McCafé station  ·  ',
        span({style:{fontWeight:700,color:'var(--gold)'}},'Beverage '),'= Self Serve (customers) or Crew Pour (crew pours drinks)  ·  ',
        span({style:{fontWeight:700,color:'var(--gold)'}},'VLH Guide '),'= HPG allows more GCs per labor hour vs Standard'
      ),
      // Table
      div({style:{flex:1,overflowY:'auto'}},
        !loaded ? div({style:{padding:24,color:'var(--text3)',fontSize:'10px'}},'Loading store configurations…') :
        [
        err ? div({key:'err',style:{padding:'8px 16px',color:'#f59e0b',fontSize:'10px',background:'rgba(245,158,11,.08)',borderBottom:'.5px solid var(--bdr)'}},'⚠ '+err) : null,
        h('table',{key:'tbl',style:{width:'100%',borderCollapse:'collapse',fontSize:'9px'}},
          h('thead',null,h('tr',null,
            h('th',{style:{...thS,paddingLeft:12}},'Store'),
            h('th',{style:{...thS,textAlign:'center'}},'AOT'),
            h('th',{style:thS},'Drive Thru'),
            h('th',{style:thS},'Kitchen'),
            h('th',{style:thS},'Coffee'),
            h('th',{style:thS},'Beverage'),
            h('th',{style:thS},'VLH Guide'),
            h('th',{style:{...thS,width:24}})
          )),
          h('tbody',null,
            secRow('Oklahoma — MCDOK'),
            ...okLocs.map((loc,i)=>storeRow(loc,i)),
            secRow('Florida — Emerald Arches'),
            ...flLocs.map((loc,i)=>storeRow(loc,okLocs.length+i))
          )
        )
        ]
      )
    )
  );
}

// ════════════════════════════════════════════════════════════════════════════════
// DISTRICT PRIORITY BRIEF  (v4.198)
// ════════════════════════════════════════════════════════════════════════════════
// Above-store intelligence panel for operators, supervisors, and field
// consultants. Synthesizes every store's pre-computed signal set (findings,
// opsScore, ctrlScore, pSales/pLY, p.t2w) into a single prioritized view
// answering: "Where do I need to focus this week?"
//
// Tiers:
//   🔴 Action Required — stores with ≥1 critical finding from buildBrief
//   🟡 Watch Closely   — stores with watch flags but no critical finding
//   🟢 Running Well    — stores with only positive/ok findings
//
// Within each tier, sorted by severity (finding count) then by dollar impact.
// Filter by Org (All / OK / FL) or by Supervisor patch.
// Each store card links to the full store dashboard via onSelectStore callback.
// ─────────────────────────────────────────────────────────────────────────────
// orgFilter stays a plain string ('all'|'ok'|'fl'|<supervisor name>|'store:<loc>') — that's the
// existing persisted/state shape here — so LocationSelector's {level,id} value is only a UI-layer
// translation at the boundary (dispatch #144, panel-contract.md section 3; pattern from
// report-subscriptions.js's scopeToSelectorValue/selectorValueToScope).
const orgFilterToSelectorValue = (f) => {
  if (f==='all') return {level:'all', id:null};
  if (f==='ok') return {level:'state', id:'OK'};
  if (f==='fl') return {level:'state', id:'FL'};
  if (String(f).startsWith('store:')) return {level:'store', id:f.slice(6)};
  return {level:'patch', id:f};
};
const selectorValueToOrgFilter = (v) => {
  if (!v || v.level==='all') return 'all';
  if (v.level==='state') return v.id==='OK' ? 'ok' : v.id==='FL' ? 'fl' : 'all';
  if (v.level==='patch') return v.id;
  if (v.level==='store') return v.id ? 'store:'+v.id : 'all';
  return 'all';
};
// Rule -> issue-bucket map for District Pulse's "This Week's Focus" (Decisions Panel Inventory
// salvage #7, decisions-panel-inventory-2026-08-10.md). Was `f.m.includes(...)` substring
// matching on finding prose -- exactly the fragile pattern that doc warned against: "Rebuild
// against the structured item.category field, NOT the current substring-matching on finding
// prose." Measured a real bug from it (2026-09-06): `f.m.includes('OEPE')` also matched
// `oepeOk` ("STRENGTH — OEPE...", a POSITIVE finding with t:'ok'), plus `oepeRecord` (a record-
// achievement callout) and `oepeTrend` (a leading trend warning, not "currently slow") --
// inflating the oepe bucket with non-issues. Rebuilt against `f.rule`, which is finer-grained
// than `f.category` (category pools cashOS/tRedAfter/deposit/posOver/discounts all under
// 'Controls', too coarse to separate this feature's 7 buckets) — `f.rule` is exactly the ID
// `FINDING_RULES` (engine/finding-rules.js) keys off, the same taxonomy `attachFindingMeta`
// already stamps on every finding via `engine/pipeline.js:537`, not a new one invented here.
export const ISSUE_RULE_MAP = {
  cashOS: 'cash',
  tRedAfter: 'tred', compound: 'tred', // both are T-Red-driven integrity signals
  deposit: 'deposit',
  overtime: 'overtime',
  labor: 'labor',
  oepe: 'oepe', // deliberately NOT oepeOk/oepeRecord/oepeTrend — see header comment above
  floorCrit: 'scheduling', floorWatch: 'scheduling',
};

function DistrictPriorityBrief({stores, ds, settings, userEvents, onSelectStore, onClose, effectiveRole}) {
  const {useState:uSt, useMemo:uM} = React;
  const [orgFilter, setOrgFilter] = uSt('all');
  const [expanded,  setExpanded]  = uSt({});
  const [narrative, setNarrative] = uSt('');
  const [narrativeLoading, setNarrativeLoading] = uSt(false);
  const [showNarrative, setShowNarrative] = uSt(false);
  const toggleExp = (loc) => setExpanded(p=>({...p,[loc]:!p[loc]}));

  // Task #132 Phase 1, recommendation #2 (owner request 2026-11-08, "small focused vs big
  // picture"): every role that can open this panel (area_supervisor/om/do/vp/owner/admin, all
  // pass analytics.district) sees the identical flat per-store list today. altitudeForRole's
  // REAL mapping groups do with area_supervisor/om at 'patch' (not with vp/owner/admin at
  // 'district' -- a draft of this recommendation assumed otherwise before dispatch-sage-role-
  // voice-2026-11-11 corrected the mapping), so 'patch'-altitude roles (AS/OM/DO -- already the
  // most hands-on of the bunch) default to today's unchanged per-store tiered list; 'district'-
  // altitude roles (VP/Owner/Admin -- multi-district) default to the same stores pre-rolled by
  // supervisor patch as the headline, one click from the full per-store table. Toggle stays
  // reachable either way -- this reorders which view renders first, it never removes one.
  const altitude = altitudeForRole(effectiveRole);
  const [viewMode, setViewMode] = uSt(altitude === 'district' ? 'patch' : 'store');

  // ── Tier classification ────────────────────────────────────────────────────
  const tiered = uM(()=>{
    const _t0=performance.now();
    const valid = (stores||[]).filter(s=>/^\d+$/.test(s.loc)&&s.findings);
    const filtFn = orgFilter==='all' ? ()=>true
      : orgFilter==='ok' ? s=>(INV_ORG_COORDS[s.loc]||{}).state==='OK'
      : orgFilter==='fl' ? s=>(INV_ORG_COORDS[s.loc]||{}).state==='FL'
      : orgFilter.startsWith('store:') ? s=>s.loc===orgFilter.slice(6)
      : s=>(supervisorOf(s.loc,s.sup)||'')===orgFilter; // supervisor filter (dispatch #139 — live-first)

    const out = valid.filter(filtFn).map(s=>{
      const crits = s.findings.filter(f=>f.t==='crit');
      const watches= s.findings.filter(f=>f.t==='watch');
      const oks    = s.findings.filter(f=>f.t==='ok');
      const vsLY   = s.pLY>0?(s.pSales-s.pLY)/s.pLY:null;

      // ── Why Engine: calibration gap detection (zero recomputation) ─────────
      // Reads the MAPE stored in the model assignment (already computed and
      // written by the backtest engine or the AE validation run). If MAPE > 12%
      // AND there are no operational crits/watches from buildBrief, the store is
      // in the "green" tier operationally but has a forecast accuracy problem —
      // surfaced as a distinct amber watch flag so it's not silently hidden.
      const masgn  = getModelAssignment(s.loc, 'weekly', settings);
      const storedMape = masgn&&masgn.mape!=null ? masgn.mape : null;
      const calGap = storedMape!=null && storedMape>12 && crits.length===0 && watches.length===0;
      const calGapWatch = calGap
        ? {t:'watch', m:'FORECAST ACCURACY — weekly MAPE '+storedMape.toFixed(2)+'% (threshold 12%). '
            +'Why Engine scan recommended: high MAPE with no operational flags usually means missing event tags or model calibration drift, not a performance issue.'}
        : null;

      const effectiveWatches = calGapWatch ? [calGapWatch, ...watches] : watches;
      const tier = crits.length>0 ? 'red'
        : effectiveWatches.length>0 ? 'amber'
        : 'green';
      return{...s, crits, watches:effectiveWatches, oks, vsLY, tier, calGap, storedMape};
    });
    return out;
  },[stores,orgFilter]);

  const red   = uM(()=>tiered.filter(s=>s.tier==='red')
    .sort((a,b)=>b.crits.length-a.crits.length||b.watches.length-a.watches.length),[tiered]);
  const amber = uM(()=>tiered.filter(s=>s.tier==='amber')
    .sort((a,b)=>b.watches.length-a.watches.length),[tiered]);
  const green = uM(()=>tiered.filter(s=>s.tier==='green')
    .sort((a,b)=>(b.opsScore+b.ctrlScore)-(a.opsScore+a.ctrlScore)),[tiered]);

  // ── District pulse ─────────────────────────────────────────────────────────
  const pulse = uM(()=>{
    if(!tiered.length) return null;
    const _t0=performance.now();
    const totS = tiered.reduce((a,s)=>a+(s.pSales||0),0);
    const totLY= tiered.reduce((a,s)=>a+(s.pLY||0),0);
    const vsLY = totLY>0?(totS-totLY)/totLY:null;
    // District-wide focus: which issue type appears most?
    const issueCounts={cash:0,labor:0,oepe:0,tred:0,deposit:0,overtime:0,scheduling:0};
    tiered.forEach(s=>{
      s.findings.forEach(f=>{
        const bucket = ISSUE_RULE_MAP[f.rule];
        if(bucket) issueCounts[bucket]++;
      });
    });
    const topIssue = Object.entries(issueCounts).sort((a,b)=>b[1]-a[1])[0];
    const focusMap = {
      cash:'🚨 Cash / Deposit integrity — coordinate multi-store controls review',
      tred:'🚨 POS void patterns elevated — district-wide T-Red After audit warranted',
      deposit:'🚨 Deposit shortfalls — cross-reference deposit slips vs POS daily reports',
      overtime:'⚠️ OT discipline — align schedule builds across the portfolio before next week locks',
      labor:'⚠️ Labor % trending over target — schedule review at most-impacted stores',
      oepe:'⚠️ Drive-thru speed — window staffing and pull-time execution district-wide',
      scheduling:'⚠️ Floor management compliance — correct schedule-building process before addressing labor%',
    };
    const focus = topIssue&&topIssue[1]>0 ? focusMap[topIssue[0]] : '✅ District is largely on target — reinforce what\'s working';
    return{totS,vsLY,focus,redN:red.length,amberN:amber.length,greenN:green.length,n:tiered.length};
  },[tiered,red,amber,green]);

  // ── Supervisor-patch rollup (task #132 rec #2) ─────────────────────────────
  // Groups the SAME tiered stores by supervisorOf — zero new data, reuses the live-first lookup
  // every other patch filter/grouping in this app already resolves through (CLAUDE.md Dev Rules:
  // "check whether a helper exists before writing one"). Only meaningful as a headline when
  // there's more than one patch in view; when orgFilter has already narrowed to one patch/store
  // the flat per-store sections below are shown regardless of viewMode (nothing left to roll up).
  const byPatch = uM(()=>{
    const groups = {};
    tiered.forEach(s=>{
      const patch = supervisorOf(s.loc, s.sup) || 'Unassigned';
      if(!groups[patch]) groups[patch] = {patch, stores:[], red:0, amber:0, green:0, sales:0, ly:0};
      const g = groups[patch];
      g.stores.push(s); g[s.tier]++; g.sales += s.pSales||0; g.ly += s.pLY||0;
    });
    return Object.values(groups)
      .map(g=>({...g, vsLY: g.ly>0 ? (g.sales-g.ly)/g.ly : null}))
      .sort((a,b)=>b.red-a.red || b.amber-a.amber || a.patch.localeCompare(b.patch));
  },[tiered]);
  const showPatchRollup = viewMode==='patch' && orgFilter==='all' && byPatch.length>1;
  const isPatchFilter = orgFilter!=='all' && orgFilter!=='ok' && orgFilter!=='fl' && !String(orgFilter).startsWith('store:');

  // ── Finding formatter ──────────────────────────────────────────────────────
  // Strip the "CRITICAL — " / "WATCH — " / "STRENGTH — " / "INTEGRITY ALERT — " prefix
  // to keep card text tighter; the pill already conveys severity.
  const fmtFinding = (msg, maxLen=160) => {
    const clean = msg
      .replace(/^CRITICAL\s*—\s*/,'')
      .replace(/^WATCH\s*—\s*/,'')
      .replace(/^STRENGTH\s*—\s*/,'')
      .replace(/^INTEGRITY ALERT\s*—\s*/,'')
      .replace(/^OPPORTUNITY\s*—\s*/,'')
      .replace(/^RECORD\s*—\s*/,'')
      .replace(/^AI FORECAST:\s*/,'');
    return clean.length>maxLen ? clean.slice(0,maxLen)+'…' : clean;
  };

  // ── Store card component (tile grid layout) ───────────────────────────────────────────
  const StoreCard = ({s, tierCol, tierIcon}) => {
    const isExp = !!expanded[s.loc];
    const displayCrits   = isExp ? s.crits   : s.crits.slice(0,1);
    const displayWatches = isExp ? s.watches  : s.watches.slice(0,1);
    const hasMore = s.crits.length+s.watches.length > displayCrits.length+displayWatches.length;

    // FL/OK org detection for top accent bar + state chip
    const isFl = (INV_ORG_COORDS[s.loc]||{}).state === 'FL';
    const orgAccent = isFl ? '#1D4ED8' : '#f5bc00';
    const orgLabel  = isFl ? 'FL' : 'OK';

    // Ops score color
    const scoreCol = s.opsScore>=80?'#10b981':s.opsScore>=65?'#f59e0b':'#ef4444';

    // Metric values from the 6-week performance snapshot
    const oepe  = s.p?.oepe;
    const tpph  = s.p?.tpph;
    const labor = s.p?.laborPct;
    const t2w   = s.p?.t2w;

    const oepeStatus  = oepe  && s.t?.tOepe  ? (oepe>s.t.tOepe+8    ?'over':oepe>s.t.tOepe          ?'warn':'ok') : null;
    const tpphStatus  = tpph  && s.t?.tTpph  ? (tpph<s.t.tTpph-0.2  ?'over':tpph<s.t.tTpph          ?'warn':'ok') : null;
    const sLaborTgt = resolveLaborTarget(s.t); // #164
    const laborStatus = labor && sLaborTgt  ? (labor>sLaborTgt+0.02?'over':labor>sLaborTgt        ?'warn':'ok') : null;

    const metCol = st => st==='over'?'#ef4444':st==='warn'?'#f59e0b':st==='ok'?'#10b981':'var(--text)';
    const metLbl = (st, lowerBetter) => !st ? null
      : st==='ok' ? '✓ ok'
      : st==='warn' ? '~ near'
      : (lowerBetter ? '▲ over' : '▼ low');

    const salesVal = s.pSales>0
      ? fmtCompact$(s.pSales) : '—';
    const salesTrendCol = t2w!=null?(t2w>=.02?'#10b981':t2w<=-.02?'#ef4444':'var(--text3)'):'var(--text3)';
    const salesTrendLbl = t2w!=null
      ? (t2w>=.02?'▲':t2w<=-.02?'▼':'—')+' '+(t2w>=0?'+':'')+((t2w*100).toFixed(2))+'%'
      : null;

    const tileBdr = tierCol==='#ef4444'?'rgba(239,68,68,.3)':tierCol==='#f59e0b'?'rgba(245,158,11,.25)':'rgba(16,185,129,.2)';

    return div({style:{
      borderRadius:'var(--r)',border:'.5px solid '+tileBdr,
      background:'var(--surf2)',overflow:'hidden',
      display:'flex',flexDirection:'column'}},

      // 4px top accent bar: blue=FL / gold=OK
      div({style:{height:4,background:orgAccent,flexShrink:0}}),

      div({style:{padding:'8px 10px',display:'flex',flexDirection:'column',gap:6,flex:1}},

        // ── Header ────────────────────────────────────────────────────
        div({style:{display:'flex',alignItems:'flex-start',gap:5}},
          div({style:{flex:1,minWidth:0}},
            div({style:{fontSize:'10px',fontWeight:800,color:'var(--amber)',
              whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',lineHeight:'15px'}},
              tierIcon+' '+(STORE_NAMES[s.loc]||s.loc)),
            div({style:{display:'flex',gap:5,flexWrap:'wrap',fontSize:'7.5px',color:'var(--text3)',marginTop:2}},
              s.gm&&span(null,'GM: ',span({style:{color:'var(--text2)'}},(s.gm).split(' ')[0])),
              s.sup&&span(null,'Sup: ',span({style:{color:'var(--text2)'}},s.sup.split(' ').slice(-1)[0])),
              span({style:{color:scoreCol,fontWeight:700}},'Score '+(s.opsScore!=null?s.opsScore:'—')+'/100')
            )
          ),
          div({style:{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:3,flexShrink:0}},
            span({style:{fontSize:'6.5px',fontWeight:700,padding:'1px 5px',borderRadius:99,
              background:isFl?'rgba(29,78,216,.18)':'rgba(245,188,0,.12)',
              color:orgAccent,border:'.5px solid '+orgAccent+'55'}},orgLabel),
            onSelectStore&&btn({
              style:{fontSize:'7px',padding:'2px 7px',background:'rgba(245,158,11,.1)',
                border:'.5px solid rgba(245,158,11,.25)',borderRadius:'var(--r)',
                color:'var(--amber)',cursor:'pointer'},
              onClick:()=>{onSelectStore(s.loc);onClose&&onClose();}
            },'Open →')
          )
        ),

        // ── 4-metric row ─────────────────────────────────────────────────
        div({style:{display:'flex',gap:3}},
          // 4W Sales
          div({style:{flex:1,minWidth:0,padding:'4px 3px',borderRadius:3,
            background:'var(--surf2)',textAlign:'center'}},
            div({style:{fontSize:'6.5px',color:'var(--text3)',textTransform:'uppercase',
              letterSpacing:'.3px',marginBottom:2}},'4W Sales'),
            div({style:{fontSize:'10px',fontWeight:800,color:'var(--text)',lineHeight:1.1}},salesVal),
            salesTrendLbl&&div({style:{fontSize:'6.5px',marginTop:1,color:salesTrendCol}},salesTrendLbl)
          ),
          // Labor %
          div({style:{flex:1,minWidth:0,padding:'4px 3px',borderRadius:3,
            background:'var(--surf2)',textAlign:'center'}},
            div({style:{fontSize:'6.5px',color:'var(--text3)',textTransform:'uppercase',
              letterSpacing:'.3px',marginBottom:2}},'Labor'),
            div({style:{fontSize:'10px',fontWeight:800,lineHeight:1.1,color:metCol(laborStatus)}},
              labor!=null?((labor*100).toFixed(2)+'%'):'—'),
            metLbl(laborStatus,true)&&div({style:{fontSize:'6.5px',marginTop:1,color:metCol(laborStatus)}},
              metLbl(laborStatus,true))
          ),
          // OEPE
          div({style:{flex:1,minWidth:0,padding:'4px 3px',borderRadius:3,
            background:'var(--surf2)',textAlign:'center'}},
            div({style:{fontSize:'6.5px',color:'var(--text3)',textTransform:'uppercase',
              letterSpacing:'.3px',marginBottom:2}},'OEPE'),
            div({style:{fontSize:'10px',fontWeight:800,lineHeight:1.1,color:metCol(oepeStatus)}},
              oepe!=null?Math.round(oepe)+'s':'—'),
            metLbl(oepeStatus,true)&&div({style:{fontSize:'6.5px',marginTop:1,color:metCol(oepeStatus)}},
              metLbl(oepeStatus,true))
          ),
          // TPPH
          div({style:{flex:1,minWidth:0,padding:'4px 3px',borderRadius:3,
            background:'var(--surf2)',textAlign:'center'}},
            div({style:{fontSize:'6.5px',color:'var(--text3)',textTransform:'uppercase',
              letterSpacing:'.3px',marginBottom:2}},'TPPH'),
            div({style:{fontSize:'10px',fontWeight:800,lineHeight:1.1,color:metCol(tpphStatus)}},
              tpph!=null?tpph.toFixed(1):'—'),
            metLbl(tpphStatus,false)&&div({style:{fontSize:'6.5px',marginTop:1,color:metCol(tpphStatus)}},
              metLbl(tpphStatus,false))
          )
        ),

        // ── Findings (red/amber only; green stores have none) ─────────────────
        (displayCrits.length>0||displayWatches.length>0)&&div({style:{display:'flex',flexDirection:'column',gap:3}},
          ...displayCrits.map((f,i)=>div({key:'c'+i,style:{
            fontSize:'8px',lineHeight:1.4,color:'var(--text)',
            padding:'4px 7px',background:'rgba(239,68,68,.07)',
            border:'.5px solid rgba(239,68,68,.2)',borderRadius:3}},
            span({style:{fontSize:'6.5px',fontWeight:700,color:'#ef4444',textTransform:'uppercase',
              letterSpacing:'.3px',display:'block',marginBottom:1}},'Critical'),
            fmtFinding(f.m,isExp?400:110)
          )),
          ...displayWatches.map((f,i)=>div({key:'w'+i,style:{
            fontSize:'8px',lineHeight:1.4,color:'var(--text2)',
            padding:'3px 7px',background:'rgba(245,158,11,.05)',
            border:'.5px solid rgba(245,158,11,.15)',borderRadius:3}},
            fmtFinding(f.m,isExp?400:110)
          )),
          (hasMore||isExp)&&btn({
            style:{alignSelf:'flex-start',marginTop:1,fontSize:'7.5px',padding:'2px 7px',
              background:'transparent',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
              color:'var(--text3)',cursor:'pointer'},
            onClick:()=>toggleExp(s.loc)},
            isExp ? '▲ Less'
                  : '▼ +'+(s.crits.length+s.watches.length-displayCrits.length-displayWatches.length)+' more')
        )
      )
    );
  };

  // ── Patch card component (district-altitude headline, task #132 rec #2) ──────────────────
  const PatchCard = ({g}) => {
    const tierCol = g.red>0?'#ef4444':g.amber>0?'#f59e0b':'#10b981';
    const tierIcon = g.red>0?'🚨':g.amber>0?'⚠️':'✅';
    return div({
      style:{borderRadius:'var(--r)',border:'.5px solid '+withAlpha(tierCol,'4d'),background:'var(--surf2)',
        padding:'10px 12px',cursor:'pointer',display:'flex',flexDirection:'column',gap:7},
      onClick:()=>setOrgFilter(g.patch)
    },
      div({style:{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:6}},
        div(null,
          div({style:{fontSize:'12px',fontWeight:800,color:'var(--text)'}},tierIcon+' '+g.patch),
          div({style:{fontSize:'8.5px',color:'var(--text3)',marginTop:2}},
            g.stores.length+' store'+(g.stores.length>1?'s':''))
        ),
        span({style:{fontSize:'8px',color:'var(--text3)',flexShrink:0}},'View →')
      ),
      div({style:{display:'flex',gap:10,fontSize:'10px',fontWeight:700}},
        g.red>0&&span({style:{color:'#ef4444'}},g.red+' action'),
        g.amber>0&&span({style:{color:'#f59e0b'}},g.amber+' watch'),
        g.green>0&&span({style:{color:'#10b981'}},g.green+' well')
      ),
      div({style:{fontSize:'9px',color:'var(--text3)'}},
        'Sales '+f$(g.sales),
        g.vsLY!=null&&span({style:{marginLeft:6,fontWeight:700,color:g.vsLY>=0?'#10b981':'var(--crit)'}},
          (g.vsLY>=0?'+':'')+((g.vsLY*100).toFixed(2))+'% vs LY')
      )
    );
  };

  // Panel-not-popup conversion (2026-12-13, Panel Readiness triage Batch 1) -- this used to be
  // a fully hand-rolled position:'fixed'/inset:0/rgba(0,0,0 backdrop + its own card chrome +
  // '✕' close button (the exact anti-pattern ratchet-modal-backdrop-bypass.test.js tracks, and
  // the App.js call site rendered it with no ModalShell wrapper at all -- this component owned
  // its whole shell). Now RoutePanelShell, same "shell inside the component" pattern as
  // pricing-engine.js/fob-analysis.js; routePanel==='priority-brief' replaces showPriorityBrief.
  if(!stores||!stores.length||!stores.some(s=>s.findings))
    return h(RoutePanelShell,{icon:'🎯',title:'District Priority Brief',onBack:onClose},
      div({style:{textAlign:'center',color:'var(--text3)',padding:40}},
        div({style:{fontSize:40,marginBottom:12}},'🎯'),
        div({style:{fontSize:'14px',fontWeight:700,color:'var(--text)',marginBottom:8}},'No Data Loaded'),
        div({style:{fontSize:'11px',lineHeight:1.6,marginBottom:16}},'Load an Operations Report or Labor Analysis to generate the Priority Brief.')));

  return h(RoutePanelShell,{
    icon:'🎯',
    title:'District Priority Brief',
    subtitle:h('span',null,(settings.districtName||'District')+' · '+new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})+
      (ds&&ds.loaded?' · '+((stores||[]).filter(s=>s.findings).length)+' stores with data':' · Load data to generate'),h(InfoIcon,{articleKey:'priority_brief'})),
    onBack:onClose,
    bodyStyle:{padding:0,display:'flex',flexDirection:'column',overflow:'hidden'},
    headerExtra: div({style:{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}},
      div({style:{display:'flex',gap:3,flexWrap:'wrap',alignItems:'center'}},
        byPatch.length>1&&div({style:{display:'flex',borderRadius:'var(--r)',border:'.5px solid var(--bdr)',overflow:'hidden'}},
          btn({style:{fontSize:'8.5px',padding:'3px 8px',border:'none',cursor:'pointer',
              background:viewMode==='patch'?'rgba(245,158,11,.15)':'transparent',
              color:viewMode==='patch'?'var(--amber)':'var(--text3)',fontWeight:viewMode==='patch'?700:400},
            onClick:()=>setViewMode('patch')},'📍 By Patch'),
          btn({style:{fontSize:'8.5px',padding:'3px 8px',border:'none',cursor:'pointer',
              background:viewMode==='store'?'rgba(245,158,11,.15)':'transparent',
              color:viewMode==='store'?'var(--amber)':'var(--text3)',fontWeight:viewMode==='store'?700:400},
            onClick:()=>setViewMode('store')},'🏪 By Store')
        ),
        h(LocationSelector,{
          stores, invOrgCoords:INV_ORG_COORDS, storeNames:STORE_NAMES, mode:'progressive',
          value:orgFilterToSelectorValue(orgFilter),
          onChange:v=>setOrgFilter(selectorValueToOrgFilter(v)),
        })
      ),
      btn({className:'btn btn-sm',style:{fontSize:'9px',background:'rgba(96,165,250,.1)',border:'.5px solid rgba(96,165,250,.3)',color:'#60a5fa'},
        onClick:async()=>{
          if(narrativeLoading) return;
          setNarrativeLoading(true); setShowNarrative(true); setNarrative('');
          const valid=(stores||[]).filter(s=>s.findings&&/^\d+$/.test(s.loc));
          const redStores=valid.filter(s=>s.findings.some(f=>f.t==='crit'));
          const amberStores=valid.filter(s=>!s.findings.some(f=>f.t==='crit')&&s.findings.some(f=>f.t==='watch'));
          const greenStores=valid.filter(s=>!s.findings.some(f=>f.t==='crit')&&!s.findings.some(f=>f.t==='watch'));
          const avgSales=valid.length?valid.reduce((a,s)=>a+s.pSales,0)/valid.length:0;
          const topCrits=redStores.flatMap(s=>s.findings.filter(f=>f.t==='crit').slice(0,2).map(f=>`${s.name}: ${f.m.slice(0,120)}`)).slice(0,6);
          const topWatches=amberStores.flatMap(s=>s.findings.filter(f=>f.t==='watch').slice(0,1).map(f=>`${s.name}: ${f.m.slice(0,100)}`)).slice(0,6);
          const strengths=greenStores.slice(0,3).map(s=>s.name+' ('+Math.round(s.opsScore*0.6+s.ctrlScore*0.4)+'/100)');
          const prompt='You are a McDonald\'s District Manager writing a professional weekly district performance narrative. Write a concise 3-paragraph executive summary of this week\'s performance:\n\n'+
            'DISTRICT: '+(settings.districtName||'District')+' · '+valid.length+' stores · Week of '+new Date().toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})+'\n'+
            'PERFORMANCE: '+redStores.length+' stores need action, '+amberStores.length+' watching, '+greenStores.length+' running well\n'+
            'AVG 4-WEEK SALES: $'+Math.round(avgSales).toLocaleString()+'\n\n'+
            (topCrits.length?'CRITICAL FLAGS:\n'+topCrits.join('\n')+'\n\n':'')+
            (topWatches.length?'WATCH FLAGS:\n'+topWatches.join('\n')+'\n\n':'')+
            (strengths.length?'BRIGHT SPOTS: '+strengths.join(', ')+'\n\n':'')+
            'Write 3 paragraphs: (1) Overall performance summary with key headline numbers, (2) Priority actions needed this week with specific stores and issues, (3) Positive recognition and forward-looking focus. Use direct, professional McDonald\'s operations language. No bullet points — flowing prose only. Maximum 250 words.';
          try{
            const text=await callSageOnce([{role:'user', content:prompt}]);
            setNarrative(text||'Unable to generate narrative.');
          }catch(e){setNarrative('Error: '+e.message);}
          setNarrativeLoading(false);
        }
      },'✍ Weekly Narrative'),
    ),
  },
      // Weekly Narrative drawer
      showNarrative&&div({style:{borderBottom:'.5px solid var(--bdr)',padding:'12px 18px',background:'rgba(96,165,250,.04)',flexShrink:0,maxHeight:180,overflowY:'auto'}},
        div({style:{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}},
          div({style:{fontSize:'10px',fontWeight:700,color:'#60a5fa'}},'📝 Weekly Narrative — Week of '+new Date().toLocaleDateString('en-US',{month:'long',day:'numeric'})),
          div({style:{display:'flex',gap:6}},
            !narrativeLoading&&narrative&&btn({className:'sbtn',style:{fontSize:'8px'},
              onClick:()=>navigator.clipboard?.writeText(narrative+'\n\n— Assembled from this week’s real district findings; AI wrote the narrative and can make mistakes — verify for accuracy before sharing.')},'Copy'),
            btn({className:'sbtn',style:{fontSize:'8px',color:'var(--text3)'},
              onClick:()=>setShowNarrative(false)},'Hide')
          )
        ),
        narrativeLoading?div({style:{fontSize:'11px',color:'var(--text3)',fontStyle:'italic'}},'Generating narrative…'):
        React.createElement(React.Fragment,null,
          div({style:{fontSize:'11px',lineHeight:1.65,color:'var(--text2)',whiteSpace:'pre-wrap'}},narrative),
          narrative&&div({style:{fontSize:'9px',color:'var(--text3)',marginTop:8,lineHeight:1.5}},
            'Assembled from this week’s real district findings, with AI writing the narrative — AI can make mistakes, so verify for accuracy before sharing.')
        )
      ),

      // ── Pulse bar ───────────────────────────────────────────────────────────
      pulse&&div({style:{padding:'8px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf)',display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}},
        // Tier counters
        div({style:{display:'flex',gap:6}},
          div({style:{display:'flex',alignItems:'center',gap:4,fontSize:'10px',fontWeight:700,color:'#ef4444'}},
            span({style:{width:10,height:10,borderRadius:'50%',background:'#ef4444',display:'inline-block'}}),
            pulse.redN,' action required'),
          div({style:{display:'flex',alignItems:'center',gap:4,fontSize:'10px',fontWeight:600,color:'#f59e0b'}},
            span({style:{width:10,height:10,borderRadius:'50%',background:'#f59e0b',display:'inline-block'}}),
            pulse.amberN,' watching'),
          div({style:{display:'flex',alignItems:'center',gap:4,fontSize:'10px',color:'#10b981'}},
            span({style:{width:10,height:10,borderRadius:'50%',background:'#10b981',display:'inline-block'}}),
            pulse.greenN,' running well')
        ),
        pulse.vsLY!=null&&div({style:{fontSize:'9px',color:'var(--text3)',borderLeft:'.5px solid var(--bdr)',paddingLeft:12}},
          '4-Week vs LY: ',span({style:{color:pulse.vsLY>=0?'#10b981':'var(--crit)',fontWeight:700}},
            (pulse.vsLY>=0?'+':'')+((pulse.vsLY*100).toFixed(2))+'%'),
          '  ·  Sales: ',span({style:{color:'var(--text)',fontWeight:600}},f$(pulse.totS))
        ),
        // Focus recommendation
        div({style:{marginLeft:'auto',fontSize:'9px',color:'var(--text2)',maxWidth:320,lineHeight:1.4,
          background:'rgba(245,158,11,.05)',border:'.5px solid rgba(245,158,11,.2)',
          borderRadius:'var(--r)',padding:'4px 10px'}},
          span({style:{fontSize:'7.5px',fontWeight:700,color:'var(--amber)',textTransform:'uppercase',
            letterSpacing:'.3px',display:'block',marginBottom:2}},'This Week\'s Focus'),
          pulse.focus)
      ),

      // ── Scrollable content ───────────────────────────────────────────────────
      div({style:{flex:1,overflowY:'auto',padding:'0 16px 32px'}},

        showPatchRollup ? div(null,
          div({style:{display:'flex',alignItems:'center',gap:8,margin:'14px 0 8px'}},
            div({style:{fontSize:'10px',fontWeight:700,color:'var(--text2)',textTransform:'uppercase',letterSpacing:'.5px'}},'By Supervisor Patch'),
            span({style:{fontSize:'8.5px',color:'var(--text3)',fontWeight:400}},byPatch.length+' patches')
          ),
          div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))',gap:8,paddingBottom:4}},
            ...byPatch.map(g=>h(PatchCard,{key:g.patch,g}))
          )
        ) : div(null,

          viewMode==='patch'&&isPatchFilter&&btn({
            style:{fontSize:'8.5px',padding:'3px 8px',marginTop:14,marginBottom:4,background:'transparent',
              border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text3)',cursor:'pointer'},
            onClick:()=>setOrgFilter('all')},'← All Patches'),

          // ── Action Required ────────────────────────────────────────────────────
          red.length>0&&div(null,
            div({style:{display:'flex',alignItems:'center',gap:8,margin:'14px 0 8px',
              padding:'5px 0',borderBottom:'.5px solid rgba(239,68,68,.25)'}},
              span({style:{width:10,height:10,borderRadius:'50%',background:'#ef4444',display:'inline-block'}}),
              div({style:{fontSize:'10px',fontWeight:700,color:'#ef4444',textTransform:'uppercase',letterSpacing:'.5px'}},'Action Required'),
              span({style:{fontSize:'8.5px',color:'var(--text3)',fontWeight:400}},red.length+' store'+(red.length>1?'s':''))
            ),
            div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(210px,1fr))',gap:8,paddingBottom:4}},
              ...red.map(s=>h(StoreCard,{key:s.loc,s,tierCol:'#ef4444',tierIcon:'🚨'}))
            )
          ),

          // ── Watch Closely ─────────────────────────────────────────────────────
          amber.length>0&&div(null,
            div({style:{display:'flex',alignItems:'center',gap:8,margin:'14px 0 8px',
              padding:'5px 0',borderBottom:'.5px solid rgba(245,158,11,.25)'}},
              span({style:{width:10,height:10,borderRadius:'50%',background:'#f59e0b',display:'inline-block'}}),
              div({style:{fontSize:'10px',fontWeight:700,color:'#f59e0b',textTransform:'uppercase',letterSpacing:'.5px'}},'Watch Closely'),
              span({style:{fontSize:'8.5px',color:'var(--text3)',fontWeight:400}},amber.length+' store'+(amber.length>1?'s':''))
            ),
            div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(210px,1fr))',gap:8,paddingBottom:4}},
              ...amber.map(s=>h(StoreCard,{key:s.loc,s,tierCol:'#f59e0b',tierIcon:'⚠️'}))
            )
          ),

          // ── Running Well ──────────────────────────────────────────────────────
          green.length>0&&div(null,
            div({style:{display:'flex',alignItems:'center',gap:8,margin:'14px 0 8px',
              padding:'5px 0',borderBottom:'.5px solid rgba(16,185,129,.2)'}},
              span({style:{width:10,height:10,borderRadius:'50%',background:'#10b981',display:'inline-block'}}),
              div({style:{fontSize:'10px',fontWeight:700,color:'#10b981',textTransform:'uppercase',letterSpacing:'.5px'}},'Running Well'),
              span({style:{fontSize:'8.5px',color:'var(--text3)',fontWeight:400}},green.length+' store'+(green.length>1?'s':''))
            ),
            div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(210px,1fr))',gap:8,paddingBottom:4}},
              ...green.map(s=>h(StoreCard,{key:s.loc,s,tierCol:'#10b981',tierIcon:'✅'}))
            )
          )
        )
      )
  );
}
// ── end DistrictPriorityBrief ──────────────────────────────────────────────

// ════════════════════════════════════════════════════════════════════════════════
// WHY ENGINE PANEL  (v4.201 — Engine 2 UI)
// ════════════════════════════════════════════════════════════════════════════════
// Surfaces runWhyEngineScan / runWhyEngineDistrict. Single-store mode shows a
// composition summary, DOW miss pattern, and the worst individual misses each
// with their full qualitative diagnosis (reusing diagnoseMiss verbatim — this
// panel doesn't re-derive causation, it just runs the existing trusted logic
// systematically and aggregates it). District mode ranks all stores by MAPE
// and explained%, surfacing calibration candidates: stores where most misses
// have no event tag, no regional correlation, and no anomaly signal — i.e.
// the model itself may need attention, not just better event coverage.
// ─────────────────────────────────────────────────────────────────────────────
function WhyEnginePanel({stores, ds, settings, userEvents, onUpdate, onClose}) {
  const {useState:uSt, useRef:uR} = React;
  // View As Role scoping (owner-directed audit, 2026-11-11) -- district mode's scan already
  // correctly uses the `stores` prop (runWhyEngineDistrict(stores,...) below), but single-store
  // mode's own picker (LOCS, feeding selLoc) came from Object.keys(STORE_NAMES) -- every store
  // in the company, regardless of simulation. Scoped to the stores prop instead; a real,
  // unscoped login sees the identical full list.
  const LOCS = (stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc).sort((a,b)=>(STORE_NAMES[a]||a).localeCompare(STORE_NAMES[b]||b));

  const [mode, setMode] = uSt('single'); // 'single' | 'district'
  const [selLoc, setSelLoc] = uSt(LOCS[0]);
  const [weeksBack, setWeeksBack] = uSt(8);
  const [scanResult, setScanResult] = uSt(null);
  const [scanning, setScanning] = uSt(false);

  const [districtResults, setDistrictResults] = uSt(null);
  const [districtRunning, setDistrictRunning] = uSt(false);
  const [districtProg, setDistrictProg] = uSt(null);
  const cancelRef = uR(false);

  const [expandedMiss, setExpandedMiss] = uSt(null);
  const [showAddEvent, setShowAddEvent] = uSt(false);
  const [prefillLoc, setPrefillLoc] = uSt(null);

  const runSingle = (loc) => {
    setScanning(true);
    // Synchronous CPU-bound work — small enough not to need a worker, but
    // defer one tick so the "scanning" state actually paints first.
    setTimeout(()=>{
      const result = runWhyEngineScan(loc, ds, userEvents, settings, weeksBack);
      setScanResult(result);
      setScanning(false);
    },10);
  };

  const runDistrict = async () => {
    if(!window.confirm('Run the Why Engine across all '+LOCS.length+' stores ('+weeksBack+' weeks each)?\n\nThis is CPU-bound (no API calls) and typically takes 10-30 seconds.')) return;
    cancelRef.current=false;
    setDistrictRunning(true);
    setDistrictResults(null);
    const results = await runWhyEngineDistrict(stores, ds, userEvents, settings, weeksBack,
      (p)=>{ if(!cancelRef.current) setDistrictProg(p); });
    if(!cancelRef.current) setDistrictResults(results);
    setDistrictRunning(false);
    setDistrictProg(null);
  };
  const cancelDistrict = ()=>{ cancelRef.current=true; setDistrictRunning(false); setDistrictProg(null); };

  const jumpToStore = (loc) => {
    setSelLoc(loc);
    if(districtResults&&districtResults[loc]) setScanResult(districtResults[loc]);
    else runSingle(loc);
    setMode('single');
  };

  const DOW_NAMES=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const BUCKET_LABELS = {
    event:{label:'Tagged Event', icon:'📌', col:'#a5b4fc'},
    regional:{label:'Regional/District Pattern', icon:'🏪', col:'#f59e0b'},
    weather:{label:'Weather (Primary)', icon:'🌦', col:'#93c5fd'},
    isolated_anomaly:{label:'Isolated Store Anomaly', icon:'🔍', col:'#f97316'},
    contributing_factors:{label:'Minor Contributing Factors', icon:'⚙️', col:'#84cc16'},
    unexplained:{label:'Unexplained', icon:'❓', col:'#64748b'},
  };

  const fmt$ = v => (v>=0?'+':'-')+'$'+Math.round(Math.abs(v)).toLocaleString();
  const fmtPlain$ = v => '$'+Math.round(Math.abs(v)).toLocaleString();

  if(!ds||!ds.loaded) return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.85)',zIndex:464,display:'flex',alignItems:'center',justifyContent:'center'}},
    div({style:{textAlign:'center',color:'var(--text3)',padding:40}},
      div({style:{fontSize:40,marginBottom:12}},'🔬'),
      div({style:{fontSize:'14px',fontWeight:700,color:'var(--text)',marginBottom:8,display:'flex',alignItems:'center',justifyContent:'center',gap:6}},'No Data Loaded',h(InfoIcon,{articleKey:'why_engine_guide'})),
      div({style:{fontSize:'11px',marginBottom:16,lineHeight:1.6}},'Load a Labor Analysis or Operations Report to run the Why Engine.'),
      btn({className:'btn btn-sm',onClick:onClose},'✕')));

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:464,
    display:'flex',alignItems:'flex-start',justifyContent:'center',padding:20,paddingTop:24}},

    showAddEvent&&h(EventEntryModal,{stores,settings,
      onTagEvent:(loc,dk,note,evType,opts)=>{
        if(loc==='_refresh_'&&opts&&opts._refreshState){ onUpdate(opts._refreshState); }
      },
      onClose:()=>{setShowAddEvent(false);setPrefillLoc(null);}}),

    div({style:{background:'var(--surf)',border:'.5px solid var(--bdr2)',borderRadius:'var(--rl)',
      width:'100%',maxWidth:920,maxHeight:'92vh',display:'flex',flexDirection:'column',
      boxShadow:'0 20px 60px rgba(0,0,0,.5)',overflow:'hidden'}},

      // Header
      div({style:{padding:'12px 16px',borderBottom:'.5px solid var(--bdr)',background:'var(--surf2)',
        display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}},
        span({style:{fontSize:'18px'}},'🔬'),
        div({style:{flex:1}},
          div({style:{fontSize:'13px',fontWeight:800,color:'var(--text)',display:'flex',alignItems:'center',gap:6}},'Why Engine',h(InfoIcon,{articleKey:'why_engine_guide'})),
          div({style:{fontSize:'9px',color:'var(--text3)'}},'Systematic miss attribution — composition + diagnosis, run across every day instead of one click at a time')
        ),
        div({style:{display:'flex',gap:3}},
          ...[['single','📍 Single Store'],['district','🏙 District']].map(([id,l])=>
            btn({key:id,style:{fontSize:'9px',padding:'4px 10px',borderRadius:'var(--r)',
              background:mode===id?'var(--adim)':'transparent',
              color:mode===id?'var(--amber)':'var(--text3)',
              border:'.5px solid '+(mode===id?'rgba(245,158,11,.4)':'var(--bdr)'),cursor:'pointer'},
              onClick:()=>setMode(id)},l))
        ),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),

      // ════════ SINGLE STORE MODE ════════
      mode==='single'&&React.createElement(React.Fragment,null,
        div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
          display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}},
          h('select',{value:selLoc,onChange:e=>{setSelLoc(e.target.value);setScanResult(null);},
            style:{fontSize:'11px',padding:'5px 8px',background:'var(--surf)',border:'.5px solid var(--bdr)',
              borderRadius:'var(--r)',color:'var(--text)',flex:1,minWidth:160}},
            LOCS.map(l=>h('option',{key:l,value:l},sName(l)))),
          h('select',{value:weeksBack,onChange:e=>{setWeeksBack(+e.target.value);setScanResult(null);},
            style:{fontSize:'10px',padding:'5px 8px',background:'var(--surf)',border:'.5px solid var(--bdr)',
              borderRadius:'var(--r)',color:'var(--text)'}},
            [4,8,12,16].map(w=>h('option',{key:w,value:w},w+' weeks'))),
          btn({className:'btn btn-sm btn-a',style:{fontWeight:700},disabled:scanning,
            onClick:()=>runSingle(selLoc)},scanning?'⏳ Scanning…':'▶ Run Scan')
        ),
        div({style:{flex:1,overflowY:'auto',padding:'14px 16px'}},
          !scanResult&&!scanning&&div({style:{color:'var(--text3)',textAlign:'center',padding:'40px 20px',fontSize:'11px'}},
            div({style:{fontSize:36,marginBottom:10}},'🔬'),
            div(null,'Select a store and run the scan. Decomposes every day\'s forecast composition and runs full miss diagnosis across the window.')),

          scanResult&&React.createElement(React.Fragment,null,
            // Summary card
            div({style:{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:8,marginBottom:14}},
              [['MAPE',scanResult.mape.toFixed(2)+'%','var(--amber)'],
               ['Days Scanned',scanResult.n,'var(--text)'],
               ['Explained',scanResult.explainedPct.toFixed(2)+'%','#10b981'],
               ['Worst DOW',scanResult.worstDOW?DOW_NAMES[scanResult.worstDOW.dow]:'—','#f59e0b']
              ].map(([l,v,c],i)=>div({key:i,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',
                borderRadius:'var(--r)',padding:'10px',textAlign:'center'}},
                div({style:{fontSize:'16px',fontWeight:800,color:c}},v),
                div({style:{fontSize:'7.5px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px',marginTop:2}},l)))
            ),
            // Composition averages
            div({style:{marginBottom:14}},
              div({style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',
                letterSpacing:'.4px',marginBottom:6}},'Average Forecast Composition (per day)'),
              div({style:{display:'flex',gap:8,flexWrap:'wrap'}},
                [['🌦 Weather',scanResult.avgWeatherDollars,'#93c5fd'],
                 ['⚙️ Ops',scanResult.avgOpsDollars,'#f59e0b'],
                 ['📈 Trend',scanResult.avgTrendDollars,'#84cc16'],
                 ['📌 Event',scanResult.avgEventDollars,'#a5b4fc']
                ].map(([l,v,c],i)=>div({key:i,style:{flex:'1 1 100px',background:c+'11',border:'.5px solid '+c+'33',
                  borderRadius:'var(--r)',padding:'8px 10px'}},
                  div({style:{fontSize:'8px',color:c,fontWeight:700,marginBottom:3}},l),
                  div({style:{fontSize:'12px',fontWeight:800,color:'var(--text)'}},fmt$(v))))
              )
            ),
            // Bucket breakdown
            div({style:{marginBottom:14}},
              div({style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',
                letterSpacing:'.4px',marginBottom:6}},'Miss Causes — '+scanResult.n+' Days'),
              div({style:{display:'flex',gap:6,flexWrap:'wrap'}},
                ...Object.entries(scanResult.bucketCounts).sort((a,b)=>b[1]-a[1]).map(([bucket,count])=>{
                  const bl=BUCKET_LABELS[bucket]||BUCKET_LABELS.unexplained;
                  return div({key:bucket,style:{display:'flex',alignItems:'center',gap:5,
                    padding:'4px 10px',borderRadius:99,background:bl.col+'15',border:'.5px solid '+bl.col+'40'}},
                    span({style:{fontSize:'11px'}},bl.icon),
                    span({style:{fontSize:'9px',color:bl.col,fontWeight:700}},count),
                    span({style:{fontSize:'8px',color:'var(--text3)'}},bl.label));
                })
              )
            ),
            // Worst misses
            div(null,
              div({style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',
                letterSpacing:'.4px',marginBottom:6}},'Worst Misses — Click to Expand'),
              ...scanResult.worst.map((m,i)=>{
                const isExp = expandedMiss===i;
                const isUnder = m.missDollars>0; // actual > forecast
                return div({key:i,style:{border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
                  marginBottom:6,overflow:'hidden',background:'var(--surf2)'}},
                  div({style:{padding:'8px 12px',display:'flex',alignItems:'center',gap:8,cursor:'pointer'},
                    onClick:()=>setExpandedMiss(isExp?null:i)},
                    span({style:{fontSize:'9px',fontWeight:700,color:'var(--text)'}},
                      m.date.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})),
                    span({style:{fontSize:'9px',fontWeight:700,color:isUnder?'#10b981':'#ef4444'}},
                      fmt$(m.missDollars)+' ('+(m.missPct>=0?'+':'')+m.missPct.toFixed(2)+'%)'),
                    span({style:{fontSize:'8px',color:(BUCKET_LABELS[m.bucket]||{}).col||'var(--text3)'}},
                      (BUCKET_LABELS[m.bucket]||{}).icon+' '+(BUCKET_LABELS[m.bucket]||{}).label),
                    span({style:{marginLeft:'auto',fontSize:'9px',color:'var(--text3)'}},isExp?'▲':'▼')
                  ),
                  isExp&&div({style:{padding:'0 12px 12px'}},
                    div({style:{fontSize:'8.5px',color:'var(--text3)',marginBottom:8}},
                      'Forecast '+fmtPlain$(m.r.forecast)+' · Actual '+fmtPlain$(m.r.actual)),
                    ...m.causes.map((c,ci)=>div({key:ci,style:{display:'flex',gap:8,marginBottom:6,
                      padding:'6px 8px',background:'var(--surf2)',borderRadius:4,
                      borderLeft:'2px solid '+c.color}},
                      span({style:{fontSize:'11px',flexShrink:0}},c.icon),
                      div({style:{flex:1}},
                        span({style:{fontSize:'7px',fontWeight:700,color:c.color,marginRight:6}},c.weight),
                        span({style:{fontSize:'8.5px',color:'var(--text2)',lineHeight:1.5}},c.text),
                        c.remedy&&div({style:{fontSize:'8.5px',color:'#34d399',lineHeight:1.5,marginTop:3,display:'flex',gap:5}},
                          span({style:{flexShrink:0}},'→'),span(null,c.remedy)),
                        h(CauseLinks,{cause:c})
                      )
                    )),
                    btn({style:{fontSize:'8px',padding:'3px 9px',borderRadius:4,background:'rgba(245,158,11,.1)',
                      border:'.5px solid rgba(245,158,11,.25)',color:'var(--amber)',cursor:'pointer',marginTop:4},
                      onClick:()=>{setPrefillLoc(selLoc);setShowAddEvent(true);}},'🏷 Tag Event for This Date')
                  )
                );
              })
            )
          )
        )
      ),

      // ════════ DISTRICT MODE ════════
      mode==='district'&&React.createElement(React.Fragment,null,
        div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
          display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}},
          div({style:{flex:1,fontSize:'9px',color:'var(--text3)'}},
            districtResults
              ? Object.keys(districtResults).filter(l=>districtResults[l]).length+' stores scanned · ranked by MAPE'
              : 'Runs the scan across every store — CPU-bound, no API calls.'),
          h('select',{value:weeksBack,onChange:e=>setWeeksBack(+e.target.value),
            style:{fontSize:'10px',padding:'5px 8px',background:'var(--surf)',border:'.5px solid var(--bdr)',
              borderRadius:'var(--r)',color:'var(--text)'}},
            [4,8,12,16].map(w=>h('option',{key:w,value:w},w+' weeks'))),
          btn({className:'btn btn-sm btn-a',style:{fontWeight:700},disabled:districtRunning,
            onClick:runDistrict},districtRunning?'⏳ Scanning…':'▶ Run District Scan'),
          districtRunning&&btn({className:'btn btn-sm',style:{color:'var(--crit)'},onClick:cancelDistrict},'⏹ Cancel')
        ),
        districtRunning&&districtProg&&div({style:{padding:'8px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0}},
          div({style:{display:'flex',justifyContent:'space-between',marginBottom:4,fontSize:'9px',color:'var(--text3)'}},
            span(null,'Store '+districtProg.done+' of '+districtProg.total+' · '+districtProg.storeName),
            span(null,Math.round(districtProg.done/districtProg.total*100)+'%')),
          div({style:{height:5,background:'var(--surf2)',borderRadius:99,overflow:'hidden'}},
            div({style:{height:'100%',width:Math.round(districtProg.done/districtProg.total*100)+'%',
              background:'var(--amber)',borderRadius:99,transition:'width .3s'}}))
        ),
        div({style:{flex:1,overflowY:'auto',padding:'12px 16px'}},
          !districtResults&&!districtRunning&&div({style:{color:'var(--text3)',textAlign:'center',padding:'40px 20px',fontSize:'11px'}},
            div({style:{fontSize:36,marginBottom:10}},'🏙'),
            div(null,'Run the district scan to rank every store by MAPE and explained-miss rate.')),
          districtResults&&h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9px'}},
            h('thead',null,h('tr',null,
              ['Store','MAPE','Explained','Top Driver','Worst DOW'].map((l,i)=>
                h('th',{key:i,style:{padding:'6px 8px',fontSize:'8px',fontWeight:700,color:'var(--text3)',
                  textTransform:'uppercase',letterSpacing:'.3px',borderBottom:'.5px solid var(--bdr)',
                  textAlign:i===0?'left':'center'}},l)))),
            h('tbody',null,
              ...Object.entries(districtResults).filter(([,r])=>r)
                .sort((a,b)=>b[1].mape-a[1].mape)
                .map(([loc,r])=>{
                  const topBucket = Object.entries(r.bucketCounts).sort((a,b)=>b[1]-a[1])[0];
                  const bl = topBucket?(BUCKET_LABELS[topBucket[0]]||{}):{};
                  return h('tr',{key:loc,style:{borderBottom:'.5px solid var(--bdr)',
                    cursor:'pointer'},onClick:()=>jumpToStore(loc)},
                    h('td',{style:{padding:'7px 8px',fontWeight:700,color:'var(--amber)'}},sName(loc)),
                    h('td',{style:{padding:'7px 8px',textAlign:'center',
                      color:r.mape>12?'#ef4444':r.mape>8?'#f59e0b':'#10b981',fontWeight:700}},r.mape.toFixed(2)+'%'),
                    h('td',{style:{padding:'7px 8px',textAlign:'center',color:'var(--text2)'}},r.explainedPct.toFixed(2)+'%'),
                    h('td',{style:{padding:'7px 8px',textAlign:'center',color:bl.col||'var(--text3)'}},
                      (bl.icon||'')+' '+(bl.label||'—')),
                    h('td',{style:{padding:'7px 8px',textAlign:'center',color:'var(--text3)'}},
                      r.worstDOW?DOW_NAMES[r.worstDOW.dow]:'—')
                  );
                })
            )
          )
        )
      )
    )
  );
}
// ── end WhyEnginePanel ───────────────────────────────────────────────────────




// Reusable self-audit badge (accuracy layer, Workstream A). Renders a compact
// pass/warn chip from an audit() result; failed checks are listed in the tooltip.
function AuditBadge({result}){
  if(!result) return null;
  const ok=result.pass;
  const failed=(result.checks||[]).filter(c=>!c.ok);
  const title=ok?('Self-audit: all '+result.total+' checks passed')
    :('Self-audit — needs attention:\n• '+failed.map(c=>c.name+(c.detail?': '+c.detail:'')).join('\n• '));
  return React.createElement('span',{title,style:{fontSize:'8px',padding:'2px 7px',borderRadius:3,fontWeight:700,whiteSpace:'nowrap',alignSelf:'center',
    background:ok?'rgba(16,185,129,.12)':'rgba(245,158,11,.12)',color:ok?'#10b981':'#f59e0b',border:'.5px solid '+(ok?'rgba(16,185,129,.3)':'rgba(245,158,11,.3)')}},
    ok?'✓ Audited':'⚠ '+failed.length+' check'+(failed.length>1?'s':''));
}

// Self-audit invariants for the FOB analysis report — surfaces data-integrity
// issues (missing data, out-of-range %, zero-sales locations, and a reconciliation
// of the reported weighted FOB% against a fresh dollar-weighted recompute).
function fobAudit(metrics){
  if(!metrics) return _audit([_chk('data present',false,'no FOB rows for scope/month')]);
  const fob=metrics.fobPct||{};
  const lb=fob.locBreakdown||[];
  const checks=[
    _chk('data present',(metrics.rowCount||0)>0,'rowCount='+(metrics.rowCount||0)),
    _chk('total sales > 0',(metrics.totalSales||0)>0,'totalSales='+Math.round(metrics.totalSales||0)),
    _chkRange((fob.actual||0)*100,0,100,'FOB% in [0,100]'),
    _chk('all locations have sales',lb.every(l=>l.sales>0),(lb.filter(l=>!(l.sales>0)).map(l=>l.loc).join(', ')||'')),
  ];
  // Reconcile the reported weighted FOB% against a fresh dollar-weighted recompute
  // from the per-location breakdown (Σ pct·sales / Σ sales — never a mean of %s).
  if(lb.length){
    const recomputed=_wmean(lb,l=>l.pct,l=>l.sales);
    if(recomputed!=null&&fob.actual!=null){
      const r=_recon({reported:fob.actual,recomputed},{tolerance:0.005});
      checks.push(_chk('weighted FOB reconciles',r.ok,r.detail));
    }
  }
  return _audit(checks);
}

// Dispatch #188 -- End of Month (fob-eom.js's FOBEOMPanel) merged into Food Cost as a mode,
// per the owner's 2026-08-10 decision (memory/decisions-panel-inventory-2026-08-10.md). Loaded
// via React.lazy(), NOT a static import, so fob-eom.js's own `import * as XLSX from 'xlsx'`
// (~140KB gzip, see changelog 5.006) only reaches the network the first time a user actually
// switches to the EOM mode -- everyone who only opens Food Cost for the qsr_fob cloud analysis
// (the common case) never pays for it, same discipline the panel already had as its own
// lazyPanel() entry before this merge.
const ExportVerifyLazy = React.lazy(() => import('./export-verify.js').then(m => ({ default: m.ExportVerifyPanel })));
const FOBEOMPanelLazy = React.lazy(() => import('./fob-eom.js').then(m => ({ default: m.FOBEOMPanel })));
const _fobEomFallback = () => div({style:{padding:24,fontSize:'11px',color:'var(--text3)'}},'Loading End of Month…');

function FOBAnalysisPanel({stores, ds, settings, onClose, initialMode, onNav}){
  // mode (dispatch #188) -- 'analysis' (the original Food Cost content, default) or 'eom'
  // (the harvested End-of-Month troubleshooter). initialMode lets App.js land here directly on
  // 'eom' for the old ?panel=fob-eom redirect and the "End of Month" nav click, both of which
  // now route to fob-analysis instead of their own page (see App.js's routePanel==='fob-eom'
  // effect and the modal==='fob-eom' dispatch branch).
  const [mode, setMode] = React.useState(initialMode==='eom' ? 'eom' : 'analysis');
  // Focus View toggle (2026-10-07 reskin pilot) — a per-device UI preference only, same
  // low-risk pattern as mf_anthropic_key etc. Reverting is flipping this back, never a deploy.
  const [viewStyle, setViewStyle] = React.useState(()=>{
    try { return localStorage.getItem('mf_fob_view_style')==='focus' ? 'focus' : 'classic'; } catch { return 'classic'; }
  });
  const setViewStylePersist = (v) => { setViewStyle(v); try { localStorage.setItem('mf_fob_view_style', v); } catch {} };
  const allLocs=React.useMemo(()=>(stores||[]).filter(s=>/^\d+$/.test(s.loc)&&DEFAULT_TARGETS[s.loc]).map(s=>s.loc),[stores]);
  const okLocs=React.useMemo(()=>allLocs.filter(l=>(INV_ORG_COORDS[l]||{}).state==='OK'),[allLocs]);
  const flLocs=React.useMemo(()=>allLocs.filter(l=>(INV_ORG_COORDS[l]||{}).state==='FL'),[allLocs]);
  const [selLoc,setSelLoc]=React.useState('all');
  const [selMonth,setSelMonth]=React.useState('');
  const [expandedRow,setExpandedRow]=React.useState(null);
  const [showAllLocs,setShowAllLocs]=React.useState(false);

  // ── Cloud-first FOB source (Note 9) — qsr_fob auto stream. Provides the 6
  // controllable components + FOB% + Base Food% + Discounts% + Total Food Cost %
  // exactly (same math as the At-A-Glance / EOM dashboard: Σ$ ÷ Σsales). #222: Total
  // Food Cost % used to be hardcoded null here with a comment claiming the feed didn't
  // carry it — it does (the six pnl_food_cost_* columns), computed below via the SAME
  // pLFoodCostFromRow() helper fobSnapshotByStore uses, so the two can't drift.
  const [qsrFobRows,setQsrFobRows]=React.useState(null); // null=loading
  const [qsrFobErr,setQsrFobErr]=React.useState(null);
  React.useEffect(()=>{let live=true;loadQsrFob().then(r=>{if(live){setQsrFobRows(r||[]);setQsrFobErr(null);}}).catch(e=>{
    // Was a silent catch — a failed cloud fetch fell all the way back to manual-only fobRows with
    // zero visible signal, which looked identical to "cloud stream has no data" (owner 2026-08-05:
    // Food Cost panel stuck at last manual upload month). Log + surface so this is diagnosable.
    console.warn('[FOBAnalysisPanel] loadQsrFob failed, falling back to manual fobRows only:',e?.message||e);
    if(live){setQsrFobRows([]);setQsrFobErr(String(e?.message||e));}
  });return()=>{live=false;};},[]);
  // #209 — waste-entry data-discipline. wasteRows is lazy-fill only (never eager, see
  // metric-source.js), so opening this panel IS the "load on demand" signal — the same
  // pattern RegisterAuditTab established for auditRows. Pending/error tracked explicitly so
  // a failed cloud read reads as failed, not as "every store submits waste on time."
  const [wastePending,setWastePending]=React.useState(true);
  const [wasteFailed,setWasteFailed]=React.useState(false);
  React.useEffect(()=>{
    const stillPending=ensureLazyFill('wasteRows');
    setWastePending(stillPending);
    if(!stillPending){setWasteFailed(isLazyFillError('wasteRows'));return;}
    const id=setInterval(()=>{if(!isLazyFillPending('wasteRows')){setWastePending(false);setWasteFailed(isLazyFillError('wasteRows'));clearInterval(id);}},300);
    return()=>clearInterval(id);
  },[]);
  const discipline=React.useMemo(()=>{
    if(wastePending||wasteFailed) return null;
    const allowed=new Set(allLocs);
    const rows=(ds.wasteRows||[]).filter(r=>r&&allowed.has(unpad(r.loc)));
    return computeStoreDataDiscipline(rows,{asOf:businessDate()});
  },[ds.wasteRows,wastePending,wasteFailed,allLocs]);
  const disciplineSum=React.useMemo(()=>discipline?disciplineSummary(discipline):null,[discipline]);
  const cloudFobRows=React.useMemo(()=>(qsrFobRows||[]).map(r=>{
    const sales=+r.prodSalesAmt||0; if(sales<=0) return null;
    const dstr=typeof r.date==='string'?r.date:(r.date&&r.date.toISOString?r.date.toISOString().slice(0,10):null);
    if(!dstr) return null;
    const comp=+r.compWasteAmt||0,raw=+r.rawWasteAmt||0,cond=+r.condimentsAmt||0,emp=+r.empMgrMealsAmt||0,statv=+r.statVarianceAmt||0,unex=+r.unexplainedAmt||0;
    return {loc:String(r.loc).replace(/^0+/,'')||String(r.loc),date:new Date(dstr+'T00:00:00'),sales,
      compWaste:comp/sales,rawWaste:raw/sales,condiment:cond/sales,empMeal:emp/sales,statVar:statv/sales,unexplained:unex/sales,
      fobPct:(comp+raw+cond+emp+statv+unex)/sales,baseFoodPct:(+r.totalBaseFood||0)/sales,discCoupon:(+r.discountCouponsAmt||0)/sales,
      pLFoodPct:pLFoodCostFromRow(r,sales).pLFoodPct,_cloud:true};
  }).filter(Boolean),[qsrFobRows]);
  // Effective rows: cloud-first, with Total Food Cost % backfilled from a matching
  // Ops-Report upload (same loc+month), and manual rows kept as fallback fill where
  // the cloud doesn't cover a (loc, month) yet.
  const fobRowsEff=React.useMemo(()=>{
    const manual=ds.fobRows||[];
    if(!cloudFobRows.length) return manual;
    const monthOf=r=>r.date&&r.date.toISOString?r.date.toISOString().slice(0,7):null;
    const manByKey={};
    manual.forEach(r=>{const k=String(r.loc)+'|'+monthOf(r);if(k&&!manByKey[k])manByKey[k]=r;});
    const cloudKeys=new Set();
    const out=cloudFobRows.map(r=>{
      const k=String(r.loc)+'|'+monthOf(r);cloudKeys.add(k);
      const man=manByKey[k];
      return (man&&man.pLFoodPct!=null&&man.pLFoodPct!==0)?{...r,pLFoodPct:man.pLFoodPct}:r;
    });
    manual.forEach(r=>{const k=String(r.loc)+'|'+monthOf(r);if(!cloudKeys.has(k))out.push(r);});
    return out;
  },[cloudFobRows,ds.fobRows]);
  const fobHasCloud=cloudFobRows.length>0;
  // For market-level filters resolve to the set of locs, then pass 'all' to computeFOBMetrics
  // with a pre-filtered fobRows slice so location breakdown still works per-store
  const fobActiveLocs=React.useMemo(()=>{
    if(selLoc==='all') return allLocs;
    if(selLoc==='ok')  return okLocs;
    if(selLoc==='fl')  return flLocs;
    return allLocs.includes(selLoc)?[selLoc]:[];
  },[selLoc,allLocs,okLocs,flLocs]);

  // Available months from fobRows
  const months=React.useMemo(()=>{
    const ms=new Set();
    (fobRowsEff||[]).filter(r=>r.sales>0).forEach(r=>{if(r.date)ms.add(r.date.toISOString().slice(0,7));});
    return[...ms].sort().reverse();
  },[fobRowsEff]);

  // Auto-select most recent month. Gated on qsrFobRows!==null (the cloud fetch having settled,
  // success or caught-error-fallback-to-[]) -- dispatch #88 item 1: on first mount qsrFobRows is
  // still `null` (loading), so cloudFobRows/fobRowsEff/months are computed from manual ds.fobRows
  // ALONE for that render. Without this guard, a manual upload whose last real month predates the
  // cloud stream's coverage (ordinary — manual sourcing is always temporary) gets auto-selected
  // and then LOCKED IN by the `!selMonth` run-once guard, permanently missing the cloud stream's
  // newer months once they arrive a moment later. Reproduced against the real component with a
  // real qsr_fob row shape and confirmed this is the exact owner-reported "defaults to May 2026"
  // symptom, not a hardcoded literal (none exists) or a genuinely-lapsed stream (measured live:
  // qsr_fob has real, non-zero prod_sales_amt through the current date).
  React.useEffect(()=>{if(qsrFobRows!==null&&months.length&&!selMonth)setSelMonth(months[0]);},[months,qsrFobRows]);

  // Merge all targets — yearly file (ds.targets) overrides DEFAULT_TARGETS, monthly
  // (ds.monthlyTargets) overrides yearly, Targets-panel/v2 overrides (settings.targets, App.js's
  // mergedTargets) win over all of it. #1221: this used to stop at ds.monthlyTargets, missing
  // the top two layers of the real merge chain.
  const allTargets=React.useMemo(()=>{
    const t={};
    allLocs.forEach(loc=>{t[loc]=tolMergedTarget(ds,loc,settings);});
    return t;
  },[allLocs,ds,settings]);

  const metrics=React.useMemo(()=>{
    // For OK/FL market filters, pre-filter fobRows to active locs then pass 'all'
    const filtRows=(selLoc==='ok'||selLoc==='fl')
      ? (fobRowsEff||[]).filter(r=>fobActiveLocs.includes(String(r.loc)))
      : fobRowsEff;
    const effLoc=(selLoc==='ok'||selLoc==='fl')?'all':selLoc;
    return computeFOBMetrics(filtRows,allTargets,effLoc,selMonth);
  },[fobRowsEff,allTargets,selLoc,selMonth,fobActiveLocs]);
  const auditResult=React.useMemo(()=>fobAudit(metrics),[metrics]);

  // ── Meal Discount % — cash-controls crossover (owner ask, 2026-12-10) ─────────────────────
  // metricSumRatio gives the true district-wide Σ(empMealAmt+mgrMealAmt)/Σsales for the selected
  // month/scope, through the SAME auto-first chain (glimpseRows -> ctrlRows -> auditRows) the
  // Controls/Signals registry already uses — never a raw-row read, per the standing "source
  // through metric-source.js" rule. Deliberately NOT folded into FOB_COMP/computeFOBMetrics
  // above: those operate on fobRowsEff's own per-row %-fields (the FOB report's OWN component
  // shape, from qsr_fob/manual fobRows), a different data source entirely from the cash-controls
  // streams this crossover reads — mixing the two into one array would make FOB_COMP's `aboveCount`/
  // checklist/print-report logic (which assumes every row is a true FOB component summing into
  // Food Over Base) silently wrong. This stays a separate, clearly-labeled reference line instead.
  const mealDiscCross=React.useMemo(()=>{
    if(!selMonth) return null;
    const m=/^(\d{4})-(\d{2})$/.exec(selMonth);
    if(!m) return null;
    const y=+m[1],mo=+m[2];
    const range={s:new Date(y,mo-1,1),e:new Date(y,mo,0)};
    // fobActiveLocs already resolves 'all'/'ok'/'fl'/a single store to the right loc list
    // (see its own useMemo above) — no need to re-derive scope here.
    return metricSumRatio(ds,fobActiveLocs,range,'mealDiscPct');
  },[ds,selMonth,fobActiveLocs]);

  // Dispatch #129 — lifted out of the on-screen IIFE (was recomputed inline in JSX) so the print
  // report below can reuse the EXACT same top-8 list rather than re-deriving it a second time —
  // same reasoning as this file's own "never average an average" / single-source-of-truth rule.
  // Ranked list of (component, store) pairs by dollar impact above target; top 8, same as screen.
  const rootCauseItems=React.useMemo(()=>{
    if(!metrics||selLoc!=='all') return [];
    const items=[];
    FOB_COMP.filter(c=>c.lower&&c.actionable!==false&&!c.sep&&!c.isTotal&&metrics[c.key]).forEach(c=>{
      const lb=metrics[c.key].locBreakdown||[];
      lb.forEach(l=>{
        if(l.diff>c.threshold&&l.dollar>0){
          items.push({comp:c,loc:l.loc,diff:l.diff,dollar:l.dollar,pct:l.pct,tgt:l.tgt});
        }
      });
    });
    items.sort((a,b)=>b.dollar-a.dollar);
    return items.slice(0,8);
  },[metrics,selLoc]);

  // Focus View's single headline driver (2026-10-07 reskin pilot). rootCauseItems above only
  // computes for selLoc==='all' (it ranks across locBreakdown); for a single store or an OK/FL
  // market roll-up, computeFOBMetrics has ALREADY scoped metrics[c.key] to just that filter, so
  // the component-level actual/target/diffDollar IS the store's (or market's) own number directly
  // — no separate per-store derivation needed. Same ranking rule either way: biggest $ over target
  // among actionable, lower-is-better, non-total components.
  const topDriver=React.useMemo(()=>{
    if(!metrics) return null;
    if(selLoc==='all') return rootCauseItems[0]||null;
    const candidates=FOB_COMP
      .filter(c=>c.lower&&c.actionable!==false&&!c.sep&&!c.isTotal&&metrics[c.key]&&metrics[c.key].hasData)
      .map(c=>({comp:c,diff:metrics[c.key].diffPct,dollar:metrics[c.key].diffDollar,pct:metrics[c.key].actual,tgt:metrics[c.key].target}))
      .filter(x=>x.diff!=null&&x.diff>x.comp.threshold&&x.dollar>0)
      .sort((a,b)=>b.dollar-a.dollar);
    return candidates[0]||null;
  },[metrics,selLoc,rootCauseItems]);

  // Dispatch #129 — same lift as rootCauseItems above, for the Waste-Entry Discipline list.
  const worstDiscipline=React.useMemo(()=>{
    if(selLoc!=='all'||!discipline) return [];
    return [...discipline].filter(d=>d.totalMissing>0).sort((a,b)=>b.estImpact-a.estImpact).slice(0,8);
  },[selLoc,discipline]);

  const pFmt=v=>v==null?'—':(v>=0?'+':'')+(v*100).toFixed(2)+'%';
  const pFmtA=v=>v==null?'—':(v*100).toFixed(2)+'%';
  const dFmt=v=>v==null?'—':'$'+Math.abs(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const fCol=(diffPct,lower)=>{
    if(lower){return diffPct>0.005?'#ef4444':diffPct>0.001?'#f59e0b':'#10b981';}
    return Math.abs(diffPct)<0.001?'var(--text)':'var(--text2)';
  };
  // Dispatch #129 — pulled the branching out of statusBadge (below) into a plain data function so
  // the print report can reuse the SAME Over/Watch/OK verdict as the on-screen badge instead of
  // re-deriving it; statusBadge just wraps this in the identical span it always rendered.
  // Daybreak crispening (2026-12-13) -- this used to hand-roll its own bg/color/border per
  // severity (a ~12%-alpha tint + ~30%-alpha border, same faded shape the Daybreak pass
  // converts elsewhere), duplicating StatusPill's own good/warn/crit/muted map. Now a tone +
  // statusFill() lookup, same shared helper visit-readiness.js's badgeFill/location-dossier.js's
  // FINDING_TONE already use for this exact "severity badge" shape.
  const statusInfo=(c,m)=>{
    if(!m||!m[c.key]) return null;
    if(m[c.key].actual==null) return {label:'— No data',tone:'muted',
      title:'Not in the cloud feed — upload an Operations Report for this metric'};
    if(c.actionable===false) return {label:'— Reference',tone:'muted'};
    const{diffPct}=m[c.key];
    const bad=c.lower?diffPct>c.threshold:false;
    const warn=c.lower?diffPct>0&&diffPct<=c.threshold:false;
    if(bad) return {label:'⚠ Over',tone:'crit'};
    if(warn) return {label:'△ Watch',tone:'warn'};
    return {label:'✓ OK',tone:'good'};
  };
  const statusBadge=(c,m)=>{
    const info=statusInfo(c,m);
    if(!info) return null;
    const{bg,fg}=statusFill(info.tone);
    return span({style:{fontSize:'8px',padding:'1px 5px',borderRadius:3,fontWeight:700,
      background:bg,color:fg},title:info.title},info.label);
  };

  const monthLabel=m=>{if(!m)return'—';const[y,mo]=m.split('-');return new Date(+y,+mo-1,1).toLocaleDateString('en-US',{month:'long',year:'numeric'});};

  // Summary KPI cards
  const kpiCards=()=>{
    if(!metrics) return null;
    const tc=metrics.pLFoodPct,fob=metrics.fobPct,bfood=metrics.baseFoodPct;
    const aboveCount=FOB_COMP.filter(c=>c.lower&&metrics[c.key]&&metrics[c.key].diffPct>0.001).length;
    return div({style:{display:'flex',gap:8,padding:'10px 16px',flexWrap:'wrap',borderBottom:'.5px solid var(--bdr)',flexShrink:0,background:'var(--surf2)'}},
      ...[
        {label:'Total Food Cost',val:pFmtA(tc.actual),
         sub:tc.actual==null?'needs Ops Report':tc.diffPct>0?'▲ '+pFmt(tc.diffPct)+' vs target':'✓ '+pFmt(Math.abs(tc.diffPct))+' under',
         col:tc.actual==null?'#94a3b8':fCol(tc.diffPct,true),bg:tc.actual==null?'rgba(148,163,184,.04)':tc.diffPct>0.005?'rgba(239,68,68,.06)':'rgba(16,185,129,.06)'},
        {label:'Food Over Base',val:pFmtA(fob.actual),sub:fob.diffPct>0?'▲ '+pFmt(fob.diffPct)+' vs target':'✓ '+pFmt(Math.abs(fob.diffPct))+' under',
         col:fCol(fob.diffPct,true),bg:fob.diffPct>0.003?'rgba(245,158,11,.06)':'rgba(16,185,129,.06)'},
        {label:'Base Food',val:pFmtA(bfood.actual),
         sub:bfood.target>0?(bfood.diffPct>0?'▲ '+pFmt(bfood.diffPct)+' vs target':'✓ '+pFmt(Math.abs(bfood.diffPct))+' under'):'No target set',
         col:bfood.target>0?fCol(bfood.diffPct,true):'#94a3b8',
         bg:bfood.target>0&&bfood.diffPct>0.005?'rgba(239,68,68,.06)':bfood.target>0?'rgba(16,185,129,.06)':'rgba(148,163,184,.04)'},
        {label:'Components Over Target',val:aboveCount+' / '+FOB_COMP.filter(c=>c.lower).length,sub:'categories above threshold',
         col:aboveCount>3?'#ef4444':aboveCount>1?'#f59e0b':'#10b981',bg:'var(--surf2)'},
        {label:'Net Sales (Period)',val:fmtCompact$(metrics.totalSales),sub:metrics.locCount+' location'+(metrics.locCount!==1?'s':'')+' · '+metrics.rowCount+' records',
         col:'#a5b4fc',bg:'rgba(165,180,252,.04)'},
      // Daybreak crispening (2026-12-13) -- these 5 stat cards used to carry a whole-card
      // translucent-alpha `k.bg` wash; now a neutral surface + a solid left accent bar in the
      // card's own already-computed `k.col` (same move as store-analytics.js's OppCard).
      ].map((k,i)=>div({key:i,style:{flex:'1 1 130px',minWidth:130,background:'var(--surf2)',border:'.5px solid var(--bdr)',borderLeft:'3px solid '+k.col,borderRadius:6,padding:'8px 12px'}},
        div({style:{fontSize:'8px',textTransform:'uppercase',letterSpacing:'.5px',color:'var(--text3)',marginBottom:2}},k.label),
        div({style:{fontSize:'15px',fontFamily:'var(--mono)',fontWeight:700,color:k.col}},''+k.val),
        div({style:{fontSize:'8px',color:'var(--text3)',marginTop:2}},k.sub)
      )),
      React.createElement(AuditBadge,{result:auditResult})
    );
  };

  const thS={fontSize:'8px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.5px',
    color:'var(--text3)',padding:'5px 8px',textAlign:'right',borderBottom:'.5px solid var(--bdr)',background:'var(--mid2)',whiteSpace:'nowrap'};

  const fobRow=(c,i)=>{
    if(!metrics||!metrics[c.key]) return null;
    const m=metrics[c.key];
    const dc=fCol(m.diffPct,c.lower);
    const isExpanded=expandedRow===c.key;
    const fieldTip=c.qsrField?(ds?.qsrFieldDefs?.[c.qsrPage]?.[c.qsrField]||''):'';
    return[
      tr({key:c.key,style:{borderBottom:'.5px solid var(--bdr)',
        background:c.isTotal?'rgba(165,180,252,.06)':c.sep?'var(--surf2)':i%2?'var(--surf2)':'transparent',
        borderTop:c.sep?'1px solid var(--bdr)':'none',cursor:'pointer'},
        onClick:()=>setExpandedRow(isExpanded?null:c.key)},
        td({style:{padding:'5px 8px',textAlign:'left',fontWeight:c.isTotal?700:500,color:c.isTotal?'#a5b4fc':'var(--text)',fontSize:'9px'},title:fieldTip||undefined},
          span({style:{marginRight:5}},c.icon),c.label,
          // Cash-controls cross-reference (owner-scoped 2026-10-12: "cross-reference only, keep
          // named data out of food-cost reports... a clickable link to go to actionable data
          // where names could then be seen if desired") -- Emp/Mgr Meals is the one FOB
          // component that's also a Controls/cash-handling metric (comp meals = a register
          // override, same family Register Audit already tracks per-named-employee). Single-
          // store view only (a market/district roll-up has no one store's Register Audit to
          // land on) -- the 'all' case gets the same link per-store in the breakdown below.
          c.key==='empMeal'&&onNav&&selLoc!=='all'&&selLoc!=='ok'&&selLoc!=='fl'&&span({
            onClick:e=>{e.stopPropagation();onNav(selLoc,'register');},
            title:'Open this store\'s Register Audit tab (named cashier/manager cash-variance detail)',
            style:{marginLeft:8,fontSize:'8px',fontWeight:700,color:'var(--gold)',cursor:'pointer',whiteSpace:'nowrap'},
          },'→ Register Audit')),
        td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',color:'var(--text2)'}},pFmtA(m.target)),
        td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',fontWeight:c.isTotal?700:500,color:c.isTotal?'#a5b4fc':'var(--text)'}},pFmtA(m.actual)),
        td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',color:'var(--text3)'}},dFmt(m.actualDollar)),
        td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',fontWeight:700,color:dc}},
          (m.diffPct>0?'▲ ':m.diffPct<-0.0005?'▼ ':'')+pFmt(m.diffPct)),
        td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',fontWeight:700,color:dc}},
          (m.diffDollar<0?'+':m.diffDollar>0?'-':'')+(m.diffDollar!==0?dFmt(m.diffDollar):'—')),
        td({style:{padding:'5px 8px',textAlign:'center'}},statusBadge(c,metrics)),
        td({style:{padding:'5px 8px',textAlign:'center',fontSize:'10px',color:'var(--text3)'}},(isExpanded?'▲':'▼'))
      ),
      isExpanded&&selLoc==='all'&&tr({key:c.key+'_exp'},td({colSpan:8,style:{padding:0}},
        div({style:{background:'var(--mid2)',borderBottom:'.5px solid var(--bdr)',padding:'8px 16px'}},
          div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:6,fontWeight:700}},
            'Location breakdown — sorted by highest variance (click to collapse)'),
          div({style:{display:'flex',flexWrap:'wrap',gap:4}},
            m.locBreakdown.slice(0,showAllLocs?999:10).map((l,li)=>{
              const dc2=fCol(l.diff,c.lower);
              return div({key:l.loc,style:{fontSize:'8.5px',background:'var(--surf3)',border:'.5px solid '+dc2+'44',
                borderRadius:4,padding:'4px 8px',minWidth:140}},
                div({style:{display:'flex',alignItems:'center',gap:6,marginBottom:1}},
                  div({style:{fontWeight:600,color:'var(--gold)'}},sName(l.loc)),
                  // Per-store cross-reference (same ask as the single-store inline link above) --
                  // only on the Emp/Mgr Meals component's own breakdown chips.
                  c.key==='empMeal'&&onNav&&span({
                    onClick:e=>{e.stopPropagation();onNav(l.loc,'register');},
                    title:'Open '+sName(l.loc)+'\'s Register Audit tab',
                    style:{fontSize:'7px',fontWeight:700,color:'var(--gold)',cursor:'pointer',whiteSpace:'nowrap'},
                  },'→ Register Audit')),
                div({style:{fontFamily:'var(--mono)',color:dc2,fontWeight:700}},pFmtA(l.pct),' ',
                  span({style:{fontSize:'7px',color:'var(--text3)'}},'(tgt '+pFmtA(l.tgt)+')'))
              );
            }),
            m.locBreakdown.length>10&&!showAllLocs&&btn({className:'btn btn-sm',style:{alignSelf:'center',fontSize:'8px'},
              onClick:e=>{e.stopPropagation();setShowAllLocs(true);}},
              '+ '+(m.locBreakdown.length-10)+' more')
          )
        )
      ))
    ].filter(Boolean);
  };

  // Dispatch #129 — full, unscrolled print report. Before #116 (this same day) wrapped the KPI
  // cards + Root-Cause Priority Matrix + Waste-Entry Discipline + Contributors table in one shared
  // overflowY:'auto' region for mobile viewing, a bare window.print() would have been the only
  // affordance to print this content. Rather than depend on how a specific browser's print engine
  // reflows a scrolled, position:fixed overlay — which varies by browser/device and is exactly the
  // failure mode dispatch #122 (Events & Tags) built a scroll-independent print report to avoid —
  // this builds the printable HTML straight from the SAME already-computed data (metrics,
  // rootCauseItems, worstDiscipline) the screen renders from, via this repo's existing
  // ExportDropdown 'HTML Report / Print' pattern (extraHTML prop — see RankingView/EventCalendar's
  // identical use in store-dash.js). That guarantees the FULL current result set every time,
  // regardless of scroll position, viewport height, or print-engine quirks.
  //
  // Colors here are literal hex/rgba, not var(--...) tokens: this opens in a blank window with no
  // meridian.css loaded (ExportDropdown's toHTML() writes a fully self-contained <style>). Severity
  // is carried primarily by TEXT color and a left-border accent rather than a background fill —
  // browsers do not print background colors by default (print-color-adjust defaults to 'economy',
  // confirmed live via Chromium print-media emulation; meridian.css sets print-color-adjust nowhere)
  // — so a report that relied on the on-screen rgba background tints for Over/Watch/OK would print
  // mostly blank/white for most users, which is arguably the more literal reading of the owner's
  // "needs print formatting applied" ask than a clipped scroll region.
  const fobPrintHTML=()=>{
    if(!metrics) return '<p>No FOB data for the current selection.</p>';
    const esc2=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const scopeLabel=selLoc==='all'?'All Locations':selLoc==='ok'?'MCDOK — OK':selLoc==='fl'?'Emerald Arches — FL':sName(selLoc);
    const tc=metrics.pLFoodPct,fob=metrics.fobPct,bfood=metrics.baseFoodPct;
    const aboveCount=FOB_COMP.filter(c=>c.lower&&metrics[c.key]&&metrics[c.key].diffPct>0.001).length;
    const kpis=[
      {label:'Total Food Cost',val:pFmtA(tc.actual),
       sub:tc.actual==null?'needs Ops Report':tc.diffPct>0?'▲ '+pFmt(tc.diffPct)+' vs target':'✓ '+pFmt(Math.abs(tc.diffPct))+' under',
       col:tc.actual==null?'#94a3b8':fCol(tc.diffPct,true)},
      {label:'Food Over Base',val:pFmtA(fob.actual),sub:fob.diffPct>0?'▲ '+pFmt(fob.diffPct)+' vs target':'✓ '+pFmt(Math.abs(fob.diffPct))+' under',col:fCol(fob.diffPct,true)},
      {label:'Base Food',val:pFmtA(bfood.actual),
       sub:bfood.target>0?(bfood.diffPct>0?'▲ '+pFmt(bfood.diffPct)+' vs target':'✓ '+pFmt(Math.abs(bfood.diffPct))+' under'):'No target set',
       col:bfood.target>0?fCol(bfood.diffPct,true):'#94a3b8'},
      {label:'Components Over Target',val:aboveCount+' / '+FOB_COMP.filter(c=>c.lower).length,sub:'categories above threshold',
       col:aboveCount>3?'#ef4444':aboveCount>1?'#f59e0b':'#10b981'},
      {label:'Net Sales (Period)',val:fmtCompact$(metrics.totalSales),sub:metrics.locCount+' location'+(metrics.locCount!==1?'s':'')+' · '+metrics.rowCount+' records',col:'#3730a3'},
    ];
    const kpiHTML='<div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px">'+
      kpis.map(k=>'<div style="flex:1 1 150px;min-width:150px;border:1px solid #ccc;border-left:4px solid '+k.col+';border-radius:4px;padding:8px 12px">'+
        '<div style="font-size:8px;text-transform:uppercase;letter-spacing:.5px;color:#666">'+esc2(k.label)+'</div>'+
        '<div style="font-size:15px;font-weight:700;color:'+k.col+'">'+esc2(k.val)+'</div>'+
        '<div style="font-size:8px;color:#666;margin-top:2px">'+esc2(k.sub)+'</div></div>').join('')+
      '<div style="flex:1 1 150px;min-width:150px;border:1px solid #ccc;border-left:4px solid '+(auditResult&&auditResult.pass?'#10b981':'#f59e0b')+';border-radius:4px;padding:8px 12px">'+
        '<div style="font-size:8px;text-transform:uppercase;letter-spacing:.5px;color:#666">Self-Audit</div>'+
        '<div style="font-size:15px;font-weight:700;color:'+(auditResult&&auditResult.pass?'#10b981':'#f59e0b')+'">'+
        (auditResult?(auditResult.pass?'✓ Audited':'⚠ '+(auditResult.checks||[]).filter(c=>!c.ok).length+' check(s)'):'—')+'</div></div>'+
      '</div>';

    const matrixHTML=rootCauseItems.length?
      '<h2 style="font-size:13px;color:#991b1b;margin:18px 0 4px">🎯 Root-Cause Priority Matrix — Top Coaching Opportunities</h2>'+
      '<p style="font-size:9px;color:#666;margin:0 0 8px">Ranked by dollar impact above target. Excludes Base Food (largely outside store control).</p>'+
      '<table style="border-collapse:collapse;width:100%;font-size:10px;margin-bottom:16px">'+
      '<thead><tr>'+['#','Store','Component','% Over','$ Over'].map(l=>'<th style="border:1px solid #ddd;padding:4px 8px;background:#fef2f2;font-size:8px;text-transform:uppercase;text-align:left">'+l+'</th>').join('')+'</tr></thead>'+
      '<tbody>'+rootCauseItems.map((item,i)=>'<tr style="background:'+(i%2?'#fff':'#fffafa')+'">'+
        '<td style="border:1px solid #eee;padding:4px 8px;color:#666">'+(i+1)+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;font-weight:600">'+esc2(sName(item.loc))+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px">'+esc2(item.comp.icon)+' '+esc2(item.comp.label)+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;color:#991b1b;text-align:right">'+(item.diff*100).toFixed(2)+'% over</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;color:#991b1b;font-weight:700;text-align:right">$'+Math.round(item.dollar).toLocaleString()+'</td>'+
        '</tr>').join('')+'</tbody></table>' : '';

    const disciplineHTML=worstDiscipline.length?
      '<h2 style="font-size:13px;color:#92400e;margin:18px 0 4px">📋 Waste-Entry Discipline</h2>'+
      '<p style="font-size:9px;color:#666;margin:0 0 8px">'+(disciplineSum?disciplineSum.storesWithMissing+' store'+(disciplineSum.storesWithMissing!==1?'s':'')+' missing entries · est $'+Math.round(disciplineSum.totalEstImpact).toLocaleString()+' landing in Unexplained':'')+
      ' — missing Raw/Completed waste entries vs. each store\'s own submission pattern over the last 14 days.</p>'+
      '<table style="border-collapse:collapse;width:100%;font-size:10px;margin-bottom:16px">'+
      '<thead><tr>'+['Store','Detail','Missing','Est. $'].map(l=>'<th style="border:1px solid #ddd;padding:4px 8px;background:#fffbeb;font-size:8px;text-transform:uppercase;text-align:left">'+l+'</th>').join('')+'</tr></thead>'+
      '<tbody>'+worstDiscipline.map((d,i)=>'<tr style="background:'+(i%2?'#fff':'#fffdf5')+'">'+
        '<td style="border:1px solid #eee;padding:4px 8px;font-weight:600">'+esc2(sName(d.loc))+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;color:#666">'+esc2([d.raw&&d.raw.missingCount>0?d.raw.missingCount+' raw':null,d.completed&&d.completed.missingCount>0?d.completed.missingCount+' completed':null].filter(Boolean).join(' · ')||'—')+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;color:#92400e;font-weight:700;text-align:right">'+d.totalMissing+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;color:#9a3412;font-weight:700;text-align:right">~$'+Math.round(d.estImpact).toLocaleString()+'</td>'+
        '</tr>').join('')+'</tbody></table>' : '';

    const contribRows=FOB_COMP.filter(c=>metrics[c.key]).map(c=>{
      const m=metrics[c.key];
      const info=statusInfo(c,metrics)||{label:'',color:'#666'};
      const diffCol=fCol(m.diffPct,c.lower);
      return '<tr style="background:'+(c.isTotal?'#f0f4ff':'#fff')+'">'+
        '<td style="border:1px solid #eee;padding:4px 8px;font-weight:'+(c.isTotal?700:500)+'">'+esc2(c.icon)+' '+esc2(c.label)+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;text-align:right">'+pFmtA(m.target)+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;text-align:right;font-weight:'+(c.isTotal?700:500)+'">'+pFmtA(m.actual)+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;text-align:right;color:#666">'+dFmt(m.actualDollar)+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;text-align:right;color:'+diffCol+';font-weight:700">'+(m.diffPct>0?'▲ ':m.diffPct<-0.0005?'▼ ':'')+pFmt(m.diffPct)+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;text-align:right;color:'+diffCol+';font-weight:700">'+(m.diffDollar<0?'+':m.diffDollar>0?'-':'')+(m.diffDollar!==0?dFmt(m.diffDollar):'—')+'</td>'+
        '<td style="border:1px solid #eee;padding:4px 8px;text-align:center;color:'+info.color+';font-weight:700">'+esc2(info.label)+'</td>'+
        '</tr>';
    }).join('');
    const contribHTML='<h2 style="font-size:13px;color:#1a2332;margin:18px 0 4px">Contributors — '+esc2(scopeLabel)+' · '+esc2(monthLabel(selMonth))+'</h2>'+
      '<table style="border-collapse:collapse;width:100%;font-size:10px">'+
      '<thead><tr>'+['Category','Target %','Actual %','Actual $','Diff %','Diff $','Status'].map(l=>'<th style="border:1px solid #ddd;padding:4px 8px;background:#f5f5f7;font-size:8px;text-transform:uppercase;text-align:left">'+l+'</th>').join('')+'</tr></thead>'+
      '<tbody>'+contribRows+'</tbody></table>';

    return kpiHTML+matrixHTML+disciplineHTML+contribHTML;
  };

  // dispatch #88 item 1, follow-up (owner-reported 2026-08-24): the qsrFobRows!==null guard on
  // the auto-select effect fixed the race's END state (selMonth now always lands on the cloud
  // stream's real newest month), but this loading gate only fired on TRULY empty data --
  // `!(fobRowsEff||[]).length`. While the cloud fetch is still in flight, fobRowsEff already
  // falls back to manual-only rows (non-empty, per fobRowsEff's own cloudFobRows.length check),
  // so this gate let the full panel render immediately on manual data alone: selMonth was still
  // '' at that point, computeFOBMetrics's `if(selMonth&&...)` filter is a no-op on an empty
  // string so it silently aggregated EVERY manual month instead of just the latest one, and the
  // native <select> (value=selMonth='' matches no <option>) fell back to displaying its first
  // DOM option -- the manual stream's month -- as a visual artifact, not a real selection. Owner
  // confirmed exactly this: "shows May, then flips to August once cloud data loads." Gating on
  // qsrFobRows===null too closes the window entirely -- the panel now waits for the cloud fetch
  // to settle (success or caught-error-fallback-to-[]) before rendering anything, so it never
  // shows a transient, wrongly-scoped state. qsrFobRows always resolves (loadQsrFob's .then/.catch
  // both call setQsrFobRows), so this cannot get stuck loading forever under normal conditions.
  // Dispatch #188 — mode tabs (Food Cost / End of Month), same pill-tab shape the Planning/
  // Scheduling hubs use for their own internal mode switchers. EOM is upload-driven and has
  // nothing to do with the qsr_fob cloud stream, so the loading/empty gate below is now scoped
  // to mode==='analysis' only — a user can open the EOM mode even while Food Cost's own cloud
  // data is still loading or empty for the selected period.
  const MODE_TABS = [
    {id:'analysis', label:'Food Cost',    icon:'🥗'},
    {id:'eom',      label:'End of Month', icon:'📋'},
  ];
  const modeTabBar = div({style:{display:'flex',gap:4}},
    ...MODE_TABS.map(t=>btn({key:t.id, onClick:()=>setMode(t.id),
      style:{display:'flex',alignItems:'center',gap:4,padding:'4px 10px',borderRadius:6,cursor:'pointer',
        fontSize:'11px',fontWeight:mode===t.id?700:400,
        border:'1px solid '+(mode===t.id?'var(--accent)':'var(--bdr)'),
        background:mode===t.id?'rgba(96,165,250,.14)':'transparent',
        color:mode===t.id?'var(--accent)':'var(--text2)'}},
      span(null,t.icon+' '+t.label))));

  // Focus View toggle (2026-10-07 reskin pilot) — same pill shape as modeTabBar above, own
  // row so it reads as a separate axis (view density) rather than a third mode. Classic/Focus
  // render the SAME underlying metrics/rootCauseItems/topDriver; nothing here changes what the
  // panel computes, only how one reading of it is presented.
  const VIEW_STYLES = [
    {id:'classic', label:'Classic', icon:'📋'},
    {id:'focus',   label:'Focus',   icon:'✨'},
  ];
  const viewStyleBar = mode==='analysis' ? div({style:{display:'flex',gap:4}},
    ...VIEW_STYLES.map(v=>btn({key:v.id, onClick:()=>setViewStylePersist(v.id),
      style:{display:'flex',alignItems:'center',gap:4,padding:'4px 10px',borderRadius:6,cursor:'pointer',
        fontSize:'11px',fontWeight:viewStyle===v.id?700:400,
        border:'1px solid '+(viewStyle===v.id?'var(--gold)':'var(--bdr)'),
        background:viewStyle===v.id?'rgba(245,188,0,.14)':'transparent',
        color:viewStyle===v.id?'var(--gold)':'var(--text2)'}},
      span(null,v.icon+' '+v.label)))) : null;

  const analysisLoading = !ds||qsrFobRows===null;
  const analysisEmpty = !analysisLoading&&!(fobRowsEff||[]).length;
  // analysisReady gates the header's Period/Location/Export controls (and cloud-status pills) —
  // matches the ORIGINAL panel's behavior exactly: before dispatch #188, loading/empty returned
  // a bare overlay with no title bar at all, so no <select> existed in the DOM until real data
  // had landed. fob-analysis-month-race.test.js asserts this directly (no <select> while
  // qsrFobRows is still null, even with manual rows already present) — gating only on `mode` and
  // not also on readiness would regress that race-condition fix.
  const analysisReady = mode==='analysis'&&!analysisLoading&&!analysisEmpty;

  // ── Analysis-mode body ──────────────────────────────────────────────────────
  const analysisBody = (analysisLoading||analysisEmpty)
    ? div({style:{padding:'60px 24px',textAlign:'center',color:'var(--text3)'}},
        div({style:{fontSize:40,marginBottom:12}},'🥗'),
        div({style:{fontSize:'14px',fontWeight:700,color:'var(--text)',marginBottom:8}},analysisLoading?'Loading FOB data…':'No FOB Data Yet'),
        div({style:{fontSize:'11px',lineHeight:1.6,maxWidth:440,margin:'0 auto'}},analysisLoading?'Checking the cloud FOB stream…':'The cloud FOB stream (qsr_fob) is empty for now — or load an Operations Report file (its FOB sheet parses automatically) for Total Food Cost detail.'))
    // ── Scroll region (#116) ──────────────────────────────────────
    // KPI cards + Root-Cause Priority Matrix + Waste-Entry Discipline + Contributors
    // table used to be four fixed-height (flexShrink:0) siblings under this flex
    // column, with only the Contributors table itself scrollable. On a short mobile
    // viewport the fixed stack above the table could alone exceed the available
    // height, squeezing the table toward zero with no scroll affordance to reach it
    // (owner-reported). Fix: one shared scroll region wraps all four sections so
    // every section — including the table below the two matrices — is always
    // reachable regardless of viewport height. Individual sections keep flexShrink:0
    // so they size to content inside the scrolling column instead of being squished.
    : div({style:{flex:1,minHeight:0,overflowY:'auto',display:'flex',flexDirection:'column'}},
      // ── KPI cards ──────────────────────────────────────────────────
      kpiCards(),
      // ── Root-Cause Priority Matrix ──────────────────────────────────
      // Dispatch #129: reuses the rootCauseItems memo above (was recomputed inline here) so the
      // print report builds from the exact same top-8 list, not a second derivation of it.
      rootCauseItems.length>0&&(()=>{
        const top=rootCauseItems;
        // Daybreak crispening (2026-12-13) -- whole-card translucent-alpha wash -> neutral
        // surface + solid left accent bar (same move as the "Why:" callout in
        // visit-readiness.js and store-analytics.js's OppCard).
        return div({style:{margin:'0 16px 0',borderRadius:'var(--r)',border:'.5px solid var(--bdr)',borderLeft:'3px solid var(--crit)',background:'var(--surf2)',padding:'10px 14px',flexShrink:0}},
          div({style:{fontSize:'10px',fontWeight:700,color:'var(--crit)',marginBottom:8}},'🎯 Root-Cause Priority Matrix — Top Coaching Opportunities'),
          div({style:{fontSize:'8.5px',color:'var(--text3)',marginBottom:8}},'Ranked by dollar impact above target. Excludes Base Food (largely outside store control). Fix these first to close FOB fastest.'),
          top.map((item,i)=>div({key:i,style:{display:'flex',alignItems:'center',gap:8,padding:'4px 0',borderBottom:i<top.length-1?'.5px solid var(--bdr)':'none'}},
            div({style:{width:16,textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',color:'var(--text3)',flexShrink:0}},i+1),
            div({style:{fontSize:'9px',color:'var(--gold)',fontWeight:600,flex:1}},sName(item.loc)),
            div({style:{fontSize:'9px',fontWeight:700,color:'var(--crit)',width:18,flexShrink:0}},item.comp.icon),
            div({style:{fontSize:'9px',color:'var(--text2)',width:90,flexShrink:0}},item.comp.label),
            div({style:{fontFamily:'var(--mono)',fontSize:'9px',color:'var(--crit)',width:55,textAlign:'right',flexShrink:0}},
              (item.diff*100).toFixed(2)+'% over'),
            div({style:{fontFamily:'var(--mono)',fontSize:'10px',fontWeight:700,color:'#ef4444',width:70,textAlign:'right',flexShrink:0}},
              '$'+Math.round(item.dollar).toLocaleString())
          ))
        );
      })(),

      // ── Data Discipline (#209) — unrecorded waste inflates Unexplained ──────────────
      selLoc==='all'&&(()=>{
        if(wastePending) return div({style:{margin:'0 16px',padding:'6px 14px',fontSize:'8.5px',color:'var(--text3)'}},'Checking waste-entry discipline…');
        if(wasteFailed) return div({style:{margin:'0 16px',flexShrink:0}},
          h(AlertBanner,{tone:'crit'},'⚠ Waste-entry discipline check failed to load from the cloud stream — try reopening this panel.'));
        if(!disciplineSum||!disciplineSum.totalMissing) return null; // no derivable gaps — nothing to flag, not a claim every store is perfect
        // Dispatch #129: reuses the worstDiscipline memo above instead of re-deriving it here.
        const worst=worstDiscipline;
        // Daybreak crispening (2026-12-13) -- same wash -> neutral + left-bar move as the
        // Root-Cause Priority Matrix card just above.
        return div({style:{margin:'0 16px 0',borderRadius:'var(--r)',border:'.5px solid var(--bdr)',borderLeft:'3px solid #f59e0b',background:'var(--surf2)',padding:'10px 14px',flexShrink:0}},
          div({style:{fontSize:'10px',fontWeight:700,color:'#f59e0b',marginBottom:4,display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}},
            '📋 Waste-Entry Discipline',
            span({style:{fontSize:'8px',fontWeight:600,color:'var(--text3)'}},
              disciplineSum.storesWithMissing+' store'+(disciplineSum.storesWithMissing!==1?'s':'')+' missing entries · est $'+Math.round(disciplineSum.totalEstImpact).toLocaleString()+' landing in Unexplained')),
          div({style:{fontSize:'8.5px',color:'var(--text3)',marginBottom:8}},
            "Missing Raw/Completed waste entries vs. each store's own submission pattern over the last 14 days (derived from 8 weeks of history, not a fixed schedule). Unrecorded waste doesn't vanish — it inflates Unexplained and makes FOB% not comparable across stores."),
          worst.map((d,i)=>div({key:d.loc,style:{display:'flex',alignItems:'center',gap:8,padding:'4px 0',borderBottom:i<worst.length-1?'.5px solid var(--bdr)':'none'}},
            div({style:{fontSize:'9px',color:'var(--gold)',fontWeight:600,flex:1}},sName(d.loc)),
            div({style:{fontSize:'8px',color:'var(--text3)',width:140,flexShrink:0}},
              [d.raw&&d.raw.missingCount>0?d.raw.missingCount+' raw':null,d.completed&&d.completed.missingCount>0?d.completed.missingCount+' completed':null].filter(Boolean).join(' · ')||'—'),
            div({style:{fontFamily:'var(--mono)',fontSize:'9px',fontWeight:700,color:'#f59e0b',width:70,textAlign:'right',flexShrink:0}},d.totalMissing+' missing'),
            div({style:{fontFamily:'var(--mono)',fontSize:'10px',fontWeight:700,color:'#f97316',width:75,textAlign:'right',flexShrink:0}},'~$'+Math.round(d.estImpact).toLocaleString())
          ))
        );
      })(),

      // ── Contributors table ──────────────────────────────────────────
      !metrics?div({style:{flexShrink:0,padding:'40px 0',display:'flex',alignItems:'center',justifyContent:'center',color:'var(--text3)',fontSize:'11px'}},
        'No FOB data for '+monthLabel(selMonth)+(selLoc!=='all'?' · '+sName(selLoc):'')):
      div({style:{flexShrink:0,padding:'0 0 20px'}},
        // Instruction note
        div({style:{padding:'6px 16px',fontSize:'8.5px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',
          background:'var(--surf2)',display:'flex',gap:12}},
          span(null,'Click any row to expand location breakdown.'),
          span(null,'Difference % = Actual − Target. Positive = over target (unfavorable for cost items). Green = under target.'),
          span({style:{marginLeft:'auto'}},selLoc==='all'?'District weighted average by sales':selLoc==='ok'?'MCDOK — OK weighted average by sales':selLoc==='fl'?'Emerald Arches — FL weighted average by sales':'Per-location result for '+sName(selLoc))
        ),
        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9px'}},
          h('thead',null,h('tr',null,
            ...['Category','Target %','Actual %','Actual $','Difference %','Difference $','Status',''].map((l,j)=>
              th({key:j,style:{...thS,textAlign:j===0?'left':'right',paddingLeft:j===0?16:8}},l)))),
          h('tbody',null,...FOB_COMP.flatMap((c,i)=>fobRow(c,i)).filter(Boolean)),
          h('tfoot',null,tr(null,td({colSpan:8,style:{padding:'6px 16px',fontSize:'8px',color:'var(--text3)',
            borderTop:'.5px solid var(--bdr)',fontStyle:'italic'}},
            'Difference $ = (Actual% − Target%) × Net Sales. Negative = favorable (money below target). Positive = unfavorable (over target).')))
        ),
        // ── Meal Discount % crossover (owner ask, 2026-12-10) ──────────────────────────
        // A reference line, not a FOB component — comp'd/discounted employee & manager
        // meals as tracked by CASH CONTROLS: opsCashRows' own `mealDiscAmt` (qsr_cash_sheet,
        // the auto QSRSoft ops-pull API stream) first, falling back to Daily Glimpse then the
        // manual Controls upload then Register Audit — the same auto-first chain Signals'
        // metric registry already tracks (empMealAmt+mgrMealAmt), never pulled into this
        // report before. Shown next to the FOB report's own Emp/Mgr Meals % so the two
        // independent measurements of the same real-world dollars are finally visible
        // side by side.
        // Daybreak crispening (2026-12-13) -- was a translucent-alpha wash card; this is a
        // single-line informational strip (not a severity read), the AlertBanner shape, so
        // 'info' tone (var(--info-fill)) replaces the hand-rolled orange tint rather than
        // forcing a left-accent-bar card like the two list-shaped siblings above.
        h(AlertBanner,{tone:'info',label:'🍔 Meal Discount % · Cash Controls (cloud)'},
          mealDiscCross
            ? [
                span({key:'v',style:{fontFamily:'var(--mono)',fontSize:'15px',fontWeight:700}},
                  pFmtA(mealDiscCross.value)),
                span({key:'s',style:{fontSize:'9px',opacity:.85}},
                  dFmt(mealDiscCross.numSum)+' meal $ ÷ '+dFmt(mealDiscCross.denSum)+' sales · '+mealDiscCross.n+' store-day'+(mealDiscCross.n!==1?'s':'')),
              ]
            : span({style:{fontSize:'9px',fontStyle:'italic',opacity:.85}},
                'No cash-controls meal data for this scope/period — not a zero, no row resolved both legs.'),
          span({title:'Employee + Manager meal $ from opsCashRows (qsr_cash_sheet, auto QSRSoft API pull) first, falling back to Daily Glimpse (auto/emailed) then the manual Controls upload then Register Audit — the SAME cash-controls atom Signals’ metric registry already tracks (empMealAmt+mgrMealAmt), never pulled into this report before. Compare against the Emp / Mgr Meals row above, which is the FOB report’s OWN food-cost-side figure (qsr_fob/manual FOB Excel) — two independent systems tracking the same real-world comp’d meals; a persistent gap between them is worth a look, not a bug in either.',
            style:{fontSize:'9px',marginLeft:'auto',cursor:'help',maxWidth:360,opacity:.85}},
            'vs. "Emp / Mgr Meals" above (FOB/food-cost side) — ⓘ'))
      )
    ); // ── end scroll region (#116) ──

  // ── Focus View body (2026-10-07 reskin pilot) ───────────────────────────────────────────
  // Same loading/empty gate as Classic (reuses analysisBody's own computed value for that case
  // rather than a second copy of the gate markup) — everything below is the SAME metrics/
  // rootCauseItems/topDriver Classic already computes, just read top-to-bottom instead of as a
  // dense table. No new data, no new diagnosis, no trend history (that needs a real multi-month
  // series this panel doesn't compute yet — left for a later pass rather than faked here).
  const scopeLabel = selLoc==='all'?'All Locations':selLoc==='ok'?'MCDOK — OK':selLoc==='fl'?'Emerald Arches — FL':sName(selLoc);
  const focusBody = (analysisLoading||analysisEmpty) ? analysisBody : (()=>{
    const fob = metrics && metrics.fobPct;
    const driver = topDriver;
    const checklist = FOB_COMP.filter(c=>c.lower&&!c.sep&&!c.isTotal&&metrics[c.key]);
    return div({style:{flex:1,minHeight:0,overflowY:'auto',padding:'18px 20px 40px',display:'flex',flexDirection:'column',gap:16}},

      // ── The call ──────────────────────────────────────────────────
      div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',
        borderLeft:'4px solid '+(driver?'var(--crit)':'#10b981'),borderRadius:'var(--r)',padding:'16px 18px'}},
        div({style:{fontSize:'10px',fontWeight:700,letterSpacing:'.5px',textTransform:'uppercase',
          color:driver?'var(--crit)':'#10b981',marginBottom:6}},driver?'⚠️ The call':'✓ The call'),
        div({style:{fontSize:'14px',fontWeight:600,lineHeight:1.5,color:'var(--text)'}},
          driver
            ? scopeLabel+"'s "+driver.comp.label+' is '+pFmt(driver.diff)+' over target'+(driver.loc&&selLoc==='all'?' at '+sName(driver.loc):'')+' — '+(FOB_ACTION_HINTS[driver.comp.key]||'worth a look this shift')+'.'
            : 'Every controllable FOB line is within target for '+scopeLabel+', '+monthLabel(selMonth)+'.'),
        fob&&fob.actual!=null&&div({style:{display:'flex',alignItems:'baseline',gap:12,marginTop:12,flexWrap:'wrap'}},
          span({style:{fontFamily:'var(--mono)',fontWeight:700,fontSize:'26px',color:fCol(fob.diffPct,true)}},pFmtA(fob.actual)),
          span({style:{fontSize:'11px',color:'var(--text3)'}},'vs '+pFmtA(fob.target)+' target · '+monthLabel(selMonth)),
          driver&&span({style:{fontSize:'11px',fontWeight:600,color:'var(--crit)'}},'· '+dFmt(driver.dollar)+' over'))),

      // ── Why — read top to bottom ─────────────────────────────────
      div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'16px 18px'}},
        div({style:{fontSize:'10px',fontWeight:700,letterSpacing:'.5px',textTransform:'uppercase',color:'var(--text3)',marginBottom:10}},'Why — read top to bottom'),
        div({style:{display:'flex',flexDirection:'column',gap:8}},
          ...checklist.map(c=>{
            const m=metrics[c.key];
            const info=statusInfo(c,metrics);
            return div({key:c.key,style:{display:'flex',alignItems:'center',gap:10}},
              statusBadge(c,metrics),
              div({style:{flex:1,fontSize:'12.5px',color:'var(--text)'}},c.icon+' '+c.label),
              div({style:{fontFamily:'var(--mono)',fontSize:'11px',color:'var(--text3)'}},
                m&&m.actual!=null?pFmtA(m.actual)+' vs '+pFmtA(m.target)+' tgt':'—'));
          })),
        driver&&div({style:{marginTop:14,background:'var(--surf3)',borderRadius:'var(--r)',padding:'12px 14px'}},
          div({style:{fontSize:'10px',fontWeight:700,color:'var(--text)',textTransform:'uppercase',letterSpacing:'.4px'}},'Next step'),
          div({style:{fontSize:'12.5px',marginTop:4,lineHeight:1.5,color:'var(--text2)'}},
            'Biggest driver: '+driver.comp.label+' ('+dFmt(driver.dollar)+' over target). '+(FOB_ACTION_HINTS[driver.comp.key]||'')+'.'))),

      div({style:{fontSize:'9.5px',color:'var(--text3)'}},
        '✨ Focus View is a pilot reading of the same data as Classic — switch back any time with the toggle above. No trend history yet; that needs a bit more work.')
    );
  })();

  // Dispatch #188 — RoutePanelShell is now the SOLE shell (title/back button/close), replacing
  // the panel's former hand-rolled position:fixed overlay + its own "🥗 FOB Analysis" title bar
  // + its own "✕" close button. Those duplicated the RoutePanelShell App.js already wraps this
  // panel in (routePanel==='fob-analysis'), so opening Food Cost showed two close affordances
  // stacked on top of each other — a real panel-contract violation (memory/panel-contract.md
  // §1: "Nothing else rolls its own backdrop, card, or close button"), not just a style choice.
  // Fixed opportunistically here since the mode-tab header rework already touches this exact
  // area; App.js's own render for routePanel==='fob-analysis' no longer wraps this component in
  // a second RoutePanelShell (see App.js).
  return h(RoutePanelShell, {
    title: mode==='eom' ? 'End of Month' : 'Food Cost',
    icon: mode==='eom' ? '📋' : '🥗',
    subtitle: h(InfoIcon,{articleKey: 'food_cost_panel'}),
    onBack: onClose,
    headerExtra: div({style:{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}},
      modeTabBar,
      viewStyleBar,
      // Daybreak crispening (2026-12-13) -- both pills below were a hand-rolled alpha-tint
      // badge; now statusFill(), same shared good/crit lookup as the rest of this pass.
      analysisReady&&fobHasCloud&&span({title:'FOB components fed by the auto qsr_fob cloud stream (no upload needed). Total Food Cost % still comes from an Operations Report upload.',
        style:{fontSize:'8px',fontWeight:700,padding:'2px 6px',borderRadius:4,background:statusFill('good').bg,color:statusFill('good').fg}},'☁ Cloud auto'),
      // Notes 60 bug #1. This indicator already existed but was an 8px pill whose
      // explanation lived in a TOOLTIP, so the owner read the truncated month list as
      // missing data rather than a failed cloud read — the months stop at the last
      // manual upload carrying sales (May 2026), which looks exactly like "no data
      // after May". Say it in words, at a readable size, next to the Period selector
      // that is showing the truncated list.
      analysisReady&&!fobHasCloud&&span({
        title:qsrFobErr?`Cloud FOB stream failed to load (${qsrFobErr})`:'Cloud FOB stream returned no rows',
        style:{fontSize:'10px',fontWeight:700,padding:'4px 9px',borderRadius:5,background:statusFill('crit').bg,color:statusFill('crit').fg,cursor:'help',maxWidth:360,lineHeight:1.35}},
        '⚠ Manual uploads only — the cloud FOB stream returned nothing, so Period stops at your last upload.'),
      // Month selector — period-anchored (calendar-month presets built from the data itself,
      // not a day-count window; see memory/panel-contract.md §2's "period-anchored" row).
      analysisReady&&div({style:{display:'flex',flexDirection:'column',gap:1}},
        div({style:{fontSize:'7.5px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px'}},'Period'),
        h('select',{value:selMonth,onChange:e=>{setSelMonth(e.target.value);setExpandedRow(null);},
          style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'10px',padding:'3px 8px'}},
          months.map(m=>h('option',{key:m,value:m},monthLabel(m))))),
      // Location selector — hand-rolled <select>, not the shared LocationSelector component.
      // Left as-is (dispatch #188, panel-contract opportunistic check): this panel's scope
      // shape is 'all'|'ok'|'fl'|storeId (a district-weighted-average toggle, not a hierarchy
      // pick), which doesn't map cleanly onto LocationSelector's {level,id} value without a
      // translation layer for the 'ok'/'fl' market shortcuts — a real conversion, not a
      // drop-in swap, and out of this dispatch's scope (merging EOM in, not a selector
      // rewrite). Flagged here rather than silently skipped.
      analysisReady&&div({style:{display:'flex',flexDirection:'column',gap:1}},
        div({style:{fontSize:'7.5px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.4px'}},'Location'),
        h('select',{value:selLoc,onChange:e=>{setSelLoc(e.target.value);setExpandedRow(null);},
          style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'10px',padding:'3px 8px',maxWidth:200}},
          h('option',{value:'all'},'All Locations ('+allLocs.length+')'),
          h('option',{value:'ok'},'MCDOK — OK ('+okLocs.length+')'),
          h('option',{value:'fl'},'Emerald Arches — FL ('+flLocs.length+')'),
          allLocs.map(l=>h('option',{key:l,value:l},sName(l))))),
      // Export — already present pre-dispatch #188 (ExportDropdown's CSV/JSON + "HTML Report /
      // Print" pattern, dispatch #129); Food Cost was NOT one of the panel-contract's named
      // print/export gaps. Analysis-mode only: EOM's own print (the harvested PrintReport
      // button, FOBEOMPanel's embedded toolbar) covers that mode instead, since it reports on
      // upload-driven per-store data the Export dropdown's CSV/rows shape doesn't have.
      analysisReady&&h(ExportDropdown,{
        title:'FOB Analysis — '+(selLoc==='all'?'All Locations':selLoc==='ok'?'MCDOK (OK)':selLoc==='fl'?'Emerald Arches (FL)':(STORE_NAMES[selLoc]||selLoc))+(selMonth?' · '+selMonth:''),
        filename:'fob_analysis_'+(selMonth||'all')+'_'+new Date().toISOString().slice(0,10),
        rows:(metrics&&metrics.byLoc?metrics.byLoc.map(s=>({
          Store: String(s.loc)+' — '+(STORE_NAMES[s.loc]||s.loc),
          'FOB %': s.fobPct!=null?((s.fobPct*100).toFixed(2)+'%'):'—',
          'FC %': s.fcPct!=null?((s.fcPct*100).toFixed(2)+'%'):'—',
          'Debit %': s.debitPct!=null?((s.debitPct*100).toFixed(2)+'%'):'—',
          'Credit %': s.creditPct!=null?((s.creditPct*100).toFixed(2)+'%'):'—',
          'MOP %': s.mopPct!=null?((s.mopPct*100).toFixed(2)+'%'):'—',
          'Kiosk %': s.kioskPct!=null?((s.kioskPct*100).toFixed(2)+'%'):'—',
        })):[]),
        extraHTML:fobPrintHTML(),
      }),
    ),
    bodyStyle:{padding:0,overflow:'hidden',display:'flex',flexDirection:'column'},
  },
    mode==='eom'
      ? h(React.Suspense,{fallback:h(_fobEomFallback)}, h(FOBEOMPanelLazy,{stores,ds,settings,embedded:true}))
      : (viewStyle==='focus' ? focusBody : analysisBody)
  );
}

// Groups ForecastAccuracyPanel's dailyRows into weeks starting on the configured week-start
// day (0=Sun 1=Mon 3=Wed — settings.weekStartDay, McDonald's standard). Phase A, dispatch
// #106 — mirrors src/features/lifelenz.js's groupDaysByWeek/groupAccByWeek (same weekStartOf
// boundary math, different per-day shape), kept local since dailyRows' fields (forecast/
// actual/variance$) don't match either of those. Weekly totals are dollar-weighted (sum $
// then take variance from the sums), never an average of per-day percentages.
function groupForecastDaysByWeek(dailyRows, wsd){
  const map=new Map();
  (dailyRows||[]).forEach(d=>{
    const wStart=weekStartOf(d.date,wsd);
    const key=wStart.getTime();
    if(!map.has(key)) map.set(key,{weekStart:wStart,weekEnd:addD(wStart,6),days:[]});
    map.get(key).days.push(d);
  });
  return Array.from(map.values()).sort((a,b)=>a.weekStart-b.weekStart).map(g=>{
    const wkForecast=g.days.reduce((s,d)=>s+d.forecast,0);
    const wkActual=g.days.reduce((s,d)=>s+d.actual,0);
    return{...g,
      wkForecast,wkActual,wkVariance:wkForecast-wkActual,
      wkVariancePct:wkActual>0?(wkForecast-wkActual)/wkActual*100:null};
  });
}

// FORECAST ACCURACY REPORT — Session 3
// Per-store, per-model MAPE backtest over any period.
// Models: LY Adjusted | AI Forecast | Simple Blend | Dialed-In (if calibrated)
// Data: ds.laborRows (actuals) × forecastDay() (model outputs)
// headerTabs (dispatch #106 Phase B) — optional node rendered in this panel's own title bar,
// used by the new ForecastReportsPanel tab shell (src/features/forecast-reports.js) to place
// its "Forecast Accuracy / MBI vs LifeLenz Accuracy" report switcher where this panel's own
// header already renders, instead of overlaying a second header on top of this panel's
// existing position:fixed full-screen chrome. Undefined/null for any other caller (there is
// none after Phase B retires this panel's own standalone panel-registry.js entry, but the prop
// is additive — this panel's own logic and standalone rendering are otherwise unchanged).
function ForecastAccuracyPanel({stores, ds, settings, userEvents, onClose, headerTabs}) {
  const [selPeriod, setSelPeriod] = React.useState('6wk');
  const [cStart, setCStart] = React.useState('');
  const [cEnd, setCEnd] = React.useState('');
  const [selLoc, setSelLoc] = React.useState('all');
  const [running, setRunning] = React.useState(false);
  const [prog, setProg] = React.useState(0);
  const [tot, setTot] = React.useState(0);
  const [results, setResults] = React.useState(null);
  const [expandDow, setExpandDow] = React.useState(false);
  const [expandWeekly, setExpandWeekly] = React.useState(false); // Phase A, dispatch #106
  const [sortCol, setSortCol] = React.useState('ai');
  const cancelRef = React.useRef(false);

  const allLocs = React.useMemo(()=>(stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc),[stores]);
  const today = new Date();
  const addD2 = (d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x;};

  const PERIODS = [
    {id:'2wk', l:'2 Weeks',    fn:()=>({s:addD2(today,-14),e:today})},
    {id:'4wk', l:'4 Weeks',    fn:()=>({s:addD2(today,-28),e:today})},
    {id:'6wk', l:'6 Weeks',    fn:()=>({s:addD2(today,-42),e:today})},
    {id:'3m',  l:'3 Months',   fn:()=>({s:addD2(today,-90),e:today})},
    {id:'6m',  l:'6 Months',   fn:()=>({s:addD2(today,-180),e:today})},
    {id:'ytd', l:'YTD',        fn:()=>({s:new Date(today.getFullYear(),0,1),e:today})},
    {id:'lm',  l:'Last Month', fn:()=>({s:new Date(today.getFullYear(),today.getMonth()-1,1),e:new Date(today.getFullYear(),today.getMonth(),0)})},
    {id:'ly',  l:'Last Year',  fn:()=>({s:new Date(today.getFullYear()-1,0,1),e:new Date(today.getFullYear()-1,11,31)})},
    {id:'custom',l:'Custom',   fn:()=>({s:new Date(cStart+'T00:00:00'),e:new Date(cEnd+'T00:00:00')})},
  ];
  const curP = PERIODS.find(p=>p.id===selPeriod)||PERIODS[2];

  const mapeCol = v=>v==null?'var(--text3)':v<5?'#10b981':v<8?'#f59e0b':'#ef4444';
  const mapeFmt = v=>v==null?'—':v.toFixed(2)+'%';
  const avg = arr=>arr.length?arr.reduce((a,b)=>a+b,0)/arr.length:null;
  const DOW_NAMES=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const MODELS = [
    {key:'ly',  label:'LY Adjusted', col:'#94a3b8', desc:'Pure LY ×holiday adj'},
    {key:'ai',  label:'AI Forecast',  col:'#60a5fa', desc:'Full model: trend+ops+weather+events — or AE/EWMA when assigned (see badge)'},
    {key:'blend',label:'Blend',       col:'#34d399', desc:'Simple avg of LY and AI'},
    {key:'simple',label:'Simple',     col:'#2dd4bf', desc:'Trailing-average family (T3M/T6W/T3W × same-DOW shape) — the method that won Smart Targets, backtested here on daily actuals'},
    {key:'di',  label:'Dialed-In',    col:'#f5bc00', desc:'DI calibration backtested fresh over this date range'},
  ];

  const runBacktest = React.useCallback(async ()=>{
    cancelRef.current=false;
    setRunning(true);setResults(null);setProg(0);setTot(0);
    const range=curP.fn();
    if(!range.s||!range.e||isNaN(range.s.getTime())||isNaN(range.e.getTime())||range.s>range.e){
      alert('Invalid date range.');setRunning(false);return;
    }
    const locs=selLoc==='all'?allLocs:[selLoc];
    // #dispatch11 — the whole body from here down now runs inside try/finally so ANY
    // future throw (not just the dateKey TDZ bug this fixes) still clears `running` in
    // finally, instead of leaving the panel wedged on "Computing…" forever with Cancel
    // unable to help (Cancel only sets a ref the chunk loop checks — it can't unstick an
    // error that happened before the loop, which is exactly what the TDZ bug did).
    try{
    // #dispatch11 — hoisted above the filter below. This was declared further down (right
    // before the QSRSoft pre-fetch) while the filter here already called it — a temporal-
    // dead-zone ReferenceError on every run that actually reached this filter with data
    // loaded, thrown with no enclosing try/catch, so the rejection went unhandled and
    // setRunning(false) below was never reached: the panel showed "Computing… 0/0 records"
    // forever. Introduced when the `dateKey(r.date)<businessDate()` predicate was added to
    // this filter without moving the (pre-existing, lower) declaration up to match.
    const dateKey=d=>{const y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,'0'),dd=String(d.getDate()).padStart(2,'0');return y+'-'+m+'-'+dd;};
    // Guarded ds?.laborRows (was unguarded ds.laborRows) — crashed with
    // "Cannot read properties of null (reading 'laborRows')" when Run
    // Backtest is clicked before any data is loaded. Confirmed pre-existing
    // in the v4.194 baseline, found during today's testing, not introduced
    // by the DI live-backtest fix below. Same class of bug as the documented
    // ds?.laborRows fix elsewhere in the app (v5.37a).
    const rows=(ds?.laborRows||[]).filter(r=>
      // `!r.isFuture` is INERT here — nothing ever sets isFuture on labor rows (grep:
      // only store-dash.js sets it, on its own view models). Meanwhile every period
      // preset ends at `e: today`, and supplementLaborWithSched backfills today's PARTIAL
      // sales from the DAR, so a part-finished day was being scored against a full-day
      // projection. Same class as the swing-alarm partial-day bug (v4.869). Exclude any
      // day on or after the current business date — accuracy is only meaningful on
      // CLOSED days.
      r.date>=range.s&&r.date<=range.e&&r.sales>100&&!r.isFuture&&
      dateKey(r.date)<businessDate()&&
      locs.includes(String(r.loc))
    ).sort((a,b)=>a.date-b.date);
    if(!rows.length){alert('No completed sales records in this period.');setRunning(false);return;}
    setTot(rows.length);

    // acc[loc] = {ly:[], ai:[], blend:[], di:[], by dow}
    const acc={};
    const aiModelTally={}; // loc -> {ae:n, ewma:n, dow:n, di:n} — which model actually
    // produced the "AI Forecast" number per row. Closes a known open finding:
    // when assigned 'ae', forecastDay short-circuits and returns AE's number
    // as .forecast directly — previously silently folded into "AI Forecast"
    // with zero way to tell from this report that AE (not the standard DOW-
    // trend composite) produced it. Tallied per-row rather than assumed
    // constant per-store, since assignments could in principle change mid-
    // backtest-window even though that's rare in practice.
    locs.forEach(loc=>{acc[String(loc)]={ly:[],ai:[],blend:[],simple:[],di:[],qsr:[]};aiModelTally[String(loc)]={};});
    const snapshots=[];
    // Phase A (dispatch #106) — daily rollup for the weekly-cadence breakdown table below,
    // matching LifeLenz's own native Forecast Accuracy Analysis screen (Forecast/Actual/
    // Variance, one row per day, grouped into a Wed-start week per settings.weekStartDay).
    // Keyed by calendar day, summed across every selected location — dollar-weighted (sum of
    // $ then take variance from the sums), never an average of per-store percentages, per
    // CLAUDE.md's "never average averages, dollar-weight aggregates" rule. Uses the SAME
    // f.forecast (AI Forecast model) already computed per row below — no extra forecastDay calls.
    const dailyMap={};

    // Pre-fetch QSRSoft daily projections from qsr_daily_activity for the selected window.
    // Sum proj_sales_dollars across all hour slots per loc+dt to get a daily total,
    // then compare against ds.laborRows actuals to compute QSRSoft's own MAPE.
    // (dateKey is declared above now, next to its first use in the rows filter.)
    // Was a BARE select with no pagination — capped at 1000 rows while a 6-week ×
    // 27-store window needs ~28,350, so the Sched Proj MAPE was averaged over roughly a
    // day and a half of data and read far too high. The error was discarded too, so the
    // truncation was invisible. loadQsrProjections paginates, reads the rollup (already
    // summed per day), and reports failures to the DATA INCOMPLETE banner.
    let qsrProjLookup={};
    try{
      qsrProjLookup=await loadQsrProjections({locs,from:dateKey(range.s),to:dateKey(range.e)});
    }catch(e){ console.warn('[forecast-accuracy] scheduled projections failed:',e?.message||e); }

    const CHUNK=40;
    for(let i=0;i<rows.length;i+=CHUNK){
      if(cancelRef.current) break;
      rows.slice(i,i+CHUNK).forEach(r=>{
        try{
          const ls=String(r.loc);
          const t=(settings.targets&&settings.targets[ls])||DEFAULT_TARGETS[ls]||{};
          const f=forecastDay(ls,r.date,ds,{...settings,_userEvents:userEvents},null,t);
          if(!f||f.isFuture||r.sales<=0) return;
          if(f.modelUsed){
            aiModelTally[ls][f.modelUsed]=(aiModelTally[ls][f.modelUsed]||0)+1;
          }
          const act=r.sales;
          const lyE=f.lyAdj>0?Math.abs(act-f.lyAdj)/act*100:null;
          const aiE=f.forecast>0?Math.abs(act-f.forecast)/act*100:null;
          const blE=(f.lyAdj>0&&f.forecast>0)?Math.abs(act-(f.lyAdj+f.forecast)/2)/act*100:null;
          const dow=r.date.getDay();
          if(!acc[ls]) return;
          const dk=dateKey(r.date);
          // Daily rollup for the weekly-cadence breakdown (Phase A, dispatch #106) — same
          // per-row f.forecast/act already computed above, summed across every selected
          // location for this calendar day.
          if(f.forecast>0&&act>0){
            if(!dailyMap[dk]) dailyMap[dk]={forecast:0,actual:0,dow,n:0};
            dailyMap[dk].forecast+=f.forecast;
            dailyMap[dk].actual+=act;
            dailyMap[dk].n+=1;
          }
          if(lyE!=null&&lyE<150){acc[ls].ly.push({v:lyE,dow});snapshots.push({loc:ls,dt:dk,source:'ly',forecast_sales:+f.lyAdj.toFixed(2),actual_sales:+act.toFixed(2),mape:+lyE.toFixed(4)});}
          if(aiE!=null&&aiE<150){acc[ls].ai.push({v:aiE,dow});snapshots.push({loc:ls,dt:dk,source:'ai',forecast_sales:+f.forecast.toFixed(2),actual_sales:+act.toFixed(2),mape:+aiE.toFixed(4)});}
          if(blE!=null&&blE<150){acc[ls].blend.push({v:blE,dow});snapshots.push({loc:ls,dt:dk,source:'blend',forecast_sales:+((f.lyAdj+f.forecast)/2).toFixed(2),actual_sales:+act.toFixed(2),mape:+blE.toFixed(4)});}
          // Simple model (v4.532) — forced through the identical pipeline via forceModel='simple',
          // so the trailing-average family competes on the SAME held-out daily actuals as LY/AI/Blend/DI.
          const fSimple=forecastDay(ls,r.date,ds,{...settings,_userEvents:userEvents},null,t,null,'simple');
          const spE=(fSimple&&fSimple.forecast>0&&fSimple.modelUsed==='simple')?Math.abs(act-fSimple.forecast)/act*100:null;
          if(spE!=null&&spE<150){acc[ls].simple.push({v:spE,dow});snapshots.push({loc:ls,dt:dk,source:'simple',forecast_sales:+fSimple.forecast.toFixed(2),actual_sales:+act.toFixed(2),mape:+spE.toFixed(4)});}
          const qsrP=qsrProjLookup[ls]?.[dateKey(r.date)];
          const qsrE=(qsrP!=null&&qsrP>0&&act>0)?Math.abs(act-qsrP)/act*100:null;
          if(qsrE!=null&&qsrE<150){acc[ls].qsr.push({v:qsrE,dow});snapshots.push({loc:ls,dt:dk,source:'qsr',forecast_sales:+qsrP.toFixed(2),actual_sales:+act.toFixed(2),mape:+qsrE.toFixed(4)});}
          // Live DI backtest (v4.195) — previously this report read a stale
          // calibration-time snapshot (settings.dialedIn[loc].mape6w) instead
          // of freshly backtesting DI over the SAME selected window as LY/AI/
          // Blend above, making "Blend is winning district-wide" comparisons
          // apples-to-oranges per the known open finding. Gated behind
          // dialedInEnabled + this store actually having calibration data,
          // to avoid doubling forecastDay calls district-wide when DI isn't
          // even in use.
          if(settings.dialedInEnabled&&settings.dialedIn&&settings.dialedIn[ls]){
            const fDI=forecastDay(ls,r.date,ds,{...settings,_userEvents:userEvents},null,t,null,'di');
            const diE=fDI&&fDI.forecast>0?Math.abs(act-fDI.forecast)/act*100:null;
            if(diE!=null&&diE<150){acc[ls].di.push({v:diE,dow});snapshots.push({loc:ls,dt:dk,source:'di',forecast_sales:+fDI.forecast.toFixed(2),actual_sales:+act.toFixed(2),mape:+diE.toFixed(4)});}
          }
        }catch(e){}
      });
      setProg(Math.min(i+CHUNK,rows.length));
      await new Promise(res=>setTimeout(res,0));
    }
    if(cancelRef.current){setRunning(false);return;}

    // Persist snapshots to Supabase (fire-and-forget — don't block UI)
    if(snapshots.length) saveForecastSnapshots(snapshots).catch(()=>{});

    // Build per-store results
    const byStore={};
    locs.forEach(loc=>{
      const ls=String(loc);
      const d=acc[ls]||{ly:[],ai:[],blend:[],simple:[],di:[],qsr:[]};
      // diM now freshly backtested over the selected window (see loop above),
      // not a stale calibration-time snapshot. Falls back to the old static
      // settings.dialedIn[ls] read only if DI was disabled/uncalibrated for
      // this store (so the column doesn't just go blank for stores that
      // were never under live consideration this run).
      const diStatic=settings.dialedIn&&settings.dialedIn[ls];
      const diM=d.di.length ? avg(d.di.map(x=>x.v)) : (diStatic?(diStatic.mape6w??diStatic.mape4w??diStatic.mape):null);
      const lyM=avg(d.ly.map(x=>x.v));
      const aiM=avg(d.ai.map(x=>x.v));
      const blM=avg(d.blend.map(x=>x.v));
      const spM=d.simple.length?avg(d.simple.map(x=>x.v)):null;
      const qsrM=avg(d.qsr.map(x=>x.v));
      const candidates=[['LY Adjusted',lyM],['AI Forecast',aiM],['Blend',blM]];
      if(spM!=null) candidates.push(['Simple',spM]);
      if(diM!=null) candidates.push(['Dialed-In',diM]);
      const valid=candidates.filter(([,v])=>v!=null);
      const best=valid.length?valid.reduce((a,b)=>a[1]<b[1]?a:b)[0]:'—';
      // Dominant model behind the "AI Forecast" number for this store —
      // resolved from the per-row tally rather than assumed, in case an
      // assignment changed mid-window. Ties broken by whichever was tallied
      // first (Object.entries preserves insertion order); rare in practice.
      const tally=aiModelTally[ls]||{};
      const tallyEntries=Object.entries(tally);
      const aiModelUsed=tallyEntries.length
        ? tallyEntries.reduce((a,b)=>b[1]>a[1]?b:a)[0]
        : null;
      // DOW breakdown
      const dowRows=Array.from({length:7},(_,dow)=>{
        const f=(arr,dw)=>{const x=arr.filter(z=>z.dow===dw);return x.length?avg(x.map(z=>z.v)):null;};
        const lyD=f(d.ly,dow),aiD=f(d.ai,dow),blD=f(d.blend,dow);
        const cands=[['LY',lyD],['AI',aiD],['Blend',blD]].filter(([,v])=>v!=null);
        const bestD=cands.length?cands.reduce((a,b)=>a[1]<b[1]?a:b)[0]:'—';
        return{dow,ly:lyD,ai:aiD,blend:blD,best:bestD};
      });
      byStore[ls]={lyMape:lyM,aiMape:aiM,blendMape:blM,simpleMape:spM,diMape:diM,qsrMape:qsrM,best,dayCount:d.ai.length,dowRows,aiModelUsed};
    });

    // District aggregates
    const allLY=locs.flatMap(l=>(acc[String(l)]?.ly||[]));
    const allAI=locs.flatMap(l=>(acc[String(l)]?.ai||[]));
    const allBL=locs.flatMap(l=>(acc[String(l)]?.blend||[]));
    const allSP=locs.flatMap(l=>(acc[String(l)]?.simple||[]));
    const allDI=locs.flatMap(l=>(acc[String(l)]?.di||[]));
    const allQSR=locs.flatMap(l=>(acc[String(l)]?.qsr||[]));
    const distQSR=avg(allQSR.map(x=>x.v));
    const distSP=allSP.length?avg(allSP.map(x=>x.v)):null;
    const distLY=avg(allLY.map(x=>x.v)),distAI=avg(allAI.map(x=>x.v)),distBL=avg(allBL.map(x=>x.v));
    // distDI now aggregated from the SAME live per-row backtest collected in
    // the loop above (allDI), matching exactly how LY/AI/Blend are aggregated
    // — fixes the apples-to-oranges comparison flagged as a known open
    // finding (district-wide "Blend is winning" was being compared against
    // a stale DI calibration-time snapshot, not a freshly backtested number
    // over the same selected window). Falls back to the static per-store
    // snapshot only if zero rows had live DI data this run (e.g. DI disabled
    // district-wide), so the district card doesn't just go blank.
    const distDI = allDI.length ? avg(allDI.map(x=>x.v)) : (()=>{
      const diVals=locs.map(l=>{const d=settings.dialedIn&&settings.dialedIn[String(l)];return d?(d.mape6w??d.mape4w??d.mape):null;}).filter(v=>v!=null);
      return diVals.length?avg(diVals):null;
    })();
    const distCands=[['LY Adjusted',distLY],['AI Forecast',distAI],['Blend',distBL]];
    if(distSP!=null) distCands.push(['Simple',distSP]);
    if(distDI!=null) distCands.push(['Dialed-In',distDI]);
    const distBest=distCands.filter(([,v])=>v!=null).reduce((a,b)=>a[1]<b[1]?a:b,['—',999])[0];

    // Best model by DOW (district-wide)
    const dowBest=Array.from({length:7},(_,dow)=>{
      const f=(arr,dw)=>{const x=arr.filter(z=>z.dow===dw);return x.length?avg(x.map(z=>z.v)):null;};
      const lyD=f(allLY,dow),aiD=f(allAI,dow),blD=f(allBL,dow);
      const cands=[['LY',lyD],['AI',aiD],['Blend',blD]].filter(([,v])=>v!=null);
      return{dow,ly:lyD,ai:aiD,blend:blD,best:cands.length?cands.reduce((a,b)=>a[1]<b[1]?a:b)[0]:'—'};
    });

    const rl=range.s.toLocaleDateString('en-US',{month:'short',day:'numeric'})+'\u2013'+range.e.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});

    // Daily rows for the weekly-cadence breakdown (Phase A, dispatch #106) \u2014 one row per
    // calendar day covered by this backtest, forecast/actual summed across every selected
    // location, sorted chronologically. Grouped into Wed-start weeks at render time via
    // groupForecastDaysByWeek (settings.weekStartDay), matching LifeLenz's own native
    // Forecast Accuracy Analysis screen (Forecast/Actual/Variance per day, per week).
    const dailyRows=Object.keys(dailyMap).sort().map(dk=>{
      const v=dailyMap[dk];
      const variance=v.forecast-v.actual;
      const variancePct=v.actual>0?variance/v.actual*100:null;
      return{date:new Date(dk+'T00:00:00'),dow:v.dow,forecast:v.forecast,actual:v.actual,variance,variancePct,n:v.n};
    });

    setResults({byStore,dist:{ly:distLY,ai:distAI,blend:distBL,simple:distSP,di:distDI,qsr:distQSR,best:distBest},
      dowBest,totalDays:rows.length,locCount:locs.length,periodLabel:curP.l,rangeLabel:rl,dailyRows});
    }finally{
      // #dispatch11 — this is the actual fix's safety net: whatever throws inside the try
      // above (the TDZ bug this closes, or any future one), `running` still clears here
      // instead of leaving the panel wedged on "Computing…" forever. The setRunning(false)
      // calls at the early-return guards above are redundant-but-harmless now, not load-
      // bearing — this is the one that always runs.
      setRunning(false);
    }
  },[selPeriod,selLoc,allLocs,ds,settings,curP,cStart,cEnd]);

  // Sorted stores for display
  const sorted=results?[...allLocs.filter(l=>results.byStore[String(l)])].sort((a,b)=>{
    const get=l=>results.byStore[String(l)]?.[sortCol==='ly'?'lyMape':sortCol==='blend'?'blendMape':sortCol==='simple'?'simpleMape':sortCol==='di'?'diMape':sortCol==='qsr'?'qsrMape':'aiMape']??999;
    return get(a)-get(b);
  }):[];

  // Shared Export menu data (v6.201): the per-store model MAPE table, in the order it is sorted on screen.
  const getAccuracyExport=()=>{
    const hdr=['Store#','Store Name','Days','LY Adj MAPE','AI Forecast MAPE','AI Model Used','Blend MAPE','Simple MAPE','Dialed-In MAPE','Sched Proj MAPE (LifeLenz)','Best Model'];
    const f=v=>v!=null?v.toFixed(2)+'%':'—';
    const rows=sorted.map(loc=>{
      const s=results.byStore[String(loc)];
      return[loc,sNameC(String(loc)),s.dayCount,f(s.lyMape),f(s.aiMape),
        s.aiModelUsed&&s.aiModelUsed!=='dow'?(MODEL_CODE_LABELS[s.aiModelUsed]||s.aiModelUsed):'DOW Trend',
        f(s.blendMape),f(s.simpleMape),f(s.diMape),f(s.qsrMape),s.best];
    });
    return {title:'Forecast Accuracy',subtitle:(results?.periodLabel||curP.l)+(results?.rangeLabel?' · '+results.rangeLabel:''),headers:hdr,rows};
  };

  const thS={fontSize:'8px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.5px',
    color:'var(--text3)',padding:'5px 8px',textAlign:'right',borderBottom:'.5px solid var(--bdr)',
    background:'var(--mid2)',whiteSpace:'nowrap',cursor:'pointer',userSelect:'none'};

  // SVG bar chart
  const renderChart=()=>{
    if(!results||sorted.length===0) return null;
    const bW=20,gW=2,grp=8,nB=3;
    const sW=nB*(bW+gW)+grp;
    const W=sorted.length*sW+30,H=80;
    const allVals=sorted.flatMap(l=>{const s=results.byStore[String(l)];return[s.lyMape,s.aiMape,s.blendMape].filter(v=>v!=null);});
    const maxV=Math.max(15,...allVals);
    const bH=v=>v!=null?Math.max(2,(v/maxV)*(H-24)):0;
    const COLS=['#94a3b8','#60a5fa','#34d399'];
    return h('svg',{viewBox:'0 0 '+(W+4)+' '+(H+16),style:{width:'100%',maxHeight:110,overflow:'visible'}},
      // Guide lines
      ...[5,10].map(pct=>{
        if(pct>maxV) return null;
        const y=(H-24)-(bH(pct));
        return h('g',{key:'line'+pct},
          h('line',{x1:0,y1:y,x2:W,y2:y,stroke:pct===5?'rgba(16,185,129,.35)':'rgba(239,68,68,.35)',strokeWidth:.5,strokeDasharray:'3,2'}),
          h('text',{x:2,y:y-2,fontSize:7,fill:pct===5?'#10b981':'#ef4444'},pct+'%'));
      }),
      sorted.map((loc,si)=>{
        const s=results.byStore[String(loc)];if(!s) return null;
        const x=si*sW+15;
        const nm=(()=>{const n=sNameC(String(loc));return n.split(' ').slice(0,2).join(' ');})();
        return h('g',{key:loc},
          [s.lyMape,s.aiMape,s.blendMape].map((v,bi)=>{
            if(v==null) return null;
            const bx=x+bi*(bW+gW),bh=bH(v),by=H-24-bh;
            return h('g',{key:bi},
              h('rect',{x:bx,y:by,width:bW,height:bh,rx:2,fill:COLS[bi],fillOpacity:.75}),
              bh>14&&h('text',{x:bx+bW/2,y:by+bh/2+3,textAnchor:'middle',fontSize:6.5,style:{fill:'var(--text)'},fontWeight:'700'},v.toFixed(2)+'%'));
          }),
          h('text',{x:x+sW/2-grp/2,y:H-10,textAnchor:'middle',fontSize:6.5,style:{fill:'var(--text2)'}},nm)
        );
      }),
      // Legend
      h('g',{transform:'translate(8,'+(H+6)+')'},
        MODELS.slice(0,3).map((m,i)=>h('g',{key:m.key,transform:'translate('+(i*80)+',0)'},
          h('rect',{x:0,y:-5,width:8,height:5,rx:1,fill:m.col,fillOpacity:.75}),
          h('text',{x:11,y:0,fontSize:6.5,style:{fill:'var(--text2)'}},m.label)))
      )
    );
  };

  return div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.82)',zIndex:450,display:'flex',flexDirection:'column',paddingTop:16}},
    div({style:{flex:'0 0 16px',cursor:'pointer'},onClick:onClose}),
    div({style:{flex:1,background:'var(--surf)',maxWidth:1100,margin:'0 auto',width:'calc(100% - 32px)',
      borderRadius:'var(--rl) var(--rl) 0 0',display:'flex',flexDirection:'column',overflow:'hidden',
      boxShadow:'0 -8px 40px rgba(0,0,0,.4)'}},

      // ── Title bar ─────────────────────────────────────────────────
      div({style:{padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}},
        div({style:{flex:1}},
          div({style:{fontSize:'14px',fontWeight:800,color:'var(--text)',display:'flex',alignItems:'center'}},'🎯 Forecast Accuracy Report',h(InfoIcon,{articleKey:'fcst_accuracy_guide'})),
          div({style:{fontSize:'8px',color:'var(--text3)',marginTop:2}},'Backtest each model against completed actuals. Lower MAPE = more accurate. Green <5% · Yellow 5-8% · Red >8%.')),
        headerTabs||null,
        results&&h(ReportExportMenu,{title:'Forecast Accuracy',filename:'ForecastAccuracy_'+curP.l.replace(/\s/g,'_')+'_'+new Date().toISOString().slice(0,10),getExportData:getAccuracyExport}),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onClose},'✕')
      ),

      // ── Controls ───────────────────────────────────────────────────
      div({style:{padding:'8px 16px',borderBottom:'.5px solid var(--bdr)',flexShrink:0,
        background:'var(--surf2)',display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}},
        // Period presets
        div({style:{display:'flex',gap:3,flexWrap:'wrap'}},
          PERIODS.filter(p=>p.id!=='custom').map(p=>btn({key:p.id,className:'btn btn-sm',
            style:{fontSize:'9px',fontWeight:selPeriod===p.id?700:400,
              background:selPeriod===p.id?'rgba(245,188,0,.12)':'transparent',
              color:selPeriod===p.id?'var(--gold)':'var(--text3)',
              borderColor:selPeriod===p.id?'rgba(245,188,0,.4)':'var(--bdr)'},
            onClick:()=>setSelPeriod(p.id)},p.l))),
        btn({className:'btn btn-sm',style:{fontSize:'9px',
          background:selPeriod==='custom'?'rgba(245,188,0,.12)':'transparent',
          color:selPeriod==='custom'?'var(--gold)':'var(--text3)',
          borderColor:selPeriod==='custom'?'rgba(245,188,0,.4)':'var(--bdr)'},
          onClick:()=>setSelPeriod('custom')},'Custom'),
        selPeriod==='custom'&&div({style:{display:'flex',gap:6,alignItems:'center',fontSize:'9px',color:'var(--text3)'}},
          h('input',{type:'date',value:cStart,onChange:e=>setCStart(e.target.value),
            style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'9px',padding:'2px 5px'}}),
          span(null,'to'),
          h('input',{type:'date',value:cEnd,onChange:e=>setCEnd(e.target.value),
            style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)',fontSize:'9px',padding:'2px 5px'}})),
        h('select',{value:selLoc,onChange:e=>setSelLoc(e.target.value),
          style:{background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'9px',padding:'3px 6px',marginLeft:8}},
          h('option',{value:'all'},'All Locations ('+allLocs.length+')'),
          allLocs.map(l=>h('option',{key:l,value:l},sName(l)))),
        div({style:{marginLeft:'auto',display:'flex',gap:8,alignItems:'center'}},
          running&&btn({className:'btn btn-sm',style:{color:'var(--crit)',borderColor:'rgba(244,63,94,.3)'},
            // #dispatch11 — cancelRef.current=true alone only stops the chunk loop on its
            // NEXT iteration check; it does nothing if the loop hasn't started yet or has
            // already thrown (exactly what the dateKey TDZ bug did — the throw happened
            // before the loop, so this button was a no-op against that specific hang).
            // setRunning(false) directly so Cancel always unwedges the panel immediately,
            // matching cancelDistrict's pattern above (line 2630).
            onClick:()=>{cancelRef.current=true;setRunning(false);}},'✕ Cancel'),
          btn({className:'btn btn-sm btn-a',style:{fontWeight:700,fontSize:'10px',padding:'4px 14px'},
            disabled:running,
            onClick:running?null:runBacktest},
            running?'Running...':'▶ Run Backtest'))
      ),

      // ── Progress bar ───────────────────────────────────────────────
      running&&div({style:{flexShrink:0,padding:'6px 16px',background:'rgba(245,188,0,.04)',borderBottom:'.5px solid var(--bdr)'}},
        div({style:{display:'flex',justifyContent:'space-between',fontSize:'8px',color:'var(--text3)',marginBottom:4}},
          span(null,'Computing '+curP.l+' backtest…'),
          span(null,prog+' / '+tot+' records'+(tot>0?' ('+Math.round(prog/tot*100)+'%)':''))),
        div({style:{height:4,background:'var(--surf3)',borderRadius:2,overflow:'hidden'}},
          div({style:{height:'100%',background:'var(--gold)',borderRadius:2,width:(tot>0?(prog/tot*100):0)+'%',transition:'width .15s'}}))
      ),

      // ── Results ─────────────────────────────────────────────────────
      !results&&!running&&div({style:{flex:1,display:'flex',alignItems:'center',justifyContent:'center',flexDirection:'column',gap:12,color:'var(--text3)'}},
        div({style:{fontSize:40}},'📊'),
        div({style:{fontSize:'13px',fontWeight:600,color:'var(--text)'}},'Select a period and run the backtest'),
        div({style:{fontSize:'10px',textAlign:'center',maxWidth:400,lineHeight:1.6}},'The backtest computes each model\'s accuracy against completed actuals in the selected period. Longer periods provide more reliable MAPE estimates but take more time to compute.')),

      results&&div({style:{flex:1,overflowY:'auto',padding:'0 0 24px'}},

        // ── District summary cards ───────────────────────────────────
        div({style:{display:'flex',gap:8,padding:'10px 16px',borderBottom:'.5px solid var(--bdr)',flexWrap:'wrap',background:'var(--surf2)'}},
          ...[
            {label:'Best Model (District)',val:results.dist.best,col:'var(--gold)',bg:'rgba(245,188,0,.06)'},
            {label:'AI Forecast MAPE',    val:mapeFmt(results.dist.ai),  col:mapeCol(results.dist.ai),   bg:results.dist.ai<5?'rgba(16,185,129,.06)':results.dist.ai<8?'rgba(245,158,11,.06)':'rgba(239,68,68,.06)'},
            {label:'LY Adjusted MAPE',    val:mapeFmt(results.dist.ly),  col:mapeCol(results.dist.ly),   bg:'var(--surf2)'},
            {label:'Blend MAPE',          val:mapeFmt(results.dist.blend),col:mapeCol(results.dist.blend),bg:'var(--surf2)'},
            results.dist.simple!=null&&{label:'Simple MAPE',val:mapeFmt(results.dist.simple),col:mapeCol(results.dist.simple),bg:'rgba(45,212,191,.05)',sub:'vs AI: '+(results.dist.ai!=null&&results.dist.simple!=null?(results.dist.simple-results.dist.ai>0?'+':'')+((results.dist.simple-results.dist.ai)).toFixed(1)+'pp':'—')},
            results.dist.di!=null&&{label:'Dialed-In MAPE',val:mapeFmt(results.dist.di),col:mapeCol(results.dist.di),bg:'rgba(245,188,0,.04)'},
            results.dist.qsr!=null&&{label:'Sched Proj MAPE (LifeLenz)',val:mapeFmt(results.dist.qsr),col:mapeCol(results.dist.qsr),bg:'rgba(148,163,184,.04)',sub:'vs Meridian AI: '+(results.dist.ai!=null&&results.dist.qsr!=null?(results.dist.qsr-results.dist.ai>0?'+':'')+((results.dist.qsr-results.dist.ai)).toFixed(1)+'pp':'—')},
            {label:'Period / Records',val:results.periodLabel,sub:results.rangeLabel+' · '+results.totalDays.toLocaleString()+' days',col:'#a5b4fc',bg:'rgba(165,180,252,.04)'},
          ].filter(Boolean).map((k,i)=>div({key:i,style:{flex:'1 1 130px',minWidth:120,background:k.bg,border:'.5px solid var(--bdr)',borderRadius:6,padding:'7px 10px'}},
            div({style:{fontSize:'8px',textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',marginBottom:3}},k.label),
            div({style:{fontSize:'14px',fontWeight:800,fontFamily:'var(--mono)',color:k.col}},k.val),
            k.sub&&div({style:{fontSize:'8px',color:'var(--text3)',marginTop:1}},k.sub)))
        ),

        // ── Bar chart ───────────────────────────────────────────────
        div({style:{padding:'10px 16px 4px',borderBottom:'.5px solid var(--bdr)'}},
          div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px',marginBottom:6}},'MAPE by Store — Sorted Best to Worst (AI Forecast) · Horizontal guides at 5% and 10%'),
          renderChart()
        ),

        // ── Detail table ─────────────────────────────────────────────
        div({style:{padding:'0 0 8px'}},
          div({style:{padding:'6px 16px',fontSize:'8px',color:'var(--text3)',display:'flex',gap:12,alignItems:'center',borderBottom:'.5px solid var(--bdr)',background:'var(--surf2)'}},
            span({style:{fontWeight:700,color:'var(--text)'}},sorted.length+' locations'),
            span(null,'Click column headers to sort · Best model per row highlighted in gold'),
            div({style:{marginLeft:'auto',display:'flex',gap:6}},
              span(null,'Sort by:'),
              ...[['ai','AI'],['ly','LY Adj'],['blend','Blend'],['simple','Simple'],['di','DI'],['qsr','Sched']].map(([k,l])=>
                span({key:k,style:{cursor:'pointer',fontWeight:sortCol===k?700:400,
                  color:sortCol===k?'var(--gold)':'var(--text3)',padding:'0 4px'},
                  onClick:()=>setSortCol(k)},l))
            )
          ),
          h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9px'}},
            h('thead',null,h('tr',null,
              th({style:{...thS,textAlign:'left',paddingLeft:16}},'Store'),
              th({style:{...thS,textAlign:'center'}},'Days'),
              ...MODELS.map(m=>th({key:m.key,style:{...thS,color:sortCol===m.key?m.col:'var(--text3)'},
                onClick:()=>setSortCol(m.key)},m.label+' ▾')),
              th({style:{...thS,color:sortCol==='qsr'?'#94a3b8':'var(--text3)',cursor:'pointer'},
                title:'Scheduled Projection (LifeLenz) — sales forecast derived from GM-scheduled labor hours, pulled into QSRSoft DAR',
                onClick:()=>setSortCol('qsr')},'Sched Proj ▾'),
              th({style:{...thS,textAlign:'center',color:'var(--gold)'}},'Best Model')
            )),
            h('tbody',null, sorted.map((loc,i)=>{
              const s=results.byStore[String(loc)];if(!s) return null;
              const nm=sName(String(loc));
              const vals={ly:s.lyMape,ai:s.aiMape,blend:s.blendMape,simple:s.simpleMape,di:s.diMape};
              return tr({key:loc,style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
                td({style:{padding:'5px 8px 5px 16px',fontWeight:600,color:'var(--gold)'}},''+nm),
                td({style:{padding:'5px 8px',textAlign:'center',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},''+s.dayCount),
                ...MODELS.map(m=>{
                  const v=vals[m.key];
                  const isBest=s.best===m.label;
                  // Model-used badge — AI Forecast column only (v4.195).
                  // Previously this column gave zero indication when a
                  // store's assignment routed through AE or EWMA's
                  // short-circuit in forecastDay rather than the standard
                  // DOW-trend composite; both silently looked identical here.
                  // Omitted for plain 'dow' (the unlabeled default) so the
                  // common case stays visually quiet.
                  const modelBadge = (m.key==='ai'&&s.aiModelUsed&&s.aiModelUsed!=='dow')
                    ? span({title:'AI Forecast for this store was produced by: '+(MODEL_CODE_LABELS[s.aiModelUsed]||s.aiModelUsed),
                        style:{fontSize:'6.5px',marginLeft:3,padding:'1px 3px',borderRadius:3,
                        background:'rgba(129,140,248,.18)',color:'#a5b4fc',fontWeight:700,verticalAlign:'middle'}},
                        s.aiModelUsed==='ae'?'🤖':s.aiModelUsed==='ewma'?'📈':s.aiModelUsed.toUpperCase())
                    : null;
                  return td({key:m.key,style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:isBest?800:400,
                    color:isBest?m.col:mapeCol(v),
                    background:isBest?m.col+'11':'transparent'}},
                    v!=null?h('span',null,mapeFmt(v),isBest&&h('sup',{style:{fontSize:'7px',marginLeft:2}},'★'),modelBadge):h('span',{style:{color:'var(--text3)'}},m.key==='di'?'Not calibrated':'—'));
                }),
                td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:mapeCol(s.qsrMape)}},
                  s.qsrMape!=null?mapeFmt(s.qsrMape):h('span',{style:{color:'var(--text3)'}},'—')),
                td({style:{padding:'5px 8px',textAlign:'center',fontWeight:700,fontSize:'8px',color:'var(--gold)'}},''+s.best)
              );
            }))
          )
        ),

        // ── Day-of-Week accuracy breakdown ───────────────────────────
        div({style:{borderTop:'.5px solid var(--bdr)'}},
          div({style:{padding:'8px 16px',display:'flex',alignItems:'center',gap:8,cursor:'pointer',background:'var(--surf2)'},
            onClick:()=>setExpandDow(v=>!v)},
            span({style:{fontSize:'9px',fontWeight:700,color:'var(--text)'}},(expandDow?'▲':'▶')+' Day-of-Week Accuracy Breakdown'),
            span({style:{fontSize:'8px',color:'var(--text3)'}},'Which model performs best for each day of the week — district-wide')),
          expandDow&&div({style:{overflowX:'auto'}},
            h('table',{style:{width:'max-content',minWidth:'100%',borderCollapse:'collapse',fontSize:'9px'}},
              h('thead',null,h('tr',null,
                th({style:{...thS,textAlign:'left',paddingLeft:16}},'Day'),
                ...MODELS.slice(0,3).map(m=>th({key:m.key,style:{...thS,color:m.col}},m.label)),
                th({style:{...thS,textAlign:'center',color:'var(--gold)'}},'Best')
              )),
              h('tbody',null, results.dowBest.map((dw,i)=>{
                const bestCol=dw.best==='AI'?'#60a5fa':dw.best==='LY'?'#94a3b8':dw.best==='Blend'?'#34d399':'var(--text)';
                return tr({key:i,style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
                  td({style:{padding:'5px 8px 5px 16px',fontWeight:600,color:'var(--text)'}},''+DOW_NAMES[dw.dow]),
                  ...['ly','ai','blend'].map(k=>td({key:k,style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',
                    color:mapeCol(dw[k]),fontWeight:dw.best===(k==='ly'?'LY':k==='ai'?'AI':'Blend')?700:400}},mapeFmt(dw[k]))),
                  td({style:{padding:'5px 8px',textAlign:'center',fontWeight:700,color:bestCol}},''+dw.best)
                );
              }))
            )
          )
        ),

        // ── Weekly / Daily Breakdown (Phase A, dispatch #106) ─────────
        // Additive to the period-aggregate MAPE view above — a week-by-week, day-by-day
        // Forecast/Actual/Variance table anchored on settings.weekStartDay (3=Wed, McDonald's
        // standard), matching LifeLenz's own native Forecast Accuracy Analysis screen shape.
        // "Forecast" here is the AI Forecast model (the panel's flagship column above), summed
        // across every selected location for 'All Locations' — dollar-weighted, not an average
        // of per-day percentages.
        div({style:{borderTop:'.5px solid var(--bdr)'}},
          div({style:{padding:'8px 16px',display:'flex',alignItems:'center',gap:8,cursor:'pointer',background:'var(--surf2)'},
            onClick:()=>setExpandWeekly(v=>!v)},
            span({style:{fontSize:'9px',fontWeight:700,color:'var(--text)'}},(expandWeekly?'▲':'▶')+' Weekly / Daily Breakdown'),
            span({style:{fontSize:'8px',color:'var(--text3)'}},
              'Forecast vs Actual, day by day, grouped into '+DOW_NAMES[settings.weekStartDay??3]+'-start weeks — AI Forecast model')),
          expandWeekly&&(()=>{
            const weeklyGroups=groupForecastDaysByWeek(results.dailyRows,settings.weekStartDay??3);
            if(!weeklyGroups.length) return div({style:{padding:'10px 16px',fontSize:'9px',color:'var(--text3)'}},
              'No completed days with both a forecast and an actual in this period.');
            return div({style:{overflowX:'auto'}},
              h('table',{style:{width:'max-content',minWidth:'100%',borderCollapse:'collapse',fontSize:'9px'}},
                h('thead',null,h('tr',null,
                  th({style:{...thS,textAlign:'left',paddingLeft:16}},'Date'),
                  th({style:{...thS,textAlign:'left'}},'Day'),
                  th({style:{...thS}},'Forecast'),
                  th({style:{...thS}},'Actual'),
                  th({style:{...thS}},'Variance $'),
                  th({style:{...thS}},'Variance %'),
                  th({style:{...thS,textAlign:'center'}},'Locs')
                )),
                h('tbody',null, weeklyGroups.flatMap((g,gi)=>[
                  tr({key:'wk'+gi,style:{background:'var(--surf3)'}},
                    td({colSpan:2,style:{padding:'5px 8px 5px 16px',fontWeight:700,color:'var(--text)'}},
                      'Week of '+g.weekStart.toLocaleDateString('en-US',{month:'short',day:'numeric'})+'–'+g.weekEnd.toLocaleDateString('en-US',{month:'short',day:'numeric'})),
                    td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:'var(--text)'}},f$(g.wkForecast)),
                    td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:'var(--text)'}},f$(g.wkActual)),
                    td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:mapeCol(g.wkVariancePct!=null?Math.abs(g.wkVariancePct):null)}},f$(Math.abs(g.wkVariance))+(g.wkVariance>=0?' over':' under')),
                    td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:mapeCol(g.wkVariancePct!=null?Math.abs(g.wkVariancePct):null)}},g.wkVariancePct!=null?(g.wkVariancePct>=0?'+':'')+g.wkVariancePct.toFixed(1)+'%':'—'),
                    td({style:{padding:'5px 8px',textAlign:'center',color:'var(--text3)',fontSize:'8px'}},'')
                  ),
                  // No zebra background here (unlike sibling tables above) — CLAUDE.md's rule
                  // against a new hardcoded white-alpha background + #296's ratcheting ceiling
                  // test (light-mode-white-alpha.test.js) block a fresh literal site, and no
                  // token-based zebra alternative exists yet in this codebase; the borderBottom
                  // already separates rows without it.
                  ...g.days.map((d,di)=>tr({key:'d'+gi+'_'+di,style:{borderBottom:'.5px solid var(--bdr)'}},
                    td({style:{padding:'4px 8px 4px 16px',color:'var(--text2)'}},d.date.toLocaleDateString('en-US',{month:'short',day:'numeric'})),
                    td({style:{padding:'4px 8px',color:'var(--text3)'}},DOW_NAMES[d.dow]),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)'}},f$(d.forecast)),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text2)'}},f$(d.actual)),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:mapeCol(d.variancePct!=null?Math.abs(d.variancePct):null)}},f$(Math.abs(d.variance))+(d.variance>=0?' over':' under')),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:mapeCol(d.variancePct!=null?Math.abs(d.variancePct):null)}},d.variancePct!=null?(d.variancePct>=0?'+':'')+d.variancePct.toFixed(1)+'%':'—'),
                    td({style:{padding:'4px 8px',textAlign:'center',fontFamily:'var(--mono)',color:'var(--text3)',fontSize:'8px'}},''+d.n)
                  ))
                ]))
              )
            );
          })()
        )
      )
    )
  );
}

// OPS METRICS ANOMALY CROSS-CHECK  (v172)
// For each untagged anomaly, compare that day's operational metrics
// against the store's DOW historical baseline to identify likely causes.
// Returns signals (metric deviations) + a conclusion (ops vs external).
// Auto-first (data-integrity sweep signature #2): both the day's own values and the DOW
// baseline route through engine/metric-source.js instead of reading ds.ctrlRows/opsRows/
// laborRows directly — was manual-only, so a recent auto/emailed-only day (or its whole
// DOW baseline sample) would silently read as "no data" here.
function computeOpsAnalysis(row, ds) {
  if(!ds||!row) return null;
  const loc = String(row.loc||'');
  const dt  = row.date instanceof Date ? row.date : new Date(row.date);
  const dow = dt.getDay();

  // ── Fetch the specific day's values ───────────────────────────────────
  const dayLabor  = metricDaily(ds, loc, dt, 'laborPct');
  const dayTpph   = metricDaily(ds, loc, dt, 'tpph');
  const dayAvn    = metricDaily(ds, loc, dt, 'actVsNeed');
  const dayActHrs = metricDaily(ds, loc, dt, 'actHrs');
  const dayOepe   = metricDaily(ds, loc, dt, 'oepe');
  const dayKvsu   = metricDaily(ds, loc, dt, 'kvsHealthy');

  const hasAnyData = dayLabor || dayTpph || dayOepe || dayActHrs || dayAvn != null;
  if(!hasAnyData) return {
    signals:[], conclusion:'No operational records found for this date.',
    conclusionType:'nodata', peerCount:0,
    note:'Load Shift Manager Summary covering this period for ops context.'
  };

  // ── DOW baselines (trimmed mean, data before this date) ──────────────
  const peerRange = {s:new Date('2000-01-01'), e:addD(dt,-1)};
  const laborSeries  = metricSeries(ds, loc, peerRange, 'laborPct');
  const tpphSeries    = metricSeries(ds, loc, peerRange, 'tpph');
  const actHrsSeries  = metricSeries(ds, loc, peerRange, 'actHrs');
  const oepeSeries     = metricSeries(ds, loc, peerRange, 'oepe');
  const kvsSeries      = metricSeries(ds, loc, peerRange, 'kvsHealthy');
  const dowKeys = series => Object.keys(series).filter(dk=>new Date(dk+'T12:00:00').getDay()===dow);
  const laborDow = dowKeys(laborSeries), tpphDow = dowKeys(tpphSeries);
  const peerCount = Math.max(laborDow.length, tpphDow.length);

  const trim = (keys,series) => {
    const v = keys.map(k=>series[k]).filter(v=>v!=null&&v>0).sort((a,b)=>a-b);
    if(!v.length) return null;
    if(v.length < 4) return v.reduce((a,b)=>a+b)/v.length;
    const cut = Math.max(1,Math.floor(v.length*.10));
    const t = v.slice(cut, v.length-cut);
    return t.reduce((a,b)=>a+b)/t.length;
  };

  const bl_labor  = trim(laborDow, laborSeries);
  const bl_tpph   = trim(tpphDow, tpphSeries);
  const bl_actHrs = trim(dowKeys(actHrsSeries), actHrsSeries);
  const bl_oepe   = trim(dowKeys(oepeSeries), oepeSeries);
  const bl_kvsu   = trim(dowKeys(kvsSeries), kvsSeries);

  const dev = (d,b) => b>0 ? (d-b)/b : null;

  // ── KEY INSIGHT: ops metrics are DEMAND-DRIVEN ────────────────────────
  // OEPE/TPPH/Labor% are heavily influenced by sales volume.
  // On busy days, OEPE naturally worsens (more cars). On slow days it improves.
  // So the DIRECTION of the sales variance fundamentally changes how we
  // interpret each metric signal:
  //   • OEPE slower on a DOWN day  → genuine ops issue (no demand excuse)
  //   • OEPE slower on an UP day   → likely demand pressure (expected), only
  //                                   flag if extremely worse than sales delta
  //   • TPPH below baseline on DOWN day → real throughput problem (idle crew)
  //   • Act Hours below baseline   → direction-independent capacity signal
  const isDown = (row.varPct||0) < -4;  // meaningful negative variance
  const isUp   = (row.varPct||0) >  4;  // meaningful positive variance
  const salesDelta = Math.abs(row.varPct||0) / 100; // fractional sales shift

  const signals = [];
  const addSig = (metric,icon,dayVal,blVal,direction,impact,note) =>
    signals.push({metric,icon,dayVal,blVal,direction,impact,note});

  // ── OEPE ─────────────────────────────────────────────────────────────
  if(dayOepe && bl_oepe) {
    const d = dev(dayOepe, bl_oepe);
    if(d != null) {
      if(isDown && d > 0.10) {
        // Slow OEPE on a SLOW day = red flag — no volume excuse
        addSig('OEPE','⏱', Math.round(dayOepe)+'s', Math.round(bl_oepe)+'s', 'slow','negative',
          'Service was '+(d*100).toFixed(2)+'% slower than baseline on a below-average sales day — with fewer cars in line, OEPE should be faster. This suggests an equipment issue, staffing problem, or operational disruption independent of demand.');
      } else if(isDown && d < -0.12) {
        // Fast OEPE on a slow day — expected, but note it
        addSig('OEPE','⏱', Math.round(dayOepe)+'s', Math.round(bl_oepe)+'s', 'fast','informational',
          'Faster-than-normal service on a slow day — expected behavior with less demand pressure. Not a contributing factor.');
      } else if(isUp && d > 0.30) {
        // Extremely slow OEPE on a busy day — beyond what volume explains
        const expectedSlowdown = salesDelta * 0.40; // rough expected: 40% of sales delta
        if(d > expectedSlowdown + 0.15) {
          addSig('OEPE','⏱', Math.round(dayOepe)+'s', Math.round(bl_oepe)+'s', 'slow','warning',
            'Service '+(d*100).toFixed(2)+'% slower on a +'+(row.varPct||0).toFixed(2)+'% sales day — slowdown exceeds what volume alone explains. Possible operational bottleneck on top of demand pressure.');
        }
      }
      // Moderate OEPE slowdown on a busy day = expected/demand-driven → no signal
    }
  }

  // ── TPPH ──────────────────────────────────────────────────────────────
  if(dayTpph && bl_tpph) {
    const d = dev(dayTpph, bl_tpph);
    if(d != null) {
      if(isDown && d < -0.12) {
        // Low TPPH on a slow day = real problem — no volume to blame
        addSig('TPPH','📉', dayTpph.toFixed(1), bl_tpph.toFixed(1), 'low','negative',
          'Transaction rate '+(Math.abs(d)*100).toFixed(2)+'% below baseline despite lower-than-normal sales volume — throughput should be at least normal on a quiet day. Suggests crew efficiency or execution issue.');
      } else if(isUp && d > 0.12) {
        addSig('TPPH','📈', dayTpph.toFixed(1), bl_tpph.toFixed(1), 'high','positive',
          'Above-average throughput on a busy day — strong crew execution handled elevated volume efficiently.');
      } else if(isDown && d > 0.12) {
        addSig('TPPH','📈', dayTpph.toFixed(1), bl_tpph.toFixed(1), 'high','informational',
          'Higher throughput on a slow day — expected with less demand pressure. Normal.');
      }
    }
  }

  // ── Labor % ───────────────────────────────────────────────────────────
  if(dayLabor && bl_labor) {
    const diff = dayLabor - bl_labor;
    if(isDown && diff > 0.04) {
      // High labor% on a slow day = cost problem (labor fixed cost shows in lean revenue)
      addSig('Labor %','👥', (dayLabor*100).toFixed(2)+'%', (bl_labor*100).toFixed(2)+'%', 'over','cost',
        'Labor '+(diff*100).toFixed(1)+'pp above baseline on a below-average sales day — fixed labor costs are amplified when revenue is low. This compounds the financial impact of the sales shortfall.');
    } else if(diff < -0.04 && isDown) {
      // Low labor% on a slow day — could be aggressive cut or reduced hours
      addSig('Labor %','👥', (dayLabor*100).toFixed(2)+'%', (bl_labor*100).toFixed(2)+'%', 'under','informational',
        'Labor % below baseline on a slow day — may reflect appropriate staffing cuts or reduced operating hours.');
    } else if(isUp && diff > 0.05) {
      // High labor% on a big day — possibly not enough people to handle volume efficiently
      addSig('Labor %','👥', (dayLabor*100).toFixed(2)+'%', (bl_labor*100).toFixed(2)+'%', 'over','warning',
        'Labor cost elevated even on a strong sales day — crew may not have scaled to volume efficiently.');
    }
  }

  // ── Act Hours (most reliable direction-independent signal) ───────────
  if(dayActHrs && bl_actHrs) {
    const d = dev(dayActHrs, bl_actHrs);
    if(d != null && d < -0.28) {
      addSig('Act Hours','⏰', dayActHrs.toFixed(1)+' hrs', bl_actHrs.toFixed(1)+' hrs', 'low','negative',
        'Significantly fewer hours worked than typical for any '+ DOW_BASE[dow]+ ' — store likely operated reduced hours, had a late open, early close, or staffing emergency. This is a strong direct explanation for any sales shortfall.');
    } else if(d != null && d > 0.20 && isDown) {
      // Lots of hours on a slow day = overstaffed
      addSig('Act Hours','⏰', dayActHrs.toFixed(1)+' hrs', bl_actHrs.toFixed(1)+' hrs', 'high','cost',
        'More hours than typical on a below-average sales day — overstaffing amplifies the cost of a slow day.');
    }
  }

  // ── Act vs Need ───────────────────────────────────────────────────────
  if(dayAvn != null) {
    if(dayAvn < -80 && isDown) {
      // Short-staffed on a slow day = real issue
      addSig('Act vs Need','⚠️', dayAvn.toFixed(0)+' hrs', '0 target', 'short','negative',
        Math.abs(dayAvn).toFixed(0)+' hrs below scheduled need on a slow day — severe understaffing even when traffic was low suggests a staffing failure (call-outs, no-shows) that would have constrained the store\'s ability to serve customers.');
    } else if(dayAvn < -80 && isUp) {
      addSig('Act vs Need','⚠️', dayAvn.toFixed(0)+' hrs', '0 target', 'short','warning',
        Math.abs(dayAvn).toFixed(0)+' hrs below need on a BUSY day — the store may have been constrained from serving the volume available, limiting the sales upside.');
    } else if(dayAvn > 120) {
      addSig('Act vs Need','💰', '+'+dayAvn.toFixed(0)+' hrs', '0 target', 'over','cost',
        dayAvn.toFixed(0)+' hrs above scheduled need — significant excess labor cost.');
    }
  }

  // ── KVS Healthy Usage ─────────────────────────────────────────────────
  if(dayKvsu && bl_kvsu) {
    const d = dev(dayKvsu, bl_kvsu);
    if(d != null && d < -0.15) {
      addSig('KVS Usage','📺', (dayKvsu*100).toFixed(2)+'%', (bl_kvsu*100).toFixed(2)+'%', 'low','negative',
        'KVS healthy usage '+(Math.abs(d)*100).toFixed(2)+'% below typical — possible system issue or process breakdown. On a '+(isDown?'slow':'busy')+' day this '+(isDown?'amplifies any ops-related sales drag':'may have constrained throughput')+' .');
    }
  }

  // ── Conclusion ────────────────────────────────────────────────────────
  const neg = signals.filter(s=>s.impact==='negative');
  const pos = signals.filter(s=>s.impact==='positive');
  const inf = signals.filter(s=>s.impact==='informational');

  let conclusion, conclusionType, suggestedTag;
  if(neg.length === 0 && signals.filter(s=>s.impact!=='informational').length === 0) {
    if(isDown) {
      conclusion = 'No operational anomalies detected on a below-average sales day. Operational metrics were within normal range — the sales '+(row.varPct).toFixed(2)+'% deviation is consistent with an external factor (weather, local event, road closure, competitor promotion, or other traffic driver).';
    } else {
      conclusion = 'No operational red flags on this above-average sales day. Strong results with clean ops likely reflect external demand lift (local event, competitor closure, weather, promotional traffic).';
    }
    conclusionType = 'external';
    suggestedTag   = isDown ? 'weather / local event / tech issue / competitor' : 'local event / promotion / competitor closure';
  } else if(neg.length >= 2) {
    conclusion = 'Multiple operational issues on this date. The sales '+(row.varPct>=0?'performance':'shortfall')+' appears partially or fully ops-driven. Review staffing records and GM notes before tagging as an external event.';
    conclusionType = 'ops';
    suggestedTag   = 'ops issue — review with GM';
  } else if(neg.length === 1) {
    conclusion = ''+neg[0].metric+' was outside normal range. This may be a contributing factor to the sales variance. Consider whether it alone explains the deviation or if an external event also played a role.';
    conclusionType = 'mixed';
    suggestedTag   = 'mixed — partial ops factor';
  } else {
    conclusion = 'Positive operational signals on this date. '+(isUp?'Sales outperformance may be supported by strong crew execution.':'Worth noting the operational context.');
    conclusionType = 'positive';
    suggestedTag   = 'strong execution / note for record';
  }

  const peerKB = getKB(loc);  // merged: constant STORE_KB + any user edits
  return { signals, conclusion, conclusionType, suggestedTag, peerCount,
    hasOpsIssue: neg.length > 0,
    kbNote: peerKB.notes || null,
    kbTags: peerKB.tags || [] };
}

function AIBacktestScanner({stores, ds, settings, userEvents, onTagEvent}) {
  const [scanning,  setScanning]  = React.useState(false);
  // Load cached results from localStorage on mount
  const [results,   setResults]   = React.useState(()=>{
    try{
      const s=localStorage.getItem('mf_backtest_results');
      if(!s) return null;
      const parsed=JSON.parse(s,(_,v)=>typeof v==='string'&&/^\d{4}-/.test(v)?new Date(v):v);
      // CRITICAL: The JSON reviver above converts dKeyStr ('2026-04-15') → Date object.
      // This breaks tag lookups since events are stored with ISO string keys.
      // Post-process: ensure dKeyStr is always an ISO date string.
      if(parsed&&typeof parsed==='object'){
        for(const loc of Object.keys(parsed)){
          if(!Array.isArray(parsed[loc])) continue;
          for(const row of parsed[loc]){
            if(row.dKeyStr instanceof Date) row.dKeyStr=dKey(row.dKeyStr);
            else if(!row.dKeyStr&&row.date instanceof Date) row.dKeyStr=dKey(row.date);
          }
        }
      }
      return parsed;
    }catch{return null;}
  });
  const [progress,  setProgress]  = React.useState(0);
  const [selLoc,    setSelLoc]    = React.useState('all');
  const [sortBy,    setSortBy]    = React.useState('variance'); // 'variance' | 'date'
  const [tagPick,   setTagPick]   = React.useState(null);
  const [showHols,  setShowHols]  = React.useState(true);  // show/hide auto-tagged holidays
  const [tagFilter, setTagFilter] = React.useState('all'); // 'all'|'untagged'|'tagged'
  const [tagStores, setTagStores] = React.useState({}); // {rowKey: [loc,...]} selected stores per row
  const [threshold, setThreshold] = React.useState(8);    // % variance threshold
  const [aiResult,  setAiResult]  = React.useState({});   // loc+date → ai text
  const [aiLoading, setAiLoading] = React.useState({});
  // ── Batch AI scan state ─────────────────────────────────────────────────
  const [batchScanning, setBatchScanning] = React.useState(false);
  const [batchProg,     setBatchProg]     = React.useState({done:0,total:0,tagged:0,found:0});
  const [expandedTag,   setExpandedTag]   = React.useState(null); // key for expanded tag detail
  const [showEventEntry,setShowEventEntry] = React.useState(false);
  const [showEventRegistry,setShowEventRegistry] = React.useState(false); // manual event entry modal
  const cancelBatchRef = React.useRef(false);
  const [pendingRegional,setPendingRegional]=React.useState([]); // regional events awaiting review
  const [showRegional,setShowRegional]=React.useState(false);
  const [tagSelected,  setTagSelected]  = React.useState([]); // multi-select tag keys for open picker
  const [tagCustomNote,setTagCustomNote]= React.useState(''); // free-text note in tag picker
  const [scanTab,      setScanTab]      = React.useState('all'); // 'all'|'review'|'tagged'|'holidays'|'calendar'
  const [calMonth,     setCalMonth]     = React.useState(null); // null = auto most-recent
  const [opsOpen,      setOpsOpen]      = React.useState(new Set()); // keys with ops analysis visible
  const toggleOps = React.useCallback(k=>setOpsOpen(prev=>{const n=new Set(prev);n.has(k)?n.delete(k):n.add(k);return n;}),[]);
  const [filtersOpen,  setFiltersOpen]  = React.useState(false);  // unified filter panel
  const [dowFilter,    setDowFilter]    = React.useState([]);      // [] = all DOWs; else [0,1,2...] subset
  const DOW_LABELS = ['Su','Mo','Tu','We','Th','Fr','Sa'];
  const DOW_FULL   = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  // Reset tag selections when a new row is opened for tagging
  React.useEffect(()=>{setTagSelected([]);setTagCustomNote('');},[tagPick]);
  // ── Shared web-search helper ──────────────────────────────────────────────
  // Routed through sage-chat (callSageOnce) -- its TOOLS array carries
  // web_search_20260209 server-side, so the multi-turn tool_use/tool_result
  // loop this used to hand-roll against api.anthropic.com directly is now
  // sage-chat's own concern, not this component's. No personal Anthropic key.
  const callClaudeWithSearch = async (prompt, maxTokens=1000) => {
    return await callSageOnce([{role:'user', content:prompt}]);
  };

  // ── Batch AI auto-scan ────────────────────────────────────────────────────
  const lookupAnomalyForBatch = async (row) => {
    if(cancelBatchRef.current) return null;
    const key=row.loc+'_'+(nDK(row.dKeyStr)||row.dateStr);
    // Town/state come from locality.js -- STORE_COORDS has no city/state (that read sent every
    // Florida store to the AI as Oklahoma with city "undefined").
    const place=storeTownState(row.loc);
    const stateStr=place?place.stateName:((INV_ORG_COORDS[row.loc]||{}).state==='FL'?'Florida':'Oklahoma');
    const cityRaw=STORE_NAMES[row.loc]||row.loc;
    const city=place?place.town:(cityRaw.replace(/[^a-zA-Z0-9\s,]/g,'').split('-').pop().trim());
    const dir=row.varPct<0?'UNDER':'OVER';
    const prompt='Investigate McDonald\'s sales anomaly.\n'+
      'Store: '+cityRaw+' ('+city+', '+stateStr+')\n'+
      'Date: '+row.dateStr+' ('+row.dow+')\n'+
      'Sales '+(dir==='UNDER'?'below':'above')+' baseline: $'+Math.round(row.actual).toLocaleString()+
      ' actual vs $'+Math.round(row.forecast).toLocaleString()+' baseline ('+(row.varPct>0?'+':'')+row.varPct.toFixed(1)+'%)\n\n'+
      'Search for what happened near '+city+', '+stateStr+' on '+row.dateStr+'.\n'+
      'Look for: severe weather (ice/snow/tornado/flood/hurricane), road closures, major events (concerts/festivals/fairs),'+
      ' sporting events, construction, power outages, or any factor that would '+(dir==='UNDER'?'reduce':'increase')+' restaurant traffic.\n\n'+
      'Be specific — name the actual event, storm name, or cause if found.\n\n'+
      'Respond ONLY with valid JSON (no markdown, no extra text):\n'+
      '{\n'+
      '  "confidence": 0-100,\n'+
      '  "eventType": "weather|event|closure|construction|sports|road|power|holiday|other",\n'+
      '  "tagLabel": "3-5 word short label e.g. Ice Storm Uri or Thunder Football Game",\n'+
      '  "summary": "2-3 sentence description with specific details about what happened and why it affected traffic",\n'+
      '  "geoRelevant": true|false,\n'+
      '  "autoTag": true|false,\n'+
      '  "broadEvent": true|false,\n'+
      '  "affectedArea": "geographic description e.g. South Central Oklahoma or Florida Panhandle"\n'+
      '}\n\n'+
      'Rules:\n'+
      '- autoTag:true ONLY if confidence>=75 AND geoRelevant AND you found a confirmed specific event\n'+
      '- broadEvent:true if the event was regional (affected multiple cities/counties, not just this one store)\n'+
      '- If no event found, set confidence:<30 and autoTag:false';
    try{
      const text=await callClaudeWithSearch(prompt, 1000);
      if(!text) return null;
      const m=text.match(/\{[\s\S]*\}/);
      if(!m) return null;
      const r=JSON.parse(m[0]);
      setAiResult(prev=>({...prev,[key]:(r.tagLabel?'['+r.tagLabel+']: ':'')+r.summary||'No specific event found.'}));
      return r;
    }catch(e){
      setAiResult(prev=>({...prev,[key]:'AI error: '+e.message}));
      return null;
    }
  };

  const runBatchAIScan = async () => {
    if(!results){alert('Run scan first to detect anomalies.');return;}
    cancelBatchRef.current=false;
    const _uev=(()=>{try{return JSON.parse(localStorage.getItem('mf_events')||'{}');}catch{return {};}})();
    const isT=(loc,dk)=>!!(_uev[loc]&&_uev[loc][dk]);
    const untagged=sortedRows.filter(r=>!isT(r.loc,r.dKeyStr||r.dateStr)&&!r.isHoliday);
    if(!untagged.length){alert('No untagged non-holiday anomalies to scan.');return;}
    const msg='Run AI scan on '+untagged.length+' untagged anomalies?\n\n'+
      '• Already-tagged rows are skipped\n'+
      '• Processing in groups of 3 (~'+Math.ceil(untagged.length/3*1.5/60)+' min estimated)\n'+
      '• Regional events will be queued for your review';
    if(!window.confirm(msg)) return;
    setBatchScanning(true);
    setBatchProg({done:0,total:untagged.length,tagged:0,found:0});
    const regionalQueue=[];
    let tagged=0,found=0;
    for(let i=0;i<untagged.length;i+=3){
      if(cancelBatchRef.current) break;
      const batch=untagged.slice(i,Math.min(i+3,untagged.length));
      const bRes=await Promise.all(batch.map(row=>lookupAnomalyForBatch(row)));
      for(let j=0;j<batch.length;j++){
        const row=batch[j],r=bRes[j];
        if(!r) continue;
        if(r.summary&&r.confidence>20) found++;
        if(r.autoTag&&r.confidence>=75&&r.geoRelevant){
          // Full note: label + complete description, never truncated
          const fullNote=r.tagLabel+': '+r.summary;
          onTagEvent(row.loc,nDK(row.dKeyStr)||row.dateStr,fullNote,r.eventType||'other',
            {aiMatched:true,aiConfidence:r.confidence,tagLabel:r.tagLabel});
          tagged++;
          // If broad regional event, find other stores with same-date anomalies within radius
          if(r.broadEvent){
            const radius=regionalRadius(row.loc);
            const sameDateOthers=Object.entries(results||{}).flatMap(([loc,anoms])=>
              anoms.filter(a=>a.dKeyStr===row.dKeyStr&&loc!==row.loc&&a.flag===row.flag)
                .map(a=>({...a,loc}))
            );
            const nearby=sameDateOthers.map(other=>{
              const dist=storeDistance(row.loc,other.loc);
              const alreadyTagged=isT(other.loc,other.dKeyStr||other.dateStr);
              return{...other,dist,alreadyTagged};
            }).filter(o=>o.dist<=radius&&!o.alreadyTagged);
            if(nearby.length>0){
              regionalQueue.push({
                event:r,primaryRow:row,candidates:nearby.sort((a,b)=>a.dist-b.dist),
                tagLabel:r.tagLabel,fullNote
              });
            }
          }
        }
      }
      setBatchProg({done:Math.min(i+3,untagged.length),total:untagged.length,tagged,found});
      if(i+3<untagged.length) await new Promise(res=>setTimeout(res,1500));
    }
    setBatchScanning(false);
    if(regionalQueue.length>0){
      setPendingRegional(regionalQueue);
      setShowRegional(true);
    }
  };

  // ── HTML Presentation Export ────────────────────────────────────────────
  const exportHTMLReport = () => {
    if(!results) return;
    const uev=(()=>{try{return JSON.parse(localStorage.getItem('mf_events')||'{}');}catch{return {};}})();
    const allRows=Object.entries(results).flatMap(([loc,anoms])=>anoms.map(r=>({...r,loc})));
    const tagged=allRows.filter(r=>uev[r.loc]&&uev[r.loc][r.dKeyStr||r.dateStr]);
    const aiTaggedCt=tagged.filter(r=>(uev[r.loc]&&uev[r.loc][r.dKeyStr||r.dateStr]||{}).aiMatched).length;
    const manualCt=tagged.filter(r=>!(uev[r.loc]&&uev[r.loc][r.dKeyStr||r.dateStr]||{}).aiMatched).length;
    const vc=p=>p>0?'#10b981':'#ef4444';
    const rowH=r=>{
      const tag=uev[r.loc]&&uev[r.loc][r.dKeyStr||r.dateStr];
      const name=sName(r.loc);
      const tagCell=tag
        ?`<span style="display:inline-block;padding:2px 8px;border-radius:4px;font-size:9px;font-weight:700;background:${tag.aiMatched?'rgba(96,165,250,.15)':'rgba(16,185,129,.15)'};color:${tag.aiMatched?'#60a5fa':'#10b981'};border:.5px solid ${tag.aiMatched?'rgba(96,165,250,.4)':'rgba(16,185,129,.4)'};">${tag.aiMatched?'AI Matched':'Manual'} — ${tag.label||''} ${tag.aiMatched?'('+tag.aiConfidence+'%)':''}</span>${tag.note?'<br><span style="font-size:8px;color:#94a3b8;">'+tag.note+'</span>':''}`
        :'<span style="color:#475569;font-size:9px;">Untagged</span>';
      return `<tr style="border-bottom:.5px solid rgba(255,255,255,.05)${r.isHoliday?';background:rgba(165,180,252,.04)':''}"><td style="padding:5px 10px;font-weight:600;color:#f5bc00;white-space:nowrap;">${name}</td><td style="padding:5px 10px;white-space:nowrap;">${r.dateStr}</td><td style="padding:5px 10px;color:#94a3b8;">${r.dow}</td><td style="padding:5px 10px;text-align:right;font-family:monospace;">${'$'+Math.round(r.actual).toLocaleString()}</td><td style="padding:5px 10px;text-align:right;font-family:monospace;color:#475569;">${'$'+Math.round(r.forecast).toLocaleString()}</td><td style="padding:5px 10px;text-align:right;font-family:monospace;font-weight:700;color:${vc(r.varPct)};">${(r.varPct>0?'+':'')+r.varPct.toFixed(2)+'%'}</td><td style="padding:5px 10px;">${tagCell}</td></tr>`;
    };
    const minDate=allRows.reduce((a,r)=>r.date<a?r.date:a,allRows[0]?.date||new Date());
    const maxDate=allRows.reduce((a,r)=>r.date>a?r.date:a,allRows[0]?.date||new Date());
    const spanLabel=allRows.length?minDate.toLocaleDateString('en-US',{month:'short',year:'numeric'})+' - '+maxDate.toLocaleDateString('en-US',{month:'short',year:'numeric'}):'';
    const html='<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Meridian - Anomaly Report</title>'+
      '<link href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Geist:wght@400;600;700;800&display=swap" rel="stylesheet">'+
      '<style>*{box-sizing:border-box;margin:0;padding:0;}body{font-family:Geist,sans-serif;background:#080c14;color:#f0f4ff;font-size:11px;line-height:1.6;-webkit-print-color-adjust:exact;}'+
      '.page{max-width:1100px;margin:0 auto;padding:40px 44px;}'+
      '.card{background:#111827;border:.5px solid rgba(255,255,255,.07);border-radius:8px;padding:14px 16px;text-align:center;}'+
      '.card .n{font-family:"DM Mono",monospace;font-size:22px;font-weight:700;}.card .l{font-size:8px;color:#64748b;text-transform:uppercase;letter-spacing:.5px;margin-top:3px;}'+
      'table{width:100%;border-collapse:collapse;}th{font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#64748b;border-bottom:.5px solid rgba(255,255,255,.1);padding:6px 10px;text-align:left;}'+
      '@media print{body{background:#fff;color:#111;}.card{background:#f5f5f5;border-color:#ddd;}}</style></head><body>'+
      '<div class="page">'+
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:28px;padding-bottom:20px;border-bottom:1px solid #f5bc00;">'+
      '<div><div style="font-size:9px;color:#64748b;letter-spacing:.5px;text-transform:uppercase;margin-bottom:4px;">Meridian</div>'+
      '<div style="font-size:22px;font-weight:800;letter-spacing:-.5px;">Sales Anomaly Report</div>'+
      '<div style="font-size:10px;color:#64748b;margin-top:4px;">'+new Date().toLocaleDateString('en-US',{weekday:'long',year:'numeric',month:'long',day:'numeric'})+' | Threshold: \u00b1'+threshold+'% | '+spanLabel+'</div></div>'+
      '<div style="text-align:right;font-size:10px;color:#64748b;">'+((settings&&settings.districtName)||'District')+'<br>'+Object.keys(results||{}).length+' Locations</div></div>'+
      '<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:28px;">'+
      '<div class="card"><div class="n" style="color:#f59e0b;">'+allRows.length+'</div><div class="l">Total Anomalies</div></div>'+
      '<div class="card"><div class="n" style="color:#ef4444;">'+allRows.filter(r=>r.varPct<0).length+'</div><div class="l">Under Baseline</div></div>'+
      '<div class="card"><div class="n" style="color:#10b981;">'+allRows.filter(r=>r.varPct>0).length+'</div><div class="l">Over Baseline</div></div>'+
      '<div class="card"><div class="n" style="color:#60a5fa;">'+aiTaggedCt+'</div><div class="l">AI Auto-Tagged</div></div>'+
      '<div class="card"><div class="n" style="color:#a5b4fc;">'+manualCt+'</div><div class="l">Manually Tagged</div></div></div>'+
      (aiTaggedCt>0?'<div style="font-size:9px;color:#64748b;margin-bottom:14px;line-height:1.5;">\u26a0 Rows marked \u201cAI Matched\u201d were tagged from a web-search lookup written by AI from the real sales variance above \u2014 AI can make mistakes, so verify an AI-matched cause before relying on it.</div>':'')+
      '<div style="font-size:12px;font-weight:700;margin-bottom:10px;">All Anomalies \u2014 Sorted by Impact</div>'+
      '<table><thead><tr><th>Store</th><th>Date</th><th>Day</th><th style="text-align:right;">Actual</th><th style="text-align:right;">Baseline</th><th style="text-align:right;">Variance</th><th>Event / Tag</th></tr></thead>'+
      '<tbody>'+allRows.sort((a,b)=>Math.abs(b.varPct)-Math.abs(a.varPct)).map(rowH).join('')+'</tbody></table>'+
      '<div style="margin-top:28px;padding-top:14px;border-top:.5px solid rgba(255,255,255,.07);display:flex;justify-content:space-between;font-size:9px;color:#64748b;">'+
      '<span>Meridian \u2014 Sales Anomaly Report | Confidential</span>'+
      '<span style="font-family:\'DM Mono\',monospace;color:#f5bc00;opacity:.5;">v5.17 | '+Object.keys(results).length+' stores</span></div>'+
      '</div></body></html>';
    const blob=new Blob([html],{type:'text/html'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download='anomaly_report_'+new Date().toISOString().slice(0,10)+'.html';
    a.click();URL.revokeObjectURL(url);
  };

  const lookupAnomaly = async (row) => {
    const key = row.loc+'_'+(nDK(row.dKeyStr)||row.dateStr);
    setAiLoading(prev=>({...prev,[key]:true}));
    try {
      const cityRaw = STORE_NAMES[row.loc]||row.loc;
      const city = cityRaw.replace(/[^a-zA-Z0-9\s,]/g,'').split('-').pop().trim();
      const stateStr = ['6178','6838','35242','37566','38609'].includes(row.loc)?'Florida':'Oklahoma';
      const prompt = 'McDonald\'s district analytics. Sales anomaly at '+cityRaw+' on '+row.dateStr+'.\n'+
        'Actual: $'+row.actual.toFixed(0)+' vs DOW baseline $'+row.forecast.toFixed(0)+' ('+(row.varPct>0?'+':'')+row.varPct.toFixed(1)+'%).\n'+
        'Search for news, weather, events, closures on that date near '+city+', '+stateStr+'. 2-3 sentence summary.';
      const text=(await callClaudeWithSearch(prompt, 600))||'No relevant events found.';
      setAiResult(prev=>({...prev,[key]:text}));
    } catch(e){ setAiResult(prev=>({...prev,[key]:'AI lookup failed: '+e.message})); }
    finally { setAiLoading(prev=>({...prev,[key]:false})); }
  };

  const exportCSV = () => {
    if(!results) return;
    const rows=[['Store','Date','Day','Actual','DOW Baseline','Variance%','Flag','Holiday']];
    for(const [loc,anomalies] of Object.entries(results)){
      for(const r of anomalies){
        rows.push([STORE_NAMES[loc]||loc,r.dateStr,r.dow,
          r.actual.toFixed(2),r.forecast.toFixed(2),r.varPct.toFixed(2),r.flag,r.holidayName||'']);
      }
    }
    const csv=rows.map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\n');
    const blob=new Blob([csv],{type:'text/csv'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download='backtest_anomalies_'+new Date().toISOString().slice(0,10)+'.csv';
    a.click();URL.revokeObjectURL(url);
  };
  const clearCache=()=>{
    try{localStorage.removeItem('mf_backtest_results');}catch(e){}
    setResults(null);setAiResult({});
  };
  const runScan = async () => {
    if(!ds||!ds.loaded) return;
    setScanning(true); setResults(null); setProgress(0);
    const allResults = {};
    // View As Role scoping (owner-directed audit, 2026-11-11) -- ds.storeIds drove this scan
    // directly, bypassing the `stores` prop entirely, so a simulated lower role could still run
    // (and see results for) a company-wide backtest scan. Intersect with `stores` -- a no-op for
    // a real, unscoped login, since ds.storeIds and stores cover the same company-wide set then.
    const allowedScan = new Set((stores||[]).map(s=>String(s.loc)));
    const locs = allowedScan.size ? (ds.storeIds||[]).filter(l=>allowedScan.has(String(l))) : ds.storeIds;

    // Ends on the last CLOSED business day, not literal "now" (signature #4) — a still-filling
    // today would read as a huge deviation from the DOW baseline purely for not being finished
    // yet, the same shape detectAnomalies (store-analytics.js) had.
    const fullRange = {s:new Date('2000-01-01'), e:lastClosedBusinessDay()};
    for(let li=0;li<locs.length;li++){
      const loc = locs[li];
      setProgress(Math.round(li/locs.length*100));

      // ── DOW BASELINE APPROACH ──────────────────────────────────────────
      // Build per-DOW rolling median from ALL available actuals for this store.
      // Flag days where actual deviates from that DOW's median by > threshold.
      // This is model-independent: no forecast needed, purely historical baseline.
      // Auto-first (data-integrity sweep signature #2, MEDIUM item — confirmed real, not
      // theoretical): labor_rows stopped receiving new rows around 2026-07-23 (documented in
      // engine/metric-source.js's header) while the auto DAR covers every store through today,
      // so this scanner has been silently blind to the most recent weeks of real anomalies.
      // Date keys are re-derived via dKey() from a noon-anchored Date (matches the pattern
      // used everywhere else this session) so the event-calendar/holiday lookups stay
      // consistent with dKey's local-calendar convention rather than metricSeries' UTC keys.
      const salesSeries = metricSeries(ds, loc, fullRange, 'sales');
      const laborRows = Object.keys(salesSeries).map(k=>{
        const date=new Date(k+'T12:00:00'); return {date, dk:dKey(date), sales:salesSeries[k]};
      }).sort((a,b)=>a.date-b.date);
      // Need 21 rows with actual sales for a meaningful baseline
      if(laborRows.filter(r=>r.sales>0).length < 21) continue;

      // Build DOW buckets — use only positive-sales days for baseline (exclude $0 and holidays).
      // Also excludes weather-tagged days (harvested from the orphaned AnomalyPanel's
      // detectAnomalies, issue #127) — the trimmed mean below blunts outliers but doesn't know
      // WHY a day was odd, so a multi-week disruption can still drag the baseline if it doesn't
      // happen to land in the trimmed 10%.
      //
      // This is a DELIBERATE EXCEPTION to the v4.924 "measured, not tagged" principle
      // (forecast.js:445, `_isMeasuredSalesAnomaly` — median ± k·MAD replaced tag-driven
      // exclusion everywhere else after a store with 450 tagged days silently zeroed
      // calibration district-wide on 2026-08-08). Tag-driven exclusion is acceptable HERE,
      // specifically, because it's bounded: the `vals.length<4` guard below means an emptied
      // DOW bucket produces no baseline at all rather than a wrong one — it fails safe, unlike
      // the unguarded calibration case that motivated v4.924. It stops being acceptable the
      // moment a store accumulates enough tags to blind a whole DOW; the console.warn below is
      // the tripwire for that, matching the no-silent-caps pattern rankAttention already uses
      // (attention-feed.js). If a future v4.924 enforcement sweep finds this line, this comment
      // — not deletion — is the intended resolution, unless the tripwire has actually fired.
      //
      // 'closure' and 'remodel' were in the orphan's original condition but are not real
      // EVENT_TYPES keys anywhere in this codebase (grep confirms — nearest real keys are
      // road_closure/construction/maintenance/outage/power, and there is no remodel type), so
      // they never matched in the orphan or in an earlier version of this port. Removed rather
      // than left as dead strings that read as handling cases they don't.
      const dowBuckets = {0:[],1:[],2:[],3:[],4:[],5:[],6:[]};
      const dowPreExclusion = {0:0,1:0,2:0,3:0,4:0,5:0,6:0}; // candidate count before tag exclusion, for the warn below
      for(const r of laborRows){
        if(r.sales<=0) continue; // exclude $0 from baseline — they ARE anomalies
        if(isHoliday(r.date)) continue; // don't include holidays in baseline
        const dow=r.date.getDay();
        dowPreExclusion[dow]++;
        const ev=_uev[loc]&&_uev[loc][r.dk];
        if(ev&&ev.type==='weather') continue; // exclude from baseline
        dowBuckets[dow].push(r.sales);
      }

      // Compute trimmed mean per DOW (remove top/bottom 10% to reduce outlier influence)
      const dowBaseline = {};
      for(const [dow, vals] of Object.entries(dowBuckets)){
        if(vals.length < 4){
          if(dowPreExclusion[dow]>=4){
            console.warn(`[Meridian] runScan: store ${loc} DOW ${dow} baseline dropped below the 4-row minimum after event-tag exclusion (${dowPreExclusion[dow]} candidate day(s) -> ${vals.length} after exclusion) — this DOW will not be scanned for anomalies.`);
          }
          continue;
        }
        const sorted = [...vals].sort((a,b)=>a-b);
        const trim = Math.max(1, Math.floor(sorted.length*0.10));
        const trimmed = sorted.slice(trim, sorted.length-trim);
        dowBaseline[dow] = trimmed.reduce((a,v)=>a+v,0)/trimmed.length;
      }

      // Flag anomalies — $0 sales days are always flagged (-100%) regardless of threshold
      const anomalies = [];
      const cutoff = new Date(Date.now()-14*864e5); // skip last 2 weeks (data still arriving)
      for(const r of laborRows){
        if(r.date > cutoff) continue;
        const dow = r.date.getDay();
        const baseline = dowBaseline[dow];
        if(!baseline || baseline < 100) continue;
        const varPct = r.sales<=0 ? -100 : (r.sales - baseline) / baseline * 100;
        // $0 days always flagged; other days need to exceed threshold
        if(r.sales>0 && Math.abs(varPct) < threshold) continue;
        const isHol = isHoliday(r.date);
        // vs LY: same calendar date 52 weeks ago — secondary signal for trend context
        const lyDate364 = addD(r.date,-364);
        const lyActual  = metricDaily(ds,loc,lyDate364,'sales')||0;
        const lyVarPct  = lyActual>0 ? (r.sales-lyActual)/lyActual*100 : null;
        anomalies.push({
          date: r.date,
          actual: r.sales,
          forecast: Math.round(baseline), // DOW trimmed mean baseline (all loaded history)
          varPct,
          lyActual, lyVarPct,             // vs LY context — secondary signal
          flag: varPct > 0 ? 'over' : 'under',
          dow: r.date.toLocaleDateString('en-US',{weekday:'short',timeZone:'UTC'}),
          dateStr: r.date.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}),
          dKeyStr: r.dk, // ISO key for event calendar storage
          loc,
          isHoliday: !!isHol,
          holidayName: isHol ? isHol.label : null,
        wxNote:getWeatherNote(loc,r.date,ds),
        });
      }

      // Sort by absolute variance — show all above threshold
      anomalies.sort((a,b)=>Math.abs(b.varPct)-Math.abs(a.varPct));
      if(anomalies.length) allResults[loc] = anomalies;
      await new Promise(r=>setTimeout(r,0)); // yield to browser
    }

    setResults(allResults);
    // Phase 0 of memory/project-events-calendar-redesign-2026-09-04.md: this used to write an
    // org_events row per holiday-flagged anomaly on every scan, purely to mark it "reviewed" --
    // the same "holidays are a rule, not data" anti-pattern #197 Slice 1 already retired the
    // automatic-on-load version of. `row.isHoliday` is computed fresh every scan (isHoliday()),
    // so tagCounts/tabRows/sortedRows below treat a holiday row as reviewed directly, with no
    // persisted tag required -- see their `||r.isHoliday` branches.
    // Merge with any previously saved results (append new anomalies)
    try{
      const existing = JSON.parse(localStorage.getItem('mf_backtest_results')||'{}');
      const merged = {...existing};
      for(const [loc,rows] of Object.entries(allResults)){
        merged[loc] = rows; // replace with fresh scan
      }
      localStorage.setItem('mf_backtest_results', JSON.stringify(merged));
    }catch(e){}
    setProgress(100);
    setScanning(false);
  };

  const filteredLocs = results ? (selLoc==='all' ? Object.keys(results) : [selLoc].filter(l=>results[l])) : [];
  // DOW filter: if any days selected, filter allFlatRows to those day-of-week only
  const dowSet = new Set(dowFilter);
  // For date sort: flatten all anomalies, sort by date, then re-group
  // Merge prop (reactive) with localStorage snapshot so tags appear instantly after saving
  const _uev = React.useMemo(()=>{
    const stored=(()=>{try{return JSON.parse(localStorage.getItem('mf_events')||'{}');}catch{return {};}})();
    if(!userEvents) return stored;
    const merged={...stored};
    Object.keys(userEvents).forEach(loc=>{
      if(!merged[loc])merged[loc]={};
      Object.assign(merged[loc],userEvents[loc]||{});
    });
    return merged;
  },[results, tagPick, userEvents]);
  // nDK is global — normalizes any date key to YYYY-MM-DD ISO string
  const isTagged = (loc,dk) => {
    const k=nDK(dk);
    return !!(k&&_uev[loc]&&_uev[loc][k]);
  };

    const sortedRows = React.useMemo(()=>{
    if(!results) return [];
    let all = filteredLocs.flatMap(loc=>(results[loc]||[]).map(r=>({...r,loc})));
    // Apply filters
    if(!showHols) all = all.filter(r=>!r.isHoliday);
    const _uevSort=_uev; // Use the already-merged useMemo value — avoids redundant localStorage read
    if(tagFilter==='untagged') all=all.filter(r=>!isTagged(r.loc,r.dKeyStr||r.dateStr)&&!r.isHoliday);
    // A holiday-flagged row counts as "tagged" even with no persisted row -- isHoliday() is
    // definitive on its own (Phase 0 of memory/project-events-calendar-redesign-2026-09-04.md),
    // matching the 'untagged' filter above which already excludes holidays the same way.
    if(tagFilter==='tagged')   all=all.filter(r=>isTagged(r.loc,r.dKeyStr||r.dateStr)||r.isHoliday);
    if(tagFilter==='ai')       all=all.filter(r=>(_uevSort[r.loc]&&_uevSort[r.loc][r.dKeyStr||r.dateStr]||{}).aiMatched);
    if(tagFilter==='holiday')  all=all.filter(r=>r.isHoliday);
    if(tagFilter==='manual')   all=all.filter(r=>{const ev=_uevSort[r.loc]&&_uevSort[r.loc][r.dKeyStr||r.dateStr];return ev&&!ev.aiMatched&&ev.source!=='Auto-Holiday Scan';});
    // DOW filter — only show selected days of week
    if(dowFilter.length>0) all=all.filter(r=>dowFilter.includes(r.date instanceof Date?r.date.getDay():new Date(r.date).getDay()));
    if(sortBy==='date') all.sort((a,b)=>b.date-a.date);
    else all.sort((a,b)=>Math.abs(b.varPct)-Math.abs(a.varPct));
    return all;
  },[results,filteredLocs,sortBy,showHols,tagFilter,_uev,dowFilter]);
  // renderTagPicker — shared between per-store and flat date-sort renders
  const renderTagPicker = (row, key) => {
    const locsToTag=(tagStores&&tagStores[key]&&tagStores[key].length)?tagStores[key]:[row.loc];
    const toggleTag=(k)=>setTagSelected(prev=>prev.includes(k)?prev.filter(x=>x!==k):[...prev,k]);
    const applyTags=()=>{
      if(!tagSelected.length&&!tagCustomNote.trim()){alert('Select at least one tag or enter a custom note.');return;}
      const selectedETs=tagSelected.map(k=>EVENT_TYPES[k]||EVENT_TYPES.other);
      const labels=selectedETs.map(et=>et.label);
      const icons=selectedETs.map(et=>et.icon).join(' ');
      const primaryType=tagSelected[0]||'other';
      const aiPrefix=aiResult[key]?'AI context: '+aiResult[key]+' | ':'';
      const note=(tagCustomNote.trim()||labels.join(' + '))+(aiResult[key]?(' | '+aiResult[key]):'');
      for(const tl of locsToTag){
        onTagEvent(tl,nDK(row.dKeyStr)||row.dateStr,
          tagCustomNote.trim()||labels.join(' + '),
          primaryType,
          {tagLabel:labels.join(' + '),
           aiNote:aiResult[key]||'',
           tags:tagSelected.map(k=>({type:k,...EVENT_TYPES[k]})),
           customNote:tagCustomNote.trim()});
      }
      setTagPick(null);
    };
    return div({style:{fontSize:'9px',background:'var(--surf)',border:'.5px solid var(--bdr2)',
      borderRadius:'var(--rl)',padding:'14px 16px',maxWidth:660}},
      // Header
      div({style:{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}},
        div(null,
          div({style:{fontSize:'10px',fontWeight:700,color:'var(--text)'}},'📌 Tag Event'),
          div({style:{fontSize:'8.5px',color:'var(--text3)',marginTop:1}},
            row.dateStr+' ('+row.dow+') · Select one or more tags · can combine')
        ),
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:()=>setTagPick(null)},'✕')
      ),
      // Store selector
      div({style:{marginBottom:10}},
        div({style:{fontSize:'8px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.5px',
          color:'var(--text3)',marginBottom:4}},'Apply to:'),
        div({style:{display:'flex',gap:3,flexWrap:'wrap'}},
          stores&&stores.map(s=>{
            const sel=tagStores&&tagStores[key]&&tagStores[key].includes(s.loc);
            const name=sName(s.loc);
            return div({key:s.loc,onClick:()=>{
              const cur=(tagStores&&tagStores[key])||[row.loc];
              const has=cur.includes(s.loc);
              const next=has?cur.filter(l=>l!==s.loc):[...cur,s.loc];
              setTagStores({...tagStores,[key]:next.length?next:[row.loc]});
            },style:{cursor:'pointer',padding:'2px 7px',borderRadius:3,fontSize:'8.5px',
              background:sel?'rgba(165,180,252,.15)':'var(--surf2)',
              border:'.5px solid '+(sel?'rgba(165,180,252,.5)':'var(--bdr)'),
              color:sel?'#a5b4fc':'var(--text3)',userSelect:'none'}},
              sel?'☑ ':'☐ ',name)})
        )
      ),
      // Tag groups
      EVENT_TYPE_GROUPS.map((grp,gi)=>div({key:gi,style:{marginBottom:8}},
        div({style:{fontSize:'7.5px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.8px',
          color:'var(--text3)',marginBottom:4}},grp.label),
        div({style:{display:'flex',gap:3,flexWrap:'wrap'}},
          grp.items.map(k=>{
            const et=EVENT_TYPES[k];
            const sel=tagSelected.includes(k);
            if(!et) return null;
            return btn({key:k,onClick:()=>toggleTag(k),
              style:{fontSize:'9px',padding:'3px 9px',
                background:sel?et.col+'33':'var(--surf2)',
                color:sel?et.col:'var(--text3)',
                border:'.5px solid '+(sel?et.col+'88':'var(--bdr)'),
                borderRadius:4,cursor:'pointer',fontWeight:sel?700:400,
                transition:'all .1s'}},
              et.icon+' '+et.label+(sel?' ✓':''))})
        )
      )),
      // Selected tags summary
      tagSelected.length>0&&div({style:{display:'flex',gap:4,flexWrap:'wrap',
        padding:'6px 8px',background:'var(--surf2)',borderRadius:4,
        border:'.5px solid var(--bdr)',marginBottom:8}},
        div({style:{fontSize:'8px',color:'var(--text3)',marginRight:2,alignSelf:'center'}},'Selected:'),
        tagSelected.map(k=>{const et=EVENT_TYPES[k];return et?span({key:k,style:{
          fontSize:'8px',padding:'1px 7px',borderRadius:3,fontWeight:600,
          background:et.col+'22',color:et.col,border:'.5px solid '+et.col+'55',
          cursor:'pointer'},onClick:()=>toggleTag(k)},et.icon+' '+et.label+' ×'):null;})
      ),
      // Custom note
      div({style:{marginBottom:10}},
        div({style:{fontSize:'8px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.5px',
          color:'var(--text3)',marginBottom:4}},'Custom Note (optional — overrides button labels)'),
        h('textarea',{value:tagCustomNote,
          onChange:e=>setTagCustomNote(e.target.value),
          placeholder:'e.g. Internet down at location, credit cards not working for 5 hours, 3pm–8pm',
          rows:2,
          style:{width:'100%',background:'var(--surf)',border:'.5px solid var(--bdr)',
            borderRadius:'var(--r)',padding:'6px 8px',fontSize:'9px',
            color:'var(--text)',outline:'none',resize:'vertical',
            fontFamily:'inherit',lineHeight:1.5}})
      ),
      // AI context if available
      aiResult[key]&&div({style:{fontSize:'8px',color:'#60a5fa',padding:'4px 8px',
        background:'rgba(96,165,250,.06)',borderRadius:3,
        border:'.5px solid rgba(96,165,250,.2)',marginBottom:8}},
        span({style:{fontWeight:700}},'🤖 AI Context: '),aiResult[key]),
      // Action buttons
      div({style:{display:'flex',gap:6,justifyContent:'flex-end'}},
        btn({className:'btn btn-sm',style:{color:'var(--text3)'},
          onClick:()=>setTagPick(null)},'Cancel'),
        btn({className:'btn btn-a',
          disabled:!tagSelected.length&&!tagCustomNote.trim(),
          style:{fontSize:'9px',padding:'4px 14px',fontWeight:700,
            opacity:(!tagSelected.length&&!tagCustomNote.trim())?.4:1},
          onClick:applyTags},
          tagSelected.length?'Apply '+(tagSelected.length>1?tagSelected.length+' Tags':'Tag')+
            (locsToTag.length>1?' to '+locsToTag.length+' Stores':''):'Apply Note')
      )
    );
  };

  // nDK is global (defined near dKey) — normalizes any date key to YYYY-MM-DD ISO string
  const totalAnomalies = results ? Object.values(results).reduce((a,v)=>a+v.length,0) : 0;
  const varCol = r => r.varPct>0?'#10b981':'#ef4444';

  const allFlatRows = React.useMemo(()=>
    results ? Object.entries(results).flatMap(([loc,anoms])=>anoms.map(r=>({...r,loc}))) : []
  ,[results]);

  // Tag counts — reactive to _uev (updates when any tag is saved)
  const tagCounts = React.useMemo(()=>{
    let tagged=0,aiTagged=0,manual=0,holTagged=0,hols=0;
    for(const r of allFlatRows){
      const dk=nDK(r.dKeyStr)||r.dateStr;
      const ev=_uev[r.loc]&&_uev[r.loc][dk];
      if(r.isHoliday) hols++;
      if(ev){tagged++;if(ev.aiMatched)aiTagged++;else if(ev.source==='Auto-Holiday Scan')holTagged++;else manual++;}
      // A holiday row with no persisted tag still counts as reviewed -- isHoliday() is
      // definitive on its own (Phase 0 of memory/project-events-calendar-redesign-2026-09-04.md).
      // Only reached when `ev` is falsy above, so a manually-tagged holiday isn't double-counted.
      else if(r.isHoliday){tagged++;holTagged++;}
    }
    const tot=allFlatRows.length,untagged=tot-tagged;
    return{tot,tagged,aiTagged,manual,holTagged,hols,untagged,pct:tot?+(tagged/tot*100).toFixed(2):0};
  },[allFlatRows,_uev]);

  // Tab-filtered rows (tab selector narrows sortedRows)
  const tabRows = React.useMemo(()=>{
    if(!sortedRows) return [];
    switch(scanTab){
      case 'review':   return sortedRows.filter(r=>!isTagged(r.loc,nDK(r.dKeyStr)||r.dateStr)&&!r.isHoliday);
      case 'tagged':   return sortedRows.filter(r=>isTagged(r.loc,nDK(r.dKeyStr)||r.dateStr)||r.isHoliday);
      case 'holidays': return sortedRows.filter(r=>r.isHoliday);
      default:         return sortedRows;
    }
  },[sortedRows,scanTab,_uev]);

  // Phase 0 of memory/project-events-calendar-redesign-2026-09-04.md: "Tag All Holidays" (and
  // its button below) used to exist so a click would write a row that made the review-queue
  // filters exclude holiday anomalies. Those filters now check `r.isHoliday` directly (computed
  // fresh from isHoliday() every scan), so holidays are already excluded from review with
  // nothing to click -- there was never anything to compute that isHoliday() doesn't already
  // provide. Retired, not replaced.

  // Calendar: available months + cells for active month
  const calMonths = React.useMemo(()=>{
    const seen=new Set();
    allFlatRows.forEach(r=>{const d=r.date instanceof Date?r.date:new Date(r.date);seen.add(d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'));});
    return[...seen].sort().reverse();
  },[allFlatRows]);
  const activeMon = calMonth||(calMonths[0]||'');
  const calCells = React.useMemo(()=>{
    if(!activeMon||!allFlatRows.length) return {};
    const [cy,cm]=activeMon.split('-').map(Number);
    const cells={};
    for(const r of allFlatRows){
      const d=r.date instanceof Date?r.date:new Date(r.date);
      if(d.getFullYear()!==cy||d.getMonth()+1!==cm) continue;
      const day=d.getDate();
      if(!cells[day]) cells[day]={day,rows:[],date:d};
      cells[day].rows.push(r);
    }
    return cells;
  },[allFlatRows,activeMon]);

  // Tag status badge for a single row
  const tagBadge=(r)=>{
    const dk=nDK(r.dKeyStr)||r.dateStr;
    const ev=_uev[r.loc]&&_uev[r.loc][dk];
    // Daybreak crispening (2026-12-13) -- was a hand-rolled alpha-tint + alpha-border badge per
    // state; now a solid fill using statusFill()'s shared good/warn/crit, plus the info-fill
    // pair the Daybreak alert-banner pass introduced (meridian.css) for the one state -- AI
    // Matched -- that doesn't map onto good/warn/crit without losing its own meaning (same
    // "don't force a categorical tag onto a mismatched tone" call task-queue.js's CategoryBadge
    // precedent already made).
    const s=(txt,bg,fg)=>span({style:{display:'inline-block',fontSize:'8px',padding:'1px 6px',borderRadius:3,fontWeight:700,background:bg,color:fg,whiteSpace:'nowrap'}},txt);
    if(!ev){
      if(r.isHoliday) return s('🎉 '+(r.holidayName||'Holiday').slice(0,20),statusFill('warn').bg,statusFill('warn').fg);
      return s('❓ Unreviewed',statusFill('crit').bg,statusFill('crit').fg);
    }
    if(ev.aiMatched) return s('🤖 '+(ev.tagLabel||ev.label||'AI').slice(0,22)+(ev.aiConfidence?' ('+ev.aiConfidence+'%)':''),'var(--info-fill)','var(--on-info-fill)');
    if(ev.source==='Auto-Holiday Scan') return s('🎉 '+(ev.tagLabel||ev.label||'Holiday').slice(0,22),statusFill('warn').bg,statusFill('warn').fg);
    return s('✅ '+(ev.tagLabel||ev.label||'Tagged').slice(0,22),statusFill('good').bg,statusFill('good').fg);
  };

  // Enhanced table row renderer
  const renderRow=(row,i)=>{
    const key=row.loc+'_'+(nDK(row.dKeyStr)||row.dateStr);
    const dk=nDK(row.dKeyStr)||row.dateStr;
    const ev=_uev[row.loc]&&_uev[row.loc][dk];
    // A holiday row reads as "reviewed" (Edit label, no AI-lookup button) even with no
    // persisted tag -- isHoliday() is definitive on its own, matching tagCounts/tabRows above.
    const isT=!!ev||!!row.isHoliday;
    const absP=Math.abs(row.varPct);
    const varBg=row.varPct>0?`rgba(16,185,129,${Math.min(.18,absP/100*.25)})`:`rgba(239,68,68,${Math.min(.18,absP/100*.25)})`;
    const name=sName(row.loc);
    return React.createElement(React.Fragment,{key:i},
      tr({style:{borderBottom:'.5px solid var(--bdr)',
        background:tagPick===key?'rgba(165,180,252,.05)':row.isHoliday?'rgba(245,188,0,.03)':i%2?'var(--surf2)':'transparent',
        cursor:'pointer'},onClick:()=>setTagPick(tagPick===key?null:key)},
        td({style:{padding:'5px 8px',fontWeight:600,color:'var(--amber)',fontSize:'9px',whiteSpace:'nowrap',maxWidth:130,overflow:'hidden',textOverflow:'ellipsis'}},name),
        td({style:{padding:'5px 8px',fontSize:'9px',color:'var(--text2)',whiteSpace:'nowrap'}},row.dateStr),
        td({style:{padding:'5px 8px',fontSize:'9px',color:'var(--text3)'}},(row.dow||'')),
        td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px'}},
          '$'+Math.round(row.actual).toLocaleString()),
        td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',color:'var(--text3)'}},
          '$'+Math.round(row.forecast).toLocaleString()),
        td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,fontSize:'9px',
          color:varCol(row),background:varBg,borderRadius:3}},
          (row.varPct>0?'+':'')+row.varPct.toFixed(2)+'%'),
        // vs LY: same calendar date 52 weeks prior — secondary context column
        td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontSize:'9px',
          color:row.lyVarPct!=null?(row.lyVarPct>0?'#34d399':row.lyVarPct<0?'var(--crit)':'var(--text3)'):'var(--text3)'},
          title:row.lyActual>0?'LY actual: $'+Math.round(row.lyActual).toLocaleString():undefined},
          row.lyVarPct!=null?(row.lyVarPct>0?'+':'')+row.lyVarPct.toFixed(2)+'%':'—'),
        td({style:{padding:'5px 6px',minWidth:140}},tagBadge(row)),
        td({style:{padding:'5px 6px',textAlign:'right',whiteSpace:'nowrap'}},
          div({style:{display:'flex',gap:3,justifyContent:'flex-end',alignItems:'center'}},
            btn({className:'btn btn-sm',style:{fontSize:'8px',padding:'2px 7px',
              color:isT?'var(--text3)':'#a5b4fc',
              borderColor:isT?'var(--bdr)':'rgba(165,180,252,.3)',
              background:tagPick===key?'rgba(165,180,252,.08)':'transparent'},
              onClick:e=>{e.stopPropagation();setTagPick(tagPick===key?null:key);}},
              tagPick===key?'✕':isT?'✏ Edit':'📌 Tag'),
            !isT&&btn({className:'btn btn-sm',disabled:!!aiLoading[key],
              style:{fontSize:'8px',padding:'2px 7px',opacity:aiLoading[key]?.5:1},
              onClick:e=>{e.stopPropagation();lookupAnomaly(row);}},
              aiLoading[key]?'…':'🔍 AI'),
            // 📊 Ops Analysis button — local, no API needed
            btn({className:'btn btn-sm',
              style:{fontSize:'8px',padding:'2px 7px',
                color:opsOpen.has(key)?'var(--amber)':'#34d399',
                borderColor:opsOpen.has(key)?'rgba(245,158,11,.35)':'rgba(52,211,153,.25)',
                background:opsOpen.has(key)?'rgba(245,158,11,.06)':'transparent'},
              title:'Cross-check sales deviation against operational metrics for this date',
              onClick:e=>{e.stopPropagation();toggleOps(key);}},
              opsOpen.has(key)?'▲ Ops':'📊 Ops')
          )
        )
      ),
      aiResult[key]&&!tagPick&&tr({key:'ai_'+i,
        style:{background:'rgba(96,165,250,.04)',borderBottom:'.5px solid var(--bdr)'}},
        td({colSpan:9,style:{padding:'4px 12px 5px',fontSize:'8.5px',color:'#93c5fd',lineHeight:1.5}},
          span({style:{fontWeight:700,marginRight:5}},'🤖'),aiResult[key])),
      tagPick===key&&tr({key:'tp_'+i,
        style:{background:'rgba(165,180,252,.03)',borderBottom:'.5px solid var(--bdr2)'}},
        td({colSpan:9,style:{padding:'10px 12px'}},renderTagPicker(row,key))),
      // ── 📊 Ops Analysis row ─────────────────────────────────────────────
      opsOpen.has(key)&&(()=>{
        const a = computeOpsAnalysis(row, ds);
        if(!a) return null;
        const typeColors = {external:'#60a5fa', ops:'#f59e0b', mixed:'#94a3b8', positive:'#10b981', nodata:'#475569'};
        const typeLabels = {external:'📌 Likely External — tag for context', ops:'⚙️ Ops-Driven — review with team before tagging', mixed:'⚠️ Mixed signals — may be partially ops-driven', positive:'✅ Strong execution — overperformance may be internal', nodata:'No data'};
        const impactCol  = imp => imp==='negative'?'var(--crit)':imp==='positive'?'#34d399':imp==='cost'?'var(--warn)':'#94a3b8';
        const col = typeColors[a.conclusionType]||'#94a3b8';
        return tr({key:'ops_'+i,style:{background:'rgba(16,185,129,.02)',borderBottom:'.5px solid var(--bdr)'}},
          td({colSpan:9,style:{padding:'10px 14px'}},
            div({style:{display:'flex',gap:12,flexWrap:'wrap'}},
              // Left: header + signals list
              div({style:{flex:'1 1 340px'}},
                div({style:{fontSize:'9.5px',fontWeight:700,color:'var(--text)',marginBottom:7,display:'flex',alignItems:'center',gap:6}},
                  '📊 Ops Metrics Analysis',
                  a.kbNote&&span({style:{fontSize:'8px',color:'#94a3b8',fontWeight:400,marginLeft:6,fontStyle:'italic'}},
                    '📍 '+a.kbNote.slice(0,80)+(a.kbNote.length>80?'…':'')),
                  span({style:{fontSize:'8px',color:'var(--text3)',fontWeight:400}},'·',
                  a.peerCount>0?(' '+a.peerCount+' historical '+DOW_BASE[row.date instanceof Date?row.date.getDay():new Date(row.date).getDay()]+'s as baseline'):''),
                ),
                a.signals.length===0
                  ? div({style:{fontSize:'9px',color:'#10b981',display:'flex',alignItems:'center',gap:5,padding:'4px 0'}},
                      span({style:{fontSize:'13px'}},'✅'),
                      span(null,'All tracked metrics within normal range for this day'))
                  : div({style:{display:'flex',flexDirection:'column',gap:4}},
                      // Daybreak crispening (2026-12-13) -- was a whole-row translucent-alpha
                      // wash per impact; now a neutral surface + a left accent bar in the same
                      // impact color (not a full solid fill -- this row's own mono value/
                      // subtext colors are already tuned for a neutral background via
                      // impactCol(), same reasoning as the "Why:" callout conversions elsewhere
                      // in this pass).
                      ...a.signals.map((s,si)=>div({key:si,style:{display:'flex',gap:8,alignItems:'flex-start',
                        padding:'5px 8px',borderRadius:'var(--r)',border:'.5px solid var(--bdr)',
                        borderLeft:'3px solid '+(s.impact==='negative'?'var(--crit)':s.impact==='positive'?'#34d399':'var(--amber)'),
                        background:'var(--surf2)'}},
                        span({style:{fontSize:'13px',flexShrink:0}},s.icon),
                        div({style:{flex:1}},
                          div({style:{display:'flex',gap:6,alignItems:'baseline',marginBottom:2}},
                            span({style:{fontSize:'9px',fontWeight:700,color:'var(--text)'}},(s.metric)),
                            span({style:{fontSize:'9.5px',fontFamily:'var(--mono)',fontWeight:700,color:impactCol(s.impact)}},(s.dayVal)),
                            span({style:{fontSize:'8px',color:'var(--text3)'}},'vs '+s.blVal+' avg')
                          ),
                          div({style:{fontSize:'8.5px',color:'var(--text3)',lineHeight:1.5}},(s.note))
                        )
                      ))
                    )
              ),
              // Right: conclusion + suggested tag
              div({style:{flex:'0 1 260px',borderLeft:'.5px solid var(--bdr)',paddingLeft:12,display:'flex',flexDirection:'column',gap:8,justifyContent:'center'}},
                div({style:{fontSize:'9px',lineHeight:1.6,color:'var(--text2)'}},a.conclusion),
                div({style:{padding:'6px 10px',borderRadius:'var(--r)',background:col+'14',border:'.5px solid '+col+'44'}},
                  div({style:{fontSize:'8px',textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',marginBottom:2}},'Suggested Classification'),
                  div({style:{fontSize:'9.5px',fontWeight:700,color:col}},(typeLabels[a.conclusionType]||'—')),
                  a.suggestedTag&&div({style:{fontSize:'8px',color:'var(--text3)',marginTop:2,fontStyle:'italic'}},(a.suggestedTag))
                )
              )
            )
          )
        );
      })()
    );
  };

  // Calendar heat-map view — enhanced with grouping, readable names, print support
  const [calGroup, setCalGroup] = React.useState('all'); // 'all'|'ok'|'fl'

  const calendarView=()=>{
    if(!calMonths.length) return div({style:{color:'var(--text3)',textAlign:'center',padding:40,fontSize:'11px'}},'Run a scan to populate the calendar view.');
    const [cy,cm]=activeMon.split('-').map(Number);
    const daysInMonth=new Date(cy,cm,0).getDate();
    // All store locs in scan results
    const scanLocs=[...new Set(allFlatRows.map(r=>r.loc))].sort();
    // Apply grouping filter
    const okScanLocs=scanLocs.filter(l=>(INV_ORG_COORDS[l]||{}).state==='OK');
    const flScanLocs=scanLocs.filter(l=>(INV_ORG_COORDS[l]||{}).state==='FL');
    const allStoreLocs=calGroup==='ok'?okScanLocs:calGroup==='fl'?flScanLocs:scanLocs;

    const DOW_S=['Su','Mo','Tu','We','Th','Fr','Sa'];
    // Store label: 4-digit number + 2-char state flag for easy identification
    // Consistent label: first 10 chars of city name — never falls back to loc# 
    const storeLbl=loc=>{
      const name=(STORE_NAMES[loc]||loc);
      const city=name.split('-')[0].trim();
      return city.length>10?city.slice(0,9)+'…':city;
    };
    const cellBg=rows=>{
      if(!rows||!rows.length) return 'transparent';
      if(rows.some(r=>r.isHoliday)) return 'rgba(245,188,0,.18)';
      const avg=rows.reduce((a,r)=>a+r.varPct,0)/rows.length;
      if(avg>25)return'rgba(16,185,129,.25)';if(avg>10)return'rgba(16,185,129,.14)';
      if(avg<-25)return'rgba(239,68,68,.25)';if(avg<-10)return'rgba(239,68,68,.14)';
      return avg>0?'rgba(16,185,129,.07)':'rgba(239,68,68,.07)';
    };
    const cellCol=rows=>{
      if(!rows||!rows.length) return 'var(--text3)';
      if(rows.some(r=>r.isHoliday)) return '#f5bc00';
      const avg=rows.reduce((a,r)=>a+r.varPct,0)/rows.length;
      return avg>0?'#10b981':'#ef4444';
    };
    // Print calendar: generates a standalone HTML window
    const printCalendar=()=>{
      const tbl=document.querySelector('.mf-cal-table');
      if(!tbl){alert('Calendar not visible');return;}
      const monthLabel=new Date(cy,cm-1,1).toLocaleDateString('en-US',{month:'long',year:'numeric'});
      const grpLabel=calGroup==='ok'?'MCDOK (OK)':calGroup==='fl'?'Emerald Arches (FL)':'All Locations';
      const html='<html><head><title>McForecast Anomaly Calendar — '+monthLabel+'</title>'+
        '<style>body{font-family:system-ui,sans-serif;font-size:8px;padding:16px;color:#111}'+
        'h2{font-size:14px;margin:0 0 6px}p{font-size:10px;color:#666;margin:0 0 10px}'+
        'table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:2px 3px;text-align:center}'+
        'th{background:#f5f5f5;font-weight:700;font-size:7px}'+
        '.wk{background:#fafafa}.leg{display:flex;gap:12px;margin-bottom:8px;font-size:9px;align-items:center}'+
        '.ls{width:14px;height:10px;border-radius:2px;display:inline-block;margin-right:3px;border:1px solid #ccc}'+
        '@media print{button{display:none}}</style></head><body>'+
        '<button onclick="window.print()" style="margin-bottom:12px;padding:6px 14px;background:#007aff;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:12px">🖨 Print</button>'+
        '<h2>📅 McForecast Anomaly Calendar — '+monthLabel+'</h2>'+
        '<p>'+grpLabel+' · '+allStoreLocs.length+' stores · Threshold ±'+(settings.anomalyThreshold||8)+'%</p>'+
        '<div class="leg">'+
          '<span><span class="ls" style="background:rgba(239,68,68,.4)"></span>Under baseline</span>'+
          '<span><span class="ls" style="background:rgba(16,185,129,.4)"></span>Over baseline</span>'+
          '<span><span class="ls" style="background:rgba(245,188,0,.35)"></span>Holiday</span>'+
          '<span><span class="ls" style="border:2px solid #10b981;background:transparent"></span>Tagged ✅</span>'+
        '</div>'+
        tbl.outerHTML+'</body></html>';
      printHtml(html, { autoPrint: false });
    };
    return div({style:{padding:'0 0 20px'}},
      // Controls row
      div({style:{display:'flex',gap:8,marginBottom:8,flexWrap:'wrap',alignItems:'center'}},
        // Month pills
        div({style:{display:'flex',gap:3,flexWrap:'wrap',alignItems:'center',flex:1}},
          span({style:{fontSize:'9px',color:'var(--text3)',marginRight:2}},'Month:'),
          calMonths.slice(0,24).map(m=>{
            const[my,mm]=m.split('-');
            const lbl=new Date(+my,+mm-1,1).toLocaleDateString('en-US',{month:'short',year:'2-digit'});
            return btn({key:m,onClick:()=>setCalMonth(m),
              style:{padding:'2px 8px',borderRadius:99,border:'.5px solid '+(activeMon===m?'rgba(245,158,11,.4)':'var(--bdr)'),
                background:activeMon===m?'var(--adim)':'transparent',
                color:activeMon===m?'var(--amber)':'var(--text2)',fontSize:'9px',cursor:'pointer'}},lbl);
          })
        ),
        // Group filter
        div({style:{display:'flex',gap:2,border:'.5px solid var(--bdr)',borderRadius:'var(--r)',overflow:'hidden',flexShrink:0}},
          ...['all','ok','fl'].map(g=>btn({key:g,onClick:()=>setCalGroup(g),
            style:{padding:'3px 8px',border:'none',fontSize:'9px',cursor:'pointer',
              background:calGroup===g?'var(--amber)':'transparent',
              color:calGroup===g?'#000':'var(--text3)'}},
            g==='all'?'All':g==='ok'?'OK':'FL'))
        ),
        btn({className:'btn btn-sm',style:{flexShrink:0},onClick:printCalendar},'🖨 Print')
      ),
      // Legend
      div({style:{display:'flex',gap:12,fontSize:'8px',color:'var(--text3)',marginBottom:8,flexWrap:'wrap'}},
        ...[
          ['rgba(239,68,68,.25)','none','Under baseline'],
          ['rgba(16,185,129,.25)','none','Over baseline'],
          ['rgba(245,188,0,.18)','none','Holiday 🎉'],
          ['transparent','1.5px solid #10b981','Tagged ✅'],
        ].map(([bg,brd,lbl],i)=>
          div({key:i,style:{display:'flex',alignItems:'center',gap:4}},
            div({style:{width:14,height:10,borderRadius:2,background:bg,border:brd}}),lbl))),
      div({style:{overflowX:'auto'}},
        h('table',{className:'mf-cal-table',style:{borderCollapse:'collapse',fontSize:'8px'}},
          h('thead',null,h('tr',null,
            th({style:{padding:'3px 8px',color:'var(--text3)',fontWeight:600,textAlign:'left',
              borderBottom:'.5px solid var(--bdr)',minWidth:52}},'Day'),
            allStoreLocs.map(loc=>th({key:loc,style:{padding:'2px 3px',textAlign:'center',
              borderBottom:'.5px solid var(--bdr)',fontWeight:600,color:'var(--text3)',
              minWidth:34,maxWidth:50,overflow:'hidden',whiteSpace:'nowrap',fontSize:'7px',
              writingMode:'vertical-rl',transform:'rotate(180deg)',height:60,verticalAlign:'bottom'},
              title:(STORE_NAMES[loc]||loc)},
              storeLbl(loc)))
          )),
          h('tbody',null,Array.from({length:daysInMonth},(_,idx)=>idx+1).map(day=>{
            const cellD=calCells[day];
            const d=cellD?cellD.date:new Date(cy,cm-1,day,12);
            const dow=d.getDay();
            const isWkend=dow===0||dow===6;
            return tr({key:day,style:{borderBottom:'.5px solid var(--bdr)',
              background:isWkend?'var(--surf2)':'transparent'}},
              td({style:{padding:'2px 8px',fontWeight:600,color:isWkend?'var(--text2)':'var(--text3)',
                whiteSpace:'nowrap',borderRight:'.5px solid var(--bdr)'}},
                DOW_S[dow]+' '+day),
              allStoreLocs.map(loc=>{
                const rows=(calCells[day]||{rows:[]}).rows.filter(r=>r.loc===loc);
                const isT2=rows.some(r=>isTagged(r.loc,nDK(r.dKeyStr)||r.dateStr));
                const bg=rows.length?cellBg(rows):'transparent';
                const brd=isT2?'1.5px solid #10b981':rows.length?'.5px solid var(--bdr)':'.5px solid transparent';
                const varP=rows.length?rows[0].varPct:0;
                return td({key:loc,title:rows.length?((STORE_NAMES[loc]||loc).split('-').pop().trim()+': '+(varP>0?'+':'')+varP.toFixed(2)+'%'):'',
                  style:{padding:'1px 2px',cursor:rows.length?'pointer':'default'},
                  onClick:()=>rows.length&&(setScanTab('all'),setSelLoc(loc))},
                  div({style:{width:26,height:16,borderRadius:2,background:bg,border:brd,
                    display:'flex',alignItems:'center',justifyContent:'center',
                    fontSize:'7px',fontWeight:700,color:rows.length?cellCol(rows):'transparent',
                    margin:'0 auto'}},
                    rows.length?(rows.some(r=>r.isHoliday)?'🎉':Math.round(Math.abs(varP))+'%'):''));
              })
            );
          }))
        )
      )
    );
  };

  return div({style:{padding:'0 2px'}},
    showEventEntry&&h(EventEntryModal,{stores,settings,onTagEvent,onClose:()=>setShowEventEntry(false)}),
    showEventRegistry&&h(EventRegistryModal,{stores,userEvents,onTagEvent,onClose:()=>setShowEventRegistry(false)}),

    // ── Regional Events review modal ─────────────────────────────────────────
    showRegional&&pendingRegional.length>0&&div({style:{position:'fixed',inset:0,
      background:'rgba(0,0,0,.75)',zIndex:400,display:'flex',alignItems:'center',
      justifyContent:'center',padding:20}},
      div({style:{background:'var(--surf)',border:'.5px solid var(--bdr2)',borderRadius:'var(--rl)',
        maxWidth:720,width:'100%',maxHeight:'85vh',display:'flex',flexDirection:'column'}},
        div({style:{padding:'14px 18px',borderBottom:'.5px solid var(--bdr)',
          display:'flex',alignItems:'center',gap:10,flexShrink:0}},
          div(null,
            div({style:{fontSize:'14px',fontWeight:700,color:'var(--amber)'}},'🌐 Regional Events — Review & Approve'),
            div({style:{fontSize:'10px',color:'var(--text3)',marginTop:2}},
              'AI detected broad events affecting multiple stores. Review and approve tagging.')),
          btn({onClick:()=>setShowRegional(false),style:{marginLeft:'auto',background:'none',
            border:'none',color:'var(--text2)',fontSize:20,cursor:'pointer'}},'✕')),
        div({style:{overflowY:'auto',padding:'12px 18px',flex:1}},
          pendingRegional.map((event,ei)=>{
            const place=storeTownState(event.primaryRow.loc);
            // Daybreak crispening (2026-12-13) -- was a whole-card translucent-alpha wash; now
            // a neutral surface + solid left accent bar, same move as this pass's other cards.
            return div({key:ei,style:{marginBottom:16,background:'var(--surf2)',
              border:'.5px solid var(--bdr)',borderLeft:'3px solid var(--amber)',borderRadius:8,padding:'12px 14px'}},
              div({style:{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:8}},
                div(null,
                  div({style:{fontSize:'11px',fontWeight:700,color:'var(--amber)'}},'⚠ '+event.tagLabel),
                  div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},
                    'Detected at: '+(STORE_NAMES[event.primaryRow.loc]||event.primaryRow.loc)+
                    ' · '+(place?place.label:'Unknown location')+
                    ' · '+event.primaryRow.dateStr)),
                btn({className:'btn btn-sm btn-red',onClick:()=>setPendingRegional(p=>p.filter((_,i)=>i!==ei))},'✕ Dismiss')),
              div({style:{fontSize:'9px',color:'var(--text2)',marginBottom:8,lineHeight:1.5}},event.event.summary||''),
              div({style:{marginBottom:8}},
                div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:4,fontWeight:700}},'Nearby stores with same-date anomalies:'),
                div({style:{display:'flex',flexWrap:'wrap',gap:4}},
                  event.candidates.map((c,ci)=>div({key:ci,style:{fontSize:'8.5px',
                    background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:4,padding:'3px 8px'}},
                    sName(c.loc)+
                    ' · '+c.dist.toFixed(0)+'mi · '+(c.varPct>0?'+':'')+c.varPct.toFixed(2)+'%')))),
              div({style:{display:'flex',gap:6}},
                btn({className:'btn btn-a',style:{fontSize:'9px'},onClick:()=>{
                  event.candidates.forEach(c=>onTagEvent(c.loc,nDK(c.dKeyStr)||c.dateStr,event.fullNote,event.event.eventType||'other',{
                    tagLabel:event.tagLabel,aiMatched:true,aiConfidence:event.event.confidence,source:'Regional AI'}));
                  setPendingRegional(p=>p.filter((_,i)=>i!==ei));}},
                  'Apply to '+event.candidates.length+' Stores'),
                btn({className:'btn btn-sm',onClick:()=>setPendingRegional(p=>p.filter((_,i)=>i!==ei))},'Skip')
              )
            );
          })
        )
      )
    ),

    // ── Header ───────────────────────────────────────────────────────────────
    div({style:{marginBottom:8,display:'flex',justifyContent:'space-between',alignItems:'flex-start',flexWrap:'wrap',gap:6}},
      div(null,
        div({style:{fontSize:'13px',fontWeight:700,marginBottom:2}},'🔍 Historical Sales Anomaly Scanner'),
        div({style:{fontSize:'9px',color:'var(--text3)',lineHeight:1.6}},
          span(null,'DOW trimmed mean baseline · holiday-excluded · all loaded history · '),
          span({style:{fontStyle:'italic'}},'vs LY% = same date 52 weeks prior. Anomaly = deviation from DOW avg > ±threshold.'))),
      pendingRegional.length>0&&btn({className:'btn btn-sm',style:{color:'#f5bc00',borderColor:'rgba(245,188,0,.3)'},
        onClick:()=>setShowRegional(true)},'🌐 '+pendingRegional.length+' Regional Pending')
    ),

    // ── Unified Controls bar ─────────────────────────────────────────────────
    div({style:{display:'flex',gap:5,alignItems:'center',flexWrap:'wrap',
      background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
      padding:'7px 10px',marginBottom:0}},
      // ── 🔽 FILTERS pill ────────────────────────────────────────────────
      div({style:{position:'relative'}},
        btn({className:'btn btn-sm',
          style:{display:'flex',alignItems:'center',gap:4,
            color:(dowFilter.length>0||threshold!==8)?'var(--amber)':'var(--text2)',
            borderColor:(dowFilter.length>0||threshold!==8)?'rgba(245,158,11,.4)':'var(--bdr)',
            background:(dowFilter.length>0||threshold!==8)?'var(--adim)':'transparent'},
          onClick:()=>setFiltersOpen(o=>!o)},
          '🔽 Filters',
          (dowFilter.length>0||threshold!==8)&&span({style:{fontSize:'8px',
            background:'var(--amber)',color:'#000',borderRadius:99,padding:'0 5px',marginLeft:3}},
            [threshold!==8?'±'+threshold+'%':'',dowFilter.length?dowFilter.length+'d':''].filter(Boolean).join(' ')),
          span({style:{fontSize:'9px',color:'var(--text3)',marginLeft:2}},filtersOpen?'▲':'▼')
        )
      ),
      div({style:{width:'.5px',height:14,background:'var(--bdr2)',margin:'0 2px'}}),
      btn({className:'btn btn-sm',style:{color:'#10b981',borderColor:'rgba(16,185,129,.3)'},
        onClick:()=>setShowEventEntry(true)},'➕ Add Event'),
      btn({className:'btn btn-sm',style:{color:'#a5b4fc',borderColor:'rgba(165,180,252,.3)'},
        title:'View all tagged events registry',onClick:()=>setShowEventRegistry(true)},'📋 Registry'),
      div({style:{display:'flex',gap:4,marginLeft:'auto',flexWrap:'wrap',alignItems:'center'}},
        results&&btn({className:'btn btn-sm',onClick:exportCSV},'⬇ CSV'),
        results&&btn({className:'btn btn-sm',style:{color:'#60a5fa',borderColor:'rgba(96,165,250,.3)'},onClick:exportHTMLReport},'📊 Report'),
        results&&btn({className:'btn btn-sm',style:{color:'#a5b4fc',borderColor:'rgba(165,180,252,.3)'},
          onClick:()=>{const _ue=(()=>{try{return JSON.parse(localStorage.getItem('mf_events')||'{}');}catch{return {};}})();const loc=selLoc&&selLoc!=='all'?selLoc:stores&&stores[0]&&stores[0].loc;if(!loc){alert('Select a location first.');return;}generateReviewPack(loc,ds,settings,_ue);}},'📤 Pack'),
        results&&btn({className:'btn btn-sm',style:{color:'#34d399',borderColor:'rgba(52,211,153,.3)'},
          onClick:()=>{const inp=document.createElement('input');inp.type='file';inp.accept='.json';inp.onchange=e=>{if(e.target.files[0])importReview(e.target.files[0],onTagEvent,(n,name)=>{alert('✅ Imported '+n+(n!==1?' responses':' response')+' from '+name+'.');});};inp.click();}},'📥 Import'),
        results&&!batchScanning&&btn({className:'btn btn-sm',
          style:{color:'#a5b4fc',borderColor:'rgba(165,180,252,.3)'},
          title:'AI scan all untagged anomalies (skips already-tagged rows)',
          onClick:runBatchAIScan},'🤖 AI Batch'),
        results&&batchScanning&&div({style:{display:'flex',alignItems:'center',gap:6}},
          span({style:{fontSize:'8.5px',color:'#a5b4fc',fontFamily:'var(--mono)'}},'🤖 '+batchProg.done+'/'+batchProg.total+' · '+batchProg.tagged+'✓'),
          btn({className:'btn btn-sm btn-red',style:{fontSize:'8px'},onClick:()=>{cancelBatchRef.current=true;setBatchScanning(false);}},'■ Stop')),
        results&&btn({className:'btn btn-sm',style:{color:'#ef4444',borderColor:'rgba(239,68,68,.3)'},
          title:'Clear cached scan results',onClick:clearCache},'🗑'),
        btn({className:'btn btn-a',onClick:runScan,disabled:scanning||!ds?.loaded,
          style:{fontWeight:700,padding:'5px 16px'}},
          scanning?'⏳ '+progress+'%…':results?'↻ Re-Scan':'▶ Run Scan')
      )
    ),

    // ── KPI Summary ───────────────────────────────────────────────────────────
    results&&div({style:{display:'flex',gap:5,marginBottom:8,flexWrap:'wrap'}},
      ...[
        {l:'Total',    v:tagCounts.tot,   col:'var(--text)',  bg:'var(--surf2)'},
        {l:'Under',    v:allFlatRows.filter(r=>r.varPct<0).length, col:'var(--crit)', bg:'rgba(239,68,68,.06)'},
        {l:'Over',     v:allFlatRows.filter(r=>r.varPct>0).length, col:'#34d399', bg:'rgba(16,185,129,.06)'},
        {l:'Tagged',   v:tagCounts.tagged+'  /  '+tagCounts.tot+'   ('+tagCounts.pct+'%)', col:'#10b981', bg:'rgba(16,185,129,.06)'},
        {l:'AI Auto',  v:tagCounts.aiTagged,  col:'#60a5fa',  bg:'rgba(96,165,250,.06)'},
        {l:'Holidays', v:tagCounts.hols,      col:'#f5bc00',  bg:'rgba(245,188,0,.06)'},
        {l:'Untagged', v:tagCounts.untagged,  col:tagCounts.untagged>0?'#f97316':'#10b981', bg:tagCounts.untagged>0?'rgba(249,115,22,.06)':'rgba(16,185,129,.04)'},
      ].map((k,i)=>div({key:i,style:{flex:'1 1 80px',minWidth:80,background:k.bg,
        border:'.5px solid var(--bdr)',borderRadius:6,padding:'6px 10px'}},
        div({style:{fontSize:'7.5px',textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',marginBottom:2}},k.l),
        div({style:{fontSize:'13px',fontFamily:'var(--mono)',fontWeight:700,color:k.col}},''+k.v)
      ))
    ),

    // ── Coverage progress bar ─────────────────────────────────────────────────
    results&&tagCounts.tot>0&&(()=>{
      const {tagged,aiTagged,manual,holTagged,tot}=tagCounts;
      const bar=(pct2,col)=>div({style:{height:'100%',width:Math.max(0,pct2)+'%',background:col,transition:'width .5s'}});
      return div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
        padding:'5px 10px',marginBottom:8}},
        div({style:{display:'flex',justifyContent:'space-between',marginBottom:3,fontSize:'8px',color:'var(--text3)'}},
          span(null,'Coverage — '+tagged+' of '+tot+' tagged ('+tagCounts.pct+'%)'),
          div({style:{display:'flex',gap:10}},
            span(null,span({style:{color:'#10b981'}},'█'),' '+manual+' manual'),
            span(null,span({style:{color:'#60a5fa'}},'█'),' '+aiTagged+' AI'),
            span(null,span({style:{color:'#f5bc00'}},'█'),' '+holTagged+' holiday'),
            span({style:{color:tagCounts.untagged>0?'#f97316':'var(--text3)'}},span(null,'□'),' '+tagCounts.untagged+' open')
          )
        ),
        div({style:{height:5,borderRadius:3,background:'var(--surf3)',display:'flex',overflow:'hidden'}},
          bar(Math.round(manual/tot*100),'#10b981'),
          bar(Math.round(aiTagged/tot*100),'#60a5fa'),
          bar(Math.round(holTagged/tot*100),'#f5bc00')
        )
      );
    })(),

    // ── Tab bar ───────────────────────────────────────────────────────────────
    results&&div({style:{display:'flex',gap:0,borderBottom:'.5px solid var(--bdr)',marginBottom:10}},
      ...[
        {id:'all',      l:'📋 All',         n:sortedRows.length},
        {id:'review',   l:'❓ Needs Review', n:tagCounts.untagged},
        {id:'tagged',   l:'✅ Tagged',       n:tagCounts.tagged},
        {id:'holidays', l:'🎉 Holidays',     n:tagCounts.hols},
        {id:'calendar', l:'📅 Calendar',     n:null},
      ].map(t=>btn({key:t.id,
        style:{padding:'6px 12px',border:'none',
          borderBottom:scanTab===t.id?'2px solid var(--amber)':'2px solid transparent',
          fontSize:'10px',fontWeight:scanTab===t.id?700:400,background:'transparent',
          color:scanTab===t.id?'var(--amber)':'var(--text3)',cursor:'pointer',whiteSpace:'nowrap'},
        onClick:()=>setScanTab(t.id)},
        t.l+(t.n!=null?' ('+t.n+')':'')))
    ),

    // ── Calendar tab ──────────────────────────────────────────────────────────
    results&&scanTab==='calendar'&&calendarView(),

    // ── Table tabs ────────────────────────────────────────────────────────────
    results&&scanTab!=='calendar'&&div(null,
      // ── FILTERS expanded panel ────────────────────────────────────────────
      filtersOpen&&div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',
        borderRadius:'var(--r)',padding:'12px 14px',marginBottom:6,
        display:'flex',flexDirection:'column',gap:10}},
        // Threshold
        div({style:{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}},
          div({style:{display:'flex',alignItems:'center',gap:6,flex:'0 0 auto'}},
            span({style:{fontSize:'9px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px',width:70}},'Threshold'),
            h('input',{type:'range',min:5,max:20,step:1,value:threshold,
              onChange:e=>setThreshold(+e.target.value),style:{width:80}}),
            span({style:{fontSize:'11px',fontFamily:'var(--mono)',color:'var(--amber)',fontWeight:700,minWidth:36}},'±'+threshold+'%')
          ),
          div({style:{fontSize:'8.5px',color:'var(--text3)',lineHeight:1.5,flex:1}},
            'Days where sales deviate from the DOW trimmed-mean baseline by more than this amount are flagged. ',
            span({style:{color:'var(--amber)'}},'Lower threshold = more flags. Higher = fewer, larger anomalies only.'))
        ),
        // DOW filter
        div({style:{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}},
          span({style:{fontSize:'9px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px',width:70,flexShrink:0}},'Day of Week'),
          div({style:{display:'flex',gap:3,flexWrap:'wrap'}},
            btn({className:'btn btn-sm',style:{fontSize:'8.5px',padding:'3px 8px',
              background:dowFilter.length===0?'var(--adim)':'transparent',
              color:dowFilter.length===0?'var(--amber)':'var(--text3)',
              borderColor:dowFilter.length===0?'rgba(245,158,11,.4)':'var(--bdr)'},
              onClick:()=>setDowFilter([])},'All'),
            ...DOW_LABELS.map((d,i)=>btn({key:i,className:'btn btn-sm',
              style:{fontSize:'8.5px',padding:'3px 8px',minWidth:30,
                background:dowFilter.includes(i)?'var(--adim)':'transparent',
                color:dowFilter.includes(i)?'var(--amber)':'var(--text3)',
                borderColor:dowFilter.includes(i)?'rgba(245,158,11,.4)':'var(--bdr)'},
              onClick:()=>setDowFilter(prev=>prev.includes(i)?prev.filter(x=>x!==i):[...prev,i])},d))
          ),
          dowFilter.length>0&&div({style:{fontSize:'8.5px',color:'var(--text3)',fontStyle:'italic'}},
            'Showing: '+dowFilter.map(i=>DOW_FULL[i]).join(', '))
        ),
        // Reset
        (threshold!==8||dowFilter.length>0)&&btn({className:'btn btn-sm',
          style:{alignSelf:'flex-start',fontSize:'8.5px',color:'var(--text3)'},
          onClick:()=>{setThreshold(8);setDowFilter([]);}},
          '↺ Reset Filters')
      ),
      // Location + sort + filter controls
      div({style:{display:'flex',gap:5,alignItems:'center',flexWrap:'wrap',marginBottom:7}},
        div({style:{display:'flex',flexDirection:'column',gap:1}},
          span({style:{fontSize:'7px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px'}},'Location'),
          h('select',{value:selLoc,onChange:e=>setSelLoc(e.target.value),
            style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
              color:'var(--text)',fontSize:'10px',padding:'3px 8px',maxWidth:180}},
            h('option',{value:'all'},'All Stores ('+Object.keys(results||{}).length+')'),
            Object.keys(results||{}).map(loc=>h('option',{key:loc,value:loc},
              sName(loc))))),
        div({style:{display:'flex',flexDirection:'column',gap:1}},
          span({style:{fontSize:'7px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px'}},'Sort'),
          div({style:{display:'flex',gap:3}},
            btn({className:'btn btn-sm'+(sortBy==='variance'?' btn-a':''),onClick:()=>setSortBy('variance')},'Impact'),
            btn({className:'btn btn-sm'+(sortBy==='date'?' btn-a':''),onClick:()=>setSortBy('date')},'Date'))),
        scanTab==='all'&&div({style:{display:'flex',flexDirection:'column',gap:1}},
          span({style:{fontSize:'7px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px'}},'Include'),
          btn({className:'btn btn-sm'+(showHols?' btn-a':''),
            onClick:()=>setShowHols(v=>!v)},'🎉 Holidays')),
        span({style:{fontSize:'9px',color:'var(--text3)',alignSelf:'flex-end',paddingBottom:2}},
          tabRows.length+' rows'+(selLoc!=='all'?' · '+sName(selLoc):''))
      ),
      // Results table
      tabRows.length>0?
        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9.5px'}},
          h('thead',null,h('tr',null,
            ...['Store','Date','Day','Actual $','DOW Avg','vs DOW%','vs LY%','Status',''].map((l,i)=>
              th({key:i,style:{padding:'5px 8px',fontSize:'8px',fontWeight:700,textTransform:'uppercase',
                letterSpacing:'.4px',color:'var(--text3)',borderBottom:'.5px solid var(--bdr)',
                textAlign:i>=3&&i<=5?'right':'left',whiteSpace:'nowrap'}},l))
          )),
          h('tbody',null,...tabRows.map((row,i)=>renderRow(row,i)))
        ):
        div({style:{color:'var(--text3)',textAlign:'center',padding:'28px 16px',fontSize:'11px',
          background:'var(--surf2)',borderRadius:'var(--r)',border:'.5px dashed var(--bdr)'}},
          scanTab==='review' ?'✓ All caught up — no unreviewed anomalies in current filter.':
          scanTab==='tagged' ?'No tagged anomalies yet. Run scan and start tagging.':
          scanTab==='holidays'?'No holidays detected. Check that your data covers holiday periods.':
          'No anomalies match the current filter.')
    ),

    // ── Empty state ────────────────────────────────────────────────────────────
    !results&&!scanning&&div({style:{color:'var(--text3)',fontSize:'11px',textAlign:'center',
      padding:'40px 16px',border:'.5px dashed var(--bdr)',borderRadius:'var(--rl)'}},
      div({style:{fontSize:'32px',marginBottom:12}},'🔍'),
      div({style:{fontWeight:700,color:'var(--text)',marginBottom:6}},'Ready to Scan'),
      div({style:{fontSize:'10px',lineHeight:1.8,color:'var(--text3)'}},
        'Compares each day to its store-specific day-of-week baseline.\n'+
        'Flags deviations beyond ±'+threshold+'%. Tags are stored separately\n'+
        'and persist across re-scans and page refreshes.'))
  );
}

// Owner, live, 2026-10-14: "why don't we include an area in the panel to check on progress of
// any and all open coaching issues. To see what is happening and be able to append new notes to
// it with time stamped and date stamped entries and by whom." A coaching-review item only ever
// surfaces in the main findings list once its 30-day review comes due (toAttentionItem()) -- this
// is the browsable superset (openCoachingCycles, engine/coaching-loop.js), with a per-cycle
// append-only note log (coaching_cycle_notes, separate from coaching_cycles.note, the one-time
// start note) so progress can be recorded WHILE a cycle is still open, not just at the end.
function OpenCoachingNoteForm({cycleId, loc, onAdded}) {
  const [text, setText] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const add = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    try {
      const { error } = await addCoachingCycleNote({ cycleId, loc, note: text });
      if (!error) { setText(''); onAdded && onAdded(); }
    } finally { setSaving(false); }
  };
  return div({style:{display:'flex',gap:6,marginTop:8}},
    h('input', {
      type: 'text', value: text, placeholder: 'Add a progress note…', disabled: saving,
      onChange: e => setText(e.target.value),
      onKeyDown: e => { if (e.key === 'Enter') add(); },
      style: {flex:1,fontSize:'10px',padding:'5px 8px',background:'var(--surf3)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',color:'var(--text)'},
    }),
    btn({className:'btn btn-sm',style:{fontSize:'9px'},disabled:saving||!text.trim(),onClick:add}, saving?'Adding…':'+ Add')
  );
}

function OpenCoachingSection({ds, onCoachingSaved, onLogVerdict}) {
  const [open, setOpen] = React.useState(false);
  const [expandedCycle, setExpandedCycle] = React.useState(null);
  const cycles = React.useMemo(() => openCoachingCycles(ds?.coachingCycles || []), [ds?.coachingCycles]);
  const notesByCycle = React.useMemo(() => {
    const m = new Map();
    for (const n of (ds?.coachingCycleNotes || [])) {
      if (!m.has(n.cycleId)) m.set(n.cycleId, []);
      m.get(n.cycleId).push(n);
    }
    return m;
  }, [ds?.coachingCycleNotes]);

  const dueLabel = (d) => d < 0 ? `${-d} day${-d===1?'':'s'} overdue` : d === 0 ? 'Due today' : `Due in ${d} day${d===1?'':'s'}`;
  const fmtDT = (iso) => { try { return new Date(iso).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}); } catch { return iso; } };

  return div({style:{marginTop:12,border:'.5px solid var(--bdr)',borderRadius:'var(--r)',overflow:'hidden'}},
    div({onClick:()=>setOpen(p=>!p),style:{display:'flex',alignItems:'center',
      justifyContent:'space-between',padding:'7px 12px',cursor:'pointer',
      background:'var(--surf2)',fontSize:'10px',fontWeight:700,color:'var(--amber)'}},
      span(null,'🎯 Open Coaching ('+cycles.length+')'),
      span({style:{fontSize:'9px',color:'var(--text3)'}},open?'collapse':'expand')
    ),
    open && div({style:{padding:'8px 12px',display:'flex',flexDirection:'column',gap:6}},
      cycles.length===0
        ? div({style:{fontSize:'9px',color:'var(--text3)',textAlign:'center',padding:8}},'No open coaching cycles')
        : cycles.map(c => {
            const spec = COACHING_METRICS[c.metric];
            const notes = notesByCycle.get(c.id) || [];
            const isOpen = expandedCycle === c.id;
            return div({key:c.id,style:{border:'.5px solid var(--bdr)',borderRadius:'var(--r)',overflow:'hidden'}},
              div({onClick:()=>setExpandedCycle(p=>p===c.id?null:c.id),style:{display:'flex',alignItems:'center',gap:8,padding:'7px 10px',cursor:'pointer',background:'var(--surf)'}},
                span({style:{fontWeight:700,fontSize:'10.5px',color:'var(--text)',flexShrink:0}}, sName(c.loc)),
                span({style:{fontSize:'9px',color:'var(--text3)',flexShrink:0}}, spec?.label || c.metric),
                div({style:{flex:1,minWidth:0,fontSize:'9px',color:'var(--text3)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},
                  !isOpen && (c.note || '')),
                span({style:{fontSize:'9px',fontWeight:700,color:c.daysUntilReview<0?'var(--crit)':c.daysUntilReview<=3?'#f5bc00':'var(--text3)',flexShrink:0}}, dueLabel(c.daysUntilReview)),
                span({style:{fontSize:'9px',color:'var(--text3)',flexShrink:0}}, notes.length+' note'+(notes.length===1?'':'s')),
                span({style:{fontSize:'10px',color:'var(--text3)',flexShrink:0}}, isOpen?'▾':'▸')
              ),
              isOpen && div({style:{padding:'10px 12px',background:'var(--surf2)',display:'flex',flexDirection:'column',gap:8}},
                div({style:{fontSize:'9px',color:'var(--text3)'}},
                  'Coached '+c.coachedAt+(c.baseline!=null?` · baseline ${(c.baseline*100).toFixed(2)}%`:'')+' · review '+c.reviewAt),
                c.note && div({style:{fontSize:'10px',color:'var(--text2)',lineHeight:1.5,padding:'6px 8px',background:'var(--surf3)',borderRadius:'var(--r)'}},
                  '📝 ',h('b',null,'Start: '),c.note),
                notes.length>0 && div({style:{display:'flex',flexDirection:'column',gap:4}},
                  ...notes.map(n => div({key:n.id,style:{fontSize:'9.5px',color:'var(--text2)',lineHeight:1.5,borderLeft:'2px solid var(--bdr)',paddingLeft:7}},
                    n.note,
                    div({style:{fontSize:'8px',color:'var(--text3)',marginTop:1}},
                      (n.author||'Unknown')+' · '+fmtDT(n.createdAt))
                  ))
                ),
                h(OpenCoachingNoteForm, {cycleId:c.id, loc:c.loc, onAdded:onCoachingSaved}),
                c.daysUntilReview<=0 && div({style:{display:'flex',justifyContent:'flex-end',marginTop:4}},
                  btn({className:'btn btn-sm',style:{fontSize:'9px',color:'var(--amber)'},onClick:()=>onLogVerdict&&onLogVerdict(c)},'🎯 Log Verdict →'))
              )
            );
          })
    )
  );
}

// ── Unexplained Rate Jumps (owner request 2026-10-15) ───────────────────────────────────────
// "You should be able to detect that as well from data pulls" — a sibling of Open Coaching
// just above, same collapsible-section shape, surfacing engine/pay-events.js's
// detectAropJumps() so a real AROP step shows up here WITHOUT the owner having to go looking
// for it on the Labor & Scheduling tab (where the full log + impact report lives, #63).
function UnexplainedRateJumpsSection({ds, stores, onPayEventSaved}) {
  const [open, setOpen] = React.useState(false);
  const [payModalLoc, setPayModalLoc] = React.useState(null);
  const allLocs = React.useMemo(() => (stores || []).filter(s => /^\d+$/.test(s.loc)).map(s => s.loc), [stores]);
  const jumps = React.useMemo(() => detectAropJumps(ds, allLocs, ds?.payEvents || []), [ds, allLocs]);

  return div({style:{marginTop:12,border:'.5px solid var(--bdr)',borderRadius:'var(--r)',overflow:'hidden'}},
    div({onClick:()=>setOpen(p=>!p),style:{display:'flex',alignItems:'center',
      justifyContent:'space-between',padding:'7px 12px',cursor:'pointer',
      background:'var(--surf2)',fontSize:'10px',fontWeight:700,color:'#f59e0b'}},
      span(null,'💰 Unexplained Rate Jumps ('+jumps.length+')'),
      span({style:{fontSize:'9px',color:'var(--text3)'}},open?'collapse':'expand')
    ),
    open && div({style:{padding:'8px 12px',display:'flex',flexDirection:'column',gap:6}},
      jumps.length===0
        ? div({style:{fontSize:'9px',color:'var(--text3)',textAlign:'center',padding:8}},'No unexplained AROP jumps right now.')
        : jumps.map(j => div({key:j.loc,style:{display:'flex',alignItems:'center',gap:10,padding:'6px 10px',borderRadius:'var(--r)',background:'var(--surf)',border:'.5px solid var(--bdr)',fontSize:'10px'}},
            span({style:{fontWeight:700,color:'var(--text)',minWidth:140}}, sName(j.loc)),
            span({style:{color:'var(--text2)',fontFamily:'var(--mono)'}}, '$'+j.prior.toFixed(2)+' → $'+j.current.toFixed(2)),
            span({style:{color:'#f59e0b',fontWeight:700,fontFamily:'var(--mono)'}}, '+$'+j.delta.toFixed(2)+'/hr'),
            btn({style:{marginLeft:'auto',fontSize:'9px',padding:'2px 8px',borderRadius:4,background:'transparent',color:'var(--amber)',border:'.5px solid rgba(245,188,0,.4)',cursor:'pointer'},
              onClick:()=>setPayModalLoc(j.loc)},'💰 Log reason')))
    ),
    payModalLoc && h(PayEventModal, {
      loc: payModalLoc, ds,
      onClose: () => setPayModalLoc(null),
      onSaved: onPayEventSaved,
    }),
  );
}

function AttentionPanel({stores, ds, dateRange, swingAcks, swingItems, onSelectStore, onClose, onCoachingSaved, onPayEventSaved}) {
  // #208 — which coaching cycle a "Log Verdict →" item is following up on.
  const [reviewCycle, setReviewCycle] = React.useState(null);
  // Part 2 of the Attention Now / Needs Attention merge (issue #115): severity-ranked,
  // expandable store list replaces the old two-column (list + detail-pane) layout.
  const [filter, setFilter] = React.useState('all'); // 'all' | 'critical' | 'watch'
  const [ackOpen, setAckOpen] = React.useState(false);
  const [greenOpen, setGreenOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState({});
  const [acks, setAcks] = React.useState({});

  // Acks persist to user_settings under ATTENTION_ACK_SETTING_KEY — a SEPARATE row
  // from the swing alarm's ACK_SETTING_KEY. Sharing one blob would let pruneAcks drop
  // the other domain's acks past its cutoff the moment its own live-item set didn't
  // include them (issue #115, Trap 2).
  React.useEffect(() => {
    let live = true;
    loadUserSetting(ATTENTION_ACK_SETTING_KEY).then(v => { if (live && v && typeof v === 'object') setAcks(v); }).catch(()=>{});
    return () => { live = false; };
  }, []);

  // Sourced from the SAME buildAttentionFeed engine WhatNeedsAttentionPanel used
  // (Part 1 of this merge, now retired — see App.js) — this panel sees buildBrief's
  // own findings (cash/labor/OEPE/sales-decline/etc) PLUS the other 9 cross-domain
  // detectors (FOB outliers, behind-LY, slow DT, visit-readiness, signal decay, sync
  // staleness, integrity flags). A store that used to show up in EITHER panel still
  // shows up here.
  //
  // max is effectively unbounded: this view is store-GROUPED, not a flat top-N list, so
  // capping it the way the old WhatNeedsAttentionPanel's max:20 did would silently drop
  // whole stores from a store-grouped view (rankAttention's own no-silent-caps warning
  // is what would catch that mistake, not a number picked here).
  const feed = useAttentionFeed({ ds, stores, dateRange, max: Infinity });

  // Attention items already carry a unique `id` (finding-${loc}-${rule}, fob-${loc},
  // etc.) — key acks on THAT, not the swing alarm's default `loc:to:severity` key,
  // which collides for two different crit findings at the same store: both would key
  // as e.g. `10422::crit`, so acknowledging one would silently acknowledge the other
  // (issue #115, Trap 1).
  const feedKeyFn = React.useCallback((item) => (item && item.id) || '', []);

  const { pending } = React.useMemo(() => partitionAcked(feed, acks, feedKeyFn), [feed, acks, feedKeyFn]);

  // One persistent home for both ack domains (issue #140) — reads swing_acks and
  // attention_acks directly rather than only what's still live in `feed`/`swingItems`, so an
  // ack whose underlying finding has since resolved still shows here (store, what, who, when)
  // until pruneAcks ages it out at 120 days, instead of vanishing the moment it's clicked.
  const ackHistory = React.useMemo(() => buildAckHistory({
    swingAcks: swingAcks || {}, attentionAcks: acks, swingItems: swingItems || [], attentionItems: feed, storeName: sNameC,
  }), [swingAcks, acks, swingItems, feed]);

  const ackItem = React.useCallback((item) => {
    // Who acknowledged matters — an audit trail, not just a dismissal. Mirrors the
    // swing alarm's ackSwing (App.js) since there's no userEmail binding in this
    // component either.
    (async () => {
      let who = null;
      try { who = (await supabase?.auth?.getUser())?.data?.user?.email || null; } catch {}
      setAcks(prev => {
        const next = pruneAcks(acknowledge(prev, item, who, feedKeyFn), feed, { keyFn: feedKeyFn });
        saveUserSetting(ATTENTION_ACK_SETTING_KEY, next).catch(()=>{});
        return next;
      });
    })();
  }, [feed, feedKeyFn]);

  const storesByLoc = React.useMemo(() => {
    const m = new Map();
    for (const s of (stores || [])) m.set(unpad(s.loc), s);
    return m;
  }, [stores]);

  // Loc-less items (sync staleness, fading saved signals) have nowhere to live in a
  // store-grouped list — pinned in a strip above it instead of dropped. Retiring
  // Attention Now (this PR) makes this strip the ONLY surface where staleData's
  // "auto-sync may be down" alert still shows — this repo has been bitten twice by
  // exactly what it watches, so it must not be sorted among stores or silently lost.
  const districtItems = React.useMemo(() => pending.filter(i => i.loc == null), [pending]);

  const storeFindings = React.useMemo(()=>groupAttentionByStore(pending, storesByLoc, unpad),[pending, storesByLoc]);

  const critStores = storeFindings.filter(x=>x.crits.length>0);
  const warnStores = storeFindings.filter(x=>x.crits.length===0&&x.warns.length>0);
  const displayList = filter==='critical'?critStores:filter==='watch'?warnStores:storeFindings;

  // Running Well: buildAttentionFeed's detectors are exception-only and structurally
  // cannot name a healthy store, so a clean district would otherwise render as an
  // empty screen. Membership (zero pending crit/warn attention items) is trustworthy;
  // sorted by NAME, not score — DistrictPriorityBrief's green tier sorts by
  // opsScore+ctrlScore, the exact composite the owner has flagged for review, so
  // carrying that ranking here would just import the same unreliability (issue #115).
  const flaggedLocs = React.useMemo(()=>new Set(storeFindings.map(x=>unpad(x.store.loc))), [storeFindings]);
  const greenStores = React.useMemo(()=>
    (stores||[]).filter(s=>/^\d+$/.test(s.loc) && !flaggedLocs.has(unpad(s.loc)))
      .sort((a,b)=>(a.name||sNameC(a.loc)).localeCompare(b.name||sNameC(b.loc)))
  ,[stores, flaggedLocs]);

  const toggleStore = (loc) => setExpanded(p=>({...p,[loc]:!p[loc]}));
  const toggleFilter = (f) => setFilter(p=>p===f?'all':f);

  const sevChip = (label, count, color, active, onClick) =>
    btn({onClick, style:{display:'flex',alignItems:'center',gap:5,padding:'4px 10px',
      borderRadius:20,border:'1px solid '+(active?color:'var(--bdr)'),
      background:active?color+'1f':'transparent',color:active?color:'var(--text2)',
      fontSize:'10.5px',fontWeight:700,cursor:'pointer'}},
      span({style:{fontSize:'10px'}},'●'), span(null,count+' '+label));

  const findingRow = (item, i) => {
    const sev = SEV_META[item.severity] || SEV_META.info;
    // #208 — a coaching-review item's action is "Log Verdict", never "Ack": acknowledging
    // it would just hide the follow-up without ever measuring whether the coaching worked,
    // defeating the entire point of the loop.
    const isCoachingReview = item.kind === 'coaching-review';
    return div({key:item.id||i, style:{marginBottom:6,padding:'8px 12px',
      background:sev.color+'0f',borderRadius:'var(--r)',borderLeft:'3px solid '+sev.color,
      display:'flex',alignItems:'flex-start',gap:8}},
      div({style:{flex:1,minWidth:0}},
        div({style:{fontSize:'10px',fontWeight:700,color:sev.color,marginBottom:3}},item.title||''),
        div({style:{fontSize:'9px',color:'var(--text2)',lineHeight:1.5}},item.detail||'')),
      isCoachingReview
        ? btn({className:'btn btn-sm',style:{fontSize:'8px',padding:'3px 7px',flexShrink:0,color:'var(--amber)'},
            onClick:()=>setReviewCycle((ds.coachingCycles||[]).find(c=>c.id===item.cycleId)||null),
            title:'Record the measured follow-up for this coaching cycle'},'🎯 Log Verdict →')
        : btn({className:'btn btn-sm',style:{fontSize:'8px',padding:'3px 7px',flexShrink:0},
            onClick:()=>ackItem(item),title:'Acknowledge — dismiss until this situation changes'},'✓ Ack')
    );
  };

  // Renders one row of the merged ack history (issue #140) — store, what, who, when, and
  // (for a finding that's since resolved) a plain note that it's no longer live rather than
  // pretending nothing changed.
  const ackedRow = (row) => {
    const sev = SEV_META[row.severity] || SEV_META.info;
    const when = row.at ? new Date(row.at).toLocaleString('en-US',
      {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : null;
    return div({key:row.key, style:{marginBottom:4,padding:'6px 12px',
      background:'var(--surf2)',borderRadius:'var(--r)',display:'flex',alignItems:'center',gap:8}},
      span({style:{fontSize:9,color:sev.color,flexShrink:0}},'●'),
      div({style:{flex:1,minWidth:0,fontSize:'9.5px',color:'var(--text3)',
        overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},
        (row.storeName?row.storeName+' — ':'')+row.what+(row.resolved?' (resolved)':'')),
      when&&span({style:{fontSize:'8px',color:'var(--text3)',flexShrink:0}},when),
      row.by&&span({style:{fontSize:'8px',color:'var(--text3)',flexShrink:0}},row.by)
    );
  };

  return h(RoutePanelShell,{
    title:'⚠ Needs Attention',
    // Panel Readiness triage Batch 1 (2026-12-13, owner note: "state the represented data date
    // explicitly") -- this used to say nothing about WHEN the findings are from. Each finding
    // here is cross-domain (cash/labor/OEPE/sales-decline/FOB/etc, dispatch #115's own merge),
    // each sourced from its own stream with its own lookback -- so this states the one honest,
    // shared fact (data current through the last closed business day) rather than a single
    // precise date that would overclaim uniformity across detectors it doesn't have.
    subtitle:div({style:{display:'flex',alignItems:'center',flexWrap:'wrap',gap:4}},
      span(null,'Ranked by worst finding per store · click a chip to filter'),
      span({style:{color:'var(--text3)'}},' · Data current through '+lastClosedBusinessDay().toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})),
      h(InfoIcon,{articleKey:'attention_guide'})),
    onBack:onClose,
  },
    // Clickable severity chips (Notes 61 DV14) — moved into the body since RoutePanelShell
    // has no subHeader slot (same treatment as perf-reviews' TabBar, dispatch #55 Part B).
    div({style:{display:'flex',gap:8,padding:'0 0 10px',borderBottom:'.5px solid var(--bdr)',marginBottom:10,flexWrap:'wrap'}},
      sevChip('Critical',critStores.length,'var(--crit)',filter==='critical',()=>toggleFilter('critical')),
      sevChip('Watch',warnStores.length,'#f5bc00',filter==='watch',()=>toggleFilter('watch')),
      sevChip('Acknowledged',ackHistory.length,'#10b981',ackOpen,()=>setAckOpen(p=>!p))
    ),

    div(null,

        // Pinned district strip — loc-less items, never sorted among stores.
        districtItems.length>0&&div({style:{marginBottom:12}},
          div({style:{fontSize:'8.5px',fontWeight:700,letterSpacing:'.5px',textTransform:'uppercase',
            color:'var(--text3)',marginBottom:5}},'District'),
          ...districtItems.map(findingRow)
        ),

        // Acknowledged — collapsible, home near the top.
        div({style:{marginBottom:12,border:'.5px solid var(--bdr)',borderRadius:'var(--r)',overflow:'hidden'}},
          div({onClick:()=>setAckOpen(p=>!p),style:{display:'flex',alignItems:'center',
            justifyContent:'space-between',padding:'7px 12px',cursor:'pointer',
            background:'var(--surf2)',fontSize:'10px',fontWeight:700,color:'var(--text2)'}},
            span(null,'✓ Acknowledged ('+ackHistory.length+')'),
            span({style:{fontSize:'9px',color:'var(--text3)'}},ackOpen?'collapse':'expand')
          ),
          ackOpen&&div({style:{padding:'8px 12px'}},
            ackHistory.length===0
              ?div({style:{fontSize:'9px',color:'var(--text3)',textAlign:'center',padding:8}},'Nothing acknowledged yet')
              :ackHistory.map(ackedRow)
          )
        ),

        // Active store list — ranked by worst finding.
        displayList.length===0
          ?div({style:{padding:24,fontSize:'10px',color:'var(--text3)',textAlign:'center'}},
              'No issues in this category ✓')
          :displayList.map(item=>{
              const loc = item.store.loc;
              const isOpen = !!expanded[loc];
              const sev = item.crits.length>0?SEV_META.crit:SEV_META.warn;
              return div({key:loc,style:{marginBottom:6,border:'.5px solid var(--bdr)',
                borderRadius:'var(--r)',overflow:'hidden'}},
                div({onClick:()=>toggleStore(loc),style:{display:'flex',alignItems:'center',
                  gap:8,padding:'9px 12px',cursor:'pointer',background:'var(--surf2)'}},
                  span({style:{fontSize:10,color:sev.color,flexShrink:0}},'●'),
                  span({style:{fontWeight:700,fontSize:'11px',color:'var(--text)',flexShrink:0}},
                    (item.store.name||sNameC(item.store.loc))),
                  span({style:{fontSize:'9px',color:'var(--text3)',flexShrink:0}},'· '+loc),
                  div({style:{flex:1,minWidth:0,fontSize:'9px',color:'var(--text3)',
                    overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},
                    !isOpen&&(item.worst?.detail||item.worst?.title||'')),
                  span({style:{fontSize:'9px',color:'var(--text3)',flexShrink:0}},item.total+' finding'+(item.total===1?'':'s')),
                  span({style:{fontSize:'10px',color:'var(--text3)',flexShrink:0}},isOpen?'▾':'▸')
                ),
                isOpen&&div({style:{padding:'10px 12px',background:'var(--surf)'}},
                  div({style:{display:'flex',justifyContent:'flex-end',marginBottom:8}},
                    btn({className:'btn btn-sm',style:{fontSize:'9px'},
                      onClick:()=>{onSelectStore&&onSelectStore(item.store);}},
                      'Open Full Dashboard →')
                  ),
                  ...item.crits.map(findingRow),
                  ...item.warns.map(findingRow)
                )
              );
            }),

        // Running Well — carries the tier, drops the score-based ranking (issue #115).
        div({style:{marginTop:12,border:'.5px solid var(--bdr)',borderRadius:'var(--r)',overflow:'hidden'}},
          div({onClick:()=>setGreenOpen(p=>!p),style:{display:'flex',alignItems:'center',
            justifyContent:'space-between',padding:'7px 12px',cursor:'pointer',
            background:'var(--surf2)',fontSize:'10px',fontWeight:700,color:'#10b981'}},
            span(null,'✅ Running Well ('+greenStores.length+')'),
            span({style:{fontSize:'9px',color:'var(--text3)'}},greenOpen?'collapse':'expand')
          ),
          greenOpen&&div({style:{padding:'8px 12px',display:'flex',flexWrap:'wrap',gap:6}},
            greenStores.length===0
              ?div({style:{fontSize:'9px',color:'var(--text3)'}},'No stores currently clean')
              :greenStores.map(s=>span({key:s.loc,style:{fontSize:'9px',color:'var(--text2)',
                  padding:'3px 8px',borderRadius:12,background:'rgba(16,185,129,.08)',
                  border:'.5px solid rgba(16,185,129,.2)'}},s.name||sName(s.loc)))
          )
        ),

        // Open Coaching — progress on in-flight cycles, not just ones due for review today.
        h(OpenCoachingSection, {ds, onCoachingSaved, onLogVerdict: setReviewCycle}),

        // Unexplained Rate Jumps — detectAropJumps() nudge, same collapsible shape as Open
        // Coaching just above.
        h(UnexplainedRateJumpsSection, {ds, stores, onPayEventSaved})
      ),
    // #208 — record the measured follow-up for a coaching cycle whose review came due.
    reviewCycle && h(CoachingModal, {
      mode: 'review', cycle: reviewCycle, ds,
      onClose: () => setReviewCycle(null),
      onSaved: onCoachingSaved,
    })
  );
}




const DIALED_IN_LS = 'mf_dialed_in';
const DIALED_IN_SETTING = 'dialed_in';

function DialedInPanel({stores, ds, settings, userEvents, onUpdateSettings, onClose}) {
  const [running,  setRunning]  = React.useState(false);
  const [results,  setResults]  = React.useState(()=>_normalizeDialedIn(_readBlobLocal(DIALED_IN_LS)).data);
  const [progress, setProgress] = React.useState(0);
  const [curStore, setCurStore] = React.useState('');
  // comboProgress (v4.195): intra-store progress, 0-100, driven by
  // calibrateStore's onProgress callback. Needed now that a single store's
  // grid search takes ~3s (was ~6ms pre-v4.195 grid expansion) — without
  // this, the per-store-only progress bar below would visibly freeze for
  // that whole duration on every store, looking hung rather than working.
  const [comboProgress, setComboProgress] = React.useState(0);
  const [selLoc,   setSelLoc]   = React.useState('all');
  const [storeLog, setStoreLog] = React.useState([]); // per-store calibration results

  // 2026-12-10 fix (owner report: "just tried di calibration" -- 0 succeeded / 27 failed, every
  // failure's own _diag reading precomputed<35 (21/357 rows had valid LY)). Root cause: calibrateStore
  // (backtest.js) needs ~764+ days of laborRows for its LY lookback, but laborRows is only EAGERLY
  // loaded to 400 days (App.js) -- the full 2022+ history is a separate, opt-in "wide" tier
  // (ensureLazyFillWide('laborRows')) that store-analytics.js/record-day.js trigger on their own "Load
  // full history" buttons, but this panel never did, so calibration's success was purely a function of
  // whether some OTHER panel happened to have triggered the wide load earlier in the session. Unlike
  // those two panels (where the wide load is an opt-in augmentation), Dialed-In Calibration can never
  // produce a correct result without it, so trigger it automatically on mount instead of behind a
  // button, and gate "Calibrate All" on it so a run never silently proceeds against the thin 400-day
  // default. Same isLazyFillWideLoaded/isLazyFillWideError polling convention as store-analytics.js's
  // deepHistoryState.
  const [laborHistoryState, setLaborHistoryState] = React.useState(() => (isLazyFillWideLoaded('laborRows') ? 'loaded' : 'idle'));
  React.useEffect(() => {
    if (laborHistoryState !== 'idle') return;
    if (isLazyFillWideLoaded('laborRows')) { setLaborHistoryState('loaded'); return; }
    ensureLazyFillWide('laborRows');
    setLaborHistoryState('loading');
    // Mount-only trigger -- eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  React.useEffect(() => {
    if (laborHistoryState !== 'loading') return;
    if (isLazyFillWideLoaded('laborRows')) setLaborHistoryState('loaded');
    else if (isLazyFillWideError('laborRows')) setLaborHistoryState('error');
  }, [ds, laborHistoryState]);

  // Cloud-persist Dialed-In calibration (issue #118): mf_dialed_in was localStorage-only,
  // so a run on one device (or one Vercel preview origin) never reached any other. Follows
  // the SAME savedAt-guarded pattern as model_backtest_summary/model_period_scoreboard
  // (labor-tools.js's _pushBlob/_hydrateBlob) — NOT model_assignments' unconditional
  // cloud-wins, because Calibrate All below writes incrementally every 5 stores, so an
  // in-progress run must survive a cloud hydration landing mid-run, and a fresher local run
  // must not be clobbered by a stale cloud copy either. App.js's own startup hydration
  // (_stDialedIn) keeps settings.dialedIn/dialedInEnabled correct even on a device that
  // never opens this panel; this mount-time hydrate additionally refreshes THIS PANEL'S OWN
  // display if a newer cloud copy exists (e.g. calibrated on another device meanwhile).
  React.useEffect(()=>{
    _hydrateBlob(DIALED_IN_LS, DIALED_IN_SETTING, (blob)=>{
      const {data} = _normalizeDialedIn(blob);
      setResults(data);
      if(onUpdateSettings && Object.keys(data).length>0){
        onUpdateSettings({...settings,dialedIn:{...data},dialedInEnabled:true});
      }
    });
    // Mount-only — mirrors the swing alarm's ack load and every other cloud-hydrate effect
    // in this codebase (App.js). eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);

  const runAll = async () => {
    if(!ds||!ds.loaded) return;
    // 2026-12-10 fix -- never run calibration against the thin 400-day default; a run started
    // before the wide history resolves would reproduce the exact "0 succeeded / 27 failed"
    // bug this gate exists to prevent.
    if(laborHistoryState!=='loaded') return;
    setRunning(true); setProgress(0); setStoreLog([]);
    // RBAC audit finding (2026-12-05): this used to read ds.storeIds -- the full company's
    // store list regardless of the caller's own accessible_locs -- so a Patch-tier Area
    // Supervisor or District-tier OM (both of whom have analytics.forecasting) could trigger a
    // "Calibrate All" that overwrote live DI calibration for every store, including ones
    // entirely outside their scope. Derive LOCS from the `stores` prop instead, same fix
    // DARDaypartPanel already carries for the identical 2026-11-11 View-As-Role scoping gap.
    const locs=(stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc); // exclude 'NaN'/'Total' rows
    const updated={...results};
    const log=[];
    for(let i=0;i<locs.length;i++){
      const loc=locs[i];
      setCurStore(STORE_NAMES[loc]||loc);
      setProgress(Math.round(i/locs.length*100));
      setComboProgress(0);
      let cal=null;
      const rowCount=(ds.laborRows||[]).filter(r=>r.loc===loc&&r.sales>0).length;
      try{cal=await calibrateStore(loc,ds,{...settings,_userEvents:userEvents},(done,total)=>setComboProgress(Math.round(done/total*100)));}catch(err){
        console.error('[DI] Calibration error for',loc,err);
        log.push({loc,status:'error',detail:(err.message||'unknown error')+(err.stack?' — '+err.stack.split('\n')[1]?.trim():''),rows:rowCount});
        setStoreLog([...log]);
        continue;
      }
      if(cal&&!cal._why){
        updated[loc]=cal;
        // Surface the trend diagnostic for the FIRST successful store only — enough to explain
        // why 6W/4W/2W/1W render "—" without turning the log into a wall of text.
        log.push({loc,status:'ok',mape:cal.mape,rows:rowCount,
                  trendDiag:(cal.mape6w==null&&!log.some(l=>l.trendDiag))?cal._trendDiag:null});
      } else {
        const _reason=cal&&cal._why?cal._why:'returned bare null';
        // A store that has not been open a full year cannot be DI-calibrated at all — the
        // model resolves LY ~364 days back and there is nothing there. That is a STATUS, not
        // a failure, so it is tracked separately and rendered as information below.
        log.push({loc,status:cal&&cal._notYetEligible?'ineligible':'null',detail:_reason,rows:rowCount,
                  eligibleFrom:cal&&cal._eligibleFrom,openedOn:cal&&cal._openedOn,diag:cal&&cal._diag});
      }
      setStoreLog([...log]);
      await new Promise(r=>setTimeout(r,0));
      // Save every 5 stores — protects against any mid-loop crash. Cloud-persisted the
      // same way (fire-and-forget; local remains the instant read/write path) so a crash
      // partway through Calibrate All still leaves the partial progress reachable from
      // another device, not just this one.
      if(i>0&&i%5===0){ _pushBlob(DIALED_IN_LS,DIALED_IN_SETTING,{data:{...updated}}); }
    }
    setResults(updated);
    _pushBlob(DIALED_IN_LS,DIALED_IN_SETTING,{data:updated});
    // Push calibrations into settings.dialedIn — pass plain object, not function updater
    // (saveSettings does JSON.stringify which corrupts localStorage if given a function)
    if(onUpdateSettings){
      const merged = {...settings, dialedIn:{...(settings.dialedIn||{}),...updated}};
      onUpdateSettings(merged);
    }
    setRunning(false); setCurStore(''); setProgress(100);
  };

  const runOne = async (loc) => {
    if(!ds||!ds.loaded) return;
    if(laborHistoryState!=='loaded') return; // same wide-history gate as runAll
    setRunning(true); setCurStore(STORE_NAMES[loc]||loc); setProgress(0); setComboProgress(0);
    let cal=null;
    try{cal=await calibrateStore(loc,ds,{...settings,_userEvents:userEvents},(done,total)=>setComboProgress(Math.round(done/total*100)));}catch(err){console.warn('Calibration error for',loc,err);}
    const updated={...results};
    if(cal){
      updated[loc]=cal;
      setResults(updated);
      _pushBlob(DIALED_IN_LS,DIALED_IN_SETTING,{data:updated});
      if(onUpdateSettings) onUpdateSettings({...settings,dialedIn:{...(settings.dialedIn||{}),[loc]:cal}});
    }
    setRunning(false); setCurStore(''); setProgress(100);
  };

  const clearAll = () => {
    setResults({});
    // Reset must clear the CLOUD copy too, with a fresh savedAt — otherwise a stale cloud
    // copy (or another device's stale local copy) wins the next hydration and silently
    // resurrects the "cleared" calibration. This is the failure mode issue #118 explicitly
    // flagged as most likely to be missed: reset APPEARS to work, then the old params come
    // back on next load. _pushBlob stamps savedAt fresh on every write, local and cloud
    // alike, so nothing older can ever win a comparison against this reset.
    _pushBlob(DIALED_IN_LS,DIALED_IN_SETTING,{data:{}});
    if(onUpdateSettings) onUpdateSettings({...settings,dialedIn:{},dialedInEnabled:false});
  };

  const applyAll = () => {
    if(onUpdateSettings) onUpdateSettings({...settings,dialedIn:{...(settings.dialedIn||{}),...results},dialedInEnabled:true});
  };

  const dispLocs = selLoc==='all' ? Object.keys(results) : [selLoc].filter(l=>results[l]);
  const calibCount = Object.keys(results).length;
  const allMapeVals = Object.values(results).map(r=>r.mape||0);
  const avgMape = calibCount>0 ? (allMapeVals.reduce((a,v)=>a+v,0)/calibCount).toFixed(2) : '—';
  // medianMape (v4.195): the mean above is easily dominated by a small number
  // of stores with pre-documented historical-data anomalies (e.g. a store
  // with known bad early-data periods showing 175%+ or 350%+ full-history
  // MAPE while its recent-window MAPE is healthy single digits — see the
  // per-store Recalibrate/Review flags below for which ones). Median is
  // naturally robust to that without needing a hardcoded exclude-list tied
  // to today's specific anomalies, which would silently stop helping the
  // moment a different, not-yet-flagged store has a bad data period.
  // Showing both rather than picking one avoids silently hiding either signal.
  const medianMape = (()=>{
    if(!allMapeVals.length) return '—';
    const sorted=[...allMapeVals].sort((a,b)=>a-b);
    const mid=Math.floor(sorted.length/2);
    const med=sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
    return med.toFixed(2);
  })();
  const mapeColor = m => m<4?'#10b981':m<6?'#f59e0b':m<9?'#fb923c':'#ef4444';

  return h(React.Fragment,null,
    // Stats bar
    div({style:{display:'flex',gap:8,padding:'10px 18px',borderBottom:'.5px solid var(--bdr)',flexWrap:'wrap'}},
      [{l:'Calibrated Stores',v:calibCount+'/'+stores.length,c:'var(--amber)'},
       {l:'MAPE (Full) — Mean / Median',
         v:avgMape+'% / '+medianMape+'%',
         c:avgMape!=='—'?mapeColor(+avgMape):'var(--text3)',
         title:(avgMape!=='—'&&medianMape!=='—'&&Math.abs(+avgMape-+medianMape)>5)
           ?'Mean and median diverge significantly — likely 1-2 stores with known historical data anomalies (bad early periods, recent data fine) are pulling the mean up. Check the Rec. column below for ⚠ Recalibrate / ❌ Review flags. Median is more representative of typical store performance.'
           :'Average forecast error across all calibrated stores, full eval window.'},
       {l:'Avg 6W MAPE',...(()=>{const vals=(stores||[]).filter(s=>/^\d+$/.test(s.loc)&&settings.dialedIn&&settings.dialedIn[s.loc]&&settings.dialedIn[s.loc].mape6w!=null);const avg=vals.length?vals.reduce((a,s)=>a+settings.dialedIn[s.loc].mape6w,0)/vals.length:null;return{v:avg!=null?avg.toFixed(2)+'%':'—',c:avg!=null?mapeColor(avg):'var(--text3)'};})()},
       {l:'Avg 4W MAPE',...(()=>{const vals=(stores||[]).filter(s=>/^\d+$/.test(s.loc)&&settings.dialedIn&&settings.dialedIn[s.loc]&&settings.dialedIn[s.loc].mape4w!=null);const avg=vals.length?vals.reduce((a,s)=>a+settings.dialedIn[s.loc].mape4w,0)/vals.length:null;return{v:avg!=null?avg.toFixed(2)+'%':'—',c:avg!=null?mapeColor(avg):'var(--text3)'};})()},
       {l:'Avg 2W MAPE',...(()=>{const vals=(stores||[]).filter(s=>/^\d+$/.test(s.loc)&&settings.dialedIn&&settings.dialedIn[s.loc]&&settings.dialedIn[s.loc].mape2w!=null);const avg=vals.length?vals.reduce((a,s)=>a+settings.dialedIn[s.loc].mape2w,0)/vals.length:null;return{v:avg!=null?avg.toFixed(2)+'%':'—',c:avg!=null?mapeColor(avg):'var(--text3)'};})()},
       {l:'Status',v:running?('⏳ '+curStore+'…'):'Ready',c:running?'#60a5fa':'#10b981'},
      ].map((k,i)=>div({key:i,title:k.title,style:{flex:1,minWidth:100,background:'var(--surf2)',borderRadius:'var(--r)',
        padding:'6px 12px',textAlign:'center',cursor:k.title?'help':'default'}},
        div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:2}},k.l),
        div({style:{fontFamily:'var(--mono)',fontSize:'13px',fontWeight:700,color:k.c}},k.v)
      ))
    ),

    // Progress
    running&&div({style:{padding:'8px 18px'}},
      div({style:{height:4,background:'var(--surf2)',borderRadius:2,overflow:'hidden'}},
        div({style:{width:progress+'%',height:'100%',background:'var(--amber)',transition:'width .3s',borderRadius:2}})
      ),
      div({style:{fontSize:'9px',color:'var(--text3)',marginTop:4,textAlign:'center'}},
        progress+'% — calibrating '+curStore),
      // Intra-store grid-search progress (v4.195) — a single store's search
      // now takes ~3s (446K combos, was ~6ms at 540), so without this the
      // bar above would visibly freeze at one percentage for that whole
      // stretch on every store, looking hung rather than working.
      div({style:{height:2,background:'var(--surf2)',borderRadius:1,overflow:'hidden',marginTop:5}},
        div({style:{width:comboProgress+'%',height:'100%',background:'#818cf8',transition:'width .15s',borderRadius:1}})
      ),
      div({style:{fontSize:'7.5px',color:'var(--text3)',marginTop:2,textAlign:'center'}},
        'grid search: '+comboProgress+'%')
    ),

    // Controls
    div({style:{display:'flex',gap:6,padding:'10px 18px',borderBottom:'.5px solid var(--bdr)',flexWrap:'wrap'}},
      btn({className:'btn btn-a',
        onClick:laborHistoryState==='error'?(()=>{setLaborHistoryState('loading');ensureLazyFillWide('laborRows');}):runAll,
        disabled:running||!ds?.loaded||laborHistoryState==='loading',
        title:laborHistoryState==='loading'?'Loading full labor history (back to 2022) — calibration needs it for an accurate year-over-year comparison.':
          laborHistoryState==='error'?'Full labor history failed to load — click to retry.':undefined,
        style:{fontWeight:700}},
        running?'⏳ Calibrating…':laborHistoryState==='loading'?'⏳ Loading full history…':laborHistoryState==='error'?'⚠ History load failed — retry':'▶ Calibrate All '+stores.length+' Stores'),
      calibCount>0&&div({style:{display:'flex',alignItems:'center',gap:8}},
        btn({className:'btn btn-sm',onClick:applyAll,disabled:running},'✓ Apply & Enable'),
        div({style:{display:'flex',alignItems:'center',gap:4,fontSize:'10px',color:settings.dialedInEnabled?'#10b981':'var(--text3)'}},
          h('input',{type:'checkbox',checked:!!settings.dialedInEnabled,
            onChange:e=>onUpdateSettings&&onUpdateSettings({...settings,dialedInEnabled:e.target.checked}),
            id:'dial-en'}),
          h('label',{htmlFor:'dial-en',style:{cursor:'pointer'}},
            settings.dialedInEnabled?'✓ Active — Using calibrated params':'Disabled — Using default params')
        )
      ),
      calibCount>0&&btn({className:'btn btn-sm',style:{color:'#ef4444',borderColor:'rgba(239,68,68,.3)'},onClick:clearAll,disabled:running},'🗑 Clear All'),
      div({style:{marginLeft:'auto',display:'flex',alignItems:'center',gap:6}},
        h('select',{value:selLoc,onChange:e=>setSelLoc(e.target.value),
          style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'10px',padding:'3px 8px'}},
          h('option',{value:'all'},'All Calibrated Stores'),
          stores.map(s=>h('option',{key:s.loc,value:s.loc},s.name+(results[s.loc]?' ✓':'')))
        )
      )
    ),

    // Results table
    div({style:{flex:1,overflowY:'auto',padding:'0 18px'}},
      // ── Per-store calibration log (shows after each run) ──
      storeLog.length>0&&div({style:{marginBottom:12,border:'.5px solid var(--bdr)',
        borderRadius:'var(--r)',overflow:'hidden',fontSize:'9px'}},
        div({style:{display:'flex',justifyContent:'space-between',padding:'4px 10px',
          background:'var(--surf3)',fontWeight:700,fontSize:'9px',color:'var(--text2)'}},
          span(null,'Last Calibration Run — '+storeLog.length+' stores processed'),
          span(null,
            span({style:{color:'#10b981'}},storeLog.filter(s=>s.status==='ok').length+' succeeded'),
            storeLog.filter(s=>s.status==='ineligible').length
              ? span({style:{color:'var(--text3)'}},' · '+storeLog.filter(s=>s.status==='ineligible').length+' not yet eligible')
              : null,
            storeLog.filter(s=>s.status==='null'||s.status==='error').length
              ? span({style:{color:'var(--crit)'}},' · '+storeLog.filter(s=>s.status==='null'||s.status==='error').length+' failed')
              : null)
        ),
        (storeLog.find(s=>s.trendDiag)||{}).trendDiag
          ? div({style:{padding:'3px 10px',borderTop:'.5px solid var(--bdr)',fontFamily:'var(--mono)',
              fontSize:'8px',color:'var(--text3)'}},
              'trend "—" diagnostic ('+(storeLog.find(s=>s.trendDiag).loc)+'): '
              +JSON.stringify(storeLog.find(s=>s.trendDiag).trendDiag))
          : null,
        storeLog.filter(s=>s.status!=='ok').map((s,i)=>{
          // Not-yet-eligible is neutral: nothing is broken and there is nothing to fix until
          // the store has a year of history. Showing it in red alongside real failures made a
          // five-month-old store look like a bug (Notes 61 — Ponce de Leon).
          const _inel=s.status==='ineligible';
          return div({key:i,style:{display:'flex',gap:8,padding:'3px 10px',
            borderTop:'.5px solid var(--bdr)',background:_inel?'transparent':'rgba(239,68,68,.04)'}},
            span({style:{color:_inel?'var(--text3)':'var(--crit)',fontWeight:700,minWidth:14}},_inel?'ⓘ':'✗'),
            span({style:{fontWeight:600,minWidth:120,color:_inel?'var(--text2)':undefined}},sName(s.loc)),
            span({style:{color:'var(--text3)'}},'Rows: '+s.rows),
            span({style:{color:_inel?'var(--text3)':'var(--crit)',flex:1}},'→ '+s.detail),
            s.diag?span({style:{fontFamily:'var(--mono)',fontSize:'8px',color:'var(--text3)',flexBasis:'100%'}},
              'idx '+s.diag.locIdxKeys+' keys '+s.diag.idxSpan
              +' · eval '+s.diag.evalSpan
              +' · rowDateTypes '+JSON.stringify(s.diag.laborRowDateTypes)
              +' · uevTaggedDays '+s.diag.uevTaggedDays
              +(s.diag.lySamples||[]).map(x=>'  ||  LY for '+x.row+': '+x.chain.join(' | ')).join('')):null
          );
        })
      ),
      calibCount===0&&!running&&div({style:{textAlign:'center',padding:32,color:'var(--text3)',fontSize:'11px'}},
        'No calibrations yet. Hit "Calibrate All" to run.\nEach store needs ~60+ days of history to calibrate.\nTakes about 10-15 seconds for the full district.'),
      calibCount>0&&div({style:{overflowX:'auto',paddingTop:10}},
        tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
          h('thead',null,tr(null,
            ...['Store',div({style:{display:'inline-flex',alignItems:'center',gap:3}},'MAPE',h(InfoIcon,{articleKey:'mape'})),'Trend →','6W','4W','2W','1W','T2W wt','T4W wt','T6W wt','Ops Mult','Samples','Run Date','Rec.','USE DI',''].map((l,j)=>
              th({key:j,style:{padding:'5px 8px',background:'var(--surf3)',fontSize:'8px',textTransform:'uppercase',
                letterSpacing:'.3px',color:'var(--text2)',textAlign:j>0?'right':'left',borderBottom:'.5px solid var(--bdr)'}},l)
            )
          )),
          h('tbody',null, dispLocs.map((loc,i)=>{
            const r=results[loc];
            if(!r) return null;
            // Compare to default MAPE (not stored — show improvement direction)
            const mc=mapeColor(r.mape);
            return tr({key:loc,style:{borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
              td({style:{padding:'5px 8px',fontWeight:600,maxWidth:180,overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}},STORE_NAMES[loc]||loc),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,
                  color: (r.recentOnlyFlag&&r.mape>25&&r.mape6w!=null) ? mapeColor(r.mape6w) : mc}},
                // recentOnly stores with inflated full-period MAPE: show 6W as primary
                (r.recentOnlyFlag&&r.mape>25&&r.mape6w!=null)
                  ? span(null,
                      r.mape6w.toFixed(2)+'% ',
                      h('span',{style:{fontSize:'8px',color:'var(--text3)',fontWeight:400}},'(6W — use this)'),
                      h('span',{title:'Historical data anomaly: all-time MAPE '+r.mape.toFixed(2)+'% is contaminated by bad early data ('+
                        (loc==='33222'?'Jan 2026 OK snow storm closure / travel stop opening anomaly':
                         loc==='37566'?'Jun 2025 opening anomaly at Love\'s Travel Stop':
                         'opening/anomaly period')+
                        '). Use 6W/4W/2W MAPE for scheduling decisions. Re-run calibration with events tagged to correct full-period MAPE.',
                        style:{marginLeft:4,fontSize:'9px',cursor:'help',color:'#f59e0b'}},'⚠ anomaly')
                    )
                  : span(null,
                      r.mape.toFixed(2)+'%',
                      r.recentOnlyFlag && (r.windowApplied
                        ? h('span',{title:'Recency window applied — data before '+r.windowStart+' excluded from calibration.',
                            style:{marginLeft:5,fontSize:'9px',cursor:'help',color:'#818cf8'}},'📅')
                        : h('span',{title:'Historical anomaly flag set but no clean boundary found — full MAPE may be inflated. Check 6W/4W/2W columns.',
                            style:{marginLeft:5,fontSize:'9px',cursor:'help',color:'#f59e0b'}},'⚠'))
                    )
              ),
              // Trend sparkline: 6W→4W→2W→1W direction
              td({style:{padding:'5px 8px',textAlign:'center',fontSize:'11px'},
                title:r.mape6w!=null&&r.mape1w!=null?('6W:'+r.mape6w.toFixed(2)+'% → 1W:'+r.mape1w.toFixed(2)+'%'):'Run calibration to see trend'},
                r.mape6w!=null&&r.mape1w!=null?(
                  r.mape1w<r.mape6w-2?span({style:{color:'#10b981'}},'▼ Better'):
                  r.mape1w>r.mape6w+2?span({style:{color:'var(--crit)'}},'▲ Worse'):
                  span({style:{color:'#f59e0b'}},'→ Stable')
                ):'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontSize:'9px',color:r.mape6w!=null?mapeColor(r.mape6w):'var(--text3)',fontFamily:'var(--mono)'}},r.mape6w!=null?r.mape6w.toFixed(2)+'%':'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontSize:'9px',color:r.mape4w!=null?mapeColor(r.mape4w):'var(--text3)',fontFamily:'var(--mono)'}},r.mape4w!=null?r.mape4w.toFixed(2)+'%':'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontSize:'9px',color:r.mape2w!=null?mapeColor(r.mape2w):'var(--text3)',fontFamily:'var(--mono)',fontWeight:r.mape2w!=null?700:400}},
                // Drift indicator: if 2W MAPE is 5+ points worse than 6W
                r.mape2w!=null?span(null,r.mape2w.toFixed(2)+'%',
                  r.mape6w!=null&&r.mape2w>r.mape6w+5?span({style:{marginLeft:4,color:'var(--crit)'},title:'Model drifting — consider recalibrating'},'⚠')
                  :r.mape6w!=null&&r.mape2w<r.mape6w-3?span({style:{marginLeft:4,color:'#10b981'},title:'Model improving'},'▲'):null
                ):'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontSize:'9px',color:r.mape1w!=null?mapeColor(r.mape1w):'var(--text3)',fontFamily:'var(--mono)',fontWeight:r.mape1w!=null?700:400},
                title:'Last 7 days — most comparable to a Date Range Report for Last Week'},
                r.mape1w!=null?r.mape1w.toFixed(2)+'%':'—'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)'}},(r.t2*100).toFixed(2)+'%'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)'}},((r.t4||0)*100).toFixed(2)+'%'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)'}},(r.t6*100).toFixed(2)+'%'),
              td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)'}},(r.opsMult||1).toFixed(2)+'x'),
              td({style:{padding:'5px 8px',textAlign:'right',color:'var(--text3)'}},r.samples),
              td({style:{padding:'5px 8px',textAlign:'right',fontSize:'9px',color:'var(--text3)'}},r.runDate||'—'),
              // ── Recommendation cell ──────────────────────────────
              td({style:{padding:'5px 8px',textAlign:'center'}},
                (()=>{
                  const rec=getDIRecommendation(r);
                  if(!rec) return span({style:{color:'var(--text3)',fontSize:'9px'}},'—');
                  return span({title:rec.detail,
                    style:{display:'inline-block',fontSize:'8.5px',fontWeight:700,
                      padding:'2px 8px',borderRadius:3,whiteSpace:'nowrap',cursor:'default',
                      color:rec.color,background:rec.bg,border:'.5px solid '+rec.border}},
                    rec.label);
                })()
              ),
              // ── Per-store DI Enable/Skip toggle ──
              td({style:{padding:'5px 8px',textAlign:'center'}},
                (()=>{
                  const skipped=(settings.dialedInSkipped||[]).includes(loc);
                  return btn({
                    className:'btn btn-sm',
                    title:skipped?'Click to USE Dialed-In for this store':'Click to SKIP Dialed-In for this store (use default model)',
                    style:{fontSize:'9px',padding:'2px 8px',
                      background:skipped?'rgba(239,68,68,.1)':'rgba(16,185,129,.1)',
                      color:skipped?'#ef4444':'#10b981',
                      border:'.5px solid '+(skipped?'rgba(239,68,68,.3)':'rgba(16,185,129,.3)')},
                    onClick:()=>{
                      if(!onUpdateSettings)return;
                      const cur=(settings.dialedInSkipped||[]);
                      const next=skipped?cur.filter(x=>x!==loc):[...cur,loc];
                      onUpdateSettings({...settings,dialedInSkipped:next});
                    }
                  }, skipped?'⊘ Skip':'✓ Use');
                })()
              ),
              td({style:{padding:'5px 8px',textAlign:'right'}},
                div({style:{display:'flex',gap:3,alignItems:'center',justifyContent:'flex-end'}},
                  (()=>{
                    const curFp=JSON.stringify({lyOutlierThreshold:settings.lyOutlierThreshold,opsNorm:settings.opsNorm});
                    return (r.settingsFp&&r.settingsFp!==curFp)?
                      span({style:{fontSize:'9px',color:'#f59e0b'},title:'Settings changed — recalibrate recommended'},'🔄'):null;
                  })(),
                  btn({className:'btn btn-sm',disabled:running||laborHistoryState!=='loaded',
                    title:laborHistoryState!=='loaded'?'Waiting on full labor history to load (back to 2022)…':undefined,
                    onClick:()=>runOne(loc)},'↻')
                ))
            );
          }))
        )
      )
    )
  );
}

// label for the UI
const lyWs_label = '~21,500';

const FILE_TYPE_LABELS={labor:'Labor Analysis',ops:'Service/Ops',ctrl:'Controls',weather:'Weather',peaks:'3 Peaks',register:'Register Audit',targets:'Targets',trends:'Trends',records:'Records',inventory:'Inventory Summary & Usage'};

// APP ROOT (SECTION 19)

// DATE-RANGE COMPREHENSIVE REPORT
function DateRangeReport({stores, closedStores, ds, settings, userEvents, onClose, onOpenStore}) {
  const today = new Date();
  const fmt = d => d.toISOString().slice(0,10);
  const [startDate, setStartDate] = React.useState(fmt(addD(today,-13)));
  const [endDate,   setEndDate]   = React.useState(fmt(today));
  const [selLocs,   setSelLocs]   = React.useState(['all']);
  const customGroups = useCustomLocationGroups();
  const [running,   setRunning]   = React.useState(false);
  const [report,    setReport]    = React.useState(null);
  // Drill-down (Reports-redesign drill-through pass, 2026-12-06): same expand-in-place "Days"
  // pattern conversion-efficiency.js's Items button established -- this report's own `rows`
  // (per-store daily sales/gc/tpph/laborPct/avgCheck, already computed in buildReport below) ARE
  // the daily detail, so no second fetch/engine call is needed; each result row just carries its
  // own `dailyRows` alongside the range aggregate it was built from.
  const [drillLoc, setDrillLoc] = React.useState(null);

  // LocationSelector boundary (ticket: location-picker consistency, 2026-12-13) — this
  // component's own selection state (`selLocs`: an array of loc strings, or the sentinel
  // ['all']) is read directly by buildReport/exportCSV below and stays exactly as-is; only the
  // UI control changed, from a hand-rolled "All Stores" button + one flat `stores.map(...)` row
  // of ~27 individual store buttons (no state/patch grouping, duplicating LocationSelector's own
  // job — CLAUDE.md Dev Rules' "check whether a helper exists before writing one") to the real
  // shared `LocationSelector` in `multi:true` mode. Same translate-at-the-boundary pattern
  // panel-contract.md §3 documents (above-store-onepager.js's scopeToSelectorValue/
  // selectorValueToScope is the working reference), not a rewrite of this panel's own state shape.
  const selLocsValue = selLocs.includes('all') ? { level: 'all', id: null } : { level: 'multi', ids: selLocs };
  const setSelLocsFromSelector = v => {
    if (v.level === 'all') { setSelLocs(['all']); return; }
    // An empty multi-selection falls back to 'all' — the old toggleLoc never had a true
    // "nothing selected" state either (clearing the last individually-picked store already fell
    // back to ['all']); LocationSelector's own 'None'/'Clear' pill can produce ids:[], so this
    // preserves that same behavior rather than introducing a new "zero stores" report state.
    setSelLocs(v.ids && v.ids.length ? v.ids : ['all']);
  };

  const buildReport = async () => {
    setRunning(true);
    // ✅ FIXED (owner-reported live, mass-review notes 70, 2026-10-13) — "Days" read 2 for a
    // single picked date. Root cause: `new Date(startDate+'T00:00:00')`/`new
    // Date(endDate+'T23:59:59')` parse in the BROWSER's LOCAL time (no 'Z' suffix), but
    // metric-source.js's `_dk()` re-derives each boundary's date-KEY via `.toISOString()`,
    // which is always UTC. In any negative-UTC-offset zone (every US timezone, i.e. every
    // Meridian user) local 23:59:59 on day D is UTC early-morning on day D+1, so `_dk(e)`
    // came out as the NEXT calendar day — widening a single-day pick to a 2-day-wide range
    // for metricSeries's rs<=dk<=re comparison. Plain date-only strings sidestep this
    // entirely: `new Date('2025-11-27')` (no time component) parses as UTC midnight per spec,
    // which is exactly what `_dk()` derives too, so rs===re for a single picked day on either
    // side of the comparison. Same {s,e}-as-plain-strings convention DateRangeControl
    // (components/PanelControls.js) already uses everywhere else in this app.
    const range = {s:startDate, e:endDate};
    const targetLocs = selLocs.includes('all') ? (ds.storeIds||[]) : selLocs;
    const results = [];
    for(const loc of targetLocs){
      // Auto-first (data-integrity sweep signature #2) — was ds.laborRows only, manual-only,
      // so any day covered only by the auto DAR/emailed streams dropped out of this report.
      const salesSeries = metricSeries(ds, loc, range, 'sales');
      const dateKeys = Object.keys(salesSeries).sort();
      if(!dateKeys.length) continue;
      const gcSeries = metricSeries(ds, loc, range, 'gc');
      const oepeSeries = metricSeries(ds, loc, range, 'oepe');
      const tpphSeries = metricSeries(ds, loc, range, 'tpph');
      const laborSeries = metricSeries(ds, loc, range, 'laborPct');
      const checkSeries = metricSeries(ds, loc, range, 'avgCheck');
      const rows = dateKeys.map(dk=>({
        date: new Date(dk+'T12:00:00'),
        sales: salesSeries[dk],
        gc: gcSeries[dk]||0,
        tpph: tpphSeries[dk]||0,
        laborPct: laborSeries[dk]||0,
        avgCheck: checkSeries[dk]||0,
      }));
      // `stores` is the ACTIVE roster (the picker lists it); a CLOSED store that traded in this window is looked up
      // in `closedStores` so its days still count (Duet card 5 review: a window reaching before the close must not
      // drop that store's real sales). A closed store with no rows in the window already `continue`d above.
      const store = stores.find(st=>st.loc===loc) || (closedStores||[]).find(st=>st.loc===loc);
      if(!store) continue;
      const {p,t} = store;
      const actualSales  = rows.reduce((a,r)=>a+r.sales,0);
      const fcRows = rows.map(r=>forecastDay(loc,r.date,ds,{...settings,_userEvents:userEvents}));
      const fcSales = fcRows.reduce((a,r)=>a+(r.forecast||0),0);
      const lySales = fcRows.reduce((a,r)=>a+(r.lyAdj||0),0);
      const mape = rows.length>=3 ? rows.reduce((a,r,i)=>{
        const fc=fcRows[i].forecast; return a+(fc>0?Math.abs(r.sales-fc)/r.sales*100:0);
      },0)/rows.length : null;
      const passRate = rows.length>=3 ? rows.filter((r,i)=>{
        const fc=fcRows[i].forecast;
        return fc>0&&Math.abs(r.sales-fc)/r.sales<=(settings.tolerance||5)/100;
      }).length/rows.length*100 : null;
      // OEPE stays a plain mean: the source carries only oepe/park/kvst/kvsu/r2p — no car or
      // GC count — so there is no weighting basis in this source. Weighting by anything
      // else would be a guess. See memory/weighted-rollup-audit.md.
      const oepeVals = Object.values(oepeSeries);
      const avgOepe = oepeVals.length?oepeVals.reduce((a,b)=>a+b,0)/oepeVals.length:p.oepe||0;
      // Transactions per person-hour aggregates as Σgc/Σhours; hours come from each row's
      // own ratio so the rollup matches the basis the source system divided by.
      const avgTpph = ratioOfSumsDerived(rows, r=>r.gc, r=>r.tpph) || p.tpph||0;
      // Only count days with actual labor data (exclude zero-labor days)
      const _laborRows = rows.filter(r=>r.laborPct>0.01); // >1% to exclude missing data
      // Sales-weighted, not a mean of daily percentages: labor% is labor$/sales, so the
      // store figure must be Σ(labor$)/Σ(sales). A mean let a light Tuesday count as much
      // as a heavy Saturday.
      const avgLabor = weightedMean(_laborRows, r=>r.laborPct, r=>r.sales) || p.laborPct||0;
      // Average check is Σsales/Σguests, not the mean of each day's check.
      const avgCheck = ratioOfSums(rows, r=>r.sales, r=>r.gc, r=>r.avgCheck) || p.avgCheck||0;
      results.push({loc,name:STORE_NAMES[loc]||loc,days:rows.length,
        actualSales,fcSales,lySales,
        vsLY:lySales>0?(actualSales-lySales)/lySales:null,
        vsFc:fcSales>0?(actualSales-fcSales)/fcSales:null,
        mape,passRate,avgOepe,avgTpph,avgLabor,avgCheck,
        opsScore:store.opsScore,ctrlScore:store.ctrlScore,
        // Drill-down detail -- the exact daily rows this row's totals/averages were built from,
        // not a re-derived summary.
        dailyRows:rows.map((r,i)=>({date:fmt(r.date),sales:r.sales,gc:r.gc,tpph:r.tpph,
          laborPct:r.laborPct,avgCheck:r.avgCheck,forecast:fcRows[i]?.forecast||null}))});
      await new Promise(r=>setTimeout(r,0));
    }
    results.sort((a,b)=>b.actualSales-a.actualSales);
    setReport({results,startDate,endDate,generatedAt:new Date().toISOString()});
    setDrillLoc(null);
    setRunning(false);
  };

  const exportCSV = () => {
    if(!report) return;
    const hdr = ['Store','Days','Actual Sales','vs LY%','vs Forecast%','MAPE%','Pass Rate%','Avg Check','OEPE','TPPH','Labor%','Ops Score','Ctrl Score'];
    const rows = report.results.map(r=>[
      r.name,r.days,r.actualSales.toFixed(0),
      r.vsLY!=null?(r.vsLY*100).toFixed(2):'—',
      r.vsFc!=null?(r.vsFc*100).toFixed(2):'—',
      r.mape!=null?r.mape.toFixed(2):'—',
      r.passRate!=null?r.passRate.toFixed(2):'—',
      r.avgCheck>0?r.avgCheck.toFixed(2):'—',
      r.avgOepe>0?r.avgOepe.toFixed(0):'—',
      r.avgTpph>0?r.avgTpph.toFixed(2):'—',
      r.avgLabor>0?(r.avgLabor*100).toFixed(2):'—',
      r.opsScore||'—',r.ctrlScore||'—'
    ]);
    const csv=[hdr,...rows].map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\n');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
    // Named: DateRangeReport_StartDate_EndDate_LocationScope.csv
    // Dispatch #72 A4 -- selectedLocs/allLocs were never declared in this component (this
    // component's own selection state is `selLocs`, whose "every store" sentinel is the
    // literal 'all', not a same-length array -- see buildReport's `selLocs.includes('all')`
    // just above). An unconditional ReferenceError, evaluated AFTER the blob URL was already
    // created and the <a> built but BEFORE a.click() -- so the download silently never fired,
    // on every CSV export.
    const _scope=selLocs.includes('all')?'AllStores':selLocs.length===1?sNameC(selLocs[0]):'Multi('+selLocs.length+')';
    a.download='DateRangeReport_'+startDate+'_to_'+endDate+'_'+_scope.replace(/[^A-Za-z0-9]/g,'_')+'.csv';a.click();
  };

  const th2 = (l,align='right') => th({style:{padding:'5px 8px',background:'var(--surf3)',
    fontSize:'8px',textTransform:'uppercase',letterSpacing:'.3px',color:'var(--text2)',
    textAlign:align,borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'}},l);
  const td2 = (v,c='var(--text)',align='right') => td({style:{padding:'5px 8px',
    fontFamily:'var(--mono)',fontSize:'10px',color:c,textAlign:align}},v);

  return h(React.Fragment,null,
    // Controls
    div({style:{padding:'12px 18px',borderBottom:'.5px solid var(--bdr)',display:'flex',gap:12,flexWrap:'wrap',alignItems:'flex-end'}},
      div(null,
        div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:4,fontWeight:600}},'START'),
        h('input',{type:'date',value:startDate,onChange:e=>setStartDate(e.target.value),
          style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'11px',padding:'4px 8px'}})
      ),
      div(null,
        div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:4,fontWeight:600}},'END'),
        h('input',{type:'date',value:endDate,onChange:e=>setEndDate(e.target.value),
          style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
            color:'var(--text)',fontSize:'11px',padding:'4px 8px'}})
      ),
      div({style:{flex:1, minWidth:260}},
        div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:4,fontWeight:600}},'LOCATIONS'),
        h(LocationSelector, {
          stores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups,
          mode: 'full', variant: 'checklist', multi: true,
          value: selLocsValue, onChange: setSelLocsFromSelector,
        })
      ),
      div({style:{display:'flex',gap:6}},
        report&&btn({className:'btn btn-sm',onClick:exportCSV},'⬇ CSV'),
        btn({className:'btn btn-a',onClick:buildReport,disabled:running||!ds?.loaded,
          style:{fontWeight:700,padding:'6px 18px'}},
          running?'⏳ Building…':'▶ Generate Report')
      )
    ),

    // Results
    div({style:{flex:1,overflowY:'auto',padding:'0 18px'}},
      !report&&!running&&div({style:{textAlign:'center',padding:40,color:'var(--text3)',fontSize:'11px'}},
        'Select a date range and locations, then click Generate Report.'),
      report&&div({style:{paddingTop:10}},
        div({style:{fontSize:'10px',color:'var(--text3)',marginBottom:8}},
          'Report: '+report.startDate+' → '+report.endDate+' · '
          +report.results.length+' location'+(report.results.length!==1?'s':'')+' · '
          +'Generated '+new Date(report.generatedAt).toLocaleTimeString()),
        div({style:{overflowX:'auto'}},
          h('table',{style:{width:'max-content',minWidth:'100%',borderCollapse:'collapse',fontSize:'10px'}},
            h('thead',null,
              tr(null,
                th2('Store','left'),th2('Days'),th2('Sales'),th2('vs LY'),th2('vs Fcst'),
                th2('MAPE'),th2('Pass%'),th2('Avg Chk'),th2('OEPE'),th2('TPPH'),
                th2('Labor%'),th2('Ops'),th2('Ctrl'),th2('','left')
              )
            ),
            h('tbody',null, report.results.map((r,i)=>tr({key:i,style:{
              borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
              td2(r.name,'var(--text)','left'),
              td2(r.days,'var(--text3)'),
              td2(f$(r.actualSales),'var(--text)'),
              td2(r.vsLY!=null?((r.vsLY>=0?'+':'')+( r.vsLY*100).toFixed(2)+'%'):'—',
                r.vsLY!=null?(r.vsLY>=0?'#10b981':'var(--crit)'):'var(--text3)'),
              td2(r.vsFc!=null?((r.vsFc>=0?'+':'')+(r.vsFc*100).toFixed(2)+'%'):'—',
                r.vsFc!=null?(r.vsFc>=0?'#10b981':'var(--crit)'):'var(--text3)'),
              td2(r.mape!=null?r.mape.toFixed(2)+'%':'—',
                r.mape!=null?(r.mape<5?'#10b981':r.mape<10?'var(--warn)':'var(--crit)'):'var(--text3)'),
              td2(r.passRate!=null?r.passRate.toFixed(2)+'%':'—',
                r.passRate!=null?(r.passRate>=80?'#10b981':r.passRate>=60?'var(--warn)':'var(--crit)'):'var(--text3)'),
              td2(r.avgCheck>0?'$'+r.avgCheck.toFixed(2):'—'),
              td2(r.avgOepe>0?Math.round(r.avgOepe)+'s':'—',
                r.avgOepe>0?'var(--text)':'var(--text3)'),
              td2(r.avgTpph>0?r.avgTpph.toFixed(2):'—'),
              td2(r.avgLabor>0?(r.avgLabor*100).toFixed(2)+'%':'—',
                r.avgLabor>0?'var(--text)':'var(--text3)'),
              td2(r.opsScore!=null?r.opsScore+'/100':'—',
                r.opsScore!=null?(r.opsScore>=80?'#10b981':r.opsScore>=65?'var(--warn)':'var(--crit)'):'var(--text3)'),
              td2(r.ctrlScore!=null?r.ctrlScore+'/100':'—',
                r.ctrlScore!=null?(r.ctrlScore>=80?'#10b981':r.ctrlScore>=65?'var(--warn)':'var(--crit)'):'var(--text3)'),
              td({style:{padding:'5px 8px',whiteSpace:'nowrap'}},
                btn({className:'btn btn-sm',style:{fontSize:'9px',marginRight:4},
                  onClick:()=>setDrillLoc(drillLoc===r.loc?null:r.loc)},drillLoc===r.loc?'Hide days':'Days'),
                onOpenStore&&btn({className:'btn btn-sm',style:{fontSize:'9px'},
                  onClick:()=>onOpenStore(r.loc)},'Store Dashboard →')
              )
            )))
          )
        ),
        drillLoc && (()=>{
          const dr = report.results.find(r=>r.loc===drillLoc);
          const dailyRows = dr?.dailyRows||[];
          return div({style:{marginTop:14}},
            div({style:{fontSize:'12px',fontWeight:700,color:'var(--text)',marginBottom:6}},
              (dr?.name||drillLoc)+' — daily detail ('+report.startDate+' to '+report.endDate+')'),
            !dailyRows.length
              ? div({style:{color:'var(--text3)',fontSize:'11px',padding:'10px 0'}},'No daily rows for this store in the selected range.')
              : div({style:{overflowX:'auto'}},
                h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:'9.5px',minWidth:700}},
                  h('thead',null,tr(null,
                    th2('Date','left'),th2('Sales'),th2('Forecast'),th2('Guests'),
                    th2('TPPH'),th2('Labor%'),th2('Avg Chk'))),
                  h('tbody',null,...dailyRows.map((r,i)=>tr({key:r.date,style:{
                    borderBottom:'.5px solid var(--bdr)',background:i%2?'var(--surf2)':'transparent'}},
                    td2(r.date,'var(--text)','left'),
                    td2(f$(r.sales)),
                    td2(r.forecast!=null?f$(r.forecast):'—','var(--text3)'),
                    td2(fN(r.gc,0)),
                    td2(fN(r.tpph,2)),
                    td2((r.laborPct*100).toFixed(2)+'%'),
                    td2('$'+r.avgCheck.toFixed(2)),
                  ))),
                ),
              ),
          );
        })(),
      )
    )
  );
}

// FORECAST AUDIT PANEL — full transparency per day
function ForecastAudit({store, ds, settings, userEvents, dateRange, onClose}) {
  const {loc, p, t} = store;
  const [selDate, setSelDate] = React.useState(null);
  const [audit,   setAudit]   = React.useState(null);
  const [loading, setLoading] = React.useState(false);

  // Get days in current range
  const days = React.useMemo(()=>{
    const result=[];
    let d = new Date(dateRange.s);
    while(d<=dateRange.e){result.push(new Date(d));d=addD(d,1);}
    return result;
  },[dateRange]);

  const runAudit = async (date) => {
    setLoading(true); setAudit(null); setSelDate(date);
    // Build a rich audit by calling forecastDay with trace mode
    const tDow = dowOf(date);
    const DOW_NAMES=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

    // LY lookup trace — mirrors fetchLY priority chain (first clean value wins, no blending)
    const candidates=[-364,-357,-371,-378,-350,-385,-343];
    const lyTrace=[];
    const isExcl = dt => {
      if(isHoliday(dt)) return {excluded:true,reason:'Holiday: '+(isHoliday(dt).label||'known holiday')};
      const dk=dKey(dt);
      if(userEvents[loc]&&userEvents[loc][dk]) return {excluded:true,reason:'Tagged event: '+(userEvents[loc][dk].note||userEvents[loc][dk].label)};
      return {excluded:false};
    };
    let lyRaw=0;
    for(const off of candidates){
      const dt=addD(date,off);
      if(dowOf(dt)!==tDow){lyTrace.push({off,dt,dow:DOW_NAMES[dowOf(dt)],status:'wrong DOW',val:null});continue;}
      const excl=isExcl(dt);
      if(excl.excluded){lyTrace.push({off,dt,status:'excluded: '+excl.reason,val:null});continue;}
      const v=fetchRow(ds.laborIdx,loc,dt,'sales');
      if(v>0){
        lyTrace.push({off,dt,status:'✓ used as LY',val:v,weight:'100% (first clean hit)'});
        lyRaw=v; // first clean value wins — same as fetchLY
        break;   // stop here, no blending
      } else {
        lyTrace.push({off,dt,status:'no data',val:null});
      }
    }

    // Call actual forecastDay for the real result — must mirror the sidebar's forecastDay call
    // below (same _userEvents, same _eventFactors) or the two can show different numbers for
    // the same date, which is exactly what this panel exists to make trustworthy.
    const row = forecastDay(loc,date,ds,{...settings,_userEvents:userEvents,
      _eventFactors:settings.useEventRegistry!==false?computeEventFactors(ds,userEvents||{}):{}
    },null,t);

    // Dialed-In info
    const cal = settings.dialedInEnabled&&settings.dialedIn&&settings.dialedIn[loc];

    // Holiday info
    const holidayInfo = isHoliday(date);
    const _ly364 = addD(date,-364);
    const ly364Excl = isExcl(_ly364);
    const lyHolInfo = ly364Excl.excluded ? null : isHoliday(_ly364);

    // Ops info
    const oRow = ds.opsRows&&ds.opsRows.filter&&ds.opsRows.filter(r=>r.loc===loc&&dKey(r.date)===dKey(date))[0];

    setAudit({date,row,lyRaw,lyTrace,cal,holidayInfo,lyHolInfo,oRow,p,t});
    setLoading(false);
  };

  const fRow = (label, value, note, color) =>
    div({style:{display:'flex',alignItems:'baseline',gap:8,padding:'4px 0',borderBottom:'.5px solid var(--bdr)'}},
      div({style:{minWidth:200,fontSize:'10px',color:'var(--text3)',flexShrink:0}},label),
      div({style:{fontFamily:'var(--mono)',fontSize:'11px',fontWeight:600,color:color||'var(--text)'}},[value]),
      note&&div({style:{fontSize:'9px',color:'var(--text3)',marginLeft:'auto'}},note)
    );

  return h(React.Fragment,null,
    div({style:{display:'flex',flex:1,overflow:'hidden'}},
      // Date selector sidebar
      div({style:{width:140,borderRight:'.5px solid var(--bdr)',overflowY:'auto',padding:'8px 0'}},
        div({style:{fontSize:'9px',color:'var(--text3)',padding:'4px 12px',fontWeight:600}},'SELECT DATE'),
        days.map((d,i)=>{
          const dk2=dKey(d);
          const isSelected=selDate&&dKey(selDate)===dk2;
          const r=forecastDay(loc,d,ds,{...settings,
            _userEvents:userEvents||{},
            _eventFactors:settings.useEventRegistry!==false?computeEventFactors(ds,userEvents||{}):{}
          },null,t);
          return div({key:i,
            style:{padding:'6px 12px',cursor:'pointer',fontSize:'10px',
              background:isSelected?'rgba(165,180,252,.15)':'transparent',
              borderLeft:isSelected?'3px solid #a5b4fc':'3px solid transparent',
              color:isSelected?'#a5b4fc':'var(--text2)'},
            onClick:()=>runAudit(d)},
            div({style:{fontWeight:600}},d.toLocaleDateString('en-US',{month:'short',day:'numeric'})),
            div({style:{fontSize:'9px',color:'var(--text3)'}},['Sun Mon Tue Wed Thu Fri Sat'.split(' ')[d.getDay()]]),
            r.forecast>0&&div({style:{fontSize:'9px',color:'#a5b4fc'}},f$(r.forecast))
          );
        })
      ),

      // Audit detail
      div({style:{flex:1,overflowY:'auto',padding:'16px 20px'}},
        !selDate&&div({style:{textAlign:'center',padding:40,color:'var(--text3)'}},'Select a date on the left to see the full audit trail.'),
        loading&&div({style:{textAlign:'center',padding:40,color:'var(--text3)'}},'⏳ Computing audit...'),
        audit&&div(null,
          // Summary
          div({style:{background:'rgba(165,180,252,.08)',border:'.5px solid rgba(165,180,252,.2)',
            borderRadius:'var(--rl)',padding:'12px 16px',marginBottom:16}},
            div({style:{fontSize:'11px',fontWeight:700,marginBottom:4}},
              audit.date.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'})),
            div({style:{display:'flex',gap:20,flexWrap:'wrap',marginTop:8}},
              [{l:'AI Forecast',v:f$(audit.row.forecast),c:'#a5b4fc'},
               {l:'Actual',v:audit.row.actual>0?f$(audit.row.actual):'—',c:'#10b981'},
               {l:'vs Actual',v:audit.row.actual>0?((audit.row.actual>audit.row.forecast?'+':'')+((audit.row.actual-audit.row.forecast)/audit.row.forecast*100).toFixed(2)+'%'):'—',
                c:audit.row.actual>0?(audit.row.actual>=audit.row.forecast?'#10b981':'var(--crit)'):'var(--text3)'},
               {l:'Holiday',v:audit.holidayInfo?audit.holidayInfo.label:'None',c:audit.holidayInfo?'#f59e0b':'var(--text3)'},
               {l:'Dialed-In',v:settings.dialedInEnabled&&audit.cal?'Enabled ('+(audit.cal.mape||'?').toFixed(2)+'% MAPE)':'Off',c:settings.dialedInEnabled&&audit.cal?'#10b981':'var(--text3)'}
              ].map((k,i)=>div({key:i,style:{textAlign:'center'}},
                div({style:{fontSize:'9px',color:'var(--text3)'}},[k.l]),
                div({style:{fontFamily:'var(--mono)',fontWeight:700,color:k.c,fontSize:'13px'}},[k.v])
              ))
            )
          ),

          // LY Lookup
          div({style:{marginBottom:16}},
            div({style:{fontSize:'11px',fontWeight:700,color:'#60a5fa',marginBottom:8,borderBottom:'.5px solid var(--bdr)',paddingBottom:4}},'📊 STEP 1: Last Year Lookup'),
            fRow('Target DOW',audit.date.toLocaleDateString('en-US',{weekday:'long'})+' (DOW '+audit.date.getDay()+')'),
            fRow('LY Candidates checked',audit.lyTrace.length+' dates'),
            ...audit.lyTrace.map((lt,i)=>
              div({key:i,style:{display:'flex',gap:8,padding:'3px 0 3px 16px',
                background:lt.status==='used'?'rgba(16,185,129,.04)':'',
                borderLeft:lt.status==='used'?'2px solid #10b981':'2px solid transparent'}},
                div({style:{minWidth:60,fontSize:'9px',color:'var(--text3)'}},(lt.off>0?'+':'' )+lt.off+'d'),
                div({style:{minWidth:90,fontSize:'9px'}},[lt.dt.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'2-digit'})]),
                div({style:{minWidth:140,fontSize:'9px',color:lt.status==='used'?'#10b981':'var(--crit)'}},[lt.status]),
                lt.val&&div({style:{fontFamily:'var(--mono)',fontSize:'9px',color:'#a5b4fc'}},[f$(lt.val)]),
                lt.weight&&div({style:{fontSize:'9px',color:'var(--amber)',marginLeft:4}},['w:'+lt.weight])
              )
            ),
            fRow('LY Actual Used',f$(audit.lyRaw), audit.lyTrace.filter(t2=>t2.status==='✓ used as LY').length+' date found (first clean same-DOW hit)','#a5b4fc')
          ),

          // Calibration
          div({style:{marginBottom:16}},
            div({style:{fontSize:'11px',fontWeight:700,color:'#f59e0b',marginBottom:8,borderBottom:'.5px solid var(--bdr)',paddingBottom:4}},'🎯 STEP 2: Dialed-In Calibration'),
            settings.dialedInEnabled&&audit.cal
              ? div(null,
                  fRow('lyW (LY weight)',((audit.cal.lyW||1)*100).toFixed(2)+'%','Blend: store LY ×'+(( audit.cal.lyW||1)*100).toFixed(2)+'% + district avg ×'+(100-( audit.cal.lyW||1)*100).toFixed(2)+'%'),
                  fRow('Trend Weights','t2:'+((audit.cal.t2||.5)*100).toFixed(2)+'% · t4:'+((audit.cal.t4||.25)*100).toFixed(2)+'% · t6:'+((audit.cal.t6||.25)*100).toFixed(2)+'%'),
                  fRow('opsMult',audit.cal.opsMult!=null?audit.cal.opsMult.toFixed(2):'1.00','Ops influence scaling (1.0=normal)'),
                  fRow('Calibrated MAPE',audit.cal.mape!=null?audit.cal.mape.toFixed(2)+'%':'—'),
                  fRow('Last run',audit.cal.runDate||'—')
                )
              : fRow('Status',settings.dialedInEnabled?'No calibration data yet — run Dialed-In':'Off — using global defaults',null,'var(--text3)')
          ),

          // Trend
          // The AE/EWMA short-circuits in forecastDay() return BEFORE the trend/event/
          // holiday math ever runs, and repurpose t2/t4/t6 to hold the raw dollar
          // forecast instead of a YOY trend fraction — rendering those as `value*100+'%'`
          // produces something like "+1,284,600.00%" for a normal forecast. Every real
          // store's assigned weekly model is 'ae' (DEFAULT_MODEL_ASSIGNMENTS, constants.js),
          // so this isn't an edge case — it's every store, every date. modelUsed is
          // already on the row; show an honest "n/a" instead of a meaningless number
          // (issue #114 PR review). Whether AE/EWMA SHOULD compute a display trend is a
          // separate, larger design question, deliberately left open — see
          // memory/decisions-panel-inventory-2026-08-10.md.
          (()=>{
            const _trendNA = audit.row.modelUsed==='ae' || audit.row.modelUsed==='ewma';
            const _trendVal = (v) => _trendNA ? 'n/a' : (v!=null?(v>=0?'+':'')+(v*100).toFixed(2)+'%':'—');
            const _trendNote = _trendNA ? "this model doesn't compute a trend" : null;
            return div({style:{marginBottom:16}},
              div({style:{fontSize:'11px',fontWeight:700,color:'#84cc16',marginBottom:8,borderBottom:'.5px solid var(--bdr)',paddingBottom:4}},'📈 STEP 3: Trend Signal'),
              fRow('T2W trend (2wk YOY)',_trendVal(audit.row.t2),_trendNote),
              fRow('T4W trend (4wk YOY)',_trendVal(audit.row.t4),_trendNote),
              fRow('T6W trend (6wk YOY)',_trendVal(audit.row.t6),_trendNote),
              fRow('Blended trend (wTrend)',_trendNA?'n/a':(audit.row.trend!=null?(audit.row.trend>=0?'+':'')+( audit.row.trend*100).toFixed(2)+'%':'computed'),_trendNA?_trendNote:'65% global + 35% DOW-specific','var(--amber)')
            );
          })(),

          // Ops Factor
          div({style:{marginBottom:16}},
            div({style:{fontSize:'11px',fontWeight:700,color:'#f59e0b',marginBottom:8,borderBottom:'.5px solid var(--bdr)',paddingBottom:4}},'⚙️ STEP 4: Ops Factor'),
            fRow('OEPE (6wk avg)',audit.p.oepe>0?Math.round(audit.p.oepe)+'s':'—','Target: '+(audit.t.tOepe||'—')+'s'),
            fRow('TPPH (6wk avg)',audit.p.tpph>0?audit.p.tpph.toFixed(2):'—','Target: '+(audit.t.tTpph||'—')),
            fRow('Ops Factor (raw)',audit.row.opsFactor!=null?audit.row.opsFactor.toFixed(4):'—','1.0=neutral, <1=headwind, >1=tailwind'),
            fRow('Ops Normalization',settings.opsNorm?'On (vs store avg)':'Off (vs targets)')
          ),

          // Holiday Adjustment
          div({style:{marginBottom:16}},
            div({style:{fontSize:'11px',fontWeight:700,color:'#a5b4fc',marginBottom:8,borderBottom:'.5px solid var(--bdr)',paddingBottom:4}},'🗓 STEP 5: Holiday Adjustment'),
            fRow('Today holiday?',audit.holidayInfo?audit.holidayInfo.label+' ('+audit.holidayInfo.impact+')':'No'),
            fRow('LY (-364d) holiday?',audit.lyHolInfo?audit.lyHolInfo.label:'No (or excluded from lookup)'),
            fRow('Holiday LY adj',
              (audit.row.holidayLyAdj!=null?audit.row.holidayLyAdj:1).toFixed(4),
              audit.row.holidayLyAdj&&audit.row.holidayLyAdj!==1
                ?'Applied: '+(audit.row.holiday?audit.row.holiday.label:'holiday')+' multiplier ('+audit.row.holidayLyAdj.toFixed(4)+')'
                :'Corrects for holidays shifting between years')
          ),

          // Final Formula
          div({style:{background:'rgba(16,185,129,.06)',border:'.5px solid rgba(16,185,129,.2)',
            borderRadius:'var(--rl)',padding:'12px 16px',marginBottom:16}},
            div({style:{fontSize:'11px',fontWeight:700,color:'#10b981',marginBottom:8}},'🧮 FINAL CALCULATION'),
            div({style:{fontFamily:'var(--mono)',fontSize:'10px',lineHeight:1.8,color:'var(--text2)'}},
              'lyAdjH    = '+f$(Math.round(audit.row.lyAdj||audit.lyRaw))+' × '+(audit.row.holidayLyAdj||1).toFixed(4)+' (holAdj) = '+f$(Math.round((audit.row.lyAdj||audit.lyRaw)*(audit.row.holidayLyAdj||1))),'\n',
              'opsFactor = '+(audit.row.opsFactor||1).toFixed(4),'\n',
              'wTrend    = '+(audit.row.wTrend!=null?(audit.row.wTrend*100).toFixed(2)+'%':'0.00% (neutral)'),'\n',
              'trendFactor= '+(audit.row.trendFactor!=null?(audit.row.trendFactor>=0?'+':'')+( audit.row.trendFactor*100).toFixed(2)+'% (wTrend × α'+(settings.trendAlpha??0.3).toFixed(2)+', clamped ±15%)':'0.00%'),'\n',
              'evFactor  = '+(audit.row._evFactor&&audit.row._evFactor!==0?((audit.row._evFactor>=0?'+':'')+( audit.row._evFactor*100).toFixed(2)+'% (Event Registry learned impact)'):'0.00% (no matching event tag)'),'\n',
              'wAdj      = '+(audit.row.wAdj!=null?(audit.row.wAdj*100).toFixed(2):'0.00')+'% (weather)','\n',
              'plusUp    = '+((settings.plusUpByStore&&settings.plusUpByStore[loc])||settings.plusUp||0)+'%','\n',
              div({style:{marginTop:8,borderTop:'.5px solid rgba(16,185,129,.3)',paddingTop:8,
                fontWeight:700,fontSize:'12px',color:'#10b981'}},[
                'Forecast = lyAdjH × opsFactor × (1+wAdj) × (1+trend) × (1+evAdj) × (1+plusUp/100)','\n',
                '        = '+f$(Math.round((audit.row.lyAdj||audit.lyRaw)*(audit.row.holidayLyAdj||1)))+
                  ' × '+(audit.row.opsFactor||1).toFixed(4)+
                  ' × '+(1+(audit.row.wAdj||0)).toFixed(4)+
                  ' × '+(1+(audit.row.trendFactor||0)).toFixed(4)+
                  ' × '+(1+(audit.row._evFactor||0)).toFixed(4)+
                  ' × '+(1+((settings.plusUpByStore&&settings.plusUpByStore[loc])||settings.plusUp||0)/100).toFixed(4)+
                  ' = '+f$(audit.row.forecast)
              ])
            )
          )
        )
      )
    )
  );
}

// LOCATION INTELLIGENCE BRIEF — AI-powered store analysis
// Per-store, per-patch, per-operator, org and district roll-ups

// ─── Markdown → React nodes (for AI output rendering) ───────────────────────

// Panel Readiness triage (2026-12-13), Batch 5 — a plain elapsed-seconds readout + animated
// dots, same idea as sage.js's own (unexported) ThinkingDots but written locally rather than
// importing from sage.js (a separate, much heavier panel module -- pulling it in here just for
// one small component would widen this chunk's bundle for no reason, exactly what CLAUDE.md's
// speed-check rule flags). Owner report: the brief "looks frozen for minutes with no feedback."
function BriefProgress({label}) {
  const [secs, setSecs] = React.useState(0);
  const [dot,  setDot]  = React.useState(1);
  React.useEffect(() => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      setSecs(Math.round((Date.now()-t0)/1000));
      setDot(p => p>=3?1:p+1);
    }, 400);
    return () => clearInterval(iv);
  }, []);
  return div({style:{display:'flex',flexDirection:'column',alignItems:'center',gap:8}},
    div({style:{display:'flex',gap:4}},
      ...[0,1,2].map(i=>div({key:i,style:{width:6,height:6,borderRadius:'50%',
        background:i<dot?'var(--amber)':'rgba(245,158,11,.2)',transition:'background .15s'}}))),
    div({style:{color:'var(--text3)',fontSize:'11px'}},label),
    div({style:{color:'var(--text3)',fontSize:'9.5px',fontFamily:'var(--mono)'}},
      secs+'s elapsed'+(secs>60?' — large/multi-location briefs can take a couple minutes':'')));
}

function LocationBrief({stores, ds, settings, scope, scopeLabel, onClose, effectiveRole}) {
  // scope: 'store'|'patch'|'operator'|'org'|'district' — the scope this panel was OPENED with.
  // scopeLabel: its display name. Both are now just the INITIAL selection; locSel (below) is the
  // real, live, in-panel scope the owner note asked for ("a location/patch scope selector").
  const [brief,   setBrief]   = React.useState(null);
  const [streamText, setStreamText] = React.useState(''); // live partial brief while generating
  const [toolStatus, setToolStatus] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error,   setError]   = React.useState(null);
  const [selStore, setSelStore] = React.useState(stores&&stores[0]&&stores[0].loc);
  // Real, in-panel location/patch scope selector (owner ask) — same LocationSelector + hierarchy
  // helpers every other scoped panel in the app uses (Opportunity $, Pay Rate History, etc.),
  // replacing the old fixed-at-open-time scope with something the user can actually change here.
  // Starts from the scope this panel opened with: a single store stays a single store; any wider
  // scope (patch/org/district) starts at 'all' over the already-pre-filtered `stores` list App.js
  // handed this panel for that scope.
  const [locSel, setLocSel] = React.useState(() =>
    scope==='store' && selStore ? {level:'store', id:selStore} : {level:'all', id:null});
  const customGroups = useCustomLocationGroups();
  const locTree = React.useMemo(()=>buildLocationHierarchy(stores, INV_ORG_COORDS, STORE_NAMES), [stores]);
  // Real, measured opportunity $ shown alongside any brief — see computeOppMath below for why.
  const [oppMath, setOppMath] = React.useState(null);

  // Build the data context for the brief
  const buildBriefContext = (locs) => {
    const storeList = (stores||[]).filter(s=>locs.includes(s.loc));
    const lines = [];

    for(const store of storeList){
      const {p, t, loc, name} = store;
      if(!p) continue;
      // Auto-first (data-integrity sweep signature #2) — was ds.laborRows only, manual-only,
      // so this fed the AI prompt a stale/short 42-day window whenever only auto/emailed
      // data existed for recent days.
      // Ends on the last CLOSED business day, not literal "now" (signature #4) — a still-
      // filling today would feed the AI a misleadingly low final data point.
      const _lastClosedBrief = lastClosedBusinessDay();
      const range = {s:addD(_lastClosedBrief,-41), e:_lastClosedBrief};
      const salesSeries = metricSeries(ds, loc, range, 'sales');
      const gcSeries = metricSeries(ds, loc, range, 'gc');
      const totalSales = Object.values(salesSeries).reduce((a,b)=>a+b,0);
      const checkKeys = Object.keys(gcSeries).filter(k=>gcSeries[k]>0&&salesSeries[k]>0);
      const avgCheck = checkKeys.length ? checkKeys.reduce((a,k)=>a+(salesSeries[k]/gcSeries[k]),0)/checkKeys.length : 0;
      const mape = settings.dialedIn&&settings.dialedIn[loc]&&settings.dialedIn[loc].mape;
      const cal = settings.dialedIn&&settings.dialedIn[loc];

      lines.push([
        'STORE: '+(STORE_NAMES[loc]||loc)+' (#'+loc+')',
        '  6-Wk Sales: $'+(totalSales||0).toLocaleString()+' | Avg Check: $'+avgCheck.toFixed(2),
        '  T2W vs LY: '+((p.t2w||0)*100).toFixed(1)+'% | T6W vs LY: '+((p.t6w||0)*100).toFixed(1)+'%',
        '  OEPE: '+(p.oepe>0?Math.round(p.oepe)+'s':'—')+' (target '+(t.tOepe||'—')+'s)',
        '  TPPH: '+(p.tpph>0?p.tpph.toFixed(2):'—')+' (target '+(t.tTpph||'—')+')',
        '  Labor%: '+(p.laborPct>0?(p.laborPct*100).toFixed(1)+'%':'—')+' (target '+(resolveLaborTarget(t)?(resolveLaborTarget(t)*100).toFixed(1)+'%':'—')+')',
        '  Ops Score: '+(store.opsScore||'—')+'/100',
        '  Forecast MAPE: '+(mape!=null?mape.toFixed(1)+'%':'not calibrated'),
        '  T2W Trend: '+(cal&&cal.mape2w!=null?cal.mape2w.toFixed(1)+'% (recent)':'—'),
        ''
      ].join('\n'));
    }
    return lines.join('');
  };

  // Real, measured opportunity $ — same engine the Opportunity $ panel uses (engine/
  // opportunity-district.js), trailing 6 calendar months vs each store's OWN target,
  // annualized ×2 (that file's own documented convention). Panel Readiness triage (2026-12-13),
  // Batch 5 — owner note: "show the actual math/methodology behind any '$X–$Y annualized
  // opportunity' claim... rather than just asserting the number." Computed here, fed into the
  // AI prompt as the ONE number it's instructed to cite, and rendered on-screen as its own
  // labeled box so a reader can check any dollar figure the narrative mentions against this —
  // never an AI-invented number with no derivation behind it.
  const computeOppMath = (locs) => {
    try {
      const range = trailing6moRange();
      const result = districtOpportunity(ds, ds?.qsrFobRows||[], locs||[], range);
      const d = result?.district || {};
      const total6mo = d.total$||0;
      return { range, nLocs:(locs||[]).length,
        labor$:d.labor$||0, food$:d.food$||0, gc$:d.gc$||0,
        total6mo, annualized: annualizedFromSixMo(total6mo) };
    } catch(e) { return null; }
  };

  const generateBrief = async (locs, label) => {
    setLoading(true); setBrief(null); setError(null); setStreamText(''); setToolStatus('');
    const opp = computeOppMath(locs);
    setOppMath(opp);
    const oppLine = !opp ? '' :
      '\n\nMEASURED OPPORTUNITY (real, computed figures — trailing 6 months ending '+opp.range.e+
      ', each store vs its OWN target, same method the Opportunity $ panel uses. Cite THESE '+
      'numbers for any opportunity/impact dollar claim — do not estimate or invent a different '+
      'figure):\n'+
      '  Labor gap vs target: $'+Math.round(opp.labor$).toLocaleString()+'\n'+
      '  Food/FOB gap vs target: $'+Math.round(opp.food$).toLocaleString()+'\n'+
      '  GC/Sales gap vs target: $'+Math.round(opp.gc$).toLocaleString()+'\n'+
      '  Trailing 6-mo total: $'+Math.round(opp.total6mo).toLocaleString()+'\n'+
      '  Annualized (6-mo total ×2): $'+Math.round(opp.annualized).toLocaleString()+'\n';
    const context = buildBriefContext(locs)+oppLine;
    const isMulti = locs.length > 1;
    // Task #132 Phase 1, recommendation #3 (owner request 2026-11-08, "small focused vs big
    // picture"): these two prompt styles already existed but were gated on scope SIZE
    // (locs.length>1), not on who's asking -- a GM comparing two of their own stores got the
    // enterprise/VP voice, and a VP drilling into one store got the GM-coaching voice. Re-keyed
    // to the caller's real altitude (altitudeForRole, the same 3-way collapse recommendations
    // #1/#2 reuse): 'store' altitude (gm/sm_am_dm/manager) always gets the coaching voice;
    // 'patch'/'district' altitude (everyone else who can reach this panel) always gets the
    // enterprise voice, regardless of how many stores happen to be in scope. Scope size is kept
    // as a SECONDARY modifier (this doc's open question #5, decided under the same owner "trust
    // your judgement" latitude already used for recommendation #1's opens) -- the location count
    // is stated explicitly in the prompt either way, never dropped. Falls back to the old
    // scope-size heuristic only when no role was threaded in at all (effectiveRole falsy).
    const altitude = altitudeForRole(effectiveRole);
    const useEnterpriseVoice = effectiveRole ? altitude !== 'store' : isMulti;
    const scopeNote = locs.length+' location'+(locs.length>1?'s':'');
    const prompt = useEnterpriseVoice
      ? 'You are an expert McDonald\u2019s district operations analyst with 30+ years experience. '+
        'Analyze this '+label+' data and write an ENTERPRISE-LEVEL performance brief.\n\n'+
        'DATA ('+scopeNote+'):\n'+context+'\n\n'+
        'REQUIREMENTS:\n'+
        '1. Start with a 2-3 sentence executive summary covering group performance trend\n'+
        '2. Identify top 2-3 opportunities across the group (ranked by $ impact) -- use the '+
        'MEASURED OPPORTUNITY figures given above verbatim, never your own estimate\n'+
        '3. Call out standout performers (positive) and locations needing urgent attention\n'+
        '4. Note any metrics correlations (e.g., OEPE improvement → sales lift pattern)\n'+
        '5. Provide a prioritized 30-60-90 day roadmap for this group\n'+
        '6. Write in plain business English — like a briefing to a district VP\n'+
        '7. Be specific with numbers and location names\n'+
        'Format: Use bold headers, bullet points where appropriate, keep under 500 words.'
      : 'You are an expert McDonald\u2019s operations analyst. Write a LOCATION INTELLIGENCE BRIEF.\n\n'+
        'DATA ('+scopeNote+'):\n'+context+'\n\n'+
        'REQUIREMENTS:\n'+
        '1. Start with a 1-sentence performance headline\n'+
        '2. 3-4 specific insights connecting metrics to sales outcomes (e.g., OEPE vs sales, weather patterns)\n'+
        '3. Identify the #1 opportunity -- use the MEASURED OPPORTUNITY figures given above '+
        'verbatim (the trailing-6-mo total and its annualized ×2 figure), never your own estimate\n'+
        '4. Note forecast model accuracy and confidence\n'+
        '5. Provide 3 specific, actionable coaching recommendations\n'+
        '6. Frame positively — growth roadmap not just problems\n'+
        '7. Write conversationally, like a seasoned operator talking to a GM\n'+
        'Format: Bold key numbers. Use bullet points. Keep under 350 words.';

    // Panel Readiness triage (2026-12-13), Batch 5 — owner report: generating "looks frozen for
    // minutes with no feedback." Switched from callSageOnce (returns only once, fully done) to
    // callSageStream (the same mechanism sage.js's own chat panel already uses) so the brief
    // visibly writes itself in real time instead of a static "Analyzing..." message for however
    // long the real LLM call takes -- the single clearest possible "this is not frozen" signal,
    // and no new infrastructure (callSageStream already existed, just never had a caller here).
    let full = '';
    try{
      await callSageStream(
        [{role:'user', content:prompt}],
        'You are an expert McDonald’s district operations analyst writing a location intelligence brief. Follow the user’s requirements and format instructions exactly.',
        (chunk)=>{ full+=chunk; setStreamText(full); },
        undefined,
        (status)=>setToolStatus(status),
      );
      if(!full) throw new Error('SAGE returned no content.');
      setBrief(full);
    }catch(e){
      setError('Brief generation failed: '+e.message);
    }
    setLoading(false); setStreamText(''); setToolStatus('');
  };

  // Parse markdown-ish output into formatted React elements
  const renderBrief = (text) => {
    if(!text) return null;
    const nodes = mdToNodes(text);
    return div({style:{lineHeight:1.7}}, ...nodes);
  };

  // Determine which locs to analyze — now driven by the real locSel control below, not the
  // fixed-at-open scope (owner ask: "a location/patch scope selector"). getLocs() keeps its old
  // name/shape (several call sites below still call it) but its logic is now just
  // locationSelectorLocs over whichever hierarchy level the user picked.
  const getLocs = () => locationSelectorLocs(locSel, locTree);
  const activeLocs = getLocs();
  const activeLabel = (() => {
    if(locSel.level==='all') return scopeLabel||'All Locations';
    if(locSel.level==='store') return STORE_NAMES[locSel.id]||locSel.id||'';
    if(locSel.level==='state') return (locTree.states.find(s=>s.id===locSel.id)||{}).label||locSel.id;
    if(locSel.level==='patch') return (locTree.patches.find(p=>p.id===locSel.id)||{}).label||locSel.id;
    if(locSel.level==='multi'){ const n=activeLocs.length; return `Custom (${n} store${n===1?'':'s'})`; }
    return scopeLabel||'Selection';
  })();

  // The real computed opportunity $ box — rendered whenever one has been computed (i.e. at
  // least one brief has been generated this session), independent of whether the brief itself
  // is still streaming, done, or errored, so a reader always has something to check a dollar
  // claim against.
  const oppMathBox = oppMath && div({style:{padding:'10px 14px',marginBottom:14,
    background:'rgba(245,188,0,.07)',border:'.5px solid rgba(245,188,0,.25)',borderRadius:'var(--r)'}},
    div({style:{fontSize:'10px',fontWeight:800,color:'var(--amber)',marginBottom:6,
      display:'flex',alignItems:'center',gap:6}},
      span(null,'📐 The Math Behind Any $ Claim Below')),
    div({style:{fontSize:'10.5px',color:'var(--text2)',lineHeight:1.6}},
      'Trailing 6 months ('+oppMath.range.s+' → '+oppMath.range.e+'), '+oppMath.nLocs+
      ' location'+(oppMath.nLocs!==1?'s':'')+', each store vs its OWN target — same engine the Opportunity $ panel uses:'),
    div({style:{display:'flex',gap:14,flexWrap:'wrap',marginTop:6,fontSize:'10.5px',fontFamily:'var(--mono)'}},
      span(null,'Labor '+f$(oppMath.labor$)),
      span(null,'Food/FOB '+f$(oppMath.food$)),
      span(null,'GC/Sales '+f$(oppMath.gc$)),
      span({style:{color:'var(--text3)'}},'→'),
      span({style:{fontWeight:700}},'6-mo total '+f$(oppMath.total6mo)),
      span({style:{color:'var(--text3)'}},'→ ×2 →'),
      span({style:{fontWeight:800,color:'var(--amber)'}},'annualized '+f$(oppMath.annualized)+'/yr')),
    div({style:{fontSize:'9px',color:'var(--text3)',marginTop:4}},
      'This is the one real number the brief below is instructed to cite — if its narrative names a different $ figure, that figure was not measured.'));

  return h(React.Fragment,null,
    // Real location/patch scope selector (owner ask) — any level of the same All → State →
    // Patch → Store hierarchy every other scoped report uses, not just the fixed open-time scope.
    div({style:{padding:'8px 18px',borderBottom:'.5px solid var(--bdr)',
      display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',flexShrink:0}},
      div({style:{fontSize:'9px',color:'var(--text3)'}},'Scope:'),
      h(LocationSelector,{stores, invOrgCoords:INV_ORG_COORDS, storeNames:STORE_NAMES, customGroups,
        value:locSel, onChange:setLocSel, mode:'full', variant:'checklist', multi:true}),
      btn({className:'btn btn-sm btn-a',style:{fontSize:'9px'},disabled:loading||!activeLocs.length,
        onClick:()=>generateBrief(activeLocs,activeLabel)},
        loading?'Generating…':'🧠 Generate for '+activeLabel)
    ),

    // Main content
    div({style:{flex:1,overflowY:'auto',padding:'16px 18px'}},
      !brief&&!loading&&!error&&div({style:{textAlign:'center',padding:40}},
        div({style:{fontSize:'14px',marginBottom:8,color:'var(--text3)'}},'🧠'),
        div({style:{fontWeight:600,marginBottom:6}},'Ready to generate brief'),
        div({style:{fontSize:'10px',color:'var(--text3)',marginBottom:16,maxWidth:300,margin:'0 auto 16px'}},
          'Pick a scope above, then generate a comprehensive analysis for '+activeLabel),
        btn({className:'btn btn-a',style:{padding:'8px 20px',fontSize:'11px'},disabled:!activeLocs.length,
          onClick:()=>generateBrief(activeLocs,activeLabel)},
          '🧠 Generate Intelligence Brief for '+activeLabel)
      ),
      // Streaming / wait state (owner report: "looks frozen for minutes with no feedback") —
      // the real partial brief text renders live as it streams in, with a trailing cursor, same
      // treatment sage.js's own chat panel already gives a streaming reply; before the first
      // token arrives, an elapsed-time + animated-dots readout (BriefProgress) stands in so the
      // wait is never a blank "frozen" screen even in the few seconds before any text exists.
      loading&&oppMathBox,
      loading&&div({style:{padding:streamText?'0':'40px 0',textAlign:streamText?'left':'center'}},
        !streamText&&h(BriefProgress,{label:'Analyzing '+activeLocs.length+' location'+(activeLocs.length>1?'s':'')+' · building intelligence brief…'}),
        toolStatus&&div({style:{fontSize:'10px',color:'var(--amber)',opacity:.85,marginBottom:8,
          display:'flex',alignItems:'center',gap:6}},span({style:{fontSize:9}},'🔍'),toolStatus),
        streamText&&div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--rl)',
          padding:'16px 20px'}},renderBrief(streamText+' ▌'))
      ),
      error&&div({style:{padding:16,background:'rgba(239,68,68,.1)',border:'.5px solid rgba(239,68,68,.3)',borderRadius:'var(--r)',color:'var(--crit)',fontSize:'11px'}},
        '⚠ '+error),
      !loading&&brief&&div(null,
        oppMathBox,
        // Regenerate button
        div({style:{display:'flex',justifyContent:'flex-end',marginBottom:12,gap:6}},
          btn({className:'btn btn-sm',onClick:()=>generateBrief(activeLocs,activeLabel)},'↻ Regenerate'),
          btn({className:'btn btn-sm',onClick:()=>{
            const el=document.createElement('a');
            el.href='data:text/plain;charset=utf-8,'+encodeURIComponent(activeLabel+'\n\n'+brief+
              '\n\n---\nAssembled from this scope’s real metrics and findings (see "The Math Behind Any $ Claim" above); AI wrote this brief and can make mistakes — verify it for accuracy before acting on or sharing it.');
            el.download='Brief_'+activeLabel.replace(/[^A-Za-z0-9]/g,'_')+'_'+dKey(new Date())+'.txt';
            el.click();
          }},'⬇ Export')
        ),
        div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--rl)',
          padding:'16px 20px'}},
          renderBrief(brief),
          div({style:{marginTop:14,paddingTop:10,borderTop:'.5px solid var(--bdr)',fontSize:'9.5px',color:'var(--text3)',lineHeight:1.5}},
            'Assembled from this scope’s real metrics and findings, with AI writing the narrative — AI can make mistakes, so verify it for accuracy before acting on or sharing it.')
        )
      )
    )
  );
}

// dispatch #171 — Projections vs Actuals custom date range (live Feature Request). Safety cap
// on how many business weeks one custom range can resolve to: 27 stores x N days x
// forecastDay() each, so a fat-fingered multi-year range shouldn't hang the browser. 26 weeks
// is half a year — well past the FR's own "an entire month" example.
const PVSA_MAX_CUSTOM_WEEKS = 26;

// Resolve a picked start/end into the complete Wed-Tue business weeks that OVERLAP the range
// (dispatch #171, Option A — see the PR body for why Option B, weeks fully CONTAINED in the
// range, was rejected: it would silently drop the partial weeks at a month's start/end, which
// is exactly the FR's own "select an entire month" example). Routes through the shared
// weekStartOf() (utils/date.js) instead of hand-rolled getDay() arithmetic — this file already
// made that exact mistake once (DialedInComparisonReport, #367) and week-start.test.js
// ratchets the hand-rolled-boundary count, so a new one here would fail the suite.
function resolvePvsaCustomWeeks(startStr, endStr, wsd){
  if(!startStr||!endStr) return {weeks:[], capped:false, total:0};
  let s = new Date(startStr+'T00:00:00');
  let e = new Date(endStr+'T00:00:00');
  if(isNaN(s)||isNaN(e)) return {weeks:[], capped:false, total:0};
  if(s>e){ const t=s; s=e; e=t; }
  const first = weekStartOf(s, wsd);
  const last  = weekStartOf(e, wsd);
  const all = [];
  let ws = first;
  while(ws<=last){ all.push(ws); ws = addD(ws,7); }
  const capped = all.length>PVSA_MAX_CUSTOM_WEEKS;
  return {weeks: capped ? all.slice(-PVSA_MAX_CUSTOM_WEEKS) : all, capped, total: all.length};
}

// PROJECTION vs ACTUALS REPORT — Professional backtest comparison
// Shows AI forecast accuracy by location, week, patch, operator, org
// Print / Save / Email ready
function ProjectionVsActualsReport({stores, ds, settings, userEvents, onClose}) {
  const [groupBy,      setGroupBy]     = React.useState('patch');
  const [weeksBack,    setWeeksBack]   = React.useState(4);
  // Custom date range (dispatch #171, live FR) — additive alongside the [2,4,6]-week presets,
  // same posture as dispatch #158's One-Pager custom-range addition. 'preset' keeps today's
  // behavior unchanged; 'custom' resolves customStart/customEnd to whichever Wed-Tue business
  // weeks overlap the picked range via resolvePvsaCustomWeeks() above.
  const [rangeMode,    setRangeMode]   = React.useState('preset');
  const [customStart,  setCustomStart] = React.useState('');
  const [customEnd,    setCustomEnd]   = React.useState('');
  const [computing,    setComputing]   = React.useState(false);
  const [report,       setReport]      = React.useState(null);
  const [expandedCell, setExpandedCell]= React.useState(null);

  const runBacktest = React.useCallback(async () => {
    if(!ds||!ds.loaded) return;
    if(rangeMode==='custom'&&(!customStart||!customEnd)) return;
    setComputing(true); setReport(null); setExpandedCell(null);
    const today = new Date();
    // Compute allLocs inline (safe inside useCallback — no hooks allowed here)
    const allLocs = (stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc);
    const results = {};
    let weeks = [];
    let capped = false;
    if(rangeMode==='custom'){
      const resolved = resolvePvsaCustomWeeks(customStart, customEnd, settings?.weekStartDay);
      weeks = resolved.weeks;
      capped = resolved.capped;
    } else {
      // Preset: build past N complete Wed-Tue weeks (unchanged from before dispatch #171)
      let d = new Date(today);
      while(d.getDay()!==2) d.setDate(d.getDate()-1);
      d.setDate(d.getDate()-6);
      for(let w=0;w<weeksBack;w++){
        const ws=new Date(d); ws.setDate(d.getDate()-w*7); weeks.push(ws);
      }
      weeks.reverse();
    }
    for(const loc of allLocs){
      // #1221: was ds.targets[loc]||DEFAULT_TARGETS[loc] -- the #153/#167 defect-1 pattern
      // (ds.targets is {} on every cloud-load path). forecastDay's only read off this is
      // t.tGrowth, so a Targets-panel/v2 growth-rate override was silently ignored.
      const t=(settings?.targets&&settings.targets[loc])||(ds.targets&&ds.targets[loc])||DEFAULT_TARGETS[loc]||{};
      results[loc]=[];
      for(const weekStart of weeks){
        const days=[];
        for(let i=0;i<7;i++){
          const date=addD(weekStart,i);
          const actRow=(ds.laborRows||[]).find(r=>r.loc===loc&&dKey(r.date)===dKey(date));
          if(!actRow||!actRow.sales||actRow.sales<=0) continue;
          const fcRow=forecastDay(loc,date,ds,{...settings,_userEvents:userEvents||{}},null,t);
          days.push({date,forecast:fcRow.forecast||0,actual:actRow.sales,lyAdj:fcRow.lyAdj||0});
        }
        if(days.length>0){
          const wkFc=days.reduce((a,r)=>a+r.forecast,0);
          const wkAct=days.reduce((a,r)=>a+r.actual,0);
          const wkLY=days.reduce((a,r)=>a+r.lyAdj,0);
          const mape=days.length?+(days.reduce((a,r)=>a+Math.abs(r.forecast-r.actual)/r.actual,0)/days.length*100).toFixed(1):null;
          results[loc].push({weekStart,days,wkFc,wkAct,wkLY,mape,
            vsLY:wkLY>0?+((wkAct-wkLY)/wkLY*100).toFixed(1):null});
        }
        await new Promise(res=>setTimeout(res,0));
      }
    }
    setReport({results,weeks,allLocs,rangeMode,capped,
      weeksBack,customStart,customEnd});
    setComputing(false);
  },[ds,settings,stores,weeksBack,rangeMode,customStart,customEnd]);

  const mapeColor=m=>!m?'var(--text3)':+m<6?'#10b981':+m<10?'var(--warn)':'var(--crit)';
  const fmtWk=d=>'Wk '+d.toLocaleDateString('en-US',{month:'short',day:'numeric'});
  const narrative=(mape,dir)=>mape===null?'No data':
    mape<6?'✓ Excellent accuracy'+(dir?'  '+dir:''):
    mape<10?'~ OK accuracy'+(dir?'  '+dir:''):
    '✗ Needs work'+(dir?'  '+dir:'');

  const getGroups=()=>{
    if(!report) return [];
    if(groupBy==='patch') return Object.entries(settings.supervisorGroups||{});
    if(groupBy==='operator') return Object.entries(settings.operators||DEF_SETTINGS.operators||{});
    if(groupBy==='org') return [['MCDOK',report.allLocs.filter(l=>getStoreOrg(l)==='MCDOK')],['Emerald Arches',report.allLocs.filter(l=>getStoreOrg(l)==='Emerald Arches')]];
    return [['All Stores',report.allLocs]];
  };

  // TH (table header style) now comes from the module-scope constant above.

  const renderGroupTable=(groupName,locs)=>{
    const groupLocs=(locs||[]).filter(l=>report.allLocs.includes(l));
    if(!groupLocs.length) return null;
    const weeks=report.weeks;
    const groupWeekTotals=weeks.map(wk=>{
      const wkKey=dKey(wk);
      let tFc=0,tAct=0,tLY=0,ms=0,mc=0;
      groupLocs.forEach(loc=>{
        const w=report.results[loc]&&report.results[loc].find(x=>dKey(x.weekStart)===wkKey);
        if(w){tFc+=w.wkFc;tAct+=w.wkAct;tLY+=w.wkLY;if(w.mape!=null){ms+=w.mape;mc++;}}
      });
      return{tFc,tAct,tLY,avgMape:mc?+(ms/mc).toFixed(1):null,vsLY:tLY>0?+((tAct-tLY)/tLY*100).toFixed(1):null};
    });

    return div({key:groupName,className:'pvsa-group',style:{marginBottom:20,pageBreakInside:'auto'}},  
      div({style:{display:'flex',alignItems:'center',gap:8,padding:'5px 0',
        borderBottom:'1px solid var(--bdr2)',marginBottom:4}},
        div({style:{fontWeight:700,fontSize:'11px',color:'var(--amber)'}},[groupName]),
        div({style:{fontSize:'9px',color:'var(--text3)'}},[groupLocs.length+' locations']),
        groupWeekTotals.length>1&&div({style:{marginLeft:'auto',display:'flex',gap:6,fontSize:'9px',alignItems:'center'}},
          span({style:{color:'var(--text3)'}},'MAPE trend:'),
          groupWeekTotals.map((gt,i)=>div({key:i,style:{
            color:gt.avgMape!=null?mapeColor(gt.avgMape):'var(--text3)',
            fontWeight:600,fontFamily:'var(--mono)'}},[gt.avgMape!=null?gt.avgMape.toFixed(2)+'%':'—']))
        )
      ),
      tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
        h('thead',null,tr(null,
          th({style:{...TH,textAlign:'left',minWidth:140}},'Location'),
          ...weeks.map((wk,i)=>th({key:i,style:{...TH,minWidth:110,textAlign:'center'}},fmtWk(wk))),
          th({style:{...TH,minWidth:110,textAlign:'center'}},weeks.length+'-Wk Avg')
        )),
        h('tbody',null,
          ...groupLocs.flatMap(loc=>{
            const wkData=weeks.map(wk=>{
              const d=report.results[loc]&&report.results[loc].find(w=>dKey(w.weekStart)===dKey(wk));
              return d||null;
            });
            const allMapes=wkData.filter(Boolean).map(w=>w.mape).filter(v=>v!=null);
            const avgMape=allMapes.length?+(allMapes.reduce((a,v)=>a+v,0)/allMapes.length).toFixed(1):null;
            const mapeDir=allMapes.length>1?(allMapes[allMapes.length-1]<allMapes[0]-1?'▼ Improving':allMapes[allMapes.length-1]>allMapes[0]+1?'▲ Getting worse':'→ Stable'):null;
            const name=(STORE_NAMES[String(loc)]||loc);

            const storeRow=tr({key:loc,style:{borderBottom:'.5px solid var(--bdr)'}},
              td({style:{padding:'4px 8px',fontWeight:600}},[name]),
              ...wkData.map((wk,i)=>
                td({key:i,style:{padding:'4px 8px',textAlign:'center',cursor:wk?'pointer':'default',
                  background:expandedCell===loc+'_'+i?'rgba(245,158,11,.07)':'transparent'},
                  title:wk?'Click for day-by-day breakdown':'',
                  onClick:wk?()=>setExpandedCell(p=>p===loc+'_'+i?null:loc+'_'+i):null},
                  wk?div(null,
                    div({style:{fontFamily:'var(--mono)',fontSize:'10px',fontWeight:700,
                      color:mapeColor(wk.mape),display:'flex',alignItems:'center',gap:3,justifyContent:'center'}},
                      wk.mape!=null?wk.mape.toFixed(2)+'%':'—',
                      wk.mape!=null&&span({style:{fontWeight:400,fontSize:'8px',color:'var(--text3)'}},
                        wk.mape<6?' ✓ Excellent':wk.mape<10?' ~ OK':' ✗ Missed')),
                    div({style:{fontSize:'8px',display:'flex',gap:6,justifyContent:'center',marginTop:1}},
                      div({style:{color:wk.vsLY!=null?(wk.vsLY>=0?'#10b981':'var(--crit)'):'var(--text3)'}},
                        wk.vsLY!=null?((wk.vsLY>=0?'+':'')+wk.vsLY.toFixed(2)+'% vs LY'):'—'),
                      div({style:{color:'var(--text3)'}},f$(wk.wkAct))),
                    div({style:{fontSize:'7px',color:'var(--amber)',marginTop:2}},
                      expandedCell===loc+'_'+i?'▲ collapse':'▼ expand days'),
                    // Day-by-day expansion
                    expandedCell===loc+'_'+i&&div({style:{marginTop:6,borderTop:'.5px solid var(--bdr)',paddingTop:4}},
                      div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',marginBottom:3,
                        textTransform:'uppercase',letterSpacing:'.3px'}},'Day-by-day breakdown:'),
                      wk.days.map((day,di)=>{
                        const err=day.actual>0?+(Math.abs(day.forecast-day.actual)/day.actual*100).toFixed(1):null;
                        const vsLY=day.lyAdj>0?+((day.actual-day.lyAdj)/day.lyAdj*100).toFixed(1):null;
                        const status=err==null?'—':err<5?'✓ Accurate':err<10?'~ OK':'✗ Missed';
                        const sc=err==null?'var(--text3)':err<5?'#10b981':err<10?'var(--warn)':'var(--crit)';
                        const dow=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][day.date.getDay()];
                        return div({key:di,style:{display:'grid',gridTemplateColumns:'30px 1fr 60px 50px',
                          gap:4,padding:'2px 0',borderBottom:'.5px solid var(--bdr)',fontSize:'8px'}},
                          span({style:{color:'var(--text3)'}},[dow+' '+day.date.getDate()]),
                          span({style:{fontFamily:'var(--mono)',color:'var(--text)'}},[f$(day.actual)]),
                          span({style:{color:sc,fontWeight:600}},[status+(err!=null?' '+err.toFixed(2)+'%':'')]),
                          vsLY!=null?span({style:{color:vsLY>=0?'#10b981':'var(--crit)',fontSize:'7px'}},
                            [(vsLY>=0?'+':'')+vsLY.toFixed(2)+'% LY']):span({style:{color:'var(--text3)'}},'—')
                        );
                      })
                    )
                  ):div({style:{color:'var(--text3)',fontSize:'9px'}},'No data')
                )
              ),
              td({style:{padding:'4px 8px',textAlign:'center'}},
                div({style:{fontFamily:'var(--mono)',fontWeight:700,color:mapeColor(avgMape)}},
                  avgMape!=null?avgMape.toFixed(2)+'%':'—'),
                mapeDir&&div({style:{fontSize:'8px',color:'var(--text3)',marginTop:1}},mapeDir),
                div({style:{fontSize:'8px',color:'var(--text3)'}},allMapes.length+'wk data')
              )
            );

            // Day detail expansion rows
            const dayRows=wkData.flatMap((wk,wi)=>{
              if(expandedCell!==loc+'_'+wi||!wk||!wk.days||!wk.days.length) return [];
              const acc=wk.mape;
              const msg=acc===null?'No data':acc<6?'✓ Highly accurate — model well-calibrated this week.':
                acc<10?'~ Acceptable — some variance, room to improve.':
                '✗ Model missed — check for unusual events, schedule changes, or recalibrate.';
              const DOWn=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
              return [tr({key:'exp'+wi,style:{background:'rgba(99,102,241,.05)',borderBottom:'.5px solid var(--bdr)'}},
                td({colSpan:weeks.length+2,style:{padding:'6px 12px'}},
                  div({style:{fontWeight:700,fontSize:'9px',color:'var(--amber)',marginBottom:4}},
                    'Day-by-day: '+fmtWk(wk.weekStart)+' — '+span({style:{fontWeight:400,color:mapeColor(acc)}},msg)),
                  div({style:{display:'flex',flexWrap:'wrap',gap:5}},
                    wk.days.map((day,di)=>{
                      const err=day.actual>0?Math.abs(day.forecast-day.actual)/day.actual*100:null;
                      const vsLY=day.lyAdj>0?((day.actual-day.lyAdj)/day.lyAdj*100).toFixed(2):null;
                      return div({key:di,style:{background:'var(--surf)',borderRadius:4,
                        padding:'4px 7px',border:'.5px solid var(--bdr)',minWidth:88}},
                        div({style:{fontSize:'8px',fontWeight:700,color:'var(--text2)'}},
                          DOWn[day.date.getDay()]+' '+day.date.toLocaleDateString('en-US',{month:'numeric',day:'numeric'})),
                        div({style:{fontSize:'11px',fontFamily:'var(--mono)',fontWeight:800}},f$(day.actual)),
                        div({style:{fontSize:'8px',color:'var(--text3)'}},['Fcst: '+f$(day.forecast)]),
                        err!=null&&div({style:{fontSize:'8px',fontWeight:600,
                          color:err<5?'#10b981':err<10?'var(--warn)':'var(--crit)'}},
                          (err<5?'✓ ':err<10?'~ ':'✗ ')+err.toFixed(2)+'% err'),
                        vsLY&&div({style:{fontSize:'8px',fontWeight:600,
                          color:+vsLY>=0?'#10b981':'var(--crit)'}},
                          (+vsLY>=0?'+':'')+vsLY+'% vs LY')
                      );
                    })
                  )
                )
              )];
            });
            return [storeRow,...dayRows];
          }),
          // Group subtotal row
          tr({style:{background:'rgba(245,158,11,.06)',borderTop:'1px solid var(--bdr)'}},
            td({style:{padding:'5px 8px',fontWeight:700,color:'var(--amber)'}},[groupName+' Total']),
            ...groupWeekTotals.map((gt,i)=>
              td({key:i,style:{padding:'5px 8px',textAlign:'center'}},
                gt.avgMape!=null?div(null,
                  div({style:{fontFamily:'var(--mono)',fontWeight:700,color:mapeColor(gt.avgMape)}},
                    gt.avgMape.toFixed(2)+'% avg'),
                  div({style:{fontSize:'8px',display:'flex',gap:6,justifyContent:'center'}},
                    div({style:{color:gt.vsLY!=null?(gt.vsLY>=0?'#10b981':'var(--crit)'):'var(--text3)'}},
                      gt.vsLY!=null?((gt.vsLY>=0?'+':'')+gt.vsLY.toFixed(2)+'% vs LY'):'—'),
                    div({style:{color:'var(--text3)'}},f$(gt.tAct)))
                ):div({style:{color:'var(--text3)'}},['—'])
              )
            ),
            td({style:{padding:'5px 8px',textAlign:'center',fontFamily:'var(--mono)',fontWeight:700,color:'var(--amber)'}},
              groupWeekTotals.filter(g=>g.avgMape!=null).length?
              (groupWeekTotals.filter(g=>g.avgMape!=null).reduce((a,g)=>a+g.avgMape,0)/
              groupWeekTotals.filter(g=>g.avgMape!=null).length).toFixed(2)+'%':'—')
          )
        )
      )
    );
  };

  // Custom-range live preview (dispatch #171) — resolves customStart/customEnd to actual
  // business weeks as the user picks, before they click Run, so a bad/huge range is visible
  // up front rather than discovered after a 27-store compute.
  const customPreview = React.useMemo(
    ()=>rangeMode==='custom'?resolvePvsaCustomWeeks(customStart,customEnd,settings?.weekStartDay):null,
    [rangeMode,customStart,customEnd,settings?.weekStartDay]);

  const setThisMonth = () => {
    const now=new Date();
    setCustomStart(dKey(new Date(now.getFullYear(),now.getMonth(),1)));
    setCustomEnd(dKey(new Date(now.getFullYear(),now.getMonth()+1,0)));
    setRangeMode('custom');
  };
  const setLastMonth = () => {
    const now=new Date();
    setCustomStart(dKey(new Date(now.getFullYear(),now.getMonth()-1,1)));
    setCustomEnd(dKey(new Date(now.getFullYear(),now.getMonth(),0)));
    setRangeMode('custom');
  };
  const rangeDescLabel = rangeMode==='custom'
    ? (customStart&&customEnd?'the '+customStart+' to '+customEnd+' range':'the selected custom range')
    : 'the last '+weeksBack+' weeks';

  // Closed-store note: the weeks picked (or custom range) may start on/before a since-closed store's last day, and
  // this report totals over `stores` (the ACTIVE roster) -- say so rather than silently understate (card 5 review).
  const _pvsaStart = (rangeMode==='custom'&&customStart) ? customStart : addD(new Date(),-(weeksBack*7+5)); // conservative (earliest possible) start of the oldest Wed-Tue week -- deliberately no raw week-day arithmetic here
  return h(React.Fragment,null,
    h(ClosedStoreNote,{s:_pvsaStart,style:{padding:'4px 18px 0'}}),
    // Controls toolbar
    div({style:{padding:'10px 18px',borderBottom:'.5px solid var(--bdr)',
      display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',flexShrink:0}},
      div({style:{display:'flex',gap:6,alignItems:'center',flexWrap:'wrap'}},
        div({style:{fontSize:'9px',color:'var(--text3)'}},'Look back:'),
        [2,4,6].map(n=>btn({key:n,className:'btn btn-sm'+(rangeMode==='preset'&&weeksBack===n?' btn-a':''),
          style:{fontSize:'9px',padding:'2px 8px'},onClick:()=>{setWeeksBack(n);setRangeMode('preset');}},n+'W')),
        btn({className:'btn btn-sm'+(rangeMode==='custom'?' btn-a':''),
          style:{fontSize:'9px',padding:'2px 8px'},onClick:()=>setRangeMode('custom')},'Custom…'),
        div({style:{width:1,background:'var(--bdr)',height:14}}),
        div({style:{fontSize:'9px',color:'var(--text3)'}},'Group:'),
        [['all','All'],['patch','Patch'],['operator','Operator'],['org','Org']].map(([v,l])=>
          btn({key:v,className:'btn btn-sm'+(groupBy===v?' btn-a':''),
            style:{fontSize:'9px',padding:'2px 8px'},onClick:()=>setGroupBy(v)},l)),
        // Custom range picker — matches DateRangeReport's plain <input type="date"> pattern
        // (same file, ~line 6222), the reuse precedent named in dispatch #171. Deliberately
        // NOT the shared DateRangeControl component: that control's presets are day-counts and
        // its custom range is arbitrary calendar days, neither of which fits this report's
        // week-shaped backtest engine (see panel-contract.md's own "presets only"/backtest row
        // and the "period-anchored" carve-out) — so this hand-rolled pair stays, deliberately,
        // rather than forcing a day-count component onto a week-granular engine.
        rangeMode==='custom'&&div({style:{display:'flex',gap:8,alignItems:'flex-end',
          flexWrap:'wrap',width:'100%',paddingTop:6}},
          div(null,
            div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:2,fontWeight:600}},'START'),
            h('input',{type:'date',value:customStart,onChange:e=>setCustomStart(e.target.value),
              style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
                color:'var(--text)',fontSize:'10px',padding:'3px 6px'}})
          ),
          div(null,
            div({style:{fontSize:'8px',color:'var(--text3)',marginBottom:2,fontWeight:600}},'END'),
            h('input',{type:'date',value:customEnd,onChange:e=>setCustomEnd(e.target.value),
              style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
                color:'var(--text)',fontSize:'10px',padding:'3px 6px'}})
          ),
          div({style:{display:'flex',gap:4}},
            btn({className:'btn btn-sm',style:{fontSize:'9px',padding:'2px 8px'},onClick:setThisMonth},'This month'),
            btn({className:'btn btn-sm',style:{fontSize:'9px',padding:'2px 8px'},onClick:setLastMonth},'Last month')
          ),
          customPreview&&div({style:{fontSize:'8px',color:'var(--text3)'}},
            customPreview.weeks.length
              ?('→ '+customPreview.weeks.length+' business week'+(customPreview.weeks.length===1?'':'s')+
                ' ('+fmtWk(customPreview.weeks[0])+' – '+fmtWk(addD(customPreview.weeks[customPreview.weeks.length-1],6))+')'+
                (customPreview.capped?' · capped from '+customPreview.total:''))
              :'Pick a start and end date')
        )
      ),
      div({style:{display:'flex',gap:6,marginLeft:'auto',alignItems:'center'}},
        btn({className:'btn btn-sm btn-a',style:{fontWeight:700},onClick:runBacktest,
          disabled:computing||(rangeMode==='custom'&&(!customStart||!customEnd))},
          computing?'⏳ Computing...':(rangeMode==='custom'?'▶ Run Custom Range Backtest':'▶ Run Report')),
        report&&btn({className:'btn btn-sm',onClick:()=>window.print()},'🖨 Print'),
        report&&btn({className:'btn btn-sm',onClick:()=>{
          const rows=[['Group','Location',...(report.weeks||[]).map(w=>fmtWk(w)),'Avg MAPE']];
          getGroups().forEach(([gName,locs])=>{
            const gLocs=(locs||[]).filter(l=>report.allLocs.includes(l));
            gLocs.forEach(loc=>{
              const wkM=(report.weeks||[]).map(wk=>{
                const d=report.results[loc]&&report.results[loc].find(w=>dKey(w.weekStart)===dKey(wk));
                return d&&d.mape!=null?d.mape.toFixed(2)+'%':'—';
              });
              const allM=wkM.filter(m=>m!=='—').map(parseFloat);
              rows.push([gName,(STORE_NAMES[String(loc)]||loc),...wkM,
                allM.length?(allM.reduce((a,v)=>a+v,0)/allM.length).toFixed(2)+'%':'—']);
            });
          });
          const csv=rows.map(r=>r.map(v=>'"'+v+'"').join(',')).join('\n');
          const a=document.createElement('a');
          a.href='data:text/csv;charset=utf-8,'+encodeURIComponent(csv);
          const _rangeTag=report.rangeMode==='custom'
            ?('Custom_'+report.customStart+'_to_'+report.customEnd)
            :('L'+(report.weeks||[]).length+'W');
          a.download='ProjVsActuals_'+_rangeTag+'_'+dKey(new Date())+'.csv';
          a.click();
        }},'⬇ CSV')
      )
    ),
    // Body
    div({style:{flex:1,overflowY:'auto',padding:'16px 20px'}},
      !report&&!computing&&div({style:{textAlign:'center',padding:60}},
        div({style:{fontSize:'32px',marginBottom:12}},'📊'),
        div({style:{fontWeight:600,marginBottom:6}},'Run the backtest to see projection accuracy'),
        div({style:{fontSize:'10px',color:'var(--text3)',marginBottom:20,maxWidth:400,margin:'0 auto 20px'}},
          ['Computes what the AI model would have forecast for each week in '+rangeDescLabel+', then compares to your loaded actual sales. Shows MAPE, vs-LY%, and trend direction. Click any cell to drill into daily detail.']),
        btn({className:'btn btn-a',style:{padding:'10px 24px',fontSize:'12px'},onClick:runBacktest,
          disabled:rangeMode==='custom'&&(!customStart||!customEnd)},
          [rangeMode==='custom'?'▶ Run Custom Range Backtest':'▶ Run '+weeksBack+'-Week Backtest Report'])
      ),
      computing&&div({style:{textAlign:'center',padding:60}},
        div({style:{fontSize:'24px',marginBottom:8}},'⏳'),
        div({style:{color:'var(--text3)',fontSize:'11px'}},['Computing '+rangeDescLabel+' across all locations...'])
      ),
      report&&div(null,
        // Summary KPIs
        div({style:{display:'flex',gap:8,marginBottom:16,flexWrap:'wrap'}},
          (()=>{
            const allMapes=report.allLocs.flatMap(loc=>(report.results[loc]||[]).map(w=>w.mape).filter(v=>v!=null));
            const avgMape=allMapes.length?+(allMapes.reduce((a,v)=>a+v,0)/allMapes.length).toFixed(1):null;
            const allVsLY=report.allLocs.flatMap(loc=>(report.results[loc]||[]).map(w=>w.vsLY).filter(v=>v!=null));
            const avgVsLY=allVsLY.length?+(allVsLY.reduce((a,v)=>a+v,0)/allVsLY.length).toFixed(1):null;
            const bestStore=report.allLocs.map(loc=>{
              const m=(report.results[loc]||[]).map(w=>w.mape).filter(v=>v!=null);
              return{loc,avg:m.length?m.reduce((a,v)=>a+v,0)/m.length:99};
            }).sort((a,b)=>a.avg-b.avg)[0];
            return [
              {l:'District Avg MAPE',v:avgMape!=null?avgMape.toFixed(2)+'%':'—',c:mapeColor(avgMape),
                sub:avgMape!=null?(avgMape<6?'Excellent accuracy':avgMape<10?'Good accuracy':'Needs attention'):''},
              {l:'Avg vs Last Year',v:avgVsLY!=null?((avgVsLY>=0?'+':'')+avgVsLY.toFixed(2)+'%'):'—',
                c:avgVsLY!=null?(avgVsLY>=0?'#10b981':'var(--crit)'):'var(--text3)',
                sub:(report.weeks||[]).length+'-week'+(report.rangeMode==='custom'?' custom range':' rolling')},
              {l:'Most Accurate',v:bestStore?(STORE_NAMES[String(bestStore.loc)]||bestStore.loc):'—',
                c:'#10b981',sub:bestStore?bestStore.avg.toFixed(2)+'% avg MAPE':''},
              {l:'Weeks Analyzed',v:String((report.weeks||[]).length),c:'var(--amber)',sub:report.allLocs.length+' locations'},
            ].map((k,i)=>div({key:i,style:{flex:'1 1 160px',background:'var(--surf2)',
              border:'.5px solid var(--bdr)',borderRadius:'var(--rl)',padding:'10px 14px'}},
              div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:4,fontWeight:600,
                textTransform:'uppercase',letterSpacing:'.5px'}},[k.l]),
              div({style:{fontFamily:'var(--mono)',fontWeight:800,fontSize:'18px',color:k.c}},[k.v]),
              div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},[k.sub])
            ));
          })()
        ),
        // Evaluated weeks — dispatch #171 requires this be stated explicitly, not just implied
        // by the table's own column headers, since a custom range never divides evenly onto
        // Wed-Tue business weeks (the FR's own "select an entire month" example never will).
        (report.weeks||[]).length>0&&div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:10,
          padding:'6px 10px',background:'var(--surf2)',borderRadius:'var(--r)',
          border:'.5px solid var(--bdr)'}},
          span({style:{fontWeight:700,color:'var(--text2)'}},'Evaluated '+report.weeks.length+
            ' business week'+(report.weeks.length===1?'':'s')+' (Wed–Tue): '),
          fmtWk(report.weeks[0])+' – '+fmtWk(addD(report.weeks[report.weeks.length-1],6)),
          report.rangeMode==='custom'
            ?span(null,' · custom range picked: '+report.customStart+' to '+report.customEnd)
            :span(null,' · preset: last '+report.weeksBack+' weeks'),
          report.capped&&span({style:{color:'var(--warn)',fontWeight:600}},
            ' · capped to the most recent '+PVSA_MAX_CUSTOM_WEEKS+' weeks (picked range was longer)')
        ),
        // Legend
        div({style:{display:'flex',gap:10,marginBottom:12,fontSize:'9px',color:'var(--text3)',
          padding:'5px 10px',background:'var(--surf2)',borderRadius:'var(--r)',alignItems:'center'}},
          span({style:{fontWeight:600}},'MAPE guide:'),
          div({style:{display:'flex',gap:2,alignItems:'center'}},div({style:{width:8,height:8,borderRadius:2,background:'#10b981'}}),span(null,' <6% = Excellent ✓')),
          div({style:{display:'flex',gap:2,alignItems:'center'}},div({style:{width:8,height:8,borderRadius:2,background:'#f59e0b'}}),span(null,' 6-10% = OK ~')),
          div({style:{display:'flex',gap:2,alignItems:'center'}},div({style:{width:8,height:8,borderRadius:2,background:'var(--crit)'}}),span(null,' >10% = Missed ✗')),
          span({style:{marginLeft:8}},'· Click any cell to see daily breakdown · MAPE = Mean Absolute % Error (lower = better model accuracy)')
        ),
        ...getGroups().map(([name,locs])=>renderGroupTable(name,locs||[]))
      )
    )
  );
}


// ModelHealthBadge moved to model-health-badge.js (#232) — it was the one export pinning this
// whole 316 KB module into the entry chunk via store-dash.js's static import.

function DialedInComparisonReport({stores, ds, settings, userEvents, onClose}) {
  // #367 — was hand-rolled getDay() arithmetic: diff=(3-d.getDay()+7)%7||7 computed the
  // FORWARD distance to the NEXT Wednesday, then subtracted it TWICE (diff*2) trying to land
  // on "the last complete week." Measured against every day of the week: it lands on a
  // DIFFERENT weekday depending on what day today happens to be (Mon/Thu/Sun/Wed/Sat/Tue/Fri
  // across Sun-Sat) — correct only on the one day today is itself Wednesday. weekStartOf is
  // the shared helper this file already imports mwStart's sibling from (utils/date.js's own
  // header: "23 distinct week-boundary computations across 13 files... use this instead of
  // writing getDay() arithmetic"); the current week's start minus 7 days is always the prior,
  // fully-elapsed week regardless of where in the week today falls.
  const [weekStart, setWeekStart] = React.useState(()=>
    dKey(addD(weekStartOf(new Date(), settings?.weekStartDay), -7)));
  const [groupBy,   setGroupBy]  = React.useState('patch');
  const [computing, setComputing]= React.useState(false);
  const [report,    setReport]   = React.useState(null);

  const fmtWk = dt => 'Week of '+new Date(dt+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
  const mapeColor = m => !m?'var(--text3)':+m<6?'#10b981':+m<10?'var(--warn)':'var(--crit)';

  const runComparison = React.useCallback(async()=>{
    if(!ds||!ds.loaded){return;}
    setComputing(true); setReport(null);
    const wStart = new Date(weekStart+'T12:00:00');
    const allLocs=(stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc);
    const results={};

    for(const loc of allLocs){
      // #1221: was ds.targets[loc]||DEFAULT_TARGETS[loc] -- the #153/#167 defect-1 pattern
      // (ds.targets is {} on every cloud-load path). forecastDay's only read off this is
      // t.tGrowth, so a Targets-panel/v2 growth-rate override was silently ignored.
      const t=(settings.targets&&settings.targets[loc])||(ds.targets&&ds.targets[loc])||DEFAULT_TARGETS[loc]||{};
      const di=settings.dialedIn&&settings.dialedIn[loc];

      // v4.220: compare forceModel='di' vs forceModel='dow' for any store with
      // DI calibration, regardless of current model assignment. Previously this
      // checked weeklyIsDI but all district stores use AE weekly so every row
      // showed N/A. Forcing both models bypasses the assignment and directly
      // compares Dialed-In DOW vs uncalibrated DOW — which is the useful question.
      if(!di||di.mape==null){
        results[loc]={days:[],mapeDI:null,mapeBase:null,improvement:null,
          wkFcDI:0,wkFcBase:0,wkAct:0,wkLY:0,
          hasDI:false,
          notApplicable:true,
          notApplicableReason:'No Dialed-In calibration data for this store — run Dialed-In Calibration first',
          verdict:'N/A — not calibrated'};
        continue;
      }

      // Settings WITHOUT Dialed-In params (for the base DOW forecast)
      const settingsBase={...settings,
        dialedIn:{...settings.dialedIn,[loc]:null},
      };
      // Settings WITH Dialed-In params
      const settingsDI={...settings};

      const days=[]; let diMapeSum=0,baseMapeSum=0,cnt=0;
      for(let i=0;i<7;i++){
        const date=addD(wStart,i);
        const actRow=(ds.laborRows||[]).find(r=>r.loc===loc&&dKey(r.date)===dKey(date));
        if(!actRow||!actRow.sales||actRow.sales<=0) continue;

        const fcDI=forecastDay(loc,date,ds,{...settingsDI,_userEvents:userEvents||{}},null,t,null,'di');
        const fcBase=forecastDay(loc,date,ds,{...settingsBase,_userEvents:userEvents||{}},null,t,null,'dow');

        const errDI=Math.abs(fcDI.forecast-actRow.sales)/actRow.sales*100;
        const errBase=Math.abs(fcBase.forecast-actRow.sales)/actRow.sales*100;
        diMapeSum+=errDI; baseMapeSum+=errBase; cnt++;

        days.push({date,
          actual:actRow.sales, lyAdj:fcDI.lyAdj||0,
          fcDI:fcDI.forecast, fcBase:fcBase.forecast,
          errDI:+errDI.toFixed(1), errBase:+errBase.toFixed(1),
          betterWithDI: errDI < errBase-0.5,
          worseWithDI: errDI > errBase+0.5,
        });
        await new Promise(res=>setTimeout(res,0));
      }

      const mapeDI=cnt?+(diMapeSum/cnt).toFixed(1):null;
      const mapeBase=cnt?+(baseMapeSum/cnt).toFixed(1):null;
      const improvement=mapeDI!=null&&mapeBase!=null?+(mapeBase-mapeDI).toFixed(1):null;
      const wkFcDI=days.reduce((a,d)=>a+d.fcDI,0);
      const wkFcBase=days.reduce((a,d)=>a+d.fcBase,0);
      const wkAct=days.reduce((a,d)=>a+d.actual,0);
      const wkLY=days.reduce((a,d)=>a+d.lyAdj,0);

      results[loc]={days,mapeDI,mapeBase,improvement,wkFcDI,wkFcBase,wkAct,wkLY,
        hasDI:!!(di&&di.mape!=null),
        verdict: improvement==null?'No data':
          improvement>3?'Dialed-In significantly better':
          improvement>0.5?'Dialed-In better':
          improvement<-3?'Not Dialed-In is better — recalibrate':
          'About the same'
      };
    }

    // District-level summary
    const allMapesDI=allLocs.map(l=>results[l]&&results[l].mapeDI).filter(v=>v!=null);
    const allMapesBase=allLocs.map(l=>results[l]&&results[l].mapeBase).filter(v=>v!=null);
    const districtDI=allMapesDI.length?+(allMapesDI.reduce((a,v)=>a+v,0)/allMapesDI.length).toFixed(1):null;
    const districtBase=allMapesBase.length?+(allMapesBase.reduce((a,v)=>a+v,0)/allMapesBase.length).toFixed(1):null;
    const districtImprovement=districtDI!=null&&districtBase!=null?+(districtBase-districtDI).toFixed(1):null;

    setReport({results,allLocs,weekStart,districtDI,districtBase,districtImprovement});
    setComputing(false);
  },[ds,settings,stores,weekStart]);

  const navWeek = delta => {
    const d=new Date(weekStart+'T12:00:00');
    d.setDate(d.getDate()+delta*7);
    setWeekStart(dKey(d));
    setReport(null);
  };

  const getGroups=()=>{
    if(!report) return [];
    if(groupBy==='patch') return Object.entries(settings.supervisorGroups||{});
    if(groupBy==='operator') return Object.entries(settings.operators||DEF_SETTINGS.operators||{});
    if(groupBy==='org') return [['MCDOK',report.allLocs.filter(l=>getStoreOrg(l)==='MCDOK')],['Emerald Arches',report.allLocs.filter(l=>getStoreOrg(l)!=='MCDOK')]];
    return [['All Stores',report.allLocs]];
  };

  // TH (table header style) now comes from the module-scope constant above.

  return h(React.Fragment,null,
    // Controls toolbar
    div({style:{padding:'10px 18px',borderBottom:'.5px solid var(--bdr)',
      display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',flexShrink:0}},
      // Week picker
      div({style:{display:'flex',alignItems:'center',gap:6,marginLeft:8}},
        btn({className:'btn btn-sm',onClick:()=>navWeek(-1)},'← Prev'),
        div({style:{fontSize:'10px',fontWeight:600,padding:'0 8px',minWidth:180,textAlign:'center'}},fmtWk(weekStart)),
        btn({className:'btn btn-sm',onClick:()=>navWeek(1)},'Next →'),
      ),
      // Group selector
      div({style:{display:'flex',gap:4,marginLeft:8,alignItems:'center'}},
        div({style:{fontSize:'9px',color:'var(--text3)'}},'Group:'),
        [['all','All'],['patch','Patch'],['operator','Operator'],['org','Org']].map(([v,l])=>
          btn({key:v,className:'btn btn-sm'+(groupBy===v?' btn-a':''),
            style:{fontSize:'9px',padding:'2px 8px'},onClick:()=>setGroupBy(v)},l))
      ),
      div({style:{display:'flex',gap:6,marginLeft:'auto',alignItems:'center'}},
        btn({className:'btn btn-sm btn-a',style:{fontWeight:700},
          onClick:runComparison,disabled:computing},
          computing?'⏳ Computing...':'▶ Run Comparison'),
        report&&btn({className:'btn btn-sm',onClick:()=>window.print(),title:'Print report'},'🖨 Print'),
        report&&btn({className:'btn btn-sm',
          onClick:()=>{
            const hdr=['Group','Location','Has Dialed-In','MAPE (DI)','MAPE (Default)','Improvement','Verdict','Wk Actual $','Wk Fcst DI $','Wk Fcst Default $'];
            const rows=[];
            getGroups().forEach(([gn,locs])=>{
              (locs||[]).filter(l=>report.allLocs.includes(l)).forEach(loc=>{
                const r=report.results[loc]; if(!r) return;
                const name=sName(loc);
                rows.push([gn,name,r.hasDI?'Yes':'No',
                  r.mapeDI!=null?r.mapeDI.toFixed(2)+'%':'—',r.mapeBase!=null?r.mapeBase.toFixed(2)+'%':'—',
                  r.improvement!=null?(r.improvement>0?'+':'')+r.improvement.toFixed(2)+'%':'—',
                  r.verdict,r.wkAct||0,r.wkFcDI||0,r.wkFcBase||0]);
              });
            });
            const csv=[hdr,...rows].map(r=>r.map(v=>'"'+v+'"').join(',')).join('\n');
            const fn='DIComparison_'+weekStart+'_'+groupBy+'.csv';
            const a=document.createElement('a');a.href='data:text/csv;charset=utf-8,'+encodeURIComponent(csv);
            a.download=fn;a.click();
          }},'⬇ CSV')
      )
    ),

    // Body
    div({style:{flex:1,overflowY:'auto',padding:'16px 20px'}},
      !report&&!computing&&div({style:{textAlign:'center',padding:60}},
        div({style:{fontSize:'32px',marginBottom:12}},'⚡'),
        div({style:{fontWeight:600,marginBottom:6}},'Compare Dialed-In DOW vs Default DOW for all calibrated stores'),
        div({style:{fontSize:'10px',color:'var(--text3)',marginBottom:20,maxWidth:480,margin:'0 auto 20px'}},
          'Forces model=DI (with your calibrated lyW/t2/t4/t6/opsMult) vs model=DOW (uncalibrated defaults) for the selected week — regardless of current model assignments. Shows whether calibration is beating the baseline, and by how much.'),
        btn({className:'btn btn-a',style:{padding:'10px 24px',fontSize:'12px'},
          onClick:runComparison},'▶ Run Comparison — '+fmtWk(weekStart))
      ),
      computing&&div({style:{textAlign:'center',padding:60}},
        div({style:{fontSize:'24px',marginBottom:8}},'⏳'),
        div({style:{color:'var(--text3)',fontSize:'11px'}},'Running dual forecast across all locations for '+fmtWk(weekStart)+'...')
      ),
      report&&div(null,
        // District summary KPIs
        div({style:{display:'flex',gap:8,marginBottom:16,flexWrap:'wrap'}},
          [
            {l:'District MAPE — Dialed-In',v:report.districtDI!=null?report.districtDI.toFixed(2)+'%':'—',
              c:mapeColor(report.districtDI),sub:'with calibration'},
            {l:'District MAPE — Default',v:report.districtBase!=null?report.districtBase.toFixed(2)+'%':'—',
              c:mapeColor(report.districtBase),sub:'without calibration'},
            {l:'Calibration Improvement',
              v:report.districtImprovement!=null?(report.districtImprovement>0?'+':'')+report.districtImprovement.toFixed(2)+'%':'—',
              c:report.districtImprovement>0?'#10b981':report.districtImprovement<0?'var(--crit)':'#94a3b8',
              sub:report.districtImprovement>0?'Dialed-In is helping':'Default is competitive'},
            {l:'Stores with Dialed-In',
              v:report.allLocs.filter(l=>report.results[l]&&report.results[l].hasDI).length+'/'+report.allLocs.length,
              c:'var(--amber)',sub:'calibrated stores'},
          ].map((k,i)=>div({key:i,style:{flex:'1 1 160px',background:'var(--surf2)',
            border:'.5px solid var(--bdr)',borderRadius:'var(--rl)',padding:'10px 14px'}},
            div({style:{fontSize:'8px',color:'var(--text3)',fontWeight:600,
              textTransform:'uppercase',letterSpacing:'.5px',marginBottom:3}},[k.l]),
            div({style:{fontFamily:'var(--mono)',fontWeight:800,fontSize:'18px',color:k.c}},[k.v]),
            div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},[k.sub])
          ))
        ),
        // Legend
        div({style:{fontSize:'9px',color:'var(--text3)',padding:'5px 10px',
          background:'var(--surf2)',borderRadius:'var(--r)',marginBottom:12,
          display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}},
          span({style:{fontWeight:600}},'Reading this report:'),
          span(null,'DI MAPE = accuracy forcing Dialed-In DOW · Default MAPE = accuracy forcing uncalibrated DOW · Improvement = how many MAPE points better DI is · Green = calibration is helping · Both forced regardless of current model assignment')
        ),
        // N/A banner — shows when stores lack calibration data.
        (()=>{
          const naCount=report.allLocs.filter(l=>report.results[l]&&report.results[l].notApplicable).length;
          if(naCount===0) return null;
          return div({style:{fontSize:'9.5px',padding:'8px 12px',marginBottom:12,
            background:'rgba(96,165,250,.08)',border:'.5px solid rgba(96,165,250,.3)',
            borderRadius:'var(--r)',color:'var(--text2)'}},
            naCount===report.allLocs.length
              ? '⊘ No stores have Dialed-In calibration data — run Dialed-In Calibration for your stores first, then re-run this comparison.'
              : naCount+' of '+report.allLocs.length+' stores show N/A — no DI calibration data found. Run Dialed-In Calibration to generate comparison data.'
          );
        })(),
        // Group tables
        ...getGroups().map(([groupName,locs])=>{
          const gLocs=(locs||[]).filter(l=>report.allLocs.includes(l));
          if(!gLocs.length) return null;
          const gDI=gLocs.map(l=>report.results[l]&&report.results[l].mapeDI).filter(v=>v!=null);
          const gBase=gLocs.map(l=>report.results[l]&&report.results[l].mapeBase).filter(v=>v!=null);
          const gAvgDI=gDI.length?+(gDI.reduce((a,v)=>a+v,0)/gDI.length).toFixed(1):null;
          const gAvgBase=gBase.length?+(gBase.reduce((a,v)=>a+v,0)/gBase.length).toFixed(1):null;
          const gImprove=gAvgDI!=null&&gAvgBase!=null?+(gAvgBase-gAvgDI).toFixed(1):null;
          return div({key:groupName,className:'pvsa-group',style:{marginBottom:20}},
            div({style:{display:'flex',alignItems:'center',gap:8,
              borderBottom:'1px solid var(--bdr2)',paddingBottom:4,marginBottom:4}},
              div({style:{fontWeight:700,fontSize:'11px',color:'var(--amber)'}},[groupName]),
              gImprove!=null&&div({style:{fontSize:'9px',fontWeight:600,padding:'1px 8px',borderRadius:10,
                background:gImprove>0?'rgba(16,185,129,.1)':'rgba(239,68,68,.1)',
                color:gImprove>0?'#10b981':'var(--crit)',border:'.5px solid '+(gImprove>0?'rgba(16,185,129,.3)':'rgba(239,68,68,.3)')}},
                'Group improvement: '+(gImprove>0?'+':'')+gImprove.toFixed(2)+'%')
            ),
            tbl({style:{width:'100%',borderCollapse:'collapse',fontSize:'10px'}},
              h('thead',null,tr(null,
                th({style:{...TH,textAlign:'left',minWidth:140}},'Location'),
                th({style:{...TH,textAlign:'right'}},'Has DI'),
                th({style:{...TH,textAlign:'right'}},'DI MAPE'),
                th({style:{...TH,textAlign:'right'}},'Default MAPE'),
                th({style:{...TH,textAlign:'right'}},'Improvement'),
                th({style:{...TH,textAlign:'right'}},'Wk Actual'),
                th({style:{...TH,textAlign:'right'}},'DI Fcst'),
                th({style:{...TH,textAlign:'right'}},'Default Fcst'),
                th({style:{...TH,textAlign:'right',minWidth:160}},'Verdict')
              )),
              h('tbody',null,
                ...gLocs.map(loc=>{
                  const r=report.results[loc]; if(!r) return null;
                  const name=sName(loc);
                  const impColor=r.improvement==null?'var(--text3)':r.improvement>0?'#10b981':r.improvement<0?'var(--crit)':'#94a3b8';
                  return tr({key:loc,style:{borderBottom:'.5px solid var(--bdr)'}},
                    td({style:{padding:'4px 8px',fontWeight:600}},[name]),
                    td({style:{padding:'4px 8px',textAlign:'center'}},[
                      r.hasDI?span({style:{color:'#10b981',fontWeight:700}},'✓ Yes'):
                               span({style:{color:'var(--crit)'}},'— No')
                    ]),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:mapeColor(r.mapeDI)}},[r.mapeDI!=null?r.mapeDI.toFixed(2)+'%':'—']),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:mapeColor(r.mapeBase)}},[r.mapeBase!=null?r.mapeBase.toFixed(2)+'%':'—']),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,color:impColor}},
                      [r.improvement!=null?(r.improvement>0?'+':'')+r.improvement.toFixed(2)+'%':'—']),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)'}},[r.wkAct>0?f$(r.wkAct):'—']),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:mapeColor(r.mapeDI)}},[r.wkFcDI>0?f$(r.wkFcDI):'—']),
                    td({style:{padding:'4px 8px',textAlign:'right',fontFamily:'var(--mono)',color:'var(--text3)'}},[r.wkFcBase>0?f$(r.wkFcBase):'—']),
                    td({style:{padding:'4px 8px',fontSize:'9px',color:impColor,fontWeight:600}},[r.verdict])
                  );
                }),
                // Group total row
                tr({style:{background:'rgba(245,158,11,.06)',borderTop:'1px solid var(--bdr)',fontWeight:700}},
                  td({style:{padding:'5px 8px',color:'var(--amber)'}},[groupName+' Total']),
                  td({style:{padding:'5px 8px',textAlign:'center',fontSize:'9px',color:'var(--text3)'}},
                    [gLocs.filter(l=>report.results[l]&&report.results[l].hasDI).length+'/'+gLocs.length+' calibrated']),
                  td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:mapeColor(gAvgDI)}},[gAvgDI!=null?gAvgDI.toFixed(2)+'%':'—']),
                  td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',color:mapeColor(gAvgBase)}},[gAvgBase!=null?gAvgBase.toFixed(2)+'%':'—']),
                  td({style:{padding:'5px 8px',textAlign:'right',fontFamily:'var(--mono)',fontWeight:700,
                    color:gImprove!=null?(gImprove>0?'#10b981':gImprove<0?'var(--crit)':'#94a3b8'):'var(--text3)'}},
                    [gImprove!=null?(gImprove>0?'+':'')+gImprove.toFixed(2)+'%':'—']),
                  td({colSpan:4,style:{padding:'5px 8px',textAlign:'center',fontSize:'9px',
                    color:gImprove!=null?(gImprove>0?'#10b981':'var(--crit)'):'var(--text3)'}},
                    [gImprove!=null?(gImprove>0?'Calibration is helping this group':'Consider recalibrating'):'No data'])
                )
              )
            )
          );
        })
      )
    )
  );
}

// ── Monthly Targets Email Report ──────────────────────────────────────────────
// Computes per-store actuals from loaded ds for a given year/month.
// Returns { byLoc, minDate, maxDate, days } where byLoc[loc] = {sales,crewLaborPct,tpph,
//   fobBasePct,fobTotalPct,fobTargetPct,discCoupPct,compWastePct,rawWastePct,condimentPct,
//   empFoodPct,statLossPct,unexDiffPct,paperCostPct,opSupplyActual}
// Feeds the SCHEDULED EMAILED Monthly Targets report — was manual-upload-only with zero
// auto fallback (cleanup-backlog.md Class 2, 2026-08-06): labor/sales/TPPH only summed
// ds.laborRows, gap-filled only from ds.schedRows (LifeLenz auto sync — found unreliable
// this session, see DI Calibration precedent: 2/7 real-overlap days showed genuine
// corruption, a non-null garbage value a presence-check wouldn't catch); FOB read ONLY
// ds.fobRows with no auto qsr_fob fallback at all. Since a wrong figure here goes out the
// door in an actual email (not just an in-app view), routed both through the app's
// established, already-verified auto-first resolvers instead of hand-rolled priority
// chains: metric-source.js's metricSeries for sales/laborPct/tpph (day-by-day auto-first,
// summed to a Σ$/Σ$ month total — never averages a % directly), and eom-inventory.js's
// fobSnapshotByStore for FOB (the same dollar-weighted MTD-snapshot read the EOM
// Dashboard/One-Pager/AAG all already use). Manual rows still win outright whenever they
// explicitly cover a (loc, month) — auto only fills what manual doesn't.
function computeMonthActuals(ds, year, month) {
  const monthStart = new Date(year, month - 1, 1);
  const monthEnd = new Date(year, month, 0);   // last day of the month
  const range = { s: monthStart, e: monthEnd };
  const period = `${year}-${String(month).padStart(2, '0')}`;
  const dates = new Set();

  // Manual FOB Report upload — explicit per-(loc,month) coverage wins outright over auto.
  // Sales-weighted across every FOB breakdown line the Ops Report parser produces directly as
  // a % column (parsers/index.js) — same dollar-weight-then-divide discipline as baseFoodDol/
  // totalFoodDol below, extended to the rest of the Patch Sheet's METRICS list (owner-reported
  // 2026-10-03: most actual columns on the Patch Sheet were blank because computeMonthActuals
  // only ever computed 4 of the ~13 real fields — this closes that gap for the manual-upload
  // half; the qsr_fob auto-fallback half is extended symmetrically below via fobSnapshotByStore).
  const manualFob = {};
  (ds && ds.fobRows || []).forEach(r => {
    if (!r.date || !r.loc) return;
    const d = r.date instanceof Date ? r.date : new Date(r.date);
    if (d.getFullYear() !== year || d.getMonth() + 1 !== month) return;
    const k = String(r.loc);
    if (!manualFob[k]) manualFob[k] = { sales: 0, baseFoodDol: 0, totalFoodDol: 0, fobDol: 0,
      discCoupDol: 0, compWasteDol: 0, rawWasteDol: 0, condimentDol: 0, empFoodDol: 0,
      statLossDol: 0, unexDiffDol: 0, paperCostDol: 0 };
    const s = r.sales || 0;
    manualFob[k].sales += s;
    manualFob[k].baseFoodDol += (r.baseFoodPct || 0) * s;
    // #222 "check while in there": `|| 0` looks like it could silently zero-fill a
    // missing P&L figure into the denominator. Measured, not assumed: it can't — the
    // Ops Report parser (parsers/index.js) already coerces a missing "P & L Food Cost %"
    // column to 0 at ingestion (parseFloat(...)||0, not ||null like salesVsLY gets), so
    // r.pLFoodPct on a manual row is never actually null by the time it reaches here;
    // this `|| 0` is dead code against today's data path, not a live bug. The real gap —
    // "missing" and "genuinely reported 0%" are indistinguishable once parsed — lives
    // upstream in that parser default and would need its own decision (it affects every
    // other manual pLFoodPct reader too, e.g. store-dash.js/labor-tools.js), not a
    // one-line fix bundled into this issue.
    manualFob[k].totalFoodDol += (r.pLFoodPct || 0) * s;
    manualFob[k].fobDol        += (r.fobPct || 0) * s;
    manualFob[k].discCoupDol   += (r.discCoupon || 0) * s;
    manualFob[k].compWasteDol  += (r.compWaste || 0) * s;
    manualFob[k].rawWasteDol   += (r.rawWaste || 0) * s;
    manualFob[k].condimentDol  += (r.condiment || 0) * s;
    manualFob[k].empFoodDol    += (r.empMeal || 0) * s;
    manualFob[k].statLossDol   += (r.statVar || 0) * s;
    manualFob[k].unexDiffDol   += (r.unexplained || 0) * s;
    manualFob[k].paperCostDol  += (r.pLPaperPct || 0) * s;
  });
  // Auto qsr_fob fallback — the same dollar-weighted MTD-snapshot read used everywhere
  // else in the app (EOM Dashboard, One-Pager, AAG FOB tiles). qsr_fob.loc is always
  // zero-padded 7-char NSN at the DB level, so fobSnapshotByStore's keys inherit that
  // padding — remap through unpad so they match DEFAULT_TARGETS/manualFob's unpadded keys
  // (else every store gets a ghost duplicate entry under its padded loc — 2026-08-06,
  // same bug class found + fixed in eom-dashboard.js's allRows and sage.js's FOB ranking).
  const autoFobRaw = fobSnapshotByStore(ds && ds.qsrFobRows || [], period);
  const autoFob = {}; for (const k in autoFobRaw) autoFob[String(parseInt(k, 10))] = autoFobRaw[k];

  // Op Supply $ actual — Σ the month's daily eBOS op-supplies purchases, same auto source
  // review-engine.js's `opSupplies` KPI already uses (dispatch #99/Notes 32 #4, owner-
  // confirmed "Op supplies we actually already have through the ebos pull"). No manual-upload
  // override exists for this field anywhere else in the app; match that established precedent
  // rather than invent a new one-off override policy here.
  const ebosSupplyByLoc = {};
  (ds && ds.ebosRows || []).forEach(r => {
    if (!r.date || !r.loc) return;
    const d = r.date instanceof Date ? r.date : new Date(r.date);
    if (d.getFullYear() !== year || d.getMonth() + 1 !== month) return;
    const k = String(r.loc);
    ebosSupplyByLoc[k] = (ebosSupplyByLoc[k] || 0) + (r.opsPurchases || 0);
  });

  const allLocs = new Set([...Object.keys(DEFAULT_TARGETS), ...Object.keys(manualFob), ...Object.keys(autoFob)]);
  const byLoc = {};
  allLocs.forEach(loc => {
    // Sales/Labor%/TPPH — per-day auto-first (manual laborRows → DAR → …), summed across
    // the month. Never averages a daily % directly — sums $ then divides (Σ$/Σ$).
    const salesSeries = metricSeries(ds, loc, range, 'sales');
    const laborSeries = metricSeries(ds, loc, range, 'laborPct');
    const tpphSeries = metricSeries(ds, loc, range, 'tpph');
    let sales = 0, laborDol = 0, tpphNum = 0, tpphDen = 0;
    for (const dk in salesSeries) { sales += salesSeries[dk]; dates.add(dk); }
    for (const dk in laborSeries) { const s = salesSeries[dk] || 0; if (s > 0) laborDol += laborSeries[dk] * s; }
    for (const dk in tpphSeries) { const s = salesSeries[dk] || 0; if (s > 0 && tpphSeries[dk] > 0) { tpphNum += tpphSeries[dk] * s; tpphDen += s; } }

    const mFob = manualFob[loc];
    const aFob = autoFob[loc];
    const fobFromManual = !!(mFob && mFob.sales > 0);
    const fobSales = fobFromManual ? mFob.sales : (aFob ? aFob.sales : 0);
    // Each FOB breakdown line: manual upload wins outright when it explicitly covers this
    // (loc, month) — same precedence baseFoodPct/fobTotalPct already used, extended to every
    // other METRICS row the Patch Sheet shows. A field absent from BOTH sources stays null
    // (never a false 0) — owner-reported 2026-10-03: most actual columns were blank because
    // this function only ever computed 4 of the ~13 real fields; the rest fell through to "—"
    // not because the data didn't exist, but because it was never read.
    const fobPick = (manualDolKey, autoKey) =>
      fobFromManual ? (mFob[manualDolKey] != null ? mFob[manualDolKey] / mFob.sales : null)
                    : (aFob ? (aFob[autoKey] ?? null) : null);
    const fobBasePct   = fobPick('baseFoodDol',  'baseFoodPct');
    const fobTotalPct  = fobPick('totalFoodDol', 'pLFoodPct');
    const fobTargetPct = fobPick('fobDol',       'fobPct');
    const discCoupPct  = fobPick('discCoupDol',  'discCoupPct');
    const compWastePct = fobPick('compWasteDol', 'compWastePct');
    const rawWastePct  = fobPick('rawWasteDol',  'rawWastePct');
    const condimentPct = fobPick('condimentDol', 'condimentPct');
    const empFoodPct   = fobPick('empFoodDol',   'empFoodPct');
    const statLossPct  = fobPick('statLossDol',  'statLossPct');
    const unexDiffPct  = fobPick('unexDiffDol',  'unexDiffPct');
    const paperCostPct = fobPick('paperCostDol', 'pLPaperPct');
    const opSupplyActual = ebosSupplyByLoc[loc] ?? null;

    if (!(sales > 0) && !(fobSales > 0)) return;   // nothing for this store this month
    byLoc[loc] = {
      sales: sales || fobSales,
      crewLaborPct: sales > 0 ? laborDol / sales : null,
      tpph: tpphDen > 0 ? tpphNum / tpphDen : null,
      fobBasePct, fobTotalPct, fobTargetPct, discCoupPct, compWastePct, rawWastePct,
      condimentPct, empFoodPct, statLossPct, unexDiffPct, paperCostPct, opSupplyActual,
    };
  });

  const sortedDates = [...dates].sort();
  return { byLoc, minDate:sortedDates[0]||null, maxDate:sortedDates[sortedDates.length-1]||null, days:sortedDates.length };
}

// Rolls up a list of stores' actuals and targets into group-level weighted averages.
// Every metric's own denominator is the sales of only the stores that actually HAD a value
// for it — a store with no data for a field drops out of both numerator and denominator,
// never contributes a silent 0 against a denominator that still counts its sales. Without
// this, a group where no store yet has a real FOB actual on file reports a literal "0.00%"
// actual (not "—"), which a reader can't distinguish from a genuinely perfect food-cost month
// — reproduced live (owner-reported 2026-10-02, Robert Spencer patch sheet, September 2026).
function rollupGroup(locs, mt, actuals) {
  let tSales=0, aSales=0;
  let tCrewLaborN=0, tCrewLaborD=0, tBonusN=0, tBonusD=0, tFobBaseN=0, tFobBaseD=0, tFobTotalN=0, tFobTotalD=0, tTpphNum=0, tTpphDen=0;
  let aCrewLaborN=0, aCrewLaborD=0, aFobBaseN=0, aFobBaseD=0, aFobTotalN=0, aFobTotalD=0, aTpphNum=0, aTpphDen=0;

  locs.forEach(loc => {
    const t = mt[loc]||{};
    const a = (actuals&&actuals.byLoc&&actuals.byLoc[loc])||{};
    const ts = t.tProdSales||0;
    const as = a.sales||0;
    tSales += ts;
    aSales += as;
    if (ts > 0) {
      if (t.tCrewLabor!=null)  { tCrewLaborN += t.tCrewLabor*ts;  tCrewLaborD += ts; }
      if (t.tBonusLabor!=null) { tBonusN     += t.tBonusLabor*ts; tBonusD     += ts; }
      if (t.tFOBBase!=null)    { tFobBaseN   += t.tFOBBase*ts;    tFobBaseD   += ts; }
      if (t.tFOBTotal!=null)   { tFobTotalN  += t.tFOBTotal*ts;   tFobTotalD  += ts; }
      if (t.tTpph > 0) { tTpphNum += t.tTpph * ts; tTpphDen += ts; }
    }
    if (as > 0) {
      if (a.crewLaborPct!=null) { aCrewLaborN += a.crewLaborPct*as; aCrewLaborD += as; }
      if (a.fobBasePct!=null)   { aFobBaseN   += a.fobBasePct*as;   aFobBaseD   += as; }
      if (a.fobTotalPct!=null)  { aFobTotalN  += a.fobTotalPct*as;  aFobTotalD  += as; }
      if (a.tpph > 0) { aTpphNum += a.tpph * as; aTpphDen += as; }
    }
  });

  return {
    tSales, aSales,
    tCrewLabor:  tCrewLaborD > 0 ? tCrewLaborN / tCrewLaborD : null,
    tBonusLabor: tBonusD > 0 ? tBonusN / tBonusD : null,
    tFobBase:    tFobBaseD > 0 ? tFobBaseN / tFobBaseD : null,
    tFobTotal:   tFobTotalD > 0 ? tFobTotalN / tFobTotalD : null,
    tTpph:       tTpphDen > 0 ? tTpphNum / tTpphDen : null,
    aCrewLabor:  aCrewLaborD > 0 ? aCrewLaborN / aCrewLaborD : null,
    aFobBase:    aFobBaseD > 0 ? aFobBaseN / aFobBaseD : null,
    aFobTotal:   aFobTotalD > 0 ? aFobTotalN / aFobTotalD : null,
    aTpph:       aTpphDen > 0 ? aTpphNum / aTpphDen : null,
  };
}

function buildEmailReportHTML(mt, ds, settings, selPeriod) {
  const year = selPeriod?.year || new Date().getFullYear();
  const month = selPeriod?.month || (new Date().getMonth()+1);
  const periodName = new Date(year, month-1, 1).toLocaleDateString('en-US',{month:'long',year:'numeric'});
  const actuals = computeMonthActuals(ds, year, month);

  // Build data-coverage note
  let coverageNote = '';
  if (actuals.days > 0) {
    const daysInMonth = new Date(year, month, 0).getDate();
    const thruDate = actuals.maxDate
      ? new Date(actuals.maxDate+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'})
      : '';
    coverageNote = `Actuals: ${actuals.days} of ${daysInMonth} days (through ${thruDate})`;
  } else {
    coverageNote = 'Actuals: no session data loaded for this period';
  }

  const hasActuals = actuals.days > 0;

  const ops = settings.operators || {};
  const knownLocs = new Set(Object.keys(mt).filter(l=>l!=='__period'));

  // Group stores by operator — intersect with what's in mt
  const groups = Object.entries(ops).map(([opName, locs]) => ({
    opName,
    locs: locs.map(String).filter(l => knownLocs.has(l)),
  })).filter(g => g.locs.length > 0);

  // Any stores in mt not assigned to an operator group
  const assignedLocs = new Set(groups.flatMap(g => g.locs));
  const unassigned = [...knownLocs].filter(l => !assignedLocs.has(l));
  if (unassigned.length > 0) groups.push({ opName: 'Other', locs: unassigned });

  const f$ = v => v != null ? fmtCompact$(v) : '—';
  const fpct = v => v != null ? (v*100).toFixed(2)+'%' : '—';
  const fdelta = (a, t) => {
    if (a == null || t == null) return '—';
    const d = a - t;
    const sign = d >= 0 ? '+' : '';
    return sign + (d*100).toFixed(2)+'pp';
  };
  const deltaColor = (a, t, lowerBetter=false) => {
    if (a == null || t == null) return '#94a3b8';
    const better = lowerBetter ? a <= t : a >= t;
    const within = Math.abs(a - t) <= 0.005;
    if (within) return '#f59e0b';
    return better ? '#10b981' : '#ef4444';
  };

  const thStyle = 'background:#1e293b;color:#94a3b8;font-size:10px;font-weight:700;padding:5px 8px;text-align:center;border-right:1px solid #334155;';
  const thLStyle = thStyle + 'text-align:left;';
  const tdStyle = 'font-size:11px;padding:4px 8px;border-right:1px solid #1e293b;border-bottom:1px solid #1e293b;';
  const tdRStyle = tdStyle + 'text-align:right;font-family:monospace;';
  const rollStyle = 'background:#0f172a;font-weight:700;';

  let groupsHTML = '';
  let districtLocs = [];

  groups.forEach(({opName, locs}) => {
    districtLocs = districtLocs.concat(locs);
    const rollup = rollupGroup(locs, mt, actuals);

    const storeRows = locs.map(loc => {
      const t = mt[loc]||{};
      const a = (actuals.byLoc&&actuals.byLoc[loc])||{};
      const hasSales = a.sales > 0;
      const stName = (settings.storeNames&&settings.storeNames[loc]) || '#'+loc;

      const tSalesMTD = t.tProdSales
        ? t.tProdSales * (actuals.days / new Date(year, month, 0).getDate())
        : null;

      return `<tr>
        <td style="${tdStyle}white-space:nowrap">${esc(stName)} <span style="color:#64748b;font-size:9px">(${loc})</span></td>
        <td style="${tdRStyle}">${f$(t.tProdSales)}</td>
        ${hasActuals ? `<td style="${tdRStyle}color:${hasSales?'#e2e8f0':'#475569'}">${hasSales?f$(a.sales):'—'}</td>` : ''}
        <td style="${tdRStyle}">${fpct(t.tCrewLabor)}</td>
        ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(a.crewLaborPct,t.tCrewLabor,true)}">${fdelta(a.crewLaborPct,t.tCrewLabor)}</td>` : ''}
        <td style="${tdRStyle}">${fpct(t.tFOBBase)}</td>
        ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(a.fobBasePct,t.tFOBBase,true)}">${fdelta(a.fobBasePct,t.tFOBBase)}</td>` : ''}
        <td style="${tdRStyle}">${fpct(t.tFOBTotal)}</td>
        ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(a.fobTotalPct,t.tFOBTotal,true)}">${fdelta(a.fobTotalPct,t.tFOBTotal)}</td>` : ''}
        <td style="${tdRStyle}">${t.tTpph ? t.tTpph.toFixed(2) : '—'}</td>
        ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(a.tpph,t.tTpph,false)}">${a.tpph!=null&&t.tTpph?((a.tpph-t.tTpph)>=0?'+':'')+((a.tpph-t.tTpph).toFixed(2)):'—'}</td>` : ''}
      </tr>`;
    }).join('');

    const rollupRow = `<tr style="${rollStyle}">
      <td style="${tdStyle}font-weight:700;color:#f59e0b">GROUP TOTAL — ${esc(opName)}</td>
      <td style="${tdRStyle}color:#f59e0b">${f$(rollup.tSales)}</td>
      ${hasActuals ? `<td style="${tdRStyle}color:#60a5fa">${rollup.aSales>0?f$(rollup.aSales):'—'}</td>` : ''}
      <td style="${tdRStyle}color:#f59e0b">${fpct(rollup.tCrewLabor)}</td>
      ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(rollup.aCrewLabor,rollup.tCrewLabor,true)}">${fdelta(rollup.aCrewLabor,rollup.tCrewLabor)}</td>` : ''}
      <td style="${tdRStyle}color:#f59e0b">${fpct(rollup.tFobBase)}</td>
      ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(rollup.aFobBase,rollup.tFobBase,true)}">${fdelta(rollup.aFobBase,rollup.tFobBase)}</td>` : ''}
      <td style="${tdRStyle}color:#f59e0b">${fpct(rollup.tFobTotal)}</td>
      ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(rollup.aFobTotal,rollup.tFobTotal,true)}">${fdelta(rollup.aFobTotal,rollup.tFobTotal)}</td>` : ''}
      <td style="${tdRStyle}color:#f59e0b">${rollup.tTpph!=null?rollup.tTpph.toFixed(2):'—'}</td>
      ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(rollup.aTpph,rollup.tTpph,false)}">${rollup.aTpph!=null&&rollup.tTpph!=null?((rollup.aTpph-rollup.tTpph>=0)?'+':'')+((rollup.aTpph-rollup.tTpph).toFixed(2)):'—'}</td>` : ''}
    </tr>`;

    const colspanSales = hasActuals ? 2 : 1;
    const colspanPct   = hasActuals ? 2 : 1;

    groupsHTML += `
    <tr style="background:#1e293b">
      <td colspan="100%" style="padding:8px 12px;font-size:11px;font-weight:700;color:#94a3b8;letter-spacing:.5px;text-transform:uppercase">
        ${esc(opName)}
      </td>
    </tr>
    ${storeRows}
    ${rollupRow}
    <tr><td colspan="100%" style="height:8px;background:#0f172a"></td></tr>`;
  });

  // District total
  const distRollup = rollupGroup(districtLocs, mt, actuals);
  const districtRow = `<tr style="background:#172554;font-weight:800">
    <td style="${tdStyle}font-weight:800;color:#93c5fd;font-size:12px">DISTRICT TOTAL</td>
    <td style="${tdRStyle}color:#93c5fd;font-size:12px">${f$(distRollup.tSales)}</td>
    ${hasActuals ? `<td style="${tdRStyle}color:#60a5fa;font-size:12px">${distRollup.aSales>0?f$(distRollup.aSales):'—'}</td>` : ''}
    <td style="${tdRStyle}color:#93c5fd">${fpct(distRollup.tCrewLabor)}</td>
    ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(distRollup.aCrewLabor,distRollup.tCrewLabor,true)}">${fdelta(distRollup.aCrewLabor,distRollup.tCrewLabor)}</td>` : ''}
    <td style="${tdRStyle}color:#93c5fd">${fpct(distRollup.tFobBase)}</td>
    ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(distRollup.aFobBase,distRollup.tFobBase,true)}">${fdelta(distRollup.aFobBase,distRollup.tFobBase)}</td>` : ''}
    <td style="${tdRStyle}color:#93c5fd">${fpct(distRollup.tFobTotal)}</td>
    ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(distRollup.aFobTotal,distRollup.tFobTotal,true)}">${fdelta(distRollup.aFobTotal,distRollup.tFobTotal)}</td>` : ''}
    <td style="${tdRStyle}color:#93c5fd">${distRollup.tTpph!=null?distRollup.tTpph.toFixed(2):'—'}</td>
    ${hasActuals ? `<td style="${tdRStyle}color:${deltaColor(distRollup.aTpph,distRollup.tTpph,false)}">${distRollup.aTpph!=null&&distRollup.tTpph!=null?((distRollup.aTpph-distRollup.tTpph>=0)?'+':'')+(distRollup.aTpph-distRollup.tTpph).toFixed(2):'—'}</td>` : ''}
  </tr>`;

  const hdrCols = hasActuals
    ? `<th style="${thLStyle}min-width:160px">Store</th>
       <th colspan="2" style="${thStyle}min-width:100px">Sales $</th>
       <th colspan="2" style="${thStyle}">Crew Labor %</th>
       <th colspan="2" style="${thStyle}">Base Food %</th>
       <th colspan="2" style="${thStyle}">Total Food %</th>
       <th colspan="2" style="${thStyle}">TPPH</th>`
    : `<th style="${thLStyle}min-width:160px">Store</th>
       <th style="${thStyle}">Sales $</th>
       <th style="${thStyle}">Crew Labor %</th>
       <th style="${thStyle}">Base Food %</th>
       <th style="${thStyle}">Total Food %</th>
       <th style="${thStyle}">TPPH</th>`;

  const subHdrCols = hasActuals
    ? `<tr style="background:#0f172a">
        <th style="${thStyle}"></th>
        <th style="${thStyle}color:#60a5fa">Target</th><th style="${thStyle}color:#34d399">Actual MTD</th>
        <th style="${thStyle}color:#60a5fa">Target</th><th style="${thStyle}color:#e2e8f0">vs Tgt</th>
        <th style="${thStyle}color:#60a5fa">Target</th><th style="${thStyle}color:#e2e8f0">vs Tgt</th>
        <th style="${thStyle}color:#60a5fa">Target</th><th style="${thStyle}color:#e2e8f0">vs Tgt</th>
        <th style="${thStyle}color:#60a5fa">Target</th><th style="${thStyle}color:#e2e8f0">vs Tgt</th>
      </tr>`
    : '';

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<title>${periodName} Monthly Targets — Meridian</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;background:#0a0f1e;color:#e2e8f0;margin:0;padding:20px;}
  h1{font-size:18px;color:#f8fafc;margin:0 0 4px}
  .sub{font-size:12px;color:#64748b;margin-bottom:16px}
  table{border-collapse:collapse;width:100%;margin-bottom:24px}
  @media print{body{background:#fff;color:#000}th{background:#e2e8f0!important;color:#000!important}td{border-color:#cbd5e1!important}}
</style>
</head><body>
<h1>📊 ${periodName} — Monthly Targets Report</h1>
<div class="sub">Generated by Meridian · ${new Date().toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric'})} · ${coverageNote}</div>
<table>
  <thead>
    <tr>${hdrCols}</tr>
    ${subHdrCols}
  </thead>
  <tbody>
    ${groupsHTML}
    ${districtRow}
  </tbody>
</table>
<div style="font-size:10px;color:#475569;margin-top:8px">
  All % targets are weighted by projected store sales (tProdSales). Actuals weighted by actual sales for the period.
  Variance shown as percentage-point difference vs target. Green = at/above target (or at/below for cost metrics).
</div>
</body></html>`;
}

// ── Monthly Projections Panel ─────────────────────────────────────────────────
// kind drives the in-app editor's input<->stored-value conversion (owner request 2026-11-03,
// task #62 -- same convention yearly-projections.js's EditableTargetCell already uses for the
// Yearly Targets editor). 'pct' fields are stored as fractions but typed as a plain percent;
// 'sec'/'num'/'dollar' fields are stored and typed in the same unit.
const PROJ_FIELDS = [
  {g:'Sales & Labor', key:'tProdSales',   l:'Sales $',    fmt:v=>v!=null?v.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2}):'—', dollar:true, kind:'dollar'},
  {g:'Sales & Labor', key:'tCrewLabor',   l:'Crew Labor', fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Sales & Labor', key:'tBonusLabor',  l:'Bonus Cr',   fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Sales & Labor', key:'tTpph',        l:'TPPH',       fmt:v=>v!=null?v.toFixed(2):'—', kind:'num'},
  // Service targets (#40) — already carried per-store in DEFAULT_TARGETS/monthly_targets
  // (tOepe/tKvst/tKvsu/tR2p) but were never surfaced in this grid. rollupProj is fully
  // generic (sales-weighted avg for anything but tProdSales/tOpSupply) so no rollup change.
  {g:'Service',       key:'tOepe',        l:'OEPE',       fmt:v=>v!=null?v.toFixed(1)+'s':'—', kind:'sec'},
  {g:'Service',       key:'tKvst',        l:'KVS Time',   fmt:v=>v!=null?v.toFixed(1)+'s':'—', kind:'sec'},
  {g:'Service',       key:'tKvsu',        l:'KVS Hlthy',  fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Service',       key:'tR2p',         l:'R2P',        fmt:v=>v!=null?v.toFixed(1)+'s':'—', kind:'sec'},
  {g:'Food Cost',     key:'tFOBBase',     l:'Base Food',  fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Food Cost',     key:'tDiscCoupPct', l:'Disc Coup',  fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Food Cost',     key:'tCompWaste',   l:'Comp Wst',   fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Food Cost',     key:'tRawWaste',    l:'Raw Wst',    fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Food Cost',     key:'tCondiment',   l:'Condmt',     fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Food Cost',     key:'tEmpFood',     l:'Emp Food',   fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Food Cost',     key:'tStatLoss',    l:'Stat Loss',  fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Food Cost',     key:'tUnex',        l:'Unex Diff',  fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Food Cost',     key:'tFOBTarget',   l:'FOB Tgt',    fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Food Cost',     key:'tFOBTotal',    l:'Total Food', fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  // Bonus Food Threshold (fob_bonus_base_pct) -- saved to monthly_targets (dispatch #164) but
  // never surfaced in this grid until the owner asked for it directly (2026-10-02), specifically
  // so it could be toggled off again -- see showProjBonusFood below.
  {g:'Food Cost',     key:'tFOBBonusBase',l:'Bonus Food Thresh', fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Other Costs',   key:'tPaperCost',   l:'Paper',      fmt:v=>v!=null?(v*100).toFixed(2)+'%':'—', kind:'pct'},
  {g:'Other Costs',   key:'tOpSupply',    l:'Op Supply',  fmt:v=>v!=null?'$'+(v||0).toLocaleString():'—', dollar:true, kind:'dollar'},
];
const _projToEditValue = (kind, v) => v == null ? '' : kind === 'pct' ? String(+(v * 100).toFixed(4)) : String(v);
const _projFromEditValue = (kind, s) => {
  const n = parseFloat(s);
  if (Number.isNaN(n)) return null;
  return kind === 'pct' ? n / 100 : n;
};

// Click-to-edit cell for the Monthly Projections grid (owner request 2026-11-03, task #62: "in-
// app Monthly Targets editor"). Same click->input->commit-on-blur/Enter->Escape-cancels shape as
// yearly-projections.js's EditableTargetCell / labor-allocation.js's TargetTpphCell, so the whole
// app has one click-to-edit convention. Flat-view rows only -- grouped rollup rows stay read-only
// (they're sums/averages across stores, not a single store's real row).
//
// `suggestion` (task #80): the owner's own ported forecast models' output for this store/period
// -- a generic { value, reviewFlag?, tooltip } shape so both Phase 1 (tProdSales, Level+damped-
// Momentum+shrink-to-fleet) and Phase 2 (tCrewLabor/tTpph, the simpler recency-weighted blend)
// render through the same badge. A SUGGESTED default only, never auto-applied -- clicking it
// fills the normal edit flow (same onSave path a hand-typed value takes) rather than writing
// silently, so every value in this column is either a real approved number or a value the owner
// explicitly accepted.
function EditableProjCell({loc, field, value, tdStyle, onSave, suggestion, disabled, disabledTitle}) {
  const {useState} = React;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const suggestionTolerance = field.kind === 'pct' ? 0.001 : field.kind === 'dollar' ? 1 : 0.05;
  const hasSuggestion = suggestion && typeof suggestion.value === 'number' &&
    !(typeof value === 'number' && Math.abs(value - suggestion.value) < suggestionTolerance);
  if (!editing) {
    // Projection/Targets ownership (owner request 2026-11-07) -- a non-owner sees the value
    // read-only (no click-to-edit, no suggestion-accept shortcut), same zone as Projections
    // lock/edit and Smart Targets Apply-as-Official.
    return h('td', {
      style: {...tdStyle, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? .75 : 1},
      title: disabled ? disabledTitle : 'Click to set ' + field.l + ' for this store',
      onClick: disabled ? undefined : () => { setDraft(_projToEditValue(field.kind, value)); setEditing(true); },
    },
      field.fmt(value),
      hasSuggestion && div({style:{marginTop:2,fontSize:8,fontWeight:400,
        color: suggestion.reviewFlag ? '#f59e0b' : 'var(--text3)', whiteSpace:'nowrap'},
        title: disabled ? disabledTitle : (suggestion.tooltip || 'Owner forecast model. Click to accept.'),
        onClick: disabled ? undefined : e => { e.stopPropagation();
          const decimals = field.kind === 'dollar' ? 2 : field.kind === 'pct' ? 6 : 2;
          const mult = 10 ** decimals;
          onSave(loc, field.key, Math.round(suggestion.value * mult) / mult); }},
        (suggestion.reviewFlag ? '⚠ ' : '→ ') + 'Suggested ' + field.fmt(suggestion.value))
    );
  }
  const commit = () => {
    setEditing(false);
    if (draft === '') { onSave(loc, field.key, null); return; }
    const v = _projFromEditValue(field.kind, draft);
    if (v != null) onSave(loc, field.key, v);
  };
  return h('td', {style: {padding: '3px 6px', textAlign: 'right'}},
    h('input', {
      type: 'number', step: field.kind === 'pct' ? '0.01' : field.kind === 'sec' ? '0.1' : '0.01',
      autoFocus: true, value: draft,
      onChange: e => setDraft(e.target.value),
      onBlur: commit,
      onKeyDown: e => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setEditing(false); },
      style: {width: 64, fontSize: 11, fontFamily: 'var(--mono)', textAlign: 'right', background: 'var(--surf2)', border: '1px solid var(--amber)', borderRadius: 4, padding: '2px 4px'},
    }));
}

// Sales-weighted rollup of PROJ_FIELDS targets for a group of stores.
// tProdSales is summed; tOpSupply is summed (dollar, not ratio); all others are weighted by
// each store's tProdSales, with each field's OWN denominator — a store missing a given field
// drops out of that field's numerator and denominator alike, rather than diluting the group
// average against a denominator that still counts its sales (same bug class fixed in
// rollActuals/rollupGroup above, applied here for the same reason even though target rows are
// usually complete).
function rollupProj(groupLocs, mt) {
  let tSales = 0;
  const wt = {}, wd = {};
  let opSupplySum = null;
  PROJ_FIELDS.forEach(f => { if(f.key!=='tProdSales'&&f.key!=='tOpSupply'){ wt[f.key]=0; wd[f.key]=0; } });
  groupLocs.forEach(loc => {
    const t = mt[loc]||{};
    const s = t.tProdSales||0;
    tSales += s;
    if(t.tOpSupply!=null) opSupplySum=(opSupplySum||0)+t.tOpSupply;
    PROJ_FIELDS.forEach(f => {
      if(f.key==='tProdSales'||f.key==='tOpSupply') return;
      if(s>0&&t[f.key]!=null){ wt[f.key]+=t[f.key]*s; wd[f.key]+=s; }
    });
  });
  const result = {tProdSales:tSales, tOpSupply:opSupplySum};
  PROJ_FIELDS.forEach(f => {
    if(f.key==='tProdSales'||f.key==='tOpSupply') return;
    result[f.key] = wd[f.key]>0 ? wt[f.key]/wd[f.key] : null;
  });
  return result;
}

// Generates a printable vertical-layout HTML report for one supervisor/operator group.
// Layout mirrors the Excel "patch sheet": metric rows × columns of
//   Next Month Target | Action Items | Current Month Actual | vs Curr Projection | Opportunity $
// Group rollup appears first, then individual store sections below.
function buildGroupSheetHTML(groupName, groupLocs, mt_next, mt_curr, actuals, nextPeriod, currPeriod, asOfDate, storeMap) {
  const nextLabel = nextPeriod
    ? new Date(nextPeriod.year, nextPeriod.month-1, 1).toLocaleDateString('en-US',{month:'long',year:'numeric'})
    : 'Target';
  const currLabel = currPeriod
    ? new Date(currPeriod.year, currPeriod.month-1, 1).toLocaleDateString('en-US',{month:'long',year:'numeric'})
    : 'Current';

  const METRICS = [
    {key:'tProdSales',   label:'Sales Projection',       type:'sales',  lowerBetter:false},
    {key:'tCrewLabor',   label:'Crew Labor %',           type:'pct',    lowerBetter:true},
    {key:'tBonusLabor',  label:'Bonus Crew Labor %',     type:'pct',    lowerBetter:true},
    {key:'tTpph',        label:'TPPH Target',            type:'tpph',   lowerBetter:false},
    {key:'tFOBBase',     label:'Base Food %',            type:'pct',    lowerBetter:true},
    {key:'tDiscCoupPct', label:'Disc Coup %',            type:'pct',    lowerBetter:true},
    {key:'tCompWaste',   label:'Comp Waste %',           type:'pct',    lowerBetter:true},
    {key:'tRawWaste',    label:'Raw Waste %',            type:'pct',    lowerBetter:true},
    {key:'tCondiment',   label:'Condiment %',            type:'pct',    lowerBetter:true},
    {key:'tEmpFood',     label:'Emp Food %',             type:'pct',    lowerBetter:true},
    {key:'tStatLoss',    label:'Stat Loss %',            type:'pct',    lowerBetter:true},
    {key:'tUnex',        label:'Unex Diff %',            type:'pct',    lowerBetter:false},
    {key:'tFOBTarget',   label:'Food Over Base Target',  type:'pct',    lowerBetter:true},
    {key:'tFOBTotal',    label:'Total Food Cost %',      type:'pct',    lowerBetter:true},
    {key:'tPaperCost',   label:'P & L Paper Cost %',     type:'pct',    lowerBetter:true},
    {key:'tOpSupply',    label:'Op Supply Target',       type:'dollar', lowerBetter:true},
  ];

  // Maps target keys to corresponding keys in the actuals object (from computeMonthActuals)
  // tBonusLabor has no entry — Bonus Crew Labor % is a business-policy figure with no
  // directly-measured actual anywhere in the app's data (same conclusion the Jan-Mar 2026
  // reconstruction's own template-derived tier reached) — "—" there is correct, not a gap.
  const ACTUAL_KEY = {
    tProdSales:   'sales',
    tCrewLabor:   'crewLaborPct',
    tTpph:        'tpph',
    tFOBBase:     'fobBasePct',
    tDiscCoupPct: 'discCoupPct',
    tCompWaste:   'compWastePct',
    tRawWaste:    'rawWastePct',
    tCondiment:   'condimentPct',
    tEmpFood:     'empFoodPct',
    tStatLoss:    'statLossPct',
    tUnex:        'unexDiffPct',
    tFOBTarget:   'fobTargetPct',
    tFOBTotal:    'fobTotalPct',
    tPaperCost:   'paperCostPct',
    tOpSupply:    'opSupplyActual',
  };

  const f$ = v => v==null?'—':'$'+Math.abs(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const fpct = v => v==null?'—':(v*100).toFixed(2)+'%';
  const fVal = (m, v) => {
    if(v==null) return '—';
    if(m.type==='sales'||m.type==='dollar') return f$(v);
    if(m.type==='pct') return fpct(v);
    if(m.type==='tpph') return v.toFixed(2);
    return '—';
  };

  // Opportunity $: how far actual is from the current-month projection
  const getOpp = (m, actual, targetCurr, actualSales) => {
    if(actual==null||targetCurr==null) return null;
    if(m.key==='tProdSales') return actual - targetCurr; // negative = below target
    if(m.type==='pct') return (targetCurr - actual) * (actualSales||0); // positive = saving
    if(m.type==='tpph') return actual - targetCurr;
    if(m.type==='dollar') return targetCurr - actual; // positive = under budget
    return null;
  };

  const fOpp = (m, opp) => {
    if(opp==null) return '—';
    if(m.key==='tProdSales') return (opp>=0?'+':'-')+f$(Math.abs(opp))+(opp<0?' To Target':' Above');
    if(m.type==='pct'||m.type==='dollar') return (opp>=0?'+':'-')+f$(Math.abs(opp));
    if(m.type==='tpph') return (opp>=0?'+':'')+opp.toFixed(2);
    return '—';
  };

  const oppColor = (m, opp) => {
    if(opp==null) return '#94a3b8';
    if(m.key==='tProdSales') return opp>=0?'#10b981':'#ef4444';
    const good = m.lowerBetter ? opp>0 : opp>0;
    return opp>0?'#10b981':opp<0?'#ef4444':'#f59e0b';
  };

  // Sales-weighted rollup of actual metrics for a set of locs.
  // Each metric's own denominator is the sales of ONLY the stores that actually reported a
  // value for it — not total group sales. A store with no FOB upload for the period must
  // drop out of both the numerator AND denominator for fobBasePct/fobTotalPct, never fall
  // through as 0*sales in the numerator against a denominator that still counts its sales.
  // That `||0` pattern is exactly what produced a literal "0.00%" (not "—") for Base Food %
  // with a group-wide actual of 0, when really no store had any actual on file yet — owner-
  // reported 2026-10-02, reproduced on the real Robert Spencer patch sheet (September 2026).
  // Every actuals field computeMonthActuals can produce, rolled up the same sales-weighted-
  // average way (matching rollupProj's own convention for the TARGET side, including
  // opSupplyActual — a $ figure, but rolled the same way its target counterpart tOpSupply
  // already is, for consistency rather than introducing a second rollup convention here).
  const ROLL_ACTUAL_FIELDS = ['crewLaborPct','tpph','fobBasePct','fobTotalPct','fobTargetPct',
    'discCoupPct','compWastePct','rawWastePct','condimentPct','empFoodPct','statLossPct',
    'unexDiffPct','paperCostPct','opSupplyActual'];
  const rollActuals = (locs) => {
    let s = 0;
    const num = {}, den = {};
    ROLL_ACTUAL_FIELDS.forEach(f => { num[f] = 0; den[f] = 0; });
    locs.forEach(loc=>{
      const a=actuals?.byLoc?.[String(loc)]||{};
      const as=a.sales||0; s+=as;
      ROLL_ACTUAL_FIELDS.forEach(f => {
        const v = a[f];
        // tpph===0 is invalid (no real rate), same "not real data" treatment as null —
        // every other field here takes a genuine 0 at face value, only tpph needs the extra
        // guard (matches this function's own pre-existing tpph>0 check).
        if (v != null && (f !== 'tpph' || v > 0)) { num[f] += v * as; den[f] += as; }
      });
    });
    const result = { sales: s };
    ROLL_ACTUAL_FIELDS.forEach(f => { result[f] = den[f] > 0 ? num[f] / den[f] : null; });
    return result;
  };

  // CSS
  const thS = 'background:#1e293b;color:#60a5fa;font-weight:700;font-size:11px;padding:7px 10px;text-align:center;border:1px solid #334155;white-space:nowrap;';
  const tdLbl = 'background:#0f172a;color:#94a3b8;font-size:10px;font-weight:600;padding:5px 10px;text-align:left;border:1px solid #1e293b;min-width:160px;';
  const tdV = 'font-size:11px;padding:5px 10px;border:1px solid #1e293b;text-align:right;font-family:monospace;white-space:nowrap;';
  const tdNote = 'font-size:11px;padding:5px 10px;border:1px solid #1e293b;text-align:left;color:#334155;min-width:100px;';

  const buildSection = (name, isGroup, ntargets, ctargets, aData) => {
    const aSales = aData?.sales||0;
    const rowBg = k =>
      ['tCrewLabor','tBonusLabor','tTpph'].includes(k)   ? 'background:#1a2533;' :
      ['tFOBBase','tDiscCoupPct','tCompWaste','tRawWaste','tCondiment','tEmpFood','tStatLoss','tUnex','tFOBTarget','tFOBTotal'].includes(k) ? 'background:#1a2030;' :
      ['tPaperCost','tOpSupply'].includes(k)              ? 'background:#1a2528;' : '';

    const rows = METRICS.map(m => {
      const vN = ntargets?.[m.key]??null;
      const vC = ctargets?.[m.key]??null;
      const aKey = ACTUAL_KEY[m.key];
      const vA = aKey?(aData?.[aKey]??null):null;
      const opp = getOpp(m, vA, vC, aSales);
      const oc = oppColor(m, opp);
      return `<tr style="${rowBg(m.key)}">
        <td style="${tdLbl}">${m.label}</td>
        <td style="${tdV}color:#60a5fa">${fVal(m,vN)}</td>
        <td style="${tdNote}"></td>
        <td style="${tdV}color:${vA!=null?'#e2e8f0':'#475569'}">${fVal(m,vA)}</td>
        <td style="${tdV}color:#94a3b8">${fVal(m,vC)}</td>
        <td style="${tdV}color:${oc};font-weight:700">${fOpp(m,opp)}</td>
      </tr>`;
    }).join('');

    const hdrS = isGroup
      ? 'background:#172554;padding:9px 12px;font-weight:800;font-size:13px;color:#93c5fd;border:1px solid #1e3a8a;letter-spacing:.3px;'
      : 'background:#1e293b;padding:7px 12px;font-weight:700;font-size:11px;color:#cbd5e1;border:1px solid #334155;text-transform:uppercase;letter-spacing:.4px;';

    return `<tr><td colspan="6" style="${hdrS}">${esc(name)}</td></tr>${rows}<tr><td colspan="6" style="height:8px;background:#0a0f1e;border:none"></td></tr>`;
  };

  const grpNT = rollupProj(groupLocs, mt_next||{});
  const grpCT = mt_curr ? rollupProj(groupLocs, mt_curr) : null;
  const grpA  = rollActuals(groupLocs);

  let body = buildSection(`GROUP TOTAL — ${groupName}`, true, grpNT, grpCT, grpA);

  groupLocs.forEach(loc => {
    const nm = storeMap?.[String(loc)] ? `${storeMap[String(loc)]} (#${loc})` : `Store #${loc}`;
    body += buildSection(nm, false, mt_next?.[loc]||null, mt_curr?.[loc]||null, actuals?.byLoc?.[String(loc)]||null);
  });

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<title>${esc(groupName)} — ${nextLabel} Restaurant Projections</title>
<style>
  *{box-sizing:border-box}
  body{font-family:Arial,Helvetica,sans-serif;background:#0a0f1e;color:#e2e8f0;margin:0;padding:20px;max-width:940px}
  h1{font-size:22px;margin:0 0 3px;color:#f8fafc}
  .sub{font-size:11px;color:#64748b;margin-bottom:18px}
  table{border-collapse:collapse;width:100%}
  @media print{
    body{background:#fff;color:#000;padding:10px;max-width:none}
    *{color:#000!important;background:#fff!important;border-color:#ccc!important}
    tr{page-break-inside:avoid}
  }
</style>
</head><body>
<h1>🍟 ${esc(groupName)}</h1>
<div class="sub">${nextLabel} Restaurant Projections &nbsp;·&nbsp; Current Month: ${currLabel} &nbsp;·&nbsp; Results as of ${asOfDate} &nbsp;·&nbsp; Generated by Meridian</div>
<table>
  <thead>
    <tr>
      <th style="${thS}text-align:left;min-width:160px">Metric</th>
      <th style="${thS}min-width:130px">${nextLabel}<br><span style="font-weight:400;font-size:9px;color:#94a3b8">Target</span></th>
      <th style="${thS}min-width:110px">Action Items</th>
      <th style="${thS}min-width:120px">${currLabel}<br><span style="font-weight:400;font-size:9px;color:#94a3b8">Actual</span></th>
      <th style="${thS}min-width:120px">vs. ${currLabel}<br><span style="font-weight:400;font-size:9px;color:#94a3b8">Projection</span></th>
      <th style="${thS}min-width:110px">Opportunity&nbsp;$</th>
    </tr>
  </thead>
  <tbody>${body}</tbody>
</table>
<div style="font-size:9px;color:#475569;margin-top:10px">Opportunity $ = (${currLabel} Projection − Actual) × Actual Sales for % metrics. Green = favorable vs projection, Red = unfavorable. Sales shows actual vs monthly target. Metrics without actuals data show — in the Actual column.</div>
</body></html>`;
}

// Reusable: current-month actuals vs sales target (pace). Shown in both the
// Monthly Projections panel and the daily Projections view. Reuses
// computeMonthActuals() so the numbers match the printed patch sheet. Renders
// null when the target month has no actuals yet. `period` overrides the month
// otherwise derived from the targets' own _year/_month.
export function CurrentMonthPaceSection({ ds, stores, settings, mt, locs, groupView='flat', period: periodProp, fillHeight=false }) {
  const { useMemo, useState, useEffect } = React;
  // Base month = explicit prop → else the month of the most recent actual data →
  // else the current calendar month. So it self-detects the right month to show
  // regardless of which targets happen to be "loaded" in the panel.
  const latestActualMonth = useMemo(()=>{
    let max=null; const t=Date.now();
    const scan=arr=>(arr||[]).forEach(r=>{ if(!r||!r.date) return; const d=r.date instanceof Date?r.date:new Date(r.date); const ms=d.getTime(); if(!isNaN(ms)&&ms<=t&&(!max||ms>max)) max=d; });
    scan(ds&&ds.laborRows); scan(ds&&ds.fobRows); scan(ds&&ds.schedRows);
    return max ? {year:max.getFullYear(), month:max.getMonth()+1} : null;
  }, [ds&&ds.laborRows&&ds.laborRows.length, ds&&ds.fobRows&&ds.fobRows.length, ds&&ds.schedRows&&ds.schedRows.length]);
  const now = new Date();
  const base = periodProp || latestActualMonth || {year:now.getFullYear(), month:now.getMonth()+1};
  const [offset, setOffset] = useState(0);           // month stepper (‹ ›)
  // Owner-reported 2026-11-05: the page's own month dropdown said "Oct 2026" but this widget's
  // "Actuals vs Target" header said "November 2026" -- this stepper is a SEPARATE control from
  // the page-level period selector, and a prior click here left `offset` non-zero, which then
  // kept silently compounding with `base` on every later dropdown change (base+offset) instead
  // of resetting. Re-syncing offset to 0 whenever the page-level period actually changes makes
  // the dropdown always the ground truth this widget snaps back to -- "changing the dropdown
  // resolves it" becomes guaranteed behavior, not a coincidence of the exact click sequence.
  useEffect(()=>{ setOffset(0); }, [periodProp && periodProp.year, periodProp && periodProp.month]);
  const period = useMemo(()=>{ const idx = base.year*12 + (base.month-1) + offset; return { year: Math.floor(idx/12), month: (idx%12)+1 }; }, [base.year, base.month, offset]);

  // Targets for the shown month: use the passed mt when it IS that month, else load it.
  const mtIsThisMonth = useMemo(()=> !!(mt && Object.values(mt).some(t=>t&&t._year===period.year&&t._month===period.month)), [mt, period.year, period.month]);
  const [loadedMt, setLoadedMt] = useState(null);
  useEffect(()=>{
    if(mtIsThisMonth){ setLoadedMt(null); return; }
    let live=true; loadMonthlyTargets(period.year, period.month).then(m=>{ if(live) setLoadedMt(m||{}); });
    return ()=>{ live=false; };
  }, [period.year, period.month, mtIsThisMonth]);
  const effMt = mtIsThisMonth ? mt : (loadedMt||{});

  // Actuals coverage check + on-demand fetch for an out-of-window month (owner-reported
  // 2026-10-06, Pace to Target showing August as uniformly ~20-25% below target across EVERY
  // store — verified against a real August Operations Report: true district Product Sales
  // $8.76M vs this panel's own $6.98M). Root cause: ds.salesLedgerRows/qsrActSummaryRows are
  // both loaded with a fixed 60-day trailing window from TODAY (App.js's
  // loadSalesLedger(60)/_stQsrsoftActSummary(60)) — viewing a month further back than that
  // (stepping ‹ › past ~2 months) silently clips the month's early days out of the merged
  // aggregate below, while the header still shows "day 31 of 31" (the max date seen ANYWHERE
  // in the merged set, not per-store coverage) — so the gap read as real underperformance, not
  // a loading-window artifact. qsr_daily_activity_rollup itself (qsrActSummaryRows' real source)
  // was confirmed complete and accurate for the reported month (31/31 days, district total
  // within $626 of the real Operations Report's $8,761,530) — the data was never missing,
  // only not loaded into this component's fixed window. Mirrors the loadedMt on-demand pattern
  // just above: trust the already-loaded ds rows when they cover the viewed month's start,
  // else fetch that month directly.
  const monthStartIso = `${period.year}-${String(period.month).padStart(2,'0')}-01`;
  const dsCoversMonthStart = useMemo(()=>{
    const covers = arr => (arr||[]).some(r=>{ const iso=(r.date instanceof Date?r.date:new Date(r.date)).toISOString().slice(0,10); return iso<=monthStartIso; });
    return covers(ds&&ds.salesLedgerRows) || covers(ds&&ds.qsrActSummaryRows);
  }, [monthStartIso, ds&&ds.salesLedgerRows, ds&&ds.qsrActSummaryRows]);
  const [onDemandSales, setOnDemandSales] = useState(null); // {period:'YYYY-M', ledger, qsrAct} | null
  const [fetchingSales, setFetchingSales] = useState(false);
  useEffect(()=>{
    const ym = period.year+'-'+period.month;
    if(dsCoversMonthStart || (onDemandSales&&onDemandSales.period===ym)) return;
    const daysBack = Math.ceil((Date.now() - new Date(monthStartIso+'T00:00:00').getTime())/86400000) + 3;
    if(!(daysBack>0)) return; // viewed month starts in the future — nothing to fetch yet
    let live=true; setFetchingSales(true);
    Promise.all([loadSalesLedger(Math.min(daysBack,400)), loadQsrActSummary(Math.min(daysBack,400))]).then(([ledger,qsrAct])=>{
      if(live){ setOnDemandSales({period:ym, ledger:ledger||[], qsrAct:qsrAct||[]}); setFetchingSales(false); }
    }).catch(()=>{ if(live) setFetchingSales(false); });
    return ()=>{ live=false; };
  }, [period.year, period.month, dsCoversMonthStart, monthStartIso]);

  // MTD actual must be PRODUCT sales (same basis as tProdSales) from the COMPLETE
  // auto/emailed streams — not manual labor, which lags and undercounts, and not NET sales,
  // which is a different basis than the target it's compared against. Priority per (loc,date):
  // DAR/qsrActSummary product sales > emailed sales_ledger (net sales, fallback only); manual
  // labor (computeMonthActuals) only fills locs neither auto stream covers.
  //
  // CORRECTED 2026-11-03 (owner-reported): MTD Actual on the Actuals vs Target pace table was
  // reading Net Sales, not Product Sales. Root cause was this priority order — the 2026-10-06
  // fix below put the emailed sales_ledger leg (all_net_sales, NET sales) at the HIGHEST
  // priority (3), ahead of qsrActSummary's real product_sales-derived leg (priority 2), on the
  // reasoning that all_net_sales was "close enough" (~1% off) to use as a fresher substitute.
  // That reasoning is wrong for a panel that compares actual against a Product-Sales target
  // (tProdSales): a consistently-wrong basis, even a close one, is not the same number the
  // target is measuring, and the two legs are now swapped so the real product-sales leg wins
  // whenever both are available for a given (loc,date) — sales_ledger drops back to being a
  // same-day-freshness fallback only, used when DAR/qsrActSummary hasn't landed yet.
  const actuals = useMemo(()=>{
    const ym = period.year + '-' + String(period.month).padStart(2,'0');
    const inMonth = d => { if(!d) return null; const iso=(d instanceof Date?d:new Date(d)).toISOString().slice(0,10); return iso.slice(0,7)===ym?iso:null; };
    const cell = {}; // loc|iso -> {sales, prio}
    const put = (loc, iso, sales, prio) => { if(iso==null||typeof sales!=='number'||!(sales>0)) return; const k=String(parseInt(loc,10))+'|'+iso; const cur=cell[k]; if(!cur||prio>cur.prio) cell[k]={sales,prio}; };
    const onDemand = onDemandSales && onDemandSales.period===(period.year+'-'+period.month) ? onDemandSales : null;
    const ledgerRows = onDemand ? onDemand.ledger : (ds&&ds.salesLedgerRows||[]);
    const qsrActRows = onDemand ? onDemand.qsrAct : (ds&&ds.qsrActSummaryRows||[]);
    // loadSalesLedger() has no product-sales column to read (sales_ledger_daily only carries
    // all_net_sales — see loadSalesLedger in lib/supabase.js) so this leg is NET sales, ~1%
    // above true product sales (confirmed against August data: $318,831 vs $315,035 for one
    // store) — kept only as a same-day fallback, never preferred over the real product-sales leg.
    for(const r of ledgerRows) put(r.loc, inMonth(r.date), r.sales, 2);
    for(const r of qsrActRows) put(r.loc, inMonth(r.date), r.sales, 3); // qsrActSummary.sales = Σ product_sales — real basis, preferred
    const byLoc={}; let maxIso=null;
    for(const k of Object.keys(cell)){ const [loc,iso]=k.split('|'); byLoc[loc]=(byLoc[loc]||0)+cell[k].sales; if(!maxIso||iso>maxIso) maxIso=iso; }
    // Last-resort fill for locs with no auto product-sales coverage.
    const manual = computeMonthActuals(ds, period.year, period.month);
    for(const loc of Object.keys(manual.byLoc||{})){ if(!(byLoc[loc]>0) && manual.byLoc[loc].sales>0) byLoc[loc]=manual.byLoc[loc].sales; }
    if(!maxIso && manual.maxDate) maxIso=manual.maxDate;
    return { byLoc: Object.fromEntries(Object.entries(byLoc).map(([l,s])=>[l,{sales:s}])), maxDate: maxIso };
  }, [period.year, period.month, ds&&ds.salesLedgerRows&&ds.salesLedgerRows.length, ds&&ds.qsrActSummaryRows&&ds.qsrActSummaryRows.length, ds&&ds.laborRows&&ds.laborRows.length, ds&&ds.fobRows&&ds.fobRows.length, onDemandSales]);

  if(!(locs||[]).length) return null;
  if(!periodProp && !latestActualMonth && !(actuals&&actuals.maxDate)) return null; // nothing to anchor on

  const monthLbl = new Date(period.year, period.month-1, 1).toLocaleDateString('en-US',{month:'long', year:'numeric'});
  const storeName = loc => { const s=(stores||[]).find(st=>String(st.loc)===String(loc)); return s?s.name.slice(0,22):'#'+loc; };
  const stepBtn = (delta,lbl) => h('button',{onClick:()=>setOffset(o=>o+delta),title:delta<0?'Previous month':'Next month',
    style:{padding:'1px 8px',fontSize:13,lineHeight:1,borderRadius:4,cursor:'pointer',border:'1px solid var(--bdr)',background:'var(--surf)',color:'var(--text2)'}},lbl);
  const hasActuals = !!(actuals && actuals.maxDate);
  const daysInMonth = new Date(period.year, period.month, 0).getDate();
  const dayOfMax = hasActuals ? new Date(actuals.maxDate+'T12:00:00').getDate() : 0;
  const frac = dayOfMax>0 ? dayOfMax/daysInMonth : 0;
  const money = v => fmtMoney(v, { cents: 'never' });
  const pctCol = v => v==null ? 'var(--text3)' : v>=0 ? '#10b981' : v<-3 ? '#ef4444' : '#f59e0b';

  // Drop a store that hasn't opened yet as of the END of the VIEWED period (owner-reported
  // 2026-11-03: new-store 44689 showing up with a real sales target on the October pace view,
  // weeks before its planned November open — see storeOpenDates in constants.js). Checked
  // against the period being viewed, not "today", so stepping ‹ › back to a pre-open month
  // excludes the store and stepping › forward past its open date includes it again.
  const periodEndAsOf = new Date(period.year, period.month, 0);
  const openLocs = (locs||[]).filter(loc => !isStoreNotYetOpenOn(loc, settings?.storeOpenDates, periodEndAsOf));
  const rowData = groupView==='flat'
    ? openLocs.map(loc=>({label:storeName(loc)+' ('+loc+')',tgt:(effMt[loc]||{}).tProdSales||0,act:(actuals.byLoc?.[loc]||{}).sales||0}))
    : (()=>{ const gm = groupView==='operator'?(settings?.operators||{}):(settings?.supervisorGroups||{}); const ls=new Set(openLocs);
        return Object.entries(gm).map(([g,gs])=>{const gl=gs.map(String).filter(l=>ls.has(l));if(!gl.length)return null;
          let tgt=0,act=0; gl.forEach(loc=>{tgt+=(effMt[loc]||{}).tProdSales||0; act+=(actuals.byLoc?.[loc]||{}).sales||0;});
          return {label:g+' ('+gl.length+')',tgt,act};}).filter(Boolean); })();
  const withPace = rowData.map(r=>{const pace=frac>0?r.act/frac:null;const vs=r.tgt>0&&pace!=null?(pace/r.tgt-1)*100:null;return {...r,pace,vs};});
  const tgtSum=withPace.reduce((a,r)=>a+r.tgt,0), actSum=withPace.reduce((a,r)=>a+r.act,0);
  const totPace=frac>0?actSum/frac:null, totVs=tgtSum>0&&totPace!=null?(totPace/tgtSum-1)*100:null;

  const header = div({style:{position:'sticky',top:0,zIndex:2,padding:'7px 20px 5px',background:'var(--surf2)',display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}},
    span({style:{fontSize:11,fontWeight:800,color:'var(--text)'}},'🎯 Actuals vs Target'),
    div({style:{display:'flex',alignItems:'center',gap:4}}, stepBtn(-1,'‹'),
      span({style:{fontSize:10,fontWeight:700,color:'var(--text2)',minWidth:104,textAlign:'center'}},monthLbl), stepBtn(1,'›')),
    hasActuals&&span({style:{fontSize:9,fontWeight:600,color:'var(--text3)'}},'as of '+new Date(actuals.maxDate+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'})+' · day '+dayOfMax+' of '+daysInMonth+' · Pace = MTD ÷ days × month'),
    !mtIsThisMonth&&loadedMt!==null&&tgtSum<=0&&span({style:{fontSize:9,color:'#f59e0b'}},'no targets loaded for this month'),
    fetchingSales&&span({style:{fontSize:9,color:'#f59e0b'}},'loading '+monthLbl+' actuals…'),
    hasActuals&&totVs!=null&&span({style:{marginLeft:'auto',fontSize:11,fontWeight:800,color:pctCol(totVs)}},'District pace '+(totVs>=0?'+':'')+totVs.toFixed(2)+'% vs target'));

  // Default (fillHeight=false): a fixed-height section embedded above a bigger page (Planning →
  // Monthly's own table below it) — flexShrink:0 + a maxHeight cap is correct there. fillHeight
  // (#192 P1, Planning → PACE): when this section IS the whole panel body (pace-to-target.js),
  // the cap left most of the modal's height empty below a small 240px table — grow to fill instead.
  const sectionStyle = fillHeight
    ? {flex:1,minHeight:0,borderBottom:'1px solid var(--bdr)',background:'var(--surf2)',overflowY:'auto'}
    : {flexShrink:0,borderBottom:'1px solid var(--bdr)',background:'var(--surf2)',maxHeight:240,overflowY:'auto'};

  if(!hasActuals) return div({style:fillHeight?{flex:1,minHeight:0,borderBottom:'1px solid var(--bdr)',background:'var(--surf2)'}:{flexShrink:0,borderBottom:'1px solid var(--bdr)',background:'var(--surf2)'}},
    header, div({style:{padding:'4px 20px 10px',fontSize:10,color:'var(--text3)'}}, 'No actuals loaded for '+monthLbl+' yet — step ‹ › to a month with data.'));

  const th2={padding:'4px 10px',fontSize:9,fontWeight:700,textTransform:'uppercase',letterSpacing:'.4px',color:'var(--text3)',textAlign:'right',whiteSpace:'nowrap',position:'sticky',top:0,background:'var(--surf2)'};
  const td2={padding:'3px 10px',fontSize:11,textAlign:'right',fontFamily:'var(--mono)',whiteSpace:'nowrap'};
  const rowEl=(r,bold)=>h('tr',{key:r.label,style:{borderTop:'.5px solid var(--bdr)',background:bold?'rgba(96,165,250,.06)':'transparent'}},
    h('td',{style:{...td2,textAlign:'left',fontFamily:'inherit',fontWeight:bold?700:500}},r.label),
    h('td',{style:td2},money(r.tgt)),
    h('td',{style:td2},money(r.act)),
    h('td',{style:td2},money(r.pace)),
    h('td',{style:{...td2,color:pctCol(r.vs),fontWeight:700}},r.vs==null?'—':(r.vs>=0?'+':'')+r.vs.toFixed(2)+'%'));
  return div({style:sectionStyle},
    header,
    h('table',{style:{width:'100%',borderCollapse:'collapse'}},
      h('thead',null,h('tr',null,
        h('th',{style:{...th2,textAlign:'left'}},groupView==='flat'?'Store':(groupView==='operator'?'Operator':'Supervisor')),
        h('th',{style:th2},'Sales Target'),h('th',{style:th2},'MTD Actual'),h('th',{style:th2},'Pace (proj)'),h('th',{style:th2},'Pace vs Tgt'))),
      h('tbody',null,...withPace.map(r=>rowEl(r,false)),rowEl({label:'District Total',tgt:tgtSum,act:actSum,pace:totPace,vs:totVs},true))));
}

function MonthlyProjectionsPanel({ds, stores, settings, onClose, customSignalDefs, embedded, onUpdateSettings,
  canEditTargets, userId, userName, projOwnerGrants, onNotifyOwners}) {
  const {useState, useEffect, useMemo} = React;
  const [periods,      setPeriods]      = useState([]);
  const [selPeriod,    setSelPeriod]    = useState(null); // {year, month} or null = use ds
  const [fetchedMt,    setFetchedMt]    = useState(null); // loaded when selPeriod set
  const [loading,      setLoading]      = useState(false);
  const [myStoresOnly, setMyStoresOnly] = useState(true);
  const [manualOpen,   setManualOpen]   = useState(false);
  const [manualYear,   setManualYear]   = useState(new Date().getFullYear());
  const [manualMonth,  setManualMonth]  = useState(new Date().getMonth()+1);
  const [groupView,    setGroupView]    = useState('flat'); // 'flat' | 'operator' | 'supervisor'
  const [sheetOpen,    setSheetOpen]    = useState(false);
  const [sheetType,    setSheetType]    = useState('supervisor'); // 'operator' | 'supervisor'
  const [sheetGroup,   setSheetGroup]   = useState('');
  const [sheetLoading, setSheetLoading] = useState(false);
  const [fieldConfigOpen, setFieldConfigOpen] = useState(false); // "Customize Fields" editor
  // Owner request 2026-11-09 -- "I cannot figure out how to start December projections." There
  // was no path at all: a month with zero monthly_targets rows rendered a dead-end empty state
  // (the old copy even pointed at the pre-#62 Excel-upload flow). The only working path was an
  // undiscoverable detour through Smart Targets' "Apply Official." This seeds one bare row per
  // known store for the selected period so the grid becomes editable in place -- same upsert
  // saveMonthlyTargets already uses for every other save, just with every field left null (the
  // existing EditableProjCell / DEFAULT_TARGETS fallback already renders a null field sanely).
  const [starting, setStarting] = useState(false);
  // Task #93 (owner-requested 2026-11-05) -- Targets Editor Tier 2: a genuinely NEW metric, with
  // no existing monthly_targets column, added via the Customize editor's "+ Add a metric" picker
  // and stored in its own custom_metric_targets table (schema-custom-metric-targets.sql). Loaded
  // once per panel mount, independent of selPeriod -- the table carries its own period_type per
  // row, not a single-period snapshot like monthly_targets.
  const [customMetricTargets, setCustomMetricTargets] = useState({});
  useEffect(() => { loadCustomMetricTargets().then(setCustomMetricTargets); }, []);
  const customFieldDefs = useMemo(() => (settings?.monthlyTargetConfig?.customMetrics || []).map(cm => ({
    g: 'Custom Metrics', key: cm.id, l: cm.label,
    fmt: v => v != null ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—',
    kind: 'num',
  })), [settings?.monthlyTargetConfig?.customMetrics]);
  const customFieldKeySet = useMemo(() => new Set(customFieldDefs.map(f => f.key)), [customFieldDefs]);

  // Load available periods on mount
  useEffect(()=>{
    listMonthlyTargetPeriods().then(p=>{
      setPeriods(p||[]);
      // Determine the current period — try Supabase-loaded metadata first,
      // then fall back to the parse-time metadata (set when files are dragged in)
      const base = ds&&ds.monthlyTargets||{};
      const locs0 = Object.keys(base).filter(l=>l!=='__period');
      const first = locs0.length ? base[locs0[0]] : null;
      if(first&&first._year&&first._month){
        setSelPeriod({year:first._year,month:first._month});
      } else if(ds&&ds.monthlyTargetsMeta&&ds.monthlyTargetsMeta.year){
        setSelPeriod({year:ds.monthlyTargetsMeta.year,month:ds.monthlyTargetsMeta.month});
      } else if(p&&p.length>0){
        setSelPeriod({year:p[0].year,month:p[0].month});
      }
    });
  },[]);

  // Load when period selection changes away from current ds period
  useEffect(()=>{
    if(!selPeriod) return;
    const base = ds&&ds.monthlyTargets||{};
    const locs0 = Object.keys(base).filter(l=>l!=='__period');
    const first0 = locs0.length ? base[locs0[0]] : null;
    if(first0&&first0._year===selPeriod.year&&first0._month===selPeriod.month){
      setFetchedMt(null); // use ds data
      return;
    }
    setLoading(true);
    loadMonthlyTargets(selPeriod.year, selPeriod.month).then(mt=>{
      setFetchedMt(mt||{});
      setLoading(false);
    });
  },[selPeriod]);

  // fetchedMt===null means "use ds data" (initial state, or period matches ds).
  // fetchedMt==={}  means "Supabase returned nothing for this period" — show empty,
  // NOT a fallback to ds data which may be a different month.
  const mt0 = fetchedMt !== null ? fetchedMt : (ds&&ds.monthlyTargets) || {};
  // Task #62 (owner request 2026-11-03) -- in-app edits layered over mt0, same "optimistic
  // local update, fire-and-forget persist" shape yearly-projections.js's TargetCategoriesView
  // uses for the Yearly Targets editor. Reset per period so a stale edit from a prior month
  // doesn't bleed into this one.
  const [edits, setEdits] = useState({});
  useEffect(() => { setEdits({}); }, [selPeriod]);
  const mt = useMemo(() => {
    // Task #93 -- fold each custom metric's own-table value into the SAME per-loc row shape
    // mt0 already uses, under its key (`cm.id`), so every downstream reader (EditableProjCell's
    // `t[f.key]`, rollupProj, the print exports) needs zero changes to pick it up.
    let merged = mt0;
    if (customFieldDefs.length) {
      merged = {...mt0};
      for (const loc of Object.keys(customMetricTargets)) {
        const cmRow = customMetricTargets[loc] || {};
        const patch = {};
        for (const cf of customFieldDefs) {
          const v = cmRow[cf.key]?.monthly;
          if (v != null) patch[cf.key] = v;
        }
        if (Object.keys(patch).length) merged[loc] = {...(merged[loc]||{}), ...patch};
      }
    }
    if (!Object.keys(edits).length) return merged;
    merged = merged === mt0 ? {...mt0} : merged;
    for (const loc of Object.keys(edits)) merged[loc] = {...(merged[loc]||{}), ...edits[loc]};
    return merged;
  }, [mt0, edits, customMetricTargets, customFieldDefs]);
  // Commits one field for one store: optimistic local state, then persists the WHOLE current
  // row (saveMonthlyTargets upserts a full row per loc/year/month, so a partial object would
  // null out every other column) -- fire-and-forget, same convention as every other inline-edit
  // cell in the app. A custom metric (task #93) has no column in monthly_targets at all -- its
  // own table is a single-field upsert, keyed by period_type:'monthly'.
  const handleSaveProjField = (loc, fieldKey, value) => {
    if (!selPeriod) return; // no known year/month to save against -- nothing to do yet
    // Projection/Targets ownership (owner request 2026-11-07) -- "the same zone" as Projections
    // lock/edit per the owner. EditableProjCell's own disabled state already keeps a non-owner
    // from reaching this at all; this defensive check covers any other caller.
    if (!canEditTargets) return;
    setEdits(prev => ({...prev, [loc]: {...(prev[loc]||{}), [fieldKey]: value}}));
    if (customFieldKeySet.has(fieldKey)) {
      saveCustomMetricTarget(loc, fieldKey, 'monthly', value).catch(()=>{});
      return;
    }
    const fullRow = {...(mt[loc]||{}), [fieldKey]: value};
    saveMonthlyTargets({[loc]: fullRow}, selPeriod.year, selPeriod.month).catch(()=>{});
    if (onNotifyOwners) {
      onNotifyOwners({ grants: projOwnerGrants, actorUserId: userId,
        title: (userName || 'Someone') + ' edited a Monthly Target',
        detail: storeName(loc) + ' — ' + fieldKey + ' for ' + selPeriod.year + '-' + String(selPeriod.month).padStart(2,'0'),
        loc, period: selPeriod.year + '-' + String(selPeriod.month).padStart(2, '0') }).catch(() => {});
    }
    // Recommendation Accuracy Ledger (task #80 follow-on) -- classify this save against
    // whatever suggestion badge this field showed, if any. A field with no suggestion (or a
    // period with no open ledger row, e.g. the table isn't created yet) is a harmless no-op --
    // updateRecommendationOutcome matches zero rows and succeeds either way.
    if (typeof value === 'number' && (fieldKey === 'tProdSales' || fieldKey === 'tCrewLabor' || fieldKey === 'tTpph')) {
      const s = suggestionFor(loc, fieldKey);
      if (s) {
        const source = fieldKey === 'tProdSales' ? 'sales_forecast' : 'labor_tpph_forecast';
        const periodKey = selPeriod.year + '-' + String(selPeriod.month).padStart(2, '0');
        const key = dedupeKeyFor(source, loc, fieldKey, periodKey);
        const { grade } = gradeOutcome(s.value, value, 0.02);
        updateRecommendationOutcome(key, {
          status: grade === 'within_tolerance' ? 'accepted' : 'overridden',
          accepted_value: value,
        }).catch(() => {});
      }
    }
  };
  const knownLocs = useMemo(()=>new Set((stores||[]).map(s=>String(s.loc))),[stores]);
  // Search/narrow-to-one-store pills (owner ask, drill-through audit 2026-12-06) — this panel
  // was a flat district-wide table with no way to jump to one store/state/patch, unlike every
  // ReportShell-based report. Same shared LocationSelector component (components/PanelControls.js)
  // the rest of the app already filters with, 'progressive' mode (CLAUDE.md bl-2: progressive is
  // the preferred variant where a panel's peers already use it). Narrows `locs` itself, upstream
  // of both the flat table and the Operator/Supervisor grouped views below (grouped rows already
  // filter their own membership against `locs` via `locsSet`), so one selection narrows every view.
  const locTree = useMemo(()=>buildLocationHierarchy(stores, INV_ORG_COORDS, STORE_NAMES),[stores]);
  const [locFilter, setLocFilter] = useState({level:'all', id:null});
  const locFilterLocs = useMemo(()=>new Set(locationSelectorLocs(locFilter, locTree).map(String)),[locFilter, locTree]);
  const locs = useMemo(()=>{
    const all = Object.keys(mt).filter(l=>l!=='__period').sort((a,b)=>+a-+b);
    const scoped = myStoresOnly ? all.filter(l=>knownLocs.has(String(l))) : all;
    return (locFilter.level==='all') ? scoped : scoped.filter(l=>locFilterLocs.has(String(l)));
  },[mt, myStoresOnly, knownLocs, locFilter, locFilterLocs]);

  const storeName = loc => {
    const s = (stores||[]).find(st=>String(st.loc)===String(loc));
    return s ? s.name.slice(0,22) : '#'+loc;
  };

  // Task #80 (owner-approved 2026-11-04, "let's port it") -- his own manual workbook's
  // sales-forecast model (Level + damped/capped Momentum + shrink-to-fleet), ported verbatim
  // from the real formulas in his Aug/Oct/Nov 2026 workbooks (memory/finding-owner-sales-
  // forecast-model-2026-11-04.md), computed here from cloud data already auto-pulled -- no
  // weekly export/upload required. A SUGGESTED default + REVIEW flag only; the existing
  // click-to-edit cell below stays the one source of truth, exactly matching his own workflow
  // (model proposes, he overrides the stores it flags). Whole-fleet pass, since the model's
  // own shrink-to-fleet step needs every comp-store's forecast computed together.
  const salesForecastSuggestions = useMemo(() => {
    if (!ds || !ds.loaded || !selPeriod || !locs.length) return {};
    try { return computeOwnerSalesForecast(ds, locs, selPeriod.year, selPeriod.month) || {}; }
    catch { return {}; } // never let a forecast glitch break the editor itself
  }, [ds, locs, selPeriod]);

  // Task #80 Phase 2 (same workbook, same "model proposes, he overrides" shape as Phase 1
  // above) -- his Labor %/TPPH recency-weighted blend (L3M 10%/L6W 20%/LM 30%/MTD 40%, no
  // shrinkage/momentum step; see memory/finding-owner-sales-forecast-model-2026-11-04.md §2).
  // Trailing windows only, independent of which future month is being targeted -- unlike the
  // sales model this needs no whole-fleet pass, so it's computed straight from `ds`, no `asOf`
  // override needed (defaults to now).
  const laborTpphSuggestions = useMemo(() => {
    if (!ds || !ds.loaded || !locs.length) return {};
    try { return computeLaborTpphForecast(ds, locs) || {}; }
    catch { return {}; } // never let a forecast glitch break the editor itself
  }, [ds, locs]);

  // Maps a PROJ_FIELDS key to the generic {value, reviewFlag, tooltip} shape EditableProjCell
  // expects, pulling from whichever of the two forecast memos above actually covers that field.
  // Returns null for every other field -- no suggestion badge renders there.
  const suggestionFor = (loc, fieldKey) => {
    if (fieldKey === 'tProdSales') {
      const s = salesForecastSuggestions[loc];
      if (!s || typeof s.forecastSales !== 'number') return null;
      return { value: s.forecastSales, reviewFlag: s.reviewFlag, tooltip: s.reviewFlag
        ? 'Owner forecast model: recent swing crosses the review threshold -- worth a look before accepting.'
        : 'Owner forecast model: Level + damped Momentum + shrink-to-fleet (see memory/finding-owner-sales-forecast-model-2026-11-04.md). Click to accept.' };
    }
    if (fieldKey === 'tCrewLabor' || fieldKey === 'tTpph') {
      const s = laborTpphSuggestions[loc];
      const m = fieldKey === 'tCrewLabor' ? s?.laborPct : s?.tpph;
      if (!m || typeof m.value !== 'number') return null;
      const trendArrow = m.trend === 'up' ? ' ↑' : m.trend === 'down' ? ' ↓' : '';
      return { value: m.value, reviewFlag: false,
        tooltip: 'Owner forecast model: recency-weighted blend (L3M 10%/L6W 20%/LM 30%/MTD 40%' +
          (fieldKey === 'tTpph' ? ', rounded up to the nearest 0.05' : '') +
          ') -- see memory/finding-owner-sales-forecast-model-2026-11-04.md §2.' +
          (trendArrow ? ' Trend: ' + m.trend + trendArrow : '') + ' Click to accept.' };
    }
    return null;
  };

  // Recommendation Accuracy Ledger capture (task #80 follow-on, Phase 1, owner-approved
  // 2026-11-04) -- logs each suggestion the two forecast models above actually produce, once
  // per (loc, field, period, VALUE) so a value that genuinely changes (more data loading in)
  // re-logs but an unchanged re-render doesn't spam. Fire-and-forget, fails soft (the table
  // doesn't exist in live Supabase yet -- see supabase/schema-recommendation-ledger.sql's own
  // header for the owner's run-it-when-ready action); never blocks or alters the suggestion
  // badge itself, matching this file's own "never let a forecast glitch break the editor" rule.
  const loggedSuggestionSigsRef = React.useRef(new Set());
  useEffect(() => {
    if (!selPeriod || !locs.length) return;
    const periodKey = selPeriod.year + '-' + String(selPeriod.month).padStart(2, '0');
    const outcomeDue = outcomeDueAtForMonth(selPeriod.year, selPeriod.month);
    for (const loc of locs) {
      for (const [fieldKey, source, modelVersion] of [
        ['tProdSales', 'sales_forecast', 'owner-sales-forecast-v1'],
        ['tCrewLabor', 'labor_tpph_forecast', 'owner-labor-tpph-forecast-v1'],
        ['tTpph', 'labor_tpph_forecast', 'owner-labor-tpph-forecast-v1'],
      ]) {
        const s = suggestionFor(loc, fieldKey);
        if (!s) continue;
        const key = dedupeKeyFor(source, loc, fieldKey, periodKey);
        const sig = key + ':' + s.value;
        if (loggedSuggestionSigsRef.current.has(sig)) continue;
        loggedSuggestionSigsRef.current.add(sig);
        saveRecommendation({
          dedupe_key: key, source, loc, model_version: modelVersion,
          recommendation_text: 'Suggested ' + fieldKey + ': ' + s.value,
          recommendation_value: s.value,
          context: { field: fieldKey, period: periodKey },
          outcome_due_at: outcomeDue,
        }).catch(() => {});
      }
    }
  }, [locs, selPeriod, salesForecastSuggestions, laborTpphSuggestions]);

  // Reconstructed-period flag (owner-requested 2026-10-02 backfill: "flag them clearly") —
  // any row whose target was reconstructed (not a real approved upload) carries a non-null
  // _dataSource from loadMonthlyTargets/loadAllMonthlyTargets. Checked per-period (banner) and
  // per-store (row badge) below so a mixed period (some real, some reconstructed stores) is
  // never shown as uniformly one or the other.
  const periodIsReconstructed = useMemo(()=>
    locs.length>0 && locs.every(l=>mt[l]&&mt[l]._dataSource),
    [mt, locs]);
  const periodHasReconstructed = useMemo(()=>
    locs.some(l=>mt[l]&&mt[l]._dataSource),
    [mt, locs]);


  // Show/hide toggles (owner-requested 2026-10-02) — persisted to settings via
  // onUpdateSettings, same pattern projections.js's showScheduledTPPH/showGCAComparison/
  // showDaypartSupplement already use: `!== false` so an unset/undefined setting defaults to
  // visible, and only an explicit `false` hides it. Scoped to this grid specifically (not the
  // printed Patch Sheet / Group Report, which use their own separate METRICS list with no
  // Service group at all) — these three keys control which PROJ_FIELDS columns render below.
  const showProjService    = settings?.showProjService    !== false;
  const showProjBonusLabor = settings?.showProjBonusLabor !== false;
  const showProjBonusFood  = settings?.showProjBonusFood  !== false;
  const LEGACY_VISIBLE_FIELDS = PROJ_FIELDS.concat(customFieldDefs).filter(f =>
    (f.g!=='Service' || showProjService) &&
    (f.key!=='tBonusLabor' || showProjBonusLabor) &&
    (f.key!=='tFOBBonusBase' || showProjBonusFood));
  // Target field customization (owner-requested 2026-11-04) -- layered ON TOP of the legacy
  // show/hide toggles above, never replacing them: those three stay the fast on/off chips they
  // already were, while settings.monthlyTargetConfig (set via the "⚙️ Customize" editor below)
  // handles hide/relabel/regroup for any field, including the three legacy-toggled ones AND any
  // Tier 2 custom metric (task #93) now concatenated in above -- applyFieldConfig treats a custom
  // field's id exactly like a built-in one, so hide/rename/regroup apply uniformly with zero
  // special-casing here.
  const VISIBLE_FIELDS = applyFieldConfig(LEGACY_VISIBLE_FIELDS, settings?.monthlyTargetConfig);

  // Build column group spans
  const groups = [];
  VISIBLE_FIELDS.forEach(f=>{
    const last = groups[groups.length-1];
    if(last&&last.g===f.g) last.count++;
    else groups.push({g:f.g,count:1});
  });

  const periodLabel = selPeriod
    ? new Date(selPeriod.year, selPeriod.month-1, 1).toLocaleDateString('en-US',{month:'long',year:'numeric'})
    : 'No data';

  const thS = {padding:'5px 8px',fontSize:10,fontWeight:600,color:'var(--text3)',
    background:'var(--surf)',borderBottom:'1px solid var(--bdr)',whiteSpace:'nowrap',textAlign:'center'};
  const tdS = {padding:'4px 8px',fontSize:11,borderBottom:'1px solid var(--bdr)',whiteSpace:'nowrap'};
  // Row-freeze (#192 P1): this table already froze the Store column (left:0 below) but never the
  // header row, unlike every other frozen-column table in the codebase (store-dash.js, smart-
  // targets.js) which freezes both. Two-row thead (group row + field row), so each row needs its
  // own `top` — the group row sticks to 0, the field row sticks to the group row's rendered
  // height. THEAD_ROW_H is thS's own box height (padding 5+5 + ~11.5 line-height + 1 border) —
  // an estimate, not measured; a few px of mismatch is a cosmetic seam, not a functional bug.
  const THEAD_ROW_H = 23;

  // Build group header cells. zIndex:3, ABOVE the body's sticky-left column (tdS below, zIndex:2)
  // — thead precedes tbody in DOM order, so an equal z-index would let scrolling body cells paint
  // over the sticky header on tie-break instead of the header staying on top.
  const groupCells = groups.map(g=>h('th',{key:g.g,colSpan:g.count,
    style:{...thS,color:'var(--accent)',borderRight:'1px solid var(--bdr)',position:'sticky',top:0,zIndex:3}}, g.g));

  // Build field header cells
  const fieldCells = VISIBLE_FIELDS.map(f=>h('th',{key:f.key,style:{...thS,minWidth:64,position:'sticky',top:THEAD_ROW_H,zIndex:3}},f.l));

  // Build store row elements
  const storeRowEls = locs.map(loc=>{
    const t = mt[loc]||{};
    // Task #62 -- flat-view cells are click-to-edit (EditableProjCell), writing straight to
    // monthly_targets. Grouped/rollup views stay plain text (sums/averages, not one store's row).
    const dataCells = VISIBLE_FIELDS.map(f=>{
      const v = t[f.key];
      return h(EditableProjCell, {key:f.key, loc, field:f, value:v,
        tdStyle:{...tdS,textAlign:'right',fontFamily:'var(--mono)',color:v==null?'var(--text3)':'var(--text)'},
        onSave:handleSaveProjField,
        disabled: !canEditTargets,
        disabledTitle: 'Only the person an Admin has put in charge of targets can edit official targets',
        suggestion: suggestionFor(loc, f.key)});
    });
    return h('tr',{key:loc},
      h('td',{style:{...tdS,position:'sticky',left:0,zIndex:2,
        background:'var(--surf2)',fontWeight:500,borderRight:'1px solid var(--bdr)',minWidth:170}},
        storeName(loc)+' ('+loc+')',
        t._dataSource&&span({title:'Reconstructed, not a real approved target — see period badge above',
          style:{marginLeft:5,fontSize:9,color:'#f59e0b'}},'⚠')
      ),
      ...dataCells
    );
  });

  // Grouped view rows — computed when groupView !== 'flat'
  let groupedRows = null;
  if(groupView!=='flat') {
    const groupMap = groupView==='operator'
      ? (settings?.operators||{})
      : (settings?.supervisorGroups||{});
    const locsSet = new Set(locs);
    const distLocs = [];
    const gRows = [];
    Object.entries(groupMap).forEach(([gName, gStores]) => {
      const gLocs = gStores.map(String).filter(l=>locsSet.has(l));
      if(!gLocs.length) return;
      distLocs.push(...gLocs);
      const rollup = rollupProj(gLocs, mt);
      gRows.push(h('tr',{key:'gh_'+gName},
        h('td',{colSpan:VISIBLE_FIELDS.length+1,style:{
          ...tdS,background:'rgba(96,165,250,.06)',fontWeight:700,color:'var(--accent)',
          textTransform:'uppercase',letterSpacing:'.6px',fontSize:10,
          padding:'8px 12px',borderBottom:'2px solid rgba(96,165,250,.18)'
        }},gName)
      ));
      gLocs.forEach(loc=>{
        const t=mt[loc]||{};
        gRows.push(h('tr',{key:loc},
          h('td',{style:{...tdS,position:'sticky',left:0,zIndex:2,
            background:'var(--surf2)',fontWeight:500,
            borderRight:'1px solid var(--bdr)',minWidth:170}},
            storeName(loc)+' ('+loc+')',
            t._dataSource&&span({title:'Reconstructed, not a real approved target — see period badge above',
              style:{marginLeft:5,fontSize:9,color:'#f59e0b'}},'⚠')
          ),
          ...VISIBLE_FIELDS.map(f=>h('td',{key:f.key,style:{
            ...tdS,textAlign:'right',fontFamily:'var(--mono)',
            color:t[f.key]==null?'var(--text3)':'var(--text)'}},f.fmt(t[f.key])))
        ));
      });
      gRows.push(h('tr',{key:'rollup_'+gName},
        h('td',{style:{...tdS,position:'sticky',left:0,zIndex:2,
          background:'var(--surf)',fontWeight:700,color:'var(--amber)',
          borderRight:'1px solid var(--bdr)',minWidth:170}},'GROUP TOTAL'),
        ...VISIBLE_FIELDS.map(f=>h('td',{key:f.key,style:{
          ...tdS,textAlign:'right',fontFamily:'var(--mono)',
          fontWeight:700,color:'var(--amber)',background:'var(--surf)'
        }},f.fmt(rollup[f.key])))
      ));
      gRows.push(h('tr',{key:'sp_'+gName},
        h('td',{colSpan:VISIBLE_FIELDS.length+1,style:{height:10,background:'var(--bg)'}})
      ));
    });
    if(distLocs.length>0){
      const dr=rollupProj(distLocs,mt);
      gRows.push(h('tr',{key:'dist_total'},
        h('td',{style:{...tdS,position:'sticky',left:0,zIndex:2,
          background:'#172554',fontWeight:800,color:'#93c5fd',
          borderRight:'1px solid var(--bdr)',minWidth:170,fontSize:12}},'DISTRICT TOTAL'),
        ...VISIBLE_FIELDS.map(f=>h('td',{key:f.key,style:{
          ...tdS,textAlign:'right',fontFamily:'var(--mono)',
          fontWeight:800,color:'#93c5fd',background:'#172554'
        }},f.fmt(dr[f.key])))
      ));
    }
    groupedRows = gRows;
  }

  // Period selector options — union of real (data-backed) `periods` with the current + next
  // few calendar months, so a brand-new future month (e.g. December with zero monthly_targets
  // rows) is always reachable from THIS dropdown. Before this, periodOpts came from `periods`
  // alone (listMonthlyTargetPeriods() — only months that already have rows), so a never-started
  // month never appeared in the list at all; the only way in was the hidden 📅 manual-entry
  // picker below, which an owner report (2026-11-11) confirmed is not discoverable ("I still do
  // not see it" re: the Start-Month button, #134 — the button itself was fine, the period that
  // triggers its empty state was simply unreachable from here). Selecting one of these
  // not-yet-started months still routes through the exact same selPeriod→loadMonthlyTargets→
  // locs.length===0→handleStartMonth path #134 already built.
  const periodKey = p => p.year+'-'+String(p.month).padStart(2,'0');
  const startedKeys = new Set(periods.map(periodKey));
  const nowD = new Date();
  const upcoming = Array.from({length:4},(_,i)=>{
    const d = new Date(nowD.getFullYear(), nowD.getMonth()+i, 1);
    return {year:d.getFullYear(), month:d.getMonth()+1};
  });
  const periodMap = new Map(periods.map(p=>[periodKey(p),p]));
  for (const p of upcoming) if (!periodMap.has(periodKey(p))) periodMap.set(periodKey(p),p);
  const allPeriods = [...periodMap.values()].sort((a,b)=>a.year-b.year||a.month-b.month);
  const periodOpts = allPeriods.map(p=>{
    const label2 = new Date(p.year,p.month-1,1).toLocaleDateString('en-US',{month:'short',year:'numeric'});
    const v = periodKey(p);
    return h('option',{key:v,value:v},label2+(startedKeys.has(v)?'':' (not started)'));
  });

  const selVal = selPeriod ? selPeriod.year+'-'+String(selPeriod.month).padStart(2,'0') : '';

  const MONTH_NAMES=['January','February','March','April','May','June',
                     'July','August','September','October','November','December'];

  const loadManualPeriod = () => {
    setSelPeriod({year:manualYear,month:manualMonth});
    setManualOpen(false);
  };

  const handleStartMonth = async () => {
    if (starting || !canEditTargets) return;
    const period = selPeriod || {year:new Date().getFullYear(), month:new Date().getMonth()+1};
    setStarting(true);
    const seedLocs = (stores||[]).map(s=>String(s.loc));
    const targets = Object.fromEntries(seedLocs.map(l=>[l, {}]));
    await saveMonthlyTargets(targets, period.year, period.month).catch(()=>{});
    if (!selPeriod) setSelPeriod(period);
    const fresh = await loadMonthlyTargets(period.year, period.month).catch(()=>({}));
    setFetchedMt(fresh || {});
    listMonthlyTargetPeriods().then(p=>setPeriods(p||[]));
    setStarting(false);
  };

  // Build and open a per-group vertical-layout "patch sheet" report
  const openGroupSheet = async () => {
    if(!sheetGroup||sheetLoading) return;
    setSheetLoading(true);
    // "Current month" = the month before the loaded target period
    const sp = selPeriod||{year:new Date().getFullYear(),month:new Date().getMonth()+1};
    const prevPeriod = sp.month===1
      ? {year:sp.year-1, month:12}
      : {year:sp.year,   month:sp.month-1};
    const mt_curr = await loadMonthlyTargets(prevPeriod.year, prevPeriod.month).catch(()=>null)||{};
    const actuals  = computeMonthActuals(ds, prevPeriod.year, prevPeriod.month);
    const asOfDate = actuals.maxDate
      ? new Date(actuals.maxDate+'T12:00:00').toLocaleDateString('en-US',{month:'2-digit',day:'2-digit',year:'numeric'})
      : 'No actuals loaded';
    // 'state' — all OK (MCDOK) locations or all Florida (Emerald Arches) locations, same
    // INV_ORG_COORDS.state split already used for the OK/FL market pills elsewhere in this
    // file (lines ~397-398, ~2090-2091) — reused rather than re-deriving a third way.
    const groupMap = sheetType==='operator' ? (settings?.operators||{})
      : sheetType==='state' ? {
          OK: locs.filter(l=>(INV_ORG_COORDS[l]||{}).state==='OK'),
          FL: locs.filter(l=>(INV_ORG_COORDS[l]||{}).state==='FL'),
        }
      : (settings?.supervisorGroups||{});
    const groupLocs = (groupMap[sheetGroup]||[]).map(String).filter(l=>locs.includes(l));
    const storeMap  = Object.fromEntries((stores||[]).map(s=>[String(s.loc),s.name]));
    const groupLabel = sheetGroup==='OK'?'Oklahoma (All Locations)':sheetGroup==='FL'?'Florida (All Locations)':sheetGroup;
    const html = buildGroupSheetHTML(groupLabel, groupLocs, mt, mt_curr, actuals, sp, prevPeriod, asOfDate, storeMap);
    printHtml(html, { autoPrint: false });
    setSheetLoading(false);
    setSheetOpen(false);
  };

  return div({style:embedded?{position:'relative',flex:1,minHeight:0,background:'var(--bg)',display:'flex',flexDirection:'column',overflow:'hidden'}:{position:'fixed',inset:0,zIndex:300,background:'var(--bg)',
    display:'flex',flexDirection:'column',overflow:'hidden'}},

    // Header
    div({style:{display:'flex',alignItems:'center',gap:8,padding:'12px 20px',
      borderBottom:'1px solid var(--bdr)',flexShrink:0,flexWrap:'wrap'}},
      div({style:{fontSize:16,fontWeight:700,color:'var(--text)',display:'flex',alignItems:'center',gap:6}},'📊 Monthly Projections',h(InfoIcon,{articleKey:'targets_editor'})),
      locs.length>0&&span({style:{fontSize:11,color:'var(--text3)',marginLeft:4}},
        locs.length+' stores'),
      div({style:{marginLeft:'auto',display:'flex',alignItems:'center',gap:8}}),
      div({style:{display:'flex',gap:3}},
        ...([['flat','Flat'],['operator','Operators'],['supervisor','Supervisors']].map(
          ([mode,label])=>btn({key:mode,onClick:()=>setGroupView(mode),style:{
            padding:'3px 8px',fontSize:11,borderRadius:4,cursor:'pointer',
            background:groupView===mode?'rgba(96,165,250,.15)':'var(--surf)',
            color:groupView===mode?'var(--accent)':'var(--text3)',
            border:groupView===mode?'1px solid rgba(96,165,250,.4)':'1px solid var(--bdr)'}},label)
        ))
      ),
      // Column/section toggles (owner-requested 2026-10-02) — each one a simple on/off chip,
      // ON (accent) = shown, OFF (dim) = hidden, persisted via onUpdateSettings so it survives
      // a reload. Guard onUpdateSettings in case a future caller embeds this panel without
      // wiring the callback — the toggle degrades to a no-op rather than throwing.
      div({style:{display:'flex',gap:3}},
        ...([
          ['showProjService',    'Service'],
          ['showProjBonusLabor', 'Bonus Labor'],
          ['showProjBonusFood',  'Bonus Food'],
        ].map(([key,label])=>{
          const on = settings?.[key] !== false;
          return btn({key,
            onClick:()=>onUpdateSettings&&onUpdateSettings({...settings,[key]:!on}),
            title:(on?'Hide ':'Show ')+label+' column'+(label==='Service'?'s':''),
            style:{padding:'3px 8px',fontSize:11,borderRadius:4,cursor:'pointer',
              background:on?'rgba(16,185,129,.12)':'var(--surf)',
              color:on?'#10b981':'var(--text3)',
              border:on?'1px solid rgba(16,185,129,.35)':'1px solid var(--bdr)',
              textDecoration:on?'none':'line-through'}},label);
        }))
      ),
      btn({onClick:()=>setFieldConfigOpen(true),
        title:'Hide, rename, or regroup any metric column on this grid',
        style:{padding:'3px 8px',fontSize:11,borderRadius:4,cursor:'pointer',
          background:'var(--surf)',color:'var(--text3)',border:'1px solid var(--bdr)'}},
        '⚙️ Customize'),
      btn({onClick:()=>setMyStoresOnly(v=>!v),style:{
        padding:'4px 10px',fontSize:11,borderRadius:4,cursor:'pointer',
        background:myStoresOnly?'var(--accent)':'var(--surf)',
        color:myStoresOnly?'#fff':'var(--text2)',
        border:myStoresOnly?'1px solid var(--accent)':'1px solid var(--bdr)'}},
        myStoresOnly?'My Stores':'All Stores'),
      // Period selector — always a dropdown now, since allPeriods always includes the current +
      // next 3 months even with zero real `periods` rows (see periodOpts comment above).
      allPeriods.length>0
        ? sel({
            value: selVal,
            onChange: e=>{
              const [y,m] = e.target.value.split('-');
              setSelPeriod({year:+y,month:+m});
            },
            style:{fontSize:11,padding:'4px 8px',background:'var(--surf)',
              border:'1px solid var(--bdr)',borderRadius:4,color:'var(--text)'}},
            ...periodOpts
          )
        : span({style:{fontSize:12,color:'var(--text2)',fontWeight:600}},periodLabel),
      periodHasReconstructed&&span({
        title:'These numbers are a strictly leak-free reconstruction (forecast engine + trailing '+
          'actuals, computed as if run in advance of the month) built to fill a gap where no real '+
          'projections were ever uploaded — not real approved targets. Review and edit as needed.',
        style:{fontSize:10,fontWeight:700,padding:'2px 7px',borderRadius:4,
          background:'rgba(245,158,11,.14)',color:'#f59e0b',border:'1px solid rgba(245,158,11,.35)',
          textTransform:'uppercase',letterSpacing:'.4px',cursor:'help'}},
        periodIsReconstructed?'⚠ Reconstructed':'⚠ Partially Reconstructed'),
      // Manual period picker toggle — lets user load any month from Supabase
      btn({
        onClick:()=>setManualOpen(v=>!v),
        title:'Load a specific month',
        style:{padding:'4px 8px',fontSize:11,borderRadius:4,cursor:'pointer',
          background:manualOpen?'var(--amber)':'var(--surf)',
          color:manualOpen?'#000':'var(--text3)',
          border:'1px solid var(--bdr)'}},
        '📅'),
      manualOpen&&div({style:{display:'flex',alignItems:'center',gap:6,
        padding:'4px 8px',background:'var(--surf2)',borderRadius:4,
        border:'1px solid var(--bdr)'}},
        sel({value:manualMonth,onChange:e=>setManualMonth(+e.target.value),
          style:{fontSize:11,padding:'2px 4px',background:'var(--surf)',
            border:'1px solid var(--bdr)',borderRadius:3,color:'var(--text)'}},
          ...MONTH_NAMES.map((mn,i)=>h('option',{key:i+1,value:i+1},mn))
        ),
        h('input',{type:'number',value:manualYear,min:2020,max:2099,
          onChange:e=>setManualYear(+e.target.value),
          style:{width:60,fontSize:11,padding:'2px 4px',background:'var(--surf)',
            border:'1px solid var(--bdr)',borderRadius:3,color:'var(--text)',textAlign:'center'}}),
        btn({onClick:loadManualPeriod,style:{
          padding:'2px 8px',fontSize:11,borderRadius:3,cursor:'pointer',
          background:'var(--accent)',color:'#fff',border:'none'}},
          'Load')
      ),
      loading&&span({style:{fontSize:11,color:'var(--text3)'}},'Loading…'),
      locs.length>0&&locFilter.level!=='all'&&btn({
        onClick:()=>setLocFilter({level:'all',id:null}),
        title:'Clear location filter',
        style:{padding:'3px 8px',fontSize:11,borderRadius:4,cursor:'pointer',
          background:'rgba(245,188,0,.14)',color:'var(--amber)',border:'1px solid rgba(245,188,0,.4)'}},
        '✕ Clear filter ('+(locationSelectorLocs(locFilter,locTree).length)+' store'+(locationSelectorLocs(locFilter,locTree).length===1?'':'s')+')'),
      locs.length>0&&btn({
        onClick:()=>{
          const html = buildEmailReportHTML(mt, ds, settings||{}, selPeriod);
          printHtml(html, { autoPrint: false });
        },
        title:'Open group-by-operator targets report — print or paste into email',
        style:{padding:'4px 10px',fontSize:11,borderRadius:4,cursor:'pointer',
          background:'rgba(96,165,250,.12)',color:'#60a5fa',
          border:'1px solid rgba(96,165,250,.3)'}},
        '📧 Operator Report'),
      // ── Patch Sheet button + inline group selector ─────────────────────────
      locs.length>0&&btn({
        onClick:()=>setSheetOpen(v=>!v),
        title:'Generate a vertical patch-sheet report (next month targets vs current month actuals)',
        style:{padding:'4px 10px',fontSize:11,borderRadius:4,cursor:'pointer',
          background:sheetOpen?'rgba(16,185,129,.2)':'rgba(16,185,129,.08)',
          color:'#10b981',border:'1px solid rgba(16,185,129,.3)'}},
        '📋 Patch Sheet'),
      sheetOpen&&div({style:{display:'flex',alignItems:'center',gap:6,
        padding:'4px 8px',background:'var(--surf2)',borderRadius:4,
        border:'1px solid var(--bdr)',flexWrap:'wrap'}},
        div({style:{display:'flex',gap:3}},
          ...([['supervisor','Supervisors'],['operator','Operators'],['state','State']].map(
            ([t,label])=>btn({key:t,onClick:()=>{setSheetType(t);setSheetGroup('');},style:{
              padding:'2px 7px',fontSize:11,borderRadius:3,cursor:'pointer',
              background:sheetType===t?'rgba(16,185,129,.2)':'var(--surf)',
              color:sheetType===t?'#10b981':'var(--text3)',
              border:sheetType===t?'1px solid rgba(16,185,129,.4)':'1px solid var(--bdr)'}},label)
          ))
        ),
        sel({
          value:sheetGroup,
          onChange:e=>setSheetGroup(e.target.value),
          style:{fontSize:11,padding:'2px 6px',background:'var(--surf)',
            border:'1px solid var(--bdr)',borderRadius:3,color:'var(--text)',minWidth:120}},
          h('option',{value:''},'— Pick group —'),
          ...Object.keys(sheetType==='operator'?(settings?.operators||{})
            :sheetType==='state'?{OK:1,FL:1}
            :(settings?.supervisorGroups||{}))
            .map(name=>h('option',{key:name,value:name},name==='OK'?'Oklahoma (all)':name==='FL'?'Florida (all)':name))
        ),
        btn({
          onClick:openGroupSheet,
          disabled:!sheetGroup||sheetLoading,
          style:{padding:'2px 10px',fontSize:11,borderRadius:3,cursor:sheetGroup?'pointer':'default',
            background:sheetGroup?'#10b981':'var(--surf)',
            color:sheetGroup?'#fff':'var(--text3)',border:'none'}},
          sheetLoading?'Loading…':'Open Report')
      ),
      !embedded&&btn({onClick:onClose,style:{marginLeft:4,padding:'4px 12px',background:'var(--surf)',
        border:'1px solid var(--bdr)',borderRadius:4,color:'var(--text)',cursor:'pointer',fontSize:12}},'✕ Close')
    ),

    // Location filter pills — narrow the grid (flat, and the grouped views above it) to one
    // state/patch/store instead of scanning the whole district for it. Same component + same
    // 'progressive' mode every ReportShell-based report already uses.
    div({style:{padding:'8px 20px',borderBottom:'1px solid var(--bdr)',flexShrink:0}},
      h(LocationSelector,{stores, invOrgCoords:INV_ORG_COORDS, storeNames:STORE_NAMES,
        value:locFilter, onChange:setLocFilter, mode:'progressive'})
    ),

    // ── Signal influence strip ────────────────────────────────────────────────
    (()=>{
      // Owner-directed 2026-12-11 (same obviousness pass as Signal Watch/Scanner): this strip is a
      // transient heads-up at the top of the workspace, same spot the Brief's old Signal Watch
      // sat -- so the fix is the same: filter obvious pairs out rather than show them. Signal Lab
      // is the one reference library across the app (📚 given badge there); no need to duplicate
      // a collapsed section into every consumer.
      const projSigs = (customSignalDefs||[]).filter(d=>d.status!=='graveyard'&&d.promoted_to?.includes('projections')&&d.latest_r!=null&&Math.abs(d.latest_r)>=0.30&&!classifyObviousPair(d.xMetric,d.yMetric));
      if(!projSigs.length) return null;
      return div({style:{flexShrink:0,padding:'6px 20px',borderBottom:'1px solid rgba(96,165,250,.2)',
        background:'rgba(96,165,250,.04)',display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}},
        span({style:{fontSize:10,fontWeight:700,textTransform:'uppercase',letterSpacing:'.07em',color:'#60a5fa',marginRight:4}},'📡 Signal'),
        ...projSigs.map(d=>{
          const a=Math.abs(d.latest_r),dir=d.latest_r>0?'↑':'↓';
          const col=a>=0.50?'#10b981':'#f59e0b';
          return span({key:d.id,style:{fontSize:11,padding:'3px 10px',borderRadius:99,
            background:'var(--surf2)',border:'1px solid var(--bdr)',
            display:'inline-flex',alignItems:'center',gap:6}},
            span({style:{fontFamily:'monospace',fontWeight:700,color:col}},dir+' '+a.toFixed(2)),
            d.name
          );
        })
      );
    })(),

    // ── Current-month actuals vs target (pace) — for all locations/groupings ──
    h(CurrentMonthPaceSection, { ds, stores, settings, mt, locs, groupView, period: selPeriod }),

    // Table
    locs.length===0
      ? div({style:{flex:1,display:'flex',flexDirection:'column',alignItems:'center',
          justifyContent:'center',gap:12,color:'var(--text3)',fontSize:14,padding:24,textAlign:'center'}},
          div(null, selPeriod
            ? `No projections started yet for ${MONTH_NAMES[selPeriod.month-1]} ${selPeriod.year}.`
            : 'No monthly target data loaded yet.'),
          canEditTargets
            ? btn({onClick:handleStartMonth, disabled:starting, style:{
                padding:'9px 18px',fontSize:13,fontWeight:700,borderRadius:6,cursor:starting?'default':'pointer',
                background:'var(--accent)',color:'#fff',border:'none',opacity:starting?.6:1}},
                starting ? 'Starting…' : `▶ Start ${selPeriod?MONTH_NAMES[selPeriod.month-1]+' '+selPeriod.year:'This Month'} Projections`)
            : div({style:{fontSize:12}}, 'You don\'t have edit access for Projections — ask an owner to start this month.'),
          div({style:{fontSize:11}}, 'Seeds a blank row per store so the grid below becomes editable — or set initial numbers via Smart Targets\' "Apply Official," or upload a Monthly Targets Excel report.'))
      : div({style:{flex:1,overflow:'auto'}},
          tbl({style:{borderCollapse:'collapse',width:'max-content',minWidth:'100%'}},
            thead(null,
              h('tr',null,
                h('th',{rowSpan:2,style:{...thS,position:'sticky',left:0,top:0,zIndex:4,
                  background:'var(--surf)',textAlign:'left',minWidth:170,
                  borderRight:'1px solid var(--bdr)'}}, 'Store'),
                ...groupCells
              ),
              h('tr',null,...fieldCells)
            ),
            tbody(null,...(groupView==='flat' ? storeRowEls : (groupedRows||[])))
          )
        ),

    fieldConfigOpen && h(TargetFieldConfigEditor, {
      title: 'Customize Monthly Target Fields',
      fields: PROJ_FIELDS.map(f=>({id:f.key, label:f.l, group:f.g, groupLabel:f.g})),
      config: settings?.monthlyTargetConfig,
      customMetricOptions: PERFORMER_METRICS,
      onClose: ()=>setFieldConfigOpen(false),
      onSave: (cfg)=>onUpdateSettings&&onUpdateSettings({...settings, monthlyTargetConfig:cfg}),
    })
  );
}

export { AIInsightsTab, DistrictLensPanel, WhyEnginePanel, FOBAnalysisPanel, ForecastAccuracyPanel, AIBacktestScanner, DialedInPanel, DateRangeReport, ForecastAudit, LocationBrief, ProjectionVsActualsReport, DialedInComparisonReport, DistrictPriorityBrief, AttentionPanel, OpenCoachingSection, UnexplainedRateJumpsSection, DataManagerPanel, StoreOnePager, MonthlyProjectionsPanel, StoreVlhConfigPanel, FOB_COMP, computeAllCorrelations, computeMetricAverages, rollupProj, rollupGroup, buildGroupSheetHTML, computeMonthActuals, PROJ_FIELDS };
