// @ts-nocheck
// Stale-pull protection for query_daily_activity (owner-reported 2026-12-10, via the AI Insights
// sales-reconciliation gap -- src/engine/forecast.js's sibling fix in the same session). Prior to
// this file, SAGE's query_daily_activity tool read ONLY qsr_daily_activity (QSRSoft's own
// credential-login DAR pull, schedule-paused since 2026-11-16 per the QSRSoft Operator Security
// Notice -- CLAUDE.md) with zero fallback, so a stale/empty window there made SAGE either report
// nothing or (as in the Atoka case) quietly lean on a stale manual upload elsewhere in its prompt
// context instead of a current auto-pulled figure. The client side already has this exact 3-tier
// fallback (src/lib/supabase.js's withDarAutoFallback) -- this is the same tiering, reimplemented
// here because Deno (this edge function's runtime) cannot import that module (it pulls in the
// browser-side `supabase` client singleton and other browser-only code).
//
// Tier 1 -- qsr_daily_activity. Queried by index.ts itself (existing code); this file is never
// called when tier 1 already returned rows.
// Tier 2 -- lifelenz_dar (the vendor-compliant stand-in while tier 1 is paused). Carries only
// product_sales/trans_scrubbed/punched hours+$ and three pre-averaged per-hour service times --
// NOT the raw dt_*/fc_*/mfy*_* station legs, so aggregateDailyActivity's oepe/kvs/r2p figures come
// back null for these rows (the aggregator already treats a missing leg as "no data", never 0 --
// same behavior the client gets from this same tier).
// Tier 3 (manual, last resort, CLAUDE.md's "Auto/emailed-first, freshest-wins... manual uploads
// are last-resort fill only") -- dar_rows, the in-app Data Manager's own manual DAR Excel upload.
// Coarser still: Product Net Sales/GC and three already-computed OEPE/R2P/CTP averages, no KVS,
// no raw per-station legs.
//
// Each tier is used only when every tier before it comes back EMPTY for the requested window --
// never merged/blended, matching the client's own precedent.

// Converts a lifelenz_dar row's UTC start_time into qsr_daily_activity's own hour_slot convention
// (hour_slot = endQtrHourTime, e.g. "06:00" = the 5am-6am block; the business day runs 4am-4am, so
// a 0-3am wall-clock hour's slot runs 25-28). Same logic as src/lib/supabase.js's
// _lifelenzDarHourSlot -- duplicated rather than imported for the same Deno-portability reason as
// this file's header comment.
export function lifelenzDarHourSlot(startTimeIso) {
  const d = new Date(startTimeIso);
  const centralHour = parseInt(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', hourCycle: 'h23' }).format(d),
    10
  );
  const slot = centralHour < 4 ? centralHour + 1 + 24 : centralHour + 1;
  return String(slot).padStart(2, '0') + ':00';
}

// lifelenz_dar row (raw Supabase columns) → qsr_daily_activity-shaped row for aggregateDailyActivity.
export function lifelenzDarRowToDailyActivityShape(r) {
  return {
    loc: r.loc, dt: r.dt, hour_slot: lifelenzDarHourSlot(r.start_time),
    product_sales: r.net_sales,
    dt_trans_cnt: 0, mfy1_trans_cnt: 0, mfy2_trans_cnt: 0, fc_trans_cnt: 0, // no raw station legs in this tier
  };
}

// dar_rows row (raw Supabase columns) → qsr_daily_activity-shaped row for aggregateDailyActivity.
// `hour` is already an "End Time" string, the same end-of-interval convention hour_slot uses.
export function darManualRowToDailyActivityShape(r) {
  return {
    loc: r.loc,
    dt: r.date, hour_slot: r.hour,
    product_sales: r.sales,
    dt_trans_cnt: 0, mfy1_trans_cnt: 0, mfy2_trans_cnt: 0, fc_trans_cnt: 0,
  };
}

export const DAR_FALLBACK_NOTE_BY_TIER = {
  qsrsoft: null, // tier 1, the default source -- no extra note needed
  lifelenz: 'QSRSoft\'s own DAR pull had no data for this window, so this answer uses LifeLenz DAR '
    + 'instead (a vendor-sanctioned alternate source, not QSRSoft) -- sales/GC figures are real, but '
    + 'oepe_avg_sec/kvs_avg_sec/r2p_avg_sec/dt_avg_sec are unavailable from this source (null, not '
    + 'zero) since it does not carry the raw per-station timing legs.',
  manual: 'Both QSRSoft\'s own DAR pull and LifeLenz DAR had no data for this window, so this answer '
    + 'uses a manual DAR upload instead (the last-resort source) -- only sales and guest count are '
    + 'available from this source; every timing figure (dt/oepe/kvs/r2p) is unavailable (null, not '
    + 'zero).',
};
