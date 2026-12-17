// @ts-nocheck
import { attachFindingMeta } from './finding-rules.js';
import { STORE_NAMES, DEFAULT_TARGETS, STORE_COORDS, INV_ORG_COORDS, DEF_SETTINGS, whoRan, activeStoreLocs } from '../constants.js';
import { dKey, addD } from '../utils/date.js';
import { bLocIdx, compute6wk } from '../engine/forecast.js';
import { matchedVsLY } from './vs-ly.js';
import { lastClosedBusinessDay } from './swing-feed.js';
import { analyzeRegisterAudit } from '../utils/register-audit.js';
import { parseInventoryData, parseOnHandData, parseVarianceData } from '../parsers/inventory-parse.js';
import { STORE_STAFF, CONTACTS } from '../features/morning-brief.js';
import { localityOf } from './locality.js';
import { fPct, f$ } from '../utils/fmt.js';
import { stageTargetsUpload, buildYearlyPreview } from './targets-upload-preview.js';
import { parseXLDate, findCol, fc, fcx, autoHdrRow, parseRaw, parsePct, parseProjectionsFile, applyProjectionsToTargets, sniffSheetType, detectType, parseLaborData, parseOpsData, parseOpsSalesData, parseCtrlData, parseWeatherData, parseTargets, parseMonthlyTargets, parseYearlyTargets, parse3PeaksService, parse3PeaksSales, parseFOBData, parseRegisterAudit, parseShiftMgr, parseTrends, parseRecords, parseDARData, parsePMixData, validateTrend, autoDetectSheets, parseSalesLedger, parseDailyGlimpse, parseCashSheet, parseLaborExceptions, parseLifeLenzLabor, lastDateFromFilename } from '../parsers/index.js';
import { saveMonthlyTargets, saveYearlyTargets } from '../lib/supabase.js';
import { resolveLaborTarget } from './labor-basis.js';
import { tolStatusesForStore } from './tolerance-status.js';
import { STREAMS } from './stream-freshness.js';
import { cashIntegrityFromP, cashIntegrityFinding } from './cash-integrity.js';

// qsrFobRows is the one STREAMS source whose own r.loc is stored zero-padded (loadQsrFob's
// own comment in supabase.js) -- every other source already strips padding at load time
// (loadQsrActSummary etc.). Mirrors metric-source.js's _PADDED_LOC_SOURCES/_srcLocKey; kept
// as its own tiny copy here rather than importing a private (`_`-prefixed, unexported)
// helper across files.
const _dsLocKey = (dsField, rawLoc) => dsField === 'qsrFobRows'
  ? (String(rawLoc).replace(/^0+/, '') || '0')
  : String(rawLoc);

// ds.loaded / ds.storeIds used to be laborRows-only (manual-upload-derived) -- true/populated
// only once a manual Labor Analysis workbook had been uploaded THIS device, false/empty on a
// cloud-only device even with every auto/emailed stream (DAR, FOB, LifeLenz, Glimpse, Sales
// Ledger, ...) fully populated. That silently disabled 10+ `if(!ds.loaded)` gates in
// analytics.js, why.js's "Single-store anomaly" forecast-miss diagnosis, Location Intel,
// SAGE's own hasData check (see its own comment on this exact bug), and more -- the same
// silent-failure-on-cloud-only-device shape #270 fixed for SAGE, never generalized (backlog
// item, "ds.storeIds and ds.loaded are both manual-labor-derived"). This is the shared,
// auto-first-aware derivation: real data/a real store means ANY of manual laborRows or any
// STREAMS-tracked cloud/emailed source has rows for it, not laborRows specifically.
export function dsHasData(ds) {
  if (!ds) return false;
  if ((ds.laborRows || []).length > 0) return true;
  return STREAMS.some(s => (ds[s.dsField] || []).length > 0);
}
export function dsAutoStoreIds(ds) {
  const locs = new Set((ds?.laborRows || []).map(r => r.loc));
  for (const s of STREAMS) {
    for (const r of (ds?.[s.dsField] || [])) {
      if (r && r.loc != null) locs.add(_dsLocKey(s.dsField, r.loc));
    }
  }
  return [...locs].sort();
}
// The ACTIVE build roster -- ds.storeIds (above) is "every loc with any row", history included, so it
// still carries a closed store (18213: 263 labor_rows since 2025-11) -- App.js builds `stores` (and so
// every count/list/rank/denominator downstream) from THIS instead. Settings passed explicitly because the
// live singletons sync after render. Numeric locs only, ascending (what rawStores always did).
export function activeBuildLocs(storeIds, settings, asOf) {
  return activeStoreLocs((storeIds || []).filter(l => /^\d+$/.test(l)), asOf, settings?.storeLifecycle, settings?.storeOpenDates)
    .sort((a, b) => +a - +b);
}
// A closed store's own Store Dashboard (history stays reachable even though `stores` is the ACTIVE roster).
// Returns a built + normalized store ONLY for a loc that has data (in ds.storeIds) but is not in the active
// roster; null for an active store (it is already in `stores`) or an unknown loc. App.js's closedStoreForDrill
// memo is this call.
export function buildDrillStore(loc, ds, settings, mergedTargets, activeLocs) {
  if (!ds || !loc || !/^\d+$/.test(loc)) return null;
  if ((activeLocs || []).includes(loc) || !(ds.storeIds || []).includes(loc)) return null;
  return normalizeScores([buildStore(loc, ds, { ...settings, targets: mergedTargets })], settings?.scoringMode || 'absolute')[0] || null;
}
// Single call both buildDS/mergeDS (upload time) and App.js's setDs wrapper (every merge,
// including the ~32 cloud/auto-stream setDs() calls that never touch buildDS/mergeDS at all
// -- see App.js's own setDs wrapper comment) use, so there is exactly one place this logic
// lives rather than a 3rd/4th reimplementation (CLAUDE.md's "four independently-maintained
// reimplementations" rule this codebase already has too many of).
export function annotateAutoFirstFlags(ds) {
  if (!ds) return ds;
  ds.loaded = dsHasData(ds);
  ds.storeIds = dsAutoStoreIds(ds);
  return ds;
}

// Detect a 4-digit year from a yearly-targets workbook filename (e.g.
// "2026_Restaurant_Targets__Updated__OK__FL.xlsx"). Falls back to the current calendar
// year when the filename doesn't carry one -- still lets the Supabase save happen
// rather than silently dropping the upload (dispatch #107 Part 1).
function _yearlyTargetsYear(filename){
  const m=(filename||'').match(/\b(20\d{2})\b/);
  return m?parseInt(m[1],10):new Date().getFullYear();
}
// Fire-and-forget Supabase save for a parsed yearly-targets batch, shared by all three
// 'targets'-type branches below so a full rebuild (buildDS) and an incremental re-drop
// (mergeDS) persist identically.
function _saveYearlyTargetsAsync(yearly,filename,canEditTargets){
  if(!yearly||!Object.keys(yearly).length) return;
  // Official-targets gate (owner decision 2026-12-16): fail closed -- a caller that does not
  // explicitly say the signed-in user may edit official targets never stages them for saving.
  if(canEditTargets!==true) return;
  // The year comes from the workbook's own "<year> Target" sub-columns when it has them; the filename is
  // only the fallback for the older layout. Nothing is saved here: the upload is STAGED, the app shows a
  // preview (store x metric, every blank cell named), and saveYearlyTargets runs only when it is approved.
  const meta=yearly._meta;
  const ty=(meta&&meta.year)||_yearlyTargetsYear(filename);
  stageTargetsUpload(buildYearlyPreview({year:ty,targets:yearly,detail:meta,filename}));
}

function buildDS(workbooks){
  const ds={laborRows:[],opsRows:[],ctrlRows:[],weatherRows:[],inventoryRows:[],
    peaksSvcRows:[],peaksSalesRows:[],auditRows:[],fobRows:[],trendsRows:[],
    wasteRows:[],    // qsr_waste — #209 lazy-fill only, never eager (see metric-source.js)
    coachingCycles:[], // coaching_cycles — #208, eager (small table, see App.js _stCoachingCycles)
    darRows:[],   // Daily Activity Report — hourly OEPE/GC/Sales per store
    pmixData:{},  // Product Mix — item-level sales aggregated by family group
    glimpseRows:[],  // QSRSoft Daily Glimpse — daily per-store snapshot
    cashRows:[],     // QSRSoft Cash Sheet — daily cash controls + 3PO delivery platform mix
    exceptionRows:[], // QSRSoft Labor Exceptions — per-store compliance exception counts
    schedRows:[],    // LifeLenz Labor Analysis Summary — daily VLH/Fixed/Floor/TPMH per store
    smgRows:[],      // SMG VOICE Customer Comment Reports — per-comment rows with satisfaction scores
    records:{},targets:{},monthlyTargets:{},monthlyTargetsMeta:null,loaded:false,
    laborIdx:{},opsIdx:{},ctrlIdx:{},weatherIdx:{},storeIds:[],lastActual:{},
    laborByLoc:{},opsByLoc:{},ctrlByLoc:{},darByLoc:{}};
  // Dispatch #72 C2 -- filename/file were read at several spots below without ever being
  // destructured from a `workbooks` entry: `filename` (projections/inventory, already
  // `||''`-guarded but an undeclared bare identifier throws regardless of the `||`) and `file`
  // (dar/pmix, via `file.name`). mergeDS() (line ~478) is the function this codebase actually
  // calls with real workbooks -- it already takes `filename` as an explicit parameter and uses
  // it identically for 'projections'/'inventory'/'dar'/'pmix' (line ~503 onward). buildDS is
  // currently only ever called with an empty array (App.js:2066), so these branches are
  // unreachable in production today, but this is buildDS's own from-scratch rebuild path and
  // the free variables would throw (caught by this loop's try/catch, logged, silently dropping
  // that file) the moment anything calls it with real workbooks. Threaded `filename` through
  // the destructure to match mergeDS's contract rather than reading a global that never existed.
  for(const{wb,type,filename}of workbooks){
    try{
      if(type==='labor')    ds.laborRows.push(...parseLaborData(wb));
      else if(type==='ops') {
        ds.opsRows.push(...parseOpsData(wb));
        // Pull Controls and FOB sheets from Operations Report (same file, different sheets)
        try{const ctr=parseCtrlData(wb);if(ctr&&ctr.length)ds.ctrlRows.push(...ctr);}catch(e){}
        try{const fob=parseFOBData(wb);if(fob&&fob.length)ds.fobRows.push(...fob);}catch(e){}
      }
      else if(type==='ctrl')ds.ctrlRows.push(...parseCtrlData(wb));
  if(type==='projections'){
    const pRows=parseProjectionsFile(wb,filename||'');
    applyProjectionsToTargets(pRows,filename||'projections');
    // Also store as projRows for future reference
    if(!ds.projRows) ds.projRows=[];
    ds.projRows.push(...pRows);
  }
      else if(type==='fob')  ds.fobRows.push(...parseFOBData(wb));
      else if(type==='weather')ds.weatherRows.push(...parseWeatherData(wb));
      else if(type==='targets'){
        // Try the yearly "Table 1" format first (OEPE/Park/KVS PACE + Voice + Digital + staffing);
        // fall back to the generic OpsTargets sheet. MUST match mergeDS() so a full rebuild and an
        // incremental re-drop behave identically (else yearly targets land on one path but not the other).
        const yearly=parseYearlyTargets(wb);
        Object.assign(ds.targets, Object.keys(yearly).length>0 ? yearly : parseTargets(wb));
        _saveYearlyTargetsAsync(yearly,filename,false); // buildDS has no caller identity -- never persists targets
      }
      else if(type==='peaks'){
        const _pkSvc=parse3PeaksService(wb);
        console.log('[McForecast] 3Peaks Service rows:',_pkSvc.length,'locs:',[...new Set(_pkSvc.map(r=>r.loc))].join(','));
        ds.peaksSvcRows.push(..._pkSvc);
        const _pkSal=parse3PeaksSales(wb);
        console.log('[McForecast] 3Peaks Sales rows:',_pkSal.length);
        ds.peaksSalesRows.push(..._pkSal);
      }
      else if(type==='register')ds.auditRows.push(...parseRegisterAudit(wb));
      else if(type==='trends') ds.trendsRows.push(...parseTrends(wb));
    else if(type==='dar') {
      // Extract date from filename. The real QSRSoft export name is
      // 'Daily_Activity_Report_YYYY-MM-DD_<n>.xlsx' (hyphenated, trailing sequence number) --
      // an older '...YYYYMMDD.xlsx' (no separators) form is also accepted for compatibility.
      // lastDateFromFilename() already exists for exactly this and handles the real hyphenated
      // name (and takes the LAST YYYY-MM-DD match, so a trailing '_1' never gets misread as a
      // date); only fall further back to the legacy 8-digit form, then to today, if neither
      // matches. Found 2026-12-12: this previously only matched the legacy form, so every
      // hyphenated-name upload silently dated itself 'today' instead of the report's real date.
      const iso = lastDateFromFilename(filename||'');
      const dm = !iso && (filename||'').match(/(\d{8})/);
      const dateHint = iso ? new Date(iso+'T12:00:00')
        : dm ? new Date(dm[1].slice(0,4)+'-'+dm[1].slice(4,6)+'-'+dm[1].slice(6,8)+'T12:00:00')
        : new Date();
      ds.darRows.push(...parseDARData(wb, dateHint));
    }
    else if(type==='pmix') {
      const pmx = parsePMixData(wb);
      Object.assign(ds.pmixData, pmx.byFamily ? {[filename||'pmix']: pmx} : {});
    }
      else if(type==='inventory'){const ir=parseInventoryData(wb,filename||'');if(ir.length)ds.inventoryRows.push(...ir);}
      // On-Hand / Variance Stat manual uploads (QSRSoft compliance-pause fallback) — session-only,
      // same as ds.inventoryRows just above: never OPFS-persisted, re-upload each session. Merged
      // as gap-fill (never overriding a cloud-pulled (loc,wrin)) by mergeManualGapFill()
      // (src/engine/eom-inventory.js) at each real consumer's own data-loading call site.
      else if(type==='onhand'){if(!ds.onHandRows)ds.onHandRows=[];const or=parseOnHandData(wb,filename||'');if(or.length)ds.onHandRows.push(...or);}
      else if(type==='variance'){if(!ds.varianceRows)ds.varianceRows=[];const vr=parseVarianceData(wb,filename||'');if(vr.length)ds.varianceRows.push(...vr);}
      else if(type==='records') Object.assign(ds.records,parseRecords(wb));
      else{
        // Auto-detect sheets in combined workbook
        const sh={
          labor:wb.SheetNames.find(s=>s.toLowerCase().includes('labor'))||wb.SheetNames[0],
          ops:wb.SheetNames.find(s=>s.toLowerCase()==='service'||s.toLowerCase().startsWith('service'))||null,
          ctrl:wb.SheetNames.find(s=>s.toLowerCase()==='controls'||s.toLowerCase().startsWith('controls'))||null,
          weather:wb.SheetNames.find(s=>s.toLowerCase().includes('weather'))||null,
          targets:wb.SheetNames.find(s=>s.toLowerCase().includes('target'))||null,
        };
        if(sh.labor)  ds.laborRows.push(...parseLaborData(wb,sh.labor));
        if(sh.ops)    ds.opsRows.push(...parseOpsData(wb,sh.ops));
        if(sh.ctrl)   ds.ctrlRows.push(...parseCtrlData(wb,sh.ctrl));
        if(sh.weather)ds.weatherRows.push(...parseWeatherData(wb,sh.weather));
        if(sh.targets){const yy=parseYearlyTargets(wb);Object.assign(ds.targets,Object.keys(yy).length>0?yy:parseTargets(wb,sh.targets));_saveYearlyTargetsAsync(yy,filename,false);}
      }
    }catch(e){console.warn('Parse error:',type,e);}
  }
  // #197 Slice 1 (v4.983): autoTagHolidays used to run here on every single data load —
  // every upload, every session restore — and materialize a userEvents row per (loc,date)
  // for every HOLIDAY_MAP entry in range. That is the exact mechanism the design doc traced
  // 25,783 org_events rows to ("27 rows per date... US federal holiday calendar"): fully
  // automatic, zero owner action, compounding across months of uploads. It was also pure
  // redundant computation — HOLIDAY_MAP/isHoliday() (utils/holidays.js) is a global,
  // loc-independent calendar already consulted directly by forecast.js's holiday adjustment
  // (getHolidayAdj) and LY-exclusion (_ly364IsHoliday) logic, neither of which ever needed a
  // materialized userEvents row to work. Removed here; the OTHER 3 holiday-tagging paths in
  // this codebase (calendar.js's Review Pack auto-tag, analytics.js's "Tag All Holidays"
  // button, store-dash.js's "Auto-Tag Holidays" button) are left untouched — those are
  // explicit, bounded, owner-clicked actions, not the silent-runaway one, and are a separate
  // decision the owner hasn't made yet. See memory/project-events-redesign.md §9.
  function bIdx(rows){const idx={};for(const r of rows){if(!r.loc||!r.date)continue;const k=r.loc+'_'+dKey(r.date);if(!idx[k])idx[k]=[];idx[k].push(r);}return idx;}
  // Weather-specific index: keyed by date only (station ID irrelevant for regional OK weather)
  function bWxIdx(rows){
  const idx={};
  for(const r of rows){
    if(!r.date) continue;
    const dk=dKey(r.date);
    // Per-store key for Open-Meteo data (loc-specific lookup)
    if(r.loc) idx[String(r.loc)+'_'+dk]=r;
    // Date-only key for backward compat (keeps first entry per date)
    if(!idx[dk]) idx[dk]=r;
  }
  return idx;
}
  ds.laborIdx=bIdx(ds.laborRows);ds.opsIdx=bIdx(ds.opsRows);
  ds.ctrlIdx=bIdx(ds.ctrlRows);ds.weatherIdx=bIdx(ds.weatherRows);
  ds.laborByLoc=bLocIdx(ds.laborRows);ds.opsByLoc=bLocIdx(ds.opsRows);
  ds.ctrlByLoc=bLocIdx(ds.ctrlRows);ds.darByLoc=bLocIdx(ds.darRows);
  ds.wxByDate=bWxIdx(ds.weatherRows); // date-only lookup — station ID irrelevant for regional OK
  annotateAutoFirstFlags(ds); // sets ds.loaded/ds.storeIds -- auto-first-aware, see definition above
  for(const r of ds.laborRows){if(r.sales>0){if(!ds.lastActual[r.loc]||r.date>ds.lastActual[r.loc])ds.lastActual[r.loc]=r.date;}}
  // #191: deliberately does NOT trigger metric-source.js's auditRows lazy-fill here — measured,
  // not assumed: ds.empRisk is written in 5 places across this file/session.js/App.js and read
  // in NONE (grepped 2026-08-11). Wiring a trigger to keep computing an unread field would
  // re-introduce the exact eager-load cost #191 removes, for zero consumer benefit. If empRisk
  // ever gets a real reader, that reader should trigger the fill itself (same pattern as
  // store-analytics.js's RegisterAuditTab), not this always-runs pipeline stage.
  if(ds.auditRows.length>0)ds.empRisk=analyzeRegisterAudit(ds.auditRows);
  return ds;
}


function computeOpsScore(p,t,sc){
  let score=0,max=0;
  if(t.tOepe>0&&p.oepe>0){max+=15;if(p.oepe<=t.tOepe)score+=sc.oepeT1pts;else if(p.oepe<=t.tOepe+sc.oepeT2gap)score+=sc.oepeT2pts;else if(p.oepe<=t.tOepe+sc.oepeT3gap)score+=sc.oepeT3pts;}
  if(t.tKvst>0&&p.kvst>0){max+=sc.kvstMaxPts;if(p.kvst<=t.tKvst)score+=sc.kvstMaxPts;else if(p.kvst<=t.tKvst*sc.kvstPartialPct)score+=sc.kvstPartialPts;}
  // #150/#178 item 6: p.kvsu>0 rejected a genuine 0% (a store never using the 2nd-side KVS
  // window at all) as "no data," so it never scored — discarded, not graded as poor. A
  // presence check (!=null) lets a real zero be scored on its own (bad) merits.
  if(t.tKvsu>0&&p.kvsu!=null){max+=sc.kvsuMaxPts;if(p.kvsu>=t.tKvsu)score+=sc.kvsuMaxPts;else if(p.kvsu>=t.tKvsu*sc.kvsuPartialPct)score+=sc.kvsuPartialPts;}
  // #181 (2026-08-11): park is REMOVED from scoring, not retuned — reverts the #150/#178 item 6
  // asymmetric band (and a taper design that never shipped). The owner's own explanation of what
  // parking is FOR settled it: "keep the wheels moving... park cars with complex orders or other
  // operational barriers." A quadrant-diagnostic measurement (27 stores, park% x OEPE w/o Park)
  // showed the district's heaviest parkers (Elgin 30.5%, Ponce de Leon 33.6%) also beat the
  // median on flow — the tool working as intended — while several near-zero parkers sat at or
  // below median flow, refuting "under-parking stalls the line" for them too. A single-axis band
  // scores both of those as failures; both are fine. See engine/park-oepe-quadrant.js for the
  // diagnostic that replaces it (park% x OEPE, not a score component). tPark and DEF_SETTINGS'
  // parkMaxPts/parkPartialPct/parkPartialPct-derived constants are unused for scoring now but
  // deliberately left in constants.js — #174 may still want tPark as a target the diagnostic's
  // quadrant split can reference, and removing unused config isn't this issue's job.
  if(t.tTpph>0&&p.tpph>0){max+=sc.tpphMaxPts;if(p.tpph>=t.tTpph)score+=sc.tpphMaxPts;else if(p.tpph>=t.tTpph*sc.tpphT2pct)score+=sc.tpphT2pts;else if(p.tpph>=t.tTpph*sc.tpphT3pct)score+=sc.tpphT3pts;}
  // #153 defect 2: this used to read t.tLabor directly — a field the monthly-approval cycle
  // never populates (it writes tCrewLabor, via monthly_targets.crew_labor_pct). Routed through
  // the named resolver (labor-basis.js) instead of a second inline field name, so the score and
  // computeLaborRow (engine/labor-analysis.js) always grade the same number.
  const laborTarget=resolveLaborTarget(t);
  if(laborTarget>0&&p.laborPct>0){max+=sc.laborMaxPts;const g=Math.abs(p.laborPct-laborTarget);if(g<=sc.laborT1gap)score+=sc.laborMaxPts;else if(g<=sc.laborT2gap)score+=sc.laborT1pts;else if(g<=sc.laborT3gap)score+=sc.laborT2pts;}
  return max?+(score/max*100).toFixed(1):50;
}

// Data-integrity sweep, signature #5 (2026-08-09): this function used to score every component
// off a bare `||0` with NO data-presence check at all — unlike its sibling computeOpsScore just
// above, which gates every term on `t.X>0&&p.X>0`. Since every one of these metrics is
// "lower is better," a store with NO controls data (cashOSPct/tRedAPct/otHrs/cashRefCnt/discPct
// all missing) defaulted every term to 0 and scored it as PERFECT — producing ctrlScore≈100 and
// triggering buildBrief's "STRENGTH — CONTROLS ELITE... cash integrity model" for a store with
// literally no data. Fixed using p._cov (forecast.js compute6wk's observation-count map, built
// for exactly this — previously only store-dash.js's Controls table read it) to skip scoring an
// uncovered component and shrink the denominator by that component's point-share instead, so a
// fully-covered store's score is numerically UNCHANGED (denominator starts at the same 40 the
// original hardcoded) and a partially/never-covered store no longer scores as if every missing
// metric were a verified zero.
function computeCtrlScore(p,sc){
  let score=0,max=40;
  const cov=p._cov||{};
  const{cashPts,tredPts,otPts,refundPts,discPts}=sc;
  if((cov.cashOSPct||0)>0){const ac=Math.abs(p.cashOSPct||0);
    if(ac<=sc.cashT1)score+=cashPts[0];else if(ac<=sc.cashT2)score+=cashPts[1];else if(ac<=sc.cashT3)score+=cashPts[2];else if(ac<=sc.cashT4)score+=cashPts[3];
  }else max-=10;
  if((cov.tRedAPct||0)>0){const tra=p.tRedAPct||0;
    if(tra<=sc.tredT1)score+=tredPts[0];else if(tra<=sc.tredT2)score+=tredPts[1];else if(tra<=sc.tredT3)score+=tredPts[2];
  }else max-=6;
  score+=3; // flat structural allowance — no per-metric coverage signal maps to it, unchanged from original
  if((cov.otHrs||0)>0){const ot=p.otHrs||0;
    if(ot<=sc.otT1)score+=otPts[0];else if(ot<=sc.otT2)score+=otPts[1];else if(ot<=sc.otT3)score+=otPts[2];else if(ot<=sc.otT4)score+=otPts[3];
  }else max-=8;
  if((cov.cashRefCnt||0)>0){const rc=p.cashRefCnt||0;
    if(rc<=sc.refundT1)score+=refundPts[0];else if(rc<=sc.refundT2)score+=refundPts[1];else if(rc<=sc.refundT3)score+=refundPts[2];
  }else max-=6;
  if((cov.discPct||0)>0){const dp=p.discPct||0;
    if(dp<=sc.discT1)score+=discPts[0];else if(dp<=sc.discT2)score+=discPts[1];else if(dp<=sc.discT3)score+=discPts[2];
  }else max-=6;
  return max>0?+Math.min(100,score/max*100).toFixed(1):50; // zero coverage at all → neutral, matching computeOpsScore's own no-data fallback
}

// Trend-blended score (owner-requested 2026-11-04, memory/plan-ops-ctrl-score-redesign-
// 2026-11-04.md): blends the flat actual-vs-target base score (computeOpsScore/computeCtrlScore,
// UNCHANGED by this function) with a damped, capped contribution from the store's own score
// trend -- vel.opsScore/vel.ctrlScore, buildStore's existing "2wk score minus 4wk score" delta.
// A store improving moves above its flat base score; a store declining moves below it; a store
// with no resolvable trend (vel===null, e.g. too little history, or the demo/synthetic data
// path) returns the base score unchanged, never a fabricated trend.
//
// This is the ADDITIVE piece only -- opsScore/ctrlScore themselves are never touched, so every
// existing sort/rollup/coaching-threshold consumer keeps reading exactly what it always has.
// opsScoreBlended/ctrlScoreBlended are new, separate fields a caller opts into.
function computeTrendBlendedScore(baseScore, trendDelta, sc) {
  if (baseScore == null) return baseScore;
  if (trendDelta == null || !Number.isFinite(trendDelta)) return baseScore;
  const damp = sc?.trendDamp ?? 0.5, cap = sc?.trendCap ?? 8;
  const contribution = [trendDelta * damp, -cap, cap].sort((a, b) => a - b)[1]; // clamp via MEDIAN(-cap, x*damp, cap)
  return +Math.max(0, Math.min(100, baseScore + contribution)).toFixed(1);
}

function normalizeScores(stores,mode){
  if(!mode||mode==='absolute'||!stores||!stores.length)return stores;
  if(mode==='relative'){
    const allO=stores.map(s=>s.opsScore),allC=stores.map(s=>s.ctrlScore);
    const mxO=Math.max(...allO),mnO=Math.min(...allO),mxC=Math.max(...allC),mnC=Math.min(...allC);
    return stores.map(s=>({...s,opsScore:mxO===mnO?80:+(60+40*((s.opsScore-mnO)/(mxO-mnO))).toFixed(1),ctrlScore:mxC===mnC?80:+(60+40*((s.ctrlScore-mnC)/(mxC-mnC))).toFixed(1)}));
  }
  if(mode==='optimistic')return stores.map(s=>({...s,opsScore:+Math.min(100,s.opsScore*1.12+5).toFixed(1),ctrlScore:+Math.min(100,s.ctrlScore*1.12+5).toFixed(1)}));
  return stores;
}

// Review S4 (Duet card 2): the STRENGTH lines below used to quote p.cashOSPct (42-day mean of daily %s)
// while the cash ALERT on the same card quotes the 30-day dollar-weighted figure — two numbers, no
// labels. Quote the shared evaluator's figure (and its window) whenever it has one; fall back to the
// 6-week mean only for a hand-built `p`, labelled as such. Still independent of the evaluator and left
// alone on purpose: computeCtrlScore's cash tiers (6-week mean, a score input), the velocity `_vd`
// cashOS delta (2wk vs 4wk means, a trend not a level), tolerance-status.js and the metricAvg one-pagers.
function _cashFigTxt(p){
  const ci=p&&p._cashIntegrity;
  if(ci&&ci.pct!=null) return (ci.pct*100).toFixed(2)+'% (last '+ci.windowDays+' days)';
  return ((p.cashOSPct||0)*100).toFixed(2)+'% (6-wk avg)';
}
function buildBrief(p,t,os,cs,pSales,pLY,ds,loc){
  const f=[];const tR2p=t.tR2p||90;
  // #164: resolved once for this store's findings — same basis buildStore's computeOpsScore
  // call and TREND ALERT already use, so the score and the WATCH-LABOR text below always cite
  // the same number.
  const laborTarget=resolveLaborTarget(t);

  // ── CRITICAL FLAGS ────────────────────────────
  // Coverage guard (2026-12-15, memory/finding-cash-sheet-os-pct-never-derived-2026-12-15.md):
  // cash_sheet_daily's cash_os_pct sat at a literal 0 on every one of 4,563 rows (the Cash
  // Sheet Extract report has no %-column at all; parseCashSheet never derived one from
  // cash_os/all_net_sales, so parsePct(undefined) silently returned 0) while the underlying
  // cash_os DOLLAR figure was real and often large — the parser is now fixed to derive the
  // % going forward, but a lot of that stale history is still sitting in the table un-migrated
  // (owner sign-off needed for a bulk historical rewrite). Gating this CRITICAL flag on
  // p._cov.cashOSPct (the same "how many real days actually resolved" coverage map
  // computeCtrlScore already uses, just above) means it only fires once at least 5 real
  // store-days of the corrected pipeline have actually backed the average — not off a single
  // leftover stale-zero row, and not off an average diluted by a pile of them.
  // 🛑 Owner-approved course correction (2026-12-15, same dispatch as the backfill below):
  // gate this on an ACTUAL verification check, not just on the parser fix having shipped.
  // p._cashOSMaskedZero (forecast.js's compute6wk, cashOSPctMaskedZero in metric-source.js)
  // re-derives whether any day in this store's window still shows the exact masking signature
  // (a stored 0% next to a real nonzero dollar figure) EVERY time this runs — so a still-
  // un-backfilled row, a partial backfill, or a future parser regression demotes this to a
  // WATCH instead of silently re-firing the same false-positive CRITICAL wave the backfill
  // was written to end.
  // Duet third-check card 2 (2026-12-15): this block used to grade p.cashOSPct (a 42-day mean of daily
  // percentages, fed first by the early emailed snapshot) with its own copy of the 0.5% line and its
  // own sentence. It now asks the ONE evaluator (cash-integrity.js) — 30 days, Σ$÷Σsales, settled
  // Operations Report days first — and takes the finding text from the same module, so the count of
  // CRITICAL cards, the District View cards and the store's own page can never disagree. The gates
  // above (>=5 real days, masked-zero check) live inside the evaluator now; a hand-built `p` with no
  // `ds` goes through cashIntegrityFromP, which applies the same two gates to what it was handed.
  const _ci=p._cashIntegrity||cashIntegrityFromP(p);
  const _ciF=cashIntegrityFinding(_ci,STORE_NAMES[loc]||('Store '+loc));
  if(_ciF) f.push(_ciF);
  if((t.tRedAPct||0)>0&&(p.tRedAPct||0)>t.tRedAPct*1.5) f.push({rule:'tRedAfter',t:'crit',m:'CRITICAL — POS INTEGRITY: Post-close T-Reds at '+((p.tRedAPct||0)*100).toFixed(2)+'% vs '+(t.tRedAPct*100).toFixed(2)+'% target ('+((p.tRedAPct/t.tRedAPct-1)*100).toFixed(2)+'% over). After-close voids are the easiest and most common mechanism for skimming. Cross-reference register video for all after-hours activity.'});
  if((p.otHrs||0)>5) f.push({rule:'overtime',t:'crit',m:'CRITICAL — OVERTIME: Averaging '+(p.otHrs||0).toFixed(1)+' hrs/day of OT. At '+'$'+(p.avgRate||12).toFixed(2)+'/hr avg rate, this is adding ~$'+Math.round((p.otHrs||0)*1.5*(p.avgRate||12))+'/day in premium cost. Primary cause is typically scheduling structure, not traffic volume. Immediate schedule restructure required.'});
  if(p.hasPettyCash) f.push({rule:'pettyCash',t:'crit',m:'CRITICAL — PETTY CASH: Activity detected. This organization does not use petty cash — any amount present is an automatic integrity flag requiring immediate investigation.'});
  if(p.depositSuspect) f.push({rule:'deposit',t:'crit',m:'CRITICAL — DEPOSIT: Avg deposit is '+((p.depositVsSalesRatio||0)*100).toFixed(2)+'% of sales vs '+p.depositBaseline+' expected baseline for this location. Consistent shortfall is a cash diversion indicator. Cross-reference deposit slips vs POS daily reports.'});

  // ── CROSS-SIGNAL INTEGRITY ──────────────────
  if(p.r2pSuspect&&(p.tRedAPct||0)>(t.tRedAPct||.003)*1.2) f.push({rule:'compound',t:'crit',m:'INTEGRITY ALERT — COMPOUND SIGNAL: R2P averaging '+Math.round(p.r2p||0)+'s (below 60s — early serve-off pattern) AND T-Red After elevated at '+((p.tRedAPct||0)*100).toFixed(2)+'%. Both signals appearing together strongly indicate order manipulation. Do not address separately — this warrants a coordinated video/register review.'});
  else if(p.r2pSuspect) f.push({rule:'r2p',t:'crit',m:'INTEGRITY ALERT — R2P: Averaging '+Math.round(p.r2p||0)+'s, below 60s threshold. Historically indicates orders served off EXPO monitor before food is ready, creating artificially fast times. Cross-reference EXPO reports and line video.'});
  else if((p.r2p||0)>tR2p+15) f.push({rule:'r2pDineIn',t:'watch',m:'WATCH — DINE-IN SPEED: R2P at '+Math.round(p.r2p||0)+'s vs '+tR2p+'s corporate target. Dine-in service lagging. Review EXPO workflow, kitchen-to-counter handoff, and crew positioning during service windows.'});

  // ── SCHEDULING COMPLIANCE ───────────────────
  if(p.floorCompliance!==null&&p.floorCompliance!==undefined&&(p.floorMgmtNeeded||0)>0){
    if(p.floorCompliance<0.75) f.push({rule:'floorCrit',t:'crit',m:'CRITICAL — SCHEDULING: Floor management compliance at '+((p.floorCompliance||0)*100).toFixed(2)+'%. Managers are not notating required floor hours on schedules. This inflates variable hour allocation and artificially increases labor cost calculations. Fix schedules before addressing labor%.'});
    else if(p.floorCompliance<0.90) f.push({rule:'floorWatch',t:'watch',m:'WATCH — SCHEDULING: Floor management compliance at '+((p.floorCompliance||0)*100).toFixed(2)+'% (target ≥90%). Incomplete floor hour notations are causing variable hour over-allocation. Coaching needed on schedule-building process.'});
    else f.push({rule:'floorOk',t:'ok',m:'STRENGTH — SCHEDULING: Floor management compliance at '+((p.floorCompliance||0)*100).toFixed(2)+'%. Managers are correctly notating floor hours, enabling accurate variable hour allocation and reliable labor modeling.'});
  }

  // ── OPS WATCH FLAGS ─────────────────────────
  if((t.tOepe||0)>0&&(p.oepe||0)>t.tOepe+15){
    // Duet card 13(d): the old gap/30s x 4 "abandoned cars" estimate had no
    // source anywhere -- abandonment is not a measured field (HME line-abandonment feed isn't connected,
    // memory/data-acquisition-shopping-list.md section M). Removed rather than cited; the gap itself is real.
    f.push({rule:'oepe',t:'watch',m:'WATCH — OEPE: '+Math.round(p.oepe||0)+'s vs '+t.tOepe+'s target (+'+Math.round((p.oepe||0)-t.tOepe)+'s). Primary drivers are typically window staffing, beverage positioning, and pull-time execution. Review order-to-pull sequence and window crew alignment.'});
  } else if((t.tOepe||0)>0&&(p.oepe||0)>0&&(p.oepe||0)<=t.tOepe) {
    f.push({rule:'oepeOk',t:'ok',m:'STRENGTH — OEPE: '+Math.round(p.oepe||0)+'s vs '+t.tOepe+'s target. Drive-thru speed is meeting store-specific standard. Window execution and pull-time management are working.'});
  }

  if((laborTarget||0)>0&&(p.laborPct||0)>laborTarget+.02) f.push({rule:'labor',t:'watch',m:'WATCH — LABOR: '+((p.laborPct||0)*100).toFixed(2)+'% vs '+(laborTarget*100).toFixed(2)+'% target (+'+(Math.round(((p.laborPct||0)-laborTarget)*100*100)/100)+'%). '+((p.otHrs||0)>2?'Overtime is the primary driver ($'+Math.round((p.otHrs||0)*1.5*(p.avgRate||12))+'/day premium). Restructure scheduling before cutting crew.':'Likely a volume-vs-schedule alignment issue. Review schedule build process and floor hour compliance.')});

  if((p.discPct||0)>.065) f.push({rule:'discounts',t:'watch',m:'WATCH — DISCOUNTS: '+((p.discPct||0)*100).toFixed(2)+'% of sales. P90 across district is 6.5%. Verify against active LTO calendar. Unauthorized discounting erodes net sales without corresponding traffic benefit.'});

  if((t.tPark||0)>0&&(p.park||0)>t.tPark*1.3) f.push({rule:'parking',t:'watch',m:'WATCH — DT PARKING: '+((p.park||0)*100).toFixed(2)+'% vs '+(t.tPark*100).toFixed(2)+'% target. Kitchen is not keeping pace with DT demand. Review pull-time targets, pre-assembly process, and expediter positioning.'});

  if((t.tTpph||0)>0&&(p.tpph||0)>0&&(p.tpph||0)<t.tTpph*.9) f.push({rule:'tpph',t:'watch',m:'WATCH — THROUGHPUT: TPPH at '+(p.tpph||0).toFixed(2)+' vs '+t.tTpph.toFixed(1)+' target. Throughput is below standard — crew is not processing transactions efficiently relative to schedule. Review peak staffing alignment and window crew deployment.'});

  if((p.posOverCnt||0)>5) f.push({rule:'posOver',t:'watch',m:'WATCH — POS OVERRINGS: Averaging '+(p.posOverCnt||0).toFixed(1)+' overrings/day (target ≤5). Overrings are the operational equivalent of T-Reds — items voided after being added to an order. Pattern warrants manager-level review of POS activity.'});

  // ── DISPATCH #94 PHASE 3 — TOL-BASED FINDINGS ────────────────────────────
  // Reuses the SAME tol comparison Phase 1 shipped for UnifiedTargetsPanel's KPI table and
  // Phase 2 shipped for the district rollup tile (engine/tolerance-status.js's
  // tolStatusesForStore / tolStatus — one implementation, not re-derived here). Only for
  // metrics with NO existing dedicated finding above (oepe/labor/park/tpph/r2p already have
  // their own, richer rules with store-specific context) — this closes a real gap: the FOB
  // waste family (Comp/Raw Waste, Condiment, Emp Meal, Stat Var, Base Food, FOB-Over-Base,
  // Total Food Cost), Crew Labor %, and KVS Time had NO finding coverage at all before this,
  // so an out-of-tolerance store on any of them never surfaced in GMCoachingBrief or
  // AttentionPanel. TOL_FINDING_ACTION's key set IS the exclusion list — a metric absent from
  // it (oepe/labor/park/tpph/r2p, plus any metric with no offKey) is deliberately skipped here
  // rather than double-flagged under a second, conflicting threshold.
  const TOL_FINDING_ACTION = {
    kvst:    'Review kitchen make-line staffing and build sequencing during peak windows.',
    crewlbr: 'Review crew scheduling against the posted labor guide before adjusting hours further.',
    baseFd:  'Review theoretical food cost against actual usage — likely a recipe, waste-logging, or portioning gap.',
    fob:     'Review the Food-Over-Base build for over-portioning, waste, or unrecorded promo/discount usage.',
    fobTot:  'Review the full P&L food cost build — base food, waste, condiments, and promos together.',
    compW:   'Review comp entries for accuracy and manager sign-off before they roll into food cost.',
    rawW:    'Review raw waste logging and prep-to-order discipline in the kitchen.',
    cond:    'Review condiment portioning and packet counts against the standard build.',
    empMl:   'Review employee meal logging against the posted meal policy.',
    statV:   'Review inventory counts and the count-cycle process for this store.',
  };
  const _fmtTol = (v, unit) => v == null ? '—'
    : unit === 's' ? Math.round(v) + 's'
    : unit === '%' ? (v * 100).toFixed(2) + '%'
    : unit === '$' ? '$' + v.toFixed(2)
    : v.toFixed(2);
  // The message body is built once per metric via _tolBody, but each push below still writes
  // its rule id and severity as plain literals rather than assembling them from a template —
  // finding-rules.test.js statically greps this file for that exact literal shape (the same
  // shape every other finding in this function already uses), so a templated rule/severity
  // would be invisible to that guard. Literal pushes keep these new findings covered by the
  // same "would this verification still pass if reverted" bar the rest of buildBrief is held to.
  const _tolBody = (e, action) => (e.status === 'red' ? 'CRITICAL' : 'WATCH') + ' — ' + e.label.toUpperCase() + ': ' +
    _fmtTol(e.cur, e.unit) + ' vs ' + _fmtTol(e.off, e.unit) + ' target (' + (e.cur > e.off ? '+' : '-') +
    _fmtTol(Math.abs(e.cur - e.off), e.unit) + ', tolerance ' + _fmtTol(e.tol, e.unit) + '). ' + action;
  // #1221: pass buildStore's own already-merged `t` (settings.targets < ds.targets <
  // DEFAULT_TARGETS, fixed earlier this morning) as officialTarget instead of letting
  // tolStatusesForStore re-derive one from ds alone -- buildBrief has no `settings` param of
  // its own to pass through, and t is already the correct merged object (same tOepe/tKvst/etc.
  // field shape tolMergedTarget produces).
  const _tol = ds ? Object.fromEntries(tolStatusesForStore(ds, loc, { officialTarget: t }).map(e => [e.metricId, e])) : {};
  if (_tol.kvst && _tol.kvst.status === 'red') f.push({rule:'tolKvst', t:'crit', m:_tolBody(_tol.kvst, TOL_FINDING_ACTION.kvst)});
  else if (_tol.kvst && _tol.kvst.status === 'yellow') f.push({rule:'tolKvst', t:'watch', m:_tolBody(_tol.kvst, TOL_FINDING_ACTION.kvst)});
  if (_tol.crewlbr && _tol.crewlbr.status === 'red') f.push({rule:'tolCrewlbr', t:'crit', m:_tolBody(_tol.crewlbr, TOL_FINDING_ACTION.crewlbr)});
  else if (_tol.crewlbr && _tol.crewlbr.status === 'yellow') f.push({rule:'tolCrewlbr', t:'watch', m:_tolBody(_tol.crewlbr, TOL_FINDING_ACTION.crewlbr)});
  if (_tol.baseFd && _tol.baseFd.status === 'red') f.push({rule:'tolBaseFd', t:'crit', m:_tolBody(_tol.baseFd, TOL_FINDING_ACTION.baseFd)});
  else if (_tol.baseFd && _tol.baseFd.status === 'yellow') f.push({rule:'tolBaseFd', t:'watch', m:_tolBody(_tol.baseFd, TOL_FINDING_ACTION.baseFd)});
  if (_tol.fob && _tol.fob.status === 'red') f.push({rule:'tolFob', t:'crit', m:_tolBody(_tol.fob, TOL_FINDING_ACTION.fob)});
  else if (_tol.fob && _tol.fob.status === 'yellow') f.push({rule:'tolFob', t:'watch', m:_tolBody(_tol.fob, TOL_FINDING_ACTION.fob)});
  if (_tol.fobTot && _tol.fobTot.status === 'red') f.push({rule:'tolFobTot', t:'crit', m:_tolBody(_tol.fobTot, TOL_FINDING_ACTION.fobTot)});
  else if (_tol.fobTot && _tol.fobTot.status === 'yellow') f.push({rule:'tolFobTot', t:'watch', m:_tolBody(_tol.fobTot, TOL_FINDING_ACTION.fobTot)});
  if (_tol.compW && _tol.compW.status === 'red') f.push({rule:'tolCompW', t:'crit', m:_tolBody(_tol.compW, TOL_FINDING_ACTION.compW)});
  else if (_tol.compW && _tol.compW.status === 'yellow') f.push({rule:'tolCompW', t:'watch', m:_tolBody(_tol.compW, TOL_FINDING_ACTION.compW)});
  if (_tol.rawW && _tol.rawW.status === 'red') f.push({rule:'tolRawW', t:'crit', m:_tolBody(_tol.rawW, TOL_FINDING_ACTION.rawW)});
  else if (_tol.rawW && _tol.rawW.status === 'yellow') f.push({rule:'tolRawW', t:'watch', m:_tolBody(_tol.rawW, TOL_FINDING_ACTION.rawW)});
  if (_tol.cond && _tol.cond.status === 'red') f.push({rule:'tolCond', t:'crit', m:_tolBody(_tol.cond, TOL_FINDING_ACTION.cond)});
  else if (_tol.cond && _tol.cond.status === 'yellow') f.push({rule:'tolCond', t:'watch', m:_tolBody(_tol.cond, TOL_FINDING_ACTION.cond)});
  if (_tol.empMl && _tol.empMl.status === 'red') f.push({rule:'tolEmpMl', t:'crit', m:_tolBody(_tol.empMl, TOL_FINDING_ACTION.empMl)});
  else if (_tol.empMl && _tol.empMl.status === 'yellow') f.push({rule:'tolEmpMl', t:'watch', m:_tolBody(_tol.empMl, TOL_FINDING_ACTION.empMl)});
  if (_tol.statV && _tol.statV.status === 'red') f.push({rule:'tolStatV', t:'crit', m:_tolBody(_tol.statV, TOL_FINDING_ACTION.statV)});
  else if (_tol.statV && _tol.statV.status === 'yellow') f.push({rule:'tolStatV', t:'watch', m:_tolBody(_tol.statV, TOL_FINDING_ACTION.statV)});

  // ── SPECIFIC STRENGTHS ────────────────────────
  const critOrWatch = f.some(x=>x.t==='crit'||x.t==='watch');
  if(!critOrWatch) {
    if(cs>=90) f.push({rule:'ctrlElite',t:'ok',m:'STRENGTH — CONTROLS ELITE ('+cs+'/100): Cash O/S '+_cashFigTxt(p)+' · T-Red After '+((p.tRedAPct||0)*100).toFixed(2)+'% · Drawer Opens '+(p.drawerOpens||0).toFixed(1)+'/day. All controls metrics within excellent ranges. This store is a cash integrity model.'});
    else if(cs>=80) f.push({rule:'ctrlStrong',t:'ok',m:'STRENGTH — CONTROLS ('+(cs)+'/100): Cash handling, POS activity, and refund patterns are within acceptable ranges. Cash O/S '+_cashFigTxt(p)+' · T-Red After '+((p.tRedAPct||0)*100).toFixed(2)+'%.'});
    if(os>=90) f.push({rule:'opsElite',t:'ok',m:'STRENGTH — OPS ELITE ('+os+'/100): OEPE '+(p.oepe>0?Math.round(p.oepe)+'s':' on target')+' · TPPH '+(p.tpph||0).toFixed(2)+' · DT Parked '+((p.park||0)*100).toFixed(2)+'%. Exceptional operational execution across speed, throughput, and positioning metrics.'});
    else if(os>=80) f.push({rule:'opsStrong',t:'ok',m:'STRENGTH — OPS ('+os+'/100): Speed and throughput are performing well vs store-specific targets. OEPE '+(p.oepe>0?Math.round(p.oepe)+'s / target '+t.tOepe+'s':'')+' · TPPH '+(p.tpph||0).toFixed(2)+'.'});
  }

  if(f.length===0) f.push({rule:'allClear',t:'ok',m:'All monitored metrics are within normal ranges across Ops, Controls, Labor, and Scheduling. No flags raised.'});

  // ── RECORDS CONTEXT ───────────────────────────
  if(ds&&ds.records&&ds.records[loc]){
    const rec=ds.records[loc];
    const oepeRec=rec.oepe_no_parked||rec.oepe;
    if(oepeRec&&oepeRec.value>0&&(p.oepe||0)>0){
      const gap=Math.round((p.oepe||0)-oepeRec.value);
      if(gap>10) f.push({rule:'oepeRecord',t:'watch',m:'OPPORTUNITY — OEPE: Store record is '+oepeRec.value+'s ('+( oepeRec.date instanceof Date?oepeRec.date:new Date(oepeRec.date)).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})+'), '+gap+'s better than current '+Math.round(p.oepe||0)+'s avg. That capability has been demonstrated. It can be replicated.'});
    }
    const salesRec=rec.total_sales;
    if(salesRec&&salesRec.value>0) f.push({rule:'salesRecord',t:'ok',m:'RECORD — SALES: All-time best single day: '+f$(salesRec.value)+' ('+(salesRec.date instanceof Date?salesRec.date:new Date(salesRec.date)).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})+').'});
  }

  // ── SALES DECLINE ────────────────────────────
  // Trailing 28-day matched-day sales vs last year, sourced through the shared resolver
  // (engine/vs-ly.js) — never a hand-rolled raw-row filter. Distinct from pSales/pLY above
  // (a display-only total the caller computes separately) and from the FORECAST LINE below
  // (a model projection): this is a dedicated DETECTOR, because AttentionPanel only reads
  // f.t==='crit'/'warn'/'watch' and buildBrief previously had no sales-related finding type
  // at all besides the forecast line (t:'fc', which matches none of AttentionPanel's
  // filters) — so a pure sales decline, however severe, could never surface there.
  // Thresholds RE-VERIFIED 2026-08-10 through the corrected (partial-day-contamination
  // hotfix) window — the original measurement's window ended at literal Date.now(), which
  // inflated every store's apparent decline by matching today's still-filling partial day
  // against a full last-year day (see the hotfix note below). Re-pulled against the real
  // district 28-day distribution (26 of 27 stores with matched-day coverage): p10 is now
  // -7.28% (was measured -9.9% through the contaminated window), median -1.63% (~same).
  // Atoka (loc 10422) is still the sole outlier at -14.91% (was -15.4%), next-worst 32525 at
  // -10.91% (was -11.1%), then 35242 at -9.77% (was -9.9%). Conclusion is UNCHANGED — -12%/-8%
  // still cleanly separates Atoka alone as critical, 32525/35242 as watch, the other 23 clean
  // — the contamination shifted every number down without changing which stores clear which
  // floor, so both thresholds stand as originally set.
  if(ds&&ds.loaded){
    // End the window on the last CLOSED business day, not literal "now" — otherwise today's
    // still-filling partial day gets matched against a FULL last-year day (matchedVsLY's
    // own-row ly field is always a complete historical day), which understates cur relative
    // to ly and inflates every decline. Same defect family the swing alarm hit 2026-08-07
    // (see swing-feed.js's businessDate() doc) and store-dash.js:651 names by name —
    // signature #4.
    const lastClosed=lastClosedBusinessDay();
    const slRange={s:addD(lastClosed,-27),e:lastClosed};
    const sl=matchedVsLY(ds,loc,slRange,'sales');
    // Require at least half the window to have matched LY data — an aggregate built from a
    // handful of days is noise, not a sustained trend.
    if(sl.ly>0&&sl.days>=14){
      const gap=sl.cur-sl.ly;
      if(sl.pct<=-0.12&&gap<=-3000) f.push({rule:'salesCrit',t:'crit',m:'CRITICAL — SALES DECLINE: '+f$(sl.cur)+' vs '+f$(sl.ly)+' LY over the trailing 28 days ('+fPct(sl.pct,1)+', '+f$(Math.abs(gap))+' behind, '+sl.days+' matched days). This is a sustained decline, not a single bad week. Needs GM-level review: traffic/guest count, local competition, road or construction disruption, or a store-specific pricing/menu issue.'});
      else if(sl.pct<=-0.08&&gap<=-3000) f.push({rule:'salesWatch',t:'watch',m:'WATCH — SALES: '+f$(sl.cur)+' vs '+f$(sl.ly)+' LY over the trailing 28 days ('+fPct(sl.pct,1)+', '+f$(Math.abs(gap))+' behind, '+sl.days+' matched days). Running behind the district\'s typical spread — worth a closer look before it becomes sustained.'});
    }
  }

  // ── FORECAST LINE ────────────────────────────
  if(pLY>0) f.push({rule:'forecast',t:'fc',m:'AI FORECAST: '+f$(pSales)+' projected this period ('+fPct((pSales-pLY)/pLY)+' vs LY '+f$(pLY)+'). '+(pSales>=pLY?'Bullish — sustained momentum across T2/T4/T6 trend windows.':'Model reflects current operational headwinds and trend pressure. Improving ops factor will shift forecast upward.')});
  return f;
}

function buildStore(loc,ds,settings){
  // #153 defect 1: the caller (App.js) builds mergedTargets — DEFAULT_TARGETS < ds.targets <
  // ds.monthlyTargets < Targets-panel overrides < v2 monthly overrides — and passes it in as
  // settings.targets. This used to read ds.targets directly instead, silently discarding every
  // layer above it; mergedTargets was computed on every render and thrown away. settings.targets
  // now wins, with the old ds.targets/DEFAULT_TARGETS chain kept as a fallback for the (currently
  // theoretical) case of a caller that doesn't pass settings.targets.
  const t=(settings&&settings.targets&&settings.targets[loc])||(ds&&ds.targets&&ds.targets[loc])||DEFAULT_TARGETS[loc]||{};
  // #164: the resolved labor target, routed through the one named place (labor-basis.js)
  // instead of every reader picking a field name. Used by the TREND ALERT and `concern` below —
  // NOT by the seeded-demo-data block a few lines down, which deliberately reads t.tLabor raw
  // (see its own comment).
  const laborTarget=resolveLaborTarget(t);
  const name=STORE_NAMES[loc]||('Store '+loc);
  const sc=settings.scoring||DEF_SETTINGS.scoring;
  let p;
  let p2=null,p4=null;
  if(ds&&ds.loaded){
    const _bt0=performance.now();
    p=compute6wk(loc,ds,settings.weeksBack||6);
    p2=compute6wk(loc,ds,2);
    p4=compute6wk(loc,ds,4);
    if(window._perfStats) window._perfStats.compute6wk += (performance.now()-_bt0);
  }else{
    // Mock deterministic data for demo
    function sr(n){const s=loc.split('').reduce((a,c)=>a*31+c.charCodeAt(0),0);const x=Math.sin(s*(n+1))*10000;return x-Math.floor(x);}
    p={oepe:Math.round((t.tOepe||130)*(0.88+sr(1)*.28)),kvst:Math.round((t.tKvst||50)*(0.88+sr(2)*.28)),
      kvsu:Math.min(1,Math.max(.2,(t.tKvsu||.7)*(0.75+sr(3)*.4))),park:Math.min(.5,Math.max(.02,(t.tPark||.15)*(0.65+sr(4)*.65))),
      // #164 triage category D: seeded synthetic demo data (sr = deterministic PRNG), not a
      // grading path — reads t.tLabor directly on purpose, left alone. Do not "fix" this to
      // laborTarget; it only needs a plausible-looking number to shape fake data around.
      tpph:+((t.tTpph||5.5)*(0.82+sr(5)*.35)).toFixed(2),laborPct:+((t.tLabor||.21)*(0.9+sr(6)*.22)).toFixed(4),
      actVsNeed:(sr(6)-.5)*40,otHrs:+(sr(7)*6.5).toFixed(1),cashOSPct:+((sr(8)-.45)*.014).toFixed(5),
      tRedAPct:+((t.tRedAPct||.002)*(0.4+sr(9)*2.2)).toFixed(5),discPct:+(0.03+sr(10)*.055).toFixed(3),
      cashRefCnt:+(sr(11)*5).toFixed(1),spph:+(8+sr(12)*4).toFixed(2),avgRate:+(10+sr(13)*3).toFixed(2),
      posOverCnt:+(sr(14)*8).toFixed(1),drawerOpens:+(t.tDrawer||50)*(0.8+sr(15)*.4),
      empMealAmt:+(sr(16)*30).toFixed(2),mgrMealAmt:+(sr(17)*20).toFixed(2),manualRefAmt:+(sr(18)*80).toFixed(2),
      r2p:+(75+sr(19)*40).toFixed(0),r2pSuspect:false,floorCompliance:null,floorMgmtNeeded:0,
      hasPettyCash:false,depositSuspect:false,depositVsSalesRatio:null,oppCostDollar:+(sr(20)*100).toFixed(0)};
  }
  const os=computeOpsScore(p,t,sc);
  const cs=computeCtrlScore(p,sc);
  // Velocity: delta between the last 2 weeks (p2) vs the prior 2 weeks (implied by p4).
  // p4 = 4-week avg. Prior 2 weeks = (p4*4 - p2*2) / 2 → simplifies to (2*p4 - p2).
  // velocity = p2 - (2*p4 - p2) = 2*(p2 - p4). Divide by 2 so magnitude ≈ actual delta.
  const _vd = (a,b) => (a>0&&b>0) ? +(a-b).toFixed(4) : null;
  const vel = (ds&&ds.loaded&&p2&&p4) ? {
    oepe:    _vd(p2.oepe,    p4.oepe),
    tpph:    _vd(p2.tpph,    p4.tpph),
    laborPct:_vd(p2.laborPct,p4.laborPct),
    cashOS:  _vd(Math.abs(p2.cashOSPct||0), Math.abs(p4.cashOSPct||0)),
    opsScore:+(computeOpsScore(p2,t,sc)-computeOpsScore(p4,t,sc)).toFixed(0),
    ctrlScore:+(computeCtrlScore(p2,sc)-computeCtrlScore(p4,sc)).toFixed(0),
  } : null;
  // Trend-blended scores (owner-requested 2026-11-04) -- additive, computed right alongside
  // vel since that's the trend signal they blend in. os/cs (the base scores) are untouched.
  const osBlended=computeTrendBlendedScore(os, vel&&vel.opsScore, sc);
  const csBlended=computeTrendBlendedScore(cs, vel&&vel.ctrlScore, sc);
  // Ends on the last CLOSED business day, not literal "now" (signature #4) — a still-filling
  // today would sum into pSales as a partial day while its LY match is a full historical day,
  // understating pSales relative to pLY and inflating every consumer of this pair: the
  // displayed vs-LY figure, district totals, the ahead/behind-prior-year outlook, and the
  // at-risk threshold all read one direction worse than the real number.
  const lastClosed28=lastClosedBusinessDay();
  const cut4=addD(lastClosed28,-27);
  const now4=lastClosed28;
  let pSales=0,pLY=0;
  if(ds&&ds.loaded){
    // MATCHED-DAY vs-LY, via the SHARED auto-first resolver (engine/vs-ly.js's matchedVsLY —
    // the exact same call buildBrief's own SALES DECLINE finding above already makes with an
    // identical cut4/now4 window). Until 2026-12-15 this read ONLY ds.laborRows/laborByLoc
    // (the manual Labor Report) directly, never qsrActSummaryRows/salesLedgerRows — a standing-
    // rule violation (CLAUDE.md "Source data through the shared helpers — never filter raw rows
    // for a metric or a vs-LY in a panel") that buildBrief's own comment above already flagged
    // ("pSales/pLY above" being "a display-only total the caller computes separately" from the
    // correctly-sourced `sl` it builds for itself) without ever fixing the source.
    // MEASURED live 2026-12-15 against production `labor_rows`: the table has had no organic
    // upload since 2026-11-30, and the only rows inside a typical current 28-day window are a
    // 2026-12-06/2026-12-10 BULK BACKFILL covering just 2 of the 28 days per store (Nov 19 +
    // Nov 21) — pSales/pLY (and so the Patch Heatmap's "Sales" dimension, storeDimensions() /
    // patchDimensions() in views/patch-heatmap.js) was computing a district-wide matched-day
    // comparison off ~2 stale days, not the real trailing 28. matchedVsLY's own auto-first chain
    // (qsrActSummaryRows, which already carries dar_rows' live manual-DAR fallback since the
    // 2026-12-14 withDarAutoFallback fix — then laborRows, then salesLedgerRows) gets every
    // real store essentially full 28-day coverage instead. Matched-day-only semantics are
    // UNCHANGED (matchedVsLY implements the identical "a day counts on both sides only when
    // both have real data" rule this block used to hand-roll) — this is a data-SOURCE fix, not
    // a comparison-logic change. See memory/finding-patch-heatmap-sales-stale-laborrows-2026-12-15.md.
    const sl4=matchedVsLY(ds,loc,{s:cut4,e:now4},'sales');
    pSales=sl4.cur; pLY=sl4.ly;
  }else{
    function sr(n){const s=loc.split('').reduce((a,c)=>a*31+c.charCodeAt(0),0);const x=Math.sin(s*(n+1))*10000;return x-Math.floor(x);}
    const ap=(t.tOepe<=75?2800000:t.tOepe<=110?2100000:t.tOepe<=125?1750000:1400000)/52;
    pLY=Math.round(ap*(0.92+sr(12)*.16));
    pSales=Math.round(pLY*(1+(os+cs)/200*.14-.03+(sr(13)-.5)*.06));
  }
  const _bft0=performance.now();
  const findings=buildBrief(p,t,os,cs,pSales,pLY,ds,loc);
  if(window._perfStats) window._perfStats.buildBrief += (performance.now()-_bft0);

  // ── PREDICTIVE OEPE ALERT ──────────────────────────────────────────────────
  // Fires when OEPE is currently within target but velocity shows it getting worse.
  // vel.oepe > 0 means the 2-week avg is higher than the 4-week avg (deteriorating).
  if(vel&&vel.oepe!=null&&vel.oepe>2&&t.tOepe>0&&p.oepe>0&&p.oepe<=t.tOepe){
    const gap = t.tOepe - p.oepe;           // seconds under target (positive = within target)
    const ratePerWeek = vel.oepe / 2;       // vel.oepe is per 2-week delta → convert to per week
    const weeksToBreachEst = gap / ratePerWeek;
    if(weeksToBreachEst < 8 && weeksToBreachEst > 0) {
      findings.push({rule:'oepeTrend',t:'watch',m:'TREND ALERT — OEPE TRAJECTORY: Currently '+Math.round(p.oepe)+'s ('+Math.round(gap)+'s under target) but worsening at '+vel.oepe.toFixed(1)+'s per 2-week period. At this rate, store is on track to breach the '+Math.round(t.tOepe)+'s target in ~'+Math.round(weeksToBreachEst)+' week'+(weeksToBreachEst>=2?'s':'')+'. Address window crew alignment and pull-time execution before this becomes a flag.'});
    }
  }
  // Predictive labor drift alert. #164: gated + gap arithmetic on laborTarget (resolved above),
  // not t.tLabor directly — the number this warns against must match the number that scored.
  if(vel&&vel.laborPct!=null&&vel.laborPct>0.005&&laborTarget>0&&p.laborPct>0&&p.laborPct<=laborTarget){
    const gap = laborTarget - p.laborPct;
    const ratePerWeek = vel.laborPct / 2;
    const weeksToBreachEst = gap / ratePerWeek;
    if(weeksToBreachEst < 8 && weeksToBreachEst > 0) {
      findings.push({rule:'laborTrend',t:'watch',m:'TREND ALERT — LABOR TRAJECTORY: Currently '+(p.laborPct*100).toFixed(2)+'% (under the '+(laborTarget*100).toFixed(2)+'% target) but trending higher at '+((vel.laborPct||0)*100).toFixed(1)+'pp per 2 weeks. Projected to exceed target in ~'+Math.round(weeksToBreachEst)+' week'+(weeksToBreachEst>=2?'s':'')+'. Review scheduling trends before it becomes a finding.'});
    }
  }

  // Attach structured fields (severity/category/dollars/title/detail/loc) to every
  // finding, including the two trend alerts pushed above. Additive — t and m untouched.
  attachFindingMeta(findings,p,t,loc);

  const hasCrit=findings.some(f=>f.t==='crit');
  const concern=hasCrit?(findings.some(x=>x.rule==='cashOS'&&x.t==='crit')?'Cash O/S >0.5%':(p.tRedAPct||(t.tRedAPct||0)*1.5)>0&&(p.tRedAPct||0)>(t.tRedAPct||0)*1.5?'T-Red After elevated':(p.otHrs||0)>5?'OT >5 hrs/day':'Multiple flags'):((p.oepe||0)>t.tOepe+15&&t.tOepe>0)?'OEPE over target':((p.laborPct||0)>laborTarget+.02&&laborTarget>0)?'Labor% over target':null;
  const strength=!hasCrit?(cs>=90?'Controls: Elite':os>=90?'Ops: Elite':cs>=80?'Controls: Strong':os>=80?'Ops: Strong':null):null;
  const sc2=STORE_COORDS[loc]||{};
  // Item 9, UI/UX review 2026-12-15: STORE_COORDS (sc2) only ever carries lat/lon/tz — it has
  // never had a `state` field, so `state:sc2.state||''` was always '' for every one of the 27
  // real stores, FL included, and store-analytics.js's header fell back to its own literal
  // 'OK' default regardless of the real state (invisible for OK stores, actively wrong for FL
  // ones; this is what produced the reported "#31357, , OK" — the missing city left a bare
  // comma, and the state only happened to read correctly there because OK is also this
  // component's fallback). INV_ORG_COORDS[loc].state is a real, populated field for all 27
  // stores (constants.js) — use it instead.
  const orgCoords2=INV_ORG_COORDS[loc]||{};
  const staff=STORE_STAFF[loc]||{};
  // #363 — sup/supEmail now resolve LIVE via whoRan (constants.js's effective-dated
  // supervisor timeline, the same source patch-heatmap.js's patchByLoc and every other
  // "current patch org" reader already uses) instead of the frozen literal STORE_STAFF[loc]
  // .sup carried. A reassignment in Management now shows up here without a code change,
  // matching #220's fix for the identical staleness in patch-heatmap.js. Falls back to the
  // STORE_STAFF literal only if whoRan finds no assignment (e.g. a store not yet seeded into
  // DEF_SETTINGS.supervisorGroups), and CONTACTS.supervisors for the matching email so a
  // reassignment doesn't leave the OLD supervisor's email attached to the NEW name.
  const supName=whoRan(loc,new Date())||staff.sup||'';
  const supEmail=(CONTACTS.supervisors[supName]||{}).email||staff.supEmail||'';
  // Find operator name from settings
  let operator='';
  for(const[op,locs] of Object.entries((settings.operators||DEF_SETTINGS.operators))){
    if(locs.includes(loc)){operator=op.replace(' (EA)','');break;}
  }
  return{loc,name,t,p,p2,p4,vel,opsScore:os,ctrlScore:cs,opsScoreBlended:osBlended,ctrlScoreBlended:csBlended,pSales,pLY,findings,hasCrit,concern,strength,
    // city: STORE_COORDS never carried one (lat/lon/tz only), so every header read "#31357 · OK" (Duet card 13(h)).
    // locality.js's LOCALITIES is the one per-store town table (no imports, safe here); '' only for a loc not in it.
    city:sc2.city||(localityOf(loc)&&localityOf(loc).town)||'',state:orgCoords2.state||sc2.state||'',addr:sc2.addr||'',org:sc2.org||'MCDOK',
    gm:staff.gm||'',gmEmail:staff.gmEmail||'',
    sup:supName,supEmail,
    operator,
    hasRecords:!!(ds&&ds.records&&ds.records[loc]&&Object.keys(ds.records[loc]).filter(k=>k!=='loc').length>0)};
}



// SECTION 6: DATE PRESETS

// `opts.canEditTargets` is the official-targets gate (src/engine/panel-ownership.js's
// canEditOfficialTargets, decided by the caller from the signed-in user). It must be exactly `true`
// for a yearly-targets ('targets') or monthly-targets ('projections') workbook to be applied OR
// saved; anything else refuses that workbook entirely -- nothing parsed into ds, nothing written to
// Supabase -- and sets ds._targetsUploadRefused so the caller can say so. Fail closed by design.
function mergeDS(existing, wb, type, filename, opts) {
  // type may be a string ('peaks') or a detectType() object ({type:'peaks',...}) — normalize
  if(type && typeof type === 'object') type = type.type || 'unknown';
  if((type==='targets'||type==='projections') && !(opts && opts.canEditTargets===true)){
    return {...existing, _targetsUploadRefused:{type, filename}};
  }
  // Clone existing DS arrays (shallow) and add new parsed rows
  const ds = {
    ...existing,
    laborRows:     [...existing.laborRows],
    opsRows:       [...existing.opsRows],
    ctrlRows:      [...existing.ctrlRows],
    opsSalesRows:  [...(existing.opsSalesRows||[])],
    weatherRows:   [...existing.weatherRows],
    peaksSvcRows:  [...(existing.peaksSvcRows||[])],
    peaksSalesRows:[...(existing.peaksSalesRows||[])],
    auditRows:     [...(existing.auditRows||[])],
    fobRows:       [...(existing.fobRows||[])],
    trendsRows:    [...(existing.trendsRows||[])],
    inventoryRows: [...(existing.inventoryRows||[])],
    glimpseRows:   [...(existing.glimpseRows||[])],
    cashRows:      [...(existing.cashRows||[])],
    exceptionRows: [...(existing.exceptionRows||[])],
    schedRows:     [...(existing.schedRows||[])],
    smgRows:       [...(existing.smgRows||[])],
    targets:         {...existing.targets},
    monthlyTargets:  {...(existing.monthlyTargets||{})},
    records:         {...existing.records},
  };
  try {
    console.log('[McForecast] Parsing file type:', type, '| Sheets:', wb.SheetNames.join(', '));
    const _beforeRows = {labor:ds.laborRows.length, ops:ds.opsRows.length, ctrl:ds.ctrlRows.length, peaks:(ds.peaksSvcRows||[]).length, audit:(ds.auditRows||[]).length};
    if(type==='labor')    ds.laborRows.push(...parseLaborData(wb));
    else if(type==='ops') ds.opsRows.push(...parseOpsData(wb));
    else if(type==='ctrl')ds.ctrlRows.push(...parseCtrlData(wb));
    else if(type==='weather')ds.weatherRows.push(...parseWeatherData(wb));
    else if(type==='targets'){
      // Try yearly format first (OEPE/Park/KVS/R2P); fall back to generic parseTargets
      const yearly=parseYearlyTargets(wb);
      if(Object.keys(yearly).length>0) Object.assign(ds.targets,yearly);
      else Object.assign(ds.targets,parseTargets(wb));
      _saveYearlyTargetsAsync(yearly,filename,true); // gated above: mergeDS returns early unless canEditTargets
    }
    else if(type==='peaks'){ds.peaksSvcRows.push(...parse3PeaksService(wb));ds.peaksSalesRows.push(...parse3PeaksSales(wb));}
    else if(type==='register')ds.auditRows.push(...parseRegisterAudit(wb));
    else if(type==='trends')ds.trendsRows.push(...parseTrends(wb));
    else if(type==='projections'){
      // Extract projections for sales/labor planning AND monthly targets for FOB/food cost
      const pRows=parseProjectionsFile(wb,filename||'');
      applyProjectionsToTargets(pRows,filename||'projections');
      if(!ds.projRows)ds.projRows=[];
      ds.projRows.push(...pRows);
      // Real-world incident (2026-10-02): the owner's actual October workbook is a
      // multi-operator "Multi Layout" export whose Restaurant column also carries OTHER
      // operators' store numbers (e.g. 1291, 2010, 2370 — not any of this org's 27 stores,
      // and parsed with no real target fields, just stray column drift). Scope to this
      // org's own stores before merging/saving, same precedent applyProjectionsToTargets
      // already sets a few lines up (`if(!DEFAULT_TARGETS[r.loc]) return;`) — Meridian is
      // single-org, and a foreign operator's row has no business in monthly_targets.
      const mtTargetsRaw=parseMonthlyTargets(wb);
      const mtTargets={};
      for(const loc of Object.keys(mtTargetsRaw)) if(DEFAULT_TARGETS[loc]) mtTargets[loc]=mtTargetsRaw[loc];
      Object.assign(ds.monthlyTargets,mtTargets);
      // Extract year/month — handles various QSRSoft naming patterns:
      //   "July 2026 - Restaurant Projections"   month-space-year
      //   "Restaurant_Projections_April_2026"    underscores, month then year
      //   "2026 April Restaurant Projections"    year first
      //   "Projections-06-2026" / "Projections.06.2026" / "Projections_06_2026"  numeric MM-YYYY
      // Real-world incident (2026-10-02, owner report): an October upload "acknowledged
      // success" but silently never reached Supabase because its filename matched none of
      // these patterns (likely a browser re-download rename like "Restaurant Projections
      // (1).xlsx", or a plain "Projections.xlsx" with no period in the name at all) — the
      // ONLY place that failure surfaced was a console.warn nobody was watching. Two fixes:
      // (1) also try the sheet's own TITLE rows (above the data header) as a fallback, since
      // these workbooks often print "Restaurant Projections - October 2026" as a title cell
      // that survives a filename rename; (2) always report the outcome back to the caller
      // (ds._monthlyTargetsUndetected) so App.js can surface a visible warning instead of a
      // silent one — see src/__tests__/dispatch-monthly-targets-period-detection-2026-10-02.test.js.
      const MONTHS={january:1,february:2,march:3,april:4,may:5,june:6,
                    july:7,august:8,september:9,october:10,november:11,december:12};
      const MNAMES='january|february|march|april|may|june|july|august|september|october|november|december';
      const _detectPeriod=text=>{
        const t=(text||'').replace(/_/g,' ');
        let m=t.match(new RegExp('('+MNAMES+')[\\s,.-]+(\\d{4})','i'));
        if(m) return {year:parseInt(m[2]),month:MONTHS[m[1].toLowerCase()],label:m[0]};
        m=t.match(new RegExp('(\\d{4})[\\s,.-]+('+MNAMES+')','i'));
        if(m) return {year:parseInt(m[1]),month:MONTHS[m[2].toLowerCase()],label:m[0]};
        // Numeric: MM-YYYY or YYYY-MM (., -, or / as separator)
        m=t.match(/(\d{2})[-./](\d{4})/);
        if(m&&+m[1]>=1&&+m[1]<=12) return {year:parseInt(m[2]),month:parseInt(m[1]),label:m[0]};
        m=t.match(/(\d{4})[-./](\d{2})/);
        if(m&&+m[2]>=1&&+m[2]<=12) return {year:parseInt(m[1]),month:parseInt(m[2]),label:m[0]};
        return null;
      };
      let mtPeriod=_detectPeriod(filename||'');
      if(!mtPeriod){
        // Fallback: scan the sheet's own early rows (a title above the data header,
        // e.g. "Restaurant Projections - October 2026") rather than giving up the
        // moment the filename itself carries no date.
        try{
          // parseRaw is already imported above (shared with every other parser in this
          // file) — no new dependency, just reused on the sheet's own first 10 rows.
          const raw0=parseRaw(wb,wb.SheetNames[0]).slice(0,10);
          const titleText=raw0.map(r=>(r||[]).map(c=>String(c==null?'':c)).join(' ')).join(' ');
          mtPeriod=_detectPeriod(titleText);
        }catch(e){/* best-effort fallback only */}
      }
      const mtYear=mtPeriod?mtPeriod.year:0, mtMonth=mtPeriod?mtPeriod.month:0, mtLabel=mtPeriod?mtPeriod.label:'';
      if(mtYear&&mtMonth&&Object.keys(mtTargets).length>0){
        // Stamp _year/_month on each parsed entry so Data Manager label is correct
        // without a Supabase round-trip.
        for(const loc of Object.keys(ds.monthlyTargets)){
          if(!ds.monthlyTargets[loc]._year){
            ds.monthlyTargets[loc]._year=mtYear;
            ds.monthlyTargets[loc]._month=mtMonth;
          }
        }
        // Merge into allMonthlyTargets so EOM can look up any period without extra Supabase calls.
        const periodKey=`${mtYear}-${mtMonth}`;
        if(!ds.allMonthlyTargets) ds.allMonthlyTargets={};
        ds.allMonthlyTargets[periodKey]={...ds.allMonthlyTargets[periodKey],...ds.monthlyTargets};
        ds.monthlyTargetsMeta={year:mtYear,month:mtMonth,label:mtLabel,storeCount:Object.keys(mtTargets).length};
        console.log('[pipeline] monthly targets: '+mtLabel+' → '+mtYear+'-'+mtMonth+' ('+Object.keys(mtTargets).length+' stores)');
        // 2026-12-13 fix (Panel Readiness Triage Batch 3): this save used to be pure fire-and-
        // forget — a genuine Supabase failure (schema drift, RLS, network) only ever reached a
        // console.error nobody was watching, while the Upload Summary still said "✓ loaded".
        // That is EXACTLY the shape of the 2026-10-02 incident (finding-monthly-targets-save-
        // silently-broken-2026-10-02.md): a column the live table didn't have rejected the
        // whole batch, and the only way the owner found out was the October numbers never
        // showing up, days later. The promise is now also stashed on `ds` so App.js's
        // handleFiles can await it and fold a real failure into the same visible `saveErr` it
        // already shows for the "couldn't detect the period" case just below — never silent.
        // Card ...007: staged for a preview instead of saved on parse. The preview compares the file to
        // what is stored and only writes cells that changed (a value Smart Targets applied is kept unless
        // the preview says it will be replaced and it is approved); App.js's TargetsUploadPreview saves.
        stageTargetsUpload({kind:'monthly',year:mtYear,month:mtMonth,label:mtLabel,filename,targets:mtTargets});
        // Settings tab 'Yellow up to' cutoffs (card req-1797474900005). Same official-targets gate as the rest of this
        // branch. Lazy module: parse + save + in-session ds.scoringCutoffs; a workbook with no Settings tab does nothing.
        import('../lib/scoring-cutoffs-db.js').then(m=>m.ingestScoringCutoffs(wb,ds,mtYear,mtMonth)).catch(e=>console.warn('[pipeline] scoring cutoffs read failed:',e));
      } else if(Object.keys(mtTargets).length>0){
        console.warn('[pipeline] monthly targets: could not detect year/month from filename or sheet title:',filename,'— targets saved locally only, NOT persisted to Supabase');
        // Read by App.js's handleFiles right after mergeDS returns, so the upload summary
        // shows this as a real warning instead of folding silently into a generic "✓ loaded"
        // toast — exactly the gap that let the 2026-10-02 incident look like a success.
        ds._monthlyTargetsUndetected={filename,storeCount:Object.keys(mtTargets).length};
      }
    }
    else if(type==='inventory'){const ir=parseInventoryData(wb,filename||'');if(ir.length)ds.inventoryRows.push(...ir);}
    else if(type==='onhand'){if(!ds.onHandRows)ds.onHandRows=[];const or=parseOnHandData(wb,filename||'');if(or.length)ds.onHandRows.push(...or);}
    else if(type==='variance'){if(!ds.varianceRows)ds.varianceRows=[];const vr=parseVarianceData(wb,filename||'');if(vr.length)ds.varianceRows.push(...vr);}
    else if(type==='dar'){
      // Same filename-date fix as the other 'dar' branch above -- see its comment.
      const iso=lastDateFromFilename(filename||'');
      const dm=!iso&&(filename||'').match(/(\d{8})/);
      const dh=iso?new Date(iso+'T12:00:00')
        :dm?new Date(dm[1].slice(0,4)+'-'+dm[1].slice(4,6)+'-'+dm[1].slice(6,8)+'T12:00:00')
        :new Date();
      if(!ds.darRows)ds.darRows=[];
      ds.darRows.push(...parseDARData(wb,dh));
    }
    else if(type==='pmix'){
      if(!ds.pmixData)ds.pmixData={};
      const pmx=parsePMixData(wb);
      ds.pmixData[filename||'pmix']=pmx;
    }
    else if(type==='shiftmgr'){if(!ds.shiftRows)ds.shiftRows=[];ds.shiftRows.push(...parseShiftMgr(wb));}
    else if(type==='records')Object.assign(ds.records,parseRecords(wb));
    // ── QSRSoft email report types ──────────────────────────────────────────
    else if(type==='sales-ledger')ds.laborRows.push(...parseSalesLedger(wb,filename));
    else if(type==='daily-glimpse'){
      const _dm=(filename||'').match(/(\d{4}-\d{2}-\d{2})/);
      const _dh=_dm?new Date(_dm[1]+'T12:00:00'):new Date();
      ds.glimpseRows.push(...parseDailyGlimpse(wb,_dh));
    }
    else if(type==='cash-sheet')ds.cashRows.push(...parseCashSheet(wb,filename));
    else if(type==='labor-exceptions')ds.exceptionRows.push(...parseLaborExceptions(wb,filename));
    else if(type==='ll-labor'){if(!ds.schedRows)ds.schedRows=[];ds.schedRows.push(...parseLifeLenzLabor(wb));}
    else if(type==='ops_report'||type==='combined'){
      // Operations Report: Sales + Service + Controls + FOB sheets.
      // All sheets are period-summary format (no Business Date column).
      // Extract period date from filename (most reliable — never truncated like sheet names).
      // Handles YYYYMMDD, YYYY-MM-DD, and sheet-name fallback for any filename format.
      const _fn=String(filename||'');
      const _fmt8=s=>s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6,8);
      const _tryD=s=>{const d=new Date(s+'T12:00:00');return isNaN(d)?null:d;};
      const _fnD8=_fn.match(/(\d{8})/g)||[];
      const _fnDash=_fn.match(/(\d{4}-\d{2}-\d{2})/g)||[];
      // Also handle MM/DD/YYYY or MM-DD-YYYY filename formats (common in QSRSoft)
      const _fnMDY=(_fn.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/g)||[])
        .map(m=>{const p=m.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);return p?`${p[3]}-${String(p[1]).padStart(2,'0')}-${String(p[2]).padStart(2,'0')}`:null;})
        .filter(Boolean);
      let _toDate,_fromDate;
      // Accept even a single date in filename (was >=2 — missed filenames with just an end date)
      if(_fnD8.length>=1){
        _fromDate=_tryD(_fmt8(_fnD8[0]));
        _toDate=_tryD(_fmt8(_fnD8[_fnD8.length-1]));
      }
      if(!_toDate&&_fnDash.length>=1){
        _fromDate=_fromDate||_tryD(_fnDash[0]);
        _toDate=_tryD(_fnDash[_fnDash.length-1]);
      }
      if(!_toDate&&_fnMDY.length>=1){
        _fromDate=_fromDate||_tryD(_fnMDY[0]);
        _toDate=_tryD(_fnMDY[_fnMDY.length-1]);
      }
      if(!_toDate){
        // Month-name fallback: "June 2026 Operations Report" → June 30, 2026
        const _MONTHS={january:1,february:2,march:3,april:4,may:5,june:6,july:7,august:8,september:9,october:10,november:11,december:12};
        const _mM=_fn.toLowerCase().match(/(january|february|march|april|may|june|july|august|september|october|november|december)[^\d]*(\d{4})/);
        if(_mM){
          const _mo=_MONTHS[_mM[1]],_yr=parseInt(_mM[2]);
          _toDate=new Date(_yr,_mo,0,12,0,0); // day 0 of next month = last day of this month
          _fromDate=new Date(_yr,_mo-1,1,12,0,0);
        }
      }
      if(!_toDate){
        // Fallback: collect all YYYY-MM-DD dates from sheet names
        const _shDates=[...(new Set((wb.SheetNames||[]).flatMap(s=>(s.match(/(\d{4}-\d{2}-\d{2})/g)||[]))))].sort();
        _fromDate=_shDates.length?_tryD(_shDates[0]):null;
        _toDate=_shDates.length?_tryD(_shDates[_shDates.length-1]):new Date();
      }
      console.log('[McForecast] Ops Report date range:',_fromDate?.toDateString(),'→',_toDate?.toDateString(),'| from file:',_fn.slice(-50));
      try{ds.laborRows.push(...parseLaborData(wb,null,_toDate));}
      catch(e){console.warn('[McForecast] Sales sheet parse error:',e.message);}
      try{ds.opsRows.push(...parseOpsData(wb,null,_toDate));}
      catch(e){console.warn('[McForecast] Service sheet parse error:',e.message);}
      // Sales sheet -> ops_sales_daily (daily rows only; the parser returns [] for a period summary).
      try{if(!ds.opsSalesRows)ds.opsSalesRows=[];ds.opsSalesRows.push(...parseOpsSalesData(wb));}
      catch(e){console.warn('[McForecast] Sales sheet (ops_sales_daily) parse error:',e.message);}
      try{const ctr=parseCtrlData(wb,null,_toDate);if(ctr&&ctr.length)ds.ctrlRows.push(...ctr);}
      catch(e){console.warn('[McForecast] Controls sheet parse error:',e.message);}
      try{ds.fobRows.push(...parseFOBData(wb,null,_toDate,_fromDate));}
      catch(e){console.warn('[McForecast] FOB sheet parse error:',e.message);}
    }
    else {
      // Try to auto-detect sheets
      const sh=autoDetectSheets(wb);
      if(sh.labor)ds.laborRows.push(...parseLaborData(wb,sh.labor));
      if(sh.ops)ds.opsRows.push(...parseOpsData(wb,sh.ops));
      if(sh.ctrl)ds.ctrlRows.push(...parseCtrlData(wb,sh.ctrl));
    }
  } catch(e){console.warn('mergeDS parse error:',type,filename,e);}
  console.log('[McForecast] After parse - Labor:', ds.laborRows.length, 'Ops:', ds.opsRows.length, 'Ctrl:', ds.ctrlRows.length, '3Peaks:', (ds.peaksSvcRows||[]).length, 'Audit:', (ds.auditRows||[]).length);
  // Deduplication: for each (loc, date) key, keep only the LAST row added.
  // Channel-field rescue: when removing an earlier row, preserve any non-zero
  // channel sales/pct fields into the surviving row. This handles the case where
  // an Operations Report (channel-rich) is loaded first, then a Labor Analysis
  // (channel-empty) is loaded for the same dates — without rescue, the Labor
  // Analysis row wins and channel data is silently lost.
  const CH_FIELDS = ['bfSales','bfGC','bfAvgChk','bfPctTotal',
    'delivSales','delivGC','delivAvgChk','delivPctTotal',
    'mopSales','mopGC','mopAvgChk','mopPctTotal',
    'kioskSales','kioskGC','kioskAvgChk','kioskPctTotal',
    'eatInSales','eatInGC','inStoreSales','inStoreGC','inStorePctTotal',
    'fcSales','fcGC','fcPctTotal'];
  function dedup(rows){
    const seen={};
    for(let i=rows.length-1;i>=0;i--){
      const r=rows[i];if(!r.loc||!r.date)continue;
      const k=r.loc+'_'+dKey(r.date);
      if(!seen[k]){seen[k]=r;}  // store object ref, not index — splice shifts indices
      else{
        // Rescue non-zero channel fields from the row being discarded into the kept row
        const kept=seen[k];
        for(const f of CH_FIELDS){if((r[f]||0)!==0&&!(kept[f]||0))kept[f]=r[f];}
        rows.splice(i,1);
      }
    }
    return rows;
  }
  dedup(ds.laborRows);dedup(ds.opsRows);dedup(ds.ctrlRows);dedup(ds.fobRows);
  // Rebuild indexes
  function bIdx(rows){const idx={};for(const r of rows){if(!r.loc||!r.date)continue;const k=r.loc+'_'+dKey(r.date);if(!idx[k])idx[k]=[];idx[k].push(r);}return idx;}
  function bWxIdx(rows){const idx={};for(const r of rows){if(!r.date)continue;const k=dKey(r.date);if(!idx[k])idx[k]=r;}return idx;}
  ds.laborIdx=bIdx(ds.laborRows);ds.opsIdx=bIdx(ds.opsRows);
  ds.ctrlIdx=bIdx(ds.ctrlRows);ds.weatherIdx=bIdx(ds.weatherRows);
  ds.laborByLoc=bLocIdx(ds.laborRows);ds.opsByLoc=bLocIdx(ds.opsRows);
  ds.ctrlByLoc=bLocIdx(ds.ctrlRows);ds.darByLoc=bLocIdx(ds.darRows);
  ds.wxByDate=bWxIdx(ds.weatherRows);
  annotateAutoFirstFlags(ds); // sets ds.loaded/ds.storeIds -- auto-first-aware, see definition above
  // #197 Slice 1 (v4.983): see the matching comment ~590 lines above (buildDS's own
  // ds.loaded block) — this was mergeDS's copy of the same automatic-on-every-load holiday
  // materialization, removed for the same reason.
  ds.lastActual={};
  for(const r of ds.laborRows){if(r.sales>0){if(!ds.lastActual[r.loc]||r.date>ds.lastActual[r.loc])ds.lastActual[r.loc]=r.date;}}
  // #191: deliberately does NOT trigger metric-source.js's auditRows lazy-fill here — measured,
  // not assumed: ds.empRisk is written in 5 places across this file/session.js/App.js and read
  // in NONE (grepped 2026-08-11). Wiring a trigger to keep computing an unread field would
  // re-introduce the exact eager-load cost #191 removes, for zero consumer benefit. If empRisk
  // ever gets a real reader, that reader should trigger the fill itself (same pattern as
  // store-analytics.js's RegisterAuditTab), not this always-runs pipeline stage.
  if(ds.auditRows.length>0)ds.empRisk=analyzeRegisterAudit(ds.auditRows);
  return ds;
}

export { buildDS, mergeDS, buildStore, buildBrief, computeOpsScore, computeCtrlScore, computeTrendBlendedScore, normalizeScores };
