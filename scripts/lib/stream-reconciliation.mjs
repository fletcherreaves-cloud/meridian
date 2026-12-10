// scripts/lib/stream-reconciliation.mjs — pure reconciliation math for
// scripts/stream-reconciliation.mjs (the "standing reconciliation job" the owner asked for,
// 2026-12-10).
//
// WHY THIS EXISTS: memory/audit-emailed-stream-redundancy-2026-08-27.md (dispatch #165) did
// this exact kind of per-FIELD match-rate measurement by hand, once, between an emailed
// QSRSoft stream and its API-pulled sibling (e.g. daily_glimpse_daily.promoAmt vs
// qsr_cash_sheet.metrics.promo_amt: 133/135 matched; .cashOS vs .cash_over_or_short: 1/135).
// That kind of audit is valuable precisely because it is PER-FIELD, not per-row-count — two
// streams can agree on row counts while individual fields silently diverge (the audit's own
// headline finding: channel-mix/promo fields reconcile ~97-100%, cash-handling fields do not).
// This module turns that one-off method into reusable, pure, directly-testable functions so a
// scheduled script can repeat it on a cadence instead of relying on someone remembering to.
//
// Everything here is pure (no I/O, no Supabase, no fetch) so it can be unit-tested with plain
// fixtures — src/__tests__/stream-reconciliation.test.js exercises it with synthetic rows, per
// CLAUDE.md's "a reviewer's root cause is a hypothesis — reproduce it" standing rule: this
// module's job is to make that reproduction easy to automate, not to BE the live measurement.
//
// Design choices, stated up front (reasoned defaults, not live-measured — same posture
// scheduled-pull-watchdog.mjs's own GRACE_HOURS comment takes; recalibrate once this has
// accumulated real weekly measurements to compare against):
//   - A field "matches" a row when |a-b| <= max(tolerance.abs, tolerance.pct * max(|a|,|b|,1)).
//     Dollar fields default to a tight tolerance (2 cents absolute, 0.1% relative) to mirror
//     the prior audit's own "matched exactly, to the cent" standard. Count fields default to
//     an exact match (abs:0.5 — enough to absorb a numeric/float round-trip, not enough to
//     blur two genuinely different integers).
//   - A pair needs MIN_OVERLAP_ROWS (default 20) matched (loc,date) rows in the lookback
//     window before its match rates are trusted at all — fewer than that and the result is
//     reported as 'insufficient-data', not run through drift detection. This is the mechanism
//     that keeps a currently-paused QSRSoft API stream (CLAUDE.md's 2026-11-16 Operator
//     Security Notice compliance pause — qsr_cash_sheet/qsr_sales_mix/qsr_daily_activity_rollup
//     among others had their `schedule:` trigger removed) from being silently graded against
//     an emailed sibling that kept moving while the API side stood still: once the API side's
//     dates fall outside the lookback window, overlap naturally drops to zero and the pair
//     reports 'insufficient-data' instead of a misleading 0%-match "drift."
//   - "Meaningfully moved" (worth a GitHub comment) = either an exact-match-rate swing of
//     >=10 percentage points from the last stored baseline, OR a crossing of a match-quality
//     band (see BAND_BREAKPOINTS) — e.g. a field that was 'good' (>=80%) dropping into
//     'partial' (50-80%). A small day-to-day wobble inside the same band is NOT reported,
//     by design — see the module header's whole point: a weekly job repeating the same
//     "yes, still 73%, still known, still not acted on" result every run is noise, not signal.

export const DOLLAR_TOLERANCE = { abs: 0.02, pct: 0.001 };
export const COUNT_TOLERANCE = { abs: 0.5, pct: 0 };
export const RATIO_TOLERANCE = { abs: 5, pct: 0.005 }; // pair 4 (LifeLenz vs QSRSoft DAR sales)

export const MIN_OVERLAP_ROWS = 20;
export const MOVE_THRESHOLD_PTS = 10;
// Match-quality bands, same shape as the 08-27 audit's own prose ("97-100% match" / "44-79%
// match, flagged as a genuine open question") — turned into breakpoints so a crossing can be
// detected programmatically instead of re-read from a markdown table by eye each time.
export const BAND_BREAKPOINTS = [50, 80, 95]; // -> poor / partial / good / exact

/** Zero-pad a loc to 7 chars after stripping anything non-digit — every table this job reads
 * (qsr_* API tables, the three emailed tables, lifelenz_dar) already stores it this way, but
 * CLAUDE.md's own standing trap (qsr_daily_activity's loc-padding mismatch, v5.830) is exactly
 * "new code that bypasses the ds/metric-source layer and queries Supabase directly" — which is
 * what this script does — so normalize defensively rather than trust it silently stays true. */
export function normalizeLoc(loc) {
  const digits = String(loc ?? '').replace(/\D/g, '');
  return digits.padStart(7, '0');
}

/** rowsA/rowsB: arrays of plain objects each carrying `loc` and `date` ('YYYY-MM-DD') plus
 * whatever value fields the caller put on them. Returns one {loc, date, a, b} per (loc,date)
 * present in BOTH inputs — rows present on only one side are dropped (there is nothing to
 * reconcile them against), not counted as a mismatch. */
export function joinByLocDate(rowsA, rowsB) {
  const byKey = new Map();
  for (const r of rowsA) byKey.set(`${normalizeLoc(r.loc)}|${r.date}`, { a: r });
  for (const r of rowsB) {
    const key = `${normalizeLoc(r.loc)}|${r.date}`;
    const existing = byKey.get(key);
    if (existing) existing.b = r;
  }
  const out = [];
  for (const [key, { a, b }] of byKey) {
    if (a && b) {
      const [loc, date] = key.split('|');
      out.push({ loc, date, a, b });
    }
  }
  return out;
}

/** Per-field match rate over a joined row set. Rows where either side is null/undefined for
 * this field are excluded from `n` entirely (not counted as a mismatch — a missing value is a
 * coverage gap, not a disagreement; this mirrors the 08-27 audit's own "133 of 135" style counts,
 * which were always over rows where BOTH sides actually had a value). */
export function fieldMatchRate(joined, aKey, bKey, tolerance = DOLLAR_TOLERANCE) {
  let n = 0, matched = 0, sumAbsDiff = 0, maxAbsDiff = 0, maxAbsDiffAt = null;
  for (const { loc, date, a, b } of joined) {
    const av = a[aKey], bv = b[bKey];
    if (av == null || bv == null || Number.isNaN(Number(av)) || Number.isNaN(Number(bv))) continue;
    n++;
    const diff = Math.abs(Number(av) - Number(bv));
    const limit = Math.max(tolerance.abs || 0, (tolerance.pct || 0) * Math.max(Math.abs(av), Math.abs(bv), 1));
    if (diff <= limit) matched++;
    sumAbsDiff += diff;
    if (diff > maxAbsDiff) { maxAbsDiff = diff; maxAbsDiffAt = { loc, date, a: av, b: bv }; }
  }
  return {
    n, matched,
    pct: n > 0 ? (matched / n) * 100 : null,
    meanAbsDiff: n > 0 ? sumAbsDiff / n : null,
    maxAbsDiff: n > 0 ? maxAbsDiff : null,
    maxAbsDiffAt,
  };
}

/** Runs fieldMatchRate for every field in a pair's config and reports the pair's overall
 * overlap size once. `fields`: [{key, label, aKey, bKey, tolerance}]. */
export function reconcilePair(joined, fields) {
  const overlapRows = joined.length;
  const perField = {};
  for (const f of fields) perField[f.key] = { label: f.label, ...fieldMatchRate(joined, f.aKey, f.bKey, f.tolerance) };
  const status = overlapRows < MIN_OVERLAP_ROWS ? 'insufficient-data' : 'ok';
  return { overlapRows, status, perField };
}

/** 'exact' | 'good' | 'partial' | 'poor' | null (no data). Breakpoints per BAND_BREAKPOINTS:
 * <50 poor, 50-80 partial, 80-95 good, >=95 exact. */
export function classifyBand(pct) {
  if (pct == null) return null;
  const [poor, partial, good] = BAND_BREAKPOINTS;
  if (pct < poor) return 'poor';
  if (pct < partial) return 'partial';
  if (pct < good) return 'good';
  return 'exact';
}

/** Compares one field's current measurement against its last stored baseline value (both
 * {pct,n} shapes, or null/undefined if there was no prior baseline for this field yet — e.g.
 * a brand-new field, or the pair was previously 'insufficient-data'). Returns whether this is
 * worth a human's attention and why. */
export function diffField(key, label, current, previous) {
  if (current == null || current.pct == null) return { key, label, flagged: false, reason: 'no-data' };
  if (previous == null || previous.pct == null) return { key, label, flagged: false, reason: 'new-baseline', currentPct: current.pct };
  const deltaPts = current.pct - previous.pct;
  const prevBand = classifyBand(previous.pct), currBand = classifyBand(current.pct);
  const bandCrossed = prevBand !== currBand;
  const flagged = Math.abs(deltaPts) >= MOVE_THRESHOLD_PTS || bandCrossed;
  return {
    key, label, flagged, reason: flagged ? (bandCrossed ? 'band-crossed' : 'pct-moved') : 'stable',
    previousPct: previous.pct, currentPct: current.pct, deltaPts, previousBand: prevBand, currentBand: currBand,
  };
}

/** Whole-pair diff: per-field diffs + whether the pair's own status changed (e.g.
 * 'insufficient-data' -> 'ok' or back) which is itself worth a one-time note (not a repeat). */
export function diffPairAgainstBaseline(current, previous) {
  const fieldDiffs = Object.entries(current.perField).map(([key, f]) =>
    diffField(key, f.label, f, previous?.perField?.[key]));
  const statusChanged = !!previous && previous.status !== current.status;
  const flaggedFields = fieldDiffs.filter(d => d.flagged);
  return { fieldDiffs, statusChanged, flagged: statusChanged || flaggedFields.length > 0, flaggedFields };
}

// ── Baseline persistence (round-trips through a GitHub issue body — no new Supabase table,
// no repo commit; same "state lives where the escalation already lives" idiom
// scheduled-pull-watchdog.mjs uses for its own retrigger-throttle issues) ──────────────────

const BASELINE_MARKER_START = '<!-- RECONCILE_BASELINE';
const BASELINE_MARKER_END = '-->';

export function buildBaselineBlock(pairKey, measuredAt, result) {
  const slim = { pairKey, measuredAt, overlapRows: result.overlapRows, status: result.status,
    perField: Object.fromEntries(Object.entries(result.perField).map(([k, f]) => [k, { pct: f.pct, n: f.n }])) };
  return `${BASELINE_MARKER_START}\n${JSON.stringify(slim)}\n${BASELINE_MARKER_END}`;
}

export function parseBaselineFromBody(body) {
  if (!body) return null;
  const start = body.indexOf(BASELINE_MARKER_START);
  if (start === -1) return null;
  const end = body.indexOf(BASELINE_MARKER_END, start);
  if (end === -1) return null;
  const jsonText = body.slice(start + BASELINE_MARKER_START.length, end).trim();
  try { return JSON.parse(jsonText); } catch { return null; }
}

/** Human-readable table for the issue body, placed above the hidden JSON baseline block. */
export function buildSummaryTable(pairLabel, result) {
  const rows = Object.values(result.perField).map(f => {
    const pct = f.pct == null ? 'no data' : `${f.pct.toFixed(1)}%`;
    const band = classifyBand(f.pct) || '—';
    return `| ${f.label} | ${f.n} | ${pct} | ${band} |`;
  }).join('\n');
  return `**${pairLabel}** — overlap ${result.overlapRows} store-day(s) in the lookback window ` +
    `(status: \`${result.status}\`).\n\n` +
    `| Field | n (both sides present) | Match rate | Band |\n|---|---|---|---|\n${rows}`;
}

export function buildIssueBody(pairKey, pairLabel, measuredAt, result) {
  return `${buildSummaryTable(pairLabel, result)}\n\n${buildBaselineBlock(pairKey, measuredAt, result)}\n\n` +
    `_Updated automatically by \`stream-reconciliation.mjs\` — see ` +
    `\`memory/plan-stream-reconciliation-watchdog-2026-12-10.md\` for what this measures and why._`;
}

export function buildEscalationComment(pairLabel, diff, measuredAt) {
  const lines = [];
  if (diff.statusChanged) {
    lines.push(`**Overlap status changed.** This pair now reads \`${diff.flaggedFields.length ? 'see below' : ''}\`.`);
  }
  for (const f of diff.flaggedFields) {
    if (f.reason === 'band-crossed') {
      lines.push(`- **${f.label}**: ${f.previousPct.toFixed(1)}% (${f.previousBand}) → ${f.currentPct.toFixed(1)}% (${f.currentBand}) — crossed a match-quality band.`);
    } else if (f.reason === 'pct-moved') {
      lines.push(`- **${f.label}**: ${f.previousPct.toFixed(1)}% → ${f.currentPct.toFixed(1)}% (Δ${f.deltaPts >= 0 ? '+' : ''}${f.deltaPts.toFixed(1)} pts).`);
    }
  }
  const footer = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code) — stream-reconciliation_';
  return `**${pairLabel}** moved meaningfully from its last stored baseline (measured ${measuredAt}):\n\n` +
    (lines.length ? lines.join('\n') : '(status transition only — see table above)') +
    `\n\nThis is a measurement, not an auto-fix — nothing was changed. If this looks like a real ` +
    `code gap (e.g. a chain with no fallback at all), file it separately per CLAUDE.md's Tier-B/C ` +
    `guidance rather than resolving it here.${footer}`;
}
