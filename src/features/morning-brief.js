// @ts-nocheck
import * as React from 'react';
import { STORE_NAMES, sName, sNameC, DEFAULT_TARGETS, STORE_COORDS, INV_ORG_COORDS, EVENT_TYPES, whoRan, getStoreOrg, activeStoreLocs, activeStoreCount } from '../constants.js';
import { CONTACTS, STORE_STAFF, setLiveStoreStaff, setLiveContacts, getReportRecipients, seedGmAssignmentsFromStaff, setLiveGmAssignments, gmAssignments, whoIsGM } from '../engine/contact-directory.js';
import { dKey, addD } from '../utils/date.js';
import { supabase, loadLifeLenzShiftAssignments, withDarAutoFallback } from '../lib/supabase.js';
import { metricDaily, metricAvg, metricSeries, ensureLazyFill } from '../engine/metric-source.js';
import { autoFirstDaily } from '../engine/vs-ly.js';
import { lastClosedBusinessDay } from '../engine/swing-feed.js';
import { resolveLaborTarget } from '../engine/labor-basis.js';
import { DAYPART_SLOTS } from '../engine/labor-standard.js';
import { oepeSeconds, hourSlotLabel } from '../utils/oepe.js';
import { dedupeBriefFlags } from '../engine/alert-quality.js';
import { stationAvgSec, accumulateStation, newStationCell, DT_FIELDS } from '../engine/dt-station-math.js';
import { managersOnDuty, canRevealAttributedName } from '../engine/shift-roster.js';
import { classifyObviousPair } from '../engine/signal-registry.js';
import { buildLocationHierarchy, LocationSelector, locationSelectorLocs } from '../components/PanelControls.js';
import { printHtml } from '../utils/print-html.js';
import { fmtMoney, fmtCompact$ } from '../utils/fmt.js';
import { isBlankFobRow } from '../engine/fob-snapshots.js';

// Lazy, same established pattern as at-a-glance.js/record-day.js/dt-speedofservice.js (dispatch
// #130/#136) -- the ExportDropdown + its own small module graph only loads once a caller
// actually renders it, not on every MorningBriefPanel mount.
const LazyExportDropdown = React.lazy(() =>
  import('../views/store-dash.js').then(m => ({ default: m.ExportDropdown }))
);

// Column spec for the CSV/JSON export (standard ExportDropdown, replacing the old one-off
// "📤 Export Brief" raw-HTML-file download below) -- the same per-store metrics the printed
// report's own metricsHTML already surfaces, so the two outputs never disagree on what a
// store's numbers were.
const BRIEF_EXPORT_COLUMNS = [
  {key:'store',label:'Store'}, {key:'supervisor',label:'Supervisor'}, {key:'severity',label:'Severity'},
  {key:'flags',label:'Flags'}, {key:'sales',label:'Sales'}, {key:'projSales',label:'Projected'},
  {key:'vsProjPct',label:'vs Proj %'}, {key:'oepe',label:'OEPE (s)'}, {key:'kvst',label:'KVS (s)'},
  {key:'laborPct',label:'Labor %'},
];

const h = React.createElement;
const div    = (p, ...c) => h('div',    p, ...c);
const span   = (p, ...c) => h('span',  p, ...c);
const header = (p, ...c) => h('header', p, ...c);
const { useState: uSt, useEffect: uE, useMemo: uM, useRef: uR, useCallback: uCB } = React;

// ════════════════════════════════════════════════════════════════════════════════
// MORNING INTELLIGENCE BRIEF  —  Correlation Engine + Panel
// ════════════════════════════════════════════════════════════════════════════════

// ── Correlation rules engine ─────────────────────────────────────────────────
// Each rule: { id, name, category, description, evaluate(data) → {severity,headline,detail,action} | null }
const MORNING_RULES = [

  { id:'DRAWER_OPENS', name:'Cash Integrity Risk', category:'controls', icon:'💰',
    evaluate(d){
      const v=d.drawerOpens;
      if(v==null) return null;
      if(v>=10) return {severity:'RED',
        headline:`${v} drawer opens — HIGH cash integrity risk`,
        detail:`10+ drawer opens indicates either a severely untrained employee making repeated errors (leading to T-Reds, refunds, overrings) or an experienced employee actively gaming the register to remove excess cash. Either scenario requires immediate follow-up.`,
        action:`Pull register audit detail for this date. Identify the employee(s) with highest opens. Review corresponding T-Red After Total %, refunds, and manual overrings for the same shift.`};
      if(v>=5) return {severity:'AMBER',
        headline:`${v} drawer opens — elevated cash integrity risk`,
        detail:`5–9 drawer opens is above normal. Could be an inexperienced employee struggling with the register or an early pattern worth monitoring.`,
        action:`Review register activity log. Confirm with shift manager who was on register. Check for corresponding cash variance or overring activity.`};
      return null;
    }},

  { id:'REFUND_OVERRING', name:'Large Refund or Overring', category:'controls', icon:'🧾',
    dollars(d){ return Math.max(d.refundAmt||0, d.posOverAmt||d.manualRefAmt||0); },
    evaluate(d){
      const refund=d.refundAmt||0, over=d.posOverAmt||d.manualRefAmt||0;
      const maxV=Math.max(refund,over), isRef=refund>=over;
      // Owner feedback 2026-12-13: "we need to be more transparent on how many overrings or
      // refunds there were to equal that number" -- this $ figure is a daily SUM across
      // however many transactions, not one; appended only when a real count resolved (d.
      // refundCnt/d.posOverCnt, see their own comment at the `d` builder above), never a guess.
      const cnt = isRef ? d.refundCnt : d.posOverCnt;
      const cntNote = cnt!=null ? ` across ${cnt} transaction${cnt===1?'':'s'}` : '';
      if(maxV>=100) return {severity:'RED',
        headline:`${fmtMoney(maxV)} ${isRef?'refund':'overring'}${cntNote} — immediate investigation required`,
        detail:`Transactions of this size are almost never legitimate without manager authorization and documentation. This is a significant red flag for POS manipulation.`,
        action:`Pull the specific transaction record(s). Identify employee and MOD. Obtain explanation and documentation. Review video surveillance if available.`};
      if(maxV>=50) return {severity:'AMBER',
        headline:`${fmtMoney(maxV)} ${isRef?'refund':'overring'}${cntNote} — verify authorization`,
        detail:`Above the normal $50 threshold. Requires confirmation of proper manager authorization and a legitimate business reason.`,
        action:`Confirm transaction(s) were manager-approved and documented with reason.`};
      return null;
    }},

  { id:'TRED_SPIKE', name:'T-Red After Total Spike', category:'controls', icon:'🔴',
    evaluate(d){
      const usingA = !!d.tRedAPct;
      const v=d.tRedAPct||d.tRedBPct||0;
      if(v==null||v===0) return null;
      const pct=v>1?v:v*100; // normalize to %
      // Owner feedback 2026-12-13 ("the data is available for you to piece it together") --
      // same count-transparency fix as REFUND_OVERRING above: the rate alone doesn't say how
      // many actual T-Reds it represents. d.tRedACnt/d.tRedBCnt are real auto-sourced counts
      // (metric-source.js), appended only when one resolved for whichever side (A/B) drove `v`.
      const cnt = usingA ? d.tRedACnt : d.tRedBCnt;
      const cntNote = cnt!=null ? ` (${cnt} T-Red${cnt===1?'':'s'})` : '';
      if(pct>=3) return {severity:'RED',
        headline:`T-Red After Total at ${pct.toFixed(2)}%${cntNote} — controls concern`,
        detail:`T-Reds After Total represent voids after the Total button — a strong indicator of cash integrity issues. Rates above 3% warrant immediate review.`,
        action:`Review individual T-Red transactions. Cross-reference with drawer opens and cash O/S for the same shift.`};
      if(pct>=1.5) return {severity:'AMBER',
        headline:`T-Red After Total at ${pct.toFixed(2)}%${cntNote} — elevated`,
        detail:`Above normal range. Monitor for trend. Could indicate training issues or deliberate manipulation.`,
        action:`Review T-Red transactions and confirm with shift manager.`};
      return null;
    }},

  // Renamed 2026-12-15 (card 4, owner-approved plan): was "Sales/GC Divergence — Theft Signal". A label that
  // reads as an accusation must not sit in front of a GM or SM/AM/DM, so it now describes the pattern,
  // and `onlyRoles` (area_supervisor and up) keeps the flag itself off their screens -- see
  // visibleToViewer(). An explicit role-id list, NOT a level comparison: the `manager` role (the default
  // for every new sign-up) has level 3 in DEFAULT_ROLES, i.e. it would pass any "level <= 5" test.
  { id:'GC_SALES_DIVERGE', name:'Sales and guest count moving apart', onlyRoles:['area_supervisor','om','do','vp','owner','admin'], category:'controls', icon:'📉',
    evaluate(d){
      const {salesVsExp, gcVsExp} = d;
      if(salesVsExp==null||gcVsExp==null) return null;
      const diverge = gcVsExp - salesVsExp; // GC is up relative to sales
      if(salesVsExp < -5 && gcVsExp > -2 && diverge >= 8) {
        const sev = diverge >= 15 ? 'RED' : 'AMBER';
        return {severity: sev,
          headline:`Sales ${salesVsExp.toFixed(2)}% below projection but GC only ${gcVsExp>0?'+':''}${gcVsExp.toFixed(2)}% — ${diverge.toFixed(0)}pp divergence`,
          detail:`Normal operations show sales and guest counts move together. When sales drop significantly but guest counts hold, the average check has collapsed — a pattern consistent with systematic POS reductions (voids, refunds, discounts, comp meals) inflating the gap.`,
          action:`Immediately review POS reductions for this period: manual refunds, voids, discounts, and comp meals. Calculate if reduction totals are proportionate to the sales gap. This pattern requires prompt investigation.`};
      }
      return null;
    }},

  { id:'STAFFED_SLOW', name:'Manager Not Actively Managing Floor', category:'service', icon:'👔',
    evaluate(d){
      const {actVsNeed, oepe, oepeNorm, oepeWorstSlot} = d;
      if(actVsNeed==null||oepe==null||!oepeNorm) return null;
      const staffOk = Math.abs(actVsNeed) <= 2;
      const oepeHigh = oepe > oepeNorm * 1.15;
      if(!staffOk||!oepeHigh) return null;
      const pctOver = ((oepe/oepeNorm-1)*100).toFixed(2);
      const sev = oepe > oepeNorm * 1.30 ? 'RED' : 'AMBER';
      // Owner-requested 2026-11-11 messaging work -- "point out what hours or even quarter
      // hours had the biggest opportunity," not just the daily aggregate. Only ever ADDS detail
      // (never contradicts/replaces the daily figure above it) and is silently absent when no
      // DAR slot clears worstOepeSlot's minimum-sample guard, so a store with thin DAR coverage
      // still gets the unchanged daily-only finding rather than a misleadingly specific one.
      const slotNote = oepeWorstSlot
        ? ` Hardest hit: the ${oepeWorstSlot.label} hour (${Math.round(oepeWorstSlot.oepe)}s over ${oepeWorstSlot.trans} cars) — start coaching there.`
        : '';
      return {severity: sev,
        headline:`OEPE ${Math.round(oepe)}s (${pctOver}% above norm) with adequate staffing (${actVsNeed>0?'+':''}${actVsNeed} vs needed)`,
        detail:`Staffing is not the issue — the location has what it needs. High OEPE despite adequate staffing points to the manager on duty not actively managing the floor, not properly planning the shift, or not being present during peak periods. If this persists beyond one period, it escalates to a management performance concern.`,
        action:`On next visit: observe floor management presence during peak periods. Review shift planner execution. Coach MOD on floor management fundamentals and holding crew accountable to speed standards.${slotNote}`};
    }},

  { id:'STAFFED_NO_PARK', name:'Drive-Through Pull-Off Risk', category:'service', icon:'🚗',
    evaluate(d){
      const {actVsNeed, oepe, oepeNorm, dtPark} = d;
      if(actVsNeed==null||oepe==null||dtPark==null) return null;
      const staffOk = Math.abs(actVsNeed) <= 2;
      const oepeHigh = oepe > (oepeNorm||160) * 1.08;
      const parkLow = dtPark <= 5;
      if(!staffOk||!oepeHigh||!parkLow) return null;
      return {severity:'AMBER',
        headline:`OEPE ${Math.round(oepe)}s with DT Parked at ${(dtPark||0).toFixed(2)}% — manager not pulling cars`,
        detail:`Adequate staffing and high OEPE with near-zero DT Parking indicates the manager is not using the park position to manage drive-through clock times. Customers are likely pulling off rather than waiting, representing lost sales and potentially inflating speed numbers through attrition.`,
        action:`Coach MOD on proactive DT parking to prevent pull-offs and maintain flow. Review DT window positioning procedures during peak periods.`};
    }},

  { id:'TIMER_GAMING', name:'Timing Data Integrity Issue', category:'service', icon:'⏱',
    evaluate(d){
      const {kvst, oepe, oepeNorm} = d;
      if(!kvst||!oepe) return null;
      const kvsVeryLow = kvst < 40;
      const oepeHigh = oepe > (oepeNorm||160) * 1.08;
      const kvsModLow = kvst < 55;
      if(kvsVeryLow && oepeHigh) return {severity:'RED',
        headline:`KVS ${Math.round(kvst)}s but OEPE ${Math.round(oepe)}s — timing math doesn't add up`,
        detail:`If kitchen times were legitimate at ${Math.round(kvst)}s, OEPE should be significantly lower. These metrics are inconsistent. Two explanations: (1) Kitchen staff are serving orders before completion — "serving off" — which inflates KVS performance while OEPE suffers because food isn't actually ready. (2) There is a fundamental breakdown getting completed food to customers at the window. Either way, something is wrong.`,
        action:`Observe kitchen KVS compliance on next visit. Confirm employees are completing the full KVS sequence before serving. If serving off is occurring, address with crew and manager — this creates unreliable operational data and real service failure.`};
      if(kvsModLow && !oepeHigh) return {severity:'AMBER',
        headline:`KVS averaging ${Math.round(kvst)}s — unusually fast, verify accuracy`,
        detail:`Consistently low KVS times may indicate crew is completing the KVS sequence prematurely. Verify through observation.`,
        action:`Observe kitchen procedures on next visit. Confirm proper KVS sequencing and compliance.`};
      return null;
    }},

  { id:'KVS_USAGE_LOW', name:'Single-Side Kitchen Operation', category:'service', icon:'🍳',
    evaluate(d){
      const {kvsu, actVsNeed, oepe, oepeNorm} = d;
      if(kvsu==null||actVsNeed==null) return null;
      const kvsU = kvsu>1 ? kvsu : kvsu*100; // normalize to %
      const staffOk = actVsNeed >= -2; // not severely understaffed
      const kvsLow = kvsU < 20;
      const oepeHigh = oepe > (oepeNorm||160) * 1.08;
      if(!kvsLow||!staffOk||!oepeHigh) return null;
      return {severity:'AMBER',
        headline:`KVS usage ${(kvsU||0).toFixed(2)}% with adequate staffing and high OEPE`,
        detail:`Low KVS utilization during adequate staffing windows with elevated OEPE strongly suggests the manager is operating only one side of the kitchen. At this volume level, single-side kitchen operation is a major constraint on speed and is a correctable management issue.`,
        action:`Confirm with MOD: are both kitchen sides being utilized during peak periods? Coach on dual-side kitchen management standards. KVS dual-side utilization with adequate staffing should be non-negotiable.`};
    }},

  { id:'DAYPART_OEPE', name:'Evening/Late Night OEPE Driving Variance', category:'service', icon:'🌙',
    evaluate(d){
      const {periods} = d;
      if(!periods||periods.length < 2) return null;
      const morning = periods.filter(p=>p.period<=11).map(p=>p.oepe).filter(Boolean);
      const evening = periods.filter(p=>p.period>=17).map(p=>p.oepe).filter(Boolean);
      if(!morning.length||!evening.length) return null;
      const avgAM = morning.reduce((a,b)=>a+b,0)/morning.length;
      const avgPM = evening.reduce((a,b)=>a+b,0)/evening.length;
      const gap = avgPM - avgAM;
      if(gap >= 25) return {severity:'AMBER',
        headline:`Evening OEPE (${Math.round(avgPM)}s) is ${Math.round(gap)}s higher than morning (${Math.round(avgAM)}s)`,
        detail:`A significant daypart OEPE gap typically points to evening/late night opportunities — less oversight, less accountability. This is where easy improvements hide. Fixing one daypart can move storewide metrics meaningfully.`,
        action:`Focus next coaching session on evening shift management. Review MOD floor presence and crew accountability during PM periods. Often a structural shift management issue rather than a staffing issue.`};
      return null;
    }},

  { id:'CASH_OS', name:'Cash Over/Short Variance', category:'controls', icon:'💵',
    dollars(d){ return Math.abs(d.cashOSAmt||0); },
    evaluate(d){
      const v=d.cashOSAmt;
      if(v==null||v===0) return null;
      const abs = Math.abs(v);
      // Owner request 2026-11-09, prompted by a real "Today's One Thing" card: "make sure to
      // point out that End of Business Day is the first thing to verify has been completed,
      // first. Then follow with regular recommendations/suggestions." A cash variance pulled
      // before the register session has actually closed out can read as a real short/over when
      // it's just an unfinished day -- the EOD check comes first so nobody chases a number that
      // isn't final yet, exactly the same spirit as this app's own "watch for an in-progress day"
      // standing caution elsewhere (CLAUDE.md's business-day-boundary section).
      const eodCheck = `First, confirm End of Business Day has been completed in QSRSoft for this date — an unclosed register session can show a variance that isn't final yet. `;
      if(abs >= 20) return {severity: abs>=50?'RED':'AMBER',
        headline:`Cash O/S ${v<0?'short':'over'} by ${fmtMoney(abs)}`,
        detail:`${eodCheck}${abs>=50?'Significant cash variance warrants immediate investigation.':'Cash variance above normal threshold.'} ${v<0?'Cash shorts are more concerning than overs and should always be traced.':'Cash overs can indicate pricing errors or transaction manipulation.'}`,
        action:`${eodCheck}Then: reconcile drawer counts and identify the shift(s) with variance. Cross-reference with drawer opens and T-Red activity.`};
      return null;
    }},

  { id:'FOOD_COST_HIGH', name:'Food Cost Variance', category:'controls', icon:'🥩',
    evaluate(d){
      const raw = d.baseFoodPct;
      if(raw==null) return null;
      const pct = raw>1?raw:raw*100; // normalize to %
      if(pct>=33) return {severity:'RED',
        headline:`Base Food Cost ${pct.toFixed(2)}% — significantly above standard`,
        detail:`Base food cost above 33% indicates a serious variance from the McDonald's food cost model. Primary culprits: over-portioning, waste/spoilage, donation mis-recording, or food theft. This needs a waste log audit and portion observation before assuming supply-price movements are the cause.`,
        action:`Pull waste log for the period covered by this report. Conduct a portion audit on highest-cost items (beef, chicken). Verify donation log accuracy. Cross-reference with delivery invoices for any pricing anomalies.`};
      if(pct>=30) return {severity:'AMBER',
        headline:`Base Food Cost ${pct.toFixed(2)}% — above target, monitor closely`,
        detail:`Food cost is trending above the 30% target. Could be early waste or portioning drift. Worth verifying before it becomes a larger variance.`,
        action:`Review waste log trends. Spot-check portions on primary proteins during next visit.`};
      return null;
    }},

  { id:'SMG_OSAT_LOW', name:'Guest Satisfaction (OSAT)', category:'service', icon:'⭐',
    evaluate(d){
      const raw = d.smgOsat;
      if(raw==null) return null;
      const pct = raw>1?raw:raw*100; // normalize to %
      if(pct<65) return {severity:'RED',
        headline:`OSAT Top-2 ${pct.toFixed(2)}% (${d.smgMonth||'recent'}) — below standard`,
        detail:`OSAT below 65% is a leading indicator of guest experience failure. At this level, a meaningful portion of customers are actively dissatisfied — not just neutral. This correlates strongly with drive-through speed issues, service inconsistency, and staff attitude problems.`,
        action:`Pull SMG verbatim comments for this period. Identify the top recurring themes. Address directly in crew training and next 1:1 with the store manager. Review paired OEPE and service metrics for the same period.`};
      if(pct<72) return {severity:'AMBER',
        headline:`OSAT Top-2 ${pct.toFixed(2)}% (${d.smgMonth||'recent'}) — below comfort zone`,
        detail:`OSAT below 72% warrants attention. While not at a critical threshold, this is below where the district should be operating and typically reflects service inconsistencies that compound over time.`,
        action:`Review SMG verbatim comments. Coach store manager on the top 1-2 service themes. Confirm speed improvement initiatives are in place if OEPE is also elevated.`};
      return null;
    }},
];

// ── Compute 8-week rolling norms per store ───────────────────────────────────
// Auto-first fallback (data-integrity sweep signature #2): the 3-Peaks upload
// (peaksSvcRows) is preferred when present — store-specific precision the district-wide
// resolver doesn't have — but falls back to the shared resolver's 8-week average for a
// store that never uploads 3-Peaks at all. Previously that left oepeNorm/kvstNorm
// permanently null for such stores, silently disabling every correlation rule below that
// depends on them (they all early-return on `!oepeNorm`).
function computeStoreNorms(loc, ds){
  // peaksSvcRows is lazy-loaded (egress audit, 2026-11-20) -- the manual "3 Peaks" upload
  // stopped 2026-06-30, so this 8-week recency filter already returns empty against it today
  // regardless; trigger defensively so this starts working again on its own, with no further
  // code change, the day uploads resume.
  ensureLazyFill('peaksSvcRows');
  // Ends on the last CLOSED business day, not literal "now" (signature #4) — low-risk on an
  // 8-week average, but this feeds oepeNorm/kvstNorm that every correlation rule below
  // depends on, and a known-contaminated window left in place is how this recurs again.
  const lastClosedNorms = lastClosedBusinessDay();
  const cutoff = addD(lastClosedNorms,-55); // 8 weeks (56 inclusive days) back
  const range = {s:cutoff, e:lastClosedNorms};
  const peaks = (ds.peaksSvcRows||[]).filter(r=>String(r.loc)===String(loc)&&r.date>=cutoff&&r.date<=lastClosedNorms&&r.oepe>0);
  const labors = (ds.laborRows||[]).filter(r=>String(r.loc)===String(loc)&&r.date>=cutoff&&r.date<=lastClosedNorms&&r.sales>0);
  const avg = (arr,f) => arr.length ? arr.reduce((s,r)=>s+(r[f]||0),0)/arr.length : null;
  const gcSalesRatios = labors.filter(r=>r.sales>0&&r.gc>0).map(r=>r.gc/r.sales);
  const salesSeries = metricSeries(ds, loc, range, 'sales');
  const gcSeries = metricSeries(ds, loc, range, 'gc');
  const autoRatioKeys = Object.keys(gcSeries).filter(k=>gcSeries[k]>0&&salesSeries[k]>0);
  const autoRatios = autoRatioKeys.map(k=>gcSeries[k]/salesSeries[k]);
  return {
    oepeNorm: avg(peaks,'oepe') ?? metricAvg(ds, loc, range, 'oepe'),
    kvstNorm: avg(peaks.filter(r=>r.kvst>0),'kvst') ?? metricAvg(ds, loc, range, 'kvst'),
    gcSalesRatio: gcSalesRatios.length ? gcSalesRatios.reduce((a,b)=>a+b,0)/gcSalesRatios.length
                : (autoRatios.length ? autoRatios.reduce((a,b)=>a+b,0)/autoRatios.length : null),
  };
}

// Calendar-day difference between two dates, anchored to LOCAL MIDNIGHT on both sides before
// diffing — immune to one side carrying a time-of-day the other doesn't. Needed because the
// date-picker below sets a picked date to noon (`T12:00:00`) while row dates loaded from
// Supabase/IDB are midnight-anchored; diffing the raw Date objects mixes the two and corrupts
// a "within N calendar days" check (see `nearby`'s own fix comment).
const _calDayDiff = (a, b) => Math.round(
  (new Date(dKey(a) + 'T00:00:00') - new Date(dKey(b) + 'T00:00:00')) / 86400000
);

// ── Assemble one store's data for a target date ──────────────────────────────
function assembleBriefStoreData(loc, targetDate, ds, darByLoc, managersByLoc){
  const locStr = String(loc);
  const dk = dKey(targetDate);
  const sameDay = r => String(r.loc)===locStr && dKey(r.date)===dk;
  // Also allow ±1 CALENDAR day for data availability (e.g. a manual upload landing a day late).
  // ⚠️ Fixed 2026-11-21 (owner report: viewing "yesterday" in the brief showed actuals that were
  // really from 2 days ago). The old check compared raw millisecond gaps
  // (`Math.abs(r.date-targetDate)<2*86400000`) — despite this comment saying "±1 day," that
  // admits a full 2 CALENDAR days: every date picked via the <input type=date> below is set to
  // noon (`T12:00:00`), and a midnight-anchored row from 2 calendar days earlier sits only 36h
  // (1.5 days) from that noon target — comfortably under the old `<2 days` cutoff, so it matched
  // when it shouldn't have. `_calDayDiff` anchors both sides to local midnight first, making
  // this a true, timezone-safe ±1 CALENDAR day — matching what the comment always claimed.
  const nearby = r => String(r.loc)===locStr && Math.abs(_calDayDiff(r.date, targetDate))<=1;

  const labor  = (ds.laborRows||[]).find(sameDay) || (ds.laborRows||[]).find(nearby);
  const ctrl   = (ds.ctrlRows||[]).find(sameDay)  || (ds.ctrlRows||[]).find(nearby);
  // Email pipeline sources: Daily Glimpse + Cash Sheet.
  // Use parseInt loc comparison (QSRSoft may zero-pad: "0043701" vs "43701").
  // Use 7-day window: email files have no date in their filename so they get
  // the processing date, which may be 1-2 days after the actual report date.
  const locInt = parseInt(locStr, 10);
  // Card req-1797365100007 (e): this window was 7 days, so a store with no report for the day quietly borrowed
  // a different WEEK's Glimpse/Cash row (and its OEPE, KVS, parked %, sales) and the rules below flagged
  // it as today. Same +/-1 CALENDAR day as `nearby` above now: a late-landing processing date still
  // matches, a different week does not -- the value stays blank rather than borrowed.
  const eMatch = r => parseInt(r.loc, 10) === locInt && Math.abs(_calDayDiff(r.date, targetDate)) <= 1;
  const glimpse = (ds.glimpseRows||[]).filter(eMatch).sort((a,b)=>Math.abs(a.date-targetDate)-Math.abs(b.date-targetDate))[0] || null;
  const cash    = (ds.cashRows||[]).filter(eMatch).sort((a,b)=>Math.abs(a.date-targetDate)-Math.abs(b.date-targetDate))[0] || null;
  const peaks  = (ds.peaksSvcRows||[]).filter(r=>String(r.loc)===locStr&&Math.abs(_calDayDiff(r.date, targetDate))<=1);
  const norms  = computeStoreNorms(loc, ds);

  // Aggregate peaks to daily
  const avgPeaks = (f) => peaks.length ? peaks.map(r=>r[f]||0).filter(v=>v>0).reduce((a,b)=>a+b,0)/Math.max(1,peaks.filter(r=>(r[f]||0)>0).length) : null;
  const oepe = avgPeaks('oepe');
  const kvst = avgPeaks('kvst');
  const _kvsuRaw = avgPeaks('kvsu');
  const kvsu = _kvsuRaw==null?null:(_kvsuRaw<=1?_kvsuRaw*100:_kvsuRaw);
  const _parkRaw = avgPeaks('park');
  const dtPark = _parkRaw==null?null:(_parkRaw<=1?Math.round(_parkRaw*1000)/10:_parkRaw);

  // qsr_daily_activity aggregates for this store (keyed by unpadded loc)
  const dar = darByLoc?.[locStr] || null;
  // DAR-derived actVsNeed and DT serve time (fallback when labor/3Peaks not uploaded)
  const darActVsNeed = dar && dar.needed > 0 ? +(dar.punched - dar.needed).toFixed(1) : null;
  // Card req-1797365100007 (f): the DAR day OEPE is the dt-sos figure (dt-station-math.js), not the old
  // Σdt_untilserve/Σcars ratio (which still carried parked time and so read high against dt-sos). Falls back
  // to that raw ratio only for a hand-built `dar` with no finished `.oepe`.
  const darOepe      = dar && dar.oepe > 0 ? Math.round(dar.oepe)
                     : (dar && dar.oepe === undefined && dar.dtCnt > 0 ? +(dar.dtTime / dar.dtCnt / 1000).toFixed(0) : null);

  const darSales = dar ? dar.sales : null;
  const darProjSales = dar ? dar.projSales : null;

  // ── Owner-caught 2026-11-05 (real data-accuracy bug): every field below used to check the
  // MANUAL Labor/Controls upload FIRST, falling back to the auto DAR/emailed streams only when
  // no manual row existed -- the reverse of this app's standing "auto/emailed-first,
  // freshest-wins" rule (CLAUDE.md Dev Rules: manual uploads are last-resort fill only, never
  // override a fresher automated value for the same store/date). Fixed by routing each field
  // through metricDaily() (src/engine/metric-source.js, the shared auto-first resolver this
  // same function already used for drawerOpens/tRedAPct/tRedBPct/oepe/kvst below) FIRST, with
  // the manual value -- and any source metric-source.js's own registry doesn't yet know about
  // for this key (glimpse/cash's gc/sales fields, labor's pre-combined refundAmt) -- kept only
  // as a LAST-resort fallback. Resolved once here and reused below (salesVsExp/gcVsExp/
  // vsLYSales/vsLYGC used to each re-derive their own, separately-buggy manual-first chain for
  // the exact same numbers).
  const resolvedSales = metricDaily(ds, loc, targetDate, 'sales')
    ?? (glimpse?.allNetSales>0 ? glimpse.allNetSales : (cash?.allNetSales>0 ? cash.allNetSales : (darSales>0 ? darSales : (labor?.sales>0 ? labor.sales : null))));
  const resolvedGC = metricDaily(ds, loc, targetDate, 'gc')
    ?? (labor?.actualGC>0 ? labor.actualGC : (cash?.gc>0 ? cash.gc : null));

  const salesVsExp = (()=>{
   const _p=labor?.projSales>0?labor.projSales:darProjSales||
     (()=>{const _t=typeof DEFAULT_TARGETS!=='undefined'?DEFAULT_TARGETS[locStr]:null;
           // #194: tMayProj dropped -- zero writers anywhere in src/ (confirmed by grep),
           // same dead-fallback shape as tQSRSoftProj's retirement in this same issue.
           const _m=_t?.tJuneProj||_t?.tOperatorProj||0;
           return _m>0?Math.round(_m/30):0;})();
   const _s=resolvedSales;
   return _p>0&&_s>0?(((_s-_p)/_p)*100):null;
 })();
  const expGC = (norms.gcSalesRatio && resolvedSales) ? resolvedSales*norms.gcSalesRatio : null;
  const gcVsExp = (expGC && resolvedGC) ? ((resolvedGC-expGC)/expGC*100) : null;

  // LY comparison: same auto-first resolution as the current-side fields above (data-integrity
  // sweep signature #2 — this previously only checked laborRows for the LY side, so vs-LY was
  // blank on any historical date only the auto DAR covered, even when today's side had real
  // data).
  const lyTarget = new Date(targetDate);
  lyTarget.setFullYear(lyTarget.getFullYear()-1);
  const lyDk = dKey(lyTarget);
  // Same ±1-CALENDAR-day fallback as `nearby` above, same fix (was ±2 calendar days via raw ms
  // arithmetic against a noon-anchored lyTarget) — this is the LY-side mirror of that bug.
  const lyLabor = (ds.laborRows||[]).find(r=>String(r.loc)===locStr&&dKey(r.date)===lyDk)
               ||(ds.laborRows||[]).find(r=>String(r.loc)===locStr&&Math.abs(_calDayDiff(r.date, lyTarget))<=1);
  const dkTarget = dKey(targetDate);
  const { lyByDate: lySalesByDate } = autoFirstDaily(ds, loc, {s:targetDate,e:targetDate}, 'sales');
  const { lyByDate: lyGCByDate }    = autoFirstDaily(ds, loc, {s:targetDate,e:targetDate}, 'gc');
  const lySales = lyLabor?.sales>0 ? lyLabor.sales : (lySalesByDate[dkTarget] ?? null);
  const lyGC    = lyLabor?.gc>0    ? lyLabor.gc    : (lyGCByDate[dkTarget] ?? null);
  const vsLYSales = (resolvedSales&&lySales) ? ((resolvedSales-lySales)/lySales*100) : null;
  const vsLYGC    = (resolvedGC&&lyGC)       ? ((resolvedGC-lyGC)/lyGC*100)          : null;

  // FOB: most recent entry for this store within 35 days (monthly cadence)
  const fobSorted = (ds.fobRows||[])
    .filter(r=>String(r.loc)===locStr && r.date && !isBlankFobRow(r) && Math.abs(r.date-targetDate)<35*86400000)
    .sort((a,b)=>Math.abs(a.date-targetDate)-Math.abs(b.date-targetDate));
  const fob = fobSorted[0]||null;

  // SMG FullScale: most recent month's score for this store
  const smgFs = (ds.smgFullscale||[])
    .filter(r=>String(r.loc)===locStr)
    .sort((a,b)=>b.year!==a.year?b.year-a.year:b.month-a.month)[0]||null;

  return {
    loc, name: sName(loc),
    // #363 — was a stale hardcoded SUPERVISOR_PATCHES map (short last names, several locs
    // wrong vs the live org — e.g. it had '43701' under 'Podroza' where the live
    // DEF_SETTINGS.supervisorGroups has it under 'Brad Denley'). whoRan is the same
    // effective-dated live source patch-heatmap.js's patchByLoc and pipeline.js's sup field
    // already read.
    supervisor: whoRan(loc, targetDate)||'Unknown',
    hasData: !!(labor||ctrl||glimpse||cash||peaks.length||dar),
    // Labor fields — auto DAR/emailed streams first; manual Labor/Controls uploads are
    // last-resort fill only, matching this app's standing auto-first rule (see the
    // resolvedSales/resolvedGC comment above for the full fix writeup).
    sales:      resolvedSales,
    projSales: (()=>{
      if(labor?.projSales>0) return labor.projSales;
      if(darProjSales>0) return darProjSales;
      const tgt = typeof DEFAULT_TARGETS!=='undefined' ? DEFAULT_TARGETS[locStr] : null;
      // #194: tMayProj dropped -- zero writers anywhere in src/ (confirmed by grep), same
      // dead-fallback shape as tQSRSoftProj's retirement in this same issue.
      const monthly = tgt?.tJuneProj || tgt?.tOperatorProj || 0;
      return monthly>0 ? Math.round(monthly/30) : null;
    })(),
    gc:         resolvedGC,
    tpph:       metricDaily(ds, loc, targetDate, 'tpph')
                ?? (DEFAULT_TARGETS[locStr]?.tJuneTpph>0 ? DEFAULT_TARGETS[locStr].tJuneTpph : null),
    laborPct:   metricDaily(ds, loc, targetDate, 'laborPct')
                ?? (resolveLaborTarget(DEFAULT_TARGETS[locStr]) || null),
    actVsNeed:  metricDaily(ds, loc, targetDate, 'actVsNeed')
                ?? darActVsNeed
                ?? (labor?.actVsNeed != null ? labor.actVsNeed : null),
    salesVsExp, gcVsExp, vsLYSales, vsLYGC,
    // Controls fields — auto (opsCashRows)/emailed (glimpse/cash) streams first, same auto-first
    // rule, via metric-source.js's own registry order (already correct there -- the bug was
    // this file reading raw ctrl?.x ahead of it, not the registry itself). T-Reds/drawerOpens
    // already followed this pattern (2026-08-04 fix); posOverAmt/refundAmt/cashOSAmt did not.
    drawerOpens:  metricDaily(ds, loc, targetDate, 'drawerOpens'),
    posOverAmt:   metricDaily(ds, loc, targetDate, 'posOverAmt'),
    // posOverCnt/refundCnt (owner feedback 2026-12-13: "we reference large overring or refund
    // often. Whereas when I checked the dollar amount is accurate, we need to be more
    // transparent on how many overrings or refunds there were to equal that number. The data is
    // available for you to piece it together.") -- real auto-sourced counts (metric-source.js's
    // own posOverCnt/cashRefCnt/cashlessRefCnt chains, already read elsewhere, e.g. forecast.js),
    // not a guess. Null when the underlying stream has no count for this day, exactly like every
    // other optional field here -- REFUND_OVERRING's own null-guard below never fabricates one.
    posOverCnt:   metricDaily(ds, loc, targetDate, 'posOverCnt'),
    refundCnt:    (()=>{
      const cashRefCnt = metricDaily(ds, loc, targetDate, 'cashRefCnt');
      const cashlessRefCnt = metricDaily(ds, loc, targetDate, 'cashlessRefCnt');
      if (cashRefCnt != null || cashlessRefCnt != null) return (cashRefCnt||0) + (cashlessRefCnt||0);
      return null;
    })(),
    manualRefAmt: ctrl?.manualRefAmt||null,
    refundAmt:    (()=>{
      const cashRef = metricDaily(ds, loc, targetDate, 'cashRefAmt');
      const cashlessRef = metricDaily(ds, loc, targetDate, 'cashlessRefAmt');
      if (cashRef != null || cashlessRef != null) return (cashRef||0) + (cashlessRef||0);
      // ctrl.refundAmt is a pre-combined manual field metric-source.js doesn't register under
      // this key at all -- kept as a last-resort fallback, not removed.
      return ctrl?.refundAmt != null ? ctrl.refundAmt : null;
    })(),
    tRedAPct:     metricDaily(ds, loc, targetDate, 'tRedAPct'),
    tRedBPct:     metricDaily(ds, loc, targetDate, 'tRedBPct'),
    // tRedACnt/tRedBCnt -- same transparency fix as posOverCnt/refundCnt above, for TRED_SPIKE's
    // own rate-only headline (metric-source.js already carries these counts; TRED_SPIKE just
    // never read them until now).
    tRedACnt:     metricDaily(ds, loc, targetDate, 'tRedACnt'),
    tRedBCnt:     metricDaily(ds, loc, targetDate, 'tRedBCnt'),
    cashOSAmt:    metricDaily(ds, loc, targetDate, 'cashOSAmt'),
    // Service fields — 3 Peaks first, then Daily Glimpse (daily aggregate), then DAR-derived,
    // then the shared resolver as a final fallback (data-integrity sweep signature #2 — this
    // never read opsServiceRows/opsRows at all, so a store covered only by those went blank).
    // Auto/DAR first (the same figure the DT Speed of Service report and the Service tile read), then the
    // shared resolver, then the emailed Glimpse snapshot, and only last the manual 3-Peaks average -- which
    // is also required to be a real positive value: avgPeaks() used to return a hard 0 when every row for the
    // window carried oepe 0, and `oepe ?? ...` kept it, so a store with no real feed showed "OEPE 0s".
    oepe: (darOepe > 0 ? darOepe : null) ?? (metricDaily(ds, loc, targetDate, 'oepe') > 0 ? metricDaily(ds, loc, targetDate, 'oepe') : null)
          ?? (glimpse?.oepe > 0 ? glimpse.oepe : null) ?? (oepe > 0 ? oepe : null),
    kvst: kvst ?? (glimpse?.kvst > 0 ? glimpse.kvst : metricDaily(ds, loc, targetDate, 'kvst')),
    kvsu: kvsu ?? (()=>{const v=metricDaily(ds, loc, targetDate, 'kvsHealthy'); return v==null?null:(v<=1?v*100:v);})(),
    dtPark: dtPark ?? (glimpse?.parkedPct > 0 ? Math.round(glimpse.parkedPct * 1000) / 10
      : (()=>{const v=metricDaily(ds, loc, targetDate, 'park'); return v==null?null:(v<=1?Math.round(v*1000)/10:v);})()),
    oepeNorm: norms.oepeNorm,
    kvstNorm: norms.kvstNorm,
    // Daypart data
    periods: peaks.map(r=>({period: r.date instanceof Date ? r.date.getHours() : 12, oepe:r.oepe, kvst:r.kvst})),
    // Which real DAR hour_slot drove today's OEPE hardest -- owner-requested 2026-11-11.
    // dar-sourced only (the one source this function has at per-slot grain); null when no DAR
    // row exists for this store/date or no slot clears the minimum-sample guard.
    oepeWorstSlot: dar ? worstOepeSlot(dar) : null,
    // Every manager-tier employee scheduled this store/date -- "list out all managers present
    // every time" (owner, 2026-11-11). Unmasked here (the underlying schedule data is already
    // fully open, dispatch #125) -- UI-layer masking (canRevealAttributedName) is applied at
    // render time against the VIEWER's role, never baked into this engine data.
    managersOnDuty: managersByLoc?.[String(loc)] || [],
    // FOB / Food Cost (monthly cadence)
    baseFoodPct: fob?.baseFoodPct||null,
    totFoodPct:  fob?.pLFoodPct||null,
    fobMonth:    fob ? `${fob.date?.toLocaleDateString('en-US',{month:'short',year:'numeric'})||''}` : null,
    // SMG FullScale (most recent month)
    smgOsat:     smgFs?.osatTop2||null,
    smgMonth:    smgFs ? new Date(smgFs.year,smgFs.month-1).toLocaleDateString('en-US',{month:'short',year:'numeric'}) : null,
    // Data coverage
    hasLabor:   !!labor,
    hasCtrl:    !!ctrl,
    hasPeaks:   peaks.length > 0,
    hasGlimpse: !!glimpse,
    hasCash:    !!cash,
    hasFOB:     !!fob,
    hasSMG:     !!smgFs,
  };
}

// ── Run correlation rules against one store's assembled data ─────────────────
// A rule may carry `onlyRoles` (e.g. GC_SALES_DIVERGE: area_supervisor and up). `viewerRoleId`
// undefined means "no viewer given" (tests, headless callers) and keeps every rule; a viewer who IS
// given but whose role is unknown or sits below the level is denied -- fail closed, same direction as
// hasPermission().
function visibleToViewer(rule, viewerRoleId){
  if(!rule.onlyRoles || viewerRoleId===undefined) return true;
  return rule.onlyRoles.includes(viewerRoleId);
}
function evaluateStoreCorrelations(data, viewerRoleId){
  const flags = MORNING_RULES.filter(rule=>visibleToViewer(rule, viewerRoleId)).map(rule=>{
    try{
      const r = rule.evaluate(data);
      return r ? {...r, id:rule.id, name:rule.name, icon:rule.icon, category:rule.category, dollars: rule.dollars ? rule.dollars(data) : 0} : null;
    }
    catch(e){ return null; }
  }).filter(Boolean);
  // Card req-1797365100007 (a): one flag per root cause per store -- the same cause map and winner rule the
  // Needs You Today feed uses (engine/alert-quality.js), so a drawer-open spike, a T-Red spike and a large
  // refund on one store read as ONE register-activity flag, not three.
  return dedupeBriefFlags(flags);
}

// ── Compute full district morning brief ──────────────────────────────────────
function computeMorningBrief(ds, targetDate, darByLoc, managersByLoc, scopeLocs, viewerRoleId){
  // ds is null for one render on fresh app load (App.js's useState(null), before IDB/cloud
  // hydration resolves) -- every read below assumes ds ITSELF is truthy (ds.laborRows||[]),
  // so a caller that renders before hydration (e.g. Curated Home set as the default landing
  // panel, task #68) throws "Cannot read properties of null (reading 'laborRows')" on that
  // first pass. Default to {} here, once, rather than null-guarding every read site.
  ds = ds || {};
  // `scopeLocs` (owner ask, 2026-12-14: "should it drive off of the selection on the top nav
  // bar... should arrive off of the role gating") -- OPTIONAL and additive. Every existing
  // caller that omits it (tests, CuratedHomePanel) gets the exact same behavior as before: every
  // store in STORE_NAMES. A caller that passes it (MorningBriefPanel below, once App.js hands it
  // a real role+locScope-scoped loc list) gets a brief genuinely built over just those stores --
  // undefined means "no scope given", an explicit [] means "zero stores in scope", which stays
  // zero rather than silently falling back to everything (a real, valid state: a role whose
  // accessible_locs or current patch selection matches no store).
  const baseLocs = scopeLocs ? scopeLocs.map(String) : activeStoreLocs();
  const stores = baseLocs.filter(loc=>STORE_NAMES[loc]).map(loc=>{
    const data = assembleBriefStoreData(loc, targetDate, ds, darByLoc, managersByLoc);
    const flags = evaluateStoreCorrelations(data, viewerRoleId);
    const severity = flags.some(f=>f.severity==='RED') ? 'RED'
                   : flags.some(f=>f.severity==='AMBER') ? 'AMBER'
                   : data.hasData ? 'GREEN' : 'NODATA';
    return {...data, flags, severity,
      priorityScore: (flags.filter(f=>f.severity==='RED').length*10)
                   + (flags.filter(f=>f.severity==='AMBER').length*3)
                   + (severity==='NODATA'?0:1)};
  }).sort((a,b)=>b.priorityScore-a.priorityScore);
  return {
    date: targetDate,
    generatedAt: new Date(),
    stores,
    summary:{
      red:   stores.filter(s=>s.severity==='RED').length,
      amber: stores.filter(s=>s.severity==='AMBER').length,
      green: stores.filter(s=>s.severity==='GREEN').length,
      noData:stores.filter(s=>s.severity==='NODATA').length,
      totalFlags: stores.reduce((s,st)=>s+st.flags.length,0),
    }
  };
}

// ── Helper: get latest date that has any brief data ──────────────────────────
// #GC_SALES_DIVERGE backlog item, 2026-09-08 — this previously fell back to `new Date()`
// (literal right-now) whenever none of laborRows/ctrlRows/peaksSvcRows had a date, which is
// exactly the cloud-only-device case: no manual upload that day means an empty allDates, so
// the brief silently rendered for the still-filling business day instead of the last closed
// one. Two fixes: (1) also look at ds.qsrActSummaryRows (the auto DAR rollup, already loaded
// for darByLoc's own live query) so a cloud-only device finds its real latest date instead of
// falling through to "now"; (2) clamp the result to lastClosedBusinessDay() so an in-progress
// date can never be selected even if a manual row happens to exist for today (e.g. a same-day
// Controls entry) — same 4am-ABC-cutover logic CLAUDE.md's business-day rule requires for any
// trailing window, reused rather than re-derived (src/utils/date.js, re-exported here via
// engine/swing-feed.js).
function getLatestBriefDate(ds){
  // ds can be null on the same cold-mount window computeMorningBrief guards against above (a
  // direct ?panel=curated-home deep link, before App.js's data hydration finishes) -- this is
  // called first (CuratedHomePanel's useState initializer), so it needs its own guard rather
  // than relying on computeMorningBrief's.
  ds = ds || {};
  const allDates = [
    ...(ds.laborRows||[]).map(r=>r.date),
    ...(ds.ctrlRows||[]).map(r=>r.date),
    ...(ds.peaksSvcRows||[]).map(r=>r.date),
    ...(ds.qsrActSummaryRows||[]).map(r=>r.date),
  ].filter(Boolean);
  const closed = lastClosedBusinessDay();
  if(!allDates.length) return closed;
  const latest = new Date(Math.max(...allDates.map(d=>d instanceof Date?d:new Date(d))));
  return latest > closed ? closed : latest;
}

// ── Severity helpers ─────────────────────────────────────────────────────────
const SCOLOR = {RED:'#ef4444',AMBER:'#f59e0b',GREEN:'#10b981',NODATA:'#4a6080'};
const SBG    = {RED:'rgba(239,68,68,.08)',AMBER:'rgba(245,158,11,.07)',GREEN:'rgba(16,185,129,.06)',NODATA:'var(--surf2)'};
const SBDR   = {RED:'rgba(239,68,68,.3)',AMBER:'rgba(245,158,11,.25)',GREEN:'rgba(16,185,129,.2)',NODATA:'var(--bdr)'};

// ── StoreBriefCard component ─────────────────────────────────────────────────
function StoreBriefCard({store, expanded, setExpanded, effectiveRole}){
  const isOpen = expanded === store.loc;
  const {severity, flags, name, supervisor, hasData,
         sales, projSales, gc, oepe, oepeNorm, drawerOpens,
         actVsNeed, tpph, laborPct, kvst, dtPark,
         baseFoodPct, totFoodPct, fobMonth, smgOsat, smgMonth,
         vsLYSales, vsLYGC, managersOnDuty: managers} = store;
  const c = SCOLOR[severity], bg = SBG[severity], bdr = SBDR[severity];

  return h('div',{
    key:store.loc,
    style:{background:bg,border:`1px solid ${bdr}`,borderRadius:'10px',
           marginBottom:'8px',overflow:'hidden',transition:'all .2s'}},

    // ── Card header (always visible) ──────────────────────────────────────
    h('div',{
      style:{padding:'12px 14px',cursor:'pointer',display:'flex',alignItems:'flex-start',gap:'10px'},
      onClick:()=>setExpanded(isOpen?null:store.loc)},

      // Severity badge
      h('div',{style:{
        width:'32px',height:'32px',borderRadius:'50%',background:c,flexShrink:0,
        display:'flex',alignItems:'center',justifyContent:'center',
        fontSize:'12px',color:'white',fontWeight:800,marginTop:'1px'}},
        severity==='RED'?'!!':severity==='AMBER'?'!':severity==='GREEN'?'✓':'?'),

      // Store info
      h('div',{style:{flex:1,minWidth:0}},
        h('div',{style:{display:'flex',alignItems:'center',gap:'6px',flexWrap:'wrap',marginBottom:'3px'}},
          h('span',{style:{fontWeight:700,fontSize:'13px',color:'var(--text,#111827)'}},name),
          h('span',{style:{fontSize:'10px',color:'var(--text3,#6b7280)',background:'rgba(128,128,128,.1)',
                           borderRadius:'4px',padding:'1px 6px'}},supervisor),
          !hasData&&h('span',{style:{fontSize:'10px',color:'var(--text3,#9ca3af)',fontStyle:'italic'}},'no data'),
        ),
        flags.length>0
          ? h('div',{style:{display:'flex',flexWrap:'wrap',gap:'4px',marginTop:'4px'}},
              flags.slice(0,3).map(f=>
                h('span',{key:f.id,style:{
                  fontSize:'10px',fontWeight:600,padding:'2px 7px',borderRadius:'99px',
                  background:f.severity==='RED'?'rgba(239,68,68,.15)':'rgba(245,158,11,.15)',
                  border:`1px solid ${f.severity==='RED'?'rgba(239,68,68,.3)':'rgba(245,158,11,.3)'}`,
                  color:SCOLOR[f.severity]}},
                  f.icon+' '+f.name)),
              flags.length>3&&h('span',{style:{fontSize:'10px',color:'#4a6080',padding:'2px 7px'}},
                `+${flags.length-3} more`)
            )
          : hasData&&h('div',{style:{fontSize:'11px',color:'var(--green,#059669)',marginTop:'2px'}},'✓ No flags — all metrics within range'),
      ),

      // Quick metrics strip
      h('div',{style:{display:'flex',gap:'8px',flexShrink:0,alignItems:'flex-start'}},
        sales!=null&&h('div',{style:{textAlign:'right'}},
          h('div',{style:{fontFamily:'monospace',fontSize:'11px',fontWeight:700,
                          color:projSales&&sales<projSales*0.95?'#ef4444':projSales&&sales<projSales?'#f59e0b':'#10b981'}},
            fmtCompact$(sales)),
          h('div',{style:{fontSize:'9px',color:'#4a6080'}},'sales')),
        oepe!=null&&h('div',{style:{textAlign:'right'}},
          h('div',{style:{fontFamily:'monospace',fontSize:'11px',fontWeight:700,
                          color:oepeNorm&&oepe>oepeNorm*1.15?'#ef4444':oepeNorm&&oepe>oepeNorm*1.05?'#f59e0b':'#10b981'}},
            oepe.toFixed(0)+'s'),
          h('div',{style:{fontSize:'9px',color:'#4a6080'}},'OEPE')),
        drawerOpens!=null&&h('div',{style:{textAlign:'right'}},
          h('div',{style:{fontFamily:'monospace',fontSize:'11px',fontWeight:700,
                          color:drawerOpens>=10?'#ef4444':drawerOpens>=5?'#f59e0b':'#10b981'}},
            drawerOpens.toFixed(0)),
          h('div',{style:{fontSize:'9px',color:'#4a6080'}},'D.Opens')),
        h('div',{style:{fontSize:'14px',color:'#4a6080',marginTop:'6px',transition:'transform .2s',
                         transform:isOpen?'rotate(180deg)':'rotate(0deg)'}},'▾')
      ),
    ),

    // ── Expanded detail ────────────────────────────────────────────────────
    isOpen && h('div',{style:{borderTop:`1px solid ${bdr}`,padding:'14px'}},
      // All flags expanded
      flags.length>0 && h('div',{style:{marginBottom:'14px'}},
        flags.map(f=>
          h('div',{key:f.id,
            style:{background:f.severity==='RED'?'rgba(239,68,68,.07)':'rgba(245,158,11,.06)',
                   border:`1px solid ${f.severity==='RED'?'rgba(239,68,68,.2)':'rgba(245,158,11,.2)'}`,
                   borderRadius:'8px',padding:'12px 14px',marginBottom:'8px'}},
            h('div',{style:{fontWeight:700,fontSize:'12px',color:SCOLOR[f.severity],marginBottom:'6px'}},
              f.icon+' '+f.name+' — '+f.headline),
            h('p',{style:{fontSize:'12px',color:'var(--text,#374151)',lineHeight:'1.7',marginBottom:'8px'}},f.detail),
            h('div',{style:{fontSize:'11px',fontWeight:600,color:'var(--text,#1f2937)',
                            borderLeft:'2px solid '+SCOLOR[f.severity],paddingLeft:'8px',lineHeight:'1.6'}},
              '→ '+f.action),
            f.merged&&f.merged.length>0&&h('div',{'data-testid':'brief-merged',style:{fontSize:'10px',color:'var(--text3,#6b7280)',marginTop:'6px'}},
              'Same cause, also flagged: '+f.merged.map(m=>m.name).join(', ')),
          ))
      ),
      // Managers on duty -- owner-requested 2026-11-11 ("list out all managers present every
      // time... will help users and leaders identify the real people... to address findings
      // with"). Shown regardless of whether any flag fired, same as the metrics grid below.
      // Masked per-entry (canRevealAttributedName) rather than per-card: a GM's own entry stays
      // masked from their own subordinate even if a Shift Manager's entry on the same card is
      // revealed to that same viewer, since the rule is about the NAMED person's rung, not the
      // card's severity.
      managers&&managers.length>0 && h('div',{style:{marginBottom:'14px'}},
        h('div',{style:{fontSize:'10px',fontWeight:700,color:'var(--text3,#6b7280)',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:'6px'}},
          '👔 Managers On Duty'),
        h('div',{style:{display:'flex',flexWrap:'wrap',gap:'6px'}},
          managers.map((m,i)=>{
            const revealed = canRevealAttributedName(m.jobTitle, effectiveRole);
            return h('span',{key:i,style:{
              fontSize:'11px',padding:'3px 9px',borderRadius:'99px',background:'var(--surf2)',
              border:'1px solid var(--bdr)',color:'var(--text,#374151)'}},
              revealed ? (m.name+' · '+m.jobTitle) : m.jobTitle);
          })
        )
      ),
      // Key metrics detail grid
      h('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(100px,1fr))',gap:'7px'}},
        [
          ['Sales',  sales!=null?fmtCompact$(sales):'—'],
          ['Projected',projSales!=null?fmtCompact$(projSales):'—'],
          ['vs Proj', store.salesVsExp!=null?(store.salesVsExp>0?'+':'')+store.salesVsExp.toFixed(2)+'%':'—',
            store.salesVsExp!=null?(store.salesVsExp>-3?'#10b981':store.salesVsExp>-8?'#f59e0b':'#ef4444'):null],
          ['GC',     gc!=null?gc.toFixed(0):'—'],
          ...(vsLYSales!=null?[['vs LY Sales',(vsLYSales>0?'+':'')+vsLYSales.toFixed(2)+'%',
            vsLYSales>=0?'#10b981':vsLYSales>=-5?'#f59e0b':'#ef4444']]:[]),
          ...(vsLYGC!=null?[['vs LY GC',(vsLYGC>0?'+':'')+vsLYGC.toFixed(2)+'%',
            vsLYGC>=0?'#10b981':vsLYGC>=-5?'#f59e0b':'#ef4444']]:[]),
          ['OEPE',   oepe!=null?oepe.toFixed(0)+'s':'—', oepeNorm&&oepe?oepe>oepeNorm*1.15?'#ef4444':oepe>oepeNorm*1.05?'#f59e0b':'#10b981':null],
          ['OEPE Norm',oepeNorm!=null?oepeNorm.toFixed(0)+'s':'—'],
          ['KVS',    kvst!=null?kvst.toFixed(0)+'s':'—'],
          ['DT Parked',dtPark!=null?dtPark.toFixed(2)+'%':'—'],
          ['Act vs Need',actVsNeed!=null?(actVsNeed>0?'+':'')+actVsNeed.toFixed(1):'—',
            actVsNeed!=null?(Math.abs(actVsNeed)<=2?'#10b981':Math.abs(actVsNeed)<=4?'#f59e0b':'#ef4444'):null],
          ['TPPH',   tpph!=null?tpph.toFixed(1):'—'],
          ['Labor%', laborPct!=null?((laborPct>1?laborPct:laborPct*100).toFixed(2))+'%':'—'],
          ['Drawer Opens',drawerOpens!=null?drawerOpens.toFixed(0):'—',
            drawerOpens!=null?(drawerOpens<5?'#10b981':drawerOpens<10?'#f59e0b':'#ef4444'):null],
          ...(baseFoodPct!=null?[
            ['Base Food%', ((baseFoodPct>1?baseFoodPct:baseFoodPct*100).toFixed(2))+'%'+(fobMonth?' '+fobMonth:''),
              (()=>{const p=baseFoodPct>1?baseFoodPct:baseFoodPct*100;return p>=33?'#ef4444':p>=30?'#f59e0b':'#10b981';})()],
          ]:[]),
          ...(totFoodPct!=null?[
            ['Tot Food%', ((totFoodPct>1?totFoodPct:totFoodPct*100).toFixed(2))+'%',
              (()=>{const p=totFoodPct>1?totFoodPct:totFoodPct*100;return p>=35?'#ef4444':p>=32?'#f59e0b':'#10b981';})()],
          ]:[]),
          ...(smgOsat!=null?[
            ['OSAT'+(smgMonth?' '+smgMonth:''), ((smgOsat>1?smgOsat:smgOsat*100).toFixed(2))+'%',
              (()=>{const p=smgOsat>1?smgOsat:smgOsat*100;return p<65?'#ef4444':p<72?'#f59e0b':'#10b981';})()],
          ]:[]),
        ].map(([lbl,val,clr])=>
          h('div',{style:{background:'var(--surf2)',borderRadius:'6px',padding:'8px 10px',textAlign:'center'}},
            h('div',{style:{fontFamily:'monospace',fontSize:'13px',fontWeight:700,color:clr||'var(--text,#111827)'}},val),
            h('div',{style:{fontSize:'9px',color:'#4a6080',textTransform:'uppercase',letterSpacing:'.06em',marginTop:'2px'}},lbl)
          )
        )
      ),
      h('div',{style:{fontSize:'10px',color:'var(--text3,#6b7280)',marginTop:'10px',display:'flex',gap:'10px',flexWrap:'wrap'}},
        h('span',null,'Data: '+([
          store.hasLabor&&'Labor',
          store.hasCtrl&&'Controls',
          store.hasGlimpse&&'Daily Glimpse',
          store.hasCash&&'Cash Sheet',
          store.hasPeaks&&'3 Peaks',
          store.hasFOB&&('Food Cost'+(fobMonth?' ('+fobMonth+')':'')),
          store.hasSMG&&('SMG OSAT'+(smgMonth?' ('+smgMonth+')':'')),
        ].filter(Boolean).join(' · ')||'None loaded')+
        (!store.hasPeaks&&!store.hasGlimpse?' · (load 3 Peaks or email Glimpse for service data)':'')+
        (!store.hasFOB?' · (upload FOB for food cost)':'')),
      )
    )
  );
}

// ── Today's Hourly Pace vs 30-Day Mean (qsr_daily_activity) ─────────────────
// Dinner/Late Night slots corrected (task #104, 2026-11-08) — these used to split at
// 9pm/10pm ('din' ending '21:00', 'late' starting '22:00'), silently moving the real
// 9-11pm hours from Dinner into Late Night. labor-standard.js's DAYPART_SLOTS (the VLH
// guide's own Dinner 5p-11p / Late Night 11p-5a, see that file's header) splits at 11pm —
// this card now matches it for Dinner exactly. Late Night drops DAYPART_SLOTS' own leading
// '05:00' entry on purpose: that slot is the 4-5am TAIL of the PRIOR business day's Late
// Night (hour_slot's business day starts at 4am), and this card shows one single business
// day, so keeping it out of today's Late Night bucket avoids conflating two different
// nights under one total — a scope limit of this per-day card, not a boundary error.
const DAR_DAYPARTS = [
  {id:'bfst', label:'Breakfast', slots:DAYPART_SLOTS['Breakfast']},
  {id:'lnch', label:'Lunch',     slots:DAYPART_SLOTS['Lunch']},
  {id:'pm',   label:'Snack',     slots:DAYPART_SLOTS['Afternoon']},
  {id:'din',  label:'Dinner',    slots:DAYPART_SLOTS['Dinner']},
  {id:'late', label:'Late Night',slots:DAYPART_SLOTS['Late Night'].filter(s => s !== '05:00')},
];
const fK = v => fmtCompact$(v);
const pctClr = v => v == null ? '#6b7280' : v >= 0 ? '#10b981' : '#ef4444';

function TodayPaceCard({date, darRows}) {
  const targetDate = date instanceof Date && !isNaN(date) ? date.toISOString().slice(0,10) : new Date().toISOString().slice(0,10);

  // Use shared darRows if they match the target date; otherwise fetch own
  const [ownRows, setOwnRows] = React.useState(null);
  const sharedMatch = darRows && darRows.length > 0 && darRows[0]?.dt === targetDate;
  const rows = sharedMatch ? darRows : ownRows;

  React.useEffect(() => {
    if(sharedMatch || !supabase) return; // shared data covers this date
    // withDarAutoFallback (dispatch 2026-12-14 sweep) -- this own-fetch path only runs when
    // `briefDate` differs from the shared darRows date (always 'today' per App.js's refreshDar),
    // i.e. whenever the owner picks a different date on Morning Brief's own date field. Every
    // such date since 2026-11-16 falls inside QSRSoft's DAR compliance pause (CLAUDE.md) and this
    // fetch had zero fallback -- "Today's District Pace" would silently never render for any
    // picked date since the pause, the same class useBriefDarByLoc's own fix (just below) already
    // closed for the rest of this panel. Same 3-tier chain (LifeLenz DAR, then dar_rows manual).
    supabase.from('qsr_daily_activity')
      .select('hour_slot,dt,product_sales,mean_sales,proj_sales_dollars,ly_product_sales')
      .eq('dt', targetDate)
      .order('hour_slot')
      .then(({data}) => withDarAutoFallback(data || [], { startDt: targetDate, endDt: targetDate }))
      .then(rows => setOwnRows(rows || []));
  }, [targetDate, sharedMatch]);

  if(!rows) return h('div',{style:{padding:'10px 14px',background:'var(--surf2)',borderRadius:8,
    border:'.5px solid var(--bdr)',marginBottom:14,fontSize:'9px',color:'#4a6080'}},
    '↻ Loading today\'s pace…');
  if(!rows.length) return null;

  // Aggregate by hour slot across all stores
  const bySlot = {};
  for(const r of rows) {
    const s = r.hour_slot;
    if(!bySlot[s]) bySlot[s] = {actual:0, mean:0, proj:0, ly:0};
    bySlot[s].actual += r.product_sales || 0;
    bySlot[s].mean   += r.mean_sales || 0;
    bySlot[s].proj   += r.proj_sales_dollars || 0;
    bySlot[s].ly     += r.ly_product_sales || 0;
  }

  // Completed hours = slots with actual sales > 0
  const completedSlots = Object.keys(bySlot).filter(s => bySlot[s].actual > 0).sort();
  const totalActual = completedSlots.reduce((a,s) => a + bySlot[s].actual, 0);
  const totalMean   = completedSlots.reduce((a,s) => a + bySlot[s].mean,   0);
  const totalProj   = Object.values(bySlot).reduce((a,h) => a + h.proj, 0);  // full-day projection
  const totalLY     = completedSlots.reduce((a,s) => a + bySlot[s].ly,   0);

  if(totalActual === 0) return null; // no actuals yet today

  const pctVsMean = totalMean > 0 ? (totalActual - totalMean) / totalMean : null;
  const pctVsLY   = totalLY   > 0 ? (totalActual - totalLY)   / totalLY   : null;
  const paceColor = pctVsMean == null ? '#6b7280' : pctVsMean >= 0 ? '#10b981' : '#ef4444';

  // Format completed hours range label
  const firstSlot = completedSlots[0] || '—';
  const lastSlot  = completedSlots[completedSlots.length-1] || '—';
  const slotLabel = firstSlot === lastSlot ? firstSlot : firstSlot + '–' + lastSlot;

  // Daypart breakdown
  const dpData = DAR_DAYPARTS.map(dp => {
    const dpSlots = dp.slots.filter(s => completedSlots.includes(s));
    if(!dpSlots.length) return null;
    const actual = dpSlots.reduce((a,s) => a + bySlot[s].actual, 0);
    const mean   = dpSlots.reduce((a,s) => a + bySlot[s].mean,   0);
    const pct    = mean > 0 ? (actual - mean) / mean : null;
    return {...dp, actual, mean, pct, completed: dpSlots.length, total: dp.slots.length};
  }).filter(Boolean);

  return h('div',{style:{marginBottom:'16px',background:'rgba(16,185,129,.05)',
    border:'.5px solid rgba(16,185,129,.2)',borderRadius:8,padding:'12px 14px'}},
    // Header row
    h('div',{style:{display:'flex',alignItems:'flex-start',justifyContent:'space-between',
      flexWrap:'wrap',gap:8,marginBottom:10}},
      h('div',null,
        h('div',{style:{fontSize:'9px',fontWeight:800,textTransform:'uppercase',letterSpacing:'.07em',
          color:'#10b981',marginBottom:3}},'⚡ Today\'s District Pace'),
        h('div',{style:{fontSize:'9px',color:'#4a6080'}},'All '+activeStoreCount()+' stores · hours '+slotLabel+' · '+completedSlots.length+' hr'+(completedSlots.length!==1?'s':'')+' of data')
      ),
      h('div',{style:{display:'flex',gap:16,flexWrap:'wrap'}},
        h('div',{style:{textAlign:'right'}},
          h('div',{style:{fontFamily:'monospace',fontSize:'20px',fontWeight:800,color:paceColor,lineHeight:1,letterSpacing:'-1px'}},
            fK(totalActual)),
          h('div',{style:{fontSize:'8px',color:'#4a6080',marginTop:1}},'actual to date')
        ),
        totalMean > 0 && h('div',{style:{textAlign:'right'}},
          h('div',{style:{fontFamily:'monospace',fontSize:'20px',fontWeight:800,color:'#4a6080',lineHeight:1,letterSpacing:'-1px'}},
            fK(totalMean)),
          h('div',{style:{fontSize:'8px',color:'#4a6080',marginTop:1}},'historical mean')
        ),
        pctVsMean != null && h('div',{style:{textAlign:'right'}},
          h('div',{style:{fontFamily:'monospace',fontSize:'20px',fontWeight:800,color:paceColor,lineHeight:1,letterSpacing:'-1px'}},
            (pctVsMean >= 0 ? '+' : '') + (pctVsMean * 100).toFixed(2) + '%'),
          h('div',{style:{fontSize:'8px',color:'#4a6080',marginTop:1}},'vs mean'),
        ),
        pctVsLY != null && h('div',{style:{textAlign:'right'}},
          h('div',{style:{fontFamily:'monospace',fontSize:'14px',fontWeight:700,color:pctClr(pctVsLY),lineHeight:1}},
            (pctVsLY >= 0 ? '+' : '') + (pctVsLY * 100).toFixed(2) + '%'),
          h('div',{style:{fontSize:'8px',color:'#4a6080',marginTop:1}},'vs LY')
        ),
        totalProj > 0 && h('div',{style:{textAlign:'right'}},
          h('div',{style:{fontFamily:'monospace',fontSize:'14px',fontWeight:700,color:'#60a5fa',lineHeight:1}},
            fK(totalProj)),
          h('div',{style:{fontSize:'8px',color:'#4a6080',marginTop:1}},'full-day proj')
        ),
      )
    ),
    // Daypart breakdown mini-pills
    dpData.length > 0 && h('div',{style:{display:'flex',gap:6,flexWrap:'wrap'}},
      dpData.map(dp =>
        h('div',{key:dp.id,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',
          borderRadius:6,padding:'5px 10px',textAlign:'center',minWidth:80}},
          h('div',{style:{fontSize:'8px',fontWeight:700,color:'#94a3b8',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:3}},
            dp.label+(dp.completed<dp.total?' ('+dp.completed+'/'+dp.total+'h)':'')),
          h('div',{style:{fontFamily:'monospace',fontSize:'12px',fontWeight:700,color:'var(--text)',lineHeight:1}},
            fK(dp.actual)),
          dp.pct != null && h('div',{style:{fontSize:'8px',fontWeight:600,color:pctClr(dp.pct),marginTop:2}},
            (dp.pct>=0?'+':'')+(dp.pct*100).toFixed(2)+'% vs mean')
        )
      )
    )
  );
}

// ── MorningBriefPanel ────────────────────────────────────────────────────────
// Build the per-store DAR aggregate (sales/projSales/punched/needed/dtTime/dtCnt) computeMorningBrief
// needs, from whichever rows are actually available for `briefDate`: the shared `darRows` prop if
// its own date matches (same rows another panel already fetched this render pass, no duplicate
// query), else a direct `qsr_daily_activity` fetch scoped to that date. Extracted from
// MorningBriefPanel (Curated Home Phase 1, memory/plan-overnight-notes-72-2026-11-06.md §2, task
// #92) so a second front door onto the SAME correlation engine (CuratedHomePanel, views/curated-
// home.js) doesn't duplicate this fetch-or-reuse logic -- same computeMorningBrief() input either
// way, never a second darByLoc implementation that could silently drift from this one.
export function useBriefDarByLoc(briefDate, darRows){
  const uSt=React.useState, uM=React.useMemo, uE=React.useEffect;
  const briefDateStr = briefDate instanceof Date && !isNaN(briefDate) ? briefDate.toISOString().slice(0,10) : null;
  const sharedMatch = darRows && darRows.length > 0 && darRows[0]?.dt === briefDateStr;
  const [ownDarRows, setOwnDarRows] = uSt([]);
  uE(()=>{
    if(sharedMatch || !briefDateStr || !supabase) return;
    let cancelled = false;
    // Dispatch 2026-12-10 -- this hook's own direct qsr_daily_activity query (for a historical
    // brief date that doesn't match the shared darRows state) had no fallback at all, flagged as
    // a known leftover gap in memory/finding-liveops-lifelenz-dar-fallback-2026-11-21.md's own
    // "Scope not covered" section when App.js's refreshDar/loadDailyActivity got their fallback.
    // withDarAutoFallback completes the same 3-tier chain here (LifeLenz DAR, then the dar_rows
    // manual upload) rather than re-deriving a third copy of the fallback logic.
    supabase.from('qsr_daily_activity')
      .select('loc,dt,hour_slot,product_sales,proj_sales_dollars,dt_untilserve,dt_untilstore,dt_heldtime,dt_trans_cnt,trans_scrubbed,actual_punched_hours,total_needed_hours')
      .eq('dt', briefDateStr)
      .then(({data}) => withDarAutoFallback(data, { startDt: briefDateStr, endDt: briefDateStr }))
      .then(rows => { if (!cancelled) setOwnDarRows(rows || []); });
    return () => { cancelled = true; };
  },[briefDateStr, sharedMatch]);

  const activeDarRows = sharedMatch ? darRows : ownDarRows;
  return uM(()=>{
    if(!activeDarRows.length) return {};
    const map = {};
    for(const r of activeDarRows){
      const key = String(parseInt(r.loc, 10));
      // slots (owner-requested 2026-11-11 messaging work -- "point out what hours or even
      // quarter hours had the biggest opportunity"): additive, every existing field/consumer
      // below is unchanged, so this never risks the pre-existing daily-sum callers (App.js's
      // TodayPaceCard/Live Ops share this same hook's rows, but read the summed fields only).
      if(!map[key]) map[key] = {sales:0,projSales:0,punched:0,needed:0,dtTime:0,dtCnt:0,slots:[],_oepeCell:newStationCell()};
      const s = map[key];
      if((r.product_sales||0) > 0){ s.sales += r.product_sales||0; s.projSales += r.proj_sales_dollars||0; }
      s.punched += r.actual_punched_hours||0;
      s.needed  += r.total_needed_hours  ||0;
      s.dtTime  += r.dt_untilserve       ||0;
      s.dtCnt   += r.dt_trans_cnt        ||0;
      accumulateStation(s._oepeCell, r, DT_FIELDS, 'dt');
      if(r.hour_slot) s.slots.push({
        slot: r.hour_slot,
        dt_untilserve: r.dt_untilserve||0, dt_untilstore: r.dt_untilstore||0,
        dt_heldtime: r.dt_heldtime||0, dt_trans_cnt: r.dt_trans_cnt||0,
      });
    }
    // Card req-1797365100007 (f): the day's DT OEPE, finished by the SAME station math dt-sos uses
    // (engine/dt-station-math.js) -- store/held time subtracted, fallback tiers via their own
    // transaction-weighted seconds. The Brief used to divide Σdt_untilserve by Σcars (WITH parked time).
    for(const k in map){ const v = stationAvgSec('dt', map[k]._oepeCell); map[k].oepe = v!=null && v>0 ? v : null; delete map[k]._oepeCell; }
    return map;
  },[activeDarRows]);
}

// Owner follow-up (2026-11-11) to the OEPE drill-down below: "we can also list out all managers
// present every time." Own-fetch only (no shared-prop fast path like useBriefDarByLoc's --
// nothing else in the app pre-loads shift_assignments for an arbitrary brief date), reusing the
// same loadLifeLenzShiftAssignments() loader Crew Schedule Lookup/Pay Rate History already go
// through (pagination + zero-padded-loc normalization handled there, not re-derived here).
// Groups raw rows per loc, then reduces each group through managersOnDuty() (engine/shift-
// roster.js) once per loc rather than per render of every store card.
export function useBriefManagersByLoc(briefDate){
  const briefDateStr = briefDate instanceof Date && !isNaN(briefDate) ? briefDate.toISOString().slice(0,10) : null;
  const [rows, setRows] = uSt([]);
  uE(()=>{
    if(!briefDateStr) return;
    let cancelled = false;
    loadLifeLenzShiftAssignments({start:briefDateStr, end:briefDateStr}).then(data=>{
      if(!cancelled) setRows(data||[]);
    });
    return ()=>{ cancelled = true; };
  },[briefDateStr]);
  return uM(()=>{
    if(!rows.length) return {};
    const byLoc = {};
    for(const r of rows){
      const key = String(r.loc);
      (byLoc[key] || (byLoc[key] = [])).push(r);
    }
    const out = {};
    for(const key in byLoc) out[key] = managersOnDuty(byLoc[key]);
    return out;
  },[rows]);
}

// Which real hour_slot drove a store's daily OEPE the hardest -- owner-requested 2026-11-11
// ("point out what hours or even quarter hours had the biggest opportunity," and the mirror
// case for praise: `worst:false` finds the strongest slot instead). Uses the SAME reconciled
// oepeSeconds() formula (utils/oepe.js) every other OEPE figure in the app is held to, per-slot
// rather than day-summed. `minTrans` guards against a near-empty slot (e.g. a single car right
// at open/close) producing a noisy, unrepresentative "worst hour."
export function worstOepeSlot(dar, {minTrans = 3, worst = true} = {}){
  const slots = dar?.slots;
  if(!slots || !slots.length) return null;
  let best = null;
  for(const s of slots){
    if(s.dt_trans_cnt < minTrans) continue;
    const sec = oepeSeconds(s);
    if(sec == null) continue;
    if(!best || (worst ? sec > best.oepe : sec < best.oepe)) best = {slot: s.slot, oepe: sec, trans: s.dt_trans_cnt};
  }
  return best ? {...best, label: hourSlotLabel(best.slot)} : null;
}

function MorningBriefPanel({ds, settings, customSignalDefs, darRows, refreshDar, effectiveRole, stores}){
  const uSt=React.useState, uM=React.useMemo, uCB=React.useCallback, uE=React.useEffect;
  // peaksSvcRows/peaksSalesRows are lazy-loaded (egress audit, 2026-11-20) -- trigger once here
  // so every downstream read in this panel (computeStoreNorms, getLatestBriefDate's date
  // collection, the Data Source Coverage strip's "3 Peaks" count) eventually sees real rows
  // instead of being permanently stuck on the pre-load empty array.
  uE(()=>{ ensureLazyFill('peaksSvcRows'); ensureLazyFill('peaksSalesRows'); },[]);
  const [briefDate, setBriefDateRaw] = uSt(()=>getLatestBriefDate(ds));
  const [expanded, setExpanded] = uSt(null);
  const [filter, setFilter] = uSt('ALL'); // ALL | RED | AMBER | GREEN
  const [generating, setGenerating] = uSt(false);

  // Scope selector (owner ask, 2026-12-14: "should it drive off of the selection on the top nav
  // bar... should arrive off of the role gating... should we just simply have a scope selector on
  // that panel"). Investigated first, per CLAUDE.md's "measure it" rule, rather than guessing:
  // this panel previously received no `stores`/locScope/accessibleLocs prop at all --
  // computeMorningBrief built its store list from the literal STORE_NAMES constant, ignoring
  // both the global top-nav All/OK/FL pill AND the signed-in role's own access (RLS already
  // scopes `ds` itself server-side, but the brief still listed every OTHER store as a blank
  // "NODATA" card instead of simply not showing them). `stores` is the fix: App.js now hands this
  // panel the SAME role+locScope-scoped list (`aagStores`) At A Glance already uses, and this
  // builds the identical All→State→Patch→Store LocationSelector every other scoped report in the
  // app uses (analytics.js's brief generator, Opportunity $, Pay Rate History) over THAT list --
  // narrowing further here can only ever narrow within what the top nav + role already allow,
  // never widen past it. Replaces the old `supervisorFilter` pill row below, which only hid cards
  // from the display list without touching the KPI pulse counts above them (an inconsistency of
  // its own) and duplicated the SAME patch grouping LocationSelector's own "patch" tier already
  // derives from `supervisorOf()` -- CLAUDE.md's "check whether a helper exists before writing
  // one" rule, applied to a control that already existed here under a different name.
  // `stores` is OPTIONAL (undefined, not []) so every caller that doesn't pass it (existing
  // tests, CuratedHomePanel's own internal brief computation) keeps today's "every store"
  // behavior unchanged -- see computeMorningBrief's own comment on the same distinction.
  const locTree = uM(()=>buildLocationHierarchy(stores||[], INV_ORG_COORDS, STORE_NAMES), [stores]);
  const [locSel, setLocSel] = uSt({level:'all', id:null});
  const activeLocs = uM(()=>stores ? locationSelectorLocs(locSel, locTree) : null, [stores, locSel, locTree]);

  // ⚠️ Fixed 2026-11-21 (owner report: "viewing yesterday's results is still showing 2 days ago
  // actuals"). The "re-sync date if ds changes" effect below used to call plain `setBriefDate`
  // UNCONDITIONALLY on every `ds` reference change — not just the first time `ds` populates
  // after mount. `ds` is a brand-new object on nearly every `setDs(prev=>({...prev,...}))` call
  // anywhere in App.js (background lazy-fills, auto-pull merges, other panels' writes), so any
  // one of those firing while the user had the date picker set to "yesterday" would silently
  // snap `briefDate` back to `getLatestBriefDate(ds)` — whichever date is the LATEST one with
  // any real data across laborRows/ctrlRows/peaksSvcRows/qsrActSummaryRows, which lags behind
  // "yesterday" whenever yesterday's own sync hasn't landed in those specific arrays yet. The
  // user never touched anything; the panel just reverted their selection out from under them,
  // header date included — reading exactly like "yesterday is still showing 2-days-ago." Fixed
  // by only letting the auto-resync run until the user makes an explicit pick (`userPickedDate`
  // ref below) — the SAME one-time "sync once real data arrives" behavior for the common case
  // (ds starts null/empty before hydration, then populates), but never again overriding a
  // choice the user actually made.
  const userPickedDate = uR(false);
  const setBriefDate = uCB(d => { userPickedDate.current = true; setBriefDateRaw(d); }, []);

  // Re-sync date if ds changes — but never once the user has explicitly picked one themselves.
  uE(()=>{
    if (userPickedDate.current) return;
    const ld=getLatestBriefDate(ds); if(ld) setBriefDateRaw(ld);
  },[ds]);

  const darByLoc = useBriefDarByLoc(briefDate, darRows);
  const managersByLoc = useBriefManagersByLoc(briefDate);

  const brief = uM(()=>computeMorningBrief(ds, briefDate, darByLoc, managersByLoc, activeLocs, effectiveRole),[ds, briefDate, darByLoc, managersByLoc, activeLocs, effectiveRole]);
  const filtered = uM(()=>{
    if(filter==='ALL') return brief.stores;
    return brief.stores.filter(st=>st.severity===filter);
  },[brief,filter]);

  const dateStr = briefDate instanceof Date ? briefDate.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}) : '';
  const {red,amber,green,noData,totalFlags} = brief.summary;

  // Export rows (standard ExportDropdown, see BRIEF_EXPORT_COLUMNS above) -- the FULL scoped
  // brief, independent of the on-screen severity toggle just above (`filter`), so a CSV/JSON
  // export never silently drops a store the printed report still includes.
  const exportRows = uM(()=>brief.stores.filter(s=>s.hasData||s.flags.length>0).map(s=>({
    store:s.name, supervisor:s.supervisor, severity:s.severity, flags:s.flags.length,
    sales:s.sales, projSales:s.projSales, vsProjPct:s.salesVsExp, oepe:s.oepe, kvst:s.kvst, laborPct:s.laborPct,
  })),[brief]);

  // Data source coverage pills
  const dsCoverage = uM(()=>{
    const darCount = Object.keys(darByLoc).length;
    const sources = [
      {key:'Daily Activity', loaded:darCount>0,                    count:darCount||null},
      {key:'Labor',          loaded:!!(ds.laborRows?.length),      count:ds.laborRows?.length},
      {key:'Controls',       loaded:!!(ds.ctrlRows?.length),       count:ds.ctrlRows?.length},
      {key:'3 Peaks',        loaded:!!(ds.peaksSvcRows?.length),   count:ds.peaksSvcRows?.length},
      {key:'Food Cost',      loaded:!!(ds.fobRows?.length),        count:ds.fobRows?.length},
      {key:'SMG OSAT',       loaded:!!(ds.smgFullscale?.length),   count:ds.smgFullscale?.length},
    ];
    return sources;
  },[ds, darByLoc]);

  return h('div',{style:{padding:'16px',maxWidth:'860px',margin:'0 auto'}},

    // ── Header ──────────────────────────────────────────────────────────────
    h('div',{style:{marginBottom:'20px'}},
      h('div',{style:{display:'flex',alignItems:'flex-start',justifyContent:'space-between',flexWrap:'wrap',gap:'10px'}},
        h('div',null,
          h('div',{style:{fontSize:'11px',fontWeight:700,letterSpacing:'.1em',textTransform:'uppercase',color:'#f59e0b',marginBottom:'4px'}},'Morning Intelligence Brief'),
          h('div',{style:{fontFamily:"'Syne',sans-serif",fontSize:'22px',fontWeight:900,letterSpacing:'-.03em',color:'var(--text,#111827)'}},dateStr),
          h('div',{style:{fontSize:'11px',color:'#4a6080',marginTop:'3px'}},
            totalFlags+' flag'+(totalFlags!==1?'s':'')+' across '+brief.stores.filter(s=>s.hasData).length+' stores with data · '+(noData>0?noData+' stores no data · ':'')+
            'Generated '+new Date().toLocaleTimeString()),
          h('div',{style:{display:'flex',gap:'5px',flexWrap:'wrap',marginTop:'8px'}},
            dsCoverage.map(src=>
              h('span',{key:src.key,style:{
                fontSize:'10px',fontWeight:600,padding:'2px 8px',borderRadius:'99px',
                background:src.loaded?'rgba(16,185,129,.12)':'var(--surf2)',
                border:`1px solid ${src.loaded?'rgba(16,185,129,.3)':'var(--bdr)'}`,
                color:src.loaded?'#10b981':'#4a6080'}},
                (src.loaded?'✓ ':'○ ')+src.key+(src.loaded&&src.count?' ('+src.count+')':''))
            )
          ),
        ),
        h('div',{style:{display:'flex',gap:'8px',alignItems:'center',flexWrap:'wrap'}},
          h('input',{type:'date',
            value:briefDate instanceof Date && !isNaN(briefDate)?briefDate.toISOString().slice(0,10):'',
            onChange:e=>{ if(e.target.value) setBriefDate(new Date(e.target.value+'T12:00:00')); },
            style:{background:'var(--surf3)',border:'1px solid var(--bdr)',
                   borderRadius:'7px',padding:'6px 10px',color:'var(--text,#111827)',fontSize:'12px',cursor:'pointer'}}),
          // Real location/patch scope selector — only rendered once a real role+locScope-scoped
          // `stores` list exists to build it from (see this component's own header comment on
          // `stores` being optional/additive). Same All→State→Patch→Store hierarchy, same
          // `mode:'full', variant:'dropdown'` compact treatment analytics.js's own brief-scope
          // selector uses for an identical "pick a scope, generate/view a brief" case.
          stores && h('div',{style:{display:'flex',alignItems:'center',gap:5}},
            h('span',{style:{fontSize:'10px',color:'#4a6080'}},'Scope:'),
            h(LocationSelector,{stores, invOrgCoords:INV_ORG_COORDS, storeNames:STORE_NAMES,
              value:locSel, onChange:setLocSel, mode:'full', variant:'dropdown'})),
          // Standard export + print controls (owner ask, 2026-12-14), replacing the old one-off
          // "📤 Export Brief" raw-.html-file download: ExportDropdown (CSV/JSON of the scoped
          // brief's per-store rows, the same shared component every other panel's Export control
          // uses) + a real 🖨 Print button via printHtml() (the shared in-page overlay/iframe
          // print flow — see print-html.js's own header for why this replaced window.open+
          // document.write app-wide: it silently failed to open a second tab on iOS, especially
          // inside the home-screen PWA, with no way back short of force-quitting).
          exportRows.length>0 && h(React.Suspense,{fallback:h('span',{style:{fontSize:'11px',color:'#4a6080'}},'⬇')},
            h(LazyExportDropdown,{rows:exportRows, columns:BRIEF_EXPORT_COLUMNS,
              title:'Morning Brief '+dateStr,
              filename:'morning-brief-'+(briefDate instanceof Date?briefDate.toISOString().slice(0,10):'export')})),
          h('button',{
            onClick:()=>printHtml(buildBriefHTML(brief),{autoPrint:false}),
            title:'Print a formatted copy of this brief',
            style:{background:'rgba(245,158,11,.15)',border:'1px solid rgba(245,158,11,.3)',
                   color:'#f59e0b',borderRadius:'7px',padding:'7px 14px',cursor:'pointer',
                   fontSize:'12px',fontWeight:600}},
            '🖨 Print'),
        )
      )
    ),

    // ── District pulse KPIs ──────────────────────────────────────────────────
    h('div',{style:{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:'8px',marginBottom:'16px'}},
      [
        ['🔴',red,'Stores Need Attention','#ef4444','rgba(239,68,68,.08)','rgba(239,68,68,.25)','RED'],
        ['🟡',amber,'Stores Flag Review','#f59e0b','rgba(245,158,11,.07)','rgba(245,158,11,.25)','AMBER'],
        ['🟢',green,'Stores All Clear','#10b981','rgba(16,185,129,.06)','rgba(16,185,129,.2)','GREEN'],
        ['⚪',noData,'Stores No Data','#4a6080','var(--bdr)','var(--bdr)','NODATA'],
      ].map(([icon,count,label,c,bg,bdr,fv])=>
        h('div',{key:fv,
          onClick:()=>setFilter(filter===fv?'ALL':fv),
          style:{background:filter===fv||filter==='ALL'?bg:'var(--surf2)',
                 border:`1px solid ${filter===fv?c:bdr}`,borderRadius:'9px',
                 padding:'12px 14px',cursor:'pointer',transition:'all .15s',
                 textAlign:'center'}},
          h('div',{style:{fontSize:'22px',fontWeight:900,color:c,fontFamily:"'Syne',sans-serif",letterSpacing:'-.03em'}},count),
          h('div',{style:{fontSize:'10px',color:'#4a6080',textTransform:'uppercase',letterSpacing:'.07em',marginTop:'3px'}},label)
        )
      )
    ),

    // ── Today's hourly pace (from qsr_daily_activity) ───────────────────────
    h(TodayPaceCard, {date: briefDate, darRows}),

    // ── Store cards ──────────────────────────────────────────────────────────
    filtered.length===0
      ? h('div',{style:{textAlign:'center',padding:'40px',color:'#4a6080',fontSize:'13px'}},'No stores match the current filter')
      : filtered.map(store=>
          h(StoreBriefCard,{key:store.loc,store,expanded,setExpanded,effectiveRole})
        ),

    // ── Promoted signal watch (owner-directed 2026-12-10: moved to the bottom of the Brief,
    // not the top, and filtered to genuine cross-domain findings only -- live audit that day
    // found all 19 then-promoted pairs were mechanically expected (classifyObviousPair,
    // signal-registry.js), not a discovery a GM/owner wouldn't already assume) ─────────────
    (()=>{
      const promoted = (customSignalDefs||[]).filter(d=>
        d.status!=='graveyard' && d.promoted_to?.includes('morning_brief') && d.latest_r!=null
        && !classifyObviousPair(d.xMetric, d.yMetric));
      if(!promoted.length) return null;
      return h('div',{style:{marginTop:'14px',padding:'10px 14px',background:'rgba(96,165,250,.05)',border:'1px solid rgba(96,165,250,.2)',borderRadius:'8px'}},
        h('div',{style:{fontSize:'10px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.07em',color:'#60a5fa',marginBottom:'8px'}},'📡 Signal Watch'),
        h('div',{style:{display:'flex',flexWrap:'wrap',gap:'8px'}},
          promoted.map(d=>{
            const a=Math.abs(d.latest_r);
            const col=a>=0.50?'#10b981':a>=0.30?'#f59e0b':'#6b7280';
            const strength=a>=0.70?'Strong':a>=0.50?'Confirmed':a>=0.30?'Moderate':'Weak';
            return h('div',{key:d.id,style:{display:'flex',alignItems:'center',gap:'8px',padding:'6px 10px',background:'var(--surf2)',border:'1px solid var(--bdr)',borderRadius:'6px',fontSize:'11px'}},
              h('span',{style:{fontFamily:'monospace',fontWeight:700,color:col,minWidth:42}},(d.latest_r>=0?'+':'')+d.latest_r.toFixed(2)),
              h('div',null,
                h('div',{style:{fontWeight:600,color:'var(--text,#f1f5f9)'}},'', d.name),
                h('div',{style:{fontSize:'10px',color:'#6b7280'}},strength+' · n='+d.latest_n),
              ),
            );
          })
        ),
      );
    })(),
  );
}

// ── Export standalone brief HTML ─────────────────────────────────────────────
// Pure: builds the formatted standalone HTML report, same content as before -- only the
// TRIGGER changed (owner ask, 2026-12-14: "our standard print control options"). Used to end in
// a raw Blob+anchor-click .html FILE DOWNLOAD, which matched neither of the app's two real
// export/print conventions (ExportDropdown's CSV/JSON, or printHtml()'s in-page print overlay)
// -- a user had to separately open the downloaded file and print it themselves. The caller now
// hands this string straight to printHtml() instead.
function buildBriefHTML(brief){
  const dateStr = brief.date instanceof Date
    ? brief.date.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'})
    : 'Unknown Date';
  const {red,amber,green,noData,totalFlags} = brief.summary;

  const storeHTML = brief.stores.filter(s=>s.hasData||s.flags.length>0).map(s=>{
    const c = SCOLOR[s.severity];
    const flagsHTML = s.flags.map(f=>`
      <div class="flag flag-${f.severity.toLowerCase()}">
        <div class="flag-title">${f.icon} ${f.name}</div>
        <div class="flag-headline">${f.headline}</div>
        <p class="flag-detail">${f.detail}</p>
        <div class="flag-action">→ ${f.action}</div>
      </div>`).join('');
    const metricsHTML = [
      ['Sales',      s.sales!=null?fmtCompact$(s.sales):'—'],
      ['Projected',  s.projSales!=null?fmtCompact$(s.projSales):'—'],
      ['vs Proj',    s.salesVsExp!=null?(s.salesVsExp>0?'+':'')+s.salesVsExp.toFixed(2)+'%':'—'],
      ['OEPE',       s.oepe!=null?s.oepe.toFixed(0)+'s':'—'],
      ['KVS',        s.kvst!=null?s.kvst.toFixed(0)+'s':'—'],
      ['DT Park%',   s.dtPark!=null?s.dtPark.toFixed(2)+'%':'—'],
      ['Act vs Need',s.actVsNeed!=null?(s.actVsNeed>=0?'+':'')+s.actVsNeed.toFixed(1):'—'],
      ['D.Opens',    s.drawerOpens!=null?s.drawerOpens.toFixed(0):'—'],
      ['Labor%',     s.laborPct!=null?((s.laborPct>1?s.laborPct:s.laborPct*100).toFixed(2))+'%':'—'],
      ...(s.baseFoodPct!=null?[['Base Food%',((s.baseFoodPct>1?s.baseFoodPct:s.baseFoodPct*100).toFixed(2))+'%']]:[] ),
      ...(s.smgOsat!=null?[['OSAT',((s.smgOsat>1?s.smgOsat:s.smgOsat*100).toFixed(2))+'%']]:[] ),
    ].map(([l,v])=>`<div class="metric"><div class="metric-val">${v}</div><div class="metric-lbl">${l}</div></div>`).join('');
    return `<div class="store-card sev-${s.severity.toLowerCase()}">
      <div class="store-hdr">
        <div class="store-dot" style="background:${c}">${s.severity==='RED'?'!!':s.severity==='AMBER'?'!':'✓'}</div>
        <div class="store-info">
          <div class="store-name">${s.name}</div>
          <div class="store-sup">${s.supervisor}</div>
        </div>
        <div class="metric-row-mini">${metricsHTML}</div>
      </div>
      ${s.flags.length?'<div class="flags">'+flagsHTML+'</div>':'<div class="no-flags">✓ No flags — all metrics within normal range</div>'}
    </div>`;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>Morning Brief — ${dateStr}</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Syne:wght@700;900&display=swap');
:root{--navy:#080e1c;--surf:#0d1829;--amber:#f59e0b;--green:#10b981;--red:#ef4444;--text:#eef2ff;--text2:#7da0c4;--text3:#3d5a7a;--bdr:rgba(255,255,255,.08)}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:var(--navy);color:var(--text);font-size:13px;line-height:1.6;padding:20px}
.wrap{max-width:900px;margin:0 auto}
.header{margin-bottom:20px;padding-bottom:16px;border-bottom:1px solid var(--bdr)}
.header h1{font-family:'Syne',sans-serif;font-size:28px;font-weight:900;letter-spacing:-.03em;margin-bottom:3px}
.header .sub{font-size:12px;color:var(--text3)}
.pulse{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:16px}
.pulse-card{border-radius:8px;padding:12px;text-align:center;border:1px solid}
.pulse-val{font-size:24px;font-weight:900;font-family:'Syne',sans-serif}
.pulse-lbl{font-size:9px;text-transform:uppercase;letter-spacing:.07em;margin-top:2px;color:var(--text3)}
.store-card{border-radius:9px;border:1px solid;margin-bottom:8px;overflow:hidden;break-inside:avoid}
.sev-red{border-color:rgba(239,68,68,.3);background:rgba(239,68,68,.06)}
.sev-amber{border-color:rgba(245,158,11,.3);background:rgba(245,158,11,.05)}
.sev-green{border-color:rgba(16,185,129,.2);background:rgba(16,185,129,.04)}
.store-hdr{padding:10px 14px;display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap}
.store-dot{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;color:white;flex-shrink:0}
.store-name{font-size:13px;font-weight:700}
.store-sup{font-size:10px;color:var(--text3)}
.metric-row-mini{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}
.metric{background:rgba(255,255,255,.04);border-radius:5px;padding:5px 8px;text-align:center}
.metric-val{font-size:11px;font-weight:700;font-family:monospace}
.metric-lbl{font-size:8px;color:var(--text3);text-transform:uppercase;letter-spacing:.06em;margin-top:1px}
.flags{padding:10px 14px;border-top:1px solid var(--bdr)}
.flag{border-radius:7px;padding:10px 12px;margin-bottom:6px;border:1px solid}
.flag-red{background:rgba(239,68,68,.07);border-color:rgba(239,68,68,.2)}
.flag-amber{background:rgba(245,158,11,.06);border-color:rgba(245,158,11,.2)}
.flag-title{font-size:11px;font-weight:700;margin-bottom:3px}
.flag-red .flag-title{color:var(--red)}
.flag-amber .flag-title{color:var(--amber)}
.flag-headline{font-size:12px;font-weight:600;color:var(--text);margin-bottom:5px}
.flag-detail{font-size:11px;color:var(--text2);line-height:1.7;margin-bottom:5px}
.flag-action{font-size:11px;font-weight:600;color:var(--text);border-left:2px solid;padding-left:7px;line-height:1.5}
.flag-red .flag-action{border-color:var(--red)}
.flag-amber .flag-action{border-color:var(--amber)}
.no-flags{padding:8px 14px;font-size:11px;color:var(--green)}
.eyebrow{font-size:10px;text-transform:uppercase;letter-spacing:.1em;color:var(--amber);margin-bottom:3px;font-weight:700}
@media print{
  body{background:white;color:#0a0f1e;padding:10px}
  .store-card{break-inside:avoid;background:white!important;border-color:#ddd!important}
  .flag{background:#fff8f0!important;border-color:#fde68a!important}
  .flag-red{background:#fff0f0!important;border-color:#fca5a5!important}
  .metric{background:#f8f8f8!important}
  .sev-red{background:#fff5f5!important}
  .sev-amber{background:#fffbeb!important}
  .sev-green{background:#f0fdf4!important}
}
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div class="eyebrow">Meridian · Morning Intelligence Brief</div>
    <h1>${dateStr}</h1>
    <div class="sub">${totalFlags} flag${totalFlags!==1?'s':''} · ${red} attention · ${amber} review · ${green} clear · Generated ${new Date().toLocaleString()}</div>
  </div>
  <div class="pulse">
    <div class="pulse-card" style="border-color:rgba(239,68,68,.3);background:rgba(239,68,68,.07)"><div class="pulse-val" style="color:#ef4444">${red}</div><div class="pulse-lbl">Need Attention</div></div>
    <div class="pulse-card" style="border-color:rgba(245,158,11,.3);background:rgba(245,158,11,.06)"><div class="pulse-val" style="color:#f59e0b">${amber}</div><div class="pulse-lbl">Flag Review</div></div>
    <div class="pulse-card" style="border-color:rgba(16,185,129,.25);background:rgba(16,185,129,.05)"><div class="pulse-val" style="color:#10b981">${green}</div><div class="pulse-lbl">All Clear</div></div>
    <div class="pulse-card" style="border-color:rgba(255,255,255,.08);background:transparent"><div class="pulse-val" style="color:#4a6080">${noData}</div><div class="pulse-lbl">No Data</div></div>
  </div>
  ${storeHTML}
</div>
</body>
</html>`;

  return html;
}


window.onerror = function(msg, src, line, col, err) {
  // React 19 calls reportError() for all errors, including those caught by ErrorBoundary.
  // Skip those — the ErrorBoundary already shows a recovery UI for them.
  if (msg && String(msg).indexOf('Minified React error') !== -1) return false;
  // Only show the error screen when a real Error object is available.
  // "Script error." is the browser's opaque cross-origin error message — it fires on
  // iOS Safari for benign Share-sheet events, extensions, and third-party resources.
  // In every such case err is null/undefined. If there's no Error object we have no
  // stack trace and no evidence of a real bug in our code, so silently log and return.
  // (The old guard also checked !src, !line, !col — but iOS Safari can pass a page URL
  // as src even for opaque errors, making that check too narrow.)
  if (!err) {
    console.warn('[Meridian onerror] Ignored (no Error object):', msg, '| src:', src, '| line:', line, col);
    return false;
  }
  document.getElementById('root').innerHTML =
    '<div style="padding:40px;font-family:monospace;background:#090e18;color:#e2e8f0;min-height:100vh">' +
    '<div style="color:#f59e0b;font-size:18px;font-weight:700;margin-bottom:16px">⚠ McForecast — Script Error</div>' +
    '<div style="color:#ef4444;font-size:13px;margin-bottom:8px">' + msg + '</div>' +
    '<div style="color:#94a3b8;font-size:11px">Line ' + line + ', Col ' + col + '</div>' +
    '<div style="color:#94a3b8;font-size:11px;margin-top:8px">' + (src||'') + '</div>' +
    '<div style="color:#64748b;font-size:10px;margin-top:16px">Open DevTools Console (F12) for full stack trace.</div>' +
    '</div>';
  return true;
};

// SECTION 1: CONFIG & STORE NAMES
// STORE_NAMES, sName, sNameC → imported from ./constants.js


// CONTACTS, STORE_STAFF, setLiveStoreStaff, setLiveContacts, getReportRecipients,
// seedGmAssignmentsFromStaff, setLiveGmAssignments, gmAssignments, whoIsGM -- all moved to
// src/engine/contact-directory.js (2026-10-29), imported above, re-exported below unchanged.
// See that file's own header for why (a plain Node script cannot import this file -- JSX).

// Store coordinates for live weather forecasts (Open-Meteo API)

// Geographic distance (miles) between two store coords — used for regional event matching.
// STORE_COORDS entries carry {lat,lon,tz} (constants.js) -- this used to read b.lng/a.lng, a
// field that never exists on that object (a different coords table, INV_ORG_COORDS, uses lng).
// Every real pair therefore computed NaN, and NaN<=radius is always false, so the "regional
// broad-event" candidate queue in analytics.js's AI batch-tagging flow silently never surfaced
// any nearby-store candidates. Fixed 2026-09-03.
function storeDistance(locA, locB) {
  const a=STORE_COORDS[locA], b=STORE_COORDS[locB];
  if(!a||!b||!a.lat||!b.lat) return Infinity;
  const R=3959, toR=d=>d*Math.PI/180;
  const dLat=toR(b.lat-a.lat), dLon=toR(b.lon-a.lon);
  const x=Math.sin(dLat/2)**2+Math.cos(toR(a.lat))*Math.cos(toR(b.lat))*Math.sin(dLon/2)**2;
  return R*2*Math.atan2(Math.sqrt(x),Math.sqrt(1-x));
}
// Regional radius per org — Oklahoma stores span ~250mi, FL panhandle ~100mi. Was reading
// STORE_COORDS[loc].org, a field that doesn't exist on that table (constants.js's own getStoreOrg
// is the real org lookup) -- always fell through to 150, so the tighter FL radius never applied.
// Fixed 2026-09-03.
function regionalRadius(loc){return getStoreOrg(loc)==='emerald'?80:150;}

export { MORNING_RULES, visibleToViewer as ruleVisibleToViewer, computeMorningBrief, getLatestBriefDate, MorningBriefPanel, StoreBriefCard, buildBriefHTML, getReportRecipients, storeDistance, regionalRadius, STORE_STAFF, CONTACTS, setLiveStoreStaff, setLiveContacts, seedGmAssignmentsFromStaff, setLiveGmAssignments, gmAssignments, whoIsGM, TodayPaceCard };
// useBriefDarByLoc is already exported inline (export function, above) -- re-exported here isn't
// needed, but noted for discoverability: it's the shared DAR-aggregation hook both MorningBriefPanel
// and CuratedHomePanel (views/curated-home.js) call.
