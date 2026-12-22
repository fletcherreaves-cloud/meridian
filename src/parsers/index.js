// @ts-nocheck
import { loadXLSX } from '../lib/xlsx-lazy.js';
import { DEFAULT_TARGETS, STORE_NAMES } from '../constants.js';
import { weekStartOf } from '../engine/schedule-summary.js';
import { hmsToSec } from '../engine/people-reports.js';
import { parseYearlyTargets2027 } from './yearly-targets-2027.js';
import { detectOnHandWorkbook, detectVarianceWorkbook } from './inventory-parse.js';

// #248 — xlsx lazy-loaded (see lib/xlsx-lazy.js's header for the full rationale). The only
// direct XLSX.* readers in this file — parseRaw, parseProjectionsFile, sniffSheetType,
// parseSMGFullScale — all take an already-parsed `wb`, produced by App.js's handleFiles via
// XLSX.read() after it awaited ensureParsersXLSXReady() below, so XLSX is always populated by
// the time any of them run. Every other exported parser in this file reads through parseRaw, so
// none of them need to change either. Stays synchronous throughout — no ripple to callers.
let XLSX = null;
export async function ensureParsersXLSXReady() {
  if (!XLSX) XLSX = await loadXLSX();
  return XLSX;
}

// ── Enhancement 3: MAPE Drift Detection ──────────────────────────────────────
// Returns {mape2w, mape6w, drift, status:'ok'|'warn'|'recalibrate'}


function parseXLDate(v){
  if(!v&&v!==0) return null;
  if(v instanceof Date){
    // Shift to noon UTC to survive timezone display in any US timezone
    const d=new Date(v); d.setUTCHours(12,0,0,0); return d;
  }
  if(typeof v==='number'){
    // Excel serial → UTC midnight → shift to noon to survive tz display
    const d=new Date((v-25569)*86400000+43200000); // +12h
    return d;
  }
  // String date like '2024-11-28' — parse as local noon
  const parts=String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(parts) return new Date(+parts[1],+parts[2]-1,+parts[3],12,0,0);
  const d=new Date(v); return isNaN(d)?null:d;
}
function findCol(hdrs,...names){
  // Exact match first (all names), then substring fallback (all names).
  // Normalizes non-breaking spaces and extra whitespace common in QSRSoft exports.
  const norm=s=>String(s||'').replace(/[\u00a0\u2009\u202f\u2060]/g,' ').replace(/\s+/g,' ').trim().toLowerCase();
  for(const name of names){
    const t=norm(name);
    for(let i=0;i<hdrs.length;i++){if(hdrs[i]!=null&&norm(String(hdrs[i]))===t)return i;}
  }
  for(const name of names){
    const t=norm(name);if(t.length<=3)continue;
    for(let i=0;i<hdrs.length;i++){if(hdrs[i]!=null&&norm(String(hdrs[i])).includes(t))return i;}
  }
  return -1;
}
// fc() — findCol with fallback chain that correctly handles column index 0
function fc(h,...names){for(const n of names){const i=findCol(h,n);if(i>=0)return i;}return -1;}
// fcx() — exact match version: finds column where header equals name exactly (not substring)
function fcx(h,...names){for(const n of names){const s=n.toLowerCase();for(let i=0;i<h.length;i++){const v=h[i];if(v&&String(v).toLowerCase().trim()===s)return i;}}return -1;}
function autoHdrRow(raw,max=5){for(let i=0;i<Math.min(max,raw.length);i++){const r=raw[i];if(r&&r.some(c=>c&&String(c).toLowerCase().trim()==='loc'))return i;}return 0;}
// QSRSoft's "Operations Report" Service/Controls sheets use a two-row header: the row autoHdrRow
// finds (it contains "Loc") carries sparse group labels (e.g. "T-Red Before" spanning 4 blank
// sub-columns), and the specific field names ("T-Red Before Pct") live on the row directly below.
// Detect that shape by checking whether the row below the header looks like a sub-header (its
// loc-column cell isn't a valid store number) rather than real data, and if so merge the two rows
// -- the more specific sub-header name wins, falling back to the group label only where the
// sub-header cell is blank (single-column groups like "Drawer Opens"/"TPPH" that have no split).
// Legacy single-row-header sheets (OpsData/ControlsData) are untouched: there, the row below the
// header is real data (a valid store number in the loc column), so no merge happens.
function mergeSubHeaderRow(raw,hi){
  const h0=raw[hi]||[],h1=raw[hi+1]||[];
  const locCol=fc(h0,'Loc','Store');
  const looksLikeSubHeader=locCol>=0&&!/^\d+$/.test(String(h1[locCol]||'').trim());
  if(!looksLikeSubHeader)return h0;
  const len=Math.max(h0.length,h1.length),merged=[];
  for(let i=0;i<len;i++){const sub=h1[i];merged[i]=(sub!=null&&String(sub).trim()!=='')?sub:h0[i];}
  return merged;
}
function parseRaw(wb,sheet){const ws=wb.Sheets[sheet]||wb.Sheets[wb.SheetNames[0]];if(!ws)return[];return XLSX.utils.sheet_to_json(ws,{header:1,defval:null,raw:true});}
function parsePct(v){if(v===null||v===undefined||v==='')return 0;if(typeof v==='number')return Math.abs(v)>1.5?v/100:v;const s=String(v).replace('%','').trim();const n=parseFloat(s);return isNaN(n)?0:(Math.abs(n)>1.5?n/100:n);}
// Strip $ and , from QSRSoft CSV monetary strings before parseFloat
function parseNum(v){if(v===null||v===undefined||v==='')return 0;return parseFloat(String(v).replace(/[$,]/g,''))||0;}

// Date helpers

// MERIDIAN PERSISTENT STORAGE — implemented in src/db/index.js (Dexie)

// NEW FORECAST MODELS  (v190) — Adaptive Ensemble, EWMA DOW, Auto-DI
// Validated against Lifelenz Sep 2025–May 2026: AE district avg 9.29%
// vs Lifelenz 9.51% on identical evaluation window. AE wins 16/27 stores.

// Per-store auto-calibrated DI parameters (from Python grid search, recency-weighted)

// ── Labor % color helper ─────────────────────
// Returns {color, arrow, label} based on distance from target


// SECTION 3: FILE DETECTOR

// ── Restaurant Projections file parser ──────────────────────────────────────
function parseProjectionsFile(wb, filename) {
  const rows = [];
  const ws = wb.Sheets[wb.SheetNames[0]];
  if(!ws) return [];
  const raw = XLSX.utils.sheet_to_json(ws, {header:1, defval:null, raw:true});
  // Find header row (has 'Restaurant' and 'Sales Projection')
  let hi = -1;
  for(let i=0;i<Math.min(raw.length,5);i++){
    const r = raw[i]||[];
    const joined = r.map(c=>String(c||'').toLowerCase()).join(' ');
    if(joined.includes('restaurant') && (joined.includes('projection') || joined.includes('qsr soft'))) {
      hi = i; break;
    }
  }
  if(hi < 0) return [];
  const hdr = (raw[hi]||[]).map(c=>String(c||'').toLowerCase());
  const ci = k => hdr.findIndex(h=>h.includes(k));
  const C = {
    rest: ci('restaurant'),
    proj: ci('sales projection'),
    qsr:  ci('qsr soft'),
    labor:ci('crew labor'),
    tpph: ci('tpph'),
    bonus:ci('bonus crew'),
    food: ci('base food'),
  };
  for(let i=hi+1;i<raw.length;i++){
    const row = raw[i];
    if(!row||!row[C.rest]) continue;
    const restStr = String(row[C.rest]||'');
    const loc = restStr.split(' - ')[0].trim();
    if(!loc||!/^\d{4,6}$/.test(loc)) continue;
    const proj = C.proj>=0 ? parseFloat(String(row[C.proj]||0).replace(/,/g,''))||0 : 0;
    const qsr  = C.qsr>=0  ? parseFloat(row[C.qsr])||0  : 0;
    const lab  = C.labor>=0? parseFloat(row[C.labor])||0 : 0;
    const tpph = C.tpph>=0 ? parseFloat(row[C.tpph])||0  : 0;
    rows.push({loc, proj, qsr, labor:lab, tpph});
  }
  return rows;
}

// ── Apply parsed projections to DEFAULT_TARGETS ───────────────────────────
// #176: no longer writes a labor % here. tJuneLaborPct used to jump ahead of the
// approved monthly target (t.tCrewLabor) in scheduling.js/morning-brief.js's fallback
// chains; the two are redundant (same organizational target, two workbooks), and
// #164's resolver already routes readers to the approved value. The raw parsed labor
// % is still preserved unmutated in ds.projRows for any future consumer.
// tJuneProj/tOperatorProj/tJuneTpph are left as-is — live readers exist (morning-brief.js),
// not yet audited/resolved (GH #194). tQSRSoftProj's runtime write was removed here (2026-09-10,
// GH #194) after confirming it has ZERO readers anywhere in src/ (`grep -rn "\.tQSRSoftProj\b"
// src/ --include=*.js | grep -v __tests__` matches nothing but this file's own history) — the
// issue's own note that it was "the cheapest to confirm and probably the first to retire."
// r.qsr itself is untouched (still parsed, still in ds.projRows for any future consumer) — only
// the pointless runtime mutation of the shared DEFAULT_TARGETS constant is gone. The static
// tQSRSoftProj seed values in constants.js are untouched too (not a mutation hazard, just data).
function applyProjectionsToTargets(rows, label){
  let applied = 0;
  rows.forEach(r=>{
    if(!DEFAULT_TARGETS[r.loc]) return;
    const upd = {};
    if(r.proj>0)  { upd.tJuneProj=r.proj; upd.tOperatorProj=r.proj; }
    if(r.tpph>0)  upd.tJuneTpph=r.tpph;
    Object.assign(DEFAULT_TARGETS[r.loc], upd);
    applied++;
  });
  console.log(`[Meridian] Projections applied: ${applied} stores from ${label}`);
  return applied;
}

function sniffSheetType(wb) {
  // Peek at first sheet headers to determine data type from content
  const ws = wb.Sheets[wb.SheetNames[0]];
  if(!ws) return null;
  const raw = XLSX.utils.sheet_to_json(ws, {header:1, defval:null, raw:true});
  const hdrs = (raw[0]||[]).concat(raw[1]||[]).map(h=>String(h||'').toLowerCase());
  const joined = hdrs.join(' ');
  // OpsData signature: OEPE, KVS, DT Parked
  if(joined.includes('oepe') || joined.includes('kvs time') || joined.includes('dt parked'))
    return {type:'ops', label:'OpsData (auto-detected from content)', confidence:'high'};
  // ControlsData signature: cash over/short, t-red, discount
  if(joined.includes('cash over') || joined.includes('t-red') || joined.includes('discount pct') || joined.includes('drawer opens'))
    return {type:'ctrl', label:'ControlsData (auto-detected from content)', confidence:'high'};
  // Labor signature: punched labor, opportunity cost, projected sales
  if(joined.includes('punched labor') || joined.includes('opportunity cost') || joined.includes('projected sales') || joined.includes('salaried manager'))
    return {type:'labor', label:'Labor Analysis (auto-detected from content)', confidence:'high'};
  // Weather signature: tmax, tmin, rain
  if(joined.includes('tmax') || joined.includes('tmin') || (joined.includes('rain') && joined.includes('wmax')))
    return {type:'weather', label:'WeatherData (auto-detected from content)', confidence:'high'};
  // Peaks signature: time slice, oepe no parked
  if(joined.includes('time slice') || joined.includes('oepe no parked'))
    return {type:'peaks', label:'3 Peaks (auto-detected from content)', confidence:'high'};
  // Register audit signature: emp name, drawer sales, t-red before
  if(joined.includes('emp name') || joined.includes('drawer sales') || joined.includes('t-red before cnt'))
    return {type:'register', label:'Register Audit (auto-detected from content)', confidence:'high'};
  // Trends signature: all net sales, stw gc
  if(joined.includes('all net sales') || (joined.includes('stw gc') && joined.includes('average check')))
    return {type:'trends', label:'Trends Report (auto-detected from content)', confidence:'high'};
  // Projections file signature: 'Sales Projection' or 'QSR Soft' in headers
  if(joined.includes('sales projection') || joined.includes('qsr soft sales') || joined.includes('mcdok') && joined.includes('projection'))
    return {type:'projections', label:'Restaurant Projections (auto-detected)', confidence:'high'};
  return null;
}

function detectType(filename, wb){
  const fn=filename.toLowerCase().replace(/\.[^.]+$/,'').trim();
  const ext=filename.split('.').pop().toLowerCase();
  const dm=filename.match(/(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})/i);
  const dr=dm?{from:dm[1],to:dm[2]}:null;
  // Month-end inventory detail manual exports (card req-1797520000001): Transfer Report, Raw Waste & Promo Detail,
  // Completed Waste Detail, Raw Item. Filename-only (the QSRSoft names are distinctive, and the server-side router is
  // filename-only too); first, so no fuzzy needle below can claim them. The type names ARE the handler keys in
  // scripts/qsrsoft-email-parse.mjs, so the generic cloud-sync upload routes them with no client parse.
  if(ext==='xlsx'){
    const f=fn.replace(/_/g,' ');
    if(f.includes('transfer report'))return{type:'transfers-manual',label:'Transfer Report (manual export)',dr,confidence:'high'};
    if(f.includes('raw waste')&&f.includes('promo'))return{type:'waste-raw-manual',label:'Raw Waste & Promo Detail (manual export)',dr,confidence:'high'};
    if(f.includes('completed waste'))return{type:'waste-completed-manual',label:'Completed Waste Detail (manual export)',dr,confidence:'high'};
    if(/^\d{3,7} waste \d{4}-\d{2}-\d{2}/.test(f))return{type:'waste-entries-manual',label:'Waste entries by time (manual export)',dr,confidence:'high'};
    if(/\braw item\b/.test(f))return{type:'raw-item-manual',label:'Raw Item event history (manual export)',dr,confidence:'high'};
    if(f.includes('product outage'))return{type:'product-outage-manual',label:'Reported Product Outage (manual export)',dr,confidence:'high'};
    if(f.includes('rfm price comparison'))return{type:'rfm-price-manual',label:'RFM Price Comparison (manual export)',dr,confidence:'high'};
  }
  // SMG VOICE Operator Performance Report — must come before the generic 'voice' check below
  if(ext==='pdf'&&/^mcdonalds_voice_operator_performance_\d+/i.test(fn))return{type:'voice-performance',label:'SMG VOICE Performance Report',dr,confidence:'high'};
  // SMG VOICE reports share the eu###### filename prefix — the Customer Comment
  // report (16 digits, e.g. eu0651191000015842) AND the manually-exported Operator
  // Performance report (6 digits + _N, e.g. eu065119_1). Route BOTH here; the PDF
  // upload path then content-sniffs (tries the Performance parser first, falls back
  // to comment). The old /^eu\d{10,}/ missed the 6-digit operator exports, so they
  // fell through to "Unrecognized PDF" and never loaded.
  if(ext==='pdf'&&/^eu\d{5,}/i.test(fn))return{type:'smg-voice',label:'SMG VOICE Report',dr,confidence:'high'};
  if(ext==='pdf'&&(fn.includes('voice')||fn.includes('comment report')||fn.includes('customer comment')))return{type:'smg-voice',label:'SMG VOICE Comment Report',dr,confidence:'high'};
  // Conversion Efficiency Ratio — McDonald's corporate "Owner Operator Reports" (emailed
  // monthly, Oracle Analytics Publisher PDF). Filenames observed from real samples:
  // "Owner_Operator_<OWNER NAME>.pdf".
  if(ext==='pdf'&&fn.startsWith('owner_operator'))return{type:'conversion-efficiency',label:'Conversion Efficiency Ratio Report',dr,confidence:'high'};
  // Oil Efficiency ("Oil Management Report") -- Cargill-generated, same "Owner Operator Reports"
  // program as Conversion Efficiency above. Filenames observed from real samples:
  // "<operatorId>_Cargill_food_oil_report_<Mon>_<YYYY>.pdf".
  if(ext==='pdf'&&fn.includes('cargill_food_oil_report'))return{type:'oil-efficiency',label:'Oil Efficiency (Cargill)',dr,confidence:'high'};
  if(ext==='xlsx'&&(fn.includes('fullscale')||fn.includes('full_scale')||fn.includes('full scale')))return{type:'smg-fullscale',label:'SMG FullScale Report',dr,confidence:'high'};
  // Sheet-name fallback: SMG FullScale workbooks always have a "Small Graph",
  // "Large Graph", or "Data Only" sheet (whichever export layout was chosen).
  if(ext==='xlsx'&&wb&&wb.SheetNames&&wb.SheetNames.some(s=>{const l=s.toLowerCase();return l.includes('small graph')||l.includes('large graph')||l.includes('data only');}))return{type:'smg-fullscale',label:'SMG FullScale Report',dr,confidence:'high'};
  // Organization Structure workbook (dispatch #146) — filename match first.
  if(ext==='xlsx'&&(fn.includes('organization_structure')||fn.includes('org structure')||fn.includes('org_structure')))return{type:'org-structure',label:'Organization Structure (1st Schedule Week)',dr,confidence:'high'};
  // Sheet-name fallback: Organization Structure workbooks carry a "Scheduling Setup" sheet with
  // a "1st Schedule Week" header cell — mirrors the FullScale sheet-name fallback just above.
  if(ext==='xlsx'&&wb&&wb.Sheets&&wb.Sheets['Scheduling Setup']){
    const _ssHdr=(XLSX.utils.sheet_to_json(wb.Sheets['Scheduling Setup'],{header:1,defval:null,raw:true})[1])||[];
    if(_ssHdr.some(c=>String(c||'').toLowerCase().trim()==='1st schedule week'))return{type:'org-structure',label:'Organization Structure (1st Schedule Week)',dr,confidence:'high'};
  }
  // FOB / Food Cost Report — QSRSoft's real export filename is "Food Over Base" (the
  // standalone report ds.fobRows/Supervisor Rollup's food-cost MTD actuals read), never
  // literally "FOB" in the filename itself (owner's real export confirmed this 2026-12-01 —
  // this check was previously entirely MISSING, so this report always fell through to
  // 'unknown', requiring a manual type pick every time; believed to be the real reason
  // fob_rows sat 30 days stale and Supervisor Rollup's food-cost figures went stale with it).
  // The workbook itself carries a sheet literally named "FOB" that parseFOBData() already
  // looks for by name, so no parser change is needed — only this filename detection was absent.
  if(ext==='xlsx'&&(fn.includes('food over base')||fn.includes('food_over_base')))return{type:'fob',label:'FOB / Food Cost Report',dr,confidence:'high'};
  // Mesonet: all-digit filename
  if(/^\d+$/.test(fn)&&(ext==='csv'||ext==='txt'))return{type:'weather',label:'WeatherData (Mesonet)',dr,confidence:'high'};
  // Combined Meridian workbook
  if(fn.startsWith('mcforecast pro data')||fn.includes('mcforecast pro data'))return{type:'combined',label:'Meridian Data (4 sheets)',dr,confidence:'high'};
  // *** NEW: Operations Report (combined Sales/Service/Controls/FOB) ***
  if(fn.startsWith('operations report')||fn.includes('operations report')||fn.startsWith('operations_report')||fn.includes('operations_report'))return{type:'ops_report',label:'Operations Report (Sales+Service+Controls+FOB)',dr,confidence:'high'};
  // 3 Peaks
  if(fn.startsWith('3 peaks')||fn.includes('3 peaks'))return{type:'peaks',label:'3 Peaks Report',dr,confidence:'high'};
  // Register Audit
  if(fn.startsWith('register audit')||fn.includes('register audit'))return{type:'register',label:'Register Audit',dr,confidence:'high'};
  // Trends
  if(fn.startsWith('trends')||fn.includes('trends'))return{type:'trends',label:'Trends Report',dr,confidence:'high'};
  // Records
  if(fn.startsWith('records')||fn.includes('records'))return{type:'records',label:'Records Report',dr,confidence:'high'};
  // Shift Manager Summary
  if(fn.includes('shift manager')||fn.includes('shift mgr'))return{type:'shiftmgr',label:'Shift Manager Summary',dr,confidence:'high'};
  // ── DAR — Daily Activity Report ──
  if(fn.includes('daily activity report')||fn.includes('daily_activity'))return{type:'dar',label:'Daily Activity Report (Qtr Hourly)',dr,confidence:'high'};
  // ── Product Mix ──
  if(fn.includes('product mix')||fn.includes('product_mix')||fn.includes('pmix'))return{type:'pmix',label:'Product Mix',dr,confidence:'high'};
  // MBI Labor Analysis (weekly FLH worksheet) — must precede the generic
  // 'labor analysis' match since the file is named "MBI_Labor_Analysis.xlsx".
  if(fn.includes('mbi')&&(fn.includes('labor analysis')||fn.includes('labor_analysis')))return{type:'mbi-labor',label:'MBI Labor Analysis (FLH)',dr,confidence:'high'};
  // LifeLenz People List (Simple CSV) → Crew Skills Matrix
  if(fn.includes('people_list')||fn.includes('people list'))return{type:'people-skills',label:'Crew Skills (People List)',dr,confidence:'high'};
  // LifeLenz Employee Roster — manual upload fallback for the SAME report pullEmployeeRoster()
  // (scripts/lifelenz-pull.mjs) already pulls daily via the API (dispatch 2026-12-06, Bobbie
  // Marshall finding). Owner's real filename: "Employee_Roster_2026-11-01_to_2026-11-30.xlsx".
  // Sheet-name fallback below covers a differently-named export of the same shape.
  if(ext==='xlsx'&&(fn.includes('employee_roster')||fn.includes('employee roster')))return{type:'lifelenz-roster-manual',label:'LifeLenz Employee Roster (Manual)',dr,confidence:'high'};
  if(ext==='xlsx'&&wb&&detectLifelenzEmployeeRosterManual(wb))return{type:'lifelenz-roster-manual',label:'LifeLenz Employee Roster (Manual)',dr,confidence:'medium'};
  // LifeLenz Labor Analysis Summary Report (must come before generic 'labor analysis' match)
  // Matches both space-separated and underscore-separated filenames from the sync script
  if(fn.includes('labor analysis summary report')||fn.includes('labor_analysis_summary_report'))return{type:'ll-labor',label:'LifeLenz Labor Analysis',dr,confidence:'high'};
  // Labor Analysis
  if(fn.startsWith('labor analysis')||fn.includes('labor analysis')||fn.includes('labor_analysis'))return{type:'labor',label:'Labor Analysis',dr,confidence:'high'};
  // Service → OpsData
  // Service → OpsData (QSRSoft sheet/file naming)
  if(fn.startsWith('service ')||fn==='service')return{type:'ops',label:'OpsData (Service)',dr,confidence:'high'};
  // Controls → ControlsData (QSRSoft sheet/file naming)
  // NOTE: In the 4-sheet workbook Service=OpsData, Controls=ControlsData
  // Standalone downloads follow the same convention
  if(fn.startsWith('controls ')||fn==='controls')return{type:'ctrl',label:'ControlsData (Controls)',dr,confidence:'high'};
  // OpsTargets
  if(fn.includes('target'))return{type:'targets',label:'OpsTargets',dr,confidence:'high'};
  // ── QSRSoft email report types (must come before fuzzy matches) ─────────────
  if(fn.includes('sales ledger')||fn.includes('sales_ledger'))            return{type:'sales-ledger',      label:'QSRSoft Sales Ledger',       dr,confidence:'high'};
  if(fn.includes('daily glimpse')||fn.includes('daily_glimpse'))          return{type:'daily-glimpse',     label:'QSRSoft Daily Glimpse',      dr,confidence:'high'};
  if(fn.includes('cash sheet')||fn.includes('cash_sheet'))                return{type:'cash-sheet',        label:'QSRSoft Cash Sheet',         dr,confidence:'high'};
  if(fn.includes('labor exception')||fn.includes('labor_exception'))      return{type:'labor-exceptions',  label:'QSRSoft Labor Exceptions',   dr,confidence:'high'};
  // Fuzzy filename matches
  if(fn.includes('opsdata')||fn.includes('ops data'))return{type:'ops',label:'OpsData (fuzzy)',dr,confidence:'medium'};
  if(fn.includes('service')||fn.includes('oepe')||fn.includes('speed'))return{type:'ops',label:'OpsData (fuzzy)',dr,confidence:'medium'};
  if(fn.includes('control')||fn.includes('cash'))return{type:'ctrl',label:'ControlsData (fuzzy)',dr,confidence:'medium'};
  if(fn.includes('labor'))return{type:'labor',label:'Labor (fuzzy)',dr,confidence:'medium'};
  if(fn.includes('weather')||fn.includes('mesonet'))return{type:'weather',label:'WeatherData (fuzzy)',dr,confidence:'medium'};
  // Inventory Summary and Usage (paper/food/condiment). Matches BOTH a space-separated
  // filename ("Inventory Summary and Usage") and the underscore-separated form the browser/OS
  // actually produces when it auto-renames spaces on save ("Inventory_Summary_and_Usage") --
  // the space-only check here used to miss every real export, exactly the same filename-drift
  // bug the "Labor Analysis Summary Report" check above already guards against with its own
  // dual space/underscore match. Found live 2026-11-28 testing the owner's own real export.
  if((fn.includes('inventory summary')||fn.includes('inventory_summary'))&&fn.includes('usage'))return{type:'inventory',label:'Inventory Summary & Usage',confidence:'high',loc:(()=>{const m=filename.match(/^(\d{4,7})/);return m?m[1]:null;})()};
  // On-Hand Inventory / Variance Stat manual exports (QSRSoft Operator Security Notice
  // compliance pause, 2026-11-16 -- CLAUDE.md -- took the automated pulls for both offline with
  // no prior manual-upload fallback). Same filename-drift risk as Inventory Summary above, so
  // detection here is content-first via inventory-parse.js's own header-row sniff (never
  // renamed by the OS the way a filename is) -- the filename checks are only a fast-path hint.
  if(ext==='xlsx'&&(fn.includes('on hand inventory')||fn.includes('on_hand_inventory')||fn.includes('on-hand')))return{type:'onhand',label:'On-Hand Inventory (EOM count progress)',dr,confidence:'high'};
  if(ext==='xlsx'&&(fn.includes('variance stat')||fn.includes('variance_stat')))return{type:'variance',label:'Variance Stat (EOM diagnosis)',dr,confidence:'high'};
  if(ext==='xlsx'&&wb&&detectOnHandWorkbook(wb))return{type:'onhand',label:'On-Hand Inventory (auto-detected from content)',dr,confidence:'high'};
  if(ext==='xlsx'&&wb&&detectVarianceWorkbook(wb))return{type:'variance',label:'Variance Stat (auto-detected from content)',dr,confidence:'high'};
  // Uber Eats merchant-portal exports (2026-12-03) -- the filename is uninformative ("united_
  // states.csv", confirmed on 2 real owner-supplied samples), so this is content-sniff only,
  // same as the On-Hand/Variance sheet-fallback checks just above.
  if(wb&&detectUberEatsOrderDetailWorkbook(wb))return{type:'uber-eats-orders',label:'Uber Eats Order Detail',dr,confidence:'high'};
  if(wb&&detectUberEatsPayoutSummaryWorkbook(wb))return{type:'uber-eats-payout',label:'Uber Eats Payout Summary',dr,confidence:'high'};
  if(wb&&detectDeliveryTransactionsWorkbook(wb))return{type:'qsr-delivery-transactions',label:'QSRSoft Delivery Transactions',dr,confidence:'high'};
  if(wb&&detectTaxDetailsWorkbook(wb))return{type:'qsr-tax-details',label:'QSRSoft Tax Details',dr,confidence:'high'};
  // DoorDash "FINANCIAL" merchant-portal exports (2026-12-04) -- unlike Uber Eats, the filename
  // IS informative ("FINANCIAL_DETAILED_TRANSACTIONS_...", "FINANCIAL_PAYOUT_SUMMARY_...", real
  // owner-supplied samples), so each detect function checks filename first and content second.
  // Order matters: Detailed/Payout Summary (the two real tables) are checked before the two
  // byte-identical-subset exports (Simplified/Error Charges, routed to a no-op -- see
  // parseDoorDashDetailedTransactions' own header comment for the measurement).
  if(wb&&detectDoorDashDetailedTransactionsWorkbook(wb,filename))return{type:'doordash-transactions',label:'DoorDash Detailed Transactions',dr,confidence:'high'};
  if(wb&&detectDoorDashPayoutSummaryWorkbook(wb,filename))return{type:'doordash-payout',label:'DoorDash Payout Summary',dr,confidence:'high'};
  if(wb&&detectDoorDashSimplifiedTransactionsWorkbook(wb,filename))return{type:'doordash-simplified-redundant',label:'DoorDash Simplified Transactions (redundant with Detailed — not ingested)',dr,confidence:'high'};
  if(wb&&detectDoorDashErrorChargesWorkbook(wb,filename))return{type:'doordash-error-charges-redundant',label:'DoorDash Error Charges & Adjustments (redundant with Detailed — not ingested)',dr,confidence:'high'};
  // Projections file: detected by filename before sniff
  if(fn.includes('projection')&&(filename.endsWith('.xlsm')||filename.endsWith('.xlsx')))
    return{type:'projections',label:'Restaurant Projections',dr,confidence:'high'};
  // Last resort: content-sniff the actual file headers
  if(wb){const sniffed=sniffSheetType(wb);if(sniffed)return{...sniffed,dr};}
  return{type:'unknown',label:'Unknown — select type below',dr,confidence:'low'};
}



// SECTION 4: PARSERS
function parseLaborData(wb,sheet,defaultDateOverride){
  // Accept 'Sales' (new Operations Report format) OR 'Labor Analysis' (legacy)
  if(!sheet){
    const names=(wb.SheetNames||[]);
    const salesSheet = names.find(s=>s.toLowerCase()==='sales'||s.toLowerCase().startsWith('sales '));
    const laborSheet = names.find(s=>s.toLowerCase().startsWith('labor analysis'));
    sheet = salesSheet || laborSheet || names[0] || 'Labor Analysis';
  }
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw),h=raw[hi]||[];
  // Detect period-summary format: Operations Report summary has no Business Date column.
  // Extract "to" date from sheet name (e.g. "Sales 2026-05-01 to 2026-05-14").

  // ── Period-summary date handling ─────────────────────────────────────────
  // Operations Report sheets have no Business Date column — they're aggregated
  // over the period. Use defaultDateOverride (from filename) → sheet name → today.
  const _dateColIdx=fc(h,'Business Date','Date','Period');
  const _sheetDates=(sheet||'').match(/(\d{4}-\d{2}-\d{2})/g)||[];
  const _summaryDate=_dateColIdx<0
    ?(defaultDateOverride||(_sheetDates.length?new Date(_sheetDates[_sheetDates.length-1]+'T12:00:00'):new Date()))
    :null;
  const C={loc:fc(h,'Loc','Store'),date:_dateColIdx,
    sales:fc(h,'Product Sales'),allNetSales:fc(h,'All Net Sales'),
    proj:findCol(h,'WFM Projected Sales','Projected Sales','Proj Sales','Sales Projection','Projected Net Sales','Forecasted Sales','Forecast Sales','Proj. Sales'),
    gc:fc(h,'STW GC','GC'),actualGC:findCol(h,'Actual GC'),
    opp:fc(h,'Opportunity Cost %'),oppD:fc(h,'Opportunity Cost $'),
    avgChk:fc(h,'Average Check'),
    tpph:findCol(h,'TPPH'),spph:findCol(h,'SPPH'),avn:fc(h,'Act vs Need'),
    labor:fc(h,'Punched Labor %'),crewLaborPct:fc(h,'Crew Labor %'),
    totalLaborPct:fc(h,'Total Labor %'),
    otHrs:fc(h,'OT Hrs'),otD:fc(h,'OT $'),
    actHrs:fc(h,'Act Hrs'),avgRate:fc(h,'Avg Rate'),
    salMgr:fc(h,'Salaried Manager Hours'),
    fixCon:fc(h,'Fixed Contract Hours'),fixSch:fc(h,'Fixed Labor Hours Scheduled'),
    varNeed:fc(h,'Variable Labor Hours Needed'),
    flrNeed:fc(h,'Floor Management Hours Needed'),flrSch:fc(h,'Floor Hours Sched'),
    projTot:fc(h,'Projected Total Hrs'),totNeed:fc(h,'Total Hours Needed'),
    // ── Channel Sales (from Operations Report Sales sheet) ──
    salesVsLYPct:findCol(h,'All Net Sales +/- %'),
    dtSales:findCol(h,'DT Sales'),dtGC:findCol(h,'DT GC'),dtAvgChk:findCol(h,'DT Average Check'),dtPctTotal:findCol(h,'DT % of Total Sales'),
    bfSales:fc(h,'Breakfast All Net Sales','BF All Net Sales','Breakfast Net Sales','BF Net Sales','Breakfast Sales','BF Sales','Breakfast All Sales','Breakfast Total Sales'),bfGC:fc(h,'Breakfast GC','BF GC'),bfAvgChk:fc(h,'Breakfast Average Check','BF Average Check'),bfPctTotal:fc(h,'Breakfast % of Total Sales','BF % of Total Sales','Breakfast %','BF %'),
    delivSales:fc(h,'McDelivery Net Sales','Delivery Net Sales','Delivery All Net Sales','McDelivery Sales','Delivery Sales','3PD Net Sales','3rd Party Delivery Net Sales','3PD Sales','3PD All Net Sales','3rd Party Net Sales','McDelivery All Net Sales','Delivery Total Sales'),delivGC:fc(h,'McDelivery GC','Delivery GC'),delivAvgChk:fc(h,'McDelivery Average Check','Delivery Average Check'),delivPctTotal:fc(h,'McDelivery % of Total Sales','Delivery % of Total Sales','McDelivery %'),
    mopSales:fc(h,'MOP Sales','MOP Net Sales','Mobile Order and Pay Net Sales','Mobile Order Sales','Mobile Order & Pay Net Sales','MOB Sales','MOB Net Sales','Mobile All Net Sales','MOP All Net Sales','App Sales','Mobile App Sales'),mopGC:fc(h,'MOP GCs','MOP GC','MOB GC'),mopAvgChk:fc(h,'MOP Average Check','Mobile Order Average Check','MOB Average Check'),mopPctTotal:fc(h,'MOP Sales %','MOP % of Total Sales','MOP %','MOB %'),
    kioskSales:fc(h,'Kiosk All Net Sales','Kiosk Net Sales','Kiosk Sales','KSK Net Sales','KSK Sales','KSK All Net Sales','Self Order Kiosk Net Sales','Self-Order Kiosk Net Sales','SOK Net Sales','SOK Sales'),kioskGC:fc(h,'Kiosk GC','KSK GC'),kioskAvgChk:fc(h,'Kiosk Average Check','KSK Average Check'),kioskPctTotal:fc(h,'Kiosk % of Total Sales','Kiosk %','KSK %'),
    eatInSales:findCol(h,'Eat in Sales'),eatInGC:findCol(h,'Eat in GC'),
    inStoreSales:findCol(h,'In-Store All Net Sales'),inStoreGC:findCol(h,'In-Store GC'),inStorePctTotal:findCol(h,'In-Store % of Total Sales'),
    fcSales:findCol(h,'FC All Net Sales'),fcGC:findCol(h,'FC GC'),fcPctTotal:findCol(h,'FC % of Total Sales')};
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const loc=String(r[C.loc]||'').trim();if(!loc||!/^\d+$/.test(loc))continue;
    const dt=C.date>=0?parseXLDate(r[C.date]):_summaryDate;if(!dt)continue;
    const flrNeed=parseNum(r[C.flrNeed]);
    const flrSch=parseNum(r[C.flrSch]);
    // Labor % standardized on PUNCHED for ALL locations (Notes 35). Crew Labor % includes
    // Salaried Manager Labor $ where configured (FL) → reads higher than OK; keeping it as the
    // headline mixed the two markets. Headline laborPct = Punched Labor % only; crew/total are
    // exposed separately for transparency + a future Total-Labor view. A row with no punched
    // value now yields null (resolver falls through to the auto Daily-Glimpse punched %) rather
    // than silently substituting crew. See memory/project-labor-pct-punched-vs-crew.md.
    const punchLaborPct=parsePct(r[C.labor]);
    const crewLaborPct=parsePct(r[C.crewLaborPct]);
    const totalLaborPct=parsePct(r[C.totalLaborPct]);
    rows.push({loc,date:dt,isPeriodSummary:!!_summaryDate,
      punchLaborPct,crewLaborPct,totalLaborPct,
      sales:parseNum(r[C.sales])||parseNum(r[C.allNetSales]),
      allNetSales:parseNum(r[C.allNetSales]),
      projSales:parseNum(r[C.proj]),
      gc:parseNum(r[C.gc]),actualGC:parseNum(r[C.actualGC]),
      oppCostPct:parsePct(r[C.opp]),oppCostDollar:parseNum(r[C.oppD]),
      avgCheck:parseNum(r[C.avgChk]),tpph:parseNum(r[C.tpph]),spph:parseNum(r[C.spph]),
      actVsNeed:parseNum(r[C.avn]),laborPct:punchLaborPct,
      otHrs:parseNum(r[C.otHrs]),otDollar:parseNum(r[C.otD]),
      actHrs:parseNum(r[C.actHrs]),avgRate:parseNum(r[C.avgRate]),
      salaryMgrHrs:parseNum(r[C.salMgr]),
      fixedContractHrs:parseNum(r[C.fixCon]),fixedSchedHrs:parseNum(r[C.fixSch]),
      variableNeeded:parseNum(r[C.varNeed]),
      floorMgmtNeeded:flrNeed,floorHrsSched:flrSch,
      floorCompliance:flrNeed>0?flrSch/flrNeed:null,
      // Channel sales breakdown
      salesVsLYPct:parseNum(r[C.salesVsLYPct])||null,
      dtSales:parseNum(r[C.dtSales]),dtGC:parseNum(r[C.dtGC]),dtAvgChk:parseNum(r[C.dtAvgChk]),dtPctTotal:parsePct(r[C.dtPctTotal]),
      bfSales:parseNum(r[C.bfSales]),bfGC:parseNum(r[C.bfGC]),bfAvgChk:parseNum(r[C.bfAvgChk]),bfPctTotal:parsePct(r[C.bfPctTotal]),
      delivSales:parseNum(r[C.delivSales]),delivGC:parseNum(r[C.delivGC]),delivAvgChk:parseNum(r[C.delivAvgChk]),delivPctTotal:parsePct(r[C.delivPctTotal]),
      mopSales:parseNum(r[C.mopSales]),mopGC:parseNum(r[C.mopGC]),mopAvgChk:parseNum(r[C.mopAvgChk]),mopPctTotal:parsePct(r[C.mopPctTotal]),
      kioskSales:parseNum(r[C.kioskSales]),kioskGC:parseNum(r[C.kioskGC]),kioskAvgChk:parseNum(r[C.kioskAvgChk]),kioskPctTotal:parsePct(r[C.kioskPctTotal]),
      eatInSales:parseNum(r[C.eatInSales]),eatInGC:parseNum(r[C.eatInGC]),
      inStoreSales:parseNum(r[C.inStoreSales]),inStoreGC:parseNum(r[C.inStoreGC]),inStorePctTotal:parsePct(r[C.inStorePctTotal]),
      fcSales:parseNum(r[C.fcSales]),fcGC:parseNum(r[C.fcGC]),fcPctTotal:parsePct(r[C.fcPctTotal])});
  }
  return rows;
}


// ── Operations Report SALES sheet -> ops_sales_daily (2026-12-15, owner: "lots of great data there to be
// saved and used"). parseLaborData also reads this sheet but (a) with the single-row header, so on the
// real two-row-header sheet (group labels on row 1, field names on row 2) every named column resolved to
// -1 and its sales/GC read 0, and (b) it feeds the MANUAL-only laborRows stream, which nothing persisted
// for post-Nov-17 days. This parser keeps the sheet's own numbers exactly, nulls (never 0) what is absent,
// and is DAILY-ONLY: a period-summary sheet (no Date column) returns [] -- the same guard
// opsReportIsDaily applies, so a period total can never be stored as one day.
// Fields: Product Sales + All Net Sales + STW GC with their LY columns (the report's own LY basis), and
// per channel (breakfast / drive-thru / McDelivery / eat-in / kiosk / in-store / front counter / MOP /
// takeout) sales, sales LY, GC, GC LY. +/- columns are derivable and not stored. Header matching is EXACT
// (normalised), never substring, so 'DT Sales' cannot land on 'DT Sales LY'.
const OPS_SALES_CHANNELS=[
  ['bf','Breakfast All Net Sales','Breakfast GC'],['dt','DT Sales','DT GC'],['deliv','McDelivery Net Sales','McDelivery GC'],
  ['eatIn','Eat in Sales','Eat in GC'],['kiosk','Kiosk All Net Sales','Kiosk GC'],['inStore','In-Store All Net Sales','In-Store GC'],
  ['fc','FC All Net Sales','FC GC'],['mop','MOP Sales','MOP GC'],['takeout','Takeout Sales','Takeout GC']];
function parseOpsSalesData(wb,sheet,defaultDateOverride){
  const names=(wb&&wb.SheetNames)||[];
  sheet=sheet||names.find(s=>/^sales(\s|$)/i.test(String(s)));
  if(!sheet||!wb.Sheets[sheet])return [];
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw),h=mergeSubHeaderRow(raw,hi);
  const norm=x=>String(x==null?'':x).replace(/[\u00a0\u2009\u202f\u2060]/g,' ').replace(/\s+/g,' ').trim().toLowerCase();
  const col=name=>{const t=norm(name);for(let i=0;i<h.length;i++)if(norm(h[i])===t)return i;return -1;};
  const cLoc=col('Loc'),cDate=Math.max(col('Business Date'),col('Date'));
  if(cLoc<0||cDate<0)return [];                                   // no per-day Date column = period summary: refuse
  const n=v=>{if(v==null||v==='')return null;const x=typeof v==='number'?v:parseFloat(String(v).replace(/[$,]/g,''));return Number.isFinite(x)?x:null;};
  const C={ans:col('All Net Sales'),ansLY:col('All Net Sales LY'),prod:col('Product Sales'),prodLY:col('Product Sales LY'),
    gc:col('STW GC'),gcLY:col('STW GC LY'),chk:col('Average Check'),chkLY:col('Average Check LY')};
  const ch=OPS_SALES_CHANNELS.map(([k,sName,gName])=>({k,s:col(sName),sLY:col(sName+' LY'),g:col(gName),gLY:col(gName+' LY')}));
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    // A CLOSED store's Loc cell is decorated -- measured on the owner's real Nov export: "18213 (Closed) (18213)" --
    // so accept "<digits>" optionally followed by a parenthesised label. Skips the sub-header row and the "Total" row.
    const lm=String(r[cLoc]==null?'':r[cLoc]).trim().match(/^(\d+)(?:\s*\(.*)?$/);if(!lm)continue;
    const loc=lm[1];
    const dt=parseXLDate(r[cDate]);if(!dt)continue;
    const o={loc:String(+loc),date:dt,
      allNetSales:n(r[C.ans]),allNetSalesLY:n(r[C.ansLY]),productSales:n(r[C.prod]),productSalesLY:n(r[C.prodLY]),
      stwGc:n(r[C.gc]),stwGcLY:n(r[C.gcLY]),avgCheck:n(r[C.chk]),avgCheckLY:n(r[C.chkLY])};
    o.sales=o.productSales;o.gc=o.stwGc;       // metric-source aliases (the field names its sales/gc chains read)
    for(const c of ch){o[c.k+'Sales']=n(r[c.s]);o[c.k+'SalesLY']=n(r[c.sLY]);o[c.k+'Gc']=n(r[c.g]);o[c.k+'GcLY']=n(r[c.gLY]);}
    if(o.productSales==null&&o.allNetSales==null&&o.stwGc==null)continue;
    rows.push(o);
  }
  return rows;
}

function parseOpsData(wb,sheet,defaultDateOverride){
  // Accept 'Service' (new Operations Report format) OR 'OpsData' (legacy)
  if(!sheet){
    const names=(wb.SheetNames||[]);
    const svcSheet  = names.find(s=>s.toLowerCase()==='service'||s.toLowerCase().startsWith('service '));
    const opsSheet  = names.find(s=>s.toLowerCase()==='opsdata'||s.toLowerCase().startsWith('opsdata'));
    sheet = svcSheet || opsSheet || names[0] || 'OpsData';
  }
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw),h=mergeSubHeaderRow(raw,hi);
  // Detect period-summary format: Operations Report summary has no Business Date column.
  // Extract "to" date from sheet name (e.g. "Sales 2026-05-01 to 2026-05-14").

  // ── Period-summary date handling ─────────────────────────────────────────
  // Operations Report sheets have no Business Date column — they're aggregated
  // over the period. Use defaultDateOverride (from filename) → sheet name → today.
  const _dateColIdx=fc(h,'Business Date','Date','Period');
  const _sheetDates=(sheet||'').match(/(\d{4}-\d{2}-\d{2})/g)||[];
  const _summaryDate=_dateColIdx<0
    ?(defaultDateOverride||(_sheetDates.length?new Date(_sheetDates[_sheetDates.length-1]+'T12:00:00'):new Date()))
    :null;
  const C={loc:fc(h,'Loc','Store'),date:_dateColIdx,oepe:findCol(h,'OEPE W/O Parked'),
    park:findCol(h,'DT Parked %'),kvst:findCol(h,'KVS Time Per GC'),
    kvsu:findCol(h,'KVS Healthy Usage'),r2p:findCol(h,'R2P')};
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const loc=String(r[C.loc]||'').trim();if(!loc||!/^\d+$/.test(loc))continue;
    const dt=C.date>=0?parseXLDate(r[C.date]):_summaryDate;if(!dt)continue;const kv=r[C.kvsu];
    let kvsu=0;
    if(typeof kv==='number')kvsu=kv>1?kv/100:kv;
    else if(kv){const s=String(kv).replace('%','').replace("'",'').trim();kvsu=parseFloat(s)>1?parseFloat(s)/100:parseFloat(s)||0;}
    rows.push({loc,date:dt,oepe:parseFloat(r[C.oepe])||0,park:parsePct(r[C.park]),
      kvst:parseFloat(r[C.kvst])||0,kvsu,r2p:parseFloat(r[C.r2p])||0});
  }
  return rows;
}

// Guard: does an Operations Report workbook carry per-day rows? A daily report
// has a Business Date column on its Sales/Service sheet; a period-summary export
// does not. We refuse period summaries — daily rows are the source of truth and
// any period figure is computed from them. Returns true when daily (or when the
// workbook isn't an ops-style sheet we should block), false for a period summary.
function opsReportIsDaily(wb){
  const names=(wb&&wb.SheetNames)||[];
  const hasDateCol=pred=>{
    const sn=names.find(s=>pred(String(s).toLowerCase()));
    if(!sn) return null; // sheet not present
    const raw=parseRaw(wb,sn); const h=raw[autoHdrRow(raw)]||[];
    return fc(h,'Business Date','Date','Period')>=0;
  };
  const checks=[hasDateCol(s=>s==='sales'||s.startsWith('sales ')),
                hasDateCol(s=>s==='service'||s.startsWith('service '))].filter(v=>v!==null);
  if(!checks.length) return true; // no recognizable Sales/Service sheet — don't block
  return checks.some(Boolean);
}

function parseCtrlData(wb,sheet,defaultDateOverride){
  // Accept 'Controls' (new Operations Report format) OR 'ControlsData' (legacy)
  if(!sheet){
    const names=(wb.SheetNames||[]);
    const ctrlSheet = names.find(s=>s.toLowerCase()==='controls'||s.toLowerCase().startsWith('controls '));
    const ctrlData  = names.find(s=>s.toLowerCase().startsWith('controlsdata'));
    sheet = ctrlSheet || ctrlData || names[0] || 'ControlsData';
  }
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw),h=mergeSubHeaderRow(raw,hi);
  // ── Period-summary date handling ─────────────────────────────────────────
  // Operations Report sheets have no Business Date column — they're aggregated
  // over the period. Use defaultDateOverride (from filename) → sheet name → today.
  const _dateColIdx=fc(h,'Business Date','Date','Period');
  const _sheetDates=(sheet||'').match(/(\d{4}-\d{2}-\d{2})/g)||[];
  const _summaryDate=_dateColIdx<0
    ?(defaultDateOverride||(_sheetDates.length?new Date(_sheetDates[_sheetDates.length-1]+'T12:00:00'):new Date()))
    :null;
  const C={loc:fc(h,'Loc','Store'),date:_dateColIdx,
    // Cash
    cashOS:fc(h,'Cash Over/Short %','Cash Over/ Short %','Cash O/S %'),
    cashOSAmt:fc(h,'Cash Over/Short','Cash Over/ Short $'),
    // T-Reds
    tRedAPct:fc(h,'T-Red After Pct','T-Red After %'),
    tRedACnt:fc(h,'T-Red After Cnt','T-Red After Count'),
    tRedBPct:fc(h,'T-Red Before Pct','T-Red Before %'),
    tRedBCnt:fc(h,'T-Red Before Cnt','T-Red Before Count'),
    // T-Red dollars (2026-12-17): the Controls sheet carries "T-Red Before Amt" / "T-Red After Amt"; they were never read.
    tRedAAmt:fc(h,'T-Red After Amt','T-Red After $'),
    tRedBAmt:fc(h,'T-Red Before Amt','T-Red Before $'),
    // Crew (punched) labor dollars (2026-12-17): "Punched Labor $" -- replaces qsr_labor_summary.crew_labor_dollars.
    crewLaborDollar:fc(h,'Punched Labor $','Punched Labor Amt','Crew Labor $'),
    // POS / Refunds
    posCnt:fc(h,'POS Overrings Cnt','POS Overrings'),
    posAmt:fc(h,'POS Overrings Amt','POS Overrings $'),
    // OT — in new format at col 2
    otHrs:fc(h,'OT Hrs','OT Hours'),otD:fc(h,'OT $','OT Dollar'),
    // Labor — new format has both. They are NOT the same number (owner-verified, 2026-08-03:
    // e.g. store 6178 read Actual 25.84% vs Punched 23.23% for the same period) — standardize
    // on Punched Labor % for all locations (project-labor-pct-punched-vs-crew.md), Actual as
    // fallback only for older/partial sheets that lack a Punched column.
    actLabor:fc(h,'Actual Labor %','Punched Labor %','Labor %'),
    punchLabor:fc(h,'Punched Labor %','Punched Labor'),
    // Operations
    avn:fc(h,'Act vs Need','Act vs Need %'),
    tpph:fc(h,'TPPH','Trans Per Person Hour'),
    spph:findCol(h,'SPPH'),
    avgRate:fc(h,'Avg Rate','Avg Rate of Pay'),
    actHrs:fc(h,'Act Hrs','Actual Hours'),
    crewHrs:fc(h,'Crew Labor Hours','Crew Hours'),
    // Promo group (separate from Discount group in Operations Report)
    promoPct:fc(h,'Promo Pct','Promo %'),
    promoAmt:fc(h,'Promo Amt','Promo $'),
    promoCnt:findCol(h,'Promo Cnt'),
    // Discount group (separate from Promo)
    discPct:fc(h,'Discount Pct','Discount %'),
    discAmt:fc(h,'Discount Amt','Discount $'),
    discCnt:findCol(h,'Discount Cnt'),
    // Refunds
    cashRefCnt:fc(h,'Cash Refund Cnt'),cashRefAmt:fc(h,'Cash Refund Amt'),
    cashlessRefCnt:fc(h,'Cashless Refund Cnt'),cashlessRefAmt:fc(h,'Cashless Refund Amt'),
    manRef:fc(h,'Manual Refund/Overring Amt','Manual Refund/Overring $','Manual Refund'),
    // Drawer
    drawer:findCol(h,'Drawer Opens'),
    // Meals
    empMeal:fc(h,'Emp Meal Amt','Emp Meal $'),mgrMeal:fc(h,'Manager Meal Amt','Mgr Meal $'),
    // Cash management
    petty:fc(h,'Petty Cash Amt','Petty Cash $'),deposit:fc(h,'Deposit Amt','Deposit $'),
    salMgr:fc(h,'Salaried Manager Hours','Salaried Mgr Hrs')};
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const loc=opsLocCell(r[C.loc]);if(!loc)continue;
    const dt=C.date>=0?parseXLDate(r[C.date]):_summaryDate;if(!dt)continue;
    const pettyAmt=parseFloat(r[C.petty])||0;
    // Prefer Punched Labor % (2026-08-03 — was backwards; see the owner-verified C.actLabor
    // comment above), fall back to Actual Labor % only when a sheet has no Punched column.
    const laborPctVal = parsePct(r[C.punchLabor]) || parsePct(r[C.actLabor]);
    rows.push({loc,date:dt,
      cashOSPct:parsePct(r[C.cashOS]),cashOSAmt:parseFloat(r[C.cashOSAmt])||0,
      tRedAPct:parsePct(r[C.tRedAPct]),tRedACnt:parseFloat(r[C.tRedACnt])||0,
      tRedBPct:parsePct(r[C.tRedBPct]),tRedBCnt:parseFloat(r[C.tRedBCnt])||0,
      posOverCnt:parseFloat(r[C.posCnt])||0,posOverAmt:parseFloat(r[C.posAmt])||0,
      otHrs:parseFloat(r[C.otHrs])||0,otDollar:parseFloat(r[C.otD])||0,
      laborPct:laborPctVal,actVsNeed:parseFloat(r[C.avn])||0,
      discPct:parsePct(r[C.discPct]),discAmt:parseFloat(r[C.discAmt])||0,
      discCnt:parseFloat(r[C.discCnt])||0,
      promoPct:parsePct(r[C.promoPct]),promoAmt:parseFloat(r[C.promoAmt])||0,
      promoCnt:parseFloat(r[C.promoCnt])||0,
      cashRefCnt:parseFloat(r[C.cashRefCnt])||0,cashRefAmt:parseFloat(r[C.cashRefAmt])||0,
      cashlessRefCnt:parseFloat(r[C.cashlessRefCnt])||0,cashlessRefAmt:parseFloat(r[C.cashlessRefAmt])||0,
      manualRefAmt:parseFloat(r[C.manRef])||0,drawerOpens:parseFloat(r[C.drawer])||0,
      tpph:parseFloat(r[C.tpph])||0,spph:parseFloat(r[C.spph])||0,
      avgRate:parseFloat(r[C.avgRate])||0,
      empMealAmt:parseFloat(r[C.empMeal])||0,mgrMealAmt:parseFloat(r[C.mgrMeal])||0,
      actHrs:parseFloat(r[C.actHrs])||0,crewHrs:parseFloat(r[C.crewHrs])||0,
      salaryMgrHrs:parseFloat(r[C.salMgr])||0,
      // null (not 0) when the sheet has no such column, so an older-format file never writes a fake zero over real data.
      tRedAAmt:C.tRedAAmt>=0?(parseFloat(r[C.tRedAAmt])||0):null,tRedBAmt:C.tRedBAmt>=0?(parseFloat(r[C.tRedBAmt])||0):null,
      crewLaborDollar:C.crewLaborDollar>=0?(parseFloat(r[C.crewLaborDollar])||0):null,
      pettyAmt,hasPettyCash:pettyAmt>0,depositAmt:parseFloat(r[C.deposit])||0});
  }
  return rows;
}

function parseWeatherData(wb,sheet){
  sheet=sheet||'WeatherData';
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw),h=raw[hi]||[];
  const C={loc:fc(h,'Loc','Store'),date:fc(h,'Date','Business Date'),yr:findCol(h,'YEAR'),mo:findCol(h,'MONTH'),dy:findCol(h,'DAY'),
    stid:findCol(h,'STID'),tmax:findCol(h,'TMAX'),tmin:findCol(h,'TMIN'),davg:findCol(h,'DAVG'),
    havg:findCol(h,'HAVG'),wcmn:findCol(h,'WCMN'),wmax:findCol(h,'WMAX'),wspd:findCol(h,'WSPD'),
    rain:findCol(h,'RAIN'),rnum:findCol(h,'RNUM'),rmax:findCol(h,'RMAX'),mslp:findCol(h,'MSLP')};
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    let dt=C.date>=0?parseXLDate(r[C.date]):null;
    if(!dt&&C.yr>=0&&C.mo>=0&&C.dy>=0){const yr=parseInt(r[C.yr]),mo=parseInt(r[C.mo]),d=parseInt(r[C.dy]);if(yr&&mo&&d)dt=new Date(yr,mo-1,d);}
    if(!dt)continue;
    let loc=C.loc>=0?String(r[C.loc]||'').trim():'';
    const stid=C.stid>=0?String(r[C.stid]||'').trim():'';
    if(!loc&&stid)loc=stid;if(!loc)continue;
    rows.push({loc,date:dt,stid,tmax:parseFloat(r[C.tmax])||0,tmin:parseFloat(r[C.tmin])||0,
      davg:parseFloat(r[C.davg])||0,havg:parseFloat(r[C.havg])||0,wcmn:parseFloat(r[C.wcmn])||0,
      wmax:parseFloat(r[C.wmax])||0,wspd:parseFloat(r[C.wspd])||0,
      rain:parseFloat(r[C.rain])||0,rnum:parseFloat(r[C.rnum])||0,rmax:parseFloat(r[C.rmax])||0,
      mslp:parseFloat(r[C.mslp])||0});
  }
  return rows;
}

function parseTargets(wb,sheet){
  sheet=sheet||'OpsTargets';
  const raw=parseRaw(wb,sheet);
  // targets files may use 'Restaurant' or 'Loc' as the store column — autoHdrRow only finds 'loc'
  const hi=(()=>{for(let i=0;i<Math.min(6,raw.length);i++){const r=raw[i]||[];if(r.some(c=>c&&/^(loc|store|restaurant|index)$/i.test(String(c).trim())))return i;}return autoHdrRow(raw);})();
  const h=raw[hi]||[];
  const C={
    loc:         fc(h,'Loc','Store','Restaurant'),
    // Service targets
    oepe:        findCol(h,'Target OEPE'),
    tpph:        fc(h,'TPPH\nTarget','Target TPPH'),
    kvst:        findCol(h,'Target KVS Time'),
    kvsu:        findCol(h,'Target KVS Usage'),
    park:        findCol(h,'Target DT Parked %'),
    avgCheck:    findCol(h,'Average Check'),
    prodSales:   findCol(h,'Product Sales'),
    // Labor targets
    labor:       fc(h,'Labor Target','Combined Labor %'),
    crewLabor:   findCol(h,'Crew Labor %'),
    bonusCrew:   findCol(h,'Bonus Crew Labor%'),
    growth:      findCol(h,'Growth Goal %'),
    // Controls — T-Reds
    tRedBPct:    findCol(h,'T-Reds Before %'),
    tRedBAvg:    findCol(h,'T-Reds Before Avg'),
    tRedBDollar: findCol(h,'T-Reds Before $'),
    tRedAPct:    findCol(h,'T-Reds After %'),
    tRedAAvg:    findCol(h,'T-Reds After Avg'),
    tRedADollar: findCol(h,'T-Reds After $'),
    // Voice / SMG — OSAT B2B (1★) review target
    osatB2B:     fc(h,'Overall Satisfaction B2B','Overall Sat B2B','OSAT B2B'),
    // Controls — Promo/Discount
    promoCnt:    findCol(h,'Promo #'),
    promoPct:    findCol(h,'Promo %'),
    promoAmt:    findCol(h,'Promo $'),
    discCoupPct: findCol(h,'Disc Coup %'),
    // Controls — Drawer/POS/Refund
    drawer:      findCol(h,'Drawer Opens'),
    posOverPct:  findCol(h,'POS Overring %'),
    posOverAmt:  findCol(h,'POS Overing $'),
    refundCnt:   findCol(h,'Refund #'),
    refundPct:   findCol(h,'Refund %'),
    refundAmt:   findCol(h,'Refund $'),
    refundCash:  findCol(h,'Refund Cashless $'),
    manRefPct:   fc(h,'Manual Refund/ Overring %','Manual Refund'),
    manRefAmt:   findCol(h,'Manual Refund/ Overring $'),
    // Controls — Cash
    cashOSPct:   fc(h,'Cash Over/ Short %','Cash Over/Short %'),
    cashOSAmt:   fc(h,'Cash Over/ Short $','Cash Over/Short $'),
    // FOB targets
    fobBase:     fc(h,'Base Food\n%','Base Food %','Base Food%','Base Food Pct','BaseFoodPct','Base Food Target','Base Food'),
    fobCompWaste:findCol(h,'Comp Waste %'),
    fobRawWaste: fc(h,'Raw Waste %','Raw Waste'),
    fobCondiment:fc(h,'Condiment\n%','Condiment %','Condiment'),
    fobEmpFood:  fc(h,'Emp Food\n%','Emp Food %','Employee Food %','Emp Food'),
    fobStatLoss: fc(h,'Stat Loss\n%','Stat Loss %','Stat Loss'),
    fobUnex:     fc(h,'Unex Diff\n%','Unex Diff %','Unexplained Diff %','Unex Diff'),
    fobTarget:   fc(h,'FOB Target w/o Disc Coup','FOB Target'),
    fobTotalFC:  fc(h,'Total Food Cost\n%','Total Food Cost %','Total Food Cost'),
    fobBonusBase:fc(h,'Bonus Food Over Base Target','Bonus Food'),
    // Other
    paperCost:   fc(h,'P &. L Paper Cost %','Paper Cost %','P&L Paper'),
    opSupply:    findCol(h,'Op Supply Target'),
    bonusCrew:   findCol(h,'Bonus Crew Labor%'),
    fobBonusBase:findCol(h,'Bonus Food Over Base Target','Bonus Food'),
    posOverAmt:  findCol(h,'POS Overing $','POS Overring $'),
    refundAmt:   findCol(h,'Refund $'),
    refundCash:  findCol(h,'Refund Cashless $'),
    manRefAmt:   findCol(h,'Manual Refund/ Overring $'),
  };
  const targets={};
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const rawLoc=String(r[C.loc]||'').trim();
    // Support plain "3708" and "3708 - ARDMORE-BROADWAY" (Restaurant column format)
    const locM=rawLoc.match(/^(\d+)/);
    const loc=locM?locM[1]:'';
    if(!loc)continue;
    targets[loc]={
      // Service / Operations
      tOepe:       parseFloat(r[C.oepe])||140,
      tTpph:       parseFloat(r[C.tpph])||5.5,
      tKvst:       parseFloat(r[C.kvst])||50,
      tKvsu:       parsePct(r[C.kvsu]),
      tPark:       parsePct(r[C.park]),
      tAvgCheck:   parseFloat(r[C.avgCheck])||0,
      tProdSales:  parseFloat(r[C.prodSales])||0,
      tR2p:        90,
      tOsatB2B:    parsePct(r[C.osatB2B]),   // OSAT B2B (1★) target → One-Pager review

      // Labor
      tLabor:      parsePct(r[C.labor])||parsePct(r[C.crewLabor]),
      tCrewLabor:  parsePct(r[C.crewLabor]),
      tCombLabor:  parsePct(r[C.labor]),
      tGrowth:     parsePct(r[C.growth])||.05,
      // T-Reds
      tRedBPct:    parsePct(r[C.tRedBPct]),
      tRedBAvg:    parseFloat(r[C.tRedBAvg])||0,
      tRedBDollar: parseFloat(r[C.tRedBDollar])||0,
      tRedAPct:    parsePct(r[C.tRedAPct]),
      tRedAAvg:    parseFloat(r[C.tRedAAvg])||0,
      tRedADollar: parseFloat(r[C.tRedADollar])||0,
      // Promo / Discount
      tPromoCnt:   parseFloat(r[C.promoCnt])||0,
      tPromoPct:   parsePct(r[C.promoPct]),
      tPromoAmt:   parseFloat(r[C.promoAmt])||0,
      tDiscCoupPct:parsePct(r[C.discCoupPct]),
      // Drawer / POS / Refund
      tDrawer:     parseFloat(r[C.drawer])||60,
      tPosOverPct: parsePct(r[C.posOverPct]),
      tRefundCnt:  parseFloat(r[C.refundCnt])||0,
      tRefundPct:  parsePct(r[C.refundPct]),
      tManRefPct:  parsePct(r[C.manRefPct]),
      // Cash
      tCashOSPct:  parsePct(r[C.cashOSPct]),
      tCashOSAmt:  parseFloat(r[C.cashOSAmt])||0,
      // FOB
      tFOBBase:    parsePct(r[C.fobBase]),
      tCompWaste:  parsePct(r[C.fobCompWaste]),
      tRawWaste:   parsePct(r[C.fobRawWaste]),
      tCondiment:  parsePct(r[C.fobCondiment]),
      tEmpFood:    parsePct(r[C.fobEmpFood]),
      tStatLoss:   parsePct(r[C.fobStatLoss]),
      tUnex:       parsePct(r[C.fobUnex]),
      tFOBTarget:  parsePct(r[C.fobTarget]),
      tFOBTotal:   parsePct(r[C.fobTotalFC]),
      tFOBBonusBase:parseFloat(r[C.fobBonusBase])||0,
      // Other
      tBonusLabor: parsePct(r[C.bonusCrew]),
      tPaperCost:  parsePct(r[C.paperCost]),
      tOpSupply:   parseFloat(r[C.opSupply])||0,
      tPosOverAmt: parseFloat(r[C.posOverAmt])||0,
      tRefundAmt:  parseFloat(r[C.refundAmt])||0,
      tRefundCash: parseFloat(r[C.refundCash])||0,
      tManRefAmt:  parseFloat(r[C.manRefAmt])||0,
    };
  }
  console.log(`[Targets] hdrRow=${hi} locCol=${C.loc} fobBaseCol=${C.fobBase} parsed=${Object.keys(targets).length} stores`, Object.keys(targets).slice(0,3).map(l=>({loc:l,tFOBBase:targets[l].tFOBBase,tLabor:targets[l].tLabor})));
  return targets;
}

// ── MONTHLY TARGETS PARSER ─────────────────────────────────────────────────
// Reads monthly projections file (Table 1 (2) sheet) — per-store food cost,
// labor, TPPH, and FOB component targets. Monthly values take priority over yearly.
function parseMonthlyTargets(wb){
  // Try 'Table 1 (2)' first, fall back to first sheet
  const sheetName=wb.SheetNames.includes('Table 1 (2)')?'Table 1 (2)':wb.SheetNames[0];
  const raw=parseRaw(wb,sheetName);
  // Header row: contains 'restaurant' AND ('base food' or 'fob target')
  let hi=-1;
  for(let i=0;i<Math.min(5,raw.length);i++){
    const joined=(raw[i]||[]).map(c=>String(c||'').toLowerCase()).join(' ');
    if(joined.includes('restaurant')&&(joined.includes('base food')||joined.includes('fob target'))){hi=i;break;}
  }
  if(hi<0){console.log('[MonthlyTargets] header row not found');return {};}
  const h=raw[hi]||[];
  const C={
    loc:        fc(h,'Restaurant'),
    crewLabor:  fc(h,'Crew Labor %'),
    bonusLabor: fc(h,'Bonus Crew Labor%','Bonus Crew Labor'),
    tpph:       fc(h,'TPPH\nTarget','TPPH Target','TPPH\r\nTarget'),
    labor:      fc(h,'Combined Labor %'),
    fobBase:    fc(h,'Base Food\n%','Base Food %','Base Food\r\n%'),
    discCoup:   fc(h,'Disc Coup %'),
    compWaste:  fc(h,'Comp Waste %'),
    rawWaste:   fc(h,'Raw Waste %'),
    condiment:  fc(h,'Condiment\n%','Condiment %','Condiment\r\n%'),
    empFood:    fc(h,'Emp Food\n%','Emp Food %','Emp Meal %','Emp Food\r\n%'),
    statLoss:   fc(h,'Stat Loss\n%','Stat Loss %','Stat Loss\r\n%'),
    unex:       fc(h,'Unex Diff\n%','Unex Diff %','Unex Diff\r\n%'),
    fobTarget:  fc(h,'FOB Target w/o Disc Coup','FOB Target'),
    fobTotal:   fc(h,'Total Food Cost\n%','Total Food Cost %','Total Food Cost\r\n%'),
    fobBonus:   fc(h,'Bonus Food Over Base Target','Bonus Food'),
    paperCost:  fc(h,'P &. L Paper Cost %','P & L Paper Cost %','Paper Cost %'),
    opSupply:   fc(h,'Op Supply Target'),
    salesProj:  fc(h,'Sales Projection'),
  };
  const targets={};
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i]; if(!r)continue;
    const rawLoc=String(r[C.loc]||'').trim();
    // A store row is "3708" or "3708 - NAME". A street address ("1291 N Main St") also starts with
    // 4-6 digits and used to load as a store (monthly_targets for 2026-05..07 held 34 rows, not 27);
    // anything else must be a known store number to count.
    const m=rawLoc.match(/^(\d{4,6})(?:$|\s*[-\u2013\u2014:]\s*\S)/)||(STORE_NAMES[(rawLoc.match(/^(\d{4,6})\b/)||[])[1]]?rawLoc.match(/^(\d{4,6})/):null);
    if(!m)continue;
    const loc=m[1];
    const t={};
    if(C.crewLabor>=0&&parsePct(r[C.crewLabor]))  t.tCrewLabor=parsePct(r[C.crewLabor]);
    if(C.bonusLabor>=0&&parsePct(r[C.bonusLabor])) t.tBonusLabor=parsePct(r[C.bonusLabor]);
    if(C.tpph>=0&&parseFloat(r[C.tpph]))           t.tTpph=parseFloat(r[C.tpph]);
    if(C.labor>=0&&parsePct(r[C.labor]))            t.tLabor=parsePct(r[C.labor]);
    if(C.fobBase>=0&&parsePct(r[C.fobBase]))        t.tFOBBase=parsePct(r[C.fobBase]);
    if(C.discCoup>=0&&parsePct(r[C.discCoup]))      t.tDiscCoupPct=parsePct(r[C.discCoup]);
    if(C.compWaste>=0&&parsePct(r[C.compWaste]))    t.tCompWaste=parsePct(r[C.compWaste]);
    if(C.rawWaste>=0&&parsePct(r[C.rawWaste]))      t.tRawWaste=parsePct(r[C.rawWaste]);
    if(C.condiment>=0&&parsePct(r[C.condiment]))    t.tCondiment=parsePct(r[C.condiment]);
    if(C.empFood>=0&&parsePct(r[C.empFood]))        t.tEmpFood=parsePct(r[C.empFood]);
    if(C.statLoss>=0&&parsePct(r[C.statLoss]))      t.tStatLoss=parsePct(r[C.statLoss]);
    if(C.unex>=0)                                   t.tUnex=parsePct(r[C.unex]);
    if(C.fobTarget>=0&&parsePct(r[C.fobTarget]))    t.tFOBTarget=parsePct(r[C.fobTarget]);
    if(C.fobTotal>=0&&parsePct(r[C.fobTotal]))      t.tFOBTotal=parsePct(r[C.fobTotal]);
    if(C.fobBonus>=0&&parsePct(r[C.fobBonus]))      t.tFOBBonusBase=parsePct(r[C.fobBonus]);
    if(C.paperCost>=0&&parsePct(r[C.paperCost]))    t.tPaperCost=parsePct(r[C.paperCost]);
    if(C.opSupply>=0&&parseFloat(r[C.opSupply]))    t.tOpSupply=parseFloat(r[C.opSupply]);
    if(C.salesProj>=0&&parseFloat(r[C.salesProj]))  t.tProdSales=parseFloat(r[C.salesProj]);
    if(Object.keys(t).length>0) targets[loc]=t;
  }
  console.log(`[MonthlyTargets] sheet='${sheetName}' hdr=${hi} loc=${C.loc} fobBase=${C.fobBase} parsed=${Object.keys(targets).length} stores`,Object.keys(targets).slice(0,2).map(l=>({loc:l,tFOBBase:targets[l].tFOBBase,tFOBTarget:targets[l].tFOBTarget,tLabor:targets[l].tLabor})));
  return targets;
}

// ── YEARLY TARGETS PARSER ──────────────────────────────────────────────────
// Reads MCDOK yearly targets file (Table 1 sheet) — OEPE/Park/KVS/R2P/Labor/TPPH.
// Yearly values are the baseline; monthly targets override when available.
// 2027-layout reader (src/parsers/yearly-targets-2027.js): reads every "<year> Target" sub-column by
// header text. Returns null for the older layout so the legacy reader below still handles it.
function parseYearlyTargetsDetailed(wb){
  const sheetName=wb.SheetNames.includes('Table 1')?'Table 1':wb.SheetNames[0];
  return parseYearlyTargets2027(parseRaw(wb,sheetName),wb.Sheets[sheetName]);
}
function parseYearlyTargets(wb){
  const d27=parseYearlyTargetsDetailed(wb);
  if(d27){
    // Year comes from the file's own sub-column headers. `_meta` is non-enumerable so every
    // existing caller that iterates the returned {loc:{...}} map is unaffected.
    const out={...d27.targets};
    Object.defineProperty(out,'_meta',{value:d27,enumerable:false});
    return out;
  }
  const sheetName=wb.SheetNames.includes('Table 1')?'Table 1':wb.SheetNames[0];
  const raw=parseRaw(wb,sheetName);
  // Header row: contains 'OEPE' AND a store column ('Restaurant'/'Loc'/'Store'). Requiring the
  // loc column avoids grabbing a category/title row above the real header (that row can carry the
  // word "OEPE"/"Park" as a group label but has no Restaurant cell → 0 stores parsed).
  let hi=-1;
  for(let i=0;i<Math.min(8,raw.length);i++){
    const cells=(raw[i]||[]).map(c=>String(c||'').toLowerCase().trim());
    const hasOepe=cells.some(c=>c.includes('oepe'));
    const hasLoc=cells.some(c=>/^(restaurant|loc|store)$/.test(c));
    if(hasOepe&&hasLoc){hi=i;break;}
  }
  if(hi<0){console.log('[YearlyTargets] header row not found');return {};}
  const h=raw[hi]||[];
  // First 'Restaurant'/'Loc'/'Store' column is the loc; all others are repeated for layout
  const locCol=h.findIndex(c=>/^(restaurant|loc|store)$/.test(String(c||'').toLowerCase().trim()));
  const C={
    loc:    locCol,
    oepe:   fc(h,'OEPE\nPACE','OEPE PACE','OEPE\r\nPACE'),
    park:   fc(h,'Park %'),
    kvst:   fc(h,'KVS\nPACE','KVS PACE','KVS\r\nPACE'),
    kvsu:   fc(h,'Healthy Use 2nd\nSide','Healthy Use','KVS Usage','Healthy Use 2nd\r\nSide'),
    r2p:    fc(h,'FC R2P PACE','R2P PACE','R2P'),
    tpph:   fc(h,'TPPH'),
    labor:  fc(h,'Labor'),
    fobT:   fc(h,'Food Over Base','FOB'),
    osat:   fc(h,'VOICE OSAT PACE','Voice OSAT Pace','OSAT PACE','Voice OSAT'), // → Voice OSAT (5★) target on reviews
    osatB2B:fc(h,'Overall Satisfaction B2B','Overall Sat B2B','OSAT B2B'), // → OSAT B2B (1★) target on reviews
    // Full column capture (owner req 2026-07-30 — "capture all targets on that sheet"):
    voiceEAD:  fc(h,'VOICE Execute As Designed','Execute As Designed','Voice Execute As Designed'),
    contacts1800: fc(h,'1-800 Contacts','1800 Contacts'),
    digAppPct: fc(h,'Digital App Percent of Sales','Digital App % of Sales','Digital App Percent'),
    digAppGCRD:fc(h,'Digital App (GC/R/D)','Digital App GC/R/D'),
    mcdGCRD:   fc(h,'McDelivery (GC/R/D)','McDelivery GC/R/D'),
    // "McDelivery Restaurant Wait Time" is a MERGED 2-column header in the real workbook
    // (owner, 2026-08-26): the header text lands on the LEFT column, which holds a literal "<"
    // for every row; the actual mm:ss value sits one column to the right. fc() correctly finds
    // the left (header-text) column — the value read below is deliberately offset +1, not a bug.
    mcdWait:   fc(h,'McDelivery Restaurant Wait Time','McDelivery Wait Time'),
    mcdStars:  fc(h,'McDelivery Star Rating','McDelivery Stars'),
    crewStaff: fc(h,'Crew Staffing Target','Crew Staffing'),
    shiftLead: fc(h,'Shift Leader Target','Shift Leader'),
    mgrTgt:    fc(h,'GM/DM/ Swing Mgr Target','GM/DM/Swing Mgr Target','Swing Mgr Target'),
    headcount: fc(h,'Total Headcount Target  (All Hourly)','Total Headcount Target (All Hourly)','Total Headcount Target'),
    toShiftLd: fc(h,'TTM Shift Leader T/O','Shift Leader T/O'),
    toCrew090: fc(h,'0-90 Day Crew T/O','0-90 Crew T/O'),
    toCrewYTD: fc(h,'YTD Crew T/O'),
  };
  const targets={};
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i]; if(!r)continue;
    const rawLoc=String(r[C.loc]||'').trim();
    const m=rawLoc.match(/^(\d{4,6})/); if(!m)continue;
    const loc=m[1];
    const t={};
    if(C.oepe>=0&&parseFloat(r[C.oepe]))  t.tOepe=parseFloat(r[C.oepe]);
    if(C.park>=0&&parsePct(r[C.park]))    t.tPark=parsePct(r[C.park]);
    if(C.kvst>=0&&parseFloat(r[C.kvst]))  t.tKvst=parseFloat(r[C.kvst]);
    if(C.kvsu>=0&&parsePct(r[C.kvsu]))    t.tKvsu=parsePct(r[C.kvsu]);
    if(C.r2p>=0&&parseFloat(r[C.r2p]))    t.tR2p=parseFloat(r[C.r2p]);
    if(C.tpph>=0&&parseFloat(r[C.tpph]))  t.tTpph=parseFloat(r[C.tpph]);
    if(C.labor>=0&&parsePct(r[C.labor]))  t.tLabor=parsePct(r[C.labor]);
    if(C.fobT>=0&&parsePct(r[C.fobT]))    t.tFOBTarget=parsePct(r[C.fobT]);
    if(C.osat>=0&&parsePct(r[C.osat]))    t.tOsat=parsePct(r[C.osat]);
    if(C.osatB2B>=0&&parsePct(r[C.osatB2B])) t.tOsatB2B=parsePct(r[C.osatB2B]);
    // Full column capture — Voice EAD + Digital + McDelivery + staffing/headcount + turnover.
    // %-style → parsePct; counts/times/ratings → parseFloat. Null-safe: only set when present.
    const pf=(c)=>{const v=parseFloat(r[c]);return isNaN(v)?null:v;};
    // Strips a leading "<"/">" comparison prefix (e.g. the McDelivery Star Rating column's
    // real value ">4.5") before parseFloat, which otherwise returns NaN on the bare symbol.
    const pfCmp=(c)=>{const v=parseFloat(String(r[c]==null?'':r[c]).replace(/^[<>]\s*/,''));return isNaN(v)?null:v;};
    if(C.voiceEAD>=0&&parsePct(r[C.voiceEAD])!=null) t.tVoiceEAD=parsePct(r[C.voiceEAD]);
    if(C.contacts1800>=0&&pf(C.contacts1800)!=null)  t.t1800Contacts=pf(C.contacts1800);
    if(C.digAppPct>=0&&parsePct(r[C.digAppPct])!=null) t.tDigAppPct=parsePct(r[C.digAppPct]);
    if(C.digAppGCRD>=0&&pf(C.digAppGCRD)!=null)      t.tDigAppGCRD=pf(C.digAppGCRD);
    if(C.mcdGCRD>=0&&pf(C.mcdGCRD)!=null)            t.tMcdGCRD=pf(C.mcdGCRD);
    // Value column is +1 from the matched header (see the "<"-merge comment on C.mcdWait above);
    // mm:ss (or h:mm:ss) duration string -> seconds, matching restaurantTimeSec's ACTUAL-side
    // scale (review-engine.js's delivWait metric) via the shared hmsToSec helper.
    if(C.mcdWait>=0){const wsec=hmsToSec(r[C.mcdWait+1]);if(wsec!=null)t.tMcdWait=wsec;}
    if(C.mcdStars>=0&&pfCmp(C.mcdStars)!=null)       t.tMcdStars=pfCmp(C.mcdStars);
    if(C.crewStaff>=0&&pf(C.crewStaff)!=null)        t.tCrewStaffing=pf(C.crewStaff);
    if(C.shiftLead>=0&&pf(C.shiftLead)!=null)        t.tShiftLeaders=pf(C.shiftLead);
    if(C.mgrTgt>=0&&pf(C.mgrTgt)!=null)              t.tManagers=pf(C.mgrTgt);
    if(C.headcount>=0&&pf(C.headcount)!=null)        t.tHeadcount=pf(C.headcount);
    if(C.toShiftLd>=0&&parsePct(r[C.toShiftLd])!=null) t.tToShiftLeader=parsePct(r[C.toShiftLd]);
    if(C.toCrew090>=0&&parsePct(r[C.toCrew090])!=null) t.tToCrew090=parsePct(r[C.toCrew090]);
    if(C.toCrewYTD>=0&&parsePct(r[C.toCrewYTD])!=null) t.tToCrewYTD=parsePct(r[C.toCrewYTD]);
    if(Object.keys(t).length>0) targets[loc]=t;
  }
  console.log(`[YearlyTargets] sheet='${sheetName}' hdr=${hi} parsed=${Object.keys(targets).length} stores`,Object.keys(targets).slice(0,2).map(l=>({loc:l,...targets[l]})));
  return targets;
}

// ── 3 PEAKS PARSER ─────────────────────────
// Two sheets: Sales and Service, both with Time Slice rows
// Time slices: 7am-9am, 11am-2pm, 5pm-7pm
function parse3PeaksService(wb, sheet) {
  sheet = sheet || wb.SheetNames.find(s=>s.toLowerCase()==='service'||s.toLowerCase().startsWith('service '))||wb.SheetNames.find(s=>s.toLowerCase().includes('service'))||wb.SheetNames[0];
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw,10),h=raw[hi]||[];
  const C={loc:fc(h,'Loc','Store','Location','NSN'),
    date:fc(h,'Business Date','Date','Biz Date'),
    slice:fc(h,'Time Slice','Daypart','Period'),
    oepe:fc(h,'OEPE W/O Parked','OEPE No Parked'),
    r2p:fcx(h,'R2P'),avgCTP:findCol(h,'Avg CTP'),
    kvst:fcx(h,'KVS Time Per GC'),
    kvsu:fcx(h,'KVS Healthy Usage'),
    dtGC:fcx(h,'DT GC'),
    dtOrder:fcx(h,'DT Order Time'),dtLine:fcx(h,'DT Line Time'),
    dtWin1:fcx(h,'DT Win1 Time'),dtWin2:fcx(h,'DT Win2 Time'),
    parkCnt:fcx(h,'DT Parked Count'),parkPct:fcx(h,'DT Parked %'),parkTime:fcx(h,'DT Parked Time'),
    avgDTTTL:findCol(h,'Avg DT TTL')}; 
  const rows=[];let lastLoc='';
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const rawLoc=C.loc>=0?String(r[C.loc]||'').trim():'';
    if(rawLoc&&/^\d+$/.test(rawLoc))lastLoc=rawLoc;
    const loc=lastLoc;if(!loc||!/^\d+$/.test(loc))continue;
    const dt=parseXLDate(r[C.date]);if(!dt)continue;
    const slice=String(r[C.slice]||'').trim();if(!slice)continue;
    rows.push({loc,date:dt,slice,_peakSvc:true,
      oepe:parseFloat(r[C.oepe])||0,r2p:parseFloat(r[C.r2p])||0,
      avgCTP:parseFloat(r[C.avgCTP])||0,kvst:parseFloat(r[C.kvst])||0,
      kvsu:parsePct(r[C.kvsu]),dtGC:parseFloat(r[C.dtGC])||0,
      dtOrderTime:parseFloat(r[C.dtOrder])||0,dtLineTime:parseFloat(r[C.dtLine])||0,
      dtWin1:parseFloat(r[C.dtWin1])||0,dtWin2:parseFloat(r[C.dtWin2])||0,
      parkCnt:parseFloat(r[C.parkCnt])||0,parkPct:parsePct(r[C.parkPct]),
      parkTime:parseFloat(r[C.parkTime])||0,avgDTTTL:parseFloat(r[C.avgDTTTL])||0});
  }
  return rows;
}

function parse3PeaksSales(wb, sheet) {
  sheet = sheet || wb.SheetNames.find(s=>s.toLowerCase()==='sales'||s.toLowerCase().startsWith('sales '))||wb.SheetNames.find(s=>s.toLowerCase().includes('sales'))||wb.SheetNames[0];
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw,10),h=raw[hi]||[];
  const C={loc:fc(h,'Loc','Store','Location','NSN'),
    date:fc(h,'Business Date','Date','Biz Date'),
    slice:fc(h,'Time Slice','Daypart','Period'),
    netSales:fc(h,'All Net Sales','Net Sales','Total Sales','FC All Net Sales'),
    prodSales:findCol(h,'Product Sales'),gc:fc(h,'STW GC','GC','Transactions'),
    // tpph: 'TPPH' alone used to miss QSRSoft's spelled-out header on this report
    // ("Trans Per Person Hour") -- the alias every other TPPH-reading parser in this file
    // already carries (parseMbiLaborAnalysis, FOB). That mismatch silently zeroed TPPH on
    // every 3-Peaks row while netSales/gc/avgCheck (multi-alias lookups) kept matching, which
    // is exactly the live symptom: TPPH "-" for all 3 dayparts, every sibling metric real.
    // See src/__tests__/dispatch-3peaks-tpph-header-2026-11-05.test.js.
    avgCheck:findCol(h,'Average Check'),tpph:fc(h,'TPPH','Trans Per Person Hour'),spph:findCol(h,'SPPH')};
  const rows=[];let lastLoc='';
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const rawLoc=C.loc>=0?String(r[C.loc]||'').trim():'';
    if(rawLoc&&/^\d+$/.test(rawLoc))lastLoc=rawLoc;
    const loc=lastLoc;if(!loc||!/^\d+$/.test(loc))continue;
    const dt=parseXLDate(r[C.date]);if(!dt)continue;
    const slice=String(r[C.slice]||'').trim();if(!slice)continue;
    rows.push({loc,date:dt,slice,_peakSvc:false,
      netSales:parseFloat(r[C.netSales])||0,prodSales:parseFloat(r[C.prodSales])||0,
      gc:parseFloat(r[C.gc])||0,avgCheck:parseFloat(r[C.avgCheck])||0,
      tpph:parseFloat(r[C.tpph])||0,spph:parseFloat(r[C.spph])||0});
  }
  return rows;
}

// Normalize slice names to consistent keys

// ── REGISTER AUDIT PARSER ────────────────────
// Per-employee, per-register, per-date
// FOB (Food Over Base) Parser
// Sheet name: 'FOB' in Operations Report
// A store cell on an Operations Report sheet is a bare number ("3708") -- except a CLOSED store, which QSRSoft prints decorated, measured on
// the owner's real November export: "18213 (Closed) (18213)". Returns the digits of the store number or null. Added 2026-12-16: the
// Controls and FOB parsers dropped (Controls) or MANGLED (FOB: every non-digit stripped -> "1821318213") that row, so a closed store's final
// month never reached ctrl_rows / fob_rows even though the owner's workbook carries it (the Sales sheet parser already handled it).
function opsLocCell(v) {
  const m = String(v == null ? '' : v).trim().match(/^(\d+)(?:\s*\(.*)?$/);
  return m ? m[1] : null;
}

function parseFOBData(wb, sheet, defaultDateOverride, fromDate) {
  sheet = sheet || (wb.SheetNames||[]).find(s=>s.toLowerCase()==='fob'||s.toLowerCase().startsWith('fob '))||
          (wb.SheetNames||[]).find(s=>s.toLowerCase().includes('fob'))||'FOB';
  const raw = parseRaw(wb, sheet);
  if(!raw||!raw.length) return [];
  const hi  = autoHdrRow(raw);
  // 2026-12-16: the Operations Report FOB sheet is a TWO-ROW header -- "Waste" is a merged group label over the two real columns
  // "Comp Waste %" / "Raw Waste %" on the row below (measured on the owner's real Dec 1-14 export: Durant comp 0.0019 / raw 0.0012).
  // Reading only the group row resolved both to -1, so every stored fob_rows.comp_waste / raw_waste is 0 and Targets vs Actual showed
  // "No data" for them (fob-reference.js's district-wide-zero guard was a symptom patch for exactly this). mergeSubHeaderRow is the
  // same merge the Sales/Controls/Service parsers already use; a legacy single-row FOB sheet (a store number on the next row) is untouched.
  const h   = mergeSubHeaderRow(raw, hi);
  const fc  = (...args) => findCol(h, ...args);

  // Detect period-summary format: Operations Report summary has no Business Date column.
  // Extract "to" date from sheet name (e.g. "Sales 2026-05-01 to 2026-05-14").
  const _dateColIdx=findCol(h,'Month','Business Date','Date','Period');
  const _sheetDates=(sheet||'').match(/(\d{4}-\d{2}-\d{2})/g)||[];
  const _summaryDate=_dateColIdx<0
    ?(defaultDateOverride||(_sheetDates.length?new Date(_sheetDates[_sheetDates.length-1]+'T12:00:00'):new Date()))
    :null;
  // 2026-12-01: the FOB sheet's own date/month column always carries the FIRST day of the
  // covered month, e.g. 2026-11-01 for a row covering all of November -- confirmed against two
  // of the owner's real exports, one labeled "Month", the other labeled "Date" (the FOB sheet
  // is always one row per store per month regardless of which header QSRSoft gives that
  // column -- there is no genuinely daily FOB sheet shape this parser ever sees). Reading that
  // literal value made fob_rows look ~20-30 days stale in every freshness check IMMEDIATELY
  // after a prompt upload, since "today minus the 1st of the month" is always large even on
  // upload day. The row genuinely covers the WHOLE month, so its as-of date should be the
  // month's LAST day (the real freshness-relevant date) -- same convention the period-summary
  // branch above already uses via defaultDateOverride/sheet-name dates.
  // 2026-12-15 (dispatch, production data check): the fix above has no ceiling, so a row whose
  // Month/Date column names the CURRENT, still-in-progress month (an MTD Ops Report run before
  // the month closes — confirmed live: 27 fob_rows rows, Month=2026-12-01, uploaded 2026-12-04,
  // landed dated 2026-12-31, 27 days in the future) projects to a month-end that hasn't happened
  // yet. A completed month's end-of-month date is always <= today by construction and this
  // ceiling never touches it (see the "handles December correctly" test, which mocks `now` past
  // month-end) — only an in-progress month's row is affected, and for that row "the whole month"
  // hasn't happened yet, so the real as-of date is today (the upload itself), not a fabricated
  // future date. Same "never claim data exists past right now" convention stream-freshness.js's
  // groupFreshness() already applies to a different future-date class.
  const _endOfMonth=d=>{
    if(!(d instanceof Date)||isNaN(d))return d;
    const eom=new Date(d.getFullYear(),d.getMonth()+1,0,12,0,0);
    const now=new Date();
    return eom>now?new Date(now.getFullYear(),now.getMonth(),now.getDate(),12,0,0):eom;
  };
  const C = {
    loc:        fc('Loc','Store','Location','NS#'),
    date:       _dateColIdx,
    sales:      fc('Prod Net Sales','Product Sales','Net Sales','Sales'),
    // Food Cost breakdown — Operations Report FOB column names
    baseFoodPct:fc('Base Food %','Base Food Pct','Base Food Cost %'),
    fobPct:     fc('FOB %','Food Over Base %','FOB Pct'),
    compWaste:  fc('Comp Waste %','Comp Waste Pct','Completed Waste %'),   // Completed (finished product) waste
    rawWaste:   fc('Raw Waste %','Raw Waste Pct'),                          // Raw/uncooked product waste
    condiment:  fc('Condiment %','Condiment Pct'),
    empMeal:    fc('Emp Meal %','Emp Food %','Employee Meal %'),
    statVar:    fc('Stat Var %','Stat Loss %','Statistical Variance %'),
    unexplained:fc('Unexplained %','Unexplained Pct'),
    discCoupon: fc('Disc Coupon %','Discount Coupon %','Disc Coup %'),
    // P&L promo amounts
    pLFoodPromo:fc('P & L Food Promo $','P&L Food Promo $','Food Promo'),
    pLPaperPromo:fc('P & L Paper Promo $','P&L Paper Promo $','Paper Promo'),
    pLPaperPct: fc('P & L Paper Cost %','Paper Cost %','P&L Paper Cost %'),
    pLFoodPct:  fc('P & L Food Cost %','Food Cost %','P&L Food Cost %'),
    // Cross-check metrics also in FOB
    laborPct:   fc('Actual Labor %','Labor %','Act Labor %'),
    tpph:       fc('TPPH','Trans Per Person Hour'),
    salesVsLY:  fc('Product Sales +/- %','Sales +/- %','vs LY %'),
    opsSupplies:fc('Ops Supplies','Op Supplies','Operating Supplies'),
    fobDollar:  fc('FOB $','FOB Dollar'),
    fobWOUnexpPct:    fc('FOB W/O Unexp %','FOB Without Unexplained %'),
    fobWOUnexpDollar: fc('FOB W/O Unexp $','FOB Without Unexplained $'),
    pLFoodCostDollar: fc('P & L Food Cost $','P&L Food Cost $','Food Cost $'),
    pLPaperCostDollar:fc('P & L Paper Cost $','P&L Paper Cost $','Paper Cost $'),
  };
  const rows=[];
  for(let ri=hi+1;ri<raw.length;ri++){
    const row=raw[ri];if(!row||row.every(v=>v==null||v===''))continue;
    const locRaw=opsLocCell(row[C.loc])||String(row[C.loc]||'').trim().split('-')[0].trim().replace(/[^0-9]/g,'');
    if(!locRaw||isNaN(+locRaw))continue;
    const loc=String(+locRaw);
    // A store line with no FOB figure at all (blank Prod Net Sales / Base Food % / FOB % / P&L Food Cost %) is not a snapshot: the
    // `parseFloat(..)||0` coercion below would store it as a row of literal zeros that looks like a measured result.
    const _blankC=ci=>ci<0||row[ci]==null||String(row[ci]).trim()==='';
    if(_blankC(C.sales)&&_blankC(C.baseFoodPct)&&_blankC(C.fobPct)&&_blankC(C.pLFoodPct))continue;
    const _rawDt=C.date>=0?parseXLDate(row[C.date]):_summaryDate;
    const dt=C.date>=0?_endOfMonth(_rawDt):_rawDt;
    rows.push({
      loc, date:dt,
      sales:      parseFloat(row[C.sales])||0,
      baseFoodPct:parseFloat(row[C.baseFoodPct])||0,
      fobPct:     parseFloat(row[C.fobPct])||0,
      compWaste:  parseFloat(row[C.compWaste])||0,
      rawWaste:   parseFloat(row[C.rawWaste])||0,
      condiment:  parseFloat(row[C.condiment])||0,
      empMeal:    parseFloat(row[C.empMeal])||0,
      statVar:    parseFloat(row[C.statVar])||0,
      unexplained:parseFloat(row[C.unexplained])||0,
      discCoupon: parseFloat(row[C.discCoupon])||0,
      pLFoodPromo:parseFloat(row[C.pLFoodPromo])||0,
      pLPaperPromo:parseFloat(row[C.pLPaperPromo])||0,
      pLPaperPct: parseFloat(row[C.pLPaperPct])||0,
      pLFoodPct:  parseFloat(row[C.pLFoodPct])||0,
      laborPct:   parseFloat(row[C.laborPct])||0,
      tpph:       parseFloat(row[C.tpph])||0,
      salesVsLY:  parseFloat(row[C.salesVsLY])||null,
      opsSupplies:parseFloat(row[C.opsSupplies])||0,
      fobDollar:  parseFloat(row[C.fobDollar])||0,
      fobWOUnexpPct:    parseFloat(row[C.fobWOUnexpPct])||0,
      fobWOUnexpDollar: parseFloat(row[C.fobWOUnexpDollar])||0,
      pLFoodCostDollar: parseFloat(row[C.pLFoodCostDollar])||0,
      pLPaperCostDollar:parseFloat(row[C.pLPaperCostDollar])||0,
      // Snapshot-history provenance (fob_rows.report_from/report_to/source): the report's OWN picked range, which the FOB sheet itself
      // ignores (it is month-to-date through the day before it was generated). Null when the caller did not know the range.
      reportFrom: fromDate instanceof Date&&!isNaN(fromDate)?fromDate:null,
      reportTo:   defaultDateOverride instanceof Date&&!isNaN(defaultDateOverride)?defaultDateOverride:null,
      source:     'manual',
    });
  }
  return rows;
}

function parseRegisterAudit(wb, sheet) {
  sheet = sheet || wb.SheetNames.find(s=>s.toLowerCase().startsWith('register audit'))||wb.SheetNames[0];
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw),h=raw[hi]||[];
  const C={emp:fc(h,'Emp Name','Employee','Employee Name','Cashier'),
    loc:fc(h,'Loc','Store'),date:fc(h,'Business Date','Date'),
    drawerSales:findCol(h,'Drawer Sales'),avgCheck:findCol(h,'Average Check'),
    drawerOpens:findCol(h,'Drawer Opens'),drawerGC:fc(h,'Drawer GC','GC'),
    empMealDisc:fc(h,'Emp Meal Disc $','Emp Meal $'),
    empMealCh:findCol(h,'Emp Meal Disc Ch'),
    manualRef:fc(h,'Manual Refund/Overring $','Manual Refund/Overing $','Manual Refund'),
    refundCnt:fc(h,'Refund Cnt','Cash Refund Cnt'),
    refundCash:fc(h,'Refund Cash $','Cash Refund Amt'),
    refundCashless:fc(h,'Refund Cashless $','Cashless Refund Amt'),
    mgrMeal:fc(h,'Mgr Meal $','Manager Meal Amt'),
    mgrMealCnt:fc(h,'Mgr Meal #','Manager Meal Cnt'),
    cashOS:fc(h,'Over/Short $','Cash Over/Short'),
    cashOSPct:fc(h,'Over/Short %','Cash Over/Short %'),
    posOverAmt:fc(h,'POS Overrings $','POS Overings $','POS Overrings Amt'),
    posOverCnt:fcx(h,'POS Overrings','POS Overrings Cnt','POS Overings Cnt'),
    promoAmt:fc(h,'Promo Amt'),promoCnt:fc(h,'Promo #','Promo Cnt','Promo Count'),
    promoPct:fc(h,'Promo Pct','Promo %'),
    tRedBCnt:findCol(h,'T-Red Before Cnt'),tRedBPct:findCol(h,'T-Red Before Pct'),
    tRedBAvg:findCol(h,'T-Red Before Avg'),tRedBDollar:fc(h,'T-Red Before $','T-Red Before Amt'),
    tRedACnt:findCol(h,'T-Red After Cnt'),tRedAPct:findCol(h,'T-Red After Pct'),
    tRedAAvg:findCol(h,'T-Red After Avg'),tRedADollar:fc(h,'T-Red After $','T-Red After Amt')};

  // The Register Audit uses GROUPED ROWS:
  //   Employee summary row: col[emp]='Aaden W', col[loc]='29760', col[date]=null
  //   Detail rows:          col[emp]=null,       col[loc]='29760', col[date]=2026-03-01
  // Strategy: carry-forward the employee name until the next employee row.
  // Also skip the 'Total' grand-total row (first data row after header).

  const rows=[]; let lastEmp=''; let lastLoc='';
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i]; if(!r) continue;

    const rawEmp = C.emp>=0 ? String(r[C.emp]||'').trim() : '';
    const rawLoc = C.loc>=0 ? String(r[C.loc]||'').trim() : '';
    const rawDate = C.date>=0 ? r[C.date] : null;

    // Skip grand total row (first row, emp='Total', no date)
    if(rawEmp.toLowerCase()==='total') continue;

    // Employee summary row: has name but no date
    if(rawEmp && !/^\d+$/.test(rawEmp) && !rawDate) {
      lastEmp = rawEmp;
      // loc may or may not be on this row — update if present
      if(rawLoc && /^\d+$/.test(rawLoc)) lastLoc = rawLoc;
      continue; // summary row itself has no per-day data
    }

    // Detail row: no employee name (carry forward), must have date and numeric loc
    const loc = (rawLoc && /^\d+$/.test(rawLoc)) ? rawLoc : lastLoc;
    if(!loc) continue;
    const dt = parseXLDate(rawDate); if(!dt) continue;
    const emp = lastEmp || rawEmp; if(!emp) continue;

    rows.push({emp, loc, date:dt,
      drawerSales:parseFloat(r[C.drawerSales])||0,
      avgCheck:parseFloat(r[C.avgCheck])||0,
      drawerOpens:parseFloat(r[C.drawerOpens])||0,
      drawerGC:parseFloat(r[C.drawerGC])||0,
      empMealDisc:parseFloat(r[C.empMealDisc])||0,
      empMealCh:parseFloat(r[C.empMealCh])||0,
      manualRefAmt:parseFloat(r[C.manualRef])||0,
      refundCnt:parseFloat(r[C.refundCnt])||0,
      refundCash:parseFloat(r[C.refundCash])||0,
      refundCashless:parseFloat(r[C.refundCashless])||0,
      mgrMealAmt:parseFloat(r[C.mgrMeal])||0,
      mgrMealCnt:parseFloat(r[C.mgrMealCnt])||0,
      cashOSDollar:parseFloat(r[C.cashOS])||0,
      cashOSPct:parsePct(r[C.cashOSPct]),
      posOverAmt:parseFloat(r[C.posOverAmt])||0,
      posOverCnt:parseFloat(r[C.posOverCnt])||0,
      promoAmt:parseFloat(r[C.promoAmt])||0,
      promoCnt:parseFloat(r[C.promoCnt])||0,
      promoPct:parsePct(r[C.promoPct]),
      tRedBCnt:parseFloat(r[C.tRedBCnt])||0,tRedBPct:parsePct(r[C.tRedBPct]),
      tRedBAvg:parseFloat(r[C.tRedBAvg])||0,tRedBDollar:parseFloat(r[C.tRedBDollar])||0,
      tRedACnt:parseFloat(r[C.tRedACnt])||0,tRedAPct:parsePct(r[C.tRedAPct]),
      tRedAAvg:parseFloat(r[C.tRedAAvg])||0,tRedADollar:parseFloat(r[C.tRedADollar])||0});
  }

  console.log('[McForecast] Register Audit parsed: '+rows.length+' rows, '+
    [...new Set(rows.map(r=>r.emp))].length+' employees, '+
    [...new Set(rows.map(r=>r.loc))].length+' stores');
  return rows;
}

// ── SHIFT MANAGER SUMMARY PARSER ───────────
function parseShiftMgr(wb, sheet) {
  sheet = sheet || wb.SheetNames.find(s=>s.toLowerCase().startsWith('shift manager'))||wb.SheetNames[0];
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw),h=raw[hi]||[];
  const C={loc:fc(h,'Loc','Store'),date:fc(h,'Business Date','Date'),
    slice:fc(h,'Time Slice','Daypart','Period'),
    mgr:findCol(h,'Manager Name'),shifts:findCol(h,'# of Shifts'),
    sales:fc(h,'All Net Sales'),oepe:fc(h,'OEPE W/O Parked','OEPE'),
    r2p:fcx(h,'R2P'),avgCheck:findCol(h,'Average Check'),
    kvst:fc(h,'KVS Time Per GC'),kvsu:fcx(h,'KVS Healthy Usage'),
    labor:fc(h,'Punch Labor %','Punched Labor %','Punch Labor'),
    avn:findCol(h,'Act vs Need'),dtSales:findCol(h,'DT Sales')};
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const loc=String(r[C.loc]||'').trim();if(!loc||!/^\d+$/.test(loc))continue;
    const dt=parseXLDate(r[C.date]);if(!dt)continue;
    const slice=String(r[C.slice]||'').trim();
    const mgr=String(r[C.mgr]||'').trim();
    rows.push({loc,date:dt,slice,mgr,
      shifts:parseFloat(r[C.shifts])||1,
      sales:parseFloat(r[C.sales])||0,
      oepe:parseFloat(r[C.oepe])||0,r2p:parseFloat(r[C.r2p])||0,
      avgCheck:parseFloat(r[C.avgCheck])||0,
      kvst:parseFloat(r[C.kvst])||0,kvsu:parsePct(r[C.kvsu]),
      laborPct:parsePct(r[C.labor]),actVsNeed:parseFloat(r[C.avn])||0,
      dtSales:parseFloat(r[C.dtSales])||0});
  }
  return rows;
}

// ── TRENDS REPORT PARSER ─────────────────────
// Weekly aggregated LY comparisons — fiscal weeks (Wed-Tue)
function parseTrends(wb, sheet) {
  sheet = sheet || wb.SheetNames[0];
  const raw=parseRaw(wb,sheet),hi=autoHdrRow(raw),h=raw[hi]||[];
  const C={loc:fc(h,'Loc','Store'),date:fc(h,'Date','Business Date'),
    netSales:findCol(h,'All Net Sales'),netSalesPct:findCol(h,'All Net Sales +/-'),
    prodSales:findCol(h,'Product Sales'),prodSalesPct:findCol(h,'Product Sales +/-'),
    gc:findCol(h,'STW GC'),gcPct:findCol(h,'STW GC +/-'),
    avgCheck:findCol(h,'Average Check'),avgCheckPct:findCol(h,'Average Check +/-')};
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const loc=String(r[C.loc]||'').trim();if(!loc||!/^\d+$/.test(loc))continue;
    // Date is a range string like "3/26/2025 - 4/1/2025" — extract week start
    const dateStr=String(r[C.date]||'').trim();
    const dateMatch=dateStr.match(/(\d+\/\d+\/\d+)/);
    const weekStart=dateMatch?new Date(dateMatch[1]):null;
    if(!weekStart)continue;
    rows.push({loc,date:weekStart,dateLabel:dateStr,
      netSales:parseFloat(r[C.netSales])||0,
      netSalesPct:parsePct(r[C.netSalesPct]),
      prodSales:parseFloat(r[C.prodSales])||0,
      prodSalesPct:parsePct(r[C.prodSalesPct]),
      gc:parseFloat(r[C.gc])||0,gcPct:parsePct(r[C.gcPct]),
      avgCheck:parseFloat(r[C.avgCheck])||0,
      avgCheckPct:parsePct(r[C.avgCheckPct])});
  }
  return rows;
}

// ── RECORDS REPORT PARSER ────────────────────
// Store all-time bests per KPI — used for aspirational targeting & brief context
function parseRecords(wb, sheet) {
  sheet = sheet || wb.SheetNames[0];
  const raw=parseRaw(wb,sheet);
  if(!raw||!raw.length) return {};
  // Records file: Row 0 = group labels (DT Sales, DT Transactions...),
  //               Row 1 = col types (Loc, Value, Date, Value, Date...)
  // autoHdrRow finds 'Loc' at row 1 (hi=1); group labels are at row 0
  const hi = autoHdrRow(raw);
  const hGroup = (hi>0 ? raw[hi-1] : raw[0]) || [];
  const hCols  = raw[hi] || [];
  const locCol = findCol(hCols,'Loc');
  const colPairs = [];
  // Scan group-label row for named KPIs
  for(let i=0;i<hGroup.length;i++){
    const grp=String(hGroup[i]||'').trim();
    if(!grp||grp.toLowerCase()==='loc') continue;
    // Find corresponding Value/Date pair in hCols starting at column i
    for(let j=i;j<Math.min(i+4,hCols.length-1);j++){
      if(String(hCols[j]||'').toLowerCase()==='value'&&
         String(hCols[j+1]||'').toLowerCase()==='date'){
        colPairs.push({label:grp,valCol:j,dateCol:j+1});
        break;
      }
    }
  }
  // Fallback: if no group row, use old single-row approach
  if(!colPairs.length){
    for(let i=0;i<hCols.length-1;i++){
      const cur=String(hCols[i]||'').trim(),next=String(hCols[i+1]||'').trim();
      if(cur&&next.toLowerCase()==='date'&&cur.toLowerCase()!=='date'){
        colPairs.push({label:cur,valCol:i,dateCol:i+1});i++;
      }
    }
  }
  const records={};
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const loc=String(r[locCol]||'').trim();if(!loc||!/^\d+$/.test(loc))continue;
    const storeRecs={loc};
    for(const{label,valCol,dateCol}of colPairs){
      const val=parseFloat(r[valCol])||0;
      const dt=parseXLDate(r[dateCol]);
      const key=label.replace(/\s+/g,'_').replace(/[^a-zA-Z0-9_]/g,'').toLowerCase();
      if(val>0) storeRecs[key]={value:val,date:dt,label};
    }
    records[loc]=storeRecs;
  }
  return records;
}

// DAILY ACTIVITY REPORT (DAR) PARSER  (v179)
// Parses hourly store metrics (OEPE, GC, Sales, R2P) from DAR file
// Date extracted from filename hint set during file loading.
function parseDARData(wb, dateHint) {
  let dt = dateHint;
  if(!dt||isNaN(dt)) { const m=(wb.SheetNames[0]||'').match(/(\d{4}-\d{2}-\d{1,2})/); if(m)dt=new Date(m[1]+'T12:00:00'); }
  if(!dt||isNaN(dt)) return [];
  const rows=[];
  // Main sheet (service data per hour)
  const s0=wb.SheetNames[0],r0=parseRaw(wb,s0),h0=r0[0]||[];
  const C0={loc:fc(h0,'Loc','Store'),hour:fc(h0,'End Time','Hour'),
    oepe:fc(h0,'OEPE','OEPE W/O Parked'),oepePk:findCol(h0,'OEPE W/O Parked'),
    r2p:findCol(h0,'R2P'),ctp:findCol(h0,'Avg CTP')};
  // Sales sheet. `sales`/`check` prefer "Prod Net Sales"/"Prod Avg Check" over "All Net
  // Sales"/"All Net Avg Check" -- the same All-Net-vs-Product-Net mix-up measured ~1.4% wrong
  // in the FOB Contributors handler (qsrsoft-email-parse.mjs, 2026-12-01) applies here too: a
  // real "Daily Activity Report" export (2026-12-02) carries both columns, and "sales" in this
  // parser's own output/qsr_dar_manual.sales should mean Product Net Sales, matching every
  // other sales figure this app treats as the canonical basis. "All Net ..." is kept only as a
  // fallback for an older/narrower DAR export shape that might lack the Prod-prefixed columns.
  const s1=wb.SheetNames.find(s=>s.toLowerCase()==='sales')||wb.SheetNames[1];
  const r1=s1?parseRaw(wb,s1):[],h1=r1[0]||[];
  const C1={loc:fc(h1,'Loc','Store'),hour:fc(h1,'End Time','Hour'),
    sales:fc(h1,'Prod Net Sales','All Net Sales'),gc:findCol(h1,'STW GC'),check:fc(h1,'Prod Avg Check','All Net Avg Check')};
  // Reject district-total/subtotal rows (loc='0', loc='Total', etc.) — the same real-store
  // check used throughout this file (STORE_NAMES[loc], e.g. parseOrgStructure/parseRegisterAudit
  // above) via unpadLoc's own normalization (String(parseInt(x,10)||'')), not a fresh regex.
  // Found live 2026-12-15 (memory/finding-dar-rows-district-total-rows-2026-12-15.md):
  // dar_rows carries 29 days of loc='0' rows (value = the full district sum) and 14 days of
  // loc='Total' rows (partial-day snapshots) sitting alongside real per-store rows — any code
  // summing dar_rows by date without filtering these double-counts. This stops NEW bad rows
  // from being written on the next upload; the existing historical loc='0'/'Total' rows are
  // deliberately left alone pending an owner-approved cleanup migration (Tier C — this would be
  // a data-deleting change).
  const _realLoc = raw => { const l = String(parseInt(raw, 10) || ''); return STORE_NAMES[l] ? l : null; };
  const salMap={};
  for(let i=1;i<r1.length;i++){const r=r1[i];if(!r||r[C1.loc]==null)continue;
    const loc=_realLoc(r[C1.loc]); if(!loc)continue;
    const k=loc+'_'+(r[C1.hour]||'');
    salMap[k]={sales:r[C1.sales]||0,gc:r[C1.gc]||0,check:r[C1.check]||0};}
  for(let i=1;i<r0.length;i++){const r=r0[i];if(!r||r[C0.loc]==null)continue;
    const loc=_realLoc(r[C0.loc]); if(!loc)continue;
    const hour=r[C0.hour]||'',sal=salMap[loc+'_'+hour]||{};
    rows.push({loc,date:dt,hour,oepe:parseFloat(r[C0.oepe])||0,
      oepePk:parseFloat(r[C0.oepePk])||0,r2p:parseFloat(r[C0.r2p])||0,
      ctp:parseFloat(r[C0.ctp])||0,sales:sal.sales||0,gc:sal.gc||0,check:sal.check||0});}
  return rows;
}

// ── Uber Eats manual-upload reconciliation (2026-12-03) ─────────────────────────────────────
// No DoorDash/Uber Eats API or Claude connector exists yet (owner: no developer access yet,
// will explore it later) -- these parse the owner's own CSV exports from the Uber Eats
// merchant portal (Payout Summary, Order Detail), same "manual now, automate later" pattern
// every other external source in this app already follows. Real header rows captured
// directly from owner-supplied samples, not guessed -- see
// memory/plan-delivery-platform-reconciliation-2026-12-03.md.
//
// Both exports are plain CSV with the header on row 0 and no metadata preamble (unlike most
// QSRSoft/LifeLenz exports) -- autoHdrRow() can't be reused as-is since it specifically hunts
// for a 'Loc' column these files don't have. Both carry a UTF-8 BOM on the very first header
// cell ("Store Name") that findCol()/fc()'s normalizer doesn't strip, so store_name is read by
// fixed column index 0 (confirmed stable across both real sample files) rather than by name.
// SheetJS's CSV type-inference converts a date-shaped string like '6/1/26' into an Excel
// serial NUMBER during XLSX.read() itself (measured directly: '6/1/26' arrives at the parser
// as the number 46174, not the string) -- so both helpers delegate to parseXLDate() for that
// case (already handles the Excel-serial-to-noon-UTC conversion correctly) and only fall back
// to a hand-rolled regex for the (expected to be rarer, but possible) case where the cell
// survives as a literal string instead.
function _ueShortDate(v){ // 'M/D/YY' or 'M/D/YYYY', e.g. '6/1/26', '11/1/26'
  if(typeof v==='number'||v instanceof Date)return parseXLDate(v);
  const m=String(v||'').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if(!m)return null;
  let yy=+m[3]; if(yy<100)yy+=2000;
  return new Date(yy,+m[1]-1,+m[2],12,0,0);
}
function _ueDateTime(v){ // 'YYYY-MM-DD HH:MM:SS' (space, not 'T') or an Excel datetime serial
  // NOT parseXLDate() here -- that helper's numeric branch unconditionally adds +12h to shift
  // a DATE-ONLY midnight value to a tz-safe noon, which is wrong for a value that already
  // carries a real time-of-day fraction (measured directly: a real 'Order Completion time'
  // value like '2026-11-01 11:33:18' arrives as the serial 46327.481458333335, and reusing
  // parseXLDate's +12h would silently shift it to 23:33:18). Converts the serial directly,
  // with no artificial shift, since there's a real time to preserve, not a convention to
  // protect against timezone display of a bare date.
  if(v instanceof Date)return v;
  if(typeof v==='number')return new Date(Math.round((v-25569)*86400000));
  const s=String(v||'').trim();
  if(!s)return null;
  const m=s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if(m)return new Date(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6]);
  return _ueShortDate(s);
}
function detectUberEatsPayoutSummaryWorkbook(wb){
  const h=parseRaw(wb,wb.SheetNames[0])[0]||[];
  return fc(h,'Payout reference ID')>=0 && fc(h,'External Store ID')>=0 && fc(h,'Order ID')<0;
}
function detectUberEatsOrderDetailWorkbook(wb){
  const h=parseRaw(wb,wb.SheetNames[0])[0]||[];
  return fc(h,'Payout reference ID')>=0 && fc(h,'Order ID')>=0;
}
function parseUberEatsPayoutSummary(wb){
  const raw=parseRaw(wb,wb.SheetNames[0]),h=raw[0]||[];
  const C={
    extStoreId:fc(h,'External Store ID'), storeUuid:fc(h,'Store UUID'),
    orderCount:fc(h,'Order Count'), countMiscPayment:fc(h,'Count of Misc payment'), currency:fc(h,'Currency Code'),
    salesExclTax:fc(h,'Sales (excl. tax)'), taxOnSales:fc(h,'Tax on Sales'), salesInclTax:fc(h,'Sales (incl. tax)'),
    chargeback:fc(h,'Chargeback Amount'), taxOnChargeback:fc(h,'Tax on Chargeback Amount'), chargebackInclTax:fc(h,'Chargeback Amount (incl. tax)'),
    priceAdjExclTax:fc(h,'Price adjustments (excl. tax)'), taxOnPriceAdj:fc(h,'Tax on Price Adjustments'), priceAdjInclTax:fc(h,'Price Adjustments (incl. tax)'),
    offersOnItems:fc(h,'Offers on items (incl. tax)'), taxOnOffers:fc(h,'Tax On Offers on items'),
    deliveryOfferRedemptions:fc(h,'Delivery Offer Redemptions (incl. tax)'), taxOnDeliveryOfferRedemptions:fc(h,'Tax On Delivery Offer Redemptions'),
    offerRedemptionFee:fc(h,'Offer Redemption Fee'), marketingAdj:fc(h,'Marketing Adjustment'), bagFee:fc(h,'Bag Fee'),
    marketplaceFee:fc(h,'Marketplace Fee'), taxOnMarketplaceFee:fc(h,'Tax on Marketplace Fee'),
    deliveryNetworkFee:fc(h,'Delivery Network Fee'), taxOnDeliveryNetworkFee:fc(h,'Tax on Delivery Network Fee'),
    orderProcessingFee:fc(h,'Order Processing Fee'), totalSalesAfterAdj:fc(h,'Total Sales after Adjustments (incl tax)'),
    capitalPayments:fc(h,'Capital payments'), containerDepositFee:fc(h,'Container Deposit Fee'), otherPayments:fc(h,'Other payments'),
    facilitatorTaxAdj:fc(h,'Marketplace Facilitator Tax Adjustment'), facilitatorTax:fc(h,'Marketplace Facilitator Tax'),
    backupWithholdingTax:fc(h,'Backup Withholding Tax'), garnishment:fc(h,'Garnishment'),
    totalPayout:fc(h,'Total payout'), payoutDate:fc(h,'Payout Date'), payoutRefId:fc(h,'Payout reference ID'),
  };
  const rows=[];
  for(let i=1;i<raw.length;i++){const r=raw[i];if(!r||r[C.extStoreId]==null||r[C.payoutRefId]==null)continue;
    rows.push({
      loc:String(r[C.extStoreId]).trim(), storeName:String(r[0]||'').replace(/^﻿/,'').trim()||null,
      storeUuid:r[C.storeUuid]||null, orderCount:parseNum(r[C.orderCount]), countMiscPayment:parseNum(r[C.countMiscPayment]),
      currencyCode:r[C.currency]||null,
      salesExclTax:parseNum(r[C.salesExclTax]), taxOnSales:parseNum(r[C.taxOnSales]), salesInclTax:parseNum(r[C.salesInclTax]),
      chargebackAmount:parseNum(r[C.chargeback]), taxOnChargebackAmount:parseNum(r[C.taxOnChargeback]), chargebackAmountInclTax:parseNum(r[C.chargebackInclTax]),
      priceAdjustmentsExclTax:parseNum(r[C.priceAdjExclTax]), taxOnPriceAdjustments:parseNum(r[C.taxOnPriceAdj]), priceAdjustmentsInclTax:parseNum(r[C.priceAdjInclTax]),
      offersOnItemsInclTax:parseNum(r[C.offersOnItems]), taxOnOffersOnItems:parseNum(r[C.taxOnOffers]),
      deliveryOfferRedemptionsInclTax:parseNum(r[C.deliveryOfferRedemptions]), taxOnDeliveryOfferRedemptions:parseNum(r[C.taxOnDeliveryOfferRedemptions]),
      offerRedemptionFee:parseNum(r[C.offerRedemptionFee]), marketingAdjustment:parseNum(r[C.marketingAdj]), bagFee:parseNum(r[C.bagFee]),
      marketplaceFee:parseNum(r[C.marketplaceFee]), taxOnMarketplaceFee:parseNum(r[C.taxOnMarketplaceFee]),
      deliveryNetworkFee:parseNum(r[C.deliveryNetworkFee]), taxOnDeliveryNetworkFee:parseNum(r[C.taxOnDeliveryNetworkFee]),
      orderProcessingFee:parseNum(r[C.orderProcessingFee]), totalSalesAfterAdjustmentsInclTax:parseNum(r[C.totalSalesAfterAdj]),
      capitalPayments:parseNum(r[C.capitalPayments]), containerDepositFee:parseNum(r[C.containerDepositFee]), otherPayments:parseNum(r[C.otherPayments]),
      marketplaceFacilitatorTaxAdjustment:parseNum(r[C.facilitatorTaxAdj]), marketplaceFacilitatorTax:parseNum(r[C.facilitatorTax]),
      backupWithholdingTax:parseNum(r[C.backupWithholdingTax]), garnishment:parseNum(r[C.garnishment]),
      totalPayout:parseNum(r[C.totalPayout]), payoutDate:_ueShortDate(r[C.payoutDate]), payoutReferenceId:String(r[C.payoutRefId]).trim(),
    });
  }
  return rows;
}
function parseUberEatsOrderDetail(wb){
  const raw=parseRaw(wb,wb.SheetNames[0]),h=raw[0]||[];
  const C={
    extStoreId:fc(h,'External Store ID'), storeUuid:fc(h,'Store UUID'), orderId:fc(h,'Order ID'), workflowId:fc(h,'Workflow ID'),
    itemName:fc(h,'Item Name'), itemPricedBy:fc(h,'Item Priced By'), unitSoldBy:fc(h,'Unit Sold By'),
    estAvgWeight:fc(h,'Estimated Average Weight'), reqWeight:fc(h,'Requested Weight'), finalWeight:fc(h,'Final Weight'),
    reqCount:fc(h,'Requested Count'), finalCount:fc(h,'Final Count'), reqQty:fc(h,'Requested Quantity'), finalQty:fc(h,'Final Quantity'),
    unitPrice:fc(h,'Unit price'), externalId:fc(h,'External ID'), diningMode:fc(h,'Dining Mode'), paymentMode:fc(h,'Payment Mode'),
    orderChannel:fc(h,'Order Channel'), orderStatus:fc(h,'Order Status'), orderDate:fc(h,'Order Date'),
    orderAcceptTime:fc(h,'Order Accept Time'), orderCompletionTime:fc(h,'Order Completion time'),
    uberMembership:fc(h,'Customer Uber-Membership Status'), currency:fc(h,'Currency Code'),
    salesExclTax:fc(h,'Sales (excl. tax)'), taxOnSales:fc(h,'Tax on Sales'), salesInclTax:fc(h,'Sales (incl. tax)'),
    chargeback:fc(h,'Chargeback Amount'), taxOnChargeback:fc(h,'Tax on Chargeback Amount'), chargebackInclTax:fc(h,'Chargeback Amount (incl. tax)'),
    priceAdjExclTax:fc(h,'Price adjustments (excl. tax)'), taxOnPriceAdj:fc(h,'Tax on Price Adjustments'),
    offersOnItems:fc(h,'Offers on items (incl. tax)'), taxOnOffers:fc(h,'Tax On Offers on items'),
    deliveryOfferRedemptions:fc(h,'Delivery Offer Redemptions (incl. tax)'), taxOnDeliveryOfferRedemptions:fc(h,'Tax On Delivery Offer Redemptions'),
    offerRedemptionFee:fc(h,'Offer Redemption Fee'), bagFee:fc(h,'Bag Fee'), marketingAdj:fc(h,'Marketing Adjustment'),
    totalSalesAfterAdj:fc(h,'Total Sales after Adjustments (incl tax)'),
    marketplaceFee:fc(h,'Marketplace Fee'), marketplaceFeePct:fc(h,'Marketplace fee %'), taxOnMarketplaceFee:fc(h,'Tax on Marketplace Fee'),
    deliveryNetworkFee:fc(h,'Delivery Network Fee'), taxOnDeliveryNetworkFee:fc(h,'Tax on Delivery Network Fee'),
    orderProcessingFee:fc(h,'Order Processing Fee'), deliveryFee:fc(h,'Delivery Fee'), taxOnDeliveryFee:fc(h,'Tax On Delivery Fee'),
    tips:fc(h,'Tips'), capitalPayments:fc(h,'Capital payments'), containerDepositFee:fc(h,'Container Deposit Fee'),
    otherPaymentsDesc:fc(h,'Other payments description'), otherPayments:fc(h,'Other payments'),
    facilitatorTaxAdj:fc(h,'Marketplace Facilitator Tax Adjustment'), facilitatorTax:fc(h,'Marketplace Facilitator Tax'),
    backupWithholdingTax:fc(h,'Backup Withholding Tax'), garnishment:fc(h,'Garnishment'),
    totalPayout:fc(h,'Total payout'), payoutDate:fc(h,'Payout Date'), markupAmount:fc(h,'Markup Amount'), markupTax:fc(h,'Markup Tax'),
    retailerLoyaltyId:fc(h,'Retailer Loyalty ID'), payoutRefId:fc(h,'Payout reference ID'),
  };
  const rows=[];
  for(let i=1;i<raw.length;i++){const r=raw[i];if(!r||r[C.extStoreId]==null||r[C.orderId]==null)continue;
    rows.push({
      loc:String(r[C.extStoreId]).trim(), storeName:String(r[0]||'').replace(/^﻿/,'').trim()||null,
      storeUuid:r[C.storeUuid]||null, orderId:String(r[C.orderId]).trim(), workflowId:r[C.workflowId]||null,
      itemName:r[C.itemName]||null, itemPricedBy:r[C.itemPricedBy]||null, unitSoldBy:r[C.unitSoldBy]||null,
      estimatedAverageWeight:C.estAvgWeight>=0?parseNum(r[C.estAvgWeight]):null,
      requestedWeight:C.reqWeight>=0?parseNum(r[C.reqWeight]):null, finalWeight:C.finalWeight>=0?parseNum(r[C.finalWeight]):null,
      requestedCount:C.reqCount>=0?parseNum(r[C.reqCount]):null, finalCount:C.finalCount>=0?parseNum(r[C.finalCount]):null,
      requestedQuantity:C.reqQty>=0?parseNum(r[C.reqQty]):null, finalQuantity:C.finalQty>=0?parseNum(r[C.finalQty]):null,
      unitPrice:C.unitPrice>=0?parseNum(r[C.unitPrice]):null, externalId:r[C.externalId]||null,
      diningMode:r[C.diningMode]||null, paymentMode:r[C.paymentMode]||null, orderChannel:r[C.orderChannel]||null, orderStatus:r[C.orderStatus]||null,
      orderDate:_ueShortDate(r[C.orderDate]), orderAcceptTime:r[C.orderAcceptTime]||null, orderCompletionTime:_ueDateTime(r[C.orderCompletionTime]),
      customerUberMembershipStatus:r[C.uberMembership]||null, currencyCode:r[C.currency]||null,
      salesExclTax:parseNum(r[C.salesExclTax]), taxOnSales:parseNum(r[C.taxOnSales]), salesInclTax:parseNum(r[C.salesInclTax]),
      chargebackAmount:parseNum(r[C.chargeback]), taxOnChargebackAmount:parseNum(r[C.taxOnChargeback]), chargebackAmountInclTax:parseNum(r[C.chargebackInclTax]),
      priceAdjustmentsExclTax:parseNum(r[C.priceAdjExclTax]), taxOnPriceAdjustments:parseNum(r[C.taxOnPriceAdj]),
      offersOnItemsInclTax:parseNum(r[C.offersOnItems]), taxOnOffersOnItems:parseNum(r[C.taxOnOffers]),
      deliveryOfferRedemptionsInclTax:parseNum(r[C.deliveryOfferRedemptions]), taxOnDeliveryOfferRedemptions:parseNum(r[C.taxOnDeliveryOfferRedemptions]),
      offerRedemptionFee:parseNum(r[C.offerRedemptionFee]), bagFee:parseNum(r[C.bagFee]), marketingAdjustment:parseNum(r[C.marketingAdj]),
      totalSalesAfterAdjustmentsInclTax:parseNum(r[C.totalSalesAfterAdj]),
      marketplaceFee:parseNum(r[C.marketplaceFee]), marketplaceFeePct:C.marketplaceFeePct>=0?parseNum(r[C.marketplaceFeePct]):null, taxOnMarketplaceFee:parseNum(r[C.taxOnMarketplaceFee]),
      deliveryNetworkFee:parseNum(r[C.deliveryNetworkFee]), taxOnDeliveryNetworkFee:parseNum(r[C.taxOnDeliveryNetworkFee]),
      orderProcessingFee:parseNum(r[C.orderProcessingFee]), deliveryFee:parseNum(r[C.deliveryFee]), taxOnDeliveryFee:parseNum(r[C.taxOnDeliveryFee]),
      tips:parseNum(r[C.tips]), capitalPayments:parseNum(r[C.capitalPayments]), containerDepositFee:parseNum(r[C.containerDepositFee]),
      otherPaymentsDescription:r[C.otherPaymentsDesc]||null, otherPayments:parseNum(r[C.otherPayments]),
      marketplaceFacilitatorTaxAdjustment:parseNum(r[C.facilitatorTaxAdj]), marketplaceFacilitatorTax:parseNum(r[C.facilitatorTax]),
      backupWithholdingTax:parseNum(r[C.backupWithholdingTax]), garnishment:parseNum(r[C.garnishment]),
      totalPayout:parseNum(r[C.totalPayout]), payoutDate:_ueShortDate(r[C.payoutDate]),
      markupAmount:C.markupAmount>=0?parseNum(r[C.markupAmount]):null, markupTax:C.markupTax>=0?parseNum(r[C.markupTax]):null,
      retailerLoyaltyId:r[C.retailerLoyaltyId]||null, payoutReferenceId:r[C.payoutRefId]||null,
    });
  }
  return rows;
}

// ── DoorDash manual-upload reconciliation (2026-12-04) ──────────────────────────────────────
// DoorDash sibling to the Uber Eats block above -- see supabase/schema-doordash-manual.sql's
// own header comment for the full measurement that shaped this. Real export: 4 CSVs, one
// "FINANCIAL_" filename prefix each, informative (unlike Uber Eats' generic "united_states.csv"
// -- filename IS a reliable detection signal here, content-sniff is only the fallback).
//
// Measured, not guessed: FINANCIAL_SIMPLIFIED_TRANSACTIONS' 32,120 distinct "DoorDash
// transaction ID" values are IDENTICAL to FINANCIAL_DETAILED_TRANSACTIONS' (zero on either side
// the other lacks), and Detailed carries every column Simplified has plus the ones the tax
// check actually needs (`Subtotal for tax`, `Subtotal tax remitted by DoorDash to tax
// authorities`). FINANCIAL_ERROR_CHARGES_AND_ADJUSTMENTS is likewise a byte-identical subset of
// Detailed (all 1,154 real rows matched a Detailed row on the same DoorDash transaction ID with
// the same Description text, zero mismatches). So only Detailed Transactions and Payout Summary
// get real parsers/tables below; Simplified/Error Charges are detected (so they don't fall
// through to "Unknown" and prompt a manual type pick) but parse to a no-op -- same "non-event"
// precedent as the Uber Eats Phase 5 duplicate-export finding.
//
// DoorDash's own CSV export writes the literal text "NULL" into empty cells (confirmed across
// all 4 real files) -- unlike most QSRSoft/Uber exports, which just leave the cell blank. _ddV
// normalizes that (and a truly blank cell) to a real null before any date/text field is used;
// parseNum already treats an unparseable string as 0, which _ddV being applied first makes
// explicit rather than incidental.
function _ddV(v){ const s=v==null?'':String(v).trim(); return (s===''||s.toUpperCase()==='NULL')?null:s; }
// 'YYYY-MM-DD HH:MM:SS[.ffffff]' (space, not 'T') or an Excel datetime serial -- same real
// gotcha _ueDateTime (above) was built for: parseXLDate()'s numeric branch unconditionally adds
// +12h to shift a DATE-ONLY midnight value to a tz-safe noon, which would silently shift a real
// time-of-day value. Local-component construction (no implicit shift), same convention.
function _ddDateTime(v){
  const s=_ddV(v); if(s==null)return null;
  if(typeof v==='number')return new Date(Math.round((v-25569)*86400000));
  const m=s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if(m)return new Date(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6]);
  return _ddShortDate(s);
}
function _ddShortDate(v){ // plain 'YYYY-MM-DD' (date-only columns: Timestamp UTC/local date, Payout date)
  const s=_ddV(v); if(s==null)return null;
  if(typeof v==='number')return parseXLDate(v);
  const m=s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(m)return new Date(+m[1],+m[2]-1,+m[3],12,0,0);
  return parseXLDate(s);
}
function detectDoorDashDetailedTransactionsWorkbook(wb,filename){
  const fn=(filename||'').toLowerCase();
  if(fn.includes('financial_detailed_transactions'))return true;
  const h=parseRaw(wb,wb.SheetNames[0])[0]||[];
  return fc(h,'Subtotal tax remitted by DoorDash to tax authorities')>=0 && fc(h,'DoorDash transaction ID')>=0 && fc(h,'Delivery UUID')>=0;
}
function detectDoorDashPayoutSummaryWorkbook(wb,filename){
  const fn=(filename||'').toLowerCase();
  if(fn.includes('financial_payout_summary'))return true;
  const h=parseRaw(wb,wb.SheetNames[0])[0]||[];
  return fc(h,'Subtotal tax remitted by DoorDash to tax authorities')>=0 && fc(h,'Payout status')>=0 && fc(h,'DoorDash transaction ID')<0;
}
// Detect-only, no table/parser -- see this block's own header comment for why (byte-identical
// subset of Detailed Transactions, measured 2026-12-04). Routed to a no-op in App.js so an
// upload of either is recognized and reported, never falls through to "Unknown".
function detectDoorDashSimplifiedTransactionsWorkbook(wb,filename){
  const fn=(filename||'').toLowerCase();
  if(fn.includes('financial_simplified_transactions'))return true;
  const h=parseRaw(wb,wb.SheetNames[0])[0]||[];
  return fc(h,'DoorDash transaction ID')>=0 && fc(h,'Tax (subtotal)')>=0 && fc(h,'Delivery UUID')<0 && fc(h,'Payout status')<0;
}
function detectDoorDashErrorChargesWorkbook(wb,filename){
  const fn=(filename||'').toLowerCase();
  if(fn.includes('financial_error_charges'))return true;
  const h=parseRaw(wb,wb.SheetNames[0])[0]||[];
  return fc(h,'DoorDash transaction ID')>=0 && fc(h,'Error charges')>=0 && fc(h,'Adjustments')>=0 && fc(h,'Subtotal')<0;
}
// FINANCIAL_DETAILED_TRANSACTIONS -- the one real per-transaction source (see header comment).
// "DoorDash transaction ID" is the true primary key: measured 2026-12-04, every distinct id in
// a real 32,120-data-row November export appeared exactly once (zero duplicates), across every
// Transaction type ('Order'/'Error Charge'/'Adjustment') -- so this uses that id directly as
// the row key, unlike Uber Eats' order_detail (which needed a generated identity PK because
// Order ID itself repeats across item lines there).
// Field names below deliberately mirror src/engine/delivery-reconciliation.js's existing
// payoutPeriodDateRange()'s expected shape (`loc`/`orderDate`/`payoutReferenceId`) so that one
// generic function can derive a DoorDash payout period's real date range exactly the same way
// it already does for Uber Eats -- see that file's own header comment on why this is a
// legitimate shared concept (both platforms' Payout Summary/Transaction-detail reports share
// an id for this exact reconciliation purpose), not Uber's schema forced onto DoorDash's.
function parseDoorDashDetailedTransactions(wb){
  const raw=parseRaw(wb,wb.SheetNames[0]),h=raw[0]||[];
  const C={
    tsUtcTime:fc(h,'Timestamp UTC time'), tsUtcDate:fc(h,'Timestamp UTC date'),
    tsLocalTime:fc(h,'Timestamp local time'), tsLocalDate:fc(h,'Timestamp local date'),
    orderReceived:fc(h,'Order received local time'), orderPickup:fc(h,'Order pickup local time'),
    payoutTime:fc(h,'Payout time'), payoutDate:fc(h,'Payout date'),
    businessId:fc(h,'Business ID'), businessName:fc(h,'Business name'),
    storeId:fc(h,'Store ID'), storeName:fc(h,'Store name'), merchantStoreId:fc(h,'Merchant store ID'),
    txnType:fc(h,'Transaction type'), deliveryUuid:fc(h,'Delivery UUID'),
    ddTxnId:fc(h,'DoorDash transaction ID'), ddOrderId:fc(h,'DoorDash order ID'),
    merchantDeliveryId:fc(h,'Merchant delivery ID'), posOrderId:fc(h,'POS order ID'),
    channel:fc(h,'Channel'), description:fc(h,'Description'), finalStatus:fc(h,'Final order status'), currency:fc(h,'Currency'),
    subtotal:fc(h,'Subtotal'), taxPassedToMerchant:fc(h,'Subtotal tax passed to merchant'),
    commission:fc(h,'Commission'), processingFee:fc(h,'Payment processing fee'),
    marketingFees:fc(h,'Marketing fees | (including any applicable taxes)','Marketing fees'),
    discYou:fc(h,'Customer discounts from marketing | (funded by you)'),
    discDd:fc(h,'Customer discounts from marketing | (funded by DoorDash)'),
    discThird:fc(h,'Customer discounts from marketing | (funded by a third-party)'),
    ddCredit:fc(h,'DoorDash marketing credit'), thirdPartyContribution:fc(h,'Third-party contribution'),
    errorCharges:fc(h,'Error charges'), adjustments:fc(h,'Adjustments'), netTotal:fc(h,'Net total'),
    preAdjSubtotal:fc(h,'Pre-adjusted subtotal'), preAdjTaxSubtotal:fc(h,'Pre-adjusted tax subtotal'),
    subtotalForTax:fc(h,'Subtotal for tax'), taxRemitted:fc(h,'Subtotal tax remitted by DoorDash to tax authorities'),
    taxSourcingMethod:fc(h,'Tax sourcing method'), deliveryState:fc(h,'Delivery state code'),
    deliveryCity:fc(h,'Delivery city'), deliveryZip:fc(h,'Delivery zip'), payoutId:fc(h,'Payout ID'),
  };
  const rows=[];
  for(let i=1;i<raw.length;i++){const r=raw[i];if(!r||r[C.ddTxnId]==null||r[C.merchantStoreId]==null)continue;
    rows.push({
      doordashTransactionId:String(r[C.ddTxnId]).trim(),
      loc:String(r[C.merchantStoreId]).trim(), storeId:_ddV(r[C.storeId]), storeName:_ddV(r[C.storeName]),
      businessId:_ddV(r[C.businessId]), businessName:_ddV(r[C.businessName]),
      timestampUtcTime:_ddDateTime(r[C.tsUtcTime]), timestampUtcDate:_ddShortDate(r[C.tsUtcDate]),
      timestampLocalTime:_ddDateTime(r[C.tsLocalTime]), timestampLocalDate:_ddShortDate(r[C.tsLocalDate]),
      orderDate:_ddShortDate(r[C.tsLocalDate]), // alias -- see this function's own header comment
      orderReceivedLocalTime:_ddDateTime(r[C.orderReceived]), orderPickupLocalTime:_ddDateTime(r[C.orderPickup]),
      payoutTime:_ddDateTime(r[C.payoutTime]), payoutDate:_ddShortDate(r[C.payoutDate]),
      transactionType:_ddV(r[C.txnType]), deliveryUuid:_ddV(r[C.deliveryUuid]),
      doordashOrderId:_ddV(r[C.ddOrderId]), merchantDeliveryId:_ddV(r[C.merchantDeliveryId]), posOrderId:_ddV(r[C.posOrderId]),
      channel:_ddV(r[C.channel]), description:_ddV(r[C.description]), finalOrderStatus:_ddV(r[C.finalStatus]), currency:_ddV(r[C.currency]),
      subtotal:parseNum(r[C.subtotal]), subtotalTaxPassedToMerchant:parseNum(r[C.taxPassedToMerchant]),
      commission:parseNum(r[C.commission]), paymentProcessingFee:parseNum(r[C.processingFee]), marketingFees:parseNum(r[C.marketingFees]),
      customerDiscountsFundedByYou:parseNum(r[C.discYou]), customerDiscountsFundedByDoorDash:parseNum(r[C.discDd]),
      customerDiscountsFundedByThirdParty:parseNum(r[C.discThird]),
      doordashMarketingCredit:parseNum(r[C.ddCredit]), thirdPartyContribution:parseNum(r[C.thirdPartyContribution]),
      errorCharges:parseNum(r[C.errorCharges]), adjustments:parseNum(r[C.adjustments]), netTotal:parseNum(r[C.netTotal]),
      preAdjustedSubtotal:parseNum(r[C.preAdjSubtotal]), preAdjustedTaxSubtotal:parseNum(r[C.preAdjTaxSubtotal]),
      subtotalForTax:parseNum(r[C.subtotalForTax]), subtotalTaxRemittedByDoordash:parseNum(r[C.taxRemitted]),
      taxSourcingMethod:_ddV(r[C.taxSourcingMethod]), deliveryStateCode:_ddV(r[C.deliveryState]),
      deliveryCity:_ddV(r[C.deliveryCity]), deliveryZip:_ddV(r[C.deliveryZip]),
      payoutId:_ddV(r[C.payoutId]), payoutReferenceId:_ddV(r[C.payoutId]), // alias -- see this function's own header comment
    });
  }
  return rows;
}
// FINANCIAL_PAYOUT_SUMMARY -- per (store, payout date, channel). Measured 2026-12-04: a (Store
// ID, Payout ID) group legitimately holds up to 3 rows (one per Channel -- 'Marketplace',
// 'Storefront', the DoorDash-written literal "NULL" for misc/rebate-only rows), never more.
// `salesExclTax`/`totalPayout` aliases mirror Subtotal/Net total -- again purely so
// payoutPeriodDateRangesForStore/buildPeriodRows (src/engine/delivery-reconciliation.js) can be
// reused unchanged for DoorDash's period-matching, same rationale as parseDoorDashDetailedTransactions.
function parseDoorDashPayoutSummary(wb){
  const raw=parseRaw(wb,wb.SheetNames[0]),h=raw[0]||[];
  const C={
    businessId:fc(h,'Business ID'), businessName:fc(h,'Business name'),
    storeId:fc(h,'Store ID'), storeName:fc(h,'Store name'), merchantStoreId:fc(h,'Merchant store ID'),
    payoutDate:fc(h,'Payout date'), currency:fc(h,'Currency'), channel:fc(h,'Channel'),
    subtotal:fc(h,'Subtotal'), taxPassedToMerchant:fc(h,'Subtotal tax passed to merchant'),
    commission:fc(h,'Commission'), processingFee:fc(h,'Payment processing fee'),
    marketingFees:fc(h,'Marketing fees | (including any applicable taxes)','Marketing fees'),
    discYou:fc(h,'Customer discounts from marketing | (funded by you)'),
    discDd:fc(h,'Customer discounts from marketing | (funded by DoorDash)'),
    discThird:fc(h,'Customer discounts from marketing | (funded by a third-party)'),
    ddCredit:fc(h,'DoorDash marketing credit'), thirdPartyContribution:fc(h,'Third-party contribution'),
    errorCharges:fc(h,'Error charges'), adjustments:fc(h,'Adjustments'), netTotal:fc(h,'Net total'),
    subtotalForTax:fc(h,'Subtotal for tax'), taxRemitted:fc(h,'Subtotal tax remitted by DoorDash to tax authorities'),
    payoutId:fc(h,'Payout ID'), payoutStatus:fc(h,'Payout status'),
  };
  const rows=[];
  for(let i=1;i<raw.length;i++){const r=raw[i];if(!r||r[C.merchantStoreId]==null||r[C.payoutId]==null)continue;
    const payoutId=_ddV(r[C.payoutId]); if(payoutId==null)continue; // no Payout ID yet (current, not-yet-paid week) -- skip, can't key a payout_summary row on a null id
    rows.push({
      loc:String(r[C.merchantStoreId]).trim(), storeId:_ddV(r[C.storeId]), storeName:_ddV(r[C.storeName]),
      businessId:_ddV(r[C.businessId]), businessName:_ddV(r[C.businessName]),
      payoutDate:_ddShortDate(r[C.payoutDate]), currency:_ddV(r[C.currency]),
      channel:_ddV(r[C.channel]) ?? 'NULL', // literal sentinel, not a real null -- see schema-doordash-manual.sql's own comment (this column sits in the primary key)
      payoutId, payoutReferenceId:payoutId, // alias -- see this function's own header comment
      payoutStatus:_ddV(r[C.payoutStatus]),
      subtotal:parseNum(r[C.subtotal]), salesExclTax:parseNum(r[C.subtotal]), // alias -- see header comment
      subtotalTaxPassedToMerchant:parseNum(r[C.taxPassedToMerchant]),
      commission:parseNum(r[C.commission]), paymentProcessingFee:parseNum(r[C.processingFee]), marketingFees:parseNum(r[C.marketingFees]),
      customerDiscountsFundedByYou:parseNum(r[C.discYou]), customerDiscountsFundedByDoorDash:parseNum(r[C.discDd]),
      customerDiscountsFundedByThirdParty:parseNum(r[C.discThird]),
      doordashMarketingCredit:parseNum(r[C.ddCredit]), thirdPartyContribution:parseNum(r[C.thirdPartyContribution]),
      errorCharges:parseNum(r[C.errorCharges]), adjustments:parseNum(r[C.adjustments]),
      netTotal:parseNum(r[C.netTotal]), totalPayout:parseNum(r[C.netTotal]), // alias -- see header comment
      subtotalForTax:parseNum(r[C.subtotalForTax]), subtotalTaxRemittedByDoordash:parseNum(r[C.taxRemitted]),
    });
  }
  return rows;
}

// PRODUCT MIX PARSER  (v179, hierarchy-aware v5.025 — #302)
// Parses item-level unit sales; aggregates by Family Group.
//
// The export is HIERARCHICAL, not flat (measured on real Product_Mix_20260815.xlsx, #302):
// each Menu Item # with more than one price point gets a SUBTOTAL row (Units Sold already
// summed across its price tiers) immediately followed by one DETAIL row per price point;
// 452/452 measured groups satisfy parent==sum(children) exactly. Summing every row (the old
// behavior) double/triple-counts every unit — measured 306,015 naive vs 204,708 true, a
// 1.495x overstatement. 78 items have only one price point and so have no separate subtotal
// row at all — for those the lone row IS the true figure.
// Rule: per Menu Item #, keep only the FIRST row encountered in sheet order (the subtotal
// for multi-price items, the only row for single-price items); skip every row after it for
// that item. This also transparently handles sheets 2-4 (PMIX/Margin/QCR), which use the
// opposite convention — item # only on the parent row, blank on children — since those
// children are already filtered out by the pre-existing `r[C.item]==null` skip and each
// parent's item # appears exactly once, so the dedup is a no-op there.
// The sheet's grand-total row (empty Desc, a nonsense Price) is dropped explicitly by its
// empty Desc, not relied upon to fall out of the dedup.
// ── Filename-derived loc/date (2026-12-03) ──────────────────────────────────────────────────
// parsePMixData's own rows carry neither loc nor date (built for a client upload flow that
// supplies both from already-known upload context) — scripts/qsrsoft-email-parse.mjs's
// 'pmix-manual' HANDLERS entry already derives them from the filename this same way. Shared
// here (not duplicated) so the client-side save-on-upload path and the Node local-watcher path
// agree exactly on the convention, per this repo's own "check whether a helper exists before
// writing one" rule. lastDateFromFilename takes the LAST date in the name, not the first — a
// manual export's filename convention is "as of" the end date, same reasoning the Node script's
// original comment already established for its own now-removed local copy.
export function locFromFilename(s) { const m = String(s || '').match(/(\d{4,7})/); return m ? m[1] : null; }
export function lastDateFromFilename(s) {
  const ms = [...String(s || '').matchAll(/(\d{4}-\d{2}-\d{2})/g)];
  return ms.length ? ms[ms.length - 1][1] : null;
}

function parsePMixData(wb) {
  const sh=wb.SheetNames.find(s=>s.toLowerCase().includes('pmix')||s.toLowerCase().includes('product mix'))||wb.SheetNames[0];
  const raw=parseRaw(wb,sh),hi=autoHdrRow(raw,3),h=raw[hi]||[];
  const C={item:fc(h,'Menu Item #','Item #','Item'),units:fc(h,'Units Sold','Units'),
    disc:fc(h,'Disc Qty','Discount Qty'),discAmt:fc(h,'Offer Discount $'),
    desc:fc(h,'Desc','Description'),family:fc(h,'Family Group','Category')};
  if(C.item<0||C.units<0)
    return {rows:[],byFamily:{},error:'Product Mix export is missing "Menu Item #" or "Units Sold" — cannot parse.'};
  // Family Group / Disc Qty / Offer Discount $ are only present on an "all metrics" export.
  // A default export omits them — fail loudly instead of silently defaulting family to
  // 'Other' and discounts to 0, which makes a missing column indistinguishable from real
  // zero data (#302).
  const missing=[];
  if(C.family<0)missing.push('Family Group');
  if(C.disc<0)missing.push('Disc Qty');
  if(C.discAmt<0)missing.push('Offer Discount $');
  if(missing.length)
    return {rows:[],byFamily:{},error:`Product Mix export is missing column(s): ${missing.join(', ')}. Re-export from QSRSoft with "All Metrics" columns selected — a default export omits these and family/discount totals would be silently wrong.`};
  const rows=[],byFamily={},seen=new Set();
  for(let i=hi+1;i<raw.length;i++){const r=raw[i];if(!r||r[C.item]==null)continue;
    const desc=r[C.desc];
    if(desc==null||String(desc).trim()==='')continue; // grand-total row
    const item=r[C.item];
    if(seen.has(item))continue; // detail row already covered by this item's subtotal/single row
    seen.add(item);
    const fam=r[C.family]||'Other',units=parseFloat(r[C.units])||0;
    rows.push({item,units,disc:parseFloat(r[C.disc])||0,
      discAmt:parseFloat(r[C.discAmt])||0,desc:desc||'',family:fam});
    if(!byFamily[fam])byFamily[fam]={family:fam,units:0,disc:0,items:0};
    byFamily[fam].units+=units;byFamily[fam].disc+=parseFloat(r[C.disc])||0;byFamily[fam].items++;}
  return {rows,byFamily};
}


// ── PEAK ANALYTICS ───────────────────────────
// Compute 6-week peak averages and trend for each time slice

// ── TRENDS VALIDATION ────────────────────────
// Cross-check engine trend vs QSRSoft reported trend
function validateTrend(trendsRows, loc, engineT2W) {
  const recent=trendsRows.filter(r=>r.loc===loc).sort((a,b)=>b.date-a.date);
  if(!recent.length)return null;
  const lastWk=recent[0];
  const diff=Math.abs((engineT2W||0)-lastWk.netSalesPct);
  return{qsrTrend:lastWk.netSalesPct,engineTrend:engineT2W||0,
    variance:diff,aligned:diff<.02,
    label:diff<.01?'Confirmed':diff<.02?'Close match':'Diverging — review LY data'};
}

function autoDetectSheets(wb){
  const n=wb.SheetNames;
  return{
    // Match 'Sales 2022-...' or 'Labor Analysis' or first sheet
    labor:n.find(s=>s.toLowerCase().startsWith('sales '))||n.find(s=>s.toLowerCase().includes('labor'))||n[0],
    ops:n.find(s=>s.toLowerCase()==='service'||s.toLowerCase().startsWith('service '))||null,
    ctrl:n.find(s=>s.toLowerCase()==='controls'||s.toLowerCase().startsWith('controls '))||null,
    weather:n.find(s=>s.toLowerCase().includes('weather'))||null,
    targets:n.find(s=>s.toLowerCase().includes('target'))||null,
    fob:n.find(s=>s.toLowerCase()==='fob'||s.toLowerCase().startsWith('fob '))||null,
    sales:n.find(s=>s.toLowerCase()==='sales')||null
  };
}


// ── QSRSoft: Sales Ledger ────────────────────────────────────────────────────
// Daily per-store channel sales with LY comparisons.
// Column layout mirrors Labor Analysis (parseLaborData already reads these),
// so route to parseLaborData — labor fields (actHrs etc.) will be 0.
// The LY and YOY columns are parsed here and stored on salesLYPct / salesLY.
function parseSalesLedger(wb, filename){
  // Find sheet: "Sales Ledger" or "Sales" or first sheet
  const sn=wb.SheetNames.find(s=>s.toLowerCase().includes('sales ledger'))
          ||wb.SheetNames.find(s=>s.toLowerCase()==='sales'||s.toLowerCase().startsWith('sales '))
          ||wb.SheetNames[0];
  const raw=parseRaw(wb,sn),hi=autoHdrRow(raw),h=raw[hi]||[];
  // QSRSoft CSV has no Date column — extract from filename (e.g. sales_ledger_daily_2026-06-30.csv)
  const _dm=(filename||'').match(/(\d{4}-\d{2}-\d{2})/);
  const _dateHint=_dm?new Date(_dm[1]+'T12:00:00'):new Date();
  const C={
    loc:   fc(h,'Loc','Location'),
    date:  fc(h,'Date','Business Date'),
    allNetSales: fc(h,'All Net Sales'),
    allNetSalesLY: findCol(h,'All Net Sales LY'),
    salesVsLYPct: findCol(h,'All Net Sales +/- %','All Net Sales YOY %'),
    gc:    fc(h,'STW GC','GC'),
    avgCheck: fc(h,'Average Check','Avg Check'),
    dtSales:  findCol(h,'DT Sales'),
    dtGC:     findCol(h,'DT GC'),
    dtAvgChk: findCol(h,'DT Average Check'),
    dtPctTotal: findCol(h,'DT % of Total Sales'),
    bfSales: fc(h,'Breakfast Net Sales','Breakfast All Net Sales','BF Net Sales'),
    bfGC:    fc(h,'Breakfast GC','BF GC'),
    bfAvgChk:fc(h,'Breakfast Average Check','BF Average Check'),
    bfPctTotal:fc(h,'Breakfast % of Total Sales','BF % of Total Sales','Breakfast %'),
    delivSales: fc(h,'McDelivery Net Sales','McDelivery All Net Sales','Delivery Net Sales'),
    delivGC:    fc(h,'McDelivery GC','Delivery GC'),
    delivAvgChk:fc(h,'McDelivery Average Check','Delivery Average Check'),
    delivPctTotal:fc(h,'McDelivery % of Total Sales','Delivery % of Total Sales'),
    mopSales: fc(h,'MOP Sales','MOP Net Sales','Mobile Order and Pay Net Sales'),
    mopGC:    fc(h,'MOP GC','MOP GCs'),
    mopAvgChk:fc(h,'MOP Average Check'),
    mopPctTotal:fc(h,'MOP Sales %','MOP % of Total Sales','MOP %'),
    kioskSales: fc(h,'Kiosk All Net Sales','Kiosk Net Sales'),
    kioskGC:    fc(h,'Kiosk GC'),
    kioskAvgChk:fc(h,'Kiosk Average Check'),
    kioskPctTotal:fc(h,'Kiosk % of Total Sales','Kiosk %'),
    fcSales: findCol(h,'FC All Net Sales'),
    fcGC:    findCol(h,'FC GC'),
    fcPctTotal:findCol(h,'FC % of Total Sales'),
    inStoreSales: findCol(h,'In-Store All Net Sales'),
    inStoreGC:    findCol(h,'In-Store GC'),
    inStorePctTotal:findCol(h,'In-Store % of Total Sales'),
    eatInSales: findCol(h,'Eat in Sales'),
    eatInGC:    findCol(h,'Eat in GC'),
  };
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const loc=String(r[C.loc]||'').trim();if(!loc||!/^\d+$/.test(loc))continue;
    const dt=C.date>=0?parseXLDate(r[C.date]):_dateHint;if(!dt)continue;
    rows.push({loc,date:dt,
      sales:parseNum(r[C.allNetSales]),
      allNetSales:parseNum(r[C.allNetSales]),
      allNetSalesLY:C.allNetSalesLY>=0?parseNum(r[C.allNetSalesLY]):0,
      salesVsLYPct:C.salesVsLYPct>=0?parsePct(r[C.salesVsLYPct]):null,
      gc:parseNum(r[C.gc]),
      avgCheck:parseNum(r[C.avgCheck]),
      dtSales:parseNum(r[C.dtSales]),dtGC:parseNum(r[C.dtGC]),
      dtAvgChk:parseNum(r[C.dtAvgChk]),dtPctTotal:parsePct(r[C.dtPctTotal]),
      bfSales:parseNum(r[C.bfSales]),bfGC:parseNum(r[C.bfGC]),
      bfAvgChk:parseNum(r[C.bfAvgChk]),bfPctTotal:parsePct(r[C.bfPctTotal]),
      delivSales:parseNum(r[C.delivSales]),delivGC:parseNum(r[C.delivGC]),
      delivAvgChk:parseNum(r[C.delivAvgChk]),delivPctTotal:parsePct(r[C.delivPctTotal]),
      mopSales:parseNum(r[C.mopSales]),mopGC:parseNum(r[C.mopGC]),
      mopAvgChk:parseNum(r[C.mopAvgChk]),mopPctTotal:parsePct(r[C.mopPctTotal]),
      kioskSales:parseNum(r[C.kioskSales]),kioskGC:parseNum(r[C.kioskGC]),
      kioskAvgChk:parseNum(r[C.kioskAvgChk]),kioskPctTotal:parsePct(r[C.kioskPctTotal]),
      fcSales:parseNum(r[C.fcSales]),fcGC:parseNum(r[C.fcGC]),
      fcPctTotal:parsePct(r[C.fcPctTotal]),
      inStoreSales:parseNum(r[C.inStoreSales]),inStoreGC:parseNum(r[C.inStoreGC]),
      inStorePctTotal:parsePct(r[C.inStorePctTotal]),
      eatInSales:parseNum(r[C.eatInSales]),eatInGC:parseNum(r[C.eatInGC]),
      // #236: Sales Ledger has no labor data — these MUST be null, not 0. This row merges into
      // ds.laborRows (pipeline.js) so its `sales` figure can supplement Labor Analysis history
      // when that report lags; a literal 0 here reads as "this store ran 0% labor today," which
      // metric-source.js's mode:'pos' resolver already treats as invalid (a %'s never legitimately
      // 0) and skips — but App.js's manual-upload save path pushed these rows straight to the
      // labor_rows table with saveLaborRows's `r.laborPct ?? null` mapping, and `0 ?? null` is 0,
      // not null. That upsert (onConflict: loc,report_date) then silently overwrote or filled in
      // real Labor Analysis percentages with a false zero — measured: 994 (store,day) rows with
      // labor_pct=0 AND sales>0 across all 27 stores, 2025-01-22 through 2026-07-23. null here
      // fixes future writes; _salesLedgerSupplement below lets App.js exclude these rows from ever
      // reaching labor_rows at all (see App.js's _freshLaborRows filter).
      laborPct:null,actHrs:null,otHrs:null,tpph:null,spph:null,
      _salesLedgerSupplement:true,
    });
  }
  return rows;
}


// ── QSRSoft: Daily Glimpse ───────────────────────────────────────────────────
// Single-day per-store snapshot: sales, controls, OEPE, digital, daypart counts.
// Has a 2-row header: row 0 = section groupings, row 1 = column names with 'Loc'.
// autoHdrRow finds row 1 automatically.
function parseDailyGlimpse(wb, dateHint){
  const sn=wb.SheetNames.find(s=>s.toLowerCase().includes('glimpse'))
          ||wb.SheetNames.find(s=>s.toLowerCase().includes('daily'))
          ||wb.SheetNames[0];
  const raw=parseRaw(wb,sn);
  // autoHdrRow scans first 5 rows for one containing 'loc' — finds row 1 (row 0 is section labels)
  const hi=autoHdrRow(raw,6),h=raw[hi]||[];
  const C={
    loc:    fc(h,'Loc','Location'),
    allNetSales: fc(h,'All Net Sales'),
    salesVsPrior: findCol(h,'Sales +/-'),
    salesVsPriorMtd: findCol(h,'Sales +/- MTD'),
    salesVsPriorPct: findCol(h,'All Net Sales +/- %','+/- %'),
    dtSales: fc(h,'DT Sales','DT Net Sales'),
    dtGC:    fc(h,'DT GC','DT Guest Count'),
    dtAvgCheck: fc(h,'DT Average Check','DT Avg Check'),
    stwGC:   fc(h,'STW GC','Total GC'),
    avgCheck:fc(h,'Average Check','Avg Check'),
    laborPct: findCol(h,'Punch Labor %','Punched Labor %'),
    laborPctMtd: findCol(h,'Punch Labor % MTD'),
    promoAmt: fc(h,'Promo Amt','Promo Amount'),
    promoPct: fc(h,'Promo Pct','Promo %','Promo Percent'),
    posOverCnt: fc(h,'POS Overrings Cnt','POS Overring Count','POS Overrings Count'),
    posOverAmt: fc(h,'POS Overrings Amt','POS Overring Amount','POS Overrings Amount'),
    // Real Daily Glimpse header (confirmed live 2026-08-27, dispatch #172, from an
    // actual ingested daily_glimpse_daily_*.csv) is "Over/Short $" / "Over/Short %"
    // — NOT any of the "Cash Over/Short..." variants below (those are the Cash
    // Sheet Extract report's own naming, a different QSRSoft report). The mismatch
    // meant this column NEVER matched: fc() fell through to -1 on every row, so
    // parseNum(undefined) silently produced 0 for every single row ever parsed
    // (measured: 0 of 1,431 live daily_glimpse_daily rows had a nonzero cash_os) —
    // the root cause of the near-total glimpseRows.cashOS vs qsr_cash_sheet
    // mismatch found in dispatch #165's audit. The real header is listed first;
    // the old candidates are kept as a harmless fallback in case QSRSoft ever
    // renames the column back. See memory/finding-cash-handling-discrepancy-2026-08-27.md.
    cashOS:    fc(h,'Over/Short $','Cash Over/Short $','Cash Over Short $','Cash O/S $'),
    cashOSPct: fc(h,'Over/Short %','Cash Over/Short %','Cash Over Short %','Cash O/S %'),
    tRedVoidCnt:    fc(h,'T Red After: Voided','T-Red After Voided','Voided Cnt','T Red Voided'),
    tRedDeletedCnt: fc(h,'T Red After: Deleted','T-Red After Deleted','Deleted Cnt','T Red Deleted'),
    oepe:     fc(h,'OEPE W/O Parked','OEPE Without Parked','OEPE W/o Parked'),
    oepeFull: fc(h,'OEPE W/ Parked','OEPE With Parked','OEPE w/ Parked'),
    // Employee / manager meals (Notes 60, owner-confirmed 2026-08-08: both are in the
    // Daily Glimpse, and MANAGER MEALS IS LABELLED "Manager Discount Amt" in the report —
    // an odd label, so several candidates are listed rather than assuming one.
    // fc() tries each name in turn and yields 0 when none match, so an unmatched header
    // degrades to "no data" rather than breaking the parse.
    empMealAmt: fc(h,'Emp Meal Amt','Emp Meal $','Employee Meal Amt','Emp Meal Disc $'),
    // The COUNTS beside the dollars. This codebase has hit the amount-without-count
    // asymmetry before (see the tRedACnt/tRedBCnt note in metric-source.js: the % had a
    // chain, the count beside it went stale, and the same tile showed a fresh figure next
    // to an old one). Header names verified against a real 2026-08-07 file.
    empMealCnt: fc(h,'Employee Discount Cnt','Emp Meal Cnt','Emp Discount Cnt'),
    mgrMealCnt: fc(h,'Manager Discount Cnt','Mgr Meal Cnt','Manager Meal Cnt'),
    mgrMealAmt: fc(h,'Manager Discount Amt','Mgr Discount Amt','Manager Meal Amt','Mgr Meal $'),
    parkedPct:fc(h,'Parked %','DT Parked %'),
    kvst:     fc(h,'KVS Time Per GC','KVS Time/GC','KVS Time'),
    kvsItems: fc(h,'KVS Items / GC','KVS Items/GC'),
    kvsHealthy:fc(h,'KVS Healthy Usage','KVS Healthy %'),
    brkCarCnt:fc(h,'Brk 7am-9am','Brk 7am','Breakfast 7am'),
    luCarCnt: fc(h,'Lu 11am-2pm','Lu 11am','Lunch 11am'),
    dnCarCnt: fc(h,'Dn 5pm-7pm','Dn 5pm','Dinner 5pm'),
    digitalPctSales:    fc(h,'Total Digital % of Sales'),
    digitalPctSalesMtd: findCol(h,'Total Digital % of Sales MTD'),
    appPctSales:        fc(h,'Digital App Percent of Sales','App % of Sales'),
  };
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const loc=String(r[C.loc]||'').trim();
    if(!loc||!/^\d+$/.test(loc))continue;
    rows.push({loc,date:dateHint||new Date(),
      allNetSales:parseNum(r[C.allNetSales]),
      salesVsPrior:parseNum(r[C.salesVsPrior]),
      salesVsPriorPct:parsePct(r[C.salesVsPriorPct]),
      dtSales:parseNum(r[C.dtSales]),
      dtGC:parseNum(r[C.dtGC]),
      dtAvgCheck:parseNum(r[C.dtAvgCheck]),
      gc:parseNum(r[C.stwGC]),
      avgCheck:parseNum(r[C.avgCheck]),
      empMealAmt:parseNum(r[C.empMealAmt]),
      mgrMealAmt:parseNum(r[C.mgrMealAmt]),
      empMealCnt:parseNum(r[C.empMealCnt]),
      mgrMealCnt:parseNum(r[C.mgrMealCnt]),
      laborPct:parsePct(r[C.laborPct]),
      promoAmt:parseNum(r[C.promoAmt]),
      promoPct:parsePct(r[C.promoPct]),
      posOverCnt:parseNum(r[C.posOverCnt]),
      posOverAmt:parseNum(r[C.posOverAmt]),
      cashOS:parseNum(r[C.cashOS]),
      cashOSPct:parsePct(r[C.cashOSPct]),
      tRedVoidCnt:parseNum(r[C.tRedVoidCnt]),
      tRedDeletedCnt:parseNum(r[C.tRedDeletedCnt]),
      oepe:parseNum(r[C.oepe]),
      oepeFull:parseNum(r[C.oepeFull]),
      // ✅ FIXED (mass-review notes 70, 2026-10-13) — parkedPct/kvst/kvsItems/kvsHealthy used
      // to call parsePct(r[C.x])/parseNum(r[C.x]) unconditionally, same as every other field
      // here. But unlike those fields, these four feed mode:'any' metric-source.js chains
      // (park, kvsHealthy) whose _ok() check accepts a literal 0 as a real value — so on a
      // Daily Glimpse file where this column's header never matches any fc() candidate
      // (C.x === -1, the exact dispatch #172 cashOS/cashOSPct failure mode), parsePct/parseNum's
      // own null→0 collapse silently produced a false 0 EVERY row, which the chain then can't
      // tell apart from a genuine 0% — permanently masking whatever opsServiceRows/opsRows/
      // qsrActSummaryRows might carry for this store/day. Live-measured 2026-10-13 (service-role
      // Supabase query): daily_glimpse_daily's parked_pct and kvs_healthy are BOTH 0 for every
      // one of 783 rows in the last 30 days (and all-time), while sibling oepe/cashOSPct (not
      // mode:'any', or already fixed by #172) show real nonzero spreads on the same rows — this
      // is the Scoreboard/Shift Analysis/Leaderboards/One-Pager "Park %"/"KVS Healthy %"
      // un-populated report. Guarding on the column actually being found (C.x>=0) preserves a
      // real 0 for the common case (column present, cell blank that day) while letting a
      // genuinely-absent column read as null instead of a poisoning 0 — kvst/kvsItems get the
      // same guard for consistency even though their metric chains use mode:'pos' (which
      // already discards a 0 on its own) since nothing downstream should ever trust a
      // column-not-found 0 as real data.
      parkedPct: C.parkedPct>=0 ? parsePct(r[C.parkedPct]) : null,
      kvst: C.kvst>=0 ? parseNum(r[C.kvst]) : null,
      kvsItems: C.kvsItems>=0 ? parseNum(r[C.kvsItems]) : null,
      kvsHealthy: C.kvsHealthy>=0 ? parsePct(r[C.kvsHealthy]) : null,
      brkCarCnt:parseNum(r[C.brkCarCnt]),
      luCarCnt:parseNum(r[C.luCarCnt]),
      dnCarCnt:parseNum(r[C.dnCarCnt]),
      digitalPctSales:parsePct(r[C.digitalPctSales]),
      appPctSales:parsePct(r[C.appPctSales]),
    });
  }
  return rows;
}


// ── QSRSoft: Cash Sheet ──────────────────────────────────────────────────────
// Daily per-store cash management + 3PO delivery platform breakdown.
// Subtotal rows ("Total 3708", "Grand Total") are filtered by loc pattern.
function parseCashSheet(wb, filename){
  const sn=wb.SheetNames.find(s=>s.toLowerCase().includes('cash'))
          ||wb.SheetNames[0];
  const raw=parseRaw(wb,sn),hi=autoHdrRow(raw),h=raw[hi]||[];
  // QSRSoft CSV has no Date column — extract from filename (e.g. cash_sheet_daily_2026-06-30.csv)
  const _dm=(filename||'').match(/(\d{4}-\d{2}-\d{2})/);
  const _dateHint=_dm?new Date(_dm[1]+'T12:00:00'):new Date();
  const C={
    loc:   fc(h,'Loc','Location'),
    date:  fc(h,'Date','Business Date'),
    allNetSales: fc(h,'Net Sales','All Net Sales'),
    gc:    fc(h,'STW GC','GC','Guest Count'),
    avgCheck:fc(h,'Average Check','Avg Check'),
    // 3PO platforms — actual QSRSoft CSV column names
    doorDashSales: findCol(h,'DoorDash Delivery Amt','DoorDash Net Sales','DoorDash Sales'),
    doorDashGC:    findCol(h,'DoorDash Delivery Qty','DoorDash GC','DoorDash Guest'),
    uberEatsSales: findCol(h,'UberEats Delivery Amt','UberEats Delivery Amt Total','UberEats Net Sales','Uber Eats Net Sales','UberEats Sales'),
    uberEatsGC:    findCol(h,'UberEats Delivery Qty','UberEats Delivery Qty Total','UberEats GC','Uber Eats GC','UberEats Guest'),
    grubhubSales:  findCol(h,'GrubHub Delivery Amt','GrubHub Delivery Amt Total','Grubhub Net Sales','GrubHub Net Sales','Grubhub Sales'),
    grubhubGC:     findCol(h,'GrubHub Delivery Qty','GrubHub Delivery Qty Total','Grubhub GC','GrubHub GC','Grubhub Guest'),
    total3poSales: fc(h,'Delivery Total Amt','3PO Delivery Gross Amt','Delivery Amt Total','Total 3rd Party Net Sales','Total 3PO Net Sales'),
    total3poGC:    fc(h,'Delivery Total Qty','3PO Delivery Gross Qty','Total 3rd Party GC','Total 3PO GC'),
    // Digital channels
    mopEatIn:    fc(h,'MOP Eatin Amt','MOP Eat-in','MOP Eatin','MOP Eat in'),
    mopTakeout:  fc(h,'MOP Takeout Amt','MOP Takeout','MOP Take Out'),
    kioskEatIn:  fc(h,'Kiosk Eat-In Amt','Kiosk Eat-in','Kiosk Eatin','Kiosk Eat in'),
    kioskTakeout:fc(h,'Kiosk Takeout Amt','Kiosk Takeout','Kiosk Take Out'),
    // Cash O/S. The real "Cash Sheet Extract" CSV (confirmed live 2026-12-15, store
    // 5985/2026-12-13, memory/finding-cash-sheet-os-pct-never-derived-2026-12-15.md) carries
    // ONLY the dollar column ("Cash Over/Short") — there is no %-column anywhere in this
    // report's real header, so cashOSPct below is a best-effort fallback name that has never
    // once matched (fc() returns -1 on every row). parsePct(r[-1]) === parsePct(undefined),
    // which returns a literal 0, not null — so cash_os_pct landed as 0 on all 4,563 rows in
    // cash_sheet_daily ever written, even on days with a real four-figure cash short (store
    // 5985 on this exact date was -$4,030.37 on $21,085.35 net sales, a genuine ~19% short).
    // Derived below instead of left to the broken column match.
    cashOS:    fc(h,'Cash Over/Short','Cash Over Short $','Cash O/S $'),
    cashOSPct: fc(h,'Cash Over Short %','Cash Over/Short %','Cash O/S %'),
    // Refunds. Real Cash Sheet Extract headers (confirmed live 2026-08-27,
    // dispatch #172, from an actual ingested cash_sheet_extract_daily_*.csv) are
    // PLURAL "Refunds" + "Qty" — "Cash Refunds Qty"/"Cash Refunds Amt"/"Cashless
    // Refunds Qty"/"Cashless Refunds Amt" — not the singular "Refund"+"Count/Cnt"
    // forms below, which never matched (fc() fell through to -1 on every row, so
    // these were silently 0 for every row ever parsed: measured 0 of 135 sampled
    // cash_sheet_daily rows had a nonzero cash_ref_amt). Real names listed first;
    // old candidates kept as a harmless fallback. See
    // memory/finding-cash-handling-discrepancy-2026-08-27.md.
    cashRefCnt:     fc(h,'Cash Refunds Qty','Cash Refund Count','Cash Refund Cnt'),
    cashRefAmt:     fc(h,'Cash Refunds Amt','Cash Refund Amt','Cash Refund Amount'),
    cashlessRefCnt: fc(h,'Cashless Refunds Qty','Cashless Refund Count','Cashless Refund Cnt'),
    cashlessRefAmt: fc(h,'Cashless Refunds Amt','Cashless Refund Amt','Cashless Refund Amount'),
    // POS. Real header (confirmed live 2026-08-27, dispatch #172) is "POS Overring
    // Qty" — same Count/Cnt-vs-Qty naming gap as the refund fields above; posOverAmt
    // already matched its real header ("POS Overring Amt") so only the count was
    // silently 0. See memory/finding-cash-handling-discrepancy-2026-08-27.md.
    posOverCnt: fc(h,'POS Overring Qty','POS Overring Count','POS Overrings Cnt','POS Overring Cnt'),
    posOverAmt: fc(h,'POS Overring Amt','POS Overrings Amt','POS Overring Amount'),
    // T-Reds
    tRedVoidCnt:    fc(h,'T-Red After: Void Count','T Red After Void','T Red Voided Cnt'),
    tRedDeletedCnt: fc(h,'T-Red After: Deleted Count','T Red After Deleted','T Red Deleted Cnt'),
  };
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const loc=String(r[C.loc]||'').trim();
    // Filter subtotal rows: "Total 3708", "Grand Total", blank
    if(!loc||!/^\d+$/.test(loc))continue;
    const dt=C.date>=0?parseXLDate(r[C.date]):_dateHint;if(!dt)continue;
    const _allNetSales=parseNum(r[C.allNetSales]);
    const _cashOS=parseNum(r[C.cashOS]);
    // See the C.cashOSPct comment above — the Cash Sheet Extract report carries no real
    // %-column, so a found column (C.cashOSPct>=0, kept for forward compatibility in case
    // QSRSoft ever adds one) is read normally; otherwise derive it from the two real
    // columns this report DOES carry (cash dollars ÷ net sales) instead of defaulting to
    // parsePct(undefined)'s literal 0.
    const _cashOSPct=C.cashOSPct>=0 ? parsePct(r[C.cashOSPct]) : (_allNetSales ? _cashOS/_allNetSales : null);
    rows.push({loc,date:dt,
      allNetSales:_allNetSales,
      gc:parseNum(r[C.gc]),
      avgCheck:parseNum(r[C.avgCheck]),
      doorDashSales:parseNum(r[C.doorDashSales]),
      doorDashGC:parseNum(r[C.doorDashGC]),
      uberEatsSales:parseNum(r[C.uberEatsSales]),
      uberEatsGC:parseNum(r[C.uberEatsGC]),
      grubhubSales:parseNum(r[C.grubhubSales]),
      grubhubGC:parseNum(r[C.grubhubGC]),
      total3poSales:parseNum(r[C.total3poSales]),
      total3poGC:parseNum(r[C.total3poGC]),
      mopEatIn:parseNum(r[C.mopEatIn]),
      mopTakeout:parseNum(r[C.mopTakeout]),
      kioskEatIn:parseNum(r[C.kioskEatIn]),
      kioskTakeout:parseNum(r[C.kioskTakeout]),
      cashOS:_cashOS,
      cashOSPct:_cashOSPct,
      cashRefCnt:parseNum(r[C.cashRefCnt]),
      cashRefAmt:parseNum(r[C.cashRefAmt]),
      cashlessRefCnt:parseNum(r[C.cashlessRefCnt]),
      cashlessRefAmt:parseNum(r[C.cashlessRefAmt]),
      posOverCnt:parseNum(r[C.posOverCnt]),
      posOverAmt:parseNum(r[C.posOverAmt]),
      tRedVoidCnt:parseNum(r[C.tRedVoidCnt]),
      tRedDeletedCnt:parseNum(r[C.tRedDeletedCnt]),
    });
  }
  return rows;
}


// ── QSRSoft: Labor Exceptions ────────────────────────────────────────────────
// 3-sheet workbook: summary by store, summary by exception type, detail by employee.
// Detail sheet has PII (employee names, GEID, ages) — stored but not surfaced in UI by default.
// QSRSoft emails a "Labor Exceptions" CSV daily (ingest-report Edge Function already tags it
// report_type='labor-exceptions' by filename — see detectReportType in supabase/functions/
// ingest-report/index.ts). The REAL file (confirmed live, 2026-11-16 — owner-forwarded sample,
// labor_exceptions_daily_2026-11-15.csv) is a PER-EMPLOYEE PER-EXCEPTION detail feed —
// Loc,GEID,Employee,First Name,Last Name,Age,Act Start,Act End,Sch Start,Sch End,
// Act Shift Length,Exception,Exception Time,Is Manager Authorized,Punches 1-6 — NOT a
// per-location daily summary with count columns. This function previously assumed the latter
// (a "Total Exceptions"/"Missed Break"/etc. column-per-type shape) and was never actually
// exercised against a real file — the column names it hunted for turn out to be the
// vocabulary of the real `Exception` field's VALUES (e.g. "Overtime - Time Clock"), not
// separate summary columns. Fixed here to parse the real per-row shape and aggregate it into
// the SAME (loc,date) summary shape downstream code already expects (insights.js's
// `joinDaily(exceptionRows,'totalExceptions',laborRows,'otHrs')` correlation signal,
// analytics.js's coverage/freshness checker) — so this fix activates that dormant signal
// rather than requiring their own edit. Per-employee detail (including the compliance-
// relevant "Is Manager Authorized" flag) is NOT in this return value — see
// parseLaborExceptionsDetail below for that, used only by the email-parse pipeline so far.
function classifyLaborException(exc){
  const s=String(exc||'').toLowerCase();
  if(s.includes('overtime'))return'ot';
  if(s.includes('missed break'))return'missed';
  if(s.includes('early'))return'early';
  if(s.includes('late'))return'late';
  if(s.includes('minor'))return'minor';
  return null;
}
// Exception Time carries a real time-of-day (not a pure date), and arrives as an Excel
// DATETIME serial once XLSX auto-converts a quoted "YYYY-MM-DD HH:MM:SS" CSV cell (confirmed
// live: raw:true still yields a fractional serial like 46341.41667, not the original string).
// parseXLDate's own numeric branch is NOT safe to reuse here — it assumes every numeric input
// is a pure DATE serial (whole number of days) and unconditionally adds +12h to anchor it to
// noon for timezone-safe display; applied to a value that already HAS a real time-of-day
// fraction, that +12h shift pushes anything at or past ~12:00 into the next calendar day
// (confirmed: a 13:00 exception time flips to the next day's date). This is a narrow,
// dedicated conversion instead of a change to the shared parseXLDate, which many other
// parsers in this file rely on for pure-date columns where the +12h anchor is correct.
function parseExceptionTimestamp(v){
  if(v===null||v===undefined||v==='')return null;
  if(typeof v==='number')return new Date((v-25569)*86400000); // Excel serial incl. time -> exact UTC instant, no +12h
  const s=String(v).trim();
  const m=s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if(m)return new Date(Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6]));
  const d=new Date(s);return isNaN(d)?null:d;
}
function _laborExceptionCols(h){
  return {
    loc:        fc(h,'Loc','Location','Store'),
    geid:       fc(h,'GEID','Geid'),
    employee:   fc(h,'Employee'),
    exception:  fc(h,'Exception'),
    excTime:    fc(h,'Exception Time'),
    mgrAuth:    fc(h,'Is Manager Authorized'),
    actStart:   fc(h,'Act Start'), actEnd: fc(h,'Act End'),
    schStart:   fc(h,'Sch Start'), schEnd: fc(h,'Sch End'),
    shiftLen:   fc(h,'Act Shift Length'),
  };
}
function parseLaborExceptions(wb, filename){
  const _dm=(filename||'').match(/(\d{4}-\d{2}-\d{2})/);
  const _dateHint=_dm?new Date(_dm[1]+'T12:00:00'):new Date();
  const raw=parseRaw(wb,wb.SheetNames[0]),hi=autoHdrRow(raw),h=raw[hi]||[];
  const C=_laborExceptionCols(h);
  if(C.loc<0||C.exception<0)return[]; // not the real per-employee shape — bail, don't guess
  const byKey=new Map();
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const locDigits=String(r[C.loc]||'').trim().replace(/[^0-9]/g,'');if(!locDigits)continue;
    const loc=String(parseInt(locDigits,10));
    const dt=C.excTime>=0?(parseExceptionTimestamp(r[C.excTime])||_dateHint):_dateHint;
    const dKeyStr=dt.toISOString?dt.toISOString().slice(0,10):String(dt);
    const key=loc+'|'+dKeyStr;
    // date is the noon-anchored CALENDAR day (dKeyStr), never the raw exception timestamp —
    // a punch exception's exact time-of-day must not leak into the day-grain `date` field,
    // the same tz-drift trap this file's own parseXLDate noon-anchoring exists to avoid.
    if(!byKey.has(key))byKey.set(key,{loc,date:new Date(dKeyStr+'T12:00:00'),totalExceptions:0,missedBreaks:0,earlyOut:0,lateIn:0,otExceptions:0,minorExceptions:0,_sheet:'summary'});
    const agg=byKey.get(key);
    agg.totalExceptions++;
    const cls=classifyLaborException(r[C.exception]);
    if(cls==='ot')agg.otExceptions++;
    else if(cls==='missed')agg.missedBreaks++;
    else if(cls==='early')agg.earlyOut++;
    else if(cls==='late')agg.lateIn++;
    else if(cls==='minor')agg.minorExceptions++;
  }
  return[...byKey.values()];
}
// Per-employee detail from the same real file — preserves the compliance-relevant fields
// (above all "Is Manager Authorized") that the aggregate above necessarily collapses away.
// Not wired into ds.exceptionRows/pipeline.js — used only by scripts/qsrsoft-email-parse.mjs
// so far; a future panel can read it directly from Supabase.
function parseLaborExceptionsDetail(wb, filename){
  const _dm=(filename||'').match(/(\d{4}-\d{2}-\d{2})/);
  const _dateHint=_dm?new Date(_dm[1]+'T12:00:00'):new Date();
  const raw=parseRaw(wb,wb.SheetNames[0]),hi=autoHdrRow(raw),h=raw[hi]||[];
  const C=_laborExceptionCols(h);
  if(C.loc<0||C.exception<0)return[];
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];if(!r)continue;
    const locDigits=String(r[C.loc]||'').trim().replace(/[^0-9]/g,'');if(!locDigits)continue;
    const loc=String(parseInt(locDigits,10));
    const excTimestamp=C.excTime>=0?parseExceptionTimestamp(r[C.excTime]):null;
    const dKeyStr=(excTimestamp||_dateHint).toISOString().slice(0,10);
    const mgrAuthRaw=C.mgrAuth>=0?String(r[C.mgrAuth]||'').trim():'';
    rows.push({
      loc,date:new Date(dKeyStr+'T12:00:00'),exceptionTime:excTimestamp,
      geid:C.geid>=0?String(r[C.geid]||'').trim():'',
      employee:C.employee>=0?String(r[C.employee]||'').trim():'',
      exception:C.exception>=0?String(r[C.exception]||'').trim():'',
      isManagerAuthorized:mgrAuthRaw===''?null:/^y/i.test(mgrAuthRaw),
      actStart:C.actStart>=0?r[C.actStart]:null, actEnd:C.actEnd>=0?r[C.actEnd]:null,
      schStart:C.schStart>=0?r[C.schStart]:null, schEnd:C.schEnd>=0?r[C.schEnd]:null,
      shiftLength:C.shiftLen>=0?r[C.shiftLen]:null,
    });
  }
  return rows;
}

// ── LifeLenz: Labor Analysis Summary Report ──────────────────────────────────
// Single-store daily scheduling data: VLH, Fixed Hours, Floor Hours, TPMH.
// Two CSV variants:
//   Old: row[0] = ["","","","","Store","0005985"], dates MM/DD/YYYY
//   New: row[0] = ["","","","","","Store","33109"], extra MAPE col, dates M/D/YY
function parseLifeLenzLabor(wb) {
  const raw = parseRaw(wb, wb.SheetNames[0]);
  if(!raw || raw.length < 3) return [];
  // Find store number by scanning row 0 for the cell after "Store" label,
  // or any all-digit cell in row 0. XLSX may parse unquoted '0003708' as 3708.
  let rawLoc = '';
  const r0 = raw[0] || [];
  for(let i = 0; i < r0.length; i++) {
    const v = String(r0[i]||'').trim();
    if(v.toLowerCase() === 'store' && i+1 < r0.length) {
      rawLoc = String(r0[i+1]||'').trim(); break;
    }
  }
  if(!rawLoc) rawLoc = r0.map(c=>String(c||'').trim()).find(v=>/^\d+$/.test(v))||'';
  if(!rawLoc || !/^\d+$/.test(rawLoc)) return [];
  const loc = String(parseInt(rawLoc, 10)); // short format e.g. '3708' to match STORE_NAMES
  const h = raw[1] || [];
  // Column index helpers — LifeLenz headers have periods/spaces
  const C = {
    date:        0,
    fcstSales:   findCol(h,'Fcst.$','Fcst. $','Forecast Sales'),
    adjFcstSales:findCol(h,'Adj. Fcst.$','Adj.Fcst.$'),
    sales:       findCol(h,'Sales'),
    salesDiff:   findCol(h,'Sales +/-'),
    fcstTCs:     findCol(h,'Fcst. TCs','Fcst.TCs'),
    adjTCs:      findCol(h,'Adj. TCs.','Adj.TCs.','Adj. TCs'),
    tcs:         findCol(h,'TCs'),
    tcsDiff:     findCol(h,'TCs +/-'),
    laborPct:    findCol(h,'Labor %'),
    projVLH:     findCol(h,'Proj. VLH','Proj.VLH'),
    schVLH:      findCol(h,'Sch. VLH','Sch.VLH'),
    needVLH:     findCol(h,'Need. VLH','Need.VLH'),
    vlh:         findCol(h,'VLH'),
    vlhDiff:     findCol(h,'VLH +/-'),
    fixGuideHrs: findCol(h,'Fix.Guide.Hrs','Fix. Guide Hrs'),
    schFixHrs:   findCol(h,'Sch.Fix.Hrs.','Sch.Fix.Hrs','Sch. Fix. Hrs'),
    projFloor:   findCol(h,'Proj.Floor','Proj. Floor'),
    schFloor:    findCol(h,'Sch.Floor','Sch. Floor'),
    needFloor:   findCol(h,'Need.Floor','Need. Floor'),
    idealTotHrs: findCol(h,'Ideal Tot.Hrs','Ideal Tot. Hrs'),
    salMgrHrs:   findCol(h,'Sal.Mgr.Hrs','Sal. Mgr. Hrs'),
    crewHrs:     findCol(h,'Crew Hrs','Crew Hours'),
    totHrsDiff:  findCol(h,'Total Hrs +/-'),
    tpmh:        findCol(h,'TPMH'),
  };
  // vlh col may collide with prefix of other cols — find the exact 'VLH' col
  if(C.vlh < 0) C.vlh = h.findIndex(v => String(v||'').trim() === 'VLH');
  const rows = [];
  for(let i = 2; i < raw.length; i++) {
    const r = raw[i];
    if(!r || !r[0]) continue;
    // XLSX may parse '06/21/2026' from CSV as a numeric date serial — use parseXLDate to handle all forms.
    // Also handle LifeLenz's 2-digit-year format: M/D/YY (e.g. "4/29/26")
    let dt = parseXLDate(r[0]);
    if(!dt || isNaN(dt.getTime())) {
      const mdy = String(r[0]).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2})$/);
      if(mdy) {
        const yr = +mdy[3] < 50 ? 2000 + +mdy[3] : 1900 + +mdy[3];
        dt = new Date(yr, +mdy[1]-1, +mdy[2], 12, 0, 0);
      }
    }
    if(!dt || isNaN(dt.getTime())) continue;
    const schVLH    = parseFloat(r[C.schVLH]) || 0;
    const needVLH   = parseFloat(r[C.needVLH]) || 0;
    const crewHrs   = parseFloat(r[C.crewHrs]) || 0;
    const idealTot  = parseFloat(r[C.idealTotHrs]) || 0;
    const schFix    = parseFloat(r[C.schFixHrs]) || 0;
    rows.push({ loc, date: dt,
      fcstSales:    parseFloat(r[C.fcstSales])    || 0,
      adjFcstSales: parseFloat(r[C.adjFcstSales]) || 0,
      sales:        parseFloat(r[C.sales])         || 0,
      salesDiff:    parseFloat(r[C.salesDiff])     || 0,
      fcstTCs:      parseFloat(r[C.fcstTCs])       || 0,
      tcs:          parseFloat(r[C.tcs])            || 0,
      tcsDiff:      parseFloat(r[C.tcsDiff])        || 0,
      laborPct:     parseFloat(r[C.laborPct])       || 0,
      projVLH:      parseFloat(r[C.projVLH])        || 0,
      schVLH, needVLH,
      vlhDiff:      parseFloat(r[C.vlhDiff])        || 0,
      fixGuideHrs:  parseFloat(r[C.fixGuideHrs])    || 0,
      schFixHrs:    schFix,
      projFloor:    parseFloat(r[C.projFloor])      || 0,
      schFloor:     parseFloat(r[C.schFloor])       || 0,
      needFloor:    parseFloat(r[C.needFloor])      || 0,
      idealTotHrs:  idealTot,
      salMgrHrs:    parseFloat(r[C.salMgrHrs])      || 0,
      crewHrs,
      totHrsDiff:   parseFloat(r[C.totHrsDiff])     || 0,
      tpmh:         parseFloat(r[C.tpmh])            || 0,
      // Derived: scheduled crew vs ideal (ideal = VLH need + floor need)
      schVsIdealDiff: crewHrs > 0 && idealTot > 0 ? crewHrs - (idealTot + schFix) : 0,
      schVLHOverNeed: schVLH > 0 && needVLH > 0 ? schVLH - needVLH : 0,
    });
  }
  return rows;
}

// ── SMG VOICE Customer Comment Report (PDF) ──────────────────────────────────
// Parses the VOICE platform PDF into per-store, per-comment rows.
// Uses pdfjs-dist loaded lazily so it only ships when PDF files are dropped.
// Returns: [{ loc, storeName, reportStart, reportEnd, commentDate, visitDate,
//             nsn, text, satisfactionLabel, score }]
// ── SMG FullScale Report (Excel) ──────────────────────────────────────────────
// Structure: 1 sheet "Small Graph", 5 rows per store (ratings 5→1)
// Key 0-indexed column positions:
//   col 0  = store name ("03708 - ARDMORE-BROADWAY") in first row of each block
//   col 1  = OSAT rating label ('5','4','3','2','1')
//   col 22 = OSAT pct for that rating
//   col 44 = Overall Sat B2B pct (row0=negative, row1=positive/met-B2B)
//   col 66 = Accuracy B2B pct
//   col 88 = DT Problem pct (row0=problem rate, row1=no-problem rate)
//   col 110= Overall Problem pct
// ── Organization Structure — "1st Schedule Week" import (dispatch #146) ────────────────
// Reads Scheduling Setup's OWN "1st Schedule Week" column — NOT the Locations sheet's mirrored
// copy of the same header, which is a cross-sheet formula (`=IFERROR(INDEX('Scheduling
// Setup'!$L:$L,...` whose cached value is empty in the committed file (written by a library that
// doesn't recompute Excel's calc chain). Header row is row 2 (index 1, confirmed live against
// data/org-structure/Organization_Structure.xlsx); Location is col 0 (numeric NSN), "1st Schedule
// Week" is col 11 (col L). A handful of stray/orphan rows past the real ~20 stores carry
// Excel-serial-looking numbers in col 0 with no LocationName (legend rows, e.g. "Setup/Mgr
// Sched"/"Crew Schedule") — validated against STORE_NAMES so only rows that resolve to a real
// store are returned. Dates decoded via parseXLDate (reused, not reimplemented, per dispatch).
// Returns one entry per REAL store row, `scheduleWeekDate: null` when the cell is blank — the
// upload handler needs that (not a pre-filtered list) to report a "no schedule-week date" count
// in its post-upload summary (dispatch scope item 3); in the current committed file this bucket
// is empty (all 20 OK stores have a date), but the shape stays correct if a future copy has gaps.
function parseOrgStructure(wb) {
  const ws = wb.Sheets['Scheduling Setup'];
  if (!ws) { console.warn('[parseOrgStructure] No "Scheduling Setup" sheet found. SheetNames:', wb.SheetNames); return []; }
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const h = raw[1] || [];
  const dateCol = fc(h, '1st Schedule Week');
  if (dateCol < 0) { console.warn('[parseOrgStructure] "1st Schedule Week" column not found on Scheduling Setup.'); return []; }
  const out = [];
  for (let i = 2; i < raw.length; i++) {
    const row = raw[i];
    if (!row) continue;
    const locRaw = row[0];
    if (locRaw == null || locRaw === '') continue;
    const loc = String(parseInt(locRaw, 10) || '');
    if (!loc || !STORE_NAMES[loc]) continue; // skip orphan/legend rows that don't resolve to a real store
    const dv = row[dateCol];
    const scheduleWeekDate = (dv == null || dv === '') ? null : parseXLDate(dv);
    out.push({ loc, scheduleWeekDate });
  }
  return out;
}

// ── Organization Structure — "Weekly Inventory Count Day" import (owner-directed, 2026-09-01) ──
// Real, owner-entered ground truth for each store's weekly Food+Condiment count day -- NOT
// derived. Owner: "we have the days of week that each store counts... it originates from the
// org[anization] structure file." Lives on the `Locations` sheet (same workbook, different sheet
// than parseOrgStructure() above), column "Weekly Inventory Count Day" -- confirmed live
// 2026-09-01 against data/org-structure/Organization_Structure.xlsx: real values ("Tuesday",
// "Thursday", ...) for all 20 OK stores, blank for all 7 FL stores (never populated there -- a
// genuine data gap, not a parsing bug). Header row is row 2 (index 1), Location Name is col 0,
// same conventions as parseOrgStructure(). Feeds `mergeWeeklyCountDay()` (src/engine/
// count-cycle.js) as the FALLBACK layer for the qsr_onhand-derived detectWeeklyCountDay() --
// see that function's own doc comment for why a static, manually-maintained file is a fallback
// and not the primary source (it can't reflect a store's day drifting since the file's last
// update, and doesn't cover FL at all). A blank cell or an unrecognized day string is skipped
// entirely, not returned as a null/placeholder row -- an ABSENT fallback entry is what tells
// mergeWeeklyCountDay() there is nothing here to fall back to for that store.
function parseOrgStructureCountDays(wb) {
  const ws = wb.Sheets['Locations'];
  if (!ws) { console.warn('[parseOrgStructureCountDays] No "Locations" sheet found. SheetNames:', wb.SheetNames); return []; }
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const h = raw[1] || [];
  const dayCol = fc(h, 'Weekly Inventory Count Day');
  if (dayCol < 0) { console.warn('[parseOrgStructureCountDays] "Weekly Inventory Count Day" column not found on Locations.'); return []; }
  const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const out = [];
  for (let i = 2; i < raw.length; i++) {
    const row = raw[i];
    if (!row) continue;
    const locRaw = row[0];
    if (locRaw == null || locRaw === '') continue;
    const loc = String(parseInt(locRaw, 10) || '');
    if (!loc || !STORE_NAMES[loc]) continue; // skip "Above Store"/legend rows
    const dayName = row[dayCol];
    if (dayName == null || dayName === '') continue; // no fallback signal for this store
    const weekday = WD.indexOf(String(dayName).trim());
    if (weekday < 0) { console.warn('[parseOrgStructureCountDays] unrecognized day value for', loc, ':', dayName); continue; }
    out.push({ loc, weekday, weekdayName: WD[weekday] });
  }
  return out;
}

// A tax-rate cell on this sheet is either already a plain fraction (0.09125) or a percentage
// STRING with a leading non-breaking space and a trailing '%' ('\xa09.125%') -- both forms
// measured directly in the owner's real file, side by side in the SAME column for different
// stores (10422/11657/33109/35064 are plain fractions; every other store is the '%' string
// form) -- not a guess, a real mixed-format column. Normalizes either to a plain fraction.
function _pctRate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const s = String(v).replace(/[ \s]/g, '').replace('%', '');
  const n = parseFloat(s);
  if (isNaN(n)) return null;
  return n > 1 ? n / 100 : n; // the '%' string form needs /100; a bare fraction does not
}

// ── Organization Structure — per-store sales-tax reference block (owner-added columns,
// 2026-12-03) ────────────────────────────────────────────────────────────────────────────────
// Owner's own tax-rate research, added directly to the Locations sheet: State_Tax_Rate +
// County_Local_Rate + Municipal_Rate sum to Combined_Sales_Tax_Rate; RFM Tax Rate is a second,
// independently-sourced rate the owner cross-checks it against; Tax Match? flags whether the
// two agree (measured: 'Yes' for all 27 real stores in the owner's current file -- the two
// numbers already agree everywhere, so Combined_Sales_Tax_Rate is a reliable single expected
// rate for now). Feeds the DoorDash/Uber Eats tax-reconciliation work (memory/plan-delivery-
// platform-reconciliation-2026-12-03.md, Phase 3): the expected per-store sales tax rate to
// compare against a real marketplace order's own (tax_on_sales / sales_excl_tax). Has
// DoorDash/Has Uber Eats/Has Grub Hub are the owner's own per-store flags for which delivery
// platforms that store is actually live on -- lets reconciliation skip a store/platform pair
// that was never active, rather than reporting a false "missing data" gap.
// Same "Locations" sheet, header row 2 (index 1), loc at col 0, same STORE_NAMES gate as
// parseOrgStructureCountDays() just above -- this is the SAME established convention, not a
// new one.
function parseOrgStructureTaxRates(wb) {
  const ws = wb.Sheets['Locations'];
  if (!ws) { console.warn('[parseOrgStructureTaxRates] No "Locations" sheet found. SheetNames:', wb.SheetNames); return []; }
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const h = raw[1] || [];
  const C = {
    state: fc(h, 'State_Tax_Rate'), county: fc(h, 'County_Local_Rate'), municipal: fc(h, 'Municipal_Rate'),
    breakdown: fc(h, 'State_Local_Breakdown'), combined: fc(h, 'Combined_Sales_Tax_Rate'),
    rfm: fc(h, 'RFM Tax Rate'), match: fc(h, 'Tax Match?'),
    doorDash: fc(h, 'Has DoorDash'), uberEats: fc(h, 'Has Uber Eats'), grubHub: fc(h, 'Has Grub Hub'),
  };
  if (C.combined < 0) { console.warn('[parseOrgStructureTaxRates] "Combined_Sales_Tax_Rate" column not found on Locations.'); return []; }
  const yn = v => v == null ? null : String(v).trim().toLowerCase() === 'yes';
  const out = [];
  for (let i = 2; i < raw.length; i++) {
    const row = raw[i];
    if (!row) continue;
    const locRaw = row[0];
    if (locRaw == null || locRaw === '') continue;
    const loc = String(parseInt(locRaw, 10) || '');
    if (!loc || !STORE_NAMES[loc]) continue; // skip "Above Store"/"All Locations"/legend rows
    const combined = _pctRate(row[C.combined]);
    if (combined == null) continue; // no tax-rate data entered for this store yet
    out.push({
      loc,
      stateTaxRate: _pctRate(row[C.state]), countyLocalRate: _pctRate(row[C.county]), municipalRate: _pctRate(row[C.municipal]),
      stateLocalBreakdown: row[C.breakdown] || null,
      combinedSalesTaxRate: combined, rfmTaxRate: _pctRate(row[C.rfm]),
      taxMatch: C.match >= 0 ? yn(row[C.match]) : null,
      hasDoorDash: C.doorDash >= 0 ? yn(row[C.doorDash]) : null,
      hasUberEats: C.uberEats >= 0 ? yn(row[C.uberEats]) : null,
      hasGrubHub: C.grubHub >= 0 ? yn(row[C.grubHub]) : null,
    });
  }
  return out;
}

// ── LifeLenz Employee Roster — manual upload fallback (dispatch, 2026-12-06, Bobbie Marshall
// finding) ────────────────────────────────────────────────────────────────────────────────────
// scripts/lifelenz-pull.mjs's pullEmployeeRoster() already pulls this exact report type daily,
// automatically, via LifeLenz's API. This is the "automate everything, always keep manual upload
// as fallback" standing rule's fallback half, for when that pull is behind or wrong: NOT a new
// data source, the same one, correction/fill-in path only.
//
// PII: the owner's real export (Employee_Roster_<range>.xlsx) carries 56 columns, most of them
// exactly the dangerous ones CLAUDE.md's PII section names outright (SSN, Date Of Birth, full
// address, National Origin, Gender, Federal Marital Status, three Emergency Contact fields, …).
// This parser reads ONLY the columns ROSTER_ALLOWED_HEADERS below names, matching
// scripts/lifelenz-pull.mjs's OWN parseEmployeeRosterCSV()/ROSTER_ALLOWED_HEADERS field set
// EXACTLY (loc/name/hire date/restaurant start date/job title code/pay rate/status/termination
// date+reason/email/cell phone) -- the literal allow-list the automated pull already extracts
// for this same report type, not a narrower or wider one invented for this upload path. A header
// this map doesn't name is never looked up, so it can't land in a row even by accident -- same
// discipline as the automated pull's own header comment. Real header TEXT in the owner's bulk
// admin export may differ slightly from the API CSV's (different LifeLenz report, same business
// data), so each field tries a short list of plausible synonyms via fc()'s existing fuzzy match
// -- never a new field, only alternate spellings of these same twelve.
const ROSTER_MANUAL_ALLOWED_HEADERS = {
  loc: ['Home Store NSN', 'Home Store', 'Loc', 'Store', 'NSN', 'Store Number'],
  firstName: ['First Name'],
  lastName: ['Last Name'],
  hireDate: ['Hire Date'],
  restaurantStartDate: ['Restaurant Start Date', 'Store Start Date'],
  jobTitleCode: ['Primary JTC', 'Job Title Code', 'Job Title'],
  payRate: ['Pay Rate', 'Hourly Pay Rate'],
  status: ['Status', 'Employment Status'],
  terminationDate: ['Termination Date'],
  terminationReason: ['Termination Reason'],
  // email/cellPhone: same owner-approved 2026-12-05 widening the automated pull already carries
  // (CLAUDE.md PII section) -- allowed here for the SAME reason, written to the SAME separate
  // lifelenz_employee_contact table, never into the wage-gated roster table's own columns.
  email: ['Email', 'Email Address'],
  cellPhone: ['Cell Phone', 'Cell Phone Number', 'Cellphone'],
};

function detectLifelenzEmployeeRosterManual(wb) {
  if (!wb || !wb.SheetNames || !wb.SheetNames.length) return false;
  const h = parseRaw(wb, wb.SheetNames[0])[0] || [];
  // Require BOTH a name column and a loc column before claiming this shape -- a generic "First
  // Name"/"Last Name" pair alone could appear on an unrelated workbook.
  return fc(h, ...ROSTER_MANUAL_ALLOWED_HEADERS.firstName) >= 0
      && fc(h, ...ROSTER_MANUAL_ALLOWED_HEADERS.lastName) >= 0
      && fc(h, ...ROSTER_MANUAL_ALLOWED_HEADERS.loc) >= 0;
}

// Returns rows shaped IDENTICALLY to scripts/lifelenz-pull.mjs's parseEmployeeRosterCSV() output
// (loc already padded to 7 chars, fullName combined) so the save path (saveLifelenzEmployeeRoster
// Manual in src/lib/supabase.js) and the automated pull's own row shape never drift apart. person_
// key resolution happens in the save path (it needs to read the EXISTING roster to resolve/dedup
// against, which this pure parser deliberately does not do).
function parseLifelenzEmployeeRosterManual(wb) {
  const raw = parseRaw(wb, wb.SheetNames[0]);
  const h = raw[0] || [];
  const C = {}; for (const k of Object.keys(ROSTER_MANUAL_ALLOWED_HEADERS)) C[k] = fc(h, ...ROSTER_MANUAL_ALLOWED_HEADERS[k]);
  if (C.firstName < 0 && C.lastName < 0) { console.warn('[parseLifelenzEmployeeRosterManual] no name column found.'); return []; }

  const rows = [];
  for (let i = 1; i < raw.length; i++) {
    const r = raw[i]; if (!r) continue;
    const firstName = C.firstName >= 0 ? (r[C.firstName] || '') : '';
    const lastName  = C.lastName  >= 0 ? (r[C.lastName]  || '') : '';
    if (!firstName && !lastName) continue;
    const locRaw = C.loc >= 0 ? r[C.loc] : null;
    if (locRaw == null || locRaw === '') continue; // no store to attribute this row to -- skip, don't guess
    const loc = String(parseInt(locRaw, 10) || locRaw).padStart(7, '0');
    const payRateRaw = C.payRate >= 0 ? r[C.payRate] : null;
    rows.push({
      loc,
      firstName: String(firstName).trim(), lastName: String(lastName).trim(),
      fullName: `${firstName} ${lastName}`.trim(),
      hireDate: C.hireDate >= 0 ? parseXLDate(r[C.hireDate]) : null,
      restaurantStartDate: C.restaurantStartDate >= 0 ? parseXLDate(r[C.restaurantStartDate]) : null,
      jobTitleCode: C.jobTitleCode >= 0 ? (r[C.jobTitleCode] || null) : null,
      payRate: (payRateRaw != null && payRateRaw !== '') ? parseFloat(payRateRaw) : null,
      status: C.status >= 0 ? (r[C.status] || null) : null,
      terminationDate: C.terminationDate >= 0 ? parseXLDate(r[C.terminationDate]) : null,
      terminationReason: C.terminationReason >= 0 ? (r[C.terminationReason] || null) : null,
      email: C.email >= 0 ? (r[C.email] || null) : null,
      cellPhone: C.cellPhone >= 0 ? (r[C.cellPhone] || null) : null,
    });
  }
  return rows;
}

// ── Organization Structure — Operator/Supervisor/GM work-domain emails (owner ask, 2026-12-06:
// "these emails come from org structure file") ─────────────────────────────────────────────────
// Same "Locations" sheet, header row 2 (index 1), loc at col 0, same STORE_NAMES gate as
// parseOrgStructureCountDays()/parseOrgStructureTaxRates() above -- this is the SAME established
// convention, not a new one. Three role columns, each a {name, email} pair tied to that store's
// row: Owner/Operator+OperatorEmail (OperatorEmail2 covers a co-owner sharing the same name
// field, e.g. "Rick/Kathy Thorley" -- emitted as its own row under the SAME name so the
// directory records both addresses rather than dropping one), Supervisor+SupEmail,
// GM+GMEmail. One row per (store, role) pair -- the same person repeats across every store they
// cover (e.g. one supervisor over 4 stores emits 4 identical {name,email,roleHint} rows); the
// caller (saveOrgEmailDirectory in supabase.js) dedupes by normalized name on upsert, so this
// stays a plain extraction with no dedup logic of its own, same split as every other parser here.
function parseOrgStructureEmails(wb) {
  const ws = wb.Sheets['Locations'];
  if (!ws) { console.warn('[parseOrgStructureEmails] No "Locations" sheet found. SheetNames:', wb.SheetNames); return []; }
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const h = raw[1] || [];
  const C = {
    opName: fc(h, 'Owner/Operator'), opEmail: fc(h, 'OperatorEmail'), opEmail2: fc(h, 'OperatorEmail2'),
    supName: fc(h, 'Supervisor'), supEmail: fc(h, 'SupEmail'),
    gmName: fc(h, 'GM'), gmEmail: fc(h, 'GMEmail'),
  };
  if (C.opEmail < 0 && C.supEmail < 0 && C.gmEmail < 0) {
    console.warn('[parseOrgStructureEmails] None of OperatorEmail/SupEmail/GMEmail found on Locations.');
    return [];
  }
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const isEmail = v => typeof v === 'string' && EMAIL_RE.test(v.trim());
  const out = [];
  for (let i = 2; i < raw.length; i++) {
    const row = raw[i];
    if (!row) continue;
    const locRaw = row[0];
    if (locRaw == null || locRaw === '') continue;
    const loc = String(parseInt(locRaw, 10) || '');
    if (!loc || !STORE_NAMES[loc]) continue; // skip "Above Store"/legend rows
    if (C.opName >= 0 && row[C.opName] && isEmail(row[C.opEmail])) {
      out.push({ loc, name: String(row[C.opName]).trim(), email: row[C.opEmail].trim(), roleHint: 'operator' });
      if (isEmail(row[C.opEmail2])) out.push({ loc, name: String(row[C.opName]).trim(), email: row[C.opEmail2].trim(), roleHint: 'operator' });
    }
    if (C.supName >= 0 && row[C.supName] && isEmail(row[C.supEmail])) {
      out.push({ loc, name: String(row[C.supName]).trim(), email: row[C.supEmail].trim(), roleHint: 'supervisor' });
    }
    if (C.gmName >= 0 && row[C.gmName] && isEmail(row[C.gmEmail])) {
      out.push({ loc, name: String(row[C.gmName]).trim(), email: row[C.gmEmail].trim(), roleHint: 'gm' });
    }
  }
  return out;
}

// ── Organization Structure — "mcdok_all_unique_contacts" broader email directory (owner ask,
// live, 2026-12-08: "I added 2 sheets full of email addresses. Let's utilize them somehow to our
// benefit") ──────────────────────────────────────────────────────────────────────────────────
// A second, much broader sheet the owner added to the SAME Organization Structure workbook (the
// pre-existing "Locations" sheet above only carries the 3 named Operator/Supervisor/GM roles per
// store). This one is a deduplicated directory of every mcdok.com/emeraldarches.com work-domain contact
// across several source distribution-list exports ("Batches Seen"), most of them staff who are
// NOT one of those 3 roles -- office/maintenance/IT/supervisory people with no per-store column
// of their own. Feeds the SAME org_email_directory table as parseOrgStructureEmails, with a
// distinct roleHint ('directory_contact' vs 'operator'/'supervisor'/'gm') so a consumer can tell
// "this came from the narrower 3-role sheet" from "this came from the broader contact list."
// Rows with no name at all (the sheet's own "No display name provided" note) are skipped --
// org_email_directory is keyed by normalized NAME, so an email with no name has nothing to key
// on. A person appearing under two emails (the sheet's own "Multiple emails for person" note,
// e.g. Matt Timperley) emits one row per email under the same name -- saveOrgEmailDirectory's
// one-row-per-normalized-name upsert means the LAST row for a given name wins; acceptable here
// since the sheet already flags which of a person's multiple emails is the one still in use via
// its own Notes column, and this is a fallback contact lookup, not a system of record.
// Does NOT attempt current-vs-terminated classification -- that needs real roster ground truth
// the sheet alone doesn't carry (measured live, 2026-12-08: this hourly LifeLenz roster has zero
// row for several names the owner identified by hand as terminated, e.g. Darryl Johnson/Lynsey
// Yahola, because it only covers HOURLY crew job codes, not office/maintenance/IT/management
// staff at all -- absence from it is not itself proof of departure). Status review stays a
// manual, owner-reviewed step; this parser only widens the email-lookup pool.
function parseOrgStructureContacts(wb) {
  const ws = wb.Sheets['mcdok_all_unique_contacts'];
  if (!ws) return []; // optional sheet -- most Organization Structure uploads won't carry it
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const h = raw[0] || [];
  const C = { full: fc(h, 'Full Name'), first: fc(h, 'First Name'), last: fc(h, 'Last Name'), email: fc(h, 'Email') };
  if (C.email < 0) { console.warn('[parseOrgStructureContacts] "Email" column not found on mcdok_all_unique_contacts.'); return []; }
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const isEmail = v => typeof v === 'string' && EMAIL_RE.test(v.trim());
  const out = [];
  for (let i = 1; i < raw.length; i++) {
    const row = raw[i];
    if (!row || !isEmail(row[C.email])) continue;
    const full = C.full >= 0 && row[C.full] ? String(row[C.full]).trim() : '';
    const first = C.first >= 0 && row[C.first] ? String(row[C.first]).trim() : '';
    const last = C.last >= 0 && row[C.last] ? String(row[C.last]).trim() : '';
    const name = full || (first && last ? `${first} ${last}` : '');
    if (!name) continue; // no display name -- nothing to key the directory on
    out.push({ name, email: row[C.email].trim(), roleHint: 'directory_contact' });
  }
  return out;
}

// ── QSRSoft delivery reconciliation sources (owner request, 2026-12-03) ──────────────────────
// Two real QSRSoft exports, both one sheet, one header row (unlike the Organization Structure
// workbook above -- these are standalone downloads, not a sheet within that workbook).
// See supabase/schema-qsr-delivery-reconciliation.sql and memory/plan-delivery-platform-
// reconciliation-2026-12-03.md (Phase 6): Tax Details' plain delivery-tax-by-platform columns
// measured out fine (closely matching both Uber's own order-level tax and the Transactions
// export below), but it's monthly grain only, so the engine's day-level check
// (src/engine/delivery-reconciliation.js) reads Transactions -- raw per-transaction,
// Vendor-tagged -- instead, since it gives the same real number at finer grain.
function detectTaxDetailsWorkbook(wb) {
  const h = parseRaw(wb, wb.SheetNames[0])[0] || [];
  return fc(h, 'Delivery UberEats Tax') >= 0 && fc(h, 'Delivery DoorDash Tax') >= 0 && fc(h, 'Month') >= 0;
}
function parseTaxDetails(wb) {
  const raw = parseRaw(wb, wb.SheetNames[0]), h = raw[0] || [];
  const C = {
    loc: fc(h, 'Loc'), month: fc(h, 'Month'),
    eatIn: fc(h, 'Eat In Tax Amt'), takeout: fc(h, 'TakeOut Tax Amt'), fee1: fc(h, 'Fee 1 Amount'), fee2: fc(h, 'Fee 2 Amount'),
    deposit: fc(h, 'Deposit Amt'), mobileEatIn: fc(h, 'Mobile Eat In Tax Total'), mobileTakeout: fc(h, 'Mobile Takeout Tax Total'),
    deliveryTotal: fc(h, 'Delivery Tax Total'),
    ddTax: fc(h, 'Delivery DoorDash Tax'), dd1ad: fc(h, 'Delivery DoorDash 1-AD Tax'),
    ueTax: fc(h, 'Delivery UberEats Tax'), ue1ad: fc(h, 'Delivery UberEats 1-AD Tax'),
    ghTax: fc(h, 'Delivery GrubHub Tax'), gh1ad: fc(h, 'Delivery GrubHub 1-AD Tax'),
  };
  const rows = [];
  for (let i = 1; i < raw.length; i++) {
    const r = raw[i]; if (!r || r[C.loc] == null) continue;
    const locRaw = String(r[C.loc]).trim();
    if (!locRaw || locRaw.toLowerCase() === 'total') continue; // grand-total row, not a store
    const loc = String(parseInt(locRaw, 10) || '');
    if (!loc || !STORE_NAMES[loc]) continue;
    rows.push({
      loc, month: parseXLDate(r[C.month]),
      eatInTaxAmt: parseNum(r[C.eatIn]), takeoutTaxAmt: parseNum(r[C.takeout]),
      fee1Amount: parseNum(r[C.fee1]), fee2Amount: parseNum(r[C.fee2]), depositAmt: parseNum(r[C.deposit]),
      mobileEatInTaxTotal: parseNum(r[C.mobileEatIn]), mobileTakeoutTaxTotal: parseNum(r[C.mobileTakeout]),
      deliveryTaxTotal: parseNum(r[C.deliveryTotal]),
      deliveryDoorDashTax: parseNum(r[C.ddTax]), deliveryDoorDash1adTax: parseNum(r[C.dd1ad]),
      deliveryUberEatsTax: parseNum(r[C.ueTax]), deliveryUberEats1adTax: parseNum(r[C.ue1ad]),
      deliveryGrubHubTax: parseNum(r[C.ghTax]), deliveryGrubHub1adTax: parseNum(r[C.gh1ad]),
    });
  }
  return rows;
}

function detectDeliveryTransactionsWorkbook(wb) {
  const h = parseRaw(wb, wb.SheetNames[0])[0] || [];
  return fc(h, 'Vendor') >= 0 && fc(h, 'Net Delivery Sales') >= 0 && fc(h, 'Channel') >= 0;
}
// Aggregated to (loc, date, vendor, channel) daily sums AT PARSE TIME -- a real monthly export
// runs 30-40k raw transaction rows across 27 stores; nothing in this app needs register- or
// manager-level granularity, and the daily aggregate is exactly the grain
// src/engine/delivery-reconciliation.js's QSRSoft-vs-platform check matches against
// uber_eats_order_detail's own per-day totals.
function parseDeliveryTransactions(wb) {
  const raw = parseRaw(wb, wb.SheetNames[0]), h = raw[0] || [];
  const C = {
    loc: fc(h, 'Loc'), date: fc(h, 'Date'), net: fc(h, 'Net Delivery Sales'), amount: fc(h, 'Amount'),
    tax: fc(h, 'Tax'), channel: fc(h, 'Channel'), fee: fc(h, 'Delivery Fee'), vendor: fc(h, 'Vendor'),
  };
  const agg = new Map(); // `${loc}|${dateStr}|${vendor}|${channel}` -> accumulator
  for (let i = 1; i < raw.length; i++) {
    const r = raw[i]; if (!r || r[C.loc] == null) continue;
    const locRaw = String(r[C.loc]).trim();
    if (!locRaw || locRaw.toLowerCase() === 'total') continue; // grand-total row, not a store
    const loc = String(parseInt(locRaw, 10) || '');
    if (!loc || !STORE_NAMES[loc]) continue;
    const vendor = r[C.vendor], channel = r[C.channel];
    if (!vendor || !channel) continue; // a handful of non-delivery/blank rows in every real export
    const d = parseXLDate(r[C.date]); if (!d) continue;
    const dateStr = d.toISOString().slice(0, 10); // safe: parseXLDate always lands on noon UTC for the intended calendar day
    const key = `${loc}|${dateStr}|${vendor}|${channel}`;
    let acc = agg.get(key);
    if (!acc) { acc = { loc, date: dateStr, vendor, channel, netDeliverySales: 0, amount: 0, tax: 0, deliveryFee: 0, txnCount: 0 }; agg.set(key, acc); }
    acc.netDeliverySales += parseNum(r[C.net]) || 0;
    acc.amount += parseNum(r[C.amount]) || 0;
    acc.tax += parseNum(r[C.tax]) || 0;
    acc.deliveryFee += parseNum(r[C.fee]) || 0;
    acc.txnCount += 1;
  }
  return [...agg.values()];
}

// ── classifyOrgStructureImport — pure, testable classification for the Retention Rollup
// pre-populate import (dispatch #146). Kept separate from the actual Supabase writes (App.js's
// handleFiles) so the date gate and the skip-if-already-marked default can be unit-tested
// without a Supabase client or a React render.
// `orgRows`: parseOrgStructure(wb)'s output. `existingMarksByLoc`: {[loc]: weekKey}, from
// loadRetentionMarks() re-keyed by loc — an existing mark for a store is NEVER overwritten by
// this import (it may reflect a real on-the-ground correction the sheet doesn't know about).
// `today`: Date, defaults to now; a row's scheduleWeekDate <= today is the confirmed "has this
// actually happened" signal (dispatch #146). Returns `toMark` ({loc, weekKey} pairs still needing
// a saveRetentionMark call) plus the three skip counts for the post-upload summary.
function classifyOrgStructureImport(orgRows, existingMarksByLoc, today) {
  const _today = today ? new Date(today) : new Date();
  _today.setHours(23, 59, 59, 999); // inclusive of "today" itself
  const toMark = [];
  let skippedFuture = 0, skippedExisting = 0, noDate = 0;
  for (const row of (orgRows || [])) {
    if (!row.scheduleWeekDate) { noDate++; continue; }
    if (row.scheduleWeekDate > _today) { skippedFuture++; continue; }
    if (existingMarksByLoc && existingMarksByLoc[row.loc]) { skippedExisting++; continue; }
    const weekKey = weekStartOf(row.scheduleWeekDate).toISOString().slice(0, 10);
    toMark.push({ loc: row.loc, weekKey });
  }
  return { toMark, skippedFuture, skippedExisting, noDate };
}

function parseSMGFullScale(wb) {
  // ── Find the sheet that contains store-number rows ─────────────────────────
  // FullScale workbooks have multiple sheets (Small Graph, Large Graph, Data, etc.)
  // Try every sheet and use the one with the most store matches.
  const STORE_PAT = /^(\d{3,6})\s*[-–]\s*(.+)/;
  const DATE_PAT  = /(\d{1,2}\/\d{1,2}\/\d{4})\s*[-–]\s*(\d{1,2}\/\d{1,2}\/\d{4})/;

  let bestRows = [], bestCount = 0;
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json(ws, {header:1, defval:null, raw:true});
    const matches = rows.filter(r => r && typeof r[0] === 'string' && STORE_PAT.test(r[0])).length;
    if (matches > bestCount) { bestCount = matches; bestRows = rows; }
  }

  if (!bestRows.length) {
    console.warn('[parseSMGFullScale] No store rows found in any sheet. SheetNames:', wb.SheetNames);
    return [];
  }

  // ── Extract report date range (search all rows, not just row 1) ────────────
  let reportStart = null, reportEnd = null, year = null, month = null;
  for (const row of bestRows.slice(0, 10)) {
    if (!row) continue;
    for (const cell of row) {
      if (typeof cell !== 'string') continue;
      const m = cell.match(DATE_PAT);
      if (m) {
        reportStart = m[1]; reportEnd = m[2];
        const parts = m[2].split('/').map(Number);
        month = parts[0]; year = parts[2];
        break;
      }
    }
    if (year) break;
  }
  // Fallback: infer from current date if title not found
  if (!year) {
    const now = new Date();
    year  = now.getFullYear();
    month = now.getMonth() + 1;
    console.warn('[parseSMGFullScale] Could not parse date from report title; using current month:', year, month);
  }

  // ── "Data Only" layout (v4.538) — the clean one-row-per-store export ───────
  // Far more robust than Small/Large Graph. Fixed columns:
  //   0 Restaurant · 1 OSAT n · 2-6 OSAT 5★→1★ · 7 B2B n · 8 problem% · 9 no-
  //   problem%(=osatB2B) · 10 acc n · 11 problem% · 12 no-problem%(=accuracyB2B)
  //   · 13 DT n · 14 DT problem%(=dtProblem) · 15 no-prob · 16 overall n · 17
  //   overall problem%(=overallProblem) · 18 no-prob.  Suppressed cells = "**".
  // Detected by a store row carrying a fractional OSAT-5★ in col 2 (Small Graph
  // instead puts a 1-5 rating in col 1 and the metrics out around col 22).
  const _num01 = v => (typeof v === 'number' && v >= 0 && v <= 1) ? v : null;
  const _fsi = bestRows.findIndex(r => r && typeof r[0] === 'string' && STORE_PAT.test(r[0]));
  if (_fsi >= 0 && typeof bestRows[_fsi][2] === 'number' && bestRows[_fsi][2] > 0 && bestRows[_fsi][2] <= 1) {
    const out = [];
    for (const row of bestRows) {
      if (!row || typeof row[0] !== 'string') continue;
      const sm = row[0].match(STORE_PAT);
      if (!sm) continue; // skips "Combined" district total and header rows
      const _loc0 = String(parseInt(sm[1], 10));
      if (!STORE_NAMES[_loc0]) continue; // skip operator/regional-code rows that happen to have a
      // numeric prefix (e.g. "0218 - WICHITA OK CITY TULSA FT SMITH" is a regional grouping, not
      // a real store) — same guard parseOrgStructure/parseLifeLenzLabor already use.
      const osat5 = _num01(row[2]), osat4 = _num01(row[3]), osat3 = _num01(row[4]),
            osat2 = _num01(row[5]), osat1 = _num01(row[6]);
      const anyOsat = [osat5, osat4, osat3, osat2, osat1].some(v => v != null);
      // OSAT response count (col 1) — the survey base. Persisted so district/patch/org
      // rollups can n-weight the %s (Σ pct·n / Σ n) instead of averaging averages.
      const n = (typeof row[1] === 'number' && row[1] > 0) ? Math.round(row[1]) : null;
      out.push({
        loc: _loc0, storeName: sm[2].trim(),
        reportStart, reportEnd, year, month, n,
        osatTop2:       anyOsat ? (osat5 || 0) + (osat4 || 0) : null,
        osat5:          osat5,
        osat1:          osat1,   // "1"-rated share (worst box) → OSAT B2B on the reviews
        osatAvg:        anyOsat ? 5*(osat5||0) + 4*(osat4||0) + 3*(osat3||0) + 2*(osat2||0) + 1*(osat1||0) : null,
        osatB2B:        _num01(row[9]),
        accuracyB2B:    _num01(row[12]),
        dtProblem:      _num01(row[14]),
        overallProblem: _num01(row[17]),
      });
    }
    console.log(`[parseSMGFullScale] Data-Only layout: parsed ${out.length} stores for ${year}-${month}`);
    return out;
  }

  // ── Auto-detect metric columns by scanning the first complete 5-row block ──
  // Look for the first store block and find columns that have numeric % values.
  // SMG FullScale rows: col 0 = store/rating label, col 1 = rating (1-5),
  // then groups of columns for each question metric.
  // The OSAT % column is the first numeric column after the rating in the OSAT section.
  let osatCol = 22, b2bCol = 44, accCol = 66, dtCol = 88, overallCol = 110; // defaults

  const firstStoreIdx = bestRows.findIndex(r => r && typeof r[0] === 'string' && STORE_PAT.test(r[0]));
  if (firstStoreIdx >= 0) {
    const block = bestRows.slice(firstStoreIdx, firstStoreIdx + 5);
    const byRat = {};
    for (const brow of block) {
      if (!brow) continue;
      const r = parseInt(String(brow[1]||''));
      if (!isNaN(r) && r >= 1 && r <= 5) byRat[r] = brow;
    }
    // Find first column after col 2 where rating-5 row has a number (that's OSAT pct for 5★)
    const r5 = byRat[5] || [];
    for (let c = 2; c < r5.length; c++) {
      if (typeof r5[c] === 'number' && r5[c] > 0 && r5[c] <= 1) {
        osatCol = c;
        // Other metric groups repeat at a fixed width equal to the OSAT group's own width (i.e.
        // the offset `c` where its first fractional value was found) — measured against two real
        // Export files (2026-09-05/06): osatCol=22 in both, and the real b2b/acc/dt/overall
        // columns land at exactly 44/66/88/110 in both, a fixed +22 stride, regardless of how
        // many metric groups the export actually has data for. The previous formula
        // (`Math.round((r5.length - c) / 5)`) assumed the row always spans exactly 5 evenly-sized
        // groups out to the row's last populated cell — but sheet_to_json drops trailing-null
        // columns per row, so `r5.length` shrinks whenever an export has fewer metrics selected
        // (or whenever the sampled row is a thin-volume operator/regional rollup row), producing
        // a wrong step and silently nulling every b2b/acc/dt/overall value even when the file
        // does carry that data at the real, fixed offset.
        const step = c || 22;
        b2bCol     = c + step;
        accCol     = c + step * 2;
        dtCol      = c + step * 3;
        overallCol = c + step * 4;
        console.log(`[parseSMGFullScale] Auto-detected columns: osat=${c}, step=${step}, b2b=${b2bCol}, acc=${accCol}, dt=${dtCol}, overall=${overallCol}`);
        break;
      }
    }
  }

  const result = [];
  let i = 0;
  while (i < bestRows.length) {
    const row = bestRows[i];
    if (!row || typeof row[0] !== 'string') { i++; continue; }
    const storeM = row[0].match(STORE_PAT);
    if (!storeM) { i++; continue; }

    const loc = String(parseInt(storeM[1], 10));
    const storeName = storeM[2].trim();
    if (!STORE_NAMES[loc]) { i += 5; continue; } // skip operator/regional-code rows that happen
    // to have a numeric prefix (e.g. "0218 - WICHITA OK CITY TULSA FT SMITH" is a regional
    // grouping, not a real store) — same guard parseOrgStructure/parseLifeLenzLabor already use.

    const block = bestRows.slice(i, i + 5);
    const byRating = {};
    for (const brow of block) {
      if (!brow) continue;
      const r = parseInt(String(brow[1]||''));
      if (!isNaN(r) && r >= 1 && r <= 5) byRating[r] = brow;
    }

    const numPct = (brow, col) => {
      const v = brow?.[col];
      return typeof v === 'number' ? v : null;
    };

    const osat5 = numPct(byRating[5], osatCol) || 0;
    const osat4 = numPct(byRating[4], osatCol) || 0;
    const osat3 = numPct(byRating[3], osatCol) || 0;
    const osat2 = numPct(byRating[2], osatCol) || 0;
    const osat1 = numPct(byRating[1], osatCol) || 0;
    const osatTop2 = osat5 + osat4;
    const osatAvg  = (5*osat5 + 4*osat4 + 3*osat3 + 2*osat2 + 1*osat1) || null;

    result.push({
      loc, storeName, reportStart, reportEnd, year, month,
      n: null,   // legacy Small-Graph layout exposes no clean response count → rollup falls back to simple mean
      osatTop2:        osatTop2 || null,
      osat5:           osat5    || null,
      osat1:           osat1    || null,   // "1"-rated share (worst box) → OSAT B2B on the reviews
      osatAvg,
      osatB2B:         numPct(byRating[4], b2bCol),
      accuracyB2B:     numPct(byRating[4], accCol),
      dtProblem:       numPct(byRating[5], dtCol),
      overallProblem:  numPct(byRating[5], overallCol),
    });

    i += 5;
  }

  console.log(`[parseSMGFullScale] Parsed ${result.length} stores for ${year}-${month}`);
  return result;
}

async function parseSMGVoicePDF(file) {
  // LEGACY build — transpiled + polyfilled so it runs on older iOS Safari
  // (the modern build uses Promise.withResolvers etc. → "undefined is not a
  // function" on iOS < 17.4).
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url
    ).toString();
  }
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  // Extract all text items page by page, preserving y-position for row reconstruction
  const allLines = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    // Group items by approximate y-coordinate (within 3px = same line)
    const lineMap = new Map();
    for (const item of content.items) {
      const y = Math.round(item.transform[5] / 3) * 3;
      if (!lineMap.has(y)) lineMap.set(y, []);
      lineMap.get(y).push({ x: item.transform[4], str: item.str });
    }
    // Sort lines top-to-bottom (higher y = higher on page in PDF coords)
    const sorted = [...lineMap.entries()].sort((a, b) => b[0] - a[0]);
    for (const [, items] of sorted) {
      const text = items.sort((a, b) => a.x - b.x).map(i => i.str).join(' ').trim();
      if (text) allLines.push(text);
    }
  }

  // Parse report header: "6/22/2026 - 6/28/2026"
  let reportStart = null, reportEnd = null;
  const dateRangeM = allLines.find(l => /\d{1,2}\/\d{1,2}\/\d{4}\s*-\s*\d{1,2}\/\d{1,2}\/\d{4}/.test(l));
  if (dateRangeM) {
    const parts = dateRangeM.match(/(\d{1,2}\/\d{1,2}\/\d{4})/g);
    if (parts) { reportStart = parts[0]; reportEnd = parts[1] || parts[0]; }
  }

  // Parse store sections: line matching "NNNNN - STORE NAME" (all-caps after dash)
  const rows = [];
  let currentLoc = null, currentStoreName = null;
  const SCORE_MAP = { 'highly satisfied': 5, 'satisfied': 4, 'neutral': 3, 'dissatisfied': 2, 'highly dissatisfied': 1 };
  // Date pattern M/D/YYYY or MM/DD/YYYY
  const DATE_RE = /^(\d{1,2}\/\d{1,2}\/\d{4})/;
  // NSN pattern (5-6 digit number)
  const NSN_RE = /^(\d{5,6})$/;

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    // Store section header: e.g. "05985 - DURANT-US HWY 70"
    const storeM = line.match(/^(\d{4,6})\s*-\s*([A-Z][A-Z0-9 ,.'&/-]+)$/);
    if (storeM && line === line.toUpperCase().replace(/[^A-Z0-9\s,.'&/-]/g, '').trim() || /^\d{4,6} - /.test(line)) {
      const locM2 = line.match(/^(\d{4,6})/);
      if (locM2) { currentLoc = locM2[1]; currentStoreName = line.slice(locM2[0].length).replace(/^\s*-\s*/, '').trim(); }
      continue;
    }
    if (!currentLoc) continue;
    // Comment row: starts with a date
    if (!DATE_RE.test(line)) continue;
    const commentDateM = line.match(DATE_RE);
    if (!commentDateM) continue;
    const commentDate = commentDateM[1];
    const rest = line.slice(commentDate.length).trim();
    // Next date = visitDate
    const visitDateM = rest.match(DATE_RE);
    if (!visitDateM) continue;
    const visitDate = visitDateM[1];
    const afterDates = rest.slice(visitDateM[0].length).trim();
    // NSN (5-6 digits)
    const nsnM = afterDates.match(/^(\d{5,6})\s*/);
    const nsn = nsnM ? nsnM[1] : currentLoc;
    const afterNSN = nsnM ? afterDates.slice(nsnM[0].length) : afterDates;
    // Satisfaction label and score — look for known phrases at end of line or next lines
    let satisfactionLabel = '', score = null;
    const satRe = /(highly satisfied|satisfied|neutral|dissatisfied|highly dissatisfied)/i;
    const satM = afterNSN.match(satRe);
    let commentText = afterNSN;
    if (satM) {
      satisfactionLabel = satM[1];
      score = SCORE_MAP[satisfactionLabel.toLowerCase()] || null;
      commentText = afterNSN.slice(0, satM.index).trim();
      // Numeric score may follow: "5.0000000"
      const numM = afterNSN.slice(satM.index + satM[0].length).match(/([\d.]+)/);
      if (numM) score = parseFloat(numM[1]);
    } else {
      // Check next 1-2 lines for satisfaction label (multi-line comments)
      let combined = afterNSN;
      for (let j = i + 1; j <= i + 15 && j < allLines.length; j++) {
        combined += ' ' + allLines[j];
        const sm = combined.match(satRe);
        if (sm) {
          satisfactionLabel = sm[1];
          score = SCORE_MAP[satisfactionLabel.toLowerCase()] || null;
          commentText = combined.slice(0, sm.index).trim();
          const numM2 = combined.slice(sm.index + sm[0].length).match(/([\d.]+)/);
          if (numM2) score = parseFloat(numM2[1]);
          i = j; // skip consumed lines
          break;
        }
      }
      if (!satisfactionLabel) continue; // skip rows without satisfaction label
    }
    // Trust the label→score map; only accept a parsed numeric if it's a sane 0–5
    // (parseFloat on a stray "." or timestamp yields NaN → poisons the average).
    const mapScore = SCORE_MAP[satisfactionLabel.toLowerCase()] || null;
    if (!Number.isFinite(score) || score < 0 || score > 5) score = mapScore;
    // The column layout prepends the raw score + NSN to the comment cell
    // ("5.0000 05183 Angala is super quick") — strip that leading token pair so
    // the text is just the guest comment.
    commentText = commentText.replace(/^\s*\d(?:\.\d+)?\s+\d{5,6}\s+/, '').trim();
    rows.push({ loc: currentLoc, storeName: currentStoreName, reportStart, reportEnd,
      commentDate, visitDate, nsn, text: commentText, satisfactionLabel, score });
  }
  return rows;
}

// ── SMG VOICE Performance — per-store Time-of-Day (daypart) report ────────────
// Each page = one store × one report window (Monthly / Trailing-90 / YTD) and
// carries a "Time of Day Performance" grid: 8 metrics × 6 dayparts. Filename
// family overlaps the operator-level report (eu065119…), so callers must route
// by CONTENT — a daypart page contains "Time of Day Performance". Returns one
// row per (loc, period, report_type, daypart) with the 8 metric values.
export const VOICE_DAYPARTS = ['5am-11am', '11am-2pm', '2pm-4pm', '4pm-9pm', '9pm-12am', '12am-5am'];
const _VDP_METRICS = [
  ['Drive Thru Overall Satisfaction', 'dt_sat'],
  ['Drive Thru Dissatisfaction',      'dt_dissat'],
  ['In Restaurant Satisfaction',      'ir_sat'],
  ['In Restaurant Dissatisfaction',   'ir_dissat'],
  ['Accuracy B2B',                    'accuracy_b2b'],
  ['Overall Quality B2B',             'quality_b2b'],
  ['Fries Quality B2B',               'fries_b2b'],
  ['Snack Wrap Quality B2B',          'snack_wrap_b2b'],
];
// Keyed by 3-letter abbreviation — the reports print "Mar 2026", "Jun 2026" etc.
// (Only "May" matched the old full-name map, which is why every non-May month
// silently parsed to a null period and never saved.) slice(0,3) also handles
// full names ("March" → "mar").
const _VDP_MONTHS = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12 };
const _vdpNum = t => { t = (t || '').trim(); if (/^n\/?a$/i.test(t)) return null; const m = t.match(/-?\d+/); return m ? +m[0] : null; };

// Detect from already-extracted page lines whether this is a daypart report.
export function isVoiceDaypartReport(lines) {
  return (lines || []).some(l => /Time of Day Performance/i.test(l));
}

async function parseVoiceDaypartPDF(file) {
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs'); // legacy = polyfilled for older iOS Safari
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  }
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const rows = [];
  let sawDaypartPage = false;
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const lineMap = new Map();
    for (const item of content.items) {
      const y = Math.round(item.transform[5] / 3) * 3;
      if (!lineMap.has(y)) lineMap.set(y, []);
      lineMap.get(y).push({ x: item.transform[4], str: item.str });
    }
    const lines = [...lineMap.entries()].sort((a, b) => b[0] - a[0])
      .map(([, its]) => its.sort((a, b) => a.x - b.x).map(i => i.str).join(' ').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (!isVoiceDaypartReport(lines)) continue;
    sawDaypartPage = true;

    const hdr = lines.find(l => /Restaurant:/.test(l)) || '';
    const nsnM = hdr.match(/Restaurant:\s*(.+?)\s*-\s*(\d{4,6})\s*$/);
    if (!nsnM) continue;
    const report_type = lines.some(l => /Monthly Report/i.test(l)) ? 'monthly'
      : lines.some(l => /Trailing 90/i.test(l)) ? 'trailing90'
      : lines.some(l => /Year-to-Date/i.test(l)) ? 'ytd' : null;
    if (!report_type) continue;
    const perM = hdr.match(/([A-Za-z]+)\s+(20\d\d)/);
    const _mo = perM ? _VDP_MONTHS[perM[1].slice(0, 3).toLowerCase()] : null;
    const period = _mo ? `${perM[2]}-${String(_mo).padStart(2, '0')}` : null;
    const loc = String(nsnM[2]).padStart(5, '0');
    const storeName = nsnM[1].trim();

    // Build a daypart → {metrics} matrix from the 8 metric rows (each has 6 values).
    const byDaypart = VOICE_DAYPARTS.map(dp => ({ loc, storeName, period, report_type, daypart: dp }));
    let anyData = false;
    for (const [label, key] of _VDP_METRICS) {
      const ln = lines.find(l => l.startsWith(label));
      if (!ln) continue;
      const toks = (ln.slice(label.length).match(/N\/A|-?\d+%?/gi) || []).slice(-6);
      toks.forEach((t, i) => {
        if (i < 6) { const v = _vdpNum(t); byDaypart[i][key] = v; if (v != null) anyData = true; }
      });
    }
    if (anyData) rows.push(...byDaypart);
  }
  // isDaypart flags "this file IS a daypart report" even when zero rows parsed
  // (e.g. the older 2024–25 metric layout my label list doesn't cover yet), so
  // the caller can route it here and NOT fall through to the Performance parser.
  rows.isDaypart = sawDaypartPage;
  return rows;
}

// ── MBI Labor Analysis (weekly Fixed-Labor-Hours worksheet) ──────────────────
// Parses the owner's "MBI - Labor Analysis" sheet into two streams:
//   • weekly Band-1 LifeLenz inputs per store  → lifelenz_labor_week
//   • per-store config (hours-of-op + fixed hrs) → store_labor_config
// Layout is a FIXED template (their own file): 3 header rows, data from row 4,
// stops at "Sub Total"/"Grand Total"/legend rows. Column positions are stable, so
// we read by letter (duplicate headers like two "Store Open Time Sun" make
// header-lookup ambiguous). See memory/project-labor-analysis-flh.md.
const _MBI = {
  loc: 0, projSalesMonth: 1, salesFcst: 2, laborPctActual: 3, gcFcst: 4, hoursFcst: 5,
  hoursSched: 6, schedFixedPct: 7, tpph: 8, rate: 9, laborTargetOrg: 11, actualHours: 22,
  maintHours: 28, maintPeople: 29, maintDaysOff: 30, prepHours: 31, lobbyHours: 32, is24hr: 33,
};
// Hours-of-op open/close column pairs → the weekdays they cover. Applied in this
// order so broad bands set a default and specific bands override (last wins).
const _MBI_HOURS_BANDS = [
  { o: 34, c: 35, days: ['sun','mon','tue','wed','thu','fri','sat'] }, // All Days
  { o: 37, c: 38, days: ['sun','mon','tue','wed','thu'] },             // Sun-Thu
  { o: 55, c: 56, days: ['mon','tue','wed','thu','fri','sat'] },       // Mon-Sat
  { o: 47, c: 48, days: ['mon','tue','wed','thu'] },                   // Mon-Thu
  { o: 41, c: 42, days: ['mon','tue','wed'] },                         // Mon-Wed
  { o: 43, c: 44, days: ['thu','fri','sat'] },                         // Thu-Sat
  { o: 39, c: 40, days: ['fri','sat'] },                               // Fri-Sat
  { o: 45, c: 46, days: ['sun'] },                                     // Sun
  { o: 53, c: 54, days: ['sun'] },                                     // Sun (2nd column)
  { o: 49, c: 50, days: ['fri'] },                                     // Fri
  { o: 51, c: 52, days: ['sat'] },                                     // Sat
];
// Per-day "Hours Open" columns (BF..BL) — authoritative resolved hours by weekday.
const _MBI_PERDAY = { wed: 57, thu: 58, fri: 59, sat: 60, sun: 61, mon: 62, tue: 63 };

function _mbiNum(v){ if(v===null||v===undefined||v==='')return null; const n=typeof v==='number'?v:parseFloat(String(v).replace(/[$,%]/g,'')); return isNaN(n)?null:n; }
function _mbiIsTime(v){ return typeof v==='number' && v>=0 && v<=1; }
// Hours Forecast / Scheduled / Actual are Excel [h]:mm DURATIONS — stored as
// fractions of a day (1.0 = 24h). Convert the day-serial to real hours (×24) so
// downstream math is unit-consistent (e.g. raw 62.52 → 1500.5 hours).
function _mbiHours(v){ const n=_mbiNum(v); return n==null?null:n*24; }

// Parse the raw rows array (from parseRaw) → { weekStart, weekEnd, monthTag, stores:[...] }.
function parseMbiLaborAnalysis(rows){
  if(!rows || rows.length<4) return { weekStart:null, weekEnd:null, monthTag:null, stores:[] };
  const monthTag = rows[1] && rows[1][1] ? String(rows[1][1]).trim() : null; // B2
  // Week range lives in C2 like "07/15/26 - 07/21/26".
  let weekStart=null, weekEnd=null;
  const wr = rows[1] && rows[1][2] ? String(rows[1][2]) : '';
  const m = wr.match(/(\d{1,2}\/\d{1,2}\/\d{2,4})\s*[-–]\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/);
  const toISO = s => { const p=s.split('/'); if(p.length!==3)return null; let[mm,dd,yy]=p.map(Number); if(yy<100)yy+=2000; return `${yy}-${String(mm).padStart(2,'0')}-${String(dd).padStart(2,'0')}`; };
  if(m){ weekStart=toISO(m[1]); weekEnd=toISO(m[2]); }

  const stores=[];
  for(let i=3;i<rows.length;i++){
    const r=rows[i]; if(!r) continue;
    const loc=r[_MBI.loc];
    if(loc===null||loc===undefined||loc==='') continue;
    // Stop/skip roll-up + legend rows (non-numeric location labels).
    if(typeof loc!=='number' && !/^\d{3,7}$/.test(String(loc).trim())) continue;
    const locStr = String(parseInt(loc,10)); // unpadded, matches STORE_NAMES keys

    const band1 = {
      loc: locStr,
      projSalesMonth: _mbiNum(r[_MBI.projSalesMonth]),
      salesFcst: _mbiNum(r[_MBI.salesFcst]),
      laborPctActual: _mbiNum(r[_MBI.laborPctActual]),
      gcFcst: _mbiNum(r[_MBI.gcFcst]),
      hoursFcst: _mbiHours(r[_MBI.hoursFcst]),   // [h]:mm day-serial → hours
      hoursSched: _mbiHours(r[_MBI.hoursSched]), // [h]:mm day-serial → hours
      schedFixedPct: _mbiNum(r[_MBI.schedFixedPct]),
      tpph: _mbiNum(r[_MBI.tpph]),
      rate: _mbiNum(r[_MBI.rate]),
      laborTargetOrg: _mbiNum(r[_MBI.laborTargetOrg]),
      actualHours: _mbiHours(r[_MBI.actualHours]), // [h]:mm day-serial → hours
    };

    // Resolve hours of operation to a canonical 7-weekday model.
    const hours = { sun:{}, mon:{}, tue:{}, wed:{}, thu:{}, fri:{}, sat:{} };
    for(const b of _MBI_HOURS_BANDS){
      const ov=r[b.o], cv=r[b.c];
      const hasO=_mbiIsTime(ov), hasC=_mbiIsTime(cv);
      if(!hasO && !hasC) continue;
      for(const d of b.days){ if(hasO) hours[d].open=ov; if(hasC) hours[d].close=cv; }
    }
    // Attach authoritative per-day resolved hours (BF..BL); fall back to computed.
    for(const [d,ci] of Object.entries(_MBI_PERDAY)){
      const hv=_mbiNum(r[ci]);
      const cur=hours[d];
      let comp=null;
      if(_mbiIsTime(cur.open) && _mbiIsTime(cur.close)){ comp=(cur.close-cur.open)*24; if(comp<=0)comp+=24; comp=Math.round(comp*100)/100; }
      cur.hours = (hv!=null? hv : comp);
    }
    const rawIs24 = r[_MBI.is24hr]; const is24Str = rawIs24==null?'':String(rawIs24).trim();
    const allDays24 = Object.values(hours).every(h=>h.hours===24);
    const config = {
      loc: locStr,
      is24hr: allDays24 || /^(y|yes|24)/i.test(is24Str),
      is24Note: is24Str || null,   // preserves "24 HR W/E" nuance
      maintHours: _mbiNum(r[_MBI.maintHours]),
      maintPeople: _mbiNum(r[_MBI.maintPeople]),
      maintDaysOff: r[_MBI.maintDaysOff]==null?null:String(r[_MBI.maintDaysOff]).trim(),
      prepHours: _mbiNum(r[_MBI.prepHours]),
      lobbyHours: _mbiNum(r[_MBI.lobbyHours]),
      hours,
    };
    stores.push({ loc: locStr, band1, config });
  }
  return { weekStart, weekEnd, monthTag, stores };
}

// Workbook wrapper — pick the labor-analysis sheet and parse it.
function parseMbiLaborAnalysisWb(wb){
  const name = (wb.SheetNames||[]).find(n=>/labor\s*analysis/i.test(n)) || wb.SheetNames[0];
  return parseMbiLaborAnalysis(parseRaw(wb, name));
}

// ── LifeLenz People List (Simple CSV) → Crew Skills Matrix ───────────────────
// Explodes the packed "SCHEDULE JOBS" string ("BEVERAGE SPECIALIST (3), DRIVE
// THRU (3), ...") into a per-employee { job: rating(1-5) } map so it can render
// as a skills matrix (renamed "Skill Levels"). Also parses home store + primary
// role. Header carries a BOM; job/role cells are wrapped in literal quotes.
function _stripQuotes(s){ return s==null?'':String(s).replace(/^﻿/,'').replace(/^"+|"+$/g,'').trim(); }

// Parse "BEVERAGE SPECIALIST (3), DRIVE THRU (5), ..." → { job: rating }.
function parseSkillJobs(raw){
  const s = _stripQuotes(raw); const out = {};
  if(!s) return out;
  const re = /([^,()]+?)\s*\((\d)\)/g; let m;
  while((m = re.exec(s))){ const job = m[1].trim().replace(/\s+/g,' '); const rating = parseInt(m[2],10);
    if(job && rating>=1 && rating<=5) out[job] = rating; }
  return out;
}

// "0011657 - PURCELL" / "0033704 - TECUMSEH, OK" → { loc:'11657', name:'PURCELL' }.
function parseHomeStore(raw){
  const s = _stripQuotes(raw); const m = s.match(/^(\d{3,7})\s*-\s*(.+)$/);
  if(!m) return { loc:null, name: s || null };
  return { loc: String(parseInt(m[1],10)), name: m[2].trim() };
}

// "Primary (00650 - CREW PERSON)" → { isPrimary:true, code:'00650', role:'CREW PERSON' }.
function parseJobRate(raw){
  const s = _stripQuotes(raw); const m = s.match(/(\w+)?\s*\(\s*(\d+)\s*-\s*(.+?)\)/);
  if(!m) return { isPrimary:/primary/i.test(s), code:null, role: s || null };
  return { isPrimary:/primary/i.test(m[1]||''), code:m[2], role:m[3].trim() };
}

function parsePeopleSkills(rows){
  if(!rows || rows.length<2) return { employees:[], jobs:[], pulledLoc:null, pulledStore:null };
  const employees = []; const jobSet = new Set();
  // Store this file was pulled for = the modal (most common) home store.
  const locCount = {};
  for(let i=1;i<rows.length;i++){
    const r = rows[i]; if(!r) continue;
    const name = _stripQuotes(r[0]); if(!name) continue;
    const skills = parseSkillJobs(r[1]);
    const home = parseHomeStore(r[2]);
    const school = _stripQuotes(r[3]); const rate = parseJobRate(r[4]);
    for(const j of Object.keys(skills)) jobSet.add(j);
    if(home.loc) locCount[home.loc] = (locCount[home.loc]||0)+1;
    employees.push({ employee:name, loc:home.loc, homeStore:home.name,
      role:rate.role, roleCode:rate.code, isPrimaryRole:rate.isPrimary,
      schoolCalendar:(school && school!=='-')?school:null, skills });
  }
  const pulledLoc = Object.keys(locCount).sort((a,b)=>locCount[b]-locCount[a])[0] || null;
  const pulledStore = pulledLoc ? (employees.find(e=>e.loc===pulledLoc)||{}).homeStore || null : null;
  return { employees, jobs:[...jobSet].sort(), pulledLoc, pulledStore };
}

function parsePeopleSkillsWb(wb){
  return parsePeopleSkills(parseRaw(wb, wb.SheetNames[0]));
}

export { opsLocCell, parseXLDate, findCol, fc, fcx, parseNum, autoHdrRow, parseRaw, parsePct, parseProjectionsFile, applyProjectionsToTargets, sniffSheetType, detectType, parseLaborData, parseOpsData, parseOpsSalesData, parseCtrlData, parseWeatherData, parseTargets, parseMonthlyTargets, parseYearlyTargets, parseYearlyTargetsDetailed, parse3PeaksService, parse3PeaksSales, parseFOBData, parseRegisterAudit, parseShiftMgr, parseTrends, parseRecords, parseDARData, parsePMixData, validateTrend, autoDetectSheets, parseSalesLedger, parseDailyGlimpse, parseCashSheet, parseLaborExceptions, parseLaborExceptionsDetail, parseLifeLenzLabor, parseSMGVoicePDF, parseVoiceDaypartPDF, parseSMGFullScale, opsReportIsDaily, parseMbiLaborAnalysis, parseMbiLaborAnalysisWb, parsePeopleSkills, parsePeopleSkillsWb, parseSkillJobs, parseOrgStructure, classifyOrgStructureImport, parseOrgStructureCountDays, parseOrgStructureTaxRates, parseOrgStructureEmails, parseOrgStructureContacts, detectUberEatsPayoutSummaryWorkbook, detectUberEatsOrderDetailWorkbook, parseUberEatsPayoutSummary, parseUberEatsOrderDetail, detectTaxDetailsWorkbook, parseTaxDetails, detectDeliveryTransactionsWorkbook, parseDeliveryTransactions, detectDoorDashDetailedTransactionsWorkbook, detectDoorDashPayoutSummaryWorkbook, detectDoorDashSimplifiedTransactionsWorkbook, detectDoorDashErrorChargesWorkbook, parseDoorDashDetailedTransactions, parseDoorDashPayoutSummary, detectLifelenzEmployeeRosterManual, parseLifelenzEmployeeRosterManual, ROSTER_MANUAL_ALLOWED_HEADERS };
export { parseConversionEfficiencyPDF } from './conversion-efficiency.js';
export { parseOilEfficiencyPDF } from './oil-efficiency.js';
