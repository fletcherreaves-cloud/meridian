// Meridian SAGE — Claude API proxy Edge Function v2 (tool use)
// Supports query_daily_activity and query_lifelenz_labor tools.
// Streaming-first: text deltas go to client immediately; tool calls run server-side.
// Deploy: supabase functions deploy sage-chat --no-verify-jwt
// Secrets: ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { qualifiesForRestricted, searchTerms, buildMemorySearchResult } from './memory-kb.js';
import { aggregateLifelenzLabor, LIFELENZ_LABOR_NOTE } from './lifelenz-labor-agg.js';
import { aggregateLaborSummary, fillLaborSummaryFromCtrl, LABOR_SUMMARY_NOTE, ACT_VS_NEED_PAUSE_NOTE, CTRL_FILL_NOTE } from './labor-summary-agg.js';
import { aggregateForecastSnapshots, districtForecastStats, FORECAST_SNAPSHOTS_NOTE } from './forecast-snapshots-agg.js';
import { fetchAllRows } from './paginate.js';
import { applyStreamEvent } from './stream-events.js';
import { appendFinalRoundNudge } from './final-round-nudge.js';
import { aggregateDailyActivity, DAILY_ACTIVITY_NOTE } from './daily-activity-agg.js';
import { lifelenzDarRowToDailyActivityShape, darManualRowToDailyActivityShape, DAR_FALLBACK_NOTE_BY_TIER } from './dar-fallback.js';
import { aggregateStaffingPresence, STAFFING_PRESENCE_NOTE } from './staffing-presence.js';
import { PROMO_ROI_METHOD_NOTE, DISCOUNT_ROI_NO_SIGNAL_NOTE } from './promo-roi-note.js';
import { EOM_RECOUNT_NOTE } from './eom-recount-note.js';
import { aggregateSmgFullscale, SMG_STANDARDS, SMG_NOTE } from './smg-agg.js';
// dispatch-226.md Task 1 -- verified directly (deno run, real relative import + execution against
// a synthetic fixture) that Deno CAN resolve and run a relative import reaching outside
// supabase/functions/ into src/engine/. This is the FIRST edge function in this repo to do so --
// every other cross-boundary case (promo-roi, forms, etc.) was hand-ported instead because that
// was assumed impossible, never actually tested. Reused verbatim here for zero drift between what
// the in-app EOM Dashboard's Change Monitor shows and what SAGE reports on the same data.
import { closeWindowStartFor, ledgerScopeDiff, crossStoreRecountConsistency, crossStoreConsistencyText } from '../../../src/engine/eom-ledger-baseline.js';
// Task #74 -- query_data_health tool. scripts/lib/scheduled-pull-registry.mjs is plain JS with
// no Node-specific APIs (same shape as the src/engine/ imports above), so it should resolve the
// same way in Deno; not independently re-verified against the live function (this session has
// no way to deploy or exercise it -- see memory/finding-sage-metric-resolver-not-a-small-port-
// 2026-09-16.md's own note on that gap). The actual query/classify logic lives in ./data-health.js
// specifically so it's testable from the Vitest suite even though this import path isn't.
import { streamRegistryEntries, classifyStream, summarizeDataHealth } from './data-health.js';
import { aggregateFormsCompletion, FORMS_NOTE } from './forms-agg.js';
import { checkOrdersTax } from '../../../src/engine/delivery-reconciliation.js';
// 2026-12-15 security pass (memory/finding-sage-tool-scope-audit-2026-12-15.md): scope derivation,
// prompt construction, request validation and the scheduled-run credential all live in plain-JS
// modules next to this file so the SAME code is what the Vitest suite exercises.
import {
  normLoc, applyScope, businessDateChicago, checkLogEventScope,
  planFindingSave, scopeCoverage, memoryQueryPolicy,
} from './scope.js';
import { setStoreNames } from './system-prompt.js';
import { resolveRequest } from './request-pipeline.js';
import { refuseToolInMode, sanitizeToolInput } from './tool-policy.js';

const SUPABASE_URL         = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_API_KEY    = Deno.env.get('ANTHROPIC_API_KEY')!;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const STORE_NAMES: Record<string, string> = {
  '3708':  'Ardmore-Broadway',
  '5183':  'Chickasha-So 4th',
  '5985':  'Durant-US Hwy 70/22',
  '6178':  'Chipley-St Rd 77',
  '6838':  'Defuniak Springs',
  '6972':  'Ada-Country Club',
  '10034': 'Bonifay',
  '10422': 'Atoka-Mississippi',
  '10915': 'Seminole-Milt Phillips',
  '11657': 'Purcell',
  '13113': 'Madill-Hwy 70',
  '18213': 'Lindsay-Wal-Mart',
  '20475': 'OKC-I240/Sooner',
  '24471': 'Ardmore-Cooper/12th',
  '29760': 'Duncan-Hwy 81',
  '31357': 'Pauls Valley-Ballard Rd',
  '32525': 'Sulphur',
  '33109': 'Marietta',
  '33222': 'Elgin',
  '33704': 'Tecumseh',
  '34222': 'Harrah',
  '35064': 'Holdenville',
  '35242': 'Cottondale',
  '37566': 'Mossy Head',
  '38609': 'Freeport',
  '43380': 'Tishomingo-Main & Refuge',
  '43701': 'Ponce de Leon-Hwy 81/I-10',
};

const TOOLS = [
  {
    name: 'query_daily_activity',
    description: `Query live QSRSoft daily activity data from Meridian's database.
Use for any question about: sales performance, drive-thru (DT) speed, OEPE, kitchen (KVS) speed, front-counter (R2P) speed, daily tracking, store comparisons, pacing vs projection, or recent trends.
Returns aggregated results per store, including oepe_avg_sec/kvs_avg_sec/r2p_avg_sec (the same formulas the in-app panels use -- see each result's note field).
Date fields are YYYY-MM-DD. For "today" use today's date. For "yesterday" subtract 1 day.
DT speed (dt_avg_sec) is a simpler raw metric; prefer oepe_avg_sec for a real drive-thru-speed question. Target: <200s green, 200-240s amber, >240s red.
By default this covers the WHOLE business day. For a question about a specific part of the day (closing shift, "after 4pm", dinner, breakfast, etc.), pass hour_slot_min/hour_slot_max to scope every returned figure to just that window -- do not try to approximate a daypart question with the whole-day numbers.`,
    input_schema: {
      type: 'object',
      properties: {
        start_date: {
          type: 'string',
          description: 'Start date YYYY-MM-DD (inclusive). Required.',
        },
        end_date: {
          type: 'string',
          description: 'End date YYYY-MM-DD (inclusive). Defaults to start_date for single-day queries.',
        },
        locs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Store loc IDs to filter (e.g. ["29760","32525"]). Omit for all 27 stores.',
        },
        hour_slot_min: {
          type: 'string',
          description: `Optional: restrict to a time-of-day window, inclusive lower bound. hour_slot values run "05:00" through "28:00", each naming the END of that hourly block (e.g. "06:00" = the 5am-6am block), covering the 4am-to-4am business day. Common windows: "night"/closing/after 4pm -> hour_slot_min "17:00" (omit hour_slot_max); dinner peak (5-7pm clock time) -> hour_slot_min "18:00", hour_slot_max "19:00"; breakfast/lunch -- ask the user for their exact definition rather than guessing, this app has no single agreed boundary for those yet.`,
        },
        hour_slot_max: {
          type: 'string',
          description: 'Optional: restrict to a time-of-day window, inclusive upper bound. Same hour_slot convention as hour_slot_min. Omit for no upper bound (i.e. "from hour_slot_min through close").',
        },
      },
      required: ['start_date'],
    },
  },
  {
    name: 'query_lifelenz_labor',
    description: `Query LifeLenz scheduling data — scheduled vs needed labor hours by store and date.
Use for questions about: staffing gaps, over/under-scheduling, VLH (variable labor hours).
Returns per-store scheduled vs needed hours summary.`,
    input_schema: {
      type: 'object',
      properties: {
        start_date: {
          type: 'string',
          description: 'Start date YYYY-MM-DD (inclusive). Required.',
        },
        end_date: {
          type: 'string',
          description: 'End date YYYY-MM-DD (inclusive). Defaults to start_date.',
        },
        locs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Store loc IDs to filter. Omit for all stores.',
        },
      },
      required: ['start_date'],
    },
  },
  {
    name: 'query_labor_summary',
    description: `Query exact-window OT dollars/hours and the Controls-basis staffing gap ("Act vs Need") by store, from the SAME authoritative auto QSRSoft streams the owner's own Controls exports read (qsr_labor_summary, qsr_daily_activity_rollup) -- NOT LifeLenz.
ALWAYS use this (never the fixed 60-day LABOR & STAFFING summary above, and never scale/halve it) for any OT-dollar or under/over-staffed question about a SPECIFIC date range -- the 60-day summary is a fixed window and cannot be rescaled to answer a different one.
Prefer this over query_lifelenz_labor for "which stores are under/over-staffed" and "how much OT" questions: LifeLenz's own need baseline is separately calibrated from the Controls basis and can disagree sharply, in magnitude AND direction, for the same store on the same day.
Returns per-store: OT $ total, OT hours total, and Act-vs-Need hours/day (negative = under-staffed, positive = over-staffed), each summed/averaged over the EXACT requested window.`,
    input_schema: {
      type: 'object',
      properties: {
        start_date: {
          type: 'string',
          description: 'Start date YYYY-MM-DD (inclusive). Required.',
        },
        end_date: {
          type: 'string',
          description: 'End date YYYY-MM-DD (inclusive). Defaults to start_date.',
        },
        locs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Store loc IDs to filter. Omit for all stores.',
        },
      },
      required: ['start_date'],
    },
  },
  {
    name: 'query_staffing_presence',
    description: `Query role-level staffing presence from raw QSRSoft clock punches (qsr_punch_times) -- who WORKED, classified by role (GM / DM-AM / Swing-Shift-Manager / crew-other), never by name.
Use for questions about: which role actually covers closing/night shifts, whether GMs or DMs are working more mid or closing shifts, staffing coverage by part of the day, shift counts/hours by role.
This is the ONLY tool that can answer a staffing-PRESENCE question (who was on shift) -- query_lifelenz_labor and query_labor_summary answer scheduled-vs-needed HOURS, not who/what role actually worked.
CRITICAL, confirmed repeatedly in this district: GM and most DM/AM roles are commonly salaried-exempt and do not use the time clock at all. A zero or near-zero gm_shifts/dm_am_shifts result does NOT mean no GM/DM was present -- say so explicitly, never report it as "no GM worked" or imply absence.
This tool NEVER returns a name or an identifiable id -- only role-level, store-level counts (shifts, hours, distinct-people counts). Never state or imply anything about a specific named individual from this data, even if the user names one -- report only the aggregate.
By default covers the whole day. Pass after_local_hour to scope to shifts that STARTED at or after that local clock hour (e.g. 16 for "after 4pm"/closing) -- hours reported are each shift's FULL duration, not clipped to the window.`,
    input_schema: {
      type: 'object',
      properties: {
        start_date: {
          type: 'string',
          description: 'Start date YYYY-MM-DD (inclusive). Required.',
        },
        end_date: {
          type: 'string',
          description: 'End date YYYY-MM-DD (inclusive). Defaults to start_date.',
        },
        locs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Store loc IDs to filter. Omit for all stores.',
        },
        after_local_hour: {
          type: 'number',
          description: 'Optional: only count shifts that STARTED at or after this local clock hour (0-23, America/Chicago -- every store in this district shares one timezone). E.g. 16 for "after 4pm"/closing shifts. Omit for the whole day.',
        },
      },
      required: ['start_date'],
    },
  },
  {
    name: 'query_forecast_snapshots',
    description: `Query forecast accuracy history — MAPE (mean absolute percentage error) AND signed bias by store, date, and forecast source.
Use for questions about: forecast accuracy, which forecast model is best, how accurate predictions have been, MAPE trends.
This is also the ONLY source for DIRECTIONAL questions — "is the forecast running high or low", "how many stores are under-forecast", "should we correct schedules up or down". MAPE is unsigned by definition (it is an absolute value) and can NEVER answer a directional question, no matter how close its magnitude looks to a suspected bias — do not infer direction, a sign, or an over/under store count from mape alone. Use this tool's avg_signed_pct_error / stores_under / stores_over / district_avg_signed_pct_error fields instead.
Sources: 'ai' = Meridian AI model, 'ly' = last-year-adjusted, 'blend' = average of ai+ly, 'di' = dialed-in manual, 'qsr' = QSRSoft projection.
Returns per-store MAPE and signed-bias averages for each source over the date range.`,
    input_schema: {
      type: 'object',
      properties: {
        start_date: {
          type: 'string',
          description: 'Start date YYYY-MM-DD (inclusive). Required.',
        },
        end_date: {
          type: 'string',
          description: 'End date YYYY-MM-DD (inclusive). Defaults to start_date.',
        },
        locs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Store loc IDs to filter. Omit for all stores.',
        },
        source: {
          type: 'string',
          enum: ['ai', 'ly', 'blend', 'di', 'qsr'],
          description: 'Filter to a single forecast source. Omit to return all sources.',
        },
      },
      required: ['start_date'],
    },
  },
  {
    name: 'query_promo_roi',
    description: `Analyze whether PROMOTIONS are paying for themselves, per store. DISCOUNT ROI cannot be measured (see below) and always returns "cannot determine" -- do not present it as a finding of zero/no effect.
Use for questions about: promo ROI, "are our promos working", "which stores should run more/fewer LTOs".
Method (matched-day, promo only): for each store, days a REAL org_events promo-calendar tag covers (the national marketing calendar McDonald's corporate sets months ahead) are compared against untagged days WITHIN the same weekday, restricted to that store's own known calendar coverage window. This replaced an earlier same-day promo-dollar-intensity split that was measured to fabricate a large positive lift even at zero true effect (give-away dollars scale with traffic) -- see the tool's returned promo_note for the full mechanism.
Discount has no equivalent exogenous signal (register-level comps are a same-day reactive decision, not on a calendar) and is intentionally left unscored -- see discount_note.
Returns for promo: a district verdict + per-store rows with lift %, extra sales/day, extra give-away/day, gross-profit delta/day, and a verdict (pays / costs / neutral / n/a), PLUS n_candidates and coverage (each store's known calendar window) so you can tell "no calendar tag loaded for this range" apart from "not enough matched days". If reason is present, no stores were scored -- report that honestly, don't imply a null finding.
Needs several weeks of daily data AND a promo calendar tagged for the requested range. This is a directional screen, not a randomized experiment — say so.`,
    input_schema: {
      type: 'object',
      properties: {
        start_date: {
          type: 'string',
          description: 'Start date YYYY-MM-DD (inclusive). Defaults to ~90 days ago. ROI needs a multi-week window.',
        },
        end_date: {
          type: 'string',
          description: 'End date YYYY-MM-DD (inclusive). Defaults to today.',
        },
        margin_rate: {
          type: 'number',
          description: 'Incremental contribution margin on the sales lift (0-1). Default 0.35.',
        },
        locs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Store loc IDs to filter. Omit for all stores.',
        },
      },
      required: [],
    },
  },
  {
    name: 'query_eom_recount_impact',
    description: `Analyze how EOM (end-of-month) inventory RECOUNTS affected FOB (food/beverage on-hand variance) for one month, read from the actual raw count ledger (qsr_raw_item_detail) -- the same engine the in-app EOM Dashboard's Change Monitor uses, so this always agrees with that panel.
Use for questions shaped like: "how did stores that recounted their EOM items impact their final FOB", which stores recounted vs did nothing, which items drove a store's recount, whether a store's recounts helped or hurt its variance, "who's actually working their flagged items".
Method (same-store, same-item, session-count vs final-count within the EOM close window -- the last 3 calendar days of the month): a store's FIRST count of an item in that window is its session baseline; a LATER count of that SAME item in the window is a recount, graded by whether the dollar variance moved toward or away from zero. Deliberately NOT a between-store comparison -- stores recount an item BECAUSE they saw a bad number on it, so ranking recounting stores against non-recounting ones would be confounded by that self-selection, not evidence of who counts better.
IMPORTANT CAVEAT -- do not silently drop this: this tool measures FOB variance impact ONLY. Total food cost % / "Base Food %" is NOT present anywhere in Meridian's data model. If asked about "food cost" broadly (not just FOB), answer the FOB slice this tool gives you and say plainly that total food cost % cannot currently be measured in Meridian -- never imply this tool (or any other) covers it.
Returns: district totals (stores improving/worsened/mixed/no-action, $ moved toward zero, $ moved away from zero) and, per store, an engagement verdict (did the store act on flagged items and did it work) plus its top recounted items.`,
    input_schema: {
      type: 'object',
      properties: {
        period: {
          type: 'string',
          description: 'EOM month to analyze, "YYYY-MM" (e.g. "2026-07"). Required -- this is a monthly EOM-close concept, not a date range. For "last month" compute YYYY-MM from today.',
        },
        locs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Store loc IDs to filter. Omit for every store the caller can see.',
        },
      },
      required: ['period'],
    },
  },
  {
    name: 'query_smg',
    description: `Query SMG VOICE customer-satisfaction survey scores (the McDonald's-mandated third-party guest survey program) -- OSAT / Top-2-Box / OSAT B2B / Accuracy B2B / Drive-Thru problem rate / Overall problem rate, from the monthly FullScale scorecard (smg_fullscale, the same table src/views/smg-voice.js's dashboard reads).
Use for questions about: guest satisfaction, OSAT, "how are we doing on customer surveys", Accuracy B2B, problem rates, which stores are below the SMG standard.
This is uploaded data (SMG VOICE has no live pull yet -- an owner drops the FullScale Excel export monthly), so a period with no rows means "not yet uploaded," not "no visits." Say that plainly rather than implying zero guests were surveyed.
Standards (McDonald's corporate, hard-coded the same as the in-app panel): OSAT Top-2/OSAT B2B/Accuracy B2B >= the store's own std (Top-2 & OSAT B2B 90%, Accuracy B2B 95%); DT Problem & Overall Problem rate <= 10% (lower is better, since these are "% of guests who had a problem"). District figures are response-count-weighted (Σ metric×n / Σn) wherever n exists, falling back to a plain mean only for rows missing n -- never averaged store-to-store blind, per this app's own "never average averages" rule.
Returns: district totals + per-store rows with each metric and a pass/fail flag against standard, sorted worst-Top2-first so the stores needing attention surface first.`,
    input_schema: {
      type: 'object',
      properties: {
        period: {
          type: 'string',
          description: 'Month to analyze, "YYYY-MM" (e.g. "2026-07"). Required -- FullScale scores are monthly, not daily. For "last month" compute YYYY-MM from today.',
        },
        locs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Store loc IDs to filter. Omit for every store the caller can see.',
        },
      },
      required: ['period'],
    },
  },
  {
    name: 'query_data_health',
    description: `Check whether Meridian's own automated data streams are current -- QSRSoft DAR, FOB, eBOS, LifeLenz labor/schedule, LifeLenz Attendance, the 3 emailed streams (Daily Glimpse/Sales Ledger/Cash Sheet), Inventory Summary, Forecast Week Cache, and the 6 monthly Performance-Review streams (Roster Statistics, Employee Roster, Turnover, Digital App, McDelivery, Shift Manager) -- using the SAME per-stream freshness check and thresholds the in-app At-A-Glance data-freshness checklist uses, so this always agrees with what the app itself shows.
Use this whenever: the owner asks if data is current/up to date/why a number looks missing or stale, a query_* tool result looks surprisingly low, zero, or empty and a stale pull is a plausible explanation worth checking BEFORE concluding something is operationally wrong, or you are generally troubleshooting "why don't I see today's numbers."
This is a TROUBLESHOOTING/meta tool, not a business-data tool -- it never returns any store-level figures, only how current each tracked table is as of right now (one query per stream, no per-store breakdown).
Returns every tracked stream's latest date, days stale, and severity (ok / warn = 1+ day past its own cadence / crit = 3+ days past it), plus the single worst stream if any are behind schedule.`,
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'query_forms',
    description: `Query QSRSoft Forms completion -- shift checklists / travel-path forms (Opening, Pre-Shift, Closing, etc.), from qsr_forms_completion (the same table src/views/forms-panel.js's dashboard reads). One row per SCHEDULED OCCURRENCE, so this answers "was the form done," not just "was it submitted."
Use for questions about: form/checklist compliance, which stores are missing shift forms, which specific form (e.g. "Closing Checklist") is being skipped, form completion rate/pass rate by store or estate-wide.
Rolls up to store-day pass/fail per form (a store-day "passes" a form when its completed-vs-resolved ratio clears that form's threshold, 80% by default) using the SAME computeFormStoreDayRollup/computeFormSummary logic the in-app panel uses -- never re-derive this independently. "Resolved" excludes occurrences still open (not yet due) -- an open occurrence is neither a pass nor a miss yet.
Returns per-store totals (resolved/completed/missed counts, pass rate) and per-form totals across the range, worst-performing form first.`,
    input_schema: {
      type: 'object',
      properties: {
        start_date: {
          type: 'string',
          description: 'Start date YYYY-MM-DD (inclusive). Required.',
        },
        end_date: {
          type: 'string',
          description: 'End date YYYY-MM-DD (inclusive). Defaults to start_date for single-day queries.',
        },
        locs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Store loc IDs to filter. Omit for every store the caller can see.',
        },
      },
      required: ['start_date'],
    },
  },
  {
    name: 'log_event',
    description: `Log a store-level operational event into org_events -- the SAME table and write pipeline the in-app Quick-Capture entry point ("+ Log Something") and Events Calendar use. Use this when the owner or a caller describes something that happened or is happening at a specific store, worth recording for future correlation (a call-out, equipment outage, local event, competitor move, weather, construction, etc.), rather than just discussing it in chat and letting it evaporate.
event_type is a short free-text category slug, not a fixed enum -- use the closest match from the app's own taxonomy if one obviously fits (e.g. "staffing", "power", "weather", "road_closure", "event", "promo", "maintenance", "training", "comp"), or "other" if nothing fits. An unrecognized slug is still logged correctly (the app's own display falls back to a generic "Other" treatment) -- never refuse to log something because you're unsure of the exact category.
This writes to the SAME table the tile-based entry point writes to -- no separate schema, no drift between "typed it" and "told SAGE." After logging, this also reports back the REAL measured historical sales impact (from the Event Impact Registry, event_impact table) for this exact event type at this exact store, if one exists yet -- a genuine measured number, never invented, and says plainly when nothing has been measured yet (e.g. a first-time occurrence).
RBAC: a restricted caller (anyone whose profile scopes them to specific stores) can only log events for stores within their own accessible_locs -- a request for a store outside that set is refused outright, never silently redirected to an allowed store.`,
    input_schema: {
      type: 'object',
      properties: {
        loc: {
          type: 'string',
          description: 'Store loc ID this event applies to. Required.',
        },
        event_type: {
          type: 'string',
          description: 'Short category slug, e.g. "staffing", "power", "weather", "road_closure", "event", "promo", "maintenance", "training", "comp". Use "other" if nothing fits -- still logged correctly either way. Defaults to "other".',
        },
        label: {
          type: 'string',
          description: 'Short human-readable label for this event, e.g. "Called out sick" or "Street festival downtown". Required.',
        },
        note: {
          type: 'string',
          description: 'Optional longer free-text note / detail beyond the label.',
        },
        date: {
          type: 'string',
          description: 'Date YYYY-MM-DD this event applies to. Defaults to today (the current 4am-cutover business day, matching the rest of the app).',
        },
      },
      required: ['loc', 'label'],
    },
  },
  {
    name: 'check_delivery_tax_rates',
    description: `Check Uber Eats delivery orders against each store's own sales tax rate, using the SAME engine (checkOrdersTax/classifyRateMismatch) the in-app Delivery Reconciliation panel uses -- this always agrees with that panel.
Use for questions about: delivery tax rate mismatches, whether Uber Eats is charging the right tax, which stores/orders look off.
IMPORTANT -- do not overclaim a bug. A mismatched order gets a diagnosis, never a verdict: 'missing_municipal' means the effective rate lands exactly on the store's own State+County rate (no city portion) -- this MAY be a calculation error, OR it may be CORRECT destination-based sourcing (Oklahoma and Florida both source delivery tax to the customer's delivery address, not the store's; a delivery outside city limits legitimately owes no city tax). Neither Meridian's data nor Uber Eats Manager exposes a per-order delivery address, so this cannot be settled at the order level from this tool alone. 'unexplained' means the mismatch fits no known pattern -- flag it for a human, never guess a cause. Always state both possibilities for 'missing_municipal' results; never tell the owner money is definitely owed.
Only 'Completed' orders are checked. Returns district + per-store counts (checked, rate mismatches, missing_municipal, unexplained) and net dollar impact.
Set save_finding=true only when the result is genuinely worth a durable record (a real pattern found, not a routine clean check) -- this persists a write-up to the Delivery Reconciliation history, visible to anyone with access to the stores involved.`,
    input_schema: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'Start date YYYY-MM-DD (inclusive). Defaults to 30 days ago.' },
        end_date: { type: 'string', description: 'End date YYYY-MM-DD (inclusive). Defaults to today.' },
        locs: { type: 'array', items: { type: 'string' }, description: 'Store loc IDs to filter. Omit for all stores you can see.' },
        save_finding: { type: 'boolean', description: 'Persist a write-up of this result as a durable finding. Default false -- only set true for a genuinely noteworthy result.' },
      },
      required: [],
    },
  },
  {
    name: 'search_qsr_kb',
    description: `Search the official QSRSoft Help Center / Knowledge Base — the vendor's own documentation for how QSRSoft reports, eBOS, DAR, food-cost/FOB, inventory counts, and forms work.
Use this whenever a question is about HOW QSRSoft works, what a QSRSoft metric/report/field MEANS, how to do something in QSRSoft, or when you need the vendor's authoritative definition to ground an answer (e.g. "how does QSRSoft calculate stat variance", "what is OEPE", "how do I run the raw item report", "what does a red model mean").
Prefer this over guessing at QSRSoft terminology. Returns the most relevant articles (title, section, body excerpt, url). Cite the article title when you use it. Not a source of the owner's live store data — use the query_* tools for that.`,
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search terms — QSRSoft concept, report name, metric, or how-to question. Required.',
        },
        limit: {
          type: 'number',
          description: 'Max articles to return (1-8). Default 5.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_project_memory',
    description: `Search Meridian's curated internal project memory -- findings, reference material, analysis, and design notes written while building and operating this system.
Use this for questions about WHY a metric or panel works the way it does, past investigations into specific stores/numbers, data-source reference material, or prior analysis on a topic (e.g. "what did we find about padding at a store", "how is R2P calculated", "what's the CFV predictability ceiling").
This is a small, hand-curated slice of the project's internal notes -- not engineering process, not every file that exists. Some results may be withheld depending on your access level; do not assume a low or zero result count means nothing was ever found.
Not a source of live store data -- use the query_* tools for that.`,
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search terms -- a topic, metric, store, or past finding to look up. Required.',
        },
        limit: {
          type: 'number',
          description: 'Max documents to return (1-8). Default 5.',
        },
      },
      required: ['query'],
    },
  },
  // Server-side tool -- runs on Anthropic's infrastructure, not through runTool(). Claude
  // decides on its own when a question needs live web information (local news/weather/events
  // explaining a sales anomaly, school-calendar/community-event lookups, anything outside
  // Meridian's own data) rather than this being wired to one specific feature. Dynamic-filtering
  // variant (claude-opus-5 supports it); see streamAnthropicCall's content_block handling and the
  // round loop's `pause_turn` branch for why this needed two small fixes alongside it -- a
  // server tool returns results WITHIN the same streamed turn (never a `tool_use` stop_reason
  // the client has to round-trip), and can itself pause if its internal search loop runs long.
  { type: 'web_search_20260209', name: 'web_search', max_uses: 5 },
];

// ── RBAC scoping ── normLoc / applyScope / businessDateChicago now live in scope.js (imported above).
const SCOPE_NOTE = 'Access-restricted: per-store detail is limited to YOUR store(s). District totals/averages and your rank include all stores for context — but you must NEVER reveal, name, or infer another individual store’s figures.';

// ── Matched-day promo/discount lift — port of src/engine/promo-roi.js ─────────
// dispatch-113.md — split by an EXOGENOUS org_events 'promo' tag, not by same-day promo-dollar
// intensity. See src/engine/promo-roi.js's top-of-file comment for the full rationale; this hand-
// port must match its methodology exactly, or SAGE and the panel disagree on the same data again
// (the exact trap dispatch-111's resolution already hit once for the unrelated sourcing bug).
function _mean(a: number[]): number { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }

type PRec = { loc: string; dow: number; sales: number; gc: number | null; spend: number };
// tagCoverage: { tagged: Record<loc, Set<'YYYY-MM-DD'>>, covStart: Record<loc,string>, covEnd: Record<loc,string> }.
// A record's own ISO date key must be supplied per-row (dk) so matchedLift can check it against
// that loc's known calendar window without re-deriving a date string from a Date object here.
type TagCoverage = { tagged: Record<string, Set<string>>; covStart: Record<string, string>; covEnd: Record<string, string> };
function matchedLift(records: Array<PRec & { dk: string }>, tagCoverage: TagCoverage, marginRate: number, minDays = 24, minPerCell = 2) {
  const { tagged, covStart, covEnd } = tagCoverage;
  const byLoc: Record<string, Array<PRec & { dk: string }>> = {};
  for (const r of records) {
    if (!(r.sales > 0)) continue;
    const lo = covStart[r.loc], hi = covEnd[r.loc];
    if (!lo || !hi) continue; // no calendar coverage at all for this store/lever
    if (r.dk < lo || r.dk > hi) continue; // outside the KNOWN calendar window -- unknown, not "untagged"
    (byLoc[r.loc] ||= []).push(r);
  }
  const nCandidates = Object.keys(byLoc).length;
  if (!nCandidates) return { district: null, byStore: [] as Array<Record<string, unknown>>, nCandidates: 0, reason: 'no_exogenous_tag_data' as const };

  const byStore: Array<Record<string, unknown>> = [];
  for (const loc of Object.keys(byLoc)) {
    const rows = byLoc[loc];
    if (rows.length < minDays) continue;
    const tagSet = tagged[loc] || new Set<string>();
    const cells: Record<number, { heavy: PRec[]; light: PRec[] }> = {};
    for (const r of rows) { (cells[r.dow] ||= { heavy: [], light: [] }); (tagSet.has(r.dk) ? cells[r.dow].heavy : cells[r.dow].light).push(r); }
    let wSum = 0, exS = 0, exG = 0, exSp = 0, baseS = 0, nCells = 0;
    for (const dow of Object.keys(cells)) {
      const { heavy, light } = cells[+dow];
      if (heavy.length < minPerCell || light.length < minPerCell) continue;
      const hS = _mean(heavy.map(r => r.sales)), lS = _mean(light.map(r => r.sales));
      const hG = _mean(heavy.map(r => r.gc ?? 0)), lG = _mean(light.map(r => r.gc ?? 0));
      const hSp = _mean(heavy.map(r => r.spend)), lSp = _mean(light.map(r => r.spend));
      const w = heavy.length + light.length; wSum += w; nCells++;
      exS += (hS - lS) * w; exG += (hG - lG) * w; exSp += (hSp - lSp) * w; baseS += lS * w;
    }
    if (!wSum || nCells < 1) continue;
    const extraSales = exS / wSum, extraSpend = exSp / wSum, base = baseS / wSum;
    const gp = extraSales * marginRate - extraSpend;
    const verdict = extraSpend <= 0 ? 'n/a' : gp > Math.max(5, 0.02 * Math.abs(extraSpend)) ? 'pays' : gp < -Math.max(5, 0.02 * Math.abs(extraSpend)) ? 'costs' : 'neutral';
    byStore.push({ loc, name: STORE_NAMES[loc] || `Store ${loc}`, days: rows.length,
      lift_pct: base > 0 ? +(extraSales / base * 100).toFixed(1) : null,
      extra_sales_per_day: Math.round(extraSales), extra_giveaway_per_day: Math.round(extraSpend),
      gross_profit_delta_per_day: Math.round(gp), verdict });
  }
  let dW = 0, dS = 0, dSp = 0, dGp = 0;
  for (const s of byStore) { const w = s.days as number; dW += w; dS += (s.extra_sales_per_day as number) * w; dSp += (s.extra_giveaway_per_day as number) * w; dGp += (s.gross_profit_delta_per_day as number) * w; }
  const district = dW ? { stores: byStore.length, extra_sales_per_day: Math.round(dS / dW), extra_giveaway_per_day: Math.round(dSp / dW), gross_profit_delta_per_day: Math.round(dGp / dW), verdict: (dSp / dW) <= 0 ? 'n/a' : (dGp / dW) > 0 ? 'pays' : (dGp / dW) < 0 ? 'costs' : 'neutral' } : null;
  byStore.sort((a, b) => (a.gross_profit_delta_per_day as number) - (b.gross_profit_delta_per_day as number));
  return { district, byStore, nCandidates, coverage: { covStart, covEnd } };
}

// Build the exogenous tag-coverage map directly from org_events -- the Deno function has
// service-role Supabase access, so unlike the client engine (which has to reconstruct this from
// the already-hydrated mf_events day-map) it can just query the source table. Restricted to
// event_type='promo' rows, enumerated day-by-day. See src/engine/promo-roi.js's
// promoTagCoverage() -- same semantics, ported since Deno can't import the client engine.
async function loadPromoTagCoverage(sb: ReturnType<typeof createClient>, startDate: string, endDate: string): Promise<TagCoverage> {
  // Overlap condition, not a containment one -- a calendar window that starts before startDate or
  // ends after endDate still needs to be counted for the days of it that DO fall in range.
  const { data, error } = await sb.from('org_events').select('loc,date_start,date_end')
    .eq('event_type', 'promo').lte('date_start', endDate).gte('date_end', startDate);
  const tagged: Record<string, Set<string>> = {}, covStart: Record<string, string> = {}, covEnd: Record<string, string> = {};
  if (error || !data) return { tagged, covStart, covEnd };
  for (const row of data as Array<{ loc: string; date_start: string; date_end: string }>) {
    const loc = normLoc(row.loc);
    let d = new Date(row.date_start + 'T12:00:00'); const end = new Date((row.date_end || row.date_start) + 'T12:00:00');
    for (let guard = 0; d <= end && guard < 400; guard++) {
      const dk = d.toISOString().slice(0, 10);
      (tagged[loc] ||= new Set<string>()).add(dk);
      if (!covStart[loc] || dk < covStart[loc]) covStart[loc] = dk;
      if (!covEnd[loc] || dk > covEnd[loc]) covEnd[loc] = dk;
      d = new Date(d.getTime() + 86400000);
    }
  }
  return { tagged, covStart, covEnd };
}
const NO_EXOGENOUS_SIGNAL: TagCoverage = { tagged: {}, covStart: {}, covEnd: {} };

// `allowed` = the caller's accessible store set (null = full access). When set,
// tools query ALL stores (for district context) but expose per-store detail only
// for the caller's stores.
// `tenantId` (2026-11-03, memory/plan-knowledge-backbone-2026-11-03.md) -- the caller's own
// profiles.tenant_id, threaded through so search_project_memory can scope its query to it
// explicitly, rather than relying solely on sage_memory_kb's RLS policies, which this file's own
// service-role client (SUPABASE_SERVICE_KEY, below) bypasses entirely. A no-op in today's
// single-tenant deployment (every row shares the one tenant_id), but without it a future
// second tenant's SAGE session would see every other tenant's memory_kb rows mixed in.
// `mode` ('chat' | 'task' | 'scheduled') gates the write tools -- see tool-policy.js. A scheduled run is
// read-only: log_event is refused and check_delivery_tax_rates' save_finding is dropped.
async function runTool(name: string, rawInput: Record<string, unknown>, allowed: Set<string> | null = null, role = 'unknown', tenantId: string | null = null, userId: string | null = null, mode = 'chat'): Promise<string> {
  const refusal = refuseToolInMode(name, mode);
  if (refusal) return refusal;
  const input = sanitizeToolInput(name, rawInput, mode);
  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  if (name === 'query_daily_activity') {
    const today = new Date().toISOString().slice(0, 10);
    const startDate = (input.start_date as string) || today;
    const endDate   = (input.end_date   as string) || startDate;
    const locs      = input.locs as string[] | undefined;
    const hourSlotMin = input.hour_slot_min as string | undefined;
    const hourSlotMax = input.hour_slot_max as string | undefined;

    const { data, error } = await fetchAllRows(() => {
      let q = sb
        .from('qsr_daily_activity')
        .select('loc,dt,product_sales,proj_sales_dollars,dt_untilserve,dt_untilstore,dt_heldtime,dt_trans_cnt,mfy1_untilserve,mfy1_trans_cnt,mfy2_untilserve,mfy2_trans_cnt,fc_untilserve,fc_untilclosedrawer,fc_trans_cnt')
        .gte('dt', startDate)
        .lte('dt', endDate)
        // Full PK order (loc, dt, hour_slot) -- required for offset paging, see paginate.js.
        .order('dt').order('loc').order('hour_slot');
      // Owner-reported, live-diagnosed 2026-10-13: the model's own `locs` input (typically an
      // unpadded store number like "3708", exactly how a store is referred to in conversation)
      // was being filtered against this table's zero-padded 7-char loc column verbatim --
      // `.in('loc', ['3708'])` against rows stored as "0003708" matches nothing, returning an
      // empty/"odd" result for every query this way. The model had to spend several tool-call
      // rounds self-diagnosing this exact padding mismatch before it could retry correctly
      // (confirmed live: a multi-round SAGE answer narrated "the filter needed the zero-padded
      // NSN. Let me re-pull." and then ran out of its tool-call budget before it could). Same
      // fix as qsr_raw_item_detail/qsr_forms_completion below, which already padded correctly
      // -- propagated here and to every other unpadded `.in('loc', locs)` site in this file.
      if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10)).padStart(7, '0'))); // restricted users always query all → scoped below
      // Daypart filter (2026-10-27): hour_slot is the table's own time-of-day axis. Owner-
      // confirmed convention (same session that surfaced this gap): hour_slot is the END of each
      // hourly block, "05:00" through "28:00" for the 4am-to-4am business day.
      if (hourSlotMin) q = q.gte('hour_slot', hourSlotMin);
      if (hourSlotMax) q = q.lte('hour_slot', hourSlotMax);
      return q;
    });
    if (error) return `Database error: ${error.message}`;

    // Stale-pull protection (owner-reported 2026-12-10, AI Insights sales-reconciliation gap):
    // qsr_daily_activity's own pull is schedule-paused (CLAUDE.md, QSRSoft Operator Security
    // Notice), so an empty tier 1 here used to mean "no data" even when fresher data existed
    // elsewhere. Same 3-tier fallback src/lib/supabase.js's withDarAutoFallback already gives the
    // client -- reimplemented here (dar-fallback.js) since Deno can't import that module. Each
    // tier is tried only when every tier before it came back empty; never merged/blended.
    let rows = data;
    let sourceTier = 'qsrsoft';
    if (!rows?.length) {
      const padLocs = locs?.length ? locs.map(l => String(parseInt(l, 10)).padStart(7, '0')) : null;
      const { data: llData } = await fetchAllRows(() => {
        let q = sb.from('lifelenz_dar').select('loc,dt,start_time,net_sales').gte('dt', startDate).lte('dt', endDate)
          .order('dt').order('loc').order('start_time'); // total order required for offset paging, see paginate.js
        if (padLocs && !allowed) q = q.in('loc', padLocs);
        return q;
      });
      if (llData?.length) {
        rows = llData.map(lifelenzDarRowToDailyActivityShape);
        if (hourSlotMin || hourSlotMax) rows = rows.filter(r =>
          (!hourSlotMin || r.hour_slot >= hourSlotMin) && (!hourSlotMax || r.hour_slot <= hourSlotMax));
        sourceTier = 'lifelenz';
      }
      if (!rows?.length) {
        // dar_rows' loc column is unpadded ("3708", not "0003708" -- same convention
        // src/lib/supabase.js's loadDarRows/_unpadLocStr document), unlike qsr_daily_activity and
        // lifelenz_dar above, so this tier filters by loc client-side after the fetch rather than
        // via `.in('loc', padLocs)` -- matching loadDarRows' own precedent, which takes no locs
        // param at all for the same reason.
        const unpaddedLocs = locs?.length ? new Set(locs.map(l => String(parseInt(l, 10)))) : null;
        const { data: manualData } = await fetchAllRows(() =>
          sb.from('dar_rows').select('loc,date,hour,sales').gte('date', startDate).lte('date', endDate)
            .order('date').order('loc').order('hour')); // total order required for offset paging, see paginate.js
        const scopedManual = (manualData || []).filter(r =>
          !unpaddedLocs || allowed || unpaddedLocs.has(String(parseInt(r.loc, 10))));
        if (scopedManual.length) {
          rows = scopedManual.map(darManualRowToDailyActivityShape);
          if (hourSlotMin || hourSlotMax) rows = rows.filter(r =>
            (!hourSlotMin || r.hour_slot >= hourSlotMin) && (!hourSlotMax || r.hour_slot <= hourSlotMax));
          sourceTier = 'manual';
        }
      }
    }
    if (!rows?.length) return `No sales data found for ${startDate}${endDate !== startDate ? ` to ${endDate}` : ''}${hourSlotMin || hourSlotMax ? ' in the requested time-of-day window' : ''} in any source (QSRSoft DAR, LifeLenz DAR, or manual upload). The data may not be available yet for this date range.`;

    const stores = aggregateDailyActivity(rows, STORE_NAMES);

    const totalSales = stores.reduce((s, r) => s + r.sales, 0);
    const totalProj  = stores.reduce((s, r) => s + r.qsr_proj, 0);

    const sc = applyScope(stores, allowed);
    const fallbackNote = DAR_FALLBACK_NOTE_BY_TIER[sourceTier];
    return JSON.stringify({
      date_range: startDate === endDate ? startDate : `${startDate} to ${endDate}`,
      ...(hourSlotMin || hourSlotMax ? { hour_slot_window: `${hourSlotMin || '05:00'}-${hourSlotMax || '28:00'}` } : {}),
      data_source: sourceTier,
      district_total_sales:    totalSales,
      district_total_proj:     totalProj,
      district_vs_proj_pct:    totalProj > 0 ? +((totalSales / totalProj - 1) * 100).toFixed(1) : null,
      district_store_count:    stores.length,
      stores: sc.stores,
      ...(sc.restricted ? { access: 'restricted', hidden_stores: sc.hidden, scope_note: SCOPE_NOTE } : {}),
      note: fallbackNote ? `${DAILY_ACTIVITY_NOTE} ${fallbackNote}` : DAILY_ACTIVITY_NOTE,
    });
  }

  if (name === 'query_lifelenz_labor') {
    const today = new Date().toISOString().slice(0, 10);
    const startDate = (input.start_date as string) || today;
    const endDate   = (input.end_date   as string) || startDate;
    const locs      = input.locs as string[] | undefined;

    const { data, error } = await fetchAllRows(() => {
      let q = sb
        .from('lifelenz_schedule')
        // ⚠️ sch_crew / need_crew DO NOT EXIST on this table. Selecting them makes PostgREST
        // reject the whole query with `column lifelenz_schedule.sch_crew does not exist`, so the
        // tool returns a database error and SAGE drops LifeLenz from its answer entirely.
        //
        // They were never used either -- the aggregation reads only sch_vlh and need_vlh. The
        // dead columns rode along invisibly while the table NAME was also wrong (#598): a 404 on
        // `lifelenz_schedules` masked them, and fixing the name surfaced them as a 400. Verified
        // against live Supabase 2026-08-23, column by column: sch_vlh 200, need_vlh 200,
        // sch_crew 400, need_crew 400.
        .select('loc,date,sch_vlh,need_vlh')
        .gte('date', startDate)
        .lte('date', endDate)
        // Full PK order (loc, date) -- required for offset paging, see paginate.js.
        .order('date').order('loc');
      if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10)).padStart(7, '0')));
      return q;
    });
    if (error) return `Database error: ${error.message}`;
    if (!data?.length) return `No LifeLenz schedule data found for ${startDate}${endDate !== startDate ? ` to ${endDate}` : ''}.`;

    // #82 / memory/dispatch-82.md Part B — see lifelenz-labor-agg.js for the bug this fixes
    // (gap_vlh had no period in its name and SAGE read the window total as a daily rate).
    const stores = aggregateLifelenzLabor(data, STORE_NAMES);

    const sc = applyScope(stores, allowed);
    return JSON.stringify({
      date_range: startDate === endDate ? startDate : `${startDate} to ${endDate}`,
      district_store_count: stores.length,
      stores: sc.stores,
      ...(sc.restricted ? { access: 'restricted', hidden_stores: sc.hidden, scope_note: SCOPE_NOTE } : {}),
      note: LIFELENZ_LABOR_NOTE,
    });
  }

  if (name === 'query_labor_summary') {
    const today = new Date().toISOString().slice(0, 10);
    const startDate = (input.start_date as string) || today;
    const endDate   = (input.end_date   as string) || startDate;
    const locs      = input.locs as string[] | undefined;

    const [ot, rollup, ctrl] = await Promise.all([
      fetchAllRows(() => {
        let q = sb
          .from('qsr_labor_summary')
          .select('loc,dt,metrics')
          .gte('dt', startDate)
          .lte('dt', endDate)
          // Full PK order (loc, dt) -- required for offset paging, see paginate.js.
          .order('dt').order('loc');
        if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10)).padStart(7, '0')));
        return q;
      }),
      fetchAllRows(() => {
        let q = sb
          .from('qsr_daily_activity_rollup')
          .select('loc,dt,actual_punched_hours,total_needed_hours')
          .gte('dt', startDate)
          .lte('dt', endDate)
          .order('dt').order('loc');
        if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10)).padStart(7, '0')));
        return q;
      }),
      // ctrl_rows = the Operations Report Controls sheet (ops_report email handler, daily). Fills the days
      // qsr_labor_summary / the DAR rollup no longer cover (both stopped 2026-11-17). ctrl_rows.loc is unpadded.
      fetchAllRows(() => {
        let q = sb
          .from('ctrl_rows')
          .select('loc,date,ot_hrs,ot_dollar,act_vs_need')
          .gte('date', startDate)
          .lte('date', endDate)
          .order('date').order('loc');
        if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10))));
        return q;
      }),
    ]);
    if (ot.error)     return `Database error: ${ot.error.message}`;
    if (rollup.error) return `Database error: ${rollup.error.message}`;
    // A ctrl_rows failure must not take the QSRSoft-pull legs down with it: treat it as "no fill".
    const filled = fillLaborSummaryFromCtrl(ot.data || [], rollup.data || [], ctrl.error ? [] : (ctrl.data || []));
    if (!filled.otRows.length && !filled.rollupRows.length) {
      return `No labor summary data found for ${startDate}${endDate !== startDate ? ` to ${endDate}` : ''}.`;
    }

    const stores = aggregateLaborSummary(filled.otRows, filled.rollupRows, STORE_NAMES);
    const districtOtDollar = stores.reduce((s, r) => s + r.ot_dollar_total, 0);

    const sc = applyScope(stores, allowed);
    // Dispatch 2026-12-14 sweep -- see ACT_VS_NEED_PAUSE_NOTE's own header comment
    // (labor-summary-agg.js): no fallback exists for this leg, so name the gap explicitly rather
    // than let it read as a quietly-zero or quietly-stale figure whenever the rollup table came
    // back completely empty for the requested window.
    const anyNeed = (rollup.data?.length || 0) + filled.ctrlNeedDays > 0;
    const notes = anyNeed ? [LABOR_SUMMARY_NOTE] : [LABOR_SUMMARY_NOTE, ACT_VS_NEED_PAUSE_NOTE];
    if (filled.ctrlOtDays || filled.ctrlNeedDays) notes.push(CTRL_FILL_NOTE);
    return JSON.stringify({
      date_range: startDate === endDate ? startDate : `${startDate} to ${endDate}`,
      district_total_ot_dollar: Math.round(districtOtDollar),
      district_store_count: stores.length,
      stores: sc.stores,
      ...(sc.restricted ? { access: 'restricted', hidden_stores: sc.hidden, scope_note: SCOPE_NOTE } : {}),
      note: notes.join(' '),
    });
  }

  if (name === 'query_staffing_presence') {
    const today = new Date().toISOString().slice(0, 10);
    const startDate = (input.start_date as string) || today;
    const endDate   = (input.end_date   as string) || startDate;
    const locs      = input.locs as string[] | undefined;
    const afterLocalHour = input.after_local_hour != null ? Number(input.after_local_hour) : null;

    // A shift starting late on endDate can run past midnight -- pull one extra day of end_date_time
    // so that shift's hours aren't silently truncated, same reasoning as any other window query
    // over a table keyed on instants rather than whole days.
    const endDateExclusive = new Date(endDate + 'T00:00:00Z');
    endDateExclusive.setUTCDate(endDateExclusive.getUTCDate() + 2);
    const pullUntil = endDateExclusive.toISOString().slice(0, 10);

    // PII: select ONLY what staffing-presence.js's aggregation needs. employee_name is NEVER
    // selected here, full stop -- see staffing-presence.js's own header comment for why.
    const { data, error } = await fetchAllRows(() => {
      let q = sb
        .from('qsr_punch_times')
        .select('loc,start_date_time,end_date_time,job_title_code,geid')
        .eq('punch_type', 'shift')
        .gte('start_date_time', startDate)
        .lt('start_date_time', pullUntil)
        // No single-column primary key to order on here; (loc, start_date_time, geid) is a
        // practical total order for this table -- see paginate.js for why offset paging needs one.
        .order('loc').order('start_date_time').order('geid');
      if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10)).padStart(7, '0')));
      return q;
    });
    if (error) return `Database error: ${error.message}`;
    if (!data?.length) return `No staffing punch data found for ${startDate}${endDate !== startDate ? ` to ${endDate}` : ''}.`;

    // Drop anything past the real end_date's business-day close (the extra pull day above exists
    // only so a late-starting shift isn't cut off mid-shift, not to include a whole extra day).
    const closeBound = new Date(endDateExclusive);
    const rows = data.filter((r: any) => !r.start_date_time || new Date(r.start_date_time) < closeBound);

    const stores = aggregateStaffingPresence(rows, STORE_NAMES, afterLocalHour);
    if (!stores.length) {
      return `No shifts found for ${startDate}${endDate !== startDate ? ` to ${endDate}` : ''}${afterLocalHour != null ? ` starting at or after ${afterLocalHour}:00 local` : ''}.`;
    }

    const sc = applyScope(stores, allowed);
    return JSON.stringify({
      date_range: startDate === endDate ? startDate : `${startDate} to ${endDate}`,
      ...(afterLocalHour != null ? { after_local_hour: afterLocalHour } : {}),
      district_store_count: stores.length,
      stores: sc.stores,
      ...(sc.restricted ? { access: 'restricted', hidden_stores: sc.hidden, scope_note: SCOPE_NOTE } : {}),
      note: STAFFING_PRESENCE_NOTE,
    });
  }

  if (name === 'query_forecast_snapshots') {
    const today = new Date().toISOString().slice(0, 10);
    const startDate = (input.start_date as string) || today;
    const endDate   = (input.end_date   as string) || startDate;
    const locs      = input.locs   as string[] | undefined;
    const source    = input.source as string   | undefined;

    const { data, error } = await fetchAllRows(() => {
      let q = sb
        .from('forecast_snapshots')
        .select('loc,dt,source,forecast_sales,actual_sales,mape')
        .gte('dt', startDate)
        .lte('dt', endDate)
        // PK order (id) -- (loc, dt, source) is not declared unique here, so page on the key
        // that is. Required for offset paging, see paginate.js.
        .order('id');
      if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10)).padStart(7, '0')));
      if (source)        q = q.eq('source', source);
      return q;
    });
    if (error) {
      // Table may not exist yet
      if (error.message?.includes('does not exist') || error.code === '42P01') {
        return 'forecast_snapshots table not yet created. Ask Fletcher to run the schema SQL in Supabase SQL Editor.';
      }
      return `Database error: ${error.message}`;
    }
    if (!data?.length) return `No forecast snapshot data found for ${startDate}${endDate !== startDate ? ` to ${endDate}` : ''}. Run the Forecast Accuracy backtest in Analytics to generate snapshots.`;

    const stores = aggregateForecastSnapshots(data, STORE_NAMES);
    const { distAvgMape, distAvgSigned, storesUnderOver } = districtForecastStats(stores);

    const sc = applyScope(stores, allowed);
    return JSON.stringify({
      date_range: startDate === endDate ? startDate : `${startDate} to ${endDate}`,
      district_avg_mape: distAvgMape,
      district_avg_signed_pct_error: distAvgSigned,
      district_stores_under_over: storesUnderOver,
      district_store_count: stores.length,
      stores: sc.stores,
      ...(sc.restricted ? { access: 'restricted', hidden_stores: sc.hidden, scope_note: SCOPE_NOTE } : {}),
      note: FORECAST_SNAPSHOTS_NOTE,
    });
  }

  if (name === 'query_promo_roi') {
    const today = new Date().toISOString().slice(0, 10);
    const endDate = (input.end_date as string) || today;
    const startDate = (input.start_date as string) || new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
    const marginRate = typeof input.margin_rate === 'number' ? input.margin_rate : 0.35;

    const [g, oc, c, tagCoverage] = await Promise.all([
      // .order() on the full PK (loc, date) -- required for offset paging, see paginate.js.
      fetchAllRows(() => sb.from('daily_glimpse_daily').select('loc,date,all_net_sales,gc,promo_amt,promo_pct').gte('date', startDate).lte('date', endDate).order('date').order('loc')),
      // Discount -- opsCash (auto-pulled qsr_cash_sheet, discount_amt inside its `metrics` jsonb
      // column) preferred, ctrl_rows (manual upload) fallback. dispatch-111.md: without this,
      // SAGE's discount lever was ctrl_rows-only -- the same gap src/engine/promo-roi.js's
      // buildDailyRecords had, and for the same reason (manual uploads are last-resort fill only
      // per CLAUDE.md's auto-first rule, so a loc/date with no manual Controls upload scored empty
      // even with real auto-pulled discount data). Field names line up 1:1 with src/lib/supabase.js's
      // loadOpsCashSheet (discAmt <- metrics.discount_amt) -- verified against that mapping, not assumed.
      fetchAllRows(() => sb.from('qsr_cash_sheet').select('loc,dt,metrics').gte('dt', startDate).lte('dt', endDate).order('dt').order('loc')),
      fetchAllRows(() => sb.from('ctrl_rows').select('loc,date,disc_pct,disc_amt').gte('date', startDate).lte('date', endDate).order('date').order('loc')),
      // dispatch-113.md -- the exogenous split variable: real org_events 'promo' tags overlapping
      // the requested window. Queried directly (service-role access), unlike the client engine
      // which has to reconstruct this from the already-hydrated mf_events day-map.
      loadPromoTagCoverage(sb, startDate, endDate),
    ]);
    if (g.error) return `Database error: ${g.error.message}`;
    if (!g.data?.length) return `No Daily Glimpse promo data found for ${startDate} to ${endDate}. Promo/discount ROI needs several weeks of daily data.`;

    const dow = (d: string) => new Date(d + 'T00:00:00').getDay();
    const promoRecs: Array<PRec & { dk: string }> = [];
    const salesByKey: Record<string, { sales: number; gc: number | null; dow: number }> = {};
    for (const r of g.data) {
      const k = normLoc(r.loc) + '|' + r.date;
      salesByKey[k] = { sales: r.all_net_sales || 0, gc: r.gc ?? null, dow: dow(r.date) };
      // dispatch-113.md -- split by whether an EXOGENOUS org_events promo tag covers this date
      // (tagCoverage, queried above), not by same-day promo_amt/promo_pct intensity. This
      // hand-port must match src/engine/promo-roi.js's methodology exactly, or SAGE and the
      // panel disagree on the same data again.
      promoRecs.push({ loc: normLoc(r.loc), dow: dow(r.date), dk: r.date, sales: r.all_net_sales || 0, gc: r.gc ?? null, spend: r.promo_amt || 0 });
    }
    // opsCash first-writer-wins per (loc, dt), then ctrl_rows fills any date opsCash didn't cover
    // -- mirrors buildDailyRecords' opsCashRows-then-ctrlRows loop order exactly.
    const discAmtByKey: Record<string, number> = {};
    for (const r of oc.data || []) {
      const amt = (r.metrics as Record<string, unknown> | null)?.discount_amt;
      if (typeof amt !== 'number') continue;
      const k = normLoc(r.loc) + '|' + r.dt;
      if (discAmtByKey[k] == null) discAmtByKey[k] = amt;
    }
    for (const r of c.data || []) {
      const k = normLoc(r.loc) + '|' + r.date;
      if (discAmtByKey[k] == null && r.disc_amt != null) discAmtByKey[k] = r.disc_amt;
    }
    const discRecs: Array<PRec & { dk: string }> = [];
    for (const [k, amt] of Object.entries(discAmtByKey)) {
      const s = salesByKey[k];
      if (!s) continue; // discount rows need same-day sales from glimpse
      const loc = k.slice(0, k.indexOf('|'));
      const dk = k.slice(k.indexOf('|') + 1);
      discRecs.push({ loc, dow: s.dow, dk, sales: s.sales, gc: s.gc, spend: amt || 0 });
    }

    const promo = matchedLift(promoRecs, tagCoverage, marginRate);
    // No exogenous discount-timing signal exists (see DISCOUNT_ROI_NO_SIGNAL_NOTE) -- always the
    // empty coverage map, never tagCoverage, so this lever's "no candidates" result is honest
    // rather than accidentally inheriting promo's calendar.
    const discount = matchedLift(discRecs, NO_EXOGENOUS_SIGNAL, marginRate);
    const scP = applyScope(promo.byStore as Array<{ loc: string }>, allowed);
    const scD = applyScope(discount.byStore as Array<{ loc: string }>, allowed);
    return JSON.stringify({
      date_range: `${startDate} to ${endDate}`,
      margin_rate: marginRate,
      promo: { district: promo.district, stores: scP.stores, n_candidates: promo.nCandidates,
        ...('reason' in promo ? { reason: promo.reason } : {}),
        // coverage is keyed by EVERY store's loc -- a restricted caller only gets their own stores' windows.
        ...(promo.coverage ? { coverage: scopeCoverage(promo.coverage, allowed) } : {}) },
      discount: { district: discount.district, stores: scD.stores, reason: 'no_signal_exists' },
      ...(scP.restricted ? { access: 'restricted', scope_note: SCOPE_NOTE } : {}),
      // dispatch-113.md -- the split is now an exogenous calendar fact, not same-day promo spend
      // (memory/finding-promo-roi-denominator-bias-2026-08-23.md measured the old dollar split
      // fabricating +16.5% mean lift / 27 of 27 "pays" at a true effect of zero; re-validated the
      // new split against the same realistic construction -- see promo-roi-note.js).
      promo_note: PROMO_ROI_METHOD_NOTE,
      discount_note: DISCOUNT_ROI_NO_SIGNAL_NOTE,
    });
  }

  if (name === 'query_eom_recount_impact') {
    const period = String(input.period || '').trim();
    if (!/^\d{4}-\d{1,2}$/.test(period)) return 'Provide a period as "YYYY-MM" (e.g. "2026-07"). This tool analyzes one EOM close at a time, not a date range.';
    const locs = input.locs as string[] | undefined;

    const { data, error } = await fetchAllRows(() => {
      let q = sb
        .from('qsr_raw_item_detail')
        .select('loc,wrin,descr,item_class,history')
        .eq('period', period)
        // Full PK order (loc, period, wrin) -- required for offset paging, see paginate.js. period
        // is already pinned by the eq() filter above, so loc+wrin alone give a deterministic total
        // order over the filtered set.
        .order('loc').order('wrin');
      if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(l).padStart(7, '0')));
      return q;
      // Page size 200, not the 1000 default -- `history` is a heavy JSONB column (averaging
      // ~22.5 KB/row); see loadQsrRawItemDetail's identical page-size rationale in
      // src/lib/supabase.js (a 1000-row page hit a statement timeout under real load).
    }, 200);
    if (error) return `Database error: ${error.message}`;
    if (!data?.length) return `No EOM count-ledger data found for ${period}. Either that period hasn't closed yet, or qsr_raw_item_detail has no rows for it yet (the automated variance pull runs daily/hourly -- this would be unusual for a month that has fully closed).`;

    // Reshape into { unpaddedLoc -> rawItems[] }, the same convention eom-dashboard.js's rawByLoc
    // uses -- so ledgerScopeDiff sees the identical input shape it gets client-side.
    const rawByLoc: Record<string, Array<{ wrin: string; descr: string | null; cls: string | null; history: unknown[] }>> = {};
    for (const r of data as Array<{ loc: string; wrin: string; descr: string | null; item_class: string | null; history: unknown[] }>) {
      const k = normLoc(r.loc);
      (rawByLoc[k] ||= []).push({ wrin: r.wrin, descr: r.descr, cls: r.item_class, history: Array.isArray(r.history) ? r.history : [] });
    }
    const closeStart = closeWindowStartFor(period, 3);
    const perLoc: Record<string, { name: string; closeWindowStart: string | null }> = {};
    for (const k of Object.keys(rawByLoc)) perLoc[k] = { name: STORE_NAMES[k] || `Store ${k}`, closeWindowStart: closeStart };

    const diff = ledgerScopeDiff(rawByLoc, perLoc) as {
      stores: Array<{
        loc: string; name: string | null; nHelped: number; nHurt: number; nRecounted: number;
        helpedDol: number; hurtDol: number; anyActivity: boolean;
        items: Array<{ wrin: string; descr: string; baseVar: number; curVar: number; dMag: number; verdict: string; recounted: boolean; nRecounts: number }>;
        engagement: { verdict: string; label: string; readLabel: string; netDol: number; nRecounted: number; acted: boolean };
      }>;
      nStores: number; improved: number; worsened: number; noAction: number; totalHelped: number; totalHurt: number; active: number;
    };

    const storesOut = diff.stores.map(s => ({
      loc: s.loc, name: s.name || STORE_NAMES[s.loc] || `Store ${s.loc}`,
      engagement: { verdict: s.engagement.verdict, label: s.engagement.label, read_label: s.engagement.readLabel, acted: s.engagement.acted },
      n_recounted_items: s.nRecounted, n_helped_items: s.nHelped, n_hurt_items: s.nHurt,
      helped_dollars: Math.round(s.helpedDol), hurt_dollars: Math.round(s.hurtDol), net_dollars: Math.round(s.engagement.netDol),
      // Top 5 by |dMag| (ledgerScopeDiff/ledgerBaselineDiff already sorts items this way) among
      // items that were actually recounted -- the items a "which items drove this" question needs.
      top_recounted_items: s.items.filter(i => i.recounted).slice(0, 5).map(i => ({
        wrin: i.wrin, descr: i.descr, base_variance: Math.round(i.baseVar), final_variance: Math.round(i.curVar),
        moved_toward_zero_dollars: Math.round(-i.dMag), verdict: i.verdict, n_recounts: i.nRecounts,
      })),
    }));
    const mixed = diff.stores.filter(s => s.engagement.verdict === 'mixed').length;

    const sc = applyScope(storesOut, allowed);

    // Cross-store recount consistency (2026-08-31, memory/scoping-sage-mcnuggets-learning-2026-08-31.md)
    // -- the SAME item recounted at multiple SCOPED stores this period, with some recounts helping and
    // others hurting: the signature of a crew-technique/UOM gap at specific stores, not independent
    // noise (real example: Chicken McNuggets, July -- 4 stores recounted it and it got worse, 2 stores
    // recounted the identical item and it helped). Computed ONLY over sc.stores (post-scope) and from
    // the FULL per-store recounted-item list (not the top_recounted_items truncation above), so a
    // restricted caller never sees another store's figures leak through this field -- for a single-
    // store caller (minStores=2 can never be met by one store) this always returns empty, which is the
    // correct, non-leaking behavior.
    const scopedLocs = new Set(sc.stores.map(s => s.loc));
    const recountedFlat = diff.stores
      .filter(s => scopedLocs.has(s.loc))
      .flatMap(s => s.items.filter(i => i.recounted).map(i => ({
        wrin: i.wrin, descr: i.descr, cls: null, loc: s.loc, storeName: s.name || STORE_NAMES[s.loc] || `Store ${s.loc}`,
        baseVar: i.baseVar, curVar: i.curVar, dMag: i.dMag, verdict: i.verdict,
      })));
    const crossStore = crossStoreRecountConsistency(recountedFlat);

    return JSON.stringify({
      period, close_window_start: closeStart,
      district: {
        store_count: diff.nStores, improved: diff.improved, worsened: diff.worsened, mixed, no_action: diff.noAction,
        total_dollars_moved_toward_zero: Math.round(diff.totalHelped), total_dollars_moved_away_from_zero: Math.round(diff.totalHurt),
        net_dollars: Math.round(diff.totalHelped - diff.totalHurt), active_stores: diff.active,
      },
      stores: sc.stores,
      cross_store_inconsistencies: crossStore.map(x => ({
        wrin: x.wrin, descr: x.descr, n_stores: x.nStores, n_helped: x.nHelped, n_hurt: x.nHurt,
        helped_dollars: Math.round(x.helpedDol), hurt_dollars: Math.round(x.hurtDol), net_dollars: Math.round(x.netDol),
        note: crossStoreConsistencyText(x),
        stores: x.stores.map(s => ({ loc: s.loc, name: s.storeName, verdict: s.verdict, base_variance: Math.round(s.baseVar), final_variance: Math.round(s.curVar) })),
      })),
      ...(sc.restricted ? { access: 'restricted', hidden_stores: sc.hidden, scope_note: SCOPE_NOTE } : {}),
      note: EOM_RECOUNT_NOTE,
    });
  }

  if (name === 'query_smg') {
    const period = String(input.period || '').trim();
    const m = period.match(/^(\d{4})-(\d{1,2})$/);
    if (!m) return 'Provide a period as "YYYY-MM" (e.g. "2026-07"). SMG FullScale scores are monthly, not daily.';
    const year = +m[1], month = +m[2];
    const locs = input.locs as string[] | undefined;

    const { data, error } = await fetchAllRows(() => {
      let q = sb
        .from('smg_fullscale')
        .select('loc,osat_top2,osat_5,osat_b2b,accuracy_b2b,dt_problem,overall_problem,n')
        .eq('year', year).eq('month', month)
        // Full PK order (loc, year, month) -- year/month are already pinned by eq() above, so loc
        // alone gives a deterministic total order over the filtered set.
        .order('loc');
      if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10)).padStart(7, '0')));
      return q;
    });
    if (error) return `Database error: ${error.message}`;
    if (!data?.length) return `No SMG VOICE data found for ${period}. SMG VOICE has no automated pull yet -- the FullScale Excel export is uploaded manually each month, so a missing period most likely just hasn't been uploaded. Say that plainly, don't imply zero guests were surveyed.`;

    const { stores, district } = aggregateSmgFullscale(data as Array<{ loc: string; osat_top2: number | null; osat_5: number | null; osat_b2b: number | null; accuracy_b2b: number | null; dt_problem: number | null; overall_problem: number | null; n: number | null }>, STORE_NAMES);

    const sc = applyScope(stores, allowed);
    return JSON.stringify({
      period,
      standards: { osat_top2_min: SMG_STANDARDS.osatTop2Min, osat_b2b_min: SMG_STANDARDS.osatB2BMin, accuracy_b2b_min: SMG_STANDARDS.accuracyB2BMin, dt_problem_max: SMG_STANDARDS.dtProblemMax, overall_problem_max: SMG_STANDARDS.overallProblemMax },
      district,
      stores: sc.stores,
      ...(sc.restricted ? { access: 'restricted', hidden_stores: sc.hidden, scope_note: SCOPE_NOTE } : {}),
      note: SMG_NOTE,
    });
  }

  if (name === 'query_data_health') {
    const now = new Date();
    const entries = streamRegistryEntries();
    // One tiny indexed query per stream (order+limit 1, same shape scheduled-pull-watchdog.mjs's
    // fetchLatestDate() already uses in production) -- run in parallel since there are ~21 and
    // this tool has no other work to overlap them with.
    const classified = await Promise.all(entries.map(async (entry) => {
      let q = sb.from(entry.table).select(entry.dateCol).order(entry.dateCol, { ascending: false }).limit(1);
      if (entry.clampToToday) q = q.lte(entry.dateCol, now.toISOString().slice(0, 10));
      const { data, error } = await q;
      const latest = (!error && data && data[0]) ? (data[0] as Record<string, unknown>)[entry.dateCol] : null;
      return classifyStream(entry, latest as string | null, now);
    }));
    return JSON.stringify(summarizeDataHealth(classified, now));
  }

  if (name === 'query_forms') {
    const today = new Date().toISOString().slice(0, 10);
    const startDate = (input.start_date as string) || today;
    const endDate   = (input.end_date   as string) || startDate;
    const locs      = input.locs as string[] | undefined;
    // occurrence_key is timestamptz; a date-only .lte() bound would parse as that day's midnight
    // UTC and drop the rest of endDate's rows. Exclusive upper bound at the day AFTER endDate,
    // same "date-only string in, half-open range out" shape query_daily_activity's dt column
    // avoids needing (dt is a plain date column there, not a timestamp).
    const endExclusive = new Date(`${endDate}T00:00:00Z`);
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);

    const { data, error } = await fetchAllRows(() => {
      let q = sb
        .from('qsr_forms_completion')
        .select('loc,form_id,form_title,occurrence_key,status_state')
        .gte('occurrence_key', `${startDate}T00:00:00Z`)
        .lt('occurrence_key', endExclusive.toISOString())
        // Full PK order (tenant_id is constant here, so loc/form_id/occurrence_key alone gives a
        // deterministic total order over the filtered set) -- required for offset paging, see
        // paginate.js.
        .order('loc').order('form_id').order('occurrence_key');
      if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10)).padStart(7, '0')));
      return q;
    });
    if (error) return `Database error: ${error.message}`;
    if (!data?.length) return `No Forms completion data found for ${startDate}${endDate !== startDate ? ` to ${endDate}` : ''}.`;

    const { stores, forms } = aggregateFormsCompletion(data as Array<{ loc: string; form_id: string; form_title: string; occurrence_key: string; status_state: string }>, STORE_NAMES);

    const sc = applyScope(stores, allowed);
    return JSON.stringify({
      start_date: startDate, end_date: endDate,
      stores: sc.stores, forms,
      ...(sc.restricted ? { access: 'restricted', hidden_stores: sc.hidden, scope_note: SCOPE_NOTE } : {}),
      note: FORMS_NOTE,
    });
  }

  if (name === 'log_event') {
    const label = String(input.label || '').trim().slice(0, 200);
    // checkLogEventScope (scope.js) validates the loc is a REAL store number inside the caller's scope
    // and returns the CANONICAL unpadded loc -- the row is written with that, never the raw model string
    // (the old check normalised with parseInt, so "3708x" passed the scope test and was written as-is,
    // and the '__none__' no-access sentinel matched itself).
    const scopeCheck = checkLogEventScope(input.loc, allowed);
    if (!scopeCheck.ok) return scopeCheck.message;
    const loc = scopeCheck.loc;
    if (!label) return 'A short label describing the event is required.';
    const eventType = (String(input.event_type || 'other').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 40)) || 'other';
    const note = input.note ? String(input.note).trim().slice(0, 2000) : null;
    const dateStart = /^\d{4}-\d{2}-\d{2}$/.test(String(input.date || '')) ? String(input.date) : businessDateChicago();
    const nowIso = new Date().toISOString();
    // Same write shape saveOrgEvents() (src/lib/supabase.js) sends -- one upsert, one table, no
    // second schema. method:'sage' and entered_by:'SAGE' distinguish this write path in the
    // existing entered_by/method columns without adding anything new.
    const row = {
      loc, date_start: dateStart, date_end: dateStart, span: false,
      category: null, event_type: eventType, label,
      scope: 'store', scope_state: null, scope_locs: null,
      note, entered_by: 'SAGE', entered_at: nowIso, method: 'sage', updated_at: nowIso,
      visibility: 'log',
    };
    const { error } = await sb.from('org_events').upsert([row], { onConflict: 'loc,date_start,label' });
    if (error) return `Could not log this event: ${error.message}`;

    // Report back the REAL measured impact, never an invented number -- same Event Impact
    // Registry (event_impact table) the in-app Events panel's impactGlyph() reads, keyed the
    // same way (loc, event_type).
    const { data: impactRows } = await sb.from('event_impact')
      .select('home_impact,measured_home,n_home,source').eq('loc', loc).eq('event_type', eventType);
    const row0 = (impactRows || [])[0] as { home_impact: number | null; n_home: number | null; source: string | null } | undefined;
    const storeName = STORE_NAMES[loc] || `Store ${loc}`;
    const impactLine = (row0 && row0.home_impact != null)
      ? `Measured history for "${eventType}" at ${storeName}: ${row0.home_impact >= 0 ? '+' : ''}${(row0.home_impact * 100).toFixed(1)}% sales (n=${row0.n_home || 0}${row0.source === 'measured' ? ', measured' : ', estimated'}).`
      : `No measured history yet for "${eventType}" at ${storeName} -- this may be the first time it's been logged there. It'll start contributing to the Event Impact Registry and Scanner correlations going forward.`;
    return `Logged "${label}" (${eventType}) at ${storeName} on ${dateStart}. ${impactLine}`;
  }

  if (name === 'check_delivery_tax_rates') {
    const today = new Date().toISOString().slice(0, 10);
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.end_date || '')) ? String(input.end_date) : today;
    const defaultStart = new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10);
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.start_date || '')) ? String(input.start_date) : defaultStart;
    const locs = input.locs as string[] | undefined;
    const saveFinding = input.save_finding === true;

    const { data: orderRowsRaw, error: orderErr } = await fetchAllRows(() => {
      let q = sb
        .from('uber_eats_order_detail')
        .select('loc,order_id,order_date,order_status,sales_excl_tax,tax_on_sales')
        .gte('order_date', startDate).lte('order_date', endDate)
        // Full upsert-conflict-target order (loc,order_id,item_name,requested_quantity,unit_price
        // -- see saveUberEatsOrderDetail's onConflict in src/lib/supabase.js), required for
        // deterministic offset paging: order_date/loc/order_id alone can tie across a single
        // order's multiple item-line rows.
        .order('order_date').order('loc').order('order_id').order('item_name').order('requested_quantity').order('unit_price');
      if (locs?.length && !allowed) q = q.in('loc', locs.map(l => String(parseInt(l, 10)).padStart(7, '0')));
      return q;
    }, 500);
    if (orderErr) return `Database error: ${orderErr.message}`;
    if (!orderRowsRaw?.length) return `No Uber Eats Order Detail rows found for ${startDate} to ${endDate}. That export may not have been uploaded yet for this window.`;

    const { data: rateRows, error: rateErr } = await sb
      .from('store_tax_rates')
      .select('loc,state_tax_rate,county_local_rate,municipal_rate,combined_sales_tax_rate');
    if (rateErr) return `Database error reading store tax rates: ${rateErr.message}`;

    const taxRatesByLoc: Record<string, { combinedSalesTaxRate: number; stateTaxRate: number | null; countyLocalRate: number | null; municipalRate: number | null }> = {};
    for (const r of (rateRows || []) as Array<{ loc: string; state_tax_rate: number | null; county_local_rate: number | null; municipal_rate: number | null; combined_sales_tax_rate: number | null }>) {
      if (r.combined_sales_tax_rate == null) continue;
      taxRatesByLoc[String(r.loc)] = {
        combinedSalesTaxRate: r.combined_sales_tax_rate, stateTaxRate: r.state_tax_rate,
        countyLocalRate: r.county_local_rate, municipalRate: r.municipal_rate,
      };
    }

    const orderRows = (orderRowsRaw as Array<{ loc: string; order_id: string; order_status: string | null; sales_excl_tax: number | null; tax_on_sales: number | null }>)
      .map(r => ({ loc: r.loc, orderId: r.order_id, orderStatus: r.order_status, salesExclTax: r.sales_excl_tax, taxOnSales: r.tax_on_sales }));

    const summary = checkOrdersTax(orderRows, taxRatesByLoc);
    if (!summary.checkedCount) return `No checkable orders in ${startDate} to ${endDate} (${summary.noRateCount} had no store tax rate on file, ${summary.notCompletedCount} weren't Completed).`;

    const byLoc: Record<string, { checked: number; mismatched: number; missingMunicipal: number; unexplained: number; netDollars: number }> = {};
    for (const r of summary.results) {
      const k = (byLoc[r.loc] ||= { checked: 0, mismatched: 0, missingMunicipal: 0, unexplained: 0, netDollars: 0 });
      k.checked++;
      if (r.rateMatches === false) {
        k.mismatched++;
        if (r.diagnosis?.type === 'missing_municipal') k.missingMunicipal++;
        else if (r.diagnosis?.type === 'unexplained') k.unexplained++;
        k.netDollars += r.diagnosis?.amount || 0;
      }
    }
    const storesOut = Object.entries(byLoc).map(([loc, v]) => ({
      loc, name: STORE_NAMES[loc] || `Store ${loc}`,
      checked: v.checked, mismatched: v.mismatched,
      missing_municipal: v.missingMunicipal, unexplained: v.unexplained,
      net_dollars: Math.round(v.netDollars * 100) / 100,
    }));
    const sc = applyScope(storesOut, allowed);

    const result: Record<string, unknown> = {
      date_range: `${startDate} to ${endDate}`,
      checked_count: summary.checkedCount, no_rate_count: summary.noRateCount, not_completed_count: summary.notCompletedCount,
      district: {
        rate_mismatch_count: summary.rateMismatchCount,
        missing_municipal_count: summary.missingMunicipalCount,
        unexplained_count: summary.unexplainedMismatchCount,
      },
      stores: sc.stores,
      interpretation_note: `"missing_municipal" is a measured PATTERN (effective rate lands exactly on State+County), not a confirmed error -- it may be correct destination-based sourcing for a delivery outside city limits. Neither Meridian nor Uber Eats Manager exposes a per-order delivery address, so this cannot be settled at the order level. "unexplained" means the cause isn't known -- never guess one.`,
    };

    if (saveFinding && summary.rateMismatchCount > 0) {
      // planFindingSave (scope.js): the finding's loc is forced INSIDE the caller's scope (a model-
      // supplied locs[0] outside it used to be written verbatim), and a district-wide (loc NULL)
      // finding -- which RLS shows to every role -- carries district aggregates only, never a
      // per-store breakdown.
      const plan = planFindingSave(locs, allowed, sc.stores.map((s: Record<string, unknown>) => String(s.loc)));
      const scopedLoc = plan.loc;
      const title = `Delivery tax check, ${startDate} to ${endDate}${scopedLoc ? ` — ${STORE_NAMES[scopedLoc] || scopedLoc}` : ''}`;
      const perStoreLine = plan.includePerStore
        ? `\n\nPer-store: ${sc.stores.map((s: Record<string, unknown>) => `${s.name} (${s.mismatched}/${s.checked} mismatched, net $${s.net_dollars})`).join('; ')}.`
        : '';
      const bodyMd = `**${summary.checkedCount} orders checked, ${summary.rateMismatchCount} rate mismatches** ` +
        `(${summary.missingMunicipalCount} missing-municipal pattern, ${summary.unexplainedMismatchCount} unexplained).\n\n${result.interpretation_note}${perStoreLine}`;
      const { data: ins, error: insErr } = await sb.from('sage_findings').insert([{
        loc: scopedLoc, title, body_md: bodyMd, confidence: 'corroborated',
        evidence: [{ tool: 'check_delivery_tax_rates', date_range: `${startDate} to ${endDate}`, checked_count: summary.checkedCount }],
        linked_panel: 'delivery-reconciliation', created_by: userId,
      }]).select('id').single();
      result.finding_saved = !insErr;
      if (insErr) result.finding_save_error = insErr.message;
      else result.finding_id = ins?.id;
    }

    return JSON.stringify(result);
  }

  if (name === 'search_qsr_kb') {
    const raw = String((input.query as string) || '').trim();
    if (!raw) return 'Provide a search query (a QSRSoft concept, report, metric, or how-to).';
    const limit = Math.min(8, Math.max(1, Number(input.limit) || 5));
    // Terms for OR-match + relevance scoring. Sanitize for PostgREST or() syntax.
    const terms = raw.replace(/[,%()]/g, ' ').split(/\s+/).filter(w => w.length >= 3).slice(0, 8);
    const phrase = raw.replace(/[,%()]/g, ' ').trim();
    const ors = [`title.ilike.%${phrase}%`, `body_text.ilike.%${phrase}%`, ...terms.flatMap(t => [`title.ilike.%${t}%`, `body_text.ilike.%${t}%`])];
    const { data, error } = await sb.from('qsrsoft_kb')
      .select('id,title,body_text,category,section,html_url')
      .or(ors.join(',')).limit(60);
    if (error) return `KB search error: ${error.message}`;
    if (!data?.length) return `No QSRSoft KB articles matched "${raw}". The KB has vendor docs on reports, eBOS, DAR, food cost, inventory, and forms — try different terms.`;

    const scoreTerms = terms.length ? terms : [phrase.toLowerCase()];
    const scored = data.map((r: Record<string, unknown>) => {
      const title = String(r.title || '').toLowerCase();
      const body = String(r.body_text || '').toLowerCase();
      let score = 0;
      if (title.includes(phrase.toLowerCase())) score += 10;
      if (body.includes(phrase.toLowerCase())) score += 4;
      for (const t of scoreTerms) { const tl = t.toLowerCase(); if (title.includes(tl)) score += 3; if (body.includes(tl)) score += 1; }
      return { r, score };
    }).sort((a, b) => b.score - a.score).slice(0, limit);

    const results = scored.map(({ r }) => {
      const body = String((r as Record<string, unknown>).body_text || '');
      // Excerpt around the first matching term (or the head of the article).
      let idx = -1;
      for (const t of scoreTerms) { const i = body.toLowerCase().indexOf(t.toLowerCase()); if (i >= 0 && (idx < 0 || i < idx)) idx = i; }
      const start = idx > 120 ? idx - 120 : 0;
      const excerpt = body.slice(start, start + 700).replace(/\s+/g, ' ').trim();
      return {
        title: (r as Record<string, unknown>).title,
        category: (r as Record<string, unknown>).category,
        section: (r as Record<string, unknown>).section,
        url: (r as Record<string, unknown>).html_url,
        excerpt: (start > 0 ? '…' : '') + excerpt + (body.length > start + 700 ? '…' : ''),
      };
    });
    return JSON.stringify({
      query: raw,
      count: results.length,
      articles: results,
      note: 'Official QSRSoft Help Center content. Cite the article title when you rely on it. This is vendor documentation, not the owner\'s live store data.',
    });
  }

  if (name === 'search_project_memory') {
    const raw = String((input.query as string) || '').trim();
    if (!raw) return 'Provide a search query -- a topic, metric, store, or past finding to look up in project memory.';
    const limit = Math.min(8, Math.max(1, Number(input.limit) || 5));
    const { phrase, terms } = searchTerms(raw);
    const ors = [`title.ilike.%${phrase}%`, `chunk_text.ilike.%${phrase}%`, ...terms.flatMap(t => [`title.ilike.%${t}%`, `chunk_text.ilike.%${t}%`])];

    let q = sb.from('sage_memory_kb').select('filename,title,sensitivity,chunk_text,scope');
    // Hard SQL-level filter, same pattern accessible_locs already uses -- a non-qualifying
    // caller's restricted rows are never fetched at all, not filtered out after the fact.
    // memoryQueryPolicy (scope.js) decides from the VERIFIED scope: restricted-sensitivity rows only
    // for an UNRESTRICTED admin/owner, and a store-restricted (or tenant-less) caller sees only the
    // generic scope='product' rows -- the operator's own 'tenant' findings name specific stores/people.
    const memPolicy = memoryQueryPolicy({ role, restricted: allowed !== null, tenantId, qualifiesForRestricted });
    if (memPolicy.excludeRestricted) q = q.neq('sensitivity', 'restricted');
    // Tenant scoping (2026-11-03, hardened; widened 2026-11-04 for the product/tenant scope
    // split -- memory/plan-knowledge-backbone-2026-11-03.md §3). This query runs on the
    // service-role client, which bypasses sage_memory_kb's tenant_id RLS policies entirely
    // (schema-sage-memory-kb.sql's own comment already flagged this as "defense in depth for
    // any future non-service-role reader", but this IS the reader, and it had no filter of its
    // own). A caller sees a row when it's EITHER their own tenant's (any scope) OR explicitly
    // marked scope='product' (generic knowledge, shared across every tenant by design) --
    // scope='product' rows still carry the real owning tenant's tenant_id (whoever authored
    // them, not a sentinel), so this needs the OR, not a rewritten tenant_id.
    //
    // Built as ONE .or() call with the search-terms OR-group nested inside an and(...), rather
    // than two separate .or() calls -- postgrest-js's .or() appends a raw, unvalidated string
    // (confirmed from its source) and PostgREST's documented combination rule for two identical
    // repeated query keys is not confirmed anywhere reachable from here, with no Deno harness in
    // this repo to test it empirically either. PostgREST's and()/or() nesting grammar inside a
    // single parameter value IS standard and documented, so that's the form used here -- no
    // repeated-key behavior relied on, nothing left unverified.
    const searchGroup = `or(${ors.join(',')})`;
    q = memPolicy.productOnly
      ? q.eq('scope', 'product').or(ors.join(','))
      : q.or(`and(${searchGroup},or(tenant_id.eq.${tenantId},scope.eq.product))`);

    const { data, error } = await q.limit(80);
    if (error) {
      if (error.message?.includes('does not exist') || error.code === '42P01') {
        return 'sage_memory_kb table not yet created, or the memory ingest has not been run yet.';
      }
      return `Database error: ${error.message}`;
    }
    if (!data?.length) return `No project memory matched "${raw}".`;

    // buildMemorySearchResult re-applies rowVisible by ROLE; a store-restricted admin/owner is passed
    // as 'unknown' so the defence-in-depth layer agrees with the SQL filter above.
    return JSON.stringify(buildMemorySearchResult(data, memPolicy.excludeRestricted ? 'unknown' : role, raw, limit));
  }

  return `Unknown tool: ${name}`;
}

// Stream one Anthropic call. Forwards text_delta events to the SSE stream.
// Returns the full assistant content + stop_reason (for tool detection).
async function streamAnthropicCall(
  messages: unknown[],
  systemPrompt: string,
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  tools: unknown[] | null = TOOLS,
): Promise<{ stopReason: string; assistantContent: unknown[]; toolUses: Array<{ id: string; name: string; input: unknown }> }> {
  const body: Record<string, unknown> = {
    model: 'claude-opus-5',
    max_tokens: 8000,
    thinking: { type: 'adaptive' },
    system: systemPrompt,
    messages,
    stream: true,
  };
  if (tools && tools.length) body.tools = tools;

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Anthropic ${res.status}: ${errText}`);
  }

  const reader  = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';

  const streamState = { stopReason: 'end_turn' };
  const contentByIdx = new Map<number, Record<string, unknown>>();
  const toolUses: Array<{ id: string; name: string }> = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const raw = line.slice(6).trim();
      if (!raw || raw === '[DONE]') continue;

      try {
        const ev = JSON.parse(raw);
        // applyStreamEvent is the extracted, Deno/Node-agnostic reducer (stream-events.js) --
        // same code path src/__tests__/sage-stream-events.test.js exercises directly.
        const result = applyStreamEvent(ev, contentByIdx, toolUses, streamState);
        if (result?.textDelta) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: result.textDelta })}\n\n`));
        }
      } catch { /* malformed SSE event — skip */ }
    }
  }
  const stopReason = streamState.stopReason;

  const assistantContent = Array.from(contentByIdx.entries())
    .sort(([a], [b]) => a - b)
    .map(([, block]) => block);

  const parsedToolUses = toolUses.map(tu => ({
    id: tu.id,
    name: tu.name,
    input: assistantContent.find(b => b.type === 'tool_use' && (b as Record<string, unknown>).id === tu.id)?.input || {},
  }));

  return { stopReason, assistantContent, toolUses: parsedToolUses };
}

// Profile columns the scope derivation reads. disabled_at / merged_into come from the 2026-12-12
// profile-merge migration; if a deployment has not run it yet the select fails with 42703 and we
// retry with the base columns rather than locking every user out.
async function loadProfile(sbAdmin: ReturnType<typeof createClient>, id: string) {
  const full = await sbAdmin.from('profiles')
    .select('role,accessible_locs,name,tenant_id,disabled_at,merged_into').eq('id', id).maybeSingle();
  if (full.error && (full.error as { code?: string }).code === '42703') {
    console.warn('[sage-chat] profiles.disabled_at/merged_into missing -- falling back to base columns');
    const base = await sbAdmin.from('profiles').select('role,accessible_locs,name,tenant_id').eq('id', id).maybeSingle();
    return base.error ? null : base.data;
  }
  return full.error ? null : full.data;
}

// Plain-text errors, matching what sage-client.js / scripts/sage-run.mjs already read via response.text().
const deny = (status: number, error: string) => new Response(error, { status, headers: CORS });

// qsr_field_definitions ({page_key, field_label, description}) -> {page: {label: desc}}, merged over the
// static dictionary by system-prompt.js. A read failure just means the static dictionary alone.
async function loadLiveFieldDefs() {
  try {
    const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
    const { data, error } = await sb.from('qsr_field_definitions').select('page_key,field_label,description');
    if (error || !data) return null;
    const map: Record<string, Record<string, string>> = {};
    for (const r of data as Array<{ page_key: string; field_label: string; description: string }>) {
      (map[r.page_key] ||= {})[r.field_label] = r.description;
    }
    return map;
  } catch { return null; }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST')   return new Response('Method not allowed', { status: 405, headers: CORS });

  if (!ANTHROPIC_API_KEY) {
    console.error('[sage-chat] ANTHROPIC_API_KEY not set');
    return deny(503, 'SAGE not configured — ANTHROPIC_API_KEY missing');
  }

  setStoreNames(STORE_NAMES);
  const sbAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  // resolveRequest (request-pipeline.js) is the ONLY thing that turns a request into the conversation, the
  // mode, the VERIFIED scope, the system prompt and the tool list: identity from the credential (user JWT ->
  // profile, or the scheduled-run token -> the saved prompt's owner), conversation text and three UI hints
  // from the whitelisted body, everything else server-side. No system/instruction/role/loc/scope field in
  // the body is ever read. The body is parsed only AFTER the credential checks out.
  const resolved = await resolveRequest(
    { headers: req.headers, url: req.url, readBody: async () => { try { return await req.json(); } catch { return undefined; } } },
    {
      runnerToken: Deno.env.get('SAGE_RUNNER_TOKEN'),
      tools: TOOLS,
      getUser: async (token: string) => {
        const { data: { user }, error } = await sbAdmin.auth.getUser(token);
        if (error || !user) { console.warn('[sage-chat] Auth failed:', error?.message); return null; }
        return user;
      },
      loadProfile: (id: string) => loadProfile(sbAdmin, id),
      loadPrompt: async (id: string) => {
        const { data } = await sbAdmin.from('sage_prompts').select('id,prompt_text,created_by_id,schedule_enabled').eq('id', id).maybeSingle();
        return data;
      },
      liveFieldDefs: loadLiveFieldDefs,
    },
  );
  if (!resolved.ok) {
    if (resolved.status === 401 || resolved.status === 403) console.warn('[sage-chat] request refused:', resolved.status, resolved.error);
    return deny(resolved.status, resolved.error);
  }
  const { messages, mode, scope, systemPrompt, tools, toolMode } = resolved;

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      try {
        let conversationMessages: unknown[] = [...messages];
        // Raised from 3 (owner-approved, 2026-10-27): a genuinely complex question -- multiple
        // states/stores analyzed separately, several time windows, several metrics each --
        // plausibly needs more than the 4 total model calls 3 allowed for. 8 (9 total calls) is a
        // deliberate middle ground: real headroom for that shape of question, still bounded so a
        // single turn can't run away in cost/latency. See final-round-nudge.js for the companion
        // fix that makes the LAST round actually produce an answer instead of more narration,
        // regardless of this number.
        const MAX_TOOL_ROUNDS = 8;

        for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
          const isLastRound = round === MAX_TOOL_ROUNDS;

          // See final-round-nudge.js for why this is needed (confirmed live, owner report,
          // 2026-10-27): stripping tools alone doesn't stop the model from narrating a plan
          // instead of answering.
          conversationMessages = appendFinalRoundNudge(conversationMessages, isLastRound);

          const { stopReason, assistantContent, toolUses } = await streamAnthropicCall(
            conversationMessages,
            systemPrompt,
            controller,
            encoder,
            isLastRound ? null : tools, // no tools on last round to force a text answer
          );

          // web_search (server-side tool) runs its own search loop on Anthropic's infrastructure;
          // if THAT loop hits its internal iteration cap mid-answer, the response comes back with
          // stop_reason 'pause_turn' instead of finishing. Per Anthropic's docs: resume by
          // resending the conversation with the paused assistant turn appended -- no tool_result,
          // no synthetic "Continue" message -- the API detects the trailing server_tool_use block
          // and resumes automatically. Thinking blocks still can't be replayed without their
          // signature, same as the tool_use branch below.
          if (stopReason === 'pause_turn') {
            const replayContent = assistantContent.filter((b: any) => b.type !== 'thinking');
            conversationMessages = [...conversationMessages, { role: 'assistant', content: replayContent }];
            continue;
          }

          if (stopReason !== 'tool_use' || !toolUses.length) break;

          // Execute every tool call in this round CONCURRENTLY, not one at a time -- the system
          // prompt tells the model it can call multiple tools simultaneously for a question that
          // spans domains, and awaiting them serially threw that away. (Investigated and ruled
          // out as the cause of a separate failure mode on 2026-10-27 -- see memory/
          // finding-sage-cpu-time-limit-2026-10-27.md: the real constraint is the Edge Function's
          // CPU-time budget, not Postgres connection-pool contention, and this parallelism doesn't
          // change total CPU seconds spent, only how latency is distributed.)
          // tool_result blocks must still be returned in the SAME order as their tool_use blocks
          // (the Anthropic API matches them positionally within the turn), so emit status events
          // up front in order, run everything in parallel, then reassemble in order.
          for (const tu of toolUses) {
            const label = tu.name === 'query_daily_activity'    ? 'sales & DT data'
                        : tu.name === 'query_lifelenz_labor'   ? 'labor schedules'
                        : tu.name === 'query_labor_summary'    ? 'OT & staffing gap'
                        : tu.name === 'query_forecast_snapshots' ? 'forecast accuracy'
                        : tu.name === 'query_promo_roi'         ? 'promo/discount ROI'
                        : tu.name === 'query_eom_recount_impact' ? 'EOM recount / FOB impact'
                        : tu.name === 'search_qsr_kb'          ? 'QSRSoft docs'
                        : tu.name === 'search_project_memory'  ? 'project memory'
                        : tu.name.replace(/_/g, ' ');
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ status: `Querying ${label}…` })}\n\n`));
          }

          const toolResults: unknown[] = await Promise.all(toolUses.map(async (tu: any) => {
            try {
              const result = await runTool(tu.name, tu.input as Record<string, unknown>, scope.allowed, scope.role, scope.tenantId, mode === 'scheduled' ? null : scope.userId, toolMode || mode);
              return { type: 'tool_result', tool_use_id: tu.id, content: result };
            } catch (e) {
              return { type: 'tool_result', tool_use_id: tu.id, content: `Error: ${e}`, is_error: true };
            }
          }));

          // Thinking blocks require a `signature` field to replay — strip them.
          // Tool_use blocks are all that's needed for the tool-result turn.
          const replayContent = assistantContent.filter((b: any) => b.type !== 'thinking');
          conversationMessages = [
            ...conversationMessages,
            { role: 'assistant', content: replayContent },
            { role: 'user',      content: toolResults },
          ];
        }

        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      } catch (e) {
        console.error('[sage-chat] stream error:', e);
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: String(e) })}\n\n`));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      ...CORS,
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
    },
  });
});
