// Shared, Deno/Node-agnostic aggregation logic for SAGE's query_labor_summary tool
// (dispatch #90, memory/dispatch-90.md). Imported directly by
// supabase/functions/sage-chat/index.ts and by its Vitest test in src/__tests__/, so the SAME
// code that runs in production is what the test exercises. Plain JS, no TypeScript, per repo
// convention.
//
// The bug this fixes: SAGE had no live tool for OT $/hrs or the Controls-basis "Act vs Need"
// staffing gap. Both were only available baked into the system prompt as a FIXED 60-day summary
// (src/views/sage.js buildLaborSummary/buildScheduleSummary), so a question about any OTHER
// window (e.g. "OT over the last 30 days") had no exact figure to read -- SAGE answered by
// scaling the 60-day total, which assumes OT is uniform across the window and it plainly is not.
// Measured against the owner's Controls export (2026-07-25 to 2026-08-23, 27 stores): SAGE's
// "60-day figure halved" put Madill 5th at $1,706 when the real 30-day figure is $2,711 and
// Madill is actually #1 -- the total was close (SAGE $24,752 vs actual $23,590) but the RANKING
// was wrong, which is the one thing an OT list exists to get right.
//
// This tool queries the exact requested window from the SAME authoritative auto streams the
// owner's export reads: qsr_labor_summary (over_time_total_dollars/hours -- crew/punched OT,
// matching #327's crew-only labor basis, see item 0 of dispatch #90) and
// qsr_daily_activity_rollup (actual_punched_hours - total_needed_hours -- the Controls-basis
// "Act vs Need" the export's understaffed ranking uses).
//
// Also fixes the second half of dispatch #90 (item 2): SAGE's under-staffed answer named only
// Bonifay and Sulphur, missing Seminole -- the district's actual worst store at -58h/day on the
// Controls basis. The reason isn't a threshold or a truncation bug: SAGE's ONLY prior source for
// over/under-staffing was LifeLenz's sch_vlh/need_vlh gap (query_lifelenz_labor), and on THAT
// basis Seminole reads as +1.3h/day -- essentially on target. LifeLenz and Controls disagree
// sharply, in DIRECTION as well as magnitude, for this specific store (verified live against
// Supabase during this dispatch: LifeLenz +1.3h/day vs Controls -58.2h/day for the same window).
// Giving SAGE the Controls-basis figure directly -- rather than asking it to reconcile two
// differently-calibrated sources on its own -- is the fix; see also item 3's LifeLenz-inflation
// finding (memory/finding-overscheduling-is-chaos-not-cost.md).

// Re-wire 2/3 (2026-12-17). qsr_labor_summary and qsr_daily_activity_rollup both stopped at 2026-11-17 (the
// QSRSoft credential-login pulls were retired), so for any window after that this tool returned "No labor
// summary data" even though ctrl_rows (the owner's Operations Report Controls sheet, fed daily by the
// ops_report email handler) carries OT hours, OT dollars and the Controls-basis Act vs Need for every store-day
// (measured 2026-12-17, service role, Dec 1-16: 422 of 432 store-days, 147 with real OT). Fills ONLY the
// (store, day) cells the QSRSoft-pull tables do not already cover, so a window that straddles the freeze mixes
// the two sources without double counting. Nothing is invented: a ctrl_rows day with no OT / no Act vs Need
// value contributes nothing for that leg.
export function fillLaborSummaryFromCtrl(otRows, rollupRows, ctrlRows) {
  const key = (loc, dt) => String(parseInt(loc, 10)) + '|' + String(dt).slice(0, 10);
  const haveOt = new Set((otRows || []).map(r => key(r.loc, r.dt)));
  const haveNeed = new Set((rollupRows || []).filter(r => r.actual_punched_hours != null && r.total_needed_hours != null).map(r => key(r.loc, r.dt)));
  const otExtra = [], needExtra = [];
  for (const r of ctrlRows || []) {
    const k = key(r.loc, r.date);
    if (!haveOt.has(k) && (r.ot_hrs != null || r.ot_dollar != null)) {
      otExtra.push({ loc: r.loc, dt: r.date, metrics: { over_time_total_dollars: r.ot_dollar, over_time_total_hours: r.ot_hrs } });
    }
    if (!haveNeed.has(k) && r.act_vs_need != null) {
      needExtra.push({ loc: r.loc, dt: r.date, act_vs_need: r.act_vs_need });
    }
  }
  return { otRows: [...(otRows || []), ...otExtra], rollupRows: [...(rollupRows || []), ...needExtra], ctrlOtDays: otExtra.length, ctrlNeedDays: needExtra.length };
}

export const CTRL_FILL_NOTE =
  'Days after 2026-11-17 (and any other day qsr_labor_summary / the DAR rollup lack) are filled from the Operations '
  + 'Report Controls sheet (ctrl_rows): OT hours/dollars as reported there, and act_vs_need as the Controls report\'s own '
  + 'daily Act vs Need figure. Days both sources cover use the QSRSoft-pull value, never both.';

export function aggregateLaborSummary(otRows, rollupRows, storeNames = {}) {
  const byStore = {};
  const get = loc => (byStore[loc] ||= { otDollar: 0, otHrs: 0, otDays: 0, actVsNeedSum: 0, needDays: 0 });

  for (const row of otRows) {
    // qsr_labor_summary.loc is the same 7-char zero-padded NSN as every other qsr_* table
    // (see lifelenz-labor-agg.js's identical fix for the same class of bug).
    const loc = String(parseInt(row.loc, 10));
    const m = row.metrics || {};
    const s = get(loc);
    s.otDollar += Number(m.over_time_total_dollars) || 0;
    s.otHrs += Number(m.over_time_total_hours) || 0;
    s.otDays++;
  }

  for (const row of rollupRows) {
    // `act_vs_need` (hours, signed) is the Controls report's own daily figure, carried on rows that
    // fillLaborSummaryFromCtrl (below) builds from ctrl_rows; a rollup row carries the two legs instead.
    let gap;
    if (row.act_vs_need != null) gap = Number(row.act_vs_need);
    else if (row.actual_punched_hours == null || row.total_needed_hours == null) continue;
    else gap = Number(row.actual_punched_hours) - Number(row.total_needed_hours);
    if (!Number.isFinite(gap)) continue;
    const loc = String(parseInt(row.loc, 10));
    const s = get(loc);
    s.actVsNeedSum += gap;
    s.needDays++;
  }

  return Object.entries(byStore).map(([loc, s]) => ({
    loc,
    name: storeNames[loc] || `Store ${loc}`,
    ot_dollar_total: +s.otDollar.toFixed(2),
    ot_hrs_total: +s.otHrs.toFixed(1),
    ot_days: s.otDays,
    // Signed: negative = under-staffed, positive = over-staffed. Averaged per day, NOT a window
    // total -- same "name the period" lesson as dispatch #82's gap_vlh_total/avg_daily_gap split.
    act_vs_need_avg_hrs_per_day: s.needDays ? +(s.actVsNeedSum / s.needDays).toFixed(1) : null,
    act_vs_need_days: s.needDays,
  })).sort((a, b) => b.ot_dollar_total - a.ot_dollar_total);
}

// Dispatch 2026-12-14 sweep -- the Act-vs-Need leg reads ONLY qsr_daily_activity_rollup
// (actual_punched_hours - total_needed_hours), which has had nothing since 2026-11-17, QSRSoft's
// DAR compliance pause (CLAUDE.md). Unlike every other qsr_daily_activity/rollup consumer in the
// app, this one has NO honest fallback to wire in: total_needed_hours is QSRSoft's own
// staffing-guide computation and has no equivalent anywhere in LifeLenz DAR or the dar_rows
// manual upload (both carry actual_punched_hours but neither computes a "needed" hours figure at
// all) -- aggregateLaborSummary's own `if (row.actual_punched_hours == null || row.total_needed_hours == null) continue;`
// guard already means a fallback row missing total_needed_hours would be silently skipped even
// if one were wired in, so there is nothing real to backfill. Per CLAUDE.md's "an honest gap,
// never fabricated" rule (same precedent as At-A-Glance's T-Red fix), this is named explicitly
// rather than left to read as a quietly-zero or quietly-stale figure.
export const ACT_VS_NEED_PAUSE_NOTE =
  'act_vs_need_avg_hrs_per_day could not be computed for any store in this window -- its only '
  + 'source, qsr_daily_activity_rollup, has had no new rows since 2026-11-17 (QSRSoft DAR '
  + 'compliance pause, permanent until further notice) and there is no fallback source for the '
  + '"needed hours" staffing-guide figure specifically (LifeLenz DAR and the manual DAR upload '
  + 'both carry actual punched hours but neither computes a needed-hours baseline). ot_dollar_total '
  + '/ot_hrs_total above are unaffected (different source table, not part of the pause).';

export const LABOR_SUMMARY_NOTE =
  'ot_dollar_total/ot_hrs_total = SUMMED over the exact requested date_range, from qsr_labor_summary '
  + '(crew/punched OT -- same crew-only basis as the rest of the app\'s labor %, see #327). '
  + 'act_vs_need_avg_hrs_per_day = (actual punched hours − needed hours), AVERAGED PER DAY over '
  + 'act_vs_need_days, from qsr_daily_activity_rollup -- the SAME basis as the owner\'s Controls '
  + '"Act vs Need" export. Negative = under-staffed, positive = over-staffed. '
  + 'This is a DIFFERENT, more reliable basis than query_lifelenz_labor\'s sch_vlh/need_vlh gap -- '
  + 'the two use differently-calibrated need baselines and can disagree sharply in both magnitude '
  + 'AND direction for the same store. Prefer THIS tool for OT-dollar and under/over-staffed '
  + 'questions; use query_lifelenz_labor only for VLH scheduling-specific questions.';
