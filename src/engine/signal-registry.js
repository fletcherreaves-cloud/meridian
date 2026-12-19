// @ts-nocheck
// Signal Registry — metric definitions + extraction engine + custom signal computation
import { priceDailySeries } from './price-events.js';
import { metricSeriesWithSource, METRIC_SOURCES } from './metric-source.js';
import { EVENT_TYPE_GROUPS } from '../constants.js';

// ── Metric Categories ─────────────────────────────────────────────────────────
// source: ds array key; field: row field name; granularity: which modes work;
// better: 'higher'|'lower'|null; aggregate: 'avg'(default)|'sum' for monthly roll-up

export const METRIC_CATEGORIES = [
  {
    key: 'service', label: 'Service', color: '#60a5fa',
    metrics: [
      { key: 'oepe',        label: 'OEPE (sec)',                source: 'opsRows',    field: 'oepe',           granularity: ['daily','monthly'], better: 'lower',  unit: 'sec' },
      { key: 'kvst',        label: 'KVS Time (sec)',             source: 'opsRows',    field: 'kvst',           granularity: ['daily','monthly'], better: 'lower',  unit: 'sec', altField: 'kvsu' },
      { key: 'r2p',         label: 'R2P Front Counter (sec)',    source: 'opsRows',    field: 'r2p',            granularity: ['daily','monthly'], better: 'lower',  unit: 'sec' },
      // better:null, not 'lower' (fixed 2026-10-15, Reports-redesign Phase 1 catalog audit) --
      // metric-source.js's own METRIC_SOURCES header documents park's direction as a
      // DELIBERATE, owner-confirmed non-decision: a real 27-store park%×OEPE quadrant
      // measurement showed the heaviest-parking stores also beat the median on flow, refuting
      // "less parking is always better." This entry disagreed with that ruling (the exact
      // dispatch #77 class of bug its header warns against reintroducing) until now.
      { key: 'parkPct',     label: 'DT Park Rate (%)',           source: 'opsRows',    field: 'park',           granularity: ['daily','monthly'], better: null,  unit: 'pct' },
      { key: 'dtMixPct',    label: 'DT Mix % of Sales',         source: 'laborRows',  field: 'dtPctTotal',     granularity: ['daily','monthly'], better: null,     unit: 'pct' },
      // 2026-10-15 (Reports-redesign Phase 1) -- kvsHealthy has a real metric-source.js chain
      // (kvsHealthy, mode:'any') but never had a registry label; added via AUTO_FIRST_KEY_MAP
      // below like every other bridged entry. better:'higher' is a safe, unambiguous call --
      // "healthy" 2nd-side KVS order usage is definitionally a good thing, not a new direction
      // judgment call the way park's non-monotone ruling was.
      { key: 'kvsHealthy', label: 'KVS Healthy Usage %',        source: 'glimpseRows', field: 'kvsHealthy',     granularity: ['daily','monthly'], better: 'higher', unit: 'pct' },
    ],
  },
  {
    key: 'sales', label: 'Sales', color: '#f5bc00',
    metrics: [
      { key: 'sales',       label: 'Daily Sales ($)',            source: 'laborRows',  field: 'sales',          granularity: ['daily','monthly'], better: 'higher', unit: '$' },
      { key: 'gc',          label: 'Guest Count',                source: 'laborRows',  field: 'gc',             granularity: ['daily','monthly'], better: 'higher', unit: 'guests' },
      { key: 'avgCheck',    label: 'Avg Check ($)',              source: 'laborRows',  field: 'avgCheck',       granularity: ['daily','monthly'], better: 'higher', unit: '$' },
      { key: 'salesVsLY',   label: 'Sales vs LY (%)',           source: 'fobRows',    field: 'salesVsLY',      granularity: ['monthly'],        better: 'higher', unit: 'pct' },
      // 2026-10-15 (Reports-redesign Phase 1) -- projGC/projSales are QSRSoft's own plan/forecast
      // figures (DAR proj_total_transactions/proj_sales_dollars). better:null -- a projection
      // isn't a performance direction, it's a baseline to compare the real figure against.
      { key: 'projGC',      label: 'LifeLenz Forecast Guest Count', source: 'qsrActSummaryRows', field: 'projGC', granularity: ['daily','monthly'], better: null, unit: 'guests' },
      { key: 'projSales',   label: 'LifeLenz Forecast Sales ($)', source: 'qsrActSummaryRows', field: 'projSales', granularity: ['daily','monthly'], better: null, unit: '$' },
    ],
  },
  {
    key: 'labor', label: 'Labor', color: '#a78bfa',
    metrics: [
      { key: 'laborPct',    label: 'Labor % of Sales',          source: 'laborRows',  field: 'laborPct',       granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'tpph',        label: 'TPPH (Trans/Person-Hr)',    source: 'laborRows',  field: 'tpph',           granularity: ['daily','monthly'], better: 'higher', unit: 'trans' },
      { key: 'avgRate',     label: 'Avg Wage Rate ($/hr)',      source: 'laborRows',  field: 'avgRate',        granularity: ['daily','monthly'], better: null,     unit: '$/hr' },
      { key: 'otHrs',       label: 'OT Hours',                  source: 'laborRows',  field: 'otHrs',          granularity: ['daily','monthly'], better: 'lower',  unit: 'hrs', aggregate: 'sum' },
      { key: 'schedGap',    label: 'Schedule Gap vs Ideal (hrs)',source: 'schedRows',  field: 'schVsIdealDiff', granularity: ['daily','monthly'], better: null,     unit: 'hrs' },
      // 2026-11-01 — LifeLenz Data Explorer "Schedule Variance" (scripts/lifelenz-schedule-
      // variance-pull.mjs). source is the per-(loc,date) aggregate src/engine/schedule-
      // discipline.js's dailyScheduleVariance() computes from the raw edit-event rows (App.js
      // wires it into ds.scheduleVarianceDailyRows), not the raw rows themselves -- same
      // one-row-per-(loc,date) shape every other metric here expects. aggregate:'sum' matches
      // otHrs/otDollar above: these are COUNT/dollar totals for the day, not something to
      // average. better:'lower' — frequent, costly post-publish schedule edits are a planning-
      // discipline signal, not a neutral one (src/engine/schedule-discipline.js's own header has
      // the full reasoning).
      { key: 'scheduleEditCount', label: 'Schedule Edits (post-publish)', source: 'scheduleVarianceDailyRows', field: 'editCount', granularity: ['daily','monthly'], better: 'lower', unit: 'edits', aggregate: 'sum' },
      { key: 'scheduleCostVariance', label: 'Schedule Edit Cost Impact ($)', source: 'scheduleVarianceDailyRows', field: 'costVarianceSum', granularity: ['daily','monthly'], better: 'lower', unit: '$', aggregate: 'sum' },
      // 2026-11-01 — LifeLenz Data Explorer "Compliance Audit": real labor-compliance violations
      // (meal/rest break, minor-labor, etc.) with a $ cost/hours penalty. better:'lower' — more
      // violations and more penalty $ are both strictly worse (src/engine/compliance-audit.js's
      // own header has the full reasoning).
      { key: 'complianceViolationCount', label: 'Compliance Violations', source: 'complianceAuditDailyRows', field: 'violationCount', granularity: ['daily','monthly'], better: 'lower', unit: 'violations', aggregate: 'sum' },
      { key: 'complianceCostPenalty', label: 'Compliance Cost Penalty ($)', source: 'complianceAuditDailyRows', field: 'costPenaltySum', granularity: ['daily','monthly'], better: 'lower', unit: '$', aggregate: 'sum' },
      // ── 2026-10-15 (Reports-redesign Phase 1 catalog audit) ──────────────────────────────
      // The 15 entries below all have real metric-source.js chains (confirmed by the full-file
      // audit backing memory/project-reports-redesign.md) but never had a registry label --
      // added via AUTO_FIRST_KEY_MAP so they resolve through the exact same bridge every other
      // labor metric above does, not a second resolution path. `better` is set ONLY where it's
      // an unambiguous, non-controversial call (otDollar mirrors otHrs' already-settled
      // direction; spph mirrors tpph's higher-is-better shape, and is the exact metric
      // metric-source.js's own ROLLUP CAVEAT comment measured a Sum/Sum-vs-mean-of-daily gap
      // on). Every SIGNED-GAP metric (actVsNeed, oppCostDollar, oppCostPct, actVsSched,
      // actVsSchedOpp) gets better:null, deliberately -- same "closer to zero isn't lower or
      // higher" reasoning metric-source.js's own header already applies to actVsNeed, now
      // carried consistently to its dollar/% opportunity-cost siblings rather than inventing a
      // new, un-vetted direction call for them here.
      { key: 'otDollar',        label: 'OT Dollars ($)',                  source: 'opsLaborRows', field: 'otDollar',       granularity: ['daily','monthly'], better: 'lower', unit: '$', aggregate: 'sum' },
      { key: 'crewHrs',         label: 'Crew (Punched) Hours',            source: 'opsLaborRows', field: 'crewHrs',        granularity: ['daily','monthly'], better: null, unit: 'hrs', aggregate: 'sum' },
      { key: 'actVsNeed',       label: 'Actual vs Needed Hours (gap)',    source: 'qsrActSummaryRows', field: 'actVsNeed', granularity: ['daily','monthly'], better: null, unit: 'hrs' },
      { key: 'floorMgmtNeeded', label: 'Floor Management Needed (hrs)',   source: 'schedRows', field: 'needFloor',       granularity: ['daily','monthly'], better: null, unit: 'hrs' },
      { key: 'floorHrsSched',   label: 'Floor Hours Scheduled',           source: 'schedRows', field: 'schFloor',        granularity: ['daily','monthly'], better: null, unit: 'hrs' },
      { key: 'variableNeeded',  label: 'Variable Labor Needed (hrs)',     source: 'schedRows', field: 'needVLH',         granularity: ['daily','monthly'], better: null, unit: 'hrs' },
      { key: 'fixedContractHrs',label: 'Fixed Contract Hours',            source: 'schedRows', field: 'fixGuideHrs',     granularity: ['daily','monthly'], better: null, unit: 'hrs' },
      { key: 'schedHrs',        label: 'Total Scheduled Hours',           source: 'schedRows', field: 'schedTotHrs',     granularity: ['daily','monthly'], better: null, unit: 'hrs' },
      { key: 'salaryMgrHrs',    label: 'Salaried Manager Hours',          source: 'schedRows', field: 'salMgrHrs',       granularity: ['daily','monthly'], better: null, unit: 'hrs' },
      { key: 'oppCostDollar',   label: 'Opportunity Cost ($)',    source: 'schedRows', field: 'oppCostDollar',   granularity: ['daily','monthly'], better: null, unit: '$' },
      { key: 'oppCostPct',      label: 'Opportunity Cost (% of sales)', source: 'schedRows', field: 'oppCostPct', granularity: ['daily','monthly'], better: null, unit: 'pct' },
      { key: 'actVsSched',      label: 'Actual vs Scheduled Hours (gap)', source: 'schedRows', field: 'actVsSched',      granularity: ['daily','monthly'], better: null, unit: 'hrs' },
      { key: 'actVsSchedOpp',   label: 'Act-vs-Sched Opportunity ($)', source: 'schedRows', field: 'actVsSchedOpp', granularity: ['daily','monthly'], better: null, unit: '$' },
      { key: 'spph',            label: 'Sales Per Person-Hour ($/hr)',    source: 'qsrActSummaryRows', field: 'spph',    granularity: ['daily','monthly'], better: 'higher', unit: '$/hr' },
    ],
  },
  {
    key: 'food_cost', label: 'Food Cost', color: 'var(--crit)',
    metrics: [
      { key: 'fobPct',      label: 'FOB % (Food Over Base)',    source: 'fobRows',    field: 'fobPct',         granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'baseFoodPct', label: 'Base Food %',               source: 'fobRows',    field: 'baseFoodPct',    granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'compWaste',   label: 'Comp Waste %',              source: 'fobRows',    field: 'compWaste',      granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'rawWaste',    label: 'Raw Waste %',               source: 'fobRows',    field: 'rawWaste',       granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'condiment',   label: 'Condiment %',               source: 'fobRows',    field: 'condiment',      granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'empMeal',     label: 'Emp Meal %',                source: 'fobRows',    field: 'empMeal',        granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'statVar',     label: 'Stat Variance %',           source: 'fobRows',    field: 'statVar',        granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'unexplained', label: 'Unexplained Diff %',        source: 'fobRows',    field: 'unexplained',    granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'discCoupon',  label: 'Disc Coupon %',             source: 'fobRows',    field: 'discCoupon',     granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'pLFoodPct',   label: 'P&L Food Cost %',          source: 'fobRows',    field: 'pLFoodPct',      granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'pLPaperPct',  label: 'P&L Paper Cost %',         source: 'fobRows',    field: 'pLPaperPct',     granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
    ],
  },
  {
    key: 'controls', label: 'Controls', color: '#fb923c',
    metrics: [
      { key: 'discPct',     label: 'Discount %',                source: 'ctrlRows',   field: 'discPct',        granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'discCnt',     label: 'Discount (count)',           source: 'ctrlRows',   field: 'discCnt',        granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'discAmt',     label: 'Discount ($)',               source: 'ctrlRows',   field: 'discAmt',        granularity: ['daily','monthly'], better: 'lower',  unit: '$',    aggregate: 'sum' },
      { key: 'promoPct',    label: 'Promo %',                   source: 'ctrlRows',   field: 'promoPct',       granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'promoCnt',    label: 'Promo (count)',              source: 'ctrlRows',   field: 'promoCnt',       granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'promoAmt',    label: 'Promo ($)',                  source: 'ctrlRows',   field: 'promoAmt',       granularity: ['daily','monthly'], better: 'lower',  unit: '$',    aggregate: 'sum' },
      { key: 'cashOSPct',   label: 'Cash Over/Short %',         source: 'ctrlRows',   field: 'cashOSPct',      granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'cashOSAmt',   label: 'Cash Over/Short ($)',       source: 'ctrlRows',   field: 'cashOSAmt',      granularity: ['daily','monthly'], better: 'lower',  unit: '$',    aggregate: 'sum' },
      { key: 'drawerOpens', label: 'Drawer Opens (count)',       source: 'ctrlRows',   field: 'drawerOpens',    granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'posOverCnt',  label: 'POS Override (count)',       source: 'ctrlRows',   field: 'posOverCnt',     granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'posOverAmt',  label: 'POS Override ($)',           source: 'ctrlRows',   field: 'posOverAmt',     granularity: ['daily','monthly'], better: 'lower',  unit: '$',    aggregate: 'sum' },
      { key: 'manualRefAmt',label: 'Manual Refund ($)',          source: 'ctrlRows',   field: 'manualRefAmt',   granularity: ['daily','monthly'], better: 'lower',  unit: '$',    aggregate: 'sum' },
      { key: 'cashRefCnt',  label: 'Cash Refund (count)',        source: 'ctrlRows',   field: 'cashRefCnt',     granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'cashRefAmt',  label: 'Cash Refund ($)',            source: 'ctrlRows',   field: 'cashRefAmt',     granularity: ['daily','monthly'], better: 'lower',  unit: '$',    aggregate: 'sum' },
      { key: 'cashlessRefCnt',label:'Cashless Refund (count)',   source: 'ctrlRows',   field: 'cashlessRefCnt', granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'cashlessRefAmt',label:'Cashless Refund ($)',       source: 'ctrlRows',   field: 'cashlessRefAmt', granularity: ['daily','monthly'], better: 'lower',  unit: '$',    aggregate: 'sum' },
      { key: 'tRedBPct',    label: 'T-Reds Before Total %',     source: 'ctrlRows',   field: 'tRedBPct',       granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'tRedBCnt',    label: 'T-Reds Before Total (count)',source: 'ctrlRows',  field: 'tRedBCnt',       granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'tRedAPct',    label: 'T-Reds After Total %',      source: 'ctrlRows',   field: 'tRedAPct',       granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'tRedACnt',    label: 'T-Reds After Total (count)', source: 'ctrlRows',   field: 'tRedACnt',       granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      // 2026-10-15 (Reports-redesign Phase 1) -- 5 more real metric-source.js chains with no
      // prior registry label, same AUTO_FIRST_KEY_MAP bridge treatment as everything above.
      // better:null throughout -- meal $/counts and deposit $ are operational facts, not a
      // direction this app has ever ruled on (unlike discount/refund/override, which are all
      // loss-prevention metrics where "more" is unambiguously worse).
      { key: 'empMealAmt',  label: 'Employee Meal ($)',          source: 'glimpseRows', field: 'empMealAmt',    granularity: ['daily','monthly'], better: null, unit: '$', aggregate: 'sum' },
      { key: 'mgrMealAmt',  label: 'Manager Meal ($)',           source: 'glimpseRows', field: 'mgrMealAmt',    granularity: ['daily','monthly'], better: null, unit: '$', aggregate: 'sum' },
      { key: 'depositAmt',  label: 'Deposit ($)',                source: 'ctrlRows',    field: 'depositAmt',    granularity: ['daily','monthly'], better: null, unit: '$', aggregate: 'sum' },
      { key: 'empMealCnt',  label: 'Employee Meal (count)',      source: 'glimpseRows', field: 'empMealCnt',    granularity: ['daily','monthly'], better: null, unit: 'count', aggregate: 'sum' },
      { key: 'mgrMealCnt',  label: 'Manager Meal (count)',       source: 'glimpseRows', field: 'mgrMealCnt',    granularity: ['daily','monthly'], better: null, unit: 'count', aggregate: 'sum' },
    ],
  },
  {
    key: 'customer', label: 'Customer (SMG)', color: '#34d399',
    metrics: [
      { key: 'osat5',       label: 'OSAT 5★ %',                source: 'smgFullscale', field: 'osat5',        granularity: ['monthly'],        better: 'higher', unit: 'pct' },
      { key: 'osatTop2',    label: 'OSAT Top-2 Box %',         source: 'smgFullscale', field: 'osatTop2',     granularity: ['monthly'],        better: 'higher', unit: 'pct' },
      { key: 'osatB2B',     label: 'B2B % (No Problem)',       source: 'smgFullscale', field: 'osatB2B',      granularity: ['monthly'],        better: 'higher', unit: 'pct' },
      { key: 'accuracyB2B', label: 'Accuracy B2B %',           source: 'smgFullscale', field: 'accuracyB2B',  granularity: ['monthly'],        better: 'higher', unit: 'pct' },
      { key: 'dtProblem',   label: 'DT Problem %',             source: 'smgFullscale', field: 'dtProblem',    granularity: ['monthly'],        better: 'lower',  unit: 'pct' },
      { key: 'overallProblem',label:'Overall Problem %',        source: 'smgFullscale', field: 'overallProblem',granularity: ['monthly'],       better: 'lower',  unit: 'pct' },
      // VOICE Performance report (monthly point-in-time) — richer outcomes the
      // FullScale export doesn't carry: DT vs In-Restaurant satisfaction split
      // and product-quality B2B rates. Source ds.smgVoicePerf, report_type=monthly.
      // pctAlready:true (dispatch finding-trend-explorer-pct-scale-2026-12-15) -- unlike almost
      // every other unit:'pct' metric in this registry (stored as a 0-1 fraction per parsePct's
      // own convention, confirmed in metric-source.js's many "fraction, not percent" comments),
      // smg_voice_performance's own columns are written ALREADY multiplied by 100 -- live-measured
      // (service-role): dt_sat:63, fries_b2b:20, not 0.63/0.20. fmtMetricValue below must NOT
      // multiply these by 100 again.
      { key: 'vpDtSat',     label: 'DT Satisfaction % (VOICE)', source: 'smgVoicePerf', field: 'dt_sat',        granularity: ['monthly'],        better: 'higher', unit: 'pct', pctAlready: true },
      { key: 'vpIrSat',     label: 'In-Restaurant Sat % (VOICE)',source:'smgVoicePerf', field: 'ir_sat',        granularity: ['monthly'],        better: 'higher', unit: 'pct', pctAlready: true },
      { key: 'vpQualityB2B',label: 'Overall Quality B2B % (VOICE)',source:'smgVoicePerf',field:'quality_b2b',  granularity: ['monthly'],        better: 'higher', unit: 'pct', pctAlready: true },
      { key: 'vpFriesB2B',  label: 'Fries Quality B2B % (VOICE)',source:'smgVoicePerf', field: 'fries_b2b',     granularity: ['monthly'],        better: 'higher', unit: 'pct', pctAlready: true },
      { key: 'vpSnackB2B',  label: 'Snack Wrap B2B % (VOICE)', source: 'smgVoicePerf', field: 'snack_wrap_b2b', granularity: ['monthly'],        better: 'higher', unit: 'pct', pctAlready: true },
    ],
  },
  // ── Cloud / auto-emailed streams ────────────────────────────────────────────
  // These read from the daily-synced Supabase tables (fresh on every device),
  // not manual uploads. Prefixed keys keep them distinct from the manual metrics
  // above so existing saved signals are untouched. See memory/project-data-redundancy.md.
  {
    key: 'glimpse', label: 'Daily Glimpse (Cloud)', color: '#38bdf8',
    metrics: [
      { key: 'glSales',      label: 'Net Sales $ · cloud',       source: 'glimpseRows', field: 'allNetSales',    granularity: ['daily','monthly'], better: 'higher', unit: '$' },
      { key: 'glGC',         label: 'Guest Count · cloud',       source: 'glimpseRows', field: 'gc',             granularity: ['daily','monthly'], better: 'higher', unit: 'guests' },
      { key: 'glLaborPct',   label: 'Labor % · cloud',           source: 'glimpseRows', field: 'laborPct',       granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'glPromoPct',   label: 'Promo % · cloud',           source: 'glimpseRows', field: 'promoPct',       granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'glPromoAmt',   label: 'Promo $ · cloud',           source: 'glimpseRows', field: 'promoAmt',       granularity: ['daily','monthly'], better: 'lower',  unit: '$', aggregate: 'sum' },
      { key: 'glPosOverCnt', label: 'POS Override count · cloud', source: 'glimpseRows', field: 'posOverCnt',     granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'glPosOverAmt', label: 'POS Override $ · cloud',    source: 'glimpseRows', field: 'posOverAmt',     granularity: ['daily','monthly'], better: 'lower',  unit: '$', aggregate: 'sum' },
      { key: 'glCashOSPct',  label: 'Cash Over/Short % · cloud', source: 'glimpseRows', field: 'cashOSPct',      granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'glTRedVoid',   label: 'T-Red Voids (count) · cloud',source: 'glimpseRows', field: 'tRedVoidCnt',   granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'glTRedDel',    label: 'T-Red Deletes (count) · cloud',source: 'glimpseRows',field:'tRedDeletedCnt',granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'glOepe',       label: 'OEPE (sec) · cloud',        source: 'glimpseRows', field: 'oepe',           granularity: ['daily','monthly'], better: 'lower',  unit: 'sec' },
      { key: 'glKvst',       label: 'KVS Time (sec) · cloud',    source: 'glimpseRows', field: 'kvst',           granularity: ['daily','monthly'], better: 'lower',  unit: 'sec' },
      // better:null -- same park-direction ruling as parkPct above, same fix.
      { key: 'glParkedPct',  label: 'DT Park Rate % · cloud',    source: 'glimpseRows', field: 'parkedPct',      granularity: ['daily','monthly'], better: null,  unit: 'pct' },
      { key: 'glDigitalPct', label: 'Digital % of Sales · cloud', source: 'glimpseRows', field: 'digitalPctSales',granularity: ['daily','monthly'], better: null,    unit: 'pct' },
      { key: 'glAppPct',     label: 'App % of Sales · cloud',    source: 'glimpseRows', field: 'appPctSales',    granularity: ['daily','monthly'], better: null,     unit: 'pct' },
    ],
  },
  {
    key: 'cash', label: 'Cash Sheet (Cloud)', color: '#22d3ee',
    metrics: [
      { key: 'csCashRefCnt', label: 'Cash Refund (count) · cloud',source: 'cashRows',  field: 'cashRefCnt',     granularity: ['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'csCashRefAmt', label: 'Cash Refund $ · cloud',     source: 'cashRows',   field: 'cashRefAmt',     granularity: ['daily','monthly'], better: 'lower',  unit: '$', aggregate: 'sum' },
      { key: 'csCashlessRefCnt',label:'Cashless Refund (count) · cloud',source:'cashRows',field:'cashlessRefCnt',granularity:['daily','monthly'], better: 'lower',  unit: 'count', aggregate: 'sum' },
      { key: 'csCashlessRefAmt',label:'Cashless Refund $ · cloud',source:'cashRows',   field: 'cashlessRefAmt', granularity: ['daily','monthly'], better: 'lower',  unit: '$', aggregate: 'sum' },
      { key: 'cs3poSales',   label: '3PO Sales $ · cloud',       source: 'cashRows',   field: 'total3poSales',  granularity: ['daily','monthly'], better: null,     unit: '$', aggregate: 'sum' },
      { key: 'csCashOSPct',  label: 'Cash Over/Short % · cloud', source: 'cashRows',   field: 'cashOSPct',      granularity: ['daily','monthly'], better: 'lower',  unit: 'pct' },
      { key: 'csPosOverAmt', label: 'POS Override $ · cloud',    source: 'cashRows',   field: 'posOverAmt',     granularity: ['daily','monthly'], better: 'lower',  unit: '$', aggregate: 'sum' },
    ],
  },
  {
    key: 'ledger', label: 'Sales Ledger (Cloud)', color: '#818cf8',
    metrics: [
      { key: 'slSales',      label: 'Net Sales $ · cloud',       source: 'salesLedgerRows', field: 'allNetSales', granularity: ['daily','monthly'], better: 'higher', unit: '$' },
      { key: 'slSalesVsLY',  label: 'Sales vs LY % · cloud',     source: 'salesLedgerRows', field: 'salesVsLYPct',granularity: ['daily','monthly'], better: 'higher', unit: 'pct' },
      { key: 'slDtPct',      label: 'DT % of Sales · cloud',     source: 'salesLedgerRows', field: 'dtPctTotal',  granularity: ['daily','monthly'], better: null,     unit: 'pct' },
      { key: 'slDelivPct',   label: 'Delivery % of Sales · cloud',source:'salesLedgerRows', field: 'delivPctTotal',granularity: ['daily','monthly'], better: null,   unit: 'pct' },
      { key: 'slMopPct',     label: 'MOP % of Sales · cloud',    source: 'salesLedgerRows', field: 'mopPctTotal', granularity: ['daily','monthly'], better: null,     unit: 'pct' },
      { key: 'slKioskPct',   label: 'Kiosk % of Sales · cloud',  source: 'salesLedgerRows', field: 'kioskPctTotal',granularity: ['daily','monthly'], better: null,    unit: 'pct' },
      { key: 'slFcPct',      label: 'Front Counter % · cloud',   source: 'salesLedgerRows', field: 'fcPctTotal',  granularity: ['daily','monthly'], better: null,     unit: 'pct' },
    ],
  },
  {
    key: 'daractivity', label: 'DAR Summary (Cloud)', color: '#2dd4bf',
    metrics: [
      { key: 'qaSales',      label: 'Product Sales $ · cloud',   source: 'qsrActSummaryRows', field: 'sales',    granularity: ['daily','monthly'], better: 'higher', unit: '$' },
      { key: 'qaGC',         label: 'Guest Count · cloud',       source: 'qsrActSummaryRows', field: 'gc',       granularity: ['daily','monthly'], better: 'higher', unit: 'guests' },
      // pctAlready:true -- qsrActSummaryRows.salesVsLYPct is written by supabase.js's own
      // _yoyPct() helper as `g * 100` (an already-scaled percent, e.g. 5.3 for 5.3%), unlike its
      // sibling slSalesVsLY (salesLedgerRows.salesVsLYPct), which IS a 0-1 fraction (live-
      // measured both: qsrActSummaryRows read a real 2026-12-13 value out of range for a fraction
      // while sales_ledger_daily's sales_vs_ly_pct read 0.0198/-0.1428/0.109 etc. for the same
      // date/stores) -- the two "same concept, different source" metrics do NOT share a storage
      // convention. See finding-trend-explorer-pct-scale-2026-12-15.md.
      { key: 'qaSalesVsLY',  label: 'Sales vs LY % · cloud',     source: 'qsrActSummaryRows', field: 'salesVsLYPct',granularity: ['daily','monthly'], better: 'higher', unit: 'pct', pctAlready: true },
      { key: 'qaActHrs',     label: 'Actual Labor Hrs · cloud',  source: 'qsrActSummaryRows', field: 'actHrs',   granularity: ['daily','monthly'], better: null,     unit: 'hrs', aggregate: 'sum' },
      { key: 'qaNeedHrs',    label: 'Needed Labor Hrs · cloud',  source: 'qsrActSummaryRows', field: 'needHrs',  granularity: ['daily','monthly'], better: null,     unit: 'hrs', aggregate: 'sum' },
    ],
  },
  // ── Weather (auto — Open-Meteo → weatherRows) ───────────────────────────────
  // Daily station weather per store. Lets the Scanner surface weather↔sales/traffic
  // relationships (Notes 28 #3). Temps drop 0 as missing (0°F never happens in
  // FL/OK); rain keeps 0 (a real "no-rain" day — dropping it would only correlate
  // rainy days, which is exactly the wrong thing to do).
  {
    key: 'weather', label: 'Weather', color: '#7dd3fc',
    metrics: [
      { key: 'wxTmax', label: 'High Temp (°F)',   source: 'weatherRows', field: 'tmax', granularity: ['daily','monthly'], better: null, unit: '°F' },
      { key: 'wxTmin', label: 'Low Temp (°F)',    source: 'weatherRows', field: 'tmin', granularity: ['daily','monthly'], better: null, unit: '°F' },
      { key: 'wxTavg', label: 'Avg Temp (°F)',    source: 'weatherRows', field: 'davg', granularity: ['daily','monthly'], better: null, unit: '°F' },
      { key: 'wxRain', label: 'Rainfall (in)',    source: 'weatherRows', field: 'rain', granularity: ['daily','monthly'], better: null, unit: 'in', allowZero: true },
      { key: 'wxWind', label: 'Wind Speed (mph)', source: 'weatherRows', field: 'wspd', granularity: ['daily','monthly'], better: null, unit: 'mph' },
    ],
  },
  // ── Pricing (derived from ds.pmixRows via src/engine/price-events.js) ────────
  // Dispatch20 addendum, 2026-08-18 — Meridian could not see a price change: forecast
  // models calibrated straight through repricing weeks, and Signal Lab/Scanner had no
  // way to correlate on the single largest deliberate lever the business pulls. Three
  // metrics from the same confirmed-step detector (14-day-flat-before/after; the naive
  // day-over-day tier diff is pure noise — independently re-measured, 50-170+ "changes"
  // per store on literally every date including a control date with no known event).
  // daysSinceChange is the only one useful monthly (a ramp); the other two are event-day
  // spikes, same shape as the Controls count/$ metrics, so daily-only.
  {
    key: 'pricing', label: 'Pricing', color: '#f472b6',
    metrics: [
      { key: 'pxDaysSince', label: 'Days Since Price Change', source: '__priceEvents', field: 'daysSinceChange', granularity: ['daily','monthly'], better: null, unit: 'days' },
      { key: 'pxItemsChanged', label: 'Items Repriced', source: '__priceEvents', field: 'itemsChanged', granularity: ['daily'], better: null, unit: 'count', allowZero: true },
      // pctAlready:true -- price-events.js's stepPct is computed as `((newPrice-oldPrice)/
      // oldPrice)*100`, an already-scaled percent, not this registry's usual 0-1 fraction.
      { key: 'pxMeanStepPct', label: 'Mean Price Step %', source: '__priceEvents', field: 'meanStepPct', granularity: ['daily'], better: null, unit: 'pct', allowZero: true, pctAlready: true },
    ],
  },
  // ── Calendar (synthesized from the date — no source table) ───────────────────
  // Day-of-week / calendar factors so common-sense patterns surface in the Scanner
  // and Signal Lab (Notes 28 #4), not just raw metric pairs. Each is a 0/1 flag per
  // (loc, date), so a Pearson vs sales/traffic reads as the day's lift (point-
  // biserial). Friday is broken out on purpose — the Filet-O-Fish-Fridays anchor
  // for the eventual product-mix correlation (Notes 28 #5). Daily-only: a weekend
  // flag averaged over a month is ~constant and meaningless.
  {
    key: 'calendar', label: 'Calendar', color: '#fbbf24',
    metrics: [
      { key: 'calWeekend', label: 'Weekend (Sat/Sun)', source: '__calendar', field: 'weekend', granularity: ['daily'], better: null, unit: 'flag', allowZero: true },
      { key: 'calFri',     label: 'Friday',            source: '__calendar', field: 'friday',  granularity: ['daily'], better: null, unit: 'flag', allowZero: true },
      { key: 'calMon',     label: 'Monday',            source: '__calendar', field: 'monday',  granularity: ['daily'], better: null, unit: 'flag', allowZero: true },
    ],
  },
  // ── Logged Events (Quick-Capture Phase 1, memory/plan-overnight-notes-72-2026-11-06.md §1,
  // task #101) — human-logged org_events, synthesized into a 0/1 flag per (loc, date) same shape
  // as Calendar above, so a logged event becomes one more correlatable series in the Scanner's
  // existing Pearson/Spearman sweep. One flag per EVENT_TYPE_GROUPS category (constants.js) rather
  // than per individual event_type (~50 keys) — the plan doc's own "don't over-build it" call;
  // category-level is still specific enough to be useful ("did a Weather event land near this
  // sales dip") without bloating METRIC_FLAT the way a per-type listing would. Store-scoped
  // events only (scope==='store') — a district/state-scoped event (e.g. a company holiday) isn't
  // counted per-store here yet; that's real but deliberately out of Phase 1's scope.
  {
    key: 'events', label: 'Logged Events', color: '#34d399',
    metrics: EVENT_TYPE_GROUPS.map(g => ({
      key: 'evt_' + _evtGroupSlug(g.label), label: g.label + ' logged', source: '__events',
      field: g.items, granularity: ['daily'], better: null, unit: 'flag', allowZero: true,
    })),
  },
];

// Calendar field synthesizers (date → 0/1 flag). Keyed by the metric's `field`.
const CAL_FIELDS = {
  weekend: d => (d.getDay() === 0 || d.getDay() === 6) ? 1 : 0,
  friday:  d => d.getDay() === 5 ? 1 : 0,
  monday:  d => d.getDay() === 1 ? 1 : 0,
};
// Daily-grained real sources whose (loc, date) coverage defines the universe a
// calendar metric is generated over, so it intersects cleanly with any metric.
const _CAL_SRC = ['laborRows','opsRows','ctrlRows','glimpseRows','salesLedgerRows','qsrActSummaryRows','cashRows','weatherRows'];

// Slug for an EVENT_TYPE_GROUPS label ("⛈ Weather" -> "weather") -- stable key suffix for the
// Logged Events metrics below. Strips emoji/non-alnum, lowercases.
function _evtGroupSlug(label) {
  return String(label || '').replace(/[^a-zA-Z0-9]+/g, ' ').trim().toLowerCase().replace(/\s+/g, '_') || 'other';
}
// Index ds.orgEventRows (loadOrgEvents()'s shape -- loc/dateStart/dateEnd/type/scope) by
// (loc, date) -> Set of event_type for every STORE-scoped event whose span covers that date.
// Cached by array identity, same discipline as _priceDailySeriesCached below (the Scanner calls
// extractMetricValues once per Logged Events metric per pass -- 7x for this category alone).
let _evtIndexCache = null, _evtIndexSrc = null;
function _eventsIndex(rows) {
  if (rows === _evtIndexSrc) return _evtIndexCache;
  const idx = new Map();
  for (const r of rows || []) {
    if (!r || r.scope !== 'store' || !r.loc || !r.dateStart) continue;
    const loc = _normLoc(r.loc);
    const start = new Date(String(r.dateStart) + 'T00:00:00');
    const end = r.dateEnd ? new Date(String(r.dateEnd) + 'T00:00:00') : start;
    if (isNaN(+start) || isNaN(+end)) continue;
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const k = loc + '_' + _dKey(d);
      if (!idx.has(k)) idx.set(k, new Set());
      idx.get(k).add(r.type || 'other');
    }
  }
  _evtIndexSrc = rows; _evtIndexCache = idx;
  return idx;
}

// Flat lookup by key
export const METRIC_FLAT = {};
for (const cat of METRIC_CATEGORIES) {
  for (const m of cat.metrics) {
    METRIC_FLAT[m.key] = { ...m, category: cat.key, categoryLabel: cat.label, categoryColor: cat.color };
  }
}

// ── Product Mix items (dynamic per-item metric resolver) ─────────────────────
// Dispatch #169 (Notes 28 #5, Filet-O-Fish-Fridays). Unlike every category above
// — Weather, Calendar, Pricing — product mix is per-ITEM, and there is no fixed
// small list: a 20-date/27-store sample of qsr_product_mix (2026-08-27, 207,966
// rows, ~89% of one full district-day count so this is not a 1000-row toy)
// found 699 distinct menuItemNumbers, and the real full-history count is almost
// certainly higher (a bigger earlier sample of just 1000 rows already found
// 391). Hand-listing that many as METRIC_CATEGORIES entries would bloat
// METRIC_FLAT 20x+ and make the Scanner's O(n²) pairwise sweep combinatorially
// explode. So an item is never a static registry entry — it's a key SHAPE,
// `pmixItem:<menuItemNumber>`, that findMetric()/extractMetricValues() resolve
// on the fly, reusing the exact "derived, no static source table" pattern
// __calendar/__priceEvents already established above.
//
// Concentration (same measurement): top 10 items = 25.7% of units sold, top 50
// = 60.5%, top 100 = 78.1%, top 150 ≈ 87%, top 200 = 91.7%, long tail of 500+
// items each selling in the single digits over 20 sample-days. This backs the
// Scanner's item-coverage design below (PMIX_SCANNER_TOP_N) — a bounded top-N
// by volume captures the overwhelming majority of real signal without sweeping
// the full 700+-item long tail.
// How many items (by volume) the Scanner's opt-in item sweep considers — see
// scanAllPairs's includeItems block below for the full tradeoff writeup.
export const PMIX_SCANNER_TOP_N = 150;

const PMIX_ITEM_PREFIX = 'pmixItem:';
export function pmixItemKey(itemCode) { return PMIX_ITEM_PREFIX + itemCode; }
export function isPmixItemKey(key) { return typeof key === 'string' && key.startsWith(PMIX_ITEM_PREFIX); }
export function pmixItemCodeFromKey(key) { return isPmixItemKey(key) ? key.slice(PMIX_ITEM_PREFIX.length) : null; }

// item code -> best-known display desc, filled in as pmixItemsIndex() scans real
// rows. Session-lifetime (not per-ds): an item's display name doesn't change
// once seen (schema-product-mix.sql: "Never GROUP BY item name/description...
// desc_ is for display only"), so this only ever improves on a cold-start
// generic "Item #<code>" label, never goes stale mid-session. Exists because
// findMetric(key) is called all over signals.js (CSV export, saved-signal list
// rows) long after the ds that produced the computation is out of scope, so a
// label lookup can't require ds to be threaded through every call site.
const _pmixItemLabelCache = new Map();
onDeviceCacheClear(() => { _pmixItemLabelCache.clear(); _evtIndexCache = null; _evtIndexSrc = null; });

// Full item catalog for one ds.pmixRows array, sorted by total soldQty desc —
// the source for both the Signal Lab item picker (search the real list, not a
// 700-entry <select>) and the Scanner's top-N cap. Memoized by array identity,
// same WeakMap-per-call pattern as _priceSeriesCache below (pmixRows is a fresh
// array only when the underlying data actually reloads).
const _pmixItemsIndexCache = new WeakMap();
export function pmixItemsIndex(pmixRows) {
  if (!pmixRows || !pmixRows.length) return [];
  const cached = _pmixItemsIndexCache.get(pmixRows);
  if (cached) return cached;
  const byItem = new Map();
  for (const r of pmixRows) {
    if (r.item == null) continue;
    const code = String(r.item);
    let e = byItem.get(code);
    if (!e) { e = { item: code, desc: r.desc || null, familyGroup: r.familyGroup || null, totalSoldQty: 0 }; byItem.set(code, e); }
    if (r.soldQty != null && !isNaN(r.soldQty)) e.totalSoldQty += r.soldQty;
    if (!e.desc && r.desc) e.desc = r.desc;
    if (!e.familyGroup && r.familyGroup) e.familyGroup = r.familyGroup;
  }
  const list = Array.from(byItem.values())
    .map(e => ({ item: e.item, desc: e.desc || `Item #${e.item}`, familyGroup: e.familyGroup, totalSoldQty: e.totalSoldQty }))
    .sort((a, b) => b.totalSoldQty - a.totalSoldQty);
  for (const e of list) _pmixItemLabelCache.set(e.item, e.desc);
  _pmixItemsIndexCache.set(pmixRows, list);
  return list;
}

// Synthesizes a metric def for a `pmixItem:<code>` key on the fly — the dynamic
// equivalent of a hand-written METRIC_CATEGORIES entry.
//
// allowZero:true is deliberate (dispatch-169.md #5): "0 Filet-O-Fish sold on a
// Tuesday" is real, informative signal for a Friday-vs-other-days comparison,
// not missing data the way a 0 usually is elsewhere in this registry. BUT —
// measured, not assumed — scripts/qsrsoft-pmix-pull.mjs already filters
// soldQty<=0 rows out before upsert ("catalog placeholders"), so a true 0-sold
// day for an item currently never reaches ds.pmixRows as a row at all; it shows
// up as an ABSENT (loc,date) pair in extractMetricValues below, identical to a
// day the item wasn't in the catalog feed at all. allowZero:true is still the
// right setting (it's correct if the pull script's filter ever changes, and
// it's a no-op cost otherwise) — but it does not currently recover the literal
// zero-sold day the FR's reasoning was written around. That gap lives in the
// pull script's ingest filter, not in this resolver, and is out of scope here.
function synthesizePmixItemMetric(key) {
  const code = pmixItemCodeFromKey(key);
  if (code == null) return null;
  const label = _pmixItemLabelCache.get(code) || `Item #${code}`;
  return {
    key, label: `${label} · Sold Qty`, source: '__pmixItem', field: 'soldQty', itemCode: code,
    granularity: ['daily'], better: 'higher', unit: 'units', allowZero: true,
    category: 'product_mix', categoryLabel: 'Product Mix (Item)', categoryColor: '#c084fc',
  };
}

export function findMetric(key) {
  if (METRIC_FLAT[key]) return METRIC_FLAT[key];
  if (isPmixItemKey(key)) return synthesizePmixItemMetric(key);
  return null;
}

// ── Canonical display formatter (dispatch finding-trend-explorer-pct-scale-2026-12-15) ────────
// Owner report (2026-12-15): Trend Explorer's KVS Healthy Usage %/DT Park Rate % read as
// "0.0%" for a real store/month. Measured root cause, service-role, store 6972, Nov 2026 --
// NOT a sourcing/wiring bug (the AUTO_FIRST_KEY_MAP→metric-source.js bridge already resolves
// both through their full auto-first chain, dispatch #229, and the parser already nulls an
// absent glimpse column instead of poisoning it with a false 0, dispatch mass-review-notes-70
// 2026-10-13 -- both pre-existing fixes are live and correct). The real bug: every pct-unit
// metric in this registry whose underlying field is parsed through parsers/index.js's parsePct
// (confirmed live: fob_rows.base_food_pct 0.2276, ops_rows.kvsu 0.91-1.0, ops_rows.park
// 0.08-0.19, sales_ledger_daily.sales_vs_ly_pct 0.0198, smg_fullscale.osat_top2 0.887 -- all
// real 0-1 fractions) is stored as a FRACTION, but trends.js's own fmtValue() rendered it with
// `v.toFixed(1)+'%'` directly, with NO ×100 -- so a real 96% KVS Healthy read as "1.0%" and a
// real ~12% DT Park Rate read as "0.1%". This is the one, global place that conversion belongs,
// matching unit:'pct's definition right here. A caller passes the metric's own `meta` (for
// pctAlready) -- NOT just `unit` -- since three real metric families genuinely violate the
// fraction convention and must NOT be re-multiplied (see each one's own `pctAlready: true`
// comment above): qaSalesVsLY (supabase.js's _yoyPct writes `g*100` already), pxMeanStepPct
// (price-events.js's stepPct is already `*100`), and the whole smgVoicePerf family (vpDtSat/
// vpIrSat/vpQualityB2B/vpFriesB2B/vpSnackB2B -- smg_voice_performance's own columns are written
// already-scaled, live-measured dt_sat:63/fries_b2b:20, unlike smg_fullscale's sibling osat_*
// fields, which ARE fractions).
// Decimal places (owner's explicit ask, 2026-12-15): 2 decimals for pct AND $ (was 1 and 0),
// and 2 decimals for every other numeric unit too (was 1) so TPPH ("format to 2 decimals") and
// every other non-pct/$/sec metric land on the same house rule. `sec` is deliberately left at 0
// decimals, NOT bumped to 2 -- a service time like "142.37s" is false precision nobody acts on;
// flagged for the owner rather than guessed, per this dispatch's own instructions.
export function fmtMetricValue(meta, v) {
  if (v == null || isNaN(v)) return '—';
  const unit = meta?.unit;
  if (unit === 'pct') {
    const pct = meta?.pctAlready ? v : v * 100;
    return pct.toFixed(2) + '%';
  }
  if (unit === '$') return '$' + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (unit === 'sec') return v.toFixed(0) + 's';
  return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ── Concept grouping (scanner de-duplication) ─────────────────────────────────
// Several metrics measure the SAME underlying quantity — the identical number
// pulled from a different source (manual vs cloud), or the same event expressed
// as count / $ / %. Correlating those against each other is a tautology (r≈1)
// that clutters the scanner. Metrics sharing a concept are never paired with one
// another; every CROSS-concept relationship is still surfaced.
const METRIC_CONCEPT = {
  // net sales — manual, glimpse, ledger, DAR
  sales: 'net_sales', glSales: 'net_sales', slSales: 'net_sales', qaSales: 'net_sales',
  // guest count
  gc: 'guest_count', glGC: 'guest_count', qaGC: 'guest_count',
  // sales vs LY
  salesVsLY: 'sales_vs_ly', slSalesVsLY: 'sales_vs_ly', qaSalesVsLY: 'sales_vs_ly',
  // labor %
  laborPct: 'labor_pct', glLaborPct: 'labor_pct',
  // service timings
  oepe: 'oepe', glOepe: 'oepe',
  kvst: 'kvst', glKvst: 'kvst',
  parkPct: 'park_pct', glParkedPct: 'park_pct',
  // channel mix
  dtMixPct: 'dt_pct', slDtPct: 'dt_pct',
  // controls families — collapse count/$/% + manual/cloud into one concept each
  promoPct: 'promo', promoCnt: 'promo', promoAmt: 'promo', glPromoPct: 'promo', glPromoAmt: 'promo',
  discPct: 'discount', discCnt: 'discount', discAmt: 'discount',
  cashOSPct: 'cash_os', cashOSAmt: 'cash_os', glCashOSPct: 'cash_os', csCashOSPct: 'cash_os',
  posOverCnt: 'pos_over', posOverAmt: 'pos_over', glPosOverCnt: 'pos_over', glPosOverAmt: 'pos_over', csPosOverAmt: 'pos_over',
  cashRefCnt: 'cash_ref', cashRefAmt: 'cash_ref', csCashRefCnt: 'cash_ref', csCashRefAmt: 'cash_ref',
  cashlessRefCnt: 'cashless_ref', cashlessRefAmt: 'cashless_ref', csCashlessRefCnt: 'cashless_ref', csCashlessRefAmt: 'cashless_ref',
  tRedBPct: 'tred_before', tRedBCnt: 'tred_before',
  tRedAPct: 'tred_after', tRedACnt: 'tred_after',
  // temperature — high/low/avg all measure the same thing (r≈0.9 among themselves);
  // group so they never pair with each other, but still pair with everything else.
  wxTmax: 'temp', wxTmin: 'temp', wxTavg: 'temp',
};
// The concept for a metric key (defaults to the key itself when ungrouped).
export function metricConcept(key) { return METRIC_CONCEPT[key] || key; }

// ── Obviousness classifier (owner-directed 2026-12-10) ────────────────────────────────────────
// Morning Brief's "Signal Watch" promoted-correlation list was auditing as 100% mechanically
// expected pairs (verified against the live custom_signals table that day: all 19 promoted rows
// fell into one of the buckets below) — every entry was either an arithmetic identity, two sides
// of the same transaction-volume number, or a staffing model confirming its own output. None was a
// cross-domain finding a GM/owner wouldn't already assume. Unlike metricConcept above (same metric,
// different source — a literal duplicate), this catches DIFFERENT metrics that are nonetheless
// mechanically related, so Signal Watch can be reserved for genuine revelations instead.
//
// This is metadata-only (keys + METRIC_FLAT's `unit`/`aggregate`) — no ds/data required, so it can
// gate both a promoted signal's eligibility for display AND a Scanner "Promote" action before any
// correlation is even computed.
const VOLUME_KEYS = new Set(['sales', 'gc', 'avgCheck', 'glSales', 'glGC', 'slSales', 'qaSales', 'qaGC', 'projSales', 'projGC']);
// One side IS the other times a near-fixed rate — same underlying event (hours worked -> $ paid at
// that rate; an hours GAP -> its $ opportunity cost at that rate). Order-independent.
const IDENTITY_PAIRS = [
  ['otHrs', 'otDollar'], ['actVsSched', 'actVsSchedOpp'], ['actVsNeed', 'oppCostDollar'],
];
// Hours figures that are themselves a staffing-model OUTPUT computed FROM volume elsewhere in this
// engine (a labor matrix / scheduling model) — their correlation with sales/GC is a property of
// that model, not an observation about the business.
const STAFFING_MODEL_OUTPUT_KEYS = new Set([
  'qaNeedHrs', 'variableNeeded', 'schedHrs', 'floorMgmtNeeded', 'fixedContractHrs', 'salaryMgrHrs',
]);
// One side is what was PLANNED/NEEDED, the other is what actually happened — a strong correlation
// here means scheduling/staffing tracked its own plan as intended, not a discovery.
const PLAN_VS_EXECUTION_PAIRS = [
  ['crewHrs', 'schedHrs'], ['qaActHrs', 'qaNeedHrs'],
];
// Raw (unnormalized) daily $/count TOTALS (aggregate:'sum' in METRIC_CATEGORIES, not a rate/pct) —
// these mechanically track transaction volume for the same reason total revenue does (bigger days
// have bigger everything), so pairing one with Sales/GC confirms volume, not an independent
// relationship. Each one's pct/rate SIBLING (discPct vs discAmt, promoPct vs promoAmt, etc.) is
// deliberately NOT in this set — a rate already controls for volume, so it correlating with
// something else (weather, day-of-week, another rate) would be informative.
const RAW_VOLUME_TRACKING_KEYS = new Set([
  'discAmt', 'discCnt', 'promoAmt', 'promoCnt', 'cashOSAmt', 'drawerOpens', 'posOverCnt', 'posOverAmt',
  'manualRefAmt', 'cashRefCnt', 'cashRefAmt', 'cashlessRefCnt', 'cashlessRefAmt', 'tRedBCnt', 'tRedACnt',
  'glPromoAmt', 'glPosOverCnt', 'glPosOverAmt', 'glTRedVoid', 'glTRedDel',
  'csCashRefCnt', 'csCashRefAmt', 'csCashlessRefCnt', 'csCashlessRefAmt', 'csPosOverAmt',
]);

function _pairMatches(a, b, pairs) {
  return pairs.some(([p, q]) => (a === p && b === q) || (a === q && b === p));
}

// Returns a short, owner-facing reason string when (xKey, yKey) is an "obvious" pair — mechanically
// expected, not a cross-domain finding — or null when there's no known reason to dismiss it (a
// genuine candidate). Order-independent.
export function classifyObviousPair(xKey, yKey) {
  if (xKey === yKey) return 'Same metric paired with itself.';
  if (_pairMatches(xKey, yKey, IDENTITY_PAIRS)) {
    return 'Mechanical identity -- one side is the other times a near-fixed rate (hours x rate = $).';
  }
  if (_pairMatches(xKey, yKey, PLAN_VS_EXECUTION_PAIRS)) {
    return 'Plan-vs-execution -- confirms scheduling/staffing tracked its own plan, not an independent finding.';
  }
  const xVol = VOLUME_KEYS.has(xKey), yVol = VOLUME_KEYS.has(yKey);
  if (xVol && yVol) {
    return 'Both sides measure the same daily transaction volume (sales is approximately guests x avg check).';
  }
  if ((xVol && STAFFING_MODEL_OUTPUT_KEYS.has(yKey)) || (yVol && STAFFING_MODEL_OUTPUT_KEYS.has(xKey))) {
    return 'The hours figure is a staffing-model OUTPUT computed from volume elsewhere in this engine -- the correlation is guaranteed by the model, not an observation.';
  }
  if ((xVol && RAW_VOLUME_TRACKING_KEYS.has(yKey)) || (yVol && RAW_VOLUME_TRACKING_KEYS.has(xKey))) {
    return 'A raw (unnormalized) daily $/count total mechanically tracks transaction volume -- its rate/% sibling would be the informative pairing instead.';
  }
  return null;
}

// Splits a Scanner result array (rows carrying xKey/yKey, Scanner's own row shape) into
// { noteworthy, givens } via classifyObviousPair above -- the "curated library of givens" split
// (owner-directed 2026-12-11). Every row is still scanned and kept, just sorted into what
// deserves top billing vs what's a recorded, known relationship; a given row carries
// `obviousReason` (the classifier's reason string) so a consumer can show WHY, not just that it
// was set aside. Extracted as its own function rather than inlined in signals.js's ScannerTab so
// the split is directly testable -- ScannerTab itself isn't exported for render-testing, same
// convention this repo already uses for its other signals.js helpers.
export function partitionByObviousness(rows) {
  const noteworthy = [], givens = [];
  for (const row of (rows || [])) {
    const reason = classifyObviousPair(row.xKey, row.yKey);
    if (reason) givens.push({ ...row, obviousReason: reason });
    else noteworthy.push(row);
  }
  return { noteworthy, givens };
}

// ── Period helpers ────────────────────────────────────────────────────────────
function _normLoc(l) { return String(parseInt(String(l||'').replace(/\D/g,''),10)||''); }
function _mKey(d) {
  const dt = d instanceof Date ? d : new Date(String(d));
  return dt.getFullYear() + '-' + String(dt.getMonth()+1).padStart(2,'0');
}
function _dKey(d) {
  const dt = d instanceof Date ? d : new Date(String(d));
  return dt.getFullYear() + '-' + String(dt.getMonth()+1).padStart(2,'0') + '-' + String(dt.getDate()).padStart(2,'0');
}
function _smgDate(r) { return new Date(r.year, (r.month||1)-1, 1); }

// ── Extraction ────────────────────────────────────────────────────────────────
// Returns [{loc, date, value}] for a given metric key, ds, granularity, optional scopeLoc
// The (loc, date) universe a calendar metric is synthesized over — the union of
// days present across the real daily streams, deduped, optionally scoped to one loc.
function _calendarUniverse(ds, scopeLoc) {
  const seen = new Set(); const out = [];
  const scope = scopeLoc ? _normLoc(scopeLoc) : null;
  for (const key of _CAL_SRC) {
    const src = ds[key];
    if (!src || !src.length) continue;
    for (const r of src) {
      if (!r.date) continue;
      const loc = _normLoc(r.loc);
      if (scope && loc !== scope) continue;
      const dt = r.date instanceof Date ? r.date : new Date(String(r.date));
      if (isNaN(+dt)) continue;
      const k = loc + '_' + _dKey(dt);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ loc, date: dt });
    }
  }
  return out;
}

// priceDailySeries() walks every (loc,item) pair in ds.pmixRows to detect confirmed steps
// — real work, and the Scanner calls extractMetricValues once per metric (3x for the
// pxDaysSince/pxItemsChanged/pxMeanStepPct trio alone). Cache by ds.pmixRows array
// identity so one Scanner pass computes it once, matching the "compute once per call"
// discipline elsewhere in this codebase (see computeEventFactors's byLoc/byLocDow index).
const _priceSeriesCache = new WeakMap();
function _priceDailySeriesCached(pmixRows) {
  if (!pmixRows || !pmixRows.length) return [];
  const cached = _priceSeriesCache.get(pmixRows);
  if (cached) return cached;
  const series = priceDailySeries(pmixRows);
  _priceSeriesCache.set(pmixRows, series);
  return series;
}

// ── Auto-first bridge (dispatch #229, 2026-09-12) ─────────────────────────────
// Live-caught bug: a manual-only registry metric (e.g. `oepe`, source:'opsRows') reads a
// single static ds[source] array, always — so it goes empty in Trend Explorer's date-scoped
// view the moment that store's manual upload lapses, while the SAME metric's Scanner
// correlation (which sweeps this function's full-history return, unfiltered) still reads as
// healthy for the identical store in the identical session — the same quantity, "broken" and
// "fine" at once. metric-source.js's METRIC_SOURCES already has auto-first (cloud/emailed
// first, manual last) chains for many of these exact quantities, used everywhere else in the
// app; this routes the CONFIRMED field-identical overlaps through it instead of reinventing a
// second resolver here.
//
// Each entry below was verified against its METRIC_SOURCES definition field-for-field (not by
// name match alone — see that file's own extensive per-chain comments for what each one
// measures and why its listed sources are interchangeable), per dispatch #229 Task 1. Keys NOT
// listed here — the FOB sub-item %'s `baseFoodPct`/`discCoupon`/`pLFoodPct`/`pLPaperPct` — have
// NO matching METRIC_SOURCES chain today (no $ leg loaded anywhere, confirmed by direct
// inspection), and keep reading their static source exactly as before; building a chain for any
// of those needs new upstream field research, not something this dispatch does silently.
// (`condiment`/`empMeal`/`unexplained` and `manualRefAmt`/`discCnt`/`promoCnt` WERE in that "no
// chain" list originally — all six closed 2026-09-13. `discCnt`/`promoCnt` in particular had a
// stale "no auto/emailed stream emits it" comment in metric-source.js that was simply wrong —
// discount_qty/promo_qty were in the raw opsCashRows data the whole time, just never aliased.)
const AUTO_FIRST_KEY_MAP = {
  oepe: 'oepe', kvst: 'kvst', r2p: 'r2p', parkPct: 'park', dtMixPct: 'dtMixPct',
  sales: 'sales', gc: 'gc',
  // avgCheck adopted 2026-09-28 (owner decision, backlog-open-2026-09-06.md — approved "adopt
  // it" after the tradeoff below was flagged). Its METRIC_SOURCES chain special-cases derive-
  // BEFORE-srcs (dispatch #182 — sales÷gc is tried ahead of any manual value, unlike every other
  // chain in this map, which only derives as a last resort). Real, measured behavior difference,
  // not theoretical: a fixture with a constant manual avgCheck but a varying gc
  // (csat-signals.test.js) goes from a real zero-variance driver to a computed non-constant one
  // under this swap — see that test's own updated comment for the measured before/after. The
  // owner judged the derived number the more correct one to surface here.
  avgCheck: 'avgCheck',
  laborPct: 'laborPct', tpph: 'tpph', avgRate: 'avgRate', otHrs: 'otHrs',
  discPct: 'discPct', discAmt: 'discAmt', promoPct: 'promoPct', promoAmt: 'promoAmt',
  cashOSPct: 'cashOSPct', cashOSAmt: 'cashOSAmt', drawerOpens: 'drawerOpens',
  posOverCnt: 'posOverCnt', posOverAmt: 'posOverAmt',
  cashRefCnt: 'cashRefCnt', cashRefAmt: 'cashRefAmt',
  cashlessRefCnt: 'cashlessRefCnt', cashlessRefAmt: 'cashlessRefAmt',
  tRedAPct: 'tRedAPct', tRedACnt: 'tRedACnt', tRedBPct: 'tRedBPct', tRedBCnt: 'tRedBCnt',
  fobPct: 'fobPct', compWaste: 'compWaste', rawWaste: 'rawWaste', statVar: 'statVar',
  condiment: 'condiment', empMeal: 'empMeal', unexplained: 'unexplained',
  manualRefAmt: 'manualRefAmt', discCnt: 'discCnt', promoCnt: 'promoCnt',
  // 2026-10-15 (Reports-redesign Phase 1) -- the 21 metric-source.js keys the full-catalog
  // audit found with a real chain but no prior registry label (memory/project-reports-
  // redesign.md). Every key here is identically named on both sides (metric-source.js's own
  // key === this map's value) -- added as its own block rather than interleaved above so the
  // provenance of this batch stays traceable to one dated audit, same as every other dated
  // addition to this map.
  kvsHealthy: 'kvsHealthy', projGC: 'projGC', projSales: 'projSales',
  otDollar: 'otDollar', crewHrs: 'crewHrs', actVsNeed: 'actVsNeed',
  floorMgmtNeeded: 'floorMgmtNeeded', floorHrsSched: 'floorHrsSched',
  variableNeeded: 'variableNeeded', fixedContractHrs: 'fixedContractHrs',
  schedHrs: 'schedHrs', salaryMgrHrs: 'salaryMgrHrs',
  oppCostDollar: 'oppCostDollar', oppCostPct: 'oppCostPct',
  actVsSched: 'actVsSched', actVsSchedOpp: 'actVsSchedOpp', spph: 'spph',
  empMealAmt: 'empMealAmt', mgrMealAmt: 'mgrMealAmt', depositAmt: 'depositAmt',
  empMealCnt: 'empMealCnt', mgrMealCnt: 'mgrMealCnt',
};
// src/__tests__/dispatch-229-auto-first-metrics.test.js asserts every value above actually
// resolves to a real METRIC_SOURCES key — this map silently no-opping (metricSeriesWithSource
// returns {} for an unknown key) would otherwise fail exactly like the bug this dispatch fixes,
// just for a different reason.

// Effectively unbounded — extractMetricValues has ALWAYS returned this metric's FULL loaded
// history (Scanner sweeps it; Trend Explorer's own date-window filter runs on the array this
// function returns, not inside it), so routing through the bounded metricSeriesWithSource API
// must preserve that "full history" contract rather than narrowing it to some arbitrary window.
const _FULL_RANGE = { s: new Date(2000, 0, 1), e: new Date(2100, 0, 1) };

// The store universe for a district-wide (scopeLoc == null) pull. ds.storeIds (populated from
// laborRows at load, same convention App.js's own rawStores() build relies on district-wide) is
// the app's usual "every active store" list — but a store with ONLY auto-pulled data for this
// specific chain (never in laborRows at all) would be silently excluded by storeIds alone, so
// this unions it with every loc that actually appears in the chain's own real source arrays.
function _autoFirstLocUniverse(ds, msKey) {
  const locs = new Set(ds?.storeIds || []);
  const spec = METRIC_SOURCES[msKey];
  if (spec?.srcs) for (const [src] of spec.srcs) {
    for (const r of ds?.[src] || []) if (r?.loc) locs.add(_normLoc(r.loc));
  }
  return [...locs];
}

// qsr_fob (the backing stream for every key below) is a MONTH-TO-DATE CUMULATIVE snapshot per
// (loc, date) — each day's raw value is the running total since the 1st of the month, NOT that
// day's own activity (confirmed in src/views/at-a-glance.js's own comment: "qsr_fob is
// month-to-date, so this shows current running MTD cost", and its fobByMonth/fobAgg logic, which
// deliberately takes only the LATEST row per store per month). Averaging every day's cumulative
// value across a month (what the generic branch below does for every other, genuinely
// per-day-independent metric) silently understates the real monthly ratio — a monotonically
// growing curve's mean sits below its endpoint. Fixed here (finding filed alongside
// engine/fob-reference.js, which hit this exact trap while building a separate feature and
// deliberately avoided reusing this path for that reason) rather than reused-as-is.
const CUMULATIVE_MTD_SOURCE_KEYS = new Set(['fobPct', 'compWaste', 'rawWaste', 'statVar', 'condiment', 'empMeal', 'unexplained']);

// Same {loc,date,value}[] shape and the same "0 is missing unless allowZero" / sum-vs-mean
// monthly rollup rules the static ds[source] branch below uses — a caller (Trend Explorer's
// bucketing, Scanner's pairwise correlation) cannot tell which path produced a given series.
function _extractViaMetricSource(msKey, ds, granularity, scopeLoc, meta) {
  const locs = scopeLoc ? [_normLoc(scopeLoc)] : _autoFirstLocUniverse(ds, msKey);
  const daily = [];
  for (const loc of locs) {
    const series = metricSeriesWithSource(ds, loc, _FULL_RANGE, msKey);
    for (const dk in series) {
      const v = series[dk].value;
      if (v == null || isNaN(v) || (v === 0 && !meta.allowZero)) continue;
      daily.push({ loc, date: dk, value: v });
    }
  }
  if (granularity === 'daily') return daily;
  const cumulative = CUMULATIVE_MTD_SOURCE_KEYS.has(msKey);
  const byKey = {};
  for (const r of daily) {
    const k = r.loc + '_' + _mKey(r.date);
    if (!byKey[k]) byKey[k] = { loc: r.loc, date: r.date, sum: 0, n: 0, latestDate: r.date, latestValue: r.value };
    byKey[k].sum += r.value; byKey[k].n++;
    if (r.date > byKey[k].latestDate) { byKey[k].latestDate = r.date; byKey[k].latestValue = r.value; }
  }
  return Object.values(byKey).map(b => ({
    loc: b.loc,
    date: cumulative ? b.latestDate : b.date,
    value: cumulative ? b.latestValue : (meta.aggregate === 'sum' ? b.sum : b.sum / b.n),
  }));
}

export function extractMetricValues(metricKey, ds, granularity, scopeLoc) {
  const meta = findMetric(metricKey);
  if (!meta) return [];
  const field = meta.field;
  const altField = meta.altField;

  // Dispatch #229 (2026-09-12) — auto-first bridge for the confirmed direct-swap keys. Bypasses
  // the static ds[meta.source] read below entirely; see AUTO_FIRST_KEY_MAP's own header for why.
  const msKey = AUTO_FIRST_KEY_MAP[metricKey];
  if (msKey) return _extractViaMetricSource(msKey, ds, granularity, scopeLoc, meta);

  // Calendar metrics have no source table — synthesize a 0/1 flag per (loc, date).
  if (meta.source === '__calendar') {
    if (granularity !== 'daily') return [];
    const fn = CAL_FIELDS[field];
    if (!fn) return [];
    return _calendarUniverse(ds, scopeLoc).map(u => ({ loc: u.loc, date: u.date, value: fn(u.date) }));
  }

  // Logged Events metrics — same "synthesize a 0/1 flag over the real-data universe" shape as
  // Calendar just above, so a store with no event of this category on a given day genuinely
  // correlates as a 0, not a missing value (allowZero:true on these metrics is what makes that
  // 0 count instead of being dropped as "missing"). field here is the group's EVENT_TYPES key
  // list (set at registration above), not a single field name.
  if (meta.source === '__events') {
    if (granularity !== 'daily') return [];
    const idx = _eventsIndex(ds.orgEventRows);
    const types = new Set(meta.field);
    return _calendarUniverse(ds, scopeLoc).map(u => {
      const hit = idx.get(u.loc + '_' + _dKey(u.date));
      const value = (hit && [...hit].some(t => types.has(t))) ? 1 : 0;
      return { loc: u.loc, date: u.date, value };
    });
  }

  // Pricing metrics are derived from ds.pmixRows through price-events.js's confirmed-step
  // detector, not read directly — same "derived series with no source table of its own"
  // shape as Calendar, but computed from real data instead of synthesized from the date.
  if (meta.source === '__priceEvents') {
    if (granularity !== 'daily' && field !== 'daysSinceChange') return [];
    const series = _priceDailySeriesCached(ds.pmixRows);
    const rows = scopeLoc ? series.filter(r => _normLoc(r.loc) === _normLoc(scopeLoc)) : series;
    if (granularity === 'daily') {
      return rows.flatMap(r => {
        const v = r[field];
        if (v == null || isNaN(v) || (v === 0 && !meta.allowZero)) return [];
        return [{ loc: _normLoc(r.loc), date: new Date(r.date + 'T00:00:00'), value: v }];
      });
    }
    // Monthly: daysSinceChange only, as the LAST observed value in the month (a ramp, not
    // a sum — averaging or summing "days since" across a month is meaningless).
    const byKey = {};
    for (const r of rows) {
      if (r.daysSinceChange == null) continue;
      const loc = _normLoc(r.loc);
      const mk = loc + '|' + _mKey(r.date + 'T00:00:00');
      const date = new Date(r.date + 'T00:00:00');
      if (!byKey[mk] || date > byKey[mk].date) byKey[mk] = { loc, date, value: r.daysSinceChange };
    }
    return Object.values(byKey);
  }

  // Product-mix item metrics — dynamic resolver, see pmixItemsIndex/synthesizePmixItemMetric
  // above. Reading ds.pmixRows here also warms _pmixItemLabelCache as a side effect, so a
  // label is available for this item everywhere findMetric() is called afterward even if the
  // Signal Lab item picker itself never ran this session.
  if (meta.source === '__pmixItem') {
    if (granularity !== 'daily') return []; // item-level daily only for v1 — same call as pxItemsChanged/pxMeanStepPct above
    pmixItemsIndex(ds.pmixRows); // warm the label cache
    const rows = (ds.pmixRows || []).filter(r => String(r.item) === meta.itemCode && (!scopeLoc || _normLoc(r.loc) === _normLoc(scopeLoc)));
    // Grain is (loc, date, item, price) — NOT (loc, date, item) (schema-product-mix.sql).
    // Sum sold_qty across price tiers so a real multi-price day (e.g. a promo tier alongside
    // the regular price) isn't silently truncated to whichever price row happened to come last.
    const byKey = new Map();
    for (const r of rows) {
      if (!r.date) continue;
      const v = r.soldQty;
      if (v == null || isNaN(v)) continue;
      const loc = _normLoc(r.loc);
      const k = loc + '_' + _dKey(r.date);
      const prior = byKey.get(k);
      byKey.set(k, { loc, date: r.date, value: (prior ? prior.value : 0) + v });
    }
    const out = Array.from(byKey.values());
    // allowZero:true means a summed 0 would survive here — see the header comment on
    // synthesizePmixItemMetric for why that case essentially never occurs today (the pull
    // script drops soldQty<=0 rows before upsert), documented rather than silently assumed.
    return meta.allowZero ? out : out.filter(o => o.value !== 0);
  }

  const src = ds[meta.source] || [];
  const rows = scopeLoc ? src.filter(r => _normLoc(r.loc) === _normLoc(scopeLoc)) : src;

  if (meta.source === 'smgFullscale') {
    return rows
      .filter(r => r[field] != null && !isNaN(r[field]) && r.year && r.month)
      .map(r => ({ loc: _normLoc(r.loc), date: _smgDate(r), value: r[field] }));
  }

  if (meta.source === 'smgVoicePerf') {
    // Point-in-time Monthly only — skip trailing90/ytd rolling windows so a
    // month's value is comparable to the other monthly streams. period='YYYY-MM'.
    // A store can appear under several operator reports (overlapping stores) or
    // as a re-upload duplicate — collapse to one point per (loc, month) so it
    // isn't counted 2–3× in a correlation.
    const byKey = {};
    rows
      .filter(r => r && r.report_type === 'monthly' && r[field] != null && !isNaN(r[field]) && typeof r.period === 'string')
      .forEach(r => {
        const [y, m] = r.period.split('-').map(Number);
        const date = new Date(y, (m || 1) - 1, 1);
        if (!(date instanceof Date) || isNaN(+date)) return;
        const loc = _normLoc(r.loc);
        byKey[loc + '|' + r.period] = { loc, date, value: r[field] };
      });
    return Object.values(byKey);
  }

  if (granularity === 'daily') {
    return rows
      .filter(r => r.date)
      .flatMap(r => {
        const v = r[field] != null ? r[field] : (altField ? r[altField] : null);
        // Drop 0 as a missing-data proxy — EXCEPT where 0 is a legitimate value
        // (rainfall on a dry day, a calendar flag that's off), flagged allowZero.
        if (v == null || isNaN(v) || (v === 0 && !meta.allowZero)) return [];
        return [{ loc: _normLoc(r.loc), date: r.date, value: v }];
      });
  }

  // Monthly aggregation
  const byKey = {};
  for (const r of rows) {
    if (!r.date) continue;
    const v = r[field] != null ? r[field] : (altField ? r[altField] : null);
    if (v == null || isNaN(v)) continue;
    const k = _normLoc(r.loc) + '_' + _mKey(r.date);
    if (!byKey[k]) byKey[k] = { loc: _normLoc(r.loc), date: r.date, sum: 0, n: 0 };
    byKey[k].sum += v;
    byKey[k].n++;
  }
  return Object.values(byKey)
    .filter(b => b.n > 0)
    .map(b => ({ loc: b.loc, date: b.date, value: meta.aggregate === 'sum' ? b.sum : b.sum / b.n }));
}

// ── Date-range scoping (Reports redesign Phase 1, 2026-10-15) ────────────────
// extractMetricValues() has always returned a metric's FULL loaded history (the Scanner sweeps
// it unfiltered, Trend Explorer's own date-window filter runs on the array this function
// returns, not inside it) -- useful for correlation, useless for "what was metric X for store Y
// between date A and B," which is the base operation a report needs. These two thin wrappers
// add that one missing piece on top of the existing resolver rather than building a second one;
// see memory/project-reports-redesign.md for why a second resolver was never on the table once
// this file's existing extractMetricValues/findMetric turned out to already cover virtually
// every metric a report would want.
//
// NOTE for whoever builds the first real report panel on this (Phase 2): importing this file
// just for these two functions also pulls in every Scanner-only export (scanAllPairs,
// computeCustomSignal, computeAllCustomSignals, shouldRetire, getProjectionInfluence) -- the
// exact "pulling in ~900 lines of Signals-specific machinery" cost correlation-stats.js's own
// split (dispatch #195, see the comment just below) was carved out to avoid for callers that
// only need the math, not the Scanner. If a report panel's own bundle-size check (the standing
// "measure before/after, put both numbers in the commit body" rule) shows this file's weight
// landing in a report chunk that shouldn't carry it, extract METRIC_CATEGORIES/METRIC_FLAT/
// findMetric/extractMetricValues/the two functions below into their own `metric-catalog.js`,
// with THIS file importing back from it -- same direction correlation-stats.js's split already
// took, don't invent a different shape. Not done preemptively here: no real report panel exists
// yet to measure the actual cost against (CLAUDE.md: don't design for hypothetical requirements).
function _dateKeyOf(d) {
  if (typeof d === 'string') return d.slice(0, 10);
  if (d instanceof Date) return _dKey(d);
  return null;
}

/**
 * Every {loc,date,value} point for metricKey, filtered to [start,end] (both 'YYYY-MM-DD',
 * inclusive) and optionally scoped to one loc or a list of locs. Always resolves at daily
 * granularity (a report's own date range IS the aggregation window -- asking extractMetricValues
 * for pre-aggregated monthly points here would double-aggregate). Unscoped-then-filtered-locally
 * rather than one extractMetricValues call per loc, since several of its branches (price events,
 * pmix items) do real per-call work that a report over N stores shouldn't pay N times for.
 */
export function metricRowsForRange(metricKey, ds, { loc, locs, start, end } = {}) {
  if (!start || !end) return [];
  const rows = extractMetricValues(metricKey, ds, 'daily', null);
  const wantLocs = locs && locs.length ? new Set(locs.map(_normLoc)) : (loc ? new Set([_normLoc(loc)]) : null);
  return rows.filter(r => {
    const dk = _dateKeyOf(r.date);
    if (!dk || dk < start || dk > end) return false;
    return !wantLocs || wantLocs.has(_normLoc(r.loc));
  });
}

/**
 * Reduces metricRowsForRange's rows to the single number a report cell shows: Σ for a
 * sum-aggregated metric (e.g. OT Hours, refund counts), mean for everything else -- the exact
 * same meta.aggregate rule extractMetricValues' own monthly rollup already applies just above,
 * so a report's number and the Scanner's monthly point for the same metric/window never drift
 * apart from using two different rollup rules. null (not 0) when nothing resolved -- a report
 * cell with no data must read as missing, not as a real zero.
 */
export function metricValueForRange(metricKey, ds, opts = {}) {
  const rows = metricRowsForRange(metricKey, ds, opts);
  if (!rows.length) return null;
  const meta = findMetric(metricKey);
  const sum = rows.reduce((s, r) => s + r.value, 0);
  return (meta && meta.aggregate === 'sum') ? sum : sum / rows.length;
}

/**
 * Daily drill-down primitive (added for the Reports-redesign drill-through pass, 2026-12-06).
 * One row per calendar day in [opts.start, opts.end] for one loc, each named metric key resolved
 * to its own raw daily value via metricRowsForRange -- the exact same per-day values a report's
 * own period figure (metricValueForRange's sum/mean) was built from, never a second computation.
 * A day with no value for a given key simply gets `null` on that key, same "blank is a real
 * not-reported-yet fact" contract metricValueForRange already documents; a day is included as
 * long as AT LEAST ONE of the requested keys resolved for it, so a day missing one field doesn't
 * vanish entirely. Returns rows sorted ascending by date (`'YYYY-MM-DD'` string).
 */
export function dailyRowsForMetrics(ds, loc, range, metricKeys) {
  const start = range?.s, end = range?.e;
  if (!start || !end || !metricKeys?.length) return [];
  const byDate = new Map(); // dateKey -> row
  for (const key of metricKeys) {
    const rows = metricRowsForRange(key, ds, { loc, start, end });
    for (const r of rows) {
      const dk = _dateKeyOf(r.date);
      if (!dk) continue;
      let row = byDate.get(dk);
      if (!row) { row = { date: dk }; byDate.set(dk, row); }
      row[key] = r.value;
    }
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// ── Statistics ────────────────────────────────────────────────────────────────
// Relocated to src/engine/correlation-stats.js under dispatch #195 (2026-08-28) so a panel
// outside Signals (the merged Correlations tab) can call the same math without statically
// pulling in this file's ~900 lines of Signals-specific metric-registry machinery. Re-exported
// below so every existing consumer of THIS module (csat-signals.js, signals.js, tests) sees
// zero behavior change — same functions, same identity, just defined elsewhere.
import { onDeviceCacheClear } from '../lib/device-cache-registry.js';
import { pearson, linearRegression, spearman, pValueFromR, benjaminiHochberg } from './correlation-stats.js';
export { linearRegression, spearman, pValueFromR, benjaminiHochberg };

// ── Conditional filtering ─────────────────────────────────────────────────────
// Conditions narrow the data before Pearson is computed.
// 'high'/'low' split at the median or average of the chosen axis values.
// 'positive'/'negative' split at zero (useful for gap/variance metrics).
function computeThreshold(values, reference) {
  if (!values.length) return null;
  if (reference === 'average') return values.reduce((a,b)=>a+b,0)/values.length;
  const sorted = [...values].sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)];
}

function filterPairsByCondition(pairs, axis, condition, reference) {
  if (!condition || condition === 'all') return pairs;
  const get = p => axis === 'x' ? p.x : p.y;
  if (condition === 'positive') return pairs.filter(p => get(p) > 0);
  if (condition === 'negative') return pairs.filter(p => get(p) < 0);
  const threshold = computeThreshold(pairs.map(get), reference || 'median');
  if (threshold == null) return pairs;
  if (condition === 'high') return pairs.filter(p => get(p) > threshold);
  if (condition === 'low')  return pairs.filter(p => get(p) < threshold);
  return pairs;
}

export function getConditionLabel(condition, reference, metaMeta) {
  if (!condition || condition === 'all') return null;
  const ref = reference === 'average' ? 'avg' : 'median';
  if (condition === 'positive') return '> 0';
  if (condition === 'negative') return '< 0';
  if (condition === 'high') return metaMeta?.better === 'lower' ? `Above ${ref} (worse)` : `Above ${ref}`;
  if (condition === 'low')  return metaMeta?.better === 'higher' ? `Below ${ref} (worse)` : `Below ${ref}`;
  return condition;
}

// ── Custom Signal Computation ─────────────────────────────────────────────────
// def: { id, name, xMetric, yMetric, granularity, scope,
//        xCondition?, xReference?, yCondition?, yReference? }
// scope: 'district' or a loc string for per-store
// xCondition/yCondition: 'all'|'high'|'low'|'positive'|'negative'
// xReference/yReference: 'median'|'average'
export function computeCustomSignal(def, ds) {
  // Warm the pmix item label cache BEFORE resolving meta below — findMetric() for a
  // never-before-seen pmixItem key falls back to a generic "Item #<code>" label until
  // pmixItemsIndex has scanned a ds.pmixRows carrying its real desc_. Without this, the first
  // computeCustomSignal call on a fresh item would capture (and return) the generic label even
  // though extractMetricValues warms the same cache a few lines down — one call too late.
  if (ds?.pmixRows?.length) pmixItemsIndex(ds.pmixRows);
  const xMeta = findMetric(def.xMetric);
  const yMeta = findMetric(def.yMetric);
  if (!xMeta || !yMeta) return null;

  const gran = def.granularity || 'daily';
  const scopeLoc = (!def.scope || def.scope === 'district') ? null : def.scope;

  const xVals = extractMetricValues(def.xMetric, ds, gran, scopeLoc);
  const yVals = extractMetricValues(def.yMetric, ds, gran, scopeLoc);
  if (!xVals.length || !yVals.length) return { r: null, n: 0, pairs: [], regression: null };

  const keyFn = gran === 'daily' ? _dKey : _mKey;
  const yIdx = {};
  for (const r of yVals) yIdx[_normLoc(r.loc) + '_' + keyFn(r.date)] = r.value;

  let pairs = [];
  for (const r of xVals) {
    const yv = yIdx[_normLoc(r.loc) + '_' + keyFn(r.date)];
    if (yv != null && !isNaN(yv)) pairs.push({ x: r.value, y: yv, loc: r.loc, date: r.date });
  }

  // Apply optional conditions
  const xCond = def.xCondition || 'all';
  const yCond = def.yCondition || 'all';
  const xRef  = def.xReference || 'median';
  const yRef  = def.yReference || 'median';
  if (xCond !== 'all') pairs = filterPairsByCondition(pairs, 'x', xCond, xRef);
  if (yCond !== 'all') pairs = filterPairsByCondition(pairs, 'y', yCond, yRef);

  const r = pearson(pairs);
  const regression = r != null ? linearRegression(pairs) : null;
  const confirmed = r != null && Math.abs(r) >= 0.50 && pairs.length >= 20;

  const xCondLabel = getConditionLabel(xCond, xRef, xMeta);
  const yCondLabel = getConditionLabel(yCond, yRef, yMeta);
  const condDesc = [xCondLabel ? `X: ${xCondLabel}` : null, yCondLabel ? `Y: ${yCondLabel}` : null].filter(Boolean).join(' · ');

  return {
    id: def.id,
    name: def.name || `${xMeta.label} → ${yMeta.label}`,
    xLabel: xMeta.label, yLabel: yMeta.label,
    xMeta, yMeta,
    r, n: pairs.length, pairs, regression, confirmed,
    domain: 'custom', granularity: gran,
    xCondition: xCond, yCondition: yCond,
    description: condDesc
      ? `${xMeta.categoryLabel} → ${yMeta.categoryLabel} · ${gran} · ${condDesc}`
      : `${xMeta.categoryLabel} → ${yMeta.categoryLabel} · ${gran}`,
  };
}

export function computeAllCustomSignals(defs, ds) {
  if (!defs?.length || !ds) return [];
  const results = [];
  for (const def of defs) {
    if (def.status === 'graveyard') continue;
    try {
      const sig = computeCustomSignal(def, ds);
      if (sig) results.push({ ...sig, defId: def.id, status: def.status || 'active', promotedTo: def.promoted_to || [] });
    } catch(e) { console.warn('[signal-registry] compute error', def.id, e); }
  }
  return results;
}

// ── Retirement detection ──────────────────────────────────────────────────────
// Propose graveyard when n ≥ 50 AND |r| < 0.15 for 3+ consecutive computations
export function shouldRetire(def, currentR, currentN) {
  if (currentN == null || currentN < 50) return false;
  if (Math.abs(currentR || 0) >= 0.15) return false;
  const history = def.history || [];
  if (history.length < 3) return false;
  return history.slice(-3).every(h => Math.abs(h.r || 0) < 0.15);
}

// ── Projection influence ──────────────────────────────────────────────────────
// For a promoted custom signal where Y is a sales/GC outcome, estimate
// the projected deviation given the current X value for a store.
// Returns { signal, projectedDelta, unit } or null
const OUTCOME_METRICS = new Set(['sales','gc','avgCheck','laborPct','fobPct','baseFoodPct']);

export function getProjectionInfluence(customSig, def, currentXValue) {
  if (!def?.promoted_to?.includes('projections')) return null;
  if (!OUTCOME_METRICS.has(def.yMetric)) return null;
  // Owner-directed 2026-12-11 (same obviousness pass as Signal Watch/Scanner): an obvious pair
  // (e.g. X and Y that are mechanically the same transaction volume) produces a "prediction" that
  // is really just restating Y from a near-identity of itself -- not a wrong adjustment, a
  // circular one. Block it here rather than only hiding it from display, since this function
  // feeds a real projection delta, not just a UI badge.
  if (classifyObviousPair(def.xMetric, def.yMetric)) return null;
  if (!customSig?.regression || !customSig.confirmed) return null;
  const { slope, mx, my } = customSig.regression;
  const predictedY = slope * currentXValue + (my - slope * mx);
  const delta = predictedY - my;
  return { signal: customSig, predictedY, delta, baselineY: my };
}

// ── Auto-correlation scanner ──────────────────────────────────────────────────
// Cycles every metric PAIR across the loaded data, computes Pearson + Spearman,
// and surfaces only pairs that clear an effect-size bar AND survive a
// multiple-comparisons (Benjamini–Hochberg FDR) correction — because scanning
// ~hundreds of pairs guarantees some will look "significant" by chance alone.
// Framing is ALWAYS "move together," never causation.
// (spearman/pValueFromR/benjaminiHochberg used below are the imports at the top of this file —
// see src/engine/correlation-stats.js, dispatch #195.)

// scanAllPairs — the auto-scanner.
// opts: { granularity:'daily'|'monthly', minN, minAbsR, scopeLoc, alpha }
// Returns { granularity, minN, minAbsR, alpha, metricsUsed, tested, fdrCount, results }
// results: [{ xKey,yKey,xLabel,yLabel,xCat,yCat, r, rho, n, p, qValue, fdrSig,
//             divergent, crossDomain }] sorted by |r| desc (surfaced pairs only).
// Allocation-light Pearson for scanAllPairs (2026-12-17 white-screen incident): the sweep builds ~1,800 candidate pairs, each of which used to
// allocate an array of {x,y} objects (hundreds of MB of garbage) just to be thrown away when |r| fell under the effect-size floor.  This does
// the SAME arithmetic (sequential sums in the same order, same guards) over two reusable Float64Array scratch buffers; the {x,y} array is
// materialised only for pairs that clear the floor (those still feed spearman).  Identical to correlation-stats.js's pearson() by test.
function _pearsonXY(xs, ys, n) {
  if (n < 5) return null;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; }
  const mx = sx / n, my = sy / n;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; num += dx * dy; dx2 += dx * dx; dy2 += dy * dy; }
  if (!dx2 || !dy2) return null;
  return Math.max(-1, Math.min(1, num / Math.sqrt(dx2 * dy2)));
}

// 2026-12-18 (Home white-screen on scroll): the sweep is now a generator that `yield`s between metrics / every PAIR_SLICE pairs / every
// SPEARMAN_SLICE results.  scanAllPairs() drives it to the end synchronously (identical output, every existing caller unchanged);
// scanAllPairsAsync() hands the main thread back every ~SLICE_MS so a phone that is scrolling can paint and V8 can collect between
// slices.  Measured (prod build, iPhone profile, owner-sized data): one uninterrupted 2.3-3.9 s task on desktop, the window the owner scrolls in.
const PAIR_SLICE = 24, SPEARMAN_SLICE = 6;
export function scanAllPairs(ds, opts = {}) {
  const it = _scanAllPairsGen(ds, opts);
  for (;;) { const s = it.next(); if (s.done) return s.value; }
}
const _macrotask = () => new Promise(r => { if (typeof MessageChannel !== 'undefined') { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); } else setTimeout(r, 0); });
export async function scanAllPairsAsync(ds, opts = {}, { sliceMs = 12, yieldFn = _macrotask, isCancelled = null } = {}) {
  const it = _scanAllPairsGen(ds, opts);
  let t0 = Date.now(), yields = 0;
  for (;;) {
    const s = it.next();
    if (s.done) { s.value.yields = yields; return s.value; }
    if (Date.now() - t0 >= sliceMs) { await yieldFn(); yields++; if (isCancelled && isCancelled()) return null; t0 = Date.now(); }
  }
}
function* _scanAllPairsGen(ds, opts = {}) {
  const gran = opts.granularity || 'daily';
  const minN = opts.minN || (gran === 'daily' ? 30 : 6);
  const minAbsR = opts.minAbsR != null ? opts.minAbsR : 0.35;
  const scopeLoc = opts.scopeLoc || null;
  const alpha = opts.alpha || 0.05;
  if (!ds) return { granularity: gran, minN, minAbsR, alpha, metricsUsed: 0, tested: 0, fdrCount: 0, results: [] };

  const keyFn = gran === 'daily' ? _dKey : _mKey;

  // Pre-extract each usable metric once → { loc_period : value }.
  //
  // Dispatch #169 fix (measured, not assumed): Calendar (__calendar) and Pricing
  // (__priceEvents) are DERIVED sources with no backing ds[source] array — that's the whole
  // point of the "derived, no static source table" pattern (see the header comment above
  // METRIC_CATEGORIES's calendar block). The presence check below used to be
  // `const src = ds[m.source]; if (!src || !src.length) continue;` unconditionally, which for
  // these two sources reads `ds['__calendar']`/`ds['__priceEvents']` — always undefined — and
  // silently `continue`s past every calFri/calWeekend/calMon/pxDaysSince/pxItemsChanged/
  // pxMeanStepPct metric, every time. Reproduced directly: scanAllPairs({ laborRows }, ...)
  // against a dataset with an obvious Fri/Sat/Sun sales pattern returned metricsUsed:2
  // (sales, gc only) and never surfaced the Friday link the SEEDED_SIGNALS "Friday lift" entry
  // (which calls computeCustomSignal directly, bypassing this loop) has claimed as an anchor
  // since v4.533. Calendar/Weather-target coverage is required for THIS dispatch's item×
  // Calendar/Weather block below to find anything at all, which is what surfaced the bug — but
  // the bug itself predates and is independent of product-mix items. Fixed here rather than
  // filed separately per "fix opportunistically when already touching the line."
  const valMap = {};
  for (const cat of METRIC_CATEGORIES) {
    for (const m of cat.metrics) {
      if (!m.granularity.includes(gran)) continue;
      if (m.source === '__calendar') {
        // No direct source array to gate on — extractMetricValues synthesizes its own
        // (loc,date) universe from whichever real _CAL_SRC streams are loaded.
      } else if (m.source === '__priceEvents') {
        if (!ds.pmixRows || !ds.pmixRows.length) continue;
      } else {
        const src = ds[m.source];
        if (!src || !src.length) continue;
      }
      const vals = extractMetricValues(m.key, ds, gran, scopeLoc);
      if (vals.length < minN) continue;
      const map = {};
      for (const v of vals) map[_normLoc(v.loc) + '_' + keyFn(v.date)] = v.value;
      valMap[m.key] = map;
      yield;
    }
  }

  const keys = Object.keys(valMap);
  const all = [];
  const sizeOf = {};
  let bufX = new Float64Array(4096), bufY = new Float64Array(4096);
  const _grow = b => { const n = new Float64Array(b.length * 2); n.set(b); return n; };
  let _pairTick = 0;
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      if (++_pairTick % PAIR_SLICE === 0) yield;
      const a = keys[i], b = keys[j];
      // Skip same-concept pairs (identical quantity from another source, or the
      // same event as count/$/%) — those are tautologies, not discoveries.
      if (metricConcept(a) === metricConcept(b)) continue;
      // Skip calendar×calendar (weekend vs Friday etc.) — both are date-derived,
      // correlating them says nothing about the business.
      if (findMetric(a).category === 'calendar' && findMetric(b).category === 'calendar') continue;
      const ma = valMap[a], mb = valMap[b];
      // Intersect on shared loc_period keys; iterate the smaller map.  (Sizes are computed once per metric, not once per pair: the old
      // per-pair Object.keys(...) allocated two ~10k-string arrays for each of ~1,800 pairs.)
      const iter = (sizeOf[a] || (sizeOf[a] = Object.keys(ma).length)) <= (sizeOf[b] || (sizeOf[b] = Object.keys(mb).length)) ? ma : mb;
      let np = 0;
      for (const k in iter) {
        const av = ma[k], bv = mb[k];
        if (av != null && bv != null && !isNaN(av) && !isNaN(bv)) { if (np >= bufX.length) { bufX = _grow(bufX); bufY = _grow(bufY); } bufX[np] = av; bufY[np] = bv; np++; }
      }
      if (np < minN) continue;
      const r = _pearsonXY(bufX, bufY, np);
      if (r == null) continue;
      let pairs;
      if (Math.abs(r) >= minAbsR) { pairs = new Array(np); for (let i = 0; i < np; i++) pairs[i] = { x: bufX[i], y: bufY[i] }; }
      const am = findMetric(a), bm = findMetric(b);
      all.push({
        xKey: a, yKey: b, xLabel: am.label, yLabel: bm.label,
        xCat: am.categoryLabel, yCat: bm.categoryLabel,
        r, n: np, p: pValueFromR(r, np),
        crossDomain: am.category !== bm.category,
        // Memory (2026-12-17): only a pair that clears the effect-size floor is ever read again (the spearman pass below); keeping
        // every pair's {x,y} array for the whole sweep held hundreds of MB.  BH FDR needs only `p`.
        _pairs: pairs,
      });
    }
  }

  // ── Product-mix items — bounded, opt-in-only (dispatch #169 task 4) ──────────
  // Items are NEVER folded into the general keys[] double loop above. Measured
  // concentration (pmixItemsIndex's header comment): the top ~150 items by
  // volume already cover ~87% of units sold, with 500+ more items each
  // contributing single digits per sample-day — so a full item×everything
  // sweep would multiply an already-O(n²) sweep by another order of magnitude
  // to chase a long tail that is mostly noise. Instead: (a) capped to the top
  // PMIX_SCANNER_TOP_N items by volume, (b) paired ONLY against the
  // Calendar/Weather metrics already resolved above — never against each other
  // or the rest of the registry, since "does this item sell more on Fridays /
  // in the heat" is the actual ask, not "does McChicken volume track Labor %" —
  // and (c) off by default. opts.includeItems must be explicitly true, so a
  // plain "Run scan" is byte-for-byte the same sweep as before this dispatch
  // (see signal-scanner.test.js's regression guard on pair count/timing).
  let itemsUsed = 0;
  if (opts.includeItems && gran === 'daily' && ds.pmixRows?.length) {
    const targetKeys = keys.filter(k => { const cat = findMetric(k).category; return cat === 'calendar' || cat === 'weather'; });
    if (targetKeys.length) {
      const topN = opts.itemTopN || PMIX_SCANNER_TOP_N;
      const items = pmixItemsIndex(ds.pmixRows).slice(0, topN);
      for (const it of items) {
        const ik = pmixItemKey(it.item);
        const vals = extractMetricValues(ik, ds, gran, scopeLoc);
        if (vals.length < minN) continue;
        const map = {};
        for (const v of vals) map[_normLoc(v.loc) + '_' + keyFn(v.date)] = v.value;
        itemsUsed++;
        const im = findMetric(ik);
        for (const tk of targetKeys) {
          const tmap = valMap[tk];
          const iter = Object.keys(map).length <= Object.keys(tmap).length ? map : tmap;
          const pairs = [];
          for (const k in iter) {
            const av = tmap[k], bv = map[k];
            if (av != null && bv != null && !isNaN(av) && !isNaN(bv)) pairs.push({ x: av, y: bv });
          }
          if (pairs.length < minN) continue;
          const r = pearson(pairs);
          if (r == null) continue;
          const tm = findMetric(tk);
          all.push({
            xKey: tk, yKey: ik, xLabel: tm.label, yLabel: im.label,
            xCat: tm.categoryLabel, yCat: im.categoryLabel,
            r, n: pairs.length, p: pValueFromR(r, pairs.length),
            crossDomain: true,
            _pairs: Math.abs(r) >= minAbsR ? pairs : undefined,
          });
        }
      }
    }
  }

  // FDR across the full test space, THEN surface by effect size.
  benjaminiHochberg(all, alpha);
  const results = [];
  let _spTick = 0;
  for (const t of all) {
    if (!(Math.abs(t.r) >= minAbsR)) continue;
    if (++_spTick % SPEARMAN_SLICE === 0) yield;
    const rho = spearman(t._pairs);
    const out = { ...t, rho, divergent: rho != null && Math.abs(t.r - rho) >= 0.25 };
    delete out._pairs;
    results.push(out);
  }
  results.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));

  return {
    granularity: gran, minN, minAbsR, alpha,
    metricsUsed: keys.length + itemsUsed,
    itemsUsed,
    tested: all.length,
    fdrCount: all.filter(t => t.fdrSig).length,
    results,
  };
}

// ── Predefined "obvious" signals ──────────────────────────────────────────────
// Curated correlations that ship with the app so Signals has value on day one,
// before anyone builds a custom one. Computed live via computeCustomSignal(ds).
// Keys reference the metric registry above; each falls back gracefully to no
// data when its source isn't loaded.
export const SEEDED_SIGNALS = [
  { id: 'seed-park-oepe',   name: 'DT Park Rate → OEPE',              xMetric: 'parkPct',  yMetric: 'oepe',      granularity: 'daily',   seeded: true, rationale: 'More pull-forwards usually track with a slower drive-thru total experience.' },
  { id: 'seed-labor-tpph',  name: 'Labor % → TPPH',                   xMetric: 'laborPct', yMetric: 'tpph',      granularity: 'daily',   seeded: true, rationale: 'Throughput per labor hour vs how much labor you are spending.' },
  { id: 'seed-tredb-cashos',name: 'T-Reds Before Total % → Cash Over/Short %', xMetric: 'tRedBPct', yMetric: 'cashOSPct', granularity: 'daily', seeded: true, rationale: 'A classic loss-prevention pairing — reductions before total vs drawer variance.' },
  { id: 'seed-disc-sales',  name: 'Discount % → Net Sales',           xMetric: 'discPct',  yMetric: 'sales',     granularity: 'daily',   seeded: true, rationale: 'Do heavier discount days move top-line sales, or just give margin away?' },
  { id: 'seed-gc-sales',    name: 'Guest Count → Net Sales',          xMetric: 'gc',       yMetric: 'sales',     granularity: 'daily',   seeded: true, rationale: 'Sanity anchor — traffic should strongly track sales; a weak r flags a check-average story.' },
  { id: 'seed-promo-gc',    name: 'Promo % → Guest Count',            xMetric: 'promoPct', yMetric: 'gc',        granularity: 'daily',   seeded: true, rationale: 'Are promotions actually pulling traffic in?' },
  { id: 'seed-fob-base',    name: 'FOB % → Base Food %',              xMetric: 'fobPct',   yMetric: 'baseFoodPct',granularity:'monthly', seeded: true, rationale: 'How much of food-over-base is driven by base food cost vs controllable waste.' },
  { id: 'seed-weekend-sales',name:'Weekend → Net Sales',              xMetric: 'calWeekend',yMetric: 'sales',    granularity: 'daily',   seeded: true, rationale: 'The obvious one — do Sat/Sun run hotter? A weak or negative r on a given store is itself a flag.' },
  { id: 'seed-temp-sales',  name: 'High Temp → Net Sales',            xMetric: 'wxTmax',   yMetric: 'sales',     granularity: 'daily',   seeded: true, rationale: 'Does warmer weather move the top line? Watch for the divergent Spearman flag — the effect is often nonlinear.' },
  { id: 'seed-rain-gc',     name: 'Rainfall → Guest Count',           xMetric: 'wxRain',   yMetric: 'gc',        granularity: 'daily',   seeded: true, rationale: 'Rain days vs traffic — does weather pull guests, and does the drive-thru pick up the slack?' },
  { id: 'seed-fri-sales',   name: 'Friday → Net Sales',               xMetric: 'calFri',   yMetric: 'sales',     granularity: 'daily',   seeded: true, rationale: 'Friday lift — the anchor for the eventual Filet-O-Fish-Fridays product-mix check.' },
  { id: 'seed-price-gc',    name: 'Days Since Price Change → Guest Count', xMetric: 'pxDaysSince', yMetric: 'gc', granularity: 'daily', seeded: true, rationale: 'Price↔traffic, the sibling to weather↔sales — does a fresh reprice cost guests, and does it recover as days-since-change grows?' },
];
